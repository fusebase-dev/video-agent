#!/usr/bin/env python3
"""Render real UI clips with narration and native captions.

ElevenLabs is used when its key is set and the plan does not name a provider.
Otherwise the machine's own speech command is used.
"""

import sys
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import textwrap


def run(args):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr[-4000:])
    return result


def ffmpeg_path():
    binary = os.environ.get("VG_FFMPEG") or shutil.which("ffmpeg")
    if binary:
        return binary
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        raise RuntimeError("Set VG_FFMPEG or install imageio-ffmpeg.") from None


def duration(ffmpeg, path):
    result = subprocess.run(
        [ffmpeg, "-hide_banner", "-i", str(path)], stdin=subprocess.DEVNULL, capture_output=True, text=True
    )
    match = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", result.stderr)
    if not match:
        raise RuntimeError(f"No media duration in {path}; check for empty TTS output.")
    hours, minutes, seconds = map(float, match.groups())
    return hours * 3600 + minutes * 60 + seconds


def filter_path(path):
    return str(path).replace("\\", "\\\\").replace(":", "\\:").replace("'", "'\\''")


def stamp(seconds):
    millis = round(seconds * 1000)
    return f"{millis // 3600000:02}:{millis // 60000 % 60:02}:{millis // 1000 % 60:02},{millis % 1000:03}"


def choose_provider(settings, env=None):
    env = os.environ if env is None else env
    chosen = settings.get("provider")
    if chosen:
        return chosen
    key = env.get("ELEVENLABS_API_KEY") or env.get("VG_ELEVENLABS_API_KEY") or ""
    if key.strip():
        return "elevenlabs"
    return "system"


def synthesize_system(settings, prefix, scene):
    speech = prefix.with_suffix(".txt")
    speech.write_text(scene["narration"])
    voice = settings.get("voice")
    rate = str(settings.get("rate", 170))
    if sys.platform == "darwin" and shutil.which("say"):
        audio = prefix.with_suffix(".aiff")
        command = ["say", "-r", rate, "-f", str(speech), "-o", str(audio)]
        command[1:1] = ["-v", voice or "Samantha"]
        run(command)
        return audio
    if sys.platform == "win32":
        audio = prefix.with_suffix(".wav")
        script = prefix.with_suffix(".ps1")
        def quoted(path):
            return str(path).replace("'", "''")
        script.write_text(
            "Add-Type -AssemblyName System.Speech\n"
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer\n"
            f"$s.SetOutputToWaveFile('{quoted(audio)}')\n"
            f"$s.Speak((Get-Content -Raw -Encoding utf8 '{quoted(speech)}'))\n"
            "$s.Dispose()\n"
        )
        run(["powershell", "-NoProfile", "-File", str(script)])
        return audio
    tool = shutil.which("espeak-ng") or shutil.which("espeak")
    if tool:
        audio = prefix.with_suffix(".wav")
        run([tool, "-w", str(audio), "-f", str(speech)])
        return audio
    raise RuntimeError(
        "No ElevenLabs key and no system speech command. "
        "Set ELEVENLABS_API_KEY, or install macOS say, Windows speech, or espeak."
    )


def synthesize(plan, scene, prefix, plan_path):
    settings = {**plan.get("speech", {}), **scene.get("speech", {})}
    provider = choose_provider(settings)
    settings.pop("provider", None)
    if provider in ("elevenlabs", "azure-realtime"):
        request = prefix.with_suffix(".speech-request.json")
        request.write_text(json.dumps({**settings, "provider": provider, "narration": scene["narration"]}, indent=2) + "\n")
        audio = prefix.with_suffix(".wav")
        run(["node", str(Path(__file__).with_name("speech.mjs")), str(request), str(audio)])
        return audio
    if provider == "file":
        return (plan_path.parent / scene["audio"]).resolve()
    if provider in ("say", "system"):
        return synthesize_system(settings, prefix, scene)
    raise ValueError(f"Unknown speech provider: {provider}")


