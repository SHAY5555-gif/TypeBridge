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
                .tint(StudioPalette.accent)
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
    @Environment(\.colorScheme) private var systemScheme
    @State private var panel: Panel?
    @State private var historyQuery = ""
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
                VStack(spacing: 16) {
                    header
                    connection
                    recordControls
                    if model.busy { ProgressView() }
                    if !model.status.isEmpty {
                        Text(model.status)
                            .font(.callout).foregroundStyle(StudioPalette.muted)
                            .accessibilityIdentifier("studio-status")
                    }
                    selectionControls
                    draftEditor
                    draftActions
                }
                .padding(.horizontal, 21)
                .padding(.vertical, 12)
                .frame(maxWidth: 620)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .foregroundStyle(StudioPalette.text)
            .background(LinearGradient(colors: [StudioPalette.top, StudioPalette.canvas, StudioPalette.canvas],
                                       startPoint: .top, endPoint: .bottom).ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("סיום") { writing = false }
                }
            }
        }
        .environment(\.colorScheme, model.recording ? .dark : systemScheme)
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
                else { history }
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

    private var header: some View {
        HStack(spacing: 9) {
            Image("Cobalt")
                .resizable().frame(width: 35, height: 35)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityHidden(true)
            Text("TypeBridge")
                .font(.system(.title2, design: .rounded, weight: .bold))
                .minimumScaleFactor(0.7).lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 4)
            StudioIconButton(icon: "history", label: "היסטוריה") { historyQuery = ""; panel = .history }
            StudioIconButton(icon: "settings", label: "הגדרות") { panel = .settings }
        }
    }

    private var connection: some View {
        Button { panel = .settings } label: {
            HStack(spacing: 8) {
                StudioIcon("computer", size: 17)
                Text(model.connection?.name ?? "חיבור למחשב").lineLimit(1)
                StudioIcon("chevron-down", size: 13)
            }.studioChip(active: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .disabled(model.locked)
    }

    private var history: some View {
        let matches = model.book.entries.filter {
            historyQuery.isEmpty || $0.text.localizedCaseInsensitiveContains(historyQuery)
        }
        return ScrollView {
            LazyVStack(spacing: 12) {
                if matches.isEmpty {
                    Text(historyQuery.isEmpty ? "ההיסטוריה ריקה" : "לא נמצאו תמלולים מתאימים")
                        .foregroundStyle(StudioPalette.muted)
                }
                ForEach(matches) { entry in
                    Button {
                        model.run { try model.archive(); model.book.draft = entry.text; try model.save(); panel = nil }
                    } label: {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(spacing: 7) {
                                StudioIcon("waveform", size: 18)
                                Text(entry.inserted ? "הודבק" : "תמלול")
                                Spacer()
                                Text(entry.date.formatted()).foregroundStyle(StudioPalette.muted)
                            }
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(StudioPalette.accent)
                            Text(entry.text).lineLimit(3).multilineTextAlignment(.leading)
                                .foregroundStyle(StudioPalette.text)
                        }
                        .studioCard()
                    }
                    .disabled(model.locked || pending)
                }
            }
            .padding(20)
        }
        .background(StudioPalette.canvas.ignoresSafeArea())
        .searchable(text: $historyQuery, prompt: "חיפוש בתמלולים")
        .navigationTitle("היסטוריה")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                StudioIconButton(icon: "close", label: "סגירה") { panel = nil }
            }
        }
    }

    private var selectionControls: some View {
        VStack(spacing: 4) {
            ViewThatFits(in: .horizontal) {
                HStack {
                    languagePicker
                    Spacer()
                    Divider().frame(height: 22)
                    Spacer()
                    modePicker
                }
                VStack(alignment: .leading, spacing: 4) { languagePicker; modePicker }
            }
            .disabled(model.locked)
            Picker("מנוע תמלול", selection: $model.book.options.engine) {
                Text("תמלול במכשיר באמצעות Apple").tag("local")
                Text("ElevenLabs Scribe v3").tag("elevenlabs")
                Text("Gemini").tag("gemini")
                Text("Qwen ASR").tag("qwen")
            }
            .font(.subheadline).tint(StudioPalette.muted)
            .disabled(model.locked || model.book.recording != nil)
            if model.book.options.mode == "translate" {
                Picker("שפת התרגום", selection: $model.book.options.target) {
                    ForEach(languages, id: \.0) { Text($0.1).tag($0.0) }
                }
                .disabled(model.locked)
            }
        }
        .pickerStyle(.menu)
        .frame(maxWidth: .infinity)
        .studioCard(inset: 12)
    }

    private var languagePicker: some View {
        HStack(spacing: 3) {
            StudioIcon("globe", size: 18).foregroundStyle(StudioPalette.accent)
            Picker("שפת הדיבור", selection: $model.book.options.language) {
                Text("זיהוי אוטומטי").tag("auto")
                ForEach(languages, id: \.0) { Text($0.1).tag($0.0) }
            }
        }.tint(StudioPalette.text)
    }

    private var modePicker: some View {
        HStack(spacing: 3) {
            StudioIcon("text", size: 18).foregroundStyle(StudioPalette.accent)
            Picker("פעולה", selection: $model.book.options.mode) {
                Text("תמלול").tag("dictation")
                if model.book.options.engine != "local" {
                    Text("תרגום").tag("translate")
                    Text("תמלול וליטוש").tag("polish")
                }
            }
        }.tint(StudioPalette.text)
    }

    private var draftEditor: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack {
                Text("טיוטה").font(.title3.bold())
                Spacer()
                if !model.book.draft.isEmpty {
                    Button {
                        UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: model.book.draft]], options: [.localOnly: true])
                        model.status = "הועתק"
                    } label: {
                        StudioIcon("copy", size: 19).foregroundStyle(StudioPalette.muted)
                            .frame(width: 44, height: 44).contentShape(Rectangle())
                    }.accessibilityLabel("העתקה")
                }
            }
            Divider()
            ZStack(alignment: .topLeading) {
                if model.book.draft.isEmpty {
                    Text("אפשר להקליט או לכתוב כאן").foregroundStyle(StudioPalette.muted)
                        .padding(.top, 9).padding(.horizontal, 5)
                }
                TextEditor(text: $model.book.draft)
                    .scrollContentBackground(.hidden)
                    .frame(minHeight: 134)
                    .focused($writing)
                    .accessibilityLabel("טקסט הטיוטה")
                    .disabled(model.locked || pending)
            }.font(.body).lineSpacing(5)
            if !model.book.draft.isEmpty {
                ViewThatFits(in: .horizontal) {
                    HStack { transformActions; Spacer(); wordCount }
                    VStack(alignment: .leading) { transformActions; wordCount }
                }
                .disabled(model.locked || pending)
                if !model.book.undo.isEmpty {
                    Button {
                        model.book.draft = model.book.undo
                        model.book.undo = ""
                        model.persist()
                    } label: {
                        HStack { StudioIcon("undo", size: 17); Text("ביטול עריכה") }.studioChip()
                    }
                    .disabled(model.locked || pending)
                }
            }
        }
        .studioCard()
    }

    private var wordCount: some View {
        Text("\(model.book.draft.split(whereSeparator: { $0.isWhitespace }).count) מילים")
            .font(.footnote).foregroundStyle(StudioPalette.muted)
    }

    private var transformActions: some View {
        HStack(spacing: 8) {
            Button { requestProcessing("polish") } label: {
                HStack(spacing: 6) { StudioIcon("spark", size: 18); Text("ליטוש") }.studioChip(active: true)
            }
            Button { requestProcessing("translate") } label: {
                HStack(spacing: 6) { StudioIcon("translate", size: 18); Text("תרגום") }.studioChip()
            }
        }
    }

    @ViewBuilder private var recordControls: some View {
        if model.recording || model.book.recording == nil {
            RecordingControl(recording: model.recording, elapsed: model.elapsed, level: model.level) {
                writing = false
                if model.recording { model.stop(process: true) }
                else if model.book.options.engine == "local" { model.run { try await model.start() } }
                else { requestProcessing("record") }
            }
            .disabled(model.busy || !model.ready || pending)
        } else {
            VStack(spacing: 12) {
                Button("תמלול ההקלטה השמורה") { model.run { try await model.transcribe() } }
                Button("ויתור על ההקלטה", role: .destructive) { discardRecording = true }
            }.disabled(model.locked).studioCard()
        }
    }

    @ViewBuilder private var draftActions: some View {
        if model.connection == nil {
            Button { panel = .settings } label: {
                HStack(spacing: 8) {
                    StudioIcon("qr", size: 24).foregroundStyle(StudioPalette.accent)
                    Text("כדי להדביק במחשב, פתחו בו את TypeBridge ובחרו בחיבור טלפון. סרקו כאן את קוד ה-QR שמופיע במחשב.")
                        .font(.subheadline).multilineTextAlignment(.leading)
                        .foregroundStyle(StudioPalette.muted)
                }
                .padding(14).background(StudioPalette.tint, in: RoundedRectangle(cornerRadius: 18))
            }.disabled(model.locked)
        } else if !model.book.draft.isEmpty {
            Button { model.run { try await model.sendOrCheck() } } label: {
                HStack {
                    StudioIcon("send", size: 22)
                    Text(pending ? "בדיקת אישור הדבקה" : "הדבקה במחשב").font(.headline)
                }
                .foregroundStyle(StudioPalette.canvas)
                .frame(maxWidth: .infinity, minHeight: 59)
                .background(StudioPalette.text, in: RoundedRectangle(cornerRadius: 20))
            }.disabled(model.locked)
        }
        if pending { Button("שחרור הטיוטה לעריכה") { releaseDelivery = true }.disabled(model.locked) }
        if !model.book.draft.isEmpty {
            Button { model.run { try model.archive() } } label: {
                HStack { StudioIcon("plus", size: 17); Text("תמלול חדש").font(.callout.weight(.medium)) }
                    .foregroundStyle(StudioPalette.accent).frame(minHeight: 44)
            }.disabled(model.locked || pending)
        }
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
            if !model.connections.isEmpty {
                Section("חיבורים") {
                    ForEach(model.connections) { connection in
                        Button { model.choose(connection.id) } label: {
                            HStack(spacing: 12) {
                                StudioBadge(name: "computer")
                                Text(connection.name).foregroundStyle(StudioPalette.text)
                                Spacer()
                                if connection.id == model.book.selected { StudioIcon("check") }
                            }
                        }
                        .accessibilityAddTraits(connection.id == model.book.selected ? .isSelected : [])
                    }
                    if model.connection != nil {
                        Button("ניתוק החיבור הנבחר", role: .destructive) { model.run { try await model.forget() } }
                    }
                }
                .listRowBackground(StudioPalette.card)
            }
            Section("חיבור בהזמנה מהמחשב") {
                if model.connections.isEmpty {
                    HStack(spacing: 8) {
                        Text("פתחו את TypeBridge במחשב ובחרו בחיבור טלפון. כאן אפשר לסרוק את הקוד או להדביק את ההזמנה.")
                            .font(.callout).foregroundStyle(StudioPalette.muted)
                        Image("Pairing").resizable().scaledToFit().frame(width: 110).accessibilityHidden(true)
                    }
                    .padding(.vertical, 8)
                }
                if DataScannerViewController.isSupported {
                    Button {
                        model.run {
                            guard await AVCaptureDevice.requestAccess(for: .video), DataScannerViewController.isAvailable else { throw BridgeError.message("המצלמה אינה זמינה. אפשר להדביק את הקוד.") }
                            scan = true
                        }
                    } label: {
                        HStack(spacing: 12) {
                            StudioBadge(name: "qr", color: StudioPalette.violet)
                            Text("סריקת קוד QR").foregroundStyle(StudioPalette.text)
                        }
                    }
                }
                HStack(spacing: 12) {
                    StudioBadge(name: "clipboard")
                    invitationField
                }
                Picker(selection: $ttl) {
                    Text("3 שעות").tag("3h")
                    Text("24 שעות").tag("24h")
                    Text("קבוע").tag("permanent")
                } label: {
                    HStack(spacing: 12) {
                        StudioBadge(name: "clock", color: StudioPalette.amber)
                        Text("משך חיבור אורח")
                    }
                }
                Button("בדיקת ההזמנה") { inspect() }.disabled(raw.isEmpty)
                if let failure = invitationFailure, failure.input == raw {
                    Text(failure.message).foregroundStyle(.secondary).accessibilityIdentifier("pair-invitation-error")
                }
            }
            .listRowBackground(StudioPalette.card)
            Section {
                HStack(spacing: 12) {
                    StudioBadge(name: "server", color: StudioPalette.muted)
                    Text("שרת פרטי").font(.headline)
                }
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
            .listRowBackground(StudioPalette.card)
            Section("תמלול") {
                Picker(selection: $model.book.options.engine) {
                    Text("ElevenLabs Scribe v3").tag("elevenlabs"); Text("Gemini").tag("gemini")
                    Text("Qwen ASR").tag("qwen"); Text("במכשיר (Apple)").tag("local")
                } label: {
                    HStack(spacing: 12) {
                        StudioBadge(name: "layers")
                        Text("מנוע תמלול")
                    }
                }
                .onChange(of: model.book.options.engine) { value in
                    if value == "local" { model.book.options.mode = "dictation" }
                    model.persist()
                }
                Picker(selection: $model.book.options.target) {
                    ForEach(languages, id: \.0) { Text($0.1).tag($0.0) }
                } label: {
                    HStack(spacing: 12) {
                        StudioBadge(name: "translate", color: StudioPalette.violet)
                        Text("שפת התרגום")
                    }
                }
            }
            .listRowBackground(StudioPalette.card)
            Section {
                HStack {
                    StudioIcon("shield").foregroundStyle(StudioPalette.accent)
                    Text("פרטיות").font(.headline)
                }
                .listRowSeparator(.hidden)
                Text("בתמלול במכשיר ההקלטה מעובדת באייפון. בשאר המנועים היא נשלחת לחיבור שנבחר ולספקי העיבוד שהוגדרו בו. הטיוטה נשארת זמינה לעריכה לפני הדבקה.")
                    .font(.callout).foregroundStyle(StudioPalette.muted)
                Link("מדיניות פרטיות", destination: URL(string: Bridge.cloud + "/iphone.html#privacy")!)
            }
            .listRowBackground(StudioPalette.tint)
            if !model.status.isEmpty { Text(model.status).foregroundStyle(.secondary) }
        }
        .disabled(model.locked || model.book.delivery != nil)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .background(StudioPalette.canvas.ignoresSafeArea())
        .tint(StudioPalette.accent)
        .navigationTitle("הגדרות")
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                StudioIconButton(icon: "close", label: "סיום") { dismiss() }
            }
        }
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

    private var invitationField: some View {
        SecureField("הדבקת קוד הזמנה", text: $raw)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .accessibilityLabel("קוד הזמנה")
            .focused($enteringInvitation)
            .onChange(of: raw) { value in
                if invitationFailure?.input != value { invitationFailure = nil }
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
