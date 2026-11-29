// What a source clip is and how local rendering will treat it. Pure functions apart from
// describe(), which reads a Mediabunny Input; shared by the render worker and Studio.

// Frame rates a capture is conformed to. Anything else is rejected.
export const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60];
// Model canvases (the browser models are exported at these fixed sizes).
export const CANVASES = [
  [1280, 720],
  [1920, 1080],
];
export const MAX_SECONDS = 30;
// Decoded frame formats whose planes are read as they are; any other SDR frame is read as
// RGBA in BT.709 (VideoFrame.copyTo conversion), which keeps colour within about one code
// value on Chrome/macOS.
export const RAW_FORMATS = ["NV12", "I420"];

const even = (v) => Math.max(2, Math.round(v / 2) * 2);
// Mediabunny format names → the names people use for the files.
const CONTAINER_NAMES = {
  "QuickTime File Format": "MOV",
  Matroska: "MKV",
  "MPEG Transport Stream": "MPEG-TS",
};

// Read container, track and colour facts. `frame` is the first decoded VideoFrame, used for
// facts only decoding reveals (raw plane format, colour space); pass null to skip.
export async function describe(input, frame = null) {
  const videos = await input.getVideoTracks();
  if (videos.length !== 1)
    throw Error("Choose a clip with exactly one video track.");
  const [video] = videos;
  const audio = [];
  for (const track of await input.getAudioTracks())
    audio.push({ codec: await track.getCodec(), decodable: await track.canDecode() });
  const aspect = await video.getPixelAspectRatio();
  const start = Math.max(0, await input.getFirstTimestamp());
  const colorSpace = (await video.getColorSpace()) ?? {};
  const format = (await input.getFormat()).name;
  return {
    container: CONTAINER_NAMES[format] ?? format,
    codec: await video.getCodec(),
    codecString: await video.getCodecParameterString(),
    width: await video.getCodedWidth(),
    height: await video.getCodedHeight(),
    rotation: await video.getRotation(),
    flip: await video.getFlip(),
    squarePixels: aspect.num === aspect.den,
    colorSpace,
    hdr:
      (await video.hasHighDynamicRange()) ||
      ["pq", "hlg"].includes(colorSpace.transfer),
    decodable: await video.canDecode(),
    frameFormat: frame ? frame.format : undefined,
    audio,
    start,
    duration: (await input.computeDuration()) - start,
  };
}

// Map presentation timestamps (sorted, seconds) onto a constant-rate grid. Returns the
// snapped rate, the grid's first slot time and, per slot, the source frame shown there. Constant-rate captures
// map one to one; variable-rate ones repeat or drop frames to stay on the grid.
export function conform(times, tick = 1 / 90000) {
  if (times.length < 2)
    throw Error("Choose a capture containing at least two frames.");
  const intervals = times.slice(1).map((t, i) => t - times[i]);
  const median = [...intervals].sort((a, b) => a - b)[intervals.length >> 1];
  if (!(median > 0)) throw Error("The capture has duplicate timestamps.");
  // Period: mean of ordinary intervals (jitter cancels, gaps are left out), then a
  // least-squares fit of timestamps against their frame numbers over the whole clip.
  const ordinary = intervals.filter((d) => d > 0.5 * median && d < 1.5 * median);
  const rough = ordinary.reduce((a, b) => a + b, 0) / ordinary.length;
  const index = times.map((t) => Math.round((t - times[0]) / rough));
  const meanI = index.reduce((a, b) => a + b, 0) / index.length;
  const meanT = times.reduce((a, b) => a + b, 0) / times.length;
  let num = 0,
    den = 0;
  index.forEach((n, i) => {
    num += (n - meanI) * (times[i] - meanT);
    den += (n - meanI) ** 2;
  });
  const period = den > 0 ? num / den : rough;
  const nearest = (p) =>
    RATES.reduce((best, r) => (Math.abs(1 / r - p) < Math.abs(1 / best - p) ? r : best));
  const off = (r, p) => Math.abs(1 / r - p) > 0.02 / r;
  let rate = nearest(period);
  // Screen recordings add frames between their regular ones whenever the screen changes
  // (a Mac capture at 30 FPS lands frames on a 120 Hz tick), which pulls the fit off the
  // grid. When most intervals still sit on a supported rate, conform to that rate and
  // drop the extra frames.
  const byMedian = off(rate, period) && !off(nearest(median), median);
  if (byMedian) rate = nearest(median);
  else if (off(rate, period))
    throw Error(
      `Unsupported frame rate (${(1 / period).toFixed(2)} FPS). Use a 24, 25, 30, 50 or 60 FPS capture.`,
    );
  const tolerance = Math.min(0.002, tick + 0.000002);
  // Grid origin from the same fit (or the first frame), moved to the slot nearest the first frame.
  const fitted = byMedian ? times[0] : meanT - meanI / rate;
  const start = fitted + Math.round((times[0] - fitted) * rate) / rate;
  const count = Math.round((times.at(-1) - start) * rate) + 1;
  const slots = new Int32Array(count);
  let source = 0,
    jitter = 0;
  for (let k = 0; k < count; k++) {
    const t = start + k / rate;
    while (source + 1 < times.length && Math.abs(times[source + 1] - t) <= Math.abs(times[source] - t))
      source++;
    slots[k] = source;
    jitter = Math.max(jitter, Math.abs(times[source] - t));
  }
  const used = new Set(slots).size;
  const vfr = count !== times.length || used !== times.length || jitter > tolerance;
  return {
    rate,
    start,
    slots,
    vfr,
    jitter,
    dropped: times.length - used,
    repeated: count - used,
  };
}

