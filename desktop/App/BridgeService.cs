using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Media;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

namespace TypeBridge.Desktop;

public enum TrayVisualState
{
    Ready,
    Recording,
    Processing,
    Paused,
    Problem,
}

public sealed class TrayStatusSnapshot
{
    public TrayVisualState State { get; init; }
    public string ShortStatus { get; init; } = "";
    public string TooltipText { get; init; } = "";
    public string ProblemReason { get; init; } = "";
}

public sealed class ShortcutBindingPreference
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Description { get; set; } = "";
    public string Gesture { get; set; } = "";
    public string Behavior { get; set; } = "toggle"; // hold | toggle | instant
    public bool Enabled { get; set; } = true;
    public string ToolKind { get; set; } = "dictate"; // dictate | polish | translate | command | note | meeting | lens | retranscribe | preset
    public string PresetId { get; set; } = "";
}

public sealed class DesktopPreferences
{
    public List<string> SelectedProviders { get; set; } = new();
    public bool HasCustomProviders { get; set; }
    public string Language { get; set; } = "he";
    public string Mode { get; set; } = "dictation";
    public string TargetLanguage { get; set; } = "en";
    public bool FastChinese { get; set; }
    private volatile bool instantPaste = !AppEntry.IsPreview;
    public bool InstantPaste { get => instantPaste; set => instantPaste = value; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool PreviewDefaultsApplied { get; set; }
    public bool VoiceActivationEnabled { get; set; } = !AppEntry.IsPreview;
    public string VoiceWakePhrase { get; set; } = VoiceCommandConfig.DefaultWakePhrase;
    public string VoiceStopPhrase { get; set; } = VoiceCommandConfig.DefaultStopPhrase;
    public bool FloatingBarVisible { get; set; } = !AppEntry.IsPreview;
    public string FloatingBarMode { get; set; } = AppEntry.IsPreview ? "hidden" : "";
    public int SelectedMicrophoneId { get; set; } = -1;
    public bool AutoDuckAudio { get; set; } = true;
    public bool AutoToneMatch { get; set; } = true;
    public string HostedEditLearningSubject { get; set; } = "";
    public bool VoiceCommandOnSelection { get; set; } = true;
    public bool CloudSyncEnabled { get; set; } = !AppEntry.IsPreview;
    public string SelectedPresetId { get; set; } = "polish-default";
    public bool DoubleTapCtrlToggle { get; set; } = true;
    public string CasualStyle { get; set; } = "casual"; // casual | clean | verbatim
    public string LiveMode { get; set; } = "always"; // per_language | always | off
    public int? LivePolicyVersion { get; set; }
    public List<string> LiveLanguages { get; set; } = new() { "en" };
    public bool HasConfiguredLiveLanguages { get; set; }
    public string PasteTargetMode { get; set; } = "local"; // local | device | guest
    public string PasteTargetDeviceId { get; set; } = "";
    public string PasteTargetLabel { get; set; } = "";
    public List<ShortcutBindingPreference> Shortcuts { get; set; } = new();
    public string DraftText { get; set; } = "";
    public string RawDraftText { get; set; } = "";
}

public sealed class DictionaryEntryInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("term")] public string Term { get; set; } = "";
    [JsonPropertyName("replacement")] public string Replacement { get; set; } = "";
    [JsonPropertyName("category")] public string Category { get; set; } = "custom";
    [JsonPropertyName("autoLearned")] public bool AutoLearned { get; set; }
    [JsonPropertyName("usageCount")] public int UsageCount { get; set; }
}

public sealed class SnippetEntryInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("trigger")] public string Trigger { get; set; } = "";
    [JsonPropertyName("expansion")] public string Expansion { get; set; } = "";
    [JsonPropertyName("enabled")] public bool Enabled { get; set; } = true;
    [JsonPropertyName("usageCount")] public int UsageCount { get; set; }
}

public sealed class PresetEntryInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("prompt")] public string Prompt { get; set; } = "";
    [JsonPropertyName("shortcut")] public string Shortcut { get; set; } = "";
    [JsonPropertyName("builtin")] public bool Builtin { get; set; }
}

public sealed class NoteEntryInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("title")] public string Title { get; set; } = "";
    [JsonPropertyName("content")] public string Content { get; set; } = "";
    [JsonPropertyName("pinned")] public bool Pinned { get; set; }
    [JsonPropertyName("cloudId")] public string CloudId { get; set; } = "";
    [JsonPropertyName("updatedAt")] public string UpdatedAt { get; set; } = "";
}

public sealed class MeetingEntryInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("title")] public string Title { get; set; } = "";
    [JsonPropertyName("transcript")] public string Transcript { get; set; } = "";
    [JsonPropertyName("summary")] public string Summary { get; set; } = "";
    [JsonPropertyName("actionItems")] public List<string> ActionItems { get; set; } = new();
    [JsonPropertyName("decisions")] public List<string> Decisions { get; set; } = new();
    [JsonPropertyName("durationSec")] public double DurationSec { get; set; }
    [JsonPropertyName("cloudId")] public string CloudId { get; set; } = "";
    [JsonPropertyName("createdAt")] public string CreatedAt { get; set; } = "";
}

public sealed class TopAppCount
{
    [JsonPropertyName("app")] public string App { get; set; } = "";
    [JsonPropertyName("count")] public int Count { get; set; }
}

public sealed class WorkspaceStatsInfo
{
    [JsonPropertyName("totalWords")] public int TotalWords { get; set; }
    [JsonPropertyName("wordsToday")] public int WordsToday { get; set; }
    [JsonPropertyName("wordsThisWeek")] public int WordsThisWeek { get; set; }
    [JsonPropertyName("totalRecordings")] public int TotalRecordings { get; set; }
    [JsonPropertyName("averageWpm")] public int AverageWpm { get; set; }
    [JsonPropertyName("minutesSaved")] public int MinutesSaved { get; set; }
    [JsonPropertyName("dayStreak")] public int DayStreak { get; set; }
    [JsonPropertyName("topApps")] public List<TopAppCount> TopApps { get; set; } = new();
    [JsonPropertyName("dictionaryCount")] public int DictionaryCount { get; set; }
    [JsonPropertyName("autoLearnedCount")] public int AutoLearnedCount { get; set; }
    [JsonPropertyName("snippetsCount")] public int SnippetsCount { get; set; }
    [JsonPropertyName("notesCount")] public int NotesCount { get; set; }
    [JsonPropertyName("meetingsCount")] public int MeetingsCount { get; set; }
}

public sealed class AccountInfo
{
    [JsonPropertyName("sub")] public string Subject { get; set; } = "";
    [JsonPropertyName("signedIn")] public bool SignedIn { get; set; }
    [JsonPropertyName("email")] public string Email { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("picture")] public string Picture { get; set; } = "";
    [JsonPropertyName("isOwner")] public bool IsOwner { get; set; }
    [JsonPropertyName("connectedAt")] public string ConnectedAt { get; set; } = "";
    [JsonPropertyName("lastError")] public string LastError { get; set; } = "";
}

public sealed class CloudSyncStatusInfo
{
    [JsonPropertyName("configured")] public bool Configured { get; set; }
    [JsonPropertyName("mode")] public string Mode { get; set; } = "convex";
    [JsonPropertyName("autoSync")] public bool AutoSync { get; set; }
    [JsonPropertyName("convexUrl")] public string ConvexUrl { get; set; } = "";
    [JsonPropertyName("targetUrl")] public string TargetUrl { get; set; } = "";
    [JsonPropertyName("destinationIds")] public Dictionary<string, string> DestinationIds { get; set; } = new();
    [JsonPropertyName("supabaseUrl")] public string SupabaseUrl { get; set; } = "";
    [JsonPropertyName("supabaseTable")] public string SupabaseTable { get; set; } = "transcripts";
    [JsonPropertyName("webhookUrl")] public string WebhookUrl { get; set; } = "";
    [JsonPropertyName("projectName")] public string ProjectName { get; set; } = "";
    [JsonPropertyName("deploymentName")] public string DeploymentName { get; set; } = "";
    [JsonPropertyName("authState")] public string AuthState { get; set; } = "idle";
    [JsonPropertyName("userCode")] public string UserCode { get; set; } = "";
    [JsonPropertyName("verificationUri")] public string VerificationUri { get; set; } = "";
    [JsonPropertyName("lastSyncedAt")] public string LastSyncedAt { get; set; } = "";
    [JsonPropertyName("syncedCount")] public int SyncedCount { get; set; }
    [JsonPropertyName("lastError")] public string LastError { get; set; } = "";
    [JsonPropertyName("supabaseSql")] public string SupabaseSql { get; set; } = "";
}

public sealed class CloudDeviceInfo
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("installationId")] public string InstallationId { get; set; } = "";
    [JsonPropertyName("kind")] public string Kind { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("paused")] public bool Paused { get; set; }
    [JsonPropertyName("online")] public bool Online { get; set; }
    [JsonPropertyName("lastSeenAt")] public long LastSeenAt { get; set; }
    [JsonPropertyName("isSelf")] public bool IsSelf { get; set; }
}

public sealed class CloudGuestSessionInfo
{
    [JsonPropertyName("active")] public bool Active { get; set; }
    [JsonPropertyName("sessionId")] public string SessionId { get; set; } = "";
    [JsonPropertyName("hostDeviceId")] public string HostDeviceId { get; set; } = "";
    [JsonPropertyName("hostName")] public string HostName { get; set; } = "";
    [JsonPropertyName("guestDeviceName")] public string GuestDeviceName { get; set; } = "";
    [JsonPropertyName("ttlKind")] public string TtlKind { get; set; } = "3h";
    [JsonPropertyName("createdAt")] public long CreatedAt { get; set; }
    [JsonPropertyName("expiresAt")] public long? ExpiresAt { get; set; }
}

public sealed class CloudGuestTargetInfo
{
    [JsonPropertyName("active")] public bool Active { get; set; }
    [JsonPropertyName("sessionId")] public string SessionId { get; set; } = "";
    [JsonPropertyName("hostDeviceId")] public string HostDeviceId { get; set; } = "";
    [JsonPropertyName("hostName")] public string HostName { get; set; } = "";
    [JsonPropertyName("ttlKind")] public string TtlKind { get; set; } = "3h";
    [JsonPropertyName("createdAt")] public long CreatedAt { get; set; }
    [JsonPropertyName("expiresAt")] public long? ExpiresAt { get; set; }
    [JsonPropertyName("hostOnline")] public bool HostOnline { get; set; } = true;
}

public sealed class CloudLinkStatusInfo
{
    [JsonPropertyName("enabled")] public bool Enabled { get; set; }
    [JsonPropertyName("cloudUrl")] public string CloudUrl { get; set; } = "";
    [JsonPropertyName("connected")] public bool Connected { get; set; }
    [JsonPropertyName("device")] public CloudDeviceInfo Device { get; set; }
    [JsonPropertyName("devices")] public List<CloudDeviceInfo> Devices { get; set; } = new();
    [JsonPropertyName("hostedGuests")] public List<CloudGuestSessionInfo> HostedGuests { get; set; } = new();
    [JsonPropertyName("guestTarget")] public CloudGuestTargetInfo GuestTarget { get; set; }
    [JsonPropertyName("lastError")] public string LastError { get; set; } = "";
}

public sealed class CloudGuestInviteResult
{
    [JsonPropertyName("qrUri")] public string QrUri { get; set; } = "";
    [JsonPropertyName("expiresAt")] public long ExpiresAt { get; set; }
    [JsonPropertyName("defaultTtl")] public string DefaultTtl { get; set; } = "3h";
    [JsonPropertyName("hostName")] public string HostName { get; set; } = "";
}

public sealed class LensAnswerInfo
{
    [JsonPropertyName("question")] public string Question { get; set; } = "";
    [JsonPropertyName("title")] public string Title { get; set; } = "";
    [JsonPropertyName("answer")] public string Answer { get; set; } = "";
    [JsonPropertyName("appName")] public string AppName { get; set; } = "";
    [JsonPropertyName("windowTitle")] public string WindowTitle { get; set; } = "";
}

public sealed class ProviderStatusInfo
{
    public string Id { get; set; } = "";
    public string Label { get; set; } = "";
    public string Model { get; set; } = "";
    public bool Configured { get; set; }
}

public sealed class CandidateResultInfo
{
    [JsonPropertyName("provider")] public string Provider { get; set; } = "";
    [JsonPropertyName("model")] public string Model { get; set; } = "";
    [JsonPropertyName("text")] public string Text { get; set; } = "";
    [JsonPropertyName("error")] public string Error { get; set; } = "";
    [JsonPropertyName("latencyMs")] public int LatencyMs { get; set; }
}

public sealed class DesktopHistoryItem
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("requestId")] public string RequestId { get; set; } = "";
    [JsonPropertyName("createdAt")] public string CreatedAt { get; set; } = "";
    [JsonPropertyName("updatedAt")] public string UpdatedAt { get; set; } = "";
    [JsonPropertyName("mode")] public string Mode { get; set; } = "dictation";
    [JsonPropertyName("language")] public string Language { get; set; } = "he";
    [JsonPropertyName("targetLanguage")] public string TargetLanguage { get; set; } = "en";
    [JsonPropertyName("status")] public string Status { get; set; } = "completed";
    [JsonPropertyName("error")] public string Error { get; set; } = "";
    [JsonPropertyName("transcript")] public string Transcript { get; set; } = "";
    [JsonPropertyName("output")] public string Output { get; set; } = "";
    [JsonPropertyName("hasAudio")] public bool HasAudio { get; set; }
    [JsonPropertyName("audioFile")] public string AudioFile { get; set; } = "";
    [JsonPropertyName("mimeType")] public string MimeType { get; set; } = "audio/wav";
    [JsonPropertyName("source")] public string Source { get; set; } = "desktop";
    [JsonPropertyName("durationSec")] public double DurationSec { get; set; }
    [JsonPropertyName("latencyMs")] public int LatencyMs { get; set; }
    [JsonPropertyName("needsReview")] public bool NeedsReview { get; set; }
    [JsonPropertyName("cloudId")] public string CloudId { get; set; } = "";
    [JsonPropertyName("presetId")] public string PresetId { get; set; } = "";
    [JsonPropertyName("appContext")] public ActiveAppContextInfo AppContext { get; set; }
    [JsonPropertyName("providers")] public List<string> Providers { get; set; } = new();
    [JsonPropertyName("candidates")] public List<CandidateResultInfo> Candidates { get; set; } = new();
}

internal sealed record RecordingOptions(
    List<string> Providers, string Language, string TargetLanguage, string Mode,
    string PresetId, string CasualStyle, string WakePhrase, string StopPhrase,
    bool AutoTone, bool CommandOnSelection, bool InstantPaste, string PasteMode, string DeviceId, long DraftRevision,
    bool FastChinese);

internal sealed class ActiveRecordingSession
{
    public string RecordingId { get; init; } = "";
    public string LiveWavPath { get; init; } = "";
    public string ToolKind { get; init; } = "dictate";
    public string Label { get; init; } = "";
    public string TriggerGesture { get; init; } = "";
    public string OverridePresetId { get; init; } = "";
    public bool HandsFree { get; set; }
    public bool PasteOnFinish { get; init; } = true;
    public bool VoiceActivated { get; init; }
    public bool VoiceStopped { get; set; }
    public bool IsLiveStreaming { get; set; }
    public string LiveSessionId { get; set; } = "";
    public volatile bool LiveStopping;
    public Task LiveSessionInitTask { get; set; }
    public int CancelRequested;
    public string ScopeError;
    public Task LivePump { get; set; } = Task.CompletedTask;
    public volatile bool LiveFailed;
    public volatile bool LiveConnected;
    public LiveRecording Audio { get; init; }
    public RecordingOptions Options { get; init; }
    public ScreenLensSnapshot CapturedLensSnapshot { get; init; }
    public IntPtr ContextWindow { get; init; }
    public Task<ActiveAppContextInfo> PendingContextTask { get; set; }
}

public sealed class BridgeService : IDisposable
{
    public readonly string Root, Data;
    private readonly int port;
    public int Port => port;
    private readonly string clientId;
    private readonly HttpClient http;
    private readonly PreviewReceiver previewReceiver;
    private readonly DeliveryProcessor processor;
    private readonly NativeInsertion nativeInsertion = new();
    private readonly SystemAudioDucker audioDucker = new();
    private readonly CancellationTokenSource stop = new();
    private readonly JsonSerializerOptions jsonOptions = new() { PropertyNameCaseInsensitive = true };
    private readonly object logLock = new();
    private readonly object historyFileLock = new();
    private DateTime serviceStartedUtc = DateTime.UtcNow;

    private Process runtime;
    private Dispatcher uiDispatcher;
    private FloatingBarWindow floatingBar;
    private KeyboardShortcutMonitor shortcutMonitor;
    private DesktopAudioRecorder audioRecorder;
    private VoiceActivationMonitor voiceMonitor;
    private long lastSessionEndedTick;
    private Func<IntPtr> getMainWindowHandle;
    private Action showMainWindowAction;
    private long cachedFloatingBarHwnd;
    private long cachedMainWindowHwnd;
    private readonly RecordingQueue recordingQueue = new();
    private bool refreshingRecordings, refreshAgain;
    private long draftRevision;
    internal void DraftEdited() => draftRevision++;
    private int pasteSequence;
    private volatile ActiveRecordingSession activeSession;
    private bool paused;
    private bool startupGraceElapsed;
    private bool hasMicrophoneAvailable = true;
    private DateTime lastMicCheckUtc = DateTime.MinValue;
    private bool dictationHandsFree;
    private bool dictationPasteOnFinish;
    private string lastRecordingId = "";
    private string feedbackRecordingId = "";
    private string playingHistoryId = "";
    private SoundPlayer activeSoundPlayer;
    private CancellationTokenSource playbackStopCts;

    public bool Paused
    {
        get => paused;
        set
        {
            if (paused == value) return;
            paused = value;
            Status = paused ? "ההדבקה מושהית" : (Connected ? "מוכן לקבל טקסט" : Status);
            SyncVoiceActivationState();
            Changed?.Invoke();
        }
    }
    public bool StartupGraceElapsed
    {
        get => startupGraceElapsed;
        set
        {
            startupGraceElapsed = value;
            if (!value) serviceStartedUtc = DateTime.UtcNow;
        }
    }
    public bool HasMicrophoneAvailable { get => hasMicrophoneAvailable; set => hasMicrophoneAvailable = value; }
    public bool UpdateAvailable { get; private set; }
    public JsonElement? ProviderKeysStatus { get; private set; }
    public string UpdateLatestVersion { get; private set; } = "";
    public string UpdateCurrentVersion { get; private set; } = "";
    public bool UpdateInstalling { get; private set; }
    public double UpdateProgress { get; private set; }
    public string UpdateError { get; private set; } = "";
    private string updateUrl = "";
    private string updateSha256 = "";
    private DateTime lastUpdateCheckUtc = DateTime.MinValue;
    private int updateCheckRunning;

    public async Task CheckForUpdateAsync(bool force = false)
    {
        if (AppEntry.IsPreview || Interlocked.CompareExchange(ref updateCheckRunning, 1, 0) != 0) return;
        try
        {
            lastUpdateCheckUtc = DateTime.UtcNow;
            var info = await Request("/api/update/status" + (force ? "?force=1" : ""), null, 25);
            UpdateCurrentVersion = info.TryGetProperty("current", out var cur) ? (cur.GetString() ?? "") : "";
            UpdateLatestVersion = info.TryGetProperty("latest", out var lat) ? (lat.GetString() ?? "") : "";
            updateUrl = info.TryGetProperty("url", out var u) ? (u.GetString() ?? "") : "";
            updateSha256 = info.TryGetProperty("sha256", out var s) ? (s.GetString() ?? "") : "";
            UpdateAvailable = info.TryGetProperty("available", out var av) && av.ValueKind == JsonValueKind.True
                && AppUpdater.IsTrustedReleaseUrl(updateUrl) && updateSha256.Length == 64;
            if (!UpdateInstalling) UpdateError = "";
            Changed?.Invoke();
        }
        catch (Exception ex)
        {
            if (force) UpdateError = Explain(ex.Message);
        }
        finally
        {
            Interlocked.Exchange(ref updateCheckRunning, 0);
        }
    }

