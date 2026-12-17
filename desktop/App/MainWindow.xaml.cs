using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;
using QRCoder;

namespace TypeBridge.Desktop;

public partial class MainWindow : Window
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly BridgeService service;
    private readonly FloatingBarWindow floatingBar;
    private readonly DispatcherTimer snapshotDebounceTimer;
    private readonly TaskCompletionSource<bool> webReadyTcs = new(TaskCreationOptions.RunContinuationsAsynchronously);

    private bool webReady;
    private string pendingNavigationTab = "";
    private string capturingShortcutId = "";
    private bool capturingPresetShortcut;
    private string presetShortcutDraft = "";
    private string qrDataUrl = "";
    private string qrPairCode = "";
    private string qrHint = "צרו קוד QR או העתיקו קוד חיבור למחשב אחר או לטלפון אורח.";
    private long qrExpiresAt;
    private string qrTtl = "3h";
    private bool remoteRelayOnline;
    private List<object> localDevices = new();
    private List<AudioInputDeviceInfo> cachedMicrophones = new();

    public MainWindow(BridgeService service, FloatingBarWindow floatingBar = null)
    {
        InitializeComponent();
        if (AppEntry.IsPreview) Title = "TypeBridge Preview";
        this.service = service;
        this.floatingBar = floatingBar;

        RefreshCachedMicrophones();
        SyncFloatingBarVoiceState();

        snapshotDebounceTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(45) };
        snapshotDebounceTimer.Tick += (_, _) =>
        {
            snapshotDebounceTimer.Stop();
            PushSnapshotToWeb();
        };

        PreviewKeyDown += MainWindow_PreviewKeyDown;
        SourceInitialized += (_, _) => this.service.UpdateMainWindowHandle(new WindowInteropHelper(this).Handle);
        IsVisibleChanged += (_, _) =>
        {
            if (IsVisible && webReady)
            {
                PushSnapshotToWeb();
            }
        };

        service.Changed += () => Dispatcher.BeginInvoke(() =>
        {
            SyncFloatingBarVoiceState();
            ScheduleSnapshotPush();
        });
        service.HistoryChanged += () => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.WorkspaceChanged += () => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.ShortcutsChanged += () => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.DraftUpdated += () => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.DictationStateChanged += (_, _) => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.PlaybackStateChanged += _ => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.LensAnswered += _ => Dispatcher.BeginInvoke(ScheduleSnapshotPush);
        service.LensWindowRequested += snap => Dispatcher.BeginInvoke(() =>
        {
            ScheduleSnapshotPush();
            PostToWeb(new { type = "lensOpened", target = snap?.WindowTitle ?? "" });
        });
        service.AudioLevelUpdated += (rms, bars, elapsed) => Dispatcher.BeginInvoke(() =>
        {
            if (!webReady || !IsVisible) return;
            PostToWeb(new
            {
                type = "waveform",
                rms,
                bars,
                elapsedText = FloatingBarWindow.FormatElapsed(elapsed),
            });
        });
        service.LivePreviewUpdated += text => Dispatcher.BeginInvoke(() =>
        {
            if (!webReady) return;
            PostToWeb(new
            {
                type = "livePreview",
                text = text ?? "",
            });
        });

        _ = InitializeWebViewAsync();
    }

    public void OpenSettingsTab()
    {
        if (webReady)
        {
            PostToWeb(new { type = "navigate", tab = "settings" });
        }
        else
        {
            pendingNavigationTab = "settings";
        }
    }

    public async Task WaitUntilReadyAsync(int timeoutMs = 15000)
    {
        var completed = await Task.WhenAny(webReadyTcs.Task, Task.Delay(timeoutMs));
        if (completed != webReadyTcs.Task)
        {
            throw new TimeoutException("WebView2 Hub failed to finish loading within timeout.");
        }
        await Task.Delay(80);
    }

    public async Task<JsonElement> EvalTestAsync(string jsExpression)
    {
        await WaitUntilReadyAsync();
        string raw = await HubWebView.CoreWebView2.ExecuteScriptAsync(jsExpression);
        if (string.IsNullOrWhiteSpace(raw) || raw == "null" || raw == "undefined")
        {
            using var emptyDoc = JsonDocument.Parse("{}");
            return emptyDoc.RootElement.Clone();
        }
        using var doc = JsonDocument.Parse(raw);
        return doc.RootElement.Clone();
    }

    public async Task CaptureScreenshotAsync(string outputPath)
    {
        if (webReady && HubWebView.CoreWebView2 != null)
        {
            using var fs = File.Create(outputPath);
            await HubWebView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
            return;
        }

        UpdateLayout();
        var source = PresentationSource.FromVisual(this);
        double dpiX = 96.0 * (source?.CompositionTarget?.TransformToDevice.M11 ?? 1.0);
        double dpiY = 96.0 * (source?.CompositionTarget?.TransformToDevice.M22 ?? 1.0);
        int width = Math.Max(1, (int)Math.Ceiling(ActualWidth * (dpiX / 96.0)));
        int height = Math.Max(1, (int)Math.Ceiling(ActualHeight * (dpiY / 96.0)));
        var rtb = new RenderTargetBitmap(width, height, dpiX, dpiY, PixelFormats.Pbgra32);
        rtb.Render(this);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(rtb));
        using var fallbackStream = File.Create(outputPath);
        encoder.Save(fallbackStream);
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            string userDataDir = Path.Combine(service.Data, "webview2");
            Directory.CreateDirectory(userDataDir);
            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await HubWebView.EnsureCoreWebView2Async(env);

            var settings = HubWebView.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;

            string webDir = ResolveWebAssetsDirectory();
            HubWebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                "typebridge.local",
                webDir,
                CoreWebView2HostResourceAccessKind.Allow);

            HubWebView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
            HubWebView.CoreWebView2.NavigationCompleted += (_, args) =>
            {
                if (!args.IsSuccess)
                {
                    webReadyTcs.TrySetException(new InvalidOperationException("WebView2 navigation failed: " + args.WebErrorStatus));
                    return;
                }
                webReady = true;
                PushSnapshotToWeb();
            };

            HubWebView.CoreWebView2.Navigate("https://typebridge.local/index.html");
        }
        catch (Exception ex)
        {
            webReadyTcs.TrySetException(ex);
        }
    }

    private string ResolveWebAssetsDirectory()
    {
        string[] directCandidates =
        {
            Path.Combine(service.Root, "web"),
            Path.Combine(AppContext.BaseDirectory, "web"),
        };
        foreach (string candidate in directCandidates)
        {
            if (File.Exists(Path.Combine(candidate, "index.html")))
                return Path.GetFullPath(candidate);
        }

        DirectoryInfo cursor = new DirectoryInfo(AppContext.BaseDirectory);
        for (int i = 0; i < 6 && cursor != null; i++, cursor = cursor.Parent)
        {
            string candidate = Path.Combine(cursor.FullName, "web");
            if (File.Exists(Path.Combine(candidate, "index.html")))
                return Path.GetFullPath(candidate);
        }

        return Path.Combine(AppContext.BaseDirectory, "web");
    }

    private void SyncFloatingBarVoiceState()
    {
        if (floatingBar == null) return;
        floatingBar.VoiceActivationLabel = service.GetVoiceMenuLabel();
        floatingBar.VoiceActivationChecked = service.Preferences.VoiceActivationEnabled;
    }

    private void RefreshCachedMicrophones()
    {
        try
        {
            cachedMicrophones = DesktopAudioRecorder.GetInputDevices();
        }
        catch
        {
            cachedMicrophones = new List<AudioInputDeviceInfo>();
        }
    }

    private void ScheduleSnapshotPush()
    {
        if (!webReady) return;
        if (!IsVisible) return;
        if (!snapshotDebounceTimer.IsEnabled)
        {
            snapshotDebounceTimer.Start();
        }
    }

    private void PushSnapshotToWeb()
    {
        if (!webReady || HubWebView.CoreWebView2 == null) return;
        if (qrExpiresAt > 0 && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > qrExpiresAt)
        {
            qrDataUrl = "";
            qrPairCode = "";
            qrHint = "הקוד פג תוקף. צרו קוד חיבור חדש.";
            qrExpiresAt = 0;
        }
        PostToWeb(new
        {
            type = "snapshot",
            data = BuildSnapshotObject(),
        });
    }

    private void PostToWeb(object message)
    {
        if (!webReady || HubWebView.CoreWebView2 == null) return;
        string json = JsonSerializer.Serialize(message, JsonOpts);
        HubWebView.CoreWebView2.PostWebMessageAsJson(json);
    }

    private object BuildSnapshotObject()
    {
        BridgeService.EnsureDefaultShortcuts(service.Preferences);
        var prefs = service.Preferences;
        var traySnap = service.GetTrayStatusSnapshot();

        bool startAtLogin = false;
        try
        {
            using var startup = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");
            startAtLogin = !AppEntry.IsPreview && startup?.GetValue("TypeBridge") != null;
        }
        catch { }

        string bundledNode = Path.Combine(AppContext.BaseDirectory, "runtime", "node.exe");
        string mcpJson = JsonSerializer.Serialize(new
        {
            mcpServers = new Dictionary<string, object>
            {
                [AppEntry.IsPreview ? "typebridge-preview" : "typebridge"] = new
                {
                    command = File.Exists(bundledNode) ? bundledNode : "node",
                    args = new[] { Path.Combine(service.Root, "server", "mcp.mjs") },
                    env = new
                    {
                        TYPEBRIDGE_MCP_PORT = service.Port.ToString(System.Globalization.CultureInfo.InvariantCulture),
                        TYPEBRIDGE_DATA = service.Data,
                    },
                },
            },
        }, new JsonSerializerOptions { WriteIndented = true });

        var historyRows = service.HistoryItems.Select(item =>
        {
            bool failed = string.Equals(item.Status, "failed", StringComparison.OrdinalIgnoreCase);
            bool cloudSynced = !string.IsNullOrWhiteSpace(item.CloudId);
            string timeText = DateTimeOffset.TryParse(item.CreatedAt, out var dt)
                ? dt.ToLocalTime().ToString("dd/MM HH:mm:ss")
                : "";
            string providerSummary = item.Candidates != null && item.Candidates.Count > 0
                ? string.Join(", ", item.Candidates.Select(c => c.Provider).Where(s => !string.IsNullOrWhiteSpace(s)).Distinct())
                : (item.Providers != null && item.Providers.Count > 0 ? string.Join(", ", item.Providers) : "אוטומטי");
            string sourceLabel = item.Source == "phone" ? "טלפון" : "מחשב";
            string appTag = !string.IsNullOrWhiteSpace(item.AppContext?.AppName) ? $" · {item.AppContext.AppName}" : "";
            string body = failed
                ? "התמלול נכשל (" + BridgeService.DescribeHistoryFailure(item) + "). ההקלטה שמורה ואפשר להאזין או לתמלל מחדש."
                : (!string.IsNullOrWhiteSpace(item.Output) ? item.Output : item.Transcript);
            string id = string.IsNullOrWhiteSpace(item.Id) ? item.RequestId : item.Id;
            string statusLabel = item.Error == "RECORDING_CANCELED_SAVED"
                ? "בוטל · שמור לשחזור"
                : (failed ? "נכשל · שמור לשחזור" : (item.NeedsReview ? "דורש בדיקה" : "הושלם"));

            return new
            {
                id,
                createdAt = item.CreatedAt ?? "",
                titleLine = $"{sourceLabel}{appTag} · {providerSummary}",
                metaLine = timeText + (item.LatencyMs > 0 ? $" · {item.LatencyMs}ms" : ""),
                bodyText = body ?? "",
                outputText = item.Output ?? item.Transcript ?? "",
                status = failed ? "failed" : "completed",
                errorCode = item.Error ?? "",
                statusLabel,
                hasAudio = item.HasAudio,
                cloudSynced,
            };
        }).ToList();

        var meetingRows = service.MeetingItems.Select(m =>
        {
            var sb = new StringBuilder();
            if (!string.IsNullOrWhiteSpace(m.Summary)) sb.AppendLine(m.Summary.Trim());
            if (m.ActionItems != null && m.ActionItems.Count > 0)
            {
                sb.AppendLine();
                sb.AppendLine("משימות:");
                foreach (var a in m.ActionItems) sb.AppendLine("• " + a);
            }
            if (m.Decisions != null && m.Decisions.Count > 0)
            {
                sb.AppendLine();
                sb.AppendLine("החלטות:");
                foreach (var d in m.Decisions) sb.AppendLine("• " + d);
            }
            string dt = DateTimeOffset.TryParse(m.CreatedAt, out var parsed)
                ? parsed.ToLocalTime().ToString("dd/MM/yyyy HH:mm")
                : "";
            return new
            {
                id = m.Id,
                title = string.IsNullOrWhiteSpace(m.Title) ? "פגישה מוקלטת" : m.Title,
                metaLine = dt + (m.DurationSec > 0 ? $" · {Math.Round(m.DurationSec)} שניות" : ""),
                summary = m.Summary ?? "",
                summaryBody = sb.ToString().Trim(),
            };
        }).ToList();

        var cl = service.CloudLink ?? new CloudLinkStatusInfo();
        var cloudDevices = (cl.Devices ?? new List<CloudDeviceInfo>()).Select(d =>
        {
            string kindLabel = d.Kind == "phone" ? "טלפון" : "מחשב";
            string stateLabel = d.IsSelf ? "המכשיר הזה" : (d.Online ? "מחובר כעת" : "לא מקוון");
            return new
            {
                id = d.Id,
                name = string.IsNullOrWhiteSpace(d.Name) ? kindLabel : d.Name,
                kind = d.Kind,
                detailLine = $"{kindLabel} · {stateLabel}",
                canSend = !d.IsSelf && d.Online,
                canRevoke = !d.IsSelf,
            };
        }).ToList();

        var guestRows = (cl.HostedGuests ?? new List<CloudGuestSessionInfo>())
            .Where(g => g.Active)
            .Select(g =>
            {
                string ttlDesc = g.TtlKind switch
                {
                    "permanent" => "חיבור קבוע",
                    "24h" => "24 שעות",
                    _ => "3 שעות",
                };
                string expDesc = g.ExpiresAt.HasValue && g.TtlKind != "permanent"
                    ? "עד " + DateTimeOffset.FromUnixTimeMilliseconds(g.ExpiresAt.Value).ToLocalTime().ToString("dd/MM HH:mm")
                    : "ללא הגבלת זמן";
                return new
                {
                    sessionId = g.SessionId,
                    guestDeviceName = string.IsNullOrWhiteSpace(g.GuestDeviceName) ? "טלפון אורח" : g.GuestDeviceName,
                    expirySummary = $"{ttlDesc} · {expDesc}",
                };
            }).ToList();

        object guestTargetObj = null;
        if (cl.GuestTarget?.Active == true)
        {
            string ttlDesc = cl.GuestTarget.TtlKind switch
            {
                "permanent" => "חיבור קבוע",
                "24h" => "24 שעות",
                _ => "3 שעות",
            };
            string expDesc = cl.GuestTarget.ExpiresAt.HasValue && cl.GuestTarget.TtlKind != "permanent"
                ? "עד " + DateTimeOffset.FromUnixTimeMilliseconds(cl.GuestTarget.ExpiresAt.Value).ToLocalTime().ToString("dd/MM HH:mm")
                : "ללא הגבלת זמן";
            guestTargetObj = new
            {
                active = true,
                sessionId = cl.GuestTarget.SessionId ?? "",
                hostDeviceId = cl.GuestTarget.HostDeviceId ?? "",
                hostName = string.IsNullOrWhiteSpace(cl.GuestTarget.HostName) ? "מחשב יעד" : cl.GuestTarget.HostName,
                ttlKind = cl.GuestTarget.TtlKind ?? "3h",
                expiresAt = cl.GuestTarget.ExpiresAt,
                hostOnline = cl.GuestTarget.HostOnline,
                expirySummary = $"{ttlDesc} · {expDesc}",
            };
        }

        var lensSnap = service.PendingLensSnapshot;
        string lensTargetSummary = lensSnap == null
            ? "לכדו את החלון הפעיל ושאלו כל שאלה על מה שמופיע על המסך."
            : (string.IsNullOrWhiteSpace(lensSnap.WindowTitle)
                ? "נלכד צילום מסך פעיל. כתבו שאלה ולחצו 'שאל'."
                : $"נלכד חלון: {lensSnap.AppName} | {lensSnap.WindowTitle}");

        return new
        {
            version = typeof(MainWindow).Assembly.GetName().Version?.ToString(3) ?? "",
            platform = "windows",
            preview = AppEntry.IsPreview,
            update = new
            {
                available = service.UpdateAvailable,
                latest = service.UpdateLatestVersion,
                current = typeof(MainWindow).Assembly.GetName().Version?.ToString(3) ?? "",
                installing = service.UpdateInstalling,
                progress = service.UpdateProgress,
                error = service.UpdateError,
            },
            status = service.Status,
            lastActivity = service.LastActivity,
            paused = service.Paused,
            healthState = traySnap.State.ToString(),
            isDictating = service.IsDictating,
            isMeetingRecording = service.IsMeetingRecording,
            isTranscribing = service.IsTranscribing,
            pendingRecordings = service.PendingRecordings,
            retryingHistoryId = service.RetryingHistoryId,
            liveState = service.LiveState,
            canUndoPolish = service.CanUndoPolish,
            playingHistoryId = service.PlayingHistoryId ?? "",
            capturingShortcutId,
            capturingPresetShortcut,
            presetShortcutDraft,
            startAtLogin,
            mcpConfigJson = mcpJson,
            preferences = new
            {
                selectedProviders = prefs.SelectedProviders ?? new List<string> { "elevenlabs" },
                language = string.IsNullOrWhiteSpace(prefs.Language) ? "he" : prefs.Language,
                mode = string.IsNullOrWhiteSpace(prefs.Mode) ? "dictation" : prefs.Mode,
                targetLanguage = string.IsNullOrWhiteSpace(prefs.TargetLanguage) ? "en" : prefs.TargetLanguage,
                fastChinese = prefs.FastChinese,
                selectedMicrophoneId = prefs.SelectedMicrophoneId,
                selectedPresetId = prefs.SelectedPresetId ?? "",
                floatingBarMode = service.GetEffectiveFloatingBarMode(),
                voiceActivationEnabled = prefs.VoiceActivationEnabled,
                voiceWakePhrase = prefs.VoiceWakePhrase ?? VoiceCommandConfig.DefaultWakePhrase,
                voiceStopPhrase = prefs.VoiceStopPhrase ?? VoiceCommandConfig.DefaultStopPhrase,
                instantPaste = prefs.InstantPaste,
                autoDuckAudio = prefs.AutoDuckAudio,
                autoToneMatch = prefs.AutoToneMatch,
                voiceCommandOnSelection = prefs.VoiceCommandOnSelection,
                autoLearnEdits = service.CanLearnHostedEdits,
                cloudSyncEnabled = prefs.CloudSyncEnabled,
                doubleTapCtrlToggle = prefs.DoubleTapCtrlToggle,
                casualStyle = BridgeService.NormalizeCasualStyle(prefs.CasualStyle),
                liveMode = BridgeService.NormalizeLiveMode(prefs.LiveMode),
                liveLanguages = prefs.LiveLanguages ?? new List<string> { "en" },
                isCurrentLanguageLive = service.ShouldUseLiveForLanguage(prefs.Language),
                pasteTargetMode = BridgeService.NormalizePasteTargetMode(prefs.PasteTargetMode),
                pasteTargetDeviceId = prefs.PasteTargetDeviceId ?? "",
                pasteTargetLabel = prefs.PasteTargetLabel ?? "",
                draftText = prefs.DraftText ?? "",
                shortcuts = (prefs.Shortcuts ?? new List<ShortcutBindingPreference>()).Select(s => new
                {
                    id = s.Id,
                    label = s.Label,
                    description = s.Description,
                    gesture = s.Gesture,
                    behavior = s.Behavior,
                    enabled = s.Enabled,
                }).ToList(),
            },
            shortcutHints = new
            {
                holdGesture = service.GetPrimaryHoldGesture(),
                toggleGesture = service.GetPrimaryToggleGesture(),
                voiceLabel = service.GetVoiceMenuLabel(),
                primaryWake = service.GetPrimaryWakeDisplay(),
                primaryStop = service.GetPrimaryStopDisplay(),
            },
            microphones = cachedMicrophones.Select(m => new { deviceId = m.DeviceId, name = m.Name }).ToList(),
            providers = service.AvailableProviders.Select(p => new
            {
                id = p.Id,
                label = p.Label,
                model = p.Model,
                configured = p.Configured,
            }).ToList(),
            history = historyRows,
            dictionary = service.DictionaryItems.Select(d => new
            {
                id = d.Id,
                term = d.Term,
                replacement = d.Replacement,
                autoLearned = d.AutoLearned,
            }).ToList(),
            snippets = service.SnippetItems.Select(s => new
            {
                id = s.Id,
                trigger = s.Trigger,
                expansion = s.Expansion,
                enabled = s.Enabled,
            }).ToList(),
            presets = service.PresetItems.Select(p => new
            {
                id = p.Id,
                name = p.Name,
                prompt = p.Prompt,
                shortcut = p.Shortcut,
                builtin = p.Builtin,
            }).ToList(),
            notes = service.NoteItems.Select(n => new
            {
                id = n.Id,
                title = n.Title,
                content = n.Content,
                pinned = n.Pinned,
                updatedAt = n.UpdatedAt,
            }).ToList(),
            meetings = meetingRows,
            stats = service.Stats ?? new WorkspaceStatsInfo(),
            account = service.Account ?? new AccountInfo(),
            providerKeys = service.ProviderKeysStatus,
            cloudStatus = service.CloudStatus ?? new CloudSyncStatusInfo(),
            cloudLink = new
            {
                enabled = cl.Enabled,
                connected = cl.Connected,
                devices = cloudDevices,
                hostedGuests = guestRows,
                guestTarget = guestTargetObj,
            },
            localDevices,
            remoteRelayOnline,
            qrInvite = new
            {
                dataUrl = qrDataUrl,
                pairCode = qrPairCode,
                hint = qrHint,
                expiresAt = qrExpiresAt,
                ttl = qrTtl,
            },
            lens = new
            {
                hasSnapshot = lensSnap != null,
                targetSummary = lensTargetSummary,
                question = service.LastLensAnswer?.Question ?? "",
                answer = service.LastLensAnswer?.Answer ?? "",
            },
        };
    }

    private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string requestId = "";
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            string type = GetStr(root, "type");
            if (type == "ready")
            {
                webReady = true;
                PushSnapshotToWeb();
                return;
            }
            if (type == "hubHydrated")
            {
                webReady = true;
                if (!string.IsNullOrEmpty(pendingNavigationTab))
                {
                    PostToWeb(new { type = "navigate", tab = pendingNavigationTab });
                    pendingNavigationTab = "";
                }
                webReadyTcs.TrySetResult(true);
                return;
            }
            if (type != "invoke") return;

            requestId = GetStr(root, "requestId");
            string action = GetStr(root, "action");
            JsonElement payload = root.TryGetProperty("payload", out var p) ? p : default;

            object result = await HandleInvokeActionAsync(action, payload);
            PostToWeb(new { type = "response", requestId, ok = true, result });
            PushSnapshotToWeb();
        }
        catch (Exception ex)
        {
            if (!string.IsNullOrEmpty(requestId))
            {
                PostToWeb(new
                {
                    type = "response",
                    requestId,
                    ok = false,
                    error = BridgeService.Explain(ex.Message),
                });
            }
            PushSnapshotToWeb();
        }
    }

    private async Task<object> HandleInvokeActionAsync(string action, JsonElement payload)
    {
        switch (action)
        {
            case "installUpdate":
                await service.InstallUpdateAsync();
                return new { ok = true };

            case "checkForUpdate":
                await service.CheckForUpdateAsync(true);
                return new { ok = true, available = service.UpdateAvailable, latest = service.UpdateLatestVersion };

            case "toggleRecord":
                if (service.IsDictating)
                {
                    await service.StopAndTranscribeAsync();
                }
                else
                {
                    IntPtr target = service.CaptureExternalTargetWindow();
                    service.StartDesktopRecording(handsFree: true, targetWindow: target, pasteOnFinish: true);
                }
                return new { ok = true };

            case "cancelRecord":
                service.CancelDesktopRecording();
                return new { ok = true };

            case "toggleMeetingRecord":
                if (service.IsDictating)
                {
                    await service.StopAndTranscribeAsync(GetStr(payload, "title").Trim());
                }
                else
                {
                    IntPtr ownHwnd = new WindowInteropHelper(this).Handle;
                    service.StartDesktopRecording(handsFree: true, targetWindow: ownHwnd, pasteOnFinish: false, meetingMode: true);
                }
                return new { ok = true };

            case "togglePause":
                service.Paused = !service.Paused;
                return new { paused = service.Paused };

            case "cycleFloatingBar":
                service.CycleFloatingBarMode();
                return new { mode = service.GetEffectiveFloatingBarMode() };

            case "setFloatingBarMode":
                service.SetFloatingBarMode(GetStr(payload, "mode", "pill"));
                return new { mode = service.GetEffectiveFloatingBarMode() };

            case "updatePreferences":
                ApplyPreferencesPatch(payload);
                return new { ok = true };

            case "updateDraft":
                service.DraftEdited();
                service.Preferences.DraftText = GetStr(payload, "text");
                service.SavePreferences();
                return new { ok = true };

            case "clearDraft":
                service.DraftEdited();
                service.Preferences.DraftText = "";
                service.Preferences.RawDraftText = "";
                service.SavePreferences();
                return new { ok = true };

            case "copyText":
            {
                string txt = GetStr(payload, "text");
                if (!string.IsNullOrEmpty(txt)) Clipboard.SetText(txt);
                return new { ok = true };
            }

            case "polishDraft":
            {
                string text = GetStr(payload, "text").Trim();
                string mode = GetStr(payload, "mode", "polish");
                if (!string.IsNullOrEmpty(text))
                {
                    await service.PolishDraftAsync(text, mode, GetStr(payload, "instruction"));
                }
                return new { ok = true };
            }

            case "undoPolish":
                service.UndoPolish();
                return new { ok = true };

            case "pasteDraft":
            {
                string text = GetStr(payload, "text").Trim();
                if (string.IsNullOrEmpty(text)) return new { ok = false };
                return new { ok = true, target = "practice", message = "הודבק בשדה התרגול" };
            }

            case "refreshHistory":
                await service.RefreshHistoryAsync();
                return new { ok = true };

            case "playHistoryAudio":
            {
                string id = GetStr(payload, "id");
                if (!string.IsNullOrWhiteSpace(id)) await service.PlayHistoryAudioAsync(id);
                return new { ok = true };
            }

            case "retranscribeHistory":
            {
                string id = GetStr(payload, "id");
                string failure = await service.RetranscribeHistoryItemAsync(id);
                if (!string.IsNullOrEmpty(failure)) throw new InvalidOperationException(failure);
                return new { ok = true };
            }

            case "syncCloudNow":
            {
                int count = await service.SyncCloudNowAsync();
                return new { count };
            }

            case "addDictionary":
            {
                string term = GetStr(payload, "term").Trim();
                string rep = GetStr(payload, "replacement").Trim();
                if (!string.IsNullOrEmpty(term))
                    await service.AddDictionaryItemAsync(term, string.IsNullOrEmpty(rep) ? term : rep);
                return new { ok = true };
            }

            case "deleteDictionary":
            {
                string id = GetStr(payload, "id");
                if (!string.IsNullOrEmpty(id)) await service.DeleteDictionaryItemAsync(id);
                return new { ok = true };
            }

            case "importDictionaryCsv":
            {
                var dlg = new OpenFileDialog { Filter = "CSV files (*.csv)|*.csv|All files (*.*)|*.*" };
                if (dlg.ShowDialog() != true) return new { imported = 0 };
                string csv = File.ReadAllText(dlg.FileName, Encoding.UTF8);
                int imported = await service.ImportDictionaryCsvAsync(csv);
                PostToWeb(new { type = "toast", title = $"יובאו {imported} מונחים למילון האישי" });
                return new { imported };
            }

            case "exportDictionaryCsv":
            {
                string csv = await service.ExportDictionaryCsvAsync();
                var dlg = new SaveFileDialog { Filter = "CSV files (*.csv)|*.csv", FileName = "typebridge-dictionary.csv" };
                if (dlg.ShowDialog() != true) return new { exported = false };
                File.WriteAllText(dlg.FileName, csv, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
                PostToWeb(new { type = "toast", title = "המילון יוצא לקובץ CSV" });
                return new { exported = true };
            }

            case "addSnippet":
            {
                string trig = GetStr(payload, "trigger").Trim();
                string exp = GetStr(payload, "expansion").Trim();
                if (!string.IsNullOrEmpty(trig) && !string.IsNullOrEmpty(exp))
                    await service.AddSnippetAsync(trig, exp);
                return new { ok = true };
            }

            case "deleteSnippet":
            {
                string id = GetStr(payload, "id");
                if (!string.IsNullOrEmpty(id)) await service.DeleteSnippetAsync(id);
                return new { ok = true };
            }

            case "addPreset":
            {
                string name = GetStr(payload, "name").Trim();
                string prompt = GetStr(payload, "prompt").Trim();
                string rawSc = GetStr(payload, "shortcut").Trim();
                string sc = string.IsNullOrEmpty(rawSc) ? "" : ParsedGesture.Normalize(rawSc);
                if (!string.IsNullOrEmpty(name) && !string.IsNullOrEmpty(prompt))
                {
                    await service.AddPresetAsync(name, prompt, sc);
                    presetShortcutDraft = "";
                }
                return new { ok = true };
            }

            case "deletePreset":
            {
                string id = GetStr(payload, "id");
                if (!string.IsNullOrEmpty(id)) await service.DeletePresetAsync(id);
                return new { ok = true };
            }

            case "saveNote":
            {
                string id = GetStr(payload, "id");
                string title = GetStr(payload, "title").Trim();
                string content = GetStr(payload, "content").Trim();
                bool pinned = GetBool(payload, "pinned", false);
                if (!string.IsNullOrEmpty(title) || !string.IsNullOrEmpty(content))
                    await service.SaveNoteAsync(id, title, content, pinned);
                return new { ok = true };
            }

            case "deleteNote":
            {
                string id = GetStr(payload, "id");
                if (!string.IsNullOrEmpty(id)) await service.DeleteNoteAsync(id);
                return new { ok = true };
            }

            case "summarizeMeeting":
            {
                string title = GetStr(payload, "title").Trim();
                string transcript = GetStr(payload, "transcript").Trim();
                if (!string.IsNullOrEmpty(transcript))
                    await service.SummarizeMeetingAsync(title, transcript);
                return new { ok = true };
            }

            case "deleteMeeting":
            {
                string id = GetStr(payload, "id");
                if (!string.IsNullOrEmpty(id)) await service.DeleteMeetingAsync(id);
                return new { ok = true };
            }

            case "setVoiceActivation":
                service.SetVoiceActivationEnabled(GetBool(payload, "enabled", true));
                SyncFloatingBarVoiceState();
                return new { ok = true };

            case "saveVoicePhrases":
            {
                string normWake = VoiceCommandConfig.NormalizeWakePhrase(GetStr(payload, "wakePhrase"));
                string normStop = VoiceCommandConfig.NormalizeStopPhrase(GetStr(payload, "stopPhrase"));
                service.SetVoicePhrases(normWake, normStop);
                SyncFloatingBarVoiceState();
                return new { wakePhrase = normWake, stopPhrase = normStop };
            }

            case "resetVoicePhrases":
                service.SetVoicePhrases(VoiceCommandConfig.DefaultWakePhrase, VoiceCommandConfig.DefaultStopPhrase);
                SyncFloatingBarVoiceState();
                return new { ok = true };

            case "captureShortcut":
                ToggleRowShortcutCapture(GetStr(payload, "id"));
                return new { ok = true };

            case "capturePresetShortcut":
                TogglePresetShortcutCapture();
                return new { ok = true };

            case "cancelShortcutCapture":
                capturingShortcutId = "";
                capturingPresetShortcut = false;
                service.CancelShortcutCapture();
                return new { ok = true };

            case "updateShortcutEnabled":
            {
                string id = GetStr(payload, "id");
                var item = service.Preferences.Shortcuts.FirstOrDefault(s => s.Id == id);
                if (item != null)
                {
                    item.Enabled = GetBool(payload, "enabled", true);
                    service.SavePreferences();
                }
                return new { ok = true };
            }

            case "updateShortcutBehavior":
            {
                string id = GetStr(payload, "id");
                string behavior = GetStr(payload, "behavior", "toggle");
                var item = service.Preferences.Shortcuts.FirstOrDefault(s => s.Id == id);
                if (item != null && item.Behavior != "instant" && behavior is ("hold" or "toggle"))
                {
                    item.Behavior = behavior;
                    service.SavePreferences();
                }
                return new { ok = true };
            }

            case "resetShortcuts":
                capturingShortcutId = "";
                capturingPresetShortcut = false;
                service.CancelShortcutCapture();
                service.ResetShortcutsToDefaults();
                return new { ok = true };

            case "selectMicrophone":
            {
                if (payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty("deviceId", out var devEl) && devEl.TryGetInt32(out int devId))
                {
                    service.Preferences.SelectedMicrophoneId = devId;
                    service.SavePreferences();
                }
                return new { ok = true };
            }

            case "refreshMicrophones":
                RefreshCachedMicrophones();
                return new { count = cachedMicrophones.Count };

            case "setStartAtLogin":
            {
                if (AppEntry.IsPreview) return new { enabled = false };
                bool enable = GetBool(payload, "enabled", false);
                using var startup = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");
                if (enable) startup.SetValue("TypeBridge", "\"" + Environment.ProcessPath + "\" --tray");
                else startup.DeleteValue("TypeBridge", false);
                return new { enabled = enable };
            }

            case "saveProviders":
                await service.SaveProvidersAsync(
                    GetStr(payload, "openai"),
                    GetStr(payload, "elevenlabs"),
                    GetStr(payload, "qwen"),
                    GetStr(payload, "gemini"),
                    clearAll: false,
                    vercelGateway: GetStr(payload, "vercelGateway"));
                return new { ok = true };

            case "getHostedProcessing":
                return await service.Request("/api/providers/hosted-processing");

            case "setHostedProcessing":
                return await service.Request("/api/providers/hosted-processing", new { enabled = payload.GetProperty("enabled").GetBoolean() });

            case "saveModelSettings":
            {
                var ms = new Dictionary<string, string>();
                foreach (var k in new[] { "translationModel", "translationEffort", "translationSpeed", "judgeRoute" })
                {
                    var val = GetStr(payload, k);
                    if (!string.IsNullOrWhiteSpace(val)) ms[k] = val;
                }
                await service.SaveProvidersAsync(null, null, null, null, clearAll: false, vercelGateway: null, modelSettings: ms);
                return new { ok = true };
            }

            case "clearProviders":
                await service.SaveProvidersAsync(null, null, null, null, clearAll: true);
                return new { ok = true };

            case "googleSignIn":
                await service.StartGoogleSignInAsync();
                return new { ok = true };

            case "googleSignOut":
                await service.LogoutAccountAsync();
                return new { ok = true };

            case "tapConvex":
            {
                var (_, _, userCode) = await service.TapToConnectConvexAsync();
                return new { userCode = userCode ?? "" };
            }

            case "testCloud":
            {
                var (ok, detail, _) = await service.TestDatabaseConnectionAsync();
                return new { ok, detail };
            }

            case "disconnectCloud":
                await service.DisconnectDatabaseAsync();
                return new { ok = true };

            case "copySupabaseSql":
            {
                string sql = service.CloudStatus?.SupabaseSql;
                if (string.IsNullOrWhiteSpace(sql))
                {
                    throw new InvalidOperationException("הוראות הגדרת הטבלה אינן זמינות כרגע.");
                }
                Clipboard.SetText(sql);
                return new { ok = true };
            }

            case "saveCloudConfig":
            {
                // The form sends only edited fields. Omitted credentials stay on the receiver.
                await service.ConfigureDatabaseAsync(payload);
                return new { ok = true };
            }

            case "createPairingQr":
                await GeneratePairingQrAsync(
                    GetStr(payload, "ttl", "3h"),
                    GetStr(payload, "mode", service.CloudLink?.Enabled == true ? "cloud" : "private") == "cloud");
                return new { dataUrl = qrDataUrl, pairCode = qrPairCode };

            case "copyPairingCode":
            {
                string reqTtl = GetStr(payload, "ttl", qrTtl);
                bool expired = qrExpiresAt > 0 && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > qrExpiresAt;
                if (string.IsNullOrWhiteSpace(qrPairCode) || expired || reqTtl != qrTtl)
                {
                    await GeneratePairingQrAsync(reqTtl, cloudGuest: service.CloudLink?.Enabled == true);
                }
                if (!string.IsNullOrWhiteSpace(qrPairCode))
                {
                    Clipboard.SetText(qrPairCode);
                }
                return new { ok = !string.IsNullOrWhiteSpace(qrPairCode), pairCode = qrPairCode };
            }

            case "claimPairingCode":
            {
                string code = GetStr(payload, "code").Trim();
                string ttl = GetStr(payload, "ttl", "3h");
                var target = await service.ClaimCloudGuestInviteAsync(code, ttl);
                return new { ok = true, hostName = target?.HostName ?? "" };
            }

            case "leaveGuestTarget":
                await service.LeaveCloudGuestTargetAsync();
                return new { ok = true };

            case "sendDraftToActiveTarget":
            {
                var remote = service.GetActiveRemotePasteTarget();
                if (!remote.IsRemote) return new DraftSendReceipt("blocked", "TARGET_DEVICE_NOT_FOUND", remote.TargetLabel);
                return await service.SendTextToCloudDeviceDetailsAsync(GetStr(payload, "text"),
                    remote.DeviceId, remote.TargetLabel, remote.UseGuest);
            }

            case "disconnectGuest":
            {
                string sid = GetStr(payload, "sessionId");
                if (!string.IsNullOrWhiteSpace(sid)) await service.DisconnectCloudGuestAsync(sid);
                return new { ok = true };
            }

            case "revokeCloudDevice":
            {
                string did = GetStr(payload, "deviceId");
                if (!string.IsNullOrWhiteSpace(did)) await service.RevokeCloudDeviceAsync(did);
                return new { ok = true };
            }

            case "sendDraftToCloudDevice":
            {
                string did = GetStr(payload, "deviceId");
                string label = service.CloudLink?.Devices?.FirstOrDefault(d => d.Id == did)?.Name;
                return await service.SendTextToCloudDeviceDetailsAsync(GetStr(payload, "text"), did, label);
            }

            case "refreshDevices":
                await RefreshLocalDevicesOnDemandAsync();
                return new { ok = true };

            case "captureLens":
                service.CaptureLensTargetAndOpen(new WindowInteropHelper(this).Handle);
                return new { ok = true };

            case "askLens":
            {
                string q = GetStr(payload, "question").Trim();
                if (!string.IsNullOrWhiteSpace(q))
                {
                    IntPtr target = service.PendingLensSnapshot != null ? IntPtr.Zero : new WindowInteropHelper(this).Handle;
                    await service.AskScreenLensAsync(q, null, target, service.PendingLensSnapshot);
                }
                return new { ok = true };
            }

            default:
                return new { ok = true };
        }
    }

    private void ApplyPreferencesPatch(JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object) return;
        var prefs = service.Preferences;

        if (payload.TryGetProperty("selectedProviders", out var sp) && sp.ValueKind == JsonValueKind.Array)
        {
            prefs.HasCustomProviders = true;
            prefs.SelectedProviders = sp.EnumerateArray()
                .Select(x => x.GetString())
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .ToList();
        }
        if (payload.TryGetProperty("language", out var langEl) && langEl.ValueKind == JsonValueKind.String)
        {
            prefs.Language = LanguageCatalog.ResolveCodeOrCustom(langEl.GetString(), allowAuto: true, fallback: "he");
        }
        if (payload.TryGetProperty("targetLanguage", out var tgtEl) && tgtEl.ValueKind == JsonValueKind.String)
        {
            prefs.TargetLanguage = LanguageCatalog.ResolveCodeOrCustom(tgtEl.GetString(), allowAuto: false, fallback: "en");
        }
        if (payload.TryGetProperty("fastChinese", out var fastEl) && fastEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
            prefs.FastChinese = fastEl.GetBoolean();
        if (payload.TryGetProperty("mode", out var modeEl) && modeEl.ValueKind == JsonValueKind.String)
        {
            prefs.Mode = modeEl.GetString() ?? "dictation";
        }
        if (payload.TryGetProperty("selectedPresetId", out var prEl) && prEl.ValueKind == JsonValueKind.String)
        {
            prefs.SelectedPresetId = prEl.GetString() ?? "";
        }
        if (payload.TryGetProperty("instantPaste", out var ipEl) && ipEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.InstantPaste = ipEl.GetBoolean();
        }
        if (payload.TryGetProperty("autoDuckAudio", out var adEl) && adEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.AutoDuckAudio = adEl.GetBoolean();
        }
        if (payload.TryGetProperty("autoToneMatch", out var atEl) && atEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.AutoToneMatch = atEl.GetBoolean();
        }
        if (payload.TryGetProperty("voiceCommandOnSelection", out var vcEl) && vcEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.VoiceCommandOnSelection = vcEl.GetBoolean();
        }
        if (payload.TryGetProperty("autoLearnEdits", out var alEl) && alEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.HostedEditLearningSubject = alEl.GetBoolean() && service.Account.SignedIn && service.Account.IsOwner
                ? service.Account.Subject : "";
        }
        if (payload.TryGetProperty("cloudSyncEnabled", out var csEl) && csEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.CloudSyncEnabled = csEl.GetBoolean();
        }
        if (payload.TryGetProperty("doubleTapCtrlToggle", out var dtEl) && dtEl.ValueKind is JsonValueKind.True or JsonValueKind.False)
        {
            prefs.DoubleTapCtrlToggle = dtEl.GetBoolean();
        }
        if (payload.TryGetProperty("casualStyle", out var cstEl) && cstEl.ValueKind == JsonValueKind.String)
        {
            prefs.CasualStyle = BridgeService.NormalizeCasualStyle(cstEl.GetString());
        }
        if (payload.TryGetProperty("liveMode", out var lmEl) && lmEl.ValueKind == JsonValueKind.String)
        {
            prefs.LiveMode = BridgeService.NormalizeLiveMode(lmEl.GetString());
        }
        if (payload.TryGetProperty("liveLanguages", out var llEl) && llEl.ValueKind == JsonValueKind.Array)
        {
            prefs.HasConfiguredLiveLanguages = true;
            prefs.LiveLanguages = llEl.EnumerateArray()
                .Where(x => x.ValueKind == JsonValueKind.String)
                .Select(x => LanguageCatalog.ResolveCodeOrCustom(x.GetString(), allowAuto: true, fallback: ""))
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
        if (payload.TryGetProperty("pasteTargetMode", out var ptmEl) && ptmEl.ValueKind == JsonValueKind.String)
        {
            prefs.PasteTargetMode = BridgeService.NormalizePasteTargetMode(ptmEl.GetString());
        }
        if (payload.TryGetProperty("pasteTargetDeviceId", out var ptdEl) && ptdEl.ValueKind == JsonValueKind.String)
        {
            prefs.PasteTargetDeviceId = ptdEl.GetString() ?? "";
        }
        if (payload.TryGetProperty("pasteTargetLabel", out var ptlEl) && ptlEl.ValueKind == JsonValueKind.String)
        {
            prefs.PasteTargetLabel = ptlEl.GetString() ?? "";
        }

        service.NotifyPreferencesUpdated();
    }

    private async Task RefreshLocalDevicesOnDemandAsync()
    {
        try
        {
            var devices = await service.Request("/api/admin/devices", null, 4);
            remoteRelayOnline = devices.GetProperty("remote").GetProperty("connected").GetBoolean();
            localDevices = devices.GetProperty("devices").EnumerateArray()
                .Where(d => !d.TryGetProperty("revokedAt", out _))
                .Select(d => (object)new
                {
                    id = d.GetProperty("id").GetString(),
                    name = d.GetProperty("name").GetString(),
                    lastSeen = "נראה לאחרונה: " + DateTimeOffset.FromUnixTimeMilliseconds(d.GetProperty("lastSeen").GetInt64()).ToLocalTime().ToString("dd/MM HH:mm"),
                })
                .ToList();
        }
        catch { }
    }

    private async Task GeneratePairingQrAsync(string ttl, bool cloudGuest)
    {
        qrTtl = ttl is ("permanent" or "24h") ? ttl : "3h";
        string payloadForQr;
        if (cloudGuest && service.CloudLink?.Enabled == true)
        {
            var invite = await service.CreateCloudGuestInviteAsync(qrTtl);
            payloadForQr = invite.QrUri;
            qrExpiresAt = invite.ExpiresAt;
            string ttlLabel = qrTtl == "permanent" ? "חיבור קבוע" : (qrTtl == "24h" ? "24 שעות" : "3 שעות");
            qrHint = $"קוד אורח נוצר ({ttlLabel}). הסריקה זמינה ל-10 דקות.";
        }
        else
        {
            var invite = await service.Request("/api/admin/invite", new { ttl = qrTtl });
            string encoded = Convert.ToBase64String(Encoding.UTF8.GetBytes(invite.GetRawText()))
                .TrimEnd('=').Replace('+', '-').Replace('/', '_');
            payloadForQr = "typebridge://pair?data=" + encoded;
            qrExpiresAt = invite.GetProperty("expiresAt").GetInt64();
            qrHint = "סרקו בתוך חמש דקות. רק המחשב הזה מפענח את החיבור.";
        }

        qrPairCode = payloadForQr;
        using var qr = QRCodeGenerator.GenerateQrCode(payloadForQr, QRCodeGenerator.ECCLevel.L);
        using var png = new PngByteQRCode(qr);
        byte[] bytes = png.GetGraphic(8);
        qrDataUrl = "data:image/png;base64," + Convert.ToBase64String(bytes);
    }

    private void ToggleRowShortcutCapture(string id)
    {
        if (string.IsNullOrWhiteSpace(id)) return;
        if (capturingShortcutId == id)
        {
            capturingShortcutId = "";
            service.CancelShortcutCapture();
            return;
        }

        capturingPresetShortcut = false;
        capturingShortcutId = id;
        if (service.CanCaptureShortcutDirectly)
        {
            service.BeginShortcutCapture(
                gesture => Dispatcher.BeginInvoke(() =>
                {
                    ApplyCapturedRowShortcut(id, gesture);
                    PushSnapshotToWeb();
                }),
                () => Dispatcher.BeginInvoke(() =>
                {
                    if (capturingShortcutId == id) capturingShortcutId = "";
                    PushSnapshotToWeb();
                }));
        }
    }

    private void TogglePresetShortcutCapture()
    {
        if (capturingPresetShortcut)
        {
            capturingPresetShortcut = false;
            service.CancelShortcutCapture();
            return;
        }

        capturingShortcutId = "";
        capturingPresetShortcut = true;
        if (service.CanCaptureShortcutDirectly)
        {
            service.BeginShortcutCapture(
                gesture => Dispatcher.BeginInvoke(() =>
                {
                    capturingPresetShortcut = false;
                    presetShortcutDraft = gesture;
                    PushSnapshotToWeb();
                }),
                () => Dispatcher.BeginInvoke(() =>
                {
                    capturingPresetShortcut = false;
                    PushSnapshotToWeb();
                }));
        }
    }

    private void ApplyCapturedRowShortcut(string id, string rawGesture)
    {
        capturingShortcutId = "";
        string norm = ParsedGesture.Normalize(rawGesture);
        if (!ParsedGesture.TryParse(norm, out var parsed) || !parsed.IsValid) return;

        var target = service.Preferences.Shortcuts.FirstOrDefault(s => s.Id == id);
        if (target == null) return;

        foreach (var other in service.Preferences.Shortcuts)
        {
            if (other.Id == id || !other.Enabled) continue;
            if (ParsedGesture.TryParse(other.Gesture, out var otherParsed) && otherParsed.Equals(parsed))
            {
                other.Enabled = false;
            }
        }

        target.Gesture = norm;
        target.Enabled = true;
        service.SavePreferences();
    }

    private void MainWindow_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (service.CanCaptureShortcutDirectly) return;
        if (string.IsNullOrEmpty(capturingShortcutId) && !capturingPresetShortcut) return;

        Key key = e.Key == Key.System ? e.SystemKey : e.Key;
        if (key == Key.Escape)
        {
            e.Handled = true;
            capturingShortcutId = "";
            capturingPresetShortcut = false;
            PushSnapshotToWeb();
            return;
        }

        if (key is Key.LeftCtrl or Key.RightCtrl or Key.LeftAlt or Key.RightAlt or Key.LeftShift or Key.RightShift or Key.LWin or Key.RWin)
            return;

        int vk = KeyInterop.VirtualKeyFromKey(key);
        var mods = Keyboard.Modifiers;
        bool ctrl = (mods & ModifierKeys.Control) != 0;
        bool alt = (mods & ModifierKeys.Alt) != 0;
        bool shift = (mods & ModifierKeys.Shift) != 0;
        bool win = (mods & ModifierKeys.Windows) != 0;
        if (!ctrl && !alt && !shift && !win && !ParsedGesture.IsStandaloneCaptureKey(vk)) return;

        e.Handled = true;
        string captured = new ParsedGesture(ctrl, alt, shift, win, vk).ToString();
        if (capturingPresetShortcut)
        {
            capturingPresetShortcut = false;
            presetShortcutDraft = captured;
        }
        else if (!string.IsNullOrEmpty(capturingShortcutId))
        {
            ApplyCapturedRowShortcut(capturingShortcutId, captured);
        }
        PushSnapshotToWeb();
    }

    private static string GetStr(JsonElement el, string prop, string fallback = "")
    {
        if (el.ValueKind == JsonValueKind.Object && el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String)
            return v.GetString() ?? fallback;
        return fallback;
    }

    private static bool GetBool(JsonElement el, string prop, bool fallback)
    {
        if (el.ValueKind == JsonValueKind.Object && el.TryGetProperty(prop, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False)
            return v.GetBoolean();
        return fallback;
    }
}