// The size a frame is processed at: unchanged when it fits a model canvas (in either
// orientation), otherwise scaled down, keeping its shape, to the largest canvas.
/** @returns {{ width: number, height: number, downscaled: boolean }} */
export function fit(width, height) {
  const long = Math.max(width, height),
    short = Math.min(width, height);
  const [canvasLong, canvasShort] = CANVASES.at(-1);
  const factor = Math.min(1, canvasLong / long, canvasShort / short);
  if (factor === 1) return { width, height, downscaled: false };
  return {
    width: Math.min(Math.round(width * factor), width > height ? canvasLong : canvasShort),
    height: Math.min(Math.round(height * factor), width > height ? canvasShort : canvasLong),
    downscaled: true,
  };
}

// A crop rectangle in coded pixels: whole, even (4:2:0 chroma) and inside the frame.
/**
 * @param {{ x: number, y: number, width: number, height: number } | null | undefined} crop
 * @param {number} width
 * @param {number} height
 */
export function checkCrop(crop, width, height) {
  if (!crop) return { x: 0, y: 0, width, height };
  const { x, y, width: w, height: h } = crop;
  const ok = [x, y, w, h].every((v) => Number.isInteger(v) && v % 2 === 0) &&
    x >= 0 && y >= 0 && w >= 16 && h >= 16 && x + w <= width && y + h <= height;
  if (!ok) throw Error("The crop does not fit inside the video. Turn off Crop black bars and retry.");
  return { x, y, width: w, height: h };
}

// Where the model works and what size comes out. Frames stay in coded orientation; the
// output carries the source's rotation as metadata. Portrait-coded frames are transposed
// for the landscape model canvas and transposed back on export. `crop` (coded pixels)
// selects the picture; a picture larger than 1080p is scaled down to the 1920×1080
// canvas first. `target` is the output's short edge (null keeps the picture size); the
// picture's shape is kept.
/**
 * @param {{ width: number, height: number, rotation?: number }} source
 * @param {number | null} [target]
 * @param {{ crop?: { x: number, y: number, width: number, height: number } | null }} [options]
 */
export function geometry({ width, height, rotation = 0 }, target = null, { crop = null } = {}) {
  const area = checkCrop(crop, width, height);
  const transpose = area.height > area.width;
  const processed = fit(area.width, area.height);
  const workW = transpose ? processed.height : processed.width,
    workH = transpose ? processed.width : processed.height;
  const canvas = CANVASES.find(([w, h]) => w >= workW && h >= workH);
  const short = Math.min(area.width, area.height);
  if (target !== null && target <= short)
    throw Error("Choose an output larger than the source, or Original.");
  const outScale = target === null ? 1 : target / short;
  const outW = even(area.width * outScale),
    outH = even(area.height * outScale);
  const turned = rotation === 90 || rotation === 270;
  return {
    transpose,
    srcW: width,
    srcH: height,
    cropX: area.x,
    cropY: area.y,
    cropW: area.width,
    cropH: area.height,
    // Processed picture in coded orientation; workW/workH are the same on the canvas.
    procW: processed.width,
    procH: processed.height,
    downscaled: processed.downscaled,
    workW,
    workH,
    canvasW: canvas[0],
    canvasH: canvas[1],
    outW,
    outH,
    // Output size over processed size (what sharpening and tuning scale with).
    scale: (target ?? short) / Math.min(processed.width, processed.height),
    displayW: turned ? outH : outW,
    displayH: turned ? outW : outH,
  };
}

