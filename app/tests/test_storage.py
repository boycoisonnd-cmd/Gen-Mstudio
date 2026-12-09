import json
import os
from pathlib import Path
import sqlite3

import pytest

from gen_mstudio.errors import AppError
from gen_mstudio.storage import KIND_TABLES, Repository


@pytest.fixture
def repository(tmp_path):
    with Repository(tmp_path, {"ui_language": "vi", "total_threads": 2, "deepseek_key": ""}) as repo:
        yield repo


def make_task(project, **extra):
    return {"project_id": project, "stt": 1, "name": "Cảnh rừng", "type": "image",
            "prompt": "Rừng xanh 🌳", "refs": [{"file": "nhân vật.png"}], "outputs": [], **extra}


def test_persistent_crud_preserves_json_inputs_and_recovers_interrupted_task(tmp_path):
    repo = Repository(tmp_path, {"ui_language": "vi"})
    project = repo.insert("projects", {"name": "Dự án 👩", "out_dir": "/exact/input path"})
    task = repo.insert("tasks", make_task(project, status="running"))
    output = {"path": "/exact/output/file.png", "kind": "image", "sha256": "source digest"}
    repo.update("tasks", task, outputs=[output])
    assert repo.task(task)["refs"] == [{"file": "nhân vật.png"}]
    assert repo.task(task)["outputs"] == [output]
    repo.close()
    with Repository(tmp_path, {"ui_language": "en"}) as reopened:
        row = reopened.task(task)
        assert row["prompt"] == "Rừng xanh 🌳"
        assert row["status"] == "stopped"
        assert row["outputs"] == [output]
        assert reopened.settings()["ui_language"] == "vi"
        assert reopened.tasks(project)[0]["id"] == task
        assert next(p for p in reopened.projects() if p["id"] == project)["out_dir"] == "/exact/input path"


def test_credentials_encrypted_at_rest_and_allowlisted_at_public_boundary(repository):
    repo = repository
    proxy = repo.insert("proxies", {"name": "Proxy 1", "host": "proxy.example", "port": 8080,
                                    "username": "private-user", "password": "private-password",
                                    "raw": "http://private-user:private-password@proxy.example:8080"})
    account = repo.insert("accounts", {"name": "Tài khoản", "email": "owner@example.com",
                                       "password": "actual password", "proxy_id": proxy,
                                       "profile_path": "/caller/private/profile", "cookies": [{"name": "session", "value": "private"}]})
    repo.set_settings({"deepseek_key": "actual-api-key", "user_document": "public data containing token and secret words"})
    raw = repo.one("SELECT * FROM accounts WHERE id=?", (account,))
    assert raw["password"].startswith("vnh1:") and "actual password" not in raw["password"]
    assert repo.account(account)["password"] == "actual password"
    assert json.loads(repo.account(account)["cookies"])[0]["value"] == "private"
    public = repo.account(account, public=True)
    assert public["has_password"] is True and public["proxy_label"] == "Proxy 1"
    assert not {"password", "cookies", "profile_path", "viewer_id"} & public.keys()
    public_proxy = repo.proxy(proxy, public=True)
    assert public_proxy["has_password"] is True
    assert not {"raw", "username", "password"} & public_proxy.keys()
    assert repo.proxy(proxy)["raw"].startswith("http://private-user")
    assert repo.settings()["deepseek_key"] == "actual-api-key"
    assert "deepseek_key" not in repo.public_settings()
    assert repo.public_settings()["user_document"] == "public data containing token and secret words"
    assert repo.one("SELECT value FROM settings WHERE key='deepseek_key'")["value"].startswith("vnh1:")


def test_account_usage_distinguishes_local_days_from_rolling_window(repository, monkeypatch):
    from datetime import datetime, timedelta
    from gen_mstudio import storage

    now = datetime(2026, 11, 23, 12)
    monkeypatch.setattr(storage.time, "time", lambda: now.timestamp())
    aid = repository.insert("accounts", {"name": "One"})
    other = repository.insert("accounts", {"name": "Other"})
    for account, hours, kind, count in [(aid, 1, "video", 2), (aid, 23, "video", 3),
                                        (aid, 49, "image", 4), (aid, 24 * 8, "video", 99),
                                        (other, 1, "video", 70)]:
        repository.insert("gen_log", {"account_id": account, "kind": kind, "n": count,
                                      "ts": (now - timedelta(hours=hours)).timestamp()})
    usage = repository.account(aid, public=True)["usage"]
    assert usage["today"] == {"video": 2, "image": 0}
    assert usage["h24"] == {"video": 5, "image": 0}
    assert len(usage["days"]) == 7
    assert usage["days"][0]["date"] == "2026-11-23"
    assert usage["days"][2]["image"] == 4
    assert sum(d["video"] for d in usage["days"]) == 5


def test_credential_key_survives_restart_and_is_private(tmp_path):
    with Repository(tmp_path, {}) as repo:
        aid = repo.insert("accounts", {"name": "A", "password": "preserved"})
    if os.name != "nt":
        assert (tmp_path / ".credentials.key").stat().st_mode & 0o777 == 0o600
    with Repository(tmp_path, {}) as repo:
        assert repo.account(aid)["password"] == "preserved"


