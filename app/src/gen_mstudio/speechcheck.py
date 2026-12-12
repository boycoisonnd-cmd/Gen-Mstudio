"""Actual local Vietnamese ASR and phrase QA; acoustic timing remains an estimate.

The thresholds, accent folding, number expansion, stutter and VAD contracts
derive from recovered speechcheck/vinum. The Sherpa worker is new owned code,
executed in a cancellable process instead of importing target bytecode.
"""
from __future__ import annotations

import asyncio
import contextlib
from difflib import SequenceMatcher
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile
import time
import unicodedata
import wave

import numpy as np

from ._native import native
from .config import RESOURCE_DIR
from .errors import AppError, require
from .media import check_cancel

SR = 16000
PERSISTENT_IDLE_TIMEOUT = 300.0
MODEL_NAME = "sherpa-onnx-zipformer-vi-int8-2025-04-20"
MODEL_URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{MODEL_NAME}.tar.bz2"
MODEL_FILES = {
    "encoder-epoch-12-avg-8.int8.onnx": "b3abdef7a660fea7faf5e076b3c7613b0fc98406707103784d018189bb522124",
    "decoder-epoch-12-avg-8.onnx": "d1d27cca84c824a8acf5ce6edf0f2c0880cfe295d2e69b95134de1707e1d9998",
    "joiner-epoch-12-avg-8.int8.onnx": "38ec49e1c18e4feb0cad4de13e25c83a866cf56f4a66f22e8ff579d591a69a46",
    "tokens.txt": "f536d03c2e95ebd2930cf0abec88e823bd17d3c1933da7ae6a82db3b80605e15",
}
MODEL_FOLDER = RESOURCE_DIR / "models" / "speech" / MODEL_NAME
_model_identities = {}
_install_locks: dict[str, asyncio.Lock] = {}


def default_model_folder(paths_map=None) -> Path:
    """Prefer bundled valid model, otherwise install into user data_dir/models/speech."""
    try:
        if model_ready(MODEL_FOLDER):
            return MODEL_FOLDER
    except AppError:
        pass
    if isinstance(paths_map, dict) and paths_map.get("models"):
        return Path(paths_map["models"]) / "speech" / MODEL_NAME
    if isinstance(paths_map, dict) and paths_map.get("data"):
        return Path(paths_map["data"]) / "models" / "speech" / MODEL_NAME
    return MODEL_FOLDER


def model_ready(folder=MODEL_FOLDER):
    for name, expected in MODEL_FILES.items():
        path = Path(folder) / name
        if not path.is_file():
            return False
        stat = path.stat()
        identity = (str(path.resolve()), stat.st_size, stat.st_mtime_ns, stat.st_ino)
        if _model_identities.get(str(path)) != identity:
            with path.open("rb") as source:
                digest = hashlib.file_digest(source, "sha256").hexdigest()
            if digest != expected:
                raise AppError("Mô hình nhận dạng tiếng Việt sai SHA-256", "speech_model_integrity_failed", 409, {"file": name})
            _model_identities[str(path)] = identity
    return True


