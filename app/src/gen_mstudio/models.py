"""Explicit, pinned public model assets; inference never triggers a download.

OpenCV Zoo publishes YuNet (MIT) and SFace (Apache-2.0). WeSpeaker's
VoxCeleb model (CC-BY-4.0) is distributed by the official sherpa-onnx project.
Hashes identify the assets, independently of their mutable download endpoints.
"""
from __future__ import annotations

import asyncio
from dataclasses import asdict, dataclass
import hashlib
import json
from pathlib import Path
import time
import uuid

import httpx

from .errors import AppError, require
from .media import check_cancel
from .config import RESOURCE_DIR


@dataclass(frozen=True)
class ModelSpec:
    filename: str
    url: str
    sha256: str
    bytes: int
    license: str
    source: str


MODEL_SPECS = {
    "yunet": ModelSpec("face_detection_yunet_2023mar.onnx",
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4", 232589, "MIT",
        "https://github.com/opencv/opencv_zoo/tree/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet"),
    "sface": ModelSpec("face_recognition_sface_2021dec.onnx",
        "https://media.githubusercontent.com/media/opencv/opencv_zoo/ba91a3b91d00d76e86540d4013f944bd6b514e39/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
        "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79", 38696353, "Apache-2.0",
        "https://github.com/opencv/opencv_zoo/tree/ba91a3b91d00d76e86540d4013f944bd6b514e39/models/face_recognition_sface"),
    "wespeaker": ModelSpec("wespeaker_en_voxceleb_resnet34.onnx",
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx",
        "6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8", 26534404, "CC-BY-4.0",
        "https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models"),
}


def file_digest(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


class ModelStore:
    def __init__(self, paths, *, folder=None, specs=None, client=None):
        self.folder = Path(folder or paths.get("models") or RESOURCE_DIR / "models" / "quality").resolve()
        self.specs = dict(MODEL_SPECS if specs is None else specs)
        self.client = client
        self._locks = {}
        self._validated = {}

    def _spec(self, name):
        require(name in self.specs, "Mô hình không được hỗ trợ", "unknown_model")
        return self.specs[name]

    def path(self, name):
        spec = self._spec(name)
        path = self.folder / spec.filename
        if not path.is_file():
            raise AppError("Chưa tải mô hình QA: " + name, "quality_model_required", 409,
                           {"model": name, "path": str(path), "url": spec.url, "sha256": spec.sha256})
        stat = path.stat()
        identity = (stat.st_size, stat.st_mtime_ns, stat.st_ino)
        if self._validated.get(name) != identity:
            if stat.st_size != spec.bytes or file_digest(path) != spec.sha256:
                raise AppError("Mô hình QA hỏng hoặc sai phiên bản: " + name, "model_integrity_failed", 409,
                               {"model": name, "path": str(path), "expected_sha256": spec.sha256})
            self._validated[name] = identity
        return path

    def status(self):
        rows = {}
        for name, spec in self.specs.items():
            try:
                path = self.path(name)
                rows[name] = {"available": True, "path": str(path), **asdict(spec)}
            except AppError as exc:
                rows[name] = {"available": False, "code": exc.code, "message": exc.message, **asdict(spec)}
        return rows

    async def ensure(self, names=None, *, cancel=None, progress=None):
        names = list(self.specs) if names is None else list(names)
        for name in names:
            spec = self._spec(name)
            async with self._locks.setdefault(name, asyncio.Lock()):
                check_cancel(cancel)
                try:
                    self.path(name)
                    continue
                except AppError as exc:
                    # An unknown file is retained; never silently replace an invalid installation.
                    if exc.code != "quality_model_required":
                        raise
                self.folder.mkdir(parents=True, exist_ok=True)
                temporary = self.folder / (spec.filename + "." + uuid.uuid4().hex + ".part")
                own_client = self.client is None
                client = self.client or httpx.AsyncClient(timeout=httpx.Timeout(120, connect=20), follow_redirects=True)
                try:
                    got, digest = 0, hashlib.sha256()
                    async with client.stream("GET", spec.url) as response:
                        if response.status_code != 200:
                            raise AppError("Không tải được mô hình QA", "model_download_failed", 502,
                                           {"model": name, "http_status": response.status_code})
                        with temporary.open("xb") as out:
                            async for block in response.aiter_bytes():
                                check_cancel(cancel)
                                got += len(block)
                                require(got <= spec.bytes, "Mô hình tải về vượt kích thước đã công bố", "model_integrity_failed", 502)
                                digest.update(block)
                                out.write(block)
                                if progress:
                                    progress(name, got / spec.bytes)
                    if got != spec.bytes or digest.hexdigest() != spec.sha256:
                        raise AppError("Sai SHA-256 mô hình QA tải về", "model_integrity_failed", 502, {"model": name})
                    check_cancel(cancel)
                    temporary.replace(self.folder / spec.filename)
                    manifest = self.folder / (name + ".provenance.json")
                    record = {"name": name, **asdict(spec), "downloaded_at": time.time(), "verified": True}
                    manifest.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
                    self.path(name)
                except httpx.HTTPError as exc:
                    raise AppError("Không tải được mô hình QA; kiểm tra kết nối rồi thử lại", "model_download_failed", 502,
                                   {"model": name, "reason": type(exc).__name__}) from exc
                finally:
                    temporary.unlink(missing_ok=True)
                    if own_client:
                        await client.aclose()
        return self.status()
