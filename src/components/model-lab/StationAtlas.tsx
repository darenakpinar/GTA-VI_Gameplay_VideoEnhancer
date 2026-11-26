import { landscapeWorld, portraitWorld, type LabWorld } from "./world";
import { isActive, type AgentSpec, type Point } from "./types";
import { SpeechBubble } from "./SpeechBubble";
import type { CSSProperties } from "react";

interface AtlasProps {
  speak: (agent: AgentSpec) => void;
  speech: { id: string; text: string; serial: number } | null;
}

function mapLayout(world: LabWorld, portrait: boolean) {
  const width = portrait ? 16 : 29.2,
    height = portrait ? 27 : 17.2;
  const cameraY = portrait ? 0.9 : 0.58;
  const distance = Math.hypot(15, 14.75, 15);
  function project([x, y, z]: Point) {
    const depth = (x + z) * Math.SQRT1_2;
    const vertical = ((y - cameraY) * Math.SQRT2 * 15) / distance - (depth * 14.75) / distance;
    return { left: 50 + (100 * (x - z) * Math.SQRT1_2) / width + "%", top: 50 - (100 * vertical) / height + "%" };
  }
  const workers = world.agents.map((agent) => {
    const [x, y, z] = agent.position,
      destination = agent.destination;
    const f = (1 - Math.cos(agent.phase * 0.33)) * 0.5;
    return {
      agent,
      style: project([
        destination ? x + (destination[0] - x) * f : x,
        y + agent.scale * 0.6,
        destination ? z + (destination[2] - z) * f : z,
      ]),
    };
  });
  const labels = world.zones.map((zone) => ({
    zone,
    style: project([zone.position[0] + zone.width * 0.41, -0.77, zone.position[2] + zone.depth * 0.41]),
  }));
  return { workers, labels, shape: portrait ? "portrait" : "landscape" };
}
const maps = [mapLayout(landscapeWorld, false), mapLayout(portraitWorld, true)];

export function StationAtlas({ speak, speech }: AtlasProps) {
  return (
    <div className="ml-atlas" aria-label="Lab stations">
      {maps.map(({ workers, labels, shape }) => (
        <div className={"ml-atlas-map " + shape} key={shape}>
          {labels.map(({ zone, style }) => (
            <div className="ml-map-anchor" key={zone.id} style={style}>
              <span className="ml-station-label" style={{ "--zone": zone.color } as CSSProperties}>
                <i />
                {zone.name}
              </span>
            </div>
          ))}
          {workers
            .filter((w) => isActive(w.agent.state))
            .map(({ agent, style }) => (
              <div className="ml-map-anchor" style={style} key={agent.id}>
                <button
                  className="ml-agent-hit"
                  aria-label={agent.id + ", " + agent.state + ", " + agent.zone.name}
                  onClick={() => speak(agent)}
                >
                  {speech?.id === agent.id && (
                    <SpeechBubble key={speech.serial} id={agent.id} text={speech.text} />
                  )}
                </button>
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}
