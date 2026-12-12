import AVFoundation
import CryptoKit
import Speech
import SwiftUI

struct Entry: Codable, Identifiable {
    var id = UUID()
    var date = Date()
    var text: String
    var inserted: Bool
}
struct Options: Codable {
    var language = "he"
    var target = "en"
    var mode = "dictation"
    var engine = "local"
    var style = "clean"
}
struct Recording: Codable {
    var id = UUID()
    var options: Options
    var connection: UUID?
    var parts: [String] = []
    var name: String { id.uuidString + ".m4a" }
}
struct Delivery: Codable {
    var id = UUID().uuidString
    var text: String
    var connection: UUID
    var target: String
}
struct Notebook: Codable {
    var draft = ""
    var undo = ""
    var entries: [Entry] = []
    var recording: Recording?
    var pendingRecordingDiscard: UUID?
    var delivery: Delivery?
    var options = Options()
    var target = ""
    var selected: UUID?
    var installation = "tb-ios-" + UUID().uuidString
}

@MainActor
final class Studio: NSObject, ObservableObject, AVAudioRecorderDelegate {
    @Published var book = Notebook()
    @Published var connections: [Connection] = []
    @Published var status = ""
    @Published var busy = false
    @Published var recording = false
    @Published var level: Double = 0
    @Published var elapsed = 0
    @Published var ready = false
    private var loaded = false
    private var recorder: AVAudioRecorder?
    private var timer: Timer?
    private var lastSound = Date()
    private let notebookOverride: URL?
    var connection: Connection? { connections.first { $0.id == book.selected } }
    var locked: Bool { !ready || busy || recording }
    private var notebookURL: URL { get throws { try notebookOverride ?? Storage.privateFolder().appendingPathComponent("notebook.json") } }

    init(notebookURL: URL? = nil) {
        notebookOverride = notebookURL
        super.init()
    }

