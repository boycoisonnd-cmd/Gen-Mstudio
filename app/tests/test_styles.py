"""Unit and API tests for Style Learning (/api/styles) and Studio style_ref wiring."""
from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path

import httpx
import pytest
from PIL import Image
from starlette.testclient import TestClient

from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.server import create_app
from gen_mstudio.storage import Repository
from gen_mstudio.studios import (
    StudioService,
    _has_video_stream,
    _resolve_yt_dlp,
    _translate_yt_dlp_error,
)


class StyleFixtureMedia:
    """Controlled media fixture for style learning tests."""

    def __init__(self, *, frame_size=(64, 48), probe_result=None, block_event=None):
        self.frame_size = frame_size
        self.probe_result = probe_result
        self.block_event = block_event
        self.commands = []

    async def close(self):
        pass

    async def probe(self, path):
        if self.probe_result is not None:
            return dict(self.probe_result, path=str(path))
        w, h = self.frame_size
        return {"path": str(path), "duration": 4.0, "w": w, "h": h, "audio": True, "video": True}

    async def command(self, args, **kwargs):
        self.commands.append(args)
        cancel = kwargs.get("cancel")
        if self.block_event is not None:
            self.block_event.set()
            if cancel is not None:
                await cancel.wait()
                raise AppError("Đã dừng tác vụ", "cancelled", 409)
            await asyncio.Event().wait()
        output = Path(args[-1])
        output.parent.mkdir(parents=True, exist_ok=True)
        if output.suffix == ".jpg":
            with Image.new("RGB", self.frame_size, (200, 60, 40)) as img:
                img.save(output, "JPEG")
        else:
            output.write_bytes(b"fixture-motion-clip")
        return b""


class StyleFixtureProviders:
    """Controlled provider fixture for StyleService & HTTP API tests."""

    def __init__(self, repo=None, app_paths=None, emit=None, *, media=None, ai_label="Anime Pastel"):
        self.repo = repo
        self.paths = app_paths
        self.emit = emit
        self.media = media or StyleFixtureMedia()
        self.ai_label = ai_label
        self.asked = []
        self.generated = []
        self.open_browsers, self.busy_ops = [], {}

    async def start(self):
        pass

    async def close(self):
        await self.media.close()

    async def ask(self, account_id, text, refs=None, cancel=None):
        self.asked.append({"text": text, "refs": list(refs or [])})
        return json.dumps(
            {
                "label": self.ai_label,
                "style": "Soft pastel anime cel-shaded style with warm rim light",
                "summary_vi": "Phong cách hoạt hình pastel ấm áp",
                "details": {"palette": "pastel", "lighting": "warm rim"},
            }
        )

    async def generate(self, account_id, prompt, kind, refs, ratio, count, output_dir, cancel):
        self.generated.append({"kind": kind, "prompt": prompt, "refs": list(refs or [])})
        output_dir.mkdir(parents=True, exist_ok=True)
        p = output_dir / f"gen-{time.time_ns()}.png"
        Image.new("RGB", (48, 32), "blue").save(p)
        return [{"path": str(p), "kind": kind, "w": 48, "h": 32}]

    async def integration(self, service, action, payload):
        return {}


def _make_studio_env(tmp_path: Path, *, media=None, ai_label="Anime Pastel"):
    app_paths = paths(tmp_path)
    repo = Repository(app_paths["data"], defaults(app_paths))
    repo.insert("accounts", {"name": "Muse Fixture", "email": "fixture@example.com", "enabled": 1})
    events = []
    providers = StyleFixtureProviders(repo, app_paths, None, media=media, ai_label=ai_label)
    service = StudioService(repo, app_paths, providers, lambda ev, data: events.append((ev, data)))
    return app_paths, repo, providers, service, events


def _make_dummy_video(tmp_path: Path, name="sample.mp4") -> Path:
    video = tmp_path / name
    video.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64)
    return video


def _make_client(tmp_path: Path, *, providers_factory=None):
    factory = providers_factory or (lambda repo, p, emit: StyleFixtureProviders(repo, p, emit))
    app = create_app(tmp_path, testing=True, providers_factory=factory)
    return app


def _req(client: TestClient, method: str, path: str, payload=None):
    r = client.request(method, path, json=payload) if payload is not None else client.request(method, path)
    body = r.json()
    return r.status_code, (body.get("data") if body.get("ok") else body)


# ---------------------------------------------------------------------------
# BUG-04: Sync validation on POST /api/styles
# ---------------------------------------------------------------------------


def test_styles_post_sync_validation(tmp_path):
    app = _make_client(tmp_path)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200

        # 1. Empty source -> 400, no DB record created
        code, body = _req(client, "POST", "/api/styles", {"source": ""})
        assert code == 400
        assert body["code"] == "invalid_source"

        code, body = _req(client, "POST", "/api/styles", {"source": "   "})
        assert code == 400
        assert body["code"] == "invalid_source"

        # 2. Missing local file -> 400
        missing_path = str(tmp_path / "does-not-exist.mp4")
        code, body = _req(client, "POST", "/api/styles", {"source": missing_path})
        assert code == 400
        assert body["code"] == "file_not_found"

        # 3. Invalid URL -> 400
        for bad_url in ("http://", "https://", "http:///only-path", "ftp://example.com/a.mp4"):
            code, body = _req(client, "POST", "/api/styles", {"source": bad_url})
            assert code == 400, f"Expected 400 for {bad_url}, got {code}"

        # Confirm zero style records and zero extra projects created
        code, styles_resp = _req(client, "GET", "/api/styles")
        assert code == 200
        assert styles_resp["styles"] == []


