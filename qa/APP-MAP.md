# TypeBridge App Map

Android live dictation, writing tools and desktop compatibility. Published checks use a disposable editor, synthetic speech and separate test accounts. Store recordings, logs and enrollment details outside the repository. A verified date records an observed run on the stated surface. Review any later changes to that surface before release.

The latest Android rotation checks used source `2bd5449071be`. See [interrupted microphone and rotation checks](reports/2026-12-27-android-interruption.md) for the builds, entry points and limits. The [first rotation report](reports/2026-12-27-android-rotation.md) records the earlier private installation. Six independent workflows cover MIC-208 through MIC-212 and FLOW-202. MIC-213 uses an isolated recording fixture. Additional checks cover GLB-102 and TRN-103.

The [previous control checks, 2026-12-26](reports/2026-12-26-controls-mic.md) remain available for comparison. Older dates are historical. Treat earlier keyboard, recording, language and delivery results as NEEDS-VERIFY on this build. Physical fold, Play upgrades and real desktop delivery need separate checks.

## Prefix registry

| Prefix | Area |
|---|---|
| IME | Android keyboard |
| TRN | Translation and language choice |
| TXT | AI and writing tools |
| MIC | Recording and transcription |
| GLB | Layout and accessibility |
| FLOW | End-to-end use and update continuity |

## Keyboard in a text field

- IME-101 [VERIFIED 2026-12-16] Type alternating letters quickly and press backspace. Each intended letter appears once and only the last one disappears.
- IME-102 [VERIFIED 2026-12-19] Switch through Hebrew and English to Chinese. Type nihao, choose 你好 and reopen the editor. No unfinished Pinyin remains.
- IME-103 [VERIFIED 2026-12-19] Delete part of a Pinyin prefix and switch language. The unconfirmed syllable stays out of the field and the next letter works.
- IME-104 [VERIFIED 2026-12-16] Press two different keys before releasing either, then lift in reverse order. The editor receives both letters once, in press order.
- IME-105 [VERIFIED 2026-12-19] Double tap a terminal Pinyin candidate above the translation control. Only the selected text is inserted and the translation mode stays unchanged.
- IME-106 [VERIFIED 2026-12-19] Double tap a terminal candidate above the clipboard control. The clipboard stays closed.
- IME-107 [VERIFIED 2026-12-19] Select 你好 and immediately tap the settings button at a different position without a pause. The word appears once and the settings panel opens on the first tap.
- IME-108 [NEEDS-VERIFY] Type ni during recording. Stop and cancel remain available. Selecting 你 inserts that character without the Latin prefix.
- IME-109 [VERIFIED 2026-12-16] Switch from the numeric panel to the second symbol page and back. The previous alphabet returns with no stray symbol.
- IME-110 [VERIFIED 2026-12-16] Hold backspace, release it and type again. Deletion stops on release and leaves the new letter in place.
- IME-111 [VERIFIED 2026-12-16] Tap Shift, a and b before the next frame. The field contains Ab. Overlapping contacts preserve press order in either release order.
- IME-112 [VERIFIED 2026-12-16] Tap Shift twice and type two letters immediately. Both letters are uppercase. The next Shift turns Caps Lock off.
- IME-113 [VERIFIED 2026-12-16] Switch to numbers and type 12 without a pause. Switch back, tap the globe twice and type. Both page changes take effect before the next tap. Holding the globe opens the keyboard picker.
- IME-114 [VERIFIED 2026-12-19] Choose Chinese under typing language at the top of keyboard settings. The keys return immediately, the spacebar reads 中文 · 拼音 and the speech and translation choices are unchanged. Reopen the editor and verify the selected layout.
- IME-115 [VERIFIED 2026-12-19] With multiple TypeBridge languages enabled in Android, choose Chinese in the system picker. Type zhongguo and press space. The field shows 中国. Press ABC and check the picker, then choose Chinese again. The keyboard follows each selection.
- IME-116 [VERIFIED 2026-12-19] Type nihaow and press space. Only 你好 enters the editor. Press space again, complete the remaining syllable with o and press Enter. The result is 你好我 without a line break or Latin letters.
- IME-117 [VERIFIED 2026-12-19] Type nihao and inspect the first candidate. Select the explicit ABC option to insert nihao literally. Type xiexie and a period to append 谢谢。 without leaving Chinese mode.
- IME-118 [VERIFIED 2026-12-19] Disable Chinese on the globe key and verify the Hebrew and English cycle. Enable it again. The Chinese layout opens immediately and remains available from the globe.
- IME-119 [VERIFIED 2026-12-19] Move from an unfinished syllable to a password field. No candidates carry over. Letters and punctuation stay literal there. Return to a regular editor and confirm Chinese composition still works.
- IME-120 [VERIFIED 2026-12-19] Swipe horizontally through Pinyin suggestions. The row scrolls without inserting anything. Tap a visible alternative and verify a single insertion.

