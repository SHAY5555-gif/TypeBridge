import Foundation
import CoreImage
import AppKit

public struct InsertionResult: Codable, Equatable {
    public var state: String
    public var reason: String

    public init(state: String, reason: String = "") {
        self.state = state
        self.reason = reason
    }

    static let manualPasteRequired = InsertionResult(state: "blocked", reason: "REMOTE_SESSION_MANUAL_PASTE_REQUIRED")

    init(delivery: [String: Any]) {
        self.init(state: delivery["state"] as? String ?? "uncertain", reason: delivery["reason"] as? String ?? "")
    }

    func requireAcceptedSend() throws {
        guard ["inserted", "queued", "claimed"].contains(state) else {
            throw NSError(domain: "TypeBridgeDelivery", code: 1, userInfo: [NSLocalizedDescriptionKey: failureMessage()])
        }
    }

    // Incoming text belongs to the sender. The receiver's Studio draft may be unrelated.
    func failureMessage(incoming: Bool = false) -> String {
        if self == WindowsAppPaste.dispatched { return "קיצור ההדבקה נשלח לחלון Windows App." }
        guard state == "blocked" else {
            return "ההדבקה לא אושרה. בדקו ביעד לפני ניסיון נוסף."
        }
        if self == Self.manualPasteRequired {
            return incoming ? "לא הודבק. העתיקו במכשיר השולח והדביקו ידנית ביעד."
                            : "בחרו ״העתק״ בטיוטה והדביקו ידנית בחלון היעד."
        }
        switch reason {
        case "CLIPBOARD_ONLY": return "הטקסט הועתק ללוח במכשיר היעד. הדביקו אותו שם ידנית."
        case "PASSWORD_FIELD": return "לא ניתן להדביק בשדה סיסמה מוגן."
        case "RECEIVER_PAUSED": return "ההדבקה מושהית במחשב היעד."
        case "ACCESSIBILITY_PERMISSION_REQUIRED": return "נדרשת הרשאת נגישות במחשב היעד להדבקה."
        case "NO_FOCUSED_TARGET", "FOCUS_CHANGED": return "לא הודבק. בחרו שוב את חלון היעד."
        default: return incoming ? "ההדבקה נחסמה במחשב זה." : "ההדבקה נחסמה. הטיוטה נשמרה."
        }
    }
}

public struct ShortcutBindingPref: Codable, Equatable {
    public var id: String
    public var label: String
    public var description: String
    public var gesture: String
    public var behavior: String
    public var enabled: Bool
    public var toolKind: String
    public var presetId: String

    public init(
        id: String,
        label: String,
        description: String,
        gesture: String,
        behavior: String,
        enabled: Bool = true,
        toolKind: String = "dictate",
        presetId: String = ""
    ) {
        self.id = id
        self.label = label
        self.description = description
        self.gesture = gesture
        self.behavior = behavior
        self.enabled = enabled
        self.toolKind = toolKind
        self.presetId = presetId
    }
}

/// Preview shares the dictation code and ships under its own app identity.
/// Check both names before touching preferences, Keychain or any shortcuts.
enum MacDesktopProfile {
    static let previewID = "app.typebridge.macos.preview"
    static let previewExecutable = "TypeBridgePreview"
    static let isPreview = Bundle.main.bundleIdentifier == previewID
        || Bundle.main.executableURL?.lastPathComponent == previewExecutable
    static let displayName = isPreview ? "TypeBridge Preview" : "TypeBridge"
    static let windowTitle = isPreview ? displayName : "TypeBridge Studio"
    static let keychainService = isPreview ? "app.typebridge.macos.preview.providers" : "app.typebridge.macos.providers"
    static let previewPort = 14318

    static var validPreviewBundle: Bool {
        Bundle.main.bundleIdentifier == previewID
            && Bundle.main.executableURL?.lastPathComponent == previewExecutable
            && Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") == nil
    }

    static func environment(dataDir: String) -> [String: String] {
        guard isPreview else { return ProcessInfo.processInfo.environment }
        return ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": dataDir,
                "TYPEBRIDGE_DISABLE_CLOUD": "1", "TYPEBRIDGE_REMOTE": "0"]
    }
}

