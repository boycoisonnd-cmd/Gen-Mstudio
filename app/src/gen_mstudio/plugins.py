"""Unified AI Provider & Plugin Manager (built-in CLI/ACP/API providers + external .zip plugins)."""
from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import zipfile
from typing import Any
from urllib.parse import urlsplit

import httpx
from starlette.routing import Route

from .acp_client import clean_cli_env, probe_acp
from .cli_discovery import discover_local_models, inspect_local_config, link_mcp_config, resolve_cli
from .errors import AppError, require


BUILTIN_PLUGINS: list[dict[str, Any]] = [
    {
        "id": "codex",
        "name": "Codex",
        "group": "agent",
        "kind": "cli",
        "icon": "codex",
        "cli": "codex",
        "path_setting": "codex_cli_path",
        "supports_planner": True,
        "supports_mcp": True,
        "script_engine": "codex",
        "description": "OpenAI Codex CLI để lập shot list, viết prompt kế hoạch và kết nối MCP.",
        "subtitle_unset": "Chưa cài · Cài Codex CLI hoặc bật kết nối MCP",
        "docs_hint": "Hỗ trợ tự tìm Codex Desktop/CLI (~/.codex, AppData) hoặc cài qua: npm i -g @openai/codex && codex login",
    },
    {
        "id": "claude_cli",
        "name": "Claude",
        "group": "agent",
        "kind": "cli_mcp",
        "icon": "claude",
        "cli": "claude",
        "path_setting": "claude_cli_path",
        "supports_mcp": True,
        "script_engine": "claude_cli",
        "description": "Claude Code / Claude Desktop kết nối điều khiển Gen-Mstudio qua CLI hoặc MCP.",
        "subtitle_unset": "Chưa cài · Dùng Claude CLI hoặc bật MCP",
        "docs_hint": "Cài Claude Code: npm i -g @anthropic-ai/claude-code — hoặc kết nối MCP 1-click bên dưới.",
    },
    {
        "id": "grok",
        "name": "Grok",
        "group": "agent",
        "kind": "cli_api",
        "icon": "grok",
        "cli": "grok",
        "path_setting": "grok_cli_path",
        "mode_setting": "grok_mode",
        "supports_mcp": True,
        "service": "grok",
        "script_engine": "grok",
        "key_setting": "grok_api_key",
        "model_setting": "grok_api_model",
        "url_setting": "grok_api_url",
        "default_url": "https://api.x.ai/v1",
        "default_model": "grok-3-mini",
        "models": ["grok-3-mini", "grok-3", "grok-2-latest"],
        "key_placeholder": "xai-...",
        "description": "Kết nối Grok qua Grok CLI có sẵn trên máy (~/.grok) hoặc khoá xAI API để lập kế hoạch & viết kịch bản.",
        "subtitle_unset": "Chưa cài · Dùng Grok CLI hoặc khoá xAI API",
        "docs_hint": "Tự nhận Grok CLI tại ~/.grok/bin/grok.exe — hoặc nhập xAI API key từ console.x.ai để dùng cho Script Engine.",
    },
    {
        "id": "antigravity_acp",
        "name": "Antigravity ACP",
        "group": "agent",
        "kind": "acp",
        "icon": "antigravity",
        "cli": "agy",
        "supports_mcp": True,
        "script_engine": "antigravity_acp",
        "description": "Kết nối Antigravity qua CLI có sẵn (agy) hoặc Agent Client Protocol (ACP) endpoint.",
        "subtitle_unset": "Chưa cài · Cấu hình lệnh agy hoặc endpoint ACP",
        "docs_hint": "Tự nhận agy.exe trên máy — hoặc nhập URL ACP endpoint (http://127.0.0.1:...) và kết nối MCP bên dưới.",
    },
    {
        "id": "claude_api",
        "name": "Claude (API)",
        "group": "api",
        "kind": "api",
        "icon": "claude",
        "service": "claude_api",
        "script_engine": "claude_api",
        "key_setting": "claude_api_key",
        "model_setting": "claude_api_model",
        "url_setting": "claude_api_url",
        "default_url": "https://api.anthropic.com",
        "default_model": "claude-sonnet-4-5",
        "models": ["claude-sonnet-4-5", "claude-haiku-4-5", "claude-3-7-sonnet-latest"],
        "key_placeholder": "sk-ant-...",
        "description": "Luồng Anthropic Messages API để viết kịch bản Làm phim / Phim bộ chất lượng cao.",
        "subtitle_unset": "Chưa cài · Dùng khoá Anthropic API",
        "docs_hint": "Tạo API key tại console.anthropic.com (khoá được mã hoá cục bộ trên máy này).",
    },
    {
        "id": "chatgpt_api",
        "name": "ChatGPT (API)",
        "group": "api",
        "kind": "api",
        "icon": "openai",
        "service": "chatgpt_api",
        "script_engine": "chatgpt_api",
        "key_setting": "chatgpt_api_key",
        "model_setting": "chatgpt_api_model",
        "url_setting": "chatgpt_api_url",
        "default_url": "https://api.openai.com/v1",
        "default_model": "gpt-4.1-mini",
        "models": ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"],
        "key_placeholder": "sk-...",
        "description": "Luồng OpenAI ChatGPT API để viết kịch bản song song nhiều cảnh.",
        "subtitle_unset": "Chưa cài · Dùng khoá OpenAI API",
        "docs_hint": "Tạo API key tại platform.openai.com/api-keys (khoá được mã hoá cục bộ).",
    },
    {
        "id": "google_ai_studio",
        "name": "Google AI Studio",
        "group": "api",
        "kind": "api",
        "icon": "gemini",
        "service": "google_ai_studio",
        "script_engine": "google_ai_studio",
        "key_setting": "google_ai_key",
        "model_setting": "google_ai_model",
        "url_setting": "google_ai_url",
        "default_url": "https://generativelanguage.googleapis.com/v1beta",
        "default_model": "gemini-2.5-flash",
        "models": ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
        "key_placeholder": "AIza...",
        "description": "Luồng Google AI Studio (Gemini API) tốc độ cao cho viết kịch bản và dịch thuật.",
        "subtitle_unset": "Chưa cài · Dùng khoá Google AI Studio",
        "docs_hint": "Tạo API key miễn phí/trả phí tại aistudio.google.com/apikey.",
    },
    {
        "id": "deepseek_api",
        "name": "DeepSeek (API)",
        "group": "api",
        "kind": "api",
        "icon": "deepseek",
        "service": "deepseek",
        "script_engine": "deepseek",
        "key_setting": "deepseek_key",
        "model_setting": "deepseek_model",
        "url_setting": "deepseek_url",
        "default_url": "https://api.deepseek.com",
        "default_model": "deepseek-chat",
        "models": ["deepseek-chat", "deepseek-reasoner"],
        "key_placeholder": "sk-...",
        "description": "Luồng DeepSeek API chi phí thấp, viết kịch bản phim dài nhiều cảnh song song.",
        "subtitle_unset": "Chưa cài · Dùng khoá DeepSeek API",
        "docs_hint": "Tạo API key tại platform.deepseek.com › API keys (khoá được mã hoá cục bộ).",
    },
]

