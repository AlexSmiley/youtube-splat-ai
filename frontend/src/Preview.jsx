import React, { useEffect, useRef } from 'react';

const mix = (a, b, t) => a + (b - a) * t;
/** Repeatable pseudo-random numbers, so the scene keeps its shape between draws. */
const noise = (i, k) => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** Points on a small lighthouse on a rock, standing in for whatever the video shows. */
const POINTS = Array.from({ length: 9000 }, (_, i) => {
  const turn = noise(i, 1) * Math.PI * 2;
  const kind = noise(i, 2);
  let r;
  let y;
  let glow = 0.35;
  if (kind < 0.52) {
    y = noise(i, 3) * 2.1;
    r = mix(0.42, 0.26, y / 2.1);
    glow = Math.floor(y / 0.42) % 2 ? 0.95 : 0.4; // painted bands
  } else if (kind < 0.62) {
    y = 2.1 + noise(i, 3) * 0.08;
    r = Math.sqrt(noise(i, 4)) * 0.42;
    glow = 0.8;
  } else if (kind < 0.72) {
    y = 2.18 + noise(i, 3) * 0.36;
    r = 0.19;
    glow = 1;
  } else if (kind < 0.77) {
    const t = noise(i, 3);
    y = 2.54 + t * 0.26;
    r = 0.26 * (1 - t);
    glow = 0.6;
  } else {
    r = 0.4 + Math.pow(noise(i, 3), 0.7) * 1.15;
    y = -0.45 * Math.pow((r - 0.4) / 1.15, 1.6) + noise(i, 4) * 0.12 * Math.sin(turn * 5 + r * 4);
    glow = 0.3 + 0.2 * noise(i, 5);
  }
  return [Math.cos(turn) * r, y, Math.sin(turn) * r, glow];
});

/**
 * Explains the reconstruction: a ring of cameras, one for every few frames, around a cloud that
 * gets denser with training. `frames` and `trained` run from 0 to 1 while a job is working.
 */
export default function Preview({ frameCount, iterations, frames, trained }) {
  const canvas = useRef(null);
  const yaw = useRef(0.5);
  const draw = useRef(() => {});

  draw.current = () => {
    const node = canvas.current;
    const width = node?.clientWidth;
    const height = node?.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    node.width = width * ratio;
    node.height = height * ratio;
    const g = node.getContext('2d');
    g.scale(ratio, ratio);
    const cy = Math.cos(yaw.current);
    const sy = Math.sin(yaw.current);
    const pitch = 0.34;
    const zoom = Math.min(height / 3.7, width / 5.6);
    const project = ([x, y, z]) => {
      const rx = x * cy + z * sy;
      const rz = z * cy - x * sy;
      const up = y - 0.95;
      const depth = 7 / (7 + rz * Math.cos(pitch) - up * Math.sin(pitch));
      return [
        width / 2 + rx * zoom * depth,
        height * 0.52 - (up * Math.cos(pitch) + rz * Math.sin(pitch)) * zoom * depth,
        depth,
      ];
    };
    const line = (color, points) => {
      g.strokeStyle = color;
      g.beginPath();
      points.forEach((p) => g.lineTo(p[0], p[1]));
      g.stroke();
    };

    g.lineWidth = 1;
    for (const r of [0.9, 1.6, 2.3])
      line(
        'rgba(160, 208, 245, .1)',
        Array.from({ length: 97 }, (_, i) =>
          project([Math.cos((i * Math.PI) / 48) * r, -0.46, Math.sin((i * Math.PI) / 48) * r]),
        ),
      );

    const quality = 0.35 + 0.65 * Math.min(1, Math.log10(iterations / 1000) / Math.log10(30));
    const shown = Math.round(POINTS.length * quality * (0.04 + 0.96 * trained));
    const size = mix(2.4, 1.3, quality);
    for (let i = 0; i < shown; i++) {
      const p = POINTS[i];
      const [x, y, depth] = project(p);
      const near = Math.max(0, Math.min(1, (depth - 0.75) * 1.7));
      const v = p[3];
      g.fillStyle = `rgba(${mix(60, 235, v * v) | 0}, ${mix(130, 246, v) | 0}, 255, ${0.25 + 0.6 * near})`;
      g.fillRect(x, y, size * depth, size * depth);
    }

    const cameras = Math.round(frameCount / 5);
    for (let i = 0; i < cameras; i++) {
      const a = (i / cameras) * Math.PI * 2;
      const lift = 1.05 + 0.5 * Math.sin(a * 2);
      const eye = [Math.cos(a) * 2.45, lift, Math.sin(a) * 2.45];
      const on = i / cameras < frames;
      const inward = [-Math.cos(a), (0.9 - lift) * 0.4, -Math.sin(a)];
      const side = [-Math.sin(a), 0, Math.cos(a)];
      const corner = (u, v) =>
        project(
          eye.map((e, k) => e + inward[k] * 0.16 + side[k] * u * 0.08 + (k === 1 ? v * 0.05 : 0)),
        );
      const tip = project(eye);
      const frame = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)];
      const color = on
        ? `rgba(147, 211, 255, ${0.25 + 0.55 * tip[2] ** 3 * 0.8})`
        : 'rgba(160, 208, 245, .13)';
      line(color, frame);
      for (const p of frame.slice(0, 4)) line(color, [tip, p]);
    }
  };

  useEffect(() => draw.current(), [frameCount, iterations, frames, trained]);
  useEffect(() => {
    const observer = new ResizeObserver(() => draw.current());
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, []);

  return (
    <canvas
      ref={canvas}
      className="preview"
      role="img"
      aria-label={`Illustration: ${frameCount} video frames placed as cameras around a 3D scene`}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.buttons) return;
        yaw.current += e.movementX * 0.008;
        draw.current();
      }}
    />
  );
}
