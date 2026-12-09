"""Tests for local CLI discovery, config inspection, MCP linking, and PluginManager."""
import json
from pathlib import Path
import tomllib
from types import SimpleNamespace

from gen_mstudio import cli_discovery, plugins as plugins_mod
from gen_mstudio.automation import Automation
from gen_mstudio.config import defaults, paths
from gen_mstudio.operations import Operations
from gen_mstudio.plugins import PluginManager
from gen_mstudio.storage import Repository


def test_resolve_cli_finds_known_windows_locations(tmp_path):
    local_app = tmp_path / "AppData" / "Local"
    codex_exe = local_app / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe"
    grok_exe = tmp_path / ".grok" / "bin" / "grok.exe"
    agy_exe = local_app / "agy" / "bin" / "agy.exe"
    for p in (codex_exe, grok_exe, agy_exe):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("stub", encoding="utf-8")

    env = {"PATH": "", "LOCALAPPDATA": str(local_app), "APPDATA": str(tmp_path / "AppData" / "Roaming")}

    r_codex = cli_discovery.resolve_cli("codex", home=tmp_path, env=env, platform="win32")
    assert r_codex == {"executable": str(codex_exe), "source": "known_location"}

    r_grok = cli_discovery.resolve_cli("grok", home=tmp_path, env=env, platform="win32")
    assert r_grok == {"executable": str(grok_exe), "source": "known_location"}

    r_agy = cli_discovery.resolve_cli("antigravity_acp", home=tmp_path, env=env, platform="win32")
    assert r_agy == {"executable": str(agy_exe), "source": "known_location"}

    custom = tmp_path / "custom" / "my-codex.exe"
    custom.parent.mkdir(parents=True, exist_ok=True)
    custom.write_text("stub", encoding="utf-8")
    r_custom = cli_discovery.resolve_cli("codex", str(custom), home=tmp_path, env=env, platform="win32")
    assert r_custom == {"executable": str(custom), "source": "custom"}


def test_inspect_local_config_reads_metadata_without_leaking_secrets(tmp_path):
    # Codex
    codex_dir = tmp_path / ".codex"
    codex_dir.mkdir()
    (codex_dir / "config.toml").write_text(
        'model = "gpt-6-luna"\n\n[mcp_servers.gen-mstudio]\nurl = "http://127.0.0.1:8765/mcp"\n',
        encoding="utf-8",
    )
    (codex_dir / "auth.json").write_text('{"access_token": "SUPER_SECRET_TOKEN"}', encoding="utf-8")

    c_info = cli_discovery.inspect_local_config("codex", home=tmp_path, env={})
    assert c_info["authenticated"] is True
    assert c_info["detected_model"] == "gpt-6-luna"
    assert c_info["mcp_linked"] is True
    assert "SUPER_SECRET_TOKEN" not in json.dumps(c_info)

    # Grok
    grok_dir = tmp_path / ".grok"
    grok_dir.mkdir()
    (grok_dir / "config.toml").write_text('[cli]\nmodel = "grok-4"\n', encoding="utf-8")
    (grok_dir / "auth.json").write_text('{"token": "GROK_SECRET"}', encoding="utf-8")
    g_info = cli_discovery.inspect_local_config("grok", home=tmp_path, env={})
    assert g_info["authenticated"] is True
    assert g_info["detected_model"] == "grok-4"
    assert g_info["mcp_linked"] is False
    assert "GROK_SECRET" not in json.dumps(g_info)

    # Antigravity
    gem_dir = tmp_path / ".gemini"
    (gem_dir / "antigravity").mkdir(parents=True)
    (gem_dir / "oauth_creds.json").write_text('{"refresh_token": "OAUTH_SECRET"}', encoding="utf-8")
    a_info = cli_discovery.inspect_local_config("antigravity_acp", home=tmp_path, env={})
    assert a_info["authenticated"] is True
    assert a_info["mcp_linked"] is False
    assert "OAUTH_SECRET" not in json.dumps(a_info)


