"""Actual PCM/FFmpeg processing and actual WeSpeaker centroids where available."""
import asyncio
from pathlib import Path
import shutil
import subprocess
import wave

import numpy as np
import pytest

from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.speechcheck import load_audio
from gen_mstudio.voicematch import (audio_fx, line_stats, ltas, process_clips, separation, voice_class)


def pcm(path, f0=200, color=0):
    t = np.arange(24000) / 16000
    envelope = ((t > .15) & (t < 1.35)).astype(float)
    fundamental = np.sin(2 * np.pi * f0 * t)
    harmonics = np.sin(2 * np.pi * 2 * f0 * t) + .5 * np.sin(2 * np.pi * 3 * f0 * t)
    signal = .15 * envelope * ((1 if color == 0 else .2) * fundamental + (.2 if color == 0 else 1) * harmonics)
    with wave.open(str(path), "wb") as target:
        target.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        target.writeframes((signal * 32767).astype("<i2").tobytes())
    return str(path)


def test_separation_uses_same_profile_class_and_real_similarity_threshold():
    pairs = [{"a": "a", "b": "b", "sim": .9}, {"a": "b", "b": "c", "sim": .65}]
    assert separation(pairs, {"a": "female", "b": "female", "c": "female"}, {"a": 200, "b": 230}) == {"a": -.5, "b": 1.5}
    assert separation(pairs, {"a": "male", "b": "female"}, {}) == {}
    assert voice_class("female medium-pitch", "female", 20) == "female"
    assert "rubberband" in audio_fx(5, rubberband=True)
    assert "rubberband" not in audio_fx(5, rubberband=False)


@pytest.mark.asyncio
async def test_real_eq_and_opt_in_pitch_processing_preserve_duration_and_inputs(tmp_path):
    media = MediaService(paths(tmp_path))
    try:
        sources = [pcm(tmp_path / "one.wav", 200, 0), pcm(tmp_path / "two.wav", 200, 1)]
        original_bytes = [Path(path).read_bytes() for path in sources]
        shots = [{"id": index, "lines": [{"speaker": "a", "text": "Controlled acoustic fixture"}]} for index in range(2)]
        result = await process_clips(media, sources, shots, {"characters": [{"id": "a", "gender": "female"}]},
                                     {"voice_eq": True, "voice_sep": False, "voice_match": False}, tmp_path / "out")
        assert result["clips"] != sources
        assert len(result["facts"]["eq_targets"]["a"]) == 19
        before, after = [], []
        for source, output in zip(sources, result["clips"]):
            before.append(np.array(ltas(await load_audio(media, source))))
            after.append(np.array(ltas(await load_audio(media, output))))
            assert abs((await media.probe(output))["duration"] - 1.5) < .03
        assert np.linalg.norm(after[0] - after[1]) < np.linalg.norm(before[0] - before[1])
        assert [Path(path).read_bytes() for path in sources] == original_bytes
        varied = [pcm(tmp_path / "low.wav", 180), pcm(tmp_path / "high.wav", 260)]
        shifted = await process_clips(media, varied, shots, {"characters": [{"id": "a", "gender": "female"}]},
                                      {"voice_eq": False, "voice_sep": False, "voice_match": True}, tmp_path / "pitch")
        old = [line_stats(await load_audio(media, p))["f0"] for p in varied]
        new = [line_stats(await load_audio(media, p))["f0"] for p in shifted["clips"]]
        assert abs(new[1] - new[0]) < abs(old[1] - old[0])
        assert all([abs((await media.probe(p))["duration"] - 1.5) < .03 for p in shifted["clips"]])
        assert not list((tmp_path / "pitch").glob(".voice-*"))
    finally:
        await media.close()


@pytest.mark.asyncio
async def test_actual_speaker_embeddings_trigger_fixed_per_character_separation(tmp_path):
    if not shutil.which("say"):
        pytest.skip("Installed local TTS required for actual speaker fixture")
    media = MediaService(paths(tmp_path))
    source = tmp_path / "speaker.aiff"
    subprocess.run([shutil.which("say"), "-v", "Linh", "-o", str(source), "Xin chào các bạn. Hôm nay trời rất đẹp. Chúng ta cùng đi học."], check=True, timeout=20, capture_output=True)
    try:
        clips = [str(source)] * 4
        shots = [{"id": i, "lines": [{"speaker": "a" if i < 2 else "b", "text": "Real locally synthesized speech"}]} for i in range(4)]
        result = await process_clips(media, clips, shots, {"characters": [{"id": "a", "gender": "female"}, {"id": "b", "gender": "female"}]},
                                     {"voice_eq": False, "voice_sep": True, "voice_match": False}, tmp_path / "out")
        assert result["facts"]["voice_report"]["pairs"][0]["sim"] > .99
        assert result["facts"]["separation_offsets"] == {"a": -.5, "b": 1.5}
        assert all(Path(p).is_file() and p != str(source) for p in result["clips"])
        assert [r["separation_shift"] for r in result["facts"]["lines"]] == [-.5, -.5, 1.5, 1.5]
        f0 = [line_stats(await load_audio(media, path))["f0"] for path in result["clips"]]
        assert f0[2] > f0[0]
    finally:
        await media.close()


@pytest.mark.asyncio
async def test_mixed_speakers_are_explicit_unknown_and_cancel_preserves_sources(tmp_path):
    media = MediaService(paths(tmp_path))
    source = pcm(tmp_path / "mixed.wav")
    try:
        result = await process_clips(media, [source], [{"lines": [{"speaker": "a", "text": "one"}, {"speaker": "b", "text": "two"}]}], {},
                                     {"voice_eq": True}, tmp_path / "out")
        assert result["clips"] == [source]
        assert result["facts"]["lines"][0]["reason"] == "multiple_speakers_require_measured_line_spans"
        cancel = asyncio.Event()
        cancel.set()
        with pytest.raises(AppError) as caught:
            await process_clips(media, [source], [{"lines": [{"speaker": "a", "text": "one"}]}], {}, {"voice_eq": True}, tmp_path / "out", cancel)
        assert caught.value.code == "cancelled" and Path(source).is_file()
        assert not list((tmp_path / "out").glob(".voice-*"))
    finally:
        await media.close()
