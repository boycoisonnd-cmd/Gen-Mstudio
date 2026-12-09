"""Measured per-speaker tone EQ, voice separation and opt-in pitch matching.

Recovered voicematch contracts supply the spectral bands, strengths and shift
limits. Speaker identity facts come from actual WeSpeaker embeddings, not pitch.
"""
from __future__ import annotations

import math
from pathlib import Path
import re
import tempfile
import time

import numpy as np

from .errors import require
from .media import check_cancel
from .quality import QualityService
from .speechcheck import SR, load_audio, speech_spans, voiced_frames, voice_class

EQ_BANDS = (100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300)


def semitones(a, b):
    return 12 * math.log2(b / a)


def pitch_rank(voice):
    text = str(voice or "").casefold()
    for phrase, rank in [("very low", -2), ("very high", 2), ("medium-low", -.5), ("mid-low", -.5), ("medium-high", .5), ("mid-high", .5), ("low", -1), ("high", 1), ("medium", 0), ("mid", 0)]:
        if re.search(r"\b" + re.escape(phrase) + r"[- ]pitch", text):
            return rank
    return -1.5 if re.search(r"\bdeep\b", text) else 0


def pitch_targets(stats, classes, order=None, sep=3):
    target = {who: float(np.median([v for v in values if v and v > 0])) for who, values in stats.items() if any(v and v > 0 for v in values)}
    order = order or {}
    for category in {c for c in classes.values() if c}:
        names = sorted([w for w in target if classes.get(w) == category], key=lambda w: (order.get(w, 0), target[w], w))
        logs = [12 * math.log2(target[w]) for w in names]
        for _ in range(max(1, len(names) * 2)):
            for index in range(len(logs) - 1):
                gap = logs[index + 1] - logs[index]
                if gap < sep:
                    push = (sep - gap) / 2
                    logs[index] -= push
                    logs[index + 1] += push
        target.update({w: round(2 ** (value / 12), 2) for w, value in zip(names, logs)})
    return target


def line_stats(x, span=None):
    t, voiced, f0, db = voiced_frames(x)
    if span:
        voiced &= (t >= span[0]) & (t <= span[1])
    values = f0[voiced & (f0 > 0)]
    segment = x[int(span[0] * SR):int(span[1] * SR)] if span else x
    return {"f0": round(float(np.median(values)), 2) if len(values) >= 10 else None,
            "db": round(float(10 * np.log10(np.mean(10 ** (db[voiced] / 10)))), 2) if voiced.any() else None,
            "rms": round(float(10 * np.log10(np.mean(segment ** 2) + 1e-12)), 2) if len(segment) else None}


def ltas(x, span=None):
    t, voiced, _, _ = voiced_frames(x)
    if span:
        voiced &= (t >= span[0]) & (t <= span[1])
    if voiced.sum() < 15:
        return None
    frames = np.lib.stride_tricks.sliding_window_view(np.asarray(x, np.float32), 512)[::160][:len(voiced)]
    spectrum = (abs(np.fft.rfft(frames[voiced] * np.hanning(512), axis=1)) ** 2).mean(axis=0)
    frequencies = np.fft.rfftfreq(512, 1 / SR)
    shape = []
    for center in EQ_BANDS:
        selected = (frequencies >= center / 1.12246) & (frequencies < center * 1.12246)
        power = float(spectrum[selected].mean()) if selected.any() else float(np.interp(center, frequencies, spectrum))
        shape.append(10 * math.log10(power + 1e-12))
    return [round(float(value), 3) for value in np.asarray(shape) - np.mean(shape)]


def eq_targets(shapes):
    return {who: np.median(values, axis=0).tolist() for who, values in shapes.items() if len(values) >= 2}


def eq_fx(shape, target, strength=.8, limit=5):
    if shape is None or target is None or len(shape) != len(EQ_BANDS) or len(target) != len(EQ_BANDS):
        return ""
    difference = np.clip(strength * (np.asarray(target) - np.asarray(shape)), -limit, limit)
    smooth = np.convolve(np.pad(difference, (1, 1), mode="edge"), [.25, .5, .25], mode="valid")
    if float(np.max(abs(smooth))) < 1:
        return ""
    entries = ";".join(f"entry({center},{gain:.5f})" for center, gain in zip(EQ_BANDS, smooth))
    return f"firequalizer=gain_entry='{entries}':zero_phase=on"


