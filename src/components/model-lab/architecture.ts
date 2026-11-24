import type { LabWorld } from "./world";
import { gapLength } from "./levitation";
import type { Point, ZoneId } from "./types";
export type Form = "box" | "rounded" | "drum" | "ball" | "light";
export interface Part {
  owner: ZoneId;
  bridge: boolean;
  tether?: { dock: ZoneId; reverse: boolean };
  form: Form;
  xyz: Point;
  size: Point;
  color: string;
  angle: Point;
}
const steel = "#758184",
  trim = "#9da8a8",
  dark = "#252c32",
  black = "#14191f",
  deck = "#737f82";
export function architecture({ zones, corridors }: LabWorld) {
  const parts: Part[] = [];
  let owner: ZoneId = "core";
  let bridge = true;
  let origin: Point = [0, 0, 0];
  function part(
    form: Form,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    angle: Point = [0, 0, 0],
  ) {
    parts.push({
      owner,
      bridge,
      form,
      xyz: [origin[0] + x, origin[1] + y, origin[2] + z],
      size: [w, h, d],
      color,
      angle,
    });
  }
  function rack(x: number, z: number, height: number, color: string) {
    part("rounded", x, height / 2, z, 0.78, height, 0.76, dark);
    part("box", x, height / 2, z + 0.386, 0.66, height - 0.13, 0.028, black);
    for (let i = 0; i < Math.floor(height / 0.19) - 1; i++) {
      const y = 0.18 + i * 0.19;
      part("rounded", x, y, z + 0.414, 0.59, 0.13, 0.045, "#424c52");
      part("light", x - 0.2, y, z + 0.441, 0.044, 0.036, 0.012, color);
      part("box", x + 0.06, y, z + 0.442, 0.24, 0.028, 0.012, black);
    }
    for (let i = 0; i < 5; i++) part("box", x - 0.2 + i * 0.1, height + 0.006, z, 0.04, 0.014, 0.44, black);
  }
  function consoleDesk(x: number, z: number, w: number, color: string) {
    part("rounded", x, 0.33, z, w - 0.29, 0.64, 0.49, dark);
    part("rounded", x, 0.69, z, w, 0.11, 0.85, trim);
    part("box", x, 0.754, z + 0.23, w * 0.46, 0.024, 0.18, black);
    part("light", x + w * 0.34, 0.76, z + 0.24, 0.1, 0.026, 0.055, color);
    part("box", x, 0.95, z - 0.13, 0.12, 0.42, 0.12, dark);
  }
  for (const { start, end, zone, source } of corridors) {
    owner = zone.id;
    const dx = end[0] - start[0],
      dz = end[2] - start[2],
      length = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz),
      gap = gapLength(length),
      span = length - 2 * gap;
    const alongX = dx / length,
      alongZ = dz / length;
    function onRoute(
      form: Form,
      at: number,
      side: number,
      y: number,
      w: number,
      h: number,
      d: number,
      color: string,
    ) {
      part(
        form,
        start[0] + alongX * at + alongZ * side,
        y,
        start[2] + alongZ * at - alongX * side,
        w,
        h,
        d,
        color,
        [0, yaw, 0],
      );
    }
    onRoute("rounded", length / 2, 0, -0.19, 0.87, 0.31, span, dark);
    onRoute("rounded", length / 2, 0, -0.045, 0.78, 0.06, span, steel);
    for (let distance = gap + 0.12; distance < length - gap - 0.06; distance += 0.22) {
      onRoute("box", distance, 0, -0.009, 0.65, 0.016, 0.046, black);
    }
    for (const side of [-0.411, 0.411])
      onRoute("light", length / 2, side, -0.13, 0.033, 0.051, span - 0.08, zone.color);
    // Paired pole shoes face each other across vacuum at both ends of the span.
    // Only the energy filaments cross the gap.
    for (const reverse of [false, true]) {
      const at = (distance: number) => (reverse ? length - distance : distance);
      const dock = reverse ? zone.id : source;
      for (const side of [-0.28, 0.28]) {
        for (const onBridge of [false, true]) {
          bridge = onBridge;
          owner = onBridge ? zone.id : dock;
          const tip = onBridge ? gap + 0.06 : 0.26;
          onRoute("rounded", at(tip), side, -0.155, 0.22, 0.26, 0.29, "#52677a");
          onRoute("light", at(tip + (onBridge ? -0.15 : 0.15)), side, -0.15, 0.17, 0.13, 0.028, zone.color);
        }
        const from = 0.41,
          to = gap - 0.09;
        onRoute("light", at((from + to) / 2), side, -0.15, 0.03, 0.03, to - from, zone.color);
        parts[parts.length - 1].tether = { dock, reverse };
      }
    }
    bridge = true;
  }
  bridge = false;
  for (const zone of zones) {
    owner = zone.id;
    origin = zone.position;
    const { width: w, depth: d, color } = zone;
    part("rounded", 0, -0.52, 0, w - 0.32, 0.55, d - 0.32, dark);
    part("rounded", 0, -0.32, 0, w + 0.06, 0.29, d + 0.06, "#434e55");
    part("rounded", 0, -0.17, 0, w + 0.1, 0.07, d + 0.1, trim);
    part("rounded", 0, -0.087, 0, w, 0.16, d, deck);
    for (const side of [-1, 1]) {
      const x = side * (w / 2 - 0.68),
        z = d / 2 - 0.64;
      part("drum", x, -0.68, z, 0.67, 0.42, 0.67, black);
      part("drum", x, -0.86, z, 0.65, 0.08, 0.65, color);
      part("drum", x, -0.96, z, 0.53, 0.12, 0.53, "#455563");
      part("drum", x, -1.045, z, 0.39, 0.055, 0.39, color);
    }
    for (let x = -w / 2 + 0.6; x < w / 2 - 0.1; x += 0.71)
      part("box", x, -0.001, 0, 0.012, 0.009, d - 0.13, "#5d696a");
    for (let z = -d / 2 + 0.5; z < d / 2 - 0.1; z += 0.71)
      part("box", 0, -0.001, z, w - 0.13, 0.009, 0.012, "#5d696a");
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        part("rounded", side * (w / 2 - 0.24), -0.21, end * (d / 2 - 0.24), 0.55, 0.44, 0.55, steel);
        part("drum", side * (w / 2 - 0.24), 0.025, end * (d / 2 - 0.24), 0.11, 0.06, 0.11, dark);
      }
      part("light", side * (w / 2 + 0.012), -0.18, 0, 0.028, 0.045, d * 0.49, color);
    }
    part("light", 0, -0.18, d / 2 + 0.012, w * 0.53, 0.045, 0.022, color);
    for (let i = 0; i < 6; i++)
      part("box", -w / 2 + 0.58 + i * 0.14, -0.37, d / 2 + 0.018, 0.07, 0.1, 0.028, black);
    // Service walls, floor markings, and illuminated edge inserts are batched with the deck.
    const rear = -d / 2 + 0.1;
    const wallHeight = zone.id === "rest" ? 1.44 : zone.id === "core" ? 2.15 : 1.86;
    const wallWidth = w - 0.25;
    const rearEntry = corridors
      .flatMap((c) => [c.start, c.end])
      .find(
        (p) =>
          Math.abs(p[2] - zone.position[2] + d / 2 - 0.16) < 0.01 && Math.abs(p[0] - zone.position[0]) < w / 2,
      );
    const door = rearEntry ? rearEntry[0] - zone.position[0] : null;
    const spans =
      door === null
        ? [[-wallWidth / 2, wallWidth / 2]]
        : [
            [-wallWidth / 2, door - 0.48],
            [door + 0.48, wallWidth / 2],
          ];
    for (const [left, right] of spans) {
      const center = (left + right) / 2,
        span = right - left;
      part("rounded", center, 0.44, rear, span, 0.87, 0.23, "#3e494b");
      part("light", center, 0.55, rear + 0.126, span - 0.08, 0.027, 0.04, color);
    }
    if (door !== null)
      for (const side of [-1, 1]) {
        part("rounded", door + side * 0.51, 0.68, rear, 0.08, 1.35, 0.23, steel);
        part("light", door + side * 0.51, 1.21, rear + 0.123, 0.045, 0.19, 0.018, color);
      }
    for (const side of [-1, 1]) {
      const x = side * (wallWidth / 2 - 0.14);
      part("rounded", x, wallHeight / 2, rear, 0.24, wallHeight, 0.31, steel);
      part("box", x, wallHeight * 0.53, rear + 0.167, 0.095, wallHeight * 0.72, 0.018, dark);
      part("light", x, wallHeight * 0.85, rear + 0.181, 0.06, 0.18, 0.015, color);
    }
    part("rounded", 0, wallHeight, rear, wallWidth, 0.13, 0.26, "#7d8686");
    part("light", 0, wallHeight - 0.071, rear + 0.055, wallWidth - 0.34, 0.022, 0.14, color);
    for (let i = 0; i < 5; i++) {
      const x = -w / 2 + 0.53 + i * 0.135;
      part("box", x, 0.014, d / 2 - 0.34, 0.061, 0.012, 0.21, "#d1cba9", [0, -0.44, 0]);
    }
    for (const side of [-1, 1]) {
      part("rounded", side * (w / 2 - 0.12), 0.075, -d * 0.14, 0.14, 0.14, d * 0.46, dark);
      part("light", side * (w / 2 - 0.12), 0.149, -d * 0.14, 0.048, 0.015, d * 0.42, color);
    }
    if (zone.id === "core") {
      for (const [diam, y, h, c] of [
        [2.53, 0.105, 0.2, dark],
        [2.34, 0.26, 0.16, steel],
        [2.19, 0.38, 0.09, "#b5e67d"],
        [2.07, 0.46, 0.11, black],
        [1.68, 0.54, 0.1, "#506146"],
      ] as const)
        part("drum", 0, y, -0.31, diam, h, diam, c);
      for (let i = 0; i < 20; i++) {
        const a = (i * Math.PI) / 10;
        part("light", Math.cos(a) * 1.03, 0.521, -0.31 + Math.sin(a) * 1.03, 0.12, 0.025, 0.036, color, [
          0,
          -a,
          0,
        ]);
      }
      for (const x of [-0.74, 0.74]) {
        part("box", x, 1.21, rear, 0.057, 1.35, 0.08, trim);
        part("light", x, 1.84, rear + 0.05, 0.044, 0.14, 0.024, color);
      }
      for (const x of [-1.31, 1.31]) {
        part("drum", x, 0.19, -0.36, 0.31, 0.36, 0.31, dark);
        part("drum", x, 0.42, -0.36, 0.21, 0.13, 0.21, trim);
        part("drum", x, 0.51, -0.36, 0.12, 0.07, 0.12, color);
      }
      rack(-1.95, -1.51, 1.42, color);
      rack(-1.02, -1.64, 1.12, color);
      consoleDesk(1.54, -1.44, 1.68, color);
    } else if (zone.id === "intake") {
      for (let i = 0; i < 5; i++) part("box", 0.05 + i * 0.11, 1.06, rear, 0.045, 1.43, 0.1, "#819894");
      for (let i = 0; i < 3; i++) rack(-1.47 + i * 0.94, -1.26, 1.75 - i * 0.15, color);
      for (let i = 0; i < 3; i++) {
        part("rounded", 1.54, 0.15 + i * 0.28, -0.83, 0.78, 0.25, 0.78, "#839590");
        part("light", 1.54, 0.15 + i * 0.28, -0.432, 0.31, 0.035, 0.015, color);
      }
    } else if (zone.id === "evaluation") {
      consoleDesk(-0.41, -0.79, 2.67, color);
      rack(1.42, -0.81, 1.09, color);
    } else if (zone.id === "frames") {
      consoleDesk(-0.4, -0.87, 3.2, color);
      rack(1.71, -1.0, 1.39, color);
      for (let i = 0; i < 3; i++) {
        const x = -1.82 + i * 0.29,
          z = -0.78 + i * 0.2;
        part("box", x, 0.76, z, 0.033, 0.67, 0.042, color);
        part("box", x + 0.48, 0.76, z, 0.033, 0.67, 0.042, color);
        part("box", x + 0.24, 1.09, z, 0.51, 0.032, 0.042, color);
      }
    } else if (zone.id === "upscale") {
      for (let i = 0; i < 3; i++) {
        const x = -1.32 + i * 0.96,
          h = 0.94 + i * 0.36;
        part("rounded", x, h / 2, -0.66, 0.86, h, 1.34, "#596971");
        part("rounded", x, h, -0.66, 0.88, 0.15, 1.4, trim);
        part("box", x, h / 2, -0.005, 0.75, h - 0.17, 0.08, black);
        for (let j = 0; j < 6; j++) part("box", x, h / 2 + (j - 2.5) * 0.11, 0.046, 0.55, 0.045, 0.034, steel);
        part("light", x, h - 0.13, 0.057, 0.56, 0.054, 0.026, color);
        for (const fz of [-0.97, -0.37]) {
          part("drum", x, h + 0.092, fz, 0.46, 0.025, 0.46, dark);
          for (let blade = 0; blade < 5; blade++)
            part("box", x, h + 0.113, fz, 0.34, 0.014, 0.045, steel, [0, (blade * Math.PI) / 5, 0]);
          part("drum", x, h + 0.13, fz, 0.11, 0.025, 0.11, black);
        }
      }
    } else {
      for (let i = 0; i < 10; i++)
        part("box", -1.42 + i * 0.18, 0.88, rear + 0.055, 0.11, 0.86, 0.08, i % 2 ? "#857968" : "#756b60");
      part("rounded", -0.56, 0.16, -0.59, 2.42, 0.28, 1.11, "#403d39");
      part("rounded", -0.56, 0.48, -1.08, 2.47, 0.66, 0.22, "#aa957f");
      for (const x of [-1.15, 0.03]) part("rounded", x, 0.31, -0.53, 1.1, 0.21, 0.84, "#beac92");
      part("drum", 1.34, 0.22, -1.09, 0.52, 0.44, 0.42, "#c5bdad");
      for (let j = 0; j < 8; j++) {
        const a = j * 2.4;
        part(
          "ball",
          1.34 + Math.cos(a) * 0.16,
          0.72 + (j % 3) * 0.09,
          -1.09 + Math.sin(a) * 0.16,
          0.15,
          0.65,
          0.22,
          j % 2 ? "#71967a" : "#557761",
          [Math.sin(a) * 0.72, 0, -Math.cos(a) * 0.72],
        );
      }
      part("drum", -1.51, 0.05, 0.91, 0.38, 0.09, 0.38, dark);
      part("box", -1.51, 0.61, 0.91, 0.045, 1.14, 0.045, steel);
      part("drum", -1.51, 1.22, 0.91, 0.52, 0.24, 0.52, "#e8cf9e");
    }
  }
  return parts;
}
