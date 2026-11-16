"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Environment, Float, Lightformer, RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { createFrameTexture, type FrameKind } from "./frame-textures";

/**
 * The hero artwork: an AI "processing core" with video frames passing through
 * it — blocky source frames on the left, clean output frames on the right.
 *
 * The canvas is transparent and ignores pointer events, so it sits on the page
 * background without a visible viewport and never blocks scrolling or clicks.
 */

interface SceneProps {
  /** Animate and react to the pointer. False renders a single still frame. */
  animate: boolean;
  pointer: React.RefObject<{ x: number; y: number }>;
}

const SILVER = { color: "#e3e8f0", metalness: 1, roughness: 0.26 } as const;
const GRAPHITE = { color: "#1f2937", metalness: 0.7, roughness: 0.35 } as const;

interface PanelSpec {
  kind: FrameKind;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
}

const PANELS: PanelSpec[] = [
  { kind: "source", position: [-2.2, 1.28, -1.6], rotation: [0.05, 0.52, 0.03], scale: 0.8 },
  { kind: "source", position: [-2.45, -0.5, -0.5], rotation: [-0.03, 0.46, -0.04], scale: 0.96 },
  { kind: "processing", position: [0.15, 1.72, -2.3], rotation: [0.06, 0.03, 0], scale: 0.98 },
  { kind: "output", position: [2.3, 0.62, 0.3], rotation: [0.02, -0.44, 0.03], scale: 1.16 },
  { kind: "output", position: [2.25, -1.3, -1.2], rotation: [-0.05, -0.5, -0.03], scale: 0.88 },
];

function Panel({ spec, texture, animate, seed }: { spec: PanelSpec; texture: THREE.Texture; animate: boolean; seed: number }) {
  return (
    <group position={spec.position} rotation={spec.rotation} scale={spec.scale}>
      <Float
        speed={animate ? 1.1 + seed * 0.22 : 0}
        rotationIntensity={0.12}
        floatIntensity={0.45}
        floatingRange={[-0.08, 0.08]}
      >
        {/* Glass slab */}
        <RoundedBox args={[1.98, 1.19, 0.05]} radius={0.07} smoothness={4}>
          <meshPhysicalMaterial
            color="#f4f9ff"
            transparent
            opacity={0.46}
            roughness={0.06}
            metalness={0}
            clearcoat={1}
            clearcoatRoughness={0.08}
            envMapIntensity={1.5}
          />
        </RoundedBox>
        {/* The frame itself, set just proud of the glass */}
        <mesh position={[0, 0, 0.031]} renderOrder={2}>
          <planeGeometry args={[1.8, 1.0125]} />
          <meshBasicMaterial map={texture} transparent toneMapped={false} />
        </mesh>
        {/* Brushed-metal foot, a small machined detail */}
        <mesh position={[0, -0.66, 0]}>
          <boxGeometry args={[0.42, 0.03, 0.09]} />
          <meshStandardMaterial {...SILVER} />
        </mesh>
      </Float>
    </group>
  );
}

function Ticks({ radius, count }: { radius: number; count: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const major = i % 6 === 0;
      dummy.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      dummy.rotation.set(0, -angle, 0);
      dummy.scale.set(major ? 2.2 : 1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [count, radius]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]}>
      <boxGeometry args={[0.07, 0.012, 0.012]} />
      <meshStandardMaterial {...GRAPHITE} />
    </instancedMesh>
  );
}

