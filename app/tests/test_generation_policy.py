"""Controlled providers test scheduling/ownership; production has no fake mode."""
import asyncio
import json
from pathlib import Path

from PIL import Image
import pytest

from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.generation_policy import GenerationPolicy, Timing
from gen_mstudio.storage import Repository


class ControlledProviders:
    held_accounts = []
    def __init__(self):
        self.calls, self.finished, self.stopped = [], [], []
        self.live = {}
        self.behavior = {}

    @property
    def active_generations(self):
        accounts = {}
        for aid, kind in self.live.values():
            row = accounts.setdefault(aid, {})
            row[kind] = row.get(kind, 0) + 1
        return {'total': len(self.live), 'accounts': accounts}

    async def generate(self, aid, prompt, kind, refs, ratio, count, folder, cancel):
        token = object()
        self.calls.append((aid, prompt, list(refs)))
        self.live[token] = (aid, kind)
        try:
            result = self.behavior.get(aid, .01)
            if isinstance(result, Exception):
                raise result
            if result is None:
                await asyncio.Event().wait()
            else:
                await asyncio.sleep(result)
            output = folder / f'actual-controlled-{aid}-{len(self.finished)}.png'
            Image.new('RGB', (48, 32), 'blue').save(output)
            self.finished.append(aid)
            return [{'path': str(output), 'kind': kind}]
        except asyncio.CancelledError:
            self.stopped.append(aid)
            raise
        finally:
            self.live.pop(token)


@pytest.fixture
def policy(tmp_path):
    p = paths(tmp_path / 'data')
    repo = Repository(p['data'], defaults(p))
    repo.set_settings({'total_threads': 4, 'concurrent_accounts': 4, 'race_tail': True, 'race_copies': 3})
    for n in range(3):
        repo.insert('accounts', {'name': f'Fixture {n}', 'enabled': 1, 'img_threads': 1, 'vid_threads': 1})
    provider = ControlledProviders()
    events = []
    timing = Timing(check=.005, hedge_min=.01, hedge_factor=1, image_expected=.015, video_expected=.015,
                    image_race_after=.015, video_race_after=.015)
    value = GenerationPolicy(repo, provider, p, lambda *args: events.append(args), timing=timing)
    yield value, repo, provider, p, events
    assert not value.runs and not provider.live
    repo.close()


async def test_tail_race_first_real_output_wins_and_every_loser_stops(policy):
    service, repo, provider, p, events = policy
    provider.behavior = {1: None, 2: .005, 3: None}
    result = await service.generate(1, 'same original prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(), group='srt:1', tail=True)
    assert provider.finished == [2] and set(provider.stopped) == {1, 3}
    assert result[0]['generation_policy']['winner_account'] == 2
    ledger = json.loads(Path(result[0]['generation_policy']['ledger']).read_text())
    assert [a['status'] for a in ledger['attempts']] == ['cancelled', 'done', 'cancelled']
    with Image.open(result[0]['path']) as image:
        assert image.size == (48, 32)


async def test_primary_error_waits_for_inflight_hedge(policy):
    service, repo, provider, p, events = policy
    repo.set_settings({'race_tail': False, 'hedge_slow_tasks': True})
    original = provider.generate
    async def controlled(aid, *args):
        if aid == 1:
            await asyncio.sleep(.025)
            raise AppError('Controlled primary failure', 'muse_media_timeout', 504)
        return await original(aid, *args)
    provider.generate = controlled
    provider.behavior[2] = .025
    result = await service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(), group='film:1', tail=True)
    assert result[0]['generation_policy']['winner_account'] == 2


@pytest.mark.parametrize('tail, queued, concurrent', [(False, False, 4), (True, True, 4), (True, False, 1)])
async def test_no_duplicate_without_tail_or_while_other_work_needs_capacity(policy, tail, queued, concurrent):
    service, repo, provider, p, events = policy
    repo.set_settings({'concurrent_accounts': concurrent})
    if queued:
        repo.insert('tasks', {'project_id': repo.projects()[0]['id'], 'prompt': 'other work', 'type': 'image', 'status': 'queued', 'stt': 1})
    provider.behavior[1] = .045
    await service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(), group='srt:1', tail=tail)
    assert len(provider.calls) == 1


async def test_cancel_event_interrupts_all_attempts_without_waiting_poll_interval(policy):
    service, repo, provider, p, events = policy
    provider.behavior = {1: None, 2: None, 3: None}
    cancel = asyncio.Event()
    work = asyncio.create_task(service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], cancel, group='srt:1', tail=True))
    while len(provider.calls) < 3:
        await asyncio.sleep(.005)
    cancel.set()
    with pytest.raises(asyncio.CancelledError):
        await asyncio.wait_for(work, .5)
    assert set(provider.stopped) == {1, 2, 3}


