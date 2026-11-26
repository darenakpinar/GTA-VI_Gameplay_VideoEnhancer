import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import type { Group } from "three";
import { agentShapes, rig } from "@/components/model-lab/Agent";

function Notebook() {
  return (
    <group position={[0.33, 0.44, 0.32]} rotation={[-0.66, -0.28, 0.06]}>
      {[-1, 1].map((side) => (
        <group key={side} rotation-y={side * 0.25}>
          <mesh position={[side * 0.107, 0, 0]}>
            <boxGeometry args={[0.224, 0.31, 0.03]} />
            <meshStandardMaterial color="#875696" />
          </mesh>
          <mesh position={[side * 0.106, 0, 0.023]}>
            <boxGeometry args={[0.201, 0.285, 0.018]} />
            <meshStandardMaterial color="#ffebd3" />
          </mesh>
          {[0.082, 0.035, -0.01, -0.055].map((y) => (
            <mesh key={y} position={[side * 0.104, y, 0.036]}>
              <planeGeometry args={[0.127, 0.009]} /><meshBasicMaterial color="#827689" />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

export function OrbitWorker({ analyst, animate }: { analyst?: boolean; animate: boolean }) {
  const floating = useRef<Group>(null);
  const head = useRef<Group>(null);
  useFrame(({ clock }) => {
    if (!animate || !floating.current || !head.current) return;
    const t = clock.elapsedTime + (analyst ? 0 : 3);
    floating.current.position.y = Math.sin(t * 1.1) * 0.045;
    head.current.rotation.y = Math.sin(t * 0.8) * 0.2;
    head.current.rotation.x = analyst ? 0.14 + Math.sin(t * 1.4) * 0.12 : -0.09;
  });
  const parts = rig.filter(p => !p.when || p.when === "eyes" || (analyst && p.when === "headset"));
  const renderPart = (p: typeof rig[number]) => {
    const onHead = p.mount === "head" || p.mount === "eye";
    const color = p.color === "zone" ? "#ffaad7" : p.color;
    return (
      <mesh key={p.at.join("/")} 
        position={[p.at[0], p.at[1] - (onHead ? 0.73 : 0), p.at[2]]} scale={p.size}>
        <primitive object={agentShapes[p.shape]} attach="geometry" />
        <meshStandardMaterial color={color} roughness={0.42} metalness={0.21}
          emissive={p.glow ? color : "#000000"} emissiveIntensity={0.8} />
      </mesh>
    );
  };
  return (
    <group ref={floating}>
      <mesh position-y={-0.09}>
        <cylinderGeometry args={[0.55, 0.42, 0.14, 48]} />
        <meshStandardMaterial color="#474052" metalness={0.77} roughness={0.3} />
      </mesh>
      <mesh position-y={-0.035} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.53, 0.014, 8, 64]} /><meshBasicMaterial color="#deb4ff" />
      </mesh>
      <group rotation-y={analyst ? 0.29 : -0.43}>
        {parts.filter(p => p.mount !== "head" && p.mount !== "eye").map(renderPart)}
        <group ref={head} position-y={0.73}>
          {parts.filter(p => p.mount === "head" || p.mount === "eye").map(renderPart)}
        </group>
        {analyst && <Notebook />}
      </group>
    </group>
  );
}
