using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;
using System.Windows.Automation;

namespace TypeBridge.Desktop
{
    public sealed class NativeInsertion : ITextSink
    {
        internal const uint MaskingExtraInfo = 0x54425247u;
        private const int ClipboardPasteSettleMs = 180;
        private const int MaxClipboardItemBytes = 32 * 1024 * 1024;
        private const int MaxClipboardTotalBytes = 64 * 1024 * 1024;

        internal sealed class ClipboardFormatItem
        {
            public uint Format;
            public byte[] Data;
        }

        internal sealed class ClipboardBackup
        {
            public bool Captured;
            public List<ClipboardFormatItem> Items;

            public ClipboardBackup()
            {
                Items = new List<ClipboardFormatItem>();
            }
        }

        internal interface IPasteTransport
        {
            ClipboardBackup CaptureClipboard();
            bool StageClipboardText(string crlfText, out uint sequenceNumber);
            void RestoreClipboard(ClipboardBackup backup, uint expectedSequence);
            uint SendInputs(Input[] inputs);
            void Sleep(int milliseconds);
        }

        private readonly IPasteTransport transport;

        public NativeInsertion()
            : this(Win32PasteTransport.Instance)
        {
        }

        internal NativeInsertion(IPasteTransport pasteTransport)
        {
            this.transport = pasteTransport != null ? pasteTransport : Win32PasteTransport.Instance;
        }

        public InsertionResult Insert(string text)
        {
            IntPtr ignored;
            return InsertAtCurrentFocus(text, 0, IntPtr.Zero, IntPtr.Zero, out ignored);
        }

        public InsertionResult InsertAtCurrentFocus(string text, int waitModifierMs, IntPtr barWindow, IntPtr mainWindow, out IntPtr window)
        {
            window = IntPtr.Zero;
            if (string.IsNullOrWhiteSpace(text) || text.Length > 200000) return Blocked("INVALID_TEXT");
            if (!WaitForModifiersReleased(waitModifierMs, delegate(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }))
                return Blocked("MODIFIER_KEY_HELD");
            window = GetForegroundWindow();
            return InsertAtCurrentFocus(text, window, barWindow, mainWindow);
        }

        internal InsertionResult InsertAtCurrentFocus(string text, IntPtr window, IntPtr barWindow, IntPtr mainWindow)
        {
            if (window == IntPtr.Zero) return Blocked("NO_INPUT_FIELD");
            if (window == barWindow || IsShellNonEditorWindow(window)) return Blocked("NO_EDITABLE_INPUT_FIELD");
            return RoutePasteTarget(WindowProcessName(window), delegate { return InsertInLocalEditor(text, window, mainWindow); });
        }

        internal static InsertionResult RoutePasteTarget(string processName, Func<InsertionResult> insertInLocalEditor)
        {
            if (string.IsNullOrWhiteSpace(processName)) return Blocked("REMOTE_SESSION_TARGET_UNKNOWN");
            // Neither a session pane nor a local viewer dialog has a session-scoped paste transport.
            if (IsRemoteDesktopProcessName(processName)) return Blocked("REMOTE_SESSION_MANUAL_PASTE_REQUIRED");
            return insertInLocalEditor();
        }

