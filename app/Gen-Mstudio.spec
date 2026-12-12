# Build on the destination OS. No original executable/pyc/pyd is included.
import importlib.util
from pathlib import Path
import sys
from PyInstaller.utils.hooks import collect_data_files, collect_submodules, collect_dynamic_libs, copy_metadata

root = Path(SPECPATH)
if importlib.util.find_spec("gen_mstudio_native") is None:
    raise SystemExit(
        "ERROR: gen_mstudio_native Rust extension is required to build Gen-Mstudio.\n"
        "Build it first with:\n"
        "  PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1 maturin develop --release\n"
        "inside app/native/gen_mstudio_native."
    )
a = Analysis(
    [str(root / "tools/frozen_entry.py")],
    pathex=[str(root / "src")],
    datas=collect_data_files("gen_mstudio") + collect_data_files('sherpa_onnx')
          + sum([copy_metadata(name) for name in ['starlette','uvicorn','playwright','httpx']], []),
    hiddenimports=collect_submodules("uvicorn") + collect_submodules('gen_mstudio') + collect_submodules('sherpa_onnx') + ["PIL._tkinter_finder", "gen_mstudio_native"],
    binaries=collect_dynamic_libs('sherpa_onnx'), hookspath=[], runtime_hooks=[], excludes=["pytest"], noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="Gen-Mstudio",
          debug=False, strip=False, upx=False, console=False,
          icon=str(root / "src/gen_mstudio/resources/icon.ico"))
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="Gen-Mstudio")
if sys.platform == 'darwin':
    app = BUNDLE(coll, name='Gen-Mstudio.app', icon=str(root / 'src/gen_mstudio/resources/icon.ico'),
        bundle_identifier='local.genmstudio.app', info_plist={'CFBundleShortVersionString':'0.2.0',
        'NSHighResolutionCapable':True, 'LSUIElement':False})
