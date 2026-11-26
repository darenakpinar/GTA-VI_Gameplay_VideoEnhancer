import React from 'react';
import { useCurrentFrame } from 'remotion';
import { E, lerp, rand, seg } from '../motion';
import { C, FONT, SIZE } from '../theme';

// blur-slide (typography/blur-slide): words rise y 40->0, blur 10->0, opacity 0->1 on ONE shared progress p (outCubic),
// ~3.5 f stagger, 20 f per word. The demo's dy/blur are relative to its 34 px headline, so `scale` = fontSize / 34
// keeps the same proportions at our sizes (60 px caption -> dy 70 px, blur 17.6 px).
export const BlurSlideLine: React.FC<{
  text: string;
  start: number;
  gapF?: number;
  windowF?: number;
  dy?: number;
  scale?: number;
  style?: React.CSSProperties;
}> = ({ text, start, gapF = 3.5, windowF = 20, dy = 40, scale = 1, style }) => {
  const frame = useCurrentFrame();
  const words = text.split(' ');
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: '0.28em', ...style }}>
      {words.map((w, i) => {
        const p = seg(frame, start + i * gapF, start + i * gapF + windowF, E.outCubic);
        return (
          <span key={i} style={{ opacity: p, transform: `translateY(${lerp(p, dy * scale, 0)}px)`, filter: `blur(${(1 - p) * 10 * scale}px)`, display: 'inline-block' }}>
            {w}
          </span>
        );
      })}
    </div>
  );
};

// scramble (typography/scramble): every glyph re-rolls each 2 f, then locks left->right across 0.25..0.85 of a 96 f
// window with <=6 f seeded jitter; lock flash ~3 f with 18 px glow; first 6 f blank; monospace fixed 0.62em slots.
const POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=<>/\\';
export const ScrambleLine: React.FC<{ text: string; start: number; size?: number; windowF?: number }> = ({ text, start, size = SIZE.caption, windowF = 96 }) => {
  const frame = useCurrentFrame();
  const t = Math.min(1, Math.max(0, (frame - start) / (windowF - 1)));
  const local = Math.max(0, Math.floor(frame - start));
  const chars = [...text];
  return (
    <div style={{ display: 'flex', fontFamily: FONT.mono, fontWeight: 500, fontSize: size, letterSpacing: 2, lineHeight: 1.1 }}>
      {chars.map((ch, i) => {
        let content = ch;
        let color = '#4a4458';
        let textShadow = 'none';
        if (ch !== ' ') {
          const lockAt = 0.25 + (i / chars.length) * 0.6 + rand(i * 7) * 0.06;
          if (t < 0.06) content = ' ';
          else if (t < lockAt) content = POOL[Math.floor(rand(i * 131 + Math.floor(local / 2)) * POOL.length)];
          else {
            const flash = 1 - seg(t, lockAt, lockAt + 0.1);
            color = flash > 0.4 ? '#f3e8ff' : C.fg;
            textShadow = `0 0 ${flash * 18}px rgba(213,180,255,${flash})`;
          }
        }
        return (
          <span key={i} style={{ minWidth: '0.62em', textAlign: 'center', color, textShadow }}>
            {content === ' ' ? ' ' : content}
          </span>
        );
      })}
    </div>
  );
};

export const Kicker: React.FC<{ text: string; start: number }> = ({ text, start }) => {
  const frame = useCurrentFrame();
  const p = seg(frame, start, start + 14, E.outCubic);
  return (
    <div style={{ fontFamily: FONT.mono, fontWeight: 500, fontSize: SIZE.kicker, letterSpacing: '0.18em', textTransform: 'uppercase', color: C.primary, opacity: p, transform: `translateY(${lerp(p, 12, 0)}px)`, marginBottom: 14 }}>
      {text}
    </div>
  );
};
