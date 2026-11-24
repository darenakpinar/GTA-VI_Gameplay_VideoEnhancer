"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import "./lab-visual.css";
import { LAB_STATIONS } from "./stations";

const LabScene = dynamic(() => import("./lab-scene"), { ssr: false });

const serverSnapshot = () => false;
const noSubscription = () => () => {};
let webglAvailable: boolean | undefined;

function supportsWebgl() {
  if (webglAvailable !== undefined) return webglAvailable;
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    webglAvailable = Boolean(context);
    context?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglAvailable = false;
  }
  return webglAvailable;
}

function subscribeToTab(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

class SceneBoundary extends Component<{ children: ReactNode; onFailure: () => void }, { failed: boolean }> {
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

export function LabVisual({ activeStage, paused }: { activeStage: number; paused: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const available = useSyncExternalStore(noSubscription, supportsWebgl, serverSnapshot);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [inView, setInView] = useState(true);
  const tabHidden = useSyncExternalStore(subscribeToTab, () => document.hidden, serverSnapshot);
  const animated = !paused && inView && !tabHidden;
  const showScene = ready && !failed;

  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={root} className="lab-visual" aria-hidden data-testid="lab-visual" data-renderer={showScene ? "webgl" : "static"} data-animated={animated && showScene}>
      {!showScene && <LabBlueprint activeStage={activeStage} />}
      {available && !failed && (
        <SceneBoundary onFailure={() => setFailed(true)}>
          <div className="lab-visual-canvas" data-ready={showScene}>
            <LabScene activeStage={activeStage} animated={animated} onReady={() => setReady(true)} onFailure={() => setFailed(true)} />
          </div>
        </SceneBoundary>
      )}
    </div>
  );
}

function LabBlueprint({ activeStage }: { activeStage: number }) {
  return (
    <div className="lab-visual-blueprint">
      <div className="lab-visual-deck">
        {LAB_STATIONS.map((station, index) => (
          <div key={station.label} data-active={index === activeStage} className="lab-visual-station" style={{ "--station-color": station.color } as CSSProperties}>
            <div className="lab-visual-machine" data-station={index}><i /><i /><i /></div>
            <div className="lab-visual-robot"><i /><b /></div>
            <span className="lab-visual-label">{station.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