// The part of a clip to render, in seconds from its first frame. Without a request the
// first `max` seconds (default MAX_SECONDS) are used. The window always holds at least a
// second (or the clip). Studio passes a smaller `max` to keep renders within the free length.
/**
 * @param {number} duration
 * @param {{ start?: number, end?: number } | null} [request]
 * @param {number} [max]
 * @returns {{ start: number, end: number }}
 */
export function trimWindow(duration, request = null, max = MAX_SECONDS) {
  const limit = Math.min(max, MAX_SECONDS);
  const length = Math.min(duration, limit);
  const minimum = Math.min(1, duration);
  let start = Number.isFinite(request?.start) ? request.start : 0;
  let end = Number.isFinite(request?.end) ? request.end : start + length;
  start = Math.min(Math.max(0, start), duration - minimum);
  end = Math.min(Math.max(end, start + minimum), duration, start + limit);
  return { start, end };
}

// Frames of `times` (sorted presentation times, seconds) shown inside [start, end) seconds
// after `origin`: returns the index range [from, to). A frame already on screen at
// `start` is included, so the window never opens on a gap.
export function windowFrames(times, { start, end }, origin = times[0] ?? 0) {
  const a = origin + start + 0.000002,
    b = origin + end - 0.000002;
  let from = 0;
  while (from + 1 < times.length && times[from + 1] <= a) from++;
  let to = from;
  while (to < times.length && times[to] < b) to++;
  return { from, to: Math.max(to, Math.min(times.length, from + 2)) };
}

// Uniform black bars around the picture, from luma planes of frames sampled across the
// clip (Uint8Array, stride = width, limited or full range). A row or column counts as a
// bar only if it is black in every frame, so a dark scene in one frame never crops
// picture. Returns the picture as an even crop rectangle, rounded outward, or null when
// there are no bars (or nothing but black).
export const BAR_LEVEL = { mean: 24, peak: 40, stray: 0.005 };
export function detectBars(frames, width, height) {
  if (!frames.length) return null;
  const black = (luma, start, step, count) => {
    let sum = 0,
      bright = 0;
    for (let i = 0, k = start; i < count; i++, k += step) {
      const v = luma[k];
      sum += v;
      if (v > BAR_LEVEL.peak) bright++;
    }
    return sum / count <= BAR_LEVEL.mean && bright <= Math.max(1, BAR_LEVEL.stray * count);
  };
  const row = (y) => frames.every((f) => black(f, y * width, 1, width));
  const column = (x) => frames.every((f) => black(f, x, width, height));
  let top = 0,
    bottom = height,
    left = 0,
    right = width;
  while (top < height && row(top)) top++;
  if (top === height) return null;
  while (bottom > top && row(bottom - 1)) bottom--;
  while (left < width && column(left)) left++;
  while (right > left && column(right - 1)) right--;
  // Ignore slivers (encoder padding, a stray dark edge); keep at least a third of each axis.
  const least = (size) => Math.max(8, Math.round(size * 0.01));
  if (top < least(height)) top = 0;
  if (height - bottom < least(height)) bottom = height;
  if (left < least(width)) left = 0;
  if (width - right < least(width)) right = width;
  if (right - left < width / 3 || bottom - top < height / 3) return null;
  const x = left - (left % 2),
    y = top - (top % 2);
  const crop = {
    x,
    y,
    width: Math.min(width - x, right - x + ((right - x) % 2)),
    height: Math.min(height - y, bottom - y + ((bottom - y) % 2)),
  };
  if (crop.width === width && crop.height === height) return null;
  return crop;
}

