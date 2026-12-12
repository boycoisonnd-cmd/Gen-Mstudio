"""Tests for PersistentSpeechWorker lifecycle, protocol, fallback, and concurrent QA locks."""
from __future__ import annotations

import asyncio
import io
import json
import os
from pathlib import Path
import sys
import threading
import wave

import numpy as np
import pytest

from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.quality import QualityService
import gen_mstudio.speechcheck as speechcheck
from gen_mstudio.speechcheck import (
    MODEL_FOLDER,
    PersistentSpeechWorker,
    SR,
    _persistent_worker,
    _use_one_shot,
    default_model_folder,
    model_ready,
    persistent_worker_argv,
    transcribe,
    transcribe_batch,
)


STUB_WORKER_SCRIPT = r"""
import json
import os
import sys
import time
import wave

if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

folder = sys.argv[1]
delay = float(os.environ.get("STUB_ASR_DELAY", "0"))
pid = os.getpid()

# Emit a non-protocol log line to verify the client ignores stray stdout/stderr logs.
print("onnxruntime: initialized zipformer for " + folder, flush=True)

def decode_one(path):
    if delay > 0:
        time.sleep(delay)
    with wave.open(str(path), "rb") as wf:
        frames = wf.getnframes()
        sr = wf.getframerate()
    return {
        "text": f"Xin chào pid={pid} frames={frames} sr={sr}",
        "tokens": ["Xin", "chào"],
        "timestamps": [0.1, 0.4],
        "pid": pid,
        "folder": folder,
    }

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    req = json.loads(line)
    cmd = req.get("cmd")
    if cmd == "ping":
        payload = {"ok": True, "pid": pid, "folder": folder}
    elif cmd == "quit":
        print("SPEECH_RESULT:" + json.dumps({"ok": True, "quit": True}, ensure_ascii=False), flush=True)
        break
    elif "files" in req:
        payload = {"items": [decode_one(p) for p in req["files"]], "pid": pid}
    elif "file" in req:
        payload = decode_one(req["file"])
    else:
        payload = {"error": "unknown command", "code": "speech_inference_failed"}
    print("SPEECH_RESULT:" + json.dumps(payload, ensure_ascii=False), flush=True)
"""


@pytest.fixture
def stub_worker(tmp_path, monkeypatch):
    script = tmp_path / "stub_asr_worker.py"
    script.write_text(STUB_WORKER_SCRIPT, encoding="utf-8")
    monkeypatch.setattr(speechcheck, "model_ready", lambda folder=MODEL_FOLDER: True)
    monkeypatch.setattr(speechcheck, "persistent_worker_argv", lambda folder: [sys.executable, str(script), str(folder)])
    return script


@pytest.fixture
async def media_service(tmp_path):
    media = MediaService(paths(tmp_path / "data"))
    try:
        yield media
    finally:
        await media.close()


