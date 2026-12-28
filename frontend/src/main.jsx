import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import * as Splat from '@mkkellogg/gaussian-splats-3d';
import Preview from './Preview.jsx';
import './style.css';
const LOCAL_PAGE = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const LOCAL_API = 'http://localhost:8000';
const DEFAULT_API = import.meta.env.VITE_API_URL || (LOCAL_PAGE ? LOCAL_API : '');
const QUALITY = { fast: [100, 3000], balanced: [200, 7000], high: [400, 30000] };
const STAGES = [
  ['download', 'Prepare video'],
  ['frames', 'Extract frames'],
  ['reconstruction', 'Place cameras'],
  ['training', 'Train splats'],
  ['export', 'Export model'],
];
const count = (n) => n.toLocaleString('en');
const cap = (word) => word[0].toUpperCase() + word.slice(1);

/** FastAPI reports problems as {"detail": ...}; show that sentence rather than the raw JSON. */
async function problem(response) {
  const text = await response.text();
  try {
    const { detail } = JSON.parse(text);
    return typeof detail === 'string' ? detail : (detail?.[0]?.msg ?? text);
  } catch {
    return text || `The worker answered with error ${response.status}.`;
  }
}

function Choice({ label, options, value, onChange }) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([id, text, note]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {text}
          {note && <small>{note}</small>}
        </button>
      ))}
    </div>
  );
}

/** One stage of the job. Only frame extraction and training report how far along they are. */
function Step({ id, label, index, job, current, active }) {
  const complete = job?.status === 'completed' || current > index;
  const running = active && current === index;
  const failed = job?.status === 'failed' && Math.max(current, 0) === index;
  const [done, total, unit] =
    id === 'frames'
      ? [job?.frames_done, job?.frames_total, 'frames']
      : id === 'training'
        ? [job?.training_done, job?.training_total, 'steps']
        : [];
  const known = total > 0;
  const share = complete ? 1 : known ? Math.min(0.99, (done || 0) / total) : 0;
  const cached =
    (id === 'download' && job?.download_cached) || (id === 'frames' && job?.frames_cached);
  let note = '';
  if (failed) note = 'Failed';
  else if (cached) note = 'Reused from cache';
  else if (known && (running || complete)) note = `${count(done || 0)} of ${count(total)} ${unit}`;
  else if (complete) note = 'Done';
  else if (running) note = 'Working…';
  return (
    <li
      className={failed ? 'failed' : running ? 'active' : ''}
      aria-current={running ? 'step' : undefined}
    >
      <strong>{label}</strong>
      <span
        className={known || !running ? 'ticks' : 'ticks unknown'}
        style={{ '--p': share * 100 + '%' }}
      />
      <small>{note}</small>
    </li>
  );
}