async def ensure_model(folder=MODEL_FOLDER, *, cancel=None, progress=None):
    """Explicit install; only four pinned regular members are extracted."""
    import httpx
    folder = Path(folder).expanduser().resolve()
    lock = _install_locks.setdefault(str(folder), asyncio.Lock())
    async with lock:
        if model_ready(folder):
            return {"ready": True, "folder": str(folder)}
        folder.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".asr-install-", dir=folder.parent) as work:
            archive = Path(work) / "model.tar.bz2"
            got = 0
            async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
                async with client.stream("GET", MODEL_URL) as response:
                    require(response.status_code == 200, "Không tải được mô hình nhận dạng tiếng Việt", "speech_model_download_failed", 502)
                    with archive.open("xb") as target:
                        async for block in response.aiter_bytes():
                            check_cancel(cancel)
                            got += len(block)
                            require(got <= 80 * 1024 * 1024, "Archive ASR vượt ngân sách 80 MiB của phiên bản đã ghim", "speech_model_integrity_failed", 502)
                            target.write(block)
                            if progress:
                                progress(min(1, got / 60181038))
            extracted = {}
            with tarfile.open(archive, "r:bz2") as tar:
                for member in tar:
                    check_cancel(cancel)
                    name = Path(member.name).name
                    if name not in MODEL_FILES:
                        continue
                    require(member.isfile() and name not in extracted and member.size <= 80 * 1024 * 1024,
                            "Nội dung mô hình ASR không hợp lệ", "speech_model_integrity_failed", 502)
                    source = tar.extractfile(member)
                    require(source is not None, "Thiếu file mô hình ASR", "speech_model_integrity_failed", 502)
                    destination = Path(work) / name
                    digest = hashlib.sha256()
                    with source, destination.open("xb") as target:
                        while block := source.read(1024 * 1024):
                            check_cancel(cancel)
                            digest.update(block)
                            target.write(block)
                    require(digest.hexdigest() == MODEL_FILES[name], "Mô hình ASR tải về sai SHA-256", "speech_model_integrity_failed", 502)
                    extracted[name] = destination
            require(set(extracted) == set(MODEL_FILES), "Archive thiếu file mô hình ASR", "speech_model_integrity_failed", 502)
            folder.mkdir(parents=True, exist_ok=True)
            for name, source in extracted.items():
                check_cancel(cancel)
                destination = folder / name
                if destination.exists():
                    if destination.is_file():
                        with destination.open("rb") as existing:
                            if hashlib.file_digest(existing, "sha256").hexdigest() == MODEL_FILES[name]:
                                continue
                    raise AppError("File mô hình ASR đã tồn tại nhưng sai SHA-256; kiểm tra trước khi cài", "speech_model_conflict", 409)
                source.replace(destination)
            (folder / "provenance.json").write_text(json.dumps({"url": MODEL_URL, "files": MODEL_FILES, "archive_bytes": got,
                "license": "Apache-2.0", "source": "https://github.com/k2-fsa/sherpa-onnx", "verified_at": time.time()}, indent=2))
        return {"ready": model_ready(folder), "folder": str(folder)}


_DIGITS = "không một hai ba bốn năm sáu bảy tám chín".split()


def number_words(number):
    number = int(number)
    if number < 0:
        return "âm " + number_words(-number)
    if number == 0:
        return _DIGITS[0]
    if number >= 10 ** 12:
        return " ".join(_DIGITS[int(c)] for c in str(number))
    groups = []
    while number:
        groups.append(number % 1000)
        number //= 1000
    parts = []
    for i in reversed(range(len(groups))):
        value = groups[i]
        if not value:
            continue
        h, t, u = value // 100, value // 10 % 10, value % 10
        group = [_DIGITS[h], "trăm"] if h or i != len(groups) - 1 else []
        if t == 0:
            if u and group:
                group += ["lẻ"]
            if u:
                group += [_DIGITS[u]]
        else:
            group += ["mười"] if t == 1 else [_DIGITS[t], "mươi"]
            if u:
                group += ["mốt" if u == 1 and t > 1 else "tư" if u == 4 and t > 1 else "lăm" if u == 5 else _DIGITS[u]]
        parts += group + (["", "nghìn", "triệu", "tỷ"][i:i + 1] if i else [])
    return " ".join(parts)


def spoken_numbers(text):
    text = re.sub(r"(?<=\d)\s*[x×]\s*(?=\d)", " nhân ", str(text or ""))
    text = re.sub(r"(?<=\d)\s*[-–]\s*(?=\d)", " đến ", text)
    def replace(match):
        raw = match.group()
        if re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", raw):
            return number_words(int(re.sub(r"[.,]", "", raw)))
        if re.search(r"[.,]", raw):
            a, b = re.split(r"[.,]", raw)
            return number_words(a) + " phẩy " + " ".join(_DIGITS[int(c)] for c in b)
        return number_words(raw)
    text = re.sub(r"(?<!\w)\d{1,3}(?:[.,]\d{3})+|(?<!\w)\d+(?:[.,]\d+)?", replace, text)
    return re.sub(r"%", " phần trăm ", text)


def words(text):
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFC", spoken_numbers(text).casefold()), re.UNICODE)


def folded_words(text):
    return ["".join(c for c in unicodedata.normalize("NFD", word.replace("đ", "d")) if unicodedata.category(c) != "Mn") for word in words(text)]