def test_link_mcp_config_preserves_existing_and_creates_backup(tmp_path):
    # Codex TOML
    codex_cfg = tmp_path / ".codex" / "config.toml"
    codex_cfg.parent.mkdir(parents=True)
    codex_cfg.write_text(
        'model = "gpt-6-luna"\n\n[mcp_servers.other]\nurl = "http://localhost:9999/mcp"\n',
        encoding="utf-8",
    )
    res = cli_discovery.link_mcp_config("codex", "http://127.0.0.1:8765/mcp", "tok-123", home=tmp_path)
    assert res["linked"] is True
    assert Path(res["backup_path"]).is_file()
    parsed = tomllib.loads(codex_cfg.read_text(encoding="utf-8"))
    assert parsed["model"] == "gpt-6-luna"
    assert parsed["mcp_servers"]["other"]["url"] == "http://localhost:9999/mcp"
    assert parsed["mcp_servers"]["gen-mstudio"]["url"] == "http://127.0.0.1:8765/mcp"
    assert parsed["mcp_servers"]["gen-mstudio"]["http_headers"]["Authorization"] == "Bearer tok-123"

    # Claude JSON
    claude_cfg = tmp_path / ".claude.json"
    claude_cfg.write_text(json.dumps({"mcpServers": {"keep": {"url": "http://x"}}}), encoding="utf-8")
    res_c = cli_discovery.link_mcp_config("claude_cli", "http://127.0.0.1:8765/mcp", "tok-456", home=tmp_path)
    assert res_c["linked"] is True
    parsed_c = json.loads(claude_cfg.read_text(encoding="utf-8"))
    assert "keep" in parsed_c["mcpServers"]
    assert parsed_c["mcpServers"]["gen-mstudio"]["headers"]["Authorization"] == "Bearer tok-456"

    # Antigravity JSON
    res_a = cli_discovery.link_mcp_config("antigravity_acp", "http://127.0.0.1:8765/mcp", "tok-789", home=tmp_path)
    assert res_a["linked"] is True
    ag_cfg = tmp_path / ".gemini" / "antigravity" / "mcp_config.json"
    parsed_a = json.loads(ag_cfg.read_text(encoding="utf-8"))
    assert parsed_a["mcpServers"]["gen-mstudio"]["serverUrl"] == "http://127.0.0.1:8765/mcp"


def test_plugin_manager_detects_all_four_agents(tmp_path, monkeypatch):
    folders = paths(tmp_path / "data")
    repo = Repository(folders["data"], defaults(folders))
    ctx = SimpleNamespace(paths=folders, repo=repo, bus=SimpleNamespace(emit=lambda *a: None, log=lambda *a: None))
    ctx.ops = Operations(ctx)
    pm = PluginManager(ctx)

    fake_exes = {
        "codex": str(tmp_path / "codex.exe"),
        "claude_cli": str(tmp_path / "claude.cmd"),
        "grok": str(tmp_path / "grok.exe"),
        "antigravity_acp": str(tmp_path / "agy.exe"),
    }
    monkeypatch.setattr(
        plugins_mod,
        "resolve_cli",
        lambda pid, custom="": {"executable": fake_exes.get(pid, ""), "source": "known_location"},
    )
    monkeypatch.setattr(
        plugins_mod,
        "inspect_local_config",
        lambda pid: {
            "config_file": f"/home/.{pid}/config",
            "auth_file": f"/home/.{pid}/auth.json",
            "authenticated": True,
            "detected_model": "gpt-6-luna" if pid == "codex" else "",
            "mcp_linked": False,
            "mcp_config_path": f"/home/.{pid}/mcp",
            "env_key_present": False,
        },
    )

    listing = pm.list_plugins()
    by_id = {p["id"]: p for p in listing["plugins"]}
    for pid in ("codex", "claude_cli", "grok", "antigravity_acp"):
        assert by_id[pid]["status"] == "ready", f"{pid} should be ready"
        assert by_id[pid]["config"]["executable"] == fake_exes[pid]
        assert by_id[pid]["config"]["authenticated"] is True

    # CLI/ACP plugins (including Grok in auto/CLI mode) are exposed in script_engines with ready=True
    se_by_pid = {s["plugin_id"]: s for s in listing["script_engines"]}
    for pid in ("codex", "claude_cli", "grok", "antigravity_acp"):
        assert pid in se_by_pid, f"{pid} should be exposed in script_engines"
        assert se_by_pid[pid]["ready"] is True
        assert "available_models" in se_by_pid[pid]
        assert "default_model" in se_by_pid[pid]
    assert se_by_pid["codex"]["default_model"] == "gpt-6-luna"

    # Switching Grok explicitly to API mode requires xAI API key until configured
    pm.configure("grok", {"mode": "api"})
    listing_api = pm.list_plugins()
    grok_se = next(s for s in listing_api["script_engines"] if s["plugin_id"] == "grok")
    assert grok_se["ready"] is False
    pm.configure("grok", {"key": "xai-test-key-123456"})
    listing2 = pm.list_plugins()
    grok_se2 = next(s for s in listing2["script_engines"] if s["plugin_id"] == "grok")
    assert grok_se2["ready"] is True


