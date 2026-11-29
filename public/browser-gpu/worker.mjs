import { loadSuperResolution, supportsSuperResolution } from "./super-resolution.mjs";
import {
  Output,
  Mp4OutputFormat,
  StreamTarget,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  EncodedPacketSink,
  EncodedAudioPacketSource,
  AudioSampleSink,
  AudioSampleSource,
  canEncodeAudio,
} from "./vendor/mediabunny.min.mjs";
import {
  getAdapter,
  loadModel,
  createRenderer,
  copyPlanes,
  copyRgba,
  rgbaLuma,
} from "./gpu.mjs";
import { measure, tune, NO_FILTERS } from "./tune.mjs";
import { openInput, inspect, probeEncode, encoderConfig, timestamps } from "./media.mjs";
import { cadence, checkCrop, geometry, readMode, route } from "./source.mjs";
import { pauseTime, Throughput } from "./timing.mjs";

let active;
const emit = (id, stage, extra = {}) => postMessage({ id, stage, ...extra });
const message = (err) => {
  if (err?.name === "QuotaExceededError")
    return "Local storage is full. Free space and retry.";
  if (
    err?.name === "GPUOutOfMemoryError" ||
    /out of memory|allocation failed/i.test(String(err))
  )
    return "The GPU ran out of memory. Close other GPU apps or choose a smaller profile.";
  return err?.message || String(err);
};
async function directory() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(
    "forge-browser-renders",
    { create: true },
  );
}
async function clearAbandoned() {
  const dir = await directory();
  for await (const key of dir.keys()) {
    if (!/^[a-f0-9-]{36}$/.test(key)) continue;
    await navigator.locks.request(
      "forge-browser-renders-" + key,
      { ifAvailable: true },
      async (lock) => {
        if (lock) await dir.removeEntry(key).catch(() => {});
      },
    );
  }
}
// Environment check. With a size, also confirm this device can encode it.
async function probe(width, height, rate = 60) {
  if (
    !self.isSecureContext ||
    !self.VideoEncoder ||
    !self.VideoDecoder ||
    !navigator.storage?.getDirectory ||
    !navigator.locks
  )
    throw Error("Open Studio over HTTPS in desktop Chrome or Edge.");
  const adapter = await getAdapter();
  await directory();
  if (width) await probeEncode(width, height, rate);
  return adapter;
}
// Audio is shifted so `start` (source seconds) becomes zero. With a trim window, only
// packets or samples that start inside [start, end) are kept. Each returns how many were
// written and the span they cover, for export verification.
async function copyAudio(track, source, start, signal, end = Infinity) {
  const config = await track.getDecoderConfig();
  const span = { count: 0, first: null, end: null };
  for await (const p of new EncodedPacketSink(track).packets()) {
    signal.throwIfAborted();
    if (end !== Infinity && p.timestamp < start - 0.000002) continue;
    if (p.timestamp >= end) break;
    await source.add(p.clone({ timestamp: p.timestamp - start }), {
      decoderConfig: config,
    });
    span.first ??= p.timestamp - start;
    span.end = p.timestamp + p.duration - start;
    span.count++;
  }
  source.close();
  return span;
}
// Non-AAC audio (Opus, PCM, FLAC, AC-3, …) is decoded and re-encoded as AAC.
async function convertAudio(track, source, start, signal, end = Infinity, trimmed = false) {
  const span = { count: 0, first: null, end: null };
  const sink = new AudioSampleSink(track);
  for await (const sample of trimmed ? sink.samples(start, end) : sink.samples()) {
    try {
      signal.throwIfAborted();
      // A trimmed window drops the sample straddling its start rather than shift it.
      if (trimmed && sample.timestamp < start - 0.000002) continue;
      sample.setTimestamp(sample.timestamp - start);
      if (sample.timestamp + sample.duration <= 0) continue;
      await source.add(sample);
      span.first ??= sample.timestamp;
      span.end = sample.timestamp + sample.duration;
      span.count++;
    } finally {
      sample.close();
    }
  }
  source.close();
  return span;
}
function pickStrengths(values) {
  return Object.fromEntries(
    Object.keys(NO_FILTERS)
      .filter((key) => Number.isFinite(values[key]))
      .map((key) => [key, Math.max(0, Math.min(100, values[key]))]),
  );
}
// Copy one decoded frame's luma (limited range) into `luma`.
async function lumaOf(frame, host, luma, width, height) {
  if (readMode(frame.format) === "rgba") {
    await copyRgba(frame, host, width, height);
    return rgbaLuma(host, luma);
  }
  await copyPlanes(frame, host, width, height);
  luma.set(host.subarray(0, width * height));
  return luma;
}
function frameBuffers(width, height) {
  return {
    host: new Uint8Array(width * height * 4),
    luma: new Uint8Array(width * height),
  };
}
// The crop rectangle of a luma plane, tightly packed.
function cropLuma(luma, width, { x, y, width: w, height: h }) {
  if (w === width && x === 0 && y === 0 && h * w === luma.length) return luma;
  const out = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) out.set(luma.subarray((y + r) * width + x, (y + r) * width + x + w), r * w);
  return out;
}
// Pick filter strengths for this video from frames sampled across the whole window and
// the encode's bits per pixel (see tune.mjs). Only the cropped picture is measured.
const SAMPLES = 8;
async function analyse(video, times, width, height, rate, scale, signal, area) {
  const { host, luma } = frameBuffers(width, height);
  const n = Math.min(SAMPLES, times.length);
  const picks = Array.from(
    { length: n },
    (_, i) => times[Math.floor(((i + 0.5) * (times.length - 1)) / n)],
  );
  const stats = [];
  for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(picks)) {
    if (!sample) continue;
    try {
      signal.throwIfAborted();
      const frame = sample.toVideoFrame();
      try {
        await lumaOf(frame, host, luma, width, height);
      } finally {
        frame.close();
      }
    } finally {
      sample.close();
    }
    stats.push(measure(cropLuma(luma, width, area), area.width, area.height));
  }
  const { averageBitrate } = await video.computePacketStats();
  const bits = Number.isFinite(averageBitrate)
    ? averageBitrate / (width * height * rate)
    : null;
  return tune(stats, scale, bits);
}
// 50/60 FPS captures: mean absolute luma difference between consecutive frames, on a
// 4-pixel lattice, to find frames repeated by a 25/30 FPS game recorded at 50/60.
async function frameDifferences(video, width, height, signal, window = []) {
  const { host, luma } = frameBuffers(width, height);
  let previous = null;
  const diffs = [];
  for await (const sample of new VideoSampleSink(video).samples(...window)) {
    try {
      signal.throwIfAborted();
      const frame = sample.toVideoFrame();
      try {
        await lumaOf(frame, host, luma, width, height);
      } finally {
        frame.close();
      }
    } finally {
      sample.close();
    }
    if (previous) {
      let sum = 0,
        n = 0;
      for (let y = 0; y < height; y += 4)
        for (let x = 0, i = y * width; x < width; x += 4, i += 4) {
          sum += Math.abs(luma[i] - previous[i]);
          n++;
        }
      diffs.push(sum / n);
      previous.set(luma);
    } else previous = luma.slice();
  }
  return diffs;
}
async function firstFrameFormat(video) {
  const sample = await new VideoSampleSink(video).getSample(await video.getFirstTimestamp());
  if (!sample) throw Error("The first video frame could not be decoded.");
  try {
    const frame = sample.toVideoFrame();
    const format = frame.format;
    frame.close();
    return format;
  } finally {
    sample.close();
  }
}
async function render(job, run) {
  const { file, id } = job,
    signal = run.controller.signal;
  if (!(file instanceof File) || file.size > 300 * 1024 * 1024)
    throw Error("Choose a video under 300 MB.");
  const input = openInput(file);
  let device, renderer, output, verification, writable;
  try {
    const clip = await inspect(input, signal, job.trim ?? null);
    const { desc, video, audio, grid, times, trim, trimmed, base } = clip;
    // Decode only the trim window: from its first frame up to just after its last.
    const window = trimmed ? [times[0], times.at(-1) + 0.0001] : [];
    const audioEnd = trimmed ? desc.start + trim.end : Infinity;
    if (desc.decodable) desc.frameFormat = await firstFrameFormat(video);
    const decision = route(desc, { aacEncode: await canEncodeAudio("aac") }, trim);
    if (decision.path !== "local")
      throw Error(`${decision.reasons.join(" ")} Choose cloud rendering.`);
    const { width, height } = desc;
    // 50/60 FPS: rebuild repeated frames, or only filter genuine 60.
    let mode = "interpolate",
      repeats = null;
    if (grid.rate > 40) {
      repeats = cadence(await frameDifferences(video, width, height, signal, window));
      mode = repeats.kind === "repeated" ? "rebuild" : "filter";
    }
    const crop = job.crop ?? null;
    const area = checkCrop(crop, width, height);
    const short = Math.min(area.width, area.height);
    if (job.height && job.height < short)
      throw Error("Choose an output at least as large as the source.");
    const geo = geometry(desc, job.height > short ? job.height : null, { crop });
    const upscaleMethod = job.upscaleMethod ?? "bicubic";
    if (upscaleMethod !== "bicubic" && upscaleMethod !== "ai")
      throw Error("Unknown upscale method.");
    if (upscaleMethod === "ai" && !supportsSuperResolution(geo))
      throw Error("AI detail requires landscape 720p or 1080p input and a 1440p or 4K output.");
    const outRate = mode === "interpolate" ? grid.rate * 2 : grid.rate;
    const adapter = await probe(geo.outW, geo.outH, outRate);
    let bytes = null,
      sha256 = null,
      calibration = null;
    if (mode !== "filter") {
      emit(id, "Model download");
      ({ bytes, sha256, calibration } = await loadModel(geo.canvasH, signal));
    }
    const detail = upscaleMethod === "ai"
      ? await loadSuperResolution(adapter, signal, (completed, total) =>
          emit(id, "AI model download", { completed, total }))
      : null;
    emit(id, "Warm-up");
    renderer = await createRenderer(bytes, geo, adapter, desc.colorSpace, detail, signal);
    device = renderer.device;
    device.lost.then((info) =>
      run.controller.abort(
        Error(
          "GPU connection lost. Retry or choose a smaller resolution. " +
            info.message,
        ),
      ),
    );
    device.addEventListener("uncapturederror", (e) =>
      run.controller.abort(e.error),
    );
    const parityMAE = bytes ? await renderer.validate(calibration) : null;
    signal.throwIfAborted();
    // `filters: "off"` renders without cleanup or finishing, for parity qualification;
    // an object of strengths (0–100) overrides the per-video tuning.
    const tuned =
      job.filters === "off"
        ? { ...NO_FILTERS, measured: null }
        : job.filters && typeof job.filters === "object"
          ? { ...NO_FILTERS, ...pickStrengths(job.filters), measured: null }
          : await analyse(video, times, width, height, grid.rate, geo.scale, signal, area);
    // "cinematic" adds the film-look grade (tune.mjs GRADE) to every exported frame.
    const style = job.style === "cinematic" ? "cinematic" : "standard";
    const filters = detail ? { ...tuned, detail: 0, sharpen: 0, dehalo: 0, antialias: 0 } : tuned;
    renderer.configure(filters, style);
    const dir = await directory();
    const handle = await dir.getFileHandle(id, { create: true });
    writable = await handle.createWritable();
    output = new Output({
      format: new Mp4OutputFormat(),
      target: new StreamTarget(writable),
    });
    const config = encoderConfig(geo.outW, geo.outH, outRate);
    let completed = 0;
    let submitted = 0;
    const source = new VideoSampleSource({
      onEncodedPacket: () => { completed++; },
      codec: "avc",
      fullCodecString: config.codec,
      bitrate: config.bitrate,
      hardwareAcceleration: config.hardwareAcceleration,
      latencyMode: config.latencyMode,
    });
    output.addVideoTrack(source, {
      frameRate: outRate,
      rotation: desc.rotation,
      flip: desc.flip,
    });
    const tracks = await Promise.all(
      audio.map(async (track) => {
        const copy = (await track.getCodec()) === "aac";
        const s = copy
          ? new EncodedAudioPacketSource("aac")
          : new AudioSampleSource({ codec: "aac", bitrate: 192_000 });
        output.addAudioTrack(s);
        return { track, source: s, copy };
      }),
    );
    await output.start();
    const slots = grid.slots;
    const total = mode === "interpolate" ? slots.length * 2 : slots.length;
    // How many grid slots show each source frame (0: dropped, 2+: repeated).
    const uses = new Int32Array(times.length);
    for (const i of slots) uses[i]++;
    const origin = Math.max(0, grid.start - base);
    let cuts = [],
      unmatched = [];
    async function encode(frame) {
      const sample = new VideoSample(frame);
      try {
        await source.add(sample);
      } finally {
        sample.close();
      }
    }
    // Frames leave a small GPU readback ring in order; encode each as it arrives.
    async function writeFrame(slot, out) {
      const t = origin + submitted / outRate;
      const ready = await renderer.frame(
        slot,
        out,
        Math.round(t * 1e6),
        Math.round((t + 1 / outRate) * 1e6) - Math.round(t * 1e6),
      );
      submitted++;
      if (ready) await encode(ready);
    }
    async function videoLoop() {
      let left = 0,
        seen = 0,
        pending = 0,
        previous = -1,
        effort = run.effort,
        queued = null,
        busy = 0,
        lastDone = 0,
        mark = performance.now(),
        index = -1;
      const pace = new Throughput();
      emit(id, "Rendering", { completed, total, eta: null });
      for await (const sample of new VideoSampleSink(video).samples(...window)) {
        const begun = performance.now();
        index++;
        let ingested = false;
        try {
          signal.throwIfAborted();
          if (
            index >= times.length ||
            Math.abs(sample.timestamp - times[index]) > 0.000002
          )
            throw Error("Unexpected decoded presentation timestamp.");
          // Dropped by the grid, or (rebuild) a repeat of the frame before it.
          const skip = uses[index] === 0 || (mode === "rebuild" && repeats.duplicate[index]);
          if (!skip) {
            const frame = sample.toVideoFrame();
            try {
              await renderer.ingest(frame, seen === 0 ? left : 1 - left, seen > 0);
            } finally {
              frame.close();
            }
            ingested = true;
          }
        } finally {
          sample.close();
        }
        if (!ingested) {
          if (mode === "rebuild") pending += uses[index];
          continue;
        }
        const current = seen === 0 ? left : 1 - left;
        if (mode === "interpolate" && seen > 0) {
          // The previous frame's extra grid slots are held; its last slot gets a
          // midpoint. ingest() queued the cut decision, which the midpoint draw reads on
          // the GPU (it falls back to the outgoing frame), so nothing waits on a readback.
          for (let r = 1; r < uses[previous]; r++) {
            await writeFrame(left, left);
            await writeFrame(left, left);
          }
          await renderer.infer(left);
          await writeFrame(left, left);
          await writeFrame(2, left);
        } else if (mode === "rebuild") {
          // A single repeated frame between two unique ones becomes their midpoint;
          // longer runs hold the earlier frame.
          if (seen > 0 && pending === 1) {
            await renderer.infer(left);
            await writeFrame(2, left);
          } else for (let r = 0; r < pending; r++) await writeFrame(left, left);
          await writeFrame(current, current);
          pending = uses[index] - 1;
        } else if (mode === "filter") {
          for (let r = 0; r < uses[index]; r++) await writeFrame(current, current);
        }
        if (seen > 0) left = 1 - left;
        previous = index;
        seen++;
        // Let at most one earlier step of GPU work stay queued instead of draining the
        // queue every step; the encoder queue bounds the rest. Each step's GPU busy time
        // runs from its first submit (or the previous step's completion) to its own.
        const done = device.queue.onSubmittedWorkDone().then(() => {
          const now = performance.now();
          busy = now - Math.max(begun, lastDone);
          lastDone = now;
        });
        await queued;
        queued = done;
        if (effort !== run.effort) {
          pace.reset(run.effort / effort);
          effort = run.effort;
        }
        const sleep = pauseTime(busy, performance.now() - mark, effort);
        if (sleep > 0)
          await new Promise((resolve) => setTimeout(resolve, sleep));
        signal.throwIfAborted();
        mark = performance.now();
        pace.push(mark, completed);
        emit(id, "Rendering", {
          completed,
          total,
          eta: pace.eta(total, completed),
        });
      }
      await queued;
      if (index + 1 !== times.length)
        throw Error("The decoder dropped a source frame.");
      if (mode !== "filter") ({ cuts, unmatched } = await renderer.cuts(seen - 1));
      if (mode === "interpolate")
        for (let r = 0; r < uses[previous]; r++) {
          await writeFrame(left, left);
          await writeFrame(left, left);
        }
      else if (mode === "rebuild")
        for (let r = 0; r < pending; r++) await writeFrame(left, left);
      for (const frame of await renderer.drain()) await encode(frame);
      source.close();
    }
    const [, ...spans] = await Promise.all([
      videoLoop(),
      ...tracks.map(({ track, source: s, copy }) =>
        copy
          ? copyAudio(track, s, base, signal, audioEnd)
          : convertAudio(track, s, base, signal, audioEnd, trimmed),
      ),
    ]);
    emit(id, "Finalizing", { completed, total });
    await output.finalize();
    const result = await handle.getFile();
    verification = openInput(result);
    const check = await verification.getPrimaryVideoTrack(),
      exported = await verification.getAudioTracks();
    if (
      !check ||
      (await check.getCodec()) !== "avc" ||
      (await check.getCodedWidth()) !== geo.outW ||
      (await check.getCodedHeight()) !== geo.outH ||
      (await check.getDisplayWidth()) !== geo.displayW ||
      (await check.getDisplayHeight()) !== geo.displayH ||
      exported.length !== audio.length
    )
      throw Error("Export verification failed for the output tracks.");
    const pts = await timestamps(check, total, signal);
    if (
      completed !== total || pts.length !== total ||
      Math.abs(pts[0] - origin) > 1 / outRate ||
      pts.some((t, i) => Math.abs(t - pts[0] - i / outRate) > 0.00001)
    )
      throw Error("Export frame timing verification failed.");
    for (const [i, track] of exported.entries()) {
      // Re-encoded AAC starts with encoder priming (2048 samples, stored before zero and
      // dropped by players) and ends padded to a whole AAC frame.
      const slack = 1 / outRate;
      const priming = tracks[i].copy ? 0 : 0.05;
      const first = [await track.getFirstTimestamp(), spans[i].first ?? 0];
      const end = [await track.computeDuration(), spans[i].end ?? 0];
      if (
        (await track.getCodec()) !== "aac" ||
        first[0] - first[1] > slack ||
        first[1] - first[0] > slack + priming ||
        end[1] - end[0] > slack ||
        end[0] - end[1] > slack + priming ||
        (tracks[i].copy &&
          (await timestamps(track, spans[i].count, signal)).length !== spans[i].count)
      )
        throw Error(
          `AAC verification failed (track ${i + 1}: start ${first.map((t) => t.toFixed(3)).join(" vs ")}, end ${end.map((t) => t.toFixed(3)).join(" vs ")}).`,
        );
    }
    signal.throwIfAborted();
    return {
      result,
      completed,
      total,
      sha256,
      parityMAE,
      upscaleMethod,
      ...(detail && { superResolutionSha256: renderer.superResolutionSha256 }),
      cuts,
      // per source pair: fraction of blocks with no nearby match (cut-test diagnostics)
      unmatched: unmatched.map((v) => Math.round(v * 1000) / 1000),
      filters,
      style,
      source: {
        container: desc.container,
        codec: desc.codec,
        read: renderer.reads.rgba ? (renderer.reads.planes ? "mixed" : "rgba") : "planes",
        rotation: desc.rotation,
        vfr: grid.vfr,
        rate: grid.rate,
        cadence: repeats?.kind ?? null,
        mode,
        width: geo.outW,
        height: geo.outH,
        processed: { width: geo.procW, height: geo.procH, downscaled: geo.downscaled },
        crop: crop ? area : null,
        trim,
      },
    };
  } finally {
    run.controller.abort();
    if (output && output.state !== "finalized" && output.state !== "canceled")
      await output.cancel().catch(() => {});
    if (writable && !writable.locked) await writable.abort().catch(() => {});
    verification?.dispose();
    input.dispose();
    try {
      await renderer?.close();
    } finally {
      device?.destroy();
    }
  }
}
self.onmessage = async ({ data }) => {
  const { id, command } = data;
  if (!/^[a-f0-9-]{36}$/.test(id)) return;
  if (command === "setEffort" && active?.id === id) active.effort = data.effort;
  if (command === "cancel" && active?.id === id)
    active.controller.abort(new DOMException("Render canceled.", "AbortError"));
  if (command === "probe") {
    try {
      // A 16:9 frame with this short edge stands in until the clip's exact size is known.
      await probe(data.height ? Math.round((data.height * 8) / 9) * 2 : 0, data.height);
      await clearAbandoned();
      emit(id, "Available");
    } catch (e) {
      emit(id, "Unavailable", { error: message(e) });
    }
  }
  if (command === "start" && !active) {
    active = { id, controller: new AbortController(), effort: data.effort };
    try {
      const result = await render(data, active);
      emit(id, "Complete", result);
    } catch (e) {
      await directory()
        .then((dir) => dir.removeEntry(id))
        .catch(() => {});
      emit(id, "Failed", { error: message(e) });
    } finally {
      active = null;
    }
  }
};
