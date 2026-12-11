"""Persisted, cancellable studio workflows for the independent rebuild.

No target bytecode or native extension is imported. Provider work is real;
missing accounts, keys, source files or unsupported models remain explicit errors.
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import importlib.util
import json
import math
import os
import re
import shutil
import sys
import tempfile
import time
import webbrowser
from pathlib import Path
from urllib.parse import quote, urlparse

import httpx
from PIL import Image, UnidentifiedImageError

from .account_api import proxy_url
from .config import load_resource
from .affiliate import check_link, product_ids
from .errors import AppError, require
from .finishing import finish, montage, spoken_timeline
from .muse_voices import format_voice_direction
from .recipes import group_cues, json_reply, parse_srt, prompt, safe_number, script_cues, to_srt
from .quota import quota_state
from .quality import QualityService
from .speechcheck import check_speech, default_model_folder, ensure_model, model_ready
from .voicematch import process_clips
from .transcripts import local_transcript, canonical_story_cues

TABLES = {"srt": "srt_projects", "film": "film_projects", "aff": "aff_projects", "series": "film_series",
          "dub": "dub_projects", "styles": "style_library"}
LABELS = {"srt": "SRT Video", "film": "Làm phim", "aff": "Video Aff", "series": "Phim bộ", "dub": "Lồng tiếng", "styles": "Phong cách"}
QA_FIELDS = {"image": {"face_qa", "fqa", "outfit_qa", "outfit_bad"}, "video": {"clip_face_qa", "voice_qa", "speech_qa", "qa"}}
LANGS = [{"id": k, "label": v} for k, v in [("vi", "Tiếng Việt"), ("en", "English"), ("zh", "中文"),
         ("ja", "日本語"), ("ko", "한국어"), ("fr", "Français"), ("de", "Deutsch"), ("es", "Español"),
         ("th", "ไทย"), ("id", "Bahasa Indonesia"), ("pt", "Português"), ("ru", "Русский"), ("hi", "हिन्दी")]]
DEFAULTS = {"mode": "slide", "source": "srt", "ratio": "16:9", "shot_sec": 4, "style": "co_trang", "style_text": "",
            "subtitles": True, "sub_scale": 1, "subtitle_style": "yellow_outline", "fps": 30, "char_refs": True,
            "auto_fix": True, "motion": "auto", "motion_strength": "medium", "shake": "off", "voice_volume": 1,
            "music_volume": .15, "clip_volume": 1, "clip_audio": True, "voice": "", "voice_name": "", "music": "", "music_name": "",
            "plan_threads": 1, "render_threads": 0, "lang": "vi", "narration": "third", "minutes": 3, "idea": "",
            "accent": "north", "pace": "flow", "music_mode": "none", "dub": False, "narrator": False, "genre": "",
            "genre_text": "", "use_script": False, "story_mode": "drama", "script_engine": "muse", "script_model": "", "own": [],
            "episodes": 5, "recap": True, "teaser": True, "ep_cards": True, "shared_music": True,
            "targets": ["en"], "src_lang": "vi", "bg_volume": 0, "subtitles_file": True, "narrator_speed": 1}


def file_url(path: str | Path | None) -> str:
    return "/files?p=" + quote(str(path), safe="") if path else ""


def slug(value: str) -> str:
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(value)).strip(" .")
    return value[:90] or "project"


def finite(value, default=0):
    return safe_number(value, default, 0, 1_000_000)


def _resolve_yt_dlp() -> list[str] | None:
    found = shutil.which("yt-dlp")
    if found:
        return [found]
    scripts_dir = Path(sys.executable).resolve().parent
    names = ("yt-dlp.exe", "yt-dlp") if os.name == "nt" else ("yt-dlp",)
    for name in names:
        candidate = scripts_dir / name
        if candidate.is_file():
            return [str(candidate)]
    if importlib.util.find_spec("yt_dlp") is not None:
        return [sys.executable, "-m", "yt_dlp"]
    return None


def _is_loopback_host(url: str) -> bool:
    try:
        host = (urlparse(str(url)).hostname or "").strip().lower()
    except ValueError:
        return False
    return host in {"localhost", "127.0.0.1", "::1"} or host.startswith("127.")


def _has_video_stream(info: dict) -> bool:
    if not isinstance(info, dict):
        return False
    if "video" in info and not info["video"]:
        return False
    w = int(info.get("w") or info.get("width") or 0)
    h = int(info.get("h") or info.get("height") or 0)
    if "w" in info or "h" in info or "width" in info or "height" in info:
        return w > 0 and h > 0
    return bool(info.get("video"))


def _translate_yt_dlp_error(exc: AppError) -> AppError:
    msg = (exc.message or "").lower()
    if any(k in msg for k in ("login required", "sign in", "logged-in", "cookies", "rate-limit", "confirm your age", "age-restricted")):
        return AppError(
            "Link video yêu cầu đăng nhập hoặc bị giới hạn truy cập. Hãy tải video về máy rồi chọn file cục bộ.",
            "video_login_required",
            403,
        )
    if any(k in msg for k in ("private video", "video unavailable", "not available", "has been removed", "does not exist", "http error 404")):
        return AppError(
            "Video ở chế độ riêng tư, đã bị xoá hoặc không khả dụng.",
            "video_unavailable",
            404,
        )
    if "unsupported url" in msg:
        return AppError(
            "URL này không được yt-dlp hỗ trợ. Hãy dùng link YouTube/TikTok/Facebook/Instagram hoặc chọn file video trên máy.",
            "unsupported_url",
            400,
        )
    if "max-filesize" in msg or "larger than max" in msg:
        return AppError("Video mẫu vượt quá giới hạn 200 MiB.", "capacity_exceeded", 413)
    return AppError(
        "Chưa tải được video mẫu. Kiểm tra lại đường dẫn, hoặc tải video về máy rồi chọn file cục bộ.",
        "video_download_failed",
        502,
    )


def _stopped_style_state(row: dict) -> dict:
    if bool(str(row.get("style") or "").strip()):
        return {
            "status": "ready",
            "progress": 100,
            "error": None,
            "message": "Đã dừng phân tích lại. Kết quả trước đó được giữ nguyên.",
        }
    return {
        "status": "stopped",
        "error": None,
        "message": "Đã dừng. Các kết quả đã lưu được giữ nguyên.",
    }


def _clean_style_options(payload: dict, *, include_defaults: bool = False) -> dict:
    out: dict = {}
    if include_defaults or "analyze_engine" in payload:
        out["analyze_engine"] = str(payload.get("analyze_engine") or "muse").strip() or "muse"
    if include_defaults or "analyze_model" in payload:
        out["analyze_model"] = str(payload.get("analyze_model") or "").strip()[:200]
    if include_defaults or "account_id" in payload:
        raw_aid = payload.get("account_id")
        if raw_aid in (None, ""):
            out["account_id"] = None
        else:
            require(not isinstance(raw_aid, bool), "account_id không hợp lệ")
            try:
                aid = int(raw_aid)
            except (TypeError, ValueError, OverflowError) as exc:
                raise AppError("account_id không hợp lệ") from exc
            require(aid > 0, "account_id không hợp lệ")
            out["account_id"] = aid
    if include_defaults or "focus_note" in payload:
        out["focus_note"] = str(payload.get("focus_note") or "").strip()[:500]
    if include_defaults or "sample_frames" in payload:
        out["sample_frames"] = int(safe_number(payload.get("sample_frames"), 16, 4, 16))
    if include_defaults or "clip_sec" in payload:
        out["clip_sec"] = int(safe_number(payload.get("clip_sec"), 8, 2, 15))
    if include_defaults or "ref_image" in payload:
        raw_ref = str(payload.get("ref_image") or "").strip()
        out["ref_image"] = Path(raw_ref).name if raw_ref else ""
    return out


class StudioService:
    def __init__(self, repo, paths, providers, emit, *, clock=None, retry_delays=(120, 600, 1800), supervisor_interval=.5):
        self.repo, self.paths, self.providers, self.emit = repo, paths, providers, emit
        self.jobs: dict[tuple[str, int], asyncio.Task] = {}
        self.cancels: dict[tuple[str, int], asyncio.Event] = {}
        self.queue_task: asyncio.Task | None = None
        self.resume_task: asyncio.Task | None = None
        self.clock = clock or time.time
        self.retry_delays = tuple(retry_delays)
        require(self.retry_delays and all(float(d) > 0 for d in self.retry_delays), "Lịch chạy lại không hợp lệ")
        self.supervisor_interval = supervisor_interval
        self.closed = False
        self.active_media: dict[object, dict] = {}
        self.live_runs: dict[tuple[str, int], dict] = {}
        self.active_asks: dict[int, int] = {}
        self.pending_media: dict[tuple[str, int, str], int] = {}
        self.quality = QualityService(paths, providers.media)
        self.speech_checker = check_speech
        self.voice_processor = process_clips
        self.local_transcriber = local_transcript
        try:
            self.catalogs = load_resource("studio_catalogs.json")
        except (FileNotFoundError, ValueError):
            self.catalogs = {}

    def _kind(self, kind):
        kind = {"style": "styles", "film_series": "series", "affiliate": "aff"}.get(str(kind), str(kind))
        require(kind in TABLES, "Nhóm studio không hợp lệ")
        return kind

    async def start(self):
        self.closed = False
        for kind in TABLES:
            for row in self.repo.entities(kind):
                if row.get("status") in {"planning", "scripting", "rendering", "refs", "images", "clips", "working",
                                         "analyzing", "transcribing", "translating", "voicing", "music", "dubbing", "episodes"}:
                    self.repo.save_entity(kind, row["id"], status="stopped", message="Ứng dụng đã tắt. Chạy tiếp để tiếp tục từ dữ liệu đã lưu.")
        self.queue_task = asyncio.create_task(self._queue_loop(), name="studio-queue")
        self.resume_task = asyncio.create_task(self._resume_loop(), name="studio-auto-continue")

    async def close(self):
        self.closed = True
        if self.resume_task:
            self.resume_task.cancel()
            await asyncio.gather(self.resume_task, return_exceptions=True)
            self.resume_task = None
        if self.queue_task:
            self.queue_task.cancel()
            await asyncio.gather(self.queue_task, return_exceptions=True)
            self.queue_task = None
        for event in self.cancels.values():
            event.set()
        pending = list(self.jobs.values())
        for job in pending:
            job.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        self.jobs.clear()
        self.cancels.clear()
        self.live_runs.clear()
        self.pending_media.clear()

    def _row(self, kind, sid):
        kind = self._kind(kind)
        try:
            number = int(sid)
        except (TypeError, ValueError, OverflowError):
            raise AppError("ID dự án không hợp lệ") from None
        require(not isinstance(sid, bool) and number > 0, "ID dự án không hợp lệ")
        row = self.repo.entity(kind, number)
        require(row is not None, f"Không tìm thấy {LABELS[kind]}", "not_found", 404)
        return row

    def _resolve_upload(self, value, bucket):
        raw = str(value or "").strip()
        if not raw:
            return ""
        if "/" not in raw and "\\" not in raw and not raw.startswith(".") and Path(raw).name == raw:
            candidate = self.paths[bucket] / raw
            if candidate.is_file() or not Path(raw).is_file():
                return str(candidate)
        if Path(raw).is_file():
            return raw
        return raw

    def _resolve_settings_uploads(self, settings):
        for field, bucket in [("story_voice", "audio"), ("voice", "audio"), ("music", "audio"),
                              ("logo", "refs"), ("bg_ref", "refs"), ("host_ref", "refs")]:
            if settings.get(field):
                settings[field] = self._resolve_upload(settings[field], bucket)
        if isinstance(settings.get("own"), list):
            own = []
            for item in settings["own"]:
                if isinstance(item, dict) and item.get("photo"):
                    item = {**item, "photo": self._resolve_upload(item["photo"], "refs")}
                own.append(item)
            settings["own"] = own
        return settings

    def _settings(self, row):
        return self._resolve_settings_uploads({**copy.deepcopy(DEFAULTS), **copy.deepcopy(row.get("settings") or {})})

    def _new_settings(self, kind, supplied):
        settings = {**copy.deepcopy(DEFAULTS), **self.catalogs.get("srtvideo", {}).get("DEFAULTS", {})}
        if kind in {"film", "series", "aff"}:
            settings.update(source="idea", mode="film", clip_audio=True, narration="third")
        if kind in {"film", "series"}:
            settings.update(bookends=True, scene_cards=True, name_cards=True, cold_open=True, voice_eq=True, audio_level=True, duck=True, talk_speed=1.1, music_mode="none")
        if kind == "aff":
            settings.update(self.catalogs.get("affstudio", {}).get("AFF_DEFAULTS", {}))
        if kind == "dub":
            settings.update(src_lang="vi", targets=["en"], bg_volume=1)
        return self._resolve_settings_uploads(self._capture_style({**settings, **supplied}))

    def _capture_style(self, settings):
        selected = str(settings.get("style") or "")
        require(selected != "__learn__", "Chọn phong cách sau khi phân tích video mẫu")
        if selected.startswith("lib:"):
            try:
                style = self.repo.entity("styles", int(selected[4:]))
            except ValueError:
                raise AppError("Mã phong cách không hợp lệ") from None
            if style:
                require(style.get("status") == "ready" and style.get("style"), "Phong cách chưa phân tích xong")
                settings.update(style_lib_key=selected, style_lib_text=style["style"], style_lib_name=style.get("name") or style.get("label"),
                                style_lib_refs=copy.deepcopy(style.get("sample_images") or []))
            else:
                require(settings.get("style_lib_key") == selected and settings.get("style_lib_text"), "Phong cách đã học không còn tồn tại")
        return settings

    def _save(self, kind, sid, **fields):
        self.repo.save_entity(kind, int(sid), **fields, updated_at=time.time())
        d = self.detail(kind, sid)
        event = {"srt": "srt_project", "film": "film_project", "aff": "aff_project", "series": "film_series",
                 "dub": "dub_project", "styles": "style"}[kind]
        self.emit(event, {"style" if kind == "styles" else "project": self._summary(d)})
        return d

    def _summary(self, d):
        out = {k: v for k, v in d.items() if k not in {"bible", "data", "cue_list", "shot_list", "characters", "lines", "speakers"}}
        line_count = d.get("lines") or []
        out.update(characters=len(d.get("characters") or []), lines=line_count if isinstance(line_count, int) else len(line_count), speakers=len(d.get("speakers") or []))
        return out

    def list(self, kind):
        kind = self._kind(kind)
        records = [self._summary(self.detail(kind, row["id"])) for row in self.repo.entities(kind)]
        if kind == "styles":
            return {"styles": records}
        presets = self.catalogs.get("srtvideo", {}).get("STYLE_PRESETS", {})
        genres = self.catalogs.get("srtvideo", {}).get("GENRES", {})
        narration = self.catalogs.get("srtvideo", {}).get("NARRATIONS", {})
        accents = self.catalogs.get("filmstudio", {}).get("ACCENTS", {"north": "Miền Bắc", "south": "Miền Nam", "central": "Miền Trung"})
        langs = self.catalogs.get("langs", {}).get("LANGS", {})
        view = {"projects": records, "styles": [{"id": k, "label": v[0]} for k, v in presets.items()],
                "genres": [{"id": k, "label": v} for k, v in genres.items()], "langs": [{"id": k, "label": v[0]} for k, v in langs.items()] if langs else LANGS,
                "narrations": [{"id": k, "label": v} for k, v in narration.items()],
                "accents": [{"id": k, "label": v} for k, v in accents.items()], "max_langs": 8}
        if kind == "aff":
            catalog = self.catalogs.get("affstudio", {})
            for output, source in [("hosts", "HOST_MODES"), ("genders", "HOST_GENDERS"), ("poses", "POSES"), ("hook_styles", "HOOK_STYLES")]:
                view[output] = [{"id": k, "label": v} for k, v in catalog.get(source, {}).items()]
            view["ages"] = [{"id": k, "label": v[0]} for k, v in catalog.get("HOST_AGES", {}).items()]
            view["aff_styles"] = [{"id": k, "label": v[0], "hint": v[1]} for k, v in catalog.get("AFF_STYLES", {}).items()]
            view["lengths"], view["beats"] = catalog.get("LENGTHS", [15, 30, 45, 60]), catalog.get("AFF_BEATS", {})
        return view

    def capacity(self):
        accounts = [a for a in self.repo.accounts() if a.get("enabled")]
        settings = self.repo.settings()
        image_caps = [self._account_capacity(a, "image") for a in accounts]
        video_caps = [self._account_capacity(a, "video") for a in accounts]
        per, video = [c[0] for c in image_caps], [c[0] for c in video_caps]
        total = max(1, int(settings.get("total_threads") or 2))
        return {"accounts": len(accounts), "per_account": per, "vid_per_account": video, "slots": min(total, sum(per)),
                "vid_slots": min(total, sum(video)), "total_threads": total, "cpu_render": min(4, os.cpu_count() or 1),
                "img_off": [{"id": a["id"], "name": a.get("name"), "why": cap[1]} for a, cap in zip(accounts, image_caps) if cap[1]],
                "vid_off": [{"id": a["id"], "name": a.get("name"), "why": cap[1]} for a, cap in zip(accounts, video_caps) if cap[1]],
                "running": {"image": sum(x["media"] == "image" for x in self.active_media.values()),
                "video": sum(x["media"] == "video" for x in self.active_media.values()), "accounts": len({x["account"] for x in self.active_media.values()})}}

    def _account_capacity(self, account, group):
        if account.get("held"):
            return 0, "đang Giữ để thao tác thủ công"
        if quota_state(account, self.repo.settings().get("quota_stop_percent") or 100)["blocked"] is True:
            return 0, "hạn mức đã hết; kiểm tra lại tài khoản"
        until = safe_number(account.get("vid_rest_until" if group == "video" else "img_rest_until"), 0, 0, 1e12)
        if until > time.time():
            return 0, account.get("rest_note") or "đang chờ hết thời gian nghỉ"
        count = max(0, int(account.get("vid_threads" if group == "video" else "img_threads") or 0))
        return count, "số luồng đang đặt bằng 0" if not count else ""

    def detail(self, kind, sid):
        kind = self._kind(kind)
        row = copy.deepcopy(self._row(kind, sid))
        if isinstance(row.get("data"), dict):
            row = {**row["data"], **row}
        settings = self._settings(row)
        cues = row.get("cues") if isinstance(row.get("cues"), list) else row.get("cue_list", [])
        shots = row.get("shots") if isinstance(row.get("shots"), list) else row.get("shot_list", [])
        bible = row.get("bible") or {}
        characters = copy.deepcopy(row.get("characters") or bible.get("characters") or [])
        for character in characters:
            if character.get("ref"):
                character["ref"] = self._resolve_upload(character["ref"], "refs")
                character["ref_url"] = file_url(character["ref"])
            for outfit in character.get("outfits") or []:
                if outfit.get("ref"):
                    outfit["ref"] = self._resolve_upload(outfit["ref"], "refs")
                outfit["ref_url"] = file_url(outfit.get("ref"))
        for shot in shots:
            shot.setdefault("n", shot.get("id"))
            shot.setdefault("duration", finite(shot.get("end")) - finite(shot.get("start")))
            for attr in ["image", "clip", "audio"]:
                if shot.get(attr):
                    shot[attr + "_url"] = file_url(shot[attr])
        observed_duration = row.get("duration")
        row.update(kind=kind, settings=settings, busy=(kind, int(sid)) in self.jobs, characters=characters,
                   main=bible.get("main") or [c.get("id") for c in characters], locations=bible.get("locations") or [],
                   cue_list=cues, cues=len(cues), shots=len(shots), shot_list=shots, duration=max([finite(c.get("end")) for c in cues] or [0]),
                   summary_text=bible.get("summary") or bible.get("logline") or "", planned=sum(bool(s.get("scene")) for s in shots),
                   images=sum(bool(s.get("image")) for s in shots), clips=sum(bool(s.get("clip")) for s in shots), capacity=self.capacity())
        if kind in {"dub", "styles"} and observed_duration:
            row["duration"] = observed_duration
        row.setdefault("status", "new")
        row.setdefault("progress", 0)
        row.setdefault("message", "")
        for kindfield, bucket in [("voice", "audio"), ("music", "audio"), ("logo", "refs")]:
            row[kindfield + "_url"] = file_url(self._resolve_upload(settings.get(kindfield), bucket))
        row["video_url"] = file_url(row.get("video_path"))
        live = self.live_runs.get((kind, int(sid)))
        row["run_live"] = {"started": live["started"], "threads": sum(x["project"] == (kind, int(sid)) for x in self.active_media.values()),
                           "peak_threads": live["peak_threads"], "accounts": len(live["accounts"]), "step": row.get("message") or ""} if live else None
        row["rendered"] = bool(row.get("video_path") and Path(row["video_path"]).is_file())
        output_root = Path(self.repo.settings().get("output_dir") or self.paths["output"])
        if kind == "styles":
            output_folder = self._style_folder_path(sid, row, output_root)
        else:
            output_folder = output_root / LABELS[kind] / f"{int(sid):04d}-{slug(row['name'])}"
        row["out_dir"], row["out_exists"] = str(output_folder), output_folder.is_dir()
        row["music"] = bool(settings.get("music"))
        row.setdefault("outputs", {})
        row.setdefault("lines", [])
        row.setdefault("speakers", [])
        for speaker in row["speakers"]:
            speaker["lines"] = sum(line.get("speaker") == speaker.get("id") for line in row["lines"])
        row.setdefault("cast", {})
        row.setdefault("dub_cast", {})
        row["has_product"] = bool((row.get("product") or {}).get("title"))
        product = row.get("product") or {}
        row["photos"] = [{"file": resolved, "url": file_url(resolved)}
                         for p in product.get("photos") or []
                         for resolved in [self._resolve_upload(p, "refs")]]
        row["shots_planned"] = len(shots)
        row["script_partial"] = False
        row["props"] = bible.get("props") or []
        for prop in row["props"]:
            if prop.get("ref"):
                prop["ref"] = self._resolve_upload(prop["ref"], "refs")
            prop["ref_url"] = file_url(prop.get("ref"))
        row["narrator_voice"] = bible.get("narrator_voice") or ""
        row["dub_lines"] = [line for shot in shots for line in shot.get("lines") or []]
        for shot in shots:
            if shot.get("dub_file"):
                shot["dub_url"] = file_url(shot["dub_file"])
        row.setdefault("episode_list", [])
        if kind == "series":
            row["episodes"] = int(settings.get("episodes") or len(row["episode_list"]))
            row["made"] = 0
            for episode in row["episode_list"]:
                episode["n"] = episode.get("number", episode.get("id"))
                episode.setdefault("hook", episode.get("ending") or "")
                episode["film"] = self._summary(self.detail("film", episode["film_id"])) if episode.get("film_id") and self.repo.entity("film", episode["film_id"]) else None
                if episode["film"] and episode["film"].get("rendered"):
                    row["made"] += 1
        row.setdefault("logline", bible.get("logline") or bible.get("summary") or "")
        row["has_plan"] = bool(row["episode_list"] or bible.get("characters") or shots)
        row["started"] = bool(row.get("started_at") or any(s.get("image") for s in shots))
        row.setdefault("running_ep", None)
        row.setdefault("source", settings.get("source"))
        row.setdefault("mode", settings.get("mode"))
        row.setdefault("targets", settings.get("targets", []))
        row["heard"] = sum(bool(line.get("text")) for line in row["lines"])
        if kind in {"aff", "film"}:
            row["lines"] = sum(len(shot.get("lines") or []) for shot in shots)
            if kind == "film":
                row["hook"] = int(settings.get("hook") or 0)
                cam_map = self.catalogs.get("filmstudio", {}).get("CAMERA_MOVES", {})
                row["camera_moves"] = [{"id": k, "label": v} for k, v in cam_map.items()]
                if row.get("series_id"):
                    series_row = self.repo.entity("series", int(row["series_id"]))
                    if series_row:
                        series_data = series_row.get("data") if isinstance(series_row.get("data"), dict) else {}
                        ep_list = series_row.get("episode_list") or series_data.get("episode_list") or []
                        row["series"] = {
                            "id": series_row["id"],
                            "name": series_row.get("title") or series_data.get("title") or series_row["name"],
                            "episode": int(row.get("episode") or 1),
                            "total": len(ep_list) or int(self._settings(series_row).get("episodes") or 0),
                        }
            if kind == "aff":
                row["host_ref_url"] = file_url(self._resolve_upload(settings.get("host_ref"), "refs"))
                row["bg_ref_url"] = file_url(self._resolve_upload(settings.get("bg_ref"), "refs"))
                cam_map = self.catalogs.get("affstudio", {}).get("CAMERA_MOVES", {})
                row["camera_moves"] = [{"id": k, "label": v} for k, v in cam_map.items()]
                row["hashtags"] = list(row.get("hashtags") or [])
                row["angle"] = str(row.get("angle") or "")
                row["hook_text"] = str(row.get("hook_text") or "")
                row["caption_text"] = self._caption(row, settings)
                row["caption"] = str(row.get("caption_body") or row["caption_text"]).strip()
        row["video_name"] = Path(row.get("source_path") or row.get("video_path") or "").name
        row["src_exists"] = bool(row.get("source_path") and Path(row["source_path"]).is_file())
        if kind == "dub":
            if row["src_exists"]:
                src_resolved = str(Path(row["source_path"]).expanduser().resolve())
                row["source_url"] = file_url(src_resolved)
                row.setdefault("video_url", row["source_url"])
            else:
                row["source_url"] = ""
            outputs = row.get("outputs") or {}
            for out_info in outputs.values():
                if isinstance(out_info, dict) and out_info.get("path") and Path(out_info["path"]).is_file():
                    out_info["url"] = file_url(out_info["path"])
            for line in row.get("lines") or []:
                if isinstance(line, dict):
                    audio_map = line.get("audio") or {}
                    line["audio_urls"] = {
                        lg: file_url(ap) for lg, ap in audio_map.items()
                        if ap and Path(ap).is_file()
                    }
        if kind == "styles":
            row["key"] = f"lib:{sid}"
            row.setdefault("details", {})
            row["images"] = [file_url(p) for p in row.get("sample_images", [])]
            row["sample_clip_url"] = file_url(row.get("sample_clip"))
            row["ref_image"] = str(row.get("ref_image") or "")
            eff_engine = str(row.get("analyze_engine") or "muse").strip() or "muse"
            row["analyze_engine"] = eff_engine
            row["analyze_model"] = str(row.get("analyze_model") or "")
            row["analyze_engine_label"] = self._style_engine_label(eff_engine)
            row["focus_note"] = str(row.get("focus_note") or "")
            row["sample_frames"] = int(safe_number(row.get("sample_frames"), 16, 4, 16))
            row["clip_sec"] = int(safe_number(row.get("clip_sec"), 8, 2, 15))
            row["account_id"] = row.get("account_id")
            row.setdefault("style", "")
            row.setdefault("summary_vi", "")
            row.setdefault("label", row.get("name", ""))
        return row

    async def create(self, kind, payload):
        kind = self._kind(kind)
        require(isinstance(payload, dict), "Dữ liệu dự án phải là object")
        settings = self._new_settings(kind, payload.get("settings") or {})
        if kind == "srt" and payload.get("source_kind") in {"story", "idea"}:
            settings["source"] = payload["source_kind"]
        require(settings["ratio"] in {"16:9", "9:16", "1:1", "4:3", "3:4"}, "Tỷ lệ không hợp lệ")
        settings["minutes"] = safe_number(settings.get("minutes"), 3, 1, 90)
        settings["shot_sec"] = safe_number(settings.get("shot_sec"), 4, 2, 15)
        cues, shots = [], []
        if payload.get("srt"):
            cues = parse_srt(payload["srt"])
            shots = group_cues(cues, settings["shot_sec"])
        if kind in {"film", "series"}:
            settings["source"] = "idea"
        explicit_name = str(payload.get("name") or payload.get("title") or "").strip()
        name = (explicit_name or f"{LABELS[kind]} {len(self.repo.entities(kind)) + 1}")[:200]
        if kind == "styles":
            raw_source = str(payload.get("source") or payload.get("path") or "").strip()
            require(raw_source, "Vui lòng chọn file video hoặc nhập URL video mẫu", "invalid_source", 400)
            if raw_source.startswith(("http://", "https://")):
                parsed = urlparse(raw_source)
                require(parsed.scheme in {"http", "https"} and bool(parsed.netloc and parsed.hostname),
                        "URL video mẫu không hợp lệ", "invalid_source", 400)
                style_source_kind = "url"
            else:
                require(Path(raw_source).expanduser().is_file(),
                        f"Không tìm thấy file video mẫu: {raw_source}", "file_not_found", 400)
                style_source_kind = "file"
        project_id = None if kind == "styles" else self.repo.insert("projects", {"name": name, "created_at": time.time()})
        data = {"source_path": str(payload.get("path") or payload.get("source") or ""),
                "source": payload.get("source") or settings.get("source"), "source_kind": "file",
                "product": copy.deepcopy(payload.get("product") or {}), "episode_list": copy.deepcopy(payload.get("outlines") or []),
                "lines": copy.deepcopy(payload.get("lines") or []), "speakers": [], "outputs": {}, "cast": {}}
        if kind == "styles":
            data["source"] = raw_source
            data["source_kind"] = style_source_kind
            data["source_path"] = raw_source if style_source_kind == "file" else ""
            data["auto_name"] = not bool(explicit_name)
            data.update(_clean_style_options(payload, include_defaults=True))
        if kind == "aff" and (payload.get("text") or payload.get("pasted")):
            data["product"] = self._pasted_product(payload.get("text") or payload["pasted"])
        if kind == "aff" and payload.get("tour"):
            tour = copy.deepcopy(payload["tour"])
            require(isinstance(tour, dict) and tour.get("title") and tour.get("itinerary"), "Nhập tên tour và lịch trình")
            data["product"] = {**tour, "kind": "tour", "source": "manual", "description": tour.get("description") or tour["itinerary"]}
        if kind == "aff" and payload.get("photos"):
            data["product"]["photos"] = [self._resolve_upload(p, "refs") for p in list(payload["photos"])[:8]]
        if kind == "aff" and settings.get("narrator_voice") and settings.get("host") != "silent":
            vid = str(settings["narrator_voice"]).strip()
            if vid:
                voice_svc = getattr(self.providers, "muse_voices", None)
                meta = voice_svc.get_voice(vid) if voice_svc else None
                entry = {
                    "voice": vid,
                    "name": str(settings.get("narrator_voice_name") or (meta.get("name") if meta else "") or vid),
                    "accent": (meta.get("accent") if meta else "") or "",
                    "tone": (meta.get("tone") if meta else "") or "",
                    "gender": (meta.get("gender") if meta else "") or "",
                    "speed": safe_number(settings.get("narrator_speed"), 1, .7, 1.3),
                    "manual": True,
                }
                lead = "host" if (settings.get("host") == "presenter" or settings.get("aff_style") in {"fashion", "lookbook"}) else "narrator"
                data["dub_cast"] = {lead: entry}
                if lead == "host":
                    data["dub_cast"]["narrator"] = dict(entry)
        if kind in {"film", "series"} and settings.get("narrator_voice") and settings.get("dub"):
            vid = str(settings["narrator_voice"]).strip()
            if vid:
                voice_svc = getattr(self.providers, "muse_voices", None)
                meta = voice_svc.get_voice(vid) if voice_svc else None
                data["dub_cast"] = {
                    "narrator": {
                        "voice": vid,
                        "name": str(settings.get("narrator_voice_name") or (meta.get("name") if meta else "") or vid),
                        "accent": (meta.get("accent") if meta else "") or "",
                        "tone": (meta.get("tone") if meta else "") or "",
                        "gender": (meta.get("gender") if meta else "") or "",
                        "speed": safe_number(settings.get("narrator_speed"), 1, .7, 1.3),
                        "manual": True,
                    }
                }
        extra = {"source": data["source"], "source_kind": data["source_kind"]} if kind == "styles" else {}
        sid = self.repo.insert(TABLES[kind], {"name": name, "project_id": project_id, "settings": settings, "data": data,
                              "bible": {}, "shots": shots, "cues": cues, "status": "new", "progress": 0,
                              "srt_name": str(payload.get("srt_name") or ""),
                              "message": "", "created_at": time.time(), "updated_at": time.time(), **extra})
        if project_id is not None:
            self.emit("projects", {"projects": self.repo.projects()})
        if kind == "styles":
            output_root = Path(self.repo.settings().get("output_dir") or self.paths["output"])
            folder_path = str(output_root / LABELS["styles"] / f"{int(sid):04d}")
            d = self._save(kind, sid, folder_path=folder_path)
            await self.run(kind, sid, "analyze")
            d = self.detail(kind, sid)
            return d
        return self._save(kind, sid)

    async def update(self, kind, sid, section, payload):
        kind = self._kind(kind)
        require(isinstance(payload, dict), "Dữ liệu thay đổi phải là object")
        row = self._row(kind, sid)
        require((kind, int(sid)) not in self.jobs, "Dừng công việc trước khi thay đổi dự án", "busy", 409)
        if section == "open" and kind == "series":
            return await self.open_episode(sid, payload.get("episode", payload.get("number", payload.get("id", payload.get("n")))))
        if section == "paste" and kind == "aff":
            self._save(kind, sid, product=self._pasted_product(payload.get("text")), message="Đã nhận dữ liệu sản phẩm")
            return await self._resume_product(sid)
        if section == "settings":
            settings = self._resolve_settings_uploads(self._capture_style({**self._settings(row), **payload}))
            if "ratio" in payload:
                require(payload["ratio"] in {"16:9", "9:16", "1:1", "4:3", "3:4"}, "Tỷ lệ không hợp lệ")
            settings["shot_sec"] = safe_number(settings.get("shot_sec"), 4, 2, 15)
            settings["minutes"] = safe_number(settings.get("minutes"), 3, 1, 90)
            require(isinstance(settings.get("targets"), list) and len(settings["targets"]) <= 8, "Chọn tối đa 8 ngôn ngữ")
            extra_fields = {}
            if kind == "srt" and "shot_sec" in payload:
                cues = row.get("cues") or []
                existing_shots = row.get("shots") or []
                started = any(s.get("scene") or s.get("image") or s.get("task_status") for s in existing_shots)
                if cues and not started:
                    extra_fields["shots"] = group_cues(cues, settings["shot_sec"])
            if kind == "aff" and "host_ref" in payload:
                bible = copy.deepcopy(row.get("bible") or {})
                host_char = next((c for c in bible.get("characters") or [] if c.get("id") == "host"), None)
                if host_char is not None:
                    ref_path = settings.get("host_ref") or ""
                    host_char["ref"] = ref_path
                    host_char["ref_status"] = "done" if ref_path else "new"
                    host_char["ref_src"] = "upload" if ref_path else ""
                    extra_fields["bible"] = bible
            return self._save(kind, sid, settings=settings, **extra_fields)
        if section in {"character", "speaker", "shot", "line", "episode"}:
            attr = {"character": "characters", "speaker": "speakers", "shot": "shots", "line": "lines", "episode": "episode_list"}[section]
            if attr == "characters":
                bible = copy.deepcopy(row.get("bible") or {})
                values = bible.setdefault("characters", []) + bible.setdefault("props", [])
            else:
                values = copy.deepcopy(row.get(attr) or [])
            identity = payload.get("id", payload.get("cid", payload.get("sid", payload.get("speaker"))))
            if identity is None and section == "episode":
                identity = payload.get("number", payload.get("n"))
            target = next((x for x in values if str(x.get("id", x.get("number"))) == str(identity)), None)
            if section == "character" and identity == "narrator":
                bible["narrator_voice"] = str(payload.get("voice") or "")
                return self._save(kind, sid, bible=bible)
            require(target is not None, "Không tìm thấy mục cần sửa", "not_found", 404)
            if section == "character" and payload.get("outfit"):
                target = next((x for x in target.get("outfits") or [] if str(x.get("id")) == str(payload["outfit"])), None)
                require(target is not None, "Không tìm thấy trang phục cần sửa", "not_found", 404)
            patch = {k: v for k, v in payload.items() if k not in {"id", "cid", "sid", "outfit"}}
            if section == "line" and isinstance(patch.get("tr"), dict):
                patch["tr"] = {**(target.get("tr") or {}), **patch["tr"]}
            if section == "line" and "text" in patch and patch["text"] != target.get("text"):
                patch["tr"], patch["audio"], patch["audio_keys"] = {}, {}, {}
            target.update(patch)
            if section == "shot":
                if {"scene", "prompt", "characters", "type", "face"} & patch.keys():
                    target["image_stale"] = True
                if {"scene", "prompt", "characters", "motion", "lines", "dialogue", "camera", "type", "face"} & patch.keys():
                    target["stale"] = True
            if "file" in patch and section == "character":
                target["ref"] = self._resolve_upload(patch["file"], "refs")
            elif "ref" in patch and section == "character":
                target["ref"] = self._resolve_upload(patch["ref"], "refs")
            if section == "character" and ("ref" in patch or "file" in patch):
                target.update(ref_status="done" if target.get("ref") else "new", ref_src="upload" if target.get("ref") else "")
            return self._save(kind, sid, **({"bible": bible} if attr == "characters" else {attr: values}))
        if section == "cast":
            if kind != "dub":
                return await self._cast(kind, sid, payload)
            cast = copy.deepcopy(row.get("cast") or {})
            language = str(payload.get("lang") or self._settings(row).get("lang") or "vi")
            identity = str(payload.get("speaker") or payload.get("character") or payload.get("char") or payload.get("id") or "narrator")
            voice = payload.get("voice")
            if isinstance(voice, dict):
                entry = dict(voice)
            else:
                vid = str(voice or "").strip()
                voice_svc = getattr(self.providers, "muse_voices", None)
                meta = voice_svc.get_voice(vid) if (voice_svc and vid) else None
                entry = {
                    "id": vid,
                    "name": str(payload.get("name") or (meta.get("name") if meta else "") or vid),
                    "accent": (meta.get("accent") if meta else "") or "",
                    "tone": (meta.get("tone") if meta else "") or "",
                    "gender": (meta.get("gender") if meta else "") or "",
                }
            cast.setdefault(language, {})[identity] = entry
            return self._save(kind, sid, cast=cast)
        if section == "product":
            product = copy.deepcopy(row.get("product") or {})
            product.update({k: v for k, v in payload.items() if k != "add_photos"})
            if "photos" in payload or "add_photos" in payload:
                photos = product.get("photos") or []
                require(isinstance(photos, list) and isinstance(payload.get("add_photos", []), list), "Danh sách ảnh không hợp lệ")
                resolved = [self._resolve_upload(p, "refs") for p in photos + payload.get("add_photos", [])]
                product["photos"] = list(dict.fromkeys(resolved))[:8]
            self._save(kind, sid, product=product)
            return await self._resume_product(sid) if kind == "aff" and product.get("title") else self.detail(kind, sid)
        if section in {"audio", "logo"}:
            settings = self._settings(row)
            which = "logo" if section == "logo" else str(payload.get("kind") or "voice")
            require(which in {"voice", "music", "logo"}, "Loại tài nguyên không hợp lệ")
            bucket = "refs" if which == "logo" else "audio"
            settings[which] = self._resolve_upload(payload.get("file") or "", bucket)
            settings[which + "_name"] = payload.get("name") or ""
            return self._save(kind, sid, settings=settings)
        if section in {"style", "details"} and kind == "styles":
            patch = {k: payload[k] for k in ["name", "style", "details", "summary_vi"] if k in payload}
            patch.update(_clean_style_options(payload, include_defaults=False))
            if "name" in patch:
                cleaned_name = str(patch["name"] or "").strip()
                if cleaned_name:
                    patch["name"] = cleaned_name[:200]
                    patch["auto_name"] = False
                else:
                    patch.pop("name", None)
            return self._save(kind, sid, **patch)
        raise AppError("Không có thao tác sửa này", "invalid_action")

    async def delete(self, kind, sid):
        kind = self._kind(kind)
        row = self._row(kind, sid)
        await self.stop(kind, sid)
        style_folder = None
        if kind == "styles":
            output_root = Path(self.repo.settings().get("output_dir") or self.paths["output"]).resolve()
            styles_root = (output_root / LABELS["styles"]).resolve()
            candidate = self._style_folder_path(sid, row, output_root).resolve()
            if candidate != styles_root and styles_root in candidate.parents:
                style_folder = candidate
        if kind == "series":
            for episode in row.get("episode_list") or []:
                if episode.get("film_id") and self.repo.entity("film", episode["film_id"]):
                    await self.delete("film", episode["film_id"])
        self.repo.delete(TABLES[kind], int(sid))
        self.repo.run("DELETE FROM studio_queue WHERE kind=? AND sid=?", (kind, int(sid)))
        if kind == "styles":
            if style_folder and style_folder.is_dir():
                shutil.rmtree(style_folder, ignore_errors=True)
            self.emit("style_deleted", {"id": int(sid)})
            return {"deleted": int(sid), "outputs_preserved": False}
        else:
            self.emit(f"{kind}_reload", {})
        return {"deleted": int(sid), "outputs_preserved": True}

    async def run(self, kind, sid, action, only=None, *, automatic=False, owner=None):
        kind = self._kind(kind)
        sid = int(sid)
        self._row(kind, sid)
        require(not self.closed, "Ứng dụng đang đóng", "closing", 409)
        require((kind, sid) not in self.jobs, "Dự án đang chạy", "busy", 409)
        action = str(action or "all")
        require(only is None or (isinstance(only, list) and len(only) <= 20000), "Danh sách cảnh/tập cần chạy không hợp lệ")
        if action == "retry":
            action = "analyze" if kind == "styles" else "continue"
        if action == "episode":
            action = "episodes"
        if action == "redraw":
            only = only or [s["id"] for s in self._row(kind, sid).get("shots") or []]
        allowed = {"all", "continue", "script", "plan", "refs", "images", "clips", "render", "voice", "music", "fix", "fixclip", "redraw",
                   "analyze", "transcribe", "translate", "episodes", "product", "cast", "dub", "check", "host", "retry", "locations"}
        require(action in allowed, "Bước xử lý không hợp lệ")
        supported = {"series": {"all", "continue", "script", "plan", "refs", "music", "episodes"},
                     "dub": {"all", "continue", "analyze", "transcribe", "translate", "voice", "render"},
                     "styles": {"all", "continue", "analyze"}}
        require(action in supported.get(kind, allowed - {"transcribe", "translate", "episodes"}), "Studio này không hỗ trợ bước xử lý đã chọn")
        if kind in {"srt", "film", "aff", "series"} and action in {"all", "continue", "episodes"}:
            intent = copy.deepcopy(self._row(kind, sid).get("resume_intent") or {}) if automatic else {}
            intent.update(enabled=True, action="continue" if action != "episodes" else "episodes", only=only, phase="running", requested_at=intent.get("requested_at") or self.clock())
            intent.pop("next_retry_at", None)
            self._save(kind, sid, resume_intent=intent, resume_owner={"kind": owner[0], "id": int(owner[1])} if owner else None)
        event = asyncio.Event()
        self.cancels[(kind, sid)] = event
        self.live_runs[(kind, sid)] = {"started": time.time(), "accounts": set(), "images": 0, "videos": 0, "errors": 0, "peak_threads": 0, "busy_sec": 0}
        self.jobs[(kind, sid)] = asyncio.create_task(self._work(kind, sid, action, only, event), name=f"{kind}-{sid}-{action}")
        row_now = self._row(kind, sid)
        initial_status = {
            "script": "scripting", "voice": "voicing", "dub": "dubbing",
            "plan": "planning", "analyze": "analyzing", "refs": "refs",
            "images": "images", "fix": "images", "redraw": "images", "clips": "clips", "fixclip": "clips",
            "render": "rendering", "music": "music",
        }.get(action)
        if not initial_status:
            if kind == "styles":
                initial_status = "working"
            elif kind == "srt" and self._settings(row_now).get("source") == "story" and not row_now.get("cues"):
                initial_status = "voicing"
            else:
                initial_status = "planning"
        return self._save(kind, sid, status=initial_status, message="Đã nhận công việc", progress=0, error=None)

    async def stop(self, kind, sid):
        kind = self._kind(kind)
        sid = int(sid)
        row = self._row(kind, sid)
        self._save(kind, sid, resume_intent={**(row.get("resume_intent") or {}), "enabled": False, "phase": "manual_stop", "stopped_at": self.clock()})
        event = self.cancels.get((kind, sid))
        task = self.jobs.get((kind, sid))
        if event:
            event.set()
        if kind == "series":
            for film in self.repo.entities("film"):
                if film.get("resume_owner") == {"kind": "series", "id": sid}:
                    await self.stop("film", film["id"])
        if task and task is not asyncio.current_task():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            if self.jobs.get((kind, sid)) is task:
                # A cancelled-before-start coroutine never reaches _work.finally.
                self.jobs.pop((kind, sid))
                self.cancels.pop((kind, sid), None)
                self.live_runs.pop((kind, sid), None)
        if kind == "styles":
            return self._save(kind, sid, **_stopped_style_state(self._row(kind, sid)))
        return self._save(kind, sid, status="stopped", error=None, message="Đã dừng. Các kết quả đã lưu được giữ nguyên.")

    def _cancelled(self, cancel):
        if cancel.is_set() or self.closed:
            raise asyncio.CancelledError

    def _account(self, row):
        account_id = row.get("account_id") or self._settings(row).get("account_id")
        accounts = [a for a in self.repo.accounts() if a.get("enabled")]
        if account_id:
            require(any(a["id"] == int(account_id) for a in accounts), "Tài khoản dự án không khả dụng", "account_unavailable", 409)
            return int(account_id)
        require(accounts, "Thêm tài khoản Muse và đăng nhập trước khi chạy", "account_required", 409)
        return accounts[0]["id"]

    def _style_folder_path(self, sid, row, root: Path) -> Path:
        stored = str(row.get("folder_path") or "").strip()
        if stored:
            return Path(stored)
        styles_root = root / LABELS["styles"]
        legacy = styles_root / f"{int(sid):04d}-{slug(row.get('name') or '')}"
        if legacy.is_dir():
            return legacy
        for img in row.get("sample_images") or []:
            parent = Path(str(img)).parent
            try:
                if parent.is_dir() and styles_root.resolve() in parent.resolve().parents:
                    return parent
            except OSError:
                continue
        return styles_root / f"{int(sid):04d}"

    def _style_proxy_url(self, source_url: str) -> str | None:
        if _is_loopback_host(source_url):
            return None
        settings = self.repo.settings()
        raw_setting = str(settings.get("proxy") or "").strip()
        if raw_setting:
            return raw_setting
        for p in self.repo.proxies(public=False):
            if p.get("status") == "ok" and p.get("host") and p.get("port"):
                return proxy_url(p)
        return None

    def _folder(self, kind, sid):
        row = self._row(kind, sid)
        root = Path(self.repo.settings().get("output_dir") or self.paths["output"])
        if kind == "styles":
            folder = self._style_folder_path(sid, row, root)
            if not row.get("folder_path"):
                self.repo.save_entity("styles", int(sid), folder_path=str(folder))
        else:
            folder = root / LABELS[kind] / f"{int(sid):04d}-{slug(row['name'])}"
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    def _style(self, settings):
        sid = str(settings.get("style") or "")
        text = str(settings.get("style_text") or "")
        if sid.startswith("lib:"):
            learned = self.repo.entity("styles", int(sid[4:]))
            captured = settings.get("style_lib_text") if settings.get("style_lib_key") == sid else ""
            require(captured or learned, "Phong cách đã học không còn tồn tại")
            text = str(captured or learned.get("style") or "") + " " + text
        else:
            preset = self.catalogs.get("srtvideo", {}).get("STYLE_PRESETS", {}).get(sid)
            if preset:
                text = preset[1] + " " + text
        return text.strip()

    def _resolve_text_engine(self, row, operation, refs=None):
        engine = str(self._settings(row).get("script_engine") or "muse").strip()
        text_ops = {"script", "plan", "bible", "scene_batch", "series", "translate", "product"}
        if refs or operation not in text_ops:
            return engine
        if engine != "auto":
            if engine != "muse":
                return engine
            has_muse = any(a.get("enabled") and not a.get("held") for a in self.repo.accounts())
            if has_muse:
                return engine
        st = self.repo.settings()
        for key, eng in [("deepseek_key", "deepseek"), ("chatgpt_api_key", "chatgpt_api"),
                         ("claude_api_key", "claude_api"), ("google_ai_key", "google_ai_studio"),
                         ("grok_api_key", "grok")]:
            if str(st.get(key) or "").strip():
                return eng
        from .cli_discovery import resolve_cli
        if resolve_cli("codex", str(st.get("codex_cli_path") or ""))["executable"]:
            return "codex"
        if resolve_cli("claude_cli", str(st.get("claude_cli_path") or ""))["executable"]:
            return "claude_cli"
        if st.get("acp_endpoint") or resolve_cli("antigravity_acp", str(st.get("acp_command") or ""))["executable"]:
            return "antigravity_acp"
        return "muse"

    async def _ask_cli(self, engine, instruction, cancel, *, model_override="", image_refs=None, work_dir_override=None):
        from .automation import run_cli_text_prompt

        if work_dir_override is not None:
            work_path = Path(work_dir_override)
            work_path.mkdir(parents=True, exist_ok=True)
            return await run_cli_text_prompt(
                engine,
                instruction,
                self.repo.settings(),
                work_dir=work_path,
                model_override=model_override,
                image_refs=image_refs,
                cancel=cancel,
                timeout=300.0,
            )
        with tempfile.TemporaryDirectory(prefix=f"studio-{engine}-", dir=self.paths["jobs"]) as work_dir:
            return await run_cli_text_prompt(
                engine,
                instruction,
                self.repo.settings(),
                work_dir=Path(work_dir),
                model_override=model_override,
                image_refs=image_refs,
                cancel=cancel,
                timeout=300.0,
            )

    def _style_engine_label(self, engine: str) -> str:
        labels = {
            "muse": "Muse",
            "codex": "Codex",
            "claude_cli": "Claude CLI",
            "antigravity_acp": "Antigravity ACP",
            "google_ai_studio": "Google AI Studio",
            "chatgpt_api": "ChatGPT API",
            "claude_api": "Claude API",
            "grok": "Grok API",
        }
        if engine in labels:
            return labels[engine]
        if engine.startswith("plugin:"):
            pid = engine.split(":", 1)[1]
            manifest_path = self.paths["plugins"] / pid / "plugin.json"
            if manifest_path.is_file():
                try:
                    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                    if manifest.get("name"):
                        return str(manifest["name"])
                except (OSError, ValueError):
                    pass
            return pid
        return engine

    async def _ask(self, row, operation, data, cancel, refs=None):
        self._cancelled(cancel)
        if operation == "style":
            engine = str(row.get("analyze_engine") or "muse").strip() or "muse"
            selected_model = str(row.get("analyze_model") or "").strip()
            vision_api_engines = {"google_ai_studio", "chatgpt_api", "claude_api", "grok"}
            cli_vision_engines = {"codex", "claude_cli", "antigravity_acp"}
            grok_use_cli = False
            if engine == "grok":
                from .plugins import resolve_grok_mode
                grok_use_cli = bool(resolve_grok_mode(self.repo.settings()).get("prefer_cli"))
            if engine in cli_vision_engines or grok_use_cli:
                instruction = prompt(operation, data) + "\nChỉ trả về JSON hợp lệ duy nhất, không thêm markdown hay giải thích."
                text = await self._ask_cli(
                    engine,
                    instruction,
                    cancel,
                    model_override=selected_model,
                    image_refs=refs or [],
                )
            elif engine in vision_api_engines:
                req_payload: dict = {
                    "messages": [{"role": "user", "content": prompt(operation, data)}],
                    "refs": refs or [],
                    "json_mode": True,
                }
                if selected_model:
                    req_payload["model"] = selected_model
                response = await self.providers.integration(engine, "chat", req_payload)
                text = response.get("content") or response.get("text") or ""
            elif engine.startswith("plugin:"):
                pid = engine.split(":", 1)[1]
                st = self.repo.settings()
                secrets_map = st.get("plugin_secrets") if isinstance(st.get("plugin_secrets"), dict) else {}
                cfg_map = st.get("plugin_configs") if isinstance(st.get("plugin_configs"), dict) else {}
                pcfg = cfg_map.get(pid) if isinstance(cfg_map.get(pid), dict) else {}
                manifest_path = self.paths["plugins"] / pid / "plugin.json"
                require(manifest_path.is_file(), f"Không tìm thấy plugin '{pid}'", "plugin_missing", 409)
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                response = await self.providers.integration("openai_compat", "chat", {
                    "name": manifest.get("name") or pid,
                    "key": str(secrets_map.get(pid) or ""),
                    "url": str(pcfg.get("url") or manifest.get("base_url") or ""),
                    "model": selected_model or str(pcfg.get("model") or manifest.get("default_model") or ""),
                    "messages": [{"role": "user", "content": prompt(operation, data)}],
                    "refs": refs or [],
                    "json_mode": True,
                })
                text = response.get("content") or response.get("text") or ""
            elif engine == "muse":
                account = self._account(row)
                if not row.get("account_id") and not self._settings(row).get("account_id"):
                    accounts = [a for a in self.repo.accounts() if a.get("enabled") and not a.get("held") and quota_state(a, self.repo.settings().get("quota_stop_percent") or 100)["blocked"] is not True]
                    if accounts:
                        account = min(accounts, key=lambda a: self.active_asks.get(a["id"], 0))["id"]
                self.active_asks[account] = self.active_asks.get(account, 0) + 1
                try:
                    text = await self.providers.ask(account, prompt(operation, data), refs=refs or [], cancel=cancel)
                finally:
                    self.active_asks[account] -= 1
                    if not self.active_asks[account]:
                        self.active_asks.pop(account)
            else:
                raise AppError(
                    "Engine này không hỗ trợ phân tích hình ảnh/video; hãy chọn Muse, Codex, Claude CLI, Antigravity ACP, Gemini, ChatGPT, Claude, Grok hoặc Plugin Vision",
                    "vision_unsupported",
                    400,
                )
            self._cancelled(cancel)
            return json_reply(text)
        engine = self._resolve_text_engine(row, operation, refs=refs)
        row_settings = self._settings(row)
        selected_model = str(row_settings.get("script_model") or "").strip()
        api_engines = {"deepseek": "deepseek", "deepseek_api": "deepseek", "claude_api": "claude_api",
                       "chatgpt_api": "chatgpt_api", "google_ai_studio": "google_ai_studio", "grok": "grok"}
        cli_engines = {"codex", "claude_cli", "antigravity_acp"}
        text_ops = {"script", "plan", "bible", "scene_batch", "series", "translate", "product"}
        grok_use_cli = False
        if engine == "grok" and operation in text_ops and not refs:
            from .plugins import resolve_grok_mode
            grok_use_cli = resolve_grok_mode(self.repo.settings())["prefer_cli"]
        if engine.startswith("plugin:") and operation in text_ops:
            pid = engine.split(":", 1)[1]
            st = self.repo.settings()
            secrets_map = st.get("plugin_secrets") if isinstance(st.get("plugin_secrets"), dict) else {}
            cfg_map = st.get("plugin_configs") if isinstance(st.get("plugin_configs"), dict) else {}
            pcfg = cfg_map.get(pid) if isinstance(cfg_map.get(pid), dict) else {}
            manifest_path = self.paths["plugins"] / pid / "plugin.json"
            require(manifest_path.is_file(), f"Không tìm thấy plugin '{pid}'", "plugin_missing", 409)
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            response = await self.providers.integration("openai_compat", "chat", {
                "name": manifest.get("name") or pid, "key": str(secrets_map.get(pid) or ""),
                "url": str(pcfg.get("url") or manifest.get("base_url") or ""),
                "model": selected_model or str(pcfg.get("model") or manifest.get("default_model") or ""),
                "messages": [{"role": "user", "content": prompt(operation, data)}], "json_mode": True,
            })
            text = response.get("content") or response.get("text") or ""
        elif (engine in cli_engines or grok_use_cli) and operation in text_ops and not refs:
            instruction = prompt(operation, data) + "\nChỉ trả về JSON hợp lệ duy nhất, không thêm markdown hay giải thích."
            text = await self._ask_cli(engine, instruction, cancel, model_override=selected_model)
        elif engine in api_engines and operation in text_ops:
            req_payload = {"messages": [{"role": "user", "content": prompt(operation, data)}], "json_mode": True}
            if selected_model:
                req_payload["model"] = selected_model
            elif engine in {"deepseek", "deepseek_api"} and row_settings.get("deepseek_model"):
                req_payload["model"] = row_settings.get("deepseek_model")
            response = await self.providers.integration(api_engines[engine], "chat", req_payload)
            text = response.get("content") or response.get("text") or ""
        else:
            account = self._account(row)
            if not row.get("account_id") and not self._settings(row).get("account_id"):
                accounts = [a for a in self.repo.accounts() if a.get("enabled") and not a.get("held") and quota_state(a, self.repo.settings().get("quota_stop_percent") or 100)["blocked"] is not True]
                if accounts:
                    account = min(accounts, key=lambda a: self.active_asks.get(a["id"], 0))["id"]
            self.active_asks[account] = self.active_asks.get(account, 0) + 1
            try:
                text = await self.providers.ask(account, prompt(operation, data), refs=refs or [], cancel=cancel)
            finally:
                self.active_asks[account] -= 1
                if not self.active_asks[account]:
                    self.active_asks.pop(account)
        self._cancelled(cancel)
        return json_reply(text)

    async def _work(self, kind, sid, action, only, cancel):
        outcome = "done"
        try:
            if kind == "styles":
                await self._style_analyze(sid, cancel)
            elif kind == "dub":
                await self._dub(sid, action, cancel)
            elif kind == "series":
                await self._series(sid, action, cancel, only)
            else:
                await self._production(kind, sid, action, only, cancel)
            self._cancelled(cancel)
        except asyncio.CancelledError:
            outcome = "stopped"
            if kind == "styles":
                self._save(kind, sid, **_stopped_style_state(self._row(kind, sid)))
            else:
                self._save(kind, sid, status="stopped", error=None, message="Đã dừng. Kết quả hoàn tất đã được giữ.")
        except Exception as exc:
            stopped = cancel.is_set() or getattr(exc, "code", "") == "cancelled"
            needs_product = getattr(exc, "code", "") == "product_input_required"
            outcome = "stopped" if stopped else "need_input" if needs_product else "error"
            if stopped and kind == "styles":
                self._save(kind, sid, **_stopped_style_state(self._row(kind, sid)))
            else:
                self._save(
                    kind,
                    sid,
                    status="stopped" if stopped else "waiting_product" if needs_product else "error",
                    message=str(exc),
                    error=None if (stopped or needs_product) else {"code": getattr(exc, "code", "processing_failed"), "message": str(exc)},
                )
            self.emit("log", {"entry": {"ts": time.time(), "level": "info" if needs_product else "error", "msg": f"{LABELS[kind]} #{sid}: {exc}"}})
            if not stopped:
                self._retry_intent(kind, sid, exc, waiting=needs_product)
        finally:
            self.jobs.pop((kind, sid), None)
            self.cancels.pop((kind, sid), None)
            for key in [k for k in self.pending_media if k[:2] == (kind, int(sid))]:
                self.pending_media.pop(key, None)
            live = self.live_runs.pop((kind, sid), None)
            if self.repo.entity(kind, sid):
                fields = {}
                if live:
                    previous = self._row(kind, sid).get("run_stats") or {}
                    elapsed = max(0, time.time() - live["started"])
                    last = {**{k: v for k, v in live.items() if k != "accounts"}, "accounts": len(live["accounts"]),
                            "account_names": [a.get("name") or str(a["id"]) for a in self.repo.accounts() if a["id"] in live["accounts"]],
                            "finished": time.time(), "sec": elapsed, "avg_threads": round(live["busy_sec"] / max(.001, elapsed), 2), "status": outcome}
                    last["errors"] = max(last["errors"], int(outcome == "error"))
                    fields["run_stats"] = {"runs": int(previous.get("runs") or 0) + 1, "total_sec": (previous.get("total_sec") or 0) + elapsed, "last": last}
                current = self._row(kind, sid)
                if current.get("status") == "done" and (current.get("resume_intent") or {}).get("enabled"):
                    fields["resume_intent"] = {**current["resume_intent"], "enabled": False, "phase": "done", "finished_at": self.clock()}
                self._save(kind, sid, **fields)

    def _retry_intent(self, kind, sid, error, *, waiting=False):
        row = self._row(kind, sid)
        intent = copy.deepcopy(row.get("resume_intent") or {})
        if not intent.get("enabled"):
            return
        code, status = getattr(error, "code", "processing_failed"), getattr(error, "status", 500)
        transient = isinstance(error, AppError) and (status >= 500 or status == 429) or isinstance(error, (httpx.TimeoutException, httpx.NetworkError, TimeoutError))
        account_wait = code in {"account_required", "account_unavailable", "generation_capacity_required", "account_held", "account_busy", "login_required", "auth_required", "not_logged_in", "quota_exhausted", "quota_threshold"}
        if waiting:
            intent.update(phase="waiting_product", next_retry_at=None)
        elif transient or account_wait:
            attempt = int(intent.get("attempts") or 0) + 1
            delay = float(self.retry_delays[min(attempt - 1, len(self.retry_delays) - 1)])
            intent.update(phase="waiting_account" if account_wait else "retry", attempts=attempt, next_retry_at=self.clock() + delay, retry_delay=delay)
            if account_wait:
                intent["account_state"] = self._account_state()
        else:
            intent.update(phase="waiting_input", next_retry_at=None)
        intent["last_error"] = {"code": code, "message": str(error), "at": self.clock()}
        self._save(kind, sid, resume_intent=intent)

    def _account_state(self):
        fields = ["id", "enabled", "held", "cookie_status", "cookie_checked_at", "weekly_percent", "topup_percent", "topup_left", "quota_exhausted", "img_threads", "vid_threads", "img_rest_until", "vid_rest_until"]
        return [{key: account.get(key) for key in fields} for account in self.repo.accounts()]

    async def _resume_loop(self):
        while not self.closed:
            try:
                if self.repo.settings().get("auto_continue"):
                    capacity = max(1, min(4, int(self.repo.settings().get("total_threads") or 2)))
                    for kind in ["series", "srt", "film", "aff"]:
                        for row in self.repo.entities(kind):
                            if len(self.jobs) >= capacity:
                                break
                            intent = row.get("resume_intent") or {}
                            if not intent.get("enabled") or intent.get("phase") not in {"running", "retry", "recover", "waiting_account"} or (kind, row["id"]) in self.jobs:
                                continue
                            if row.get("status") == "done":
                                self._save(kind, row["id"], resume_intent={**intent, "enabled": False, "phase": "done"})
                                continue
                            owner = row.get("resume_owner")
                            if owner:
                                parent = self.repo.entity(owner["kind"], owner["id"])
                                if parent and (parent.get("resume_intent") or {}).get("enabled"):
                                    continue
                            if intent.get("phase") == "waiting_account":
                                selected = row.get("account_id") or self._settings(row).get("account_id")
                                available = [a for a in self.repo.accounts() if a.get("enabled") and not a.get("held") and a.get("cookie_status") != "invalid"
                                             and (not selected or a["id"] == int(selected)) and any(self._account_capacity(a, group)[0] for group in ["image", "video"])]
                                if not available:
                                    continue
                                if self._account_state() == intent.get("account_state") and float(intent.get("next_retry_at") or 0) > self.clock():
                                    continue
                            elif intent.get("next_retry_at") is not None and float(intent["next_retry_at"]) > self.clock():
                                continue
                            await self.run(kind, row["id"], intent.get("action") or "continue", intent.get("only"), automatic=True,
                                           owner=(owner["kind"], owner["id"]) if owner else None)
                await asyncio.sleep(self.supervisor_interval)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.emit("log", {"entry": {"ts": time.time(), "level": "error", "msg": f"Tự chạy tiếp: {exc}"}})
                await asyncio.sleep(self.supervisor_interval)

    async def _generate(self, kind, sid, prompt_text, media_kind, refs, ratio, output_dir, cancel, *, tail=False, on_progress=None):
        row = self._row(kind, sid)
        preferred = row.get("account_id") or self._settings(row).get("account_id")
        self._account(row)  # Report a missing/disabled selected account before scheduling.
        group = "video" if media_kind == "video" else "image"
        while True:
            self._cancelled(cancel)
            accounts = [a for a in self.repo.accounts() if a.get("enabled") and self._account_capacity(a, group)[0] > 0
                        and (not preferred or a["id"] == int(preferred))]
            require(accounts, "Không có tài khoản sẵn sàng cho bước này. Bật tài khoản và luồng ảnh/clip, bỏ Giữ hoặc kiểm tra hạn mức.", "generation_capacity_required", 409)
            available = [a for a in accounts if sum(x["account"] == a["id"] and ("video" if x["media"] == "video" else "image") == group
                                                   for x in self.active_media.values()) < self._account_capacity(a, group)[0]]
            total = max(1, int(self.repo.settings().get("total_threads") or 2))
            if available and len(self.active_media) < total:
                account = min(available, key=lambda a: sum(x["account"] == a["id"] for x in self.active_media.values()))["id"]
                break
            await asyncio.sleep(.05)
        token, started = object(), time.monotonic()
        project = (kind, int(sid))
        self.active_media[token] = {"media": media_kind, "account": account, "project": project}
        live = self.live_runs.get(project)
        if live:
            live["accounts"].add(account)
            live["peak_threads"] = max(live["peak_threads"], sum(x["project"] == project for x in self.active_media.values()))
        try:
            self._save(kind, sid)
            policy = getattr(self.providers, "generation_policy", None)
            if policy:
                result = await policy.generate(account, prompt_text, media_kind, refs, ratio, 1, output_dir, cancel,
                                               group=f"{kind}:{sid}:{media_kind}", tail=tail, account_locked=bool(preferred), on_progress=on_progress)
            else:
                result = await self.providers.generate(account, prompt_text, media_kind, refs, ratio, 1, output_dir, cancel)
            if live:
                live["images" if media_kind == "image" else "videos" if media_kind == "video" else "audio"] = live.get("images" if media_kind == "image" else "videos" if media_kind == "video" else "audio", 0) + len(result)
            return result
        except Exception:
            if live:
                live["errors"] += 1
            raise
        finally:
            self.active_media.pop(token, None)
            if live:
                live["busy_sec"] += time.monotonic() - started

    async def _production(self, kind, sid, action, only, cancel):
        if action == "redraw":
            await self._assets(kind, sid, "image", only, cancel, force=True)
            if kind != "srt" or self._settings(self._row(kind, sid)).get("mode") == "film":
                await self._assets(kind, sid, "video", only, cancel, force=True)
            return
        if kind == "aff" and action in {"all", "continue", "product"}:
            self._save(kind, sid, resume_after_product=action in {"all", "continue"})
            await self._product(sid, cancel)
            if action == "product":
                return
        row = self._row(kind, sid)
        if action == "script" or (action in {"all", "continue"} and not row.get("cues")):
            await self._script(kind, sid, cancel)
        if action == "script":
            if kind in {"film", "aff"}:
                await self._plan(kind, sid, cancel)
            return
        row = self._row(kind, sid)
        if action in {"plan", "analyze"} or (action in {"all", "continue"} and not (row.get("bible") or {}).get("summary")):
            await self._plan(kind, sid, cancel)
        if action in {"plan", "analyze"}:
            return
        if action in {"all", "continue", "refs", "host", "locations"}:
            await self._refs(kind, sid, cancel)
        if action in {"refs", "host", "locations"}:
            return
        if action in {"all", "continue", "images", "fix"}:
            await self._assets(kind, sid, "image", only, cancel, force=action == "fix" or bool(only), repair=action == "fix")
        if action in {"images", "fix"}:
            return
        row = self._row(kind, sid)
        if action in {"all", "continue", "clips"} and kind in {"film", "aff"} and self._settings(row).get("dub") and not (kind == "aff" and self._settings(row).get("host") == "silent"):
            if any(shot.get("lines") for shot in row.get("shots") or []) and not row.get("dub_cast"):
                try:
                    await self._cast(kind, sid, {"auto": True})
                except AppError:
                    pass
        if action in {"clips", "fixclip"} or (action in {"all", "continue"} and (kind != "srt" or self._settings(row).get("mode") == "film")):
            await self._assets(kind, sid, "video", only, cancel, force=action == "fixclip" or bool(only), repair=action == "fixclip")
        if action in {"clips", "fixclip"}:
            return
        if action == "cast":
            require(kind in {"film", "aff"}, "Phân vai giọng chỉ hỗ trợ Film/Aff")
            await self._cast(kind, sid, {"auto": True})
            return
        if action in {"voice", "dub"}:
            if kind == "srt" and self._settings(self._row(kind, sid)).get("source") == "story":
                await self._story_script(sid, cancel)
            else:
                await self._voice(kind, sid, cancel)
            return
        if action == "music":
            await self._music(kind, sid, cancel)
            return
        if action == "check":
            await self._check_project(kind, sid, cancel)
            return
        if action in {"all", "continue"} and self._settings(self._row(kind, sid)).get("dub") and not (kind == "aff" and self._settings(self._row(kind, sid)).get("host") == "silent"):
            await self._voice(kind, sid, cancel)
        if action in {"all", "continue"}:
            updated = self._row(kind, sid)
            if self._settings(updated).get("music_mode") == "auto" and not self._settings(updated).get("music"):
                await self._music(kind, sid, cancel)
        if action in {"all", "continue", "render"}:
            await self._render(kind, sid, cancel)

    async def _product(self, sid, cancel):
        row = self._row("aff", sid)
        product = copy.deepcopy(row.get("product") or {})
        if product.get("title"):
            await self._product_photos(sid, cancel)
            return
        settings = self._settings(row)
        url = product.get("url") or settings.get("url") or settings.get("link")
        if url:
            self._save("aff", sid, status="product", message="Lấy dữ liệu sản phẩm")
            link = await check_link(str(url), self.repo.settings())
            self._save("aff", sid, resolved_product_url=link["url"])
            if not link["api"]:
                if row.get("product_opened_url") != link["url"]:
                    self._save("aff", sid, product_opened_url=link["url"])
                    try:
                        opened = await asyncio.to_thread(webbrowser.open, link["url"], new=2)
                    except (OSError, webbrowser.Error):
                        opened = False
                    self._save("aff", sid, product_browser_opened=bool(opened))
                raise AppError("Chờ dữ liệu sản phẩm: mở trang Shopee, bấm dấu trang Lấy SP rồi dán vào khung Sản phẩm hoặc Hàng chờ. Các video khác vẫn tiếp tục.", "product_input_required", 409)
            result = await self.providers.integration("shopee", "product", {"url": link["url"], "shop_id": link["shop_id"], "item_id": link["item_id"]})
            product.update(result.get("product") or result)
        elif product.get("text") or row.get("paste_text"):
            product = await self._ask(row, "product", {"text": product.get("text") or row["paste_text"]}, cancel)
        require(product.get("title"), "Chưa có dữ liệu sản phẩm. Dán thông tin hoặc nhập sản phẩm trước.", "product_input_required", 409)
        self._save("aff", sid, product=product, status="new", message="Đã có thông tin sản phẩm")
        await self._product_photos(sid, cancel)

    async def _product_photos(self, sid, cancel):
        row = self._row("aff", sid)
        product = copy.deepcopy(row.get("product") or {})
        photos = list(product.get("photos") or [])
        sources = product.setdefault("photo_sources", {})
        gallery = product.get("gallery") or []
        require(isinstance(gallery, list), "Gallery sản phẩm không hợp lệ")
        folder = self._folder("aff", sid) / "0. San pham"
        folder.mkdir(parents=True, exist_ok=True)
        async with httpx.AsyncClient(follow_redirects=True, timeout=45) as client:
            for url in gallery[:8]:
                self._cancelled(cancel)
                if len(photos) >= 8:
                    break
                url = str(url)
                if url in sources and Path(sources[url]).is_file():
                    if sources[url] not in photos:
                        photos.append(sources[url])
                    continue
                require(url.startswith(("http://", "https://")), "Đường dẫn ảnh sản phẩm phải là HTTP hoặc ảnh đã tải lên")
                target = folder / (hashlib.sha256(url.encode()).hexdigest()[:16] + ".png")
                temporary = target.with_suffix(".partial")
                try:
                    async with client.stream("GET", url) as response:
                        response.raise_for_status()
                        size = 0
                        with temporary.open("wb") as stream:
                            async for chunk in response.aiter_bytes():
                                self._cancelled(cancel)
                                size += len(chunk)
                                require(size <= 20 * 1024 * 1024, "Ảnh sản phẩm vượt 20 MiB", "capacity_exceeded", 413)
                                stream.write(chunk)
                    try:
                        with Image.open(temporary) as image:
                            image.load()
                            image.convert("RGB").save(target, "PNG")
                    except (UnidentifiedImageError, OSError) as exc:
                        raise AppError("URL ảnh sản phẩm chưa trả hình ảnh hợp lệ", "invalid_product_image", 502) from exc
                    sources[url] = str(target)
                    if str(target) not in photos:
                        photos.append(str(target))
                    product["photos"] = photos
                    self._save("aff", sid, product=product)
                finally:
                      temporary.unlink(missing_ok=True)
        return photos

    @staticmethod
    def _aff_target_shots(settings):
        sec = safe_number(settings.get("seconds"), 30, 10, 180)
        style = str(settings.get("aff_style") or "review")
        if style == "lookbook":
            return max(4, min(16, round(sec / 2.4)))
        if style == "tour":
            return max(4, min(16, round(sec / 2.5)))
        if style == "timelapse":
            return max(2, min(6, round(sec / 5.5)))
        if style in {"asmr", "pov"}:
            return max(5, min(16, round(sec / 1.9)))
        return max(3, min(16, round(sec / 3.4)))

    async def _script(self, kind, sid, cancel):
        refs = await self._product_photos(sid, cancel) if kind == "aff" else []
        row = self._row(kind, sid)
        settings = self._settings(row)
        refs.extend(self._own_refs(settings))
        if kind == "srt" and settings.get("source") == "story":
            await self._story_script(sid, cancel)
            return
        source = settings.get("story_text") or settings.get("script") or settings.get("idea")
        if kind == "aff":
            source = source or json.dumps(row.get("product") or {}, ensure_ascii=False)
        require(isinstance(source, str) and len(source.strip()) >= 10, "Nhập ý tưởng hoặc kịch bản ít nhất 10 ký tự")
        self._save(kind, sid, status="scripting", message="Viết kịch bản", progress=5)
        extra_meta = {}
        if settings.get("use_script") or settings.get("source") == "story":
            script = source
            title = row["name"]
        else:
            payload = {"brief": source, "settings": settings, "product": row.get("product"), "series_context": row.get("editorial")}
            if kind == "aff":
                payload["target_shots"] = self._aff_target_shots(settings)
                payload["seconds"] = safe_number(settings.get("seconds"), 30, 10, 180)
            result = await self._ask(row, "script", payload, cancel, refs=refs)
            script, title = result.get("script"), result.get("title")
            require(isinstance(script, str) and script.strip(), "AI chưa trả kịch bản", "invalid_ai_result", 502)
            if kind == "aff":
                if isinstance(result.get("hook_text"), str) and result["hook_text"].strip():
                    extra_meta["hook_text"] = result["hook_text"].strip()
                if isinstance(result.get("caption"), str) and result["caption"].strip():
                    extra_meta["caption_body"] = result["caption"].strip()
                if isinstance(result.get("hashtags"), list):
                    extra_meta["hashtags"] = [str(t).strip() for t in result["hashtags"] if str(t).strip()][:12]
                if isinstance(result.get("angle"), str) and result["angle"].strip():
                    extra_meta["angle"] = result["angle"].strip()
        shot_sec = settings["shot_sec"]
        if kind == "aff":
            target_shots = self._aff_target_shots(settings)
            shot_sec = max(1.5, round(safe_number(settings.get("seconds"), 30, 10, 180) / max(1, target_shots), 2))
        cues = script_cues(script, shot_sec)
        shots = group_cues(cues, shot_sec)
        self._save(kind, sid, cues=cues, shots=shots, script=script, script_title=title, **extra_meta,
                   status="scripted", message="Đã lưu kịch bản", progress=15)
        if kind == "aff":
            self._save(kind, sid, caption=self._caption(self._row(kind, sid), settings))

    async def _story_script(self, sid, cancel):
        row = self._row("srt", sid)
        settings = self._settings(row)
        text = str(settings.get("story_text") or "").strip()
        voice_file = self._resolve_upload(settings.get("story_voice"), "audio")
        self._save("srt", sid, status="voicing", message="Tạo lời kể và đo thời gian âm thanh", progress=5)
        if voice_file:
            require(Path(voice_file).is_file(), "File lời kể không còn tồn tại")
            result = await self._transcribe_source("srt", sid, voice_file, settings["lang"], cancel, provided_script=text)
            lines = result.get("lines")
            require(isinstance(lines, list) and lines, "Chưa nghe được file lời kể; kiểm tra audio và chạy lại", "transcript_required", 409)
            cues = []
            for n, line in enumerate(lines, 1):
                require(isinstance(line, dict) and isinstance(line.get("text"), str) and line["text"].strip()
                        and finite(line.get("end")) > finite(line.get("start")), "AI chưa trả thời gian lời kể hợp lệ", "invalid_ai_result", 502)
                cues.append({"id": n, "start": finite(line["start"]), "end": finite(line["end"]), "text": line["text"]})
            cues.sort(key=lambda c: c["start"])
            if text and result.get("engine") == "sherpa_zipformer_vi_int8":
                self._save("srt", sid, transcript_lines=lines)
                cues = canonical_story_cues(text, lines)
            else:
                text = "\n".join(c["text"] for c in cues)
        else:
            require(len(text) >= 10, "Nhập kịch bản lời kể hoặc tải file voice")
            explicit_voice = settings.get("narrator_voice") or settings.get("voice_id")
            auto_voices = []
            if explicit_voice:
                voice = explicit_voice
            else:
                result = await self.providers.integration("muse_voices", "voices", {"lang": settings["lang"]})
                voices = [v for v in result.get("voices") or [] if not v.get("lang") or str(v["lang"]).split("-")[0] == settings["lang"]]
                require(voices, "Chưa có giọng Muse phù hợp ngôn ngữ lời kể", "voice_required", 409)
                auto_voices = voices
                voice = voices[0]["id"]
                settings.update(narrator_voice=voice, narrator_voice_name=voices[0].get("name") or voice)
            cues, items, cursor = [], [], 0.0
            lines_to_speak = script_cues(text, settings["shot_sec"])
            for line_idx, line in enumerate(lines_to_speak):
                self._cancelled(cancel)
                candidates = auto_voices if (line_idx == 0 and auto_voices) else [{"id": voice, "name": settings.get("narrator_voice_name") or voice}]
                last_tts_err = None
                output = None
                for cand in candidates:
                    cand_id = cand["id"]
                    identity = hashlib.sha256(json.dumps([line["text"], cand_id, settings.get("narrator_speed", 1)], ensure_ascii=False).encode()).hexdigest()[:16]
                    target = self._folder("srt", sid) / "3. Am thanh" / f"story-{line['id']}-{identity}.mp3"
                    target.parent.mkdir(parents=True, exist_ok=True)
                    if target.is_file():
                        voice = cand_id
                        settings.update(narrator_voice=cand_id, narrator_voice_name=cand.get("name") or cand_id)
                        output = target
                        break
                    try:
                        result = await self.providers.tts(line["text"], cand_id, target, speed=settings.get("narrator_speed", 1), language=settings["lang"], cancel=cancel)
                        output = Path(result.get("path") or "")
                        voice = cand_id
                        settings.update(narrator_voice=cand_id, narrator_voice_name=cand.get("name") or cand_id)
                        break
                    except AppError as exc:
                        last_tts_err = exc
                        if line_idx == 0 and auto_voices and exc.code == "muse_tts_http_error" and "404" in str(exc):
                            continue
                        raise
                if output is None and last_tts_err is not None:
                    raise last_tts_err
                require(output and output.is_file(), "TTS chưa trả file lời kể", "invalid_output", 502)
                info = await self.providers.media.probe(output)
                duration = finite(info.get("duration"))
                require(duration > 0, "File lời kể không có thời gian hợp lệ", "invalid_output", 502)
                cues.append({"id": line["id"], "start": cursor, "end": cursor + duration, "text": line["text"]})
                items.append({"file": str(output), "at": cursor, "duration": duration})
                cursor += duration
            voice_file = self._folder("srt", sid) / "3. Am thanh" / "story-track.wav"
            track_result = await self._audio_timeline(items, voice_file, duration=cursor, cancel=cancel)
            voice_file = track_result["path"]
        settings.update(voice=str(voice_file), voice_name=Path(voice_file).name, clip_audio=False)
        self._save("srt", sid, settings=settings, cues=cues, shots=group_cues(cues, settings["shot_sec"]), script=text,
                   transcript_checkpoint={}, status="scripted", message="Đã lưu lời kể và phụ đề theo thời gian audio", progress=15)

    async def _transcribe_source(self, kind, sid, source, language, cancel, *, provided_script=""):
        row = self._row(kind, sid)
        settings = self._settings(row)
        provider = settings.get("speech_provider") or self.repo.settings().get("speech_provider") or "local"
        if str(language).split("-")[0] == "vi" and provider != "muse":
            configured_dir = settings.get("speech_model_dir") or self.repo.settings().get("speech_model_dir")
            model_dir = Path(configured_dir) if configured_dir else default_model_folder(self.paths)
            if not configured_dir and self.local_transcriber is local_transcript and not model_ready(model_dir):
                last_pct = [-1]

                def on_dl(frac):
                    pct = int(round(max(0.0, min(1.0, float(frac))) * 100))
                    if pct - last_pct[0] >= 5 or pct >= 100:
                        last_pct[0] = pct
                        self._save(kind, sid, status="analyzing",
                                   message=f"Đang tải mô hình nhận dạng tiếng Việt lần đầu ({pct}%)…",
                                   progress=min(15, 2 + int(pct * 0.12)))

                self._save(kind, sid, status="analyzing", message="Đang tải mô hình nhận dạng tiếng Việt lần đầu (~57 MB)…", progress=2)
                await ensure_model(model_dir, cancel=cancel, progress=on_dl)
                self._save(kind, sid, status="analyzing", message="Đã tải xong mô hình ASR — đang tách tiếng và nghe lời", progress=15)
            result = await self.local_transcriber(self.providers.media, self.quality, source, self._folder(kind, sid) / "ASR", language=language,
                model_dir=model_dir, checkpoint=row.get("transcript_checkpoint"),
                save_checkpoint=lambda checkpoint: self._save(kind, sid, transcript_checkpoint=checkpoint, message=f"Đã nhận dạng tiếng Việt đến {checkpoint['until']:.1f} giây"), cancel=cancel)
        else:
            info = await self.providers.media.probe(source)
            audio = self._folder(kind, sid) / f"asr-input-{time.time_ns()}.mp3"
            await self.providers.media.command([shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                 "-vn", "-ac", "1", "-ar", "16000", str(audio)], cancel=cancel)
            result = await self._ask(row, "transcribe", {"language": language, "duration": info.get("duration"), "provided_script": provided_script}, cancel, refs=[str(audio)])
            result.update(engine="muse_audio_attachment", language=language, timing_method="provider_estimated", speaker_method="provider_estimated")
        self._save(kind, sid, transcript_meta={k: result.get(k) for k in ["engine", "language", "speaker_method", "timing_method"]})
        return result

    async def _plan(self, kind, sid, cancel):
        row = self._row(kind, sid)
        cues = row.get("cues") or []
        require(cues, "Chưa có kịch bản hoặc phụ đề")
        shots = row.get("shots") or group_cues(cues, self._settings(row)["shot_sec"])
        self._save(kind, sid, status="planning", message="Phân tích nhân vật và cảnh", progress=20)
        result = await self._planned_batches(kind, sid, row, shots, cancel)
        chars = result.get("characters")
        planned = result.get("shots")
        require(isinstance(chars, list) and isinstance(planned, list), "AI chưa trả characters/shots hợp lệ", "invalid_ai_result", 502)
        props = result.get("props") or []
        require(isinstance(props, list) and all(isinstance(p, dict) and p.get("id") and p.get("name") and p.get("look") for p in props), "Danh sách đạo cụ không hợp lệ", "invalid_ai_result", 502)
        for prop in props:
            prop["id"] = str(prop["id"])
        for item in self._settings(row).get("own") or []:
            candidates = props if item.get("kind") == "prop" else chars
            target = next((c for c in candidates if isinstance(c, dict) and str(c.get("name", "")).casefold() == str(item.get("name", "")).casefold()), None)
            require(target, f"Kế hoạch thiếu {item.get('name')} do bạn cung cấp; phân tích lại", "incomplete_ai_result", 502)
            if item.get("photo"):
                target.update(ref=item["photo"], ref_status="done", ref_src="upload")
            for key in ["gender", "age", "role"]:
                if item.get(key):
                    target[key] = item[key]
        for i, c in enumerate(chars):
            require(isinstance(c, dict) and c.get("name") and c.get("look"), "Mô tả nhân vật chưa hợp lệ", "invalid_ai_result", 502)
            c["id"] = str(c.get("id") or f"char{i + 1}")
            outfits = c.get("outfits") or []
            require(isinstance(outfits, list) and all(isinstance(o, dict) and o.get("id") and o.get("look") for o in outfits), "Danh sách trang phục không hợp lệ", "invalid_ai_result", 502)
            for outfit in outfits:
                outfit["id"] = str(outfit["id"])
            existing = next((x for x in (row.get("bible") or {}).get("characters", [])
                             if x.get("id") == c["id"] or str(x.get("name", "")).casefold() == str(c["name"]).casefold()), None)
            if existing:
                for key in ["ref", "ref_status", "voice", "voice_id"]:
                    if existing.get(key):
                        c[key] = existing[key]
                # A shared series character's established appearance owns continuity.
                if row.get("series_id") and existing.get("look"):
                    c["look"] = existing["look"]
            if kind == "aff" and c["id"] == "host" and self._settings(row).get("host_ref"):
                ref = self._settings(row)["host_ref"]
                require(Path(ref).is_file(), "Ảnh mẫu người dẫn không còn tồn tại")
                c.update(ref=ref, ref_status="done", ref_src="upload")
        require(len({c["id"] for c in chars}) == len(chars), "AI trả trùng mã nhân vật", "invalid_ai_result", 502)
        expected = {str(s["id"]) for s in shots}
        require(len(planned) == len(shots) and all(isinstance(s, dict) for s in planned)
                and {str(s.get("id")) for s in planned} == expected,
                "AI phải trả đúng một kế hoạch cho từng mã cảnh đã cung cấp", "incomplete_ai_result", 502)
        byid = {str(s.get("id")): s for s in planned if isinstance(s, dict)}
        missing = []
        for shot in shots:
            p = byid.get(str(shot["id"]))
            if not p or not (p.get("scene") or p.get("prompt")):
                missing.append(shot["id"])
                continue
            shot.update({k: p[k] for k in ["scene", "prompt", "dialogue", "characters", "location", "camera", "lines", "props", "outfits", "motion", "caption", "product", "kind", "time", "phase", "beat", "cut", "type", "face"] if k in p})
            shot["scene"] = str(p.get("scene") or p["prompt"])
            if kind == "aff" and self._settings(row).get("host") == "silent":
                shot["lines"], shot["dialogue"] = [], ""
            elif not isinstance(shot.get("lines"), list) or not shot["lines"]:
                shot["lines"] = [{"speaker": "narrator", "text": str(shot.get("dialogue") or shot.get("text") or "")}]
            require(isinstance(shot.get("characters"), list) and all(str(cid) in {c["id"] for c in chars} for cid in shot["characters"]),
                    f"Cảnh {shot['id']} có mã nhân vật không xác định", "invalid_ai_result", 502)
            shot["characters"] = [str(cid) for cid in shot["characters"]]
            shot["props"] = [str(pid) for pid in shot.get("props") or []]
            shot["outfits"] = [str(oid) for oid in shot.get("outfits") or []]
            require(all(isinstance(line, dict) and isinstance(line.get("text"), str) and isinstance(line.get("speaker"), str)
                        and line["speaker"] in {"narrator", *[c["id"] for c in chars]} for line in shot["lines"]),
                    f"Lời thoại cảnh {shot['id']} chưa đúng định dạng", "invalid_ai_result", 502)
        require(not missing, f"AI thiếu mô tả các cảnh: {missing[:20]}", "incomplete_ai_result", 502)
        bible = {"summary": str(result.get("summary") or ""), "characters": chars, "props": props,
                 "locations": result.get("locations") or [], "main": [c["id"] for c in chars]}
        extra = {}
        if kind == "aff" and self._settings(row).get("aff_style") in {"asmr", "pov"}:
            extra["hook_text"] = result.get("hook_text") or next((s.get("caption") for s in shots if s.get("caption")), "")
        if "hook" not in self._settings(row) and result.get("hook") in [s["id"] for s in shots]:
            settings = self._settings(row)
            settings["hook"] = result["hook"]
            extra["settings"] = settings
        self._save(kind, sid, bible=bible, shots=shots, planning_checkpoint={}, status="planned", message="Đã lưu kế hoạch cảnh", progress=30, **extra)

    async def _planned_batches(self, kind, sid, row, shots, cancel):
        settings = self._settings(row)
        threads = int(safe_number(settings.get("plan_threads"), 3, 1, 8))
        data = {"settings": settings, "shots": shots, "product": row.get("product"), "existing_bible": row.get("bible")}
        refs = self._own_refs(settings)
        if threads == 1 or len(shots) < 2:
            return await self._ask(row, "plan", data, cancel, refs=refs)
        # The bible owns identity once. Shot workers receive parsed identities and
        # may only describe their exact subset; they cannot create competing casts.
        identity = hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        checkpoint = copy.deepcopy(row.get("planning_checkpoint") or {})
        if checkpoint.get("key") != identity:
            checkpoint = {"key": identity, "bible": None, "shots": {}}
        if not checkpoint.get("bible"):
            bible = await self._ask(row, "bible", data, cancel, refs=refs)
            require(isinstance(bible.get("characters"), list) and isinstance(bible.get("summary"), str) and bible["summary"].strip(),
                    "AI chưa trả bible nhân vật hợp lệ", "invalid_ai_result", 502)
            require(all(isinstance(c, dict) and c.get("id") and c.get("name") and c.get("look") for c in bible["characters"]),
                    "Bible có nhân vật thiếu mã, tên hoặc ngoại hình", "invalid_ai_result", 502)
            require(len({str(c["id"]) for c in bible["characters"]}) == len(bible["characters"]), "Bible trùng mã nhân vật", "invalid_ai_result", 502)
            checkpoint["bible"] = {k: bible.get(k) for k in ["summary", "characters", "props", "locations", "hook"]}
            self._save(kind, sid, planning_checkpoint=checkpoint, message="Đã lưu bible; đang viết các nhóm cảnh song song")
        bible = checkpoint["bible"]
        pending = [s for s in shots if str(s["id"]) not in checkpoint["shots"]]
        # Keep each response short enough to validate and checkpoint independently.
        batch_size = max(1, min(12, (len(pending) + threads - 1) // threads))
        batches = [pending[i:i + batch_size] for i in range(0, len(pending), batch_size)]
        semaphore = asyncio.Semaphore(threads)

        async def worker(batch):
            async with semaphore:
                self._cancelled(cancel)
                result = await self._ask(row, "scene_batch", {**data, "shots": batch, "bible": bible}, cancel, refs=refs)
                planned = result.get("shots")
                require(isinstance(planned, list) and len(planned) == len(batch) and all(isinstance(s, dict) for s in planned)
                        and {str(s.get("id")) for s in planned} == {str(s["id"]) for s in batch},
                        "AI trả sai/mất mã cảnh trong nhóm viết song song", "incomplete_ai_result", 502)
                characters = {str(c["id"]) for c in bible["characters"]}
                require(all(isinstance(s.get("scene") or s.get("prompt"), str) and (s.get("scene") or s.get("prompt"))
                            and isinstance(s.get("characters"), list) and all(str(c) in characters for c in s["characters"])
                            and ("lines" not in s or isinstance(s["lines"], list) and all(isinstance(line, dict) and isinstance(line.get("text"), str)
                                 and line.get("speaker") in characters | {"narrator"} for line in s["lines"])) for s in planned),
                        "Nhóm cảnh có nhân vật/lời thoại không đúng bible", "invalid_ai_result", 502)
                checkpoint["shots"].update({str(s["id"]): s for s in planned})
                self._save(kind, sid, planning_checkpoint=checkpoint, progress=20 + round(9 * len(checkpoint["shots"]) / len(shots)),
                           message=f"Đã viết {len(checkpoint['shots'])}/{len(shots)} cảnh ({threads} luồng tối đa)")

        tasks = [asyncio.create_task(worker(batch), name=f"plan-{kind}-{sid}-{i}") for i, batch in enumerate(batches)]
        try:
            await asyncio.gather(*tasks)
        except BaseException:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        return {**bible, "shots": [checkpoint["shots"][str(s["id"])] for s in shots]}

    def _own_refs(self, settings):
        refs = [self._resolve_upload(item["photo"], "refs") for item in settings.get("own") or [] if isinstance(item, dict) and item.get("photo")]
        require(all(Path(p).is_file() for p in refs), "Ảnh nhân vật/đạo cụ của bạn không còn tồn tại")
        return refs

    async def _refs(self, kind, sid, cancel):
        row = self._row(kind, sid)
        bible = copy.deepcopy(row.get("bible") or {})
        chars = bible.get("characters") or []
        assets = [(c, "Character reference portrait, neutral background. ", None) for c in chars]
        assets += [(p, "Product/prop reference sheet, neutral background, show exact object clearly. ", None) for p in bible.get("props") or []]
        assets += [(o, "Full body character costume reference, preserve face from attached reference. ", c) for c in chars for o in c.get("outfits") or []]
        if not assets:
            require(row.get("shots") or row.get("episode_list"), "Phân tích kịch bản trước")
            return
        self._save(kind, sid, status="refs", message="Tạo ảnh nhân vật")
        for n, (char, instruction, parent) in enumerate(assets):
            self._cancelled(cancel)
            resolved_ref = self._resolve_upload(char.get("ref"), "refs")
            if resolved_ref and Path(resolved_ref).is_file():
                if char.get("ref") != resolved_ref:
                    char["ref"] = resolved_ref
                continue
            char["ref_status"] = "running"
            self._save(kind, sid, bible=bible)
            parent_ref = self._resolve_upload(parent.get("ref"), "refs") if parent and parent.get("ref") else ""
            outputs = await self._generate(kind, sid, instruction + self._style(self._settings(row)) + "\n" + str(char["look"]),
                       "image", [parent_ref] if parent_ref else [], "1:1", self._folder(kind, sid) / "0. Nhan vat", cancel)
            require(outputs and Path(outputs[0]["path"]).is_file(), "Chưa có file ảnh nhân vật", "invalid_output", 502)
            char["ref"], char["ref_status"] = outputs[0]["path"], "done"
            self._save(kind, sid, bible=bible, progress=30 + round((n + 1) / max(1, len(assets)) * 10))
        self._save(kind, sid, bible=bible, status="planned", message="Đã có ảnh nhân vật")

    async def _assets(self, kind, sid, media_kind, only, cancel, force=False, repair=False):
        product_photos = await self._product_photos(sid, cancel) if kind == "aff" else []
        row = self._row(kind, sid)
        shots = copy.deepcopy(row.get("shots") or [])
        require(shots, "Phân tích kịch bản trước")
        settings = self._settings(row)
        timelapse = kind == "aff" and settings.get("aff_style") == "timelapse"
        selected = {str(x) for x in only} if only else None
        key = "image" if media_kind == "image" else "clip"
        stage = "images" if key == "image" else "clips"
        chars = (row.get("bible") or {}).get("characters") or []
        props = (row.get("bible") or {}).get("props") or []
        self._save(kind, sid, status=stage, message="Tạo ảnh cảnh" if key == "image" else "Tạo clip động")
        todo = [s for s in shots if (not selected or str(s["id"]) in selected) and (force or s.get("image_stale" if key == "image" else "stale") or not s.get(key) or not Path(s[key]).is_file())]
        if timelapse and media_kind == "image":
            todo = [s for s in todo if s is shots[0]]
        phase_key = (kind, int(sid), media_kind)
        self.pending_media[phase_key] = len(todo)
        for index, shot in enumerate(todo):
            self._cancelled(cancel)
            require(shot.get("scene") or shot.get("prompt"), f"Cảnh {shot['id']} chưa có mô tả")
            if repair:
                result = await self._ask(row, "repair", {"shot": shot, "media_kind": media_kind}, cancel)
                require(isinstance(result.get("scene"), str) and result["scene"].strip(), "AI chưa trả mô tả cảnh đã sửa", "invalid_ai_result", 502)
                shot.setdefault("scene_orig", shot.get("scene"))
                shot.update(scene=result["scene"], prompt=result.get("prompt") or result["scene"], motion=result.get("motion") or shot.get("motion") or "", fixed=True)
                self._save(kind, sid, shots=shots)
            refs = [self._resolve_upload(c["ref"], "refs") for c in chars if c.get("ref") and (not shot.get("characters") or c["id"] in shot["characters"])] if settings.get("char_refs") else []
            refs.extend(self._resolve_upload(p["ref"], "refs") for p in props if p.get("ref") and p["id"] in (shot.get("props") or []))
            refs.extend(self._resolve_upload(o["ref"], "refs") for c in chars for o in c.get("outfits") or [] if o.get("ref") and o["id"] in (shot.get("outfits") or []))
            if media_kind == "image" and shot.get("product") is not False:
                refs.extend(self._resolve_upload(p, "refs") for p in product_photos[:3])
            if media_kind == "image" and settings.get("bg_ref"):
                bg_ref = self._resolve_upload(settings["bg_ref"], "refs")
                require(Path(bg_ref).is_file(), "Ảnh bối cảnh không còn tồn tại")
                refs.append(bg_ref)
            if media_kind == "image" and settings.get("style_ref"):
                refs.extend(p for p in settings.get("style_lib_refs") or [] if Path(p).is_file())
            if media_kind == "video":
                position = shots.index(shot)
                if timelapse and position:
                    previous = shots[position - 1]
                    require(previous.get("clip") and Path(previous["clip"]).is_file() and not previous.get("stale"),
                            "Timelapse cần clip chặng trước hoàn tất; chạy tiếp từ chặng đầu còn thiếu.", "timelapse_dependency_required", 409)
                    frame = self._folder(kind, sid) / "1. Anh canh" / f"handoff-{shot['id']}-{time.time_ns()}.png"
                    frame.parent.mkdir(parents=True, exist_ok=True)
                    await self.providers.media.command([shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-sseof", "-0.25", "-i", previous["clip"],
                        "-an", "-fps_mode", "passthrough", "-update", "1", str(frame)], cancel=cancel)
                    require(frame.is_file() and frame.stat().st_size > 0, "Chưa trích được khung cuối clip trước", "invalid_output", 502)
                    shot.update(image=str(frame), image_stale=False, handoff_from=previous["clip"],
                                handoff_identity=[Path(previous["clip"]).stat().st_size, Path(previous["clip"]).stat().st_mtime_ns])
                    self._save(kind, sid, shots=shots)
                require(shot.get("image") and Path(shot["image"]).is_file(), f"Tạo ảnh cảnh {shot['id']} trước")
                refs = [shot["image"]]
            instructions = ("Create the requested image. " if media_kind == "image" else "Animate this exact reference image into one continuous video shot. ")
            instructions += self._style(settings) + "\n" + str(shot.get("prompt") or shot["scene"])
            instructions += "\nContinuity facts: " + json.dumps([{k: c.get(k) for k in ["id", "name", "look", "voice", "gender"]}
                for c in chars + props if c["id"] in (shot.get("characters") or []) + (shot.get("props") or [])], ensure_ascii=False)
            if kind == "aff" and media_kind == "image":
                pose_map = {
                    "stand": "standing naturally",
                    "sit": "sitting comfortably on a chair or sofa",
                    "lie": "lying or reclining comfortably on a bed or sofa",
                    "floor": "sitting on the floor or rug",
                    "walk": "walking naturally",
                }
                pose_dir = pose_map.get(str(settings.get("pose") or "auto"))
                if pose_dir:
                    instructions += "\nCharacter pose: " + pose_dir + "."
                if shot.get("product") is not False and product_photos:
                    if settings.get("aff_style") in {"fashion", "lookbook"}:
                        instructions += "\nProduct fidelity: the model must wear the exact garment/outfit shown in the attached product reference photo(s), matching color, fabric, cut, and details."
                    else:
                        instructions += "\nProduct fidelity: preserve the exact product shape, packaging, colors, and visible branding from the attached product reference photo(s)."
            if kind == "film" and media_kind == "image":
                shot_type_map = {
                    "establish": "wide establishing shot showing the full location and character positions",
                    "two": "medium two-shot framing both characters clearly in the scene",
                    "single": "medium close-up single shot focused on the speaking character",
                    "reaction": "close-up reaction shot focused on the listener's silent facial expression",
                    "pov": "first-person POV framing showing exactly what the character sees",
                    "insert": "tight insert close-up highlighting the key prop or story detail",
                }
                type_dir = shot_type_map.get(str(shot.get("type") or "").strip().lower())
                if type_dir:
                    instructions += "\nShot framing: " + type_dir + "."
                if str(shot.get("face") or "").strip():
                    instructions += "\nFacial expression: " + str(shot["face"]).strip()
            if media_kind == "video" and kind == "film":
                film_cam_map = {
                    "static": "locked static cinematic camera",
                    "pan_r": "smooth horizontal camera pan to the right",
                    "pan_l": "smooth horizontal camera pan to the left",
                    "push": "slow smooth camera push-in toward the subject",
                    "pull": "slow smooth camera pull-back revealing the scene",
                    "orbit": "smooth cinematic orbital camera move around the subject",
                    "tilt": "smooth vertical camera tilt",
                    "handheld": "natural subtle handheld cinematic camera motion",
                }
                cam_dir = film_cam_map.get(str(shot.get("camera") or "").strip().lower())
                if cam_dir:
                    instructions += "\nCamera move: " + cam_dir + "."
                if str(shot.get("face") or "").strip():
                    instructions += "\nFacial expression: " + str(shot["face"]).strip()
            if media_kind == "video" and kind == "aff" and shot.get("camera"):
                cam_map = {
                    "static": "locked static camera focused cleanly on the subject",
                    "orbit": "smooth slow orbital camera move around the product keeping packaging clear",
                    "push": "smooth slow push-in toward the product",
                    "pull": "smooth slow pull-back revealing the product in context",
                    "pan": "smooth horizontal pan across the scene",
                    "tilt": "smooth vertical tilt showcasing full details",
                    "handheld": "natural subtle handheld UGC camera feel",
                }
                cam_dir = cam_map.get(str(shot["camera"]))
                if cam_dir:
                    instructions += "\nCamera move: " + cam_dir + "."
            if media_kind == "video" and shot.get("motion"):
                instructions += "\nCamera and motion: " + str(shot["motion"])
            if media_kind == "video":
                instructions += "\nSpoken language: " + str(settings.get("lang")) + ", accent: " + str(settings.get("accent"))
                if (row.get("bible") or {}).get("narrator_voice"):
                    instructions += "\nNarrator voice direction: " + str(row["bible"]["narrator_voice"])
                voice_svc = getattr(self.providers, "muse_voices", None)
                narr_vid = str(settings.get("narrator_voice") or settings.get("voice_id") or "").strip()
                if narr_vid:
                    meta = voice_svc.get_voice(narr_vid) if voice_svc else None
                    instructions += "\n" + format_voice_direction(narr_vid, str(settings.get("narrator_voice_name") or ""), meta)
                dub_cast = row.get("dub_cast") or {}
                if isinstance(dub_cast, dict) and dub_cast:
                    cast_lines = []
                    for spk, cfg in dub_cast.items():
                        cvid = str((cfg.get("voice") or cfg.get("id")) if isinstance(cfg, dict) else cfg or "").strip()
                        if cvid:
                            cmeta = voice_svc.get_voice(cvid) if voice_svc else None
                            cname = (cfg.get("name") if isinstance(cfg, dict) else "") or (cmeta.get("name") if cmeta else "")
                            cast_lines.append(f'{spk}: {format_voice_direction(cvid, cname, cmeta)}')
                    if cast_lines:
                        instructions += "\nCharacter voice IDs:\n" + "\n".join(cast_lines)
                has_spoken_lines = any(isinstance(line, dict) and str(line.get("text") or "").strip() for line in (shot.get("lines") or []))
                has_dialogue = bool(str(shot.get("dialogue") or "").strip())
                if timelapse:
                    instructions += "\nTIMELAPSE CONTINUATION: the attached image is the exact last frame of the previous stage. Begin with it unchanged, keep the camera locked and geometry consistent, then continue only the next stage of this process. No cut, no reset, no dialogue."
                elif kind == "aff" and settings.get("aff_style") == "asmr":
                    instructions += "\nAUDIO: crisp realistic ASMR product handling sounds only, no spoken words, no narration, no music."
                elif kind == "aff" and (settings.get("host") == "silent" or settings.get("aff_style") in {"pov", "lookbook"}):
                    instructions += "\nAUDIO: no spoken dialogue or narration; smooth visual motion."
                elif kind == "film" and not has_spoken_lines and not has_dialogue:
                    instructions += "\nAUDIO: ambient sound only, no spoken dialogue or narration."
            has_spoken_lines = any(isinstance(line, dict) and str(line.get("text") or "").strip() for line in (shot.get("lines") or []))
            has_dialogue = bool(str(shot.get("dialogue") or "").strip())
            if has_spoken_lines and settings.get("host") != "silent":
                instructions += "\nSpoken turns (speaker: text), preserve verbatim: " + json.dumps(shot["lines"], ensure_ascii=False)
            elif has_dialogue and settings.get("host") != "silent":
                instructions += "\nSpoken dialogue, preserve verbatim: " + str(shot["dialogue"])
            shot["task_status"] = "running"
            shot["task_progress"] = 5
            if key == "clip":
                shot["clip_status"] = "running"
                shot["clip_progress"] = 5
            self._save(kind, sid, shots=shots)
            progress_field = "clip_progress" if key == "clip" else "task_progress"
            stage_pct = {"sent": 18, "generating": 45, "nudge": 55, "downloading": 92, "media_ready": 96}

            def _on_shot_progress(stage, detail=""):
                cur = int(shot.get(progress_field) or 0)
                if stage == "waiting":
                    nxt = min(85, max(cur + 8, 52))
                else:
                    nxt = max(cur, stage_pct.get(stage, cur))
                shot[progress_field] = nxt
                msg = f"Cảnh #{shot['id']}: {detail}" if detail else ""
                self._save(kind, sid, shots=shots, **({"message": msg} if msg else {}))

            try:
                attempts = []
                for attempt in range(3 if settings.get("auto_fix") else 1):
                    output = await self._generate(kind, sid, instructions, media_kind, refs, settings["ratio"],
                                self._folder(kind, sid) / ("1. Anh canh" if key == "image" else "2. Clip"), cancel,
                                tail=len(todo) - index <= 6 and not any(k != phase_key and k[2] == media_kind and count for k, count in self.pending_media.items()),
                                on_progress=_on_shot_progress)
                    require(output and Path(output[0]["path"]).is_file(), "Provider chưa trả file hợp lệ", "invalid_output", 502)
                    candidate = copy.deepcopy(shot)
                    owned_qa = QA_FIELDS[media_kind]
                    candidate[key] = output[0]["path"]
                    facts = await self._audit_asset(kind, sid, candidate, media_kind, cancel)
                    attempts.append({"path": output[0]["path"], "provider_output": output[0], "facts": facts, "qa_fields": {k: candidate[k] for k in owned_qa if k in candidate}})
                    shot["face_takes" if key == "image" else "takes"] = attempt + 1
                    if facts["status"] != "fail":
                        break
                    instructions += "\nMeasured QA found a mismatch: " + json.dumps(facts.get("issues") or [], ensure_ascii=False) + ". Correct only those discrepancies and preserve supplied references/dialogue."
                def rank(take):
                    scores = [check["similarity"] for check in take["facts"].get("checks") or [] if check.get("similarity") is not None]
                    return ({"pass": 2, "unknown": 1, "fail": 0}[take["facts"]["status"]], min(scores) if scores else -1)
                best = max(attempts, key=rank)
                output = [{"path": best["path"]}]
                for field in owned_qa:
                    shot.pop(field, None)
                shot.update(best["qa_fields"])
                shot[key + "_attempts"] = attempts
                self._cancelled(cancel)
                shot[key], shot["task_status"], shot["error"] = output[0]["path"], "done", ""
                if key == "image":
                    shot["image_stale"] = False
                    if shot.get("clip"):
                        shot["stale"] = True
                if key == "clip":
                    shot["clip_status"], shot["clip_error"] = "done", ""
                    shot["stale"] = False
                    if timelapse:
                        for later in shots[shots.index(shot) + 1:]:
                            later["stale"] = True
            except asyncio.CancelledError:
                shot["task_status"] = "stopped"
                if key == "clip":
                    shot["clip_status"] = "stopped"
                self._save(kind, sid, shots=shots)
                raise
            except Exception as exc:
                shot["task_status"], shot["error"] = "error", str(exc)
                if key == "clip":
                    shot["clip_status"], shot["clip_error"] = "error", str(exc)
                self._save(kind, sid, shots=shots)
                raise
            self._save(kind, sid, shots=shots, progress=40 + round((index + 1) / max(1, len(todo)) * 40))
            self.pending_media[phase_key] = len(todo) - index - 1
        self.pending_media.pop(phase_key, None)
        needs_clips = kind != "srt" or settings.get("mode") == "film"
        all_images = bool(shots) and all(s.get("image") and Path(s["image"]).is_file() for s in shots)
        all_clips = bool(shots) and all(s.get("clip") and Path(s["clip"]).is_file() for s in shots)
        ready_to_render = all_clips if needs_clips else all_images
        next_status = "ready" if ready_to_render else "planned"
        done_msg = "Sẵn sàng dựng phim" if ready_to_render else f"Đã xong {len(todo)} cảnh đã chọn"
        self._save(kind, sid, shots=shots, status=next_status, message=done_msg)

    async def _audit_asset(self, kind, sid, shot, media_kind, cancel):
        for field in QA_FIELDS[media_kind]:
            shot.pop(field, None)
        row = self._row(kind, sid)
        settings, bible = self._settings(row), row.get("bible") or {}
        facts, candidate = [], shot.get("image" if media_kind == "image" else "clip")
        characters = [c for c in bible.get("characters") or [] if c.get("ref") and c["id"] in (shot.get("characters") or [])]
        face_enabled = kind in {"film", "aff"} and settings.get("face_check", True)
        if face_enabled and characters:
            samples = [candidate]
            if media_kind == "video":
                available = self.quality.models.status()
                if all(available.get(k, {}).get("available") for k in ["yunet", "sface"]):
                    info = await self.providers.media.probe(candidate)
                    samples = []
                    folder = self._folder(kind, sid) / "QA"
                    folder.mkdir(exist_ok=True)
                    for n, fraction in enumerate([.25, .5, .75]):
                        frame = folder / f"shot-{shot['id']}-{time.time_ns()}-{n}.jpg"
                        await self.providers.media.command([shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(info["duration"] * fraction),
                              "-i", candidate, "-frames:v", "1", str(frame)], cancel=cancel)
                        samples.append(str(frame))
            comparisons = [dict(await self.quality.compare_faces(self._resolve_upload(c["ref"], "refs"), sample, cancel=cancel), character=c["id"], sample=sample) for c in characters for sample in samples]
            status = "fail" if any(q["status"] == "fail" for q in comparisons) else "pass" if comparisons and all(q["status"] == "pass" for q in comparisons) else "unknown"
            similarities = [q["similarity"] for q in comparisons if q.get("similarity") is not None]
            face = {"status": status, "method": "sampled_yunet_sface", "comparisons": comparisons, "similarity": min(similarities) if similarities else None,
                    "issue": "face_drift" if status == "fail" else None}
            shot["face_qa" if media_kind == "image" else "clip_face_qa"] = face
            if media_kind == "image" and status in {"pass", "fail"}:
                shot["fqa"] = {**face, "sim": face["similarity"]}
            elif media_kind == "image":
                shot.pop("fqa", None)
            facts.append(face)
            if media_kind == "image" and settings.get("outfit_check", True):
                for character in characters:
                    refs = {o["id"]: self._resolve_upload(o["ref"], "refs") for o in character.get("outfits") or [] if o.get("ref")}
                    for want in set(shot.get("outfits") or []) & set(refs):
                        outfit = await self.quality.compare_outfit(candidate, refs, want, cancel=cancel)
                        shot["outfit_qa"] = outfit
                        shot["outfit_bad"] = outfit["status"] == "fail"
                        facts.append(outfit)
        if media_kind == "video" and settings.get("voice_check", True) and not settings.get("dub") and len(shot.get("lines") or []) == 1:
            speaker = shot["lines"][0].get("speaker")
            actor = next((c for c in bible.get("characters") or [] if c["id"] == speaker), None)
            if actor and actor.get("voice_sample") and Path(actor["voice_sample"]).is_file():
                voice = await self.quality.compare_speaker(actor["voice_sample"], candidate, cancel=cancel)
            elif actor:
                evidence = await self.quality.speaker_embedding(candidate, cancel=cancel)
                voice = {k: v for k, v in evidence.items() if k != "embedding"}
                voice.update(status="unknown", reason="first_voice_reference" if evidence["status"] == "ready" else evidence.get("reason"))
                if evidence["status"] == "ready":
                    actor["voice_sample"] = candidate
                    self._save(kind, sid, bible=bible)
            else:
                voice = {"status": "unknown", "reason": "speaker_reference_missing"}
            shot["voice_qa"] = voice
            facts.append(voice)
        if media_kind == "video" and kind in {"film", "aff"} and settings.get("voice_check", True) and (not settings.get("dub") or len(shot.get("lines") or []) > 1) and not settings.get("voice") and shot.get("lines"):
            people = {c["id"]: c for c in bible.get("characters") or []}
            expected = [{**line, "voice_profile": {k: people.get(line.get("speaker"), {}).get(k) for k in ["voice", "gender", "age"]
                        if people.get(line.get("speaker"), {}).get(k) is not None}} for line in shot["lines"]]
            speech = await self.speech_checker(self.providers.media, self.providers, candidate, expected, settings, self._folder(kind, sid) / "QA", cancel=cancel)
            shot["speech_qa"] = speech
            if speech.get("status") in {"pass", "fail"}:
                shot["qa"] = {**speech, "ok": speech["status"] == "pass"}
                if (shot.get("voice_qa") or {}).get("status") == "fail":
                    shot["qa"].update(ok=False, issue="voice_drift", vsim=shot["voice_qa"].get("similarity"))
                if shot.get("clip_face_qa"):
                    shot["qa"]["fmin"] = shot["clip_face_qa"].get("similarity")
                    if shot["clip_face_qa"]["status"] == "fail":
                        shot["qa"].update(ok=False, issue="face_drift")
            else:
                shot.pop("qa", None)
            facts.append(speech)
        result = {"status": "fail" if any(q["status"] == "fail" for q in facts) else "pass" if facts and all(q["status"] == "pass" for q in facts) else "unknown",
                  "issues": [q.get("issue") for q in facts if q.get("issue")], "checks": facts}
        return result

    async def _check_project(self, kind, sid, cancel):
        row = self._row(kind, sid)
        shots = copy.deepcopy(row.get("shots") or [])
        require(shots, "Chưa có cảnh để kiểm tra")
        checks = []
        for shot in shots:
            self._cancelled(cancel)
            for media_kind, key in [("image", "image"), ("video", "clip")]:
                if shot.get(key) and Path(shot[key]).is_file():
                    checks.append(await self._audit_asset(kind, sid, shot, media_kind, cancel))
                    self._save(kind, sid, shots=shots)
        summary = {status: sum(q["status"] == status for q in checks) for status in ["pass", "fail", "unknown"]}
        self._save(kind, sid, shots=shots, quality_summary=summary, quality_capabilities=self.quality.models.status(), status="ready",
                   message=f"QA: {summary['pass']} đạt, {summary['fail']} cần xem lại, {summary['unknown']} chưa đủ bằng chứng")

    async def _voice(self, kind, sid, cancel):
        row = self._row(kind, sid)
        settings = self._settings(row)
        if kind in {"film", "aff"}:
            await self._film_voice(kind, sid, cancel)
            return
        text = "\n".join(c.get("text", "") for c in row.get("cues") or [])
        require(text.strip(), "Chưa có lời thoại")
        voice = settings.get("narrator_voice") or settings.get("voice_id")
        require(voice, "Chọn giọng Muse trước khi đọc", "voice_required", 409)
        self._save(kind, sid, status="dubbing", message="Tạo giọng Muse")
        output = self._folder(kind, sid) / "3. Am thanh" / "narration.mp3"
        output.parent.mkdir(parents=True, exist_ok=True)
        result = await self.providers.tts(text, voice, output, speed=settings.get("narrator_speed", 1), language=settings.get("lang", "vi"), cancel=cancel)
        path = result.get("path")
        require(path and Path(path).is_file(), "TTS chưa trả file âm thanh", "invalid_output", 502)
        settings.update(voice=path, voice_name=Path(path).name)
        self._save(kind, sid, settings=settings, status="ready", message="Đã tạo giọng")

    async def _music(self, kind, sid, cancel):
        row = self._row(kind, sid)
        self._save(kind, sid, status="music", message="Muse đang tạo nhạc nền không lời")
        context = (row.get("bible") or {}).get("summary") or row.get("script") or self._settings(row).get("idea")
        require(context, "Viết kịch bản trước khi tạo nhạc")
        output = await self._generate(kind, sid,
            "Compose original instrumental background music for this film, no singing or spoken words. Mood and pacing follow the story.\n" + str(context),
            "audio", [], "16:9", self._folder(kind, sid) / "3. Am thanh", cancel)
        require(output and Path(output[0]["path"]).is_file(), "Muse chưa trả file nhạc", "invalid_output", 502)
        settings = self._settings(self._row(kind, sid))
        settings.update(music=output[0]["path"], music_name=Path(output[0]["path"]).name)
        self._save(kind, sid, settings=settings, status="ready", message="Đã lưu nhạc nền Muse")

    async def _cast(self, kind, sid, payload):
        row = self._row(kind, sid)
        cast = copy.deepcopy(row.get("dub_cast") or {})
        if payload.get("auto"):
            settings = self._settings(row)
            result = await self.providers.integration("muse_voices", "voices", {"lang": settings.get("lang")})
            voices = result.get("voices") or []
            require(voices, "Chưa có giọng Muse phù hợp", "voice_required", 409)
            speakers = {str(line.get("speaker") or "narrator") for shot in row.get("shots") or [] for line in shot.get("lines") or []}
            require(speakers, "Viết kịch bản có lời thoại trước")
            characters = {c["id"]: c for c in (row.get("bible") or {}).get("characters") or []}
            used = {c.get("voice") for c in cast.values()}
            preferred_vid = str(settings.get("narrator_voice") or "").strip() if kind in {"film", "aff"} else ""
            preferred_voice = next((v for v in voices if v.get("id") == preferred_vid), None) if preferred_vid else None
            aff_gender = settings.get("host_gender") if kind == "aff" else None
            accent_pref = str(settings.get("accent") or "").lower() if kind in {"film", "aff"} else ""
            accent_hints = {"north": ("bắc", "hà nội", "north", "hanoi"), "south": ("nam", "sài gòn", "south", "saigon"), "central": ("trung", "huế", "central", "hue")}.get(accent_pref, ())
            for speaker in sorted(speakers):
                if cast.get(speaker, {}).get("manual"):
                    continue
                if preferred_voice and (kind == "aff" or speaker == "narrator"):
                    voice = preferred_voice
                else:
                    gender = characters.get(speaker, {}).get("gender") or aff_gender
                    candidates = [v for v in voices if not gender or str(v.get("gender", "")).lower() == str(gender).lower()]
                    candidates = candidates or voices
                    if accent_hints:
                        accented = [v for v in candidates if any(h in (str(v.get("name", "")) + " " + str(v.get("accent", "")) + " " + str(v.get("description", ""))).lower() for h in accent_hints)]
                        if accented:
                            candidates = accented
                    voice = next((v for v in candidates if v.get("id") not in used), candidates[0])
                cast[speaker] = {
                    "voice": voice["id"],
                    "name": voice.get("name") or voice["id"],
                    "accent": voice.get("accent") or "",
                    "tone": voice.get("tone") or "",
                    "gender": voice.get("gender") or "",
                    "speed": safe_number(settings.get("narrator_speed"), 1, .7, 1.3) if (kind == "aff" or speaker == "narrator") else 1,
                    "manual": False,
                }
                used.add(voice["id"])
        else:
            speaker = str(payload.get("char") or payload.get("character") or payload.get("id") or "narrator")
            current = cast.setdefault(speaker, {})
            if payload.get("voice"):
                vid = str(payload["voice"]).strip()
                voice_svc = getattr(self.providers, "muse_voices", None)
                meta = voice_svc.get_voice(vid) if voice_svc else None
                current.update(
                    voice=vid,
                    name=str(payload.get("name") or (meta.get("name") if meta else "") or vid),
                    accent=(meta.get("accent") if meta else "") or "",
                    tone=(meta.get("tone") if meta else "") or "",
                    gender=(meta.get("gender") if meta else "") or "",
                    manual=True,
                )
            if "speed" in payload:
                current["speed"] = safe_number(payload["speed"], 1, .7, 1.3)
        return self._save(kind, sid, dub_cast=cast)

    async def _film_voice(self, kind, sid, cancel, *, speaker_only=None):
        row = self._row(kind, sid)
        shots = copy.deepcopy(row.get("shots") or [])
        require(shots, "Chưa có lời thoại")
        require(any(shot.get("lines") for shot in shots), "Chưa có lời thoại để lồng tiếng")
        singles = [shot for shot in shots if len(shot.get("lines") or []) == 1]
        if not singles:
            require(not speaker_only, "Chưa có câu một người nói của nhân vật này để nghe thử")
            require(all(shot.get("clip") and Path(shot["clip"]).is_file() for shot in shots if shot.get("lines")), "Tạo clip thoại nhiều người trước; âm thanh gốc được giữ nguyên")
            for shot in shots:
                if len(shot.get("lines") or []) > 1:
                    shot["dub_variant"] = "preserved_original_multi_speaker"
            return self._save(kind, sid, shots=shots, status="ready", message="Các cảnh nhiều người nói giữ âm thanh gốc; không áp EQ/tách giọng khi chưa có đoạn đơn đã đo")
        cast = row.get("dub_cast") or {}
        if not cast:
            await self._cast(kind, sid, {"auto": True})
            cast = self._row(kind, sid).get("dub_cast") or {}
        if not speaker_only:
            self._save(kind, sid, status="dubbing", message="Đọc giọng cố định cho nhân vật")
        first_result = None
        items = []
        for shot in shots:
            self._cancelled(cancel)
            lines = shot.get("lines") or []
            if len(lines) > 1:
                shot["dub_variant"] = "preserved_original_multi_speaker"
                continue
            if not lines:
                continue
            line = lines[0]
            speaker = str(line.get("speaker") or "narrator")
            if speaker_only and speaker != speaker_only:
                continue
            selected = cast.get(speaker) or {}
            require(selected.get("voice"), f"Chọn giọng cho {speaker}", "voice_required", 409)
            text = str(line.get("text") or "").strip()
            if not text:
                continue
            identity = hashlib.sha256(json.dumps([text, selected["voice"], selected.get("speed", 1)], ensure_ascii=False).encode()).hexdigest()
            output = self._folder(kind, sid) / "3. Am thanh" / f"dialogue-{shot['id']}-{identity[:12]}.wav"
            output.parent.mkdir(parents=True, exist_ok=True)
            if not output.is_file():
                result = await self.providers.tts(text, selected["voice"], output, speed=selected.get("speed", 1), language=self._settings(row)["lang"], cancel=cancel)
                output = Path(result["path"])
                require(output.is_file(), "TTS chưa trả file", "invalid_output", 502)
            shot["dub_file"], shot["dub_identity"] = str(output), identity
            self._save(kind, sid, shots=shots)
            result = {"path": str(output), "url": file_url(output), "name": output.name}
            first_result = first_result or result
            if speaker_only:
                break
            info = await self.providers.media.probe(output)
            slot = max(.1, finite(shot.get("end")) - finite(shot.get("start")))
            items.append({"file": str(output), "at": finite(shot.get("start")), "tempo": max(1, finite(info.get("duration")) / slot), "duration": finite(info.get("duration"))})
        require(first_result, "Không có câu thoại của nhân vật này")
        if not speaker_only:
            duration = max(finite(s.get("end")) for s in shots)
            track = self._folder(kind, sid) / "3. Am thanh" / "dialogue-track.wav"
            track_result = await self._audio_timeline(items, track, duration=duration, cancel=cancel)
            track = Path(track_result["path"])
            settings = self._settings(self._row(kind, sid))
            settings.update(voice=str(track), voice_name=track.name, clip_audio=False, dub=True)
            self._save(kind, sid, settings=settings)
        self._save(kind, sid, status="ready", message="Đã lưu giọng nhân vật")
        return first_result

    async def _audio_timeline(self, items, output, *, duration, cancel):
        if len(items) <= 64:
            return await self.providers.media.audio_track(items, output, duration=duration, cancel=cancel)
        output = Path(output)
        output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".voice-timeline-", dir=output.parent) as temporary:
            mixed = []
            for index in range(0, len(items), 64):
                self._cancelled(cancel)
                group = items[index:index + 64]
                start = min(float(item.get("at") or 0) for item in group)
                end = start
                for item in group:
                    length = item.get("duration")
                    if length is None:
                        info = await self.providers.media.probe(item["file"])
                        length = info["duration"]
                    end = max(end, float(item.get("at") or 0) + float(length) / float(item.get("tempo") or 1))
                end = min(duration, end)
                require(end > start, "Đoạn âm thanh vượt thời lượng timeline")
                local = [{**item, "at": float(item.get("at") or 0) - start} for item in group]
                result = await self.providers.media.audio_track(local, Path(temporary) / f"group-{index // 64}.wav", duration=end-start, cancel=cancel)
                mixed.append({"file": result["path"], "at": start, "duration": end-start})
            return await self._audio_timeline(mixed, output, duration=duration, cancel=cancel)

    async def dubtest(self, kind, sid, payload):
        kind = self._kind(kind)
        require(kind in {"film", "aff"}, "Chỉ nghe thử thoại Film/Aff")
        require((kind, int(sid)) not in self.jobs, "Dự án đang chạy", "busy", 409)
        return await self._film_voice(kind, int(sid), asyncio.Event(), speaker_only=str(payload.get("char") or "narrator"))

    @staticmethod
    def _pasted_product(text):
        require(isinstance(text, str) and len(text) <= 2_000_000, "Dữ liệu dán không hợp lệ")
        try:
            payload = json.loads(text)
        except ValueError:
            raise AppError("Dán JSON từ nút Lấy SP trên trang Shopee") from None
        require(isinstance(payload, dict) and payload.get("_") == "musestudio-shopee", "Không phải dữ liệu từ nút Lấy SP")
        if payload.get("kind") == "get_pc":
            data = payload.get("data") or {}
            item = data.get("item") or {}
            images = (data.get("product_images") or {}).get("images") or []
            gallery = [x if str(x).startswith("https://") else "https://down-vn.img.susercontent.com/file/" + str(x) for x in images]
            product = {"title": item.get("title"), "description": item.get("description") or "", "brand": item.get("brand"),
                       "gallery": gallery, "shop_id": item.get("shop_id"), "item_id": item.get("item_id"),
                       "price_min": item.get("price_min"), "price_max": item.get("price_max"), "attributes": item.get("attributes") or []}
        else:
            product = {"title": payload.get("title"), "description": payload.get("description") or "",
                       "price": payload.get("price"), "gallery": payload.get("images") or []}
        require(isinstance(product.get("title"), str) and product["title"].strip(), "Dữ liệu sản phẩm chưa có tên")
        return {**product, "source": "shopee_bookmarklet", "url": payload.get("url") or "", "source_payload": payload, "fetched_at": time.time()}

    async def paste_any(self, payload):
        product = self._pasted_product(payload.get("text"))
        waiting = [r for r in self.repo.entities("aff") if not (r.get("product") or {}).get("title") and
                   ((product_ids(product.get("url") or "") is not None and product_ids(product.get("url") or "") == product_ids(r.get("resolved_product_url") or self._settings(r).get("link") or ""))
                    or (product.get("url") and product.get("url") in {self._settings(r).get("link"), r.get("resolved_product_url")}))]
        if waiting:
            self._save("aff", waiting[0]["id"], product=product)
            d = await self._resume_product(waiting[0]["id"])
            return {"matched": True, "project": d}
        d = await self.create("aff", {"name": product["title"], "product": product, "settings": payload.get("settings") or {}})
        await self.queue("aff", {"action": "add", "ids": [d["id"]]})
        return {"matched": False, "project": d}

    async def _resume_product(self, sid):
        row = self._row("aff", sid)
        if (row.get("product") or {}).get("title"):
            queued = self.repo.one("SELECT id FROM studio_queue WHERE kind='aff' AND sid=?", (int(sid),))
            if queued:
                self.repo.update("studio_queue", queued["id"], state="waiting")
            elif row.get("resume_after_product"):
                await self.queue("aff", {"action": "add", "ids": [int(sid)]})
            self._save("aff", sid, status="new" if row.get("status") == "waiting_product" else row.get("status"), resume_after_product=False,
                       message="Đã nhận dữ liệu sản phẩm; hàng chờ sẽ tiếp tục" if queued or row.get("resume_after_product") else "Đã nhận dữ liệu sản phẩm")
            self.emit("queue", {"kind": "aff"})
        return self.detail("aff", sid)

    async def _render(self, kind, sid, cancel):
        row = self._row(kind, sid)
        settings, shots = self._settings(row), row.get("shots") or []
        require(shots, "Chưa có cảnh để dựng")
        if row.get("series_id") and int(row.get("episode") or 1) > 1 and settings.get("recap"):
            require((row.get("editorial") or {}).get("recap"), "Chưa có video tập trước để dựng tóm tắt. Làm tập trước hoặc tắt Tóm tắt tập trước.", "previous_episode_required", 409)
        folder = self._folder(kind, sid) / "4. Video hoan chinh"
        folder.mkdir(parents=True, exist_ok=True)
        output = folder / (slug(row["name"]) + ".mp4")
        render_row, render_settings, edit_facts = copy.deepcopy(row), dict(settings), {}
        if kind == "aff" and settings.get("host") == "silent":
            render_settings["dub"] = False
        durations = []
        for index, shot in enumerate(shots):
            end = finite(shots[index + 1].get("start")) if index + 1 < len(shots) else finite(shot.get("end"))
            duration = end - finite(shot.get("start"))
            if index == 0:
                duration += finite(shot.get("start"))
            durations.append(max(.1, duration))
        options = {**settings, "clip_durations": durations, "voice": "", "music": "", "subtitles_file": None, "subtitle_path": None}
        self._save(kind, sid, status="rendering", message="Đang dựng video", progress=90)
        if kind != "srt" or settings.get("mode") == "film":
            require(not any(s.get("stale") for s in shots), "Có cảnh đã sửa sau khi tạo clip. Tạo lại clip các cảnh đó trước khi dựng.")
            clips = [s.get("clip") for s in shots]
            require(all(p and Path(p).is_file() for p in clips), "Còn cảnh chưa có clip. Tạo clip trước khi dựng.")
            if kind in {"film", "aff"} and any(s.get("lines") for s in shots) and not settings.get("dub"):
                processed = await self.voice_processor(self.providers.media, clips, shots, row.get("bible") or {}, settings, folder / "voice-processing", cancel=cancel)
                clips = processed["clips"]
                edit_facts["voice_processing"] = processed.get("facts")
                render_settings["voice_eq"] = False  # The isolated-speaker pass owns this operation.
            if kind == "aff" and settings.get("aff_style") == "timelapse":
                measured = [await self.providers.media.probe(path) for path in clips]
                durations = [float(item["duration"]) for item in measured]
                require(all(d > 0 for d in durations), "Clip timelapse có thời lượng không hợp lệ")
                cursor = 0.0
                for shot, duration in zip(render_row["shots"], durations):
                    shot.update(start=cursor, end=cursor + duration)
                    cursor += duration
                body = max(1, safe_number(settings.get("seconds"), 30, 5, 180) - (2.8 if settings.get("end_card") else 0))
                render_settings.update(_timelapse_speed=max(1, cursor / body), clip_audio=False, voice="", dub=False)
                render_row["cues"] = []
                options["clip_durations"] = None
                edit_facts = {"method": "sequential_last_frame_timelapse", "source_seconds": cursor, "requested_body_seconds": body,
                              "speed": render_settings["_timelapse_speed"], "handoffs": [{"id": s["id"], "image": s.get("image"), "from": s.get("handoff_from")} for s in shots]}
            elif kind == "aff" and settings.get("aff_style") in {"asmr", "pov"}:
                edited = await montage(self.providers.media, shots, settings, folder / "editing", cancel=cancel)
                clips, options["clip_durations"] = edited["clips"], edited["durations"]
                render_row["shots"], render_row["cues"] = edited["shots"], []
                edit_facts = edited["facts"]
            elif kind in {"film", "aff"}:
                derived = await spoken_timeline(self.providers.media, clips, shots, settings, folder / "editing", cancel=cancel)
                clips, options["clip_durations"] = derived["clips"], derived["durations"]
                render_row["shots"], render_row["cues"] = derived["shots"], derived["cues"]
                edit_facts["dialogue_timeline"] = derived["facts"]
                if settings.get("dub") and any(shot.get("lines") for shot in render_row["shots"]):
                    items = []
                    for shot, clip in zip(render_row["shots"], clips):
                        source = shot.get("dub_file") if len(shot.get("lines") or []) == 1 else clip
                        require(source and Path(source).is_file(), f"Chưa có audio lồng tiếng cảnh {shot['id']}")
                        audio = await self.providers.media.probe(source)
                        if audio.get("audio"):
                            items.append({"file": source, "at": shot["start"], "duration": audio["duration"],
                                          "volume": settings.get("voice_volume", 1) if shot.get("dub_file") else settings.get("clip_volume", 1)})
                    require(items, "Chưa có âm thanh thoại để dựng", "voice_required", 409)
                    track = await self._audio_timeline(items, folder / "dialogue-derived.wav", duration=derived["duration"], cancel=cancel)
                    render_settings.update(voice=track["path"], voice_volume=1, clip_audio=False, voice_eq=False)
                    edit_facts["dub_timeline"] = {"path": track["path"], "method": "measured_tts_and_preserved_original_mixed_speakers",
                                                  "mixed_speaker_dsp": "unknown_requires_isolated_line_spans"}
            result = await self.providers.media.merge(clips, output, options=options, cancel=cancel)
        else:
            images = [s.get("image") for s in shots]
            require(all(p and Path(p).is_file() for p in images), "Còn cảnh chưa có ảnh. Tạo ảnh trước khi dựng.")
            result = await self.providers.media.slideshow(images, durations, output, options=options, cancel=cancel)
        assembly = result.get("path") or str(output)
        result = await finish(self.providers.media, assembly, output.with_name(output.stem + "-final.mp4"),
                              kind=kind, row=render_row, settings=render_settings, cancel=cancel)
        self._cancelled(cancel)
        path = result.get("path") or str(output)
        require(Path(path).is_file() and Path(path).stat().st_size > 0, "File render chưa hợp lệ", "invalid_output", 502)
        srt = Path(path).with_suffix(".srt")
        fields = {"project_id": row["project_id"], "name": row["name"], "path": path, "clips": len(shots),
                  "duration": result.get("duration", 0), "w": result.get("w", 0), "h": result.get("h", 0),
                  "size": Path(path).stat().st_size, "mode": result.get("mode", "reencode"), "created_at": time.time()}
        merge_id = self.repo.insert("merges", fields)
        extra = {"assembly_path": str(assembly), "editing": edit_facts}
        finishing = result.get("finishing") or {}
        if finishing:
            offset, speed = finishing.get("intro_seconds", 0), finishing.get("speed", 1)
            exported_cues = finishing.get("output_cues", [{**cue, "start": offset + cue["start"] / speed, "end": offset + cue["end"] / speed} for cue in row.get("cues") or []])
            srt.write_text(to_srt(exported_cues), encoding="utf-8")
            extra["finishing"] = finishing
        else:
            srt.write_text(to_srt(row.get("cues") or []), encoding="utf-8")
        if kind == "aff":
            caption = Path(path).with_suffix(".txt")
            caption_text = self._caption(row, settings)
            caption.write_text(caption_text, encoding="utf-8")
            extra.update(caption=caption_text, caption_path=str(caption), caption_url=file_url(caption))
        manifest = Path(path).with_suffix(".production.json")
        measured = [shot[field] for shot in shots for field in ["face_qa", "clip_face_qa", "outfit_qa", "voice_qa"]
                    if isinstance(shot.get(field), dict)]
        speech_checks = [shot["speech_qa"] for shot in shots if isinstance(shot.get("speech_qa"), dict)]
        quality_facts = {"checked": any(q.get("status") in {"pass", "fail"} for q in measured),
                         "coverage": {status: sum(q.get("status") == status for q in measured) for status in ["pass", "fail", "unknown"]},
                         "speech_coverage": {status: sum(q.get("status") == status for q in speech_checks) for status in ["pass", "fail", "unknown"]},
                         "models": self.quality.models.status(), "reason": "no_requested_or_applicable_checks" if not measured else None}
        manifest.write_text(json.dumps({"implementation": "independent-rebuild", "kind": kind, "id": int(sid), "name": row["name"],
            "created_at": time.time(), "settings": settings, "bible": row.get("bible"), "cues": row.get("cues"), "shots": shots, "render_timeline": render_row.get("shots"),
            "output": {**fields, "srt": str(srt), **extra}, "automated_identity_qa": quality_facts},
            ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
        self._save(kind, sid, video_path=path, merge_id=merge_id, srt_path=str(srt), manifest_path=str(manifest), rendered_editorial_signature=row.get("editorial_signature"), **extra,
                   status="done", progress=100, message="Đã dựng xong video")
        self.emit("library_reload", {})

    @staticmethod
    def _caption(row, settings):
        product = row.get("product") or {}
        body = str(row.get("caption_body") or "").strip()
        if not body:
            body = str(row.get("script") or product.get("description") or "").strip()
        pieces = [str(product.get("title") or row["name"]), body,
                  str(settings.get("cta") or ""), str(settings.get("aff_link") or product.get("url") or settings.get("link") or "")]
        tags = [str(t).strip() for t in (row.get("hashtags") or []) if str(t).strip()]
        if settings.get("ad_label") and not any(t.lower() == "#quangcao" for t in tags):
            tags.append("#quangcao")
        if tags:
            pieces.append(" ".join(t if t.startswith("#") else f"#{t}" for t in tags))
        if settings.get("ai_label"):
            pieces.append("Có sử dụng AI")
        return "\n\n".join(x for x in pieces if x.strip()) + "\n"

    async def _series(self, sid, action, cancel, only=None):
        row = self._row("series", sid)
        settings = self._settings(row)
        if action == "music":
            await self._music("series", sid, cancel)
            return
        if action in {"script", "plan", "all", "continue"} and (action in {"script", "plan"} or not (row.get("bible") or {}).get("logline")):
            require(len(str(settings.get("idea") or "").strip()) >= 10, "Nhập ý tưởng phim bộ")
            result = await self._ask(row, "series", {"settings": settings, "outlines": row.get("episode_list") or []}, cancel)
            episodes, chars = result.get("episodes"), result.get("characters")
            require(isinstance(episodes, list) and len(episodes) == int(settings.get("episodes") or 5), "AI trả thiếu số tập", "incomplete_ai_result", 502)
            require(isinstance(chars, list), "AI chưa trả danh sách nhân vật", "invalid_ai_result", 502)
            for n, ep in enumerate(episodes, 1):
                require(isinstance(ep, dict) and ep.get("summary"), "Dàn ý tập không hợp lệ")
                ep.update(id=n, number=n)
            self._save("series", sid, title=result.get("title") or row["name"], episode_list=episodes, bible={"characters": chars, "locations": result.get("locations") or [], "logline": result.get("logline") or ""},
                       status="planned", message="Đã lập dàn ý phim bộ")
        if action in {"script", "plan"}:
            return
        if action in {"refs", "all", "continue"}:
            await self._refs("series", sid, cancel)
        if action == "refs":
            return
        if action in {"all", "continue", "episodes"} and settings.get("shared_music") and settings.get("music_mode") == "auto" and not settings.get("music"):
            await self._music("series", sid, cancel)
            settings = self._settings(self._row("series", sid))
        row = self._row("series", sid)
        episodes = copy.deepcopy(row.get("episode_list") or [])
        require(episodes, "Lập dàn ý trước")
        for ep in episodes:
            self._cancelled(cancel)
            if only and str(ep["number"]) not in {str(x) for x in only}:
                continue
            if ep.get("film_id"):
                film = self.repo.entity("film", ep["film_id"])
            else:
                st = {**settings, "idea": ep["summary"], "episodes": None}
                d = await self.create("film", {"name": f"{row['name']} - Tập {ep['number']}: {ep.get('title', '')}", "settings": st})
                ep["film_id"] = d["id"]
                film = self._row("film", d["id"])
                self._save("film", d["id"], bible=copy.deepcopy(row.get("bible") or {}), series_id=sid, episode=ep["number"])
            shared_cast = self._row("series", sid).get("dub_cast") or {}
            if shared_cast:
                self._save("film", ep["film_id"], dub_cast=shared_cast)
            self._configure_episode(sid, episodes, ep)
            film = self._row("film", ep["film_id"])
            complete = film.get("status") == "done" and film.get("video_path") and Path(film["video_path"]).is_file()
            if complete and film.get("rendered_editorial_signature") == film.get("editorial_signature"):
                continue
            self._save("series", sid, episode_list=episodes, running_ep=ep["number"], status="episodes", message=f"Đang làm tập {ep['number']}")
            require(("film", ep["film_id"]) not in self.jobs, "Tập phim đang được xử lý riêng", "busy", 409)
            await self.run("film", ep["film_id"], "render" if complete else "continue", owner=("series", sid))
            episode_job = self.jobs[("film", ep["film_id"])]
            try:
                await episode_job
            except asyncio.CancelledError:
                if not self.closed:
                    await self.stop("film", ep["film_id"])
                raise
            episode_result = self._row("film", ep["film_id"])
            require(episode_result.get("status") == "done", f"Tập {ep['number']}: {episode_result.get('message') or 'Chưa dựng xong'}", "episode_failed", 409)
            if settings.get("dub"):
                self._save("series", sid, dub_cast=self._row("film", ep["film_id"]).get("dub_cast") or {})
            self._save("series", sid, episode_list=episodes)
        completed = sum(bool(ep.get("film_id") and (film := self.repo.entity("film", ep["film_id"]))
                             and film.get("status") == "done" and film.get("video_path") and Path(film["video_path"]).is_file()) for ep in episodes)
        self._save("series", sid, running_ep=None, status="done" if completed == len(episodes) else "planned",
                   progress=round(completed / len(episodes) * 100), message="Đã làm xong các tập" if completed == len(episodes) else "Đã hoàn tất các tập được chọn; các tập khác vẫn được giữ trong dàn ý")

    async def open_episode(self, sid, number):
        row = self._row("series", sid)
        episodes = copy.deepcopy(row.get("episode_list") or [])
        ep = next((e for e in episodes if int(e.get("number", e.get("id", 0))) == int(number)), None)
        require(ep is not None, "Không tìm thấy tập phim", "not_found", 404)
        if not ep.get("film_id"):
            d = await self.create("film", {"name": ep.get("title") or f"Tập {number}", "settings": {**self._settings(row), "idea": ep.get("summary") or ""}})
            ep["film_id"] = d["id"]
            self._save("film", d["id"], bible=copy.deepcopy(row.get("bible") or {}), series_id=sid, episode=int(number))
            self._save("series", sid, episode_list=episodes)
        self._configure_episode(sid, episodes, ep)
        return {**self.detail("film", ep["film_id"]), "film_id": ep["film_id"]}

    def _configure_episode(self, sid, episodes, episode):
        series = self._row("series", sid)
        film = self._row("film", episode["film_id"])
        options = self._settings(series)
        number = int(episode["number"])
        previous = next((e for e in episodes if int(e["number"]) == number - 1), None)
        following = next((e for e in episodes if int(e["number"]) == number + 1), None)
        title = str(series.get("title") or series["name"])
        editorial = {"series_title": title, "episode": number, "episode_title": episode.get("title") or f"Tập {number}",
                     "previous_summary": previous.get("summary") if previous else None,
                     "next_summary": following.get("summary") if following else None,
                     "series_logline": (series.get("bible") or {}).get("logline")}
        if options.get("ep_cards"):
            editorial["episode_card"] = title + f"\nTập {number}: " + str(episode.get("title") or "")
        if options.get("teaser"):
            editorial["teaser"] = f"Đón xem Tập {number + 1}: {following.get('title') or ''}" if following else "HẾT"
        if options.get("recap") and previous and previous.get("film_id"):
            prior = self.repo.entity("film", previous["film_id"])
            if prior and prior.get("video_path") and Path(prior["video_path"]).is_file():
                cues = []
                if prior.get("srt_path") and Path(prior["srt_path"]).is_file():
                    try:
                        cues = parse_srt(Path(prior["srt_path"]).read_text(encoding="utf-8"))
                    except AppError:
                        cues = []
                duration = finite((prior.get("finishing") or {}).get("duration"))
                end = max((c["end"] for c in cues), default=max(0, duration - finite((prior.get("finishing") or {}).get("end_seconds"))))
                start = max(0, end - 10, cues[-3]["start"] if len(cues) >= 3 else 0)
                if end > start:
                    editorial["recap"] = {"path": prior["video_path"], "start": start, "end": end, "cues": cues,
                                          "source_identity": [Path(prior["video_path"]).stat().st_size, Path(prior["video_path"]).stat().st_mtime_ns]}
        settings = self._settings(film)
        settings.update(recap=bool(options.get("recap")), teaser=bool(options.get("teaser")), ep_cards=bool(options.get("ep_cards")), bookends=bool(options.get("ep_cards")))
        signature = hashlib.sha256(json.dumps({"editorial": editorial, "options": {k: settings[k] for k in ["recap", "teaser", "ep_cards"]}}, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        self._save("film", film["id"], settings=settings, editorial=editorial, editorial_signature=signature)

    async def _style_analyze(self, sid, cancel):
        row = self._row("styles", sid)
        source_path = str(row.get("source_path") or "").strip()
        raw_source = str(row.get("source") or "").strip()
        if (
            source_path
            and not source_path.startswith(("http://", "https://"))
            and not Path(source_path).expanduser().is_file()
            and raw_source.startswith(("http://", "https://"))
        ):
            source = raw_source
        else:
            source = source_path or raw_source
        require(source, "Chọn file video hoặc nhập URL video mẫu")
        if str(source).startswith(("http://", "https://")):
            folder = self._folder("styles", sid)
            path = folder / "source.mp4"
            temporary = folder / "source.partial.mp4"
            self._save("styles", sid, status="working", message="Đang tải video mẫu…", progress=5)
            downloader = _resolve_yt_dlp()
            proxy = self._style_proxy_url(str(source))
            if downloader:
                staging = folder / f"download-attempt-{time.time_ns()}"
                staging.mkdir()
                try:
                    cmd = [
                        *downloader, "--no-playlist", "--no-warnings", "--no-progress",
                        "--socket-timeout", "30", "--retries", "1", "--max-filesize", "200M",
                        "-f", "bestvideo[height<=480]+bestaudio/best[height<=480]/best[height<=720]/best",
                        "--merge-output-format", "mp4", "--print", "after_move:filepath",
                        "-o", str(staging / "download-%(id)s.%(ext)s"),
                    ]
                    ffmpeg_bin = shutil.which("ffmpeg")
                    if ffmpeg_bin:
                        cmd.extend(["--ffmpeg-location", str(Path(ffmpeg_bin).parent)])
                    if proxy:
                        cmd.extend(["--proxy", proxy])
                    cmd.extend(["--", str(source)])
                    try:
                        result = await self.providers.media.command(cmd, cancel=cancel, timeout=600)
                    except AppError as exc:
                        if exc.code == "media_failed":
                            raise _translate_yt_dlp_error(exc) from exc
                        raise
                    candidates = [Path(line.strip()) for line in result.decode("utf-8", errors="replace").splitlines() if line.strip()]
                    downloaded = next((p for p in reversed(candidates) if p.is_file() and p.resolve().parent == staging.resolve()), None)
                    require(downloaded, "Chưa tải được video mẫu. Kiểm tra link, hoặc tải video rồi chọn file trên máy.", "video_download_failed", 502)
                    require(downloaded.stat().st_size <= 200 * 1024 * 1024, "Video mẫu vượt 200 MiB", "capacity_exceeded", 413)
                    dl_info = await self.providers.media.probe(downloaded)
                    require(_has_video_stream(dl_info), "File không chứa luồng hình ảnh (video)", "invalid_media", 400)
                    path = folder / ("source" + downloaded.suffix)
                    downloaded.replace(path)
                    source = str(path)
                    self._save("styles", sid, source_path=source)
                finally:
                    shutil.rmtree(staging, ignore_errors=True)
            else:
                try:
                    async with httpx.AsyncClient(follow_redirects=True, timeout=60, proxy=proxy, trust_env=False) as client:
                        try:
                            async with client.stream("GET", str(source)) as response:
                                response.raise_for_status()
                                content_type = (response.headers.get("content-type") or "").lower()
                                require("html" not in content_type,
                                        "Link trang video cần yt-dlp. Có thể chọn file video trên máy hoặc nhập URL file video trực tiếp.",
                                        "video_downloader_required", 409)
                                if any(bad in content_type for bad in ("text/", "image/", "application/json", "application/xml")):
                                    mime = content_type.split(";")[0].strip()
                                    raise AppError(f"URL không trỏ tới file video (nhận được {mime}).", "invalid_media", 400)
                                size = 0
                                with temporary.open("wb") as stream:
                                    async for chunk in response.aiter_bytes():
                                        self._cancelled(cancel)
                                        size += len(chunk)
                                        require(size <= 200 * 1024 * 1024, "Video mẫu vượt 200 MiB", "capacity_exceeded", 413)
                                        stream.write(chunk)
                        except httpx.HTTPStatusError as exc:
                            status_code = exc.response.status_code if exc.response is not None else 0
                            raise AppError(
                                f"Không tải được video từ URL (HTTP {status_code}). Kiểm tra lại đường dẫn hoặc tải video về máy rồi chọn file cục bộ.",
                                "video_download_failed",
                                502,
                            ) from exc
                        except httpx.RequestError as exc:
                            raise AppError(
                                "Không thể kết nối tới URL video mẫu. Kiểm tra kết nối mạng, proxy hoặc đường dẫn.",
                                "video_download_failed",
                                502,
                            ) from exc
                    dl_info = await self.providers.media.probe(temporary)
                    require(_has_video_stream(dl_info), "File không chứa luồng hình ảnh (video)", "invalid_media", 400)
                    temporary.replace(path)
                finally:
                    temporary.unlink(missing_ok=True)
                source = str(path)
                self._save("styles", sid, source_path=source)
        path = Path(source).expanduser().resolve()
        require(path.is_file(), "Không tìm thấy video mẫu")
        info = await self.providers.media.probe(path)
        require(_has_video_stream(info), "File không chứa luồng hình ảnh (video)", "invalid_media", 400)
        duration = finite(info.get("duration"))
        require(duration > 0, "Video mẫu không có duration", "invalid_media", 400)
        folder = self._folder("styles", sid)
        sample_frames = int(safe_number(row.get("sample_frames"), 16, 4, 16))
        clip_sec = int(safe_number(row.get("clip_sec"), 8, 2, 15))
        engine = str(row.get("analyze_engine") or "muse").strip() or "muse"
        model = str(row.get("analyze_model") or "").strip()
        focus_note = str(row.get("focus_note") or "").strip()[:500]
        video_attached = engine in {"muse", "google_ai_studio"}
        live = self.live_runs.get(("styles", int(sid)))
        if live is not None:
            live["engine"] = engine
            live["model"] = model
        frames = []
        for i in range(sample_frames):
            self._cancelled(cancel)
            frame = folder / f"sample_{i+1:02}.jpg"
            await self.providers.media.command([shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(duration * (i + 1) / (sample_frames + 1)),
                  "-i", str(path), "-frames:v", "1", "-vf", "scale=768:-2", str(frame)], cancel=cancel)
            require(frame.is_file(), "Không trích được ảnh mẫu", "invalid_output", 502)
            frames.append(str(frame))
            self._save("styles", sid, sample_images=frames, status="working",
                       message=f"Đang trích khung hình mẫu ({i + 1}/{sample_frames})…", progress=10 + int((i + 1) * 48 / sample_frames), duration=duration)
        self._save("styles", sid, status="working", message="Đang ghép ảnh lưới và cắt đoạn mẫu chuyển động…", progress=62)
        grid = folder / "grid_samples.jpg"
        with Image.open(frames[0]) as first_frame:
            cell_w, cell_h = (240, 384) if first_frame.height > first_frame.width else (384, 240)
        cols = math.ceil(math.sqrt(sample_frames))
        rows_cnt = math.ceil(sample_frames / cols)
        canvas = Image.new("RGB", (cols * cell_w, rows_cnt * cell_h), (16, 16, 16))
        try:
            for i, frame in enumerate(frames):
                with Image.open(frame) as picture:
                    thumb = picture.convert("RGB")
                    thumb.thumbnail((cell_w, cell_h))
                    ox = (i % cols) * cell_w + (cell_w - thumb.width) // 2
                    oy = (i // cols) * cell_h + (cell_h - thumb.height) // 2
                    canvas.paste(thumb, (ox, oy))
            canvas.save(grid, "JPEG", quality=88)
        finally:
            canvas.close()
        segment = folder / "sample_motion.mp4"
        segment_temp = folder / "sample_motion.partial.mp4"
        try:
            await self.providers.media.command([shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(max(0, duration * .35)),
                "-i", str(path), "-t", str(min(clip_sec, duration * .65)), "-an", "-vf", "scale=-2:480", "-c:v", "libx264", "-preset", "veryfast", "-crf", "25", "-movflags", "+faststart", str(segment_temp)], cancel=cancel)
            await self.providers.media.probe(segment_temp)
            segment_temp.replace(segment)
        finally:
            segment_temp.unlink(missing_ok=True)
        engine_label = self._style_engine_label(engine)
        self._save("styles", sid, sample_images=[str(grid), *frames], sample_clip=str(segment),
                   status="working", message=f"Đang gửi {engine_label} phân tích phong cách hình ảnh…", progress=70)
        ask_data: dict = {
            "source_name": path.name,
            "sample_frames": sample_frames,
            "clip_sec": clip_sec,
            "segment_start": max(0, duration * .35),
            "video_attached": video_attached,
        }
        if focus_note:
            ask_data["focus_note"] = focus_note
        result = await self._ask(self._row("styles", sid), "style", ask_data, cancel, refs=[str(grid), *frames, str(segment)])
        require(isinstance(result.get("style"), str) and result["style"].strip(), "AI chưa trả mô tả phong cách", "invalid_ai_result", 502)
        latest = self._row("styles", sid)
        updates = {k: result.get(k) for k in ["style", "label", "summary_vi", "details"]}
        ai_label = str(result.get("label") or "").strip()
        if latest.get("auto_name") and ai_label:
            updates["name"] = ai_label[:80]
            updates["auto_name"] = False
        self._save("styles", sid, **updates,
                   status="ready", progress=100, error=None, message="Đã học phong cách thành công")

    async def _dub(self, sid, action, cancel):
        row = self._row("dub", sid)
        source = Path(row.get("source_path") or "").expanduser()
        require(source.is_file(), "Không tìm thấy video gốc")
        settings = self._settings(row)
        folder = self._folder("dub", sid)
        if action in {"analyze", "transcribe"} or (action in {"all", "continue"} and not row.get("lines")):
            self._save("dub", sid, status="analyzing", message="Trích âm thanh và nhận dạng lời nói", progress=5)
            info = await self.providers.media.probe(source)
            result = await self._transcribe_source("dub", sid, source, settings["src_lang"], cancel)
            lines = result.get("lines")
            require(isinstance(lines, list) and lines, "Chưa nhận dạng được lời nói. Có thể nhập transcript và thời gian thủ công.", "transcript_required", 409)
            for n, line in enumerate(lines, 1):
                require(isinstance(line, dict) and line.get("text") and finite(line.get("end")) > finite(line.get("start")), "Transcript có dòng không hợp lệ", "invalid_ai_result", 502)
                line.update(id=n, tr=line.get("tr") or {}, audio=line.get("audio") or {}, speaker=str(line.get("speaker") or "speaker1"))
            speakers = result.get("speakers") or [{"id": i, "name": i, "gender": "unknown", "age": None} for i in sorted({x["speaker"] for x in lines})]
            require(isinstance(speakers, list) and all(isinstance(s, dict) and s.get("id") for s in speakers), "AI chưa trả danh sách người nói hợp lệ", "invalid_ai_result", 502)
            self._save("dub", sid, lines=lines, speakers=speakers, duration=info.get("duration"), transcript_checkpoint={}, status="heard", progress=25, message="Đã lưu lời nói và gợi ý người nói. Kiểm tra và sửa trước khi dịch.")
        if action in {"analyze", "transcribe"}:
            return
        row = self._row("dub", sid)
        lines = copy.deepcopy(row.get("lines") or [])
        require(lines, "Chưa có transcript")
        targets = settings.get("targets") or []
        require(targets and len(targets) <= 8, "Chọn 1–8 ngôn ngữ đích")
        if action in {"translate", "all", "continue"}:
            missing = lines if action == "translate" else [line for line in lines if any(not line.get("tr", {}).get(lang) for lang in targets)]
            if missing:
                batch_size = 25
                done_count = 0
                for idx in range(0, len(missing), batch_size):
                    self._cancelled(cancel)
                    chunk = missing[idx:idx + batch_size]
                    pct = 35 + int(15 * done_count / max(1, len(missing)))
                    self._save("dub", sid, status="translating", message=f"Dịch lời thoại ({done_count}/{len(missing)} câu)…", progress=pct)
                    compact = [{"id": ln["id"], "start": ln["start"], "end": ln["end"], "speaker": ln.get("speaker"), "text": ln["text"]} for ln in chunk]
                    result = await self._ask(row, "translate", {"source_language": settings["src_lang"], "targets": targets, "lines": compact}, cancel)
                    translated = {str(x.get("id")): x for x in result.get("lines") or [] if isinstance(x, dict)}
                    for line in chunk:
                        tr = (translated.get(str(line["id"])) or {}).get("tr") or {}
                        require(all(isinstance(tr.get(lang), str) and tr[lang].strip() for lang in targets), f"Thiếu bản dịch dòng {line['id']}", "incomplete_ai_result", 502)
                        line.setdefault("tr", {}).update(tr)
                    done_count += len(chunk)
                    self._save("dub", sid, lines=lines, status="translating" if done_count < len(missing) else "translated",
                               message=f"Đã dịch {done_count}/{len(missing)} câu lời thoại", progress=35 + int(15 * done_count / max(1, len(missing))))
                self._save("dub", sid, lines=lines, status="translated", message="Đã dịch lời thoại", progress=50)
        if action == "translate":
            return
        if action in {"voice", "all", "continue"}:
            self._save("dub", sid, status="voicing", message="Đọc giọng từng câu", progress=60)
            cast = copy.deepcopy(row.get("cast") or {})
            for lang in targets:
                needed = {str(line.get("speaker")) for line in lines}
                if any(not cast.get(lang, {}).get(speaker) for speaker in needed) and not settings.get("voice_id"):
                    result = await self.providers.integration("muse_voices", "voices", {"lang": lang})
                    voices = [v for v in result.get("voices") or [] if not v.get("lang") or str(v["lang"]).split("-")[0] == lang]
                    require(voices, f"Chưa có giọng Muse cho {lang}; chọn giọng thủ công", "voice_required", 409)
                    for speaker in needed:
                        if not cast.get(lang, {}).get(speaker):
                            profile = next((s for s in row.get("speakers") or [] if str(s.get("id")) == speaker), {})
                            voice = next((v for v in voices if v.get("gender") == profile.get("gender")), voices[0])
                            cast.setdefault(lang, {})[speaker] = {"id": voice["id"], "name": voice.get("name") or voice["id"], "auto": True}
                    self._save("dub", sid, cast=cast)
                for line in lines:
                    self._cancelled(cancel)
                    text = (line.get("tr") or {}).get(lang)
                    require(text, f"Chưa dịch dòng {line['id']} sang {lang}")
                    voice = (cast.get(lang) or {}).get(line.get("speaker")) or settings.get("voice_id")
                    voice = voice.get("id") or voice.get("voice") if isinstance(voice, dict) else voice
                    require(voice, f"Chọn giọng cho {line.get('speaker')} ({lang}) trước", "voice_required", 409)
                    identity = hashlib.sha256(json.dumps([text, voice, lang], ensure_ascii=False).encode()).hexdigest()
                    if line.get("audio_keys", {}).get(lang) == identity and line.get("audio", {}).get(lang) and Path(line["audio"][lang]).is_file():
                        continue
                    out = folder / "tts" / f"{lang}-{line['id']}-{identity[:12]}.wav"
                    out.parent.mkdir(parents=True, exist_ok=True)
                    result = await self.providers.tts(text, voice, out, language=lang, cancel=cancel)
                    require(result.get("path") and Path(result["path"]).is_file(), "TTS chưa trả file hợp lệ", "invalid_output", 502)
                    line.setdefault("audio", {})[lang] = result["path"]
                    line.setdefault("audio_keys", {})[lang] = identity
                    self._save("dub", sid, lines=lines)
            self._save("dub", sid, status="voiced", message="Đã tạo giọng", progress=80)
        if action == "voice":
            return
        if action in {"render", "all", "continue"}:
            outputs = copy.deepcopy(row.get("outputs") or {})
            info = await self.providers.media.probe(source)
            duration = finite(info.get("duration"))
            require(duration > 0, "Không đọc được duration của video")
            self._save("dub", sid, status="rendering", message="Ghép giọng vào video", progress=90)
            background = None
            if float(settings.get("bg_volume") or 0) > 0:
                identity = hashlib.sha256(json.dumps([str(source.resolve()), source.stat().st_size, source.stat().st_mtime_ns,
                    [[line["start"], line["end"]] for line in lines]], sort_keys=True).encode()).hexdigest()
                stems = row.get("separation") or {}
                if stems.get("identity") != identity or not Path(stems.get("background_path") or "").is_file():
                    self._save("dub", sid, message="Ước lượng nền stereo từ các đoạn không lời gần câu thoại")
                    try:
                        stems = await self.quality.separate_audio(source, folder / "stems", lines, cancel=cancel)
                    except AppError as exc:
                        if exc.code != "separation_context_missing":
                            raise
                        self._save("dub", sid, message="Video nói liên tục — chuyển sang hạ nền gốc tự động (Audio Ducking)")
                        duck_dir = folder / "stems"
                        duck_dir.mkdir(parents=True, exist_ok=True)
                        duck_out = duck_dir / f"ducked-bg-{identity[:12]}.wav"
                        duck_script = duck_dir / f"duck-filter-{identity[:12]}.txt"
                        merged_spans = []
                        for ln in sorted(lines, key=lambda item: finite(item["start"])):
                            a = max(0.0, finite(ln["start"]) - 0.08)
                            b = max(a + 0.05, finite(ln["end"]) + 0.08)
                            if merged_spans and a <= merged_spans[-1][1] + 0.35:
                                merged_spans[-1][1] = max(merged_spans[-1][1], b)
                            else:
                                merged_spans.append([a, b])
                        conds = [f"between(t,{a:.3f},{b:.3f})" for a, b in merged_spans]
                        vol_expr = f"if({'+'.join(conds)},0.14,1.0)" if conds else "0.18"
                        duck_script.write_text(f"[0:a]volume='{vol_expr}':eval=frame[bg]", encoding="utf-8")
                        try:
                            await self.providers.media.command([
                                shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                                "-i", str(source), "-vn", "-filter_complex_script", str(duck_script),
                                "-map", "[bg]", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(duck_out),
                            ], cancel=cancel, timeout=3600)
                        finally:
                            duck_script.unlink(missing_ok=True)
                        stems = {"method": "speech_span_audio_ducking", "background_path": str(duck_out)}
                    stems["identity"] = identity
                    self._save("dub", sid, separation=stems)
                background = stems["background_path"]
            for lang in targets:
                items = []
                for line in lines:
                    audio = (line.get("audio") or {}).get(lang)
                    require(audio and Path(audio).is_file(), f"Chưa có audio dòng {line['id']} ({lang})")
                    audio_info = await self.providers.media.probe(audio)
                    slot = finite(line["end"]) - finite(line["start"])
                    tempo = max(1, finite(audio_info.get("duration")) / max(.1, slot))
                    items.append({"file": audio, "at": finite(line["start"]), "tempo": tempo, "volume": settings.get("voice_volume", 1), "duration": finite(audio_info.get("duration"))})
                track = folder / f"{lang}-track.wav"
                track_result = await self._audio_timeline(items, track, duration=duration, cancel=cancel)
                track = Path(track_result["path"])
                final = folder / f"{slug(row['name'])}-{lang}.mp4"
                temp = final.with_name(final.stem + ".partial.mp4")
                try:
                    args = [shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), "-i", str(track)]
                    if background:
                        args += ["-i", str(background), "-filter_complex", f"[2:a]volume={safe_number(settings.get('bg_volume'),1,0,2)}[bg];[1:a][bg]amix=inputs=2:normalize=0:duration=longest[audio]",
                                 "-map", "0:v:0", "-map", "[audio]"]
                    else:
                        args += ["-map", "0:v:0", "-map", "1:a:0"]
                    args += ["-c:v", "copy", "-c:a", "aac", "-t", str(duration), "-movflags", "+faststart", str(temp)]
                    await self.providers.media.command(args, cancel=cancel)
                    self._cancelled(cancel)
                    await self.providers.media.probe(temp)
                    temp.replace(final)
                finally:
                    temp.unlink(missing_ok=True)
                subtitle = final.with_suffix(".srt")
                subtitle.write_text(to_srt(lines, lang), encoding="utf-8")
                outputs[lang] = {"path": str(final), "name": final.name, "url": file_url(final), "srt": str(subtitle)}
                self._save("dub", sid, outputs=outputs)
            self._save("dub", sid, status="done", message="Đã xuất video theo ngôn ngữ", progress=100)
            self.emit("library_reload", {})

    def _queue_view(self, kind):
        settings = self.repo.settings()
        items = self.repo.all("SELECT * FROM studio_queue WHERE kind=? ORDER BY pos,id", (kind,))
        counts = {s: 0 for s in ["waiting", "running", "need_input", "done", "error", "stopped"]}
        result = []
        for item in items:
            row = self.repo.entity(kind, item["sid"])
            if not row:
                continue
            phase = "running" if (kind, item["sid"]) in self.jobs else item.get("state", "waiting")
            if phase == "running" and (kind, item["sid"]) not in self.jobs:
                phase = "need_input" if row.get("status") == "waiting_product" else "done" if row.get("status") == "done" else "error" if row.get("status") == "error" else "stopped"
                self.repo.update("studio_queue", item["id"], state=phase)
            if phase == "need_input" and (row.get("product") or {}).get("title"):
                phase = "waiting"
                self.repo.update("studio_queue", item["id"], state=phase)
            if kind == "aff" and not (row.get("product") or {}).get("title") and not (self._settings(row).get("link") or self._settings(row).get("url")):
                phase = "need_input" if phase == "waiting" else phase
            counts[phase] = counts.get(phase, 0) + 1
            result.append({**item, "order": len(result) + 1, "name": row["name"], "phase": phase, "status": row.get("status"), "progress": row.get("progress", 0), "message": row.get("message", "")})
        return {"kind": kind, "items": result, "counts": counts, "paused": bool(settings.get(f"queue_paused_{kind}", False)),
                "parallel": max(1, min(4, int(settings.get(f"queue_parallel_{kind}") or 1)))}

    async def queue(self, kind, payload=None):
        require(kind in {"film", "aff"}, "Hàng chờ chỉ hỗ trợ Film/Aff")
        if payload is not None:
            action = payload.get("action")
            if action in {"pause", "resume", "parallel"}:
                key = f"queue_parallel_{kind}" if action == "parallel" else f"queue_paused_{kind}"
                value = max(1, min(4, int(payload.get("parallel") or payload.get("value") or 1))) if action == "parallel" else action == "pause"
                self.repo.set_settings({key: value})
            elif action == "add":
                ids = payload.get("ids") or [payload.get("sid")]
                require(isinstance(ids, list) and len(ids) <= 5000, "Danh sách hàng chờ không hợp lệ")
                for sid in ids:
                    self._row(kind, sid)
                    self.repo.run("DELETE FROM studio_queue WHERE kind=? AND sid=?", (kind, int(sid)))
                    pos = (self.repo.one("SELECT MAX(pos) AS pos FROM studio_queue WHERE kind=?", (kind,)) or {}).get("pos") or 0
                    self.repo.insert("studio_queue", {"kind": kind, "sid": int(sid), "pos": pos + 1, "state": "waiting", "added_at": time.time(), "note": ""})
            elif action == "remove":
                self.repo.run("DELETE FROM studio_queue WHERE kind=? AND (id=? OR sid=?)", (kind, int(payload.get("id") or 0), int(payload.get("sid") or 0)))
            elif action == "clear":
                self._queue_view(kind)
                self.repo.run("DELETE FROM studio_queue WHERE kind=? AND state IN ('done','error','stopped')", (kind,))
            elif action in {"move", "up", "down"}:
                items = self.repo.all("SELECT * FROM studio_queue WHERE kind=? ORDER BY pos,id", (kind,))
                item_id = int(payload.get("id") or 0)
                index = next((i for i, x in enumerate(items) if x["id"] == item_id or x["sid"] == int(payload.get("sid") or 0)), -1)
                require(index >= 0, "Không tìm thấy mục hàng chờ")
                direction = payload.get("direction") or payload.get("dir") or action
                other = index - 1 if direction in {"up", -1} else index + 1
                if 0 <= other < len(items):
                    a, b = items[index], items[other]
                    self.repo.update("studio_queue", a["id"], pos=b["pos"])
                    self.repo.update("studio_queue", b["id"], pos=a["pos"])
            else:
                raise AppError("Thao tác hàng chờ không hợp lệ")
            self.emit("queue", {"kind": kind})
        return self._queue_view(kind)

    async def _queue_loop(self):
        while not self.closed:
            try:
                for kind in ["film", "aff"]:
                    view = self._queue_view(kind)
                    if view["paused"]:
                        continue
                    available = view["parallel"] - sum(k == kind for k, sid in self.jobs)
                    for item in view["items"]:
                        if available <= 0:
                            break
                        if item["phase"] != "waiting":
                            continue
                        await self.run(kind, item["sid"], "continue")
                        self.repo.update("studio_queue", item["id"], state="running", started_at=time.time())
                        available -= 1
                await asyncio.sleep(.5)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.emit("log", {"entry": {"ts": time.time(), "level": "error", "msg": f"Hàng chờ: {exc}"}})
                await asyncio.sleep(1)