## Voice translation and offline language packs

- TRN-101 [NEEDS-VERIFY] Enable translation, reopen the input field, then turn it off. The banner and toolbar selection agree after every transition.
- TRN-102 [VERIFIED 2026-12-16] Open the target from the banner, select Mandarin and return to the keyboard. The selected destination is visible.
- TRN-103 [VERIFIED 2026-12-27] Dictate Hebrew with Mandarin selected. Chinese text follows the existing prefix exactly once. Disable translation and dictate again to obtain the original language.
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

- MIC-101 [NEEDS-VERIFY] Dictate a clear Hebrew sentence with live speech enabled. A partial result appears before stop. Only the final sentence goes to the field.
- MIC-102 [NEEDS-VERIFY] Dictate Hebrew and Chinese together. The full recording recovers both sections when the stream misses one. No duplicate is inserted.
- MIC-103 [NEEDS-VERIFY] Cancel recording from the keyboard after typing. The current field remains unchanged when the network reply arrives.
- MIC-104 [NEEDS-VERIFY] Disable live dictation, close settings and record. No incremental result is shown. Full processing begins after stop.
- MIC-105 [NEEDS-VERIFY] Dictate a clear English sentence with live speech enabled. One final English sentence appears.
- MIC-106 [NEEDS-VERIFY] Dictate a clear Mandarin sentence with live speech enabled. One final Chinese sentence appears.
- MIC-107 [NEEDS-VERIFY] Interrupt recognition, reopen and retry. The original recording remains available until successful processing.
- MIC-108 [VERIFIED 2026-12-16] Dictate in the desktop receiver. A clear final sentence should appear once. A mixed or incomplete result should invoke full processing.
- MIC-109 [NEEDS-VERIFY] Stop after a silent live recording. The app explains that it did not hear audio. Existing text and any previous retry stay unchanged.
- MIC-110 [NEEDS-VERIFY] Repeat with a softly spoken sentence. The original words remain eligible for transcription.
- MIC-111 [VERIFIED 2026-12-16] In keyboard settings, turn live dictation off and back on. Check the visible label, the stored value and the state after reopening.

## Layout

- GLB-101 [VERIFIED 2026-12-16] At 320 dp with enlarged text, inspect the keyboard, language region chips and action panel. Each label is readable without clipping or overlap.
- GLB-102 [VERIFIED 2026-12-27] Resize a running Android editor between cover and inner display sizes in the emulator. Text and actions survive both transitions.
- GLB-103 [VERIFIED 2026-12-16] Open AI after a key release and return from the Mandarin picker. A released key must lose its highlight.
- GLB-104 [NEEDS-VERIFY] On a physical foldable, request the inner and cover displays through Android while editing a temporary query. Check the letter bounds and resume typing on return. Mechanical hinge movement is a separate check.
- GLB-105 [VERIFIED 2026-12-16] Open the language search with the keyboard visible on a short screen. Cancel remains reachable and returns to the same draft.

## Toolbar feedback and recording controls

