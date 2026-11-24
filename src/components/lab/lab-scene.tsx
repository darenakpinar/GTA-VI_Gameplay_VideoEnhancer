"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { CanvasTexture, MathUtils, SRGBColorSpace, type Group, type OrthographicCamera } from "three";
import { LAB_STATIONS } from "./stations";

type Triple = [number, number, number];
type StationSpec = (typeof LAB_STATIONS)[number];

const DECK = "#263347";
const PANEL = "#202e3e";
const DARK = "#101826";
const STEEL = "#7890a4";
const SHELL = "#ccd8e1";

function Block({ size, at = [0, 0, 0], color, glow = 0 }: { size: Triple; at?: Triple; color: string; glow?: number }) {
  return (
    <mesh position={at}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} emissive={color} emissiveIntensity={glow} roughness={0.57} metalness={0.22} />
    </mesh>
  );
}

function Robot({ color, selected, motion }: { color: string; selected: boolean; motion: number }) {
  const head = useRef<Group>(null);
  const arm = useRef<Group>(null);
  const progress = useRef(0);
  useFrame((_, delta) => {
    if (!motion) return;
    const t = progress.current += Math.min(delta, 0.05) * motion;
    if (head.current) head.current.rotation.z = Math.sin(t * 2.1) * 0.09 * motion;
    if (arm.current) arm.current.rotation.x = -0.56 + Math.sin(t * 3.6) * 0.38 * motion;
  });

  return (
    <group position={[-1.08, 0.08, 0.41]} rotation={[0, Math.PI * 0.24, 0]}>
      <mesh position={[0, 0.011, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.49, 18]} />
        <meshBasicMaterial color="#0c1320" transparent opacity={0.6} />
      </mesh>
      <Block size={[0.21, 0.16, 0.33]} at={[-0.16, 0.08, 0.04]} color={STEEL} />
      <Block size={[0.21, 0.16, 0.33]} at={[0.16, 0.08, 0.04]} color={STEEL} />
      <Block size={[0.43, 0.41, 0.29]} at={[0, 0.35, 0]} color={SHELL} />
      <Block size={[0.27, 0.17, 0.035]} at={[0, 0.37, 0.158]} color={PANEL} />
      <Block size={[0.15, 0.035, 0.022]} at={[0, 0.37, 0.184]} color={color} glow={selected ? 0.75 : 0.2} />
      <Block size={[0.35, 0.17, 0.16]} at={[0, 0.38, -0.2]} color={PANEL} />
      <Block size={[0.15, 0.14, 0.14]} at={[0, 0.61, 0]} color={STEEL} />
      <group ref={head} position={[0, 0.79, 0.02]}>
        <Block size={[0.56, 0.27, 0.36]} color={SHELL} />
        <Block size={[0.48, 0.16, 0.035]} at={[0, 0, 0.19]} color={DARK} />
        <Block size={[0.09, 0.047, 0.016]} at={[-0.1, 0.01, 0.214]} color={color} glow={selected ? 0.9 : 0.28} />
        <Block size={[0.09, 0.047, 0.016]} at={[0.1, 0.01, 0.214]} color={color} glow={selected ? 0.9 : 0.28} />
        <Block size={[0.035, 0.17, 0.03]} at={[-0.16, 0.17, -0.08]} color={STEEL} />
        <Block size={[0.075, 0.06, 0.075]} at={[-0.16, 0.267, -0.08]} color={color} glow={0.4} />
      </group>
      <Block size={[0.13, 0.31, 0.15]} at={[-0.31, 0.37, 0.035]} color={STEEL} />
      <group ref={arm} position={[0.31, 0.49, 0.035]} rotation={[-0.56, 0, -0.2]}>
        <Block size={[0.13, 0.29, 0.14]} at={[0, -0.115, 0]} color={STEEL} />
        <Block size={[0.13, 0.12, 0.16]} at={[0, -0.26, 0.022]} color={SHELL} />
      </group>
    </group>
  );
}

