"""Real End-to-End (E2E) verification of Gen-Mstudio Rust Native Extension (Rust-only mode).

Runs real FFmpeg / ffprobe / MediaService / finishing._segment / QualityService.separate_audio
and real app boot + doctor checks on Windows, and cleans up temporary media files afterwards.
"""
from __future__ import annotations

import asyncio
import json
import math
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave

import numpy as np
from PIL import Image

from gen_mstudio import _native, config, finishing
from gen_mstudio.media import MediaService
from gen_mstudio.quality import QualityService


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _run_cmd(cmd: list[str], *, timeout: int = 120) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )


def _ffprobe_summary(path: Path) -> dict:
    ffprobe = shutil.which("ffprobe") or "ffprobe"
    proc = _run_cmd([
        ffprobe, "-v", "error",
        "-show_format", "-show_streams",
        "-print_format", "json",
        str(path),
    ])
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed ({proc.returncode}): {proc.stderr}")
    data = json.loads(proc.stdout)
    streams = []
    for s in data.get("streams", []):
        streams.append({
            "codec_type": s.get("codec_type"),
            "codec_name": s.get("codec_name"),
            "width": s.get("width"),
            "height": s.get("height"),
            "sample_rate": s.get("sample_rate"),
            "channels": s.get("channels"),
            "duration": s.get("duration"),
        })
    return {
        "format_name": data.get("format", {}).get("format_name"),
        "duration": float(data.get("format", {}).get("duration", 0.0)),
        "size_bytes": int(data.get("format", {}).get("size", 0)),
        "streams": streams,
    }


def _inspect_frame_pixels(frame_path: Path) -> dict:
    with Image.open(frame_path) as img:
        rgb = np.asarray(img.convert("RGB"))
    h, w, _ = rgb.shape
    sub_region = rgb[int(h * 0.75):, :, :]
    yellow_mask = (sub_region[:, :, 0] > 180) & (sub_region[:, :, 1] > 160) & (sub_region[:, :, 2] < 100)
    yellow_count = int(yellow_mask.sum())
    bright_sub_mask = (sub_region[:, :, 0] > 180) & (sub_region[:, :, 1] > 180) & (sub_region[:, :, 2] > 180)
    bright_sub_count = int(bright_sub_mask.sum())

    label_region = rgb[:int(h * 0.25), :int(w * 0.60), :]
    white_label_mask = (label_region[:, :, 0] > 180) & (label_region[:, :, 1] > 180) & (label_region[:, :, 2] > 180)
    white_label_count = int(white_label_mask.sum())

    sub_std = float(sub_region.std())
    label_std = float(label_region.std())

    return {
        "frame_size": [w, h],
        "subtitle_yellow_pixels": yellow_count,
        "subtitle_bright_pixels": bright_sub_count,
        "subtitle_region_std": round(sub_std, 2),
        "label_white_pixels": white_label_count,
        "label_region_std": round(label_std, 2),
        "visible": yellow_count > 200 and white_label_count > 100 and sub_std > 5.0,
    }


