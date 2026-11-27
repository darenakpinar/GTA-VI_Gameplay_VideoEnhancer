import { describe, expect, it } from "vitest";
import { classifyLocalPlatform, exportFrameRate, formatEta, type PlatformSignals } from "./local-render";

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const desktop = (overrides: Partial<PlatformSignals>): PlatformSignals => ({
  userAgent: CHROME_MAC,
  maxTouchPoints: 0,
  brands: ["Chromium", "Google Chrome", "Not_A Brand"],
  mobile: false,
  platform: "macOS",
  architecture: "arm",
  ...overrides,
});

describe("classifyLocalPlatform", () => {
  it.each([
    ["Chrome on Apple silicon", desktop({})],
    ["Edge on Windows x86", desktop({ brands: ["Chromium", "Microsoft Edge"], platform: "Windows", architecture: "x86" })],
  ])("qualifies %s", (_, signals) => {
    expect(classifyLocalPlatform(signals)).toEqual({ tier: "qualified", note: null });
  });

  it.each([
    ["Chrome on an Intel Mac", desktop({ architecture: "x86" })],
    ["Chrome on Windows on Arm", desktop({ platform: "Windows", architecture: "arm" })],
    ["Chrome on Linux", desktop({ platform: "Linux", architecture: "x86" })],
    ["another Chromium brand", desktop({ brands: ["Chromium", "Brave"] })],
    ["a refused architecture hint", desktop({ architecture: undefined })],
    ["Safari or Firefox without client hints", { userAgent: CHROME_MAC.replace("Chrome/142.0.0.0 ", ""), maxTouchPoints: 0 }],
  ])("leaves %s unqualified", (_, signals) => {
    expect(classifyLocalPlatform(signals).tier).toBe("unqualified");
  });

  it.each([
    ["Android Chrome", desktop({ mobile: true, platform: "Android" })],
    ["an iPhone", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)", maxTouchPoints: 5 }],
    ["an iPad reporting a desktop UA", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", maxTouchPoints: 5 }],
  ])("sends %s to cloud only", (_, signals) => {
    expect(classifyLocalPlatform(signals).tier).toBe("mobile");
  });
});

describe("exportFrameRate", () => {
  it.each([
    [30, "60 FPS", "60fps"],
    [30000 / 1001, "59.94 FPS", "59.94fps"],
    [29.97, "59.94 FPS", "59.94fps"],
    [60000 / 1001, "59.94 FPS", "59.94fps"],
    [60, "60 FPS", "60fps"],
    [null, "60 FPS", "60fps"],
    [25, "50 FPS", "50fps"],
    [24, "48 FPS", "48fps"],
    [24000 / 1001, "47.95 FPS", "47.95fps"],
    [50, "50 FPS", "50fps"],
  ])("labels a %s FPS source", (fps, label, fileSuffix) => {
    expect(exportFrameRate(fps)).toEqual({ label, fileSuffix });
  });
});

describe("formatEta", () => {
  it("uses seconds under 90 and minutes above", () => {
    expect(formatEta(0.2)).toBe("About 1s left");
    expect(formatEta(44.1)).toBe("About 45s left");
    expect(formatEta(200)).toBe("About 4 min left");
  });
});