    public async Task InstallUpdateAsync()
    {
        if (AppEntry.IsPreview || UpdateInstalling) return;
        if (!UpdateAvailable) await CheckForUpdateAsync(true);
        if (!UpdateAvailable) throw new InvalidOperationException("NO_UPDATE_AVAILABLE");
        UpdateInstalling = true;
        UpdateProgress = 0;
        UpdateError = "";
        LastActivity = $"מוריד עדכון לגרסה {UpdateLatestVersion}…";
        Changed?.Invoke();
        try
        {
            double lastReported = 0;
            string staged = await AppUpdater.DownloadAndStageAsync(updateUrl, updateSha256, p =>
            {
                UpdateProgress = p;
                if (p - lastReported >= 0.03 || p >= 1)
                {
                    lastReported = p;
                    Changed?.Invoke();
                }
            }, stop.Token);
            LastActivity = $"מתקין את גרסה {UpdateLatestVersion} ומפעיל מחדש…";
            Changed?.Invoke();
            LogEvent("UPDATE_APPLY", $"from={UpdateCurrentVersion} to={UpdateLatestVersion}");
            AppUpdater.LaunchSwapAndRestart(staged);
            var app = System.Windows.Application.Current;
            if (app != null) await app.Dispatcher.InvokeAsync(() => app.Shutdown());
        }
        catch (Exception ex)
        {
            UpdateInstalling = false;
            UpdateError = Explain(ex.Message);
            LastActivity = "העדכון נכשל: " + UpdateError;
            Changed?.Invoke();
            throw;
        }
    }
    public string LastErrorCode { get; private set; } = "";
    public string LastErrorMessage { get; private set; } = "";
    public bool Connected { get; private set; }
    public bool IsDictating { get; private set; }
    public bool IsTranscribing => recordingQueue.Count > 0;
    public int PendingRecordings => recordingQueue.Count;
    public string LiveState => activeSession switch
    {
        null => "idle",
        { IsLiveStreaming: false } => "full",
        { LiveFailed: true } => "fallback",
        { LiveConnected: false } => "connecting",
        _ => "live",
    };
    public bool IsMeetingRecording { get; private set; }
    public string PlayingHistoryId => playingHistoryId;
    public string LivePreviewText { get; private set; } = "";
    public event Action<string> LivePreviewUpdated;
    public string LastActivity { get; private set; } = "לחצו Ctrl+Win להחזקה או Ctrl+Alt+Space להכתבה ללא החזקה.";
    public string Status { get; private set; } = "מתחבר…";
    private string recordingStatus = "";
    private string activityStatus = "מוכן להקלטה במחשב";
    public string DictationStatusText => IsDictating ? recordingStatus : activityStatus;
    public DesktopPreferences Preferences { get; private set; }
    public List<ProviderStatusInfo> AvailableProviders { get; private set; } = new();
    public List<DesktopHistoryItem> HistoryItems { get; private set; } = new();
    public List<DictionaryEntryInfo> DictionaryItems { get; private set; } = new();
    public List<SnippetEntryInfo> SnippetItems { get; private set; } = new();
    public List<PresetEntryInfo> PresetItems { get; private set; } = new();
    public List<NoteEntryInfo> NoteItems { get; private set; } = new();
    public List<MeetingEntryInfo> MeetingItems { get; private set; } = new();
    public WorkspaceStatsInfo Stats { get; private set; } = new();
    public AccountInfo Account { get; private set; } = new();
    public bool CanLearnHostedEdits => Account.SignedIn && Account.IsOwner && !string.IsNullOrEmpty(Account.Subject)
        && Preferences.HostedEditLearningSubject == Account.Subject;
    public CloudSyncStatusInfo CloudStatus { get; private set; } = new();
    public CloudLinkStatusInfo CloudLink { get; private set; } = new();
    public LensAnswerInfo LastLensAnswer { get; private set; }
    public ScreenLensSnapshot PendingLensSnapshot { get; private set; }

    public event Action Changed;
    public event Action HistoryChanged;
    public event Action WorkspaceChanged;
    public event Action ShortcutsChanged;
    public event Action DraftUpdated;
    public event Action<LensAnswerInfo> LensAnswered;
    public event Action<ScreenLensSnapshot> LensWindowRequested;
    public event Action<bool, string> DictationStateChanged;
    public event Action<double, double[], TimeSpan> AudioLevelUpdated;
    public event Action<string> PlaybackStateChanged;

    public BridgeService(string root, string data, int port)
    {
        Root = Path.GetFullPath(root);
        Data = Path.GetFullPath(data);
        this.port = port;
        Directory.CreateDirectory(Data);

        string identity = Path.Combine(Data, "desktop-client-id");
        if (!File.Exists(identity)) File.WriteAllText(identity, Guid.NewGuid().ToString());
        clientId = File.ReadAllText(identity).Trim();

        string tokenFile = Path.Combine(Data, "pairing-token");
        if (!File.Exists(tokenFile))
            File.WriteAllText(tokenFile, Convert.ToHexString(RandomNumberGenerator.GetBytes(24)).ToLowerInvariant());

        HttpMessageHandler handler = new HttpClientHandler { UseProxy = false, AllowAutoRedirect = !AppEntry.IsPreview };
        if (AppEntry.IsPreview)
        {
            previewReceiver = new PreviewReceiver(port, handler);
            handler = previewReceiver;
        }
        http = new HttpClient(handler)
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            Timeout = System.Threading.Timeout.InfiniteTimeSpan,
        };
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", File.ReadAllText(tokenFile).Trim());

        processor = new DeliveryProcessor(
            new ProcessInsertion(),
            new FileDeliveryJournal(Path.Combine(Data, "desktop-deliveries.log")));
        Preferences = LoadPreferences();
        EnsureDefaultShortcuts(Preferences);
        recordingQueue.Changed += () =>
        {
            floatingBar?.SetPendingRecordings(recordingQueue.Count, IsDictating);
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        };
        LogEvent("SERVICE_INIT", $"port={port}");

