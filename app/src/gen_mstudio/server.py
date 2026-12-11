"""Named HTTP/MCP contracts serving the recovered UI through new application services."""
from contextlib import asynccontextmanager
import asyncio
import hashlib
import html
import json
import logging
from pathlib import Path
import secrets
import shlex
import sys
import time
from urllib.parse import quote

from starlette.applications import Starlette
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import config
from .engine import Engine, safe_name
from .errors import AppError, require
from .events import EventBus
from .operations import Operations, number


def ok(data=None):
    return JSONResponse({"ok": True, **({"data": data} if data is not None else {})})


async def body(request, object_only=True):
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        require(len(raw) <= 2*1024*1024, "Nội dung JSON quá lớn", "body_too_large", 413)
    try:
        value = json.loads(raw) if raw else {}
    except (ValueError, UnicodeError):
        raise AppError("JSON không hợp lệ")
    if object_only:
        require(isinstance(value, dict), "Nội dung yêu cầu phải là đối tượng JSON")
    return value


class Services:
    def __init__(self, data_dir=None, providers_factory=None):
        from .storage import Repository
        from .providers import ProviderHub
        from .studios import StudioService
        from .account_api import AccountsAPI
        from .automation import Automation
        from .plugins import PluginManager
        from .generation_policy import GenerationPolicy
        from .file_picker import FilePicker
        from .mcp import MCP
        self.paths = config.paths(data_dir)
        self.repo = Repository(self.paths["data"], config.defaults(self.paths))
        self.bus = EventBus()
        self.providers = (providers_factory or ProviderHub)(self.repo, self.paths, self.bus.emit)
        self.generation_policy = GenerationPolicy(self.repo, self.providers, self.paths, self.bus.emit)
        self.providers.generation_policy = self.generation_policy
        self.engine = Engine(self.repo, self.paths, self.providers, self.bus)
        self.providers.excluded_accounts = lambda: set(self.engine.holds)
        self.studios = StudioService(self.repo, self.paths, self.providers, self.bus.emit)
        self.ops = Operations(self)
        self.accounts = AccountsAPI(self)
        self.automation = Automation(self)
        self.plugins = PluginManager(self)
        self.picker = FilePicker()
        self.providers.pending_work = self.pending_work
        self.providers.on_hold_release = lambda aid: (self.engine.notify(), self.engine.publish())
        self.workers = set()
        self.mcp_calls = 0
        self.mcp_last_tool = None
        self.mcp = MCP(self)
        tokenfile = self.paths["data"] / "ui-session.key"
        if tokenfile.exists():
            self.token = tokenfile.read_text().strip()
            require(len(self.token) >= 32, "UI session key bị hỏng", "session_store_invalid", 500)
        else:
            self.token = secrets.token_urlsafe(32)
            with tokenfile.open("x") as stream:
                stream.write(self.token)
            tokenfile.chmod(0o600)

    def spawn(self, coro, name="background"):
        worker = asyncio.create_task(coro, name=name)
        self.workers.add(worker)
        def settled(task):
            self.workers.discard(task)
            if not task.cancelled() and task.exception():
                self.bus.log(str(task.exception()), "error")
        worker.add_done_callback(settled)
        return worker

    def pending_work(self):
        if self.repo.one("SELECT id FROM tasks WHERE status='queued' LIMIT 1") or self.studios.jobs:
            return True
        settings = self.repo.settings()
        return any(not settings.get('queue_paused_' + row['kind']) for row in
                   self.repo.all("SELECT DISTINCT kind FROM studio_queue WHERE state='waiting'"))

    async def start(self):
        self.bus.start()
        await self.providers.start()
        await self.engine.start()
        await self.studios.start()
        self.bus.log("Gen-Mstudio đã sẵn sàng. Dữ liệu riêng: " + str(self.paths["data"]))

    async def close(self):
        failures = []
        for service in [self.picker, self.automation, self.ops, self.studios, self.engine, self.generation_policy]:
            try:
                await service.close()
            except Exception as exc:
                failures.append(str(exc))
        for worker in list(self.workers):
            worker.cancel()
        await asyncio.gather(*self.workers, return_exceptions=True)
        try:
            await self.providers.close()
        except Exception as exc:
            failures.append(str(exc))
        self.repo.close()
        if failures:
            raise AppError("Dọn tài nguyên chưa hoàn tất: " + "; ".join(failures), "cleanup_incomplete", 500)


class LocalSessionMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, services, testing=False):
        super().__init__(app)
        self.c, self.testing = services, testing

    async def dispatch(self, request, call_next):
        host = request.url.hostname
        allowed = {"127.0.0.1", "localhost", "::1"} | ({"testserver"} if self.testing else set())
        if host not in allowed:
            return JSONResponse({"ok": False, "error": "Chỉ cho phép kết nối cục bộ"}, status_code=403)
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") != str(request.base_url).rstrip("/"):
            return JSONResponse({"ok": False, "error": "Origin không hợp lệ"}, status_code=403)
        path = request.url.path
        if path == "/" or path.startswith("/static/") or path in {"/api/session", "/api/ping", "/mcp"}:
            return await call_next(request)
        cookie = request.cookies.get("muse_session", "")
        if not secrets.compare_digest(cookie, self.c.token):
            return JSONResponse({"ok": False, "error": "Phiên không hợp lệ; mở lại ứng dụng"}, status_code=401)
        if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.get("X-Muse-Request") != "1":
            return JSONResponse({"ok": False, "error": "Thiếu X-Muse-Request"}, status_code=403)
        return await call_next(request)


class Dispatcher:
    CORE = {"index", "session", "ping", "state", "events", "license_status", "license_activate", "license_deactivate", "trial_redeem",
            "update_state", "update_check", "update_install", "settings_put", "pick_folder", "pick_video", "dub_upload", "open_path", "serve_file", "upload_ref",
            "project_create", "project_update", "project_delete", "tasks_list", "tasks_bulk", "tasks_action", "task_update",
            "image_to_video_preview", "image_to_video_create", "studio_music", "library", "library_summary", "library_delete",
            "merge_preview", "merge_start", "merge_cancel", "merge_status", "logs_clear", "mcp_endpoint", "mcp_info"}

    RETIRED = {"market_state", "market_refresh", "market_login", "market_logout", "market_buy", "market_image",
               "auto_runs", "auto_start", "auto_stop"}

    def __init__(self, c):
        self.c = c
        self.contracts = [r for r in config.load_resource("api-contracts.json")["routes"] if r["handler"] not in self.RETIRED]
        self.studio_names = {r["handler"] for r in self.contracts if r["handler"].startswith(("srt_", "film_", "aff_", "series_", "dub_", "style_", "styles_"))} | {"style_stop"}
        self.special_names = {"queue_api"}

    async def handle(self, name, request):
        if name == "mcp_endpoint":
            return await self.mcp(request)
        raw_upload = name in {"upload_ref", "studio_music", "dub_upload"} or name.endswith("_audio")
        data = await body(request) if request.method not in {"GET", "HEAD", "DELETE"} and not raw_upload else {}
        if request.method == "DELETE" and request.headers.get("content-type", "").startswith("application/json"):
            data = await body(request)
        if name in self.c.accounts.NAMES:
            return await self.c.accounts.handle(name, request, data)
        if name in self.c.automation.handlers:
            return await self.c.automation.handle(name, request, data)
        if name in self.studio_names or name in self.special_names:
            return await self.studio(name, request, data)
        return await self.core(name, request, data)

    async def core(self, name, request, data):
        c, ops, repo = self.c, self.c.ops, self.c.repo
        p = request.path_params
        if name == "index":
            page = (config.WEB_DIR / "index.html").read_text(encoding="utf-8")
            language = repo.settings().get("ui_language", "vi")
            for key, value in {"__APP_VERSION__": config.VERSION, "__ASSET_V__": "rebuild17", "__UI_LANGUAGE__": language}.items():
                page = page.replace(key, html.escape(str(value), quote=True))
            response = HTMLResponse(page, headers={"Cache-Control": "no-store"})
            response.set_cookie("muse_session", c.token, httponly=True, samesite="strict", max_age=14*86400)
            return response
        if name == "session":
            require(secrets.compare_digest(request.headers.get("X-Muse-Session", ""), c.token), "Phiên không hợp lệ", "unauthorized", 401)
            response = ok({"connected": True})
            response.set_cookie("muse_session", c.token, httponly=True, samesite="strict", max_age=14*86400)
            return response
        if name == "ping":
            return {"name": config.APP_NAME, "version": config.VERSION, "pid": __import__("os").getpid()}
        if name == "state":
            return ops.state()
        if name == "events":
            return StreamingResponse(c.bus.stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
        if name.startswith("license_") or name == "trial_redeem":
            if name in {"license_activate", "trial_redeem"}:
                raise AppError("Bản rebuild có chính sách local riêng; không nhận key hoặc voucher của app gốc", "different_license_authority", 409)
            return ops.license()
        if name.startswith("update_"):
            if name == "update_install":
                raise AppError("Cài bản phát hành rebuild mới từ source hoặc installer của dự án này; không dùng updater của app gốc", "update_unavailable", 409)
            return {"supported": False, "current": config.VERSION, "latest": None, "notes": "Bản phát triển độc lập", "checked_at": time.time(), "ready": False, "progress": 0}
        if name == "settings_put":
            return ops.update_settings(data)
        if name in {"pick_folder", "pick_video"}:
            chosen = await self.pick_file(
                folder=name == "pick_folder",
                video=name == "pick_video",
                title="Chọn thư mục" if name == "pick_folder" else "Chọn video",
            )
            if chosen and name == "pick_video":
                ops.approve_file(chosen)
            return {"path": chosen}
        if name == "open_path":
            if data.get("output_dir"):
                settings = repo.settings()
                target = Path(settings.get("output_dir") or c.paths["output"]).expanduser().resolve()
                target.mkdir(parents=True, exist_ok=True)
                target = ops.allowed_path(target)
            elif data.get("project") not in (None, ""):
                project = ops.project(data.get("project"))
                settings = repo.settings()
                folder = Path(settings.get("output_dir") or c.paths["output"]).expanduser().resolve() / "Studio"
                if settings.get("subfolder_by_project", True):
                    folder /= safe_name(project["name"])
                folder.mkdir(parents=True, exist_ok=True)
                target = ops.allowed_path(folder)
            else:
                path = str(data.get("path") or "")
                require(bool(path), "Chưa chọn file hoặc thư mục")
                target = ops.allowed_path(path)
                require(target.exists(), "File không tồn tại", "not_found", 404)
            await self.open_os(target, bool(data.get("reveal")))
            return {"opened": str(target)}
        if name == "serve_file":
            path = ops.allowed_path(request.query_params.get("p", ""))
            require(path.is_file(), "File không tồn tại", "not_found", 404)
            return FileResponse(path)
        if name == "upload_ref":
            return await ops.upload(request)
        if name == "dub_upload":
            return await ops.upload(request, audio=True, maximum=300*1024*1024)
        if name == "project_create":
            return ops.create_project(data.get("name"))
        if name == "project_update":
            project = ops.project(p["pid"])
            value = str(data.get("name") or "").strip()[:200]
            require(value, "Tên dự án trống")
            repo.update("projects", project["id"], name=value)
            c.bus.emit("projects", repo.projects())
            return ops.project(project["id"])
        if name == "project_delete":
            project = ops.project(p["pid"])
            tasks = repo.tasks(project["id"])
            await c.engine.stop_tasks([t["id"] for t in tasks])
            repo.run("DELETE FROM tasks WHERE project_id=?", (project["id"],))
            repo.delete("projects", project["id"])
            if not repo.projects():
                ops.create_project("Mặc định")
            c.bus.emit("projects", repo.projects())
            return {"deleted": project["id"]}
        if name == "tasks_list":
            pid = request.query_params.get("project_id")
            return repo.tasks(number(pid) if pid else None)
        if name == "tasks_bulk":
            return ops.create_tasks(data)
        if name == "tasks_action":
            action = str(data.get("action") or "")
            ids = data.get("ids")
            raw_pid = data.get("project_id")
            pid = number(raw_pid) if raw_pid not in (None, "") else None
            if ids is None:
                if action == "retry_errors":
                    ids = [t["id"] for t in repo.tasks(pid) if t.get("status") == "error"]
                else:
                    ids = [t["id"] for t in repo.tasks(pid)]
            require(isinstance(ids, list), "Danh sách ID không hợp lệ")
            if not ids:
                if action == "retry_errors":
                    ids = [t["id"] for t in repo.tasks(pid) if t.get("status") == "error"]
                elif action == "renumber":
                    ids = [t["id"] for t in repo.tasks(pid)]
            return await c.engine.action(action, ids)
        if name == "task_update":
            tid = p["tid"]
            task = repo.task(tid)
            require(task, "Không tìm thấy tác vụ", "not_found", 404)
            require(tid not in c.engine.jobs, "Dừng tác vụ trước khi sửa", "busy", 409)
            fields = {k: v for k, v in data.items() if k in {"name", "prompt", "ratio", "type", "count", "refs", "stt", "style"}}
            if "type" in fields:
                require(fields["type"] in {"image", "video"}, "Loại tác vụ phải là image hoặc video")
            if "ratio" in fields:
                require(fields["ratio"] in {"16:9", "9:16", "1:1", "4:3", "3:4"}, "Tỷ lệ không hợp lệ")
            if "refs" in fields:
                fields["refs"] = ops.clean_refs(fields["refs"])
            if "count" in fields:
                fields["count"] = number(fields["count"], minimum=1, maximum=4)
            if data.get("style_ref"):
                eff_type = fields.get("type", task.get("type"))
                eff_style = fields.get("style", task.get("style"))
                if eff_type == "image" and eff_style and str(eff_style).startswith("lib:"):
                    style_ref_file = ops.resolve_style_ref(eff_style)
                    if style_ref_file:
                        cur_refs = list(fields.get("refs") if "refs" in fields else (task.get("refs") or []))
                        if style_ref_file not in cur_refs and len(cur_refs) < 100:
                            cur_refs.append(style_ref_file)
                            fields["refs"] = cur_refs
            if data.get("requeue"):
                fields.update(status="queued", progress=0, message="Đang chờ", error=None)
            repo.update("tasks", tid, **fields, updated_at=time.time())
            c.engine.publish(tid)
            if data.get("requeue"):
                c.engine.notify()
            return repo.task(tid)
        if name in {"image_to_video_preview", "image_to_video_create"}:
            preview = ops.i2v_preview(data)
            if name.endswith("preview"):
                return preview
            return ops.create_tasks({"project_id": preview["project_id"], "ratio": preview["ratio"], "type": "video", "count": 1,
                                     "style": data.get("style") or "", "voice": data.get("voice") or "", "voice_name": data.get("voice_name") or "",
                                     "items": [{"prompt": x["prompt"], "refs": x["refs"], "name": Path(x["name"]).stem} for x in preview["pairs"]], "run": data.get("run")})
        if name == "studio_music":
            if request.method == "DELETE":
                return ops.update_settings({"studio_music": "", "studio_music_name": "", "studio_music_on": False})
            upload = await ops.upload(request, audio=True, maximum=300*1024*1024)
            return ops.update_settings({"studio_music": upload["path"], "studio_music_name": upload["name"], "studio_music_on": True})
        if name == "library":
            return ops.library(request.query_params.get("project_id"), request.query_params.get("type"))
        if name == "library_summary":
            items = ops.library()
            return {"count": len(items), "image": sum(x["kind"] == "image" for x in items), "video": sum(x["kind"] == "video" for x in items), "bytes": sum(x.get("size", 0) for x in items)}
        if name == "library_delete":
            return await ops.delete_library(data)
        if name == "merge_preview":
            return await ops.merge_preview(data)
        if name == "merge_start":
            return await ops.start_merge(data)
        if name == "merge_status":
            return {"job": ops.merge_job}
        if name == "merge_cancel":
            if ops.merge_worker and not ops.merge_worker.done():
                ops.merge_cancel.set()
                ops.merge_worker.cancel()
                await asyncio.gather(ops.merge_worker, return_exceptions=True)
                return {"cancelled": True}
            return {"cancelled": False}
        if name == "logs_clear":
            c.bus.logs.clear()
            return {"cleared": True}
        if name == "mcp_info":
            return await self.mcp_info(request, data)
        raise AppError("Không có handler: " + name, "handler_missing", 500)

    async def studio(self, name, request, data):
        c, p = self.c, request.path_params
        if name == "queue_api":
            return await c.studios.queue(p["kind"], None if request.method == "GET" else data)
        kind = "styles" if name.startswith(("styles_", "style_")) else name.split("_", 1)[0]
        if name in {"film_cast", "film_dubtest", "film_voices"} and request.url.path.startswith("/api/aff/"):
            kind = "aff"
        sid = p.get("sid")
        action = name.split("_", 1)[1]
        if action == "list":
            if request.method == "GET":
                return c.studios.list(kind)
            return await c.studios.create(kind, data)
        if action == "detail":
            if request.method == "DELETE":
                return await c.studios.delete(kind, sid)
            if request.method == "POST":
                return await c.studios.update(kind, sid, "style" if kind == "styles" else "settings", data)
            return c.studios.detail(kind, sid)
        if action in {"settings", "character", "shot", "product", "line", "speaker", "cast", "episode"}:
            return await c.studios.update(kind, sid, action, data)
        if action == "dubtest":
            return await c.studios.dubtest(kind, sid, data)
        if action in {"run", "retry"}:
            if action == "retry" and kind == "styles" and isinstance(data, dict):
                style_keys = {"analyze_engine", "analyze_model", "account_id", "focus_note", "sample_frames", "clip_sec"}
                patch = {k: data[k] for k in style_keys if k in data}
                if patch:
                    await c.studios.update("styles", sid, "style", patch)
            return await c.studios.run(kind, sid, data.get("action") or "all", data.get("only"))
        if action == "stop":
            return await c.studios.stop(kind, sid)
        if action == "audio" or name == "srt_story_audio":
            if name == "srt_story_audio":
                return await c.ops.upload(request, audio=True, maximum=300*1024*1024)
            role = request.query_params.get("kind") or "music"
            require(role in {"voice", "music"}, "Loại âm thanh không hợp lệ")
            if request.method == "DELETE":
                return await c.studios.update(kind, sid, "settings", {role: "", role + "_name": ""})
            upload = await c.ops.upload(request, audio=True, maximum=300*1024*1024)
            return await c.studios.update(kind, sid, "settings", {role: upload["path"], role + "_name": upload["name"]})
        if action == "export":
            from .recipes import to_srt
            detail = c.studios.detail(kind, sid)
            outputkind = p.get("kind", "srt")
            if outputkind == "srt":
                if detail.get("rendered") and detail.get("srt_path") and Path(detail["srt_path"]).is_file():
                    return FileResponse(c.ops.allowed_path(detail["srt_path"]), media_type="application/x-subrip", filename=f"{kind}-{sid}.srt")
                raw_entity = c.repo.entity(kind, sid)
                text = to_srt(raw_entity.get("cues") or detail.get("cue_list") or [])
            else:
                text = str(detail.get(outputkind) or detail.get("settings", {}).get(outputkind) or "")
            return Response(text, media_type="text/plain; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{kind}-{sid}.{outputkind}"'})
        if action in {"story", "idea"}:
            return await c.studios.create("srt", {**data, "source_kind": action})
        if action == "threads":
            patch = {k: data[k] for k in ["img_threads", "vid_threads"] if k in data}
            for account in c.repo.accounts():
                c.repo.update("accounts", account["id"], **{k: number(v, minimum=0, maximum=64) for k, v in patch.items()})
            c.bus.emit("accounts", c.repo.accounts())
            return {**c.studios.capacity(), "updated": len(c.repo.accounts())}
        if action == "voices":
            return await c.providers.integration("muse_voices", "voices", dict(request.query_params))
        if action == "image":
            record = c.repo.entity("styles", sid)
            require(record, "Không tìm thấy phong cách", "not_found", 404)
            images = record.get("sample_images") or []
            wanted = p["name"]
            candidates = [x.get("path", "") if isinstance(x, dict) else str(x) for x in images]
            candidate = next((x for x in candidates if Path(x).name == wanted), None)
            require(candidate, "Không tìm thấy ảnh", "not_found", 404)
            return FileResponse(c.ops.allowed_path(candidate))
        if action == "bulk":
            values = data.get("ideas") or data.get("links") or data.get("items") or data.get("text") or []
            if isinstance(values, str):
                values = [x.strip() for x in values.splitlines() if x.strip()]
            require(isinstance(values, list) and 0 < len(values) <= 300, "Nhập từ 1 đến 300 mục")
            require(isinstance(data.get("settings", {}), dict), "Settings phải là JSON object")
            require(all(isinstance(v, (str, dict)) and bool(v) for v in values), "Mỗi mục phải là ý tưởng/link hoặc JSON object")
            created = []
            for value in values:
                payload = value if isinstance(value, dict) else {"name": str(value)[:100], "settings": {**data.get("settings", {}), "link" if kind == "aff" else "idea": value}}
                created.append(await c.studios.create(kind, payload))
            queue = await c.studios.queue(kind, {"action": "add", "ids": [p["id"] for p in created]})
            return {"created": created, "queue": queue}
        if name in {"aff_paste_any", "aff_paste"}:
            return await c.studios.update("aff", sid, "paste", data) if sid else await c.studios.paste_any(data)
        if name in {"aff_check_link", "aff_open_link"}:
            from .affiliate import check_link
            info = await check_link(data.get("link") or data.get("url"), c.repo.settings())
            if name == "aff_open_link":
                import webbrowser
                opened = await asyncio.to_thread(webbrowser.open, info["url"])
                require(opened, "Không mở được trình duyệt mặc định", "browser_open_failed", 503)
                info["opened"] = True
            return info
        if action == "open" and kind == "series":
            return await c.studios.open_episode(sid, data.get("episode") or data.get("number") or data.get("id") or data.get("n") or 1)
        raise AppError("Thao tác studio chưa được khai báo: " + name, "handler_missing", 500)

    async def pick_file(self, folder=False, title="Chọn file", *, video=False):
        # The dialog runs in an isolated subprocess only after an explicit local UI action.
        return await self.c.picker.pick(folder=folder, video=video, title=title)

    async def open_os(self, path, reveal=False):
        import os
        if sys.platform == "win32":
            if reveal:
                process = await asyncio.create_subprocess_exec("explorer", "/select,", str(path))
                await process.wait()
            else:
                await asyncio.to_thread(os.startfile, str(path))
        else:
            args = ["open", "-R", str(path)] if sys.platform == "darwin" and reveal else ["open" if sys.platform == "darwin" else "xdg-open", str(path.parent if reveal else path)]
            process = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            require(await process.wait() == 0, "Không mở được file bằng ứng dụng hệ thống", "open_failed", 500)

    async def mcp_info(self, request, data):
        if request.method == "POST":
            patch = {}
            if "enabled" in data:
                patch["mcp_enabled"] = bool(data["enabled"])
            if data.get("rotate") or data.get("regenerate") or data.get("reset_token") or (patch.get("mcp_enabled") and not self.c.repo.settings().get("mcp_token")):
                patch["mcp_token"] = secrets.token_urlsafe(32)
            self.c.ops.update_settings(patch)
        settings = self.c.repo.settings()
        url = str(request.base_url).rstrip("/") + "/mcp"
        token = settings.get("mcp_token", "")
        import sys
        from .cli_discovery import cli_quote, format_cli_prefix, resolve_cli
        codex_exe = resolve_cli("codex", str(settings.get("codex_cli_path") or ""))["executable"]
        claude_exe = resolve_cli("claude_cli", str(settings.get("claude_cli_path") or ""))["executable"]
        codex_prefix = format_cli_prefix(codex_exe, "codex")
        claude_prefix = format_cli_prefix(claude_exe, "claude")
        env = ("$env:GEN_MSTUDIO_MCP_TOKEN='" + str(token).replace("'", "''") + "'" if sys.platform == "win32"
               else "export GEN_MSTUDIO_MCP_TOKEN=" + shlex.quote(str(token)))
        return {"enabled": bool(settings.get("mcp_enabled")), "url": url,
                "token": token, "tools": len(self.c.mcp.tools),
                "claude": claude_prefix + " mcp add --transport http gen-mstudio " + url + " --header " + cli_quote("Authorization: Bearer " + str(token)),
                "codex_env": env,
                "codex": codex_prefix + " mcp add gen-mstudio --url " + url + " --bearer-token-env-var GEN_MSTUDIO_MCP_TOKEN",
                "calls": self.c.mcp_calls, "last_tool": self.c.mcp_last_tool,
                "transport": "http", "note": "Chỉ sử dụng trên máy cục bộ"}

    async def mcp(self, request):
        settings = self.c.repo.settings()
        if not settings.get("mcp_enabled"):
            return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32001, "message": "MCP chưa bật"}}, status_code=403)
        authorization = request.headers.get("authorization", "")
        expected = "Bearer " + str(settings.get("mcp_token") or "")
        if not settings.get("mcp_token") or not secrets.compare_digest(authorization, expected):
            return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32001, "message": "Bearer token không hợp lệ"}}, status_code=401,
                                headers={"WWW-Authenticate": "Bearer"})
        if request.method != "POST":
            return Response(status_code=405, headers={"Allow": "POST"})
        try:
            data = await body(request, object_only=False)
        except AppError as exc:
            return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": str(exc)}}, status_code=400)
        result = await self.c.mcp.handle(data)
        return JSONResponse(result) if result is not None else Response(status_code=202)


