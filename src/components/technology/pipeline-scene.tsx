"use client";

// 3D walkthrough of the Gameplay Studio pipeline (Technology page). Loaded client-side only (pipeline-demo.tsx).
// Everything shown maps to shipped behaviour: two neighbouring frames, motion estimation with cut handling, an
// in-between frame placed exactly halfway (30 -> 60 FPS), GPU upscale to 1440p / 4K, verified H.264 MP4 export,
// rendered on your GPU (browser) or on FORGE cloud GPU workers.
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, Line, OrbitControls, RoundedBox, useTexture } from "@react-three/drei";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";

export type Target = "local" | "cloud";
export type Output = 0 | 1440 | 2160;

type SceneProps = {
  step: number;
  target: Target;
  output: Output;
  reducedMotion: boolean;
  paused?: boolean;
  onTarget: (target: Target) => void;
  onReady?: () => void;
};

const LAVENDER = new THREE.Color("#d5b4ff");
const CYAN = new THREE.Color("#70dce5");
const W = 2.4;
const H = 1.35;

const approach = (current: number, to: number, dt: number, instant: boolean, lambda = 6) =>
  instant ? to : THREE.MathUtils.damp(current, to, lambda, dt);

type Pose = { x: number; y: number; z: number; ry: number; s: number; o: number };

/** A gameplay frame panel that eases toward `pose` every frame. */
function FramePanel({ texture, pose, glow = 0, instant, grid, gridOpacity = 0 }: {
  texture: THREE.Texture;
  pose: Pose;
  glow?: number;
  instant: boolean;
  grid?: THREE.Texture;
  gridOpacity?: number;
}) {
  const group = useRef<THREE.Group>(null);
  const image = useRef<THREE.MeshBasicMaterial>(null);
  const halo = useRef<THREE.MeshBasicMaterial>(null);
  const gridMat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    g.position.x = approach(g.position.x, pose.x, dt, instant);
    g.position.y = approach(g.position.y, pose.y, dt, instant);
    g.position.z = approach(g.position.z, pose.z, dt, instant);
    g.rotation.y = approach(g.rotation.y, pose.ry, dt, instant);
    const s = approach(g.scale.x, pose.s, dt, instant);
    g.scale.setScalar(Math.max(0.0001, s));
    if (image.current) image.current.opacity = approach(image.current.opacity, pose.o, dt, instant);
    if (halo.current) halo.current.opacity = approach(halo.current.opacity, glow * pose.o, dt, instant);
    if (gridMat.current) gridMat.current.opacity = approach(gridMat.current.opacity, gridOpacity * pose.o, dt, instant);
  });
  return (
    <group ref={group} scale={0.0001}>
      <mesh position={[0, 0, -0.03]}>
        <planeGeometry args={[W * 1.7, H * 2.1]} />
        <meshBasicMaterial ref={halo} map={haloTexture()} color={LAVENDER} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[W + 0.06, H + 0.06]} />
        <meshBasicMaterial color="#2a2236" transparent opacity={0.9} />
      </mesh>
      <mesh>
        <planeGeometry args={[W, H]} />
        <meshBasicMaterial ref={image} map={texture} transparent opacity={0} toneMapped={false} />
      </mesh>
      {grid && (
        <mesh position={[0, 0, 0.004]}>
          <planeGeometry args={[W, H]} />
          <meshBasicMaterial ref={gridMat} map={grid} transparent opacity={0} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** Dashed arcs that stream from frame A to frame B while the motion is being read. */
function MotionFlow({ visible, instant }: { visible: boolean; instant: boolean }) {
  const arcs = useMemo(
    () =>
      [-0.42, -0.18, 0.06, 0.3, 0.52].map((y, i) => {
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(-0.55, y, 0.12),
          new THREE.Vector3(0, y + 0.28 + i * 0.03, 0.55),
          new THREE.Vector3(0.55, y + 0.04, 0.12),
        );
        return curve.getPoints(28);
      }),
    [],
  );
  const group = useRef<THREE.Group>(null);
  const [opacity, setOpacity] = useState(0);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    let next = approach(opacity, visible ? 1 : 0, dt, instant, 8);
    if (next < 0.03 && !visible) next = 0;
    if (next > 0.97 && visible) next = 1;
    if (next !== opacity && Math.abs(next - opacity) > 0.01) setOpacity(next);
    else if ((next === 0 || next === 1) && next !== opacity) setOpacity(next);
    g.children.forEach((child) => {
      const mat = (child as THREE.Mesh).material as THREE.Material & { dashOffset?: number };
      if (mat && typeof mat.dashOffset === "number" && !instant) mat.dashOffset -= dt * 0.9;
    });
  });
  return (
    <group ref={group} visible={opacity > 0}>
      {arcs.map((points, i) => (
        <Line key={i} points={points} color={i % 2 ? CYAN : LAVENDER} lineWidth={2.2} dashed dashSize={0.09} gapSize={0.07} transparent opacity={opacity} />
      ))}
    </group>
  );
}