function Core({ animate }: { animate: boolean }) {
  const gem = useRef<THREE.Mesh>(null);
  const cage = useRef<THREE.Mesh>(null);
  const ringA = useRef<THREE.Group>(null);
  const ringB = useRef<THREE.Group>(null);
  const ringC = useRef<THREE.Group>(null);
  const glow = useRef<THREE.PointLight>(null);

  useFrame((state, delta) => {
    if (!animate) return;
    const t = state.clock.elapsedTime;
    if (gem.current) {
      gem.current.rotation.y += delta * 0.35;
      gem.current.rotation.x += delta * 0.12;
    }
    if (cage.current) {
      cage.current.rotation.y -= delta * 0.18;
      cage.current.rotation.z += delta * 0.07;
    }
    if (ringA.current) ringA.current.rotation.z += delta * 0.2;
    if (ringB.current) ringB.current.rotation.y -= delta * 0.14;
    if (ringC.current) ringC.current.rotation.z -= delta * 0.09;
    if (glow.current) glow.current.intensity = 7 + Math.sin(t * 1.4) * 1.6;
  });

  return (
    <group>
      {/* Illuminated internal structure */}
      <mesh ref={gem}>
        <icosahedronGeometry args={[0.46, 0]} />
        <meshStandardMaterial
          color="#2563eb"
          emissive="#0ea5e9"
          emissiveIntensity={0.32}
          roughness={0.18}
          metalness={0.35}
          flatShading
        />
      </mesh>
      <mesh ref={cage}>
        <icosahedronGeometry args={[0.74, 1]} />
        <meshBasicMaterial color="#0891b2" wireframe transparent opacity={0.42} />
      </mesh>
      <pointLight ref={glow} color="#22d3ee" intensity={7} distance={6} decay={2} />

      {/* Glass shell */}
      <mesh renderOrder={3}>
        <sphereGeometry args={[1.04, 64, 64]} />
        <meshPhysicalMaterial
          color="#eaf5ff"
          transparent
          opacity={0.2}
          roughness={0.02}
          metalness={0}
          clearcoat={1}
          clearcoatRoughness={0.04}
          envMapIntensity={2.2}
          depthWrite={false}
        />
      </mesh>

      {/* Gimbal rings */}
      <group rotation={[1.18, 0.32, 0]}>
        <group ref={ringA}>
          <mesh>
            <torusGeometry args={[1.42, 0.03, 24, 180]} />
            <meshStandardMaterial {...SILVER} />
          </mesh>
          {/* The single lime accent in the scene */}
          <mesh position={[1.42, 0, 0]}>
            <sphereGeometry args={[0.062, 24, 24]} />
            <meshStandardMaterial color="#b8ff3b" emissive="#b8ff3b" emissiveIntensity={0.7} roughness={0.3} />
          </mesh>
        </group>
      </group>

      <group rotation={[0.34, 0, -0.42]}>
        <group ref={ringB}>
          {/* Machined band */}
          <mesh>
            <cylinderGeometry args={[1.74, 1.74, 0.085, 160, 1, true]} />
            <meshStandardMaterial {...SILVER} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[1.745, 0.014, 12, 160, Math.PI * 0.62]} />
            <meshBasicMaterial color="#06b6d4" toneMapped={false} />
          </mesh>
        </group>
      </group>

      <group rotation={[1.42, -0.5, 0.2]}>
        <group ref={ringC}>
          <mesh>
            <torusGeometry args={[2.08, 0.011, 12, 200]} />
            <meshStandardMaterial {...GRAPHITE} />
          </mesh>
          <mesh>
            <torusGeometry args={[2.08, 0.02, 12, 80, Math.PI * 0.3]} />
            <meshBasicMaterial color="#2563eb" toneMapped={false} />
          </mesh>
        </group>
      </group>

      {/* Instrument ticks on the floor plane */}
      <group position={[0, -1.72, 0]}>
        <Ticks radius={2.42} count={72} />
      </group>
    </group>
  );
}

