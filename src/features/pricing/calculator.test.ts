import { describe, expect, it } from "vitest";
import { estimateClip } from "./calculator";

describe("enhancement estimates", () => {
  it("keeps a ten-second clip free while accounting for processing time", () => {
    expect(estimateClip(10, 60, 30, 2)).toEqual({ tokens: 0, processingSeconds: 20 });
  });

  it("applies the scenario rate to the entire longer clip", () => {
    expect(estimateClip(10.5, 60, 30, 2)).toEqual({ tokens: 21, processingSeconds: 21 });
  });

  it("models multiple minutes independently of the Studio upload limit", () => {
    expect(estimateClip(300, 60, 24, 1.5)).toEqual({ tokens: 450, processingSeconds: 750 });
    expect(estimateClip(300, 20, 20, 0)).toEqual({ tokens: 0, processingSeconds: 300 });
  });

  it("rejects invalid estimates and rounds partial processing seconds up", () => {
    expect(estimateClip(30, 60, 0, 1)).toBeNull();
    expect(estimateClip(30, 60, 5, -1)).toBeNull();
    expect(estimateClip(Infinity, 60, 5, 1)).toBeNull();
    expect(estimateClip(1, 20, 30, 1)?.processingSeconds).toBe(1);
  });
});
