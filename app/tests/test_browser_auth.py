"""Owned Chrome form/mail fixtures only; no live login or mailbox requests."""
import asyncio
import json
from urllib.parse import urlsplit

import pytest

from gen_mstudio.browser_auth import extract_otp, normalize_mailbox_url
from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.providers import BrowserOwner, ProviderHub
from gen_mstudio.storage import Repository


MUSE_LOGIN = '''<!doctype html><html><body>
<input type="email"><input type="password"><button onclick="submit()">Sign in</button>
<script>
function submit(){
 if(document.querySelector('input[type=email]').value!=='owned@example.test'||
 document.querySelector('input[type=password]').value!=='fixture-password')return;
 document.body.innerHTML='Check your email for a verification code <input autocomplete="one-time-code"><button onclick="verify()">Verify</button>';
}
function verify(){if(document.querySelector('input').value==='654321'){
 document.cookie='museSession=verified;path=/';
 document.body.innerHTML='<div data-hatch-composer-root><textarea></textarea></div>';
}}
</script></body></html>'''

MAILBOX = '''<!doctype html><html><body>
<select><option value="example.test">example.test</option></select>
<input placeholder="Username"><button onclick="fetchmail()">Get email</button>
<iframe title="Nội dung email" srcdoc="Verification code: 123456"></iframe>
<script>function fetchmail(){if(document.querySelector('input').value==='owned')
document.querySelector('iframe').srcdoc='Verification code: 654321';}</script>
</body></html>'''


@pytest.fixture
def auth_setup(tmp_path):
    p = paths(tmp_path)
    settings = defaults(p)
    settings.update(app_url="https://muse.fixture/", browser_channel="chrome", browser_visibility="headless",
                    mail_otp_enabled=True, mailbox_url="https://mail.fixture/", mailbox_get_label="Get email",
                    login_timeout=5, mailbox_timeout=1)
    repo = Repository(p["data"], settings)
    aid = repo.insert("accounts", {"name": "Owned login fixture", "email": "owned@example.test", "password": "fixture-password"})
    events = []
    hub = ProviderHub(repo, p, lambda *event: events.append(event))
    yield repo, hub, aid, p, events
    repo.close()


async def controlled_routes(hub, aid, muse=MUSE_LOGIN, mailbox=MAILBOX):
    owner = await hub._browser(aid)
    requested = []

    async def route(request):
        host = urlsplit(request.request.url).hostname
        requested.append(host)
        if host == "muse.fixture":
            await request.fulfill(status=200, content_type="text/html", body=muse)
        elif host == "mail.fixture":
            await request.fulfill(status=200, content_type="text/html", body=mailbox)
        else:
            await request.abort()
            pytest.fail("Fixture attempted a non-fixture host")

    await owner.context.route("**/*", route)
    return owner, requested


def test_mailbox_url_and_fresh_code_contract():
    assert normalize_mailbox_url("HTTPS://Mail.Example.test:443/inbox") == "https://mail.example.test/inbox"
    assert normalize_mailbox_url("") == ""
    assert normalize_mailbox_url("https://[2001:db8::1]/") == "https://[2001:db8::1]/"
    for value in ["http://mail.example.test/", "https://mail.example.test/?token=x", "https://a:b@mail.example.test/", "https://mail.example.test:8443/", "https://mail.example.test/#inbox"]:
        with pytest.raises(AppError) as caught:
            normalize_mailbox_url(value)
        assert caught.value.code == "invalid_mailbox_url"
    assert extract_otp("Old verification code 123456; Your security code 654321", {"123456"}) == "654321"
    assert extract_otp("Verification code 123456", {"123456"}) is None
    assert extract_otp("Mã xác minh: 7890") == "7890"


@pytest.mark.asyncio
@pytest.mark.parametrize("muse,mailbox", [(MUSE_LOGIN, MAILBOX),
    (MUSE_LOGIN.replace('<input type="email">', '<input type="email" value="owned@example.test" style="display:none">'),
     MAILBOX.replace('<button onclick="fetchmail()">Get email</button>', '<a href="#inbox" onclick="fetchmail()">Get email now</a>')),
    (MUSE_LOGIN.replace('<input autocomplete="one-time-code">', '<input inputmode="numeric" maxlength="1">' * 6)
     .replace("document.querySelector('input').value==='654321'", "[...document.querySelectorAll('input')].map(n=>n.value).join('')==='654321'"), MAILBOX)])
