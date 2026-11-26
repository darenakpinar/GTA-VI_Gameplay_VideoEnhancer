import type { AgentSpec } from "./types";
import type { Pose } from "./useAgentBehavior";

export const REGENERATION_SECONDS = 30;
export const crossingFraction = (routeTime: number) => (1 - Math.cos(routeTime * 0.33)) / 2;

export interface Fall {
  id: string;
  routeTime: number;
  startedAt: number;
  dueAt: number;
  side: number;
}

export function chooseFallingCourier(
  agents: AgentSpec[],
  seconds: number,
  offsets: Map<string, number>,
  random = Math.random,
) {
  const crossing = agents.filter((agent) => {
    if (!agent.destination) return false;
    const fraction = crossingFraction(seconds + agent.phase + (offsets.get(agent.id) ?? 0));
    return fraction > 0.27 && fraction < 0.73;
  });
  return crossing[Math.floor(random() * crossing.length)];
}

export function slipIntoSpace(pose: Pose, agent: AgentSpec, fall: Fall, seconds: number) {
  const age = Math.max(0, seconds - fall.startedAt);
  const destination = agent.destination!;
  const dx = destination[0] - agent.position[0],
    dz = destination[2] - agent.position[2];
  const sideStep = (fall.side * Math.min(1.24, age * 1.95)) / Math.hypot(dx, dz);
  pose.x += dz * sideStep;
  pose.z -= dx * sideStep;
  const drop = Math.max(0, age - 0.25);
  pose.y += 0.13 * Math.sin(Math.min(1, age / 0.32) * Math.PI) - 4.3 * drop * drop;
  pose.lean += fall.side * (Math.min(0.54, age * 2.1) + drop * 3.6);
  pose.yaw += drop * 1.5;
  pose.scale *= Math.max(0, 1 - drop / 1.65) ** 1.3;
  if (age >= 1.9) pose.y = -180;
}
