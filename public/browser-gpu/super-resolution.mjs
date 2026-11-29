// The 34 convolution layers have a 34-pixel receptive radius. Two extra pixels
// cover the resampling footprint. Anchor edge tiles to the true image boundary.
const PAD = 36;
const LEGACY_TILE = 168;
const MAX_TILE = 648;

export function supportsSuperResolution({ srcW, srcH, outW, outH }) {
  return ((srcW === 1280 && srcH === 720) || (srcW === 1920 && srcH === 1080)) &&
    ((outW === 2560 && outH === 1440) || (outW === 3840 && outH === 2160));
}

export async function loadSuperResolution(adapter, signal, progress) {
  const root = new URL("./super-resolution/", import.meta.url);
  const index = await fetch(new URL("manifest.json", root), { signal, cache: "no-cache" });
  if (!index.ok) throw Error("The AI detail model is unavailable.");
  const manifest = await index.json();
  const fallback = () => loadPackage(root, manifest, signal, progress);
  const profile = manifest.fp16Residual;
  if (profile && adapter.features.has("shader-f16") && typeof Float16Array === "function" &&
      [1, 2, 4].includes(profile.batch) && Number.isInteger(profile.tile) &&
      profile.tile >= LEGACY_TILE && (profile.tile - 2 * PAD) % 24 === 0 &&
      profile.batch * profile.tile ** 2 <= MAX_TILE ** 2 &&
      profile.batch * 48 * profile.tile ** 2 * 2 <= adapter.limits.maxStorageBufferBindingSize) {
    try {
      return { ...await loadPackage(root, profile, signal, progress), fp16: true, fallback };
    } catch {
      signal.throwIfAborted();
    }
  }
  return fallback();
}

async function loadPackage(root, manifest, signal, progress) {
  if (!/^[a-f0-9]{64}$/.test(manifest.sha256)) throw Error("Invalid AI detail model digest.");
  const response = await fetch(new URL(manifest.sha256 + ".onnx.gz", root), { signal });
  if (!response.ok) throw Error("The AI detail model could not download.");
  let received = 0;
  const track = new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      progress(received, manifest.packed_bytes);
      controller.enqueue(chunk);
    },
  });
  const bytes = await new Response(response.body.pipeThrough(track)
    .pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== manifest.sha256)
    throw Error("AI detail model checksum mismatch.");
  signal.throwIfAborted();
  return { bytes, manifest };
}

