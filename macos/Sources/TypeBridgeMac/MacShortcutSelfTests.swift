import Foundation
import AppKit

/// Drives MacShortcutMonitor with synthetic key events: Fn hold, Fn double tap,
/// Fn used with another key, modifier-only toggles and shortcut capture.
enum MacShortcutSelfTests {
    private static let fnKey: UInt16 = 63
    private static let leftCtrl: UInt16 = 59
    private static let leftOption: UInt16 = 58
    private static let forwardDelete: UInt16 = 117

    private final class Counts {
        var holdStarted = 0
        var holdReleased = 0
        var toggles: [String] = []
        var cancels = 0
    }

    static func failures() -> [String] {
        var failures: [String] = []

        let cases: [(String, String)] = [
            ("fn", "Fn"),
            ("Globe", "Fn"),
            ("Fn x2", "Fn x2"),
            ("ctrl x2", "Ctrl x2"),
            ("fn+ctrl", "Fn+Ctrl"),
            ("ctrl", ""),
            ("fn+f8", ""),
            ("ctrl+option x2", ""),
            ("ctrl+option", "Ctrl+Option"),
        ]
        for (raw, expected) in cases where ParsedMacGesture.normalize(raw) != expected {
            failures.append("Shortcut normalization of \"\(raw)\" failed")
        }

        guard flags([], keyCode: fnKey, at: 1) != nil else {
            return failures + ["Could not create synthetic key events for shortcut tests"]
        }

        // Fn x2 starts a hands-free recording and does not also start the Fn hold.
        do {
            let (monitor, counts) = makeMonitor()
            tapFn(monitor, at: 100)
            tapFn(monitor, at: 100.2)
            spin(0.3)
            if counts.toggles != ["fn_double"] || counts.holdStarted != 0 {
                failures.append("Double tap on Fn did not start a single toggle recording")
            }
        }

        // Preview may lose focus before the key-up event or the hold timer.
        do {
            let (monitor, counts) = makeMonitor()
            monitor.processEvent(flags(.function, keyCode: fnKey, at: 180)!)
            monitor.resetLocalInput()
            spin(0.25)
            if counts.holdStarted != 0 { failures.append("Deferred hold survived deactivation") }
            monitor.processEvent(flags(.function, keyCode: fnKey, at: 181)!)
            spin(0.25)
            monitor.resetLocalInput()
            monitor.resetLocalInput()
            if counts.holdStarted != 1 || counts.holdReleased != 1 || monitor.hasActiveHold {
                failures.append("Local hold was not released exactly once")
            }
            monitor.isRecordingActive = true
            monitor.isHandsFreeActive = true
            monitor.resetLocalInput()
            if counts.cancels != 0 || counts.holdReleased != 1 {
                failures.append("Window deactivation affected a hands-free recording")
            }
        }

        // Holding Fn records until it is let go.
        do {
            let (monitor, counts) = makeMonitor()
            monitor.processEvent(flags(.function, keyCode: fnKey, at: 200)!)
            spin(0.3)
            monitor.processEvent(flags([], keyCode: fnKey, at: 201)!)
            if counts.holdStarted != 1 || counts.holdReleased != 1 || !counts.toggles.isEmpty {
                failures.append("Holding Fn did not start and stop a recording")
            }
        }

        // Fn used with another key (Fn+Delete) drops the recording it started.
        do {
            let (monitor, counts) = makeMonitor()
            monitor.processEvent(flags(.function, keyCode: fnKey, at: 300)!)
            spin(0.3)
            monitor.processEvent(key(forwardDelete, flags: .function, at: 300.5)!)
            monitor.processEvent(flags([], keyCode: fnKey, at: 300.6)!)
            if counts.holdStarted != 1 || counts.cancels != 1 || counts.holdReleased != 0 {
                failures.append("Fn with another key did not cancel its recording")
            }
        }

        // A quick Fn+Delete never starts a recording.
        do {
            let (monitor, counts) = makeMonitor()
            monitor.processEvent(flags(.function, keyCode: fnKey, at: 350)!)
            monitor.processEvent(key(forwardDelete, flags: .function, at: 350.05)!)
            monitor.processEvent(flags([], keyCode: fnKey, at: 350.1)!)
            spin(0.3)
            if counts.holdStarted != 0 || !counts.toggles.isEmpty {
                failures.append("Fn with another key started a recording")
            }
        }

        // One Fn tap ends a hands-free recording.
        do {
            let (monitor, counts) = makeMonitor()
            monitor.isRecordingActive = true
            monitor.isHandsFreeActive = true
            tapFn(monitor, at: 400)
            if counts.toggles != ["fn_double"] {
                failures.append("One Fn tap did not end the hands-free recording")
            }
        }

        // A modifier-only shortcut set to toggle fires when its keys are let go.
        do {
            let (monitor, counts) = makeMonitor(bindings: [
                binding("combo_toggle", "Ctrl+Option", behavior: "toggle"),
            ])
            monitor.processEvent(flags(.control, keyCode: leftCtrl, at: 500)!)
            monitor.processEvent(flags([.control, .option], keyCode: leftOption, at: 500.05)!)
            monitor.processEvent(flags(.control, keyCode: leftOption, at: 500.15)!)
            monitor.processEvent(flags([], keyCode: leftCtrl, at: 500.2)!)
            if counts.toggles != ["combo_toggle"] || counts.holdStarted != 0 {
                failures.append("Modifier-only toggle shortcut did not fire")
            }
        }

        // Capturing a new shortcut accepts Fn, a double tap and modifier keys alone.
        do {
            let monitor = MacShortcutMonitor()
            var captured: [String] = []
            monitor.beginCapture(onCaptured: { captured.append($0) }, onCancelled: {})
            tapFn(monitor, at: 600)
            spin(0.6)
            monitor.beginCapture(onCaptured: { captured.append($0) }, onCancelled: {})
            tapFn(monitor, at: 700)
            tapFn(monitor, at: 700.2)
            monitor.beginCapture(onCaptured: { captured.append($0) }, onCancelled: {})
            monitor.processEvent(flags(.control, keyCode: leftCtrl, at: 800)!)
            monitor.processEvent(flags([.control, .option], keyCode: leftOption, at: 800.05)!)
            monitor.processEvent(flags(.control, keyCode: leftOption, at: 800.2)!)
            monitor.processEvent(flags([], keyCode: leftCtrl, at: 800.25)!)
            monitor.beginCapture(onCaptured: { captured.append($0) }, onCancelled: {})
            monitor.processEvent(flags(.control, keyCode: leftCtrl, at: 900)!)
            monitor.processEvent(flags([], keyCode: leftCtrl, at: 900.1)!)
            spin(0.6)
            monitor.cancelCapture()
            if captured != ["Fn", "Fn x2", "Ctrl+Option"] {
                failures.append("Shortcut capture recorded \(captured) instead of Fn, Fn x2 and Ctrl+Option")
            }
        }

        return failures
    }