def test_extract_cli_plan_unwraps_json_envelopes():
    plan = {"title": "Test", "summary": "S", "shots": [{"prompt": "p", "duration": 5, "description": "d"}], "notes": []}
    wrapped = json.dumps({"session_id": "abc", "result": json.dumps(plan)})
    assert Automation._extract_cli_plan(wrapped) == plan
    direct = json.dumps(plan)
    assert Automation._extract_cli_plan(direct) == plan


def test_acp_stdio_probe_and_prompt_with_mock_server(tmp_path):
    import asyncio
    import sys
    from gen_mstudio.acp_client import probe_acp, run_acp_prompt

    mock_server = tmp_path / "mock_acp.py"
    mock_server.write_text(
        """
import json, sys
for raw in sys.stdin:
    msg = json.loads(raw)
    mid = msg.get("id")
    m = msg.get("method")
    if m == "initialize":
        resp = {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": 1,
            "agentInfo": {"name": "Mock ACP", "version": "1.0.0"},
            "agentCapabilities": {"mcpCapabilities": {"http": True}},
            "authMethods": [{"id": "oauth", "name": "Login"}],
        }}
        print(json.dumps(resp), flush=True)
    elif m == "session/new":
        resp = {"jsonrpc": "2.0", "id": mid, "result": {
            "sessionId": "sess-1",
            "configOptions": [{"id": "model", "currentValue": "m-fast", "options": [
                {"value": "m-fast", "name": "Fast"}, {"value": "m-pro", "name": "Pro"}
            ]}],
        }}
        print(json.dumps(resp), flush=True)
    elif m == "session/set_config_option":
        print(json.dumps({"jsonrpc": "2.0", "id": mid, "result": {"ok": True}}), flush=True)
    elif m == "session/prompt":
        # Send permission request to ensure client safely rejects without hanging
        print(json.dumps({"jsonrpc": "2.0", "id": 99, "method": "session/request_permission", "params": {
            "options": [{"optionId": "deny", "kind": "reject_once"}]
        }}), flush=True)
        perm_reply = json.loads(sys.stdin.readline())
        assert perm_reply["id"] == 99
        # Stream chunk
        chunk = {"jsonrpc": "2.0", "method": "session/update", "params": {
            "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": '{"title":"OK","summary":"S","shots":[{"prompt":"p","duration":5,"description":"d"}],"notes":[]}'}}
        }}
        print(json.dumps(chunk), flush=True)
        print(json.dumps({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": "end_turn"}}), flush=True)
""",
        encoding="utf-8",
    )

    async def _run():
        cmd = [sys.executable, str(mock_server)]
        p = await probe_acp(cmd, cwd=tmp_path, timeout=10.0)
        assert p["authenticated"] is True
        assert p["agent_name"] == "Mock ACP"
        assert p["current_model"] == "m-fast"
        assert len(p["models"]) == 2

        updates = []
        r = await run_acp_prompt(cmd, "hello", cwd=tmp_path, model="m-pro", on_update=updates.append, timeout=10.0)
        assert r["stop_reason"] == "end_turn"
        assert r["model"] == "m-pro"
        assert '"title":"OK"' in r["text"]
        assert len(updates) == 1

    asyncio.run(_run())


def test_discover_local_models_reads_codex_cache_and_claude_defaults(tmp_path):
    codex_dir = tmp_path / ".codex"
    codex_dir.mkdir()
    (codex_dir / "models_cache.json").write_text(
        json.dumps({
            "models": [
                {"slug": "gpt-6.2-sol", "display_name": "GPT-6.2-Sol", "visibility": "list"},
                {"slug": "gpt-hidden", "display_name": "Hidden", "visibility": "hide"},
                {"slug": "gpt-6-luna", "display_name": "GPT-6-Luna", "visibility": "list"},
            ]
        }),
        encoding="utf-8",
    )
    codex_models = cli_discovery.discover_local_models("codex", home=tmp_path, detected_model="gpt-6-luna")
    ids = [m["id"] for m in codex_models]
    assert "gpt-6.2-sol" in ids
    assert "gpt-6-luna" in ids
    assert "gpt-hidden" not in ids

    claude_models = cli_discovery.discover_local_models("claude_cli", home=tmp_path, detected_model="claude-custom")
    c_ids = [m["id"] for m in claude_models]
    assert c_ids[0] == "claude-custom"
    assert "claude-sonnet-4-5" in c_ids


