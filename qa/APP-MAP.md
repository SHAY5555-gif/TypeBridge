# TypeBridge App Map

Android live dictation, writing tools and desktop compatibility. Published checks use a disposable editor, synthetic speech and separate test accounts. Store recordings, logs and enrollment details outside the repository. A verified date records an observed run on the stated surface. Review any later changes to that surface before release.

## Prefix registry

| Prefix | Area |
|---|---|
| IME | Android keyboard |
| TRN | Translation and language choice |
| TXT | AI and writing tools |
| MIC | Recording and transcription |
| GLB | Layout and accessibility |
| FLOW | End-to-end use and update continuity |
| PASTE | Phone and desktop paste into Windows |

## Desktop dictation on Windows and macOS

Verify from Studio, the floating capsule and the configured shortcut. Use separate profiles, synthetic phrases and a disposable editor. A simulated desktop bridge can verify Studio controls and states. Physical microphone capture and insertion require a separate native check.

| ID | Steps and expected result | Status |
| --- | --- | --- |
| DESK-LIVE-01 | On the draft screen select live, per-language or full transcription. Reload. Confirm the selected mode persists. An old Hebrew dictation profile with only ElevenLabs and the old English-only list migrates once. Explicit off and custom lists remain unchanged. | PASS |
| DESK-LIVE-02 | Start a Hebrew, English or Chinese dictation. Confirm connecting, live preview and a final aligned result. Stop, cancel or disconnect. A partial, unclear speech, missing words or mixed languages must use the full recording. Cancel publishes nothing. | NEEDS-VERIFY |
| DESK-LIVE-03 | Stop A. While A is processing start B from the record button, floating capsule or shortcut. Finish B first. The count remains accurate, recording continues and each result reaches history once. Draft and paste follow stop order. Cancel B and repeat with a failed first job. A third job can wait for a slot. | NEEDS-VERIFY |
| DESK-LIVE-04 | Translate clear speech to the chosen target or polish it. Confirm the original remains available. An unsuccessful transformation must never paste the source. Retry full transcription from history. | NEEDS-VERIFY |
| DESK-LIVE-05 | Open AI tools on a draft. Try translation, summary, shorten, paragraphs, bullets, emoji and a custom instruction. Undo. Test blank input, changing drafts and repeated actions. New edits must survive an older result. | PASS |
| DESK-LIVE-06 | Change the remote destination while a job is pending. Retain the result without automatic insertion into a different device. Recheck PASTE-101 through PASTE-104 before release. | NEEDS-VERIFY |
| DESK-LIVE-07 | For Hebrew or Chinese select fast translation. Verify opt-in, provider availability, per-clip settings, translation on both recognition paths, retry and manual AI translation. Check that a failed translation preserves the source. | NEEDS-VERIFY |
| DESK-LIVE-08 | Open TypeBridge Preview from its separate Mac bundle. Confirm the Preview badge, isolated settings and history, no imported provider keys and no default paste. Use the Studio button twice. Verify that shortcuts stay local to Preview and the standard app still opens pairing links. | NEEDS-VERIFY |
| DESK-LIVE-09 | Open the separate Windows Preview while the regular app is installed. Confirm no global shortcut monitor, voice activation, automatic paste or floating bar by default. Start an overlapping pair from Studio. Check that enabling paste during a pending clip or disabling it before a retry completes prevents insertion. Verify a busy Preview port receives no requests. Confirm the regular app still handles its own shortcuts. | NEEDS-VERIFY |

See [desktop Preview results](reports/2026-12-17-desktop-live.md) for test methods, synthetic data and the remaining physical checks. A pass for controls covers the isolated Studio and native service fixtures only.

## Paste into Windows before production

Treat both sends as release blockers on every candidate. Use isolated test accounts, an empty Windows Codex composer and distinct synthetic markers. Never submit the message. Only remove the exact marker if the editor and its contents are unchanged. Keep personal data, screen captures, marker text and device identifiers out of the record.

- PASTE-101 [NEEDS-VERIFY] From a physical Android phone, open a draft, select the connected Windows computer and send it using the normal paired route. Check the field and the final status on the phone.
- PASTE-102 [NEEDS-VERIFY] From the computer connected over Remote Desktop, use the usual TypeBridge handoff to the same Windows receiver. Verify the text inside the remote editor and the receipt on the sender.
- PASTE-103 [NEEDS-VERIFY] For both sends, verify exact multilingual text once, unchanged clipboard and no submission. Reconnect the receiver and confirm no replay. A queued job, an emulator or a mock receipt cannot establish a pass.
- PASTE-104 [NEEDS-VERIFY] In a disposable editor test multiline text, a changed target, read-only and password fields, a slow provider and a replaced clipboard. Require no wrong-field insertions and no retry after partial input.

