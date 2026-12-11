import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
import wave

import httpx
import pytest

from gen_mstudio.account_api import AccountsAPI, parse_proxy, proxy_url
from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.storage import Repository


def request(method="POST", path=None, query=None):
    return SimpleNamespace(method=method, path_params=path or {}, query_params=query or {})


class FakeBus:
    def __init__(self):
        self.events, self.logs = [], []

    def emit(self, kind, data):
        self.events.append((kind, data))

    def log(self, *args):
        self.logs.append(args)


class FakeEngine:
    def __init__(self, repo):
        self.repo, self.jobs, self.holds, self.stopped = repo, {}, set(), []

    def notify(self):
        pass

    def status(self):
        return {"running": len(self.jobs), "held_accounts": sorted(self.holds)}

    async def stop_tasks(self, ids):
        self.stopped.extend(ids)
        for tid in ids:
            self.jobs.pop(tid, None)
            if self.repo.task(tid):
                self.repo.update("tasks", tid, status="stopped")


class FakeProviders:
    def __init__(self):
        self.actions, self.integrations, self.tts_calls = [], [], []
        self.fail_close = set()
        self.fail_status = False
        self.voices = [{"id": "v1", "name": "Voice one", "lang": "vi", "gender": "female"},
                       {"id": "v2", "name": "Voice two", "lang": "en", "demo": "https://media.example/sample.mp3"}]

    async def account_action(self, aid, action, **payload):
        self.actions.append((aid, action, payload))
        if action == "close" and aid in self.fail_close:
            raise AppError("Tài khoản còn công việc đang chạy", "browser_busy", 409)
        if action == "export_cookies":
            return [{"name": "session", "value": "private-cookie"}]
        if action == "check_quota":
            raise AppError("Chưa có parser quota được xác minh", "quota_unknown", 409)
        return {"ok": True, "count": 1}

    async def integration(self, service, action, payload):
        self.integrations.append((service, action, payload))
        if self.fail_status:
            raise AppError("API không phản hồi", "upstream_timeout", 504)
        if action == "voices":
            return {"voices": self.voices}
        if service == "muse_voices":
            return {"count": len(self.voices), "source": "muse", "fetched_at": 1}
        if service == "voicetube":
            return {"credits": 12, "email": "owner@example.com", "has_key": True}
        if service == "deepseek":
            return {"available": True, "text": "5 CNY"}
        return {"data": {"productOfferV2": {"nodes": []}}}

    async def tts(self, text, voice, output, **kwargs):
        self.tts_calls.append((text, voice, output, kwargs))
        with wave.open(str(output), "wb") as file:
            file.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            file.writeframes(b"\0\0" * 160)
        return {"path": str(output), "url": "/files?p=" + str(output)}


@pytest.fixture
def context(tmp_path):
    repo = Repository(tmp_path, {})
    ctx = SimpleNamespace(repo=repo, paths=paths(tmp_path), bus=FakeBus(), providers=FakeProviders(), spawned=[])
    ctx.engine = FakeEngine(repo)
    def spawn(coro, name):
        task = asyncio.create_task(coro, name=name)
        ctx.spawned.append(task)
        return task
    ctx.spawn = spawn
    ctx.api = AccountsAPI(ctx)
    yield ctx
    for task in ctx.spawned:
        if not task.done():
            task.cancel()
    repo.close()


@pytest.mark.parametrize("text,expected", [
    ("host.example:8080", ("http", "host.example", 8080, "", "")),
    ("host.example:8080:user:pa:ss", ("http", "host.example", 8080, "user", "pa:ss")),
    ("user:pass@host.example:8080", ("http", "host.example", 8080, "user", "pass")),
    ("named|socks5://user:p%40ss@[2001:db8::1]:1080", ("socks5", "2001:db8::1", 1080, "user", "p@ss")),
    ("[::1]:8000:user:pass", ("http", "::1", 8000, "user", "pass")),
])
def test_proxy_parser_preserves_dialect_and_credentials(text, expected):
    p = parse_proxy(text)
    assert tuple(p[k] for k in ["scheme", "host", "port", "username", "password"]) == expected
    if text.startswith("named|"):
        assert p["name"] == "named" and "named|" not in p["raw"]
    assert p["status"] == "unknown"
    url = proxy_url(p)
    assert url.startswith(expected[0] + "://")
    assert ":" + str(expected[2]) in url


