#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUTPUT=""
RELEASE_MODE=0
PREVIEW_MODE=0
ARCH_MODE="universal"
APP_NAME="TypeBridge"
EXECUTABLE="TypeBridge"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output)
      OUTPUT="$2"
      shift 2
      ;;
    --preview)
      PREVIEW_MODE=1
      shift
      ;;
    --release)
      RELEASE_MODE=1
      shift
      ;;
    --arch)
      ARCH_MODE="$2"
      shift 2
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "$PREVIEW_MODE" -eq 1 ]]; then
  if [[ "$RELEASE_MODE" -ne 0 || "$ARCH_MODE" != "universal" ]]; then
    echo "ERROR: A separate Preview must be a universal test build." >&2
    exit 1
  fi
  HEAD_SHA="$(git -C "$ROOT" rev-parse HEAD)"
  PREVIEW_STATUS="$(git -C "$ROOT" status --porcelain)"
  if [[ -n "$PREVIEW_STATUS" ]]; then
    echo "ERROR: Preview packaging requires a clean commit." >&2
    exit 1
  fi
  APP_NAME="TypeBridge Preview"
  EXECUTABLE="TypeBridgePreview"
  unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE_P12_BASE64 APPLE_CERTIFICATE_PASSWORD
  unset APPLE_API_KEY_P8_BASE64 APPLE_API_KEY_ID APPLE_API_ISSUER_ID APPLE_NOTARY_KEYCHAIN_PROFILE
fi

NOTARY_MODE=""
if [[ -n "${APPLE_API_KEY_P8_BASE64:-}" && -n "${APPLE_API_KEY_ID:-}" && -n "${APPLE_API_ISSUER_ID:-}" ]]; then
  NOTARY_MODE="api"
elif [[ -n "${APPLE_NOTARY_KEYCHAIN_PROFILE:-}" ]]; then
  NOTARY_MODE="profile"
fi
if [[ "$RELEASE_MODE" -eq 1 ]]; then
  if [[ -z "${APPLE_SIGNING_IDENTITY:-}" && ( -z "${APPLE_CERTIFICATE_P12_BASE64:-}" || -z "${APPLE_CERTIFICATE_PASSWORD:-}" ) ]]; then
    echo "ERROR: A Developer ID Application signing identity is required for a release." >&2
    exit 1
  fi
  if [[ -z "$NOTARY_MODE" ]]; then
    echo "ERROR: A notarytool keychain profile or App Store Connect API credential is required for a release." >&2
    exit 1
  fi
  git -C "$ROOT" fetch origin
  SYMREF="$(git -C "$ROOT" ls-remote --symref origin HEAD | head -n 1)"
  PRIMARY="$(echo "$SYMREF" | sed -n 's|^ref: refs/heads/\([^[:space:]]*\)[[:space:]]*HEAD$|\1|p')"
  BRANCH="$(git -C "$ROOT" branch --show-current)"
  HEAD_SHA="$(git -C "$ROOT" rev-parse HEAD)"
  REMOTE_SHA="$(git -C "$ROOT" rev-parse "origin/$PRIMARY")"
  DIRTY_COUNT="$(git -C "$ROOT" status --porcelain | wc -l | tr -d ' ')"
  if [[ -z "$PRIMARY" || "$BRANCH" != "$PRIMARY" || "$HEAD_SHA" != "$REMOTE_SHA" || "$DIRTY_COUNT" != "0" ]]; then
    echo "ERROR: Release packaging requires the clean, current, merged primary branch." >&2
    exit 1
  fi
fi

if [[ -z "$OUTPUT" ]]; then
  OUTPUT="$ROOT/.local/package-macos-$(date +%Y%m%d-%H%M%S)"
fi

if [[ -e "$OUTPUT" ]]; then
  echo "ERROR: Use a new output directory. Packaging never clears an existing directory: $OUTPUT" >&2
  exit 1
fi
mkdir -p "$OUTPUT"

if [[ "$PREVIEW_MODE" -eq 0 ]]; then
  # Secrets belong in a new owner-only directory outside the artifacts.
  SIGNING_DIR="$(mktemp -d /private/tmp/typebridge-signing.XXXXXXXX)"
  TEMP_KEYCHAIN="$SIGNING_DIR/signing.keychain-db"
  cleanup_signing_secrets() {
    if [[ -f "$TEMP_KEYCHAIN" ]]; then security delete-keychain "$TEMP_KEYCHAIN" >/dev/null 2>&1 || true; fi
    rm -rf "$SIGNING_DIR"
  }
  trap cleanup_signing_secrets EXIT
