"""Bounded event subscriptions and a retained application log."""
import asyncio
from collections import deque
import json
import time


class EventBus:
    def __init__(self):
        self.subscribers: set[asyncio.Queue] = set()
        self.logs = deque(maxlen=1000)
        self.loop = None
        self.last_client = None

    def start(self):
        self.loop = asyncio.get_running_loop()

    def emit(self, kind: str, data=None):
        data = {} if data is None else data
        if kind == "log":
            entry = data.get("entry")
            if isinstance(entry, dict):
                now = entry.get("t") if entry.get("t") is not None else entry.get("ts")
                if now is None:
                    now = time.time()
                entry.setdefault("t", now)
                entry.setdefault("ts", now)
            self.logs.append(data["entry"])
        wrappers = {"task": "task", "account": "account", "proxy": "proxy", "engine": "engine",
                    "projects": "projects", "accounts": "accounts", "proxies": "proxies", "settings": "settings",
                    "srt_project": "project", "film_project": "project", "aff_project": "project",
                    "dub_project": "project", "film_series": "project", "style": "style",
                    "merge_job": "job", "auto_run": "run", "codex_job": "job", "license": "license"}
        field = wrappers.get(kind)
        if field and (not isinstance(data, dict) or field not in data):
            event = {"type": kind, field: data}
        else:
            event = {"type": kind, **(data if isinstance(data, dict) else {"data": data})}
        if self.loop and self.loop.is_running():
            self.loop.call_soon_threadsafe(self._publish, event)

    def _publish(self, event):
        for q in tuple(self.subscribers):
            if q.full():
                # Close a stalled stream so EventSource reconnects and refreshAll
                # restores facts. Silently dropping updates would leave stale UI.
                while not q.empty():
                    q.get_nowait()
                q.put_nowait(None)
                self.subscribers.discard(q)
                continue
            q.put_nowait(event)

    def log(self, msg: str, level: str = "info", account_id=None):
        now = time.time()
        row = {"t": now, "ts": now, "level": level, "msg": str(msg), "account_id": account_id}
        self.emit("log", {"entry": row})

    async def stream(self):
        q = asyncio.Queue(maxsize=128)
        self.subscribers.add(q)
        self.last_client = time.monotonic()
        try:
            yield ": connected\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), timeout=15)
                    if event is None:
                        return
                    yield "data: " + json.dumps(event, ensure_ascii=False, default=str) + "\n\n"
                except TimeoutError:
                    yield ": heartbeat\n\n"
        finally:
            self.subscribers.discard(q)
            self.last_client = time.monotonic()
