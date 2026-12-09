"""Read-only local prerequisites; never installs tools or contacts services."""
from importlib.metadata import version
import shutil
import sys

from .config import RESOURCE_DIR, VERSION, WEB_DIR
from .desktop import browser_candidates


def report():
    from .config import paths
    from .models import ModelStore
    from .speechcheck import default_model_folder, model_ready
    from .errors import AppError
    from .cli_discovery import resolve_cli
    browsers = browser_candidates()
    tools = {name: shutil.which(name) for name in ["ffmpeg", "ffprobe", "yt-dlp"]}
    tools["codex"] = resolve_cli("codex")["executable"] or None
    tools["claude"] = resolve_cli("claude_cli")["executable"] or None
    tools["grok"] = resolve_cli("grok")["executable"] or None
    tools["agy"] = resolve_cli("antigravity_acp")["executable"] or None
    speech_folder = default_model_folder(paths())
    try:
        speech = {'available': model_ready(speech_folder), 'path': str(speech_folder)}
    except AppError as exc:
        speech = {'available': False, 'code': exc.code, 'message': str(exc)}
    return {"app_version": VERSION, "python": sys.version.split()[0], "platform": sys.platform,
            "browsers": browsers, "tools": tools,
            "assets_ready": (WEB_DIR / "index.html").is_file() and (RESOURCE_DIR / "mcp-tools.json").is_file(),
            "packages": {name: version(name) for name in ["starlette", "uvicorn", "playwright", "httpx"]},
            "quality_models": ModelStore(paths()).status(), 'speech_model': speech,
            "external_services_tested": False}
