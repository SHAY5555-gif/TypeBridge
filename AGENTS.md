# Working on TypeBridge

These rules apply to every contributor, including owners, maintainers, contractors, automated agents and release operators. TypeBridge has its own Android, Windows, Node, Cloudflare and Convex code and release processes.

## Protect users and credentials

- Use separate development accounts, disposable test deployments and synthetic audio, transcripts and screenshots. Keep real contacts, addresses, account IDs, host paths, device identifiers, database locations and private operational instructions outside the repository.
- Supply secrets through a private secret manager or process environment. Keep OAuth client secrets, provider keys, pairing and refresh tokens, database keys, keystores and signing passwords out of source, fixtures, issues, PRs, CI output, build metadata and release archives. An example file contains variable names and nonfunctional placeholders.
- Keep credentials server-side. Restrict access by authenticated account and device. Respect provider billing ownership. Stop on an unavailable credential and report only its role and error category.
- Keep drafts, history, recordings, screen captures, custom dictionary terms, recognized phrases and device/account exports out of logs and support bundles. Log event names, durations, counts and bounded error codes. Treat a QR invitation as a credential.
- Inspect both the staged diff and generated files before committing. An ignore rule only protects untracked files. If private material has entered Git or an artifact, stop publication and notify maintainers privately using paths, commit IDs and categories. Obtain owner authorization for history rewrites, credential rotation, deletion or ownership transfers.

## Stay strictly in scope

- Touch only the files, functions and code paths directly required for the requested fix or feature. Never stray into unrelated areas or refactor, restyle or alter working UX flows, keyboard mechanics, draft lifecycle or cross-device delivery that the user did not ask to change.
- Audit `git diff` against the base branch line by line before committing or merging to confirm zero unintended changes in adjacent features or defaults.

## Build and verify

- Start changes from the verified remote primary branch. Preserve navigation and data compatibility across updates. Keep the Windows themes monochrome. Avoid long dash punctuation and green in new UI.
- Run `npm ci`, `npm run build:ui` when changing the UI, `npm run check` and `npm test`. For Android changes build the debug app, instrumentation APK and lint. For Windows build and run the native tests. Record expected and actual results.
- Run device tests on disposable profiles or emulators. Use synthetic media and test accounts. Preserve user recordings, package data and signing identities during physical-device checks.
- Trace changes to authentication, providers, retention, sync or logging through both hosted and desktop paths. Update the privacy policy and the store Data Safety assessment before releasing those changes.

## Publish

- Use pull requests and record agent authorship in agent-created commits. Merge only after required checks. Build production artifacts from a clean primary checkout whose HEAD matches its current remote tip.
- Inspect APK/AAB contents, final permissions, signing certificate, application ID and version. Inspect desktop ZIP and installer payloads, runtime licenses, embedded version and commit. Validate checksums again after uploading.
- Before granting public access, remove repository and organization runner access to private build machines. Contributors can change workflows in a pull request. Use GitHub-hosted runners for public checks and keep release signing credentials out of pull request jobs.
- Check Git refs and history, release assets, discussions, PRs, comments, Actions logs and artifacts, media and third-party redistribution rights before opening repository visibility. An unresolved finding blocks public exposure.
- Record builds, private downloads, store submissions, review decisions and public availability separately. Verify store ownership and production access in Play Console before submission.
- Include clear, accurate release notes on every GitHub release summarizing what changed. When a release has been tested and core basics are confirmed working, push an annotated Git tag (`verified-baseline-<version>`) recording the commit SHA, platform versions and verified capabilities.

## Verified rollback points

- `verified-baseline-android-0.11.6-41` (`25a8d86f2bcff10aefca8b409e9816d68ec6fad4`, 2026-12-19). Android 0.11.6 build 41 on Play Internal. Cloud 0.11.9 and desktop packages stayed unchanged. A Play-signed upgrade from 40 on an Android 15 emulator retained the selected keyboard, microphone permission, Mandarin target, draft, history and pending audio. Chinese typing and partial Pinyin passed on the upgraded app. Live Hebrew dictation and Mandarin translation passed in Preview. Both cloud addresses passed separate synthetic checks. A local rehearsal restored build 40 code over 41 using a higher test version and retained the test data. Physical foldable testing is pending.

- `verified-baseline-android-0.11.5-40` (`4936d107c7bbd1c9d97e100f94c973b449d55b93`, 2026-12-17). Android 0.11.5 build 40 on Play Internal and Cloud 0.11.9. Verified overlapping key presses, live and full dictation, Chinese translation, AI edits and authenticated access through the alternate host. A Play-signed emulator upgrade from build 39 retained drafts, settings, history and pending audio. A separate test-signed update restored the Android code from `cfd728d` with a higher version code and retained the test data. This tag covers Android and Cloud only. Desktop packages stayed unchanged.
