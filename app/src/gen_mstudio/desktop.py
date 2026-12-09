"""Chrome/Edge app window with an app-owned UI profile, like the shipped launcher."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import webbrowser


def browser_candidates():
    values = []
    if sys.platform == 'darwin':
        values.extend(Path('/Applications') / name / 'Contents/MacOS' / executable for name, executable in [
            ('Google Chrome.app', 'Google Chrome'), ('Microsoft Edge.app', 'Microsoft Edge'), ('Chromium.app', 'Chromium')])
    elif sys.platform == 'win32':
        for name in ['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA']:
            if os.environ.get(name):
                base = Path(os.environ[name])
                values.extend([base / 'Google/Chrome/Application/chrome.exe', base / 'Microsoft/Edge/Application/msedge.exe'])
    for name in ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'msedge']:
        executable = shutil.which(name)
        if executable:
            values.append(Path(executable))
    return list(dict.fromkeys(str(p) for p in values if p.is_file()))


class DesktopWindow:
    def __init__(self, data_dir):
        self.profile = Path(data_dir) / 'ui-window'
        self.process = None

    def open(self, url, *, browser_tab=False):
        candidates = browser_candidates()
        if browser_tab or not candidates:
            return {'mode': 'browser_tab', 'opened': bool(webbrowser.open(url))}
        self.profile.mkdir(exist_ok=True)
        try:
            self.process = subprocess.Popen([candidates[0], '--app=' + url, '--user-data-dir=' + str(self.profile),
                '--no-first-run', '--no-default-browser-check', '--window-size=1480,920'],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return {'mode': 'app_window', 'opened': True, 'browser': candidates[0]}
        except OSError:
            return {'mode': 'browser_tab', 'opened': bool(webbrowser.open(url))}

    def close(self):
        # Only this exact launched child is owned. Never search/kill a browser PID.
        process = self.process
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        self.process = None
