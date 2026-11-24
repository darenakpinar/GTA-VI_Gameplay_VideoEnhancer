"use client";

import dynamic from "next/dynamic";
import { Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const LiquidMetalScene = dynamic(() => import("./liquid-metal-scene"), { ssr: false });
const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(onChange: () => void) {
  const preference = window.matchMedia(MOTION_QUERY);
  preference.addEventListener("change", onChange);
  return () => preference.removeEventListener("change", onChange);
}

export function MotionStudy() {
  const stage = useRef<HTMLDivElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const liveTime = useRef(0);
  const [view, setView] = useState<"film" | "live">("film");
  const [startTime, setStartTime] = useState(0);
  const [liveReady, setLiveReady] = useState(false);
  const [liveUnavailable, setLiveUnavailable] = useState(false);
  const [inView, setInView] = useState(false);
  const [playOverride, setPlayOverride] = useState<boolean | null>(null);
  const reducedMotion = useSyncExternalStore(subscribeToMotion, () => window.matchMedia(MOTION_QUERY).matches, () => true);
  const playRequested = playOverride ?? !reducedMotion;
  const playing = inView && playRequested;
  const showLive = view === "live" && liveReady;

  useEffect(() => {
    const target = stage.current;
    if (!target) return;
    let visible = typeof IntersectionObserver === "undefined";
    const sync = () => setInView(visible && !document.hidden);
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer?.observe(target);
    document.addEventListener("visibilitychange", sync);
    if (!observer) window.requestAnimationFrame(sync);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  useEffect(() => {
    const video = film.current;
    if (!video) return;
    if (view === "live" || !playing) {
      video.pause();
      return;
    }
    let active = true;
    void video.play().catch((error: unknown) => {
      if (active && error instanceof DOMException && error.name === "NotAllowedError") setPlayOverride(false);
    });
    return () => { active = false; };
  }, [playing, view]);

  const rememberTime = useCallback((seconds: number) => { liveTime.current = seconds; }, []);
  const ready = useCallback(() => setLiveReady(true), []);
  const recover = useCallback(() => {
    if (film.current?.readyState) film.current.currentTime = liveTime.current;
    setLiveUnavailable(true);
    setView("film");
    setLiveReady(false);
  }, []);

  function selectLive() {
    if (view === "live" || liveUnavailable) return;
    const currentTime = film.current?.currentTime ?? 0;
    liveTime.current = currentTime;
    setStartTime(currentTime);
    setView("live");
  }

  function selectFilm() {
    if (view === "film") return;
    if (liveReady && film.current?.readyState) film.current.currentTime = liveTime.current;
    setView("film");
    setLiveReady(false);
  }

  function togglePlayback() {
    if (!playRequested && view === "film") void film.current?.play().catch(() => {});
    setPlayOverride(!playRequested);
  }

  return (
    <figure className="model-lab-viewer">
      <div ref={stage} className="model-lab-theater" data-renderer={showLive ? "webgl" : "film"}>
        <video
          ref={film}
          src="/model-lab/liquid-metal.mp4"
          poster="/model-lab/liquid-metal.webp"
          playsInline
          muted
          loop
          preload="metadata"
          aria-label="Liquid chrome sculpture and four floating droplets in a dark studio"
          aria-hidden={showLive || undefined}
        />
        {view === "live" && (
          <div className="model-lab-live" data-ready={liveReady} role="img" aria-label="Live 3D liquid chrome sculpture in motion">
            <LiquidMetalScene playing={playing && liveReady} startTime={startTime} onReady={ready} onTime={rememberTime} onError={recover} />
          </div>
        )}
      </div>
      <figcaption className="model-lab-toolbar">
        <p aria-live="polite">{liveUnavailable ? "Live 3D unavailable · Blender render" : view === "live" && !liveReady ? "Loading live 3D…" : "8-second loop · 60 FPS"}</p>
        <div className="model-lab-view-controls">
          <div className="model-lab-render-modes" role="group" aria-label="Rendering mode">
            <button type="button" aria-pressed={view === "film"} onClick={selectFilm}>Blender render</button>
            <button type="button" aria-pressed={view === "live"} onClick={selectLive} disabled={liveUnavailable}>Live 3D</button>
          </div>
          <button type="button" onClick={togglePlayback} className="model-lab-motion-button" aria-label={playRequested ? "Pause animation" : "Play animation"}>
            {playRequested ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
        </div>
      </figcaption>
    </figure>
  );
}
