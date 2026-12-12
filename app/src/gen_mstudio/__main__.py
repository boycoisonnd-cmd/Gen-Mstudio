"""Local desktop/server entry point."""
import argparse
import json
import logging
import os
from pathlib import Path
import socket
import threading
import time
import urllib.request
import sys

import uvicorn

from .config import APP_NAME, VERSION, paths
from .desktop import DesktopWindow


def free_port(preferred):
    for port in [preferred, 0]:
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", port))
                return probe.getsockname()[1]
            except OSError:
                continue
    raise RuntimeError("Không tìm thấy cổng cục bộ khả dụng")


def existing_instance(root):
    p = root / "instance.json"
    try:
        value = json.loads(p.read_text())
        port = int(value["port"])
        if not 1 <= port <= 65535:
            return None
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=1) as response:
            data = json.load(response)
        if data.get("ok") and data.get("data", {}).get("name") == APP_NAME:
            return port
    except (OSError, ValueError, KeyError):
        return None
    return None


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == '--speech-worker':
        from .speechcheck import _worker
        if len(sys.argv) not in {4, 5}:
            raise SystemExit('Internal speech worker requires audio, models and optional result path')
        _worker(*sys.argv[2:])
        return
    if len(sys.argv) >= 2 and sys.argv[1] == '--speech-persistent-worker':
        from .speechcheck import _persistent_worker
        if len(sys.argv) != 3:
            raise SystemExit('Internal persistent speech worker requires models folder')
        _persistent_worker(sys.argv[2])
        return
    if len(sys.argv) >= 2 and sys.argv[1] == '--pick-dialog':
        from .file_picker import _worker as _pick_worker
        if len(sys.argv) != 5:
            raise SystemExit('Internal file picker worker requires kind, title and result path')
        _pick_worker(sys.argv[2], sys.argv[3], sys.argv[4])
        return
    parser = argparse.ArgumentParser(description="Gen-Mstudio — ứng dụng tạo ảnh và video cục bộ")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--no-ui", action="store_true")
    parser.add_argument("--browser-tab", action="store_true", help="Mở tab thường thay cửa sổ ứng dụng Chrome/Edge")
    parser.add_argument("--keep-alive", action="store_true", help="Giữ server khi đóng giao diện")
    parser.add_argument("--data-dir", type=Path)
    parser.add_argument("--doctor", action="store_true", help="Kiểm tra công cụ cục bộ, không đăng nhập hay gọi API")
    parser.add_argument('--doctor-output', type=Path, help='Ghi báo cáo kiểm tra vào file JSON được chỉ định')
    parser.add_argument("--version", action="version", version=VERSION)
    args = parser.parse_args()
    if sys.platform == 'darwin':
        os.environ['PATH'] = os.environ.get('PATH', '') + ':/opt/homebrew/bin:/usr/local/bin'
    if args.doctor:
        from .doctor import report
        result = json.dumps(report(), ensure_ascii=False, indent=2)
        if args.doctor_output:
            args.doctor_output.write_text(result, encoding='utf-8')
        else:
            print(result)
        return
    parser.error("Port phải từ 1 đến 65535") if not 1 <= args.port <= 65535 else None
    p = paths(args.data_dir)
    logging.basicConfig(filename=p["logs"] / "app.log", level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s", encoding="utf-8")
    old = existing_instance(p["data"])
    if old:
        url = f"http://127.0.0.1:{old}"
        if not args.no_ui:
            DesktopWindow(p['data']).open(url, browser_tab=args.browser_tab)
        print(url)
        return
    port = free_port(args.port)
    from .server import create_app
    app = create_app(args.data_dir)
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="info"))
    instance = p["data"] / "instance.json"
    window = DesktopWindow(p['data'])
    def open_when_ready():
        for _ in range(300):
            if server.started:
                tmp = instance.with_suffix(".tmp")
                tmp.write_text(json.dumps({"port": port, "version": VERSION, "data_dir": str(p["data"])}))
                tmp.replace(instance)
                if not args.no_ui:
                    window.open(f"http://127.0.0.1:{port}", browser_tab=args.browser_tab)
                if not args.no_ui and not args.keep_alive:
                    services = app.state.services
                    while not server.should_exit:
                        last = services.bus.last_client
                        busy = (services.engine.jobs or services.studios.jobs or services.workers
                                or services.providers.held_accounts)
                        if last is not None and not services.bus.subscribers and not busy and time.monotonic() - last > 20:
                            server.should_exit = True
                            break
                        time.sleep(0.5)
                return
            if server.should_exit:
                return
            time.sleep(0.1)
    thread = threading.Thread(target=open_when_ready, name="desktop-launcher", daemon=True)
    thread.start()
    print(f"Gen-Mstudio: http://127.0.0.1:{port}")
    print(f"Dữ liệu riêng: {p['data']}")
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        server.should_exit = True
        thread.join(timeout=2)
        window.close()
        try:
            if json.loads(instance.read_text()).get("port") == port:
                instance.unlink(missing_ok=True)
        except (OSError, ValueError):
            pass


if __name__ == "__main__":
    main()
