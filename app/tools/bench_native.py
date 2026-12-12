"""Benchmark Rust gen_mstudio_native on Phase 1 & Phase 2 workloads."""
from __future__ import annotations

import asyncio
from pathlib import Path
import tempfile
import time

import numpy as np

from gen_mstudio._native import native
from gen_mstudio.finishing import _raster_track
from gen_mstudio.quality import spectral_dialogue
from gen_mstudio.speechcheck import SR, voiced_frames
from gen_mstudio.voicematch import ltas


def _make_subtitle_events(n_frames: int = 200) -> tuple[list[dict], float]:
    """Build events producing exactly `n_frames` non-overlapping intervals of Vietnamese subtitles."""
    samples = [
        "Xin chào các bạn! Hôm nay chúng ta sẽ kiểm thử tốc độ dựng phụ đề tiếng Việt có dấu đầy đủ.",
        "Bộ xử lý Rust dùng cosmic-text, tiny-skia và rayon để vẽ song song nhiều khung hình 1080p.",
        "Chữ có viền đen, hộp nền bo góc và tự động xuống dòng khi câu thoại quá dài trên màn hình.",
        "Đảm bảo hiển thị chính xác các dấu tiếng Việt: ă â đ ê ô ơ ư ế ồ ữ ỷ trong mọi khung hình.",
    ]
    events = []
    step = 0.5
    for i in range(n_frames):
        events.append(
            {
                "start": round(i * step, 3),
                "end": round((i + 1) * step, 3),
                "text": f"[{i + 1:03d}] " + samples[i % len(samples)],
                "style": "Subtitle",
                "x": None,
                "y": None,
                "size": 52,
                "align": 2,
                "background": True,
            }
        )
    return events, round(n_frames * step, 3)


def _make_audio(duration_s: float, sr: int = SR, seed: int = 42) -> tuple[np.ndarray, list[tuple[float, float]]]:
    rng = np.random.default_rng(seed)
    n = int(duration_s * sr)
    t = np.arange(n, dtype=np.float64) / sr
    bg = 0.025 * np.sin(2 * np.pi * 120.0 * t) + rng.normal(0.0, 0.005, n)
    voice = np.zeros(n, dtype=np.float64)
    spans: list[tuple[float, float]] = []
    pos = 1.0
    while pos + 2.0 < duration_s:
        start, end = pos, pos + 2.0
        spans.append((start, end))
        i0, i1 = int(start * sr), int(end * sr)
        tt = t[i0:i1]
        f0 = 175.0 + 35.0 * (len(spans) % 3)
        harm = sum((0.65 ** k) * np.sin(2 * np.pi * f0 * (k + 1) * tt) for k in range(5))
        voice[i0:i1] = 0.12 * harm
        pos += 4.0
    return (bg + voice).astype(np.float32), spans


def _bench_subtitles(events: list[dict], duration: float) -> float:
    with tempfile.TemporaryDirectory(prefix="bench_sub_") as td:
        work = Path(td)
        t0 = time.perf_counter()
        asyncio.run(
            _raster_track(
                events,
                work,
                width=1920,
                height=1080,
                duration=duration,
                settings={"subtitle_style": "box"},
                cancel=None,
            )
        )
        return time.perf_counter() - t0


def _bench_spectral_dialogue(audio: np.ndarray, spans: list[tuple[float, float]]) -> float:
    t0 = time.perf_counter()
    voice, _ = spectral_dialogue(audio, SR, spans)
    elapsed = time.perf_counter() - t0
    assert voice is not None
    return elapsed


def _bench_voiced_and_ltas(audio: np.ndarray) -> float:
    t0 = time.perf_counter()
    _ = voiced_frames(audio)
    eq = ltas(audio)
    elapsed = time.perf_counter() - t0
    assert eq is not None and len(eq) == 19
    return elapsed


def main() -> int:
    native_mod = native()
    print(f"gen_mstudio_native version: {native_mod.version()}")
    print(f"capabilities: {', '.join(native_mod.capabilities())}")
    print()

    events, sub_dur = _make_subtitle_events(200)
    audio_60s, spans_60s = _make_audio(60.0, SR, seed=11)
    audio_120s, _ = _make_audio(120.0, SR, seed=22)

    # Warmup small call
    _bench_spectral_dialogue(audio_60s[: SR * 4], [(1.0, 3.0)])

    results: list[tuple[str, float]] = []

    print("Running benchmark 1/3: 200-frame 1920x1080 Vietnamese subtitle rasterization...")
    results.append(("Subtitle raster (200x 1920x1080 VI)", _bench_subtitles(events, sub_dur)))

    print("Running benchmark 2/3: 60s 16kHz spectral_dialogue...")
    results.append(("spectral_dialogue (60s 16kHz)", _bench_spectral_dialogue(audio_60s, spans_60s)))

    print("Running benchmark 3/3: 120s 16kHz voiced_frames + ltas...")
    results.append(("voiced_frames + ltas (120s 16kHz)", _bench_voiced_and_ltas(audio_120s)))

    print()
    print(f"{'Workload':<38} | {'Rust Native':>12}")
    print("-" * 54)
    for name, rs_t in results:
        print(f"{name:<38} | {rs_t:>10.3f} s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
