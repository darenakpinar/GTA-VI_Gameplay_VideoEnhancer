// Report what this machine's Chrome can do with each clip: container, codec, whether
// WebCodecs decodes it, which raw frame format VideoFrame.copyTo exposes, colour space,
// rotation, and which audio codecs it can decode and AAC-encode. Used to decide what
// renders locally and what falls back to the cloud.
// Usage: node scripts/browser-gpu/capabilities.mjs clip [clip …]
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";

const clips = process.argv.slice(2);
if (!clips.length) throw Error("Expected one or more clips.");
const root = path.resolve("public/browser-gpu");
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost").pathname;
    if (url === "/") return res.end("<title>FORGE capabilities</title>");
    const file = path.resolve(root, "." + url.replace(/^\/browser-gpu/, ""));
    if (!file.startsWith(root + path.sep)) throw Error("Invalid path");
    res.writeHead(200, {
      "Content-Length": (await stat(file)).size,
      "Content-Type": file.endsWith(".mjs") ? "text/javascript" : "application/octet-stream",
    });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.setContent('<input type="file" multiple>');
  await page.locator("input").setInputFiles(clips);
  const rows = await page.evaluate(async () => {
    const mb = await import("/browser-gpu/vendor/mediabunny.min.mjs");
    const out = [];
    for (const file of document.querySelector("input").files) {
      const row = { file: file.name };
      try {
        const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(file) });
        row.container = (await input.getFormat()).name;
        const [video] = await input.getVideoTracks();
        row.codec = await video.getCodec();
        row.codecString = await video.getCodecParameterString();
        row.coded = `${await video.getCodedWidth()}x${await video.getCodedHeight()}`;
        row.display = `${await video.getDisplayWidth()}x${await video.getDisplayHeight()}`;
        row.rotation = await video.getRotation();
        row.hdr = await video.hasHighDynamicRange();
        row.colorSpace = await video.getColorSpace();
        row.canDecode = await video.canDecode();
        if (row.canDecode) {
          const sink = new mb.VideoSampleSink(video);
          const sample = await sink.getSample(await video.getFirstTimestamp());
          const frame = sample.toVideoFrame();
          row.frameFormat = frame.format;
          row.frameColorSpace = frame.colorSpace?.toJSON?.() ?? null;
          try {
            row.copyBytes = frame.format ? frame.allocationSize() : null;
          } catch (e) {
            row.copyBytes = String(e);
          }
          frame.close();
          sample.close();
        }
        row.audio = [];
        for (const track of await input.getAudioTracks())
          row.audio.push({ codec: await track.getCodec(), canDecode: await track.canDecode() });
        input.dispose();
      } catch (e) {
        row.error = String(e);
      }
      out.push(row);
    }
    const aac = await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 });
    out.push({ aacEncode: aac.supported, opusEncode: (await AudioEncoder.isConfigSupported({ codec: "opus", sampleRate: 48000, numberOfChannels: 2 })).supported, userAgent: navigator.userAgent });
    return out;
  });
  for (const row of rows) console.log(JSON.stringify(row));
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
