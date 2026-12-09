"""Local use cases shared by HTTP and MCP. No target bytecode execution."""
import asyncio
import hashlib
import io
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import shutil
import sys
import time
from urllib.parse import quote, urlsplit
import uuid

from PIL import Image, UnidentifiedImageError

from .config import APP_NAME, VERSION, load_resource
from .engine import safe_name
from .errors import AppError, require
from .media import music_options

RATIOS = {"16:9", "9:16", "1:1", "4:3", "3:4"}


def number(value, default=0, minimum=None, maximum=None):
    try:
        raw = value if value is not None else default
        require(not isinstance(raw, bool), "Giá trị số không hợp lệ")
        n = int(raw)
        require(float(raw) == n, "Giá trị phải là số nguyên")
    except (ValueError, TypeError, OverflowError):
        raise AppError("Giá trị số không hợp lệ")
    require(minimum is None or n >= minimum, f"Giá trị phải từ {minimum}")
    require(maximum is None or n <= maximum, f"Giá trị không vượt {maximum}")
    return n


class Operations:
    def __init__(self, ctx):
        self.c = ctx
        self.merge_job = None
        self.merge_worker = None
        self.merge_cancel = None
        self.auto_jobs = {}

    @property
    def repo(self):
        return self.c.repo

    def license(self):
        # This independent implementation has its own local-use policy, not a paid Hub token.
        return {"valid": True, "reason": "local_rebuild", "customer": "Local Rebuild",
                "license_type": "local", "permanent": True, "features": ["image", "video"],
                "max_accounts": 64, "max_threads": 64, "trial_available": False,
                "plan": "independent-local", "plan_name": "Bản phát triển cục bộ", "device_code": "LOCAL-REBUILD",
                "message": "Ứng dụng Gen-Mstudio cục bộ."}

    def state(self):
        settings = self.settings_view()
        return {"app": {"name": APP_NAME, "version": VERSION}, "settings": settings,
                "default_templates": load_resource("settings.json")["default_templates"],
                "ratios": list(load_resource("settings.json")["ratios"]),
                "refs_dir": str(self.c.paths["refs"])+os.sep, "audio_dir": str(self.c.paths["audio"])+os.sep,
                "projects": self.repo.projects(), "accounts": self.repo.accounts(), "proxies": self.repo.proxies(),
                "engine": self.c.engine.status(), "license": self.license(), "logs": list(self.c.bus.logs)}

    def settings_view(self):
        result = self.repo.public_settings()
        options = music_options({**result, 'studio_music_on': bool(result.get('studio_music'))}, self.c.paths, validate=False)
        result['studio_music_url'] = '/files?p=' + quote(options['music']) if options else ''
        return result

    def update_settings(self, data):
        require(isinstance(data, dict), "Cài đặt phải là JSON object")
        for key in ['mail_otp_enabled', 'hedge_slow_tasks', 'race_tail', 'fresh_chat_on_refusal', 'auto_continue', 'auto_approve',
                    'studio_music_on', 'studio_music_keep_audio', 'subfolder_by_project']:
            if key in data:
                require(isinstance(data[key], bool), key + ' phải là boolean')
        if 'studio_music' in data:
            require(isinstance(data['studio_music'], str), 'Nhạc Studio phải là đường dẫn file')
        if 'studio_music_volume' in data:
            try:
                volume = float(data['studio_music_volume'])
            except (TypeError, ValueError):
                raise AppError('Âm lượng nhạc Studio phải từ 0 đến 1') from None
            require(0 <= volume <= 1, 'Âm lượng nhạc Studio phải từ 0 đến 1')
            data['studio_music_volume'] = volume
        if 'mailbox_url' in data:
            from .browser_auth import normalize_mailbox_url
            data['mailbox_url'] = normalize_mailbox_url(data['mailbox_url'])
        if "output_dir" in data:
            before = self.repo.settings()
            p = Path(str(data["output_dir"])).expanduser().resolve()
            p.mkdir(parents=True, exist_ok=True)
            data["output_dir"] = str(p)
            data["_output_roots"] = list(dict.fromkeys([*before.get("_output_roots", []),
                str(Path(before.get("output_dir") or self.c.paths["output"]).resolve()), str(p)]))
        for key in ["total_threads", "concurrent_accounts"]:
            if key in data:
                data[key] = number(data[key], minimum=1, maximum=64)
        if "retry_count" in data:
            data["retry_count"] = number(data["retry_count"], minimum=0, maximum=10)
        for key, minimum, maximum in [('nudge_count',0,5), ('race_copies',2,25), ('hold_release_minutes',0,1440), ('close_idle_minutes',0,1440)]:
            if key in data:
                data[key] = number(data[key], minimum=minimum, maximum=maximum)
        for key, maximum in [("daily_video_limit", 5000), ("delay_between_tasks", 3600)]:
            if key in data:
                data[key] = number(data[key], minimum=0, maximum=maximum)
        if 'quota_stop_percent' in data:
            data['quota_stop_percent'] = number(data['quota_stop_percent'], minimum=1, maximum=100)
        for key in ["image_timeout", "video_timeout"]:
            if key in data:
                data[key] = number(data[key], minimum=10, maximum=86400)
        for key in ["image_template", "image_ref_template", "video_template", "video_ref_template", "keyframe_template", "keyframe_video_template"]:
            if key in data:
                require(isinstance(data[key], str), "Prompt template phải là chuỗi")
        if data.get("mcp_enabled") and not self.repo.settings().get("mcp_token"):
            data["mcp_token"] = secrets.token_urlsafe(32)
        self.repo.set_settings(data)
        result = self.settings_view()
        self.c.bus.emit("settings", result)
        self.c.engine.notify()
        return result

    def project(self, pid):
        value = self.repo.one("SELECT * FROM projects WHERE id=?", (number(pid),))
        require(value, "Không tìm thấy dự án", "not_found", 404)
        return value

    def create_project(self, name):
        name = str(name or "").strip()[:200] or f"Dự án {len(self.repo.projects()) + 1}"
        pid = self.repo.insert("projects", {"name": name, "created_at": time.time()})
        self.c.bus.emit("projects", self.repo.projects())
        return self.project(pid)

    def clean_refs(self, refs, maximum=100):
        require(isinstance(refs, list), "Danh sách ảnh tham chiếu không hợp lệ")
        require(maximum is None or len(refs) <= maximum, f"Tối đa {maximum} ảnh tham chiếu")
        result = []
        for ref in refs:
            fid = ref.get("file") if isinstance(ref, dict) else ref
            require(isinstance(fid, str) and bool(fid) and Path(fid).name == fid and "\\" not in fid,
                    "Tên ảnh tham chiếu không hợp lệ")
            p = self.c.paths["refs"] / fid
            require(p.is_file(), f"Không tìm thấy ảnh tham chiếu: {fid}", "reference_missing")
            result.append(fid)
        return result

    def resolve_style_ref(self, style_val):
        if not style_val or not str(style_val).startswith("lib:"):
            return None
        try:
            sid = int(str(style_val).split(":", 1)[1])
        except (TypeError, ValueError):
            return None
        record = self.repo.entity("styles", sid)
        if not record:
            return None
        status = record.get("status")
        if status != "ready" and not (status == "stopped" and bool(str(record.get("style") or "").strip())):
            return None
        paths = []
        for entry in record.get("sample_images") or []:
            p_str = entry.get("path", "") if isinstance(entry, dict) else str(entry or "")
            if not p_str:
                continue
            p = Path(p_str).expanduser()
            if p.is_file():
                paths.append(p)
        if not paths:
            return None
        ref_image = str(record.get("ref_image") or "").strip()
        chosen = None
        if ref_image:
            wanted_name = Path(ref_image).name
            chosen = next((p for p in paths if p.name == wanted_name), None)
        if chosen is None:
            chosen = next((p for p in paths if not p.name.startswith("grid_")), paths[0])
        try:
            raw_bytes = chosen.read_bytes()
        except OSError:
            return None
        if not raw_bytes:
            return None
        ext = chosen.suffix.lower() if chosen.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"} else ".jpg"
        digest = hashlib.sha256(raw_bytes).hexdigest()[:16]
        fname = f"style_ref_{sid}_{digest}{ext}"
        dest = self.c.paths["refs"] / fname
        if not dest.is_file():
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.parent / f".{fname}.{uuid.uuid4().hex}.tmp"
            try:
                tmp.write_bytes(raw_bytes)
                tmp.replace(dest)
            except OSError:
                tmp.unlink(missing_ok=True)
                return None
        return fname

    def create_tasks(self, data):
        project = self.project(data.get("project_id"))
        kind = data.get("type", "image")
        require(kind in {"image", "video", "audio"}, "Loại tác vụ phải là image, video hoặc audio")
        ratio = data.get("ratio") or "16:9"
        require(ratio in RATIOS, "Tỷ lệ không hợp lệ")
        count = 1 if kind == "audio" else number(data.get("count"), 1, 1, 4)
        items = data.get("items")
        if items is None and "prompts" in data:
            prompts = data["prompts"]
            if isinstance(prompts, str):
                prompts = prompts.splitlines()
            require(isinstance(prompts, list), "Prompts phải là danh sách hoặc chuỗi")
            items = [{"prompt": p} for p in prompts if str(p).strip()]
        require(isinstance(items, list) and 0 < len(items) <= 5000, "Nhập từ 1 đến 5.000 prompt")
        audio_mode = str(data.get("audio_mode") or "single").strip().lower()
        if audio_mode not in {"single", "podcast"}:
            audio_mode = "single"
        voice2_global = str(data.get("voice2") or "").strip()[:256]
        voice2_name_global = str(data.get("voice2_name") or "").strip()[:200]
        pause_ms = max(0, min(5000, int(data.get("pause_ms") if data.get("pause_ms") is not None else 400)))
        first = self.repo.one("SELECT COALESCE(MAX(stt),0) AS n FROM tasks WHERE project_id=?", (project["id"],))["n"]
        style_global = data.get("style") or ""
        style_ref_global = bool(data.get("style_ref"))
        style_ref_cache = {}
        rows = []
        for i, item in enumerate(items, 1):
            require(isinstance(item, dict), "Tác vụ không hợp lệ")
            prompt = item.get("prompt", "")
            require(isinstance(prompt, str) and bool(prompt.strip()) and len(prompt) <= 100000, "Prompt rỗng hoặc quá dài")
            refs = [] if kind == "audio" else self.clean_refs(item.get("refs") or [])
            voice = str(item.get("voice") if "voice" in item else (data.get("voice") or "")).strip() if kind in {"video", "audio"} else ""
            voice_name = str(item.get("voice_name") if "voice_name" in item else (data.get("voice_name") or "")).strip() if kind in {"video", "audio"} else ""
            style_val = item.get("style") if "style" in item else style_global
            use_style_ref = bool(item.get("style_ref") if "style_ref" in item else style_ref_global)
            if kind == "image" and use_style_ref and str(style_val or "").startswith("lib:"):
                if style_val not in style_ref_cache:
                    style_ref_cache[style_val] = self.resolve_style_ref(style_val)
                style_ref_file = style_ref_cache[style_val]
                if style_ref_file and style_ref_file not in refs and len(refs) < 100:
                    refs.append(style_ref_file)
            if kind == "audio":
                require(bool(voice), "Vui lòng chọn giọng đọc Muse cho tác vụ MP3")
                item_mode = str(item.get("audio_mode") or audio_mode).strip().lower()
                if item_mode not in {"single", "podcast"}:
                    item_mode = "single"
                v2 = str(item.get("voice2") if "voice2" in item else voice2_global).strip()[:256]
                v2_name = str(item.get("voice2_name") if "voice2_name" in item else voice2_name_global).strip()[:200]
                if item_mode == "podcast":
                    require(bool(v2), "Vui lòng chọn giọng Người 2 cho chế độ Podcast")
                style_val = "audio:" + json.dumps(
                    {"mode": item_mode, "voice2": v2, "voice2_name": v2_name, "pause_ms": pause_ms},
                    ensure_ascii=False,
                )
            row = {"project_id": project["id"], "stt": first + i, "name": str(item.get("name") or f"{first+i:03d}")[:200],
                   "type": kind, "prompt": prompt.strip(), "ratio": ratio, "count": count, "refs": refs,
                   "status": "queued" if data.get("run") else "draft", "progress": 0,
                   "message": "Đang chờ" if data.get("run") else "Bản nháp", "outputs": [], "attempts": 0,
                   "created_at": time.time(), "updated_at": time.time(), "style": style_val,
                   "voice": voice[:256], "voice_name": voice_name[:200]}
            rows.append(row)
        ids = self.repo.insert_many("tasks", rows)
        self.c.bus.emit("tasks_reload", {"project_id": project["id"]})
        self.c.engine.notify()
        return [self.repo.task(i) for i in ids]

    def i2v_preview(self, data):
        project = self.project(data.get("project_id"))
        ratio = data.get("ratio") or "16:9"
        require(ratio in RATIOS, "Tỷ lệ không hợp lệ")
        refs = data.get("refs")
        self.clean_refs(refs, maximum=None)
        def natural(value):
            return [int(v) if v.isdigit() else v.casefold() for v in re.split(r"(\d+)", str(value))]
        refs = sorted(refs, key=lambda r: natural(r.get("relativePath") or r.get("name") or r["file"]))
        text = data.get("text") or ""
        require(isinstance(text, str), "Nội dung prompt phải là text")
        separator = data.get("separator")
        lines = text.split(separator) if separator else text.splitlines()
        prompts = [s.strip() for s in lines if s.strip()]
        require(len(refs) > 0 and len(refs) == len(prompts), f"Số ảnh ({len(refs)}) phải bằng số prompt ({len(prompts)})")
        pairs = [{"file": r["file"], "name": r.get("name") or r["file"], "relativePath": r.get("relativePath", ""),
                  "prompt": p, "refs": [r["file"]], "index": i} for i, (r, p) in enumerate(zip(refs, prompts), 1)]
        return {"count": len(pairs), "image_count": len(refs), "prompt_count": len(prompts), "project_id": project["id"],
                "pairs": pairs, "ignored_blank_lines": len(lines) - len(prompts), "ratio": ratio}

    def allowed_path(self, path):
        p = Path(str(path)).expanduser().resolve()
        roots = [self.c.paths[k] for k in ["refs", "audio", "output", "jobs"]]
        roots.append(Path(self.repo.settings().get("output_dir") or self.c.paths["output"]).resolve())
        roots.extend(Path(value).resolve() for value in self.repo.settings().get("_output_roots", []))
        selected = self.repo.settings().get("_selected_files", [])
        allowed = any(p.is_relative_to(root.resolve()) for root in roots) or str(p) in selected
        if not allowed:
            for dub_row in self.repo.entities("dub"):
                src = dub_row.get("source_path")
                if src and Path(str(src)).expanduser().resolve() == p:
                    allowed = True
                    break
                for out_info in (dub_row.get("outputs") or {}).values():
                    op = out_info.get("path") if isinstance(out_info, dict) else None
                    if op and Path(str(op)).expanduser().resolve() == p:
                        allowed = True
                        break
                if allowed:
                    break
        require(allowed, "Đường dẫn chưa được ứng dụng cấp quyền truy cập", "path_not_allowed", 403)
        return p

    def approve_file(self, path):
        p = Path(str(path)).expanduser().resolve()
        require(p.is_file(), "Không tìm thấy file", "not_found", 404)
        selected = self.repo.settings().get("_selected_files", [])
        if str(p) not in selected:
            self.repo.set_settings({"_selected_files": selected + [str(p)]})
        return p

    async def upload(self, request, audio=False, maximum=50*1024*1024):
        name = str(request.query_params.get("name") or ("audio.wav" if audio else "ref.png"))
        name = Path(name.replace("\\", "/")).name
        folder = self.c.paths["audio" if audio else "refs"]
        temporary = folder / (uuid.uuid4().hex + ".upload")
        size = 0
        try:
            with temporary.open("xb") as stream:
                async for chunk in request.stream():
                    size += len(chunk)
                    require(size <= maximum, f"File vượt giới hạn {maximum//1048576} MiB", "upload_too_large", 413)
                    stream.write(chunk)
            require(size > 0, "File tải lên rỗng")
            if audio or Path(name).suffix.lower() in {".mp4", ".mov", ".webm", ".mkv"}:
                metadata = await self.c.providers.media.probe(temporary)
                ext = Path(name).suffix.lower()
                require(ext in {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".flac", ".mp4", ".mov", ".webm", ".mkv"}, "Định dạng media không hỗ trợ")
                require(not audio or metadata.get('audio'), 'File đã chọn không có âm thanh', 'no_audio', 422)
                destination = folder / (uuid.uuid4().hex + ext)
                temporary.replace(destination)
            else:
                try:
                    def normalize():
                        with Image.open(temporary) as image:
                            image.load()
                            require(image.width*image.height <= 100_000_000, "Ảnh quá lớn")
                            dst = folder / (uuid.uuid4().hex + ".png")
                            image.convert("RGBA" if "A" in image.getbands() else "RGB").save(dst, "PNG")
                            return dst
                    destination = await asyncio.to_thread(normalize)
                except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
                    raise AppError("File không phải ảnh hợp lệ", "invalid_image") from exc
            return {"file": destination.name, "name": name, "upload_name": name, "path": str(destination),
                    "url": "/files?p=" + quote(str(destination)), "size": destination.stat().st_size}
        finally:
            temporary.unlink(missing_ok=True)

    def library(self, project_id=None, kind=None):
        projects = {p["id"]: p["name"] for p in self.repo.projects()}
        items = []
        for t in self.repo.tasks(project_id):
            for o in t.get("outputs", []):
                if not isinstance(o, dict) or not o.get("path"):
                    continue
                p = Path(o["path"])
                if not p.is_file() or (kind and o.get("kind", t["type"]) != kind):
                    continue
                items.append({**o, "task_id": t["id"], "name": p.name, "kind": o.get("kind", t["type"]),
                              "project_id": t["project_id"], "project": projects.get(t["project_id"], ""),
                              "prompt": t["prompt"], "ratio": t["ratio"], "finished_at": t["finished_at"],
                              "size": p.stat().st_size, "url": "/files?p=" + quote(str(p))})
        sql = "SELECT * FROM merges" + (" WHERE project_id=?" if project_id else "")
        for m in self.repo.all(sql, (number(project_id),) if project_id else ()):
            p = Path(m["path"])
            if p.is_file() and kind in {None, "video"}:
                items.append({**m, "merge_id": m["id"], "merged": True, "name": p.name, "kind": "video",
                              "size": p.stat().st_size, "project": projects.get(m["project_id"], ""),
                              "url": "/files?p=" + quote(str(p)), "finished_at": m["created_at"]})
        return sorted(items, key=lambda x: x.get("finished_at") or 0, reverse=True)

    async def delete_library(self, data):
        require(not self.c.engine.jobs and not self.c.studios.jobs and not (self.merge_job and self.merge_job["status"] == "running"),
                "Dừng tác vụ và đợi ghép video trước khi xóa thư viện", "busy", 409)
        all_items = self.library()
        if data.get("all"):
            selected = all_items
        elif data.get("merge_id") is not None:
            selected = [x for x in all_items if x.get("merge_id") == number(data["merge_id"])]
        else:
            require(data.get("task_id") is not None and data.get("path"), "Thiếu task_id/path hoặc merge_id")
            selected = [x for x in all_items if x.get("task_id") == number(data["task_id"]) and x["path"] == data["path"]]
        require(selected or data.get("all"), "Không tìm thấy kết quả trong thư viện", "not_found", 404)
        result = {"count": 0, "files_deleted": 0, "files_kept_shared": 0, "failed": [], "failed_count": 0}
        selected_keys = {(x.get("task_id"), x.get("merge_id"), x["path"]) for x in selected}
        for item in selected:
            try:
                p = self.allowed_path(item["path"])
                shared = any(x["path"] == item["path"] and (x.get("task_id"), x.get("merge_id"), x["path"]) not in selected_keys for x in all_items)
                if shared:
                    result["files_kept_shared"] += 1
                else:
                    if p.exists():
                        p.unlink()
                        result["files_deleted"] += 1
                if item.get("merge_id") is not None:
                    self.repo.delete("merges", item["merge_id"])
                else:
                    task = self.repo.task(item["task_id"])
                    self.repo.update("tasks", task["id"], outputs=[o for o in task["outputs"] if o.get("path") != item["path"]])
                result["count"] += 1
            except (OSError, AppError) as exc:
                result["failed"].append({"name": item["name"], "path": item["path"], "error": str(exc)})
        result["failed_count"] = len(result["failed"])
        self.c.bus.emit("tasks_reload", {})
        return result

    async def merge_preview(self, data):
        project = self.project(data.get("project_id"))
        tasks = self.repo.tasks(project["id"])
        selected = data.get("task_ids")
        if selected:
            selected = [number(i) for i in selected]
            by_id = {t["id"]: t for t in tasks}
            tasks = [by_id[i] for i in selected if i in by_id]
        clips, skipped = [], []
        for t in tasks:
            if t["type"] != "video" or t["status"] != "done":
                if selected:
                    skipped.append({"id": t["id"], "name": t["name"], "reason": "Chưa có video hoàn tất"})
                continue
            for output in t["outputs"]:
                try:
                    p = self.allowed_path(output["path"])
                    info = await self.c.providers.media.probe(p)
                    clips.append({**info, "path": str(p), "name": p.name, "task_id": t["id"], "stt": t["stt"], "prompt": t["prompt"]})
                except (AppError, OSError) as exc:
                    skipped.append({"id": t["id"], "name": t["name"], "reason": str(exc)})
        first = clips[0] if clips else {}
        return {"clips": clips, "skipped": skipped, "project": project,
                "plan": {"mode": "reencode", "width": first.get("w", 1280), "height": first.get("h", 720),
                         "fps": first.get("fps", 30), "reasons": ["Chuẩn hóa clip trước khi ghép"]}}

    async def start_merge(self, data):
        require(not self.merge_worker or self.merge_worker.done(), "Đang có video được ghép", "busy", 409)
        preview = await self.merge_preview(data)
        require(len(preview["clips"]) >= 2, "Cần ít nhất hai clip video hợp lệ")
        project = preview["project"]
        settings = self.repo.settings()
        folder = Path(settings.get("output_dir") or self.c.paths["output"]) / "Studio"
        if settings.get('subfolder_by_project', True):
            folder /= safe_name(project['name'])
        folder /= 'Video ghep'
        folder.mkdir(parents=True, exist_ok=True)
        output = folder / (safe_name(data.get("name") or f"{project['name']}-{time.strftime('%Y%m%d-%H%M%S')}") + ".mp4")
        require(not output.exists(), "Tên file đã tồn tại; chọn tên khác", "conflict", 409)
        self.merge_cancel = asyncio.Event()
        self.merge_job = {"id": uuid.uuid4().hex, "status": "running", "progress": 1, "message": "Đang ghép video…",
                          "clips": len(preview["clips"]), "output": str(output), "started_at": time.time()}
        async def work():
            try:
                result = await self.c.providers.media.merge([x["path"] for x in preview["clips"]], output, cancel=self.merge_cancel, options=data)
                if self.merge_cancel.is_set():
                    raise asyncio.CancelledError
                mid = self.repo.insert("merges", {"project_id": project["id"], "name": output.stem, "path": str(output),
                                                  "task_ids": [x["task_id"] for x in preview["clips"]], "clips": len(preview["clips"]),
                                                  "duration": result.get("duration"), "w": result.get("w"), "h": result.get("h"),
                                                  "size": output.stat().st_size, "mode": result.get("mode", "reencode"), "created_at": time.time()})
                self.merge_job.update(status="done", progress=100, message="Đã ghép xong", result=result, merge_id=mid)
            except asyncio.CancelledError:
                self.merge_job.update(status="cancelled", message="Đã dừng ghép")
            except Exception as exc:
                self.merge_job.update(status="error", message=str(exc))
            finally:
                self.merge_job["finished_at"] = time.time()
                self.c.bus.emit("merge_job", self.merge_job.copy())
        self.merge_worker = asyncio.create_task(work(), name="merge-video")
        self.c.bus.emit("merge_job", self.merge_job.copy())
        return {"job": self.merge_job.copy(), "skipped": preview["skipped"]}

    async def close(self):
        jobs = [v for v in self.auto_jobs.values() if isinstance(v, asyncio.Task)]
        if self.merge_worker and not self.merge_worker.done():
            self.merge_cancel.set()
            self.merge_worker.cancel()
            jobs.append(self.merge_worker)
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
