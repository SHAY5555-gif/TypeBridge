import Foundation
import AppKit
import AVFoundation

struct MacPairingLinkClaim {
    let cloudLinkStatus: [String: Any]
    private let hostDeviceId: String
    private let hostName: String

    init?(_ response: [String: Any]) {
        guard (response["ok"] as? Bool) == true,
              let target = response["guestTarget"] as? [String: Any],
              (target["active"] as? Bool) == true,
              let id = target["hostDeviceId"] as? String,
              !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }

        var status = (response["status"] as? [String: Any]) ?? [:]
        status["guestTarget"] = target
        cloudLinkStatus = status
        hostDeviceId = id
        let name = (target["hostName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        hostName = name.isEmpty ? "מחשב יעד" : name
    }

    func select(in preferences: inout MacPreferences) {
        preferences.pasteTargetMode = "guest"
        preferences.pasteTargetDeviceId = hostDeviceId
        preferences.pasteTargetLabel = hostName
    }
}

/// The child writes this line only after binding the loopback socket.
/// A busy Preview port must never receive a probe or another app's credentials.
final class MacPreviewListener {
    let output = Pipe()
    private let marker: Data
    private let lock = NSLock()
    private var prefix = Data()

    init(port: Int) {
        marker = Data("TypeBridge listening at http://127.0.0.1:\(port)\n".utf8)
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty else {
                handle.readabilityHandler = nil
                return
            }
            self?.receive(chunk)
        }
    }

    private func receive(_ chunk: Data) {
        lock.lock()
        defer { lock.unlock() }
        prefix.append(chunk.prefix(marker.count - prefix.count))
    }

    var isReady: Bool {
        lock.lock()
        defer { lock.unlock() }
        return prefix == marker
    }
}

public final class MacBridgeService {
    public let rootDir: String
    public let dataDir: String
    public let port: Int

    public var preferences: MacPreferences
    public private(set) var connected: Bool = false
    public var paused: Bool = false {
        didSet {
            statusText = paused ? "ההדבקה מושהית" : (connected ? "מוכן לקבל טקסט" : statusText)
            onChanged?()
        }
    }
    public private(set) var isDictating: Bool = false
    public private(set) var isMeetingRecording: Bool = false
    private let queue = MacDictationQueue()
    public private(set) var pendingRecordings = 0
    public var isTranscribing: Bool { pendingRecordings > 0 }
    public private(set) var liveState = "idle"
    public private(set) var statusText: String = "מתחבר לשירות המקומי..."
    public private(set) var lastActivity: String = "החזיקו Ctrl+Option או לחצו Ctrl+Option+Space להכתבה בכל חלון."
    public private(set) var playingHistoryId: String = ""

    public private(set) var statusPayload: [String: Any] = [:]
    public private(set) var historyItems: [[String: Any]] = []
    public private(set) var dictionaryItems: [[String: Any]] = []
    public private(set) var snippetItems: [[String: Any]] = []
    public private(set) var presetItems: [[String: Any]] = []
    public private(set) var noteItems: [[String: Any]] = []
    public private(set) var meetingItems: [[String: Any]] = []
    public private(set) var statsPayload: [String: Any] = [:]
    public private(set) var cloudLinkPayload: [String: Any] = [:]
    @MainActor private var pairingLinkRevision = 0
    public private(set) var lastLensAnswer: [String: Any] = [:]
    public private(set) var pendingLensImageBase64: String = ""
    public private(set) var pendingLensAppName: String = ""
    public private(set) var pendingLensWindowTitle: String = ""

    public private(set) var updateAvailable: Bool = false
    public private(set) var updateLatestVersion: String = ""
    public private(set) var updateCurrentVersion: String = ""
    public private(set) var updateInstalling: Bool = false
    public private(set) var updateProgress: Double = 0
    public private(set) var updateError: String = ""
    private var updateUrl: String = ""
    private var updateSha256: String = ""
    private var lastUpdateCheck: Date = .distantPast
    private var updateCheckRunning = false

    public func checkForUpdate(force: Bool = false) async {
        if MacDesktopProfile.isPreview || updateCheckRunning { return }
        updateCheckRunning = true
        defer { updateCheckRunning = false }
        lastUpdateCheck = Date()
        do {
            let info = try await requestJson("/api/update/status" + (force ? "?force=1" : ""), method: "GET", timeout: 25)
            updateCurrentVersion = (info["current"] as? String) ?? ""
            updateLatestVersion = (info["latest"] as? String) ?? ""
            updateUrl = (info["url"] as? String) ?? ""
            updateSha256 = (info["sha256"] as? String) ?? ""
            updateAvailable = ((info["available"] as? Bool) ?? false)
                && MacUpdater.isTrustedReleaseUrl(updateUrl)
                && updateSha256.count == 64
            if !updateInstalling { updateError = "" }
        } catch {
            if force { updateError = Self.explain(error.localizedDescription) }
        }
        await MainActor.run { self.onChanged?() }
    }

    public func installUpdate() async throws {
        if MacDesktopProfile.isPreview {
            throw NSError(domain: "TypeBridgeUpdate", code: 403, userInfo: [NSLocalizedDescriptionKey: "NO_UPDATE_AVAILABLE"])
        }
        if updateInstalling { return }
        if !updateAvailable { await checkForUpdate(force: true) }
        guard updateAvailable else {
            throw NSError(domain: "TypeBridgeUpdate", code: 404, userInfo: [NSLocalizedDescriptionKey: "NO_UPDATE_AVAILABLE"])
        }
        updateInstalling = true
        updateProgress = 0
        updateError = ""
        lastActivity = "מוריד עדכון לגרסה \(updateLatestVersion)…"
        await MainActor.run { self.onChanged?() }
        do {
            var lastReported = 0.0
            let script = try await MacUpdater.prepare(urlString: updateUrl, sha256: updateSha256) { [weak self] p in
                guard let self = self else { return }
                self.updateProgress = p
                if p - lastReported >= 0.03 || p >= 1 {
                    lastReported = p
                    DispatchQueue.main.async { self.onChanged?() }
                }
            }
            lastActivity = "מתקין את גרסה \(updateLatestVersion) ומפעיל מחדש…"
            logEvent("UPDATE_APPLY", "from=\(updateCurrentVersion) to=\(updateLatestVersion)")
            try MacUpdater.launchSwap(scriptURL: script)
            await MainActor.run {
                self.onChanged?()
                NSApp.terminate(nil)
            }
        } catch {
            updateInstalling = false
            updateError = Self.explain(error.localizedDescription)
            lastActivity = "העדכון נכשל: \(updateError)"
            await MainActor.run { self.onChanged?() }
            throw error
        }
    }

    public var onChanged: (() -> Void)?
    public var onWaveform: ((Double, [Double], TimeInterval) -> Void)?
    public var onLivePreview: ((String) -> Void)?

    public weak var capsulePanel: FloatingCapsulePanel?
    public let shortcutMonitor = MacShortcutMonitor()
    private let recorder = MacAudioRecorder()
    private var audioPlayer: AVAudioPlayer?

    private let clientId: String
    private let pairingToken: String
    private let urlSession: URLSession
    private var runtimeProcess: Process?
    private var previewListener: MacPreviewListener?
    private var pollTask: Task<Void, Never>?
    private var stopped = false

    private var activeRecordingId: String = ""
    private var activeRecordingInserter: (String) -> InsertionResult = MacTextInserter.insertAtCurrentFocus
    private var activeWavPath: String = ""
    private var activeToolKind: String = "dictate"
    private var activePresetId: String = ""
    private var activeHandsFree: Bool = false
    private var activeLive: MacLiveBuffer?
    private var livePump: Task<String?, Error>?
    @MainActor private var refreshingRecordings = false
    @MainActor private var refreshAgain = false
    private var recordingPreferences: MacPreferences?
    private var activeDraftRevision = 0
    private(set) var draftRevision = 0
    func draftEdited() { draftRevision &+= 1 }
    private var activeTarget = (mode: "local", id: "")
    private var lastRecordingId: String = ""
    private var attemptedAutoRecoveryIds = Set<String>()
    private var isAutoRecovering = false
    private let eventLogLock = NSLock()

