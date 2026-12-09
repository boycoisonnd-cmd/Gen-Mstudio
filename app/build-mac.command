#!/bin/zsh
set -e
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
cd -- "${0:A:h}"
if [[ ! -x .venv/bin/python ]]; then
  echo 'Cần tạo .venv và cài dependency project trước (xem README).'
  exit 1
fi
.venv/bin/python -m PyInstaller --noconfirm Gen-Mstudio.spec
echo 'Đã build dist/Gen-Mstudio.app; cần chạy kiểm tra trước khi bàn giao.'
