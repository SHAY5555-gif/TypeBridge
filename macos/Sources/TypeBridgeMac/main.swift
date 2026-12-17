import Foundation
import AppKit
import Darwin
import AVFoundation
import os

final class MacAppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let service: MacBridgeService
    private let showWindowOnLaunch: Bool
    private var statusItem: NSStatusItem!
    private var capsulePanel: FloatingCapsulePanel!
    private var mainWindow: StudioMainWindow!
    private var updateMenuItem: NSMenuItem!
    private var updateSeparatorItem: NSMenuItem!
    private var pairingLinkTask: Task<Void, Never>?

    init(service: MacBridgeService, showWindowOnLaunch: Bool) {
        self.service = service
        self.showWindowOnLaunch = showWindowOnLaunch
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        capsulePanel = FloatingCapsulePanel()
        service.capsulePanel = capsulePanel

        mainWindow = StudioMainWindow(service: service)

        capsulePanel.onStartRequested = { [weak self] in
            self?.service.startRecording(handsFree: true)
        }
        capsulePanel.onStopRequested = { [weak self] in
            Task { await self?.service.stopAndTranscribe() }
        }
        capsulePanel.onCancelRequested = { [weak self] in
            self?.service.cancelRecording()
        }
        capsulePanel.onOpenStudioRequested = { [weak self] in
            self?.mainWindow.showAndActivate()
        }
        capsulePanel.onDisplayModeChangeRequested = { [weak self] mode in
            guard let self = self else { return }
            self.service.preferences.floatingBarMode = mode
            self.service.preferences.floatingBarVisible = mode != "hidden"
            self.service.savePreferences()
        }
        capsulePanel.onSwitchToLocalPasteRequested = { [weak self] in
            self?.service.setPasteTargetToLocal()
        }

        setupMenuBarStatusItem()
        service.shortcutMonitor.start()
        service.syncCapsuleState()
        service.startBackgroundLoop()

        if showWindowOnLaunch {
            mainWindow.showAndActivate()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        mainWindow.showAndActivate()
        return true
    }

    func applicationDidResignActive(_ notification: Notification) {
        if MacDesktopProfile.isPreview { service.shortcutMonitor.resetLocalInput() }
    }

    func applicationWillTerminate(_ notification: Notification) {
        service.shutdown()
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard !MacDesktopProfile.isPreview else { return }
        for url in urls where url.scheme == "typebridge" {
            if url.host == "pair" {
                // The runtime stores one guest session. Finish each claim and selection before starting the next.
                let previous = pairingLinkTask
                pairingLinkTask = Task { @MainActor in
                    await previous?.value
                    await self.claimPairingLink(url)
                }
            } else {
                mainWindow.showAndActivate()
            }
        }
    }

    @MainActor private func claimPairingLink(_ url: URL) async {
        do {
            let response = try await service.requestJson(
                "/api/cloud-link/pair/claim", body: ["code": url.absoluteString, "ttl": "3h"], timeout: 18
            )
            guard let claim = MacPairingLinkClaim(response) else {
                showPairingLinkFailure("לא התקבל מחשב יעד תקין. בקשו קוד חיבור חדש ממחשב היעד.")
                return
            }
            service.selectPairingLinkGuest(claim)
            mainWindow.showAndActivate()
            Task { await service.refreshAllState() }
        } catch {
            let httpError = error as NSError
            let code = httpError.domain == "TypeBridgeHTTP" ? httpError.localizedDescription : ""
            switch code {
            case "INVALID_PAIR_CODE", "CLOUD_INVITE_REQUIRED", "INVITE_EXPIRED", "INVITE_ALREADY_USED":
                showPairingLinkFailure(MacBridgeService.explain(code))
            case "CLOUD_LINK_DISABLED":
                showPairingLinkFailure("חיבור הענן אינו זמין במחשב הזה.")
            default:
                showPairingLinkFailure("נסו לפתוח את הקישור שוב או בקשו קוד חיבור חדש ממחשב היעד.")
            }
        }
    }

    @MainActor private func showPairingLinkFailure(_ message: String) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "החיבור למחשב היעד לא הושלם"
        alert.informativeText = message
        alert.addButton(withTitle: "אישור")
        NSApp.activate(ignoringOtherApps: true)
        _ = alert.runModal()
    }

    private func setupMenuBarStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let btn = statusItem.button {
            let symbol = MacDesktopProfile.isPreview ? "waveform.circle" : "waveform.circle.fill"
            if let sym = NSImage(systemSymbolName: symbol, accessibilityDescription: MacDesktopProfile.displayName) {
                sym.isTemplate = true
                btn.image = sym
            } else {
                btn.title = MacDesktopProfile.isPreview ? "TB P" : "TB"
            }
            btn.toolTip = MacDesktopProfile.windowTitle
        }

        let menu = NSMenu(title: MacDesktopProfile.displayName)
        menu.delegate = self

        updateMenuItem = NSMenuItem(title: "עדכון זמין", action: #selector(menuInstallUpdate), keyEquivalent: "")
        updateMenuItem.target = self
        if let arrow = NSImage(systemSymbolName: "arrow.down.circle.fill", accessibilityDescription: "Update") {
            updateMenuItem.image = arrow
        }
        updateMenuItem.isHidden = true
        menu.addItem(updateMenuItem)
        updateSeparatorItem = NSMenuItem.separator()
        updateSeparatorItem.isHidden = true
        menu.addItem(updateSeparatorItem)

        let openItem = NSMenuItem(title: "פתיחת \(MacDesktopProfile.windowTitle)", action: #selector(menuOpenStudio), keyEquivalent: "o")
        openItem.target = self
        menu.addItem(openItem)

        let dictateItem = NSMenuItem(title: "התחל / סיים הכתבה", action: #selector(menuToggleRecord), keyEquivalent: "")
        dictateItem.target = self
        menu.addItem(dictateItem)

        let localTargetItem = NSMenuItem(title: "יעד הדבקה: המחשב הזה (מקומי)", action: #selector(menuSwitchLocal), keyEquivalent: "")
        localTargetItem.target = self
        menu.addItem(localTargetItem)

        let accessItem = NSMenuItem(title: "בדיקת הרשאת נגישות (Accessibility)", action: #selector(menuCheckAccessibility), keyEquivalent: "")
        accessItem.target = self
        menu.addItem(accessItem)

        menu.addItem(.separator())

        let pauseItem = NSMenuItem(title: "השהה / המשך קבלת הדבקות", action: #selector(menuTogglePause), keyEquivalent: "")
        pauseItem.target = self
        menu.addItem(pauseItem)

        let quitItem = NSMenuItem(title: "יציאה מ-\(MacDesktopProfile.displayName)", action: #selector(menuQuit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        statusItem.menu = menu
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        let show = service.updateAvailable || service.updateInstalling
        updateMenuItem.isHidden = !show
        updateSeparatorItem.isHidden = !show
        updateMenuItem.isEnabled = !service.updateInstalling
        if service.updateInstalling {
            updateMenuItem.title = "מוריד עדכון… \(Int((service.updateProgress * 100).rounded()))%"
        } else {
            updateMenuItem.title = "Update · עדכון לגרסה \(service.updateLatestVersion)"
        }
        if !show && Date().timeIntervalSince(lastMenuUpdateCheck) > 600 {
            lastMenuUpdateCheck = Date()
            Task { await self.service.checkForUpdate() }
        }
    }

    private var lastMenuUpdateCheck: Date = .distantPast

    @objc private func menuInstallUpdate() {
        Task {
            do { try await self.service.installUpdate() }
            catch { await MainActor.run { self.mainWindow.showAndActivate() } }
        }
    }

    @objc private func menuOpenStudio() {
        mainWindow.showAndActivate()
    }

    @objc private func menuToggleRecord() {
        if service.isDictating {
            Task { await service.stopAndTranscribe() }
        } else {
            service.startRecording(handsFree: true)
        }
    }

    @objc private func menuSwitchLocal() {
        service.setPasteTargetToLocal()
    }

    @objc private func menuCheckAccessibility() {
        _ = MacTextInserter.isAccessibilityTrusted(prompt: true)
    }

    @objc private func menuTogglePause() {
        service.paused.toggle()
    }

    @objc private func menuQuit() {
        NSApp.terminate(nil)
    }
}

enum MacSelfTests {
    /// Runs one 0.1 s 440 Hz tone through the capture pipeline. `amplitudes` holds the tone
    /// level for each input channel; returns the peak 16-bit output sample.
    static func capturePeak(amplitudes: [Float]) -> Int16? {
        let channels = amplitudes.count
        let tag: AudioChannelLayoutTag = channels == 1 ? kAudioChannelLayoutTag_Mono : (kAudioChannelLayoutTag_DiscreteInOrder | AudioChannelLayoutTag(channels))
        guard let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true),
              let layout = AVAudioChannelLayout(layoutTag: tag) else { return nil }
        let input = AVAudioFormat(standardFormatWithSampleRate: 48_000, channelLayout: layout)
        guard let pipeline = MacAudioRecorder.makeCapturePipeline(inputFormat: input, targetFormat: target),
              let buffer = AVAudioPCMBuffer(pcmFormat: input, frameCapacity: 4_800),
              let data = buffer.floatChannelData else { return nil }
        buffer.frameLength = 4_800
        for c in 0..<channels {
            for i in 0..<4_800 {
                data[c][i] = Float(sin(Double(i) * 2.0 * .pi * 440.0 / 48_000.0)) * amplitudes[c]
            }
        }
        guard let out = MacAudioRecorder.convertCaptureBuffer(buffer, converter: pipeline.converter, monoFormat: pipeline.monoFormat, booster: pipeline.booster, targetFormat: target),
              let samples = out.int16ChannelData?[0] else { return nil }
        var peak: Int16 = 0
        for i in 0..<Int(out.frameLength) { peak = max(peak, samples[i] == Int16.min ? Int16.max : abs(samples[i])) }
        return peak
    }

    /// A call app running voice processing makes the built-in mic arrive as several
    /// discrete channels at a very low level. The capture pipeline must still produce
    /// audible mono for 1, 2 and 3 channels with the voice on any single channel, raise
    /// quiet call-mode speech to a normal level, never clip a loud source and leave
    /// one- and two-channel levels unchanged.
    static func multiChannelCaptureFailures() -> [String] {
        var failures: [String] = []
        for channels in [1, 2, 3] {
            for voiced in 0..<channels {
                var amps = [Float](repeating: 0, count: channels)
                amps[voiced] = 0.5
                guard let peak = capturePeak(amplitudes: amps) else {
                    failures.append("Capture pipeline for \(channels) channels could not run")
                    continue
                }
                if peak < 1_000 {
                    failures.append("Capture of \(channels)-channel input with voice on channel \(voiced) was silent (peak \(peak))")
                }
            }
        }
        // Quiet call-mode speech (0.007 peak, as measured on a MacBook Air) must be raised
        // to a level the waveform bars and transcription treat as speech (at least 0.1).
        if let quiet = capturePeak(amplitudes: [0.007, 0.007, 0.007]), quiet < 3_277 {
            failures.append("Quiet call-mode input was not boosted (peak \(quiet))")
        }
        // A loud source in call mode must stay below full scale.
        if let loud = capturePeak(amplitudes: [0.95, 0.95, 0.95]), loud >= 32_000 {
            failures.append("Loud call-mode input clipped (peak \(loud))")
        }
        // Stereo and mono inputs keep their level (no boost).
        if let mono = capturePeak(amplitudes: [0.5]), abs(Int(mono) - 16_384) > 1_200 {
            failures.append("Mono capture level changed (peak \(mono))")
        }
        if let stereo = capturePeak(amplitudes: [0.5, 0.5]), abs(Int(stereo) - 16_384) > 1_200 {
            failures.append("Stereo capture level changed (peak \(stereo))")
        }
        // Silence detection drives the voice-processing fallback: exact zeros must read
        // as 0 and a faint signal on any channel must not.
        if let layout = AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_DiscreteInOrder | 3),
           let buffer = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: 48_000, channelLayout: layout), frameCapacity: 480),
           let data = buffer.floatChannelData {
            buffer.frameLength = 480
            for c in 0..<3 { for i in 0..<480 { data[c][i] = 0 } }
            let silent = MacAudioRecorder.rawPeak(of: buffer)
            data[2][100] = 0.0001
            let faint = MacAudioRecorder.rawPeak(of: buffer)
            if silent != 0 || faint <= 0 {
                failures.append("Raw silence detection failed (silent \(silent), faint \(faint))")
            }
        } else {
            failures.append("Raw silence test buffer could not be created")
        }
        return failures
    }

    static func run(rootDir: String, outputDir: String, port: Int) -> Int32 {
        let output = URL(fileURLWithPath: outputDir, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        } catch {
            fputs("Could not create macOS self-test output directory.\n", stderr)
            return 1
        }
        var failures: [String] = []
        failures.append(contentsOf: MacViewerPasteSelfTests.failures())
        failures.append(contentsOf: MacShortcutSelfTests.failures())
        failures.append(contentsOf: pairingLinkFailures())
        failures.append(contentsOf: MacClipboardSelfTests.failures())

        // 1. Waveform bars & synthetic WAV verification
        let silentBars = MacAudioRecorder.computeWaveformBars(0.0)
        let speechBars = MacAudioRecorder.computeWaveformBars(0.28)
        if silentBars.count != MacAudioRecorder.barCount || (silentBars.max() ?? 99) > 3.1 || (speechBars.max() ?? 0) < 12.0 {
            failures.append("Waveform bar calculation failed")
        }

        let wav = MacAudioRecorder.buildSyntheticVoiceWav(durationMs: 600)
        if wav.count <= 44
            || String(data: wav.subdata(in: 0..<4), encoding: .ascii) != "RIFF"
            || String(data: wav.subdata(in: 8..<12), encoding: .ascii) != "WAVE" {
            failures.append("Synthetic WAV header failed")
        }
        failures.append(contentsOf: multiChannelCaptureFailures())

        // A valid ad-hoc preview signature and the correct app identifier cannot authorize an update.
        do {
            let app = output.appendingPathComponent("synthetic-update-" + UUID().uuidString + ".app")
            defer { try? FileManager.default.removeItem(at: app) }
            let executable = app.appendingPathComponent("Contents/MacOS/Fixture")
            try FileManager.default.createDirectory(at: executable.deletingLastPathComponent(), withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: URL(fileURLWithPath: "/usr/bin/true"), to: executable)
            let plist = ["CFBundleIdentifier": MacUpdater.releaseIdentifier, "CFBundleExecutable": "Fixture", "CFBundlePackageType": "APPL"]
            try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
                .write(to: app.appendingPathComponent("Contents/Info.plist"))
            if MacUpdater.run("/usr/bin/codesign", ["--force", "--sign", "-", app.path]) != 0 ||
                MacUpdater.run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path]) != 0 ||
                MacUpdater.verifiedTeam(of: app) != nil {
                failures.append("Updater must reject a valid ad-hoc preview signature")
            }
        } catch {
            failures.append("Could not prepare the update signing fixture")
        }

        // 2. Shortcut parsing & normalization
        if !MacUpdater.isTrustedReleaseUrl("https://github.com/SHAY5555-gif/TypeBridge/releases/download/v1.0.0/TypeBridge-1.0.0-macos-universal.dmg")
            || MacUpdater.isTrustedReleaseUrl("http://github.com/x.dmg")
            || MacUpdater.isTrustedReleaseUrl("https://evil.example/x.dmg") {
            failures.append("Updater release URL trust check failed")
        }
        if ParsedMacGesture.normalize("ctrl+alt+space") != "Ctrl+Option+Space"
            || ParsedMacGesture.normalize("ctrl+option") != "Ctrl+Option"
            || ParsedMacGesture.normalize("Ctrl+Win+P") != "Ctrl+Cmd+P"
            || ParsedMacGesture.normalize("f8") != "F8" {
            failures.append("Shortcut gesture normalization failed")
        }

        // 3. Preferences JSON roundtrip including PC-to-PC pasteTargetMode
        var prefs = MacPreferences()
        prefs.pasteTargetMode = "guest"
        prefs.pasteTargetLabel = "Remote-Mac"
        prefs.casualStyle = "casual"
        prefs.liveMode = "per_language"
        prefs.liveLanguages = ["en"]
        if let encoded = try? JSONEncoder().encode(prefs),
           let decoded = try? JSONDecoder().decode(MacPreferences.self, from: encoded) {
            if decoded.pasteTargetMode != "guest" || decoded.pasteTargetLabel != "Remote-Mac" {
                failures.append("Preferences PC-to-PC roundtrip mismatch")
            }
        } else {
            failures.append("Preferences JSON encode/decode failed")
        }

        if MacPreferences().liveMode != "always" { failures.append("Unexpected live default") }
        if MacDesktopProfile.isPreview {
            var defaults = MacPreferences()
            let runtime = MacDesktopProfile.environment(dataDir: outputDir)
            if !MacDesktopProfile.validPreviewBundle || MacDesktopProfile.displayName != "TypeBridge Preview"
                || MacDesktopProfile.keychainService != "app.typebridge.macos.preview.providers"
                || defaults.instantPaste || defaults.floatingBarVisible || defaults.cloudSyncEnabled
                || runtime["TYPEBRIDGE_DISABLE_CLOUD"] != "1" || runtime["TYPEBRIDGE_REMOTE"] != "0"
                || Set(runtime.keys) != ["PATH", "HOME", "TYPEBRIDGE_DISABLE_CLOUD", "TYPEBRIDGE_REMOTE"] {
                failures.append("Invalid Preview profile")
            }
            defaults.cloudSyncEnabled = true
            defaults.normalizeInPlace()
            if defaults.cloudSyncEnabled { failures.append("Preview enabled cloud sync") }
        } else if MacDesktopProfile.keychainService != "app.typebridge.macos.providers"
                    || !MacPreferences().instantPaste || !MacPreferences().cloudSyncEnabled {
            failures.append("Unexpected standard profile")
        }
        do {
            var fields = try JSONSerialization.jsonObject(with: JSONEncoder().encode(prefs)) as! [String: Any]
            fields.removeValue(forKey: "livePolicyVersion")
            let data = try JSONSerialization.data(withJSONObject: fields)
            var legacy = try JSONDecoder().decode(MacPreferences.self, from: data)
            var off = legacy
            off.liveMode = "off"
            off.upgradeLiveDefaults()
            var custom = legacy
            custom.liveLanguages = ["he", "zh"]
            custom.upgradeLiveDefaults()
            legacy.upgradeLiveDefaults()
            if legacy.liveMode != "always" || off.liveMode != "off" || custom.liveMode != "per_language" {
                failures.append("Legacy live choices changed unexpectedly")
            }
            legacy.liveMode = "per_language"
            var saved = try JSONDecoder().decode(MacPreferences.self, from: JSONEncoder().encode(legacy))
            saved.upgradeLiveDefaults()
            if saved.liveMode != "per_language" { failures.append("Explicit live choices must persist") }
        } catch { failures.append("Live preferences migration failed") }

        // 4. Native CoreImage QR PNG generator
        if let qrUrl = MacQrGenerator.generatePngDataUrl("typebridge://pair?data=test123456"),
           qrUrl.hasPrefix("data:image/png;base64,"),
           qrUrl.count > 120 {
            // valid QR PNG
        } else {
            failures.append("CoreImage QR PNG generation failed")
        }

        if let failure = probeRuntime(rootDir: rootDir, port: port) {
            failures.append(failure)
        }

        let report: [String: Any] = [
            "passed": failures.isEmpty,
            "failures": failures,
        ]
        do {
            let reportData = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted])
            try reportData.write(to: output.appendingPathComponent("macos-selftest.json"), options: .atomic)
        } catch {
            failures.append("Could not write macOS self-test report")
        }

        if !failures.isEmpty {
            fputs("macOS self-tests failed:\n- " + failures.joined(separator: "\n- ") + "\n", stderr)
            return 1
        }
        print("macOS native self-tests passed.")
        return 0
    }

    private static func pairingLinkFailures() -> [String] {
        var failures: [String] = []
        let previousTarget: [String: Any] = ["active": true, "hostDeviceId": "previous-host", "hostName": "Previous host"]
        let previousStatus = ["guestTarget": previousTarget]
        let claimedTarget: [String: Any] = ["active": true, "hostDeviceId": "claimed-host", "hostName": "Claimed host", "hostOnline": false]
        var prefs = MacPreferences()
        prefs.pasteTargetMode = "device"
        prefs.pasteTargetDeviceId = "selected-device"
        prefs.pasteTargetLabel = "Selected device"

        let rejected: [[String: Any]] = [
            ["ok": false, "guestTarget": claimedTarget],
            ["ok": true, "guestTarget": NSNull(), "status": previousStatus],
            ["ok": true, "guestTarget": ["active": false, "hostDeviceId": "inactive-host"] as [String: Any]],
            ["ok": true, "guestTarget": ["active": true, "hostDeviceId": " \n"] as [String: Any]],
        ]
        for response in rejected {
            MacPairingLinkClaim(response)?.select(in: &prefs)
        }
        if prefs.pasteTargetMode != "device" || prefs.pasteTargetDeviceId != "selected-device" || prefs.pasteTargetLabel != "Selected device" {
            failures.append("Rejected pairing link changed the selected paste target")
        }

        guard let claim = MacPairingLinkClaim(["ok": true, "guestTarget": claimedTarget, "status": previousStatus]) else {
            return failures + ["Successful pairing link did not accept its active guest target"]
        }
        claim.select(in: &prefs)
        let displayed = claim.cloudLinkStatus["guestTarget"] as? [String: Any]
        if prefs.pasteTargetMode != "guest" || prefs.pasteTargetDeviceId != "claimed-host" || prefs.pasteTargetLabel != "Claimed host"
            || (displayed?["hostDeviceId"] as? String) != "claimed-host" {
            failures.append("Successful pairing link did not select its own guest target")
        }
        MacPairingLinkClaim(["ok": false, "guestTarget": previousTarget])?.select(in: &prefs)
        if prefs.pasteTargetMode != "guest" || prefs.pasteTargetDeviceId != "claimed-host" || prefs.pasteTargetLabel != "Claimed host" {
            failures.append("A failed follow-up pairing link replaced the claimed guest target")
        }
        return failures
    }

    private final class LoopbackOnly: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    private enum StatusResult: Sendable { case retry, ready, invalid }

    private static func probeRuntime(rootDir: String, port: Int) -> String? {
        guard (1...65535).contains(port) else { return "Invalid self-test loopback port" }
        let runtimeRoot = URL(fileURLWithPath: rootDir, isDirectory: true).standardizedFileURL
        let package = runtimeRoot.appendingPathComponent("package.json")
        guard let data = try? Data(contentsOf: package),
              let metadata = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let version = metadata["version"] as? String, !version.isEmpty else {
            return "Could not read self-test runtime version"
        }
        let caller = ProcessInfo.processInfo.environment
        guard let node = MacBridgeService.runtimeNode(rootDir: runtimeRoot.path, searchPath: caller["PATH"]) else {
            return "Could not find local Node runtime"
        }
        let temp = caller["TMPDIR"].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: $0, isDirectory: true) }
            ?? FileManager.default.temporaryDirectory
        let scratch = temp.appendingPathComponent("typebridge-runtime-\(UUID().uuidString)", isDirectory: true)
        guard mkdir(scratch.path, 0o700) == 0 else {
            return "Could not create isolated runtime directory"
        }
        let failure = probeStatus(runtimeRoot: runtimeRoot, node: node, scratch: scratch, version: version, port: port)
        do {
            try FileManager.default.removeItem(at: scratch)
        } catch {
            return "Could not remove isolated runtime directory"
        }
        return failure
    }

    private static func probeStatus(runtimeRoot: URL, node: String, scratch: URL, version: String, port: Int) -> String? {
        // A new token makes a different listener on this port ineligible to pass the probe.
        let token = UUID().uuidString
        var env = MacBridgeService.loopbackEnvironment(dataDir: scratch.path, port: port)
        env["TYPEBRIDGE_TOKEN"] = token
        env["TYPEBRIDGE_DISABLE_CLOUD"] = "1"
        env["TYPEBRIDGE_REMOTE"] = "0"
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
        env["HOME"] = scratch.path
        env["TMPDIR"] = scratch.path
        let child: Process
        let listener = MacDesktopProfile.isPreview ? MacPreviewListener(port: port) : nil
        do {
            child = try MacBridgeService.launchRuntime(rootDir: runtimeRoot.path, dataDir: scratch.path,
                                                       environment: env, resolvedNode: node, listener: listener)
        } catch {
            return "Failed to launch local Node runtime"
        }
        defer {
            // Stop and reap only this child, even when it ignores graceful shutdown.
            if child.isRunning {
                child.terminate()
                let stopDeadline = DispatchTime.now() + 1
                while child.isRunning && DispatchTime.now() < stopDeadline {
                    Thread.sleep(forTimeInterval: 0.025)
                }
                if child.isRunning { _ = kill(child.processIdentifier, SIGKILL) }
            }
            child.waitUntilExit()
        }

        let config = URLSessionConfiguration.ephemeral
        config.connectionProxyDictionary = [
            "HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0,
            "ProxyAutoConfigEnable": 0, "ProxyAutoDiscoveryEnable": 0,
        ]
        config.timeoutIntervalForResource = 2
        let session = URLSession(configuration: config, delegate: LoopbackOnly(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/status")!, timeoutInterval: 2)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let deadline = DispatchTime.now() + 20
        while DispatchTime.now() < deadline {
            guard child.isRunning else { return "Local Node runtime exited before /api/status was verified" }
            if listener?.isReady == false {
                Thread.sleep(forTimeInterval: 0.05)
                continue
            }
            let completed = DispatchSemaphore(value: 0)
            let result = OSAllocatedUnfairLock(initialState: StatusResult.retry)
            session.dataTask(with: request) { data, response, error in
                defer { completed.signal() }
                guard error == nil, (response as? HTTPURLResponse)?.statusCode == 200 else { return }
                let status = data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
                let providers = status?["providers"] as? [[String: Any]]
                let valid = (status?["version"] as? String) == version
                    && ((status?["cloudLink"] as? [String: Any])?["enabled"] as? Bool) == false
                    && ((status?["judge"] as? [String: Any])?["configured"] as? Bool) == false
                    && providers?.isEmpty == false
                    && providers?.allSatisfy { ($0["configured"] as? Bool) == false } == true
                result.withLock { $0 = valid ? .ready : .invalid }
            }.resume()

            guard completed.wait(timeout: deadline) == .success, DispatchTime.now() < deadline else { break }
            switch result.withLock({ $0 }) {
            case .ready:
                return child.isRunning ? nil : "Local Node runtime exited before /api/status was verified"
            case .invalid:
                return "Local /api/status returned unexpected version or isolation state"
            case .retry:
                Thread.sleep(forTimeInterval: 0.1)
            }
        }
        return "Timed out waiting for local /api/status"
    }
}

private func cliOption(_ args: [String], _ flag: String, fallback: String) -> String {
    if let idx = args.firstIndex(of: flag), idx + 1 < args.count {
        return args[idx + 1]
    }
    return fallback
}

private func resolveDefaultRootDir() -> String {
    if let resPath = Bundle.main.resourcePath {
        let bundledAppRoot = (resPath as NSString).appendingPathComponent("app")
        if FileManager.default.fileExists(atPath: (bundledAppRoot as NSString).appendingPathComponent("server/index.mjs")) {
            return bundledAppRoot
        }
    }
    var cursor = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    for _ in 0..<6 {
        let candidate = cursor.appendingPathComponent("server/index.mjs").path
        if FileManager.default.fileExists(atPath: candidate) {
            return cursor.path
        }
        cursor.deleteLastPathComponent()
    }
    return FileManager.default.currentDirectoryPath
}

let args = CommandLine.arguments
if args.contains("--expect-preview") && (!args.contains("--self-test") || !MacDesktopProfile.isPreview) {
    exit(2)
}
if MacDesktopProfile.isPreview && !MacDesktopProfile.validPreviewBundle {
    fputs("Preview bundle identity mismatch.\n", stderr)
    exit(2)
}

if args.contains("--bounce-focus") {
    guard args.count == 4, args[1] == "--bounce-focus", let pid = Int32(args[2]), pid > 0,
          let number = UInt32(args[3]), number > 0 else { exit(1) }
    exit(WindowsAppPaste.bounce(pid: pid, number: number))
}

let rootDir: String
if MacDesktopProfile.isPreview {
    guard let payload = Bundle.main.resourceURL?.appendingPathComponent("app"),
          FileManager.default.fileExists(atPath: payload.appendingPathComponent("server/index.mjs").path),
          FileManager.default.isExecutableFile(atPath: payload.appendingPathComponent("runtime/node").path) else { exit(2) }
    rootDir = payload.path
} else {
    rootDir = cliOption(args, "--root", fallback: resolveDefaultRootDir())
}

if args.contains("--self-test") {
    let defaultOutput = (NSTemporaryDirectory() as NSString).appendingPathComponent("typebridge-mac-test")
    let output = cliOption(args, "--self-test", fallback: defaultOutput)
    let port = Int(cliOption(args, "--port", fallback: "4397")) ?? 0
    exit(MacSelfTests.run(rootDir: rootDir, outputDir: output.hasPrefix("--") ? defaultOutput : output, port: port))
}

if args.contains("--insert") {
    let inputData = FileHandle.standardInput.readDataToEndOfFile()
    let text = String(data: inputData, encoding: .utf8) ?? ""
    let res = MacTextInserter.insertAtCurrentFocus(text)
    if let json = try? JSONEncoder().encode(res), let str = String(data: json, encoding: .utf8) {
        print(str)
    }
    exit(0)
}

let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
    .appendingPathComponent(MacDesktopProfile.displayName).path
let dataDir = MacDesktopProfile.isPreview ? appSupport : cliOption(args, "--data", fallback: appSupport)
let port = MacDesktopProfile.isPreview ? MacDesktopProfile.previewPort : (Int(cliOption(args, "--port", fallback: "4318")) ?? 4318)
if MacDesktopProfile.isPreview, let attrs = try? FileManager.default.attributesOfItem(atPath: dataDir),
   attrs[.type] as? FileAttributeType != .typeDirectory {
    exit(2)
}
let showWindow = !args.contains("--tray")

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let service = MacBridgeService(rootDir: rootDir, dataDir: dataDir, port: port)
let delegate = MacAppDelegate(service: service, showWindowOnLaunch: showWindow)
app.delegate = delegate
app.run()
