from pathlib import Path
import subprocess
import sys

from gen_mstudio import desktop


def test_app_window_uses_own_profile_and_exact_argument_values(tmp_path, monkeypatch):
    calls = []
    class Child:
        def poll(self): return 0
    monkeypatch.setattr(desktop, 'browser_candidates', lambda: ['/chosen browser/Chrome'])
    monkeypatch.setattr(desktop.subprocess, 'Popen', lambda argv, **options: calls.append((argv, options)) or Child())
    window = desktop.DesktopWindow(tmp_path)
    value = window.open('http://127.0.0.1:8790/#session=owned')
    assert value['mode'] == 'app_window'
    args = calls[0][0]
    assert '--app=http://127.0.0.1:8790/#session=owned' in args
    assert '--user-data-dir=' + str(tmp_path/'ui-window') in args
    assert '--no-first-run' in args and window.profile.is_dir()
    window.close()


def test_desktop_close_waits_only_for_exact_owned_child(tmp_path):
    unrelated = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])
    owned = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])
    window = desktop.DesktopWindow(tmp_path)
    window.process = owned
    try:
        window.close()
        assert owned.poll() is not None and unrelated.poll() is None
        assert window.process is None
    finally:
        unrelated.terminate()
        unrelated.wait(timeout=5)
        if owned.poll() is None:
            owned.kill()
            owned.wait(timeout=5)


def test_missing_desktop_browser_falls_back_to_user_browser(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(desktop, 'browser_candidates', lambda: [])
    monkeypatch.setattr(desktop.webbrowser, 'open', lambda url: calls.append(url) or True)
    result = desktop.DesktopWindow(tmp_path).open('http://127.0.0.1:1234')
    assert result == {'mode': 'browser_tab', 'opened': True} and calls == ['http://127.0.0.1:1234']