        // Preview owns its provider store. Never import production or account settings.
        if (AppEntry.IsPreview) return;
        var initial = ReadSecrets();
        bool updated = false;
        foreach (string key in new[] {
            "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "ELEVENLABS_MODEL",
            "QWEN_API_KEY", "QWEN_API_URL", "QWEN_MODEL", "DASHSCOPE_API_KEY",
            "GEMINI_API_KEY", "GEMINI_CREDENTIAL_SCOPE", "GEMINI_CREDENTIAL_ITEM_ID", "GEMINI_CREDENTIAL_PROJECT_ID", "GEMINI_MODEL",
            "CONVEX_URL", "TYPEBRIDGE_CONVEX_URL", "PULSE_ACCESS_TOKEN", "TYPEBRIDGE_CLOUD_TOKEN"
        })
        {
            if (initial.TryGetValue(key, out string existing) && !string.IsNullOrWhiteSpace(existing)) continue;
            string value = Environment.GetEnvironmentVariable(key);
            if (!string.IsNullOrWhiteSpace(value)) { initial[key] = value; updated = true; }
        }
        if (updated) SaveSecrets(initial);
    }

    public void AttachDesktopUi(Dispatcher dispatcher, FloatingBarWindow bar, Func<IntPtr> mainHwndProvider, Action showMainWindow)
    {
        uiDispatcher = dispatcher;
        floatingBar = bar;
        getMainWindowHandle = mainHwndProvider;
        showMainWindowAction = showMainWindow;
        RefreshCachedWindowHandles();

        try
        {
            lastMicCheckUtc = DateTime.UtcNow;
            hasMicrophoneAvailable = DesktopAudioRecorder.GetInputDevices().Count > 0;
        }
        catch { }

        audioRecorder = new DesktopAudioRecorder();
        audioRecorder.AudioLevelChanged += (rms, bars, elapsed) =>
        {
            uiDispatcher?.BeginInvoke(() =>
            {
                floatingBar?.UpdateWaveform(rms, bars, elapsed);
                AudioLevelUpdated?.Invoke(rms, bars, elapsed);
            });
        };

        voiceMonitor = new VoiceActivationMonitor(VoiceCommandConfig.Create(Preferences.VoiceWakePhrase, Preferences.VoiceStopPhrase));
        audioRecorder.MonitorPcmCaptured += (pcm, length, totalCaptured, rms) =>
        {
            voiceMonitor?.FeedPcm(pcm, length, totalCaptured, rms);
        };
        audioRecorder.RecordingPcmCaptured += (recordingId, offset, pcm) =>
        {
            var cur = activeSession;
            if (cur?.IsLiveStreaming == true && !cur.LiveFailed)
                cur.Audio.Append(recordingId, offset, pcm);
        };
        voiceMonitor.DiagnosticLogged += msg => LogEvent("VOICE_MON", msg);
        voiceMonitor.WakePhraseDetected += ev =>
        {
            uiDispatcher?.BeginInvoke(() =>
            {
                if (stop.IsCancellationRequested || Paused || !Preferences.VoiceActivationEnabled || IsDictating) return;
                if (Environment.TickCount64 - lastSessionEndedTick < 1200) return;

                IntPtr target = CaptureExternalTargetWindow();
                LogEvent("VOICE_WAKE", $"conf={ev.Confidence:F2} preRoll={ev.PreRollBytes} alsoStop={ev.AlsoMatchedStopInSameUtterance}");
                StartDesktopRecordingCore(
                    toolKind: "dictate",
                    triggerGesture: "voice",
                    presetId: "",
                    handsFree: true,
                    targetWindow: target,
                    pasteOnFinish: true,
                    voiceActivated: true,
                    preRollBytes: ev.PreRollBytes);

                if (ev.AlsoMatchedStopInSameUtterance && IsDictating)
                {
                    _ = StopAndTranscribeAsync(voiceStopped: true, trimTailBytes: 0);
                }
            });
        };
        voiceMonitor.StopPhraseDetected += ev =>
        {
            uiDispatcher?.BeginInvoke(() =>
            {
                if (stop.IsCancellationRequested || !IsDictating || IsMeetingRecording) return;
                if (activeSession?.ToolKind == "meeting") return;

                LogEvent("VOICE_STOP", $"conf={ev.Confidence:F2} standalone={ev.IsStandaloneStop} trim={ev.TrimTailBytes}");
                _ = StopAndTranscribeAsync(voiceStopped: true, trimTailBytes: ev.IsStandaloneStop ? ev.TrimTailBytes : 0);
            });
        };

        if (floatingBar != null)
        {
            floatingBar.StartRecordingRequested += () =>
            {
                IntPtr target = CaptureExternalTargetWindow();
                StartDesktopRecording(handsFree: true, targetWindow: target, pasteOnFinish: true);
            };
            floatingBar.StopRecordingRequested += () => _ = StopAndTranscribeAsync();
            floatingBar.CancelRecordingRequested += CancelDesktopRecording;
            floatingBar.RetryLastRequested += () => _ = RetranscribeHistoryItemAsync(feedbackRecordingId, pasteToTarget: true);
            floatingBar.LensRequested += () => CaptureLensTargetAndOpen(CaptureExternalTargetWindow());
            floatingBar.OpenMainWindowRequested += () => showMainWindowAction?.Invoke();
            floatingBar.DisplayModeChangeRequested += mode => SetFloatingBarMode(mode);
            floatingBar.ToggleVoiceActivationRequested += () => SetVoiceActivationEnabled(!Preferences.VoiceActivationEnabled);
            floatingBar.SwitchToLocalPasteRequested += SetPasteTargetToLocal;
            Changed += SyncFloatingBarState;
            DictationStateChanged += (_, _) => SyncFloatingBarState();
            SyncFloatingBarState();
        }
        SyncVoiceActivationState();

        // The regular app keeps its shortcuts while Studio Preview is open.
        if (AppEntry.IsPreview) return;
        shortcutMonitor = new KeyboardShortcutMonitor(dispatcher);
        shortcutMonitor.ShortcutHoldStarted += (binding, fg) =>
        {
            if (IsDictating) return;
            IntPtr target = ResolveShortcutTargetWindow(fg);
            StartToolRecording(binding, handsFree: false, targetWindow: target);
        };
        shortcutMonitor.ShortcutHoldReleased += binding =>
        {
            if (IsDictating && !dictationHandsFree)
                _ = StopAndTranscribeAsync();
        };
        shortcutMonitor.ShortcutToggleTriggered += (binding, fg) =>
        {
            if (IsDictating)
            {
                if (!dictationHandsFree)
                {
                    dictationHandsFree = true;
                    if (activeSession != null) activeSession.HandsFree = true;
                    if (shortcutMonitor != null) shortcutMonitor.IsHandsFreeActive = true;
                    string stopHint = !string.IsNullOrWhiteSpace(binding?.GestureText)
                        ? binding.GestureText
                        : GetPrimaryToggleGesture();
                    string stopLabel = string.IsNullOrWhiteSpace(stopHint) ? "לחצו 'סיום' להדבקה" : $"לחצו {stopHint} או 'סיום' לסיום";
                    floatingBar?.ShowRecording(
                        handsFree: true,
                        GetToolTag(activeSession?.ToolKind ?? "dictate", activeSession?.OverridePresetId ?? ""),
                        $"הקלטה חופשית · {stopLabel}",
                        $"מזהה דיבור · {stopLabel}");
                    recordingStatus = $"הקלטה חופשית פעילה · {stopLabel}";
                    DictationStateChanged?.Invoke(true, DictationStatusText);
                }
                else
                {
                    _ = StopAndTranscribeAsync();
                }
            }
            else
            {
                IntPtr target = ResolveShortcutTargetWindow(fg);
                StartToolRecording(binding, handsFree: true, targetWindow: target);
            }
        };
        shortcutMonitor.ShortcutInstantTriggered += (binding, fg) =>
        {
            if (binding?.ToolKind == "retranscribe")
            {
                _ = RetryLastRecordingAsync();
            }
        };
        shortcutMonitor.ShortcutStopRequested += () =>
        {
            if (IsDictating) _ = StopAndTranscribeAsync();
        };
        shortcutMonitor.ShortcutCancelRequested += () =>
        {
            if (IsDictating) CancelDesktopRecording();
        };
        ApplyShortcutsToMonitor();
        shortcutMonitor.Start();
    }

    public void RecordProblem(string code, string friendlyMessage = "")
    {
        LastErrorCode = code ?? "ERROR";
        LastErrorMessage = friendlyMessage ?? "";
        Changed?.Invoke();
    }

    public void ClearProblem()
    {
        if (string.IsNullOrEmpty(LastErrorCode) && string.IsNullOrEmpty(LastErrorMessage)) return;
        LastErrorCode = "";
        LastErrorMessage = "";
        Changed?.Invoke();
    }

    public string GetEffectiveFloatingBarMode()
    {
        string mode = (Preferences?.FloatingBarMode ?? "").Trim().ToLowerInvariant();
        if (mode is "pill" or "talking_only" or "hidden") return mode;
        return (Preferences?.FloatingBarVisible ?? true) ? "pill" : "hidden";
    }

    public void SetFloatingBarMode(string mode)
    {
        string normalized = (mode ?? "").Trim().ToLowerInvariant();
        if (normalized is not ("pill" or "talking_only" or "hidden")) normalized = "pill";
        Preferences.FloatingBarMode = normalized;
        Preferences.FloatingBarVisible = normalized != "hidden";
        SavePreferences();
        SyncFloatingBarState();
        Changed?.Invoke();
    }

    public void CycleFloatingBarMode()
    {
        string current = GetEffectiveFloatingBarMode();
        string next = current switch
        {
            "pill" => "talking_only",
            "talking_only" => "hidden",
            _ => "pill",
        };
        SetFloatingBarMode(next);
    }

    public void SyncFloatingBarState()
    {
        if (floatingBar == null) return;
        string mode = GetEffectiveFloatingBarMode();
        bool activeSessionNow = IsDictating || IsTranscribing;
        var snap = GetTrayStatusSnapshot();
        var remote = GetActiveRemotePasteTarget();
        void Apply()
        {
            floatingBar.VoiceActivationLabel = GetVoiceMenuLabel();
            floatingBar.VoiceActivationChecked = Preferences.VoiceActivationEnabled;
            floatingBar.RemoteTargetActive = remote.IsRemote;
            floatingBar.RemoteTargetLabel = remote.TargetLabel;
            floatingBar.SetDisplayMode(mode, activeSessionNow);
            floatingBar.SetHealthIndicator(snap.State, snap.TooltipText);
        }
        if (floatingBar.Dispatcher.CheckAccess()) Apply();
        else if (!floatingBar.Dispatcher.HasShutdownStarted) floatingBar.Dispatcher.BeginInvoke((Action)Apply);
    }

    public static string ClampTooltip(string text)
    {
        if (string.IsNullOrEmpty(text)) return "TypeBridge";
        return text.Length <= 60 ? text : text.Substring(0, 59) + "…";
    }

    public TrayStatusSnapshot GetTrayStatusSnapshot()
    {
        if (IsDictating)
        {
            return new TrayStatusSnapshot
            {
                State = TrayVisualState.Recording,
                ShortStatus = "מקליט כעת",
                TooltipText = ClampTooltip("TypeBridge · מקליט כעת (לחצו לסיום)"),
            };
        }
        if (IsTranscribing)
        {
            return new TrayStatusSnapshot
            {
                State = TrayVisualState.Processing,
                ShortStatus = "מתמלל הקלטה…",
                TooltipText = ClampTooltip("TypeBridge · מתמלל הקלטה…"),
            };
        }

        string problemReason = "";
        bool disconnected = !Connected && (StartupGraceElapsed || (DateTime.UtcNow - serviceStartedUtc).TotalSeconds >= 5);
        if (disconnected)
        {
            problemReason = "השירות המקומי אינו מחובר";
        }
        else if (!hasMicrophoneAvailable)
        {
            problemReason = "לא זוהה מיקרופון מחובר";
        }
        else if (Connected && AvailableProviders.Count > 0 && !AvailableProviders.Any(p => p.Configured))
        {
            problemReason = "לא הוגדרו מנועי תמלול";
        }
        else if (Connected && AvailableProviders.Count > 0 && Preferences.HasCustomProviders && GetEffectiveProviders().Count == 0)
        {
            problemReason = "המנוע שנבחר אינו מוגדר";
        }
        else if (!string.IsNullOrWhiteSpace(LastErrorCode))
        {
            problemReason = !string.IsNullOrWhiteSpace(LastErrorMessage) ? LastErrorMessage : Explain(LastErrorCode);
        }

        if (!string.IsNullOrWhiteSpace(problemReason))
        {
            string shortMsg = "בעיה: " + problemReason;
            return new TrayStatusSnapshot
            {
                State = TrayVisualState.Problem,
                ShortStatus = shortMsg,
                TooltipText = ClampTooltip("TypeBridge · " + shortMsg),
                ProblemReason = problemReason,
            };
        }

        if (Paused)
        {
            return new TrayStatusSnapshot
            {
                State = TrayVisualState.Paused,
                ShortStatus = "ההדבקה מושהית",
                TooltipText = ClampTooltip("TypeBridge · ההדבקה מושהית"),
            };
        }

        string engineSummary = GetSelectedEngineSummary();
        string wakeDisplay = GetPrimaryWakeDisplay();
        return new TrayStatusSnapshot
        {
            State = TrayVisualState.Ready,
            ShortStatus = Preferences.VoiceActivationEnabled
                ? $"מוכן · אמרו {wakeDisplay} ({engineSummary})"
                : $"מוכן לתמלול ({engineSummary})",
            TooltipText = ClampTooltip(Preferences.VoiceActivationEnabled
                ? $"TypeBridge · מוכן · אמרו \"{wakeDisplay}\" להכתבה ({engineSummary})"
                : $"TypeBridge · מוכן לתמלול ({engineSummary})"),
        };
    }

    public static List<ShortcutBindingPreference> CreateDefaultShortcuts() => new()
    {
        new ShortcutBindingPreference
        {
            Id = "dictate_hold",
            Label = "הכתבה מהירה - החזקה לדיבור",
            Description = "החזיקו בזמן הדיבור ושחררו לסיום והדבקה בחלון הפעיל",
            Gesture = "Ctrl+Win",
            Behavior = "hold",
            Enabled = true,
            ToolKind = "dictate",
        },
        new ShortcutBindingPreference
        {
            Id = "dictate_toggle",
            Label = "הכתבה חופשית - לחיצה להפעלה ולסיום",
            Description = "לחיצה אחת מתחילה הקלטה ללא החזקה, ולחיצה נוספת מסיימת ומתמללת",
            Gesture = "Ctrl+Alt+Space",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "dictate",
        },
        new ShortcutBindingPreference
        {
            Id = "polish_toggle",
            Label = "תמלול וליטוש AI אוטומטי",
            Description = "מתמלל ומלטש ניסוח ודקדוק אוטומטית לפני ההדבקה",
            Gesture = "Ctrl+Alt+P",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "polish",
        },
        new ShortcutBindingPreference
        {
            Id = "translate_toggle",
            Label = "תמלול ותרגום חי לשפת היעד",
            Description = "מתמלל ומתרגם ישירות לשפת היעד שנבחרה לפני ההדבקה",
            Gesture = "Ctrl+Alt+T",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "translate",
        },
        new ShortcutBindingPreference
        {
            Id = "command_toggle",
            Label = "פקודה קולית לעריכת טקסט מסומן",
            Description = "מבצע הוראת עריכה קולית על הטקסט המסומן בחלון הפעיל",
            Gesture = "Ctrl+Alt+E",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "command",
        },
        new ShortcutBindingPreference
        {
            Id = "voice_note_toggle",
            Label = "פתק קולי מהיר (מוח שני)",
            Description = "מקליט, מתמלל ושומר ישירות למרכז הפתקים ללא הדבקה בחלון",
            Gesture = "Ctrl+Alt+N",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "note",
        },
        new ShortcutBindingPreference
        {
            Id = "meeting_toggle",
            Label = "הקלטת פגישה וסיכום AI",
            Description = "מתחיל או עוצר הקלטת פגישה ומפיק סיכום, משימות והחלטות",
            Gesture = "Ctrl+Alt+M",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "meeting",
        },
        new ShortcutBindingPreference
        {
            Id = "screen_lens_toggle",
            Label = "עדשת מסך קולית (שאל על המסך)",
            Description = "מצלם את החלון הפעיל בתחילת ההקלטה ועונה על השאלה ששאלתם בקול",
            Gesture = "Ctrl+Alt+L",
            Behavior = "toggle",
            Enabled = true,
            ToolKind = "lens",
        },
        new ShortcutBindingPreference
        {
            Id = "retranscribe_last",
            Label = "תמלול מחדש של ההקלטה האחרונה",
            Description = "מריץ תמלול חוזר על קובץ השמע האחרון שנשמר בהיסטוריה",
            Gesture = "Ctrl+Alt+R",
            Behavior = "instant",
            Enabled = true,
            ToolKind = "retranscribe",
        },
    };

    public static void EnsureDefaultShortcuts(DesktopPreferences prefs)
    {
        if (prefs == null) return;
        var defaults = CreateDefaultShortcuts();
        var existingById = (prefs.Shortcuts ?? new List<ShortcutBindingPreference>())
            .Where(s => s != null && !string.IsNullOrWhiteSpace(s.Id))
            .GroupBy(s => s.Id, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var merged = new List<ShortcutBindingPreference>(defaults.Count);
        foreach (var def in defaults)
        {
            if (existingById.TryGetValue(def.Id, out var existing))
            {
                string norm = ParsedGesture.Normalize(existing.Gesture);
                string behavior = existing.Behavior is "hold" or "toggle" or "instant"
                    ? existing.Behavior
                    : def.Behavior;
                if (def.Behavior == "instant") behavior = "instant";
                else if (behavior == "instant") behavior = def.Behavior;

                merged.Add(new ShortcutBindingPreference
                {
                    Id = def.Id,
                    Label = def.Label,
                    Description = def.Description,
                    Gesture = string.IsNullOrWhiteSpace(norm) ? def.Gesture : norm,
                    Behavior = behavior,
                    Enabled = existing.Enabled,
                    ToolKind = def.ToolKind,
                    PresetId = def.PresetId,
                });
            }
            else
            {
                merged.Add(def);
            }
        }
        prefs.Shortcuts = merged;
    }

    public static List<ShortcutBinding> BuildMonitorBindings(DesktopPreferences prefs, IEnumerable<PresetEntryInfo> presets = null)
    {
        EnsureDefaultShortcuts(prefs);
        var result = new List<ShortcutBinding>();
        var usedGestures = new HashSet<ParsedGesture>();

        foreach (var item in prefs.Shortcuts)
        {
            if (!item.Enabled) continue;
            if (!ParsedGesture.TryParse(item.Gesture, out var gesture) || !gesture.IsValid) continue;
            if (!usedGestures.Add(gesture)) continue;

            var behavior = item.Behavior switch
            {
                "hold" => ShortcutBehavior.Hold,
                "instant" => ShortcutBehavior.Instant,
                _ => ShortcutBehavior.Toggle,
            };
            result.Add(new ShortcutBinding
            {
                Id = item.Id,
                Label = item.Label,
                GestureText = gesture.ToString(),
                Gesture = gesture,
                Behavior = behavior,
                Enabled = true,
                ToolKind = item.ToolKind,
                PresetId = item.PresetId ?? "",
            });
        }

        if (presets != null)
        {
            foreach (var preset in presets)
            {
                if (preset == null || string.IsNullOrWhiteSpace(preset.Shortcut)) continue;
                if (!ParsedGesture.TryParse(preset.Shortcut, out var gesture) || !gesture.IsValid) continue;
                if (!usedGestures.Add(gesture)) continue;

                result.Add(new ShortcutBinding
                {
                    Id = "preset:" + preset.Id,
                    Label = "תבנית AI: " + preset.Name,
                    GestureText = gesture.ToString(),
                    Gesture = gesture,
                    Behavior = ShortcutBehavior.Toggle,
                    Enabled = true,
                    ToolKind = "preset",
                    PresetId = preset.Id,
                });
            }
        }

        return result;
    }

    public void ApplyShortcutsToMonitor()
    {
        EnsureDefaultShortcuts(Preferences);
        var built = BuildMonitorBindings(Preferences, PresetItems);
        if (shortcutMonitor != null)
        {
            shortcutMonitor.EnableDoubleTapCtrl = Preferences.DoubleTapCtrlToggle;
            shortcutMonitor.SetBindings(built);
        }
        if (floatingBar != null)
        {
            string hold = GetPrimaryHoldGesture();
            string toggle = GetPrimaryToggleGesture();
            if (floatingBar.Dispatcher.CheckAccess())
                floatingBar.UpdateShortcutHints(hold, toggle);
            else if (!floatingBar.Dispatcher.HasShutdownStarted)
                floatingBar.Dispatcher.BeginInvoke(() => floatingBar.UpdateShortcutHints(hold, toggle));
        }
        ShortcutsChanged?.Invoke();
    }

    public void ResetShortcutsToDefaults()
    {
        Preferences.Shortcuts = CreateDefaultShortcuts();
        Preferences.DoubleTapCtrlToggle = true;
        SavePreferences();
    }

    public bool CanCaptureShortcutDirectly => shortcutMonitor != null;

    public void BeginShortcutCapture(Action<string> onCaptured, Action onCancelled = null)
    {
        if (shortcutMonitor == null)
        {
            onCancelled?.Invoke();
            return;
        }
        shortcutMonitor.BeginCapture(onCaptured, onCancelled);
    }

    public void CancelShortcutCapture() => shortcutMonitor?.CancelCapture();

    public string GetPrimaryHoldGesture()
    {
        EnsureDefaultShortcuts(Preferences);
        return Preferences.Shortcuts.FirstOrDefault(s => s.Enabled && s.ToolKind == "dictate" && s.Behavior == "hold")?.Gesture
            ?? Preferences.Shortcuts.FirstOrDefault(s => s.Enabled && s.Behavior == "hold")?.Gesture
            ?? "";
    }

    public string GetPrimaryToggleGesture()
    {
        EnsureDefaultShortcuts(Preferences);
        return Preferences.Shortcuts.FirstOrDefault(s => s.Enabled && s.ToolKind == "dictate" && s.Behavior == "toggle")?.Gesture
            ?? Preferences.Shortcuts.FirstOrDefault(s => s.Enabled && s.Behavior == "toggle")?.Gesture
            ?? "";
    }

    public void RefreshCachedWindowHandles()
    {
        try
        {
            IntPtr barHwnd = floatingBar != null ? new WindowInteropHelper(floatingBar).Handle : IntPtr.Zero;
            if (barHwnd != IntPtr.Zero) Interlocked.Exchange(ref cachedFloatingBarHwnd, barHwnd.ToInt64());
        }
        catch { }
        try
        {
            IntPtr mainHwnd = getMainWindowHandle != null ? getMainWindowHandle() : IntPtr.Zero;
            if (mainHwnd != IntPtr.Zero) Interlocked.Exchange(ref cachedMainWindowHwnd, mainHwnd.ToInt64());
        }
        catch { }
    }

    public void UpdateMainWindowHandle(IntPtr hwnd)
    {
        if (hwnd != IntPtr.Zero) Interlocked.Exchange(ref cachedMainWindowHwnd, hwnd.ToInt64());
    }

    public void SetVoiceActivationEnabled(bool enabled)
    {
        if (Preferences.VoiceActivationEnabled == enabled) return;
        Preferences.VoiceActivationEnabled = enabled;
        SavePreferences();
        SyncVoiceActivationState();
        Changed?.Invoke();
    }

    public string GetPrimaryWakeDisplay() => VoiceCommandConfig.Create(Preferences.VoiceWakePhrase, Preferences.VoiceStopPhrase).PrimaryWakeDisplay;
    public string GetPrimaryStopDisplay() => VoiceCommandConfig.Create(Preferences.VoiceWakePhrase, Preferences.VoiceStopPhrase).PrimaryStopDisplay;
    public string GetVoiceMenuLabel() => $"הפעלה קולית (\"{GetPrimaryWakeDisplay()}\" / \"{GetPrimaryStopDisplay()}\")";

    public void SetVoicePhrases(string wakePhrase, string stopPhrase)
    {
        string normWake = VoiceCommandConfig.NormalizeWakePhrase(wakePhrase);
        string normStop = VoiceCommandConfig.NormalizeStopPhrase(stopPhrase);
        if (string.Equals(Preferences.VoiceWakePhrase, normWake, StringComparison.Ordinal)
            && string.Equals(Preferences.VoiceStopPhrase, normStop, StringComparison.Ordinal))
        {
            return;
        }
        Preferences.VoiceWakePhrase = normWake;
        Preferences.VoiceStopPhrase = normStop;
        SavePreferences();
        SyncFloatingBarState();
        Changed?.Invoke();
    }

    private void SyncVoiceActivationState()
    {
        if (audioRecorder == null || voiceMonitor == null) return;

        bool shouldListen = !stop.IsCancellationRequested
            && Preferences.VoiceActivationEnabled
            && !Paused
            && hasMicrophoneAvailable
            && voiceMonitor.IsSupported;

        if (!shouldListen)
        {
            try { if (voiceMonitor.IsRunning) voiceMonitor.Stop(); } catch { }
            try { if (audioRecorder.IsMonitoring && !IsDictating) audioRecorder.StopMonitoring(); } catch { }
            return;
        }

        try
        {
            if (audioRecorder.IsMonitoring && !IsDictating && audioRecorder.MonitoredDeviceId != Preferences.SelectedMicrophoneId)
            {
                audioRecorder.StopMonitoring();
            }
            if (!audioRecorder.IsMonitoring)
            {
                audioRecorder.StartMonitoring(Preferences.SelectedMicrophoneId);
            }
            if (!voiceMonitor.IsRunning)
            {
                voiceMonitor.Start();
            }
        }
        catch (Exception ex)
        {
            LogEvent("VOICE_MON_ERR", ex.GetType().Name);
            if (string.Equals(ex.Message, "NO_MICROPHONE_FOUND", StringComparison.Ordinal))
            {
                hasMicrophoneAvailable = false;
            }
        }
    }

    private IntPtr ResolveShortcutTargetWindow(IntPtr fg)
    {
        RefreshCachedWindowHandles();
        IntPtr barHwnd = new IntPtr(Interlocked.Read(ref cachedFloatingBarHwnd));
        if (fg != IntPtr.Zero && fg != barHwnd && !NativeInsertion.IsShellNonEditorWindow(fg)) return fg;
        return CaptureExternalTargetWindow();
    }

    public IntPtr CaptureExternalTargetWindow()
    {
        RefreshCachedWindowHandles();
        IntPtr fg = GetForegroundWindow();
        IntPtr barHwnd = new IntPtr(Interlocked.Read(ref cachedFloatingBarHwnd));
        IntPtr mainHwnd = new IntPtr(Interlocked.Read(ref cachedMainWindowHwnd));
        if (fg != IntPtr.Zero && fg != barHwnd && !NativeInsertion.IsShellNonEditorWindow(fg)) return fg;
        return mainHwnd;
    }

    public async Task<JsonElement> Request(string route, object body = null, int timeoutSeconds = 20)
    {
        using var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, route);
        if (body != null) request.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        cts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        using var response = await http.SendAsync(request, cts.Token);
        string raw = await response.Content.ReadAsStringAsync(cts.Token);
        var result = JsonSerializer.Deserialize<JsonElement>(raw);
        if (!response.IsSuccessStatusCode)
        {
            string code = result.TryGetProperty("error", out var error) ? error.GetString() : "CONNECTION_FAILED";
            if (code == "ALL_PROVIDERS_FAILED"
                && result.TryGetProperty("providerErrors", out var provErrs)
                && provErrs.ValueKind == JsonValueKind.Array)
            {
                string specific = null;
                foreach (var item in provErrs.EnumerateArray())
                {
                    if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("error", out var errProp))
                        continue;
                    string candidateErr = errProp.GetString() ?? "";
                    if (string.Equals(candidateErr, "EMPTY_TRANSCRIPT", StringComparison.Ordinal))
                    {
                        specific = "EMPTY_TRANSCRIPT";
                        break;
                    }
                    if (specific == null && (
                        candidateErr == "PROVIDER_TIMEOUT"
                        || candidateErr == "PROVIDER_HTTP_401"
                        || candidateErr == "PROVIDER_HTTP_402"
                        || candidateErr == "PROVIDER_HTTP_403"
                        || candidateErr == "PROVIDER_HTTP_429"))
                    {
                        specific = candidateErr;
                    }
                }
                if (!string.IsNullOrEmpty(specific))
                {
                    code = specific;
                }
            }
            throw new InvalidOperationException(code);
        }
        return result;
    }

    public async Task Run()
    {
        try
        {
            if (AppEntry.IsPreview) await StartRuntimeAsync();
            else
            {
                try { await Request("/api/status", null, 5); }
                catch { await StartRuntimeAsync(); }
            }
        }
        catch
        {
            if (stop.IsCancellationRequested) return;
            startupGraceElapsed = true;
            Status = AppEntry.IsPreview ? Explain("PREVIEW_NOT_READY") : "לא ניתן להפעיל את השירות. בדקו את ההתקנה.";
            Changed?.Invoke();
            if (AppEntry.IsPreview) return;
        }

        await RefreshProvidersAndHistoryAsync();
        await RefreshWorkspaceAsync();

        int pollCounter = 0;
        int consecutiveFailures = 0;
        int backgroundSyncRunning = 0;
        DateTime lastStatusSyncUtc = DateTime.UtcNow;
        DateTime lastWorkspaceSyncUtc = DateTime.UtcNow;
        bool lastNotifiedConnected = Connected;
        bool lastNotifiedPaused = Paused;
        string lastNotifiedStatus = Status;
        string lastNotifiedActivity = LastActivity;
        string lastNotifiedError = LastErrorCode;

        while (!stop.IsCancellationRequested)
        {
            if ((DateTime.UtcNow - lastMicCheckUtc).TotalSeconds >= 15)
            {
                lastMicCheckUtc = DateTime.UtcNow;
                bool hadMic = hasMicrophoneAvailable;
                try { hasMicrophoneAvailable = DesktopAudioRecorder.GetInputDevices().Count > 0; }
                catch { hasMicrophoneAvailable = false; }
                if (hadMic != hasMicrophoneAvailable
                    || (Preferences.VoiceActivationEnabled && !Paused && hasMicrophoneAvailable && audioRecorder?.IsMonitoring == false))
                {
                    SyncVoiceActivationState();
                }
            }

            bool deliveredAnyJob = false;
            bool longPollActive = false;
            try
            {
                // Long poll: the local service answers the moment a paste arrives instead of once a second.
                var response = await Request("/api/desktop/poll", new { clientId, name = Environment.MachineName, paused = Paused, waitMs = 8000 }, 15);
                longPollActive = response.TryGetProperty("longPoll", out var lpProp) && lpProp.ValueKind == JsonValueKind.True;
                consecutiveFailures = 0;
                Connected = true;
                startupGraceElapsed = true;
                Status = Paused ? "ההדבקה מושהית" : "מוכן לקבל טקסט";
                foreach (var job in response.GetProperty("jobs").EnumerateArray())
                {
                    deliveredAnyJob = true;
                    string id = job.GetProperty("id").GetString();
                    string senderName = job.TryGetProperty("senderName", out var snProp) ? (snProp.GetString() ?? "") : "";
                    string senderSuffix = string.IsNullOrWhiteSpace(senderName) ? "" : $" ({senderName})";
                    var result = Paused
                        ? InsertionResult.Of("blocked", "RECEIVER_PAUSED")
                        : await Task.Run(() => processor.Deliver(id, job.GetProperty("text").GetString()));
                    await Request("/api/desktop/ack", new { clientId, id, result.state, result.reason }, 10);
                    ReportReceivedPaste(result, senderSuffix);
                }

                bool needStatusSync = deliveredAnyJob || (DateTime.UtcNow - lastStatusSyncUtc).TotalSeconds >= 20;
                bool needWorkspaceSync = deliveredAnyJob || (DateTime.UtcNow - lastWorkspaceSyncUtc).TotalSeconds >= 60;
                if (needStatusSync) lastStatusSyncUtc = DateTime.UtcNow;
                if (needWorkspaceSync) lastWorkspaceSyncUtc = DateTime.UtcNow;
                if ((DateTime.UtcNow - lastUpdateCheckUtc).TotalHours >= 6
                    && (DateTime.UtcNow - serviceStartedUtc).TotalSeconds >= 20)
                {
                    _ = CheckForUpdateAsync();
                }
                if ((needStatusSync || needWorkspaceSync) && Interlocked.CompareExchange(ref backgroundSyncRunning, 1, 0) == 0)
                {
                    _ = Task.Run(async () =>
                    {
                        try
                        {
                            if (needStatusSync) await RefreshProvidersAndHistoryAsync();
                            if (needWorkspaceSync) await RefreshWorkspaceAsync();
                        }
                        finally
                        {
                            Interlocked.Exchange(ref backgroundSyncRunning, 0);
                        }
                    });
                }
                pollCounter++;
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
            catch
            {
                Connected = false;
                if ((DateTime.UtcNow - serviceStartedUtc).TotalSeconds >= 5) startupGraceElapsed = true;
                Status = "ממתין לשירות המקומי";
                consecutiveFailures++;
                if (consecutiveFailures >= 3 && (runtime == null || runtime.HasExited))
                {
                    LogEvent("RUNTIME_RESTART", $"consecutiveFailures={consecutiveFailures} exited={runtime?.HasExited}");
                    try
                    {
                        await StartRuntimeAsync();
                        consecutiveFailures = 0;
                    }
                    catch (Exception ex)
                    {
                        LogEvent("RUNTIME_RESTART_ERR", ex.GetType().Name);
                        if (AppEntry.IsPreview)
                        {
                            Status = Explain("PREVIEW_NOT_READY");
                            Changed?.Invoke();
                            return;
                        }
                    }
                }
            }

            if (deliveredAnyJob
                || lastNotifiedConnected != Connected
                || lastNotifiedPaused != Paused
                || !string.Equals(lastNotifiedStatus, Status, StringComparison.Ordinal)
                || !string.Equals(lastNotifiedActivity, LastActivity, StringComparison.Ordinal)
                || !string.Equals(lastNotifiedError, LastErrorCode, StringComparison.Ordinal))
            {
                lastNotifiedConnected = Connected;
                lastNotifiedPaused = Paused;
                lastNotifiedStatus = Status;
                lastNotifiedActivity = LastActivity;
                lastNotifiedError = LastErrorCode;
                Changed?.Invoke();
            }

            try { await Task.Delay(longPollActive ? 25 : 1000, stop.Token); } catch (OperationCanceledException) { break; }
        }
    }

    public async Task RefreshProvidersAndHistoryAsync()
    {
        try
        {
            var status = await Request("/api/status", null, 5);
            if (status.TryGetProperty("account", out var accJson))
            {
                Account = JsonSerializer.Deserialize<AccountInfo>(accJson.GetRawText(), jsonOptions) ?? new();
            }
            if (status.TryGetProperty("providerKeys", out var pkJson))
            {
                ProviderKeysStatus = pkJson.Clone();
            }
            if (status.TryGetProperty("cloud", out var clJson))
            {
                CloudStatus = JsonSerializer.Deserialize<CloudSyncStatusInfo>(clJson.GetRawText(), jsonOptions) ?? new();
            }
            if (status.TryGetProperty("cloudLink", out var clLinkJson))
            {
                CloudLink = JsonSerializer.Deserialize<CloudLinkStatusInfo>(clLinkJson.GetRawText(), jsonOptions) ?? new();
                ReconcileRemotePasteTargetWithCloudLink();
            }
            if (status.TryGetProperty("providers", out var providersJson))
            {
                var list = JsonSerializer.Deserialize<List<ProviderStatusInfo>>(providersJson.GetRawText(), jsonOptions) ?? new();
                AvailableProviders = list;
                if (LastErrorCode == "NO_PROVIDERS_CONFIGURED" && list.Any(p => p.Configured))
                {
                    ClearProblem();
                }
                if (!Preferences.HasCustomProviders)
                {
                    var configured = list.Where(p => p.Configured).Select(p => p.Id).ToList();
                    if (configured.Count > 0)
                    {
                        var preferred = configured.Contains("elevenlabs") ? new List<string> { "elevenlabs" } : new List<string> { configured[0] };
                        Preferences.SelectedProviders = preferred;
                    }
                }
            }
        }
        catch { }

        await RefreshHistoryAsync();
    }

    // Do not hold a delivery turn while refreshing unrelated Studio panels.
    private async Task RefreshAfterDeliveryAsync()
    {
        if (refreshingRecordings) { refreshAgain = true; return; }
        refreshingRecordings = true;
        try
        {
            do
            {
                refreshAgain = false;
                await RefreshHistoryAsync();
                await RefreshWorkspaceAsync();
            } while (refreshAgain && !stop.IsCancellationRequested);
        }
        finally { refreshingRecordings = false; }
    }

    public async Task RefreshHistoryAsync()
    {
        try
        {
            var res = await Request("/api/history", null, 5);
            if (res.TryGetProperty("history", out var histJson))
            {
                HistoryItems = JsonSerializer.Deserialize<List<DesktopHistoryItem>>(histJson.GetRawText(), jsonOptions) ?? new();
                HistoryChanged?.Invoke();
            }
        }
        catch { }
    }

    private string GetToolTag(string toolKind, string presetId)
    {
        if (toolKind == "preset")
        {
            string name = PresetItems.FirstOrDefault(p => p.Id == presetId)?.Name;
            return string.IsNullOrWhiteSpace(name) ? "תבנית AI" : name;
        }
        return toolKind switch
        {
            "polish" => "ליטוש AI",
            "translate" => "תרגום חי",
            "command" => "פקודה קולית",
            "note" => "פתק קולי",
            "meeting" => "הקלטת פגישה",
            "lens" => "עדשת מסך",
            _ => GetSelectedEngineSummary(),
        };
    }

    public void StartDesktopRecording(bool handsFree, IntPtr targetWindow, bool pasteOnFinish, bool meetingMode = false)
    {
        StartDesktopRecordingCore(
            toolKind: meetingMode ? "meeting" : "dictate",
            triggerGesture: handsFree ? GetPrimaryToggleGesture() : GetPrimaryHoldGesture(),
            presetId: "",
            handsFree: handsFree,
            targetWindow: targetWindow,
            pasteOnFinish: meetingMode ? false : pasteOnFinish);
    }

    public void StartToolRecording(ShortcutBinding binding, bool handsFree, IntPtr targetWindow)
    {
        string toolKind = string.IsNullOrWhiteSpace(binding?.ToolKind) ? "dictate" : binding.ToolKind;
        bool pasteOnFinish = toolKind is not ("note" or "meeting" or "lens");
        StartDesktopRecordingCore(
            toolKind: toolKind,
            triggerGesture: binding?.GestureText ?? (handsFree ? GetPrimaryToggleGesture() : GetPrimaryHoldGesture()),
            presetId: binding?.PresetId ?? "",
            handsFree: handsFree,
            targetWindow: targetWindow,
            pasteOnFinish: pasteOnFinish);
    }

    private void StartDesktopRecordingCore(
        string toolKind,
        string triggerGesture,
        string presetId,
        bool handsFree,
        IntPtr targetWindow,
        bool pasteOnFinish,
        bool voiceActivated = false,
        int preRollBytes = 0)
    {
        if (IsDictating) return;
        if (audioRecorder == null) audioRecorder = new DesktopAudioRecorder();

        bool meetingMode = toolKind == "meeting";
        bool lensMode = toolKind == "lens";
        bool noteMode = toolKind == "note";

        try
        {
            RefreshCachedWindowHandles();
            if (targetWindow == IntPtr.Zero) targetWindow = CaptureExternalTargetWindow();
            dictationHandsFree = handsFree;
            dictationPasteOnFinish = pasteOnFinish;
            IsMeetingRecording = meetingMode;

            ScreenLensSnapshot lensSnap = lensMode ? ScreenLensCapture.CaptureWindow(targetWindow) : null;
            if (lensSnap != null) PendingLensSnapshot = lensSnap;

            Task<ActiveAppContextInfo> bgContextTask = (meetingMode || lensMode || noteMode)
                ? null
                : Task.Run(() => DesktopContextInspector.CaptureContext(targetWindow));
            var capturedContext = bgContextTask?.IsCompletedSuccessfully == true ? bgContextTask.Result : null;

            string idPrefix = meetingMode ? "meet-" : (lensMode ? "lens-" : "desk-");
            string recId = idPrefix + Guid.NewGuid().ToString("N").Substring(0, 16);
            string recordingsDir = Path.Combine(Data, "recordings");
            Directory.CreateDirectory(recordingsDir);
            string liveWavPath = Path.Combine(recordingsDir, recId + ".wav");
            activeSession = new ActiveRecordingSession
            {
                RecordingId = recId,
                LiveWavPath = liveWavPath,
                Audio = new LiveRecording(recId),
                Options = CaptureRecordingOptions(),
                ToolKind = toolKind,
                Label = GetToolTag(toolKind, presetId),
                TriggerGesture = triggerGesture ?? "",
                OverridePresetId = presetId ?? "",
                HandsFree = handsFree,
                PasteOnFinish = pasteOnFinish,
                VoiceActivated = voiceActivated,
                CapturedLensSnapshot = lensSnap,
                ContextWindow = targetWindow,
                PendingContextTask = bgContextTask,
            };

            IsDictating = true;
            if (shortcutMonitor != null)
            {
                shortcutMonitor.IsRecordingActive = true;
                shortcutMonitor.IsHandsFreeActive = handsFree;
            }
            if (Preferences.AutoDuckAudio && !meetingMode)
            {
                audioDucker.Duck();
            }

            bool hasSelectionCmd = toolKind == "command"
                || (!meetingMode && !lensMode && !noteMode && Preferences.VoiceCommandOnSelection && !string.IsNullOrWhiteSpace(capturedContext?.SelectedText));

            bool useLiveStream = ShouldUseLiveStreamingForSession(toolKind, hasSelectionCmd);
            activeSession.IsLiveStreaming = useLiveStream;
            DispatchLivePreview("");

            string engineTag = hasSelectionCmd && toolKind == "dictate"
                ? "פקודה קולית"
                : (useLiveStream ? "Scribe v3 Live" : GetToolTag(toolKind, presetId));

            string gestureHint = string.IsNullOrWhiteSpace(triggerGesture)
                ? (handsFree ? "לחצו שוב לסיום" : "שחררו לסיום")
                : (handsFree ? $"לחצו {triggerGesture} או 'סיום'" : $"שחררו {triggerGesture} לסיום");

            string idlePrompt = toolKind switch
            {
                "lens" => handsFree ? $"שאלו בקול על המסך · {gestureHint}" : $"שאלו בקול על המסך · שחררו {triggerGesture}",
                "note" => handsFree ? $"מקליט פתק קולי · {gestureHint}" : $"מקליט פתק קולי · שחררו {triggerGesture}",
                "meeting" => $"מקליט פגישה · {gestureHint}",
                _ => handsFree ? $"הקלטה חופשית · {gestureHint}" : (string.IsNullOrWhiteSpace(triggerGesture) ? "שחרר להדבקה" : $"שחרר {triggerGesture} להדבקה"),
            };
            string voicePrompt = handsFree
                ? $"מזהה דיבור · {(string.IsNullOrWhiteSpace(triggerGesture) ? "לחצו שוב לסיום" : triggerGesture + " לסיום")}"
                : $"מזהה דיבור · {(string.IsNullOrWhiteSpace(triggerGesture) ? "שחרר להדבקה" : "שחרר " + triggerGesture)}";

            recordingStatus = meetingMode
                ? $"מקליט פגישה · {gestureHint}"
                : lensMode
                    ? $"עדשת מסך פעילה ({lensSnap?.AppName ?? "חלון פעיל"}) · {gestureHint}"
                    : noteMode
                        ? $"מקליט פתק קולי לשמירה · {gestureHint}"
                        : hasSelectionCmd
                            ? $"פקודה קולית לטקסט מסומן ({capturedContext?.AppName}) · {gestureHint}"
                            : handsFree
                                ? $"הקלטה חופשית ({engineTag}) · {gestureHint}"
                                : $"מקליט ({capturedContext?.AppName ?? engineTag}) · {gestureHint}";

            string stopDisplay = GetPrimaryStopDisplay();
            if (voiceActivated)
            {
                idlePrompt = $"אמרו \"{stopDisplay}\" לסיום";
                voicePrompt = $"מזהה דיבור · אמרו \"{stopDisplay}\" לסיום";
            }
            else if (Preferences.VoiceActivationEnabled && !meetingMode)
            {
                voicePrompt = $"{voicePrompt} · או אמרו \"{stopDisplay}\"";
            }

            floatingBar?.ShowRecording(handsFree, engineTag, idlePrompt, voicePrompt, forceVisible: voiceActivated);
            if (voiceMonitor != null) voiceMonitor.IsRecordingActive = !meetingMode;
            audioRecorder.StartRecording(Preferences.SelectedMicrophoneId, liveWavPath, recId, preRollBytes);
            if (activeSession.IsLiveStreaming)
            {
                var liveSessionRef = activeSession;
                liveSessionRef.LiveSessionInitTask = StartAndPumpLiveSessionAsync(liveSessionRef);
            }
            hasMicrophoneAvailable = true;
            ClearProblem();
            LogEvent("RECORD_START", $"id={recId} tool={toolKind} handsFree={handsFree} gesture={triggerGesture} file={Path.GetFileName(liveWavPath)}");
            DictationStateChanged?.Invoke(true, DictationStatusText);
        }
        catch (Exception ex)
        {
            LogEvent("RECORD_START_ERR", ex.GetType().Name);
            activeSession = null;
            if (voiceMonitor != null) voiceMonitor.IsRecordingActive = false;
            lastSessionEndedTick = Environment.TickCount64;
            audioDucker.Restore();
            IsDictating = false;
            IsMeetingRecording = false;
            if (shortcutMonitor != null)
            {
                shortcutMonitor.IsRecordingActive = false;
                shortcutMonitor.IsHandsFreeActive = false;
            }
            if (string.Equals(ex.Message, "NO_MICROPHONE_FOUND", StringComparison.Ordinal))
            {
                hasMicrophoneAvailable = false;
            }
            string friendly = Explain(ex.Message);
            RecordProblem(ex.Message, friendly);
            activityStatus = friendly;
            floatingBar?.ShowFeedback(DictationStatusText, isError: true);
            DictationStateChanged?.Invoke(false, DictationStatusText);
        }
    }

    public void CancelDesktopRecording()
    {
        if (!IsDictating) return;
        var session = activeSession;
        activeSession = null;
        if (session != null)
        {
            session.LiveStopping = true;
            if (session.IsLiveStreaming)
            {
                _ = CancelLiveSessionSafeAsync(session);
            }
        }
        DispatchLivePreview("");
        if (voiceMonitor != null) voiceMonitor.IsRecordingActive = false;
        lastSessionEndedTick = Environment.TickCount64;
        RecordedAudioClip clip = null;
        try { clip = audioRecorder?.StopRecording(); } catch { }
        audioDucker.Restore();
        IsDictating = false;
        IsMeetingRecording = false;
        dictationHandsFree = false;
        if (shortcutMonitor != null)
        {
            shortcutMonitor.IsRecordingActive = false;
            shortcutMonitor.IsHandsFreeActive = false;
        }

        string recId = !string.IsNullOrWhiteSpace(session?.RecordingId) ? session.RecordingId : (clip?.RecordingId ?? "");
        string wavPath = !string.IsNullOrWhiteSpace(clip?.WavFilePath) ? clip.WavFilePath : (session?.LiveWavPath ?? "");
        bool hasSubstantialAudio = clip != null
            && clip.Duration.TotalSeconds >= 2.5
            && !string.IsNullOrWhiteSpace(wavPath)
            && File.Exists(wavPath)
            && new FileInfo(wavPath).Length > 44;

        if (hasSubstantialAudio && !string.IsNullOrWhiteSpace(recId))
        {
            lastRecordingId = recId;
            EnsureLocalHistoryFallback(recId, Path.GetFileName(wavPath), clip.Duration.TotalSeconds, "RECORDING_CANCELED_SAVED", session?.ToolKind ?? "dictate");
            LogEvent("RECORD_CANCEL", $"id={recId} dur={clip.Duration.TotalSeconds:F1}s saved=true file={Path.GetFileName(wavPath)}");
            activityStatus = "ההקלטה בוטלה · הקובץ נשמר בהיסטוריה לשחזור";
            feedbackRecordingId = recId;
            floatingBar?.ShowFeedback("ההקלטה בוטלה · נשמרה בהיסטוריה", isError: false, allowRetry: true);
        }
        else
        {
            if (!string.IsNullOrWhiteSpace(wavPath) && File.Exists(wavPath))
            {
                try { File.Delete(wavPath); } catch { }
            }
            LogEvent("RECORD_CANCEL", $"id={recId} dur={clip?.Duration.TotalSeconds ?? 0:F1}s saved=false");
            activityStatus = "ההקלטה בוטלה";
            floatingBar?.ShowFeedback("ההקלטה בוטלה", isError: false);
        }
        DictationStateChanged?.Invoke(false, DictationStatusText);
    }

    public async Task StopAndTranscribeAsync(string meetingTitle = "", bool voiceStopped = false, int trimTailBytes = 0)
    {
        if (!IsDictating) return;
        IsDictating = false;
        var session = activeSession;
        // Stop the network pump but keep accepting the recorder's synchronous final flush.
        if (session != null) session.LiveStopping = true;
        DispatchLivePreview("");
        if (voiceStopped && session != null) session.VoiceStopped = true;
        if (voiceMonitor != null) voiceMonitor.IsRecordingActive = false;
        lastSessionEndedTick = Environment.TickCount64;

        bool canAutoPaste = session == null || session.PasteOnFinish;
        bool shouldPaste = canAutoPaste && dictationPasteOnFinish
            && ((Preferences.InstantPaste && session?.Options.InstantPaste != false) || session?.ToolKind == "command");
        IntPtr targetWindow = session?.ContextWindow ?? IntPtr.Zero;
        bool wasMeeting = IsMeetingRecording || session?.ToolKind == "meeting";
        IsMeetingRecording = false;
        dictationHandsFree = false;
        if (shortcutMonitor != null)
        {
            shortcutMonitor.IsRecordingActive = false;
            shortcutMonitor.IsHandsFreeActive = false;
        }

        RecordedAudioClip clip;
        try
        {
            clip = audioRecorder.StopRecording(trimTailBytes);
        }
        catch (Exception ex)
        {
            if (session?.IsLiveStreaming == true) _ = CancelLiveSessionSafeAsync(session);
            LogEvent("RECORD_STOP_ERR", $"id={session?.RecordingId} err={ex.GetType().Name}");
            audioDucker.Restore();
            string friendly = Explain(ex.Message);
            RecordProblem(ex.Message, friendly);
            activityStatus = friendly;
            floatingBar?.ShowFeedback(DictationStatusText, isError: true);
            DictationStateChanged?.Invoke(false, DictationStatusText);
            return;
        }
        finally
        {
            activeSession = null;
            audioDucker.Restore();
        }

        string recId = !string.IsNullOrWhiteSpace(session?.RecordingId) ? session.RecordingId : (clip.RecordingId ?? "");
        string wavPath = !string.IsNullOrWhiteSpace(clip.WavFilePath) ? clip.WavFilePath : (session?.LiveWavPath ?? "");
        bool hasDiskFile = !string.IsNullOrWhiteSpace(wavPath) && File.Exists(wavPath) && new FileInfo(wavPath).Length > 44;
        long totalBytes = clip.TotalWavBytes > 0 ? clip.TotalWavBytes : (clip.WavBytes?.Length ?? 0);
        if (session?.IsLiveStreaming == true && !session.Audio.Seal(totalBytes - 44, trimTailBytes))
            session.LiveFailed = true;

        if ((!hasDiskFile && (clip.WavBytes == null || clip.WavBytes.Length <= 44))
            || totalBytes <= 44
            || clip.Duration.TotalMilliseconds < 180)
        {
            if (session?.IsLiveStreaming == true)
            {
                _ = CancelLiveSessionSafeAsync(session);
            }
            if (!string.IsNullOrWhiteSpace(wavPath) && File.Exists(wavPath))
            {
                try { File.Delete(wavPath); } catch { }
            }
            LogEvent("RECORD_TOO_SHORT", $"id={recId} durMs={clip.Duration.TotalMilliseconds:F0} bytes={totalBytes}");
            lastSessionEndedTick = Environment.TickCount64;
            if (session?.VoiceActivated == true || voiceStopped)
            {
                activityStatus = "לא נקלט דיבור";
                floatingBar?.ShowFeedback("לא נקלט דיבור · מוכן להכתבה", isError: false);
            }
            else
            {
                activityStatus = "ההקלטה קצרה מדי";
                floatingBar?.ShowFeedback("לא נקלט דיבור · נסו להקליט מעט יותר", isError: true);
            }
            DictationStateChanged?.Invoke(false, DictationStatusText);
            SyncVoiceActivationState();
            return;
        }

        LogEvent("RECORD_STOP", $"id={recId} dur={clip.Duration.TotalSeconds:F2}s bytes={totalBytes} peakRms={clip.PeakRms:F3} hasVoice={clip.HasVoice}");

        lastRecordingId = recId;
        // The recorder already finalized the WAV. Queue its path without retaining another audio buffer.
        byte[] audio = hasDiskFile ? null : clip.WavBytes;
        double duration = clip.Duration.TotalSeconds;
        clip = null;
        if (wasMeeting)
        {
            await SummarizeMeetingAsync(meetingTitle, "", audio, duration, recId, wavPath);
            return;
        }

        if (session?.ToolKind == "lens")
        {
            await HandleVoiceLensCoreAsync(audio, targetWindow, session.CapturedLensSnapshot, recId, wavPath);
            return;
        }

        await TranscribeWavAsync(audio, shouldPaste, targetWindow, duration, null, session);
    }

    private async Task HandleVoiceLensCoreAsync(byte[] wavBytes, IntPtr targetWindow, ScreenLensSnapshot snapshot, string recordingId, string liveWavPath)
    {
        using var turn = await recordingQueue.EnterAsync();
        activityStatus = "מנתח את המסך ועונה על השאלה הקולית…";
        DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        string recId = !string.IsNullOrWhiteSpace(recordingId) ? recordingId : ("lens-" + Guid.NewGuid().ToString("N").Substring(0, 14));
        string savedPath = EnsureWavSavedOnDisk(recId, wavBytes, liveWavPath);
        try
        {
            var ans = await AskScreenLensAsync("", wavBytes, targetWindow, snapshot, recId, savedPath);
            ClearProblem();
            if (!string.IsNullOrWhiteSpace(ans?.Answer))
            {
                SetClipboardSafe(ans.Answer);
            }
            activityStatus = "תשובת עדשת המסך מוכנה והועתקה ללוח";
            LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
            ShowProcessingFeedback("תשובת עדשת המסך מוכנה", isError: false);
            if (!IsDictating && recordingQueue.Count == 1) showMainWindowAction?.Invoke();
        }
        catch (Exception ex)
        {
            LogEvent("LENS_FAIL", $"id={recId} err={ex.GetType().Name}");
            if (!string.IsNullOrWhiteSpace(savedPath) && File.Exists(savedPath))
            {
                EnsureLocalHistoryFallback(recId, Path.GetFileName(savedPath), 0, ex.Message, "lens");
            }
            string friendly = Explain(ex.Message);
            RecordProblem(ex.Message, friendly);
            activityStatus = friendly;
            LastActivity = activityStatus;
            ShowProcessingFeedback("עדשת המסך נכשלה · ההקלטה נשמרה", isError: true, retryId: string.IsNullOrWhiteSpace(savedPath) ? null : recId);
        }
        finally
        {
            SyncVoiceActivationState();
            Changed?.Invoke();
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        }
    }

    public Task TranscribeWavAsync(byte[] wavBytes, bool pasteToTarget, IntPtr targetWindow, double durationSec = 0, ActiveAppContextInfo context = null) =>
        TranscribeWavAsync(wavBytes, pasteToTarget, targetWindow, durationSec, context, null);

    private async Task TranscribeWavAsync(byte[] wavBytes, bool pasteToTarget, IntPtr targetWindow, double durationSec, ActiveAppContextInfo context, ActiveRecordingSession session)
    {
        string reqId = session?.RecordingId ?? ("desk-" + Guid.NewGuid().ToString("N").Substring(0, 16));
        lastRecordingId = reqId;
        string savedWavPath = EnsureWavSavedOnDisk(reqId, wavBytes, session?.LiveWavPath);
        string toolKind = session?.ToolKind ?? "dictate";
        var settings = session?.Options ?? CaptureRecordingOptions();
        string effectivePresetId = !string.IsNullOrWhiteSpace(session?.OverridePresetId)
            ? session.OverridePresetId : settings.PresetId;
        var providers = settings.Providers;
        string language = settings.Language, targetLanguage = settings.TargetLanguage;
        string mode = settings.Mode, wakePhrase = settings.WakePhrase, stopPhrase = settings.StopPhrase;
        bool autoTone = settings.AutoTone, commandOnSelection = settings.CommandOnSelection;
        var contextTask = session?.PendingContextTask;
        if (session == null && context == null)
            contextTask = Task.Run(() => DesktopContextInspector.CaptureContext(targetWindow));

        string casualStyle = settings.CasualStyle;
        using var turn = await recordingQueue.StartTranscriptionAsync();
        var ctx = context;
        if (contextTask != null)
        {
            try { ctx = await contextTask.WaitAsync(TimeSpan.FromMilliseconds(350)); }
            catch (Exception ex) { LogEvent("CONTEXT_UNAVAILABLE", ex.GetType().Name); }
        }
        bool hasSelectionCmd = toolKind == "command"
            || (toolKind == "dictate" && commandOnSelection && !string.IsNullOrWhiteSpace(ctx?.SelectedText));

        string effectiveMode = toolKind switch
        {
            "polish" => "polish",
            "translate" => "translate",
            "command" => "command",
            "preset" => "polish",
            _ => hasSelectionCmd ? "command" : mode,
        };
        if (toolKind == "dictate" && effectiveMode == "dictation" && autoTone
            && !string.IsNullOrWhiteSpace(effectivePresetId) && effectivePresetId != "polish-default")
        {
            effectiveMode = "polish";
        }

        string translationEngine = TranslationEngine(effectiveMode, targetLanguage, settings.FastChinese);
        string processingMsg = toolKind switch
        {
            "polish" => "מתמלל ומלטש בניסוח AI…",
            "translate" => "מתמלל ומתרגם לשפת היעד…",
            "note" => "מתמלל ושומר פתק קולי…",
            "preset" => $"מעבד עם {session?.Label ?? "תבנית AI"}…",
            _ => hasSelectionCmd ? "מבצע פקודה קולית על הטקסט המסומן…" : "מתמלל הקלטה…",
        };
        activityStatus = processingMsg;
        ShowProcessing(processingMsg);
        DictationStateChanged?.Invoke(IsDictating, DictationStatusText);

        try
        {
            bool hasLocalFile = !string.IsNullOrWhiteSpace(savedWavPath) && File.Exists(savedWavPath);
            JsonElement res = default;
            bool completedViaLive = false;

            if (session?.IsLiveStreaming == true && effectiveMode is ("dictation" or "translate" or "polish") && !hasSelectionCmd)
            {
                try
                {
                    // The last chunk may already be in transit. Never commit ahead of it.
                    if (session.LiveSessionInitTask != null) await session.LiveSessionInitTask;
                    await session.LivePump;
                    if (session.ScopeError != null) throw new InvalidOperationException(session.ScopeError);
                    if (session.LiveFailed || string.IsNullOrWhiteSpace(session.LiveSessionId))
                        throw new InvalidOperationException("LIVE_INCOMPLETE");

                    byte[] tailPcm = session.Audio.TakeTail();
                    LogEvent("LIVE_FINISH_START", $"id={reqId} dur={durationSec:F1}s tailBytes={tailPcm.Length}");
                    res = await Request("/api/live/finish", new
                    {
                        sessionId = session.LiveSessionId,
                        requestId = reqId,
                        mode = effectiveMode,
                        presetId = effectivePresetId,
                        tailPcmBase64 = tailPcm.Length > 0 ? Convert.ToBase64String(tailPcm) : "",
                        audioFile = hasLocalFile ? Path.GetFileName(savedWavPath) : "",
                        durationSec,
                        language,
                        targetLanguage,
                        translationEngine,
                        casualStyle,
                        appContext = autoTone ? ctx : null,
                        stripWakePhrase = session.VoiceActivated,
                        stripStopPhrase = session.VoiceStopped,
                        wakePhrase,
                        stopPhrase,
                        waitMs = 1500,
                    }, timeoutSeconds: effectiveMode == "dictation" ? 8 : 55);
                    bool emptyCommand = res.TryGetProperty("emptyAfterVoiceCommandStrip", out var empty) && empty.ValueKind == JsonValueKind.True;
                    if (!emptyCommand && (!res.TryGetProperty("output", out var resultText) || string.IsNullOrWhiteSpace(resultText.GetString())
                        || !res.TryGetProperty("mode", out var resultMode) || resultMode.GetString() != effectiveMode))
                        throw new InvalidOperationException("LIVE_INCOMPLETE");
                    completedViaLive = true;
                }
                catch (Exception liveEx)
                {
                    _ = CancelLiveSessionSafeAsync(session);
                    if (IsLiveScopeError(liveEx)) throw;
                    LogEvent("LIVE_FALLBACK_BATCH", $"id={reqId} reason={liveEx.GetType().Name}");
                    ShowProcessing("מתמלל את ההקלטה המלאה");
                }
            }
            else if (session?.IsLiveStreaming == true)
            {
                _ = CancelLiveSessionSafeAsync(session);
            }

            if (!completedViaLive)
            {
                LogEvent("TRANSCRIBE_START", $"id={reqId} mode={effectiveMode} style={casualStyle} dur={durationSec:F1}s localFile={hasLocalFile} providers={string.Join(",", providers)}");
                res = await Request("/api/transcribe", new
                {
                    requestId = reqId,
                    audioFile = hasLocalFile ? Path.GetFileName(savedWavPath) : "",
                    audioBase64 = (!hasLocalFile && wavBytes != null) ? Convert.ToBase64String(wavBytes) : "",
                    mimeType = "audio/wav",
                    mode = effectiveMode,
                    language,
                    targetLanguage,
                    translationEngine,
                    providers,
                    deliverToDesktop = false,
                    source = "desktop",
                    durationSec,
                    presetId = effectivePresetId,
                    casualStyle,
                    appContext = (autoTone || hasSelectionCmd) ? ctx : null,
                    stripWakePhrase = session?.VoiceActivated == true,
                    stripStopPhrase = session?.VoiceStopped == true,
                    wakePhrase,
                    stopPhrase,
                }, timeoutSeconds: 14400);
            }

            await turn.WaitForDeliveryAsync();
            string output = res.TryGetProperty("output", out var outProp) ? outProp.GetString() : "";
            string rawTranscript = res.TryGetProperty("transcript", out var trProp) ? trProp.GetString() : output;
            bool transformed = res.TryGetProperty("transformed", out var tfProp) && tfProp.ValueKind == JsonValueKind.True;
            if (translationEngine.Length != 0 && (!transformed || !MatchesTranslationEngine(res, translationEngine)))
            {
                transformed = false;
                output = rawTranscript;
            }
            string resStatus = res.TryGetProperty("status", out var stProp) ? stProp.GetString() : "";
            LogEvent("TRANSCRIBE_OK", $"id={reqId} chars={output?.Length ?? 0} transformed={transformed} status={resStatus}");
            ClearProblem();

            if (resStatus == "empty_voice_command"
                || ((session?.VoiceActivated == true || session?.VoiceStopped == true) && string.IsNullOrWhiteSpace(output)))
            {
                if (!string.IsNullOrWhiteSpace(savedWavPath) && File.Exists(savedWavPath))
                {
                    try { File.Delete(savedWavPath); } catch { }
                }
                activityStatus = "לא נקלט טקסט להכתבה";
                LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
                ShowProcessingFeedback("לא נקלט דיבור · מוכן להכתבה", isError: false);
                return;
            }

            bool keepEditedDraft = settings.DraftRevision != draftRevision;
            if (!keepEditedDraft && !string.IsNullOrWhiteSpace(output))
            {
                Preferences.RawDraftText = rawTranscript ?? output;
                Preferences.DraftText = output;
                SavePreferences();
                DraftUpdated?.Invoke();
            }

            if (toolKind == "note" && !string.IsNullOrWhiteSpace(output))
            {
                await SaveNoteAsync("", BuildAutoNoteTitle(output), output, pinned: false);
                _ = RefreshHistoryAsync();
                activityStatus = "פתק קולי נשמר במרכז הפתקים";
                LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
                ShowProcessingFeedback("פתק קולי נשמר בפתקים", isError: false);
                return;
            }

            bool allowPaste = !keepEditedDraft && PreviewAllowsPaste(settings) && (session == null
                || (CanDeliverRecording(settings) && (Preferences.InstantPaste || toolKind == "command")));
            if (!keepEditedDraft && !transformed && effectiveMode is ("translate" or "command" or "polish"))
            {
                activityStatus = "העיבוד נכשל · המקור נשמר בטיוטה";
                LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
                ShowProcessingFeedback(activityStatus, isError: true);
            }
            else if (allowPaste && pasteToTarget && !string.IsNullOrWhiteSpace(output))
            {
                if (!hasSelectionCmd && GetActiveRemotePasteTarget().IsRemote)
                {
                    await DeliverOutputToActiveRemoteTargetAsync(output);
                }
                else
                {
                    var (insertResult, actualWindow) = await PasteAtCurrentFocusAsync(output, settings);
                    if (insertResult.state == "inserted")
                    {
                        activityStatus = hasSelectionCmd
                            ? "הטקסט המסומן הוחלף במקום"
                            : "הודבק בחלון הפעיל";
                        LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
                        ShowProcessingFeedback(activityStatus, isError: false);

                        if (CanLearnHostedEdits && !hasSelectionCmd && effectiveMode != "translate")
                        {
                            string ownerSubject = Account.Subject;
                            int sequence = Volatile.Read(ref pasteSequence);
                            DesktopContextInspector.MonitorPostPasteEditsAsync(actualWindow, output, async (orig, edited) =>
                            {
                                if (CanLearnHostedEdits && Account.Subject == ownerSubject && sequence == Volatile.Read(ref pasteSequence))
                                    await LearnFromEditAsync(orig, edited, ownerSubject);
                            }, stop.Token);
                        }
                    }
                    else
                    {
                        ShowDraftPasteFeedback(insertResult.state, insertResult.reason,
                            AppEntry.IsPreview ? null : () => SetClipboardSafe(output));
                    }
                }
            }
            else
            {
                activityStatus = keepEditedDraft ? "הטיוטה נערכה · התמלול נשמר בהיסטוריה" : "התמלול מוכן בטיוטה";
                LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
                ShowProcessingFeedback(activityStatus, isError: false);
            }
            _ = RefreshAfterDeliveryAsync();
        }
        catch (Exception ex)
        {
            await turn.WaitForDeliveryAsync();
            LogEvent("TRANSCRIBE_FAIL", $"id={reqId} err={ex.GetType().Name}");
            await RefreshHistoryAsync();
            if (!string.IsNullOrWhiteSpace(savedWavPath) && File.Exists(savedWavPath)
                && !HistoryItems.Any(h => h.Id == reqId || h.RequestId == reqId))
            {
                EnsureLocalHistoryFallback(reqId, Path.GetFileName(savedWavPath), durationSec, ex.Message, toolKind);
            }
            string friendly = Explain(ex.Message);
            bool isSilentClip = string.Equals(ex.Message, "EMPTY_TRANSCRIPT", StringComparison.Ordinal);
            if (!isSilentClip)
            {
                RecordProblem(ex.Message, friendly);
            }
            activityStatus = isSilentClip ? friendly : ("התמלול נכשל (ההקלטה נשמרה בהיסטוריה): " + friendly);
            LastActivity = activityStatus;
            ShowProcessingFeedback(
                isSilentClip ? "לא זוהה דיבור בהקלטה" : "שגיאה בתמלול · ההקלטה נשמרה",
                isError: !isSilentClip,
                retryId: reqId);
        }
        finally
        {
            SyncVoiceActivationState();
            Changed?.Invoke();
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        }
    }

    private static string BuildAutoNoteTitle(string content)
    {
        if (string.IsNullOrWhiteSpace(content)) return "פתק קולי";
        string firstLine = content.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault()?.Trim() ?? "";
        if (firstLine.Length <= 42) return firstLine;
        return firstLine.Substring(0, 42).TrimEnd() + "…";
    }

    public Task RetryLastRecordingAsync()
    {
        string id = lastRecordingId;
        if (string.IsNullOrWhiteSpace(id))
        {
            var fallback = HistoryItems.FirstOrDefault(h => h.HasAudio);
            id = !string.IsNullOrWhiteSpace(fallback?.Id) ? fallback.Id : (fallback?.RequestId ?? "");
        }
        if (string.IsNullOrWhiteSpace(id))
        {
            activityStatus = "אין הקלטה שמורה לתמלול מחדש";
            ShowProcessingFeedback("אין הקלטה שמורה לתמלול מחדש", isError: true);
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
            return Task.CompletedTask;
        }
        return RetranscribeHistoryItemAsync(id, pasteToTarget: true);
    }

    public string RetryingHistoryId { get; private set; } = "";

    private bool PreviewAllowsPaste(RecordingOptions settings) =>
        !AppEntry.IsPreview || (settings.InstantPaste && Preferences.InstantPaste);

    public async Task<string> RetranscribeHistoryItemAsync(string historyId, bool pasteToTarget = false)
    {
        if (string.IsNullOrWhiteSpace(historyId)) return "אין הקלטה לתמלול מחדש";
        if (RetryingHistoryId.Length != 0) return "תמלול מחדש כבר מתבצע";
        var settings = CaptureRecordingOptions();
        string translationEngine = TranslationEngine(settings.Mode, settings.TargetLanguage, settings.FastChinese);
        RetryingHistoryId = historyId;
        using var turn = await recordingQueue.StartTranscriptionAsync();
        activityStatus = "מתמלל מחדש מההקלטה השמורה…";
        ShowProcessing("מתמלל מחדש…");
        DictationStateChanged?.Invoke(IsDictating, DictationStatusText);

        try
        {
            var providers = settings.Providers;
            LogEvent("RETRANSCRIBE_START", $"id={historyId} providers={string.Join(",", providers)}");
            var res = await Request("/api/history/retranscribe", new
            {
                id = historyId,
                mode = settings.Mode,
                language = settings.Language,
                targetLanguage = settings.TargetLanguage,
                translationEngine,
                casualStyle = settings.CasualStyle,
                providers,
                source = "desktop",
            }, timeoutSeconds: 14400);

            await turn.WaitForDeliveryAsync();
            string output = res.TryGetProperty("output", out var outProp) ? outProp.GetString() : "";
            LogEvent("RETRANSCRIBE_OK", $"id={historyId} chars={output?.Length ?? 0}");
            ClearProblem();
            string rawTranscript = res.TryGetProperty("transcript", out var trProp) ? trProp.GetString() : output;
            if (string.IsNullOrWhiteSpace(output)) throw new InvalidOperationException("EMPTY_TRANSCRIPT");
            bool canPaste = settings.Mode is not ("translate" or "command" or "polish")
                || (res.TryGetProperty("transformed", out var changed) && changed.ValueKind == JsonValueKind.True
                    && MatchesTranslationEngine(res, translationEngine));
            if (!canPaste && translationEngine.Length != 0) output = rawTranscript;
            string processingError = canPaste ? "" : "העיבוד נכשל · המקור נשמר בהיסטוריה";
            if (settings.DraftRevision != draftRevision)
            {
                activityStatus = "הטיוטה נערכה · התמלול נשמר בהיסטוריה";
                ShowProcessingFeedback(activityStatus, isError: false);
                _ = RefreshAfterDeliveryAsync();
                return processingError;
            }
            Preferences.RawDraftText = rawTranscript ?? output;
            Preferences.DraftText = output;
            SavePreferences();
            DraftUpdated?.Invoke();
            if (canPaste && PreviewAllowsPaste(settings) && CanDeliverRecording(settings) && pasteToTarget)
            {
                if (GetActiveRemotePasteTarget().IsRemote)
                {
                    await DeliverOutputToActiveRemoteTargetAsync(output);
                }
                else
                {
                    var (insertResult, _) = await PasteAtCurrentFocusAsync(output, settings);
                    if (insertResult.state == "inserted")
                    {
                        activityStatus = "תומלל מחדש והודבק בחלון הפעיל";
                        ShowProcessingFeedback("תומלל מחדש והודבק", isError: false);
                    }
                    else
                    {
                        ShowDraftPasteFeedback(insertResult.state, insertResult.reason);
                    }
                }
            }
            else
            {
                activityStatus = canPaste ? "תומלל מחדש ונשמר בהיסטוריה ובטיוטה" : processingError;
                ShowProcessingFeedback(canPaste ? "תומלל מחדש בהצלחה" : "המקור נשמר בטיוטה", isError: !canPaste);
            }
            _ = RefreshAfterDeliveryAsync();
            return processingError;
        }
        catch (Exception ex)
        {
            await turn.WaitForDeliveryAsync();
            LogEvent("RETRANSCRIBE_FAIL", $"id={historyId} err={ex.GetType().Name}");
            await RefreshHistoryAsync();
            string friendly = Explain(ex.Message);
            bool isSilentClip = string.Equals(ex.Message, "EMPTY_TRANSCRIPT", StringComparison.Ordinal);
            if (!isSilentClip)
            {
                RecordProblem(ex.Message, friendly);
            }
            activityStatus = isSilentClip ? friendly : ("ניסיון התמלול מחדש נכשל: " + friendly);
            ShowProcessingFeedback(
                isSilentClip ? "לא זוהה דיבור בהקלטה" : "תמלול מחדש נכשל",
                isError: !isSilentClip,
                retryId: historyId);
            return friendly;
        }
        finally
        {
            RetryingHistoryId = "";
            Changed?.Invoke();
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        }
    }

    public async Task<JsonElement> DeleteRequest(string route, int timeoutSeconds = 15)
    {
        using var request = new HttpRequestMessage(HttpMethod.Delete, route);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        cts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        using var response = await http.SendAsync(request, cts.Token);
        string raw = await response.Content.ReadAsStringAsync(cts.Token);
        var result = JsonSerializer.Deserialize<JsonElement>(raw);
        if (!response.IsSuccessStatusCode)
        {
            string code = result.TryGetProperty("error", out var error) ? error.GetString() : "CONNECTION_FAILED";
            throw new InvalidOperationException(code);
        }
        return result;
    }

    public async Task RefreshWorkspaceAsync()
    {
        try
        {
            var dict = await Request("/api/dictionary", null, 5);
            if (dict.TryGetProperty("items", out var dArr))
                DictionaryItems = JsonSerializer.Deserialize<List<DictionaryEntryInfo>>(dArr.GetRawText(), jsonOptions) ?? new();

            var snip = await Request("/api/snippets", null, 5);
            if (snip.TryGetProperty("items", out var sArr))
                SnippetItems = JsonSerializer.Deserialize<List<SnippetEntryInfo>>(sArr.GetRawText(), jsonOptions) ?? new();

            string prevPresetSig = string.Join("|", PresetItems.Select(p => $"{p.Id}:{p.Shortcut}"));
            var presets = await Request("/api/presets", null, 5);
            if (presets.TryGetProperty("items", out var pArr))
                PresetItems = JsonSerializer.Deserialize<List<PresetEntryInfo>>(pArr.GetRawText(), jsonOptions) ?? new();
            string nextPresetSig = string.Join("|", PresetItems.Select(p => $"{p.Id}:{p.Shortcut}"));

            var notes = await Request("/api/notes", null, 5);
            if (notes.TryGetProperty("items", out var nArr))
                NoteItems = JsonSerializer.Deserialize<List<NoteEntryInfo>>(nArr.GetRawText(), jsonOptions) ?? new();

            var meetings = await Request("/api/meetings", null, 5);
            if (meetings.TryGetProperty("items", out var mArr))
                MeetingItems = JsonSerializer.Deserialize<List<MeetingEntryInfo>>(mArr.GetRawText(), jsonOptions) ?? new();

            var statsRes = await Request("/api/stats", null, 5);
            if (statsRes.TryGetProperty("stats", out var stObj))
                Stats = JsonSerializer.Deserialize<WorkspaceStatsInfo>(stObj.GetRawText(), jsonOptions) ?? new();
            if (statsRes.TryGetProperty("cloud", out var clObj))
                CloudStatus = JsonSerializer.Deserialize<CloudSyncStatusInfo>(clObj.GetRawText(), jsonOptions) ?? new();

            try
            {
                var accRes = await Request("/api/account", null, 5);
                if (accRes.TryGetProperty("account", out var accObj))
                    Account = JsonSerializer.Deserialize<AccountInfo>(accObj.GetRawText(), jsonOptions) ?? new();
                if (accRes.TryGetProperty("cloud", out var clAccObj))
                    CloudStatus = JsonSerializer.Deserialize<CloudSyncStatusInfo>(clAccObj.GetRawText(), jsonOptions) ?? new();
            }
            catch { }

            if (!string.Equals(prevPresetSig, nextPresetSig, StringComparison.Ordinal))
            {
                ApplyShortcutsToMonitor();
            }
            WorkspaceChanged?.Invoke();
        }
        catch { }
    }

    private async Task LearnFromEditAsync(string originalText, string editedText, string ownerSubject)
    {
        try
        {
            var result = await Request("/api/dictionary/learn-edit", new { originalText, editedText, ownerSubject }, 10);
            if (result.TryGetProperty("learned", out var learned) && learned.GetArrayLength() > 0)
                await RefreshWorkspaceAsync();
        }
        catch { }
    }

    public async Task AddDictionaryItemAsync(string term, string replacement)
    {
        await Request("/api/dictionary", new { term, replacement }, 10);
        await RefreshWorkspaceAsync();
    }

    public async Task DeleteDictionaryItemAsync(string id)
    {
        await DeleteRequest($"/api/dictionary?id={Uri.EscapeDataString(id)}", 10);
        await RefreshWorkspaceAsync();
    }

    public async Task<int> ImportDictionaryCsvAsync(string csv)
    {
        var res = await Request("/api/dictionary/import", new { csv }, 15);
        await RefreshWorkspaceAsync();
        return res.TryGetProperty("imported", out var imp) ? imp.GetInt32() : 0;
    }

    public async Task<string> ExportDictionaryCsvAsync()
    {
        var res = await Request("/api/dictionary/export", null, 10);
        return res.TryGetProperty("csv", out var csv) ? (csv.GetString() ?? "") : "";
    }

    public async Task AddSnippetAsync(string trigger, string expansion)
    {
        await Request("/api/snippets", new { trigger, expansion, enabled = true }, 10);
        await RefreshWorkspaceAsync();
    }

    public async Task DeleteSnippetAsync(string id)
    {
        await DeleteRequest($"/api/snippets?id={Uri.EscapeDataString(id)}", 10);
        await RefreshWorkspaceAsync();
    }

    public async Task AddPresetAsync(string name, string prompt, string shortcut = "")
    {
        await Request("/api/presets", new { name, prompt, shortcut }, 10);
        await RefreshWorkspaceAsync();
    }

    public async Task DeletePresetAsync(string id)
    {
        await DeleteRequest($"/api/presets?id={Uri.EscapeDataString(id)}", 10);
        await RefreshWorkspaceAsync();
    }

    public async Task SaveNoteAsync(string id, string title, string content, bool pinned = false)
    {
        await Request("/api/notes", new { id, title, content, pinned, syncToCloud = Preferences.CloudSyncEnabled }, 15);
        await RefreshWorkspaceAsync();
    }

    public async Task DeleteNoteAsync(string id)
    {
        await DeleteRequest($"/api/notes?id={Uri.EscapeDataString(id)}", 10);
        await RefreshWorkspaceAsync();
    }

    public Task SummarizeMeetingAsync(string title, string transcriptText, byte[] wavBytes = null, double durationSec = 0) =>
        SummarizeMeetingAsync(title, transcriptText, wavBytes, durationSec, null, null);

    public async Task SummarizeMeetingAsync(string title, string transcriptText, byte[] wavBytes, double durationSec, string recordingId, string liveWavPath)
    {
        using var turn = await recordingQueue.EnterAsync();
        activityStatus = "מתמלל ומסכם פגישה…";
        ShowProcessing("מסכם פגישה…");
        DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        string recId = !string.IsNullOrWhiteSpace(recordingId) ? recordingId : ("meet-" + Guid.NewGuid().ToString("N").Substring(0, 14));
        string savedPath = (wavBytes != null && wavBytes.Length > 44) || (!string.IsNullOrWhiteSpace(liveWavPath) && File.Exists(liveWavPath))
            ? EnsureWavSavedOnDisk(recId, wavBytes, liveWavPath)
            : "";
        try
        {
            bool hasLocalFile = !string.IsNullOrWhiteSpace(savedPath) && File.Exists(savedPath);
            LogEvent("MEETING_START", $"id={recId} dur={durationSec:F1}s localFile={hasLocalFile}");
            await Request("/api/meetings/summarize", new
            {
                requestId = recId,
                title = string.IsNullOrWhiteSpace(title) ? "פגישה מוקלטת" : title,
                transcript = transcriptText ?? "",
                syncToCloud = Preferences.CloudSyncEnabled,
                audioFile = hasLocalFile ? Path.GetFileName(savedPath) : "",
                audioBase64 = (!hasLocalFile && wavBytes != null && wavBytes.Length > 44) ? Convert.ToBase64String(wavBytes) : "",
                mimeType = "audio/wav",
                durationSec,
                language = Preferences.Language == "auto" ? "he" : Preferences.Language,
                providers = GetEffectiveProviders(),
            }, timeoutSeconds: 14400);
            LogEvent("MEETING_OK", $"id={recId}");
            ClearProblem();
            await RefreshWorkspaceAsync();
            activityStatus = "סיכום הפגישה נשמר בהצלחה";
            ShowProcessingFeedback("סיכום הפגישה נשמר", isError: false);
        }
        catch (Exception ex)
        {
            LogEvent("MEETING_FAIL", $"id={recId} err={ex.GetType().Name}");
            if (!string.IsNullOrWhiteSpace(savedPath) && File.Exists(savedPath))
            {
                EnsureLocalHistoryFallback(recId, Path.GetFileName(savedPath), durationSec, ex.Message, "meeting");
            }
            string friendly = Explain(ex.Message);
            RecordProblem(ex.Message, friendly);
            activityStatus = friendly;
            ShowProcessingFeedback("סיכום הפגישה נכשל · ההקלטה נשמרה", isError: true, retryId: string.IsNullOrWhiteSpace(savedPath) ? null : recId);
            throw;
        }
        finally
        {
            Changed?.Invoke();
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        }
    }

    public async Task DeleteMeetingAsync(string id)
    {
        await DeleteRequest($"/api/meetings?id={Uri.EscapeDataString(id)}", 10);
        await RefreshWorkspaceAsync();
    }

    public async Task<int> SyncCloudNowAsync()
    {
        var res = await Request("/api/cloud/sync", new { }, 30);
        await RefreshHistoryAsync();
        await RefreshWorkspaceAsync();
        return res.TryGetProperty("synced", out var synced) ? synced.GetInt32() : 0;
    }

    public async Task ConfigureCloudAsync(string convexUrl, string accessToken, bool autoSync = true)
    {
        await Request("/api/cloud/config", new { mode = "convex", convexUrl, accessToken, autoSync }, 15);
        await RefreshWorkspaceAsync();
    }

    public async Task ConfigureDatabaseAsync(object payload)
    {
        await Request("/api/cloud/config", payload, 15);
        await RefreshWorkspaceAsync();
    }

    public async Task<(bool Ok, string Detail, string Sql)> TestDatabaseConnectionAsync()
    {
        var res = await Request("/api/cloud/test", new { }, 20);
        bool ok = res.TryGetProperty("ok", out var okEl) && okEl.GetBoolean();
        string err = res.TryGetProperty("error", out var errEl) ? (errEl.GetString() ?? "") : "";
        string target = res.TryGetProperty("targetUrl", out var urlEl) ? (urlEl.GetString() ?? "") : "";
        string sql = res.TryGetProperty("sql", out var sqlEl) ? (sqlEl.GetString() ?? "") : "";
        await RefreshWorkspaceAsync();
        return (ok, ok ? target : err, sql);
    }

    public async Task DisconnectDatabaseAsync()
    {
        await Request("/api/cloud/disconnect", new { }, 10);
        await RefreshWorkspaceAsync();
    }

    public async Task StartGoogleSignInAsync()
    {
        string beforeEmail = Account?.Email ?? "";
        bool beforeSignedIn = Account?.SignedIn ?? false;
        var res = await Request("/api/auth/google/start", new { port }, 10);
        string authUrl = res.GetProperty("authUrl").GetString() ?? "";
        if (!string.IsNullOrWhiteSpace(authUrl))
            Process.Start(new ProcessStartInfo(authUrl) { UseShellExecute = true });

        _ = Task.Run(async () =>
        {
            for (int i = 0; i < 60 && !stop.IsCancellationRequested; i++)
            {
                await Task.Delay(1500, stop.Token).ConfigureAwait(false);
                try
                {
                    var accRes = await Request("/api/account", null, 5);
                    if (accRes.TryGetProperty("account", out var accObj))
                    {
                        var next = JsonSerializer.Deserialize<AccountInfo>(accObj.GetRawText(), jsonOptions) ?? new();
                        if (next.SignedIn != beforeSignedIn || !string.Equals(next.Email, beforeEmail, StringComparison.OrdinalIgnoreCase))
                        {
                            Account = next;
                            await RefreshProvidersAndHistoryAsync();
                            await RefreshWorkspaceAsync();
                            return;
                        }
                    }
                }
                catch { }
            }
        });
    }

    public async Task LogoutAccountAsync()
    {
        await Request("/api/account/logout", new { }, 10);
        CloudLink = new CloudLinkStatusInfo { Enabled = CloudLink?.Enabled ?? false, CloudUrl = CloudLink?.CloudUrl ?? "" };
        await RefreshProvidersAndHistoryAsync();
        await RefreshWorkspaceAsync();
    }

    public async Task<CloudLinkStatusInfo> RefreshCloudLinkAsync()
    {
        try
        {
            var res = await Request("/api/cloud-link/status", null, 10);
            CloudLink = JsonSerializer.Deserialize<CloudLinkStatusInfo>(res.GetRawText(), jsonOptions) ?? new();
            ReconcileRemotePasteTargetWithCloudLink();
            SyncFloatingBarState();
            WorkspaceChanged?.Invoke();
        }
        catch { }
        return CloudLink;
    }

    public async Task<CloudGuestInviteResult> CreateCloudGuestInviteAsync(string defaultTtl = "3h")
    {
        var res = await Request("/api/cloud-link/pair/invite", new { defaultTtl }, 15);
        var invite = JsonSerializer.Deserialize<CloudGuestInviteResult>(res.GetRawText(), jsonOptions) ?? new();
        await RefreshCloudLinkAsync();
        return invite;
    }

    public async Task<CloudGuestTargetInfo> ClaimCloudGuestInviteAsync(string code, string ttl = "3h")
    {
        var res = await Request("/api/cloud-link/pair/claim", new { code = (code ?? "").Trim(), ttl }, 18);
        CloudGuestTargetInfo target = null;
        if (res.TryGetProperty("guestTarget", out var gtEl) && gtEl.ValueKind == JsonValueKind.Object)
        {
            target = JsonSerializer.Deserialize<CloudGuestTargetInfo>(gtEl.GetRawText(), jsonOptions);
        }
        await RefreshCloudLinkAsync();
        target ??= CloudLink?.GuestTarget;
        if (target?.Active == true)
        {
            Preferences.PasteTargetMode = "guest";
            Preferences.PasteTargetDeviceId = target.HostDeviceId ?? "";
            Preferences.PasteTargetLabel = string.IsNullOrWhiteSpace(target.HostName) ? "מחשב יעד" : target.HostName;
            NotifyPreferencesUpdated();
        }
        return target;
    }

    public async Task LeaveCloudGuestTargetAsync()
    {
        await Request("/api/cloud-link/guest/leave", new { }, 12);
        if (NormalizePasteTargetMode(Preferences.PasteTargetMode) == "guest")
        {
            Preferences.PasteTargetMode = "local";
            Preferences.PasteTargetDeviceId = "";
            Preferences.PasteTargetLabel = "";
            SavePreferences();
        }
        await RefreshCloudLinkAsync();
        Changed?.Invoke();
    }

    public async Task DisconnectCloudGuestAsync(string sessionId)
    {
        await Request("/api/cloud-link/guest/disconnect", new { sessionId }, 15);
        await RefreshCloudLinkAsync();
    }

    public async Task RevokeCloudDeviceAsync(string deviceId)
    {
        await Request("/api/cloud-link/devices/revoke", new { deviceId }, 15);
        if (NormalizePasteTargetMode(Preferences.PasteTargetMode) == "device"
            && string.Equals(Preferences.PasteTargetDeviceId, deviceId, StringComparison.Ordinal))
        {
            SetPasteTargetToLocal();
        }
        await RefreshCloudLinkAsync();
    }

    internal async Task<DraftSendReceipt> SendTextToCloudDeviceDetailsAsync(
        string text, string targetDeviceId, string targetLabel, bool useGuest = false)
    {
        var receipt = await DraftSendReceipt.SendAsync(text, targetDeviceId, useGuest, targetLabel, async draft =>
        {
            var res = await Request("/api/cloud-link/send", new
            {
                requestId = "desk-send-" + Guid.NewGuid().ToString("N").Substring(0, 16),
                text = draft,
                desktopTargetId = targetDeviceId ?? "",
                useGuest,
                waitMs = 5000,
            }, 18);
            string state = res.TryGetProperty("state", out var stEl) ? stEl.GetString() : null;
            string reason = res.TryGetProperty("reason", out var rsEl) ? rsEl.GetString() : null;
            string name = res.TryGetProperty("targetName", out var tnEl) ? tnEl.GetString() : null;
            return new DraftSendReceipt(state, reason, name);
        });
        if (receipt.reason is "GUEST_SESSION_EXPIRED" or "GUEST_SESSION_REVOKED" or "GUEST_SESSION_NOT_FOUND")
            _ = RefreshCloudLinkAsync();
        return receipt;
    }

    public static string NormalizePasteTargetMode(string mode)
    {
        string clean = (mode ?? "").Trim().ToLowerInvariant();
        return clean is ("device" or "guest") ? clean : "local";
    }

    public (bool IsRemote, bool UseGuest, string DeviceId, string TargetLabel) GetActiveRemotePasteTarget()
    {
        string mode = NormalizePasteTargetMode(Preferences?.PasteTargetMode);
        if (mode == "guest")
        {
            if (CloudLink?.GuestTarget?.Active == true)
            {
                string label = string.IsNullOrWhiteSpace(CloudLink.GuestTarget.HostName)
                    ? "מחשב יעד"
                    : CloudLink.GuestTarget.HostName;
                return (true, true, CloudLink.GuestTarget.HostDeviceId ?? "", label);
            }
            if (!string.IsNullOrWhiteSpace(Preferences?.PasteTargetLabel) && CloudLink?.Enabled != true)
            {
                return (true, true, Preferences.PasteTargetDeviceId ?? "", Preferences.PasteTargetLabel);
            }
            return (false, false, "", "");
        }
        if (mode == "device" && !string.IsNullOrWhiteSpace(Preferences?.PasteTargetDeviceId))
        {
            var dev = CloudLink?.Devices?.FirstOrDefault(d => d.Id == Preferences.PasteTargetDeviceId && !d.IsSelf);
            string label = !string.IsNullOrWhiteSpace(dev?.Name)
                ? dev.Name
                : (!string.IsNullOrWhiteSpace(Preferences.PasteTargetLabel) ? Preferences.PasteTargetLabel : "מחשב מרוחק");
            return (true, false, Preferences.PasteTargetDeviceId, label);
        }
        return (false, false, "", "");
    }

    private RecordingOptions CaptureRecordingOptions() => new(
        GetEffectiveProviders(), Preferences.Language, Preferences.TargetLanguage, Preferences.Mode,
        Preferences.SelectedPresetId ?? "", NormalizeCasualStyle(Preferences.CasualStyle),
        Preferences.VoiceWakePhrase, Preferences.VoiceStopPhrase, Preferences.AutoToneMatch,
        Preferences.VoiceCommandOnSelection, Preferences.InstantPaste,
        NormalizePasteTargetMode(Preferences.PasteTargetMode), GetActiveRemotePasteTarget().DeviceId, draftRevision,
        Preferences.FastChinese);

    private static string TranslationEngine(string mode, string target, bool fastChinese) =>
        fastChinese && mode == "translate" && target is ("he" or "zh") ? "qwen-mt-flash" : "";

    private static bool MatchesTranslationEngine(JsonElement response, string engine) => engine.Length == 0 ||
        (response.TryGetProperty("judge", out var judge) && judge.ValueKind == JsonValueKind.Object
         && judge.TryGetProperty("provider", out var provider) && provider.GetString() == "qwen"
         && judge.TryGetProperty("model", out var model) && model.GetString() == engine);

    private bool CanDeliverRecording(RecordingOptions settings) =>
        settings.PasteMode == NormalizePasteTargetMode(Preferences.PasteTargetMode)
        && (settings.PasteMode == "local" || (!string.IsNullOrWhiteSpace(settings.DeviceId)
            && settings.DeviceId == GetActiveRemotePasteTarget().DeviceId));

    public void SetPasteTargetToLocal()
    {
        Preferences.PasteTargetMode = "local";
        Preferences.PasteTargetDeviceId = "";
        Preferences.PasteTargetLabel = "";
        NotifyPreferencesUpdated();
    }

    private void ReconcileRemotePasteTargetWithCloudLink()
    {
        if (Preferences == null || CloudLink == null || !CloudLink.Enabled) return;
        string mode = NormalizePasteTargetMode(Preferences.PasteTargetMode);
        if (mode == "guest" && CloudLink.GuestTarget?.Active != true)
        {
            Preferences.PasteTargetMode = "local";
            Preferences.PasteTargetDeviceId = "";
            Preferences.PasteTargetLabel = "";
            SavePreferences();
        }
    }

    private async Task DeliverOutputToActiveRemoteTargetAsync(string output)
    {
        var remote = GetActiveRemotePasteTarget();
        if (!remote.IsRemote)
        {
            ShowDraftPasteFeedback("blocked", "TARGET_DEVICE_NOT_FOUND");
            return;
        }
        var receipt = await SendTextToCloudDeviceDetailsAsync(output, remote.DeviceId, remote.TargetLabel, remote.UseGuest);
        if (!receipt.ok)
        {
            ShowDraftPasteFeedback(receipt.state, receipt.reason);
            return;
        }
        activityStatus = receipt.state == "inserted"
            ? $"הודבק במחשב היעד ({receipt.targetName})"
            : $"נשלח להדבקה במחשב היעד ({receipt.targetName})";
        LastActivity = activityStatus + " · " + DateTime.Now.ToString("HH:mm:ss");
        ShowProcessingFeedback(activityStatus, isError: false);
    }

    public async Task<(string Mode, string AuthUrl, string UserCode)> TapToConnectConvexAsync()
    {
        var res = await Request("/api/auth/convex/start", new { port }, 20);
        var conn = res.GetProperty("connect");
        string mode = conn.TryGetProperty("mode", out var mEl) ? (mEl.GetString() ?? "device") : "device";
        string authUrl = conn.TryGetProperty("authUrl", out var uEl) ? (uEl.GetString() ?? "") : "";
        string userCode = conn.TryGetProperty("userCode", out var cEl) ? (cEl.GetString() ?? "") : "";
        if (res.TryGetProperty("cloud", out var clEl))
        {
            CloudStatus = JsonSerializer.Deserialize<CloudSyncStatusInfo>(clEl.GetRawText(), jsonOptions) ?? new();
            WorkspaceChanged?.Invoke();
        }
        if (!string.IsNullOrWhiteSpace(authUrl))
            Process.Start(new ProcessStartInfo(authUrl) { UseShellExecute = true });

        _ = Task.Run(async () =>
        {
            for (int i = 0; i < 90 && !stop.IsCancellationRequested; i++)
            {
                await Task.Delay(2000, stop.Token).ConfigureAwait(false);
                try
                {
                    var st = await Request("/api/cloud/status", null, 10);
                    if (st.TryGetProperty("cloud", out var cl))
                    {
                        var next = JsonSerializer.Deserialize<CloudSyncStatusInfo>(cl.GetRawText(), jsonOptions) ?? new();
                        CloudStatus = next;
                        WorkspaceChanged?.Invoke();
                        if (next.AuthState == "connected" || next.AuthState == "error" || (next.Configured && next.Mode == "convex"))
                        {
                            await RefreshWorkspaceAsync();
                            return;
                        }
                    }
                }
                catch { }
            }
        });

        return (mode, authUrl, userCode);
    }

    public ScreenLensSnapshot CaptureLensTargetAndOpen(IntPtr targetWindow)
    {
        var snap = ScreenLensCapture.CaptureWindow(targetWindow);
        PendingLensSnapshot = snap;
        floatingBar?.SetCtrlPreview(false);
        LensWindowRequested?.Invoke(snap);
        showMainWindowAction?.Invoke();
        return snap;
    }

    public Task<LensAnswerInfo> AskScreenLensAsync(string questionText, byte[] optionalWavBytes, IntPtr targetWindow, ScreenLensSnapshot existingSnapshot = null) =>
        AskScreenLensAsync(questionText, optionalWavBytes, targetWindow, existingSnapshot, null, null);

    public async Task<LensAnswerInfo> AskScreenLensAsync(string questionText, byte[] optionalWavBytes, IntPtr targetWindow, ScreenLensSnapshot existingSnapshot, string recordingId, string liveWavPath)
    {
        var snap = existingSnapshot ?? ((targetWindow == IntPtr.Zero && PendingLensSnapshot != null) ? PendingLensSnapshot : ScreenLensCapture.CaptureWindow(targetWindow));
        PendingLensSnapshot = snap;
        if (recordingId != null || !IsTranscribing) ShowProcessing("מנתח את המסך…");
        string recId = !string.IsNullOrWhiteSpace(recordingId) ? recordingId : ("lens-" + Guid.NewGuid().ToString("N").Substring(0, 14));
        string savedPath = (optionalWavBytes != null && optionalWavBytes.Length > 44) || (!string.IsNullOrWhiteSpace(liveWavPath) && File.Exists(liveWavPath))
            ? EnsureWavSavedOnDisk(recId, optionalWavBytes, liveWavPath)
            : "";
        bool hasLocalFile = !string.IsNullOrWhiteSpace(savedPath) && File.Exists(savedPath);
        var res = await Request("/api/lens", new
        {
            requestId = recId,
            question = questionText ?? "",
            audioFile = hasLocalFile ? Path.GetFileName(savedPath) : "",
            audioBase64 = (!hasLocalFile && optionalWavBytes != null && optionalWavBytes.Length > 44) ? Convert.ToBase64String(optionalWavBytes) : "",
            mimeType = "audio/wav",
            imageBase64 = snap.ImageBase64,
            windowTitle = snap.WindowTitle,
            appName = snap.AppName,
            screenText = snap.ScreenText,
            language = Preferences.Language == "auto" ? "he" : Preferences.Language,
            providers = GetEffectiveProviders(),
        }, timeoutSeconds: 300);
        var info = JsonSerializer.Deserialize<LensAnswerInfo>(res.GetRawText(), jsonOptions) ?? new LensAnswerInfo();
        LastLensAnswer = info;
        LensAnswered?.Invoke(info);
        if (recordingId == null && !IsTranscribing) ShowProcessingFeedback("התקבלה תשובה מהמסך", isError: false);
        return info;
    }

    public async Task<string> PolishDraftAsync(string text, string rewriteMode = "polish", string instruction = "")
    {
        if (string.IsNullOrWhiteSpace(text)) throw new InvalidOperationException("INVALID_TEXT");
        long initialRevision = draftRevision;
        string initialDraft = Preferences.DraftText;
        if (initialDraft?.Trim() != text.Trim()) throw new InvalidOperationException("DRAFT_CHANGED");
        string translationEngine = TranslationEngine(rewriteMode, Preferences.TargetLanguage, Preferences.FastChinese);
        string reqId = "rew-" + Guid.NewGuid().ToString("N").Substring(0, 16);
        var res = await Request("/api/rewrite", new
        {
            requestId = reqId,
            text = text.Trim(),
            mode = rewriteMode,
            language = Preferences.Language,
            targetLanguage = Preferences.TargetLanguage,
            translationEngine,
            presetId = string.IsNullOrWhiteSpace(instruction) && rewriteMode == "polish" ? Preferences.SelectedPresetId ?? "" : "",
            presetPrompt = instruction,
        }, timeoutSeconds: 1800);

        if (draftRevision != initialRevision || Preferences.DraftText != initialDraft)
            throw new InvalidOperationException("DRAFT_CHANGED");
        if (!MatchesTranslationEngine(res, translationEngine)) throw new InvalidOperationException("TRANSLATION_UNAVAILABLE");
        if (!res.TryGetProperty("output", out var prop) || string.IsNullOrWhiteSpace(prop.GetString())
            || (res.TryGetProperty("transformed", out var ok) && ok.ValueKind != JsonValueKind.True))
            throw new InvalidOperationException("REWRITE_FAILED");
        DraftEdited();
        Preferences.RawDraftText = initialDraft;
        Preferences.DraftText = prop.GetString();
        SavePreferences();
        DraftUpdated?.Invoke();
        return Preferences.DraftText;
    }

    public bool CanUndoPolish => !string.IsNullOrWhiteSpace(Preferences.RawDraftText) && Preferences.RawDraftText != Preferences.DraftText;

    public string UndoPolish()
    {
        if (!CanUndoPolish) return Preferences.DraftText;
        DraftEdited();
        Preferences.DraftText = Preferences.RawDraftText;
        SavePreferences();
        DraftUpdated?.Invoke();
        return Preferences.DraftText;
    }

    public async Task PlayHistoryAudioAsync(string historyId)
    {
        if (string.IsNullOrWhiteSpace(historyId)) return;
        if (playingHistoryId == historyId)
        {
            StopAudioPlayback();
            return;
        }
        StopAudioPlayback();

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        playbackStopCts = cts;
        playingHistoryId = historyId;
        PlaybackStateChanged?.Invoke(playingHistoryId);

        try
        {
            string localPlayPath = "";
            string ext = ".wav";
            var item = HistoryItems.FirstOrDefault(h => h.Id == historyId || h.RequestId == historyId);
            string[] candidates = new[]
            {
                !string.IsNullOrWhiteSpace(item?.AudioFile) ? Path.Combine(Data, "recordings", Path.GetFileName(item.AudioFile)) : "",
                Path.Combine(Data, "recordings", historyId + ".wav"),
            };
            foreach (string candidate in candidates)
            {
                if (!string.IsNullOrWhiteSpace(candidate) && File.Exists(candidate))
                {
                    localPlayPath = candidate;
                    ext = Path.GetExtension(candidate).ToLowerInvariant();
                    break;
                }
            }

            if (string.IsNullOrWhiteSpace(localPlayPath))
            {
                using var response = await http.GetAsync($"/api/history/audio?id={Uri.EscapeDataString(historyId)}", cts.Token);
                if (!response.IsSuccessStatusCode) throw new InvalidOperationException("RECORDING_NOT_FOUND");
                byte[] audioBytes = await response.Content.ReadAsByteArrayAsync(cts.Token);
                string contentType = response.Content.Headers.ContentType?.MediaType ?? "audio/wav";

                string cacheDir = Path.Combine(Data, "playback-cache");
                Directory.CreateDirectory(cacheDir);
                ext = contentType.Contains("mp4") ? ".mp4" : contentType.Contains("mpeg") ? ".mp3" : ".wav";
                localPlayPath = Path.Combine(cacheDir, historyId + ext);
                await File.WriteAllBytesAsync(localPlayPath, audioBytes, cts.Token);
            }

            await Task.Run(() =>
            {
                if (ext == ".wav")
                {
                    using var player = new SoundPlayer(localPlayPath);
                    activeSoundPlayer = player;
                    player.PlaySync();
                    activeSoundPlayer = null;
                }
                else
                {
                    mciSendString($"open \"{localPlayPath}\" type mpegvideo alias tbplay", null, 0, IntPtr.Zero);
                    mciSendString("play tbplay wait", null, 0, IntPtr.Zero);
                    mciSendString("close tbplay", null, 0, IntPtr.Zero);
                }
            }, cts.Token);
        }
        catch (OperationCanceledException) { }
        catch
        {
            activityStatus = "לא ניתן להשמיע את ההקלטה השמורה";
            DictationStateChanged?.Invoke(IsDictating, DictationStatusText);
        }
        finally
        {
            if (playingHistoryId == historyId)
            {
                playingHistoryId = "";
                PlaybackStateChanged?.Invoke("");
            }
        }
    }

    public void StopAudioPlayback()
    {
        try { playbackStopCts?.Cancel(); } catch { }
        try { activeSoundPlayer?.Stop(); } catch { }
        try { mciSendString("stop tbplay", null, 0, IntPtr.Zero); mciSendString("close tbplay", null, 0, IntPtr.Zero); } catch { }
        playingHistoryId = "";
        PlaybackStateChanged?.Invoke("");
    }

    private void ShowProcessing(string message)
    {
        floatingBar?.ShowProcessing(message, IsDictating);
    }

    private void ShowProcessingFeedback(string message, bool isError, string retryId = null)
    {
        if (IsDictating || recordingQueue.Count > 1) return;
        feedbackRecordingId = retryId;
        floatingBar?.ShowFeedback(message, isError, !string.IsNullOrEmpty(retryId));
    }

    internal void ReportReceivedPaste(InsertionResult result, string senderSuffix)
    {
        bool inserted = result.state == "inserted";
        LastActivity = inserted
            ? $"הטקסט הודבק בשדה הנבחר{senderSuffix} · " + DateTime.Now.ToString("HH:mm:ss")
            : result.state == "blocked"
                ? "ההדבקה מרחוק נחסמה. " + Explain(result.reason)
                : "לא ניתן לאמת את ההדבקה. בדקו את השדה לפני שליחה נוספת.";
        if (!IsDictating && floatingBar != null)
        {
            string message = inserted ? $"הודבק מרחוק{senderSuffix}" : LastActivity;
            uiDispatcher?.BeginInvoke(() => floatingBar?.ShowFeedback(message, isError: !inserted));
        }
    }

    internal void ShowDraftPasteFeedback(string state, string reason, Func<bool> copyLocalDraft = null)
    {
        activityStatus = DraftPasteFeedback.DescribeFailure(state, reason, copyLocalDraft, out bool copied);
        LastActivity = activityStatus;
        ShowProcessingFeedback(activityStatus, isError: !copied);
    }

    private async Task<(InsertionResult, IntPtr)> PasteAtCurrentFocusAsync(string text, RecordingOptions settings)
    {
        Func<bool> allowed = AppEntry.IsPreview
            ? () => !stop.IsCancellationRequested && PreviewAllowsPaste(settings)
            : null;
        Interlocked.Increment(ref pasteSequence);
        while (true)
        {
            stop.Token.ThrowIfCancellationRequested();
            var attempt = await Task.Run(() =>
            {
                var result = PasteAtCurrentFocus(text, out var window, allowed);
                return (result, window);
            });
            // A hold-to-record shortcut can span the previous clip's entire transcription.
            if (attempt.result.reason != "MODIFIER_KEY_HELD" || !IsDictating) return attempt;
        }
    }

    private InsertionResult PasteAtCurrentFocus(string text, out IntPtr actualWindow, Func<bool> allowed)
    {
        var bar = new IntPtr(Interlocked.Read(ref cachedFloatingBarHwnd));
        var main = new IntPtr(Interlocked.Read(ref cachedMainWindowHwnd));
        var result = nativeInsertion.InsertAtCurrentFocus(text, 700, bar, main, out actualWindow, allowed);
        if (result.state == "blocked" && allowed != null && !allowed())
            return InsertionResult.Of("blocked", "PREVIEW_PASTE_DISABLED");
        return NativeInsertion.DictationReceipt(result);
    }

    public List<string> GetEffectiveProviders()
    {
        var configuredIds = new HashSet<string>(AvailableProviders.Where(p => p.Configured).Select(p => p.Id));
        var selected = (Preferences.SelectedProviders ?? new()).Where(id => configuredIds.Count == 0 || configuredIds.Contains(id)).Distinct().ToList();
        return selected;
    }

    public static string NormalizeCasualStyle(string style)
    {
        string clean = (style ?? "").Trim().ToLowerInvariant();
        return clean is ("casual" or "clean" or "verbatim") ? clean : "casual";
    }

    public static string NormalizeLiveMode(string mode)
    {
        string clean = (mode ?? "").Trim().ToLowerInvariant();
        return clean is ("per_language" or "always" or "off") ? clean : "always";
    }

    public bool ShouldUseLiveForLanguage(string langCode)
    {
        string mode = NormalizeLiveMode(Preferences?.LiveMode);
        if (mode == "off") return false;
        if (mode == "always") return true;

        string target = string.IsNullOrWhiteSpace(langCode) ? "he" : langCode.Trim().ToLowerInvariant();
        string baseCode = target.Contains('-') ? target.Split('-')[0] : target;
        var list = Preferences?.LiveLanguages;
        if (list == null || list.Count == 0) return false;
        foreach (string entry in list)
        {
            if (string.IsNullOrWhiteSpace(entry)) continue;
            string norm = entry.Trim().ToLowerInvariant();
            if (norm == target || norm == baseCode) return true;
        }
        return false;
    }

    private bool ShouldUseLiveStreamingForSession(string toolKind, bool hasSelectionCmd)
    {
        if (toolKind is not ("dictate" or "translate" or "polish" or "preset") || hasSelectionCmd) return false;
        if (toolKind == "dictate" && Preferences.Mode is not ("dictation" or "translate" or "polish")) return false;

        var providers = GetEffectiveProviders();
        bool usesSingleElevenLabs = (providers.Count == 1 && providers[0] == "elevenlabs")
            || (providers.Count == 0 && AvailableProviders.Count(p => p.Configured) == 1 && AvailableProviders.Any(p => p.Id == "elevenlabs" && p.Configured));
        return usesSingleElevenLabs && ShouldUseLiveForLanguage(Preferences.Language);
    }

    private void DispatchLivePreview(string text, ActiveRecordingSession source = null)
    {
        uiDispatcher?.BeginInvoke(() =>
        {
            if (source != null && (source != activeSession || source.LiveStopping || source.LiveFailed)) return;
            string next = IsDictating ? text ?? "" : "";
            if (string.Equals(LivePreviewText, next, StringComparison.Ordinal)) return;
            LivePreviewText = next;
            floatingBar?.UpdateLivePreview(next);
            LivePreviewUpdated?.Invoke(next);
        });
    }

    private void ReportLiveState(ActiveRecordingSession session)
    {
        uiDispatcher?.BeginInvoke(() =>
        {
            if (session != activeSession || session.LiveStopping || !IsDictating) return;
            if (session.LiveFailed)
            {
                floatingBar?.ShowFullRecordingFallback();
                LivePreviewText = "";
                LivePreviewUpdated?.Invoke("");
            }
            DictationStateChanged?.Invoke(true, DictationStatusText);
        });
    }

    private static bool IsLiveScopeError(Exception ex) =>
        ex.Message is "PROVIDER_SELECTION_CHANGED" or "HOSTED_PROCESSING_CONSENT_REQUIRED" or "HOSTED_PROCESSING_SCOPE_CHANGED";

    private async Task StartAndPumpLiveSessionAsync(ActiveRecordingSession session)
    {
        try
        {
            var startRes = await Request("/api/live/start", new
            {
                language = session.Options.Language,
                casualStyle = session.Options.CasualStyle,
            }, timeoutSeconds: 4);
            string sid = startRes.TryGetProperty("sessionId", out var sidEl) ? sidEl.GetString() ?? "" : "";
            if (string.IsNullOrWhiteSpace(sid)) throw new InvalidOperationException("LIVE_UNAVAILABLE");
            session.LiveSessionId = sid;
            if (session.LiveStopping || stop.IsCancellationRequested) return;
            session.LivePump = Task.Run(() => PumpLiveChunksLoopAsync(session, sid));
        }
        catch (Exception ex)
        {
            if (IsLiveScopeError(ex)) session.ScopeError = ex.Message;
            session.LiveFailed = true;
            ReportLiveState(session);
            LogEvent("LIVE_START_ERR", ex.GetType().Name);
        }
    }

    private async Task PumpLiveChunksLoopAsync(ActiveRecordingSession session, string sessionId)
    {
        try
        {
            while (!session.LiveStopping && !stop.IsCancellationRequested && activeSession == session)
            {
                byte[] chunk = session.Audio.Drain();
                if (chunk.Length > 0)
                {
                    var res = await Request("/api/live/chunk", new
                    {
                        sessionId,
                        pcmBase64 = Convert.ToBase64String(chunk),
                    }, timeoutSeconds: 3);
                    if (!res.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
                        throw new InvalidOperationException("LIVE_INCOMPLETE");
                    if (!session.LiveConnected && res.TryGetProperty("connected", out var connected) && connected.ValueKind == JsonValueKind.True)
                    {
                        session.LiveConnected = true;
                        ReportLiveState(session);
                    }
                    if (res.TryGetProperty("previewText", out var preview))
                        DispatchLivePreview(preview.GetString(), session);
                }
                if (!session.LiveStopping) await Task.Delay(140, stop.Token);
            }
        }
        catch (Exception ex)
        {
            if (IsLiveScopeError(ex)) session.ScopeError = ex.Message;
            session.LiveFailed = true;
            ReportLiveState(session);
            _ = CancelLiveSessionSafeAsync(session);
        }
    }

    private async Task CancelLiveSessionSafeAsync(ActiveRecordingSession session)
    {
        try
        {
            // /start may complete after a short utterance, timeout or cancellation.
            if (session?.LiveSessionInitTask != null) await session.LiveSessionInitTask;
            if (!string.IsNullOrWhiteSpace(session?.LiveSessionId)
                && Interlocked.Exchange(ref session.CancelRequested, 1) == 0)
                await Request("/api/live/cancel", new { sessionId = session.LiveSessionId }, timeoutSeconds: 3);
        }
        catch { }
    }

    public string GetSelectedEngineSummary()
    {
        var list = Preferences.SelectedProviders ?? new();
        string baseName;
        if (list.Count == 0) baseName = "כל המנועים";
        else if (list.Count > 1) baseName = $"{list.Count} מנועים";
        else baseName = list[0] switch
        {
            "elevenlabs" => (string.Equals(Preferences.Mode, "dictation", StringComparison.OrdinalIgnoreCase) && ShouldUseLiveForLanguage(Preferences.Language))
                ? "Scribe v3 Live"
                : "Scribe v3",
            "gemini" => "Gemini",
            "qwen" => "Qwen ASR",
            _ => list[0],
        };
        var remote = GetActiveRemotePasteTarget();
        return remote.IsRemote ? $"{baseName} -> {remote.TargetLabel}" : baseName;
    }

    public void SavePreferences()
    {
        try
        {
            EnsureDefaultShortcuts(Preferences);
            Preferences.SelectedProviders = NormalizeSelectedProviders(Preferences.SelectedProviders);
            Preferences.CasualStyle = NormalizeCasualStyle(Preferences.CasualStyle);
            Preferences.LiveMode = NormalizeLiveMode(Preferences.LiveMode);
            Preferences.PasteTargetMode = NormalizePasteTargetMode(Preferences.PasteTargetMode);
            Preferences.PasteTargetDeviceId ??= "";
            Preferences.PasteTargetLabel ??= "";
            Preferences.LiveLanguages = (Preferences.LiveLanguages ?? new List<string>())
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Select(x => x.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            Preferences.HasConfiguredLiveLanguages = true;
            Preferences.VoiceWakePhrase = VoiceCommandConfig.NormalizeWakePhrase(Preferences.VoiceWakePhrase);
            Preferences.VoiceStopPhrase = VoiceCommandConfig.NormalizeStopPhrase(Preferences.VoiceStopPhrase);
            File.WriteAllText(Path.Combine(Data, "desktop-preferences.json"), JsonSerializer.Serialize(Preferences, new JsonSerializerOptions { WriteIndented = true }));
        }
        catch { }
        voiceMonitor?.UpdateConfig(VoiceCommandConfig.Create(Preferences.VoiceWakePhrase, Preferences.VoiceStopPhrase));
        ApplyShortcutsToMonitor();
        SyncVoiceActivationState();
    }

    public void NotifyPreferencesUpdated()
    {
        SavePreferences();
        SyncFloatingBarState();
        Changed?.Invoke();
    }

    private static List<string> NormalizeSelectedProviders(List<string> selected) =>
        selected is { Count: > 0 } ? selected : new() { "elevenlabs" };

    private DesktopPreferences LoadPreferences()
    {
        string file = Path.Combine(Data, "desktop-preferences.json");
        DesktopPreferences loaded;
        if (!File.Exists(file)) loaded = new DesktopPreferences
        {
            HasConfiguredLiveLanguages = true,
        };
        else
        {
            try { loaded = JsonSerializer.Deserialize<DesktopPreferences>(File.ReadAllText(file), jsonOptions) ?? new DesktopPreferences(); }
            catch { loaded = new DesktopPreferences(); }
        }
        if (AppEntry.IsPreview)
        {
            loaded.CloudSyncEnabled = false;
            // Older Preview builds saved automatic paste as true without exposing a switch.
            if (!loaded.PreviewDefaultsApplied)
            {
                loaded.InstantPaste = false;
                loaded.FloatingBarVisible = false;
                loaded.FloatingBarMode = "hidden";
                loaded.PreviewDefaultsApplied = true;
            }
        }
        loaded.SelectedProviders = NormalizeSelectedProviders(loaded.SelectedProviders);
        loaded.CasualStyle = NormalizeCasualStyle(loaded.CasualStyle);
        loaded.LiveMode = DesktopLivePolicy.Upgrade(loaded.LivePolicyVersion, NormalizeLiveMode(loaded.LiveMode),
            loaded.LiveLanguages, loaded.Language, loaded.Mode, loaded.SelectedProviders);
        loaded.LivePolicyVersion = 1;
        loaded.PasteTargetMode = NormalizePasteTargetMode(loaded.PasteTargetMode);
        loaded.PasteTargetDeviceId ??= "";
        loaded.PasteTargetLabel ??= "";
        if (!loaded.HasConfiguredLiveLanguages && (loaded.LiveLanguages == null || loaded.LiveLanguages.Count == 0))
        {
            loaded.LiveLanguages = new List<string> { "en" };
            loaded.HasConfiguredLiveLanguages = true;
        }
        loaded.LiveLanguages ??= new List<string>();
        loaded.VoiceWakePhrase = VoiceCommandConfig.NormalizeWakePhrase(loaded.VoiceWakePhrase);
        loaded.VoiceStopPhrase = VoiceCommandConfig.NormalizeStopPhrase(loaded.VoiceStopPhrase);
        EnsureDefaultShortcuts(loaded);
        return loaded;
    }

    private string EnsureWavSavedOnDisk(string reqId, byte[] wavBytes, string existingPath)
    {
        if (!string.IsNullOrWhiteSpace(existingPath) && File.Exists(existingPath))
            return existingPath;
        if (wavBytes == null || wavBytes.Length <= 44 || string.IsNullOrWhiteSpace(reqId))
            return "";
        try
        {
            string dir = Path.Combine(Data, "recordings");
            Directory.CreateDirectory(dir);
            string file = Path.Combine(dir, reqId + ".wav");
            if (!File.Exists(file))
                File.WriteAllBytes(file, wavBytes);
            return file;
        }
        catch
        {
            return "";
        }
    }

    private void EnsureLocalHistoryFallback(string reqId, string audioFileName, double durationSec, string errorCode, string toolKind = "dictate")
    {
        if (string.IsNullOrWhiteSpace(reqId)) return;
        string nowIso = DateTime.UtcNow.ToString("O");
        var entry = new DesktopHistoryItem
        {
            Id = reqId,
            RequestId = reqId,
            CreatedAt = nowIso,
            UpdatedAt = nowIso,
            Mode = toolKind is "polish" or "translate" or "command" ? toolKind : Preferences.Mode,
            Language = Preferences.Language,
            TargetLanguage = Preferences.TargetLanguage,
            Status = "failed",
            Error = string.IsNullOrWhiteSpace(errorCode) ? "PROCESSING_FAILED" : errorCode,
            HasAudio = true,
            AudioFile = audioFileName ?? "",
            MimeType = "audio/wav",
            Source = "desktop",
            DurationSec = durationSec,
            Providers = GetEffectiveProviders(),
        };

        lock (historyFileLock)
        {
            try
            {
                string histPath = Path.Combine(Data, "desktop-history.json");
                List<DesktopHistoryItem> list = null;
                if (File.Exists(histPath))
                {
                    try { list = JsonSerializer.Deserialize<List<DesktopHistoryItem>>(File.ReadAllText(histPath), jsonOptions); }
                    catch { }
                }
                list ??= new List<DesktopHistoryItem>();
                int idx = list.FindIndex(h => h.Id == reqId || h.RequestId == reqId);
                if (idx < 0)
                {
                    list.Add(entry);
                    if (list.Count > 100) list = list.Skip(list.Count - 100).ToList();
                    File.WriteAllText(histPath, JsonSerializer.Serialize(list, new JsonSerializerOptions { WriteIndented = true }));
                }
            }
            catch { }
        }

        if (!HistoryItems.Any(h => h.Id == reqId || h.RequestId == reqId))
        {
            HistoryItems.Insert(0, entry);
            HistoryChanged?.Invoke();
        }
    }

    public void LogEvent(string category, string detail)
    {
        string line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} [{category}] {detail ?? ""}{Environment.NewLine}";
        AppendRotatingLog(Path.Combine(Data, "desktop-events.log"), line);
    }

    private void AppendRotatingLog(string filePath, string text)
    {
        lock (logLock)
        {
            try
            {
                Directory.CreateDirectory(Data);
                var fi = new FileInfo(filePath);
                if (fi.Exists && fi.Length > 2 * 1024 * 1024)
                {
                    File.Move(filePath, filePath + ".1", overwrite: true);
                }
                File.AppendAllText(filePath, text, Encoding.UTF8);
            }
            catch { }
        }
    }

    private async Task PumpProcessLogAsync(StreamReader reader, string streamTag)
    {
        string serverLogPath = Path.Combine(Data, "server.log");
        try
        {
            while (!stop.IsCancellationRequested)
            {
                string line = await reader.ReadLineAsync();
                if (line == null) break;
                AppendRotatingLog(serverLogPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} [{streamTag}] {line}{Environment.NewLine}");
            }
        }
        catch { }
    }

    private async Task StartRuntimeAsync()
    {
        if (runtime != null && !runtime.HasExited) return;
        string bundled = Path.Combine(AppContext.BaseDirectory, "runtime", "node.exe");
        if (AppEntry.IsPreview && !File.Exists(bundled)) throw new FileNotFoundException("Missing Preview runtime");
        string exe = File.Exists(bundled) ? bundled : "node";
        var start = new ProcessStartInfo(exe)
        {
            WorkingDirectory = Root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        if (AppEntry.IsPreview)
        {
            // Keep inherited login, relay, remote storage and provider credentials out of the receiver.
            start.Environment.Clear();
            foreach (string name in new[] { "SystemRoot", "WINDIR", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "PATH" })
            {
                string value = Environment.GetEnvironmentVariable(name);
                if (!string.IsNullOrEmpty(value)) start.Environment[name] = value;
            }
            start.Environment["TYPEBRIDGE_DISABLE_CLOUD"] = "1";
            start.Environment["TYPEBRIDGE_REMOTE"] = "0";
        }
        start.ArgumentList.Add(Path.Combine(Root, "server", "index.mjs"));
        start.Environment["TYPEBRIDGE_DATA"] = Data;
        start.Environment["TYPEBRIDGE_PORT"] = port.ToString();
        start.Environment["TYPEBRIDGE_HOST"] = "127.0.0.1";
        foreach (var entry in ReadSecrets()) start.Environment[entry.Key] = entry.Value;
        runtime = Process.Start(start);
        try
        {
            runtime.EnableRaisingEvents = true;
            var startedProc = runtime;
            runtime.Exited += (_, _) =>
            {
                try { LogEvent("RUNTIME_EXIT", $"pid={startedProc.Id} code={startedProc.ExitCode}"); } catch { }
            };
        }
        catch { }
        LogEvent("RUNTIME_START", $"pid={runtime?.Id} exe={Path.GetFileName(exe)}");
        var child = runtime;
        _ = Task.Run(() => PumpProcessLogAsync(child.StandardError, "ERR"));
        if (previewReceiver != null)
        {
            using var startup = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
            startup.CancelAfter(TimeSpan.FromSeconds(10));
            while (true)
            {
                string line = await child.StandardOutput.ReadLineAsync(startup.Token);
                if (line == null) throw new InvalidOperationException("PREVIEW_NOT_READY");
                if (previewReceiver.ObserveOutput(line, () => runtime == child && !child.HasExited)) break;
            }
        }
        _ = Task.Run(() => PumpProcessLogAsync(child.StandardOutput, "OUT"));
    }

    private Dictionary<string, string> ReadSecrets()
    {
        string file = Path.Combine(Data, "providers.dpapi");
        if (!File.Exists(file)) return new();
        return JsonSerializer.Deserialize<Dictionary<string, string>>(ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser));
    }

    private void SaveSecrets(Dictionary<string, string> keys)
    {
        var encoded = ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(keys), null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(Path.Combine(Data, "providers.dpapi"), encoded);
    }

    public async Task SaveProvidersAsync(
        string openAI,
        string elevenLabs,
        string qwen = null,
        string gemini = null,
        bool clearAll = false,
        string vercelGateway = null,
        Dictionary<string, string> modelSettings = null)
    {
        var body = new Dictionary<string, object>();
        if (clearAll)
        {
            body["clear"] = new[] { "openai", "vercelGateway", "elevenlabs", "gemini", "qwen" };
        }
        else
        {
            if (!string.IsNullOrWhiteSpace(openAI)) body["openai"] = openAI.Trim();
            if (!string.IsNullOrWhiteSpace(vercelGateway)) body["vercelGateway"] = vercelGateway.Trim();
            if (!string.IsNullOrWhiteSpace(elevenLabs)) body["elevenlabs"] = elevenLabs.Trim();
            if (!string.IsNullOrWhiteSpace(qwen)) body["qwen"] = qwen.Trim();
            if (!string.IsNullOrWhiteSpace(gemini)) body["gemini"] = gemini.Trim();
            if (modelSettings != null)
            {
                foreach (var kv in modelSettings)
                {
                    if (!string.IsNullOrWhiteSpace(kv.Value)) body[kv.Key] = kv.Value.Trim();
                }
            }
        }

        var result = await Request("/api/providers/keys", body, 10);
        if (result.TryGetProperty("providerKeys", out var profile) &&
            profile.TryGetProperty("isolated", out var isolated) && isolated.ValueKind == JsonValueKind.False)
        {
            var keys = ReadSecrets();
            if (clearAll)
            {
                keys.Remove("OPENAI_API_KEY");
                keys.Remove("VERCEL_AI_GATEWAY_API_KEY");
                keys.Remove("AI_GATEWAY_API_KEY");
                keys.Remove("ELEVENLABS_API_KEY");
                keys.Remove("QWEN_API_KEY");
                keys.Remove("DASHSCOPE_API_KEY");
                keys.Remove("GEMINI_API_KEY");
                if (keys.TryGetValue("GEMINI_CREDENTIAL_SCOPE", out var sc) && sc == "user_supplied")
                    keys.Remove("GEMINI_CREDENTIAL_SCOPE");
            }
            else
            {
                if (!string.IsNullOrWhiteSpace(openAI)) keys["OPENAI_API_KEY"] = openAI.Trim();
                if (!string.IsNullOrWhiteSpace(vercelGateway)) keys["VERCEL_AI_GATEWAY_API_KEY"] = vercelGateway.Trim();
                if (!string.IsNullOrWhiteSpace(elevenLabs)) keys["ELEVENLABS_API_KEY"] = elevenLabs.Trim();
                if (!string.IsNullOrWhiteSpace(qwen)) { keys["QWEN_API_KEY"] = qwen.Trim(); keys["DASHSCOPE_API_KEY"] = qwen.Trim(); }
                if (!string.IsNullOrWhiteSpace(gemini))
                {
                    keys["GEMINI_API_KEY"] = gemini.Trim();
                    if (!keys.ContainsKey("GEMINI_CREDENTIAL_ITEM_ID"))
                        keys["GEMINI_CREDENTIAL_SCOPE"] = "user_supplied";
                }
            }
            SaveSecrets(keys);
        }

        ClearProblem();
        await RefreshProvidersAndHistoryAsync();
        Changed?.Invoke();
    }

    public void Configure(string openAI, string elevenLabs, string qwen = null, string gemini = null)
    {
        _ = SaveProvidersAsync(openAI, elevenLabs, qwen, gemini);
    }

    private static bool SetClipboardSafe(string text)
    {
        try
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher == null) return false;
            dispatcher.Invoke(() => Clipboard.SetText(text));
            return true;
        }
        catch { return false; }
    }

    public static string Explain(string code) => code switch
    {
        "DRAFT_CHANGED" => "הטיוטה השתנתה בזמן העיבוד. העריכה החדשה נשמרה.",
        "PROVIDER_SELECTION_CHANGED" or "HOSTED_PROCESSING_SCOPE_CHANGED" or "HOSTED_PROCESSING_CONSENT_REQUIRED" =>
            "החשבון או הגדרות העיבוד השתנו. בדקו את ההגדרות ונסו שוב.",
        "REWRITE_FAILED" => "העיבוד נכשל. הטיוטה המקורית נשמרה.",
        "UPDATE_REQUIRES_ADMIN" => "אין הרשאת כתיבה לתיקיית ההתקנה. הריצו את ההתקנה מחדש כמשתמש רגיל.",
        "UPDATE_CHECKSUM_MISMATCH" => "קובץ העדכון לא עבר אימות ולכן לא הותקן.",
        "UPDATE_CHECKSUM_MISSING" => "לא נמצא חותם אימות לגרסה החדשה.",
        "UPDATE_PACKAGE_INVALID" => "חבילת העדכון אינה תקינה.",
        "UPDATE_URL_UNTRUSTED" => "כתובת העדכון אינה מהמקור הרשמי.",
        "NO_UPDATE_AVAILABLE" => "הגרסה המותקנת היא העדכנית ביותר.",
        "REMOTE_SESSION_MANUAL_PASTE_REQUIRED" or "REMOTE_SESSION_TARGET_UNKNOWN" => "העתיקו מהטיוטה במכשיר השולח והדביקו ידנית בשדה היעד.",
        "NO_MICROPHONE_FOUND" => "לא זוהה מיקרופון במחשב.",
        "NO_PROVIDERS_CONFIGURED" => "לא הוגדרו מנועי תמלול בהגדרות.",
        "SELECTED_PROVIDER_UNAVAILABLE" => "אחד המנועים שנבחרו אינו מוגדר עדיין.",
        "EMPTY_TRANSCRIPT" => "לא זוהה דיבור בהקלטה · בדקו שהמיקרופון אינו מושתק.",
        "PROVIDER_HTTP_400" => "מנוע התמלול דחה את מבנה השמע בבקשה זו.",
        "ALL_PROVIDERS_FAILED" => "כל מנועי התמלול נכשלו בניסיון זה.",
        "PROVIDER_HTTP_401" => "מפתח ה-API של מנוע התמלול אינו תקף או פג תוקף.",
        "PROVIDER_HTTP_403" => "מפתח ה-API של מנוע התמלול נדחה (אין הרשאה).",
        "PROVIDER_HTTP_402" => "נגמרה המכסה או היתרה במנוע התמלול.",
        "PROVIDER_HTTP_429" => "חריגה ממגבלת בקשות במנוע התמלול · נסו שוב בעוד רגע.",
        "PROVIDER_TIMEOUT" => "זמן ההמתנה למנוע התמלול הסתיים.",
        "REQUEST_TOO_LARGE" => "קובץ ההקלטה גדול מדי לשליחה ישירה.",
        "INVALID_AUDIO" => "קובץ השמע אינו תקין או ריק.",
        "INVALID_LANGUAGE" => "השפה שנבחרה אינה תקינה.",
        "PREVIEW_NOT_READY" => "שירות הבדיקה לא עלה. בדקו שאין עותק נוסף של Preview ופתחו מחדש.",
        "CONNECTION_FAILED" => "השירות המקומי אתחל את עצמו · ההקלטה שמורה בהיסטוריה.",
        "RECORDING_CANCELED_SAVED" => "ההקלטה בוטלה ידנית ונשמרה לשחזור.",
        "JUDGE_NOT_CONFIGURED" => "מנוע הליטוש אינו מוגדר עדיין.",
        "SERVER_BUSY" => "השירות עמוס כרגע, נסו שוב בעוד רגע.",
        "RECORDING_NOT_FOUND" => "קובץ ההקלטה לא נמצא.",
        "FORBIDDEN_OWNER_DATABASE" => "מסד הנתונים של בעל המערכת שמור לבעלים בלבד. חברו Convex או מסד משלכם.",
        "INVALID_PAIR_CODE" => "קוד החיבור אינו תקין. העתיקו קוד חיבור עדכני ממחשב היעד.",
        "CLOUD_INVITE_REQUIRED" => "יש ליצור קוד חיבור ענן במחשב היעד כדי לחבר בין מחשבים.",
        "CLOUD_ORIGIN_MISMATCH" => "קוד החיבור שייך לשרת ענן אחר.",
        "INVITE_EXPIRED" => "פג תוקף קוד החיבור (10 דקות). צרו קוד חדש במחשב היעד.",
        "INVITE_ALREADY_USED" => "קוד החיבור כבר נוצל. צרו קוד חדש במחשב היעד.",
        "INVITE_NOT_FOUND" => "קוד החיבור לא נמצא. צרו קוד חדש במחשב היעד.",
        "DESKTOP_NOT_CONNECTED" => "מחשב היעד אינו מחובר כרגע או שההדבקה בו מושהית.",
        "GUEST_SESSION_EXPIRED" => "חיבור האורח למחשב היעד הסתיים.",
        "GUEST_SESSION_REVOKED" => "מחשב היעד ניתק את החיבור המרוחק.",
        "GUEST_SESSION_NOT_FOUND" => "אין חיבור פעיל למחשב יעד.",
        "DELIVERY_TARGET_CHANGED" => "מחשב היעד השתנה. הטקסט לא נשלח.",
        _ when code != null && code.StartsWith("MIC_") => "לא ניתן לפתוח את המיקרופון (" + code + ").",
        _ => DraftPasteFeedback.ExplainRefusal(code) ?? "לחצו בתוך שדה כתיבה ונסו שוב.",
    };

    public static string DescribeHistoryFailure(DesktopHistoryItem item)
    {
        if (item == null) return Explain("");
        if (string.Equals(item.Error, "EMPTY_TRANSCRIPT", StringComparison.Ordinal)
            || (string.Equals(item.Error, "ALL_PROVIDERS_FAILED", StringComparison.Ordinal)
                && item.Candidates != null
                && item.Candidates.Any(c => string.Equals(c?.Error, "EMPTY_TRANSCRIPT", StringComparison.Ordinal))))
        {
            return Explain("EMPTY_TRANSCRIPT");
        }
        if (string.Equals(item.Error, "ALL_PROVIDERS_FAILED", StringComparison.Ordinal) && item.Candidates != null)
        {
            foreach (var c in item.Candidates)
            {
                if (c?.Error is "PROVIDER_HTTP_401" or "PROVIDER_HTTP_402" or "PROVIDER_HTTP_403" or "PROVIDER_HTTP_429" or "PROVIDER_TIMEOUT")
                {
                    return Explain(c.Error);
                }
            }
        }
        return Explain(item.Error);
    }

    public void Dispose()
    {
        StopAudioPlayback();
        audioDucker.Dispose();
        stop.Cancel();
        voiceMonitor?.Dispose();
        shortcutMonitor?.Dispose();
        audioRecorder?.Dispose();
        if (runtime != null && !runtime.HasExited) runtime.Kill(true);
        runtime?.Dispose();
        http.Dispose();
    }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] private static extern int mciSendString(string command, StringBuilder buffer, int bufferSize, IntPtr hwndCallback);
}

