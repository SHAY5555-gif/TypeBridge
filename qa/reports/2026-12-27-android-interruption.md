# QA report, Android rotation and interrupted microphone recovery, 2026-12-27

**7 passed / 0 failed / 0 blocked, of 7 scoped checks**

The scope contains six independent Preview workflows and one forced interruption test with a disposable receiver. See the [first rotation report](2026-12-27-android-rotation.md) for the original reproduction and the first private installation.

## Failures

No open failure in this set. The first candidate exposed a separate recovery issue during an additional mute and rotation check. In one run the Android audio service reported an input buffer overflow. The app stopped early. The device had written AAC frames but offered no way to retry. The same mute and rotation sequence succeeded in a repeat. The cause of the overflow was not isolated.

A deterministic test then reproduced the missing retry action. Start capture, rotate to landscape, interrupt the virtual microphone while the recorder is running and let the recorder close. Before the recovery change, the check failed waiting for Retry. The recorder rejected even a successfully finalized portion of the file. The fix verifies a readable AAC track, keeps its full duration and requires a manual retry. The regression test also rejects an empty file. See `mute-rotation-red-land`, `mute-rotation-port` and the two interrupted-capture tests in `ReviewFlowTest`.

## Blocked

None of the seven scoped cases. Device and integration limits appear below.

## Passed

The six UI runs used the separate combined Voice Preview with a disposable editor. Times below are observed milliseconds to feedback, including capture overhead and intentional holds.

- MIC-208. Start 374, turn 476, return 489, Stop 280. Live speech remained visible in both orientations. Only Stop appended both phrases in order after the prefix. See `rev-208-land`, `rev-208-back` and `rev-208-result`.
- MIC-209. Start 280, Stop 371, turn 843 and return 478. The field retained the exact 129 characters. A short trial completed before a cancellation tap. A longer follow-up allowed Stop 416, turn 770 and Cancel 266. The earlier 181-character field was unchanged. See `rev-209-back` and `rev-209c-result`.
- MIC-210. Hold 883, Start 318, landscape 435, Stop 304, return 501 and Insert 422. The idle panel survived an extra round trip. The 121-character draft stayed out of the field until Insert. Both languages appeared once. See `rev-210-review`, `rev-210-return` and `rev-210-result`.
- MIC-211. App opened in 702. Append 322, landscape 450, one swipe 657, portrait 511, Stop 314 and Back 459. All 297 prior characters survived and the new segment contained both phrases. No change to the host editor. On a long draft the landscape layout required one swipe to reach the recording controls. See `rev-211-land`, `rev-211-scroll`, `rev-211-result` and `rev-211-probe`.
- MIC-212. Start 304, turn 477, Cancel 282. Restart was tapped 324 ms after cancellation, with feedback in 251. Stop 293, return 476. Only the new English response appeared. No words from the cancelled take arrived after another rotation. See `rev-212-cancel`, `rev-212-restart` and `rev-212-back`.
- FLOW-202. Mandarin on 398, Start 304, rotate during audio 448, Stop 310, return 471. Mandarin off 274, plain Start 287, Stop 260. The translation survived the return and only the next result appeared in Hebrew. See `rev-202-translation`, `rev-202-back` and `rev-202-plain-result`.
- MIC-213. Instrumentation forced microphone input to end after the rotation. A positive-duration AAC file and interruption notice survived a restart. Both the transcription and send counts remained zero until Retry. One explicit retry produced one result and no automatic delivery. An empty track was rejected. The narrow three-test CI selection passed locally in 6.968 seconds.

## Versions and limits

- Android source `2bd5449071bee2d1ff375581bd6247c185ef7a6c`. The build with the optional AI strip combined that revision with #9 at `479cb950c44d97c3a028dcb0acdfdfaf037edd3d`. The resulting Android subtree is `5ef3398c1ac92370a76ad0a4a7c8ac01e835e6a3`. Only the QA map conflicted in the local integration. The Android sources matched the automatic merge exactly.
- The PR-only Preview preserved both live speech segments after rotating in each direction. A prior attempt had no signal from the virtual microphone, displayed the red warning and preserved the prefix. The repeat received both phrases. Start 403, turn 460, return 909 and Stop 389. See `primary6-result` and `primary6retry-result`.
- Updating the earlier Voice Preview in place on the second emulator preserved the exact 104-character draft, its connection, the enabled keyboard, current selection and microphone permission. The installed digest matched the candidate. No enrollment material is bundled with it.
- Two supplemental runs used the new Android source. Four turns during continuous bilingual speech on the optional AI strip produced one ordered result after Stop. The strip also returned to the keyboard without losing text. A separate mute test on the regular keyboard showed the red microphone warning in landscape. Unmuting cleared it. After the portrait return, Stop retained the prefix and each spoken segment once. See `ai6-stress-result`, `ai6-stress-returned`, `final-mic6-red-land` and `final-mic6-result`.
- In the updated Preview, typing `nihao` offered 你好. Only the chosen characters were inserted, once. The text, current keyboard and dictation controls survived both orientations. Switching back to Hebrew and changing between 904 by 2160, 1768 by 2208 and the original 1080 by 1920 also preserved the field and toolbar. These were emulated layout changes. See `candidate6-chinese-rot1` and `candidate6-screen1`.
- Both builds produced debug, instrumentation and private Preview APKs. All four lint runs reported 0 errors and 27 warnings. The Android instrumentation suites passed 104 of 104 in 216.434 seconds and 106 of 106 with the optional AI strip in 230.266 seconds. Both included a recording over one minute. The two tests requiring a separately prepared receiver and a live provider fixture remain outside the selected eight classes.
- UI build and syntax checks passed. The last two Node runs each passed 189 of 189. One earlier run hit a local `bad port` error in an ephemeral server fixture. All seven optional input agent tests passed.
- The independent retest produced 90 private captures. No Preview crash, unresponsive app or missing input signal was observed in those six runs. Network traffic and paired desktop delivery were outside that pass.
- All recordings in this verification used isolated emulators. No personal microphone, hinge or automatic desktop paste was used. Verification on real hardware requires a separate live test. No production release or store submission.
