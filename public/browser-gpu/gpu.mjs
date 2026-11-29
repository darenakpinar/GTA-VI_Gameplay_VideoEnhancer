import { createSuperResolution } from "./super-resolution.mjs";
import * as ort from "./vendor/ort.webgpu.min.mjs";
import { filterParams, GRADE, NO_FILTERS } from "./tune.mjs";
import { RAW_FORMATS } from "./source.mjs";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;

export async function getAdapter() {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: "high-performance",
  });
  if (!adapter || adapter.info?.isFallbackAdapter)
    throw Error(
      "A hardware WebGPU adapter is required. Enable graphics acceleration in desktop Chrome or Edge.",
    );
  return adapter;
}

const CACHE = "forge-rife-fp32-v1";

// Drop packages a newer manifest no longer lists, so old 22 MB models do not pile up.
async function pruneModels(cache, manifest) {
  const current = new Set(
    Object.values(manifest).map(({ sha256 }) => `${sha256}.onnx.gz`),
  );
  for (const name of await caches.keys())
    if (name.startsWith("forge-rife-") && name !== CACHE)
      await caches.delete(name);
  for (const request of await cache.keys())
    if (!current.has(new URL(request.url).pathname.split("/").pop()))
      await cache.delete(request);
}

export async function loadModel(height, signal) {
  const manifest = await (
    await fetch("./models/manifest.json", { signal, cache: "no-cache" })
  ).json();
  const { sha256, calibration } = manifest[height];
  if (!/^[a-f0-9]{64}$/.test(sha256))
    throw Error("Invalid model package digest.");
  const url = new URL(`./models/${sha256}.onnx.gz`, import.meta.url).href;
  const cache = await caches.open(CACHE).catch(() => null);
  if (cache) await pruneModels(cache, manifest).catch(() => {});
  const cached = await cache?.match(url);
  const response = cached ?? (await fetch(url, { signal }));
  if (!response.ok) throw Error("Model download failed. Retry the download.");
  const packed = cached || !cache ? null : response.clone();
  const bytes = await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !== sha256
  ) {
    await cache?.delete(url);
    throw Error("Model checksum mismatch. Refresh Studio and retry.");
  }
  signal.throwIfAborted();
  if (packed) await cache.put(url, packed).catch(() => {});
  return { bytes, sha256, calibration };
}

// ORT 1.31.1 tags fromGpuBuffer tensors with device 0, so a caller-supplied GPUDevice
// (device 1) cannot bind them. Ask ORT for the same adapter instead, then confirm it.
const SAME_ADAPTER = ["vendor", "architecture", "device", "description"];
function sameAdapter(adapter, device) {
  const want = adapter.info ?? {},
    got = device.adapterInfo ?? {};
  return SAME_ADAPTER.every((key) => (want[key] ?? "") === (got[key] ?? ""));
}

// Cut test on 64×36 luma block means. A cell is unmatched when its 3×3 patch has no
// match within ±6 cells (±120 px at 720p, ±180 px at 1080p). A cut leaves many cells
// unmatched; a pan leaves only newly revealed content. The threshold rises with the
// recent level so sustained fast motion is not read as a cut. Calibrated on same-scene
// camera cuts (0.11–0.15 unmatched) against 48 and 96 px/frame pans (≤0.05).
// A cut is also a jump: the fraction must rise by more than `jump` over, and to more than
// `ratio` times, the higher of the previous two pairs (one repeated capture frame reads as
// 0 and must not fake a jump). Cuts come from near zero; motion crossing the search radius
// rises steeply too (0.26 → 0.36 per pair on a synthetic accelerating turn) but not 2×. A fast third-person camera turn ramps up instead (to 0.22, but by at most 0.06
// per pair) and, without this, latched as a run of cuts that held every other output
// frame for the whole turn, because the baseline never follows a pair marked as a cut.
const TW = 64,
  TH = 36,
  RADIUS = 6,
  MAX_PAIRS = 1802;
export const CUT = { cell: 0.04, base: 0.1, gain: 0.5, smoothing: 0.2, jump: 0.08, ratio: 2 };

// Colour handling mirrors the NVIDIA worker (interpolation/render.cpp): read the decoded
// YUV planes, convert with the source matrix and range, average chroma 2×2 on the way
// back, and resize each plane. Browser colour management (texture_external, canvas
// VideoFrames) re-encoded BT.709 as sRGB on macOS and brightened mid-tones.
function colour(space) {
  const sd = space?.matrix === "smpte170m" || space?.matrix === "bt470bg";
  return {
    kr: sd ? 0.299 : 0.2126,
    kb: sd ? 0.114 : 0.0722,
    full: space?.fullRange === true,
    // Keep the source's description; untagged HD capture is BT.709 limited range.
    tags: {
      primaries: space?.primaries ?? "bt709",
      transfer: space?.transfer ?? "bt709",
      matrix: space?.matrix ?? "bt709",
      fullRange: space?.fullRange === true,
    },
  };
}

// Copy a decoded frame's planes as they are (no browser colour conversion) into `host`,
// tightly packed as luma then chroma. Returns true for NV12 (interleaved chroma).
export async function copyPlanes(frame, host, width, height) {
  const nv12 = frame.format === "NV12";
  if (!nv12 && frame.format !== "I420")
    throw Error(`Unsupported decoded frame format ${frame.format}.`);
  if (frame.visibleRect.width !== width || frame.visibleRect.height !== height)
    throw Error("Decoded frame size changed during the clip.");
  const count = width * height;
  await frame.copyTo(host, {
    layout: nv12
      ? [
          { offset: 0, stride: width },
          { offset: count, stride: width },
        ]
      : [
          { offset: 0, stride: width },
          { offset: count, stride: width / 2 },
          { offset: count + count / 4, stride: width / 2 },
        ],
  });
  return nv12;
}

// Frames the browser only exposes through conversion (10-bit, or decoded on the GPU without
// a CPU-readable layout): copy as 8-bit RGBA. On Chrome/macOS an SDR BT.709 frame comes
// back as its BT.709 R'G'B' values (46.9 dB against FFmpeg, −0.8 code values bias).
export async function copyRgba(frame, host, width, height) {
  if (frame.visibleRect.width !== width || frame.visibleRect.height !== height)
    throw Error("Decoded frame size changed during the clip.");
  await frame.copyTo(host, { format: "RGBA", colorSpace: "srgb" });
}