@pytest.mark.parametrize("text", ["", "host", "host:0", "host:65536", "http://host:80/path", "host:abc", "a:80:user", "http://host:80?q=1", "[invalid]:80", "host:80\nother:81"])
def test_proxy_parser_rejects_malformed_inputs(text):
    with pytest.raises(AppError):
        parse_proxy(text)


@pytest.mark.asyncio
async def test_account_bulk_create_is_atomic_and_public(context):
    c = context
    result = await c.api.handle("accounts_create", request(), {"bulk": "owner@example.com|secret|host:8080:u:p\nSecond"})
    assert result["added"] == 2
    first = result["accounts"][0]
    assert first["email"] == "owner@example.com" and first["has_password"]
    assert not {"password", "profile_path", "cookies"} & first.keys()
    assert c.repo.account(first["id"])["password"] == "secret"
    assert c.repo.proxy(first["proxy_id"])["username"] == "u"
    before = len(c.repo.accounts())
    with pytest.raises(AppError):
        await c.api.handle("accounts_create", request(), {"bulk": "Third\nFourth|secret|broken"})
    assert len(c.repo.accounts()) == before


@pytest.mark.asyncio
async def test_profile_change_quiesces_before_update_and_preserves_password(context):
    c = context
    aid = c.repo.insert("accounts", {"name": "One", "password": "keep", "profile_path": "/old"})
    project = c.repo.projects()[0]["id"]
    tid = c.repo.insert("tasks", {"project_id": project, "stt": 1, "type": "image", "status": "running", "account_id": aid})
    c.engine.jobs[tid] = (None, None, aid, "image")
    value = await c.api.handle("account_update", request(path={"aid": aid}), {"profile_path": "/new", "password": ""})
    assert c.engine.stopped == [tid]
    assert c.providers.actions[0] == (aid, "close", {})
    assert c.repo.account(aid)["profile_path"] == "/new"
    assert c.repo.account(aid)["password"] == "keep"
    assert c.repo.task(tid)["status"] == "queued" and c.repo.task(tid)["account_id"] is None
    assert aid not in c.engine.holds and "password" not in value


@pytest.mark.asyncio
async def test_failed_browser_close_keeps_account_configuration_and_resource_hold(context):
    c = context
    aid = c.repo.insert("accounts", {"name": "One", "profile_path": "/old"})
    c.providers.fail_close.add(aid)
    with pytest.raises(AppError) as error:
        await c.api.handle("account_update", request(path={"aid": aid}), {"profile_path": "/new"})
    assert error.value.code == "browser_busy"
    assert c.repo.account(aid)["profile_path"] == "/old" and aid in c.engine.holds


@pytest.mark.asyncio
async def test_cookie_export_only_occurs_for_explicit_action_and_is_not_broadcast(context):
    c = context
    aid = c.repo.insert("accounts", {"name": "One"})
    cookies = await c.api.handle("account_action", request(path={"aid": aid}), {"action": "export_cookie"})
    assert cookies[0]["value"] == "private-cookie"
    assert "private-cookie" not in json.dumps(c.bus.events)
    with pytest.raises(AppError) as error:
        await c.api.handle("account_action", request(path={"aid": aid}), {"action": "check_quota"})
    assert error.value.code == "quota_unknown"


