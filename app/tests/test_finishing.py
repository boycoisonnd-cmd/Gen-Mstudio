"""Real tiny FFmpeg finishing checks; no Muse, TTS or paid service calls."""
import json
from pathlib import Path
import shutil

import pytest
from PIL import Image

from gen_mstudio.config import paths
from gen_mstudio.finishing import finish
from gen_mstudio.media import MediaService


@pytest.mark.asyncio
async def test_real_finishing_cards_timing_audio_and_text_free_product_endcard(tmp_path):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg/ffprobe required")
    media = MediaService(paths(tmp_path / "data"))
    ffmpeg = shutil.which("ffmpeg")
    source, music = tmp_path / "source.mp4", tmp_path / "music.wav"
    try:
        await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=192x128:r=12:d=2",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", str(source)])
        await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=0.5", str(music)])
        row = {"name": "Tên phim thực", "bible": {"characters": [{"id": "a", "name": "Mai", "role": "Bạn học"}],
               "locations": [{"id": "home", "name": "Ngôi nhà"}]},
               "cues": [{"start": 0, "end": 1, "text": "Lời nói gốc"}],
               "shots": [{"id": 1, "start": 0, "end": 2, "location": "home", "lines": [{"speaker": "a", "text": "Lời nói gốc"}]}]}
        settings = {"pace": "flow", "talk_speed": 1.25, "bookends": True, "name_cards": True, "scene_cards": True,
                    "cta_mode": "end", "cta_channel": "Kênh thử", "subtitles": True, "voice_eq": True, "audio_level": True,
                    "music": str(music), "duck": True, "clip_audio": True}
        protected = tmp_path / "film.srt"
        protected.write_text("Preserve an existing user sidecar")
        result = await finish(media, source, tmp_path / "film.mp4", kind="film", row=row, settings=settings)
        assert Path(result["path"]).name != "film.mp4" and protected.read_text() == "Preserve an existing user sidecar"
        assert result["video"] and result["audio"] and (result["w"], result["h"]) == (192, 128)
        assert abs(result["duration"] - 8.6) < .2
        metadata = json.loads(Path(result["path"]).with_suffix(".finishing.json").read_text())
        assert metadata["speed"] == 1.25 and metadata["intro_seconds"] == 3 and metadata["end_seconds"] == 4
        assert metadata["audio"] == {"duck": True, "eq": True, "level": True}
        ass = Path(result["path"]).with_suffix(".ass").read_text()
        assert all(word in ass for word in ["Tên phim thực", "Mai", "Ngôi nhà", "ĐĂNG KÝ KÊNH", "Lời nói gốc"])
        assert next(event for event in metadata["text_events"] if event["text"] == "Lời nói gốc")["start"] == 3
        editorial_row = {**row, "editorial": {"episode_card": "Bộ phim\nTập 2: Chuyện tiếp", "recap": {"path": result["path"], "start": 3, "end": 4,
                             "cues": [{"start": 3, "end": 4, "text": "Câu tập trước"}]}, "teaser": "Đón xem Tập 3: Sự thật"}}
        edited = await finish(media, source, tmp_path / "episode.mp4", kind="film", row=editorial_row,
                              settings={**settings, "cold_open": True, "hook": 1, "recap": True, "teaser": True})
        edit = edited["finishing"]
        assert [segment["kind"] for segment in edit["editorial"]] == ["recap", "hook", "episode", "teaser"]
        assert 2.5 < edit["prefix_seconds"] < 2.8 and 13.9 < edited["duration"] < 14.6
        assert any(cue["text"] == "Câu tập trước" and cue["start"] == 0 for cue in edit["output_cues"])
        assert len([cue for cue in edit["output_cues"] if cue["text"] == "Lời nói gốc"]) == 2
        assert "Bộ phim" in Path(edited["path"]).with_suffix(".ass").read_text()
        product = tmp_path / "product.png"
        with Image.new("RGB", (192, 128), "green") as image:
            image.save(product)
        aff = await finish(media, source, tmp_path / "aff.mp4", kind="aff", row={**row, "product": {"title": "Sản phẩm", "price": "199000đ", "photos": [str(product)]}},
                           settings={"pace": "full", "end_card": True, "show_price": True, "ai_label": True, "ad_label": True, "no_text": True, "clip_audio": True})
        assert abs(aff["duration"] - 4.8) < .2
        assert aff["finishing"]["text_events"] == []
        frame = tmp_path / "end-frame.png"
        await media.command([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-ss", "4", "-i", aff["path"], "-frames:v", "1", str(frame)])
        with Image.open(frame) as image:
            red, green, blue = image.convert("RGB").getpixel((96, 40))
            assert green > red + 50 and green > blue + 50  # Actual supplied product image, not a blank card.
        assert not list(tmp_path.glob(".finishing-*"))
    finally:
        await media.close()
