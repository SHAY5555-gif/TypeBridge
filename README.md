# TypeBridge

TypeBridge is built for Hebrew dictation and cross-device paste. Speak on your phone, review the Hebrew text, and paste it into the active field on your paired computer. You can also dictate directly on Windows or macOS. The Android app includes a keyboard, a QR scanner and an optional accessibility service. The Windows and macOS apps include a recorder, a non-activating floating control, history, a dictionary, shortcuts, notes, computer-to-computer encrypted paste, device management and a tray / menu-bar receiver. All clients can request transcription, live preview (`Scribe v3 Live`), translation and text rewriting. Queued platform milestones (including iPhone / iOS) are tracked in [docs/ROADMAP.md](docs/ROADMAP.md).

The source repository includes illustrated Android guides made with synthetic examples. Store reviewers can use a separately recorded demonstration of the build being submitted. Released application packages are available from [TypeBridge downloads](https://github.com/SHAY5555-gif/TypeBridge/releases).

Download the APK, ZIP or DMG attached to the release you need. The historical download tags predate publication of the application source, so GitHub's automatic source archives for those tags contain only the download repository. Changes on the source branch reach installed clients in a separately built and published release.

In the Android source edition, you can dictate and paste without enabling transcript history. To keep completed text on your device, enable **שמירת היסטוריית תמלולים במכשיר הזה** in Settings. Unsent drafts can survive a restart. Saving new Android recordings is a separate choice in Settings and starts off. If enabled before capture, the completed recording is available there for playback after transcription succeeds. Google sign-in connects devices under the same account. The app does not currently back up transcripts to Google Drive. Desktop recordings and temporary processing files have separate retention behavior, described in the [privacy policy](docs/PRIVACY.md).

## Choose a connection

| Path | Processing and storage |
| --- | --- |
| Android through a paired desktop | The desktop processes requests and calls configured providers. Version 0.9.4 returns paired-phone results to the phone without adding its audio or text to desktop history or automatic database sync. The desktop can keep its own local recordings. QR relay transport encrypts messages between the phone and desktop. |
| Android through TypeBridge Cloud | Google sign-in or a guest invitation connects the phone to the hosted service. It processes audio with configured providers. Other users and guests keep their transcript history on their devices. The standard hosted entry point disables transcript history. The backend also supports an optional owner-only history path for an operator who explicitly enables it. |
| Windows with a personal database | In the phone/cloud settings screen, configure Convex, Supabase or an HTTPS webhook. Automatic sync controls delivery to that additional destination. Desktop audio, history and drafts can still exist locally. |
| Offline | Existing drafts and recordings can be reviewed locally. Speech providers, sign-in, internet pairing and online sync require connectivity. Retain failed recordings for retry. |

**Android does not require each user to supply a Convex URL.** The desktop database selector controls an additional integration. A configured owner mirror receives only the owner's own non-guest results. Cloud delivery encrypts text on the sending device before using a single-use relay handoff for up to 60 seconds. The database holds delivery metadata and a random reference. See [privacy and retention](docs/PRIVACY.md).

On Android 0.9.6 and later, saving an HTTPS server and connection code in advanced settings selects it for dictation and delivery. A phone signed in to Google can switch between that server and TypeBridge Cloud in Settings. An unavailable server causes the request to fail so the user can retry. A manually configured HTTPS server can read the content it receives. Scanning the Windows pairing QR pins the computer's key and encrypts content for that computer through the relay.

## Connect a phone to a private PC

Open the phone settings in the Windows app and choose the encrypted PC connection. Scan the QR on Android. The phone pins the public key directly from the screen. Audio and text go through the encrypted relay to the running PC, which calls its configured transcription providers and inserts approved text into the selected field. A paired phone keeps its draft when the PC is offline. A Google sign-in does not override this selection. The phone settings also let a signed-in user explicitly choose standalone cloud processing. This mode sends audio to the hosted service. Account mesh text delivery encrypts on the sender and relies on the account key directory. Both endpoints need version 0.9.4 for hosted delivery.

## Run a local bridge

Use Node.js 24 or later. From the repository root:

```sh
npm ci
npm run build:ui
npm test
npm run check
```

Copy `.env.example` to an ignored `.env` and set the credentials for the providers you intend to use. For an isolated local session set `TYPEBRIDGE_REMOTE=0`, `TYPEBRIDGE_DISABLE_CLOUD=1`, bind to loopback, and leave database credentials unset. Run `npm start`. Open `http://127.0.0.1:4318` for the browser receiver. Enter the pairing token from the private `.local/pairing-token` file into the local connection screen. Keep this file out of screenshots, shell history and tickets. `TYPEBRIDGE_DATA` selects a separate state directory.

| Provider | Server configuration | Purpose |
| --- | --- | --- |
| ElevenLabs | `ELEVENLABS_API_KEY`, optional `ELEVENLABS_MODEL` | Speech recognition |
| Google | User-supplied Gemini key in the provider settings, or a validated private server launcher for a managed credential | Transcription and optional judging |
| Qwen | `QWEN_API_KEY` or `DASHSCOPE_API_KEY`, plus `QWEN_API_URL` for the correct region and an entitled model | Speech recognition |
| OpenAI | `OPENAI_API_KEY`, `JUDGE_PROVIDER=sol`, optional `SOL_MODEL` | Candidate comparison and text processing |
| Vercel AI Gateway | Deployment OIDC token and model entitlement | Optional owner-only Windows edit learning sends the original and edited passages for scoring |

Android 0.11.1 and later fetches model, reasoning effort and speed choices when Settings opens. To publish a new supported option, edit its value and display label in `server/model-options.mjs` and deploy the cloud backend. The public `GET /api/model-options` response contains the three option lists. Account selections still use the authenticated provider settings API. Android reuses its last complete list for the same cloud server if the refresh fails.

Desktop Studio stores provider keys on your computer. Audio and text can go directly to the providers you configure there. Hosted processing starts off. If you enable it in Settings, the connected account or guest service can also process audio or text when a local provider is unavailable. You can turn it off before the next request. Enter keys separately for each profile. Provider availability depends on the account, region and billing. The pipeline can send audio to other configured engines if selected engines fail. Model IDs, timeout handling and request fields are in [providers](server/providers.mjs) and the [pipeline](server/pipeline.mjs).

## Android

Install JDK 17, Gradle 8.13, Android SDK Platform 36, Build Tools 35.0.0 and platform-tools. Set `JAVA_HOME` and `ANDROID_HOME`. The minimum Android API is 26. Default builds use `app.typebridge` for existing installations. Add `-PmobileStore` to Gradle commands to build the Avantia store package `com.typebridge.mobile`. Both display as TypeBridge. Each has its own recordings, drafts and keyboard settings. Mobile store builds write to `android/app/build/mobileStore/outputs/`.

```sh
gradle -p android assembleDebug assembleDebugAndroidTest lintDebug
adb -s EMULATOR_SERIAL install android/app/build/outputs/apk/debug/app-debug.apk
adb -s EMULATOR_SERIAL reverse tcp:4318 tcp:4318
```

On Windows, `./scripts/build-android.ps1 -WithDeviceTests` runs those Gradle tasks. Open the connection settings and enter the loopback URL and token for USB development, scan a desktop invitation, or sign in to the hosted service. Grant microphone permission when recording and camera permission for QR pairing. Enable the keyboard or floating dictation separately in Android Settings. Android disables application backup. Use a dedicated emulator for instrumentation because tests change draft, history and connection preferences.

For distribution, provide the existing keystore and `release.properties` in a private directory selected by `TYPEBRIDGE_ANDROID_SIGNING_DIR`. The fallback location is the ignored `android/signing/`. Build with `gradle -p android assembleRelease bundleRelease`. The APK in `app/build/outputs/apk/release` is for direct installation. Google Play takes the AAB in `app/build/outputs/bundle/release`. For the new Play listing use `gradle -p android -PmobileStore assembleRelease bundleRelease` and generate its black 512 px store icon with `node scripts/generate-android-icons.mjs` (output `.local/play-store-assets/icon-512.png`). Use `-MobileStore` with the USB connection script for this package. Verify the APK with `apksigner verify --verbose --print-certs`. Check package ID, version code and certificate before any in-place update. Direct and Play installs can use different app-signing keys. Uninstalling can erase recordings and drafts.

### Live dictation and keyboard testing

With ElevenLabs selected alone, dictation starts streaming during capture. A local check compares word timestamps with audio activity before accepting the final text. Mixed or unclear text, missing speech, incomplete streams and failed checks use the full local recording. Audio activity is a heuristic and may include background noise. In the Android app, disable live dictation to use the full recording every time. The desktop respects existing choices. See [the data flow](docs/PRIVACY.md) before enabling providers.

For a side-by-side test build use `assemblePreview -PpreviewOrigin=https://preview.example.invalid` with your own protected Preview origin. Pair only with a private test code. The test app has separate storage and a separate keyboard registration. The protected API supports voice and editing without a desktop delivery queue.

For a portable Windows trial, run `./scripts/package-windows.ps1 -Preview` from a clean commit. Extract the ZIP and start `TypeBridgePreview.exe`. It uses a separate local profile, receiver and provider store. Configure the test providers in Settings. Cloud connections, startup registration and automatic updates are disabled. Exit the regular desktop app before using global shortcuts in the trial.

On Android, tap the translation icon to toggle voice translation. Tap the target banner to change languages. Use AI to translate or edit selected text, or the whole field if nothing is selected. Fast translation for Chinese and Hebrew uses Qwen MT when enabled. [Google Translate](https://cloud.google.com/translate) powers the separate on-device translation action. Download both language models in Settings before going offline. This offline action translates typed text between Hebrew and Chinese. Voice, online translation and other AI actions need network access.

## iPhone

Open `ios/TypeBridge.xcodeproj` in Xcode. Version 1.0 is the native Swift recording and remote-paste companion. Scan or paste a desktop invitation, record or type a draft, review it, then send it to the active field on the paired computer. The standalone keyboard is planned for a later update.

Run `bash scripts/test-ios.sh` on a Mac with Node 24, Xcode and an installed iOS Simulator runtime. It builds the native target and verifies encrypted pairing and a delivery receipt from the Node desktop service with synthetic text. EAS can also build the Xcode project. Link it with `eas init` or supply the existing `EAS_PROJECT_ID`. Use the simulator profile for previews and the production profile from a verified clean, merged primary branch.

## Windows

Install the .NET 10 SDK and Microsoft Edge WebView2 Runtime on Windows x64. Run `npm run build:ui` after editing `ui-src/`. The native WPF app loads the checked-in production bundle from `web/`.

```powershell
./scripts/build-windows.ps1
./desktop/App/bin/Release/net10.0-windows/TypeBridge.exe --root "$PWD" --data "$PWD/.local"
```

Use the same checkout for the Node service and UI. For a synthetic workspace use the executable's `--data` and `--port` options and set matching server settings. The installed app bundles Node and starts its receiver. Application data lives under `%LOCALAPPDATA%\TypeBridge`. Closing the window leaves the tray receiver running. See the [Windows guide](docs/DESKTOP.md) for shortcuts and supported insertion targets.

On a clean, merged primary branch, `./scripts/package-windows.ps1 -Release -Makensis PATH_TO_MAKENSIS` builds the portable ZIP, installer, embedded commit information and SHA-256 manifest. The installer is distributed without Authenticode unless the release explicitly documents a verified signature.

## macOS

On macOS 13 or later with Xcode Command Line Tools (Swift 5.9+) and Node.js 24+, build and run the native macOS app and self-tests, or package the Universal (`arm64` + `x86_64`) `.dmg` disk image:

```sh
./scripts/build-macos.sh
./scripts/package-macos.sh --release
```

Application data on macOS lives under `~/Library/Application Support/TypeBridge`, and provider secrets are stored in the macOS Keychain. Open `TypeBridge.dmg`, drag `TypeBridge.app` to `Applications`, and grant Microphone and Accessibility permissions in System Settings when prompted so TypeBridge can paste directly into the active text field.

## Hosted Google sign-in and Convex

1. `relay/` contains the Cloudflare Worker and its `ROOMS` Durable Object binding. Register a Google OAuth web client for your service. Use `https://relay.example.org/oauth/google/callback` as the redirect URI, replacing the example host. Store `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a high-entropy `OAUTH_STATE_SECRET` in Worker settings. Set `PRIVACY_CONTACT_EMAIL` to a monitored public contact. For Convex OAuth configure `CONVEX_OAUTH_CLIENT_ID` and `CONVEX_OAUTH_CLIENT_SECRET` and register `/oauth/convex/callback`.
2. `cloud/convex/` contains the hosted schema and internal functions. From `cloud/`, run `npm ci` and `npx convex dev` against a development deployment you control. Use a separate authenticated deployment for releases. The personal desktop database uses its own transcript schema and credentials.
3. `api/index.mjs` starts the hosted backend. Set `CONVEX_URL`, `CONVEX_ADMIN_KEY`, `CLOUD_KEYSTORE_SECRET`, `PUBLIC_CLOUD_ORIGIN`, `TYPEBRIDGE_OAUTH_RELAY_URL` and the two owner identity settings described below on the server. Keep the encryption secret stable to preserve access to stored provider keys. For a managed Gemini credential, configure matching private operator settings `TYPEBRIDGE_GEMINI_ALLOWED_ITEM` and `TYPEBRIDGE_GEMINI_ALLOWED_PROJECT` together with the verified credential metadata from your launcher. Set TYPEBRIDGE_RESERVED_CONVEX_URL and, where appropriate, TYPEBRIDGE_EXCLUDED_TEAM_ID and TYPEBRIDGE_EXCLUDED_TEAM_SLUG to protect operator resources. An unverified key fails closed. Windows reads private operator settings from `%LOCALAPPDATA%\TypeBridge\deployment-policy.json`. Other hosts can use environment settings. Configure the same private random `TYPEBRIDGE_DELIVERY_SECRET` on the hosted backend and relay for live delivery. Leave owner mirror variables unset unless a second copy is intended. Set the relay's exact HTTPS callback origins in `ALLOWED_OAUTH_ORIGINS`. Review the relay's allowed cloud origins before changing hosts. For long hosted recordings, attach a private Vercel Blob store using `BLOB_READ_WRITE_TOKEN`. Set `CRON_SECRET` for the scheduled `/api/maintenance/recordings` job and verify successful cleanup in the deployment. The daily job at 03:12 UTC removes interrupted uploads older than six hours.
4. Clients target the project service by default. Windows discovers the relay from the configured cloud service's health endpoint and caches its origin for outages. Override the service with `TYPEBRIDGE_CLOUD_URL` or specify a relay explicitly with `TYPEBRIDGE_RELAY`. Fork operators must also review the Android default cloud URL, relay callback allowlist, owner settings and protected Convex destinations before connecting real users. Do initial tests with example accounts, independent deployments and synthetic audio.

For Vercel Preview, add the exact HTTPS Cloud origin to the isolated relay's comma-separated `ALLOWED_OAUTH_ORIGINS`: use `PUBLIC_CLOUD_ORIGIN` if set, otherwise `https://<VERCEL_URL>` for that deployment. Use an origin without a path or trailing slash. A new Preview hostname needs its own entry. Google's registered redirect URI remains the relay's `/oauth/google/callback`.

### Owner identity and desktop upgrades

Configure `OWNER_GOOGLE_EMAIL` and `OWNER_GOOGLE_SUB` privately on the hosted service and on desktops that may use operator-funded providers. Obtain the exact case-sensitive `sub` from an independently verified Google OpenID Connect identity for that owner, and verify the email on the same identity. A display name, email, saved owner flag or first login cannot establish the binding. If either value is absent or mismatched, Google accounts use ordinary account permissions. Restart the receiver or redeploy the service after changing operator settings. After an owner email change, verify the new address and update the configured email for the same subject. Sign in again if an older local session lacks its subject. If you enable optional hosted owner history, deploy the updated Convex mutation alongside its hosted caller.

New desktop provider-key and personal database profiles use the Google subject. An upgrade preserves older encrypted email-indexed records. After independently verifying which subject owned an old profile, the operator can set `TYPEBRIDGE_LEGACY_GOOGLE_PROFILES` privately to a JSON object such as `{"synthetic-subject":"former-owner@example.invalid"}` and restart the receiver. Each old address may be assigned to one subject. Signing in as that subject restores access even if its email has changed. A settings update writes the current subject-indexed record and preserves the old record. If ownership cannot be verified, the user can enter their own keys and database connection again. Keep verified legacy bindings private while previously saved settings are still needed.

## Tests and contributions

`npm test` exercises Node routing, provider adapters with test doubles, retry, delivery, auth, database isolation and the local Worker simulator. `npm run check` checks JavaScript syntax. Android lint/build, emulator instrumentation, native Windows UI self-tests, real provider calls and physical-device updates establish different things. Record which ran, the commit, version, platform and failures. For a release validate a clean install and an in-place upgrade using the intended distribution certificate.

Open a feature branch from the current remote primary branch. Include the updated bundle when changing its source. Submit a pull request with the affected flows and actual checks. Keep examples synthetic and follow [AGENTS.md](AGENTS.md).

## License and bundled components

The [MIT license](LICENSE) covers original TypeBridge code. Fonts, icons, UI libraries, barcode libraries and runtime components retain their separate notices under `licenses/`, `web/THIRD-PARTY.txt` and in the distributed runtime. An open-source code license does not establish publication rights or consent for recordings, screenshots and store-review media. [Public downloads](https://github.com/SHAY5555-gif/TypeBridge/releases) include the Android APK and Windows packages.
