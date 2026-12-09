"""Isolated native file/folder picker with single-flight coalescing and Windows topmost focus."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
import sys
import tempfile

from .errors import AppError

VIDEO_EXTENSIONS = ("*.mp4", "*.mov", "*.mkv", "*.webm", "*.avi", "*.m4v", "*.ts", "*.flv")


def worker_command(kind: str, title: str, result_path: Path) -> list[str]:
    args = ["--pick-dialog", kind, title, str(result_path)]
    if getattr(sys, "frozen", False):
        return [sys.executable, *args]
    return [sys.executable, "-m", "gen_mstudio", *args]


def has_interactive_windows_desktop() -> bool:
    """Return False when running in a non-interactive/service Win32 desktop with no visible windows."""
    if sys.platform != "win32":
        return True
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        user32.IsWindowVisible.argtypes = [wintypes.HWND]
        EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        found = False

        def cb(hwnd, _lparam):
            nonlocal found
            if user32.IsWindowVisible(hwnd):
                found = True
                return False
            return True

        user32.EnumWindows(EnumWindowsProc(cb), 0)
        return found
    except Exception:
        return True


def _set_dpi_aware() -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


def _force_foreground_hwnd(hwnd: int) -> None:
    if sys.platform != "win32" or not hwnd:
        return
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        user32.GetForegroundWindow.restype = wintypes.HWND
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
        user32.SetForegroundWindow.argtypes = [wintypes.HWND]
        user32.BringWindowToTop.argtypes = [wintypes.HWND]
        user32.SetWindowPos.argtypes = [
            wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint,
        ]

        HWND_TOPMOST = wintypes.HWND(-1)
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001
        SWP_SHOWWINDOW = 0x0040

        fg = user32.GetForegroundWindow()
        cur_tid = kernel32.GetCurrentThreadId()
        fg_pid = wintypes.DWORD()
        fg_tid = user32.GetWindowThreadProcessId(fg, ctypes.byref(fg_pid)) if fg else 0
        attached = False
        if fg_tid and fg_tid != cur_tid:
            attached = bool(user32.AttachThreadInput(fg_tid, cur_tid, True))
        try:
            user32.SetWindowPos(wintypes.HWND(hwnd), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
            user32.BringWindowToTop(wintypes.HWND(hwnd))
            user32.SetForegroundWindow(wintypes.HWND(hwnd))
        finally:
            if attached:
                user32.AttachThreadInput(fg_tid, cur_tid, False)
    except Exception:
        pass


def _child_and_self_pids(root_pid: int) -> set[int]:
    pids = {int(root_pid)}
    if sys.platform != "win32" or not root_pid:
        return pids
    try:
        import ctypes
        from ctypes import wintypes

        TH32CS_SNAPPROCESS = 0x00000002

        class PROCESSENTRY32W(ctypes.Structure):
            _fields_ = [
                ("dwSize", wintypes.DWORD),
                ("cntUsage", wintypes.DWORD),
                ("th32ProcessID", wintypes.DWORD),
                ("th32DefaultHeapID", ctypes.c_size_t),
                ("th32ModuleID", wintypes.DWORD),
                ("cntThreads", wintypes.DWORD),
                ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", ctypes.c_long),
                ("dwFlags", wintypes.DWORD),
                ("szExeFile", ctypes.c_wchar * 260),
            ]

        kernel32 = ctypes.windll.kernel32
        snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
        if snap == wintypes.HANDLE(-1).value:
            return pids
        try:
            entry = PROCESSENTRY32W()
            entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            children_map: dict[int, list[int]] = {}
            if kernel32.Process32FirstW(snap, ctypes.byref(entry)):
                while True:
                    children_map.setdefault(int(entry.th32ParentProcessID), []).append(int(entry.th32ProcessID))
                    if not kernel32.Process32NextW(snap, ctypes.byref(entry)):
                        break
            queue = [int(root_pid)]
            while queue:
                cur = queue.pop()
                for child in children_map.get(cur, ()):
                    if child not in pids:
                        pids.add(child)
                        queue.append(child)
        finally:
            kernel32.CloseHandle(snap)
    except Exception:
        pass
    return pids


def focus_process_windows(pid: int) -> bool:
    """Bring any visible dialog window owned by `pid` (or its child python process) back to the foreground."""
    if sys.platform != "win32" or not pid:
        return False
    try:
        import ctypes
        from ctypes import wintypes

        target_pids = _child_and_self_pids(pid)
        user32 = ctypes.windll.user32
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.IsWindowVisible.argtypes = [wintypes.HWND]
        user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        matched: list[int] = []

        def cb(hwnd, _lparam):
            owner_pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner_pid))
            if int(owner_pid.value) in target_pids and user32.IsWindowVisible(hwnd):
                matched.append(int(hwnd))
            return True

        user32.EnumWindows(EnumWindowsProc(cb), 0)
        SW_RESTORE = 9
        for hwnd in matched:
            user32.ShowWindow(wintypes.HWND(hwnd), SW_RESTORE)
            _force_foreground_hwnd(hwnd)
        return bool(matched)
    except Exception:
        return False


def _pick_with_tk(kind: str, title: str) -> str:
    import tkinter as tk
    from tkinter import filedialog

    window = tk.Tk()
    try:
        if sys.platform == "win32":
            # Keep a 1x1 transparent topmost owner HWND (not withdrawn) so Windows
            # places the modal IFileOpenDialog directly in front of the Chrome app window.
            window.overrideredirect(True)
            window.attributes("-topmost", True)
            try:
                window.attributes("-alpha", 0.0)
            except tk.TclError:
                pass
            sw = max(window.winfo_screenwidth(), 800)
            sh = max(window.winfo_screenheight(), 600)
            window.geometry(f"1x1+{sw // 3}+{sh // 4}")
            window.update()
            raw_hwnd = int(window.winfo_id())
            try:
                import ctypes
                from ctypes import wintypes
                ctypes.windll.user32.GetParent.argtypes = [wintypes.HWND]
                ctypes.windll.user32.GetParent.restype = wintypes.HWND
                parent_hwnd = ctypes.windll.user32.GetParent(wintypes.HWND(raw_hwnd))
                top_hwnd = int(parent_hwnd) if parent_hwnd else raw_hwnd
            except Exception:
                top_hwnd = raw_hwnd
            _force_foreground_hwnd(top_hwnd)
        else:
            window.withdraw()
            try:
                window.attributes("-topmost", True)
            except tk.TclError:
                pass
            window.update_idletasks()

        window.lift()
        window.focus_force()

        if kind == "folder":
            chosen = filedialog.askdirectory(parent=window, title=title)
        elif kind == "video":
            filetypes = [
                ("Video files", " ".join(VIDEO_EXTENSIONS)),
                ("All files", "*.*"),
            ]
            chosen = filedialog.askopenfilename(parent=window, title=title, filetypes=filetypes)
        else:
            chosen = filedialog.askopenfilename(parent=window, title=title)
        return str(chosen or "")
    finally:
        try:
            window.destroy()
        except Exception:
            pass


def _pick_windows_native(kind: str, title: str) -> str:
    """Zero-dependency Win32 fallback when Tcl/Tk is absent in a Python build."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    user32.CreateWindowExW.argtypes = [
        wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
    ]
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.DestroyWindow.argtypes = [wintypes.HWND]

    WS_EX_TOPMOST = 0x00000008
    WS_EX_TOOLWINDOW = 0x00000080
    WS_POPUP = 0x80000000
    owner = user32.CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TOOLWINDOW, "STATIC", "", WS_POPUP,
        200, 150, 1, 1, None, None, None, None,
    )
    try:
        if owner:
            _force_foreground_hwnd(int(owner))

        if kind == "folder":
            shell32 = ctypes.windll.shell32
            ole32 = ctypes.windll.ole32
            ole32.CoInitialize(None)
            try:
                class BROWSEINFOW(ctypes.Structure):
                    _fields_ = [
                        ("hwndOwner", wintypes.HWND),
                        ("pidlRoot", wintypes.LPVOID),
                        ("pszDisplayName", wintypes.LPWSTR),
                        ("lpszTitle", wintypes.LPCWSTR),
                        ("ulFlags", wintypes.UINT),
                        ("lpfn", wintypes.LPVOID),
                        ("lParam", wintypes.LPARAM),
                        ("iImage", ctypes.c_int),
                    ]

                display = ctypes.create_unicode_buffer(260)
                bi = BROWSEINFOW()
                bi.hwndOwner = owner
                bi.pszDisplayName = ctypes.cast(display, wintypes.LPWSTR)
                bi.lpszTitle = title
                bi.ulFlags = 0x00000001 | 0x00000040  # BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE
                shell32.SHBrowseForFolderW.argtypes = [ctypes.POINTER(BROWSEINFOW)]
                shell32.SHBrowseForFolderW.restype = wintypes.LPVOID
                shell32.SHGetPathFromIDListW.argtypes = [wintypes.LPVOID, wintypes.LPWSTR]
                shell32.SHGetPathFromIDListW.restype = wintypes.BOOL
                pidl = shell32.SHBrowseForFolderW(ctypes.byref(bi))
                if not pidl:
                    return ""
                try:
                    out = ctypes.create_unicode_buffer(32768)
                    if shell32.SHGetPathFromIDListW(pidl, out):
                        return out.value
                    return ""
                finally:
                    ole32.CoTaskMemFree(pidl)
            finally:
                ole32.CoUninitialize()

        class OPENFILENAMEW(ctypes.Structure):
            _fields_ = [
                ("lStructSize", wintypes.DWORD),
                ("hwndOwner", wintypes.HWND),
                ("hInstance", wintypes.HINSTANCE),
                ("lpstrFilter", wintypes.LPCWSTR),
                ("lpstrCustomFilter", wintypes.LPWSTR),
                ("nMaxCustFilter", wintypes.DWORD),
                ("nFilterIndex", wintypes.DWORD),
                ("lpstrFile", wintypes.LPWSTR),
                ("nMaxFile", wintypes.DWORD),
                ("lpstrFileTitle", wintypes.LPWSTR),
                ("nMaxFileTitle", wintypes.DWORD),
                ("lpstrInitialDir", wintypes.LPCWSTR),
                ("lpstrTitle", wintypes.LPCWSTR),
                ("Flags", wintypes.DWORD),
                ("nFileOffset", wintypes.WORD),
                ("nFileExtension", wintypes.WORD),
                ("lpstrDefExt", wintypes.LPCWSTR),
                ("lCustData", wintypes.LPARAM),
                ("lpfnHook", wintypes.LPVOID),
                ("lpTemplateName", wintypes.LPCWSTR),
                ("pvReserved", wintypes.LPVOID),
                ("dwReserved", wintypes.DWORD),
                ("FlagsEx", wintypes.DWORD),
            ]

        buf = ctypes.create_unicode_buffer(32768)
        ofn = OPENFILENAMEW()
        ofn.lStructSize = ctypes.sizeof(OPENFILENAMEW)
        ofn.hwndOwner = owner
        if kind == "video":
            video_glob = ";".join(VIDEO_EXTENSIONS)
            ofn.lpstrFilter = f"Video files ({video_glob})\0{video_glob}\0All files (*.*)\0*.*\0\0"
        else:
            ofn.lpstrFilter = "All files (*.*)\0*.*\0\0"
        ofn.nFilterIndex = 1
        ofn.lpstrFile = ctypes.cast(buf, wintypes.LPWSTR)
        ofn.nMaxFile = len(buf)
        ofn.lpstrTitle = title
        # OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR
        ofn.Flags = 0x00080000 | 0x00001000 | 0x00000800 | 0x00000008
        comdlg32 = ctypes.windll.comdlg32
        comdlg32.GetOpenFileNameW.argtypes = [ctypes.POINTER(OPENFILENAMEW)]
        comdlg32.GetOpenFileNameW.restype = wintypes.BOOL
        if comdlg32.GetOpenFileNameW(ctypes.byref(ofn)):
            return buf.value
        return ""
    finally:
        if owner:
            user32.DestroyWindow(owner)


