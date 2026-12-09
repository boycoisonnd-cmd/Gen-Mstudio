import httpx
import pytest

from gen_mstudio.affiliate import check_link
from gen_mstudio.errors import AppError


async def test_full_link_check_does_not_call_product_api():
    result = await check_link("https://shopee.vn/Binh-nuoc-i.123.456?x=1", {})
    assert (result["shop_id"], result["item_id"], result["api"]) == ("123", "456", False)
    result = await check_link("https://shopee.vn/product/123/456", {"shopee_app_id": "test", "shopee_secret": "test"})
    assert result["api"] is True


async def test_short_link_resolves_only_headers_and_rejects_foreign_redirect():
    seen = []
    def transport(request):
        seen.append(str(request.url))
        return httpx.Response(302, headers={"location": "https://shopee.vn/product/123/456"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as client:
        result = await check_link("https://vn.shp.ee/test", {}, client=client)
    assert result["item_id"] == "456" and len(seen) == 1
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(302, headers={"location": "http://localhost/private"}))) as client:
        with pytest.raises(AppError, match="Shopee"):
            await check_link("https://vn.shp.ee/test", {}, client=client)


async def test_invalid_link_never_opens_a_browser_or_network():
    for value in ["file:///tmp/example", "https://shopee.vn.evil.example/product/1/2", "https://u:p@shopee.vn/product/1/2"]:
        with pytest.raises(AppError):
            await check_link(value, {})
