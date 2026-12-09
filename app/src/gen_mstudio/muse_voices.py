"""Muse native voice catalog and direct HTTP streaming TTS client."""
from __future__ import annotations

import asyncio
import base64
import json
import logging
from pathlib import Path
import time
from typing import Any
from urllib.parse import urlsplit

import httpx

from .errors import AppError, require
from .media import check_cancel

logger = logging.getLogger(__name__)
RETRYABLE_TTS_STATUS = {408, 429, 500, 502, 503, 504}

CACHE_TTL_SECONDS = 7 * 24 * 3600

ACCENT_TO_LANG: dict[str, str] = {
    "vietnamese": "vi",
    "american": "en",
    "southern american": "en",
    "new york": "en",
    "mid-atlantic": "en",
    "british": "en",
    "australian": "en",
    "canadian": "en",
    "irish": "en",
    "scottish": "en",
    "new zealand": "en",
    "south african": "en",
    "singaporean": "en",
    "indian": "en",
    "kenyan": "en",
    "nigerian": "en",
    "jamaican": "en",
    "trinidadian": "en",
    "zimbabwean": "en",
    "japanese": "ja",
    "korean": "ko",
    "chinese": "zh",
    "thai": "th",
    "indonesian": "id",
    "malaysian": "ms",
    "filipino": "fil",
    "french": "fr",
    "french canadian": "fr",
    "german": "de",
    "spanish": "es",
    "european spanish": "es",
    "mexican spanish": "es",
    "italian": "it",
    "russian": "ru",
    "brazilian": "pt",
    "brazilian portuguese": "pt",
    "european portuguese": "pt",
    "portuguese": "pt",
    "finnish": "fi",
    "middle eastern": "ar",
    "transylvanian": "ro",
}

CATALOG_FETCH_JS = """async () => {
    const findSendRequest = () => {
        const stack = [document.body];
        const seen = new Set();
        while (stack.length) {
            const el = stack.pop();
            if (!el) continue;
            for (const k of Object.keys(el)) {
                if (k.startsWith('__reactFiber$')) {
                    let cur = el[k];
                    while (cur && !seen.has(cur)) {
                        seen.add(cur);
                        const val = cur.memoizedProps && cur.memoizedProps.value;
                        if (val && typeof val.sendRequest === 'function') return val.sendRequest;
                        let st = cur.memoizedState;
                        while (st) {
                            if (st.memoizedState && typeof st.memoizedState.sendRequest === 'function') {
                                return st.memoizedState.sendRequest;
                            }
                            st = st.next;
                        }
                        cur = cur.return;
                    }
                }
            }
            if (el.children) {
                for (let i = 0; i < el.children.length; i++) stack.push(el.children[i]);
            }
        }
        return null;
    };
    const sr = findSendRequest();
    if (!sr) return { ok: false, error: 'sendRequest_not_found', voices: [] };
    const all = [];
    const seenIds = new Set();
    let offset = 0;
    for (let page = 0; page < 40; page++) {
        const resp = await sr('voice.catalog', { limit: 100, offset, pin_selected: false });
        const list = (resp && (resp.voices || resp.items || resp.results)) || (Array.isArray(resp) ? resp : []);
        if (!list.length) break;
        for (const v of list) {
            if (v && v.id && !seenIds.has(v.id)) {
                seenIds.add(v.id);
                all.push(v);
            }
        }
        if (list.length < 100) break;
        offset += list.length;
    }
    try {
        const custom = await sr('voice.custom_voices.list', {});
        const clist = (custom && (custom.voices || custom.custom_voices || custom.items)) || (Array.isArray(custom) ? custom : []);
        for (const v of clist) {
            const vid = v && (v.voice_id || v.id);
            if (vid && !seenIds.has(vid)) {
                seenIds.add(vid);
                all.unshift({
                    id: vid,
                    name: v.voice_name || v.name || vid,
                    description: v.description || 'Custom voice',
                    gender: v.gender || '',
                    accent: v.accent || 'Custom',
                    tone: v.tone || 'Custom',
                    source: 'custom',
                });
            }
        }
    } catch (_) {}
    return { ok: true, voices: all };
}"""


