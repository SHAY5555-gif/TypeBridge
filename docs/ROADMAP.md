# TypeBridge Product Queue & Roadmap

This document tracks queued platform milestones that follow the Windows, macOS, Android, and Computer-to-Computer (`0.10.0`) releases.

## Queued Next: TypeBridge for iPhone (iOS)

Status: **The first iPhone release covers recording, draft review and remote paste. The custom keyboard is deferred until after App Store approval of the companion.**

### Scope & Goals
1. **iOS Companion App (`TypeBridge` for iPhone)**
   - Native Swift / SwiftUI iOS app (`iOS 16+`) with Google PKCE Sign-In (`typebridge://auth`) into the existing TypeBridge Cloud Mesh.
   - Camera QR scanner and copy-paste pairing code support (`typebridge://pair?data=...`) for instant guest or private pairing with any Mac or Windows computer.
   - Local encrypted provider key management (iOS Keychain) and account key sync with zero server-side transcript history by default.
   - Voice dictation studio (`ElevenLabs Scribe v3` batch + `Scribe v3 Live` real-time preview with `casual` / `clean` / `verbatim` modes, plus `Polish` and `Translate`), keeping screen awake (`UIApplication.shared.isIdleTimerDisabled = true`) while recording.

2. **iOS Custom Keyboard Extension (`TypeBridgeKeyboard`)**
   - System-wide RTL/LTR keyboard extension sharing state with the main app via an encrypted App Group container.
   - 1-tap voice dictation, live translation, and AI polish directly inside WhatsApp, Mail, Safari, Slack, and Notes on iPhone (using Apple's standard foreground/background audio session handoff when iOS sandbox rules require microphone activation through the host app).

3. **iPhone-to-Mac & iPhone-to-Windows Instant Remote Paste**
   - End-to-end encrypted (`RSA-OAEP-SHA256` + `AES-256-GCM`) delivery using the same ephemeral Cloudflare Durable Object handoff (`/api/cloud/delivery-target` + `/api/desktop/send`) shipped in `0.9.8` and `0.10.0`.
   - Target picker allowing the user to paste dictated text directly into their own Mac / Windows PC (via Google Cloud Mesh) or into a paired host computer (via temporary `3h`, `24h`, or `permanent` guest invite).

4. **Build, Signing & TestFlight Pipeline**
   - Automated Xcode build and unit test job on `macos-latest` in GitHub Actions.
   - App Store Connect / TestFlight `.ipa` packaging script with strict privacy manifest (`PrivacyInfo.xcprivacy`) and Data Safety alignment.
