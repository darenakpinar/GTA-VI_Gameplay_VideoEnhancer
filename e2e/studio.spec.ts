import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { API_URL, clip } from "./fixtures";

/** What FFprobe says about a file on disk: independent of anything the app claims. */
function probe(file: string) {
  const out = execFileSync("ffprobe", [
    "-v", "error", "-print_format", "json", "-show_streams", "-show_format", file,
  ]).toString();
  const data = JSON.parse(out) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number }[];
    format: { duration: string };
  };
  const video = data.streams.find((stream) => stream.codec_type === "video")!;
  const audio = data.streams.find((stream) => stream.codec_type === "audio");
  return {
    codec: video.codec_name,
    width: video.width,
    height: video.height,
    audio: audio?.codec_name ?? null,
    duration: Number(data.format.duration),
  };
}

async function loadClip(page: Page, file: string) {
  await page.goto("/legacy/standard-enhancer");
  await expect(page.getByTestId("mode-banner")).toContainText("Standard Enhancement");
  await page.locator('input[type="file"]').first().setInputFiles(file);
}

async function jobsFromApi(page: Page) {
  // Same browser context, so the same guest-session cookie.
  const response = await page.context().request.get(`${API_URL}/api/v1/jobs`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as { id: string; status: string; output: unknown; error: { code: string } | null }[];
}

test("Gameplay Studio previews 1440p output and submits it to the gameplay engine", async ({ page }) => {
  await page.route(`${API_URL}/api/v1/engines`, (route) => route.fulfill({
    json: [{
      id: "gameplay", label: "Gameplay Enhancement", kind: "ai", technology: "RIFE",
      description: "Gameplay frame interpolation.", presets: [], upscaleFactors: [1, 2], pipeline: [],
      available: true, unavailableReason: null,
      qualifiedInputs: [{ width: 1280, height: 720, upscaleFactor: 2 }],
    }],
  }));
  // The local browser can exercise upload and inspect the requested job. The NVIDIA
  // processing worker is covered separately and is unavailable on Apple Silicon.
  await page.route(`${API_URL}/api/v1/jobs`, (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 503, json: { code: "WORKER_OFFLINE", message: "Test worker is offline." } })
    : route.continue());
  await page.goto("/studio");
  await expect(page.getByRole("heading", { name: "GTA 6 gameplay at 60 FPS." })).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles(clip("slow"));
  await expect(page.getByTestId("info-resolution")).toHaveText("1280 × 720");
  await expect(page.getByTestId("gameplay-blocked")).toContainText("qualified GPU worker");
  await expect(page.getByTestId("run-button")).toBeDisabled();

  await page.getByRole("radio", { name: /1440p/ }).check();
  await expect(page.getByTestId("output-dimensions")).toContainText("2560 × 1440");
  const created = page.waitForRequest((request) => request.url().endsWith("/api/v1/jobs") && request.method() === "POST");
  await page.getByTestId("run-button").click();
  expect((await created).postDataJSON()).toMatchObject({ mode: "gameplay", preset: "balanced", upscaleFactor: 2 });
  await expect(page.getByRole("region", { name: "Gameplay export" }).getByRole("alert")).toHaveText("Test worker is offline.");
});

