"""Account/proxy management and explicit integration settings use cases."""
from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import json
from pathlib import Path
import re
import time
from urllib.parse import quote, unquote, urlsplit
import uuid

import httpx

from .errors import AppError, require
from .muse_voices import filter_voices


def integer(value, *, default=None, minimum=0, maximum=None):
    if value is None or value == "":
        value = default
    if isinstance(value, bool):
        raise AppError("Giá trị số không hợp lệ")
    try:
        result = int(value)
        require(float(value) == result, "Giá trị phải là số nguyên")
    except (ValueError, TypeError, OverflowError) as exc:
        raise AppError("Giá trị số không hợp lệ") from exc
    require(result >= minimum and (maximum is None or result <= maximum), "Giá trị số nằm ngoài khoảng cho phép")
    return result


def boolean(value):
    if value in (True, 1, "1", "true", "on"):
        return True
    if value in (False, 0, "0", "false", "off", "", None):
        return False
    raise AppError("Giá trị bật/tắt không hợp lệ")


def parse_proxy(value: str) -> dict:
    """Interpret the carrier's URL/colon proxy dialect once, preserving its raw address."""
    require(isinstance(value, str), "Proxy phải là chuỗi")
    text = value.strip()
    require(text and not any(c in text for c in "\r\n\x00"), "Proxy trống hoặc có ký tự không hợp lệ")
    name = ""
    if "|" in text:
        name, text = text.split("|", 1)
        name, text = name.strip(), text.strip()
    raw = text
    bracketed = text.startswith("[")
    is_colon_host_port = False
    if "://" not in text:
        if bracketed or "@" not in text:
            is_colon_host_port = True
        else:
            probe = text.split(":", 3)
            if len(probe) == 4 and "@" not in probe[0] and probe[1].isdigit():
                is_colon_host_port = True
    if not is_colon_host_port:
        url = text if "://" in text else "http://" + text
        try:
            parsed = urlsplit(url)
            scheme, host, port = parsed.scheme.lower(), parsed.hostname, parsed.port
            require(not parsed.query and not parsed.fragment and parsed.path in ("", "/"), "Proxy không được chứa đường dẫn/query")
            username = unquote(parsed.username or "")
            password = unquote(parsed.password or "")
        except ValueError as exc:
            raise AppError("Định dạng proxy không hợp lệ") from exc
    else:
        scheme, username, password = "http", "", ""
        if text.startswith("["):
            end = text.find("]")
            require(end > 0 and text[end + 1:end + 2] == ":", "IPv6 phải có dạng [địa chỉ]:port")
            host = text[1:end]
            rest = text[end + 2:].split(":", 2)
        else:
            parts = text.split(":", 3)
            require(len(parts) in (2, 4), "Proxy cần host:port hoặc host:port:user:password")
            host, rest = parts[0], parts[1:]
        require(len(rest) in (1, 3), "Proxy thiếu username/password")
        port = integer(rest[0], minimum=1, maximum=65535)
        if len(rest) == 3:
            username, password = rest[1:]
    require(scheme in {"http", "https", "socks5", "socks5h"}, "Chỉ hỗ trợ proxy HTTP/HTTPS/SOCKS5")
    require(bool(host) and not any(c.isspace() or c in "/?#@[]" for c in host), "Host proxy không hợp lệ")
    if ":" in host or bracketed:
        try:
            ipaddress.IPv6Address(host)
        except ValueError as exc:
            raise AppError("Địa chỉ IPv6 không hợp lệ; dùng dấu ngoặc vuông") from exc
    port = integer(port, minimum=1, maximum=65535)
    return {"name": name, "raw": raw, "scheme": scheme, "host": host, "port": port,
            "username": username, "password": password, "status": "unknown"}


_META_LOCALE_RE = re.compile(r'"(?:locale|country_code|countryCode)"\s*:\s*"([a-z]{2}_[A-Z]{2})"')
_META_PROBE_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
}