Record the two live observations privately in `.local/paste-release.json` or set `TYPEBRIDGE_PASTE_REPORT` to the local JSON file. Use the full tested Git SHA for `commit`. Both `android` and `desktop` objects must record `target` as `windows-codex`, the final sender `state`, the observed `insertions` count and the booleans `exactText`, `submitted`, `clipboardUnchanged` and `replayed`. Also record `physicalPhone` for Android and `remoteSession` for desktop.

For PASTE-104 add a `safety` object with individual pass or fail booleans named `multiline`, `focusChange`, `readOnly`, `password`, `slowProvider` and `clipboardChange`. Include the observed results in the private test report.

Run `node scripts/verify-paste-release.mjs` on the clean candidate and again on merged primary before release. A different source tree invalidates the record. Windows release packaging runs this check automatically. The check validates the recorded observations. A human must still review the actual test results and approve the release.

## Keyboard in a text field

- IME-101 [VERIFIED 2026-12-16] Type alternating letters quickly and press backspace. Each intended letter appears once and only the last one disappears.
- IME-102 [VERIFIED 2026-12-16] Switch through Hebrew and English to Chinese. Type nihao, choose 你好 and reopen the editor. No unfinished Pinyin remains.
- IME-103 [VERIFIED 2026-12-16] Delete part of a Pinyin prefix and switch language. The unconfirmed syllable stays out of the field and the next letter works.
- IME-104 [VERIFIED 2026-12-16] Press two different keys before releasing either, then lift in reverse order. The editor receives both letters once, in press order.
- IME-105 [VERIFIED 2026-12-16] Double tap a terminal Pinyin candidate above the translation control. Only the selected text is inserted and the translation mode stays unchanged.
- IME-106 [VERIFIED 2026-12-16] Double tap a terminal candidate above the clipboard control. The clipboard stays closed.
- IME-107 [VERIFIED 2026-12-16] Select a candidate, then immediately tap a different toolbar button. The intended panel opens on the first tap.
- IME-108 [VERIFIED 2026-12-16] Type ni during recording. Stop and cancel remain available. Selecting 你 inserts that character without the Latin prefix.
- IME-109 [VERIFIED 2026-12-16] Switch from the numeric panel to the second symbol page and back. The previous alphabet returns with no stray symbol.
- IME-110 [VERIFIED 2026-12-16] Hold backspace, release it and type again. Deletion stops on release and leaves the new letter in place.
- IME-111 [VERIFIED 2026-12-16] Tap Shift, a and b before the next frame. The field contains Ab. Overlapping contacts preserve press order in either release order.
- IME-112 [VERIFIED 2026-12-16] Tap Shift twice and type two letters immediately. Both letters are uppercase. The next Shift turns Caps Lock off.
- IME-113 [VERIFIED 2026-12-16] Switch to numbers and type 12 without a pause. Switch back, tap the globe twice and type. Both page changes take effect before the next tap. Holding the globe opens the keyboard picker.

## Voice translation and offline language packs

- TRN-101 [VERIFIED 2026-12-16] Enable translation, reopen the input field, then turn it off. The banner and toolbar selection agree after every transition.
- TRN-102 [VERIFIED 2026-12-16] Open the target from the banner, select Mandarin and return to the keyboard. The selected destination is visible.
- TRN-103 [VERIFIED 2026-12-16] Dictate Hebrew with Mandarin selected. Chinese text follows the existing prefix exactly once. Disable translation and dictate again to obtain the original language.
- TRN-104 [VERIFIED 2026-12-16] Search for zh in the draft translation picker. Select Mandarin. After reopening, the title, count and undo action describe a translation.
- TRN-105 [VERIFIED 2026-12-16] Request local translation without a model. The source remains editable and the app explains how to download the missing languages.
- TRN-106 [VERIFIED 2026-12-16] Download both models in settings, reopen and disconnect the test device. Hebrew to Chinese and Chinese to Hebrew each return a result.
- TRN-107 [VERIFIED 2026-12-16] Give the offline action a mixed Hebrew and Chinese sentence. It preserves the text and explains the language limit.
- TRN-108 [VERIFIED 2026-12-16] Enable fast translation. A Hebrew sentence with a time and location translates to Chinese and preserves both details.
- TRN-109 [VERIFIED 2026-12-16] Simulate a translation outage. The original text remains available.
- TRN-110 [VERIFIED 2026-12-16] With both models installed and the network off, translate a morning appointment from Mandarin to Hebrew and back. Keep the clock time and place. If a clock time disappears, keep the source.
- TRN-111 [VERIFIED 2026-12-16] In keyboard settings, tap fast translation on and off without leaving. The visible state follows each tap. Reopen with Mandarin selected and check the Qwen label.

## Writing actions

