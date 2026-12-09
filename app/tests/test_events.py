import pytest

from gen_mstudio.events import EventBus


async def test_slow_subscriber_reconnects_instead_of_silently_losing_facts():
    bus = EventBus()
    stream = bus.stream()
    assert (await anext(stream)).startswith(": connected")
    assert len(bus.subscribers) == 1
    for n in range(129):
        bus._publish({"type": "task", "task": {"id": n, "status": "done"}})
    with pytest.raises(StopAsyncIteration):
        await anext(stream)
    assert not bus.subscribers
    assert bus.last_client is not None
    reconnect = bus.stream()
    await anext(reconnect)
    bus._publish({"type": "engine", "engine": {"running": 0}})
    assert '"running": 0' in await anext(reconnect)
    await reconnect.aclose()
    assert not bus.subscribers


def test_all_log_producers_share_one_retained_entry_shape():
    bus = EventBus()
    bus.log("Engine entry")
    bus.emit("log", {"entry": {"ts": 1, "level": "error", "msg": "Studio entry"}})
    assert [entry["msg"] for entry in bus.logs] == ["Engine entry", "Studio entry"]
    first, second = bus.logs
    assert isinstance(first.get("t"), (int, float)) and isinstance(first.get("ts"), (int, float))
    assert first["t"] == first["ts"]
    assert second["t"] == 1 and second["ts"] == 1