# ---------------------------------------------------------------------------
# BUG-03: POST /api/styles must NOT pollute projects table
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_does_not_pollute_projects_table(tmp_path):
    _, repo, _, service, events = _make_studio_env(tmp_path)
    try:
        projects_before = list(repo.projects())
        video = _make_dummy_video(tmp_path)
        detail = await service.create("styles", {"source": str(video)})
        job = service.jobs.get(("styles", detail["id"]))
        if job:
            await job

        assert repo.projects() == projects_before
        assert detail.get("project_id") is None
        assert not any(ev == "projects" for ev, _ in events)
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-05: Audio-only file returns friendly invalid_media error
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_audio_only_returns_invalid_media(tmp_path):
    audio_only_probe = {"duration": 5.2, "w": 0, "h": 0, "audio": True, "video": False}
    assert not _has_video_stream(audio_only_probe)
    assert not _has_video_stream({"duration": 5.2, "w": 0, "h": 0, "video": True})
    assert _has_video_stream({"duration": 5.2, "w": 720, "h": 1280, "video": True})

    media = StyleFixtureMedia(probe_result=audio_only_probe)
    _, repo, _, service, _ = _make_studio_env(tmp_path, media=media)
    try:
        wav = _make_dummy_video(tmp_path, "voice.wav")
        detail = await service.create("styles", {"source": str(wav)})
        job = service.jobs.get(("styles", detail["id"]))
        if job:
            await job
        after = service.detail("styles", detail["id"])
        assert after["status"] == "error"
        assert "luồng hình ảnh" in after["message"] or "video" in after["message"].lower()
        # ffmpeg must never have been invoked for frame extraction
        assert media.commands == []
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-06: Rename + retry preserves folder path (no orphan folder)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_rename_and_retry_preserves_folder(tmp_path):
    app_paths, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        video = _make_dummy_video(tmp_path)
        detail = await service.create("styles", {"source": str(video), "name": "Tên ban đầu"})
        sid = detail["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        first_detail = service.detail("styles", sid)
        assert first_detail["status"] == "ready"
        folder_before = Path(first_detail["out_dir"])
        assert folder_before.is_dir()

        # Rename the style
        renamed = await service.update("styles", sid, "style", {"name": "Tên mới sau khi sửa"})
        assert renamed["name"] == "Tên mới sau khi sửa"
        assert Path(renamed["out_dir"]) == folder_before

        # Retry analysis
        await service.run("styles", sid, "analyze")
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        retried = service.detail("styles", sid)
        assert retried["status"] == "ready"
        assert Path(retried["out_dir"]) == folder_before
        # Confirm no orphan sibling folder was created under output/Phong cách
        styles_root = app_paths["output"] / "Phong cách"
        folders = [p for p in styles_root.iterdir() if p.is_dir()]
        assert folders == [folder_before]
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-07 & BUG-09: auto_name picks up AI label + progress messages updated
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_auto_name_and_progress_messages(tmp_path):
    _, repo, _, service, events = _make_studio_env(tmp_path, ai_label="Hoạt hình đầu tròn 3D")
    try:
        video = _make_dummy_video(tmp_path)
        # Case 1: Empty name -> auto_name=True -> adopts AI label
        d1 = await service.create("styles", {"source": str(video), "name": ""})
        sid1 = d1["id"]
        if ("styles", sid1) in service.jobs:
            await service.jobs[("styles", sid1)]
        final1 = service.detail("styles", sid1)
        assert final1["status"] == "ready"
        assert final1["name"] == "Hoạt hình đầu tròn 3D"
        assert final1["message"] == "Đã học phong cách thành công"

        # Check BUG-09 progress messages were emitted along the way
        style_msgs = [
            data.get("style", {}).get("message", "")
            for ev, data in events
            if ev == "style" and data.get("style", {}).get("id") == sid1
        ]
        assert any("(1/16)" in m for m in style_msgs)
        assert any("(16/16)" in m for m in style_msgs)
        assert any("lưới" in m for m in style_msgs)
        assert any("Muse" in m for m in style_msgs)

        # Case 2: Explicit name -> auto_name=False -> keeps user name
        d2 = await service.create("styles", {"source": str(video), "name": "Phong cách của tôi"})
        sid2 = d2["id"]
        if ("styles", sid2) in service.jobs:
            await service.jobs[("styles", sid2)]
        final2 = service.detail("styles", sid2)
        assert final2["status"] == "ready"
        assert final2["name"] == "Phong cách của tôi"
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-08: HTTP fallback rejects non-video content-type and wraps 404/network error
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_http_download_content_type_and_errors(tmp_path, monkeypatch):
    # Force HTTP fallback by disabling yt-dlp resolution
    monkeypatch.setattr("gen_mstudio.studios._resolve_yt_dlp", lambda: None)

    class _FakeStreamResp:
        def __init__(self, status_code=200, content_type="video/mp4", chunks=None, exc=None):
            self.status_code = status_code
            self.headers = {"content-type": content_type}
            self._chunks = chunks or []
            self._exc = exc
            self.request = httpx.Request("GET", "https://cdn.example.com/file")

        def raise_for_status(self):
            if self.status_code >= 400:
                raise httpx.HTTPStatusError(
                    f"Client error '{self.status_code} Not Found' for url 'https://cdn.example.com/file' For more information check: https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/{self.status_code}",
                    request=self.request,
                    response=httpx.Response(self.status_code, request=self.request),
                )

        async def aiter_bytes(self):
            for c in self._chunks:
                yield c

        async def __aenter__(self):
            if self._exc is not None:
                raise self._exc
            return self

        async def __aexit__(self, *args):
            return False

    scenario = {}

    class _FakeAsyncClient:
        def __init__(self, **kwargs):
            scenario["client_kwargs"] = kwargs

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method, url):
            return _FakeStreamResp(**scenario["resp"])

    monkeypatch.setattr("gen_mstudio.studios.httpx.AsyncClient", _FakeAsyncClient)

    _, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        # 1. Non-video content-type (image/jpeg)
        scenario["resp"] = {"status_code": 200, "content_type": "image/jpeg"}
        d = await service.create("styles", {"source": "https://cdn.example.com/photo.jpg"})
        if ("styles", d["id"]) in service.jobs:
            await service.jobs[("styles", d["id"])]
        after = service.detail("styles", d["id"])
        assert after["status"] == "error"
        assert "image/jpeg" in after["message"]
        assert scenario["client_kwargs"].get("trust_env") is False

        # 2. HTTP 404 -> clean Vietnamese error, no MDN link
        scenario["resp"] = {"status_code": 404, "content_type": "text/plain"}
        d2 = await service.create("styles", {"source": "https://cdn.example.com/missing.mp4"})
        if ("styles", d2["id"]) in service.jobs:
            await service.jobs[("styles", d2["id"])]
        after2 = service.detail("styles", d2["id"])
        assert after2["status"] == "error"
        assert "HTTP 404" in after2["message"]
        assert "developer.mozilla.org" not in after2["message"]

        # 3. Network error -> clean Vietnamese error
        scenario["resp"] = {"exc": httpx.ConnectError("Connection refused")}
        d3 = await service.create("styles", {"source": "https://cdn.example.com/down.mp4"})
        if ("styles", d3["id"]) in service.jobs:
            await service.jobs[("styles", d3["id"])]
        after3 = service.detail("styles", d3["id"])
        assert after3["status"] == "error"
        assert "Không thể kết nối" in after3["message"]
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-10: grid_samples.jpg portrait centering & aspect handling
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_grid_samples_portrait_and_landscape(tmp_path):
    # Portrait 9:16 video (e.g., 180x320) -> cell 240x384 -> grid 960x1536, centered
    portrait_media = StyleFixtureMedia(frame_size=(180, 320))
    _, repo, _, service, _ = _make_studio_env(tmp_path / "portrait", media=portrait_media)
    try:
        video = _make_dummy_video(tmp_path / "portrait")
        d = await service.create("styles", {"source": str(video)})
        if ("styles", d["id"]) in service.jobs:
            await service.jobs[("styles", d["id"])]
        after = service.detail("styles", d["id"])
        assert after["status"] == "ready"
        grid_path = Path(after["out_dir"]) / "grid_samples.jpg"
        assert grid_path.is_file()
        with Image.open(grid_path) as grid:
            assert grid.size == (4 * 240, 4 * 384)
            # Thumb of (180, 320) inside (240, 384) is (180, 320), centered at ox=30, oy=32.
            # Top-left corner (2, 2) should be dark background (16, 16, 16)
            # Center of first cell (120, 192) should be reddish frame color (~200, 60, 40)
            bg_px = grid.getpixel((2, 2))
            center_px = grid.getpixel((120, 192))
            assert max(bg_px) < 40
            assert center_px[0] > 150
    finally:
        await service.close()
        repo.close()

    # Landscape 16:9 video (320x180) -> cell 384x240 -> grid 1536x960
    landscape_media = StyleFixtureMedia(frame_size=(320, 180))
    _, repo2, _, service2, _ = _make_studio_env(tmp_path / "landscape", media=landscape_media)
    try:
        video2 = _make_dummy_video(tmp_path / "landscape")
        d2 = await service2.create("styles", {"source": str(video2)})
        if ("styles", d2["id"]) in service2.jobs:
            await service2.jobs[("styles", d2["id"])]
        after2 = service2.detail("styles", d2["id"])
        grid_path2 = Path(after2["out_dir"]) / "grid_samples.jpg"
        with Image.open(grid_path2) as grid2:
            assert grid2.size == (4 * 384, 4 * 240)
    finally:
        await service2.close()
        repo2.close()


