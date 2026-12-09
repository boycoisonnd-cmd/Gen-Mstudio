import asyncio
import io
import time
from pathlib import Path

from PIL import Image
import pytest
from starlette.testclient import TestClient

from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.server import create_app


class FixtureProviders:
    """Explicit controlled test fixture, never selected by production startup."""
    def __init__(self, repo, paths, emit):
        self.repo, self.paths, self.emit = repo, paths, emit
        self.media = MediaService(paths)
        self.open_browsers, self.busy_ops = [], {}
        self.calls = {}

    async def start(self):
        pass

    async def close(self):
        await self.media.close()

    async def generate(self, account_id, prompt, kind, refs, ratio, count, output_dir, cancel):
        self.calls[prompt] = self.calls.get(prompt, 0) + 1
        if prompt == "retry once" and self.calls[prompt] == 1:
            raise AppError("Controlled media timeout", "muse_media_timeout", 504)
        if prompt == "wait forever":
            await asyncio.Event().wait()
        output = []
        for n in range(1 if prompt == 'partial count' else count):
            p = output_dir / f"fixture-{time.time_ns()}-{n}.png"
            Image.new("RGB", (48, 32), "red").save(p)
            output.append({"path": str(p), "kind": "image", "w": 48, "h": 32})
            self.repo.insert("gen_log", {"account_id": account_id, "kind": kind, "n": 1, "ts": time.time()})
        return output

    async def account_action(self, aid, action, **payload):
        raise AppError("Browser test không mở tài khoản thật", "fixture_browser_disabled", 409)

    async def integration(self, service, action, payload):
        raise AppError("Network intentionally unavailable in controlled test", "fixture_offline", 503)


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path, testing=True, providers_factory=FixtureProviders)
    with TestClient(app) as c:
        c.headers["X-Muse-Request"] = "1"
        assert c.get("/").status_code == 200
        yield c


def request(client, method, path, payload=None):
    response = client.request(method, path, json=payload) if payload is not None else client.request(method, path)
    data = response.json()
    assert data.get("ok"), (path, data)
    return data.get("data")


def test_local_session_and_origin(tmp_path):
    app = create_app(tmp_path, testing=True, providers_factory=FixtureProviders)
    with TestClient(app) as c:
        assert c.get("/api/state").status_code == 401
        assert c.get("/api/state", headers={"Host": "evil.example"}).status_code == 403
        c.get("/")
        assert c.post("/api/projects", json={"name": "bad"}).status_code == 403
        assert c.post("/api/projects", json={}, headers={"X-Muse-Request": "1", "Origin": "https://evil.example"}).status_code == 403
        assert c.post("/api/session", headers={"X-Muse-Session": app.state.services.token}).status_code == 200


def test_shell_settings_project_and_atomic_tasks(client):
    state = request(client, "GET", "/api/state")
    assert state["license"]["license_type"] == "local"
    assert "key" not in state["license"]
    project = request(client, "POST", "/api/projects", {"name": "Dự án thử"})
    request(client, "POST", "/api/settings", {"deepseek_key": "test-secret", "total_threads": 3})
    assert "test-secret" not in client.get("/api/state").text
    bad = client.post("/api/tasks/bulk", json={"project_id": project["id"], "items": [{"prompt": "valid"}, {"prompt": ""}]})
    assert bad.status_code == 400
    assert request(client, "GET", f"/api/tasks?project_id={project['id']}") == []
    tasks = request(client, "POST", "/api/tasks/bulk", {"project_id": project["id"], "items": [{"prompt": "Mèo"}, {"prompt": "Chó"}], "run": False})
    assert len(tasks) == 2 and all(t["status"] == "draft" for t in tasks)
    changed = request(client, "PATCH", f"/api/tasks/{tasks[0]['id']}", {"prompt": "Mèo trắng", "count": 2})
    assert changed["count"] == 2


def test_reference_upload_and_i2v_preview_is_read_only(client):
    project = request(client, "POST", "/api/projects", {"name": "Ảnh"})
    image = io.BytesIO()
    Image.new("RGB", (16, 16), "blue").save(image, "JPEG")
    uploaded = client.post("/api/refs?name=cat.not-image", content=image.getvalue(), headers={"content-type": "application/octet-stream"}).json()["data"]
    assert uploaded["file"].endswith(".png")
    assert client.get(uploaded["url"]).headers["content-type"].startswith("image/")
    payload = {"project_id": project["id"], "refs": [{"file": uploaded["file"], "name": "cat1.jpg"}], "text": "A cat"}
    preview = request(client, "POST", "/api/tasks/image-to-video/preview", payload)
    assert preview["count"] == 1
    assert request(client, "GET", f"/api/tasks?project_id={project['id']}") == []
    result = request(client, "POST", "/api/tasks/image-to-video", payload)
    assert result[0]["refs"] == [uploaded["file"]]
    assert client.post("/api/refs", content=b"not image").status_code == 400
    assert client.get("/files?p=/etc/passwd").status_code == 403


