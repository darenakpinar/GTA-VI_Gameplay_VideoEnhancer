# FORGE Model Lab video (13 s)

Remotion project for the Model Lab demonstration video. Footage is a live capture of `/model-lab`; overlays, captions and sound are built in Remotion. Design decisions: `DESIGN-SPEC.md`.

## Outputs
Length: 408 frames (13.6 s), 1920×1080, 30 fps.
- `out/forge-model-lab.mp4` — with music
- `out/forge-model-lab-nobgm.mp4` — same timeline, sound effects only (for adding your own music)

## Rebuild
```bash
# 1. Record new footage (needs the site running, e.g. next dev on 127.0.0.1:3000). Run from the repo root.
node FORGE-Brand-Assets/videos/model-lab-video/capture/record-footage.mjs http://127.0.0.1:3000
# 2. Build exact-30 fps footage (nearest captured frame per 1/30 s tick) and copy the tracking log
python3 -I FORGE-Brand-Assets/videos/model-lab-video/capture/build-footage.py FORGE-Brand-Assets/videos/model-lab-video
cp FORGE-Brand-Assets/videos/model-lab-video/capture/track.json FORGE-Brand-Assets/videos/model-lab-video/src/data/track.json
# (build-footage.py also writes src/data/timemap.json: the half-speed zoom window the overlays use)
# 3. Render (from this folder)
npm run render && npm run render:nobgm
```
Shot boundaries follow the events in `capture/track.json`, so a new capture retimes the edit automatically. Check the capture has no screencast stalls (gaps > 50 ms between frames) before rendering.

## Audio alignment record
- Pipeline: Remotion 4.0.484, AAC, 48 kHz, mp4.
- Method (2026-11-24): render without music, find the camera-click peaks around the designed click frames, compare with the design (sample peak search in the decoded PCM).
- Result: output track lands +1.27 f late (AAC encoder priming). Compensated centrally with `OUTPUT_AUDIO_OFFSET_F = 1.27` in `src/SoundTrack.tsx`; residuals after compensation +0.12 f (f136) and +0.13 f (f240).
- Per-file peak lags are measured into `src/data/sfx-peaks.json`; every cue is pinned by `sfxFrom(targetPeakFrame, file)`.
- Levels: every cue peaks 6–15 dB above the music at the same moment (music at 0.18); mix peak −1.1 dBFS with music, −2.0 dBFS without (no clipping).
- Timing is driven by the content (recorded camera moves), not by a beat grid; the music was chosen after the picture.
