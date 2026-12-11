"""Controlled DOM/HTTP fixtures verify the replacement driver; never real Muse."""
import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import threading
import time
import wave
import shutil
import subprocess
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from PIL import Image

from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.integrations import Integrations
from gen_mstudio.providers import BrowserOwner, MusePage, ProviderHub, proxy_config
from gen_mstudio.storage import Repository


@pytest.mark.asyncio
async def test_failed_browser_close_retains_owner_and_attempts_other_cleanup(tmp_path):
    p = paths(tmp_path)
    repo = Repository(p["data"], defaults(p))
    aid = repo.insert("accounts", {"name": "Retried cleanup"})
    second_id = repo.insert("accounts", {"name": "Successful cleanup"})
    hub = ProviderHub(repo, p, lambda *_: None)
    await hub.integrations.close()

    class Resource:
        def __init__(self, failures=0):
            self.calls, self.failures = 0, failures

        async def close(self):
            self.calls += 1
            if self.failures:
                self.failures -= 1
                raise RuntimeError("controlled cleanup failure")

        async def stop(self):
            await self.close()

    failed, succeeded = Resource(1), Resource()
    media, integrations, driver = Resource(1), Resource(), Resource()
    hub.media, hub.integrations, hub._playwright = media, integrations, driver
    hub._owners[aid] = BrowserOwner(aid, failed, p["profiles"] / str(aid))
    hub._owners[second_id] = BrowserOwner(second_id, succeeded, p["profiles"] / str(second_id))
    try:
        with pytest.raises(AppError) as caught:
            await hub.close()
        assert caught.value.code == "cleanup_failed"
        assert [x["resource"] for x in caught.value.details["failures"]] == ["browser", "media"]
        assert hub.open_browsers == [aid]
        assert hub._owners[aid].context is failed
        assert (failed.calls, succeeded.calls, media.calls, integrations.calls, driver.calls) == (1, 1, 1, 1, 0)
        assert await hub.account_action(aid, "close") == {"closed": True}
        assert not hub.open_browsers  # Works even when context emits no close event.
        await hub.close()
        assert hub._playwright is None
        assert (failed.calls, succeeded.calls, media.calls, integrations.calls, driver.calls) == (2, 1, 2, 2, 1)
    finally:
        await hub.close()
        repo.close()


@pytest.fixture
def browser_fixture(tmp_path):
    buffer = io.BytesIO()
    Image.new("RGB", (192, 128), "green").save(buffer, format="PNG")
    png = buffer.getvalue()
    audio_buffer = io.BytesIO()
    with wave.open(audio_buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        writer.writeframes(b"\x00\x00" * 3200)
    wav = audio_buffer.getvalue()
    if not shutil.which("ffmpeg"):
        pytest.skip("FFmpeg required for verified browser video-download fixture")
    video_file = tmp_path / "fixture-video.mp4"
    subprocess.run([shutil.which("ffmpeg"), "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                    "color=c=blue:s=192x128:r=10:d=0.3", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", str(video_file)],
                   check=True, timeout=10, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    video = video_file.read_bytes()
    html = b'''<!doctype html><html><body>
    <div data-message-item data-message-role="assistant">Old reply<img src="/old.png" width="192" height="128"></div>
    <div data-hatch-composer-root><textarea></textarea><input type="file" multiple><button>Send</button></div>
    <button id="outside-approval" onclick="fetch('/outside-approval-clicked')">Approve</button>
    <div data-hatch-composer-approval-stack></div>
    <script>
    document.querySelector('button').onclick=()=>{
      const text=document.querySelector('textarea').value;
      fetch('/record?'+new URLSearchParams({text,files:[...document.querySelector('input').files].map(f=>f.name).join('|')}));
      const stop=document.createElement('button'); stop.dataset.testid='hatch-composer-stop-button';
      stop.textContent='Stop'; document.body.append(stop);
      if(text==='never'||text.includes('never keyframe')) return;
      if(text.includes('approval fixture')) {
        const button=document.createElement('button');button.textContent='Approve';
        document.querySelector('[data-hatch-composer-approval-stack]').append(button);
        button.onclick=()=>{const out=document.createElement('div');out.dataset.messageItem='';out.dataset.messageRole='assistant';
          const image=new Image();image.src='/result.png';out.append(image);document.body.append(out);button.remove();stop.remove()};return;
      }
      setTimeout(()=>{const out=document.createElement('div');out.dataset.messageItem='';out.dataset.messageRole='assistant';
        out.textContent='Fixture answer: '+text;
        if(text.includes('clarification fixture')) out.textContent='Would you like a blue or green scene?';
        if(text.includes('refusal fixture')) out.textContent='I cannot create this request under our policies.';
        if(text.startsWith('Please create the requested')) {const image=new Image();image.src='/result.png';out.append(image)}
        if(text.includes('image')&&!text.includes('clarification fixture')&&!text.includes('refusal fixture')) {const image=new Image();image.src='/result.png';out.append(image)}
        if(text.includes('background music')) {const audio=document.createElement('audio');audio.src='/audio.wav';out.append(audio)}
        if(text.includes('Create a video')) {const download=document.createElement('button');download.textContent='Download video';download.onclick=()=>{location.href='/video.mp4'};out.append(download)}
        document.body.append(out);stop.remove()},100);
    };
    </script></body></html>'''
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            content, kind = (html, "text/html") if self.path == "/" else (wav, "audio/wav") if self.path == "/audio.wav" else (video, "video/mp4") if self.path == "/video.mp4" else (png, "image/png")
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(content)))
            if self.path == "/video.mp4":
                self.send_header("Content-Disposition", 'attachment; filename="fixture-video.mp4"')
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/", requests
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)


