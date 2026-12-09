import asyncio
import json
import logging
from pathlib import Path
import sys

import httpx
import pytest

from gen_mstudio import __main__ as cli_main
from gen_mstudio import file_picker
from gen_mstudio.file_picker import FilePicker
from gen_mstudio.server import create_app
from test_http import FixtureProviders


def _fake_worker_cmd(script_body: str, result_path: Path) -> list[str]:
    return [sys.executable, "-c", script_body, str(result_path)]


def test_concurrent_dub_pick_coalesces_without_runtime_error(tmp_path, monkeypatch):
    sample_video = tmp_path / "demo-clip.mp4"
    sample_video.write_bytes(b"\x00\x00\x00\x18ftypmp42")
    spawn_count = 0

    def fake_worker_command(kind: str, title: str, result_path: Path) -> list[str]:
        nonlocal spawn_count
        spawn_count += 1
        assert kind == "video"
        assert title == "Chọn video"
        code = (
            "import json, pathlib, sys, time; "
            "time.sleep(0.25); "
            f"pathlib.Path(sys.argv[1]).write_text(json.dumps({{'ok': True, 'path': {str(sample_video)!r}}}), encoding='utf-8')"
        )
        return _fake_worker_cmd(code, result_path)

    monkeypatch.setattr(file_picker, "worker_command", fake_worker_command)
    monkeypatch.setattr(file_picker, "has_interactive_windows_desktop", lambda: True)
    monkeypatch.setattr(file_picker, "focus_process_windows", lambda pid: True)
    if sys.platform == "darwin":
        monkeypatch.setattr(file_picker.sys, "platform", "win32")

    async def run():
        app = create_app(tmp_path / "data", testing=True, providers_factory=FixtureProviders)
        await app.state.services.start()
        try:
            token = app.state.services.token
            headers = {"Cookie": f"muse_session={token}", "X-Muse-Request": "1"}
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8790",
            ) as client:
                responses = await asyncio.gather(
                    client.post("/api/dub/pick", json={}, headers=headers),
                    client.post("/api/dub/pick", json={}, headers=headers),
                    client.post("/api/dub/pick", json={}, headers=headers),
                )
                for resp in responses:
                    assert resp.status_code == 200, resp.text
                    body = resp.json()
                    assert body["ok"] is True
                    assert body["data"]["path"] == str(sample_video)

                assert spawn_count == 1
                # Confirm picked file is approved and can create a dubbing project
                created = await client.post(
                    "/api/dub",
                    json={"name": "Demo Dub", "path": str(sample_video), "settings": {"targets": ["en"], "src_lang": "vi"}},
                    headers=headers,
                )
                assert created.status_code == 200, created.text
                dub_data = created.json()["data"]
                assert dub_data["src_exists"] is True
                assert dub_data["video_name"] == "demo-clip.mp4"
        finally:
            await app.state.services.close()

    asyncio.run(run())


def test_different_picker_mode_returns_409_picker_busy(tmp_path, monkeypatch):
    def slow_worker_command(kind: str, title: str, result_path: Path) -> list[str]:
        code = (
            "import json, pathlib, sys, time; "
            "time.sleep(0.45); "
            "pathlib.Path(sys.argv[1]).write_text(json.dumps({'ok': True, 'path': ''}), encoding='utf-8')"
        )
        return _fake_worker_cmd(code, result_path)

    monkeypatch.setattr(file_picker, "worker_command", slow_worker_command)
    monkeypatch.setattr(file_picker, "has_interactive_windows_desktop", lambda: True)
    monkeypatch.setattr(file_picker, "focus_process_windows", lambda pid: True)
    if sys.platform == "darwin":
        monkeypatch.setattr(file_picker.sys, "platform", "win32")

    async def run():
        app = create_app(tmp_path / "data", testing=True, providers_factory=FixtureProviders)
        await app.state.services.start()
        try:
            token = app.state.services.token
            headers = {"Cookie": f"muse_session={token}", "X-Muse-Request": "1"}
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8790",
            ) as client:
                first = asyncio.create_task(client.post("/api/dub/pick", json={}, headers=headers))
                await asyncio.sleep(0.1)
                conflict = await client.post("/api/pick_folder", json={}, headers=headers)
                assert conflict.status_code == 409
                assert conflict.json()["code"] == "picker_busy"
                res1 = await first
                assert res1.status_code == 200
                assert res1.json()["data"]["path"] == ""
        finally:
            await app.state.services.close()

    asyncio.run(run())