def render(plan_path, output):
    plan = json.loads(plan_path.read_text())
    ffmpeg = ffmpeg_path()
    output.parent.mkdir(parents=True, exist_ok=True)
    assets = output.parent / f"{output.stem}-assets"
    assets.mkdir(exist_ok=True)
    windows = os.environ.get("WINDIR") or os.environ.get("SystemRoot") or "C:/Windows"
    candidates = [os.environ.get("VG_FONT", ""), "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf", str(Path(windows) / "Fonts" / "arial.ttf")]
    font = Path(plan.get("font") or next((candidate for candidate in candidates if candidate and Path(candidate).is_file()), ""))
    if not font.is_file():
        raise RuntimeError("Set plan.font to an installed TrueType font.")
    frame = plan.get("videoFormat", {"width": 1440, "height": 960, "fps": 25, "safeTop": .06, "safeBottom": .06})
    width, height, fps = frame["width"], frame["height"], frame["fps"]
    presentation = plan.get("presentation", {})
    social = presentation.get("style") == "social"
    style_presets = {"social-native": ("0xB6FF57", 54), "creator-clean": ("0x76D7FF", 46), "bold-hook": ("0xFFCC4D", 60), "desktop-guide": ("0xB6FF57", 52)}
    accent, caption_size = style_presets.get(presentation.get("stylePreset"), ("0x53d7b0", 40 if height > width else 32))
    vertical = height > width
    desktop_guide = social and vertical and presentation.get("stylePreset") == "desktop-guide"
    common_text = f"expansion=none:fontfile='{filter_path(font)}':fontcolor=white"
    subtitle_mode = plan.get("subtitles", "track")
    if subtitle_mode not in ("track", "burned"):
        raise ValueError("plan.subtitles must be track or burned")
    clips, transcript, webvtt, report = [], [], ["WEBVTT\n"], []
    elapsed = 0.0
    for index, scene in enumerate(plan["scenes"]):
        prefix = assets / f"{index + 1:02}"
        audio = synthesize(plan, scene, prefix, plan_path)
        voice_duration = duration(ffmpeg, audio)
        if voice_duration < 0.2:
            raise RuntimeError(f"Empty narration for scene {index + 1}.")
        card = scene.get("kind") == "card"
        start = float(scene.get("start", 0))
        if card:
            video_duration = float(scene.get("duration", 3))
        else:
            video = (plan_path.parent / scene["video"]).resolve()
            total = duration(ffmpeg, video)
            end = float(scene.get("end", total))
            if not 0 <= start < end <= total + 0.1:
                raise ValueError(f"Invalid trim in scene {index + 1}.")
            video_duration = end - start
        # The opening word is easy to miss when playback starts. Later scenes keep the short cue.
        voice_start = float(scene.get("narrationStart", 1.0 if index == 0 else 0.25))
        speed = float(scene.get("speed", 1))
        if speed < 0.25 or speed > 4:
            raise ValueError(f"Scene {index + 1} speed must be 0.25–4.")
        if card and speed != 1:
            raise ValueError(f"Scene {index + 1} is a card; speed applies to a clip.")
        if not card:
            video_duration /= speed
        length = max(video_duration, voice_start + voice_duration + 0.55)
        split_layout = social and vertical and presentation.get("stylePreset") in ("social-native", "bold-hook") and not card and scene.get("focus") and not scene.get("motion")
        if card:
            args = [ffmpeg, "-y", "-f", "lavfi", "-i", f"color=c=0x0d1826:s={width}x{height}:r={fps}:d={length}"]
            title = prefix.with_suffix(".title.txt")
            title.write_text("\n".join(textwrap.wrap(scene["title"], 18 if desktop_guide else (26 if vertical else 58))))
            subtitle = prefix.with_suffix(".subtitle.txt")
            subtitle.write_text("\n".join(textwrap.wrap(scene.get("subtitle", ""), 30 if vertical else 58)))
            title_size = 90 if social and vertical and presentation.get("stylePreset") in ("bold-hook", "desktop-guide") else 46
            filters = f"drawtext={common_text}:textfile='{filter_path(title)}':fontsize={title_size}:x=(w-tw)/2:y=h/2-100"
            filters += f",drawtext={common_text}:textfile='{filter_path(subtitle)}':fontsize={38 if desktop_guide else 28}:x=(w-tw)/2:y=h/2+10"
        else:
            source_duration = video_duration * speed
            args = [ffmpeg, "-y", "-ss", str(start), "-t", str(source_duration), "-i", str(video)]
            pace = "" if abs(speed - 1) < 1e-6 else f"setpts=PTS/{speed:.6f},"
            if split_layout:
                focus = scene.get("focus")
                if focus:
                    crop = f"iw*{focus['width']}:ih*{focus['height']}:iw*{focus['x']}:ih*{focus['y']}"
                else:
                    x, y = presentation.get("focusX", .5), presentation.get("focusY", .5)
                    crop = f"iw*0.5:ih*0.5:(iw-ow)*{x}:(ih-oh)*{y}"
                # Keep an uncropped overview visible while a separate detail view
                # enlarges a user-selected area. This does not track the cursor.
                filters = (f"[0:v]{pace}split=2[overview-source][detail-source];"
                    f"[overview-source]scale=1000:480:force_original_aspect_ratio=decrease,pad=1000:480:(ow-iw)/2:(oh-ih)/2:color=0x111d25,setsar=1[overview];"
                    f"[detail-source]crop={crop},scale=1000:400:force_original_aspect_ratio=decrease,pad=1000:400:(ow-iw)/2:(oh-ih)/2:color=0x111d25,setsar=1[detail];"
                    f"color=c=0x0d1826:s={width}x{height}:r={fps}:d={length}[canvas];"
                    f"[canvas][overview]overlay=40:350:shortest=1[with-overview];"
                    f"[with-overview][detail]overlay=40:870:shortest=1,fps={fps}")
            elif desktop_guide:
                # Show the entire source once, keeping headline and captions outside it.
                inner_width = (width * 94 // 100) // 2 * 2
                inner_height = (height * 46 // 100) // 2 * 2
                filters = f"{pace}scale={inner_width}:{inner_height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0x0d1826,setsar=1,fps={fps}"
            elif presentation.get("fit") == "cover":
                x, y = presentation.get("focusX", .5), presentation.get("focusY", .5)
                filters = f"{pace}scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}:(iw-ow)*{x}:(ih-oh)*{y},setsar=1,fps={fps}"
            else:
                filters = f"{pace}scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0x0d1826,setsar=1,fps={fps}"
            # Extend the last real frame before animation, so exits are animated even with longer narration.
            filters += f",tpad=stop_mode=clone:stop_duration={max(0, length - video_duration):.6f}"
            motion = scene.get("motion", {})
            zoom = motion.get("zoom")
            if zoom:
                # Focus coordinates are observed source positions, not tracking.
                zstart, ztime, zmax = zoom["start"], zoom["duration"], zoom["scale"]
                z = f"1+({zmax}-1)*min(1,max(0,(on/{fps}-{zstart})/{ztime}))"
                zx = f"max(0,min(iw-iw/zoom,iw*{zoom['x']}-iw/zoom/2))"
                zy = f"max(0,min(ih-ih/zoom,ih*{zoom['y']}-ih/zoom/2))"
                filters += f",zoompan=z='{z}':x='{zx}':y='{zy}':d=1:s={width}x{height}:fps={fps}"
            transition = motion.get("transition", "none")
            if transition != "none":
                seconds = min(float(motion.get("transitionDuration", .48)), length / 2)
                rotation = float(motion.get("rotation", .11))
                direction = 1 if transition == "slide-left" else -1
                # Rotate on an expanded canvas so its corners stay intact.
                padw, padh = width * 2, height * 2
                bigw = padw * 3
                angle = f"{rotation}*(max(0,1-t/{seconds})-max(0,1-({length}-t)/{seconds}))"
                cropx = f"{padw+(padw-width)//2}+{direction}*{padw}*(pow(max(0,1-t/{seconds}),2)-pow(max(0,1-({length}-t)/{seconds}),2))"
                filters += (f",pad={padw}:{padh}:(ow-iw)/2:(oh-ih)/2:color=0x0d1826,"
                    f"rotate='{angle}':ow=iw:oh=ih:c=0x0d1826,"
                    f"pad={bigw}:{padh}:{padw}:0:color=0x0d1826,"
                    f"crop={width}:{height}:'{cropx}':{(padh-height)//2}")
            if subtitle_mode == "burned" and not social:
                caption = prefix.with_suffix(".caption.txt")
                caption.write_text("\n".join(textwrap.wrap(scene.get("caption", scene["narration"]), 92)))
                filters += f",drawtext={common_text}:textfile='{filter_path(caption)}':fontsize=24:x=(w-tw)/2:y=h-th-28:box=1:boxcolor=0x0d1826@0.95:boxborderw=14:enable='between(t,{voice_start:.4f},{voice_start + voice_duration:.4f})'"
        if social:
            label = prefix.with_suffix(".label.txt")
            label.write_text(f"{index+1} / {len(plan['scenes'])}" if card else "\n".join(textwrap.wrap(plan["title"] if desktop_guide else scene.get("title", plan["title"]), 28 if vertical else 60)))
            size = caption_size if vertical else min(caption_size, 38)
            top = round(height * frame["safeTop"])
            bottom = round(height * frame["safeBottom"])
            animated = presentation.get("stylePreset") in ("social-native", "bold-hook")
            label_x = "'if(lt(t,0.3),(w-tw)/2+80*(1-t/0.3),(w-tw)/2)'" if animated else "(w-tw)/2"
            filters += f",drawtext={common_text}:textfile='{filter_path(label)}':fontsize={size}:x={label_x}:y={top}:box=1:boxcolor=0x0d1826@0.8:boxborderw=12"
            filters += f",drawbox=x=60:y={max(10, top-24)}:w={(width-120)*(index+1)/len(plan['scenes']):.2f}:h=6:color={accent}:t=fill"
            social_words = scene["narration"].split()
            per_cue = 6 if vertical else 10
            for offset in range(0, len(social_words), per_cue):
                cue = prefix.with_name(prefix.name + f"-cue-{offset}.txt")
                cue.write_text("\n".join(textwrap.wrap(" ".join(social_words[offset:offset+per_cue]), 28 if vertical else 60)))
                begin = voice_start + voice_duration * offset / len(social_words)
                end_cue = voice_start + voice_duration * min(len(social_words), offset+per_cue) / len(social_words)
                filters += f",drawtext={common_text}:textfile='{filter_path(cue)}':fontsize={size}:x=(w-tw)/2:y=h-th-{bottom}:box=1:boxcolor=black@0.8:boxborderw=12:enable='gte(t,{begin:.4f})*lt(t,{end_cue:.4f})'"
            if not animated:
                filters += f",fade=t=in:st=0:d=0.12,fade=t=out:st={max(0,length-.12):.6f}:d=0.12"
        clip = prefix.with_suffix(".mp4")
        args += ["-i", str(audio)]
        if split_layout:
            args += ["-filter_complex", filters + "[composed]", "-map", "[composed]", "-map", "1:a:0"]
        else:
            args += ["-map", "0:v:0", "-map", "1:a:0", "-vf", filters]
        args += [
                 "-af", f"apad=whole_dur=3.2,loudnorm=I=-18:TP=-1.5:LRA=11,adelay={round(voice_start * 1000)}:all=1,aresample=async=1:first_pts=0,apad,atrim=duration={length}",
                 "-t", str(length), "-c:v", "libx264", "-preset", "fast", "-crf", "20",
                 "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
                 "-movflags", "+faststart", str(clip)]
        run(args)
        clips.append(clip)
        transcript.append(f"{index + 1}\n{stamp(elapsed + voice_start)} --> {stamp(elapsed + voice_start + voice_duration)}\n{scene['narration']}\n")
        # Short native cues follow narration; do not put a whole paragraph on screen.
        words = scene["narration"].split()
        sentences = re.split(r"(?<=[.!?])\s+", scene["narration"].strip())
        groups = [sentence.split()[i:i + 12] for sentence in sentences for i in range(0, len(sentence.split()), 12)]
        consumed = 0
        for group in groups:
            cue_start = elapsed + voice_start + voice_duration * consumed / len(words)
            consumed += len(group)
            cue_end = elapsed + voice_start + voice_duration * consumed / len(words)
            cue_text = "\n".join(textwrap.wrap(" ".join(group), 48))
            webvtt.append(f"{stamp(cue_start).replace(',', '.')} --> {stamp(cue_end).replace(',', '.')}\n{cue_text}\n")
        # The picture is held on its last frame for this long when the narration outlasts the clip.
        frozen = 0.0 if card else round(max(0.0, length - video_duration), 2)
        if frozen > 1.0:
            print(f"Warning: scene {index + 1} holds its last frame for {frozen:.1f}s (narration is longer than the clip)", file=sys.stderr, flush=True)
        measured = duration(ffmpeg, clip)
        narration_end = voice_start + voice_duration
        tail = round(length - narration_end, 3)
        print(f"Scene {index + 1}: narration ends at {narration_end:.2f}s, planned {length:.2f}s, measured {measured:.2f}s", flush=True)
        if abs(measured - length) > 0.15:
            print(f"Warning: scene {index + 1} measured {measured:.2f}s differs from planned {length:.2f}s", file=sys.stderr, flush=True)
        report.append({"scene": index + 1, "chapterId": scene.get("chapterId"), "start": elapsed, "duration": length, "measuredDuration": round(measured, 3), "voiceDuration": round(voice_duration, 3), "voiceStart": voice_start, "narrationEnd": round(narration_end, 3), "tailSeconds": tail, "speed": speed, "frozenSeconds": frozen})
        elapsed += length
        print(f"Rendered scene {index + 1}/{len(plan['scenes'])}", flush=True)
    concat = assets / "concat.txt"
    concat.write_text("".join("file '" + str(path).replace("'", "'\\''") + "'\n" for path in clips))
    dry_output = assets / "dry-concat.mp4" if plan.get("musicAsset") else output
    run([ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", str(concat), "-c", "copy", "-movflags", "+faststart", str(dry_output)])
    if plan.get("musicAsset"):
        music = presentation["music"]
        bed = f"[1:a]atrim=duration={elapsed:.6f},asetpts=PTS-STARTPTS,volume={music['gain']},afade=t=in:d=0.35,afade=t=out:st={max(0,elapsed-.65):.6f}:d=0.65[bed]"
        if music.get("duck", True):
            mix = bed + ";[0:a]asplit=2[voice][key];[bed][key]sidechaincompress=threshold=0.015:ratio=8:attack=15:release=350[ducked];[voice][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[mix]"
        else:
            mix = bed + ";[0:a][bed]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[mix]"
        run([ffmpeg,"-y","-i",str(dry_output),"-stream_loop","-1","-i",plan["musicAsset"]["file"],"-filter_complex",mix,"-map","0:v:0","-map","[mix]","-c:v","copy","-c:a","aac","-b:a","192k","-t",f"{elapsed:.6f}","-movflags","+faststart",str(output)])
    output.with_suffix(".srt").write_text("\n".join(transcript))
    output.with_suffix(".vtt").write_text("\n".join(webvtt))
    output.with_suffix(".timing.json").write_text(json.dumps(report, indent=2) + "\n")
    run([ffmpeg, "-y", "-ss", "0.1", "-i", str(output), "-frames:v", "1", "-vf", "scale=960:-2", str(output.with_suffix(".jpg"))])
    print(f"Saved {output} ({elapsed:.1f}s)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    render(args.plan.resolve(), args.output.resolve())
