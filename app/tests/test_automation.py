"""Automation use cases against durable storage and an owned fixture CLI.

Only the fixture executable runs: no installed Codex, paid API or Muse browser.
"""
import asyncio
import copy
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import pytest

from gen_mstudio import automation
from gen_mstudio.automation import Automation, PLAN_SCHEMA
from gen_mstudio.config import paths
from gen_mstudio.errors import AppError
from gen_mstudio.media import MediaService
from gen_mstudio.operations import Operations
from gen_mstudio.storage import Repository


PLAN = {"title": "Rừng xanh", "summary": "Khám phá rừng", "shots": [
    {"prompt": "Wide shot of a green forest", "duration": 5, "description": "Toàn cảnh"},
    {"prompt": "A bird lands on a branch", "duration": 6, "description": "Chim đậu"}], "notes": []}


def request(**params):
    return SimpleNamespace(path_params=params, query_params={}, method="POST")


class Bus:
    def __init__(self):
        self.events, self.logs = [], []

    def emit(self, kind, data):
        self.events.append((kind, copy.deepcopy(data)))

    def log(self, *args):
        self.logs.append(args)


class Engine:
    def __init__(self, repo):
        self.repo, self.stopped, self.notifications = repo, [], 0

    def notify(self):
        self.notifications += 1

    async def stop_tasks(self, ids):
        self.stopped.extend(ids)
        for tid in ids:
            self.repo.update("tasks", tid, status="stopped")


class Providers:
    def __init__(self, folders):
        self.media = MediaService(folders)
        self.calls = []
        self.ask_text = json.dumps(["Prompt A", "Prompt B"])
        self.ask_started = asyncio.Event()
        self.ask_gate = None
        self.cancel = None

    async def integration(self, service, action, payload):
        self.calls.append((service, action, copy.deepcopy(payload)))
        raise AssertionError(f"No paid upstream provider is permitted in these tests: {service}/{action}")

    async def ask(self, aid, prompt, *, cancel):
        self.calls.append(("ask", aid, prompt))
        self.cancel = cancel
        self.ask_started.set()
        if self.ask_gate:
            await self.ask_gate.wait()
        return self.ask_text


@pytest.fixture
async def context(tmp_path):
    folders = paths(tmp_path / "data")
    repo = Repository(folders["data"], {})
    ctx = SimpleNamespace(repo=repo, paths=folders, bus=Bus(), spawned=[])
    ctx.engine, ctx.providers = Engine(repo), Providers(folders)
    ctx.ops = Operations(ctx)
    def spawn(coro, name):
        value = asyncio.create_task(coro, name=name)
        ctx.spawned.append(value)
        return value
    ctx.spawn = spawn
    ctx.auto = Automation(ctx)
    try:
        yield ctx
    finally:
        await ctx.auto.close()
        await ctx.providers.media.close()
        await asyncio.gather(*ctx.spawned, return_exceptions=True)
        repo.close()


@pytest.fixture
def codex_cli(tmp_path, monkeypatch):
    """A real local subprocess fixture records argv and writes controlled schema output."""
    control, capture = tmp_path / "fixture-control.json", tmp_path / "argv.json"
    control.write_text(json.dumps({"plan": PLAN}), encoding="utf-8")
    body = (
        "import json,sys,time\nfrom pathlib import Path\n"
        f"control=Path({str(control)!r});capture=Path({str(capture)!r})\n"
        "args=sys.argv[1:];capture.write_text(json.dumps(args), encoding='utf-8')\n"
        "value=json.loads(control.read_text(encoding='utf-8'))\n"
        "if '--version' in args: print('fixture-codex 0.0');sys.exit(0)\n"
        "if value.get('wait'): time.sleep(30)\n"
        "if not value.get('omit'): Path(args[args.index('--output-last-message')+1]).write_text(json.dumps(value['plan']), encoding='utf-8')\n"
    )
    if sys.platform == "win32":
        executable = tmp_path / "codex-fixture.py"
        executable.write_text(body, encoding="utf-8")
        orig_exec = asyncio.create_subprocess_exec

        async def win_exec(program, *args, **kwargs):
            if str(program) == str(executable):
                return await orig_exec(sys.executable, str(executable), *args, **kwargs)
            return await orig_exec(program, *args, **kwargs)

        monkeypatch.setattr(asyncio, "create_subprocess_exec", win_exec)
    else:
        executable = tmp_path / "codex-fixture"
        executable.write_text("#!" + sys.executable + "\n" + body, encoding="utf-8")
        executable.chmod(0o700)
    original = automation.resolve_cli
    monkeypatch.setattr(
        automation,
        "resolve_cli",
        lambda name, custom="": {"executable": str(executable), "found": True, "source": "fixture"}
        if name == "codex"
        else original(name, custom),
    )
    return SimpleNamespace(path=executable, control=control, capture=capture)


async def complete(ctx, jid):
    await asyncio.wait_for(ctx.auto.workers[jid], 5)
    return ctx.auto.jobs[jid]


