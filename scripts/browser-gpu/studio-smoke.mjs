// Exercise the real Studio upload, cancel, retry, export, and disposal path.
// Optional fourth argument: the output resolution to pick ("1440p" or "4K"; default
// Original). Clips over 30 seconds must offer trim handles; their default window renders.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const [url, input, destination, resolution] = process.argv.slice(2);
if (!destination)
  throw Error("Expected Studio URL, source clip and output MP4 (and optionally 1440p or 4K).");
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
  const render = page.getByRole("button", { name: "Render on my GPU" });
  // Enabled once the clip is inspected and the device probe for its output passed.
  await expect(render).toBeEnabled({ timeout: 90_000 });
  if (resolution) await page.getByRole("radio", { name: resolution }).click();
  const sizes = await page.getByTestId("output-dimensions").innerText();
  const trim = page.getByTestId("trim-window");
  console.log(
    `Studio shows ${sizes.replace(/\s+/g, " ")}${(await trim.count()) ? `, trim ${await trim.innerText()}` : ""}.`,
  );
  await expect(render).toBeEnabled({ timeout: 90_000 });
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
  await download.waitFor({ timeout: 1_200_000 });
  const saved = page.waitForEvent("download");
  await download.click();
  await (await saved).saveAs(destination);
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