- TXT-101 [VERIFIED 2026-12-16] Open AI in the keyboard, type a custom instruction and cancel. The original field stays intact and the command never appears there.
- TXT-102 [VERIFIED 2026-12-16] Use the local translation action with 你好 and installed models. The field changes to Hebrew once and the keyboard returns.
- TXT-103 [VERIFIED 2026-12-16] Run a writing action on an empty field. The user can resume typing without extra text.
- TXT-104 [VERIFIED 2026-12-16] In the main draft, ask for bullets. A formatted list replaces the draft and Undo restores the exact prior text.
- TXT-105 [VERIFIED 2026-12-16] Polish the same draft. Check the polish label and restore the source in one tap.
- TXT-106 [VERIFIED 2026-12-16] Ask the main editor to add one sun emoji. The result has one sun and the undo action restores the source.
- TXT-107 [VERIFIED 2026-12-16] Select a phrase in a longer field and request an edit. Only the selection may change.
- TXT-108 [VERIFIED 2026-12-16] Edit the field or change its focus while a request is pending. A late reply must preserve the newer text.
- TXT-109 [VERIFIED 2026-12-16] Open the keyboard on a password field. No writing action may send that field to a service.
- TXT-110 [VERIFIED 2026-12-16] Summarize a multi-sentence field. The shorter version retains the main point, place and time.
- TXT-111 [VERIFIED 2026-12-16] Request an edit that returns the same text. Keep the selection or existing undo state and report no change.

## Recording and fallback

- MIC-101 [VERIFIED 2026-12-16] Dictate a clear Hebrew sentence with live speech enabled. A partial result appears before stop. Only the final sentence goes to the field.
- MIC-102 [VERIFIED 2026-12-16] Dictate Hebrew and Chinese together. The full recording recovers both sections when the stream misses one. No duplicate is inserted.
- MIC-103 [VERIFIED 2026-12-16] Cancel recording from the keyboard after typing. The current field remains unchanged when the network reply arrives.
- MIC-104 [VERIFIED 2026-12-16] Disable live dictation, close settings and record. No incremental result is shown. Full processing begins after stop.
- MIC-105 [VERIFIED 2026-12-16] Dictate a clear English sentence with live speech enabled. One final English sentence appears.
- MIC-106 [VERIFIED 2026-12-16] Dictate a clear Mandarin sentence with live speech enabled. One final Chinese sentence appears.
- MIC-107 [VERIFIED 2026-12-16] Interrupt recognition, reopen and retry. The original recording remains available until successful processing.
- MIC-108 [VERIFIED 2026-12-16] Dictate in the desktop receiver. A clear final sentence should appear once. A mixed or incomplete result should invoke full processing.
- MIC-109 [VERIFIED 2026-12-16] Stop after a silent live recording. The app explains that it did not hear audio. Existing text and any previous retry stay unchanged.
- MIC-110 [VERIFIED 2026-12-16] Repeat with a softly spoken sentence. The original words remain eligible for transcription.
- MIC-111 [VERIFIED 2026-12-16] In keyboard settings, turn live dictation off and back on. Check the visible label, the stored value and the state after reopening.

## Layout

- GLB-101 [VERIFIED 2026-12-16] At 320 dp with enlarged text, inspect the keyboard, language region chips and action panel. Each label is readable without clipping or overlap.
- GLB-102 [VERIFIED 2026-12-16] Resize a running Android editor between cover and inner display sizes in the emulator. Text and actions survive both transitions.
- GLB-103 [VERIFIED 2026-12-16] Open AI after a key release and return from the Mandarin picker. A released key must lose its highlight.
- GLB-104 [VERIFIED 2026-12-16] On a physical foldable, request the inner and cover displays through Android while editing a temporary query. Check the letter bounds and resume typing on return. Mechanical hinge movement is a separate check.
- GLB-105 [VERIFIED 2026-12-16] Open the language search with the keyboard visible on a short screen. Cancel remains reachable and returns to the same draft.

## Upgrade and connectivity

- FLOW-101 [VERIFIED 2026-12-16] Install a locally signed QA update over build 39 with the same signing identity. Draft, keyboard draft, history, permissions and pending recording survive restart.
- FLOW-102 [NEEDS-VERIFY] Repeat the upgrade with both builds signed by Play. Verify recording bytes, retry progress and the settings the user chose.
- FLOW-103 [NEEDS-VERIFY] When the official cloud address cannot connect, a signed-in user should be able to dictate via the alternate address and see one result.
- FLOW-104 [VERIFIED 2026-12-16] Choose an unreachable manual server and retry. Recovery must remain on the selected destination.
- FLOW-105 [VERIFIED 2026-12-16] Retest the previous Android client against the candidate service. Existing full dictation and rewrite should still complete.
- FLOW-106 [VERIFIED 2026-12-16] On a phone, fail over before sending a request to the protected standby address. Check the server version and repeat the request directly.
- FLOW-107 [VERIFIED 2026-12-16] Use the phone keyboard to type hello in a temporary language filter. Ask AI to translate it to Mandarin. One greeting appears and the keyboard returns.
- FLOW-108 [VERIFIED 2026-12-16] Over build 40, install a QA update with the previous Android implementation and a higher version code. Check drafts, history, settings, recordings and retry state after relaunch.
