import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { Color, DynamicDrawUsage, InstancedMesh, Matrix4, Object3D, Vector3 } from "three";
import type { AgentSpec } from "./types";
import { agentShapes, AssetAgent, rig, wearsPart } from "./Agent";
import { chooseFallingCourier, REGENERATION_SECONDS, slipIntoSpace, type Fall } from "./courierRecovery";
import { createPose, updatePose } from "./useAgentBehavior";

export type OverlayRefs = RefObject<Map<string, HTMLElement>>;
const createBatches = (agents: AgentSpec[]) =>
  Object.entries(agentShapes)
    .flatMap(([name, geometry]) =>
      [false, true].map((glow) => {
        const slots = agents.flatMap((agent, index) =>
          agent.modelUrl
            ? []
            : rig
                .filter((part) => part.shape === name && Boolean(part.glow) === glow && wearsPart(agent, part))
                .map((part) => ({ index, part, color: part.color === "zone" ? agent.zone.color : part.color })),
        );
        return { geometry, glow, slots };
      }),
    )
    .filter((b) => b.slots.length);

export function AgentField({
  nodes,
  hovered,
  animated,
  agents,
  clock,
  onRecovery,
}: {
  agents: AgentSpec[];
  clock: RefObject<number>;
  onRecovery: (id: string | null) => void;
  nodes: OverlayRefs;
  hovered: RefObject<string | null>;
  animated: boolean;
}) {
  const batches = useMemo(() => createBatches(agents), [agents]);
  const meshes = useRef<(InstancedMesh | null)[]>([]);
  const poses = useMemo(() => agents.map(createPose), [agents]);
  const tmp = useMemo(
    () => ({
      root: new Object3D(),
      part: new Object3D(),
      matrix: new Matrix4(),
      projected: new Vector3(),
      roots: agents.map(() => new Matrix4()),
    }),
    [agents],
  );
  const nextAccident = useRef<number | null>(null);
  const fall = useRef<Fall | null>(null);
  const offsets = useRef(new Map<string, number>());
  const returned = useRef<{ id: string; at: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    const c = new Color();
    batches.forEach((b, i) => {
      const mesh = meshes.current[i]!;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      b.slots.forEach((slot, k) => mesh.setColorAt(k, c.set(slot.color)));
    });
  }, [batches]);
  useFrame(({ camera, size, pointer, invalidate }, delta) => {
    const seconds = clock.current;
    if (nextAccident.current === null) nextAccident.current = seconds + 10 + Math.random() * 9;
    function regenerate() {
      const incident = fall.current;
      if (!incident) return;
      clearTimeout(timer.current);
      const agent = agents.find((a) => a.id === incident.id)!;
      // Restart the courier's existing route at its home dock without teleporting on its next frame.
      offsets.current.set(agent.id, -clock.current - agent.phase);
      returned.current = { id: agent.id, at: clock.current };
      nextAccident.current = clock.current + 29 + Math.random() * 36;
      fall.current = null;
      onRecovery(null);
      invalidate();
    }
    if (fall.current && performance.now() >= fall.current.dueAt) regenerate();
    if (animated && !fall.current && seconds >= nextAccident.current) {
      const agent = chooseFallingCourier(agents, seconds, offsets.current);
      if (agent) {
        fall.current = {
          id: agent.id,
          routeTime: seconds + agent.phase + (offsets.current.get(agent.id) ?? 0),
          startedAt: seconds,
          dueAt: performance.now() + REGENERATION_SECONDS * 1000,
          side: Math.random() < 0.5 ? -1 : 1,
        };
        onRecovery(agent.id);
        timer.current = setTimeout(regenerate, REGENERATION_SECONDS * 1000);
      }
    }
    agents.forEach((agent, i) => {
      const p = poses[i];
      tmp.projected.set(p.x, p.y + 0.55, p.z).project(camera);
      const distance = Math.hypot(
        ((pointer.x - tmp.projected.x) * size.width) / size.height,
        pointer.y - tmp.projected.y,
      );
      const nearby = animated ? Math.max(0, 1 - distance * 4) * Math.sign(pointer.x - tmp.projected.x) : 0;
      const incident = fall.current?.id === agent.id ? fall.current : null;
      const routeTime = incident?.routeTime ?? seconds + agent.phase + (offsets.current.get(agent.id) ?? 0);
      updatePose(
        p,
        agent,
        seconds,
        Math.min(delta, 0.1),
        hovered.current === agent.id && !incident,
        nearby,
        routeTime,
      );
      if (incident) slipIntoSpace(p, agent, incident, seconds);
      if (animated && returned.current?.id === agent.id) {
        const emergence = Math.min(1, (seconds - returned.current.at) / 0.6);
        p.scale *= 0.32 + 0.68 * emergence;
        p.y += 0.14 * Math.sin(emergence * Math.PI);
      }
      if (!animated && Math.abs(p.hover - (hovered.current === agent.id ? 1 : 0)) > 0.002) invalidate();
      tmp.root.position.set(p.x, p.y + p.bob, p.z);
      tmp.root.rotation.set(0, p.yaw, p.lean);
      tmp.root.scale.setScalar(p.scale);
      tmp.root.updateMatrix();
      tmp.roots[i].copy(tmp.root.matrix);
      const node = nodes.current.get(agent.id);
      if (node) {
        tmp.projected.set(p.x, p.y + 0.61 * p.scale, p.z).project(camera);
        const x = ((tmp.projected.x + 1) * size.width) / 2,
          y = ((1 - tmp.projected.y) * size.height) / 2;
        node.style.transform = "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0)";
        node.style.zIndex = String(Math.round(500 - tmp.projected.z * 100));
        const px = Math.max(17, (camera as import("three").OrthographicCamera).zoom * p.scale * 0.87);
        node.style.setProperty("--hit-size", px.toFixed(1) + "px");
      }
    });
    batches.forEach(({ slots }, b) => {
      const mesh = meshes.current[b]!;
      slots.forEach(({ index, part }, k) => {
        const p = poses[index],
          limb = part.mount === "left" ? 1 : part.mount === "right" ? -1 : 0;
        tmp.part.position.set(...part.at);
        tmp.part.scale.set(...part.size);
        tmp.part.rotation.set(0, 0, 0);
        if (part.mount === "head" || part.mount === "eye") {
          const cos = Math.cos(p.nod),
            sin = Math.sin(p.nod);
          tmp.part.position.x = part.at[0] * cos + part.at[2] * sin;
          tmp.part.position.z = part.at[2] * cos - part.at[0] * sin;
          tmp.part.rotation.y = p.nod;
        }
        if (part.mount === "eye") tmp.part.scale.y *= p.blink;
        if (limb) tmp.part.position.z += limb * p.stride * 0.105;
        tmp.part.updateMatrix();
        mesh.setMatrixAt(k, tmp.matrix.multiplyMatrices(tmp.roots[index], tmp.part.matrix));
      });
      mesh.instanceMatrix.needsUpdate = true;
    });
  });
  return (
    <>
      {batches.map(({ geometry, glow, slots }, i) => (
        <instancedMesh
          key={i}
          ref={(m) => {
            meshes.current[i] = m;
          }}
          args={[geometry, undefined, slots.length]}
          castShadow={!glow}
          receiveShadow
          frustumCulled={false}
        >
          {glow ? <meshBasicMaterial /> : <meshStandardMaterial roughness={0.37} metalness={0.17} />}
        </instancedMesh>
      ))}
      {agents.map(
        (a, i) =>
          a.modelUrl && (
            <Suspense key={a.id} fallback={null}>
              <AssetAgent url={a.modelUrl} pose={poses[i]} />
            </Suspense>
          ),
      )}
    </>
  );
}