async def test_fresh_chat_uses_unchanged_prompt_other_account_and_at_most_three_attempts(policy):
    service, repo, provider, p, events = policy
    repo.set_settings({'fresh_chat_on_refusal': True, 'race_tail': False})
    provider.behavior = {1: AppError('Controlled refusal', 'muse_refused', 409)}
    result = await service.generate(1, 'literal original prompt', 'video', [], '16:9', 1, p['output'], asyncio.Event())
    assert result[0]['generation_policy']['winner_account'] == 2
    assert provider.calls == [(1, 'literal original prompt', []), (2, 'literal original prompt', [])]
    provider.calls.clear()
    provider.behavior = {aid: AppError('Refused', 'muse_refused', 409) for aid in [1, 2, 3]}
    with pytest.raises(AppError) as failure:
        await service.generate(1, 'unchanged', 'video', [], '16:9', 1, p['output'], asyncio.Event())
    assert failure.value.code == 'muse_refused' and len(provider.calls) == 3


async def test_close_before_attempt_enters_releases_registry_and_records_cancel(policy):
    service, repo, provider, p, events = policy
    cancel = asyncio.Event()
    cancel.set()
    with pytest.raises(asyncio.CancelledError):
        await service.generate(1, 'unused', 'image', [], '16:9', 1, p['output'], cancel)
    assert not provider.calls
    ledger = json.loads(next(p['jobs'].glob('generation-*/attempts.json')).read_text())
    assert ledger['attempts'][0]['status'] == 'cancelled'


async def test_initial_ledger_failure_cannot_start_or_strand_remote_work(policy, monkeypatch):
    service, repo, provider, p, events = policy
    def broken(run):
        raise OSError('controlled disk full')
    monkeypatch.setattr(service, '_snapshot', broken)
    with pytest.raises(OSError, match='disk full'):
        await service.generate(1, 'never submit', 'image', [], '16:9', 1, p['output'], asyncio.Event())
    await asyncio.sleep(0)
    assert not service.runs and not provider.calls and not provider.live


async def test_clarification_code_from_real_provider_opens_fresh_chat(policy):
    service, repo, provider, p, events = policy
    repo.set_settings({'fresh_chat_on_refusal': True, 'race_tail': False})
    provider.behavior[1] = AppError('Choose an option', 'muse_clarification_required', 409)
    await service.generate(1, 'unchanged prompt', 'video', [], '16:9', 1, p['output'], asyncio.Event())
    assert [aid for aid, _, _ in provider.calls] == [1, 2]


async def test_retained_account_hold_excludes_race_and_policy_close_waits_for_cleanup(policy):
    service, repo, provider, p, events = policy
    provider.behavior = {1: None, 2: .005, 3: None}
    provider.excluded_accounts = lambda: {2, 3}
    task = asyncio.create_task(service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(), group='srt:1', tail=True))
    await asyncio.sleep(.04)
    assert [aid for aid, _, _ in provider.calls] == [1]
    await service.close()
    assert task.cancelled() and not provider.live and not service.runs


async def test_late_cancellation_during_loser_cleanup_retains_owner_until_closed(policy):
    service, repo, provider, p, events = policy
    repo.set_settings({'race_copies': 2})
    closing, release = asyncio.Event(), asyncio.Event()
    original = provider.generate
    async def delayed_close(aid, *args):
        if aid == 1:
            provider.live['owned'] = (1, 'image')
            try:
                await asyncio.Event().wait()
            finally:
                closing.set()
                await release.wait()
                provider.live.pop('owned')
        return await original(aid, *args)
    provider.generate = delayed_close
    task = asyncio.create_task(service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(), group='srt:1', tail=True))
    await asyncio.wait_for(closing.wait(), 1)
    task.cancel()
    await asyncio.sleep(.02)
    assert not task.done() and provider.live
    release.set()
    with pytest.raises(asyncio.CancelledError):
        await asyncio.wait_for(task, 1)
    assert not provider.live


async def test_publication_records_current_paths_and_preserves_provider_path(policy):
    service, repo, provider, p, events = policy
    result = await service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event())
    output = result[0]
    before = Path(output['path'])
    after = before.with_name('caller-selected-name.png')
    before.rename(after)
    output.update(path=str(after), name=after.name, url='/files?p=owned')
    service.record_publication(output, before)
    ledger = json.loads(Path(output['generation_policy']['ledger']).read_text())
    artifact = ledger['attempts'][ledger['winner']]['outputs'][0]
    assert Path(artifact['path']).is_file() and artifact['provider_path'] == str(before)


async def test_account_quiesce_stops_replica_without_stopping_its_primary(policy):
    service, repo, provider, p, events = policy
    repo.set_settings({'race_copies': 2})
    provider.behavior = {1: None, 2: None, 3: None}
    held = set()
    provider.excluded_accounts = lambda: held
    task = asyncio.create_task(service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(), group='srt:1', tail=True))
    while len(provider.calls) < 2:
        await asyncio.sleep(.005)
    held.add(2)
    await service.stop_account(2)
    assert provider.stopped == [2] and any(aid == 1 for aid, _ in provider.live.values())
    assert not task.done()
    await service.close()
    assert task.cancelled() and not provider.live


async def test_explicit_project_account_is_not_replaced_by_tail_racing(policy):
    service, repo, provider, p, events = policy
    provider.behavior[1] = .045
    result = await service.generate(1, 'prompt', 'image', [], '16:9', 1, p['output'], asyncio.Event(),
                                    group='srt:1', tail=True, account_locked=True)
    assert [aid for aid, _, _ in provider.calls] == [1]
    ledger = json.loads(Path(result[0]['generation_policy']['ledger']).read_text())
    assert ledger['requested_account'] == 1 and ledger['account_locked'] is True
