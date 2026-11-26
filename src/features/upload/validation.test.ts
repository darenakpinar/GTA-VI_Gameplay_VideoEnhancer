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
    ["notes.txt", "text/plain"],
    ["clip.mp4", "video/quicktime"], // the reported type wins over the extension
  ])("rejects %s (%s)", (name, type) => {
    expect(codes(validateFile({ name, type, size: MB }))).toEqual(["UNSUPPORTED_FORMAT"]);
  });

  it("falls back to the extension when the browser reports no type", () => {
    expect(validateFile({ name: "CLIP.MP4", type: "", size: MB })).toEqual([]);
    expect(codes(validateFile({ name: "clip.mkv", type: "", size: MB }))).toEqual(["UNSUPPORTED_FORMAT"]);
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

  it("warns, without blocking, when the codec is not H.264", () => {
    const issues = validateMetadata(metadata({ codec: "hvc1" }));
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
    codec: "hvc1",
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
