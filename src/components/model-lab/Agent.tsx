import { Clone, useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { BoxGeometry, Group, SphereGeometry } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { AgentSpec, Point } from "./types";
import type { Pose } from "./useAgentBehavior";

export const agentShapes = {
  shell: new RoundedBoxGeometry(1, 1, 1, 3, 0.28),
  limb: new SphereGeometry(0.5, 14, 10),
  pixel: new BoxGeometry(),
};
type RigPart = {
  shape: keyof typeof agentShapes;
  at: Point;
  size: Point;
  color: string;
  mount?: "head" | "eye" | "left" | "right";
  when?: "cargo" | "sweat" | "scanner" | "eyes" | "headset";
  glow?: boolean;
};
export const rig: RigPart[] = [
  { shape: "limb", at: [-0.153, 0.121, 0.045], size: [0.235, 0.25, 0.3], color: "#171b20", mount: "left" },
  { shape: "limb", at: [0.153, 0.121, 0.045], size: [0.235, 0.25, 0.3], color: "#171b20", mount: "right" },
  { shape: "shell", at: [0, 0.36, 0], size: [0.45, 0.45, 0.36], color: "#24292d" },
  { shape: "limb", at: [-0.27, 0.36, 0.015], size: [0.16, 0.33, 0.18], color: "#262c30" },
  { shape: "limb", at: [0.27, 0.36, 0.015], size: [0.16, 0.33, 0.18], color: "#262c30" },
  { shape: "shell", at: [0, 0.785, 0], size: [0.79, 0.63, 0.575], color: "#24282d", mount: "head" },
  { shape: "shell", at: [0, 0.785, 0.202], size: [0.677, 0.485, 0.212], color: "#373e43", mount: "head" },
  { shape: "shell", at: [0, 0.786, 0.236], size: [0.657, 0.46, 0.19], color: "#0c1014", mount: "head" },
  {
    shape: "shell",
    at: [-0.132, 0.8, 0.336],
    size: [0.089, 0.107, 0.024],
    color: "#f0ffec",
    mount: "eye",
    when: "eyes",
    glow: true,
  },
  {
    shape: "shell",
    at: [0.132, 0.8, 0.336],
    size: [0.089, 0.107, 0.024],
    color: "#f0ffec",
    mount: "eye",
    when: "eyes",
    glow: true,
  },
  {
    shape: "limb",
    at: [0, 0.81, 0.334],
    size: [0.23, 0.22, 0.053],
    color: "#dcf7e6",
    mount: "eye",
    when: "scanner",
    glow: true,
  },
  {
    shape: "limb",
    at: [0.021, 0.81, 0.36],
    size: [0.107, 0.116, 0.025],
    color: "#1a2726",
    mount: "eye",
    when: "scanner",
  },
  {
    shape: "shell",
    at: [-0.375, 0.79, 0],
    size: [0.105, 0.265, 0.22],
    color: "#60705a",
    mount: "head",
    when: "headset",
  },
  {
    shape: "shell",
    at: [0.375, 0.79, 0],
    size: [0.105, 0.265, 0.22],
    color: "#60705a",
    mount: "head",
    when: "headset",
  },
  {
    shape: "pixel",
    at: [0.428, 0.8, 0.01],
    size: [0.011, 0.1, 0.041],
    color: "zone",
    mount: "head",
    when: "headset",
    glow: true,
  },
  { shape: "pixel", at: [-0.2, 1.126, -0.01], size: [0.029, 0.12, 0.029], color: "#51595a", mount: "head" },
  { shape: "limb", at: [-0.2, 1.2, -0.01], size: [0.082, 0.082, 0.082], color: "zone", mount: "head", glow: true },
  { shape: "shell", at: [0, 0.34, 0.32], size: [0.43, 0.29, 0.29], color: "#8c9e91", when: "cargo" },
  { shape: "pixel", at: [0, 0.34, 0.473], size: [0.21, 0.04, 0.012], color: "zone", when: "cargo", glow: true },
  {
    shape: "limb",
    at: [0.33, 0.83, 0.24],
    size: [0.08, 0.16, 0.08],
    color: "#a7dfed",
    when: "sweat",
    mount: "head",
    glow: true,
  },
];

export function wearsPart(agent: AgentSpec, part: RigPart) {
  const scanner = agent.state === "working" && (agent.zone.id === "intake" || agent.zone.id === "upscale");
  switch (part.when) {
    case "eyes":
      return !scanner;
    case "scanner":
      return scanner;
    case "cargo":
      return agent.state === "carrying";
    case "sweat":
      return agent.state === "tired";
    case "headset":
      return agent.state === "training";
    default:
      return true;
  }
}

export function AssetAgent({ url, pose }: { url: string; pose: Pose }) {
  const { scene } = useGLTF(url);
  const root = useRef<Group>(null);
  useFrame(() => {
    const group = root.current;
    if (!group) return;
    group.position.set(pose.x, pose.y + pose.bob, pose.z);
    group.rotation.set(0, pose.yaw + pose.nod, pose.lean);
    group.scale.setScalar(pose.scale);
  });
  return (
    <group ref={root}>
      <Clone object={scene} castShadow receiveShadow />
    </group>
  );
}