- IME-201 [VERIFIED 2026-12-26] In an empty field, tap Polish, then Settings before the hint expires. All actions remain in place, the hint clears on the first touch and Settings opens.
- IME-202 [VERIFIED 2026-12-26] Open Tools, Settings and the full speech language list. Use the panel and system Back controls to return one step at a time. Switch between AI, clipboard and Settings, then reopen the field. No previous panel appears.
- IME-203 [NEEDS-VERIFY] Long-press the mic. Open the language, writing mode and engine choices, including engine settings. Check that Back returns to the expanded panel and Keyboard returns to the keys. The hint describes the selected mode and the current field. The keyboard process stays alive.
- TRN-201 [VERIFIED 2026-12-26] In Settings, turn translation on and off from the toolbar. The selected mode and target controls update on each tap. Choose Mandarin in the full picker and check the destination after reopening.
- TRN-202 [VERIFIED 2026-12-26] Inspect the default speech and target lists. Speech starts with Hebrew, English and Mandarin. Translation starts with English, Hebrew and Mandarin. Selecting a language returns to the opening panel.
- MIC-201 [NEEDS-VERIFY] Block microphone access before tapping Record. If Android asks to unblock, cancel its prompt. Expect a red muted warning. Restore access, check that the warning goes away and cancel the take.
- MIC-202 [NEEDS-VERIFY] Dictate synthetic speech, block the microphone during capture, then restore access. Check the red warning and recovery. Stop and verify that speech before the interruption survives.
- MIC-203 [NEEDS-VERIFY] Feed over three seconds of digital zeros without a system mute. Check the distinct red no-input notice. Supply speech and check that the notice clears.
- MIC-204 [NEEDS-VERIFY] Start with existing text. Cancel during recording, then record and stop another take. Cancel during processing. Neither changes the field. Start again immediately and wait past the first response.
- MIC-205 [NEEDS-VERIFY] In expanded dictation, cancel a take during processing. Record again and inspect the draft, its details and AI menu. Back returns to the draft. Only explicit insertion changes the field.
- MIC-206 [NEEDS-VERIFY] In the Android app start with a draft. Cancel while recording and during a delayed transcription, then finish another recording. The draft gets only the last result and nothing is sent automatically. Cancelling a retry restores the saved recording and its hint.
- MIC-207 [VERIFIED 2026-12-26] With the floating control on a disposable profile, check the muted warning and cancel during both recording and processing. Verify unchanged field contents and recovery of the idle control.
- GLB-201 [NEEDS-VERIFY] Check a narrow display with larger text and both landscape rotations. Tap and long-press the mic. At 320 dp and 135% font scale the warning, Cancel, Stop and expanded navigation must fit without clipping or scrolling. Tap Keyboard as the cancellation hint expires.
- FLOW-201 [NEEDS-VERIFY] With voice translation to Mandarin enabled, tap Polish on an empty field, then immediately record a synthetic Hebrew phrase. Stop, wait and reopen. Exactly one Chinese result should be in the field and the selected mode should persist.

## Rotation during Android dictation

Reach the keyboard and the expanded panel from a disposable text field in the Voice Preview. Use only synthetic audio with the host microphone off. Use two different spoken segments so the test can detect missing audio.

- MIC-208 [VERIFIED 2026-12-27] Start from a field with a short prefix, dictate in portrait, turn to landscape, supply a second segment and turn back. Only Stop completes the recording. Both parts appear once after the prefix.
- MIC-209 [VERIFIED 2026-12-27] Rotate after Stop while processing is visible. The pending take remains cancellable until completion. One result appears in the original field and survives rotating back.
- MIC-210 [VERIFIED 2026-12-27] Long press the keyboard microphone. Use expanded recording across both orientations. Turn again with the unsent draft open. Keep the draft and Insert visible. Only Insert changes the original field.
- MIC-211 [VERIFIED 2026-12-27] In the app, start or append to a draft, rotate while recording and return. Check the original draft, uninterrupted capture, no automatic delivery and one result after explicit Stop.
- MIC-212 [VERIFIED 2026-12-27] Rotate during recording, cancel, and start another take immediately. Keep the original field unchanged until the new take finishes. No late words from the cancelled take may appear.
- MIC-213 [VERIFIED 2026-12-27] In an isolated Android instrumentation run, interrupt the microphone after an orientation change. If a readable part was recorded, display the interruption and Retry. Reopen the app and use Retry. Process that retained part exactly once, never send automatically and never offer an empty file.
- FLOW-202 [VERIFIED 2026-12-27] Enable translation to Mandarin in the voice toolbar. Rotate during Hebrew dictation. Keep the destination selected and insert the translation once. Turn translation off and verify plain dictation is still available.

## Upgrade and connectivity

- FLOW-101 [VERIFIED 2026-12-16] Install a locally signed QA update over build 39 with the same signing identity. Draft, keyboard draft, history, permissions and pending recording survive restart.
- FLOW-102 [NEEDS-VERIFY] Repeat the upgrade with both builds signed by Play. Verify recording bytes, retry progress and the settings the user chose.
- FLOW-103 [NEEDS-VERIFY] When the official cloud address cannot connect, a signed-in user should be able to dictate via the alternate address and see one result.
- FLOW-104 [VERIFIED 2026-12-16] Choose an unreachable manual server and retry. Recovery must remain on the selected destination.
- FLOW-105 [VERIFIED 2026-12-16] Retest the previous Android client against the candidate service. Existing full dictation and rewrite should still complete.
- FLOW-106 [VERIFIED 2026-12-16] On a phone, fail over before sending a request to the protected standby address. Check the server version and repeat the request directly.
- FLOW-107 [VERIFIED 2026-12-16] Use the phone keyboard to type hello in a temporary language filter. Ask AI to translate it to Mandarin. One greeting appears and the keyboard returns.
- FLOW-108 [NEEDS-VERIFY] Over build 40, install a QA update with the previous Android implementation and a higher version code. Check drafts, history, settings, recordings and retry state after relaunch.