@pytest.fixture
def provider_setup(tmp_path, browser_fixture):
    p = paths(tmp_path)
    d = defaults(p)
    d.update(app_url=browser_fixture[0], browser_channel="chrome", browser_visibility="headless", image_timeout=10)
    repo = Repository(p["data"], d)
    aid = repo.insert("accounts", {"name": "Fixture only", "enabled": 1})
    events = []
    hub = ProviderHub(repo, p, lambda kind, data: events.append((kind, data)))
    yield repo, hub, aid, p
    repo.close()


@pytest.mark.asyncio
async def test_real_browser_text_and_new_media_download(provider_setup, browser_fixture):
    repo, hub, aid, p = provider_setup
    try:
        text = await hub.ask(aid, "hello")
        assert text == "Fixture answer: hello"
        result = await hub.generate(aid, "a green image", "image", [], "16:9", 1, p["output"], asyncio.Event())
        assert len(result) == 1 and Path(result[0]["path"]).is_file()
        with Image.open(result[0]["path"]) as image:
            assert image.size == (192, 128)
            assert image.getpixel((0, 0)) == (0, 128, 0)
        assert result[0]["source_url"].endswith("/result.png")
        music = await hub.generate(aid, "quiet background", "audio", [], "16:9", 1, p["audio"], asyncio.Event())
        assert music[0]["kind"] == "audio" and music[0]["duration"] > 0
        assert Path(music[0]["path"]).read_bytes().startswith(b"RIFF")
        video = await hub.generate(aid, "blue scene", "video", [], "16:9", 1, p["output"], asyncio.Event())
        assert video[0]["video"] and video[0]["duration"] > 0
        assert video[0]["source_url"].endswith("/video.mp4")
        assert hub.open_browsers == [aid]
        assert hub._owners[aid].active == 0
        assert not hub._owners[aid].pages
        assert repo.account(aid, public=False)["profile_path"].startswith(str(p["profiles"]))
        page = await hub._owners[aid].context.new_page()
        mp = MusePage(page, hub._owners[aid].context, repo.settings(), p)
        await page.set_content("<div>Usage: 25% used</div>")
        quota = await mp.read_quota()
        assert quota["percent"] == 25 and quota["known"]
        await page.set_content("<div>Quota 25%</div>")
        quota = await mp.read_quota()
        assert quota["percent"] is None and not quota["known"]
        await page.close()
    finally:
        await hub.close()
    assert hub.open_browsers == []


@pytest.mark.asyncio
async def test_browser_wait_cancel_releases_page_and_preserves_context(provider_setup):
    _, hub, aid, _ = provider_setup
    cancel = asyncio.Event()
    task = asyncio.create_task(hub.ask(aid, "never", cancel=cancel))
    try:
        for _ in range(100):
            owner = hub._owners.get(aid)
            if owner and owner.active:
                await asyncio.sleep(.5)
                break
            await asyncio.sleep(.05)
        cancel.set()
        with pytest.raises(AppError) as caught:
            await asyncio.wait_for(task, 10)
        assert caught.value.code == "cancelled"
        assert hub._owners[aid].active == 0
        assert not hub._owners[aid].pages
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await hub.close()


