# Android Data safety assessment for build 40

Version 0.11.5, package `com.typebridge.mobile`, December 16, 2026. Scope is the internal testing track. The existing public version and its Play disclosures have a separate release process.

| Feature | Data and recipient | Purpose and retention checks |
|---|---|---|
| Live dictation | Microphone audio goes directly to ElevenLabs using a single-use ticket. The connected service receives the final text. A configured Gemini decision model sees that text. | User-initiated transcription and clarity assessment. Turning off live dictation skips the stream. A failed check or incomplete result can send the full recording to the configured speech pipeline. Treat both routes as off-device processing. |
| AI, polish and translation | Selected text or current editable text, draft text, chosen languages and any custom instruction go to the configured processing service and model. The fast translation option uses Alibaba Cloud Qwen MT. | User-requested editing. Assess user-generated content, including messages when applicable. Review downstream retention before claiming ephemeral processing or a service-provider sharing exception. |
| Pinyin and local translation | Local dictionary candidates and ML Kit translation input remain on device. Google can receive language and model information, installation identifiers, device and SDK information, usage and diagnostic metrics. | Model download, updates, diagnostics and performance. Treat model traffic separately from the text being translated. Check device identifiers, app activity and app performance declarations against the shipped SDK versions. |
| Account, connection and delivery | Existing Google profile data, device identifiers and account or guest credentials still go to the selected service. A second HTTPS address can reach the same cloud service after a connection failure. | Authentication and delivery. The alternate address does not change the processing provider or the destination of a private server. Keep credentials out of evidence. |
| Recovery and history | Drafts, undo state, optional local history and pending recordings remain in private storage. A retry can send the recording again. | Test upgrade retention, successful processing and explicit user choices. Check existing hosted, paired computer and manual-server routes separately. |

The Android manifest adds network-state access for the ML Kit translation library and the package-specific AndroidX signature permission for internal receivers. No new runtime permission is required. Compare the signed bundle against the prior store package before upload.

Before distribution beyond internal testing, reconcile the live policy and account deletion URL, actual provider contracts, optional and required collection, sharing, encryption and retention with the app-wide Play form. Keep separate evidence for [Google Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) and [ML Kit Android data disclosure](https://developers.google.com/ml-kit/android-data-disclosure). This document records the review in source. It does not publish a policy or change the Play form.

## AI strip Preview assessment

The optional agent path receives user-directed text from an authorized computer and hands it to the current editor. The return channel carries ephemeral pairing material, availability and result codes. No editor text, microphone audio, persistent history, clipboard copies, telemetry or cloud provider calls are part of that operation. Existing voice, rewrite and translation disclosures still apply when those tools are used.

The new provider requires the caller to hold Android's DUMP permission and run as the shell. The keyboard does not request DUMP for itself. The socket is local to the device, and the bundled adapter selects one USB transport. Review other authorized debugging transports, editor metadata limitations, the target app's data handling and the signed manifest before any store submission. This Preview does not change the published Play form.
