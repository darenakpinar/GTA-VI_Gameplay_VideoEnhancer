import { describe, expect, it } from "vitest";
import {
  avcLevel,
  cadence,
  conform,
  geometry,
  readMode,
  route,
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
  it("has no canvas for clips larger than 1080p", () => {
    expect(geometry({ width: 2560, height: 1080 }).canvasW).toBeNull();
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
    [{ width: 2560 }, /larger than 1920×1080/],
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
  it("rejects clips over 30 seconds on either path", () => {
    expect(route({ ...clip, duration: 31 }).path).toBe("none");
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