def test_generation_publication_and_library_delete(client):
    project = request(client, "POST", "/api/projects", {"name": "Thực thi"})
    request(client, "POST", "/api/accounts", {"name": "Fixture", "img_threads": 1, "vid_threads": 1})
    task = request(client, "POST", "/api/tasks/bulk", {"project_id": project["id"], "items": [{"prompt": "fixture"}], "run": True})[0]
    for _ in range(150):
        values = request(client, "GET", f"/api/tasks?project_id={project['id']}")
        if values[0]["status"] in {"done", "error"}:
            break
        time.sleep(.02)
    assert values[0]["status"] == "done", values
    output = Path(values[0]["outputs"][0]["path"])
    assert output.is_file()
    lib = request(client, "GET", "/api/library")
    assert len(lib) == 1 and lib[0]["task_id"] == task["id"]
    deleted = request(client, "DELETE", "/api/library", {"task_id": task["id"], "path": str(output)})
    assert deleted["count"] == 1 and not output.exists()
    assert request(client, "GET", f"/api/tasks?project_id={project['id']}")[0]["prompt"] == "fixture"


def test_all_studio_panels_create_and_reopen(client):
    for kind in ["srt", "film", "aff", "series", "dub", "styles"]:
        response = client.get("/api/" + kind)
        assert response.status_code == 200, (kind, response.text)
        assert response.json()["ok"]
    for kind, payload in [("srt", {"name": "Cue", "srt": "1\n00:00:00,000 --> 00:00:02,000\nXin chào"}),
                          ("film", {"name": "Phim", "settings": {"idea": "Mèo đi chơi"}}),
                          ("aff", {"name": "Sản phẩm", "product": {"title": "Bình nước"}}),
                          ("series", {"name": "Bộ phim", "settings": {"idea": "Một chuyến đi", "episodes": 2}})]:
        made = request(client, "POST", "/api/" + kind, payload)
        value = request(client, "GET", f"/api/{kind}/{made['id']}")
        assert value["id"] == made["id"] and value["name"] == payload["name"]


def test_mcp_named_schema_validation_and_shared_use_cases(client):
    meta = request(client, "POST", "/api/mcp", {"enabled": True})
    headers = {"Authorization": "Bearer " + meta["token"]}
    def rpc(method, params=None, mid=1):
        return client.post("/mcp", headers=headers, json={"jsonrpc": "2.0", "id": mid, "method": method, "params": params or {}}).json()
    assert "serverInfo" in rpc("initialize")["result"]
    catalog = rpc("tools/list")["result"]["tools"]
    assert len(catalog) == 49
    invalid = rpc("tools/call", {"name": "project_create", "arguments": {"unknown": 3}})
    assert invalid["error"]["code"] == -32602
    made = rpc("tools/call", {"name": "project_create", "arguments": {"name": "MCP project"}})["result"]
    assert not made["isError"]
    assert any(p["name"] == "MCP project" for p in request(client, "GET", "/api/state")["projects"])
    batch = client.post("/mcp", headers=headers, json=[{"jsonrpc": "2.0", "method": "notifications/initialized"}, {"jsonrpc": "2.0", "id": 2, "method": "ping"}])
    assert batch.status_code == 200 and len(batch.json()) == 1
    assert client.post("/mcp", json={}).status_code == 401


def test_frontend_bulk_queue_thread_capacity_and_mcp_rotation(client):
    request(client, "PUT", "/api/settings", {"queue_paused_film": True, "queue_paused_aff": True})
    for kind, key, values in [("film", "ideas", ["Chuyến đi trong rừng", "Một ngày bình yên"]),
                               ("aff", "links", ["https://shopee.vn/test-i.123.456"] )]:
        result = request(client, "POST", f"/api/{kind}/bulk", {key: values, "settings": {"link": ""}})
        assert len(result["created"]) == len(values)
        assert {p["id"] for p in result["created"]} == {i["sid"] for i in result["queue"]["items"]}
        if kind == "aff":
            assert result["created"][0]["settings"]["link"] == values[0]
    capacity = request(client, "POST", "/api/srt/threads", {"img_threads": 1, "vid_threads": 1})
    assert "slots" in capacity and "vid_slots" in capacity
    before = request(client, "POST", "/api/mcp", {"enabled": True})
    after = request(client, "POST", "/api/mcp", {"rotate": True})
    assert before["token"] != after["token"]
    assert "claude mcp add" in after["claude"] and "--bearer-token-env-var" in after["codex"]


