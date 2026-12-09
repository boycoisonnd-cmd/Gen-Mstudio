"""Vietnamese local transcription with measured spans and provisional speakers.

Speech bounds come from the acoustic detector; token times come from Sherpa.
The speaker clusters are suggestions from suitable isolated spans, not verified
person identities. Unsupported languages are handled by the caller's provider.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from .errors import require
from .media import check_cancel
from .recipes import script_cues
from .speechcheck import SR, MODEL_FOLDER, model_ready, load_audio, transcribe_batch, speech_spans, line_match, voiced_frames


async def local_transcript(media, quality, source, output_dir, *, language="vi", model_dir=None,
                           checkpoint=None, save_checkpoint=None, cancel=None):
    import numpy as np
    require(language.split("-")[0] == "vi", "Mô hình được đóng gói chỉ nhận dạng tiếng Việt", "speech_language_unsupported", 409)
    model_dir = Path(model_dir or MODEL_FOLDER)
    require(model_ready(model_dir), "Chưa có mô hình ASR tiếng Việt hợp lệ. Cài bộ ASR hoặc chọn speech_provider=muse.", "speech_model_required", 409)
    source = Path(source).resolve()
    info = await media.probe(source)
    require(info.get("audio") and info.get("duration", 0) > 0, "Nguồn không có âm thanh để nhận dạng", "no_audio", 422)
    duration = float(info["duration"])
    identity = hashlib.sha256(json.dumps(["local_asr_v1", str(source), source.stat().st_size, source.stat().st_mtime_ns, language, str(model_dir.resolve())]).encode()).hexdigest()
    state = checkpoint if isinstance(checkpoint, dict) and checkpoint.get("identity") == identity else {"identity": identity, "until": 0., "lines": [], "clusters": [], "unknown": False}
    cursor = float(state["until"])
    while cursor < duration - .001:
        check_cancel(cancel)
        end = min(duration, cursor + 30)
        samples = await load_audio(media, source, span=(cursor, end), cancel=cancel, max_seconds=30)
        intervals = []
        for start, finish in speech_spans(samples):
            # Bound each native inference and speaker window. Continuous speech
            # longer than 20 seconds is split; its timing remains an estimate.
            while finish - start > 20:
                intervals.append((start, start + 20))
                start += 20
            if finish > start:
                intervals.append((start, finish))
        new_lines = []
        windows = [(start, finish, max(0, start - .12), min(len(samples) / SR, finish + .12)) for start, finish in intervals]
        chunks = [samples[round(a * SR):round(b * SR)] for _, _, a, b in windows]
        batch_results = await transcribe_batch(media, chunks, output_dir, folder=model_dir, cancel=cancel) if chunks else []
        for (start, finish, a, _b), chunk_samples, result in zip(windows, chunks, batch_results):
            check_cancel(cancel)
            text = str(result.get("text") or "").strip()
            if not text:
                continue
            _, f0_mask, f0_pitches, _ = voiced_frames(chunk_samples)
            f0_vals = f0_pitches[f0_mask & (f0_pitches > 0)]
            line_f0 = round(float(np.median(f0_vals)), 1) if len(f0_vals) >= 8 else None
            absolute_start, absolute_end = cursor + start, cursor + finish
            speaker, suggestion = "unknown", {"status": "unknown", "reason": "acoustic_evidence_insufficient"}
            evidence = await quality.speaker_embedding(source, span=(absolute_start, absolute_end), cancel=cancel)
            if evidence.get("status") == "ready":
                vector = np.asarray(evidence["embedding"], dtype=np.float64)
                scores = [(float(np.dot(vector, np.asarray(cluster["centroid"]))), i) for i, cluster in enumerate(state["clusters"])]
                score, index = max(scores, default=(-1., -1))
                if index >= 0 and score >= .85:
                    cluster = state["clusters"][index]
                    count = int(cluster["samples"])
                    centroid = np.asarray(cluster["centroid"]) * count + vector
                    centroid /= max(1e-12, np.linalg.norm(centroid))
                    cluster.update(centroid=centroid.tolist(), samples=count + 1)
                    speaker = cluster["id"]
                    suggestion = {"status": "provisional", "method": "wespeaker_cluster", "similarity": score, "threshold": .85}
                elif not scores or score < .4:
                    speaker = f"speaker{len(state['clusters']) + 1}"
                    state["clusters"].append({"id": speaker, "centroid": vector.tolist(), "samples": 1})
                    suggestion = {"status": "provisional", "method": "wespeaker_new_reference", "nearest_similarity": score if scores else None}
                else:
                    suggestion = {"status": "unknown", "reason": "speaker_similarity_ambiguous", "nearest_similarity": score, "thresholds": [.4, .85]}
            else:
                suggestion = {k: v for k, v in evidence.items() if k != "embedding"}
            if speaker == "unknown":
                state["unknown"] = True
            tokens = list(result.get("tokens") or [])
            times = [cursor + a + float(t) for t in result.get("timestamps") or []]
            new_lines.append({"id": len(state["lines"]) + len(new_lines) + 1, "start": absolute_start, "end": absolute_end, "text": text,
                              "speaker": speaker, "f0": line_f0, "tr": {}, "audio": {}, "speaker_evidence": suggestion,
                              "asr": {"engine": "sherpa_zipformer_vi_int8", "tokens": tokens, "token_timestamps": times,
                                      "timing_method": "acoustic_span_with_model_token_times_not_forced_word_alignment"}})
        state["lines"].extend(new_lines)
        state["until"] = end
        cursor = end
        if save_checkpoint:
            save_checkpoint(state)
    def _median_f0(spk_id):
        vals = [float(ln["f0"]) for ln in state["lines"] if ln.get("speaker") == spk_id and ln.get("f0")]
        return round(float(np.median(vals)), 1) if vals else None

    if not state["clusters"] and state["lines"]:
        for ln in state["lines"]:
            ln["speaker"] = "speaker1"
        speakers = [{"id": "speaker1", "name": "Người nói 1", "gender": "unknown", "age": None,
                     "f0": _median_f0("speaker1"), "status": "provisional", "method": "single_speaker_fallback"}]
    else:
        speakers = [{"id": cluster["id"], "name": f"Người nói {i + 1}", "gender": "unknown", "age": None,
                     "f0": _median_f0(cluster["id"]),
                     "status": "provisional", "method": "wespeaker_cluster", "samples": cluster["samples"]} for i, cluster in enumerate(state["clusters"])]
        if state["unknown"]:
            speakers.append({"id": "unknown", "name": "Chưa xác định người nói", "gender": "unknown", "age": None,
                             "f0": _median_f0("unknown"), "status": "unknown"})
    require(state["lines"], "Chưa nhận dạng được lời tiếng Việt. Kiểm tra âm thanh hoặc chọn speech_provider=muse.", "transcript_required", 409)
    return {"lines": state["lines"], "speakers": speakers, "engine": "sherpa_zipformer_vi_int8", "language": "vi",
            "speaker_method": "provisional_wespeaker_clusters_not_identity", "timing_method": "acoustic_spans_and_model_token_timestamps"}


def canonical_story_cues(text, lines):
    """Preserve a matching supplied script; report proportional timing honestly."""
    heard = " ".join(line["text"] for line in lines)
    match, extra = line_match(text, heard)
    require(match >= .85 and extra <= .25, "Kịch bản chưa khớp lời nghe được trong audio. Kiểm tra script/voice hoặc chọn nhận dạng bằng Muse.", "story_script_audio_mismatch", 409)
    parts = script_cues(text)
    weights = [max(1, len(line["text"].split())) for line in lines]
    total = sum(weights)
    supplied = [max(1, len(part["text"].split())) for part in parts]

    def position(fraction):
        sought, cursor = fraction * total, 0
        for line, weight in zip(lines, weights):
            if sought <= cursor + weight:
                return line["start"] + (line["end"] - line["start"]) * max(0, min(1, (sought - cursor) / weight))
            cursor += weight
        return lines[-1]["end"]

    cursor, denominator = 0, sum(supplied)
    cues = []
    for i, (part, weight) in enumerate(zip(parts, supplied), 1):
        cues.append({"id": i, "text": part["text"], "start": position(cursor / denominator), "end": position((cursor + weight) / denominator),
                     "timing_method": "supplied_script_proportional_with_measured_acoustic_bounds", "transcript_match": match})
        cursor += weight
    return cues