async def check_1_video_export_subtitles(work: Path) -> dict:
    """E2E Check 1: Real 10s 1280x720 MP4 + Vietnamese subtitles via finishing._segment (Rust)."""
    ffmpeg = shutil.which("ffmpeg") or "ffmpeg"
    src_mp4 = work / "src_10s.mp4"

    gen_cmd = [
        ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "color=c=0x0f172a:s=1280x720:r=30:d=10",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=10",
        "-ac", "2",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-ar", "48000", "-shortest",
        str(src_mp4),
    ]
    proc = _run_cmd(gen_cmd)
    if proc.returncode != 0:
        raise RuntimeError(f"Failed to generate test MP4: {proc.stderr}")

    cues = [
        {
            "start": 0.5,
            "end": 4.5,
            "text": (
                "Xin chào Việt Nam! Hôm nay trời nắng đẹp, chúng tôi kiểm thử "
                "phụ đề tiếng Việt có dấu đầy đủ với dòng chữ dài tự động xuống hàng mượt mà."
            ),
        },
        {
            "start": 5.0,
            "end": 9.5,
            "text": (
                "Kiểm tra dấu tiếng Việt: ă â đ ê ô ơ ư — ệ ộ ữ ử ỷ ỹ — "
                "hiển thị rõ nét, căn giữa chuẩn xác trên video HD."
            ),
        },
    ]
    label = "Cảnh 1 · Quán cà phê Sài Gòn — Buổi sáng"
    settings = {"subtitles": True, "no_text": False, "subtitle_style": "outline", "render_threads": 2}

    paths = config.paths(work / "data1")
    media = MediaService(paths)

    try:
        assert _native.native() is not None, "Expected gen_mstudio_native to be active"
        out_mp4 = work / "export_rust_native.mp4"
        t0 = time.perf_counter()
        actual, exported = await finishing._segment(
            media,
            src_mp4,
            out_mp4,
            start=0.0,
            end=10.0,
            speed=1.0,
            size=(1280, 720),
            fps=30,
            settings=settings,
            label=label,
            cues=cues,
        )
        elapsed = time.perf_counter() - t0

        probe = await media.probe(out_mp4)
        ffp = _ffprobe_summary(out_mp4)

        frame_png = work / "frame_rust_native_t2.png"
        ext_proc = _run_cmd([
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-ss", "2.0", "-i", str(out_mp4),
            "-frames:v", "1", str(frame_png),
        ])
        if ext_proc.returncode != 0:
            raise RuntimeError(f"Frame extraction failed: {ext_proc.stderr}")

        pixels = _inspect_frame_pixels(frame_png)
        duration_ok = abs(float(probe["duration"]) - 10.0) <= 0.25
        streams_ok = bool(probe.get("video")) and bool(probe.get("audio"))
        passed = duration_ok and streams_ok and pixels["visible"] and len(exported) == 2

        run_result = {
            "passed": passed,
            "elapsed_sec": round(elapsed, 3),
            "media_probe": {
                "duration": round(float(probe["duration"]), 3),
                "width": probe.get("width"),
                "height": probe.get("height"),
                "video": probe.get("video"),
                "audio": probe.get("audio"),
            },
            "ffprobe": ffp,
            "frame_t2_check": pixels,
            "exported_cues": len(exported),
        }
    finally:
        await media.close()

    return {
        "check": "video_export_vietnamese_subtitles",
        "passed": run_result["passed"],
        "run": run_result,
    }


def _generate_30s_test_audio(wav_path: Path, sample_rate: int = 48000, duration_sec: float = 30.0) -> list[dict]:
    """Generate a real 30s stereo 48kHz PCM16 WAV: 440Hz/880Hz bed + speech-like harmonic bursts."""
    n = int(sample_rate * duration_sec)
    t = np.arange(n, dtype=np.float64) / sample_rate

    bg_l = 0.10 * np.sin(2 * math.pi * 440.0 * t) + 0.06 * np.sin(2 * math.pi * 880.0 * t)
    bg_r = 0.08 * np.sin(2 * math.pi * 440.0 * t) + 0.08 * np.sin(2 * math.pi * 880.0 * t)

    spans = [
        {"start": 4.0, "end": 8.0},
        {"start": 13.0, "end": 17.0},
        {"start": 22.0, "end": 26.0},
    ]
    speech = np.zeros(n, dtype=np.float64)
    for sp in spans:
        i0 = int(sp["start"] * sample_rate)
        i1 = int(sp["end"] * sample_rate)
        ts = t[i0:i1] - sp["start"]
        env = 0.5 * (1.0 - np.cos(2 * math.pi * np.minimum(ts, 0.05) / 0.1))
        syllable = 0.6 + 0.4 * np.sin(2 * math.pi * 4.0 * ts)
        burst = (
            0.22 * np.sin(2 * math.pi * 185.0 * ts)
            + 0.16 * np.sin(2 * math.pi * 370.0 * ts)
            + 0.12 * np.sin(2 * math.pi * 740.0 * ts)
            + 0.09 * np.sin(2 * math.pi * 1295.0 * ts)
        ) * syllable * env
        speech[i0:i1] = burst

    left = np.clip(bg_l + speech, -0.98, 0.98)
    right = np.clip(bg_r + speech, -0.98, 0.98)
    stereo = np.stack([left, right], axis=1)
    pcm = (stereo * 32767.0).astype("<i2")

    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())

    return spans


