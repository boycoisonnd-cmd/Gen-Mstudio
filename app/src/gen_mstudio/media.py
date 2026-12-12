"""Owned, cancellable local media operations. No shell and no target binaries."""
from __future__ import annotations

import asyncio
import contextlib
import json
import math
import os
from pathlib import Path
import shutil
import signal
import tempfile
import time
from typing import Any

from .errors import AppError, require


def check_cancel(cancel: asyncio.Event | None) -> None:
    if cancel is not None and cancel.is_set():
        raise AppError("Đã dừng tác vụ", "cancelled", 409)


def local_file(value: str | Path) -> Path:
    p = Path(value).expanduser().resolve()
    require(p.is_file(), f"Không tìm thấy file: {p}", "file_not_found", 404)
    require(p.stat().st_size > 0, f"File rỗng: {p.name}", "invalid_media")
    return p


def file_url(p: Path) -> str:
    from urllib.parse import quote
    return "/files?p=" + quote(str(p), safe="")


def music_options(settings, paths, *, validate=True):
    if not settings.get('studio_music_on') or not settings.get('studio_music'):
        return {}
    source = Path(str(settings['studio_music'])).expanduser()
    if not source.is_absolute():
        source = paths['audio'] / source
    source = source.resolve()
    if validate:
        local_file(source)
    volume = float(settings.get('studio_music_volume', .3))
    require(math.isfinite(volume) and 0 <= volume <= 1, 'Âm lượng nhạc Studio phải từ 0 đến 1')
    return {'music': str(source), 'music_volume': volume, 'keep_audio': settings.get('studio_music_keep_audio', True)}


