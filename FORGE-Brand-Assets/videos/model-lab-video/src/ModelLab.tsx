import React from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion';
import { Cursor } from './components/Cursor';
import { EndCard } from './components/EndCard';
import { Reticle } from './components/Reticle';
import { BlurSlideLine, Kicker, ScrambleLine } from './components/Text';
import { TokenFlow } from './components/TokenFlow';
import { E, seg } from './motion';
import { SoundTrack } from './SoundTrack';
import { C, FONT, SIZE } from './theme';
import { CAPTION, LOCK, SCRAMBLE_WINDOW, SHOTS } from './timeline';
import { AGENT_A, AGENT_B, BUBBLES, EVT, FOOTAGE_TRIM } from './track';

export type ModelLabProps = {
  bgm: boolean;
  /** false = picture only (the workbench plays the sound tables as separate tracks) */
  audio?: boolean;
  /** Copy overrides (workbench inspector); defaults are COPY below. */
  copy?: { s1Line?: string; s2Line?: string; s3Line?: string; s4Line?: string; credit?: string };
};

// Copy (rewritten against the final picture, aesthetic-rules C1). $FORGE is marked as coming soon, matching the site.
export const COPY = {
  s1: { kicker: 'FORGE · Model Lab', line: 'AI agents that never stop training.' },
  s2: { kicker: '01 / Train', line: 'LEARNING FROM GTA VI FRAMES', label: `${AGENT_A} · TRAINING CORE` },
  s3: { kicker: '02 / Predict', line: 'Predicting every in-between frame.', label: `${AGENT_B} · FRAME SYNTHESIS` },
  s4: { kicker: '03 / Power', line: '$FORGE will power the training.' },
  credit: 'Built by university researchers.',
};

const CaptionBlock: React.FC<{ from: number; to: number; children: React.ReactNode }> = ({ from, to, children }) => {
  const frame = useCurrentFrame();
  if (frame < from || frame > to) return null;
  const out = 1 - seg(frame, to - 8, to);
  return <div style={{ position: 'absolute', left: 96, bottom: 92, opacity: out }}>{children}</div>;
};

const CAPTION_SCALE = SIZE.caption / 34; // blur-slide proportions (see Text.tsx)
const captionText: React.CSSProperties = { fontFamily: FONT.sans, fontWeight: 600, fontSize: SIZE.caption, letterSpacing: '-0.025em', color: C.fg, lineHeight: 1.1 };

export const ModelLab: React.FC<ModelLabProps> = ({ bgm, audio = true, copy = {} }) => {
  const frame = useCurrentFrame();
  const t = { s1: copy.s1Line ?? COPY.s1.line, s2: copy.s2Line ?? COPY.s2.line, s3: copy.s3Line ?? COPY.s3.line, s4: copy.s4Line ?? COPY.s4.line, credit: copy.credit ?? COPY.credit };
  const open = seg(frame, 0, 20, E.outCubic); // cursor-flyover opening: blur 5 px -> 0 with the fade-in
  return (
    <AbsoluteFill style={{ background: C.lab }}>
      <AbsoluteFill style={{ opacity: open, filter: `blur(${(1 - open) * 5}px)` }}>
        <OffthreadVideo src={staticFile('footage.mp4')} trimBefore={FOOTAGE_TRIM} muted />
      </AbsoluteFill>
      {/* caption scrim, bottom-left */}
      <AbsoluteFill style={{ background: 'linear-gradient(0deg, rgba(10,9,12,0.82) 0%, rgba(10,9,12,0.45) 22%, transparent 42%)' }} />

      <Reticle agent={AGENT_A} lock={LOCK.a} out={SHOTS.s2_train.to} label={COPY.s2.label} quote={BUBBLES[AGENT_A]} />
      <Reticle agent={AGENT_B} lock={LOCK.b} out={SHOTS.s3_predict.to} label={COPY.s3.label} quote={BUBBLES[AGENT_B]} />
      <Cursor show={[EVT.click1 - 34, SHOTS.s2_train.to]} clicks={[EVT.click1]} />
      <Cursor show={[EVT.click2 - 26, SHOTS.s3_predict.to - 4]} clicks={[EVT.click2]} />

      <TokenFlow />

      <CaptionBlock from={CAPTION.s1.from} to={CAPTION.s1.to}>
        <Kicker text={COPY.s1.kicker} start={CAPTION.s1.start} />
        <BlurSlideLine text={t.s1} start={CAPTION.s1.start + 2} gapF={3} scale={CAPTION_SCALE} style={captionText} />
      </CaptionBlock>
      <CaptionBlock from={CAPTION.s2.from} to={CAPTION.s2.to}>
        <Kicker text={COPY.s2.kicker} start={CAPTION.s2.from} />
        <ScrambleLine text={t.s2} start={CAPTION.s2.start} size={56} windowF={SCRAMBLE_WINDOW} />
      </CaptionBlock>
      <CaptionBlock from={CAPTION.s3.from} to={CAPTION.s3.to}>
        <Kicker text={COPY.s3.kicker} start={CAPTION.s3.from} />
        <BlurSlideLine text={t.s3} start={CAPTION.s3.start} scale={CAPTION_SCALE} style={captionText} />
      </CaptionBlock>
      <CaptionBlock from={CAPTION.s4.from} to={CAPTION.s4.to}>
        <Kicker text={COPY.s4.kicker} start={CAPTION.s4.from} />
        <BlurSlideLine text={t.s4} start={CAPTION.s4.start} scale={CAPTION_SCALE} style={captionText} />
      </CaptionBlock>

      <EndCard credit={t.credit} />
      {audio && <SoundTrack bgm={bgm} />}
    </AbsoluteFill>
  );
};
