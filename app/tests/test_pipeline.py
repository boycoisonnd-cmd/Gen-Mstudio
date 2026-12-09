"""HTTP → StudioService → real PNGs/FFmpeg → published MP4/SRT → restart.

Only the remote AI/generation boundary is a declared controlled fixture. The
application's HTTP handlers, persistence, orchestration, and media renderer run
unchanged. This proves local integration, not live Muse behavior.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import time

from PIL import Image
import pytest
from starlette.testclient import TestClient

from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.server import create_app


TIMED_SRT = """1
00:00:00,200 --> 00:00:00,800
First controlled line

2
00:00:02,400 --> 00:00:03,200
Second controlled line
"""


class ControlledAIWithRealMedia:
    """No network, browser or substitute rendered video in this fixture."""
    def __init__(self, repo, paths, emit):
        self.repo, self.paths, self.emit = repo, paths, emit
        self.media = MediaService(paths)
        self.open_browsers, self.busy_ops = [], {}
        self.asked = []
        self.generated = []

    async def start(self):
        pass

    async def close(self):
        await self.media.close()

    async def ask(self, account_id, text, refs=None, cancel=None):
        self.asked.append({"account_id": account_id, "text": text})
        require_marker = "INPUT JSON:\n"
        assert require_marker in text and "continuity bible" in text
        supplied = json.loads(text.split(require_marker, 1)[1])
        assert supplied["shots"]
        return json.dumps({"summary": "Two fixture scenes, original cue times retained", "characters": [], "locations": [],
                           "shots": [{"id": s["id"], "scene": "Controlled scene " + str(s["id"]),
                                      "prompt": "A controlled solid color scene", "characters": []}
                                     for s in supplied["shots"]]})

    async def generate(self, account_id, prompt, kind, refs, ratio, count, output_dir, cancel):
        assert kind == "image" and count == 1
        assert not cancel.is_set()
        self.generated.append({"account_id": account_id, "prompt": prompt, "refs": list(refs), "ratio": ratio})
        output_dir.mkdir(parents=True, exist_ok=True)
        file = output_dir / f"controlled-image-{len(self.generated)}.png"
        Image.new("RGB", (192, 128), "red" if len(self.generated) == 1 else "green").save(file)
        # Valid image bytes are handed to the real slideshow renderer.
        return [{"path": str(file), "kind": "image", "w": 192, "h": 128, "size": file.stat().st_size}]

    async def integration(self, *args, **kwargs):
        raise AppError("Network is intentionally unavailable in this controlled integration test", "fixture_offline", 503)

    async def account_action(self, *args, **kwargs):
        raise AppError("Browser is intentionally unavailable in this local pipeline test", "fixture_offline", 503)


def call(client, method, path, payload=None):
    response = client.request(method, path, json=payload) if payload is not None else client.request(method, path)
    assert response.status_code < 400, (path, response.text)
    envelope = response.json()
    assert envelope["ok"], (path, envelope)
    return envelope.get("data")


def ready(client, sid, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        detail = call(client, "GET", f"/api/srt/{sid}")
        if not detail["busy"] and detail["status"] in {"done", "error", "stopped"}:
            assert detail["status"] == "done", detail["message"]
            return detail
        time.sleep(.03)
    pytest.fail("Local SRT workflow did not reach a terminal state within 15 seconds")


def test_http_srt_pipeline_real_render_export_and_persistent_reopen(tmp_path):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg/ffprobe required to verify actual rendered output")
    instances = []

    def factory(repo, paths, emit):
        instance = ControlledAIWithRealMedia(repo, paths, emit)
        instances.append(instance)
        return instance

    app = create_app(tmp_path / "application-data", testing=True, providers_factory=factory)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        account = call(client, "POST", "/api/accounts", {"name": "Controlled local integration", "img_threads": 1, "vid_threads": 1})["accounts"][0]
        created = call(client, "POST", "/api/srt", {"name": "Local pipeline verification", "srt": TIMED_SRT,
                        "settings": {"shot_sec": 2, "mode": "slide", "w": 192, "h": 128, "fps": 10,
                                     "motion": "static", "subtitles": True, "char_refs": False, "plan_threads": 1}})
        sid = created["id"]
        assert created["cues"] == 2 and created["shots"] == 2
        assert [(x["start"], x["end"]) for x in created["cue_list"]] == [(.2, .8), (2.4, 3.2)]
        accepted = call(client, "POST", f"/api/srt/{sid}/run", {"action": "all"})
        assert accepted is not None
        completed = ready(client, sid)
        assert completed["rendered"] and completed["images"] == 2
        assert completed["progress"] == 100
        output = Path(completed["video_path"])
        assert output.is_file() and output.stat().st_size > 1000
        output_hash = hashlib.sha256(output.read_bytes()).hexdigest()
        probe = subprocess.run([shutil.which("ffprobe"), "-v", "error", "-show_format", "-show_streams", "-of", "json", str(output)],
                               check=True, timeout=10, capture_output=True)
        observed = json.loads(probe.stdout)
        assert abs(float(observed["format"]["duration"]) - 3.2) < .25
        video = next(x for x in observed["streams"] if x["codec_type"] == "video")
        assert (video["width"], video["height"]) == (192, 128)
        assert video["codec_name"] == "h264"
        download = client.get(completed["video_url"])
        assert download.status_code == 200 and download.content[4:8] == b"ftyp"
        assert hashlib.sha256(download.content).hexdigest() == output_hash
        exported = client.get(f"/api/srt/{sid}/srt")
        assert exported.status_code == 200
        assert "00:00:00,200 --> 00:00:00,800" in exported.text
        assert "00:00:02,400 --> 00:00:03,200" in exported.text
        assert "First controlled line" in exported.text and "Second controlled line" in exported.text
        library = call(client, "GET", "/api/library")
        assert any(item.get("path") == str(output) for item in library)
        assert len(instances[0].asked) == 1 and len(instances[0].generated) == 2
        assert all(x["account_id"] == account["id"] for x in instances[0].generated)
        assert app.state.services.repo.one("SELECT path FROM merges WHERE id=?", (completed["merge_id"],))["path"] == str(output)

    # A fresh service/HTTP lifecycle reads the same completed project and real files.
    reopened = create_app(tmp_path / "application-data", testing=True, providers_factory=factory)
    with TestClient(reopened) as client:
        client.headers["X-Muse-Request"] = "1"
        client.get("/")
        detail = call(client, "GET", f"/api/srt/{sid}")
        assert detail["status"] == "done" and detail["rendered"] and not detail["busy"]
        assert detail["video_path"] == str(output)
        assert hashlib.sha256(output.read_bytes()).hexdigest() == output_hash
        assert client.get(f"/api/srt/{sid}/srt").text == exported.text
        assert not instances[1].asked and not instances[1].generated
