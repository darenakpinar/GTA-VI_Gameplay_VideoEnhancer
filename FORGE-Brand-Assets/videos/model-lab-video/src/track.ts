// Frame lookups into the capture log (capture/track.json): the real mouse path and the clicked agents' screen boxes.
// The footage starts at track.t0, so composition frame f maps to wall time t0 + f / FPS.
import track from './data/track.json';
import timemap from './data/timemap.json';

export const FPS = 30;
/** Footage frames trimmed from the start (composition frame 0 = footage frame FOOTAGE_TRIM). */
export const FOOTAGE_TRIM = 0;

// public/footage.mp4 plays the zoom-in window at half speed (capture/build-footage.py). These map composition time to
// capture time and back, so overlays and event frames stay locked to the footage.
const TM = timemap as { stretchStart: number; stretchLen: number; factor: number };
const srcTime = (outT: number) => {
  if (outT < TM.stretchStart) return outT;
  if (outT < TM.stretchStart + TM.stretchLen * TM.factor) return TM.stretchStart + (outT - TM.stretchStart) / TM.factor;
  return outT - TM.stretchLen * (TM.factor - 1);
};
const outTime = (srcT: number) => {
  if (srcT < TM.stretchStart) return srcT;
  if (srcT < TM.stretchStart + TM.stretchLen) return TM.stretchStart + (srcT - TM.stretchStart) * TM.factor;
  return srcT + TM.stretchLen * (TM.factor - 1);
};

type Rect = { x: number; y: number; w: number; h: number; label: string } | null;
type Tick = { t: number; mouse: { x: number; y: number }; rects: Record<string, Rect> };

const ticks = track.ticks as Tick[];
const T0 = track.t0 as number;

export const AGENT_A = track.targets.first as string; // Training core agent (clicked first)
export const AGENT_B = track.targets.second as string; // Frame synthesis agent (clicked second)

const eventFrame = (name: string) => {
  const e = (track.events as { name: string; t: number }[]).find((x) => x.name === name);
  if (!e) throw new Error(`missing capture event ${name}`);
  return Math.round(outTime(e.t - T0) * FPS) - FOOTAGE_TRIM;
};
export const EVT = {
  fly1: eventFrame('fly1'),
  click1: eventFrame('click1'),
  fly2: eventFrame('fly2'),
  click2: eventFrame('click2'),
  pullback: eventFrame('pullback'),
};

function bracket(f: number): [Tick, Tick, number] {
  const t = T0 + srcTime((f + FOOTAGE_TRIM) / FPS);
  let i = 0;
  while (i < ticks.length - 2 && ticks[i + 1].t < t) i++;
  const a = ticks[i], b = ticks[i + 1];
  const k = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-6, b.t - a.t)));
  return [a, b, k];
}

export function mouseAt(f: number) {
  const [a, b, k] = bracket(f);
  return { x: a.mouse.x + (b.mouse.x - a.mouse.x) * k, y: a.mouse.y + (b.mouse.y - a.mouse.y) * k };
}

/** Agent box at frame f (screen px), interpolated; falls back to the nearest logged box. */
export function agentAt(id: string, f: number) {
  const [a, b, k] = bracket(f);
  const ra = a.rects[id], rb = b.rects[id];
  const r = ra && rb ? { x: ra.x + (rb.x - ra.x) * k, y: ra.y + (rb.y - ra.y) * k, w: ra.w + (rb.w - ra.w) * k, h: ra.h + (rb.h - ra.h) * k } : ra ?? rb;
  if (r) return r;
  const t = T0 + srcTime((f + FOOTAGE_TRIM) / FPS);
  const near = ticks.filter((x) => x.rects[id]).sort((p, q) => Math.abs(p.t - t) - Math.abs(q.t - t))[0];
  const n = near?.rects[id];
  return n ? { x: n.x, y: n.y, w: n.w, h: n.h } : { x: 960, y: 540, w: 100, h: 120 };
}

export const ZONES_END = track.zonesEnd as Record<string, number[]>;
/** What each clicked agent said (the site's own speech bubble, logged at capture). */
export const BUBBLES = track.bubbles as Record<string, string>;