def line_match(expected, heard):
    exp, got = folded_words(expected), folded_words(heard)
    if not exp:
        return (1., 0.) if not got else (0., float(len(got)))
    matches = sum(block.size for block in SequenceMatcher(None, exp, got, autojunk=False).get_matching_blocks())
    return matches / len(exp), max(0, len(got) - matches) / len(exp)


def stutter(expected, heard):
    exp, got = folded_words(expected), folded_words(heard)
    for n in (4, 3, 2):
        for i in range(len(got) - 2 * n + 1):
            phrase = got[i:i + n]
            if phrase != got[i + n:i + 2 * n]:
                continue
            if any(exp[j:j + 2 * n] == phrase + phrase for j in range(len(exp) - 2 * n + 1)):
                continue
            if any(exp[j:j + n] == phrase for j in range(len(exp) - n + 1)):
                return " ".join(words(heard)[i:i + n])
    return ""


def transcript_check(expected, heard):
    match, extra = line_match(expected, heard)
    repeated = stutter(expected, heard)
    issue = "no_speech" if not words(heard) and words(expected) else "wrong_text" if match < .6 else "extra" if extra > .8 else "stutter" if repeated else "partial" if match < .85 else None
    return {"status": "fail" if issue not in (None, "partial") else "pass", "ok": issue in (None, "partial"), "issue": issue,
            "issues": [issue] if issue else [], "match": round(match, 5), "extra": round(extra, 5), "stutter": repeated,
            "heard": heard, "expected": expected, "normalization": "Vietnamese numbers, Unicode/accent folding, ordered word matching"}


def voice_class(voice="", gender="", age=None):
    text = str(voice or "").casefold()
    try:
        years = float(age) if age not in (None, "") else None
    except (ValueError, TypeError):
        years = None
    if years is not None and years < 12 or years is None and re.search(r"\b(child|kid|boy|girl)\b", text):
        return "child"
    if str(gender).casefold() in {"male", "man", "nam"} or re.search(r"\b(male|man|father|grandfather)\b", text):
        return "male"
    if str(gender).casefold() in {"female", "woman", "nữ", "nu"} or re.search(r"\b(female|woman|mother|grandmother|lady)\b", text):
        return "female"
    return ""


def voiced_frames(x):
    x = np.asarray(x, dtype=np.float32)
    if len(x) < 512:
        return np.zeros(0), np.zeros(0, bool), np.zeros(0), np.zeros(0)
    return native().voiced_frames_f32(np.ascontiguousarray(x, dtype=np.float32), SR)


def speech_spans(x, gap=.35, min_len=.12):
    t, voiced, _, db = voiced_frames(x)
    if voiced.any():
        voiced &= db >= float(np.percentile(db[voiced], 95)) - 24
    spans = []
    for at, active in zip(t, voiced):
        if not active:
            continue
        if spans and at - spans[-1][1] <= gap:
            spans[-1][1] = float(at + .016)
        else:
            spans.append([max(0., float(at - .016)), float(at + .016)])
    return [[round(a, 3), round(min(len(x) / SR, b), 3)] for a, b in spans if b - a >= min_len]


