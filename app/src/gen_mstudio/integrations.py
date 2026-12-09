"""Explicit HTTP clients for user-selected services. Responses never imply local generation."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
import time
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx

from .errors import AppError, require
from .media import check_cancel, file_url


def unwrap(value: Any) -> Any:
    if isinstance(value, dict) and "data" in value:
        return value["data"]
    return value


_IMAGE_MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
}
_VIDEO_MIME_TYPES = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
}


def _prepare_vision_refs(
    refs: list[Any] | None,
    *,
    allow_video: bool,
    max_images: int = 8,
    max_total_bytes: int = 12 * 1024 * 1024,
) -> list[tuple[str, str]]:
    if not refs:
        return []
    seen: set[Path] = set()
    grid_file: Path | None = None
    other_images: list[Path] = []
    videos: list[Path] = []
    for item in refs:
        raw_path = item.get("path", "") if isinstance(item, dict) else str(item or "")
        if not raw_path:
            continue
        p = Path(raw_path).expanduser()
        try:
            if not p.is_file():
                continue
            resolved = p.resolve()
        except OSError:
            continue
        if resolved in seen:
            continue
        seen.add(resolved)
        ext = resolved.suffix.lower()
        if ext in _IMAGE_MIME_TYPES:
            if resolved.name == "grid_samples.jpg" and grid_file is None:
                grid_file = resolved
            else:
                other_images.append(resolved)
        elif allow_video and ext in _VIDEO_MIME_TYPES:
            videos.append(resolved)

    selected_images: list[Path] = []
    if grid_file is not None and max_images > 0:
        selected_images.append(grid_file)
    remaining = max(0, max_images - len(selected_images))
    if remaining > 0 and other_images:
        if len(other_images) <= remaining:
            selected_images.extend(other_images)
        elif remaining == 1:
            selected_images.append(other_images[0])
        else:
            last_idx = len(other_images) - 1
            indices = [round(i * last_idx / (remaining - 1)) for i in range(remaining)]
            selected_images.extend(other_images[idx] for idx in indices)

    ordered: list[tuple[Path, str]] = [
        (p, _IMAGE_MIME_TYPES[p.suffix.lower()]) for p in selected_images
    ]
    if allow_video and videos:
        ordered.append((videos[0], _VIDEO_MIME_TYPES[videos[0].suffix.lower()]))

    prepared: list[tuple[str, str]] = []
    total_bytes = 0
    for p, mime in ordered:
        try:
            data = p.read_bytes()
        except OSError:
            continue
        if not data or total_bytes + len(data) > max_total_bytes:
            continue
        total_bytes += len(data)
        prepared.append((mime, base64.b64encode(data).decode("ascii")))
    return prepared


def _attach_openai_vision(messages: list[dict], refs: list[Any] | None) -> list[dict]:
    copied = [dict(m) for m in messages]
    vision_parts = _prepare_vision_refs(refs, allow_video=False)
    if not vision_parts or not copied:
        return copied
    target_idx = next((i for i in range(len(copied) - 1, -1, -1) if copied[i].get("role") == "user"), len(copied) - 1)
    msg = copied[target_idx]
    img_blocks = [
        {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}", "detail": "auto"}}
        for mime, b64 in vision_parts
    ]
    existing = msg.get("content")
    if isinstance(existing, list):
        msg["content"] = [*existing, *img_blocks]
    else:
        msg["content"] = [{"type": "text", "text": str(existing or "")}, *img_blocks]
    return copied


def audio_extension(data: bytes) -> str:
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        return ".wav"
    if data.startswith(b"ID3") or (len(data) > 1 and data[0] == 255 and data[1] & 224 == 224):
        return ".mp3"
    if data.startswith(b"OggS"):
        return ".ogg"
    if data[4:8] == b"ftyp":
        return ".m4a"
    raise AppError("Dịch vụ không trả file âm thanh nhận diện được", "invalid_audio", 502)


class Integrations:
    def __init__(self, repo, paths: dict[str, Path], emit, client: httpx.AsyncClient | None = None):
        self.repo, self.paths, self.emit = repo, paths, emit
        self.client = client or httpx.AsyncClient(timeout=httpx.Timeout(60, connect=20), follow_redirects=False)
        self._owns_client = client is None
        self._voices: tuple[float, list[dict]] = (0, [])

    async def close(self):
        if self._owns_client:
            await self.client.aclose()

    def _key(self, name: str, payload: dict | None = None) -> str:
        key = str((payload or {}).get("key") or self.repo.settings().get(name) or "").strip()
        require(key, f"Chưa nhập {name.replace('_', ' ')} trong Cài đặt", "credential_required", 409)
        return key

    def _base(self, name: str, default: str) -> str:
        return str(self.repo.settings().get(name) or default).rstrip("/")

    async def request(self, method: str, url: str, *, headers: dict | None = None, payload=None,
                      json_body: bool = True, max_bytes: int = 32 * 1024 * 1024,
                      text_response: bool = False) -> Any:
        parsed = urlsplit(url)
        require(parsed.scheme == "https" or parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "::1"},
                "API cần URL HTTPS (HTTP chỉ dành cho localhost)", "invalid_endpoint")
        try:
            timeout = float(self.repo.settings().get("api_timeout") or 60)
            require(1 <= timeout <= 3600, "API timeout phải từ 1 đến 3600 giây")
            async with self.client.stream(method, url, headers=headers, json=payload if json_body else None,
                                          content=payload if not json_body else None, timeout=timeout) as response:
                raw = bytearray()
                async for part in response.aiter_bytes():
                    if len(raw) + len(part) > max_bytes:
                        raise AppError("Phản hồi dịch vụ vượt giới hạn dung lượng", "response_too_large", 502,
                                       {"max_bytes": max_bytes})
                    raw.extend(part)
                if 300 <= response.status_code < 400:
                    raise AppError("Dịch vụ chuyển hướng; kiểm tra lại URL đăng nhập/API", "upstream_redirect", 502,
                                   {"status": response.status_code})
                if response.status_code < 400 and text_response:
                    require("text/html" not in response.headers.get("content-type", "").lower(),
                            "Dịch vụ trả trang HTML thay vì nội dung prompt", "upstream_invalid_content", 502)
                    require("attachment" not in response.headers.get("content-disposition", "").lower(),
                            "Nội dung được bàn giao dạng file; hãy mở trang Market để tải thủ công", "delivery_is_attachment", 409)
                    try:
                        text = bytes(raw).decode("utf-8-sig")
                    except UnicodeDecodeError as exc:
                        raise AppError("Nội dung prompt không phải UTF-8", "upstream_invalid_content", 502) from exc
                    require(text.strip(), "Nội dung dịch vụ trả rỗng", "upstream_empty", 502)
                    return text
                try:
                    data = json.loads(raw) if raw else {}
                except (ValueError, UnicodeDecodeError) as exc:
                    raise AppError("Dịch vụ trả dữ liệu không phải JSON", "upstream_invalid_json", 502,
                                   {"status": response.status_code}) from exc
                if response.status_code >= 400:
                    message = (data.get("message") or data.get("error") or data.get("detail")) if isinstance(data, dict) else None
                    if isinstance(message, dict):
                        message = message.get("message") or message.get("code")
                    message = str(message or "Yêu cầu thất bại")
                    authorization = (headers or {}).get("Authorization", "")
                    if authorization.startswith("Bearer "):
                        message = message.replace(authorization[7:], "[redacted]")
                    raise AppError(f"Dịch vụ trả HTTP {response.status_code}: {str(message or 'Yêu cầu thất bại')[:600]}",
                                   "upstream_http_error", 502, {"upstream_status": response.status_code})
                return data
        except httpx.TimeoutException as exc:
            raise AppError("Dịch vụ không phản hồi kịp; kiểm tra kết nối rồi thử lại", "upstream_timeout", 504) from exc
        except httpx.HTTPError as exc:
            raise AppError(f"Không kết nối được dịch vụ ({type(exc).__name__})", "upstream_unavailable", 502) from exc

    async def download(self, url: str, *, max_bytes: int = 512 * 1024 * 1024,
                       cancel: asyncio.Event | None = None) -> bytes:
        parsed = urlsplit(url)
        require(parsed.scheme == "https" or parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"},
                "Link tải cần HTTPS", "invalid_download_url")
        try:
            async with self.client.stream("GET", url) as response:
                require(200 <= response.status_code < 300, f"Không tải được file: HTTP {response.status_code}", "download_failed", 502)
                result = bytearray()
                async for part in response.aiter_bytes():
                    check_cancel(cancel)
                    require(len(result) + len(part) <= max_bytes, "File tải quá lớn", "download_capacity", 502)
                    result.extend(part)
                require(bool(result), "File tải rỗng", "download_empty", 502)
                return bytes(result)
        except httpx.HTTPError as exc:
            raise AppError("Kết nối tải file bị gián đoạn", "download_failed", 502) from exc

    async def deepseek(self, action: str, payload: dict) -> dict:
        if "key" in payload:
            self.repo.set_settings({"deepseek_key": str(payload["key"]).strip()})
        key = self._key("deepseek_key", payload)
        base = self._base("deepseek_url", "https://api.deepseek.com")
        headers = {"Authorization": "Bearer " + key}
        if action in {"status", "balance", "check"}:
            value = await self.request("GET", base + "/user/balance", headers=headers)
            rows = value.get("balance_infos", []) if isinstance(value, dict) else []
            return {"has_key": True, "masked": key[:4] + "…" + key[-4:], "available": bool(value.get("is_available")),
                    "text": ", ".join(f"{x.get('total_balance', '?')} {x.get('currency', '')}" for x in rows), "balance": value}
        require(action in {"chat", "ask"}, "Thao tác DeepSeek không hợp lệ")
        messages = payload.get("messages") or [{"role": "user", "content": str(payload.get("text") or "")}]
        require(isinstance(messages, list) and bool(messages), "Thiếu messages")
        body = {"model": str(payload.get("model") or self.repo.settings().get("deepseek_model") or "deepseek-chat"),
                "messages": messages, "stream": False, "max_tokens": int(payload.get("max_tokens") or 8192)}
        if payload.get("json_mode"):
            body["response_format"] = {"type": "json_object"}
        value = await self.request("POST", base + "/chat/completions", headers=headers, payload=body)
        try:
            choice = value["choices"][0]
            content = choice["message"]["content"]
            require(isinstance(content, str) and bool(content.strip()), "DeepSeek trả nội dung rỗng", "upstream_empty", 502)
        except (KeyError, IndexError, TypeError) as exc:
            raise AppError("DeepSeek trả cấu trúc không hợp lệ", "upstream_invalid_response", 502) from exc
        return {"content": content, "usage": value.get("usage", {}), "finish_reason": choice.get("finish_reason")}

    async def voices(self, *, force: bool = False) -> list[dict]:
        if not force and time.time() - self._voices[0] < 300:
            return self._voices[1]
        key = self._key("voicetube_key")
        base = self._base("voicetube_url", "https://www.voicetube.net")
        data = unwrap(await self.request("GET", base + "/api/v1/voices", headers={"Authorization": "Bearer " + key}))
        rows = data if isinstance(data, list) else data.get("voices") or data.get("items") or []
        require(isinstance(rows, list), "Danh sách giọng không hợp lệ", "upstream_invalid_response", 502)
        result = []
        for value in rows:
            if not isinstance(value, dict):
                continue
            ident = value.get("id") or value.get("voiceId") or value.get("voiceProfileId") or value.get("libraryVoiceId")
            if ident is None:
                continue
            result.append({**value, "id": str(ident), "name": value.get("name") or value.get("displayName") or str(ident),
                           "lang": value.get("language") or value.get("lang") or "", "demo": value.get("demo") or value.get("sampleUrl") or value.get("previewUrl")})
        self._voices = (time.time(), result)
        return result

    async def voicetube(self, action: str, payload: dict) -> dict:
        if "key" in payload:
            self.repo.set_settings({"voicetube_key": str(payload["key"]).strip()})
            self._voices = (0, [])
        key = self._key("voicetube_key", payload)
        headers = {"Authorization": "Bearer " + key}
        base = self._base("voicetube_url", "https://www.voicetube.net")
        if action in {"status", "me", "check"}:
            value = unwrap(await self.request("GET", base + "/api/v1/me", headers=headers))
            return {"has_key": True, "masked": key[:4] + "…" + key[-4:], "user": value,
                    "email": value.get("email", ""), "credits": value.get("credits")}
        if action == "voices":
            return {"voices": await self.voices(force=bool(payload.get("force")))}
        if action == "job":
            jid = str(payload.get("id") or "")
            require(bool(re.fullmatch(r"[\w-]+", jid)), "Job ID không hợp lệ")
            return unwrap(await self.request("GET", base + "/api/v1/tts/jobs/" + jid, headers=headers))
        if action == "create":
            text = str(payload.get("text") or "").strip()
            require(text, "Thiếu nội dung đọc")
            voice = payload.get("voice")
            if not isinstance(voice, dict):
                voice = next((v for v in await self.voices() if v["id"] == str(voice)), None)
            require(voice, "Không tìm thấy giọng; hãy nạp lại danh sách giọng VoiceTube")
            body = {"text": text, "qualityMode": payload.get("quality") or "standard",
                    "language": payload.get("language") or "vi", "speed": max(.7, min(1.3, float(payload.get("speed") or 1)))}
            vid = str(voice.get("id") or voice.get("libraryVoiceId") or voice.get("voiceProfileId") or "")
            if voice.get("voiceProfileId") or str(voice.get("kind") or voice.get("source") or voice.get("type") or "").lower() in {"custom", "cloned", "system"}:
                body["voiceProfileId"] = voice.get("voiceProfileId") or vid
            else:
                body.update(engine=voice.get("engine") or "minimax", generationMode=voice.get("generationMode") or "library", libraryVoiceId=voice.get("libraryVoiceId") or vid)
            value = unwrap(await self.request("POST", base + "/api/v1/tts/jobs", headers=headers, payload=body))
            jid = value.get("jobId") or value.get("id")
            require(jid, "VoiceTube không trả jobId; kiểm tra API và giọng đã chọn", "upstream_invalid_response", 502)
            return {**value, "jobId": str(jid)}
        if action == "favorite":
            vid = str(payload.get("voice") or "")
            require(vid, "Thiếu giọng")
            favorites = list(self.repo.settings().get("voicetube_favorites") or [])
            if payload.get("on") and vid not in favorites:
                favorites.append(vid)
            elif not payload.get("on"):
                favorites = [x for x in favorites if x != vid]
            self.repo.set_settings({"voicetube_favorites": favorites})
            return {"favorites": favorites}
        raise AppError("Thao tác VoiceTube không hợp lệ")

    async def tts(self, text: str, voice, output: Path, *, speed: float = 1, language: str = "vi",
                  cancel: asyncio.Event | None = None) -> dict:
        check_cancel(cancel)
        job = await self.voicetube("create", {"text": text, "voice": voice, "speed": speed, "language": language})
        jid = job["jobId"]
        timeout = float(self.repo.settings().get("tts_timeout") or 900)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            check_cancel(cancel)
            state = await self.voicetube("job", {"id": jid})
            status = str(state.get("status") or "").upper()
            if status == "SUCCEEDED":
                break
            if status in {"FAILED", "ERROR", "CANCELLED", "CANCELED"}:
                raise AppError("Tạo giọng thất bại: " + str(state.get("error") or state.get("message") or status), "tts_failed", 502)
            try:
                await asyncio.wait_for(cancel.wait(), 2) if cancel is not None else await asyncio.sleep(2)
            except TimeoutError:
                pass
        else:
            raise AppError("VoiceTube chưa hoàn tất trong thời gian chờ; jobId=" + jid, "tts_timeout", 504)
        base = self._base("voicetube_url", "https://www.voicetube.net")
        key = self._key("voicetube_key")
        value = unwrap(await self.request("GET", base + f"/api/tts/jobs/{jid}/download?format=json", headers={"Authorization": "Bearer " + key}))
        url = value.get("url") or value.get("downloadUrl") or value.get("download_url") or state.get("audioUrl")
        require(url, "VoiceTube chưa cấp link tải", "tts_download_unavailable", 502)
        raw = await self.download(str(url), cancel=cancel)
        extension = audio_extension(raw)
        output = Path(output).resolve().with_suffix(extension)
        output.parent.mkdir(parents=True, exist_ok=True)
        from .media import MediaService
        target = MediaService._reserve(output)
        staging = target.with_name("." + target.name + ".part")
        try:
            with staging.open("xb") as f:
                f.write(raw)
            probe = await MediaService(self.paths).probe(staging)
            require(probe["audio"] and not probe["video"] and probe["duration"] > 0, "VoiceTube trả file âm thanh không hoàn chỉnh", "invalid_audio", 502)
            check_cancel(cancel)
            staging.replace(target)
        except BaseException:
            staging.unlink(missing_ok=True)
            target.unlink(missing_ok=True)
            raise
        return {"path": str(target), "url": file_url(target), "name": target.name, "size": len(raw), "duration": probe["duration"], "job": state}

    async def shopee(self, action: str, payload: dict) -> dict:
        if "app_id" in payload or "secret" in payload:
            changes = {name: str(payload[key]).strip() for name, key in [("shopee_app_id", "app_id"), ("shopee_secret", "secret")] if key in payload}
            self.repo.set_settings(changes)
        settings = self.repo.settings()
        app_id = str(settings.get("shopee_app_id") or "").strip()
        secret = str(settings.get("shopee_secret") or "").strip()
        require(app_id and secret, "Chưa nhập App ID và Secret Shopee Affiliate", "credential_required", 409)
        if action == "status":
            return {"has_key": True, "app_id": app_id, "has_secret": True}
        require(action in {"product", "offer", "call"}, "Thao tác Shopee không hợp lệ")
        query = payload.get("query")
        if not query:
            link = str(payload.get("url") or payload.get("link") or "")
            match = re.search(r"(?:product/|i\.)(\d+)[/.](\d+)", link)
            shop_id = str(payload.get("shop_id") or (match.group(1) if match else ""))
            item_id = str(payload.get("item_id") or (match.group(2) if match else ""))
            require(shop_id.isdigit() and item_id.isdigit(), "Cần link sản phẩm đầy đủ hoặc shop_id/item_id; short link cần mở trước")
            query = "{ productOfferV2(shopId:" + shop_id + ",itemId:" + item_id + ",limit:1,page:1) { nodes { productName productLink imageUrl priceMin priceMax priceDiscountRate shopName shopId itemId offerLink commissionRate ratingStar sales } } }"
        body = json.dumps({"query": query}, ensure_ascii=False, separators=(",", ":"))
        ts = str(int(time.time()))
        signature = hashlib.sha256((app_id + ts + body + secret).encode()).hexdigest()
        headers = {"Authorization": f"SHA256 Credential={app_id}, Timestamp={ts}, Signature={signature}", "Content-Type": "application/json"}
        url = self._base("shopee_api_url", "https://open-api.affiliate.shopee.vn/graphql")
        result = await self.request("POST", url, headers=headers, payload=body.encode(), json_body=False)
        require(not result.get("errors"), "Shopee: " + str(result.get("errors")), "upstream_api_error", 502)
        if action == "call":
            return result
        nodes = result.get("data", {}).get("productOfferV2", {}).get("nodes", [])
        require(bool(nodes), "Không có offer Affiliate cho sản phẩm này; dùng nhập sản phẩm thủ công", "offer_missing", 404)
        p = nodes[0]
        return {"product": {"source": "shopee_aff", "title": p.get("productName", ""), "url": p.get("productLink", ""),
                            "shop_id": p.get("shopId"), "item_id": p.get("itemId"), "gallery": [p["imageUrl"]] if p.get("imageUrl") else [],
                            "price_min": p.get("priceMin"), "price_max": p.get("priceMax"), "discount": p.get("priceDiscountRate"),
                            "shop_name": p.get("shopName"), "offer_link": p.get("offerLink"), "rating": p.get("ratingStar"),
                            "sold": p.get("sales"), "fetched_at": time.time()}, "raw": p}

    async def _openai_compat(self, *, label: str, key_name: str, url_name: str, default_url: str,
                             model_name: str, default_model: str, action: str, payload: dict) -> dict:
        if "key" in payload:
            self.repo.set_settings({key_name: str(payload["key"]).strip()})
        key = self._key(key_name, payload)
        base = self._base(url_name, default_url)
        headers = {"Authorization": "Bearer " + key}
        if action in {"status", "check", "test"}:
            value = await self.request("GET", base + "/models", headers=headers)
            rows = value.get("data", []) if isinstance(value, dict) else []
            return {"has_key": True, "masked": key[:4] + "…" + key[-4:], "available": True,
                    "models_count": len(rows) if isinstance(rows, list) else 0,
                    "text": f"Kết nối {label} thành công"}
        require(action in {"chat", "ask"}, f"Thao tác {label} không hợp lệ")
        messages = payload.get("messages") or [{"role": "user", "content": str(payload.get("text") or "")}]
        require(isinstance(messages, list) and bool(messages), "Thiếu messages")
        if payload.get("refs"):
            messages = _attach_openai_vision(messages, payload.get("refs"))
        body = {"model": str(payload.get("model") or self.repo.settings().get(model_name) or default_model),
                "messages": messages, "stream": False, "max_tokens": int(payload.get("max_tokens") or 8192)}
        if payload.get("json_mode"):
            body["response_format"] = {"type": "json_object"}
        value = await self.request("POST", base + "/chat/completions", headers=headers, payload=body)
        try:
            choice = value["choices"][0]
            content = choice["message"]["content"]
            require(isinstance(content, str) and bool(content.strip()), f"{label} trả nội dung rỗng", "upstream_empty", 502)
        except (KeyError, IndexError, TypeError) as exc:
            raise AppError(f"{label} trả cấu trúc không hợp lệ", "upstream_invalid_response", 502) from exc
        return {"content": content, "usage": value.get("usage", {}), "finish_reason": choice.get("finish_reason")}

    async def chatgpt_api(self, action: str, payload: dict) -> dict:
        return await self._openai_compat(label="ChatGPT API", key_name="chatgpt_api_key", url_name="chatgpt_api_url",
                                         default_url="https://api.openai.com/v1", model_name="chatgpt_api_model",
                                         default_model="gpt-4.1-mini", action=action, payload=payload)

    async def grok(self, action: str, payload: dict) -> dict:
        return await self._openai_compat(label="Grok API", key_name="grok_api_key", url_name="grok_api_url",
                                         default_url="https://api.x.ai/v1", model_name="grok_api_model",
                                         default_model="grok-3-mini", action=action, payload=payload)

    async def claude_api(self, action: str, payload: dict) -> dict:
        if "key" in payload:
            self.repo.set_settings({"claude_api_key": str(payload["key"]).strip()})
        key = self._key("claude_api_key", payload)
        base = self._base("claude_api_url", "https://api.anthropic.com")
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        if action in {"status", "check", "test"}:
            value = await self.request("GET", base + "/v1/models", headers=headers)
            rows = value.get("data", []) if isinstance(value, dict) else []
            return {"has_key": True, "masked": key[:4] + "…" + key[-4:], "available": True,
                    "models_count": len(rows) if isinstance(rows, list) else 0,
                    "text": "Kết nối Claude API thành công"}
        require(action in {"chat", "ask"}, "Thao tác Claude API không hợp lệ")
        messages = payload.get("messages") or [{"role": "user", "content": str(payload.get("text") or "")}]
        require(isinstance(messages, list) and bool(messages), "Thiếu messages")
        system_parts = [str(m.get("content") or "") for m in messages if m.get("role") == "system"]
        user_msgs: list[dict[str, Any]] = [
            {"role": m.get("role", "user"), "content": str(m.get("content") or "")}
            for m in messages if m.get("role") != "system"
        ]
        if payload.get("refs") and user_msgs:
            vision_parts = _prepare_vision_refs(payload.get("refs"), allow_video=False)
            if vision_parts:
                target_idx = next((i for i in range(len(user_msgs) - 1, -1, -1) if user_msgs[i].get("role") == "user"), len(user_msgs) - 1)
                text_val = str(user_msgs[target_idx].get("content") or "")
                user_msgs[target_idx]["content"] = [
                    *[{"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}} for mime, b64 in vision_parts],
                    {"type": "text", "text": text_val},
                ]
        body = {"model": str(payload.get("model") or self.repo.settings().get("claude_api_model") or "claude-sonnet-4-5"),
                "max_tokens": int(payload.get("max_tokens") or 8192), "messages": user_msgs}
        if system_parts:
            body["system"] = "\n".join(system_parts)
        value = await self.request("POST", base + "/v1/messages", headers=headers, payload=body)
        try:
            blocks = value.get("content") or []
            content = "".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")
            require(bool(content.strip()), "Claude API trả nội dung rỗng", "upstream_empty", 502)
        except (KeyError, IndexError, TypeError) as exc:
            raise AppError("Claude API trả cấu trúc không hợp lệ", "upstream_invalid_response", 502) from exc
        return {"content": content, "usage": value.get("usage", {}), "finish_reason": value.get("stop_reason")}

    async def google_ai_studio(self, action: str, payload: dict) -> dict:
        if "key" in payload:
            self.repo.set_settings({"google_ai_key": str(payload["key"]).strip()})
        key = self._key("google_ai_key", payload)
        base = self._base("google_ai_url", "https://generativelanguage.googleapis.com/v1beta")
        headers = {"x-goog-api-key": key}
        if action in {"status", "check", "test"}:
            value = await self.request("GET", base + "/models", headers=headers)
            rows = value.get("models", []) if isinstance(value, dict) else []
            return {"has_key": True, "masked": key[:4] + "…" + key[-4:], "available": True,
                    "models_count": len(rows) if isinstance(rows, list) else 0,
                    "text": "Kết nối Google AI Studio thành công"}
        require(action in {"chat", "ask"}, "Thao tác Google AI Studio không hợp lệ")
        messages = payload.get("messages") or [{"role": "user", "content": str(payload.get("text") or "")}]
        require(isinstance(messages, list) and bool(messages), "Thiếu messages")
        model = str(payload.get("model") or self.repo.settings().get("google_ai_model") or "gemini-2.5-flash")
        contents: list[dict[str, Any]] = [
            {"role": "model" if m.get("role") == "assistant" else "user",
             "parts": [{"text": str(m.get("content") or "")}]}
            for m in messages
        ]
        if payload.get("refs") and contents:
            vision_parts = _prepare_vision_refs(payload.get("refs"), allow_video=True, max_total_bytes=16 * 1024 * 1024)
            if vision_parts:
                target_idx = next((i for i in range(len(contents) - 1, -1, -1) if contents[i].get("role") == "user"), len(contents) - 1)
                contents[target_idx]["parts"].extend(
                    {"inline_data": {"mime_type": mime, "data": b64}} for mime, b64 in vision_parts
                )
        body: dict[str, Any] = {"contents": contents, "generationConfig": {"maxOutputTokens": int(payload.get("max_tokens") or 8192)}}
        if payload.get("json_mode"):
            body["generationConfig"]["responseMimeType"] = "application/json"
        value = await self.request("POST", f"{base}/models/{model}:generateContent", headers=headers, payload=body)
        try:
            parts = value["candidates"][0]["content"]["parts"]
            content = "".join(str(p.get("text") or "") for p in parts if isinstance(p, dict))
            require(bool(content.strip()), "Google AI Studio trả nội dung rỗng", "upstream_empty", 502)
        except (KeyError, IndexError, TypeError) as exc:
            raise AppError("Google AI Studio trả cấu trúc không hợp lệ", "upstream_invalid_response", 502) from exc
        return {"content": content, "usage": value.get("usageMetadata", {})}

    async def openai_compat(self, action: str, payload: dict) -> dict:
        label = str(payload.get("name") or "AI Plugin")
        key = str(payload.get("key") or "").strip()
        require(bool(key), f"Chưa nhập API key cho {label}", "credential_required", 409)
        base = str(payload.get("url") or "").strip().rstrip("/")
        require(bool(base), f"Thiếu API Base URL cho {label}")
        headers = {"Authorization": "Bearer " + key}
        if action in {"status", "check", "test"}:
            value = await self.request("GET", base + "/models", headers=headers)
            rows = value.get("data", []) if isinstance(value, dict) else []
            return {"has_key": True, "masked": key[:4] + "…" + key[-4:], "available": True,
                    "models_count": len(rows) if isinstance(rows, list) else 0,
                    "text": f"Kết nối {label} thành công"}
        require(action in {"chat", "ask"}, f"Thao tác {label} không hợp lệ")
        messages = payload.get("messages") or [{"role": "user", "content": str(payload.get("text") or "")}]
        require(isinstance(messages, list) and bool(messages), "Thiếu messages")
        if payload.get("refs"):
            messages = _attach_openai_vision(messages, payload.get("refs"))
        model = str(payload.get("model") or payload.get("default_model") or "").strip()
        require(bool(model), f"Thiếu tên mô hình cho {label}")
        body = {"model": model, "messages": messages, "stream": False, "max_tokens": int(payload.get("max_tokens") or 8192)}
        if payload.get("json_mode"):
            body["response_format"] = {"type": "json_object"}
        value = await self.request("POST", base + "/chat/completions", headers=headers, payload=body)
        try:
            choice = value["choices"][0]
            content = choice["message"]["content"]
            require(isinstance(content, str) and bool(content.strip()), f"{label} trả nội dung rỗng", "upstream_empty", 502)
        except (KeyError, IndexError, TypeError) as exc:
            raise AppError(f"{label} trả cấu trúc không hợp lệ", "upstream_invalid_response", 502) from exc
        return {"content": content, "usage": value.get("usage", {}), "finish_reason": choice.get("finish_reason")}

    async def call(self, service: str, action: str, payload: dict) -> dict:
        clients = {"deepseek": self.deepseek, "deepseek_api": self.deepseek, "claude_api": self.claude_api,
                   "chatgpt_api": self.chatgpt_api, "google_ai_studio": self.google_ai_studio, "grok": self.grok,
                   "openai_compat": self.openai_compat, "voicetube": self.voicetube, "shopee": self.shopee, "shopee_aff": self.shopee}
        require(service in clients, "Dịch vụ không hợp lệ")
        return await clients[service](action, payload)
