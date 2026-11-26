"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { MathUtils, NoToneMapping, OrthographicCamera, Vector3 } from "three";
import { deckLift } from "./levitation";
import { Environment } from "./Environment";
import { AgentField, type OverlayRefs } from "./AgentField";
import { landscapeWorld, portraitWorld, type LabWorld } from "./world";

export interface CameraInput {
  x: number;
  y: number;
  panX: number;
  panY: number;
}
interface SceneProps {
  nodes: OverlayRefs;
  labels: OverlayRefs;
  hovered: RefObject<string | null>;
  input: RefObject<CameraInput>;
  zoom: number;
  animated: boolean;
  hidden: boolean;
  drawRef: RefObject<() => void>;
  onRecovery: (id: string | null) => void;
  onReady: () => void;
  onFailure: () => void;
}

function Rig({
  input,
  labels,
  zoom,
  animated,
  onReady,
  onFailure,
  world,
  clock,
  drawRef,
}: SceneProps & { world: LabWorld; clock: RefObject<number> }) {
  const { gl, invalidate } = useThree();
  const v = useMemo(() => new Vector3(), []);
  useEffect(() => invalidate(), [zoom, invalidate]);
  const view = useRef({ x: 0, y: 0, z: 1 });
  useEffect(() => {
    drawRef.current = invalidate;
    const canvas = gl.domElement;
    const lost = (event: Event) => {
      event.preventDefault();
      onFailure();
    };
    canvas.addEventListener("webglcontextlost", lost);
    onReady();
    return () => {
      drawRef.current = () => {};
      canvas.removeEventListener("webglcontextlost", lost);
    };
  }, [gl, onReady, onFailure, drawRef, invalidate]);
  useFrame(({ size, camera }, delta) => {
    const cam = camera as OrthographicCamera,
      state = view.current;
    const fit = Math.min(
      size.width / (world === portraitWorld ? 16 : 29.2),
      size.height / (world === portraitWorld ? 27 : 17.2),
    );
    const damping = Math.min(delta, 0.1);
    state.z = MathUtils.damp(state.z, zoom, 12, damping);
    const scale = fit * state.z;
    const targetX = input.current.panX / scale + (animated ? input.current.x * 0.18 : 0);
    const targetY = input.current.panY / scale + (animated ? input.current.y * 0.13 : 0);
    state.x = MathUtils.damp(state.x, targetX, 12, damping);
    state.y = MathUtils.damp(state.y, targetY, 12, damping);
    if (
      !animated &&
      Math.max(Math.abs(state.z - zoom), Math.abs(state.x - targetX), Math.abs(state.y - targetY)) > 0.0005
    )
      invalidate();
    // Translate along the camera's right/up axes so all projected hit targets follow the art.
    const tx = -state.x * Math.SQRT1_2 - state.y * 0.4036;
    const ty = (world === portraitWorld ? 0.9 : 0.58) + state.y * 0.8211;
    const tz = state.x * Math.SQRT1_2 - state.y * 0.4036;
    cam.position.set(tx + 15, ty + 14.75, tz + 15);
    cam.lookAt(tx, ty, tz);
    cam.zoom = scale;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    for (const zone of world.zones) {
      const label = labels.current.get(zone.id);
      if (!label) continue;
      const lift = deckLift(zone.id, clock.current);
      v.set(zone.position[0] + zone.width * 0.41, lift - 0.77, zone.position[2] + zone.depth * 0.41);
      if (zone.id === "evaluation" && world === landscapeWorld)
        v.set(zone.position[0] + zone.width * 0.49, lift - 0.37, zone.position[2] - zone.depth * 0.5);
      v.project(cam);
      label.style.transform =
        "translate3d(" +
        (((v.x + 1) * size.width) / 2).toFixed(1) +
        "px," +
        (((1 - v.y) * size.height) / 2).toFixed(1) +
        "px,0)";
    }
  }, -1);
  return null;
}

function LabContent(props: SceneProps) {
  const clock = useRef(0);
  useFrame((_, delta) => {
    if (props.animated) clock.current += Math.min(delta, 0.1);
  }, -2);
  const portrait = useThree((state) => state.size.width / state.size.height < 0.92);
  const world = portrait ? portraitWorld : landscapeWorld;
  return (
    <>
      <Rig {...props} world={world} clock={clock} />
      <Environment animated={props.animated} world={world} clock={clock} />
      <AgentField
        nodes={props.nodes}
        hovered={props.hovered}
        animated={props.animated}
        agents={world.agents}
        clock={clock}
        onRecovery={props.onRecovery}
      />
    </>
  );
}

export default function Scene(props: SceneProps) {
  return (
    <Canvas
      orthographic
      flat
      shadows="percentage"
      frameloop={props.hidden ? "never" : props.animated ? "always" : "demand"}
      dpr={[1, 1.65]}
      camera={{ position: [15, 15.33, 15], near: 0.1, far: 150, zoom: 36 }}
      gl={{ alpha: true, antialias: true, powerPreference: "low-power", toneMapping: NoToneMapping }}
    >
      <LabContent {...props} />
      <hemisphereLight args={["#eaf2ff", "#69748a", 1.58]} />
      <directionalLight
        position={[-6, 14, 5]}
        intensity={2.6}
        color="#fff4dc"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-15}
        shadow-camera-right={15}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
        shadow-normalBias={0.018}
        shadow-bias={-0.00025}
      />
      <directionalLight position={[4, 7, -9]} intensity={1.7} color="#c3d9ed" />
    </Canvas>
  );
}
