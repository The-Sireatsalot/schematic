#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BUN="${FREEBUFF_BUN:-bun}"
NODE_DIR="$ROOT/.tools/node"
NODE_EXE="$NODE_DIR/node.exe"
NPM_CMD="$NODE_DIR/npm.cmd"

if [ ! -f "$NODE_EXE" ]; then
  echo "Local Node toolchain missing; downloading Node 22.23.5..."
  mkdir -p "$ROOT/.tools"
  curl -fL --retry 3 -o "$ROOT/.tools/node.zip" \
    https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip
  powershell.exe -NoProfile -Command \
    "Expand-Archive -Force '$ROOT/.tools/node.zip' '$ROOT/.tools'"
  rm -rf "$NODE_DIR"
  mv "$ROOT/.tools/node-v22.23.5-win-x64" "$NODE_DIR"
  rm -f "$ROOT/.tools/node.zip"
fi

export PATH="$NODE_DIR:$PATH"
export ELECTRON_CACHE="$ROOT/.cache/electron"
export ELECTRON_BUILDER_CACHE="$ROOT/.cache/electron-builder"
mkdir -p "$ELECTRON_CACHE" "$ELECTRON_BUILDER_CACHE"

echo "== Browser verification =="
"$BUN" run verify
"$BUN" run build

echo "== Desktop dependency install =="
if [ ! -d "$ROOT/desktop/node_modules/electron-builder" ]; then
  (cd "$ROOT/desktop" && "$NPM_CMD" install --no-audit --no-fund)
fi
if [ ! -f "$ROOT/desktop/node_modules/electron/dist/electron.exe" ]; then
  (cd "$ROOT/desktop" && node node_modules/electron/install.js)
fi

echo "== Renderer payload =="
rm -rf "$ROOT/desktop/app-dist"
cp -r "$ROOT/dist" "$ROOT/desktop/app-dist"

echo "== Hidden app:// smoke test =="
SMOKE_SHOT="$ROOT/tmp/desktop-smoke.png"
rm -f "$SMOKE_SHOT"
unset NODE_OPTIONS
SCHEMATIC_SMOKE=1 SCHEMATIC_SMOKE_SHOT="$SMOKE_SHOT" \
  "$ROOT/desktop/node_modules/electron/dist/electron.exe" "$ROOT/desktop"

echo "== NSIS installer =="
(cd "$ROOT/desktop" && "$NODE_EXE" node_modules/electron-builder/cli.js --win nsis --x64)

echo
echo "Installer: $ROOT/release/Schematic-Setup-0.1.0.exe"
