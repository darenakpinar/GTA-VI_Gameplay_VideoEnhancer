// Single source of truth for the edit (workbench + SFX tables derive from these values).
// Shot boundaries follow the recorded footage: the camera moves and clicks in capture/track.json.
import { EVT } from './track';


export const SHOTS = {
  s1_open: { from: 0, to: EVT.fly1 }, // live overview + title
  s2_train: { from: EVT.fly1, to: EVT.fly2 }, // zoom into Training core, click agent A, lock-on, telemetry
  s3_predict: { from: EVT.fly2, to: EVT.pullback }, // pan to Frame synthesis, click agent B, lock-on
  s4_power: { from: EVT.pullback, to: EVT.pullback + 94 }, // pull back, $FORGE -> agents -> frames flylines
  s5_brand: { from: EVT.pullback + 94, to: EVT.pullback + 94 + 44 }, // wordmark + team credit, hold >= 1 s
} as const;

// Total length follows the recorded footage (~13.4 s); the brand card always keeps its 44 f.
export const DURATION = SHOTS.s5_brand.to;

// Caption windows (fully settled text gets ~1 s where the footage allows).
export const CAPTION = {
  s1: { from: 0, start: 2, to: SHOTS.s1_open.to + 20 }, // title settles ~f37 and stays through the zoom start (>= 1 s still)
  s2: { from: SHOTS.s1_open.to + 22, start: SHOTS.s1_open.to + 24, to: SHOTS.s2_train.to }, // scramble settles ~f137
  s3: { from: SHOTS.s3_predict.from + 6, start: SHOTS.s3_predict.from + 8, to: SHOTS.s3_predict.to }, // enters during the pan, ~1 s still
  s4: { from: SHOTS.s4_power.from + 8, start: SHOTS.s4_power.from + 10, to: SHOTS.s4_power.to },
} as const;
export const SCRAMBLE_WINDOW = 66; // scramble card's 96 f window compressed to 66 f (27 glyphs, ~1.5 f per lock)

// Reticle lock frames coincide with the real clicks (the lock is the shot's hit point).
export const LOCK = { a: EVT.click1, b: EVT.click2 } as const;

// Token-flow beats inside s4. Relay gap 8 f (card demo: 14 f), shortened to fit 13 s; both pulses finish before the cut.
export const FLOW = {
  dimIn: SHOTS.s4_power.from,
  node1: SHOTS.s4_power.from + 6,
  node2: SHOTS.s4_power.from + 10,
  node3: SHOTS.s4_power.from + 14,
  line1: SHOTS.s4_power.from + 14,
  line2: SHOTS.s4_power.from + 44,
  out: SHOTS.s4_power.to,
} as const;
export const LINE_GROW = 22; // flyline-arc: 22 f out-cubic growth

// End card: background covers the (still dimmed) world first, then the wordmark lands in 10 f and holds 34 f.
export const END = { cross: SHOTS.s5_brand.from - 6, mark: SHOTS.s5_brand.from, markLanded: SHOTS.s5_brand.from + 10, credit: SHOTS.s5_brand.from - 10 } as const; // credit settles ~14 f into the card -> >= 30 f hold
