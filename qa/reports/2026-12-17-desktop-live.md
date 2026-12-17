# Desktop dictation Preview, 2026-12-17

This report covers the isolated Windows and macOS desktop changes on top of the Windows paste fixes. The Studio checks used the built JavaScript and CSS with a disposable WebView adapter. The service checks used synthetic audio, separate profiles, and controlled output destinations. No production rollout or release waiver is implied.

| App Map ID | What ran | Observation and limits |
| --- | --- | --- |
| DESK-LIVE-01 | Switch between live, per-language and full modes in Studio. Reload. Exercise upgrade and explicit preferences in native tests. | The setting persisted. An old Hebrew dictation profile with just ElevenLabs and the English-only list upgraded once. Explicit off and other language lists survived. An intentionally identical English-only list also upgrades. |
| DESK-LIVE-02 | Stream independent clips. Exercise uncertain and mixed text, unaligned words, a partial response, disconnect, cancel, forced full mode and a missing retry file. | The service discarded partial results and used the WAV when needed. Failed retry retained the draft. Test actual microphone permissions and capture separately. |
| DESK-LIVE-03 | Stop A, start B during A, finish B first, then release A. Exercise ordered failures, cancellation and a waiting third job. | Separate session IDs, ordered draft and delivery turns. Studio allowed another recording and cleared obsolete previews. Simulated native sessions retained seven distinct recordings and seven audio files, including retries. Verify the physical shortcut and capsule on both installed platforms. |
| DESK-LIVE-04 | Translate and polish reviewed text. Test a failed transformation, retained original and duplicate or missing history retry. | The failed edit did not authorize insertion. The retry reused the recording. Test provider-specific output in a disposable native editor before release. |
| DESK-LIVE-05 | Exercise the draft dialog, presets, custom instructions, undo, empty input and an edit followed by a deliberate restore. Change account during a request and replay it. | A stale answer did not replace a newer edit. The server rejected replies for a previous account. Studio used a controlled editor for these checks. |
| DESK-LIVE-06 | Change a destination before delivery, including during guest target resolution. | A changed destination blocked delivery. The separate phone and desktop paste checks remain mandatory on the exact release candidate. |
| DESK-LIVE-07 | Toggle the optional Hebrew and Chinese translator, reload, disable mid-recording and test without a configured key. Exercise live, full, retry and manual translation. | Each recording kept its initial engine. The unavailable engine retained the source without silently using another translator. A controlled MT adapter was used. Verify the actual configured provider separately. |

## Repeatable checks

- Run `npm ci`, `npm run build:ui`, `npm run check` and `npm test`. Rebuilding Studio must leave its tracked assets unchanged.
- Run `scripts/build-windows.ps1` on Windows and `scripts/build-macos.sh` on macOS. The native suites cover queue ordering, audio isolation, delivery guards and existing insertion checks.
- Exercise the real Studio button, capsule and shortcut using the [desktop map](../APP-MAP.md). Withhold the first response while the second completes. Confirm history, draft, destination and final field contents separately. Do not infer field insertion from a receipt.
- The isolated Windows loopback relay test also had intermittent setup and queued acknowledgement timeouts. A repeated suite passed without changing deadlines. Keep the physical phone and desktop checks open until the installed workflow has been exercised. An emulator or a simulated callback cannot satisfy that gate.
