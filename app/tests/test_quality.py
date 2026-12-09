"""Actual packaged public models and local FFmpeg; no HTTP during these tests."""
import asyncio
import json
from pathlib import Path
import wave

import numpy as np
from PIL import Image, ImageDraw
import pytest

from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.models import ModelStore, file_digest
from gen_mstudio.quality import (QualityService, color_histogram, istft, normalize_spans,
                               spectral_dialogue, speech_signal_stats, stft, torso_box)


FIXTURES = Path(__file__).parent / "fixtures" / "quality"


@pytest.fixture
async def service(tmp_path):
    folders = paths(tmp_path / "data")
    media = MediaService(folders)
    quality = QualityService(folders, media)
    try:
        yield quality
    finally:
        await media.close()


def write_wav(path, samples, sr=16000):
    data = np.asarray(samples)
    with wave.open(str(path), "wb") as out:
        out.setparams((1 if data.ndim == 1 else data.shape[1], 2, sr, 0, "NONE", "PCM"))
        out.writeframes((np.clip(data, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def read_wav(path):
    with wave.open(str(path), "rb") as source:
        samples = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").astype(float) / 32768
        return samples.reshape(-1, source.getnchannels()), source.getframerate()


def test_public_fixtures_and_packaged_model_assets_match_pinned_provenance(service):
    for row in json.loads((FIXTURES / "provenance.json").read_text()):
        assert file_digest(FIXTURES / row["file"]) == row["sha256"]
        assert row["url"].startswith("https://raw.githubusercontent.com/")
    status = service.models.status()
    assert set(status) == {"yunet", "sface", "wespeaker"}
    assert all(row["available"] for row in status.values())


@pytest.mark.asyncio
async def test_real_yunet_sface_identity_blank_image_and_missing_models(service, tmp_path):
    reference = FIXTURES / "lena.jpg"
    same = await service.compare_faces(reference, reference)
    assert same["status"] == "pass" and same["similarity"] > .99
    assert same["method"] == "yunet_sface_cosine" and same["candidate_faces"] == 1
    blank = tmp_path / "blank.png"
    Image.new("RGB", (512, 512), "gray").save(blank)
    absent = await service.compare_faces(reference, blank)
    assert absent["status"] == "unknown" and absent["reason"] == "candidate_face_missing" and absent["issue"] is None
    q = QualityService(service.paths, service.media, models=ModelStore(service.paths, folder=tmp_path / "missing-models"))
    missing = await q.compare_faces(reference, reference)
    assert missing["status"] == "unknown" and missing["reason"] == "quality_model_required"
    assert not q.models.folder.exists()


def torso_portrait(path, color):
    # Controlled outfit change around a real face; no fake detector or embedding.
    with Image.open(FIXTURES / "lena.jpg") as original:
        head = original.crop((150, 120, 410, 430))
    result = Image.new("RGB", (600, 1000), "gray")
    ImageDraw.Draw(result).rectangle((90, 350, 510, 900), fill=color)
    result.paste(head, (160, 50))
    result.save(path)
    return path


@pytest.mark.asyncio
async def test_real_face_selected_outfit_histogram_detects_wrong_color(service, tmp_path):
    red = torso_portrait(tmp_path / "red.png", "red")
    blue = torso_portrait(tmp_path / "blue.png", "blue")
    refs = {"red": red, "blue": blue}
    match = await service.compare_outfit(red, refs, "red")
    drift = await service.compare_outfit(blue, refs, "red")
    assert match["status"] == "pass" and match["best"] == "red" and match["issue"] is None
    assert drift["status"] == "fail" and drift["issue"] == "outfit_drift" and drift["best"] == "blue"
    assert drift["face_similarity"] > .8 and drift["scores"]["blue"] > drift["scores"]["red"] + .08
    unknown = await service.compare_outfit(red, {"red": red}, "red")
    assert unknown["status"] == "unknown" and unknown["issue"] is None


def test_torso_crop_and_histogram_do_not_invent_missing_evidence():
    assert torso_box([30, 80, 50, 50], (100, 150)) is None
    hist = color_histogram(Image.new("RGB", (50, 50), "red"))
    assert len(hist) == 192 and np.isclose(hist.sum(), 1) and np.count_nonzero(hist) == 1


@pytest.mark.asyncio
async def test_real_wespeaker_same_sample_and_different_speaker_uncertainty(service):
    ref = FIXTURES / "fangjun-test-sr-1.wav"
    same = await service.compare_speaker(ref, ref)
    assert same["status"] == "pass" and same["similarity"] > .99
    assert same["method"] == "wespeaker_resnet34_cosine"
    different = await service.compare_speaker(ref, FIXTURES / "leijun-test-sr-1.wav")
    assert different["status"] in {"fail", "unknown"}
    assert different["similarity"] < same["similarity"] - .1
    assert different["acoustic_suitability"][0]["voiced_seconds_estimate"] > .35


@pytest.mark.parametrize("kind", ["silence", "tone", "noise", "short"])
@pytest.mark.asyncio
async def test_non_speech_or_short_audio_never_passes_speaker_identity(service, tmp_path, kind):
    sr = 16000
    if kind == "silence":
        x = np.zeros(sr * 2)
    elif kind == "tone":
        x = .1 * np.sin(2 * np.pi * 440 * np.arange(sr * 2) / sr)
    elif kind == "noise":
        x = np.random.default_rng(42).normal(0, .05, sr * 2)
    else:
        x = np.random.default_rng(42).normal(0, .05, sr // 4)
    path = write_wav(tmp_path / (kind + ".wav"), x)
    result = await service.compare_speaker(path, path)
    assert result["status"] == "unknown" and result["issue"] is None
    assert result["reason"] in {"speech_too_short", "audio_silent_or_too_quiet", "speech_evidence_insufficient"}


def test_stft_reconstruction_and_quiet_context_signal_attenuation():
    sr = 16000
    t = np.arange(sr * 4) / sr
    background = .03 * np.sin(2 * np.pi * 120 * t)
    voice = .12 * np.sin(2 * np.pi * 600 * t) * ((t >= 1) & (t < 3))
    mixture = background + voice
    assert np.max(abs(istft(stft(mixture), len(mixture)) - mixture)) < 1e-10
    estimated, facts = spectral_dialogue(mixture, sr, [(1, 3)])
    assert facts["quiet_seconds"] > 1
    middle = slice(int(1.2 * sr), int(2.8 * sr))
    assert np.sqrt(np.mean((estimated[middle] - voice[middle]) ** 2)) < .003
    assert np.max(abs(estimated[:sr // 2])) < 1e-10
    missing, facts = spectral_dialogue(mixture, sr, [(0, 4)])
    assert missing is None and facts["reason"] == "quiet_context_missing"


@pytest.mark.parametrize("lines", [[[-1, 1]], [[1, .5]], [[0, 3]], [[0, float("nan")]], [{}]])
def test_timing_parser_rejects_invalid_source_boundaries(lines):
    with pytest.raises(AppError) as exc:
        normalize_spans(lines, 2)
    assert exc.value.code == "invalid_timing"


@pytest.mark.asyncio
async def test_real_ffmpeg_separation_subtracts_voice_and_preserves_stereo_high_band(service, tmp_path):
    sr = 48000
    t = np.arange(6 * sr) / sr
    background = np.column_stack([.03 * np.sin(2 * np.pi * 110 * t) + .015 * np.sin(2 * np.pi * 9000 * t),
                                  .02 * np.sin(2 * np.pi * 150 * t) + .013 * np.sin(2 * np.pi * 9000 * t)])
    voice = .12 * (np.sin(2 * np.pi * 440 * t) + .5 * np.sin(2 * np.pi * 880 * t)) * ((t >= 2) & (t < 4))
    source = write_wav(tmp_path / "mixture.wav", background + voice[:, None], sr)
    result = await service.separate_audio(source, tmp_path / "stems", [{"start": 2, "end": 4}])
    separated, out_sr = read_wav(result["background_path"])
    estimated_voice, voice_sr = read_wav(result["voice_path"])
    assert out_sr == sr and separated.shape == background.shape and voice_sr == 16000
    assert estimated_voice.shape == (6 * 16000, 1)
    mid = slice(int(2.3 * sr), int(3.7 * sr))
    residual = separated[mid] - background[mid]
    # Controlled known sources establish subtraction rather than addition/copying.
    assert np.sqrt(np.mean(residual ** 2)) < np.sqrt(np.mean(voice[mid] ** 2)) / 20
    assert np.max(abs(separated[sr // 4:sr] - background[sr // 4:sr])) < .0001
    assert result["confidence"] == "limited" and result["status"] == "estimated"
    assert result["method"] == "quiet_context_spectral_subtraction"
    assert not list((tmp_path / "stems").glob(".separation-*"))


@pytest.mark.asyncio
async def test_no_quiet_context_does_not_publish_fake_clean_stems(service, tmp_path):
    sr = 16000
    x = .1 * np.sin(2 * np.pi * 440 * np.arange(sr * 2) / sr)
    source = write_wav(tmp_path / "continuous.wav", x)
    folder = tmp_path / "failed-stems"
    with pytest.raises(AppError) as exc:
        await service.separate_audio(source, folder, [[0, 2]])
    assert exc.value.code == "separation_context_missing"
    assert list(folder.iterdir()) == []


@pytest.mark.asyncio
async def test_cancel_separation_during_cpu_work_removes_owned_temporary_files(service, tmp_path):
    sr = 16000
    source = write_wav(tmp_path / "cancel.wav", np.random.default_rng(9).normal(0, .05, sr * 3))
    event = asyncio.Event()
    folder = tmp_path / "cancelled"
    with pytest.raises(AppError) as exc:
        await service.separate_audio(source, folder, [[1, 2]], cancel=event, progress=lambda f: event.set())
    assert exc.value.code == "cancelled" and list(folder.iterdir()) == []
    assert service.media._processes == set()