# ---------------------------------------------------------------------------
# BUG-12: DELETE /api/styles/{sid} cleans up style output folder
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_styles_delete_cleans_up_output_folder(tmp_path):
    _, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        video = _make_dummy_video(tmp_path)
        d = await service.create("styles", {"source": str(video)})
        sid = d["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]
        after = service.detail("styles", sid)
        folder = Path(after["out_dir"])
        assert folder.is_dir()
        assert (folder / "grid_samples.jpg").is_file()

        res = await service.delete("styles", sid)
        assert res == {"deleted": sid, "outputs_preserved": False}
        assert not folder.exists()
        assert repo.entity("styles", sid) is None
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-02: style_ref=True in Studio create_tasks & PATCH task_update
# ---------------------------------------------------------------------------


def test_studio_style_ref_attaches_sample_image(tmp_path):
    app = _make_client(tmp_path)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        services = app.state.services

        # Create a ready style with grid_samples.jpg + sample_01.jpg on disk
        style_dir = services.paths["output"] / "Phong cách" / "0001"
        style_dir.mkdir(parents=True, exist_ok=True)
        grid_img = style_dir / "grid_samples.jpg"
        sample_img = style_dir / "sample_01.jpg"
        Image.new("RGB", (64, 48), (10, 20, 30)).save(grid_img, "JPEG")
        Image.new("RGB", (64, 48), (220, 100, 50)).save(sample_img, "JPEG")

        sid = services.repo.insert(
            "style_library",
            {
                "name": "Pastel Anime",
                "project_id": None,
                "settings": {},
                "data": {
                    "source": str(style_dir / "src.mp4"),
                    "source_kind": "file",
                    "style": "Pastel anime style",
                    "sample_images": [str(grid_img), str(sample_img)],
                    "folder_path": str(style_dir),
                },
                "bible": {},
                "shots": [],
                "cues": [],
                "status": "ready",
                "progress": 100,
                "srt_name": "",
                "message": "Đã học phong cách thành công",
                "created_at": time.time(),
                "updated_at": time.time(),
                "source": str(style_dir / "src.mp4"),
                "source_kind": "file",
            },
        )
        project_id = services.repo.projects()[0]["id"]

        # 1. Image task with style_ref=True attaches deterministic sample ref
        code, tasks = _req(
            client,
            "POST",
            "/api/tasks/bulk",
            {
                "project_id": project_id,
                "type": "image",
                "ratio": "16:9",
                "style": f"lib:{sid}",
                "style_ref": True,
                "items": [{"prompt": "A cat on a roof"}, {"prompt": "A dog in a park"}],
            },
        )
        assert code == 200
        assert len(tasks) == 2
        assert len(tasks[0]["refs"]) == 1
        ref_name = tasks[0]["refs"][0]
        assert ref_name.startswith(f"style_ref_{sid}_")
        assert tasks[1]["refs"] == [ref_name]  # deterministic, deduplicated file
        assert (services.paths["refs"] / ref_name).is_file()

        # 2. Video task with style_ref=True does NOT attach style ref
        code, vid_tasks = _req(
            client,
            "POST",
            "/api/tasks/bulk",
            {
                "project_id": project_id,
                "type": "video",
                "ratio": "16:9",
                "style": f"lib:{sid}",
                "style_ref": True,
                "items": [{"prompt": "A bird flying"}],
            },
        )
        assert code == 200
        assert vid_tasks[0]["refs"] == []

        # 3. Missing style with style_ref=True does NOT crash task creation
        code, missing_tasks = _req(
            client,
            "POST",
            "/api/tasks/bulk",
            {
                "project_id": project_id,
                "type": "image",
                "ratio": "16:9",
                "style": "lib:9999",
                "style_ref": True,
                "items": [{"prompt": "Still works"}],
            },
        )
        assert code == 200
        assert missing_tasks[0]["refs"] == []

        # 4. PATCH /api/tasks/{tid} with style_ref=True also attaches ref
        tid = missing_tasks[0]["id"]
        code, updated = _req(
            client,
            "PATCH",
            f"/api/tasks/{tid}",
            {"style": f"lib:{sid}", "style_ref": True},
        )
        assert code == 200
        assert updated["refs"] == [ref_name]


# ---------------------------------------------------------------------------
# BUG-11: POST /api/styles/{sid}/stop cancels running style analysis cleanly
# ---------------------------------------------------------------------------


def test_styles_stop_endpoint(tmp_path):
    block = asyncio.Event()

    def _factory(repo, app_paths, emit):
        media = StyleFixtureMedia(block_event=block)
        return StyleFixtureProviders(repo, app_paths, emit, media=media)

    app = _make_client(tmp_path, providers_factory=_factory)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        app.state.services.repo.insert("accounts", {"name": "Muse", "email": "a@b.com", "enabled": 1})

        video = _make_dummy_video(tmp_path)
        code, created = _req(client, "POST", "/api/styles", {"source": str(video)})
        assert code == 200
        sid = created["id"]
        assert created["status"] == "working"

        code, stopped = _req(client, "POST", f"/api/styles/{sid}/stop", {})
        assert code == 200
        assert stopped["status"] == "stopped"
        assert ("styles", sid) not in app.state.services.studios.jobs


# ---------------------------------------------------------------------------
# BUG-01: yt-dlp availability and error translation
# ---------------------------------------------------------------------------


def test_yt_dlp_resolved_and_errors_translated():
    cmd = _resolve_yt_dlp()
    assert cmd is not None and len(cmd) >= 1

    login_err = _translate_yt_dlp_error(AppError("ERROR: Sign in to confirm your age", "media_failed", 422))
    assert login_err.code == "video_login_required"
    assert login_err.status == 403

    priv_err = _translate_yt_dlp_error(AppError("ERROR: Private video", "media_failed", 422))
    assert priv_err.code == "video_unavailable"
    assert priv_err.status == 404

    unsup_err = _translate_yt_dlp_error(AppError("ERROR: Unsupported URL: https://x.invalid", "media_failed", 422))
    assert unsup_err.code == "unsupported_url"
    assert unsup_err.status == 400

    size_err = _translate_yt_dlp_error(AppError("File is larger than max-filesize", "media_failed", 422))
    assert size_err.code == "capacity_exceeded"
    assert size_err.status == 413


# ---------------------------------------------------------------------------
# BUG-13: Retry clears stale error field
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_style_retry_clears_stale_error(tmp_path):
    media = StyleFixtureMedia(probe_result={"duration": 5.0, "w": 0, "h": 0, "audio": True, "video": False})
    _, repo, _, service, _ = _make_studio_env(tmp_path, media=media)
    try:
        video = _make_dummy_video(tmp_path)
        detail = await service.create("styles", {"source": str(video), "name": "Stale Error Style"})
        sid = detail["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        failed = service.detail("styles", sid)
        assert failed["status"] == "error"
        assert failed.get("error") is not None
        assert failed["error"]["code"] == "invalid_media"

        # Now make probe succeed and retry
        media.probe_result = None
        working = await service.run("styles", sid, "retry")
        assert working["status"] == "working"
        assert working.get("error") is None

        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        recovered = service.detail("styles", sid)
        assert recovered["status"] == "ready"
        assert recovered["progress"] == 100
        assert recovered.get("error") is None
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-14: ready -> retry -> stop preserves ready state & style_ref
# ---------------------------------------------------------------------------


def test_style_retry_stop_preserves_ready_state_and_style_ref(tmp_path):
    holder = {}

    def _factory(repo, app_paths, emit):
        media = StyleFixtureMedia()
        holder["media"] = media
        return StyleFixtureProviders(repo, app_paths, emit, media=media)

    app = _make_client(tmp_path, providers_factory=_factory)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        services = app.state.services
        services.repo.insert("accounts", {"name": "Muse", "email": "a@b.com", "enabled": 1})
        project_id = services.repo.projects()[0]["id"]

        video = _make_dummy_video(tmp_path)
        code, created = _req(client, "POST", "/api/styles", {"source": str(video), "name": "Keep Ready"})
        assert code == 200
        sid = created["id"]

        # Poll briefly until initial analysis completes
        for _ in range(50):
            code, cur = _req(client, "GET", f"/api/styles/{sid}")
            assert code == 200
            if cur["status"] == "ready":
                break
            time.sleep(0.05)
        assert cur["status"] == "ready"
        assert cur.get("style")

        # Enable blocking on next ffmpeg command so retry stays in-flight
        holder["media"].block_event = asyncio.Event()
        code, retrying = _req(client, "POST", f"/api/styles/{sid}/retry", {})
        assert code == 200
        assert retrying["status"] == "working"
        assert retrying.get("error") is None

        # Stop retry -> must preserve ready state, progress=100, error=None
        code, stopped = _req(client, "POST", f"/api/styles/{sid}/stop", {})
        assert code == 200
        assert stopped["status"] == "ready"
        assert stopped["progress"] == 100
        assert stopped.get("error") is None
        assert "Đã dừng phân tích lại" in stopped["message"]

        # style_ref must still attach a sample image
        code, tasks = _req(
            client,
            "POST",
            "/api/tasks/bulk",
            {
                "project_id": project_id,
                "type": "image",
                "ratio": "16:9",
                "style": f"lib:{sid}",
                "style_ref": True,
                "items": [{"prompt": "A scenic mountain"}],
            },
        )
        assert code == 200
        assert len(tasks[0]["refs"]) == 1
        assert tasks[0]["refs"][0].startswith(f"style_ref_{sid}_")

        # Defense-in-depth: legacy stopped record with non-empty style still resolves style_ref
        services.repo.save_entity("styles", sid, status="stopped")
        resolved = services.ops.resolve_style_ref(f"lib:{sid}")
        assert resolved is not None and resolved.startswith(f"style_ref_{sid}_")


# ---------------------------------------------------------------------------
# BUG-15a: Retry URL style falls back to original URL if cached source.mp4 is missing
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_style_retry_url_fallback_when_cached_file_missing(tmp_path, monkeypatch):
    monkeypatch.setattr("gen_mstudio.studios._resolve_yt_dlp", lambda: None)
    stream_calls = []

    class _FakeVideoResp:
        def __init__(self, url):
            self.status_code = 200
            self.headers = {"content-type": "video/mp4"}
            self._url = url

        def raise_for_status(self):
            pass

        async def aiter_bytes(self):
            yield b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

    class _FakeClient:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method, url):
            stream_calls.append(url)
            return _FakeVideoResp(url)

    monkeypatch.setattr("gen_mstudio.studios.httpx.AsyncClient", _FakeClient)

    _, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        url = "https://cdn.example.com/sample-clip.mp4"
        d = await service.create("styles", {"source": url, "name": "URL Style"})
        sid = d["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        first = service.detail("styles", sid)
        assert first["status"] == "ready"
        assert len(stream_calls) == 1
        cached = Path(first["source_path"])
        assert cached.is_file()

        # Remove cached local file and retry -> must re-download from original URL
        cached.unlink()
        assert not cached.exists()

        await service.run("styles", sid, "retry")
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        second = service.detail("styles", sid)
        assert second["status"] == "ready"
        assert second.get("error") is None
        assert len(stream_calls) == 2
        assert stream_calls[1] == url
        assert Path(second["source_path"]).is_file()
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# BUG-15b: Blank/whitespace-only rename is ignored
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_style_update_ignores_blank_name(tmp_path):
    _, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        video = _make_dummy_video(tmp_path)
        d = await service.create("styles", {"source": str(video), "name": "Phong cách gốc"})
        sid = d["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        # Whitespace-only name must not erase existing name
        updated = await service.update("styles", sid, "style", {"name": "   ", "summary_vi": "Mô tả mới"})
        assert updated["name"] == "Phong cách gốc"
        assert updated["summary_vi"] == "Mô tả mới"

        # Empty string name must also be ignored
        updated2 = await service.update("styles", sid, "style", {"name": ""})
        assert updated2["name"] == "Phong cách gốc"

        # Valid trimmed name updates normally
        updated3 = await service.update("styles", sid, "style", {"name": "  Tên đã sửa  "})
        assert updated3["name"] == "Tên đã sửa"
    finally:
        await service.close()
        repo.close()


# ---------------------------------------------------------------------------
# Giai đoạn 3: Multimodal Vision payloads, Style options/routing & ref_image
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_integrations_multimodal_payloads(tmp_path):
    import base64
    import httpx
    from gen_mstudio.integrations import Integrations

    app_paths = paths(tmp_path / "data")
    repo = Repository(app_paths["data"], defaults(app_paths))
    captured = []

    def _handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append((str(request.url), body))
        url = str(request.url)
        if "generativelanguage.googleapis.com" in url:
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": '{"style":"gemini ok"}'}]}}]},
            )
        if "api.anthropic.com" in url:
            return httpx.Response(
                200,
                json={"content": [{"type": "text", "text": '{"style":"claude ok"}'}]},
            )
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"style":"openai ok"}'}, "finish_reason": "stop"}]},
        )

    grid_img = tmp_path / "grid_samples.jpg"
    sample_1 = tmp_path / "sample_01.jpg"
    sample_2 = tmp_path / "sample_02.jpg"
    clip_mp4 = tmp_path / "sample_motion.mp4"
    Image.new("RGB", (32, 32), (200, 10, 10)).save(grid_img, "JPEG")
    Image.new("RGB", (32, 32), (10, 200, 10)).save(sample_1, "JPEG")
    Image.new("RGB", (32, 32), (10, 10, 200)).save(sample_2, "JPEG")
    clip_bytes = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 128
    clip_mp4.write_bytes(clip_bytes)
    refs = [str(sample_1), str(grid_img), str(sample_2), str(clip_mp4)]
    grid_b64 = base64.b64encode(grid_img.read_bytes()).decode("ascii")

    client = httpx.AsyncClient(transport=httpx.MockTransport(_handler))
    integ = Integrations(repo, app_paths, lambda *a: None, client=client)
    try:
        # 1. Google AI Studio: inline_data with both image/jpeg (grid first) and video/mp4
        res_g = await integ.google_ai_studio(
            "chat", {"text": "Analyze style", "refs": refs, "json_mode": True, "key": "test-gkey"}
        )
        assert "gemini ok" in res_g["content"]
        _, g_body = captured[-1]
        parts = g_body["contents"][0]["parts"]
        inline_parts = [p["inline_data"] for p in parts if "inline_data" in p]
        mimes = [ip["mime_type"] for ip in inline_parts]
        assert "image/jpeg" in mimes
        assert "video/mp4" in mimes
        assert inline_parts[0]["data"] == grid_b64

        # 2. ChatGPT API: image_url data URIs, omits video/mp4
        res_o = await integ.chatgpt_api(
            "chat", {"text": "Analyze style", "refs": refs, "json_mode": True, "key": "sk-test"}
        )
        assert "openai ok" in res_o["content"]
        _, o_body = captured[-1]
        o_content = o_body["messages"][-1]["content"]
        assert isinstance(o_content, list)
        assert o_content[0] == {"type": "text", "text": "Analyze style"}
        o_imgs = [b for b in o_content if b.get("type") == "image_url"]
        assert len(o_imgs) == 3
        assert all(b["image_url"]["url"].startswith("data:image/jpeg;base64,") for b in o_imgs)
        assert all("mp4" not in b["image_url"]["url"] for b in o_imgs)

        # 3. openai_compat (plugin:*): image_url data URIs, omits video/mp4
        res_p = await integ.openai_compat(
            "chat",
            {
                "name": "PluginVision",
                "key": "sk-plug",
                "url": "https://plugin.example.com/v1",
                "model": "vision-1",
                "text": "Analyze style",
                "refs": refs,
                "json_mode": True,
            },
        )
        assert "openai ok" in res_p["content"]
        _, p_body = captured[-1]
        p_content = p_body["messages"][-1]["content"]
        p_imgs = [b for b in p_content if b.get("type") == "image_url"]
        assert len(p_imgs) == 3
        assert all(b["image_url"]["url"].startswith("data:image/jpeg;base64,") for b in p_imgs)

        # 4. Claude API: base64 type="image" blocks, omits video/mp4
        res_c = await integ.claude_api(
            "chat", {"text": "Analyze style", "refs": refs, "key": "sk-ant-test"}
        )
        assert "claude ok" in res_c["content"]
        _, c_body = captured[-1]
        c_content = c_body["messages"][-1]["content"]
        assert isinstance(c_content, list)
        assert c_content[-1] == {"type": "text", "text": "Analyze style"}
        c_imgs = [b for b in c_content if b.get("type") == "image"]
        assert len(c_imgs) == 3
        assert all(
            b["source"]["type"] == "base64" and b["source"]["media_type"] == "image/jpeg"
            for b in c_imgs
        )
        assert c_imgs[0]["source"]["data"] == grid_b64
    finally:
        await client.aclose()
        await integ.close()
        repo.close()


