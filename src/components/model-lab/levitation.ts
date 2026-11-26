import type { ZoneId } from "./types";

// Separate oscillators give each free body a little drift. Workers, labels and
// magnetic endpoints sample the same displacement as the surface beneath them.
const phases: Record<ZoneId, number> = {
  intake: 0.8,
  evaluation: 2.9,
  core: 0,
  frames: 4.7,
  rest: 1.8,
  upscale: 3.7,
};

export function deckLift(id: ZoneId, seconds: number) {
  return Math.sin(seconds * 0.77 + phases[id]) * 0.105;
}
export function bridgeLift(id: ZoneId, seconds: number) {
  return Math.sin(seconds * 0.98 + phases[id] + 1.3) * 0.135;
}
export function gapLength(length: number) {
  return Math.min(1.45, length * 0.29);
}