def separation(pairs, classes, f0):
    parent = {}
    def root(who):
        while parent.get(who, who) != who:
            who = parent[who]
        return who
    for pair in pairs or []:
        a, b = pair.get("a"), pair.get("b")
        if not a or not b or float(pair.get("sim") or 0) < .7 or not classes.get(a) or classes.get(a) != classes.get(b):
            continue
        parent.setdefault(a, a)
        parent.setdefault(b, b)
        parent[root(a)] = root(b)
    groups = {}
    for who in parent:
        groups.setdefault(root(who), []).append(who)
    result = {}
    for names in groups.values():
        offsets = {2: (-.5, 1.5), 3: (-1, .5, 2)}.get(len(names))
        if offsets:
            result.update(zip(sorted(names, key=lambda who: (f0.get(who) or 0, who)), offsets))
    return result


def shift_fx(shift):
    shift = max(-2.5, min(2.5, float(shift)))
    if abs(shift) < .05:
        return ""
    ratio = 2 ** (shift / 12)
    return f"aresample=48000,asetrate={48000 * ratio:.6f},aresample=48000,atempo={1 / ratio:.9f}"


def audio_fx(shift=0, gain=0, rubberband=True):
    limit = 2.5 if rubberband else 1.2
    shift = max(-limit, min(limit, float(shift)))
    gain = max(-30, min(12, float(gain)))
    filters = []
    if abs(shift) >= .6:
        filters.append(f"rubberband=pitch={2 ** (shift / 12):.9f}:formant=preserved" if rubberband else shift_fx(shift))
    if abs(gain) >= .5:
        filters.append(f"volume={gain:.5f}dB")
    return ",".join(filters)


def _centroid(vectors):
    if not vectors:
        return None
    mean = np.mean(np.asarray(vectors, dtype=float), axis=0)
    norm = np.linalg.norm(mean)
    return mean / norm if norm > 0 else None


def voice_report(lines):
    groups = {}
    for line in lines:
        if line.get("emb") is not None:
            groups.setdefault(line["who"], []).append(line)
    centroids = {who: _centroid([line["emb"] for line in values]) for who, values in groups.items()}
    shots = {}
    for line in lines:
        if line.get("emb") is None:
            continue
        others = [v["emb"] for v in groups[line["who"]] if v is not line]
        own_centroid = _centroid(others)
        own = float(np.dot(line["emb"], own_centroid)) if own_centroid is not None else None
        rivals = {who: float(np.dot(line["emb"], centroid)) for who, centroid in centroids.items() if who != line["who"] and centroid is not None and len(groups[who]) >= 2}
        near = max(rivals, key=rivals.get) if rivals else None
        margin = own - rivals[near] if near and own is not None else None
        drift = own is not None and (len(others) >= 2 and own < .5 or margin is not None and margin < -.02)
        shots[str(line["id"])] = {"sim": own, "margin": margin, "near": near, "drift": bool(drift)}
    names = [who for who, values in groups.items() if len(values) >= 2 and centroids[who] is not None]
    pairs = [{"a": a, "b": b, "sim": float(np.dot(centroids[a], centroids[b]))} for index, a in enumerate(names) for b in names[index + 1:]]
    return {"shots": shots, "pairs": pairs, "method": "wespeaker_centroids_leave_one_out", "minimum_pair_lines": 2}