    func load() {
        guard !loaded else { return }
        do {
            let url = try notebookURL
            if FileManager.default.fileExists(atPath: url.path) {
                book = try JSONDecoder().decode(Notebook.self, from: Data(contentsOf: url))
            }
            if let data = try Keychain.read("connections") {
                connections = try JSONDecoder().decode([Connection].self, from: data)
            }
            loaded = true
            ready = true
            if let discard = book.pendingRecordingDiscard {
                try finishRecordingDiscard(discard)
            } else {
                try save()
            }
        } catch { status = error.localizedDescription }
    }
    func save() throws {
        guard ready else { throw BridgeError.message("האחסון הפרטי אינו זמין") }
        try JSONEncoder().encode(book).write(to: notebookURL, options: [.atomic, .completeFileProtection])
    }
    func persist() { do { try save() } catch { status = error.localizedDescription } }
    func run(_ work: @escaping () async throws -> Void) {
        guard !locked else { return }
        busy = true
        Task {
            defer { busy = false }
            do { try await work() } catch { status = error.localizedDescription }
        }
    }
    func choose(_ id: UUID?) {
        book.selected = id
        book.target = ""
        persist()
    }
    func add(_ new: Connection) throws {
        var updated = connections
        if let same = updated.firstIndex(where: { $0.kind == new.kind && $0.origin == new.origin && $0.name == new.name }),
           book.recording?.connection != updated[same].id && book.delivery?.connection != updated[same].id {
            updated.remove(at: same)
        }
        updated.append(new)
        try Keychain.save("connections", JSONEncoder().encode(updated))
        connections = updated
        if book.options.engine == "local" { book.options.engine = "elevenlabs" }
        choose(new.id)
        status = "מחובר: " + new.name
    }
    func forget() async throws {
        guard let c = connection else { return }
        if c.kind == .guest {
            _ = try await Bridge.shared.request(c, "/api/cloud/guest/disconnect", [:])
        }
        let remaining = connections.filter { $0.id != c.id }
        try Keychain.save("connections", JSONEncoder().encode(remaining))
        connections = remaining
        choose(nil)
        status = "החיבור נותק"
    }
    func start() async throws {
        guard book.recording == nil, book.delivery == nil else { return }
        guard connection != nil || book.options.engine == "local" else { throw BridgeError.message("יש לחבר מחשב או לבחור תמלול במכשיר") }
        let allowed = await withCheckedContinuation { continuation in
            AVAudioSession.sharedInstance().requestRecordPermission { continuation.resume(returning: $0) }
        }
        guard allowed else { throw BridgeError.message("יש לאפשר גישה למיקרופון בהגדרות") }
        let session = AVAudioSession.sharedInstance()
        let pending = Recording(options: book.options, connection: connection?.id)
        let file = try Storage.privateFolder().appendingPathComponent(pending.name)
        try session.setCategory(.record, mode: .measurement)
        try session.setActive(true)
        do {
            let audio = try AVAudioRecorder(url: file, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 24000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 64000])
            audio.isMeteringEnabled = true
            audio.delegate = self
            guard audio.record() else { throw BridgeError.message("לא ניתן להתחיל להקליט") }
            recorder = audio
            book.recording = pending
            try save()
            recording = true
            lastSound = Date()
            elapsed = 0
            UIApplication.shared.isIdleTimerDisabled = true
            startMeter()
            status = "מקליט"
        } catch {
            recorder?.stop()
            recorder = nil
            try? session.setActive(false)
            throw error
        }
    }
    private func startMeter() {
        timer = Timer.scheduledTimer(timeInterval: 0.2, target: self, selector: #selector(meter), userInfo: nil, repeats: true)
    }
    @objc private func meter() {
        guard let recorder, recording else { return }
        recorder.updateMeters()
        let peak = recorder.peakPower(forChannel: 0)
        level = min(1, max(0, (Double(peak) + 55) / 55))
        elapsed = Int(recorder.currentTime)
        if peak > -54 { lastSound = Date() }
        if Date().timeIntervalSince(lastSound) >= 120 { stop(process: true) }
    }
    func stop(process: Bool) {
        guard recording else { return }
        recording = false
        timer?.invalidate()
        timer = nil
        recorder?.stop()
        recorder = nil
        UIApplication.shared.isIdleTimerDisabled = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        persist()
        status = "ההקלטה נשמרה לתמלול"
        if process { run { try await self.transcribe() } }
    }
    nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        Task { @MainActor in self.stop(process: false) }
    }

    func transcribe() async throws {
        guard var pending = book.recording else { return }
        let source = try Storage.privateFolder().appendingPathComponent(pending.name)
        if pending.options.engine == "local" {
            guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: pending.options.language == "auto" ? Locale.current.identifier : pending.options.language)),
                  recognizer.supportsOnDeviceRecognition else { throw BridgeError.message("התמלול המקומי אינו זמין לשפה זו במכשיר") }
            let permission = await withCheckedContinuation { continuation in SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) } }
            guard permission == .authorized else { throw BridgeError.message("נדרשת הרשאת זיהוי דיבור") }
            let request = SFSpeechURLRecognitionRequest(url: source)
            request.requiresOnDeviceRecognition = true
            let text: String = try await withCheckedThrowingContinuation { continuation in
                var finished = false
                _ = recognizer.recognitionTask(with: request) { result, error in
                    guard !finished else { return }
                    if let result, result.isFinal { finished = true; continuation.resume(returning: result.bestTranscription.formattedString) }
                    else if let error { finished = true; continuation.resume(throwing: error) }
                }
            }
            pending.parts = [text]
        } else {
            guard let c = connection, c.id == pending.connection else { throw BridgeError.message("יש לבחור את החיבור שבו התחילה ההקלטה") }
            let asset = AVURLAsset(url: source)
            let seconds = try await asset.load(.duration).seconds
            guard seconds.isFinite, seconds > 0 else { throw Bridge.invalid }
            let partLength = 90.0
            let count = Int(ceil(seconds / partLength))
            while pending.parts.count < count {
                let index = pending.parts.count
                status = "מתמלל \(index + 1) מתוך \(count)"
                let part: URL
                if count == 1 { part = source }
                else {
                    part = try Storage.privateFolder().appendingPathComponent(UUID().uuidString + ".m4a")
                    guard let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { throw Bridge.invalid }
                    let start = max(0, Double(index) * partLength - 2)
                    let end = min(seconds, Double(index + 1) * partLength)
                    exporter.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600), end: CMTime(seconds: end, preferredTimescale: 600))
                    exporter.outputURL = part
                    exporter.outputFileType = .m4a
                    await exporter.export()
                    guard exporter.status == .completed else { try? FileManager.default.removeItem(at: part); throw Bridge.invalid }
                }
                defer { if part != source { try? FileManager.default.removeItem(at: part) } }
                let opts = pending.options
                let body: JSON = ["requestId": "\(pending.id.uuidString)-\(index)", "audioBase64": try Data(contentsOf: part).base64EncodedString(), "mimeType": "audio/mp4", "mode": opts.mode, "language": opts.language, "targetLanguage": opts.target, "casualStyle": opts.style, "providers": [opts.engine], "deliverToDesktop": false]
                let result = try await Bridge.shared.request(c, "/api/transcribe", body)
                pending.parts.append(try result.string("output"))
                book.recording = pending
                try save()
            }
        }
        let text = Self.join(pending.parts)
        guard !text.isEmpty else { throw BridgeError.message("לא זוהה דיבור") }
        let previous = book
        book.undo = book.draft
        book.draft += book.draft.isEmpty ? text : "\n" + text
        book.recording = nil
        do { try save() } catch { book = previous; throw error }
        try? FileManager.default.removeItem(at: source)
        status = "הטיוטה מוכנה לעריכה"
    }

    nonisolated static func join(_ parts: [String]) -> String {
        var words: [Substring] = []
        for part in parts {
            let next = part.split(whereSeparator: { $0.isWhitespace })
            var overlap = min(48, words.count, next.count)
            while overlap > 0 && !words.suffix(overlap).elementsEqual(next.prefix(overlap)) { overlap -= 1 }
            words.append(contentsOf: next.dropFirst(overlap))
        }
        return words.joined(separator: " ")
    }

    func rewrite(_ mode: String) async throws {
        guard let c = connection else { throw BridgeError.message("יש לבחור חיבור לעיבוד הטקסט") }
        let source = book.draft
        let result = try await Bridge.shared.request(c, "/api/rewrite", ["requestId": UUID().uuidString, "text": source, "mode": mode, "language": book.options.language, "targetLanguage": book.options.target])
        let output = try result.string("output")
        book.undo = source
        book.draft = output
        try save()
        status = "הטיוטה עודכנה"
    }
    func archive(inserted: Bool = false) throws {
        if !book.draft.isEmpty { book.entries.insert(Entry(text: book.draft, inserted: inserted), at: 0) }
        book.draft = ""
        book.undo = ""
        try save()
    }
    func sendOrCheck() async throws {
        guard let c = connection else { throw Bridge.invalid }
        let receipt: JSON
        if let pending = book.delivery {
            guard pending.connection == c.id else { throw BridgeError.message("יש לחזור לחיבור שבו נשלח הטקסט") }
            receipt = try await Bridge.shared.request(c, "/api/desktop/delivery?id=" + pending.id)
        } else {
            let delivery = Delivery(text: book.draft, connection: c.id, target: book.target)
            book.delivery = delivery
            try save()
            receipt = try await Bridge.shared.send(delivery.text, id: delivery.id, target: delivery.target, connection: c)
        }
        switch receipt["state"] as? String {
        case "inserted":
            book.delivery = nil
            try archive(inserted: true)
            status = "הטקסט הודבק במחשב"
        case "blocked", "expired":
            book.delivery = nil
            try save()
            status = "ההדבקה לא הושלמה. הטיוטה נשמרה."
        default: status = "טרם התקבל אישור הדבקה. אפשר לבדוק שוב."
        }
    }

    func releaseDelivery() throws {
        guard let delivery = book.delivery else { return }
        book.delivery = nil
        do { try save() } catch { book.delivery = delivery; throw error }
        status = "הטיוטה שוחררה לעריכה"
    }

    func discardRecording() throws {
        guard let recording = book.recording else { return }
        // Keep the reference until the private file is gone, including across a restart.
        book.pendingRecordingDiscard = recording.id
        do { try save() } catch { book.pendingRecordingDiscard = nil; throw error }
        try finishRecordingDiscard(recording.id)
        status = "ההקלטה נמחקה"
    }

    private func finishRecordingDiscard(_ id: UUID) throws {
        let url = try notebookURL.deletingLastPathComponent().appendingPathComponent(id.uuidString + ".m4a")
        do { try FileManager.default.removeItem(at: url) }
        catch let error as CocoaError where error.code == .fileNoSuchFile { /* A previous attempt removed it. */ }
        let previous = book
        if book.recording?.id == id { book.recording = nil }
        book.pendingRecordingDiscard = nil
        do { try save() } catch { book = previous; throw error }
    }
}