import re


_SPEAKER1_LABELS = {
    "a", "1", "host", "mc", "s1", "speaker 1", "speaker1",
    "người 1", "nguoi 1", "person 1", "p1",
}
_SPEAKER2_LABELS = {
    "b", "2", "guest", "khách", "khach", "s2", "speaker 2", "speaker2",
    "người 2", "nguoi 2", "person 2", "p2",
}
_PREFIX_RE = re.compile(r"^\s*([^\n:：]{1,28})\s*[:：]\s*(.+)$")


def split_tts_chunks(text: str, max_chars: int = 2400) -> list[str]:
    """Split long TTS text into sentence-aligned chunks <= max_chars."""
    clean = str(text or "").strip()
    if not clean:
        return []
    if len(clean) <= max_chars:
        return [clean]
    chunks: list[str] = []
    paragraphs = [p.strip() for p in re.split(r"\r?\n+", clean) if p.strip()]
    buf = ""
    for para in paragraphs:
        sentences = [s.strip() for s in re.split(r"(?<=[.!?…])\s+", para) if s.strip()] or [para]
        for sent in sentences:
            if len(sent) > max_chars:
                if buf:
                    chunks.append(buf)
                    buf = ""
                for i in range(0, len(sent), max_chars):
                    part = sent[i:i + max_chars].strip()
                    if part:
                        chunks.append(part)
                continue
            cand = f"{buf} {sent}".strip() if buf else sent
            if len(cand) <= max_chars:
                buf = cand
            else:
                if buf:
                    chunks.append(buf)
                buf = sent
    if buf:
        chunks.append(buf)
    return chunks


def parse_podcast_turns(text: str) -> list[dict[str, Any]]:
    """Parse a 2-speaker podcast script into ordered turns [{speaker: 1|2, label, text}]."""
    lines = [ln.strip() for ln in str(text or "").splitlines() if ln.strip()]
    if not lines:
        return []
    turns: list[dict[str, Any]] = []
    custom_map: dict[str, int] = {}
    next_alt = 1
    for line in lines:
        m = _PREFIX_RE.match(line)
        speaker = None
        label = ""
        body = line
        if m:
            raw_label = m.group(1).strip()
            candidate_body = m.group(2).strip()
            low = raw_label.lower()
            if low in _SPEAKER1_LABELS:
                speaker, label, body = 1, raw_label, candidate_body
            elif low in _SPEAKER2_LABELS:
                speaker, label, body = 2, raw_label, candidate_body
            elif len(raw_label.split()) <= 3 and not any(ch in raw_label for ch in ".!?"):
                if low not in custom_map and len(custom_map) < 2:
                    custom_map[low] = len(custom_map) + 1
                if low in custom_map:
                    speaker, label, body = custom_map[low], raw_label, candidate_body
        if speaker is None:
            speaker = next_alt
            label = f"Người {speaker}"
        next_alt = 2 if speaker == 1 else 1
        if not body:
            continue
        for chunk in split_tts_chunks(body):
            turns.append({"speaker": speaker, "label": label, "text": chunk})
    return turns


def accent_to_lang(accent: str) -> str:
    key = str(accent or "").strip().lower()
    if key in ACCENT_TO_LANG:
        return ACCENT_TO_LANG[key]
    for k, lang in ACCENT_TO_LANG.items():
        if k in key:
            return lang
    return "en" if key else ""


def normalize_gender(value: Any) -> str:
    raw = str(value or "").strip().lower()
    if raw in {"feminine", "female", "f", "woman", "nữ", "nu"}:
        return "female"
    if raw in {"masculine", "male", "m", "man", "nam"}:
        return "male"
    return ""


