"""Generate the [F]ORGE block wordmark on the logo's 64-unit grid (src/app/icon.svg).
# Usage: python3 build_wordmark.py FORGE-Brand-Assets/logos/wordmark-block

Metrics copied from the F: cap 5..59, top bar 5..19, gap 19..26, middle bar 26..38,
bottom bar 45..59, stems 20 wide, inner gaps 7. Outline: 2.25 black gap + 1.5 white line.
"""
import sys
from pathlib import Path

GLYPHS = {
    "O": (54, "M0 5H54V59H0Z M20 19V45H34V19Z"),
    "R": (54, "M0 5H54V38H47V48H54V59H34V48H27V38H20V59H0Z M20 19V26H34V19Z"),
    "G": (54, "M0 5H54V19H20V45H34V38H27V26H54V59H0Z"),
    "E": (48, "M0 5H48V19H20V26H44V38H20V45H48V59H0Z"),
}
F_MARK = """<path d="M3 2h58v20.5h-3v19H32V62H3z" fill="#0a090c" stroke="#fff" stroke-width="1.5"/>
  <path d="M6 5h52v14H29v7h26v12H29v21H6z" fill="#fff"/>
  <path d="M32 22.5h26" fill="none" stroke="#fff" stroke-width="1.5"/>"""

def build(outlined: bool) -> str:
    x, gap, uses = 68.0, 10.0, []
    for ch in "ORGE":
        w, d = GLYPHS[ch]
        uses.append((x, ch, d))
        x += w + gap
    width = x - gap + (4 if outlined else 2)
    paths = lambda attrs: "\n    ".join(
        f'<path transform="translate({px} 0)" fill-rule="evenodd" d="{d}" {attrs}/>' for px, _, d in uses)
    layers = []
    if outlined:
        layers.append(f'<g stroke="#fff" stroke-width="7.5" stroke-linejoin="miter" fill="#fff">\n    {paths("")}\n  </g>')
        layers.append(f'<g stroke="#0a090c" stroke-width="4.5" stroke-linejoin="miter" fill="#0a090c">\n    {paths("")}\n  </g>')
    layers.append(f'<g fill="#fff">\n    {paths("")}\n  </g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:g} 64" width="{width * 4:g}" height="256" role="img" aria-label="FORGE">\n'
            f'  {F_MARK}\n  ' + "\n  ".join(layers) + "\n</svg>\n")

out = Path(sys.argv[1])
(out / "forge-wordmark-outlined.svg").write_text(build(True))
(out / "forge-wordmark-solid.svg").write_text(build(False))
print("ok")
