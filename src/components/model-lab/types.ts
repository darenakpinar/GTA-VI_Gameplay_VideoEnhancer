export type AgentState = "working" | "walking" | "carrying" | "training" | "sleepy" | "inactive" | "tired";
export type ZoneId = "intake" | "evaluation" | "core" | "frames" | "rest" | "upscale";
export type Point = [number, number, number];

export interface Zone {
  id: ZoneId;
  name: string;
  position: Point;
  width: number;
  depth: number;
  color: string;
  jobs: string[];
}

export interface AgentSpec {
  id: string;
  state: AgentState;
  zone: Zone;
  position: Point;
  destination?: Point;
  source?: ZoneId;
  scale: number;
  phase: number;
  facing: number;
  /** A feet-centered, +Z-facing model, normalized to one unit tall. */
  modelUrl?: string;
}

export const isActive = (state: AgentState) => state !== "sleepy" && state !== "inactive" && state !== "tired";
