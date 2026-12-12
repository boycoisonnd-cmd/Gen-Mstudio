"""Real live-server HTTP end-to-end test covering all 3 rewritten subsystems:

1. Phase 1 (Rust Subtitle Rasterizer `_raster_track` via `finishing.finish`)
   + Phase 2 `voicematch.process_clips` (`voiced_frames_f32` / `ltas_db_f32` / `speech_signal_stats_f32`)
   via `POST /api/film/{sid}/run` {"action": "render"}
2. Phase 2 (Rust Audio DSP `QualityService.separate_audio` via `separate_voice_channel_f32`)
   via `POST /api/dub/{sid}/run` {"action": "render"}
3. Phase 3 (Persistent ASR Worker `PersistentSpeechWorker`)
   via TWO consecutive `POST /api/film/{sid}/run` {"action": "check"} requests
   to the same running server, plus clean shutdown / zero-orphan verification.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import wave

import httpx
import numpy as np
from PIL import Image

from gen_mstudio._native import native as load_native
from gen_mstudio.config import defaults, paths
from gen_mstudio.speechcheck import MODEL_FOLDER, MODEL_NAME, model_ready
from gen_mstudio.storage import Repository


ROOT = Path(__file__).resolve().parents[1]
FIXTURE_WAV = ROOT / "tests" / "fixtures" / "quality" / "fangjun-test-sr-1.wav"


def find_ffmpeg() -> tuple[str, str]:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise RuntimeError("ffmpeg and ffprobe must be on PATH")
    return ffmpeg, ffprobe


def find_speech_model_dir() -> Path:
    candidates = [
        MODEL_FOLDER,
        Path.home() / ".gen-mstudio" / "models" / "speech" / MODEL_NAME,
    ]
    for candidate in candidates:
        try:
            if model_ready(candidate):
                return candidate
        except Exception:
            continue
    raise RuntimeError(
        f"Sherpa-ONNX Vietnamese model not found in any of: {[str(c) for c in candidates]}"
    )


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def ffprobe_json(ffprobe: str, media_path: Path) -> dict:
    out = subprocess.check_output(
        [ffprobe, "-v", "error", "-show_format", "-show_streams", "-of", "json", str(media_path)],
        timeout=15,
    )
    return json.loads(out)


def write_wav_int16(path: Path, samples: np.ndarray, sample_rate: int) -> None:
    """Write mono (N,) or stereo (N, 2) float32 [-1, 1] array to 16-bit PCM WAV."""
    arr = np.asarray(samples, dtype=np.float32)
    channels = 1 if arr.ndim == 1 else arr.shape[1]
    pcm = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm.tobytes())


def generate_film_clip(ffmpeg: str, out_mp4: Path, speech_wav: Path, duration: float = 4.0) -> None:
    """Generate a 1280x720 dark-slate MP4 with real speech audio."""
    subprocess.run(
        [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"color=c=0x101820:s=1280x720:r=24:d={duration}",
            "-i", str(speech_wav),
            "-t", str(duration),
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-ar", "48000", "-ac", "1",
            "-movflags", "+faststart",
            str(out_mp4),
        ],
        check=True,
        timeout=30,
    )


def generate_dub_media(ffmpeg: str, work_dir: Path) -> tuple[Path, list[dict]]:
    """Generate a 24s stereo MP4 with stereo ambient bed + centered speech bursts, plus 3 EN TTS WAVs."""
    sr = 48000
    duration = 24.0
    n = int(sr * duration)
    t = np.arange(n, dtype=np.float32) / sr

    # Continuous stereo ambient bed (different frequencies/phases in L and R)
    bed_l = (
        0.10 * np.sin(2.0 * np.pi * 220.0 * t)
        + 0.06 * np.sin(2.0 * np.pi * 330.0 * t + 0.4)
        + 0.04 * np.sin(2.0 * np.pi * 554.37 * t + 1.1)
    )
    bed_r = (
        0.10 * np.sin(2.0 * np.pi * 220.0 * t + 0.7)
        + 0.06 * np.sin(2.0 * np.pi * 440.0 * t + 0.2)
        + 0.04 * np.sin(2.0 * np.pi * 659.25 * t + 1.7)
    )

    # Read fixture speech (16kHz mono) and resample simply to 48kHz for realistic voice bursts
    with wave.open(str(FIXTURE_WAV), "rb") as w:
        src_sr = w.getframerate()
        raw = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    # Linear resample to 48kHz
    src_len = len(raw)
    dst_len = int(round(src_len * sr / src_sr))
    speech_48k = np.interp(
        np.linspace(0, src_len - 1, dst_len, dtype=np.float32),
        np.arange(src_len, dtype=np.float32),
        raw,
    ).astype(np.float32)

    spans = [(3.0, 7.0), (11.0, 15.0), (18.0, 21.0)]
    voice = np.zeros(n, dtype=np.float32)
    for start_s, end_s in spans:
        i0, i1 = int(start_s * sr), int(end_s * sr)
        seg_len = i1 - i0
        seg = np.resize(speech_48k, seg_len)
        # Apply gentle 20ms fade in/out
        fade = min(int(0.02 * sr), seg_len // 4)
        env = np.ones(seg_len, dtype=np.float32)
        env[:fade] = np.linspace(0.0, 1.0, fade, dtype=np.float32)
        env[-fade:] = np.linspace(1.0, 0.0, fade, dtype=np.float32)
        voice[i0:i1] += 0.55 * seg * env

    stereo = np.stack([bed_l + voice, bed_r + voice], axis=1)
    stereo_wav = work_dir / "dub-source-24s.wav"
    write_wav_int16(stereo_wav, stereo, sr)

    dub_mp4 = work_dir / "dub-source-24s.mp4"
    subprocess.run(
        [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"color=c=0x14202e:s=640x360:r=24:d={duration}",
            "-i", str(stereo_wav),
            "-t", str(duration),
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart",
            str(dub_mp4),
        ],
        check=True,
        timeout=30,
    )

    # Create 3 short EN TTS placeholder WAVs for the dub render mux
    lines = []
    texts = [
        ("Xin chào các bạn trong thử nghiệm tách nền.", "Hello everyone in this separation test."),
        ("Âm thanh nền stereo sẽ được giữ lại rõ ràng.", "The stereo background audio will be preserved."),
        ("Hệ thống xử lý âm thanh Rust hoạt động ổn định.", "The Rust audio DSP pipeline works reliably."),
    ]
    for idx, ((start_s, end_s), (vi_text, en_text)) in enumerate(zip(spans, texts), 1):
        tts_wav = work_dir / f"tts-en-{idx}.wav"
        dur_tts = min(2.5, end_s - start_s - 0.2)
        tt = np.arange(int(sr * dur_tts), dtype=np.float32) / sr
        tone = 0.25 * np.sin(2.0 * np.pi * (300.0 + 40.0 * idx) * tt) * np.sin(np.pi * tt / dur_tts)
        write_wav_int16(tts_wav, tone, sr)
        lines.append({
            "id": idx,
            "start": start_s,
            "end": end_s,
            "speaker": "speaker1",
            "text": vi_text,
            "tr": {"en": en_text},
            "audio": {"en": str(tts_wav)},
        })
    return dub_mp4, lines


def generate_asr_clip(ffmpeg: str, out_mp4: Path, speech_wav: Path) -> float:
    """Mux fixture speech WAV into an MP4 clip for ASR speech check."""
    with wave.open(str(speech_wav), "rb") as w:
        dur = w.getnframes() / w.getframerate()
    subprocess.run(
        [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"color=c=0x181818:s=640x360:r=12:d={dur:.3f}",
            "-i", str(speech_wav),
            "-shortest",
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-ar", "16000", "-ac", "1",
            "-movflags", "+faststart",
            str(out_mp4),
        ],
        check=True,
        timeout=30,
    )
    return dur


def verify_subtitle_pixels(ffmpeg: str, video_path: Path, timestamp: float, work_dir: Path, tag: str) -> dict:
    """Extract frame at timestamp and confirm bright subtitle pixels appear over dark 0x101820 bg."""
    frame_path = work_dir / f"frame-{tag}.png"
    subprocess.run(
        [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-ss", f"{timestamp:.2f}",
            "-i", str(video_path),
            "-frames:v", "1",
            str(frame_path),
        ],
        check=True,
        timeout=15,
    )
    img = np.asarray(Image.open(frame_path).convert("RGB"))
    h, w, _ = img.shape
    # Bottom 30% band where subtitles render
    band = img[int(h * 0.70):, :, :]
    # Dark background is ~ (16, 24, 32); yellow/white subtitle glyphs have R > 150, G > 150
    bright_mask = (band[:, :, 0] > 150) & (band[:, :, 1] > 150)
    bright_pixels = int(bright_mask.sum())
    max_rgb = [int(band[:, :, c].max()) for c in range(3)]
    return {
        "timestamp": timestamp,
        "frame_size": [w, h],
        "bright_subtitle_pixels": bright_pixels,
        "bottom_band_max_rgb": max_rgb,
    }


def list_persistent_asr_pids(parent_pid: int | None = None) -> list[dict]:
    """List running python processes with --persistent-worker or --speech-persistent-worker in CommandLine."""
    if os.name == "nt":
        ps_cmd = (
            "Get-CimInstance Win32_Process | "
            "Where-Object { $_.CommandLine -and $_.CommandLine -like '*persistent-worker*' } | "
            "Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json -Compress"
        )
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps_cmd],
            timeout=15,
            text=True,
        ).strip()
        if not out:
            return []
        parsed = json.loads(out)
        rows = parsed if isinstance(parsed, list) else [parsed]
        result = [
            {
                "pid": int(r["ProcessId"]),
                "ppid": int(r["ParentProcessId"]),
                "cmd": str(r.get("CommandLine") or ""),
            }
            for r in rows
        ]
    else:
        out = subprocess.check_output(["ps", "-eo", "pid,ppid,args"], timeout=10, text=True)
        result = []
        for line in out.splitlines()[1:]:
            if "persistent-worker" in line:
                parts = line.strip().split(None, 2)
                result.append({"pid": int(parts[0]), "ppid": int(parts[1]), "cmd": parts[2]})
    if parent_pid is not None:
        result = [r for r in result if r["ppid"] == parent_pid]
    return result


def poll_until_idle(client: httpx.Client, detail_url: str, timeout: float = 120.0) -> dict:
    deadline = time.monotonic() + timeout
    while True:
        resp = client.get(detail_url)
        assert resp.status_code == 200, f"GET {detail_url} failed: {resp.status_code} {resp.text}"
        payload = resp.json()
        assert payload.get("ok"), f"GET {detail_url} not ok: {payload}"
        detail = payload["data"]
        if not detail.get("busy"):
            return detail
        if time.monotonic() > deadline:
            raise TimeoutError(f"Polling {detail_url} exceeded {timeout}s (status={detail.get('status')}, msg={detail.get('message')})")
        time.sleep(0.1)


def main() -> int:
    ffmpeg, ffprobe = find_ffmpeg()
    speech_model_dir = find_speech_model_dir()
    native_mod = load_native()
    assert native_mod is not None, "gen_mstudio_native Rust extension is NOT loaded!"
    assert FIXTURE_WAV.is_file(), f"Missing speech fixture: {FIXTURE_WAV}"

    report: dict = {
        "python": sys.executable,
        "native_module": str(getattr(native_mod, "__file__", native_mod)),
        "speech_model_dir": str(speech_model_dir),
        "flows": {},
    }

    with tempfile.TemporaryDirectory(prefix="gen-mstudio-live-e2e-") as tmp:
        tmp_dir = Path(tmp)
        media_dir = tmp_dir / "media"
        media_dir.mkdir(parents=True, exist_ok=True)
        p = paths(tmp_dir / "data")

        # --- Generate real media inputs ---
        film_clip = media_dir / "film-render-clip.mp4"
        generate_film_clip(ffmpeg, film_clip, FIXTURE_WAV, duration=4.0)

        dub_source_mp4, dub_lines = generate_dub_media(ffmpeg, media_dir)

        asr_clip = media_dir / "asr-clip.mp4"
        asr_dur = generate_asr_clip(ffmpeg, asr_clip, FIXTURE_WAV)

        # --- Seed SQLite repository ---
        repo = Repository(p["data"], defaults(p))
        try:
            project_id = repo.projects()[0]["id"]

            # Flow 1: Film render with Vietnamese subtitles + voicematch
            film_render_sid = repo.insert(
                "film_projects",
                {
                    "project_id": project_id,
                    "name": "E2E Live Subtitle & VoiceMatch",
                    "status": "new",
                    "settings": {
                        "lang": "vi",
                        "mode": "film",
                        "ratio": "16:9",
                        "fps": 24,
                        "subtitles": True,
                        "subtitle_style": "yellow_outline",
                        "sub_scale": 1.0,
                        "bookends": False,
                        "scene_cards": False,
                        "name_cards": False,
                        "cold_open": False,
                        "voice_eq": True,
                        "audio_level": True,
                        "duck": False,
                        "dub": False,
                        "clip_audio": True,
                        "music_mode": "none",
                        "auto_fix": False,
                        "face_check": False,
                        "outfit_check": False,
                        "voice_check": False,
                    },
                    "bible": {
                        "summary": "Live HTTP E2E test for Rust subtitle rasterizer and voicematch.",
                        "characters": [{"id": "speaker1", "name": "Minh"}],
                    },
                    "shots": [
                        {
                            "id": 1,
                            "start": 0.0,
                            "end": 4.0,
                            "characters": ["speaker1"],
                            "clip": str(film_clip),
                            "lines": [{"speaker": "speaker1", "text": "Xin chào các bạn! Hôm nay trời rất đẹp."}],
                        }
                    ],
                    "cues": [
                        {"id": 1, "start": 0.2, "end": 1.8, "text": "Xin chào các bạn! Hôm nay trời rất đẹp."},
                        {"id": 2, "start": 2.0, "end": 3.8, "text": "Phụ đề tiếng Việt có dấu: Ăn quả nhớ kẻ trồng cây."},
                    ],
                },
            )

            # Flow 2: Dub render with bg_volume > 0 -> QualityService.separate_audio
            dub_sid = repo.insert(
                "dub_projects",
                {
                    "project_id": project_id,
                    "name": "E2E Live Dub Separation",
                    "status": "voiced",
                    "settings": {
                        "src_lang": "vi",
                        "targets": ["en"],
                        "bg_volume": 0.8,
                        "voice_volume": 1.0,
                    },
                    "data": {
                        "source_path": str(dub_source_mp4),
                        "speakers": [{"id": "speaker1", "name": "Speaker 1", "gender": "female"}],
                        "lines": dub_lines,
                    },
                },
            )

            # Flow 3: Film speech check with speech_provider="local" -> PersistentSpeechWorker
            film_asr_sid = repo.insert(
                "film_projects",
                {
                    "project_id": project_id,
                    "name": "E2E Live Persistent ASR",
                    "status": "new",
                    "settings": {
                        "lang": "vi",
                        "voice_check": True,
                        "face_check": False,
                        "outfit_check": False,
                        "auto_fix": False,
                        "speech_provider": "local",
                        "speech_model_dir": str(speech_model_dir),
                    },
                    "bible": {"characters": []},
                    "shots": [
                        {
                            "id": 1,
                            "start": 0.0,
                            "end": asr_dur,
                            "characters": [],
                            "clip": str(asr_clip),
                            "lines": [{"speaker": "actor1", "text": "Xin chào các bạn"}],
                        }
                    ],
                    "cues": [{"id": 1, "start": 0.0, "end": asr_dur, "text": "Xin chào các bạn"}],
                },
            )
        finally:
            repo.close()

        # --- Spawn real gen_mstudio server ---
        port = free_port()
        server_log = tmp_dir / "server.log"
        popen_kwargs: dict = {}
        if os.name == "nt":
            popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP

        worker_pid_1: int | None = None
        with server_log.open("wb") as log_fp:
            proc = subprocess.Popen(
                [
                    sys.executable, "-m", "gen_mstudio",
                    "--no-ui", "--keep-alive",
                    "--port", str(port),
                    "--data-dir", str(p["data"]),
                ],
                stdout=log_fp,
                stderr=log_fp,
                **popen_kwargs,
            )
            try:
                instance_file = p["data"] / "instance.json"
                deadline = time.monotonic() + 30.0
                while not instance_file.exists():
                    if proc.poll() is not None:
                        raise RuntimeError(f"Server exited early with code {proc.returncode}")
                    if time.monotonic() > deadline:
                        raise TimeoutError("Server startup exceeded 30s")
                    time.sleep(0.1)

                actual_port = json.loads(instance_file.read_text(encoding="utf-8"))["port"]
                base_url = f"http://127.0.0.1:{actual_port}"
                report["server"] = {"pid": proc.pid, "base_url": base_url}

                with httpx.Client(base_url=base_url, timeout=30.0, headers={"X-Muse-Request": "1"}, trust_env=False) as client:
                    # Handshake & auth cookie
                    r_ping = client.get("/api/ping")
                    assert r_ping.status_code == 200 and r_ping.json()["ok"], r_ping.text
                    server_pid = int(r_ping.json()["data"]["pid"])
                    report["server"]["server_pid"] = server_pid
                    r_idx = client.get("/")
                    assert r_idx.status_code == 200
                    assert "muse_session" in client.cookies
                    r_state = client.get("/api/state")
                    assert r_state.status_code == 200 and r_state.json()["ok"]

                    # ==========================================================
                    # FLOW 1: Phase 1 (Rust Subtitle Rasterizer) + Phase 2 VoiceMatch
                    # ==========================================================
                    t0 = time.perf_counter()
                    r_f1 = client.post(f"/api/film/{film_render_sid}/run", json={"action": "render"})
                    assert r_f1.status_code == 200 and r_f1.json().get("ok"), r_f1.text
                    d_f1 = poll_until_idle(client, f"/api/film/{film_render_sid}", timeout=120.0)
                    f1_elapsed = time.perf_counter() - t0
                    assert d_f1["status"] == "done", f"Flow 1 failed: status={d_f1.get('status')} msg={d_f1.get('message')} err={d_f1.get('error')}"

                    video_path = Path(d_f1["video_path"])
                    assert video_path.is_file() and video_path.stat().st_size > 0
                    probe_f1 = ffprobe_json(ffprobe, video_path)
                    stream_types = {s.get("codec_type") for s in probe_f1.get("streams", [])}
                    assert {"video", "audio"}.issubset(stream_types), f"Missing streams: {stream_types}"

                    # Verify Vietnamese subtitle pixels at cue 1 (1.0s) and cue 2 (2.8s)
                    sub_check_1 = verify_subtitle_pixels(ffmpeg, video_path, 1.0, tmp_dir, "cue1")
                    sub_check_2 = verify_subtitle_pixels(ffmpeg, video_path, 2.8, tmp_dir, "cue2")
                    assert sub_check_1["bright_subtitle_pixels"] > 200, f"No subtitle pixels at 1.0s: {sub_check_1}"
                    assert sub_check_2["bright_subtitle_pixels"] > 200, f"No subtitle pixels at 2.8s: {sub_check_2}"

                    # Verify /files serving endpoint
                    r_file = client.get("/files", params={"p": str(video_path)})
                    assert r_file.status_code == 200 and len(r_file.content) == video_path.stat().st_size

                    editing_f1 = d_f1.get("editing") or {}
                    assert "voice_processing" in editing_f1, f"voicematch did not run: {editing_f1}"

                    report["flows"]["phase1_subtitles_and_voicematch"] = {
                        "endpoint": f"POST /api/film/{film_render_sid}/run",
                        "payload": {"action": "render"},
                        "http_status": r_f1.status_code,
                        "status": d_f1["status"],
                        "elapsed_sec": round(f1_elapsed, 3),
                        "video_path": str(video_path),
                        "video_bytes": video_path.stat().st_size,
                        "streams": sorted(stream_types),
                        "subtitle_pixel_checks": [sub_check_1, sub_check_2],
                        "voicematch_ran": True,
                        "files_endpoint_status": r_file.status_code,
                    }

                    # ==========================================================
                    # FLOW 2: Phase 2 (Rust Audio DSP — QualityService.separate_audio)
                    # ==========================================================
                    t0 = time.perf_counter()
                    r_f2 = client.post(f"/api/dub/{dub_sid}/run", json={"action": "render"})
                    assert r_f2.status_code == 200 and r_f2.json().get("ok"), r_f2.text
                    d_f2 = poll_until_idle(client, f"/api/dub/{dub_sid}", timeout=120.0)
                    f2_elapsed = time.perf_counter() - t0
                    assert d_f2["status"] == "done", f"Flow 2 failed: status={d_f2.get('status')} msg={d_f2.get('message')} err={d_f2.get('error')}"

                    sep = d_f2.get("separation") or {}
                    assert sep.get("method") == "quiet_context_spectral_subtraction", f"Unexpected separation method: {sep}"
                    voice_wav = Path(sep["voice_path"])
                    bg_wav = Path(sep["background_path"])
                    assert voice_wav.is_file() and voice_wav.name.startswith("dialogue-") and voice_wav.stat().st_size > 0
                    assert bg_wav.is_file() and bg_wav.name.startswith("background-") and bg_wav.stat().st_size > 0
                    with wave.open(str(bg_wav), "rb") as bw:
                        bg_info = {"channels": bw.getnchannels(), "sample_rate": bw.getframerate(), "frames": bw.getnframes()}
                    assert bg_info["channels"] == 2 and bg_info["sample_rate"] == 48000

                    dub_out = Path(d_f2["outputs"]["en"]["path"])
                    assert dub_out.is_file() and dub_out.stat().st_size > 0

                    report["flows"]["phase2_rust_audio_dsp_separation"] = {
                        "endpoint": f"POST /api/dub/{dub_sid}/run",
                        "payload": {"action": "render"},
                        "http_status": r_f2.status_code,
                        "status": d_f2["status"],
                        "elapsed_sec": round(f2_elapsed, 3),
                        "separation_method": sep.get("method"),
                        "dialogue_wav": str(voice_wav),
                        "dialogue_bytes": voice_wav.stat().st_size,
                        "background_wav": str(bg_wav),
                        "background_bytes": bg_wav.stat().st_size,
                        "background_wav_info": bg_info,
                        "dub_output_mp4": str(dub_out),
                        "dub_output_bytes": dub_out.stat().st_size,
                    }

                    # ==========================================================
                    # FLOW 3: Phase 3 (Persistent ASR Worker — Cold vs Warm)
                    # ==========================================================
                    t0 = time.perf_counter()
                    r_asr1 = client.post(f"/api/film/{film_asr_sid}/run", json={"action": "check"})
                    assert r_asr1.status_code == 200 and r_asr1.json().get("ok"), r_asr1.text
                    d_asr1 = poll_until_idle(client, f"/api/film/{film_asr_sid}", timeout=120.0)
                    t_asr1 = time.perf_counter() - t0
                    sqa1 = d_asr1["shot_list"][0].get("speech_qa") or {}
                    assert sqa1.get("engine") == "sherpa_zipformer_vi_int8", f"ASR req 1 unexpected engine: {sqa1}"
                    assert sqa1.get("status") in {"pass", "fail"}, f"ASR req 1 did not infer: {sqa1}"

                    workers_1 = list_persistent_asr_pids(server_pid) or list_persistent_asr_pids(None)
                    assert len(workers_1) >= 1, f"Expected persistent ASR worker after req 1 (server_pid={server_pid}, proc_pid={proc.pid}), found: {workers_1}"
                    worker_pid_1 = workers_1[0]["pid"]

                    # Second consecutive request to SAME server
                    t0 = time.perf_counter()
                    r_asr2 = client.post(f"/api/film/{film_asr_sid}/run", json={"action": "check"})
                    assert r_asr2.status_code == 200 and r_asr2.json().get("ok"), r_asr2.text
                    d_asr2 = poll_until_idle(client, f"/api/film/{film_asr_sid}", timeout=120.0)
                    t_asr2 = time.perf_counter() - t0
                    sqa2 = d_asr2["shot_list"][0].get("speech_qa") or {}
                    assert sqa2.get("engine") == "sherpa_zipformer_vi_int8", f"ASR req 2 unexpected engine: {sqa2}"
                    assert sqa2.get("status") in {"pass", "fail"}, f"ASR req 2 did not infer: {sqa2}"

                    workers_2 = list_persistent_asr_pids(server_pid) or list_persistent_asr_pids(None)
                    assert len(workers_2) >= 1, f"Expected persistent ASR worker after req 2, found: {workers_2}"
                    worker_pid_2 = workers_2[0]["pid"]
                    assert worker_pid_2 == worker_pid_1, f"Worker was not reused! pid1={worker_pid_1}, pid2={worker_pid_2}"
                    assert t_asr2 < t_asr1, f"Expected warm request faster than cold: t1={t_asr1:.3f}s, t2={t_asr2:.3f}s"

                    report["flows"]["phase3_persistent_asr_worker"] = {
                        "endpoint": f"POST /api/film/{film_asr_sid}/run",
                        "payload": {"action": "check"},
                        "req1_http_status": r_asr1.status_code,
                        "req1_cold_sec": round(t_asr1, 3),
                        "req1_engine": sqa1.get("engine"),
                        "req1_heard": sqa1.get("heard"),
                        "req1_worker_pid": worker_pid_1,
                        "req2_http_status": r_asr2.status_code,
                        "req2_warm_sec": round(t_asr2, 3),
                        "req2_engine": sqa2.get("engine"),
                        "req2_heard": sqa2.get("heard"),
                        "req2_worker_pid": worker_pid_2,
                        "worker_reused": worker_pid_1 == worker_pid_2,
                        "speedup_ratio": round(t_asr1 / max(t_asr2, 1e-6), 2),
                    }
            finally:
                # Graceful shutdown so Starlette lifespan closes PersistentSpeechWorker
                if proc.poll() is None:
                    try:
                        if os.name == "nt":
                            proc.send_signal(signal.CTRL_BREAK_EVENT)
                        else:
                            proc.terminate()
                        proc.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=5)
                report.setdefault("shutdown", {})["server_returncode"] = proc.returncode

        # Verify persistent ASR worker process exited cleanly (no orphans)
        deadline = time.monotonic() + 5.0
        remaining = list_persistent_asr_pids(proc.pid)
        while remaining and time.monotonic() < deadline:
            time.sleep(0.2)
            remaining = list_persistent_asr_pids(proc.pid)
        assert not remaining, f"Orphan persistent ASR worker(s) remained after shutdown: {remaining}"

        # Also check by exact PID across system
        all_asr = list_persistent_asr_pids(None)
        orphan_exact = [w for w in all_asr if w["pid"] == worker_pid_1]
        assert not orphan_exact, f"Worker PID {worker_pid_1} still alive after server shutdown!"

        report["shutdown"]["worker_pid_checked"] = worker_pid_1
        report["shutdown"]["orphan_workers_remaining"] = len(remaining)
        report["shutdown"]["clean_exit"] = True
        report["server_log_tail"] = server_log.read_text(encoding="utf-8", errors="replace")[-1500:]

    report["status"] = "PASS"
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