/** Frame-rate ruler: 8 source ticks; 7 new in-between ticks rise once interpolation runs. */
function Timeline({ doubled, instant }: { doubled: boolean; instant: boolean }) {
  const extra = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    extra.current?.children.forEach((tick, i) => {
      const target = doubled ? 1 : 0.0001;
      tick.scale.y = approach(tick.scale.y, target, dt, instant, 5 + i * 0.4);
    });
  });
  const xs = Array.from({ length: 8 }, (_, i) => -2.8 + i * 0.8);
  return (
    <group position={[0, -1.32, 0.3]}>
      <mesh position={[0, -0.13, 0]}>
        <boxGeometry args={[6.1, 0.012, 0.012]} />
        <meshBasicMaterial color="#3a3346" />
      </mesh>
      {xs.map((x) => (
        <mesh key={x} position={[x, 0, 0]}>
          <boxGeometry args={[0.05, 0.26, 0.05]} />
          <meshBasicMaterial color="#f4f6ef" />
        </mesh>
      ))}
      <group ref={extra}>
        {xs.slice(0, 7).map((x) => (
          <mesh key={x} position={[x + 0.4, 0, 0]} scale={[1, 0.0001, 1]}>
            <boxGeometry args={[0.05, 0.26, 0.05]} />
            <meshBasicMaterial color={LAVENDER} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <Html position={[3.35, 0, 0]} center>
        <span className="pointer-events-none rounded-full border border-white/15 bg-black/55 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap text-white backdrop-blur">
          {doubled ? "60 FPS" : "30 FPS"}
        </span>
      </Html>
    </group>
  );
}

/** A render device (graphics card or server rack). Click to choose where the clip renders. */
function Device({ kind, active, position, onSelect, instant }: {
  kind: Target;
  active: boolean;
  position: [number, number, number];
  onSelect: () => void;
  instant: boolean;
}) {
  const root = useRef<THREE.Group>(null);
  const beam = useRef<THREE.MeshBasicMaterial>(null);
  const [hover, setHover] = useState(false);
  useFrame((_, dt) => {
    const level = active ? 0.9 : hover ? 0.45 : 0.08;
    root.current?.traverse((obj) => {
      if (!obj.userData.glow) return;
      const m = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = approach(m.emissiveIntensity, level, dt, instant);
    });
    if (beam.current) beam.current.opacity = approach(beam.current.opacity, active ? 0.55 : 0, dt, instant);
  });
  return (
    <group
      ref={root}
      position={position}
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
      onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { setHover(false); document.body.style.cursor = ""; }}
    >
      <mesh position={[0, 0.62, 0]}>
        <cylinderGeometry args={[0.018, 0.018, 1.0, 8]} />
        <meshBasicMaterial ref={beam} color={LAVENDER} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      {kind === "local" ? (
        <group rotation={[0.35, 0.25, 0]}>
          <RoundedBox args={[1.25, 0.16, 0.6]} radius={0.04}>
            <meshStandardMaterial color="#1d1a24" metalness={0.6} roughness={0.35} />
          </RoundedBox>
          {[-0.3, 0.3].map((x) => (
            <mesh key={x} position={[x, 0.085, 0]} userData={{ glow: true }}>
              <cylinderGeometry args={[0.2, 0.2, 0.02, 32]} />
              <meshStandardMaterial color="#2b2535" emissive={LAVENDER} emissiveIntensity={0.12} />
            </mesh>
          ))}
          <mesh position={[0, 0.02, 0.305]} userData={{ glow: true }}>
            <boxGeometry args={[1.1, 0.03, 0.01]} />
            <meshStandardMaterial color="#2b2535" emissive={LAVENDER} emissiveIntensity={0.12} />
          </mesh>
        </group>
      ) : (
        <group rotation={[0.2, -0.3, 0]}>
          {[0, 1, 2].map((i) => (
            <group key={i} position={[0, i * 0.24 - 0.2, 0]}>
              <RoundedBox args={[0.92, 0.2, 0.62]} radius={0.03}>
                <meshStandardMaterial color="#1d1a24" metalness={0.6} roughness={0.35} />
              </RoundedBox>
              <mesh position={[-0.18, 0, 0.315]} userData={{ glow: true }}>
                <boxGeometry args={[0.42, 0.035, 0.01]} />
                <meshStandardMaterial color="#2b2535" emissive={CYAN} emissiveIntensity={0.12} />
              </mesh>
            </group>
          ))}
        </group>
      )}
      <Html position={[0, -0.52, 0]} center>
        <button
          type="button"
          onClick={onSelect}
          className={`rounded-full border px-3 py-1 font-mono text-[11px] tracking-[0.08em] whitespace-nowrap uppercase backdrop-blur transition ${active ? "border-[#d5b4ff]/70 bg-[#d5b4ff] text-[#201329]" : "border-white/15 bg-black/55 text-white/80 hover:text-white"}`}
        >
          {kind === "local" ? "Your GPU" : "Cloud GPU"}
        </button>
      </Html>
    </group>
  );
}

/** The finished MP4 plus the four checks that gate the download. */
function ExportBlock({ visible, instant }: { visible: boolean; instant: boolean }) {
  const group = useRef<THREE.Group>(null);
  const [shown, setShown] = useState(0);
  useFrame((state, dt) => {
    const g = group.current;
    if (!g) return;
    const s = approach(g.scale.x, visible ? 1 : 0.0001, dt, instant, 7);
    g.scale.setScalar(Math.max(0.0001, s));
    if (!instant && visible) g.rotation.y = Math.sin(state.clock.elapsedTime * 0.6) * 0.18;
    const next = visible ? 1 : 0;
    if (next !== shown) setShown(next);
  });
  return (
    <group ref={group} position={[0, 0.05, 0.6]} scale={0.0001}>
      <RoundedBox args={[1.5, 1.0, 0.32]} radius={0.08}>
        <meshStandardMaterial color="#231d2d" metalness={0.5} roughness={0.3} emissive={LAVENDER} emissiveIntensity={0.08} />
      </RoundedBox>
      <Html position={[0, 0, 0.2]} center transform distanceFactor={4.2}>
        <div className="pointer-events-none text-center font-mono text-white">
          <div className="text-[22px] font-semibold tracking-[0.06em]">MP4</div>
          <div className="text-[11px] text-white/70">H.264 · 60 FPS</div>
        </div>
      </Html>
      {shown > 0 && (
        <Html position={[1.35, 0, 0]} center>
          <ul className="pointer-events-none flex flex-col gap-1.5 font-mono text-[11px] whitespace-nowrap text-white">
            {["Frame count", "Frame timing", "Dimensions", "Audio tracks"].map((check) => (
              <li key={check} className="flex items-center gap-1.5 rounded-full border border-[#d5b4ff]/40 bg-black/60 px-2.5 py-1 backdrop-blur">
                <span className="text-[#d5b4ff]">✓</span> {check}
              </li>
            ))}
          </ul>
        </Html>
      )}
    </group>
  );
}

let haloCache: THREE.Texture | null = null;
/** Soft rounded glow, shared by every panel. */
function haloTexture() {
  if (haloCache) return haloCache;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 128, 30, 128, 128, 128);
  g.addColorStop(0, "rgba(255,255,255,0.9)");
  g.addColorStop(0.45, "rgba(255,255,255,0.35)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  haloCache = new THREE.CanvasTexture(canvas);
  return haloCache;
}

function makeGrid(cells: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 288;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "rgba(213,180,255,0.75)";
  ctx.lineWidth = 1;
  const cols = cells, rows = Math.round((cells * 9) / 16);
  for (let i = 1; i < cols; i++) { const x = Math.round((i / cols) * 512) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 288); ctx.stroke(); }
  for (let j = 1; j < rows; j++) { const y = Math.round((j / rows) * 288) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke(); }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function Pipeline({ step, target, output, reducedMotion: instant, onTarget }: SceneProps) {
  const base = useTexture("/gameplay/after-midnight.webp");
  // Three crops of one capture, panned like a moving camera: A, B and the true midpoint between them.
  const [texA, texM, texB] = useMemo(
    () =>
      [0.02, 0.07, 0.12].map((offset) => {
        const t = base.clone();
        t.colorSpace = THREE.SRGBColorSpace;
        t.repeat.set(0.86, 0.86);
        t.offset.set(offset, 0.07);
        t.needsUpdate = true;
        return t;
      }),
    [base],
  );
  const grids = useMemo(() => ({ 0: makeGrid(16), 1440: makeGrid(26), 2160: makeGrid(38) }), []);

  // Poses per step: 0 capture, 1 read motion, 2 interpolate, 3 upscale, 4 verify & export.
  const side = step >= 3 ? 0.42 : 1;
  const exporting = step === 4;
  const poseA: Pose = exporting
    ? { x: -0.25, y: 0.05, z: 0.1, ry: 0, s: 0.24, o: 0 }
    : { x: -1.45 * side - (step >= 3 ? 1.35 : 0), y: 0.05, z: step >= 3 ? -0.9 : 0, ry: 0.22, s: step >= 3 ? 0.62 : 1, o: step >= 3 ? 0.35 : 1 };
  const poseB: Pose = exporting
    ? { x: 0.25, y: 0.05, z: 0.1, ry: 0, s: 0.24, o: 0 }
    : { x: 1.45 * side + (step >= 3 ? 1.35 : 0), y: 0.05, z: step >= 3 ? -0.9 : 0, ry: -0.22, s: step >= 3 ? 0.62 : 1, o: step >= 3 ? 0.35 : 1 };
  const outScale = output === 2160 ? 1.3 : output === 1440 ? 1.17 : 1.02;
  const poseM: Pose = exporting
    ? { x: 0, y: 0.05, z: 0.2, ry: 0, s: 0.3, o: 0 }
    : step >= 3
      ? { x: 0, y: 0.32, z: 0.55, ry: 0, s: outScale, o: 1 }
      : step === 2
        ? { x: 0, y: 0.05, z: 0.35, ry: 0, s: 0.86, o: 1 }
        : { x: 0, y: 0.05, z: -0.6, ry: 0, s: 0.0001, o: 0 };

  const resolution = output === 2160 ? "3840 × 2160" : output === 1440 ? "2560 × 1440" : "Original size";

  return (
    <>
      <ambientLight intensity={0.55} />
      <directionalLight position={[3, 5, 4]} intensity={1.4} />
      <pointLight position={[-4, -1, 3]} intensity={18} color={LAVENDER} />
      <pointLight position={[4, -1, 3]} intensity={12} color={CYAN} />

      <FramePanel texture={texA} pose={poseA} instant={instant} />
      <FramePanel texture={texB} pose={poseB} instant={instant} />
      <FramePanel texture={texM} pose={poseM} glow={step === 2 ? 0.5 : step === 3 ? 0.32 : 0} instant={instant} grid={grids[output]} gridOpacity={step === 3 ? 0.55 : 0} />

      {step <= 1 && (
        <>
          <Html position={[-1.45, 0.95, 0.2]} center>
            <span className="pointer-events-none rounded-full bg-black/55 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap text-white backdrop-blur">Frame A</span>
          </Html>
          <Html position={[1.45, 0.95, 0.2]} center>
            <span className="pointer-events-none rounded-full bg-black/55 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap text-white backdrop-blur">Frame B</span>
          </Html>
        </>
      )}
      {step === 2 && (
        <Html position={[0, 0.82, 0.5]} center>
          <span className="pointer-events-none rounded-full bg-[#d5b4ff] px-2.5 py-1 font-mono text-[11px] font-semibold whitespace-nowrap text-[#201329]">New frame · halfway</span>
        </Html>
      )}
      {step === 3 && (
        <Html position={[0, 0.32 + (H * outScale) / 2 + 0.24, 0.7]} center>
          <span className="pointer-events-none rounded-full bg-[#d5b4ff] px-2.5 py-1 font-mono text-[11px] font-semibold whitespace-nowrap text-[#201329]">{resolution}</span>
        </Html>
      )}

      {step <= 2 && <MotionFlow visible={step === 1} instant={instant} />}
      <Timeline doubled={step >= 2} instant={instant} />
      <ExportBlock visible={exporting} instant={instant} />

      <Device kind="local" active={target === "local"} position={[-2.15, -2.15, 0.5]} onSelect={() => onTarget("local")} instant={instant} />
      <Device kind="cloud" active={target === "cloud"} position={[2.15, -2.15, 0.5]} onSelect={() => onTarget("cloud")} instant={instant} />
    </>
  );
}

export default function PipelineScene(props: SceneProps) {
  return (
    <Canvas
      camera={{ position: [0, -0.1, 7.7], fov: 38 }}
      frameloop={props.paused ? "never" : "always"}
      dpr={[1, 1.75]}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={() => props.onReady?.()}
      style={{ touchAction: "pan-y" }}
    >
      <Pipeline {...props} />
      <OrbitControls
        enableZoom={false}
        enablePan={false}
        enableDamping
        minPolarAngle={1.2}
        maxPolarAngle={1.75}
        minAzimuthAngle={-0.45}
        maxAzimuthAngle={0.45}
        target={[0, -0.55, 0]}
      />
    </Canvas>
  );
}
