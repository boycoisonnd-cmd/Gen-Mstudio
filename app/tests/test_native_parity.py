"""Tests verifying the required Rust gen_mstudio_native extension directly."""
from __future__ import annotations

import asyncio
import os
from pathlib import Path
import re
import subprocess
import sys
import wave

import numpy as np
from PIL import Image
import pytest

from gen_mstudio import _native
from gen_mstudio.finishing import _raster_track
from gen_mstudio.quality import (
    color_histogram,
    istft,
    spectral_dialogue,
    speech_signal_stats,
    stft,
)
from gen_mstudio.speechcheck import SR, voiced_frames
from gen_mstudio.voicematch import ltas

FIXTURES = Path(__file__).parent / "fixtures" / "quality"


def _read_mono_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as src:
        raw = np.frombuffer(src.readframes(src.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
        if src.getnchannels() > 1:
            raw = raw.reshape(-1, src.getnchannels()).mean(axis=1)
        return raw, src.getframerate()


def _synthetic_speech(duration_s: float = 3.0, sr: int = SR, seed: int = 7, decay: float = 0.6) -> np.ndarray:
    rng = np.random.default_rng(seed)
    t = np.arange(int(sr * duration_s), dtype=np.float64) / sr
    env1 = ((t >= 0.3) & (t < 1.3)).astype(np.float64)
    env2 = ((t >= 1.7) & (t < 2.7)).astype(np.float64)
    s1 = sum((decay ** k) * np.sin(2 * np.pi * 180.0 * (k + 1) * t) for k in range(12))
    s2 = sum((decay ** k) * np.sin(2 * np.pi * 220.0 * (k + 1) * t) for k in range(12))
    sig = 0.12 * (env1 * s1 + env2 * s2) + rng.normal(0.0, 0.002, len(t))
    return sig.astype(np.float32)


def test_native_required_and_loaded():
    """Verify gen_mstudio_native is always loaded and cannot be disabled by legacy env var."""
    mod = _native.native()
    assert mod is not None
    assert isinstance(mod.version(), str) and len(mod.version()) > 0
    caps = mod.capabilities()
    assert isinstance(caps, list) and len(caps) > 0

    env = dict(os.environ, GEN_MSTUDIO_DISABLE_NATIVE="1")
    proc = subprocess.run(
        [
            sys.executable,
            "-c",
            (
                "from gen_mstudio._native import native; "
                "m = native(); "
                "assert m is not None; "
                "assert isinstance(m.version(), str) and len(m.version()) > 0"
            ),
        ],
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, proc.stderr


def test_color_histogram_analytical():
    # Pure primary colors map to exact single HSV bins (12 H x 4 S x 4 V)
    expected_bins = [
        ((255, 0, 0), 0 * 16 + 3 * 4 + 3),    # Pure red: H=0, S=255, V=255
        ((0, 255, 0), 3 * 16 + 3 * 4 + 3),    # Pure green: H=85 -> bin 3, S=3, V=3
        ((0, 0, 255), 7 * 16 + 3 * 4 + 3),    # Pure blue: H=170 -> bin 7, S=3, V=3
        ((128, 128, 128), 0 * 16 + 0 * 4 + 2),  # Mid gray: H=0, S=0, V=128 -> bin 2
    ]
    for rgb, bin_idx in expected_bins:
        img = Image.new("RGB", (64, 64), rgb)
        hist = color_histogram(img)
        assert hist.shape == (192,)
        assert hist.dtype == np.float64
        assert np.isclose(hist.sum(), 1.0, atol=1e-12)
        assert np.isclose(hist[bin_idx], 1.0, atol=1e-12), f"RGB {rgb}: expected bin {bin_idx}=1.0, got {hist[bin_idx]}"
        assert np.isclose(hist.sum() - hist[bin_idx], 0.0, atol=1e-12)

    rng = np.random.default_rng(123)
    rand_img = Image.fromarray(rng.integers(0, 256, size=(96, 128, 3), dtype=np.uint8), mode="RGB")
    rand_hist = color_histogram(rand_img)
    assert rand_hist.shape == (192,)
    assert np.isclose(rand_hist.sum(), 1.0, atol=1e-12)
    assert np.all(rand_hist >= 0.0)

    lena = FIXTURES / "lena.jpg"
    if lena.is_file():
        lena_hist = color_histogram(Image.open(lena).convert("RGB"))
        assert lena_hist.shape == (192,)
        assert np.isclose(lena_hist.sum(), 1.0, atol=1e-12)


def test_speech_signal_stats_analytical():
    sr = 16000

    # Short input (< 400 samples)
    short = np.zeros(200, dtype=np.float32)
    assert speech_signal_stats(short, sr) == {"voiced_seconds_estimate": 0, "voiced_fraction_estimate": 0}

    # Digital silence
    silence = speech_signal_stats(np.zeros(sr * 2, dtype=np.float32), sr)
    assert silence["voiced_seconds_estimate"] == 0.0
    assert silence["voiced_fraction_estimate"] == 0.0

    # Pure 440Hz sine: periodic but very low spectral entropy -> rejected as non-speech
    sine = (0.1 * np.sin(2 * np.pi * 440.0 * np.arange(sr * 2) / sr)).astype(np.float32)
    sine_stats = speech_signal_stats(sine, sr)
    assert sine_stats["median_periodicity"] > 0.75
    assert sine_stats["median_spectral_entropy"] < 0.35
    assert sine_stats["voiced_fraction_estimate"] == 0.0

    # Multi-harmonic synthetic speech with broadband noise
    synth = _synthetic_speech(3.0, sr, decay=0.85)
    synth_stats = speech_signal_stats(synth, sr)
    assert synth_stats["voiced_seconds_estimate"] > 0.5
    assert synth_stats["voiced_fraction_estimate"] > 0.15

    wav = FIXTURES / "fangjun-test-sr-1.wav"
    if wav.is_file():
        samples, wav_sr = _read_mono_wav(wav)
        if wav_sr == sr:
            wav_stats = speech_signal_stats(samples, sr)
            assert wav_stats["voiced_seconds_estimate"] > 0.3
            assert wav_stats["voiced_fraction_estimate"] > 0.1


def test_stft_istft_exact_reconstruction():
    rng = np.random.default_rng(99)
    for length in (16000 * 2, 16000 * 2 + 137):
        t = np.arange(length, dtype=np.float64) / 16000.0
        signal = 0.08 * np.sin(2 * np.pi * 320.0 * t) + 0.05 * np.cos(2 * np.pi * 1200.0 * t) + rng.normal(0, 0.01, length)
        spec = stft(signal)
        assert spec.ndim == 2 and spec.shape[1] == 513
        rec = istft(spec, length)
        assert rec.shape == signal.shape
        err = float(np.max(np.abs(rec - signal)))
        assert err < 1e-10, f"STFT->ISTFT reconstruction error too large: {err}"


def test_spectral_dialogue_suppresses_bg_and_preserves_speech():
    sr = 16000
    t = np.arange(sr * 4, dtype=np.float64) / sr
    background = 0.03 * np.sin(2 * np.pi * 120.0 * t) + 0.01 * np.sin(2 * np.pi * 240.0 * t)
    voice = 0.12 * np.sin(2 * np.pi * 600.0 * t) * ((t >= 1.0) & (t < 3.0))
    mixture = background + voice

    for offset in (0.0, 0.5):
        spans = [(1.0 + offset, 3.0 + offset)]
        est, facts = spectral_dialogue(mixture, sr, spans, offset=offset)
        assert est is not None
        assert est.shape == mixture.shape
        assert facts["quiet_seconds"] > 1.5
        assert facts["mean_speech_mask"] > 0.01

        # Outside speech window, mask is zero -> background suppressed
        quiet_seg = est[int(0.1 * sr):int(0.8 * sr)]
        assert float(np.sqrt(np.mean(quiet_seg ** 2))) < 1e-4

        # Inside speech window, 600Hz speech component is preserved
        speech_est = est[int(1.2 * sr):int(2.8 * sr)]
        speech_ref = voice[int(1.2 * sr):int(2.8 * sr)]
        corr = float(np.corrcoef(speech_est, speech_ref)[0, 1])
        assert corr > 0.95, f"expected high speech preservation correlation, got {corr:.4f}"

    # Quiet context missing case
    none_voice, missing = spectral_dialogue(mixture, sr, [(0.0, 4.0)])
    assert none_voice is None
    assert missing["reason"] == "quiet_context_missing"


def test_voiced_frames_f0_accuracy():
    # Short input (< 512 samples)
    t0, v0, f0_0, db0 = voiced_frames(np.zeros(200, dtype=np.float32))
    assert len(t0) == len(v0) == len(f0_0) == len(db0) == 0

    # Synthetic 200Hz sine burst surrounded by quiet
    t_axis = np.arange(int(SR * 2.5), dtype=np.float64) / SR
    burst = ((t_axis >= 0.5) & (t_axis < 2.0)).astype(np.float64)
    sig = (0.15 * burst * np.sin(2 * np.pi * 200.0 * t_axis)).astype(np.float32)

    t, voiced, f0, db = voiced_frames(sig)
    assert len(t) == len(voiced) == len(f0) == len(db) > 0
    in_burst = (t >= 0.6) & (t <= 1.9)
    in_quiet = (t <= 0.4) | (t >= 2.1)
    assert np.mean(voiced[in_burst]) > 0.95
    assert np.mean(voiced[in_quiet]) == 0.0
    median_f0 = float(np.median(f0[voiced]))
    assert abs(median_f0 - 200.0) < 3.0, f"expected F0 ~ 200Hz, got {median_f0:.2f}Hz"

    wav = FIXTURES / "fangjun-test-sr-1.wav"
    if wav.is_file():
        samples, wav_sr = _read_mono_wav(wav)
        if wav_sr == SR:
            _, wv, wf0, _ = voiced_frames(samples)
            assert wv.sum() >= 15
            med = float(np.median(wf0[wv & (wf0 > 0)]))
            assert 70.0 <= med <= 450.0


def test_ltas_flat_vs_tilted_and_silence():
    # Silence -> None (< 15 voiced frames)
    assert ltas(np.zeros(SR * 2, dtype=np.float32)) is None

    # Compare bright/flatter harmonic spectrum vs steep low-pass tilted harmonic spectrum
    bright = _synthetic_speech(3.0, SR, seed=10, decay=0.92)
    tilted = _synthetic_speech(3.0, SR, seed=10, decay=0.45)

    eq_bright = ltas(bright)
    eq_tilted = ltas(tilted)
    assert eq_bright is not None and len(eq_bright) == 19
    assert eq_tilted is not None and len(eq_tilted) == 19
    assert abs(float(np.mean(eq_bright))) < 0.05
    assert abs(float(np.mean(eq_tilted))) < 0.05

    # High-band (last 6 bands) minus low-band (first 6 bands) should be noticeably higher for bright signal
    slope_bright = float(np.mean(eq_bright[-6:]) - np.mean(eq_bright[:6]))
    slope_tilted = float(np.mean(eq_tilted[-6:]) - np.mean(eq_tilted[:6]))
    assert slope_bright > slope_tilted + 5.0, (
        f"expected bright slope ({slope_bright:.2f}) > tilted slope ({slope_tilted:.2f}) + 5 dB"
    )

    # Span filtering works
    eq_span = ltas(bright, span=(0.2, 1.4))
    assert eq_span is not None and len(eq_span) == 19


def _sample_subtitle_events() -> tuple[list[dict], float]:
    events = [
        {
            "start": 0.0,
            "end": 1.5,
            "text": "Cảnh 1 — Giới thiệu sản phẩm",
            "style": "Text",
            "x": 50.0,
            "y": 40.0,
            "size": 36,
            "align": 7,
            "background": True,
        },
        {
            "start": 0.5,
            "end": 2.5,
            "text": (
                "Xin chào các bạn! Hôm nay trời rất đẹp, chúng ta cùng kiểm thử phụ đề "
                "tiếng Việt có dấu đầy đủ: ă â đ ê ô ơ ư ế ồ ữ ỷ và xuống dòng tự động."
            ),
            "style": "Subtitle",
            "x": None,
            "y": None,
            "size": 44,
            "align": 2,
            "background": False,
        },
        {
            "start": 3.0,
            "end": 4.0,
            "text": "Tạm biệt!\nHẹn gặp lại",
            "style": "Text",
            "x": 640.0,
            "y": 360.0,
            "size": 48,
            "align": 5,
            "background": True,
        },
    ]
    return events, 4.5


def _verify_raster_output(work: Path, concat: Path, width: int, height: int, expected_frames: int):
    assert concat == work / "text-track.txt"
    assert concat.is_file()
    content = concat.read_text(encoding="utf-8")
    lines = [ln.strip() for ln in content.splitlines() if ln.strip()]

    file_entries = [m.group(1) for ln in lines if (m := re.fullmatch(r"file '([^']+)'", ln))]
    dur_entries = [float(m.group(1)) for ln in lines if (m := re.fullmatch(r"duration ([0-9.]+)", ln))]
    assert len(dur_entries) == expected_frames
    assert len(file_entries) == expected_frames + 1
    assert file_entries[-1] == f"text_{expected_frames - 1:06d}.png"
    assert all(d > 0 for d in dur_entries)

    pngs = sorted(work.glob("text_*.png"))
    assert len(pngs) == expected_frames

    alpha_counts = []
    for i, png_path in enumerate(pngs):
        assert png_path.name == f"text_{i:06d}.png"
        with Image.open(png_path) as img:
            assert img.mode == "RGBA"
            assert img.size == (width, height)
            alpha = np.asarray(img)[:, :, 3]
            alpha_counts.append(int(np.count_nonzero(alpha > 0)))
    return content, alpha_counts


@pytest.mark.parametrize("subtitle_style", ["outline", "box"])
def test_raster_track_vietnamese_styles(tmp_path, subtitle_style):
    events, duration = _sample_subtitle_events()
    width, height = 1280, 720
    # Changes: 0.0, 0.5, 1.5, 2.5, 3.0, 4.0, 4.5 -> 6 intervals
    # Interval 3 (2.5..3.0) and Interval 5 (4.0..4.5) have no active events.
    work = tmp_path / f"rs_{subtitle_style}"
    work.mkdir()

    concat = asyncio.run(
        _raster_track(
            events,
            work,
            width=width,
            height=height,
            duration=duration,
            settings={"subtitle_style": subtitle_style},
            cancel=None,
        )
    )
    _, alphas = _verify_raster_output(work, concat, width, height, expected_frames=6)
    for idx in (0, 1, 2, 4):
        assert alphas[idx] > 100, f"frame {idx} has too few visible pixels ({alphas[idx]})"
    for idx in (3, 5):
        assert alphas[idx] == 0, f"empty frame {idx} should be transparent, got {alphas[idx]}"


def test_raster_track_box_has_larger_opaque_area_than_outline(tmp_path):
    events, duration = _sample_subtitle_events()
    width, height = 1280, 720
    out_work = tmp_path / "outline"
    box_work = tmp_path / "box"
    out_work.mkdir()
    box_work.mkdir()

    out_concat = asyncio.run(
        _raster_track(events, out_work, width=width, height=height, duration=duration, settings={"subtitle_style": "outline"}, cancel=None)
    )
    box_concat = asyncio.run(
        _raster_track(events, box_work, width=width, height=height, duration=duration, settings={"subtitle_style": "box"}, cancel=None)
    )
    out_txt, out_alphas = _verify_raster_output(out_work, out_concat, width, height, expected_frames=6)
    box_txt, box_alphas = _verify_raster_output(box_work, box_concat, width, height, expected_frames=6)
    assert out_txt == box_txt
    # Frame 2 (1.5..2.5) contains only the Subtitle event
    assert box_alphas[2] > out_alphas[2]
