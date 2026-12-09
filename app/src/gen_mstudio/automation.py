"""Reviewable AI video plans across configured AI Plugins (API, CLI, ACP), using owned jobs."""
import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

import httpx

from .acp_client import clean_cli_env, run_acp_prompt
from .cli_discovery import resolve_cli
from .errors import AppError, require
from .recipes import json_reply


PLAN_SCHEMA = {"type": "object", "properties": {
    "title": {"type": "string"}, "summary": {"type": "string"},
    "shots": {"type": "array", "items": {"type": "object", "properties": {
        "prompt": {"type": "string"}, "duration": {"type": "number"}, "description": {"type": "string"}},
        "required": ["prompt", "duration", "description"], "additionalProperties": False}},
    "notes": {"type": "array", "items": {"type": "string"}}},
    "required": ["title", "summary", "shots", "notes"], "additionalProperties": False}

API_PLANNER_SERVICES = {
    "claude_api": ("claude_api", "Claude (API)"),
    "chatgpt_api": ("chatgpt_api", "ChatGPT (API)"),
    "google_ai_studio": ("google_ai_studio", "Google AI Studio"),
    "deepseek_api": ("deepseek", "DeepSeek (API)"),
    "deepseek": ("deepseek", "DeepSeek (API)"),
    "grok": ("grok", "Grok"),
}


