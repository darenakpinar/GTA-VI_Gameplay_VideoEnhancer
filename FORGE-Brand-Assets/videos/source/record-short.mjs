// Short FORGE intro (~12 s): title, hero, before/after drag, Studio hybrid GPU (no real render), Model Lab, end card.
// Drives the live site inside stage.html, captures frames via CDP screencast, writes cues.json for edit.py.
import { chromium } from "/Users/darenakpinar/Developer/Video_Enhancer/node_modules/@playwright/test/index.mjs";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const V = new URL(".", import.meta.url).pathname;
const SITE = "http://127.0.0.1:3107";
const FRAMES = V + "frames/";
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const S = 0.833333, OX = 160, OY = 90;
const toStage = (x, y) => ({ x: OX + x * S, y: OY + y * S });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--hide-scrollbars"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await ctx.newPage();
await page.goto("file://" + V + "stage.html", { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);

const cues = { cuts: [], ramps: [], start: 0, end: 0 };
let cutOpen = null;
const cutStart = () => { cutOpen = now(); };
const cutEnd = () => { cues.cuts.push([cutOpen, now()]); };

const cdp = await ctx.newCDPSession(page);
let frameCount = 0;
cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  writeFileSync(`${FRAMES}${metadata.timestamp.toFixed(6)}.jpg`, Buffer.from(data, "base64"));
  frameCount++;
  cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});

const stage = (fn, ...args) => page.evaluate(([f, a]) => window.stage[f](...a), [fn, args]);
let cursorPos = { x: 1400, y: 900 };

async function site(path, settle) {
  await page.evaluate((u) => { document.getElementById("site").src = u; }, SITE + path);
  let f;
  for (let i = 0; i < 100 && !f; i++) { await sleep(100); f = page.frames().find((x) => x.url().startsWith(SITE + path)); }
  await f.waitForLoadState("networkidle").catch(() => {});
  await f.addStyleTag({ content: "nextjs-portal{display:none!important} ::-webkit-scrollbar{display:none} html{scrollbar-width:none} img[data-site-mark].size-16{display:none!important}" });
  await sleep(settle);
  return f;
}
async function scrollTo(f, y, ms) {
  await f.evaluate(async ([target, dur]) => {
    const from = scrollY, t0 = performance.now();
    const e = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    await new Promise((done) => {
      const step = (t) => { const k = Math.min(1, (t - t0) / dur); scrollTo(0, from + (target - from) * e(k)); k < 1 ? requestAnimationFrame(step) : done(); };
      requestAnimationFrame(step);
    });
  }, [y, ms]);
}
const rect = (f, fn) => f.evaluate(fn);
async function settle(f) {
  let last = -1;
  for (let i = 0; i < 40; i++) {
    const y = await f.evaluate(() => scrollY);
    if (Math.abs(y - last) < 1) return y;
    last = y; await sleep(50);
  }
  return last;
}
async function moveCursor(x, y, ms) {
  const from = { ...cursorPos }, steps = Math.max(2, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = ease(i / steps), px = from.x + (x - from.x) * k, py = from.y + (y - from.y) * k;
    await page.mouse.move(px, py);
    await stage("cursor", px, py, true);
    await sleep(6);
  }
  cursorPos = { x, y };
}
async function click(x, y, ms) {
  await moveCursor(x, y, ms);
  await stage("ripple", x, y);
  await page.mouse.down(); await sleep(50); await page.mouse.up();
}

await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
cues.start = now();

// Load home under black.
cutStart();
let f = await site("/", 5000);
const productTop = await f.evaluate(() => document.querySelector("#product").getBoundingClientRect().top + scrollY);
cutEnd();

// 1) Title card (~2.1 s)
await stage("card", "title", true);
await sleep(1700);

// 2) Hero push-in (~2.0 s)
await stage("card", "title", false);
await stage("fade", false);
page.evaluate(() => window.stage.cam("scale(1.06) translateY(10px)", 1700));
await sleep(1500);

