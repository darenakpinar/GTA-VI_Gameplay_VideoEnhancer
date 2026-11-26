import {
  Output,
  Mp4OutputFormat,
  StreamTarget,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  EncodedPacketSink,
  EncodedAudioPacketSource,
} from "./vendor/mediabunny.min.mjs";
import { getAdapter, loadModel, createRenderer, copyPlanes } from "./gpu.mjs";
import { measure, tune, NO_FILTERS } from "./tune.mjs";
import {
  openMp4,
  inspect,
  probeEncode,
  encoderConfig,
  timestamps,
} from "./media.mjs";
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
async function probe(height) {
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
  await probeEncode(height);
  return adapter;
}
async function copyAudio(track, source, start, signal) {
  const config = await track.getDecoderConfig();
  let packets = 0;
  for await (const p of new EncodedPacketSink(track).packets()) {
    signal.throwIfAborted();
    await source.add(p.clone({ timestamp: p.timestamp - start }), {
      decoderConfig: config,
    });
    packets++;
  }
  source.close();
  return packets;
}
function pickStrengths(values) {
  return Object.fromEntries(
    Object.keys(NO_FILTERS)
      .filter((key) => Number.isFinite(values[key]))
      .map((key) => [key, Math.max(0, Math.min(100, values[key]))]),
  );
}
// Pick filter strengths for this video from frames sampled across the whole clip and
// the encode's bits per pixel (see tune.mjs).
const SAMPLES = 8;
async function analyse(video, times, width, height, rate, target, signal) {
  const host = new Uint8Array(width * height * 1.5);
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
        await copyPlanes(frame, host, width, height);
      } finally {
        frame.close();
      }
    } finally {
      sample.close();
    }
    stats.push(measure(host.subarray(0, width * height), width, height));
  }
  const { averageBitrate } = await video.computePacketStats();
  const bits = Number.isFinite(averageBitrate)
    ? averageBitrate / (width * height * rate)
    : null;
  return tune(stats, target / height, bits);
}
async function render(job, run) {
  const { file, id } = job,
    signal = run.controller.signal;
  if (!(file instanceof File) || file.size > 300 * 1024 * 1024)
    throw Error("Choose an MP4 under 300 MB.");
  const input = openMp4(file);
  let device, renderer, output, verification, writable;
  try {
    const { video, width, height, audio, times, rate, start } = await inspect(
      input,
      signal,
    );
    const target = job.height || height;
    if (![height, 1440, 2160].includes(target))
      throw Error("Unsupported output resolution.");
    // Render on the adapter this probe qualified, not one ONNX Runtime picks itself.
    const adapter = await probe(target);
    emit(id, "Model download");
    const { bytes, sha256, calibration } = await loadModel(height, signal);
    emit(id, "Warm-up");
    renderer = await createRenderer(
      bytes,
      width,
      height,
      target,
      adapter,
      await video.getColorSpace(),
    );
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
    const parityMAE = await renderer.validate(calibration);
    signal.throwIfAborted();
    // `filters: "off"` renders without cleanup or finishing, for parity qualification;
    // an object of strengths (0–100) overrides the per-video tuning.
    const filters =
      job.filters === "off"
        ? { ...NO_FILTERS, measured: null }
        : job.filters && typeof job.filters === "object"
          ? { ...NO_FILTERS, ...pickStrengths(job.filters), measured: null }
          : await analyse(video, times, width, height, rate, target, signal);
    renderer.configure(filters);
    const dir = await directory();
    const handle = await dir.getFileHandle(id, { create: true });
    writable = await handle.createWritable();
    output = new Output({
      format: new Mp4OutputFormat(),
      target: new StreamTarget(writable),
    });
    const config = encoderConfig(target, rate * 2);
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
    output.addVideoTrack(source, { frameRate: rate * 2 });
    const sources = audio.map(() => {
      const s = new EncodedAudioPacketSource("aac");
      output.addAudioTrack(s);
      return s;
    });
    await output.start();
    const total = times.length * 2;
    let cuts = [];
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
      const t = times[0] - start + submitted / (2 * rate);
      const ready = await renderer.frame(
        slot,
        out,
        Math.round(t * 1e6),
        Math.round((t + 1 / (2 * rate)) * 1e6) - Math.round(t * 1e6),
      );
      submitted++;
      if (ready) await encode(ready);
    }
    async function videoLoop() {
      let left = 0,
        seen = 0,
        effort = run.effort,
        pending = null,
        busy = 0,
        lastDone = 0,
        mark = performance.now();
      const pace = new Throughput();
      emit(id, "Rendering", { completed, total, eta: null });
      for await (const sample of new VideoSampleSink(video).samples()) {
        const begun = performance.now();
        try {
          signal.throwIfAborted();
          if (
            Math.abs(sample.timestamp - times[seen]) > 0.000002 ||
            seen >= times.length
          )
            throw Error("Unexpected decoded presentation timestamp.");
          const frame = sample.toVideoFrame();
          try {
            await renderer.ingest(frame, seen === 0 ? left : 1 - left, seen > 0);
          } finally {
            frame.close();
          }
        } finally {
          sample.close();
        }
        if (seen++ === 0) continue;
        // ingest() queued the cut decision; it stays on the GPU, where the midpoint draw
        // falls back to the outgoing frame, so nothing here waits on a readback.
        await renderer.infer(left);
        await writeFrame(left, left);
        await writeFrame(2, left);
        left = 1 - left;
        // Let at most one earlier pair of GPU work stay queued instead of draining
        // the queue every pair; the encoder queue bounds the rest. Each pair's GPU busy
        // time runs from its first submit (or the previous pair's completion) to its own.
        const done = device.queue.onSubmittedWorkDone().then(() => {
          const now = performance.now();
          busy = now - Math.max(begun, lastDone);
          lastDone = now;
        });
        await pending;
        pending = done;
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
      await pending;
      if (seen !== times.length)
        throw Error("The decoder dropped a source frame.");
      ({ cuts } = await renderer.cuts(times.length - 1));
      await writeFrame(left, left);
      await writeFrame(left, left);
      for (const frame of await renderer.drain()) await encode(frame);
      source.close();
    }
    const [, ...counts] = await Promise.all([
      videoLoop(),
      ...audio.map((t, i) => copyAudio(t, sources[i], start, signal)),
    ]);
    emit(id, "Finalizing", { completed, total });
    await output.finalize();
    const result = await handle.getFile();
    verification = openMp4(result);
    const check = await verification.getPrimaryVideoTrack(),
      tracks = await verification.getAudioTracks();
    if (
      !check ||
      (await check.getCodec()) !== "avc" ||
      (await check.getDisplayHeight()) !== target ||
      (await check.getDisplayWidth()) !== config.width ||
      tracks.length !== audio.length
    )
      throw Error("Export verification failed for the output tracks.");
    const pts = await timestamps(check, total, signal);
    const offset = times[0] - start;
    if (
      completed !== total || pts.length !== total ||
      Math.abs(pts[0] - offset) > 1 / (rate * 2) ||
      pts.some((t, i) => Math.abs(t - pts[0] - i / (rate * 2)) > 0.00001)
    )
      throw Error("Export frame timing verification failed.");
    for (const [i, track] of tracks.entries()) {
      if (
        (await track.getCodec()) !== "aac" ||
        Math.abs(
          (await track.getFirstTimestamp()) -
            ((await audio[i].getFirstTimestamp()) - start),
        ) >
          1 / (rate * 2) ||
        Math.abs(
          (await track.computeDuration()) -
            ((await audio[i].computeDuration()) - start),
        ) >
          1 / (rate * 2) ||
        (await timestamps(track, counts[i], signal)).length !== counts[i]
      )
        throw Error("AAC verification failed.");
    }
    signal.throwIfAborted();
    return { result, completed, total, sha256, parityMAE, cuts, filters };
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
      await probe(data.height);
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
