"""Workflow tests use explicit provider fixtures; they do not call Muse or TTS."""
import asyncio
import json
from pathlib import Path

import pytest
from PIL import Image

from gen_mstudio.config import defaults, paths
from gen_mstudio.errors import AppError
from gen_mstudio.recipes import group_cues, json_reply, parse_srt, to_srt
from gen_mstudio.storage import Repository
from gen_mstudio.studios import StudioService, file_url


SRT = "1\n00:00:01,000 --> 00:00:02,500\nXin chào\n\n2\n00:00:04,000 --> 00:00:05,000\nTạm biệt\n"


class FixtureMedia:
    def __init__(self):
        self.calls = []
        self.commands = []

    async def slideshow(self, images, durations, output, *, options=None, cancel=None):
        self.calls.append((images, durations, options))
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"explicit-render-fixture")
        return {"path": str(output), "duration": sum(durations), "w": 32, "h": 32, "mode": "fixture"}

    async def probe(self, path):
        return {"path": str(path), "duration": 2, "audio": True, "video": True}

    async def audio_track(self, items, output, *, duration, cancel=None):
        self.calls.append((items, duration))
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"explicit-audio-track-fixture")
        return {"path": str(output), "duration": duration}

    async def command(self, args, **kwargs):
        self.commands.append(args)
        if Path(args[0]).name == "yt-dlp":
            output = Path(args[args.index("-o") + 1].replace("%(id)s", "fixture").replace("%(ext)s", "mp4"))
            output.write_bytes(b"explicit-downloader-fixture")
            return str(output).encode()
        output = Path(args[-1])
        if output.suffix == ".jpg":
            with Image.new("RGB", (64, 48), (32, 48, 80)) as picture:
                picture.save(output)
        else:
            output.write_bytes(b"explicit-render-fixture")
        return b""


class FixtureProviders:
    def __init__(self):
        self.media = FixtureMedia()
        self.generated = []
        self.asked = []
        self.block = None
        self.bad_result = False
        self.spoken = []
        self.ask_refs = []

    async def ask(self, account_id, text, refs=None, cancel=None):
        self.asked.append(text)
        self.ask_refs.append(refs or [])
        if self.bad_result:
            return "not JSON"
        data = json.loads(text.split("INPUT JSON:\n", 1)[1])
        if "continuity bible" in text:
            return json.dumps({"summary": "Hai cảnh thử nghiệm", "characters": [], "shots": [
                {"id": x["id"], "scene": "Bối cảnh minh họa " + str(x["id"]), "characters": []} for x in data["shots"]]})
        if "episodic series" in text:
            return json.dumps({"title": "Bộ phim thử", "logline": "Một câu chuyện liên tục", "characters": [],
                               "episodes": [{"number": n + 1, "title": f"Tập {n+1}", "summary": "Nội dung tập"}
                                            for n in range(data["settings"]["episodes"])]})
        if "Rewrite this visual scene" in text:
            return json.dumps({"scene": "Safe revised fixture scene", "prompt": "Revised fixture prompt", "motion": "Gentle movement"})
        if "Analyze only visual style" in text:
            return json.dumps({"label": "Fixture sample", "style": "Original visual fixture description", "summary_vi": "Mô tả từ fixture", "details": {"palette": "blue"}})
        return json.dumps({"title": "Script", "script": "Một câu chuyện đủ dài để đọc.\nMột kết thúc rõ ràng."})

    async def generate(self, account_id, prompt, kind, refs, ratio, count, output_dir, cancel):
        self.generated.append({"kind": kind, "prompt": prompt, "refs": refs})
        if self.block:
            self.block.set()
            await asyncio.Event().wait()
        output_dir.mkdir(parents=True, exist_ok=True)
        p = output_dir / f"fixture-{len(self.generated)}.png"
        p.write_bytes(b"explicit-image-provider-fixture")
        return [{"path": str(p), "kind": kind}]

    async def integration(self, service, action, payload):
        assert (service, action) == ("muse_voices", "voices")
        voices = [{"id": "fixture-vi", "name": "Fixture Vietnamese", "lang": "vi", "gender": "female"},
                  {"id": "fixture-en", "name": "Fixture English", "lang": "en", "gender": "female"}]
        lang = str((payload or {}).get("lang") or "").strip().lower()
        if lang and lang != "all":
            voices = [v for v in voices if v["lang"] == lang]
        return {"voices": voices}

    async def tts(self, text, voice, output, **kwargs):
        self.spoken.append((text, voice, kwargs))
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"explicit-tts-provider-fixture")
        return {"path": str(output)}


class FixtureQuality:
    """Explicit unavailable QA boundary for synthetic provider bytes."""
    models = type("FixtureModels", (), {"status": lambda self: {k: {"available": False} for k in ["yunet", "sface", "wespeaker"]}})()

    async def compare_faces(self, *args, **kwargs):
        return {"status": "unknown", "reason": "explicit_fixture_no_model"}

    compare_outfit = compare_faces
    compare_speaker = compare_faces
    speaker_embedding = compare_faces


@pytest.fixture
def system(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "gen_mstudio.cli_discovery.resolve_cli",
        lambda name, custom="": {"executable": None, "found": False, "source": "none"},
    )
    p = paths(tmp_path / "app-data")
    repository = Repository(p["data"], defaults(p))
    providers = FixtureProviders()
    events = []
    service = StudioService(repository, p, providers, lambda kind, data: events.append((kind, data)))
    service.quality = FixtureQuality()
    yield service, repository, providers, events
    repository.close()


async def settled(service, kind, sid):
    job = service.jobs.get((kind, sid))
    if job:
        await asyncio.wait_for(asyncio.shield(job), 3)
    return service.detail(kind, sid)


def test_parse_subtitles_preserves_timestamps_and_rejects_reverse_time():
    cues = parse_srt(SRT)
    assert [(c["start"], c["end"]) for c in cues] == [(1, 2.5), (4, 5)]
    assert "00:00:01,000 --> 00:00:02,500" in to_srt(cues)
    with pytest.raises(AppError):
        parse_srt("1\n00:00:02,000 --> 00:00:01,000\nbad")
    assert len(group_cues(cues, 2)) == 2


def test_json_reply_requires_actual_requested_shape():
    assert json_reply("Here is JSON: ```json\n{\"shots\": []}\n```") == {"shots": []}
    with pytest.raises(AppError, match="JSON"):
        json_reply("There is no JSON result")


@pytest.mark.asyncio
async def test_create_and_edit_persisted_inputs_with_frontend_views(system):
    studio, repo, providers, events = system
    d = await studio.create("srt", {"name": "Tên gốc", "srt": SRT, "settings": {"shot_sec": 2}})
    assert d["cues"] == 2 and len(d["cue_list"]) == 2
    assert d["shots"] == 2 and d["settings"]["shot_sec"] == 2
    changed = await studio.update("srt", d["id"], "settings", {"style_text": "Giữ màu gốc"})
    assert changed["settings"]["style_text"] == "Giữ màu gốc"
    assert changed["settings"]["shot_sec"] == 2
    assert repo.entity("srt", d["id"])["cues"][0]["text"] == "Xin chào"
    assert studio.list("srt")["projects"][0]["cues"] == 2


