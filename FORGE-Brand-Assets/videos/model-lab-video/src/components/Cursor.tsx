import React from 'react';
import { useCurrentFrame } from 'remotion';
import { E, seg } from '../motion';
import { mouseAt } from '../track';
import { C } from '../theme';

// cursor-flyover (camera/cursor-flyover): the camera (here: Model Lab's real zoom/pan in the footage) reaches each
// station, the SVG arrow arrives with it and leaves a click ripple: ring scale 0.3 -> 1.9 + fade over ~10 f
// (0.055 of a 180 f shot), arrow head flashes on the click. Ring base 100 px = the demo's 26 px at its 4x design scale.
// Position comes from the real mouse log; the capture clicks exactly where the glide ends, so there is no jump.
export const Cursor: React.FC<{ show: [number, number]; clicks: number[] }> = ({ show, clicks }) => {
  const frame = useCurrentFrame();
  const vis = Math.min(seg(frame, show[0], show[0] + 8, E.outCubic), 1 - seg(frame, show[1] - 8, show[1]));
  if (vis <= 0) return null;
  const m = mouseAt(frame);
  let click = 0;
  let ringOn = false;
  for (const c of clicks) {
    const k = seg(frame, c, c + 10, E.outCubic);
    if (frame >= c && k < 1) { click = k; ringOn = true; }
  }
  return (
    <>
      {ringOn && (
        <div style={{ position: 'absolute', left: m.x, top: m.y, width: 100, height: 100, borderRadius: '50%', border: `4px solid ${C.primary}`, transform: `translate(-50%,-50%) scale(${0.3 + click * 1.6})`, opacity: (1 - click) * 0.9 * vis, boxShadow: `0 0 18px rgba(213,180,255,${0.5 * (1 - click)})` }} />
      )}
      <svg viewBox="0 0 24 24" style={{ position: 'absolute', left: m.x - 4, top: m.y - 2, width: 40, height: 40, opacity: vis, filter: 'drop-shadow(0 4px 8px rgba(0,0,0,.75))' }}>
        <path d="M4 2 L4 19 L9 14.4 L12.2 21.5 L15.4 20 L12.2 13 L19 12.6 Z" fill={ringOn && click < 0.4 ? '#f3e8ff' : '#fff'} stroke="#0a090c" strokeWidth={1.1} />
      </svg>
    </>
  );
};
