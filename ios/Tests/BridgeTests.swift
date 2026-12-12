import XCTest
import CryptoKit
@testable import TypeBridge

final class BridgeTests: XCTestCase {
    @MainActor func testLoopbackDesktopPairingAndPaste() async throws {
        #if targetEnvironment(simulator)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("typebridge-qa-invite.json")
        try XCTSkipUnless(FileManager.default.fileExists(atPath: file.path), "Requires the disposable desktop receiver")
        let qr = try Bridge.invitation(String(contentsOf: file, encoding: .utf8))
        let relay = try XCTUnwrap(URL(string: qr.string("relay")))
        guard relay.host == "localhost" else { throw Bridge.invalid }
        let c = try await Bridge.shared.pair(qr, installation: "ios-simulator-test", ttl: "3h")
        let studio = Studio()
        studio.load()
        guard studio.ready, studio.book.draft.isEmpty, studio.connections.isEmpty else { throw XCTSkip("Requires a clean simulator") }
        try studio.add(c)
        studio.book.draft = "Synthetic iPhone delivery check"
        try await studio.sendOrCheck()
        let restored = Studio()
        restored.load()
        XCTAssertEqual(restored.book.draft, studio.book.draft)
        for _ in 0..<20 where restored.book.delivery != nil {
            try await Task.sleep(nanoseconds: 200_000_000)
            try await restored.sendOrCheck()
        }
        XCTAssertNil(restored.book.delivery)
        XCTAssertEqual(restored.book.draft, "")
        XCTAssertEqual(restored.book.entries.first?.text, "Synthetic iPhone delivery check")
        XCTAssertEqual(restored.book.entries.first?.inserted, true)
        #else
        throw XCTSkip("Simulator-only integration fixture")
        #endif
    }

    func testTransportAndInviteValidation() throws {
        XCTAssertEqual(try Bridge.origin("https://bridge.example.org/"), "https://bridge.example.org")
        for bad in ["http://bridge.example.org", "https://key@bridge.example.org", "https://host.example/a", "https://host.example/?secret"] {
            XCTAssertThrowsError(try Bridge.origin(bad))
        }
        let sample: JSON = ["v": 2, "invite": "synthetic-invite-only", "cloudUrl": "https://bridge.example.org", "hostDeviceId": "test-host"]
        let uri = try "typebridge://pair?data=" + JSONSerialization.data(withJSONObject: sample).url64
        XCTAssertEqual(try Bridge.invitation(uri)["v"] as? Int, 2)
        var expired = sample
        expired["expiresAt"] = 1
        XCTAssertThrowsError(try Bridge.invitation(String(decoding: JSONSerialization.data(withJSONObject: expired), as: UTF8.self))) { error in
            XCTAssertEqual(error.localizedDescription, "פג תוקף ההזמנה")
        }
    }

    func testMalformedInvitationShowsPairingSpecificError() {
        for input in ["invalid invite", "typebridge://pair?data=not!base64", "[]"] {
            XCTAssertThrowsError(try Bridge.invitation(input)) { error in
                XCTAssertEqual(error.localizedDescription, "קוד ההזמנה אינו תקין")
            }
        }
    }

    func testManualConnectionRequiresFullCode() throws {
        let server = "https://bridge.example.org/"
        let code = String(repeating: "x", count: 31)
        XCTAssertThrowsError(try Bridge.manualConnection(server: server, code: code)) { error in
            XCTAssertEqual(error.localizedDescription, "קוד החיבור קצר מדי")
        }
        let connection = try Bridge.manualConnection(server: server, code: code + "x")
        XCTAssertEqual(connection.kind, .server)
        XCTAssertEqual(connection.origin, "https://bridge.example.org")
        XCTAssertThrowsError(try Bridge.manualConnection(server: "http://bridge.example.org", code: code + "x"))
    }

    @MainActor func testReleaseDeliveryPersistsDraftAndReplacesReceiptPrompt() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent("notebook.json")
        let studio = Studio(notebookURL: url)
        studio.ready = true
        studio.book.draft = "Synthetic release draft"
        let delivery = Delivery(text: studio.book.draft, connection: UUID(), target: "")
        studio.book.delivery = delivery
        studio.status = "טרם התקבל אישור הדבקה. אפשר לבדוק שוב."
        try studio.releaseDelivery()
        let saved = try JSONDecoder().decode(Notebook.self, from: Data(contentsOf: url))
        XCTAssertNil(saved.delivery)
        XCTAssertEqual(saved.draft, delivery.text)
        XCTAssertEqual(studio.status, "הטיוטה שוחררה לעריכה")