function Screen({ color, level }: { color: string; level: number }) {
  return (
    <group>
      <Block size={[0.91, 0.64, 0.11]} color={STEEL} />
      <Block size={[0.82, 0.55, 0.02]} at={[0, 0, 0.064]} color={DARK} />
      <Block size={[0.51, 0.036, 0.018]} at={[-0.089, 0.17, 0.08]} color={color} glow={0.48} />
      {[0.26, 0.48, 0.38, level].map((height, index) => (
        <Block key={index} size={[0.088, height * 0.51, 0.018]} at={[-0.235 + index * 0.155, -0.172 + height * 0.25, 0.08]} color={color} glow={0.21 + index * 0.1} />
      ))}
    </group>
  );
}

function Equipment({ stage, color, selected, motion }: { stage: number; color: string; selected: boolean; motion: number }) {
  const movingPart = useRef<Group>(null);
  const progress = useRef(0);
  useFrame((_, delta) => {
    if (!movingPart.current || !motion) return;
    const t = progress.current += Math.min(delta, 0.05) * motion;
    if (stage === 0) movingPart.current.position.z = 0.16 + Math.sin(t * 2.1) * 0.18 * motion;
    else if (stage === 1) movingPart.current.rotation.z = t * 0.9;
    else if (stage === 2) movingPart.current.position.z = 0.13 + Math.sin(t * 2.6) * 0.19 * motion;
    else movingPart.current.position.x = 0.36 + Math.sin(t * 2.8) * 0.24 * motion;
  });

  if (stage === 0) {
    return (
      <group>
        {[-0.52, 0, 0.52].map((x, index) => (
          <group key={x} position={[x, 0.35, -0.2 + index * 0.045]} rotation={[0, -0.12, -0.13 + index * 0.08]}>
            <Block size={[0.43, 0.63, 0.09]} color={STEEL} />
            <Block size={[0.34, 0.48, 0.02]} at={[0, 0.025, 0.052]} color={DARK} />
            <Block size={[0.22, 0.17, 0.015]} at={[0, 0.09, 0.069]} color={color} glow={0.43} />
            <Block size={[0.21, 0.032, 0.015]} at={[0, -0.09, 0.069]} color={color} glow={0.16} />
          </group>
        ))}
        <Block size={[1.37, 0.05, 0.33]} at={[0, 0.07, 0.22]} color={PANEL} />
        <group ref={movingPart} position={[0, 0.125, 0.16]}>
          <Block size={[0.36, 0.08, 0.22]} color={color} glow={0.72} />
        </group>
      </group>
    );
  }

  if (stage === 1) {
    return (
      <group>
        {[-0.45, 0.45].map((x) => (
          <group position={[x, 0, -0.14]} key={x}>
            <Block size={[0.64, 0.87, 0.44]} at={[0, 0.465, 0]} color={PANEL} />
            <Block size={[0.53, 0.74, 0.026]} at={[0, 0.465, 0.23]} color={DARK} />
            {[0.23, 0.38, 0.53, 0.68].map((y) => (
              <group key={y} position={[0, y, 0.252]}>
                <Block size={[0.37, 0.058, 0.032]} color={STEEL} />
                <Block size={[0.087, 0.031, 0.017]} at={[0.09, 0, 0.022]} color={color} glow={selected ? 0.85 : 0.3} />
              </group>
            ))}
          </group>
        ))}
        <group ref={movingPart} position={[0, 0.47, 0.26]}>
          <mesh>
            <torusGeometry args={[0.169, 0.026, 5, 18, Math.PI * 1.56]} />
            <meshBasicMaterial color={color} />
          </mesh>
        </group>
      </group>
    );
  }

  if (stage === 2) {
    return (
      <group>
        <Block size={[1.5, 0.18, 0.63]} at={[0, 0.1, 0.1]} color={PANEL} />
        {[-0.47, 0, 0.47].map((x, index) => (
          <group key={x} position={[x, 0.2, 0]}>
            <Block size={[0.045, 0.02, 0.44]} at={[0, 0, 0.12]} color={DARK} />
            <group ref={index === 1 ? movingPart : null} position={[0, 0.032, 0.08 + index * 0.065]}>
              <Block size={[0.19, 0.06, 0.13]} color={color} glow={0.51} />
            </group>
          </group>
        ))}
        <group position={[0, 0.49, -0.22]}><Screen color={color} level={0.57} /></group>
      </group>
    );
  }

  return (
    <group>
      <group position={[0, 0.49, -0.16]} rotation={[0, -0.18, 0]}>
        <Screen color={color} level={0.78} />
      </group>
      <Block size={[1.28, 0.1, 0.35]} at={[0, 0.08, 0.19]} color={PANEL} />
      <Block size={[0.98, 0.024, 0.06]} at={[0, 0.14, 0.19]} color={DARK} />
      <group ref={movingPart} position={[0.36, 0.16, 0.19]}>
        <Block size={[0.063, 0.037, 0.075]} color={color} glow={0.79} />
      </group>
    </group>
  );
}

