#!/usr/bin/env bash
set -euo pipefail

# Official TypeBridge for macOS SHA-256-verified CLI installer.
# Usage: curl -fsSL https://typebridge-cloud.vercel.app/install-mac.sh | bash

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "ERROR: TypeBridge macOS installer must be run on macOS." >&2
  exit 1
fi

RELEASE_REPO="${TYPEBRIDGE_RELEASE_REPO:-SHAY5555-gif/TypeBridge}"
API_URL="https://api.github.com/repos/${RELEASE_REPO}/releases/latest"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/typebridge-install.XXXXXX")"
MOUNT_POINT=""
STAGE_DIR=""
cleanup() {
  if [[ -n "$MOUNT_POINT" && -d "$MOUNT_POINT" ]]; then
    hdiutil detach "$MOUNT_POINT" -quiet >/dev/null 2>&1 || true
  fi
  if [[ -n "$STAGE_DIR" && ! -e "$STAGE_DIR/previous.app" ]]; then rm -rf "$STAGE_DIR"; fi
  rm -rf "$WORK_DIR" || true
}
trap cleanup EXIT

echo "==> Locating latest TypeBridge macOS Universal release..."
RELEASE_JSON="$WORK_DIR/release.json"
curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL" -o "$RELEASE_JSON"

DMG_URL="$(plutil -extract assets json -o - "$RELEASE_JSON" 2>/dev/null | grep -Eo 'https://[^"]+-macos-universal\.dmg' | head -n 1 || true)"
SUMS_URL="$(plutil -extract assets json -o - "$RELEASE_JSON" 2>/dev/null | grep -Eo 'https://[^"]+/SHA256SUMS\.txt' | head -n 1 || true)"

if [[ -z "$DMG_URL" ]]; then
  DMG_URL="$(grep -Eo 'https://github\.com/[^"]+-macos-universal\.dmg' "$RELEASE_JSON" | head -n 1 || true)"
fi
if [[ -z "$SUMS_URL" ]]; then
  SUMS_URL="$(grep -Eo 'https://github\.com/[^"]+/SHA256SUMS\.txt' "$RELEASE_JSON" | head -n 1 || true)"
fi

if [[ -z "$DMG_URL" || -z "$SUMS_URL" ]]; then
  echo "ERROR: Could not find macOS Universal DMG or SHA256SUMS.txt in latest release of $RELEASE_REPO." >&2
  exit 1
fi

DMG_FILENAME="$(basename "$DMG_URL")"
DMG_FILE="$WORK_DIR/$DMG_FILENAME"
SUMS_FILE="$WORK_DIR/SHA256SUMS.txt"

echo "==> Downloading $DMG_FILENAME and SHA256SUMS.txt..."
curl -fL --progress-bar "$SUMS_URL" -o "$SUMS_FILE"
curl -fL --progress-bar "$DMG_URL" -o "$DMG_FILE"

EXPECTED_SHA="$(tr -d '\r' < "$SUMS_FILE" | awk -v f="$DMG_FILENAME" '$2 == f || $2 == ("*" f) { print tolower($1) }' | head -n 1)"
if [[ ! "$EXPECTED_SHA" =~ ^[a-f0-9]{64}$ ]]; then
  echo "ERROR: Could not parse valid SHA-256 for $DMG_FILENAME from SHA256SUMS.txt" >&2
  exit 1
fi

ACTUAL_SHA="$(shasum -a 256 "$DMG_FILE" | awk '{ print tolower($1) }')"
if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
  echo "ERROR: SHA-256 verification failed ($ACTUAL_SHA != $EXPECTED_SHA)" >&2
  exit 1
fi
echo "==> Verified SHA-256 checksum: $ACTUAL_SHA"

/usr/sbin/spctl --assess --type open --context context:primary-signature "$DMG_FILE"
MOUNT_POINT="$WORK_DIR/mnt"
mkdir -p "$MOUNT_POINT"
hdiutil attach "$DMG_FILE" -mountpoint "$MOUNT_POINT" -nobrowse -readonly -quiet