@pytest.mark.asyncio
async def test_mass_delete_reports_partial_failure_and_keeps_failed_account(context):
    c = context
    good = c.repo.insert("accounts", {"name": "Good"})
    failed = c.repo.insert("accounts", {"name": "Busy"})
    c.providers.fail_close.add(failed)
    with pytest.raises(AppError) as error:
        await c.api.handle("accounts_action_all", request(), {"action": "delete", "ids": [good, failed]})
    assert error.value.code == "partial_delete"
    assert error.value.details["deleted"] == [good]
    assert c.repo.account(good) is None and c.repo.account(failed) is not None


@pytest.mark.asyncio
async def test_proxy_import_assign_and_delete_closes_affected_browser(context):
    c = context
    aid = c.repo.insert("accounts", {"name": "One"})
    added = await c.api.handle("proxies_create", request(), {"text": "Proxy one|host:8080:user:unique-secret-123\nbad\nhost:8080:user:unique-secret-123"})
    assert added["added"] == 1 and added["invalid"] == 1
    pid = c.repo.proxies()[0]["id"]
    assert "unique-secret-123" not in json.dumps(added) and "raw" not in c.repo.proxies()[0]
    await c.api.handle("proxies_action", request(), {"action": "auto_assign"})
    assert c.repo.account(aid)["proxy_id"] == pid
    await c.api.handle("proxy_delete", request(path={"pid": pid}), {})
    assert c.repo.account(aid)["proxy_id"] is None and not c.repo.proxies()
    assert len([x for x in c.providers.actions if x[1] == "close"]) == 2


@pytest.mark.asyncio
async def test_proxy_test_routes_through_selected_proxy_and_bounds_response(context):
    c = context
    pid = c.repo.insert("proxies", parse_proxy("host:8080:user:secret"))
    calls = []
    def factory(**kwargs):
        calls.append(kwargs)
        return httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"ip": "203.0.113.7"})))
    c.api._proxy_client = factory
    value = await c.api.handle("proxy_test", request(path={"pid": pid}), {})
    assert value["ok"] and value["ip"] == "203.0.113.7"
    assert calls[0]["proxy"] == "http://user:secret@host:8080"
    assert calls[0]["trust_env"] is False and calls[0]["follow_redirects"] is False
    assert c.repo.proxy(pid, public=True)["status"] == "ok"
    def bad_factory(**kwargs):
        return httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, content=b"x" * 65537)))
    c.api._proxy_client = bad_factory
    value = await c.api.handle("proxy_test", request(path={"pid": pid}), {})
    assert value["ok"] is False and "secret" not in value["error"]
    assert c.repo.proxy(pid, public=True)["status"] == "dead"


@pytest.mark.asyncio
async def test_key_views_only_claim_upstream_facts_when_checked(context):
    c = context
    empty = await c.api.handle("deepseek_key", request("GET"), {})
    assert empty == {"has_key": False, "masked": "", "checked": False}
    assert not c.providers.integrations
    status = await c.api.handle("deepseek_key", request(), {"key": "actual-deepseek-key"})
    assert status["checked"] and status["available"] is True and status["text"] == "5 CNY"
    assert "actual-deepseek-key" not in json.dumps(status)
    c.providers.fail_status = True
    failure = await c.api.handle("deepseek_key", request(), {"key": "some-other-api-key"})
    assert failure["has_key"] and not failure["checked"] and failure["error_code"] == "upstream_timeout"
    assert "balance" not in failure and c.repo.settings()["deepseek_key"] == "some-other-api-key"
    cleared = await c.api.handle("deepseek_key", request(), {"key": ""})
    assert not cleared["has_key"] and c.repo.settings()["deepseek_key"] == ""
    c.providers.fail_status = False
    vt = await c.api.handle("vt_status", request("GET"), {})
    assert vt["source"] == "muse" and vt["count"] == 2
    synced = await c.api.handle("vt_status", request("POST"), {"sync": True})
    assert synced["source"] == "muse"
    assert ("muse_voices", "voices", {"force": True}) in c.providers.integrations