fi
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

VERSION="$(node -p "JSON.parse(require('fs').readFileSync('$ROOT/package.json', 'utf8')).version")"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "ERROR: A numeric release version is required (got '$VERSION')" >&2
  exit 1
fi

ICON_PATH="$ROOT/macos/Assets/AppIcon.icns"
if [[ ! -f "$ICON_PATH" ]]; then
  node "$ROOT/scripts/generate-macos-icon.mjs"
fi

echo "==> Compiling TypeBridge macOS executable ($ARCH_MODE)..."
if [[ "$ARCH_MODE" == "universal" ]]; then
  swift build --package-path "$ROOT/macos" -c release --arch arm64 --arch x86_64
  BUILT_BIN="$(swift build --package-path "$ROOT/macos" -c release --arch arm64 --arch x86_64 --show-bin-path)/TypeBridge"
else
  swift build --package-path "$ROOT/macos" -c release
  BUILT_BIN="$(swift build --package-path "$ROOT/macos" -c release --show-bin-path)/TypeBridge"
fi

if [[ ! -x "$BUILT_BIN" ]]; then
  echo "ERROR: Compiled binary missing at $BUILT_BIN" >&2
  exit 1
fi

APP_BUNDLE="$OUTPUT/$APP_NAME.app"
CONTENTS="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RESOURCES_DIR="$CONTENTS/Resources"
APP_PAYLOAD="$RESOURCES_DIR/app"
RUNTIME_DIR="$APP_PAYLOAD/runtime"

mkdir -p "$MACOS_DIR" "$RESOURCES_DIR" "$RUNTIME_DIR"
cp "$BUILT_BIN" "$MACOS_DIR/$EXECUTABLE"
chmod 755 "$MACOS_DIR/$EXECUTABLE"
cp "$ICON_PATH" "$RESOURCES_DIR/AppIcon.icns"

sed "s/__VERSION__/$VERSION/g" "$ROOT/macos/Info.plist.template" > "$CONTENTS/Info.plist"
if [[ "$PREVIEW_MODE" -eq 1 ]]; then
  plutil -replace CFBundleDisplayName -string "$APP_NAME" "$CONTENTS/Info.plist"
  plutil -replace CFBundleName -string "$APP_NAME" "$CONTENTS/Info.plist"
  plutil -replace CFBundleIdentifier -string app.typebridge.macos.preview "$CONTENTS/Info.plist"
  plutil -replace CFBundleExecutable -string "$EXECUTABLE" "$CONTENTS/Info.plist"
  plutil -remove CFBundleURLTypes "$CONTENTS/Info.plist"
fi

if [[ "$RELEASE_MODE" -eq 1 ]]; then
  git -C "$ROOT" archive "$HEAD_SHA" -- server web licenses package.json LICENSE docs/DESKTOP.md | tar -x -C "$APP_PAYLOAD"
  mv "$APP_PAYLOAD/docs/DESKTOP.md" "$APP_PAYLOAD/README.md"
  rmdir "$APP_PAYLOAD/docs"
else
  # Preview current tracked edits; keep ignored and private local files out of packages.
  git -C "$ROOT" ls-files -z -- server web licenses package.json LICENSE docs/DESKTOP.md |
    while IFS= read -r -d '' item; do
      [[ -f "$ROOT/$item" && ! -L "$ROOT/$item" ]] || { echo "Missing or unsupported preview source" >&2; exit 1; }
      destination="$APP_PAYLOAD/$item"
      if [[ "$item" == docs/DESKTOP.md ]]; then destination="$APP_PAYLOAD/README.md"; fi
      mkdir -p "$(dirname "$destination")"
      cp "$ROOT/$item" "$destination"
    done
fi

NODE_VERSION="24.22.2"
NODE_BASE="https://nodejs.org/dist/v$NODE_VERSION"
NODE_DL="$OUTPUT/node-download"
mkdir -p "$NODE_DL"

echo "==> Downloading and verifying official Node.js v$NODE_VERSION runtime..."
curl -fsSL "$NODE_BASE/SHASUMS256.txt" -o "$NODE_DL/SHASUMS256.txt"

