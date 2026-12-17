# TypeBridge for Windows & macOS 0.11.9

Install TypeBridge on **Windows 10/11 x64** (with the setup executable or portable ZIP) or on **macOS 13+** (Universal Apple Silicon & Intel `.dmg` containing `TypeBridge.app`, signed with Apple Developer ID and notarized by Apple, or via `curl -fsSL https://typebridge-cloud.vercel.app/install-mac.sh | bash`). Both desktop downloads bundle the Studio Hub UI and official verified Node.js runtime; developer tools and ADB are not required.

## Connect an MCP client

Open the MCP panel in Studio and copy the configuration into your local MCP client. Keep TypeBridge running while using its tools. The client connects to the active receiver on its local port. The configuration contains installation and data paths. The pairing credential stays in the data directory.

When upgrading an existing MCP connection, preserve any content created in the older separate workspace:

1. Before applying the update, disconnect TypeBridge in the MCP client and quit the desktop app. This also releases the bundled Node executable for Windows setup. Follow the old MCP entry's `TYPEBRIDGE_DATA` path if one was configured. Otherwise find the installation folder containing `server/mcp.mjs` and look in its `.local` directory. On macOS this directory can be inside `TypeBridge.app/Contents/Resources/app`, which an update replaces.
2. Copy the old `workspace.json`, if present, into a private folder outside the installation. Also back up the receiver's own `workspace.json` under a different filename. The receiver uses its configured data directory, normally `%LOCALAPPDATA%\TypeBridge` on Windows or `~/Library/Application Support/TypeBridge` on macOS.
3. Open both backups in a local text editor. Compare notes by title and content, dictionary terms by spelling ignoring case, and snippets by trigger ignoring case. Plan distinct terms and triggers for any conflicting versions you want to keep. Count the receiver's existing records plus the proposed additions. Studio holds up to 300 notes and 500 dictionary terms. If either total exceeds its limit, keep the rest in the private backup and import only the subset that fits.
4. Open the updated Studio. For a local-only restore, take the desktop offline during import and disable automatic cloud sync. Create a new Notes entry for each missing note. In Dictionary and Snippets, add the planned terms, replacements, triggers and expansions. Reusing a term or trigger updates the existing entry. Verify the original and imported items and their counts, then replace the old MCP entries with the newly copied configuration and reconnect the client. Keep both backup files.

## Instant Paste Tunnel & In-App Updates (`0.10.5`)

- **Direct paste tunnel:** every signed-in desktop keeps one WebSocket open on the relay room of its delivery key. A phone or another computer gets a short-lived ticket from TypeBridge Cloud (signed with a per-desktop key) and posts the end-to-end encrypted text straight to that room. The desktop pastes it and returns the receipt in the same request, with no queue polling and no payload stored in Convex.
- **Long poll on the desktop:** the Windows and macOS apps wait on `/api/desktop/poll` with `waitMs`, so a paste reaches the active field the moment it arrives instead of on the next one-second tick.
- **Safe fallback:** if the tunnel is unavailable the sender falls back to the queued cloud delivery with the same request ID, and the desktop confirms a duplicate copy without pasting twice.
- **Update button:** when a newer release is published, the macOS menu bar menu, the Windows tray menu and the Studio sidebar show an Update button with a down arrow. One click downloads the release, verifies its SHA-256 (and the Apple signature on macOS), swaps the app and relaunches it.

## Testing live dictation alongside the installed app

Use a clean checkout and a new output directory. Run `scripts/package-macos.sh --preview --output <directory>` on macOS or `scripts/package-windows.ps1 -Preview -Output <directory>` on Windows. Choose the package with `preview` in the filename. Pull request builds for macOS also produce the separate Preview.

TypeBridge Preview keeps its own recordings, preferences and provider keys. It uses loopback port 14318. Configure a test speech provider in Preview. Open Studio, record a short phrase and press Stop. Immediately start another phrase. Confirm that both entries appear once in History in recording order.

On macOS, open `TypeBridge Preview.app`. Its menu bar icon is an outlined waveform. Global shortcuts, automatic updates and device synchronization are off. The capsule starts hidden and instant paste starts off. The regular app still handles pairing links. Use the on-screen record button while the regular app is running to avoid triggering its shortcuts. The Mac test build is ad-hoc signed and has no notarization ticket.

