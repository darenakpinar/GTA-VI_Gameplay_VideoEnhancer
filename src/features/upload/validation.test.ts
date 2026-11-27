import { describe, expect, it } from "vitest";
import type { VideoMetadata } from "@/types/enhancement";
import { hasErrors, validateFile, validateMetadata } from "./validation";

const MB = 1024 * 1024;

const metadata = (overrides: Partial<VideoMetadata> = {}): VideoMetadata => ({
  fileName: "clip.mp4",
  fileSize: 4 * MB,
  mimeType: "video/mp4",
  duration: 12,
  width: 1280,
  height: 720,
  codec: "avc1",
  frameRate: 30,
  ...overrides,
});

const codes = (issues: { code: string }[]) => issues.map((issue) => issue.code);

describe("validateFile", () => {
  it("accepts an MP4 within the size limit", () => {
    expect(validateFile({ name: "clip.mp4", type: "video/mp4", size: 10 * MB })).toEqual([]);
  });

  it("accepts exactly 300 MB and rejects one byte more", () => {
    expect(validateFile({ name: "clip.mp4", type: "video/mp4", size: 300 * MB })).toEqual([]);
    expect(codes(validateFile({ name: "clip.mp4", type: "video/mp4", size: 300 * MB + 1 }))).toEqual([
      "FILE_TOO_LARGE",
    ]);
  });

  it.each([
    ["clip.mov", "video/quicktime"],
    ["clip.webm", "video/webm"],
    ["clip.mkv", "video/x-matroska"],
    ["clip.ts", "video/mp2t"],
  ])("accepts %s (%s)", (name, type) => {
    expect(validateFile({ name, type, size: MB })).toEqual([]);
  });

  it.each([
    ["clip.avi", "video/x-msvideo"],
    ["notes.txt", "text/plain"],
    ["clip.mp4", "application/pdf"], // the reported type wins over the extension
  ])("rejects %s (%s)", (name, type) => {
    expect(codes(validateFile({ name, type, size: MB }))).toEqual(["UNSUPPORTED_FORMAT"]);
  });

  it("falls back to the extension when the browser reports no type", () => {
    expect(validateFile({ name: "CLIP.MP4", type: "", size: MB })).toEqual([]);
    expect(validateFile({ name: "clip.mkv", type: "", size: MB })).toEqual([]);
    expect(codes(validateFile({ name: "clip.avi", type: "", size: MB }))).toEqual(["UNSUPPORTED_FORMAT"]);
  });

  it("rejects empty files", () => {
    expect(codes(validateFile({ name: "clip.mp4", type: "video/mp4", size: 0 }))).toEqual(["EMPTY_FILE"]);
  });
});

describe("validateMetadata", () => {
  it("accepts a clip at every limit", () => {
    expect(validateMetadata(metadata({ duration: 30, width: 1280, height: 720 }))).toEqual([]);
  });

  it("tolerates container rounding just past 30 seconds", () => {
    expect(validateMetadata(metadata({ duration: 30.03 }))).toEqual([]);
  });

  it("rejects clips longer than 30 seconds", () => {
    expect(codes(validateMetadata(metadata({ duration: 30.5 })))).toEqual(["DURATION_TOO_LONG"]);
  });

  it("lets a long clip through when it renders locally, where Studio trims it", () => {
    expect(validateMetadata(metadata({ duration: 95 }), { localCapable: true })).toEqual([]);
    expect(validateMetadata(metadata({ duration: 26, width: 2904, height: 1694 }), { localCapable: true })).toEqual([]);
  });

  it("rejects resolutions above 1280 × 720", () => {
    expect(codes(validateMetadata(metadata({ width: 1920, height: 1080 })))).toEqual(["RESOLUTION_TOO_LARGE"]);
    expect(codes(validateMetadata(metadata({ width: 1280, height: 800 })))).toEqual(["RESOLUTION_TOO_LARGE"]);
  });

  it("accepts portrait clips of the same size", () => {
    expect(validateMetadata(metadata({ width: 720, height: 1280 }))).toEqual([]);
  });

  it("reports every problem at once", () => {
    expect(codes(validateMetadata(metadata({ duration: 45, width: 3840, height: 2160 })))).toEqual([
      "DURATION_TOO_LONG",
      "RESOLUTION_TOO_LARGE",
    ]);
  });

  it("warns, without blocking, when the codec is not one the backend takes", () => {
    const issues = validateMetadata(metadata({ codec: "mp4v" }));
    expect(codes(issues)).toEqual(["CODEC_NOT_PREFERRED"]);
    expect(hasErrors(issues)).toBe(false);
  });

  it("stays quiet when the codec could not be read", () => {
    expect(validateMetadata(metadata({ codec: null }))).toEqual([]);
  });
});

describe("validateMetadata against a real backend", () => {
  const hevc: VideoMetadata = {
    fileName: "clip.mp4",
    fileSize: 1000,
    mimeType: "video/mp4",
    duration: 5,
    width: 640,
    height: 360,
    codec: "mp4v",
    frameRate: 30,
  };

  it("rejects a non-H.264 clip, because the backend will", () => {
    const issues = validateMetadata(hevc, { requireH264: true });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "CODEC_NOT_SUPPORTED", severity: "error" });
    expect(hasErrors(issues)).toBe(true);
  });

  it("still only warns in demo mode", () => {
    expect(validateMetadata(hevc)[0]).toMatchObject({ code: "CODEC_NOT_PREFERRED", severity: "warning" });
  });

  it("leaves an unreadable codec to the server", () => {
    expect(validateMetadata({ ...hevc, codec: null }, { requireH264: true })).toEqual([]);
  });
});

it.each([[1920, 1080], [2560, 1440], [3840, 2160]])("admits a qualified %i × %i profile", (width, height) => {
  const input = metadata({ width, height });
  expect(codes(validateMetadata(input))).toContain("RESOLUTION_TOO_LARGE");
  expect(validateMetadata(input, { qualifiedSizes: [{ width, height }] })).toEqual([]);
});

describe("local GPU rendering", () => {
  const phone = metadata({
    container: "MKV", codec: "vp08", width: 1080, height: 1920, rotation: 90,
    local: { path: "local", reasons: [] },
  });

  it("accepts clips this browser renders even when the cloud could not take them", () => {
    const issues = validateMetadata(phone, { requireH264: true, localCapable: true });
    expect(hasErrors(issues)).toBe(false);
    expect(codes(issues)).toEqual(["CODEC_NOT_PREFERRED"]);
  });

  it("leaves HDR HEVC phone clips to the cloud, which converts them", () => {
    const issues = validateMetadata(
      { ...metadata({ container: "MOV", codec: "hvc1", width: 1080, height: 1920 }), hdr: true,
        local: { path: "cloud", reasons: ["HDR video is converted to SDR in the cloud."] } },
      { requireH264: true, localCapable: false, gameplay: true, qualifiedSizes: [{ width: 1080, height: 1920 }] },
    );
    expect(hasErrors(issues)).toBe(false);
  });

  it("rejects a codec neither path takes", () => {
    const issues = validateMetadata(
      metadata({ codec: "mp4v", local: { path: "cloud", reasons: ["This browser can't decode MPEG4 video."] } }),
      { requireH264: true, localCapable: false },
    );
    expect(codes(issues)).toContain("CODEC_NOT_SUPPORTED");
  });

  it("rejects clips no path can render", () => {
    const issues = validateMetadata(metadata({ local: { path: "none", reasons: ["Unsupported frame rate (15.00 FPS)."] } }));
    expect(hasErrors(issues)).toBe(true);
    expect(issues[0].message).toMatch(/15.00 FPS/);
  });
});
