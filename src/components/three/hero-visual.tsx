"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { HeroFallback } from "./hero-fallback";

// three.js is large and needs the DOM: load it client-side, after first paint.
const HeroScene = dynamic(() => import("./hero-scene"), { ssr: false });

let webglSupport: boolean | null = null;

function detectWebGL(): boolean {
  if (webglSupport === null) {
    try {
      const canvas = document.createElement("canvas");
      webglSupport = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
    } catch {
      webglSupport = false;
    }
  }
  return webglSupport;
}

const subscribeNever = () => () => {};

/** Falls back to the static artwork if the 3D scene throws while rendering. */
class SceneBoundary extends Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Hero artwork container. Always renders the static illustration first, then
 * cross-fades to the live 3D scene once it is running. Without WebGL (or if
 * the context is lost) the illustration simply stays.
 */
export function HeroVisual({ className, compact = false }: { className?: string; compact?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const supported = useSyncExternalStore(subscribeNever, detectWebGL, () => false);
  const reducedMotion = useReducedMotion() ?? false;
  const [inView, setInView] = useState(!compact);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      rootMargin: "120px",
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const live = supported && !broken && (!compact || (!reducedMotion && (inView || ready)));

  return (
    <div
      ref={containerRef}
      data-testid="hero-visual"
      data-mode={live && ready ? "webgl" : "static"}
      aria-hidden
      className={cn("pointer-events-none relative aspect-[5/4] w-full select-none", className)}
    >
      <HeroFallback
        className={cn(
          "absolute inset-0 size-full transition-opacity duration-1000",
          live && ready ? "opacity-0" : "opacity-100",
        )}
      />
      {live && (
        <div
          className={cn(
            "absolute inset-0 transition-[opacity,transform] duration-[1400ms] ease-out",
            ready ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
          )}
        >
          <SceneBoundary onError={() => setBroken(true)}>
            <HeroScene
              paused={!inView}
              reducedMotion={reducedMotion}
              compact={compact}
              onReady={() => setReady(true)}
              onContextLost={() => setBroken(true)}
            />
          </SceneBoundary>
        </div>
      )}
    </div>
  );
}
