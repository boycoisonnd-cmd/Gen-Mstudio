# Gen-Mstudio App

Ứng dụng desktop Python/PyInstaller với giao diện web HTML/CSS/JavaScript, backend Starlette, extension Rust (`gen_mstudio_native` qua PyO3) cho render phụ đề PNG đa luồng & DSP âm thanh, persistent ASR worker (Sherpa-ONNX) và Playwright điều khiển Chrome/Edge.

## Chạy ứng dụng

### Windows

```bat
setup-windows.bat
run.bat
```

### macOS / Linux

```bash
uv sync --locked
./run.command
```

Ứng dụng mở cửa sổ Chrome/Edge dạng app tại loopback (ưu tiên `http://127.0.0.1:8790`, tự chọn cổng trống nếu bận). Dữ liệu người dùng được lưu tại `~/.gen-mstudio`. Khi đóng giao diện, server sẽ tự tắt sau 20 giây nếu không còn tác vụ đang chạy và trình duyệt tài khoản đã đóng.

Các cờ khởi chạy hữu ích:

```bash
# Chạy không mở UI và giữ server sống
.venv/bin/python -m gen_mstudio --no-ui --keep-alive --port 8790

# Kiểm tra môi trường & phụ thuộc
.venv/bin/python -m gen_mstudio --doctor

# Chỉ định thư mục dữ liệu riêng
.venv/bin/python -m gen_mstudio --data-dir /path/to/data
```

Trên Windows, thay `.venv/bin/python` bằng `.venv\Scripts\python.exe` hoặc truyền cờ trực tiếp cho `run.bat`.

## Yêu cầu môi trường

- Python 3.14
- Rust toolchain (`rustc`, `cargo`) + `maturin` (bắt buộc để biên dịch `native/gen_mstudio_native`; trên Windows cần Visual Studio Build Tools C++)
- Google Chrome (mặc định) hoặc Microsoft Edge (`browser_channel=msedge` trong Cài đặt)
- FFmpeg & ffprobe trong `PATH`
- `yt-dlp` (tùy chọn, dùng cho link video)
- Codex CLI (tùy chọn, dùng cho tab Codex)

### Biên dịch Rust Native Extension (`gen_mstudio_native`)

```powershell
# Windows (PowerShell, chạy trong thư mục app/)
.\.venv\Scripts\python.exe -m pip install maturin
$env:PYO3_USE_ABI3_FORWARD_COMPATIBILITY = "1"
Push-Location native\gen_mstudio_native
..\..\.venv\Scripts\maturin.exe develop --release
Pop-Location
```

```bash
# macOS / Linux (chạy trong thư mục app/)
.venv/bin/python -m pip install maturin
(cd native/gen_mstudio_native && PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1 ../../.venv/bin/maturin develop --release)
```

### Tải model QA / ASR

```bash
# Kiểm tra trạng thái model
.venv/bin/python tools/install_models.py

# Tải và xác thực SHA-256
.venv/bin/python tools/install_models.py --install
```

## Các phân hệ chính

| Phân hệ | Mô tả |
|---|---|
| Studio | Dự án, batch prompt, ảnh/video, refs, I2V/keyframe, nhạc từng video, hàng đợi, giới hạn luồng, retry/dừng, lịch sử sử dụng |
| Tài khoản / Proxy | Import, sửa/xóa, profile riêng, đăng nhập/OTP email, cookie, quota, kiểm tra/gán proxy, idle-close/timed hold |
| SRT / Story | Parse timestamp, nhóm cảnh, continuity bible, refs nhân vật, ảnh/clip, TTS, nhạc, FFmpeg, export |
| Film / Series | Viết cảnh song song, checkpoint/resume, nhân vật/đồ vật, shot, ảnh/clip, thoại/giọng, cold open, recap/teaser và hàng chờ |
| Affiliate | Shopee API khi có key, nhập tay/bookmarklet, ảnh sản phẩm, host/kịch bản, clip, hàng chờ |
| Dub | ASR tiếng Việt cục bộ hoặc Muse, sửa dòng/người nói, dịch, chọn giọng/TTS, tách nền, ghép giọng và export |
| QA | YuNet/SFace cho khuôn mặt, so trang phục, WeSpeaker cho giọng, ASR kiểm thoại, tự sửa giới hạn take |
| Styles | Phân tích phong cách từ file/link video (`yt-dlp`), trích frame, contact sheet và tái sử dụng |
| Thư viện | Quản lý file thật, preview, tải/mở file, xóa an toàn, ghép clip |
| Market | Catalog, đăng nhập, thư viện đã mua, delivery và đẩy master prompt vào hàng đợi |
| Codex | Gọi Codex CLI lập kế hoạch theo schema, xem/duyệt, tạo tác vụ và phục hồi trạng thái |
| MCP Server | 49 tools qua JSON-RPC HTTP, bearer token, bật/tắt/đổi mã từ giao diện |

## Kiểm thử & Build

```bash
# Đồng bộ môi trường phát triển
uv sync --locked

# Chạy toàn bộ unit/integration tests
.venv/bin/python -m pytest -q

# Chạy E2E kiểm tra Rust native & live HTTP server
.venv/bin/python tools/e2e_verify_native.py
.venv/bin/python tools/e2e_live_http.py

# Benchmark Rust native (phụ đề & DSP)
.venv/bin/python tools/bench_native.py

# Build wheel
uv build --wheel
```

Build gói ứng dụng native (chạy trên đúng hệ điều hành đích):
- **Windows:** `build-windows.bat` (dùng `Gen-Mstudio.spec`)
- **macOS:** `./build-mac.command`