@pytest.mark.asyncio
async def test_codex_fixture_argv_schema_and_approval_do_not_execute_generation(context, codex_cli):
    c = context
    project = c.repo.projects()[0]["id"]
    brief = "Forest video; $(must remain literal) ; do not execute"
    started = await c.auto.handle("codex_run", request(), {"prompt": brief, "mode": "plan", "ratio": "9:16", "project_id": project})
    job = await complete(c, started["id"])
    assert job["status"] == "done" and job["mode"] == "plan"
    args = json.loads(codex_cli.capture.read_text())
    assert args[:6] == ["exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check", "--cd"]
    folder = Path(job["workspace"])
    assert folder.is_relative_to(c.paths["jobs"])
    assert args[6] == str(folder)
    assert json.loads(Path(args[args.index("--output-schema") + 1]).read_text()) == PLAN_SCHEMA
    assert args[args.index("--output-last-message") + 1] == str(folder / "plan.json")
    assert args[-1].endswith(brief) and "9:16" in args[-1]
    assert c.repo.tasks(project) == [] and c.providers.calls == []
    assert job["plan"] == PLAN
    approved = await c.auto.handle("codex_approve", request(job_id=job["id"]), {"project_id": project, "style": "cinematic"})
    assert approved["count"] == 2
    assert [t["prompt"] for t in approved["tasks"]] == [s["prompt"] for s in PLAN["shots"]]
    assert all(t["status"] == "draft" and t["ratio"] == "9:16" and t["style"] == "cinematic" for t in approved["tasks"])
    with pytest.raises(AppError) as exc:
        await c.auto.handle("codex_approve", request(job_id=job["id"]), {"project_id": project, "run": True})
    assert exc.value.code == "already_approved"
    assert len(c.repo.tasks(project)) == 2 and c.providers.calls == []
    persisted = json.loads((folder / "job.json").read_text())
    assert persisted["approved"] and persisted["task_ids"] == [t["id"] for t in approved["tasks"]]


@pytest.mark.parametrize("plan", [{**PLAN, "extra": True}, {**PLAN, "shots": []},
    {**PLAN, "shots": [{"prompt": "", "duration": 3, "description": ""}]},
    {**PLAN, "shots": [{"prompt": "Prompt", "duration": "five", "description": ""}]}])
@pytest.mark.asyncio
async def test_codex_rejects_invalid_fixture_output_without_creating_tasks(context, codex_cli, plan):
    codex_cli.control.write_text(json.dumps({"plan": plan}))
    job = await context.auto.start_codex({"prompt": "Plan a video"})
    final = await complete(context, job["id"])
    assert final["status"] == "error" and final["error"]
    assert context.repo.tasks() == []
    with pytest.raises(AppError):
        await context.auto.handle("codex_approve", request(job_id=job["id"]), {})


@pytest.mark.asyncio
async def test_codex_missing_cli_and_rejected_workspace_never_launch(context, codex_cli, monkeypatch):
    with pytest.raises(AppError):
        await context.auto.start_codex({"prompt": "Brief", "mode": "production"})
    with pytest.raises(AppError):
        await context.auto.start_codex({"prompt": "Brief", "workspace": "../outside"})
    assert not codex_cli.capture.exists() and context.auto.jobs == {}
    monkeypatch.setattr(automation, "resolve_cli", lambda name, custom="": {"executable": None, "found": False})
    with pytest.raises(AppError) as exc:
        await context.auto.start_codex({"prompt": "Brief"})
    assert exc.value.code == "codex_unavailable" and context.auto.jobs == {}


@pytest.mark.asyncio
async def test_codex_cancel_before_worker_starts_is_durably_terminal(context, codex_cli):
    job = await context.auto.start_codex({"prompt": "Brief"})
    result = await context.auto.handle("codex_cancel", request(job_id=job["id"]), {})
    assert result["status"] == "cancelled"
    stored = Path(result["workspace"]) / "job.json"
    assert json.loads(stored.read_text())["status"] == "cancelled"
    assert context.repo.tasks() == [] and not context.providers.media._processes


@pytest.mark.asyncio
async def test_codex_cancel_running_fixture_cleans_owned_process(context, codex_cli):
    codex_cli.control.write_text(json.dumps({"wait": True, "plan": PLAN}))
    job = await context.auto.start_codex({"prompt": "Brief"})
    async def wait_started():
        while not codex_cli.capture.exists():
            await asyncio.sleep(.01)
    await asyncio.wait_for(wait_started(), 3)
    result = await context.auto.handle("codex_cancel", request(job_id=job["id"]), {})
    assert result["status"] == "cancelled"
    assert context.auto.cancels[job["id"]].is_set()
    assert not context.providers.media._processes and context.repo.tasks() == []


@pytest.mark.asyncio
async def test_restart_marks_interrupted_jobs_without_execution(context):
    c = context
    folder = c.paths["jobs"] / "codex-interrupted"
    folder.mkdir()
    (folder / "job.json").write_text(json.dumps({"id": "interrupted", "status": "running", "created_at": 1}), encoding="utf-8")
    reloaded = Automation(c)
    assert reloaded.jobs["interrupted"]["status"] == "error"
    assert reloaded.workers == {} and c.providers.calls == []
    await reloaded.close()
