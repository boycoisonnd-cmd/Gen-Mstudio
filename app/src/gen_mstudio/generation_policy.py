"""Owned duplicate generation: first valid result wins, every loser is stopped.

Timing defaults come from the shipped hedge module's literal constants. The
replacement uses ProviderHub's shared admission rather than duplicating its
browser, account or process ownership.
"""
import asyncio
from collections import defaultdict, deque
from dataclasses import dataclass, field
import inspect
import json
from pathlib import Path
import statistics
import time
import uuid

from .errors import AppError, require
from .quota import quota_state


@dataclass(frozen=True)
class Timing:
    check: float = 6
    hedge_min: float = 180
    hedge_factor: float = 2
    image_expected: float = 120
    video_expected: float = 150
    image_race_after: float = 45
    video_race_after: float = 75


@dataclass
class Attempt:
    account: int
    mode: str
    cancel: asyncio.Event = field(default_factory=asyncio.Event)
    task: asyncio.Task | None = None
    status: str = "pending"
    started: float = 0
    finished: float = 0
    outputs: list = field(default_factory=list)
    error: dict | None = None


@dataclass
class Run:
    id: str
    account: int
    kind: str
    group: str | None
    tail: bool
    folder: Path
    prompt: str
    refs: list
    ratio: str
    count: int
    cancel: asyncio.Event
    started: float = field(default_factory=time.monotonic)
    attempts: list[Attempt] = field(default_factory=list)
    winner: int | None = None
    caller: asyncio.Task | None = None
    account_locked: bool = False
    on_progress: object = None


