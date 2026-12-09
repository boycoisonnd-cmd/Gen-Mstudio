"""Safe local CLI discovery, read-only config inspection, and opt-in MCP linking."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shlex
import shutil
import sys
import tomllib
from typing import Any

from .errors import AppError, require


CLI_COMMANDS: dict[str, list[str]] = {
    "codex": ["codex"],
    "claude_cli": ["claude"],
    "grok": ["grok"],
    "antigravity_acp": ["agy", "antigravity"],
}


def _known_candidates(plugin_id: str, home: Path, env: dict[str, str], platform: str) -> list[Path]:
    is_win = platform.startswith("win")
    local_app = Path(env.get("LOCALAPPDATA") or (home / "AppData" / "Local"))
    roaming_app = Path(env.get("APPDATA") or (home / "AppData" / "Roaming"))
    program_files = Path(env.get("ProgramFiles") or r"C:\Program Files")

    if plugin_id == "codex":
        if is_win:
            return [
                local_app / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe",
                home / ".codex" / "packages" / "standalone" / "current" / "bin" / "codex.exe",
                home / ".codex" / "packages" / "app-server-daemon" / "current" / "bin" / "codex.exe",
                roaming_app / "npm" / "codex.cmd",
                roaming_app / "npm" / "codex.exe",
                program_files / "nodejs" / "codex.cmd",
                home / ".local" / "bin" / "codex.exe",
            ]
        return [
            home / ".codex" / "packages" / "standalone" / "current" / "bin" / "codex",
            home / ".codex" / "packages" / "app-server-daemon" / "current" / "bin" / "codex",
            home / ".npm-global" / "bin" / "codex",
            home / ".local" / "bin" / "codex",
            Path("/opt/homebrew/bin/codex"),
            Path("/usr/local/bin/codex"),
        ]

    if plugin_id == "claude_cli":
        if is_win:
            return [
                program_files / "nodejs" / "claude.cmd",
                roaming_app / "npm" / "claude.cmd",
                roaming_app / "npm" / "claude.exe",
                local_app / "Programs" / "claude-code" / "claude.exe",
                home / ".claude" / "local" / "claude.exe",
                home / ".local" / "bin" / "claude.exe",
            ]
        return [
            home / ".claude" / "local" / "claude",
            home / ".npm-global" / "bin" / "claude",
            home / ".local" / "bin" / "claude",
            Path("/opt/homebrew/bin/claude"),
            Path("/usr/local/bin/claude"),
        ]

    if plugin_id == "grok":
        if is_win:
            return [
                home / ".grok" / "bin" / "grok.exe",
                local_app / "grok" / "bin" / "grok.exe",
                local_app / "Programs" / "grok" / "grok.exe",
                roaming_app / "npm" / "grok.cmd",
                home / ".local" / "bin" / "grok.exe",
            ]
        return [
            home / ".grok" / "bin" / "grok",
            home / ".local" / "bin" / "grok",
            Path("/opt/homebrew/bin/grok"),
            Path("/usr/local/bin/grok"),
        ]

    if plugin_id == "antigravity_acp":
        if is_win:
            return [
                local_app / "agy" / "bin" / "agy.exe",
                home / ".gemini" / "bin" / "agy.exe",
                home / ".gemini" / "antigravity-cli" / "agy.exe",
                home / ".local" / "bin" / "agy.exe",
                local_app / "Programs" / "Antigravity IDE" / "bin" / "antigravity-ide.cmd",
            ]
        return [
            home / ".gemini" / "bin" / "agy",
            home / ".local" / "bin" / "agy",
            Path("/opt/homebrew/bin/agy"),
            Path("/usr/local/bin/agy"),
        ]

    return []


def resolve_cli(
    plugin_id: str,
    custom_path: str = "",
    *,
    home: Path | None = None,
    env: dict[str, str] | None = None,
    platform: str | None = None,
) -> dict[str, str]:
    """Resolve CLI executable from custom path -> PATH -> known installation directories."""
    resolved_home = (home or Path.home()).expanduser()
    resolved_env = dict(os.environ if env is None else env)
    resolved_platform = platform or sys.platform
    path_env = resolved_env.get("PATH")

    custom = str(custom_path or "").strip().strip('"').strip("'")
    if custom:
        candidate = Path(custom).expanduser()
        if candidate.is_file():
            return {"executable": str(candidate), "source": "custom"}
        found_custom = shutil.which(custom, path=path_env)
        if found_custom:
            return {"executable": found_custom, "source": "custom"}

    for cmd in CLI_COMMANDS.get(plugin_id, []):
        found = shutil.which(cmd, path=path_env)
        if found:
            return {"executable": found, "source": "path"}

    for candidate in _known_candidates(plugin_id, resolved_home, resolved_env, resolved_platform):
        try:
            if candidate.is_file():
                return {"executable": str(candidate), "source": "known_location"}
        except OSError:
            continue

    return {"executable": "", "source": "missing"}


def _read_json_safe(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else {}
    except (OSError, ValueError):
        return {}


def _read_toml_safe(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        raw = tomllib.loads(path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else {}
    except (OSError, ValueError):
        return {}


def _non_empty_file(path: Path) -> bool:
    try:
        return path.is_file() and path.stat().st_size > 2
    except OSError:
        return False


def inspect_local_config(
    plugin_id: str,
    *,
    home: Path | None = None,
    env: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Read non-secret metadata from existing local CLI configs (never returns tokens/keys)."""
    resolved_home = (home or Path.home()).expanduser()
    resolved_env = dict(os.environ if env is None else env)
    info: dict[str, Any] = {
        "config_file": "",
        "auth_file": "",
        "authenticated": None,
        "detected_model": "",
        "mcp_linked": False,
        "mcp_config_path": "",
        "env_key_present": False,
    }

    if plugin_id == "codex":
        codex_dir = resolved_home / ".codex"
        cfg_path = codex_dir / "config.toml"
        auth_path = codex_dir / "auth.json"
        info["mcp_config_path"] = str(cfg_path)
        if cfg_path.is_file():
            info["config_file"] = str(cfg_path)
            data = _read_toml_safe(cfg_path)
            model = data.get("model")
            if isinstance(model, str):
                info["detected_model"] = model.strip()
            mcp_servers = data.get("mcp_servers")
            if isinstance(mcp_servers, dict) and "gen-mstudio" in mcp_servers:
                info["mcp_linked"] = True
        if _non_empty_file(auth_path):
            info["auth_file"] = str(auth_path)
            info["authenticated"] = True
        elif resolved_env.get("OPENAI_API_KEY"):
            info["env_key_present"] = True
            info["authenticated"] = True
        else:
            info["authenticated"] = False

    elif plugin_id == "claude_cli":
        claude_json = resolved_home / ".claude.json"
        settings_json = resolved_home / ".claude" / "settings.json"
        info["mcp_config_path"] = str(claude_json)
        if settings_json.is_file():
            info["config_file"] = str(settings_json)
            sdata = _read_json_safe(settings_json)
            model = sdata.get("model")
            if isinstance(model, str):
                info["detected_model"] = model.strip()
        if claude_json.is_file():
            if not info["config_file"]:
                info["config_file"] = str(claude_json)
            cdata = _read_json_safe(claude_json)
            mcp_servers = cdata.get("mcpServers")
            if isinstance(mcp_servers, dict) and "gen-mstudio" in mcp_servers:
                info["mcp_linked"] = True
            has_oauth = bool(cdata.get("oauthAccount") or cdata.get("userID") or cdata.get("primaryApiKey"))
            info["auth_file"] = str(claude_json)
            info["authenticated"] = True if has_oauth else None
        if resolved_env.get("ANTHROPIC_API_KEY"):
            info["env_key_present"] = True
            info["authenticated"] = True

    elif plugin_id == "grok":
        grok_dir = resolved_home / ".grok"
        cfg_path = grok_dir / "config.toml"
        auth_path = grok_dir / "auth.json"
        info["mcp_config_path"] = str(cfg_path)
        if cfg_path.is_file():
            info["config_file"] = str(cfg_path)
            data = _read_toml_safe(cfg_path)
            cli_sec = data.get("cli") if isinstance(data.get("cli"), dict) else {}
            model = data.get("model") or cli_sec.get("model")
            if isinstance(model, str):
                info["detected_model"] = model.strip()
            mcp_servers = data.get("mcp_servers")
            if isinstance(mcp_servers, dict) and "gen-mstudio" in mcp_servers:
                info["mcp_linked"] = True
        if _non_empty_file(auth_path):
            info["auth_file"] = str(auth_path)
            info["authenticated"] = True
        elif resolved_env.get("XAI_API_KEY"):
            info["env_key_present"] = True
            info["authenticated"] = True
        else:
            info["authenticated"] = False

    elif plugin_id == "antigravity_acp":
        gemini_dir = resolved_home / ".gemini"
        mcp_path = gemini_dir / "antigravity" / "mcp_config.json"
        oauth_path = gemini_dir / "oauth_creds.json"
        accounts_path = gemini_dir / "google_accounts.json"
        info["mcp_config_path"] = str(mcp_path)
        if mcp_path.is_file():
            info["config_file"] = str(mcp_path)
            mdata = _read_json_safe(mcp_path)
            mcp_servers = mdata.get("mcpServers")
            if isinstance(mcp_servers, dict) and "gen-mstudio" in mcp_servers:
                info["mcp_linked"] = True
        if _non_empty_file(oauth_path) or _non_empty_file(accounts_path):
            info["auth_file"] = str(oauth_path if oauth_path.is_file() else accounts_path)
            info["authenticated"] = True
        else:
            info["authenticated"] = False

    return info