def test_recoverable_generation_retry_persists_attempts_and_selected_name(client):
    request(client, "POST", "/api/accounts", {"text": "local@example.invalid"})
    project = request(client, "GET", "/api/state")["projects"][0]
    made = request(client, "POST", "/api/tasks/bulk", {"project_id": project["id"], "run": True,
                   "items": [{"prompt": "retry once", "name": "My selected name"}]})[0]
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        row = next(t for t in request(client, "GET", "/api/tasks") if t["id"] == made["id"])
        if row["status"] in {"done", "error"}:
            break
        time.sleep(.02)
    assert row["status"] == "done" and row["attempts"] == 2
    assert Path(row["outputs"][0]["path"]).name.startswith("My selected name_")


def test_changing_output_directory_keeps_existing_authorized_results_readable(client, tmp_path):
    first, second = tmp_path / "first", tmp_path / "second"
    request(client, "PUT", "/api/settings", {"output_dir": str(first)})
    old = first / "caller-result.txt"
    old.write_text("existing result")
    request(client, "PUT", "/api/settings", {"output_dir": str(second)})
    response = client.get("/files", params={"p": str(old)})
    assert response.status_code == 200 and response.text == "existing result"
    assert client.get("/files", params={"p": str(tmp_path / "foreign.txt")}).status_code == 403


def test_partial_result_is_preserved_and_reported_instead_of_marked_done(client):
    request(client, 'POST', '/api/accounts', {'name': 'Controlled count fixture'})
    project = request(client, 'GET', '/api/state')['projects'][0]
    made = request(client, 'POST', '/api/tasks/bulk', {'project_id': project['id'], 'run': True, 'count': 2,
                    'items': [{'prompt': 'partial count'}]})[0]
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        row = next(t for t in request(client, 'GET', '/api/tasks') if t['id'] == made['id'])
        if row['status'] == 'error':
            break
        time.sleep(.01)
    assert row['status'] == 'error' and '1/2' in row['error']
    assert len(row['outputs']) == 1 and Path(row['outputs'][0]['path']).is_file()
    assert len(request(client, 'GET', '/api/library')) == 1


def test_tasks_action_retry_errors_and_renumber_with_empty_ids_and_project_id(client):
    p1 = request(client, "POST", "/api/projects", {"name": "Project 1"})
    p2 = request(client, "POST", "/api/projects", {"name": "Project 2"})
    t1 = request(client, "POST", "/api/tasks/bulk", {"project_id": p1["id"], "run": False,
                 "items": [{"prompt": "A"}, {"prompt": "B"}, {"prompt": "C"}]})
    t2 = request(client, "POST", "/api/tasks/bulk", {"project_id": p2["id"], "run": False,
                 "items": [{"prompt": "Other project error"}]})
    repo = client.app.state.services.repo
    repo.update("tasks", t1[0]["id"], status="error", error="boom", stt=10)
    repo.update("tasks", t1[1]["id"], status="done", stt=30)
    repo.update("tasks", t1[2]["id"], status="error", error="boom2", stt=20)
    repo.update("tasks", t2[0]["id"], status="error", error="other", stt=5)

    # 1. retry_errors with ids=[] & project_id=p1 retries ONLY errored tasks in p1
    retried = request(client, "POST", "/api/tasks/action", {"action": "retry_errors", "ids": [], "project_id": p1["id"]})
    assert retried["count"] == 2
    by_id = {t["id"]: t for t in request(client, "GET", f"/api/tasks?project_id={p1['id']}")}
    assert by_id[t1[0]["id"]]["status"] == "queued"
    assert by_id[t1[1]["id"]]["status"] == "done"
    assert by_id[t1[2]["id"]]["status"] == "queued"
    other = request(client, "GET", f"/api/tasks?project_id={p2['id']}")[0]
    assert other["status"] == "error"

    # 2. renumber with ids=[] & project_id=p1 renumbers tasks 1..N ordered by (stt, id)
    renumbered = request(client, "POST", "/api/tasks/action", {"action": "renumber", "ids": [], "project_id": p1["id"]})
    assert renumbered["count"] == 3
    ordered = request(client, "GET", f"/api/tasks?project_id={p1['id']}")
    assert [t["stt"] for t in ordered] == [1, 2, 3]
    assert [t["id"] for t in ordered] == [t1[0]["id"], t1[2]["id"], t1[1]["id"]]
    # p2 untouched
    assert request(client, "GET", f"/api/tasks?project_id={p2['id']}")[0]["stt"] == 5


