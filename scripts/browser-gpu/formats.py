"""Build the capture-format fixtures from the bundled gameplay references.

Every clip is 4 s unless noted, made with FFmpeg only (no zimg needed). The HDR clips are
real HLG and PQ signals: the SDR reference is linearised, moved to BT.2020 primaries and
encoded with the HLG or PQ curve, placing SDR white at the BT.2408 reference level
(75% HLG, 203 cd/m² PQ), so a correct HDR→SDR conversion should land close to the
SDR reference.

  python3 scripts/browser-gpu/formats.py build OUT_DIR [--full]
  python3 scripts/browser-gpu/formats.py check SOURCE EXPORT

--full also writes the 30 s 720p/1080p qualification sources (src30-720.mp4, src30-1080.mp4).
`check` verifies an export made by benchmark.mjs against its source, using the render report
(EXPORT.json): H.264, frame count and rate for the render mode, size and rotation, AAC audio
tracks, BT.709 tags, and mean Y/U/V within one code value of the source.
"""
import argparse
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REFS = [ROOT / "public/gameplay/boulevard-reference.mp4", ROOT / "public/gameplay/brightwater-reference.mp4"]
SDR_TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]

# BT.709 → BT.2020 primaries on linear light (ITU-R BT.2087).
TO_2020 = "rr=0.6274:rg=0.3293:rb=0.0433:gr=0.0691:gg=0.9195:gb=0.0114:br=0.0164:bg=0.0880:bb=0.8956"
LINEAR = "65535*pow(val/65535\\,2.4)"
# HLG OETF on scene light scaled so SDR white reaches 75% signal (E = 0.2647 at white).
HLG = ("65535*if(lte(val/65535*0.2647\\,1/12)\\,sqrt(3*val/65535*0.2647)\\,"
       "0.17883277*log(12*val/65535*0.2647-0.28466892)+0.55991073)")
# PQ inverse EOTF with SDR white at 203 cd/m².
PQ = ("65535*pow((0.8359375+18.8515625*pow(val/65535*0.0203\\,0.1593017578125))/"
      "(1+18.6875*pow(val/65535*0.0203\\,0.1593017578125))\\,78.84375)")


def ff(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True,
                   env={**os.environ, "SVT_LOG": "1"})


def hdr(curve):
    each = f"r='{curve}':g='{curve}':b='{curve}'"
    lin = f"r='{LINEAR}':g='{LINEAR}':b='{LINEAR}'"
    return (f"format=gbrp16le,lutrgb={lin},colorchannelmixer={TO_2020},lutrgb={each},"
            "scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le")