        private InsertionResult InsertInLocalEditor(string text, IntPtr window, IntPtr mainWindow)
        {
            if (IsTerminalWindow(window)) return Blocked("UNSUPPORTED_INPUT_FIELD");

            AutomationElement initialFocus = null;
            bool hasKeyboardFocus = false;
            try
            {
                initialFocus = AutomationElement.FocusedElement;
                hasKeyboardFocus = initialFocus != null && initialFocus.Current.HasKeyboardFocus;
                if (hasKeyboardFocus && window == mainWindow && initialFocus.Current.AutomationId != "PracticeField")
                    return Blocked("NO_EDITABLE_INPUT_FIELD");
            }
            catch (ElementNotAvailableException) { return Blocked("NO_INPUT_FIELD"); }
            catch (InvalidOperationException) { return Blocked("NO_INPUT_FIELD"); }
            catch (COMException) { return Blocked("NO_INPUT_FIELD"); }

            if (initialFocus == null || !hasKeyboardFocus) return Blocked("NO_INPUT_FIELD");
            string rejection;
            AutomationElement focused = ResolveEditable(initialFocus, out rejection);
            if (focused == null) return Blocked(rejection);
            // Browser renderers can have a different PID from their top-level window.
            // Compare the actual root window, not a PID heuristic.
            if (RootWindow(focused) != window) return Blocked("FOCUS_CHANGED");
            int[] targetId = SafeGetRuntimeId(initialFocus);
            if (targetId == null) return Blocked("NO_INPUT_FIELD");
            string previousText = ReadText(focused);
            string normalized = NormalizeLineBreaks(text);
            var gui = new GuiThreadInfo { size = Marshal.SizeOf(typeof(GuiThreadInfo)) };
            uint unusedPid;
            uint threadId = GetWindowThreadProcessId(window, out unusedPid);
            GetGUIThreadInfo(threadId, ref gui);
            var native = TryNativeReplace(focused, normalized, () => SameFocus(window, targetId), gui.focus);
            if (native != null) return native;

            return ExecutePasteWithClipboard(
                normalized,
                delegate
                {
                    AutomationElement current = null;
                    try { current = AutomationElement.FocusedElement; }
                    catch { return false; }
                    int[] currentId = SafeGetRuntimeId(current);
                    return GetForegroundWindow() == window && currentId != null && targetId.SequenceEqual(currentId);
                },
                delegate
                {
                    AutomationElement current = null;
                    try { current = AutomationElement.FocusedElement; }
                    catch { return InsertionResult.Of("uncertain", "FOCUS_CHANGED_AFTER_INSERTION"); }
                    int[] currentId = SafeGetRuntimeId(current);
                    if (GetForegroundWindow() != window || currentId == null || !targetId.SequenceEqual(currentId))
                        return InsertionResult.Of("uncertain", "FOCUS_CHANGED_AFTER_INSERTION");
                    string currentText = ReadText(focused);
                    if (VerifiedChange(previousText, currentText, normalized))
                        return InsertionResult.Of("inserted", "");
                    return null;
                },
                InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED"));
        }

        public static bool WaitForModifiersReleased(int timeoutMs, Func<int, bool> isKeyDown)
        {
            int[] modifierKeys = new int[] { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0xA2, 0xA3, 0xA4, 0xA5 };
            int waited = 0;
            while (true)
            {
                bool anyHeld = false;
                for (int i = 0; i < modifierKeys.Length; i++)
                {
                    if (isKeyDown(modifierKeys[i])) { anyHeld = true; break; }
                }
                if (!anyHeld) return true;
                if (waited >= timeoutMs) return false;
                Thread.Sleep(25);
                waited += 25;
            }
        }

        public static bool IsTerminalProcessName(string processName)
        {
            if (string.IsNullOrWhiteSpace(processName)) return false;
            return new string[] { "cmd", "powershell", "pwsh", "WindowsTerminal", "conhost" }
                .Contains(processName, StringComparer.OrdinalIgnoreCase);
        }

        private sealed class CachedProcessNameEntry
        {
            public string Name;
            public int ExpiresTick;
        }

        private static readonly object ProcessCacheLock = new object();
        private static readonly Dictionary<uint, CachedProcessNameEntry> ProcessNameCache = new Dictionary<uint, CachedProcessNameEntry>();

        private static string GetProcessNameFast(uint pid, bool useCachedName = true)
        {
            if (pid == 0u) return "";
            int now = Environment.TickCount;
            lock (ProcessCacheLock)
            {
                CachedProcessNameEntry cached;
                if (useCachedName && ProcessNameCache.TryGetValue(pid, out cached) && cached != null && unchecked(cached.ExpiresTick - now) > 0)
                {
                    return cached.Name;
                }
            }

            string resolved = "";
            IntPtr hProc = IntPtr.Zero;
            try
            {
                hProc = OpenProcess(0x1000u, false, pid);
                if (hProc != IntPtr.Zero)
                {
                    StringBuilder sb = new StringBuilder(512);
                    int cap = sb.Capacity;
                    if (QueryFullProcessImageName(hProc, 0, sb, ref cap) && cap > 0)
                    {
                        string fullPath = sb.ToString(0, cap);
                        resolved = System.IO.Path.GetFileNameWithoutExtension(fullPath) ?? "";
                    }
                }
            }
            catch
            {
                resolved = "";
            }
            finally
            {
                if (hProc != IntPtr.Zero)
                {
                    try { CloseHandle(hProc); } catch { }
                }
            }

            if (string.IsNullOrEmpty(resolved))
            {
                try { resolved = Process.GetProcessById((int)pid).ProcessName ?? ""; }
                catch { resolved = ""; }
            }

            lock (ProcessCacheLock)
            {
                if (ProcessNameCache.Count >= 256) ProcessNameCache.Clear();
                CachedProcessNameEntry next = new CachedProcessNameEntry();
                next.Name = resolved;
                next.ExpiresTick = unchecked(now + 30000);
                ProcessNameCache[pid] = next;
            }
            return resolved;
        }

        public static bool IsTerminalWindow(IntPtr window)
        {
            if (window == IntPtr.Zero || !IsWindow(window)) return false;
            try
            {
                uint pid;
                GetWindowThreadProcessId(window, out pid);
                if (pid == 0u) return false;
                string proc = GetProcessNameFast(pid);
                return IsTerminalProcessName(proc);
            }
            catch
            {
                return false;
            }
        }

        // Remote Desktop (mstsc) and Windows App / Azure Virtual Desktop (msrdc) sessions.
        // Host metadata can identify the viewer, but cannot confirm what the guest did with a paste.
        public static bool IsRemoteDesktopProcessName(string processName)
        {
            if (string.IsNullOrWhiteSpace(processName)) return false;
            return new string[] { "mstsc", "msrdc", "msrdcw" }
                .Contains(processName, StringComparer.OrdinalIgnoreCase);
        }

        internal static string WindowProcessName(IntPtr window)
        {
            uint pid;
            if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out pid) == 0) return "";
            // A cached editor name for a recycled PID must not route a viewer dialog into the editor path.
            return GetProcessNameFast(pid, false);
        }

