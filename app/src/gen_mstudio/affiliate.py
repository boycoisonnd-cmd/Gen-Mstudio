"""Interpret Shopee product links independently from paid product lookup."""
import re
from urllib.parse import parse_qs, urljoin, urlsplit

import httpx

from .errors import AppError, require


def allowed_link(value):
    require(isinstance(value, str) and len(value) <= 8192, "Link sản phẩm không hợp lệ")
    try:
        parsed = urlsplit(value.strip())
        require(parsed.scheme in {"http", "https"} and not parsed.username and not parsed.password,
                "Dán link http/https Shopee hợp lệ")
        host = (parsed.hostname or "").lower()
        require(host in {"shopee.vn", "www.shopee.vn", "vn.shp.ee", "shope.ee", "s.shopee.vn"}, "Chỉ hỗ trợ link sản phẩm Shopee Việt Nam")
        require(parsed.port in {None, 80, 443}, "Link Shopee có port không hợp lệ")
        return value.strip()
    except ValueError as exc:
        raise AppError("Link sản phẩm không hợp lệ") from exc


def product_ids(value):
    parsed = urlsplit(value)
    match = re.search(r"(?:-i\.|/product/)(\d+)[/.](\d+)(?:/|$)", parsed.path)
    if match:
        return match.group(1), match.group(2)
    query = parse_qs(parsed.query)
    shop, item = (query.get("shopid") or [""])[0], (query.get("itemid") or [""])[0]
    return (shop, item) if shop.isdigit() and item.isdigit() else None


async def check_link(value, settings, *, client=None):
    link = allowed_link(value)
    ids = product_ids(link)
    if ids is None:
        own = client is None
        client = client or httpx.AsyncClient(timeout=15, follow_redirects=False)
        try:
            for _ in range(8):
                # Stream headers only. A product page can be large or blocked.
                async with client.stream("GET", link, follow_redirects=False, headers={"User-Agent": "Mozilla/5.0"}) as response:
                    location = response.headers.get("location")
                    if response.status_code in {301, 302, 303, 307, 308} and location:
                        link = allowed_link(urljoin(link, location))
                    else:
                        break
                ids = product_ids(link)
                if ids:
                    break
        except httpx.HTTPError as exc:
            raise AppError("Không mở rộng được link rút gọn. Mở link trong Chrome rồi chép URL sản phẩm đầy đủ.", "link_resolution_failed", 502) from exc
        finally:
            if own:
                await client.aclose()
    require(ids, "Chưa đọc được ID sản phẩm. Chép URL đầy đủ có -i.shop.item hoặc /product/shop/item.")
    return {"link": link, "url": link, "shop_id": ids[0], "item_id": ids[1],
            "api": bool(settings.get("shopee_app_id") and settings.get("shopee_secret"))}
