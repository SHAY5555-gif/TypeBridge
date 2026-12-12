import AVFoundation
import SwiftUI
import VisionKit

@main
struct TypeBridgeApp: App {
    @StateObject var studio = Studio()
    @Environment(\.scenePhase) var phase
    var body: some Scene {
        WindowGroup {
            StudioView(model: studio)
                .environment(\.layoutDirection, .rightToLeft)
                .tint(Color(red: 0.043, green: 0.341, blue: 0.816))
                .onAppear { studio.load() }
                .onChange(of: phase) { value in
                    if value == .background { studio.stop(process: false) }
                    if value == .active { studio.load() }
                }
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
                    studio.stop(process: false)
                }
        }
    }
}

private enum Panel: String, Identifiable { case settings, history; var id: String { rawValue } }

struct StudioView: View {
    @ObservedObject var model: Studio
    @State private var panel: Panel?
    @State private var invitation = ""
    @State private var releaseDelivery = false
    @State private var discardRecording = false
    @State private var processingAction: String?
    @State private var consent = false
    @FocusState private var writing: Bool
    let languages = [("he","עברית"),("en","English"),("ar","العربية"),("es","Español"),("fr","Français"),("de","Deutsch"),("ru","Русский"),("it","Italiano"),("pt","Português"),("zh","中文"),("ja","日本語"),("hi","हिन्दी")]
    var pending: Bool { model.book.delivery != nil }
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Button { panel = .settings } label: { Label(model.connection?.name ?? "חיבור למחשב", systemImage: "desktopcomputer") }
                        .buttonStyle(.bordered).disabled(model.locked)
                    if model.connection == nil {
                        Text("כדי להדביק במחשב, פתחו בו את TypeBridge ובחרו בחיבור טלפון. סרקו כאן את קוד ה-QR שמופיע במחשב.").font(.callout).foregroundStyle(.secondary)
                    }
                    selectionControls
                    draftEditor
                    recordControls
                    draftActions
                    if model.busy { ProgressView() }
                    if !model.status.isEmpty { Text(model.status).font(.callout).foregroundStyle(.secondary).accessibilityIdentifier("studio-status") }
                }.padding(20).frame(maxWidth: 620)
            }
            .background(Color(uiColor: .systemGroupedBackground)).navigationTitle("TypeBridge")
            .toolbar {
                ToolbarItemGroup(placement: .navigationBarTrailing) {
                    Button { panel = .history } label: { Image(systemName: "clock.arrow.circlepath") }.accessibilityLabel("היסטוריה")
                    Button { panel = .settings } label: { Image(systemName: "gearshape") }.accessibilityLabel("הגדרות")
                }
                ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("סיום") { writing = false } }
            }
        }
        .onChange(of: model.book.draft) { _ in model.persist() }
        .onChange(of: model.book.options.mode) { _ in model.persist() }
        .onChange(of: model.book.options.language) { _ in model.persist() }
        .onChange(of: model.book.options.target) { _ in model.persist() }
        .onChange(of: model.book.options.engine) { engine in
            if engine == "local" { model.book.options.mode = "dictation" }
            model.persist()
        }
        .alert("עיבוד אצל ספקי בינה מלאכותית", isPresented: $consent) {
            Button("ביטול", role: .cancel) { processingAction = nil }
            Button("אישור") {
                let action = processingAction
                processingAction = nil
                if action == "record" { model.run { try await model.start() } }
                else if let action { model.run { try await model.rewrite(action) } }
            }
        } message: {
            Text("החיבור " + (model.connection?.name ?? "") + " יקבל " + (processingAction == "record" ? "את ההקלטה" : "את הטקסט") + " ויעבד אותה באמצעות הספקים שהוגדרו בו. אלה עשויים לכלול את ElevenLabs, Google, Qwen ו-OpenAI. אם מנוע אינו זמין, השרת עשוי לנסות מנוע אחר.")
        }
        .sheet(item: $panel) { item in
            NavigationStack {
                if item == .settings { ConnectionView(model: model, raw: $invitation, languages: languages) }
                else {
                    List {
                        if model.book.entries.isEmpty { Text("ההיסטוריה ריקה") }
                        ForEach(model.book.entries) { entry in
                            Button {
                                model.run { try model.archive(); model.book.draft = entry.text; try model.save(); panel = nil }
                            } label: {
                                VStack(alignment: .leading) { Text(entry.text).lineLimit(3); Text(entry.date.formatted()).font(.caption).foregroundStyle(.secondary) }
                            }.disabled(model.locked || pending)
                        }
                    }.navigationTitle("היסטוריה")
                }
            }.environment(\.layoutDirection, .rightToLeft)
        }
        .onOpenURL { url in
            if url.scheme == "typebridge", url.host == "pair", !model.locked {
                invitation = url.absoluteString; panel = .settings
            }
        }
        .confirmationDialog("ייתכן שהמחשב כבר הדביק את הטקסט. בדוק את שדה היעד לפני שליחה נוספת.", isPresented: $releaseDelivery, titleVisibility: .visible) {
            Button("חזרה לעריכה") { model.run { try model.releaseDelivery() } }
        }
        .confirmationDialog("למחוק את ההקלטה שטרם תומללה?", isPresented: $discardRecording, titleVisibility: .visible) {
            Button("מחיקת ההקלטה", role: .destructive) {
                model.run { try model.discardRecording() }
            }
        }
    }

    @ViewBuilder private var selectionControls: some View {
        HStack {
            Picker("שפת הדיבור", selection: $model.book.options.language) {
                Text("זיהוי אוטומטי").tag("auto")
                ForEach(languages, id: \.0) { Text($0.1).tag($0.0) }
            }
            Picker("פעולה", selection: $model.book.options.mode) {
                Text("תמלול").tag("dictation")
                if model.book.options.engine != "local" {
                    Text("תרגום").tag("translate")
                    Text("תמלול וליטוש").tag("polish")
                }
            }
            Spacer()
        }.disabled(model.locked)
        Picker("מנוע תמלול", selection: $model.book.options.engine) {
            Text("Apple במכשיר").tag("local")
            Text("ElevenLabs Scribe v3").tag("elevenlabs")
            Text("Gemini").tag("gemini"); Text("Qwen ASR").tag("qwen")
        }.disabled(model.locked || model.book.recording != nil)
        if model.book.options.mode == "translate" { targetPicker }
    }

    @ViewBuilder private var draftEditor: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("טיוטה").font(.headline)
                Spacer()
                if !model.book.draft.isEmpty {
                    Button { UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: model.book.draft]], options: [.localOnly: true]); model.status = "הועתק" } label: { Image(systemName: "doc.on.doc") }
                        .accessibilityLabel("העתקה")
                }
            }
            ZStack(alignment: .topLeading) {
                if model.book.draft.isEmpty {
                    Text("אפשר להקליט או לכתוב כאן").foregroundStyle(.secondary).padding(.top, 9).padding(.horizontal, 5)
                }
                TextEditor(text: $model.book.draft).scrollContentBackground(.hidden)
                    .frame(minHeight: 140).focused($writing).accessibilityLabel("טקסט הטיוטה")
                    .disabled(model.locked || pending)
            }
        }.padding().background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18))
    }

    @ViewBuilder private var recordControls: some View {
        if model.recording {
            ProgressView(value: model.level).accessibilityLabel("עוצמת קול")
            Text(String(format: "%02d:%02d", model.elapsed / 60, model.elapsed % 60)).monospacedDigit()
        }
        if model.recording || model.book.recording == nil {
            Button {
                writing = false
                if model.recording { model.stop(process: true) }
                else if model.book.options.engine == "local" { model.run { try await model.start() } }
                else { requestProcessing("record") }
            } label: { Label(model.recording ? "עצירה ותמלול" : "הקלטה", systemImage: model.recording ? "stop.fill" : "mic.fill").frame(maxWidth: .infinity) }
            .buttonStyle(.borderedProminent).controlSize(.large).disabled(model.busy || !model.ready || pending)
        } else {
            HStack {
                Button("תמלול ההקלטה השמורה") { model.run { try await model.transcribe() } }
                Spacer()
                Button("ויתור על ההקלטה", role: .destructive) { discardRecording = true }
            }.disabled(model.locked)
        }
    }

    @ViewBuilder private var draftActions: some View {
        if !model.book.draft.isEmpty {
            HStack {
                Button("ליטוש") { requestProcessing("polish") }
                Button("תרגום") { requestProcessing("translate") }
                if !model.book.undo.isEmpty {
                    Button("ביטול עריכה") { model.book.draft = model.book.undo; model.book.undo = ""; model.persist() }
                }
            }.buttonStyle(.bordered).disabled(model.locked || pending)
            if model.connection != nil {
                Button { model.run { try await model.sendOrCheck() } } label: {
                    Label(pending ? "בדיקת אישור הדבקה" : "הדבקה במחשב", systemImage: "arrow.up.forward.square").frame(maxWidth: .infinity)
                }.buttonStyle(.borderedProminent).tint(.primary).controlSize(.large).disabled(model.locked)
            }
            if pending { Button("שחרור הטיוטה לעריכה") { releaseDelivery = true }.disabled(model.locked) }
            HStack {
                Text("\(model.book.draft.split(whereSeparator: { $0.isWhitespace }).count) מילים").foregroundStyle(.secondary)
                Spacer()
                Button("תמלול חדש") { model.run { try model.archive() } }
            }.disabled(model.locked || pending)
        }
    }

    private var targetPicker: some View {
        Picker("שפת התרגום", selection: $model.book.options.target) { ForEach(languages, id: \.0) { Text($0.1).tag($0.0) } }.disabled(model.locked)
    }
    private func requestProcessing(_ action: String) {
        guard model.connection != nil else { panel = .settings; return }
        processingAction = action
        consent = true
    }
}

