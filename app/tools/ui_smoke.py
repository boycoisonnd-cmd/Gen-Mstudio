"""Exercise recovered UI against the actual local server, without paid operations."""
import asyncio
import json
import os
from pathlib import Path

from playwright.async_api import async_playwright

BASE = os.environ.get('GEN_MSTUDIO_TEST_URL', 'http://127.0.0.1:8790')


async def main():
    output = Path(__file__).resolve().parents[2] / "verification"
    output.mkdir(exist_ok=True)
    errors, responses = [], []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="chrome", headless=True)
        page = await browser.new_page(viewport={"width": 1440, "height": 1000})
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("response", lambda response: responses.append({"url": response.url, "status": response.status}) if response.status >= 400 else None)
        # Explicit test fixture only; never alters the production Market adapter.
        await page.route("**/api/market*", lambda route: route.fulfill(json={"ok": True, "data": {"items": [], "user": None, "owned": 0, "usable": 0, "loaded": True, "library_at": None, "stale": False}}))
        await page.goto(BASE, wait_until="domcontentloaded")
        state = await (await page.request.get(BASE + '/api/state')).json()
        assert not state['data']['accounts'], 'Use a fresh verification data directory'
        await page.locator(".nav[data-page=settings]").wait_for()
        await page.wait_for_timeout(1000)
        while await page.locator('.modal-bg').count():
            print("Startup modal:", await page.locator('.modal-bg').last.inner_text(), flush=True)
            await page.locator('.modal-bg').last.get_by_role('button', name='Đóng', exact=True).last.click()
        panels = []
        created = {}
        for kind, payload in [
            ("srt", {"name": "Local SRT", "srt": "1\n00:00:00,000 --> 00:00:02,000\nXin chào"}),
            ("film", {"name": "Local Film", "settings": {"idea": "Một chuyến đi"}}),
            ("aff", {"name": "Local Aff", "product": {"title": "Bình nước", "photos": []}}),
            ("series", {"name": "Local Series", "settings": {"idea": "Hành trình", "episodes": 2}}),
        ]:
            response = await page.request.post(BASE + "/api/" + kind, data=payload, headers={"X-Muse-Request": "1"})
            result = await response.json()
            assert result.get("ok"), result
            created[kind] = result["data"]["id"]
        for name in ["studio", "library", "srt", "film", "aff", "dub", "styles", "settings"]:
            await page.locator(f'.nav[data-page="{name}"]').click()
            await page.wait_for_timeout(450)
            await page.screenshot(path=str(output / f"ui-{name}.png"), full_page=True)
            panels.append({"name": name, "visible": await page.locator(f'#page-{name}').is_visible(), "text": (await page.locator("body").inner_text())[-300:]})
            layout = await page.evaluate('({width:innerWidth, document:document.documentElement.scrollWidth})')
            assert layout['document'] <= layout['width'], (name, layout)
            if name == "settings":
                await page.locator('#settingsNav [data-stab="accounts"]').click()
                await page.wait_for_timeout(300)
                await page.screenshot(path=str(output / 'ui-accounts.png'), full_page=True)
                acc_visible = await page.locator('#settingsPaneAccounts').is_visible() and await page.locator('#accPaneAccounts').is_visible()
                panels.append({"name": "accounts", "visible": acc_visible, "text": (await page.locator("body").inner_text())[-300:]})
                layout = await page.evaluate('({width:innerWidth, document:document.documentElement.scrollWidth})')
                assert layout['document'] <= layout['width'], ('accounts', layout)
                await page.locator('#accSubTabs [data-subtab="proxies"]').click()
                await page.wait_for_timeout(300)
                await page.screenshot(path=str(output / 'ui-proxies.png'), full_page=True)
                panels.append({"name": "proxies", "visible": await page.locator('#accPaneProxies').is_visible(), "text": (await page.locator("body").inner_text())[-300:]})
                layout = await page.evaluate('({width:innerWidth, document:document.documentElement.scrollWidth})')
                assert layout['document'] <= layout['width'], ('proxies', layout)
                await page.locator('#accSubTabs [data-subtab="accounts"]').click()
                await page.wait_for_timeout(200)
                await page.locator('#settingsNav [data-stab="codex"]').click()
                await page.wait_for_timeout(350)
                await page.screenshot(path=str(output / 'ui-codex.png'), full_page=True)
                panels.append({"name": "codex", "visible": await page.locator('#settingsPaneCodex').is_visible(), "text": (await page.locator("body").inner_text())[-300:]})
                layout = await page.evaluate('({width:innerWidth, document:document.documentElement.scrollWidth})')
                assert layout['document'] <= layout['width'], ('codex', layout)
            detail_attr = {"srt": "sv", "film": "fm", "aff": "af"}.get(name)
            if detail_attr:
                await page.locator(f'[data-{detail_attr}="{created[name]}"]').click()
                await page.wait_for_timeout(300)
                await page.screenshot(path=str(output / f"ui-{name}-detail.png"), full_page=True)
            if name == "film":
                await page.locator('#fmKind [data-k="series"]').click()
                await page.locator(f'[data-sr="{created["series"]}"]').click()
                await page.wait_for_timeout(300)
                await page.screenshot(path=str(output / 'ui-series-detail.png'), full_page=True)
                await page.locator('#fmKind [data-k="film"]').click()
        layout = await page.evaluate('({width:innerWidth, document:document.documentElement.scrollWidth})')
        assert layout['document'] <= layout['width'], layout
        state = await (await page.request.get(BASE + '/api/state')).json()
        assert not state['data']['accounts'], "Use an empty verification data directory; never run this fixture with real accounts"
        await page.request.post(f'{BASE}/api/srt/{created["srt"]}/run', data={"action": "plan"}, headers={"X-Muse-Request": "1"})
        for _ in range(40):
            offline = await (await page.request.get(f'{BASE}/api/srt/{created["srt"]}')).json()
            if offline['data']['status'] == 'error':
                break
            await page.wait_for_timeout(50)
        assert offline['data']['error']['code'] == 'account_required'
        await page.wait_for_timeout(200)
        await browser.close()
    report = {"panels": panels, "javascript_errors": errors, "http_errors": responses, "market_fixture": True,
              "missing_account_error_and_sse_log_handled": True, 'layout': layout}
    (output / "ui-smoke.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if errors or responses or not all(p["visible"] for p in panels):
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