@pytest.mark.asyncio
async def test_staged_video_keyframe_uses_recovered_templates_and_saves_frame(provider_setup, browser_fixture):
    repo, hub, aid, p = provider_setup
    refs = [p["data"] / "reference-one.png", p["data"] / "reference-two.png"]
    for file in refs:
        Image.new("RGB", (192, 128), "blue").save(file)
    repo.set_settings({"video_keyframe": "auto"})
    try:
        result = await hub.generate(aid, "Two characters walking", "video", [str(x) for x in refs], "16:9", 1, p["output"], asyncio.Event())
        sends = [parse_qs(urlsplit(x).query) for x in browser_fixture[1] if x.startswith("/record?")]
        assert len(sends) == 2
        assert "opening frame" in sends[0]["text"][0]
        assert sends[0]["files"] == ["reference-one.png|reference-two.png"]
        assert "Animate this exact image" in sends[1]["text"][0]
        assert sends[1]["files"] == ["opening-frame.png"]
        assert result[0]["video"] and Path(result[0]["keyframe_path"]).name.endswith("_khung_dau.png")
        with Image.open(result[0]["keyframe_path"]) as frame:
            assert frame.size == (192, 128)
        before = len(sends)
        direct = await hub.generate(aid, "One character walking", "video", [str(refs[0])], "16:9", 1, p["output"], asyncio.Event())
        sends = [parse_qs(urlsplit(x).query) for x in browser_fixture[1] if x.startswith("/record?")]
        assert len(sends) == before + 1 and "keyframe_path" not in direct[0]
        repo.set_settings({"video_keyframe": "always"})
        always = await hub.generate(aid, "A landscape without references", "video", [], "16:9", 1, p["output"], asyncio.Event())
        sends = [parse_qs(urlsplit(x).query) for x in browser_fixture[1] if x.startswith("/record?")]
        assert len(sends) == before + 3 and Path(always[0]["keyframe_path"]).is_file()
        assert repo.account(aid, public=True)["usage"]["h24"] == {"video": 3, "image": 2}
        assert "files" not in sends[-2] and sends[-1]["files"] == ["opening-frame.png"]
        assert not list(p["data"].glob(".keyframe-*"))
        assert hub.active_generations == {"total": 0, "accounts": {}}
        assert hub._owners[aid].active == 0 and not hub._owners[aid].pages
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_generation_admission_shared_limits_refresh_and_cancelled_waiter(tmp_path):
    p = paths(tmp_path)
    repo = Repository(p["data"], defaults(p))
    repo.set_settings({"total_threads": 2, "concurrent_accounts": 2})
    aid = repo.insert("accounts", {"name": "one", "img_threads": 1, "vid_threads": 1})
    bid = repo.insert("accounts", {"name": "two", "img_threads": 1, "vid_threads": 1})
    hub = ProviderHub(repo, p, lambda *_: None)
    entered, release = [], asyncio.Event()

    async def controlled_generation(account_id, prompt, kind, *args):
        entered.append((account_id, prompt, kind))
        await release.wait()
        return []

    hub._generate = controlled_generation
    tasks = []

    def start(account_id, prompt, kind, cancel=None):
        task = asyncio.create_task(hub.generate(account_id, prompt, kind, [], "16:9", 1, p["output"], cancel or asyncio.Event()))
        tasks.append(task)
        return task

    async def until(predicate):
        for _ in range(100):
            if predicate():
                return
            await asyncio.sleep(.01)
        pytest.fail("Admission state did not converge")

    try:
        start(aid, "first producer", "image")
        await until(lambda: len(entered) == 1)
        cancel = asyncio.Event()
        queued = start(aid, "second producer same image slot", "image", cancel)
        start(bid, "another account", "image")
        await until(lambda: len(entered) == 2)
        video = start(aid, "same account separate video slot", "video")
        await asyncio.sleep(.05)
        assert len(entered) == 2 and hub.active_generations["total"] == 2
        cancel.set()
        with pytest.raises(AppError) as caught:
            await asyncio.wait_for(queued, 1)
        assert caught.value.code == "cancelled"
        assert hub.active_generations["total"] == 2
        cancelled_task = start(aid, "task cancellation while queued", "image")
        await asyncio.sleep(.03)
        cancelled_task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await asyncio.wait_for(cancelled_task, 1)
        assert hub.active_generations["total"] == 2
        repo.set_settings({"total_threads": 3})
        await until(lambda: len(entered) == 3)
        assert not video.done()
        assert hub.active_generations == {"total": 3, "accounts": {aid: {"image": 1, "video": 1}, bid: {"image": 1}}}
        release.set()
        await asyncio.gather(*(t for t in tasks if t is not queued and not t.cancelled()))
        assert hub.active_generations == {"total": 0, "accounts": {}}
    finally:
        release.set()
        await asyncio.gather(*tasks, return_exceptions=True)
        await hub.close()
        repo.close()


@pytest.mark.asyncio
async def test_browser_approval_and_clarification_respect_settings_and_do_not_retry_refusal(provider_setup, browser_fixture):
    repo, hub, aid, p = provider_setup
    try:
        approved = await hub.generate(aid, "approval fixture", "image", [], "16:9", 1, p["output"], asyncio.Event())
        assert approved[0]["kind"] == "image"
        assert "/outside-approval-clicked" not in browser_fixture[1]
        repo.set_settings({"auto_approve": False})
        with pytest.raises(AppError) as caught:
            await hub.generate(aid, "approval fixture", "image", [], "16:9", 1, p["output"], asyncio.Event())
        assert caught.value.code == "muse_approval_required"
        repo.set_settings({"auto_approve": True, "nudge_count": 1})
        nudged = await hub.generate(aid, "clarification fixture", "image", [], "16:9", 1, p["output"], asyncio.Event())
        assert nudged[0]["kind"] == "image"
        sends = [parse_qs(urlsplit(x).query)["text"][0] for x in browser_fixture[1] if x.startswith("/record?")]
        assert sum(t.startswith("Please create the requested") for t in sends) == 1
        repo.set_settings({"nudge_count": 0})
        with pytest.raises(AppError) as caught:
            await hub.generate(aid, "clarification fixture", "image", [], "16:9", 1, p["output"], asyncio.Event())
        assert caught.value.code == "muse_clarification_required" and caught.value.details["nudges"] == 0
        repo.set_settings({"nudge_count": 5})
        with pytest.raises(AppError) as caught:
            await hub.generate(aid, "refusal fixture", "image", [], "16:9", 1, p["output"], asyncio.Event())
        assert caught.value.code == "muse_refused"
        sends = [parse_qs(urlsplit(x).query)["text"][0] for x in browser_fixture[1] if x.startswith("/record?")]
        assert sum(t.startswith("Please create the requested") for t in sends) == 1
        assert hub.active_generations == {"total": 0, "accounts": {}}
        assert hub._owners[aid].active == 0 and not hub._owners[aid].pages
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_keyframe_cancel_removes_stage_and_releases_shared_slot(provider_setup, browser_fixture):
    repo, hub, aid, p = provider_setup
    repo.set_settings({"video_keyframe": "always"})
    ref = p["data"] / "reference.png"
    Image.new("RGB", (192, 128), "blue").save(ref)
    cancel = asyncio.Event()
    task = asyncio.create_task(hub.generate(aid, "never keyframe", "video", [str(ref)], "16:9", 1, p["output"], cancel))
    try:
        for _ in range(150):
            if any("never+keyframe" in url for url in browser_fixture[1] if url.startswith("/record?")):
                break
            await asyncio.sleep(.03)
        else:
            pytest.fail("Keyframe stage was not submitted")
        cancel.set()
        with pytest.raises(AppError) as caught:
            await asyncio.wait_for(task, 5)
        assert caught.value.code == "cancelled"
        assert not list(p["data"].glob(".keyframe-*"))
        assert not list(p["output"].glob("*"))
        assert hub.active_generations == {"total": 0, "accounts": {}}
        assert hub._owners[aid].active == 0 and not hub._owners[aid].pages
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await hub.close()