async def load_audio(media, path, *, span=None, cancel=None, max_seconds=120):
    check_cancel(cancel)
    require(math.isfinite(max_seconds) and 1 <= max_seconds <= 600, "speech_max_seconds phải từ 1 đến 600 giây", "invalid_speech_window")
    info = await media.probe(path)
    require(info["audio"], "Clip không có luồng âm thanh", "no_audio", 422)
    start, end = map(float, span) if span is not None else (0., info["duration"])
    require(0 <= start < end and end - start <= max_seconds, "Đoạn kiểm giọng vượt cửa sổ phân tích; chia clip hoặc tăng speech_max_seconds", "speech_window_exceeded", 409)
    raw = await media.command([media._tool(), "-v", "error", "-nostdin", "-ss", str(start), "-i", str(path), "-t", str(end - start),
                               "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], cancel=cancel, timeout=120,
                              output_limit=math.ceil(max_seconds * SR * 4) + 4096)
    return np.frombuffer(raw, dtype="<f4").copy()


def _use_one_shot(media) -> bool:
    if os.environ.get("GEN_MSTUDIO_ONE_SHOT_ASR", "").strip().lower() in {"1", "true", "yes"}:
        return True
    if not hasattr(media, "_stop") or not hasattr(media, "_processes"):
        return True
    if "command" in getattr(media, "__dict__", {}):
        return True
    cmd_attr = getattr(type(media), "command", None)
    if getattr(cmd_attr, "__qualname__", None) != "MediaService.command":
        return True
    return False


class PersistentSpeechWorker:
    """Long-lived Sherpa-ONNX worker process reused across ASR requests."""

    def __init__(self, media, *, idle_timeout: float = PERSISTENT_IDLE_TIMEOUT):
        self._media = media
        self.idle_timeout = float(idle_timeout)
        self._lock = asyncio.Lock()
        self._process: asyncio.subprocess.Process | None = None
        self._folder: str | None = None
        self._last_used: float = 0.0
        self._idle_task: asyncio.Task | None = None
        self._busy: bool = False

    @property
    def pid(self) -> int | None:
        if self._process is not None and self._process.returncode is None:
            return self._process.pid
        return None

    @property
    def running(self) -> bool:
        return self._process is not None and self._process.returncode is None

    def _cancel_idle_timer(self) -> None:
        task = self._idle_task
        self._idle_task = None
        if task is not None and not task.done():
            task.cancel()

    def _schedule_idle_timer(self) -> None:
        self._cancel_idle_timer()
        if self.idle_timeout <= 0 or not self.running:
            return
        timeout = self.idle_timeout

        async def _reap() -> None:
            try:
                await asyncio.sleep(timeout)
            except asyncio.CancelledError:
                return
            if self._busy:
                return
            async with self._lock:
                if not self._busy and self.running and (time.monotonic() - self._last_used) >= self.idle_timeout:
                    await self._stop_process(graceful=True)

        self._idle_task = asyncio.create_task(_reap())

    async def _stop_process(self, *, graceful: bool = False) -> None:
        proc = self._process
        self._process = None
        self._folder = None
        if proc is None:
            return
        try:
            if graceful and proc.returncode is None and proc.stdin is not None and not proc.stdin.is_closing():
                with contextlib.suppress(OSError, ConnectionError):
                    proc.stdin.write(b'{"cmd":"quit"}\n')
                    await proc.stdin.drain()
                    proc.stdin.close()
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(proc.wait(), 1.5)
            if proc.returncode is None:
                await self._media._stop(proc)
        finally:
            if proc.stdin is not None and not proc.stdin.is_closing():
                with contextlib.suppress(OSError):
                    proc.stdin.close()
            self._media._processes.discard(proc)

    async def _ensure_started(self, folder: str) -> tuple[asyncio.subprocess.Process, bool]:
        reused = False
        if self._process is not None:
            if self._process.returncode is not None or self._folder != folder:
                await self._stop_process(graceful=self._process.returncode is None)
            else:
                reused = True
        if self._process is None:
            env = os.environ.copy()
            env.setdefault("PYTHONUTF8", "1")
            env.setdefault("PYTHONIOENCODING", "utf-8")
            proc = await asyncio.create_subprocess_exec(
                *persistent_worker_argv(folder),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                start_new_session=os.name == "posix",
                limit=4 * 1024 * 1024,
                env=env,
            )
            self._process = proc
            self._folder = folder
            self._media._processes.add(proc)
        return self._process, reused

    async def _acquire_lock(self, cancel: asyncio.Event | None) -> None:
        check_cancel(cancel)
        if cancel is None:
            await self._lock.acquire()
            return
        acq = asyncio.create_task(self._lock.acquire())
        stopper = asyncio.create_task(cancel.wait())
        try:
            done, _ = await asyncio.wait({acq, stopper}, return_when=asyncio.FIRST_COMPLETED)
            if stopper in done:
                if acq in done:
                    self._lock.release()
                else:
                    acq.cancel()
                    await asyncio.gather(acq, return_exceptions=True)
                check_cancel(cancel)
        finally:
            if not stopper.done():
                stopper.cancel()
            await asyncio.gather(stopper, return_exceptions=True)

    async def _exchange(self, proc: asyncio.subprocess.Process, raw_req: bytes, *,
                        cancel: asyncio.Event | None, timeout: float, output_limit: int) -> dict | None:
        assert proc.stdin is not None and proc.stdout is not None
        try:
            proc.stdin.write(raw_req)
            await proc.stdin.drain()
        except (OSError, ConnectionError):
            await self._stop_process(graceful=False)
            return None

        deadline = time.monotonic() + timeout
        seen_bytes = 0
        marker = "SPEECH_RESULT:"
        stopper = asyncio.create_task(cancel.wait()) if cancel is not None else None
        try:
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    await self._stop_process(graceful=False)
                    raise AppError("Xử lý media vượt thời gian chờ", "media_timeout", 504)
                reader = asyncio.create_task(proc.stdout.readline())
                waits = {reader, *([stopper] if stopper else [])}
                try:
                    done, _ = await asyncio.wait(waits, timeout=remaining, return_when=asyncio.FIRST_COMPLETED)
                    if not done:
                        reader.cancel()
                        await asyncio.gather(reader, return_exceptions=True)
                        await self._stop_process(graceful=False)
                        raise AppError("Xử lý media vượt thời gian chờ", "media_timeout", 504)
                    if stopper is not None and stopper in done:
                        reader.cancel()
                        await asyncio.gather(reader, return_exceptions=True)
                        await self._stop_process(graceful=False)
                        check_cancel(cancel)
                    line = reader.result()
                except asyncio.CancelledError:
                    reader.cancel()
                    await asyncio.gather(reader, return_exceptions=True)
                    await asyncio.shield(self._stop_process(graceful=False))
                    raise
                if not line:
                    await self._stop_process(graceful=False)
                    if seen_bytes == 0:
                        return None
                    raise AppError("Bộ nhận dạng dừng đột ngột", "speech_inference_failed", 502)
                seen_bytes += len(line)
                if seen_bytes > output_limit:
                    await self._stop_process(graceful=False)
                    raise AppError("Công cụ media xuất quá nhiều dữ liệu chẩn đoán", "media_output_limit", 502,
                                   {"max_output_bytes": output_limit})
                text = line.decode("utf-8", "replace").rstrip("\r\n")
                if text.startswith(marker):
                    data = json.loads(text[len(marker):])
                    if isinstance(data, dict) and data.get("error"):
                        raise AppError(str(data["error"]), str(data.get("code") or "speech_inference_failed"), 502)
                    self._last_used = time.monotonic()
                    return data
        finally:
            if stopper is not None:
                stopper.cancel()
                await asyncio.gather(stopper, return_exceptions=True)

    async def request(self, folder, payload: dict, *, cancel: asyncio.Event | None = None,
                      timeout: float = 120.0, output_limit: int = 4 * 1024 * 1024) -> dict:
        target_folder = str(Path(folder).expanduser().resolve())
        raw_req = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        await self._acquire_lock(cancel)
        try:
            self._busy = True
            self._cancel_idle_timer()
            check_cancel(cancel)
            proc, reused = await self._ensure_started(target_folder)
            result = await self._exchange(proc, raw_req, cancel=cancel, timeout=timeout, output_limit=output_limit)
            if result is None and reused:
                check_cancel(cancel)
                proc, _ = await self._ensure_started(target_folder)
                result = await self._exchange(proc, raw_req, cancel=cancel, timeout=timeout, output_limit=output_limit)
            require(result is not None, "Bộ nhận dạng dừng đột ngột", "speech_inference_failed", 502)
            return result
        finally:
            self._busy = False
            if self.running:
                self._schedule_idle_timer()
            self._lock.release()

    async def close(self) -> None:
        self._cancel_idle_timer()
        async with self._lock:
            await self._stop_process(graceful=True)


def _get_speech_worker(media) -> PersistentSpeechWorker:
    worker = getattr(media, "_speech_worker", None)
    if worker is None:
        worker = PersistentSpeechWorker(media)
        media._speech_worker = worker
    return worker


async def transcribe_batch(media, clips, output_dir, *, folder=MODEL_FOLDER, cancel=None):
    """Transcribe multiple PCM float32 clips in a single Sherpa worker process (loads ONNX once)."""
    require(model_ready(folder), "Chưa cài mô hình nhận dạng tiếng Việt; tải bộ ASR hoặc chọn speech_provider=muse", "speech_model_required", 409)
    if not clips:
        return []
    Path(output_dir).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".speech-", dir=output_dir) as temp:
        files = []
        for idx, samples in enumerate(clips):
            wav_path = Path(temp) / f"seg-{idx:04d}.wav"
            with wave.open(str(wav_path), "wb") as target:
                target.setparams((1, 2, SR, 0, "NONE", "not compressed"))
                target.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
            files.append(str(wav_path))
        if not _use_one_shot(media):
            data = await _get_speech_worker(media).request(folder, {"files": files}, cancel=cancel, timeout=300, output_limit=4 * 1024 * 1024)
        else:
            manifest = Path(temp) / "batch.json"
            manifest.write_text(json.dumps({"files": files}), encoding="utf-8")
            if not hasattr(media, "_speech_slots"):
                media._speech_slots = asyncio.Semaphore(2)
            while media._speech_slots.locked():
                check_cancel(cancel)
                await asyncio.sleep(.1)
            check_cancel(cancel)
            await media._speech_slots.acquire()
            try:
                check_cancel(cancel)
                result_file = Path(temp) / "result.json"
                raw = await media.command(worker_argv(manifest, folder, result_file), cancel=cancel, timeout=300, output_limit=4 * 1024 * 1024)
            finally:
                media._speech_slots.release()
            if getattr(sys, "frozen", False):
                require(result_file.is_file() and result_file.stat().st_size <= 4 * 1024 * 1024,
                        "Bộ nhận dạng đóng gói không trả file kết quả", "speech_inference_failed", 502)
                data = json.loads(result_file.read_text(encoding="utf-8"))
            else:
                marker = "SPEECH_RESULT:"
                lines = [line[len(marker):] for line in raw.decode("utf-8", "replace").splitlines() if line.startswith(marker)]
                require(bool(lines), "Bộ nhận dạng không trả kết quả", "speech_inference_failed", 502)
                data = json.loads(lines[-1])
        items = data.get("items")
        require(isinstance(items, list) and len(items) == len(clips), "Kết quả nhận dạng batch không khớp số đoạn", "speech_inference_failed", 502)
        return items


