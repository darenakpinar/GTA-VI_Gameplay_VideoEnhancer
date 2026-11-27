import { describe, expect, it } from "vitest";
import { idleTime, pauseTime, Throughput } from "../../../public/browser-gpu/timing.mjs";
import { filterParams, gradeChroma, gradeLuma, measure, NO_FILTERS, tune } from "../../../public/browser-gpu/tune.mjs";

describe("local render timing", () => {
  it("paces completed GPU batches at 25, 50 and 100 percent", () => {
    expect([25, 50, 100].map((effort) => idleTime(20, effort))).toEqual([
      60, 20, 0,
    ]);
  });
});

describe("local render time estimate", () => {
  it("shows Estimating until enough batches span the minimum window", () => {
    const pace = new Throughput({ windowMs: 10_000, minMs: 2_000, minSamples: 4 });
    pace.push(0, 0);
    pace.push(500, 10);
    pace.push(1_000, 20);
    expect(pace.eta(1_000, 20)).toBeNull();
    pace.push(2_000, 40);
    // 40 frames in 2 s = 20 frames/s; 960 left.
    expect(pace.eta(1_000, 40)).toBeCloseTo(48);
  });
  it("follows a throughput change once old samples leave the window", () => {
    const pace = new Throughput({ windowMs: 4_000, minMs: 1_000, minSamples: 2 });
    for (let t = 0; t <= 10_000; t += 500) pace.push(t, t / 50); // 20 fps
    for (let t = 10_500; t <= 20_000; t += 500)
      pace.push(t, 200 + (t - 10_000) / 100); // 10 fps
    expect(pace.eta(1_295, 295)).toBeCloseTo(100);
  });
  it("scales the last rate after an effort change, then recalibrates", () => {
    const pace = new Throughput({ windowMs: 10_000, minMs: 1_000, minSamples: 2 });
    pace.push(0, 0);
    pace.push(2_000, 40); // 20 fps at 100%
    pace.reset(50 / 100);
    expect(pace.eta(240, 40)).toBeCloseTo(20); // provisional 10 fps
    pace.push(3_000, 40);
    pace.push(5_000, 70); // measured 15 fps
    expect(pace.eta(220, 70)).toBeCloseTo(10);
  });
});

describe("local render pacing with queued GPU work", () => {
  it("targets busy × 100 / effort per pair, counting time already spent", () => {
    expect(pauseTime(20, 20, 50)).toBe(20);
    expect(pauseTime(20, 5, 50)).toBe(35);
    expect(pauseTime(20, 5, 25)).toBe(75);
    expect(pauseTime(20, 100, 50)).toBe(0);
    expect(pauseTime(20, 5, 100)).toBe(0);
  });
});

// Deterministic test images: a textured scene with soft and hard edges, optionally with
// grain, 8×8 block steps or a blur.
function scene(
  width: number,
  height: number,
  { grain = 0, blocks = 0, blur = 0 }: { grain?: number; blocks?: number; blur?: number } = {},
) {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const gauss = () => Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random());
  const base = new Float64Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      base[y * width + x] =
        60 + 0.3 * y + (Math.floor(x / 37) % 2 ? 90 : 0) + 6 * Math.sin(x / 9) * Math.cos(y / 11);
  let img = base;
  for (let pass = 0; pass < blur; pass++) {
    const next = new Float64Array(img.length);
    for (let i = 0; i < img.length; i++) {
      const x = i % width;
      next[i] = (img[i - (x > 0 ? 1 : 0)] + 2 * img[i] + img[i + (x < width - 1 ? 1 : 0)]) / 4;
    }
    img = next;
  }
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    const block = blocks ? ((Math.floor(x / 8) * 7 + Math.floor(y / 8) * 3) % 5 - 2) * blocks : 0;
    out[i] = Math.max(0, Math.min(255, Math.round(img[i] + grain * gauss() + block)));
  }
  return out;
}