async def test_real_browser_opt_in_login_fresh_iframe_otp_and_saved_cookies(auth_setup, muse, mailbox):
    repo, hub, aid, p, events = auth_setup
    try:
        owner, requested = await controlled_routes(hub, aid, muse, mailbox)
        result = await hub.account_action(aid, "login")
        assert result["valid"] and result["automatic"] and result["held"]
        assert result["state"] == "valid"
        assert requested == ["muse.fixture", "mail.fixture"]
        private = repo.account(aid, public=False)
        assert private["cookie_status"] == "ok"
        assert any(x["name"] == "museSession" and x["value"] == "verified" for x in json.loads(private["cookies"]))
        assert len(owner.context.pages) == 1  # Mailbox tab closed after obtaining a fresh code.
        assert not hub.busy_ops
        serialized = json.dumps([events, result, repo.account(aid, public=True)])
        assert all(secret not in serialized for secret in ["654321", "123456", "fixture-password"])
        assert not list(p["logs"].rglob("*.html"))
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_disabled_auto_login_and_missing_password_never_fetch_mail(auth_setup):
    repo, hub, aid, _, _ = auth_setup
    try:
        owner, requested = await controlled_routes(hub, aid)
        repo.set_settings({"mail_otp_enabled": False})
        manual = await hub.account_action(aid, "login")
        assert manual["opened"] and manual["held"] and not manual.get("automatic")
        assert requested == ["muse.fixture"]
        assert await owner.context.pages[0].locator('input[type="email"]').input_value() == ""
        repo.set_settings({"mail_otp_enabled": True})
        repo.update("accounts", aid, password="")
        missing = await hub.account_action(aid, "login")
        assert missing["state"] == "manual_required" and missing["code"] == "login_password_missing"
        assert "mail.fixture" not in requested
        assert repo.account(aid)["cookie_status"] == "unknown"
    finally:
        await hub.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("muse,mailbox,code,tabs", [
    ("<p>Verify you are human</p>", MAILBOX, "manual_auth_challenge", 1),
    (MUSE_LOGIN, MAILBOX.replace("<button onclick=\"fetchmail()\">Get email</button>", ""), "mailbox_button_missing", 2),
    (MUSE_LOGIN, MAILBOX.replace("Verification code: 654321", "Verification code: 123456"), "mailbox_otp_timeout", 2),
])
async def test_login_retains_owned_tabs_for_manual_challenge_or_mailbox_failure(auth_setup, muse, mailbox, code, tabs):
    repo, hub, aid, _, events = auth_setup
    try:
        owner, requested = await controlled_routes(hub, aid, muse, mailbox)
        result = await asyncio.wait_for(hub.account_action(aid, "login"), 5)
        assert result["state"] == "manual_required" and result["code"] == code and result["held"]
        assert not result["valid"] and repo.account(aid)["cookie_status"] == "unknown"
        assert len(owner.context.pages) == tabs
        assert hub.held_accounts == [aid] and not hub.busy_ops
        assert all(secret not in json.dumps([result, events]) for secret in ["654321", "123456", "fixture-password"])
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_login_cancellation_closes_mailbox_and_keeps_manual_profile_owned(auth_setup):
    repo, hub, aid, _, _ = auth_setup
    repo.set_settings({"mailbox_timeout": 30, "login_timeout": 40})
    owner, requested = await controlled_routes(hub, aid, mailbox=MAILBOX.replace("Verification code: 654321", "Verification code: 123456"))
    task = asyncio.create_task(hub.account_action(aid, "login"))
    try:
        for _ in range(150):
            if "mail.fixture" in requested:
                await asyncio.sleep(.2)
                break
            await asyncio.sleep(.02)
        else:
            pytest.fail("Mailbox stage did not start")
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await asyncio.wait_for(task, 2)
        assert len(owner.context.pages) == 1 and hub.open_browsers == [aid]
        assert hub.held_accounts == [aid] and not hub.busy_ops
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await hub.close()