def test_cancelled_pick_terminates_child_subprocess(monkeypatch):
    def hanging_worker_command(kind: str, title: str, result_path: Path) -> list[str]:
        return _fake_worker_cmd("import time; time.sleep(30)", result_path)

    monkeypatch.setattr(file_picker, "worker_command", hanging_worker_command)
    monkeypatch.setattr(file_picker, "has_interactive_windows_desktop", lambda: True)
    if sys.platform == "darwin":
        monkeypatch.setattr(file_picker.sys, "platform", "win32")

    async def run():
        picker = FilePicker()
        task = asyncio.create_task(picker.pick(video=True, title="Chọn video"))
        for _ in range(50):
            if picker._active_proc is not None:
                break
            await asyncio.sleep(0.02)
        proc = picker._active_proc
        assert proc is not None and proc.returncode is None

        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert proc.returncode is not None
        assert picker._active_task is None

    asyncio.run(run())


def test_pick_worker_cli_entry_and_win32_fallback(tmp_path, monkeypatch):
    result_file = tmp_path / "picked.json"
    monkeypatch.setattr(file_picker.sys, "platform", "win32")
    monkeypatch.setattr(file_picker, "_set_dpi_aware", lambda: None)

    def broken_tk(kind: str, title: str) -> str:
        raise RuntimeError("Tcl/Tk missing in frozen bundle")

    monkeypatch.setattr(file_picker, "_pick_with_tk", broken_tk)
    monkeypatch.setattr(file_picker, "_pick_windows_native", lambda kind, title: f"C:/Videos/{kind}.mp4")
    monkeypatch.setattr(sys, "argv", ["gen-mstudio", "--pick-dialog", "video", "Chọn video", str(result_file)])

    cli_main.main()
    payload = json.loads(result_file.read_text(encoding="utf-8"))
    assert payload == {"ok": True, "path": "C:/Videos/video.mp4"}


def test_non_interactive_desktop_returns_503_immediately(tmp_path, monkeypatch):
    monkeypatch.setattr(file_picker.sys, "platform", "win32")
    monkeypatch.setattr(file_picker, "has_interactive_windows_desktop", lambda: False)

    async def run():
        app = create_app(tmp_path / "data", testing=True, providers_factory=FixtureProviders)
        await app.state.services.start()
        try:
            token = app.state.services.token
            headers = {"Cookie": f"muse_session={token}", "X-Muse-Request": "1"}
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8790",
            ) as client:
                resp = await client.post("/api/dub/pick", json={}, headers=headers)
                assert resp.status_code == 503
                body = resp.json()
                assert body["ok"] is False
                assert body["code"] == "file_picker_unavailable"
        finally:
            await app.state.services.close()

    asyncio.run(run())


def test_unexpected_error_logs_traceback_and_reason(tmp_path, monkeypatch, caplog):
    async def explode(self, *, folder=False, video=False, title="Chọn file"):
        raise RuntimeError("synthetic boom")

    monkeypatch.setattr(FilePicker, "pick", explode)

    async def run():
        app = create_app(tmp_path / "data", testing=True, providers_factory=FixtureProviders)
        await app.state.services.start()
        try:
            token = app.state.services.token
            headers = {"Cookie": f"muse_session={token}", "X-Muse-Request": "1"}
            with caplog.at_level(logging.ERROR, logger="gen_mstudio"):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
                    base_url="http://127.0.0.1:8790",
                ) as client:
                    resp = await client.post("/api/dub/pick", json={}, headers=headers)
                    assert resp.status_code == 500
                    assert resp.json()["code"] == "internal_error"

            assert any("Unhandled error at /api/dub/pick" in rec.message and rec.exc_info for rec in caplog.records)
            assert any("RuntimeError: synthetic boom" in item["msg"] for item in app.state.services.bus.logs)
        finally:
            await app.state.services.close()

    asyncio.run(run())
