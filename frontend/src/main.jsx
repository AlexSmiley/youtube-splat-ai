import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import * as Splat from '@mkkellogg/gaussian-splats-3d';
import './style.css';
const LOCAL_PAGE = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const LOCAL_API = 'http://localhost:8000';
const DEFAULT_API = import.meta.env.VITE_API_URL || (LOCAL_PAGE ? LOCAL_API : '');
function StageProgress({ label, done, total, complete, active, cached, failed }) {
  const known = Number.isFinite(total) && total > 0;
  const percent = complete
    ? 100
    : known
      ? Math.min(99, Math.floor(((done || 0) * 100) / total))
      : 0;
  return (
    <div style={{ margin: '16px 0' }}>
      <label>
        {label} —{' '}
        {cached
          ? 'Cached · 100%'
          : complete
            ? '100%'
            : known
              ? percent + '%'
              : active
                ? 'Processing…'
                : 'Waiting'}
        <progress
          aria-label={label}
          max={100}
          value={active && !known ? undefined : percent}
          style={{ width: '100%', height: '18px', accentColor: failed ? '#dc2626' : '#2563eb' }}
        />
      </label>
      <small>
        {known
          ? (done || 0) + ' / ' + total + (label === 'Frame extraction' ? ' frames' : ' iterations')
          : 'Waiting for counters'}
        {failed ? ' · Failed' : ''}
      </small>
    </div>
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
  const stages = ['download', 'frames', 'reconstruction', 'training', 'export'];
  const progress =
    job?.status === 'completed'
      ? 100
      : ({ download: 5, frames: 10, reconstruction: 20, training: 50, export: 95 }[stage] ?? 0);
  const activeJob = !!id && !['completed', 'failed'].includes(job?.status);
  useEffect(() => {
    if (!id) return;
    let active = true;
    const poll = async () => {
      try {
        const r = await fetch(`${API}/jobs/${id}`);
        if (!r.ok) throw Error(await r.text());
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
      if (!API) throw Error('Enter the GPU backend HTTPS URL.');
      const u = new URL(API);
      if (
        u.protocol !== 'https:' &&
        !(
          LOCAL_PAGE &&
          u.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
        )
      )
        throw Error('Use an HTTPS backend URL.');
      const r = await fetch(API + '/health', { signal: AbortSignal.timeout(8000) });
      if (!r.ok || (await r.json()).status !== 'ok') throw Error('Backend health check failed');
      C('connected');
      X('');
      return true;
    } catch (e) {
      C('offline');
      X(
        e instanceof TypeError
          ? 'Cannot reach GPU backend. Check HTTPS, server availability and allowed CORS origin.'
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
      const [frames, iterations] = { fast: [100, 3000], balanced: [200, 7000], high: [400, 30000] }[
        quality
      ];
      let r;
      if (source === 'upload') {
        if (!file) throw Error('Choose a video file');
        if (file.size > 500 * 1024 * 1024) throw Error('Video exceeds 500 MiB');
        const body = new FormData();
        body.append('video', file);
        body.append('engine', engine);
        body.append('frames', frames);
        body.append('iterations', iterations);
        r = await fetch(API + '/jobs/upload', { method: 'POST', headers: auth, body });
      } else {
        r = await fetch(API + '/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...auth },
          body: JSON.stringify({ url, engine, frames, iterations }),
        });
      }
      if (r.status === 401 || r.status === 403)
        throw Error(
          'The worker refused the job: enter the access key configured as WORKER_ACCESS_KEY.',
        );
      if (r.status === 429)
        throw Error('The worker queue is full. Try again when the current jobs finish.');
      if (!r.ok) throw Error(await r.text());
      I((await r.json()).id);
    } catch (e) {
      X(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <main>
      <header>
        RECONSTRUCTION STUDIO <h1>YouTube Splat AI</h1>
        <p>Turn authorized video into an explorable 3D scene.</p>
      </header>
      <section>
        <h2>GPU backend connection</h2>
        {LOCAL_PAGE ? (
          <button
            type="button"
            disabled={busy || !!id}
            onClick={() => {
              setEndpoint(LOCAL_API);
              C('unchecked');
            }}
          >
            Use local backend
          </button>
        ) : (
          <p>
            For local GPU processing, start both services with Docker Compose and open
            http://localhost:5173 on your computer.
          </p>
        )}
        <label>
          Backend URL
          <input
            type="url"
            value={endpoint}
            placeholder="https://your-gpu-worker.example.com"
            disabled={busy || !!id}
            onChange={(e) => {
              setEndpoint(e.target.value);
              C('unchecked');
            }}
          />
        </label>
        <label>
          Access key
          <input
            type="password"
            autoComplete="off"
            value={accessKey}
            placeholder="WORKER_ACCESS_KEY (not needed for a local worker)"
            disabled={busy || !!id}
            onChange={(e) => setAccessKey(e.target.value.trim())}
          />
        </label>
        <button type="button" disabled={connection === 'checking' || busy} onClick={check}>
          Test connection
        </button>
        <p>
          {connection === 'connected'
            ? 'Backend connected'
            : connection === 'offline'
              ? 'Backend unavailable'
              : connection === 'checking'
                ? 'Checking backend…'
                : 'Configure and test your GPU worker before generating.'}
        </p>
      </section>
      <form onSubmit={submit}>
        <label>
          Video source
          <select value={source} onChange={(e) => S(e.target.value)}>
            <option value="youtube">YouTube URL</option>
            <option value="upload">Upload from device</option>
          </select>
        </label>
        {source === 'youtube' ? (
          <label>
            Video URL
            <input value={url} onChange={(e) => U(e.target.value)} required type="url" />
          </label>
        ) : (
          <label>
            Choose video (max 500 MiB)
            <input
              type="file"
              accept=".mp4,.mov,.avi,.webm,.mkv,.m4v"
              required
              onChange={(e) => F(e.target.files[0] || null)}
            />
            {file && (
              <small>
                {file.name} — {(file.size / 1048576).toFixed(1)} MiB
              </small>
            )}
          </label>
        )}
        <label>
          Engine
          <select value={engine} onChange={(e) => E(e.target.value)}>
            <option value="gsplat">Splatfacto / gsplat</option>
            <option value="keras">Keras (experimental)</option>
          </select>
        </label>
        <label>
          Quality
          <select value={quality} onChange={(e) => Q(e.target.value)}>
            {['fast', 'balanced', 'high'].map((q) => (
              <option key={q}>{q}</option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={allowed} onChange={(e) => A(e.target.checked)} /> I have
          permission to process this video.
        </label>
        <button
          disabled={
            busy ||
            !API ||
            !allowed ||
            (source === 'upload' && !file) ||
            (!!id && !['failed', 'completed'].includes(job?.status))
          }
        >
          {busy ? 'Submitting video…' : 'Generate Gaussian Splat'}
        </button>
      </form>
      <section>
        <h2>Training dashboard</h2>
        <div className="job-progress" aria-live="polite">
          <label htmlFor="job-progress">
            {job?.status === 'completed'
              ? 'Completed — 100%'
              : job?.status === 'failed'
                ? 'Failed during ' + (stage || 'startup')
                : activeJob
                  ? (stage || 'Queued') + ' — stage estimate ' + progress + '%'
                  : 'Ready — 0%'}
          </label>
          <progress
            id="job-progress"
            max={100}
            value={progress}
            style={{
              width: '100%',
              height: '20px',
              accentColor: job?.status === 'failed' ? '#dc2626' : '#2563eb',
            }}
          />
          <small>
            {activeJob
              ? 'Processing… progress is estimated by stage, not elapsed time.'
              : job?.status === 'failed'
                ? 'See the error and training log below.'
                : ''}
          </small>
          <ol>
            {stages.map((s, i) => (
              <li key={s} style={{ fontWeight: s === stage ? 'bold' : 'normal' }}>
                {job?.status === 'completed' || stages.indexOf(stage) > i
                  ? '✓ '
                  : s === stage
                    ? '→ '
                    : ''}
                {s === 'download'
                  ? 'Video preparation'
                  : s === 'frames'
                    ? 'Frame extraction'
                    : s === 'reconstruction'
                      ? 'COLMAP reconstruction'
                      : s === 'training'
                        ? 'Gaussian Splat training'
                        : 'Model export'}
              </li>
            ))}
          </ol>
        </div>
        <StageProgress
          label="Frame extraction"
          done={job?.frames_done}
          total={job?.frames_total}
          complete={job?.frames_complete}
          cached={job?.frames_cached}
          active={activeJob && stage === 'frames'}
          failed={job?.status === 'failed' && stage === 'frames'}
        />
        <StageProgress
          label="Gaussian Splat training"
          done={job?.training_done}
          total={job?.training_total}
          complete={job?.training_total > 0 && job?.training_done === job?.training_total}
          active={activeJob && stage === 'training'}
          failed={job?.status === 'failed' && stage === 'training'}
        />
        <p>
          {job?.status || 'Ready'} {job?.stage && ' / ' + job.stage}
        </p>
        {job?.download_cached && <p>✓ Cached video reused</p>}
        {job?.frames_cached && <p>✓ Cached frames reused</p>}
        <pre>{job?.last_log || 'Training logs will appear here.'}</pre>
        <p role="alert">{error || job?.error}</p>
      </section>
      <section>
        <h2>3D viewer</h2>
        <div ref={host} className="viewer" />
        {model && <a href={API + model}>Download PLY</a>}
      </section>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
