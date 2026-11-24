// Print what per-video tuning measures and chooses for each clip, using the worker's own
// measure()/tune() on luma decoded by FFmpeg. Used to calibrate TUNING in
// public/browser-gpu/tune.mjs.
// Usage: node scripts/browser-gpu/tune.mjs [--height 1440] clip.mp4 [clip.mp4 …]
import { execFileSync } from "node:child_process";
import path from "node:path";
import { measure, tune } from "../../public/browser-gpu/tune.mjs";

const args = process.argv.slice(2);
const flag = args.indexOf("--height");
const target = flag >= 0 ? Number(args.splice(flag, 2)[1]) : null;
if (!args.length) throw Error("Expected one or more clips.");
const SAMPLES = 8;

for (const clip of args) {
  const { width, height, nb_read_packets, bit_rate, avg_frame_rate } = JSON.parse(execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-count_packets",
    "-show_entries", "stream=width,height,nb_read_packets,bit_rate,avg_frame_rate", "-of", "json", clip,
  ], { encoding: "utf8" }).trim()).streams[0];
  const frames = Number(nb_read_packets);
  const [num, den] = avg_frame_rate.split("/").map(Number);
  const bits = Number(bit_rate) / (width * height * (num / den));
  // The same spread the worker samples: evenly across the clip, avoiding the last frame.
  const picks = Array.from({ length: SAMPLES }, (_, i) =>
    Math.floor(((i + 0.5) * (frames - 1)) / SAMPLES),
  );
  const raw = execFileSync("ffmpeg", [
    "-v", "error", "-i", clip,
    "-vf", `select='${picks.map((n) => `eq(n\\,${n})`).join("+")}',extractplanes=y`,
    "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-",
  ], { maxBuffer: 1 << 30 });
  const size = width * height;
  const stats = [];
  for (let i = 0; i + size <= raw.length; i += size)
    stats.push(measure(raw.subarray(i, i + size), width, height));
  const { measured, ...strengths } = tune(stats, (target ?? height) / height, bits);
  const fmt = (v) => (v === null ? "–" : v.toFixed(3));
  console.log(
    path.basename(clip).padEnd(24),
    `noise ${fmt(measured.noise)} blocking ${fmt(measured.blocking)} bpp ${fmt(measured.bits)} sharpness ${fmt(measured.sharpness)}`,
    "→",
    JSON.stringify(strengths),
  );
}