function App() {
  const [url, U] = useState('https://www.youtube.com/watch?v=oxxucX4dr5k'),
    [engine, E] = useState('gsplat'),
    [id, I] = useState(''),
    [job, J] = useState(null),
    [error, X] = useState(''),
    [allowed, A] = useState(false),
    [quality, Q] = useState('balanced');
  const [source, S] = useState('youtube'),
    [file, F] = useState(null),
    [busy, B] = useState(false);
  const [endpoint, setEndpoint] = useState(DEFAULT_API),
    [connection, C] = useState('unchecked');
  const [accessKey, setAccessKey] = useState(() => localStorage.getItem('workerAccessKey') || '');
  useEffect(() => {
    localStorage.setItem('workerAccessKey', accessKey);
  }, [accessKey]);
  const auth = accessKey ? { 'X-Access-Key': accessKey } : {};
  const API = endpoint.trim().replace(/\/$/, '');
  const host = useRef(null);
  const model = job?.model;
  const stage = job?.stage;
  const current = STAGES.findIndex(([name]) => name === stage);
  const [frameCount, iterations] = QUALITY[quality];
  const activeJob = !!id && !['completed', 'failed'].includes(job?.status);
  useEffect(() => {
    if (!id) return;
    let active = true;
    const poll = async () => {
      try {
        const r = await fetch(`${API}/jobs/${id}`);
        if (!r.ok) throw Error(await problem(r));
        const j = await r.json();
        if (active) J(j);
      } catch (e) {
        if (active) X(e.message);
      }
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, API]);
  useEffect(() => {
    if (!model) return;
    const viewer = new Splat.Viewer({ rootElement: host.current, sharedMemoryForWorkers: false });
    let active = true;
    viewer
      .addSplatScene(API + model)
      .then(() => {
        if (active) viewer.start();
      })
      .catch((e) => {
        if (active) X(e.message);
      });
    return () => {
      active = false;
      viewer.dispose();
    };
  }, [model, API]);
  async function check() {
    C('checking');
    try {
      if (!API) throw Error('Enter the address of your GPU worker first.');
      const u = new URL(API);
      if (
        u.protocol !== 'https:' &&
        !(
          LOCAL_PAGE &&
          u.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
        )
      )
        throw Error('Use an address that starts with https://.');
      const r = await fetch(API + '/health', { signal: AbortSignal.timeout(8000) });
      if (!r.ok || (await r.json()).status !== 'ok')
        throw Error('That address answered, but not as a YouTube Splat worker.');
      C('connected');
      X('');
      return true;
    } catch (e) {
      C('offline');
      X(
        e instanceof TypeError
          ? "Can't reach the worker. Check that it is running and that it allows requests from this site."
          : e.message,
      );
      return false;
    }
  }
  async function submit(e) {
    e.preventDefault();
    B(true);
    X('');
    J(null);
    I('');
    try {
      if (!(await check())) return;
      let r;
      if (source === 'upload') {
        if (!file) throw Error('Choose a video file.');
        if (file.size > 500 * 1024 * 1024) throw Error('Choose a video smaller than 500 MB.');
        const body = new FormData();
        body.append('video', file);
        body.append('engine', engine);
        body.append('frames', frameCount);
        body.append('iterations', iterations);
        r = await fetch(API + '/jobs/upload', { method: 'POST', headers: auth, body });
      } else {
        r = await fetch(API + '/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...auth },
          body: JSON.stringify({ url, engine, frames: frameCount, iterations }),
        });
      }
      if (r.status === 401 || r.status === 403)
        throw Error(
          'The worker refused the job: enter the access key configured as WORKER_ACCESS_KEY.',
        );
      if (r.status === 429)
        throw Error('The worker queue is full. Try again when the current jobs finish.');
      if (!r.ok) throw Error(await problem(r));
      I((await r.json()).id);
    } catch (e) {
      X(e.message);
    } finally {
      B(false);
    }
  }
  const locked = busy || activeJob;
  const share = (done, total) => (total > 0 ? Math.min(1, (done || 0) / total) : 0);
  const problemText = error || job?.error;
  return (
    <>
      <header className="tile bar">
        <span className="name">YouTube Splat AI</span>
        <span className={'connection ' + connection} role="status">
          {
            {
              connected: 'Worker connected',
              offline: 'Worker unavailable',
              checking: 'Checking worker…',
              unchecked: 'Worker not checked',
            }[connection]
          }
        </span>
      </header>
      <main>
        <section className="tile stage on">
          <div className="plate">
            <h1>Turn a video into 3D</h1>
            <dl className="facts">
              <div>
                <dt>Frames</dt>
                <dd>{count(job?.frames_total || frameCount)}</dd>
              </div>
              <div>
                <dt>Training steps</dt>
                <dd>{count(job?.training_total || iterations)}</dd>
              </div>
            </dl>
          </div>
          <div className="view">
            {model ? (
              <div key={model} ref={host} className="splat" />
            ) : (
              <Preview
                frameCount={job?.frames_total || frameCount}
                iterations={job?.training_total || iterations}
                frames={!id ? 1 : current > 1 ? 1 : share(job?.frames_done, job?.frames_total)}
                trained={!id ? 1 : current > 3 ? 1 : share(job?.training_done, job?.training_total)}
              />
            )}
          </div>
          <div className="foot">
            {model ? (
              <>
                <span>Drag to turn, scroll or pinch to zoom.</span>
                <a className="btn" href={API + model}>
                  Download PLY
                </a>
              </>
            ) : (
              <span>
                {id
                  ? 'Illustration of this job: cameras light up with each frame, and the scene fills in as it trains.'
                  : 'Illustration: frames from the video become cameras around the subject. Drag to turn.'}
              </span>
            )}
          </div>
        </section>

        <section className="tile pad pipeline">
          <h2>
            {job?.status === 'completed'
              ? 'Your scene is ready'
              : job?.status === 'failed'
                ? 'This job failed'
                : activeJob
                  ? current < 0
                    ? 'Waiting for the worker'
                    : 'Working on your scene'
                  : 'What happens next'}
          </h2>
          <ol className="steps">
            {STAGES.map(([name, label], index) => (
              <Step
                key={name}
                id={name}
                label={label}
                index={index}
                job={job}
                current={current}
                active={activeJob}
              />
            ))}
          </ol>
        </section>

        <form className="tile pad form" onSubmit={submit}>
          <h2>Video</h2>
          <Choice
            label="Video source"
            value={source}
            onChange={S}
            options={[
              ['youtube', 'YouTube link'],
              ['upload', 'Upload'],
            ]}
          />
          {source === 'youtube' ? (
            <label className="field">
              Link
              <input value={url} onChange={(e) => U(e.target.value)} required type="url" />
            </label>
          ) : (
            <label className="field">
              Video file, up to 500 MB
              <input
                type="file"
                accept=".mp4,.mov,.avi,.webm,.mkv,.m4v"
                required
                onChange={(e) => F(e.target.files[0] || null)}
              />
              {file && <span>{(file.size / 1048576).toFixed(1)} MB</span>}
            </label>
          )}
          <Choice
            label="Quality"
            value={quality}
            onChange={Q}
            options={Object.entries(QUALITY).map(([name, [f]]) => [name, cap(name), f + ' frames'])}
          />
          <label className="field">
            Engine
            <select value={engine} onChange={(e) => E(e.target.value)}>
              <option value="gsplat">Splatfacto (gsplat)</option>
              <option value="keras">Keras, experimental</option>
            </select>
          </label>
          <label className="consent">
            <input type="checkbox" checked={allowed} onChange={(e) => A(e.target.checked)} />I have
            permission to process this video
          </label>
          <button
            className="btn main"
            disabled={locked || !API || !allowed || (source === 'upload' && !file)}
          >
            {busy ? 'Sending…' : activeJob ? 'Working…' : 'Create 3D scene'}
          </button>
          {!API && <p className="muted">Add your GPU worker first.</p>}
          {problemText && (
            <p className="alert" role="alert">
              {problemText}
            </p>
          )}
        </form>

        <section className="tile pad worker">
          <h2>GPU worker</h2>
          <label className="field">
            Address
            <input
              type="url"
              value={endpoint}
              placeholder="https://your-gpu-worker.example.com"
              disabled={locked}
              onChange={(e) => {
                setEndpoint(e.target.value);
                C('unchecked');
              }}
            />
          </label>
          <label className="field">
            Access key
            <input
              type="password"
              autoComplete="off"
              value={accessKey}
              placeholder="Not needed for a local worker"
              disabled={locked}
              onChange={(e) => setAccessKey(e.target.value.trim())}
            />
          </label>
          <button
            type="button"
            className="btn"
            disabled={connection === 'checking' || busy}
            onClick={check}
          >
            Test connection
          </button>
          {LOCAL_PAGE ? (
            endpoint !== LOCAL_API && (
              <button
                type="button"
                className="btn"
                disabled={locked}
                onClick={() => {
                  setEndpoint(LOCAL_API);
                  C('unchecked');
                }}
              >
                Use the worker on this computer
              </button>
            )
          ) : (
            <p className="muted">
              To use your own GPU, start both services with Docker Compose and open
              http://localhost:5173 on that computer.
            </p>
          )}
        </section>

        <section className="tile pad log">
          <h2>Latest log line</h2>
          <pre>{job?.last_log || 'The worker’s output appears here while a job runs.'}</pre>
        </section>
      </main>
    </>
  );
}

/* Focus follows the pointer, as in Hyprland */
const focusTile = (event) => {
  const tile = event.target instanceof Element && event.target.closest('.tile');
  if (!tile) return;
  document.querySelectorAll('.tile.on').forEach((other) => other.classList.remove('on'));
  tile.classList.add('on');
};
document.addEventListener('pointerover', focusTile);
document.addEventListener('focusin', focusTile);

createRoot(document.getElementById('root')).render(<App />);