def build(out: Path, full: bool):
    out.mkdir(parents=True, exist_ok=True)
    sine = ["-f", "lavfi", "-i", "sine=frequency=440:duration=30:sample_rate=48000"]
    # Genuine 60 FPS master: the two references back to back, looped to 16 s.
    master = out / "master60.mp4"
    ff(*[a for r in REFS for a in ("-i", r)], "-filter_complex",
       "[0:v][1:v]concat=n=2:v=1[v];[v]loop=loop=1:size=960,trim=duration=16,setpts=PTS-STARTPTS[w]",
       "-map", "[w]", "-c:v", "libx264", "-preset", "slow", "-crf", "12", "-pix_fmt", "yuv420p", "-r", "60", master)
    x264 = ["-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p", *SDR_TAGS]
    half = "select='not(mod(n\\,2))',setpts=N/30/TB"

    def clip(name, vf, video, audio, *extra, rate="30", seconds=4, source=master, trc="bt709"):
        # Filter output frames carry their own colour properties, which override -color_trc.
        hdr_tags = trc != "bt709"
        tags = (f"setparams=color_primaries={'bt2020' if hdr_tags else 'bt709'}:color_trc={trc}:"
                f"colorspace={'bt2020nc' if hdr_tags else 'bt709'}:range=tv")
        ff("-i", source, *sine, "-t", seconds, "-filter_complex", f"[0:v]{vf},{tags}[v]", "-map", "[v]",
           *(["-map", "1:a"] if audio else []), *(["-r", rate] if rate else []), *video, *(audio or []), *extra,
           out / name)

    aac = ["-c:a", "aac", "-b:a", "160k"]
    opus = ["-c:a", "libopus", "-b:a", "128k"]
    # Baseline and the formats the browser should now take directly.
    clip("h264-30.mp4", half, x264, aac)
    clip("mov-h264-pcm.mov", half, x264, ["-c:a", "pcm_s16le"])
    clip("mkv-hevc-opus.mkv", half, ["-c:v", "libx265", "-crf", "16", "-pix_fmt", "yuv420p", "-tag:v", "hvc1",
                                     "-x265-params", "log-level=error", *SDR_TAGS], opus)
    clip("webm-vp9-opus.webm", half, ["-c:v", "libvpx-vp9", "-crf", "24", "-b:v", "0", "-row-mt", "1",
                                      "-pix_fmt", "yuv420p", *SDR_TAGS], opus)
    clip("mp4-av1.mp4", half, ["-c:v", "libsvtav1", "-crf", "28", "-preset", "8", "-pix_fmt", "yuv420p", *SDR_TAGS], aac)
    clip("ts-h264.ts", half, x264, aac)
    # Frame rates: genuine 60, 30 shown twice at 60, 25 FPS.
    clip("genuine-60.mp4", "setpts=PTS-STARTPTS", x264, aac, rate="60")
    clip("repeated-60.mp4", f"{half},fps=60", x264, aac, rate="60")
    clip("h264-25.mp4", "fps=25", x264, aac, rate="25")
    # Shapes: 4:3, portrait coded, iPhone-style landscape coded with rotation 90.
    clip("h264-4x3.mp4", f"{half},crop=960:720", x264, aac)
    clip("portrait-coded.mp4", f"{half},crop=405:720,scale=1080:1920:flags=lanczos", x264, aac)
    rotated = out / "_rotated.mp4"
    clip(rotated.name, f"{half},scale=1920:1080:flags=lanczos", x264, aac)
    ff("-display_rotation", "90", "-i", rotated, "-c", "copy", out / "rotated-90.mp4")
    rotated.unlink()
    # Variable frame rate: ±6 ms jitter, plus a 2-frame gap (dropped frames) at 2 s.
    clip("vfr-phone.mp4", f"{half},select='not(between(n\\,60\\,61))',"
         "setpts='(N+2*gte(N\\,60))/30/TB+(mod(N\\,7)-3)*0.002/TB'", x264, aac, "-fps_mode", "vfr",
         "-video_track_timescale", "90000", rate=None)
    # HDR: HEVC 10-bit HLG (iPhone-like, rotated and VFR) and PQ.
    x265_10 = ["-c:v", "libx265", "-crf", "14", "-tag:v", "hvc1", "-pix_fmt", "yuv420p10le",
               "-colorspace", "bt2020nc", "-color_primaries", "bt2020", "-color_range", "tv",
               "-x265-params", "log-level=error"]
    clip("_hlg.mov", f"{half},scale=1920:1080:flags=lanczos,{hdr(HLG)}", [*x265_10, "-color_trc", "arib-std-b67"], aac,
         trc="arib-std-b67")
    ff("-display_rotation", "90", "-i", out / "_hlg.mov", "-c", "copy", out / "hevc10-hlg-rot.mov")
    (out / "_hlg.mov").unlink()
    clip("hevc10-sdr.mp4", half, ["-c:v", "libx265", "-crf", "12", "-tag:v", "hvc1", "-pix_fmt", "yuv420p10le",
                                  "-x265-params", "log-level=error"], aac)
    clip("hevc10-pq.mp4", f"{half},{hdr(PQ)}", [*x265_10, "-color_trc", "smpte2084"], aac, trc="smpte2084")
    clip("h264-hlg-sdr-reference.mp4", f"{half},scale=1920:1080:flags=lanczos", x264, aac)
    # Expected to route to the cloud: ultrawide wider than the 1080p canvas, interlaced.
    clip("ultrawide-2560.mp4", f"{half},scale=2560:1080:flags=lanczos", x264, aac)
    clip("interlaced.mp4", "fps=60,tinterlace=interleave_top", [*x264, "-flags", "+ilme+ildct",
                                                                "-x264-params", "tff=1"], aac, rate="30")
    if full:
        for height in (720, 1080):
            clip(f"src30-{height}.mp4", f"{half},scale=-2:{height}:flags=lanczos", x264, aac, seconds=30,
                 source=master_30s(out))
    master.unlink()
    for path in sorted(out.iterdir()):
        info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                                   "stream=codec_type,codec_name,width,height,avg_frame_rate,pix_fmt,color_transfer",
                                                   "-of", "json", path]))["streams"]
        print(path.name.ljust(26), " | ".join(",".join(str(v) for k, v in s.items() if k != "codec_type") for s in info))


