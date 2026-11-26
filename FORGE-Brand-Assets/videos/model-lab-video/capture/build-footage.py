"""Build public/footage.mp4 at exactly 30 fps from the ~60 fps screencast in capture/frames/.

For every output tick k (time t0 + k/30) pick the captured frame nearest that time. This avoids the duplicate
frame every 6th frame that a duration-based concat + fps filter produced (final-review Q-a).
Usage: python3 -I build-footage.py <project dir>
"""
import bisect
import json
import subprocess
import sys
from pathlib import Path

P = Path(sys.argv[1])
C = P / "capture"
track = json.loads((C / "track.json").read_text())
t0, end = track["t0"], track["end"]
frames = sorted((float(p.stem), p) for p in (C / "frames").glob("*.jpg"))
times = [t for t, _ in frames]

# --- Zoom-in at half speed (final review 2). The capture fires the four 25 % zoom steps back to back, so Model Lab's
# damped camera makes one continuous ~0.5 s zoom. Here that source window plays at half speed: each output frame
# advances one ~60 fps captured frame, so the zoom stays native-sharp and smooth with no repeated frames.
# The same mapping is written to capture/timemap.json and src/data/timemap.json for the overlays (src/track.ts).
import math
fly1 = next(e["t"] for e in track["events"] if e["name"] == "fly1") - t0
TM = {"stretchStart": round(fly1, 4), "stretchLen": 0.6, "factor": 2}
(C / "timemap.json").write_text(json.dumps(TM) + "\n")
(P / "src" / "data" / "timemap.json").write_text(json.dumps(TM) + "\n")
def src_time(out_t):
    S, L, F = TM["stretchStart"], TM["stretchLen"], TM["factor"]
    if out_t < S:
        return out_t
    if out_t < S + L * F:
        return S + (out_t - S) / F
    return out_t - L * (F - 1)
total_out = (end - t0) + TM["stretchLen"] * (TM["factor"] - 1)

lines = ["ffconcat version 1.0"]
picked, worst, dupes, last = 0, 0.0, 0, None
k = 0
while k / 30 <= total_out:
    t = t0 + src_time(k / 30)
    i = bisect.bisect_left(times, t)
    cands = [j for j in (i - 1, i) if 0 <= j < len(times)]
    j = min(cands, key=lambda c: abs(times[c] - t))
    worst = max(worst, abs(times[j] - t))
    dupes += j == last
    last = j
    lines += [f"file '{frames[j][1]}'", "duration 0.0333333"]
    picked += 1
    k += 1
lines.append(f"file '{frames[last][1]}'")
(C / "list.ffconcat").write_text("\n".join(lines) + "\n")
print(f"output frames {picked}, repeated source frames {dupes}, worst timing error {worst * 1000:.1f} ms, stretch {TM}")
subprocess.run([
    "ffmpeg", "-v", "error", "-y", "-safe", "0", "-f", "concat", "-i", str(C / "list.ffconcat"),
    "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-r", "30", "-fps_mode", "cfr", "-an",
    str(P / "public" / "footage.mp4"),
], check=True)
