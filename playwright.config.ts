import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for the real processing workflow: browser -> Next.js ->
 * FastAPI -> Redis/RQ -> worker -> FFmpeg, and back.
 *
 * They need Redis and the database to be running (`docker compose up -d`).
 * The API, the worker and the Next.js dev server are started here if they
 * are not already up.
 */
const WEB_URL = process.env.FORGE_WEB_URL ?? "http://localhost:3000";
const API_URL = process.env.FORGE_API_URL ?? "http://localhost:8000";

export default defineConfig({
  testDir: "./e2e",
  testIgnore: "**/production/**",
  globalSetup: "./e2e/global-setup.ts",
  // Jobs share one local worker, so run the specs one after another.
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    acceptDownloads: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "bash scripts/dev-backend.sh",
      url: `${API_URL}/api/v1/health/live`,
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: "npm run dev",
      url: WEB_URL,
      reuseExistingServer: true,
      env: { NEXT_PUBLIC_FORGE_API_URL: API_URL },
      timeout: 120_000,
    },
  ],
});
