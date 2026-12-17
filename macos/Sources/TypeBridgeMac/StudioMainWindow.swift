import Foundation
import AppKit
import WebKit

private final class LocalSchemeHandler: NSObject, WKURLSchemeHandler {
    private let webRoot: String

    init(webRoot: String) {
        self.webRoot = webRoot
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        var relPath = url.path
        if relPath.isEmpty || relPath == "/" {
            relPath = "/index.html"
        }
        if relPath.contains("..") {
            urlSchemeTask.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }
        let fullPath = (webRoot as NSString).appendingPathComponent(String(relPath.dropFirst()))
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: fullPath)) else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let ext = (fullPath as NSString).pathExtension.lowercased()
        let mime: String
        switch ext {
        case "html": mime = "text/html; charset=utf-8"
        case "js": mime = "text/javascript; charset=utf-8"
        case "css": mime = "text/css; charset=utf-8"
        case "png": mime = "image/png"
        default: mime = "text/plain; charset=utf-8"
        }
        let resp = HTTPURLResponse(
            url: url,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": mime, "Cache-Control": "no-store"]
        )!
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

public final class StudioMainWindow: NSWindow, WKScriptMessageHandler, WKNavigationDelegate {
    private let service: MacBridgeService
    private var webView: WKWebView!
    private var webReady = false
    private var capturingShortcutId = ""
    private var capturingPresetShortcut = false
    private var presetShortcutDraft = ""
    private var qrDataUrl = ""
    private var qrPairCode = ""
    private var qrHint = "צרו קוד QR או העתיקו קוד חיבור למחשב אחר או לטלפון אורח."
    private var qrExpiresAt: Int64 = 0
    private var qrTtl = "3h"

    public init(service: MacBridgeService) {
        self.service = service
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 1180, height: 790),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        title = MacDesktopProfile.windowTitle
        minSize = NSSize(width: 860, height: 600)
        isReleasedWhenClosed = false
        center()

        let webRoot = Self.resolveWebDirectory(rootDir: service.rootDir)
        let config = WKWebViewConfiguration()
        if MacDesktopProfile.isPreview { config.websiteDataStore = .nonPersistent() }
        config.setURLSchemeHandler(LocalSchemeHandler(webRoot: webRoot), forURLScheme: "typebridge-app")

        let bridgeScript = """
        (function() {
          const listeners = new Set();
          window.__tbDispatchFromHost = function(msg) {
            const ev = { data: msg };
            for (const fn of Array.from(listeners)) {
              try { fn(ev); } catch (err) { console.error(err); }
            }
          };
          window.chrome = window.chrome || {};
          window.chrome.webview = {
            postMessage: function(payload) {
              const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
              window.webkit.messageHandlers.typebridge.postMessage(serialized);
            },
            addEventListener: function(type, fn) {
              if (type === 'message' && typeof fn === 'function') listeners.add(fn);
            },
            removeEventListener: function(type, fn) {
              if (type === 'message' && typeof fn === 'function') listeners.delete(fn);
            }
          };
          document.documentElement.setAttribute('data-desktop', '');
        })();
        """
        let userScript = WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        let ucc = WKUserContentController()
        ucc.addUserScript(userScript)
        ucc.add(self, name: "typebridge")
        config.userContentController = ucc

        webView = WKWebView(frame: contentView?.bounds ?? .zero, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        contentView = webView

        service.onChanged = { [weak self] in
            DispatchQueue.main.async { self?.pushSnapshot() }
        }
        service.onWaveform = { [weak self] rms, bars, elapsed in
            DispatchQueue.main.async {
                guard let self = self, self.webReady, self.isVisible else { return }
                self.postToWeb([
                    "type": "waveform",
                    "rms": rms,
                    "bars": bars,
                    "elapsedText": FloatingCapsulePanel.formatElapsed(elapsed),
                ])
            }
        }
        service.onLivePreview = { [weak self] text in
            DispatchQueue.main.async {
                guard let self = self, self.webReady else { return }
                self.postToWeb(["type": "livePreview", "text": text])
            }
        }

        if let indexUrl = URL(string: "typebridge-app://local/index.html") {
            webView.load(URLRequest(url: indexUrl))
        }
    }

    public func openSettingsTab() {
        showAndActivate()
        if webReady {
            postToWeb(["type": "navigate", "tab": "settings"])
        }
    }

    public func showAndActivate() {
        makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if webReady {
            pushSnapshot()
        }
    }