class GenerationPolicy:
    def __init__(self, repo, providers, paths, emit, *, timing=None):
        self.repo, self.providers, self.paths, self.emit = repo, providers, paths, emit
        self.timing = timing or Timing()
        self.runs = {}
        self.history = defaultdict(lambda: deque(maxlen=32))
        self.closed = False

    def _snapshot(self, run):
        directory = self.paths['jobs'] / ('generation-' + run.id)
        directory.mkdir(exist_ok=True)
        value = {"id": run.id, "group": run.group, "kind": run.kind, "prompt": run.prompt,
                 'requested_account': run.account, 'account_locked': run.account_locked,
                 "refs": run.refs, "ratio": run.ratio, "count": run.count,
                 "output_dir": str(run.folder), "winner": run.winner,
                 "attempts": [{"account": a.account, "mode": a.mode, "status": a.status,
                               "seconds": round(max(0, (a.finished or time.monotonic()) - a.started), 3) if a.started else 0,
                               "outputs": a.outputs, "error": a.error} for a in run.attempts]}
        temporary = directory / 'attempts.tmp'
        temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str), encoding='utf-8')
        temporary.replace(directory / 'attempts.json')
        return directory / 'attempts.json'

    def _log(self, run, message, level='info'):
        self.emit('log', {'entry': {'ts': time.time(), 'level': level, 'msg': message, 'generation_id': run.id}})

    def _checkpoint(self, run):
        try:
            return self._snapshot(run)
        except OSError as exc:
            # Persistence failure must never prevent cancellation/resource cleanup.
            self._log(run, f'Không ghi được lịch sử generation #{run.id}: {exc}', 'error')
            return None

    def _free_accounts(self, run, *, other=True):
        settings = self.repo.settings()
        active = getattr(self.providers, 'active_generations', {'total': 0, 'accounts': {}})
        pending = defaultdict(int)
        for row in self.runs.values():
            for a in row.attempts:
                if a.status in {'pending', 'running'}:
                    pending[a.account] += 1
        total = max(int(active.get('total') or 0), sum(pending.values()))
        if total >= max(1, int(settings.get('total_threads') or 2)):
            return []
        held = set(getattr(self.providers, 'held_accounts', [])) | set(getattr(self.providers, 'excluded_accounts', lambda: set())())
        active_accounts = {int(aid) for aid, counts in active.get('accounts', {}).items() if any(counts.values())} | set(pending)
        media = 'image' if run.kind == 'image' else 'video'
        result = []
        for a in self.repo.accounts(public=False):
            aid = a['id']
            if run.account_locked and aid != run.account:
                continue
            if aid not in active_accounts and len(active_accounts) >= max(1, int(settings.get('concurrent_accounts') or 1)):
                continue
            if (other and aid == run.account) or not a.get('enabled') or aid in held or a.get('held') or a.get('cookie_status') == 'invalid':
                continue
            if quota_state(a, settings.get('quota_stop_percent', 100))['blocked'] is True:
                continue
            if float(a.get('img_rest_until' if media == 'image' else 'vid_rest_until') or 0) > time.time():
                continue
            cap = int(a.get('img_threads' if media == 'image' else 'vid_threads') or 0)
            live = (active.get('accounts', {}).get(aid) or {}).get(media, 0)
            load = max(int(live), pending[aid])
            if cap > load:
                result.append((aid, load, sum(x.account == aid for x in run.attempts)))
        return [x[0] for x in sorted(result, key=lambda x: (x[2], x[1], x[0]))]

    def _tail_available(self, run):
        if not run.tail or run.kind not in {'image', 'video'}:
            return False
        if any(other.group != run.group and other.kind == run.kind for other in self.runs.values() if other is not run):
            return False
        return not self.repo.one("SELECT COUNT(*) AS n FROM tasks WHERE type=? AND status='queued'", (run.kind,))['n']

    def _spawn(self, run, account, mode):
        attempt = Attempt(account, mode)
        run.attempts.append(attempt)
        # Validate the durable checkpoint BEFORE starting remote generation.
        self._snapshot(run)
        async def work():
            attempt.status, attempt.started = 'running', time.monotonic()
            try:
                if run.cancel.is_set() or attempt.cancel.is_set() or self.closed:
                    raise asyncio.CancelledError
                gen_fn = self.providers.generate
                if run.on_progress is not None and 'on_progress' in inspect.signature(gen_fn).parameters:
                    outputs = await gen_fn(account, run.prompt, run.kind, run.refs, run.ratio,
                                           run.count, run.folder, attempt.cancel, on_progress=run.on_progress)
                else:
                    outputs = await gen_fn(account, run.prompt, run.kind, run.refs, run.ratio,
                                           run.count, run.folder, attempt.cancel)
                require(isinstance(outputs, list) and outputs, 'Không có kết quả generation hợp lệ', 'empty_output', 502)
                for output in outputs:
                    path = Path(output.get('path') or '')
                    require(path.is_file() and path.stat().st_size > 0 and path.resolve().is_relative_to(run.folder.resolve()),
                            'Provider chưa xuất file hợp lệ vào thư mục được chọn', 'output_missing', 502)
                if len(outputs) != run.count:
                    raise AppError(f'Provider chỉ trả {len(outputs)}/{run.count} kết quả', 'partial_output', 502,
                                   {'partial_outputs': outputs, 'received': len(outputs), 'requested': run.count})
                attempt.outputs, attempt.status = outputs, 'done'
                self.history[run.kind].append(time.monotonic() - attempt.started)
                return outputs
            except asyncio.CancelledError:
                attempt.status = 'cancelled'
                raise
            except Exception as exc:
                attempt.status = 'cancelled' if getattr(exc, 'code', '') == 'cancelled' else 'error'
                attempt.error = {'code': getattr(exc, 'code', 'generation_error'), 'message': str(exc)}
                if isinstance(exc, AppError) and exc.details.get('partial_outputs'):
                    attempt.outputs = exc.details['partial_outputs']
                raise
            finally:
                attempt.finished = time.monotonic()
                self._checkpoint(run)
        attempt.task = asyncio.create_task(work(), name='generation-' + run.id + '-' + str(len(run.attempts)))
        return attempt

    async def _stop_attempts(self, run):
        tasks = []
        for a in run.attempts:
            if a.task and not a.task.done():
                tasks.append(a.task)
                if not a.cancel.is_set():
                    a.cancel.set()
                    a.task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        for a in run.attempts:
            if (a.task is None or a.task.cancelled()) and a.status in {'pending', 'running'}:
                a.status, a.finished = 'cancelled', time.monotonic()
        self._checkpoint(run)

    async def generate(self, account, prompt, kind, refs, ratio, count, output_dir, cancel, *, group=None, tail=False, account_locked=False, on_progress=None):
        require(not self.closed, 'Ứng dụng đang đóng', 'shutting_down', 503)
        run = Run(uuid.uuid4().hex, int(account), kind, group, bool(tail), Path(output_dir), prompt, list(refs), ratio, count, cancel)
        run.account_locked = bool(account_locked)
        run.on_progress = on_progress
        run.folder.mkdir(parents=True, exist_ok=True)
        cancelled = None
        processed = set()
        last_error = None
        fresh_tries = 0
        try:
            run.caller = asyncio.current_task()
            self.runs[run.id] = run
            self._spawn(run, account, 'primary')
            cancelled = asyncio.create_task(cancel.wait(), name='generation-cancel-' + run.id)
            while True:
                if self.closed or cancel.is_set():
                    raise asyncio.CancelledError
                completed = sorted((a for a in run.attempts if a.task and a.task.done() and id(a) not in processed), key=lambda a: a.finished)
                for a in completed:
                    processed.add(id(a))
                    if a.task.cancelled():
                        continue
                    try:
                        outputs = a.task.result()
                    except Exception as exc:
                        last_error = exc
                    else:
                        run.winner = run.attempts.index(a)
                        ledger = self._snapshot(run)
                        for output in outputs:
                            output['generation_policy'] = {'id': run.id, 'winner_account': a.account,
                                'attempts': len(run.attempts), 'ledger': str(ledger)}
                        return outputs
                settings = self.repo.settings()
                running = [a for a in run.attempts if a.task and not a.task.done()]
                if not running:
                    if (kind == 'video' and settings.get('fresh_chat_on_refusal') and fresh_tries < 2
                            and getattr(last_error, 'code', '') in {'muse_refused', 'muse_clarification', 'muse_clarification_required'}):
                        candidates = self._free_accounts(run)
                        if not candidates:
                            candidates = self._free_accounts(run, other=False)
                        if candidates:
                            fresh_tries += 1
                            self._log(run, f'Mở chat mới cho video, lần {fresh_tries+1}/3, tài khoản #{candidates[0]}')
                            self._spawn(run, candidates[0], 'fresh_chat')
                            continue
                    if last_error:
                        raise last_error
                    raise AppError('Các bản generation đã dừng', 'cancelled', 409)
                if self._tail_available(run):
                    expected = self.timing.image_expected if kind == 'image' else self.timing.video_expected
                    baseline = statistics.median(self.history[kind]) if self.history[kind] else expected
                    elapsed = time.monotonic() - run.started
                    race_after = max(baseline, self.timing.image_race_after if kind == 'image' else self.timing.video_race_after)
                    race = settings.get('race_tail') and elapsed >= race_after
                    hedge = settings.get('hedge_slow_tasks') and elapsed >= max(self.timing.hedge_min, baseline*self.timing.hedge_factor)
                    maximum = max(2, min(25, int(settings.get('race_copies') or 8))) if race else 2 if hedge else 1
                    while len(run.attempts) < maximum:
                        candidates = self._free_accounts(run)
                        if not candidates:
                            break
                        self._spawn(run, candidates[0], 'race' if race else 'hedge')
                        self._log(run, f'Chạy thêm bản {len(run.attempts)}/{maximum} ở tài khoản #{candidates[0]} ({"race" if race else "hedge"})')
                running_tasks = [a.task for a in run.attempts if a.task and not a.task.done()]
                if running_tasks:
                    await asyncio.wait([*running_tasks, cancelled], timeout=self.timing.check, return_when=asyncio.FIRST_COMPLETED)
        finally:
            async def cleanup():
                try:
                    if cancelled:
                        cancelled.cancel()
                        await asyncio.gather(cancelled, return_exceptions=True)
                    await self._stop_attempts(run)
                finally:
                    self.runs.pop(run.id, None)
            finalizer = asyncio.create_task(cleanup(), name='generation-cleanup-' + run.id)
            interrupted = False
            while not finalizer.done():
                try:
                    await asyncio.shield(finalizer)
                except asyncio.CancelledError:
                    interrupted = True
            finalizer.result()
            if interrupted:
                raise asyncio.CancelledError

    def record_publication(self, output, source_path, source_keyframe=None):
        info = output.get('generation_policy')
        if not info:
            return
        ledger = self.paths['jobs'] / ('generation-' + info['id']) / 'attempts.json'
        value = json.loads(ledger.read_text(encoding='utf-8'))
        require(value['id'] == info['id'], 'Generation ledger không khớp', 'ledger_identity', 500)
        for attempt in value['attempts']:
            for artifact in attempt['outputs']:
                if artifact.get('path') == str(source_path):
                    artifact.update(provider_path=str(source_path), path=output['path'], name=output['name'], url=output['url'])
                    if source_keyframe:
                        artifact.update(provider_keyframe_path=str(source_keyframe), keyframe_path=output['keyframe_path'], keyframe_url=output['keyframe_url'])
        temporary = ledger.with_suffix('.tmp')
        temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str), encoding='utf-8')
        temporary.replace(ledger)

    async def stop_account(self, account_id):
        targets = [a for run in self.runs.values() for a in run.attempts if a.account == account_id and a.task and not a.task.done()]
        for attempt in targets:
            attempt.cancel.set()
            attempt.task.cancel()
        if targets:
            await asyncio.gather(*(a.task for a in targets), return_exceptions=True)

    async def close(self):
        self.closed = True
        for run in list(self.runs.values()):
            run.cancel.set()
        callers = [run.caller for run in self.runs.values() if run.caller and run.caller is not asyncio.current_task()]
        if callers:
            await asyncio.gather(*callers, return_exceptions=True)
