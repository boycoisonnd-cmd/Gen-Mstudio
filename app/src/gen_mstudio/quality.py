"""Local, measured media QA and quiet-context dialogue separation.

Scores are model similarities/heuristics, never identity probabilities. Missing
models, absent faces, silence and insufficient quiet audio remain unknown.
No inference method downloads assets or sends user media over the network.
"""
from __future__ import annotations

import asyncio
import math
from pathlib import Path
import shutil
import threading
import uuid
import wave

from PIL import Image, ImageOps

from .errors import AppError, require
from .media import check_cancel, file_url
from .models import ModelStore


def unknown(method, reason, message="", **facts):
    return {"status": "unknown", "issue": None, "method": method, "reason": reason,
            "message": message, "confidence": None, **facts}


def cosine(a, b):
    import numpy as np
    norm = float(np.linalg.norm(a) * np.linalg.norm(b))
    return float(np.clip(np.dot(a, b) / norm, -1, 1)) if norm > 1e-12 else None


def torso_box(face, size):
    """A conservative shoulder/chest crop below a detected face, in image coordinates."""
    x, y, w, h = map(float, face[:4])
    width, height = size
    box = (max(0, int(x + w / 2 - 1.1 * w)), max(0, int(y + 1.15 * h)),
           min(width, int(x + w / 2 + 1.1 * w)), min(height, int(y + 3.2 * h)))
    return box if box[2] - box[0] >= w and box[3] - box[1] >= .6 * h else None


def color_histogram(image):
    import numpy as np
    hsv = np.asarray(image.convert("HSV").resize((64, 64)), dtype=np.int32).reshape(-1, 3)
    bins = hsv * np.array([12, 4, 4]) // 256
    counts = np.bincount(bins[:, 0] * 16 + bins[:, 1] * 4 + bins[:, 2], minlength=192)
    return counts / max(1, counts.sum())


def normalize_spans(lines, duration):
    require(isinstance(lines, list), "Timings lời nói phải là danh sách")
    rows = []
    for line in lines:
        try:
            if isinstance(line, dict):
                start, end = float(line["start"]), float(line["end"])
            else:
                start, end = map(float, line)
        except (KeyError, TypeError, ValueError) as exc:
            raise AppError("Timings lời nói không hợp lệ", "invalid_timing") from exc
        require(math.isfinite(start) and math.isfinite(end) and 0 <= start < end <= duration + .1,
                "Timings lời nói vượt thời lượng hoặc bị đảo", "invalid_timing")
        rows.append((start, min(end, duration)))
    merged = []
    for start, end in sorted(rows):
        if merged and start <= merged[-1][1] + .25:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def speech_signal_stats(samples, sample_rate=16000):
    """Conservative acoustic suitability gate, not transcription or a VAD model."""
    import numpy as np
    if len(samples) < 400:
        return {"voiced_seconds_estimate": 0, "voiced_fraction_estimate": 0}
    frames = np.lib.stride_tricks.sliding_window_view(samples, 400)[::160].copy()
    frames -= frames.mean(axis=1, keepdims=True)
    frames *= np.hanning(400)
    power = abs(np.fft.rfft(frames, n=1024)) ** 2
    correlation = np.fft.irfft(power, n=1024)[:, :400]
    periodicity = correlation[:, 40:321].max(axis=1) / np.maximum(correlation[:, 0], 1e-10)
    density = power / np.maximum(power.sum(axis=1, keepdims=True), 1e-12)
    entropy = -(density * np.log(np.maximum(density, 1e-15))).sum(axis=1) / np.log(density.shape[1])
    voiced = (periodicity > .25) & (entropy > .35) & (np.sqrt((frames * frames).mean(axis=1)) > .001)
    return {"voiced_seconds_estimate": round(float(voiced.sum()) * 160 / sample_rate, 3),
            "voiced_fraction_estimate": round(float(voiced.mean()), 4),
            "median_spectral_entropy": round(float(np.median(entropy)), 4),
            "median_periodicity": round(float(np.median(periodicity)), 4)}


