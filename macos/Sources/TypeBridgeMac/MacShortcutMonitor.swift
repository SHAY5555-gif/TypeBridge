import Foundation
import AppKit

public struct ParsedMacGesture: Equatable, Hashable {
    public let ctrl: Bool
    public let option: Bool
    public let shift: Bool
    public let cmd: Bool
    /// The Fn (Globe) key. It is only usable without an ordinary key.
    public let fn: Bool
    public let keyCode: UInt16?
    /// Two quick taps of a single modifier, written as "Fn x2".
    public let doubleTap: Bool

    public init(
        ctrl: Bool,
        option: Bool,
        shift: Bool,
        cmd: Bool,
        keyCode: UInt16?,
        fn: Bool = false,
        doubleTap: Bool = false
    ) {
        self.ctrl = ctrl
        self.option = option
        self.shift = shift
        self.cmd = cmd
        self.fn = fn
        self.keyCode = keyCode
        self.doubleTap = doubleTap
    }

    public var modifierCount: Int {
        return (ctrl ? 1 : 0) + (option ? 1 : 0) + (shift ? 1 : 0) + (cmd ? 1 : 0) + (fn ? 1 : 0)
    }

    public var isModifierOnly: Bool {
        return keyCode == nil && modifierCount > 0
    }

    /// True when both gestures use exactly the same modifier keys.
    public func sameModifiers(_ other: ParsedMacGesture) -> Bool {
        return ctrl == other.ctrl && option == other.option && shift == other.shift
            && cmd == other.cmd && fn == other.fn
    }

    func union(_ other: ParsedMacGesture) -> ParsedMacGesture {
        return ParsedMacGesture(
            ctrl: ctrl || other.ctrl,
            option: option || other.option,
            shift: shift || other.shift,
            cmd: cmd || other.cmd,
            keyCode: nil,
            fn: fn || other.fn
        )
    }

    func withDoubleTap() -> ParsedMacGesture {
        return ParsedMacGesture(ctrl: ctrl, option: option, shift: shift, cmd: cmd, keyCode: nil, fn: fn, doubleTap: true)
    }

    public var isValid: Bool {
        if let kc = keyCode {
            if fn || doubleTap { return false }
            if ctrl || option || shift || cmd { return true }
            return Self.standaloneFunctionKeyCodes.contains(kc)
        }
        // A double tap uses exactly one modifier, such as "Fn x2" or "Ctrl x2".
        if doubleTap { return modifierCount == 1 }
        // Fn alone is safe because it is rarely part of other shortcuts. A lone
        // Ctrl, Option, Shift or Cmd would fire inside every ordinary shortcut.
        if fn { return true }
        return modifierCount >= 2
    }

    private static let keyNameToCode: [String: UInt16] = [
        "space": 49,
        "return": 36, "enter": 36,
        "tab": 48,
        "escape": 53, "esc": 53,
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29,
        "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46,
        "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
        "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    ]

    private static let codeToKeyName: [UInt16: String] = {
        var rev: [UInt16: String] = [
            49: "Space", 36: "Enter", 48: "Tab", 53: "Esc",
            122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6",
            98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11", 111: "F12",
        ]
        for (name, code) in keyNameToCode where name.count == 1 {
            rev[code] = name.uppercased()
        }
        return rev
    }()

    private static let standaloneFunctionKeyCodes: Set<UInt16> = [
        122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111,
    ]

    public static func parse(_ raw: String) -> ParsedMacGesture? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        var doubleTap = false
        for suffix in [" x2", "\u{00D7}2", "x2"] where text.hasSuffix(suffix) {
            text = String(text.dropLast(suffix.count))
            doubleTap = true
            break
        }
        let parts = text
            .split(separator: "+")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        if parts.isEmpty { return nil }

        var ctrl = false
        var option = false
        var shift = false
        var cmd = false
        var fn = false
        var keyCode: UInt16?

        for part in parts {
            switch part {
            case "ctrl", "control":
                ctrl = true
            case "alt", "opt", "option":
                option = true
            case "shift":
                shift = true
            case "cmd", "command", "win", "windows", "super", "meta":
                cmd = true
            case "fn", "globe", "function":
                fn = true
            default:
                guard keyCode == nil, let mapped = keyNameToCode[part] else {
                    return nil
                }
                keyCode = mapped
            }
        }

        let g = ParsedMacGesture(ctrl: ctrl, option: option, shift: shift, cmd: cmd, keyCode: keyCode, fn: fn, doubleTap: doubleTap)
        return g.isValid ? g : nil
    }

    public static func normalize(_ raw: String) -> String {
        guard let g = parse(raw) else { return "" }
        return g.canonicalString
    }

