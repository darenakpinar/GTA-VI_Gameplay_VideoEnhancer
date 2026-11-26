// Per-video filter tuning. A few frames sampled across the clip are measured on the CPU
// from their decoded luma plane, then mapped to filter strengths (0–100).
//
// Measured: noise (Immerkær's estimator on flat areas), compression blocking (step size
// on the 8-pixel grid against off-grid steps, plus the encode's bits per pixel) and
// softness (how many pixels strong edges spread across).
// Derived: sharpening, local contrast, halo limiting and anti-aliasing follow from those
// and the upscale factor; they are not measured separately.

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// luma: Uint8Array of width × height samples (stride = width), limited or full range.
export function measure(luma, width, height) {
  const at = (x, y) => luma[y * width + x];
  // Noise: |Laplacian-difference| mean over pixels whose gradient is small, so texture
  // and edges do not count as noise. σ = √(π/2) / 6 × mean|L|.
  let noiseSum = 0,
    noiseCount = 0,
    spread = 0,
    edges = 0;
  const flat = 12;
  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 3; x++) {
      const c = at(x, y);
      const l = at(x - 1, y), r = at(x + 1, y), u = at(x, y - 1), d = at(x, y + 1);
      const ul = at(x - 1, y - 1), ur = at(x + 1, y - 1), dl = at(x - 1, y + 1), dr = at(x + 1, y + 1);
      const gx = ur + 2 * r + dr - ul - 2 * l - dl;
      const gy = dl + 2 * d + dr - ul - 2 * u - ur;
      const g = Math.abs(gx) + Math.abs(gy);
      if (g < flat * 4) {
        noiseSum += Math.abs(4 * c - 2 * (l + r + u + d) + ul + ur + dl + dr);
        noiseCount++;
      }
      // Sharpness: at each strong vertical edge (the steepest 1-pixel step locally), the
      // share of the 4-pixel rise taken by that one step. A crisp edge is near 1; a
      // Gaussian blur of σ px gives about 0.4/σ.
      const step = Math.abs(r - c);
      const rise = Math.abs(at(x + 2, y) - at(x - 1, y));
      if (rise >= 32 && step >= Math.abs(c - l) && step > Math.abs(at(x + 2, y) - r)) {
        spread += Math.min(1, step / rise);
        edges++;
      }
    }
  }
  const noise = noiseCount
    ? (Math.sqrt(Math.PI / 2) / 6) * (noiseSum / noiseCount)
    : 0;
  // Blocking: mean step across columns 8k-1|8k against steps at other columns, only
  // where both sides are locally smooth (blocking shows in flat areas).
  let onGrid = 0,
    onCount = 0,
    offGrid = 0,
    offCount = 0;
  for (let y = 0; y < height; y += 2) {
    const row = y * width;
    for (let x = 2; x < width - 3; x++) {
      const p1 = luma[row + x - 1], p0 = luma[row + x], q0 = luma[row + x + 1], q1 = luma[row + x + 2];
      if (Math.abs(p1 - p0) > 3 || Math.abs(q1 - q0) > 3) continue;
      const step = Math.abs(q0 - p0);
      if (step > 12) continue;
      if ((x & 7) === 7) {
        onGrid += step;
        onCount++;
      } else {
        offGrid += step;
        offCount++;
      }
    }
  }
  const blocking =
    onCount && offCount ? (onGrid / onCount + 0.05) / (offGrid / offCount + 0.05) : 1;
  return { noise, blocking, sharpness: edges >= 200 ? spread / edges : null };
}

// Calibrated with scripts/browser-gpu/tune.mjs on 720p/1080p H.264 clips: clean CRF 12
// sources measure noise ≈ 0.3–0.6, blocking ≈ 1.0, 0.13+ bits per pixel, sharpness ≈ 0.5;
// 500 kbit/s 720p encodes 0.018 bits per pixel; deblocking turned off, blocking 1.2;
// added grain noise ≈ 6.5; a σ 1.5 blur sharpness ≈ 0.35.
export const TUNING = {
  noise: { from: 1.2, to: 4.5 },
  blocking: { from: 1.08, to: 1.4 },
  // Bits per pixel per frame, compared on a log scale.
  bits: { clean: 0.1, starved: 0.02 },
  sharpness: { soft: 0.36, crisp: 0.52 },
};