def master_30s(out):
    path = out / "master60-30s.mp4"
    if not path.exists():
        ff(*[a for r in REFS for a in ("-i", r)], "-filter_complex",
           "[0:v][1:v]concat=n=2:v=1[v];[v]loop=loop=1:size=960,trim=duration=30,setpts=PTS-STARTPTS[w]",
           "-map", "[w]", "-c:v", "libx264", "-preset", "slow", "-crf", "12", "-pix_fmt", "yuv420p", "-r", "60", path)
    return path


def probe(path):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-count_frames", "-show_streams",
                                               "-of", "json", str(path)]))["streams"]


def means(path):
    """Mean Y/U/V over every frame (independent of frame order and size)."""
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-vf",
                          "format=yuv420p,signalstats,metadata=print:file=-", "-f", "null", "-"],
                         capture_output=True, text=True, check=True).stdout
    import re
    import statistics
    return {p.lower(): statistics.fmean(float(v) for v in re.findall(rf"signalstats\.{p}AVG=([\d.]+)", log))
            for p in "YUV"}


def check(source, export):
    report = json.loads(Path(str(export) + ".json").read_text())
    done = report["events"][-1]
    info = done["source"]
    streams = probe(export)
    video = next(s for s in streams if s["codec_type"] == "video")
    audio = [s for s in streams if s["codec_type"] == "audio"]
    src_audio = [s for s in probe(source) if s["codec_type"] == "audio"]
    rate = info["rate"] * (2 if info["mode"] == "interpolate" else 1)
    rotation = next((d.get("rotation") for d in video.get("side_data_list", []) if "rotation" in d), 0)
    src_rotation = next((d.get("rotation") for d in next(s for s in probe(source) if s["codec_type"] == "video")
                         .get("side_data_list", []) if "rotation" in d), 0)
    from fractions import Fraction
    problems = []
    expect = {
        "codec": (video["codec_name"], "h264"),
        "frames": (int(video["nb_read_frames"]), done["total"]),
        "size": ((video["width"], video["height"]), (info["width"], info["height"])),
        "rotation": (rotation or 0, src_rotation or 0),
        "audio tracks": (len(audio), len(src_audio)),
        "audio codec": (sorted({a["codec_name"] for a in audio}), ["aac"] if audio else []),
        "tags": ((video.get("color_primaries"), video.get("color_transfer"), video.get("color_space")),
                 ("bt709", "bt709", "bt709")),
    }
    problems = [f"{k}: got {got}, expected {want}" for k, (got, want) in expect.items() if got != want]
    if abs(float(Fraction(video["avg_frame_rate"])) - rate) > 0.01:
        problems.append(f"rate: got {video['avg_frame_rate']}, expected {rate:.3f}")
    shift = {}
    # The cinematic grade moves levels on purpose; everything else is still checked.
    if done.get("style") != "cinematic":
        a, b = means(source), means(export)
        shift = {p: round(b[p] - a[p], 2) for p in a}
        problems += [f"mean {p} shifted {v:+.2f}" for p, v in shift.items() if abs(v) > 1.0]
    print(json.dumps(dict(source=Path(source).name, style=done.get("style", "standard"), mode=info["mode"], read=info["read"], cadence=info["cadence"],
                          vfr=info["vfr"], size=f'{info["width"]}x{info["height"]}', rate=rate, level_shift=shift,
                          passed=not problems, problems=problems)))
    return not problems


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build")
    b.add_argument("out", type=Path)
    b.add_argument("--full", action="store_true")
    c = sub.add_parser("check")
    c.add_argument("source", type=Path)
    c.add_argument("export", type=Path)
    a = p.parse_args()
    if a.command == "build":
        build(a.out, a.full)
    elif not check(a.source, a.export):
        raise SystemExit(1)
