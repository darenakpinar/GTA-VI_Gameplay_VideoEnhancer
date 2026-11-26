import { memo, useEffect, useLayoutEffect, useMemo, useRef, type RefObject, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  TubeGeometry,
  Vector3,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Object3D,
  SphereGeometry,
  SRGBColorSpace,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { type LabWorld } from "./world";
import { deckLift, bridgeLift } from "./levitation";
import type { Zone, ZoneId } from "./types";

import { architecture, type Part, type Form } from "./architecture";
const black = "#14191f";
const shapes = {
  box: new BoxGeometry(),
  rounded: new RoundedBoxGeometry(1, 1, 1, 2, 0.085),
  drum: new CylinderGeometry(0.5, 0.5, 1, 32),
  ball: new SphereGeometry(0.5, 14, 10),
  light: new BoxGeometry(),
};

function Batch({ form, parts }: { form: Form; parts: Part[] }) {
  const mesh = useRef<InstancedMesh>(null);
  const instances = useMemo(() => parts.filter((p) => p.form === form), [form, parts]);
  useLayoutEffect(() => {
    if (!mesh.current) return;
    const object = new Object3D(),
      color = new Color();
    instances.forEach(({ xyz, size, angle, color: c }, i) => {
      object.position.set(...xyz);
      object.scale.set(...size);
      object.rotation.set(...angle);
      object.updateMatrix();
      mesh.current!.setMatrixAt(i, object.matrix);
      mesh.current!.setColorAt(i, color.set(c));
    });
    mesh.current.computeBoundingSphere();
  }, [instances]);
  return (
    <instancedMesh
      ref={mesh}
      args={[shapes[form], undefined, instances.length]}
      castShadow={form !== "light"}
      receiveShadow
    >
      {form === "light" ? <meshBasicMaterial /> : <meshStandardMaterial roughness={0.65} metalness={0.18} />}
    </instancedMesh>
  );
}

function ConsoleScreen({ zone, x, z, width }: { zone: Zone; x: number; z: number; width: number }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 224;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#141e22";
    g.fillRect(0, 0, 512, 224);
    g.strokeStyle = "#354145";
    g.lineWidth = 1;
    for (let i = 0; i < 512; i += 24) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, 224);
      g.stroke();
    }
    for (let i = 0; i < 224; i += 24) {
      g.beginPath();
      g.moveTo(0, i);
      g.lineTo(512, i);
      g.stroke();
    }
    g.fillStyle = zone.color;
    g.font = "bold 18px monospace";
    g.fillText(zone.name.toUpperCase(), 18, 32);
    if (zone.id === "frames") {
      for (let f = 0; f < 3; f++) {
        const offset = 16 + f * 163;
        g.strokeStyle = zone.color;
        g.strokeRect(offset, 56, 147, 119);
        for (let j = 0; j < 10; j++) {
          g.beginPath();
          for (let i = 0; i < 39; i++) {
            const xx = (i / 38) * 143,
              yy =
                128 +
                j * 3.7 -
                50 * Math.exp(-((i - 16 - f * 2) ** 2) / 40) * Math.sin((j + 1) * 0.22) -
                15 * Math.sin(i * 0.17 + j * 0.18);
            if (i === 0) g.moveTo(offset + 2 + xx, yy);
            else g.lineTo(offset + 2 + xx, yy);
          }
          g.stroke();
        }
      }
    } else {
      for (let j = 0; j < 3; j++) {
        g.globalAlpha = 1 - j * 0.24;
        g.strokeStyle = zone.color;
        g.lineWidth = 3;
        g.beginPath();
        for (let i = 0; i < 96; i++) {
          const y =
            53 +
            (1 - Math.exp(-i / 32)) * 100 +
            (Math.sin(i * 1.32 + j) * 17) / (1 + i * 0.03) +
            Math.sin(i / 8 + j) * 12 +
            j * 8;
          if (i === 0) g.moveTo(15, y);
          else g.lineTo(15 + i * 4.95, y);
        }
        g.stroke();
      }
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 12; i++) g.fillRect(18 + i * 13, 198, 8, 4);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    return map;
  }, [zone]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[zone.position[0] + x, 1.35, zone.position[2] + z]} rotation={[-0.12, 0, 0]}>
      <mesh castShadow>
        <boxGeometry args={[width, 0.96, 0.13]} />
        <meshStandardMaterial color={black} />
      </mesh>
      <mesh position={[0, 0, 0.069]}>
        <planeGeometry args={[width - 0.12, 0.84]} />
        <meshBasicMaterial map={texture} />
      </mesh>
    </group>
  );
}