// 3) Before/after drag (~2.7 s)
stage("cam", "none", 500);
await scrollTo(f, productTop + 40, 520);
console.log("scrollY", await settle(f), "target", productTop + 40);
await stage("caption", "<small>AI enhancement</small>Every frame, <em>rebuilt.</em>");
// Pick the comparison slider that is actually on screen (the section can hold more than one).
const visibleSlider = () => {
  const el = [...document.querySelectorAll("#product [role=slider], [role=slider]")]
    .map((e) => [e, e.getBoundingClientRect()])
    .filter(([, r]) => r.width > 0 && r.top < innerHeight && r.bottom > 0)
    .sort((a, b) => Math.min(b[1].bottom, innerHeight) - Math.max(b[1].top, 0) - (Math.min(a[1].bottom, innerHeight) - Math.max(a[1].top, 0)))[0][0];
  el.dataset.introTarget = "1";
  const r = el.getBoundingClientRect(), m = el.parentElement.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: Math.max(r.top, 0) / 2 + Math.min(r.bottom, innerHeight) / 2, bx: m.x, bw: m.width };
};
const h = await rect(f, visibleSlider);
const box = { x: h.bx, w: h.bw };
const c = toStage(h.x, h.y);
await moveCursor(c.x, c.y, 300);
await page.mouse.down();
await moveCursor(toStage(box.x + box.w * 0.18, 0).x, c.y, 520);
await moveCursor(toStage(box.x + box.w * 0.82, 0).x, c.y, 700);
await page.mouse.up();
await sleep(150);
console.log("slider after drag", await f.evaluate(() => document.querySelector("[data-intro-target]").getAttribute("aria-valuenow")), "handle", JSON.stringify(h), "stage", JSON.stringify(c));
await stage("caption", "");
await stage("hideCursor");
await stage("fade", true);
await sleep(320);

// 4) Studio hybrid GPU (~2.6 s): clip and "Use my GPU" are set up under black; on camera, pick 4K and hover Render.
cutStart();
f = await site("/studio", 2500);
const wsTop = await f.evaluate(() => document.querySelector("#gameplay-workspace").getBoundingClientRect().top + scrollY);
await f.evaluate((y) => scrollTo(0, y), wsTop - 20);
await f.locator('button[aria-label="Use my GPU"]').click({ timeout: 20000 });
await f.locator('input[type="file"]').first().setInputFiles(V + "demo-720p30.mp4");
await sleep(2200);
await f.evaluate((y) => scrollTo(0, y), wsTop - 20);
await sleep(300);
const k4 = await rect(f, () => { const el = [...document.querySelectorAll("label")].find((l) => /^\s*4K/.test(l.textContent)); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
const go = await rect(f, () => { const el = [...document.querySelectorAll("button")].find((b) => /Render on my GPU/.test(b.textContent)); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
cursorPos = toStage(k4.x - 260, k4.y + 160);
await stage("cursor", cursorPos.x, cursorPos.y, false);
cutEnd();
await stage("fade", false);
await stage("caption", "<small>Hybrid GPU</small>Your machine <em>or the cloud.</em>");
await sleep(250);
const p4 = toStage(k4.x, k4.y);
await click(p4.x, p4.y, 480);
await sleep(250);
const pg = toStage(go.x, go.y);
await moveCursor(pg.x, pg.y, 480);
await sleep(300);
await stage("caption", "");
await stage("hideCursor");
await stage("fade", true);
await sleep(320);

// 5) Model Lab (~2.1 s)
cutStart();
f = await site("/model-lab", 6000);
cutEnd();
await stage("fade", false);
page.evaluate(() => window.stage.cam("scale(1.07) translate(-10px, 4px)", 1900));
await sleep(150);
await stage("caption", "<small>Model Lab</small>Continuously evolving <em>AI agents.</em>");
await sleep(1450);
await stage("caption", "");
await stage("fade", true);
await sleep(320);

// 6) End card (~2.4 s)
await stage("card", "end", true);
await sleep(2000);

cues.end = now();
await cdp.send("Page.stopScreencast");
await sleep(200);
writeFileSync(V + "cues.json", JSON.stringify(cues, null, 2));
console.log("frames", frameCount, "raw", (cues.end - cues.start).toFixed(1), "s, cuts", cues.cuts.map(([a, b]) => (b - a).toFixed(1)).join(" "));
await browser.close();
