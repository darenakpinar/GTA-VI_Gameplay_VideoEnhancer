// Check the GPU cut test on short fixtures through the real worker.
// Usage: node scripts/browser-gpu/cuts.mjs [work-dir]
// Same-scene camera cuts (similar brightness) must hold the outgoing frame; fast pans
// (48 and 96 px per frame at 30 FPS), an accelerating camera turn and ordinary gameplay
// motion must interpolate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const gameplay = path.resolve("public/gameplay");
const work =
  process.argv[2] ?? (await mkdtemp(path.join(os.tmpdir(), "forge-cuts-")));
const ffmpeg = (args) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "pipe" });
const encode = ["-c:v", "libx264", "-crf", "14", "-pix_fmt", "yuv420p", "-r", "30"];

// Each fixture: name, ffmpeg input/filter arguments, expected cut frame indices.
const fixtures = [
  ...["brightwater", "boulevard"].map((clip) => [
    `cut-${clip}`,
    [
      "-i",
      `${gameplay}/${clip}-reference.mp4`,
      "-filter_complex",
      "[0:v]trim=0:1,setpts=PTS-STARTPTS[a];[0:v]trim=5:6,setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1,fps=30[v]",
      "-map",
      "[v]",
    ],
    [30],
  ]),
  ...[48, 96].map((speed) => [
    `pan-${speed}`,
    [
      "-loop",
      "1",
      "-i",
      `${gameplay}/brightwater-causeway.webp`,
      "-vf",
      `scale=5120:720:force_original_aspect_ratio=increase,crop=5120:720,crop=1280:720:x='t*30*${speed}':y=0,fps=30`,
      "-t",
      "1.2",
    ],
    [],
  ]),
  // A camera turn that speeds up past the ±6-cell search radius (0 → 200 px per frame
  // over 1 s, then holds): the unmatched fraction ramps up instead of jumping, so it
  // must interpolate throughout rather than latch into a run of held frames. The looped
  // still repeats every sixth frame, as screen captures sometimes do mid-motion.
  [
    "turn-accelerating",
    [
      "-loop",
      "1",
      "-i",
      `${gameplay}/brightwater-causeway.webp`,
      "-vf",
      "scale=7680:720:force_original_aspect_ratio=increase,crop=7680:720,crop=1280:720:x='if(lt(t,1),3000*t*t,3000+6000*(t-1))':y=0,fps=30",
      "-t",
      "1.5",
    ],
    [],
  ],
  [
    "motion-boulevard",
    ["-i", `${gameplay}/boulevard-reference.mp4`, "-vf", "fps=30", "-t", "2"],
    [],
  ],
];

let failed = 0;
try {
  for (const [name, args, expected] of fixtures) {
    const source = path.join(work, `${name}.mp4`);
    const output = path.join(work, `${name}-out.mp4`);
    ffmpeg([...args, ...encode, source]);
    execFileSync(
      "node",
      ["scripts/browser-gpu/benchmark.mjs", source, "720", "100", output],
      { stdio: "pipe" },
    );
    const report = JSON.parse(await readFile(output + ".json", "utf8"));
    const { cuts } = report.events.at(-1);
    try {
      assert.deepEqual(cuts, expected);
      console.log(`${name}: cuts ${JSON.stringify(cuts)} as expected`);
    } catch {
      failed++;
      console.error(`${name}: cuts ${JSON.stringify(cuts)}, expected ${JSON.stringify(expected)}`);
    }
  }
} finally {
  if (!process.argv[2]) await rm(work, { recursive: true, force: true });
}
if (failed) throw Error(`${failed} cut fixture(s) failed.`);
console.log("All cut fixtures passed.");