        internal static InsertionResult DictationReceipt(InsertionResult result)
        {
            // Preserve the existing local custom-control policy. Viewer receipts have their own reasons.
            return result.state == "uncertain" && result.reason == "INSERTION_NOT_VERIFIED"
                ? InsertionResult.Of("inserted", "UNVERIFIED_CUSTOM_CONTROL") : result;
        }

        public static bool IsShellNonEditorWindow(IntPtr window)
        {
            if (window == IntPtr.Zero) return false;
            try
            {
                StringBuilder sb = new StringBuilder(128);
                int len = GetClassName(window, sb, sb.Capacity);
                if (len <= 0) return false;
                string cls = sb.ToString(0, len);
                return cls.Equals("Shell_TrayWnd", StringComparison.OrdinalIgnoreCase)
                    || cls.Equals("NotifyIconOverflowWindow", StringComparison.OrdinalIgnoreCase)
                    || cls.Equals("TopLevelWindowForOverflowXamlIsland", StringComparison.OrdinalIgnoreCase)
                    || cls.Equals("Progman", StringComparison.OrdinalIgnoreCase)
                    || cls.Equals("WorkerW", StringComparison.OrdinalIgnoreCase)
                    || cls.Equals("TaskListThumbnailWnd", StringComparison.OrdinalIgnoreCase)
                    || cls.Equals("MultitaskingViewFrame", StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        private static int[] SafeGetRuntimeId(AutomationElement element)
        {
            if (element == null) return null;
            try { return element.GetRuntimeId(); }
            catch { return null; }
        }

        private static string NormalizeLineBreaks(string text)
        {
            return text.Replace("\r\n", "\n").Replace('\r', '\n').Replace('\t', ' ');
        }

        public static string NormalizeForClipboard(string text)
        {
            if (text == null) return "";
            return NormalizeLineBreaks(text).Replace("\n", "\r\n");
        }

        internal static Input[] BuildCtrlVInputs()
        {
            UIntPtr extra = new UIntPtr(MaskingExtraInfo);
            return new Input[]
            {
                new Input { type = 1, data = new InputData { keyboard = new KeyboardInput { virtualKey = 0x11, scanCode = 0x1D, flags = 0u, extraInfo = extra } } },
                new Input { type = 1, data = new InputData { keyboard = new KeyboardInput { virtualKey = 0x56, scanCode = 0x2F, flags = 0u, extraInfo = extra } } },
                new Input { type = 1, data = new InputData { keyboard = new KeyboardInput { virtualKey = 0x56, scanCode = 0x2F, flags = 0x0002u, extraInfo = extra } } },
                new Input { type = 1, data = new InputData { keyboard = new KeyboardInput { virtualKey = 0x11, scanCode = 0x1D, flags = 0x0002u, extraInfo = extra } } }
            };
        }

        internal static Input[] BuildUnicodeInputs(string normalized)
        {
            Input[] inputs = new Input[normalized.Length * 2];
            for (int index = 0; index < normalized.Length; index++)
            {
                inputs[index * 2] = UnicodeKey(normalized[index], false);
                inputs[index * 2 + 1] = UnicodeKey(normalized[index], true);
            }
            return inputs;
        }

        internal InsertionResult ExecutePasteWithClipboard(
            string normalized,
            Func<bool> beforeSendStillTarget,
            Func<int, InsertionResult> verifyAfterSend,
            InsertionResult unverifiedResult)
        {
            ClipboardBackup backup = transport.CaptureClipboard();
            if (beforeSendStillTarget != null && !beforeSendStillTarget()) return Blocked("FOCUS_CHANGED");
            uint sequence;
            bool staged = transport.StageClipboardText(NormalizeForClipboard(normalized), out sequence);
            if (!staged)
            {
                if (beforeSendStillTarget != null && !beforeSendStillTarget()) return Blocked("FOCUS_CHANGED");
                Input[] fallbackInputs = BuildUnicodeInputs(normalized);
                uint sentFallback = transport.SendInputs(fallbackInputs);
                if (sentFallback == 0) return Blocked("WINDOW_REJECTED_INPUT");
                if (sentFallback != fallbackInputs.Length) return InsertionResult.Of("uncertain", "PARTIAL_INSERTION");
                if (verifyAfterSend == null) return InsertionResult.Of("inserted", "UNICODE_FALLBACK");
                for (int attempt = 0; attempt < 4; attempt++)
                {
                    transport.Sleep(60);
                    InsertionResult step = verifyAfterSend(attempt);
                    if (step != null) return step;
                }
                return unverifiedResult;
            }

            if (beforeSendStillTarget != null && !beforeSendStillTarget())
            {
                transport.RestoreClipboard(backup, sequence);
                return Blocked("FOCUS_CHANGED");
            }

            Input[] ctrlV = BuildCtrlVInputs();
            uint sent = transport.SendInputs(ctrlV);
            if (sent == 0)
            {
                transport.RestoreClipboard(backup, sequence);
                return Blocked("WINDOW_REJECTED_INPUT");
            }
            if (sent != ctrlV.Length)
            {
                transport.Sleep(120);
                transport.RestoreClipboard(backup, sequence);
                return InsertionResult.Of("uncertain", "PARTIAL_INSERTION");
            }

            if (verifyAfterSend != null)
            {
                for (int attempt = 0; attempt < 4; attempt++)
                {
                    transport.Sleep(60);
                    InsertionResult step = verifyAfterSend(attempt);
                    if (step != null)
                    {
                        // Give the target app enough time to finish reading the clipboard on early exits.
                        if (step.state != "inserted" && attempt < 2)
                            transport.Sleep((2 - attempt) * 60);
                        transport.RestoreClipboard(backup, sequence);
                        return step;
                    }
                }
                transport.RestoreClipboard(backup, sequence);
                return unverifiedResult;
            }

            transport.Sleep(ClipboardPasteSettleMs);
            transport.RestoreClipboard(backup, sequence);
            return unverifiedResult;
        }

        private static InsertionResult Blocked(string reason) { return InsertionResult.Of("blocked", reason); }

        private static bool IsNonTextValueControl(ControlType ct)
        {
            if (ct == null) return false;
            return ct == ControlType.Button
                || ct == ControlType.CheckBox
                || ct == ControlType.RadioButton
                || ct == ControlType.Slider
                || ct == ControlType.ScrollBar
                || ct == ControlType.MenuItem
                || ct == ControlType.TabItem
                || ct == ControlType.ListItem
                || ct == ControlType.TreeItem
                || ct == ControlType.Hyperlink
                || ct == ControlType.ProgressBar;
        }

        public static AutomationElement ResolveEditable(AutomationElement element, out string rejection)
        {
            rejection = "NO_EDITABLE_INPUT_FIELD";
            try
            {
                AutomationElement candidate = element;
                for (int level = 0; candidate != null && level < 7; level++)
                {
                    var current = candidate.Current;
                    if (current.IsPassword) { rejection = "PASSWORD_FIELD"; return null; }
                    if (!current.IsEnabled) { rejection = "DISABLED_INPUT_FIELD"; return null; }
                    if (current.ControlType == ControlType.Window || (current.ControlType == ControlType.Pane && level > 0)) break;
                    object value;
                    bool hasValue = candidate.TryGetCurrentPattern(ValuePattern.Pattern, out value);
                    if (hasValue && ((ValuePattern)value).Current.IsReadOnly) { rejection = "READ_ONLY_INPUT_FIELD"; return null; }
                    object text;
                    bool hasText = candidate.TryGetCurrentPattern(TextPattern.Pattern, out text);
                    bool writableText = false;
                    if (hasText)
                    {
                        var readOnly = ((TextPattern)text).DocumentRange.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
                        if (readOnly is bool && (bool)readOnly) { rejection = "READ_ONLY_INPUT_FIELD"; return null; }
                        writableText = readOnly is bool && !(bool)readOnly;
                    }
                    if (current.ControlType == ControlType.Edit || writableText || (hasValue && current.IsKeyboardFocusable && !IsNonTextValueControl(current.ControlType)))
                        return candidate;
                    candidate = TreeWalker.RawViewWalker.GetParent(candidate);
                }
            }
            catch (ElementNotAvailableException)
            {
                rejection = "NO_INPUT_FIELD";
                return null;
            }
            catch (InvalidOperationException)
            {
                rejection = "NO_INPUT_FIELD";
                return null;
            }
            catch (COMException)
            {
                rejection = "NO_INPUT_FIELD";
                return null;
            }
            return null;
        }

        public static IntPtr RootWindow(AutomationElement element)
        {
            try
            {
                for (int depth = 0; element != null && depth < 40; depth++)
                {
                    int handle = element.Current.NativeWindowHandle;
                    if (handle != 0) return GetAncestor(new IntPtr(handle), 2);
                    element = TreeWalker.RawViewWalker.GetParent(element);
                }
            }
            catch { }
            return IntPtr.Zero;
        }

        private static bool SameFocus(IntPtr window, int[] target)
        {
            try
            {
                var focus = AutomationElement.FocusedElement;
                int[] focusId = SafeGetRuntimeId(focus);
                return GetForegroundWindow() == window && focusId != null && target != null && target.SequenceEqual(focusId);
            }
            catch
            {
                return false;
            }
        }

        // Standard Win32 and RichEdit controls support a caret-preserving message.
        // This also permits background integration checks without physical input.
        public static InsertionResult TryNativeReplace(AutomationElement element, string text, Func<bool> stillTarget, IntPtr knownHandle = default(IntPtr))
        {
            string rejection;
            if (ResolveEditable(element, out rejection) == null) return Blocked(rejection);
            IntPtr handle = new IntPtr(element.Current.NativeWindowHandle);
            if (handle == IntPtr.Zero && knownHandle != IntPtr.Zero && Automation.Compare(element, AutomationElement.FromHandle(knownHandle))) handle = knownHandle;
            if (handle == IntPtr.Zero) return null;
            var className = new StringBuilder(256); GetClassName(handle, className, className.Capacity);
            string name = className.ToString();
            bool nativeEdit = name.Equals("Edit", StringComparison.OrdinalIgnoreCase) || name.StartsWith("RichEdit", StringComparison.OrdinalIgnoreCase)
                || name.IndexOf(".EDIT.", StringComparison.OrdinalIgnoreCase) >= 0 || name.IndexOf(".RichEdit", StringComparison.OrdinalIgnoreCase) >= 0;
            if (!nativeEdit) return null;
            string before = ReadText(element);
            if (!stillTarget()) return Blocked("FOCUS_CHANGED");
            IntPtr result;
            IntPtr success = SendMessageTimeout(handle, 0x00C2, new IntPtr(1), text.Replace("\n", "\r\n"), 0x0002, 1500, out result);
            if (success == IntPtr.Zero) return InsertionResult.Of("uncertain", "NATIVE_INSERTION_TIMEOUT");
            if (!stillTarget()) return InsertionResult.Of("uncertain", "FOCUS_CHANGED_AFTER_INSERTION");
            return VerifiedChange(before, ReadText(element), text) ? InsertionResult.Of("inserted", "") : InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED");
        }

        private static bool VerifiedChange(string before, string after, string inserted)
        {
            if (before == null || after == null) return false;
            before = Normalize(before); after = Normalize(after); inserted = Normalize(inserted);
            if (before == after) return false;
            int prefix = 0;
            while (prefix < before.Length && prefix < after.Length && before[prefix] == after[prefix]) prefix++;
            // A caret can fall inside a repeated prefix, so examine possible insertion starts.
            for (int start = Math.Max(0, prefix - inserted.Length); start <= prefix; start++) {
                if (start + inserted.Length > after.Length || after.Substring(start, inserted.Length) != inserted) continue;
                string suffix = after.Substring(start + inserted.Length);
                if (before.StartsWith(after.Substring(0, start), StringComparison.Ordinal)
                    && before.Length >= start + suffix.Length && before.EndsWith(suffix, StringComparison.Ordinal)) return true;
            }
            return false;
        }
        private static string Normalize(string text) { return text.Replace("\r\n", "\n").Replace('\r', '\n'); }

        public static string ReadText(AutomationElement element)
        {
            object pattern;
            if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) return ((ValuePattern)pattern).Current.Value;
            if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return ((TextPattern)pattern).DocumentRange.GetText(32000);
            return null;
        }

        private static Input UnicodeKey(char value, bool keyUp)
        {
            return new Input { type = 1, data = new InputData { keyboard = new KeyboardInput {
                scanCode = value, flags = 0x0004u | (keyUp ? 0x0002u : 0u), extraInfo = new UIntPtr(MaskingExtraInfo),
            } } };
        }

        private sealed class Win32PasteTransport : IPasteTransport
        {
            public static readonly Win32PasteTransport Instance = new Win32PasteTransport();

            public ClipboardBackup CaptureClipboard()
            {
                if (!TryOpenClipboardWithRetry(8, 12))
                {
                    return new ClipboardBackup { Captured = false };
                }
                ClipboardBackup backup = new ClipboardBackup();
                backup.Captured = true;
                try
                {
                    bool hasUnicode = IsClipboardFormatAvailable(13u);
                    int totalBytes = 0;
                    uint format = EnumClipboardFormats(0u);
                    while (format != 0u)
                    {
                        if (IsSafeHGlobalClipboardFormat(format, hasUnicode))
                        {
                            IntPtr handle = GetClipboardData(format);
                            if (handle != IntPtr.Zero)
                            {
                                ulong size = GlobalSize(handle).ToUInt64();
                                if (size > 0ul && size <= (ulong)MaxClipboardItemBytes && (totalBytes + (int)size) <= MaxClipboardTotalBytes)
                                {
                                    IntPtr ptr = GlobalLock(handle);
                                    if (ptr != IntPtr.Zero)
                                    {
                                        try
                                        {
                                            byte[] data = new byte[(int)size];
                                            Marshal.Copy(ptr, data, 0, data.Length);
                                            backup.Items.Add(new ClipboardFormatItem { Format = format, Data = data });
                                            totalBytes += data.Length;
                                        }
                                        finally
                                        {
                                            GlobalUnlock(handle);
                                        }
                                    }
                                }
                            }
                        }
                        format = EnumClipboardFormats(format);
                    }
                }
                catch
                {
                    return new ClipboardBackup { Captured = false };
                }
                finally
                {
                    CloseClipboard();
                }
                return backup;
            }

            public bool StageClipboardText(string crlfText, out uint sequenceNumber)
            {
                sequenceNumber = 0u;
                byte[] unicodeBytes = Encoding.Unicode.GetBytes((crlfText ?? "") + "\0");
                if (!TryOpenClipboardWithRetry(10, 15)) return false;
                try
                {
                    if (!EmptyClipboard()) return false;
                    bool staged = SetClipboardBytes(13u, unicodeBytes);
                    if (staged) MarkExcludeFromHistory();
                    // Sample under the same clipboard lock as the write, never a subsequent owner's sequence.
                    sequenceNumber = GetClipboardSequenceNumber();
                    return staged;
                }
                finally
                {
                    CloseClipboard();
                }
            }

            public void RestoreClipboard(ClipboardBackup backup, uint expectedSequence)
            {
                if (backup == null || !backup.Captured) return;
                if (expectedSequence == 0u || GetClipboardSequenceNumber() != expectedSequence) return;
                if (!TryOpenClipboardWithRetry(10, 15)) return;
                try
                {
                    if (GetClipboardSequenceNumber() != expectedSequence) return;
                    if (!EmptyClipboard()) return;
                    if (backup.Items.Count > 0)
                    {
                        MarkExcludeFromHistory();
                        for (int i = 0; i < backup.Items.Count; i++)
                        {
                            ClipboardFormatItem item = backup.Items[i];
                            SetClipboardBytes(item.Format, item.Data);
                        }
                    }
                }
                finally
                {
                    CloseClipboard();
                }
            }

            public uint SendInputs(Input[] inputs)
            {
                if (inputs == null || inputs.Length == 0) return 0u;
                return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input)));
            }

