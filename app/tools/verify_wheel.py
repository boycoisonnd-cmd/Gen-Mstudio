"""Verify installed-layout wheel assets and real startup without remote services."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


root = Path(__file__).resolve().parents[1]
wheel = Path(sys.argv[1]) if len(sys.argv) > 1 else next((root / "dist").glob("*.whl"))
with tempfile.TemporaryDirectory(prefix="gen-mstudio-wheel-") as temporary:
    stage = Path(temporary)
    with zipfile.ZipFile(wheel) as archive:
        archive.extractall(stage / "package")
    code = '''import sys,json
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import httpx
async def blocked(*args, **kwargs):
    raise AssertionError("Unexpected outbound HTTP during local startup")
httpx.AsyncClient.send = blocked
from starlette.testclient import TestClient
import gen_mstudio
from gen_mstudio import config
from gen_mstudio.server import create_app
assert Path(gen_mstudio.__file__).is_relative_to(Path(sys.argv[1]))
with TestClient(create_app(sys.argv[2],testing=True)) as c:
    assert c.get('/').status_code == 200
    assert c.get('/api/state').json()['ok']
    assets = [p for p in config.WEB_DIR.iterdir() if p.is_file()]
    for p in assets:
        assert c.get('/static/'+p.name).content == p.read_bytes(), p.name
    assert len(assets) == 13
    assert len(config.load_resource('mcp-tools.json')['tools']) == 33
print(json.dumps({'installed_layout_import':True,'startup_and_shutdown':True,'static_assets':13,'mcp_tools':33,'outbound_http_blocked':True}))
'''
    result = subprocess.run([sys.executable, "-c", code, str(stage / "package"), str(stage / "data")],
                            cwd=stage, text=True, capture_output=True, timeout=30, check=True)
    report = {"wheel": wheel.name, "sha256": hashlib.sha256(wheel.read_bytes()).hexdigest(),
              "status": "pass", **json.loads(result.stdout)}
    target = root.parent / "verification" / "wheel-verification.json"
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False))
