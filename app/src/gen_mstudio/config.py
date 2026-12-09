"""Portable paths and shipped frontend contracts, independent of target bytecode."""
import json
import os
from pathlib import Path

VERSION = "1.2.01"
APP_NAME = "Gen-Mstudio"
PACKAGE = Path(__file__).resolve().parent
WEB_DIR = PACKAGE / "web"
RESOURCE_DIR = PACKAGE / "resources"


def load_resource(name: str):
    return json.loads((RESOURCE_DIR / name).read_text(encoding="utf-8"))


def paths(data_dir: str | Path | None = None) -> dict[str, Path]:
    root = Path(data_dir or os.environ.get("MUSE_STUDIO_DATA") or Path.home() / ".gen-mstudio").expanduser().resolve()
    values = {"data": root, "refs": root / "refs", "profiles": root / "profiles",
              "output": Path(os.environ.get("MUSE_STUDIO_OUTPUT") or root / "output").expanduser().resolve(),
              "logs": root / "logs", "audio": root / "audio", "jobs": root / "jobs",
              "plugins": root / "plugins", "models": root / "models"}
    for value in values.values():
        value.mkdir(parents=True, exist_ok=True)
    return values


def defaults(p: dict[str, Path]) -> dict:
    result = load_resource("settings.json")["default_settings"].copy()
    result.update(output_dir=str(p["output"]), auto_check_updates=False, total_threads=2,
                  concurrent_accounts=1, browser_channel="chrome", browser_visibility="visible",
                  recipe_mode="local", recipe_endpoint="", provider="muse", mcp_enabled=False,
                  mcp_token="", deepseek_key="", deepseek_model="deepseek-chat", voicetube_key="",
                  shopee_app_id="", shopee_secret="", claude_api_key="", claude_api_model="claude-sonnet-4-5",
                  claude_api_url="https://api.anthropic.com", chatgpt_api_key="", chatgpt_api_model="gpt-4.1-mini",
                  chatgpt_api_url="https://api.openai.com/v1", google_ai_key="", google_ai_model="gemini-2.5-flash",
                  google_ai_url="https://generativelanguage.googleapis.com/v1beta", grok_api_key="",
                  grok_api_model="grok-3-mini", grok_api_url="https://api.x.ai/v1",
                  acp_command="", acp_endpoint="", acp_token="", acp_enabled=False, acp_mode="acp_stdio", acp_model="",
                  codex_enabled=True, claude_cli_enabled=False,
                  codex_cli_path="", claude_cli_path="", grok_cli_path="", grok_mode="auto",
                  codex_model="", claude_cli_model="", grok_cli_model="",
                  muse_send_selector="", muse_download_selector="", api_timeout=60)
    result.update(mail_otp_enabled=False, hedge_slow_tasks=False, race_tail=False, fresh_chat_on_refusal=False)
    return result