@pytest.mark.asyncio
async def test_external_adapters_bound_auth_and_preserve_explicit_failures(tmp_path):
    p = paths(tmp_path)
    repo = Repository(p["data"], defaults(p))
    repo.set_settings({"deepseek_key": "sk-fixture-only", "deepseek_url": "http://localhost:8123"})
    seen = []

    async def transport(request):
        seen.append(request)
        assert request.headers["authorization"] == "Bearer sk-fixture-only"
        if request.url.path == "/chat/completions":
            value = json.loads(request.content)
            assert value["messages"][0]["content"] == "hello"
            return httpx.Response(200, json={"choices": [{"message": {"content": "real fixture response"}, "finish_reason": "stop"}], "usage": {"total_tokens": 10}})
        return httpx.Response(429, json={"error": {"message": "quota fixture"}})

    client = httpx.AsyncClient(transport=httpx.MockTransport(transport))
    adapter = Integrations(repo, p, lambda *_: None, client)
    try:
        reply = await adapter.call("deepseek", "chat", {"text": "hello"})
        assert reply["content"] == "real fixture response"
        with pytest.raises(AppError) as caught:
            await adapter.call("deepseek", "balance", {})
        assert caught.value.details["upstream_status"] == 429
        assert len(seen) == 2  # Non-idempotent requests are not silently retried.
    finally:
        await client.aclose()
        repo.close()


def test_proxy_preserves_user_choice_and_missing_credentials_are_explicit(tmp_path):
    assert proxy_config({"host": "127.0.0.1", "port": 1080, "scheme": "socks5", "username": "u", "password": "p"}) == {
        "server": "socks5://127.0.0.1:1080", "username": "u", "password": "p"}