@pytest.mark.asyncio
async def test_shopee_key_storage_mask_and_explicit_check(context):
    c = context
    result = await c.api.handle("shopee_aff_key", request(), {"app_id": "123456789012345", "secret": "private-secret"})
    assert result["has_key"] and not result["checked"]
    assert not c.providers.integrations and "private-secret" not in json.dumps(result)
    result = await c.api.handle("shopee_aff_key", request("GET", query={"check": "1"}), {})
    assert result["checked"]
    assert c.providers.integrations[0][0:2] == ("shopee", "call")
    with pytest.raises(AppError):
        await c.api.handle("shopee_aff_key", request(), {"app_id": "id", "secret": ""})
    assert c.repo.settings()["shopee_secret"] == "private-secret"


@pytest.mark.asyncio
async def test_voice_favorites_are_local_and_samples_use_real_file_cache(context):
    c = context
    favorite = await c.api.handle("vt_fav", request(), {"voice": "v1", "on": True})
    assert favorite == {"favorites": ["v1"]} and not c.providers.integrations
    voices = await c.api.handle("vt_voices", request("GET", query={"lang": "vi"}), {})
    assert len(voices["voices"]) == 1 and voices["voices"][0]["id"] == "v1" and voices["voices"][0]["fav"]
    sample = await c.api.handle("vt_sample", request(), {"voice": "v1", "lang": "vi"})
    assert sample["paid"] is False and not sample["cached"] and len(c.providers.tts_calls) == 1
    cached = await c.api.handle("vt_sample", request(), {"voice": "v1", "lang": "vi"})
    assert cached["paid"] is False and cached["cached"] and len(c.providers.tts_calls) == 1
    other = await c.api.handle("vt_sample", request(), {"voice": "v2", "lang": "en"})
    assert other["paid"] is False and not other["cached"] and len(c.providers.tts_calls) == 2


@pytest.mark.asyncio
async def test_socks5_proxy_test_succeeds_over_real_local_socks5_server(context):
    import socket
    import struct

    c = context
    relayed = []

    async def handle_http(reader, writer):
        try:
            await reader.readuntil(b"\r\n\r\n")
            body = b'{"ip":"198.51.100.42"}'
            writer.write(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                + f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
                + body
            )
            await writer.drain()
        finally:
            writer.close()

    async def pipe(src, dst):
        try:
            while chunk := await src.read(4096):
                dst.write(chunk)
                await dst.drain()
        except Exception:
            pass
        finally:
            with __import__("contextlib").suppress(Exception):
                dst.close()

    async def handle_socks5(reader, writer):
        try:
            ver, nmethods = await reader.readexactly(2)
            assert ver == 5
            await reader.readexactly(nmethods)
            writer.write(b"\x05\x00")
            await writer.drain()
            ver, cmd, _rsv, atyp = await reader.readexactly(4)
            assert ver == 5 and cmd == 1
            if atyp == 1:
                host = socket.inet_ntoa(await reader.readexactly(4))
            elif atyp == 3:
                length = (await reader.readexactly(1))[0]
                host = (await reader.readexactly(length)).decode()
            else:
                host = socket.inet_ntop(socket.AF_INET6, await reader.readexactly(16))
            port = struct.unpack("!H", await reader.readexactly(2))[0]
            relayed.append((host, port))
            remote_r, remote_w = await asyncio.open_connection(host, port)
            writer.write(b"\x05\x00\x00\x01\x7f\x00\x00\x01\x00\x00")
            await writer.drain()
            await asyncio.gather(pipe(reader, remote_w), pipe(remote_r, writer))
        finally:
            writer.close()

    http_srv = await asyncio.start_server(handle_http, "127.0.0.1", 0)
    socks_srv = await asyncio.start_server(handle_socks5, "127.0.0.1", 0)
    try:
        http_port = http_srv.sockets[0].getsockname()[1]
        socks_port = socks_srv.sockets[0].getsockname()[1]
        c.repo.set_settings({"proxy_test_url": f"http://127.0.0.1:{http_port}/ip"})
        pid = c.repo.insert("proxies", parse_proxy(f"socks5://127.0.0.1:{socks_port}"))
        # Use real httpx.AsyncClient (with socksio) — no MockTransport.
        c.api._proxy_client = httpx.AsyncClient
        result = await c.api.handle("proxy_test", request(path={"pid": pid}), {})
        assert result["ok"] is True, result
        assert result["ip"] == "198.51.100.42"
        assert isinstance(result["latency_ms"], int) and result["latency_ms"] >= 0
        assert relayed == [("127.0.0.1", http_port)]
        assert c.repo.proxy(pid, public=True)["status"] == "ok"
    finally:
        socks_srv.close()
        http_srv.close()
        await socks_srv.wait_closed()
        await http_srv.wait_closed()


