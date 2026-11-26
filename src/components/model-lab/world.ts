import type { AgentSpec, AgentState, Point, Zone, ZoneId } from "./types";

function location(across: number, depth: number): Point {
  return [(across * 1.17 + depth * 1.21) * Math.SQRT1_2, 0, (depth * 1.21 - across * 1.17) * Math.SQRT1_2];
}

const desktopZones: Zone[] = [
  {
    id: "intake",
    name: "Data refinery",
    position: location(-8.35, -1.3),
    width: 4.7,
    depth: 4.2,
    color: "#9ae2ca",
    jobs: ["Collecting data!", "Cleaning data.", "Preparing a dataset."],
  },
  {
    id: "evaluation",
    name: "Evaluation",
    position: location(2.7, -7.3),
    width: 4.1,
    depth: 3.5,
    color: "#abcaf3",
    jobs: ["Evaluating!", "Monitoring progress.", "Checking a frame."],
  },
  {
    id: "core",
    name: "Training core",
    position: location(-0.25, -0.35),
    width: 5.75,
    depth: 4.9,
    color: "#c7ff78",
    jobs: ["Training!", "Checking the loss.", "Learning from this batch."],
  },
  {
    id: "frames",
    name: "Frame synthesis",
    position: location(8.65, 0.65),
    width: 4.9,
    depth: 4.1,
    color: "#c6b7ff",
    jobs: ["Interpolating frames!", "Rebuilding motion.", "Checking the in-betweens."],
  },
  {
    id: "rest",
    name: "Rest bay",
    position: location(-5.8, 6.15),
    width: 3.9,
    depth: 3.2,
    color: "#e5bd8b",
    jobs: ["Taking a break."],
  },
  {
    id: "upscale",
    name: "Upscale engine",
    position: location(2.55, 7),
    width: 4.7,
    depth: 3.8,
    color: "#a9daef",
    jobs: ["Upscaling!", "Recovering detail.", "Refining pixels."],
  },
];

const placements: Record<ZoneId, [number, number, AgentState][]> = {
  intake: [
    [-1.43, 0.65, "working"],
    [0.44, 0.35, "working"],
    [1.3, 1.24, "carrying"],
    [-0.4, 1.5, "working"],
  ],
  evaluation: [
    [-0.95, 0.6, "working"],
    [0.45, 1.06, "working"],
    [1.35, 0, "inactive"],
  ],
  core: [
    [-1.88, 0.3, "training"],
    [-1.46, 1.52, "working"],
    [0.28, 1.65, "training"],
    [2.01, 0.75, "working"],
    [2.07, -0.76, "training"],
  ],
  frames: [
    [-1.52, 0.65, "working"],
    [0.08, 1.15, "working"],
    [1.45, 0.86, "working"],
  ],
  rest: [
    [-0.97, -0.55, "sleepy"],
    [0.32, 0.75, "tired"],
    [1.32, -0.6, "inactive"],
  ],
  upscale: [
    [-1.34, 1.01, "working"],
    [0.14, 1.04, "working"],
    [1.59, 0.53, "carrying"],
  ],
};

// The same stations follow a taller route on portrait displays.
const portraitPositions: Record<ZoneId, [number, number]> = {
  intake: [-3.0, -7.3],
  evaluation: [2.7, -12.2],
  core: [-0.65, -0.25],
  frames: [3.48, 4.9],
  rest: [-3.2, 8.05],
  upscale: [1.96, 13.3],
};

function createWorld(portrait: boolean) {
  const zones = portrait
    ? desktopZones.map((zone) => ({ ...zone, position: location(...portraitPositions[zone.id]) }))
    : desktopZones;
  // Corridors meet the closest free edges of each deck. Couriers use the same endpoints.
  const corridors = zones
    .filter((z) => z.id !== "core")
    .map((zone) => {
      const source =
        portrait && zone.id === "evaluation" ? "intake" : portrait && zone.id === "upscale" ? "rest" : "core";
      const core = zones.find((room) => room.id === source)!;
      const dx = zone.position[0] - core.position[0],
        dz = zone.position[2] - core.position[2];
      const edge = (room: Zone, sign: number): Point => {
        const fraction = Math.min((room.width / 2 - 0.16) / Math.abs(dx), (room.depth / 2 - 0.16) / Math.abs(dz));
        const localZ = sign * dz * fraction;
        const rearEntry = localZ < -room.depth / 2 + 0.17;
        const doorX = room.id === "rest" ? 0.95 : room.id === "intake" ? 1.45 : 0;
        return [room.position[0] + (rearEntry ? doorX : sign * dx * fraction), 0, room.position[2] + localZ];
      };
      return { zone, source: core.id, start: edge(core, 1), end: edge(zone, -1) };
    });

  const agents: AgentSpec[] = [];
  function add(zone: Zone, state: AgentState, position: Point, destination?: Point, source?: ZoneId) {
    const index = agents.length;
    agents.push({
      id: "AG-" + String(index + 1).padStart(2, "0"),
      state,
      zone,
      position,
      destination,
      source,
      phase: index * 2.39996,
      scale: 0.81 + (index % 4) * 0.055,
      facing: state === "working" && index % 4 === 0 ? 2.26 : 0.66 + Math.sin(index * 3.47) * 0.73,
    });
  }
  for (const zone of zones) {
    for (const [x, z, state] of placements[zone.id]) {
      add(zone, state, [zone.position[0] + x, state === "sleepy" ? 0.31 : 0.015, zone.position[2] + z]);
    }
  }
  for (const [i, path] of corridors.entries()) {
    // Continue a short way onto each deck before turning for the next delivery.
    const dx = path.end[0] - path.start[0],
      dz = path.end[2] - path.start[2];
    const inset = 0.27 / Math.hypot(dx, dz);
    add(
      path.zone,
      i % 2 ? "walking" : "carrying",
      [path.start[0] - dx * inset, 0.015, path.start[2] - dz * inset],
      [path.end[0] + dx * inset, 0.015, path.end[2] + dz * inset],
      path.source,
    );
  }

  return { zones, agents, corridors };
}
export const landscapeWorld = createWorld(false);
export const portraitWorld = createWorld(true);
export type LabWorld = ReturnType<typeof createWorld>;
export const { zones, agents } = landscapeWorld;