if [[ ! -d "$MOUNT_POINT/TypeBridge.app" ]]; then
  echo "ERROR: TypeBridge.app not found inside mounted disk image." >&2
  exit 1
fi

verified_team() {
  local app="$1" expected="${2:-}" identifier team requirement
  requirement='identifier "app.typebridge.macos" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and notarized'
  [[ -d "$app" && ! -L "$app" ]] || return 1
  identifier="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" || return 1
  [[ "$identifier" == "app.typebridge.macos" ]] || return 1
  /usr/bin/codesign --verify --deep --strict "$app" || return 1
  /usr/bin/codesign --verify "-R=$requirement" "$app" || return 1
  /usr/sbin/spctl --assess --type execute "$app" || return 1
  team="$(/usr/bin/codesign --display --verbose=2 "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')" || return 1
  [[ "$team" =~ ^[A-Z0-9]{10}$ && ( -z "$expected" || "$team" == "$expected" ) ]] || return 1
  /usr/bin/codesign --verify --all-architectures "-R=$requirement and certificate leaf[subject.OU] = \"$team\"" "$app" || return 1
  printf '%s\n' "$team"
}
candidate_team="$(verified_team "$MOUNT_POINT/TypeBridge.app")" || { echo "ERROR: Untrusted TypeBridge application." >&2; exit 1; }
for installed in "/Applications/TypeBridge.app" "$HOME/Applications/TypeBridge.app"; do
  if [[ -e "$installed" || -L "$installed" ]]; then
    verified_team "$installed" "$candidate_team" >/dev/null || { echo "ERROR: The installed TypeBridge publisher could not be matched." >&2; exit 1; }
  fi
done
echo "==> Verified notarized TypeBridge publisher team: $candidate_team"


INSTALL_DIR="/Applications"
if [[ ! -w "$INSTALL_DIR" ]]; then
  INSTALL_DIR="$HOME/Applications"
  mkdir -p "$INSTALL_DIR"
fi
DEST_APP="$INSTALL_DIR/TypeBridge.app"

# Stage and validate before moving a previously installed version.
STAGE_DIR="$(mktemp -d "$INSTALL_DIR/.typebridge-install.XXXXXXXX")"
ditto "$MOUNT_POINT/TypeBridge.app" "$STAGE_DIR/TypeBridge.app"
verified_team "$STAGE_DIR/TypeBridge.app" "$candidate_team" >/dev/null

if pgrep -x "TypeBridge" >/dev/null 2>&1; then
  echo "==> Closing running TypeBridge instance..."
  osascript -e 'tell application "TypeBridge" to quit' >/dev/null 2>&1 || killall TypeBridge >/dev/null 2>&1 || true
  sleep 1
fi
# Stop any local TypeBridge runtime left behind so the new version starts its own service.
pkill -9 -f "TypeBridge.app/Contents/Resources/app/runtime/node" >/dev/null 2>&1 || true

echo "==> Installing TypeBridge to $DEST_APP..."
if [[ -e "$DEST_APP" ]]; then mv "$DEST_APP" "$STAGE_DIR/previous.app"; fi
if ! mv "$STAGE_DIR/TypeBridge.app" "$DEST_APP"; then
  if [[ -d "$STAGE_DIR/previous.app" ]]; then mv "$STAGE_DIR/previous.app" "$DEST_APP"; fi
  exit 1
fi
hdiutil detach "$MOUNT_POINT" -quiet
MOUNT_POINT=""

if ! verified_team "$DEST_APP" "$candidate_team" >/dev/null; then
  mv "$DEST_APP" "$STAGE_DIR/failed.app"
  if [[ -d "$STAGE_DIR/previous.app" ]]; then mv "$STAGE_DIR/previous.app" "$DEST_APP"; fi
  exit 1
fi
if [[ -d "$STAGE_DIR/previous.app" ]]; then rm -rf "$STAGE_DIR/previous.app"; fi
echo "==> Installed successfully! Launching TypeBridge..."
open "$DEST_APP"
