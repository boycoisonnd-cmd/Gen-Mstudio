import asyncio
import hashlib
import json

import httpx
import pytest

from gen_mstudio.errors import AppError
from gen_mstudio.models import ModelSpec, ModelStore


def store(tmp_path, content, handler):
    spec = ModelSpec("fixture.onnx", "https://models.example/fixture.onnx", hashlib.sha256(content).hexdigest(),
                     len(content), "Fixture-only", "https://models.example/source")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return ModelStore({"data": tmp_path}, folder=tmp_path / "models", specs={"fixture": spec}, client=client), client


@pytest.mark.asyncio
async def test_model_download_integrity_provenance_and_no_implicit_network(tmp_path):
    payload, calls = b"controlled-model-bytes", []
    def handler(request):
        calls.append(request.url)
        return httpx.Response(200, content=payload)
    models, client = store(tmp_path, payload, handler)
    try:
        assert not models.status()["fixture"]["available"] and calls == []
        with pytest.raises(AppError) as exc:
            models.path("fixture")
        assert exc.value.code == "quality_model_required" and calls == []
        await models.ensure()
        assert models.path("fixture").read_bytes() == payload
        manifest = json.loads((models.folder / "fixture.provenance.json").read_text())
        assert manifest["verified"] and manifest["sha256"] == hashlib.sha256(payload).hexdigest()
        assert manifest["license"] == "Fixture-only" and manifest["downloaded_at"]
        await models.ensure()
        assert len(calls) == 1
        reopened = ModelStore({"data": tmp_path}, folder=models.folder, specs=models.specs)
        assert reopened.status()["fixture"]["available"]
        reopened.path("fixture").write_bytes(b"x" * len(payload))
        with pytest.raises(AppError) as exc:
            reopened.path("fixture")
        assert exc.value.code == "model_integrity_failed"
        with pytest.raises(AppError):
            await models.ensure()
        assert len(calls) == 1  # Bad existing data is retained for explicit recovery.
    finally:
        await client.aclose()


@pytest.mark.parametrize("received", [b"truncated", b"a" * 100, b"wrong-content-same-size"])
@pytest.mark.asyncio
async def test_bad_download_never_publishes_or_leaves_partial_model(tmp_path, received):
    models, client = store(tmp_path, b"controlled-model-bytes", lambda r: httpx.Response(200, content=received))
    try:
        with pytest.raises(AppError) as exc:
            await models.ensure()
        assert exc.value.code == "model_integrity_failed"
        assert list(models.folder.iterdir()) == []
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_cancelled_download_has_no_claimed_asset_or_provenance(tmp_path):
    event = asyncio.Event()
    payload = b"model-content"
    models, client = store(tmp_path, payload, lambda r: httpx.Response(200, content=payload))
    try:
        with pytest.raises(AppError) as exc:
            await models.ensure(cancel=event, progress=lambda name, fraction: event.set())
        assert exc.value.code == "cancelled"
        assert list(models.folder.iterdir()) == []
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_model_download_http_failure_reports_status_not_success(tmp_path):
    models, client = store(tmp_path, b"model", lambda r: httpx.Response(403, content=b"denied"))
    try:
        with pytest.raises(AppError) as exc:
            await models.ensure()
        assert exc.value.code == "model_download_failed" and exc.value.details["http_status"] == 403
        assert list(models.folder.iterdir()) == []
    finally:
        await client.aclose()
