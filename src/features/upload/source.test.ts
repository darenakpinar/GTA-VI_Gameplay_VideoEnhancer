import { describe, expect, it } from "vitest";
import {
  avcLevel,
  cadence,
  checkCrop,
  conform,
  detectBars,
  fit,
  geometry,
  MAX_SECONDS,
  readMode,
  route,
  trimWindow,
  windowFrames,
} from "../../../public/browser-gpu/source.mjs";

const grid = (rate: number, count: number, start = 0) =>
  Array.from({ length: count }, (_, i) => Math.round((start + i / rate) * 90000) / 90000);

describe("conform", () => {
  it.each([24000 / 1001, 25, 30000 / 1001, 30, 50, 60])("maps constant %d FPS one to one", (rate) => {
    const times = grid(rate, 120, 1.25);
    const result = conform(times);
    expect(result.rate).toBe(rate);
    expect(result.vfr).toBe(false);
    expect(Array.from(result.slots)).toEqual(times.map((_, i) => i));
  });
  it("snaps jittered phone timestamps to the grid without dropping frames", () => {
    const times = grid(30, 90).map((t, i) => t + ((i % 7) - 3) * 0.002);
    const result = conform(times);
    expect(result.rate).toBe(30);
    expect(result.vfr).toBe(true);
    expect(result.slots.length).toBe(90);
    expect(result.dropped).toBe(0);
    expect(result.repeated).toBe(0);
    expect(result.jitter).toBeCloseTo(0.006, 3);
  });
  it("repeats the previous frame across a gap", () => {
    const times = grid(30, 90).filter((_, i) => i !== 40 && i !== 41);
    const result = conform(times);
    expect(result.slots.length).toBe(90);
    expect(result.repeated).toBe(2);
    expect(result.slots[39]).toBe(39);
    // Slots 40 and 41 take the nearest neighbours.
    expect([result.slots[40], result.slots[41]]).toEqual([39, 40]);
    expect(result.slots[42]).toBe(40);
  });
  it("drops frames that arrive faster than the grid", () => {
    const times = [...grid(30, 60)];
    times.splice(30, 0, times[29] + 0.004);
    const result = conform(times);
    expect(result.slots.length).toBe(60);
    expect(result.dropped).toBe(1);
  });
  it("conforms a screen recording whose extra frames land between its 30 FPS frames", () => {
    // Mac screen capture: frames on a 120 Hz tick, mostly 1/30 s apart, with extra frames
    // whenever the screen changes (about 33.5 FPS on average).
    const pattern = [4, 4, 2, 4, 4, 1, 3, 4, 4, 2, 5, 4, 4, 4, 2, 4];
    let tick = 0;
    const times = Array.from({ length: 890 }, (_, i) => (tick += i ? pattern[i % pattern.length] : 0) / 120);
    const result = conform(times, 1 / 600);
    expect(result.rate).toBe(30);
    expect(result.vfr).toBe(true);
    expect(result.dropped).toBeGreaterThan(0);
    expect(result.slots.length).toBe(Math.round(times[times.length - 1] * 30) + 1);
  });
  it("rejects rates it cannot double or keep", () => {
    expect(() => conform(grid(15, 40))).toThrow(/Unsupported frame rate/);
    expect(() => conform(grid(120, 40))).toThrow(/Unsupported frame rate/);
    expect(() => conform([0])).toThrow(/two frames/);
  });
});

