import React from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import { E, lerp, seg } from '../motion';
import { FLOW, LINE_GROW } from '../timeline';
import { C, FONT, SIZE } from '../theme';

// flyline-arc (effects/glow-flyline-moves · B), dark-field version: a hand-sampled cubic bezier (100 segments) grows over
// 22 f out-cubic with a bright head that is mounted only while growing (unmounted = true stillness); segments fade by
// distance from the head (bright head, dim tail) and even out over 10 f after arrival; the target pulses on arrival
// (rise 6 f out-cubic, decay 12 f linear). Dark field -> no dark underlay, lavender line, lift (not darken) pulse.
type Pt = { x: number; y: number };
const bez = (p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt => {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
};
const N = 100;
const clamp = { extrapolateLeft: 'clamp' as const, extrapolateRight: 'clamp' as const };

const Flyline: React.FC<{ frame: number; start: number; p0: Pt; p1: Pt; p2: Pt; p3: Pt }> = ({ frame, start, p0, p1, p2, p3 }) => {
  if (frame < start) return null;
  const e = interpolate(frame, [start, start + LINE_GROW], [0, 1], { easing: Easing.out(Easing.cubic), ...clamp });
  const growing = frame < start + LINE_GROW;
  const settle = interpolate(frame, [start + LINE_GROW, start + LINE_GROW + 10], [0, 1], clamp);
  const pts: Pt[] = [];
  const nDrawn = Math.max(2, Math.ceil(e * N) + 1);
  for (let i = 0; i < nDrawn; i++) pts.push(bez(p0, p1, p2, p3, Math.min(i / N, e)));
  const head = bez(p0, p1, p2, p3, e);
  pts[pts.length - 1] = head;
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const tSeg = Math.min(i / N, e) / Math.max(e, 0.001);
    const grad = 0.35 + 0.65 * tSeg * tSeg;
    segs.push(<line key={i} x1={pts[i].x} y1={pts[i].y} x2={pts[i + 1].x} y2={pts[i + 1].y} stroke={C.primary} strokeWidth={4.5} strokeLinecap="butt" strokeOpacity={grad + (1 - grad) * settle} />);
  }
  return (
    <g style={{ filter: 'drop-shadow(0 0 8px rgba(213,180,255,.55))' }}>
      {/* butt caps: round caps on 100 overlapping semi-opaque segments read as beads (final review S5) */}
      {segs}
      {growing && (
        <g>
          <circle cx={head.x} cy={head.y} r={26} fill="url(#flyHalo)" />
          <circle cx={head.x} cy={head.y} r={8} fill="#fff" />
        </g>
      )}
    </g>
  );
};

const NODE_Y = 470;
const NODES = [
  { x: 400, title: '$FORGE', tag: 'Coming soon', at: FLOW.node1, pulse: -1 },
  { x: 960, title: 'AI agents', tag: 'Train 24/7', at: FLOW.node2, pulse: FLOW.line1 + LINE_GROW },
  { x: 1520, title: 'Sharper frames', tag: 'GTA VI · 60 FPS', at: FLOW.node3, pulse: FLOW.line2 + LINE_GROW },
];
const NODE_W = 420;

const Node: React.FC<{ frame: number; n: (typeof NODES)[number] }> = ({ frame, n }) => {
  const p = seg(frame, n.at, n.at + 16, E.outCubic);
  const amp = n.pulse < 0 || frame < n.pulse ? 0
    : frame <= n.pulse + 6 ? interpolate(frame, [n.pulse, n.pulse + 6], [0, 1], { easing: Easing.out(Easing.cubic), ...clamp })
    : interpolate(frame, [n.pulse + 6, n.pulse + 18], [1, 0], clamp);
  const lit = n.pulse >= 0 && frame >= n.pulse ? 1 : n.pulse < 0 ? 1 : 0.55;
  return (
    <div style={{ position: 'absolute', left: n.x - NODE_W / 2, top: NODE_Y - 70, width: NODE_W, opacity: p * (0.45 + 0.55 * lit), transform: `translateY(${lerp(p, 26, 0)}px)`, filter: `blur(${(1 - p) * 8}px)` }}>
      <div style={{ borderRadius: 20, padding: '22px 26px', background: 'rgba(16,14,22,0.82)', border: `1.5px solid rgba(213,180,255,${0.28 + 0.6 * amp})`, boxShadow: `0 0 ${10 + 40 * amp}px rgba(213,180,255,${0.12 + 0.5 * amp}), 0 20px 50px rgba(0,0,0,.5)`, textAlign: 'center' }}>
        <div style={{ fontFamily: FONT.sans, fontWeight: 600, fontSize: 46, letterSpacing: '-0.02em', color: C.fg }}>{n.title}</div>
        <div style={{ marginTop: 10, fontFamily: FONT.mono, fontWeight: 500, fontSize: SIZE.kicker, letterSpacing: '0.12em', textTransform: 'uppercase', color: C.primary }}>{n.tag}</div>
      </div>
    </div>
  );
};

// The dim layer never lifts: the end card dissolves in over the still diagram, so the bright world can't flash back.
export const TokenFlow: React.FC = () => {
  const frame = useCurrentFrame();
  if (frame < FLOW.dimIn) return null;
  const dim = seg(frame, FLOW.dimIn, FLOW.dimIn + 18, E.outCubic);
  const fade = 1;
  // Broad arcs from node top-centre to node top-centre, clearing the row (no tight hoops between close cards).
  const TOP = NODE_Y - 72;
  const arc = (x1: number, x2: number) => ({ p0: { x: x1, y: TOP }, p1: { x: x1 + 170, y: TOP - 190 }, p2: { x: x2 - 170, y: TOP - 190 }, p3: { x: x2, y: TOP } });
  const L1 = arc(400, 960);
  const L2 = arc(960, 1520);
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: fade }}>
      <div style={{ position: 'absolute', inset: 0, background: `rgba(10,9,12,${0.66 * dim})` }} />
      <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0 }}>
        <defs>
          <radialGradient id="flyHalo">
            <stop offset="0%" stopColor="rgba(213,180,255,0.55)" />
            <stop offset="60%" stopColor="rgba(213,180,255,0.18)" />
            <stop offset="100%" stopColor="rgba(213,180,255,0)" />
          </radialGradient>
        </defs>
        <Flyline frame={frame} start={FLOW.line1} {...L1} />
        <Flyline frame={frame} start={FLOW.line2} {...L2} />
      </svg>
      {NODES.map((n) => <Node key={n.title} frame={frame} n={n} />)}
    </div>
  );
};
