import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { clip, FIXTURE_DIR } from "./fixtures";

/**
 * Generates the test videos with FFmpeg. They are synthetic (test pattern and
 * a sine tone), deterministic and never committed.
 */
function ffmpeg(...args: string[]) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
}

const pattern = (size: string, seconds: number) => ["-f", "lavfi", "-i", `testsrc2=size=${size}:rate=30:duration=${seconds}`];
const tone = (seconds: number) => ["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${seconds}`];
const h264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];

export default function globalSetup() {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  if (["valid", "slow", "truncated", "hevc", "mpeg4"].every((name) => fs.existsSync(clip(name as "valid")))) return;

  // 640x360, 3 s, noisy, H.264 + AAC, index first so the browser can read it.
  ffmpeg(...pattern("640x360", 3), ...tone(3), "-vf", "noise=alls=12:allf=t", ...h264, "-c:a", "aac", "-shortest", "-movflags", "+faststart", clip("valid"));
  // Largest allowed frame, long enough that processing takes several seconds.
  // The bitrate cap keeps it well under the upload size limit.
  ffmpeg(
    ...pattern("1280x720", 14), "-vf", "noise=alls=20:allf=t", ...h264,
    "-b:v", "8M", "-maxrate", "8M", "-bufsize", "16M", "-an", "-movflags", "+faststart", clip("slow"),
  );
  ffmpeg(...pattern("640x360", 2), "-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-tag:v", "hvc1", "-an", clip("hevc"));
  // MPEG-4 Part 2: a codec neither the browser renderer nor the backend accepts.
  ffmpeg(...pattern("640x360", 2), "-c:v", "mpeg4", "-pix_fmt", "yuv420p", "-an", clip("mpeg4"));
  // A genuine MP4 whose index promises 3 s but whose media data stops early:
  // it reads fine as metadata and breaks when it is actually processed.
  const whole = fs.readFileSync(clip("valid"));
  fs.writeFileSync(clip("truncated"), whole.subarray(0, Math.floor(whole.length * 0.55)));
}