@pytest.mark.asyncio
async def test_srt_pipeline_outputs_only_after_provider_render_and_resumes(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture account", "enabled": 1, "created_at": 0})
    d = await studio.create("srt", {"name": "Fixture", "srt": SRT, "settings": {"shot_sec": 2}})
    await studio.run("srt", d["id"], "all")
    completed = await settled(studio, "srt", d["id"])
    assert completed["status"] == "done", completed["message"]
    assert completed["images"] == 2
    assert Path(completed["video_path"]).read_bytes() == b"explicit-render-fixture"
    # Initial subtitle offset and gaps stay represented in the resulting timeline.
    assert sum(providers.media.calls[-1][1]) == 5
    generated = len(providers.generated)
    await studio.run("srt", d["id"], "continue")
    await settled(studio, "srt", d["id"])
    assert len(providers.generated) == generated
    assert repo.all("SELECT id FROM merges")


@pytest.mark.asyncio
async def test_invalid_ai_result_is_error_not_fabricated_plan(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture account", "enabled": 1})
    d = await studio.create("srt", {"srt": SRT})
    providers.bad_result = True
    await studio.run("srt", d["id"], "plan")
    failed = await settled(studio, "srt", d["id"])
    assert failed["status"] == "error"
    assert not failed["characters"]
    assert not any(s.get("scene") for s in failed["shot_list"])
    assert "JSON" in failed["message"]


@pytest.mark.asyncio
async def test_cancel_before_worker_starts_releases_project_and_allows_retry(system):
    studio, repo, providers, events = system
    project = await studio.create("srt", {"name": "Immediate stop", "srt": SRT})
    await studio.run("srt", project["id"], "all")
    worker = studio.jobs[("srt", project["id"])]
    result = await studio.stop("srt", project["id"])
    assert worker.cancelled() and result["status"] == "stopped" and not result["busy"]
    assert not studio.jobs and not studio.cancels and not studio.live_runs
    assert not providers.generated and not providers.asked
    await studio.run("srt", project["id"], "all")
    await studio.stop("srt", project["id"])
    assert not studio.jobs


@pytest.mark.asyncio
async def test_cancel_during_generation_retains_plan_without_done(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture account", "enabled": 1})
    d = await studio.create("srt", {"srt": SRT})
    await studio.run("srt", d["id"], "plan")
    await settled(studio, "srt", d["id"])
    providers.block = asyncio.Event()
    await studio.run("srt", d["id"], "images")
    await asyncio.wait_for(providers.block.wait(), 2)
    assert studio.capacity()["running"] == {"image": 1, "video": 0, "accounts": 1}
    await studio.stop("srt", d["id"])
    stopped = studio.detail("srt", d["id"])
    assert stopped["status"] == "stopped" and not stopped["busy"]
    assert stopped["planned"] > 0 and stopped["images"] == 0
    assert not stopped["video_url"]
    assert studio.capacity()["running"]["image"] == 0 and not studio.active_media


@pytest.mark.asyncio
async def test_queue_remove_and_pause_do_not_delete_or_stop_project(system):
    studio, repo, providers, events = system
    a = await studio.create("film", {"name": "First", "settings": {"idea": "Một ý tưởng phim thật dài"}})
    b = await studio.create("film", {"name": "Second", "settings": {"idea": "Một ý tưởng phim khác"}})
    await studio.queue("film", {"action": "pause"})
    view = await studio.queue("film", {"action": "add", "ids": [a["id"], b["id"]]})
    assert view["paused"] and view["counts"]["waiting"] == 2
    await studio.queue("film", {"action": "remove", "id": view["items"][0]["id"]})
    assert studio.detail("film", a["id"])["status"] == "new"
    assert len((await studio.queue("film"))["items"]) == 1


@pytest.mark.asyncio
async def test_manual_series_outlines_still_receive_complete_validated_plan(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    d = await studio.create("series", {"settings": {"idea": "Một câu chuyện nhiều tập", "episodes": 2},
                                       "outlines": [{"summary": "Một gợi ý do user viết"}]})
    await studio.run("series", d["id"], "script")
    planned = await settled(studio, "series", d["id"])
    assert len(planned["episode_list"]) == 2 and planned["has_plan"]
    assert planned["status"] == "planned"


@pytest.mark.asyncio
async def test_dub_line_edits_preserve_other_languages(system):
    studio, repo, providers, events = system
    d = await studio.create("dub", {"path": "/fixture/video.mp4", "lines": [
        {"id": 1, "start": 0, "end": 2, "text": "Xin chào", "tr": {"en": "Hello", "fr": "Bonjour"}, "speaker": "a"}]})
    edited = await studio.update("dub", d["id"], "line", {"id": 1, "tr": {"en": "Hi"}, "speaker": "b"})
    assert edited["lines"][0]["tr"] == {"en": "Hi", "fr": "Bonjour"}
    assert edited["lines"][0]["speaker"] == "b"


@pytest.mark.asyncio
async def test_aff_creation_catalogs_and_uploaded_product_refs(system, tmp_path):
    studio, repo, providers, events = system
    opts = studio.list("aff")
    assert len(opts["aff_styles"]) == 13 and len(opts["langs"]) == 16
    assert {x["id"] for x in opts["hosts"]} == {"presenter", "voiceover", "silent"}
    photo = tmp_path / "actual-upload-fixture.png"
    photo.write_bytes(b"explicit-upload-fixture")
    d = await studio.create("aff", {"product": {"title": "Sản phẩm do user nhập", "description": "Chỉ có các thông tin này"}, "photos": [str(photo)]})
    assert d["settings"]["ratio"] == "9:16" and d["settings"]["mode"] == "film"
    assert d["photos"][0]["file"] == str(photo)
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    await studio.run("aff", d["id"], "script")
    planned = await settled(studio, "aff", d["id"])
    assert planned["shots"] > 0 and planned["planned"] == planned["shots"]
    await studio.run("aff", d["id"], "images")
    assert (await settled(studio, "aff", d["id"]))["images"] > 0
    assert str(photo) in providers.generated[0]["refs"]
    pasted = await studio.create("aff", {"pasted": json.dumps({"_": "musestudio-shopee", "kind": "page", "title": "Tên từ bookmarklet", "images": []})})
    assert pasted["has_product"] and pasted["product"]["title"] == "Tên từ bookmarklet"
    tour = await studio.create("aff", {"tour": {"title": "Tour Hà Nội", "itinerary": "Ngày 1: hồ Hoàn Kiếm"}})
    assert tour["product"]["kind"] == "tour" and "Ngày 1" in tour["product"]["description"]


@pytest.mark.asyncio
async def test_story_uses_actual_fixture_tts_durations_and_keeps_script(system):
    studio, repo, providers, events = system
    text = "Một câu chuyện tự viết.\nKết thúc giữ nguyên."
    d = await studio.create("srt", {"source_kind": "story", "settings": {"story_text": text}})
    await studio.run("srt", d["id"], "script")
    d = await settled(studio, "srt", d["id"])
    assert d["status"] == "scripted" and d["settings"]["source"] == "story"
    assert [(c["start"], c["end"]) for c in d["cue_list"]] == [(0, 2), (2, 4)]
    assert [c["text"] for c in d["cue_list"]] == text.splitlines()
    assert Path(d["settings"]["voice"]).is_file() and not providers.asked


@pytest.mark.asyncio
async def test_series_episode_projection_and_open_match_frontend(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    d = await studio.create("series", {"settings": {"idea": "Một bộ phim có hai tập", "episodes": 2}})
    await studio.run("series", d["id"], "script")
    d = await settled(studio, "series", d["id"])
    assert d["episodes"] == 2 and d["made"] == 0
    assert [e["n"] for e in d["episode_list"]] == [1, 2]
    opened = await studio.update("series", d["id"], "open", {"n": 2})
    assert opened["film_id"] == opened["id"]
    assert studio.detail("series", d["id"])["episode_list"][1]["film"]["id"] == opened["id"]


@pytest.mark.asyncio
async def test_selected_regeneration_and_ai_repair_do_actual_provider_work(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    d = await studio.create("srt", {"srt": SRT})
    for action in ["plan", "images"]:
        await studio.run("srt", d["id"], action)
        await settled(studio, "srt", d["id"])
    before = len(providers.generated)
    await studio.run("srt", d["id"], "images", only=[1])
    await settled(studio, "srt", d["id"])
    assert len(providers.generated) == before + 1
    await studio.run("srt", d["id"], "fix", only=[1])
    fixed = await settled(studio, "srt", d["id"])
    assert fixed["shot_list"][0]["scene"] == "Safe revised fixture scene"
    assert fixed["shot_list"][0]["scene_orig"] and "Revised fixture prompt" in providers.generated[-1]["prompt"]


@pytest.mark.asyncio
async def test_dub_cache_is_invalidated_by_translation_or_voice_edits(system, tmp_path):
    studio, repo, providers, events = system
    source = tmp_path / "input-fixture.mp4"
    source.write_bytes(b"explicit-video-fixture")
    d = await studio.create("dub", {"path": str(source), "lines": [{"id": 1, "start": 0, "end": 2, "text": "Xin chào", "speaker": "a", "tr": {"en": "Hello"}}]})
    await studio.run("dub", d["id"], "voice")
    assert (await settled(studio, "dub", d["id"]))["status"] == "voiced"
    assert providers.spoken[-1][1] == "fixture-en"
    first = len(providers.spoken)
    await studio.run("dub", d["id"], "voice")
    await settled(studio, "dub", d["id"])
    assert len(providers.spoken) == first
    await studio.update("dub", d["id"], "line", {"id": 1, "tr": {"en": "Good morning"}})
    await studio.run("dub", d["id"], "voice")
    await settled(studio, "dub", d["id"])
    assert len(providers.spoken) == first + 1
    await studio.update("dub", d["id"], "cast", {"lang": "en", "speaker": "a", "voice": "fixture-other"})
    await studio.run("dub", d["id"], "voice")
    await settled(studio, "dub", d["id"])
    assert providers.spoken[-1][1] == "fixture-other" and len(providers.spoken) == first + 2


@pytest.mark.asyncio
async def test_styles_uses_owned_download_16_frames_and_actual_sample_clip(system, monkeypatch):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    monkeypatch.setattr("gen_mstudio.studios.shutil.which", lambda name: "/fixture/" + name)
    d = await studio.create("styles", {"source": "https://www.youtube.com/watch?v=fixture", "name": "Phong cách thử"})
    d = await settled(studio, "styles", d["id"])
    assert d["status"] == "ready", d["message"]
    download = providers.media.commands[0]
    assert download[0] == "/fixture/yt-dlp" and download[-2:] == ["--", "https://www.youtube.com/watch?v=fixture"]
    assert "height<=480" in download[download.index("-f") + 1]
    assert len([args for args in providers.media.commands if "-frames:v" in args]) == 16
    assert any("libx264" in args for args in providers.media.commands)
    refs = providers.ask_refs[-1]
    assert len(refs) == 18 and refs[-1].endswith("sample_motion.mp4")
    assert all(Path(p).is_file() for p in refs)
    assert len(d["images"]) == 17 and d["images"][0].startswith("/files?p=")
    assert not list(Path(d["out_dir"]).glob("download-attempt-*"))
    project = await studio.create("film", {"settings": {"style": d["key"]}})
    await studio.delete("styles", d["id"])
    settings = studio.detail("film", project["id"])["settings"]
    assert studio._style(settings) == "Original visual fixture description"


@pytest.mark.asyncio
async def test_aff_without_key_releases_queue_slots_and_paste_resumes_matching_project(system, monkeypatch):
    studio, repo, providers, events = system
    opened = []
    monkeypatch.setattr("gen_mstudio.studios.webbrowser.open", lambda url, new=2: opened.append(url) or True)
    a = await studio.create("aff", {"settings": {"link": "https://shopee.vn/first-product-i.12.34?tracking=a"}})
    b = await studio.create("aff", {"settings": {"link": "https://shopee.vn/second-product-i.56.78"}})
    await studio.queue("aff", {"action": "add", "ids": [a["id"], b["id"]]})
    await studio.queue("aff", {"action": "parallel", "parallel": 1})
    await studio.start()
    try:
        for _ in range(50):
            view = await studio.queue("aff")
            if view["counts"]["need_input"] == 2:
                break
            await asyncio.sleep(.05)
        assert view["counts"]["need_input"] == 2 and view["counts"]["error"] == 0
        assert not studio.jobs and len(opened) == 2
        assert studio.detail("aff", a["id"])["status"] == "waiting_product"
        assert studio.detail("aff", a["id"])["run_stats"]["last"]["errors"] == 0
        await studio.queue("aff", {"action": "pause"})
        await studio.run("aff", a["id"], "product")
        await settled(studio, "aff", a["id"])
        assert len(opened) == 2  # Retry does not open duplicate browser windows.
        result = await studio.paste_any({"text": json.dumps({"_": "musestudio-shopee", "kind": "page", "title": "Sản phẩm thật", "images": [],
                                                              "url": "https://shopee.vn/another-slug-i.12.34?tracking=b"})})
        assert result["matched"] and result["project"]["id"] == a["id"]
        view = await studio.queue("aff")
        assert view["counts"]["waiting"] == 1 and view["counts"]["need_input"] == 1
        assert len(repo.entities("aff")) == 2
    finally:
        await studio.close()


@pytest.mark.asyncio
async def test_generation_capacity_bounds_concurrent_projects_and_cleans_waiters(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1, "img_threads": 1})
    repo.set_settings({"total_threads": 1})
    projects = [await studio.create("srt", {"srt": SRT}) for _ in range(2)]
    for project in projects:
        await studio.run("srt", project["id"], "plan")
        await settled(studio, "srt", project["id"])
    providers.block = asyncio.Event()
    for project in projects:
        await studio.run("srt", project["id"], "images")
    await asyncio.wait_for(providers.block.wait(), 2)
    await asyncio.sleep(.08)
    assert len(providers.generated) == 1 and studio.capacity()["running"]["image"] == 1
    await studio.stop("srt", projects[0]["id"])
    for _ in range(20):
        if len(providers.generated) == 2:
            break
        await asyncio.sleep(.01)
    assert len(providers.generated) == 2 and studio.capacity()["running"]["image"] == 1
    await studio.stop("srt", projects[1]["id"])
    assert not studio.active_media and not studio.jobs and not studio.live_runs


@pytest.mark.asyncio
async def test_character_prop_and_outfit_edits_keep_owning_reference_and_generation_inputs(system, tmp_path):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    files = []
    for name in ["hero", "key", "night-outfit"]:
        file = tmp_path / (name + ".png")
        file.write_bytes(b"explicit-upload-fixture")
        files.append(str(file))
    d = await studio.create("film", {"settings": {"idea": "Một nhân vật có chìa khóa"}})
    repo.save_entity("film", d["id"], bible={"summary": "Fixture", "characters": [{"id": "hero", "name": "Nhân vật", "look": "Blue clothes", "ref": files[0],
                        "outfits": [{"id": "night", "name": "Đồ đêm", "look": "Dark clothes"}]}], "props": [{"id": "key", "name": "Chìa khóa", "look": "Golden key"}]},
                     shots=[{"id": 1, "start": 0, "end": 2, "scene": "A person holds the key", "characters": ["hero"], "props": ["key"], "outfits": ["night"]}])
    await studio.update("film", d["id"], "character", {"id": "key", "ref": files[1]})
    await studio.update("film", d["id"], "character", {"id": "hero", "outfit": "night", "ref": files[2]})
    await studio.update("film", d["id"], "character", {"id": "narrator", "voice": "A low calm voice"})
    d = studio.detail("film", d["id"])
    assert d["characters"][0]["ref"] == files[0]
    assert d["characters"][0]["outfits"][0]["ref"] == files[2]
    assert d["props"][0]["ref"] == files[1] and d["narrator_voice"] == "A low calm voice"
    await studio.run("film", d["id"], "images")
    assert (await settled(studio, "film", d["id"]))["images"] == 1
    assert set(files).issubset(set(providers.generated[-1]["refs"]))


async def until(predicate):
    for _ in range(250):
        if predicate():
            return
        await asyncio.sleep(.01)
    assert predicate()


@pytest.mark.asyncio
async def test_auto_continue_durable_retries_clock_and_manual_stop(system):
    base, repo, providers, events = system
    now = [100.0]
    studio = StudioService(repo, base.paths, providers, lambda *args: None, clock=lambda: now[0], retry_delays=(2, 10, 30), supervisor_interval=.01)
    studio.quality = FixtureQuality()
    repo.set_settings({"auto_continue": True})
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    untouched = await studio.create("srt", {"srt": SRT})
    d = await studio.create("srt", {"srt": SRT})
    providers.bad_result = True
    await studio.start()
    try:
        await studio.run("srt", d["id"], "all")
        await settled(studio, "srt", d["id"])
        intent = studio.detail("srt", d["id"])["resume_intent"]
        assert intent["next_retry_at"] == 102 and intent["attempts"] == 1
        count = len(providers.asked)
        now[0] = 101
        await asyncio.sleep(.04)
        assert len(providers.asked) == count
        now[0] = 102
        await until(lambda: (studio.detail("srt", d["id"]).get("resume_intent") or {}).get("attempts") == 2)
        assert studio.detail("srt", d["id"])["resume_intent"]["next_retry_at"] == 112
        providers.bad_result = False
        now[0] = 112
        await until(lambda: studio.detail("srt", d["id"])["status"] == "done")
        await settled(studio, "srt", d["id"])
        assert studio.detail("srt", d["id"])["resume_intent"]["enabled"] is False
        assert studio.detail("srt", untouched["id"])["status"] == "new"
        stopped = await studio.create("srt", {"srt": SRT})
        providers.block = asyncio.Event()
        await studio.run("srt", stopped["id"], "all")
        await providers.block.wait()
        await studio.stop("srt", stopped["id"])
        now[0] = 9999
        await asyncio.sleep(.04)
        assert studio.detail("srt", stopped["id"])["resume_intent"]["phase"] == "manual_stop"
        assert ("srt", stopped["id"]) not in studio.jobs
    finally:
        await studio.close()
    assert studio.resume_task is None and not studio.jobs


@pytest.mark.asyncio
async def test_restart_recovers_only_explicit_interrupted_intent(system):
    studio, repo, providers, events = system
    studio.supervisor_interval = .01
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    repo.set_settings({"auto_continue": True})
    interrupted = await studio.create("srt", {"srt": SRT})
    manual = await studio.create("srt", {"srt": SRT})
    repo.save_entity("srt", interrupted["id"], status="images", resume_intent={"enabled": True, "phase": "running", "action": "continue"})
    await studio.stop("srt", manual["id"])
    await studio.start()
    try:
        await until(lambda: studio.detail("srt", interrupted["id"])["status"] == "done")
        assert studio.detail("srt", manual["id"])["status"] == "stopped"
        assert not studio.detail("srt", manual["id"])["resume_intent"]["enabled"]
    finally:
        await studio.close()


@pytest.mark.asyncio
async def test_auto_continue_rechecks_new_account_without_rerunning_manual_stops(system):
    studio, repo, providers, events = system
    studio.supervisor_interval = .01
    repo.set_settings({"auto_continue": True})
    d = await studio.create("srt", {"srt": SRT})
    await studio.run("srt", d["id"], "all")
    await settled(studio, "srt", d["id"])
    assert studio.detail("srt", d["id"])["resume_intent"]["phase"] == "waiting_account"
    await studio.start()
    try:
        await asyncio.sleep(.03)
        assert not providers.asked
        repo.insert("accounts", {"name": "New available fixture", "enabled": 1})
        await until(lambda: studio.detail("srt", d["id"])["status"] == "done")
    finally:
        await studio.close()


@pytest.mark.asyncio
async def test_parallel_plan_checkpoints_valid_batches_and_resumes_only_missing(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    original = providers.ask
    state = {"active": 0, "peak": 0, "fail": True, "batches": [], "bibles": 0}

    async def ask(account, text, refs=None, cancel=None):
        if "Create a single continuity bible" in text:
            state["bibles"] += 1
        if "Use the provided continuity bible unchanged" in text:
            data = json.loads(text.split("INPUT JSON:\n", 1)[1])
            ids = tuple(x["id"] for x in data["shots"])
            state["batches"].append(ids)
            state["active"] += 1
            state["peak"] = max(state["peak"], state["active"])
            try:
                await asyncio.sleep(.04 if 3 in ids else .01)
                if state["fail"] and 3 in ids:
                    raise AppError("Transient fixture batch failure", "upstream_timeout", 504)
                return await original(account, text, refs, cancel)
            finally:
                state["active"] -= 1
        return await original(account, text, refs, cancel)

    providers.ask = ask
    text = "\n\n".join(f"{n}\n00:00:{n*5:02},000 --> 00:00:{n*5+1:02},000\nCâu {n}" for n in range(1, 7))
    d = await studio.create("srt", {"srt": text, "settings": {"plan_threads": 3, "shot_sec": 2}})
    await studio.run("srt", d["id"], "plan")
    failed = await settled(studio, "srt", d["id"])
    assert failed["status"] == "error" and len(failed["planning_checkpoint"]["shots"]) == 4
    assert state["peak"] == 3 and state["active"] == 0 and not studio.active_asks
    state["fail"] = False
    await studio.run("srt", d["id"], "plan")
    planned = await settled(studio, "srt", d["id"])
    assert planned["status"] == "planned" and planned["planned"] == 6
    assert state["bibles"] == 1 and state["batches"].count((1, 2)) == 1 and state["batches"].count((5, 6)) == 1
    assert sorted(x for batch in state["batches"][3:] for x in batch) == [3, 4]


@pytest.mark.asyncio
async def test_large_audio_timeline_batches_local_spans_and_uses_actual_output_path(system, tmp_path):
    studio, repo, providers, events = system
    item = tmp_path / "tts.wav"
    item.write_bytes(b"explicit-audio-fixture")
    items = [{"file": str(item), "at": n * .1, "duration": .09} for n in range(129)]
    result = await studio._audio_timeline(items, tmp_path / "long.wav", duration=13, cancel=asyncio.Event())
    groups = providers.media.calls
    assert [len(group[0]) for group in groups] == [64, 64, 1, 3]
    assert groups[0][1] < 6.5 and groups[1][1] < 6.5 and groups[2][1] < .1
    assert Path(result["path"]).is_file() and not list(tmp_path.glob(".voice-timeline-*"))


@pytest.mark.asyncio
async def test_image_and_clip_face_evidence_remain_distinct_and_regeneration_clears_stale_qa(system, tmp_path):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    image, clip, ref = [tmp_path / name for name in ["image.png", "clip.mp4", "ref.png"]]
    for file in [image, clip, ref]:
        file.write_bytes(b"explicit-provider-fixture")
    class MeasuredFixtureQuality(FixtureQuality):
        async def compare_faces(self, reference, candidate, **kwargs):
            return {"status": "pass" if str(candidate).endswith(".mp4") else "fail", "similarity": .9 if str(candidate).endswith(".mp4") else .1, "issue": None if str(candidate).endswith(".mp4") else "face_drift"}
    studio.quality = MeasuredFixtureQuality()
    d = await studio.create("aff", {"product": {"title": "Fixture"}, "settings": {"voice_check": False, "auto_fix": False}})
    repo.save_entity("aff", d["id"], bible={"summary": "Fixture", "characters": [{"id": "host", "name": "Host", "look": "Fixture", "ref": str(ref)}]},
                     shots=[{"id": 1, "start": 0, "end": 2, "scene": "Fixture", "characters": ["host"], "image": str(image), "clip": str(clip), "outfit_bad": True}])
    await studio.run("aff", d["id"], "check")
    checked = await settled(studio, "aff", d["id"])
    shot = checked["shot_list"][0]
    assert shot["fqa"]["issue"] == "face_drift" and shot["clip_face_qa"]["status"] == "pass"
    await studio.update("aff", d["id"], "settings", {"face_check": False})
    await studio.run("aff", d["id"], "images", [1])
    regenerated = await settled(studio, "aff", d["id"])
    assert "fqa" not in regenerated["shot_list"][0] and "outfit_bad" not in regenerated["shot_list"][0]


@pytest.mark.asyncio
async def test_ask_propagates_script_model_across_api_external_and_cli_plugins(system, monkeypatch):
    studio, repo, providers, events = system
    calls = []

    async def fake_integration(service, action, payload):
        calls.append(("integration", service, payload.get("model")))
        return {"content": '{"ok": true}'}

    async def fake_ask_cli(engine, instruction, cancel, *, model_override=""):
        calls.append(("cli", engine, model_override))
        return '{"ok": true}'

    providers.integration = fake_integration
    monkeypatch.setattr(studio, "_ask_cli", fake_ask_cli)

    # 1. Built-in API engine uses explicit script_model
    api_row = {"settings": {"script_engine": "chatgpt_api", "script_model": "gpt-4.1"}}
    assert await studio._ask(api_row, "script", {"idea": "test"}, asyncio.Event()) == {"ok": True}
    assert calls[-1] == ("integration", "chatgpt_api", "gpt-4.1")

    # 2. External openai_compat plugin uses script_model override
    ext_dir = studio.paths["plugins"] / "my_llm"
    ext_dir.mkdir(parents=True, exist_ok=True)
    (ext_dir / "plugin.json").write_text(json.dumps({
        "id": "my_llm", "name": "My LLM", "kind": "openai_compat",
        "base_url": "https://example.com/v1", "default_model": "m-default", "models": ["m-default", "m-pro"]
    }), encoding="utf-8")
    ext_row = {"settings": {"script_engine": "plugin:my_llm", "script_model": "m-pro"}}
    assert await studio._ask(ext_row, "script", {"idea": "test"}, asyncio.Event()) == {"ok": True}
    assert calls[-1] == ("integration", "openai_compat", "m-pro")

    # 3. Built-in CLI/ACP engine passes model_override to _ask_cli
    cli_row = {"settings": {"script_engine": "codex", "script_model": "o4-mini"}}
    assert await studio._ask(cli_row, "script", {"idea": "test"}, asyncio.Event()) == {"ok": True}
    assert calls[-1] == ("cli", "codex", "o4-mini")

    # 4. Grok in CLI/ACP mode routes to _ask_cli with model_override
    repo.set_settings({"grok_mode": "acp_stdio", "grok_api_key": ""})
    grok_row = {"settings": {"script_engine": "grok", "script_model": "grok-3"}}
    assert await studio._ask(grok_row, "script", {"idea": "test"}, asyncio.Event()) == {"ok": True}
    assert calls[-1] == ("cli", "grok", "grok-3")


@pytest.mark.asyncio
async def test_story_voice_bare_filename_and_voice_action_runs_story_script(system):
    studio, repo, providers, events = system
    voice_path = studio.paths["audio"] / "narration-upload.mp3"
    voice_path.write_bytes(b"explicit-story-voice-fixture")
    transcribed = []

    async def fake_transcriber(media, quality, source, folder, *, language, model_dir, checkpoint, save_checkpoint, cancel):
        transcribed.append(str(source))
        return {
            "engine": "sherpa_zipformer_vi_int8",
            "language": language,
            "lines": [
                {"start": 0.0, "end": 2.0, "text": "Câu mở đầu"},
                {"start": 2.0, "end": 4.0, "text": "Câu kết thúc"},
            ],
        }

    studio.local_transcriber = fake_transcriber
    d = await studio.create("srt", {
        "source_kind": "story",
        "settings": {"story_voice": "narration-upload.mp3", "story_text": "Câu mở đầu\nCâu kết thúc"},
    })
    assert d["settings"]["story_voice"] == str(voice_path)

    # Simulate an existing DB row storing a bare filename before running action="voice".
    raw_settings = dict(repo.entity("srt", d["id"])["settings"])
    raw_settings["story_voice"] = "narration-upload.mp3"
    repo.save_entity("srt", d["id"], settings=raw_settings)

    await studio.run("srt", d["id"], "voice")
    result = await settled(studio, "srt", d["id"])
    assert result["status"] == "scripted", result["message"]
    assert result["cues"] == 2
    assert result["settings"]["voice"] == str(voice_path)
    assert result["voice_url"] == file_url(voice_path)
    assert transcribed == [str(voice_path)]

    # Text-only Phim ke chuyen triggered via action="voice" also routes to _story_script.
    d2 = await studio.create("srt", {
        "source_kind": "story",
        "settings": {"story_text": "Một câu chuyện tự viết.\nKết thúc giữ nguyên."},
    })
    await studio.run("srt", d2["id"], "voice")
    result2 = await settled(studio, "srt", d2["id"])
    assert result2["status"] == "scripted", result2["message"]
    assert result2["cues"] == 2
    assert Path(result2["settings"]["voice"]).is_file()


@pytest.mark.asyncio
async def test_bare_uploaded_logo_and_character_ref_resolve_and_preserve_in_refs(system):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    logo_path = studio.paths["refs"] / "brand-logo.png"
    char_ref_path = studio.paths["refs"] / "hero-ref.png"
    outfit_ref_path = studio.paths["refs"] / "hero-outfit.png"
    prop_ref_path = studio.paths["refs"] / "magic-sword.png"
    for p in (logo_path, char_ref_path, outfit_ref_path, prop_ref_path):
        p.write_bytes(b"explicit-upload-fixture")

    d = await studio.create("film", {"settings": {"idea": "Một câu chuyện kiểm tra ảnh tham chiếu"}})
    repo.save_entity(
        "film",
        d["id"],
        bible={
            "summary": "Fixture",
            "characters": [{
                "id": "hero", "name": "Hero", "look": "Blue coat",
                "outfits": [{"id": "armor", "name": "Giáp", "look": "Silver armor"}],
            }],
            "props": [{"id": "sword", "name": "Kiếm", "look": "Steel sword"}],
        },
        shots=[{"id": 1, "start": 0, "end": 2, "scene": "Hero holds sword", "characters": ["hero"], "props": ["sword"], "outfits": ["armor"]}],
    )

    await studio.update("film", d["id"], "logo", {"file": "brand-logo.png", "name": "brand-logo.png"})
    await studio.update("film", d["id"], "character", {"id": "hero", "file": "hero-ref.png"})
    await studio.update("film", d["id"], "character", {"id": "hero", "outfit": "armor", "ref": "hero-outfit.png"})
    await studio.update("film", d["id"], "character", {"id": "sword", "file": "magic-sword.png"})

    detail = studio.detail("film", d["id"])
    assert detail["settings"]["logo"] == str(logo_path)
    assert detail["logo_url"] == file_url(logo_path)
    assert detail["characters"][0]["ref"] == str(char_ref_path)
    assert detail["characters"][0]["ref_url"] == file_url(char_ref_path)
    assert detail["characters"][0]["outfits"][0]["ref"] == str(outfit_ref_path)
    assert detail["characters"][0]["outfits"][0]["ref_url"] == file_url(outfit_ref_path)
    assert detail["props"][0]["ref"] == str(prop_ref_path)
    assert detail["props"][0]["ref_url"] == file_url(prop_ref_path)

    # Also verify defensive resolution on bare filenames already persisted in DB before _refs().
    raw = repo.entity("film", d["id"])
    raw_settings = dict(raw["settings"])
    raw_settings["logo"] = "brand-logo.png"
    raw_bible = {
        "summary": "Fixture",
        "characters": [{
            "id": "hero", "name": "Hero", "look": "Blue coat", "ref": "hero-ref.png",
            "outfits": [{"id": "armor", "name": "Giáp", "look": "Silver armor", "ref": "hero-outfit.png"}],
        }],
        "props": [{"id": "sword", "name": "Kiếm", "look": "Steel sword", "ref": "magic-sword.png"}],
    }
    repo.save_entity("film", d["id"], settings=raw_settings, bible=raw_bible)

    defensive = studio.detail("film", d["id"])
    assert defensive["logo_url"] == file_url(logo_path)
    assert defensive["characters"][0]["ref_url"] == file_url(char_ref_path)

    await studio.run("film", d["id"], "refs")
    after_refs = await settled(studio, "film", d["id"])
    assert after_refs["status"] == "planned", after_refs["message"]
    assert providers.generated == []
    assert after_refs["characters"][0]["ref"] == str(char_ref_path)
    assert after_refs["characters"][0]["outfits"][0]["ref"] == str(outfit_ref_path)
    assert after_refs["props"][0]["ref"] == str(prop_ref_path)


@pytest.mark.asyncio
async def test_srt_updating_shot_sec_regroups_unstarted_shots(system):
    studio, repo, _, _ = system
    repo.insert("accounts", {"name": "Acc", "enabled": 1, "img_threads": 2, "vid_threads": 2, "cookie_status": "valid"})
    srt = (
        "1\n00:00:00,000 --> 00:00:02,000\nCâu một.\n\n"
        "2\n00:00:02,200 --> 00:00:04,500\nCâu hai.\n\n"
        "3\n00:00:05,000 --> 00:00:07,500\nCâu ba.\n"
    )
    d = await studio.create("srt", {"name": "ShotSec", "srt": srt, "settings": {"shot_sec": 2.0}})
    assert d["shots"] == 3
    updated = await studio.update("srt", d["id"], "settings", {"shot_sec": 10.0})
    assert updated["shots"] == 1
    # Once planned, changing shot_sec must not wipe planned scenes.
    await studio.run("srt", d["id"], "plan")
    planned = await settled(studio, "srt", d["id"])
    assert planned["planned"] == 1, planned["message"]
    after = await studio.update("srt", d["id"], "settings", {"shot_sec": 2.0})
    assert after["shots"] == 1 and after["planned"] == 1


@pytest.mark.asyncio
async def test_story_script_cues_strips_scene_headers_and_stage_directions(system):
    studio, _, providers, _ = system
    story_text = (
        "CẢNH 1\n"
        "(tiếng mưa rơi ngoài cửa sổ)\n"
        "Cảnh 1: Một chú mèo nhỏ ngồi bên cửa sổ ngắm mưa rơi.\n"
        "Cảnh 2: Ngoài trời nắng lên, chú mèo chạy ra sân chơi [vui vẻ].\n"
    )
    d = await studio.create("srt", {"name": "Story Clean", "source_kind": "story", "settings": {"story_text": story_text, "lang": "vi"}})
    started = await studio.run("srt", d["id"], "voice")
    assert started["status"] == "voicing"
    done = await settled(studio, "srt", d["id"])
    assert done["status"] == "scripted"
    texts = [c["text"] for c in done["cue_list"]]
    assert texts == [
        "Một chú mèo nhỏ ngồi bên cửa sổ ngắm mưa rơi.",
        "Ngoài trời nắng lên, chú mèo chạy ra sân chơi .",
    ] or texts == [
        "Một chú mèo nhỏ ngồi bên cửa sổ ngắm mưa rơi.",
        "Ngoài trời nắng lên, chú mèo chạy ra sân chơi.",
    ]
    assert all("CẢNH" not in t.upper() and "(" not in t and "[" not in t for t in texts)
    assert len(providers.spoken) == 2


@pytest.mark.asyncio
async def test_story_auto_voice_falls_back_when_first_voice_returns_404(system):
    studio, _, providers, _ = system

    async def fake_integration(service, action, payload):
        return {"voices": [
            {"id": "dead-voice-404", "name": "Dead Voice", "lang": "vi"},
            {"id": "working-voice-ok", "name": "Working Voice", "lang": "vi"},
        ]}

    orig_tts = providers.tts

    async def flaky_tts(text, voice, output, **kwargs):
        if voice == "dead-voice-404":
            raise AppError("Muse TTS trả lỗi HTTP 404", "muse_tts_http_error", 502)
        return await orig_tts(text, voice, output, **kwargs)

    providers.integration = fake_integration
    providers.tts = flaky_tts

    d = await studio.create("srt", {"name": "Fallback Voice", "source_kind": "story", "settings": {
        "story_text": "Một chú mèo nhỏ ngồi bên cửa sổ.\nNgoài trời nắng lên.",
        "lang": "vi",
    }})
    await studio.run("srt", d["id"], "voice")
    done = await settled(studio, "srt", d["id"])
    assert done["status"] == "scripted", done["message"]
    assert done["settings"]["narrator_voice"] == "working-voice-ok"
    assert done["settings"]["narrator_voice_name"] == "Working Voice"
    assert len(providers.spoken) == 2


@pytest.mark.asyncio
async def test_film_lines_count_partial_assets_status_and_dubtest_error_does_not_stick_dubbing(system):
    studio, repo, providers, _ = system
    repo.insert("accounts", {"name": "Acc", "enabled": 1, "img_threads": 2, "vid_threads": 2, "cookie_status": "valid"})
    d = await studio.create("film", {"name": "Film Reg", "settings": {"idea": "Một chú mèo nhỏ chạy ra sân chơi cùng chú chó vàng."}})
    await studio.run("film", d["id"], "script")
    planned = await settled(studio, "film", d["id"])
    assert isinstance(planned["lines"], int) and planned["lines"] >= 1

    # Generating only Shot #1 image must NOT mark multi-shot film as "ready"
    await studio.run("film", d["id"], "images", only=[1])
    after_one = await settled(studio, "film", d["id"])
    assert after_one["images"] == 1
    assert after_one["status"] == "planned"

    # Failing dubtest must NOT leave project stuck in status="dubbing"
    async def failing_tts(*args, **kwargs):
        raise AppError("Muse TTS trả lỗi HTTP 404", "muse_tts_http_error", 502)

    providers.tts = failing_tts
    with pytest.raises(AppError, match="404"):
        await studio.dubtest("film", d["id"], {"char": "narrator"})
    after_dubtest = studio.detail("film", d["id"])
    assert after_dubtest["status"] != "dubbing"


@pytest.mark.asyncio
async def test_cancellable_retrieves_task_exception_on_cancel():
    from gen_mstudio.providers import cancellable, pause

    cancel = asyncio.Event()

    async def worker():
        await pause(1.0, cancel)

    task = asyncio.create_task(cancellable(worker(), cancel))
    await asyncio.sleep(0.02)
    cancel.set()
    with pytest.raises(AppError, match="dừng"):
        await task


@pytest.mark.asyncio
async def test_aff_muse_voice_refs_camera_pose_and_prompts(system, tmp_path):
    studio, repo, providers, events = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    product_photo = tmp_path / "prod.png"
    host_photo = tmp_path / "host.png"
    bg_photo = tmp_path / "bg.png"
    for p in (product_photo, host_photo, bg_photo):
        p.write_bytes(b"png-fixture")

    d = await studio.create(
        "aff",
        {
            "product": {"title": "Máy ép chậm 200W", "description": "Ép kiệt bã, dễ vệ sinh", "price_min": 1290000},
            "photos": [str(product_photo)],
            "settings": {
                "aff_style": "review",
                "host": "presenter",
                "dub": True,
                "narrator_voice": "muse-vn-01",
                "narrator_voice_name": "Ngọc Linh",
                "pose": "sit",
                "host_ref": str(host_photo),
                "bg_ref": str(bg_photo),
                "voice_check": False,
                "face_check": False,
                "auto_fix": False,
            },
        },
    )
    assert d["dub_cast"]["host"]["voice"] == "muse-vn-01"
    assert d["dub_cast"]["host"]["name"] == "Ngọc Linh"
    assert d["host_ref_url"] and d["bg_ref_url"]
    assert any(m["id"] == "orbit" for m in d["camera_moves"])
    assert d["caption_text"]

    repo.save_entity(
        "aff",
        d["id"],
        bible={"summary": "Review máy ép chậm", "characters": [{"id": "host", "name": "Linh", "look": "Young Vietnamese woman", "ref": str(host_photo)}]},
        shots=[
            {
                "id": 1,
                "start": 0.0,
                "end": 3.5,
                "scene": "Host holding slow juicer on kitchen counter",
                "prompt": "Host holding slow juicer on kitchen counter",
                "motion": "gentle smile",
                "camera": "orbit",
                "characters": ["host"],
                "lines": [{"speaker": "host", "text": "Máy ép chậm này ép kiệt bã lắm nè"}],
                "dialogue": "Máy ép chậm này ép kiệt bã lắm nè",
            }
        ],
    )

    new_host_photo = tmp_path / "host-2.png"
    new_host_photo.write_bytes(b"png-fixture-2")
    updated = await studio.update("aff", d["id"], "settings", {"host_ref": str(new_host_photo)})
    assert updated["characters"][0]["ref"] == str(new_host_photo)

    await studio.run("aff", d["id"], "images")
    await settled(studio, "aff", d["id"])
    img_call = next(g for g in providers.generated if g["kind"] == "image")
    assert "Character pose: sitting comfortably" in img_call["prompt"]
    assert "Product fidelity:" in img_call["prompt"]
    assert str(product_photo) in img_call["refs"]
    assert str(bg_photo) in img_call["refs"]

    await studio.run("aff", d["id"], "clips")
    await settled(studio, "aff", d["id"])
    vid_call = next(g for g in providers.generated if g["kind"] == "video")
    assert "Camera move: smooth slow orbital" in vid_call["prompt"]
    assert "muse-vn-01" in vid_call["prompt"]
    assert "Spoken turns" in vid_call["prompt"]
    assert "Spoken dialogue" not in vid_call["prompt"]


@pytest.mark.asyncio
async def test_film_redraw_regenerates_image_and_clip_for_specified_shots_only(system, tmp_path):
    studio, repo, providers, _ = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    img1, img2 = tmp_path / "s1.png", tmp_path / "s2.png"
    clip1, clip2 = tmp_path / "s1.mp4", tmp_path / "s2.mp4"
    for p in (img1, img2, clip1, clip2):
        p.write_bytes(b"existing-asset")

    d = await studio.create("film", {"name": "Redraw Film", "settings": {"idea": "Một câu chuyện kiểm tra vẽ lại cảnh"}})
    repo.save_entity(
        "film",
        d["id"],
        bible={"summary": "Fixture", "characters": []},
        shots=[
            {"id": 1, "start": 0.0, "end": 3.0, "scene": "Shot one original", "image": str(img1), "clip": str(clip1)},
            {"id": 2, "start": 3.0, "end": 6.0, "scene": "Shot two untouched", "image": str(img2), "clip": str(clip2)},
        ],
    )

    started = await studio.run("film", d["id"], "redraw", only=[1])
    assert started["status"] == "images"
    done = await settled(studio, "film", d["id"])

    assert [g["kind"] for g in providers.generated] == ["image", "video"]
    assert "Shot one original" in providers.generated[0]["prompt"]
    assert "Shot one original" in providers.generated[1]["prompt"]
    assert done["shot_list"][0]["image"] != str(img1)
    assert done["shot_list"][0]["clip"] != str(clip1)
    assert done["shot_list"][1]["image"] == str(img2)
    assert done["shot_list"][1]["clip"] == str(clip2)


@pytest.mark.asyncio
async def test_film_detail_returns_camera_moves_hook_and_series_breadcrumb(system):
    studio, repo, _, _ = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})

    series = await studio.create("series", {"name": "Vòng Ngọc", "settings": {"idea": "Câu chuyện nhiều tập hấp dẫn", "episodes": 3}})
    await studio.run("series", series["id"], "script")
    series = await settled(studio, "series", series["id"])

    ep_film = await studio.update("series", series["id"], "open", {"n": 2})
    updated = await studio.update("film", ep_film["id"], "settings", {"hook": 4})

    assert updated["hook"] == 4
    cam_ids = {m["id"] for m in updated["camera_moves"]}
    assert {"static", "pan_r", "pan_l", "push", "pull", "orbit", "tilt", "handheld"}.issubset(cam_ids)
    assert updated["series"] == {
        "id": series["id"],
        "name": "Bộ phim thử",
        "episode": 2,
        "total": 3,
    }


@pytest.mark.asyncio
async def test_film_dub_preselected_narrator_voice_populates_cast_and_video_prompt(system, tmp_path):
    studio, repo, providers, _ = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})

    class FakeVoiceSvc:
        def get_voice(self, vid):
            if vid == "muse-narr-01":
                return {"id": vid, "name": "Minh Quang", "accent": "north", "tone": "warm", "gender": "male"}
            return None

    providers.muse_voices = FakeVoiceSvc()

    d = await studio.create(
        "film",
        {
            "name": "Narrated Film",
            "settings": {
                "idea": "Một câu chuyện thuyết minh hấp dẫn",
                "dub": True,
                "narrator": True,
                "narrator_voice": "muse-narr-01",
                "narrator_voice_name": "Minh Quang",
                "accent": "south",
            },
        },
    )
    assert d["dub_cast"]["narrator"]["voice"] == "muse-narr-01"
    assert d["dub_cast"]["narrator"]["name"] == "Minh Quang"
    assert d["dub_cast"]["narrator"]["accent"] == "north"
    assert d["dub_cast"]["narrator"]["manual"] is True

    img = tmp_path / "shot1.png"
    img.write_bytes(b"png-fixture")
    repo.save_entity(
        "film",
        d["id"],
        bible={"summary": "Fixture", "characters": [{"id": "hero", "name": "Nam", "look": "Young man", "gender": "male"}]},
        shots=[
            {
                "id": 1,
                "start": 0.0,
                "end": 4.0,
                "scene": "Wide street at dusk",
                "image": str(img),
                "lines": [
                    {"speaker": "narrator", "text": "Đêm ấy trời đổ mưa rất to."},
                    {"speaker": "hero", "text": "Mình phải đi ngay."},
                ],
            }
        ],
    )

    async def fake_voices(service, action, payload):
        return {
            "voices": [
                {"id": "v-north", "name": "Minh Hà Nội", "lang": "vi", "gender": "male", "accent": "Hà Nội"},
                {"id": "v-south", "name": "Hùng Sài Gòn", "lang": "vi", "gender": "male", "accent": "Sài Gòn"},
            ]
        }

    providers.integration = fake_voices
    casted = await studio.update("film", d["id"], "cast", {"auto": True})
    assert casted["dub_cast"]["narrator"]["voice"] == "muse-narr-01"
    assert casted["dub_cast"]["hero"]["voice"] == "v-south"

    await studio.run("film", d["id"], "clips")
    await settled(studio, "film", d["id"])
    vid_call = next(g for g in providers.generated if g["kind"] == "video")
    assert "muse-narr-01" in vid_call["prompt"]
    assert "Character voice IDs:" in vid_call["prompt"]


@pytest.mark.asyncio
async def test_film_assets_inject_type_face_camera_and_silent_audio_cue(system):
    studio, repo, providers, _ = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})

    d = await studio.create("film", {"name": "Prompt Cues", "settings": {"idea": "Phim kiểm tra góc máy và biểu cảm"}})
    repo.save_entity(
        "film",
        d["id"],
        bible={"summary": "Fixture", "characters": []},
        shots=[
            {
                "id": 1,
                "start": 0.0,
                "end": 3.0,
                "type": "reaction",
                "face": "wide-eyed shock, trembling lips",
                "camera": "push",
                "scene": "Listener reacts silently in dim hallway",
                "lines": [],
                "dialogue": "",
            },
            {
                "id": 2,
                "start": 3.0,
                "end": 6.0,
                "type": "single",
                "face": "determined gaze",
                "camera": "orbit",
                "scene": "Hero speaks firmly",
                "lines": [{"speaker": "hero", "text": "Chúng ta không quay lại."}],
                "dialogue": "Chúng ta không quay lại.",
            },
        ],
    )

    await studio.run("film", d["id"], "images")
    await settled(studio, "film", d["id"])
    img_calls = [g for g in providers.generated if g["kind"] == "image"]
    assert len(img_calls) == 2
    assert "Shot framing: close-up reaction shot" in img_calls[0]["prompt"]
    assert "Facial expression: wide-eyed shock, trembling lips" in img_calls[0]["prompt"]
    assert "Shot framing: medium close-up single shot" in img_calls[1]["prompt"]
    assert "Facial expression: determined gaze" in img_calls[1]["prompt"]

    await studio.run("film", d["id"], "clips")
    await settled(studio, "film", d["id"])
    vid_calls = [g for g in providers.generated if g["kind"] == "video"]
    assert len(vid_calls) == 2
    assert "Camera move: slow smooth camera push-in" in vid_calls[0]["prompt"]
    assert "Facial expression: wide-eyed shock, trembling lips" in vid_calls[0]["prompt"]
    assert "AUDIO: ambient sound only, no spoken dialogue or narration." in vid_calls[0]["prompt"]
    assert "Camera move: smooth cinematic orbital camera move" in vid_calls[1]["prompt"]
    assert "Facial expression: determined gaze" in vid_calls[1]["prompt"]
    assert "AUDIO: ambient sound only, no spoken dialogue or narration." not in vid_calls[1]["prompt"]


