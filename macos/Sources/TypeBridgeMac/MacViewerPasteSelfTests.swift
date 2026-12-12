import Foundation

enum MacViewerPasteSelfTests {
    private static let draft = "Synthetic א\r\nsecond line"

    static func failures() -> [String] {
        var failures: [String] = []
        let manual = InsertionResult(state: "blocked", reason: "REMOTE_SESSION_MANUAL_PASTE_REQUIRED")
        let inserted = InsertionResult(state: "inserted")
        let originalBoard = [["text": Data([1]), "rtf": Data([2])], ["file-url": Data([3])], ["png": Data([4])]]

        func checkRoute(_ name: String, _ bundleId: String?, _ expected: InsertionResult,
                        secure: Bool = false, text: String = draft, expectLocal: Bool = false) {
            var board = originalBoard
            var changes = 0
            var input: [String] = []
            let receipt = MacTextInserter.routeInsertion(text, bundleId: bundleId, secureFocus: { secure }) { payload in
                changes += 1
                board = [["text": Data(payload.utf8)]]
                input.append(payload)
                return inserted
            }
            if receipt != expected || changes != (expectLocal ? 1 : 0) || input != (expectLocal ? [text] : []) ||
                (!expectLocal && board != originalBoard) {
                failures.append("Paste routing: " + name)
            }
        }

        checkRoute("no identified app", nil, InsertionResult(state: "blocked", reason: "NO_FOCUSED_TARGET"))
        checkRoute("empty draft", "com.apple.ScreenSharing", InsertionResult(state: "blocked", reason: "INVALID_TEXT"), text: " \n")
        checkRoute("secure viewer field", "com.microsoft.rdc.macos", InsertionResult(state: "blocked", reason: "PASSWORD_FIELD"), secure: true)
        var prefs = MacPreferences()
        let raw = "Synthetic unedited transcript"
        if !prefs.retainTranscription(output: draft, transcript: raw) { failures.append("Dictation draft not retained") }
        checkRoute("Windows App dictation", "com.microsoft.rdc.macos", manual, text: prefs.draftText)
        checkRoute("Screen Sharing incoming job", "com.apple.ScreenSharing", manual, text: "different incoming text")
        if prefs.retainTranscription(output: "", transcript: "") { failures.append("Empty output replaced the draft") }
        do {
            let saved = try JSONDecoder().decode(MacPreferences.self, from: JSONEncoder().encode(prefs))
            if saved.draftText != draft || saved.rawDraftText != raw { failures.append("Draft or original unavailable after fallback") }
        } catch { failures.append("Saved draft unreadable after fallback") }
        checkRoute("local editor", "com.apple.TextEdit", inserted, expectLocal: true)

        for (id, secure, expected) in [
            ("com.microsoft.rdc.macos", false, WindowsAppPaste.dispatched),
            ("com.apple.ScreenSharing", false, manual),
            ("com.microsoft.rdc.other", false, manual),
            ("com.microsoft.rdc.macos", true, InsertionResult(state: "blocked", reason: "PASSWORD_FIELD"))
        ] {
            let actual = MacTextInserter.routeInsertion(draft, bundleId: id, secureFocus: { secure },
                windowsAppPaste: { _ in WindowsAppPaste.dispatched }, pasteLocally: { _ in inserted })
            if actual != expected { failures.append("Windows App preference incorrectly routed " + id) }
        }
        if !WindowsAppPaste.isSessionSurface(windowRole: "AXWindow", subrole: "AXStandardWindow", modal: false,
                                             focusRole: "AXScrollArea", childCount: 0) ||
            WindowsAppPaste.isSessionSurface(windowRole: "AXWindow", subrole: "AXStandardWindow", modal: false,
                                             focusRole: "AXTextField", childCount: 0) ||
            WindowsAppPaste.isSessionSurface(windowRole: "AXWindow", subrole: "AXStandardWindow", modal: true,
                                             focusRole: "AXScrollArea", childCount: 0) ||
            WindowsAppPaste.isSessionSurface(windowRole: "AXWindow", subrole: "AXStandardWindow", modal: false,
                                             focusRole: "AXScrollArea", childCount: 1) {
            failures.append("Windows App session surface classification")
        }
        for failurePoint in ["none", "initial", "helper", "return", "modifier", "clipboard"] {
            var focused = failurePoint != "initial"
            var owned = true
            var events: [String] = []
            let result = WindowsAppPaste.guardedShortcut(hasTarget: { focused }, ownsClipboard: { owned }, refresh: {
                events.append("refresh")
                if failurePoint == "return" { focused = false }
                return failurePoint != "helper"
            }, modifierDown: {
                events.append("down")
                if failurePoint == "modifier" { focused = false }
                if failurePoint == "clipboard" { owned = false }
            }, modifierUp: { events.append("up") }, paste: { events.append("paste") })
            let expectedEvents: [String]
            switch failurePoint {
            case "initial": expectedEvents = []
            case "helper", "return": expectedEvents = ["refresh"]
            case "modifier", "clipboard": expectedEvents = ["refresh", "down", "up"]
            default: expectedEvents = ["refresh", "down", "paste", "up"]
            }
            if events != expectedEvents || (failurePoint == "none" ? result != WindowsAppPaste.dispatched : result.state != "blocked") {
                failures.append("Windows App guarded dispatch: " + failurePoint)
            }
        }

        let unconfirmed = InsertionResult(state: "uncertain", reason: manual.reason)
        if !manual.failureMessage().contains("״העתק״") || !manual.failureMessage().contains("ידנית") ||
            !manual.failureMessage(incoming: true).contains("במכשיר השולח") ||
            !unconfirmed.failureMessage().contains("בדקו") || !unconfirmed.failureMessage(incoming: true).contains("בדקו") {
            failures.append("Manual Copy guidance must identify the draft owner; an ambiguous receipt asks to check the target")
        }

        func http(_ status: Int, _ reason: String, domain: String = "TypeBridgeHTTP") -> NSError {
            NSError(domain: domain, code: status, userInfo: [NSLocalizedDescriptionKey: reason])
        }
        for error in [http(400, "INVALID_TEXT"), http(413, "REQUEST_TOO_LARGE")] {
            let message = MacBridgeService.pairedSendFailureMessage(error)
            if !message.contains("לא נשלח") || !message.contains("קצרו") {
                failures.append("Text validation must explain how to correct the draft")
            }
        }
        let disconnected = MacBridgeService.pairedSendFailureMessage(http(503, "DESKTOP_NOT_CONNECTED"))
        if !disconnected.contains(MacBridgeService.explain("DESKTOP_NOT_CONNECTED")) || !disconnected.contains(unconfirmed.failureMessage()) {
            failures.append("A queue rejection after a fast send must retain the cause and possible delivery")
        }
        for error in [URLError(.networkConnectionLost) as NSError, http(503, "DELIVERY_RELAY_UNAVAILABLE"), http(500, "INVALID_TEXT"),
                      http(400, "HTTP_400"), http(400, "INVALID_TEXT", domain: NSURLErrorDomain)] {
            if MacBridgeService.pairedSendFailureMessage(error) != unconfirmed.failureMessage() {
                failures.append("Transport loss or an unknown status/reason must remain unconfirmed")
            }
        }

        // Exercise the same state/reason pair used by the desktop ack and both Studio send actions.
        let clipboardOnly = ["state": "blocked", "reason": "CLIPBOARD_ONLY"]
        if !InsertionResult(delivery: clipboardOnly).failureMessage().contains("ללוח במכשיר היעד") {
            failures.append("Clipboard-only feedback must identify the target clipboard")
        }
        let responses: [[String: Any]] = [["state": manual.state, "reason": manual.reason], clipboardOnly,
                                          ["state": "uncertain", "reason": manual.reason], [:], ["state": "unknown"]]
        for response in responses {
            let receipt = InsertionResult(delivery: response)
            do {
                try receipt.requireAcceptedSend()
                failures.append("Unconfirmed or blocked send reported as sent")
            } catch {
                if error.localizedDescription != receipt.failureMessage() { failures.append("Studio send feedback lost the receipt") }
            }
        }
        if InsertionResult(delivery: responses[0]) != manual || InsertionResult(delivery: [:]).state != "uncertain" {
            failures.append("Manual or missing delivery receipt was relabeled")
        }
        for state in ["inserted", "claimed", "queued"] {
            let receipt = InsertionResult(delivery: ["state": state])
            do { try receipt.requireAcceptedSend() } catch { failures.append("Acknowledged paired send rejected: " + state) }
            if receipt.state != state { failures.append("Paired send changed state: " + state) }
        }
        return failures
    }
}