CLAUDE_CLI_DEFAULT_MODELS: list[dict[str, str]] = [
    {"id": "claude-sonnet-4-5", "label": "Claude Sonnet 4.5"},
    {"id": "claude-opus-4-5", "label": "Claude Opus 4.5"},
    {"id": "claude-haiku-4-5", "label": "Claude Haiku 4.5"},
    {"id": "claude-3-7-sonnet-latest", "label": "Claude 3.7 Sonnet"},
]


def discover_local_models(
    plugin_id: str,
    *,
    home: Path | None = None,
    detected_model: str = "",
) -> list[dict[str, str]]:
    """Read available model choices from local CLI caches/configs (fast, read-only)."""
    resolved_home = (home or Path.home()).expanduser()
    items: list[dict[str, str]] = []
    seen: set[str] = set()

    def _add(mid: str, label: str = "") -> None:
        m = str(mid or "").strip()
        if not m or m in seen:
            return
        seen.add(m)
        items.append({"id": m, "label": str(label or m).strip()})

    if plugin_id == "codex":
        cache_path = resolved_home / ".codex" / "models_cache.json"
        raw = _read_json_safe(cache_path)
        raw_models = raw.get("models") if isinstance(raw.get("models"), list) else []
        for entry in raw_models:
            if not isinstance(entry, dict):
                continue
            if str(entry.get("visibility") or "").lower() == "hide":
                continue
            slug = str(entry.get("slug") or entry.get("id") or "").strip()
            name = str(entry.get("display_name") or entry.get("name") or slug).strip()
            if slug:
                _add(slug, name)
        if detected_model:
            _add(detected_model, detected_model)

    elif plugin_id == "claude_cli":
        if detected_model:
            _add(detected_model, detected_model)
        for entry in CLAUDE_CLI_DEFAULT_MODELS:
            _add(entry["id"], entry["label"])

    return items


