export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

/** 83.4 -> "1:23", 7.25 -> "0:07" */
export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** 12.04 -> "12.0 s" */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  return `${seconds.toFixed(1)} s`;
}

export function formatResolution(width: number, height: number): string {
  return `${width} × ${height}`;
}

const CODEC_NAMES: Record<string, string> = {
  avc1: "H.264",
  avc3: "H.264",
  hvc1: "HEVC (H.265)",
  hev1: "HEVC (H.265)",
  av01: "AV1",
  vp09: "VP9",
  mp4v: "MPEG-4 Part 2",
};

export function formatCodec(codec: string | null): string {
  if (!codec) return "Unknown";
  return CODEC_NAMES[codec] ?? codec.toUpperCase();
}

export function formatFrameRate(fps: number | null): string {
  if (!fps || !Number.isFinite(fps)) return "Unknown";
  const rounded = Math.round(fps * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)} fps`;
}

/** Compact local date + time for job lists. Call on the client only. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