async def transcribe(media, samples, output_dir, *, folder=MODEL_FOLDER, cancel=None):
    require(model_ready(folder), "Chưa cài mô hình nhận dạng tiếng Việt; tải bộ ASR hoặc chọn speech_provider=muse", "speech_model_required", 409,
            )
    Path(output_dir).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".speech-", dir=output_dir) as temp:
        audio = Path(temp) / "input.wav"
        with wave.open(str(audio), "wb") as target:
            target.setparams((1, 2, SR, 0, "NONE", "not compressed"))
            target.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
        if not _use_one_shot(media):
            return await _get_speech_worker(media).request(folder, {"file": str(audio)}, cancel=cancel, timeout=120, output_limit=1024 * 1024)
        if not hasattr(media, "_speech_slots"):
            media._speech_slots = asyncio.Semaphore(2)
        while media._speech_slots.locked():
            check_cancel(cancel)
            await asyncio.sleep(.1)
        check_cancel(cancel)
        await media._speech_slots.acquire()
        try:
            check_cancel(cancel)
            result_file = Path(temp) / "result.json"
            raw = await media.command(worker_argv(audio, folder, result_file), cancel=cancel, timeout=120, output_limit=1024 * 1024)
        finally:
            media._speech_slots.release()
        if getattr(sys, "frozen", False):
            require(result_file.is_file() and result_file.stat().st_size <= 1024 * 1024,
                    "Bộ nhận dạng đóng gói không trả file kết quả", "speech_inference_failed", 502)
            return json.loads(result_file.read_text(encoding="utf-8"))
        marker = "SPEECH_RESULT:"
        lines = [line[len(marker):] for line in raw.decode("utf-8", "replace").splitlines() if line.startswith(marker)]
        require(bool(lines), "Bộ nhận dạng không trả kết quả", "speech_inference_failed", 502)
        return json.loads(lines[-1])


