import asyncio
import hashlib
import io
import json
import tarfile
from pathlib import Path

import httpx
import pytest

from gen_mstudio import speechcheck, studios
from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.storage import Repository
from gen_mstudio.studios import StudioService


def _make_asr_archive(files_content: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:bz2") as tar:
        for name, data in files_content.items():
            info = tarfile.TarInfo(name=f"sherpa-test/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def test_ensure_model_accepts_existing_valid_tokens_without_conflict(tmp_path, monkeypatch):
    fake_files = {
        "encoder-epoch-12-avg-8.int8.onnx": b"enc-bytes",
        "decoder-epoch-12-avg-8.onnx": b"dec-bytes",
        "joiner-epoch-12-avg-8.onnx": b"joi-bytes",
        "tokens.txt": b"tok-bytes",
    }
    fake_hashes = {k: hashlib.sha256(v).hexdigest() for k, v in fake_files.items()}
    archive_bytes = _make_asr_archive(fake_files)

    monkeypatch.setattr(speechcheck, "MODEL_FILES", fake_hashes)
    monkeypatch.setattr(speechcheck, "_model_identities", {})

    # Pre-seed tokens.txt just like resources/models/speech/ in the repo
    dest = tmp_path / "speech" / "model"
    dest.mkdir(parents=True)
    (dest / "tokens.txt").write_bytes(fake_files["tokens.txt"])

    class FakeStream:
        status_code = 200
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def aiter_bytes(self):
            yield archive_bytes

    class FakeClient:
        def __init__(self, **kw): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        def stream(self, method, url): return FakeStream()

    monkeypatch.setattr(httpx, "AsyncClient", FakeClient)

    async def run():
        res = await speechcheck.ensure_model(dest)
        assert res["ready"] is True
        assert speechcheck.model_ready(dest) is True
        # Existing corrupted file must still be rejected
        bad = tmp_path / "speech" / "bad"
        bad.mkdir(parents=True)
        (bad / "tokens.txt").write_bytes(b"corrupted-file")
        with pytest.raises(AppError) as caught:
            await speechcheck.ensure_model(bad)
        assert caught.value.code == "speech_model_conflict"

    asyncio.run(run())


def test_dub_auto_resolves_codex_and_batches_translation(tmp_path, monkeypatch):
    p = paths(tmp_path / "data")
    repo = Repository(p["data"], defaults(p))
    media = MediaService(p)
    provider = type("DummyProvider", (), {"media": media})()
    studio = StudioService(repo, p, provider, lambda *a: None)

    video = tmp_path / "sample.mp4"
    video.write_bytes(b"\x00\x00\x00\x18ftypmp42")

    calls = []

    async def fake_ask_cli(engine, instruction, cancel, **kwargs):
        calls.append((engine, instruction))
        # Extract input line IDs from prompt payload
        lines_payload = json.loads(instruction.splitlines()[-2]) if False else None
        # Parse all `"id": N` occurrences in the prompt JSON
        import re
        ids = [int(m) for m in re.findall(r'"id"\s*:\s*(\d+)', instruction)]
        return json.dumps({"lines": [{"id": i, "tr": {"en": f"Translated line {i}"}} for i in ids]})

    monkeypatch.setattr(studio, "_ask_cli", fake_ask_cli)
    monkeypatch.setattr("gen_mstudio.cli_discovery.resolve_cli", lambda name, custom="": {"executable": "codex.exe" if name == "codex" else ""})

    async def run():
        try:
            d = await studio.create("dub", {"name": "Batch Test", "path": str(video), "settings": {"targets": ["en"], "src_lang": "vi"}})
            seed_lines = [
                {"id": i, "start": float(i), "end": float(i) + 0.8, "speaker": "speaker1", "text": f"Câu thoại số {i}", "tr": {}, "audio": {}}
                for i in range(1, 31)
            ]
            repo.save_entity("dub", d["id"], lines=seed_lines, speakers=[{"id": "speaker1", "name": "Người nói 1", "gender": "unknown", "age": None}])
            await studio.run("dub", d["id"], "translate")
            await asyncio.wait_for(studio.jobs[("dub", d["id"])], 10)
            out = studio.detail("dub", d["id"])
            assert out["status"] == "translated", out["message"]
            assert len(calls) == 2  # 30 lines split into 25 + 5
            assert all(c[0] == "codex" for c in calls)
            assert all(ln["tr"]["en"] == f"Translated line {ln['id']}" for ln in out["lines"])
        finally:
            await studio.close()
            await media.close()
            repo.close()

    asyncio.run(run())


def test_dub_render_falls_back_to_audio_ducking_when_separation_lacks_quiet_context(tmp_path, monkeypatch):
    p = paths(tmp_path / "data")
    repo = Repository(p["data"], defaults(p))
    media = MediaService(p)
    provider = type("DummyProvider", (), {"media": media})()
    studio = StudioService(repo, p, provider, lambda *a: None)

    video = tmp_path / "continuous.mp4"
    tts_wav = tmp_path / "line1.wav"
    video.write_bytes(b"fake-video")
    tts_wav.write_bytes(b"fake-wav")

    ffmpeg_calls = []

    async def fake_probe(path):
        return {"duration": 5.0, "audio": True, "video": True}

    async def fake_command(args, cancel=None, timeout=None):
        ffmpeg_calls.append(args)
        Path(args[-1]).write_bytes(b"rendered-media")
        return b""

    async def fake_timeline(items, output, duration, cancel=None):
        Path(output).write_bytes(b"track-wav")
        return {"path": str(output)}

    async def fail_separate(*args, **kwargs):
        raise AppError("Không đủ đoạn không lời", "separation_context_missing", 409)

    monkeypatch.setattr(media, "probe", fake_probe)
    monkeypatch.setattr(media, "command", fake_command)
    monkeypatch.setattr(studio, "_audio_timeline", fake_timeline)
    monkeypatch.setattr(studio.quality, "separate_audio", fail_separate)

    async def run():
        try:
            d = await studio.create("dub", {"name": "Ducking Test", "path": str(video), "settings": {"targets": ["en"], "src_lang": "vi", "bg_volume": 1.0}})
            repo.save_entity(
                "dub", d["id"],
                lines=[{"id": 1, "start": 0.2, "end": 4.8, "speaker": "speaker1", "text": "Xin chào", "tr": {"en": "Hello"}, "audio": {"en": str(tts_wav)}}],
                speakers=[{"id": "speaker1", "name": "Người nói 1", "gender": "unknown", "age": None}],
            )
            await studio.run("dub", d["id"], "render")
            await asyncio.wait_for(studio.jobs[("dub", d["id"])], 10)
            out = studio.detail("dub", d["id"])
            assert out["status"] == "done", out["message"]
            assert out["separation"]["method"] == "speech_span_audio_ducking"
            assert "en" in out["outputs"]
            assert any("-filter_complex_script" in cmd for cmd in ffmpeg_calls)
        finally:
            await studio.close()
            await media.close()
            repo.close()

    asyncio.run(run())