// BT.709 limited-range luma of an RGBA copy, for per-video tuning.
export function rgbaLuma(rgba, out) {
  for (let i = 0, j = 0; j < out.length; i += 4, j++)
    out[j] = Math.round(16 + (219 / 255) * (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]));
  return out;
}

// Uniform layout shared by the filter shaders; see filterParams() in tune.mjs.
const FILTER_KEYS = ["alpha", "beta", "tc", "spatial", "chroma", "blend", "motion",
  "sharpen", "detail", "margin", "antialias", "grade"];
const FILTERS = `struct Filters { ${FILTER_KEYS.map((k) => `${k}:f32`).join(", ")} }`;
const f32 = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));
// Cinematic grade (tune.mjs GRADE): luma S-curve and chroma split toning, blended by f.grade.
const GRADE_WGSL = `
    fn gradeY(t:f32)->f32 {
      let x=clamp(t,0.0,1.0); let p=${f32(GRADE.pivot)}; let c=${f32(GRADE.contrast)};
      var s=0.0;
      if(x<p){s=p*pow(x/p,c);} else {s=1.0-(1.0-p)*pow((1.0-x)/(1.0-p),c);}
      return t+f.grade*(${f32(GRADE.lift)}+${f32(1 - GRADE.lift - GRADE.rolloff)}*s-t);
    }
    fn gradeUV(uv:vec2f,t:f32)->vec2f {
      let d=uv-128.0;
      let boost=1.0+f.grade*${f32(GRADE.saturation)}*(1.0-smoothstep(${f32(GRADE.saturated[0])},${f32(GRADE.saturated[1])},length(d)));
      let shadow=1.0-smoothstep(${f32(GRADE.shadows[0])},${f32(GRADE.shadows[1])},t);
      let highlight=smoothstep(${f32(GRADE.highlights[0])},${f32(GRADE.highlights[1])},t);
      return 128.0+d*boost+f.grade*(vec2f(${f32(GRADE.teal[0])},${f32(GRADE.teal[1])})*shadow+vec2f(${f32(GRADE.warm[0])},${f32(GRADE.warm[1])})*highlight);
    }`;

// geo: geometry() from source.mjs (coded source size, model canvas, transpose, output
// size). bytes: the model, or null for filter-only rendering (no interpolation).
// Each frame is read as raw NV12/I420 planes when the decoder exposes them, otherwise as
// RGBA; the same clip can mix both (Chrome decodes seeks and playback differently).
function gpuSession(bytes, superResolution = false, profile) {
  // Keep the calibrated NCHW graph for RIFE. The separate SR graph has its own
  // calibration and can use graph optimization with NHWC.
  return ort.InferenceSession.create(bytes, {
    executionProviders: [
      {
        name: "webgpu",
        preferredLayout: superResolution ? "NHWC" : "NCHW",
        enableMatmulFp32Accumulation: true,
      },
    ],
    graphOptimizationLevel: superResolution ? "all" : "disabled",
    preferredOutputLocation: "gpu-buffer",
    ...(profile && { freeDimensionOverrides: { tile: profile.tile, batch: profile.batch } }),
    extra: {
      session: { disable_cpu_ep_fallback: "1" },
      // Same preference the probe used (getAdapter), read by the native WebGPU EP.
      "ep.webgpuexecutionprovider.powerPreference": "high-performance",
    },
  });
}

