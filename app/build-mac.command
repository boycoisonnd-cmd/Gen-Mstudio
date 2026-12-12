#!/bin/zsh
set -e
export PATH="$HOME/.cargo/bin:$PATH:/opt/homebrew/bin:/usr/local/bin"
cd -- "${0:A:h}"
if [[ ! -x .venv/bin/python ]]; then
  echo 'Cần tạo .venv và cài dependency project trước (xem README).'
  exit 1
fi
if command -v cargo >/dev/null 2>&1 && [[ -x .venv/bin/maturin ]] && [[ -f native/gen_mstudio_native/Cargo.toml ]]; then
  echo 'Đang build extension Rust bắt buộc gen_mstudio_native...'
  (
    export PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1
    cd native/gen_mstudio_native
    ../../.venv/bin/maturin develop --release
  )
fi
if ! .venv/bin/python -c "import gen_mstudio_native" >/dev/null 2>&1; then
  echo 'LỖI: Không thể import extension Rust bắt buộc gen_mstudio_native.'
  echo 'Cài Rust/cargo và maturin, sau đó chạy PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1 maturin develop --release trong app/native/gen_mstudio_native.'
  exit 1
fi
.venv/bin/python -m PyInstaller --noconfirm Gen-Mstudio.spec
echo 'Đã build dist/Gen-Mstudio.app; cần chạy kiểm tra trước khi bàn giao.'
