import { describe, expect, it } from "vitest";
import type { Inspection } from "@/features/upload/use-video-file";
import type { EnhancementJob, EnhancementStatus, VideoMetadata } from "@/types/enhancement";
import { deriveStudioPhase, phaseLabel } from "./phase";
import { computeOutputDimensions } from "./presets";

const meta: VideoMetadata = {
  fileName: "clip.mp4",
  fileSize: 1000,
  mimeType: "video/mp4",
  duration: 10,
  width: 640,
  height: 360,
  codec: "avc1",
  frameRate: 30,
};

const ready: Inspection = { status: "ready", url: "blob:x", metadata: meta, issues: [] };

const job = (status: EnhancementStatus): EnhancementJob => ({
  id: "job",
  videoId: "video",
  status,
  simulated: true,
  settings: { preset: "balanced", scale: 2 },
  input: meta,
  output: { width: 1280, height: 720 },
  progress: { stage: null, stageProgress: 0, overall: 0 },
  result: null,
  error: null,
  mode: null,
  pipeline: null,
  cancelRequested: false,
  retryCount: 0,
  expired: false,
  startedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  completedAt: null,
});

describe("computeOutputDimensions", () => {
  it("doubles the input", () => {
    expect(computeOutputDimensions(640, 360, 2)).toEqual({ width: 1280, height: 720 });
    expect(computeOutputDimensions(1280, 720, 2)).toEqual({ width: 2560, height: 1440 });
  });

  it("keeps portrait orientation", () => {
    expect(computeOutputDimensions(720, 1280, 2)).toEqual({ width: 1440, height: 2560 });
  });

  it("always returns even dimensions", () => {
    const { width, height } = computeOutputDimensions(853, 481, 2);
    expect(width % 2).toBe(0);
    expect(height % 2).toBe(0);
  });
});

describe("deriveStudioPhase", () => {
  it("is IDLE with no file", () => {
    expect(deriveStudioPhase(null, null)).toBe("IDLE");
  });

  it("is FILE_SELECTED while the file is being inspected", () => {
    expect(deriveStudioPhase({ status: "inspecting" }, null)).toBe("FILE_SELECTED");
  });

  it("is READY for a valid file, including one that only has warnings", () => {
    expect(deriveStudioPhase(ready, null)).toBe("READY");
    const warned: Inspection = {
      ...ready,
      issues: [{ code: "CODEC_NOT_PREFERRED", severity: "warning", title: "", message: "" }],
    };
    expect(deriveStudioPhase(warned, null)).toBe("READY");
  });

  it("is ERROR for a rejected file or one that fails validation", () => {
    expect(deriveStudioPhase({ status: "rejected", issues: [] }, null)).toBe("ERROR");
    const tooLong: Inspection = {
      ...ready,
      issues: [{ code: "DURATION_TOO_LONG", severity: "error", title: "", message: "" }],
    };
    expect(deriveStudioPhase(tooLong, null)).toBe("ERROR");
  });

  it("follows the job once one exists", () => {
    expect(deriveStudioPhase(ready, job("queued"))).toBe("PROCESSING");
    expect(deriveStudioPhase(ready, job("processing"))).toBe("PROCESSING");
    expect(deriveStudioPhase(ready, job("completed"))).toBe("COMPLETE");
    expect(deriveStudioPhase(ready, job("failed"))).toBe("ERROR");
  });

  it("returns to READY after a canceled job", () => {
    expect(deriveStudioPhase(ready, job("canceled"))).toBe("READY");
  });
});

describe("phaseLabel", () => {
  it("prefixes simulated processing states with DEMO_", () => {
    expect(phaseLabel("PROCESSING", true)).toBe("DEMO_PROCESSING");
    expect(phaseLabel("COMPLETE", true)).toBe("DEMO_COMPLETE");
  });

  it("leaves other states and live jobs alone", () => {
    expect(phaseLabel("READY", true)).toBe("READY");
    expect(phaseLabel("PROCESSING", false)).toBe("PROCESSING");
  });
});
