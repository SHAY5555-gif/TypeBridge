using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;

namespace TypeBridge.Desktop;

public sealed class ActiveAppContextInfo
{
    [JsonPropertyName("appName")] public string AppName { get; init; } = "";
    [JsonPropertyName("windowTitle")] public string WindowTitle { get; init; } = "";
    [JsonPropertyName("styleCategory")] public string StyleCategory { get; init; } = "general";
    [JsonPropertyName("surroundingText")] public string SurroundingText { get; init; } = "";
    [JsonPropertyName("selectedText")] public string SelectedText { get; init; } = "";
}

public static class DesktopContextInspector
{
    private const int MaxEditLearningTextLength = 4000;

    public static ActiveAppContextInfo CaptureContext(IntPtr windowHandle)
    {
        if (windowHandle == IntPtr.Zero) windowHandle = GetForegroundWindow();
        string appName = NativeInsertion.WindowProcessName(windowHandle);
        if (string.IsNullOrEmpty(appName) || NativeInsertion.IsRemoteDesktopProcessName(appName))
            return new ActiveAppContextInfo { AppName = appName };
        string windowTitle = "";
        string surrounding = "";
        string selected = "";

        if (windowHandle != IntPtr.Zero)
        {
            try
            {
                int len = GetWindowTextLength(windowHandle);
                if (len > 0)
                {
                    var sb = new StringBuilder(Math.Min(len + 1, 512));
                    GetWindowText(windowHandle, sb, sb.Capacity);
                    windowTitle = sb.ToString();
                }
            }
            catch { }
        }

        try
        {
            AutomationElement focused = AutomationElement.FocusedElement;
            if (focused != null && NativeInsertion.RootWindow(focused) == windowHandle)
            {
                if (focused.TryGetCurrentPattern(TextPattern.Pattern, out object tpObj))
                {
                    var tp = (TextPattern)tpObj;
                    var sel = tp.GetSelection();
                    if (sel != null && sel.Length > 0)
                    {
                        selected = (sel[0].GetText(3500) ?? "").Trim();
                    }
                    string doc = tp.DocumentRange?.GetText(600) ?? "";
                    surrounding = doc.Trim();
                }
                else if (focused.TryGetCurrentPattern(ValuePattern.Pattern, out object vpObj))
                {
                    string val = ((ValuePattern)vpObj).Current.Value ?? "";
                    if (val.Length > 600) val = val.Substring(val.Length - 600);
                    surrounding = val.Trim();
                }
            }
        }
        catch { }

        return new ActiveAppContextInfo
        {
            AppName = Sanitize(appName, 100),
            WindowTitle = Sanitize(windowTitle, 220),
            StyleCategory = ClassifyStyle(appName, windowTitle),
            SurroundingText = Sanitize(surrounding, 700),
            SelectedText = Sanitize(selected, 3500),
        };
    }

    public static string ClassifyStyle(string appName, string windowTitle)
    {
        string combined = ((appName ?? "") + " " + (windowTitle ?? "")).ToLowerInvariant();
        if (ContainsAny(combined, "code", "cursor", "devenv", "windowsterminal", "powershell", "pwsh", "rider", "idea", "pycharm", "webstorm"))
            return "code";
        if (ContainsAny(combined, "whatsapp", "telegram", "slack", "discord", "teams", "signal"))
            return "chat";
        if (ContainsAny(combined, "outlook", "thunderbird", "gmail", "proton mail", "mail -", "inbox"))
            return "email";
        if (ContainsAny(combined, "winword", "word", "notion", "obsidian", "google docs", "onenote"))
            return "document";
        return "general";
    }

    public static void MonitorPostPasteEditsAsync(
        IntPtr targetWindow,
        string pastedText,
        Func<string, string, Task> onEdited,
        CancellationToken token = default)
    {
        if (targetWindow == IntPtr.Zero || string.IsNullOrWhiteSpace(pastedText) || pastedText.Length > MaxEditLearningTextLength)
            return;

        _ = Task.Run(async () =>
        {
            try
            {
                if (GetForegroundWindow() != targetWindow) return;
                string appName = NativeInsertion.WindowProcessName(targetWindow);
                if (string.IsNullOrEmpty(appName) || NativeInsertion.IsRemoteDesktopProcessName(appName)) return;
                var field = AutomationElement.FocusedElement;
                if (field == null || NativeInsertion.RootWindow(field) != targetWindow || field.Current.IsPassword) return;

                string original = pastedText.ReplaceLineEndings("\n");
                string initial = ReadTextboxSafe(field);
                int start = initial.IndexOf(original, StringComparison.Ordinal);
                if (start < 0 || start != initial.LastIndexOf(original, StringComparison.Ordinal)) return;
                string prefix = initial[..start];
                string suffix = initial[(start + original.Length)..];

                await Task.Delay(5500, token);
                if (token.IsCancellationRequested || GetForegroundWindow() != targetWindow
                    || !field.Equals(AutomationElement.FocusedElement)) return;

                string afterText = ReadTextboxSafe(field);
                if (afterText.Length <= prefix.Length + suffix.Length
                    || !afterText.StartsWith(prefix, StringComparison.Ordinal)
                    || !afterText.EndsWith(suffix, StringComparison.Ordinal)) return;
                string edited = afterText.Substring(prefix.Length, afterText.Length - prefix.Length - suffix.Length);
                if (!string.Equals(edited, original, StringComparison.Ordinal)) await onEdited(original, edited);
            }
            catch
            {
                // Background auto-learn check never interrupts normal workflow.
            }
        }, token);
    }

    private static string ReadTextboxSafe(AutomationElement field)
    {
        try
        {
            string text;
            if (field.TryGetCurrentPattern(ValuePattern.Pattern, out object vp))
                text = ((ValuePattern)vp).Current.Value;
            else if (field.TryGetCurrentPattern(TextPattern.Pattern, out object tp))
                text = ((TextPattern)tp).DocumentRange?.GetText(MaxEditLearningTextLength + 1);
            else
                return "";
            return text != null && text.Length <= MaxEditLearningTextLength ? text.ReplaceLineEndings("\n") : "";
        }
        catch { }
        return "";
    }

    private static bool ContainsAny(string haystack, params string[] needles)
    {
        for (int i = 0; i < needles.Length; i++)
        {
            if (haystack.Contains(needles[i], StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    private static string Sanitize(string value, int maxLen)
    {
        if (string.IsNullOrEmpty(value)) return "";
        string clean = value.Replace('\u2013', '-').Replace('\u2014', '-').Trim();
        return clean.Length > maxLen ? clean.Substring(0, maxLen) : clean;
    }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
    [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hWnd);
}