fetch_and_verify_node() {
  local arch_tag="$1"
  local tar_name="node-v$NODE_VERSION-darwin-$arch_tag.tar.gz"
  local expected
  expected="$(awk -v f="  $tar_name" '$0 ~ f"$" { print $1 }' "$NODE_DL/SHASUMS256.txt")"
  if [[ ! "$expected" =~ ^[a-f0-9]{64}$ ]]; then
    echo "ERROR: Official Node checksum unavailable for $tar_name" >&2
    exit 1
  fi
  curl -fsSL "$NODE_BASE/$tar_name" -o "$NODE_DL/$tar_name"
  local actual
  actual="$(shasum -a 256 "$NODE_DL/$tar_name" | awk '{ print $1 }')"
  if [[ "$actual" != "$expected" ]]; then
    echo "ERROR: Node checksum mismatch for $tar_name ($actual != $expected)" >&2
    exit 1
  fi
  tar -xzf "$NODE_DL/$tar_name" -C "$NODE_DL"
}

if [[ "$ARCH_MODE" == "universal" ]]; then
  fetch_and_verify_node "arm64"
  fetch_and_verify_node "x64"
  lipo -create \
    "$NODE_DL/node-v$NODE_VERSION-darwin-arm64/bin/node" \
    "$NODE_DL/node-v$NODE_VERSION-darwin-x64/bin/node" \
    -output "$RUNTIME_DIR/node"
  cp "$NODE_DL/node-v$NODE_VERSION-darwin-arm64/LICENSE" "$RUNTIME_DIR/LICENSE"
else
  HOST_ARCH="$(uname -m)"
  if [[ "$HOST_ARCH" == "arm64" ]]; then
    fetch_and_verify_node "arm64"
    cp "$NODE_DL/node-v$NODE_VERSION-darwin-arm64/bin/node" "$RUNTIME_DIR/node"
    cp "$NODE_DL/node-v$NODE_VERSION-darwin-arm64/LICENSE" "$RUNTIME_DIR/LICENSE"
  else
    fetch_and_verify_node "x64"
    cp "$NODE_DL/node-v$NODE_VERSION-darwin-x64/bin/node" "$RUNTIME_DIR/node"
    cp "$NODE_DL/node-v$NODE_VERSION-darwin-x64/LICENSE" "$RUNTIME_DIR/LICENSE"
  fi
fi
chmod 755 "$RUNTIME_DIR/node"
if [[ "$PREVIEW_MODE" -eq 0 ]]; then rm -rf "$NODE_DL"; fi

COMMIT_SHA="$(git -C "$ROOT" rev-parse HEAD)"
DIRTY_NOW="$(git -C "$ROOT" status --porcelain | wc -l | tr -d ' ')"
IS_DIRTY="false"
if [[ "$DIRTY_NOW" != "0" ]]; then
  IS_DIRTY="true"
fi
if [[ ( "$RELEASE_MODE" -eq 1 || "$PREVIEW_MODE" -eq 1 ) && ( "$IS_DIRTY" == "true" || "$COMMIT_SHA" != "$HEAD_SHA" ) ]]; then
  echo "ERROR: Source changed during packaging." >&2
  exit 1
fi

