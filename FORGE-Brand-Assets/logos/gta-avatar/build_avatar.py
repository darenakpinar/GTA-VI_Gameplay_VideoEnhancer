"""Build FORGE profile avatars: the banner's outlined F mark (src/app/icon.svg) on GTA-style gradients.

Usage: python3 build_avatar.py FORGE-Brand-Assets/logos/gta-avatar
"""
import sys
from pathlib import Path

# Vice City sunset palettes: (top-left, middle, bottom-right), glow colour.
PALETTES = {
    "sunset": (("#ff8a3d", "#ff2e88", "#6a2bd9"), "#ffd0e6"),
    "vice-night": (("#ff4fd8", "#9b3cff", "#1b1140"), "#f3c6ff"),
    "coast": (("#2ee6d6", "#ff5fa8", "#ff9b54"), "#ffffff"),
}

MARK = """<path d="M3 2h58v20.5h-3v19H32V62H3z" fill="#0a090c" stroke="#fff" stroke-width="1.5" stroke-linejoin="miter"/>
    <path d="M6 5h52v14H29v7h26v12H29v21H6z" fill="#fff"/>
    <path d="M32 22.5h26" fill="none" stroke="#fff" stroke-width="1.5"/>"""

def avatar(stops, glow):
    a, b, c = stops
    # The mark is 64 units; 8.4x fills ~53% of the canvas, inside X's circular crop with room to breathe.
    scale = 8.4
    offset = (1024 - 64 * scale) / 2
    # Optical centring: the F's weight sits in its stem (left) and top bar, so nudge right and down.
    dx, dy = 16, 8
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024" role="img" aria-label="FORGE">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{a}"/>
      <stop offset="0.5" stop-color="{b}"/>
      <stop offset="1" stop-color="{c}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.47" r="0.5">
      <stop offset="0" stop-color="{glow}" stop-opacity="0.38"/>
      <stop offset="1" stop-color="{glow}" stop-opacity="0"/>
    </radialGradient>
    <!-- Applied inside the scaled group, so values are in mark units (1 unit = 8.4 px). -->
    <filter id="shadow" filterUnits="userSpaceOnUse" x="-16" y="-16" width="96" height="96">
      <feDropShadow dx="0" dy="1.2" stdDeviation="1.7" flood-color="#14051f" flood-opacity="0.5"/>
    </filter>
  </defs>
  <rect width="1024" height="1024" fill="url(#bg)"/>
  <rect width="1024" height="1024" fill="url(#glow)"/>
  <g transform="translate({offset + dx:g} {offset + dy:g}) scale({scale})" filter="url(#shadow)">
    {MARK}
  </g>
</svg>
"""

out = Path(sys.argv[1])
for name, (stops, glow) in PALETTES.items():
    (out / f"forge-avatar-{name}.svg").write_text(avatar(stops, glow))
print("ok")
