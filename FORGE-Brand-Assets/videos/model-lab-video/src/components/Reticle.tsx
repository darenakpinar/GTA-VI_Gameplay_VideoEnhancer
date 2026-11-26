import React from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import { agentAt } from '../track';
import { C, FONT, SIZE } from '../theme';

// reticle-lock-on (effects/fui-hud-moves · B): four mirrored L corners fly in from >=1000 px off-screen (10 f out cubic),
// then shrink 2.2x -> 1.06 -> 0.94 -> 1 (overshoot = the "click" bite) and lock; on the lock frame the target brightens
// (0.55 flash -> 0.28) and the label pops (out back 1.8) on the same frame. Retimed so the lock lands on `lock`
// (the real agent click); the box tracks the live agent from capture/track.json. Used twice, on different agents.
const clamp = { extrapolateLeft: 'clamp' as const, extrapolateRight: 'clamp' as const };
const ARM = 30;
const THICK = 6;
const PAD = 14;

export const Reticle: React.FC<{ agent: string; lock: number; out: number; label: string; quote?: string }> = ({ agent, lock, out, label, quote }) => {
  const frame = useCurrentFrame();
  const flyIn = lock - 32, flyEnd = lock - 22;
  if (frame < flyIn || frame > out) return null;
  const r = agentAt(agent, frame);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const flyT = interpolate(frame, [flyIn, flyEnd], [0, 1], { easing: Easing.out(Easing.cubic), ...clamp });
  const dx = (1 - flyT) * 1100, dy = (1 - flyT) * 620;
  const shrink = interpolate(frame, [flyEnd, lock - 8, lock - 3, lock], [2.2, 1.06, 0.94, 1], { easing: Easing.inOut(Easing.cubic), ...clamp });
  const hw = (r.w / 2 + PAD) * shrink, hh = (r.h / 2 + PAD) * shrink;
  const glow = interpolate(frame, [lock, lock + 3, lock + 10], [0, 0.55, 0.28], clamp);
  const labelT = interpolate(frame, [lock + 2, lock + 10], [0, 1], { easing: Easing.out(Easing.back(1.8)), ...clamp });
  const fade = interpolate(frame, [out - 8, out], [1, 0], clamp);
  const corners = [
    { x: cx - hw, y: cy - hh, sx: 1, sy: 1 },
    { x: cx + hw, y: cy - hh, sx: -1, sy: 1 },
    { x: cx - hw, y: cy + hh, sx: 1, sy: -1 },
    { x: cx + hw, y: cy + hh, sx: -1, sy: -1 },
  ];
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: fade }}>
      {frame >= lock && (
        // Brand adaptation of the card's white flash: a lavender bloom behind the agent (dark scene, same timing).
        <div style={{ position: 'absolute', left: cx - r.w, top: cy - r.h, width: r.w * 2, height: r.h * 2, borderRadius: '50%', background: `radial-gradient(closest-side, rgba(213,180,255,${glow}), transparent)` }} />
      )}
      <div style={{ position: 'absolute', left: 0, top: 0, transform: `translate(${dx}px, ${dy}px)` }}>
        {corners.map((c, i) => (
          <div key={i} style={{ position: 'absolute', left: c.x, top: c.y, transform: `scale(${c.sx}, ${c.sy})`, transformOrigin: '0 0', filter: 'drop-shadow(0 0 6px rgba(213,180,255,.6))' }}>
            <div style={{ position: 'absolute', left: 0, top: 0, width: ARM, height: THICK, background: C.primary }} />
            <div style={{ position: 'absolute', left: 0, top: 0, width: THICK, height: ARM, background: C.primary }} />
          </div>
        ))}
        {frame >= lock + 2 && (
          // Label = agent ID + what the agent is doing (the site's own speech bubble, which is too small to read in the
          // footage — repeated here at a readable size, aesthetic-rules Q11).
          <div style={{ position: 'absolute', left: cx + hw + 16, top: cy - hh - 8, transform: `scale(${labelT})`, transformOrigin: '0 30%', opacity: Math.min(1, labelT * 1.5), background: C.primary, color: C.primaryInk, padding: '10px 18px 12px', borderRadius: 12, whiteSpace: 'nowrap', boxShadow: '0 12px 30px rgba(0,0,0,.45)' }}>
            <div style={{ fontFamily: FONT.mono, fontWeight: 600, fontSize: SIZE.aux, letterSpacing: '0.04em' }}>{label}</div>
            {quote && <div style={{ marginTop: 4, fontFamily: FONT.sans, fontWeight: 600, fontSize: 38, letterSpacing: '-0.01em' }}>“{quote}”</div>}
          </div>
        )}
      </div>
    </div>
  );
};