def create_app(data_dir=None, *, testing=False, providers_factory=None):
    c = Services(data_dir, providers_factory)
    dispatcher = Dispatcher(c)
    known = Dispatcher.CORE | dispatcher.studio_names | dispatcher.special_names | c.accounts.NAMES | c.automation.handlers
    missing = {r["handler"] for r in dispatcher.contracts} - known
    if missing:
        c.repo.close()
        raise RuntimeError("Unbound named contracts: " + ", ".join(sorted(missing)))
    @asynccontextmanager
    async def lifespan(app):
        try:
            await c.start()
            yield
        finally:
            await c.close()
    async def expected_error(request, exc):
        return JSONResponse({"ok": False, "error": exc.message, "code": exc.code, "details": exc.details}, status_code=exc.status)
    async def unexpected_error(request, exc):
        logging.getLogger("gen_mstudio").exception("Unhandled error at %s", request.url.path)
        detail = str(exc).strip()
        summary = f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__
        c.bus.log(f"Lỗi nội bộ ({summary}) tại {request.url.path}", "error")
        return JSONResponse({"ok": False, "error": "Có lỗi nội bộ. Xem nhật ký ứng dụng.", "code": "internal_error"}, status_code=500)
    def endpoint(name):
        async def bound(request):
            try:
                result = await dispatcher.handle(name, request)
                return result if isinstance(result, Response) else ok(result)
            except (ValueError, TypeError, KeyError) as exc:
                raise AppError("Dữ liệu yêu cầu không hợp lệ: " + str(exc)) from exc
        bound.__name__ = name
        return bound
    routes = [Route(r["path"], endpoint(r["handler"]), methods=r["methods_declared"] or ["GET"], name=r["route_id"])
              for r in dispatcher.contracts]
    routes.append(Route("/api/dub/upload", endpoint("dub_upload"), methods=["POST"], name="dub_upload"))
    routes.append(Route("/api/styles/{sid:int}/stop", endpoint("style_stop"), methods=["POST"], name="style_stop"))
    routes.append(Route("/api/muse/voices", endpoint("vt_voices"), methods=["GET"], name="muse_voices"))
    routes.append(Route("/api/muse/voices/sample", endpoint("vt_sample"), methods=["POST"], name="muse_voice_sample"))
    routes.append(Route("/api/muse/voices/fav", endpoint("vt_fav"), methods=["POST"], name="muse_voice_fav"))
    routes.append(Route("/api/muse/voices/status", endpoint("vt_status"), methods=["GET", "POST"], name="muse_voice_status"))
    routes.extend(c.plugins.routes(ok, body))
    routes.append(Mount("/static", StaticFiles(directory=config.WEB_DIR), name="static"))
    app = Starlette(routes=routes, lifespan=lifespan, exception_handlers={AppError: expected_error, Exception: unexpected_error})
    app.state.services = c
    app.add_middleware(LocalSessionMiddleware, services=c, testing=testing)
    return app