test("a real video is uploaded, processed, compared and downloaded", async ({ page }, testInfo) => {
  await loadClip(page, clip("valid"));

  // Live mode is labeled for what it is, and nothing claims to be a demo.
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  await expect(page.getByTestId("mode-banner")).toContainText("No AI model is used");
  await expect(page.getByTestId("studio-phase")).toHaveText("READY");
  await expect(page.getByTestId("info-resolution")).toHaveText("640 × 360");
  await expect(page.getByTestId("output-dimensions")).toContainText("1280 × 720");

  const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/v1/uploads") && r.request().method() === "POST");
  const created = page.waitForResponse((r) => r.url().endsWith("/api/v1/jobs") && r.request().method() === "POST");
  await page.getByTestId("run-button").click();
  expect((await uploaded).status()).toBe(201);
  expect((await created).status()).toBe(201);

  // The result panel only appears once the backend reports a verified output.
  const result = page.getByTestId("result-panel");
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("studio-phase")).toHaveText("COMPLETE");
  await expect(page.getByTestId("result-mode")).toHaveText("Standard Enhancement · FFmpeg");
  await expect(page.getByTestId("result-resolution")).toHaveText("1280 × 720");
  await expect(page.getByTestId("result-disclosure")).toContainText("No AI model is used");
  await expect(result).not.toContainText(/AI enhance|AI restor|neural/i);

  // Both sides of the comparison are the real files: original 640x360, output 1280x720.
  const original = result.getByLabel("Original video", { exact: true });
  const processed = result.getByLabel("Standard Enhancement video", { exact: true });
  await expect.poll(() => original.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(640);
  await expect.poll(() => processed.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);
  expect(await processed.evaluate((v: HTMLVideoElement) => v.videoHeight)).toBe(720);
  await expect(result).toContainText("conventional, not AI");

  // Shared transport: one button plays both, and they stay together.
  await result.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => processed.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.4);
  const times = await result.evaluate((root) =>
    Array.from(root.querySelectorAll("video")).map((video) => ({ time: video.currentTime, paused: video.paused })),
  );
  expect(times).toHaveLength(2);
  expect(Math.abs(times[0].time - times[1].time)).toBeLessThan(0.35);
  await result.getByRole("button", { name: "Pause", exact: true }).click();
  await expect.poll(() => original.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

  // The comparison slider responds to the keyboard.
  const slider = result.getByRole("slider", { name: "Comparison position" });
  await slider.focus();
  await page.keyboard.press("End");
  await expect(slider).toHaveAttribute("aria-valuenow", "100");

  // Download, and check the bytes with FFprobe rather than trusting the page.
  const downloading = page.waitForEvent("download");
  await page.getByTestId("download-link").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("valid-forge-2x.mp4");
  const saved = testInfo.outputPath("downloaded.mp4");
  await download.saveAs(saved);
  const info = probe(saved);
  expect(info).toMatchObject({ codec: "h264", width: 1280, height: 720, audio: "aac" });
  expect(Math.abs(info.duration - 3)).toBeLessThan(0.2);

  // The dashboard shows the same job from the server, with its real output.
  const [job] = await jobsFromApi(page);
  expect(job.status).toBe("COMPLETED");
  await page.goto("/dashboard");
  const card = page.getByTestId("job-card");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("data-status", "completed");
  await expect(card).toContainText("valid.mp4");
  await expect(card).toContainText("1280 × 720");
  await expect(card).toContainText("Standard Enhancement · FFmpeg");
  await expect(card.getByRole("link", { name: "Download" })).toHaveAttribute("href", /\/api\/v1\/jobs\/.+\/download\?/);
  await expect(page.getByTestId("job-summary")).toContainText("Completed1");
  await card.getByRole("button", { name: "Compare" }).click();
  await expect.poll(() => card.getByLabel("Standard Enhancement video", { exact: true }).evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);

  // Removing the job deletes it on the server too.
  await card.getByRole("button", { name: /Remove/ }).click();
  await expect(page.getByTestId("jobs-empty")).toBeVisible();
  expect(await jobsFromApi(page)).toHaveLength(0);
});

test("processing shows the real stage with measured progress, and can be cancelled", async ({ page }) => {
  await loadClip(page, clip("slow"));
  await expect(page.getByTestId("studio-phase")).toHaveText("READY");
  await page.getByTestId("run-button").click();

  const panel = page.getByTestId("processing-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("processing-mode")).toHaveText("Standard Enhancement · FFmpeg");
  await expect(page.getByText("Simulated progress")).toHaveCount(0);

  // The pipeline shown is the one the engine really runs: three stages, no separate encoding step.
  await expect(panel.locator("[data-stage]")).toHaveCount(3);
  const processing = panel.locator('[data-stage="processing"]');
  await expect(processing).toHaveAttribute("data-state", "active", { timeout: 30_000 });
  await expect(panel.locator('[data-stage="validating"]')).toHaveAttribute("data-state", "done");

  // A percentage appears only because FFmpeg reported one, and it moves forward.
  const percent = panel.getByTestId("stage-percent");
  await expect(percent).toBeVisible({ timeout: 20_000 });
  const first = Number.parseInt((await percent.textContent()) ?? "", 10);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(first).toBeLessThanOrEqual(100);
  await expect
    .poll(async () => Number.parseInt((await percent.textContent().catch(() => null)) ?? "-1", 10), { timeout: 20_000 })
    .toBeGreaterThan(first);

  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("The last run was canceled.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("studio-phase")).toHaveText("READY");
  await expect(page.getByTestId("download-link")).toHaveCount(0);

  const [job] = await jobsFromApi(page);
  expect(job.status).toBe("CANCELLED");
  expect(job.output).toBeNull();

  await page.goto("/dashboard");
  const card = page.getByTestId("job-card");
  await expect(card).toHaveAttribute("data-status", "canceled");
  await expect(card).toContainText("Stopped at: Filtering and encoding");
  await expect(card.getByRole("link", { name: "Download" })).toHaveCount(0);
});

test("a video that cannot be processed fails with an error and nothing to download", async ({ page }) => {
  // The browser can read this file's metadata, so it passes the local checks and is uploaded.
  await loadClip(page, clip("truncated"));
  await expect(page.getByTestId("studio-phase")).toHaveText("READY");
  await page.getByTestId("run-button").click();

  const failure = page.getByTestId("failure-panel");
  await expect(failure).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("studio-phase")).toHaveText("ERROR");
  await expect(failure.getByRole("alert")).toContainText(/could not be processed|did not pass verification/);
  await expect(failure.getByRole("alert")).toContainText("No video was produced");
  await expect(failure.locator('[data-state="failed"]')).toHaveCount(1);
  // No fabricated result: no comparison, no download.
  await expect(page.getByTestId("result-panel")).toHaveCount(0);
  await expect(page.getByTestId("download-link")).toHaveCount(0);
  await expect(page.locator("video[aria-label$='Enhancement video']")).toHaveCount(0);

  const [job] = await jobsFromApi(page);
  expect(job.status).toBe("FAILED");
  expect(job.output).toBeNull();
  expect(["PROCESSING_FAILED", "OUTPUT_VERIFICATION_FAILED"]).toContain(job.error?.code);
  const download = await page.context().request.get(`${API_URL}/api/v1/jobs/${job.id}/download`);
  expect(download.status()).toBe(409);

  await page.goto("/dashboard");
  const card = page.getByTestId("job-card");
  await expect(card).toHaveAttribute("data-status", "failed");
  await expect(card.getByRole("alert")).toContainText(job.error!.code);
  await expect(card).toContainText("No output was produced.");
});

test("an unsupported codec is refused in the browser and never uploaded", async ({ page }) => {
  let uploads = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/v1/uploads") && request.method() === "POST") uploads += 1;
  });
  await loadClip(page, clip("mpeg4"));

  await expect(page.getByTestId("studio-phase")).toHaveText("ERROR");
  // Chromium either cannot read MPEG-4 Part 2 at all, or reads it and we reject the codec.
  const issue = page.locator("[data-code]").first();
  await expect(issue).toBeVisible();
  expect(["CODEC_NOT_SUPPORTED", "UNREADABLE"]).toContain(await issue.getAttribute("data-code"));
  await expect(page.getByTestId("run-button")).toBeDisabled();
  expect(uploads).toBe(0);
});

