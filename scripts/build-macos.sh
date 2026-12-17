#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -f "$ROOT/macos/Assets/AppIcon.icns" ]]; then
  echo "==> Generating macOS app icon (AppIcon.icns)..."
  node scripts/generate-macos-icon.mjs
fi

echo "==> Building native TypeBridge macOS host (Release)..."
swift build --package-path "$ROOT/macos" -c release

BIN_PATH="$(swift build --package-path "$ROOT/macos" -c release --show-bin-path)/TypeBridge"
if [[ ! -x "$BIN_PATH" ]]; then
  echo "ERROR: Built TypeBridge binary not found at $BIN_PATH" >&2
  exit 1
fi

TEST_OUT="$ROOT/.local/macos-tests"
mkdir -p "$TEST_OUT"

echo "==> Checking parallel dictation and live audio isolation..."
swiftc -parse-as-library -o "$TEST_OUT/parallel-dictation" \
  "$ROOT/macos/Sources/TypeBridgeMac/MacDictationQueue.swift" \
  "$ROOT/macos/Tests/ParallelDictationTests.swift"
"$TEST_OUT/parallel-dictation"

echo "==> Running native macOS self-tests..."
node macos/Tests/runtime-self-test.mjs "$BIN_PATH" 0 "$TEST_OUT"
