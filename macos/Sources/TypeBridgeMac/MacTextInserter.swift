import Foundation
import AppKit
import ApplicationServices
import Carbon

public enum MacTextInserter {
    private static var hasPromptedAccessibility = false

    public static func isAccessibilityTrusted(prompt: Bool = false) -> Bool {
        if prompt {
            let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
            let opts = [key: true] as CFDictionary
            return AXIsProcessTrustedWithOptions(opts)
        }
        return AXIsProcessTrusted()
    }

    public static func isPasswordOrSecureFieldFocused() -> Bool {
        if IsSecureEventInputEnabled() {
            return true
        }
        let systemWide = AXUIElementCreateSystemWide()
        var focusedRef: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(systemWide, kAXFocusedUIElementAttribute as CFString, &focusedRef)
        guard err == .success, let focused = focusedRef else {
            return false
        }
        let axEl = focused as! AXUIElement
        var roleRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(axEl, kAXRoleAttribute as CFString, &roleRef) == .success,
           let role = roleRef as? String {
            if role == "AXSecureTextField" {
                return true
            }
        }
        var subroleRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(axEl, kAXSubroleAttribute as CFString, &subroleRef) == .success,
           let subrole = subroleRef as? String {
            if subrole == "AXSecureTextField" {
                return true
            }
        }
        return false
    }

    public static func activeAppContext() -> [String: String] {
        guard let front = NSWorkspace.shared.frontmostApplication else {
            return ["appName": "macOS", "windowTitle": "", "selectedText": ""]
        }
        let appName = front.localizedName ?? "macOS"
        var windowTitle = ""
        if AXIsProcessTrusted() {
            let appEl = AXUIElementCreateApplication(front.processIdentifier)
            var winRef: CFTypeRef?
            if AXUIElementCopyAttributeValue(appEl, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
               let win = winRef {
                var titleRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(win as! AXUIElement, kAXTitleAttribute as CFString, &titleRef) == .success,
                   let title = titleRef as? String {
                    windowTitle = title
                }
            }
        }
        return ["appName": appName, "windowTitle": windowTitle, "selectedText": ""]
    }

    public static func insertAtCurrentFocus(_ text: String) -> InsertionResult {
        insertAtCurrentFocus(text, allowViewer: true)
    }

    static func insertAtCurrentFocus(_ text: String, allowViewer: Bool, allowed: () -> Bool = { true }) -> InsertionResult {
        guard allowed() else { return InsertionResult(state: "blocked", reason: "FOCUS_CHANGED") }
        guard let app = NSWorkspace.shared.frontmostApplication else {
            return InsertionResult(state: "blocked", reason: "NO_FOCUSED_TARGET")
        }
        return routeInsertion(text, bundleId: app.bundleIdentifier, secureFocus: isPasswordOrSecureFieldFocused,
                              windowsAppPaste: allowViewer && WindowsAppPaste.enabled ? { WindowsAppPaste.send($0, to: app) } : nil) {
            pasteIntoLocalEditor($0, originalApp: app, allowed: allowed)
        }
    }

    static func routeInsertion(_ text: String, bundleId: String?, secureFocus: () -> Bool,
                               windowsAppPaste: ((String) -> InsertionResult)? = nil,
                               pasteLocally: (String) -> InsertionResult) -> InsertionResult {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return InsertionResult(state: "blocked", reason: "INVALID_TEXT")
        }
        guard let id = bundleId?.lowercased(), !id.isEmpty else {
            return InsertionResult(state: "blocked", reason: "NO_FOCUSED_TARGET")
        }
        if secureFocus() {
            return InsertionResult(state: "blocked", reason: "PASSWORD_FIELD")
        }
        if id == WindowsAppPaste.bundleID, let windowsAppPaste { return windowsAppPaste(text) }
        if id.hasPrefix("com.microsoft.rdc") || id == "com.apple.screensharing" {
            return .manualPasteRequired
        }
        return pasteLocally(text)
    }

