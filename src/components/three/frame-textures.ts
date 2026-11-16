import * as THREE from "three";

/**
 * Procedural artwork for the hero's floating video panels: the same small
 * landscape drawn three ways (blocky source, half-processed, clean output).
 * Drawn to canvas at runtime so the scene ships no image assets.
 */

export type FrameKind = "source" | "processing" | "output";

const W = 640;
const H = 360;

function ridge(ctx: CanvasRenderingContext2D, base: number, amp: number, freq: number, phase: number, color: string) {
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 4) {
    const y = base + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.7 + phase * 1.7) * amp * 0.35;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawLandscape(ctx: CanvasRenderingContext2D) {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#2563eb");
  sky.addColorStop(0.5, "#7cc4f8");
  sky.addColorStop(0.78, "#e8f6ff");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const sun = ctx.createRadialGradient(450, 120, 0, 450, 120, 150);
  sun.addColorStop(0, "rgba(255,255,255,1)");
  sun.addColorStop(0.22, "rgba(255,255,255,0.85)");
  sun.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, W, H);

  ridge(ctx, 205, 34, 0.011, 0.6, "#9cc3ee");
  ridge(ctx, 236, 26, 0.016, 2.1, "#5b8fd8");
  ridge(ctx, 268, 18, 0.023, 4.2, "#2f5fb3");

  const water = ctx.createLinearGradient(0, 286, 0, H);
  water.addColorStop(0, "#bfe3fb");
  water.addColorStop(1, "#1e4fa8");
  ctx.fillStyle = water;
  ctx.fillRect(0, 290, W, H - 290);

  ctx.fillStyle = "rgba(255,255,255,0.55)";
  for (let i = 0; i < 26; i++) {
    const y = 296 + i * 2.5;
    const w = 30 + i * 7;
    ctx.fillRect(450 - w / 2 + Math.sin(i * 1.9) * 10, y, w, 1.2);
  }
}

function roundedClip(ctx: CanvasRenderingContext2D, radius: number) {
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, radius);
  ctx.clip();
}

function chip(ctx: CanvasRenderingContext2D, text: string, accent: string) {
  ctx.font = "600 19px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
  const width = ctx.measureText(text).width + 46;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.beginPath();
  ctx.roundRect(20, 20, width, 36, 18);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(40, 38, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#111827";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 54, 39);
}

function pixelated(source: HTMLCanvasElement, blocks: number): HTMLCanvasElement {
  const small = document.createElement("canvas");
  small.width = blocks;
  small.height = Math.round((blocks * H) / W);
  const sctx = small.getContext("2d")!;
  sctx.drawImage(source, 0, 0, small.width, small.height);

  // Deterministic grain so the texture is identical on every load.
  const data = sctx.getImageData(0, 0, small.width, small.height);
  let seed = 7;
  for (let i = 0; i < data.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = ((seed >>> 24) / 255 - 0.5) * 46;
    data.data[i] += n;
    data.data[i + 1] += n;
    data.data[i + 2] += n;
  }
  sctx.putImageData(data, 0, 0);

  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const octx = out.getContext("2d")!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(small, 0, 0, W, H);
  return out;
}

export function createFrameTexture(kind: FrameKind): THREE.CanvasTexture {
  const clean = document.createElement("canvas");
  clean.width = W;
  clean.height = H;
  drawLandscape(clean.getContext("2d")!);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  roundedClip(ctx, 26);

  if (kind === "output") {
    ctx.drawImage(clean, 0, 0);
    chip(ctx, "OUTPUT 2×", "#2563eb");
  } else if (kind === "source") {
    ctx.drawImage(pixelated(clean, 56), 0, 0);
    chip(ctx, "SOURCE", "#94a3b8");
  } else {
    const split = W * 0.5;
    ctx.drawImage(pixelated(clean, 56), 0, 0);
    ctx.drawImage(clean, split, 0, W - split, H, split, 0, W - split, H);
    const glow = ctx.createLinearGradient(split - 46, 0, split + 46, 0);
    glow.addColorStop(0, "rgba(6,182,212,0)");
    glow.addColorStop(0.5, "rgba(6,182,212,0.55)");
    glow.addColorStop(1, "rgba(6,182,212,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(split - 46, 0, 92, H);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(split - 1.5, 0, 3, H);
    chip(ctx, "ENHANCING", "#06b6d4");
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