def cli_quote(value: str, *, platform: str | None = None) -> str:
    resolved_platform = platform or sys.platform
    if resolved_platform.startswith("win"):
        return "'" + str(value).replace("'", "''") + "'"
    return shlex.quote(str(value))


def format_cli_prefix(executable: str, fallback_name: str, *, platform: str | None = None) -> str:
    """Format CLI command prefix so PowerShell/POSIX copy-paste works even when CLI is not on PATH."""
    resolved_platform = platform or sys.platform
    exe = str(executable or "").strip()
    if not exe:
        return fallback_name
    if resolved_platform.startswith("win"):
        if ("\\" in exe or "/" in exe or " " in exe) and shutil.which(fallback_name) != exe:
            return "& " + cli_quote(exe, platform=resolved_platform)
        return fallback_name
    if "/" in exe and shutil.which(fallback_name) != exe:
        return shlex.quote(exe)
    return fallback_name


def _backup_file(path: Path) -> str:
    if not path.is_file():
        return ""
    backup = path.with_suffix(path.suffix + ".gen-mstudio.bak")
    shutil.copy2(path, backup)
    return str(backup)


def _upsert_toml_mcp_section(path: Path, server_name: str, mcp_url: str, mcp_token: str) -> str:
    """Safely insert or replace [mcp_servers.<name>] and its http_headers block in TOML."""
    path.parent.mkdir(parents=True, exist_ok=True)
    backup = _backup_file(path)
    original = path.read_text(encoding="utf-8") if path.is_file() else ""

    header_re = re.compile(
        rf"^\[\s*mcp_servers\.{re.escape(server_name)}(?:\.[a-zA-Z0-9_-]+)?\s*\]\s*$"
    )
    any_header_re = re.compile(r"^\s*\[.+\]\s*$")

    out_lines: list[str] = []
    skipping = False
    for line in original.splitlines():
        if header_re.match(line.strip()):
            skipping = True
            continue
        if skipping and any_header_re.match(line):
            skipping = False
        if not skipping:
            out_lines.append(line)

    while out_lines and not out_lines[-1].strip():
        out_lines.pop()

    url_escaped = mcp_url.replace("\\", "\\\\").replace('"', '\\"')
    tok_escaped = mcp_token.replace("\\", "\\\\").replace('"', '\\"')
    block = [
        "",
        f"[mcp_servers.{server_name}]",
        f'url = "{url_escaped}"',
        "",
        f"[mcp_servers.{server_name}.http_headers]",
        f'Authorization = "Bearer {tok_escaped}"',
        "",
    ]
    new_text = "\n".join(out_lines + block).lstrip("\n")
    # Validate resulting TOML before replacing
    try:
        tomllib.loads(new_text)
    except ValueError as exc:
        raise AppError(f"Không thể cập nhật file cấu hình TOML hợp lệ: {exc}", "mcp_config_invalid", 500) from exc

    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(new_text, encoding="utf-8")
    tmp.replace(path)
    return backup


