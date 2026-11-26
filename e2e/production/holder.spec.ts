import { expect, test } from "@playwright/test";

test("production Pricing uses server status and Dashboard opens for a guest", async ({ page }) => {
  const walletRequests: string[] = [];
  await page.route("http://127.0.0.1:18380/api/v1/**", async route => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    if (route.request().url().includes("/wallet/")) walletRequests.push(name);
    const json = name === "policy" ? { enabled: true, chainId: 1, minimum: "25", tokenAddress: null }
      : name === "status" ? { address: null, expiresInMs: 0 } : [];
    await route.fulfill({ json });
  });
  await page.addInitScript(() => {
    localStorage.setItem("holderVerified", "true");
    localStorage.setItem("wallet-preview", "true");
  });
  await page.goto("/pricing?preview=true#wallet-preview");
  await expect(page.getByRole("button", { name: "Connect wallet" })).toBeEnabled();
  await expect(page.getByText("Sample wallet verified")).toHaveCount(0);
  await expect(page.getByText("Holder access verified")).toHaveCount(0);
  expect(walletRequests).toContain("status");
  expect(walletRequests).not.toContain("verify");
  await page.goto("/dashboard");
  await expect(page.getByTestId("jobs-empty")).toBeVisible();
});

test("an account change during signing requires a new connection", async ({ page }) => {
  const address = "0x" + "11".repeat(20);
  await page.addInitScript(first => {
    Object.defineProperty(window, "ethereum", { value: {
      request: async ({ method }: { method: string }) => {
        if (method === "eth_requestAccounts") return [first];
        if (method === "eth_chainId") return "0x1";
        if (method === "personal_sign") return "0x" + "00".repeat(65);
        if (method === "eth_accounts") return ["0x" + "22".repeat(20)];
        throw new Error("Unknown test wallet method");
      },
    } });
  }, address);
  let verifies = 0;
  await page.route("http://127.0.0.1:18380/api/v1/wallet/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/verify")) verifies++;
    const json = path.endsWith("/policy") ? { enabled: true, minimum: "25", chainId: 1 }
      : path.endsWith("/challenge") ? { message: "Local test challenge" } : { address: null, expiresInMs: 0 };
    await route.fulfill({ json });
  });
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /Browser wallet.*Detected/i }).click();
  await page.getByRole("button", { name: "Connect in browser" }).click();
  await expect(page.getByText(/Your wallet changed/)).toBeVisible();
  expect(verifies).toBe(0);
});

test("disconnecting the injected wallet clears verified Pricing access", async ({ page }) => {
  const address = "0x" + "33".repeat(20);
  await page.addInitScript(account => {
    Object.defineProperty(window, "ethereum", { value: {
      on: (event: string, listener: EventListener) => window.addEventListener(event, listener),
      removeListener: (event: string, listener: EventListener) => window.removeEventListener(event, listener),
      request: async ({ method }: { method: string }) => {
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [account];
        if (method === "eth_chainId") return "0x1";
        return "0x" + "00".repeat(65);
      },
    } });
  }, address);
  await page.route("http://127.0.0.1:18380/api/v1/wallet/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/policy") ? { enabled: true, minimum: "25", chainId: 1 }
      : path.endsWith("/challenge") ? { message: "Local test challenge" }
      : path.endsWith("/verify") ? { address, expiresInMs: 900_000 } : { address: null, expiresInMs: 0 };
    await route.fulfill({ json });
  });
  await page.goto("/pricing");
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByRole("button", { name: /Browser wallet.*Detected/i }).click();
  await page.getByRole("button", { name: "Connect in browser" }).click();
  await expect(page.getByText("Holder access verified")).toBeVisible();
  const revoked = page.waitForResponse(response => response.url().endsWith("/wallet/disconnect"));
  await page.evaluate(() => window.dispatchEvent(new Event("disconnect")));
  await revoked;
  await expect(page.getByRole("button", { name: "Connect wallet" })).toBeEnabled();
});
