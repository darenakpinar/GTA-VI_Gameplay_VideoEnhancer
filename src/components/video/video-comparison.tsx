"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  Columns2,
  Download,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SplitSquareHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatResolution, formatTimecode } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ComparisonVideo {
  /** Any URL a <video> can play: a backend result URL, an object URL, a static file. */
  src: string;
  /** Label shown on the stage. */
  label?: string;
  poster?: string;
}

export type ComparisonMode = "slider" | "side-by-side";

export interface VideoComparisonProps {
  original: ComparisonVideo;
  enhanced: ComparisonVideo;
  /** Width / height of the stage. Defaults to 16:9. */
  aspectRatio?: number;
  /** Persistent note rendered on the stage, e.g. to mark an illustrative sample. */
  badge?: string;
  loop?: boolean;
  /** Play a muted preview only while its stage is visible and motion is allowed. */
  autoPlayWhenVisible?: boolean;
  /** Hide the transport and source metadata for an inline preview. */
  stageOnly?: boolean;
  /** Set false for silent sources to hide the mute control. */
  hasAudio?: boolean;
  defaultMode?: ComparisonMode;
  /**
   * How the right-hand video was produced, in the backend's own words, e.g.
   * "Standard Enhancement · FFmpeg (conventional, not AI)". Shown with the
   * measured resolutions so the comparison never implies more than was done.
   */
  processing?: string;
  /** Adds a download button for the processed file to the transport. */
  download?: { href: string; fileName: string };
  className?: string;
}

interface MediaInfo {
  width: number;
  height: number;
  duration: number;
}

const DRIFT_TOLERANCE_S = 0.08;
const AUTOPLAY_VISIBILITY = 0.25;
const MEDIA_EVENTS = ["loadedmetadata", "durationchange", "emptied", "error"] as const;

/**
 * Reads a video element's intrinsic size, duration and error state.
 *
 * This subscribes to the element rather than using React event props because
 * a server-rendered <video> can finish loading before hydration attaches
 * handlers, in which case `onLoadedMetadata` would never fire.
 */
function useMediaInfo(ref: React.RefObject<HTMLVideoElement | null>): { info: MediaInfo | null; failed: boolean } {
  const subscribe = useCallback(
    (notify: () => void) => {
      const video = ref.current;
      if (!video) return () => {};
      MEDIA_EVENTS.forEach((event) => video.addEventListener(event, notify));
      return () => MEDIA_EVENTS.forEach((event) => video.removeEventListener(event, notify));
    },
    [ref],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      const video = ref.current;
      if (!video) return "";
      if (video.error) return "error";
      if (video.readyState < 1 || video.videoWidth === 0) return "";
      return `${video.videoWidth}x${video.videoHeight}x${video.duration}`;
    },
    () => "",
  );
  return useMemo(() => {
    if (snapshot === "error") return { info: null, failed: true };
    if (snapshot === "") return { info: null, failed: false };
    const [width, height, duration] = snapshot.split("x").map(Number);
    return { info: { width, height, duration: Number.isFinite(duration) ? duration : 0 }, failed: false };
  }, [snapshot]);
}

/**
 * Before/after player. Two <video> elements share one transport: the
 * enhanced video is the clock (and the only audible track) and the original
 * is kept in step with it.
 *
 * It plays whatever two URLs it is given: the bundled illustrative pair, or a
 * real upload next to its real output from the backend. The resolutions under
 * the stage are read from the decoded videos, not passed in.
 */