def test_style_options_persist_retry_overrides_and_sample_clip_url(tmp_path):
    def _factory(repo, app_paths, emit):
        return StyleFixtureProviders(repo, app_paths, emit)

    app = _make_client(tmp_path, providers_factory=_factory)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        app.state.services.repo.insert("accounts", {"name": "Muse", "email": "a@b.com", "enabled": 1})

        video = _make_dummy_video(tmp_path)
        code, created = _req(
            client,
            "POST",
            "/api/styles",
            {
                "source": str(video),
                "name": "Custom Options Style",
                "analyze_engine": "muse",
                "analyze_model": "",
                "focus_note": "Warm sunset lighting",
                "sample_frames": 8,
                "clip_sec": 4,
            },
        )
        assert code == 200
        sid = created["id"]

        for _ in range(50):
            code, cur = _req(client, "GET", f"/api/styles/{sid}")
            assert code == 200
            if cur["status"] == "ready":
                break
            time.sleep(0.05)

        assert cur["status"] == "ready"
        assert cur["analyze_engine"] == "muse"
        assert cur["focus_note"] == "Warm sunset lighting"
        assert cur["sample_frames"] == 8
        assert cur["clip_sec"] == 4
        assert len(cur["images"]) == 9  # grid + 8 sample frames
        assert cur.get("sample_clip_url")
        clip_resp = client.get(cur["sample_clip_url"])
        assert clip_resp.status_code == 200

        # Retry with overridden options
        code, retried = _req(
            client,
            "POST",
            f"/api/styles/{sid}/retry",
            {
                "analyze_engine": "muse",
                "analyze_model": "muse-v2",
                "focus_note": "High contrast neon",
                "sample_frames": 6,
                "clip_sec": 3,
            },
        )
        assert code == 200

        for _ in range(50):
            code, cur2 = _req(client, "GET", f"/api/styles/{sid}")
            assert code == 200
            if cur2["status"] == "ready" and not cur2["busy"]:
                break
            time.sleep(0.05)

        assert cur2["status"] == "ready"
        assert cur2["analyze_model"] == "muse-v2"
        assert cur2["focus_note"] == "High contrast neon"
        assert cur2["sample_frames"] == 6
        assert cur2["clip_sec"] == 3
        assert len(cur2["images"]) == 7  # grid + 6 sample frames