class MediaService:
    def __init__(self, paths: dict[str, Path]):
        self.paths = paths
        self.ffmpeg = shutil.which("ffmpeg")
        self.ffprobe = shutil.which("ffprobe")
        self._processes: set[asyncio.subprocess.Process] = set()
        self._speech_worker: Any = None

    async def close(self) -> None:
        if self._speech_worker is not None:
            await self._speech_worker.close()
        for process in tuple(self._processes):
            await self._stop(process)

    async def _stop(self, process: asyncio.subprocess.Process) -> None:
        if process.returncode is not None:
            return
        with contextlib.suppress(ProcessLookupError):
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGTERM)
            else:
                process.terminate()
        try:
            await asyncio.wait_for(process.wait(), 3)
        except TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            await process.wait()

    async def command(self, arguments: list[str], *, cancel: asyncio.Event | None = None,
                      timeout: float = 3600, output_limit: int = 8 * 1024 * 1024) -> bytes:
        check_cancel(cancel)
        process = await asyncio.create_subprocess_exec(
            *arguments, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT, start_new_session=os.name == "posix")
        self._processes.add(process)
        collected = bytearray()
        too_large = False

        async def collect() -> None:
            nonlocal too_large
            assert process.stdout is not None
            while chunk := await process.stdout.read(65536):
                if len(collected) + len(chunk) > output_limit:
                    too_large = True
                    await self._stop(process)
                    return
                collected.extend(chunk)

        reader = asyncio.create_task(collect())
        waiter = asyncio.create_task(process.wait())
        stopper = asyncio.create_task(cancel.wait()) if cancel is not None else None
        try:
            waits = {waiter, *([stopper] if stopper else [])}
            done, _ = await asyncio.wait(waits, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
            if not done:
                await self._stop(process)
                raise AppError("Xử lý media vượt thời gian chờ", "media_timeout", 504)
            if stopper is not None and stopper in done:
                await self._stop(process)
                check_cancel(cancel)
            await reader
            if too_large:
                raise AppError("Công cụ media xuất quá nhiều dữ liệu chẩn đoán", "media_output_limit", 502,
                               {"max_output_bytes": output_limit})
            if process.returncode != 0:
                raise AppError("Xử lý media thất bại: " + collected.decode("utf-8", "replace")[-3000:],
                               "media_failed", 422)
            check_cancel(cancel)
            return bytes(collected)
        except BaseException:
            await asyncio.shield(self._stop(process))
            raise
        finally:
            if stopper is not None:
                stopper.cancel()
            waiter.cancel()
            if not reader.done():
                reader.cancel()
            await asyncio.gather(reader, waiter, *([stopper] if stopper else []), return_exceptions=True)
            self._processes.discard(process)

    def _tool(self, probe: bool = False) -> str:
        tool = self.ffprobe if probe else self.ffmpeg
        require(tool, "Cần cài FFmpeg và ffprobe rồi mở lại app", "dependency_missing", 503)
        return str(tool)

    async def probe(self, path: str | Path) -> dict[str, Any]:
        p = local_file(path)
        raw = await self.command([self._tool(True), "-v", "error", "-show_format", "-show_streams", "-of", "json", str(p)], timeout=30)
        try:
            value = json.loads(raw)
            streams = value.get("streams", [])
            video = next((x for x in streams if x.get("codec_type") == "video"), {})
            audio = next((x for x in streams if x.get("codec_type") == "audio"), {})
            duration = float(value.get("format", {}).get("duration") or video.get("duration") or audio.get("duration") or 0)
            rate = str(video.get("avg_frame_rate") or video.get("r_frame_rate") or "0/1")
            a, b = rate.split("/") if "/" in rate else (rate, "1")
            fps = float(a) / float(b) if float(b) else 0
        except (ValueError, TypeError, KeyError, ZeroDivisionError) as exc:
            raise AppError(f"Không đọc được thông tin media: {p.name}", "invalid_media") from exc
        require(bool(streams), f"File không có stream media: {p.name}", "invalid_media")
        return {"path": str(p), "name": p.name, "size": p.stat().st_size, "duration": duration,
                "w": int(video.get("width") or 0), "h": int(video.get("height") or 0), "fps": fps,
                "audio": bool(audio), "video": bool(video), "video_codec": video.get("codec_name"),
                "audio_codec": audio.get("codec_name"), "sample_rate": audio.get("sample_rate"),
                "channels": audio.get("channels"), "streams": streams, "format": value.get("format", {})}

    @staticmethod
    def _dimensions(options: dict, fallback: dict | None = None) -> tuple[int, int, int]:
        fallback = fallback or {}
        ratio = str(options.get("ratio") or "16:9")
        shapes = {"16:9": (1280, 720), "9:16": (720, 1280), "1:1": (960, 960), "4:3": (1024, 768), "3:4": (768, 1024)}
        w0, h0 = shapes.get(ratio, shapes["16:9"])
        w = int(options.get("w") or options.get("width") or fallback.get("w") or w0)
        h = int(options.get("h") or options.get("height") or fallback.get("h") or h0)
        fps = int(options.get("fps") or 30)
        require(16 <= w <= 8192 and 16 <= h <= 8192 and 1 <= fps <= 120,
                "Kích thước/fps không hợp lệ (16–8192 px, 1–120 fps)")
        return w // 2 * 2, h // 2 * 2, fps

    @staticmethod
    def _reserve(output: Path) -> Path:
        output = output.expanduser().resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        for index in range(10000):
            candidate = output if not index else output.with_name(f"{output.stem} ({index + 1}){output.suffix}")
            try:
                with candidate.open("xb"):
                    pass
                return candidate
            except FileExistsError:
                continue
        raise AppError("Không thể đặt tên output không trùng", "output_conflict", 409)

    @staticmethod
    def _concat_line(path: Path) -> str:
        return "file '" + str(path).replace("'", "'\\''") + "'\n"

    @staticmethod
    def _motion_filter(options: dict, index: int, duration: float, w: int, h: int, fps: int) -> str:
        mode = str(options.get("motion") or "static")
        presets = {"kenburns": ["in", "right", "out", "left", "in_up"], "zoom": ["in", "out"],
                   "pan_h": ["right", "left"], "pan_v": ["up", "down"],
                   "random": ["in", "up", "left", "out", "right", "down"]}
        if mode in presets:
            mode = presets[mode][index % len(presets[mode])]
        require(mode in {"static", "in", "out", "in_up", "right", "left", "up", "down"}, "Kiểu chuyển động ảnh không hợp lệ")
        base = f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"
        if mode == "static" and str(options.get("shake") or "off") == "off":
            return base
        strength = {"light": .08, "medium": .15, "strong": .25}.get(str(options.get("motion_strength") or "medium"), .15)
        frames = max(1, round(duration * fps) - 1)
        t = f"min(on/{frames},1)"
        z = f"1+{strength}*{t}" if mode in {"in", "in_up"} else f"1+{strength}*(1-{t})" if mode == "out" else str(1 + strength)
        x, y = "iw/2-iw/zoom/2", "ih/2-ih/zoom/2"
        if mode in {"right", "left"}:
            x = f"(iw-iw/zoom)*({t})" if mode == "right" else f"(iw-iw/zoom)*(1-{t})"
        if mode in {"up", "down", "in_up"}:
            y = f"(ih-ih/zoom)*(1-{t})" if mode in {"up", "in_up"} else f"(ih-ih/zoom)*{t}"
        shake = {"off": 0, "light": 1, "medium": 2, "strong": 4}.get(str(options.get("shake") or "off"), 0)
        if shake:
            x += f"+{shake}*sin(on*0.71)"
            y += f"+{shake}*sin(on*0.53)"
        return base + f",zoompan=z='{z}':x='{x}':y='{y}':d=1:s={w}x{h}:fps={fps}"

    async def _postprocess(self, source: Path, output: Path, options: dict,
                           cancel: asyncio.Event | None) -> Path:
        voice = options.get("voice") or options.get("voice_path")
        music = options.get("music") or options.get("music_path")
        subs = options.get("srt") or options.get("subtitle_path") or options.get("subtitles_file")
        if not any((voice, music, subs)):
            return source
        args = [self._tool(), "-hide_banner", "-loglevel", "error", "-y", "-i", str(source)]
        info = await self.probe(source)
        audio_inputs = []
        index = 1
        for value, volume in [(voice, options.get("voice_volume", 1)), (music, options.get("music_volume", .3))]:
            if not value:
                continue
            p = local_file(value)
            if value == music:
                args += ['-stream_loop', '-1']
            args += ["-i", str(p)]
            audio_inputs.append((index, float(volume)))
            index += 1
        filters = []
        if audio_inputs:
            labels = []
            if info["audio"] and options.get("keep_audio", options.get("clip_audio", True)):
                filters.append(f"[0:a]volume={float(options.get('clip_volume', 1))}[base]")
                labels.append("[base]")
            for n, volume in audio_inputs:
                filters.append(f"[{n}:a]volume={volume}[a{n}]")
                labels.append(f"[a{n}]")
            filters.append("".join(labels) + f"amix=inputs={len(labels)}:normalize=0:duration=longest,apad=whole_dur={info['duration']},atrim=end={info['duration']},asetpts=N/SR/TB[mix]")
            args += ["-filter_complex", ";".join(filters), "-map", "0:v:0", "-map", "[mix]", "-c:a", "aac", "-b:a", "192k"]
        else:
            args += ["-map", "0:v:0", "-map", "0:a?"]
        if subs:
            sp = str(local_file(subs)).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
            args += ["-vf", f"subtitles=filename='{sp}'", "-c:v", "libx264", "-preset", "fast", "-crf", "20"]
        else:
            args += ["-c:v", "copy"]
        args += ["-t", str(info["duration"]), "-movflags", "+faststart", str(output)]
        await self.command(args, cancel=cancel)
        return output

    async def mix_audio(self, source, output, *, options, cancel=None):
        source = local_file(source)
        target = self._reserve(Path(output))
        completed = False
        try:
            with tempfile.TemporaryDirectory(prefix='.music-', dir=target.parent) as temporary:
                staged = Path(temporary) / 'mixed.mp4'
                await self._postprocess(source, staged, options, cancel)
                info = await self.probe(staged)
                require(info['video'] and info['audio'], 'Chưa trộn được nhạc vào video', 'invalid_output', 502)
                check_cancel(cancel)
                staged.replace(target)
                completed = True
                return {**info, 'path': str(target), 'source_path': str(source), 'soundtrack': dict(options)}
        finally:
            if not completed:
                target.unlink(missing_ok=True)

    async def merge(self, clips: list[str], output: Path, *, cancel: asyncio.Event | None = None,
                    options: dict | None = None) -> dict:
        options = options or {}
        require(isinstance(clips, list) and bool(clips), "Chưa chọn clip để ghép")
        sources = [local_file(c) for c in clips]
        infos = [await self.probe(p) for p in sources]
        require(all(i["video"] and i["duration"] > 0 for i in infos), "Clip phải có video và thời lượng hợp lệ", "invalid_media")
        fit = options.get("clip_durations")
        if fit is not None:
            require(isinstance(fit, list) and len(fit) == len(clips) and all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in fit),
                    "Thời lượng đích phải khớp danh sách clip và lớn hơn 0")
        expected = sum(fit) if fit is not None else sum(i["duration"] for i in infos)
        w, h, fps = self._dimensions(options, infos[0])
        signature = lambda i: (i["w"], i["h"], round(i["fps"], 3), i["audio"], i["video_codec"], i["audio_codec"], i["sample_rate"], i["channels"])
        can_copy = fit is None and not options.get("normalize") and not any(options.get(k) for k in ("ratio", "w", "h", "width", "height", "fps")) and all(signature(i) == signature(infos[0]) for i in infos)
        target = self._reserve(Path(output))
        started = time.monotonic()
        reasons = []
        try:
            with tempfile.TemporaryDirectory(prefix=".merge-", dir=target.parent) as td:
                work = Path(td)
                merged = work / "merged.mp4"
                mode = "copy" if can_copy else "reencode"
                if can_copy:
                    listing = work / "concat.txt"
                    listing.write_text("".join(self._concat_line(p) for p in sources), encoding="utf-8")
                    try:
                        await self.command([self._tool(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", "-movflags", "+faststart", str(merged)], cancel=cancel)
                        probe = await self.probe(merged)
                        require(abs(probe["duration"] - expected) <= max(1, expected * .04), "Thời lượng copy không khớp", "copy_duration_mismatch")
                    except AppError as exc:
                        if exc.code == "cancelled":
                            raise
                        reasons.append(str(exc))
                        mode = "reencode"
                if mode == "reencode":
                    normalized = []
                    for n, (source, info) in enumerate(zip(sources, infos)):
                        check_cancel(cancel)
                        path = work / f"clip-{n:05d}.mp4"
                        args = [self._tool(), "-hide_banner", "-loglevel", "error", "-y", "-i", str(source)]
                        if not info["audio"]:
                            args += ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
                        desired = float(fit[n]) if fit is not None else info["duration"]
                        vf = f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p"
                        # Cue subtraction can differ from a probed decimal by a
                        # floating-point ulp. FFmpeg's duration syntax does not
                        # accept scientific notation, so normalize at this boundary.
                        padding = round(max(0., desired - info["duration"]), 6)
                        if padding > 0:
                            vf += f",tpad=stop_mode=clone:stop_duration={padding:.6f}"
                        args += ["-map", "0:v:0", "-map", "0:a:0" if info["audio"] else "1:a:0", "-vf", vf,
                                 "-r", str(fps), "-c:v", "libx264", "-preset", "fast", "-crf", str(options.get("crf", 20)),
                                 "-af", "apad", "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k", "-t", str(desired),
                                 "-video_track_timescale", "90000", str(path)]
                        await self.command(args, cancel=cancel)
                        normalized.append(path)
                    listing = work / "normalized.txt"
                    listing.write_text("".join(self._concat_line(p) for p in normalized), encoding="utf-8")
                    await self.command([self._tool(), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", "-movflags", "+faststart", str(merged)], cancel=cancel)
                final = await self._postprocess(merged, work / "final.mp4", options, cancel)
                result = await self.probe(final)
                require(result["video"] and abs(result["duration"] - expected) <= max(1, expected * .05), "Output ghép không đủ thời lượng", "invalid_output")
                check_cancel(cancel)
                os.replace(final, target)
                result.update(path=str(target), name=target.name, url=file_url(target), mode=mode,
                              clips=len(clips), reasons=reasons, seconds=round(time.monotonic() - started, 3))
                return result
        except BaseException:
            target.unlink(missing_ok=True)
            raise

    async def slideshow(self, images: list[str], durations: list[float], output: Path, *,
                        options: dict | None = None, cancel: asyncio.Event | None = None) -> dict:
        options = options or {}
        require(bool(images) and len(images) == len(durations), "Số ảnh và thời lượng không khớp")
        require(all(isinstance(d, (int, float)) and math.isfinite(d) and .04 <= d <= 86400 for d in durations), "Thời lượng cảnh không hợp lệ")
        w, h, fps = self._dimensions(options)
        output = Path(output).resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".slides-", dir=output.parent) as td:
            work = Path(td)
            clips = []
            for n, (value, duration) in enumerate(zip(images, durations)):
                image = local_file(value)
                clip = work / f"slide-{n:05d}.mp4"
                filters = self._motion_filter(options, n, duration, w, h, fps)
                await self.command([self._tool(), "-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-i", str(image),
                                    "-t", str(duration), "-vf", filters, "-r", str(fps), "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-an", str(clip)], cancel=cancel)
                clips.append(str(clip))
            merge_options = {k: v for k, v in options.items() if k not in {"ratio", "w", "h", "width", "height", "fps"}}
            return await self.merge(clips, output, options=merge_options, cancel=cancel)

    async def audio_track(self, items: list[dict], output: Path, *, duration: float,
                          cancel: asyncio.Event | None = None) -> dict:
        require(0 < duration <= 86400 and bool(items), "Timeline âm thanh không hợp lệ")
        require(len(items) <= 64, "Một lượt mix nhận tối đa 64 đoạn; hãy chia timeline thành các nhóm", "media_capacity")
        target = self._reserve(output)
        try:
            with tempfile.TemporaryDirectory(prefix=".audio-", dir=target.parent) as td:
                args = [self._tool(), "-hide_banner", "-loglevel", "error", "-y"]
                filters = []
                for n, item in enumerate(items):
                    args += ["-i", str(local_file(item["file"]))]
                    tempo = float(item.get("tempo") or 1)
                    require(.125 <= tempo <= 8, "Tempo phải từ 0.125 đến 8")
                    steps = []
                    while tempo > 2:
                        steps.append("atempo=2"); tempo /= 2
                    while tempo < .5:
                        steps.append("atempo=.5"); tempo /= .5
                    if abs(tempo - 1) > .000001:
                        steps.append(f"atempo={tempo}")
                    delay = max(0, round(float(item.get("at") or 0) * 1000))
                    steps += [f"volume={float(item.get('volume', 1))}", f"adelay={delay}:all=1", "asetpts=N/SR/TB"]
                    filters.append(f"[{n}:a]" + ",".join(steps) + f"[a{n}]")
                mix = f"amix=inputs={len(items)}:normalize=0," if len(items) > 1 else ""
                filters.append("".join(f"[a{n}]" for n in range(len(items))) + mix + f"apad=whole_dur={duration},atrim=end={duration},asetpts=N/SR/TB[out]")
                staged = Path(td) / "track.wav"
                # Bound the muxer explicitly: atrim alone does not force every
                # FFmpeg build to stop an upstream infinite apad source.
                args += ["-filter_complex", ";".join(filters), "-map", "[out]", "-t", str(duration), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(staged)]
                await self.command(args, cancel=cancel)
                result = await self.probe(staged)
                check_cancel(cancel)
                os.replace(staged, target)
                return {**result, "path": str(target), "url": file_url(target), "name": target.name}
        except BaseException:
            target.unlink(missing_ok=True)
            raise

    async def concat_audio_mp3(self, segments: list[str | Path], output: Path, *, pause_ms: int = 400, normalize: bool = True, cancel: asyncio.Event | None = None) -> dict[str, Any]:
        """Concatenate one or more audio segments into a single clean 44.1kHz 192kbps MP3 with optional silence gap."""
        require(bool(segments), "Không có đoạn âm thanh để ghép")
        files = [local_file(p) for p in segments]
        pause_sec = max(0.0, min(5.0, float(pause_ms or 0) / 1000.0))
        target = self._reserve(Path(output).with_suffix(".mp3"))
        try:
            with tempfile.TemporaryDirectory(prefix=".mp3cat-", dir=target.parent) as td:
                args = [self._tool(), "-hide_banner", "-loglevel", "error", "-y"]
                for f in files:
                    args += ["-i", str(f)]
                filters = []
                concat_inputs = []
                norm = ",dynaudnorm=f=150:g=15" if normalize else ""
                for idx in range(len(files)):
                    pad = f",apad=pad_dur={pause_sec:.3f}" if (pause_sec > 0 and idx < len(files) - 1) else ""
                    filters.append(f"[{idx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo{norm}{pad},asetpts=N/SR/TB[a{idx}]")
                    concat_inputs.append(f"[a{idx}]")
                if len(files) > 1:
                    filters.append("".join(concat_inputs) + f"concat=n={len(files)}:v=0:a=1[out]")
                else:
                    filters[-1] = f"[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo{norm},asetpts=N/SR/TB[out]"
                staged = Path(td) / "merged.mp3"
                args += [
                    "-filter_complex", ";".join(filters),
                    "-map", "[out]",
                    "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "2",
                    str(staged),
                ]
                await self.command(args, cancel=cancel)
                result = await self.probe(staged)
                require(result.get("audio") and result.get("duration", 0) > 0, "File MP3 đầu ra không hợp lệ", "invalid_audio", 502)
                check_cancel(cancel)
                os.replace(staged, target)
                return {**result, "path": str(target), "url": file_url(target), "name": target.name, "size": target.stat().st_size}
        except BaseException:
            target.unlink(missing_ok=True)
            raise