public struct MacPreferences: Codable {
    public var selectedProviders: [String] = ["elevenlabs"]
    public var hasCustomProviders: Bool = false
    public var language: String = "he"
    public var mode: String = "dictation"
    public var targetLanguage: String = "en"
    public var fastChinese: Bool? = false
    public var instantPaste: Bool = !MacDesktopProfile.isPreview
    public var voiceActivationEnabled: Bool = false
    public var voiceWakePhrase: String = "Bridgy"
    public var voiceStopPhrase: String = "that's it"
    public var floatingBarVisible: Bool = !MacDesktopProfile.isPreview
    public var floatingBarMode: String = MacDesktopProfile.isPreview ? "hidden" : "pill"
    public var selectedMicrophoneId: Int = -1
    public var autoDuckAudio: Bool = false
    public var autoToneMatch: Bool = true
    public var autoLearnEdits: Bool = true
    public var voiceCommandOnSelection: Bool = false
    public var cloudSyncEnabled: Bool = !MacDesktopProfile.isPreview
    public var selectedPresetId: String = "polish-default"
    public var doubleTapCtrlToggle: Bool = true
    public var casualStyle: String = "casual"
    public var liveMode: String = "always"
    public var livePolicyVersion: Int? = 1
    public var liveLanguages: [String] = ["en"]
    public var hasConfiguredLiveLanguages: Bool = true
    public var pasteTargetMode: String = "local"
    public var pasteTargetDeviceId: String = ""
    public var pasteTargetLabel: String = ""
    public var shortcuts: [ShortcutBindingPref] = MacPreferences.defaultShortcuts()
    public var draftText: String = ""
    public var rawDraftText: String = ""

    public init() {}

    func translationEngine(for operation: String) -> String {
        fastChinese == true && operation == "translate" && ["zh", "he"].contains(targetLanguage)
            ? "qwen-mt-flash" : ""
    }

    func matchesTranslation(_ response: [String: Any], for operation: String) -> Bool {
        let engine = translationEngine(for: operation)
        guard !engine.isEmpty else { return true }
        let judge = response["judge"] as? [String: Any]
        return judge?["provider"] as? String == "qwen" && judge?["model"] as? String == engine
    }

    mutating func retainTranscription(output: String, transcript: String) -> Bool {
        guard !output.isEmpty else { return false }
        rawDraftText = transcript
        draftText = output
        return true
    }

    public static func defaultShortcuts() -> [ShortcutBindingPref] {
        return [
            ShortcutBindingPref(
                id: "dictate_hold",
                label: "הכתבה מהירה - החזקה לדיבור",
                description: "החזיקו בזמן הדיבור ושחררו לסיום והדבקה בחלון הפעיל",
                gesture: "Ctrl+Option",
                behavior: "hold",
                enabled: true,
                toolKind: "dictate"
            ),
            ShortcutBindingPref(
                id: "dictate_toggle",
                label: "הכתבה חופשית - לחיצה להפעלה ולסיום",
                description: "לחיצה אחת מתחילה הקלטה ללא החזקה, ולחיצה נוספת מסיימת ומתמללת",
                gesture: "Ctrl+Option+Space",
                behavior: "toggle",
                enabled: true,
                toolKind: "dictate"
            ),
            ShortcutBindingPref(
                id: "polish_toggle",
                label: "תמלול וליטוש AI אוטומטי",
                description: "מתמלל ומלטש ניסוח ודקדוק אוטומטית לפני ההדבקה",
                gesture: "Ctrl+Option+P",
                behavior: "toggle",
                enabled: true,
                toolKind: "polish"
            ),
            ShortcutBindingPref(
                id: "translate_toggle",
                label: "תמלול ותרגום חי לשפת היעד",
                description: "מתמלל ומתרגם ישירות לשפת היעד שנבחרה לפני ההדבקה",
                gesture: "Ctrl+Option+T",
                behavior: "toggle",
                enabled: true,
                toolKind: "translate"
            ),
            ShortcutBindingPref(
                id: "voice_note_toggle",
                label: "פתק קולי מהיר (מוח שני)",
                description: "מקליט, מתמלל ושומר ישירות למרכז הפתקים ללא הדבקה בחלון",
                gesture: "Ctrl+Option+N",
                behavior: "toggle",
                enabled: true,
                toolKind: "note"
            ),
            ShortcutBindingPref(
                id: "meeting_toggle",
                label: "הקלטת פגישה וסיכום AI",
                description: "מתחיל או עוצר הקלטת פגישה ומפיק סיכום, משימות והחלטות",
                gesture: "Ctrl+Option+M",
                behavior: "toggle",
                enabled: true,
                toolKind: "meeting"
            ),
            ShortcutBindingPref(
                id: "screen_lens_toggle",
                label: "עדשת מסך קולית (שאל על המסך)",
                description: "מצלם את המסך בתחילת ההקלטה ועונה על השאלה ששאלתם בקול",
                gesture: "Ctrl+Option+L",
                behavior: "toggle",
                enabled: true,
                toolKind: "lens"
            ),
            ShortcutBindingPref(
                id: "retranscribe_last",
                label: "תמלול מחדש של ההקלטה האחרונה",
                description: "מריץ תמלול חוזר על קובץ השמע האחרון שנשמר בהיסטוריה",
                gesture: "Ctrl+Option+R",
                behavior: "instant",
                enabled: true,
                toolKind: "retranscribe"
            ),
        ]
    }