// stats: measure() results for the sampled frames; scale: output height / source height;
// bits: average video bits per pixel per frame, or null when unknown.
/** @param {number | null} [bits] */
export function tune(stats, scale = 1, bits = null) {
  if (!stats.length) return { ...NO_FILTERS, measured: null };
  const noise = median(stats.map((s) => s.noise));
  const blocking = median(stats.map((s) => s.blocking));
  const edges = stats.map((s) => s.sharpness).filter((v) => v !== null);
  const sharpness = edges.length ? median(edges) : null;
  const t = TUNING;
  const noisy = clamp01((noise - t.noise.from) / (t.noise.to - t.noise.from));
  const starved =
    bits > 0 ? clamp01(Math.log(t.bits.clean / bits) / Math.log(t.bits.clean / t.bits.starved)) : 0;
  const blocky = Math.max(
    clamp01((blocking - t.blocking.from) / (t.blocking.to - t.blocking.from)),
    starved,
  );
  // Without enough strong edges, assume an average source.
  const soft =
    sharpness === null
      ? 0.5
      : clamp01((t.sharpness.crisp - sharpness) / (t.sharpness.crisp - t.sharpness.soft));
  const up = clamp01((scale - 1) / 2); // 0 at Original, 0.5 at 2×, 1 at 3×.
  // Sharpening amplifies what cleanup could not remove, so back off on noisy or
  // compressed sources; upscaling and soft sources need more.
  const restraint = 1 - 0.6 * Math.max(noisy, blocky);
  const sharpen = (0.15 + 0.35 * up + 0.3 * soft) * restraint;
  const detail = (0.1 + 0.2 * up + 0.3 * soft) * restraint;
  const round = (v) => Math.round(100 * clamp01(v));
  return {
    compression: round(blocky),
    detail: round(detail),
    sharpen: round(sharpen),
    noise: round(noisy),
    // Halo limiting tracks the sharpening applied, so edges do not gain bright rims.
    dehalo: round(0.2 + 0.6 * sharpen),
    // Upscaling magnifies stair-stepped edges.
    antialias: round(0.1 + 0.3 * up),
    measured: { noise, blocking, bits, sharpness },
  };
}

export const NO_FILTERS = Object.freeze({
  compression: 0, detail: 0, sharpen: 0, noise: 0, dehalo: 0, antialias: 0,
});

// Strengths (0–100) → shader parameters, in 0–255 code values where they are levels.
// compression: H.264-style deblocking on the 4-pixel grid (steps under `alpha` with
//   smooth sides are treated as block edges), plus edge-preserving smoothing for ringing.
// noise: edge-preserving 3×3 smoothing and a motion-adaptive blend with the previous
//   cleaned frame; skipped across cuts.
// sharpen / detail: unsharp masking of luma at one and four source pixels after resizing.
// dehalo: limits how far sharpening may overshoot the local range.
// antialias: blends strong edges along their own direction.
export function filterParams(strengths) {
  const s = (key) => clamp01((strengths?.[key] ?? 0) / 100);
  const c = s("compression"), n = s("noise"), e = s("dehalo");
  return {
    alpha: c > 0 ? 2 + 22 * c : 0,
    beta: 1 + 4 * c,
    tc: 1 + 4 * c,
    spatial: 4 * n + 2 * c,
    chroma: 6 * n + 3 * c,
    blend: 0.7 * n,
    motion: 2 + 6 * n,
    sharpen: 1.5 * s("sharpen"),
    detail: 0.8 * s("detail"),
    margin: e > 0 ? 32 * (1 - e) ** 2 : 1e6,
    antialias: s("antialias"),
  };
}