def worker_argv(audio, folder, result_path=None):
    if getattr(sys, "frozen", False):
        return [sys.executable, "--speech-worker", str(audio), str(folder), str(result_path or Path(audio).with_suffix(".speech-result.json"))]
    return [sys.executable, "-m", "gen_mstudio.speechcheck", "--worker", str(audio), str(folder)]


def persistent_worker_argv(folder):
    if getattr(sys, "frozen", False):
        return [sys.executable, "--speech-persistent-worker", str(folder)]
    return [sys.executable, "-m", "gen_mstudio.speechcheck", "--persistent-worker", str(folder)]


async def check_speech(media, providers, clip_path, expected_lines, settings, output_dir, cancel=None):
    expected_lines = [line for line in expected_lines if str(line.get("text") or "").strip()]
    expected = " ".join(str(line["text"]) for line in expected_lines)
    if not expected:
        return {"status": "pass", "ok": True, "issue": None, "issues": [], "heard": "", "alignment": [], "reason": "no_dialogue_expected"}
    try:
        samples = await load_audio(media, clip_path, cancel=cancel, max_seconds=float(settings.get("speech_max_seconds") or 120))
        spans = speech_spans(samples)
        acoustic = {"speech": [spans[0][0], spans[-1][1]] if spans else None, "parts": spans,
                    "voiced": round(sum(b - a for a, b in spans), 3), "dur": round(len(samples) / SR, 3),
                    "timing_method": "energy_periodicity_estimate_not_word_alignment"}
        _, mask, pitches, _ = voiced_frames(samples)
        values = pitches[mask & (pitches > 0)]
        acoustic["f0"] = round(float(np.median(values)), 2) if len(values) >= 15 else None
        if not len(samples) or float(np.sqrt(np.mean(samples ** 2))) < 1e-5:
            return {"status": "fail", "ok": False, "issue": "no_speech", "issues": ["no_speech"], "heard": "", "alignment": [], "engine": "digital_silence", **acoustic}
        provider = str(settings.get("speech_provider") or "local")
        if provider == "muse":
            accounts = [a for a in providers.repo.accounts() if a.get("enabled") and a["id"] not in providers.held_accounts]
            require(accounts, "Chưa có tài khoản để nhận dạng bằng Muse", "speech_account_required", 409)
            Path(output_dir).mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(prefix=".speech-", dir=output_dir) as temp:
                audio = Path(temp) / "speech.wav"
                with wave.open(str(audio), "wb") as target:
                    target.setparams((1, 2, SR, 0, "NONE", "not compressed"))
                    target.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
                raw = await providers.ask(accounts[0]["id"], 'Transcribe only the actual audible words in this audio. Do not invent missing words. Return JSON {"text":"..."}.', refs=[str(audio)], cancel=cancel)
            text = str(raw).strip()
            if text.startswith("```"):
                text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
            value = json.loads(text)
            require(isinstance(value, dict) and isinstance(value.get("text"), str), "Muse trả bản chép lời không hợp lệ", "speech_inference_failed", 502)
            result = {"text": value["text"], "tokens": [], "timestamps": []}
            engine = "muse_audio_transcription"
        else:
            require(provider == "local", "speech_provider phải là local hoặc muse", "invalid_speech_provider")
            result = await transcribe(media, samples, output_dir, folder=settings.get("speech_model_dir") or MODEL_FOLDER, cancel=cancel)
            engine = "sherpa_zipformer_vi_int8"
        qa = transcript_check(expected, result["text"])
        if len({line.get("speaker") for line in expected_lines}) == 1:
            line = expected_lines[0]
            profile = line.get("voice_profile") or (settings.get("voice_profiles") or {}).get(line.get("speaker")) or line
            if isinstance(profile, dict):
                category = voice_class(profile.get("voice"), profile.get("gender"), profile.get("age"))
                low, high = {"male": (None, 185), "female": (150, None), "child": (200, None)}.get(category, (None, None))
                pitch = acoustic["f0"]
                acoustic["voice_profile"] = {"class": category or None, "f0_range": [low, high],
                    "method": "expected_profile_pitch_range_heuristic", "limitation": "Pitch ranges overlap between people; this does not identify gender or speaker identity."}
                if qa["issue"] in (None, "partial") and pitch and (low and pitch < low or high and pitch > high):
                    qa.update(status="fail", ok=False, issue="voice", issues=["voice"])
        alignment = []
        # Boundaries follow measured speech, not recognizer token emission times.
        if spans:
            durations = [max(1, len(words(line["text"]))) for line in expected_lines]
            position = spans[0][0]
            total = spans[-1][1] - position
            for line, weight in zip(expected_lines, durations):
                end = position + total * weight / sum(durations)
                alignment.append({"speaker": line.get("speaker"), "text": line["text"], "start": round(position, 3), "end": round(end, 3),
                                  "method": "single_line_vad" if len(expected_lines) == 1 else "word_weighted_estimate", "estimated": True})
                position = end
        return {**qa, **acoustic, "engine": engine, "alignment": alignment, "tokens": result.get("tokens", []),
                "token_timestamps": result.get("timestamps", []), "token_timestamp_kind": "decoder_emission_not_word_boundaries"}
    except AppError as exc:
        if exc.code == "cancelled":
            raise
        return {"status": "fail" if exc.code == "no_audio" else "unknown", "ok": False, "issue": "no_speech" if exc.code == "no_audio" else None,
                "issues": ["no_speech"] if exc.code == "no_audio" else [], "heard": "", "alignment": [], "reason": exc.code, "message": exc.message}
    except (ValueError, TypeError, KeyError) as exc:
        return {"status": "unknown", "ok": False, "issue": None, "issues": [], "heard": "", "alignment": [],
                "reason": "speech_inference_failed", "message": "Bản chép lời hoặc cấu hình nhận dạng không hợp lệ"}