        studio.book.delivery = delivery
        try FileManager.default.removeItem(at: folder)
        XCTAssertThrowsError(try studio.releaseDelivery())
        XCTAssertEqual(studio.book.delivery?.id, delivery.id)
        XCTAssertEqual(studio.book.draft, delivery.text)
    }

    @MainActor func testDiscardRecordingKeepsDraftAndReplacesSpeechError() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appendingPathComponent("notebook.json")
        let studio = Studio(notebookURL: url)
        studio.ready = true
        studio.book.draft = "Synthetic audio draft"
        let recording = Recording(options: Options(), connection: nil)
        let audio = folder.appendingPathComponent(recording.name)
        try Data([0]).write(to: audio)
        studio.book.recording = recording
        studio.status = "נדרשת הרשאת זיהוי דיבור"
        try studio.discardRecording()
        let saved = try JSONDecoder().decode(Notebook.self, from: Data(contentsOf: url))
        XCTAssertFalse(FileManager.default.fileExists(atPath: audio.path))
        XCTAssertNil(saved.recording)
        XCTAssertEqual(saved.draft, "Synthetic audio draft")
        XCTAssertEqual(studio.status, "ההקלטה נמחקה")
    }

    @MainActor func testDiscardRecordingCanRetryAfterNotebookSaveFails() throws {
        let files = FileManager.default
        let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: folder) }
        let url = folder.appendingPathComponent("notebook.json")
        let studio = Studio(notebookURL: url)
        studio.ready = true
        let draft = "Synthetic draft to recover"
        studio.book.draft = draft
        let recording = Recording(options: Options(), connection: nil)
        studio.book.recording = recording
        let audio = folder.appendingPathComponent(recording.name)
        let sample = Data([1, 2, 3])
        try sample.write(to: audio)
        try studio.save()
        let originalNotebook = try Data(contentsOf: url)

        // Block atomic replacement of the notebook while leaving the audio removable.
        let backup = folder.appendingPathComponent("notebook-backup.json")
        try files.moveItem(at: url, to: backup)
        try files.createDirectory(at: url, withIntermediateDirectories: false)
        XCTAssertThrowsError(try studio.discardRecording())
        XCTAssertEqual(try Data(contentsOf: audio), sample)
        XCTAssertEqual(studio.book.recording?.id, recording.id)
        XCTAssertEqual(studio.book.draft, draft)
        try files.removeItem(at: url)
        try files.moveItem(at: backup, to: url)
        XCTAssertEqual(try Data(contentsOf: url), originalNotebook)

        try studio.discardRecording()
        let saved = try JSONDecoder().decode(Notebook.self, from: Data(contentsOf: url))
        XCTAssertFalse(files.fileExists(atPath: audio.path))
        XCTAssertNil(saved.recording)
        XCTAssertEqual(saved.draft, draft)
    }

    @MainActor func testInterruptedRecordingDiscardFinishesOnReload() throws {
        let files = FileManager.default
        for fileAlreadyRemoved in [false, true] {
            let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try files.createDirectory(at: folder, withIntermediateDirectories: false)
            defer { try? files.removeItem(at: folder) }
            let notebook = folder.appendingPathComponent("notebook.json")
            let recording = Recording(options: Options(), connection: nil)
            let audio = folder.appendingPathComponent(recording.name)
            if !fileAlreadyRemoved { try Data([1, 2, 3]).write(to: audio) }
            let other = folder.appendingPathComponent(UUID().uuidString + ".m4a")
            try Data([4, 5, 6]).write(to: other)

            var interrupted = Notebook()
            interrupted.draft = "Keep this draft"
            interrupted.recording = recording
            interrupted.pendingRecordingDiscard = recording.id
            try JSONEncoder().encode(interrupted).write(to: notebook)
            let reopened = Studio(notebookURL: notebook)
            reopened.load()
            let persisted = try JSONDecoder().decode(Notebook.self, from: Data(contentsOf: notebook))
            XCTAssertTrue(reopened.ready)
            XCTAssertNil(persisted.recording)
            XCTAssertNil(persisted.pendingRecordingDiscard)
            XCTAssertEqual(persisted.draft, interrupted.draft)
            XCTAssertFalse(files.fileExists(atPath: audio.path))
            XCTAssertEqual(try Data(contentsOf: other), Data([4, 5, 6]))
        }
    }

    func testOrderedOverlappingParts() {
        XCTAssertEqual(Studio.join(["שלום לכולם היום", "לכולם היום בבוקר", "בבוקר תודה"]), "שלום לכולם היום בבוקר תודה")
        XCTAssertEqual(Studio.join(["one two", "three"]), "one two three")
    }

    func testConnectionKeychain() throws {
        let value = Data("test-only".utf8)
        try Keychain.save("test-key", value)
        XCTAssertEqual(try Keychain.read("test-key"), value)
    }

    func testAndroidCompatibleEnvelope() throws {
        let rsa = try XCTUnwrap(SecKeyCreateRandomKey([kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeySizeInBits: 2048] as CFDictionary, nil))
        let publicKey = try XCTUnwrap(SecKeyCopyPublicKey(rsa))
        let pkcs1 = try XCTUnwrap(SecKeyCopyExternalRepresentation(publicKey, nil) as Data?)
        // SPKI header for the RSA-2048 public keys emitted by the Node and Android clients.
        let header = try XCTUnwrap(Data(base64Encoded: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"))
        let envelope = try Envelope(publicKey: (header + pkcs1).url64, payload: ["text": "synthetic draft"])
        let encryptedKey = try Data(url64: envelope.json.string("key"))
        let key = try XCTUnwrap(SecKeyCreateDecryptedData(rsa, .rsaEncryptionOAEPSHA256, encryptedKey as CFData, nil) as Data?)
        let cipher = try Data(url64: envelope.json.string("data"))
        let nonce = try AES.GCM.Nonce(data: Data(url64: envelope.json.string("iv")))
        let message = try AES.GCM.open(.init(nonce: nonce, ciphertext: cipher.dropLast(16), tag: cipher.suffix(16)), using: SymmetricKey(data: key), authenticating: Data("TypeBridge/1/\(envelope.id)/request".utf8))
        XCTAssertEqual(try Bridge.object(message)["text"] as? String, "synthetic draft")
        XCTAssertThrowsError(try envelope.open(envelope.json))
    }
}
