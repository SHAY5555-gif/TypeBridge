# QA Report, 2026-12-26, Android keyboard and dictation controls

**14 passed / 0 failed / 0 blocked, of 14 checked on the emulator**

## Failures

The final scoped run had no open failures. These steps reproduced the issues during development.

1. On the prior build, tap Polish with an empty field and immediately tap Settings. At 387 ms the hint still occupied the action row. Temporary feedback now leaves the toolbar active. Record and Settings both worked on the first tap. Evidence files include `past-empty`, `past-after-settings` and `iv-flow201-record`.
2. Block microphone access, start dictation and decline the Android unblock prompt. The old screen still requested speech more than 30 seconds later. Updated tests show a red mute warning and recovery after restoring access. See `past-after-deny` and `iv-mic202-muted`.
3. Long press the mic and open the speech picker. The first test build raised `WindowManager.BadTokenException` because the dialog had no IME window token. Subsequent runs opened and dismissed language, mode, engine, details and AI dialogs without replacing the keyboard process.
4. With an earlier recording pending, cancel its delayed retry. A previous test build left the progress text in the draft instead of restoring the retry hint. The same instrumented scenario now shows the saved recording, lets the user cancel a second recording and keeps the original file and draft.
5. After rotating, three-button Android navigation could intercept taps near the edge. At 320 dp with the font at 135%, some expanded button captions and the explanation clipped. Both landscape rotations initially required scrolling to expose the entire action row. See `iv-glb0-expand`, `iv-glb1-expand` and `iv-glb3-expand`. The revised prompt sizes to its contents, compact layouts use less vertical padding, and the button labels adapt to available width.
6. On the narrow portrait layout, cancel an expanded recording, let the short notice expire and tap Keyboard. Android briefly reported the button 71 pixels below its resting position. With space reserved for the longer hint, all three returns worked on the first tap, including one at 1,645 ms. The observed top and bottom were identical before and after the change. See `portrait-repro0-failed` and `timestable4-0` through `timestable4-2`.

## Blocked

No mapped action was blocked on this emulator. The physical foldable was unavailable. Hardware and OEM microphone switches, hinge movement, an actual Play upgrade, and real cross-device paste remain unverified for this candidate. A service may have received audio before cancellation.

## Passed

### Keyboard and language selection

- IME-201. On an empty field, feedback appeared within 529 ms. Settings opened on the next tap within 448 ms. No typing toolbar was replaced.
- IME-202. Tools, Settings and speech selection opened in 448, 444 and 585 ms. Panel Back and Android Back took 461 and 567 ms. AI, clipboard and Settings took 471, 436 and 476 ms. Reopening the editor restored the keys.
- IME-203. The expanded view opened in 968 ms including the hold. The hint matched plain dictation, polishing and translation. Language and Back took 732 and 711 ms. Engine, settings, Back and Keyboard took 585, 515, 603 and 436 ms. See `v4-ime203-expand`, `v4-ime203-polish` and `v4-ime203-zh`.
- TRN-201 and TRN-202. The translation controls followed three switches in 433, 414 and 431 ms. The first speech choices were Hebrew, English, Mandarin. The first targets were English, Hebrew, Mandarin. Selecting speech or a target took 468 or 449 ms and returned to the opening panel. The destination survived reopening.
- FLOW-201. Empty field, Polish, Record, Hebrew speech and Stop produced one sentence in Chinese. Feedback for the three taps took 507, 482 and 346 ms. Reopening took 722 ms and preserved both the text and Mandarin selection. See `v4-flow201-result`.

### Recording and cancellation

- MIC-201. After blocking the microphone, Record prompted within 609 ms. Dismissing the system prompt left the red mute warning visible. Enabling access cleared it within 982 ms and Cancel worked in 423 ms.
- MIC-202. Start took 455 ms. Blocking and recovering during a take each took 993 ms. Stop took 333 ms. The prefix and the full Hebrew phrase survived.
- MIC-203. Digital zeros produced the distinct red no-input state, observed by 3,674 ms during a five-second test. Synthetic speech cleared it within 1,334 ms. Cancel took 347 ms. The rule waits for 2.2 seconds of zero signal and does not classify low nonzero levels as muted.
- MIC-204. Cancel during recording took 332 ms. The processing state appeared in 299 ms. A cancel during processing responded within 295 ms. Recording again took 380 ms. The existing prefix remained unchanged past the delayed response.
- MIC-205. In expanded mode processing appeared within 346 ms. Cancel, restart and finish took 297, 434 and 437 ms. Details and Back took 508 and 621 ms. AI and Back took 512 and 620 ms. Only Insert changed the field, once in 439 ms. Explicit insertion still commits the exact draft at the cursor without an automatic leading space.
- MIC-206. App Start and Cancel took 522 and 477 ms. With a separate delayed loopback fixture, the original draft and only the next result survived. No desktop sends occurred. Separate instrumentation checked the retry hint, choice changes and layout.
- MIC-207. Floating Start, mute, recovery and Cancel took 726, 1,040, 1,025 and 634 ms. Restart, Stop and cancellation during processing took 670, 321 and 288 ms. The prefix stayed intact. Test accessibility and keyboard settings were restored.
- GLB-201. At 320 dp with 135% text, portrait and both landscape rotations displayed the recording and navigation actions without scrolling. Long presses took 1,056, 1,021 and 1,015 ms. Record, Stop and Cancel were 137 pixels high. The red warnings appeared within 1,092, 1,151 and 1,182 ms. First taps after cancellation returned to the keys in 435, 435 and 415 ms. See the three `v4-glb` screenshot sets.

## Test conditions

- Android source `0625cfb51978d404eafccdae917431a7829e0476`. Protected Preview with the existing Preview app identity, synthetic audio and disposable text fields. The APK digest matched the installed package. SHA-256 `246156af351192492662060528fd4f1c9205088d00e5620442cdedeb3fb104fb`.
- Timings are observed upper bounds in milliseconds and include ADB and capture overhead. Long presses include the hold. Evidence names refer to private test captures. No recordings or identifiers are included.
- The debug app, instrumentation APK and separate Preview built successfully. Both lint variants reported zero errors and 27 warnings. None of the location-specific warnings pointed to a changed line. The Preview signer and permission list matched the earlier Preview.
- All 99 automated Android checks across eight test classes passed in 220.57 seconds, including a 63-second recording with synthetic speech, delayed responses, prior takes and restoration after rotation. The live keyboard and app checks exercised the protected Preview. Instrumentation used a separate app ID and a loopback service for delayed responses, synthetic destinations and recovery. The two device-pairing tests that expect a preconfigured receiver and audio fixture were outside the automated suite.
- Dependency installation, UI build and project checks passed. The final Node run passed 189 of 189. In one earlier run four browser fixture tests stopped at Node's local `bad port` error. Two immediate repeats and the final run passed with no changes to those tests or to the system network configuration.
- The recording strip is a separate change. Its combined tree built locally for compatibility testing. The Android package under review contains only the changes based on the primary branch.