@pytest.mark.asyncio
async def test_real_browser_interaction_navigation_and_idle_context_close(auth_setup):
    repo, hub, aid, _, _ = auth_setup
    try:
        owner, _ = await controlled_routes(hub, aid, muse="<button>Interact</button>")
        owner.last_interaction = 0
        page = owner.context.pages[0]
        await page.goto("https://muse.fixture/")
        assert owner.last_interaction > 0
        owner.last_interaction = 0
        await page.get_by_role("button", name="Interact").click()
        for _ in range(30):
            if owner.last_interaction > 0:
                break
            await asyncio.sleep(.01)
        assert owner.last_interaction > 0
        repo.set_settings({"close_idle_minutes": 1})
        released = []
        hub.on_hold_release = released.append
        owner.last_used = 0
        await hub._maintenance_tick(now=61)
        assert not hub.open_browsers and not owner.context.pages
        assert released == [aid]
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_idle_and_hold_lifecycle_busy_exclusion_settings_retry_and_shutdown(auth_setup):
    repo, hub, aid, p, events = auth_setup

    class Context:
        def __init__(self, failures=0):
            self.calls, self.failures = 0, failures

        async def close(self):
            self.calls += 1
            if self.failures:
                self.failures -= 1
                raise RuntimeError("Controlled close failure")

    context = Context(1)
    owner = BrowserOwner(aid, context, p["profiles"] / str(aid), held=True, last_used=0, last_interaction=0)
    hub._owners[aid] = owner
    released = []
    hub.on_hold_release = lambda aid: released.append((aid, list(hub.held_accounts)))
    pending = False
    hub.pending_work = lambda: pending
    repo.set_settings({"close_idle_minutes": 1, "hold_release_minutes": 2})
    try:
        await hub._maintenance_tick(now=121)
        assert owner.held and not released and context.calls == 0
        pending = True
        owner.active = 1
        await hub._maintenance_tick(now=121)
        assert owner.held and not released
        owner.active = 0
        hub.busy_ops[aid] = "login"
        await hub._maintenance_tick(now=121)
        assert owner.held and not released
        hub.busy_ops.clear()
        owner.last_interaction = 100
        await hub._maintenance_tick(now=121)
        assert owner.held and not released
        await hub._maintenance_tick(now=221)
        assert not owner.held and released == [(aid, [])] and owner.last_used == 221
        await hub._maintenance_tick(now=282)
        assert hub.open_browsers == [aid] and context.calls == 1  # Failed close keeps owner for retry.
        await hub._maintenance_tick(now=283)
        assert not hub.open_browsers and context.calls == 2
        assert released == [(aid, []), (aid, [])]
        hub._owners[aid] = owner
        owner.held, owner.last_used, owner.last_interaction = True, 0, 0
        repo.set_settings({"close_idle_minutes": 0, "hold_release_minutes": 0})
        await hub._maintenance_tick(now=100000)
        assert owner.held and context.calls == 2 and released == [(aid, []), (aid, [])]
        await hub.start()
        worker = hub._maintenance_task
        await hub.start()
        assert hub._maintenance_task is worker
        await hub.close()
        assert worker.done() and hub._maintenance_task is None and not hub.open_browsers
        assert context.calls == 3
        assert any("Controlled close failure" in json.dumps(e) for e in events)
    finally:
        await hub.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_url", ["", "https://inbox.Gen-Mstudio.com/", "https://inbox.gen-mstudio.com/inbox"])
async def test_legacy_placeholder_or_empty_mailbox_url_fails_fast_to_manual(auth_setup, bad_url):
    repo, hub, aid, _, _ = auth_setup
    repo.set_settings({"mail_otp_enabled": True, "mailbox_url": bad_url})
    try:
        owner, requested = await controlled_routes(hub, aid)
        result = await hub.account_action(aid, "login")
        assert result["state"] == "manual_required"
        assert result["code"] == "mailbox_not_configured"
        assert result["held"] is True
        assert requested == ["muse.fixture"]
    finally:
        await hub.close()
