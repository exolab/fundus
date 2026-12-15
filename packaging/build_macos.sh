#!/usr/bin/env bash
# Build dist/Fundus-<version>-macOS-<arch>.dmg on a Mac.
# Optional signing: MACOS_SIGN_IDENTITY="Developer ID Application: …" and, for notarization,
# MACOS_NOTARY_PROFILE=<profile stored with `xcrun notarytool store-credentials`>.
set -euo pipefail
cd "$(dirname "$0")/.."

node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' \
  || { echo "Node.js 22.13 or newer is required (found $(node --version)); e.g. brew install node" >&2; exit 1; }

uv sync --frozen
uv run python scripts/fetch_models.py
uv run python scripts/make_icon.py
(cd frontend && npm ci && npm run build)
uv run python scripts/third_party_notices.py  # full license texts bundled with the app
uv run pyinstaller --noconfirm --clean --distpath dist --workpath build packaging/fundus.spec

APP=dist/Fundus.app
if [[ -n "${MACOS_SIGN_IDENTITY:-}" ]]; then
  codesign --force --deep --options runtime --timestamp \
    --entitlements packaging/macos/entitlements.plist --sign "$MACOS_SIGN_IDENTITY" "$APP"
else
  codesign --force --deep --sign - "$APP"  # ad-hoc: runs here; other Macs need "Open Anyway" once
fi
codesign --verify --deep --strict "$APP"

VERSION=$(uv run python -c "import fundus; print(fundus.__version__)")
DMG="dist/Fundus-${VERSION}-macOS-$(uname -m).dmg"
STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG"
hdiutil create -volname Fundus -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
rm -rf "$STAGE"

if [[ -n "${MACOS_SIGN_IDENTITY:-}" ]]; then
  codesign --sign "$MACOS_SIGN_IDENTITY" --timestamp "$DMG"
fi
if [[ -n "${MACOS_NOTARY_PROFILE:-}" ]]; then
  xcrun notarytool submit "$DMG" --keychain-profile "$MACOS_NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
fi
echo "$DMG"