Windows Preview leaves system shortcuts with the regular app. The floating bar, voice activation and automatic paste start off. Use **Record on computer** in Studio, then **Another recording** while the previous one is processing. Both Preview apps show an automatic paste switch on Home. Enable it only for a disposable field. When the switch is off during the start or finish of a recording or a retry, review the text in the draft instead. Preview makes no requests to another process occupying its local port.

## macOS Gatekeeper, Cloud Long-Recording Chunking & Auto-Recovery (`0.10.3`)

- The public macOS installer verifies the release checksum, Gatekeeper acceptance, notarization and the signed bundle identifier `app.typebridge.macos`. On a first installation the official GitHub release supplies the publisher identity. The installer displays the Apple Developer team for comparison with an independently trusted release. Upgrades require the same verified signing team as the installed app. macOS quarantine protections remain in place.
- The native updater and public installer accept release builds. An installed ad-hoc preview has no trusted publisher identity for an automatic upgrade. Back up your data before replacing a preview manually.
- Pull request checks build an ad-hoc preview. To package an approved production release, run `scripts/package-macos.sh --release` on the clean merged primary branch. Provide a Developer ID Application identity in a local keychain through `APPLE_SIGNING_IDENTITY`, or supply `APPLE_CERTIFICATE_P12_BASE64` and `APPLE_CERTIFICATE_PASSWORD` privately. For notarization use a preconfigured `APPLE_NOTARY_KEYCHAIN_PROFILE` or the private `APPLE_API_KEY_P8_BASE64`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER_ID` settings. The release requires an accepted, stapled and verified notary ticket. GitHub pull request checks receive no signing credentials.

## Native macOS Support & Computer-to-Computer Paste (0.10.0)

- **Native macOS App & Universal `.dmg` (`TypeBridge.app`):** Runs natively on Apple Silicon (`arm64`) and Intel (`x86_64`) Macs with a Menu Bar status item, non-activating monochrome floating dictation capsule (`NSPanel`), `WKWebView` Studio Hub, Keychain-backed secret storage, `AVAudioEngine` 16 kHz live WAV + `Scribe v3 Live` streaming, global `Ctrl+Option` / `Ctrl+Option+Space` shortcuts, and `CGEvent` (`Cmd+V`) paste with transient pasteboard restoration and `SecureEventInput` / `AXSecureTextField` password protection. Grant **Microphone** and **Accessibility** permissions in macOS System Settings when prompted so TypeBridge can paste automatically at the active caret.
- **Computer-to-Computer Remote Dictation & Paste (Windows <-> Mac, PC <-> PC, Mac <-> Mac):** Dictate on one computer and paste automatically into the focused field on another computer (ideal during Screen Sharing, remote desktop sessions, or dual-machine desks):
  1. **Same Google Account Mesh:** Sign in with Google on both computers and select the target Mac or Windows PC in the **יעד הדבקה** selector (Home header, Cloud tab, or right-click menu on the floating capsule).
  2. **Pairing Code Across Separate Accounts / Screen Sharing:** On the destination computer, click **העתק קוד חיבור למחשב אחר** in `מכשירים וענן` (`3h`, `24h`, or `permanent`). On the sending computer, paste the `typebridge://pair?data=...` code into **התחבר למחשב יעד**. Payloads are encrypted end-to-end (`RSA-OAEP-SHA256` + `AES-256-GCM`) and wiped immediately upon pickup with zero cloud transcript storage.
- **Queued Next Milestone:** Native iPhone / iOS app & keyboard extension - see [ROADMAP.md](ROADMAP.md).

The owner account can learn clear speech recognition corrections from edits made after dictation. When automatic learning is enabled, TypeBridge sends the original and edited dictated text to Mammoth 27B through Vercel AI Gateway. It saves a new local dictionary entry only when the correction and its suitability for reuse both meet the confidence threshold.

### Pasting while viewing a remote computer

For automatic delivery, pair TypeBridge on the remote computer and select that receiver in the sender. Check the target field before retrying any delivery marked uncertain.

When the local target is Microsoft Remote Desktop, Windows App, or Apple Screen Sharing, the viewer must expose a command that identifies the intended session and lets TypeBridge verify the paste. The external viewers checked for this release expose clipboard sharing. TypeBridge keeps the draft available for manual paste in these viewers. Use **Copy** in TypeBridge, focus the intended field inside the remote session, and paste there. Clipboard redirection must be enabled for this workflow.