describe("geometry", () => {
  it("keeps 16:9 landscape on the matching canvas", () => {
    expect(geometry({ width: 1280, height: 720 })).toMatchObject({
      transpose: false, canvasW: 1280, canvasH: 720, outW: 1280, outH: 720,
    });
    expect(geometry({ width: 1920, height: 1080 }, 2160)).toMatchObject({
      canvasW: 1920, canvasH: 1080, outW: 3840, outH: 2160, scale: 2,
    });
  });
  it("keeps the source shape and pads smaller clips into a canvas", () => {
    expect(geometry({ width: 960, height: 720 }, 1440)).toMatchObject({
      canvasW: 1280, canvasH: 720, outW: 1920, outH: 1440,
    });
  });
  it("transposes portrait-coded clips for the landscape model", () => {
    expect(geometry({ width: 1080, height: 1920 }, 2160)).toMatchObject({
      transpose: true, workW: 1920, workH: 1080, canvasW: 1920, outW: 2160, outH: 3840,
    });
  });
  it("reports the displayed size of rotated clips", () => {
    expect(geometry({ width: 1920, height: 1080, rotation: 90 })).toMatchObject({
      transpose: false, displayW: 1080, displayH: 1920,
    });
  });
  it("processes clips that fit a canvas at their own size", () => {
    expect(geometry({ width: 1920, height: 1080 })).toMatchObject({
      procW: 1920, procH: 1080, downscaled: false, cropX: 0, cropY: 0, cropW: 1920, cropH: 1080,
    });
    expect(geometry({ width: 1280, height: 720 }, 1440).scale).toBe(2);
  });
  it("scales a Retina screen recording down to the 1080p canvas, keeping its shape", () => {
    const geo = geometry({ width: 2904, height: 1694 }, 2160);
    expect(geo).toMatchObject({
      downscaled: true, procW: 1851, procH: 1080, workW: 1851, workH: 1080,
      canvasW: 1920, canvasH: 1080, outW: 3702, outH: 2160, scale: 2,
    });
    // Original keeps the source size.
    expect(geometry({ width: 2904, height: 1694 })).toMatchObject({ outW: 2904, outH: 1694, procW: 1851 });
    expect(() => geometry({ width: 2904, height: 1694 }, 1440)).toThrow(/larger than the source/);
  });
  it("scales 4K and ultrawide clips to the largest canvas that fits", () => {
    expect(geometry({ width: 3840, height: 2160 })).toMatchObject({ procW: 1920, procH: 1080, outW: 3840, outH: 2160, scale: 2 });
    expect(geometry({ width: 2560, height: 1080 })).toMatchObject({ procW: 1920, procH: 810, canvasW: 1920 });
  });
  it("scales portrait captures on the transposed canvas", () => {
    expect(geometry({ width: 2160, height: 3840 })).toMatchObject({
      transpose: true, procW: 1080, procH: 1920, workW: 1920, workH: 1080, outW: 2160, outH: 3840,
    });
  });
  it("works on the cropped picture", () => {
    // 2.39:1 letterbox inside 1920×1080.
    const geo = geometry({ width: 1920, height: 1080 }, 2160, { crop: { x: 0, y: 138, width: 1920, height: 804 } });
    expect(geo).toMatchObject({
      cropY: 138, cropH: 804, procW: 1920, procH: 804, downscaled: false, outW: 5158, outH: 2160,
    });
    expect(() => geometry({ width: 1920, height: 1080 }, null, { crop: { x: 1, y: 0, width: 100, height: 100 } }))
      .toThrow(/crop/);
  });
  it("refuses an output that is not larger than the source", () => {
    expect(() => geometry({ width: 1920, height: 1080 }, 1080)).toThrow(/larger than the source/);
  });
});