function Hologram({ animated, core }: { animated: boolean; core: Zone }) {
  const globe = useRef<Group>(null);
  const dots = useMemo(() => {
    const positions = [];
    for (let i = 0; i < 7200; i++) {
      const y = 1 - (2 * i) / 7200,
        r = Math.sqrt(1 - y * y),
        a = i * 2.399963;
      const x = r * Math.cos(a),
        z = r * Math.sin(a);
      const terrain = Math.sin(x * 6 + z * 3) + Math.cos(y * 8 - x * 2) + Math.sin(z * 9 + y * 3) * 0.6;
      if (terrain > 0.04 || i % 9 === 0) positions.push(x * 0.965, y * 0.965, z * 0.965);
    }
    return new Float32Array(positions);
  }, []);
  useFrame((_, dt) => {
    if (animated && globe.current) globe.current.rotation.y += Math.min(dt, 0.05) * 0.13;
  });
  const halo = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d")!,
      gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(186,255,104,.32)");
    gradient.addColorStop(0.42, "rgba(163,235,79,.19)");
    gradient.addColorStop(1, "rgba(129,200,57,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    return new CanvasTexture(c);
  }, []);
  useEffect(() => () => halo.dispose(), [halo]);

  return (
    <group position={[core.position[0], 1.87, core.position[2] - 0.31]}>
      <sprite scale={[3.8, 3.8, 1]}>
        <spriteMaterial map={halo} transparent depthWrite={false} blending={AdditiveBlending} />
      </sprite>
      <pointLight color="#baf578" intensity={6} distance={4.2} decay={2} />
      <group ref={globe} rotation={[0.18, 0, -0.19]}>
        <mesh>
          <sphereGeometry args={[0.945, 42, 28]} />
          <meshBasicMaterial color="#395834" transparent opacity={0.66} />
        </mesh>
        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[dots, 3]} />
          </bufferGeometry>
          <pointsMaterial size={0.028} color="#ccff8a" toneMapped={false} />
        </points>
        <mesh>
          <sphereGeometry args={[0.975, 24, 14]} />
          <meshBasicMaterial color="#bafa70" wireframe transparent opacity={0.16} />
        </mesh>
      </group>
      <mesh rotation={[1.13, 0.25, -0.38]}>
        <torusGeometry args={[1.18, 0.011, 6, 96]} />
        <meshBasicMaterial color="#e0ff9f" />
      </mesh>
      <mesh rotation={[1.53, 0, 0]} position={[0, -1.23, 0]}>
        <torusGeometry args={[0.71, 0.023, 6, 64]} />
        <meshBasicMaterial color="#c3ff75" />
      </mesh>
    </group>
  );
}
type FlightClock = RefObject<number>;
function FloatingBody({
  owner,
  bridge,
  clock,
  parts,
  children,
}: {
  owner: ZoneId;
  bridge: boolean;
  clock: FlightClock;
  parts: Part[];
  children?: ReactNode;
}) {
  const body = useRef<Group>(null);
  useFrame(() => {
    if (body.current) body.current.position.y = (bridge ? bridgeLift : deckLift)(owner, clock.current);
  });
  return (
    <group ref={body}>
      {(Object.keys(shapes) as Form[])
        .filter((form) => parts.some((p) => p.form === form))
        .map((form) => (
          <Batch key={form} form={form} parts={parts} />
        ))}
      {children}
    </group>
  );
}

// The outer field bows away from its pole while the bright axial filament stays straight.
const fluxArc = new TubeGeometry(
  new CatmullRomCurve3([
    new Vector3(0, 0, -0.5),
    new Vector3(0.065, 0.1, -0.26),
    new Vector3(0.085, 0.14, 0),
    new Vector3(0.065, 0.1, 0.26),
    new Vector3(0, 0, 0.5),
  ]),
  12,
  0.009,
  5,
  false,
);

