"""Bounded real FFmpeg evidence for chain handoff and montage cuts; no AI calls."""
import asyncio
from pathlib import Path
import shutil

from PIL import Image
import pytest

from gen_mstudio.config import defaults, paths
from gen_mstudio.finishing import montage
from gen_mstudio.media import MediaService
from gen_mstudio.storage import Repository
from gen_mstudio.studios import StudioService


@pytest.mark.asyncio
async def test_real_timelapse_final_frame_handoff_and_measured_montage(tmp_path):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg and ffprobe required")
    p = paths(tmp_path / "data")
    media = MediaService(p)
    repo = Repository(p["data"], defaults(p))
    source, music = tmp_path / "blue.mp4", tmp_path / "pulse.wav"
    ffmpeg = shutil.which("ffmpeg")
    await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=192x128:r=12:d=1",
                         "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(source)])

    class ExplicitClipFixture:
        def __init__(self):
            self.media, self.calls = media, []

        async def generate(self, account, text, kind, refs, ratio, count, output_dir, cancel):
            self.calls.append({"kind": kind, "refs": list(refs), "text": text})
            output_dir.mkdir(parents=True, exist_ok=True)
            output = output_dir / f"explicit-fixture-{len(self.calls)}.mp4"
            shutil.copyfile(source, output)
            return [{"path": str(output)}]

    provider = ExplicitClipFixture()
    studio = StudioService(repo, p, provider, lambda *args: None)
    try:
        repo.insert("accounts", {"name": "Explicit fixture account", "enabled": 1})
        first = tmp_path / "first-red.png"
        with Image.new("RGB", (192, 128), "red") as image:
            image.save(first)
        d = await studio.create("aff", {"product": {"title": "Fixture process"}, "settings": {"aff_style": "timelapse", "host": "silent", "end_card": False,
                    "music_mode": "none", "subtitles": False, "seconds": 5, "w": 192, "h": 128, "fps": 12}})
        repo.save_entity("aff", d["id"], bible={"summary": "Three construction stages", "characters": []}, shots=[
            {"id": i + 1, "start": i, "end": i + 1, "scene": f"Process stage {i + 1}", "characters": [], "lines": [], **({"image": str(first)} if i == 0 else {})} for i in range(3)])
        await studio.run("aff", d["id"], "clips")
        await asyncio.wait_for(studio.jobs[("aff", d["id"])], 10)
        d = studio.detail("aff", d["id"])
        assert d["clips"] == 3, d["message"]
        assert provider.calls[0]["refs"] == [str(first)]
        for index in [1, 2]:
            frame = provider.calls[index]["refs"][0]
            assert frame == d["shot_list"][index]["image"] and frame != str(first)
            with Image.open(frame) as image:
                red, green, blue = image.convert("RGB").getpixel((96, 64))
                assert blue > red + 100 and blue > green + 100
            assert d["shot_list"][index]["handoff_from"] == d["shot_list"][index - 1]["clip"]
        await studio.run("aff", d["id"], "render")
        await asyncio.wait_for(studio.jobs[("aff", d["id"])], 10)
        done = studio.detail("aff", d["id"])
        assert done["status"] == "done", done["message"]
        assert done["editing"]["method"] == "sequential_last_frame_timelapse"
        assert abs(done["editing"]["source_seconds"] - 3) < .2 and done["finishing"]["output_cues"] == []
        await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
            "aevalsrc=sin(2*PI*880*t)*lt(mod(t\\,0.5)\\,0.05):s=22050:d=5", str(music)])
        edited = await montage(media, done["shot_list"], {"seconds": 5, "end_card": False, "pace": "full", "fps": 12, "music": str(music)}, tmp_path / "montage")
        assert edited["facts"]["method"] == "rms_onset_autocorrelation"
        assert .33 <= edited["facts"]["beat_seconds"] <= 1 and edited["facts"]["confidence"] >= .25
        assert sum(edited["durations"]) == 5 and len(edited["facts"]["spans"]) == 3
        rendered = await media.merge(edited["clips"], tmp_path / "montage-final.mp4", options={"w": 192, "h": 128, "fps": 12, "clip_durations": edited["durations"]})
        assert abs(rendered["duration"] - 5) < .2
    finally:
        await studio.close()
        await media.close()
        repo.close()


@pytest.mark.asyncio
async def test_dub_render_mixes_actual_estimated_stereo_background(tmp_path):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg and ffprobe required")
    p = paths(tmp_path / "data")
    media, repo = MediaService(p), Repository(p["data"], defaults(p))
    source, replacement = tmp_path / "source.mp4", tmp_path / "replacement.wav"
    ffmpeg = shutil.which("ffmpeg")
    await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=192x128:r=12:d=3",
        "-f", "lavfi", "-i", "aevalsrc=0.04*sin(2*PI*220*t)+0.2*sin(2*PI*900*t)*between(t\\,1\\,2):s=48000:d=3",
        "-t", "3", "-ac", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(source)])
    await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=1200:sample_rate=48000:duration=1", str(replacement)])
    provider = type("ExplicitNoServiceProvider", (), {"media": media})()
    studio = StudioService(repo, p, provider, lambda *args: None)
    try:
        d = await studio.create("dub", {"path": str(source), "settings": {"targets": ["en"], "bg_volume": 1}, "lines": [
            {"id": 1, "start": 1, "end": 2, "text": "Fixture source", "speaker": "speaker", "tr": {"en": "Fixture translation"}, "audio": {"en": str(replacement)}}]})
        await studio.run("dub", d["id"], "render")
        await asyncio.wait_for(studio.jobs[("dub", d["id"])], 10)
        done = studio.detail("dub", d["id"])
        assert done["status"] == "done", done["message"]
        assert done["separation"]["method"] == "quiet_context_spectral_subtraction" and done["separation"]["confidence"] == "limited"
        background = await media.probe(done["separation"]["background_path"])
        output = await media.probe(done["outputs"]["en"]["path"])
        assert background["channels"] == 2 and background["sample_rate"] == "48000"
        assert output["video"] and output["audio"] and abs(output["duration"] - 3) < .2
        assert "Fixture translation" in Path(done["outputs"]["en"]["srt"]).read_text()
        # Mixed-speaker metadata cannot authorize per-speaker DSP or require a
        # paid TTS call. The known source audio remains present in the output.
        film = await studio.create("film", {"settings": {"idea": "Explicit mixed-dialogue fixture", "dub": True, "bookends": False, "cold_open": False,
                    "subtitles": False, "w": 192, "h": 128, "fps": 12}})
        repo.save_entity("film", film["id"], shots=[{"id": 1, "start": 0, "end": .5, "clip": str(source), "scene": "Controlled fixture",
                        "lines": [{"speaker": "a", "text": "First fixture turn"}, {"speaker": "b", "text": "Second fixture turn"}]}])
        await studio.run("film", film["id"], "voice")
        await asyncio.wait_for(studio.jobs[("film", film["id"])], 10)
        assert studio.detail("film", film["id"])["status"] == "ready"
        await studio.run("film", film["id"], "render")
        await asyncio.wait_for(studio.jobs[("film", film["id"])], 10)
        film = studio.detail("film", film["id"])
        assert film["status"] == "done", film["message"]
        assert film["finishing"]["duration"] > 2.8 and film["editing"]["dub_timeline"]["mixed_speaker_dsp"] == "unknown_requires_isolated_line_spans"
    finally:
        await studio.close()
        await media.close()
        repo.close()