    public var canonicalString: String {
        var tokens: [String] = []
        if fn { tokens.append("Fn") }
        if ctrl { tokens.append("Ctrl") }
        if option { tokens.append("Option") }
        if shift { tokens.append("Shift") }
        if cmd { tokens.append("Cmd") }
        if let kc = keyCode, let label = Self.codeToKeyName[kc] {
            tokens.append(label)
        }
        let joined = tokens.joined(separator: "+")
        return doubleTap ? joined + " x2" : joined
    }
}

public final class MacShortcutMonitor {
    public var bindings: [ShortcutBindingPref] = []
    public var enableDoubleTapCtrl: Bool = true
    public var isRecordingActive: Bool = false
    public var isHandsFreeActive: Bool = false

    public var onHoldStarted: ((ShortcutBindingPref) -> Void)?
    public var onHoldReleased: ((ShortcutBindingPref) -> Void)?
    public var onToggleTriggered: ((ShortcutBindingPref) -> Void)?
    public var onInstantTriggered: ((ShortcutBindingPref) -> Void)?
    public var onCancelRequested: (() -> Void)?

    /// Longest press that still counts as a tap.
    static let tapMaxDuration: TimeInterval = 0.35
    /// Longest gap between the two taps of a double tap.
    static let doubleTapWindow: TimeInterval = 0.36
    /// A hold on a single key (Fn) starts only after this delay, so a quick
    /// tap or Fn used with another key does not start a recording.
    static let soloHoldDelay: TimeInterval = 0.18

    private static let fnKeyCode: UInt16 = 63

    private var globalMonitor: Any?
    private var localMonitor: Any?
    private var activeHoldBinding: ShortcutBindingPref?
    private var lastBareCtrlUpTime: TimeInterval = 0
    private var ctrlTapCandidate = false
    private var captureCallback: ((String) -> Void)?
    private var captureCancelCallback: (() -> Void)?

    // Modifier keys currently down, including Fn.
    private var fnDown = false
    private var currentModifiers = ParsedMacGesture(ctrl: false, option: false, shift: false, cmd: false, keyCode: nil)
    // Every modifier pressed since the first one went down, and whether an ordinary key was pressed meanwhile.
    private var pressPeak: ParsedMacGesture?
    private var pressStart: TimeInterval = 0
    private var pressSawKey = false
    private var lastTap: (gesture: ParsedMacGesture, time: TimeInterval)?
    private var pendingHold: DispatchWorkItem?
    private var captureLastTap: (gesture: ParsedMacGesture, time: TimeInterval)?
    private var capturePending: DispatchWorkItem?

    public init() {}