def stft(signal, n_fft=1024, hop=256):
    import numpy as np
    padded = np.pad(np.asarray(signal, dtype=np.float64), (n_fft // 2, n_fft // 2))
    count = max(1, 1 + math.ceil((len(padded) - n_fft) / hop))
    padded = np.pad(padded, (0, max(0, (count - 1) * hop + n_fft - len(padded))))
    frames = np.lib.stride_tricks.sliding_window_view(padded, n_fft)[::hop][:count]
    return np.fft.rfft(frames * np.hanning(n_fft), axis=1)


def istft(spectrum, length, n_fft=1024, hop=256):
    import numpy as np
    window = np.hanning(n_fft)
    frames = np.fft.irfft(spectrum, n=n_fft, axis=1) * window
    size = (len(frames) - 1) * hop + n_fft
    signal, weights = np.zeros(size), np.zeros(size)
    for index, frame in enumerate(frames):
        start = index * hop
        signal[start:start + n_fft] += frame
        weights[start:start + n_fft] += window * window
    signal = np.divide(signal, weights, out=np.zeros_like(signal), where=weights > 1e-10)
    return signal[n_fft // 2:n_fft // 2 + length]


def spectral_dialogue(signal, sample_rate, spans, *, offset=0, cancel=None):
    """Estimate excess energy during declared speech against nearby quiet context.

    Input is a short context window. A Wiener-like mask is zero outside timings;
    quiet-context failure is returned explicitly, rather than copying the mixture.
    """
    import numpy as np
    check_cancel(cancel)
    spec = stft(signal)
    magnitude = np.abs(spec)
    times = offset + np.arange(len(spec)) * 256 / sample_rate
    speech = np.zeros(len(spec), dtype=bool)
    for start, end in spans:
        speech |= (times >= start - .08) & (times <= end + .12)
    quiet = ~speech
    if quiet.sum() < max(20, int(.35 * sample_rate / 256)):
        return None, {"reason": "quiet_context_missing", "quiet_seconds": float(quiet.sum() * 256 / sample_rate)}
    background = np.median(magnitude[quiet], axis=0)
    excess = np.maximum(magnitude * magnitude - (1.3 * background) ** 2, 0)
    mask = excess / (excess + background * background + 1e-12)
    frequencies = np.fft.rfftfreq(1024, 1 / sample_rate)
    mask[:, (frequencies < 80) | (frequencies > min(7900, sample_rate / 2))] = 0
    mask[~speech] = 0
    voice = istft(spec * mask, len(signal))
    check_cancel(cancel)
    return voice, {"quiet_seconds": round(float(quiet.sum() * 256 / sample_rate), 3),
                   "mean_speech_mask": round(float(mask[speech].mean()), 5) if speech.any() else 0}


class QualityService:
    def __init__(self, paths, media, *, models=None):
        self.paths, self.media = paths, media
        self.models = models or ModelStore(paths)
        self._lock = threading.RLock()
        self._detector = self._recognizer = self._speaker = None

    async def _cpu(self, fn, *, cancel=None):
        check_cancel(cancel)
        worker = asyncio.create_task(asyncio.to_thread(fn))
        try:
            result = await asyncio.shield(worker)
            check_cancel(cancel)
            return result
        except asyncio.CancelledError:
            # Retain ownership until bounded native inference returns.
            if cancel is not None:
                cancel.set()
            await asyncio.shield(asyncio.gather(worker, return_exceptions=True))
            raise

    def _face_models(self):
        try:
            import cv2
            import numpy
        except ImportError as exc:
            raise AppError("Cài numpy và opencv-python-headless để kiểm khuôn mặt", "quality_dependency_required", 409) from exc
        if self._detector is None:
            detect, recognize = self.models.path("yunet"), self.models.path("sface")
            cv2.setNumThreads(2)
            self._detector = cv2.FaceDetectorYN.create(str(detect), "", (640, 640), .8, .3, 2000)
            self._recognizer = cv2.FaceRecognizerSF.create(str(recognize), "")
        return cv2

    def _faces(self, source, *, cancel=None):
        import numpy as np
        cv2 = self._face_models()
        check_cancel(cancel)
        path = Path(source).expanduser().resolve()
        require(path.is_file(), "Không tìm thấy ảnh QA", "file_not_found", 404)
        try:
            with Image.open(path) as raw:
                require(raw.width * raw.height <= 100_000_000, "Ảnh QA quá lớn", "image_too_large", 413)
                image = ImageOps.exif_transpose(raw).convert("RGB")
                image.thumbnail((1600, 1600))
        except (OSError, Image.DecompressionBombError) as exc:
            raise AppError("Không đọc được ảnh QA", "invalid_image") from exc
        bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
        self._detector.setInputSize((image.width, image.height))
        _, detected = self._detector.detect(bgr)
        values = []
        for face in [] if detected is None else sorted(detected, key=lambda f: float(f[2] * f[3]), reverse=True)[:8]:
            check_cancel(cancel)
            x, y, w, h = face[:4]
            if min(w, h) < 48:
                continue
            aligned = self._recognizer.alignCrop(bgr, face)
            emb = self._recognizer.feature(aligned).reshape(-1).copy()
            if not np.isfinite(emb).all() or np.linalg.norm(emb) < 1e-10:
                continue
            blur = float(cv2.Laplacian(cv2.cvtColor(aligned, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
            points = face[4:14].reshape(5, 2)
            eyes = points[1] - points[0]
            turn = abs(float(np.dot(points[2] - (points[0] + points[1]) / 2, eyes))) / max(float(np.dot(eyes, eyes)), 1)
            values.append({"box": [float(v) for v in (x, y, w, h)], "emb": emb,
                           "detection_confidence": float(face[-1]), "blur": blur, "turn": turn})
        return image, values

    async def compare_faces(self, reference, candidate, *, cancel=None):
        method = "yunet_sface_cosine"
        def run():
            with self._lock:
                _, refs = self._faces(reference, cancel=cancel)
                _, faces = self._faces(candidate, cancel=cancel)
                if len(refs) != 1:
                    return unknown(method, "reference_face_missing" if not refs else "reference_face_ambiguous", reference_faces=len(refs))
                if not faces:
                    return unknown(method, "candidate_face_missing", candidate_faces=0)
                scores = sorted([(cosine(refs[0]["emb"], face["emb"]), i) for i, face in enumerate(faces)], reverse=True)
                score, index = scores[0]
                face = faces[index]
                facts = {"similarity": round(score, 5), "candidate_faces": len(faces), "face_index": index,
                         "detection_confidence": round(face["detection_confidence"], 5),
                         "blur_variance": round(face["blur"], 3), "turn": round(face["turn"], 4),
                         "thresholds": {"pass": .55, "fail_below": .363}, "confidence_kind": "evidence_strength_not_probability"}
                if min(refs[0]["blur"], face["blur"]) < 20 or max(refs[0]["turn"], face["turn"]) > .65:
                    return unknown(method, "face_quality_low", **facts)
                if len(scores) > 1 and score >= .55 and scores[0][0] - scores[1][0] < .04:
                    return unknown(method, "candidate_face_ambiguous", **facts)
                status = "pass" if score >= .55 else "fail" if score < .363 else "unknown"
                return {"status": status, "issue": "face_drift" if status == "fail" else None,
                        "reason": "similarity_ambiguous" if status == "unknown" else None, "method": method,
                        "confidence": round(min(1, abs(score - .45) / .45), 3), **facts}
        try:
            return await self._cpu(run, cancel=cancel)
        except AppError as exc:
            if exc.code in {"quality_model_required", "model_integrity_failed", "quality_dependency_required", "no_audio"}:
                return unknown(method, exc.code, exc.message, details=exc.details)
            raise
        except ImportError:
            return unknown(method, "quality_dependency_required", "Cài numpy và opencv-python-headless để kiểm khuôn mặt")

    async def compare_outfit(self, candidate, refs, want, *, cancel=None):
        method = "face_selected_torso_hsv_histogram"
        require(isinstance(refs, dict), "Ảnh trang phục phải là mapping ID→path")
        if want not in refs or len(refs) < 2:
            return unknown(method, "outfit_references_insufficient")
        def run():
            with self._lock:
                signatures = {}
                for oid, path in refs.items():
                    image, faces = self._faces(path, cancel=cancel)
                    if len(faces) != 1:
                        continue
                    box = torso_box(faces[0]["box"], image.size)
                    if box:
                        signatures[oid] = {"hist": color_histogram(image.crop(box)), "emb": faces[0]["emb"]}
                if want not in signatures or len(signatures) < 2:
                    return unknown(method, "outfit_reference_face_or_torso_missing")
                image, faces = self._faces(candidate, cancel=cancel)
                scored = [(cosine(signatures[want]["emb"], face["emb"]), face) for face in faces]
                if not scored:
                    return unknown(method, "candidate_face_missing")
                similarity, face = max(scored, key=lambda pair: pair[0])
                if similarity < .4:
                    return unknown(method, "person_not_identified", face_similarity=similarity)
                box = torso_box(face["box"], image.size)
                if not box:
                    return unknown(method, "candidate_torso_missing")
                import numpy as np
                hist = color_histogram(image.crop(box))
                scores = {oid: round(float(np.minimum(hist, sig["hist"]).sum()), 5) for oid, sig in signatures.items()}
                best = max(scores, key=scores.get)
                margin = scores[best] - scores[want]
                drift = best != want and scores[want] < .42 and margin >= .08
                passed = best == want and scores[want] >= .42 and scores[want] - max(v for k, v in scores.items() if k != want) >= .08
                return {"status": "fail" if drift else "pass" if passed else "unknown", "issue": "outfit_drift" if drift else None,
                        "reason": None if drift or passed else "outfit_colors_ambiguous", "method": method,
                        "confidence": round(abs(margin) if drift else scores[want] - max(v for k, v in scores.items() if k != want), 5) if drift or passed else None,
                        "confidence_kind": "histogram_margin_not_probability", "scores": scores, "want": want, "best": best,
                        "face_similarity": round(similarity, 5), "torso_box": list(box),
                        "limitations": "Màu vùng thân chỉ là chỉ báo; ánh sáng, nền và đồ cùng màu có thể làm kết quả không rõ."}
        try:
            return await self._cpu(run, cancel=cancel)
        except AppError as exc:
            if exc.code in {"quality_model_required", "model_integrity_failed", "quality_dependency_required", "no_audio"}:
                return unknown(method, exc.code, exc.message, details=exc.details)
            raise
        except ImportError:
            return unknown(method, "quality_dependency_required", "Cài numpy và opencv-python-headless để kiểm trang phục")

    async def _audio(self, source, span, cancel):
        import numpy as np
        require(Path(source).is_file(), "Không tìm thấy audio/video QA", "file_not_found", 404)
        if hasattr(self.media, "probe"):
            info = await self.media.probe(source)
            require(info.get("audio"), "Clip không có luồng âm thanh", "no_audio", 422)
        argv = [self.media.ffmpeg or shutil.which("ffmpeg") or "ffmpeg", "-v", "error"]
        if span is not None:
            require(isinstance(span, (list, tuple)) and len(span) == 2, "Khoảng audio QA không hợp lệ")
            start, end = map(float, span)
            require(math.isfinite(start) and math.isfinite(end) and 0 <= start < end, "Khoảng audio QA không hợp lệ")
            argv += ["-ss", str(start)]
        else:
            start, end = 0, 30
        argv += ["-i", str(source), "-t", str(min(30, end - start)), "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"]
        raw = await self.media.command(argv, cancel=cancel, timeout=120, output_limit=16000 * 4 * 31)
        samples = np.frombuffer(raw[:len(raw) // 4 * 4], dtype="<f4").copy()
        return samples

    def _speaker_embedding(self, samples, cancel):
        import numpy as np
        try:
            import sherpa_onnx
        except ImportError as exc:
            raise AppError("Cài sherpa-onnx để kiểm giọng người nói", "quality_dependency_required", 409) from exc
        if self._speaker is None:
            config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(self.models.path("wespeaker")), num_threads=2, provider="cpu")
            require(config.validate(), "Cấu hình WeSpeaker không hợp lệ", "model_inference_failed", 500)
            self._speaker = sherpa_onnx.SpeakerEmbeddingExtractor(config)
        check_cancel(cancel)
        stream = self._speaker.create_stream()
        stream.accept_waveform(sample_rate=16000, waveform=np.ascontiguousarray(samples, dtype=np.float32))
        stream.input_finished()
        if not self._speaker.is_ready(stream):
            return None
        vector = np.array(self._speaker.compute(stream), dtype=np.float32)
        check_cancel(cancel)
        norm = float(np.linalg.norm(vector))
        return vector / norm if np.isfinite(vector).all() and norm > 0 else None

    async def speaker_embedding(self, source, *, span=None, cancel=None):
        """A normalized feature vector for suitable single-speaker input, or unknown."""
        method = "wespeaker_resnet34_embedding"
        try:
            import numpy as np
            self.models.path("wespeaker")
            samples = await self._audio(source, span, cancel)
            facts = {"seconds": len(samples) / 16000, "sample_rate": 16000, "analysis_window_max_seconds": 30}
            if len(samples) < .8 * 16000:
                return unknown(method, "speech_too_short", **facts)
            rms = float(np.sqrt(np.mean(samples * samples)))
            facts["rms_dbfs"] = round(20 * math.log10(max(rms, 1e-12)), 2)
            if rms < .003:
                return unknown(method, "audio_silent_or_too_quiet", **facts)
            if float((abs(samples) >= .999).mean()) > .03:
                return unknown(method, "audio_clipped", **facts)
            suitability = speech_signal_stats(samples)
            facts["acoustic_suitability"] = suitability
            if suitability["voiced_seconds_estimate"] < .35 or suitability["voiced_fraction_estimate"] < .08:
                return unknown(method, "speech_evidence_insufficient", **facts)
            def run():
                with self._lock:
                    return self._speaker_embedding(samples, cancel)
            embedding = await self._cpu(run, cancel=cancel)
            if embedding is None:
                return unknown(method, "embedding_unavailable", **facts)
            return {"status": "ready", "method": method, "embedding": embedding.tolist(), "dimensions": len(embedding), **facts}
        except ImportError:
            return unknown(method, "quality_dependency_required", "Cài numpy và sherpa-onnx để kiểm giọng")
        except AppError as exc:
            if exc.code in {"quality_model_required", "model_integrity_failed", "quality_dependency_required", "no_audio"}:
                return unknown(method, exc.code, exc.message, details=exc.details)
            raise

    async def compare_speaker(self, reference_audio, candidate_audio, *, reference_span=None, candidate_span=None, cancel=None):
        method = "wespeaker_resnet34_cosine"
        reference = await self.speaker_embedding(reference_audio, span=reference_span, cancel=cancel)
        candidate = await self.speaker_embedding(candidate_audio, span=candidate_span, cancel=cancel)
        facts = {"reference_seconds": reference.get("seconds"), "candidate_seconds": candidate.get("seconds"),
                 "rms_dbfs": [reference.get("rms_dbfs"), candidate.get("rms_dbfs")],
                 "acoustic_suitability": [reference.get("acoustic_suitability"), candidate.get("acoustic_suitability")],
                 "thresholds": {"pass": .85, "fail_below": .4}, "sample_rate": 16000, "analysis_window_max_seconds": 30}
        for result in (reference, candidate):
            if result["status"] != "ready":
                return unknown(method, result["reason"], result.get("message", ""), **facts)
        score = cosine(reference["embedding"], candidate["embedding"])
        # Cross-language/noisy short clips need a wide uncertainty band. The
        # model's cosine alone is not a calibrated same-speaker probability.
        status = "pass" if score >= .85 else "fail" if score < .4 else "unknown"
        return {"status": status, "issue": "voice_drift" if status == "fail" else None,
                "reason": "similarity_ambiguous" if status == "unknown" else None, "method": method,
                "similarity": round(score, 5), "confidence": round(min(1, abs(score - .5) * 2), 3) if status != "unknown" else None,
                "confidence_kind": "cosine_margin_not_probability", **facts,
                "limitations": "Cần đoạn chỉ có một người nói. Nhạc nền, chồng giọng và âm thanh rất khác có thể làm sai độ giống."}

    def _estimate_file(self, mono, output, spans, cancel, progress):
        import numpy as np
        diagnostics, skipped, cursor = [], [], 0
        with wave.open(str(mono), "rb") as source, wave.open(str(output), "wb") as target:
            require(source.getnchannels() == 1 and source.getsampwidth() == 2, "Audio tách lời phải là PCM16 mono")
            sr, length = source.getframerate(), source.getnframes()
            target.setparams((1, 2, sr, 0, "NONE", "not compressed"))
            def silence(frames):
                while frames > 0:
                    check_cancel(cancel)
                    count = min(frames, sr * 10)
                    target.writeframesraw(bytes(count * 2))
                    frames -= count
            for index, (start, end) in enumerate(spans):
                check_cancel(cancel)
                # Split long uninterrupted lines; every window still uses surrounding quiet timings.
                for chunk_start in range(int(start * sr), int(math.ceil(end * sr)), sr * 20):
                    a, b = chunk_start / sr, min(end, chunk_start / sr + 20)
                    first, last = max(0, int((a - 6) * sr)), min(length, int((b + 6) * sr))
                    source.setpos(first)
                    samples = np.frombuffer(source.readframes(last - first), dtype="<i2").astype(np.float32) / 32768
                    voice, facts = spectral_dialogue(samples, sr, spans, offset=first / sr, cancel=cancel)
                    diagnostics.append(facts)
                    out_first = max(cursor, max(0, int((a - .08) * sr)))
                    out_last = min(length, int((b + .12) * sr))
                    silence(out_first - cursor)
                    if voice is None:
                        skipped.append({"start": a, "end": b, **facts})
                        silence(out_last - out_first)
                    else:
                        segment = voice[out_first - first:out_last - first]
                        target.writeframesraw((np.clip(segment, -1, 1) * 32767).astype("<i2").tobytes())
                    cursor = out_last
                if progress:
                    progress((index + 1) / max(1, len(spans)))
            silence(length - cursor)
        return diagnostics, skipped

    async def separate_audio(self, source, output_dir, lines, *, cancel=None, progress=None):
        """Write estimated original dialogue and full-band stereo background.

        This spectral estimate needs declared speech timings and nearby quiet audio.
        It cannot promise clean stems; absent quiet context is an explicit failure.
        """
        method = "quiet_context_spectral_subtraction"
        check_cancel(cancel)
        folder = Path(output_dir).expanduser().resolve()
        folder.mkdir(parents=True, exist_ok=True)
        work = folder / (".separation-" + uuid.uuid4().hex)
        work.mkdir()
        mono, voice, background = work / "mono.wav", work / "dialogue.wav", work / "background.wav"
        ffmpeg = self.media.ffmpeg or shutil.which("ffmpeg") or "ffmpeg"
        try:
            await self.media.command([ffmpeg, "-v", "error", "-y", "-i", str(source), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(mono)],
                                     cancel=cancel, timeout=3600)
            with wave.open(str(mono), "rb") as audio:
                duration = audio.getnframes() / audio.getframerate()
            spans = normalize_spans(lines, duration)
            require(spans, "Chưa có timings lời nói để tách nền", "speech_timings_required", 409)
            diagnostics, skipped = await self._cpu(lambda: self._estimate_file(mono, voice, spans, cancel, progress), cancel=cancel)
            if skipped:
                raise AppError("Không đủ đoạn không lời gần câu thoại để ước lượng nền. Cung cấp nền riêng hoặc đặt âm nền về 0.",
                               "separation_context_missing", 409, {"method": method, "skipped": skipped})
            await self.media.command([ffmpeg, "-v", "error", "-y", "-i", str(source), "-i", str(voice), "-filter_complex",
                "[0:a]aresample=48000,aformat=channel_layouts=stereo[orig];[1:a]aresample=48000,pan=stereo|c0=c0|c1=c0,volume=-1[negative_voice];[orig][negative_voice]amix=inputs=2:weights='1 1':normalize=0:duration=first[bg]",
                "-map", "[bg]", "-c:a", "pcm_s16le", str(background)], cancel=cancel, timeout=3600)
            check_cancel(cancel)
            final_voice, final_background = folder / ("dialogue-" + work.name[12:] + ".wav"), folder / ("background-" + work.name[12:] + ".wav")
            voice.replace(final_voice)
            background.replace(final_background)
            return {"status": "estimated", "method": method, "confidence": "limited",
                    "voice_path": str(final_voice), "background_path": str(final_background),
                    "voice_url": file_url(final_voice), "background_url": file_url(final_background),
                    "duration": duration, "sample_rate": 48000, "channels": 2, "speech_spans": [list(s) for s in spans],
                    "diagnostics": diagnostics, "limitations": "Ước lượng phổ dựa trên đoạn không lời; có thể còn lời gốc hoặc mất một phần nhạc/hiệu ứng."}
        finally:
            shutil.rmtree(work, ignore_errors=True)