def normalize_voice(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    vid = str(raw.get("id") or raw.get("voice_id") or "").strip()
    if not vid:
        return None
    name = str(raw.get("name") or raw.get("voice_name") or vid).strip()
    accent = str(raw.get("accent") or "").strip()
    tone = str(raw.get("tone") or "").strip()
    gender_raw = str(raw.get("gender") or "").strip()
    gender = normalize_gender(gender_raw)
    description = str(raw.get("description") or "").strip()
    lang = str(raw.get("lang") or "").strip().lower() or accent_to_lang(accent)
    return {
        "id": vid,
        "name": name,
        "gender": gender,
        "gender_label": gender_raw or ("Feminine" if gender == "female" else "Masculine" if gender == "male" else ""),
        "accent": accent,
        "tone": tone,
        "lang": lang,
        "description": description or ", ".join(p for p in (gender_raw, accent, tone) if p),
        "source": str(raw.get("source") or "muse"),
    }


def format_voice_direction(voice_id: str, voice_name: str = "", voice_meta: dict[str, Any] | None = None) -> str:
    vid = str(voice_id or "").strip()
    if not vid:
        return ""
    meta = voice_meta or {}
    name = str(voice_name or meta.get("name") or "").strip()
    desc = str(meta.get("description") or "").strip()
    details = " — ".join(part for part in (name, desc) if part)
    label = f'"{vid}" ({details})' if details else f'"{vid}"'
    return (
        f"Voice direction: Use Muse voice ID {label} for all spoken dialogue/narration in this video. "
        "Keep this exact voice consistent throughout the video."
    )


def parse_sse_mp3(raw_text: str) -> bytes:
    """Decode Muse /api/hatch/voice/tts/stream SSE response into MP3 bytes."""
    chunks: list[bytes] = []
    for block in raw_text.replace("\r\n", "\n").split("\n\n"):
        for line in block.split("\n"):
            if not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if not payload or payload == "[DONE]":
                continue
            try:
                obj = json.loads(payload)
            except ValueError:
                continue
            if obj.get("type") == "tts.delta" and isinstance(obj.get("audio"), str) and obj["audio"]:
                try:
                    chunks.append(base64.b64decode(obj["audio"]))
                except ValueError:
                    continue
            elif obj.get("type") == "error":
                msg = obj.get("message") or obj.get("error") or "Muse TTS báo lỗi"
                raise AppError(str(msg), "muse_tts_error", 502)
    return b"".join(chunks)


def _cookie_header(cookies: list[dict[str, Any]]) -> str:
    pairs = []
    for item in cookies:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        val = str(item.get("value") or "")
        if name:
            pairs.append(f"{name}={val}")
    return "; ".join(pairs)


def filter_voices(
    voices: list[dict[str, Any]],
    *,
    lang: str = "",
    accent: str = "",
    gender: str = "",
    tone: str = "",
    q: str = "",
    favorites: set[str] | None = None,
) -> list[dict[str, Any]]:
    favs = favorites or set()
    lang_q = str(lang or "").strip().lower()
    if lang_q in {"all", "*", "any"}:
        lang_q = ""
    accent_q = str(accent or "").strip().lower()
    gender_q = normalize_gender(gender) if gender else ""
    tone_q = str(tone or "").strip().lower()
    text_q = str(q or "").strip().lower()

    out: list[dict[str, Any]] = []
    for row in voices:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        if lang_q:
            rlang = str(row.get("lang") or "").lower()
            if not rlang or not rlang.startswith(lang_q):
                continue
        if accent_q and accent_q not in str(row.get("accent") or "").lower():
            continue
        if gender_q and normalize_gender(row.get("gender")) != gender_q:
            continue
        if tone_q and tone_q not in str(row.get("tone") or "").lower():
            continue
        if text_q:
            hay = " ".join(str(row.get(k) or "") for k in ("id", "name", "accent", "tone", "description", "lang")).lower()
            if text_q not in hay:
                continue
        vid = str(row["id"])
        out.append({**row, "id": vid, "fav": vid in favs})

    out.sort(key=lambda v: (0 if v.get("fav") else 1))
    return out


class MuseVoiceService:
    def __init__(self, data_dir: Path, media=None):
        self.cache_path = Path(data_dir).expanduser().resolve() / "muse_voices_cache.json"
        self.media = media
        self._lock = asyncio.Lock()
        self._fetched_at: float = 0.0
        self._voices: list[dict[str, Any]] = []
        self._load_cache()

    def _load_cache(self):
        if not self.cache_path.is_file():
            return
        try:
            payload = json.loads(self.cache_path.read_text(encoding="utf-8"))
            rows = payload.get("voices") if isinstance(payload, dict) else None
            if isinstance(rows, list):
                normalized = [v for v in (normalize_voice(r) for r in rows) if v]
                if normalized:
                    self._voices = normalized
                    self._fetched_at = float(payload.get("fetched_at") or 0.0)
        except Exception:
            pass

    def _save_cache(self, voices: list[dict[str, Any]]):
        self._voices = voices
        self._fetched_at = time.time()
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.cache_path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps({"fetched_at": self._fetched_at, "count": len(voices), "voices": voices}, ensure_ascii=False),
            encoding="utf-8",
        )
        tmp.replace(self.cache_path)

    def has_fresh_cache(self) -> bool:
        return bool(self._voices) and (time.time() - self._fetched_at) < CACHE_TTL_SECONDS

    def cached_voices(self) -> list[dict[str, Any]]:
        return list(self._voices)

    def fetched_at(self) -> float:
        return self._fetched_at

    def get_voice(self, voice_id: str) -> dict[str, Any] | None:
        vid = str(voice_id or "").strip()
        if not vid:
            return None
        return next((v for v in self._voices if v["id"] == vid), None)

    def filter_options(self) -> dict[str, list[str]]:
        accents = sorted({v["accent"] for v in self._voices if v.get("accent")})
        tones = sorted({v["tone"] for v in self._voices if v.get("tone")})
        langs = sorted({v["lang"] for v in self._voices if v.get("lang")})
        return {"accents": accents, "tones": tones, "langs": langs}

    async def sync_from_page(self, page) -> list[dict[str, Any]]:
        async with self._lock:
            # Wait briefly for Muse React app & Noise channel to hydrate
            result = None
            for _ in range(6):
                result = await page.evaluate(CATALOG_FETCH_JS)
                if isinstance(result, dict) and result.get("ok") and result.get("voices"):
                    break
                await asyncio.sleep(1.2)
            require(
                isinstance(result, dict) and result.get("ok") and bool(result.get("voices")),
                "Không lấy được danh sách giọng từ Muse. Kiểm tra đăng nhập tài khoản Muse rồi thử lại.",
                "muse_voices_unavailable",
                502,
            )
            normalized = [v for v in (normalize_voice(r) for r in result["voices"]) if v]
            require(normalized, "Danh sách giọng Muse trống", "muse_voices_empty", 502)
            self._save_cache(normalized)
            return list(normalized)

    async def synthesize_tts(
        self,
        text: str,
        voice: dict[str, Any] | str,
        output: str | Path,
        *,
        cookies_candidates: list[list[dict[str, Any]]],
        proxy_candidates: list[str | None] | None = None,
        app_url: str = "https://muse.ai/",
        cancel: asyncio.Event | None = None,
        max_attempts: int = 3,
        backoff_base: float = 1.5,
    ) -> dict[str, Any]:
        check_cancel(cancel)
        text = str(text or "").strip()
        require(text, "Nội dung đọc không được để trống")
        voice_id = str(voice.get("id") if isinstance(voice, dict) else voice or "").strip()
        require(voice_id, "Thiếu ID giọng Muse")
        require(cookies_candidates, "Chưa có tài khoản Muse đã đăng nhập (có cookie) để tạo giọng đọc", "muse_account_required", 409)

        parsed = urlsplit(str(app_url or "https://muse.ai/"))
        base = f"{parsed.scheme or 'https'}://{parsed.netloc or 'muse.ai'}"
        endpoint = base + "/api/hatch/voice/tts/stream"
        attempts = max(1, int(max_attempts))

        async def _sleep_backoff(delay: float) -> None:
            if delay <= 0:
                return
            if cancel is None:
                await asyncio.sleep(delay)
                return
            try:
                await asyncio.wait_for(cancel.wait(), timeout=delay)
            except asyncio.TimeoutError:
                return
            check_cancel(cancel)

        audio_bytes = b""
        last_error: AppError | None = None
        for idx, cookies in enumerate(cookies_candidates):
            check_cancel(cancel)
            header = _cookie_header(cookies)
            if not header:
                continue
            proxy_url = proxy_candidates[idx] if proxy_candidates and idx < len(proxy_candidates) else None
            for attempt in range(attempts):
                check_cancel(cancel)
                retryable = False
                try:
                    async with httpx.AsyncClient(proxy=proxy_url, timeout=httpx.Timeout(60.0, connect=20.0), follow_redirects=True, trust_env=False) as client:
                        resp = await client.post(
                            endpoint,
                            headers={
                                "Content-Type": "application/json",
                                "Accept": "text/event-stream",
                                "Cookie": header,
                                "Origin": base,
                                "Referer": base + "/",
                                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                                "Sec-Fetch-Site": "same-origin",
                                "Sec-Fetch-Mode": "cors",
                                "Sec-Fetch-Dest": "empty",
                            },
                            json={"voiceId": voice_id, "text": text, "audioFormat": "mp3"},
                        )
                    if resp.status_code in {401, 403}:
                        logger.warning("Muse TTS auth error HTTP %s (voice=%s, candidate=%d)", resp.status_code, voice_id, idx)
                        last_error = AppError("Phiên đăng nhập Muse đã hết hạn — hãy đăng nhập lại tài khoản Muse", "muse_auth_expired", 401)
                        break
                    if resp.status_code >= 400:
                        snippet = " ".join((resp.text or "").split())[:240]
                        logger.warning(
                            "Muse TTS HTTP %s (voice=%s, candidate=%d, attempt=%d/%d): %s",
                            resp.status_code, voice_id, idx, attempt + 1, attempts, snippet or "<empty>",
                        )
                        last_error = AppError(f"Muse TTS trả lỗi HTTP {resp.status_code}", "muse_tts_http_error", 502)
                        retryable = resp.status_code in RETRYABLE_TTS_STATUS
                        if not retryable:
                            break
                    else:
                        audio_bytes = parse_sse_mp3(resp.text)
                        if audio_bytes:
                            break
                        logger.warning("Muse TTS returned empty audio (voice=%s, candidate=%d, attempt=%d/%d)", voice_id, idx, attempt + 1, attempts)
                        last_error = AppError("Muse TTS không trả về dữ liệu âm thanh", "muse_tts_empty", 502)
                        retryable = True
                except AppError as exc:
                    last_error = exc
                    break
                except httpx.TimeoutException:
                    logger.warning("Muse TTS timeout (voice=%s, candidate=%d, attempt=%d/%d)", voice_id, idx, attempt + 1, attempts)
                    last_error = AppError("Muse TTS quá thời gian chờ", "upstream_timeout", 504)
                    retryable = True
                except httpx.HTTPError as exc:
                    logger.warning("Muse TTS network error (voice=%s, candidate=%d, attempt=%d/%d): %s", voice_id, idx, attempt + 1, attempts, exc)
                    last_error = AppError(f"Lỗi kết nối Muse TTS: {exc}", "upstream_network_error", 502)
                    retryable = True

                if retryable and attempt + 1 < attempts:
                    await _sleep_backoff(backoff_base * (attempt + 1))
            if audio_bytes:
                break

        if not audio_bytes:
            raise last_error or AppError("Không tạo được giọng đọc từ Muse", "muse_tts_failed", 502)

        target = Path(output).expanduser().resolve()
        if target.suffix.lower() != ".mp3":
            target = target.with_suffix(".mp3")
        target.parent.mkdir(parents=True, exist_ok=True)
        staging = target.with_name("." + target.name + ".part")
        try:
            staging.write_bytes(audio_bytes)
            duration = 0.0
            if self.media is not None:
                probe = await self.media.probe(staging)
                require(probe.get("audio") and probe.get("duration", 0) > 0, "File âm thanh Muse TTS không hợp lệ", "invalid_audio", 502)
                duration = float(probe["duration"])
            staging.replace(target)
        except BaseException:
            staging.unlink(missing_ok=True)
            raise
        return {"path": str(target), "duration": duration, "voice_id": voice_id, "source": "muse"}