describe("per-video filter tuning", () => {
  const W = 320, H = 180;
  it("measures grain as noise but not edges or texture", () => {
    const clean = measure(scene(W, H), W, H);
    const grainy = measure(scene(W, H, { grain: 4 }), W, H);
    expect(clean.noise).toBeLessThan(0.8);
    expect(grainy.noise).toBeGreaterThan(3);
    expect(grainy.noise).toBeLessThan(5);
  });
  it("measures steps on the 8-pixel grid as blocking", () => {
    expect(measure(scene(W, H), W, H).blocking).toBeLessThan(1.1);
    expect(measure(scene(W, H, { blocks: 1 }), W, H).blocking).toBeGreaterThan(1.4);
  });
  it("measures blurred edges as softer", () => {
    const sharp = measure(scene(W, H), W, H).sharpness!;
    const soft = measure(scene(W, H, { blur: 3 }), W, H).sharpness!;
    expect(sharp).toBeGreaterThan(0.8);
    expect(soft).toBeLessThan(sharp - 0.2);
  });
  it("cleans compressed or noisy sources and sharpens them less", () => {
    const stats = [{ noise: 0.5, blocking: 1.0, sharpness: 0.5 }];
    const clean = tune(stats, 1, 0.15);
    const starved = tune(stats, 1, 0.015);
    const noisy = tune([{ noise: 5, blocking: 1.0, sharpness: 0.5 }], 1, 0.15);
    expect(clean.compression).toBe(0);
    expect(clean.noise).toBe(0);
    expect(starved.compression).toBe(100);
    expect(noisy.noise).toBe(100);
    expect(starved.sharpen).toBeLessThan(clean.sharpen);
    expect(noisy.sharpen).toBeLessThan(clean.sharpen);
  });
  it("sharpens upscales and soft sources more, with halo limiting to match", () => {
    const at = (sharpness: number, scale: number) => tune([{ noise: 0.5, blocking: 1, sharpness }], scale, 0.15);
    expect(at(0.52, 2).sharpen).toBeGreaterThan(at(0.52, 1).sharpen);
    expect(at(0.36, 1).sharpen).toBeGreaterThan(at(0.52, 1).sharpen);
    expect(at(0.36, 2).dehalo).toBeGreaterThan(at(0.52, 1).dehalo);
    expect(at(0.52, 2).antialias).toBeGreaterThan(at(0.52, 1).antialias);
  });
  it("uses the median frame and tolerates missing measurements", () => {
    const frames = [0.4, 0.5, 9, 0.45].map((noise) => ({ noise, blocking: 1, sharpness: null }));
    expect(tune(frames, 1, null).noise).toBe(0);
    expect(tune([], 1, null)).toMatchObject(NO_FILTERS);
  });
  it("turns every filter off at zero strength", () => {
    const off = filterParams(NO_FILTERS);
    expect(off).toMatchObject({ alpha: 0, spatial: 0, chroma: 0, blend: 0, sharpen: 0, detail: 0, antialias: 0 });
    expect(off.margin).toBeGreaterThan(255);
    const full = filterParams({ compression: 100, noise: 100, sharpen: 100, detail: 100, dehalo: 100, antialias: 100 });
    expect(full.alpha).toBeGreaterThan(0);
    expect(full.margin).toBe(0);
  });
});

describe("cinematic grade", () => {
  const codes = (t: number) => (gradeLuma(t) - t) * 219;
  it("is off for the standard style", () => {
    expect(filterParams(NO_FILTERS).grade).toBe(0);
    expect(filterParams(NO_FILTERS, "cinematic").grade).toBe(1);
    expect(gradeLuma(0.3, 0)).toBe(0.3);
    expect(gradeChroma(140, 110, 0.8, 0)).toEqual([140, 110]);
  });
  it("is a monotonic S-curve that keeps black and white in range", () => {
    let last = -1;
    for (let i = 0; i <= 1000; i++) {
      const y = gradeLuma(i / 1000);
      expect(y).toBeGreaterThan(last);
      last = y;
    }
    expect(gradeLuma(0)).toBeGreaterThan(0);
    expect(gradeLuma(1)).toBeLessThan(1);
  });
  it("deepens shadows, holds mid-grey and brightens highlights", () => {
    expect(codes(0.2)).toBeLessThan(-3);
    expect(Math.abs(codes(0.45))).toBeLessThan(1);
    expect(codes(0.7)).toBeGreaterThan(5);
  });
  it("tones shadows teal and highlights warm, leaving mid-grey neutral", () => {
    const [su, sv] = gradeChroma(128, 128, 0.1);
    const [hu, hv] = gradeChroma(128, 128, 0.9);
    expect(su).toBeGreaterThan(128);
    expect(sv).toBeLessThan(128);
    expect(hu).toBeLessThan(128);
    expect(hv).toBeGreaterThan(128);
    const [mu, mv] = gradeChroma(128, 128, 0.47);
    expect(Math.abs(mu - 128) + Math.abs(mv - 128)).toBeLessThan(0.5);
  });
  it("lifts saturation of muted colours more than strong ones", () => {
    const muted = gradeChroma(138, 128, 0.47)[0] - 128;
    const strong = gradeChroma(198, 128, 0.47)[0] - 128;
    expect(muted / 10).toBeGreaterThan(1.05);
    expect(strong / 70).toBeLessThan(1.01);
  });
});