    private static func pasteIntoLocalEditor(_ text: String, originalApp: NSRunningApplication, allowed: () -> Bool) -> InsertionResult {
        if !isAccessibilityTrusted(prompt: false) {
            if !hasPromptedAccessibility {
                hasPromptedAccessibility = true
                _ = isAccessibilityTrusted(prompt: true)
            }
            return InsertionResult(state: "blocked", reason: "ACCESSIBILITY_PERMISSION_REQUIRED")
        }

        guard let source = CGEventSource(stateID: .combinedSessionState),
              let keyDown = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(0x09), keyDown: true),
              let keyUp = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(0x09), keyDown: false) else {
            return InsertionResult(state: "blocked", reason: "WINDOW_REJECTED_INPUT")
        }

        func hasOriginalFocus() -> Bool {
            NSWorkspace.shared.frontmostApplication == originalApp && !originalApp.isTerminated && allowed()
        }

        return withPasteboard(text, remote: false, hasFocus: hasOriginalFocus) { ownsClipboard in
            usleep(20_000)
            keyDown.flags = .maskCommand
            keyUp.flags = .maskCommand
            guard hasOriginalFocus() else { return InsertionResult(state: "blocked", reason: "FOCUS_CHANGED") }
            guard ownsClipboard() else { return InsertionResult(state: "blocked", reason: "CLIPBOARD_CHANGED") }
            keyDown.post(tap: .cghidEventTap)
            usleep(18_000)
            keyUp.post(tap: .cghidEventTap)
            usleep(130_000)
            return InsertionResult(state: "inserted")
        }
    }

    private static let pasteboardLock = NSLock()

    /// Old clipboard type names that macOS derives from a modern type and may fail to supply.
    static func isLegacyAliasType(_ raw: String) -> Bool {
        let prefixes = ["com.apple.traditional-mac-", "dyn.", "CorePasteboardFlavorType", "NeXT "]
        return prefixes.contains { raw.hasPrefix($0) } || raw == "NSStringPboardType"
    }

    static func withPasteboard(_ text: String, remote: Bool, hasFocus: () -> Bool, pasteboard: NSPasteboard = .general,
                               deliver: (() -> Bool) -> InsertionResult) -> InsertionResult {
        guard pasteboardLock.try() else { return InsertionResult(state: "blocked", reason: "PASTE_IN_PROGRESS") }
        defer { pasteboardLock.unlock() }
        func onMain<T>(_ work: () -> T) -> T { Thread.isMainThread ? work() : DispatchQueue.main.sync(execute: work) }
        var previousItems: [NSPasteboardItem] = []
        var stagedCount: Int?
        defer {
            if let stagedCount {
                onMain {
                    let pb = pasteboard
                    guard pb.changeCount == stagedCount else { return }
                    let cleared = pb.clearContents()
                    if !previousItems.isEmpty && pb.changeCount == cleared { pb.writeObjects(previousItems) }
                }
            }
        }
        let failure: InsertionResult? = onMain {
            guard hasFocus() else { return InsertionResult(state: "blocked", reason: "FOCUS_CHANGED") }
            let pb = pasteboard
            let previousCount = pb.changeCount
            // An aborted local paste must not reduce an image, file list or rich text to a string.
            let items = pb.pasteboardItems ?? []
            guard !items.isEmpty || (pb.types ?? []).isEmpty else {
                return InsertionResult(state: "blocked", reason: "CLIPBOARD_UNAVAILABLE")
            }
            for item in items {
                let copy = NSPasteboardItem()
                for type in item.types {
                    guard let data = item.data(forType: type) else {
                        // macOS lists old aliases of a real type that it cannot supply.
                        // The real type is copied, so the alias is not needed.
                        if isLegacyAliasType(type.rawValue) { continue }
                        return InsertionResult(state: "blocked", reason: "CLIPBOARD_UNAVAILABLE")
                    }
                    guard copy.setData(data, forType: type) else {
                        return InsertionResult(state: "blocked", reason: "CLIPBOARD_UNAVAILABLE")
                    }
                }
                guard !copy.types.isEmpty else {
                    return InsertionResult(state: "blocked", reason: "CLIPBOARD_UNAVAILABLE")
                }
                previousItems.append(copy)
            }
            guard pb.changeCount == previousCount else { return InsertionResult(state: "blocked", reason: "CLIPBOARD_CHANGED") }
            guard hasFocus() else { return InsertionResult(state: "blocked", reason: "FOCUS_CHANGED") }
            let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
            let generated = NSPasteboard.PasteboardType("org.nspasteboard.AutoGeneratedType")
            // Windows App forwards ordinary clipboard text when the viewer regains focus.
            let owned = pb.declareTypes(remote ? [.string] : [.string, transient, generated], owner: nil)
            stagedCount = owned
            guard pb.changeCount == owned, remote || pb.setData(Data(), forType: transient),
                  pb.changeCount == owned, remote || pb.setData(Data(), forType: generated),
                  pb.changeCount == owned, pb.setString(text, forType: .string) else {
                return InsertionResult(state: "blocked", reason: "CLIPBOARD_UNAVAILABLE")
            }
            return nil
        }
        if let failure { return failure }

        return deliver { pasteboard.changeCount == stagedCount }
    }
}
