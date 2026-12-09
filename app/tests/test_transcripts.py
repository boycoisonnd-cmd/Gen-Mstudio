"""Local transcription ownership and one bounded actual Vietnamese ASR flow."""
import asyncio
from pathlib import Path
import shutil

import pytest

from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.speechcheck import model_ready, line_match, check_speech
from gen_mstudio.storage import Repository
from gen_mstudio.studios import StudioService
from gen_mstudio.transcripts import canonical_story_cues


TEXT = "Xin chào các bạn. Hôm nay trời rất đẹp. Chúng ta cùng đi học."


def test_supplied_script_keeps_text_and_labels_estimated_timing():
    cues = canonical_story_cues(TEXT, [{"start": 1, "end": 5, "text": TEXT}])
    assert cues[0]["start"] == 1 and cues[-1]["end"] == 5
    assert " ".join(cue["text"] for cue in cues) == TEXT
    assert all(cue["timing_method"] == "supplied_script_proportional_with_measured_acoustic_bounds" for cue in cues)
    with pytest.raises(AppError, match="khớp"):
        canonical_story_cues(TEXT, [{"start": 1, "end": 5, "text": "Nội dung hoàn toàn khác"}])


@pytest.mark.asyncio
async def test_dub_and_story_local_vi_asr_need_no_muse_account(tmp_path):
    if not all(shutil.which(name) for name in ["say", "ffmpeg", "ffprobe"]) or not model_ready():
        pytest.skip("Installed macOS Linh voice, FFmpeg and bundled Vietnamese model required")
    p = paths(tmp_path / "data")
    media, repo = MediaService(p), Repository(p["data"], defaults(p))
    audio, video = tmp_path / "speech.aiff", tmp_path / "speech.mp4"
    provider = type("ExplicitNoNetworkProvider", (), {"media": media})()
    studio = StudioService(repo, p, provider, lambda *args: None)
    try:
        await media.command([shutil.which("say"), "-v", "Linh", "-o", str(audio), TEXT], timeout=20)
        info = await media.probe(audio)
        await media.command([shutil.which("ffmpeg"), "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=192x128:r=12",
             "-i", str(audio), "-t", str(info["duration"]), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(video)])
        d = await studio.create("dub", {"path": str(video)})
        await studio.run("dub", d["id"], "analyze")
        await asyncio.wait_for(studio.jobs[("dub", d["id"])], 30)
        d = studio.detail("dub", d["id"])
        assert d["status"] == "heard", d["message"]
        assert d["transcript_meta"]["engine"] == "sherpa_zipformer_vi_int8"
        assert line_match(TEXT, " ".join(line["text"] for line in d["lines"]))[0] >= .85
        assert all(0 <= line["start"] < line["end"] <= d["duration"] for line in d["lines"])
        assert any(line["asr"]["token_timestamps"] for line in d["lines"])
        assert all(speaker["gender"] == "unknown" and speaker["age"] is None for speaker in d["speakers"])
        assert not repo.accounts() and not d["transcript_checkpoint"]
        story = await studio.create("srt", {"source_kind": "story", "settings": {"story_voice": str(audio), "story_text": TEXT, "lang": "vi"}})
        await studio.run("srt", story["id"], "script")
        await asyncio.wait_for(studio.jobs[("srt", story["id"])], 30)
        story = studio.detail("srt", story["id"])
        assert story["status"] == "scripted", story["message"]
        assert " ".join(cue["text"] for cue in story["cue_list"]) == TEXT
        assert story["transcript_meta"]["engine"] == "sherpa_zipformer_vi_int8" and not repo.accounts()
        measured = await check_speech(media, provider, video, [{"speaker": "narrator", "text": TEXT}], {}, tmp_path / "QA")
        assert measured["status"] == "pass", measured
        film = await studio.create("film", {"settings": {"idea": TEXT, "bookends": False, "cold_open": False, "subtitles": True, "talk_speed": 1,
                    "voice_eq": False, "voice_sep": False, "voice_match": False, "audio_level": False, "w": 192, "h": 128, "fps": 12}})
        repo.save_entity("film", film["id"], cues=[{"id": 1, "start": 0, "end": .5, "text": TEXT}],
            shots=[{"id": 1, "start": 0, "end": .5, "clip": str(video), "scene": "Explicit test source", "lines": [{"speaker": "narrator", "text": TEXT}], "speech_qa": measured}])
        await studio.run("film", film["id"], "render")
        await asyncio.wait_for(studio.jobs[("film", film["id"])], 30)
        film = studio.detail("film", film["id"])
        assert film["status"] == "done", film["message"]
        assert film["shot_list"][0]["end"] == .5  # Original inputs are retained separately from the derived output timeline.
        assert film["editing"]["dialogue_timeline"]["spans"][0]["method"] == "measured_acoustic_speech_span"
        assert film["finishing"]["duration"] > 2
        final = await check_speech(media, provider, film["video_path"], [{"speaker": "narrator", "text": TEXT}], {}, tmp_path / "final-QA")
        assert final["match"] >= .85 and final["status"] == "pass", final
        imported = await studio.create("srt", {"srt": "1\n00:00:00,000 --> 00:00:00,500\nXin chào\n", "settings": {"mode": "film", "subtitles": True, "w": 192, "h": 128, "fps": 12}})
        raw = repo.entity("srt", imported["id"])
        raw["shots"][0].update(clip=str(video), speech_qa=measured)
        repo.save_entity("srt", imported["id"], shots=raw["shots"])
        await studio.run("srt", imported["id"], "render")
        await asyncio.wait_for(studio.jobs[("srt", imported["id"])], 30)
        imported = studio.detail("srt", imported["id"])
        assert imported["status"] == "done", imported["message"]
        assert imported["finishing"]["duration"] < .8 and imported["cue_list"][0]["end"] == .5
    finally:
        await studio.close()
        await media.close()
        repo.close()
