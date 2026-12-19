# QA report for Android Chinese typing, 2026-12-19

**12 passed / 0 failed / 0 blocked, of 12 checked on the emulator**

## Failures

The scoped emulator checks passed after the fixes. The earlier failures are recorded below.

### Reproduction on Android 0.11.5 (40)

- Switch from English to Chinese in Android's picker with multiple keyboard languages enabled. Android selected Chinese while the spacebar still said English. Typing nihao and tapping space inserted Latin letters.
- Enable Pinyin in keyboard settings while using English. The switch showed enabled but the typing layout stayed English. After a manual language change, the first highlighted candidate for nihao was the Latin spelling.
- In Pinyin mode, type nihaow. The keyboard suggested 你好 but space inserted nihaow.

### Earlier Preview findings

In `477b012`, tapping settings immediately after selecting a word sometimes lost the second tap. The final candidate accepts the word on release. Four repetitions without a programmed pause opened settings on the first attempt. Double taps over the clipboard and translation controls still inserted only the selected word.

In an earlier test build, the system picker stayed on Chinese after ABC. The updated keyboard also selects the corresponding enabled Android subtype, so the next selection of Chinese takes effect.

## Blocked

Physical foldable verification is pending. The device was not connected. Emulator sizes cannot establish physical hinge behavior. No cloud dictation, store rollout or live cross-device paste was part of this keyboard check.

## Passed

- IME-102, IME-103. A selected phrase persisted. Backspace, switching language and reopening an editor kept pending syllables out of the field.
- IME-105, IME-106, IME-107, IME-120. Double taps, immediate settings access, horizontal scrolling and selection after scrolling behaved as expected.
- IME-114, IME-115, IME-118. The typing choice, Android picker, ABC and globe all switched layouts. Disabling Chinese preserved the two-language cycle. Speech and translation settings remained separate.
- IME-116, IME-117, IME-119. Partial Pinyin, repeated spaces, Enter, explicit Latin insertion, punctuation and protected editors passed.
- The checks used separate Android 15 Preview builds, a disposable profile, a synthetic editor and test input. The initial language and lifecycle pass used `477b012`. The follow-up touch and layout pass used `0c7f879`. No sign-in or cloud processing was needed for any Chinese typing action. A 320 dp layout at 130% font size and a wide dark layout both supported language selection and insertion. Screenshots are retained privately.
- A local dictionary check read all 20,605 entries from the APK, checked each entry with an unfinished suffix and exercised 18,000 additional generated inputs. Across 59,210 cases, complete candidates retained their previous first result and each partial candidate consumed the longest segmentable prefix.
- The Android code was tested at `0c7f879`. Both debug APKs and the Play-flavor Preview built. Debug and Preview lint each reported zero errors and the same 27 warnings seen in the previous debug build.
- The Android workflow selection passed 46 instrumentation tests and a separate set of 27 tests passed, including keyboard layout, deletion and synthetic receiver delivery. The test package used a separate application ID. The Preview was tested separately with Android's input method picker and emulated taps and swipes.
- The web build, JavaScript syntax checks and all 189 Node tests passed. No generated web changes are in this patch.
- The Preview package signature verified. The permission list matches build 40 after accounting for its separate package name. No Play track or production service was changed.
