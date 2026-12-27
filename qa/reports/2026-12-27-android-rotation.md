# QA report, Android dictation during rotation, 2026-12-27

**6 passed / 0 failed / 0 blocked, of 6 mapped rotation cases checked on the emulator**

## Failures

No failure remained in this set. Earlier reproductions and fixes are recorded below.

1. On the previous Preview, focus the test editor, start the keyboard microphone and supply a Hebrew sentence. Rotate from portrait to landscape. The keyboard returned to idle without Stop. Rotating back did not resume capture. The previous app's retry action recovered this sample. That recovery depends on a retained take. See `before-audio`, `before-landscape`, `before-portrait` and `prior-recovered`.
2. One development build kept the audio but treated the recreated editor like a locked phone. The key test saw a saved-result banner instead of insertion into the same field. The keyboard now waits through the resize and accepts a client restart only within a short window with matching identity. Changes to app, user, field, input type or an unidentified replacement leave the result available for explicit insertion. No draft text is used to establish identity.
3. In the expanded panel, rotation could close an unsent draft. On a subsequent build the landscape draft survived but Insert required a scroll. The final build retained the panel and revealed the action. See `expanded3-result1`, `expanded3-scrolled`, `expanded4-result1` and `ind-210-review`.

## Blocked

None of the six steps was blocked on the test profile. The device and coverage limits below are separate.

## Passed

All times are observed milliseconds to feedback, including device control and capture overhead. A hold includes its press duration. Evidence names refer to private screenshots of synthetic data.

- MIC-208. Start 528, landscape 573, portrait 440, Stop 262. The prefix stayed intact throughout the take. The original field received one Hebrew phrase followed by one English phrase after Stop. See `ind-208-land`, `ind-208-back` and `ind-208-result`.
- MIC-209. Start 324, Stop 330, landscape during processing 742, return 619. Processing and Cancel remained visible. The single bilingual result was unchanged after return. On a further take, Stop 264, rotation back 551 and Cancel 197 left the earlier field intact. See `ind-209-land`, `ind-209-back` and `ind-209c-result`.
- MIC-210. Hold 846, Start 293, landscape 453, Stop 264, portrait 373, Insert 260. The same 121-character draft and the full Insert control appeared in both orientations. Only Insert appended the draft, exactly once. See `ind-210-review`, `ind-210-return` and `ind-210-result`.
- MIC-211. In the app, append 292, landscape 400, scroll 590, portrait 394, Stop 297. The original 174 characters survived and only one bilingual segment was appended. On a long draft in landscape a swipe was needed to reach Stop and Cancel. Desktop paste was disabled. The original host field did not change. The instrumented receiver also recorded no sends after rotation.
- MIC-212. Start 324, rotation 743, Cancel 246. A new tap 289 ms after cancellation started another take with visible feedback in 317. Stop 291, return 409. Only the new English sentence reached the field, including after waiting for late responses. See `ind-212-cancel`, `ind-212-restart` and `ind-212-back`.
- FLOW-202. Mandarin on 257, Start 296, rotate during Hebrew speech 364, Stop 254, return 403. The translated sentence kept the time and location through rotation. Turning translation off took 261. The next Start 298 and Stop 311 produced a single Hebrew result. See `ind-202-translation`, `ind-202-back` and `ind-202-plain-result`.

## Additional checks on the installed build

- During one continuous bilingual audio stream the display turned four times, including left and right landscape. The ordinary keyboard and the optional recording strip each waited for Stop, kept the prefix and inserted both phrases in order, once. See `voice-stream-result`, `ai-stream-before-stop` and `ai-stream-result`.
- In an earlier simultaneous test on two emulators the AI strip received only the first phrase and displayed the red no-input warning. The emulator audio service reported one continuous 17.2-second capture at 16 kHz, with no second speech signal at its input. In the isolated replay both signals appeared in the Android audio service and both live phrases and the final text were present. The separate four-turn replay also passed. See `voice-ai-portrait`, `voice-solo-en` and `voice-solo-result`. The cause of the missed injection was not established.
- Changing the emulated display from 1080 by 1920 to 1768 by 2208, then 904 by 2160 and back kept Stop and Cancel available. Both speech segments appeared once after Stop. This used Android display size overrides and did not move a physical hinge.
- A second test editor changed to another field ID on rotation, then repeated with no ID in either orientation. The new field remained unchanged in both cases. The saved-result banner inserted the transcript once only after an explicit tap, in 255 and 310 ms. See `fallback-false-before`, `fallback-false-end`, `fallback-true-before` and `fallback-true-end`.
- With a separate system keyboard and the floating control on the disposable profile, Start took 919, rotation 1104, return 1109 and Stop 624. Both phrases appeared once after the prefix. The previous test keyboard and accessibility settings were restored. See `vr-float-rot1`, `vr-float-rot0` and `vr-float-end`.

## Test conditions and limits

- The six cases were independently exercised against the protected Preview on an isolated Android 15 emulator profile with a synthetic text editor and synthetic speech. The host microphone was off. No Preview crash or application-not-responding event was observed. Network traffic and delivery to a paired desktop were outside this pass.
- The Android source in this review is `643caa21472cc9873dc57af8989ed8216da2190e`. The PR-only Preview also completed the two-way live dictation test with the prefix and both segments intact. Start 502, landscape 777, return 418 and Stop 267. The separate test build included the recording strip from #9 at `479cb950c44d97c3a028dcb0acdfdfaf037edd3d`. Combining the two source revisions produced tree `59a59dccddb36c749d5abff0265f42d0758a42f1`. The design review was not part of this build.
- Both builds produced debug, instrumentation and Preview APKs. Each lint report had 0 errors and 27 warnings. No warning on the edited lines. The voice build has a distinct application ID, display label and callback scheme so it can coexist with the design Preview and the store app. The signing identity and permissions matched the previous private Preview.
- The PR-only suite passed 102 of 102 in 201.163 seconds. The combined suite passed 104 of 104 in 217.432 seconds. Both ran the same eight classes, including explicit rotation, editor identity, cancellation, speech input, a 63-second recording, retry and delivery checks with fixtures. Two separate tests needing an enrolled receiver and a configured live-provider audio fixture were outside the selection.
- Dependency installation, UI build and project checks passed. The initial Node run and the last two runs each passed 189 of 189. An intermediate run passed 188 of 189. A Studio browser fixture hit the previously observed local `bad port` error. No change was made to browser tests or network settings.
- Installed the combined APK on a physical Samsung as a separate private Preview. Its SHA-256 matched the file used on the emulator before and after installation. The app confirmed its Preview connection and availability of transcription and translation. Microphone permission and keyboard availability were checked. The previous keyboard selection and both existing packages were unchanged. There was no live microphone test, physical sensor rotation or folding on the personal phone. No store, production service or desktop software was updated.