function PlateLabel({ label, color }: { label: string; color: string }) {
  const map = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 64;
    const draw = canvas.getContext("2d");
    if (draw) {
      draw.fillStyle = "#111a27";
      draw.fillRect(0, 0, canvas.width, canvas.height);
      draw.fillStyle = color;
      draw.fillRect(0, 58, 384, 6);
      draw.font = "600 32px system-ui, sans-serif";
      draw.textAlign = "center";
      draw.textBaseline = "middle";
      draw.fillText(label, 192, 31);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }, [color, label]);

  useEffect(() => () => map.dispose(), [map]);

  return (
    <mesh position={[0, 0.108, 1.29]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[2.51, 0.42]} />
      <meshBasicMaterial map={map} />
    </mesh>
  );
}

function Station({ spec, stage, selected, animated }: { spec: StationSpec; stage: number; selected: boolean; animated: boolean }) {
  const [x, y, z] = spec.position;
  const motion = animated ? (selected ? 1 : 0.43) : 0;
  return (
    <group position={[x, y, z]}>
      <Block size={[4.54, 0.15, 3.48]} at={[0, 0.009, 0]} color={selected ? "#384960" : DECK} />
      <Block size={[4.31, 0.026, 3.23]} at={[0, 0.086, 0]} color={selected ? "#29394c" : "#222f41"} />
      <Block size={[4.39, 0.033, 0.045]} at={[0, 0.102, -1.64]} color={spec.color} glow={selected ? 0.85 : 0.23} />
      <Block size={[4.39, 0.033, 0.045]} at={[0, 0.102, 1.64]} color={spec.color} glow={selected ? 0.85 : 0.23} />
      <Block size={[0.045, 0.033, 3.25]} at={[-2.17, 0.102, 0]} color={spec.color} glow={selected ? 0.85 : 0.23} />
      <Block size={[0.045, 0.033, 3.25]} at={[2.17, 0.102, 0]} color={spec.color} glow={selected ? 0.85 : 0.23} />
      <Block size={[1.84, 0.1, 0.95]} at={[0.64, 0.57, -0.38]} color={STEEL} />
      <Block size={[1.58, 0.045, 0.81]} at={[0.64, 0.639, -0.38]} color={PANEL} />
      <Block size={[0.16, 0.46, 0.63]} at={[-0.01, 0.31, -0.38]} color={DARK} />
      <Block size={[0.16, 0.46, 0.63]} at={[1.29, 0.31, -0.38]} color={DARK} />
      <Block size={[1.48, 0.024, 0.026]} at={[0.64, 0.643, 0.094]} color={spec.color} glow={selected ? 0.77 : 0.2} />
      <group position={[0.64, 0.669, -0.38]}>
        <Equipment stage={stage} color={spec.color} selected={selected} motion={motion} />
      </group>
      <Robot color={spec.color} selected={selected} motion={motion} />
      <PlateLabel label={spec.label} color={spec.color} />
    </group>
  );
}

