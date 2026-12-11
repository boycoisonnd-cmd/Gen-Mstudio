"""SQLite ownership, durable application facts and explicit public projections.

This module is a new implementation. It reads normalized schema resources, never
imports the recovered target, and only mutates this application's own database.
"""
from __future__ import annotations

from contextlib import contextmanager
import copy
from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from typing import Any, Iterator
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken

from .config import load_resource
from .errors import AppError


KIND_TABLES = {
    "srt": "srt_projects", "film": "film_projects", "aff": "aff_projects",
    "series": "film_series", "dub": "dub_projects", "styles": "style_library",
}
TABLES = {
    "projects", "tasks", "accounts", "proxies", "settings", "merges", "gen_log",
    "auto_runs", "market_items", "market_kv", "studio_queue", *KIND_TABLES.values(),
}
# These fields are owned credential contracts, not a heuristic based on names.
SECRET_SETTINGS = frozenset({
    "deepseek_key", "voicetube_key", "shopee_secret", "market_password", "market_cookie",
    "market_session", "mcp_token", "recipe_auth", "license_key",
    "claude_api_key", "chatgpt_api_key", "google_ai_key", "grok_api_key", "acp_token", "plugin_secrets",
})
SECRET_COLUMNS = {"accounts": {"password", "cookies"}, "proxies": {"username", "password", "raw"},
                  "market_items": {"prompt"}}
JSON_FIELDS = {
    "tasks": {"refs": list, "outputs": list}, "merges": {"task_ids": list},
    **{table: {"settings": dict, "data": dict, "bible": dict, "shots": list, "cues": list,
               "run_stats": dict, "auto_plan": dict} for table in KIND_TABLES.values()},
}
JSON_FIELDS["style_library"].update(details=dict, images=list)
COMMON_STUDIO_COLUMNS = {
    "project_id": "INTEGER", "srt_name": "TEXT", "video_path": "TEXT", "merge_id": "INTEGER",
    "settings": "TEXT DEFAULT '{}'", "data": "TEXT DEFAULT '{}'", "bible": "TEXT DEFAULT '{}'",
    "shots": "TEXT DEFAULT '[]'", "cues": "TEXT DEFAULT '[]'", "run_stats": "TEXT DEFAULT '{}'",
    "auto_plan": "TEXT DEFAULT '{}'", "status": "TEXT DEFAULT 'new'", "progress": "REAL DEFAULT 0",
    "message": "TEXT DEFAULT ''", "account_id": "INTEGER", "created_at": "REAL", "updated_at": "REAL",
}
ADDITIONAL_COLUMNS = {
    "projects": {"out_dir": "TEXT"}, "tasks": {"style": "TEXT DEFAULT ''", "voice": "TEXT DEFAULT ''", "voice_name": "TEXT DEFAULT ''"},
    "auto_runs": {"style": "TEXT DEFAULT ''", "settings": "TEXT DEFAULT '{}'", "data": "TEXT DEFAULT '{}'"},
    "accounts": {
        "profile_path": "TEXT", "cookies": "TEXT DEFAULT ''", "weekly_percent": "REAL", "weekly_reset_at": "TEXT",
        "topup_left": "REAL", "topup_total": "REAL", "topup_percent": "REAL", "vid_rest_until": "REAL",
        "img_rest_until": "REAL", "vid_probe": "REAL", "img_probe": "REAL", "rest_note": "TEXT DEFAULT ''",
        "held": "INTEGER DEFAULT 0",
    },
    "proxies": {"meta_country": "TEXT DEFAULT ''", "meta_locale": "TEXT DEFAULT ''"},
    **{table: dict(COMMON_STUDIO_COLUMNS) for table in KIND_TABLES.values()},
}
ADDITIONAL_COLUMNS["film_projects"].update(series_id="INTEGER", episode="INTEGER")
ACCOUNT_PUBLIC = frozenset({
    "id", "stt", "name", "email", "note", "enabled", "img_threads", "vid_threads", "proxy_id",
    "cookie_status", "cookie_count", "cookie_checked_at", "quota_percent", "quota_reset", "quota_text",
    "quota_checked_at", "quota_exhausted", "stats_done", "stats_error", "created_at", "weekly_percent",
    "weekly_reset_at", "topup_left", "topup_total", "topup_percent", "vid_rest_until", "img_rest_until",
    "vid_probe", "img_probe", "rest_note", "held",
})
PROXY_PUBLIC = frozenset({
    "id", "name", "scheme", "host", "port", "status", "ip", "latency_ms", "checked_at",
    "meta_country", "meta_locale",
})


