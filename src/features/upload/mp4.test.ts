import { describe, expect, it } from "vitest";
import { parseMoov, readMp4Info } from "./mp4";

/** Build an ISO-BMFF box from a fourcc and payload chunks. */
type Bytes = Uint8Array<ArrayBuffer>;

function box(type: string, ...payload: Bytes[]): Bytes {
  const size = 8 + payload.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  out.set(new TextEncoder().encode(type), 4);
  let offset = 8;
  for (const part of payload) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const u32 = (...values: number[]): Bytes => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value));
  return out;
};
const ascii = (text: string): Bytes => new Uint8Array(new TextEncoder().encode(text));

function track(handler: string, codec: string, timescale: number, samples: number, delta: number): Bytes {
  return box(
    "trak",
    box(
      "mdia",
      box("mdhd", u32(0, 0, 0, timescale, samples * delta)),
      box("hdlr", u32(0, 0), ascii(handler), u32(0, 0, 0)),
      box(
        "minf",
        box(
          "stbl",
          box("stsd", u32(0, 1), box(codec, new Uint8Array(8))),
          box("stts", u32(0, 1, samples, delta)),
        ),
      ),
    ),
  );
}

const moovPayload = (...tracks: Bytes[]) => {
  const whole = box("moov", ...tracks);
  return whole.slice(8).buffer;
};

describe("parseMoov", () => {
  it("reads the codec and frame rate of the video track", () => {
    const info = parseMoov(moovPayload(track("vide", "avc1", 30000, 300, 1000)));
    expect(info.codec).toBe("avc1");
    expect(info.frameRate).toBeCloseTo(30, 5);
  });

  it("skips audio tracks that come first", () => {
    const info = parseMoov(moovPayload(track("soun", "mp4a", 48000, 480, 1024), track("vide", "hvc1", 600, 240, 25)));
    expect(info.codec).toBe("hvc1");
    expect(info.frameRate).toBeCloseTo(24, 5);
  });

  it("returns nulls when there is no video track", () => {
    expect(parseMoov(moovPayload(track("soun", "mp4a", 48000, 480, 1024)))).toEqual({
      codec: null,
      frameRate: null,
    });
  });

  it("does not throw on truncated or garbage data", () => {
    expect(parseMoov(new Uint8Array([0, 0, 0, 200, 1, 2, 3]).buffer)).toEqual({ codec: null, frameRate: null });
    expect(parseMoov(new ArrayBuffer(0))).toEqual({ codec: null, frameRate: null });
  });
});

describe("readMp4Info", () => {
  it("finds moov after other top-level boxes", async () => {
    const file = new Blob([
      box("ftyp", ascii("isom"), u32(512), ascii("isomavc1")),
      box("mdat", new Uint8Array(4096)),
      box("moov", track("vide", "avc1", 12800, 100, 512)),
    ]);
    const info = await readMp4Info(file);
    expect(info.codec).toBe("avc1");
    expect(info.frameRate).toBeCloseTo(25, 5);
  });

  it("resolves to nulls for a file that is not an MP4", async () => {
    expect(await readMp4Info(new Blob(["this is plain text, not a video"]))).toEqual({
      codec: null,
      frameRate: null,
    });
  });
});