BUILTIN_BY_ID = {item["id"]: item for item in BUILTIN_PLUGINS}
SCRIPT_ENGINE_BY_ID = {item["script_engine"]: item for item in BUILTIN_PLUGINS if item.get("script_engine")}
VALID_PLUGIN_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{1,40}$")


def resolve_grok_mode(settings: dict[str, Any]) -> dict[str, Any]:
    """Single source of truth for resolving Grok CLI/ACP vs xAI API execution mode."""
    custom_path = str(settings.get("grok_cli_path") or "").strip()
    mode = str(settings.get("grok_mode") or "auto").strip().lower()
    if mode not in {"auto", "acp_stdio", "cli", "api"}:
        mode = "auto"
    resolved = resolve_cli("grok", custom_path)
    exe = resolved["executable"]
    key_val = str(settings.get("grok_api_key") or "").strip()
    has_key = bool(key_val)
    prefer_cli = mode in {"acp_stdio", "cli"} or (mode == "auto" and not has_key and bool(exe))
    use_cli = bool(exe) and prefer_cli
    use_api = has_key and (mode == "api" or (mode == "auto" and not use_cli))
    active_mode = "acp_stdio" if use_cli else ("api" if use_api else ("acp_stdio" if mode in {"acp_stdio", "cli"} else "api"))
    return {
        "mode": mode,
        "custom_path": custom_path,
        "executable": exe,
        "detect_source": resolved["source"],
        "key": key_val,
        "has_key": has_key,
        "prefer_cli": prefer_cli,
        "use_cli": use_cli,
        "use_api": use_api,
        "active_mode": active_mode,
    }


def _mask_secret(value: str) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    if len(raw) <= 8:
        return raw[:2] + "…"
    return raw[:4] + "…" + raw[-4:]


def _normalize_model_list(raw_models: list[Any], extra_ids: list[str] | None = None) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for entry in raw_models or []:
        if isinstance(entry, dict):
            mid = str(entry.get("id") or entry.get("value") or "").strip()
            label = str(entry.get("label") or entry.get("name") or mid).strip()
        else:
            mid = str(entry or "").strip()
            label = mid
        if mid and mid not in seen:
            seen.add(mid)
            out.append({"id": mid, "label": label or mid})
    for extra in extra_ids or []:
        mid = str(extra or "").strip()
        if mid and mid not in seen:
            seen.add(mid)
            out.append({"id": mid, "label": mid})
    return out