            public void Sleep(int milliseconds)
            {
                if (milliseconds > 0) Thread.Sleep(milliseconds);
            }

            private static bool TryOpenClipboardWithRetry(int attempts, int delayMs)
            {
                for (int i = 0; i < attempts; i++)
                {
                    if (OpenClipboard(IntPtr.Zero)) return true;
                    if (i + 1 < attempts) Thread.Sleep(delayMs);
                }
                return false;
            }

            private static bool IsSafeHGlobalClipboardFormat(uint format, bool hasUnicode)
            {
                if (format == 13u || format == 15u || format == 8u || format == 17u) return true;
                if (format == 1u) return !hasUnicode;
                if (format < 0xC000u) return false;
                StringBuilder sb = new StringBuilder(128);
                int len = GetClipboardFormatName(format, sb, sb.Capacity);
                if (len <= 0) return false;
                string name = sb.ToString(0, len);
                return name.Equals("HTML Format", StringComparison.OrdinalIgnoreCase)
                    || name.Equals("Rich Text Format", StringComparison.OrdinalIgnoreCase)
                    || name.Equals("CF_HTML", StringComparison.OrdinalIgnoreCase)
                    || name.Equals("PNG", StringComparison.OrdinalIgnoreCase)
                    || name.Equals("Csv", StringComparison.OrdinalIgnoreCase)
                    || name.Equals("Preferred DropEffect", StringComparison.OrdinalIgnoreCase);
            }