SIGN_IDENTITY="${APPLE_SIGNING_IDENTITY:-}"
SIGN_OPTIONS=()
if [[ -n "${APPLE_CERTIFICATE_P12_BASE64:-}" && -n "${APPLE_CERTIFICATE_PASSWORD:-}" ]]; then
  echo "==> Importing Apple Developer ID certificate into ephemeral build keychain..."
  CERT_P12="$SIGNING_DIR/build-cert.p12"
  printf '%s' "$APPLE_CERTIFICATE_P12_BASE64" | base64 --decode > "$CERT_P12"
  KC_PASS="$(head -c 24 /dev/urandom | base64)"
  security create-keychain -p "$KC_PASS" "$TEMP_KEYCHAIN"
  security set-keychain-settings -lut 21600 "$TEMP_KEYCHAIN"
  security unlock-keychain -p "$KC_PASS" "$TEMP_KEYCHAIN"
  for ca_url in "https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer" "https://www.apple.com/certificateauthority/DeveloperIDCA.cer"; do
    ca_file="$SIGNING_DIR/$(basename "$ca_url")"
    if curl -fsSL "$ca_url" -o "$ca_file"; then
      security import "$ca_file" -k "$TEMP_KEYCHAIN" -T /usr/bin/codesign -T /usr/bin/security || true
      rm -f "$ca_file"
    fi
  done
  EXTRACTED_PEM="$SIGNING_DIR/signing.pem"
  if ! openssl pkcs12 -in "$CERT_P12" -passin env:APPLE_CERTIFICATE_PASSWORD -nodes -out "$EXTRACTED_PEM" 2>/dev/null; then
    openssl pkcs12 -legacy -in "$CERT_P12" -passin env:APPLE_CERTIFICATE_PASSWORD -nodes -out "$EXTRACTED_PEM"
  fi
  security import "$EXTRACTED_PEM" -k "$TEMP_KEYCHAIN" -T /usr/bin/codesign
  rm -f "$CERT_P12" "$EXTRACTED_PEM"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KC_PASS" "$TEMP_KEYCHAIN" >/dev/null
  SIGN_OPTIONS=(--keychain "$TEMP_KEYCHAIN")
  if [[ -z "$SIGN_IDENTITY" ]]; then
    SIGN_IDENTITY="$(security find-identity -v -p codesigning "$TEMP_KEYCHAIN" | sed -n 's/.*"\(Developer ID Application:[^"]*\)".*/\1/p' | head -n 1)"
  fi
  if [[ -z "$SIGN_IDENTITY" ]]; then
    echo "ERROR: Apple certificate was provided, but no valid Developer ID Application identity was found in keychain." >&2
    exit 1
  fi
fi

IS_NOTARIZED="false"
if [[ -n "$SIGN_IDENTITY" ]]; then
  echo "==> Signing TypeBridge.app with Developer ID Hardened Runtime..."
  codesign ${SIGN_OPTIONS[@]+"${SIGN_OPTIONS[@]}"} --force --options runtime --timestamp \
    --entitlements "$ROOT/macos/node.entitlements.plist" \
    --sign "$SIGN_IDENTITY" "$RUNTIME_DIR/node"
  codesign ${SIGN_OPTIONS[@]+"${SIGN_OPTIONS[@]}"} --force --options runtime --timestamp \
    --entitlements "$ROOT/macos/entitlements.plist" \
    --sign "$SIGN_IDENTITY" "$APP_BUNDLE"
else
  echo "==> Signing TypeBridge.app bundle (ad-hoc preview signature)..."
  codesign --force --sign - "$RUNTIME_DIR/node"
  codesign --force --deep --sign - "$APP_BUNDLE"
fi

cat > "$APP_PAYLOAD/build-info.json" <<EOF
{
  "version": "$VERSION",
  "commit": "$COMMIT_SHA",
  "dirty": $IS_DIRTY,
  "platform": "macos",
  "arch": "$ARCH_MODE",
  "node": "$NODE_VERSION",
  "preview": $( [[ "$PREVIEW_MODE" -eq 1 ]] && echo "true" || echo "false" ),
  "signedWithDeveloperId": $( [[ -n "$SIGN_IDENTITY" ]] && echo "true" || echo "false" )
}
EOF

if [[ -n "$SIGN_IDENTITY" ]]; then
  codesign ${SIGN_OPTIONS[@]+"${SIGN_OPTIONS[@]}"} --force --options runtime --timestamp \
    --entitlements "$ROOT/macos/entitlements.plist" \
    --sign "$SIGN_IDENTITY" "$APP_BUNDLE"
else
  codesign --force --deep --sign - "$APP_BUNDLE"
fi
codesign --verify --deep --strict "$APP_BUNDLE"
if [[ -n "$SIGN_IDENTITY" ]]; then
  codesign --verify -R='identifier "app.typebridge.macos" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$APP_BUNDLE"
fi

if [[ "$ARCH_MODE" == "universal" ]]; then
  echo "==> Verifying Universal Mach-O architectures..."
  APP_ARCHS="$(lipo -archs "$MACOS_DIR/$EXECUTABLE")"
  NODE_ARCHS="$(lipo -archs "$RUNTIME_DIR/node")"
  echo "TypeBridge archs: $APP_ARCHS | Node archs: $NODE_ARCHS"
  if [[ "$APP_ARCHS" != *"arm64"* || "$APP_ARCHS" != *"x86_64"* || "$NODE_ARCHS" != *"arm64"* || "$NODE_ARCHS" != *"x86_64"* ]]; then
    echo "ERROR: Expected both arm64 and x86_64 in universal bundle" >&2
    exit 1
  fi
fi

DMG_NAME="TypeBridge-$VERSION-macos-$ARCH_MODE.dmg"
if [[ "$PREVIEW_MODE" -eq 1 ]]; then
  DMG_NAME="TypeBridge-$VERSION-macos-$ARCH_MODE-preview.dmg"
  node "$ROOT/macos/Tests/runtime-self-test.mjs" "$MACOS_DIR/$EXECUTABLE" 0 "$OUTPUT" --expect-preview
fi
DMG_PATH="$OUTPUT/$DMG_NAME"
DMG_STAGE="$OUTPUT/dmg-stage"
mkdir -p "$DMG_STAGE"
cp -R "$APP_BUNDLE" "$DMG_STAGE/$APP_NAME.app"
ln -s /Applications "$DMG_STAGE/Applications"

if [[ "$PREVIEW_MODE" -eq 1 ]]; then
  cat > "$DMG_STAGE/TypeBridge Preview.txt" <<'TXT'
Open TypeBridge Preview to try dictation alongside TypeBridge.
History, preferences, microphone access and provider keys are separate.
Configure a test provider in Preview. Use the recording button in Studio.
Shortcuts work only in the Preview window. If your regular keyboard shortcut
is active, use the button to avoid triggering both copies.
Synchronization and automatic updates are disabled. Instant paste starts off.
TXT
elif [[ -z "$SIGN_IDENTITY" ]]; then
  cat > "$DMG_STAGE/First Launch on Mac.txt" <<'TXT'
TypeBridge for macOS - First Launch Guide
=========================================

1. Drag TypeBridge.app into the Applications folder.

2. If macOS displays "Apple could not verify TypeBridge is free of malware":
   - Click "Done" (do not click Move to Trash).
   - Open System Settings -> Privacy & Security.
   - Scroll down to the Security section and click "Open Anyway" next to TypeBridge.
   - Confirm with Touch ID or your Mac password (needed only once).

3. When prompted on first dictation, grant Microphone and Accessibility permissions
   in System Settings -> Privacy & Security so TypeBridge can paste at your cursor.
TXT
fi

echo "==> Creating compressed macOS installer disk image ($DMG_NAME)..."
hdiutil create -volname "$APP_NAME $VERSION" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_PATH"
if [[ "$PREVIEW_MODE" -eq 0 ]]; then rm -rf "$DMG_STAGE"; fi

if [[ -n "$SIGN_IDENTITY" ]]; then
  codesign ${SIGN_OPTIONS[@]+"${SIGN_OPTIONS[@]}"} --force --timestamp --sign "$SIGN_IDENTITY" "$DMG_PATH"
  if [[ -n "$NOTARY_MODE" ]]; then
    if [[ "$NOTARY_MODE" == "api" ]]; then
      TEMP_API_KEY="$SIGNING_DIR/notary.p8"
      printf '%s' "$APPLE_API_KEY_P8_BASE64" | base64 --decode > "$TEMP_API_KEY"
      NOTARY_ARGS=(--key "$TEMP_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER_ID")
    else
      NOTARY_ARGS=(--keychain-profile "$APPLE_NOTARY_KEYCHAIN_PROFILE")
    fi
    xcrun notarytool submit "$DMG_PATH" "${NOTARY_ARGS[@]}" --wait --output-format json > "$SIGNING_DIR/notary.json"
    node -e 'const result = JSON.parse(require("node:fs").readFileSync(process.argv[1])); if (result.status !== "Accepted") process.exit(1)' "$SIGNING_DIR/notary.json"
    xcrun stapler staple "$DMG_PATH"
    xcrun stapler validate "$DMG_PATH"
    spctl -a -t open --context context:primary-signature "$DMG_PATH"
    IS_NOTARIZED="true"
  fi
fi

if [[ "$RELEASE_MODE" -eq 1 && "$IS_NOTARIZED" != "true" ]]; then
  echo "ERROR: The release requires a notarized Developer ID disk image." >&2
  exit 1
fi
hdiutil verify "$DMG_PATH"
if [[ "$PREVIEW_MODE" -eq 0 ]]; then rm -rf "$APP_BUNDLE"; fi

(
  cd "$OUTPUT"
  shasum -a 256 "$DMG_NAME" > SHA256SUMS.txt
)

echo "==> Packaged $DMG_PATH (notarized=$IS_NOTARIZED)"
cat "$OUTPUT/SHA256SUMS.txt"
