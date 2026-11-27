import {
  Input,
  MP4,
  QTFF,
  MATROSKA,
  WEBM,
  MPEG_TS,
  BlobSource,
  EncodedPacketSink,
} from "./vendor/mediabunny.min.mjs";
import {
  parseAvcSps,
  deserializeAvcDecoderConfigurationRecord,
} from "./vendor/avc.mjs";
import { avcLevel, conform, describe, MAX_SECONDS } from "./source.mjs";

// MP4, MOV, MKV, WebM and MPEG-TS captures.
export const INPUT_FORMATS = [MP4, QTFF, MATROSKA, WEBM, MPEG_TS];
export function openInput(file) {
  return new Input({ formats: INPUT_FORMATS, source: new BlobSource(file) });
}
// Kept for callers that only open exports (always MP4).
export const openMp4 = openInput;
export async function timestamps(track, limit, signal) {
  const points = [];
  for await (const p of new EncodedPacketSink(track).packets(
    undefined,
    undefined,
    { metadataOnly: true },
  )) {
    signal.throwIfAborted();
    if (points.length >= limit)
      throw Error(`Too many frames for a ${MAX_SECONDS}-second clip.`);
    points.push(p.timestamp);
  }
  return points.sort((a, b) => a - b);
}
// H.264 sequence headers flag interlacing and can carry an HDR transfer (PQ 16, HLG 18)
// that the container does not repeat. Other capture codecs are progressive in practice,
// and their HDR signalling is read from the container; the cloud handles anything else.
async function avcFlags(video) {
  if ((await video.getCodec()) !== "avc") return { interlaced: false, hdr: false };
  const config = await video.getDecoderConfig();
  const sps = deserializeAvcDecoderConfigurationRecord(
    new Uint8Array(config?.description ?? []),
  )?.sequenceParameterSets;
  const headers = sps?.map(parseAvcSps) ?? [];
  return {
    interlaced: headers.some((header) => header?.frameMbsOnlyFlag !== 1),
    hdr: headers.some((header) => [16, 18].includes(header?.transferCharacteristics)),
  };
}
// Describe the clip and lay its frames on a constant-rate grid. Throws only for clips no
// path can render; whether this browser can is decided by route() in source.mjs.
export async function inspect(input, signal) {
  const desc = await describe(input);
  const flags = await avcFlags((await input.getVideoTracks())[0]);
  desc.interlaced = flags.interlaced;
  desc.hdr ||= flags.hdr;
  if (desc.duration > MAX_SECONDS + 0.00001)
    throw Error(`Trim the clip to ${MAX_SECONDS} seconds.`);
  const [video] = await input.getVideoTracks();
  const audio = await input.getAudioTracks();
  const times = await timestamps(video, 60 * MAX_SECONDS + 2, signal);
  const grid = conform(times, 1 / (await video.getTimeResolution()));
  if (grid.slots.length / grid.rate > MAX_SECONDS + 0.00001)
    throw Error(`Trim the clip to ${MAX_SECONDS} seconds.`);
  return {
    desc,
    video,
    width: desc.width,
    height: desc.height,
    audio,
    times,
    grid,
    rate: grid.rate,
    start: desc.start,
  };
}

// H.264 export settings. 16:9 sizes keep their earlier level and bitrate.
export function encoderConfig(width, height, rate = 60) {
  return {
    codec: `avc1.6400${avcLevel(width, height, rate).toString(16)}`,
    width,
    height,
    framerate: rate,
    bitrate: Math.min(100_000_000, Math.round(width * height * 29.25)),
    latencyMode: "quality",
    hardwareAcceleration: "prefer-hardware",
  };
}
export async function probeEncode(width, height, rate = 60) {
  const config = encoderConfig(width, height, rate);
  if (!(await VideoEncoder.isConfigSupported(config)).supported)
    throw Error(
      `This device cannot encode ${width}×${height} H.264 at ${Math.round(rate)} FPS. Try a smaller output.`,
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
    const canvas = new OffscreenCanvas(width, height);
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
