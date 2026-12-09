"""Opt-in login in an owned profile; mailbox text and codes never leave this module.

Mailbox URL validation, address/domain input, labelled fetch, iframe text and
fresh-code exclusion follow recovered mailbox_otp contracts. Native Muse login
bodies were unavailable; the form driver below is an independent implementation.
"""
from __future__ import annotations

import asyncio
import contextlib
import math
import re
import time
from urllib.parse import urlsplit, urlunsplit

from .errors import AppError, require


CONTEXT_CODE = re.compile(r"(?:otp|one[- ]time|verification|security|confirm|verify|code|m[aã]\s*x[aá]c\s*minh)[^0-9]{0,120}(?<![0-9])([0-9]{4,8})(?![0-9])", re.I)
ANY_CODE = re.compile(r"(?<![0-9])([0-9]{6})(?![0-9])")


def normalize_mailbox_url(value):
    raw = str(value or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlsplit(raw)
        require(parsed.scheme.lower() == "https" and parsed.hostname and not parsed.username and not parsed.password,
                "URL hộp thư phải là HTTPS và không chứa tài khoản/mật khẩu", "invalid_mailbox_url")
        require(parsed.port in (None, 443) and not parsed.query and not parsed.fragment,
                "URL hộp thư chỉ dùng cổng HTTPS mặc định và không có query/fragment", "invalid_mailbox_url")
        host = parsed.hostname.lower().rstrip(".")
        return urlunsplit(("https", f"[{host}]" if ":" in host else host, parsed.path or "/", "", ""))
    except ValueError as exc:
        raise AppError("URL hộp thư không hợp lệ", "invalid_mailbox_url") from exc


def extract_otp(text, seen=None):
    blocked = set(seen or ())
    body = re.sub(r"\s+", " ", str(text or ""))
    for code in reversed(CONTEXT_CODE.findall(body)):
        if code not in blocked:
            return code
    for code in reversed(ANY_CODE.findall(body)):
        if code not in blocked:
            return code
    return None


async def first_visible(page, selector):
    nodes = page.locator(selector)
    for index in range(await nodes.count()):
        node = nodes.nth(index)
        if await node.is_visible() and await node.is_enabled():
            return node
    return None


async def mailbox_text(page, selector="body"):
    parts = []
    node = await first_visible(page, selector)
    if node is not None:
        parts.append(await node.inner_text(timeout=2000))
    for frame in page.frames:
        if frame == page.main_frame:
            continue
        with contextlib.suppress(Exception):
            element = await frame.frame_element()
            if await element.is_visible():
                parts.append(await frame.locator("body").inner_text(timeout=2000))
    return "\n".join(parts)


async def fill_mailbox_address(page, email, selectors):
    local, _, domain = email.rpartition("@")
    domain_selected = False
    select = await first_visible(page, selectors.get("mailboxDomain", "select"))
    if select is not None:
        for option in await select.locator("option").all():
            value = await option.get_attribute("value") or ""
            text = await option.inner_text()
            if domain.casefold() in {value.strip().casefold(), text.strip().casefold()}:
                await select.select_option(value=value)
                domain_selected = True
                break
    field = await first_visible(page, selectors.get("mailboxEmail", 'input[type="email"], input[name*="email" i], input[autocomplete="email"], input[placeholder*="email" i], input[placeholder*="username" i], input[placeholder*="tên tài khoản" i]'))
    if field is None:
        plain = page.locator('input[type="text"], input:not([type])')
        visible = [plain.nth(i) for i in range(await plain.count()) if await plain.nth(i).is_visible()]
        if len(visible) == 1:
            field = visible[0]
    require(field is not None, "Không tìm thấy ô địa chỉ hộp thư; mở hộp thư hoặc cấu hình selector mailboxEmail", "mailbox_email_missing", 409)
    placeholder = (await field.get_attribute("placeholder") or "").casefold()
    value = local if domain_selected and ("username" in placeholder or "tên tài khoản" in placeholder or await field.get_attribute("type") != "email") else email
    await field.fill(value, timeout=5000)


def bounded_timeout(settings, key, default):
    try:
        value = float(settings.get(key) or default)
        require(math.isfinite(value) and 1 <= value <= 300, "Thời gian chờ đăng nhập/hộp thư phải từ 1 đến 300 giây", "invalid_auth_timeout")
        return value
    except (TypeError, ValueError) as exc:
        raise AppError("Thời gian chờ đăng nhập/hộp thư không hợp lệ", "invalid_auth_timeout") from exc


async def fetch_otp(context, email, settings, selectors):
    url = normalize_mailbox_url(settings.get("mailbox_url"))
    host = (urlsplit(url).hostname or "").lower() if url else ""
    require(url and host != "inbox.gen-mstudio.com",
            "Chưa cấu hình URL hộp thư OTP thật trong Cài đặt; hãy nhập mã thủ công trong cửa sổ tài khoản",
            "mailbox_not_configured", 409)
    page = await context.new_page()
    complete = False
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=45000)
        await fill_mailbox_address(page, email, selectors)
        before = await mailbox_text(page, selectors.get("mailboxMessage", "body"))
        seen = set(CONTEXT_CODE.findall(before)) | set(ANY_CODE.findall(before))
        label = str(settings.get("mailbox_get_label") or "").strip()
        require(label, "Chưa cấu hình tên nút lấy thư", "mailbox_button_missing", 409)
        if selectors.get("mailboxGetButton"):
            button = await first_visible(page, selectors["mailboxGetButton"])
        else:
            names = [label]
            if label.casefold() in {"kiểm tra thư", "get email"}:
                names += ["Get email", "Kiểm tra thư", "Check mail", "Check email"]
            buttons = page.locator('button, a, input[type="button"], input[type="submit"], [role="button"]')
            button = None
            for index in range(await buttons.count()):
                item = buttons.nth(index)
                if not await item.is_visible() or not await item.is_enabled():
                    continue
                text = " ".join([await item.inner_text(), await item.get_attribute("value") or "",
                                 await item.get_attribute("aria-label") or "", await item.get_attribute("title") or ""]).casefold()
                if any(name.casefold() in text for name in names):
                    button = item
                    break
        require(button is not None, "Không tìm thấy nút lấy thư; mở hộp thư hoặc sửa tên nút/selector mailboxGetButton", "mailbox_button_missing", 409)
        await button.click(timeout=5000)
        deadline = time.monotonic() + bounded_timeout(settings, "mailbox_timeout", 90)
        while time.monotonic() < deadline:
            code = extract_otp(await mailbox_text(page, selectors.get("mailboxMessage", "body")), seen)
            if code:
                complete = True
                return code
            await asyncio.sleep(.3)
        raise AppError("Hộp thư chưa xuất hiện mã mới; nhập mã thủ công trong cửa sổ tài khoản", "mailbox_otp_timeout", 409)
    except asyncio.CancelledError:
        complete = True
        raise
    finally:
        # On a recoverable mailbox failure retain its owned tab for manual use.
        if complete:
            await page.close()