def parse_meta_region(html: str) -> tuple[str, str]:
    """Infer Meta's IP-detected (country, locale) from Facebook HTML without Accept-Language."""
    locales = list(dict.fromkeys(_META_LOCALE_RE.findall(html or "")))
    if not locales:
        return "", ""
    non_us = [loc for loc in locales if loc != "en_US"]
    chosen = non_us[0] if non_us else locales[0]
    return chosen.split("_", 1)[1].upper(), chosen


async def _probe_meta_region(client: httpx.AsyncClient, probe_url: str, *, max_bytes: int = 524288) -> tuple[str, str]:
    parsed = urlsplit(probe_url)
    if not (parsed.scheme == "https" or (parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "::1"})):
        return "", ""
    try:
        async with client.stream(
            "GET",
            probe_url,
            headers=_META_PROBE_HEADERS,
            follow_redirects=True,
            timeout=httpx.Timeout(10, connect=6),
        ) as response:
            if response.status_code != 200:
                return "", ""
            raw = bytearray()
            async for block in response.aiter_bytes():
                remaining = max_bytes - len(raw)
                if remaining <= 0:
                    break
                raw.extend(block[:remaining])
                if len(raw) >= max_bytes:
                    break
        return parse_meta_region(raw.decode("utf-8", errors="ignore"))
    except (httpx.HTTPError, ValueError, TypeError):
        return "", ""


def proxy_url(proxy: dict) -> str:
    host = str(proxy["host"])
    host = f"[{host}]" if ":" in host else host
    auth = ""
    if proxy.get("username") or proxy.get("password"):
        auth = quote(str(proxy.get("username") or ""), safe="") + ":" + quote(str(proxy.get("password") or ""), safe="") + "@"
    return f"{proxy.get('scheme') or 'http'}://{auth}{host}:{proxy['port']}"


def _proxy_key(proxy: dict) -> tuple:
    return (
        str(proxy.get("scheme") or "http").lower(),
        str(proxy.get("host") or "").lower(),
        int(proxy.get("port") or 0),
        str(proxy.get("username") or ""),
        str(proxy.get("password") or ""),
    )


def _next_proxy_name(used_names: set[str]) -> str:
    n = 1
    while f"Proxy_{n}" in used_names:
        n += 1
    name = f"Proxy_{n}"
    used_names.add(name)
    return name


def masked(value: str) -> str:
    return value[:4] + "…" + value[-4:] if len(value) > 10 else "•" * min(len(value), 8)


