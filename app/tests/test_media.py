"""Real local FFmpeg fixtures; these tests do not contact Muse or TTS services."""
import asyncio
import shutil
import sys
from pathlib import Path

import pytest
from PIL import Image

from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService


@pytest.fixture
def media(tmp_path):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg and ffprobe required for real media verification")
    return MediaService(paths(tmp_path))


def image(path: Path, color: str):
    Image.new("RGB", (192, 128), color).save(path)
    return str(path)


@pytest.mark.asyncio
async def test_slideshow_motion_merge_timing_and_preserved_existing_output(media, tmp_path):
    original = tmp_path / "movie.mp4"
    original.write_bytes(b"preserve caller file")
    try:
        first = await media.slideshow([image(tmp_path / "red.png", "red"), image(tmp_path / "green.png", "green")],
                                      [.4, .6], original, options={"w": 192, "h": 128, "fps": 10, "motion": "kenburns"})
        assert original.read_bytes() == b"preserve caller file"
        assert first["path"] != str(original)
        assert .85 <= first["duration"] <= 1.25
        assert (first["w"], first["h"]) == (192, 128)
        fitted = await media.merge([first["path"], first["path"]], tmp_path / "fit.mp4",
                                   options={"clip_durations": [.4, 1.4], "w": 192, "h": 128, "fps": 10})
        assert 1.65 <= fitted["duration"] <= 2.05
        assert fitted["audio"] is True
        assert fitted["mode"] == "reencode"
        assert not list(tmp_path.glob(".merge-*"))
        assert not list(tmp_path.glob(".slides-*"))
    finally:
        await media.close()


@pytest.mark.asyncio
async def test_cancel_terminates_owned_process_and_does_not_report_success(media):
    cancel = asyncio.Event()
    task = asyncio.create_task(media.command([sys.executable, "-c", "import time; time.sleep(60)"], cancel=cancel))
    for _ in range(100):
        if media._processes:
            break
        await asyncio.sleep(.01)
    owned = tuple(media._processes)
    assert owned
    cancel.set()
    with pytest.raises(AppError) as caught:
        await asyncio.wait_for(task, 5)
    assert caught.value.code == "cancelled"
    assert all(p.returncode is not None for p in owned)
    assert not media._processes


@pytest.mark.asyncio
async def test_invalid_media_and_cancel_before_output_keep_input(media, tmp_path):
    fake = tmp_path / "fake.mp4"
    fake.write_text("<html>not a video</html>")
    with pytest.raises(AppError):
        await media.probe(fake)
    cancel = asyncio.Event()
    cancel.set()
    output = tmp_path / "cancelled.mp4"
    with pytest.raises(AppError) as caught:
        await media.slideshow([image(tmp_path / "i.png", "blue")], [1], output, cancel=cancel,
                              options={"w": 192, "h": 128, "fps": 10})
    assert caught.value.code == "cancelled"
    assert not output.exists()
    assert fake.read_text() == "<html>not a video</html>"


@pytest.mark.asyncio
async def test_audio_timeline_creates_real_pcm_wave(media, tmp_path):
    source = tmp_path / "tone.wav"
    await media.command([media._tool(), "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                         "sine=frequency=440:sample_rate=48000:duration=0.3", str(source)])
    result = await media.audio_track([{"file": str(source), "at": .2, "tempo": 1}], tmp_path / "track.wav", duration=.8)
    assert Path(result["path"]).read_bytes().startswith(b"RIFF")
    assert abs(result["duration"] - .8) < .05
    assert result["audio"] and not result["video"]
    movie = await media.slideshow([image(tmp_path / "frame.png", "blue")], [.8], tmp_path / "voiced.mp4",
                                  options={"w": 192, "h": 128, "fps": 10, "voice": str(source)})
    assert movie["audio"] and movie["video"]
    assert .7 < movie["duration"] < 1
