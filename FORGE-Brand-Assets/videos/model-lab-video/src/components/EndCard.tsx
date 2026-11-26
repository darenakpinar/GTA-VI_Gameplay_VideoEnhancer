import React from 'react';
import { Img, staticFile, useCurrentFrame } from 'remotion';
import { E, lerp, seg } from '../motion';
import { END } from '../timeline';
import { C, FONT, SIZE } from '../theme';
import { BlurSlideLine } from './Text';

// Brand close: block wordmark lands (scale .92 -> 1, glow) and holds >= 1 s (aesthetic-rules R1);
// the credit line enters with blur-slide underneath. Same lockup and glow as the intro video's end card.
export const EndCard: React.FC<{ credit?: string }> = ({ credit = 'Built by university researchers.' }) => {
  const frame = useCurrentFrame();
  if (frame < END.cross) return null;
  const bg = seg(frame, END.cross, END.cross + 8);
  const m = seg(frame, END.mark, END.markLanded, E.outCubic);
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: bg, background: `radial-gradient(ellipse 60% 55% at 50% 46%, rgba(213,180,255,0.16), transparent 70%), ${C.bg}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 40 }}>
      <Img src={staticFile('wordmark.svg')} style={{ height: 132, opacity: m, transform: `scale(${lerp(m, 0.92, 1)})`, filter: 'drop-shadow(0 0 46px rgba(213,180,255,0.4))' }} />
      <BlurSlideLine text={credit} start={END.credit} gapF={2.5} windowF={16} scale={44 / 34} style={{ fontFamily: FONT.sans, fontWeight: 400, fontSize: 44, color: C.muted, letterSpacing: '-0.01em' }} />
      <div style={{ position: 'absolute', bottom: 54, fontFamily: FONT.sans, fontSize: SIZE.kicker, color: 'rgba(168,174,170,0.8)', opacity: seg(frame, END.credit + 6, END.credit + 20, E.outCubic) }}>
        Not affiliated with Rockstar Games or Take-Two Interactive.
      </div>
    </div>
  );
};
