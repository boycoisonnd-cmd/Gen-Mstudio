import asyncio
import time
from types import SimpleNamespace

from gen_mstudio import config
from gen_mstudio.engine import Engine
from gen_mstudio.events import EventBus
from gen_mstudio.storage import Repository


async def test_cancel_before_coroutine_starts_releases_slot_and_persists_stop(tmp_path):
    paths = config.paths(tmp_path)
    repo = Repository(paths["data"], config.defaults(paths))
    bus = EventBus()
    bus.start()
    provider = SimpleNamespace(open_browsers=[], busy_ops={}, held_accounts=[])
    engine = Engine(repo, paths, provider, bus)
    project = repo.projects()[0]
    tid = repo.insert("tasks", {"project_id": project["id"], "prompt": "not executed", "type": "image", "status": "queued", "stt": 1})
    worker = asyncio.create_task(engine._work(tid, 1, asyncio.Event()))
    engine.jobs[tid] = worker, asyncio.Event(), 1, "image"
    await engine.stop_tasks([tid])
    assert worker.cancelled()
    assert repo.task(tid)["status"] == "stopped"
    assert engine.status()["running"] == 0
    repo.close()


def test_login_profile_hold_excludes_account_from_dispatch(tmp_path):
    paths = config.paths(tmp_path)
    repo = Repository(paths["data"], config.defaults(paths))
    aid = repo.insert("accounts", {"email": "local@example.invalid", "enabled": True, "img_threads": 2, "vid_threads": 1})
    provider = SimpleNamespace(open_browsers=[aid], busy_ops={}, held_accounts=[aid])
    engine = Engine(repo, paths, provider, EventBus())
    assert engine._account("image", repo.settings()) is None
    assert engine.status()["held_accounts"] == [aid]
    provider.held_accounts.clear()
    assert engine._account("image", repo.settings()) == aid
    repo.close()


def test_daily_video_setting_warns_without_blocking_and_only_combined_quota_blocks(tmp_path):
    paths = config.paths(tmp_path)
    repo = Repository(paths["data"], config.defaults(paths))
    aid = repo.insert("accounts", {"email": "budget@example.invalid", "enabled": True, "img_threads": 1, "vid_threads": 2})
    repo.set_settings({"daily_video_limit": 2, "quota_stop_percent": 90})
    repo.insert("gen_log", {"account_id": aid, "kind": "video", "n": 1, "ts": time.time() - 23 * 3600})
    repo.insert("gen_log", {"account_id": aid, "kind": "video", "n": 100, "ts": time.time() - 25 * 3600})
    provider = SimpleNamespace(open_browsers=[], busy_ops={}, held_accounts=[])
    engine = Engine(repo, paths, provider, EventBus())
    assert engine._account("video", repo.settings(), 2) == aid
    assert engine._account("video", repo.settings(), 1) == aid
    project = repo.projects()[0]
    tid = repo.insert("tasks", {"project_id": project["id"], "prompt": "reserved", "type": "video", "count": 1, "status": "running", "stt": 1})
    engine.jobs[tid] = None, None, aid, "video"
    assert engine._account("video", repo.settings(), 1) == aid
    engine.jobs.clear()
    repo.update("accounts", aid, quota_percent=95)
    assert engine._account("image", repo.settings()) == aid
    repo.update("accounts", aid, weekly_percent=95, topup_percent=95)
    assert engine._account("image", repo.settings()) is None
    repo.update("accounts", aid, quota_percent=None, topup_percent=20)
    assert engine._account("image", repo.settings()) == aid
    engine.last_used[aid] = time.monotonic()
    assert engine._account("image", repo.settings()) is None
    repo.close()
