"""Real local ASR/PCM fixtures plus distinct transcript classification boundaries."""
import asyncio
from pathlib import Path
import shutil
import subprocess
import sys
import wave

import numpy as np
import pytest

from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.speechcheck import (MODEL_FOLDER, check_speech, line_match, model_ready, number_words,
    spoken_numbers, transcript_check, worker_argv)


TEXT = "Xin chào các bạn. Hôm nay trời rất đẹp. Chúng ta cùng đi học."


@pytest.fixture
def speech_media(tmp_path):
    return MediaService(paths(tmp_path))


@pytest.fixture
def spoken_audio(tmp_path):
    if not shutil.which("say") or not model_ready():
        pytest.skip("Bundled Vietnamese model and installed macOS Linh voice needed for real ASR fixture")
    file = tmp_path / "own-speech.aiff"
    subprocess.run([shutil.which("say"), "-v", "Linh", "-o", str(file), TEXT], check=True, capture_output=True, timeout=20)
    return file


@pytest.mark.parametrize("expected,heard,issue", [
    ("Tôi đi học hôm nay", "toi di hoc hom nay", None),
    ("Tôi đi học hôm nay", "Chiếc túi có màu xanh", "wrong_text"),
    ("Tôi đi học", "Tôi đi học rồi gặp bạn chơi đá bóng cùng nhau", "extra"),
    ("hợp đi làm hằng ngày", "hợp đi làm hợp đi làm hằng ngày", "stutter"),
    ("một hai ba bốn năm sáu bảy tám chín mười", "một hai ba bốn năm sáu bảy tám", "partial"),
    ("Xin chào", "", "no_speech"),
    ("hợp đi làm hợp đi làm", "hợp đi làm hợp đi làm", None),
])
def test_actual_phrase_classification(expected, heard, issue):
    result = transcript_check(expected, heard)
    assert result["issue"] == issue
    assert result["status"] == ("pass" if issue in (None, "partial") else "fail")


def test_numbers_are_spoken_and_preserved_in_comparison(monkeypatch):
    assert number_words(1180360) == "một triệu một trăm tám mươi nghìn ba trăm sáu mươi"
    assert spoken_numbers("24 x 10 x 18") == "hai mươi tư nhân mười nhân mười tám"
    assert line_match("Giá 1.180.360 đồng", "Giá một triệu một trăm tám mươi nghìn ba trăm sáu mươi đồng") == (1, 0)
    assert line_match("Giá 1.180.360 đồng", "Giá hai triệu đồng")[0] < .6
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    assert worker_argv("input.wav", "models", "result.json") == [sys.executable, "--speech-worker", "input.wav", "models", "result.json"]


@pytest.mark.asyncio
async def test_real_vietnamese_asr_correct_and_wrong_expected_phrase(speech_media, spoken_audio, tmp_path):
    try:
        correct = await check_speech(speech_media, None, spoken_audio, [{"speaker": "a", "text": TEXT}], {}, tmp_path)
        assert correct["engine"] == "sherpa_zipformer_vi_int8" and correct["status"] == "pass"
        assert correct["match"] >= .85 and "XIN CHÀO" in correct["heard"]
        assert correct["speech"] and 0 <= correct["speech"][0] < correct["speech"][1] <= correct["dur"]
        assert correct["alignment"][0]["estimated"] is True
        assert correct["alignment"][0]["method"] == "single_line_vad"
        assert len(correct["tokens"]) == len(correct["token_timestamps"]) > 3
        profile = {"gender": "male", "age": 30} if correct["f0"] > 185 else {"age": 6}
        pitch = await check_speech(speech_media, None, spoken_audio, [{"speaker": "a", "text": TEXT, "voice_profile": profile}], {}, tmp_path)
        assert pitch["status"] == "fail" and pitch["issue"] == "voice"
        assert pitch["voice_profile"]["method"] == "expected_profile_pitch_range_heuristic"
        wrong = await check_speech(speech_media, None, spoken_audio, [{"speaker": "a", "text": "Chiếc túi này giá hai triệu đồng và có màu xanh lá cây"}], {}, tmp_path)
        assert wrong["status"] == "fail" and wrong["issue"] == "wrong_text"
        assert wrong["heard"] == correct["heard"]  # Expected text is never supplied to local recognizer.
        assert not list(tmp_path.glob(".speech-*"))
    finally:
        await speech_media.close()


@pytest.mark.asyncio
async def test_silence_fails_and_missing_model_never_reports_verified(speech_media, spoken_audio, tmp_path):
    silence = tmp_path / "silence.wav"
    with wave.open(str(silence), "wb") as target:
        target.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        target.writeframes(b"\0\0" * 32000)
    try:
        absent = await check_speech(speech_media, None, silence, [{"speaker": "a", "text": TEXT}], {}, tmp_path)
        assert absent["status"] == "fail" and absent["issue"] == "no_speech"
        unknown = await check_speech(speech_media, None, spoken_audio, [{"speaker": "a", "text": TEXT}],
                                     {"speech_model_dir": str(tmp_path / "missing-model")}, tmp_path)
        assert unknown["status"] == "unknown" and unknown["reason"] == "speech_model_required"
        assert unknown["ok"] is False
    finally:
        await speech_media.close()


@pytest.mark.asyncio
async def test_owned_asr_worker_cancel_removes_stage_and_process(speech_media, spoken_audio, tmp_path):
    cancel, started = asyncio.Event(), asyncio.Event()
    command = speech_media.command

    async def watch(arguments, **kwargs):
        if "--worker" in arguments:
            started.set()
        return await command(arguments, **kwargs)

    speech_media.command = watch
    task = asyncio.create_task(check_speech(speech_media, None, spoken_audio, [{"text": TEXT}], {}, tmp_path, cancel))
    try:
        await asyncio.wait_for(started.wait(), 5)
        await asyncio.sleep(.05)
        cancel.set()
        with pytest.raises(AppError) as caught:
            await asyncio.wait_for(task, 3)
        assert caught.value.code == "cancelled"
        assert not speech_media._processes and not list(tmp_path.glob(".speech-*"))
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await speech_media.close()