def test_open_output_dir_and_project_folder(client, monkeypatch):
    from gen_mstudio.server import Dispatcher

    opened = []

    async def fake_open_os(self, target, reveal=False):
        opened.append((Path(target), reveal))

    monkeypatch.setattr(Dispatcher, "open_os", fake_open_os)
    project = request(client, "POST", "/api/projects", {"name": "Open Test"})

    res_out = request(client, "POST", "/api/open", {"output_dir": True})
    assert Path(res_out["opened"]).is_dir()
    assert opened[-1] == (Path(res_out["opened"]), False)

    res_proj = request(client, "POST", "/api/open", {"project": project["id"]})
    proj_dir = Path(res_proj["opened"])
    assert proj_dir.is_dir() and proj_dir.name == "Open Test"
    assert opened[-1] == (proj_dir, False)


def test_state_projects_include_task_count_and_logs_include_t_and_ts(client):
    project = request(client, "POST", "/api/projects", {"name": "Counted"})
    request(client, "POST", "/api/tasks/bulk", {"project_id": project["id"], "run": False,
            "items": [{"prompt": "One"}, {"prompt": "Two"}]})
    state = request(client, "GET", "/api/state")
    assert state["refs_dir"].endswith(("/", "\\"))
    found = next(p for p in state["projects"] if p["id"] == project["id"])
    assert found["task_count"] == 2 and found["tasks"] == 2
    assert state["logs"]
    for entry in state["logs"]:
        assert isinstance(entry.get("t"), (int, float))
        assert isinstance(entry.get("ts"), (int, float))


def test_task_patch_supports_type_and_requeue(client):
    project = request(client, "POST", "/api/projects", {"name": "Patchable"})
    task = request(client, "POST", "/api/tasks/bulk", {"project_id": project["id"], "run": False,
                   "items": [{"prompt": "Initial"}]})[0]
    assert task["type"] == "image" and task["status"] == "draft"
    updated = request(client, "PATCH", f"/api/tasks/{task['id']}", {"type": "video", "requeue": True})
    assert updated["type"] == "video" and updated["status"] == "queued"


def _make_wav_bytes() -> bytes:
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(8000)
        wf.writeframes(b"\x00\x00" * 800)
    return buf.getvalue()


def test_studio_audio_upload_delete_respects_kind_and_validates(client):
    srt = request(client, "POST", "/api/srt", {"name": "Audio SRT", "srt": "1\n00:00:00,000 --> 00:00:02,000\nXin chào"})
    sid = srt["id"]
    wav = _make_wav_bytes()
    headers = {"content-type": "application/octet-stream"}

    # Upload voice and music
    up_voice = client.post(f"/api/srt/{sid}/audio?kind=voice&name=voice.wav", content=wav, headers=headers)
    assert up_voice.status_code == 200 and up_voice.json()["ok"]
    up_music = client.post(f"/api/srt/{sid}/audio?kind=music&name=music.wav", content=wav, headers=headers)
    assert up_music.status_code == 200 and up_music.json()["ok"]

    detail = request(client, "GET", f"/api/srt/{sid}")
    assert detail["settings"]["voice"] and detail["settings"]["voice_name"] == "voice.wav"
    assert detail["settings"]["music"] and detail["settings"]["music_name"] == "music.wav"
    saved_music_path = detail["settings"]["music"]

    # DELETE ?kind=voice clears ONLY voice/voice_name, preserving music/music_name
    del_voice = request(client, "DELETE", f"/api/srt/{sid}/audio?kind=voice")
    assert del_voice["settings"]["voice"] == ""
    assert del_voice["settings"]["voice_name"] == ""
    assert del_voice["settings"]["music"] == saved_music_path
    assert del_voice["settings"]["music_name"] == "music.wav"

    # DELETE ?kind=music clears music/music_name
    del_music = request(client, "DELETE", f"/api/srt/{sid}/audio?kind=music")
    assert del_music["settings"]["music"] == ""
    assert del_music["settings"]["music_name"] == ""

    # Invalid kind on POST and DELETE returns 400
    bad_post = client.post(f"/api/srt/{sid}/audio?kind=invalid&name=voice.wav", content=wav, headers=headers)
    assert bad_post.status_code == 400
    bad_del = client.delete(f"/api/srt/{sid}/audio?kind=invalid")
    assert bad_del.status_code == 400