def _inspect_wav(path: Path) -> dict:
    with wave.open(str(path), "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)
    arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    rms = float(np.sqrt(np.mean(arr ** 2))) if arr.size else 0.0
    return {
        "exists": path.is_file(),
        "size_bytes": path.stat().st_size,
        "channels": ch,
        "sampwidth_bytes": sw,
        "sample_rate": sr,
        "duration": round(nframes / sr, 3),
        "rms": round(rms, 5),
    }


async def check_2_audio_separation(work: Path) -> dict:
    """E2E Check 2: Real 30s stereo WAV -> QualityService.separate_audio (Rust)."""
    src_wav = work / "mix_30s.wav"
    spans = _generate_30s_test_audio(src_wav, sample_rate=48000, duration_sec=30.0)

    paths = config.paths(work / "data2")
    media = MediaService(paths)
    quality = QualityService(paths, media)

    try:
        assert _native.native() is not None, "Expected gen_mstudio_native to be active"
        out_dir = work / "sep_rust_native"
        t0 = time.perf_counter()
        res = await quality.separate_audio(src_wav, out_dir, spans)
        elapsed = time.perf_counter() - t0

        voice_path = Path(res["voice_path"])
        bg_path = Path(res["background_path"])
        voice_wav = _inspect_wav(voice_path)
        bg_wav = _inspect_wav(bg_path)
        voice_ffp = _ffprobe_summary(voice_path)
        bg_ffp = _ffprobe_summary(bg_path)

        voice_ok = (
            voice_wav["exists"]
            and voice_wav["sampwidth_bytes"] == 2
            and voice_wav["sample_rate"] == 16000
            and voice_wav["channels"] == 1
            and abs(voice_wav["duration"] - 30.0) <= 0.1
            and voice_wav["rms"] > 0.01
        )
        bg_ok = (
            bg_wav["exists"]
            and bg_wav["sampwidth_bytes"] == 2
            and bg_wav["sample_rate"] == 48000
            and bg_wav["channels"] == 2
            and abs(bg_wav["duration"] - 30.0) <= 0.1
            and bg_wav["rms"] > 0.01
        )
        passed = res.get("status") == "estimated" and voice_ok and bg_ok

        run_result = {
            "passed": passed,
            "elapsed_sec": round(elapsed, 3),
            "status": res.get("status"),
            "method": res.get("method"),
            "voice_wav": voice_wav,
            "background_wav": bg_wav,
            "voice_ffprobe": voice_ffp,
            "background_ffprobe": bg_ffp,
        }
    finally:
        await media.close()

    return {
        "check": "audio_separation_30s",
        "passed": run_result["passed"],
        "run": run_result,
    }


def check_3_app_boot_and_doctor(work: Path) -> dict:
    """E2E Check 3: Real `gen_mstudio --doctor` + real uvicorn server boot & /api/ping + /api/state."""
    python_exe = sys.executable
    env = os.environ.copy()

    t0 = time.perf_counter()
    doc_proc = subprocess.run(
        [python_exe, "-m", "gen_mstudio", "--doctor"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        timeout=30,
        check=False,
    )
    doctor_elapsed = time.perf_counter() - t0
    if doc_proc.returncode != 0:
        raise RuntimeError(f"--doctor failed ({doc_proc.returncode}): {doc_proc.stderr}")
    doctor_json = json.loads(doc_proc.stdout)

    native_probe = subprocess.run(
        [
            python_exe, "-c",
            "import json; from gen_mstudio import _native, server; m = _native.native(); "
            "print(json.dumps({'active': m is not None, 'module': getattr(m, '__name__', None), "
            "'version': m.version()}))",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=env,
        timeout=20,
        check=True,
    )
    native_info = json.loads(native_probe.stdout.strip())

    port = _free_port()
    data_dir = work / "server_data"
    data_dir.mkdir(parents=True, exist_ok=True)

    t_boot = time.perf_counter()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    srv = subprocess.Popen(
        [python_exe, "-m", "gen_mstudio", "--no-ui", "--port", str(port), "--data-dir", str(data_dir)],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    ping_data = None
    state_status = None
    state_ok = False
    boot_elapsed = None
    try:
        deadline = time.monotonic() + 25.0
        while time.monotonic() < deadline:
            if srv.poll() is not None:
                out, err = srv.communicate(timeout=5)
                raise RuntimeError(f"Server exited early ({srv.returncode}): stdout={out} stderr={err}")
            try:
                with opener.open(f"http://127.0.0.1:{port}/api/ping", timeout=1.5) as resp:
                    if resp.status == 200:
                        ping_data = json.loads(resp.read().decode("utf-8"))
                        boot_elapsed = time.perf_counter() - t_boot
                        break
            except OSError:
                time.sleep(0.15)
        if ping_data is None:
            srv.terminate()
            out, err = srv.communicate(timeout=5)
            raise TimeoutError(f"Server did not respond on /api/ping within 25s; stdout={out!r} stderr={err!r}")

        token_file = data_dir / "ui-session.key"
        headers = {}
        if token_file.is_file():
            headers["Cookie"] = f"muse_session={token_file.read_text(encoding='utf-8').strip()}"
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/state", headers=headers)
        try:
            with opener.open(req, timeout=5) as resp:
                state_status = resp.status
                body = json.loads(resp.read().decode("utf-8"))
                state_ok = bool(body.get("ok"))
        except urllib.error.HTTPError as exc:
            state_status = exc.code
            state_ok = False
    finally:
        if srv.poll() is None:
            srv.terminate()
            try:
                srv.wait(timeout=8)
            except subprocess.TimeoutExpired:
                srv.kill()
                srv.wait(timeout=5)

    doctor_ok = (
        doc_proc.returncode == 0
        and bool(doctor_json.get("tools", {}).get("ffmpeg"))
        and bool(doctor_json.get("tools", {}).get("ffprobe"))
        and bool(doctor_json.get("assets_ready"))
    )
    server_ok = bool(ping_data and ping_data.get("ok")) and (state_status == 200 and state_ok)
    passed = doctor_ok and bool(native_info.get("active")) and server_ok

    return {
        "check": "app_boot_and_doctor",
        "passed": passed,
        "doctor_elapsed_sec": round(doctor_elapsed, 3),
        "doctor_summary": {
            "app_version": doctor_json.get("app_version"),
            "python": doctor_json.get("python"),
            "platform": doctor_json.get("platform"),
            "ffmpeg": doctor_json.get("tools", {}).get("ffmpeg"),
            "ffprobe": doctor_json.get("tools", {}).get("ffprobe"),
            "assets_ready": doctor_json.get("assets_ready"),
            "speech_model_available": doctor_json.get("speech_model", {}).get("available"),
        },
        "native_in_app": native_info,
        "server_boot": {
            "port": port,
            "boot_elapsed_sec": round(boot_elapsed or 0.0, 3),
            "ping_ok": bool(ping_data and ping_data.get("ok")),
            "ping_data": ping_data,
            "state_http_status": state_status,
            "state_ok": state_ok,
            "clean_shutdown_rc": srv.returncode,
        },
    }


async def main() -> int:
    work = Path(tempfile.mkdtemp(prefix="gen_mstudio_e2e_"))
    try:
        r1 = await check_1_video_export_subtitles(work)
        r2 = await check_2_audio_separation(work)
        r3 = check_3_app_boot_and_doctor(work)
        report = {
            "all_passed": r1["passed"] and r2["passed"] and r3["passed"],
            "checks": [r1, r2, r3],
        }
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["all_passed"] else 1
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