def _worker(kind: str, title: str, result_path: str) -> None:
    """Entry point executed in a dedicated child process via `--pick-dialog`."""
    _set_dpi_aware()
    target = Path(result_path)
    payload: dict
    try:
        try:
            chosen = _pick_with_tk(kind, title)
        except Exception as tk_exc:
            if sys.platform == "win32":
                chosen = _pick_windows_native(kind, title)
            elif isinstance(tk_exc, ImportError):
                payload = {
                    "ok": False,
                    "error": "Python thiếu Tk file picker; nhập đường dẫn file trong trường nguồn",
                    "code": "file_picker_unavailable",
                }
                target.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
                return
            else:
                raise
        payload = {"ok": True, "path": str(chosen or "")}
    except Exception as exc:
        payload = {
            "ok": False,
            "error": f"Không mở được hộp thoại chọn file: {exc}",
            "code": "file_picker_failed",
        }
    target.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


async def _terminate_subprocess(proc: asyncio.subprocess.Process | None) -> None:
    if proc is None or proc.returncode is not None:
        return
    if sys.platform == "win32" and proc.pid:
        try:
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/F", "/T", "/PID", str(proc.pid),
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            await killer.wait()
        except Exception:
            pass
    if proc.returncode is None:
        try:
            proc.terminate()
        except ProcessLookupError:
            pass
    try:
        await asyncio.wait_for(proc.wait(), timeout=3.0)
    except Exception:
        pass