            private static bool SetClipboardBytes(uint format, byte[] data)
            {
                if (data == null || data.Length == 0) return false;
                IntPtr hGlobal = GlobalAlloc(0x0042u, new UIntPtr((uint)data.Length));
                if (hGlobal == IntPtr.Zero) return false;
                IntPtr ptr = GlobalLock(hGlobal);
                if (ptr == IntPtr.Zero)
                {
                    GlobalFree(hGlobal);
                    return false;
                }
                try
                {
                    Marshal.Copy(data, 0, ptr, data.Length);
                }
                catch
                {
                    GlobalUnlock(hGlobal);
                    GlobalFree(hGlobal);
                    return false;
                }
                GlobalUnlock(hGlobal);
                if (SetClipboardData(format, hGlobal) == IntPtr.Zero)
                {
                    GlobalFree(hGlobal);
                    return false;
                }
                return true;
            }

            private static void MarkExcludeFromHistory()
            {
                uint historyFmt = RegisterClipboardFormat("CanIncludeInClipboardHistory");
                if (historyFmt != 0u) SetClipboardBytes(historyFmt, new byte[4]);
                uint cloudFmt = RegisterClipboardFormat("CanUploadToCloudClipboard");
                if (cloudFmt != 0u) SetClipboardBytes(cloudFmt, new byte[4]);
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct Input { public uint type; public InputData data; }

        [StructLayout(LayoutKind.Explicit)]
        internal struct InputData
        {
            [FieldOffset(0)] public KeyboardInput keyboard;
            [FieldOffset(0)] public MouseInput mouse;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct KeyboardInput
        {
            public ushort virtualKey;
            public ushort scanCode;
            public uint flags;
            public uint time;
            public UIntPtr extraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct MouseInput
        {
            public int x;
            public int y;
            public uint mouseData;
            public uint flags;
            public uint time;
            public UIntPtr extraInfo;
        }

        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr window);
        [StructLayout(LayoutKind.Sequential)] private struct GuiThreadInfo { public int size; public int flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public int left, top, right, bottom; }
        [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint threadId, ref GuiThreadInfo info);
        [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int count);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, string text, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
        [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint count, Input[] inputs, int size);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool OpenClipboard(IntPtr hWndNewOwner);
        [DllImport("user32.dll", SetLastError = true)] private static extern bool CloseClipboard();
        [DllImport("user32.dll", SetLastError = true)] private static extern bool EmptyClipboard();
        [DllImport("user32.dll")] private static extern uint EnumClipboardFormats(uint format);
        [DllImport("user32.dll")] private static extern bool IsClipboardFormatAvailable(uint format);
        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr GetClipboardData(uint uFormat);
        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern uint RegisterClipboardFormat(string lpszFormat);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern int GetClipboardFormatName(uint format, StringBuilder lpszFormatName, int cchMaxCount);
        [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalFree(IntPtr hMem);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GlobalLock(IntPtr hMem);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GlobalUnlock(IntPtr hMem);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern UIntPtr GlobalSize(IntPtr hMem);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr hObject);
    }
}