@pytest.mark.asyncio
async def test_style_text_only_engine_fails_vision_unsupported(tmp_path):
    _, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        video = _make_dummy_video(tmp_path)
        detail = await service.create(
            "styles",
            {"source": str(video), "name": "DeepSeek Unsupported", "analyze_engine": "deepseek"},
        )
        sid = detail["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        after = service.detail("styles", sid)
        assert after["status"] == "error"
        assert after.get("error") is not None
        assert after["error"]["code"] == "vision_unsupported"
    finally:
        await service.close()
        repo.close()


def test_style_custom_ref_image_chosen_by_resolve_style_ref(tmp_path):
    import hashlib

    app = _make_client(tmp_path)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        services = app.state.services

        style_dir = services.paths["output"] / "Phong cách" / "0001"
        style_dir.mkdir(parents=True, exist_ok=True)
        grid_img = style_dir / "grid_samples.jpg"
        sample_01 = style_dir / "sample_01.jpg"
        sample_05 = style_dir / "sample_05.jpg"
        Image.new("RGB", (64, 48), (10, 10, 10)).save(grid_img, "JPEG")
        Image.new("RGB", (64, 48), (220, 40, 40)).save(sample_01, "JPEG")
        Image.new("RGB", (64, 48), (40, 80, 220)).save(sample_05, "JPEG")

        s01_digest = hashlib.sha256(sample_01.read_bytes()).hexdigest()[:16]
        s05_digest = hashlib.sha256(sample_05.read_bytes()).hexdigest()[:16]
        assert s01_digest != s05_digest

        sid = services.repo.insert(
            "style_library",
            {
                "name": "Custom Ref Picker",
                "project_id": None,
                "settings": {},
                "data": {
                    "source": str(style_dir / "src.mp4"),
                    "source_kind": "file",
                    "style": "Cinematic neon",
                    "sample_images": [str(grid_img), str(sample_01), str(sample_05)],
                    "folder_path": str(style_dir),
                },
                "bible": {},
                "shots": [],
                "cues": [],
                "status": "ready",
                "progress": 100,
                "srt_name": "",
                "message": "Đã học phong cách thành công",
                "created_at": time.time(),
                "updated_at": time.time(),
                "source": str(style_dir / "src.mp4"),
                "source_kind": "file",
            },
        )

        # Default picks sample_01.jpg
        default_ref = services.ops.resolve_style_ref(f"lib:{sid}")
        assert default_ref == f"style_ref_{sid}_{s01_digest}.jpg"

        # Selecting sample_05.jpg via API switches resolve_style_ref to sample_05.jpg
        code, updated = _req(client, "POST", f"/api/styles/{sid}", {"ref_image": "sample_05.jpg"})
        assert code == 200
        assert updated["ref_image"] == "sample_05.jpg"

        chosen_ref = services.ops.resolve_style_ref(f"lib:{sid}")
        assert chosen_ref == f"style_ref_{sid}_{s05_digest}.jpg"
        assert (services.paths["refs"] / chosen_ref).is_file()


# ---------------------------------------------------------------------------
# CLI/ACP Vision refs (Codex, Claude CLI, Antigravity ACP)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_cli_vision_image_refs_and_commands(tmp_path, monkeypatch):
    from gen_mstudio.automation import _select_cli_image_refs, run_cli_text_prompt

    img_dir = tmp_path / "style_frames"
    img_dir.mkdir()
    grid_img = img_dir / "grid_samples.jpg"
    Image.new("RGB", (32, 32), (200, 10, 10)).save(grid_img, "JPEG")
    frames = []
    for i in range(1, 9):
        p = img_dir / f"sample_{i:02d}.jpg"
        Image.new("RGB", (32, 32), (i * 20, 50, 100)).save(p, "JPEG")
        frames.append(p)
    clip_mp4 = img_dir / "sample_motion.mp4"
    clip_mp4.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64)

    raw_refs = [str(frames[0]), str(grid_img), str(clip_mp4), str(tmp_path / "missing.jpg"), *[str(f) for f in frames]]
    selected = _select_cli_image_refs(raw_refs, max_images=6)
    assert len(selected) == 6
    assert selected[0] == grid_img.resolve()
    assert all(p.suffix == ".jpg" for p in selected)

    monkeypatch.setattr("gen_mstudio.automation.resolve_cli", lambda eng, custom="": {"executable": f"/fake/{eng}"})

    stdout_calls = []

    async def _fake_stdout(cmd, *, cwd=None, cancel=None, timeout=300.0):
        stdout_calls.append((cmd, cwd))
        if "-p" in cmd:
            return json.dumps({"result": '{"style":"claude cli ok"}'})
        return '{"style":"codex ok"}'

    acp_calls = []

    async def _fake_acp(cmd, instruction, *, cwd=None, model="", cancel=None, timeout=300.0):
        acp_calls.append((cmd, instruction, cwd, model))
        return {"text": '{"style":"acp ok"}'}

    monkeypatch.setattr("gen_mstudio.automation.Automation._run_cli_stdout", staticmethod(_fake_stdout))
    monkeypatch.setattr("gen_mstudio.automation.run_acp_prompt", _fake_acp)

    work_dir = tmp_path / "work"
    work_dir.mkdir()

    # 1. Codex: -i flags before --output-last-message, --cd img_dir, -m model, no .mp4
    out_codex = await run_cli_text_prompt(
        "codex", "Analyze this style", {}, work_dir=work_dir, model_override="gpt-6.2-sol", image_refs=raw_refs
    )
    assert "codex ok" in out_codex
    cmd_codex, cwd_codex = stdout_calls[-1]
    assert cwd_codex == img_dir.resolve()
    assert "--cd" in cmd_codex and cmd_codex[cmd_codex.index("--cd") + 1] == str(img_dir.resolve())
    assert "-m" in cmd_codex and cmd_codex[cmd_codex.index("-m") + 1] == "gpt-6.2-sol"
    i_indices = [idx for idx, tok in enumerate(cmd_codex) if tok == "-i"]
    assert len(i_indices) == 6
    out_flag_idx = cmd_codex.index("--output-last-message")
    assert all(idx < out_flag_idx for idx in i_indices)
    attached_paths = [cmd_codex[idx + 1] for idx in i_indices]
    assert attached_paths[0] == str(grid_img.resolve())
    assert all(not p.endswith(".mp4") for p in attached_paths)

    # 2. Claude CLI: --add-dir img_dir + image note in -p instruction, no .mp4
    out_claude = await run_cli_text_prompt(
        "claude_cli", "Analyze this style", {}, work_dir=work_dir, model_override="claude-sonnet-4-5", image_refs=raw_refs
    )
    assert "claude cli ok" in out_claude
    cmd_claude, _ = stdout_calls[-1]
    assert "--add-dir" in cmd_claude and cmd_claude[cmd_claude.index("--add-dir") + 1] == str(img_dir.resolve())
    prompt_arg = cmd_claude[cmd_claude.index("-p") + 1]
    assert str(grid_img.resolve()) in prompt_arg
    assert "sample_motion.mp4" not in prompt_arg

    # 3. Antigravity ACP: cwd == img_dir, model forwarded, exact image paths in instruction
    out_acp = await run_cli_text_prompt(
        "antigravity_acp", "Analyze this style", {}, work_dir=work_dir, model_override="gemini-3", image_refs=raw_refs
    )
    assert "acp ok" in out_acp
    _, acp_inst, acp_cwd, acp_model = acp_calls[-1]
    assert acp_cwd == img_dir.resolve()
    assert acp_model == "gemini-3"
    assert str(grid_img.resolve()) in acp_inst
    assert "sample_motion.mp4" not in acp_inst


