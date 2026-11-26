// Records the live Model Lab for the 13 s video: real zoom/pan "camera" moves and two real agent clicks.
// Writes capture/frames/<epoch>.jpg (CDP screencast, ~60 fps) and capture/track.json (mouse + target agent rects per
// tick, event times, speech-bubble text). Usage (from the repo root): node FORGE-Brand-Assets/videos/model-lab-video/capture/record-footage.mjs [baseUrl]
//
// Smoothness rules (from the final review): zoom in/out is issued as spaced 25 % steps so Model Lab's damped camera
// glides instead of snapping; the pull-back is zoom-out steps + a reverse drag (not "Recenter", which jumps);
// clicks land exactly where the cursor glide ends, so the overlay cursor never teleports.
import { chromium } from "@playwright/test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://127.0.0.1:3000";
const DIR = new URL(".", import.meta.url).pathname;
const FRAMES = DIR + "frames/";
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist", "--hide-scrollbars"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await ctx.newPage();
await page.goto(BASE + "/model-lab", { waitUntil: "networkidle" });
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await sleep(4500);

const center = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
const ZOOM_IN = await center('button[aria-label="Zoom in"]');
const ZOOM_OUT = await center('button[aria-label="Zoom out"]');
const zones = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".ml-station-label")]
  .map((e) => { const r = e.getBoundingClientRect(); return [e.textContent.trim(), [r.x + r.width / 2, r.y + r.height / 2]]; })));
const agentRect = (id) => page.evaluate((agentId) => {
  const el = [...document.querySelectorAll(".ml-agent-hit")].find((b) => b.getAttribute("aria-label")?.startsWith(agentId + ","));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, label: el.getAttribute("aria-label") };
}, id);
const pickAgent = (zone, px, py) => page.evaluate(([z, x, y]) => {
  const all = [...document.querySelectorAll(".ml-agent-hit")]
    .map((b) => ({ label: b.getAttribute("aria-label") ?? "", r: b.getBoundingClientRect() }))
    .filter((a) => a.label.endsWith(", " + z) && a.label.includes(", working,"))
    .map((a) => ({ id: a.label.split(",")[0], d: Math.hypot(a.r.x + a.r.width / 2 - x, a.r.y + a.r.height / 2 - y) }))
    .sort((a, b) => a.d - b.d);
  return all[0]?.id ?? null;
}, [zone, px, py]);
const bubbleText = () => page.evaluate(() => {
  const s = document.querySelector(".ml-speech");
  if (!s) return null;
  const small = s.querySelector("small")?.textContent ?? "";
  return s.textContent.replace(small, "").trim();
});

// ---- recording ----
const cdp = await ctx.newCDPSession(page);
let frames = 0;
cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  writeFileSync(`${FRAMES}${metadata.timestamp.toFixed(6)}.jpg`, Buffer.from(data, "base64"));
  frames++;
  cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});

const track = { t0: 0, end: 0, ticks: [], events: [], targets: {}, bubbles: {} };
let mouse = { x: 1560, y: 930 };
let targets = [];
let logging = true;
const logger = (async () => {
  while (logging) {
    const t = Date.now() / 1000;
    const rects = {};
    for (const id of targets) rects[id] = await agentRect(id);
    track.ticks.push({ t, mouse: { ...mouse }, rects });
    await sleep(15);
  }
})();

async function glide(x, y, ms) {
  const from = { ...mouse }, steps = Math.max(2, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = ease(i / steps);
    mouse = { x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k };
    await page.mouse.move(mouse.x, mouse.y);
    await sleep(10);
  }
}
async function panBy(dx, dy, ms) {
  const start = { x: 960, y: 560 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const steps = Math.round(ms / 16);
  for (let i = 1; i <= steps; i++) {
    const k = ease(i / steps);
    await page.mouse.move(start.x + dx * k, start.y + dy * k);
    await sleep(10);
  }
  await page.mouse.up();
  await page.mouse.move(mouse.x, mouse.y);
}
async function zoomSteps(button, n, gapMs) {
  for (let i = 0; i < n; i++) {
    await page.mouse.click(button[0], button[1]);
    if (i < n - 1) await sleep(gapMs);
  }
  await page.mouse.move(mouse.x, mouse.y);
}
const at = async (sec) => { const wait = track.t0 * 1000 + sec * 1000 - Date.now(); if (wait > 0) await sleep(wait); };
const mark = (name, extra = {}) => track.events.push({ name, t: Date.now() / 1000, ...extra });
let panned = { x: 0, y: 0 };

await page.mouse.move(mouse.x, mouse.y);
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
track.t0 = Date.now() / 1000;

// 1.8 s: glide into Training core — four 25 % zoom steps fired back to back so Model Lab's damped camera makes ONE
// continuous zoom (spaced steps produced four surges, final review 2); build-footage.py then plays it at half speed.
await at(1.8);
mark("fly1");
await zoomSteps(ZOOM_IN, 4, 25);
await sleep(450);
let z = await zones();
let d = { x: 960 - z["Training core"][0], y: 780 - z["Training core"][1] };
await panBy(d.x, d.y, 450);
panned = { x: panned.x + d.x, y: panned.y + d.y };
const a1 = await pickAgent("Training core", 960, 600);
targets = [a1];
track.targets.first = a1;
const r1 = await agentRect(a1);
const p1 = { x: r1.x + r1.w / 2, y: r1.y + r1.h * 0.45 };
await at(3.15);
await glide(p1.x, p1.y, 650);
await at(3.93);
await page.mouse.click(p1.x, p1.y);
mark("click1", { id: a1 });
await sleep(180);
track.bubbles[a1] = await bubbleText();

// 5.67 s: pan across to Frame synthesis
await at(5.67);
mark("fly2");
z = await zones();
d = { x: 960 - z["Frame synthesis"][0], y: 780 - z["Frame synthesis"][1] };
await panBy(d.x, d.y, 950);
panned = { x: panned.x + d.x, y: panned.y + d.y };
const a2 = await pickAgent("Frame synthesis", 960, 600);
targets = [a1, a2];
track.targets.second = a2;
const r2 = await agentRect(a2);
const p2 = { x: r2.x + r2.w / 2, y: r2.y + r2.h * 0.45 };
await at(6.75);
await glide(p2.x, p2.y, 600);
await at(7.4);
await page.mouse.click(p2.x, p2.y);
mark("click2", { id: a2 });
await sleep(180);
track.bubbles[a2] = await bubbleText();

// 8.73 s: pull back — zoom-out steps, then drag the world back to its starting pan.
await at(8.4);
mark("pullback");
mouse = { x: 1880, y: 1040 };
await zoomSteps(ZOOM_OUT, 4, 220);
await page.mouse.move(1900, 1060);
await sleep(120);
await panBy(-panned.x / 2, -panned.y / 2, 700); // pan offsets are screen px at 200 %; at 100 % half the distance restores
mark("pullbackEnd");
await at(11.5);
track.zonesEnd = await zones();
track.end = Date.now() / 1000;
logging = false;
await logger;
await cdp.send("Page.stopScreencast");
writeFileSync(DIR + "track.json", JSON.stringify(track, null, 1));
console.log("frames", frames, "agents", a1, a2, "bubbles", JSON.stringify(track.bubbles),
  "events", track.events.map((e) => `${e.name}@${(e.t - track.t0).toFixed(2)}`).join(" "));
await browser.close();
