import asyncio
import base64
import json
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from gen_mstudio.media import MediaService
from gen_mstudio.muse_voices import (
    MuseVoiceService,
    accent_to_lang,
    filter_voices,
    format_voice_direction,
    normalize_voice,
    parse_sse_mp3,
)
from gen_mstudio.server import create_app


def test_normalize_and_filter_muse_voices():
    raw = [
        {
            "id": "avocado_v2:MAI_01",
            "name": "Aria",
            "description": "Feminine, American, Friendly, Warm",
            "gender": "Feminine",
            "accent": "American",
            "tone": "Warm",
        },
        {
            "id": "avocado_v2:vd3_vd2_r8_rep5k_3492_v068_28k_g5k",
            "name": "Glad Kite",
            "description": "Feminine, Vietnamese, Mid-range, Measured",
            "gender": "Feminine",
            "accent": "Vietnamese",
            "tone": "Measured",
        },
        {
            "id": "avocado_v2:vd2_smoky_teacup",
            "name": "Questioning Satchel",
            "description": "Masculine, Vietnamese, Mid-range, Curious",
            "gender": "Masculine",
            "accent": "Vietnamese",
            "tone": "Curious",
        },
    ]
    voices = [normalize_voice(r) for r in raw]
    assert accent_to_lang("Vietnamese") == "vi"
    assert accent_to_lang("Southern American") == "en"
    assert voices[0]["lang"] == "en" and voices[0]["gender"] == "female"
    assert voices[1]["lang"] == "vi" and voices[1]["gender"] == "female"
    assert voices[2]["lang"] == "vi" and voices[2]["gender"] == "male"

    vi = filter_voices(voices, lang="vi", favorites={"avocado_v2:vd2_smoky_teacup"})
    assert [v["id"] for v in vi] == [
        "avocado_v2:vd2_smoky_teacup",
        "avocado_v2:vd3_vd2_r8_rep5k_3492_v068_28k_g5k",
    ]
    assert vi[0]["fav"] is True

    by_search = filter_voices(voices, q="kite")
    assert len(by_search) == 1 and by_search[0]["name"] == "Glad Kite"


def test_parse_sse_mp3_and_format_voice_direction():
    chunk1 = base64.b64encode(b"ID3test").decode()
    chunk2 = base64.b64encode(b"\xff\xfb\x90\x00").decode()
    sse = (
        f'data: {{"type":"tts.delta","audio":"{chunk1}"}}\n\n'
        f'data: {{"type":"tts.delta","audio":"{chunk2}"}}\n\n'
        'data: {"type":"tts.done"}\n\n'
    )
    assert parse_sse_mp3(sse) == b"ID3test\xff\xfb\x90\x00"

    direction = format_voice_direction(
        "avocado_v2:MAI_01",
        "Aria",
        {"description": "Feminine, American, Friendly, Warm"},
    )
    assert 'Muse voice ID "avocado_v2:MAI_01"' in direction
    assert "Aria" in direction


