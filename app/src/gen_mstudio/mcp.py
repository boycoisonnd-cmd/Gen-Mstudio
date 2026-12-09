"""Stateless local JSON-RPC adapter bound to named use cases and exact schemas."""
import json
from urllib.parse import parse_qs, unquote, urlsplit

from jsonschema import Draft202012Validator

from .config import VERSION, load_resource
from .errors import AppError, require


class MCP:
    def __init__(self, c):
        self.c = c
        self.tools = {t["name"]: t for t in load_resource("mcp-tools.json")["tools"]}
        self._validators = {}
        for name, tool in self.tools.items():
            Draft202012Validator.check_schema(tool["inputSchema"])
            self._validators[name] = Draft202012Validator(tool["inputSchema"])

    async def handle(self, message):
        if isinstance(message, list):
            if not message or len(message) > 50:
                return self.error(None, -32600, "Batch cần từ 1 đến 50 yêu cầu")
            values = [await self.handle(m) for m in message]
            values = [x for x in values if x is not None]
            return values or None
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0" or not isinstance(message.get("method"), str):
            return self.error(message.get("id") if isinstance(message, dict) else None, -32600, "JSON-RPC request không hợp lệ")
        mid = message.get("id")
        method = message["method"]
        if method.startswith("notifications/"):
            return None
        try:
            if method == "initialize":
                wanted = (message.get("params") or {}).get("protocolVersion")
                supported = ["2025-06-18", "2025-03-26", "2024-11-05"]
                result = {"protocolVersion": wanted if wanted in supported else supported[0],
                          "capabilities": {"tools": {"listChanged": False}},
                          "serverInfo": {"name": "gen-mstudio", "version": VERSION, "title": "Gen-Mstudio"}}
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": [{k: t[k] for k in ["name", "title", "description", "inputSchema", "annotations"] if k in t} for t in self.tools.values()]}
            elif method in {"resources/list", "prompts/list"}:
                result = {"resources" if method == "resources/list" else "prompts": []}
            elif method == "tools/call":
                params = message.get("params") or {}
                name, arguments = params.get("name"), params.get("arguments", {})
                if name not in self.tools:
                    return self.error(mid, -32602, "Tool không tồn tại")
                errors = list(self._validators[name].iter_errors(arguments))
                if errors:
                    return self.error(mid, -32602, errors[0].message)
                self.c.mcp_calls += 1
                self.c.mcp_last_tool = name
                try:
                    value = await self.call(name, arguments)
                    text = json.dumps(value, ensure_ascii=False, default=str)
                    result = {"content": [{"type": "text", "text": text}], "isError": False}
                    if isinstance(value, dict):
                        result["structuredContent"] = value
                except AppError as exc:
                    result = {"content": [{"type": "text", "text": str(exc)}], "isError": True,
                              "structuredContent": {"error": str(exc), "code": exc.code}}
            else:
                return self.error(mid, -32601, "Method không tồn tại")
            return {"jsonrpc": "2.0", "id": mid, "result": result} if "id" in message else None
        except (ValueError, TypeError, KeyError) as exc:
            return self.error(mid, -32602, "Params không hợp lệ: " + str(exc))

    @staticmethod
    def error(mid, code, message):
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": code, "message": message}}

    def _voice_display_name(self, voice_id: str, explicit_name: str = "") -> str:
        name = str(explicit_name or "").strip()
        if name or not voice_id:
            return name
        voice_svc = getattr(self.c.providers, "muse_voices", None)
        meta = voice_svc.get_voice(voice_id) if voice_svc else None
        return str(meta.get("name") or "") if isinstance(meta, dict) else ""

    async def call(self, name, args):
        c = self.c
        if name == "muse_status":
            s = c.ops.state()
            out = {k: s[k] for k in ["app", "license", "accounts", "engine", "logs"]}
            out["studio_jobs"] = [{"kind": kind, "id": sid} for kind, sid in sorted(c.studios.jobs.keys())]
            try:
                out["voices"] = await c.providers.integration("muse_voices", "status", {})
            except AppError:
                out["voices"] = {"ready": False, "count": 0}
            return out
        if name == "muse_logs":
            return {"logs": list(c.bus.logs)[-args.get("limit", 50):]}
        if name == "accounts_action":
            action = args["action"]
            if action == "stop_all":
                await c.engine.stop_tasks(list(c.engine.jobs))
                return {"stopped": True}
            accounts = c.repo.accounts()
            target_id = args.get("account_id")
            if target_id is not None:
                accounts = [a for a in accounts if a["id"] == target_id]
                require(bool(accounts), "Không tìm thấy tài khoản", "not_found", 404)
            results = []
            for account in accounts:
                results.append(await c.providers.account_action(account["id"], action))
            return {"results": results}
        if name == "voice_list":
            return await c.accounts.query_voices({**args, "limit": args.get("limit", 50)})
        if name == "voice_sample":
            result = await c.accounts.vt_sample(None, args)
            out = dict(result) if isinstance(result, dict) else {"result": result}
            url = str(out.get("url") or "")
            if url and not out.get("path"):
                qs = parse_qs(urlsplit(url).query)
                if qs.get("p"):
                    out["path"] = unquote(qs["p"][0])
            return out
        if name == "voice_create":
            pid = args.get("project_id")
            if pid is None:
                projects = c.repo.projects()
                pid = projects[0]["id"] if projects else c.ops.create_project("Mặc định")["id"]
            voice_id = str(args["voice"]).strip()
            voice2_id = str(args.get("voice2") or "").strip()
            voice_name = self._voice_display_name(voice_id, args.get("voice_name") or "")
            voice2_name = self._voice_display_name(voice2_id, args.get("voice2_name") or "")
            item = {"prompt": args["text"]}
            if args.get("name"):
                item["name"] = args["name"]
            payload = {
                "project_id": pid,
                "type": "audio",
                "ratio": "16:9",
                "count": 1,
                "run": args.get("run", True),
                "voice": voice_id,
                "voice_name": voice_name,
                "audio_mode": args.get("audio_mode") or "single",
                "voice2": voice2_id,
                "voice2_name": voice2_name,
                "items": [item],
            }
            if args.get("pause_ms") is not None:
                payload["pause_ms"] = args["pause_ms"]
            tasks = c.ops.create_tasks(payload)
            return {"task": tasks[0], "project_id": pid}
        if name == "projects_list":
            return {"projects": c.repo.projects()}
        if name == "project_create":
            return c.ops.create_project(args.get("name"))
        if name == "tasks_list":
            tasks = c.repo.tasks(args.get("project_id"))
            if args.get("status"):
                tasks = [t for t in tasks if t["status"] == args["status"]]
            if args.get("type"):
                tasks = [t for t in tasks if t["type"] == args["type"]]
            return {"tasks": tasks[:args.get("limit", 100)], "total": len(tasks)}
        if name == "tasks_add":
            payload = dict(args)
            if payload.get("voice") and not payload.get("voice_name"):
                payload["voice_name"] = self._voice_display_name(payload["voice"])
            if payload.get("voice2") and not payload.get("voice2_name"):
                payload["voice2_name"] = self._voice_display_name(payload["voice2"])
            return {"tasks": c.ops.create_tasks(payload)}
        if name == "tasks_action":
            action = args["action"]
            ids = args.get("ids")
            pid = args.get("project_id")
            if not ids:
                if action == "retry_errors":
                    ids = [t["id"] for t in c.repo.tasks(pid) if t.get("status") == "error"]
                else:
                    ids = [t["id"] for t in c.repo.tasks(pid)]
            return await c.engine.action(action, ids)
        if name == "library_list":
            items = c.ops.library(args.get("project_id"), args.get("type"))
            limit = args.get("limit", 100)
            return {"items": items[:limit], "total": len(items)}
        if name == "merge_start":
            return await c.ops.start_merge(args)
        if name == "merge_status":
            return {"job": c.ops.merge_job}
        if name == "style_list":
            return c.studios.list("styles")
        if name == "style_get":
            return c.studios.detail("styles", args["id"])
        if name == "style_learn":
            return await c.studios.create("styles", args)
        if name == "style_stop":
            return await c.studios.stop("styles", args["id"])
        parts = name.split("_", 1)
        require(len(parts) == 2 and parts[0] in {"film", "series", "srt", "aff", "story", "dub"}, "Tool chưa được bind", "tool_unbound", 500)
        kind, action = parts
        if kind == "story":
            return await c.studios.create("srt", {**args, "source_kind": "story"})
        if action == "list":
            return c.studios.list(kind)
        if action == "create":
            payload = dict(args)
            if kind == "dub":
                approved = c.ops.approve_file(payload["path"])
                payload["path"] = str(approved)
            return await c.studios.create(kind, payload)
        if action == "get":
            value = c.studios.detail(kind, args["id"])
            if args.get("shots") is False:
                value = {k: v for k, v in value.items() if k not in {"shots", "shot_list"}}
            if kind == "dub" and args.get("lines") is False:
                value = {k: v for k, v in value.items() if k != "lines"}
            return value
        if action == "run":
            return await c.studios.run(kind, args["id"], args.get("action", "all"), args.get("only"))
        if action == "stop":
            return await c.studios.stop(kind, args["id"])
        if action == "update_settings":
            return await c.studios.update(kind, args["id"], "settings", args.get("settings", {}))
        if action == "update_shot":
            return await c.studios.update(kind, args["id"], "shot", {**args.get("patch", {}), "id": args["shot_id"]})
        if action == "update_cast" and kind == "dub":
            patch = {k: args[k] for k in ("lang", "speaker", "voice", "name") if k in args}
            return await c.studios.update("dub", args["id"], "cast", patch)
        if action == "update_line" and kind == "dub":
            return await c.studios.update("dub", args["id"], "line", {**args.get("patch", {}), "id": args["line_id"]})
        raise AppError("Tool chưa được bind", "tool_unbound", 500)
