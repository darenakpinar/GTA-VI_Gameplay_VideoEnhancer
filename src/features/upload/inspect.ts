import { BlobSource, canEncodeAudio, EncodedPacketSink, Input, type InputVideoTrack, MATROSKA, MP4, MPEG_TS, QTFF, VideoSampleSink, WEBM } from "mediabunny";
import type { CropRect, VideoMetadata } from "@/types/enhancement";
import { conform, describe, detectBars, route, trimWindow, windowFrames } from "../../../public/browser-gpu/source.mjs";
import { readMp4Info } from "./mp4";

const PROBE_TIMEOUT_MS = 12_000;
const FORMATS = [MP4, QTFF, MATROSKA, WEBM, MPEG_TS];
/** Sample-entry codes the backend reports, so cloud rules keep comparing like with like. */
const FOURCC: Record<string, string> = { avc: "avc1", hevc: "hvc1", vp9: "vp09", av1: "av01", vp8: "vp08" };

export class VideoProbeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoProbeError";
  }
}

/** Load just enough of a video to read its duration and frame size. */
export function probeVideoElement(
  url: string,
  signal?: AbortSignal,
): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    const finish = (action: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onError);
      // Release the decoder; the object URL itself belongs to the caller.
      video.removeAttribute("src");
      video.load();
      action();
    };
    const onLoaded = () => {
      const { duration, videoWidth, videoHeight } = video;
      if (!Number.isFinite(duration) || duration <= 0 || videoWidth === 0 || videoHeight === 0) {
        finish(() => reject(new VideoProbeError("The file has no readable video track.")));
        return;
      }
      finish(() => resolve({ duration, width: videoWidth, height: videoHeight }));
    };
    const onError = () => finish(() => reject(new VideoProbeError("The browser could not decode this file.")));
    const onAbort = () => finish(() => reject(new DOMException("Inspection canceled", "AbortError")));
    const timer = setTimeout(
      () => finish(() => reject(new VideoProbeError("Timed out while reading the file."))),
      PROBE_TIMEOUT_MS,
    );

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    video.addEventListener("loadedmetadata", onLoaded);
    video.addEventListener("error", onError);
    video.src = url;
  });
}

/** Frames sampled across the clip to look for black bars. */
const BAR_SAMPLES = 6;

/** The luma plane of a decoded frame (limited or full range), tightly packed. */
async function frameLuma(frame: VideoFrame, width: number, height: number): Promise<Uint8Array> {
  const luma = new Uint8Array(width * height);
  if (frame.format === "NV12" || frame.format === "I420") {
    const buffer = new Uint8Array(frame.allocationSize());
    const [{ offset, stride }] = await frame.copyTo(buffer);
    for (let y = 0; y < height; y++) luma.set(buffer.subarray(offset + y * stride, offset + y * stride + width), y * width);
    return luma;
  }
  // Other layouts (10-bit, GPU-only) through the browser's RGBA conversion, as the worker reads them.
  const rgba = new Uint8Array(width * height * 4);
  await frame.copyTo(rgba, { format: "RGBA", colorSpace: "srgb" } as VideoFrameCopyToOptions);
  for (let i = 0, j = 0; j < luma.length; i += 4, j++)
    luma[j] = Math.round(16 + (219 / 255) * (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]));
  return luma;
}

/** Uniform black bars around the picture, from a few frames sampled across the clip. */
async function findBars(
  video: InputVideoTrack,
  width: number,
  height: number,
  start: number,
  duration: number,
  signal?: AbortSignal,
): Promise<CropRect | null> {
  const picks = Array.from({ length: BAR_SAMPLES }, (_, i) => start + ((i + 0.5) * duration) / BAR_SAMPLES);
  const frames: Uint8Array[] = [];
  for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(picks)) {
    if (!sample) continue;
    try {
      if (signal?.aborted) throw new DOMException("Inspection canceled", "AbortError");
      const frame = sample.toVideoFrame();
      try {
        if (frame.visibleRect?.width !== width || frame.visibleRect?.height !== height) return null;
        frames.push(await frameLuma(frame, width, height));
      } finally {
        frame.close();
      }
    } finally {
      sample.close();
    }
  }
  return frames.length >= 3 ? detectBars(frames, width, height) : null;
}

/**
 * Read the clip with the same parser and rules the GPU render worker uses
 * (public/browser-gpu/source.mjs), so Studio and the worker agree on what renders locally.
 */
async function inspectWithMediabunny(file: File, signal?: AbortSignal): Promise<VideoMetadata> {
  const input = new Input({ formats: FORMATS, source: new BlobSource(file) });
  try {
    const desc = await describe(input);
    const video = (await input.getVideoTracks())[0];
    if (desc.decodable) {
      const sample = await new VideoSampleSink(video).getSample(await video.getFirstTimestamp());
      if (sample) {
        const frame = sample.toVideoFrame();
        desc.frameFormat = frame.format;
        frame.close();
        sample.close();
      }
    }
    // Timestamps of the default trim window (the first 30 seconds), laid on the grid the
    // same way the render worker does. Packets come in decode order, so read a second past it.
    const trim = trimWindow(desc.duration);
    const all: number[] = [];
    for await (const packet of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
      if (signal?.aborted) throw new DOMException("Inspection canceled", "AbortError");
      all.push(packet.timestamp);
      if (packet.timestamp > desc.start + trim.end + 1) break;
    }
    all.sort((a, b) => a - b);
    const { from, to } = windowFrames(all, trim, desc.start);
    let grid: ReturnType<typeof conform> | null = null;
    let rateIssue: string | null = null;
    try {
      grid = conform(all.slice(from, to), 1 / (await video.getTimeResolution()));
    } catch (error) {
      rateIssue = error instanceof Error ? error.message : String(error);
    }
    const aacEncode = await canEncodeAudio("aac").catch(() => false);
    // Longer clips are trimmed in Studio; the default window is the first 30 seconds.
    const local = rateIssue ? { path: "none" as const, reasons: [rateIssue] } : route(desc, { aacEncode }, trim);
    let bars: CropRect | null = null;
    if (desc.decodable && !rateIssue) {
      try {
        bars = await findBars(video, desc.width, desc.height, desc.start, desc.duration, signal);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        // Bars are an optional offer; a frame that will not decode here just means none.
      }
    }
    const turned = desc.rotation === 90 || desc.rotation === 270;
    return {
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "video/mp4",
      duration: desc.duration,
      width: turned ? desc.height : desc.width,
      height: turned ? desc.width : desc.height,
      codec: desc.codec ? FOURCC[desc.codec] ?? desc.codec : null,
      frameRate: grid?.rate ?? null,
      hasAudio: desc.audio.length > 0,
      container: desc.container,
      codecName: desc.codec ?? undefined,
      rotation: desc.rotation,
      hdr: desc.hdr,
      vfr: grid?.vfr ?? false,
      audioCodecs: desc.audio.map((track: { codec: string | null }) => track.codec ?? "unknown"),
      local,
      coded: { width: desc.width, height: desc.height },
      bars,
    };
  } finally {
    input.dispose();
  }
}

/** Everything the browser can tell us about a local file, without uploading it. */
export async function inspectVideo(file: File, url: string, signal?: AbortSignal): Promise<VideoMetadata> {
  try {
    return await inspectWithMediabunny(file, signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
  }
  // Files the parser cannot open: fall back to what the media element reports.
  const [probe, container] = await Promise.all([probeVideoElement(url, signal), readMp4Info(file)]);
  return {
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type || "video/mp4",
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    codec: container.codec,
    frameRate: container.frameRate,
  };
}
