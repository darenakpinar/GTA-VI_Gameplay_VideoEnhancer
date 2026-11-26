import { defineConfig } from "@playwright/test";

// Run against a production bundle compiled with NEXT_PUBLIC_FORGE_API_URL=http://127.0.0.1:18380.
export default defineConfig({
  testDir: "./e2e/production",
  use: { baseURL: "http://127.0.0.1:18300", browserName: "chromium" },
  webServer: {
    command: "node_modules/.bin/next start -H 127.0.0.1 -p 18300",
    url: "http://127.0.0.1:18300/pricing",
    timeout: 60_000,
  },
});