@pytest.mark.asyncio
async def test_tts_job_real_audio_and_download_has_no_api_authorization(tmp_path):
    p = paths(tmp_path)
    repo = Repository(p["data"], defaults(p))
    repo.set_settings({"voicetube_key": "fixture-private-key", "voicetube_url": "http://localhost:8124"})
    audio = io.BytesIO()
    with wave.open(audio, "wb") as writer:
        writer.setnchannels(1); writer.setsampwidth(2); writer.setframerate(16000)
        writer.writeframes(b"\x00\x00" * 3200)

    async def transport(request):
        if request.url.port == 8125:
            assert "authorization" not in request.headers
            return httpx.Response(200, content=audio.getvalue())
        assert request.headers["authorization"] == "Bearer fixture-private-key"
        if request.url.path == "/api/v1/voices":
            return httpx.Response(200, json={"voices": [{"id": "v1", "name": "Fixture voice", "engine": "fixture", "generationMode": "library"}]})
        if request.method == "POST":
            body = json.loads(request.content)
            assert body["libraryVoiceId"] == "v1" and body["text"] == "Xin chao"
            return httpx.Response(200, json={"jobId": "fixture-job"})
        if request.url.path.endswith("/download"):
            return httpx.Response(200, json={"url": "http://localhost:8125/audio.wav"})
        return httpx.Response(200, json={"status": "SUCCEEDED"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(transport))
    adapter = Integrations(repo, p, lambda *_: None, client)
    try:
        result = await adapter.tts("Xin chao", "v1", p["audio"] / "tts.wav")
        assert result["duration"] == .2
        assert Path(result["path"]).read_bytes() == audio.getvalue()
    finally:
        await client.aclose()
        repo.close()


async def test_video_warning_is_not_a_local_limit_or_account_stop(provider_setup):
    repo, hub, aid, paths = provider_setup
    repo.update("accounts", aid, vid_threads=2)
    repo.set_settings({"daily_video_limit": 1, "total_threads": 2})
    events = []
    hub.emit = lambda kind, data: events.append((kind, data))
    try:
        async with hub._generation_slot(aid, "video", asyncio.Event()):
            async with hub._generation_slot(aid, "video", asyncio.Event()):
                assert hub._video_reserved == {aid: 2}
            assert hub._video_reserved == {aid: 1}
        assert not hub._video_reserved and hub.active_generations["total"] == 0
        repo.insert("gen_log", {"account_id": aid, "kind": "video", "n": 1, "ts": time.time()})
        async with hub._generation_slot(aid, "video", asyncio.Event()):
            assert hub.active_generations['total'] == 1
        assert not hub._video_reserved and not repo.account(aid).get('quota_exhausted')
        warnings = [data for kind, data in events if kind == 'day_limit']
        assert len(warnings) == 2 and all(w['warning_only'] for w in warnings)
        assert warnings[-1]['used'] == 1 and warnings[-1]['projected'] == 2
    finally:
        await hub.close()


async def test_download_media_routes_through_account_proxy_and_direct_when_unassigned(provider_setup, tmp_path):
    from urllib.parse import urlsplit
    from gen_mstudio.providers import proxy_httpx_url

    repo, hub, aid, paths = provider_setup
    assert proxy_httpx_url({"scheme": "http", "host": "127.0.0.1", "port": 8080, "username": "u@1", "password": "p:2"}) == "http://u%401:p%3A2@127.0.0.1:8080"
    assert proxy_httpx_url({"scheme": "socks5", "host": "2001:db8::1", "port": 1080}) == "socks5://[2001:db8::1]:1080"
    assert proxy_httpx_url(None) is None

    payload = b"\x89PNG\r\n\x1a\n" + b"proxy-media-bytes"
    proxied_targets = []

    async def handle_media(reader, writer):
        try:
            await reader.readuntil(b"\r\n\r\n")
            writer.write(
                b"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\n"
                + f"Content-Length: {len(payload)}\r\nConnection: close\r\n\r\n".encode()
                + payload
            )
            await writer.drain()
        finally:
            writer.close()

    async def handle_http_proxy(reader, writer):
        try:
            raw = await reader.readuntil(b"\r\n\r\n")
            first_line = raw.split(b"\r\n", 1)[0].decode()
            method, target, _proto = first_line.split(" ", 2)
            assert method == "GET"
            proxied_targets.append(target)
            parsed = urlsplit(target)
            remote_r, remote_w = await asyncio.open_connection(parsed.hostname, parsed.port)
            remote_w.write(f"GET {parsed.path or '/'} HTTP/1.1\r\nHost: {parsed.netloc}\r\nConnection: close\r\n\r\n".encode())
            await remote_w.drain()
            while chunk := await remote_r.read(4096):
                writer.write(chunk)
                await writer.drain()
            remote_w.close()
        finally:
            writer.close()

    class StubContext:
        async def cookies(self, url):
            return []

    class StubPage:
        url = "https://muse.ai/"

    class StubMusePage:
        context = StubContext()
        page = StubPage()

    media_srv = await asyncio.start_server(handle_media, "127.0.0.1", 0)
    proxy_srv = await asyncio.start_server(handle_http_proxy, "127.0.0.1", 0)
    try:
        media_port = media_srv.sockets[0].getsockname()[1]
        proxy_port = proxy_srv.sockets[0].getsockname()[1]
        media_url = f"http://127.0.0.1:{media_port}/result.png"

        via_proxy = tmp_path / "via-proxy.png"
        await hub._download_media(StubMusePage(), media_url, via_proxy, proxy=f"http://127.0.0.1:{proxy_port}")
        assert via_proxy.read_bytes() == payload
        assert proxied_targets == [media_url]

        direct = tmp_path / "direct.png"
        await hub._download_media(StubMusePage(), media_url, direct, proxy=None)
        assert direct.read_bytes() == payload
        assert proxied_targets == [media_url]
    finally:
        proxy_srv.close()
        media_srv.close()
        await proxy_srv.wait_closed()
        await media_srv.wait_closed()
        await hub.close()


async def test_refresh_cookie_reloads_page_and_updates_persisted_cookies(provider_setup):
    repo, hub, aid, paths = provider_setup
    repo.set_settings({"app_url": "https://muse.fixture/", "browser_channel": "chrome", "browser_visibility": "headless"})
    loads = 0
    try:
        owner = await hub._browser(aid)

        async def route(req):
            nonlocal loads
            loads += 1
            body = (
                "<!doctype html><html><body><div data-hatch-composer-root><textarea></textarea></div>"
                f"<script>document.cookie='museRefreshed=v{loads};path=/';</script></body></html>"
            )
            await req.fulfill(status=200, content_type="text/html", body=body)

        await owner.context.route("**/*", route)
        result = await hub.account_action(aid, "refresh_cookie")
        assert result["valid"] is True and result["refreshed"] is True
        assert loads >= 2
        stored = json.loads(repo.account(aid, public=False)["cookies"])
        assert any(c["name"] == "museRefreshed" and c["value"] == f"v{loads}" for c in stored)
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_wait_media_ignores_late_hydrating_historical_image_and_returns_post_user_result(tmp_path):
    old_buf = io.BytesIO()
    Image.new("RGB", (498, 498), "red").save(old_buf, format="PNG")
    old_png = old_buf.getvalue()
    new_buf = io.BytesIO()
    Image.new("RGB", (320, 180), "orange").save(new_buf, format="PNG")
    new_png = new_buf.getvalue()

    html = b'''<!doctype html><html><body>
    <div id="thread"></div>
    <div data-hatch-composer-root>
      <textarea data-hatch-composer-prehydration-input="true"></textarea>
      <div data-hatch-composer-action="send"><button aria-label="Send" disabled>Send</button></div>
    </div>
    <script>
    const thread = document.getElementById('thread');
    const ta = document.querySelector('textarea');
    const btn = document.querySelector('[data-hatch-composer-action="send"] button');
    // Simulate React enabling Send slightly after input
    ta.addEventListener('input', () => {
      setTimeout(() => { btn.disabled = !ta.value.trim(); }, 200);
    });
    btn.addEventListener('click', () => {
      const prompt = ta.value;
      ta.value = '';
      btn.disabled = true;
      // Late-hydrating historical assistant message with 498x498 image inserted BEFORE the user message
      const hist = document.createElement('div');
      hist.dataset.messageItem = 'true';
      hist.dataset.messageRole = 'assistant';
      const oldImg = new Image();
      oldImg.src = '/history-498.png';
      hist.append('Finance tracker', oldImg);
      thread.prepend(hist);

      // Newly sent user message appears AFTER historical messages
      const user = document.createElement('div');
      user.dataset.messageItem = 'true';
      user.dataset.messageRole = 'user';
      user.textContent = prompt;
      thread.append(user);

      const stop = document.createElement('button');
      stop.dataset.testid = 'hatch-composer-stop-button';
      stop.textContent = 'Stop';
      document.body.append(stop);

      // New assistant reply arrives after the user message
      setTimeout(() => {
        const reply = document.createElement('div');
        reply.dataset.messageItem = 'true';
        reply.dataset.messageRole = 'assistant';
        const img = new Image();
        img.src = '/new-cat.png';
        reply.append(img);
        thread.append(reply);
        stop.remove();
      }, 450);
    });
    </script></body></html>'''

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/":
                content, kind = html, "text/html"
            elif self.path == "/history-498.png":
                content, kind = old_png, "image/png"
            else:
                content, kind = new_png, "image/png"
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    p = paths(tmp_path)
    d = defaults(p)
    d.update(app_url=f"http://127.0.0.1:{server.server_port}/", browser_channel="chrome", browser_visibility="headless", image_timeout=15)
    repo = Repository(p["data"], d)
    aid = repo.insert("accounts", {"name": "Late hydration fixture", "enabled": 1})
    hub = ProviderHub(repo, p, lambda *_: None)
    stages = []
    try:
        result = await hub.generate(
            aid,
            "an orange cat",
            "image",
            [],
            "16:9",
            1,
            p["output"],
            asyncio.Event(),
            on_progress=lambda stage, detail="": stages.append((stage, detail)),
        )
        assert len(result) == 1
        assert result[0]["source_url"].endswith("/new-cat.png")
        with Image.open(result[0]["path"]) as img:
            assert img.size == (320, 180)
            assert img.getpixel((0, 0)) == (255, 165, 0)
        stage_names = [s for s, _ in stages]
        assert "sent" in stage_names
        assert "downloading" in stage_names
    finally:
        await hub.close()
        repo.close()
        server.shutdown()
        server.server_close()
        t.join(timeout=3)


@pytest.mark.asyncio
async def test_send_waits_for_delayed_enable_button_and_raises_muse_send_failed_when_stuck(provider_setup):
    repo, hub, aid, p = provider_setup
    try:
        owner = await hub._browser(aid)
        page = await owner.context.new_page()
        mp = MusePage(page, owner.context, repo.settings(), p)

        # (a) Delayed-enable Send button: starts disabled, enables 350ms after input, clears composer & adds user msg
        await page.set_content('''<!doctype html><html><body>
        <div id="thread"></div>
        <div data-hatch-composer-root>
          <textarea></textarea>
          <div data-hatch-composer-action="send"><button aria-label="Send" disabled>Send</button></div>
        </div>
        <script>
        const ta = document.querySelector('textarea');
        const btn = document.querySelector('[data-hatch-composer-action="send"] button');
        ta.addEventListener('input', () => {
          setTimeout(() => { btn.disabled = !ta.value.trim(); }, 350);
        });
        btn.addEventListener('click', () => {
          const user = document.createElement('div');
          user.dataset.messageItem = 'true';
          user.dataset.messageRole = 'user';
          user.textContent = ta.value;
          document.getElementById('thread').append(user);
          ta.value = '';
          btn.disabled = true;
        });
        </script></body></html>''')
        await mp.send("prompt with delayed send")
        assert await mp._composer_text() == ""
        assert await mp.user_count() == 1

        # (b) Stuck composer: Send stays disabled and Enter does not submit -> raises muse_send_failed + saves debug
        await page.set_content('''<!doctype html><html><body>
        <div data-hatch-composer-root>
          <textarea></textarea>
          <div data-hatch-composer-action="send"><button aria-label="Send" disabled>Send</button></div>
        </div>
        </body></html>''')
        with pytest.raises(AppError) as caught:
            await mp.send("stuck prompt")
        assert caught.value.code == "muse_send_failed"
        assert caught.value.status == 502
        debug = caught.value.details.get("debug") or {}
        assert debug.get("html") and Path(debug["html"]).is_file()
        await page.close()
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_ask_recovers_when_side_chat_resets_from_old_thread_to_fresh_one_turn(tmp_path):
    html = b'''<!doctype html><html><body>
    <button data-testid="hatch-chat-switcher-trigger">Chats</button>
    <div id="menu" style="display:none"><button data-testid="new-side-chat">New side chat</button></div>
    <div id="thread">
      <div data-message-item data-message-role="user">Old prompt 1</div>
      <div data-message-item data-message-role="assistant">Old reply 1</div>
      <div data-message-item data-message-role="user">Old prompt 2</div>
      <div data-message-item data-message-role="assistant">Old reply 2</div>
    </div>
    <div data-hatch-composer-root>
      <textarea></textarea>
      <div data-hatch-composer-action="send"><button aria-label="Send">Send</button></div>
    </div>
    <script>
    document.querySelector('[data-testid="hatch-chat-switcher-trigger"]').onclick = () => {
      document.getElementById('menu').style.display = 'block';
    };
    document.querySelector('[data-testid="new-side-chat"]').onclick = () => {
      // URL changes immediately while old thread DOM stays mounted until send
      history.pushState({}, '', '/chat/fresh-side-chat');
      document.getElementById('menu').style.display = 'none';
    };
    document.querySelector('[data-hatch-composer-action="send"] button').onclick = () => {
      const ta = document.querySelector('textarea');
      const prompt = ta.value;
      ta.value = '';
      const thread = document.getElementById('thread');
      // Old thread unmounts and resets to a fresh 1-turn thread (user=1, assistant=1)
      thread.innerHTML = '';
      const user = document.createElement('div');
      user.dataset.messageItem = 'true';
      user.dataset.messageRole = 'user';
      user.textContent = prompt;
      thread.append(user);
      setTimeout(() => {
        const asst = document.createElement('div');
        asst.dataset.messageItem = 'true';
        asst.dataset.messageRole = 'assistant';
        asst.innerHTML = '<div data-hatch-markdown-streaming="false">{"title":"Fresh JSON","scenes":[1,2]}</div>';
        thread.append(asst);
      }, 100);
    };
    </script></body></html>'''

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    p = paths(tmp_path)
    d = defaults(p)
    d.update(app_url=f"http://127.0.0.1:{server.server_port}/", browser_channel="chrome", browser_visibility="headless", text_timeout=10)
    repo = Repository(p["data"], d)
    aid = repo.insert("accounts", {"name": "Side chat reset fixture", "enabled": 1})
    hub = ProviderHub(repo, p, lambda *_: None)
    try:
        reply = await hub.ask(aid, "Return JSON")
        assert json.loads(reply) == {"title": "Fresh JSON", "scenes": [1, 2]}
    finally:
        await hub.close()
        repo.close()
        server.shutdown()
        server.server_close()
        t.join(timeout=3)


@pytest.mark.asyncio
async def test_wait_text_reply_waits_for_markdown_streaming_to_finish(provider_setup):
    repo, hub, aid, p = provider_setup
    try:
        owner = await hub._browser(aid)
        page = await owner.context.new_page()
        mp = MusePage(page, owner.context, repo.settings(), p)
        await page.set_content('''<!doctype html><html><body>
        <div id="thread">
          <div data-message-item data-message-role="user">Generate JSON</div>
          <div data-message-item data-message-role="assistant">
            <div id="md" data-hatch-markdown-streaming="true">{"status":"streaming"}</div>
          </div>
        </div>
        <script>
        setTimeout(() => {
          const md = document.getElementById('md');
          md.textContent = '{"status":"complete","ok":true}';
          md.setAttribute('data-hatch-markdown-streaming', 'false');
        }, 1800);
        </script></body></html>''')
        started = time.monotonic()
        reply = await mp.wait_text_reply(before=1, before_user=1, timeout=10)
        elapsed = time.monotonic() - started
        assert json.loads(reply) == {"status": "complete", "ok": True}
        assert elapsed >= 1.8
        await page.close()
    finally:
        await hub.close()


@pytest.mark.asyncio
async def test_new_side_chat_clicks_compose_and_send_rejects_background_false_confirm(provider_setup):
    repo, hub, aid, p = provider_setup
    try:
        owner = await hub._browser(aid, visible=False)
        page = await owner.context.new_page()
        mp = MusePage(page, owner.context, repo.settings(), p)

        # (a) Delayed hatch-chat-compose button inside side-chats shell switches away from Main chat
        await page.set_content('''<!doctype html><html><body>
        <div data-testid="hatch-side-chats-panel-shell">
          <div id="sidebar"></div>
        </div>
        <div id="thread">
          <div data-message-item data-message-role="user">Old prompt</div>
          <div data-message-item data-message-role="assistant">Old dog video</div>
        </div>
        <div data-hatch-composer-root><textarea></textarea></div>
        <script>
        setTimeout(() => {
          const btn = document.createElement('button');
          btn.setAttribute('data-testid', 'hatch-chat-compose');
          btn.setAttribute('aria-label', 'New side chat');
          btn.onclick = () => {
            document.getElementById('thread').innerHTML = '';
          };
          document.getElementById('sidebar').append(btn);
        }, 300);
        </script>
        </body></html>''')
        await mp.new_side_chat()
        assert await mp.assistant_count() == 0
        assert await mp.user_count() == 0

        # (b) Background stop button already visible + unrelated assistant message must NOT falsely confirm stuck send
        await page.set_content('''<!doctype html><html><body>
        <div id="thread"></div>
        <div data-hatch-composer-root>
          <textarea></textarea>
          <button aria-label="Stop">Stop</button>
          <button data-pel-click="chat_send_message" aria-label="Send" disabled>Send</button>
        </div>
        <script>
        setTimeout(() => {
          const asst = document.createElement('div');
          asst.dataset.messageItem = '';
          asst.dataset.messageRole = 'assistant';
          asst.textContent = 'Unrelated reply from another thread';
          document.getElementById('thread').append(asst);
        }, 150);
        </script>
        </body></html>''')
        with pytest.raises(AppError) as caught:
            await mp.send("video prompt that never submits")
        assert caught.value.code == "muse_send_failed"
        await page.close()
    finally:
        await hub.close()


@pytest.mark.parametrize("url,blocked", [
    ("https://analytics.tiktok.com/i18n/pixel/events.js", True),
    ("https://px.ads.linkedin.com/collect?pid=123", True),
    ("https://tr.snapchat.com/p", True),
    ("https://sc-static.net/scevent.min.js", True),
    ("https://googleads.g.doubleclick.net/pagead/viewthroughconversion/", True),
    ("https://bat.bing.com/bat.js", True),
    ("https://www.fbthirdpartypixel.com/tr", True),
    ("https://cdn.muse.ai/assets/Inter.woff2?v=1", True),
    ("https://fonts.googleapis.com/css2?family=Inter", True),
    ("https://muse.ai/", False),
    ("https://muse.ai/api/graphql", False),
    ("https://auth.meta.com/login", False),
    ("https://scontent.xx.fbcdn.net/v/video.mp4", False),
    ("https://accounts.google.com/o/oauth2/auth", False),
    ("https://www.facebook.com/tr", False),
])
def test_resource_blocker_blocks_trackers_and_fonts_only(url, blocked):
    from gen_mstudio.providers import should_block_browser_request
    assert should_block_browser_request(url) is blocked


@pytest.mark.asyncio
async def test_install_resource_blocker_registers_abort_route():
    from gen_mstudio.providers import BLOCKED_RESOURCE_RE, install_resource_blocker

    registered = []
    aborted = []

    class FakeContext:
        async def route(self, pattern, handler):
            registered.append((pattern, handler))

    class FakeRoute:
        async def abort(self, reason):
            aborted.append(reason)

    await install_resource_blocker(FakeContext())
    assert len(registered) == 1
    assert registered[0][0] is BLOCKED_RESOURCE_RE
    await registered[0][1](FakeRoute())
    assert aborted == ["blockedbyclient"]


@pytest.mark.asyncio
async def test_tab_pool_reuses_warm_page_and_detaches_download_listener(tmp_path, monkeypatch):
    from gen_mstudio.providers import BrowserOwner, MusePage

    p = paths(tmp_path)
    d = defaults(p)
    d["app_url"] = "https://muse.ai/"
    repo = Repository(p["data"], d)
    aid = repo.insert("accounts", {"name": "Pool Acc", "enabled": 1})
    hub = ProviderHub(repo, p, lambda *_: None)

    created_pages = []
    goto_calls = []
    side_chat_calls = []

    class FakePage:
        def __init__(self):
            self.url = "about:blank"
            self.closed = False
            self.listeners = []
            created_pages.append(self)

        def is_closed(self):
            return self.closed

        async def close(self):
            self.closed = True

        def on(self, event, fn):
            self.listeners.append((event, fn))

        def remove_listener(self, event, fn):
            self.listeners = [(e, f) for e, f in self.listeners if not (e == event and f == fn)]

    class FakeContext:
        async def new_page(self):
            return FakePage()

        async def close(self):
            pass

    owner = BrowserOwner(aid, FakeContext(), tmp_path / "profile")
    hub._owners[aid] = owner

    async def fake_browser(account_id, *, visible=None):
        return owner

    async def fake_goto_home(self):
        goto_calls.append(self.page)
        self.page.url = "https://muse.ai/chat"

    async def fake_check_auth(self):
        return {"state": "valid", "valid": True, "url": self.page.url}

    async def fake_ensure_auth(self):
        return await self.check_auth()

    async def fake_new_side_chat(self):
        side_chat_calls.append(self.page)

    monkeypatch.setattr(hub, "_browser", fake_browser)
    monkeypatch.setattr(MusePage, "goto_home", fake_goto_home)
    monkeypatch.setattr(MusePage, "check_auth", fake_check_auth)
    monkeypatch.setattr(MusePage, "ensure_auth", fake_ensure_auth)
    monkeypatch.setattr(MusePage, "new_side_chat", fake_new_side_chat)

    try:
        # 1st request: cold open
        o1, pg1, mp1 = await hub._open_page(aid)
        assert len(created_pages) == 1
        assert len(goto_calls) == 1
        assert len(side_chat_calls) == 1
        assert len(pg1.listeners) == 1
        await hub._release_page(o1, pg1, mp=mp1, reusable=True)
        assert pg1.closed is False
        assert pg1.listeners == []
        assert len(owner.idle_pages) == 1

        # 2nd request: warm reuse — no new_page, no goto_home!
        o2, pg2, mp2 = await hub._open_page(aid)
        assert pg2 is pg1
        assert len(created_pages) == 1
        assert len(goto_calls) == 1
        assert len(side_chat_calls) == 2
        assert len(pg2.listeners) == 1

        # Fail-fast release: reusable=False closes the tab immediately
        await hub._release_page(o2, pg2, mp=mp2, reusable=False)
        assert pg2.closed is True
        assert pg2.listeners == []
        assert len(owner.idle_pages) == 0
    finally:
        repo.close()


@pytest.mark.asyncio
async def test_tab_pool_respects_max_uses_max_idle_and_idle_ttl(tmp_path, monkeypatch):
    from gen_mstudio.providers import (
        BrowserOwner,
        TAB_POOL_IDLE_TTL_SECONDS,
        TAB_POOL_MAX_IDLE,
        TAB_POOL_MAX_USES,
    )

    p = paths(tmp_path)
    repo = Repository(p["data"], defaults(p))
    aid = repo.insert("accounts", {"name": "Limit Acc", "enabled": 1})
    hub = ProviderHub(repo, p, lambda *_: None)

    class FakePage:
        def __init__(self):
            self.closed = False

        def is_closed(self):
            return self.closed

        async def close(self):
            self.closed = True

    class FakeContext:
        async def close(self):
            pass

    owner = BrowserOwner(aid, FakeContext(), tmp_path / "profile")
    hub._owners[aid] = owner

    try:
        now = time.monotonic()
        # Exceeding TAB_POOL_MAX_USES closes the page immediately on release
        p_max = FakePage()
        owner.pages.add(p_max)
        owner.active = 1
        owner.page_meta[p_max] = (TAB_POOL_MAX_USES, now)
        await hub._release_page(owner, p_max, reusable=True)
        assert p_max.closed is True
        assert len(owner.idle_pages) == 0

        # Exceeding TAB_POOL_MAX_IDLE closes excess pages
        pages = [FakePage() for _ in range(TAB_POOL_MAX_IDLE + 1)]
        for pg in pages:
            owner.pages.add(pg)
            owner.active += 1
            owner.page_meta[pg] = (1, now)
            await hub._release_page(owner, pg, reusable=True)
        assert len(owner.idle_pages) == TAB_POOL_MAX_IDLE
        assert all(not pg.closed for pg in pages[:TAB_POOL_MAX_IDLE])
        assert pages[-1].closed is True

        # Maintenance tick evicts tabs idle longer than TAB_POOL_IDLE_TTL_SECONDS
        await hub._maintenance_tick(now=now + TAB_POOL_IDLE_TTL_SECONDS + 1.0)
        assert len(owner.idle_pages) == 0
        assert all(pg.closed for pg in pages)
    finally:
        repo.close()



