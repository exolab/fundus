# PyInstaller spec for the Fundus desktop app (macOS .app and Windows folder build).
# Build from the repository root: uv run pyinstaller packaging/fundus.spec
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules

ROOT = Path(SPECPATH).parent
sys.path.insert(0, str(ROOT / "src"))
from fundus import __version__  # noqa: E402

UNUSED_OCR_ENGINES = ("pytorch", "paddle", "tensorrt", "openvino", "mnn")

datas = [
    (str(ROOT / "models" / "e5-small"), "models/e5-small"),
    (str(ROOT / "src" / "fundus" / "static"), "fundus/static"),
    (str(ROOT / "LICENSE"), "licenses"),
    (str(ROOT / "NOTICE"), "licenses"),
    (str(ROOT / "THIRD_PARTY_NOTICES.md"), "licenses"),
    (str(ROOT / "THIRD_PARTY_LICENSES.txt"), "licenses"),
]
datas += collect_data_files("rapidocr", excludes=["**/networks/**"])
datas += collect_data_files("reportlab")  # fallback fonts and encodings for PDF export
binaries = collect_dynamic_libs("sqlite_vec")
hiddenimports = collect_submodules(
    "rapidocr", filter=lambda name: not any(f".{engine}" in name for engine in UNUSED_OCR_ENGINES)
)
hiddenimports += ["pi_heif", "xlrd", "olefile", "striprtf.striprtf", "lxml.html"]

for required in ("models/e5-small/model.onnx", "src/fundus/static/index.html", "THIRD_PARTY_LICENSES.txt"):
    if not (ROOT / required).exists():
        raise SystemExit(
            f"missing {required}: run scripts/fetch_models.py, the frontend build and scripts/third_party_notices.py"
        )

a = Analysis(
    [str(ROOT / "packaging" / "fundus_entry.py")],
    pathex=[str(ROOT / "src")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=[
        "torch", "paddle", "tensorrt", "openvino", "MNN", "tensorflow", "matplotlib",
        "tkinter", "IPython", "pytest", "fpdf", "PyInstaller",
    ],
    noarchive=False,
)
pyz = PYZ(a.pure)

icon = str(ROOT / "packaging" / "icons" / ("icon.icns" if sys.platform == "darwin" else "icon.ico"))

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="Fundus",
    console=False,
    icon=icon,
    version=None,
)
coll = COLLECT(exe, a.binaries, a.datas, name="Fundus")

if sys.platform == "darwin":
    app = BUNDLE(
        coll,
        name="Fundus.app",
        icon=icon,
        bundle_identifier="io.github.exolab.fundus",
        version=__version__,
        info_plist={
            "CFBundleName": "Fundus",
            "CFBundleDisplayName": "Fundus",
            "CFBundleShortVersionString": __version__,
            "CFBundleVersion": __version__,
            "LSMinimumSystemVersion": "12.0",
            "LSApplicationCategoryType": "public.app-category.productivity",
            "NSHighResolutionCapable": True,
            "NSRequiresAquaSystemAppearance": False,
            "CFBundleDevelopmentRegion": "de",
            "CFBundleLocalizations": ["de", "en"],
        },
    )
