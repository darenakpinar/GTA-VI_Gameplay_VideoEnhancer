// Usage: node scripts/browser-gpu/benchmark.mjs source.mp4 height effort output.mp4 [effort@fraction]
// The optional last argument changes effort once that fraction of frames is encoded,
// e.g. 25@0.33, to measure how the time estimate recalibrates.
// FILTERS=off renders without per-video cleanup and finishing (parity qualification);
// FILTERS='{"sharpen":60,…}' sets strengths by hand instead of tuning them.
// STYLE=cinematic adds the film-look grade.
// UPSCALE_METHOD=ai enables local AI detail.
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
const [input, target, effort, output, change] = process.argv.slice(2);
const filters =
  process.env.FILTERS === "off"
    ? "off"
    : process.env.FILTERS?.startsWith("{")
      ? JSON.parse(process.env.FILTERS)
      : "auto";
const upscaleMethod = process.env.UPSCALE_METHOD ?? "bicubic";
const style = process.env.STYLE === "cinematic" ? "cinematic" : "standard";
if (!input || !output)
  throw Error("Expected input.mp4, target height, effort, and output.mp4.");
const root = path.resolve("public/browser-gpu");
const server = createServer(async (req, res) => {
  try {
    if (req.method !== "GET") throw Error("Unexpected request method");
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html");
      res.end("<title>FORGE local qualification</title>");
      return;
    }
    const file = path.resolve(
      root,
      "." +
        new URL(req.url, "http://localhost").pathname.replace(
          /^\/browser-gpu/,
          "",
        ),
    );
    if (!file.startsWith(root + path.sep)) throw Error("Invalid path");
    const info = await stat(file);
    res.writeHead(200, {
      "Content-Length": info.size,
      "Content-Type": file.endsWith(".mjs")
        ? "text/javascript"
        : file.endsWith(".wasm")
          ? "application/wasm"
          : "application/octet-stream",
    });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ acceptDownloads: true });
  page.on("console", (m) => console.log(m.type(), m.text()));
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.setContent('<input type="file">');
  await page.locator("input").setInputFiles(input);
  const download = page.waitForEvent("download", { timeout: 0 });
  download.catch(() => {});
  const report = await page.evaluate(
    async ({ target, effort, change, filters, style, upscaleMethod }) => {
      const adapter = await navigator.gpu.requestAdapter();
      const gpu = adapter?.info;
      const worker = new Worker("/browser-gpu/worker.mjs", { type: "module" });
      const id = crypto.randomUUID(),
        started = performance.now(),
        events = [];
      const [later, at] = change ? change.split("@").map(Number) : [];
      let changed = !change;
      return new Promise((resolve, reject) => {
        worker.onerror = (e) => reject(Error(e.message));
        worker.onmessage = async ({ data }) => {
          const { result, ...event } = data;
          events.push({ ...event, ms: performance.now() - started });
          if (!changed && data.stage === "Rendering" && data.total && data.completed >= data.total * at) {
            changed = true;
            worker.postMessage({ id, command: "setEffort", effort: later });
            events.push({ stage: "EffortChange", effort: later, completed: data.completed, ms: performance.now() - started });
          }
          if (
            data.stage !== "Rendering" ||
            !data.completed ||
            data.completed % 60 === 0
          )
            console.log(JSON.stringify(event));
          if (data.stage === "Failed") reject(Error(data.error));
          if (data.stage === "Complete") {
            const link = document.createElement("a");
            link.download = "render.mp4";
            link.href = URL.createObjectURL(result);
            link.click();
            resolve({
              device: gpu?.description,
              architecture: gpu?.architecture,
              browser: navigator.userAgent,
              effort,
              change: change ?? null,
              filters,
              style,
              target,
              events,
            });
          }
        };
        worker.postMessage({
          id,
          command: "start",
          file: document.querySelector("input").files[0],
          height: Number(target),
          effort: Number(effort),
          filters,
          style,
          upscaleMethod,
        });
      });
    },
    { target, effort, change, filters, style, upscaleMethod },
  );
  await (await download).saveAs(output);
  await writeFile(output + ".json", JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