export async function createRenderer(bytes, geo, adapter, space, detail, signal) {
  const session = bytes && await gpuSession(bytes);
  let srModel = detail;
  let srSession;
  const openSuperResolution = () => gpuSession(srModel.bytes, true, srModel.fp16 && srModel.manifest);
  async function openFallback(error) {
    signal.throwIfAborted();
    if (!srModel.fallback) throw error;
    console.warn("FP16 AI detail warm-up failed. Retrying in FP32.", error);
    await srSession?.release();
    srSession = null;
    srModel = await srModel.fallback();
    srSession = await openSuperResolution();
  }
  if (srModel) {
    try {
      try {
        srSession = await openSuperResolution();
      } catch (error) {
        await openFallback(error);
      }
    } catch (error) {
      await session?.release();
      throw error;
    }
  }
  const device = session || srSession
    ? await ort.env.webgpu.device
    : await adapter.requestDevice({
        requiredLimits: {
          maxBufferSize: adapter.limits.maxBufferSize,
          maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        },
      });
  if ((session || srSession) && !sameAdapter(adapter, device)) {
    await session?.release();
    await srSession?.release();
    throw Error(
      "The GPU runtime selected a different graphics adapter than the device check. Choose cloud rendering.",
    );
  }
  // RGBA copies are converted back to planes with the source's own matrix and range.
  const { kr, kb, full, tags } = colour(space);
  const lo = full ? 0 : 16,
    yr = full ? 255 : 219,
    cr = full ? 255 : 224;
  // Planes and model tensors use the canvas; the picture sits in its top-left corner
  // (transposed when portrait) with edges repeated into the padding (see unpack below).
  const { srcW, srcH, transpose, workW, workH, outW, outH } = geo;
  const width = geo.canvasW,
    height = geo.canvasH;
  const count = width * height;
  const cw = width / 2,
    ch = height / 2,
    chroma = cw * ch;
  const targetWidth = outW,
    targetHeight = outH;
  // Export rows are padded to whole 32-bit words; 16:9 sizes need no padding.
  const lumaStride = Math.ceil(outW / 4) * 4,
    chromaStride = Math.ceil(outW / 8) * 4;
  const th2 = outH / 2;
  const frameBytes = count + 2 * chroma;
  const outBytes = lumaStride * outH + chromaStride * outH;
  const layout = [
    { offset: 0, stride: lumaStride },
    { offset: lumaStride * outH, stride: chromaStride },
    { offset: lumaStride * outH + chromaStride * th2, stride: chromaStride },
  ];
  const srcCount = srcW * srcH,
    srcChroma = srcCount / 4;
  const uploadBytes = srcCount * 4;
  const cells = TW * TH;
  const margin = RADIUS,
    interior = (TW - 2 * margin) * (TH - 4);
  const storage =
    GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const buffer = (size) => device.createBuffer({ size, usage: storage });
  // RGB tensors: source slots 0/1 and the midpoint (2).
  const buffers = session ? Array.from({ length: 3 }, () => buffer(count * 12)) : [];
  const tensors = buffers.map((b) =>
    ort.Tensor.fromGpuBuffer(b, {
      dataType: "float32",
      dims: [1, 3, height, width],
    }),
  );
  // YUV planes as floats on the 0–255 code scale: source slots 0/1 and the midpoint (2).
  const planes = Array.from({ length: 3 }, () => buffer(frameBytes * 4));
  // Unfiltered planes of the newest frame and a scratch copy for the two deblocking passes.
  const raw = buffer(frameBytes * 4);
  const scratch = buffer(frameBytes * 4);
  // Resized luma before the finishing filters.
  const luma = buffer(lumaStride * targetHeight * 4);
  const params = device.createBuffer({
    size: 48,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  // Sharpening works at the source's pixel scale, measured in export pixels.
  const spacing = Math.max(1, Math.round(geo.scale));
  const upload = buffer(uploadBytes);
  const packed = buffer(outBytes);
  const thumbs = buffer(cells * 8);
  const state = buffer(32);
  const log = buffer(MAX_PAIRS * 8);
  const thumb = (slot) => ({
    buffer: thumbs,
    offset: slot * cells * 4,
    size: cells * 4,
  });
  const compute = (code) =>
    device.createComputePipelineAsync({
      layout: "auto",
      compute: { entryPoint: "main", module: device.createShaderModule({ code }) },
    });
  const STATE = `struct State { unmatched: atomic<u32>, pair: u32, baseline: f32, cut: u32, last: f32, last2: f32 }`;
  const CUBIC = `fn cubic(v:f32)->f32 {
      let t=abs(v);
      if(t<1){return (1.5*t-2.5)*t*t+1;}
      if(t<2){return ((-0.5*t+2.5)*t-4)*t+2;}
      return 0;
    }`;
  const readers = (yuv, src) => `
    fn ${src}Y(x:i32,y:i32)->f32 {return ${yuv}[u32(clamp(y,0,${height - 1})*${width}+clamp(x,0,${width - 1}))];}
    fn ${src}U(x:i32,y:i32)->f32 {return ${yuv}[${count}u+u32(clamp(y,0,${ch - 1})*${cw}+clamp(x,0,${cw - 1}))];}
    fn ${src}V(x:i32,y:i32)->f32 {return ${yuv}[${count + chroma}u+u32(clamp(y,0,${ch - 1})*${cw}+clamp(x,0,${cw - 1}))];}`;

  // One 8×8 thread per luma pixel; chroma planes are handled by the threads that fall
  // inside them.
  const perPlane = (body) => `
    @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.x>=${width}u || p.y>=${height}u){return;}
      let x=i32(p.x); let y=i32(p.y);
      dst[p.y*${width}u+p.x]=${body("0u", width, height, "f.spatial")};
      if(p.x>=${cw}u || p.y>=${ch}u){return;}
      dst[${count}u+p.y*${cw}u+p.x]=${body(`${count}u`, cw, ch, "f.chroma")};
      dst[${count + chroma}u+p.y*${cw}u+p.x]=${body(`${count + chroma}u`, cw, ch, "f.chroma")};
    }`;
  // H.264-style deblocking across the 4-pixel grid, one direction per pass. A step is
  // treated as a block edge only when it is small and both sides are smooth.
  const deblock = (vertical) => `
    ${FILTERS}
    @group(0) @binding(0) var<storage,read> src:array<f32>;
    @group(0) @binding(1) var<storage,read_write> dst:array<f32>;
    @group(0) @binding(2) var<uniform> f:Filters;
    fn edge(base:u32,w:i32,h:i32,x:i32,y:i32)->f32 {
      let i=${vertical ? "y" : "x"}; let n=${vertical ? "h" : "w"};
      let k=i&3;
      var b=i-k; if(k>=2){b+=4;}
      ${
        vertical
          ? "let at=base+u32(x); let c=src[at+u32(y*w)]; let stride=w;"
          : "let at=base+u32(y*w); let c=src[at+u32(x)]; let stride=1;"
      }
      if(b<2 || b>=n-1){return c;}
      let p1=src[at+u32((b-2)*stride)]; let p0=src[at+u32((b-1)*stride)];
      let q0=src[at+u32(b*stride)]; let q1=src[at+u32((b+1)*stride)];
      if(abs(p0-q0)>=f.alpha || abs(p1-p0)>=f.beta || abs(q1-q0)>=f.beta){return c;}
      let d=clamp(((q0-p0)*4.0+(p1-q1))/8.0,-f.tc,f.tc);
      switch k { case 3:{return p0+d;} case 2:{return p1+0.5*d;} case 0:{return q0-d;} default:{return q1-0.5*d;} }
    }
    ${perPlane((base, w, h) => `edge(${base},${w},${h},x,y)`)}`;
  // Decoded bytes → float planes on the canvas. The picture (the crop rectangle, or the
  // whole frame) sits in the canvas's top-left corner, transposed when portrait, with its
  // edges repeated into the padding. When it fits, each canvas pixel reads the source pixel
  // at the same place; a larger picture is scaled down with Catmull-Rom widened by the
  // reduction factor (so it averages instead of aliasing), reading only inside the crop.
  // NV12 interleaves U and V after the luma plane.
  const { cropX, cropY, cropW, cropH, procW, procH } = geo;
  const resample = procW !== cropW || procH !== cropH;
  const num = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));
  const filtered = (name, type, read, { ox, oy, sx, sy, lo, hi }) => {
    const kx = Math.max(1, sx),
      ky = Math.max(1, sy);
    const rx = Math.ceil(2 * kx),
      ry = Math.ceil(2 * ky);
    return `fn ${name}(u:f32,v:f32)->${type} {
      let c=vec2f(${num(ox)}+(u+0.5)*${num(sx)}-0.5,${num(oy)}+(v+0.5)*${num(sy)}-0.5);
      let b=vec2i(floor(c));
      var s=${type}(0); var total=0.0;
      for(var j=${1 - ry};j<=${ry};j++){
        let y=b.y+j; let wy=cubic((f32(y)-c.y)/${num(ky)}); let row=u32(clamp(y,${lo[1]},${hi[1]}));
        for(var i=${1 - rx};i<=${rx};i++){
          let x=b.x+i; let w=wy*cubic((f32(x)-c.x)/${num(kx)});
          s+=${read}(u32(clamp(x,${lo[0]},${hi[0]})),row)*w; total+=w;
        }
      }
      return s/total;
    }`;
  };
  const unpack = (kind) => {
    const rgba = kind === "RGBA";
    const sx = cropW / procW,
      sy = cropH / procH;
    const luma = { ox: cropX, oy: cropY, sx, sy, lo: [cropX, cropY], hi: [cropX + cropW - 1, cropY + cropH - 1] };
    const chromaArea = {
      ox: cropX / 2, oy: cropY / 2, sx, sy,
      lo: [cropX / 2, cropY / 2], hi: [(cropX + cropW) / 2 - 1, (cropY + cropH) / 2 - 1],
    };
    const matrix = `vec3f(${kr},${1 - kr - kb},${kb})`;
    return `
    @group(0) @binding(0) var<storage,read> bytes:array<u32>;
    @group(0) @binding(1) var<storage,read_write> yuv:array<f32>;
    ${CUBIC}
    fn byte(i:u32)->f32 {return f32((bytes[i>>2u]>>((i&3u)*8u))&255u);}
    fn src(x:u32,y:u32,w:u32,h:u32)->vec2u {
      ${transpose ? "return vec2u(min(y,w-1u),min(x,h-1u));" : "return vec2u(min(x,w-1u),min(y,h-1u));"}
    }
    fn lumaAt(x:u32,y:u32)->f32 {return byte(y*${srcW}u+x);}
    fn rgbAt(x:u32,y:u32)->vec3f {let i=4u*(y*${srcW}u+x); return vec3f(byte(i),byte(i+1u),byte(i+2u))/255.0;}
    fn chromaAt(x:u32,y:u32)->vec2f {
      let k=y*${srcW / 2}u+x;
      ${
        kind === "NV12"
          ? `return vec2f(byte(${srcCount}u+2u*k),byte(${srcCount}u+2u*k+1u));`
          : `return vec2f(byte(${srcCount}u+k),byte(${srcCount + srcChroma}u+k));`
      }
    }
    // Canvas position → source pixel inside the picture.
    fn rgb(x:u32,y:u32)->vec3f {
      let s=src(x,y,${cropW}u,${cropH}u)+vec2u(${cropX}u,${cropY}u); return rgbAt(s.x,s.y);
    }
    ${
      resample
        ? [
            filtered("lumaScaled", "f32", "lumaAt", luma),
            filtered("chromaScaled", "vec2f", "chromaAt", chromaArea),
            filtered("rgbScaled", "vec3f", "rgbAt", luma),
            // RGB averaged over each output chroma sample's 2×2 luma footprint.
            filtered("rgbChroma", "vec3f", "rgbAt", { ...luma, sx: 2 * sx, sy: 2 * sy }),
          ].join("\n")
        : ""
    }
    @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.x>=${width}u || p.y>=${height}u){return;}
      ${
        resample
          ? `let q=vec2f(src(p.x,p.y,${procW}u,${procH}u));
      yuv[p.y*${width}u+p.x]=${rgba ? `dot(rgbScaled(q.x,q.y),${matrix})*${yr}.0+${lo}.0` : "lumaScaled(q.x,q.y)"};`
          : rgba
            ? `let q=rgb(p.x,p.y);
      yuv[p.y*${width}u+p.x]=dot(q,${matrix})*${yr}.0+${lo}.0;`
            : `let s=src(p.x,p.y,${cropW}u,${cropH}u)+vec2u(${cropX}u,${cropY}u);
      yuv[p.y*${width}u+p.x]=lumaAt(s.x,s.y);`
      }
      if(p.x>=${cw}u || p.y>=${ch}u){return;}
      let c=p.y*${cw}u+p.x;
      ${
        resample
          ? `let t=vec2f(src(p.x,p.y,${Math.ceil(procW / 2)}u,${Math.ceil(procH / 2)}u));
      ${
        rgba
          ? `let q2=rgbChroma(t.x,t.y); let l=dot(q2,${matrix});
      yuv[${count}u+c]=(q2.z-l)/${2 * (1 - kb)}*${cr}.0+128.0; yuv[${count + chroma}u+c]=(q2.x-l)/${2 * (1 - kr)}*${cr}.0+128.0;`
          : `let uv=chromaScaled(t.x,t.y); yuv[${count}u+c]=uv.x; yuv[${count + chroma}u+c]=uv.y;`
      }`
          : rgba
            ? `var u=0.0; var v=0.0;
      for(var dy=0u;dy<2u;dy++){for(var dx=0u;dx<2u;dx++){
        let q=rgb(2u*p.x+dx,2u*p.y+dy); let l=dot(q,${matrix});
        u+=(q.z-l)/${2 * (1 - kb)}; v+=(q.x-l)/${2 * (1 - kr)};
      }}
      yuv[${count}u+c]=u*0.25*${cr}.0+128.0; yuv[${count + chroma}u+c]=v*0.25*${cr}.0+128.0;`
            : `let t=src(p.x,p.y,${cropW / 2}u,${cropH / 2}u)+vec2u(${cropX / 2}u,${cropY / 2}u);
      let uv=chromaAt(t.x,t.y); yuv[${count}u+c]=uv.x; yuv[${count + chroma}u+c]=uv.y;`
      }
    }`;
  };
  const [unpackNV12, unpackI420, unpackRGBA, toRgb, toYuv, shrink, match, decide, emit,
    deblockH, deblockV, denoise, finish] =
    await Promise.all([
      ...["NV12", "I420", "RGBA"].map((kind) => compute(unpack(kind))),
      // Planes → RGB in [0,1] for the model, with bilinear chroma upsampling.
      compute(`
    @group(0) @binding(0) var<storage,read> yuv:array<f32>;
    @group(0) @binding(1) var<storage,read_write> rgb:array<f32>;
    ${readers("yuv", "s")}
    fn up(v:f32,size:i32)->vec3f {
      let s=max(0.0,v*0.5-0.25); let i=i32(floor(s));
      return vec3f(f32(i), f32(min(i+1,size-1)), s-floor(s));
    }
    @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.x>=${width}u || p.y>=${height}u){return;}
      let x=i32(p.x); let y=i32(p.y);
      let bx=up(f32(x),${cw}); let by=up(f32(y),${ch});
      let x0=i32(bx.x); let x1=i32(bx.y); let y0=i32(by.x); let y1=i32(by.y);
      let u=mix(mix(sU(x0,y0),sU(x1,y0),bx.z),mix(sU(x0,y1),sU(x1,y1),bx.z),by.z);
      let v=mix(mix(sV(x0,y0),sV(x1,y0),bx.z),mix(sV(x0,y1),sV(x1,y1),bx.z),by.z);
      let l=(sY(x,y)-${lo}.0)/${yr}.0; let pb=(u-128.0)/${cr}.0; let pr=(v-128.0)/${cr}.0;
      let r=l+${2 * (1 - kr)}*pr; let b=l+${2 * (1 - kb)}*pb;
      let g=(l-${kr}*r-${kb}*b)/${1 - kr - kb};
      let i=p.y*${width}u+p.x;
      rgb[i]=clamp(r,0.0,1.0); rgb[i+${count}u]=clamp(g,0.0,1.0); rgb[i+${2 * count}u]=clamp(b,0.0,1.0);
    }`),
      // Midpoint RGB → planes, averaging chroma over each 2×2 block.
      compute(`
    @group(0) @binding(0) var<storage,read> rgb:array<f32>;
    @group(0) @binding(1) var<storage,read_write> yuv:array<f32>;
    @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.x>=${cw}u || p.y>=${ch}u){return;}
      var u=0.0; var v=0.0;
      for(var dy=0u;dy<2u;dy++){for(var dx=0u;dx<2u;dx++){
        let i=(2u*p.y+dy)*${width}u+2u*p.x+dx;
        let r=rgb[i]; let g=rgb[i+${count}u]; let b=rgb[i+${2 * count}u];
        let l=${kr}*r+${1 - kr - kb}*g+${kb}*b;
        yuv[i]=l*${yr}.0+${lo}.0;
        u+=(b-l)/${2 * (1 - kb)}; v+=(r-l)/${2 * (1 - kr)};
      }}
      let c=p.y*${cw}u+p.x;
      yuv[${count}u+c]=u*0.25*${cr}.0+128.0; yuv[${count + chroma}u+c]=v*0.25*${cr}.0+128.0;
    }`),
      // Luma block means for the cut test, normalised like the decoded range.
      compute(`
    @group(0) @binding(0) var<storage,read> yuv:array<f32>;
    @group(0) @binding(1) var<storage,read_write> luma:array<f32>;
    @compute @workgroup_size(8,4) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.x>=${TW}u || p.y>=${TH}u){return;}
      // Blocks tile the source area of the canvas, not its padding.
      let x0=p.x*${workW}u/${TW}u; let x1=(p.x+1u)*${workW}u/${TW}u;
      let y0=p.y*${workH}u/${TH}u; let y1=(p.y+1u)*${workH}u/${TH}u;
      var sum=0.0;
      for(var y=y0;y<y1;y++){for(var x=x0;x<x1;x++){sum+=yuv[y*${width}u+x];}}
      luma[p.y*${TW}u+p.x]=clamp((sum/f32((x1-x0)*(y1-y0))-${lo}.0)/${yr}.0,0.0,1.0);
    }`),
      compute(`
    ${STATE}
    @group(0) @binding(0) var<storage,read> prev:array<f32>;
    @group(0) @binding(1) var<storage,read> next:array<f32>;
    @group(0) @binding(2) var<storage,read_write> state:State;
    fn at(x:i32,y:i32)->u32 {return u32(clamp(y,0,${TH - 1})*${TW}+clamp(x,0,${TW - 1}));}
    @compute @workgroup_size(8,4) fn main(@builtin(global_invocation_id) p:vec3u) {
      let x=i32(p.x); let y=i32(p.y);
      if(x<${margin} || x>=${TW - margin} || y<2 || y>=${TH - 2}){return;}
      var best=1e9;
      for(var dy=-${RADIUS};dy<=${RADIUS};dy++){for(var dx=-${RADIUS};dx<=${RADIUS};dx++){
        var sad=0.0;
        for(var qy=-1;qy<=1;qy++){for(var qx=-1;qx<=1;qx++){
          sad+=abs(next[at(x+qx,y+qy)]-prev[at(x+dx+qx,y+dy+qy)]);
        }}
        best=min(best,sad);
      }}
      if(best/9.0>${CUT.cell}){atomicAdd(&state.unmatched,1u);}
    }`),
      compute(`
    ${STATE}
    @group(0) @binding(0) var<storage,read_write> state:State;
    @group(0) @binding(1) var<storage,read_write> history:array<f32>;
    @compute @workgroup_size(1) fn main() {
      let f=f32(atomicLoad(&state.unmatched))/${interior}.0;
      let prior=max(state.last,state.last2);
      let cut=f>${CUT.base}+${CUT.gain}*state.baseline && f>prior+${CUT.jump} && f>${CUT.ratio}.0*prior;
      if(!cut){state.baseline+=${CUT.smoothing}*(f-state.baseline);}
      state.last2=state.last; state.last=f;
      state.cut=select(0u,1u,cut);
      if(state.pair<${MAX_PAIRS}u){history[2u*state.pair]=f; history[2u*state.pair+1u]=select(0.0,1.0,cut);}
      state.pair+=1u;
      atomicStore(&state.unmatched,0u);
    }`),
      // Planes → packed I420 bytes at the export size. The midpoint falls back to the
      // outgoing frame when the GPU marked a cut, so the CPU never waits on the decision.
      compute(`
    struct Flags { unmatched:u32, pair:u32, baseline:f32, cut:u32 }
    @group(0) @binding(0) var<storage,read> primary:array<f32>;
    @group(0) @binding(1) var<storage,read> held:array<f32>;
    @group(0) @binding(2) var<storage,read> flags:Flags;
    @group(0) @binding(3) var<storage,read_write> out:array<u32>;
    @group(0) @binding(4) var<storage,read_write> luma:array<f32>;
    ${FILTERS}
    @group(0) @binding(5) var<uniform> f:Filters;
    ${GRADE_WGSL}
    ${readers("primary", "m")}
    ${readers("held", "h")}
    ${CUBIC}
    fn Y(x:i32,y:i32)->f32 {if(flags.cut==1u){return hY(x,y);} return mY(x,y);}
    fn U(x:i32,y:i32)->f32 {if(flags.cut==1u){return hU(x,y);} return mU(x,y);}
    fn V(x:i32,y:i32)->f32 {if(flags.cut==1u){return hV(x,y);} return mV(x,y);}
    // Output pixels are in the source's coded orientation; canvas reads swap axes when
    // the source is transposed.
    fn Yc(x:i32,y:i32)->f32 {return ${transpose ? "Y(y,x)" : "Y(x,y)"};}
    fn UVc(x:i32,y:i32)->vec2f {return ${transpose ? "vec2f(U(y,x),V(y,x))" : "vec2f(U(x,y),V(x,y))"};}
    fn resizeY(x:u32,y:u32)->f32 {
      ${
        outH === procH && outW === procW
          ? "return Yc(i32(x),i32(y));"
          : `let uv=(vec2f(f32(x),f32(y))+0.5)*${procH}.0/${outH}.0-0.5;
      let base=floor(uv); let f=uv-base; var s=0.0;
      for(var j=-1;j<=2;j++){for(var i=-1;i<=2;i++){
        s+=Yc(i32(base.x)+i,i32(base.y)+j)*cubic(f.x-f32(i))*cubic(f.y-f32(j));
      }} return s;`
      }
    }
    fn resizeUV(x:u32,y:u32)->vec2f {
      ${
        outH === procH && outW === procW
          ? "return UVc(i32(x),i32(y));"
          : `let uv=(vec2f(f32(x),f32(y))+0.5)*${procH}.0/${outH}.0-0.5;
      let base=floor(uv); let f=uv-base; var s=vec2f(0);
      for(var j=-1;j<=2;j++){for(var i=-1;i<=2;i++){
        let w=cubic(f.x-f32(i))*cubic(f.y-f32(j)); let px=i32(base.x)+i; let py=i32(base.y)+j;
        s+=UVc(px,py)*w;
      }} return s;`
      }
    }
    // Normalised source luma under an export chroma sample (the centre of its 2×2 export
    // pixels), read once at source resolution: the grade only needs its tone, not detail.
    fn lumaAt(x:u32,y:u32)->f32 {
      let s=(vec2f(f32(2u*x),f32(2u*y))+1.0)*${srcH}.0/${outH}.0-0.5;
      return (Yc(i32(round(s.x)),i32(round(s.y)))-${lo}.0)/${yr}.0;
    }
    fn pack(v:vec4f)->u32 {
      let b=vec4u(clamp(round(v),vec4f(0),vec4f(255)));
      return b.x|(b.y<<8u)|(b.z<<16u)|(b.w<<24u);
    }
    @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.y<${targetHeight}u && p.x<${lumaStride / 4}u){
        let x=4u*p.x; let i=p.y*${lumaStride}u+x;
        luma[i]=resizeY(x,p.y); luma[i+1u]=resizeY(x+1u,p.y); luma[i+2u]=resizeY(x+2u,p.y); luma[i+3u]=resizeY(x+3u,p.y);
      }
      if(p.y<${th2}u && p.x<${chromaStride / 4}u){
        let x=4u*p.x;
        var a=resizeUV(x,p.y); var b=resizeUV(x+1u,p.y); var c=resizeUV(x+2u,p.y); var d=resizeUV(x+3u,p.y);
        if(f.grade>0.0){
          a=gradeUV(a,lumaAt(x,p.y)); b=gradeUV(b,lumaAt(x+1u,p.y));
          c=gradeUV(c,lumaAt(x+2u,p.y)); d=gradeUV(d,lumaAt(x+3u,p.y));
        }
        let i=(p.y*${chromaStride}u+x)/4u;
        out[${layout[1].offset / 4}u+i]=pack(vec4f(a.x,b.x,c.x,d.x));
        out[${layout[2].offset / 4}u+i]=pack(vec4f(a.y,b.y,c.y,d.y));
      }
    }`),
      compute(deblock(false)),
      compute(deblock(true)),
      // Edge-preserving 3×3 smoothing, then a blend with the previous cleaned frame that
      // fades out where the pixel changed (motion). No blend on the first frame or a cut.
      compute(`
    ${FILTERS}
    struct Flags { unmatched:u32, pair:u32, baseline:f32, cut:u32 }
    @group(0) @binding(0) var<storage,read> src:array<f32>;
    @group(0) @binding(1) var<storage,read> prior:array<f32>;
    @group(0) @binding(2) var<storage,read> flags:Flags;
    @group(0) @binding(3) var<storage,read_write> dst:array<f32>;
    @group(0) @binding(4) var<uniform> f:Filters;
    fn clean(base:u32,w:i32,h:i32,x:i32,y:i32,sigma:f32)->f32 {
      let at=base+u32(y*w+x);
      let c=src[at];
      var v=c;
      if(sigma>0.0){
        var sum=0.0; var weight=0.0;
        for(var dy=-1;dy<=1;dy++){for(var dx=-1;dx<=1;dx++){
          let s=src[base+u32(clamp(y+dy,0,h-1)*w+clamp(x+dx,0,w-1))];
          let d=s-c;
          let k=exp(-d*d/(2.0*sigma*sigma))/f32(1+abs(dx)+abs(dy));
          sum+=s*k; weight+=k;
        }}
        v=sum/weight;
      }
      if(f.blend>0.0 && flags.pair>0u && flags.cut==0u){
        let q=prior[at]; let d=v-q;
        v=mix(v,q,f.blend*exp(-d*d/(2.0*f.motion*f.motion)));
      }
      return v;
    }
    ${perPlane((base, w, h, sigma) => `clean(${base},${w},${h},x,y,${sigma})`)}`),
      // Finishing filters on resized luma, then pack. Spacing ${spacing} keeps the kernels at
      // the source's pixel scale. All strengths at zero is an exact copy.
      compute(`
    ${FILTERS}
    @group(0) @binding(0) var<storage,read> luma:array<f32>;
    @group(0) @binding(1) var<storage,read_write> out:array<u32>;
    @group(0) @binding(2) var<uniform> f:Filters;
    ${GRADE_WGSL}
    fn L(x:i32,y:i32)->f32 {return luma[u32(clamp(y,0,${targetHeight - 1})*${lumaStride}+clamp(x,0,${targetWidth - 1}))];}
    fn B(p:vec2f)->f32 {
      let b=floor(p); let t=p-b; let x=i32(b.x); let y=i32(b.y);
      return mix(mix(L(x,y),L(x+1,y),t.x),mix(L(x,y+1),L(x+1,y+1),t.x),t.y);
    }
    // Local-contrast ring: 8 points at 4 source pixels.
    const RING=array<vec2f,8>(${Array.from({ length: 8 }, (_, k) =>
      `vec2f(${(Math.cos((k * Math.PI) / 4) * 4 * spacing).toFixed(4)},${(Math.sin((k * Math.PI) / 4) * 4 * spacing).toFixed(4)})`,
    ).join(",")});
    fn finish(x:i32,y:i32)->f32 {
      let c=L(x,y); let s=${spacing};
      var blur=0.0; var lo=c; var hi=c;
      for(var dy=-1;dy<=1;dy++){for(var dx=-1;dx<=1;dx++){
        let v=L(x+dx*s,y+dy*s);
        blur+=v*f32((2-abs(dx))*(2-abs(dy))); lo=min(lo,v); hi=max(hi,v);
      }}
      blur/=16.0;
      var v=c;
      if(f.antialias>0.0){
        let g=vec2f(L(x+s,y)-L(x-s,y),L(x,y+s)-L(x,y-s));
        let m=length(g);
        if(m>1.0){
          let t=vec2f(-g.y,g.x)/m*f32(s); let p=vec2f(f32(x),f32(y));
          v=mix(c,0.5*(B(p+t)+B(p-t)),f.antialias*smoothstep(8.0,40.0,m));
        }
      }
      if(f.detail>0.0){
        let p=vec2f(f32(x),f32(y));
        var ring=0.0;
        for(var k=0;k<8;k++){ring+=B(p+RING[k]);}
        v+=f.detail*(c-ring/8.0);
      }
      if(f.sharpen>0.0){
        let h=c-blur;
        v+=f.sharpen*sign(h)*max(abs(h)-0.5,0.0);
      }
      v=clamp(v,lo-f.margin,hi+f.margin);
      if(f.grade>0.0){v=gradeY((v-${lo}.0)/${yr}.0)*${yr}.0+${lo}.0;}
      return v;
    }
    fn pack(v:vec4f)->u32 {
      let b=vec4u(clamp(round(v),vec4f(0),vec4f(255)));
      return b.x|(b.y<<8u)|(b.z<<16u)|(b.w<<24u);
    }
    @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
      if(p.y>=${targetHeight}u || p.x>=${lumaStride / 4}u){return;}
      let x=i32(4u*p.x); let y=i32(p.y);
      out[(p.y*${lumaStride}u+4u*p.x)/4u]=pack(vec4f(finish(x,y),finish(x+1,y),finish(x+2,y),finish(x+3,y)));
    }`),
    ]);
  const bind = (pipeline, resources) =>
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: resources.map((resource, binding) => ({ binding, resource })),
    });
  const whole = (b) => ({ buffer: b });
  const flags = whole(state);
  const uniforms = whole(params);
  const unpackGroups = {
    NV12: bind(unpackNV12, [whole(upload), whole(raw)]),
    I420: bind(unpackI420, [whole(upload), whole(raw)]),
    RGBA: bind(unpackRGBA, [whole(upload), whole(raw)]),
  };
  const deblockGroups = [
    bind(deblockH, [whole(raw), whole(scratch), uniforms]),
    bind(deblockV, [whole(scratch), whole(raw), uniforms]),
  ];
  const denoiseGroups = [0, 1].map((slot) =>
    bind(denoise, [whole(raw), whole(planes[1 - slot]), flags, whole(planes[slot]), uniforms]),
  );
  const finishGroup = bind(finish, [whole(luma), whole(packed), uniforms]);
  const rgbGroups = session
    ? [0, 1].map((slot) => bind(toRgb, [whole(planes[slot]), whole(buffers[slot])]))
    : [];
  const yuvGroup = session && bind(toYuv, [whole(buffers[2]), whole(planes[2])]);
  const shrinkGroups = [0, 1].map((slot) => bind(shrink, [whole(raw), thumb(slot)]));
  const matchGroups = [0, 1].map((left) =>
    bind(match, [thumb(left), thumb(1 - left), flags]),
  );
  const decideGroup = bind(decide, [flags, whole(log)]);
  // emitGroups[slot][outgoing]: a source slot ignores the fallback (it is itself).
  const emitGroups = [0, 1, 2].map((slot) =>
    [0, 1].map((out) =>
      bind(emit, [
        whole(planes[slot]),
        whole(planes[slot === 2 ? out : slot]),
        flags,
        whole(packed),
        whole(luma),
        uniforms,
      ]),
    ),
  );
  function dispatch(encoder, pipeline, group, x, y) {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(x, y);
    pass.end();
  }
  // Readback ring for encoded frames: mapping runs ahead while earlier frames encode.
  const ring = Array.from({ length: 4 }, () =>
    device.createBuffer({
      size: outBytes,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }),
  );
  const inFlight = [];
  let next = 0;
  let host = null;
  async function read(source, size) {
    const copy = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    try {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(source, 0, copy, 0, size);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      return new Float32Array(copy.getMappedRange().slice(0));
    } finally {
      copy.destroy();
    }
  }
  async function take() {
    const { target, mapped, timestamp, duration } = inFlight.shift();
    await mapped;
    try {
      return new VideoFrame(target.getMappedRange(), {
        format: "I420",
        codedWidth: targetWidth,
        codedHeight: targetHeight,
        layout,
        timestamp,
        duration,
        colorSpace: tags,
      });
    } finally {
      target.unmap();
    }
  }
  let filters = NO_FILTERS,
    style = "standard",
    deblocking = false;
  const reads = { planes: 0, rgba: 0 };
  function configure(strengths, look = "standard") {
    const values = filterParams(strengths, look);
    device.queue.writeBuffer(params, 0, new Float32Array(FILTER_KEYS.map((k) => values[k])));
    filters = strengths;
    style = look;
    // A scaled-down picture no longer lines up with the codec's block grid.
    deblocking = values.alpha > 0 && !resample;
  }
  const prepareSuperResolution = () => createSuperResolution({
    device, ort, session: srSession, model: srModel, geo, signal,
    colour: { kr, kb, lo, yr, cr }, gradeCode: GRADE_WGSL, filtersCode: FILTERS,
    uniforms: params, planes, flags: state, packed, outBytes, layout,
  });
  let sr;
  if (srSession) {
    try {
      try {
        sr = await prepareSuperResolution();
      } catch (error) {
        await openFallback(error);
        sr = await prepareSuperResolution();
      }
    } catch (error) {
      await Promise.allSettled([session?.release(), srSession?.release()]);
      device.destroy();
      throw error;
    }
  }
  configure(NO_FILTERS);
  return {
    device,
    superResolutionSha256: srModel?.manifest.sha256,
    tags,
    configure,
    reads,
    get filters() {
      return filters;
    },
    get style() {
      return style;
    },
    async validate(reference) {
      const generate = await compute(`
          @group(0) @binding(0) var<storage,read_write> left:array<f32>;
          @group(0) @binding(1) var<storage,read_write> right:array<f32>;
          fn pattern(x:u32,y:u32)->vec3f {return vec3f(f32((x/9u+y/13u)%2u), f32((x+y)%67u)/66.0, f32(x%31u)/30.0);}
          @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u){
            if(p.x>=${width}u || p.y>=${height}u){return;}
            let a=pattern(p.x,p.y); let b=pattern(p.x+5u,p.y);
            for(var c=0u;c<3u;c++){let i=p.y*${width}u+p.x+c*${count}u;left[i]=a[c];right[i]=b[c];}
          }`);
      const init = device.createCommandEncoder();
      dispatch(
        init,
        generate,
        bind(generate, [whole(buffers[0]), whole(buffers[1])]),
        Math.ceil(width / 8),
        Math.ceil(height / 8),
      );
      device.queue.submit([init.finish()]);
      await this.infer(0);
      const result = device.createBuffer({
        size: 64 * 3 * 4,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      try {
        const copy = device.createCommandEncoder();
        for (let i = 0; i < 64; i++) {
          const xy =
            ((i * 73 + 19) % height) * width + ((i * 137 + 31) % width);
          for (let c = 0; c < 3; c++)
            copy.copyBufferToBuffer(
              buffers[2],
              (xy + c * count) * 4,
              result,
              (3 * i + c) * 4,
              4,
            );
        }
        device.queue.submit([copy.finish()]);
        await result.mapAsync(GPUMapMode.READ);
        const measured = new Float32Array(result.getMappedRange());
        const error =
          reference
            .flat()
            .reduce((sum, v, i) => sum + Math.abs(v / 255 - measured[i]), 0) /
          measured.length;
        if (!(error < 0.004))
          throw Error(
            `GPU midpoint error ${error.toFixed(5)} exceeds the reference tolerance. Choose cloud rendering.`,
          );
        return error;
      } finally {
        result.destroy();
      }
    },
    async infer(left) {
      sr?.invalidate(2);
      await session.run(
        { left: tensors[left], right: tensors[1 - left] },
        { midpoint: tensors[2] },
      );
      const encoder = device.createCommandEncoder();
      dispatch(encoder, toYuv, yuvGroup, Math.ceil(cw / 8), Math.ceil(ch / 8));
      device.queue.submit([encoder.finish()]);
    },
    // Copy the decoded planes into `slot`. For every frame after the first (`pair`), queue
    // the cut decision against the other slot first: cleanup reads it to skip the
    // temporal blend at a cut, and the midpoint draw reads it to hold the outgoing frame.
    // Everything stays on the GPU.
    async ingest(frame, slot, pair) {
      sr?.invalidate(slot);
      host ??= new Uint8Array(uploadBytes);
      let kind = "RGBA";
      if (RAW_FORMATS.includes(frame.format))
        kind = (await copyPlanes(frame, host, srcW, srcH)) ? "NV12" : "I420";
      else await copyRgba(frame, host, srcW, srcH);
      reads[kind === "RGBA" ? "rgba" : "planes"]++;
      device.queue.writeBuffer(upload, 0, host, 0, kind === "RGBA" ? srcCount * 4 : Math.ceil(srcCount * 1.5 / 4) * 4);
      const encoder = device.createCommandEncoder();
      const x = Math.ceil(width / 8),
        y = Math.ceil(height / 8);
      dispatch(encoder, { NV12: unpackNV12, I420: unpackI420, RGBA: unpackRGBA }[kind], unpackGroups[kind], x, y);
      dispatch(encoder, shrink, shrinkGroups[slot], TW / 8, TH / 4);
      if (pair) {
        dispatch(encoder, match, matchGroups[1 - slot], TW / 8, TH / 4);
        dispatch(encoder, decide, decideGroup, 1, 1);
      }
      if (deblocking) {
        dispatch(encoder, deblockH, deblockGroups[0], x, y);
        dispatch(encoder, deblockV, deblockGroups[1], x, y);
      }
      dispatch(encoder, denoise, denoiseGroups[slot], x, y);
      if (session) dispatch(encoder, toRgb, rgbGroups[slot], x, y);
      device.queue.submit([encoder.finish()]);
    },
    // Source frame indices that start a new shot, plus the unmatched fraction per pair.
    async cuts(pairs) {
      const values = await read(log, Math.min(pairs, MAX_PAIRS) * 8);
      const cuts = [],
        unmatched = [];
      for (let i = 0; i < values.length / 2; i++) {
        unmatched.push(values[2 * i]);
        if (values[2 * i + 1] === 1) cuts.push(i + 1);
      }
      return { cuts, unmatched };
    },
    // Queue `slot` (0/1 source, 2 midpoint) for export. `out` is the outgoing source slot
    // the midpoint falls back to at a cut. Returns a finished VideoFrame once the ring is
    // full, otherwise null; call drain() at the end.
    async frame(slot, out, timestamp, duration) {
      const target = ring[next];
      next = (next + 1) % ring.length;
      if (sr) await sr.frame(slot, out);
      const encoder = device.createCommandEncoder();
      if (!sr) {
        dispatch(
          encoder,
          emit,
          emitGroups[slot][out],
          Math.ceil(lumaStride / 32),
          Math.ceil(targetHeight / 8),
        );
        dispatch(
          encoder,
          finish,
          finishGroup,
          Math.ceil(lumaStride / 32),
          Math.ceil(targetHeight / 8),
        );
      }
      encoder.copyBufferToBuffer(packed, 0, target, 0, outBytes);
      device.queue.submit([encoder.finish()]);
      inFlight.push({
        target,
        mapped: target.mapAsync(GPUMapMode.READ),
        timestamp,
        duration,
      });
      return inFlight.length >= ring.length ? take() : null;
    },
    async drain() {
      const frames = [];
      while (inFlight.length) frames.push(await take());
      return frames;
    },
    async close() {
      await Promise.allSettled(inFlight.map(({ mapped }) => mapped));
      await Promise.allSettled([session?.release(), srSession?.release()]);
      sr?.close();
      for (const b of [...buffers, ...planes, ...ring, raw, scratch, luma, params, upload, packed, thumbs, state, log])
        b.destroy();
    },
  };
}