    public func start() {
        stop()
        if !MacDesktopProfile.isPreview {
            globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .keyUp, .flagsChanged]) { [weak self] event in
                _ = self?.processEvent(event)
            }
        }
        localMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp, .flagsChanged]) { [weak self] event in
            let swallow = self?.processEvent(event) ?? false
            return swallow ? nil : event
        }
    }

    public func stop() {
        if let gm = globalMonitor {
            NSEvent.removeMonitor(gm)
            globalMonitor = nil
        }
        if let lm = localMonitor {
            NSEvent.removeMonitor(lm)
            localMonitor = nil
        }
        pendingHold?.cancel()
        pendingHold = nil
    }

    var hasActiveHold: Bool { activeHoldBinding != nil }

    // A local event monitor cannot see key releases outside Preview.
    func resetLocalInput() {
        pendingHold?.cancel()
        pendingHold = nil
        fnDown = false
        currentModifiers = ParsedMacGesture(ctrl: false, option: false, shift: false, cmd: false, keyCode: nil)
        lastBareCtrlUpTime = 0
        ctrlTapCandidate = false
        pressPeak = nil
        pressSawKey = false
        lastTap = nil
        let held = activeHoldBinding
        activeHoldBinding = nil
        let cancelled = captureCancelCallback
        cancelCapture()
        cancelled?()
        if let held { onHoldReleased?(held) }
    }

    public func beginCapture(onCaptured: @escaping (String) -> Void, onCancelled: @escaping () -> Void) {
        resetCaptureState()
        captureCallback = onCaptured
        captureCancelCallback = onCancelled
    }

    public func cancelCapture() {
        captureCallback = nil
        captureCancelCallback = nil
        resetCaptureState()
    }

    private func resetCaptureState() {
        capturePending?.cancel()
        capturePending = nil
        captureLastTap = nil
    }

    private func completeCapture(_ gesture: ParsedMacGesture) {
        guard let cap = captureCallback else { return }
        cancelCapture()
        cap(gesture.canonicalString)
    }

    @discardableResult
    public func processEvent(_ event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let ctrl = flags.contains(.control)
        let opt = flags.contains(.option)
        let shift = flags.contains(.shift)
        let cmd = flags.contains(.command)
        let time = event.timestamp

        // Fn is tracked from its own key events: arrow and function keys also carry the Fn flag.
        var released: (gesture: ParsedMacGesture, duration: TimeInterval)?
        if event.type == .flagsChanged {
            if event.keyCode == Self.fnKeyCode {
                fnDown = flags.contains(.function)
            } else if !flags.contains(.function) {
                fnDown = false
            }
            currentModifiers = ParsedMacGesture(ctrl: ctrl, option: opt, shift: shift, cmd: cmd, keyCode: nil, fn: fnDown)
            if currentModifiers.modifierCount > 0 {
                if let peak = pressPeak {
                    pressPeak = peak.union(currentModifiers)
                } else {
                    pressPeak = currentModifiers
                    pressStart = time
                    pressSawKey = false
                }
            } else if let peak = pressPeak {
                pressPeak = nil
                if !pressSawKey { released = (peak, time - pressStart) }
                pressSawKey = false
            }
        } else if event.type == .keyDown, pressPeak != nil {
            pressSawKey = true
        }

        if let cap = captureCallback {
            if event.type == .keyDown {
                resetCaptureState()
                if event.keyCode == 53 && !shift && !ctrl && !opt && !cmd {
                    let cancelCb = captureCancelCallback
                    cancelCapture()
                    cancelCb?()
                    return true
                }
                let g = ParsedMacGesture(ctrl: ctrl, option: opt, shift: shift, cmd: cmd, keyCode: event.keyCode)
                if g.isValid {
                    cancelCapture()
                    cap(g.canonicalString)
                    return true
                }
            }
            if let tap = released {
                captureModifierRelease(tap.gesture, time: time)
            }
            return false
        }

        if event.type == .flagsChanged {
            // Double-tap bare Control check (the Studio switch), unless a recorded "Ctrl x2" shortcut owns it.
            if enableDoubleTapCtrl && !hasDoubleTapBinding(ParsedMacGesture(ctrl: true, option: false, shift: false, cmd: false, keyCode: nil)) {
                let isCtrlKey = (event.keyCode == 59 || event.keyCode == 62)
                if isCtrlKey {
                    if ctrl && !opt && !shift && !cmd {
                        ctrlTapCandidate = true
                    } else if !ctrl && ctrlTapCandidate {
                        ctrlTapCandidate = false
                        let now = ProcessInfo.processInfo.systemUptime
                        if now - lastBareCtrlUpTime <= 0.36 {
                            lastBareCtrlUpTime = 0
                            let synthetic = ShortcutBindingPref(
                                id: "double_ctrl",
                                label: "Double Ctrl",
                                description: "",
                                gesture: "Ctrl x2",
                                behavior: "toggle",
                                enabled: true,
                                toolKind: "dictate"
                            )
                            onToggleTriggered?(synthetic)
                            return false
                        } else {
                            lastBareCtrlUpTime = now
                        }
                    } else {
                        ctrlTapCandidate = false
                    }
                } else {
                    ctrlTapCandidate = false
                }
            }

            if let held = activeHoldBinding, let parsed = ParsedMacGesture.parse(held.gesture), parsed.isModifierOnly {
                let stillHeld = (!parsed.ctrl || ctrl)
                    && (!parsed.option || opt)
                    && (!parsed.shift || shift)
                    && (!parsed.cmd || cmd)
                    && (!parsed.fn || fnDown)
                if !stillHeld {
                    activeHoldBinding = nil
                    onHoldReleased?(held)
                }
                return false
            }

            if let tap = released {
                pendingHold?.cancel()
                pendingHold = nil
                if handleModifierTap(tap.gesture, duration: tap.duration, time: time) {
                    return false
                }
            }

            if !isRecordingActive && currentModifiers.modifierCount > 0 {
                for b in bindings where b.enabled && b.behavior == "hold" {
                    guard let parsed = ParsedMacGesture.parse(b.gesture),
                          parsed.isModifierOnly, !parsed.doubleTap,
                          parsed.sameModifiers(currentModifiers) else { continue }
                    if parsed.modifierCount == 1 {
                        scheduleSoloHold(b, gesture: parsed)
                    } else {
                        pendingHold?.cancel()
                        pendingHold = nil
                        activeHoldBinding = b
                        onHoldStarted?(b)
                    }
                    return false
                }
            }
            pendingHold?.cancel()
            pendingHold = nil
            return false
        }

        if event.type == .keyDown {
            ctrlTapCandidate = false
            lastTap = nil
            pendingHold?.cancel()
            pendingHold = nil
            if event.isARepeat {
                return false
            }

            // A key pressed while Fn is held means Fn is in use for something else
            // (Fn+Delete, Fn+arrows): drop the recording the Fn hold started.
            if let held = activeHoldBinding, let parsed = ParsedMacGesture.parse(held.gesture),
               parsed.isModifierOnly, parsed.fn {
                activeHoldBinding = nil
                onCancelRequested?()
                return false
            }

            // Escape handling during active recording
            if isRecordingActive && event.keyCode == 53 {
                if !isHandsFreeActive || shift {
                    activeHoldBinding = nil
                    onCancelRequested?()
                    return true
                }
                return false
            }

            let current = ParsedMacGesture(ctrl: ctrl, option: opt, shift: shift, cmd: cmd, keyCode: event.keyCode)
            for b in bindings where b.enabled {
                guard let parsed = ParsedMacGesture.parse(b.gesture), parsed == current else { continue }
                switch b.behavior {
                case "instant":
                    onInstantTriggered?(b)
                    return true
                case "hold":
                    if !isRecordingActive {
                        activeHoldBinding = b
                        onHoldStarted?(b)
                    }
                    return true
                default:
                    onToggleTriggered?(b)
                    return true
                }
            }
        }

        if event.type == .keyUp {
            if let held = activeHoldBinding,
               let parsed = ParsedMacGesture.parse(held.gesture),
               let kc = parsed.keyCode,
               event.keyCode == kc {
                activeHoldBinding = nil
                onHoldReleased?(held)
                return true
            }
        }

        return false
    }

    private func hasDoubleTapBinding(_ modifiers: ParsedMacGesture) -> Bool {
        return doubleTapBinding(for: modifiers) != nil
    }

    private func doubleTapBinding(for modifiers: ParsedMacGesture) -> ShortcutBindingPref? {
        return bindings.first { b in
            guard b.enabled, let parsed = ParsedMacGesture.parse(b.gesture) else { return false }
            return parsed.doubleTap && parsed.sameModifiers(modifiers)
        }
    }

    private func scheduleSoloHold(_ binding: ShortcutBindingPref, gesture: ParsedMacGesture) {
        pendingHold?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.pendingHold = nil
            guard !self.isRecordingActive, self.activeHoldBinding == nil, !self.pressSawKey,
                  gesture.sameModifiers(self.currentModifiers) else { return }
            self.activeHoldBinding = binding
            self.onHoldStarted?(binding)
        }
        pendingHold = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.soloHoldDelay, execute: work)
    }

    /// Modifier keys pressed and let go with no ordinary key in between.
    /// Returns true when the tap triggered a shortcut.
    private func handleModifierTap(_ gesture: ParsedMacGesture, duration: TimeInterval, time: TimeInterval) -> Bool {
        // A modifier-only shortcut set to "press to start and stop" fires when its keys are let go.
        for b in bindings where b.enabled && b.behavior != "hold" {
            guard let parsed = ParsedMacGesture.parse(b.gesture), parsed.isModifierOnly,
                  !parsed.doubleTap, parsed.sameModifiers(gesture) else { continue }
            lastTap = nil
            if b.behavior == "instant" {
                onInstantTriggered?(b)
            } else {
                onToggleTriggered?(b)
            }
            return true
        }

        guard gesture.modifierCount == 1, duration <= Self.tapMaxDuration,
              let binding = doubleTapBinding(for: gesture) else {
            lastTap = nil
            return false
        }
        if isRecordingActive {
            lastTap = nil
            // One tap ends a hands-free recording; a held recording ends when its keys are let go.
            guard isHandsFreeActive else { return false }
            onToggleTriggered?(binding)
            return true
        }
        if let last = lastTap, last.gesture.sameModifiers(gesture), time - last.time <= Self.doubleTapWindow {
            lastTap = nil
            onToggleTriggered?(binding)
            return true
        }
        lastTap = (gesture, time)
        return false
    }

    /// While recording a new shortcut: modifier keys let go with no ordinary key.
    private func captureModifierRelease(_ gesture: ParsedMacGesture, time: TimeInterval) {
        capturePending?.cancel()
        capturePending = nil
        guard gesture.modifierCount == 1 else {
            captureLastTap = nil
            if gesture.isValid { completeCapture(gesture) }
            return
        }
        if let last = captureLastTap, last.gesture.sameModifiers(gesture), time - last.time <= Self.doubleTapWindow {
            completeCapture(gesture.withDoubleTap())
            return
        }
        captureLastTap = (gesture, time)
        // Fn alone is a valid shortcut once no second tap follows. A lone Ctrl,
        // Option, Shift or Cmd only counts as a double tap, so keep listening.
        guard gesture.isValid else { return }
        let work = DispatchWorkItem { [weak self] in
            self?.capturePending = nil
            self?.completeCapture(gesture)
        }
        capturePending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.doubleTapWindow + 0.05, execute: work)
    }
}
