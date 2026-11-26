// Render the X header from x-header-gta.html.
// Usage (from the repo root): node FORGE-Brand-Assets/banners/source/render.mjs [name]
// name defaults to x-header-gta; renders <name>.html to ../<name>.png and ../<name>@2x.png.
import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";

const base = process.argv[2] ?? "x-header-gta";
const page = new URL(`${base}.html`, import.meta.url).href;
const out = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [scale, name] of [[1, `${base}.png`], [2, `${base}@2x.png`]]) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 500 }, deviceScaleFactor: scale });
    const tab = await context.newPage();
    await tab.goto(page, { waitUntil: "networkidle" });
    await tab.evaluate(() => document.fonts.ready);
    // Every face the page used must have loaded; unused faces stay "unloaded".
    const fontsOk = await tab.evaluate(() => {
      const faces = [...document.fonts];
      return faces.some((f) => f.family.includes("Geist") && f.status === "loaded") && !faces.some((f) => f.status === "error");
    });
    if (!fontsOk) throw Error("Geist fonts did not load");
    await tab.screenshot({ path: out(name), clip: { x: 0, y: 0, width: 1500, height: 500 } });
    await context.close();
    console.log("wrote", name);
  }
} finally {
  await browser.close();
}