class Automation:
    handlers = {"codex_status", "codex_jobs", "codex_job", "codex_run", "codex_cancel", "codex_approve"}

    def __init__(self, ctx):
        self.c = ctx
        self.jobs = {}
        self.cancels = {}
        self.workers = {}
        for p in self.c.paths["jobs"].glob("codex-*/job.json"):
            try:
                value = json.loads(p.read_text())
                if value.get("status") in {"running", "queued"}:
                    value.update(status="error", error="Ứng dụng đã tắt; chạy lại kế hoạch")
                if isinstance(value.get("id"), str):
                    self.jobs[value["id"]] = value
            except (OSError, ValueError):
                self.c.bus.log(f"Không đọc được job metadata: {p.name}", "warn")

    def publish(self, jid):
        job = self.jobs[jid]
        p = self.c.paths["jobs"] / ("codex-" + jid)
        p.mkdir(exist_ok=True)
        tmp = p / "job.tmp"
        tmp.write_text(json.dumps(job, ensure_ascii=False), encoding="utf-8")
        tmp.replace(p / "job.json")
        self.c.bus.emit("codex_job", job.copy())

    async def close(self):
        for value in self.cancels.values():
            value.set()
        for worker in self.workers.values():
            worker.cancel()
        await asyncio.gather(*self.workers.values(), return_exceptions=True)

    def _resolve_provider(self, requested: str | None) -> str:
        req = str(requested or "").strip()
        if req and req != "auto":
            return req
        if hasattr(self.c, "plugins"):
            plugins = self.c.plugins.list_plugins().get("plugins", [])
            for p in plugins:
                if p.get("status") == "ready" and not p.get("external"):
                    return p["id"]
        return "codex"

    @staticmethod
    def _validate_plan(plan) -> dict:
        if isinstance(plan, dict):
            plan.setdefault("notes", [])
            plan.setdefault("summary", "")
            plan.setdefault("title", "Kế hoạch video")
        from jsonschema import Draft202012Validator
        errors = list(Draft202012Validator(PLAN_SCHEMA).iter_errors(plan))
        require(not errors, "Kế hoạch AI sai định dạng JSON schema", "codex_invalid_result", 502)
        require(0 < len(plan["shots"]) <= 500 and all(str(s.get("prompt") or "").strip() for s in plan["shots"]),
                "Kế hoạch không có từ 1 đến 500 prompt hợp lệ")
        return plan

    @staticmethod
    async def _run_cli_stdout(
        arguments: list[str],
        *,
        cwd: str | Path | None = None,
        cancel: asyncio.Event | None = None,
        timeout: float = 900.0,
    ) -> str:
        """Run a CLI subprocess with clean env and separated stdout/stderr so logs never corrupt JSON."""
        flags = int(getattr(subprocess, "CREATE_NO_WINDOW", 0)) if sys.platform == "win32" else 0
        proc = await asyncio.create_subprocess_exec(
            *arguments,
            cwd=str(cwd) if cwd else None,
            env=clean_cli_env(),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            creationflags=flags,
            start_new_session=os.name == "posix",
        )
        comm_task = asyncio.create_task(proc.communicate())
        stopper = asyncio.create_task(cancel.wait()) if cancel is not None else None
        try:
            waits = {comm_task, *([stopper] if stopper else [])}
            done, _ = await asyncio.wait(waits, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
            if not done:
                proc.kill()
                await proc.wait()
                raise AppError("CLI lập kế hoạch vượt thời gian chờ", "cli_timeout", 504)
            if stopper is not None and stopper in done:
                proc.kill()
                await proc.wait()
                raise asyncio.CancelledError()
            out_b, err_b = await comm_task
        finally:
            if stopper and not stopper.done():
                stopper.cancel()
                await asyncio.gather(stopper, return_exceptions=True)

        stdout = out_b.decode("utf-8", errors="replace").strip()
        stderr = err_b.decode("utf-8", errors="replace").strip()
        if proc.returncode != 0:
            detail = (stderr.splitlines()[-1] if stderr else (stdout.splitlines()[-1] if stdout else f"mã thoát {proc.returncode}"))
            raise AppError(f"CLI báo lỗi: {detail[:300]}", "cli_failed", 502)
        return stdout

    @staticmethod
    def _extract_cli_plan(raw_text: str) -> dict:
        parsed = json_reply(raw_text, shape=dict)
        if isinstance(parsed, dict) and "shots" not in parsed:
            for key in ("structured_output", "result", "response", "output", "plan", "text", "content"):
                val = parsed.get(key)
                if isinstance(val, dict) and "shots" in val:
                    return val
                if isinstance(val, str) and val.strip():
                    try:
                        inner = json_reply(val, shape=dict)
                        if isinstance(inner, dict) and "shots" in inner:
                            return inner
                    except AppError:
                        continue
        return parsed

    async def handle(self, name, request, data):
        if name == "codex_status":
            st = self.c.repo.settings()
            executable = resolve_cli("codex", str(st.get("codex_cli_path") or ""))["executable"]
            if not executable:
                return {"available": False, "authenticated": None, "message": "Chưa tìm thấy Codex CLI trên máy"}
            try:
                version = await self.c.providers.media.command([executable, "--version"], timeout=10, output_limit=16384)
                return {"available": True, "executable": executable, "version": version.decode().strip(), "authenticated": None,
                        "message": "Dùng phiên đăng nhập Codex CLI trên máy này"}
            except AppError as exc:
                return {"available": False, "message": str(exc)}
        if name == "codex_jobs":
            return sorted(self.jobs.values(), key=lambda j: j.get("created_at", 0), reverse=True)[:100]
        jid = request.path_params.get("job_id")
        if name in {"codex_job", "codex_cancel", "codex_approve"}:
            require(jid in self.jobs, "Không tìm thấy job lập kế hoạch", "not_found", 404)
            job = self.jobs[jid]
            if name == "codex_job":
                return job.copy()
            if name == "codex_cancel":
                if jid in self.cancels:
                    self.cancels[jid].set()
                if jid in self.workers:
                    self.workers[jid].cancel()
                    await asyncio.gather(self.workers[jid], return_exceptions=True)
                if job.get("status") in {"running", "queued"}:
                    job.update(status="cancelled", message="Đã dừng lập kế hoạch", finished_at=time.time())
                    self.publish(jid)
                return self.jobs[jid].copy()
            require(job.get("status") == "done" and job.get("plan"), "Kế hoạch chưa sẵn sàng")
            require(not job.get("approved"), "Kế hoạch này đã được đưa vào Studio", "already_approved", 409)
            shots = job["plan"]["shots"]
            tasks = self.c.ops.create_tasks({"project_id": data.get("project_id"), "type": "video", "count": 1,
                                             "ratio": data.get("ratio") or job.get("ratio") or "16:9", "style": data.get("style"),
                                             "run": data.get("run"), "items": [{"prompt": s["prompt"], "name": str(i)} for i, s in enumerate(shots, 1)]})
            job.update(approved=True, task_ids=[t["id"] for t in tasks])
            self.publish(jid)
            return {"count": len(tasks), "tasks": tasks, "project_id": data.get("project_id")}
        if name == "codex_run":
            return await self.start_codex(data)
        raise AppError("Thao tác tự động không hợp lệ")

    async def start_codex(self, data):
        text = data.get("prompt")
        require(isinstance(text, str) and text.strip() and len(text) <= 50000, "Brief trống hoặc quá dài")
        require(data.get("mode", "plan") == "plan", "Hỗ trợ mode=plan; duyệt kế hoạch rồi đưa tác vụ vào Studio")
        provider = self._resolve_provider(data.get("provider"))
        workspace = data.get("workspace")
        if workspace:
            require(not Path(str(workspace)).is_absolute() and ".." not in Path(str(workspace)).parts, "Workspace phải là đường dẫn tương đối")

        st = self.c.repo.settings()
        executable = None
        grok_use_acp = False
        acp_mode_effective = "acp_stdio"
        if provider == "codex":
            executable = resolve_cli("codex", str(st.get("codex_cli_path") or ""))["executable"]
            require(executable, "Chưa cài Codex CLI. Bấm Set up ở AI Plugins hoặc chọn một luồng API (Claude / ChatGPT / Google AI Studio / DeepSeek / Grok).", "codex_unavailable", 409)
            provider_label = "Codex CLI"
        elif provider == "claude_cli":
            executable = resolve_cli("claude_cli", str(st.get("claude_cli_path") or ""))["executable"]
            require(executable, "Chưa cài Claude CLI trên máy. Cài Claude Code hoặc chọn Claude (API).", "cli_unavailable", 409)
            provider_label = "Claude CLI"
        elif provider == "grok":
            from .plugins import resolve_grok_mode
            gm = resolve_grok_mode(st)
            if gm["prefer_cli"]:
                require(gm["executable"], "Chưa tìm thấy Grok CLI (~/.grok/bin/grok.exe). Cài Grok CLI hoặc nhập xAI API key.", "cli_unavailable", 409)
                executable = gm["executable"]
                grok_use_acp = True
                provider_label = "Grok ACP"
            else:
                provider_label = "Grok (API)"
        elif provider == "antigravity_acp":
            endpoint = str(st.get("acp_endpoint") or "").strip()
            cmd = str(st.get("acp_command") or "").strip()
            acp_mode = str(st.get("acp_mode") or "acp_stdio").strip().lower()
            acp_on = bool(st.get("acp_enabled"))
            if endpoint and (acp_mode == "endpoint" or (acp_mode in {"auto", "acp_stdio"} and acp_on)):
                acp_mode_effective = "endpoint"
                executable = None
            else:
                acp_mode_effective = "cli" if acp_mode == "cli" else "acp_stdio"
                executable = resolve_cli("antigravity_acp", cmd)["executable"]
            require(bool(acp_mode_effective == "endpoint" or executable), "Chưa cấu hình Antigravity ACP (endpoint hoặc lệnh agy). Mở Set up ở AI Plugins.", "acp_unavailable", 409)
            provider_label = "Antigravity ACP" if acp_mode_effective != "cli" else "Antigravity CLI"
        elif provider in API_PLANNER_SERVICES:
            provider_label = API_PLANNER_SERVICES[provider][1]
        elif hasattr(self.c, "plugins") and self.c.plugins.external_api_config(provider):
            provider_label = self.c.plugins.external_api_config(provider)["name"]
        else:
            raise AppError(f"Nhà cung cấp AI '{provider}' không được hỗ trợ", "invalid_provider")

        requested_model = str(data.get("model") or "").strip()[:120]
        jid = uuid.uuid4().hex
        folder = self.c.paths["jobs"] / ("codex-" + jid)
        folder.mkdir()
        schema = folder / "plan.schema.json"
        schema.write_text(json.dumps(PLAN_SCHEMA), encoding="utf-8")
        final = folder / "plan.json"
        model_suffix = f" ({requested_model})" if requested_model else ""
        self.jobs[jid] = {"id": jid, "job_id": jid, "status": "running", "mode": "plan", "provider": provider,
                          "provider_label": provider_label, "model": requested_model, "prompt": text,
                          "ratio": data.get("ratio", "16:9"), "project_id": data.get("project_id"),
                          "created_at": time.time(), "message": f"{provider_label}{model_suffix} đang lập kế hoạch…", "workspace": str(folder)}
        self.cancels[jid] = asyncio.Event()
        self.publish(jid)

        async def run():
            job = self.jobs[jid]
            try:
                instruction = (
                    "Lập kế hoạch video bằng tiếng Việt và CHỈ trả về một JSON object duy nhất đúng cấu trúc:\n"
                    '{"title": "...", "summary": "...", "shots": [{"prompt": "...", "duration": 5, "description": "..."}], "notes": ["..."]}\n'
                    "Không thêm markdown, không chạy command, không sửa file. "
                    "Mỗi shot cần prompt tạo video cụ thể (chi tiết hình ảnh, góc máy, ánh sáng) và duration (số giây). "
                    "Giữ đúng yêu cầu, không bịa thông tin sản phẩm.\n"
                    f"Tỷ lệ khung hình: {job['ratio']}.\nBrief người dùng:\n{text}"
                )
                last_emit = [0.0]

                def _on_acp_update(update: dict) -> None:
                    now = time.monotonic()
                    if now - last_emit[0] < 1.2:
                        return
                    last_emit[0] = now
                    kind = str(update.get("sessionUpdate") or "")
                    if kind in {"agent_thought_chunk", "agent_message_chunk", "plan"}:
                        job["message"] = f"{provider_label} đang tạo kế hoạch…"
                        self.c.bus.emit("codex_job", job.copy())

                cur_st = self.c.repo.settings()
                if provider == "grok" and grok_use_acp:
                    grok_model = requested_model or str(cur_st.get("grok_cli_model") or "").strip()
                    cmd = [executable, "--permission-mode", "plan", "agent", "stdio"]
                    acp_res = await run_acp_prompt(
                        cmd, instruction, cwd=folder, model=grok_model,
                        cancel=self.cancels[jid], on_update=_on_acp_update, timeout=900.0,
                    )
                    if acp_res.get("model"):
                        job["model"] = acp_res["model"]
                    plan = self._validate_plan(self._extract_cli_plan(acp_res["text"]))
                elif provider in API_PLANNER_SERVICES:
                    service = API_PLANNER_SERVICES[provider][0]
                    api_payload = {"messages": [{"role": "user", "content": instruction}], "json_mode": True}
                    if requested_model:
                        api_payload["model"] = requested_model
                    resp = await self.c.providers.integration(service, "chat", api_payload)
                    raw_text = str(resp.get("content") or resp.get("text") or "")
                    plan = self._validate_plan(json_reply(raw_text, shape=dict))
                elif hasattr(self.c, "plugins") and self.c.plugins.external_api_config(provider):
                    ext_cfg = dict(self.c.plugins.external_api_config(provider))
                    if requested_model:
                        ext_cfg["model"] = requested_model
                    resp = await self.c.providers.integration(
                        "openai_compat", "chat",
                        {**ext_cfg, "messages": [{"role": "user", "content": instruction}], "json_mode": True},
                    )
                    raw_text = str(resp.get("content") or resp.get("text") or "")
                    plan = self._validate_plan(json_reply(raw_text, shape=dict))
                elif provider == "codex":
                    codex_model = requested_model or str(cur_st.get("codex_model") or "").strip()
                    cmd = [
                        executable, "exec", "--sandbox", "read-only", "--ephemeral",
                        "--skip-git-repo-check", "--cd", str(folder),
                        "--output-schema", str(schema), "--output-last-message", str(final),
                    ]
                    if codex_model:
                        cmd.extend(["-m", codex_model])
                    cmd.append(instruction)
                    await self._run_cli_stdout(cmd, cwd=folder, cancel=self.cancels[jid], timeout=900.0)
                    require(final.is_file() and final.stat().st_size <= 2*1024*1024, "Codex chưa xuất kế hoạch hợp lệ", "codex_invalid_result", 502)
                    plan = self._validate_plan(json.loads(final.read_text(encoding="utf-8")))
                elif provider == "claude_cli":
                    claude_model = requested_model or str(cur_st.get("claude_cli_model") or "").strip()
                    cmd = [executable, "-p", instruction, "--output-format", "json", "--permission-mode", "plan"]
                    if claude_model:
                        cmd.extend(["--model", claude_model])
                    out = await self._run_cli_stdout(cmd, cwd=folder, cancel=self.cancels[jid], timeout=900.0)
                    plan = self._validate_plan(self._extract_cli_plan(out))
                elif provider == "antigravity_acp":
                    endpoint = str(cur_st.get("acp_endpoint") or "").strip()
                    token = str(cur_st.get("acp_token") or "").strip()
                    acp_model = requested_model or str(cur_st.get("acp_model") or "").strip()
                    if acp_mode_effective == "endpoint" and endpoint:
                        headers = {"Authorization": f"Bearer {token}"} if token else {}
                        req_body = {"prompt": instruction, "schema": PLAN_SCHEMA}
                        if acp_model:
                            req_body["model"] = acp_model
                        async with httpx.AsyncClient(timeout=180) as client:
                            r = await client.post(endpoint, json=req_body, headers=headers)
                        require(r.status_code < 400, f"ACP endpoint báo lỗi HTTP {r.status_code}", "acp_error", 502)
                        raw = r.json() if "json" in r.headers.get("content-type", "") else json_reply(r.text, shape=dict)
                        plan = self._validate_plan(raw.get("plan", raw) if isinstance(raw, dict) else raw)
                    elif acp_mode_effective == "cli":
                        cmd = [executable, "-p", instruction, "--output-format", "json", "--json-schema", str(schema), "--disable-slash-commands"]
                        if acp_model:
                            cmd.extend(["--model", acp_model])
                        out = await self._run_cli_stdout(cmd, cwd=folder, cancel=self.cancels[jid], timeout=900.0)
                        plan = self._validate_plan(self._extract_cli_plan(out))
                    else:
                        acp_res = await run_acp_prompt(
                            [executable, "acp"], instruction, cwd=folder, model=acp_model,
                            cancel=self.cancels[jid], on_update=_on_acp_update, timeout=900.0,
                        )
                        if acp_res.get("model"):
                            job["model"] = acp_res["model"]
                        plan = self._validate_plan(self._extract_cli_plan(acp_res["text"]))
                else:
                    raise AppError("Provider không hợp lệ")
                job.update(status="done", plan=plan, manifest=plan,
                           message=f"Kế hoạch từ {provider_label} đã sẵn sàng để duyệt",
                           output=json.dumps(plan, ensure_ascii=False))
            except asyncio.CancelledError:
                job.update(status="cancelled", message="Đã dừng lập kế hoạch")
            except Exception as exc:
                job.update(status="error", error=str(exc), message=str(exc))
            finally:
                job["finished_at"] = time.time()
                self.publish(jid)
        self.workers[jid] = self.c.spawn(run(), f"plan-{provider}-{jid}")
        return self.jobs[jid].copy()


_CLI_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def _select_cli_image_refs(image_refs: list[str] | None, max_images: int = 6) -> list[Path]:
    """Filter image_refs to existing image files (skipping .mp4), prioritizing grid_samples.jpg + evenly spaced frames."""
    if not image_refs or max_images <= 0:
        return []
    seen: set[Path] = set()
    grids: list[Path] = []
    others: list[Path] = []
    for raw in image_refs:
        if not raw:
            continue
        p = Path(str(raw)).expanduser()
        if p.suffix.lower() not in _CLI_IMAGE_EXTS or not p.is_file():
            continue
        resolved = p.resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        if resolved.name.lower() == "grid_samples.jpg":
            grids.append(resolved)
        else:
            others.append(resolved)

    selected = grids[:max_images]
    remaining = max_images - len(selected)
    if remaining > 0 and others:
        if len(others) <= remaining:
            selected.extend(others)
        elif remaining == 1:
            selected.append(others[0])
        else:
            indices = [round(i * (len(others) - 1) / (remaining - 1)) for i in range(remaining)]
            selected.extend(others[idx] for idx in dict.fromkeys(indices))
    return selected


def _append_cli_image_note(instruction: str, selected_images: list[Path]) -> str:
    if not selected_images:
        return instruction
    img_list = "\n".join(f"- {img}" for img in selected_images)
    return (
        f"{instruction}\n\n"
        "Local reference image files to inspect (in order):\n"
        f"{img_list}\n"
        "Use your file/image reading tool to inspect these exact local image files before returning the JSON."
    )


async def run_cli_text_prompt(
    engine: str,
    instruction: str,
    settings: dict,
    *,
    work_dir: Path,
    model_override: str = "",
    image_refs: list[str] | None = None,
    cancel: asyncio.Event | None = None,
    timeout: float = 300.0,
) -> str:
    """Shared CLI/ACP text prompt executor for Codex, Claude CLI, Grok ACP, and Antigravity ACP."""
    folder = Path(work_dir)
    override = str(model_override or "").strip()
    selected_images = _select_cli_image_refs(image_refs)
    image_dirs = list(dict.fromkeys(img.parent for img in selected_images))
    if engine == "codex":
        exe = resolve_cli("codex", str(settings.get("codex_cli_path") or ""))["executable"]
        require(exe, "Chưa cài Codex CLI. Bật AI Plugin hoặc thêm tài khoản Muse.", "codex_unavailable", 409)
        final = folder / "reply.txt"
        cd_dir = image_dirs[0] if image_dirs else folder
        cmd = [
            exe, "exec", "--sandbox", "read-only", "--ephemeral",
            "--skip-git-repo-check", "--cd", str(cd_dir),
        ]
        for extra_dir in image_dirs[1:]:
            cmd.extend(["--add-dir", str(extra_dir)])
        for img in selected_images:
            cmd.extend(["-i", str(img)])
        cmd.extend(["--output-last-message", str(final)])
        model = override or str(settings.get("codex_model") or "").strip()
        if model:
            cmd.extend(["-m", model])
        cmd.append(instruction)
        out = await Automation._run_cli_stdout(cmd, cwd=cd_dir, cancel=cancel, timeout=timeout)
        return final.read_text(encoding="utf-8") if final.is_file() else out
    if engine == "claude_cli":
        exe = resolve_cli("claude_cli", str(settings.get("claude_cli_path") or ""))["executable"]
        require(exe, "Chưa cài Claude CLI trên máy.", "cli_unavailable", 409)
        effective_instruction = _append_cli_image_note(instruction, selected_images)
        cmd = [exe, "-p", effective_instruction, "--output-format", "json", "--permission-mode", "plan"]
        model = override or str(settings.get("claude_cli_model") or "").strip()
        if model:
            cmd.extend(["--model", model])
        for img_dir in image_dirs:
            cmd.extend(["--add-dir", str(img_dir)])
        out = await Automation._run_cli_stdout(cmd, cwd=folder, cancel=cancel, timeout=timeout)
        try:
            parsed = json.loads(out)
            if isinstance(parsed, dict) and isinstance(parsed.get("result"), str):
                return parsed["result"]
        except ValueError:
            pass
        return out
    if engine == "grok":
        exe = resolve_cli("grok", str(settings.get("grok_cli_path") or ""))["executable"]
        require(exe, "Chưa tìm thấy Grok CLI (~/.grok/bin/grok.exe).", "cli_unavailable", 409)
        model = override or str(settings.get("grok_cli_model") or "").strip()
        acp_cwd = image_dirs[0] if image_dirs else folder
        effective_instruction = _append_cli_image_note(instruction, selected_images)
        acp_res = await run_acp_prompt(
            [exe, "--permission-mode", "plan", "agent", "stdio"],
            effective_instruction,
            cwd=acp_cwd,
            model=model,
            cancel=cancel,
            timeout=timeout,
        )
        return str(acp_res.get("text") or "")
    if engine == "antigravity_acp":
        exe = resolve_cli("antigravity_acp", str(settings.get("acp_command") or ""))["executable"]
        require(exe, "Chưa tìm thấy Antigravity CLI (agy).", "acp_unavailable", 409)
        model = override or str(settings.get("acp_model") or "").strip()
        acp_cwd = image_dirs[0] if image_dirs else folder
        effective_instruction = _append_cli_image_note(instruction, selected_images)
        acp_res = await run_acp_prompt([exe, "acp"], effective_instruction, cwd=acp_cwd, model=model, cancel=cancel, timeout=timeout)
        return str(acp_res.get("text") or "")
    raise AppError(f"AI engine không được hỗ trợ: {engine}", "invalid_provider")
