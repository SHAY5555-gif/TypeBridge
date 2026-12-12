using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Speech.AudioFormat;
using System.Speech.Synthesis;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace TypeBridge.Desktop;

public static class DiagnosticsFixture
{
    private sealed class BackgroundForm : Forms.Form
    {
        protected override bool ShowWithoutActivation => true;
    }

    public static void Run(string directory)
    {
        Directory.CreateDirectory(directory);
        var app = new Application();
        var panel = new StackPanel { Margin = new Thickness(24) };
        var plain = new TextBox { Text = "WPF plain field", Height = 65, AcceptsReturn = true };
        AutomationProperties.SetName(plain, "WPF plain text");
        var rich = new RichTextBox { Height = 100, Document = new FlowDocument(new Paragraph(new Run("Rich document"))) };
        AutomationProperties.SetName(rich, "WPF rich document");
        var readOnly = new TextBox { Text = "Read only", IsReadOnly = true, Height = 45 };
        AutomationProperties.SetName(readOnly, "Read-only field");
        var password = new PasswordBox { Password = "fixture-only", Height = 45 };
        AutomationProperties.SetName(password, "Password field");
        var disabled = new TextBox { Text = "Disabled", IsEnabled = false, Height = 45 };
        AutomationProperties.SetName(disabled, "Disabled field");
        foreach (var control in new Control[] { plain, rich, readOnly, password, disabled }) panel.Children.Add(control);
        var close = new Button { Content = "Close test fixtures", Height = 40 };
        close.Click += (_, _) => app.Shutdown();
        panel.Children.Add(close);
        var window = new Window { Title = "TypeBridge background test fixtures", Width = 540, Height = 450, Content = panel, ShowActivated = false, Left = 10, Top = 10 };
        var form = new BackgroundForm { Text = "TypeBridge native test fixtures", Width = 540, Height = 350, Left = 560, Top = 10, StartPosition = Forms.FormStartPosition.Manual };
        var winEdit = new Forms.TextBox { Name = "NativeEdit", AccessibleName = "Win32 plain text", Text = "Hello world", Top = 20, Left = 20, Width = 450 };
        var multiline = new Forms.TextBox { Name = "NativeMultiline", AccessibleName = "Win32 multiline", Text = "first\r\nlast", Multiline = true, Top = 60, Left = 20, Width = 450, Height = 75 };
        var winRich = new Forms.RichTextBox { Name = "NativeRich", AccessibleName = "Win32 rich text", Text = "before after", Top = 150, Left = 20, Width = 450, Height = 80 };
        form.Controls.AddRange(new Forms.Control[] { winEdit, multiline, winRich });
        IntPtr initialForeground = GetForegroundWindow();
        window.Show();
        form.Show();
        SetWindowPos(new WindowInteropHelper(window).Handle, new IntPtr(1), 0, 0, 0, 0, 0x13);
        SetWindowPos(form.Handle, new IntPtr(1), 0, 0, 0, 0, 0x13);
        winEdit.Select(6, 5);
        multiline.Select(5, 0);
        winRich.Select(7, 0);
        var native = new[] { winEdit.Handle, multiline.Handle, winRich.Handle };
        var metadata = new { wpf = new WindowInteropHelper(window).Handle.ToInt64(), native = form.Handle.ToInt64(), initialForeground = initialForeground.ToInt64() };
        File.WriteAllText(Path.Combine(directory, "fixture-windows.json"), JsonSerializer.Serialize(metadata));
        var ownWindows = new[] { new WindowInteropHelper(window).Handle, form.Handle };
        bool activated = false;
        var sample = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(25) };
        sample.Tick += (_, _) => { if (Array.IndexOf(ownWindows, GetForegroundWindow()) >= 0) activated = true; };
        sample.Start();
        _ = Task.Run(async () =>
        {
            await Task.Delay(1000);
            var results = new List<object>();
            try
            {
                var root = AutomationElement.FromHandle(ownWindows[0]);
                foreach (string name in new[] { "WPF plain text", "WPF rich document", "Read-only field", "Password field", "Disabled field" })
                {
                    var element = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, name));
                    string reason;
                    bool editable = NativeInsertion.ResolveEditable(element, out reason) != null;
                    bool expected = name.StartsWith("WPF");
                    results.Add(new { test = name, passed = editable == expected, editable, reason });
                }
                string[] text = { "שלום 🌍", "\nmiddle", "עברית " };
                string[] expectedText = { "Hello שלום 🌍", "first\nmiddle\nlast", "before עברית after" };
                for (int i = 0; i < native.Length; i++)
                {
                    var element = AutomationElement.FromHandle(native[i]);
                    var result = NativeInsertion.TryNativeReplace(element, text[i], () => true, native[i]);
                    string actual = NativeInsertion.ReadText(element).Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd('\n');
                    results.Add(new { test = "Native caret insertion " + i, passed = result?.state == "inserted" && actual == expectedText[i], state = result?.state, actual, expected = expectedText[i] });
                }
            }
            catch (Exception error)
            {
                results.Add(new { test = "Fixture exception", passed = false, error = error.GetType().Name + ": " + error.Message });
            }
            await app.Dispatcher.InvokeAsync(() => results.Add(new { test = "Foreground preserved", passed = !activated }));
            File.WriteAllText(Path.Combine(directory, "fixture-results.json"), JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));
        });
        app.Exit += (_, _) =>
        {
            sample.Stop();
            form.Close();
            File.WriteAllText(Path.Combine(directory, "fixture-focus.json"), JsonSerializer.Serialize(new { foregroundPreserved = !activated }));
        };
        app.Run();
    }

    public static int RunUiSelfTest(string outputDirectory)
    {
        Directory.CreateDirectory(outputDirectory);
        string tempData = Path.Combine(outputDirectory, "data");
        Directory.CreateDirectory(tempData);
        var checks = new List<(string Name, bool Passed, string Detail)>();
        int exitCode = 1;

        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        using var service = new BridgeService(outputDirectory, tempData, 4399);
        service.Preferences.DraftText = "בדיקת הכתבה מהירה במחשב.";
        service.Preferences.SelectedProviders = new List<string> { "elevenlabs" };
        service.AvailableProviders.AddRange(new[]
        {
            new ProviderStatusInfo { Id = "elevenlabs", Label = "ElevenLabs Scribe v3", Model = "scribe_v3", Configured = true },
            new ProviderStatusInfo { Id = "gemini", Label = "Gemini Transcribe", Model = "gemini-2.5-flash", Configured = true },
            new ProviderStatusInfo { Id = "qwen", Label = "Qwen ASR", Model = "qwen-audio", Configured = false },
        });
        service.HistoryItems.AddRange(new[]
        {
            new DesktopHistoryItem
            {
                Id = "hist-completed-1",
                RequestId = "hist-completed-1",
                CreatedAt = DateTime.UtcNow.AddMinutes(-2).ToString("o"),
                Status = "completed",
                HasAudio = true,
                Output = "שלום, זוהי בדיקת הכתבה שנשמרה עם הקלטת השמע.",
                Providers = new List<string> { "elevenlabs" },
                Source = "desktop",
                AppContext = new ActiveAppContextInfo { AppName = "Code" },
                CloudId = "conv-demo-1",
                LatencyMs = 420,
            },
            new DesktopHistoryItem
            {
                Id = "hist-failed-2",
                RequestId = "hist-failed-2",
                CreatedAt = DateTime.UtcNow.AddMinutes(-5).ToString("o"),
                Status = "failed",
                Error = "ALL_PROVIDERS_FAILED",
                HasAudio = true,
                Providers = new List<string> { "gemini" },
                Source = "desktop",
            },
        });
        service.DictionaryItems.Add(new DictionaryEntryInfo { Id = "d1", Term = "Antigravity", Replacement = "Antigravity", AutoLearned = false });
        service.DictionaryItems.Add(new DictionaryEntryInfo { Id = "d2", Term = "קונקס", Replacement = "Convex", AutoLearned = true });
        service.SnippetItems.Add(new SnippetEntryInfo { Id = "s1", Trigger = "חתימה שלי", Expansion = "בברכה, צוות TypeBridge", Enabled = true });
        service.PresetItems.Add(new PresetEntryInfo { Id = "polish-default", Name = "ליטוש כללי", Prompt = "Polish grammar", Builtin = true });
        service.PresetItems.Add(new PresetEntryInfo { Id = "custom-1", Name = "מייל רשמי", Prompt = "Format as formal email", Shortcut = "Ctrl+Alt+1", Builtin = false });
        service.NoteItems.Add(new NoteEntryInfo { Id = "n1", Title = "רעיון לגרסה", Content = "סנכרון מלא לענן Convex", Pinned = true, UpdatedAt = DateTime.UtcNow.ToString("o") });
        service.MeetingItems.Add(new MeetingEntryInfo
        {
            Id = "m1",
            Title = "ספרינט תכנון",
            Summary = "סוכם לעלות לגרסה 0.6.0",
            ActionItems = new List<string> { "בדיקות מקצה לקצה" },
            Decisions = new List<string> { "הפעלת סנכרון Convex" },
            DurationSec = 310,
            CreatedAt = DateTime.UtcNow.ToString("o"),
        });
        service.Stats.TotalWords = 1240;
        service.Stats.WordsToday = 320;
        service.Stats.AverageWpm = 142;
        service.Stats.MinutesSaved = 19;
        service.Stats.DayStreak = 5;
        service.Stats.TopApps.Add(new TopAppCount { App = "Code", Count = 12 });
        service.CloudStatus.Configured = true;
        service.CloudStatus.ConvexUrl = "https://example.convex.cloud";
        service.CloudStatus.SyncedCount = 4;

        var floatingBar = new FloatingBarWindow();
        var mainWindow = new MainWindow(service, floatingBar) { ShowActivated = false };

        var targetForm = new Forms.Form { Text = "External Target Window", Width = 420, Height = 230, Left = 40, Top = 40 };
        var targetBox = new Forms.TextBox { Text = "", Top = 20, Left = 20, Width = 360 };
        var targetBoxSecond = new Forms.TextBox { Name = "SecondTargetBox", AccessibleName = "Second external box", Text = "", Top = 60, Left = 20, Width = 360 };
        var nonEditableButton = new Forms.Button { Name = "NonEditableBtn", Text = "Non-editable button", Top = 100, Left = 20, Width = 180 };
        targetForm.Controls.Add(targetBox);
        targetForm.Controls.Add(targetBoxSecond);
        targetForm.Controls.Add(nonEditableButton);
        targetForm.Show();
        targetForm.Activate();
        targetBox.Focus();
        ApplicationDoEvents();

        IntPtr externalHandle = targetForm.Handle;
        IntPtr prevFg = GetForegroundWindow();

        app.Dispatcher.InvokeAsync(async () =>
        {
            try
            {
                // 1. Waveform bar math check (silence vs voice)
                double[] silentBars = DesktopAudioRecorder.ComputeWaveformBars(0.0);
                double[] voiceBars = DesktopAudioRecorder.ComputeWaveformBars(0.28);
                bool waveOk = silentBars.Length == DesktopAudioRecorder.BarCount
                    && silentBars.Max() <= 3.1
                    && voiceBars.Max() >= 12.0;
                checks.Add(("Waveform silence vs speech delta", waveOk, $"silentMax={silentBars.Max()}, voiceMax={voiceBars.Max()}"));

                // 2. Synthetic WAV check & WriteWavHeader verification
                byte[] wav = DesktopAudioRecorder.BuildSyntheticVoiceWav(600);
                bool wavOk = wav.Length > 44 && Encoding.ASCII.GetString(wav, 0, 4) == "RIFF" && Encoding.ASCII.GetString(wav, 8, 4) == "WAVE";
                using (var hdrStream = new MemoryStream())
                {
                    hdrStream.SetLength(44 + 3200);
                    DesktopAudioRecorder.WriteWavHeader(hdrStream, 3200, 16000);
                    byte[] hdr = hdrStream.ToArray();
                    int reportedDataBytes = BitConverter.ToInt32(hdr, 40);
                    wavOk = wavOk && hdr.Length == 44 + 3200
                        && Encoding.ASCII.GetString(hdr, 0, 4) == "RIFF"
                        && Encoding.ASCII.GetString(hdr, 8, 4) == "WAVE"
                        && reportedDataBytes == 3200;
                }
                checks.Add(("Synthetic WAV header and size", wavOk, $"bytes={wav.Length}"));

                // 3. Wispr-style compact floating bar + 3-way display mode + non-activating focus check
                floatingBar.SetDisplayMode("pill");
                await Task.Delay(120);
                floatingBar.SetCtrlPreview(true);
                await Task.Delay(40);
                bool compactIdleOk = floatingBar.CurrentState == FloatingBarState.Collapsed
                    && floatingBar.Width <= 46
                    && floatingBar.Height <= 12
                    && floatingBar.IsVisible;
                SaveVisualPng(floatingBar, Path.Combine(outputDirectory, "floating-bar-collapsed.png"));
                checks.Add(("Floating widget compact idle pill (no Ctrl expansion)", compactIdleOk, $"state={floatingBar.CurrentState}, w={floatingBar.Width}, h={floatingBar.Height}"));

                floatingBar.ShowRecording(handsFree: false, engineSummary: "Scribe v3");
                floatingBar.UpdateWaveform(0.28, voiceBars, TimeSpan.FromSeconds(4));
                await Task.Delay(120);
                bool expandedRecOk = floatingBar.CurrentState == FloatingBarState.Recording
                    && floatingBar.Width >= 440
                    && floatingBar.Height >= 48
                    && floatingBar.IsVisible;
                SaveVisualPng(floatingBar, Path.Combine(outputDirectory, "floating-bar-recording.png"));

                floatingBar.ShowFeedback("הודבק בחלון הפעיל", isError: false);
                await Task.Delay(80);
                SaveVisualPng(floatingBar, Path.Combine(outputDirectory, "floating-bar-feedback.png"));

                floatingBar.CollapseImmediately();
                await Task.Delay(60);
                bool collapsedBackOk = floatingBar.CurrentState == FloatingBarState.Collapsed
                    && floatingBar.Width <= 46
                    && floatingBar.Height <= 12;
                checks.Add(("Floating widget expands on recording and collapses cleanly", expandedRecOk && collapsedBackOk, $"w={floatingBar.Width}, h={floatingBar.Height}"));

                floatingBar.SetDisplayMode("talking_only");
                bool talkingIdleHidden = !floatingBar.IsVisible;
                floatingBar.ShowRecording(handsFree: true, engineSummary: "Scribe v3");
                bool talkingActiveShown = floatingBar.IsVisible;
                floatingBar.CollapseImmediately();
                bool talkingCollapsedHidden = !floatingBar.IsVisible;

                floatingBar.SetDisplayMode("hidden");
                bool hiddenIdleHidden = !floatingBar.IsVisible;
                floatingBar.ShowRecording(handsFree: true, engineSummary: "Scribe v3");
                bool hiddenActiveHidden = !floatingBar.IsVisible;
                floatingBar.CollapseImmediately();
                floatingBar.SetDisplayMode("pill");
                bool modeGateOk = talkingIdleHidden && talkingActiveShown && talkingCollapsedHidden && hiddenIdleHidden && hiddenActiveHidden && floatingBar.IsVisible;
                checks.Add(("Floating widget talking_only and hidden modes", modeGateOk, $"talking={talkingIdleHidden}/{talkingActiveShown}/{talkingCollapsedHidden}, hidden={hiddenIdleHidden}/{hiddenActiveHidden}"));

                IntPtr barHandle = new WindowInteropHelper(floatingBar).Handle;
                bool focusPreserved = GetForegroundWindow() != barHandle;
                checks.Add(("Floating bar never steals focus", focusPreserved, $"fg={GetForegroundWindow().ToInt64()}, bar={barHandle.ToInt64()}"));

                // 3b. Stateful tray health snapshots and GDI+ icon bitmaps
                service.StartupGraceElapsed = false;
                service.HasMicrophoneAvailable = true;
                service.ClearProblem();
                service.Paused = false;
                var snapReady = service.GetTrayStatusSnapshot();
                service.Paused = true;
                var snapPaused = service.GetTrayStatusSnapshot();
                service.Paused = false;
                service.RecordProblem("NO_PROVIDERS_CONFIGURED", BridgeService.Explain("NO_PROVIDERS_CONFIGURED"));
                var snapProblem = service.GetTrayStatusSnapshot();
                service.ClearProblem();
                service.StartupGraceElapsed = true;
                var snapDisconnected = service.GetTrayStatusSnapshot();
                service.StartupGraceElapsed = false;
                var snapRecovered = service.GetTrayStatusSnapshot();

                bool traySnapshotOk = snapReady.State == TrayVisualState.Ready
                    && snapPaused.State == TrayVisualState.Paused
                    && snapProblem.State == TrayVisualState.Problem
                    && snapDisconnected.State == TrayVisualState.Problem
                    && snapRecovered.State == TrayVisualState.Ready
                    && snapReady.TooltipText.Length <= 60
                    && snapProblem.TooltipText.Length <= 60;

                int totalDisallowed = 0;
                int statesRendered = 0;
                using (var strip = new System.Drawing.Bitmap(180, 40, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
                using (var sg = System.Drawing.Graphics.FromImage(strip))
                {
                    sg.Clear(System.Drawing.Color.WhiteSmoke);
                    var allStates = (TrayVisualState[])Enum.GetValues(typeof(TrayVisualState));
                    for (int sIdx = 0; sIdx < allStates.Length; sIdx++)
                    {
                        using var iconBmp = TrayStatusController.RenderStateBitmap(allStates[sIdx], 32);
                        int opaque = 0;
                        for (int y = 0; y < iconBmp.Height; y++)
                        {
                            for (int x = 0; x < iconBmp.Width; x++)
                            {
                                var px = iconBmp.GetPixel(x, y);
                                if (px.A > 16)
                                {
                                    opaque++;
                                    if (px.G > px.R + 25 && px.G > px.B + 25) totalDisallowed++;
                                }
                            }
                        }
                        if (opaque > 200) statesRendered++;
                        sg.DrawImage(iconBmp, 6 + sIdx * 34, 4, 32, 32);
                    }
                    strip.Save(Path.Combine(outputDirectory, "tray-icons-states.png"), System.Drawing.Imaging.ImageFormat.Png);
                }
                checks.Add(("Tray state transitions and icon palette rendering", traySnapshotOk && statesRendered == 5 && totalDisallowed == 0, $"states={statesRendered}/5, disallowedPx={totalDisallowed}"));

                // 4. MainWindow WebView2 Hub (Vercel UI SDK) renders Studio Home, Metrics, History + All Views
                mainWindow.Show();
                await mainWindow.WaitUntilReadyAsync();
                await Task.Delay(180);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window.png"));

                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTheme('dark')");
                await Task.Delay(140);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window-dark.png"));
                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTheme('light')");
                await Task.Delay(100);

                var homeState = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool historyCountOk = homeState.GetProperty("historyCount").GetInt32() == 2
                    && homeState.GetProperty("totalWordsText").GetString() == "1,240"
                    && homeState.GetProperty("mcpConfigured").GetBoolean();
                checks.Add(("History items, Hero Stats and MCP state rendered in Studio Hub", historyCountOk, $"history={homeState.GetProperty("historyCount").GetInt32()}, words={homeState.GetProperty("totalWordsText").GetString()}"));

                bool micPickerOk = DesktopAudioRecorder.GetInputDevices().Count >= 1 && homeState.GetProperty("micCount").GetInt32() >= 1;
                checks.Add(("Microphone device picker populated", micPickerOk, $"items={homeState.GetProperty("micCount").GetInt32()}"));

                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTab('styles')");
                await Task.Delay(140);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window-styles.png"));
                var enginesDom = await mainWindow.EvalTestAsync("({ el: !!document.querySelector('[data-testid=\"engine-elevenlabs\"]'), gem: !!document.querySelector('[data-testid=\"engine-gemini\"]'), qw: !!document.querySelector('[data-testid=\"engine-qwen\"]') })");
                bool enginesVisible = enginesDom.GetProperty("el").GetBoolean()
                    && enginesDom.GetProperty("gem").GetBoolean()
                    && enginesDom.GetProperty("qw").GetBoolean();
                checks.Add(("Engine switches rendered in Studio Styles view", enginesVisible, "el/gem/qwen=true"));

                bool catalogCountOk = LanguageCatalog.All.Count >= 100
                    && homeState.GetProperty("spokenLanguageOptionCount").GetInt32() >= 100;
                bool catalogSearchOk = LanguageCatalog.Search("India").Any(x => x.Code == "hi")
                    && LanguageCatalog.Search("India").Any(x => x.Code == "ta")
                    && LanguageCatalog.Search("Sri Lanka").Any(x => x.Code == "si")
                    && LanguageCatalog.Search("Philippines").Any(x => x.Code == "fil")
                    && LanguageCatalog.Search("Philippines").Any(x => x.Code == "ceb")
                    && LanguageCatalog.ResolveCodeOrCustom("Hinglish", true, "he") == "Hinglish";

                await mainWindow.EvalTestAsync("window.__typebridgeTest.selectLanguage('spoken', 'si')");
                await mainWindow.EvalTestAsync("window.__typebridgeTest.selectLanguage('target', 'fil')");
                await Task.Delay(90);
                ApplicationDoEvents();
                bool langComboAppliedOk = service.Preferences.Language == "si" && service.Preferences.TargetLanguage == "fil";

                await mainWindow.EvalTestAsync("window.__typebridgeTest.selectLanguage('spoken', 'Hinglish')");
                await Task.Delay(80);
                ApplicationDoEvents();
                bool customLangAppliedOk = service.Preferences.Language == "Hinglish";

                await mainWindow.EvalTestAsync("window.__typebridgeTest.selectLanguage('spoken', 'he')");
                await mainWindow.EvalTestAsync("window.__typebridgeTest.selectLanguage('target', 'en')");
                await Task.Delay(80);
                ApplicationDoEvents();

                bool elapsedFormatOk = FloatingBarWindow.FormatElapsed(new TimeSpan(2, 5, 9)) == "2:05:09"
                    && FloatingBarWindow.FormatElapsed(new TimeSpan(0, 4, 7)) == "4:07";
                checks.Add(("Universal languages (India, Sri Lanka, Philippines, custom) and HH:MM:SS elapsed formatting",
                    catalogCountOk && catalogSearchOk && langComboAppliedOk && customLangAppliedOk && elapsedFormatOk,
                    $"count={LanguageCatalog.All.Count}, search={catalogSearchOk}, combo={langComboAppliedOk}, custom={customLangAppliedOk}, timer={elapsedFormatOk}"));

                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTab('dictionary')");
                await Task.Delay(140);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window-dictionary.png"));
                var dictState = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool dictOk = dictState.GetProperty("dictionaryCount").GetInt32() == 2
                    && dictState.GetProperty("snippetsCount").GetInt32() == 1
                    && dictState.GetProperty("presetsCount").GetInt32() == 2
                    && dictState.GetProperty("shortcutsCount").GetInt32() == 9;
                checks.Add(("Shortcuts, Dictionary, Snippets and Presets views rendered", dictOk, $"shortcuts={dictState.GetProperty("shortcutsCount").GetInt32()}, dict={dictState.GetProperty("dictionaryCount").GetInt32()}"));

                // 5. Multi-shortcut parser & canonicalizer check
                ParsedGesture gHold = default, gToggle = default, gPolish = default, gF8 = default;
                bool parseOk = ParsedGesture.TryParse("Ctrl+Win", out gHold) && gHold.IsModifierOnly && gHold.ToString() == "Ctrl+Win"
                    && ParsedGesture.TryParse("ctrl+alt+space", out gToggle) && gToggle.ToString() == "Ctrl+Alt+Space"
                    && ParsedGesture.TryParse("Ctrl+Alt+P", out gPolish) && gPolish.ToString() == "Ctrl+Alt+P"
                    && ParsedGesture.TryParse("f8", out gF8) && gF8.ToString() == "F8";
                checks.Add(("Multi-shortcut parser and canonicalizer", parseOk, $"hold={gHold}, toggle={gToggle}, polish={gPolish}, f8={gF8}"));

                // 6. Hold vs Toggle vs Instant & AI tool shortcut routing simulation
                using (var monitor = new KeyboardShortcutMonitor(app.Dispatcher))
                {
                    monitor.SetBindings(BridgeService.BuildMonitorBindings(service.Preferences, service.PresetItems));
                    var events = new List<string>();
                    monitor.ShortcutHoldStarted += (b, _) => events.Add("hold-start:" + b.Id);
                    monitor.ShortcutHoldReleased += b => events.Add("hold-end:" + b.Id);
                    monitor.ShortcutToggleTriggered += (b, _) => events.Add("toggle:" + b.ToolKind + ":" + b.Id);
                    monitor.ShortcutInstantTriggered += (b, _) => events.Add("instant:" + b.ToolKind);
                    monitor.ShortcutStopRequested += () => events.Add("stop");
                    monitor.ShortcutCancelRequested += () => events.Add("cancel");

                    // 6a. Hold Ctrl+Win start & release stop
                    monitor.FeedKeyEvent(0xA2, true, externalHandle);  // LCtrl down
                    monitor.FeedKeyEvent(0x5B, true, externalHandle);  // LWin down
                    monitor.IsRecordingActive = true;
                    monitor.IsHandsFreeActive = false;
                    monitor.FeedKeyEvent(0x5B, false, externalHandle); // LWin up
                    monitor.FeedKeyEvent(0xA2, false, externalHandle); // LCtrl up
                    monitor.IsRecordingActive = false;

                    // 6b. Press-to-Toggle Ctrl+Alt+Space (with auto-repeat) -> start, then press again -> stop
                    monitor.FeedKeyEvent(0xA2, true, externalHandle);  // LCtrl down
                    monitor.FeedKeyEvent(0xA4, true, externalHandle);  // LAlt down
                    bool swallowedStart = monitor.FeedKeyEvent(0x20, true, externalHandle);  // Space down
                    bool swallowedRepeat = monitor.FeedKeyEvent(0x20, true, externalHandle); // Space repeat
                    monitor.FeedKeyEvent(0x20, false, externalHandle); // Space up
                    monitor.FeedKeyEvent(0xA4, false, externalHandle); // LAlt up
                    monitor.FeedKeyEvent(0xA2, false, externalHandle); // LCtrl up

                    monitor.IsRecordingActive = true;
                    monitor.IsHandsFreeActive = true;
                    monitor.FeedKeyEvent(0xA2, true, externalHandle);
                    monitor.FeedKeyEvent(0xA4, true, externalHandle);
                    bool swallowedStop = monitor.FeedKeyEvent(0x20, true, externalHandle);
                    monitor.FeedKeyEvent(0x20, false, externalHandle);
                    monitor.FeedKeyEvent(0xA4, false, externalHandle);
                    monitor.FeedKeyEvent(0xA2, false, externalHandle);
                    monitor.IsRecordingActive = false;
                    monitor.IsHandsFreeActive = false;

                    // 6c. Tool-specific shortcuts: Polish (Ctrl+Alt+P), Note (Ctrl+Alt+N), Preset (Ctrl+Alt+1), Retranscribe (Ctrl+Alt+R)
                    foreach (int vk in new[] { 0x50, 0x4E, 0x31, 0x52 })
                    {
                        monitor.FeedKeyEvent(0xA2, true, externalHandle);
                        monitor.FeedKeyEvent(0xA4, true, externalHandle);
                        monitor.FeedKeyEvent(vk, true, externalHandle);
                        monitor.FeedKeyEvent(vk, false, externalHandle);
                        monitor.FeedKeyEvent(0xA4, false, externalHandle);
                        monitor.FeedKeyEvent(0xA2, false, externalHandle);
                    }

                    // 6d. Stray key and auxiliary media key during Hold after 450ms grace still deliver release (never cancel)
                    monitor.FeedKeyEvent(0xA2, true, externalHandle);  // LCtrl down
                    monitor.FeedKeyEvent(0x5B, true, externalHandle);  // LWin down
                    monitor.IsRecordingActive = true;
                    monitor.IsHandsFreeActive = false;
                    monitor.AdjustHoldStartedTickForTest(600);
                    monitor.FeedKeyEvent(0x20, true, externalHandle);  // Stray Space down
                    monitor.FeedKeyEvent(0x20, false, externalHandle); // Stray Space up
                    monitor.FeedKeyEvent(0xAF, true, externalHandle);  // Volume Up down
                    monitor.FeedKeyEvent(0xAF, false, externalHandle); // Volume Up up
                    monitor.FeedKeyEvent(0x5B, false, externalHandle); // LWin up
                    monitor.FeedKeyEvent(0xA2, false, externalHandle); // LCtrl up
                    monitor.IsRecordingActive = false;

                    // 6e. Hands-Free Toggle ignores plain Esc and requires Shift+Esc to cancel
                    monitor.IsRecordingActive = true;
                    monitor.IsHandsFreeActive = true;
                    bool plainEscSwallowed = monitor.FeedKeyEvent(0x1B, true, externalHandle);
                    monitor.FeedKeyEvent(0x1B, false, externalHandle);
                    await app.Dispatcher.InvokeAsync(() => { }, DispatcherPriority.Background);
                    bool noPlainEscCancel = !plainEscSwallowed && !events.Contains("cancel");

                    monitor.FeedKeyEvent(0xA0, true, externalHandle); // LShift down
                    bool shiftEscSwallowed = monitor.FeedKeyEvent(0x1B, true, externalHandle);
                    monitor.FeedKeyEvent(0x1B, false, externalHandle);
                    monitor.FeedKeyEvent(0xA0, false, externalHandle);
                    monitor.IsRecordingActive = false;
                    monitor.IsHandsFreeActive = false;

                    await app.Dispatcher.InvokeAsync(() => { }, DispatcherPriority.Background);
                    bool simOk = swallowedStart && swallowedRepeat && swallowedStop
                        && events.Contains("hold-start:dictate_hold")
                        && events.Count(e => e == "hold-end:dictate_hold") == 2
                        && noPlainEscCancel
                        && shiftEscSwallowed
                        && events.Count(e => e == "cancel") == 1
                        && events.Count(e => e == "toggle:dictate:dictate_toggle") == 1
                        && events.Contains("stop")
                        && events.Contains("toggle:polish:polish_toggle")
                        && events.Contains("toggle:note:voice_note_toggle")
                        && events.Contains("toggle:preset:preset:custom-1")
                        && events.Contains("instant:retranscribe");
                    checks.Add(("Hold vs Toggle vs Tool shortcut dispatch simulation", simOk, string.Join(", ", events)));
                }

                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTab('notes')");
                await Task.Delay(140);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window-notes.png"));
                var notesState = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool notesOk = notesState.GetProperty("notesCount").GetInt32() == 1
                    && notesState.GetProperty("meetingsCount").GetInt32() == 1;
                checks.Add(("Notes and Meetings view rendered", notesOk, $"notes={notesState.GetProperty("notesCount").GetInt32()}, meetings={notesState.GetProperty("meetingsCount").GetInt32()}"));

                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTab('cloud')");
                await Task.Delay(140);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window-phone-cloud.png"));
                await mainWindow.EvalTestAsync("window.__typebridgeTest.setDbMode('supabase')");
                await Task.Delay(50);
                var supaDom = await mainWindow.EvalTestAsync("({ visible: !!document.querySelector('[data-testid=\"db-panel-supabase\"]') })");
                bool supabaseVisible = supaDom.GetProperty("visible").GetBoolean();
                await mainWindow.EvalTestAsync("window.__typebridgeTest.setDbMode('webhook')");
                await Task.Delay(50);
                var hookDom = await mainWindow.EvalTestAsync("({ visible: !!document.querySelector('[data-testid=\"db-panel-webhook\"]') })");
                bool webhookVisible = hookDom.GetProperty("visible").GetBoolean();
                await mainWindow.EvalTestAsync("window.__typebridgeTest.setDbMode('convex')");
                await Task.Delay(50);
                var cloudDom = await mainWindow.EvalTestAsync("({ googleBtn: !!document.querySelector('[data-testid=\"google-signin-btn\"]'), tapBtn: !!document.querySelector('[data-testid=\"tap-convex-btn\"]'), convexVisible: !!document.querySelector('[data-testid=\"db-panel-convex\"]'), pcToPcVisible: !!document.querySelector('[data-testid=\"pc-to-pc-section\"]') && !!document.querySelector('[data-testid=\"pair-code-input\"]'), ttlItems: document.querySelectorAll('[data-testid=\"guest-ttl-control\"] [role=\"radio\"]').length })");
                bool phoneCloudOk = cloudDom.GetProperty("ttlItems").GetInt32() == 3
                    && cloudDom.GetProperty("pcToPcVisible").GetBoolean();
                checks.Add(("Phone Cloud Mesh, PC-to-PC Pairing and Guest TTL controls rendered", phoneCloudOk, $"ttlCount={cloudDom.GetProperty("ttlItems").GetInt32()}, pcToPc={cloudDom.GetProperty("pcToPcVisible").GetBoolean()}"));

                bool onboardingOk = cloudDom.GetProperty("googleBtn").GetBoolean()
                    && cloudDom.GetProperty("tapBtn").GetBoolean()
                    && supabaseVisible
                    && webhookVisible
                    && cloudDom.GetProperty("convexVisible").GetBoolean();
                checks.Add(("Student Google Sign-In, Tap-to-Connect Convex and BYODB UI rendered", onboardingOk, $"supa={supabaseVisible}, hook={webhookVisible}"));

                await mainWindow.EvalTestAsync("window.__typebridgeTest.setTab('settings')");
                await Task.Delay(140);
                await mainWindow.CaptureScreenshotAsync(Path.Combine(outputDirectory, "main-window-settings.png"));

                var nonEditor = AutomationElement.FromHandle(nonEditableButton.Handle);
                checks.Add(("Button rejected as a paste destination",
                    NativeInsertion.ResolveEditable(nonEditor, out _) == null, ""));

                // 8. Hands-free voice activation defaults (Bridgy / that's it), live UI phrase customization, hidden-bar reveal, ring/pipe buffers, matcher rules, and SAPI stream test
                service.StartupGraceElapsed = false;
                var voiceInitState = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool voiceDefaultOn = service.Preferences.VoiceActivationEnabled
                    && service.Preferences.VoiceWakePhrase == VoiceCommandConfig.DefaultWakePhrase
                    && service.Preferences.VoiceStopPhrase == VoiceCommandConfig.DefaultStopPhrase
                    && voiceInitState.GetProperty("voiceActivationEnabled").GetBoolean()
                    && voiceInitState.GetProperty("wakePhrase").GetString() == VoiceCommandConfig.DefaultWakePhrase
                    && voiceInitState.GetProperty("stopPhrase").GetString() == VoiceCommandConfig.DefaultStopPhrase
                    && floatingBar.VoiceActivationLabel == service.GetVoiceMenuLabel();
                var snapVoiceOn = service.GetTrayStatusSnapshot();
                service.SetVoiceActivationEnabled(false);
                await Task.Delay(90);
                ApplicationDoEvents();
                var snapVoiceOff = service.GetTrayStatusSnapshot();
                var voiceOffUi = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool voiceOffSynced = !service.Preferences.VoiceActivationEnabled
                    && !voiceOffUi.GetProperty("voiceActivationEnabled").GetBoolean()
                    && !floatingBar.VoiceActivationChecked;
                service.SetVoiceActivationEnabled(true);
                await Task.Delay(90);
                ApplicationDoEvents();
                var voiceOnUi = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool voiceOnSynced = service.Preferences.VoiceActivationEnabled
                    && voiceOnUi.GetProperty("voiceActivationEnabled").GetBoolean()
                    && floatingBar.VoiceActivationChecked;
                bool trayVoiceTextOk = snapVoiceOn.ShortStatus.Contains(VoiceCommandConfig.DefaultWakePhrase, StringComparison.Ordinal)
                    && !snapVoiceOff.ShortStatus.Contains("אמרו " + VoiceCommandConfig.DefaultWakePhrase, StringComparison.Ordinal);

                // Live UI customization and reset via WebView2 Studio Hub
                await mainWindow.EvalTestAsync("window.__typebridgeTest.setVoicePhrases('Jarvis', 'over and out')");
                await Task.Delay(90);
                ApplicationDoEvents();
                var snapCustomVoice = service.GetTrayStatusSnapshot();
                bool customSavedOk = service.Preferences.VoiceWakePhrase == "Jarvis"
                    && service.Preferences.VoiceStopPhrase == "over and out"
                    && snapCustomVoice.ShortStatus.Contains("Jarvis", StringComparison.Ordinal)
                    && floatingBar.VoiceActivationLabel.Contains("Jarvis", StringComparison.Ordinal)
                    && floatingBar.VoiceActivationLabel.Contains("over and out", StringComparison.Ordinal);

                await mainWindow.EvalTestAsync("window.__typebridgeTest.resetVoicePhrases()");
                await Task.Delay(90);
                ApplicationDoEvents();
                var voiceResetUi = await mainWindow.EvalTestAsync("window.__typebridgeTest.getState()");
                bool resetRestoredOk = service.Preferences.VoiceWakePhrase == VoiceCommandConfig.DefaultWakePhrase
                    && service.Preferences.VoiceStopPhrase == VoiceCommandConfig.DefaultStopPhrase
                    && voiceResetUi.GetProperty("wakePhrase").GetString() == VoiceCommandConfig.DefaultWakePhrase
                    && voiceResetUi.GetProperty("stopPhrase").GetString() == VoiceCommandConfig.DefaultStopPhrase
                    && floatingBar.VoiceActivationLabel == service.GetVoiceMenuLabel();

                floatingBar.SetDisplayMode("hidden");
                bool hiddenAtIdle = !floatingBar.IsVisible;
                floatingBar.ShowRecording(true, "Scribe v3", "אמרו \"that's it\" לסיום", "מזהה דיבור", forceVisible: true);
                ApplicationDoEvents();
                bool forceRevealOverHidden = floatingBar.IsVisible && floatingBar.CurrentState == FloatingBarState.Recording;
                floatingBar.CollapseImmediately();
                bool rehiddenAfterCollapse = !floatingBar.IsVisible;
                floatingBar.SetDisplayMode("pill");

                var ring = new CircularPcmBuffer(10);
                ring.Write(new byte[] { 1, 2, 3, 4, 5, 6 }, 0, 6);
                ring.Write(new byte[] { 7, 8, 9, 10, 11, 12 }, 0, 6);
                byte[] ringTail = ring.ReadTail(4);
                bool ringOk = ring.StoredBytes == 10 && ringTail.SequenceEqual(new byte[] { 9, 10, 11, 12 });

                bool pipeOk;
                using (var pipe = new PipePcmStream(maxQueuedChunks: 4))
                {
                    bool seekOk = pipe.CanSeek && pipe.CanRead && pipe.Length > 0;
                    pipe.Position = 128;
                    pipe.Push(new byte[] { 10, 20, 30, 40 }, 4);
                    pipe.Complete();
                    byte[] outBuf = new byte[8];
                    int r1 = pipe.Read(outBuf, 0, outBuf.Length);
                    int r2 = pipe.Read(outBuf, 0, outBuf.Length);
                    pipeOk = seekOk && r1 == 4 && r2 == 0
                        && outBuf[0] == 10 && outBuf[1] == 20 && outBuf[2] == 30 && outBuf[3] == 40;
                }

                // Default (Bridgy / that's it) matcher checks
                var wakeBridgyHello = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "bridgy hello", Confidence = 0.80f } }, isHypothesis: false);
                var wakeHeyBridgie = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "hey bridgie", Confidence = 0.72f } }, isHypothesis: false);
                var wakeBridgeFalse = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "bridge over water", Confidence = 0.90f } }, isHypothesis: false);
                var stopThatsIt = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "stop_exact", Text = "that's it", Confidence = 0.75f } });
                var stopThatsItMidGuard = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "I think that's it for today", Confidence = 0.90f } });
                var stopThatsNotGuard = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "that is not it", Confidence = 0.90f } });

                // Custom multi-phrase matcher checks
                var customCfg = VoiceCommandConfig.Create("Jarvis, Computer", "over and out, stop now");
                var wakeCustomComp = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "computer open email", Confidence = 0.80f } }, isHypothesis: false, customCfg);
                var wakeCustomHey = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "hey jarvis", Confidence = 0.78f } }, isHypothesis: false, customCfg);
                var stopCustomOver = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "stop_suffix", Text = "send it over and out", Confidence = 0.75f } }, customCfg);
                var stopCustomNotGuard = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "do not stop now", Confidence = 0.92f } }, customCfg);

                // Legacy (TypeBridge / I finished) matcher checks
                var legacyCfg = VoiceCommandConfig.Create("TypeBridge", "I finished");
                var wakeHello = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "type bridge hello", Confidence = 0.80f } }, isHypothesis: false, legacyCfg);
                var wakeHey = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "hey type bridge", Confidence = 0.72f } }, isHypothesis: false, legacyCfg);
                var wakeFalse = VoiceCommandMatcher.EvaluateWake(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "type script bridge", Confidence = 0.90f } }, isHypothesis: false, legacyCfg);
                var stopExact = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "stop_exact", Text = "I finished", Confidence = 0.75f } }, legacyCfg);
                var stopClauseGuard = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "the build is finished", Confidence = 0.95f } }, legacyCfg);
                var stopNotGuard = VoiceCommandMatcher.EvaluateStop(new[] { new VoicePhraseCandidate { GrammarName = "dictation", Text = "I am not finished", Confidence = 0.95f } }, legacyCfg);

                bool matcherOk = wakeBridgyHello.Matched && wakeBridgyHello.HasTrailingSpeech
                    && wakeHeyBridgie.Matched
                    && !wakeBridgeFalse.Matched
                    && stopThatsIt.Matched
                    && !stopThatsItMidGuard.Matched
                    && !stopThatsNotGuard.Matched
                    && wakeCustomComp.Matched && wakeCustomComp.HasTrailingSpeech
                    && wakeCustomHey.Matched
                    && stopCustomOver.Matched
                    && !stopCustomNotGuard.Matched
                    && wakeHello.Matched && wakeHello.HasTrailingSpeech
                    && wakeHey.Matched
                    && !wakeFalse.Matched
                    && stopExact.Matched
                    && !stopClauseGuard.Matched
                    && !stopNotGuard.Matched;

                var enRecognizer = VoiceActivationMonitor.FindEnglishRecognizer();
                bool sapiSupportMatches;
                using (var probeMonitor = new VoiceActivationMonitor())
                {
                    sapiSupportMatches = probeMonitor.IsSupported == (enRecognizer != null);
                }
                bool sapiWakeOk = true;
                bool sapiStopOk = true;
                bool sapiGuardOk = true;
                bool sapiCustomOk = true;
                string sapiDetail = enRecognizer == null ? "no_en_recognizer" : "checked";
                if (enRecognizer != null)
                {
                    try
                    {
                        using var synth = new SpeechSynthesizer();
                        var enVoice = synth.GetInstalledVoices()
                            .FirstOrDefault(v => v.Enabled && v.VoiceInfo.Culture.Name.StartsWith("en", StringComparison.OrdinalIgnoreCase));
                        if (enVoice != null)
                        {
                            synth.SelectVoice(enVoice.VoiceInfo.Name);
                            byte[] SynthPcm(string phrase)
                            {
                                using var ms = new MemoryStream();
                                synth.SetOutputToAudioStream(ms, new SpeechAudioFormatInfo(DesktopAudioRecorder.DefaultSampleRate, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
                                synth.Speak(phrase);
                                return ms.ToArray();
                            }
                            byte[] pcmWake = SynthPcm("Bridgy");
                            byte[] pcmStop = SynthPcm("that's it");
                            byte[] pcmGuard = SynthPcm("I think that's it for today");
                            bool singleWake = VoiceActivationMonitor.RunSyntheticStreamCheck(pcmWake).Wake;
                            bool singleStop = VoiceActivationMonitor.RunSyntheticStreamCheck(pcmStop).Stop;
                            bool singleGuard = !VoiceActivationMonitor.RunSyntheticStreamCheck(pcmGuard).Stop;
                            var multi = VoiceActivationMonitor.RunChunkedMultiStreamCheck(pcmWake, pcmGuard, pcmStop);
                            sapiWakeOk = singleWake && multi.StreamStayedAlive && multi.Wake;
                            sapiStopOk = singleStop && multi.Stop;
                            sapiGuardOk = singleGuard && multi.GuardBlocked;

                            var sapiCustomCfg = VoiceCommandConfig.Create("Computer", "over and out");
                            bool customWake = VoiceActivationMonitor.RunSyntheticStreamCheck(SynthPcm("Computer"), sapiCustomCfg).Wake;
                            bool customStop = VoiceActivationMonitor.RunSyntheticStreamCheck(SynthPcm("over and out"), sapiCustomCfg).Stop;
                            sapiCustomOk = customWake && customStop;
                            sapiDetail = $"voice={enVoice.VoiceInfo.Name}, single={singleWake}/{singleStop}/{singleGuard}, multi={multi.StreamStayedAlive}/{multi.Wake}/{multi.GuardBlocked}/{multi.Stop}, custom={customWake}/{customStop}";
                        }
                        else
                        {
                            sapiDetail = "no_en_tts_voice";
                        }
                    }
                    catch (Exception ex)
                    {
                        sapiDetail = "tts_unavailable:" + ex.Message;
                    }
                }

                bool voiceActivationOk = voiceDefaultOn && voiceOffSynced && voiceOnSynced && trayVoiceTextOk
                    && customSavedOk && resetRestoredOk
                    && hiddenAtIdle && forceRevealOverHidden && rehiddenAfterCollapse
                    && ringOk && pipeOk && matcherOk
                    && sapiSupportMatches && sapiWakeOk && sapiStopOk && sapiGuardOk && sapiCustomOk;
                checks.Add(("Voice activation defaults (Bridgy / that's it), live custom phrases, hidden-bar reveal, buffers, matcher, and SAPI stream", voiceActivationOk,
                    $"defaultOn={voiceDefaultOn}, toggle={voiceOffSynced}/{voiceOnSynced}, trayText={trayVoiceTextOk}, customUi={customSavedOk}/{resetRestoredOk}, forceReveal={hiddenAtIdle}/{forceRevealOverHidden}/{rehiddenAfterCollapse}, ring={ringOk}, pipe={pipeOk}, matcher={matcherOk}, supportMatch={sapiSupportMatches}, sapi=[{sapiDetail}]"));

                string silentFailureText = BridgeService.DescribeHistoryFailure(new DesktopHistoryItem
                {
                    Error = "ALL_PROVIDERS_FAILED",
                    Candidates = new List<CandidateResultInfo>
                    {
                        new CandidateResultInfo { Provider = "elevenlabs", Error = "EMPTY_TRANSCRIPT" },
                        new CandidateResultInfo { Provider = "gemini", Error = "EMPTY_TRANSCRIPT" },
                    },
                });
                string genericFailureText = BridgeService.DescribeHistoryFailure(new DesktopHistoryItem
                {
                    Error = "ALL_PROVIDERS_FAILED",
                    Candidates = new List<CandidateResultInfo>
                    {
                        new CandidateResultInfo { Provider = "qwen", Error = "PROVIDER_HTTP_400" },
                    },
                });
                bool failureDescribeOk = silentFailureText.Contains("לא זוהה דיבור", StringComparison.Ordinal)
                    && genericFailureText == BridgeService.Explain("ALL_PROVIDERS_FAILED");
                checks.Add(("History failure diagnostics distinguish silent recordings", failureDescribeOk,
                    $"silent='{silentFailureText}', generic='{genericFailureText}'"));

                // 10. Zero-lag background voice monitor: 0 bytes pushed during ambient silence and 0 spin recycles
                bool zeroLagMonitorOk = true;
                string zeroLagDetail = "unsupported";
                using (var vadMonitor = new VoiceActivationMonitor())
                {
                    if (vadMonitor.IsSupported)
                    {
                        vadMonitor.Start();
                        for (int waitIdx = 0; waitIdx < 25 && !vadMonitor.IsRunning; waitIdx++)
                        {
                            await Task.Delay(25);
                        }
                        byte[] frame = new byte[1600]; // 50ms at 16kHz 16-bit mono
                        for (int f = 0; f < 100; f++)
                        {
                            vadMonitor.FeedPcm(frame, frame.Length, (f + 1) * frame.Length, rms: 0.003);
                        }
                        long silentBytesPushed = vadMonitor.CurrentPipeBytesPushed;
                        int silentRecycles = vadMonitor.RecycleCount;

                        vadMonitor.FeedPcm(frame, frame.Length, 101 * frame.Length, rms: 0.045);
                        long speechBytesPushed = vadMonitor.CurrentPipeBytesPushed;
                        vadMonitor.Stop();

                        zeroLagMonitorOk = vadMonitor.IsSupported
                            && silentBytesPushed == 0
                            && silentRecycles == 0
                            && speechBytesPushed >= 11520 + 1600;
                        zeroLagDetail = $"silentBytes={silentBytesPushed}, recycles={silentRecycles}, speechFlushBytes={speechBytesPushed}";
                    }
                }
                checks.Add(("Zero-lag background voice monitor: 0 bytes pushed in silence and 0 spin recycles", zeroLagMonitorOk, zeroLagDetail));

                const string editedDraft = "טיוטה ערוכה";
                const string rawDraft = "טיוטה מקורית";
                service.Preferences.DraftText = editedDraft;
                service.Preferences.RawDraftText = rawDraft;
                foreach (string state in new[] { "blocked", "uncertain" })
                {
                    // Even an older peer's receipt with the same reason must be interpreted by state.
                    service.ReportReceivedPaste(InsertionResult.Of(state, "REMOTE_SESSION_MANUAL_PASTE_REQUIRED"), "");
                    bool receiverOk = service.LastActivity.Contains(state == "blocked" ? "במכשיר השולח" : "בדקו")
                        && service.Preferences.DraftText == editedDraft && service.Preferences.RawDraftText == rawDraft;
                    service.ShowDraftPasteFeedback(state, "REMOTE_SESSION_MANUAL_PASTE_REQUIRED");
                    bool senderOk = service.LastActivity.Contains(state == "blocked" ? "\"העתק\"" : "בדקו")
                        && service.Preferences.DraftText == editedDraft && service.Preferences.RawDraftText == rawDraft;
                    checks.Add(("Incoming and outgoing receipts preserve the current draft: " + state, receiverOk && senderOk, ""));
                }

                exitCode = checks.All(c => c.Passed) ? 0 : 1;
            }
            catch (Exception ex)
            {
                checks.Add(("UI self-test exception", false, ex.ToString()));
                exitCode = 1;
            }
            finally
            {
                File.WriteAllText(
                    Path.Combine(outputDirectory, "ui-self-test-report.json"),
                    JsonSerializer.Serialize(checks.Select(c => new { name = c.Name, passed = c.Passed, detail = c.Detail }), new JsonSerializerOptions { WriteIndented = true }));
                targetForm.Close();
                floatingBar.Close();
                mainWindow.Close();
                app.Shutdown(exitCode);
            }
        });

        app.Run();
        return exitCode;
    }

    private static void SaveVisualPng(Window window, string outputPath)
    {
        window.UpdateLayout();
        var source = PresentationSource.FromVisual(window);
        double dpiX = 96.0 * (source?.CompositionTarget?.TransformToDevice.M11 ?? 1.0);
        double dpiY = 96.0 * (source?.CompositionTarget?.TransformToDevice.M22 ?? 1.0);
        int width = Math.Max(1, (int)Math.Ceiling(window.ActualWidth * (dpiX / 96.0)));
        int height = Math.Max(1, (int)Math.Ceiling(window.ActualHeight * (dpiY / 96.0)));
        var rtb = new RenderTargetBitmap(width, height, dpiX, dpiY, PixelFormats.Pbgra32);
        rtb.Render(window);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(rtb));
        using var fs = File.Create(outputPath);
        encoder.Save(fs);
    }

    private static void ApplicationDoEvents() => Forms.Application.DoEvents();

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
}