    public static func normalizeCasualStyle(_ raw: String?) -> String {
        let s = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return (s == "casual" || s == "clean" || s == "verbatim") ? s : "casual"
    }

    public static func normalizeLiveMode(_ raw: String?) -> String {
        let s = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return (s == "per_language" || s == "always" || s == "off") ? s : "always"
    }

    // Older desktop installs wrote this English-only list even for the default Hebrew profile.
    // Run on decoded preferences only. A later explicit per-language choice must survive reload.
    public mutating func upgradeLiveDefaults() {
        guard livePolicyVersion == nil else { return }
        if liveMode == "per_language", liveLanguages == ["en"], language == "he",
           mode == "dictation", selectedProviders == ["elevenlabs"] {
            liveMode = "always"
        }
        livePolicyVersion = 1
    }

    public static func normalizePasteTargetMode(_ raw: String?) -> String {
        let s = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return (s == "device" || s == "guest") ? s : "local"
    }

    public mutating func normalizeInPlace() {
        if MacDesktopProfile.isPreview { cloudSyncEnabled = false }
        if selectedProviders.isEmpty {
            selectedProviders = ["elevenlabs"]
        }
        casualStyle = Self.normalizeCasualStyle(casualStyle)
        liveMode = Self.normalizeLiveMode(liveMode)
        pasteTargetMode = Self.normalizePasteTargetMode(pasteTargetMode)
        if floatingBarMode != "pill" && floatingBarMode != "talking_only" && floatingBarMode != "hidden" {
            floatingBarMode = floatingBarVisible ? "pill" : "hidden"
        }
        if shortcuts.isEmpty {
            shortcuts = Self.defaultShortcuts()
        }
    }
}

public enum MacQrGenerator {
    public static func generatePngDataUrl(_ content: String, scale: CGFloat = 8.0) -> String? {
        guard let data = content.data(using: .utf8),
              let filter = CIFilter(name: "CIQRCodeGenerator") else {
            return nil
        }
        filter.setValue(data, forKey: "inputMessage")
        filter.setValue("L", forKey: "inputCorrectionLevel")
        guard let outputImage = filter.outputImage else {
            return nil
        }
        let transformed = outputImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let rep = NSCIImageRep(ciImage: transformed)
        let nsImage = NSImage(size: rep.size)
        nsImage.addRepresentation(rep)
        guard let tiff = nsImage.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let pngData = bitmap.representation(using: .png, properties: [:]) else {
            return nil
        }
        return "data:image/png;base64," + pngData.base64EncodedString()
    }
}