def test_additive_migration_creates_consistent_backup_and_is_idempotent(tmp_path):
    path = tmp_path / "muse_studio.db"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT NOT NULL,created_at REAL)")
        db.execute("INSERT INTO projects VALUES(7, 'Legacy project', 123)")
    with Repository(tmp_path, {}) as repo:
        assert repo.one("SELECT name FROM projects WHERE id=7")["name"] == "Legacy project"
        assert "out_dir" in repo.one("SELECT * FROM projects WHERE id=7")
    backups = list((tmp_path / "backups").glob("*.sqlite3"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("SELECT name FROM projects WHERE id=7").fetchone() == ("Legacy project",)
        assert [row[1] for row in backup.execute("PRAGMA table_info(projects)")] == ["id", "name", "created_at"]
    with Repository(tmp_path, {}) as repo:
        assert len(repo.projects()) == 1
    assert list((tmp_path / "backups").glob("*.sqlite3")) == backups


def test_bulk_write_is_atomic_on_invalid_column_or_constraint(repository):
    repo = repository
    before = len(repo.projects())
    with pytest.raises(AppError) as failure:
        repo.insert_many("projects", [{"name": "First"}, {"name": "Second", "x);DROP TABLE tasks;--": "bad"}])
    assert failure.value.code == "unknown_column"
    assert len(repo.projects()) == before
    with pytest.raises(AppError):
        repo.insert_many("projects", [{"name": "First"}, {"name": None}])
    assert len(repo.projects()) == before
    assert repo.all("SELECT name FROM sqlite_master WHERE name='tasks'")
    with pytest.raises(AppError) as failure:
        repo.delete('projects; DROP TABLE tasks; --', 1)
    assert failure.value.code == "unknown_table"


def test_invalid_stored_json_is_actionable_and_never_silently_replaced(repository):
    repo = repository
    project = repo.projects()[0]["id"]
    task = repo.insert("tasks", make_task(project))
    repo.run("UPDATE tasks SET refs=? WHERE id=?", ("{broken", task))
    with pytest.raises(AppError) as failure:
        repo.task(task)
    assert failure.value.code == "stored_json_invalid"
    assert failure.value.details == {"table": "tasks", "field": "refs", "id": task}
    assert repo.one("SELECT refs FROM tasks WHERE id=?", (task,))["refs"] == "{broken"
    with pytest.raises(AppError):
        repo.update("tasks", task, outputs={"wrong": "shape"})


@pytest.mark.parametrize("kind", list(KIND_TABLES))
def test_studio_entities_preserve_row_identity_and_workflow_data(repository, kind):
    repo = repository
    sid = repo.insert(KIND_TABLES[kind], {"name": "Test", "settings": {"ratio": "9:16"},
                                       "data": {"id": "spoof", "status": "fake", "idea": "Hello"},
                                       "bible": {"characters": [{"id": "c1", "name": "A"}]},
                                       "shots": [{"id": 1, "prompt": "Hello"}], "cues": [], "status": "new"})
    item = repo.entity(kind, sid)
    assert item["id"] == sid and item["status"] == "new"
    assert item["idea"] == "Hello" and item["settings"]["ratio"] == "9:16"
    assert item["characters"][0]["id"] == "c1" and item["shot_list"][0]["id"] == 1
    changed = repo.save_entity(kind, sid, progress=25, story_text="New text", data={"cast": {"c1": "voice"}})
    assert changed["progress"] == 25 and changed["story_text"] == "New text"
    assert changed["cast"] == {"c1": "voice"}
    assert repo.entities(kind)[0]["id"] == sid
    repo.delete(KIND_TABLES[kind], sid)
    assert repo.entity(kind, sid) is None


def test_settings_update_is_atomic_for_unserializable_values(repository):
    repo = repository
    repo.set_settings({"ui_language": "vi"})
    with pytest.raises(AppError):
        repo.set_settings({"ui_language": "en", "bad": float("nan")})
    assert repo.settings()["ui_language"] == "vi"


def test_lost_credential_key_reports_failure_without_overwriting_ciphertext(tmp_path):
    with Repository(tmp_path, {}) as repo:
        account = repo.insert("accounts", {"name": "A", "password": "preserved"})
        original = repo.one("SELECT password FROM accounts WHERE id=?", (account,))["password"]
    (tmp_path / ".credentials.key").write_bytes(b"invalid key")
    with pytest.raises(AppError) as failure:
        Repository(tmp_path, {})
    assert failure.value.code == "credential_store_unavailable"
    with sqlite3.connect(tmp_path / "muse_studio.db") as db:
        assert db.execute("SELECT password FROM accounts WHERE id=?", (account,)).fetchone()[0] == original


def test_closed_repository_has_explicit_lifecycle_error(tmp_path):
    repo = Repository(tmp_path, {})
    repo.close()
    repo.close()
    with pytest.raises(AppError) as failure:
        repo.projects()
    assert failure.value.code == "database_closed"


def test_missing_key_does_not_generate_a_replacement_for_encrypted_database(tmp_path):
    with Repository(tmp_path, {}) as repo:
        repo.set_settings({"deepseek_key": "existing credential"})
    key = tmp_path / ".credentials.key"
    key.unlink()
    with pytest.raises(AppError) as failure:
        Repository(tmp_path, {})
    assert failure.value.code == "credential_store_unavailable"
    assert not key.exists()