function MagneticFields({ parts, clock }: { parts: Part[]; clock: FlightClock }) {
  const core = useRef<InstancedMesh>(null),
    halo = useRef<InstancedMesh>(null);
  const flux = useRef<InstancedMesh>(null);
  const object = useMemo(() => new Object3D(), []);
  useLayoutEffect(() => {
    const color = new Color();
    parts.forEach((part, i) => {
      core.current?.setColorAt(i, color.set(part.color));
      halo.current?.setColorAt(i, color.set(part.color));
      flux.current?.setColorAt(i, color.set(part.color));
    });
  }, [parts]);
  useFrame(() => {
    const t = clock.current;
    parts.forEach((part, i) => {
      const link = part.tether!;
      const dock = deckLift(link.dock, t),
        span = bridgeLift(part.owner, t);
      const rise = link.reverse ? dock - span : span - dock;
      object.position.set(part.xyz[0], part.xyz[1] + (dock + span) / 2, part.xyz[2]);
      object.rotation.set(-Math.atan2(rise, part.size[2]), part.angle[1], 0, "YXZ");
      object.scale.set(0.031, 0.031, Math.hypot(part.size[2], rise));
      object.updateMatrix();
      core.current!.setMatrixAt(i, object.matrix);
      const glow = 0.1 + 0.022 * Math.sin(t * 2.6 + i * 0.77);
      object.scale.x = glow;
      object.scale.y = glow;
      object.updateMatrix();
      halo.current!.setMatrixAt(i, object.matrix);
      object.scale.set(1, 1 + 0.15 * Math.sin(t * 2 + i * 0.6), Math.hypot(part.size[2], rise));
      object.rotateZ(i % 2 === 0 ? 0.55 : -0.55);
      object.updateMatrix();
      flux.current!.setMatrixAt(i, object.matrix);
    });
    core.current!.instanceMatrix.needsUpdate = true;
    halo.current!.instanceMatrix.needsUpdate = true;
    flux.current!.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={core} args={[shapes.box, undefined, parts.length]} frustumCulled={false}>
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={flux} args={[fluxArc, undefined, parts.length]} frustumCulled={false}>
        <meshBasicMaterial blending={AdditiveBlending} transparent opacity={0.65} depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={halo} args={[shapes.box, undefined, parts.length]} frustumCulled={false}>
        <meshBasicMaterial blending={AdditiveBlending} transparent opacity={0.17} depthWrite={false} />
      </instancedMesh>
    </>
  );
}

export const Environment = memo(function Environment({
  animated,
  world,
  clock,
}: {
  animated: boolean;
  world: LabWorld;
  clock: FlightClock;
}) {
  const { islands, bridges, fields } = useMemo(() => {
    const parts = architecture(world);
    return {
      islands: world.zones.map((zone) => ({
        zone,
        parts: parts.filter((part) => part.owner === zone.id && !part.bridge),
      })),
      bridges: world.corridors.map(({ zone }) => ({
        zone,
        parts: parts.filter((part) => part.owner === zone.id && part.bridge && !part.tether),
      })),
      fields: parts.filter((part) => part.tether),
    };
  }, [world]);
  return (
    <>
      {islands.map(({ zone, parts }) => (
        <FloatingBody key={zone.id} owner={zone.id} bridge={false} clock={clock} parts={parts}>
          {zone.id === "evaluation" && <ConsoleScreen zone={zone} x={-0.41} z={-0.95} width={2.69} />}
          {zone.id === "core" && (
            <>
              <ConsoleScreen zone={zone} x={1.54} z={-1.6} width={1.53} />
              <Hologram animated={animated} core={zone} />
            </>
          )}
          {zone.id === "frames" && <ConsoleScreen zone={zone} x={-0.4} z={-1.03} width={3.02} />}
        </FloatingBody>
      ))}
      {bridges.map(({ zone, parts }) => (
        <FloatingBody key={zone.id} owner={zone.id} bridge clock={clock} parts={parts} />
      ))}
      <MagneticFields parts={fields} clock={clock} />
    </>
  );
});