async def submit_login(page, selectors, *, otp=False):
    custom = selectors.get("loginOtpSubmit" if otp else "loginSubmit")
    if custom:
        button = await first_visible(page, custom)
    else:
        names = r"^(next|verify|confirm|continue|submit|xác minh|xác nhận|tiếp tục)$" if otp else r"^(continue|next|sign in|log in|login|send code|đăng nhập|tiếp tục|gửi mã)$"
        # Prefer a submit/Continue/Next button inside a form when multiple landing-page "Log in" buttons exist (e.g. muse.ai).
        button = None
        if not otp:
            preferred = page.get_by_role("button", name=re.compile(r"^(continue|next|send code|tiếp tục|gửi mã)$", re.I))
            pref_vis = [preferred.nth(i) for i in range(await preferred.count()) if await preferred.nth(i).is_visible() and await preferred.nth(i).is_enabled()]
            if pref_vis:
                button = pref_vis[0]
        if button is None:
            nodes = page.get_by_role("button", name=re.compile(names, re.I))
            visible = [nodes.nth(i) for i in range(await nodes.count()) if await nodes.nth(i).is_visible() and await nodes.nth(i).is_enabled()]
            if len(visible) > 1 and not otp:
                form_btns = page.locator("form").get_by_role("button", name=re.compile(names, re.I))
                form_vis = [form_btns.nth(i) for i in range(await form_btns.count()) if await form_btns.nth(i).is_visible() and await form_btns.nth(i).is_enabled()]
                button = form_vis[0] if form_vis else visible[0]
            else:
                require(len(visible) <= 1, "Có nhiều nút đăng nhập; cấu hình selector loginSubmit/loginOtpSubmit", "login_submit_ambiguous", 409)
                button = visible[0] if visible else None
    require(button is not None, "Không tìm thấy nút đăng nhập; nhập thủ công hoặc cấu hình selector loginSubmit/loginOtpSubmit", "login_submit_missing", 409)
    await button.click(timeout=5000)