describe("route", () => {
  const clip = {
    codec: "hevc", width: 1920, height: 1080, rotation: 90, squarePixels: true, hdr: false,
    decodable: true, audio: [{ codec: "aac", decodable: true }], duration: 10,
  };
  it("renders decodable SDR clips locally", () => {
    expect(route(clip, { aacEncode: true })).toEqual({ path: "local", reasons: [] });
  });
  it.each([
    [{ decodable: false }, /can't decode HEVC/],
    [{ hdr: true }, /HDR/],
    [{ interlaced: true }, /Interlaced/],
    [{ squarePixels: false }, /Non-square/],
    [{ width: 5760, height: 3240 }, /larger than 5120×2880/],
    [{ audio: [{ codec: "opus", decodable: true }] }, /convert opus audio/],
    [{ audio: [{ codec: "flac", decodable: false }] }, /decode flac audio/],
  ])("sends %o to the cloud", (change, reason) => {
    const result = route({ ...clip, ...change }, { aacEncode: false });
    expect(result.path).toBe("cloud");
    expect(result.reasons.join(" ")).toMatch(reason);
  });
  it("converts non-AAC audio locally when the browser has an AAC encoder", () => {
    expect(route({ ...clip, audio: [{ codec: "opus", decodable: true }] }, { aacEncode: true }).path).toBe("local");
  });
  it("renders clips larger than 1080p locally", () => {
    expect(route({ ...clip, width: 2904, height: 1694 }, { aacEncode: true }).path).toBe("local");
    expect(route({ ...clip, width: 3840, height: 2160 }, { aacEncode: true }).path).toBe("local");
  });
  it("asks for a trim when more than 30 seconds would render", () => {
    const long = route({ ...clip, duration: 31 });
    expect(long.path).toBe("none");
    expect(long.reasons.join(" ")).toMatch(/trim handles/);
    expect(route({ ...clip, duration: 95 }, { aacEncode: true }, trimWindow(95)).path).toBe("local");
  });
});

describe("cadence", () => {
  const motion = (i: number) => 3 + (i % 5);
  it("finds a 30 FPS game recorded at 60 and marks the repeats", () => {
    // Frames 0 1 | 2 3 | …: odd frames repeat the even frame before them.
    const diffs = Array.from({ length: 119 }, (_, i) => (i % 2 === 0 ? 0.05 : motion(i)));
    const result = cadence(diffs);
    expect(result.kind).toBe("repeated");
    expect(result.phase).toBe(0);
    expect(result.duplicate[1]).toBe(1);
    expect(result.duplicate[2]).toBe(0);
    expect(result.duplicate.reduce((a: number, b: number) => a + b, 0)).toBe(60);
  });
  it("finds the other phase", () => {
    const diffs = Array.from({ length: 119 }, (_, i) => (i % 2 === 1 ? 0.1 : motion(i)));
    expect(cadence(diffs)).toMatchObject({ kind: "repeated", phase: 1 });
  });
  it("keeps a frame unique when it changed despite its position", () => {
    const diffs = Array.from({ length: 119 }, (_, i) => (i % 2 === 0 ? 0.05 : motion(i)));
    diffs[10] = 4;
    const result = cadence(diffs);
    expect(result.kind).toBe("repeated");
    expect(result.duplicate[11]).toBe(0);
  });
  it("treats genuine 60 FPS motion, mixed and static clips as filter-only", () => {
    expect(cadence(Array.from({ length: 119 }, (_, i) => motion(i))).kind).toBe("genuine");
    expect(cadence(Array.from({ length: 119 }, (_, i) => (i % 6 === 0 ? 0 : motion(i)))).kind).toBe("mixed");
    expect(cadence(Array.from({ length: 119 }, () => 0)).kind).toBe("static");
  });
});

describe("encoder levels and read modes", () => {
  it("keeps today's codec levels and raises them for larger frames", () => {
    expect(avcLevel(1280, 720, 60)).toBe(0x2a);
    expect(avcLevel(1920, 1080, 60)).toBe(0x2a);
    expect(avcLevel(2560, 1440, 60)).toBe(0x33);
    expect(avcLevel(3840, 2160, 60)).toBe(0x34);
    expect(avcLevel(2160, 3840, 60)).toBe(0x34);
    expect(() => avcLevel(8192, 8192, 60)).toThrow(/exceeds/);
  });
  it("reads raw planes only for 8-bit 4:2:0 frames", () => {
    expect(readMode("NV12")).toBe("planes");
    expect(readMode("I420")).toBe("planes");
    expect(readMode(null)).toBe("rgba");
    expect(readMode("I420P10")).toBe("rgba");
  });
});

describe("fit", () => {
  it("keeps sizes that fit a canvas either way round", () => {
    expect(fit(1920, 1080)).toEqual({ width: 1920, height: 1080, downscaled: false });
    expect(fit(1080, 1920)).toEqual({ width: 1080, height: 1920, downscaled: false });
    expect(fit(1440, 1080)).toEqual({ width: 1440, height: 1080, downscaled: false });
  });
  it("scales larger sizes into 1920×1080, keeping the aspect ratio", () => {
    expect(fit(2904, 1694)).toEqual({ width: 1851, height: 1080, downscaled: true });
    expect(fit(1694, 2904)).toEqual({ width: 1080, height: 1851, downscaled: true });
    expect(fit(5120, 2880)).toEqual({ width: 1920, height: 1080, downscaled: true });
    expect(fit(2000, 2000)).toEqual({ width: 1080, height: 1080, downscaled: true });
    expect(fit(3440, 1440)).toEqual({ width: 1920, height: 804, downscaled: true });
  });
});

describe("checkCrop", () => {
  it("defaults to the whole frame and accepts even rectangles inside it", () => {
    expect(checkCrop(null, 1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(checkCrop({ x: 240, y: 0, width: 1440, height: 1080 }, 1920, 1080)).toMatchObject({ x: 240 });
  });
  it.each([
    { x: 1, y: 0, width: 100, height: 100 },
    { x: 0, y: 0, width: 101, height: 100 },
    { x: 1900, y: 0, width: 100, height: 100 },
    { x: 0, y: -2, width: 100, height: 100 },
    { x: 0, y: 0, width: 8, height: 8 },
  ])("refuses %o", (crop) => {
    expect(() => checkCrop(crop, 1920, 1080)).toThrow(/crop/);
  });
});

describe("trimWindow", () => {
  it("renders the whole of a short clip by default", () => {
    expect(trimWindow(12.5)).toEqual({ start: 0, end: 12.5 });
  });
  it("takes the first 30 seconds of a long clip by default", () => {
    expect(trimWindow(95)).toEqual({ start: 0, end: MAX_SECONDS });
  });
  it("keeps a requested window inside the clip and at most 30 seconds long", () => {
    expect(trimWindow(95, { start: 40, end: 65 })).toEqual({ start: 40, end: 65 });
    expect(trimWindow(95, { start: 40, end: 90 })).toEqual({ start: 40, end: 70 });
    expect(trimWindow(95, { start: 80 })).toEqual({ start: 80, end: 95 });
    expect(trimWindow(95, { start: -5, end: 10 })).toEqual({ start: 0, end: 10 });
    expect(trimWindow(26, { start: 3, end: 40 })).toEqual({ start: 3, end: 26 });
  });
  it("never collapses below a second", () => {
    expect(trimWindow(95, { start: 50, end: 50 })).toEqual({ start: 50, end: 51 });
    expect(trimWindow(95, { start: 95, end: 95 })).toEqual({ start: 94, end: 95 });
    expect(trimWindow(0.5, { start: 0.4, end: 0.4 })).toEqual({ start: 0, end: 0.5 });
  });
  it("limits the window to a smaller maximum, such as the free length", () => {
    expect(trimWindow(95, null, 10)).toEqual({ start: 0, end: 10 });
    expect(trimWindow(95, { start: 40, end: 65 }, 10)).toEqual({ start: 40, end: 50 });
    expect(trimWindow(8, null, 10)).toEqual({ start: 0, end: 8 });
    // Never longer than the engine's limit, whatever is asked.
    expect(trimWindow(95, null, 60)).toEqual({ start: 0, end: MAX_SECONDS });
  });
});

describe("windowFrames", () => {
  // 32 FPS-ish capture starting at 1.5 s.
  const times = grid(32, 32 * 60, 1.5);
  it("selects every frame by default window of a short clip", () => {
    const short = times.slice(0, 32 * 20);
    expect(windowFrames(short, trimWindow(20), short[0])).toEqual({ from: 0, to: short.length });
  });
  it("selects the frames shown inside the window", () => {
    const { from, to } = windowFrames(times, { start: 10, end: 40 }, 1.5);
    expect(from).toBe(320);
    expect(to).toBe(320 + 30 * 32);
    expect(times[from]).toBeCloseTo(11.5, 4);
    expect(times[to - 1]).toBeLessThan(41.5);
  });
  it("includes the frame already on screen when the window starts between frames", () => {
    const { from } = windowFrames(times, { start: 10.01, end: 20 }, 1.5);
    expect(times[from]).toBeLessThanOrEqual(11.51);
    expect(times[from + 1]).toBeGreaterThan(11.51);
  });
  it("conforms a trimmed variable-rate window to 30 seconds at most", () => {
    // A Mac screen recording: frames land on the 60 Hz refresh with uneven gaps (about
    // 32 FPS on average); conform snaps it to 30.
    const ticks = [0, 2, 4, 6, 7, 9, 11, 13];
    const vfr = Array.from({ length: 32 * 60 }, (_, i) => 1 + (Math.floor(i / 8) * 15 + ticks[i % 8]) / 60);
    const { from, to } = windowFrames(vfr, trimWindow(60, { start: 12, end: 50 }), vfr[0]);
    const result = conform(vfr.slice(from, to));
    expect(result.rate).toBe(30);
    expect(result.slots.length / result.rate).toBeLessThanOrEqual(MAX_SECONDS + 1 / 30);
  });
});

describe("detectBars", () => {
  const W = 192, H = 108;
  // A frame with picture inside [x0, x1) × [y0, y1), black (limited range) outside.
  const frame = (x0: number, y0: number, x1: number, y1: number, fill = (x: number, y: number) => 60 + ((x * 7 + y * 13) % 150), black = 16) => {
    const luma = new Uint8Array(W * H).fill(black);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) luma[y * W + x] = fill(x, y);
    return luma;
  };
  it("finds letterbox bars", () => {
    const frames = [0, 1, 2].map(() => frame(0, 14, W, 94));
    expect(detectBars(frames, W, H)).toEqual({ x: 0, y: 14, width: W, height: 80 });
  });
  it("finds pillarbox bars on full-range black, rounding outward to even pixels", () => {
    const frames = [0, 1, 2].map(() => frame(25, 0, 167, H, undefined, 0));
    expect(detectBars(frames, W, H)).toEqual({ x: 24, y: 0, width: 144, height: H });
  });
  it("tolerates compression noise in the bars", () => {
    const noisy = frame(0, 14, W, 94);
    for (let i = 0; i < W * 14; i += 37) noisy[i] = 30;
    noisy[5] = 90; // one stray bright pixel in a 192-pixel row
    expect(detectBars([noisy, frame(0, 14, W, 94), frame(0, 14, W, 94)], W, H)).toMatchObject({ y: 14, height: 80 });
  });
  it("never crops picture that is dark in only some frames", () => {
    // A night scene: the top rows are black in one frame but carry picture in another.
    const night = frame(0, 30, W, H);
    const day = frame(0, 0, W, H);
    expect(detectBars([night, day, night], W, H)).toBeNull();
  });
  it("keeps the picture where a bar row has picture in any sampled frame", () => {
    const a = frame(0, 14, W, 94);
    const b = frame(0, 10, W, 94); // picture reaches higher in one frame
    expect(detectBars([a, b, a], W, H)).toEqual({ x: 0, y: 10, width: W, height: 84 });
  });
  it("returns null for clips without bars, all-black frames and slivers", () => {
    expect(detectBars([frame(0, 0, W, H)], W, H)).toBeNull();
    expect(detectBars([new Uint8Array(W * H).fill(16)], W, H)).toBeNull();
    // A 2-pixel black edge is encoder padding, not a bar.
    expect(detectBars([frame(0, 0, W, H - 2)], W, H)).toBeNull();
    expect(detectBars([], W, H)).toBeNull();
  });
  it("refuses to crop away most of the frame", () => {
    // A small bright object on black: not a letterboxed picture.
    expect(detectBars([frame(80, 40, 110, 60)], W, H)).toBeNull();
  });
});
