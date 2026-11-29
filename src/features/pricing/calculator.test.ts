import { describe, expect, it } from "vitest";
import { estimateClip, readPricingExport } from "./calculator";

describe("pricing access", () => {
  it("matches Studio's ten-second cloud threshold and free local exports", () => {
    expect(estimateClip(10, "cloud")).toEqual({ requiresHolder: false, tokensSpent: 0 });
    expect(estimateClip(10.01, "cloud")).toEqual({ requiresHolder: true, tokensSpent: 0 });
    expect(estimateClip(10, "local")).toEqual({ requiresHolder: false, tokensSpent: 0 });
  });

  it("rejects invalid or over-limit clips", () => {
    expect(estimateClip(0, "local")).toBeNull();
    expect(estimateClip(10.01, "local")?.requiresHolder).toBe(true);
    expect(estimateClip(30, "local")?.requiresHolder).toBe(true);
    expect(estimateClip(30.01, "local")).toBeNull();
    expect(estimateClip(300, "cloud")?.requiresHolder).toBe(true);
    expect(estimateClip(300.01, "cloud")).toBeNull();
  });

  it("passes only supported output presets and destinations into Studio", () => {
    expect(readPricingExport("cloud", "2160")).toEqual({ destination: "cloud", targetHeight: 2160 });
    expect(readPricingExport("local", "120")).toEqual({ destination: "local", targetHeight: undefined });
    expect(readPricingExport("invalid", "2160")).toBeUndefined();
  });
});