def test_muse_voice_api_and_studio_task_voice_injection(tmp_path: Path):
    captured = {}

    class FakeProviders:
        open_browsers = []
        busy_ops = {}
        held_accounts = []

        def __init__(self, repo, paths, emit):
            self.repo = repo
            self.paths = paths
            self.media = MediaService(paths)
            self.muse_voices = MuseVoiceService(paths["data"])
            self.muse_voices._save_cache([
                normalize_voice({
                    "id": "avocado_v2:vd3_vd2_r8_rep5k_3492_v068_28k_g5k",
                    "name": "Glad Kite",
                    "description": "Feminine, Vietnamese, Mid-range, Measured",
                    "gender": "Feminine",
                    "accent": "Vietnamese",
                    "tone": "Measured",
                }),
                normalize_voice({
                    "id": "avocado_v2:MAI_01",
                    "name": "Aria",
                    "description": "Feminine, American, Friendly, Warm",
                    "gender": "Feminine",
                    "accent": "American",
                    "tone": "Warm",
                }),
            ])

        async def start(self):
            pass

        async def close(self):
            pass

        async def integration(self, service, action, payload):
            if service in {"muse_voices", "voicetube"}:
                if action == "status":
                    return {"ready": True, "has_key": True, "accounts": 1, "voice_count": 2, "source": "muse"}
                if action == "voices":
                    favs = set(self.repo.settings().get("voicetube_favorites") or [])
                    rows = filter_voices(
                        self.muse_voices.cached_voices(),
                        lang=str(payload.get("lang") or ""),
                        favorites=favs,
                    )
                    return {"voices": rows, "total": 2, "filters": self.muse_voices.filter_options(), "source": "muse"}
            return {}

        async def generate(self, account_id, prompt, kind, refs, ratio, count, output_dir, cancel):
            captured["prompt"] = prompt
            captured["kind"] = kind
            out = Path(output_dir) / "video-1.mp4"
            out.write_bytes(b"fake-mp4-data")
            return [{"path": str(out), "kind": kind, "duration": 4.0, "video": True}]

    app = create_app(data_dir=tmp_path, testing=True, providers_factory=FakeProviders)
    with TestClient(app) as client:
        client.get("/")
        # 1. Muse voice endpoints work with NO voicetube_key
        st = client.get("/api/muse/voices/status").json()
        assert st["ok"] is True, st
        assert st["data"]["ready"] is True
        assert st["data"]["voice_count"] == 2

        vi_res = client.get("/api/muse/voices?lang=vi").json()
        assert vi_res["ok"] is True
        assert len(vi_res["data"]["voices"]) == 1
        assert vi_res["data"]["voices"][0]["name"] == "Glad Kite"

        # 2. Legacy /api/voicetube/voices also returns Muse voices
        vt_res = client.get("/api/voicetube/voices?lang=all").json()
        assert vt_res["ok"] is True
        assert len(vt_res["data"]["voices"]) == 2

        # 3. Create Studio video task with voice -> stored & injected into prompt
        projects = client.get("/api/state").json()["data"]["projects"]
        pid = projects[0]["id"]
        services = app.state.services
        aid = services.repo.insert("accounts", {"stt": 1, "name": "tk1", "enabled": 1, "vid_threads": 1, "img_threads": 1})

        created = client.post(
            "/api/tasks/bulk",
            headers={"Origin": "http://testserver", "X-Muse-Request": "1"},
            json={
                "project_id": pid,
                "type": "video",
                "ratio": "16:9",
                "count": 1,
                "voice": "avocado_v2:vd3_vd2_r8_rep5k_3492_v068_28k_g5k",
                "voice_name": "Glad Kite",
                "items": [{"prompt": "A serene morning in Hanoi"}],
                "run": False,
            },
        ).json()
        assert created["ok"] is True, created
        task = created["data"][0]
        assert task["voice"] == "avocado_v2:vd3_vd2_r8_rep5k_3492_v068_28k_g5k"
        assert task["voice_name"] == "Glad Kite"

        # Execute Engine._work directly to verify prompt injection
        services.repo.update("tasks", task["id"], status="queued")
        asyncio.run(services.engine._work(task["id"], aid, asyncio.Event()))
        assert "avocado_v2:vd3_vd2_r8_rep5k_3492_v068_28k_g5k" in captured["prompt"]
        assert "Glad Kite" in captured["prompt"]


def test_synthesize_tts_retries_transient_502_and_skips_retry_on_401(tmp_path: Path, monkeypatch):
    import httpx
    from gen_mstudio.errors import AppError

    chunk = base64.b64encode(b"ID3retry-ok").decode()
    ok_sse = f'data: {{"type":"tts.delta","audio":"{chunk}"}}\n\ndata: {{"type":"tts.done"}}\n\n'
    calls = []
    responses = [
        httpx.Response(502, text="<html>502 Bad Gateway</html>"),
        httpx.Response(502, text="upstream temporarily unavailable"),
        httpx.Response(200, text=ok_sse),
    ]

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, **kwargs):
            calls.append(url)
            return responses.pop(0)

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)
    svc = MuseVoiceService(tmp_path)
    out = tmp_path / "out.mp3"
    cookies = [[{"name": "session", "value": "abc", "domain": ".muse.ai"}]]

    res = asyncio.run(
        svc.synthesize_tts(
            "Xin chào",
            "avocado_v2:vd2_smoky_teacup",
            out,
            cookies_candidates=cookies,
            max_attempts=3,
            backoff_base=0.0,
        )
    )
    assert len(calls) == 3
    assert Path(res["path"]).read_bytes() == b"ID3retry-ok"

    # 401 should NOT retry the same account
    calls.clear()
    responses[:] = [httpx.Response(401, text="unauthorized")]
    with pytest.raises(AppError) as exc_info:
        asyncio.run(
            svc.synthesize_tts(
                "Xin chào",
                "avocado_v2:vd2_smoky_teacup",
                tmp_path / "out2.mp3",
                cookies_candidates=cookies,
                max_attempts=3,
                backoff_base=0.0,
            )
        )
    assert exc_info.value.code == "muse_auth_expired"
    assert len(calls) == 1