// Decide local or cloud rendering. `caps`: { aacEncode: boolean }. `trim`: the window
// that renders (defaults to the whole clip). Reasons are shown to the user, so they say
// what is different about the clip rather than what the code checks.
export const MAX_PIXELS = 5120 * 2880;
/**
 * @param {{ start: number, end: number } | null} [trim]
 * @returns {{ path: "local" | "cloud" | "none", reasons: string[] }}
 */
export function route(desc, caps = {}, trim = null) {
  const reasons = [];
  const length = trim ? trim.end - trim.start : desc.duration;
  if (length > MAX_SECONDS + 0.00001)
    return {
      path: "none",
      reasons: [`Choose up to ${MAX_SECONDS} seconds of the clip with the trim handles.`],
    };
  if (!desc.decodable)
    reasons.push(`This browser can't decode ${desc.codec?.toUpperCase() ?? "this"} video.`);
  if (desc.hdr)
    reasons.push("HDR video is converted to SDR in the cloud.");
  if (desc.interlaced) reasons.push("Interlaced video is deinterlaced in the cloud.");
  if (!desc.squarePixels) reasons.push("Non-square pixels are corrected in the cloud.");
  if (desc.width * desc.height > MAX_PIXELS)
    reasons.push(
      `Clips larger than 5120×2880 (this one is ${desc.width}×${desc.height}) render in the cloud.`,
    );
  for (const track of desc.audio) {
    if (!track.decodable) reasons.push(`This browser can't decode ${track.codec} audio.`);
    else if (track.codec !== "aac" && !caps.aacEncode)
      reasons.push(`This browser can't convert ${track.codec} audio to AAC.`);
  }
  return { path: reasons.length ? "cloud" : "local", reasons: [...new Set(reasons)] };
}

// How a decoded frame is read: raw planes, or RGBA through the browser's conversion.
export function readMode(frameFormat) {
  return RAW_FORMATS.includes(frameFormat) ? "planes" : "rgba";
}

// Classify a 50/60 FPS capture from per-frame mean absolute luma differences, where
// diffs[i] compares frame i + 1 with frame i. A capture whose frames come in identical
// pairs (a 25/30 FPS game recorded at 50/60) is "repeated": the duplicates are rebuilt as
// interpolated frames. Anything else is "genuine" and is only filtered.
export const REPEAT_THRESHOLD = 0.5;
export function cadence(diffs, threshold = REPEAT_THRESHOLD) {
  const parity = [[], []];
  diffs.forEach((d, i) => parity[i % 2].push(d));
  const still = (list) => list.filter((d) => d < threshold).length / Math.max(1, list.length);
  const [even, odd] = parity.map(still);
  const duplicate = new Uint8Array(diffs.length + 1);
  let kind = "genuine";
  // diffs[i] at even i compares an odd frame with the even frame before it.
  const phase = even >= 0.9 && odd <= 0.2 ? 0 : odd >= 0.9 && even <= 0.2 ? 1 : -1;
  if (phase >= 0) {
    kind = "repeated";
    diffs.forEach((d, i) => {
      if (i % 2 === phase && d < threshold) duplicate[i + 1] = 1;
    });
  } else if (even > 0.9 && odd > 0.9) kind = "static";
  else if (even + odd > 0.1) kind = "mixed";
  return { kind, phase, duplicate, stillEven: even, stillOdd: odd };
}

// H.264 level for a frame size and rate (Table A-1), never below 4.2 so existing 720p and
// 1080p exports keep their codec string.
const LEVELS = [
  [0x2a, 8704, 522240],
  [0x32, 22080, 589824],
  [0x33, 36864, 983040],
  [0x34, 36864, 2073600],
  [0x3c, 139264, 4177920],
  [0x3d, 139264, 8355840],
  [0x3e, 139264, 16711680],
];
export function avcLevel(width, height, rate) {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const level = LEVELS.find(
    ([, frame, perSecond]) =>
      mbs <= frame &&
      mbs * rate <= perSecond &&
      Math.max(width, height) / 16 <= Math.sqrt(8 * frame),
  );
  if (!level) throw Error(`${width}×${height} at ${Math.round(rate)} FPS exceeds H.264 limits.`);
  return level[0];
}
