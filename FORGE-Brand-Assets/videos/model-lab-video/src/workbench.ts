// Workbench manifest (video-shotcraft references/workbench.md): how this film decomposes into editable tracks.
// Every table is imported from the same sources the render uses (timeline.ts, SoundTrack.tsx), so there is no second
// copy of the timing. The picture is one unit (footage + overlays are locked to the recorded capture); its copy is
// editable in the inspector. Sound effects and music are separate tracks.
import React from 'react';
import { COPY, ModelLab } from './ModelLab';
import { BGM_SRC, BGM_VOLUME, SFX } from './SoundTrack';
import { C } from './theme';
import { DURATION } from './timeline';
import { FPS } from './track';

type PictureProps = { s1Line?: string; s2Line?: string; s3Line?: string; s4Line?: string; credit?: string };
const Picture: React.FC<PictureProps> = (p) => React.createElement(ModelLab, { bgm: false, audio: false, copy: p });
const Original: React.FC = () => React.createElement(ModelLab, { bgm: true });

const text = (key: keyof PictureProps, label: string, def: string) => ({ type: 'text', key, label, default: def });

export const WORKBENCH = {
  name: 'FORGE · Model Lab 13 s',
  fps: FPS,
  width: 1920,
  height: 1080,
  total: DURATION,
  background: C.lab,
  shots: [
    {
      id: 'picture',
      label: 'Model Lab — footage + overlays',
      from: 0,
      duration: DURATION,
      component: Picture as React.ComponentType<Record<string, unknown>>,
      props: { s1Line: COPY.s1.line, s2Line: COPY.s2.line, s3Line: COPY.s3.line, s4Line: COPY.s4.line, credit: COPY.credit },
      schema: [
        text('s1Line', 'Opening title', COPY.s1.line),
        text('s2Line', 'Telemetry (scramble, monospace)', COPY.s2.line),
        text('s3Line', 'Predict caption', COPY.s3.line),
        text('s4Line', '$FORGE caption', COPY.s4.line),
        text('credit', 'Team credit', COPY.credit),
      ],
    },
  ],
  sfx: SFX.map((s) => ({ from: s.from, duration: s.durationInFrames ?? DURATION - s.from, src: `audio/${s.src}`, volume: s.volume, label: s.note })),
  bgm: [{ from: 0, duration: DURATION, src: BGM_SRC, volume: BGM_VOLUME, label: 'House Vibez (Mixkit)' }],
  original: Original as React.ComponentType<Record<string, unknown>>,
};