@pytest.mark.asyncio
async def test_film_auto_music_mode_generates_muse_music_during_pipeline(system, monkeypatch):
    studio, repo, providers, _ = system
    repo.insert("accounts", {"name": "Fixture", "enabled": 1})
    rendered = []

    async def fake_render(kind, sid, cancel):
        rendered.append((kind, sid))
        studio._save(kind, sid, status="done", progress=100, message="Hoàn thành")

    monkeypatch.setattr(studio, "_render", fake_render)

    d = await studio.create(
        "film",
        {
            "name": "Auto Music Film",
            "settings": {
                "idea": "Một câu chuyện ngắn có nhạc nền tự động",
                "music_mode": "auto",
                "voice_check": False,
                "face_check": False,
                "auto_fix": False,
            },
        },
    )
    await studio.run("film", d["id"], "all")
    completed = await settled(studio, "film", d["id"])

    assert completed["status"] == "done", completed["message"]
    assert rendered == [("film", d["id"])]
    audio_calls = [g for g in providers.generated if g["kind"] == "audio"]
    assert len(audio_calls) == 1
    assert completed["settings"].get("music")
    assert Path(completed["settings"]["music"]).is_file()


@pytest.mark.asyncio
async def test_film_shot_update_type_or_face_marks_image_and_clip_stale(system):
    studio, repo, _, _ = system
    d = await studio.create("film", {"name": "Stale Check", "settings": {"idea": "Kiểm tra đánh dấu vẽ lại shot"}})
    repo.save_entity(
        "film",
        d["id"],
        bible={"summary": "Fixture", "characters": []},
        shots=[
            {"id": 1, "start": 0.0, "end": 3.0, "scene": "Shot 1", "type": "establish", "face": "calm", "image_stale": False, "stale": False},
            {"id": 2, "start": 3.0, "end": 6.0, "scene": "Shot 2", "type": "single", "face": "calm", "image_stale": False, "stale": False},
        ],
    )

    after_type = await studio.update("film", d["id"], "shot", {"id": 1, "type": "reaction"})
    assert after_type["shot_list"][0]["image_stale"] is True
    assert after_type["shot_list"][0]["stale"] is True
    assert after_type["shot_list"][1]["image_stale"] is False
    assert after_type["shot_list"][1]["stale"] is False

    after_face = await studio.update("film", d["id"], "shot", {"id": 2, "face": "surprised"})
    assert after_face["shot_list"][1]["image_stale"] is True
    assert after_face["shot_list"][1]["stale"] is True







