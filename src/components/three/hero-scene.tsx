"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, RoundedBox, useTexture } from "@react-three/drei";
import * as THREE from "three";
import { createDisplayPair } from "./frame-textures";
import { OrbitWorker } from "./orbit-workers";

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
  compact: boolean;
}

const SILVER = { color: "#e3e8f0", metalness: 1, roughness: 0.26 } as const;
const GRAPHITE = { color: "#817287", metalness: 0.7, roughness: 0.35 } as const;

const OFFSETS = [0.07, 0.27, 0.48, 0.66, 0.86];
type Displays = ReturnType<typeof createDisplayPair>;

// Keep the backs of the panels solid while the scan line reveals the restored frame.
function TravelingPanel({ curve, pair, offset, animate }: {
  curve: THREE.CatmullRomCurve3; pair: Displays; offset: number; animate: boolean;
}) {
  const panel = useRef<THREE.Group>(null);
  const progress = useRef(offset);
  const screen = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({
    degraded: { value: pair.source }, clean: { value: pair.output }, wipe: { value: 0 },
  }), [pair]);
  useFrame((_, delta) => {
    if (!panel.current || !screen.current) return;
    if (animate) progress.current = (progress.current + Math.min(delta, 0.1) / 19) % 1;
    const u = progress.current;
    curve.getPoint(u, panel.current.position);
    panel.current.rotation.set(-0.06, 0.26 * Math.cos(Math.PI * u), 0.06 * Math.sin(2 * Math.PI * u));
    const near = THREE.MathUtils.smoothstep(panel.current.position.z, -1.5, 1.7);
    panel.current.scale.setScalar(0.72 + near * 0.17);
    screen.current.uniforms.wipe.value = THREE.MathUtils.smoothstep(u, 0.44, 0.72) * 1.08 - 0.04;
  });
  return (
    <group ref={panel}>
      <RoundedBox args={[1.86, 1.21, 0.105]} radius={0.055} smoothness={2}>
        <meshStandardMaterial color="#75667f" metalness={0.78} roughness={0.27} />
      </RoundedBox>
      <mesh position-z={0.057}>
        <planeGeometry args={[1.79, 1.146]} />
        <shaderMaterial ref={screen} uniforms={uniforms} toneMapped={false}
          vertexShader={`varying vec2 vUv;
            void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`}
          fragmentShader={`uniform sampler2D degraded, clean;
            uniform float wipe;
            varying vec2 vUv;
            void main(){
              vec3 frame=mix(texture2D(clean,vUv).rgb,texture2D(degraded,vUv).rgb,smoothstep(wipe-.004,wipe+.004,vUv.x));
              float beam=1.0-smoothstep(.0,.018,abs(vUv.x-wipe));
              gl_FragColor=vec4(frame+beam*vec3(.9,.42,.7),1.);
              #include <colorspace_fragment>
            }`} />
      </mesh>
    </group>
  );
}

