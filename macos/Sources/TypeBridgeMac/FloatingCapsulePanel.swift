import Foundation
import AppKit

public enum FloatingCapsuleState {
    case collapsed
    case recording
    case processing
    case feedback
}

public final class FloatingCapsulePanel: NSPanel {
    public var onStartRequested: (() -> Void)?
    public var onStopRequested: (() -> Void)?
    public var onCancelRequested: (() -> Void)?
    public var onOpenStudioRequested: (() -> Void)?
    public var onDisplayModeChangeRequested: ((String) -> Void)?
    public var onSwitchToLocalPasteRequested: (() -> Void)?

    public var remoteTargetActive: Bool = false
    public var remoteTargetLabel: String = ""

    private let shellView = NSView()
    private let idleHandle = NSView()
    private let timerLabel = NSTextField(labelWithString: "0:00")
    private let livePreviewLabel = NSTextField(labelWithString: "")
    private let subLabel = NSTextField(labelWithString: "")
    private let messageLabel = NSTextField(labelWithString: "")
    private var barViews: [NSView] = []
    private let stopButton = NSButton(title: "סיום", target: nil, action: nil)
    private let cancelButton = NSButton(title: "ביטול", target: nil, action: nil)

    private var currentState: FloatingCapsuleState = .collapsed
    private var displayMode: String = "pill"
    private var collapseTimer: Timer?

    private static let bgDark = NSColor(calibratedWhite: 0.085, alpha: 0.94)
    private static let borderGray = NSColor(calibratedWhite: 0.30, alpha: 1.0)
    private static let textPrimary = NSColor(calibratedWhite: 0.98, alpha: 1.0)
    private static let textMuted = NSColor(calibratedWhite: 0.72, alpha: 1.0)
    private static let dimBar = NSColor(calibratedWhite: 0.34, alpha: 1.0)
    private static let activeBar = NSColor(calibratedWhite: 1.0, alpha: 1.0)

    public init() {
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 44, height: 11),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isFloatingPanel = true
        level = .statusBar
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        backgroundColor = .clear
        isOpaque = false
        hasShadow = true
        hidesOnDeactivate = false

        shellView.wantsLayer = true
        shellView.layer?.backgroundColor = Self.bgDark.cgColor
        shellView.layer?.borderColor = Self.borderGray.cgColor
        shellView.layer?.borderWidth = 1.0
        shellView.layer?.cornerRadius = 5.5
        contentView = shellView

        idleHandle.wantsLayer = true
        idleHandle.layer?.backgroundColor = NSColor(calibratedWhite: 0.85, alpha: 1.0).cgColor
        idleHandle.layer?.cornerRadius = 1
        shellView.addSubview(idleHandle)

        for _ in 0..<MacAudioRecorder.barCount {
            let v = NSView()
            v.wantsLayer = true
            v.layer?.backgroundColor = Self.dimBar.cgColor
            v.layer?.cornerRadius = 1.5
            shellView.addSubview(v)
            barViews.append(v)
        }

        for lbl in [timerLabel, livePreviewLabel, subLabel, messageLabel] {
            lbl.isBordered = false
            lbl.drawsBackground = false
            lbl.isEditable = false
            lbl.isSelectable = false
            lbl.lineBreakMode = .byTruncatingTail
            shellView.addSubview(lbl)
        }
        timerLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
        timerLabel.textColor = Self.textPrimary

        livePreviewLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)
        livePreviewLabel.textColor = Self.textPrimary
        livePreviewLabel.alignment = .center

        subLabel.font = NSFont.systemFont(ofSize: 10.5, weight: .regular)
        subLabel.textColor = Self.textMuted
        subLabel.alignment = .center

        messageLabel.font = NSFont.systemFont(ofSize: 12, weight: .medium)
        messageLabel.textColor = Self.textPrimary
        messageLabel.alignment = .center

        configurePillButton(stopButton, primary: true, action: #selector(handleStopClicked))
        configurePillButton(cancelButton, primary: false, action: #selector(handleCancelClicked))
        shellView.addSubview(stopButton)
        shellView.addSubview(cancelButton)

        applyState(.collapsed)
        positionAtBottomCenter()
    }

    public override var canBecomeKey: Bool { false }
    public override var canBecomeMain: Bool { false }

    private func configurePillButton(_ button: NSButton, primary: Bool, action: Selector) {
        button.target = self
        button.action = action
        button.isBordered = false
        button.wantsLayer = true
        button.layer?.cornerRadius = 14
        button.layer?.backgroundColor = (primary ? Self.textPrimary : NSColor(white: 0.16, alpha: 1)).cgColor
        let tint = primary ? NSColor(white: 0.08, alpha: 1) : Self.textPrimary
        let symbol = primary ? "stop.fill" : "xmark"
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 10, weight: .semibold))
        button.imagePosition = .imageLeading
        button.contentTintColor = tint
        button.setAccessibilityLabel(button.title)
        let titleAttr = NSAttributedString(
            string: button.title,
            attributes: [
                .foregroundColor: tint,
                .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
            ]
        )
        button.attributedTitle = titleAttr
    }

    @objc private func handleStopClicked() {
        onStopRequested?()
    }

    @objc private func handleCancelClicked() {
        onCancelRequested?()
    }

    public override func mouseUp(with event: NSEvent) {
        if currentState == .collapsed {
            onStartRequested?()
        } else {
            super.mouseUp(with: event)
        }
    }

    public override func rightMouseUp(with event: NSEvent) {
        let menu = NSMenu(title: "TypeBridge")
        let recTitle = currentState == .recording ? "סיום ותמלול" : "התחל הכתבה כעת"
        let recItem = NSMenuItem(title: recTitle, action: #selector(menuToggleRecord), keyEquivalent: "")
        recItem.target = self
        menu.addItem(recItem)

        if remoteTargetActive {
            let localTitle = remoteTargetLabel.isEmpty
                ? "החזר להדבקה במחשב זה (מקומי)"
                : "החזר להדבקה במחשב זה (כעת: \(remoteTargetLabel))"
            let localItem = NSMenuItem(title: localTitle, action: #selector(menuSwitchLocal), keyEquivalent: "")
            localItem.target = self
            menu.addItem(localItem)
        }

        menu.addItem(.separator())

        let pillItem = NSMenuItem(title: "קפסולה זעירה במנוחה", action: #selector(menuSetPill), keyEquivalent: "")
        pillItem.target = self
        pillItem.state = displayMode == "pill" ? .on : .off
        menu.addItem(pillItem)

        let talkingItem = NSMenuItem(title: "הצג רק בזמן דיבור", action: #selector(menuSetTalking), keyEquivalent: "")
        talkingItem.target = self
        talkingItem.state = displayMode == "talking_only" ? .on : .off
        menu.addItem(talkingItem)

        let hiddenItem = NSMenuItem(title: "הסתר סרגל צף תמיד", action: #selector(menuSetHidden), keyEquivalent: "")
        hiddenItem.target = self
        hiddenItem.state = displayMode == "hidden" ? .on : .off
        menu.addItem(hiddenItem)

        menu.addItem(.separator())
        let openItem = NSMenuItem(title: "פתיחת TypeBridge Studio", action: #selector(menuOpenStudio), keyEquivalent: "")
        openItem.target = self
        menu.addItem(openItem)

        NSMenu.popUpContextMenu(menu, with: event, for: shellView)
    }

    @objc private func menuToggleRecord() {
        if currentState == .recording { onStopRequested?() } else { onStartRequested?() }
    }
    @objc private func menuSwitchLocal() { onSwitchToLocalPasteRequested?() }
    @objc private func menuSetPill() { onDisplayModeChangeRequested?("pill") }
    @objc private func menuSetTalking() { onDisplayModeChangeRequested?("talking_only") }
    @objc private func menuSetHidden() { onDisplayModeChangeRequested?("hidden") }
    @objc private func menuOpenStudio() { onOpenStudioRequested?() }

    public func setDisplayMode(_ mode: String, activeSessionNow: Bool) {
        let norm = (mode == "talking_only" || mode == "hidden") ? mode : "pill"
        displayMode = norm
        if norm == "hidden" {
            orderOut(nil)
            return
        }
        if norm == "talking_only" && !activeSessionNow && currentState == .collapsed {
            orderOut(nil)
            return
        }
        orderFrontRegardless()
        positionAtBottomCenter()
    }

    public func showRecording(engineSummary: String, prompt: String) {
        collapseTimer?.invalidate()
        timerLabel.stringValue = "0:00"
        livePreviewLabel.stringValue = ""
        subLabel.stringValue = engineSummary.isEmpty ? prompt : "\(prompt) · \(engineSummary)"
        for b in barViews {
            b.layer?.backgroundColor = Self.dimBar.cgColor
        }
        applyState(.recording)
        if displayMode != "hidden" {
            orderFrontRegardless()
        }
    }

    public func updateLivePreview(_ preview: String) {
        let clean = preview.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        let clipped = clean.count > 66 ? String(clean.suffix(64)) : clean
        livePreviewLabel.stringValue = clipped
        if currentState == .recording {
            applyState(.recording)
        }
    }

    public func updateWaveform(rms: Double, bars: [Double], elapsed: TimeInterval) {
        timerLabel.stringValue = Self.formatElapsed(elapsed)
        let active = rms >= 0.03
        let color = (active ? Self.activeBar : Self.dimBar).cgColor
        let count = min(bars.count, barViews.count)
        let hasLive = !livePreviewLabel.stringValue.isEmpty
        let waveCenterY: CGFloat = hasLive ? 31 : 32
        let startX: CGFloat = (frame.width - CGFloat(barViews.count) * 6.0) / 2.0
        for i in 0..<count {
            let h = CGFloat(max(3.0, min(24.0, bars[i])))
            barViews[i].frame = NSRect(x: startX + CGFloat(i) * 6.0, y: waveCenterY - h / 2.0, width: 3.0, height: h)
            barViews[i].layer?.backgroundColor = color
        }
    }

    public func showProcessing(_ message: String) {
        collapseTimer?.invalidate()
        messageLabel.stringValue = message
        applyState(.processing)
        if displayMode != "hidden" {
            orderFrontRegardless()
        }
    }

    public func showFeedback(_ message: String, isError: Bool = false) {
        collapseTimer?.invalidate()
        messageLabel.stringValue = message
        applyState(.feedback)
        if displayMode != "hidden" {
            orderFrontRegardless()
        }
        collapseTimer = Timer.scheduledTimer(withTimeInterval: isError ? 3.2 : 1.2, repeats: false) { [weak self] _ in
            self?.collapseToIdle()
        }
    }

    public func collapseToIdle() {
        collapseTimer?.invalidate()
        livePreviewLabel.stringValue = ""
        applyState(.collapsed)
        if displayMode != "pill" {
            orderOut(nil)
        }
    }

    public static func formatElapsed(_ elapsed: TimeInterval) -> String {
        let total = max(0, Int(elapsed))
        let hrs = total / 3600
        let mins = (total % 3600) / 60
        let secs = total % 60
        if hrs > 0 {
            return String(format: "%d:%02d:%02d", hrs, mins, secs)
        }
        return String(format: "%d:%02d", mins, secs)
    }

    private func applyState(_ state: FloatingCapsuleState) {
        currentState = state
        let hideAll = {
            self.idleHandle.isHidden = true
            self.timerLabel.isHidden = true
            self.livePreviewLabel.isHidden = true
            self.subLabel.isHidden = true
            self.messageLabel.isHidden = true
            self.stopButton.isHidden = true
            self.cancelButton.isHidden = true
            for b in self.barViews { b.isHidden = true }
        }
        hideAll()

        var width: CGFloat = 44
        var height: CGFloat = 11
        var radius: CGFloat = 5.5

        switch state {
        case .collapsed:
            width = 44
            height = 11
            radius = 5.5
            idleHandle.isHidden = false
            idleHandle.frame = NSRect(x: 12, y: 4.5, width: 20, height: 2)

        case .recording:
            let hasLive = !livePreviewLabel.stringValue.isEmpty
            width = hasLive ? 560 : 476
            height = hasLive ? 74 : 54
            radius = hasLive ? 22 : 27

            timerLabel.isHidden = false
            timerLabel.frame = NSRect(x: 18, y: (height - 18) / 2, width: 56, height: 18)

            if hasLive {
                livePreviewLabel.isHidden = false
                livePreviewLabel.frame = NSRect(x: 84, y: height - 24, width: width - 230, height: 18)
            }

            let waveY: CGFloat = hasLive ? 31 : 32
            let startX: CGFloat = (width - CGFloat(barViews.count) * 6.0) / 2.0
            for (i, b) in barViews.enumerated() {
                b.isHidden = false
                b.frame = NSRect(x: startX + CGFloat(i) * 6.0, y: waveY - 1.5, width: 3.0, height: 3.0)
            }

            subLabel.isHidden = false
            subLabel.frame = NSRect(x: 80, y: 6, width: width - 224, height: 15)

            cancelButton.isHidden = false
            stopButton.isHidden = false
            cancelButton.frame = NSRect(x: width - 140, y: (height - 28) / 2, width: 60, height: 28)
            stopButton.frame = NSRect(x: width - 74, y: (height - 28) / 2, width: 60, height: 28)

        case .processing, .feedback:
            width = 330
            height = 42
            radius = 21
            messageLabel.isHidden = false
            messageLabel.frame = NSRect(x: 16, y: 11, width: width - 32, height: 20)
        }

        shellView.frame = NSRect(x: 0, y: 0, width: width, height: height)
        shellView.layer?.cornerRadius = radius
        positionAtBottomCenter(width: width, height: height)
    }

    public func positionAtBottomCenter(width: CGFloat? = nil, height: CGFloat? = nil) {
        let screen = NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let w = width ?? frame.width
        let h = height ?? frame.height
        let x = visible.origin.x + (visible.width - w) / 2.0
        let y = visible.origin.y + 14.0
        setFrame(NSRect(x: x, y: y, width: w, height: h), display: true)
    }
}
