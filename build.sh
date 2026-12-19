#!/usr/bin/env bash
# Сборка Onto на macOS: аналог build.bat. Кладет Onto.app и dmg в release/.
# Нужны Xcode Command Line Tools, Rust (rustup), Node.js и claude CLI.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v npm >/dev/null 2>&1; then
  echo "[onto] npm не найден. Установите Node.js и повторите." >&2
  exit 1
fi

# npm ci всегда: node_modules мог приехать с другой платформы, и нативные
# бинарники (tauri cli, esbuild) тогда не подойдут.
echo "[onto] Установка зависимостей..."
npm ci

echo "[onto] Сборка приложения, это может занять несколько минут..."
npm run tauri:build

BUNDLE_DIR="src-tauri/target/release/bundle"
if [ ! -d "$BUNDLE_DIR/macos/Onto.app" ]; then
  echo "[onto] Не найден $BUNDLE_DIR/macos/Onto.app" >&2
  exit 1
fi

mkdir -p release
rm -rf release/Onto.app
cp -R "$BUNDLE_DIR/macos/Onto.app" release/
shopt -s nullglob
dmgs=("$BUNDLE_DIR"/dmg/*.dmg)
if [ "${#dmgs[@]}" -gt 0 ]; then
  cp -f "${dmgs[@]}" release/
fi

echo "[onto] Готово: release/Onto.app и dmg в release/"