export function VideoComparison({
  original,
  enhanced,
  aspectRatio = 16 / 9,
  badge,
  loop = true,
  autoPlayWhenVisible = false,
  stageOnly = false,
  hasAudio = true,
  defaultMode = "slider",
  processing,
  download,
  className,
}: VideoComparisonProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const originalRef = useRef<HTMLVideoElement>(null);
  const enhancedRef = useRef<HTMLVideoElement>(null);
  const draggingRef = useRef(false);
  const userPausedRef = useRef(false);
  const stageVisibleRef = useRef(true);
  const scrubId = useId();

  const [mode, setMode] = useState<ComparisonMode>(defaultMode);
  const [position, setPosition] = useState(50);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [muted, setMuted] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const originalMedia = useMediaInfo(originalRef);
  const enhancedMedia = useMediaInfo(enhancedRef);
  const originalSize = originalMedia.info;
  const enhancedSize = enhancedMedia.info;
  const failed = originalMedia.failed || enhancedMedia.failed;
  const ready = originalSize !== null && enhancedSize !== null;
  const duration = enhancedSize?.duration ?? 0;

  const play = useCallback(() => {
    const master = enhancedRef.current;
    const follower = originalRef.current;
    if (!master || !follower) return;
    follower.currentTime = master.currentTime;
    void Promise.all([master.play(), follower.play()]).catch(() => {
      // Autoplay policies or a torn-down element; the UI stays paused.
    });
  }, []);

  const pause = useCallback(() => {
    enhancedRef.current?.pause();
    originalRef.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    const wasPlaying = enhancedRef.current?.paused === false;
    userPausedRef.current = wasPlaying;
    if (wasPlaying) pause();
    else play();
  }, [pause, play]);

  const seek = useCallback((time: number) => {
    const master = enhancedRef.current;
    const follower = originalRef.current;
    if (!master || !follower) return;
    master.currentTime = time;
    follower.currentTime = time;
    setCurrentTime(time);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!autoPlayWhenVisible || !ready || failed || !stage || typeof IntersectionObserver === "undefined") return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;

    const updatePlayback = () => {
      stageVisibleRef.current = inView && !document.hidden;
      const master = enhancedRef.current;
      if (!stageVisibleRef.current) {
        pause();
      } else if (!motion.matches && !userPausedRef.current && master?.paused && master.muted) {
        play();
      }
    };

    const onMotionChange = () => {
      if (motion.matches) pause();
      else updatePlayback();
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= AUTOPLAY_VISIBILITY;
      updatePlayback();
    }, { threshold: AUTOPLAY_VISIBILITY });

    observer.observe(stage);
    document.addEventListener("visibilitychange", updatePlayback);
    motion.addEventListener("change", onMotionChange);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", updatePlayback);
      motion.removeEventListener("change", onMotionChange);
    };
  }, [autoPlayWhenVisible, failed, pause, play, ready]);

  // Keep the follower within a few frames of the master while playing.
  useEffect(() => {
    if (!playing) return;
    const interval = setInterval(() => {
      const master = enhancedRef.current;
      const follower = originalRef.current;
      if (!master || !follower) return;
      if (Math.abs(follower.currentTime - master.currentTime) > DRIFT_TOLERANCE_S) {
        follower.currentTime = master.currentTime;
      }
      if (follower.paused && !master.paused && !follower.ended) void follower.play().catch(() => {});
    }, 250);
    return () => clearInterval(interval);
  }, [playing]);

  // Stop playback when the player unmounts or its route is hidden.
  useEffect(() => {
    const master = enhancedRef.current;
    const follower = originalRef.current;
    return () => {
      master?.pause();
      follower?.pause();
    };
  }, []);

  // Track native fullscreen and close the CSS fallback with Escape.
  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setExpanded(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) setExpanded(false);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const toggleExpanded = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    if (expanded) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      setExpanded(false);
      return;
    }
    setExpanded(true);
    // Native fullscreen where available; otherwise the fixed overlay styling is the expanded view.
    if (document.fullscreenEnabled && root.requestFullscreen) {
      void root.requestFullscreen().catch(() => {});
    }
  }, [expanded]);

  const positionFromPointer = useCallback((clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    setPosition(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)));
  }, []);

  const onHandleKeyDown = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 2;
    if (event.key === "ArrowLeft") setPosition((p) => Math.max(0, p - step));
    else if (event.key === "ArrowRight") setPosition((p) => Math.min(100, p + step));
    else if (event.key === "Home") setPosition(0);
    else if (event.key === "End") setPosition(100);
    else return;
    event.preventDefault();
  };

  const slider = mode === "slider";
  const originalLabel = original.label ?? "Original";
  const enhancedLabel = enhanced.label ?? "Enhanced";
  const expandedStageWidth = `min(100%, calc((100dvh - 9rem) * ${slider ? aspectRatio : aspectRatio * 2}))`;

  return (
    <div
      ref={rootRef}
      data-expanded={expanded || undefined}
      className={cn(
        "flex flex-col gap-3",
        expanded && "fixed inset-0 z-50 justify-center overflow-y-auto bg-background p-4 sm:p-8",
        className,
      )}
    >
      <div
        ref={stageRef}
        className={cn(
          "relative mx-auto w-full overflow-hidden rounded-2xl bg-slate-950 shadow-lift ring-1 ring-slate-900/10",
          !slider && "grid grid-cols-1 gap-0.5 sm:grid-cols-2",
        )}
        style={{
          aspectRatio: slider ? aspectRatio : undefined,
          width: expanded ? expandedStageWidth : undefined,
        }}
      >
        {/* Enhanced: the full frame in slider mode, the right-hand pane otherwise. */}
        <div className={cn(slider ? "absolute inset-0" : "relative")} style={{ aspectRatio: slider ? undefined : aspectRatio }}>
          <video
            ref={enhancedRef}
            src={enhanced.src}
            poster={enhanced.poster}
            muted={muted}
            playsInline
            preload="auto"
            className="size-full object-contain"
            aria-label={`${enhancedLabel} video`}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false);
              originalRef.current?.pause();
            }}
            onWaiting={() => originalRef.current?.pause()}
            onTimeUpdate={stageOnly ? undefined : (event) => setCurrentTime(event.currentTarget.currentTime)}
            onEnded={() => {
              if (loop && !userPausedRef.current && (!autoPlayWhenVisible || stageVisibleRef.current)) {
                seek(0);
                play();
              } else {
                setPlaying(false);
              }
            }}
          />
          <StageLabel className="top-3 right-3">{enhancedLabel}</StageLabel>
        </div>

        {/* Original: clipped to the left of the divider in slider mode. */}
        <div
          className={cn(slider ? "absolute inset-0" : "relative sm:order-first")}
          style={
            slider
              ? { clipPath: `inset(0 ${100 - position}% 0 0)` }
              : { aspectRatio }
          }
        >
          <video
            ref={originalRef}
            src={original.src}
            poster={original.poster}
            muted
            playsInline
            preload="auto"
            className="size-full bg-slate-950 object-contain"
            aria-label={`${originalLabel} video`}
          />
          <StageLabel className="top-3 left-3">{originalLabel}</StageLabel>
        </div>

        {/* Click anywhere on the picture to play or pause. */}
        <button
          type="button"
          onClick={toggle}
          disabled={!ready || failed}
          aria-label={playing ? "Pause comparison" : "Play comparison"}
          className="group/playback absolute inset-0 cursor-pointer rounded-2xl focus-visible:ring-4 focus-visible:ring-primary/60 focus-visible:outline-none focus-visible:ring-inset disabled:cursor-default"
        >
          {stageOnly && ready && !failed && (
            <span
              aria-hidden
              className={cn(
                "absolute bottom-3 left-3 flex size-8 items-center justify-center rounded-full bg-slate-950/75 text-white",
                playing && "opacity-0 group-hover/playback:opacity-100 group-focus-visible/playback:opacity-100",
              )}
            >
              {playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
            </span>
          )}
        </button>

        {slider && ready && !failed && (
          <div
            role="slider"
            tabIndex={0}
            aria-label="Comparison position"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(position)}
            aria-valuetext={`${Math.round(position)}% ${originalLabel}`}
            onKeyDown={onHandleKeyDown}
            onPointerDown={(event) => {
              draggingRef.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              positionFromPointer(event.clientX);
            }}
            onPointerMove={(event) => {
              if (draggingRef.current) positionFromPointer(event.clientX);
            }}
            onPointerUp={(event) => {
              draggingRef.current = false;
              event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
            className="group/handle absolute inset-y-0 z-10 flex w-11 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none"
            style={{ left: `${position}%` }}
          >
            <span aria-hidden className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgb(15_23_42/0.25)]" />
            <span
              aria-hidden
              className="relative flex size-10 items-center justify-center rounded-full bg-white text-graphite shadow-lift ring-1 ring-slate-900/10 transition-transform group-hover/handle:scale-105 group-focus-visible/handle:ring-4 group-focus-visible/handle:ring-primary/60 group-active/handle:scale-95"
            >
              <SplitSquareHorizontal className="size-4.5" />
            </span>
          </div>
        )}

        {badge && (
          <span className="pointer-events-none absolute bottom-3 left-1/2 z-10 max-w-[calc(100%-1.5rem)] -translate-x-1/2 truncate rounded-full bg-primary px-3 py-1.5 font-mono text-[0.65rem] font-semibold tracking-[0.08em] text-primary-foreground uppercase shadow-soft">
            {badge}
          </span>
        )}

        {!ready && !failed && (
          <div
            role="status"
            className="absolute inset-0 z-20 flex items-center justify-center bg-secondary bg-[linear-gradient(110deg,transparent_30%,var(--color-card)_50%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-shimmer"
          >
            <span className="text-sm text-muted-foreground">Loading comparison…</span>
          </div>
        )}

        {failed && (
          <div role="alert" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-secondary px-6 text-center">
            <AlertTriangle className="size-6 text-warning" aria-hidden />
            <p className="text-sm font-medium text-foreground">This comparison could not be loaded.</p>
            <p className="text-sm text-muted-foreground">
              One of the two videos failed to load or decode. Nothing is shown in its place.
            </p>
          </div>
        )}
      </div>

      {!stageOnly && (
        <>
          {/* Transport */}
          <div
            className="mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border-tint bg-card px-3 py-2 shadow-hairline"
            style={{ width: expanded ? expandedStageWidth : undefined }}
          >
            <Button
              type="button"
              variant="dark"
              size="icon"
              onClick={toggle}
              disabled={!ready || failed}
              aria-label={playing ? "Pause" : "Play"}
              className="rounded-full"
            >
              {playing ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
            </Button>

            <div className="flex min-w-40 flex-1 items-center gap-3">
              <span className="w-9 text-right font-mono text-xs text-muted-foreground tabular-nums">
                {formatTimecode(currentTime)}
              </span>
              <label htmlFor={scrubId} className="sr-only">
                Seek
              </label>
              <input
                id={scrubId}
                type="range"
                className="range flex-1"
                min={0}
                max={duration || 0}
                step={0.01}
                value={Math.min(currentTime, duration || 0)}
                disabled={!ready || failed}
                onChange={(event) => seek(Number(event.target.value))}
                aria-valuetext={`${formatTimecode(currentTime)} of ${formatTimecode(duration)}`}
                style={{ "--range-fill": `${duration ? (currentTime / duration) * 100 : 0}%` } as React.CSSProperties}
              />
              <span className="w-9 font-mono text-xs text-muted-foreground tabular-nums">{formatTimecode(duration)}</span>
            </div>

            <div className="flex items-center gap-1">
              <div role="group" aria-label="Comparison layout" className="flex rounded-xl bg-secondary p-1">
                <ModeButton active={slider} onClick={() => setMode("slider")} label="Slider">
                  <SplitSquareHorizontal />
                </ModeButton>
                <ModeButton active={!slider} onClick={() => setMode("side-by-side")} label="Side by side">
                  <Columns2 />
                </ModeButton>
              </div>
              {hasAudio && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setMuted((value) => !value)}
                  aria-label={muted ? "Unmute" : "Mute"}
                  aria-pressed={!muted}
                >
                  {muted ? <VolumeX /> : <Volume2 />}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={toggleExpanded}
                aria-label={expanded ? "Exit expanded view" : "Expanded view"}
                aria-pressed={expanded}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </Button>
              {download && (
                <Button asChild variant="ghost" size="icon">
                  <a href={download.href} download={download.fileName} aria-label={`Download ${enhancedLabel} video`}>
                    <Download />
                  </a>
                </Button>
              )}
            </div>
          </div>

          {/* Source metadata */}
          <dl
            className="mx-auto flex w-full flex-wrap gap-x-6 gap-y-1 px-1 font-mono text-xs text-muted-foreground"
            style={{ width: expanded ? expandedStageWidth : undefined }}
          >
            <MetaItem term={originalLabel} value={originalSize ? formatResolution(originalSize.width, originalSize.height) : "—"} />
            <MetaItem term={enhancedLabel} value={enhancedSize ? formatResolution(enhancedSize.width, enhancedSize.height) : "—"} />
            <MetaItem term="Length" value={duration ? formatTimecode(duration) : "—"} />
            {processing && <MetaItem term="Processing" value={processing} />}
          </dl>
        </>
      )}
    </div>
  );
}

function StageLabel({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "pointer-events-none absolute z-[5] rounded-full bg-slate-950/70 px-2.5 py-1 font-mono text-[0.65rem] font-medium tracking-[0.08em] text-white uppercase backdrop-blur-sm",
        className,
      )}
    >
      {children}
    </span>
  );
}

function ModeButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-8 cursor-pointer items-center justify-center rounded-lg transition-colors [&_svg]:size-4",
        active ? "bg-card text-primary shadow-hairline" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function MetaItem({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt>{term}</dt>
      <dd className="text-foreground tabular-nums">{value}</dd>
    </div>
  );
}
