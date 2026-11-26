import {
  Input,
  MP4,
  BlobSource,
  EncodedPacketSink,
} from "./vendor/mediabunny.min.mjs";
import {
  parseAvcSps,
  deserializeAvcDecoderConfigurationRecord,
} from "./vendor/avc.mjs";
import { captureRate } from "./timing.mjs";

export function openMp4(file) {
  return new Input({ formats: [MP4], source: new BlobSource(file) });
}
export async function timestamps(track, limit, signal) {
  const points = [];
  for await (const p of new EncodedPacketSink(track).packets(
    undefined,
    undefined,
    { metadataOnly: true },
  )) {
    signal.throwIfAborted();
    if (points.length >= limit)
      throw Error("Too many frames for a 30-second clip.");
    points.push(p.timestamp);
  }
  return points.sort((a, b) => a - b);
}
export async function inspect(input, signal) {
  const videos = await input.getVideoTracks();
  if (videos.length !== 1)
    throw Error("Choose an MP4 containing one gameplay video track.");
  const [video] = videos;
  if ((await video.getCodec()) !== "avc")
    throw Error(
      "Local rendering requires H.264. Convert HEVC or other codecs to H.264 first.",
    );
  if (await video.hasHighDynamicRange())
    throw Error("HDR input requires an SDR conversion first.");
  const config = await video.getDecoderConfig();
  const sps = deserializeAvcDecoderConfigurationRecord(
    new Uint8Array(config?.description ?? []),
  )?.sequenceParameterSets;
  const headers = sps?.map(parseAvcSps);
  if (headers?.some(header=>[16,18].includes(header?.transferCharacteristics))) throw Error("HDR input requires an SDR conversion first.");
  if (!headers?.length || !headers.every((header) => header?.frameMbsOnlyFlag === 1))
    throw Error("Use progressive H.264 with a readable sequence header.");
  const width = await video.getDisplayWidth(),
    height = await video.getDisplayHeight();
  const aspect = await video.getPixelAspectRatio();
  if (
    aspect.num !== aspect.den ||
    (await video.getRotation()) ||
    (await video.getFlip()) ||
    !((width === 1280 && height === 720) || (width === 1920 && height === 1080))
  )
    throw Error("Use a square-pixel landscape 720p or 1080p capture.");
  if (!(await video.canDecode()))
    throw Error("This browser cannot decode this H.264 profile.");
  const audio = await input.getAudioTracks();
  for (const track of audio)
    if ((await track.getCodec()) !== "aac")
      throw Error("Use AAC audio tracks or a silent clip.");
  // Negative AAC timestamps carry encoder priming into the MP4 edit list.
  const start = Math.max(0, await input.getFirstTimestamp());
  if ((await input.computeDuration()) - start > 30.00001)
    throw Error("Trim the clip to 30 seconds for local rendering.");
  const times = await timestamps(video, 1802, signal);
  const rate = captureRate(times, 1 / (await video.getTimeResolution()));
  if (times.length / rate > 30.00001)
    throw Error("Trim the clip to 30 seconds for local rendering.");
  return { video, width, height, audio, times, rate, start };
}

export function encoderConfig(height, rate = 60) {
  return {
    codec:
      height <= 1080
        ? "avc1.64002a"
        : height === 1440
          ? "avc1.640033"
          : "avc1.640034",
    width: (height * 16) / 9,
    height,
    framerate: rate,
    bitrate: Math.min(100_000_000, height * height * 52),
    latencyMode: "quality",
    hardwareAcceleration: "prefer-hardware",
  };
}
export async function probeEncode(height) {
  const config = encoderConfig(height);
  if (!(await VideoEncoder.isConfigSupported(config)).supported)
    throw Error(
      `This device cannot encode ${height}p H.264 at 60 FPS. Try a smaller output.`,
    );
  let produced = false,
    fault;
  const enc = new VideoEncoder({
    output: () => {
      produced = true;
    },
    error: (e) => {
      fault = e;
    },
  });
  try {
    enc.configure(config);
    const canvas = new OffscreenCanvas(config.width, height);
    canvas.getContext("2d").fillRect(0, 0, 1, 1);
    const frame = new VideoFrame(canvas, { timestamp: 0, duration: 16667 });
    try {
      enc.encode(frame, { keyFrame: true });
    } finally {
      frame.close();
    }
    await enc.flush();
    if (!produced || fault)
      throw fault ?? Error("No H.264 probe frame was encoded.");
  } finally {
    if (enc.state !== "closed") enc.close();
  }
}