function DataPath({ animate }: { animate: boolean }) {
  const pulse = useRef<THREE.Mesh>(null);
  const curve = useMemo(
    () =>
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-2.45, -0.5, -0.5),
        new THREE.Vector3(-1.3, -0.18, 0.1),
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(1.25, 0.38, 0.32),
        new THREE.Vector3(2.3, 0.62, 0.3),
      ]),
    [],
  );
  const geometry = useMemo(() => new THREE.TubeGeometry(curve, 96, 0.007, 8, false), [curve]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame((state) => {
    if (!animate || !pulse.current) return;
    const u = (state.clock.elapsedTime * 0.16) % 1;
    pulse.current.position.copy(curve.getPointAt(u));
    const fade = Math.sin(u * Math.PI);
    pulse.current.scale.setScalar(0.6 + fade * 0.7);
  });

  return (
    <group>
      <mesh geometry={geometry}>
        <meshBasicMaterial color="#06b6d4" transparent opacity={0.45} toneMapped={false} />
      </mesh>
      <mesh ref={pulse} position={[-1.3, -0.18, 0.1]}>
        <sphereGeometry args={[0.045, 16, 16]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
    </group>
  );
}

function Scene({ animate, pointer }: SceneProps) {
  const rig = useRef<THREE.Group>(null);
  const viewport = useThree((state) => state.viewport);
  const invalidate = useThree((state) => state.invalidate);

  const textures = useMemo(
    () => ({
      source: createFrameTexture("source"),
      processing: createFrameTexture("processing"),
      output: createFrameTexture("output"),
    }),
    [],
  );
  useEffect(
    () => () => {
      Object.values(textures).forEach((texture) => texture.dispose());
    },
    [textures],
  );

  // Fit the composition to narrow canvases (mobile).
  const fit = Math.min(1, viewport.width / 7.5);

  useFrame((state, delta) => {
    const group = rig.current;
    if (!group || !animate) return;
    const t = state.clock.elapsedTime;
    const p = pointer.current;
    // Slow idle drift plus a gentle lean toward the cursor.
    group.rotation.y = THREE.MathUtils.damp(group.rotation.y, p.x * 0.24 + Math.sin(t * 0.22) * 0.07, 2.4, delta);
    group.rotation.x = THREE.MathUtils.damp(group.rotation.x, -p.y * 0.1 + Math.cos(t * 0.18) * 0.025, 2.4, delta);
    state.camera.position.x = THREE.MathUtils.damp(state.camera.position.x, p.x * 0.5, 1.8, delta);
    state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, 0.5 + p.y * 0.25, 1.8, delta);
    state.camera.lookAt(0, 0, 0);
  });

  // In still mode nothing drives the loop, so ask for a frame when layout changes.
  useEffect(() => {
    invalidate();
  }, [invalidate, fit, animate]);

  return (
    <>
      <ambientLight intensity={0.75} />
      <directionalLight position={[-4, 6, 5]} intensity={1.6} color="#ffffff" />
      <directionalLight position={[5, 2, -3]} intensity={0.7} color="#bfdbfe" />

      <group ref={rig} scale={fit} position={[0, 0.05, 0]}>
        <Core animate={animate} />
        <DataPath animate={animate} />
        {PANELS.map((spec, index) => (
          <Panel key={index} spec={spec} texture={textures[spec.kind]} animate={animate} seed={index} />
        ))}
      </group>

      <ContactShadows
        position={[0, -2.35 * fit, 0]}
        scale={13}
        blur={2.6}
        far={5}
        opacity={0.2}
        color="#1e3a8a"
        resolution={512}
        frames={animate ? Infinity : 2}
      />

      {/* Studio lighting baked into a small environment map: no HDR download. */}
      <Environment resolution={256} frames={1}>
        <color attach="background" args={["#d7e0ec"]} />
        <Lightformer form="rect" intensity={3.2} color="#ffffff" position={[0, 6, 2]} rotation-x={Math.PI / 2} scale={[12, 8, 1]} />
        <Lightformer form="rect" intensity={2.2} color="#ffffff" position={[-6, 1, 3]} rotation-y={Math.PI / 2.4} scale={[7, 7, 1]} />
        <Lightformer form="rect" intensity={2.4} color="#60a5fa" position={[6, 0.5, 1]} rotation-y={-Math.PI / 2.2} scale={[5, 6, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#22d3ee" position={[0, -4, 3]} rotation-x={-Math.PI / 2} scale={[8, 4, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#1e293b" position={[0, 1, -7]} scale={[16, 9, 1]} />
      </Environment>
    </>
  );
}

export interface HeroSceneProps {
  /** Pause rendering entirely (e.g. while scrolled out of view). */
  paused: boolean;
  reducedMotion: boolean;
  onReady: () => void;
  onContextLost: () => void;
}

export default function HeroScene({ paused, reducedMotion, onReady, onContextLost }: HeroSceneProps) {
  const pointer = useRef({ x: 0, y: 0 });

  // Window-level pointer tracking: the canvas itself never receives events.
  useEffect(() => {
    if (reducedMotion) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = -((event.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [reducedMotion]);

  const animate = !reducedMotion;

  return (
    <Canvas
      // "never" stops the loop off-screen; "demand" renders a still for reduced motion.
      frameloop={paused ? "never" : animate ? "always" : "demand"}
      dpr={[1, 1.75]}
      camera={{ position: [0, 0.5, 10.9], fov: 31, near: 0.1, far: 60 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      style={{ pointerEvents: "none" }}
      aria-hidden
      onCreated={({ gl, camera }) => {
        gl.setClearColor(0x000000, 0);
        gl.toneMapping = THREE.NeutralToneMapping;
        camera.lookAt(0, 0, 0);
        gl.domElement.addEventListener("webglcontextlost", onContextLost, { once: true });
        onReady();
      }}
    >
      <Scene animate={animate} pointer={pointer} />
    </Canvas>
  );
}