@pytest.mark.asyncio
async def test_style_routes_cli_vision_engine_codex_with_image_refs(tmp_path, monkeypatch):
    cli_calls = []

    async def _fake_run_cli(engine, instruction, settings, *, work_dir, model_override="", image_refs=None, cancel=None, timeout=300.0):
        cli_calls.append({"engine": engine, "model_override": model_override, "image_refs": list(image_refs or [])})
        return json.dumps({
            "label": "Codex Vision Style",
            "style": "High contrast cinematic lighting with rich shadows",
            "summary_vi": "Phong cách điện ảnh tương phản cao.",
            "details": {"palette": ["obsidian", "amber"]},
        })

    monkeypatch.setattr("gen_mstudio.automation.run_cli_text_prompt", _fake_run_cli)

    _, repo, _, service, _ = _make_studio_env(tmp_path)
    try:
        video = _make_dummy_video(tmp_path)
        detail = await service.create(
            "styles",
            {
                "source": str(video),
                "name": "",
                "analyze_engine": "codex",
                "analyze_model": "gpt-6.2-sol",
                "sample_frames": 6,
            },
        )
        sid = detail["id"]
        if ("styles", sid) in service.jobs:
            await service.jobs[("styles", sid)]

        after = service.detail("styles", sid)
        assert after["status"] == "ready"
        assert after["name"] == "Codex Vision Style"
        assert after["analyze_engine"] == "codex"
        assert after["analyze_model"] == "gpt-6.2-sol"
        assert after["analyze_engine_label"] == "Codex"
        assert len(cli_calls) == 1
        assert cli_calls[0]["engine"] == "codex"
        assert cli_calls[0]["model_override"] == "gpt-6.2-sol"
        assert any(Path(p).name == "grid_samples.jpg" for p in cli_calls[0]["image_refs"])
    finally:
        await service.close()
        repo.close()