class FilePicker:
    """Async single-flight file/folder picker isolated from the server thread pool."""

    def __init__(self) -> None:
        self._active_task: asyncio.Task[str] | None = None
        self._active_mode: tuple[bool, bool] | None = None
        self._active_proc: asyncio.subprocess.Process | None = None
        self._waiters: int = 0

    async def close(self) -> None:
        proc = self._active_proc
        task = self._active_task
        await _terminate_subprocess(proc)
        if task is not None and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def pick(self, *, folder: bool = False, video: bool = False, title: str = "Chọn file") -> str:
        if sys.platform == "win32" and not has_interactive_windows_desktop():
            raise AppError(
                "Server đang chạy ở phiên nền không có giao diện hộp thoại Windows; chuyển sang chọn file trên trình duyệt",
                "file_picker_unavailable",
                503,
            )
        mode = (bool(folder), bool(video))
        if self._active_task is not None and not self._active_task.done():
            proc = self._active_proc
            if proc is not None and proc.pid:
                await asyncio.to_thread(focus_process_windows, proc.pid)
            if self._active_mode != mode:
                raise AppError(
                    "Đang có hộp thoại chọn file/thư mục khác đang mở — vui lòng hoàn tất hoặc đóng hộp thoại đó trước",
                    "picker_busy",
                    409,
                )
            task = self._active_task
        else:
            kind = "folder" if folder else ("video" if video else "file")
            loop = asyncio.get_running_loop()
            task = loop.create_task(self._run_subprocess(kind, title), name=f"file-picker-{kind}")
            self._active_task = task
            self._active_mode = mode

        self._waiters += 1
        try:
            return await asyncio.shield(task)
        finally:
            self._waiters = max(0, self._waiters - 1)
            if self._waiters == 0 and not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            if self._active_task is task and task.done():
                self._active_task = None
                self._active_mode = None

    async def _run_subprocess(self, kind: str, title: str) -> str:
        if sys.platform == "darwin":
            prompt = "choose folder" if kind == "folder" else "choose file"
            escaped_title = title.replace("\\", "\\\\").replace('"', '\\"')
            process = await asyncio.create_subprocess_exec(
                "osascript", "-e", f'POSIX path of ({prompt} with prompt "{escaped_title}")',
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
            self._active_proc = process
            try:
                out, _ = await process.communicate()
            except asyncio.CancelledError:
                if process.returncode is None:
                    process.terminate()
                    await process.wait()
                raise
            finally:
                if self._active_proc is process:
                    self._active_proc = None
            return out.decode("utf-8", errors="replace").strip() if process.returncode == 0 else ""

        with tempfile.TemporaryDirectory(prefix="genmstudio-pick-") as tmp_dir:
            result_path = Path(tmp_dir) / "result.json"
            cmd = worker_command(kind, title, result_path)
            process = await asyncio.create_subprocess_exec(
                *cmd,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            self._active_proc = process
            try:
                _, stderr = await process.communicate()
            except asyncio.CancelledError:
                await _terminate_subprocess(process)
                raise
            finally:
                if self._active_proc is process:
                    self._active_proc = None

            if result_path.is_file():
                data = json.loads(result_path.read_text(encoding="utf-8"))
                if not data.get("ok"):
                    raise AppError(
                        str(data.get("error") or "Không mở được hộp thoại chọn file"),
                        str(data.get("code") or "file_picker_failed"),
                        503,
                    )
                return str(data.get("path") or "").strip()

            if process.returncode != 0:
                detail = stderr.decode("utf-8", errors="replace").strip()
                raise AppError(
                    "Hộp thoại chọn file kết thúc bất thường" + (f": {detail[:200]}" if detail else ""),
                    "file_picker_failed",
                    503,
                )
            return ""