internal sealed class ProcessInsertion : ITextSink
{
    // The pipe carries the intended window and native focus along with the text.
    // Nothing from the editor, clipboard or draft belongs on the command line.
    private const int WorkerTimeoutMs = 8000;
    private sealed record Request(long Window, long Control, string Text, long Started);

    internal static InsertionResult ReadAndInsert()
    {
        var request = JsonSerializer.Deserialize<Request>(Console.OpenStandardInput());
        InsertionResult result = null;
        // UIA must not compete with the WPF entry thread's single-threaded apartment.
        var worker = new Thread(() =>
        {
            try
            {
                var sink = new NativeInsertion
                {
                    ReportPhase = phase => Console.Error.WriteLine(phase),
                    HasClipboardBudget = () => Stopwatch.GetElapsedTime(request.Started).TotalMilliseconds < WorkerTimeoutMs - 2500,
                };
                result = sink.InsertReceived(request.Text, new IntPtr(request.Window), new IntPtr(request.Control));
            }
            catch { result = InsertionResult.Of("uncertain", "INSERTION_INTERRUPTED"); }
        });
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        worker.Join();
        return result;
    }

    public InsertionResult Insert(string text)
    {
        IntPtr window = NativeInsertion.GetForegroundWindow();
        if (window == IntPtr.Zero) return InsertionResult.Of("blocked", "NO_INPUT_FIELD");
        var request = new Request(window.ToInt64(), NativeInsertion.FocusHandle(window).ToInt64(), text, Stopwatch.GetTimestamp());
        var start = new ProcessStartInfo(Environment.ProcessPath)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        start.ArgumentList.Add("--insert");
        using var child = Process.Start(start);
        var output = child.StandardOutput.ReadToEndAsync();
        var phases = child.StandardError.ReadToEndAsync();
        // Bound pipe writes too. A stalled helper may never read a large payload.
        var stream = child.StandardInput;
        var writer = Task.Run(() =>
        {
            using (stream) JsonSerializer.Serialize(stream.BaseStream, request);
        });
        if (!child.WaitForExit(WorkerTimeoutMs))
        {
            try { child.Kill(); } catch (InvalidOperationException) { }
            child.WaitForExit();
            try { writer.GetAwaiter().GetResult(); } catch (IOException) { }
            return NativeInsertion.TimeoutReceipt(phases.GetAwaiter().GetResult());
        }
        try
        {
            writer.GetAwaiter().GetResult();
            return JsonSerializer.Deserialize<InsertionResult>(output.GetAwaiter().GetResult())
                ?? InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED");
        }
        catch { return InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED"); }
    }
}
