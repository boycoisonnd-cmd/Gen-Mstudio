#!/bin/zsh
set -e
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd -- "${0:A:h}"
if [[ -x .venv/bin/python ]]; then
  exec .venv/bin/python -m gen_mstudio "$@"
fi
if command -v uv >/dev/null 2>&1; then
  exec uv run python -m gen_mstudio "$@"
fi
echo 'Chạy setup trước: python3 -m venv .venv && .venv/bin/pip install -e .'
exit 1
