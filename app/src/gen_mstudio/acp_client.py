"""Agent Client Protocol (ACP) stdio JSON-RPC 2.0 client (modeled after OpenMausBot).

Supports any ACP-compliant CLI over stdio NDJSON:
- Antigravity ACP: ``agy acp``
- Grok ACP: ``grok --permission-mode plan agent stdio``
- Custom ACP commands
"""
from __future__ import annotations

import asyncio
from collections import deque
import json
import os
from pathlib import Path
import subprocess
import sys
from typing import Any, Callable

from .config import VERSION
from .errors import AppError

_STRIP_ENV_KEYS = ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT")
_AUTH_ERROR_HINTS = (
    "auth",
    "login",
    "log in",
    "sign in",
    "signin",
    "unauthenticated",
    "unauthorized",
    "credential",
    "oauth",
    "401",
)


def clean_cli_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Return a clean subprocess env (strips nested Claude/IDE vars like OpenMausBot)."""
    env = dict(os.environ)
    for key in _STRIP_ENV_KEYS:
        env.pop(key, None)
    if extra:
        env.update(extra)
    return env


def _creationflags() -> int:
    if sys.platform == "win32":
        return int(getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return 0


def extract_acp_models(session_payload: dict[str, Any] | None) -> dict[str, Any]:
    """Extract available models and active model from ACP session/new response."""
    if not isinstance(session_payload, dict):
        return {"models": [], "current_model": "", "model_config_id": ""}

    # Format 1: configOptions with id/category == "model"
    config_opts = session_payload.get("configOptions")
    if isinstance(config_opts, list):
        for opt in config_opts:
            if not isinstance(opt, dict):
                continue
            oid = str(opt.get("id") or "")
            cat = str(opt.get("category") or "")
            if oid == "model" or cat == "model":
                current = str(opt.get("currentValue") or "")
                raw_options = opt.get("options") if isinstance(opt.get("options"), list) else []
                models: list[dict[str, str]] = []
                for entry in raw_options:
                    if not isinstance(entry, dict):
                        continue
                    mid = str(entry.get("value") or entry.get("id") or "").strip()
                    if not mid:
                        continue
                    label = str(entry.get("name") or entry.get("label") or mid).strip()
                    models.append({"id": mid, "label": label})
                return {"models": models, "current_model": current, "model_config_id": oid or "model"}

    # Format 2: models: {currentModelId, availableModels: [{modelId, name}]}
    models_obj = session_payload.get("models")
    if isinstance(models_obj, dict):
        current = str(models_obj.get("currentModelId") or "")
        raw_avail = models_obj.get("availableModels") if isinstance(models_obj.get("availableModels"), list) else []
        models = []
        for entry in raw_avail:
            if not isinstance(entry, dict):
                continue
            mid = str(entry.get("modelId") or entry.get("id") or "").strip()
            if not mid:
                continue
            label = str(entry.get("name") or entry.get("label") or mid).strip()
            models.append({"id": mid, "label": label})
        return {"models": models, "current_model": current, "model_config_id": ""}

    return {"models": [], "current_model": "", "model_config_id": ""}


def _extract_text_from_content(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, dict):
        if content.get("type") == "text" and isinstance(content.get("text"), str):
            return content["text"]
        if isinstance(content.get("text"), str):
            return content["text"]
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            chunk = _extract_text_from_content(item)
            if chunk:
                parts.append(chunk)
        return "".join(parts)
    return ""


def _pick_reject_option_id(params: dict[str, Any]) -> str | None:
    options = params.get("options")
    if not isinstance(options, list):
        return None
    for opt in options:
        if not isinstance(opt, dict):
            continue
        kind = str(opt.get("kind") or "").lower()
        oid = str(opt.get("optionId") or opt.get("id") or "")
        if oid and ("reject" in kind or "deny" in kind):
            return oid
    return None


def _is_auth_error(message: str, code: int | None = None) -> bool:
    low = str(message or "").lower()
    if code in {-32000, -32001, 401} and any(h in low for h in _AUTH_ERROR_HINTS):
        return True
    return any(h in low for h in _AUTH_ERROR_HINTS)


class AcpRpcError(AppError):
    def __init__(self, rpc_code: int | None, message: str):
        self.rpc_code = rpc_code
        super().__init__(message, "acp_rpc_error", 502)


class AcpStdioSession:
    """Async context manager for a single ACP stdio subprocess."""

    def __init__(
        self,
        command: list[str],
        *,
        cwd: str | Path | None = None,
        env: dict[str, str] | None = None,
        on_update: Callable[[dict[str, Any]], None] | None = None,
    ):
        self.command = list(command)
        self.cwd = str(cwd) if cwd else None
        self.env = clean_cli_env(env)
        self.on_update = on_update
        self.proc: asyncio.subprocess.Process | None = None
        self._next_id = 0
        self._pending: dict[int, asyncio.Future[Any]] = {}
        self._stdout_task: asyncio.Task[None] | None = None
        self._stderr_task: asyncio.Task[None] | None = None
        self._stderr_lines: deque[str] = deque(maxlen=80)
        self.collected_chunks: list[str] = []

    async def __aenter__(self) -> AcpStdioSession:
        try:
            self.proc = await asyncio.create_subprocess_exec(
                *self.command,
                cwd=self.cwd,
                env=self.env,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                limit=8 * 1024 * 1024,
                creationflags=_creationflags(),
                start_new_session=os.name == "posix",
            )
        except OSError as exc:
            raise AppError(f"Không khởi chạy được ACP CLI ({self.command[0]}): {exc}", "acp_spawn_failed", 502) from exc
        self._stdout_task = asyncio.create_task(self._read_stdout())
        self._stderr_task = asyncio.create_task(self._read_stderr())
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        await self.close()

    @property
    def stderr_tail(self) -> str:
        return "\n".join(self._stderr_lines).strip()

    async def close(self) -> None:
        proc = self.proc
        self.proc = None
        if proc is not None:
            try:
                if proc.stdin and not proc.stdin.is_closing():
                    proc.stdin.close()
            except OSError:
                pass
            if proc.returncode is None:
                try:
                    proc.terminate()
                except OSError:
                    pass
                try:
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except asyncio.TimeoutError:
                    try:
                        proc.kill()
                    except OSError:
                        pass
                    try:
                        await asyncio.wait_for(proc.wait(), timeout=2.0)
                    except asyncio.TimeoutError:
                        pass
        for task in (self._stdout_task, self._stderr_task):
            if task and not task.done():
                task.cancel()
        await asyncio.gather(*(t for t in (self._stdout_task, self._stderr_task) if t), return_exceptions=True)
        for fut in list(self._pending.values()):
            if not fut.done():
                fut.set_exception(AppError("Kết nối ACP đã đóng", "acp_closed", 502))
        self._pending.clear()

    async def _send_raw(self, payload: dict[str, Any]) -> None:
        if self.proc is None or self.proc.stdin is None or self.proc.returncode is not None:
            raise AppError("Tiến trình ACP không còn chạy", "acp_closed", 502)
        data = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        self.proc.stdin.write(data)
        await self.proc.stdin.drain()

    async def request(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        timeout: float = 30.0,
        cancel: asyncio.Event | None = None,
    ) -> Any:
        self._next_id += 1
        rid = self._next_id
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[Any] = loop.create_future()
        self._pending[rid] = fut
        await self._send_raw({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}})

        stopper = asyncio.create_task(cancel.wait()) if cancel is not None else None
        try:
            if stopper is None:
                return await asyncio.wait_for(fut, timeout=timeout)
            done, _ = await asyncio.wait({fut, stopper}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
            if stopper in done:
                raise asyncio.CancelledError()
            if fut not in done:
                raise asyncio.TimeoutError()
            return fut.result()
        except asyncio.TimeoutError as exc:
            self._pending.pop(rid, None)
            tail = self.stderr_tail
            suffix = f" ({tail.splitlines()[-1]})" if tail else ""
            raise AppError(f"ACP quá thời gian chờ ở bước '{method}'{suffix}", "acp_timeout", 504) from exc
        finally:
            if stopper and not stopper.done():
                stopper.cancel()
                await asyncio.gather(stopper, return_exceptions=True)

    async def _read_stderr(self) -> None:
        assert self.proc is not None and self.proc.stderr is not None
        try:
            while True:
                raw = await self.proc.stderr.readline()
                if not raw:
                    break
                text = raw.decode("utf-8", errors="replace").strip()
                if text:
                    self._stderr_lines.append(text[:400])
        except asyncio.CancelledError:
            return

    async def _read_stdout(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        try:
            while True:
                raw = await self.proc.stdout.readline()
                if not raw:
                    break
                line = raw.decode("utf-8", errors="replace").strip()
                if not line or not line.startswith("{"):
                    continue
                try:
                    msg = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(msg, dict):
                    continue
                await self._dispatch(msg)
        except asyncio.CancelledError:
            return
        finally:
            tail = self.stderr_tail
            err_msg = f"Tiến trình ACP đã dừng sớm{': ' + tail.splitlines()[-1] if tail else ''}"
            for fut in list(self._pending.values()):
                if not fut.done():
                    fut.set_exception(AppError(err_msg, "acp_exited", 502))

    async def _dispatch(self, msg: dict[str, Any]) -> None:
        has_id = "id" in msg and msg["id"] is not None
        method = msg.get("method")

        # 1. Response to our request
        if has_id and not isinstance(method, str):
            rid = msg["id"]
            fut = self._pending.pop(rid, None)
            if fut is None or fut.done():
                return
            if "error" in msg and msg["error"] is not None:
                err = msg["error"] if isinstance(msg["error"], dict) else {"message": str(msg["error"])}
                fut.set_exception(AcpRpcError(err.get("code"), str(err.get("message") or "Lỗi ACP RPC")))
            else:
                fut.set_result(msg.get("result"))
            return

        # 2. Server-initiated request (e.g., session/request_permission)
        if has_id and isinstance(method, str):
            mid = msg["id"]
            params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
            if method == "session/request_permission":
                opt_id = _pick_reject_option_id(params)
                outcome = {"outcome": "selected", "optionId": opt_id} if opt_id else {"outcome": "cancelled"}
                await self._send_raw({"jsonrpc": "2.0", "id": mid, "result": {"outcome": outcome}})
            else:
                await self._send_raw({
                    "jsonrpc": "2.0",
                    "id": mid,
                    "error": {"code": -32601, "message": f"Method '{method}' not supported in Gen-Mstudio planner"},
                })
            return

        # 3. Notification (e.g., session/update)
        if isinstance(method, str) and method == "session/update":
            params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
            update = params.get("update") if isinstance(params.get("update"), dict) else params
            kind = str(update.get("sessionUpdate") or update.get("type") or "")
            if kind == "agent_message_chunk":
                text = _extract_text_from_content(update.get("content"))
                if text:
                    self.collected_chunks.append(text)
            if self.on_update:
                try:
                    self.on_update(update)
                except Exception:
                    pass


async def probe_acp(
    command: list[str],
    *,
    cwd: str | Path | None = None,
    timeout: float = 20.0,
) -> dict[str, Any]:
    """Run ACP initialize + session/new to verify real auth status and discover models."""
    work_dir = str(Path(cwd or Path.cwd()).resolve())
    async with AcpStdioSession(command, cwd=work_dir) as session:
        init_res = await session.request(
            "initialize",
            {
                "protocolVersion": 1,
                "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False},
                "clientInfo": {"name": "gen-mstudio", "version": VERSION},
            },
            timeout=min(timeout, 15.0),
        )
        init_dict = init_res if isinstance(init_res, dict) else {}
        agent_info = init_dict.get("agentInfo") if isinstance(init_dict.get("agentInfo"), dict) else {}
        meta = init_dict.get("_meta") if isinstance(init_dict.get("_meta"), dict) else {}
        caps = init_dict.get("agentCapabilities") if isinstance(init_dict.get("agentCapabilities"), dict) else {}
        mcp_caps = caps.get("mcpCapabilities") if isinstance(caps.get("mcpCapabilities"), dict) else {}
        auth_methods = init_dict.get("authMethods") if isinstance(init_dict.get("authMethods"), list) else []

        result: dict[str, Any] = {
            "protocol_version": init_dict.get("protocolVersion"),
            "agent_name": str(agent_info.get("name") or ""),
            "agent_version": str(agent_info.get("version") or meta.get("agentVersion") or ""),
            "auth_methods": [
                {"id": str(m.get("id") or ""), "name": str(m.get("name") or "")}
                for m in auth_methods if isinstance(m, dict)
            ],
            "supports_http_mcp": bool(mcp_caps.get("http")),
            "authenticated": None,
            "auth_error": "",
            "models": [],
            "current_model": "",
            "model_config_id": "",
        }

        try:
            sess_res = await session.request(
                "session/new",
                {"cwd": work_dir, "mcpServers": []},
                timeout=timeout,
            )
            sess_dict = sess_res if isinstance(sess_res, dict) else {}
            if sess_dict.get("sessionId"):
                result["authenticated"] = True
                model_info = extract_acp_models(sess_dict)
                result.update(model_info)
        except AcpRpcError as exc:
            if _is_auth_error(str(exc), exc.rpc_code):
                result["authenticated"] = False
                result["auth_error"] = str(exc)
            else:
                result["auth_error"] = str(exc)
        except AppError as exc:
            if _is_auth_error(str(exc)):
                result["authenticated"] = False
                result["auth_error"] = str(exc)
            else:
                result["auth_error"] = str(exc)

        return result


async def run_acp_prompt(
    command: list[str],
    prompt_text: str,
    *,
    cwd: str | Path,
    model: str = "",
    mcp_servers: list[dict[str, Any]] | None = None,
    cancel: asyncio.Event | None = None,
    on_update: Callable[[dict[str, Any]], None] | None = None,
    timeout: float = 600.0,
) -> dict[str, Any]:
    """Execute a single planning prompt over ACP stdio JSON-RPC 2.0 and return assistant text."""
    work_dir = str(Path(cwd).resolve())
    async with AcpStdioSession(command, cwd=work_dir, on_update=on_update) as session:
        init_res = await session.request(
            "initialize",
            {
                "protocolVersion": 1,
                "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False},
                "clientInfo": {"name": "gen-mstudio", "version": VERSION},
            },
            timeout=20.0,
            cancel=cancel,
        )
        init_dict = init_res if isinstance(init_res, dict) else {}
        caps = init_dict.get("agentCapabilities") if isinstance(init_dict.get("agentCapabilities"), dict) else {}
        mcp_caps = caps.get("mcpCapabilities") if isinstance(caps.get("mcpCapabilities"), dict) else {}
        servers_payload = list(mcp_servers) if (mcp_servers and mcp_caps.get("http")) else []

        sess_res = await session.request(
            "session/new",
            {"cwd": work_dir, "mcpServers": servers_payload},
            timeout=45.0,
            cancel=cancel,
        )
        sess_dict = sess_res if isinstance(sess_res, dict) else {}
        session_id = str(sess_dict.get("sessionId") or "")
        if not session_id:
            raise AppError("ACP agent không trả về sessionId hợp lệ", "acp_session_failed", 502)

        model_info = extract_acp_models(sess_dict)
        wanted_model = str(model or "").strip()
        active_model = model_info["current_model"]
        if wanted_model and wanted_model != active_model:
            try:
                if model_info["model_config_id"]:
                    await session.request(
                        "session/set_config_option",
                        {"sessionId": session_id, "configId": model_info["model_config_id"], "value": wanted_model},
                        timeout=15.0,
                        cancel=cancel,
                    )
                else:
                    await session.request(
                        "session/set_model",
                        {"sessionId": session_id, "modelId": wanted_model},
                        timeout=15.0,
                        cancel=cancel,
                    )
                active_model = wanted_model
            except AppError:
                pass

        prompt_res = await session.request(
            "session/prompt",
            {"sessionId": session_id, "prompt": [{"type": "text", "text": prompt_text}]},
            timeout=timeout,
            cancel=cancel,
        )
        prompt_dict = prompt_res if isinstance(prompt_res, dict) else {}
        text = "".join(session.collected_chunks).strip()
        if not text:
            text = _extract_text_from_content(prompt_dict.get("content") or prompt_dict.get("output") or prompt_dict.get("text"))
        return {
            "text": text,
            "stop_reason": str(prompt_dict.get("stopReason") or "end_turn"),
            "model": active_model,
            "agent_info": init_dict.get("agentInfo") or {},
        }
