"""Independent FFmpeg finishing for the settings exposed by the recovered UI.

All cards use the project's actual text and media. This module does not perform
identity QA, source separation, or infer editorial decisions from unavailable models.
"""
from __future__ import annotations

import json
import asyncio
import os
from pathlib import Path
import shutil
import tempfile
import time
import copy

from PIL import Image, ImageOps, ImageDraw, ImageFont

from .errors import require
from .recipes import safe_number


def _ass_time(seconds):
    centiseconds = round(max(0, seconds) * 100)
    hour, rest = divmod(centiseconds, 360000)
    minute, rest = divmod(rest, 6000)
    second, fraction = divmod(rest, 100)
    return f"{hour}:{minute:02}:{second:02}.{fraction:02}"


def _text(value):
    return str(value or "").replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\r", "").replace("\n", "\\N")


def _reserve(path):
    for n in range(10000):
        candidate = path if n == 0 else path.with_name(f"{path.stem}-{n + 1}{path.suffix}")
        if any(candidate.with_suffix(suffix).exists() for suffix in [".ass", ".finishing.json", ".srt", ".production.json", ".txt"]):
            continue
        try:
            descriptor = os.open(candidate, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            continue
        os.close(descriptor)
        return candidate
    raise FileExistsError("Không cấp được tên file xuất mới")


def _photo_canvas(path, size, source=None, *, logo=False):
    width, height = size
    canvas = Image.new("RGBA" if logo else "RGB", size, (0, 0, 0, 0) if logo else (15, 23, 42))
    try:
        if source:
            require(Path(source).is_file(), "Ảnh logo/sản phẩm không còn tồn tại")
            with Image.open(source) as picture:
                if logo:
                    picture = ImageOps.contain(picture.convert("RGBA"), (max(1, width // 6), max(1, height // 6)))
                    canvas.paste(picture, (width - picture.width - max(8, width // 40), max(8, height // 40)), picture)
                else:
                    picture = ImageOps.contain(picture.convert("RGB"), (max(1, int(width * .8)), max(1, int(height * .6))))
                    canvas.paste(picture, ((width - picture.width) // 2, int(height * .08)))
        canvas.save(path, "PNG")
    finally:
        canvas.close()


def _overlay_script(kind, row, settings, *, width, height, duration, speed, intro, end):
    """Produce timed text once, from the same owning timeline as audio/video."""
    events = []
    no_text = bool(settings.get("no_text"))
    main_duration = duration - intro - end
    base_font = max(12, round(height * .038))

    def add(start, finish, text, *, x=None, y=None, size=None, align=2, style="Text", background=False):
        if no_text or not str(text or "").strip() or finish <= start:
            return
        start, finish = max(0, start), min(duration, finish)
        if finish <= start:
            return
        tags = f"\\an{align}\\fs{int(size or base_font)}"
        if x is not None:
            tags += f"\\pos({round(x)},{round(y)})"
        if background:
            tags += "\\bord8\\shad0\\3c&H202020&"
        events.append({"start": start, "end": finish, "text": str(text), "style": style,
                       "x": x, "y": y, "size": int(size or base_font), "align": align, "background": background,
                       "ass": "{" + tags + "}" + _text(text)})

    if settings.get("subtitles"):
        for cue in row.get("cues") or []:
            add(intro + float(cue["start"]) / speed, intro + float(cue["end"]) / speed, cue.get("text"),
                size=base_font * safe_number(settings.get("sub_scale"), 1, .6, 1.8), style="Subtitle")
    if kind in {"film", "series"}:
        if intro:
            add(0, intro, (row.get("editorial") or {}).get("episode_card") or row.get("script_title") or row.get("name"), x=width / 2, y=height / 2, size=height * .07, align=5)
        characters = {c["id"]: c for c in (row.get("bible") or {}).get("characters") or []}
        locations = {str(c["id"]): c for c in (row.get("bible") or {}).get("locations") or [] if isinstance(c, dict) and c.get("id")}
        seen = set()
        for shot in row.get("shots") or []:
            start = intro + float(shot.get("start") or 0) / speed
            finish = min(intro + main_duration, start + min(2.5, (float(shot.get("end") or 0) - float(shot.get("start") or 0)) / speed))
            if settings.get("scene_cards"):
                location = locations.get(str(shot.get("location")), {}).get("name") or shot.get("location_name") or ""
                label = " · ".join(str(v) for v in [shot.get("time"), location] if v)
                add(start, finish, label, x=width * .035, y=height * .07, align=7, background=True, size=height * .035)
            if settings.get("name_cards"):
                for line in shot.get("lines") or []:
                    speaker = line.get("speaker")
                    if speaker in seen or speaker not in characters:
                        continue
                    seen.add(speaker)
                    person = characters[speaker]
                    add(start, finish, " · ".join(str(v) for v in [person.get("name"), person.get("role")] if v),
                        x=width * .05, y=height * .72, align=4, background=True)
        mode = settings.get("cta_mode") or "off"
        cta = "ĐĂNG KÝ KÊNH" + (" · " + str(settings["cta_channel"]) if settings.get("cta_channel") else "")
        question = settings.get("cta_ask") or "Bạn nghĩ sao về câu chuyện này? Bình luận nhé!"
        if mode in {"pop", "both"} and main_duration >= 40:
            for fraction in ([1 / 3, 2 / 3] if main_duration >= 300 else [1 / 3]):
                start = intro + main_duration * fraction
                add(start, start + 4, cta + "\nThích · Bình luận · Chia sẻ", x=width / 2, y=height * .15, align=5, background=True)
        if mode in {"end", "both"} and end:
            add(duration - end, duration, cta + "\n" + str(question) + "\nThích · Bình luận · Chia sẻ",
                x=width / 2, y=height / 2, align=5, size=height * .055)
    if kind == "aff":
        if settings.get("screen_text", True):
            static = settings.get("aff_style") in {"asmr", "pov"}
            hook_override = str(settings.get("hook_text") or row.get("hook_text") or "").strip()
            if static:
                add(0, duration-end, hook_override, x=width / 2, y=height * .16, align=5, size=height * .06, background=True)
            for idx, shot in enumerate([] if static else row.get("shots") or []):
                start = intro + float(shot.get("start") or 0) / speed
                finish = intro + float(shot.get("end") or 0) / speed
                cap = hook_override if (idx == 0 and hook_override) else shot.get("caption")
                add(start, finish, cap, x=width / 2, y=height * .16, align=5, size=height * (.068 if idx == 0 and hook_override else .06), background=True)
        labels = [label for key, label in [("ad_label", "Quảng cáo"), ("ai_label", "Có sử dụng AI")] if settings.get(key)]
        add(0, duration, " · ".join(labels), x=width * .025, y=height * .025, align=7, size=height * .022)
        product = row.get("product") or {}
        if end:
            add(duration - end, duration, product.get("title"), x=width / 2, y=height * .74, align=5, size=height * .05)
            price = product.get("price_text") or product.get("price_note") or product.get("price")
            if not price and product.get("price_min") is not None:
                def _fmt_vnd(val):
                    try:
                        n = int(round(float(val)))
                        return f"{n:,}".replace(",", ".") + "đ"
                    except (TypeError, ValueError):
                        return str(val)
                pmin = product.get("price_min")
                pmax = product.get("price_max")
                price = f"{_fmt_vnd(pmin)} – {_fmt_vnd(pmax)}" if pmax and pmax != pmin else _fmt_vnd(pmin)
            if settings.get("show_price"):
                add(duration - end, duration, price, x=width / 2, y=height * .83, align=5, size=height * .055)
            add(duration - end, duration, settings.get("cta") or "Xem sản phẩm", x=width / 2, y=height * .93, align=5, size=height * .045, background=True)
    subtitle_primary = "&H0000FFFF" if settings.get("subtitle_style") != "box" else "&H00FFFFFF"
    border = 3 if settings.get("subtitle_style") == "box" else 1
    header = (f"[Script Info]\nScriptType: v4.00+\nPlayResX: {width}\nPlayResY: {height}\nWrapStyle: 0\n"
              "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
              f"Style: Text,Arial,{base_font},&H00FFFFFF,&H000000FF,&H80000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,2,20,20,20,1\n"
              f"Style: Subtitle,Arial,{base_font},{subtitle_primary},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,{border},2,1,2,20,20,{max(8, round(height * .055))},1\n"
              "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n")
    return header + "\n".join(f"Dialogue: 0,{_ass_time(e['start'])},{_ass_time(e['end'])},{e['style']},,0,0,0,,{e['ass']}" for e in events) + "\n", events


def text_font_path(text, settings):
    if settings.get('font_path'):
        require(Path(settings['font_path']).is_file(), 'Không tìm thấy font chữ đã chọn', 'font_missing', 409)
        return str(settings['font_path'])
    candidates = ['/System/Library/Fonts/Supplemental/Arial Unicode.ttf', 'C:/Windows/Fonts/ARIALUNI.TTF']
    if any('\uac00' <= ch <= '\ud7af' for ch in text):
        candidates += ['/System/Library/Fonts/AppleSDGothicNeo.ttc', 'C:/Windows/Fonts/malgun.ttf']
    elif any('\u3040' <= ch <= '\u9fff' for ch in text):
        candidates += ['/System/Library/Fonts/Hiragino Sans GB.ttc', 'C:/Windows/Fonts/msyh.ttc', 'C:/Windows/Fonts/msgothic.ttc',
                       '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc']
    elif any('\u0900' <= ch <= '\u097f' for ch in text):
        candidates += ['/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc', 'C:/Windows/Fonts/Nirmala.ttf']
    elif any('\u0e00' <= ch <= '\u0e7f' for ch in text):
        candidates += ['/System/Library/Fonts/ThonburiUI.ttc', 'C:/Windows/Fonts/tahoma.ttf']
    candidates += ['/System/Library/Fonts/Supplemental/Arial.ttf', 'C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']
    return next((str(p) for p in candidates if Path(p).is_file()), None)


async def _raster_track(events, work, *, width, height, duration, settings, cancel):
    """A changing transparent PNG track works with FFmpeg builds without libass."""
    fonts = {}
    starts, ends = {}, {}
    for index, event in enumerate(events):
        starts.setdefault(event["start"], []).append(index)
        ends.setdefault(event["end"], []).append(index)
    changes = sorted({0.0, duration, *starts, *ends})
    active, lines = set(), []
    for n, start in enumerate(changes[:-1]):
        if n % 4 == 0:
            await asyncio.sleep(0)
            require(not cancel or not cancel.is_set(), "Đã hủy dựng chữ", "cancelled", 409)
        active.difference_update(ends.get(start, []))
        active.update(starts.get(start, []))
        canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        try:
            draw = ImageDraw.Draw(canvas)
            for index in sorted(active):
                event = events[index]
                size = max(8, int(event["size"]))
                font_path = text_font_path(event['text'], settings)
                key = (font_path, size)
                if key not in fonts:
                    fonts[key] = ImageFont.truetype(font_path, size) if font_path else ImageFont.load_default(size=size)
                font = fonts[key]
                wrapped = []
                for paragraph in event["text"].splitlines():
                    line = ""
                    for char in paragraph:
                        trial = line + char
                        if line and draw.textlength(trial, font=font) > width * .9:
                            wrapped.append(line)
                            line = char
                        else:
                            line = trial
                    wrapped.append(line)
                text = "\n".join(wrapped)
                bounds = draw.multiline_textbbox((0, 0), text, font=font, spacing=max(2, size // 4))
                text_width, text_height = bounds[2] - bounds[0], bounds[3] - bounds[1]
                align = event["align"]
                x = event["x"] if event["x"] is not None else width / 2
                y = event["y"] if event["y"] is not None else height * .93
                left = x if align in {4, 7} else x - text_width / 2
                top = y if align == 7 else y - text_height if align == 2 else y - text_height / 2
                left, top = max(3, left), max(3, top)
                if event["background"] or (event["style"] == "Subtitle" and settings.get("subtitle_style") == "box"):
                    pad = max(3, size // 5)
                    draw.rounded_rectangle((left-pad, top-pad, left+text_width+pad, top+text_height+pad), radius=pad, fill=(8, 12, 20, 200))
                color = (255, 230, 40, 255) if event["style"] == "Subtitle" and settings.get("subtitle_style") != "box" else (255, 255, 255, 255)
                draw.multiline_text((left-bounds[0], top-bounds[1]), text, font=font, fill=color, spacing=max(2, size // 4),
                                    align="left" if align in {4, 7} else "center", stroke_width=max(1, size // 15), stroke_fill=(0, 0, 0, 255))
            filename = f"text_{n:06d}.png"
            canvas.save(work / filename, "PNG")
        finally:
            canvas.close()
        lines.extend([f"file '{filename}'", f"duration {changes[n+1]-start:.8f}"])
    lines.append(f"file 'text_{len(changes)-2:06d}.png'")
    concat = work / "text-track.txt"
    concat.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return concat


async def _segment(media, source, output, *, start, end, speed, size, fps, settings, label="", cues=(), voice=None, cancel=None):
    """Cut an actual media span; the subtitle mapping uses that same span."""
    info = await media.probe(source)
    start, end = max(0, start), min(float(info["duration"]), end)
    require(end > start, "Đoạn dựng không có thời lượng")
    duration = (end - start) / speed
    width, height = size
    args = [shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(start), "-i", str(source)]
    filters = [f"[0:v]scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps},setpts=(PTS-STARTPTS)/{speed}[picture]"]
    events, exported = [], []
    if label:
        events.append({"start": 0, "end": duration, "text": label, "style": "Text", "x": width * .04, "y": height * .06,
                       "size": max(12, int(height * .04)), "align": 7, "background": True})
    for cue in cues:
        a, b = max(start, float(cue["start"])), min(end, float(cue["end"]))
        if b <= a:
            continue
        mapped = {**cue, "start": (a - start) / speed, "end": (b - start) / speed}
        exported.append(mapped)
        if settings.get("subtitles") and not settings.get("no_text"):
            events.append({"start": mapped["start"], "end": mapped["end"], "text": cue.get("text", ""), "style": "Subtitle", "x": None, "y": None,
                           "size": max(12, int(height * .038)), "align": 2, "background": False})
    video, audio_index, next_index = "picture", 0, 1
    if voice:
        args += ["-ss", str(start), "-i", str(voice)]
        audio_index, next_index = 1, 2
    if events:
        text_dir = output.parent / (output.stem + "-text")
        text_dir.mkdir()
        track = await _raster_track(events, text_dir, width=width, height=height, duration=duration, settings=settings, cancel=cancel)
        args += ["-f", "concat", "-safe", "0", "-i", str(track)]
        filters.append(f"[picture][{next_index}:v]overlay=0:0:shortest=1[caption]")
        video = "caption"
    if voice or info.get("audio"):
        filters.append(f"[{audio_index}:a]aformat=sample_rates=48000:channel_layouts=stereo,atempo={speed},apad=whole_dur={duration},atrim=end={duration},asetpts=N/SR/TB[audio]")
    else:
        filters.append(f"anullsrc=r=48000:cl=stereo,atrim=end={duration}[audio]")
    args += ["-filter_complex", ";".join(filters), "-map", f"[{video}]", "-map", "[audio]", "-t", str(duration), "-c:v", "libx264", "-preset", "fast",
             "-crf", "20", "-threads", str(int(safe_number(settings.get("render_threads"), 2, 1, 4))), "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-movflags", "+faststart", str(output)]
    await media.command(args, cancel=cancel)
    actual = await media.probe(output)
    return actual, exported


async def _editorial_wrap(media, source, finished, work, *, row, settings, size, speed, cancel):
    editorial = row.get("editorial") or {}
    hook = next((s for s in row.get("shots") or [] if str(s.get("id")) == str(settings.get("hook"))), None)
    hook = hook if settings.get("cold_open") and hook else None
    recap = editorial.get("recap") if settings.get("recap", True) else None
    teaser = editorial.get("teaser") if settings.get("teaser", True) else None
    if not hook and not recap and not teaser:
        return None
    fps = int(safe_number(settings.get("fps"), 30, 12, 60))
    clips, segments, prefix_cues, cursor = [], [], [], 0.0
    if recap:
        require(Path(recap.get("path") or "").is_file(), "Không còn video tập trước để dựng tóm tắt")
        clip, cues = await _segment(media, recap["path"], work / "recap.mp4", start=float(recap["start"]), end=float(recap["end"]), speed=1,
                    size=size, fps=fps, settings={**settings, "subtitles": False}, label="Tập trước", cues=recap.get("cues") or [], cancel=cancel)
        clips.append(clip["path"])
        prefix_cues.extend({**cue, "start": cursor + cue["start"], "end": cursor + cue["end"]} for cue in cues)
        segments.append({"kind": "recap", "source": recap["path"], "source_start": recap["start"], "source_end": recap["end"], "start": cursor, "duration": clip["duration"]})
        cursor += clip["duration"]
    if hook:
        start = float(hook.get("start") or 0)
        end = min(float(hook.get("end") or start), start + 3.5)
        clip, cues = await _segment(media, source, work / "hook.mp4", start=start, end=end, speed=speed, size=size, fps=fps,
                        settings=settings, cues=row.get("cues") or [], voice=settings.get("voice") or None, cancel=cancel)
        clips.append(clip["path"])
        prefix_cues.extend({**cue, "start": cursor + cue["start"], "end": cursor + cue["end"]} for cue in cues)
        segments.append({"kind": "hook", "shot_id": hook["id"], "source": str(source), "source_start": start, "source_end": end, "start": cursor, "duration": clip["duration"]})
        cursor += clip["duration"]
    prefix_duration = cursor
    main = await media.probe(finished)
    clips.append(str(finished))
    segments.append({"kind": "episode" if editorial else "film", "source": str(finished), "start": cursor, "duration": main["duration"]})
    cursor += main["duration"]
    teaser_duration = 0
    if teaser:
        width, height = size
        cards = work / "teaser-text"
        cards.mkdir()
        event = {"start": 0, "end": 3, "text": str(teaser), "style": "Text", "x": width / 2, "y": height / 2,
                 "size": max(12, int(height * .065)), "align": 5, "background": False}
        await _raster_track([event], cards, width=width, height=height, duration=3, settings=settings, cancel=cancel)
        image = work / "teaser.png"
        with Image.open(cards / "text_000000.png") as text_layer:
            with Image.new("RGB", size, (0, 0, 0)) as background:
                background.paste(text_layer, (0, 0), text_layer)
                background.save(image)
        card = await media.slideshow([str(image)], [3], work / "teaser.mp4", options={"w": width, "h": height, "fps": fps, "motion": "static"}, cancel=cancel)
        clips.append(card["path"])
        teaser_duration = card["duration"]
        segments.append({"kind": "teaser", "text": str(teaser), "start": cursor, "duration": teaser_duration})
        cursor += teaser_duration
    merged = await media.merge(clips, work / "editorial.mp4", options={"w": size[0], "h": size[1], "fps": fps}, cancel=cancel)
    target = _reserve(finished.with_name(finished.stem + "-editorial.mp4"))
    try:
        Path(merged["path"]).replace(target)
        actual = await media.probe(target)
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    return {"result": actual, "prefix_seconds": prefix_duration, "teaser_seconds": teaser_duration, "segments": segments, "prefix_cues": prefix_cues}


async def montage(media, shots, settings, folder, *, cancel=None):
    """Cut real source spans to an observed music grid, or a stated even cadence."""
    speed = safe_number(settings.get("speed"), 1.1, 1, 1.3) if settings.get("pace") == "fast" else 1
    body = max(1, safe_number(settings.get("seconds"), 15, 5, 180) - (2.8 if settings.get("end_card") else 0))
    require(body * int(settings.get("fps") or 30) >= len(shots), "Montage có nhiều cảnh hơn số frame video; giảm số cảnh hoặc tăng thời lượng", "montage_timeline_capacity", 409)
    grid = {"method": "even_cadence", "beat_seconds": None, "phase": 0, "confidence": None}
    if settings.get("music"):
        import numpy as np
        raw = await media.command([shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(settings["music"]),
            "-t", str(min(90, body)), "-ac", "1", "-ar", "22050", "-f", "f32le", "pipe:1"], cancel=cancel, output_limit=9 * 1024 * 1024)
        samples = np.frombuffer(raw, dtype="<f4")
        hop = 512
        frames = samples[:len(samples) // hop * hop].reshape(-1, hop)
        if len(frames) >= 90:
            energy = np.sqrt(np.mean(frames * frames, axis=1))
            flux = np.maximum(0, np.diff(energy, prepend=energy[0]))
            flux -= flux.mean()
            if float(np.std(energy)) > .1 * max(.0001, float(np.mean(energy))) and np.linalg.norm(flux) > 1e-5:
                scores = []
                for lag in range(round(.33 * 22050 / hop), round(1.0 * 22050 / hop) + 1):
                    norm = np.linalg.norm(flux[:-lag]) * np.linalg.norm(flux[lag:])
                    scores.append((float(np.dot(flux[:-lag], flux[lag:]) / norm) if norm > 0 else 0, lag))
                score, lag = max(scores)
                if score >= .25:
                    grid = {"method": "rms_onset_autocorrelation", "beat_seconds": lag * hop / 22050,
                            "phase": int(np.argmax(flux[:lag])) * hop / 22050, "confidence": round(score, 4)}
    boundaries = [0.0]
    minimum = max(1 / int(settings.get("fps") or 30), min(.2, body / (2 * len(shots))))
    for i in range(1, len(shots)):
        target = body * i / len(shots)
        if grid["beat_seconds"]:
            beat, phase = grid["beat_seconds"], grid["phase"]
            target = phase + round((target - phase) / beat) * beat
        boundaries.append(min(body - minimum * (len(shots) - i), max(boundaries[-1] + minimum, target)))
    boundaries.append(body)
    work = Path(folder) / f"montage-{time.time_ns()}"
    work.mkdir(parents=True)
    clips, timeline, spans, cursor = [], [], [], 0.0
    first = await media.probe(shots[0]["clip"])
    size = (int(first.get("w") or 1920), int(first.get("h") or 1080))
    for i, original in enumerate(shots):
        info = await media.probe(original["clip"])
        length = (boundaries[i + 1] - boundaries[i]) * speed
        available = float(info["duration"])
        chosen = original.get("cut") or {}
        if not isinstance(chosen, dict):
            chosen = {}
        start = safe_number(chosen.get("start"), max(0, (available - length) / 2), 0, max(0, available - .1))
        end = min(available, start + length)
        result, _ = await _segment(media, original["clip"], work / f"shot-{original['id']}.mp4", start=start, end=end, speed=1,
                                  size=size, fps=int(settings.get("fps") or 30), settings={"no_text": True}, cancel=cancel)
        clips.append(result["path"])
        shot = copy.deepcopy(original)
        shot.update(start=cursor, end=cursor + length, source_start=start, source_end=end)
        timeline.append(shot)
        spans.append({"id": original["id"], "source": original["clip"], "source_start": start, "source_end": end,
                      "start": boundaries[i], "end": boundaries[i + 1], "padding_seconds": max(0, length - (end - start))})
        cursor += length
    return {"clips": clips, "durations": [(boundaries[i+1] - boundaries[i]) * speed for i in range(len(shots))], "shots": timeline,
            "facts": {**grid, "spans": spans, "body_seconds": body, "source_selection": "explicit_cut_or_center"}}


async def spoken_timeline(media, clips, shots, settings, folder, *, cancel=None):
    """Own the derived dialogue timeline; never apply this to imported SRT timing."""
    folder = Path(folder) / f"dialogue-{time.time_ns()}"
    folder.mkdir(parents=True)
    cursor, result, timeline, cues, spans, durations = 0., [], [], [], [], []
    for index, (clip, original) in enumerate(zip(clips, shots)):
        info = await media.probe(clip)
        available = float(info["duration"])
        require(available > 0, "Clip thoại không có thời lượng hợp lệ")
        lines = [line for line in original.get("lines") or [] if str(line.get("text") or "").strip()]
        qa = original.get("speech_qa") or {}
        speech = qa.get("speech")
        start, end, method = 0., available, "whole_clip_preserved_unknown_speech"
        length = available if lines else max(.1, float(original.get("end") or 0) - float(original.get("start") or 0))
        if settings.get("dub") and len(lines) == 1 and original.get("dub_file"):
            audio = await media.probe(original["dub_file"])
            length = float(audio["duration"])
            require(length > 0, "Audio giọng Muse không có thời lượng")
            end, method = min(available, length), "measured_tts_duration"
        elif lines and qa.get("status") == "pass" and isinstance(speech, (list, tuple)) and len(speech) == 2:
            a, b = map(float, speech)
            if 0 <= a < b <= available + .1:
                start, end = max(0, a - .08), min(available, b + .12)
                length, method = end - start, "measured_acoustic_speech_span"
        elif not lines:
            end, method = min(available, length), "planned_visual_duration"
        selected = str(clip)
        if start > .01 or end < available - .01:
            cut, _ = await _segment(media, clip, folder / f"shot-{original['id']}.mp4", start=start, end=end, speed=1,
                                   size=(int(info.get("w") or 1920), int(info.get("h") or 1080)), fps=int(settings.get("fps") or 30),
                                   settings={**settings, "no_text": True}, cancel=cancel)
            selected = cut["path"]
        result.append(selected)
        shot = copy.deepcopy(original)
        shot.update(start=cursor, end=cursor + length, source_start=start, source_end=end, rendered_clip=selected)
        timeline.append(shot)
        alignment = qa.get("alignment") or []
        weighted = sum(max(1, len(line["text"].split())) for line in lines)
        position = 0.
        for number, line in enumerate(lines):
            weight = max(1, len(line["text"].split()))
            a, b, timing = position, position + length * weight / weighted, "word_weighted_estimate"
            if method == "measured_acoustic_speech_span" and len(alignment) == len(lines):
                supplied = alignment[number]
                if isinstance(supplied, dict) and supplied.get("start") is not None and supplied.get("end") is not None:
                    a = max(0, min(length, float(supplied["start"]) - start))
                    b = max(a, min(length, float(supplied["end"]) - start))
                    timing = supplied.get("method") or timing
            if b > a:
                cues.append({"id": len(cues) + 1, "start": cursor + a, "end": cursor + b, "text": line["text"],
                             "speaker": line.get("speaker"), "estimated": True, "timing_method": timing})
            position += length * weight / weighted
        spans.append({"id": original["id"], "source": str(clip), "source_start": start, "source_end": end, "start": cursor,
                      "end": cursor + length, "method": method, "padding_seconds": max(0, length - (end-start))})
        cursor += length
        durations.append(length)
    return {"clips": result, "shots": timeline, "cues": cues, "durations": durations, "duration": cursor,
            "facts": {"method": "speech_aware_dialogue_assembly", "spans": spans, "unknown_speech_policy": "preserve_whole_clip"}}


async def finish(media, source, output, *, kind, row, settings, cancel=None):
    """Finish a clean scene assembly; source subtitles/audio must not be pre-mixed."""
    source, output = Path(source), Path(output)
    info = await media.probe(source)
    require(info.get("video") and info.get("duration", 0) > 0, "Video nguồn chưa hợp lệ để hoàn thiện")
    width, height = int(info.get("w") or 1920), int(info.get("h") or 1080)
    speed = 1.0
    if not settings.get("voice") and not settings.get("dub"):
        if kind == "aff" and settings.get("pace") == "fast":
            speed = safe_number(settings.get("speed"), 1.1, 1, 1.3)
        elif kind == "film" and settings.get("pace") in {"drama", "flow"}:
            speed = safe_number(settings.get("talk_speed"), 1.1, 1, 1.3)
    if kind == "aff" and settings.get("_timelapse_speed"):
        speed = safe_number(settings["_timelapse_speed"], 1, .25, 128)
    main_duration = float(info["duration"]) / speed
    intro = 3.0 if kind == "film" and settings.get("bookends") else 0.0
    end = 2.8 if kind == "aff" and settings.get("end_card") else 4.0 if kind == "film" and settings.get("cta_mode") in {"end", "both"} else 0.0
    duration = main_duration + intro + end
    target = _reserve(output)
    completed = False
    args = [shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source)]
    input_index = 1

    def add_input(path, *, loop=False):
        nonlocal input_index
        require(Path(path).is_file(), "File âm thanh/hình ảnh không còn tồn tại: " + str(path))
        if loop:
            args.extend(["-stream_loop", "-1"])
        args.extend(["-i", str(path)])
        index = input_index
        input_index += 1
        return index

    try:
        with tempfile.TemporaryDirectory(prefix=".finishing-", dir=target.parent) as temp_dir:
            work = Path(temp_dir)
            filters = [f"[0:v]setpts=(PTS-STARTPTS)/{speed},tpad=start_mode=clone:start_duration={intro}:stop_mode=clone:stop_duration={end}[picture0]"]
            video = "picture0"
            if intro:
                filters.append(f"[{video}]drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='lt(t,{intro})'[intro]")
                video = "intro"
            if kind == "film" and end:
                filters.append(f"[{video}]drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='gte(t,{duration-end})'[end]")
                video = "end"
            if kind == "film" and settings.get("bookends"):
                filters.append(f"[{video}]fade=t=out:st={max(intro, duration - max(end, 1.2))}:d={min(1.2, main_duration)}[fade]")
                video = "fade"
            if kind == "aff" and end:
                card = work / "product-card.png"
                photos = (row.get("product") or {}).get("photos") or []
                _photo_canvas(card, (width, height), photos[0] if photos else None)
                args.extend(["-loop", "1", "-i", str(card)])
                card_index = input_index
                input_index += 1
                filters.append(f"[{video}][{card_index}:v]overlay=0:0:shortest=1:enable='gte(t,{duration-end})'[product]")
                video = "product"
            if settings.get("logo"):
                logo = work / "logo.png"
                _photo_canvas(logo, (width, height), settings["logo"], logo=True)
                args.extend(["-loop", "1", "-i", str(logo)])
                logo_index = input_index
                input_index += 1
                filters.append(f"[{video}][{logo_index}:v]overlay=0:0:shortest=1[logo]")
                video = "logo"
            script, events = _overlay_script(kind, row, settings, width=width, height=height, duration=duration, speed=speed, intro=intro, end=end)
            ass = work / "overlays.ass"
            ass.write_text(script, encoding="utf-8")
            if events:
                track = await _raster_track(events, work, width=width, height=height, duration=duration, settings=settings, cancel=cancel)
                args.extend(["-f", "concat", "-safe", "0", "-i", str(track)])
                text_index = input_index
                input_index += 1
                filters.append(f"[{video}][{text_index}:v]overlay=0:0:shortest=1[text]")
                video = "text"
            speech = []
            if info.get("audio") and settings.get("clip_audio", True):
                filters.append(f"[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume={safe_number(settings.get('clip_volume'),1,0,2)},atempo={speed}[original]")
                speech.append("[original]")
            if settings.get("voice"):
                voice = add_input(settings["voice"])
                filters.append(f"[{voice}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume={safe_number(settings.get('voice_volume'),1,0,2)}[voice]")
                speech.append("[voice]")
            if speech:
                filters.append("".join(speech) + f"amix=inputs={len(speech)}:normalize=0:duration=longest,apad=whole_dur={main_duration},atrim=end={main_duration},asetpts=N/SR/TB[speech0]")
            else:
                filters.append(f"anullsrc=r=48000:cl=stereo,atrim=end={main_duration}[speech0]")
            audio_filters = []
            if settings.get("voice_eq"):
                audio_filters.extend(["highpass=f=75", "lowpass=f=12000", "acompressor=threshold=0.15:ratio=2:attack=20:release=250"])
            if settings.get("audio_level"):
                audio_filters.append("loudnorm=I=-16:TP=-1.5:LRA=11")
            audio_filters.extend([f"adelay={round(intro*1000)}:all=1", f"apad=whole_dur={duration}", f"atrim=end={duration}", "asetpts=N/SR/TB"])
            filters.append("[speech0]" + ",".join(audio_filters) + "[speech]")
            if settings.get("music"):
                music = add_input(settings["music"], loop=True)
                filters.append(f"[{music}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume={safe_number(settings.get('music_volume'),.15,0,2)},atrim=end={duration},afade=t=out:st={max(0,duration-3)}:d={min(3,duration)}[music]")
                if settings.get("duck") and speech:
                    filters.append("[speech]asplit=2[dialogue][detector]")
                    filters.append("[music][detector]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=600[ducked]")
                    filters.append("[dialogue][ducked]amix=inputs=2:normalize=0:duration=longest[audio]")
                else:
                    filters.append("[speech][music]amix=inputs=2:normalize=0:duration=longest[audio]")
            else:
                filters.append("[speech]anull[audio]")
            args.extend(["-filter_complex", ";".join(filters), "-map", f"[{video}]", "-map", "[audio]", "-t", str(duration),
                         "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p", "-threads", str(int(safe_number(settings.get("render_threads"), 2, 1, 4))),
                         "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", str(target)])
            await media.command(args, cancel=cancel)
            result = await media.probe(target)
            require(result.get("video") and result.get("duration", 0) > 0, "FFmpeg chưa xuất video hoàn chỉnh")
            metadata = {"speed": speed, "intro_seconds": intro, "end_seconds": end, "duration": result["duration"], "text_renderer": "pillow",
                        "text_events": [{k: v for k, v in event.items() if k != "ass"} for event in events],
                        "audio": {"duck": bool(settings.get("duck") and settings.get("music") and speech), "eq": bool(settings.get("voice_eq")), "level": bool(settings.get("audio_level"))}}
            metadata["output_cues"] = [{**cue, "start": intro + cue["start"] / speed, "end": intro + cue["end"] / speed} for cue in row.get("cues") or []]
            wrapped = await _editorial_wrap(media, source, target, work, row=row, settings=settings, size=(width, height), speed=speed, cancel=cancel) if kind == "film" else None
            if wrapped:
                prefix = wrapped["prefix_seconds"]
                metadata["output_cues"] = wrapped["prefix_cues"] + [{**cue, "start": prefix + cue["start"], "end": prefix + cue["end"]} for cue in metadata["output_cues"]]
                metadata["text_events"] = [{**event, "start": prefix + event["start"], "end": prefix + event["end"]} for event in metadata["text_events"]]
                metadata.update(intro_seconds=intro + prefix, end_seconds=end + wrapped["teaser_seconds"], editorial=wrapped["segments"],
                                prefix_seconds=prefix, duration=wrapped["result"]["duration"])
                # The first file is an owned intermediate, never published.
                target.unlink()
                target = Path(wrapped["result"]["path"])
                result = wrapped["result"]
                # Export the same retimed text events as the produced video.
                lines = script.split("[Events]\n", 1)[0] + "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
                script = lines + "\n".join(f"Dialogue: 0,{_ass_time(e['start'])},{_ass_time(e['end'])},{e['style']},,0,0,0,,{_text(e['text'])}" for e in metadata["text_events"]) + "\n"
            target.with_suffix(".ass").write_text(script, encoding="utf-8")
            target.with_suffix(".finishing.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
            completed = True
            return {**result, "mode": "finished", "finishing": metadata}
    finally:
        if not completed:
            target.unlink(missing_ok=True)
