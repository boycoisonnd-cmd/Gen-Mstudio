"""Replacement Muse automation using owned Playwright contexts and explicit service clients.

This implements the recovered caller contracts, not unrecovered native target bodies.
No browser is launched until an account action or a generation explicitly requests it.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import contextvars
from dataclasses import dataclass, field
import io
import json
import logging
import mimetypes
import math
from pathlib import Path
import re
import shutil
import tempfile
import time
from typing import Any
from urllib.parse import quote, urljoin, urlsplit

import httpx

logger = logging.getLogger(__name__)
from PIL import Image, UnidentifiedImageError

from .config import load_resource
from .browser_auth import login as login_with_mailbox
from .errors import AppError, require
from .integrations import Integrations, audio_extension
from .media import MediaService, check_cancel, file_url, local_file
from .muse_voices import MuseVoiceService, filter_voices
from .quota import parse_muse_usage_text, quota_state, video_usage


_PROGRESS_CB: contextvars.ContextVar[Any] = contextvars.ContextVar("gen_mstudio_progress_cb", default=None)


def _emit_progress(cb, stage: str, detail: str = ""):
    if callable(cb):
        with contextlib.suppress(Exception):
            cb(stage, detail)


async def pause(seconds: float, cancel: asyncio.Event | None = None):
    check_cancel(cancel)
    if cancel is None:
        await asyncio.sleep(seconds)
    else:
        try:
            await asyncio.wait_for(cancel.wait(), seconds)
        except TimeoutError:
            pass
        check_cancel(cancel)


async def cancellable(awaitable, cancel: asyncio.Event | None):
    if cancel is None:
        return await awaitable
    task = asyncio.ensure_future(awaitable)
    stopper = asyncio.create_task(cancel.wait())
    try:
        done, _ = await asyncio.wait({task, stopper}, return_when=asyncio.FIRST_COMPLETED)
        if stopper in done:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            check_cancel(cancel)
        return await task
    except BaseException:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        elif not task.cancelled():
            with contextlib.suppress(BaseException):
                task.exception()
        raise
    finally:
        if task.done() and not task.cancelled():
            with contextlib.suppress(BaseException):
                task.exception()
        stopper.cancel()
        await asyncio.gather(stopper, return_exceptions=True)


def parse_cookie_input(value) -> list[dict]:
    """Parse cookies from Cookie-Editor/EditThisCookie/J2Team JSON, Netscape .txt, or header string."""
    raw_items: list[dict] = []
    if isinstance(value, str):
        raw = value.lstrip("\ufeff").strip()
        require(raw, "Chưa nhập nội dung cookie", "invalid_cookies")
        if raw.startswith("[") or raw.startswith("{"):
            try:
                parsed = json.loads(raw)
            except ValueError as exc:
                raise AppError("Cookie JSON không hợp lệ", "invalid_cookies") from exc
            if isinstance(parsed, list):
                raw_items = parsed
            elif isinstance(parsed, dict):
                if isinstance(parsed.get("data"), str) and len(parsed["data"]) > 100 and set(parsed.keys()) <= {"version", "data", "iv", "salt", "encrypted"}:
                    raise AppError("File JSON này là bản xuất ĐÃ MÃ HOÁ (chỉ chứa version/data) nên Chrome không đọc được. Trong tiện ích Cookie hãy chọn Export → JSON (không mã hoá) hoặc dùng nút Auto Login để đăng nhập trực tiếp.", "encrypted_cookies")
                if "name" in parsed and "value" in parsed and isinstance(parsed["name"], str):
                    raw_items = [parsed]
                else:
                    nested = next((parsed[k] for k in ("cookies", "data", "items") if isinstance(parsed.get(k), list)), None)
                    if nested is not None:
                        raw_items = nested
                    else:
                        # Key-value map: {"cookie_name": "cookie_value", ...}
                        for k, v in parsed.items():
                            if k.lower() == "url" and isinstance(v, str) and v.startswith(("http://", "https://")) and len(parsed) > 1:
                                continue
                            if isinstance(v, (str, int, float, bool)) and str(k).strip():
                                raw_items.append({"name": str(k).strip(), "value": str(v), "domain": ".muse.ai", "path": "/"})
        else:
            # Check Netscape cookies.txt (7 tab-separated columns)
            netscape = []
            for line in raw.splitlines():
                s = line.strip()
                if not s:
                    continue
                http_only = False
                if s.startswith("#HttpOnly_"):
                    http_only = True
                    s = s[len("#HttpOnly_"):]
                elif s.startswith("#"):
                    continue
                parts = s.split("\t")
                if len(parts) >= 7:
                    dom, _flag, path, sec, exp, name, val = parts[:7]
                    item = {"name": name.strip(), "value": val, "domain": dom.strip() or ".muse.ai",
                            "path": path.strip() or "/", "secure": sec.strip().upper() == "TRUE", "httpOnly": http_only}
                    try:
                        exp_num = float(exp)
                        if exp_num > 0:
                            item["expires"] = exp_num
                    except ValueError:
                        pass
                    netscape.append(item)
            if netscape:
                raw_items = netscape
            else:
                # Standard cookie header string: "name=value; name2=value2"
                for part in re.split(r"[;\r\n]+", raw):
                    part = part.strip()
                    if "=" in part:
                        k, v = part.split("=", 1)
                        if k.strip():
                            raw_items.append({"name": k.strip(), "value": v.strip(), "domain": ".muse.ai", "path": "/"})
    elif isinstance(value, list):
        raw_items = value
    elif isinstance(value, dict):
        return parse_cookie_input(json.dumps(value))

    require(isinstance(raw_items, list) and raw_items and all(isinstance(x, dict) and "name" in x and "value" in x for x in raw_items),
            "Không đọc được cookie hợp lệ — hãy chọn file JSON xuất từ Cookie-Editor hoặc dán chuỗi name=value; name2=value2",
            "invalid_cookies")

    same_site_map = {"strict": "Strict", "lax": "Lax", "none": "None", "no_restriction": "None"}
    normalized: list[dict] = []
    for item in raw_items:
        name = str(item["name"]).strip()
        if not name or re.search(r"[\x00-\x1f\x7f\s;=,]", name):
            continue
        val = str(item["value"]).replace("\r", "").replace("\n", "")
        c: dict[str, Any] = {"name": name, "value": val}
        raw_domain = str(item.get("domain") or "").strip()
        if raw_domain.startswith(("http://", "https://")):
            raw_domain = urlsplit(raw_domain).hostname or ""
        raw_domain = raw_domain.split("/")[0].strip()
        path = str(item.get("path") or "/").strip() or "/"
        if not path.startswith("/"):
            path = "/" + path
        if name.startswith("__Host-"):
            # Chromium CDP requires __Host- cookies to have secure=True, path="/", and NO domain (use url).
            host = raw_domain.lstrip(".") or "muse.ai"
            c["url"] = f"https://{host}/"
            c["secure"] = True
        elif raw_domain:
            c["domain"] = raw_domain
            c["path"] = path
        elif item.get("url"):
            c["url"] = str(item["url"]).strip()
        else:
            c["domain"] = ".muse.ai"
            c["path"] = path
        exp = item.get("expires", item.get("expirationDate"))
        if isinstance(exp, (int, float)) and math.isfinite(exp) and exp > 0:
            c["expires"] = float(exp)
        if "httpOnly" in item:
            c["httpOnly"] = bool(item["httpOnly"])
        if "secure" in item:
            c["secure"] = bool(item["secure"])
        if name.startswith("__Secure-") or name.startswith("__Host-"):
            c["secure"] = True
        ss = same_site_map.get(str(item.get("sameSite") or "").strip().lower())
        if ss:
            c["sameSite"] = ss
            if ss == "None":
                c["secure"] = True
        normalized.append(c)
    require(normalized, "Danh sách cookie trống", "invalid_cookies")
    return normalized


async def add_cookies_safe(context, cookies: list[dict]) -> int:
    """Apply cookies to a Playwright context, sanitizing CDP rules and skipping malformed entries."""
    if not cookies:
        return 0
    clean = parse_cookie_input(cookies)
    try:
        await context.add_cookies(clean)
        return len(clean)
    except Exception:
        added = 0
        for item in clean:
            try:
                await context.add_cookies([item])
                added += 1
            except Exception:
                continue
        return added


BLOCKED_TRACKER_DOMAINS = (
    "tiktok.com", "tiktokcdn.com", "byteoversea.com",
    "linkedin.com", "licdn.com",
    "snapchat.com", "sc-static.net",
    "doubleclick.net", "googlesyndication.com", "googleadservices.com",
    "google-analytics.com", "googletagmanager.com",
    "fonts.googleapis.com", "fonts.gstatic.com",
    "twitter.com", "t.co", "ads-twitter.com",
    "reddit.com", "redditstatic.com",
    "tapad.com", "bat.bing.com", "fbthirdpartypixel.com",
    "clarity.ms", "hotjar.com", "segment.io", "mixpanel.com",
)
_BLOCKED_HOST_PATTERN = "|".join(re.escape(d) for d in BLOCKED_TRACKER_DOMAINS)
BLOCKED_RESOURCE_RE = re.compile(
    rf"^(?:https?://(?:[^/?#]+\.)?(?:{_BLOCKED_HOST_PATTERN})(?:[:/?#]|$)|https?://[^?#]+\.(?:woff2?|ttf|otf|eot)(?:\?|$))",
    re.I,
)


def should_block_browser_request(url: str, resource_type: str = "") -> bool:
    if resource_type == "font":
        return True
    return bool(BLOCKED_RESOURCE_RE.search(url or ""))


async def install_resource_blocker(context) -> None:
    route_fn = getattr(context, "route", None)
    if not callable(route_fn):
        return

    async def _abort_blocked(route):
        try:
            await route.abort("blockedbyclient")
        except Exception:
            pass

    await route_fn(BLOCKED_RESOURCE_RE, _abort_blocked)


def proxy_config(proxy: dict | None) -> dict | None:
    if not proxy:
        return None
    scheme = str(proxy.get("scheme") or "http")
    host, port = str(proxy.get("host") or ""), proxy.get("port")
    if not host or not port:
        raw = str(proxy.get("raw") or "")
        parsed = urlsplit(raw if "://" in raw else "http://" + raw)
        host, port, scheme = parsed.hostname or "", parsed.port, parsed.scheme
        username, password = parsed.username, parsed.password
    else:
        username, password = proxy.get("username"), proxy.get("password")
    require(host and port, "Proxy thiếu host hoặc port")
    browser_scheme = "socks5" if scheme.lower() == "socks5h" else scheme.lower()
    host_part = f"[{host}]" if ":" in host and not host.startswith("[") else host
    result = {"server": f"{browser_scheme}://{host_part}:{int(port)}"}
    if username or password:
        result["username"] = str(username or "")
        result["password"] = str(password or "")
    return result


def proxy_httpx_url(proxy: dict | None) -> str | None:
    cfg = proxy_config(proxy)
    if not cfg:
        return None
    parsed = urlsplit(cfg["server"])
    scheme = str(proxy.get("scheme") or parsed.scheme).lower() if proxy else parsed.scheme
    host = parsed.hostname or ""
    host_part = f"[{host}]" if ":" in host else host
    auth = ""
    if cfg.get("username") or cfg.get("password"):
        auth = quote(str(cfg.get("username") or ""), safe="") + ":" + quote(str(cfg.get("password") or ""), safe="") + "@"
    return f"{scheme}://{auth}{host_part}:{parsed.port}"


TAB_POOL_MAX_IDLE = 2
TAB_POOL_MAX_USES = 10
TAB_POOL_MAX_AGE_SECONDS = 900.0
TAB_POOL_IDLE_TTL_SECONDS = 180.0


@dataclass
class BrowserOwner:
    account_id: int
    context: Any
    profile: Path
    proxy: dict | None = None
    proxy_url: str | None = None
    held: bool = False
    visible: bool = True
    pages: set = field(default_factory=set)
    idle_pages: list = field(default_factory=list)
    page_meta: dict = field(default_factory=dict)
    claimed_urls: set = field(default_factory=set)
    active: int = 0
    last_used: float = field(default_factory=time.monotonic)
    last_interaction: float = field(default_factory=time.monotonic)


class MusePage:
    def __init__(self, page, context, settings: dict, paths: dict[str, Path]):
        self.page, self.context, self.settings, self.paths = page, context, settings, paths
        self.selectors = load_resource("settings.json")["default_selectors"].copy()
        custom = settings.get("selectors") or {}
        if isinstance(custom, str):
            try:
                custom = json.loads(custom)
            except ValueError as exc:
                raise AppError("Selectors cần là JSON object hợp lệ", "invalid_selectors") from exc
        require(isinstance(custom, dict), "Selectors cần là JSON object")
        self.selectors.update({k: str(v) for k, v in custom.items() if isinstance(v, str) and v.strip()})
        self.downloads: dict[str, Any] = {}
        self._attempted_cards: set[int] = set()
        self._opened_media_card = False
        self._download_attempted = False
        self._approved_buttons = []
        self.page.on("download", self._on_download)

    def _on_download(self, download):
        self.downloads[f"download:{len(self.downloads)}"] = download

    def detach(self):
        with contextlib.suppress(Exception):
            self.page.remove_listener("download", self._on_download)

    def locator(self, name: str):
        return self.page.locator(self.selectors[name])

    async def goto_home(self):
        url = str(self.settings.get("app_url") or "https://muse.ai/")
        require(urlsplit(url).scheme in {"http", "https"}, "Muse app URL không hợp lệ")
        await self.page.goto(url, wait_until="domcontentloaded", timeout=60000)

    async def check_auth(self) -> dict:
        if await self.locator("editor").count() and await self.locator("editor").first.is_visible():
            return {"state": "valid", "valid": True, "url": self.page.url}
        login = self.page.locator('input[type="password"], input[type="email"]')
        if await login.count() and await login.first.is_visible():
            return {"state": "login_required", "valid": False, "url": self.page.url,
                    "message": "Đăng nhập Muse trong cửa sổ tài khoản rồi bấm kiểm tra lại"}
        login_btn = self.page.get_by_role("button", name=re.compile(r"^(log in|sign in|log into muse|đăng nhập)$", re.I))
        if await login_btn.count() and await login_btn.first.is_visible():
            return {"state": "login_required", "valid": False, "url": self.page.url,
                    "message": "Tài khoản chưa đăng nhập Muse — bấm Log in trong cửa sổ Chrome của tool"}
        return {"state": "unknown", "valid": False, "url": self.page.url,
                "message": "Chưa thấy ô nhập Muse; có thể cần đăng nhập hoặc cập nhật selectors"}

    async def ensure_auth(self):
        state = await self.check_auth()
        if state["state"] == "login_required":
            raise AppError(state["message"], "login_required", 409)
        await self.wait_composer(timeout=60000)
        return await self.check_auth()

    async def wait_composer(self, timeout: int = 60000):
        from playwright.async_api import TimeoutError as PlaywrightTimeout
        try:
            await self.locator("editor").first.wait_for(state="visible", timeout=timeout)
            require(await self.locator("editor").first.is_enabled(), "Ô nhập Muse chưa sẵn sàng", "composer_unavailable", 409)
        except PlaywrightTimeout as exc:
            raise AppError("Không thấy ô nhập Muse. Mở tài khoản, đăng nhập và kiểm tra selectors trong Cài đặt", "composer_unavailable", 409) from exc

    async def _dismiss_popups(self):
        """Dismiss Muse promotional/onboarding modals (e.g. 'Connect to shop smarter') that block the composer."""
        with contextlib.suppress(Exception):
            dialogs = self.page.locator('[role="dialog"], dialog')
            for idx in range(await dialogs.count()):
                dlg = dialogs.nth(idx)
                if not await dlg.is_visible():
                    continue
                close_btn = dlg.locator('button[aria-label="Close"], button[aria-label="Dismiss"], button[aria-label="Đóng"]').first
                if not await close_btn.count():
                    close_btn = dlg.get_by_role("button", name=re.compile(r"^(close|dismiss|not now|skip|đóng|bỏ qua)$", re.I)).first
                if await close_btn.count() and await close_btn.is_visible():
                    await close_btn.click(timeout=2000)
                    await asyncio.sleep(0.25)

    async def new_side_chat(self):
        await self._dismiss_popups()
        # Require "new" / "start" / "mới" — never match bare "side chat" which matches
        # the switcher button's own accessible name "Chats\nOpen chat and side chats"!
        new_btn_re = re.compile(r"^(?:new\s+(?:side\s+)?chat|start\s+a\s+side\s+chat|cuộc trò chuyện mới|chat mới)$", re.I)
        compose_btn = self.page.locator('[data-testid="hatch-chat-compose"]').first
        direct_btn = self.page.get_by_role("button", name=new_btn_re).first
        chats_btn = self.page.locator('[data-testid="hatch-chat-switcher-trigger"], button[data-pel-click="chat_threads_open_click"]').first
        is_muse = "muse.ai" in (self.page.url or "").lower()
        has_shell = await self.page.locator('[data-testid="hatch-side-chats-panel-shell"]').count() > 0
        hydrate_timeout = 20.0 if (is_muse or has_shell) else 0.5
        hydrate_deadline = time.monotonic() + hydrate_timeout
        while time.monotonic() < hydrate_deadline:
            await self._dismiss_popups()
            for btn in (compose_btn, direct_btn):
                if await btn.count() and await btn.is_visible() and await btn.is_enabled():
                    before_url = self.page.url
                    await btn.click(timeout=10000)
                    for _ in range(25):
                        if self.page.url != before_url or (await self.assistant_count() == 0 and await self.user_count() == 0):
                            break
                        await asyncio.sleep(0.2)
                    await self._dismiss_popups()
                    await self._wait_hydration_settle()
                    await self.wait_composer()
                    return
            if await chats_btn.count() and await chats_btn.is_visible() and await chats_btn.is_enabled():
                break
            await asyncio.sleep(0.25)
        if not await chats_btn.count() or not await chats_btn.is_visible():
            chats_btn = self.page.get_by_role("button", name=re.compile(r"^(chats|trò chuyện)\b", re.I)).first
        if await chats_btn.count() and await chats_btn.is_visible() and await chats_btn.is_enabled():
            clicked_new = False
            before_url = self.page.url
            with contextlib.suppress(Exception):
                await chats_btn.click(timeout=4000)
                deadline = time.monotonic() + 3.0
                while time.monotonic() < deadline:
                    cand = self.page.locator('[data-testid="hatch-chat-compose"]').first
                    if not await cand.count() or not await cand.is_visible():
                        cand = self.page.get_by_role("button", name=new_btn_re).first
                    if not await cand.count() or not await cand.is_visible():
                        cand = self.page.locator(
                            '[data-testid*="new-side-chat" i], [data-testid*="new-chat" i], '
                            'button[data-pel-click*="new_side_chat" i], button[data-pel-click*="new_chat" i]'
                        ).first
                    if await cand.count() and await cand.is_visible() and await cand.is_enabled():
                        await cand.click(timeout=10000)
                        clicked_new = True
                        break
                    await asyncio.sleep(0.2)
                if not clicked_new:
                    await self.page.keyboard.press("Escape")
            if clicked_new:
                for _ in range(25):
                    if self.page.url != before_url or await self.assistant_count() == 0:
                        break
                    await asyncio.sleep(0.2)
                await self._dismiss_popups()
                await self._wait_hydration_settle()
                await self.wait_composer()

    async def assistant_count(self) -> int:
        return await self.locator("assistant").count()

    async def user_count(self) -> int:
        return await self.locator("user").count()

    async def message_count(self) -> int:
        return await self.locator("message").count()

    async def _composer_text(self) -> str:
        editor = self.locator("editor").first
        if not await editor.count():
            return ""
        try:
            return (await editor.evaluate("el => (typeof el.value === 'string' ? el.value : (el.innerText || el.textContent || ''))")).strip()
        except Exception:
            return ""

    async def _wait_hydration_settle(self, *, max_wait: float = 15.0, stable_for: float = 0.8, cancel=None):
        prehydration = self.page.locator('[data-hatch-composer-prehydration-input]')
        is_prehydrated = await prehydration.count() > 0
        counts = (await self.assistant_count(), await self.user_count(), await self.message_count())
        if not is_prehydrated:
            await pause(0.15, cancel)
            next_counts = (await self.assistant_count(), await self.user_count(), await self.message_count())
            if next_counts == counts:
                return
            counts = next_counts
        deadline = time.monotonic() + max_wait
        stable_since = time.monotonic()
        while time.monotonic() < deadline:
            check_cancel(cancel)
            await pause(0.2, cancel)
            still_pre = await prehydration.count() > 0
            next_counts = (await self.assistant_count(), await self.user_count(), await self.message_count())
            if next_counts != counts:
                counts = next_counts
                stable_since = time.monotonic()
                continue
            if still_pre:
                stable_since = time.monotonic()
                continue
            if time.monotonic() - stable_since >= (0.4 if is_prehydrated else stable_for):
                return

    async def attach(self, files: list[str], names: list[str] | None = None, cancel=None):
        if not files:
            return
        check_cancel(cancel)
        source = [local_file(p) for p in files]
        require(len(source) <= 100, "Một yêu cầu nhận tối đa 100 tài nguyên tham chiếu")
        upload = self.locator("fileInput")
        require(await upload.count(), "Muse không có file input theo selector đã cấu hình", "upload_control_missing", 409)
        if names:
            require(len(names) == len(files), "Tên file upload không khớp")
            require(sum(p.stat().st_size for p in source) <= 256 * 1024 * 1024,
                    "Đổi tên file khi upload vượt bộ nhớ 256 MiB; chia batch hoặc giữ tên file gốc", "upload_capacity")
            payloads = [{"name": Path(name).name, "mimeType": mimetypes.guess_type(name)[0] or "application/octet-stream", "buffer": p.read_bytes()} for name, p in zip(names, source)]
            await upload.first.set_input_files(payloads, timeout=60000)
        else:
            await upload.first.set_input_files([str(p) for p in source], timeout=60000)
        busy = str(self.settings.get("muse_upload_busy_selector") or "")
        if busy:
            await self.page.locator(busy).wait_for(state="hidden", timeout=120000)
        else:
            # The original caller waits two seconds after attach. This is a fallback,
            # not a claim that every current Muse upload has completed after two seconds.
            await pause(2, cancel)
        check_cancel(cancel)

    async def _find_send_button(self):
        custom = str(self.settings.get("muse_send_selector") or "")
        if custom:
            btn = self.page.locator(custom).first
            if await btn.count() and await btn.is_visible():
                return btn
            return None
        root = self.locator("composerRoot")
        scope = root.first if await root.count() else self.page
        explicit = scope.locator('[data-hatch-composer-action="send"] button, button[data-pel-click="chat_send_message"], button[aria-label="Send"]')
        if await explicit.count() and await explicit.first.is_visible():
            return explicit.first
        buttons = scope.get_by_role("button", name=re.compile(r"^(send|submit|gửi|gửi tin nhắn|generate|tạo)$", re.I))
        if await buttons.count() and await buttons.first.is_visible():
            return buttons.first
        return None

    async def _trigger_send(self, editor, *, wait_enable: float = 5.0):
        deadline = time.monotonic() + wait_enable
        is_muse = "muse.ai" in (self.page.url or "").lower()
        appear_grace = min(wait_enable, 10.0) if is_muse else min(wait_enable, 1.0)
        appear_deadline = time.monotonic() + appear_grace
        seen_button = False
        while time.monotonic() < deadline:
            btn = await self._find_send_button()
            if btn is not None:
                seen_button = True
                if await btn.is_enabled():
                    await btn.click(timeout=15000)
                    return True
            elif not seen_button and time.monotonic() > appear_deadline:
                break
            await asyncio.sleep(0.1)
        await editor.press("Enter")
        return False

    async def _wait_send_confirmed(self, before_user: int, before_assistant: int, *, was_generating: bool = False, sent_text: str = "", timeout: float) -> bool:
        deadline = time.monotonic() + timeout
        needle = " ".join(sent_text.split())[:60].lower()
        strict = "muse.ai" in (self.page.url or "").lower() or await self.page.locator('[data-testid="hatch-side-chats-panel-shell"], [data-pel-click="chat_send_message"]').count() > 0
        while time.monotonic() < deadline:
            if not await self._composer_text():
                return True
            if not was_generating and await self._is_generating():
                return True
            if await self.user_count() > before_user:
                if not needle:
                    return True
                with contextlib.suppress(Exception):
                    last_user = " ".join((await self.locator("user").last.inner_text()).split()).lower()
                    if needle in last_user:
                        return True
            if not strict and not was_generating and await self.assistant_count() > before_assistant:
                return True
            await asyncio.sleep(0.1)
        return False

    async def send(self, text: str):
        require(isinstance(text, str) and bool(text.strip()), "Prompt không được để trống")
        await self._dismiss_popups()
        await self._wait_hydration_settle()
        before_user = await self.user_count()
        before_assistant = await self.assistant_count()
        was_generating = await self._is_generating()
        editor = self.locator("editor").first
        await editor.click(timeout=5000)
        await editor.fill(text)
        await self._trigger_send(editor, wait_enable=20.0)
        if await self._wait_send_confirmed(before_user, before_assistant, was_generating=was_generating, sent_text=text, timeout=5.0):
            return
        # Retry once if the prompt is still stuck in the composer.
        editor = self.locator("editor").first
        if await self._composer_text():
            clicked = await self._trigger_send(editor, wait_enable=1.5)
            if not clicked:
                with contextlib.suppress(Exception):
                    await editor.press("Control+Enter")
            if await self._wait_send_confirmed(before_user, before_assistant, was_generating=was_generating, sent_text=text, timeout=5.0):
                return
        else:
            return
        debug = await self.save_debug("muse-send-failed")
        raise AppError("Không gửi được prompt tới Muse (nội dung vẫn nằm trong ô nhập)", "muse_send_failed", 502, {"debug": debug})

    async def _is_generating(self) -> bool:
        button = self.locator("stopButton")
        return bool(await button.count() and await button.first.is_visible())

    async def approve_pending(self) -> bool:
        # The shipped selector identifies Muse's composer approval stack. Do not
        # click similarly named buttons elsewhere in a thread or on the page.
        stacks = self.locator("approvalStack")
        for index in range(await stacks.count()):
            buttons = stacks.nth(index).get_by_role("button", name=re.compile(r"^(approve|allow|cho phép|phê duyệt|duyệt)$", re.I))
            for n in range(await buttons.count()):
                button = buttons.nth(n)
                if not await button.is_visible() or not await button.is_enabled():
                    continue
                if not self.settings.get("auto_approve", True):
                    raise AppError("Muse đang yêu cầu duyệt. Bật tự bấm Approve/Cho phép hoặc duyệt thủ công trước khi chạy lại", "muse_approval_required", 409)
                if any([await button.evaluate("(el, previous) => el === previous", prior) for prior in self._approved_buttons]):
                    continue
                handle = await button.element_handle()
                await button.click(timeout=5000)
                self._approved_buttons.append(handle)
                return True
        return False

    @staticmethod
    def _reply_problem(text: str):
        checks = [
            (r"(?:daily|usage|quota|rate) limit|hết (?:lượt|hạn mức)|giới hạn.*(?:ngày|tạo)", "quota_exhausted", "Muse thông báo giới hạn sử dụng"),
            (r"sign in to continue|log in to continue|vui lòng đăng nhập", "login_required", "Muse yêu cầu đăng nhập lại"),
        ]
        for pattern, code, message in checks:
            if re.search(pattern, text, re.I):
                raise AppError(message + ": " + text[:400], code, 409)

    async def wait_text_reply(self, before: int, *, before_user: int | None = None, timeout: float = 300, cancel=None) -> str:
        deadline = time.monotonic() + timeout
        last_text, stable_since = "", time.monotonic()
        while time.monotonic() < deadline:
            check_cancel(cancel)
            await self.approve_pending()
            target_idx = None
            if before_user is not None:
                state = await self._post_user_assistant_indices(before, before_user)
                indices = state["indices"]
                if not indices and not state["anchored"] and state["user_count"] > 0 and state["assistant_count"] > 0:
                    state = await self._post_user_assistant_indices(0, 0)
                    indices = state["indices"]
                if indices:
                    target_idx = indices[-1]
            else:
                count = await self.assistant_count()
                if count > before:
                    target_idx = count - 1
            if target_idx is not None:
                node = self.locator("assistant").nth(target_idx)
                text = (await node.inner_text()).strip()
                self._reply_problem(text)
                if text != last_text:
                    last_text, stable_since = text, time.monotonic()
                streaming = await node.locator('[data-hatch-markdown-streaming="true"]').count() > 0
                if text and not streaming and not await self._is_generating() and time.monotonic() - stable_since >= 1.5:
                    return text
            await pause(.3, cancel)
        raise AppError("Muse chưa có câu trả lời hoàn chỉnh trong thời gian chờ", "muse_reply_timeout", 504)

    async def snapshot_media(self, *, cancel=None) -> dict:
        await self._wait_hydration_settle(cancel=cancel)
        return {
            "assistant_count": await self.assistant_count(),
            "user_count": await self.user_count(),
            "message_count": await self.message_count(),
            "urls": set(await self._media_urls(0, "all")),
            "downloads": set(self.downloads),
        }

    async def _post_user_assistant_indices(self, before_assistant: int, before_user: int) -> dict:
        return await self.page.evaluate(
            """({ asstSel, userSel, beforeAsst, beforeUser }) => {
                const allAsst = [...document.querySelectorAll(asstSel)];
                const allUser = [...document.querySelectorAll(userSel)];
                if (allUser.length > beforeUser && allUser.length > 0) {
                    const lastUser = allUser[allUser.length - 1];
                    const indices = [];
                    allAsst.forEach((el, idx) => {
                        if (lastUser.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
                            indices.push(idx);
                        }
                    });
                    return { anchored: true, indices, assistant_count: allAsst.length, user_count: allUser.length };
                }
                const indices = [];
                for (let i = beforeAsst; i < allAsst.length; i++) indices.push(i);
                return { anchored: false, indices, assistant_count: allAsst.length, user_count: allUser.length };
            }""",
            {
                "asstSel": self.selectors["assistant"],
                "userSel": self.selectors["user"],
                "beforeAsst": int(before_assistant),
                "beforeUser": int(before_user),
            },
        )

    async def _open_media_card(self, before: int, *, indices: list[int] | None = None):
        containers = self.locator("assistant")
        scan = indices if indices is not None else list(range(before, await containers.count()))
        for index in scan:
            if index in self._attempted_cards:
                continue
            root = containers.nth(index)
            custom = self.selectors.get("videoCard") or str(self.settings.get("muse_video_card_selector") or "")
            if custom:
                button = root.locator(custom)
            else:
                button = root.locator(
                    'button[data-pel-click*="media" i], '
                    'button[aria-label*="video" i], '
                    '[role="button"][aria-label*="video" i], '
                    'button:has-text("Video duration"), '
                    '[role="button"]:has-text("Video duration")'
                )
                if not await button.count():
                    button = root.get_by_role("button", name=re.compile(r"play|phát|xem video|video duration", re.I))
                if not await button.count():
                    button = root.locator(':text("Video duration")')
            if await button.count() and await button.first.is_visible():
                self._attempted_cards.add(index)
                await button.first.click(timeout=10000)
                self._opened_media_card = True

    async def _try_download(self, before: int, *, indices: list[int] | None = None) -> bool:
        from playwright.async_api import TimeoutError as PlaywrightTimeout
        custom = str(self.settings.get("muse_download_selector") or self.selectors.get("downloadButton") or "")
        if custom:
            button = self.page.locator(custom)
        else:
            overlay_dl = self.page.locator('button[data-pel-click*="download" i], dialog a[download], [role="dialog"] a[download]').first
            if await overlay_dl.count() and await overlay_dl.is_visible():
                button = overlay_dl
            else:
                if indices is not None:
                    if not indices:
                        return False
                    target_idx = indices[-1]
                else:
                    count = await self.assistant_count()
                    if count <= before:
                        return False
                    target_idx = count - 1
                button = self.locator("assistant").nth(target_idx).get_by_role("button", name=re.compile(r"^(download|download video|tải xuống|tải video|save video)$", re.I))
        if not await button.count() or not await button.first.is_visible():
            return False
        self._download_attempted = True
        try:
            async with self.page.expect_download(timeout=10000):
                await button.first.click(timeout=5000)
            return True
        except PlaywrightTimeout:
            return False

    async def _media_urls(self, before: int, kind: str, *, exclude_urls: set[str] | None = None, indices: list[int] | None = None) -> list[str]:
        # Scan only assistant message containers; uploaded user refs and page avatars
        # outside a response are not result candidates.
        containers = self.locator("assistant")
        scan = indices if indices is not None else list(range(before, await containers.count()))
        result = []
        for index in scan:
            items = await containers.nth(index).evaluate("""el => [...el.querySelectorAll('img,video,video source,a[href],audio,audio source')].map(n => ({
                tag:n.tagName.toLowerCase(), parent:n.parentElement?.tagName.toLowerCase(), url:n.currentSrc||n.src||n.href||'',
                width:n.naturalWidth||n.videoWidth||0, height:n.naturalHeight||n.videoHeight||0,
                download:n.hasAttribute('download')}))""")
            for item in items:
                url = item.get("url") or ""
                if not url or (exclude_urls and url in exclude_urls):
                    continue
                tag, path = item["tag"], urlsplit(url).path.lower()
                image = tag == "img" and item.get("width", 0) >= 128 and item.get("height", 0) >= 128
                video = tag == "video" or tag == "source" and item.get("parent") == "video" or path.endswith((".mp4", ".webm", ".mov"))
                audio = tag == "audio" or tag == "source" and item.get("parent") == "audio" or path.endswith((".mp3", ".wav", ".m4a", ".ogg"))
                link_image = tag == "a" and path.endswith((".png", ".jpg", ".jpeg", ".webp", ".avif"))
                if kind == "image" and (image or link_image) or kind == "video" and video or kind == "audio" and audio or kind == "all" and (image or video or audio or link_image):
                    if url not in result:
                        result.append(url)
        if kind == "video" and self._opened_media_card:
            # Scan both <dialog> modals and Muse's fullscreen overlay (which uses button[data-pel-click="media_close"]).
            for url in await self.page.locator('dialog video, [role="dialog"] video, video').evaluate_all(
                "nodes => nodes.flatMap(n => [n.currentSrc, n.src, ...[...n.querySelectorAll('source')].map(s => s.src)]).filter(Boolean)"
            ):
                if url and (not exclude_urls or url not in exclude_urls) and url not in result:
                    result.append(url)
        return result

    async def _upgrade_image_urls(self, urls: list[str], *, indices: list[int], baseline_downloads: set[str], count: int, cancel=None) -> list[str]:
        """Open Muse's image lightbox to capture full-resolution (e.g. 2048x1152) images instead of 498px chat thumbnails."""
        from playwright.async_api import TimeoutError as PlaywrightTimeout
        if not indices or not urls:
            return urls[:count]
        containers = self.locator("assistant")
        upgraded: list[str] = []
        seen_downloads = set(baseline_downloads)
        for index in indices:
            if len(upgraded) >= count:
                break
            root = containers.nth(index)
            buttons = root.locator('button[data-pel-click="chat_media_click"], button[aria-label^="Open generated image" i]')
            btn_count = await buttons.count()
            for bi in range(btn_count):
                if len(upgraded) >= count:
                    break
                check_cancel(cancel)
                btn = buttons.nth(bi)
                try:
                    if not await btn.is_visible():
                        continue
                    thumb_area = await btn.evaluate("""el => {
                        const img = el.querySelector('img');
                        return img ? (img.naturalWidth || 0) * (img.naturalHeight || 0) : 0;
                    }""")
                    before_srcs = set(await self.page.evaluate(
                        "() => [...document.querySelectorAll('img')].map(i => i.currentSrc || i.src || '').filter(Boolean)"
                    ))
                    await btn.click(timeout=5000)
                    got = None
                    # Muse opens a fullscreen overlay (button[data-pel-click="media_close"]) and asynchronously
                    # loads the full-res 2K blob image (e.g. 2048x1152) instead of using a <dialog> element.
                    wait_deadline = time.monotonic() + 10.0
                    while time.monotonic() < wait_deadline:
                        check_cancel(cancel)
                        best = await self.page.evaluate("""({ before, minArea }) => {
                            const seen = new Set(before);
                            let pick = null;
                            for (const img of document.querySelectorAll('img')) {
                                const url = img.currentSrc || img.src || '';
                                const area = (img.naturalWidth || 0) * (img.naturalHeight || 0);
                                if (!url || area <= minArea) continue;
                                if (seen.has(url)) continue;
                                if (!pick || area > pick.area) pick = { url, area };
                            }
                            return pick;
                        }""", {"before": list(before_srcs), "minArea": thumb_area})
                        if best and best.get("url"):
                            got = best["url"]
                            break
                        close_vis = await self.page.locator('button[data-pel-click="media_close"], dialog, [role="dialog"]').count()
                        if not close_vis and time.monotonic() > wait_deadline - 7.5:
                            break
                        await pause(0.3, cancel)
                    if not got:
                        dl_btn = self.page.locator('dialog a[download], [role="dialog"] a[download], button[data-pel-click*="download" i]').first
                        if await dl_btn.count() and await dl_btn.is_visible():
                            try:
                                async with self.page.expect_download(timeout=8000):
                                    await dl_btn.click(timeout=4000)
                                new_dls = [tok for tok in self.downloads if tok not in seen_downloads]
                                if new_dls:
                                    got = new_dls[-1]
                                    seen_downloads.add(got)
                            except PlaywrightTimeout:
                                pass
                    if got and got not in upgraded:
                        upgraded.append(got)
                except Exception:
                    continue
                finally:
                    with contextlib.suppress(Exception):
                        close_btn = self.page.locator('button[data-pel-click="media_close"]').first
                        if await close_btn.count() and await close_btn.is_visible():
                            await close_btn.click(timeout=2000)
                        else:
                            await self.page.keyboard.press("Escape")
                        await pause(0.25, cancel)
        if not upgraded:
            return urls[:count]
        for u in urls:
            if len(upgraded) >= count:
                break
            if u not in upgraded:
                upgraded.append(u)
        return upgraded[:count]

    async def wait_media(self, baseline: dict, *, kind: str, timeout: float, count: int = 1, cancel=None, on_progress=None, claimed_urls: set[str] | None = None) -> list[str]:
        started = time.monotonic()
        deadline = started + timeout
        before = int(baseline.get("assistant_count") or 0)
        before_user = int(baseline.get("user_count") or 0)
        baseline_urls = set(baseline.get("urls") or ())
        stable, prior = started, []
        tried_download = False
        nudge_limit = self.settings.get("nudge_count", 2)
        require(isinstance(nudge_limit, int) and not isinstance(nudge_limit, bool) and 0 <= nudge_limit <= 5,
                "Số lần nhắc Muse phải từ 0 đến 5", "invalid_nudge_count")
        nudges, last_nudged_count = 0, before
        reply_text, reply_stable = "", started
        seen_activity = False
        notified_generating = False
        last_heartbeat = started
        kind_vi = "ảnh" if kind == "image" else "video" if kind == "video" else "âm thanh"
        while time.monotonic() < deadline:
            check_cancel(cancel)
            await self.approve_pending()
            downloads = [token for token in self.downloads if token not in baseline.get("downloads", set())]
            if downloads:
                _emit_progress(on_progress, "media_ready", f"Đã nhận {len(downloads[:count])} file tải từ Muse")
                return downloads[:count]
            generating = await self._is_generating()
            if generating:
                seen_activity = True
                if not notified_generating:
                    notified_generating = True
                    _emit_progress(on_progress, "generating", f"Muse đang tạo {kind_vi}…")
            scope = await self._post_user_assistant_indices(before, before_user)
            anchored = bool(scope.get("anchored"))
            indices = list(scope.get("indices") or ())
            message_count = int(scope.get("assistant_count") or 0)
            if anchored and indices:
                seen_activity = True
            elif not anchored and message_count > before:
                seen_activity = True
            exclude = baseline_urls | claimed_urls if claimed_urls is not None else baseline_urls
            urls = await self._media_urls(before, kind, exclude_urls=exclude, indices=indices)
            if urls != prior:
                stable, prior = time.monotonic(), urls
            if seen_activity and urls and not generating and (len(urls) >= count or time.monotonic() - stable > 5):
                picked = urls[:count]
                if kind == "image":
                    picked = await self._upgrade_image_urls(
                        picked,
                        indices=indices,
                        baseline_downloads=set(baseline.get("downloads") or ()),
                        count=count,
                        cancel=cancel,
                    )
                if claimed_urls is not None:
                    claimed_urls.update(picked)
                    claimed_urls.update(urls[:count])
                _emit_progress(on_progress, "media_ready", f"Đã nhận {len(picked)} {kind_vi} mới từ Muse")
                return picked
            if indices:
                text = await self.locator("assistant").nth(indices[-1]).inner_text()
                self._reply_problem(text)
                if text != reply_text:
                    reply_text, reply_stable = text, time.monotonic()
                complete = not generating and time.monotonic() - reply_stable >= 1.5
                if not urls and complete and message_count > last_nudged_count:
                    if re.search(r"(?:i (?:still )?(?:cannot|can't|couldn't|am unable to)|i'm (?:still )?unable to|unable to (?:create|generate)|(?:isn't|is not) available (?:for|in)|against (?:our |the )?(?:policy|policies)|không thể (?:tạo|thực hiện)|vi phạm.*chính sách)", text, re.I):
                        raise AppError("Muse từ chối yêu cầu: " + text[:500], "muse_refused", 409)
                    if re.search(r"would you like|which .{0,80}(?:prefer|choose|want)|could you (?:clarify|specify)|please (?:choose|select|clarify)|bạn (?:có )?muốn|vui lòng (?:chọn|làm rõ)|bạn thích", text, re.I):
                        if nudges >= nudge_limit:
                            raise AppError("Muse vẫn hỏi thêm sau số lần nhắc đã cấu hình: " + text[:500], "muse_clarification_required", 409,
                                           {"nudges": nudges, "nudge_count": nudge_limit})
                        await self.send(f"Please create the requested {kind} directly from the prompt and attached references. Choose reasonable defaults for optional details. If you cannot, explain why.")
                        nudges += 1
                        last_nudged_count = message_count
                        _emit_progress(on_progress, "nudge", f"Đã nhắc Muse tạo trực tiếp (lần {nudges})")
                if kind == "video" and not urls and not generating:
                    await self._open_media_card(before, indices=indices)
                    if not tried_download:
                        await self._try_download(before, indices=indices)
                        tried_download = self._download_attempted
            now = time.monotonic()
            if now - last_heartbeat >= 30:
                last_heartbeat = now
                elapsed_s = int(now - started)
                _emit_progress(on_progress, "waiting", f"Đang chờ Muse hoàn tất {kind_vi} ({elapsed_s}s)…")
                if elapsed_s >= 60:
                    logger.warning(
                        "MusePage.wait_media(%s) waiting %ds: generating=%s indices=%s urls=%d opened_card=%s reply=%r",
                        kind, elapsed_s, generating, indices, len(urls), self._opened_media_card, (reply_text or "")[:140],
                    )
            await pause(.5, cancel)
        raise AppError("Chưa tìm thấy media mới hoàn chỉnh. Kiểm tra cửa sổ Muse hoặc cập nhật selectors", "muse_media_timeout", 504)

    async def stop(self):
        button = self.locator("stopButton")
        if await button.count() and await button.first.is_visible():
            with contextlib.suppress(Exception):
                await button.first.click(timeout=3000)

    async def read_quota(self) -> dict:
        selector = str(self.settings.get("muse_quota_selector") or "")
        if selector:
            nodes = self.page.locator(selector)
            texts = []
            for index in range(min(await nodes.count(), 20)):
                node = nodes.nth(index)
                if await node.is_visible():
                    text = (await node.inner_text()).strip()
                    if text and len(text) <= 800 and text not in texts:
                        texts.append(text)
            parsed = parse_muse_usage_text("\n".join(texts))
            return {
                **parsed,
                "text": parsed["text"] or "Chưa tìm thấy quota theo muse_quota_selector",
                "source_url": self.page.url,
                "coverage": "custom muse_quota_selector",
            }

        opened_settings = False
        raw = ""
        try:
            # Open Muse Settings -> General -> Usage via keyboard shortcut Ctrl+,
            await self.page.keyboard.press("Control+,")
            opened_settings = True
            for step in range(14):
                await asyncio.sleep(0.3)
                with contextlib.suppress(Exception):
                    body = await self.page.locator("body").inner_text(timeout=2000)
                    if re.search(r"(?:Weekly limit|Additional tokens|Token bổ sung|%\s*(?:used|đã dùng))", body, re.I):
                        raw = body
                        break
                if step == 4:
                    # Fallback: click Settings trigger button -> Settings menu item
                    with contextlib.suppress(Exception):
                        btn = self.page.locator('button[aria-label="Settings"], button[aria-label="Cài đặt"]').first
                        if await btn.count() and await btn.is_visible():
                            await btn.click(timeout=2000)
                            await asyncio.sleep(0.5)
                            item = self.page.get_by_text(re.compile(r"^(Settings|Cài đặt)$", re.I)).last
                            if await item.count() and await item.is_visible():
                                await item.click(timeout=2000)
            if not raw:
                with contextlib.suppress(Exception):
                    raw = await self.page.locator("body").inner_text(timeout=2000)
        finally:
            if opened_settings:
                with contextlib.suppress(Exception):
                    await self.page.keyboard.press("Escape")

        parsed = parse_muse_usage_text(raw)
        return {
            **parsed,
            "text": parsed["text"] or "Chưa tìm thấy mục Usage trong Cài đặt Muse; đảm bảo tài khoản đã đăng nhập",
            "source_url": self.page.url,
            "coverage": "muse Settings -> General -> Usage",
        }

    async def save_debug(self, name: str) -> dict:
        folder = self.paths["logs"] / "browser-debug"
        folder.mkdir(exist_ok=True)
        token = re.sub(r"[^\w-]", "_", name)[:80] + "-" + str(time.time_ns())
        outputs = {}
        with contextlib.suppress(Exception):
            p = folder / (token + ".png")
            await self.page.screenshot(path=str(p), full_page=True, timeout=5000)
            outputs["screenshot"] = str(p)
        with contextlib.suppress(Exception):
            p = folder / (token + ".html")
            p.write_text(await self.page.content(), encoding="utf-8")
            outputs["html"] = str(p)
        return outputs