def test_proxy_parser_handles_at_sign_in_colon_credentials():
    p1 = parse_proxy("1.2.3.4:8080:myuser:p@ssword")
    assert (p1["scheme"], p1["host"], p1["port"], p1["username"], p1["password"]) == ("http", "1.2.3.4", 8080, "myuser", "p@ssword")
    p2 = parse_proxy("1.2.3.4:8080:user@mail.com:sec@ret")
    assert (p2["scheme"], p2["host"], p2["port"], p2["username"], p2["password"]) == ("http", "1.2.3.4", 8080, "user@mail.com", "sec@ret")
    p3 = parse_proxy("[::1]:8000:user:p@ss")
    assert (p3["scheme"], p3["host"], p3["port"], p3["username"], p3["password"]) == ("http", "::1", 8000, "user", "p@ss")


@pytest.mark.asyncio
async def test_proxy_canonical_dedupe_unique_names_and_has_auth(context):
    c = context
    r1 = await c.api.handle("proxies_create", request(), {"text": "1.2.3.4:8080:u1:p1\nu1:p1@1.2.3.4:8080\nhttp://u1:p1@1.2.3.4:8080\n2.2.2.2:9000\nhttp://2.2.2.2:9000"})
    assert r1["added"] == 2 and r1["duplicates"] == 3 and r1["invalid"] == 0
    proxies = c.repo.proxies(public=True)
    assert [p["name"] for p in proxies] == ["Proxy_1", "Proxy_2"]
    assert proxies[0]["has_auth"] is True and "username" not in proxies[0]
    assert proxies[1]["has_auth"] is False
    await c.api.handle("proxy_delete", request(path={"pid": proxies[0]["id"]}), {})
    r2 = await c.api.handle("proxies_create", request(), {"text": "3.3.3.3:9001"})
    assert r2["added"] == 1
    names = [p["name"] for p in c.repo.proxies(public=True)]
    assert len(names) == len(set(names)) == 2


@pytest.mark.asyncio
async def test_proxy_delete_during_test_does_not_emit_null_and_test_all_continues(context):
    c = context
    p1 = c.repo.insert("proxies", parse_proxy("1.1.1.1:8080"))
    p2 = c.repo.insert("proxies", parse_proxy("2.2.2.2:8080"))
    started = asyncio.Event()
    release = asyncio.Event()

    def slow_factory(**kwargs):
        async def handler(req):
            if "1.1.1.1" in kwargs.get("proxy", ""):
                started.set()
                await release.wait()
            return httpx.Response(200, json={"ip": "203.0.113.9"})
        return httpx.AsyncClient(transport=httpx.MockTransport(handler))

    c.api._proxy_client = slow_factory
    await c.api.handle("proxies_action", request(), {"action": "test_all"})
    await asyncio.wait_for(started.wait(), timeout=2)
    await c.api.handle("proxy_delete", request(path={"pid": p1}), {})
    release.set()
    await asyncio.gather(*c.spawned)
    assert c.repo.proxy(p2, public=True)["status"] == "ok"
    assert all(payload is not None for kind, payload in c.bus.events if kind == "proxy")