class PluginManager:
    def __init__(self, ctx):
        self.c = ctx
        self.root: Path = self.c.paths["plugins"]
        self.root.mkdir(parents=True, exist_ok=True)
        self._probe_cache: dict[str, dict[str, Any]] = {}

    @staticmethod
    async def _run_version(executable: str) -> str:
        flags = int(getattr(subprocess, "CREATE_NO_WINDOW", 0)) if sys.platform == "win32" else 0
        proc = await asyncio.create_subprocess_exec(
            executable, "--version",
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=clean_cli_env(),
            creationflags=flags,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout=10.0)
        except asyncio.TimeoutError as exc:
            proc.kill()
            await proc.wait()
            raise AppError(f"Kiểm tra phiên bản '{Path(executable).name}' quá thời gian chờ", "cli_timeout", 504) from exc
        text = (out.decode(errors="replace").strip() or err.decode(errors="replace").strip())
        return text.splitlines()[0] if text else Path(executable).name

    def _external_manifests(self) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        if not self.root.is_dir():
            return result
        for child in sorted(self.root.iterdir()):
            manifest_path = child / "plugin.json"
            if not child.is_dir() or not manifest_path.is_file():
                continue
            try:
                raw = json.loads(manifest_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            pid = str(raw.get("id") or child.name).strip()
            if not VALID_PLUGIN_ID.fullmatch(pid) or pid in BUILTIN_BY_ID:
                continue
            kind = str(raw.get("kind") or "external")
            models = [str(m).strip() for m in (raw.get("models") or []) if str(m).strip()]
            default_model = str(raw.get("default_model") or (models[0] if models else "")).strip()
            if default_model and default_model not in models:
                models.insert(0, default_model)
            result.append({
                "id": pid,
                "name": str(raw.get("name") or pid)[:80],
                "version": str(raw.get("version") or "1.0.0")[:32],
                "group": "external",
                "kind": kind,
                "icon": str(raw.get("icon") or "plugin"),
                "description": str(raw.get("description") or "Gói plugin cài thêm")[:300],
                "docs_hint": str(raw.get("docs_hint") or "")[:300],
                "default_url": str(raw.get("base_url") or "").strip().rstrip("/"),
                "default_model": default_model,
                "models": models,
                "key_placeholder": str(raw.get("key_placeholder") or "sk-..."),
                "subtitle_unset": f"v{raw.get('version') or '1.0.0'} · " + ("Chưa nhập API key" if kind == "openai_compat" else "Plugin cài thêm"),
                "external": True,
                "path": str(child),
            })
        return result

    def external_api_config(self, plugin_id: str) -> dict[str, Any] | None:
        ext = next((m for m in self._external_manifests() if m["id"] == plugin_id and m["kind"] == "openai_compat"), None)
        if not ext:
            return None
        settings = self.c.repo.settings()
        secrets_map = settings.get("plugin_secrets") if isinstance(settings.get("plugin_secrets"), dict) else {}
        cfg_map = settings.get("plugin_configs") if isinstance(settings.get("plugin_configs"), dict) else {}
        pcfg = cfg_map.get(plugin_id) if isinstance(cfg_map.get(plugin_id), dict) else {}
        return {
            "id": plugin_id,
            "name": ext["name"],
            "key": str(secrets_map.get(plugin_id) or "").strip(),
            "url": str(pcfg.get("url") or ext["default_url"]).strip().rstrip("/"),
            "model": str(pcfg.get("model") or ext["default_model"]).strip(),
            "models": ext["models"],
            "default_url": ext["default_url"],
            "default_model": ext["default_model"],
        }

    def _disabled_set(self, settings: dict) -> set[str]:
        raw = settings.get("disabled_plugins")
        return {str(x) for x in raw} if isinstance(raw, list) else set()

    def _describe_builtin(self, spec: dict[str, Any], settings: dict, disabled: set[str]) -> dict[str, Any]:
        pid = spec["id"]
        is_disabled = pid in disabled
        item = {
            "id": pid,
            "name": spec["name"],
            "group": spec["group"],
            "kind": spec["kind"],
            "icon": spec["icon"],
            "description": spec["description"],
            "docs_hint": spec.get("docs_hint", ""),
            "supports_planner": bool(spec.get("supports_planner")),
            "supports_mcp": bool(spec.get("supports_mcp")),
            "script_engine": spec.get("script_engine"),
            "external": False,
            "enabled": not is_disabled,
            "status": "not_setup",
            "status_text": spec["subtitle_unset"],
            "configured": False,
            "action_label": "Set up",
            "config": {},
        }
        kind = spec["kind"]
        if kind == "api":
            key_val = str(settings.get(spec["key_setting"]) or "").strip()
            model_val = str(settings.get(spec["model_setting"]) or spec["default_model"]).strip()
            url_val = str(settings.get(spec["url_setting"]) or spec["default_url"]).strip()
            has_key = bool(key_val)
            item["configured"] = has_key
            item["config"] = {
                "has_key": has_key,
                "masked_key": _mask_secret(key_val),
                "model": model_val,
                "default_model": model_val,
                "models": spec["models"],
                "available_models": _normalize_model_list(spec["models"], [model_val]),
                "url": url_val,
                "default_url": spec["default_url"],
                "key_placeholder": spec.get("key_placeholder", "sk-..."),
            }
            if has_key and not is_disabled:
                item["status"] = "ready"
                item["status_text"] = f"Ready · {model_val} ({_mask_secret(key_val)})"
                item["action_label"] = "Manage"
            elif has_key and is_disabled:
                item["status"] = "needs_attention"
                item["status_text"] = "Đã tắt · Bật lại để sử dụng"
                item["action_label"] = "Manage"
        elif kind == "cli_api":
            gm = resolve_grok_mode(settings)
            custom_path = gm["custom_path"]
            mode = gm["mode"]
            exe = gm["executable"]
            resolved = {"executable": exe, "source": gm["detect_source"]}
            local_cfg = inspect_local_config(pid)
            cached = self._probe_cache.get(pid) or {}
            if cached.get("authenticated") is not None:
                local_cfg["authenticated"] = cached["authenticated"]
            key_val = gm["key"]
            model_val = str(settings.get(spec["model_setting"]) or spec["default_model"]).strip()
            cli_model_val = str(settings.get("grok_cli_model") or "").strip()
            url_val = str(settings.get(spec["url_setting"]) or spec["default_url"]).strip()
            has_key = gm["has_key"]
            mcp_on = bool(settings.get("mcp_enabled"))
            use_cli = gm["use_cli"]
            use_api = gm["use_api"]
            active_mode = gm["active_mode"]
            grok_avail = _normalize_model_list(
                cached.get("models") if use_cli and cached.get("models") else spec["models"],
                [cli_model_val, cached.get("current_model") or "", local_cfg.get("detected_model") or "", model_val] if use_cli else [model_val],
            )
            grok_default = (cli_model_val or cached.get("current_model") or local_cfg.get("detected_model") or "") if use_cli else model_val
            item["config"] = {
                "cli": spec["cli"],
                "cli_path": custom_path,
                "executable": exe,
                "detect_source": resolved["source"],
                "mode": mode,
                "active_mode": active_mode,
                "cli_model": cli_model_val,
                "discovered_models": cached.get("models") or [],
                "current_model": cached.get("current_model") or "",
                "available_models": grok_avail,
                "default_model": grok_default,
                "models_need_probe": bool(use_cli and exe and not cached.get("models") and local_cfg.get("authenticated") is not False),
                "has_key": has_key,
                "masked_key": _mask_secret(key_val),
                "model": model_val,
                "models": spec["models"],
                "url": url_val,
                "default_url": spec["default_url"],
                "key_placeholder": spec.get("key_placeholder", "xai-..."),
                "mcp_enabled": mcp_on,
                **local_cfg,
            }
            if (use_cli or use_api) and not is_disabled:
                item["configured"] = True
                if use_cli and local_cfg.get("authenticated") is False:
                    item["status"] = "needs_attention"
                    item["status_text"] = f"Cần đăng nhập · {Path(exe).name} (ACP) · Chạy 'grok login' hoặc nhập xAI API key"
                else:
                    item["status"] = "ready"
                    if use_cli:
                        parts = [f"Ready · {Path(exe).name} (ACP)"]
                        if local_cfg.get("authenticated"):
                            parts.append("Đã đăng nhập")
                        shown_model = cli_model_val or cached.get("current_model") or local_cfg.get("detected_model")
                        if shown_model:
                            parts.append(shown_model)
                        if has_key:
                            parts.append("API sẵn sàng")
                        if local_cfg.get("mcp_linked") and mcp_on:
                            parts.append("MCP ✓")
                        item["status_text"] = " · ".join(parts)
                    else:
                        parts = [f"Ready · {model_val} ({_mask_secret(key_val)})"]
                        if exe:
                            parts.append(f"{Path(exe).name} sẵn sàng")
                        item["status_text"] = " · ".join(parts)
                item["action_label"] = "Manage"
            elif (exe or has_key) and is_disabled:
                item["configured"] = True
                item["status"] = "needs_attention"
                item["status_text"] = "Đã tắt · Bật lại trong Manage"
                item["action_label"] = "Manage"
            elif exe or has_key:
                item["configured"] = True
                item["status"] = "needs_attention"
                item["status_text"] = "Cần kiểm tra · Chế độ đã chọn chưa sẵn sàng"
                item["action_label"] = "Manage"
        elif kind in {"cli", "cli_mcp"}:
            custom_path = str(settings.get(spec.get("path_setting") or "") or "").strip()
            model_key = "codex_model" if pid == "codex" else "claude_cli_model"
            cli_model_val = str(settings.get(model_key) or "").strip()
            resolved = resolve_cli(pid, custom_path)
            exe = resolved["executable"]
            local_cfg = inspect_local_config(pid)
            mcp_on = bool(settings.get("mcp_enabled"))
            local_models = discover_local_models(pid, detected_model=local_cfg.get("detected_model") or "")
            item["config"] = {
                "cli": spec["cli"],
                "cli_path": custom_path,
                "cli_model": cli_model_val,
                "available_models": _normalize_model_list(local_models, [cli_model_val, local_cfg.get("detected_model") or ""]),
                "default_model": cli_model_val or local_cfg.get("detected_model") or "",
                "executable": exe,
                "detect_source": resolved["source"],
                "mcp_enabled": mcp_on,
                **local_cfg,
            }
            if exe and not is_disabled:
                item["configured"] = True
                item["status"] = "ready"
                parts = [f"Ready · {Path(exe).name}"]
                if local_cfg.get("authenticated") is True:
                    parts.append("Đã đăng nhập")
                shown_model = cli_model_val or local_cfg.get("detected_model")
                if shown_model:
                    parts.append(shown_model)
                if local_cfg.get("mcp_linked") and mcp_on:
                    parts.append("MCP ✓")
                elif mcp_on:
                    parts.append("MCP bật")
                item["status_text"] = " · ".join(parts)
                item["action_label"] = "Manage"
            elif mcp_on and not is_disabled:
                item["configured"] = True
                item["status"] = "ready"
                item["status_text"] = "Ready · MCP đang bật"
                item["action_label"] = "Manage"
            elif (exe or mcp_on) and is_disabled:
                item["configured"] = True
                item["status"] = "needs_attention"
                item["status_text"] = "Đã tắt · Bật lại trong Manage"
                item["action_label"] = "Manage"
            else:
                item["status"] = "not_setup"
                item["status_text"] = spec["subtitle_unset"]
                item["action_label"] = "Set up"
        elif kind == "acp":
            cmd = str(settings.get("acp_command") or "").strip()
            endpoint = str(settings.get("acp_endpoint") or "").strip()
            mode = str(settings.get("acp_mode") or "acp_stdio").strip().lower()
            if mode not in {"acp_stdio", "auto", "cli", "endpoint"}:
                mode = "acp_stdio"
            acp_model = str(settings.get("acp_model") or "").strip()
            has_token = bool(str(settings.get("acp_token") or "").strip())
            acp_on = bool(settings.get("acp_enabled"))
            mcp_on = bool(settings.get("mcp_enabled"))
            resolved = resolve_cli(pid, cmd)
            detected_cmd = resolved["executable"]
            local_cfg = inspect_local_config(pid)
            cached = self._probe_cache.get(pid) or {}
            if cached.get("authenticated") is not None:
                local_cfg["authenticated"] = cached["authenticated"]
            use_endpoint = bool(endpoint) and (mode == "endpoint" or (mode in {"auto", "acp_stdio"} and acp_on))
            use_acp_stdio = bool(detected_cmd) and not use_endpoint and mode in {"acp_stdio", "auto"}
            use_cli = bool(detected_cmd) and not use_endpoint and mode == "cli"
            acp_avail = _normalize_model_list(cached.get("models") or [], [acp_model, cached.get("current_model") or ""])
            item["config"] = {
                "cli": spec.get("cli", "agy"),
                "acp_command": cmd,
                "executable": detected_cmd,
                "detected_command": detected_cmd,
                "detect_source": resolved["source"],
                "acp_mode": mode,
                "acp_model": acp_model,
                "discovered_models": cached.get("models") or [],
                "current_model": cached.get("current_model") or "",
                "available_models": acp_avail,
                "default_model": acp_model or cached.get("current_model") or "",
                "models_need_probe": bool(use_acp_stdio and detected_cmd and not cached.get("models")),
                "acp_endpoint": endpoint,
                "has_token": has_token,
                "masked_token": _mask_secret(str(settings.get("acp_token") or "")),
                "acp_enabled": acp_on,
                "mcp_enabled": mcp_on,
                **local_cfg,
            }
            if (use_endpoint or use_acp_stdio or use_cli) and not is_disabled:
                item["configured"] = True
                if not use_endpoint and local_cfg.get("authenticated") is False:
                    item["status"] = "needs_attention"
                    item["status_text"] = f"Cần đăng nhập Google · {Path(detected_cmd).name} (ACP)"
                else:
                    item["status"] = "ready"
                    if use_endpoint:
                        parts = [f"Ready · {endpoint}"]
                    elif use_acp_stdio:
                        parts = [f"Ready · {Path(detected_cmd).name} (ACP)"]
                        if local_cfg.get("authenticated"):
                            parts.append("Đã đăng nhập")
                        shown_model = acp_model or cached.get("current_model")
                        if shown_model:
                            parts.append(shown_model)
                    else:
                        parts = [f"Ready · {Path(detected_cmd).name} (CLI)"]
                        if local_cfg.get("authenticated"):
                            parts.append("Đã đăng nhập")
                    if local_cfg.get("mcp_linked") and mcp_on:
                        parts.append("MCP ✓")
                    item["status_text"] = " · ".join(parts)
                item["action_label"] = "Manage"
            elif (endpoint or detected_cmd or acp_on) and is_disabled:
                item["configured"] = True
                item["status"] = "needs_attention"
                item["status_text"] = "Đã tắt · Bật lại trong Manage"
                item["action_label"] = "Manage"
            elif endpoint or cmd or acp_on:
                item["configured"] = True
                item["status"] = "needs_attention"
                item["status_text"] = "Cần kiểm tra · Chưa bật hoặc chưa tìm thấy ACP CLI"
                item["action_label"] = "Manage"
        return item

    def list_plugins(self) -> dict[str, Any]:
        settings = self.c.repo.settings()
        disabled = self._disabled_set(settings)
        items = [self._describe_builtin(spec, settings, disabled) for spec in BUILTIN_PLUGINS]
        secrets_map = settings.get("plugin_secrets") if isinstance(settings.get("plugin_secrets"), dict) else {}
        cfg_map = settings.get("plugin_configs") if isinstance(settings.get("plugin_configs"), dict) else {}
        for ext in self._external_manifests():
            is_disabled = ext["id"] in disabled
            if ext["kind"] == "openai_compat":
                key_val = str(secrets_map.get(ext["id"]) or "").strip()
                pcfg = cfg_map.get(ext["id"]) if isinstance(cfg_map.get(ext["id"]), dict) else {}
                model_val = str(pcfg.get("model") or ext["default_model"]).strip()
                url_val = str(pcfg.get("url") or ext["default_url"]).strip()
                has_key = bool(key_val)
                status = "not_setup" if not has_key else ("needs_attention" if is_disabled else "ready")
                status_text = ext["subtitle_unset"] if not has_key else ("Đã tắt" if is_disabled else f"Ready · {model_val} ({_mask_secret(key_val)})")
                items.append({
                    **ext,
                    "script_engine": f"plugin:{ext['id']}",
                    "configured": has_key,
                    "enabled": not is_disabled,
                    "status": status,
                    "status_text": status_text,
                    "action_label": "Manage" if has_key else "Set up",
                    "config": {
                        "has_key": has_key,
                        "masked_key": _mask_secret(key_val),
                        "model": model_val,
                        "default_model": model_val,
                        "models": ext["models"],
                        "available_models": _normalize_model_list(ext["models"], [model_val]),
                        "url": url_val,
                        "default_url": ext["default_url"],
                        "key_placeholder": ext["key_placeholder"],
                        "version": ext["version"],
                        "path": ext["path"],
                    },
                })
            else:
                items.append({
                    **ext,
                    "configured": True,
                    "enabled": not is_disabled,
                    "status": "needs_attention" if is_disabled else "ready",
                    "status_text": "Đã tắt" if is_disabled else f"Ready · v{ext['version']}",
                    "action_label": "Manage",
                    "config": {"version": ext["version"], "path": ext["path"]},
                })
        return {
            "plugins": items,
            "plugins_dir": str(self.root),
            "script_engines": [
                {
                    "id": p["script_engine"],
                    "plugin_id": p["id"],
                    "name": p["name"],
                    "group": p["group"],
                    "kind": p["kind"],
                    "status": p["status"],
                    "status_text": p["status_text"],
                    "enabled": p["enabled"],
                    "ready": p["status"] == "ready",
                    "active_mode": p["config"].get("active_mode") or p["config"].get("acp_mode") or p["kind"],
                    "model": p["config"].get("default_model") or p["config"].get("model", ""),
                    "default_model": p["config"].get("default_model") or p["config"].get("model", ""),
                    "models": p["config"].get("models", []),
                    "available_models": p["config"].get("available_models", []),
                    "models_need_probe": bool(p["config"].get("models_need_probe")),
                }
                for p in items if p.get("script_engine")
            ],
        }

    def configure(self, plugin_id: str, data: dict[str, Any]) -> dict[str, Any]:
        settings = self.c.repo.settings()
        disabled = self._disabled_set(settings)
        changes: dict[str, Any] = {}
        if "enabled" in data:
            if data["enabled"]:
                disabled.discard(plugin_id)
            else:
                disabled.add(plugin_id)
            changes["disabled_plugins"] = sorted(disabled)

        spec = BUILTIN_BY_ID.get(plugin_id)
        if spec:
            kind = spec["kind"]
            if kind in {"api", "cli_api"}:
                if "key" in data and data["key"] is not None:
                    raw_key = str(data["key"]).strip()
                    if raw_key:
                        changes[spec["key_setting"]] = raw_key
                if "model" in data and str(data["model"]).strip():
                    changes[spec["model_setting"]] = str(data["model"]).strip()
                if "url" in data:
                    url = str(data["url"] or "").strip() or spec["default_url"]
                    parsed = urlsplit(url)
                    require(parsed.scheme in {"https", "http"} and bool(parsed.hostname), "URL API không hợp lệ")
                    changes[spec["url_setting"]] = url.rstrip("/")
                if kind == "cli_api":
                    if "cli_path" in data:
                        changes[spec["path_setting"]] = str(data["cli_path"] or "").strip()[:300]
                    if "cli_model" in data:
                        changes["grok_cli_model"] = str(data["cli_model"] or "").strip()[:120]
                    if "mode" in data:
                        mode = str(data["mode"] or "auto").strip().lower()
                        require(mode in {"auto", "acp_stdio", "cli", "api"}, "Chế độ kết nối không hợp lệ")
                        changes[spec["mode_setting"]] = mode
                    if "mcp_enabled" in data:
                        changes["mcp_enabled"] = bool(data["mcp_enabled"])
            elif kind in {"cli", "cli_mcp"}:
                if "cli_path" in data and spec.get("path_setting"):
                    changes[spec["path_setting"]] = str(data["cli_path"] or "").strip()[:300]
                if "cli_model" in data:
                    model_key = "codex_model" if plugin_id == "codex" else "claude_cli_model"
                    changes[model_key] = str(data["cli_model"] or "").strip()[:120]
                if "mcp_enabled" in data:
                    changes["mcp_enabled"] = bool(data["mcp_enabled"])
            elif kind == "acp":
                if "acp_command" in data:
                    changes["acp_command"] = str(data["acp_command"] or "").strip()[:300]
                if "acp_model" in data:
                    changes["acp_model"] = str(data["acp_model"] or "").strip()[:120]
                if "acp_mode" in data:
                    mode = str(data["acp_mode"] or "acp_stdio").strip().lower()
                    require(mode in {"acp_stdio", "auto", "cli", "endpoint"}, "Chế độ ACP không hợp lệ")
                    changes["acp_mode"] = mode
                if "acp_endpoint" in data:
                    ep = str(data["acp_endpoint"] or "").strip()
                    if ep:
                        parsed = urlsplit(ep)
                        require(parsed.scheme in {"http", "https", "ws", "wss"} and bool(parsed.hostname),
                                "ACP endpoint phải là URL http(s) hoặc ws(s) hợp lệ")
                    changes["acp_endpoint"] = ep
                if "acp_token" in data and data["acp_token"] is not None:
                    raw_tok = str(data["acp_token"]).strip()
                    if raw_tok:
                        changes["acp_token"] = raw_tok
                if "acp_enabled" in data:
                    changes["acp_enabled"] = bool(data["acp_enabled"])
                if "mcp_enabled" in data:
                    changes["mcp_enabled"] = bool(data["mcp_enabled"])
        else:
            ext = next((m for m in self._external_manifests() if m["id"] == plugin_id), None)
            require(ext is not None, "Không tìm thấy plugin", "not_found", 404)
            if ext["kind"] == "openai_compat":
                if "key" in data and data["key"] is not None:
                    raw_key = str(data["key"]).strip()
                    if raw_key:
                        secrets_map = dict(settings.get("plugin_secrets") or {}) if isinstance(settings.get("plugin_secrets"), dict) else {}
                        secrets_map[plugin_id] = raw_key
                        changes["plugin_secrets"] = secrets_map
                cfg_map = dict(settings.get("plugin_configs") or {}) if isinstance(settings.get("plugin_configs"), dict) else {}
                pcfg = dict(cfg_map.get(plugin_id) or {}) if isinstance(cfg_map.get(plugin_id), dict) else {}
                if "model" in data and str(data["model"]).strip():
                    pcfg["model"] = str(data["model"]).strip()
                if "url" in data:
                    url = str(data["url"] or "").strip() or ext["default_url"]
                    parsed = urlsplit(url)
                    require(parsed.scheme in {"https", "http"} and bool(parsed.hostname), "URL API không hợp lệ")
                    pcfg["url"] = url.rstrip("/")
                cfg_map[plugin_id] = pcfg
                changes["plugin_configs"] = cfg_map

        if changes:
            self.c.repo.set_settings(changes)
        return self.list_plugins()

    def reset(self, plugin_id: str) -> dict[str, Any]:
        spec = BUILTIN_BY_ID.get(plugin_id)
        if spec is None:
            ext = next((m for m in self._external_manifests() if m["id"] == plugin_id and m["kind"] == "openai_compat"), None)
            require(ext is not None, "Không tìm thấy plugin", "not_found", 404)
            settings = self.c.repo.settings()
            secrets_map = dict(settings.get("plugin_secrets") or {}) if isinstance(settings.get("plugin_secrets"), dict) else {}
            secrets_map.pop(plugin_id, None)
            self.c.repo.set_settings({"plugin_secrets": secrets_map})
            return self.list_plugins()
        changes: dict[str, Any] = {}
        if spec["kind"] in {"api", "cli_api"}:
            changes[spec["key_setting"]] = ""
            changes[spec["url_setting"]] = spec["default_url"]
            changes[spec["model_setting"]] = spec["default_model"]
            if spec["kind"] == "cli_api":
                changes[spec["path_setting"]] = ""
                changes[spec["mode_setting"]] = "auto"
                changes["grok_cli_model"] = ""
        elif spec["kind"] in {"cli", "cli_mcp"}:
            if spec.get("path_setting"):
                changes[spec["path_setting"]] = ""
            changes["codex_model" if plugin_id == "codex" else "claude_cli_model"] = ""
        elif spec["kind"] == "acp":
            changes.update(acp_command="", acp_endpoint="", acp_token="", acp_enabled=False, acp_mode="acp_stdio", acp_model="")
        self._probe_cache.pop(plugin_id, None)
        if changes:
            self.c.repo.set_settings(changes)
        return self.list_plugins()

    def connect_mcp(self, plugin_id: str, base_url: str) -> dict[str, Any]:
        spec = BUILTIN_BY_ID.get(plugin_id)
        require(spec is not None and spec.get("supports_mcp"), "Plugin này không hỗ trợ kết nối MCP")
        settings = self.c.repo.settings()
        patch: dict[str, Any] = {}
        token = str(settings.get("mcp_token") or "").strip()
        if not token:
            token = secrets.token_urlsafe(32)
            patch["mcp_token"] = token
        if not settings.get("mcp_enabled"):
            patch["mcp_enabled"] = True
        if patch:
            self.c.ops.update_settings(patch)
        mcp_url = str(base_url).rstrip("/") + "/mcp"
        link_res = link_mcp_config(plugin_id, mcp_url, token)
        return {
            "ok": True,
            "plugin_id": plugin_id,
            "mcp_url": mcp_url,
            **link_res,
            **self.list_plugins(),
        }

    async def test(self, plugin_id: str) -> dict[str, Any]:
        spec = BUILTIN_BY_ID.get(plugin_id)
        if spec is None:
            ext_cfg = self.external_api_config(plugin_id)
            require(ext_cfg is not None, "Không tìm thấy plugin hỗ trợ kiểm tra", "not_found", 404)
            res = await self.c.providers.integration("openai_compat", "check", ext_cfg)
            return {"ok": True, "plugin_id": plugin_id, "message": res.get("text") or f"Kết nối {ext_cfg['name']} thành công", "details": res}
        kind = spec["kind"]
        st = self.c.repo.settings()
        if kind == "api":
            res = await self.c.providers.integration(spec["service"], "check", {})
            return {"ok": True, "plugin_id": plugin_id, "message": res.get("text") or f"Kết nối {spec['name']} thành công", "details": res}
        if kind == "cli_api":
            mode = str(st.get(spec["mode_setting"]) or "auto").strip().lower()
            has_key = bool(str(st.get(spec["key_setting"]) or "").strip())
            resolved = resolve_cli(plugin_id, str(st.get(spec["path_setting"]) or ""))
            exe = resolved["executable"]
            local_cfg = inspect_local_config(plugin_id)
            if mode == "api" or (mode == "auto" and has_key and not exe):
                res = await self.c.providers.integration(spec["service"], "check", {})
                return {
                    "ok": True, "plugin_id": plugin_id,
                    "message": res.get("text") or f"Kết nối {spec['name']} API thành công",
                    "details": {**res, "mode": "api", "executable": exe, **local_cfg},
                }
            if exe:
                probe = await probe_acp([exe, "--permission-mode", "plan", "agent", "stdio"], cwd=self.c.paths["data"], timeout=15.0)
                self._probe_cache[plugin_id] = probe
                ver_text = f"grok {probe['agent_version']}" if probe.get("agent_version") else await self._run_version(exe)
                details = {"mode": "acp_stdio", "executable": exe, "version": ver_text, "source": resolved["source"], **local_cfg, **probe}
                if probe.get("authenticated") is False:
                    raise AppError(
                        f"Đã kết nối {ver_text} qua ACP nhưng chưa đăng nhập tài khoản Grok. Mở Terminal chạy 'grok login' hoặc nhập xAI API key.",
                        "grok_unauthenticated", 401, details,
                    )
                notes = [f"{ver_text} (ACP)"]
                if probe.get("authenticated"):
                    notes.append("đã đăng nhập")
                if probe.get("models"):
                    notes.append(f"{len(probe['models'])} models")
                if probe.get("current_model"):
                    notes.append(f"mặc định: {probe['current_model']}")
                return {
                    "ok": True, "plugin_id": plugin_id,
                    "message": "Sẵn sàng: " + " · ".join(notes),
                    "details": details,
                    **self.list_plugins(),
                }
            if has_key:
                res = await self.c.providers.integration(spec["service"], "check", {})
                return {"ok": True, "plugin_id": plugin_id, "message": res.get("text") or f"Kết nối {spec['name']} API thành công", "details": res}
            raise AppError(f"Chưa tìm thấy {spec['cli']} CLI và chưa nhập xAI API key", "cli_missing", 409)
        if kind in {"cli", "cli_mcp"}:
            custom_path = str(st.get(spec.get("path_setting") or "") or "")
            resolved = resolve_cli(plugin_id, custom_path)
            exe = resolved["executable"]
            local_cfg = inspect_local_config(plugin_id)
            if not exe:
                if st.get("mcp_enabled"):
                    return {"ok": True, "plugin_id": plugin_id, "message": f"Chưa cài {spec['cli']} CLI nhưng MCP đang bật", "details": local_cfg}
                raise AppError(f"Chưa tìm thấy lệnh '{spec['cli']}' trên PATH hoặc thư mục cài đặt chuẩn", "cli_missing", 409)
            ver_text = await self._run_version(exe)
            notes = [ver_text]
            if local_cfg.get("authenticated") is True:
                notes.append("đã đăng nhập")
            if local_cfg.get("detected_model"):
                notes.append(f"model: {local_cfg['detected_model']}")
            if local_cfg.get("mcp_linked") and st.get("mcp_enabled"):
                notes.append("MCP đã kết nối")
            return {
                "ok": True, "plugin_id": plugin_id,
                "message": "Sẵn sàng: " + " · ".join(notes),
                "details": {"executable": exe, "version": ver_text, "source": resolved["source"], **local_cfg},
            }
        if kind == "acp":
            endpoint = str(st.get("acp_endpoint") or "").strip()
            cmd = str(st.get("acp_command") or "").strip()
            mode = str(st.get("acp_mode") or "acp_stdio").strip().lower()
            acp_on = bool(st.get("acp_enabled"))
            local_cfg = inspect_local_config(plugin_id)
            if endpoint and (mode == "endpoint" or (mode in {"auto", "acp_stdio"} and acp_on)) and endpoint.startswith(("http://", "https://")):
                try:
                    async with httpx.AsyncClient(timeout=6) as client:
                        resp = await client.get(endpoint)
                    return {"ok": True, "plugin_id": plugin_id, "message": f"Kết nối ACP endpoint thành công (HTTP {resp.status_code})", "details": {"endpoint": endpoint, "status_code": resp.status_code, **local_cfg}}
                except httpx.HTTPError as exc:
                    raise AppError(f"Không kết nối được ACP endpoint: {exc}", "acp_unreachable", 502) from exc
            resolved = resolve_cli(plugin_id, cmd)
            exe = resolved["executable"]
            require(bool(exe), f"Chưa tìm thấy lệnh ACP '{cmd or 'agy'}' trên máy và chưa cấu hình endpoint", "acp_missing", 409)
            if mode == "cli":
                ver_text = await self._run_version(exe)
                return {
                    "ok": True, "plugin_id": plugin_id,
                    "message": f"Sẵn sàng: agy {ver_text} (CLI print mode)",
                    "details": {"mode": "cli", "executable": exe, "version": ver_text, "source": resolved["source"], **local_cfg},
                }
            probe = await probe_acp([exe, "acp"], cwd=self.c.paths["data"], timeout=20.0)
            self._probe_cache[plugin_id] = probe
            label = probe.get("agent_name") or "Antigravity ACP"
            ver = probe.get("agent_version") or ""
            details = {"mode": "acp_stdio", "executable": exe, "version": ver, "source": resolved["source"], **local_cfg, **probe}
            if probe.get("authenticated") is False:
                raise AppError(
                    f"Đã kết nối {label} {ver} nhưng chưa đăng nhập Google. Hãy mở Antigravity / chạy 'agy' để đăng nhập Google trước.",
                    "acp_unauthenticated", 401, details,
                )
            notes = [f"{label} {ver}".strip()]
            if probe.get("authenticated"):
                notes.append("đã đăng nhập")
            if probe.get("models"):
                notes.append(f"{len(probe['models'])} models")
            if probe.get("current_model"):
                notes.append(f"mặc định: {probe['current_model']}")
            if local_cfg.get("mcp_linked") and st.get("mcp_enabled"):
                notes.append("MCP đã kết nối")
            return {
                "ok": True, "plugin_id": plugin_id,
                "message": "Sẵn sàng: " + " · ".join(notes),
                "details": details,
                **self.list_plugins(),
            }
        raise AppError("Loại plugin không hỗ trợ kiểm tra")

    def install_zip(self, raw_bytes: bytes) -> dict[str, Any]:
        require(0 < len(raw_bytes) <= 20 * 1024 * 1024, "File plugin .zip trống hoặc vượt quá 20MB")
        try:
            zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
        except zipfile.BadZipFile as exc:
            raise AppError("File không phải định dạng .zip hợp lệ", "invalid_plugin_zip") from exc
        with zf:
            names = zf.namelist()
            manifest_member = next((n for n in names if n == "plugin.json" or n.endswith("/plugin.json") and n.count("/") == 1), None)
            require(bool(manifest_member), "Gói plugin thiếu file plugin.json ở thư mục gốc", "invalid_plugin_manifest")
            prefix = manifest_member[:-len("plugin.json")]
            try:
                manifest = json.loads(zf.read(manifest_member).decode("utf-8"))
            except (UnicodeDecodeError, ValueError) as exc:
                raise AppError("File plugin.json không phải JSON hợp lệ", "invalid_plugin_manifest") from exc
            pid = str(manifest.get("id") or "").strip()
            require(bool(VALID_PLUGIN_ID.fullmatch(pid)), "ID plugin chỉ gồm chữ thường, số, gạch ngang/dưới (2–41 ký tự)")
            require(pid not in BUILTIN_BY_ID, "ID plugin trùng với plugin hệ thống", "plugin_id_conflict", 409)
            target = (self.root / pid).resolve()
            require(str(target).startswith(str(self.root.resolve())), "Đường dẫn plugin không hợp lệ")
            if target.exists():
                shutil.rmtree(target)
            target.mkdir(parents=True, exist_ok=True)
            for info in zf.infolist():
                if info.is_dir():
                    continue
                rel = info.filename[len(prefix):] if prefix and info.filename.startswith(prefix) else info.filename
                rel_path = Path(rel)
                require(not rel_path.is_absolute() and ".." not in rel_path.parts, "Gói plugin chứa đường dẫn không an toàn")
                dest = (target / rel_path).resolve()
                require(str(dest).startswith(str(target)), "Gói plugin chứa đường dẫn vượt phạm vi")
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(zf.read(info.filename))
        return {"installed": pid, **self.list_plugins()}

    def uninstall(self, plugin_id: str) -> dict[str, Any]:
        require(plugin_id not in BUILTIN_BY_ID, "Không thể gỡ plugin tích hợp sẵn; hãy tắt hoặc xóa cấu hình")
        require(bool(VALID_PLUGIN_ID.fullmatch(plugin_id)), "ID plugin không hợp lệ")
        target = (self.root / plugin_id).resolve()
        require(target.is_dir() and str(target).startswith(str(self.root.resolve())), "Không tìm thấy plugin để gỡ", "not_found", 404)
        shutil.rmtree(target)
        settings = self.c.repo.settings()
        changes: dict[str, Any] = {}
        disabled = self._disabled_set(settings)
        if plugin_id in disabled:
            disabled.discard(plugin_id)
            changes["disabled_plugins"] = sorted(disabled)
        if isinstance(settings.get("plugin_secrets"), dict) and plugin_id in settings["plugin_secrets"]:
            sm = dict(settings["plugin_secrets"]); sm.pop(plugin_id, None); changes["plugin_secrets"] = sm
        if isinstance(settings.get("plugin_configs"), dict) and plugin_id in settings["plugin_configs"]:
            cm = dict(settings["plugin_configs"]); cm.pop(plugin_id, None); changes["plugin_configs"] = cm
        if changes:
            self.c.repo.set_settings(changes)
        return self.list_plugins()

    async def list_models(self, plugin_id: str, *, refresh: bool = False) -> dict[str, Any]:
        spec = BUILTIN_BY_ID.get(plugin_id)
        if spec is None:
            ext_cfg = self.external_api_config(plugin_id)
            require(ext_cfg is not None, "Không tìm thấy plugin", "not_found", 404)
            return {
                "plugin_id": plugin_id,
                "models": _normalize_model_list(ext_cfg.get("models") or [], [ext_cfg.get("model") or ""]),
                "default_model": ext_cfg.get("model") or "",
            }
        st = self.c.repo.settings()
        probe_error = ""
        if plugin_id == "antigravity_acp":
            resolved = resolve_cli(plugin_id, str(st.get("acp_command") or ""))
            exe = resolved["executable"]
            if exe and (refresh or plugin_id not in self._probe_cache):
                try:
                    self._probe_cache[plugin_id] = await probe_acp([exe, "acp"], cwd=self.c.paths["data"], timeout=15.0)
                except AppError as exc:
                    probe_error = str(exc)
        elif plugin_id == "grok":
            gm = resolve_grok_mode(st)
            if gm["use_cli"] and (refresh or plugin_id not in self._probe_cache):
                try:
                    self._probe_cache[plugin_id] = await probe_acp(
                        [gm["executable"], "--permission-mode", "plan", "agent", "stdio"], cwd=self.c.paths["data"], timeout=15.0
                    )
                except AppError as exc:
                    probe_error = str(exc)

        listing = self.list_plugins()
        found = next((p for p in listing["plugins"] if p["id"] == plugin_id), None)
        cfg = found["config"] if found else {}
        return {
            "plugin_id": plugin_id,
            "models": cfg.get("available_models") or [],
            "default_model": cfg.get("default_model") or "",
            "authenticated": cfg.get("authenticated"),
            "error": probe_error,
            **listing,
        }

    def routes(self, ok, body) -> list[Route]:
        async def plugins_list(request):
            return ok(self.list_plugins())
        async def plugins_models(request):
            refresh = str(request.query_params.get("refresh") or "").lower() in {"1", "true", "yes"}
            return ok(await self.list_models(request.path_params["plugin_id"], refresh=refresh))
        async def plugins_config(request):
            return ok(self.configure(request.path_params["plugin_id"], await body(request)))
        async def plugins_reset(request):
            return ok(self.reset(request.path_params["plugin_id"]))
        async def plugins_test(request):
            return ok(await self.test(request.path_params["plugin_id"]))
        async def plugins_connect_mcp(request):
            return ok(self.connect_mcp(request.path_params["plugin_id"], str(request.base_url)))
        async def plugins_install(request):
            form = await request.form()
            upload = form.get("file")
            require(upload is not None and hasattr(upload, "read"), "Chọn file plugin .zip để cài đặt")
            return ok(self.install_zip(await upload.read()))
        async def plugins_uninstall(request):
            return ok(self.uninstall(request.path_params["plugin_id"]))
        return [
            Route("/api/plugins", plugins_list, methods=["GET"], name="plugins_list"),
            Route("/api/plugins/install", plugins_install, methods=["POST"], name="plugins_install"),
            Route("/api/plugins/{plugin_id}/models", plugins_models, methods=["GET"], name="plugins_models"),
            Route("/api/plugins/{plugin_id}/config", plugins_config, methods=["POST"], name="plugins_config"),
            Route("/api/plugins/{plugin_id}/reset", plugins_reset, methods=["POST"], name="plugins_reset"),
            Route("/api/plugins/{plugin_id}/test", plugins_test, methods=["POST"], name="plugins_test"),
            Route("/api/plugins/{plugin_id}/connect-mcp", plugins_connect_mcp, methods=["POST"], name="plugins_connect_mcp"),
            Route("/api/plugins/{plugin_id}", plugins_uninstall, methods=["DELETE"], name="plugins_uninstall"),
        ]
