"""Required Rust native extension bridge for Gen-Mstudio."""
from __future__ import annotations

try:
    import gen_mstudio_native as _NATIVE  # type: ignore[import-not-found]
except ImportError as exc:
    raise ImportError(
        "gen_mstudio_native Rust extension is required but not installed. "
        "Build and install it by running `maturin develop --release` in "
        "`app/native/gen_mstudio_native` with `PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1`."
    ) from exc


def native():
    """Return the required gen_mstudio_native Rust extension module."""
    return _NATIVE