class ProviderHub:
    def __init__(self, repo, paths: dict[str, Path], emit):
        self.repo, self.paths, self.emit = repo, paths, emit
        self.media = MediaService(paths)
        self.integrations = Integrations(repo, paths, emit)
        self.muse_voices = MuseVoiceService(paths["data"], media=self.media)
        self._playwright = None
        self._browser_lock = asyncio.Lock()
        self._owners: dict[int, BrowserOwner] = {}
        self.busy_ops: dict[int, str] = {}
        self._closing = False
        self._generation_condition = asyncio.Condition()
        self._generation_counts: dict[tuple[int, str], int] = {}
        self._video_reserved: dict[int, int] = {}
        self._maintenance_task = None
        self._maintenance_errors = {}
        self._login_watchers: dict[int, asyncio.Task] = {}
        self.pending_work = lambda: bool(self.repo.one("SELECT id FROM tasks WHERE status='queued' LIMIT 1"))
        self.on_hold_release = lambda aid: None
        self.excluded_accounts = lambda: set()

    @property
    def active_generations(self) -> dict:
        accounts = {}
        for (aid, kind), count in self._generation_counts.items():
            accounts.setdefault(aid, {})[kind] = count
        return {"total": sum(self._generation_counts.values()), "accounts": accounts}

    @contextlib.asynccontextmanager
    async def _generation_slot(self, account_id: int, kind: str, cancel, requested=1):
        key = (account_id, "image" if kind == "image" else "video")
        async with self._generation_condition:
            while True:
                check_cancel(cancel)
                require(not self._closing, "App đang đóng", "shutting_down", 503)
                settings = self.repo.settings()
                account = self._account(account_id)
                require(account_id not in self.excluded_accounts(), 'Tài khoản đang tạm dừng để đổi cấu hình', 'account_reserved', 409)
                quota = quota_state(account, settings.get("quota_stop_percent", 100))
                require(quota["blocked"] is not True, "Tài khoản hết hạn mức tuần và token bổ sung",
                        "quota_exhausted" if quota["reason"] == "upstream_exhausted" else "quota_threshold", 409)
                total_limit = max(1, int(settings.get("total_threads") or 2))
                active_accounts = {aid for (aid, media), count in self._generation_counts.items() if count > 0}
                account_available = account_id in active_accounts or len(active_accounts) < max(1, int(settings.get('concurrent_accounts') or 1))
                account_limit = max(0, int(account.get("img_threads" if key[1] == "image" else "vid_threads") or 0))
                require(account_limit > 0, "Tài khoản không có luồng cho loại tác vụ này", "account_capacity_disabled", 409)
                if account_available and sum(self._generation_counts.values()) < total_limit and self._generation_counts.get(key, 0) < account_limit:
                    self._generation_counts[key] = self._generation_counts.get(key, 0) + 1
                    if kind == "video":
                        self._video_reserved[account_id] = self._video_reserved.get(account_id, 0) + requested
                        limit = int(settings.get("daily_video_limit") or 0)
                        used = video_usage(self.repo, account_id, time.time())
                        projected = used + self._video_reserved[account_id]
                        if limit > 0 and projected > limit:
                            message = f"Cảnh báo: tài khoản #{account_id} đã tạo {used} video / 24 giờ, đang yêu cầu thêm; vượt mức cảnh báo {limit}. Tài khoản vẫn tiếp tục chạy."
                            self.emit("day_limit", {"account_id": account_id, "used": used, "projected": projected, "limit": limit,
                                                    "message": message, "warning_only": True})
                            self.emit("log", {"entry": {"ts": time.time(), "level": "warn", "msg": message, "account_id": account_id}})
                    break
                # Settings changes have no async notification contract. Refresh
                # periodically as well as on every generation release.
                try:
                    await cancellable(asyncio.wait_for(self._generation_condition.wait(), .25), cancel)
                except TimeoutError:
                    pass
        try:
            yield
        finally:
            async with self._generation_condition:
                remaining = self._generation_counts[key] - 1
                if remaining:
                    self._generation_counts[key] = remaining
                else:
                    del self._generation_counts[key]
                if kind == "video":
                    reserved = self._video_reserved[account_id] - requested
                    if reserved:
                        self._video_reserved[account_id] = reserved
                    else:
                        del self._video_reserved[account_id]
                self._generation_condition.notify_all()

    @property
    def open_browsers(self) -> list[int]:
        return sorted(self._owners)

    @property
    def held_accounts(self) -> list[int]:
        return sorted(key for key, owner in self._owners.items() if owner.held)

    async def start(self):
        require(not self._closing, "App đang đóng", "shutting_down", 503)
        if self._maintenance_task is None:
            self._maintenance_task = asyncio.create_task(self._maintain(), name="provider-browser-maintenance")

    def _touch(self, owner, *, manual=False):
        owner.last_used = time.monotonic()
        if manual:
            owner.last_interaction = owner.last_used

    async def _track_activity(self, owner):
        await owner.context.expose_binding("__gen_mstudio_activity", lambda source: self._touch(owner, manual=True))
        script = """(() => {
          let last=0;
          const record=e=>{if(!e.isTrusted||Date.now()-last<500)return;last=Date.now();
            window.__gen_mstudio_activity().catch(()=>{});};
          for(const event of ['keydown','input','pointerdown','wheel','scroll'])
            window.addEventListener(event,record,{capture:true,passive:true});
        })();"""
        await owner.context.add_init_script(script=script)
        def watch(page):
            page.on("framenavigated", lambda frame: self._touch(owner, manual=True) if frame == page.main_frame else None)
        owner.context.on("page", watch)
        for page in owner.context.pages:
            watch(page)
            await page.evaluate(script)

    async def _maintenance_tick(self, now=None):
        now = time.monotonic() if now is None else now
        settings = self.repo.settings()
        durations = {}
        for key in ("close_idle_minutes", "hold_release_minutes"):
            value = float(settings.get(key) or 0)
            require(math.isfinite(value) and value >= 0, "Thời gian tự đóng/bỏ giữ phải là số không âm", "invalid_browser_timeout")
            durations[key] = value * 60
        for aid, owner in tuple(self._owners.items()):
            with contextlib.suppress(Exception):
                await self._drain_idle_pages(owner, expired_only=True, now=now)
            if owner.active or aid in self.busy_ops:
                continue
            try:
                if owner.held:
                    limit = durations["hold_release_minutes"]
                    if not limit or now - owner.last_interaction < limit or not self.pending_work():
                        continue
                    owner.held = False
                    try:
                        self.on_hold_release(aid)
                    except BaseException:
                        owner.held = True
                        raise
                    owner.last_used = now
                    self._emit_account(aid)
                    self.emit("log", {"entry": {"ts": time.time(), "level": "info", "account_id": aid,
                                                "msg": "Đã tự bỏ giữ tài khoản không có tương tác để chạy tác vụ chờ"}})
                limit = durations["close_idle_minutes"]
                if limit and now - owner.last_used >= limit:
                    async with self._browser_lock:
                        if self._owners.get(aid) is owner and not owner.active and aid not in self.busy_ops and now - owner.last_used >= limit:
                            await self._close_owner(owner)
                self._maintenance_errors.pop(aid, None)
            except Exception as exc:
                reason = str(exc)
                if self._maintenance_errors.get(aid) != reason:
                    self.emit("log", {"entry": {"ts": time.time(), "level": "error", "account_id": aid,
                                                "msg": "Không hoàn thành dọn trình duyệt; tài nguyên vẫn được giữ: " + reason}})
                    self._maintenance_errors[aid] = reason

    async def _maintain(self):
        while True:
            await asyncio.sleep(1)
            try:
                await self._maintenance_tick()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.emit("log", {"entry": {"ts": time.time(), "level": "error", "msg": "Không kiểm tra được vòng đời trình duyệt: " + str(exc)}})

    def _account(self, account_id: int):
        account = self.repo.account(int(account_id), public=False)
        require(account is not None, "Không tìm thấy tài khoản", "account_not_found", 404)
        return account

    def _emit_account(self, account_id: int):
        account = self.repo.account(account_id, public=True)
        if account:
            self.emit("account", {"account": account})

    async def _proxy_timezone(self, proxy: dict | None) -> str | None:
        if not proxy:
            return None
        ip = str(proxy.get("ip") or proxy.get("host") or "").strip()
        if not ip or ip in {"127.0.0.1", "localhost", "::1"} or ip.startswith(("10.", "192.168.", "172.16.")):
            return None
        cache = getattr(self, "_tz_cache", None)
        if cache is None:
            cache = {}
            self._tz_cache = cache
        if ip in cache:
            return cache[ip]
        tz = None
        try:
            async with httpx.AsyncClient(timeout=3.0, trust_env=False) as client:
                r = await client.get(f"http://ip-api.com/json/{quote(ip, safe='')}?fields=status,timezone")
                if r.status_code == 200:
                    data = r.json()
                    if data.get("status") == "success" and isinstance(data.get("timezone"), str) and "/" in data["timezone"]:
                        tz = data["timezone"]
        except Exception:
            tz = None
        cache[ip] = tz
        return tz

    async def _browser(self, account_id: int, *, visible: bool | None = None) -> BrowserOwner:
        require(not self._closing, "App đang đóng", "shutting_down", 503)
        async with self._browser_lock:
            owner = self._owners.get(account_id)
            account = self._account(account_id)
            settings = self.repo.settings()
            proxy = self.repo.proxy(int(account["proxy_id"]), public=False) if account.get("proxy_id") else None
            pp = proxy_config(proxy)
            p_url = proxy_httpx_url(proxy)
            if owner:
                if (visible is True and not owner.visible and not owner.active) or (owner.proxy != pp and not owner.active):
                    await self._close_owner(owner)
                else:
                    self._touch(owner)
                    return owner
            from playwright.async_api import async_playwright, Error as PlaywrightError
            if self._playwright is None:
                self._playwright = await async_playwright().start()
            custom_profile = str(account.get("profile_path") or "").strip()
            profile = Path(custom_profile).expanduser().resolve() if custom_profile else (self.paths["profiles"] / str(account_id))
            profile.mkdir(parents=True, exist_ok=True)
            visibility = settings.get("browser_visibility") or "visible"
            headless = visibility == "headless" and visible is not True
            is_visible = not headless and not (visible is False or (visible is None and visibility == "offscreen"))
            args = ["--window-size=1480,920"]
            if not is_visible:
                args.append("--window-position=-30000,-30000")
            else:
                args.append("--window-position=80,60")
            if pp:
                args.append("--force-webrtc-ip-handling-policy=disable_non_proxied_udp")
            channel = str(settings.get("browser_channel") or "chrome")
            kwargs = {"headless": headless, "accept_downloads": True, "viewport": {"width": 1280, "height": 800}, "args": args}
            if channel in {"chrome", "msedge", "chrome-beta", "msedge-beta"}:
                kwargs["channel"] = channel
            if pp:
                kwargs["proxy"] = pp
                tz = await self._proxy_timezone(proxy)
                if tz:
                    kwargs["timezone_id"] = tz
            try:
                context = await self._playwright.chromium.launch_persistent_context(str(profile), **kwargs)
            except PlaywrightError as exc:
                raise AppError("Không mở được trình duyệt. Kiểm tra Chrome/Edge, profile đang bị dùng và proxy; chọn Chromium nếu đã cài browser của Playwright", "browser_launch_failed", 503) from exc
            await install_resource_blocker(context)
            owner = BrowserOwner(account_id, context, profile, pp, proxy_url=p_url, visible=is_visible)
            self._owners[account_id] = owner
            context.on("close", lambda *_: self._forget_owner(owner))
            await self._track_activity(owner)
            self.repo.update("accounts", account_id, profile_path=str(profile))
            cookies = account.get("cookies")
            if cookies:
                try:
                    values = json.loads(cookies) if isinstance(cookies, str) else cookies
                    require(isinstance(values, list), "Cookie đã lưu không phải danh sách")
                    if values:
                        await add_cookies_safe(context, values)
                except (ValueError, TypeError) as exc:
                    await context.close()
                    raise AppError("Cookie tài khoản đã lưu không hợp lệ; nhập lại cookie", "invalid_cookies") from exc
            self._emit_account(account_id)
            return owner

    def _cancel_login_watch(self, account_id: int):
        task = self._login_watchers.pop(account_id, None)
        if task and not task.done():
            task.cancel()

    def _start_login_watch(self, account_id: int, owner: BrowserOwner, page):
        self._cancel_login_watch(account_id)

        async def _watch():
            deadline = time.monotonic() + 600
            try:
                while not self._closing and time.monotonic() < deadline:
                    await asyncio.sleep(1.5)
                    if self._owners.get(account_id) is not owner or not owner.held or page.is_closed():
                        return
                    if account_id in self.busy_ops or owner.active:
                        continue
                    try:
                        mp = MusePage(page, owner.context, self.repo.settings(), self.paths)
                        state = await mp.check_auth()
                    except Exception:
                        continue
                    if state.get("valid"):
                        try:
                            cookies = await owner.context.cookies()
                        except Exception:
                            cookies = []
                        self.repo.update("accounts", account_id, cookie_status="ok", cookie_checked_at=time.time(),
                                         cookie_count=len(cookies), cookies=json.dumps(cookies))
                        owner.held = False
                        self._touch(owner)
                        self._emit_account(account_id)
                        self.on_hold_release(account_id)
                        self.emit("log", {"entry": {"ts": time.time(), "level": "info", "account_id": account_id,
                                                    "msg": "Đã đăng nhập Muse thành công — cookie tốt"}})
                        return
            except asyncio.CancelledError:
                return
            finally:
                if self._login_watchers.get(account_id) is asyncio.current_task():
                    self._login_watchers.pop(account_id, None)

        self._login_watchers[account_id] = asyncio.create_task(_watch())

    async def _drain_idle_pages(self, owner: BrowserOwner, *, expired_only: bool = False, now: float | None = None):
        if not owner.idle_pages:
            return
        now = time.monotonic() if now is None else now
        kept = []
        to_close = []
        for entry in owner.idle_pages:
            page, uses, created_at, idle_since = entry
            closed = False
            try:
                closed = bool(page.is_closed())
            except Exception:
                closed = True
            expired = (
                closed
                or uses >= TAB_POOL_MAX_USES
                or (now - created_at) >= TAB_POOL_MAX_AGE_SECONDS
                or (now - idle_since) >= TAB_POOL_IDLE_TTL_SECONDS
            )
            if expired_only and not expired:
                kept.append(entry)
            else:
                to_close.append(page)
        owner.idle_pages[:] = kept
        for page in to_close:
            with contextlib.suppress(Exception):
                if not page.is_closed():
                    await page.close()

    def _forget_owner(self, owner: BrowserOwner):
        self._cancel_login_watch(owner.account_id)
        owner.idle_pages.clear()
        owner.page_meta.clear()
        if self._owners.get(owner.account_id) is owner:
            self._owners.pop(owner.account_id)
            self.on_hold_release(owner.account_id)

    async def _close_owner(self, owner: BrowserOwner):
        await self._drain_idle_pages(owner)
        await owner.context.close()
        self._forget_owner(owner)

    async def close(self):
        self._closing = True
        for aid in list(self._login_watchers):
            self._cancel_login_watch(aid)
        if self._maintenance_task:
            self._maintenance_task.cancel()
            await asyncio.gather(self._maintenance_task, return_exceptions=True)
            self._maintenance_task = None
        async with self._generation_condition:
            self._generation_condition.notify_all()
        failures = []
        for account_id, owner in tuple(self._owners.items()):
            try:
                await self._close_owner(owner)
            except Exception as exc:
                failures.append({"resource": "browser", "account_id": account_id, "reason": str(exc)})
        # Keep the driver available for retrying contexts whose close failed.
        if self._playwright and not self._owners:
            try:
                await self._playwright.stop()
                self._playwright = None
            except Exception as exc:
                failures.append({"resource": "playwright", "reason": str(exc)})
        for name, resource in (("media", self.media), ("integrations", self.integrations)):
            try:
                await resource.close()
            except Exception as exc:
                failures.append({"resource": name, "reason": str(exc)})
        if failures:
            raise AppError("Không đóng được toàn bộ tài nguyên; thử đóng lại để dọn các tài nguyên còn giữ", "cleanup_failed", 500,
                           {"failures": failures, "open_browsers": self.open_browsers})

    async def account_action(self, account_id: int, action: str, **payload) -> dict:
        account_id = int(account_id)
        account = self._account(account_id)
        aliases = {"open": "login", "open_browser": "login", "reset_browser": "close", "show": "login", "export_cookie": "export_cookies", "import_cookie": "import_cookies", "clear_cookie": "clear_cookies"}
        action = aliases.get(action, action)
        if action == "close":
            owner = self._owners.get(account_id)
            if owner:
                require(not owner.active, "Tài khoản đang chạy; dừng tác vụ trước khi đóng trình duyệt", "account_busy", 409)
                await self._close_owner(owner)
            return {"closed": True}
        if action == "clear_cookies":
            owner = self._owners.get(account_id)
            if owner:
                require(not owner.active, "Tài khoản đang chạy; dừng trước khi xóa cookie", "account_busy", 409)
                await self._drain_idle_pages(owner)
                await owner.context.clear_cookies()
            self.repo.update("accounts", account_id, cookies="[]", cookie_status="unknown", cookie_count=0)
            self._emit_account(account_id)
            return {"cleared": True}
        if action == "import_cookies":
            value = payload.get("cookies") or payload.get("text") or "[]"
            cookies = parse_cookie_input(value)
            owner = self._owners.get(account_id)
            if owner:
                require(not owner.active, "Tài khoản đang chạy", "account_busy", 409)
                await self._drain_idle_pages(owner)
                await add_cookies_safe(owner.context, cookies)
            self.repo.update("accounts", account_id, cookies=json.dumps(cookies), cookie_status="unknown", cookie_count=len(cookies))
            self._emit_account(account_id)
            return {"count": len(cookies), "ok": True}
        require(account_id not in self.busy_ops, "Tài khoản đang thực hiện thao tác khác", "account_busy", 409)
        self.busy_ops[account_id] = action
        try:
            want_visible = True if (action in {"login", "hold"} and self.repo.settings().get("browser_visibility") != "headless") else None
            owner = await self._browser(account_id, visible=want_visible)
            if action in {"hold", "release"}:
                owner.held = action == "hold"
                if owner.held:
                    await self._drain_idle_pages(owner)
                self._touch(owner, manual=True)
                return {"held": owner.held}
            if action == "export_cookies":
                return {"cookies": await owner.context.cookies()}
            require(action in {"login", "check_cookie", "refresh_cookie", "check_quota"}, "Thao tác tài khoản không hợp lệ")
            require(not owner.active, "Tài khoản đang tạo nội dung; dừng tác vụ trước khi điều hướng hoặc kiểm tài khoản", "account_busy", 409)
            if action == "login":
                await self._drain_idle_pages(owner)
            page = owner.context.pages[0] if owner.context.pages else await owner.context.new_page()
            await page.bring_to_front()
            mp = MusePage(page, owner.context, self.repo.settings(), self.paths)
            await mp.goto_home()
            if action == "login":
                owner.held = True
                self._touch(owner, manual=True)
                if self.repo.settings().get("mail_otp_enabled"):
                    try:
                        state = await login_with_mailbox(page, owner.context, account, self.repo.settings(), mp.selectors)
                    except AppError as exc:
                        self.repo.update("accounts", account_id, cookie_status="unknown")
                        self._emit_account(account_id)
                        self._start_login_watch(account_id, owner, page)
                        return {"opened": True, "held": True, "state": "manual_required", "valid": False,
                                "code": exc.code, "message": exc.message, "url": page.url}
                    cookies = await owner.context.cookies()
                    self.repo.update("accounts", account_id, cookie_status="ok", cookie_checked_at=time.time(),
                                     cookie_count=len(cookies), cookies=json.dumps(cookies))
                    self._emit_account(account_id)
                    return {**state, "opened": True, "held": True, "url": page.url}
                state = await mp.check_auth()
                if state.get("valid"):
                    cookies = await owner.context.cookies()
                    self.repo.update("accounts", account_id, cookie_status="ok", cookie_checked_at=time.time(),
                                     cookie_count=len(cookies), cookies=json.dumps(cookies))
                    owner.held = False
                    self._touch(owner)
                    self._emit_account(account_id)
                    self.on_hold_release(account_id)
                    return {"opened": True, "held": False, "state": "valid", "valid": True,
                            "message": "Tài khoản đã đăng nhập Muse — cookie tốt", "url": page.url}
                self._start_login_watch(account_id, owner, page)
                return {"opened": True, "held": True, "message": "Đã mở cửa sổ Muse — đăng nhập xong trong Chrome, tool sẽ tự nhận cookie tốt", "url": page.url}
            await pause(1)
            if action == "check_quota":
                state = await mp.read_quota()
                updates = {
                    "quota_percent": state.get("percent"),
                    "quota_reset": state.get("quota_reset") or "",
                    "quota_text": state.get("text") or "",
                    "quota_checked_at": time.time(),
                    "quota_exhausted": int(bool(state.get("exhausted"))),
                }
                if state.get("weekly_percent") is not None:
                    updates["weekly_percent"] = state["weekly_percent"]
                if state.get("topup_left") is not None:
                    updates["topup_left"] = state["topup_left"]
                if state.get("topup_percent") is not None:
                    updates["topup_percent"] = state["topup_percent"]
                self.repo.update("accounts", account_id, **updates)
                self._emit_account(account_id)
                return state
            if action == "refresh_cookie":
                await page.reload(wait_until="domcontentloaded", timeout=60000)
                with contextlib.suppress(Exception):
                    await page.wait_for_load_state("networkidle", timeout=5000)
                state = await mp.check_auth()
                cookies = await owner.context.cookies()
                self.repo.update("accounts", account_id, cookie_status="ok" if state["valid"] else "invalid" if state["state"] == "login_required" else "unknown",
                                 cookie_checked_at=time.time(), cookie_count=len(cookies), cookies=json.dumps(cookies))
                self._emit_account(account_id)
                return {**state, "refreshed": True, "cookie_count": len(cookies)}
            state = await mp.check_auth()
            cookies = await owner.context.cookies()
            self.repo.update("accounts", account_id, cookie_status="ok" if state["valid"] else "invalid" if state["state"] == "login_required" else "unknown",
                             cookie_checked_at=time.time(), cookie_count=len(cookies), cookies=json.dumps(cookies))
            self._emit_account(account_id)
            return state
        finally:
            self.busy_ops.pop(account_id, None)

    async def _pop_idle_page(self, owner: BrowserOwner):
        now = time.monotonic()
        while owner.idle_pages:
            page, uses, created_at, idle_since = owner.idle_pages.pop()
            closed = False
            try:
                closed = bool(page.is_closed())
            except Exception:
                closed = True
            if closed:
                continue
            if (
                uses >= TAB_POOL_MAX_USES
                or (now - created_at) >= TAB_POOL_MAX_AGE_SECONDS
                or (now - idle_since) >= TAB_POOL_IDLE_TTL_SECONDS
            ):
                with contextlib.suppress(Exception):
                    await page.close()
                continue
            return page, uses, created_at
        return None

    async def _open_page(self, account_id: int):
        require(account_id not in self.excluded_accounts(), 'Tài khoản đang tạm dừng để đổi cấu hình', 'account_reserved', 409)
        owner = await self._browser(account_id)
        require(not owner.held, "Tài khoản đang giữ để thao tác thủ công; bấm bỏ giữ trước khi chạy", "account_held", 409)
        settings = self.repo.settings()
        warm = await self._pop_idle_page(owner)
        if warm is not None:
            page, uses, created_at = warm
            owner.pages.add(page)
            owner.active += 1
            owner.page_meta[page] = (uses + 1, created_at)
            mp = MusePage(page, owner.context, settings, self.paths)
            try:
                app_host = (urlsplit(str(settings.get("app_url") or "https://muse.ai/")).netloc or "").lower()
                page_host = (urlsplit(str(page.url or "")).netloc or "").lower()
                reused_ok = False
                if app_host and page_host == app_host:
                    state = await mp.check_auth()
                    if state.get("valid"):
                        try:
                            await mp.new_side_chat()
                            reused_ok = True
                        except Exception:
                            reused_ok = False
                if not reused_ok:
                    await mp.goto_home()
                    await mp.ensure_auth()
                    await mp.new_side_chat()
                    owner.page_meta[page] = (1, time.monotonic())
                return owner, page, mp
            except BaseException:
                mp.detach()
                owner.pages.discard(page)
                owner.page_meta.pop(page, None)
                owner.active = max(0, owner.active - 1)
                with contextlib.suppress(Exception):
                    await page.close()
                raise
        page = await owner.context.new_page()
        owner.pages.add(page)
        owner.active += 1
        owner.page_meta[page] = (1, time.monotonic())
        mp = MusePage(page, owner.context, settings, self.paths)
        try:
            await mp.goto_home()
            await mp.ensure_auth()
            await mp.new_side_chat()
            return owner, page, mp
        except BaseException:
            mp.detach()
            owner.pages.discard(page)
            owner.page_meta.pop(page, None)
            owner.active = max(0, owner.active - 1)
            with contextlib.suppress(Exception):
                await page.close()
            raise

    async def _release_page(self, owner, page, *, mp=None, reusable: bool = False):
        if mp is not None:
            mp.detach()
        owner.pages.discard(page)
        uses, created_at = owner.page_meta.pop(page, (TAB_POOL_MAX_USES, 0.0))
        owner.active = max(0, owner.active - 1)
        self._touch(owner)
        now = time.monotonic()
        closed = False
        try:
            closed = bool(page.is_closed())
        except Exception:
            closed = True
        can_reuse = (
            reusable
            and not closed
            and not self._closing
            and self._owners.get(owner.account_id) is owner
            and not owner.held
            and uses < TAB_POOL_MAX_USES
            and (now - created_at) < TAB_POOL_MAX_AGE_SECONDS
            and len(owner.idle_pages) < TAB_POOL_MAX_IDLE
        )
        if can_reuse:
            owner.idle_pages.append((page, uses, created_at, now))
            return
        with contextlib.suppress(Exception):
            if not closed:
                await page.close()

    async def ask(self, account_id: int, text: str, refs: list[str] | None = None,
                  cancel: asyncio.Event | None = None) -> str:
        check_cancel(cancel)
        owner, page, mp = await cancellable(self._open_page(int(account_id)), cancel)
        succeeded = False
        try:
            await cancellable(mp.attach(refs or [], cancel=cancel), cancel)
            await cancellable(mp.wait_composer(), cancel)
            await cancellable(mp._wait_hydration_settle(cancel=cancel), cancel)
            before = await mp.assistant_count()
            before_user = await mp.user_count()
            await cancellable(mp.send(text), cancel)
            reply = await cancellable(
                mp.wait_text_reply(
                    before,
                    before_user=before_user,
                    timeout=float(self.repo.settings().get("text_timeout") or 300),
                    cancel=cancel,
                ),
                cancel,
            )
            succeeded = True
            return reply
        except BaseException as exc:
            await mp.stop()
            if not isinstance(exc, asyncio.CancelledError):
                await mp.save_debug(f"account-{account_id}-text-error")
            raise
        finally:
            await self._release_page(owner, page, mp=mp, reusable=succeeded)

    async def _download_media(self, mp: MusePage, url: str, destination: Path, *, proxy: str | None = None, cancel=None) -> Path:
        check_cancel(cancel)
        limit = 32 * 1024 * 1024 if destination.name.endswith(".png.part") else 512 * 1024 * 1024
        if url.startswith("download:"):
            download = mp.downloads.get(url)
            require(download is not None, "Không còn handle file tải", "download_missing", 502)
            try:
                await download.save_as(destination)
            except BaseException:
                with contextlib.suppress(Exception):
                    await asyncio.shield(download.cancel())
                raise
            check_cancel(cancel)
            require(destination.stat().st_size <= limit, "Media vượt dung lượng tải cho phép", "download_capacity", 502)
            return destination
        if url.startswith("blob:") or url.startswith("data:"):
            value = await mp.page.evaluate("""async ({url,limit}) => {
                const response=await fetch(url); const blob=await response.blob();
                if(blob.size>limit) throw new Error('Media exceeds browser transfer budget');
                return await new Promise((resolve,reject)=>{const reader=new FileReader();
                reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob)});
            }""", {"url": url, "limit": min(limit, 64 * 1024 * 1024)})
            data = base64.b64decode(value, validate=True)
            destination.write_bytes(data)
            return destination
        require(urlsplit(url).scheme in {"http", "https"}, "URL media không hợp lệ", "invalid_media_url")
        # Cookie selection is bound to the current media URL, not copied wholesale to another host.
        current = url
        try:
            async with httpx.AsyncClient(proxy=proxy, timeout=httpx.Timeout(120, connect=20), follow_redirects=False, trust_env=False) as client:
                for _ in range(5):
                    cookies = await mp.context.cookies(current)
                    headers = {"Referer": mp.page.url}
                    if cookies:
                        headers["Cookie"] = "; ".join(f"{c['name']}={c['value']}" for c in cookies)
                    async with client.stream("GET", current, headers=headers) as response:
                        if response.status_code in {301, 302, 303, 307, 308}:
                            current = urljoin(current, response.headers.get("location", ""))
                            require(urlsplit(current).scheme in {"http", "https"}, "Redirect media không hợp lệ")
                            continue
                        require(200 <= response.status_code < 300, f"Tải media thất bại: HTTP {response.status_code}", "download_failed", 502)
                        declared = response.headers.get("content-length")
                        require(not declared or int(declared) <= limit, "Media vượt dung lượng tải cho phép", "download_capacity", 502)
                        total = 0
                        with destination.open("xb") as f:
                            async for chunk in response.aiter_bytes():
                                check_cancel(cancel)
                                total += len(chunk)
                                require(total <= limit, "Media vượt dung lượng tải cho phép", "download_capacity", 502)
                                f.write(chunk)
                        require(total > 0, "Media tải rỗng", "download_empty", 502)
                        return destination
                raise AppError("Media chuyển hướng quá nhiều lần", "download_redirect", 502)
        except httpx.HTTPError as exc:
            # Never leak proxy URL or credentials from transport exceptions.
            raise AppError(f"Tải media thất bại ({type(exc).__name__})", "download_failed", 502) from exc

    async def generate(self, account_id: int, prompt: str, kind: str, refs: list[str], ratio: str,
                       count: int, output_dir: Path, cancel: asyncio.Event, *, on_progress=None) -> list[dict]:
        require(kind in {"image", "video", "audio"}, "Loại generation phải là image, video hoặc audio")
        require(isinstance(count, int) and 1 <= count <= 4, "Số lượng phải từ 1 đến 4")
        async with self._generation_slot(int(account_id), kind, cancel, count):
            if on_progress is not None:
                return await self._generate(account_id, prompt, kind, refs, ratio, count, output_dir, cancel, on_progress=on_progress)
            return await self._generate(account_id, prompt, kind, refs, ratio, count, output_dir, cancel)

    @staticmethod
    def _prompt(template: str, *, prompt: str, kind: str, ratio: str, count: int):
        try:
            return template.replace("\\n", "\n").format_map({"count": count, "kind": kind, "ratio": ratio, "prompt": prompt})
        except (KeyError, ValueError) as exc:
            raise AppError("Template chỉ hỗ trợ {count}, {kind}, {ratio}, {prompt}; kiểm tra dấu ngoặc", "invalid_template") from exc

    async def _generate(self, account_id: int, prompt: str, kind: str, refs: list[str], ratio: str,
                        count: int, output_dir: Path, cancel: asyncio.Event, *, on_progress=None) -> list[dict]:
        require(ratio in {"16:9", "9:16", "1:1", "4:3", "3:4"}, "Tỷ lệ không hợp lệ")
        require(1 <= int(count) <= 4, "Số lượng phải từ 1 đến 4")
        require(str(prompt).strip(), "Prompt rỗng")
        check_cancel(cancel)
        progress = on_progress or _PROGRESS_CB.get()
        owner, page, mp = await cancellable(self._open_page(int(account_id)), cancel)
        published = []
        frame_temp = None
        succeeded = False
        try:
            settings = self.repo.settings()
            keyframe_mode = settings.get("video_keyframe", "off")
            require(kind != "video" or keyframe_mode in {"off", "auto", "always"}, "Chế độ khung đầu video không hợp lệ", "invalid_keyframe_mode")
            use_keyframe = kind == "video" and (keyframe_mode == "always" or keyframe_mode == "auto" and len(refs) >= 2)
            keyframe = None
            if use_keyframe:
                frame_temp = tempfile.TemporaryDirectory(prefix=".keyframe-", dir=self.paths["data"])
                keyframe = Path(frame_temp.name) / "opening-frame.png"
                template = str(settings.get("keyframe_template") or load_resource("settings.json")["default_templates"]["keyframe_template"])
                await cancellable(mp.attach(refs, cancel=cancel), cancel)
                baseline = await mp.snapshot_media(cancel=cancel)
                await cancellable(mp.send(self._prompt(template, prompt=prompt, kind="image", ratio=ratio, count=1)), cancel)
                _emit_progress(progress, "sent", "Đã gửi prompt tạo khung đầu tới Muse")
                frame_urls = await cancellable(mp.wait_media(baseline, kind="image", timeout=float(settings.get("image_timeout") or 300), count=1, cancel=cancel, on_progress=progress), cancel)
                require(bool(frame_urls), "Muse không trả ảnh khung đầu", "keyframe_missing", 502)
                await cancellable(self._download_media(mp, frame_urls[0], keyframe, proxy=owner.proxy_url, cancel=cancel), cancel)
                try:
                    with Image.open(keyframe) as image:
                        image.load()
                        require(image.width >= 32 and image.height >= 32, "Khung đầu không phải ảnh hợp lệ", "invalid_keyframe", 502)
                        image.save(keyframe, format="PNG")
                except (UnidentifiedImageError, OSError) as exc:
                    raise AppError("Khung đầu không phải ảnh hợp lệ", "invalid_keyframe", 502) from exc
                refs = [str(keyframe)]
                self.repo.insert("gen_log", {"account_id": account_id, "kind": "image", "n": 1, "ts": time.time()})
                self._emit_account(account_id)
            name = "music_template" if kind == "audio" else "image_ref_template" if kind == "image" and refs else "image_template" if kind == "image" else "video_ref_template" if refs else "video_template"
            if use_keyframe:
                name = "keyframe_video_template"
            fallback = "Create instrumental background music, no lyrics or speech. Return an audio track. {prompt}" if kind == "audio" else "Create {count} {kind} with aspect ratio {ratio}. {prompt}"
            template = str(settings.get(name) or fallback)
            text = self._prompt(template, prompt=prompt, kind=kind, ratio=ratio, count=count)
            await cancellable(mp.attach(refs, cancel=cancel), cancel)
            baseline = await mp.snapshot_media(cancel=cancel)
            await cancellable(mp.send(text), cancel)
            _emit_progress(progress, "sent", "Đã gửi prompt tới Muse")
            timeout = float(settings.get("image_timeout" if kind == "image" else "video_timeout") or (300 if kind == "image" else 900))
            urls = await cancellable(mp.wait_media(baseline, kind=kind, timeout=timeout, count=count, cancel=cancel, on_progress=progress, claimed_urls=owner.claimed_urls), cancel)
            _emit_progress(progress, "downloading", f"Đang tải {len(urls)} file kết quả…")
            output_dir = Path(output_dir).resolve()
            output_dir.mkdir(parents=True, exist_ok=True)
            for index, url in enumerate(urls):
                check_cancel(cancel)
                requested = output_dir / (f"{kind}-{time.time_ns()}-{index + 1}" + (".png" if kind == "image" else ".wav" if kind == "audio" else ".mp4"))
                target = MediaService._reserve(requested)
                staging = target.with_name("." + target.name + ".part")
                frame_output = None
                try:
                    await cancellable(self._download_media(mp, url, staging, proxy=owner.proxy_url, cancel=cancel), cancel)
                    if kind == "image":
                        try:
                            with Image.open(staging) as image:
                                image.load()
                                require(image.width >= 32 and image.height >= 32, "Ảnh kết quả quá nhỏ", "invalid_media")
                                width, height = image.size
                                fmt = str(settings.get("image_format") or "png").lower()
                                if fmt in {"jpg", "jpeg"}:
                                    image.convert("RGB").save(staging, format="JPEG", quality=95)
                                    replacement = MediaService._reserve(target.with_suffix(".jpg"))
                                    target.unlink(missing_ok=True)
                                    target = replacement
                                else:
                                    image.save(staging, format="PNG")
                        except (UnidentifiedImageError, OSError) as exc:
                            raise AppError("Link kết quả không chứa ảnh hợp lệ", "invalid_image", 502) from exc
                        metadata = {"w": width, "h": height}
                    elif kind == "video":
                        metadata = await self.media.probe(staging)
                        require(metadata["video"] and metadata["duration"] > 0, "Video kết quả chưa hoàn chỉnh", "invalid_video", 502)
                    else:
                        with staging.open("rb") as file:
                            extension = audio_extension(file.read(64))
                        metadata = await self.media.probe(staging)
                        require(metadata["audio"] and metadata["duration"] > 0, "Âm thanh kết quả chưa hoàn chỉnh", "invalid_audio", 502)
                        if target.suffix != extension:
                            replacement = MediaService._reserve(target.with_suffix(extension))
                            target.unlink(missing_ok=True)
                            target = replacement
                    check_cancel(cancel)
                    if keyframe:
                        frame_output = MediaService._reserve(target.with_name(target.stem + "_khung_dau.png"))
                        shutil.copyfile(keyframe, frame_output)
                    staging.replace(target)
                    source_url = mp.downloads[url].url if url.startswith("download:") else url
                    result = {**metadata, "path": str(target), "name": target.name, "kind": kind, "size": target.stat().st_size,
                              "url": file_url(target), "source_url": source_url, "thread_url": page.url}
                    published.append(result)
                    self.repo.insert("gen_log", {"account_id": account_id, "kind": kind, "n": 1, "ts": time.time()})
                    self._emit_account(account_id)
                    if frame_output:
                        result.update(keyframe_path=str(frame_output), keyframe_url=file_url(frame_output))
                except BaseException:
                    staging.unlink(missing_ok=True)
                    target.unlink(missing_ok=True)
                    if frame_output:
                        frame_output.unlink(missing_ok=True)
                    raise
            require(bool(published), "Muse không trả kết quả media", "muse_empty_output", 502)
            if len(published) != count:
                raise AppError(f'Muse chỉ trả {len(published)}/{count} kết quả. Các file đã tải được giữ lại.', 'partial_output', 502,
                               {'partial_outputs': published, 'requested': count, 'received': len(published)})
            succeeded = True
            return published
        except BaseException as exc:
            await mp.stop()
            if isinstance(exc, AppError) and published:
                exc.details["partial_outputs"] = published
            if not isinstance(exc, asyncio.CancelledError):
                debug = await mp.save_debug(f"account-{account_id}-{kind}-error")
                if isinstance(exc, AppError):
                    exc.details["debug"] = debug
            raise
        finally:
            try:
                if frame_temp:
                    frame_temp.cleanup()
            finally:
                await self._release_page(owner, page, mp=mp, reusable=succeeded)

    async def _muse_cookie_candidates(self) -> list[list[dict]]:
        accounts = [a for a in self.repo.accounts(public=False) if a.get("enabled")]
        accounts.sort(key=lambda a: (0 if a.get("cookie_status") == "ok" else 1, a.get("stt") or 0, a["id"]))
        candidates: list[list[dict]] = []
        for account in accounts:
            aid = int(account["id"])
            owner = self._owners.get(aid)
            if owner is not None:
                try:
                    live = await owner.context.cookies("https://muse.ai")
                    if live:
                        candidates.append(live)
                        continue
                except Exception:
                    pass
            raw = account.get("cookies")
            if not raw:
                continue
            try:
                parsed = parse_cookie_input(raw)
                if parsed:
                    candidates.append(parsed)
            except AppError:
                continue
        return candidates

    def muse_voice_status(self) -> dict:
        accounts = [a for a in self.repo.accounts(public=False) if a.get("enabled") and a.get("cookies")]
        cached = self.muse_voices.cached_voices()
        return {
            "ready": bool(accounts),
            "has_key": bool(accounts),
            "checked": bool(accounts),
            "source": "muse",
            "accounts": len(accounts),
            "voice_count": len(cached),
            "fetched_at": self.muse_voices.fetched_at(),
            "filters": self.muse_voices.filter_options(),
        }

    async def list_muse_voices(
        self,
        *,
        force: bool = False,
        lang: str = "",
        accent: str = "",
        gender: str = "",
        tone: str = "",
        q: str = "",
    ) -> dict:
        if force or not self.muse_voices.has_fresh_cache():
            accounts = [a for a in self.repo.accounts(public=False) if a.get("enabled")]
            accounts.sort(key=lambda a: (0 if a.get("cookie_status") == "ok" else 1, 0 if a.get("cookies") else 1, a["id"]))
            require(accounts, "Chưa có tài khoản Muse nào được bật để đồng bộ kho giọng", "muse_account_required", 409)
            last_error: AppError | None = None
            synced = False
            for account in accounts:
                aid = int(account["id"])
                owner = page = None
                try:
                    owner, page, _mp = await self._open_page(aid, visible=False if aid not in self._owners else None)
                    await self.muse_voices.sync_from_page(page)
                    synced = True
                    break
                except AppError as exc:
                    last_error = exc
                finally:
                    if owner is not None and page is not None:
                        await self._release_page(owner, page)
            if not synced and not self.muse_voices.cached_voices():
                raise last_error or AppError("Không đồng bộ được kho giọng từ Muse", "muse_voices_unavailable", 502)
        all_voices = self.muse_voices.cached_voices()
        favorites = set(self.repo.settings().get("voicetube_favorites") or [])
        filtered = filter_voices(
            all_voices,
            lang=lang,
            accent=accent,
            gender=gender,
            tone=tone,
            q=q,
            favorites=favorites,
        )
        return {
            "voices": filtered,
            "total": len(all_voices),
            "filters": self.muse_voices.filter_options(),
            "fetched_at": self.muse_voices.fetched_at(),
            "source": "muse",
        }

    async def tts_for_account(self, account_id: int | None, text: str, voice: str, output: str | Path, *, cancel=None) -> dict:
        candidates: list[list[dict]] = []
        proxies: list[str | None] = []
        seen_ids: set[int] = set()
        if account_id is not None:
            acc = self.repo.account(int(account_id), public=False)
            if acc and acc.get("cookies"):
                try:
                    ck = json.loads(acc["cookies"]) if isinstance(acc["cookies"], str) else acc["cookies"]
                    if isinstance(ck, list) and ck:
                        p = self.repo.proxy(int(acc["proxy_id"]), public=False) if acc.get("proxy_id") else None
                        candidates.append(ck)
                        proxies.append(proxy_httpx_url(p))
                        seen_ids.add(int(account_id))
                except Exception:
                    pass
        for acc in self.repo.accounts(public=False):
            aid = int(acc["id"])
            if aid in seen_ids or not acc.get("enabled") or not acc.get("cookies"):
                continue
            try:
                ck = json.loads(acc["cookies"]) if isinstance(acc["cookies"], str) else acc["cookies"]
                if isinstance(ck, list) and ck:
                    p = self.repo.proxy(int(acc["proxy_id"]), public=False) if acc.get("proxy_id") else None
                    candidates.append(ck)
                    proxies.append(proxy_httpx_url(p))
            except Exception:
                continue
        if not candidates:
            candidates = await self._muse_cookie_candidates()
            proxies = [None] * len(candidates)
        app_url = str(self.repo.settings().get("app_url") or "https://muse.ai/")
        return await self.muse_voices.synthesize_tts(
            text,
            voice,
            output,
            cookies_candidates=candidates,
            proxy_candidates=proxies,
            app_url=app_url,
            cancel=cancel,
        )

    async def tts(self, text, voice, output, *, speed=1, language="vi", cancel=None):
        _ = (speed, language)
        candidates = await self._muse_cookie_candidates()
        app_url = str(self.repo.settings().get("app_url") or "https://muse.ai/")
        return await self.muse_voices.synthesize_tts(
            text,
            voice,
            output,
            cookies_candidates=candidates,
            app_url=app_url,
            cancel=cancel,
        )

    async def integration(self, service: str, action: str, payload: dict) -> dict:
        if service in {"voicetube", "muse_voices"}:
            if action == "status":
                return self.muse_voice_status()
            if action == "voices":
                return await self.list_muse_voices(
                    force=bool(payload.get("force")),
                    lang=str(payload.get("lang") or ""),
                    accent=str(payload.get("accent") or ""),
                    gender=str(payload.get("gender") or ""),
                    tone=str(payload.get("tone") or ""),
                    q=str(payload.get("q") or ""),
                )
            if action == "fav":
                vid = str(payload.get("voice") or "").strip()
                require(vid, "Thiếu giọng")
                favorites = list(self.repo.settings().get("voicetube_favorites") or [])
                if payload.get("on"):
                    if vid not in favorites:
                        favorites.append(vid)
                else:
                    favorites = [x for x in favorites if x != vid]
                self.repo.set_settings({"voicetube_favorites": favorites})
                return {"favorites": favorites}
        return await self.integrations.call(service, action, payload)
