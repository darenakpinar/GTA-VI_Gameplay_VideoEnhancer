import type { VideoMetadata } from "@/types/enhancement";
import { readMp4Info } from "./mp4";

const PROBE_TIMEOUT_MS = 12_000;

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

/** Everything the browser can tell us about a local file, without uploading it. */
export async function inspectVideo(file: File, url: string, signal?: AbortSignal): Promise<VideoMetadata> {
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
