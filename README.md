# Gen-Mstudio

Ứng dụng desktop tạo và sản xuất ảnh/video AI bằng Python (Starlette + Playwright + FFmpeg) kết hợp extension Rust (`gen_mstudio_native` qua PyO3 cho render phụ đề đa luồng & DSP âm thanh), hỗ trợ quản lý đa tài khoản, hàng đợi tự động, lồng tiếng (Dub), kiểm tra chất lượng (QA), persistent ASR worker và tích hợp MCP Server (49 tools).

## Tính năng chính

- **Studio:** Quản lý dự án, batch prompt tạo ảnh/video, ảnh tham chiếu (refs), I2V/keyframe, nhạc nền, hàng đợi đa luồng, retry/dừng và lịch sử sử dụng.
- **Tài khoản & Proxy:** Import, quản lý profile trình duyệt riêng biệt, đăng nhập/OTP email có cấu hình, cookie, kiểm tra/gán proxy và giới hạn slot.
- **SRT / Story:** Parse phụ đề timestamp, chia cảnh, continuity bible, ảnh/clip, TTS, nhạc nền và xuất video qua FFmpeg.
- **Film / Series:** Viết kịch bản cảnh song song, checkpoint/resume, quản lý nhân vật/bối cảnh, shot, thoại/giọng, cold open, recap/teaser và hàng đợi.
- **Affiliate:** Tích hợp Shopee API (khi có key), quản lý sản phẩm, kịch bản/host, clip và hàng đợi.
- **Dub (Lồng tiếng):** ASR tiếng Việt cục bộ hoặc qua Muse, chỉnh sửa dòng thoại/người nói, dịch, TTS, tách nền và ghép tiếng theo timeline.
- **QA:** Kiểm tra khuôn mặt (YuNet/SFace), trang phục, giọng nói (WeSpeaker), kiểm thoại ASR và tự sửa theo giới hạn số take.
- **Styles & Thư viện:** Phân tích phong cách từ file/link video (`yt-dlp`), quản lý thư viện file thật, preview, ghép clip và hoàn thiện đầu ra (phụ đề Unicode, card, logo, ducking).
- **Codex & MCP Server:** Tích hợp Codex CLI lập kế hoạch và MCP Server (49 tools) qua JSON-RPC HTTP có bearer token.

## Yêu cầu hệ thống

- **Python 3.14**
- **Rust toolchain (`rustc`, `cargo`)** và **`maturin`** (để biên dịch extension `gen_mstudio_native`; trên Windows cần Visual Studio Build Tools C++)
- **Google Chrome** (mặc định) hoặc **Microsoft Edge**
- **FFmpeg** và **ffprobe** có trong `PATH`
- **yt-dlp** (tùy chọn, nếu tải video từ link nền tảng trong tab Styles)
- **Codex CLI** (tùy chọn, cho tab Codex)

## Cài đặt & chạy nhanh

### Windows

```bat
cd app
setup-windows.bat
run.bat
```

### macOS / Linux (dùng `uv`)

```bash
cd app
uv sync --locked
./run.command
```

Hoặc dùng `venv` + `pip`:

```bash
cd app
python3.14 -m venv .venv
.venv/bin/python -m pip install --require-hashes -r requirements.txt
.venv/bin/python -m pip install --no-deps -e .
.venv/bin/python -m gen_mstudio
```

### Biên dịch Rust Native Extension (`gen_mstudio_native`, bắt buộc)

Sau khi tạo `.venv` và cài gói Python, biên dịch extension Rust (render phụ đề PNG song song & DSP âm thanh) vào `.venv`:

- **Windows (PowerShell):**
  ```powershell
  cd app
  .\.venv\Scripts\python.exe -m pip install maturin
  $env:PYO3_USE_ABI3_FORWARD_COMPATIBILITY = "1"
  cd native\gen_mstudio_native
  ..\..\.venv\Scripts\maturin.exe develop --release
  ```
- **macOS / Linux:**
  ```bash
  cd app
  .venv/bin/python -m pip install maturin
  cd native/gen_mstudio_native
  PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1 ../../.venv/bin/maturin develop --release
  ```

### Tải model ONNX (QA / ASR)

Các file model ONNX dung lượng lớn không lưu trong Git. Sau khi clone, chạy lệnh sau trong thư mục `app/`:

- **Windows:** `.venv\Scripts\python.exe tools\install_models.py --install`
- **macOS / Linux:** `.venv/bin/python tools/install_models.py --install`

Script sẽ kiểm tra SHA-256 cho từng model.

## Cấu trúc thư mục

- `app/` — Mã nguồn chính (`src/gen_mstudio/`), Rust native extension (`native/gen_mstudio_native/`), giao diện web, tài nguyên, bộ kiểm thử (`tests/`) và script build/run. Xem chi tiết trong [app/README.md](app/README.md).
