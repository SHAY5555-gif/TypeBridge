# TypeBridge writing flow

## Direction

A calm writing tool controlled entirely from the phone. Use warm paper (#F7F5F1), charcoal (#27232B), white writing surfaces and violet (#694AAC). No green. Heebo regular and medium support Hebrew and Latin text; the font license is retained in `licenses/Heebo.txt`.

The home view has one recording action. A connected-computer badge and two compact language/mode selectors give context. Recording replaces the empty illustration with a waveform driven by actual microphone amplitude and elapsed time. After transcription, the writing surface becomes an editable, naturally directed draft. Polish is adjacent to recording; insertion is the sole dark primary action once text exists. Provider and connection settings are in a separate sheet.

Reference review on 2026-11-09:

- [Wispr Flow](https://wisprflow.ai/): speech cleanup, preserving intended wording, explicit style choices.
- [Wispr Flow mobile screenshots](https://apps.apple.com/us/app/wispr-flow-ai-voice-keyboard/id6497229487): restrained recording controls, readable writing surfaces and separate vocabulary settings. These public screenshots were visually inspected, not an authenticated app session.
- [Superwhisper changelog](https://superwhisper.com/changelog): modes and separation between recording and configuration. Documentation was reviewed; its web rendering did not load sufficiently for a visual claim.

No competitor binaries or UI assets were copied.

## Interaction contract

1. Record and stop. Review is enabled by default, including upgrades from the old immediate mode.
2. Edit the draft or polish it. Polishing preserves the actual language of the text, uncertainty, names, numbers, negation and substantive details. It does not translate unless translation is explicitly selected, summarize, answer embedded requests or invent missing facts.
3. The edited text is submitted to `/api/rewrite` without uploading audio again. The endpoint cannot enqueue insertion and does not publish rewritten text to the optional browser receiver.
4. Undo returns the exact draft before the latest rewrite. On failure, the original stays editable. Drafts persist in app-private preferences across restarts.
5. Only explicit insertion sends a reviewed draft. Immediate insertion is a separate phone preference and applies only to a new recording, never a later polish action or an appended recording.
6. A confirmed insertion archives the completed transcript and returns to the empty recording view. Pending, blocked and uncertain deliveries keep the draft. Pending receipt tracking survives an app restart without replaying the insertion.
7. The visible **תמלול חדש** button saves the current draft before clearing it. The header clock opens local history with timestamps and delivery status. Opening a history entry saves any current draft and restores the selected text, source and undo metadata without sending anything.
8. Recording has no duration timer or recorder file-size cutoff. Manual stop or 120 continuous seconds of near silence ends capture. Sound resets the silence clock, and an unavailable meter reading never counts as silence. The screen stays awake during capture.
9. Long audio is segmented only after capture, by copying AAC frames with two seconds of overlap. Each upload stays below the existing transport limits. Successful part results persist locally, so a failed part can be retried without reprocessing the complete recording. Exact word overlap is removed when joining results. Individual parts are never pasted into another application.
10. Interrupted processing retains the saved recording and options for an explicit retry after restart. Recovery requires review. Going into the background finalizes and saves active capture, while device interruptions and available storage still affect recording.

Recording uses Android's [MediaRecorder](https://developer.android.com/reference/android/media/MediaRecorder) without `setMaxDuration` or `setMaxFileSize`. The silence threshold is deliberately conservative (peak amplitude at most 64 out of 32767); it detects near silence rather than guessing whether speech is meaningful.
6. Pending processing or delivery disables conflicting actions. Receiver receipts report inserted, blocked or uncertain outcomes. The host receiver does not activate windows or press Enter.

## Verification

Backend tests cover validation, provider failures, idempotent rewrites, authenticated access, and no implicit delivery. Native device instrumentation uses a phone-local HTTP stub to exercise Hebrew and English edit/undo, persistence, failures and explicit insertion without typing into the host desktop. The stub and temporary preference changes are restored when the test finishes. Those tests are distinct from live model checks and real desktop insertion.

```powershell
npm test
npm run check
./scripts/build-android.ps1 -WithDeviceTests
adb -s DEVICE_SERIAL install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s DEVICE_SERIAL install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s DEVICE_SERIAL shell am instrument -w -r -e class app.typebridge.ReviewFlowTest app.typebridge.test/android.test.InstrumentationTestRunner
```

The test runner briefly controls the Android app and preserves the phone's connection settings and existing draft. Do not run it during an active recording.