    public init(rootDir: String, dataDir: String, port: Int) {
        self.rootDir = rootDir
        self.dataDir = dataDir
        self.port = port

        try? FileManager.default.createDirectory(atPath: dataDir, withIntermediateDirectories: true)

        let idPath = (dataDir as NSString).appendingPathComponent("desktop-client-id")
        if let existing = try? String(contentsOfFile: idPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
           !existing.isEmpty {
            self.clientId = existing
        } else {
            let fresh = UUID().uuidString.lowercased()
            try? fresh.write(toFile: idPath, atomically: true, encoding: .utf8)
            self.clientId = fresh
        }

        let tokenPath = (dataDir as NSString).appendingPathComponent("pairing-token")
        if let existingTok = try? String(contentsOfFile: tokenPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
           existingTok.count >= 32 {
            self.pairingToken = existingTok
        } else {
            var randomBytes = [UInt8](repeating: 0, count: 24)
            _ = SecRandomCopyBytes(kSecRandomDefault, randomBytes.count, &randomBytes)
            let hex = randomBytes.map { String(format: "%02x", $0) }.joined()
            FileManager.default.createFile(atPath: tokenPath, contents: hex.data(using: .utf8), attributes: [.posixPermissions: 0o600])
            self.pairingToken = hex
        }

        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 14400
        cfg.timeoutIntervalForResource = 14400
        self.urlSession = URLSession(configuration: cfg)

        self.preferences = Self.loadPreferences(dataDir: dataDir)
        logEvent("SERVICE_INIT", "port=\(port)")

        if !MacDesktopProfile.isPreview { Self.seedProviderSecrets() }
        wireShortcutMonitor()
    }

    private static func seedProviderSecrets() {
        var secrets = MacKeychainStore.readSecrets()
        var seeded = false
        for envKey in [
            "OPENAI_API_KEY", "VERCEL_AI_GATEWAY_API_KEY", "AI_GATEWAY_API_KEY", "ELEVENLABS_API_KEY", "ELEVENLABS_MODEL",
            "QWEN_API_KEY", "QWEN_API_URL", "QWEN_MODEL", "DASHSCOPE_API_KEY",
            "GEMINI_API_KEY", "GEMINI_CREDENTIAL_SCOPE", "GEMINI_MODEL",
        ] {
            if (secrets[envKey] ?? "").isEmpty,
               let envVal = ProcessInfo.processInfo.environment[envKey],
               !envVal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                secrets[envKey] = envVal
                seeded = true
            }
        }
        if seeded {
            MacKeychainStore.saveSecrets(secrets)
        }
    }

    private static func loadPreferences(dataDir: String) -> MacPreferences {
        let path = (dataDir as NSString).appendingPathComponent("desktop-preferences.json")
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
              var decoded = try? JSONDecoder().decode(MacPreferences.self, from: data) else {
            return MacPreferences()
        }
        decoded.normalizeInPlace()
        decoded.upgradeLiveDefaults()
        return decoded
    }

    public func savePreferences() {
        preferences.normalizeInPlace()
        let path = (dataDir as NSString).appendingPathComponent("desktop-preferences.json")
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? enc.encode(preferences) {
            try? data.write(to: URL(fileURLWithPath: path), options: .atomic)
        }
        // Called from async transcription code too: AppKit windows may only be touched on the main thread.
        if Thread.isMainThread {
            applyPreferenceSideEffects()
        } else {
            DispatchQueue.main.async { [weak self] in self?.applyPreferenceSideEffects() }
        }
    }

    private func applyPreferenceSideEffects() {
        syncShortcutBindings()
        syncCapsuleState()
        onChanged?()
    }

    private func wireShortcutMonitor() {
        syncShortcutBindings()
        shortcutMonitor.onHoldStarted = { [weak self] binding in
            DispatchQueue.main.async {
                guard let self = self, !self.isDictating else { return }
                self.startRecording(toolKind: binding.toolKind, presetId: binding.presetId, handsFree: false)
            }
        }
        shortcutMonitor.onHoldReleased = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self, self.isDictating, !self.activeHandsFree else { return }
                let id = self.activeRecordingId
                Task { @MainActor in
                    guard self.activeRecordingId == id, !self.activeHandsFree else { return }
                    await self.stopAndTranscribe()
                }
            }
        }
        shortcutMonitor.onToggleTriggered = { [weak self] binding in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if self.isDictating {
                    Task { await self.stopAndTranscribe() }
                } else {
                    self.startRecording(toolKind: binding.toolKind, presetId: binding.presetId, handsFree: true)
                }
            }
        }
        shortcutMonitor.onInstantTriggered = { [weak self] binding in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if binding.toolKind == "retranscribe", !self.lastRecordingId.isEmpty {
                    Task { await self.retranscribeHistoryItem(id: self.lastRecordingId, pasteToTarget: true) }
                }
            }
        }
        shortcutMonitor.onCancelRequested = { [weak self] in
            DispatchQueue.main.async {
                self?.cancelRecording()
            }
        }
    }

    public func syncShortcutBindings() {
        var combined = preferences.shortcuts
        for preset in presetItems {
            if let sc = preset["shortcut"] as? String, !sc.isEmpty,
               let id = preset["id"] as? String,
               let name = preset["name"] as? String {
                combined.append(ShortcutBindingPref(
                    id: "preset:\(id)",
                    label: name,
                    description: "",
                    gesture: sc,
                    behavior: "toggle",
                    enabled: true,
                    toolKind: "preset",
                    presetId: id
                ))
            }
        }
        shortcutMonitor.enableDoubleTapCtrl = preferences.doubleTapCtrlToggle
        shortcutMonitor.bindings = combined
    }

    public func syncCapsuleState() {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { [weak self] in self?.syncCapsuleState() }
            return
        }
        guard let panel = capsulePanel else { return }
        let remote = activeRemotePasteTarget()
        panel.remoteTargetActive = remote.isRemote
        panel.remoteTargetLabel = remote.label
        panel.setDisplayMode(preferences.floatingBarMode, activeSessionNow: isDictating || isTranscribing)
    }

    public func activeRemotePasteTarget() -> (isRemote: Bool, useGuest: Bool, deviceId: String, label: String) {
        let mode = MacPreferences.normalizePasteTargetMode(preferences.pasteTargetMode)
        if mode == "guest" {
            if let gt = cloudLinkPayload["guestTarget"] as? [String: Any],
               (gt["active"] as? Bool) == true {
                let hostName = (gt["hostName"] as? String) ?? "מחשב יעד"
                let hostId = (gt["hostDeviceId"] as? String) ?? ""
                return (true, true, hostId, hostName.isEmpty ? "מחשב יעד" : hostName)
            }
            return (false, false, "", "")
        }
        if mode == "device", !preferences.pasteTargetDeviceId.isEmpty {
            let devices = (cloudLinkPayload["devices"] as? [[String: Any]]) ?? []
            let matched = devices.first { ($0["id"] as? String) == preferences.pasteTargetDeviceId }
            let name = (matched?["name"] as? String) ?? preferences.pasteTargetLabel
            return (true, false, preferences.pasteTargetDeviceId, name.isEmpty ? "מחשב מרוחק" : name)
        }
        return (false, false, "", "")
    }

    public func setPasteTargetToLocal() {
        preferences.pasteTargetMode = "local"
        preferences.pasteTargetDeviceId = ""
        preferences.pasteTargetLabel = ""
        savePreferences()
    }

    @MainActor func selectPairingLinkGuest(_ claim: MacPairingLinkClaim) {
        pairingLinkRevision += 1
        cloudLinkPayload.merge(claim.cloudLinkStatus) { _, claimed in claimed }
        claim.select(in: &preferences)
        savePreferences()
    }

    public func shouldUseLiveForLanguage(_ code: String) -> Bool {
        let mode = MacPreferences.normalizeLiveMode(preferences.liveMode)
        if mode == "off" { return false }
        if mode == "always" { return true }
        let target = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let base = target.split(separator: "-").first.map(String.init) ?? target
        return preferences.liveLanguages.contains { entry in
            let norm = entry.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return norm == target || norm == base
        }
    }

    public func startRuntimeIfNeeded() throws {
        if let proc = runtimeProcess, proc.isRunning { return }

        var env = MacDesktopProfile.environment(dataDir: dataDir)
        env.merge(Self.loopbackEnvironment(dataDir: dataDir, port: port)) { _, local in local }
        for (k, v) in MacKeychainStore.readSecrets() where !v.isEmpty {
            env[k] = v
        }
        previewListener = MacDesktopProfile.isPreview ? MacPreviewListener(port: port) : nil
        runtimeProcess = try Self.launchRuntime(rootDir: rootDir, dataDir: dataDir, environment: env, listener: previewListener)
    }

    static func loopbackEnvironment(dataDir: String, port: Int) -> [String: String] {
        ["TYPEBRIDGE_DATA": dataDir, "TYPEBRIDGE_PORT": String(port), "TYPEBRIDGE_HOST": "127.0.0.1"]
    }

    static func runtimeNode(rootDir: String, searchPath: String? = nil) -> String? {
        let pathNodes = searchPath?.components(separatedBy: ":").map { directory in
            URL(fileURLWithPath: directory.isEmpty ? "." : directory, isDirectory: true).appendingPathComponent("node").path
        } ?? []
        let candidates = [
            (rootDir as NSString).appendingPathComponent("runtime/node"),
            (Bundle.main.resourcePath.map { ($0 as NSString).appendingPathComponent("app/runtime/node") }) ?? "",
        ] + pathNodes + [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
        ]
        return candidates.first { !$0.isEmpty && FileManager.default.isExecutableFile(atPath: $0) }
    }

    // Launch configuration is supplied by the caller. The self-test can use the
    // same Node entry point without creating a service or accessing Keychain.
    static func launchRuntime(rootDir: String, dataDir: String, environment: [String: String],
                              resolvedNode: String? = nil, listener: MacPreviewListener? = nil) throws -> Process {
        let node = resolvedNode ?? runtimeNode(rootDir: rootDir)
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: node ?? "/usr/bin/env")
        proc.arguments = (node == nil ? ["node"] : []) + [(rootDir as NSString).appendingPathComponent("server/index.mjs")]
        proc.currentDirectoryURL = URL(fileURLWithPath: rootDir)

        proc.environment = environment

        let logPath = (dataDir as NSString).appendingPathComponent("server.log")
        if !FileManager.default.fileExists(atPath: logPath) {
            FileManager.default.createFile(atPath: logPath, contents: nil)
        }
        if let logHandle = FileHandle(forWritingAtPath: logPath) {
            _ = try? logHandle.seekToEnd()
            proc.standardOutput = logHandle
            proc.standardError = logHandle
        }

        if let listener { proc.standardOutput = listener.output }
        try proc.run()
        return proc
    }

    public func startBackgroundLoop() {
        stopped = false
        pollTask = Task { [weak self] in
            guard let self = self else { return }
            do {
                let existing = try await self.requestJson("/api/status", method: "GET", timeout: 3)
                // A runtime left over from an older build (for example after an update) must not be reused.
                let bundleVersion = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? ""
                let runningVersion = (existing["version"] as? String) ?? ""
                if !MacDesktopProfile.isPreview, !bundleVersion.isEmpty, !runningVersion.isEmpty,
                   bundleVersion != runningVersion, self.runtimeProcess == nil {
                    self.logEvent("RUNTIME_STALE", "running=\(runningVersion) bundle=\(bundleVersion)")
                    MacUpdater.run("/usr/bin/pkill", ["-9", "-f", "TypeBridge.app/Contents/Resources/app/runtime/node"])
                    try? await Task.sleep(nanoseconds: 600_000_000)
                    throw NSError(domain: "TypeBridgeRuntime", code: 1, userInfo: [NSLocalizedDescriptionKey: "RUNTIME_STALE"])
                }
            } catch {
                try? self.startRuntimeIfNeeded()
                for _ in 0..<25 {
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    if (try? await self.requestJson("/api/status", method: "GET", timeout: 2)) != nil {
                        break
                    }
                }
            }

            await self.refreshAllState()

            var counter = 0
            var lastStateRefresh = Date()
            let serviceStarted = Date()
            while !self.stopped && !Task.isCancelled {
                var longPollActive = false
                do {
                    let hostName = Host.current().localizedName ?? ProcessInfo.processInfo.hostName
                    // Long poll: the local service answers the moment a paste arrives instead of once a second.
                    let pollRes = try await self.requestJson(
                        "/api/desktop/poll",
                        body: ["clientId": self.clientId, "name": hostName, "paused": self.paused, "waitMs": 8000],
                        timeout: 15
                    )
                    longPollActive = (pollRes["longPoll"] as? Bool) ?? false
                    let wasConnected = self.connected
                    self.connected = true
                    self.statusText = self.paused ? "ההדבקה מושהית" : "מוכן לקבל טקסט"

                    var deliveredAny = false
                    if let jobs = pollRes["jobs"] as? [[String: Any]] {
                        for job in jobs {
                            guard let id = job["id"] as? String,
                                  let text = job["text"] as? String else { continue }
                            deliveredAny = true
                            let senderName = (job["senderName"] as? String) ?? ""
                            let senderTag = senderName.isEmpty ? "" : " (\(senderName))"
                            let ins: InsertionResult
                            if self.paused {
                                ins = InsertionResult(state: "blocked", reason: "RECEIVER_PAUSED")
                            } else {
                                ins = await Task.detached { MacTextInserter.insertAtCurrentFocus(text) }.value
                            }
                            _ = try? await self.requestJson(
                                "/api/desktop/ack",
                                body: ["clientId": self.clientId, "id": id, "state": ins.state, "reason": ins.reason],
                                timeout: 10
                            )
                            await MainActor.run {
                                if ins.state == "inserted" {
                                    self.lastActivity = "הטקסט הודבק בשדה הנבחר\(senderTag)"
                                    if !self.isDictating {
                                        self.capsulePanel?.showFeedback("הודבק מרחוק\(senderTag)")
                                    }
                                } else {
                                    self.showPasteFailure(ins, incoming: true)
                                }
                                self.onChanged?()
                            }
                        }
                    }

                    if !wasConnected || deliveredAny || Date().timeIntervalSince(lastStateRefresh) >= 18 {
                        lastStateRefresh = Date()
                        await self.refreshAllState()
                        await self.recoverPendingFailedRecordingsIfReady()
                    }
                    if !MacDesktopProfile.isPreview, Date().timeIntervalSince(self.lastUpdateCheck) >= 6 * 3600
                        && Date().timeIntervalSince(serviceStarted) >= 20 {
                        Task { await self.checkForUpdate() }
                    }
                    counter += 1
                } catch {
                    self.connected = false
                    self.statusText = "ממתין לשירות המקומי..."
                    if self.runtimeProcess?.isRunning != true {
                        if MacDesktopProfile.isPreview, self.previewListener?.isReady == false {
                            self.statusText = "שירות הבדיקה לא עלה. בדקו שאין עותק נוסף של Preview ופתחו מחדש."
                            await MainActor.run { self.onChanged?() }
                            return
                        }
                        try? self.startRuntimeIfNeeded()
                    }
                    await MainActor.run { self.onChanged?() }
                }

                try? await Task.sleep(nanoseconds: longPollActive ? 25_000_000 : 1_000_000_000)
            }
        }
    }

    public func refreshAllState() async {
        let linkRevision = await MainActor.run { self.pairingLinkRevision }
        if let st = try? await requestJson("/api/status", method: "GET", timeout: 6) {
            statusPayload = st
            if let cl = st["cloudLink"] as? [String: Any] {
                await MainActor.run {
                    // A status request already in flight cannot replace a newly claimed guest.
                    guard linkRevision == self.pairingLinkRevision else { return }
                    self.cloudLinkPayload = cl
                    if self.preferences.pasteTargetMode == "guest" {
                        let active = ((cl["guestTarget"] as? [String: Any])?["active"] as? Bool) ?? false
                        if !active && (cl["enabled"] as? Bool) == true {
                            self.preferences.pasteTargetMode = "local"
                            self.preferences.pasteTargetDeviceId = ""
                            self.preferences.pasteTargetLabel = ""
                        }
                    }
                }
            }
            if let stStats = st["stats"] as? [String: Any] {
                statsPayload = stStats
            }
        }
        if let hist = try? await requestJson("/api/history", method: "GET", timeout: 6),
           let list = hist["history"] as? [[String: Any]] {
            historyItems = list
        }
        if let d = try? await requestJson("/api/dictionary", method: "GET", timeout: 5),
           let list = d["items"] as? [[String: Any]] {
            dictionaryItems = list
        }
        if let s = try? await requestJson("/api/snippets", method: "GET", timeout: 5),
           let list = s["items"] as? [[String: Any]] {
            snippetItems = list
        }
        if let p = try? await requestJson("/api/presets", method: "GET", timeout: 5),
           let list = p["items"] as? [[String: Any]] {
            presetItems = list
            syncShortcutBindings()
        }
        if let n = try? await requestJson("/api/notes", method: "GET", timeout: 5),
           let list = n["items"] as? [[String: Any]] {
            noteItems = list
        }
        if let m = try? await requestJson("/api/meetings", method: "GET", timeout: 5),
           let list = m["items"] as? [[String: Any]] {
            meetingItems = list
        }
        await MainActor.run {
            self.syncCapsuleState()
            self.onChanged?()
        }
    }

    public func logEvent(_ tag: String, _ detail: String) {
        eventLogLock.lock()
        defer { eventLogLock.unlock() }
        let path = (dataDir as NSString).appendingPathComponent("desktop-events.log")
        let df = ISO8601DateFormatter()
        let line = "\(df.string(from: Date())) [\(tag)] \(detail)\n"
        if !FileManager.default.fileExists(atPath: path) {
            FileManager.default.createFile(atPath: path, contents: line.data(using: .utf8))
            return
        }
        if let fh = FileHandle(forWritingAtPath: path) {
            _ = try? fh.seekToEnd()
            if let d = line.data(using: .utf8) {
                try? fh.write(contentsOf: d)
            }
            try? fh.close()
        }
    }

    private func hasAnyConfiguredProvider() -> Bool {
        if let list = statusPayload["providers"] as? [[String: Any]],
           list.contains(where: { ($0["configured"] as? Bool) == true }) {
            return true
        }
        if let acct = (statusPayload["account"] as? [String: Any]),
           (acct["signedIn"] as? Bool) == true {
            return true
        }
        if let gt = (cloudLinkPayload["guestTarget"] as? [String: Any]),
           (gt["active"] as? Bool) == true {
            return true
        }
        return false
    }

    private func recoverPendingFailedRecordingsIfReady() async {
        if isAutoRecovering || isDictating || isTranscribing { return }
        guard hasAnyConfiguredProvider() else { return }

        let recoverableErrors: Set<String> = [
            "SELECTED_PROVIDER_UNAVAILABLE",
            "NO_PROVIDERS_CONFIGURED",
            "ALL_PROVIDERS_FAILED",
            "PROCESSING_FAILED",
        ]
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let isoFallback = ISO8601DateFormatter()
        let cutoff = Date().addingTimeInterval(-48 * 3600)

        let candidates = historyItems.reversed().filter { item in
            guard (item["status"] as? String) == "failed",
                  (item["hasAudio"] as? Bool) == true else { return false }
            let id = (item["id"] as? String) ?? ((item["requestId"] as? String) ?? "")
            if id.isEmpty || attemptedAutoRecoveryIds.contains(id) { return false }
            let errCode = (item["error"] as? String) ?? ""
            if !errCode.isEmpty && !recoverableErrors.contains(errCode) { return false }
            if let createdStr = item["createdAt"] as? String,
               let createdDate = iso.date(from: createdStr) ?? isoFallback.date(from: createdStr),
               createdDate < cutoff {
                return false
            }
            return true
        }.suffix(5)

        guard !candidates.isEmpty else { return }
        isAutoRecovering = true
        defer { isAutoRecovering = false }

        for item in candidates {
            if isDictating || isTranscribing { break }
            let id = (item["id"] as? String) ?? ((item["requestId"] as? String) ?? "")
            attemptedAutoRecoveryIds.insert(id)
            let previousDraft = preferences.draftText
            logEvent("AUTO_RECOVER_START", "id=\(id)")
            do {
                let res = try await requestJson(
                    "/api/history/retranscribe",
                    body: [
                        "id": id,
                        "mode": (item["mode"] as? String) ?? preferences.mode,
                        "language": (item["language"] as? String) ?? preferences.language,
                        "targetLanguage": (item["targetLanguage"] as? String) ?? preferences.targetLanguage,
                        "casualStyle": preferences.casualStyle,
                        "providers": preferences.selectedProviders,
                        "source": "desktop",
                    ],
                    timeout: 14400
                )
                let output = ((res["output"] as? String) ?? (res["transcript"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !output.isEmpty {
                    logEvent("AUTO_RECOVER_OK", "id=\(id) chars=\(output.count)")
                    await MainActor.run {
                        guard !self.isDictating, !self.isTranscribing, self.preferences.draftText == previousDraft else { return }
                        self.preferences.rawDraftText = (res["transcript"] as? String) ?? output
                        self.preferences.draftText = output
                        self.savePreferences()
                        self.lastActivity = "ההקלטה שוחזרה לטיוטה. להעתקה בחרו ״העתק״."
                        self.capsulePanel?.showFeedback(self.lastActivity)
                    }
                    await refreshAllState()
                }
            } catch {
                logEvent("AUTO_RECOVER_ERR", "id=\(id) err=\(error.localizedDescription)")
            }
        }
    }

    private func recordingInserter() -> (String) -> InsertionResult {
        guard MacDesktopProfile.isPreview else { return WindowsAppPaste.recordingInserter() }
        // Preview permits local opt-in only. A user can still turn paste off while
        // this background operation checks focus or stages the temporary text.
        return { [weak self] text in
            MacTextInserter.insertAtCurrentFocus(text, allowViewer: false) {
                let allowed = { self?.preferences.instantPaste == true }
                return Thread.isMainThread ? allowed() : DispatchQueue.main.sync(execute: allowed)
            }
        }
    }

    public func startRecording(toolKind: String = "dictate", presetId: String = "", handsFree: Bool = true, meetingMode: Bool = false) {
        if isDictating { return }
        if MacDesktopProfile.isPreview && !handsFree && !shortcutMonitor.hasActiveHold { return }
        let micAuth = AVCaptureDevice.authorizationStatus(for: .audio)
        if micAuth == .notDetermined {
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    if granted {
                        self.startRecording(toolKind: toolKind, presetId: presetId, handsFree: handsFree, meetingMode: meetingMode)
                    } else {
                        let msg = Self.explain("MIC_PERMISSION_DENIED")
                        self.lastActivity = msg
                        self.capsulePanel?.showFeedback(msg, isError: true)
                        if let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                            NSWorkspace.shared.open(u)
                        }
                        self.onChanged?()
                    }
                }
            }
            return
        } else if micAuth == .denied || micAuth == .restricted {
            let msg = Self.explain("MIC_PERMISSION_DENIED")
            lastActivity = msg
            capsulePanel?.showFeedback(msg, isError: true)
            if let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                NSWorkspace.shared.open(u)
            }
            onChanged?()
            return
        }

        let effectiveTool = meetingMode ? "meeting" : toolKind
        let prefix = effectiveTool == "meeting" ? "meet-" : (effectiveTool == "lens" ? "lens-" : "desk-")
        let recId = prefix + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16).lowercased()
        let wavDir = (dataDir as NSString).appendingPathComponent("recordings")
        try? FileManager.default.createDirectory(atPath: wavDir, withIntermediateDirectories: true)
        let wavPath = (wavDir as NSString).appendingPathComponent("\(recId).wav")

        let settings = preferences
        let useLive = ["dictate", "translate", "polish", "preset"].contains(effectiveTool)
            && (effectiveTool != "dictate" || ["dictation", "translate", "polish"].contains(settings.mode))
            && settings.selectedProviders == ["elevenlabs"]
            && shouldUseLiveForLanguage(settings.language)
        let buffer = useLive ? MacLiveBuffer() : nil
        recorder.onRecordingPcmChunk = { chunk in buffer?.append(chunk) }
        recorder.onAudioLevel = { [weak self] rms, bars, elapsed in
            DispatchQueue.main.async {
                guard let self, self.isDictating, self.activeRecordingId == recId else { return }
                self.capsulePanel?.updateWaveform(rms: rms, bars: bars, elapsed: elapsed)
                self.onWaveform?(rms, bars, elapsed)
            }
        }

        do {
            let insert = recordingInserter()
            try recorder.startRecording(wavPath: wavPath, recordingId: recId)
            activeRecordingInserter = insert
            activeRecordingId = recId
            activeWavPath = wavPath
            activeToolKind = effectiveTool
            activePresetId = presetId
            activeHandsFree = handsFree
            recordingPreferences = settings
            activeDraftRevision = draftRevision
            activeTarget = recordingTarget()
            activeLive = buffer
            liveState = useLive ? "connecting" : "full"
            isDictating = true
            isMeetingRecording = effectiveTool == "meeting"
            shortcutMonitor.isRecordingActive = true
            shortcutMonitor.isHandsFreeActive = handsFree

            let remote = activeRemotePasteTarget()
            var tag = useLive ? "Scribe v3 Live" : "Scribe v3"
            if remote.isRemote && effectiveTool != "note" && effectiveTool != "meeting" {
                tag += " -> \(remote.label)"
            }
            let prompt = handsFree ? "לחצו שוב לסיום והדבקה" : "שחררו מקשים להדבקה"
            capsulePanel?.showRecording(engineSummary: tag, prompt: prompt)
            onLivePreview?("")
            onChanged?()

            livePump = buffer.map { buffer in
                Task { @MainActor in try await self.startAndPumpLiveStream(buffer, settings: settings) }
            }
        } catch {
            let reason = error.localizedDescription
            lastActivity = Self.explain(reason)
            capsulePanel?.showFeedback(lastActivity, isError: true)
            onChanged?()
        }
    }

    private static func liveScopeChanged(_ error: Error) -> Bool {
        let status = (error as NSError).code
        return status == 401 || status == 403 ||
            ["PROVIDER_SELECTION_CHANGED", "HOSTED_PROCESSING_SCOPE_CHANGED",
             "HOSTED_PROCESSING_CONSENT_REQUIRED"].contains(error.localizedDescription)
    }

    @MainActor private func liveRequest(_ buffer: MacLiveBuffer, _ route: String, body: [String: Any],
                                        timeout: TimeInterval, sessionId: String? = nil) async throws -> [String: Any]? {
        do {
            return try await requestJson(route, body: body, timeout: timeout)
        } catch {
            if Self.liveScopeChanged(error) {
                markFullFallback(buffer, sessionId: sessionId)
                throw error
            }
            return nil
        }
    }

    @MainActor private func startAndPumpLiveStream(_ buffer: MacLiveBuffer, settings: MacPreferences) async throws -> String? {
        guard let res = try await liveRequest(buffer,
            "/api/live/start",
            body: ["language": settings.language, "casualStyle": settings.casualStyle],
            timeout: 4
        ), let sid = res["sessionId"] as? String, !sid.isEmpty else {
            markFullFallback(buffer)
            return nil
        }
        // A short recording may have stopped during /start. Its caller still owns
        // this task and can finish with the sealed tail or cancel the late session.
        while activeLive === buffer {
            guard let chunk = buffer.drain() else {
                markFullFallback(buffer, sessionId: sid)
                return nil
            }
            if !chunk.isEmpty {
                guard let response = try await liveRequest(buffer,
                    "/api/live/chunk",
                    body: ["sessionId": sid, "pcmBase64": chunk.base64EncodedString()],
                    timeout: 3, sessionId: sid
                ), response["ok"] as? Bool == true else {
                    markFullFallback(buffer, sessionId: sid)
                    return nil
                }
                if activeLive === buffer, liveState != "live", response["connected"] as? Bool == true {
                    liveState = "live"
                    onChanged?()
                }
                if activeLive === buffer, let preview = response["previewText"] as? String {
                    capsulePanel?.updateLivePreview(preview)
                    onLivePreview?(preview)
                }
            }
            if activeLive === buffer { try? await Task.sleep(nanoseconds: 140_000_000) }
        }
        return sid
    }

    @MainActor private func markFullFallback(_ buffer: MacLiveBuffer, sessionId: String? = nil) {
        if let sid = sessionId { cancelLiveSession(sid) }
        guard activeLive === buffer else { return }
        _ = buffer.seal(expectedBytes: -1)
        activeLive = nil
        liveState = "fallback"
        capsulePanel?.showFullRecordingFallback()
        onLivePreview?("")
        onChanged?()
    }

    private func cancelLiveSession(_ sid: String) {
        Task { _ = try? await self.requestJson("/api/live/cancel", body: ["sessionId": sid], timeout: 3) }
    }

    private func discardLive(_ pump: Task<String?, Error>?) {
        guard let pump else { return }
        Task {
            if let sid = try? await pump.value { self.cancelLiveSession(sid) }
        }
    }

    private func showRecordingFeedback(_ message: String, isError: Bool = false) {
        guard !isDictating, pendingRecordings <= 1 else { return }
        capsulePanel?.showFeedback(message, isError: isError)
    }

    private func showPending(_ message: String = "מתמלל הקלטה...") {
        guard !isDictating else { return }
        capsulePanel?.showProcessing(pendingRecordings > 1 ? "בעיבוד · \(pendingRecordings) הקלטות" : message)
    }

    @MainActor private func reserveRecording(_ message: String) -> MacDictationQueue.Job {
        let job = queue.reserve()
        pendingRecordings = queue.count
        showPending(message)
        onChanged?()
        return job
    }

    @MainActor private func finishRecording(_ job: MacDictationQueue.Job) {
        queue.complete(job)
        pendingRecordings = queue.count
        if isTranscribing { showPending() }
        else { refreshAfterDelivery() }
        syncCapsuleState()
        onChanged?()
    }

    // Refreshing notes, presets and history never holds a paste turn.
    @MainActor private func refreshAfterDelivery() {
        if refreshingRecordings {
            refreshAgain = true
            return
        }
        refreshingRecordings = true
        Task { @MainActor in
            repeat {
                refreshAgain = false
                await refreshAllState()
            } while refreshAgain
            refreshingRecordings = false
        }
    }

    private func recordingTarget() -> (mode: String, id: String) {
        let remote = activeRemotePasteTarget()
        return (MacPreferences.normalizePasteTargetMode(preferences.pasteTargetMode), remote.deviceId)
    }

    private func canDeliver(_ target: (mode: String, id: String)) -> Bool {
        target == recordingTarget() && (target.mode == "local" || !target.id.isEmpty)
    }

    public func cancelRecording() {
        guard isDictating else { return }
        activeRecordingInserter = MacTextInserter.insertAtCurrentFocus
        let pump = livePump
        livePump = nil
        activeLive = nil
        liveState = "idle"
        recordingPreferences = nil
        isDictating = false
        isMeetingRecording = false
        shortcutMonitor.isRecordingActive = false
        shortcutMonitor.isHandsFreeActive = false
        let clip = recorder.stopRecording()
        discardLive(pump)
        if clip.durationSec < 2.5 {
            try? FileManager.default.removeItem(atPath: clip.wavFilePath)
        }
        onLivePreview?("")
        lastActivity = "ההקלטה בוטלה"
        if isTranscribing { showPending() } else { capsulePanel?.showFeedback(lastActivity) }
        onChanged?()
    }

    @MainActor public func stopAndTranscribe(meetingTitle: String = "") async {
        guard isDictating else { return }
        let recId = activeRecordingId
        let insert = activeRecordingInserter
        activeRecordingInserter = MacTextInserter.insertAtCurrentFocus
        let toolKind = activeToolKind
        let settings = recordingPreferences ?? preferences
        let target = activeTarget
        let initialRevision = activeDraftRevision
        let presetId = activePresetId.isEmpty ? settings.selectedPresetId : activePresetId
        let buffer = activeLive
        let pump = livePump
        let wasMeeting = isMeetingRecording
        recordingPreferences = nil
        activeLive = nil
        livePump = nil
        liveState = "idle"
        isDictating = false
        isMeetingRecording = false
        shortcutMonitor.isRecordingActive = false
        shortcutMonitor.isHandsFreeActive = false

        let clip = recorder.stopRecording()
        logEvent("RECORD_STOP", "id=\(recId) dur=\(String(format: "%.2f", clip.durationSec))s bytes=\(clip.totalWavBytes) peakRms=\(String(format: "%.4f", clip.peakRms)) hasVoice=\(clip.hasVoice) input=\(clip.inputFormat) rawPeak=\(String(format: "%.5f", clip.rawPeak)) voiceProcessing=\(clip.usedVoiceProcessing)")
        let liveTail = buffer?.seal(expectedBytes: clip.totalWavBytes - 44)
        onLivePreview?("")

        if clip.totalWavBytes <= 44 || clip.durationSec < 0.18 {
            try? FileManager.default.removeItem(atPath: clip.wavFilePath)
            discardLive(pump)
            lastActivity = "לא נקלט דיבור"
            if isTranscribing { showPending() } else { showRecordingFeedback(lastActivity) }
            onChanged?()
            return
        }

        if clip.peakRms < 0.0004 {
            discardLive(pump)
            lastActivity = "לא נקלט שמע מהמיקרופון · בדקו שהמיקרופון פעיל ואינו מושתק"
            if isTranscribing { showPending() }
            else { showRecordingFeedback("המיקרופון מושתק · בדקו הגדרות שמע", isError: true) }
            onChanged?()
            return
        }

        lastRecordingId = recId
        let job = reserveRecording(wasMeeting ? "מתמלל ומסכם פגישה..." : "מתמלל הקלטה...")
        defer { finishRecording(job) }

        let fileName = (clip.wavFilePath as NSString).lastPathComponent

        if wasMeeting {
            do {
                _ = try await queue.recognize(job) {
                    try await requestJson(
                        "/api/meetings/summarize",
                        body: [
                            "requestId": recId,
                            "title": meetingTitle.isEmpty ? "פגישה מוקלטת" : meetingTitle,
                            "syncToCloud": settings.cloudSyncEnabled,
                            "audioFile": fileName,
                            "mimeType": "audio/wav",
                            "durationSec": clip.durationSec,
                            "language": settings.language == "auto" ? "he" : settings.language,
                            "providers": settings.selectedProviders,
                        ],
                        timeout: 14400
                    )
                }
                lastActivity = "סיכום הפגישה נשמר"
                showRecordingFeedback("סיכום הפגישה נשמר")
            } catch {
                lastActivity = Self.explain(error.localizedDescription)
                showRecordingFeedback("סיכום הפגישה נכשל", isError: true)
            }
            return
        }

        var effectiveMode = settings.mode
        if toolKind == "polish" || toolKind == "preset" { effectiveMode = "polish" }
        else if toolKind == "translate" { effectiveMode = "translate" }

        let appCtx = MacTextInserter.activeAppContext()

        do {
            let res = try await queue.recognize(job) { [self] in
                if let liveSid = try await pump?.value, let tail = liveTail {
                    do {
                        let result = try await requestJson(
                            "/api/live/finish",
                            body: [
                                "sessionId": liveSid,
                                "requestId": recId,
                                "mode": effectiveMode,
                                "presetId": presetId,
                                "tailPcmBase64": tail.isEmpty ? "" : tail.base64EncodedString(),
                                "audioFile": fileName,
                                "durationSec": clip.durationSec,
                                "language": settings.language,
                                "targetLanguage": settings.targetLanguage,
                                "translationEngine": settings.translationEngine(for: effectiveMode),
                                "casualStyle": settings.casualStyle,
                                "appContext": appCtx,
                                "waitMs": 1500,
                            ],
                            timeout: effectiveMode == "dictation" ? 8 : 55
                        )
                        if let output = result["output"] as? String, !output.isEmpty,
                           result["mode"] as? String == effectiveMode {
                            logEvent("LIVE_FINISH_OK", "chars=\(output.count)")
                            return result
                        }
                    } catch {
                        if Self.liveScopeChanged(error) { throw error }
                    }
                    cancelLiveSession(liveSid)
                } else {
                    discardLive(pump)
                }
                if pump != nil { logEvent("LIVE_FULL_FALLBACK", "mode=\(effectiveMode)") }
                return try await requestJson(
                    "/api/transcribe",
                    body: [
                        "requestId": recId,
                        "audioFile": fileName,
                        "mimeType": "audio/wav",
                        "mode": effectiveMode,
                        "language": settings.language,
                        "targetLanguage": settings.targetLanguage,
                        "translationEngine": settings.translationEngine(for: effectiveMode),
                        "providers": settings.selectedProviders,
                        "deliverToDesktop": false,
                        "source": "desktop",
                        "durationSec": clip.durationSec,
                        "presetId": presetId,
                        "casualStyle": settings.casualStyle,
                        "appContext": appCtx,
                    ],
                    timeout: 14400
                )
            }

            let rendered = ((res["output"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let rawTranscript = (res["transcript"] as? String) ?? rendered
            let canPaste = effectiveMode == "dictation" || (!rendered.isEmpty && res["transformed"] as? Bool == true
                && settings.matchesTranslation(res, for: effectiveMode))
            let output = canPaste && !rendered.isEmpty ? rendered : rawTranscript
            logEvent("TRANSCRIBE_OK", "id=\(recId) chars=\(output.count) mode=\(effectiveMode)")

            let keepEditedDraft = initialRevision != draftRevision
            if !keepEditedDraft && preferences.retainTranscription(output: output, transcript: rawTranscript) {
                savePreferences()
            }

            if toolKind == "note", !output.isEmpty {
                let firstLine = String(output.split(whereSeparator: \.isNewline).first ?? Substring("פתק קולי")).prefix(42)
                _ = try? await requestJson(
                    "/api/notes",
                    body: ["title": String(firstLine), "content": output, "pinned": false, "syncToCloud": settings.cloudSyncEnabled],
                    timeout: 15
                )
                lastActivity = "פתק קולי נשמר במרכז הפתקים"
                showRecordingFeedback("פתק קולי נשמר")
                return
            }

            if keepEditedDraft {
                lastActivity = "הטיוטה נערכה · התמלול נשמר בהיסטוריה"
                showRecordingFeedback(lastActivity)
            } else if canPaste && settings.instantPaste && preferences.instantPaste && canDeliver(target) && !output.isEmpty {
                await deliverOrPasteOutput(output, insert: insert)
            } else {
                lastActivity = canPaste ? "התמלול מוכן בטיוטה" : "העיבוד נכשל · המקור נשמר בטיוטה"
                showRecordingFeedback(lastActivity, isError: !canPaste)
            }
        } catch {
            logEvent("TRANSCRIBE_ERR", "code=\((error as NSError).code)")
            let friendly = Self.explain(error.localizedDescription)
            lastActivity = friendly
            let pillMsg = friendly.count <= 40 ? "\(friendly) · נשמר" : "שגיאה בתמלול · ההקלטה נשמרה"
            showRecordingFeedback(pillMsg, isError: true)
        }
    }

    public private(set) var retryingHistoryId = ""

    @discardableResult @MainActor public func retranscribeHistoryItem(id: String, pasteToTarget: Bool = false) async -> String? {
        guard !id.isEmpty else { return "אין הקלטה לתמלול מחדש" }
        guard retryingHistoryId.isEmpty else { return "תמלול מחדש כבר מתבצע" }
        retryingHistoryId = id
        let insert = recordingInserter()
        let settings = preferences
        let target = recordingTarget()
        let initialRevision = draftRevision
        let job = reserveRecording("מתמלל מחדש...")
        defer {
            retryingHistoryId = ""
            finishRecording(job)
        }
        do {
            let res = try await queue.recognize(job) {
                try await requestJson(
                    "/api/history/retranscribe",
                    body: [
                        "id": id,
                        "mode": settings.mode,
                        "language": settings.language,
                        "targetLanguage": settings.targetLanguage,
                        "translationEngine": settings.translationEngine(for: settings.mode),
                        "casualStyle": settings.casualStyle,
                        "providers": settings.selectedProviders,
                        "source": "desktop",
                    ],
                    timeout: 14400
                )
            }
            let rendered = ((res["output"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let canPaste = settings.mode == "dictation" || (!rendered.isEmpty && res["transformed"] as? Bool == true
                && settings.matchesTranslation(res, for: settings.mode))
            let output = canPaste ? rendered : (res["transcript"] as? String ?? rendered)
            guard !output.isEmpty else {
                throw NSError(domain: "TypeBridge", code: 422, userInfo: [NSLocalizedDescriptionKey: "EMPTY_TRANSCRIPT"])
            }
            let processingError = canPaste ? nil : "העיבוד נכשל · המקור נשמר בהיסטוריה"
            guard initialRevision == draftRevision else {
                lastActivity = "הטיוטה נערכה · התמלול נשמר בהיסטוריה"
                showRecordingFeedback(lastActivity)
                return processingError
            }
            if preferences.retainTranscription(output: output, transcript: (res["transcript"] as? String) ?? output) {
                savePreferences()
            }
            let retryEnabled = !MacDesktopProfile.isPreview || (settings.instantPaste && preferences.instantPaste)
            if canPaste && pasteToTarget && retryEnabled && canDeliver(target) {
                await deliverOrPasteOutput(output, insert: insert)
            } else {
                lastActivity = canPaste ? "תומלל מחדש בהצלחה" : "העיבוד נכשל · המקור נשמר בטיוטה"
                showRecordingFeedback(lastActivity, isError: !canPaste)
            }
            return processingError
        } catch {
            lastActivity = Self.explain(error.localizedDescription)
            showRecordingFeedback("תמלול מחדש נכשל", isError: true)
            return lastActivity
        }
    }

    static func pairedSendFailureMessage(_ error: Error) -> String {
        let http = error as NSError
        if http.domain == "TypeBridgeHTTP" {
            switch (http.code, http.localizedDescription) {
            case (400, "INVALID_TEXT"), (413, "REQUEST_TOO_LARGE"):
                return "הטקסט לא נשלח. ודאו שהטיוטה אינה ריקה וקצרו אותה אם היא ארוכה מדי."
            case (413, "PAYLOAD_TOO_LARGE"): return "בקשת השליחה גדולה מדי. קצרו את הטיוטה."
            case (400, "INVALID_URL"), (400, "INVALID_JSON"), (415, "JSON_REQUIRED"):
                return "בקשת השליחה אינה תקינה."
            case (400, "CLOUD_LINK_DISABLED"): return "החיבור לענן כבוי."
            case (401, "UNAUTHORIZED"), (403, "FORBIDDEN"), (404, "TARGET_DEVICE_NOT_FOUND"),
                 (404, "GUEST_SESSION_NOT_FOUND"), (403, "GUEST_SESSION_EXPIRED"),
                 (403, "GUEST_SESSION_REVOKED"), (503, "DESKTOP_NOT_CONNECTED"):
                // The queue can reject a fallback after an earlier fast send lost its reply.
                return explain(http.localizedDescription) + " " + InsertionResult(state: "uncertain").failureMessage()
            case (409, "DELIVERY_TARGET_CHANGED"): return "מחשב היעד השתנה. הטקסט לא נשלח."
            case (409, "RECIPIENT_UPDATE_REQUIRED"): return "נדרש עדכון של TypeBridge במכשיר היעד."
            default: break
            }
        }
        return InsertionResult(state: "uncertain").failureMessage()
    }

    func sendPairedText(_ text: String, to deviceId: String, useGuest: Bool,
                        requestId: String) async throws -> (state: String, targetName: String?) {
        let response: [String: Any]
        do {
            response = try await requestJson("/api/cloud-link/send", body: [
                "requestId": requestId, "text": text, "desktopTargetId": deviceId, "useGuest": useGuest, "waitMs": 5000,
            ], timeout: 18)
        } catch {
            throw NSError(domain: "TypeBridgeDelivery", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: Self.pairedSendFailureMessage(error)])
        }
        let receipt = InsertionResult(delivery: response)
        try receipt.requireAcceptedSend()
        return (receipt.state, response["targetName"] as? String)
    }

    @MainActor public func deliverOrPasteOutput(_ output: String, insert: @escaping (String) -> InsertionResult = MacTextInserter.insertAtCurrentFocus) async {
        let remote = activeRemotePasteTarget()
        if remote.isRemote {
            let reqId = "mac-send-" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16).lowercased()
            do {
                let receipt = try await sendPairedText(output, to: remote.deviceId, useGuest: remote.useGuest, requestId: reqId)
                let targetName = receipt.targetName ?? remote.label
                await MainActor.run {
                    if receipt.state == "inserted" {
                        self.lastActivity = "הודבק במחשב היעד (\(targetName))"
                    } else {
                        self.lastActivity = "נשלח להדבקה במחשב היעד (\(targetName))"
                    }
                    self.showRecordingFeedback(self.lastActivity)
                    self.onChanged?()
                }
            } catch {
                await MainActor.run {
                    self.showPasteFailure(error.localizedDescription)
                    self.onChanged?()
                }
            }
            return
        }

        let ins = await Task.detached { insert(output) }.value
        await MainActor.run {
            if ins.state == "inserted" {
                self.lastActivity = "הודבק בחלון הפעיל"
                self.showRecordingFeedback("הודבק בחלון הפעיל")
            } else {
                self.showPasteFailure(ins)
            }
            self.onChanged?()
        }
    }

    @MainActor private func showPasteFailure(_ result: InsertionResult, incoming: Bool = false) {
        if result == WindowsAppPaste.dispatched {
            lastActivity = result.failureMessage()
            if !incoming || (!isDictating && !isTranscribing) { showRecordingFeedback(lastActivity) }
            return
        }
        showPasteFailure(result.failureMessage(incoming: incoming), incoming: incoming)
    }

    @MainActor private func showPasteFailure(_ message: String, incoming: Bool = false) {
        lastActivity = message
        if !incoming || (!isDictating && !isTranscribing) {
            showRecordingFeedback(lastActivity, isError: true)
        }
        NSAccessibility.post(element: NSApplication.shared, notification: .announcementRequested,
                             userInfo: [.announcement: lastActivity, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
    }

    public func playHistoryAudio(id: String) {
        if playingHistoryId == id {
            audioPlayer?.stop()
            audioPlayer = nil
            playingHistoryId = ""
            onChanged?()
            return
        }
        audioPlayer?.stop()
        let wavPath = (dataDir as NSString).appendingPathComponent("recordings/\(id).wav")
        guard FileManager.default.fileExists(atPath: wavPath),
              let player = try? AVAudioPlayer(contentsOf: URL(fileURLWithPath: wavPath)) else {
            return
        }
        audioPlayer = player
        playingHistoryId = id
        player.play()
        onChanged?()
        let dur = max(0.3, player.duration)
        DispatchQueue.main.asyncAfter(deadline: .now() + dur + 0.1) { [weak self] in
            if self?.playingHistoryId == id {
                self?.playingHistoryId = ""
                self?.onChanged?()
            }
        }
    }

    public func saveProviders(
        openai: String?,
        vercelGateway: String? = nil,
        elevenlabs: String?,
        qwen: String?,
        gemini: String?,
        modelSettings: [String: String]? = nil,
        clearAll: Bool
    ) async throws {
        var body: [String: Any] = [:]
        if clearAll {
            body["clear"] = ["openai", "vercelGateway", "elevenlabs", "gemini", "qwen"]
        } else {
            if let v = openai, !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["openai"] = v.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let v = vercelGateway, !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["vercelGateway"] = v.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let v = elevenlabs, !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["elevenlabs"] = v.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let v = qwen, !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["qwen"] = v.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let v = gemini, !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["gemini"] = v.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let settings = modelSettings {
                for (k, val) in settings where !val.isEmpty {
                    body[k] = val
                }
            }
        }
        let result = try await requestJson("/api/providers/keys", body: body, timeout: 10)
        // Only the receiver's confirmed host profile may change machine-wide defaults.
        guard let profile = result["providerKeys"] as? [String: Any], (profile["isolated"] as? Bool) == false else {
            await refreshAllState()
            return
        }
        var secrets = MacKeychainStore.readSecrets()
        if clearAll {
            for k in ["OPENAI_API_KEY", "VERCEL_AI_GATEWAY_API_KEY", "AI_GATEWAY_API_KEY", "ELEVENLABS_API_KEY", "QWEN_API_KEY", "DASHSCOPE_API_KEY", "GEMINI_API_KEY", "GEMINI_CREDENTIAL_SCOPE"] {
                secrets.removeValue(forKey: k)
            }
        } else {
            if let v = body["openai"] as? String { secrets["OPENAI_API_KEY"] = v }
            if let v = body["vercelGateway"] as? String { secrets["VERCEL_AI_GATEWAY_API_KEY"] = v }
            if let v = body["elevenlabs"] as? String { secrets["ELEVENLABS_API_KEY"] = v }
            if let v = body["qwen"] as? String { secrets["QWEN_API_KEY"] = v; secrets["DASHSCOPE_API_KEY"] = v }
            if let v = body["gemini"] as? String { secrets["GEMINI_API_KEY"] = v; secrets["GEMINI_CREDENTIAL_SCOPE"] = "user_supplied" }
        }
        MacKeychainStore.saveSecrets(secrets)
        await refreshAllState()
    }

    public func requestJson(_ route: String, method: String = "POST", body: [String: Any]? = nil, timeout: TimeInterval = 20) async throws -> [String: Any] {
        if MacDesktopProfile.isPreview && (runtimeProcess?.isRunning != true || previewListener?.isReady != true) {
            throw NSError(domain: "TypeBridgeRuntime", code: 503, userInfo: [NSLocalizedDescriptionKey: "PREVIEW_NOT_READY"])
        }
        guard let url = URL(string: "http://127.0.0.1:\(port)\(route)") else {
            throw NSError(domain: "TypeBridgeHTTP", code: 400, userInfo: [NSLocalizedDescriptionKey: "INVALID_URL"])
        }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = body == nil && method == "POST" ? "GET" : method
        req.setValue("Bearer \(pairingToken)", forHTTPHeaderField: "Authorization")
        if let payload = body {
            req.httpMethod = method
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: payload)
        }
        let (data, resp) = try await urlSession.data(for: req)
        let httpResp = resp as? HTTPURLResponse
        let parsed = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if let status = httpResp?.statusCode, !(200..<300).contains(status) {
            let code = (parsed["error"] as? String) ?? "HTTP_\(status)"
            throw NSError(domain: "TypeBridgeHTTP", code: status, userInfo: [NSLocalizedDescriptionKey: code])
        }
        return parsed
    }

    public func shutdown() {
        stopped = true
        pollTask?.cancel()
        shortcutMonitor.stop()
        if let proc = runtimeProcess, proc.isRunning {
            proc.terminate()
        }
        runtimeProcess = nil
    }

    public static func explain(_ code: String) -> String {
        switch code {
        case "PROVIDER_SELECTION_CHANGED", "HOSTED_PROCESSING_SCOPE_CHANGED", "HOSTED_PROCESSING_CONSENT_REQUIRED":
            return "החשבון או הגדרות העיבוד השתנו. בדקו את ההגדרות ונסו שוב."
        case "DRAFT_CHANGED":
            return "הטיוטה השתנתה בזמן העיבוד. העריכה החדשה נשמרה."
        case "REWRITE_FAILED":
            return "העיבוד נכשל. הטיוטה המקורית נשמרה."
        case "UPDATE_REQUIRES_ADMIN":
            return "אין הרשאת כתיבה לתיקיית היישומים. גררו את TypeBridge לתיקיית Applications ונסו שוב."
        case "UPDATE_CHECKSUM_MISMATCH", "UPDATE_SIGNATURE_INVALID":
            return "קובץ העדכון לא עבר אימות ולכן לא הותקן."
        case "UPDATE_CHECKSUM_MISSING", "UPDATE_PACKAGE_INVALID", "UPDATE_URL_UNTRUSTED":
            return "חבילת העדכון אינה תקינה."
        case "NO_UPDATE_AVAILABLE":
            return "הגרסה המותקנת היא העדכנית ביותר."
        case "ACCESSIBILITY_PERMISSION_REQUIRED":
            return "אשרו הרשאת נגישות (Accessibility) ל-TypeBridge בהגדרות ה-Mac להדבקה אוטומטית"
        case "MIC_PERMISSION_DENIED":
            return "אשרו הרשאת מיקרופון ל-TypeBridge בהגדרות ה-Mac"
        case "NO_PROVIDERS_CONFIGURED", "SELECTED_PROVIDER_UNAVAILABLE":
            return "התחברו עם Google או הזינו מפתח API בהגדרות"
        case "ALL_PROVIDERS_FAILED":
            return "שירות התמלול לא זיהה דיבור או נכשל זמנית"
        case "PROVIDER_TIMEOUT":
            return "תם הזמן הקצוב לתמלול מול הספק"
        case "PASSWORD_FIELD":
            return "לא ניתן להדביק בשדה סיסמה מוגן."
        case "NO_MICROPHONE_FOUND":
            return "לא זוהה מיקרופון זמין ב-Mac."
        case "EMPTY_TRANSCRIPT":
            return "לא זוהה דיבור בהקלטה."
        case "INVALID_PAIR_CODE":
            return "קוד החיבור אינו תקין. העתיקו קוד חיבור עדכני ממחשב היעד."
        case "CLOUD_INVITE_REQUIRED":
            return "יש ליצור קוד חיבור ענן במחשב היעד כדי לחבר בין מחשבים."
        case "INVITE_EXPIRED":
            return "פג תוקף קוד החיבור (10 דקות). צרו קוד חדש במחשב היעד."
        case "INVITE_ALREADY_USED":
            return "קוד החיבור כבר נוצל. צרו קוד חדש במחשב היעד."
        case "DESKTOP_NOT_CONNECTED":
            return "מחשב היעד אינו מחובר כרגע או שההדבקה בו מושהית."
        case "GUEST_SESSION_EXPIRED":
            return "חיבור האורח למחשב היעד הסתיים."
        case "GUEST_SESSION_REVOKED":
            return "מחשב היעד ניתק את החיבור המרוחק."
        default:
            return code.isEmpty ? "הפעולה לא הושלמה." : code
        }
    }
}