def _upsert_json_mcp_entry(path: Path, server_name: str, entry: dict[str, Any]) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    backup = _backup_file(path)
    data: dict[str, Any] = {}
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = loaded
        except ValueError as exc:
            raise AppError(f"File JSON cấu hình hiện tại bị lỗi cú pháp: {path.name}", "mcp_config_invalid", 500) from exc
    servers = data.get("mcpServers")
    if not isinstance(servers, dict):
        servers = {}
        data["mcpServers"] = servers
    servers[server_name] = entry
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)
    return backup


def link_mcp_config(
    plugin_id: str,
    mcp_url: str,
    mcp_token: str,
    *,
    home: Path | None = None,
) -> dict[str, Any]:
    """Write Gen-Mstudio MCP server entry into the target CLI's local config (with .bak backup)."""
    require(bool(mcp_url and mcp_token), "Thiếu địa chỉ hoặc mã MCP")
    resolved_home = (home or Path.home()).expanduser()
    server_name = "gen-mstudio"

    if plugin_id == "codex":
        cfg_path = resolved_home / ".codex" / "config.toml"
        backup = _upsert_toml_mcp_section(cfg_path, server_name, mcp_url, mcp_token)
        return {
            "linked": True,
            "config_path": str(cfg_path),
            "backup_path": backup,
            "message": f"Đã ghi kết nối MCP vào {cfg_path.name}. Hãy mở lại Codex để áp dụng.",
        }

    if plugin_id == "claude_cli":
        cfg_path = resolved_home / ".claude.json"
        backup = _upsert_json_mcp_entry(
            cfg_path,
            server_name,
            {"type": "http", "url": mcp_url, "headers": {"Authorization": f"Bearer {mcp_token}"}},
        )
        return {
            "linked": True,
            "config_path": str(cfg_path),
            "backup_path": backup,
            "message": f"Đã ghi kết nối MCP vào {cfg_path.name}. Hãy mở lại Claude Code để áp dụng.",
        }

    if plugin_id == "antigravity_acp":
        cfg_path = resolved_home / ".gemini" / "antigravity" / "mcp_config.json"
        backup = _upsert_json_mcp_entry(
            cfg_path,
            server_name,
            {"serverUrl": mcp_url, "headers": {"Authorization": f"Bearer {mcp_token}"}},
        )
        return {
            "linked": True,
            "config_path": str(cfg_path),
            "backup_path": backup,
            "message": f"Đã ghi kết nối MCP vào {cfg_path.name}. Hãy tải lại MCP trong Antigravity.",
        }

    if plugin_id == "grok":
        cfg_path = resolved_home / ".grok" / "config.toml"
        backup = _upsert_toml_mcp_section(cfg_path, server_name, mcp_url, mcp_token)
        return {
            "linked": True,
            "config_path": str(cfg_path),
            "backup_path": backup,
            "message": f"Đã ghi kết nối MCP vào {cfg_path.name}. Hãy mở lại Grok CLI để áp dụng.",
        }

    raise AppError(f"Plugin '{plugin_id}' không hỗ trợ tự động kết nối MCP")