async def process_clips(media, clips, shots, bible, settings, output_dir, cancel=None):
    require(len(clips) == len(shots), "Danh sách clip/cảnh không khớp")
    enabled = {"voice_eq": settings.get("voice_eq", True), "voice_sep": settings.get("voice_sep", True), "voice_match": bool(settings.get("voice_match"))}
    if not any(enabled.values()):
        return {"clips": list(clips), "facts": {"enabled": enabled, "applied": []}}
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    characters = {str(c["id"]): c for c in bible.get("characters") or []}
    classes = {who: voice_class(c.get("voice"), c.get("gender"), c.get("age")) for who, c in characters.items()}
    records, shapes, pitches = [], {}, {}
    if not hasattr(media, "_voice_quality"):
        media._voice_quality = QualityService(media.paths, media)
    for index, (clip, shot) in enumerate(zip(clips, shots)):
        check_cancel(cancel)
        speakers = {str(line.get("speaker") or "narrator") for line in shot.get("lines") or [] if str(line.get("text") or "").strip()}
        record = {"id": shot.get("id", index), "input": str(clip), "index": index, "emb": None}
        records.append(record)
        if len(speakers) != 1:
            record.update(status="unknown", reason="multiple_speakers_require_measured_line_spans" if speakers else "no_dialogue")
            continue
        who = next(iter(speakers))
        info = await media.probe(clip)
        if not info["audio"]:
            record.update(status="unknown", reason="no_audio")
            continue
        samples = await load_audio(media, clip, cancel=cancel)
        spans = speech_spans(samples)
        span = [spans[0][0], spans[-1][1]] if spans else None
        stats, shape = line_stats(samples, span), ltas(samples, span)
        record.update(who=who, stats=stats, shape=shape, duration=info["duration"], video=info["video"], status="measured", span=span)
        if shape is not None:
            shapes.setdefault(who, []).append(shape)
        if stats["f0"]:
            pitches.setdefault(who, []).append(stats["f0"])
        if enabled["voice_sep"]:
            embedding = await media._voice_quality.speaker_embedding(clip, span=span, cancel=cancel)
            record["embedding_status"] = {k: v for k, v in embedding.items() if k != "embedding"}
            record["emb"] = embedding.get("embedding")
    report = voice_report([r for r in records if r.get("who")])
    targets = eq_targets(shapes)
    f0_targets = pitch_targets(pitches, classes, sep=0)
    offsets = separation(report["pairs"], classes, f0_targets) if enabled["voice_sep"] else {}
    filter_listing = (await media.command([media._tool(), "-hide_banner", "-filters"], cancel=cancel, output_limit=1024 * 1024)).decode("utf-8", "replace")
    rubberband = bool(re.search(r"\brubberband\s", filter_listing))
    produced, result = [], list(map(str, clips))
    try:
        for record in records:
            if not record.get("who"):
                continue
            who, filters = record["who"], []
            if enabled["voice_eq"]:
                value = eq_fx(record["shape"], targets.get(who))
                if value:
                    filters.append(value)
            if enabled["voice_sep"] and who in offsets:
                filters.append(shift_fx(offsets[who]))
                record["separation_shift"] = offsets[who]
            if enabled["voice_match"] and record["stats"]["f0"] and who in f0_targets:
                shift = semitones(record["stats"]["f0"], f0_targets[who])
                value = audio_fx(shift, rubberband=rubberband)
                if value:
                    filters.append(value)
                record["pitch_match_requested"] = shift
                record["pitch_match_limit"] = 2.5 if rubberband else 1.2
            if not filters:
                record["applied"] = False
                continue
            check_cancel(cancel)
            suffix = ".mp4" if record["video"] else ".wav"
            output = media._reserve(output_dir / f"voice-{record['index'] + 1}-{time.time_ns()}{suffix}")
            produced.append(output)
            with tempfile.TemporaryDirectory(prefix=".voice-", dir=output_dir) as temp:
                staging = Path(temp) / ("processed" + suffix)
                duration = record["duration"]
                chain = ",".join(filters + [f"apad=whole_dur={duration:.6f}", f"atrim=end={duration:.6f}", "asetpts=N/SR/TB"])
                args = [media._tool(), "-hide_banner", "-loglevel", "error", "-y", "-i", record["input"], "-map", "0:v?", "-map", "0:a:0", "-af", chain,
                        "-c:v", "copy", "-c:a", "aac" if record["video"] else "pcm_s16le", "-t", f"{duration:.6f}", str(staging)]
                await media.command(args, cancel=cancel, timeout=300)
                probe = await media.probe(staging)
                require(probe["audio"] and abs(probe["duration"] - duration) < .2, "Xử lý giọng làm lệch thời lượng", "voice_output_invalid", 502)
                check_cancel(cancel)
                staging.replace(output)
            result[record["index"]] = str(output)
            record.update(applied=True, filters=filters, output=str(output))
        return {"clips": result, "facts": {"enabled": enabled, "voice_report": report, "separation_offsets": offsets,
                "eq_targets": targets, "pitch_targets": f0_targets, "rubberband": rubberband,
                "lines": [{k: v for k, v in record.items() if k not in {"emb", "shape"}} for record in records],
                "limitations": "F0/VAD are acoustic estimates. Multiple-speaker clips require measured isolated line spans. Voice separation needs at least two actual embeddings per speaker."}}
    except BaseException:
        for path in produced:
            path.unlink(missing_ok=True)
        raise
