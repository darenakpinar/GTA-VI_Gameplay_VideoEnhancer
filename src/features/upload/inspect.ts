import { BlobSource, canEncodeAudio, EncodedPacketSink, Input, MATROSKA, MP4, MPEG_TS, QTFF, VideoSampleSink, WEBM } from "mediabunny";
import type { VideoMetadata } from "@/types/enhancement";
import { conform, describe, route } from "../../../public/browser-gpu/source.mjs";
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
    const times: number[] = [];
    for await (const packet of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
      if (signal?.aborted) throw new DOMException("Inspection canceled", "AbortError");
      times.push(packet.timestamp);
      if (times.length > 60 * 31) break;
    }
    times.sort((a, b) => a - b);
    let grid: ReturnType<typeof conform> | null = null;
    let rateIssue: string | null = null;
    try {
      grid = conform(times, 1 / (await video.getTimeResolution()));
    } catch (error) {
      rateIssue = error instanceof Error ? error.message : String(error);
    }
    const aacEncode = await canEncodeAudio("aac").catch(() => false);
    const local = rateIssue ? { path: "none" as const, reasons: [rateIssue] } : route(desc, { aacEncode });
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