def _decode_wav(rec, wav_path):
    with wave.open(str(wav_path), "rb") as source:
        require(source.getframerate() == SR and source.getnchannels() == 1 and source.getsampwidth() == 2, "Invalid ASR WAV")
        samples = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").astype(np.float32) / 32768
    stream = rec.create_stream()
    stream.accept_waveform(SR, np.concatenate([samples, np.zeros(int(.3 * SR), np.float32)]))
    rec.decode_stream(stream)
    result = stream.result
    return {"text": result.text, "tokens": list(result.tokens), "timestamps": list(result.timestamps)}


def _create_recognizer(folder):
    import sherpa_onnx
    require(model_ready(folder), "Missing ASR model")
    folder = Path(folder)
    return sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(folder / next(n for n in MODEL_FILES if n.startswith("encoder"))),
        decoder=str(folder / next(n for n in MODEL_FILES if n.startswith("decoder"))),
        joiner=str(folder / next(n for n in MODEL_FILES if n.startswith("joiner"))),
        tokens=str(folder / "tokens.txt"),
        num_threads=2,
        sample_rate=SR,
        feature_dim=80,
        decoding_method="greedy_search",
        model_type="zipformer",
    )


def _worker(audio, folder, result_path=None):
    rec = _create_recognizer(folder)
    audio_path = Path(audio)
    if audio_path.suffix.lower() == ".json":
        manifest = json.loads(audio_path.read_text(encoding="utf-8"))
        items = [_decode_wav(rec, item) for item in manifest.get("files") or []]
        value = json.dumps({"items": items}, ensure_ascii=False)
    else:
        value = json.dumps(_decode_wav(rec, audio_path), ensure_ascii=False)
    if result_path is not None:
        with Path(result_path).open("x", encoding="utf-8") as output:
            output.write(value)
    else:
        print("SPEECH_RESULT:" + value)


def _persistent_worker(folder):
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    rec = _create_recognizer(folder)
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            if not isinstance(req, dict):
                raise ValueError("Invalid ASR worker request")
            cmd = req.get("cmd")
            if cmd == "ping":
                payload = {"ok": True, "pid": os.getpid()}
            elif cmd == "quit":
                print("SPEECH_RESULT:" + json.dumps({"ok": True, "quit": True}, ensure_ascii=False), flush=True)
                break
            elif "files" in req:
                items = [_decode_wav(rec, item) for item in (req.get("files") or [])]
                payload = {"items": items}
            elif "file" in req:
                payload = _decode_wav(rec, req["file"])
            else:
                raise ValueError("Unknown ASR worker command")
        except Exception as exc:
            payload = {"error": str(exc), "code": getattr(exc, "code", "speech_inference_failed")}
        print("SPEECH_RESULT:" + json.dumps(payload, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--persistent-worker":
        _persistent_worker(sys.argv[2])
    elif len(sys.argv) == 4 and sys.argv[1] == "--worker":
        _worker(sys.argv[2], sys.argv[3])
    else:
        require(False, "Internal speech worker arguments required")
