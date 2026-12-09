import json
import time
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.server import create_app


FAKE_VOICES = [
    {"id": "vi_north_female_1", "name": "Minh Anh", "gender": "female", "accent": "Vietnamese", "tone": "Warm", "lang": "vi", "description": "Giọng nữ miền Bắc ấm áp"},
    {"id": "vi_south_male_1", "name": "Quốc Bảo", "gender": "male", "accent": "Vietnamese", "tone": "Narrative", "lang": "vi", "description": "Giọng nam miền Nam kể chuyện"},
    {"id": "en_us_female_1", "name": "Clara", "gender": "female", "accent": "American", "tone": "Calm", "lang": "en", "description": "Calm American narrator"},
]


class FakeVoiceCatalog:
    def get_voice(self, vid):
        return next((v for v in FAKE_VOICES if v["id"] == vid), None)


class FakeMCPProviders:
    def __init__(self, repo, paths, emit):
        self.repo, self.paths, self.emit = repo, paths, emit
        self.media = MediaService(paths)
        self.muse_voices = FakeVoiceCatalog()
        self.open_browsers, self.busy_ops = [], {}
        self.account_actions = []

    async def start(self):
        pass

    async def close(self):
        await self.media.close()

    async def account_action(self, aid, action, **payload):
        self.account_actions.append((aid, action))
        return {"account_id": aid, "action": action, "ok": True}

    async def integration(self, service, action, payload):
        if service == "muse_voices" and action == "status":
            return {"ready": True, "count": len(FAKE_VOICES), "fetched_at": 1700000000}
        if service == "muse_voices" and action == "voices":
            return {"voices": list(FAKE_VOICES), "total": len(FAKE_VOICES), "filters": {"langs": ["vi", "en"]}, "fetched_at": 1700000000}
        raise AppError(f"Unsupported fake integration {service}/{action}", "fixture_offline", 503)

    async def tts(self, text, voice, output_path, language="vi", **kwargs):
        p = Path(output_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        # Valid ID3v2 MP3 header bytes so audio_extension() recognizes it as .mp3
        p.write_bytes(b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x00" * 16)
        return {"path": str(p), "paid": False}


@pytest.fixture
def mcp_env(tmp_path):
    app = create_app(tmp_path, testing=True, providers_factory=FakeMCPProviders)
    with TestClient(app) as client:
        client.headers["X-Muse-Request"] = "1"
        assert client.get("/").status_code == 200
        meta = client.post("/api/mcp", json={"enabled": True}).json()["data"]
        headers = {"Authorization": "Bearer " + meta["token"]}

        def call(tool_name, arguments=None, mid=1):
            resp = client.post(
                "/mcp",
                headers=headers,
                json={"jsonrpc": "2.0", "id": mid, "method": "tools/call", "params": {"name": tool_name, "arguments": arguments or {}}},
            )
            assert resp.status_code == 200
            body = resp.json()
            assert "result" in body, body
            return body["result"]

        yield client, app.state.services, call, meta


def test_mcp_catalog_singleton_and_status(mcp_env):
    _, services, call, meta = mcp_env
    assert meta["tools"] == 49
    assert len(services.mcp.tools) == 49

    status = call("muse_status")
    assert not status["isError"]
    data = status["structuredContent"]
    assert data["studio_jobs"] == []
    assert data["voices"]["count"] == 3


def test_mcp_voice_list_sample_and_create(mcp_env):
    _, services, call, _ = mcp_env
    services.repo.set_settings({"voicetube_favorites": ["vi_south_male_1"]})

    vi_list = call("voice_list", {"lang": "vi"})["structuredContent"]
    assert vi_list["matched"] == 2
    assert len(vi_list["voices"]) == 2

    fav_list = call("voice_list", {"favorites_only": True})["structuredContent"]
    assert [v["id"] for v in fav_list["voices"]] == ["vi_south_male_1"]

    sample1 = call("voice_sample", {"voice": "vi_north_female_1", "lang": "vi"})["structuredContent"]
    assert sample1["url"].startswith("/files?p=")
    assert sample1["path"] and Path(sample1["path"]).is_file()

    sample2 = call("voice_sample", {"voice": "vi_north_female_1", "lang": "vi"})["structuredContent"]
    assert sample2["cached"] is True

    # Single voice shortcut (auto project_id, auto voice_name lookup)
    single = call("voice_create", {
        "text": "Xin chào mọi người đến với Gen-Mstudio.",
        "voice": "vi_north_female_1",
        "name": "Intro",
        "run": False,
    })["structuredContent"]
    task = single["task"]
    assert task["type"] == "audio"
    assert task["voice"] == "vi_north_female_1"
    assert task["voice_name"] == "Minh Anh"
    assert task["status"] == "draft"
    cfg = json.loads(task["style"].split("audio:", 1)[1])
    assert cfg["mode"] == "single"

    # Podcast 2-speaker shortcut
    podcast = call("voice_create", {
        "text": "A: Xin chào\nB: Chào bạn",
        "voice": "vi_north_female_1",
        "voice2": "vi_south_male_1",
        "audio_mode": "podcast",
        "pause_ms": 600,
        "run": False,
    })["structuredContent"]
    ptask = podcast["task"]
    pcfg = json.loads(ptask["style"].split("audio:", 1)[1])
    assert pcfg["mode"] == "podcast"
    assert pcfg["voice2"] == "vi_south_male_1"
    assert pcfg["voice2_name"] == "Quốc Bảo"
    assert pcfg["pause_ms"] == 600

    # Podcast without voice2 returns AppError as MCP tool error
    bad_pod = call("voice_create", {"text": "A: Hi\nB: Yo", "voice": "vi_north_female_1", "audio_mode": "podcast", "run": False})
    assert bad_pod["isError"] is True


def test_mcp_tasks_add_audio_filter_and_retry_errors_bugfix(mcp_env):
    _, services, call, _ = mcp_env
    proj = call("project_create", {"name": "Audio Batch"})["structuredContent"]
    pid = proj["id"]

    added = call("tasks_add", {
        "project_id": pid,
        "type": "audio",
        "voice": "vi_north_female_1",
        "prompts": ["Đoạn một", "Đoạn hai"],
        "run": False,
    })["structuredContent"]
    assert len(added["tasks"]) == 2
    assert all(t["type"] == "audio" and t["voice_name"] == "Minh Anh" for t in added["tasks"])

    # Also add an image task to verify type filter
    call("tasks_add", {"project_id": pid, "type": "image", "prompts": ["A cat"], "run": False})
    only_audio = call("tasks_list", {"project_id": pid, "type": "audio"})["structuredContent"]
    assert only_audio["total"] == 2

    # Mark first audio task as error, leave second as draft
    t_err, t_draft = added["tasks"][0]["id"], added["tasks"][1]["id"]
    services.repo.update("tasks", t_err, status="error", error="timeout")

    # retry_errors without ids must ONLY requeue the error task, not draft tasks
    call("tasks_action", {"action": "retry_errors", "project_id": pid})
    assert services.repo.task(t_err)["status"] == "queued"
    assert services.repo.task(t_draft)["status"] == "draft"


def test_mcp_accounts_action_single_account(mcp_env):
    client, services, call, _ = mcp_env
    client.post("/api/accounts", json={"name": "Acc 1"})
    client.post("/api/accounts", json={"name": "Acc 2"})
    accounts = services.repo.accounts()
    assert len(accounts) == 2

    res = call("accounts_action", {"action": "check_cookie", "account_id": accounts[1]["id"]})["structuredContent"]
    assert len(res["results"]) == 1
    assert res["results"][0]["account_id"] == accounts[1]["id"]


def test_mcp_dub_workflow_tools(mcp_env, tmp_path):
    _, services, call, _ = mcp_env
    video = tmp_path / "sample.mp4"
    video.write_bytes(b"fake-mp4-bytes")

    created = call("dub_create", {
        "name": "Video Dub Test",
        "path": str(video),
        "settings": {"src_lang": "vi", "targets": ["en", "ja"]},
    })["structuredContent"]
    did = created["id"]
    assert created["src_exists"] is True

    listed = call("dub_list")["structuredContent"]
    assert any(row["id"] == did for row in listed["projects"])

    # Seed one line so dub_update_line and dub_get(lines=False) can be tested
    services.repo.update("dub_projects", did, data={
        **(services.repo.entity("dub", did) or {}),
        "lines": [{"id": 1, "speaker": "S1", "start": 0.0, "end": 2.5, "text": "Xin chào", "tr": {"en": "Hello"}}],
    })
    compact = call("dub_get", {"id": did, "lines": False})["structuredContent"]
    assert "lines" not in compact

    updated_settings = call("dub_update_settings", {"id": did, "settings": {"bg_volume": 0.25}})["structuredContent"]
    assert updated_settings["settings"]["bg_volume"] == 0.25

    casted = call("dub_update_cast", {"id": did, "lang": "en", "speaker": "S1", "voice": "en_us_female_1"})["structuredContent"]
    assert casted["cast"]["en"]["S1"]["id"] == "en_us_female_1"
    assert casted["cast"]["en"]["S1"]["name"] == "Clara"

    lined = call("dub_update_line", {"id": did, "line_id": 1, "patch": {"tr": {"ja": "こんにちは"}}})["structuredContent"]
    assert lined["lines"][0]["tr"]["ja"] == "こんにちは"

    stopped = call("dub_stop", {"id": did})["structuredContent"]
    assert stopped["id"] == did


def test_mcp_library_merge_and_style_tools(mcp_env, tmp_path):
    _, services, call, _ = mcp_env
    proj = call("project_create", {"name": "Lib Proj"})["structuredContent"]
    pid = proj["id"]

    # Seed a completed audio task output so library_list returns it
    mp3 = services.paths["output"] / "voice_demo.mp3"
    mp3.parent.mkdir(parents=True, exist_ok=True)
    mp3.write_bytes(b"ID3" + b"\x00" * 32)
    tid = services.repo.insert("tasks", {
        "project_id": pid, "stt": 1, "name": "Voice 1", "type": "audio", "prompt": "Hello",
        "ratio": "16:9", "count": 1, "refs": [], "status": "done", "progress": 100,
        "message": "Xong", "outputs": [{"path": str(mp3), "kind": "audio"}],
        "attempts": 1, "created_at": time.time(), "updated_at": time.time(), "finished_at": time.time(),
        "style": 'audio:{"mode":"single"}', "voice": "vi_north_female_1", "voice_name": "Minh Anh",
    })
    assert tid > 0

    lib = call("library_list", {"project_id": pid, "type": "audio"})["structuredContent"]
    assert lib["total"] == 1
    assert lib["items"][0]["kind"] == "audio"

    mstat = call("merge_status")["structuredContent"]
    assert mstat["job"] is None

    # merge_start with < 2 video clips returns AppError cleanly
    merr = call("merge_start", {"project_id": pid})
    assert merr["isError"] is True

    # style_get and style_stop
    sid = services.repo.insert("style_library", {
        "name": "Cyberpunk", "project_id": None, "settings": {}, "data": {"source": "https://example.com/v.mp4", "source_kind": "url"},
        "bible": {}, "shots": [], "cues": [], "status": "ready", "progress": 100,
        "srt_name": "", "message": "Sẵn sàng", "created_at": time.time(), "updated_at": time.time(),
        "source": "https://example.com/v.mp4", "source_kind": "url",
    })
    got = call("style_get", {"id": sid})["structuredContent"]
    assert got["name"] == "Cyberpunk"
    stopped = call("style_stop", {"id": sid})["structuredContent"]
    assert stopped["id"] == sid
