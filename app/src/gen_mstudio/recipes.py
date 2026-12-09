"""New local prompt recipes and strict structured-result parsing.

These templates are authored for this rebuild. They do not reproduce or contact
the original private recipe service.
"""
from __future__ import annotations

import html
import json
import math
import re
from typing import Any

from .errors import AppError, require


def json_reply(text: str, *, shape: type = dict) -> Any:
    decoder = json.JSONDecoder()
    candidates = [text.strip()]
    candidates += re.findall(r"```(?:json)?\s*([\s\S]*?)```", text, re.I)
    for candidate in candidates:
        try:
            value = json.loads(candidate)
            if isinstance(value, shape):
                return value
        except (ValueError, TypeError):
            pass
    for index, char in enumerate(text):
        if char not in "[{":
            continue
        try:
            value, _ = decoder.raw_decode(text[index:])
            if isinstance(value, shape):
                return value
        except ValueError:
            continue
    raise AppError("Muse chưa trả JSON đúng định dạng. Có thể chỉnh prompt rồi chạy lại bước này.", "invalid_ai_result", 502)


def timestamp(text: str) -> float:
    match = re.fullmatch(r"(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})", text.strip())
    require(match, f"Mốc phụ đề không hợp lệ: {text}")
    hour, minute, second, fraction = match.groups()
    require(int(minute) < 60 and int(second) < 60, f"Mốc phụ đề không hợp lệ: {text}")
    return int(hour or 0) * 3600 + int(minute) * 60 + int(second) + int(fraction.ljust(3, "0")) / 1000


def parse_srt(text: str) -> list[dict]:
    require(isinstance(text, str) and text.strip(), "Nội dung SRT/VTT trống")
    require(len(text) <= 2_000_000, "Phụ đề quá lớn (tối đa 2 triệu ký tự)")
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    cues = []
    for block in re.split(r"\n\s*\n", text):
        lines = block.strip().splitlines()
        index = next((i for i, line in enumerate(lines) if "-->" in line), None)
        if index is None:
            continue
        times = lines[index].split("-->")
        require(len(times) == 2, "Dòng thời gian phụ đề không hợp lệ")
        start, end = timestamp(times[0]), timestamp(times[1].strip().split()[0])
        require(end > start, "Thời gian kết thúc phải sau bắt đầu")
        caption = html.unescape(re.sub(r"<[^>]*>", "", " ".join(lines[index + 1:]))).strip()
        if caption:
            cues.append({"id": len(cues) + 1, "start": start, "end": end, "text": caption})
    require(cues, "Không tìm thấy dòng phụ đề có thời gian hợp lệ")
    require(len(cues) <= 20000, "Phụ đề quá 20.000 dòng")
    cues.sort(key=lambda c: (c["start"], c["id"]))
    return cues


