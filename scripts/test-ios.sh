#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Create a dedicated simulator so no existing TypeBridge installation is used.
# Pick the newest available iOS runtime and an iPhone model that runtime supports.
read -r runtime model < <(xcrun simctl list runtimes -j | python3 -c '
import sys, json
runtimes = [r for r in json.load(sys.stdin)["runtimes"] if r["isAvailable"] and ".iOS-" in r["identifier"]]
runtime = runtimes[-1]
phones = [d for d in runtime.get("supportedDeviceTypes", []) if d["name"].startswith("iPhone")]
preferred = [d for d in phones if "Pro Max" in d["name"]] or phones
print(runtime["identifier"], preferred[-1]["identifier"])
')
echo "Simulator: $model on $runtime"
device=$(xcrun simctl create TypeBridge-QA "$model" "$runtime")
work=$(mktemp -d)
finish() {
  if [[ -n "${receiver:-}" ]]; then kill "$receiver" 2>/dev/null || true; fi
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
}
trap finish EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b
build=(xcodebuild -project ios/TypeBridge.xcodeproj -scheme TypeBridge -destination "id=$device" -derivedDataPath "$work/Derived" -parallel-testing-enabled NO)
"${build[@]}" build-for-testing
xcrun simctl install "$device" "$work/Derived/Build/Products/Debug-iphonesimulator/TypeBridge.app"
container=$(xcrun simctl get_app_container "$device" com.typebridge.mobile data)
umask 077
cat > "$work/cert.cnf" <<'EOF'
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=localhost
[ext]
subjectAltName=DNS:localhost
basicConstraints=critical,CA:TRUE
keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign
extendedKeyUsage=serverAuth
EOF
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -config "$work/cert.cnf" -keyout "$work/qa-key.pem" -out "$work/qa-cert.pem" 2>/dev/null
xcrun simctl keychain "$device" add-root-cert "$work/qa-cert.pem"
QA_CONTAINER="$container" QA_WORK="$work" node qa/ios-receiver.mjs >"$work/receiver.log" 2>&1 &
receiver=$!
for attempt in {1..50}; do
  [[ -f "$container/tmp/typebridge-qa-invite.json" ]] && break
  kill -0 "$receiver"
  sleep 0.2
done
test -f "$container/tmp/typebridge-qa-invite.json"
"${build[@]}" test-without-building
grep -q 'acknowledged exactly one insertion' "$work/receiver.log"