@pytest.mark.asyncio
async def test_delete_dead_handles_partial_failure(context):
    c = context
    aid = c.repo.insert("accounts", {"name": "Busy"})
    p_busy = c.repo.insert("proxies", {**parse_proxy("1.1.1.1:8080"), "status": "dead"})
    p_free = c.repo.insert("proxies", {**parse_proxy("2.2.2.2:8080"), "status": "dead"})
    c.repo.update("accounts", aid, proxy_id=p_busy)
    c.providers.fail_close.add(aid)
    with pytest.raises(AppError) as err:
        await c.api.handle("proxies_action", request(), {"action": "delete_dead"})
    assert err.value.code == "partial_delete"
    assert err.value.details["deleted"] == [p_free]
    assert c.repo.proxy(p_free) is None and c.repo.proxy(p_busy) is not None


def test_proxy_config_normalizes_socks5h_for_playwright():
    from gen_mstudio.providers import proxy_config, proxy_httpx_url
    p = parse_proxy("socks5h://u:p@1.2.3.4:1080")
    cfg = proxy_config(p)
    assert cfg["server"] == "socks5://1.2.3.4:1080"
    assert cfg["username"] == "u" and cfg["password"] == "p"
    assert proxy_httpx_url(p) == "socks5h://u:p@1.2.3.4:1080"


@pytest.mark.parametrize("html,expected", [
    ('{"locale":"en_US"}', ("US", "en_US")),
    ('{"locale":"en_US","other":{"locale":"vi_VN"}}', ("VN", "vi_VN")),
    ('{"locale":"en_US","locale":"zh_CN"}', ("CN", "zh_CN")),
    ('<html><body>no locale here</body></html>', ("", "")),
])
def test_parse_meta_region_detects_country_and_locale(html, expected):
    from gen_mstudio.account_api import parse_meta_region
    assert parse_meta_region(html) == expected


@pytest.mark.asyncio
async def test_proxy_test_records_meta_region_and_supports_ipv6(context):
    c = context
    pid = c.repo.insert("proxies", parse_proxy("http://u:p@64.176.212.124:17718"))
    c.repo.set_settings({
        "proxy_test_url": "https://api64.ipify.org?format=json",
        "proxy_meta_probe_url": "https://www.facebook.com/",
    })

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api64.ipify.org":
            return httpx.Response(200, json={"ip": "2001:19f0:5:10e4:aa35:2888:d6a1:94f9"})
        if req.url.host == "www.facebook.com":
            return httpx.Response(200, text='<html>"locale":"en_US","locale":"vi_VN"</html>')
        return httpx.Response(404)

    c.api._proxy_client = lambda **kw: httpx.AsyncClient(transport=httpx.MockTransport(handler))
    res = await c.api.handle("proxy_test", request(path={"pid": pid}), {})
    assert res["ok"] is True
    assert res["ip"] == "2001:19f0:5:10e4:aa35:2888:d6a1:94f9"
    assert res["meta_country"] == "VN"
    assert res["meta_locale"] == "vi_VN"
    pub = c.repo.proxy(pid, public=True)
    assert pub["meta_country"] == "VN"
    assert pub["meta_locale"] == "vi_VN"


@pytest.mark.asyncio
async def test_proxy_test_stays_ok_when_meta_probe_fails(context):
    c = context
    pid = c.repo.insert("proxies", parse_proxy("http://1.2.3.4:8080"))
    c.repo.set_settings({
        "proxy_test_url": "https://api64.ipify.org?format=json",
        "proxy_meta_probe_url": "https://www.facebook.com/",
    })

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api64.ipify.org":
            return httpx.Response(200, json={"ip": "180.149.35.172"})
        return httpx.Response(503)

    c.api._proxy_client = lambda **kw: httpx.AsyncClient(transport=httpx.MockTransport(handler))
    res = await c.api.handle("proxy_test", request(path={"pid": pid}), {})
    assert res["ok"] is True
    assert res["ip"] == "180.149.35.172"
    assert res["meta_country"] == ""
    assert c.repo.proxy(pid, public=True)["status"] == "ok"


