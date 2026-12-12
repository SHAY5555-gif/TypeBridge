import AppKit
import ApplicationServices
import Carbon

enum WindowsAppPaste {
    static let bundleID = "com.microsoft.rdc.macos"
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "WindowsAppRemotePaste") }
    static let dispatched = InsertionResult(state: "uncertain", reason: "WINDOWS_APP_PASTE_DISPATCHED")
    private static let changed = InsertionResult(state: "blocked", reason: "FOCUS_CHANGED")

    private struct Session: Equatable {
        let number: CGWindowID
        let window: AXUIElement
        let surface: AXUIElement

        static func == (lhs: Session, rhs: Session) -> Bool {
            lhs.number == rhs.number && CFEqual(lhs.window, rhs.window) && CFEqual(lhs.surface, rhs.surface)
        }
    }

    private static func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
        return value
    }

    private static func element(_ source: AXUIElement, _ name: String) -> AXUIElement? {
        guard let value = attribute(source, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    private static func frontWindow(_ viewer: NSRunningApplication) -> CGWindowID? {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        let window = list?.first { ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == viewer.processIdentifier &&
            ($0[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 }
        return (window?[kCGWindowNumber as String] as? NSNumber)?.uint32Value
    }

    static func isSessionSurface(windowRole: String?, subrole: String?, modal: Bool?,
                                 focusRole: String?, childCount: Int?) -> Bool {
        windowRole == "AXWindow" && subrole == "AXStandardWindow" && modal == false &&
            focusRole == "AXScrollArea" && childCount == 0
    }

    private static func session(_ viewer: NSRunningApplication) -> Session? {
        guard viewer.bundleIdentifier == bundleID, !viewer.isTerminated,
              NSWorkspace.shared.frontmostApplication == viewer, !IsSecureEventInputEnabled() else { return nil }
        let app = AXUIElementCreateApplication(viewer.processIdentifier)
        guard let number = frontWindow(viewer), let window = element(app, kAXFocusedWindowAttribute),
              let focus = element(app, kAXFocusedUIElementAttribute), let parent = element(focus, kAXParentAttribute),
              CFEqual(parent, window), let children = attribute(focus, kAXChildrenAttribute) as? [AXUIElement],
              isSessionSurface(windowRole: attribute(window, kAXRoleAttribute) as? String,
                               subrole: attribute(window, kAXSubroleAttribute) as? String,
                               modal: attribute(window, kAXModalAttribute) as? Bool,
                               focusRole: attribute(focus, kAXRoleAttribute) as? String, childCount: children.count),
              NSWorkspace.shared.frontmostApplication == viewer else { return nil }
        return Session(number: number, window: window, surface: focus)
    }

    // Exercise the same ordering in native tests without staging text or synthesizing keyboard input.
    static func guardedShortcut(hasTarget: () -> Bool, ownsClipboard: () -> Bool, refresh: () -> Bool,
                                modifierDown: () -> Void, modifierUp: () -> Void, paste: () -> Void) -> InsertionResult {
        guard hasTarget(), ownsClipboard(), refresh(), hasTarget(), ownsClipboard() else { return changed }
        modifierDown()
        defer { modifierUp() }
        guard hasTarget(), ownsClipboard() else { return changed }
        paste()
        return dispatched
    }

    static func send(_ text: String, to viewer: NSRunningApplication) -> InsertionResult {
        guard AXIsProcessTrusted() else { return InsertionResult(state: "blocked", reason: "ACCESSIBILITY_PERMISSION_REQUIRED") }
        guard let original = session(viewer) else { return .manualPasteRequired }
        return send(text, to: viewer, original: original)
    }

    // Remember the session before recording or retrying a transcription. A later focus change
    // must not silently move that dictation to another session or to a local editor.
    static func recordingInserter() -> (String) -> InsertionResult {
        guard enabled else { return MacTextInserter.insertAtCurrentFocus }
        if let viewer = NSWorkspace.shared.frontmostApplication, viewer.bundleIdentifier == bundleID {
            let original = session(viewer)
            return { text in
                guard enabled else { return .manualPasteRequired }
                guard let original else { return .manualPasteRequired }
                guard session(viewer) == original else { return changed }
                return send(text, to: viewer, original: original)
            }
        }
        return { text in
            guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier != bundleID else { return changed }
            return MacTextInserter.insertAtCurrentFocus(text, allowViewer: false)
        }
    }

    private static func send(_ text: String, to viewer: NSRunningApplication, original: Session) -> InsertionResult {
        guard let executable = Bundle.main.executableURL, let source = CGEventSource(stateID: .hidSystemState),
              let ctrlDown = CGEvent(keyboardEventSource: source, virtualKey: 0x3B, keyDown: true),
              let ctrlUp = CGEvent(keyboardEventSource: source, virtualKey: 0x3B, keyDown: false),
              let vDown = CGEvent(keyboardEventSource: source, virtualKey: 0x09, keyDown: true),
              let vUp = CGEvent(keyboardEventSource: source, virtualKey: 0x09, keyDown: false) else {
            return InsertionResult(state: "blocked", reason: "WINDOW_REJECTED_INPUT")
        }
        let flags: CGEventFlags = [.maskControl, CGEventFlags(rawValue: 0x1), .maskNonCoalesced]
        ctrlDown.type = .flagsChanged
        ctrlUp.type = .flagsChanged
        ctrlDown.flags = flags
        vDown.flags = flags
        vUp.flags = flags
        ctrlUp.flags = .maskNonCoalesced
        let hasTarget = { session(viewer) == original }
        return MacTextInserter.withPasteboard(text, remote: true, hasFocus: hasTarget) { ownsClipboard in
            usleep(350_000)
            let result = guardedShortcut(hasTarget: hasTarget, ownsClipboard: ownsClipboard, refresh: {
                let helper = Process()
                helper.executableURL = executable
                helper.arguments = ["--bounce-focus", String(viewer.processIdentifier), String(original.number)]
                helper.standardInput = FileHandle.nullDevice
                helper.standardOutput = FileHandle.nullDevice
                helper.standardError = FileHandle.nullDevice
                do { try helper.run() } catch { return false }
                helper.waitUntilExit()
                return helper.terminationStatus == 0
            }, modifierDown: {
                ctrlDown.post(tap: .cghidEventTap)
                usleep(30_000)
            }, modifierUp: { ctrlUp.post(tap: .cghidEventTap) }, paste: {
                vDown.post(tap: .cghidEventTap)
                usleep(30_000)
                vUp.post(tap: .cghidEventTap)
                usleep(30_000)
            })
            if result == dispatched { usleep(1_200_000) }
            return result
        }
    }

    static func bounce(pid: pid_t, number: CGWindowID) -> Int32 {
        guard enabled, let bundle = Bundle.main.bundleIdentifier,
              NSRunningApplication(processIdentifier: getppid())?.bundleIdentifier == bundle,
              let viewer = NSRunningApplication(processIdentifier: pid),
              let original = session(viewer), original.number == number else { return 1 }
        let helper = NSApplication.shared
        helper.setActivationPolicy(.accessory)
        guard session(viewer) == original else { return 1 }
        helper.activate(ignoringOtherApps: true)
        RunLoop.main.run(until: Date().addingTimeInterval(0.25))
        // Yield if the user selected another application or switched sessions during the refresh.
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid(),
              !viewer.isTerminated, frontWindow(viewer) == number, viewer.activate(options: []) else { return 1 }
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))
        return session(viewer) == original ? 0 : 1
    }
}