test("the server enforces the rules even when the browser's checks are bypassed", async ({ page }) => {
  await page.goto("/studio");
  // Post straight to the API, as a client that skipped the Studio's validation would.
  const response = await page.context().request.post(`${API_URL}/api/v1/uploads`, {
    headers: { Origin: new URL(page.url()).origin },
    multipart: { file: { name: "pretend-h264.mp4", mimeType: "video/mp4", buffer: (await import("node:fs")).readFileSync(clip("mpeg4")) } },
  });
  expect(response.status()).toBe(422);
  expect((await response.json()).code).toBe("UNSUPPORTED_CODEC");
});

test("an unreachable backend is reported, not replaced by a simulation", async ({ page }) => {
  await page.route(`${API_URL}/**`, (route) => route.abort("connectionrefused"));
  await page.goto("/studio");

  await expect(page.getByTestId("backend-down")).toContainText("cannot be reached");
  await expect(page.getByTestId("backend-down")).toContainText("Nothing is being simulated");
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);

  await page.locator('input[type="file"]').first().setInputFiles(clip("valid"));
  await expect(page.getByTestId("info-resolution")).toHaveText("640 × 360");
  await expect(page.getByTestId("run-button")).toBeDisabled();

  await page.goto("/dashboard");
  await expect(page.getByTestId("jobs-error")).toContainText("Could not reach the FORGE API");
});

test("one visitor's videos are invisible to another", async ({ page, browser }) => {
  await loadClip(page, clip("valid"));
  await page.getByTestId("run-button").click();
  await expect(page.getByTestId("result-panel")).toBeVisible({ timeout: 60_000 });
  const [job] = await jobsFromApi(page);

  const stranger = await browser.newContext({ extraHTTPHeaders: { Origin: new URL(page.url()).origin } });
  try {
    const other = await stranger.newPage();
    await other.goto("/dashboard");
    await expect(other.getByTestId("jobs-empty")).toBeVisible();
    await expect(other.getByTestId("job-card")).toHaveCount(0);
    for (const path of [`/jobs/${job.id}`, `/jobs/${job.id}/download`]) {
      expect((await stranger.request.get(`${API_URL}/api/v1${path}`)).status()).toBe(404);
    }
    expect((await stranger.request.post(`${API_URL}/api/v1/jobs/${job.id}/cancel`)).status()).toBe(404);
    expect((await stranger.request.delete(`${API_URL}/api/v1/jobs/${job.id}`)).status()).toBe(404);
  } finally {
    await stranger.close();
  }
  // Still there for its owner.
  expect((await jobsFromApi(page))[0].id).toBe(job.id);
});
