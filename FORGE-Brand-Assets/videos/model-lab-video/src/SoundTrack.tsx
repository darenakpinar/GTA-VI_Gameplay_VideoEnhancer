import React from 'react';
import { Audio, Sequence, interpolate, staticFile } from 'remotion';
import peaks from './data/sfx-peaks.json';
import { CAPTION, DURATION, END, FLOW, LINE_GROW, LOCK, SCRAMBLE_WINDOW } from './timeline';
import { EVT } from './track';

// Sound design (video-shotcraft sound-design.md): film vocabulary — whoosh for camera moves, real camera click for
// the agent clicks, soft hits for flyline arrivals, rising sweep -> impact -> sparkle into the brand card. All files have
// documented Mixkit sources (public/audio/SOURCES.md). Every cue is pinned
// relative to its shot and aligned by the sample's own peak (sfx-peaks.json, measured) minus the output-track offset.

/** Output audio-track offset for this pipeline (Remotion 4.0.484, AAC 48 kHz, mp4), measured after render (README.md). */
// Measured 2026-11-24: click-camera probes at f142/f236 landed +1.27 f late (AAC priming), residual after fix checked below.
export const OUTPUT_AUDIO_OFFSET_F = 1.27;
const PEAK_F = peaks as Record<string, number>;
const sfxFrom = (targetPeakF: number, src: string) => Math.max(0, Math.round(targetPeakF - (PEAK_F[src] ?? 0) - OUTPUT_AUDIO_OFFSET_F));

// The scramble decode runs from its start to the last glyph lock (0.85 of its window).
const SCRAMBLE_DECODE = { from: CAPTION.s2.start, to: CAPTION.s2.start + Math.round(SCRAMBLE_WINDOW * 0.85) + 4 };

type Cue = { from: number; src: string; volume: number; durationInFrames?: number; note: string };

export const SFX: Cue[] = [
  { from: sfxFrom(10, 'transition-soft.mp3'), src: 'transition-soft.mp3', volume: 0.6, note: 'open: footage fades in from blur' },
  { from: sfxFrom(EVT.fly1 + 12, 'zoom-futuristic.mp3'), src: 'zoom-futuristic.mp3', volume: 0.75, note: 's2: real zoom 100 -> 200 % into Training core (glide f55-80)' },
  { from: sfxFrom(SCRAMBLE_DECODE.from + 14, 'data-compute.mp3'), src: 'data-compute.mp3', volume: 0.75, durationInFrames: SCRAMBLE_DECODE.to - SCRAMBLE_DECODE.from, note: 's2: scramble telemetry decoding, window = the decode' },
  { from: sfxFrom(LOCK.a - 24, 'air-woosh-quick.mp3'), src: 'air-woosh-quick.mp3', volume: 0.45, note: 's2: reticle A flies in' },
  { from: sfxFrom(LOCK.a, 'click-camera.mp3'), src: 'click-camera.mp3', volume: 0.85, note: 's2: cursor clicks agent A = reticle lock (hit point)' },
  { from: sfxFrom(EVT.fly2 + 14, 'whoosh-fast.mp3'), src: 'whoosh-fast.mp3', volume: 0.9, note: 's3: pan across to Frame synthesis' },
  { from: sfxFrom(LOCK.b - 24, 'wind-swoosh-short.mp3'), src: 'wind-swoosh-short.mp3', volume: 0.5, note: 's3: reticle B flies in (alternate sample to A)' },
  { from: sfxFrom(LOCK.b, 'click-camera.mp3'), src: 'click-camera.mp3', volume: 0.95, note: 's3: cursor clicks agent B = reticle lock' },
  { from: sfxFrom(EVT.pullback + 6, 'air-woosh-deep.mp3'), src: 'air-woosh-deep.mp3', volume: 0.5, note: 's4: pull back to the whole world (motion starts f263)' },
  { from: sfxFrom(FLOW.line1 + 11, 'whoosh-electric.mp3'), src: 'whoosh-electric.mp3', volume: 0.6, durationInFrames: 40, note: 's4: flyline 1 grows ($FORGE -> agents)' },
  { from: sfxFrom(FLOW.line1 + LINE_GROW, 'hit-weak.mp3'), src: 'hit-weak.mp3', volume: 0.75, note: 's4: flyline 1 lands, AI agents node pulses' },
  { from: sfxFrom(FLOW.line2 + LINE_GROW, 'hit-weak.mp3'), src: 'hit-weak.mp3', volume: 0.65, note: 's4: flyline 2 lands, Sharper frames node pulses (stepped down)' },
  { from: sfxFrom(END.mark + 3, 'swoosh-slow.mp3'), src: 'swoosh-slow.mp3', volume: 0.42, durationInFrames: Math.round((PEAK_F['swoosh-slow.mp3'] ?? 0) + 8), note: 'outro: rising sweep peaks on the wordmark landing (documented Mixkit "Slow sweeping swoosh")' },
  { from: sfxFrom(END.mark + 3, 'impact-deep-whoosh.mp3'), src: 'impact-deep-whoosh.mp3', volume: 0.55, note: 'outro: wordmark lands (loudest SFX)' },
  { from: sfxFrom(END.mark + 26, 'shimmer-sparkle-sweep.mp3'), src: 'shimmer-sparkle-sweep.mp3', volume: 0.45, note: 'outro: sparkle tail peaks as the credit settles (light/)' },
];

// BGM: Mixkit "House Vibez" (Lily J, ~123 BPM, https://assets.mixkit.co/music/745/745.mp3), pre-trimmed to start 32 s in
// (fullest section) as house-vibez-from32s.mp3, so the workbench manifest can reference it without a trim field.
export const BGM_SRC = 'audio/house-vibez-from32s.mp3';
export const BGM_VOLUME = 0.18;

export const SoundTrack: React.FC<{ bgm: boolean }> = ({ bgm }) => (
  <>
    {bgm && (
      <Audio
        src={staticFile(BGM_SRC)}
        volume={(f) => interpolate(f, [0, 12, DURATION - 40, DURATION], [0, BGM_VOLUME, BGM_VOLUME, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })}
      />
    )}
    {SFX.map((s, i) => (
      <Sequence key={i} from={s.from} durationInFrames={s.durationInFrames ?? Math.max(1, DURATION - s.from)} name={s.note}>
        <Audio src={staticFile(`audio/${s.src}`)} volume={s.volume} />
      </Sequence>
    ))}
  </>
);