    private static func makeMonitor(bindings: [ShortcutBindingPref]? = nil) -> (MacShortcutMonitor, Counts) {
        let monitor = MacShortcutMonitor()
        let counts = Counts()
        monitor.enableDoubleTapCtrl = false
        monitor.bindings = bindings ?? [
            binding("fn_hold", "Fn", behavior: "hold"),
            binding("fn_double", "Fn x2", behavior: "toggle"),
        ]
        monitor.onHoldStarted = { _ in counts.holdStarted += 1 }
        monitor.onHoldReleased = { _ in counts.holdReleased += 1 }
        monitor.onToggleTriggered = { counts.toggles.append($0.id) }
        monitor.onCancelRequested = { counts.cancels += 1 }
        return (monitor, counts)
    }

    private static func binding(_ id: String, _ gesture: String, behavior: String) -> ShortcutBindingPref {
        return ShortcutBindingPref(id: id, label: id, description: "", gesture: gesture, behavior: behavior)
    }

    private static func tapFn(_ monitor: MacShortcutMonitor, at time: TimeInterval) {
        monitor.processEvent(flags(.function, keyCode: fnKey, at: time)!)
        monitor.processEvent(flags([], keyCode: fnKey, at: time + 0.08)!)
    }

    private static func spin(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    private static func flags(_ modifiers: NSEvent.ModifierFlags, keyCode: UInt16, at time: TimeInterval) -> NSEvent? {
        return NSEvent.keyEvent(
            with: .flagsChanged, location: .zero, modifierFlags: modifiers, timestamp: time,
            windowNumber: 0, context: nil, characters: "", charactersIgnoringModifiers: "",
            isARepeat: false, keyCode: keyCode
        )
    }

    private static func key(_ keyCode: UInt16, flags modifiers: NSEvent.ModifierFlags, at time: TimeInterval) -> NSEvent? {
        return NSEvent.keyEvent(
            with: .keyDown, location: .zero, modifierFlags: modifiers, timestamp: time,
            windowNumber: 0, context: nil, characters: "", charactersIgnoringModifiers: "",
            isARepeat: false, keyCode: keyCode
        )
    }
}
