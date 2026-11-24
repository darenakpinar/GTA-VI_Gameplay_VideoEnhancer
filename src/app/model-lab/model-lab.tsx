"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Component,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ArrowUpRight, Focus, Hand, Minus, MousePointer2, Network, Pause, Play, Plus, Scan } from "lucide-react";
import { API_BASE_URL } from "@/lib/config/site";
import { Logo } from "@/components/layout/logo";
import { StationAtlas } from "@/components/model-lab/StationAtlas";
import { agents, zones } from "@/components/model-lab/world";
import { isActive, type AgentSpec } from "@/components/model-lab/types";
import { agentMessage, SpeechBubble } from "@/components/model-lab/SpeechBubble";
import type { CameraInput } from "@/components/model-lab/Scene";

const Scene = dynamic(() => import("@/components/model-lab/Scene"), { ssr: false });
const serverFalse = () => false;
function motionListener(callback: () => void) {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
function visibilityListener(callback: () => void) {
  document.addEventListener("visibilitychange", callback);
  return () => document.removeEventListener("visibilitychange", callback);
}
class RendererBoundary extends Component<{ onFailure: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFailure();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(value, limit));
const activeCount = agents.filter((a) => isActive(a.state)).length;

export function ModelLab() {
  const hidden = useSyncExternalStore(visibilityListener, () => document.hidden, serverFalse);
  const [workers, setWorkers] = useState<number | null>(null);
  useEffect(() => {
    if (!API_BASE_URL || hidden) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(`${API_BASE_URL?.replace(/\/$/, "")}/api/v1/lab/status`, {
          signal: controller.signal, cache: "no-store",
        });
        const status = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setWorkers(Number.isInteger(status?.workersOnline) ? status.workersOnline : null);
      } catch {
        if (!controller.signal.aborted) setWorkers(null);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 30000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [hidden]);
  const [ready, setReady] = useState(false),
    [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1),
    [dragging, setDragging] = useState(false);
  const [motion, setMotion] = useState<boolean | null>(null);
  const reduced = useSyncExternalStore(
    motionListener,
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    serverFalse,
  );
  const animated = motion ?? !reduced;
  const [speech, setSpeech] = useState<{ id: string; text: string; serial: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastSpeech = useRef(""),
    serial = useRef(0);
  const hovered = useRef<string | null>(null);
  const nodes = useRef(new Map<string, HTMLElement>()),
    labels = useRef(new Map<string, HTMLElement>());
  const input = useRef<CameraInput>({ x: 0, y: 0, panX: 0, panY: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const [recovering, setRecovering] = useState<string | null>(null);
  const onRecovery = useCallback((id: string | null) => {
    setRecovering(id);
    if (id) {
      if (hovered.current === id) hovered.current = null;
      setSpeech((current) => (current?.id === id ? null : current));
    }
  }, []);
  const onReady = useCallback(() => setReady(true), []);
  const onFailure = useCallback(() => setFailed(true), []);
  useEffect(() => () => clearTimeout(timer.current), []);
  function speak(agent: AgentSpec) {
    if (!isActive(agent.state) || (!failed && agent.id === recovering)) return;
    const text = agentMessage(agent, lastSpeech.current);
    lastSpeech.current = text;
    clearTimeout(timer.current);
    setSpeech({ id: agent.id, text, serial: ++serial.current });
    timer.current = setTimeout(() => setSpeech(null), 2800);
  }
  function reset() {
    drawRef.current();
    setZoom(1);
    input.current.panX = 0;
    input.current.panY = 0;
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    drawRef.current();
    input.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    input.current.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x,
      dy = e.clientY - drag.current.y;
    if (Math.hypot(dx, dy) > 5 && !drag.current.moved) {
      drag.current.moved = true;
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      setSpeech(null);
    }
    if (drag.current.moved) {
      input.current.panX = clamp(drag.current.px + dx, rect.width * zoom * 0.75);
      input.current.panY = clamp(drag.current.py + dy, rect.height * zoom * 0.62);
    }
  }
  function release() {
    drag.current = null;
    setDragging(false);
  }
  const live = ready && !failed;
  return (
    <div className="model-lab">
      <header className="ml-header">
        <Link href="/" aria-label="FORGE home" className="ml-logo">
          <Logo />
        </Link>
        <span className="ml-header-divider" />
        <span className="ml-division">Research division</span>
        <Link className="ml-exit" href="/ecosystem">
          Exit lab <ArrowUpRight size={14} />
        </Link>
      </header>
      <section className="ml-universe" aria-labelledby="model-lab-title">
        <div className="ml-intro">
          <div className="ml-eyebrow">
            <Network size={14} /> Agent ecosystem
          </div>
          <h1 id="model-lab-title">
            Model Lab<span>.</span>
          </h1>
          <p>Inside the world of autonomous workers.</p>
        </div>
        <div className="ml-status">
          <i data-paused={!animated || failed} />
          {failed ? "Station atlas" : !live ? "Opening lab" : !animated ? "Simulation paused" : "Live simulation"}
        </div>
        <div
          className="ml-stage"
          data-live={live}
          data-dragging={dragging}
          onPointerMove={move}
          onPointerDown={(e) => {
            if (e.button === 0)
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                px: input.current.panX,
                py: input.current.panY,
                moved: false,
              };
          }}
          onPointerUp={release}
          onLostPointerCapture={release}
          onPointerCancel={release}
          onPointerLeave={() => {
            if (!drag.current?.moved) {
              release();
              input.current.x = 0;
              input.current.y = 0;
            }
          }}
        >
          {!live && <StationAtlas speak={speak} speech={speech} />}
          {!failed && (
            <RendererBoundary onFailure={onFailure}>
              <Scene
                {...{
                  nodes,
                  labels,
                  hovered,
                  input,
                  zoom,
                  animated,
                  hidden,
                  drawRef,
                  onReady,
                  onFailure,
                  onRecovery,
                }}
              />
            </RendererBoundary>
          )}
          <div className="ml-anchors" hidden={!live}>
            {zones.map((zone) => (
              <div
                className="ml-anchor"
                key={zone.id}
                ref={(el) => {
                  if (el) labels.current.set(zone.id, el);
                  else labels.current.delete(zone.id);
                }}
              >
                <span className="ml-station-label" style={{ "--zone": zone.color } as CSSProperties}>
                  <i />
                  {zone.name}
                </span>
              </div>
            ))}
            {agents.map((agent) => (
              <div
                className="ml-anchor"
                key={agent.id}
                hidden={agent.id === recovering}
                ref={(el) => {
                  if (el) nodes.current.set(agent.id, el);
                  else nodes.current.delete(agent.id);
                }}
              >
                {isActive(agent.state) ? (
                  <button
                    className="ml-agent-hit"
                    aria-label={agent.id + ", " + agent.state + ", " + agent.zone.name}
                    onPointerEnter={() => {
                      hovered.current = agent.id;
                      drawRef.current();
                    }}
                    onPointerLeave={() => {
                      hovered.current = null;
                      drawRef.current();
                    }}
                    onFocus={() => {
                      hovered.current = agent.id;
                      drawRef.current();
                    }}
                    onBlur={() => {
                      hovered.current = null;
                      drawRef.current();
                    }}
                    onClick={() => speak(agent)}
                  >
                    {speech?.id === agent.id && (
                      <SpeechBubble key={speech.serial} id={agent.id} text={speech.text} />
                    )}
                  </button>
                ) : agent.state === "sleepy" ? (
                  <span className="ml-sleep" aria-label="Sleeping agent">
                    z<span>z</span>
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
        <div className="ml-field-info">
          <span>
            <i />
            {activeCount - (live && recovering ? 1 : 0)} active agents
          </span>
          <span>
            <i />
            {agents.length - activeCount} resting
          </span>
          {API_BASE_URL && <span>{workers === null ? "Worker status unavailable" : `${workers} processing worker${workers === 1 ? "" : "s"} online`}</span>}
          {live && recovering && (
            <span className="ml-recovery" role="status">
              <i />
              {recovering} regenerating
            </span>
          )}
        </div>
        {live && (
          <div className="ml-tools" aria-label="World controls">
            <button
              aria-label="Zoom out"
              title="Zoom out"
              disabled={zoom <= 0.75}
              onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}
            >
              <Minus />
            </button>
            <output aria-label="World zoom">{Math.round(zoom * 100)}%</output>
            <button
              aria-label="Zoom in"
              title="Zoom in"
              disabled={zoom >= 2.5}
              onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}
            >
              <Plus />
            </button>
            <b />
            <button aria-label="Recenter world" title="Recenter world" onClick={reset}>
              <Focus />
            </button>
            <b />
            <button
              aria-label={animated ? "Pause simulation" : "Resume simulation"}
              title={animated ? "Pause simulation" : "Resume simulation"}
              onClick={() => setMotion(!animated)}
            >
              {animated ? <Pause /> : <Play />}
            </button>
          </div>
        )}
      </section>
      <footer className="ml-footer">
        <div>
          <Scan size={14} />
          <strong>World overview</strong>
          <i />
          {String(zones.length).padStart(2, "0")} zones
        </div>
        <div className="ml-hints">
          {live && (
            <span>
              <Hand />
              Drag to pan
            </span>
          )}
          <span>
            <MousePointer2 />
            Select an agent
          </span>
        </div>
      </footer>
      <span className="sr-only" aria-live="polite">
        {speech ? speech.id + " says " + speech.text : ""}
      </span>
    </div>
  );
}