function CameraRig({ activeStage, animated }: { activeStage: number; animated: boolean }) {
  const cameraRef = useRef<OrthographicCamera>(null);
  const { width, height } = useThree((state) => state.size);
  const get = useThree((state) => state.get);
  const set = useThree((state) => state.set);
  const invalidate = useThree((state) => state.invalidate);
  const stage = LAB_STATIONS[activeStage] ?? LAB_STATIONS[0];
  const offset = useRef<Triple>([0, 0, 0]);
  const [x, , z] = stage.position;
  const verticalScale = Math.min(width / 14.8, height / 9.6);

  useLayoutEffect(() => {
    const camera = cameraRef.current;
    if (!camera) return;
    const fallback = get().camera;
    set({ camera });
    return () => set({ camera: fallback });
  }, [get, set]);

  useLayoutEffect(() => {
    const camera = cameraRef.current;
    if (!camera) return;
    camera.updateProjectionMatrix();
    if (!animated) {
      camera.position.set(8.7 + x * 0.115, 13, 17 + z * 0.115);
      camera.lookAt(x * 0.115, -0.1, z * 0.115);
      offset.current = [x * 0.115, 0, z * 0.115];
    }
    invalidate();
  }, [animated, height, invalidate, verticalScale, width, x, z]);

  useFrame((_, dt) => {
    const camera = cameraRef.current;
    if (!animated || !camera) return;
    const elapsed = Math.min(dt, 0.05);
    offset.current[0] = MathUtils.damp(offset.current[0], x * 0.115, 4.3, elapsed);
    offset.current[2] = MathUtils.damp(offset.current[2], z * 0.115, 4.3, elapsed);
    const [offsetX, , offsetZ] = offset.current;
    camera.position.set(8.7 + offsetX, 13, 17 + offsetZ);
    camera.lookAt(offsetX, -0.1, offsetZ);
  });

  return (
    <orthographicCamera
      ref={cameraRef}
      left={-width / 2}
      right={width / 2}
      top={height / 2}
      bottom={-height / 2}
      near={0.1}
      far={100}
      zoom={verticalScale}
      position={[8.7, 13, 17]}
    />
  );
}

export default function LabScene({ activeStage, animated, onReady, onFailure }: { activeStage: number; animated: boolean; onReady: () => void; onFailure: () => void }) {
  return (
    <Canvas
      dpr={[1, 1.35]}
      frameloop={animated ? "always" : "demand"}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener("webglcontextlost", onFailure, { once: true });
        onReady();
      }}
    >
      <CameraRig activeStage={activeStage} animated={animated} />
      <ambientLight intensity={1.27} />
      <directionalLight color="#d8eaff" intensity={2.1} position={[4, 7, 5]} />
      <directionalLight color="#9dacff" intensity={0.78} position={[-6, 3, -4]} />
      <pointLight color="#88a8ff" intensity={14} distance={14} position={[-4, 1.7, 3]} />

      <mesh position={[0, -0.43, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[1, 0.82, 1]}>
        <circleGeometry args={[7.45, 48]} />
        <meshBasicMaterial color="#0a0e15" transparent opacity={0.58} />
      </mesh>
      <Block size={[9.95, 0.33, 7.93]} at={[0, -0.237, 0]} color={PANEL} />
      <Block size={[9.93, 0.066, 7.91]} at={[0, -0.061, 0]} color={DARK} />
      <Block size={[9.55, 0.027, 0.027]} at={[0, -0.085, 3.97]} color="#4a6787" glow={0.37} />
      <Block size={[0.027, 0.027, 7.7]} at={[4.978, -0.085, 0]} color="#4a6787" glow={0.37} />
      <Block size={[8.9, 0.018, 0.058]} at={[0, -0.015, 0]} color="#65778f" glow={0.26} />
      <Block size={[0.058, 0.018, 7.3]} at={[0, -0.015, 0]} color="#65778f" glow={0.26} />
      <Block size={[0.13, 0.024, 0.13]} at={[0, 0.005, 0]} color={LAB_STATIONS[activeStage]?.color ?? LAB_STATIONS[0].color} glow={0.55} />

      {LAB_STATIONS.map((spec, index) => (
        <Station key={spec.label} spec={spec} stage={index} selected={index === activeStage} animated={animated} />
      ))}
    </Canvas>
  );
}