export async function createSuperResolution({
  device, ort, session, model, geo, colour, gradeCode, filtersCode, uniforms,
  planes, flags, packed, outBytes, layout, signal,
}) {
  const { srcW, srcH, canvasW, canvasH, outW, outH } = geo;
  const { manifest, fp16 = false } = model;
  const TILE = fp16 ? manifest.tile : LEGACY_TILE;
  const CORE = TILE - 2 * PAD;
  const HIGH = TILE * 4;
  const batch = fp16 ? manifest.batch : 1;
  const dtype = fp16 ? "float16" : "float32";
  const scalar = fp16 ? "f16" : "f32";
  const strideBytes = fp16 ? 2 : 4;
  const pixels = TILE ** 2;
  if (fp16 && !device.features.has("shader-f16"))
    throw Error("The AI detail model requires FP16 GPU shaders.");
  const { kr, kb, lo, yr, cr } = colour;
  const kg = 1 - kr - kb;
  const count = canvasW * canvasH;
  const chroma = count / 4;
  const stride = canvasW / 2;
  const bytes = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const buffers = [];
  const allocate = (size, usage) => {
    const buffer = device.createBuffer({ size, usage });
    buffers.push(buffer);
    return buffer;
  };
  const close = () => buffers.forEach(buffer => buffer.destroy());
  try {
    const input = allocate(batch * 3 * pixels * strideBytes, bytes);
    const output = allocate(batch * 48 * pixels * strideBytes, bytes);
    const tile = allocate(batch * 24, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const cache = Array.from({ length: 3 }, () => allocate(outBytes, bytes));
    const src = ort.Tensor.fromGpuBuffer(input, { dataType: dtype, dims: [batch, 3, TILE, TILE] });
    const dst = ort.Tensor.fromGpuBuffer(output, {
      dataType: dtype,
      dims: fp16 ? [batch, 48, TILE, TILE] : [1, 3, HIGH, HIGH],
    });
    const bind = (pipeline, buffers) => device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const dispatch = (pipeline, group, x, y, count) => {
      const commands = device.createCommandEncoder();
      const pass = commands.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8), count);
      pass.end();
      device.queue.submit([commands.finish()]);
    };
    const compile = code => device.createComputePipelineAsync({
      layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" },
    });
    const tileType = "struct Tile { origin:vec2u, start:vec2u, size:vec2u }";
    const enable = fp16 ? "enable f16;" : "";
    const pixel = fp16 ? `
    @group(0) @binding(4) var<storage,read> original:array<f16>;
    fn pixel(p:vec2u,lane:u32)->vec3f {
      let i=(p.y/4u)*${TILE}u+p.x/4u;
      let phase=(p.y%4u)*4u+p.x%4u;
      let base=lane*${48*pixels}u+phase*${pixels}u+i;
      let source=lane*${3*pixels}u+i;
      return clamp(
        vec3f(f32(rgb[base]),f32(rgb[base+${16*pixels}u]),f32(rgb[base+${32*pixels}u]))+
        vec3f(f32(original[source]),f32(original[source+${pixels}u]),f32(original[source+${2*pixels}u])),
        vec3f(0),vec3f(1));
    }` : `
    fn pixel(p:vec2u,lane:u32)->vec3f {
      let i=p.y*${HIGH}u+p.x;
      return clamp(vec3f(rgb[i],rgb[i+${HIGH**2}u],rgb[i+${2*HIGH**2}u]),vec3f(0),vec3f(1));
    }`;
    const [extract, pack] = await Promise.all([compile(`
      ${enable}
      ${tileType}
      @group(0) @binding(0) var<storage,read> yuv:array<f32>;
      @group(0) @binding(1) var<storage,read_write> rgb:array<${scalar}>;
      @group(0) @binding(2) var<storage,read> tiles:array<Tile>;
      fn uv(p:vec2u)->vec2f {
        let i=p.y*${stride}u+p.x;
        return (vec2f(yuv[${count}u+i],yuv[${count+chroma}u+i])-128.0)/${cr}.0;
      }
      @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
        let t=tiles[p.z];
        if(t.size.x==0u || any(p.xy>=vec2u(${TILE}u))){return;}
        let s=p.xy+t.origin;
        let c=clamp(vec2f(s)*0.5-0.25,vec2f(0),vec2f(${srcW / 2 - 1},${srcH / 2 - 1}));
        let a=vec2u(floor(c)); let b=min(a+1u,vec2u(${srcW / 2 - 1},${srcH / 2 - 1}));
        let f=fract(c);
        let q=mix(mix(uv(a),uv(vec2u(b.x,a.y)),f.x),mix(uv(vec2u(a.x,b.y)),uv(b),f.x),f.y);
        let l=(yuv[s.y*${canvasW}u+s.x]-${lo}.0)/${yr}.0;
        let r=l+${2*(1-kr)}*q.y; let b0=l+${2*(1-kb)}*q.x;
        let g=(l-${kr}*r-${kb}*b0)/${kg};
        let i=p.z*${3*pixels}u+p.y*${TILE}u+p.x;
        rgb[i]=${scalar}(clamp(r,0.0,1.0)); rgb[i+${pixels}u]=${scalar}(clamp(g,0.0,1.0));
        rgb[i+${2*pixels}u]=${scalar}(clamp(b0,0.0,1.0));
      }`), compile(`
      ${enable}
      ${tileType}
      ${filtersCode}
      @group(0) @binding(0) var<storage,read> rgb:array<${scalar}>;
      @group(0) @binding(1) var<storage,read_write> out:array<u32>;
      @group(0) @binding(2) var<storage,read> tiles:array<Tile>;
      @group(0) @binding(3) var<uniform> f:Filters;
      ${gradeCode}
      ${pixel}
      fn sample(p:vec2u,t:Tile,lane:u32)->vec3f {
        let s=clamp((vec2f(p)+0.5)*${4*srcH/outH}-0.5-4.0*vec2f(t.origin),
                    vec2f(0),vec2f(${HIGH-1}));
        let a=vec2u(s); let b=min(a+1u,vec2u(${HIGH-1}u));
        return mix(mix(pixel(a,lane),pixel(vec2u(b.x,a.y),lane),fract(s.x)),
                   mix(pixel(vec2u(a.x,b.y),lane),pixel(b,lane),fract(s.x)),fract(s.y));
      }
      fn luma(q:vec3f)->f32 {return dot(q,vec3f(${kr},${kg},${kb}));}
      fn y(p:vec2u,t:Tile,lane:u32)->f32 {return gradeY(luma(sample(p,t,lane)))*${yr}.0+${lo}.0;}
      fn chroma(p:vec2u,t:Tile,lane:u32)->vec2f {
        let q=(sample(p,t,lane)+sample(p+vec2u(1,0),t,lane)+sample(p+vec2u(0,1),t,lane)+sample(p+1u,t,lane))*0.25;
        let l=luma(q);
        return gradeUV(vec2f((q.b-l)/${2*(1-kb)},(q.r-l)/${2*(1-kr)})*${cr}.0+128.0,l);
      }
      fn pack4(v:vec4f)->u32 {
        let b=vec4u(clamp(round(v),vec4f(0),vec4f(255)));
        return b.x|(b.y<<8u)|(b.z<<16u)|(b.w<<24u);
      }
      @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) p:vec3u) {
        let t=tiles[p.z];
        if(p.x*4u>=t.size.x || p.y>=t.size.y){return;}
        let xy=t.start+vec2u(p.x*4u,p.y);
        out[xy.y*${outW/4}u+xy.x/4u]=pack4(vec4f(y(xy,t,p.z),y(xy+vec2u(1,0),t,p.z),y(xy+vec2u(2,0),t,p.z),y(xy+vec2u(3,0),t,p.z)));
        if(p.x*8u<t.size.x && p.y*2u<t.size.y){
          let c=t.start+vec2u(p.x*8u,p.y*2u);
          let a=chroma(c,t,p.z); let b=chroma(c+vec2u(2,0),t,p.z);
          let d=chroma(c+vec2u(4,0),t,p.z); let e=chroma(c+vec2u(6,0),t,p.z);
          let i=c.y/2u*${outW/8}u+c.x/8u;
          out[${layout[1].offset/4}u+i]=pack4(vec4f(a.x,b.x,d.x,e.x));
          out[${layout[2].offset/4}u+i]=pack4(vec4f(a.y,b.y,d.y,e.y));
        }
      }`)]);
    const run = () => session.run({ rgb: src }, { [fp16 ? "residual" : "enhanced"]: dst });
    const extractGroups = planes.map(plane => bind(extract, [plane, input, tile]));
    const packGroups = cache.map(target => bind(pack, [
      output, target, tile, uniforms, ...(fp16 ? [input] : []),
    ]));
    const read = async (buffer, offsets, Type = Float32Array) => {
      const staging = device.createBuffer({
        size: offsets.length * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      try {
        const commands = device.createCommandEncoder();
        offsets.forEach((offset, i) => commands.copyBufferToBuffer(buffer, offset, staging, i*4, 4));
        device.queue.submit([commands.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        return new Type(staging.getMappedRange()).slice();
      } finally {
        staging.destroy();
      }
    };
    const A = fp16 ? Float16Array : Float32Array;
    const fixture = A.from({ length: batch * 3 * pixels }, (_, i) =>
      ((i % (3 * pixels) + Math.floor(i / (3 * pixels)) * 17) % 251) / 250);
    device.queue.writeBuffer(input, 0, fixture);
    await run();
    const probes = (fp16 ? manifest.calibration : [manifest.calibration]).flatMap(
      (lane, b) => lane.flatMap(([x, y, ...rgb]) => rgb.map((reference, c) => {
        if (!fp16) return { reference, offset: 4 * (c * HIGH**2 + y * HIGH + x), skip: 0 };
        const i = Math.floor(y / 4) * TILE + Math.floor(x / 4);
        const phase = y % 4 * 4 + x % 4;
        return {
          reference,
          offset: 2 * ((b * 48 + c * 16 + phase) * pixels + i),
          skip: fixture[(b * 3 + c) * pixels + i],
        };
      })),
    );
    const values = new A((await read(output, probes.map(({ offset }) => offset & ~3), Uint32Array)).buffer);
    const errors = probes.map(({ reference, offset, skip }, i) =>
      Math.abs(reference - (values[fp16 ? 2 * i + (offset % 4) / 2 : i] + skip)));
    const tolerance = fp16 ? 1 / 255 : 0.002;
    if (!errors.length || !errors.every(error => error <= tolerance))
      throw Error(`AI detail GPU output did not match the reference (max error ${Math.max(...errors)}). Try Fast upscale.`);

    const ready = new Set();
    const scale = outH / srcH;
    const tiles = [];
    for (let y = 0; y < srcH; y += CORE) {
      for (let x = 0; x < srcW; x += CORE) {
        tiles.push([
          Math.min(Math.max(0, x - PAD), srcW - TILE),
          Math.min(Math.max(0, y - PAD), srcH - TILE),
          Math.round(x * scale), Math.round(y * scale),
          Math.round(Math.min(CORE, srcW - x) * scale),
          Math.round(Math.min(CORE, srcH - y) * scale),
        ]);
      }
    }
    const descriptors = new Uint32Array(batch * 6);
    return {
      invalidate(slot) { ready.delete(slot); },
      async frame(slot, outgoing) {
        if (slot === 2 && (await read(flags, [12], Uint32Array))[0] !== 0) slot = outgoing;
        if (!ready.has(slot)) {
          for (let start = 0; start < tiles.length; start += batch) {
            signal.throwIfAborted();
            const count = Math.min(batch, tiles.length - start);
            descriptors.fill(0);
            for (let lane = 0; lane < count; lane++) descriptors.set(tiles[start + lane], lane * 6);
            device.queue.writeBuffer(tile, 0, descriptors);
            dispatch(extract, extractGroups[slot], TILE, TILE, count);
            await run();
            dispatch(pack, packGroups[slot], Math.ceil(CORE * scale / 4), Math.ceil(CORE * scale), count);
            if (fp16) await device.queue.onSubmittedWorkDone();
          }
          ready.add(slot);
        }
        const commands = device.createCommandEncoder();
        commands.copyBufferToBuffer(cache[slot], 0, packed, 0, outBytes);
        device.queue.submit([commands.finish()]);
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
