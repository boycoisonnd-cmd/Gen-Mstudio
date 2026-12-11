"""Persistent Studio queue with owned jobs and cooperative cancellation."""
import asyncio
from collections import Counter
import json
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import quote

from .errors import AppError, require
from .muse_voices import format_voice_direction, parse_podcast_turns, split_tts_chunks
from .providers import _PROGRESS_CB
from .quota import quota_state
from .media import music_options


def safe_name(value, fallback="output"):
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(value)).strip(" .")[:120]
    return value or fallback


class Engine:
    def __init__(self, repo, paths, providers, bus):
        self.repo, self.paths, self.providers, self.bus = repo, paths, providers, bus
        self.jobs: dict[int, tuple[asyncio.Task, asyncio.Event, int, str]] = {}
        self.holds: set[int] = set()
        self.stopping = False
        self.dispatcher = None
        self.wake = asyncio.Event()
        self.rotation = 0
        self.last_used = {}

    async def start(self):
        self.repo.run("UPDATE tasks SET status='stopped', message='Ứng dụng đã tắt; bấm Chạy để tiếp tục', updated_at=? WHERE status='running'", (time.time(),))
        self.dispatcher = asyncio.create_task(self._dispatch(), name="studio-task-dispatcher")

    async def close(self):
        self.stopping = True
        self.wake.set()
        if self.dispatcher:
            self.dispatcher.cancel()
            await asyncio.gather(self.dispatcher, return_exceptions=True)
        await self.stop_tasks(list(self.jobs))

    def status(self):
        per = {}
        for _, _, aid, kind in self.jobs.values():
            bucket = per.setdefault(aid, {"image": 0, "video": 0, "audio": 0})
            bucket[kind] = bucket.get(kind, 0) + 1
        studio_active = int(getattr(self.providers, "active_generations", {}).get("total", 0))
        return {"running": max(len(self.jobs), studio_active), "per_account": per,
                "open_browsers": list(getattr(self.providers, "open_browsers", [])),
                "busy_ops": dict(getattr(self.providers, "busy_ops", {})),
                "held_accounts": sorted(self.holds | set(getattr(self.providers, "held_accounts", []))), "paused": self.stopping}

    def publish(self, tid=None):
        if tid is not None:
            task = self.repo.task(tid)
            if task:
                self.bus.emit("task", task)
        self.bus.emit("engine", self.status())

    def notify(self):
        self.wake.set()

    async def _dispatch(self):
        while not self.stopping:
            try:
                settings = self.repo.settings()
                cap = max(1, min(64, int(settings.get("total_threads", 2))))
                for task in self.repo.all("SELECT id,type,count FROM tasks WHERE status='queued' ORDER BY stt,id LIMIT 256"):
                    if len(self.jobs) >= cap:
                        break
                    if task["id"] in self.jobs:
                        continue
                    aid = self._account(task["type"], settings, int(task.get("count") or 1))
                    if aid is None:
                        continue
                    cancel = asyncio.Event()
                    worker = asyncio.create_task(self._work(task["id"], aid, cancel), name=f"generation-{task['id']}")
                    self.jobs[task["id"]] = worker, cancel, aid, task["type"]
                self.wake.clear()
                try:
                    await asyncio.wait_for(self.wake.wait(), timeout=0.4)
                except TimeoutError:
                    pass
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.bus.log(f"Lỗi điều phối: {exc}", "error")
                await asyncio.sleep(1)

    def _account(self, kind, settings, requested=1):
        held = self.holds | set(getattr(self.providers, "held_accounts", []))
        accounts = [a for a in self.repo.accounts(public=False) if a.get("enabled") and a["id"] not in held]
        active = {v[2] for v in self.jobs.values()}
        max_accounts = max(1, int(settings.get("concurrent_accounts", 1)))
        if not accounts:
            return None
        counts = Counter((v[2], v[3]) for v in self.jobs.values())
        if settings.get("mode") == "rotate":
            self.rotation %= len(accounts)
            accounts = accounts[self.rotation:] + accounts[:self.rotation]
        for account in accounts:
            aid = account["id"]
            if aid not in active and len(active) >= max_accounts:
                continue
            if quota_state(account, settings.get("quota_stop_percent", 100))["blocked"] is True or account.get("cookie_status") == "invalid":
                continue
            if time.monotonic() - self.last_used.get(aid, -1e10) < max(0, float(settings.get("delay_between_tasks") or 0)):
                continue
            if kind != "audio":
                rest = account.get("img_rest_until" if kind == "image" else "vid_rest_until")
                if rest and float(rest) > time.time():
                    continue
                slots = max(0, int(account.get("img_threads" if kind == "image" else "vid_threads", 1)))
            else:
                slots = max(1, int(account.get("img_threads") or 2))
            if counts[aid, kind] < slots:
                self.rotation += 1
                return aid
        return None

    async def _run_audio_task(self, tid: int, aid: int, task: dict, folder: Path, cancel: asyncio.Event) -> list[dict]:
        prompt = str(task.get("prompt") or "").strip()
        require(prompt, "Nội dung đọc MP3 không được để trống")
        voice1 = str(task.get("voice") or "").strip()
        voice1_name = str(task.get("voice_name") or "").strip() or voice1
        require(voice1, "Thiếu giọng đọc Muse cho tác vụ MP3")
        cfg = {}
        raw_style = str(task.get("style") or "")
        if raw_style.startswith("audio:"):
            try:
                parsed = json.loads(raw_style[6:])
                if isinstance(parsed, dict):
                    cfg = parsed
            except ValueError:
                cfg = {}
        audio_mode = str(cfg.get("mode") or "single").lower()
        voice2 = str(cfg.get("voice2") or "").strip()
        voice2_name = str(cfg.get("voice2_name") or "").strip() or voice2
        pause_ms = max(0, min(5000, int(cfg.get("pause_ms") if cfg.get("pause_ms") is not None else 400)))
        if audio_mode == "podcast":
            require(voice2, "Thiếu giọng Người 2 cho chế độ Podcast")
            turns = parse_podcast_turns(prompt)
            require(bool(turns), "Kịch bản Podcast không có lượt thoại hợp lệ")
            plan = [
                (
                    voice1 if t["speaker"] == 1 else voice2,
                    voice1_name if t["speaker"] == 1 else voice2_name,
                    t["label"],
                    t["text"],
                )
                for t in turns
            ]
        else:
            chunks = split_tts_chunks(prompt)
            require(bool(chunks), "Nội dung đọc MP3 không hợp lệ")
            plan = [(voice1, voice1_name, "Đoạn", c) for c in chunks]

        total = len(plan)
        retries = max(0, min(5, int(self.repo.settings().get("retry_count") or 1)))
        target = folder / (safe_name(task.get("name") or str(task["stt"])) + f"_{tid}_1_{time.time_ns()}.mp3")
        with tempfile.TemporaryDirectory(prefix=".tts-", dir=folder) as td:
            seg_paths: list[Path] = []
            last_duration = 0.0
            for idx, (vid, vname, label, text_part) in enumerate(plan, 1):
                if cancel.is_set():
                    raise asyncio.CancelledError
                pct = 10 + round(75 * (idx - 1) / max(1, total))
                step_msg = (
                    f"Đang đọc lượt {idx}/{total} ({label} · {vname})…"
                    if audio_mode == "podcast"
                    else (f"Đang đọc đoạn {idx}/{total} ({vname})…" if total > 1 else f"Đang tạo MP3 ({vname})…")
                )
                self.repo.update("tasks", tid, message=step_msg, progress=pct, updated_at=time.time())
                self.publish(tid)
                if idx == 1 or audio_mode == "podcast" or total > 1:
                    self.bus.log(f"Tác vụ #{tid}: {step_msg}", account_id=aid)
                seg_file = Path(td) / f"seg-{idx:04d}.mp3"
                res = None
                for attempt in range(retries + 1):
                    try:
                        res = await self.providers.tts_for_account(aid, text_part, vid, seg_file, cancel=cancel)
                        break
                    except AppError as exc:
                        recoverable = exc.code in {"upstream_timeout", "upstream_network_error", "muse_tts_http_error", "muse_tts_empty", "invalid_audio"}
                        if not recoverable or attempt >= retries:
                            raise
                        self.bus.log(f"Tác vụ #{tid}: thử lại lượt {idx}/{total} ({exc})", "warn", aid)
                        await asyncio.sleep(min(2 * (attempt + 1), 6))
                seg_paths.append(Path(res["path"]))
                last_duration = float(res.get("duration") or 0.0)

            if cancel.is_set():
                raise asyncio.CancelledError
            if len(seg_paths) == 1 and audio_mode != "podcast":
                seg_paths[0].replace(target)
                duration = last_duration
                size = target.stat().st_size
            else:
                self.repo.update("tasks", tid, message="Đang ghép & cân bằng âm lượng MP3…", progress=90, updated_at=time.time())
                self.publish(tid)
                self.bus.log(f"Tác vụ #{tid}: Đang ghép {len(seg_paths)} đoạn thành 1 file MP3…", account_id=aid)
                merged = await self.providers.media.concat_audio_mp3(seg_paths, target, pause_ms=pause_ms, normalize=True, cancel=cancel)
                target = Path(merged["path"])
                duration = float(merged.get("duration") or 0.0)
                size = int(merged.get("size") or target.stat().st_size)

        return [{
            "path": str(target),
            "name": target.name,
            "size": size,
            "duration": duration,
            "kind": "audio",
            "url": "/files?p=" + quote(str(target)),
            "voice": voice1,
            "voice_name": voice1_name,
            "audio_mode": audio_mode,
            "voice2": voice2,
            "voice2_name": voice2_name,
        }]

    async def _work(self, tid, aid, cancel):
        try:
            task = self.repo.task(tid)
            if not task or task["status"] != "queued":
                return
            self.repo.update("tasks", tid, status="running", account_id=aid, started_at=time.time(),
                             updated_at=time.time(), error=None, message="Đang mở Muse…", progress=5,
                             attempts=(task.get("attempts") or 0) + 1)
            self.publish(tid)
            kind_label = "Ảnh" if task["type"] == "image" else "MP3" if task["type"] == "audio" else "Video"
            self.bus.log(f"Bắt đầu tác vụ #{tid} ({kind_label}) trên tài khoản #{aid}", account_id=aid)
            project = self.repo.one("SELECT * FROM projects WHERE id=?", (task["project_id"],))
            settings = self.repo.settings()
            folder = Path(settings.get("output_dir") or self.paths["output"]) / "Studio"
            if settings.get('subfolder_by_project', True):
                folder /= safe_name(project['name'])
            folder /= "Anh" if task["type"] == "image" else "MP3" if task["type"] == "audio" else "Video"
            folder.mkdir(parents=True, exist_ok=True)
            if task["type"] == "audio":
                outputs = await self._run_audio_task(tid, aid, task, folder, cancel)
                if cancel.is_set():
                    raise asyncio.CancelledError
                require(bool(outputs), "Muse TTS chưa trả về file MP3 hợp lệ", "empty_output", 502)
                self.repo.update("tasks", tid, outputs=outputs, status="done", progress=100,
                                 message="Hoàn tất", finished_at=time.time(), updated_at=time.time())
                dur_txt = f" ({outputs[0].get('duration', 0):.1f}s)" if outputs and outputs[0].get("duration") else ""
                self.bus.log(f"Hoàn tất tác vụ #{tid}: {len(outputs)} file MP3{dur_txt}", account_id=aid)
                return
            soundtrack = music_options(settings, self.paths) if task['type'] == 'video' else {}
            refs = []
            for ref in task.get("refs", []):
                ref = ref.get("file") if isinstance(ref, dict) else ref
                p = self.paths["refs"] / str(ref)
                require(p.is_file(), f"Ảnh tham chiếu không tồn tại: {ref}", "reference_missing")
                require(p.resolve().is_relative_to(self.paths["refs"].resolve()), "Ảnh tham chiếu không hợp lệ")
                refs.append(str(p))
            prompt = task.get("prompt") or ""
            style = task.get("style")
            if style and str(style).startswith("lib:"):
                record = self.repo.entity("styles", int(str(style).split(":", 1)[1]))
                require(record and record.get("status") == "ready", "Phong cách chưa phân tích xong")
                prompt += "\nVisual style: " + str(record.get("style") or record.get("details") or "")
            voice_id = str(task.get("voice") or "").strip()
            if task["type"] == "video" and voice_id:
                voice_svc = getattr(self.providers, "muse_voices", None)
                meta = voice_svc.get_voice(voice_id) if voice_svc else None
                direction = format_voice_direction(voice_id, str(task.get("voice_name") or ""), meta)
                if direction:
                    prompt += "\n" + direction
            self.repo.update("tasks", tid, message="Muse đang xử lý…", progress=20)
            self.publish(tid)
            progress_map = {"sent": 35, "generating": 50, "media_ready": 75, "downloading": 85}

            def on_progress(stage, detail=""):
                if cancel.is_set() or not self.repo.task(tid):
                    return
                msg = str(detail or "").strip()
                fields = {"updated_at": time.time()}
                if stage in progress_map:
                    fields["progress"] = progress_map[stage]
                if msg:
                    fields["message"] = msg
                self.repo.update("tasks", tid, **fields)
                self.publish(tid)
                if msg:
                    self.bus.log(f"Tác vụ #{tid}: {msg}", account_id=aid)

            retries = max(0, min(10, int(self.repo.settings().get("retry_count") or 0)))
            for attempt in range(retries + 1):
                token = _PROGRESS_CB.set(on_progress)
                try:
                    policy = getattr(self.providers, 'generation_policy', None)
                    generate = policy.generate if policy else self.providers.generate
                    outputs = await generate(aid, prompt, task["type"], refs, task.get("ratio", "16:9"),
                                             int(task.get("count") or 1), folder, cancel)
                    break
                except AppError as exc:
                    recoverable = exc.code in {"muse_reply_timeout", "muse_media_timeout", "download_failed", "empty_output", "invalid_image", "invalid_video", "invalid_audio", "upstream_timeout", "upstream_network_error"}
                    if not recoverable or attempt >= retries:
                        raise
                    require(not cancel.is_set(), "Đã dừng", "cancelled", 409)
                    self.repo.update("tasks", tid, message=f"Thử lại {attempt+1}/{retries}: {exc}",
                                     attempts=(task.get("attempts") or 0) + attempt + 2)
                    self.publish(tid)
                    self.bus.log(f"Tác vụ #{tid}: thử lại {attempt+1}/{retries} ({exc})", "warn", aid)
                    await asyncio.sleep(min(2 * (attempt + 1), 10))
                finally:
                    _PROGRESS_CB.reset(token)
            if cancel.is_set():
                raise asyncio.CancelledError
            require(bool(outputs), "Muse chưa trả về file hợp lệ", "empty_output", 502)
            for index, output in enumerate(outputs, 1):
                p = Path(output["path"])
                source_path, source_keyframe = p, output.get('keyframe_path')
                require(p.is_file() and p.stat().st_size > 0, "File đầu ra chưa hoàn chỉnh", "output_missing", 502)
                require(p.resolve().is_relative_to(folder.resolve()), "Provider trả file ngoài thư mục kết quả", "invalid_output", 502)
                if soundtrack:
                    self.repo.update('tasks', tid, message='Đang trộn nhạc Studio…', progress=90)
                    self.publish(tid)
                    mixed = await self.providers.media.mix_audio(p, p.with_name(p.stem+'-music.mp4'), options=soundtrack, cancel=cancel)
                    output.update(mixed)
                    p = Path(mixed['path'])
                target = folder / (safe_name(task.get("name") or str(task["stt"])) + f"_{tid}_{index}_{time.time_ns()}" + p.suffix)
                require(not target.exists(), "Tên kết quả đã tồn tại", "output_conflict", 409)
                p.rename(target)
                p = target
                output["path"] = str(p)
                if output.get("keyframe_path"):
                    frame = Path(output["keyframe_path"])
                    require(frame.is_file() and frame.resolve().is_relative_to(folder.resolve()), "Không tìm thấy khung đầu đã lưu", "keyframe_missing", 502)
                    frame_target = p.with_name(p.stem + "_khung_dau.png")
                    require(not frame_target.exists(), "Tên khung đầu đã tồn tại", "output_conflict", 409)
                    frame.rename(frame_target)
                    output.update(keyframe_path=str(frame_target), keyframe_url="/files?p=" + quote(str(frame_target)))
                output.update(name=p.name, size=p.stat().st_size, kind=task["type"], url="/files?p=" + quote(str(p)))
                policy = getattr(self.providers, 'generation_policy', None)
                if policy:
                    policy.record_publication(output, source_path, source_keyframe)
            self.repo.update("tasks", tid, outputs=outputs, status="done", progress=100,
                             message="Hoàn tất", finished_at=time.time(), updated_at=time.time())
            self.bus.log(f"Hoàn tất tác vụ #{tid}: {len(outputs)} file", account_id=aid)
        except asyncio.CancelledError:
            if self.repo.task(tid):
                self.repo.update("tasks", tid, status="stopped", message="Đã dừng", updated_at=time.time())
            self.bus.log(f"Đã dừng tác vụ #{tid}", "info", aid)
        except Exception as exc:
            if isinstance(exc, AppError) and exc.details.get('partial_outputs'):
                partial = [o for o in exc.details['partial_outputs'] if isinstance(o, dict) and o.get('path')
                           and Path(o['path']).is_file() and Path(o['path']).resolve().is_relative_to(folder.resolve())]
                if partial:
                    self.repo.update('tasks', tid, outputs=partial, progress=round(100*len(partial)/int(task.get('count') or 1)))
            if isinstance(exc, AppError) and exc.code in {"quota_exhausted", "login_required"}:
                fields = {"quota_exhausted": True} if exc.code == "quota_exhausted" else {"cookie_status": "invalid"}
                self.repo.update("accounts", aid, **fields)
                self.bus.emit("account", self.repo.account(aid, public=True))
            if self.repo.task(tid):
                self.repo.update("tasks", tid, status="error", error=str(exc), message=str(exc), updated_at=time.time())
            debug_info = exc.details.get("debug") if isinstance(exc, AppError) else None
            debug_note = ""
            if isinstance(debug_info, dict):
                debug_files = [str(v) for v in (debug_info.get("screenshot"), debug_info.get("html")) if v]
                if debug_files:
                    debug_note = " | Debug: " + ", ".join(debug_files)
            self.bus.log(f"Tác vụ #{tid}: {exc}{debug_note}", "error", aid)
        finally:
            self.last_used[aid] = time.monotonic()
            self.jobs.pop(tid, None)
            self.publish(tid)
            self.notify()

    async def stop_tasks(self, ids):
        workers = []
        cancelled = {}
        for tid in ids:
            if tid in self.jobs:
                worker, cancel, _, _ = self.jobs[tid]
                cancel.set()
                worker.cancel()
                workers.append(worker)
                cancelled[tid] = worker
            elif self.repo.task(tid):
                self.repo.update("tasks", tid, status="stopped", message="Đã dừng", updated_at=time.time())
                self.publish(tid)
        if workers:
            await asyncio.gather(*workers, return_exceptions=True)
        # Cancellation can arrive before _work enters its try/finally.
        for tid, worker in cancelled.items():
            owned = self.jobs.get(tid)
            if owned and owned[0] is worker:
                self.jobs.pop(tid)
                if self.repo.task(tid):
                    self.repo.update("tasks", tid, status="stopped", message="Đã dừng", updated_at=time.time())
                self.publish(tid)
        self.notify()

    async def action(self, action, ids):
        ids = list(dict.fromkeys(int(i) for i in ids))
        require(len(ids) <= 5000, "Tối đa 5.000 tác vụ mỗi yêu cầu")
        if action in {"stop", "delete"}:
            await self.stop_tasks(ids)
        require(action in {"run", "retry", "retry_errors", "rerun", "stop", "delete", "renumber"}, "Thao tác tác vụ không hợp lệ")
        count = 0
        for tid in ids:
            task = self.repo.task(tid)
            if not task:
                continue
            if action in {"run", "retry", "retry_errors", "rerun"}:
                if tid in self.jobs:
                    continue
                if action == "retry_errors" and task.get("status") != "error":
                    continue
                self.repo.update("tasks", tid, status="queued", message="Đang chờ", error=None, updated_at=time.time())
                count += 1
            elif action == "delete":
                self.repo.delete("tasks", tid)
                count += 1
            elif action == "renumber":
                count += 1
                self.repo.update("tasks", tid, stt=count)
            elif action == "stop":
                count += 1
            self.publish(tid)
        self.bus.emit("tasks_reload", {})
        self.notify()
        return {"count": count, "action": action}
