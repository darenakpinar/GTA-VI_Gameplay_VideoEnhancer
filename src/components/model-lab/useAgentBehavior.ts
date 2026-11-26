import { MathUtils } from "three";
import type { AgentSpec } from "./types";
import { crossingFraction } from "./courierRecovery";
import { deckLift, bridgeLift, gapLength } from "./levitation";
import { isActive } from "./types";

export function createPose() {
  return { x: 0, y: 0, z: 0, yaw: 0, lean: 0, bob: 0, blink: 1, stride: 0, hover: 0, scale: 1, nod: 0 };
}
export type Pose = ReturnType<typeof createPose>;

// Independent of the visual rig. A GLB and an instanced creature consume the same pose.
export function updatePose(
  p: Pose,
  agent: AgentSpec,
  time: number,
  delta: number,
  hover: boolean,
  proximity: number,
  routeTime = time + agent.phase,
) {
  const t = time + agent.phase,
    sleep = agent.state === "sleepy",
    tired = agent.state === "tired";
  const active = isActive(agent.state);
  p.x = agent.position[0];
  p.y = agent.position[1] + deckLift(agent.zone.id, time);
  p.z = agent.position[2];
  p.yaw = agent.facing;
  p.stride = 0;
  if (agent.destination) {
    const phase = routeTime * 0.33,
      fraction = crossingFraction(routeTime);
    const dx = agent.destination[0] - p.x,
      dz = agent.destination[2] - p.z;
    p.x += dx * fraction;
    p.z += dz * fraction;
    // Levitate through the two short magnetic gaps, then walk on the floating span.
    const length = Math.hypot(dx, dz),
      distance = fraction * length;
    const approach = Math.min(distance, length - distance);
    const dockId = distance < length / 2 ? (agent.source ?? agent.zone.id) : agent.zone.id;
    const blend = MathUtils.clamp((approach - 0.54) / Math.max(0.2, gapLength(length - 0.54) - 0.27), 0, 1);
    p.y =
      agent.position[1] +
      MathUtils.lerp(deckLift(dockId, time), bridgeLift(agent.zone.id, time), blend) +
      0.16 * Math.sin(blend * Math.PI);
    const forward = (Math.tanh(Math.sin(phase) * 8) + 1) / 2;
    p.yaw = Math.atan2(dx, dz) + Math.PI * (1 - forward);
    p.stride = Math.sin(t * 5.8) * Math.abs(Math.sin(phase));
  }
  p.hover = MathUtils.damp(p.hover, hover && active ? 1 : 0, 14, delta);
  p.bob = sleep ? Math.sin(t * 1.3) * 0.014 : Math.abs(p.stride) * 0.061 + Math.sin(t * 2.3) * 0.016;
  p.lean = sleep ? -0.28 : tired ? 0.14 : Math.sin(t * 1.3) * 0.034;
  p.nod = Math.sin(t * (agent.state === "training" ? 2.4 : 0.85)) * (active ? 0.11 : 0.035) + proximity * 0.15;
  p.scale = agent.scale * (1 + p.hover * 0.13) * (sleep ? 0.83 : 1);
  p.y += p.hover * 0.07;
  p.blink = sleep ? 0.12 : tired ? 0.34 : t % 4.7 < 0.14 ? 0.13 : 1;
}
