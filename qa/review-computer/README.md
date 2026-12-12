# Review computer

This optional QA fixture lets an authorized store reviewer pair with an isolated test computer. Run it only on a computer dedicated to public review, with its own receiver identity, synthetic data, local transcription provider and text input window. Disable cloud sync there. A reviewer can dictate and paste into this computer.

The Worker serves a stable HTTPS page. The browser uses the access code to decrypt a short-lived QR invitation locally. The computer sends an encrypted heartbeat every 12 seconds. The Worker serves its latest ciphertext from memory for up to 45 seconds. If it has just woken from hibernation or its last update has expired, it waits up to 18 seconds for a fresh heartbeat before reporting the computer offline. The screen confirmation contains only the last successful insertion time. The Google login and the review computer access code are separate.

The bundled microphone video is an illustrated guide. Record the current build on a disposable device with synthetic data for a store review that requires footage.

## Setup

1. Run the normal TypeBridge receiver on loopback port 4318, connect it to the encrypted relay, and attach the dedicated desktop text target. The target must acknowledge insertion after it verifies the text was inserted.
2. Generate two independent random 32-byte values in a private secret manager, encoded as unpadded base64url. Supply these to the computer as `REVIEW_ACCESS_CODE` and `REVIEW_WRITE_CODE`.
3. Let `readCode` be unpadded base64url of SHA-256 of the UTF-8 string `TypeBridge review read ` (including the trailing space) followed by `REVIEW_ACCESS_CODE`. Configure Worker secrets `READ_DIGEST` and `WRITE_DIGEST` as lowercase hex SHA-256 of the UTF-8 strings `readCode` and `REVIEW_WRITE_CODE`, respectively.
4. Deploy the fixture using its own Wrangler configuration from the verified release branch. The asset directory contains only the public viewer script.
5. In a restricted service on the review computer, set `REVIEW_URL` to the dedicated HTTPS origin, `REVIEW_ADMIN_FILE` to the local receiver credential path, and `REVIEW_RECEIPT` to the local confirmation file. Run `publish.py` with Python 3, qrcode, Pillow and cryptography. The receipt format uses a boolean `matched` and a Unix timestamp in seconds in `receivedAt`. Keep the computer and its network available throughout review.
6. Verify a clean reviewer browser can open the page, scan the QR with the signed app, dictate a synthetic sentence, send the draft, and see the confirmation time advance. Supply the page URL and the scoped access code in Play Console's private App access instructions.

Keep the reviewer account, access code, publisher credential, live QR images and device invitations in private operational storage. Use a separate isolated environment for each concurrent review that requires independent data.