function Traversal({ left, right, animate }: { left: number; right: number; animate: boolean }) {
  const [drive, bend] = useTexture(["/gameplay/coastal-drive.webp", "/gameplay/coastal-bend.webp"]);
  const pairs = useMemo(() => [createDisplayPair(drive.image as HTMLImageElement, 1), createDisplayPair(bend.image as HTMLImageElement, 2)], [drive, bend]);
  useEffect(() => () => pairs.forEach(pair => {pair.source.dispose(); pair.output.dispose();}), [pairs]);
  const curve = useMemo(() => new THREE.CatmullRomCurve3([
    new THREE.Vector3(left, -1.08, 0), new THREE.Vector3(-3.6, -0.68, 0.25),
    new THREE.Vector3(-1.75, 0.29, -0.35), new THREE.Vector3(-0.68, 1.38, -1.18),
    new THREE.Vector3(1.38, 1.04, -0.75), new THREE.Vector3(1.60, -0.15, 0.75),
    new THREE.Vector3(0.34, -0.72, 1.55), new THREE.Vector3(1.76, -0.86, 0.7),
    new THREE.Vector3(3.45, 0.02, 0.24), new THREE.Vector3(right, 0.87, 0),
  ]), [left, right]);
  return (
    <group>
      <mesh><tubeGeometry args={[curve, 160, 0.009, 5, false]} /><meshBasicMaterial color="#d09aee" transparent opacity={0.55} /></mesh>
      {OFFSETS.map((offset, i) => <TravelingPanel key={offset} curve={curve} offset={offset} pair={pairs[i % 2]} animate={animate} />)}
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
          color="#a863df"
          emissive="#cd71df"
          emissiveIntensity={0.32}
          roughness={0.18}
          metalness={0.35}
          flatShading
        />
      </mesh>
      <mesh ref={cage}>
        <icosahedronGeometry args={[0.74, 1]} />
        <meshBasicMaterial color="#e7a5ef" wireframe transparent opacity={0.42} />
      </mesh>
      <pointLight ref={glow} color="#f8b6e4" intensity={7} distance={6} decay={2} />

      {/* Glass shell */}
      <mesh renderOrder={3}>
        <sphereGeometry args={[0.93, 40, 32]} />
        <meshPhysicalMaterial
          color="#eaf5ff"
          transparent
          opacity={0.09}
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
          {/* Orbital marker */}
          <mesh position={[1.42, 0, 0]}>
            <sphereGeometry args={[0.062, 24, 24]} />
            <meshStandardMaterial color="#ffb4cf" emissive="#ffb4cf" emissiveIntensity={0.7} roughness={0.3} />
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
            <meshBasicMaterial color="#f39bc4" toneMapped={false} />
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
            <meshBasicMaterial color="#a863df" toneMapped={false} />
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

function Scene({ animate, pointer, compact }: SceneProps) {
  const rig = useRef<THREE.Group>(null);
  const viewport = useThree((state) => state.viewport);
  const invalidate = useThree((state) => state.invalidate);

  const size = useThree(state => state.size);
  const wide = !compact && size.width >= 1024;
  const fit = Math.min(1.06, viewport.width / 7.45);
  const center = wide ? Math.min(viewport.width * 0.23, 3.95) : 0;
  const reach = viewport.width * 0.62 + 2.2;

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

      <group ref={rig} scale={fit} position={[center, 0.11, 0]}>
        <Core animate={animate} />
        <Traversal left={(-reach - center) / fit} right={(reach - center) / fit} animate={animate} />
        <group position={[-1.68, -1.64, 1.15]} scale={0.86}><OrbitWorker analyst animate={animate} /></group>
        <group position={[1.83, 0.83, -0.57]} scale={0.69}><OrbitWorker animate={animate} /></group>
      </group>

      {/* Studio lighting baked into a small environment map: no HDR download. */}
      <Environment resolution={256} frames={1}>
        <color attach="background" args={["#d7e0ec"]} />
        <Lightformer form="rect" intensity={3.2} color="#ffffff" position={[0, 6, 2]} rotation-x={Math.PI / 2} scale={[12, 8, 1]} />
        <Lightformer form="rect" intensity={2.2} color="#ffffff" position={[-6, 1, 3]} rotation-y={Math.PI / 2.4} scale={[7, 7, 1]} />
        <Lightformer form="rect" intensity={2.4} color="#ab80d9" position={[6, 0.5, 1]} rotation-y={-Math.PI / 2.2} scale={[5, 6, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#f8b6e4" position={[0, -4, 3]} rotation-x={-Math.PI / 2} scale={[8, 4, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#1e293b" position={[0, 1, -7]} scale={[16, 9, 1]} />
      </Environment>
    </>
  );
}

export interface HeroSceneProps {
  /** Pause rendering entirely (e.g. while scrolled out of view). */
  paused: boolean;
  reducedMotion: boolean;
  compact: boolean;
  onReady: () => void;
  onContextLost: () => void;
}

export default function HeroScene({ paused, reducedMotion, compact, onReady, onContextLost }: HeroSceneProps) {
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
      dpr={[1, compact ? 1.25 : 1.75]}
      camera={{ position: [0, 0.5, 10.9], fov: 31, near: 0.1, far: 60 }}
      gl={{ antialias: true, alpha: true, powerPreference: compact ? "default" : "high-performance" }}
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
      <Scene animate={animate} pointer={pointer} compact={compact} />
    </Canvas>
  );
}
