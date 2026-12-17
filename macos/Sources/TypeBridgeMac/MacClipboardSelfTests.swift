import Foundation
import AppKit

/// Covers the clipboard backup that runs before every paste, on a private test clipboard.
enum MacClipboardSelfTests {
    /// Lists a type on the clipboard and then supplies no data for it, as macOS does for old aliases.
    private final class EmptyProvider: NSObject, NSPasteboardItemDataProvider {
        func pasteboard(_ pasteboard: NSPasteboard?, item: NSPasteboardItem, provideDataForType type: NSPasteboard.PasteboardType) {}
    }

    static func failures() -> [String] {
        var failures: [String] = []
        let optedOut = MacTextInserter.insertAtCurrentFocus("fixture", allowViewer: false, allowed: { false })
        if optedOut.state != "blocked" { failures.append("Preview paste requires opt-in before target lookup") }
        let legacyAliases = ["com.apple.traditional-mac-plain-text", "dyn.ah62d4rv4gk81n65yru", "NSStringPboardType",
                             "CorePasteboardFlavorType 0x54455854", "NeXT plain ascii pasteboard type"]
        let realTypes = ["public.utf8-plain-text", "public.png", "public.rtf", "public.file-url", "public.html"]
        if !legacyAliases.allSatisfy(MacTextInserter.isLegacyAliasType) || realTypes.contains(where: MacTextInserter.isLegacyAliasType) {
            failures.append("Clipboard legacy alias detection failed")
        }

        let provider = EmptyProvider()
        let pb = NSPasteboard(name: NSPasteboard.Name("app.typebridge.selftest.\(UUID().uuidString)"))
        defer { pb.releaseGlobally() }

        func stage(emptyType: String) {
            pb.clearContents()
            let item = NSPasteboardItem()
            item.setString("original text", forType: .string)
            item.setDataProvider(provider, forTypes: [NSPasteboard.PasteboardType(emptyType)])
            pb.writeObjects([item])
        }
        func paste() -> (InsertionResult, String?) {
            var pastedText: String?
            let result = MacTextInserter.withPasteboard("dictated text", remote: false, hasFocus: { true }, pasteboard: pb) { owns in
                pastedText = pb.string(forType: .string)
                return owns() ? InsertionResult(state: "inserted") : InsertionResult(state: "blocked", reason: "CLIPBOARD_CHANGED")
            }
            return (result, pastedText)
        }

        stage(emptyType: "com.apple.traditional-mac-plain-text")
        let (aliasResult, aliasPasted) = paste()
        if aliasResult.state != "inserted" || aliasPasted != "dictated text" {
            failures.append("Paste was refused when the clipboard listed an empty legacy type (\(aliasResult.reason))")
        }
        if pb.string(forType: .string) != "original text" {
            failures.append("Clipboard text was not restored after a paste")
        }

        stage(emptyType: "public.png")
        let (realResult, _) = paste()
        if realResult.state != "blocked" || realResult.reason != "CLIPBOARD_UNAVAILABLE" {
            failures.append("Paste went ahead although a real clipboard type could not be saved")
        }
        if pb.string(forType: .string) != "original text" {
            failures.append("Clipboard changed after a refused paste")
        }
        return failures
    }
}