def srt_time(seconds: float) -> str:
    milliseconds = round(max(0, float(seconds)) * 1000)
    hours, rest = divmod(milliseconds, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, ms = divmod(rest, 1000)
    return f"{hours:02}:{minutes:02}:{secs:02},{ms:03}"


def to_srt(cues: list[dict], language: str | None = None) -> str:
    return "\n\n".join(f"{i}\n{srt_time(c['start'])} --> {srt_time(c['end'])}\n"
                        + str((c.get("tr") or {}).get(language, c.get("text", "")) if language else c.get("text", ""))
                        for i, c in enumerate(cues, 1)) + "\n"


def group_cues(cues: list[dict], seconds: float = 4) -> list[dict]:
    result = []
    for cue in cues:
        if result and cue["end"] - result[-1]["start"] <= seconds and cue["start"] <= result[-1]["end"] + 1:
            result[-1]["end"] = cue["end"]
            result[-1]["text"] += " " + cue["text"]
            result[-1]["cue_ids"].append(cue["id"])
        else:
            result.append({"id": len(result) + 1, "start": cue["start"], "end": cue["end"],
                           "text": cue["text"], "cue_ids": [cue["id"]], "characters": []})
    for shot in result:
        shot["duration"] = shot["end"] - shot["start"]
    return result


def safe_number(value: Any, default: float, low: float, high: float) -> float:
    try:
        n = float(value)
        return max(low, min(high, n)) if math.isfinite(n) else default
    except (TypeError, ValueError):
        return default


def script_cues(text: str, seconds: float = 5) -> list[dict]:
    parts = [s.strip() for s in re.split(r"\n+|(?<=[.!?。！？])\s+", text) if s.strip()]
    require(parts, "Kịch bản trống")
    cursor = 0.0
    cues = []
    for i, part in enumerate(parts):
        duration = max(seconds, min(20, len(part.split()) / 2.5))
        cues.append({"id": i + 1, "start": cursor, "end": cursor + duration, "text": part})
        cursor += duration
    return cues


def prompt(operation: str, data: dict) -> str:
    common = ("You are a film production assistant. Preserve all user-provided names, facts, product claims and timing. "
              "Do not invent product specifications or unsupported claims. Respond with the requested JSON only, without Markdown. ")
    instructions = {
        "script": "Write a complete original script from the brief. Return {title:string,script:string}. Respect language, duration, story_mode and the provided finished script when use_script=true.",
        "plan": "Build a continuity bible and scene plan. Return {summary:string,characters:[{id:string,name:string,look:string,role:string,gender:string,voice:string,outfits:[{id:string,name:string,look:string}]}],props:[{id:string,name:string,look:string}],locations:[{id:string,name:string,look:string}],shots:[{id:int,scene:string,prompt:string,dialogue:string,lines:[{speaker:character_id_or_narrator,text:string}],characters:[character_id],props:[prop_id],outfits:[outfit_id],motion:string,caption:string}]}. If timed shots are supplied, keep every id and its timing and return exactly one scene for each supplied shot. Preserve original spoken text; use narrator for narrative lines. Keep character appearance consistent across scenes. Include every user-owned character/prop under its exact supplied name and describe the attached photos accurately. For affiliate presenter videos use character id host; for silent videos omit spoken lines. Respect supplied product facts and content/host/pose/background settings.",
        "series": "Plan an original episodic series. Return {title:string,logline:string,characters:[{id:string,name:string,look:string,role:string}],locations:[],episodes:[{number:int,title:string,summary:string,ending:string}]}. Return exactly the requested number of episodes; preserve provided outlines; share the same characters and visual identities across episodes.",
        "translate": "Translate every supplied spoken line to every requested target language. Preserve each line id and speaker id. Keep translation concise enough for its duration. Return {lines:[{id:int,tr:{language_code:string}}]}.",
        "transcribe": "Transcribe audible speech in the supplied audio/video. Return {lines:[{start:number,end:number,text:string,speaker:string}],speakers:[{id:string,name:string,gender:string,age:number}]}. Do not invent speech you cannot hear. Return a clear error if the attachment cannot be heard.",
        "style": "Analyze only visual style of the attached sample frames and short video segment. Return {label:string,summary_vi:string,style:string,details:{palette:string,lighting:string,camera:string,characters:string,avoid:string}}. Write style in English and summary_vi in Vietnamese. Honor optional focus_note if provided in INPUT JSON. When video_attached is true, infer camera motion from the attached video; if video_attached is false, infer pacing and framing carefully from the ordered sample frames without claiming unseen camera moves.",
        "product": "Extract only explicit information from the supplied product text. Return {title:string,description:string,price:string,brand:string,gallery:[url],attributes:object}. Leave unknown facts empty. Never fabricate benefits or claims.",
        "repair": "Rewrite this visual scene description for clarity and safe, non-graphic production while preserving the supplied story and product facts. Remove ambiguity and unnecessary graphic detail. Do not evade provider restrictions. Return {scene:string,prompt:string,motion:string}. Explain unavailable content by describing an acceptable alternative scene.",
        "bible": "Create a single continuity bible for the complete supplied story/timed shots. Return {summary:string,characters:[{id:string,name:string,look:string,role:string,gender:string,voice:string,outfits:[{id:string,name:string,look:string}]}],props:[{id:string,name:string,look:string}],locations:[{id:string,name:string,look:string}],hook:int}. Include every user-owned character and prop by exact supplied name and preserve existing identities/appearance. hook is the supplied shot id containing the strongest dramatic moment, or 0 when inappropriate. For affiliate presenter videos use id host. For timelapse define one fixed camera and consistent construction/process progression; for montage describe a coherent sequence of close-ups. This bible will be shared unchanged with parallel shot writers.",
        "scene_batch": "Use the provided continuity bible unchanged. Write only the supplied timed shots. Return {shots:[{id:int,scene:string,prompt:string,dialogue:string,lines:[{speaker:character_id_or_narrator,text:string}],characters:[character_id],props:[prop_id],outfits:[outfit_id],location:string,time:string,motion:string,caption:string,phase:string,beat:string}]}. Keep exactly every supplied id; never add characters or change identities. Preserve user spoken words and all timings. Use the whole story context for continuity. For silent affiliate styles leave lines empty. Timelapse shots are successive process stages from the previous final frame, same stationary camera. Montage shots are distinct short details/actions and should connect logically. Do not invent product claims.",
    }
    require(operation in instructions, "Không có recipe cục bộ này")
    return common + instructions[operation] + "\nINPUT JSON:\n" + json.dumps(data, ensure_ascii=False, allow_nan=False)
