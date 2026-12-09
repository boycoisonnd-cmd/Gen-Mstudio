"""Interpret quota facts once. Unknown add-on credit is not exhausted credit."""
import math
import re


_UNIT_SCALES = {
    "b": 1e9, "bn": 1e9, "billion": 1e9, "tỷ": 1e9, "ty": 1e9,
    "m": 1e6, "mn": 1e6, "million": 1e6, "triệu": 1e6, "trieu": 1e6,
    "k": 1e3, "thousand": 1e3, "nghìn": 1e3, "nghin": 1e3, "ngàn": 1e3, "ngan": 1e3,
}


def parse_token_amount(label: str | None) -> int | None:
    """Parse human token counts like '6B', '1.5B tokens left', 'còn 500 triệu token' -> int."""
    if not label:
        return None
    m = re.search(
        r"(\d+(?:[.,]\d+)?)\s*(tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|billion|million|thousand|bn|mn|b|m|k)?(?:\s*tokens?|\b)",
        str(label), re.I,
    )
    if not m:
        return None
    raw_num = m.group(1).replace(",", ".")
    unit = (m.group(2) or "").strip().lower()
    try:
        val = float(raw_num) * _UNIT_SCALES.get(unit, 1.0)
        return max(0, int(round(val))) if math.isfinite(val) else None
    except ValueError:
        return None


def _extract_used_percent(text: str) -> float | None:
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*%\s*(?:used|đã dùng|đã sử dụng)", text, re.I)
    if not m:
        m = re.search(r"(?:used|usage|đã dùng|đã sử dụng)[^\d\n]{0,30}(\d+(?:[.,]\d+)?)\s*%", text, re.I)
    if not m:
        return None
    try:
        return min(100.0, max(0.0, float(m.group(1).replace(",", "."))))
    except ValueError:
        return None


def parse_muse_usage_text(raw: str) -> dict:
    """Parse Muse Settings -> General -> Usage text (English or Vietnamese)."""
    text = str(raw or "").strip()
    if not text:
        return {"known": False, "percent": None, "weekly_percent": None, "quota_reset": "",
                "topup_percent": None, "topup_left": None, "exhausted": False, "text": ""}

    # Isolate from the last "Usage" / "Mức sử dụng" header if full body text was passed.
    usage_matches = list(re.finditer(r"(?:^|\n)\s*(?:Usage|Mức sử dụng)\s*(?:\n|$)", text, re.I))
    section = text[usage_matches[-1].start():] if usage_matches else text
    # Trim trailing settings sections after Usage (Upgrade / Language / Appearance / Ngôn ngữ / Giao diện)
    end_m = re.search(r"\n\s*(?:Language|Appearance|Ngôn ngữ|Giao diện)\s*(?:\n|$)", section, re.I)
    if end_m:
        section = section[:end_m.start()]
    section = section.strip()

    # Split into weekly block and additional/topup block.
    topup_split = re.search(r"(?:Additional tokens|Extra tokens|Token bổ sung|Top-?up)", section, re.I)
    weekly_part = section[:topup_split.start()] if topup_split else section
    topup_part = section[topup_split.start():] if topup_split else ""

    weekly_percent = _extract_used_percent(weekly_part)
    reset_m = re.search(r"(?:resets?\s+on|đặt lại(?:\s+vào)?)\s+([^\n]+)", weekly_part, re.I)
    quota_reset = reset_m.group(1).strip() if reset_m else ""

    topup_percent = _extract_used_percent(topup_part) if topup_part else None
    topup_left = None
    if topup_part:
        left_m = re.search(r"(\d+(?:[.,]\d+)?\s*(?:tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|billion|million|thousand|bn|mn|b|m|k)?)\s*tokens?\s*(?:left|remaining)", topup_part, re.I)
        if not left_m:
            left_m = re.search(r"còn\s+(\d+(?:[.,]\d+)?\s*(?:tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|b|m|k)?)\s*tokens?", topup_part, re.I)
        if left_m:
            topup_left = parse_token_amount(left_m.group(1))

    explicit_exhausted = bool(re.search(r"quota exhausted|usage limit reached|no credits remaining|đã hết (?:hạn mức|lượt)|hạn mức đã hết", section, re.I))
    if weekly_percent is not None and weekly_percent >= 100.0:
        if topup_left is not None:
            exhausted = topup_left <= 0
        elif topup_percent is not None:
            exhausted = topup_percent >= 100.0
        else:
            exhausted = True
    else:
        exhausted = explicit_exhausted

    known = any(v is not None for v in (weekly_percent, topup_percent, topup_left)) or exhausted
    summary_lines = [ln.strip() for ln in section.splitlines() if ln.strip()][:8]
    return {
        "known": known,
        "percent": weekly_percent,
        "weekly_percent": weekly_percent,
        "quota_reset": quota_reset,
        "topup_percent": topup_percent,
        "topup_left": topup_left,
        "exhausted": exhausted,
        "text": " · ".join(summary_lines) if known else "",
    }


def finite(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError, OverflowError):
        return None


def quota_state(account, threshold=100):
    threshold = finite(threshold)
    threshold = max(1, min(100, threshold if threshold is not None else 100))
    raw = {key: account.get(key) for key in ["quota_exhausted", "quota_percent", "weekly_percent", "topup_percent", "topup_left", "topup_total"]}
    weekly = finite(raw["weekly_percent"])
    if weekly is not None and not 0 <= weekly <= 100:
        weekly = None
    topup = finite(raw["topup_percent"])
    if topup is not None and not 0 <= topup <= 100:
        topup = None
    left, total = finite(raw["topup_left"]), finite(raw["topup_total"])
    if topup is None and left is not None and left >= 0:
        if left == 0:
            topup = 100.0
        elif total is not None and total >= left and total > 0:
            topup = 100 * (1 - left / total)
    if raw["quota_exhausted"] in (True, 1):
        blocked, reason = True, "upstream_exhausted"
    elif weekly is not None and weekly < threshold or topup is not None and topup < threshold:
        blocked, reason = False, "credit_available"
    elif weekly is not None and topup is not None:
        blocked, reason = True, "weekly_and_topup_threshold"
    else:
        blocked, reason = None, "quota_unknown"
    return {"blocked": blocked, "reason": reason, "threshold": threshold, "weekly_percent": weekly,
            "topup_percent": topup, "source": raw}


def video_usage(repo, account_id, now):
    return repo.one("SELECT COALESCE(SUM(n),0) AS n FROM gen_log WHERE account_id=? AND kind='video' AND ts>=? AND ts<=?",
                    (account_id, now-86400, now))["n"]