class AccountsAPI:
    NAMES = {
        "accounts_create", "accounts_action_all", "account_update", "account_delete", "account_action",
        "proxies_create", "proxies_action", "proxy_delete", "proxy_test", "vt_status", "vt_voices",
        "vt_sample", "vt_fav", "deepseek_key", "shopee_aff_key",
    }

    def __init__(self, ctx):
        self.c, self.repo = ctx, ctx.repo
        self._proxy_client = httpx.AsyncClient
        self._sample_locks: dict[str, asyncio.Lock] = {}
        self._status: dict[str, tuple[str, dict]] = {}
        self._testing_proxies: set[int] = set()

    async def handle(self, name, request, data):
        require(name in self.NAMES, "Thao tác tài khoản không được hỗ trợ", "unknown_operation", 404)
        require(isinstance(data, dict), "Nội dung yêu cầu phải là object JSON")
        return await getattr(self, name)(request, data)

    def _account(self, aid):
        value = self.repo.account(aid, public=False)
        require(value is not None, "Không tìm thấy tài khoản", "not_found", 404)
        return value

    def _publish(self):
        self.c.bus.emit("accounts", self.repo.accounts())
        self.c.bus.emit("proxies", self.repo.proxies())
        self.c.bus.emit("engine", self.c.engine.status())
        self.c.engine.notify()

    def _proxy_id(self, value):
        if value in (None, "", 0, "0"):
            return None
        pid = integer(value, minimum=1)
        require(self.repo.proxy(pid) is not None, "Không tìm thấy proxy", "not_found", 404)
        return pid

    async def _quiesce(self, aid):
        """Retain a scheduling hold until the caller completes its configuration mutation."""
        was_held = aid in self.c.engine.holds
        self.c.engine.holds.add(aid)
        active = [tid for tid, (_, _, account, _) in list(self.c.engine.jobs.items()) if account == aid]
        await self.c.engine.stop_tasks(active)
        policy = getattr(self.c, 'generation_policy', None)
        if policy:
            await policy.stop_account(aid)
        try:
            await self.c.providers.account_action(aid, "close")
        except BaseException:
            # Close failure must not allow new work to reuse a potentially live old profile.
            self.c.bus.emit("engine", self.c.engine.status())
            raise
        return was_held, active

    def _release_hold(self, aid, was_held, retry=()):
        if not was_held:
            self.c.engine.holds.discard(aid)
        for tid in retry:
            task = self.repo.task(tid)
            if task and task["status"] == "stopped":
                self.repo.update("tasks", tid, status="queued", message="Đã đổi cấu hình tài khoản; đang chờ chạy lại", account_id=None)
        self.c.engine.notify()

    async def accounts_create(self, request, data):
        rows, proxy_inputs = [], []
        existing = self.repo.accounts(public=False)
        stt = max((a.get("stt") or 0 for a in existing), default=0)
        if data.get("bulk") is not None:
            require(isinstance(data["bulk"], str), "Danh sách tài khoản phải là chuỗi")
            lines = [line.strip() for line in data["bulk"].splitlines() if line.strip()]
            require(lines, "Chưa nhập danh sách")
            require(len(lines) <= 5000, "Tối đa 5.000 tài khoản mỗi lần nhập")
            for index, line in enumerate(lines, 1):
                parts = line.split("|", 2)
                first = parts[0].strip()
                require(first, f"Dòng {index}: thiếu tên hoặc email")
                row = {"name": first, "email": first if "@" in first else "", "password": parts[1] if len(parts) > 1 else "",
                       "img_threads": 5, "vid_threads": 5, "enabled": 1, "stt": stt + index}
                proxy_inputs.append(parse_proxy(parts[2]) if len(parts) > 2 and parts[2].strip() else None)
                rows.append(row)
        else:
            row = {key: str(data.get(key) or "") for key in ["name", "email", "password", "note", "profile_path"]}
            row["name"] = row["name"].strip() or f"Tài khoản {len(existing) + 1}"
            row["email"] = row["email"].strip()
            row.update(img_threads=integer(data.get("img_threads"), default=5, maximum=1000),
                       vid_threads=integer(data.get("vid_threads"), default=5, maximum=1000),
                       enabled=int(boolean(data.get("enabled", True))), stt=stt + 1,
                       proxy_id=self._proxy_id(data.get("proxy_id")))
            rows.append(row)
            proxy_inputs.append(None)
        with self.repo.transaction():
            existing_proxies = self.repo.proxies(public=False)
            known = {_proxy_key(p): p["id"] for p in existing_proxies}
            used_names = {str(p.get("name") or "") for p in existing_proxies}
            for row, proxy in zip(rows, proxy_inputs):
                if proxy:
                    key = _proxy_key(proxy)
                    if key not in known:
                        proxy["name"] = proxy["name"] or _next_proxy_name(used_names)
                        used_names.add(proxy["name"])
                        known[key] = self.repo.insert("proxies", proxy)
                    row["proxy_id"] = known[key]
            ids = self.repo.insert_many("accounts", rows)
        self._publish()
        self.c.bus.log(f"Đã thêm {len(ids)} tài khoản")
        return {"added": len(ids), "accounts": [self.repo.account(aid, public=True) for aid in ids]}

    async def account_update(self, request, data):
        aid = integer(request.path_params["aid"], minimum=1)
        old = self._account(aid)
        allowed = {"name", "email", "password", "note", "enabled", "img_threads", "vid_threads", "proxy_id", "profile_path", "quota_exhausted", "stt"}
        require(not set(data) - allowed, "Có trường tài khoản không được hỗ trợ", "unknown_field")
        changes = {key: str(value or "") for key, value in data.items() if key in {"name", "email", "note", "profile_path"}}
        if "password" in data and data["password"]:
            require(isinstance(data["password"], str), "Mật khẩu phải là chuỗi")
            changes["password"] = data["password"]
        for key in ["enabled", "quota_exhausted"]:
            if key in data:
                changes[key] = int(boolean(data[key]))
        for key in ["img_threads", "vid_threads", "stt"]:
            if key in data:
                changes[key] = integer(data[key], minimum=0, maximum=1000 if key != "stt" else None)
        if "proxy_id" in data:
            changes["proxy_id"] = self._proxy_id(data["proxy_id"])
        reset = any(key in changes and changes[key] != old.get(key) for key in ["profile_path", "proxy_id"])
        state = await self._quiesce(aid) if reset else None
        try:
            self.repo.update("accounts", aid, **changes)
        finally:
            if state:
                self._release_hold(aid, *state)
        self._publish()
        return self.repo.account(aid, public=True)

    async def _delete(self, aid):
        self._account(aid)
        held, active = await self._quiesce(aid)
        try:
            with self.repo.transaction():
                self.repo.delete("accounts", aid)
                self.repo.run("UPDATE tasks SET account_id=NULL WHERE account_id=?", (aid,))
            self._release_hold(aid, False, active)
        except BaseException:
            self._release_hold(aid, held)
            raise

    async def account_delete(self, request, data):
        await self._delete(integer(request.path_params["aid"], minimum=1))
        self._publish()
        return {}

    async def _background_action(self, ids, action, payload=None):
        for aid in ids:
            try:
                await self._provider_action(aid, action, payload or {})
            except asyncio.CancelledError:
                raise
            except AppError as exc:
                self.c.bus.log(f"Tài khoản #{aid}: {exc.message}", "error", aid)
        self._publish()

    async def _provider_action(self, aid, action, payload):
        normalized = {"hold_browser": "hold", "release_browser": "release", "export_cookie": "export_cookies",
                      "import_cookie": "import_cookies", "clear_cookie": "clear_cookies"}.get(action, action)
        allowed = {"hold", "release", "login", "check_cookie", "refresh_cookie", "check_quota", "export_cookies", "import_cookies", "clear_cookies", "close"}
        require(normalized in allowed, "Thao tác tài khoản không hợp lệ")
        self._account(aid)
        was_held = aid in self.c.engine.holds
        if normalized in {"hold", "login"}:
            self.c.engine.holds.add(aid)
        if normalized == "release":
            await self.c.providers.account_action(aid, "close")
            self.c.engine.holds.discard(aid)
            result = {"released": True}
        else:
            try:
                result = await self.c.providers.account_action(aid, normalized, **payload)
                if normalized == "close":
                    self.c.engine.holds.discard(aid)
            finally:
                if normalized in {"hold", "login"} and not was_held:
                    self.c.engine.holds.discard(aid)
        self._publish()
        return result

    async def account_action(self, request, data):
        aid = integer(request.path_params["aid"], minimum=1)
        self._account(aid)
        action = str(data.get("action") or "")
        if action == "clear_rest":
            self.repo.update("accounts", aid, vid_rest_until=0, img_rest_until=0, vid_probe=1, img_probe=1, rest_note="")
            self._publish()
            return self.repo.account(aid, public=True)
        return await self._provider_action(aid, action, {key: data[key] for key in ["cookies"] if key in data})

    async def accounts_action_all(self, request, data):
        action = str(data.get("action") or "")
        if action == "stop_all":
            tasks = [t["id"] for t in self.repo.tasks() if t["status"] in {"queued", "running"}]
            await self.c.engine.stop_tasks(tasks)
            stopped = len(tasks)
            policy = getattr(self.c, "generation_policy", None)
            if policy:
                for acc in self.repo.accounts():
                    try:
                        await policy.stop_account(acc["id"])
                    except Exception:
                        pass
            studios = getattr(self.c, "studios", None)
            if studios and getattr(studios, "jobs", None):
                for kind, sid in list(studios.jobs.keys()):
                    try:
                        await studios.stop(kind, sid)
                        stopped += 1
                    except Exception:
                        pass
            acc_workers = [w for w in list(getattr(self.c, "workers", ())) if not w.done() and w.get_name().startswith("accounts-")]
            for w in acc_workers:
                w.cancel()
            if acc_workers:
                await asyncio.gather(*acc_workers, return_exceptions=True)
                stopped += len(acc_workers)
            self._publish()
            self.c.bus.emit("tasks_reload", {})
            return {"count": stopped}
        if action == "reset_quota":
            self.repo.run("UPDATE accounts SET quota_exhausted=0")
            self._publish()
            return {}
        ids = [a["id"] for a in self.repo.accounts()]
        if not data.get("all") and "ids" in data:
            require(isinstance(data["ids"], list), "ids phải là danh sách")
            selected = {integer(x, minimum=1) for x in data["ids"]}
            ids = [aid for aid in ids if aid in selected]
        if action == "delete":
            require(ids, "Chưa chọn tài khoản")
            deleted, failed = [], []
            for aid in ids:
                try:
                    await self._delete(aid)
                    deleted.append(aid)
                except AppError as exc:
                    failed.append({"id": aid, "code": exc.code, "message": exc.message})
            self._publish()
            if failed:
                raise AppError("Chỉ xóa được một phần tài khoản; các mục lỗi vẫn được giữ", "partial_delete", 409,
                               {"deleted": deleted, "failed": failed})
            return {"count": len(deleted)}
        require(action in {"login", "check_cookie", "refresh_cookie", "check_quota"}, "Thao tác không hợp lệ")
        self.c.spawn(self._background_action(ids, action), f"accounts-{action}")
        return {"accepted": True, "count": len(ids)}

    async def proxies_create(self, request, data):
        text = data.get("text")
        require(isinstance(text, str) and bool(text.strip()), "Chưa nhập proxy")
        lines = [(i, line) for i, line in enumerate(text.splitlines(), 1) if line.strip()]
        require(len(lines) <= 5000, "Tối đa 5.000 proxy mỗi lần nhập")
        rows, invalid, duplicates = [], [], 0
        existing_proxies = self.repo.proxies(public=False)
        known = {_proxy_key(p) for p in existing_proxies}
        used_names = {str(p.get("name") or "") for p in existing_proxies}
        for line, value in lines:
            try:
                row = parse_proxy(value)
                key = _proxy_key(row)
                if key in known:
                    duplicates += 1
                    continue
                known.add(key)
                row["name"] = row["name"] or _next_proxy_name(used_names)
                used_names.add(row["name"])
                rows.append(row)
            except AppError as exc:
                invalid.append({"line": line, "reason": exc.message})
        if rows:
            self.repo.insert_many("proxies", rows)
        self._publish()
        return {"added": len(rows), "duplicates": duplicates, "invalid": len(invalid), "errors": invalid}

    async def _reassign(self, assignments):
        paused = []
        try:
            for aid, pid in assignments:
                if self._account(aid).get("proxy_id") != pid:
                    paused.append((aid, *await self._quiesce(aid)))
            with self.repo.transaction():
                for aid, pid in assignments:
                    self.repo.update("accounts", aid, proxy_id=pid)
        finally:
            for aid, was_held, active in paused:
                self._release_hold(aid, was_held, active)

    async def _delete_proxy(self, pid: int):
        require(self.repo.proxy(pid), "Không tìm thấy proxy", "not_found", 404)
        await self._reassign([(a["id"], None) for a in self.repo.accounts() if a.get("proxy_id") == pid])
        self.repo.delete("proxies", pid)

    async def proxy_delete(self, request, data):
        pid = integer(request.path_params["pid"], minimum=1)
        await self._delete_proxy(pid)
        self._publish()
        return {}

    async def proxies_action(self, request, data):
        action = str(data.get("action") or "")
        proxies = self.repo.proxies()
        if action == "test_all":
            ids = [p["id"] for p in proxies]
            async def run():
                sem = asyncio.Semaphore(8)
                async def check_one(pid):
                    if pid in self._testing_proxies:
                        return
                    async with sem:
                        if self.repo.proxy(pid, public=False) is None:
                            return
                        try:
                            await self._test_proxy(pid)
                        except AppError:
                            return
                await asyncio.gather(*(check_one(pid) for pid in ids))
            self.c.spawn(run(), "proxy-tests")
            return {"accepted": True, "count": len(ids)}
        if action == "auto_assign":
            usable = [p for p in proxies if p["status"] != "dead"]
            require(usable, "Chưa có proxy khả dụng")
            accounts = [a for a in self.repo.accounts() if not boolean(data.get("only_empty", True)) or not a.get("proxy_id")]
            await self._reassign([(a["id"], usable[i % len(usable)]["id"]) for i, a in enumerate(accounts)])
        elif action == "unassign_all":
            await self._reassign([(a["id"], None) for a in self.repo.accounts() if a.get("proxy_id")])
        elif action == "delete_dead":
            deleted, failed = [], []
            for p in proxies:
                if p["status"] == "dead":
                    try:
                        await self._delete_proxy(p["id"])
                        deleted.append(p["id"])
                    except AppError as exc:
                        failed.append({"id": p["id"], "code": exc.code, "message": exc.message})
            self._publish()
            if failed:
                raise AppError("Chỉ xóa được một phần proxy chết; các mục lỗi vẫn được giữ", "partial_delete", 409,
                               {"deleted": deleted, "failed": failed})
            return {"deleted": len(deleted)}
        else:
            raise AppError("Thao tác proxy không hợp lệ")
        self._publish()
        return {}

    async def _test_proxy(self, pid):
        p = self.repo.proxy(pid, public=False)
        require(p, "Không tìm thấy proxy", "not_found", 404)
        self._testing_proxies.add(pid)
        self.repo.update("proxies", pid, status="checking")
        current = self.repo.proxy(pid, public=True)
        if current is not None:
            self.c.bus.emit("proxy", current)
        started = time.monotonic()
        result = {"ok": False, "ip": None, "latency_ms": None, "meta_country": "", "meta_locale": ""}
        settings = self.repo.settings()
        endpoint = str(settings.get("proxy_test_url") or "https://api64.ipify.org?format=json")
        try:
            url = urlsplit(endpoint)
            require(url.scheme == "https" or url.scheme == "http" and url.hostname in {"127.0.0.1", "localhost", "::1"}, "Endpoint kiểm tra proxy phải dùng HTTPS")
            probe_setting = settings.get("proxy_meta_probe_url")
            if probe_setting is None:
                probe_url = "" if url.hostname in {"127.0.0.1", "localhost", "::1"} else "https://www.facebook.com/"
            else:
                probe_url = str(probe_setting).strip()
            async with self._proxy_client(proxy=proxy_url(p), timeout=httpx.Timeout(15, connect=8),
                                          follow_redirects=False, trust_env=False) as client:
                async with client.stream("GET", endpoint) as response:
                    require(response.status_code == 200, f"HTTP {response.status_code}", "proxy_test_failed")
                    raw = bytearray()
                    async for block in response.aiter_bytes():
                        require(len(raw) + len(block) <= 65536, "Phản hồi kiểm tra proxy quá lớn", "proxy_test_failed")
                        raw.extend(block)
                value = json.loads(raw)
                ip = value.get("ip") if isinstance(value, dict) else None
                ipaddress.ip_address(ip)
                latency_ms = round((time.monotonic() - started) * 1000)
                meta_country, meta_locale = await _probe_meta_region(client, probe_url) if probe_url else ("", "")
            result.update(ok=True, ip=ip, latency_ms=latency_ms, meta_country=meta_country, meta_locale=meta_locale)
            if self.repo.proxy(pid, public=False) is not None:
                self.repo.update(
                    "proxies", pid, status="ok", ip=ip, latency_ms=latency_ms,
                    meta_country=meta_country, meta_locale=meta_locale, checked_at=time.time(),
                )
        except asyncio.CancelledError:
            if self.repo.proxy(pid, public=False) is not None:
                self.repo.update("proxies", pid, status="unknown")
            raise
        except (httpx.HTTPError, AppError, ValueError, TypeError, ImportError) as exc:
            # Never reflect proxy URL or credentials from a transport exception.
            if isinstance(exc, AppError):
                result["error"] = exc.message
            elif isinstance(exc, ImportError):
                result["error"] = "Thiếu thư viện socksio để kiểm tra proxy SOCKS5 (cài httpx[socks])"
            else:
                result["error"] = f"Không kiểm tra được proxy ({type(exc).__name__})"
            if self.repo.proxy(pid, public=False) is not None:
                self.repo.update(
                    "proxies", pid, status="dead", ip=None, latency_ms=None,
                    meta_country="", meta_locale="", checked_at=time.time(),
                )
        finally:
            self._testing_proxies.discard(pid)
            current = self.repo.proxy(pid, public=True)
            if current is not None:
                self.c.bus.emit("proxy", current)
        return result

    async def proxy_test(self, request, data):
        return await self._test_proxy(integer(request.path_params["pid"], minimum=1))

    async def _key_status(self, request, data, service, keyname):
        if request.method == "POST":
            value = data.get("key") or ""
            require(isinstance(value, str), "API key phải là chuỗi")
            changes = {keyname: value.strip()}
            if service == "voicetube" and value.strip() != self.repo.settings().get(keyname):
                changes["voicetube_key_revision"] = uuid.uuid4().hex
            self.repo.set_settings(changes)
            self._status.pop(service, None)
        value = str(self.repo.settings().get(keyname) or "")
        if not value:
            return {"has_key": False, "masked": "", "checked": False}
        result = {"has_key": True, "masked": masked(value), "checked": False}
        if request.method == "POST" or request.query_params.get("check"):
            try:
                remote = await self.c.providers.integration(service, "status", {"key": value} if request.method == "POST" else {})
                if service == "voicetube":
                    result.update({k: remote[k] for k in ["credits", "email"] if k in remote})
                else:
                    result.update({k: remote[k] for k in ["available", "text", "balance"] if k in remote})
                result.update(checked=True, checked_at=time.time())
                self._status[service] = (value, result.copy())
            except AppError as exc:
                result.update(error=exc.message, error_code=exc.code)
        elif service in self._status and self._status[service][0] == value:
            result = self._status[service][1].copy()
        return result

    async def vt_status(self, request, data):
        if request.method == "POST" and data.get("sync"):
            await self.c.providers.integration("muse_voices", "voices", {"force": True})
        return await self.c.providers.integration("muse_voices", "status", {})

    async def deepseek_key(self, request, data):
        return await self._key_status(request, data, "deepseek", "deepseek_key")

    async def shopee_aff_key(self, request, data):
        if request.method == "POST":
            appid, secret = data.get("app_id") or "", data.get("secret") or ""
            require(isinstance(appid, str) and isinstance(secret, str), "App ID/Secret phải là chuỗi")
            require(bool(appid.strip()) == bool(secret.strip()), "Nhập cả App ID và Secret, hoặc để trống cả hai để xóa")
            self.repo.set_settings({"shopee_app_id": appid.strip(), "shopee_secret": secret.strip()})
        settings = self.repo.settings()
        appid, secret = str(settings.get("shopee_app_id") or ""), str(settings.get("shopee_secret") or "")
        result = {"has_key": bool(appid and secret), "app_id": masked(appid), "checked": False}
        if result["has_key"] and request.query_params.get("check"):
            try:
                await self.c.providers.integration("shopee", "call", {"query": "{ productOfferV2(limit:1,page:1) { nodes { itemId } } }"})
                result.update(checked=True, checked_at=time.time())
            except AppError as exc:
                result.update(error=exc.message, error_code=exc.code)
        return result

    async def query_voices(self, params):
        payload = {
            "force": bool(params.get("force")),
            "lang": str(params.get("lang") or ""),
            "accent": str(params.get("accent") or ""),
            "gender": str(params.get("gender") or ""),
            "tone": str(params.get("tone") or ""),
            "q": str(params.get("q") or ""),
        }
        result = await self.c.providers.integration("muse_voices", "voices", payload)
        voices = result.get("voices") if isinstance(result, dict) else None
        require(isinstance(voices, list), "Danh sách giọng Muse không hợp lệ", "upstream_invalid_response", 502)
        favorites = set(self.repo.settings().get("voicetube_favorites") or [])
        rows = filter_voices(
            voices,
            lang=payload["lang"],
            accent=payload["accent"],
            gender=payload["gender"],
            tone=payload["tone"],
            q=payload["q"],
            favorites=favorites,
        )
        if params.get("favorites_only"):
            rows = [v for v in rows if v.get("fav")]
        matched = len(rows)
        limit = params.get("limit")
        if limit is not None:
            rows = rows[:limit]
        out = {
            "voices": rows,
            "total": int(result.get("total") or matched),
            "filters": result.get("filters") or {},
            "fetched_at": result.get("fetched_at") or 0,
            "source": "muse",
        }
        if limit is not None or params.get("favorites_only"):
            out["matched"] = matched
        return out

    async def vt_voices(self, request, data):
        return await self.query_voices(request.query_params)

    async def vt_fav(self, request, data):
        voice = data.get("voice") or ""
        require(isinstance(voice, str) and bool(voice.strip()), "Thiếu giọng")
        current = list(self.repo.settings().get("voicetube_favorites") or [])
        if boolean(data.get("on")):
            if voice not in current:
                current.append(voice)
        else:
            current = [value for value in current if value != voice]
        self.repo.set_settings({"voicetube_favorites": current})
        return {"favorites": current}

    async def vt_sample(self, request, data):
        from .integrations import audio_extension
        voice = str(data.get("voice") or "").strip()
        lang = str(data.get("lang") or "").strip().lower()
        custom_text = str(data.get("text") or "").strip()
        require(voice, "Thiếu giọng")
        result_all = await self.c.providers.integration("muse_voices", "voices", {"lang": "all"})
        voices = result_all.get("voices") if isinstance(result_all, dict) else []
        selected = next((v for v in voices if str(v.get("id")) == voice), None) or {"id": voice, "name": voice, "lang": lang or "vi"}
        effective_lang = lang or str(selected.get("lang") or "vi").lower()
        sample_text = custom_text or {
            "vi": "Xin chào, đây là giọng đọc mẫu từ kho giọng Muse để bạn chọn cho video của mình.",
            "en": "Hello, this is a Muse voice sample for your next video.",
            "ja": "こんにちは、これは動画用のサンプル音声です。",
            "ko": "안녕하세요, 동영상에 사용할 샘플 음성입니다.",
            "zh": "你好，这是为你的视频准备的示例配音。",
            "fr": "Bonjour, voici un extrait de voix Muse pour votre prochaine vidéo.",
            "de": "Hallo, dies ist eine Muse-Stimmprobe für Ihr nächstes Video.",
            "es": "Hola, esta es una muestra de voz de Muse para tu próximo video.",
            "th": "สวัสดี นี่คือเสียงตัวอย่างจากคลังเสียง Muse สำหรับวิดีโอของคุณ",
        }.get(effective_lang, "Hello, this is a Muse voice sample for your next video.")
        key = hashlib.sha256((voice + "|" + effective_lang + "|" + sample_text).encode()).hexdigest()[:24]
        lock = self._sample_locks.setdefault(key, asyncio.Lock())
        async with lock:
            for path in sorted(self.c.paths["audio"].glob(f"musesample_{key}.*")):
                if path.suffix not in {".wav", ".mp3", ".ogg", ".m4a"}:
                    continue
                try:
                    with path.open("rb") as file:
                        audio_extension(file.read(64))
                    return {"url": "/files?p=" + quote(str(path), safe=""), "paid": False, "cached": True}
                except (OSError, AppError):
                    continue
            result = await self.c.providers.tts(sample_text, selected, self.c.paths["audio"] / f"musesample_{key}.mp3", language=effective_lang)
            path = Path(result["path"])
            require(path.is_file() and path.stat().st_size > 0, "Chưa có file nghe mẫu", "output_missing", 502)
            return {"url": result.get("url") or "/files?p=" + quote(str(path), safe=""), "paid": False, "cached": False}