Microsoft documents the RDP clipboard synchronization operations. Apple documents shared clipboard use in Screen Sharing. [Microsoft RDP clipboard interface](https://learn.microsoft.com/en-us/windows/win32/termserv/imsrdpclipboard) and [Apple Screen Sharing guide](https://support.apple.com/guide/mac-help/mh14066/mac).

## Zero-Lag Background Architecture & Vercel UI SDK Studio Hub (0.9.0)

- **Dedicated MTA SAPI Worker & VAD Silence Gating (`VoiceActivationMonitor`):** Always-on voice command listening runs on an isolated `ThreadPriority.BelowNormal` MTA background thread (`SynchronizationContext.SetSynchronizationContext(null)`) so `System.Speech` COM callbacks never marshal onto the WPF UI thread. Smooth VAD gating (`VadSpeechOnsetRms = 0.011`, `360 ms` pre-onset ring lookback, `700 ms` hangover, and digital zero-pad flush) pushes zero bytes to SAPI during room silence (`< 0.5%` idle CPU) and uses `Interlocked.CompareExchange` so engine recycles never spin in 20 Hz loops.
- **Dedicated keyboard hook thread.** `KeyboardShortcutMonitor` runs `WH_KEYBOARD_LL` on its own `ThreadPriority.Highest` Win32 message-pump thread (`< 1 ms` hook latency), and `NativeInsertion` caches PID process names via `QueryFullProcessImageName` without WMI/process-table snapshots.
- **Studio Hub Built with Vercel UI SDK (`@ui-sdk/core` + `@ui-sdk/react`):** Full RTL studio interface (Geist Light & 1-click Obsidian Dark themes) hosted in `WebView2` via event-driven snapshots (`typebridge.local`) with zero background polling timers when minimized to tray, plus an Obsidian Studio floating dictation capsule.

## Recording while a transcript is pending

When a recording ends, click **הקלטה נוספת** above its transcription status or use the usual recording shortcut. The microphone becomes available immediately. The lower row shows the current job and how many clips are waiting. Transcription and automatic paste follow recording order.

Each paste uses the field focused at delivery time. If no editable field is focused, the result stays in the draft and is copied to the clipboard. The floating controls leave the editor focused.

## Compact Wispr-Style Floating Pill & Stateful System Tray Status Icon (0.8.4)

- **Ultra-Small Line-Free Idle Widget:** While idle, the floating bar collapses into a subtle `42x10` micro-capsule without vertical lines (`no lines`). Bare `Ctrl` presses and mouse hovers never unexpectedly expand it. Clicking it or pressing any dictation shortcut extends the full waveform capsule while speaking, then collapses right back once finished.
- **Three Visibility Modes (`pill` / `talking_only` / `hidden`):** Right-click the floating pill, right-click the System Tray icon, or cycle the header button in the main window to keep the ultra-small resting capsule visible, show the floating bar only while speaking/transcribing, or hide the floating widget completely.
- The Windows notification area uses distinct monochrome icons and tooltips for Ready, Recording, Processing, Paused and Problem. Click the icon to open the main window or settings.

## Instant All-At-Once Transcript Paste (0.8.3)

- **Atomic Clipboard Paste for Completed Non-Streaming Output:** Configured batch ASR engines (including ElevenLabs Scribe v3, Gemini Transcribe, and Qwen ASR) return finished transcripts all at once. On Windows, TypeBridge now pastes completed text atomically at once (`EM_REPLACESEL` on native Win32/RichEdit fields, or masked `Ctrl+V` clipboard paste across Chromium, Electron, WPF, WinUI, and modern editors) instead of dripping individual keystrokes one character at a time.
- **Clipboard Backup, Sequence Guard & Win+V Exclusion:** Before staging a transcript, TypeBridge captures supported clipboard formats (`CF_UNICODETEXT`, `CF_TEXT`, `CF_HDROP`, `CF_DIB`, `CF_DIBV5`, `HTML Format`, `Rich Text Format`, `PNG`, `Csv`, and `Preferred DropEffect`), marks staging with `CanIncludeInClipboardHistory = 0` and `CanUploadToCloudClipboard = 0`, checks `GetClipboardSequenceNumber()` before restoring so external clipboard changes are never overwritten, and falls back cleanly to hook-masked Unicode packets only if another process holds the clipboard locked.

## Student Accounts, Per-User API Keys & Bring Your Own Database (0.8.0)

- **Google Sign-In:** 1-click sign-in via the PKCE OAuth broker on `typebridge-relay`, creating an isolated local account profile (`google:<email>`).
- **Per-Account Encrypted API Keys:** Signed-in students paste their own `OpenAI`, `ElevenLabs`, `Gemini`, and `Qwen` keys encrypted at rest with AES-256-GCM and live hot-reload without restarting TypeBridge. Student accounts are strictly isolated and never inherit host environment keys.
- **Tap to Connect Convex:** 1-click Convex authorization (OAuth or OIDC Device Authorization) that automatically provisions a standalone `TypeBridge Transcripts` project and production deployment, mints a deploy key, and pushes the `transcripts` schema and functions via Brotli `deploy2`.
- **Add Your Own Database (BYODB):** Connect a manual `Convex` deployment (`convexUrl` + deploy key or access token), `Supabase` (`supabaseUrl` + `supabaseKey` + copyable table SQL), or a custom HTTPS `Webhook` (`webhookUrl` + optional Bearer secret), with built-in `Test Connection`, `Disconnect`, and strict owner database isolation (`403 FORBIDDEN_OWNER_DATABASE` blocks non-owners from the owner database).

## Zero-Loss Recording Vault & Unlimited Long Recordings (0.7.2)

- **Live Disk-First WAV Streaming:** Every desktop recording streams PCM directly to `%LOCALAPPDATA%\TypeBridge\recordings\<id>.wav` every 50 ms from millisecond zero and flushes valid WAV headers every 1.5 seconds, so power loss, runtime restarts, or multi-hour sessions never lose audio in volatile RAM. Canceled recordings `>= 2.5s` remain saved in History (`RECORDING_CANCELED_SAVED`) for replay or re-transcription.
- **Pause-Aware Auto-Chunking for Long Recordings:** Multi-minute and multi-hour WAV recordings pass via local `audioFile` reference without Base64 bloat and are automatically segmented at natural low-energy speech pauses for reliable parallel transcription.
- **Automatic Runtime Engine Fallback:** If a selected ASR engine fails or times out at runtime, `processRecording` automatically falls back to healthy configured backup engines and marks `FALLBACK_PROVIDER_USED`.
- **Safe Cancel & Shortcut Isolation:** During Hands-Free Toggle sessions (`Ctrl+Alt+Space`, etc.), pressing `Esc` passes normally to the foreground app and requires `Shift+Esc` (or clicking `ביטול` on the floating pill) to cancel. Stray keystrokes after the initial 450 ms Press-and-Hold grace window, volume/media keys, and `Ctrl+C`/`Ctrl+V` during non-`Ctrl x2` sessions never cancel or stop an active recording.
- **Flight Recorder Diagnostics & Runtime Watchdog:** Lifecycle events log to `%LOCALAPPDATA%\TypeBridge\desktop-events.log`, local Node logs go to `server.log`, and the desktop bridge automatically restarts `runtime\node.exe` if it exits unexpectedly.

## Desktop voice dictation, floating pill, configurable multi-shortcuts & saved history

TypeBridge Desktop 0.8.4 supports configurable global keyboard shortcuts (`WH_KEYBOARD_LL`) for every transcription & AI voice tool, simultaneously supporting **Press-and-Hold** and **Press-to-Toggle** (press once to start, press again to finish) without stealing focus from your cursor:

- **Default Global Shortcuts (all customizable in UI under `מילון וקיצורים`, with `Toggle` or `Hold` mode per tool):**
  - **Hold `Ctrl+Win` (`dictate_hold`):** Push-to-Talk dictation; hold while speaking and release to transcribe and paste into the active window (Start Menu pop on `Win` release is masked cleanly; `Esc` cancels while holding).
  - **Press `Ctrl+Alt+Space` (`dictate_toggle`):** Press-to-Toggle dictation (also supports optional double-tap bare `Ctrl`); press once to start recording without holding, press again to transcribe and paste, or press `Shift+Esc` to cancel.
  - **Press `Ctrl+Alt+P` (`polish_toggle`):** Dictate with automatic AI polish & grammar rewrite.
  - **Press `Ctrl+Alt+T` (`translate_toggle`):** Dictate and live-translate directly to your selected target language.
  - **Press `Ctrl+Alt+E` (`command_toggle`):** Voice command to edit or transform currently selected text in the active window.
  - **Press `Ctrl+Alt+N` (`voice_note_toggle`):** Quick Voice Note saved directly into your Notes Hub (`Second Brain`) without pasting into the foreground app.
  - **Press `Ctrl+Alt+M` (`meeting_toggle`):** Start/stop long-form Meeting Recorder & AI summary (decisions + action items).
  - **Press `Ctrl+Alt+L` (`screen_lens_toggle`):** Voice Screen Lens - captures the active window on start, records your spoken question, and answers about what is on screen.
  - **Press `Ctrl+Alt+R` (`retranscribe_last`):** Instant re-transcription of your last saved audio recording.
  - **Custom AI Presets:** Any custom preset shortcut configured in `מילון וקיצורים` is also wired globally.
  - **Click Micro-Capsule or Tray Menu:** Left-clicking the compact floating pill starts/stops hands-free dictation without stealing focus, while right-clicking either the pill or the taskbar tray icon switches between `pill`, `talking_only`, and `hidden` modes.
- **Transcription Engines & Options on Desktop:** Choose one or more engines (`ElevenLabs Scribe v3`, `Gemini Transcribe`, `Qwen ASR`), speech language (`עברית`, `English`, `ערבית`, `זיהוי אוטומטי`), writing mode (`תמלול כפי שנאמר`, `תמלול וליטוש אוטומטי`, `תרגום לשפת יעד`), and toggle auto-paste or floating bar visibility from the main window or system tray.
- **Persistent History & Saved Audio Recordings:** Every desktop (and phone-server) transcription attempt, including failed attempts, saves its audio file in `%LOCALAPPDATA%\TypeBridge\recordings\` and history index in `%LOCALAPPDATA%\TypeBridge\desktop-history.json`. In the **`היסטוריית הקלטות`** tab you can play back the original recording (`השמעת הקלטה`), load the draft (`טעינה לטיוטה`), copy text, or **re-transcribe (`תמלול מחדש`)** with your currently selected engines and mode.

## Phone companion & encrypted delivery

Open TypeBridge, create a pairing code, then choose the QR connection action in the Android app's settings. Confirm the computer name on the phone. Both devices need internet access. They can be on different networks. Closing the window keeps the floating pill and phone receiver active in the tray; choose Exit in the tray menu to stop them.

Select the destination text field in a supported application, then dictate from the desktop or send the reviewed draft from the phone. TypeBridge keeps the existing caret and selection. It never activates another application or presses Enter to submit. Passwords, read-only controls, terminals and Windows security boundaries are excluded. Pausing the receiver prevents new deliveries. The phone retains uncertain drafts rather than replaying them.

The settings tab offers a practice field and encrypted storage for OpenAI, ElevenLabs, Gemini and Qwen API keys.

Qwen ASR uses `qwen-audio-3.1-asr-flash` with a matching Model Studio regional credential and endpoint. Translation application keys can be used only when that account also permits ASR. Token Plan credentials have a separate endpoint and model entitlement, so they are not interchangeable with ordinary Model Studio keys.

Failed transcription shows the affected provider and a local explanation of billing, access, rate-limit or timeout errors. Each ASR audio segment can wait up to 120 seconds, followed by up to 90 seconds for the AI editor/judge when enabled. Successful segments, live WAV files, and emergency History fallback entries remain saved on disk for replay or re-transcription. Changing the selected providers before retry starts a new operation with those providers.

Each paired phone has a separate revocable credential. QR invitations expire after five minutes and admit one installation. Requests and responses are encrypted between the phone and computer with RSA-OAEP-SHA256 and AES-256-GCM. The relay routes ciphertext; provider credentials stay on the computer. Device names and last-seen times are saved locally. The relay does see network metadata and ciphertext sizes. The computer must be awake and the tray application running.

## Data and updates

Application data is in `%LOCALAPPDATA%\TypeBridge`, separate from installed program files. Updates preserve pairing, provider settings, preferences, saved recordings and delivery deduplication records. Releases include version and commit metadata and SHA-256 checksums. This preview has no code-signing certificate, so Windows may display an unknown-publisher prompt.

## Validation scope

The backend checks cover authenticated pairing, expiration, revocation, device isolation, ciphertext tampering, a real local Cloudflare Worker/WebSocket round trip, persistent recording storage, failed-transcription audio retention, `/api/history/audio` streaming, and `/api/history/retranscribe`. Background Windows fixtures exercise plain native Edit, multiline Edit and RichEdit caret insertion with Hebrew, English and emoji, plus non-activating `FloatingBarWindow` focus preservation, waveform delta calculation, modifier-release gating, and DPI-aware PNG UI self-tests.

These checks do not establish compatibility with every application. Browser editors and applications exposing incomplete accessibility patterns may return an uncertain result. Elevated applications and secure desktops are intentionally not bypassed.
