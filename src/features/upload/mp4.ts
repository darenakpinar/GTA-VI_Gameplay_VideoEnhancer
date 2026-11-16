/**
 * Minimal ISO-BMFF (MP4) reader.
 *
 * Browsers expose duration and frame size through <video>, but not the codec
 * or frame rate. Both live in the `moov` box, so we read just that box and
 * walk moov > trak > mdia > minf > stbl for the first video track.
 */

export interface Mp4Info {
  /** Sample-entry fourcc of the first video track, e.g. "avc1". */
  codec: string | null;
  frameRate: number | null;
}

interface Box {
  type: string;
  /** Offset of the box payload within the parent view. */
  start: number;
  end: number;
}

const MAX_MOOV_BYTES = 24 * 1024 * 1024;

function fourcc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function* boxes(view: DataView, start: number, end: number): Generator<Box> {
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = fourcc(view, offset + 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) return;
      size = Number(view.getBigUint64(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) return;
    yield { type, start: offset + header, end: offset + size };
    offset += size;
  }
}

function child(view: DataView, parent: Box, type: string): Box | null {
  for (const box of boxes(view, parent.start, parent.end)) if (box.type === type) return box;
  return null;
}

/** Parse the payload of a `moov` box. Exported for tests. */
export function parseMoov(buffer: ArrayBuffer): Mp4Info {
  const view = new DataView(buffer);
  const moov: Box = { type: "moov", start: 0, end: view.byteLength };

  for (const trak of boxes(view, moov.start, moov.end)) {
    if (trak.type !== "trak") continue;
    const mdia = child(view, trak, "mdia");
    if (!mdia) continue;

    const hdlr = child(view, mdia, "hdlr");
    // version/flags (4) + pre_defined (4) + handler_type (4)
    if (!hdlr || hdlr.start + 12 > hdlr.end || fourcc(view, hdlr.start + 8) !== "vide") continue;

    let timescale = 0;
    const mdhd = child(view, mdia, "mdhd");
    if (mdhd) {
      const version = view.getUint8(mdhd.start);
      const offset = mdhd.start + 4 + (version === 1 ? 16 : 8);
      if (offset + 4 <= mdhd.end) timescale = view.getUint32(offset);
    }

    const minf = child(view, mdia, "minf");
    const stbl = minf && child(view, minf, "stbl");
    if (!stbl) return { codec: null, frameRate: null };

    let codec: string | null = null;
    const stsd = child(view, stbl, "stsd");
    // version/flags (4) + entry_count (4) + first entry: size (4) + format (4)
    if (stsd && stsd.start + 16 <= stsd.end && view.getUint32(stsd.start + 4) > 0) {
      codec = fourcc(view, stsd.start + 12).trim() || null;
    }

    let frameRate: number | null = null;
    const stts = child(view, stbl, "stts");
    if (stts && timescale > 0 && stts.start + 8 <= stts.end) {
      const entries = view.getUint32(stts.start + 4);
      let samples = 0;
      let ticks = 0;
      for (let i = 0; i < entries; i++) {
        const offset = stts.start + 8 + i * 8;
        if (offset + 8 > stts.end) break;
        const count = view.getUint32(offset);
        samples += count;
        ticks += count * view.getUint32(offset + 4);
      }
      if (samples > 0 && ticks > 0) frameRate = (samples * timescale) / ticks;
    }

    return { codec, frameRate };
  }
  return { codec: null, frameRate: null };
}

/**
 * Read codec and frame rate from an MP4 file without loading the media data.
 * Resolves to nulls (never throws) when the container cannot be understood.
 */
export async function readMp4Info(file: Blob): Promise<Mp4Info> {
  const unknown: Mp4Info = { codec: null, frameRate: null };
  try {
    let offset = 0;
    while (offset + 8 <= file.size) {
      const header = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
      if (header.byteLength < 8) return unknown;
      let size = header.getUint32(0);
      const type = fourcc(header, 4);
      let headerSize = 8;
      if (size === 1) {
        if (header.byteLength < 16) return unknown;
        size = Number(header.getBigUint64(8));
        headerSize = 16;
      } else if (size === 0) {
        size = file.size - offset;
      }
      if (size < headerSize) return unknown;

      if (type === "moov") {
        if (size > MAX_MOOV_BYTES) return unknown;
        return parseMoov(await file.slice(offset + headerSize, offset + size).arrayBuffer());
      }
      offset += size;
    }
  } catch {
    // Fall through: metadata is a nice-to-have, not a requirement.
  }
  return unknown;
}