def _sample_wave(seconds: float = 0.25) -> np.ndarray:
    t = np.arange(int(SR * seconds), dtype=np.float32) / SR
    return (0.2 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


def test_persistent_worker_argv_normal_and_frozen(monkeypatch):
    monkeypatch.setattr(sys, "frozen", False, raising=False)
    assert persistent_worker_argv("models/vi") == [
        sys.executable, "-m", "gen_mstudio.speechcheck", "--persistent-worker", "models/vi"
    ]
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    assert persistent_worker_argv("models/vi") == [
        sys.executable, "--speech-persistent-worker", "models/vi"
    ]


def test_persistent_worker_inprocess_protocol(tmp_path, monkeypatch):
    wav_path = tmp_path / "sample.wav"
    with wave.open(str(wav_path), "wb") as wf:
        wf.setparams((1, 2, SR, 0, "NONE", "not compressed"))
        wf.writeframes((_sample_wave(0.1) * 32767).astype("<i2").tobytes())

    created = []

    class FakeStream:
        def __init__(self):
            self.result = type("Res", (), {"text": "Xin chào Việt Nam", "tokens": ["Xin", "chào"], "timestamps": [0.1, 0.2]})()

        def accept_waveform(self, sr, samples):
            assert sr == SR
            assert len(samples) > 0

    class FakeRecognizer:
        def create_stream(self):
            return FakeStream()

        def decode_stream(self, stream):
            pass

    def fake_create(folder):
        created.append(folder)
        return FakeRecognizer()

    monkeypatch.setattr(speechcheck, "_create_recognizer", fake_create)
    commands = "\n".join([
        json.dumps({"cmd": "ping"}),
        json.dumps({"file": str(wav_path)}),
        json.dumps({"files": [str(wav_path), str(wav_path)]}),
        json.dumps({"bad": True}),
        json.dumps({"cmd": "quit"}),
    ]) + "\n"
    fake_in = io.StringIO(commands)
    fake_out = io.StringIO()
    monkeypatch.setattr(sys, "stdin", fake_in)
    monkeypatch.setattr(sys, "stdout", fake_out)

    _persistent_worker(str(tmp_path))

    assert len(created) == 1
    lines = [ln for ln in fake_out.getvalue().splitlines() if ln.startswith("SPEECH_RESULT:")]
    assert len(lines) == 5
    parsed = [json.loads(ln[len("SPEECH_RESULT:"):]) for ln in lines]
    assert parsed[0]["ok"] is True and parsed[0]["pid"] == os.getpid()
    assert parsed[1]["text"] == "Xin chào Việt Nam"
    assert len(parsed[2]["items"]) == 2 and parsed[2]["items"][0]["text"] == "Xin chào Việt Nam"
    assert "error" in parsed[3]
    assert parsed[4] == {"ok": True, "quit": True}


@pytest.mark.asyncio
async def test_persistent_worker_reuses_same_pid_across_calls_and_closes_cleanly(media_service, stub_worker, tmp_path):
    assert media_service._speech_worker is None
    samples = _sample_wave(0.2)
    out_dir = tmp_path / "out"

    first = await transcribe(media_service, samples, out_dir, folder=tmp_path / "model-a")
    worker = media_service._speech_worker
    assert isinstance(worker, PersistentSpeechWorker)
    assert worker.running
    proc_pid1 = worker.pid
    inner_pid1 = first["pid"]
    assert proc_pid1 is not None and inner_pid1 is not None
    assert "Xin chào" in first["text"]

    second = await transcribe(media_service, samples, out_dir, folder=tmp_path / "model-a")
    assert worker.pid == proc_pid1 and second["pid"] == inner_pid1

    batch = await transcribe_batch(media_service, [samples, samples], out_dir, folder=tmp_path / "model-a")
    assert len(batch) == 2
    assert worker.pid == proc_pid1 and all(item["pid"] == inner_pid1 for item in batch)
    assert not list(out_dir.glob(".speech-*"))

    await media_service.close()
    assert not worker.running
    assert worker.pid is None
    assert not media_service._processes


@pytest.mark.asyncio
async def test_persistent_worker_restarts_on_folder_change(media_service, stub_worker, tmp_path):
    samples = _sample_wave(0.15)
    out_dir = tmp_path / "out"
    folder_a = tmp_path / "model-a"
    folder_b = tmp_path / "model-b"

    res_a = await transcribe(media_service, samples, out_dir, folder=folder_a)
    proc_pid_a = media_service._speech_worker.pid
    inner_pid_a = res_a["pid"]
    assert proc_pid_a is not None and inner_pid_a is not None

    res_b = await transcribe(media_service, samples, out_dir, folder=folder_b)
    proc_pid_b = media_service._speech_worker.pid
    inner_pid_b = res_b["pid"]
    assert proc_pid_b != proc_pid_a
    assert inner_pid_b != inner_pid_a
    assert len(media_service._processes) == 1


@pytest.mark.asyncio
async def test_persistent_worker_cancel_kills_and_respawns_cleanly(media_service, stub_worker, tmp_path, monkeypatch):
    samples = _sample_wave(0.15)
    out_dir = tmp_path / "out"
    folder = tmp_path / "model-c"

    # First spawn a fast worker to establish an initial PID.
    first = await transcribe(media_service, samples, out_dir, folder=folder)
    assert first["pid"] is not None and media_service._speech_worker.pid is not None

    # Force a fresh slow worker so mid-inference cancellation can fire reliably.
    await media_service._speech_worker.close()
    monkeypatch.setenv("STUB_ASR_DELAY", "5.0")

    cancel = asyncio.Event()
    task = asyncio.create_task(transcribe(media_service, samples, out_dir, folder=folder, cancel=cancel))
    # Wait until the worker process is spawned and running.
    for _ in range(100):
        if media_service._speech_worker is not None and media_service._speech_worker.running:
            break
        await asyncio.sleep(0.02)
    assert media_service._speech_worker.running
    slow_proc_pid = media_service._speech_worker.pid

    await asyncio.sleep(0.1)
    cancel.set()
    with pytest.raises(AppError) as caught:
        await asyncio.wait_for(task, 5.0)
    assert caught.value.code == "cancelled"
    assert not media_service._speech_worker.running
    assert not media_service._processes
    assert not list(out_dir.glob(".speech-*"))

    # Next request respawns cleanly with a new PID.
    monkeypatch.setenv("STUB_ASR_DELAY", "0")
    recovered = await transcribe(media_service, samples, out_dir, folder=folder)
    assert media_service._speech_worker.running
    assert media_service._speech_worker.pid != slow_proc_pid
    assert recovered["pid"] != first["pid"]


@pytest.mark.asyncio
async def test_persistent_worker_idle_timeout_terminates_process(media_service, stub_worker, tmp_path):
    samples = _sample_wave(0.1)
    out_dir = tmp_path / "out"
    folder = tmp_path / "model-idle"

    media_service._speech_worker = PersistentSpeechWorker(media_service, idle_timeout=0.25)
    first = await transcribe(media_service, samples, out_dir, folder=folder)
    pid1 = first["pid"]
    assert media_service._speech_worker.running

    await asyncio.sleep(0.6)
    assert not media_service._speech_worker.running
    assert not media_service._processes

    # Next call lazily respawns a new worker.
    second = await transcribe(media_service, samples, out_dir, folder=folder)
    assert media_service._speech_worker.running
    assert second["pid"] != pid1


@pytest.mark.asyncio
async def test_one_shot_fallback_when_command_monkeypatched_or_env_set(media_service, tmp_path, monkeypatch):
    monkeypatch.delenv("GEN_MSTUDIO_ONE_SHOT_ASR", raising=False)
    assert _use_one_shot(media_service) is False

    monkeypatch.setenv("GEN_MSTUDIO_ONE_SHOT_ASR", "1")
    assert _use_one_shot(media_service) is True
    monkeypatch.delenv("GEN_MSTUDIO_ONE_SHOT_ASR", raising=False)

    called = []
    monkeypatch.setattr(speechcheck, "model_ready", lambda folder=MODEL_FOLDER: True)

    async def fake_command(arguments, **kwargs):
        called.append(arguments)
        return b'SPEECH_RESULT:{"text":"one shot ok","tokens":[],"timestamps":[]}\n'

    media_service.command = fake_command
    assert _use_one_shot(media_service) is True

    result = await transcribe(media_service, _sample_wave(0.1), tmp_path / "out", folder=tmp_path / "model")
    assert result["text"] == "one shot ok"
    assert len(called) == 1 and "--worker" in called[0]
    assert media_service._speech_worker is None


@pytest.mark.asyncio
async def test_real_model_persistent_worker_if_present(media_service, tmp_path):
    folder = default_model_folder(paths())
    if not model_ready(folder):
        pytest.skip("Local Vietnamese Sherpa-ONNX model not downloaded")
    samples = _sample_wave(0.5)
    out_dir = tmp_path / "real-out"
    res1 = await transcribe(media_service, samples, out_dir, folder=folder)
    pid1 = media_service._speech_worker.pid
    assert pid1 is not None and "text" in res1
    ping = await media_service._speech_worker.request(folder, {"cmd": "ping"})
    assert ping["ok"] is True and ping["pid"] > 0
    res2 = await transcribe(media_service, samples, out_dir, folder=folder)
    assert media_service._speech_worker.pid == pid1 and "text" in res2
    ping2 = await media_service._speech_worker.request(folder, {"cmd": "ping"})
    assert ping2["pid"] == ping["pid"]
    await media_service.close()
    assert not media_service._speech_worker.running
    assert not media_service._processes


@pytest.mark.asyncio
async def test_quality_service_face_and_speaker_locks_run_concurrently(media_service, tmp_path, monkeypatch):
    quality = QualityService(media_service.paths, media_service)
    assert hasattr(quality, "_face_lock") and hasattr(quality, "_speaker_lock")
    assert quality._face_lock is not quality._speaker_lock

    # Use a 2-thread barrier: if face QA and speaker QA shared a lock, this would deadlock and raise BrokenBarrierError.
    barrier = threading.Barrier(2, timeout=3.0)
    entered = []

    def fake_faces(source, *, cancel=None):
        entered.append("face")
        if len(entered) <= 2:
            # Wait only on the first _faces call inside compare_faces so both threads prove simultaneous execution.
            try:
                barrier.wait()
            except threading.BrokenBarrierError:
                pytest.fail("compare_faces and speaker_embedding were serialized on the same lock!")
        emb = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32)
        return None, [{"box": [0, 0, 100, 100], "emb": emb, "detection_confidence": 0.99, "blur": 100.0, "turn": 0.0}]

    def fake_speaker_embedding(samples, cancel):
        entered.append("speaker")
        try:
            barrier.wait()
        except threading.BrokenBarrierError:
            pytest.fail("speaker_embedding and compare_faces were serialized on the same lock!")
        return np.array([0.5, 0.5, 0.5, 0.5], dtype=np.float32)

    async def fake_audio(source, span, cancel):
        # Construct a synthetic voiced signal that passes speech_signal_stats suitability checks.
        t = np.arange(16000 * 2, dtype=np.float32) / 16000
        return (0.15 * np.sin(2 * np.pi * 150 * t) + 0.08 * np.sin(2 * np.pi * 300 * t) + 0.05 * np.sin(2 * np.pi * 750 * t)).astype(np.float32)

    monkeypatch.setattr(quality, "_faces", fake_faces)
    monkeypatch.setattr(quality, "_speaker_embedding", fake_speaker_embedding)
    monkeypatch.setattr(quality, "_audio", fake_audio)
    monkeypatch.setattr(quality.models, "path", lambda name: tmp_path / f"{name}.onnx")
    monkeypatch.setattr("gen_mstudio.quality.speech_signal_stats", lambda samples: {"voiced_seconds_estimate": 1.5, "voiced_fraction_estimate": 0.75})

    face_res, speaker_res = await asyncio.gather(
        quality.compare_faces(tmp_path / "ref.jpg", tmp_path / "cand.jpg"),
        quality.speaker_embedding(tmp_path / "voice.wav"),
    )
    assert face_res["status"] == "pass"
    assert speaker_res["status"] == "ready"
    assert "face" in entered and "speaker" in entered