def _json(value: Any) -> str:
    try:
        return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    except (TypeError, ValueError) as exc:
        raise AppError("Dữ liệu không thể lưu dưới dạng JSON", "invalid_json_value", details={"reason": str(exc)}) from exc


def _decoded(value: Any, shape: type, table: str, field: str, row_id: Any) -> Any:
    if value is None or value == "":
        return shape()
    if isinstance(value, shape):
        return copy.deepcopy(value)
    try:
        result = json.loads(value)
    except (TypeError, ValueError) as exc:
        raise AppError(f"Dữ liệu lưu bị lỗi JSON ở {table}.{field}", "stored_json_invalid", 500,
                       {"table": table, "field": field, "id": row_id}) from exc
    if not isinstance(result, shape):
        raise AppError(f"Kiểu dữ liệu lưu không đúng ở {table}.{field}", "stored_json_invalid", 500,
                       {"table": table, "field": field, "id": row_id, "expected": shape.__name__})
    return result


class Repository:
    def __init__(self, data_dir: Path, defaults: dict):
        self.root = Path(data_dir).expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root / "muse_studio.db"
        self.path = self.db_path
        self._lock = threading.RLock()
        self._closed = False
        self.defaults = copy.deepcopy(defaults)
        self._fernet = self._load_key()
        existed = self.db_path.exists() and self.db_path.stat().st_size > 0
        try:
            self._conn = sqlite3.connect(self.db_path, timeout=5, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row
            self._conn.execute("PRAGMA busy_timeout=5000")
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._conn.execute("PRAGMA secure_delete=ON")
            self._columns: dict[str, set[str]] = {}
            self._prepare_schema(existed)
            with self.transaction():
                for key, value in self.defaults.items():
                    if self._conn.execute("SELECT 1 FROM settings WHERE key=?", (key,)).fetchone() is None:
                        self._write_setting(key, value)
                if not self._conn.execute("SELECT 1 FROM projects LIMIT 1").fetchone():
                    self._conn.execute("INSERT INTO projects(name,created_at) VALUES(?,?)", ("Mặc định", time.time()))
                # A previous worker cannot still be running after this repository starts.
                self._conn.execute("UPDATE tasks SET status='stopped', message=?, updated_at=? WHERE status='running'",
                                   ("Ứng dụng đã tắt; chọn Chạy tiếp để tiếp tục", time.time()))
                self._conn.execute("UPDATE accounts SET cookie_status='unknown' WHERE cookie_status='checking'")
                self._migrate_plaintext_credentials()
            try:
                os.chmod(self.db_path, 0o600)
            except OSError:
                pass  # Windows ACL inheritance is platform-owned.
        except (sqlite3.Error, OSError) as exc:
            if hasattr(self, "_conn"):
                self._conn.close()
            raise AppError("Không mở được cơ sở dữ liệu ứng dụng", "database_unavailable", 500,
                           {"path": str(self.db_path), "reason": str(exc)}) from exc
        except BaseException:
            if hasattr(self, "_conn"):
                self._conn.close()
            raise

    def _load_key(self) -> Fernet:
        key_path = self.root / ".credentials.key"
        try:
            if not key_path.exists() and self.db_path.exists() and self.db_path.stat().st_size:
                # Replacing a missing key would strand the persisted ciphertext. A legacy
                # plaintext DB can receive its first key, but an encrypted DB must recover it.
                try:
                    with sqlite3.connect(self.db_path.as_uri() + "?mode=ro", uri=True) as existing:
                        for table, candidates in {**SECRET_COLUMNS, "settings": {"value"}}.items():
                            columns = {row[1] for row in existing.execute(f'PRAGMA table_info("{table}")')}
                            for column in candidates & columns:
                                if existing.execute(f'SELECT 1 FROM "{table}" WHERE "{column}" LIKE ? LIMIT 1', ("vnh1:%",)).fetchone():
                                    raise AppError("Thiếu khóa bảo vệ credential; khôi phục file .credentials.key từ bản sao lưu",
                                                   "credential_store_unavailable", 500, {"path": str(key_path)})
                except sqlite3.Error as exc:
                    raise AppError("Không kiểm tra được kho credential trong cơ sở dữ liệu", "database_unavailable", 500) from exc
            try:
                descriptor = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                key = key_path.read_bytes()
            else:
                key = Fernet.generate_key()
                with os.fdopen(descriptor, "wb") as file:
                    file.write(key)
                    file.flush()
                    os.fsync(file.fileno())
            return Fernet(key)
        except (OSError, ValueError, TypeError) as exc:
            raise AppError("Không đọc được khóa bảo vệ thông tin đăng nhập; giữ nguyên dữ liệu để khôi phục",
                           "credential_store_unavailable", 500, {"path": str(key_path)}) from exc

    def _seal(self, value: Any) -> str:
        if value is None or value == "":
            return ""
        if not isinstance(value, str):
            value = _json(value)
        return "vnh1:" + self._fernet.encrypt(value.encode("utf-8")).decode("ascii")

    def _open(self, value: Any) -> str:
        if value is None or value == "":
            return ""
        if not isinstance(value, str):
            raise AppError("Dữ liệu credential có kiểu không đúng", "credential_store_invalid", 500)
        if not value.startswith("vnh1:"):
            return value  # Legacy plaintext is converted at its owning startup boundary.
        try:
            return self._fernet.decrypt(value[5:].encode("ascii")).decode("utf-8")
        except (InvalidToken, UnicodeError, ValueError) as exc:
            raise AppError("Không giải mã được thông tin đăng nhập; không ghi đè dữ liệu đã lưu",
                           "credential_store_unavailable", 500) from exc

    def _prepare_schema(self, existed: bool) -> None:
        schema = load_resource("data-model.json")["statements"]
        definitions: dict[str, dict[str, str]] = {}
        create_sql: dict[str, str] = {}
        for statement in schema:
            table = statement.get("table")
            if statement.get("kind") == "create-table" and table in TABLES:
                definitions[table] = {c["name"]: c["raw_definition"] for c in statement["columns"]}
                create_sql[table] = statement["sql"]
        if set(create_sql) != TABLES:
            raise AppError("Bộ schema ứng dụng bị thiếu bảng", "schema_resource_invalid", 500,
                           {"missing": sorted(TABLES - set(create_sql))})
        existing = {row[0] for row in self._conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        changes = not TABLES.issubset(existing)
        for table in TABLES & existing:
            actual = {row["name"] for row in self._conn.execute(f'PRAGMA table_info("{table}")')}
            expected = set(definitions[table]) | set(ADDITIONAL_COLUMNS.get(table, {}))
            if "id" in expected and "id" not in actual:
                raise AppError(f"Bảng {table} thiếu khóa id; cần khôi phục dữ liệu trước khi tiếp tục",
                               "schema_incompatible", 500, {"table": table})
            changes = changes or not expected.issubset(actual)
        if existed and changes:
            backup_dir = self.root / "backups"
            backup_dir.mkdir(exist_ok=True)
            backup = backup_dir / f"before-schema-{time.time_ns()}.sqlite3"
            with sqlite3.connect(backup) as dest:
                self._conn.backup(dest)
            os.chmod(backup, 0o600)
        with self.transaction():
            for table, sql in create_sql.items():
                self._conn.execute(sql)
                actual = {row["name"] for row in self._conn.execute(f'PRAGMA table_info("{table}")')}
                for column, definition in definitions[table].items():
                    if column not in actual:
                        # Existing populated tables cannot acquire NOT NULL without a default.
                        definition = re.sub(r"\bNOT\s+NULL\b", "", definition, flags=re.I)
                        if re.search(r"\b(?:PRIMARY\s+KEY|UNIQUE)\b", definition, re.I):
                            raise AppError(f"Không thể tự thêm khóa {table}.{column}", "schema_incompatible", 500)
                        self._conn.execute(f'ALTER TABLE "{table}" ADD COLUMN {definition}')
                actual = {row["name"] for row in self._conn.execute(f'PRAGMA table_info("{table}")')}
                for column, definition in ADDITIONAL_COLUMNS.get(table, {}).items():
                    if column not in actual:
                        self._conn.execute(f'ALTER TABLE "{table}" ADD COLUMN "{column}" {definition}')
                self._columns[table] = {row["name"] for row in self._conn.execute(f'PRAGMA table_info("{table}")')}
            for statement in schema:
                if re.match(r"^CREATE INDEX IF NOT EXISTS [a-z_]+ ON (?:tasks|merges|gen_log)\(", statement["sql"], re.I):
                    self._conn.execute(statement["sql"])
            self._conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS studio_queue_identity ON studio_queue(kind,sid)")
            self._conn.execute(
                "UPDATE settings SET value=? WHERE key='mailbox_url' AND value=?",
                (_json("https://inbox.Gen-Mstudio.com/"), _json("https://inbox.ngoctugroup.com/")),
            )
            self._conn.execute("PRAGMA user_version=1")

    def _ensure_open(self) -> None:
        if self._closed:
            raise AppError("Cơ sở dữ liệu đã đóng", "database_closed", 503)

    @contextmanager
    def transaction(self) -> Iterator[None]:
        with self._lock:
            self._ensure_open()
            nested = self._conn.in_transaction
            marker = "nested_write"
            try:
                self._conn.execute(f"SAVEPOINT {marker}" if nested else "BEGIN IMMEDIATE")
                yield
                self._conn.execute(f"RELEASE SAVEPOINT {marker}" if nested else "COMMIT")
            except BaseException:
                if nested:
                    self._conn.execute(f"ROLLBACK TO SAVEPOINT {marker}")
                    self._conn.execute(f"RELEASE SAVEPOINT {marker}")
                else:
                    self._conn.rollback()
                raise

    def all(self, sql: str, params=()) -> list[dict]:
        with self._lock:
            self._ensure_open()
            try:
                return [dict(row) for row in self._conn.execute(sql, self._params(params)).fetchall()]
            except sqlite3.Error as exc:
                raise AppError("Không đọc được cơ sở dữ liệu", "database_read_failed", 500, {"reason": str(exc)}) from exc

    def one(self, sql: str, params=()) -> dict | None:
        result = self.all(sql, params)
        return result[0] if result else None

    @staticmethod
    def _params(params) -> tuple:
        return tuple(_json(value) if isinstance(value, (dict, list, tuple)) else value for value in params)

    def run(self, sql: str, params=()) -> int:
        try:
            with self.transaction():
                cursor = self._conn.execute(sql, self._params(params))
                return cursor.lastrowid or 0
        except sqlite3.Error as exc:
            raise AppError("Không lưu được dữ liệu", "database_write_failed", 500, {"reason": str(exc)}) from exc

    def _validate(self, table: str, data: dict) -> None:
        if table not in TABLES:
            raise AppError("Bảng dữ liệu không được hỗ trợ", "unknown_table", details={"table": table})
        unknown = set(data) - self._columns[table]
        if unknown:
            raise AppError("Trường dữ liệu không được hỗ trợ", "unknown_column", details={"table": table, "columns": sorted(unknown)})

    def _encoded(self, table: str, data: dict) -> dict:
        self._validate(table, data)
        result = {}
        for key, value in data.items():
            if key in SECRET_COLUMNS.get(table, set()):
                result[key] = self._seal(value)
            elif key in JSON_FIELDS.get(table, {}):
                shape = JSON_FIELDS[table][key]
                result[key] = _json(_decoded(value, shape, table, key, data.get("id")))
            elif isinstance(value, (dict, list, tuple)):
                result[key] = _json(value)
            else:
                result[key] = value
        return result

    def insert(self, table: str, data: dict) -> int:
        if not isinstance(data, dict):
            raise AppError("Dữ liệu bản ghi phải là object", "invalid_record")
        record = dict(data)
        self._validate(table, record)
        now = time.time()
        if "created_at" in self._columns[table]:
            record.setdefault("created_at", now)
        if "updated_at" in self._columns[table]:
            record.setdefault("updated_at", now)
        record = self._encoded(table, record)
        if not record:
            return self.run(f'INSERT INTO "{table}" DEFAULT VALUES')
        columns = ",".join(f'"{k}"' for k in record)
        placeholders = ",".join("?" for _ in record)
        return self.run(f'INSERT INTO "{table}"({columns}) VALUES({placeholders})', tuple(record.values()))

    def insert_many(self, table: str, rows: list[dict]) -> list[int]:
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            raise AppError("Danh sách bản ghi phải chứa các object", "invalid_record")
        # Normalize and validate before any write; SQLite rollback also covers constraints.
        for row in rows:
            self._encoded(table, row)
        with self.transaction():
            return [self.insert(table, row) for row in rows]

    def update(self, table: str, id: Any, **fields) -> None:
        self._validate(table, fields)
        if not fields:
            return
        if "updated_at" in self._columns[table]:
            fields.setdefault("updated_at", time.time())
        record = self._encoded(table, fields)
        key = "product_id" if table == "market_items" else "key" if table in {"settings", "market_kv"} else "id"
        assignments = ",".join(f'"{column}"=?' for column in record)
        self.run(f'UPDATE "{table}" SET {assignments} WHERE "{key}"=?', (*record.values(), id))

    def delete(self, table: str, id: Any) -> None:
        self._validate(table, {})
        key = "product_id" if table == "market_items" else "key" if table in {"settings", "market_kv"} else "id"
        self.run(f'DELETE FROM "{table}" WHERE "{key}"=?', (id,))

    def _write_setting(self, key: str, value: Any) -> None:
        value = self._seal(_json(value)) if key in SECRET_SETTINGS else _json(value)
        self._conn.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))

    def settings(self) -> dict:
        result = copy.deepcopy(self.defaults)
        for row in self.all("SELECT key,value FROM settings"):
            value = self._open(row["value"]) if row["key"] in SECRET_SETTINGS else row["value"]
            try:
                result[row["key"]] = json.loads(value)
            except (TypeError, ValueError) as exc:
                raise AppError("Cài đặt đã lưu có JSON không hợp lệ", "stored_json_invalid", 500,
                               {"table": "settings", "field": row["key"]}) from exc
        return result

    def set_settings(self, changes: dict) -> dict:
        if not isinstance(changes, dict) or any(not isinstance(key, str) or not key for key in changes):
            raise AppError("Cài đặt phải là object có tên trường hợp lệ", "invalid_settings")
        # Validate every value before making the first write.
        for value in changes.values():
            _json(value)
        with self.transaction():
            for key, value in changes.items():
                self._write_setting(key, value)
        return self.settings()

    def public_settings(self) -> dict:
        values = self.settings()
        for key in SECRET_SETTINGS:
            if key in values:
                values.pop(key)
        return values

    def _migrate_plaintext_credentials(self) -> None:
        for table, columns in SECRET_COLUMNS.items():
            if table not in self._columns:
                continue
            pk = "product_id" if table == "market_items" else "key" if table == "market_kv" else "id"
            for row in self._conn.execute(f'SELECT * FROM "{table}"').fetchall():
                for column in columns & self._columns[table]:
                    value = row[column]
                    if value and isinstance(value, str) and not value.startswith("vnh1:"):
                        self._conn.execute(f'UPDATE "{table}" SET "{column}"=? WHERE "{pk}"=?', (self._seal(value), row[pk]))
        for row in self._conn.execute("SELECT key,value FROM settings").fetchall():
            if row["key"] in SECRET_SETTINGS and row["value"] and not row["value"].startswith("vnh1:"):
                self._conn.execute("UPDATE settings SET value=? WHERE key=?", (self._seal(row["value"]), row["key"]))

    def _row(self, table: str, row: dict | None, *, private=True) -> dict | None:
        if row is None:
            return None
        result = dict(row)
        for key, shape in JSON_FIELDS.get(table, {}).items():
            if key in result:
                result[key] = _decoded(result[key], shape, table, key, row.get("id"))
        if private:
            for key in SECRET_COLUMNS.get(table, set()):
                if key in result:
                    result[key] = self._open(result[key])
        return result

    def projects(self) -> list[dict]:
        return self.all("SELECT p.*, (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) AS tasks, "
                        "(SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) AS task_count, "
                        "(SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.status='done') AS done "
                        "FROM projects p ORDER BY p.id")

    def tasks(self, project_id=None) -> list[dict]:
        rows = self.all("SELECT * FROM tasks" + (" WHERE project_id=?" if project_id is not None else "") + " ORDER BY stt,id",
                        (project_id,) if project_id is not None else ())
        return [self._row("tasks", row) for row in rows]

    def task(self, id) -> dict | None:
        return self._row("tasks", self.one("SELECT * FROM tasks WHERE id=?", (id,)))

    @staticmethod
    def _proxy_label(proxy: dict | None) -> str:
        if not proxy:
            return ""
        return str(proxy.get("name") or f'{proxy.get("host") or ""}:{proxy.get("port") or ""}')

    def account(self, id, public=False) -> dict | None:
        row = self._row("accounts", self.one("SELECT * FROM accounts WHERE id=?", (id,)))
        if row is None:
            return None
        if not public:
            return row
        result = {key: value for key, value in row.items() if key in ACCOUNT_PUBLIC}
        result["has_password"] = bool(row.get("password"))
        result["proxy_label"] = self._proxy_label(self.proxy(row.get("proxy_id"), public=True))
        now = time.time()
        today = datetime.fromtimestamp(now).date()
        days = [{"date": (today - timedelta(days=i)).isoformat(),
                 "label": (today - timedelta(days=i)).strftime("%d/%m"), "video": 0, "image": 0}
                for i in range(7)]
        start = datetime.combine(date.fromisoformat(days[-1]["date"]), datetime.min.time()).timestamp()
        logs = self.all("""SELECT date(ts,'unixepoch','localtime') AS day,kind,SUM(n) AS n,
                           SUM(CASE WHEN ts>=? THEN n ELSE 0 END) AS h24
                           FROM gen_log WHERE account_id=? AND ts>=? AND ts<=? GROUP BY day,kind""",
                        (now - 86400, id, start, now))
        by_day = {day["date"]: day for day in days}
        h24 = {"video": 0, "image": 0}
        for entry in logs:
            kind = entry["kind"]
            if kind in h24 and entry["day"] in by_day:
                by_day[entry["day"]][kind] += entry["n"] or 0
                h24[kind] += entry["h24"] or 0
        result["usage"] = {"today": {kind: days[0][kind] for kind in h24}, "h24": h24, "days": days}
        return result

    def accounts(self, public=True) -> list[dict]:
        return [self.account(row["id"], public=public) for row in self.all("SELECT id FROM accounts ORDER BY stt,id")]

    def proxy(self, id, public=False) -> dict | None:
        row = self._row("proxies", self.one("SELECT * FROM proxies WHERE id=?", (id,)))
        if row is None:
            return None
        if not public:
            return row
        result = {key: value for key, value in row.items() if key in PROXY_PUBLIC}
        result.update(has_password=bool(row.get("password")),
                      has_auth=bool(row.get("username") or row.get("password")),
                      label=self._proxy_label(row),
                      used_by=self.all("SELECT id,name FROM accounts WHERE proxy_id=?", (id,)))
        return result

    def proxies(self, public=True) -> list[dict]:
        return [self.proxy(row["id"], public=public) for row in self.all("SELECT id FROM proxies ORDER BY id")]

    @staticmethod
    def table_for(kind: str) -> str:
        try:
            return KIND_TABLES[kind]
        except KeyError as exc:
            raise AppError("Studio không được hỗ trợ", "unknown_studio", details={"kind": kind}) from exc

    def entity(self, kind: str, id: int) -> dict | None:
        table = self.table_for(kind)
        row = self._row(table, self.one(f'SELECT * FROM "{table}" WHERE id=?', (id,)))
        if row is None:
            return None
        result = dict(row["data"])
        result.update(row)
        result["settings"] = {
            "ratio": "16:9", "style": "", "style_text": "", "mode": "slide" if kind == "srt" else "film",
            "lang": "vi", "source": "srt" if kind == "srt" else "idea", "shot_sec": 4,
            "subtitles": True, "subtitle_style": "yellow_outline", "sub_scale": 1, "fps": 30,
            "music_volume": 0.15, "voice_volume": 1, "bg_volume": 0.25, "src_lang": "vi",
            "targets": [], "subtitles_file": True, **row["settings"],
        }
        bible = row.get("bible") or {}
        for key, default in {"characters": [], "props": [], "locations": [], "scenes": [], "summary": ""}.items():
            result.setdefault(key, bible.get(key, default))
        result.setdefault("shot_list", row["shots"])
        result.setdefault("episodes", [])
        result.setdefault("busy", False)
        result.setdefault("status", "new")
        result["status"] = result.get("status") or "new"
        result["progress"] = result.get("progress") or 0
        result["message"] = result.get("message") or ""
        if row.get("video_path"):
            result.setdefault("video_url", "/files?p=" + quote(row["video_path"], safe=""))
        if kind == "dub":
            result.setdefault("lines", [])
            result.setdefault("speakers", [])
            result.setdefault("cast", {})
            result.setdefault("outputs", {})
            result.setdefault("duration", 0)
            result.setdefault("heard", 0)
            result["src_exists"] = bool(row.get("video_path") and Path(row["video_path"]).is_file())
        if kind == "styles":
            result["key"] = "lib:" + str(row["id"])
        return result

    def entities(self, kind: str) -> list[dict]:
        table = self.table_for(kind)
        return [self.entity(kind, row["id"]) for row in self.all(f'SELECT id FROM "{table}" ORDER BY id DESC')]

    def save_entity(self, kind: str, id: int, **fields) -> dict:
        table = self.table_for(kind)
        with self.transaction():
            row = self._row(table, self.one(f'SELECT * FROM "{table}" WHERE id=?', (id,)))
            if row is None:
                raise AppError("Không tìm thấy dự án", "not_found", 404)
            changes = {}
            data = dict(row["data"])
            supplied = fields.pop("data", None)
            if supplied is not None:
                if not isinstance(supplied, dict):
                    raise AppError("Dữ liệu studio phải là object", "invalid_record")
                data.update(supplied)
            for key, value in fields.items():
                if key in self._columns[table] and key != "id":
                    changes[key] = value
                else:
                    data[key] = value
            changes["data"] = data
            self.update(table, id, **changes)
        return self.entity(kind, id)

    def close(self) -> None:
        with self._lock:
            if not self._closed:
                self._conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                self._conn.close()
                self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
