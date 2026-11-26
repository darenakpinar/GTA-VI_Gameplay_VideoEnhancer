// Presentation order matters for B-frame captures. Keep only bounded packet metadata.
export function captureRate(times, tick) {
  if (times.length < 2)
    throw Error("Choose a capture containing at least two frames.");
  const rates = [30, 30000 / 1001, 60, 60000 / 1001];
  const errors = rates.map((rate) =>
    Math.max(...times.map((t, i) => Math.abs(t - times[0] - i / rate))),
  );
  const index = errors.indexOf(Math.min(...errors));
  const tolerance = Math.min(0.002, tick + 0.000002);
  if (errors[index] > tolerance) {
    const interval = (times.at(-1) - times[0]) / (times.length - 1);
    if (interval > 0 && times.every((t,i)=>Math.abs(t-times[0]-i*interval)<=tolerance))
      throw Error("Unsupported frame rate. Use a 30 FPS capture for local rendering.");
    throw Error("Variable frame rate. Export a constant 30 FPS capture.");
  }
  if (index >= 2)
    throw Error(
      "This capture is already 60 FPS. Choose a 30 FPS source for local interpolation.",
    );
  return rates[index];
}

export function idleTime(activeMs, effort) {
  return activeMs * (100 / Math.max(25, Math.min(100, effort)) - 1);
}

// Pause that paces each frame pair to busyMs × 100 / effort, where busyMs is the GPU time
// of the last completed pair and elapsedMs is time already spent in this iteration. With
// work queued ahead, the GPU keeps running during the pause, so pacing must target the
// period rather than add a fixed pause; when nothing overlaps this equals idleTime().
export function pauseTime(busyMs, elapsedMs, effort) {
  if (effort >= 100) return 0;
  return Math.max(0, busyMs + idleTime(busyMs, effort) - elapsedMs);
}

// Encoded frames per wall-clock second over a sliding time window, pacing included.
// After an effort change the window restarts; until it refills, the previous rate is
// scaled by the effort ratio (pacing makes throughput roughly proportional to effort).
export class Throughput {
  constructor({ windowMs = 10_000, minMs = 2_000, minSamples = 4 } = {}) {
    Object.assign(this, { windowMs, minMs, minSamples });
    this.samples = [];
    this.provisional = null;
  }
  push(now, completed) {
    this.samples.push([now, completed]);
    while (
      this.samples.length > this.minSamples &&
      now - this.samples[1][0] >= this.windowMs
    )
      this.samples.shift();
  }
  rate() {
    const s = this.samples;
    if (s.length < this.minSamples) return null;
    const [t0, c0] = s[0],
      [t1, c1] = s.at(-1);
    if (t1 - t0 < this.minMs || c1 <= c0) return null;
    return (c1 - c0) / (t1 - t0);
  }
  reset(scale) {
    const rate = this.rate() ?? this.provisional;
    this.provisional = rate && scale > 0 ? rate * scale : null;
    this.samples = [];
  }
  // Seconds left, or null while estimating.
  eta(total, completed) {
    const rate = this.rate() ?? this.provisional;
    return rate ? (total - completed) / rate / 1000 : null;
  }
}