    public override func performClose(_ sender: Any?) {
        orderOut(nil)
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webReady = true
        pushSnapshot()
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "typebridge",
              let raw = message.body as? String,
              let data = raw.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = obj["type"] as? String else {
            return
        }
        if type == "ready" || type == "hubHydrated" {
            webReady = true
            pushSnapshot()
            return
        }
        guard type == "invoke",
              let requestId = obj["requestId"] as? String,
              let action = obj["action"] as? String else {
            return
        }
        let payload = (obj["payload"] as? [String: Any]) ?? [:]
        Task {
            do {
                let res = try await self.handleAction(action: action, payload: payload)
                await MainActor.run {
                    self.postToWeb(["type": "response", "requestId": requestId, "ok": true, "result": res])
                    self.pushSnapshot()
                }
            } catch {
                await MainActor.run {
                    self.postToWeb([
                        "type": "response",
                        "requestId": requestId,
                        "ok": false,
                        "error": MacBridgeService.explain(error.localizedDescription),
                    ])
                    self.pushSnapshot()
                }
            }
        }
    }

    private func handleAction(action: String, payload: [String: Any]) async throws -> [String: Any] {
        switch action {
        case "installUpdate":
            try await service.installUpdate()
            return ["ok": true]

        case "checkForUpdate":
            await service.checkForUpdate(force: true)
            return ["ok": true, "available": service.updateAvailable, "latest": service.updateLatestVersion]

        case "toggleRecord":
            if service.isDictating {
                await service.stopAndTranscribe()
            } else {
                await MainActor.run { service.startRecording(handsFree: true) }
            }
            return ["ok": true]

        case "cancelRecord":
            await MainActor.run { service.cancelRecording() }
            return ["ok": true]

        case "toggleMeetingRecord":
            if service.isDictating {
                let title = (payload["title"] as? String) ?? ""
                await service.stopAndTranscribe(meetingTitle: title)
            } else {
                await MainActor.run { service.startRecording(toolKind: "meeting", handsFree: true, meetingMode: true) }
            }
            return ["ok": true]

        case "togglePause":
            await MainActor.run { service.paused.toggle() }
            return ["paused": service.paused]

        case "cycleFloatingBar":
            let next: String
            switch service.preferences.floatingBarMode {
            case "pill": next = "talking_only"
            case "talking_only": next = "hidden"
            default: next = "pill"
            }
            await MainActor.run {
                service.preferences.floatingBarMode = next
                service.preferences.floatingBarVisible = next != "hidden"
                service.savePreferences()
            }
            return ["mode": next]

        case "setFloatingBarMode":
            let mode = (payload["mode"] as? String) ?? "pill"
            await MainActor.run {
                service.preferences.floatingBarMode = mode
                service.preferences.floatingBarVisible = mode != "hidden"
                service.savePreferences()
            }
            return ["mode": mode]

        case "updatePreferences":
            await MainActor.run {
                applyPreferencesPatch(payload)
                service.savePreferences()
            }
            return ["ok": true]

        case "updateDraft":
            await MainActor.run {
                service.draftEdited()
                service.preferences.draftText = (payload["text"] as? String) ?? ""
                service.savePreferences()
            }
            return ["ok": true]

        case "clearDraft":
            await MainActor.run {
                service.draftEdited()
                service.preferences.draftText = ""
                service.preferences.rawDraftText = ""
                service.savePreferences()
            }
            return ["ok": true]

        case "copyText":
            if let text = payload["text"] as? String, !text.isEmpty {
                await MainActor.run {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                }
            }
            return ["ok": true]

        case "polishDraft":
            let text = ((payload["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let mode = (payload["mode"] as? String) ?? "polish"
            let instruction = (payload["instruction"] as? String) ?? ""
            let (settings, revision) = await MainActor.run { (service.preferences, service.draftRevision) }
            if !text.isEmpty {
                guard settings.draftText.trimmingCharacters(in: .whitespacesAndNewlines) == text else {
                    throw NSError(domain: "TypeBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "DRAFT_CHANGED"])
                }
                let res = try await service.requestJson(
                    "/api/rewrite",
                    body: [
                        "requestId": "mac-rew-\(UUID().uuidString)",
                        "text": text,
                        "mode": mode,
                        "language": settings.language,
                        "targetLanguage": settings.targetLanguage,
                        "translationEngine": settings.translationEngine(for: mode),
                        "presetId": instruction.isEmpty && mode == "polish" ? settings.selectedPresetId : "",
                        "presetPrompt": instruction,
                    ],
                    timeout: 120
                )
                guard settings.matchesTranslation(res, for: mode) else {
                    throw NSError(domain: "TypeBridge", code: 502, userInfo: [NSLocalizedDescriptionKey: "TRANSLATION_UNAVAILABLE"])
                }
                guard let out = res["output"] as? String, !out.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      res["transformed"] as? Bool != false else {
                    throw NSError(domain: "TypeBridge", code: 502, userInfo: [NSLocalizedDescriptionKey: "REWRITE_FAILED"])
                }
                try await MainActor.run {
                    guard service.draftRevision == revision, service.preferences.draftText == settings.draftText else {
                        throw NSError(domain: "TypeBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "DRAFT_CHANGED"])
                    }
                    service.draftEdited()
                    service.preferences.rawDraftText = settings.draftText
                    service.preferences.draftText = out
                    service.savePreferences()
                }
            }
            return ["ok": true]

        case "undoPolish":
            await MainActor.run {
                if !service.preferences.rawDraftText.isEmpty {
                    service.draftEdited()
                    service.preferences.draftText = service.preferences.rawDraftText
                    service.savePreferences()
                }
            }
            return ["ok": true]

        case "pasteDraft":
            let text = ((payload["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { return ["ok": false] }
            return ["ok": true, "target": "practice", "message": "הודבק בשדה התרגול"]

        case "refreshHistory":
            await service.refreshAllState()
            return ["ok": true]

        case "playHistoryAudio":
            if let id = payload["id"] as? String, !id.isEmpty {
                await MainActor.run { service.playHistoryAudio(id: id) }
            }
            return ["ok": true]

        case "retranscribeHistory":
            if let message = await service.retranscribeHistoryItem(id: payload["id"] as? String ?? "") {
                throw NSError(domain: "TypeBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: message])
            }
            return ["ok": true]

        case "syncCloudNow":
            let r = try await service.requestJson("/api/cloud/sync", body: [:], timeout: 30)
            await service.refreshAllState()
            return ["count": (r["synced"] as? Int) ?? 0]

        case "addDictionary":
            let term = ((payload["term"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let rep = ((payload["replacement"] as? String) ?? term).trimmingCharacters(in: .whitespacesAndNewlines)
            if !term.isEmpty {
                _ = try await service.requestJson("/api/dictionary", body: ["term": term, "replacement": rep], timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "deleteDictionary":
            if let id = payload["id"] as? String, !id.isEmpty {
                let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
                _ = try await service.requestJson("/api/dictionary?id=\(encoded)", method: "DELETE", timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "addSnippet":
            let trig = ((payload["trigger"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let exp = ((payload["expansion"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !trig.isEmpty && !exp.isEmpty {
                _ = try await service.requestJson("/api/snippets", body: ["trigger": trig, "expansion": exp, "enabled": true], timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "deleteSnippet":
            if let id = payload["id"] as? String, !id.isEmpty {
                let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
                _ = try await service.requestJson("/api/snippets?id=\(encoded)", method: "DELETE", timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "addPreset":
            let name = ((payload["name"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let prompt = ((payload["prompt"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let sc = ParsedMacGesture.normalize((payload["shortcut"] as? String) ?? "")
            if !name.isEmpty && !prompt.isEmpty {
                _ = try await service.requestJson("/api/presets", body: ["name": name, "prompt": prompt, "shortcut": sc], timeout: 10)
                presetShortcutDraft = ""
                await service.refreshAllState()
            }
            return ["ok": true]

        case "deletePreset":
            if let id = payload["id"] as? String, !id.isEmpty {
                let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
                _ = try await service.requestJson("/api/presets?id=\(encoded)", method: "DELETE", timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "saveNote":
            let id = (payload["id"] as? String) ?? ""
            let title = ((payload["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let content = ((payload["content"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let pinned = (payload["pinned"] as? Bool) ?? false
            if !title.isEmpty || !content.isEmpty {
                _ = try await service.requestJson("/api/notes", body: ["id": id, "title": title, "content": content, "pinned": pinned, "syncToCloud": service.preferences.cloudSyncEnabled], timeout: 12)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "deleteNote":
            if let id = payload["id"] as? String, !id.isEmpty {
                let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
                _ = try await service.requestJson("/api/notes?id=\(encoded)", method: "DELETE", timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "summarizeMeeting":
            let title = ((payload["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let tr = ((payload["transcript"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !tr.isEmpty {
                _ = try await service.requestJson("/api/meetings/summarize", body: ["title": title, "transcript": tr, "syncToCloud": service.preferences.cloudSyncEnabled], timeout: 120)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "deleteMeeting":
            if let id = payload["id"] as? String, !id.isEmpty {
                let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? id
                _ = try await service.requestJson("/api/meetings?id=\(encoded)", method: "DELETE", timeout: 10)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "captureShortcut":
            let id = (payload["id"] as? String) ?? ""
            await MainActor.run {
                if capturingShortcutId == id {
                    capturingShortcutId = ""
                    service.shortcutMonitor.cancelCapture()
                } else {
                    capturingShortcutId = id
                    capturingPresetShortcut = false
                    service.shortcutMonitor.beginCapture(onCaptured: { [weak self] gesture in
                        guard let self = self else { return }
                        if let idx = self.service.preferences.shortcuts.firstIndex(where: { $0.id == id }) {
                            self.service.preferences.shortcuts[idx].gesture = gesture
                            self.service.preferences.shortcuts[idx].enabled = true
                            self.service.savePreferences()
                        }
                        self.capturingShortcutId = ""
                        self.pushSnapshot()
                    }, onCancelled: { [weak self] in
                        self?.capturingShortcutId = ""
                        self?.pushSnapshot()
                    })
                }
            }
            return ["ok": true]

        case "capturePresetShortcut":
            await MainActor.run {
                if capturingPresetShortcut {
                    capturingPresetShortcut = false
                    service.shortcutMonitor.cancelCapture()
                } else {
                    capturingShortcutId = ""
                    capturingPresetShortcut = true
                    service.shortcutMonitor.beginCapture(onCaptured: { [weak self] gesture in
                        self?.capturingPresetShortcut = false
                        self?.presetShortcutDraft = gesture
                        self?.pushSnapshot()
                    }, onCancelled: { [weak self] in
                        self?.capturingPresetShortcut = false
                        self?.pushSnapshot()
                    })
                }
            }
            return ["ok": true]

        case "cancelShortcutCapture":
            await MainActor.run {
                capturingShortcutId = ""
                capturingPresetShortcut = false
                service.shortcutMonitor.cancelCapture()
            }
            return ["ok": true]

        case "updateShortcutEnabled":
            let id = (payload["id"] as? String) ?? ""
            let enabled = (payload["enabled"] as? Bool) ?? true
            await MainActor.run {
                if let idx = service.preferences.shortcuts.firstIndex(where: { $0.id == id }) {
                    service.preferences.shortcuts[idx].enabled = enabled
                    service.savePreferences()
                }
            }
            return ["ok": true]

        case "updateShortcutBehavior":
            let id = (payload["id"] as? String) ?? ""
            let behavior = (payload["behavior"] as? String) ?? "toggle"
            await MainActor.run {
                if let idx = service.preferences.shortcuts.firstIndex(where: { $0.id == id }),
                   service.preferences.shortcuts[idx].behavior != "instant" {
                    service.preferences.shortcuts[idx].behavior = behavior
                    service.savePreferences()
                }
            }
            return ["ok": true]

        case "resetShortcuts":
            await MainActor.run {
                service.preferences.shortcuts = MacPreferences.defaultShortcuts()
                service.preferences.doubleTapCtrlToggle = true
                service.savePreferences()
            }
            return ["ok": true]

        case "getHostedProcessing":
            return try await service.requestJson("/api/providers/hosted-processing", method: "GET")

        case "setHostedProcessing":
            guard let enabled = payload["enabled"] as? Bool else {
                throw NSError(domain: "TypeBridgeSettings", code: 1, userInfo: [NSLocalizedDescriptionKey: "ערך לא תקין להרשאת העיבוד בענן."])
            }
            return try await service.requestJson("/api/providers/hosted-processing", body: ["enabled": enabled])

        case "saveProviders":
            try await service.saveProviders(
                openai: payload["openai"] as? String,
                vercelGateway: payload["vercelGateway"] as? String,
                elevenlabs: payload["elevenlabs"] as? String,
                qwen: payload["qwen"] as? String,
                gemini: payload["gemini"] as? String,
                clearAll: false
            )
            return ["ok": true]

        case "saveModelSettings":
            var settings: [String: String] = [:]
            for k in ["translationModel", "translationEffort", "translationSpeed", "judgeRoute"] {
                if let val = payload[k] as? String, !val.isEmpty {
                    settings[k] = val
                }
            }
            try await service.saveProviders(
                openai: nil,
                vercelGateway: nil,
                elevenlabs: nil,
                qwen: nil,
                gemini: nil,
                modelSettings: settings,
                clearAll: false
            )
            return ["ok": true]

        case "clearProviders":
            try await service.saveProviders(openai: nil, vercelGateway: nil, elevenlabs: nil, qwen: nil, gemini: nil, clearAll: true)
            return ["ok": true]

        case "googleSignIn":
            let res = try await service.requestJson("/api/auth/google/start", body: ["port": service.port], timeout: 10)
            if let authUrl = res["authUrl"] as? String, let u = URL(string: authUrl) {
                _ = await MainActor.run { NSWorkspace.shared.open(u) }
            }
            Task {
                for _ in 0..<45 {
                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                    await self.service.refreshAllState()
                }
            }
            return ["ok": true]

        case "googleSignOut":
            _ = try await service.requestJson("/api/account/logout", body: [:], timeout: 10)
            await service.refreshAllState()
            return ["ok": true]

        case "createPairingQr":
            let ttl = (payload["ttl"] as? String) ?? "3h"
            let mode = (payload["mode"] as? String) ?? "cloud"
            try await generatePairingQr(ttl: ttl, cloudMode: mode == "cloud")
            return ["dataUrl": qrDataUrl, "pairCode": qrPairCode]

        case "copyPairingCode":
            let ttl = (payload["ttl"] as? String) ?? qrTtl
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            if qrPairCode.isEmpty || (qrExpiresAt > 0 && nowMs > qrExpiresAt) || ttl != qrTtl {
                try await generatePairingQr(ttl: ttl, cloudMode: true)
            }
            if !qrPairCode.isEmpty {
                await MainActor.run {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(qrPairCode, forType: .string)
                }
            }
            return ["ok": !qrPairCode.isEmpty, "pairCode": qrPairCode]

        case "claimPairingCode":
            let code = ((payload["code"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let ttl = (payload["ttl"] as? String) ?? "3h"
            let res = try await service.requestJson("/api/cloud-link/pair/claim", body: ["code": code, "ttl": ttl], timeout: 18)
            await service.refreshAllState()
            let gt = (res["guestTarget"] as? [String: Any])
            let hostName = (gt?["hostName"] as? String) ?? "מחשב יעד"
            let hostId = (gt?["hostDeviceId"] as? String) ?? ""
            await MainActor.run {
                service.preferences.pasteTargetMode = "guest"
                service.preferences.pasteTargetDeviceId = hostId
                service.preferences.pasteTargetLabel = hostName
                service.savePreferences()
            }
            return ["ok": true, "hostName": hostName]

        case "leaveGuestTarget":
            _ = try await service.requestJson("/api/cloud-link/guest/leave", body: [:], timeout: 12)
            await MainActor.run {
                if service.preferences.pasteTargetMode == "guest" {
                    service.setPasteTargetToLocal()
                }
            }
            await service.refreshAllState()
            return ["ok": true]

        case "disconnectGuest":
            if let sid = payload["sessionId"] as? String, !sid.isEmpty {
                _ = try await service.requestJson("/api/cloud-link/guest/disconnect", body: ["sessionId": sid], timeout: 12)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "revokeCloudDevice":
            if let did = payload["deviceId"] as? String, !did.isEmpty {
                _ = try await service.requestJson("/api/cloud-link/devices/revoke", body: ["deviceId": did], timeout: 12)
                await service.refreshAllState()
            }
            return ["ok": true]

        case "sendDraftToCloudDevice", "sendDraftToActiveTarget":
            let text = ((payload["text"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let remote = service.activeRemotePasteTarget()
            let active = action == "sendDraftToActiveTarget"
            let deviceId = active ? remote.deviceId : (payload["deviceId"] as? String ?? "")
            guard !text.isEmpty, active ? remote.isRemote : !deviceId.isEmpty else {
                throw NSError(domain: "TypeBridgeDelivery", code: 1, userInfo: [NSLocalizedDescriptionKey: "בחרו מכשיר יעד וטיוטה לשליחה."])
            }
            let receipt = try await service.sendPairedText(text, to: deviceId, useGuest: active && remote.useGuest,
                requestId: "mac-\(active ? "target" : "draft")-\(Int(Date().timeIntervalSince1970 * 1000))")
            return [
                "ok": true, "state": receipt.state,
                "targetName": receipt.targetName ?? (active ? remote.label : ""),
            ]

        case "refreshDevices":
            _ = try? await service.requestJson("/api/cloud-link/status", method: "GET", timeout: 10)
            await service.refreshAllState()
            return ["ok": true]

        case "tapConvex":
            let res = try await service.requestJson("/api/auth/convex/start", body: ["port": service.port], timeout: 20)
            let conn = (res["connect"] as? [String: Any]) ?? [:]
            if let authUrl = conn["authUrl"] as? String, let u = URL(string: authUrl) {
                _ = await MainActor.run { NSWorkspace.shared.open(u) }
            }
            return ["userCode": (conn["userCode"] as? String) ?? ""]

        case "saveCloudConfig":
            _ = try await service.requestJson("/api/cloud/config", body: payload, timeout: 15)
            await service.refreshAllState()
            return ["ok": true]

        case "testCloud":
            let res = try await service.requestJson("/api/cloud/test", body: [:], timeout: 20)
            return ["ok": (res["ok"] as? Bool) ?? false, "detail": (res["targetUrl"] as? String) ?? ((res["error"] as? String) ?? "")]

        case "disconnectCloud":
            _ = try await service.requestJson("/api/cloud/disconnect", body: [:], timeout: 10)
            await service.refreshAllState()
            return ["ok": true]

        default:
            return ["ok": true]
        }
    }

    private func generatePairingQr(ttl: String, cloudMode: Bool) async throws {
        qrTtl = (ttl == "24h" || ttl == "permanent") ? ttl : "3h"
        if cloudMode {
            let hostName = Host.current().localizedName ?? ProcessInfo.processInfo.hostName
            let inv = try await service.requestJson(
                "/api/cloud-link/pair/invite",
                body: ["defaultTtl": qrTtl, "hostName": hostName],
                timeout: 15
            )
            let uri = (inv["qrUri"] as? String) ?? ""
            qrPairCode = uri
            qrExpiresAt = (inv["expiresAt"] as? NSNumber)?.int64Value ?? 0
            qrDataUrl = MacQrGenerator.generatePngDataUrl(uri) ?? ""
            let ttlDesc = qrTtl == "permanent" ? "חיבור קבוע" : (qrTtl == "24h" ? "24 שעות" : "3 שעות")
            qrHint = "קוד חיבור נוצר (\(ttlDesc)). זמין לסריקה או להדבקה במחשב אחר למשך 10 דקות."
            await service.refreshAllState()
        } else {
            let inv = try await service.requestJson("/api/admin/invite", body: ["ttl": qrTtl], timeout: 10)
            let jsonData = try JSONSerialization.data(withJSONObject: inv)
            let b64 = jsonData.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
            let uri = "typebridge://pair?data=\(b64)"
            qrPairCode = uri
            qrExpiresAt = (inv["expiresAt"] as? NSNumber)?.int64Value ?? 0
            qrDataUrl = MacQrGenerator.generatePngDataUrl(uri) ?? ""
            qrHint = "סרקו בתוך חמש דקות לחיבור ישיר."
        }
    }

    private func applyPreferencesPatch(_ patch: [String: Any]) {
        if let sp = patch["selectedProviders"] as? [String] {
            service.preferences.hasCustomProviders = true
            service.preferences.selectedProviders = sp.filter { !$0.isEmpty }
        }
        if let lang = patch["language"] as? String, !lang.isEmpty {
            service.preferences.language = lang
        }
        if let tgt = patch["targetLanguage"] as? String, !tgt.isEmpty {
            service.preferences.targetLanguage = tgt
        }
        if let fast = patch["fastChinese"] as? Bool {
            service.preferences.fastChinese = fast
        }
        if let mode = patch["mode"] as? String, !mode.isEmpty {
            service.preferences.mode = mode
        }
        if let preset = patch["selectedPresetId"] as? String {
            service.preferences.selectedPresetId = preset
        }
        if let ip = patch["instantPaste"] as? Bool {
            service.preferences.instantPaste = ip
        }
        if let at = patch["autoToneMatch"] as? Bool {
            service.preferences.autoToneMatch = at
        }
        if let al = patch["autoLearnEdits"] as? Bool {
            service.preferences.autoLearnEdits = al
        }
        if let cs = patch["cloudSyncEnabled"] as? Bool {
            service.preferences.cloudSyncEnabled = cs
        }
        if let dt = patch["doubleTapCtrlToggle"] as? Bool {
            service.preferences.doubleTapCtrlToggle = dt
        }
        if let cst = patch["casualStyle"] as? String {
            service.preferences.casualStyle = MacPreferences.normalizeCasualStyle(cst)
        }
        if let lm = patch["liveMode"] as? String {
            service.preferences.liveMode = MacPreferences.normalizeLiveMode(lm)
        }
        if let ll = patch["liveLanguages"] as? [String] {
            service.preferences.liveLanguages = ll
        }
        if let ptm = patch["pasteTargetMode"] as? String {
            service.preferences.pasteTargetMode = MacPreferences.normalizePasteTargetMode(ptm)
        }
        if let ptd = patch["pasteTargetDeviceId"] as? String {
            service.preferences.pasteTargetDeviceId = ptd
        }
        if let ptl = patch["pasteTargetLabel"] as? String {
            service.preferences.pasteTargetLabel = ptl
        }
    }

    private func buildSnapshot() -> [String: Any] {
        let p = service.preferences
        let version = (service.statusPayload["version"] as? String)
            ?? (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String)
            ?? "0.11.9"

        let historyRows: [[String: Any]] = service.historyItems.map { item in
            let id = (item["id"] as? String) ?? ((item["requestId"] as? String) ?? "")
            let status = (item["status"] as? String) ?? "completed"
            let failed = status == "failed"
            let output = item["output"] as? String ?? ""
            let outText = output.isEmpty ? (item["transcript"] as? String ?? "") : output
            let needsReview = item["needsReview"] as? Bool == true
            let body = failed ? "התמלול נכשל. ההקלטה שמורה לשחזור." : outText
            let source = ((item["source"] as? String) == "phone") ? "טלפון" : "מחשב"
            let providers = ((item["providers"] as? [String]) ?? []).joined(separator: ", ")
            return [
                "id": id,
                "createdAt": (item["createdAt"] as? String) ?? "",
                "titleLine": "\(source) · \(providers.isEmpty ? "אוטומטי" : providers)",
                "metaLine": "",
                "bodyText": body,
                "outputText": outText,
                "status": failed ? "failed" : "completed",
                "errorCode": (item["error"] as? String) ?? "",
                "statusLabel": failed ? "נכשל · שמור" : (needsReview ? "דורש בדיקה" : "הושלם"),
                "hasAudio": (item["hasAudio"] as? Bool) ?? false,
                "cloudSynced": (item["cloudId"] as? String)?.isEmpty == false,
            ]
        }

        let rawDevices = (service.cloudLinkPayload["devices"] as? [[String: Any]]) ?? []
        let cloudDevices: [[String: Any]] = rawDevices.map { d in
            let kind = (d["kind"] as? String) ?? "desktop"
            let isSelf = (d["isSelf"] as? Bool) ?? false
            let online = (d["online"] as? Bool) ?? false
            let kindLabel = kind == "phone" ? "טלפון" : "מחשב"
            let stateLabel = isSelf ? "המכשיר הזה" : (online ? "מחובר כעת" : "לא מקוון")
            return [
                "id": (d["id"] as? String) ?? "",
                "name": (d["name"] as? String) ?? kindLabel,
                "kind": kind,
                "detailLine": "\(kindLabel) · \(stateLabel)",
                "canSend": !isSelf && online,
                "canRevoke": !isSelf,
            ]
        }

        let rawGuests = (service.cloudLinkPayload["hostedGuests"] as? [[String: Any]]) ?? []
        let hostedGuests: [[String: Any]] = rawGuests.compactMap { g in
            guard (g["active"] as? Bool) == true else { return nil }
            let ttl = (g["ttlKind"] as? String) ?? "3h"
            let ttlDesc = ttl == "permanent" ? "חיבור קבוע" : (ttl == "24h" ? "24 שעות" : "3 שעות")
            return [
                "sessionId": (g["sessionId"] as? String) ?? "",
                "guestDeviceName": (g["guestDeviceName"] as? String) ?? "מכשיר אורח",
                "expirySummary": ttlDesc,
            ]
        }

        var guestTargetOut: Any = NSNull()
        if let gt = service.cloudLinkPayload["guestTarget"] as? [String: Any],
           (gt["active"] as? Bool) == true {
            let ttl = (gt["ttlKind"] as? String) ?? "3h"
            let ttlDesc = ttl == "permanent" ? "חיבור קבוע" : (ttl == "24h" ? "24 שעות" : "3 שעות")
            guestTargetOut = [
                "active": true,
                "sessionId": (gt["sessionId"] as? String) ?? "",
                "hostDeviceId": (gt["hostDeviceId"] as? String) ?? "",
                "hostName": (gt["hostName"] as? String) ?? "מחשב יעד",
                "ttlKind": ttl,
                "hostOnline": (gt["hostOnline"] as? Bool) ?? true,
                "expirySummary": ttlDesc,
            ]
        }

        let shortcutsArr: [[String: Any]] = p.shortcuts.map { s in
            [
                "id": s.id,
                "label": s.label,
                "description": s.description,
                "gesture": s.gesture,
                "behavior": s.behavior,
                "enabled": s.enabled,
            ]
        }

        let holdGesture = p.shortcuts.first(where: { $0.enabled && $0.toolKind == "dictate" && $0.behavior == "hold" })?.gesture ?? "Ctrl+Option"
        let toggleGesture = p.shortcuts.first(where: { $0.enabled && $0.toolKind == "dictate" && $0.behavior == "toggle" })?.gesture ?? "Ctrl+Option+Space"

        let mics = MacAudioRecorder.listInputMicrophones().map { ["deviceId": $0.deviceId, "name": $0.name] }
        let mcpRoot = URL(fileURLWithPath: service.rootDir, isDirectory: true).standardizedFileURL
        let mcpPath = mcpRoot.appendingPathComponent("server/mcp.mjs").path
        let dataPath = URL(fileURLWithPath: service.dataDir, isDirectory: true).standardizedFileURL.path
        let bundledNode = mcpRoot.appendingPathComponent("runtime/node").path
        let node = [bundledNode, "/opt/homebrew/bin/node", "/usr/local/bin/node"].first {
            FileManager.default.isExecutableFile(atPath: $0)
        } ?? "node"
        let mcpName = MacDesktopProfile.isPreview ? "typebridge-preview" : "typebridge"
        let mcpConfig = ["mcpServers": [mcpName: [
            "command": node,
            "args": [mcpPath],
            "env": ["TYPEBRIDGE_MCP_PORT": String(service.port), "TYPEBRIDGE_DATA": dataPath],
        ] as [String: Any]]]
        let mcpData = try? JSONSerialization.data(withJSONObject: mcpConfig, options: [.prettyPrinted, .sortedKeys])
        let mcpJson = mcpData.flatMap { String(data: $0, encoding: .utf8) } ?? ""

        return [
            "version": version,
            "platform": "macos",
            "preview": MacDesktopProfile.isPreview,
            "update": [
                "available": service.updateAvailable,
                "latest": service.updateLatestVersion,
                "current": version,
                "installing": service.updateInstalling,
                "progress": service.updateProgress,
                "error": service.updateError,
            ],
            "status": service.statusText,
            "lastActivity": service.lastActivity,
            "paused": service.paused,
            "healthState": service.isDictating ? "Recording" : (service.paused ? "Paused" : (service.connected ? "Ready" : "Problem")),
            "isDictating": service.isDictating,
            "isMeetingRecording": service.isMeetingRecording,
            "isTranscribing": service.isTranscribing,
            "pendingRecordings": service.pendingRecordings,
            "retryingHistoryId": service.retryingHistoryId,
            "liveState": service.liveState,
            "canUndoPolish": !p.rawDraftText.isEmpty && p.rawDraftText != p.draftText,
            "playingHistoryId": service.playingHistoryId,
            "capturingShortcutId": capturingShortcutId,
            "capturingPresetShortcut": capturingPresetShortcut,
            "presetShortcutDraft": presetShortcutDraft,
            "startAtLogin": false,
            "mcpConfigJson": mcpJson,
            "preferences": [
                "selectedProviders": p.selectedProviders,
                "language": p.language,
                "mode": p.mode,
                "targetLanguage": p.targetLanguage,
                "fastChinese": p.fastChinese == true,
                "selectedMicrophoneId": p.selectedMicrophoneId,
                "selectedPresetId": p.selectedPresetId,
                "floatingBarMode": p.floatingBarMode,
                "voiceActivationEnabled": p.voiceActivationEnabled,
                "voiceWakePhrase": p.voiceWakePhrase,
                "voiceStopPhrase": p.voiceStopPhrase,
                "instantPaste": p.instantPaste,
                "autoDuckAudio": p.autoDuckAudio,
                "autoToneMatch": p.autoToneMatch,
                "voiceCommandOnSelection": p.voiceCommandOnSelection,
                "autoLearnEdits": p.autoLearnEdits,
                "cloudSyncEnabled": p.cloudSyncEnabled,
                "doubleTapCtrlToggle": p.doubleTapCtrlToggle,
                "casualStyle": p.casualStyle,
                "liveMode": p.liveMode,
                "liveLanguages": p.liveLanguages,
                "isCurrentLanguageLive": service.shouldUseLiveForLanguage(p.language),
                "pasteTargetMode": p.pasteTargetMode,
                "pasteTargetDeviceId": p.pasteTargetDeviceId,
                "pasteTargetLabel": p.pasteTargetLabel,
                "draftText": p.draftText,
                "shortcuts": shortcutsArr,
            ],
            "shortcutHints": [
                "holdGesture": holdGesture,
                "toggleGesture": toggleGesture,
                "voiceLabel": "הפעלה קולית",
                "primaryWake": p.voiceWakePhrase,
                "primaryStop": p.voiceStopPhrase,
            ],
            "microphones": mics,
            "providers": (service.statusPayload["providers"] as? [[String: Any]]) ?? [],
            "providerKeys": (service.statusPayload["providerKeys"] as? [String: Any]) ?? [:],
            "history": historyRows,
            "dictionary": service.dictionaryItems,
            "snippets": service.snippetItems,
            "presets": service.presetItems,
            "notes": service.noteItems,
            "meetings": service.meetingItems,
            "stats": service.statsPayload,
            "account": (service.statusPayload["account"] as? [String: Any]) ?? ["signedIn": false],
            "cloudStatus": (service.statusPayload["cloud"] as? [String: Any]) ?? ["configured": false],
            "cloudLink": [
                "enabled": (service.cloudLinkPayload["enabled"] as? Bool) ?? false,
                "connected": (service.cloudLinkPayload["connected"] as? Bool) ?? false,
                "devices": cloudDevices,
                "hostedGuests": hostedGuests,
                "guestTarget": guestTargetOut,
            ],
            "localDevices": [],
            "remoteRelayOnline": false,
            "qrInvite": [
                "dataUrl": qrDataUrl,
                "pairCode": qrPairCode,
                "hint": qrHint,
                "expiresAt": qrExpiresAt,
                "ttl": qrTtl,
            ],
            "lens": [
                "hasSnapshot": false,
                "targetSummary": "לכדו את החלון הפעיל ושאלו שאלה על מה שמופיע על המסך.",
                "question": (service.lastLensAnswer["question"] as? String) ?? "",
                "answer": (service.lastLensAnswer["answer"] as? String) ?? "",
            ],
        ]
    }

    public func pushSnapshot() {
        guard webReady else { return }
        postToWeb(["type": "snapshot", "data": buildSnapshot()])
    }

    private func postToWeb(_ obj: [String: Any]) {
        guard webReady,
              let jsonData = try? JSONSerialization.data(withJSONObject: obj),
              let jsonStr = String(data: jsonData, encoding: .utf8) else {
            return
        }
        webView.evaluateJavaScript("window.__tbDispatchFromHost && window.__tbDispatchFromHost(\(jsonStr));", completionHandler: nil)
    }

    private static func resolveWebDirectory(rootDir: String) -> String {
        let candidates = [
            (rootDir as NSString).appendingPathComponent("web"),
            Bundle.main.resourcePath.map { ($0 as NSString).appendingPathComponent("app/web") } ?? "",
            Bundle.main.resourcePath.map { ($0 as NSString).appendingPathComponent("web") } ?? "",
        ].filter { !$0.isEmpty }
        for c in candidates {
            let idx = (c as NSString).appendingPathComponent("index.html")
            if FileManager.default.fileExists(atPath: idx) {
                return c
            }
        }
        return (rootDir as NSString).appendingPathComponent("web")
    }
}
