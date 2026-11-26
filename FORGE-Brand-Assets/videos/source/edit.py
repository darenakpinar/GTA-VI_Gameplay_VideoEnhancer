"""Turn screencast frames + cues.json into a constant-30fps H.264 cut.

Drops cut intervals (loading under black) and speeds up ramp intervals.
Usage: python3 -I edit.py <video dir> <output.mp4>
"""
import json
import subprocess
import sys
from pathlib import Path

V = Path(sys.argv[1])
OUT = Path(sys.argv[2])
cues = json.loads((V / "cues.json").read_text())
frames = sorted((float(p.stem), p) for p in (V / "frames").glob("*.jpg"))
frames = [(t, p) for t, p in frames if cues["start"] <= t <= cues["end"]]


def factor(t):
    for a, b in cues["cuts"]:
        if a <= t < b:
            return None
    for a, b, target in cues["ramps"]:
        if a <= t < b:
            return max(1.0, (b - a) / target)  # squeeze the interval to `target` seconds
    return 1.0


# Each frame lasts until the next one (screencast only emits on change); scale by the interval's factor.
lines, total = ["ffconcat version 1.0"], 0.0
for i, (t, p) in enumerate(frames):
    nxt = frames[i + 1][0] if i + 1 < len(frames) else cues["end"]
    k = factor(t)
    if k is None:
        continue
    d = max(0.0, nxt - t) / k
    if d <= 0:
        continue
    lines += [f"file '{p}'", f"duration {d:.6f}"]
    total += d
lines.append(f"file '{frames[-1][1]}'")  # concat demuxer needs the last file repeated
(V / "list.ffconcat").write_text("\n".join(lines) + "\n")

subprocess.run([
    "ffmpeg", "-v", "error", "-y", "-safe", "0", "-f", "concat", "-i", str(V / "list.ffconcat"),
    "-vf", "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p",
    "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-profile:v", "high", "-level", "4.2",
    "-movflags", "+faststart", "-r", "30", str(OUT),
], check=True)
print(f"frames={len(frames)} duration={total:.1f}s -> {OUT}")
