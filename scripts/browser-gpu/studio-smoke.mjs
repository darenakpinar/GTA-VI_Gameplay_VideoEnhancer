// Exercise the real Studio upload, cancel, retry, export, and disposal path.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const [url, input, destination, target] = process.argv.slice(2);
if (!destination)
  throw Error("Expected Studio URL, source MP4 and output MP4.");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext({
    acceptDownloads: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const writes = [];
  context.on("request", (req) => {
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method()) &&
      !req.url().includes("/__nextjs")
    )
      writes.push(req.url());
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Use my GPU", exact: true }).click();
  await page.locator('input[type="file"]').first().setInputFiles(input);
  if (target) {
    await page.getByRole("radio", { name: new RegExp(target === "2160" ? "4K" : "1440p") }).check();
    await page.getByLabel("Upscale quality").selectOption("ai");
  }
  const render = page.getByRole("button", { name: "Render on my GPU" });
  await render.click();
  await page.getByRole("button", { name: "Cancel render" }).click();
  assert.equal(await page.locator("a[download]").count(), 0);
  await page.getByRole("slider", { name: /Render effort/ }).fill("100");
  await render.click();
  await page
    .getByText(/Rendering ·/)
    .first()
    .waitFor({ timeout: 90_000 });
  await page.getByRole("slider", { name: /Render effort/ }).fill("50");
  const download = page.locator("a[download]").first();
  await download.waitFor({ timeout: target ? 900_000 : 180_000 });
  const saved = page.waitForEvent("download");
  await download.click();
  const file = await saved;
  if (target) assert.match(file.suggestedFilename(), /-ai-detail/);
  await file.saveAs(destination);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  assert.equal(await page.locator("a[download]").count(), 0);
  await page.waitForFunction(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("forge-browser-renders");
    for await (const entry of dir.keys()) if (entry) return false;
    return true;
  });
  assert.deepEqual(writes, []);
  console.log(
    "Local Studio passed cancel, retry, effort change, download, disposal and zero upload checks.",
  );
} finally {
  await browser.close();
}
