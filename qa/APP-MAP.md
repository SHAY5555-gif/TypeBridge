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
| SET | Android settings |
| FLOW | End-to-end use and update continuity |

## Keyboard in a text field

- IME-101 [VERIFIED 2026-12-16] Type alternating letters quickly and press backspace. Each intended letter appears once and only the last one disappears.
- IME-102 [VERIFIED 2026-12-19] Switch through Hebrew and English to Chinese. Type nihao, choose 你好 and reopen the editor. No unfinished Pinyin remains.
- IME-103 [VERIFIED 2026-12-19] Delete part of a Pinyin prefix and switch language. The unconfirmed syllable stays out of the field and the next letter works.
- IME-104 [VERIFIED 2026-12-16] Press two different keys before releasing either, then lift in reverse order. The editor receives both letters once, in press order.
- IME-105 [VERIFIED 2026-12-19] Double tap a terminal Pinyin candidate above the translation control. Only the selected text is inserted and the translation mode stays unchanged.
- IME-106 [VERIFIED 2026-12-19] Double tap a terminal candidate above the clipboard control. The clipboard stays closed.
- IME-107 [VERIFIED 2026-12-19] Select 你好 and immediately tap the settings button at a different position without a pause. The word appears once and the settings panel opens on the first tap.
- IME-108 [VERIFIED 2026-12-16] Type ni during recording. Stop and cancel remain available. Selecting 你 inserts that character without the Latin prefix.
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

## Android settings

Reach the list from the voice panel gear or the full settings action in the engine picker. Use a disposable Android profile and a local provider fixture for writes.

- SET-101 [NEW] Open the settings gear on a draft. The searchable list replaces only the settings dialog. Close it to recover the same draft.
- SET-102 [NEW] Open full settings from the engine picker. The same list is reachable and Back closes it.
- SET-103 [NEW] Search for the Hebrew reasoning label, open the translation model row and go back. The original filter remains visible.
- SET-104 [NEW] Search for an unknown term, then clear it. The empty message disappears and all groups return.
- SET-105 [NEW] Scroll to the last group and open the account. Android Back restores the list position and the RTL alignment of the descriptions.
- SET-106 [NEW] Choose a speech language. Its summary and the original editor agree after closing and reopening settings.
- SET-107 [NEW] Change writing mode and translation destination. The labels follow the confirmed selections. Cancel leaves the previous choice intact.
- SET-108 [NEW] Open transcription engines and check a second provider. All three remain selectable, the editor summary updates and the selection persists.
- SET-109 [NEW] Without an active provider, the model, reasoning and speed rows explain why they are unavailable. Open account help, then return to the model page.
- SET-110 [NEW] With a connected test provider, select a translation model. The returned label survives reopening settings.
- SET-111 [NEW] Change reasoning effort. The new label persists without changing model or speed.
- SET-112 [NEW] Cancel a processing speed choice, then select a new speed. Only the confirmed choice persists.
- SET-113 [NEW] Open recording and paste. Changing automatic paste or the silence stop must not change the other switch. Verify both after reopening.
- SET-114 [NEW] Open languages and translation. Toggle live transcription and fast translation independently. Reopen to check both choices and the original target.
- SET-115 [NEW] Locate the offline language download and the translation attribution. After download the control reports availability or offers another attempt.
- SET-116 [NEW] Edit the writing context and save. After relaunch only the supplied context is in the field. Searching the index for a unique context term returns no match.
- SET-117 [NEW] Open device storage. Change history retention and local audio retention independently. Reopen and check each state.
- SET-118 [NEW] Open saved audio and transcript history from storage. Return without changing the current draft. The history shortcut opens the same history.
- SET-119 [NEW] Open computer connection and expand advanced details. The connection code is masked. Invalid input shows a recoverable message.
- SET-120 [NEW] Choose the QR pairing action, then cancel before scanning. Return to the connection section without changing the destination.
- SET-121 [NEW] Open keyboard and floating dictation. Check the microphone, enable, select and accessibility controls. Decline the disclosure without enabling the service.
- SET-122 [NEW] Check the signed-out account actions, privacy policy and account deletion request entry. Do not submit any account action.
- SET-123 [NEW] Check the signed-in account for provider keys, model options and sign-out. Confirm the same selection as on the model page without signing out.
- SET-124 [NEW] With Android in both light and dark modes, verify Settings and the model picker match the editor. Check narrow screens with enlarged Hebrew text. Titles, control labels, version and back actions stay readable and reachable.
- SET-125 [NEW] After settings closes, start recording with a connected test receiver. Controls stay on the original voice panel. Stop and review without sending.
- SET-126 [NEW] After an in-place Preview update, open settings from the original gear. Check that preferences, existing draft and the separate regular installation are preserved.
- SET-201 [NEW] Independently read the three submitted model fields on the test server. Cancel must send no update and each confirmed selection must write only its own field.
- SET-202 [NEW] Recreate the activity after edits and read the saved live transcription, fast translation, paste, silence-stop and context values. The language target stays unchanged.
- SET-203 [NEW] Search, navigate and dismiss over an existing draft. Read the original after restart and assert no transcription or delivery occurred.
- SET-204 [NEW] Check local audio and transcript opt-ins across restart using synthetic recordings. Storage choices must remain independent.