struct ConnectionView: View {
    private enum ManualField: Hashable { case server, code }

    @ObservedObject var model: Studio
    @Binding var raw: String
    let languages: [(String, String)]
    @Environment(\.dismiss) var dismiss
    @State private var scan = false
    @State private var ttl = "3h"
    @State private var server = ""
    @State private var code = ""
    @State private var qr: JSON?
    @State private var confirmPair = false
    @State private var invitationFailure: (input: String, message: String)?
    @State private var manualError: String?
    @FocusState private var enteringInvitation: Bool
    @FocusState private var manualField: ManualField?

    var body: some View {
        Form {
            Section("חיבורים") {
                ForEach(model.connections) { connection in
                    Button { model.choose(connection.id) } label: {
                        HStack { Text(connection.name); Spacer(); if connection.id == model.book.selected { Image(systemName: "checkmark") } }
                    }
                }
                if model.connection != nil { Button("ניתוק החיבור הנבחר", role: .destructive) { model.run { try await model.forget() } } }
            }
            Section("חיבור בהזמנה מהמחשב") {
                if DataScannerViewController.isSupported {
                    Button("סריקת קוד QR") {
                        model.run {
                            guard await AVCaptureDevice.requestAccess(for: .video), DataScannerViewController.isAvailable else { throw BridgeError.message("המצלמה אינה זמינה. אפשר להדביק את הקוד.") }
                            scan = true
                        }
                    }
                }
                SecureField("הדבקת קוד הזמנה", text: $raw).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .accessibilityLabel("קוד הזמנה")
                    .focused($enteringInvitation)
                    .onChange(of: raw) { value in
                        if invitationFailure?.input != value { invitationFailure = nil }
                    }
                Picker("משך חיבור אורח", selection: $ttl) { Text("3 שעות").tag("3h"); Text("24 שעות").tag("24h"); Text("קבוע").tag("permanent") }
                Button("בדיקת ההזמנה") { inspect() }.disabled(raw.isEmpty)
                if let failure = invitationFailure, failure.input == raw {
                    Text(failure.message).foregroundStyle(.secondary).accessibilityIdentifier("pair-invitation-error")
                }
            }
            Section("שרת פרטי") {
                TextField("https://", text: $server).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .accessibilityLabel("כתובת השרת הפרטי")
                    .focused($manualField, equals: .server)
                    .onChange(of: server) { _ in manualError = nil }
                SecureField("קוד חיבור", text: $code)
                    .accessibilityLabel("קוד חיבור")
                    .focused($manualField, equals: .code)
                    .onChange(of: code) { _ in manualError = nil }
                Button("חיבור לשרת") { connectManually() }.disabled(server.isEmpty || code.isEmpty)
                if let manualError {
                    Text(manualError).foregroundStyle(.secondary).accessibilityIdentifier("manual-connection-error")
                }
            }
            Section("תמלול") {
                Picker("מנוע", selection: $model.book.options.engine) {
                    Text("ElevenLabs Scribe v3").tag("elevenlabs"); Text("Gemini").tag("gemini")
                    Text("Qwen ASR").tag("qwen"); Text("במכשיר (Apple)").tag("local")
                }.onChange(of: model.book.options.engine) { value in
                    if value == "local" { model.book.options.mode = "dictation" }
                    model.persist()
                }
                Picker("שפת התרגום", selection: $model.book.options.target) { ForEach(languages, id: \.0) { Text($0.1).tag($0.0) } }
            }
            Section("פרטיות") {
                Text("בתמלול במכשיר ההקלטה מעובדת באייפון. בשאר המנועים היא נשלחת לחיבור שנבחר ולספקי העיבוד שהוגדרו בו. הטיוטה נשארת זמינה לעריכה לפני הדבקה.")
                Link("מדיניות פרטיות", destination: URL(string: Bridge.cloud + "/iphone.html#privacy")!)

            }
            if !model.status.isEmpty { Text(model.status).foregroundStyle(.secondary) }
        }
        .disabled(model.locked || model.book.delivery != nil)
        .navigationTitle("הגדרות").toolbar { Button("סיום") { dismiss() } }
        .sheet(isPresented: $scan) { ScannerView { value in raw = value; scan = false; inspect(value) } }
        .confirmationDialog("חיבור אל " + ((qr?["relay"] ?? qr?["cloudUrl"]) as? String ?? ""), isPresented: $confirmPair, titleVisibility: .visible) {
            Button("אישור חיבור") {
                guard let qr else { return }
                model.run {
                    do {
                        try await model.add(Bridge.shared.pair(qr, installation: model.book.installation, ttl: ttl))
                        raw = ""; self.qr = nil
                    } catch {
                        invitationFailure = (raw, error.localizedDescription)
                        throw error
                    }
                }
            }
        }
    }
    private func inspect(_ scannedInput: String? = nil) {
        let input = scannedInput ?? raw
        enteringInvitation = false
        invitationFailure = nil
        do { qr = try Bridge.invitation(input); confirmPair = true }
        catch { invitationFailure = (input, error.localizedDescription) }
    }

    private func connectManually() {
        manualField = nil
        manualError = nil
        model.run {
            do {
                let connection = try Bridge.manualConnection(server: server, code: code)
                _ = try await Bridge.shared.request(connection, "/api/status")
                try model.add(connection)
                code = ""
            } catch {
                manualError = error.localizedDescription
                throw error
            }
        }
    }
}

struct ScannerView: UIViewControllerRepresentable {
    let found: (String) -> Void
    func makeCoordinator() -> Delegate { Delegate(found: found) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }
    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Delegate) { controller.stopScanning() }
    final class Delegate: NSObject, DataScannerViewControllerDelegate {
        var found: ((String) -> Void)?
        init(found: @escaping (String) -> Void) { self.found = found }
        func dataScanner(_ scanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let barcode) in addedItems {
                guard let value = barcode.payloadStringValue, let callback = found else { continue }
                found = nil; scanner.stopScanning(); callback(value); break
            }
        }
    }
}