async def login(page, context, account, settings, selectors):
    """Return only readiness facts; never return codes, credentials or mailbox text."""
    async def flow():
        with contextlib.suppress(Exception):
            await page.wait_for_load_state("networkidle", timeout=8000)
        email = str(account.get("email") or "").strip()
        email_sent = password_sent = otp_sent = started = False
        hydrate_ticks = 0
        while True:
            editor = await first_visible(page, selectors["editor"])
            if editor is not None:
                return {"state": "valid", "valid": True, "automatic": True}
            challenge = await first_visible(page, selectors.get("loginChallenge", 'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], [data-sitekey]'))
            human = page.get_by_text(re.compile(r"verify (?:that )?you are human|complete the captcha|xác minh bạn là người", re.I))
            if challenge is not None or any([await human.nth(i).is_visible() for i in range(await human.count())]):
                raise AppError("Cần hoàn thành CAPTCHA/xác minh thủ công trong cửa sổ tài khoản", "manual_auth_challenge", 409)
            otp_selector = selectors.get("loginOtp", 'input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="code" i], input[inputmode="numeric"][maxlength="6"], input[inputmode="numeric"][maxlength="1"]')
            otp = await first_visible(page, otp_selector)
            if otp is not None and not otp_sent:
                require(email and "@" in email, "Tài khoản chưa có email để lấy mã", "login_email_missing", 409)
                instructions = await page.locator("body").inner_text(timeout=2000)
                require(selectors.get("loginOtp") or re.search(r"(?:check|sent|send|your|vào|tới|kiểm tra|gửi).{0,80}(?:email|e-mail|hộp thư|@)|(?:email|hộp thư).{0,80}(?:code|mã)", instructions, re.I),
                        "Chưa xác định đây là mã gửi qua email; nhập xác minh thủ công hoặc cấu hình selector loginOtp", "manual_auth_challenge", 409)
                code = await fetch_otp(context, email, settings, selectors)
                nodes = page.locator(otp_selector)
                visible = [nodes.nth(i) for i in range(await nodes.count()) if await nodes.nth(i).is_visible()]
                if len(visible) == 1:
                    await visible[0].fill(code, timeout=5000)
                else:
                    require(len(visible) == len(code), "Số ô nhập mã không khớp; nhập mã thủ công", "otp_input_mismatch", 409)
                    for field, digit in zip(visible, code):
                        await field.fill(digit, timeout=5000)
                code = None
                otp_sent = True
                await submit_login(page, selectors, otp=True)
            elif not email_sent:
                field = await first_visible(page, selectors.get("loginEmail", 'input[type="email"], input[autocomplete~="username"], input[placeholder*="email" i], input[aria-label*="email" i]'))
                if field is not None:
                    require(email and "@" in email, "Tài khoản chưa có email; nhập email rồi thử lại", "login_email_missing", 409)
                    await field.click(timeout=5000)
                    await field.fill("", timeout=5000)
                    await field.type(email, delay=20, timeout=10000)
                    await asyncio.sleep(.3)
                    password = await first_visible(page, selectors.get("loginPassword", 'input[type="password"]'))
                    if password is not None:
                        require(account.get("password"), "Tài khoản chưa có mật khẩu; nhập thủ công hoặc lưu mật khẩu", "login_password_missing", 409)
                        await password.fill(str(account["password"]), timeout=5000)
                        password_sent = True
                    email_sent = True
                    await submit_login(page, selectors)
                else:
                    password = await first_visible(page, selectors.get("loginPassword", 'input[type="password"]'))
                    if password is not None:
                        require(account.get("password"), "Tài khoản chưa có mật khẩu; nhập thủ công hoặc lưu mật khẩu", "login_password_missing", 409)
                        await password.fill(str(account["password"]), timeout=5000)
                        email_sent = password_sent = True
                        await submit_login(page, selectors)
                    elif not started:
                        hydrate_ticks += 1
                        if hydrate_ticks >= 10:
                            # A visible explicit sign-in button may open the login form.
                            await submit_login(page, selectors)
                            started = True
            elif not password_sent:
                field = await first_visible(page, selectors.get("loginPassword", 'input[type="password"]'))
                if field is not None:
                    require(account.get("password"), "Tài khoản chưa có mật khẩu; nhập thủ công hoặc lưu mật khẩu", "login_password_missing", 409)
                    await field.fill(str(account["password"]), timeout=5000)
                    password_sent = True
                    await submit_login(page, selectors)
            await asyncio.sleep(.2)

    try:
        return await asyncio.wait_for(flow(), bounded_timeout(settings, "login_timeout", 120))
    except TimeoutError as exc:
        raise AppError("Chưa đăng nhập thành công trong thời gian chờ; tiếp tục trong cửa sổ tài khoản", "login_timeout", 409) from exc
    except (AppError, asyncio.CancelledError):
        raise
    except Exception as exc:
        # Playwright error text can include a filled value. Do not propagate it.
        raise AppError("Không hoàn tất được form đăng nhập; tiếp tục thủ công hoặc cập nhật selectors", "login_form_failed", 409) from exc
