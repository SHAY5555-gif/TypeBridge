using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Threading;

namespace TypeBridge.Desktop;

public enum ShortcutBehavior
{
    Hold,
    Toggle,
    Instant,
}

public readonly struct ParsedGesture : IEquatable<ParsedGesture>
{
    public bool Ctrl { get; }
    public bool Alt { get; }
    public bool Shift { get; }
    public bool Win { get; }
    public int PrimaryVk { get; }

    public ParsedGesture(bool ctrl, bool alt, bool shift, bool win, int primaryVk)
    {
        Ctrl = ctrl;
        Alt = alt;
        Shift = shift;
        Win = win;
        PrimaryVk = primaryVk;
    }

    public bool IsModifierOnly => PrimaryVk == 0;
    public int ModifierCount => (Ctrl ? 1 : 0) + (Alt ? 1 : 0) + (Shift ? 1 : 0) + (Win ? 1 : 0);
    public bool IsValid => PrimaryVk != 0 || ModifierCount >= 2;

    public bool Equals(ParsedGesture other) =>
        Ctrl == other.Ctrl && Alt == other.Alt && Shift == other.Shift && Win == other.Win && PrimaryVk == other.PrimaryVk;

    public override bool Equals(object obj) => obj is ParsedGesture other && Equals(other);

    public override int GetHashCode() => HashCode.Combine(Ctrl, Alt, Shift, Win, PrimaryVk);

    public override string ToString()
    {
        var parts = new List<string>(5);
        if (Ctrl) parts.Add("Ctrl");
        if (Alt) parts.Add("Alt");
        if (Shift) parts.Add("Shift");
        if (Win) parts.Add("Win");
        if (PrimaryVk != 0) parts.Add(VkToName(PrimaryVk));
        return string.Join("+", parts);
    }

    public static string Normalize(string text)
    {
        if (TryParse(text, out var parsed) && parsed.IsValid)
            return parsed.ToString();
        return (text ?? "").Trim();
    }

    public static bool TryParse(string text, out ParsedGesture gesture)
    {
        gesture = default;
        if (string.IsNullOrWhiteSpace(text)) return false;

        bool ctrl = false;
        bool alt = false;
        bool shift = false;
        bool win = false;
        int primaryVk = 0;

        string[] rawTokens = text.Split('+', StringSplitOptions.RemoveEmptyEntries);
        foreach (string raw in rawTokens)
        {
            string token = raw.Trim();
            if (string.IsNullOrEmpty(token)) continue;
            string upper = token.ToUpperInvariant();

            switch (upper)
            {
                case "CTRL":
                case "CONTROL":
                    ctrl = true;
                    break;
                case "ALT":
                case "MENU":
                case "OPTION":
                    alt = true;
                    break;
                case "SHIFT":
                    shift = true;
                    break;
                case "WIN":
                case "WINDOWS":
                case "META":
                case "SUPER":
                    win = true;
                    break;
                default:
                    if (primaryVk != 0) return false;
                    primaryVk = ParsePrimaryVk(token);
                    if (primaryVk == 0) return false;
                    break;
            }
        }

        gesture = new ParsedGesture(ctrl, alt, shift, win, primaryVk);
        return gesture.IsValid;
    }

    public static bool IsStandaloneCaptureKey(int vk) =>
        (vk >= 0x70 && vk <= 0x87) // F1 - F24
        || vk == 0x13              // Pause
        || vk == 0x2C              // PrintScreen
        || vk == 0x2D              // Insert
        || vk == 0x91;             // ScrollLock

    public static string VkToName(int vk)
    {
        if (vk >= 0x41 && vk <= 0x5A) return ((char)vk).ToString();
        if (vk >= 0x30 && vk <= 0x39) return ((char)vk).ToString();
        if (vk >= 0x70 && vk <= 0x87) return "F" + (vk - 0x70 + 1).ToString(CultureInfo.InvariantCulture);
        if (vk >= 0x60 && vk <= 0x69) return "Num" + (vk - 0x60).ToString(CultureInfo.InvariantCulture);

        return vk switch
        {
            0x20 => "Space",
            0x09 => "Tab",
            0x0D => "Enter",
            0x08 => "Backspace",
            0x2D => "Insert",
            0x2E => "Delete",
            0x24 => "Home",
            0x23 => "End",
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x26 => "Up",
            0x28 => "Down",
            0x25 => "Left",
            0x27 => "Right",
            0x13 => "Pause",
            0x14 => "CapsLock",
            0x2C => "PrintScreen",
            0x90 => "NumLock",
            0x91 => "ScrollLock",
            0x6A => "NumMultiply",
            0x6B => "NumAdd",
            0x6D => "NumSubtract",
            0x6E => "NumDecimal",
            0x6F => "NumDivide",
            0xBA => ";",
            0xBB => "=",
            0xBC => ",",
            0xBD => "-",
            0xBE => ".",
            0xBF => "/",
            0xC0 => "`",
            0xDB => "[",
            0xDC => "\\",
            0xDD => "]",
            0xDE => "'",
            _ => "Vk" + vk.ToString("X2", CultureInfo.InvariantCulture),
        };
    }

    private static int ParsePrimaryVk(string token)
    {
        string upper = token.Trim().ToUpperInvariant();
        if (upper.Length == 1)
        {
            char ch = upper[0];
            if (ch >= 'A' && ch <= 'Z') return ch;
            if (ch >= '0' && ch <= '9') return ch;
        }

        if (upper.Length >= 2 && upper[0] == 'F' && int.TryParse(upper.Substring(1), NumberStyles.None, CultureInfo.InvariantCulture, out int fNum) && fNum >= 1 && fNum <= 24)
            return 0x70 + fNum - 1;

        if (upper.StartsWith("NUM", StringComparison.Ordinal) && upper.Length == 4 && char.IsDigit(upper[3]))
            return 0x60 + (upper[3] - '0');

        if (upper.StartsWith("VK", StringComparison.Ordinal) && int.TryParse(upper.Substring(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int hexVk) && hexVk > 0)
            return hexVk;

        return upper switch
        {
            "SPACE" or "SPACEBAR" => 0x20,
            "TAB" => 0x09,
            "ENTER" or "RETURN" => 0x0D,
            "BACKSPACE" or "BACK" => 0x08,
            "INSERT" or "INS" => 0x2D,
            "DELETE" or "DEL" => 0x2E,
            "HOME" => 0x24,
            "END" => 0x23,
            "PAGEUP" or "PGUP" or "PRIOR" => 0x21,
            "PAGEDOWN" or "PGDN" or "NEXT" => 0x22,
            "UP" => 0x26,
            "DOWN" => 0x28,
            "LEFT" => 0x25,
            "RIGHT" => 0x27,
            "PAUSE" => 0x13,
            "CAPSLOCK" or "CAPS" => 0x14,
            "PRINTSCREEN" or "PRTSC" or "SNAPSHOT" => 0x2C,
            "NUMLOCK" => 0x90,
            "SCROLLLOCK" => 0x91,
            "NUMMULTIPLY" or "MULTIPLY" => 0x6A,
            "NUMADD" or "ADD" => 0x6B,
            "NUMSUBTRACT" or "SUBTRACT" => 0x6D,
            "NUMDECIMAL" or "DECIMAL" => 0x6E,
            "NUMDIVIDE" or "DIVIDE" => 0x6F,
            ";" or "OEMSEMICOLON" or "SEMICOLON" => 0xBA,
            "=" or "OEMPLUS" => 0xBB,
            "," or "OEMCOMMA" or "COMMA" => 0xBC,
            "-" or "OEMMINUS" or "MINUS" => 0xBD,
            "." or "OEMPERIOD" or "PERIOD" => 0xBE,
            "/" or "OEMQUESTION" or "SLASH" => 0xBF,
            "`" or "BACKQUOTE" or "TILDE" or "OEM3" or "OEMTILDE" => 0xC0,
            "[" or "OEMOPENBRACKETS" => 0xDB,
            "\\" or "OEMPIPE" or "BACKSLASH" => 0xDC,
            "]" or "OEMCLOSEBRACKETS" => 0xDD,
            "'" or "OEMQUOTES" or "QUOTE" => 0xDE,
            _ => 0,
        };
    }
}

public sealed class ShortcutBinding
{
    public string Id { get; init; } = "";
    public string Label { get; init; } = "";
    public string GestureText { get; init; } = "";
    public ParsedGesture Gesture { get; init; }
    public ShortcutBehavior Behavior { get; init; } = ShortcutBehavior.Toggle;
    public bool Enabled { get; init; } = true;
    public string ToolKind { get; init; } = "dictate";
    public string PresetId { get; init; } = "";
}

public sealed class KeyboardShortcutMonitor : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int WmKeyDown = 0x0100;
    private const int WmKeyUp = 0x0101;
    private const int WmSysKeyDown = 0x0104;
    private const int WmSysKeyUp = 0x0105;

    private const int VkShift = 0x10;
    private const int VkControl = 0x11;
    private const int VkMenu = 0x12;
    private const int VkLShift = 0xA0;
    private const int VkRShift = 0xA1;
    private const int VkLControl = 0xA2;
    private const int VkRControl = 0xA3;
    private const int VkLMenu = 0xA4;
    private const int VkRMenu = 0xA5;
    private const int VkLWin = 0x5B;
    private const int VkRWin = 0x5C;
    private const int VkEscape = 0x1B;
    private const byte VkMasking = 0xFC;
    private const long DoubleTapThresholdMs = 340;
    private const long ModifierTapMaxMs = 800;
    private const long HoldComboGraceMs = 450;
    private const long StaleModifierResetMs = 5000;
    private const uint MaskingExtraInfo = 0x54425247;

    private readonly Dispatcher dispatcher;
    private readonly LowLevelKeyboardProc hookDelegate;
    private readonly DispatcherTimer ctrlPreviewTimer;
    private readonly object stateLock = new();
    private readonly HashSet<int> pressedNonModifiers = new();
    private System.Threading.Thread hookThread;
    private uint hookThreadId;
    private IntPtr hookHandle = IntPtr.Zero;
    private ShortcutBinding[] activeBindings = Array.Empty<ShortcutBinding>();

    private bool lCtrlDown;
    private bool rCtrlDown;
    private bool genericCtrlDown;
    private bool lAltDown;
    private bool rAltDown;
    private bool genericAltDown;
    private bool lShiftDown;
    private bool rShiftDown;
    private bool genericShiftDown;
    private bool lWinDown;
    private bool rWinDown;

    private bool bareCtrlPressed;
    private bool ctrlPreviewShown;
    private bool otherKeyDuringCtrl;
    private long ctrlDownTick;
    private long lastBareCtrlTapTick;
    private long lastHookEventTick;

    private int swallowedVk;
    private bool otherKeyDuringChord;
    private long holdStartedTick;
    private ShortcutBinding activeHoldBinding;
    private ShortcutBinding activeToggleBinding;
    private ShortcutBinding pendingModifierTapBinding;
    private IntPtr pendingModifierTapFg;
    private long pendingModifierTapTick;
    private bool toggleChordStopArmed;

    private Action<string> captureOnCaptured;
    private Action captureOnCancelled;
    private bool captureHasPeakModifiers;
    private ParsedGesture capturePeakGesture;
    private bool disposed;

    public volatile bool IsRecordingActive;
    public volatile bool IsHandsFreeActive;
    public volatile bool EnableDoubleTapCtrl = true;
    public volatile bool EnableCtrlHoldPreview;
    public bool IsCapturing => System.Threading.Volatile.Read(ref captureOnCaptured) != null;

    public event Action<bool> CtrlPreviewChanged;
    public event Action<ShortcutBinding, IntPtr> ShortcutHoldStarted;
    public event Action<ShortcutBinding> ShortcutHoldReleased;
    public event Action<ShortcutBinding, IntPtr> ShortcutToggleTriggered;
    public event Action<ShortcutBinding, IntPtr> ShortcutInstantTriggered;
    public event Action ShortcutStopRequested;
    public event Action ShortcutCancelRequested;

    public KeyboardShortcutMonitor(Dispatcher dispatcher)
    {
        this.dispatcher = dispatcher ?? throw new ArgumentNullException(nameof(dispatcher));
        hookDelegate = HookCallback;
        ctrlPreviewTimer = new DispatcherTimer(DispatcherPriority.Normal, this.dispatcher)
        {
            Interval = TimeSpan.FromMilliseconds(180),
        };
        ctrlPreviewTimer.Tick += (_, _) =>
        {
            ctrlPreviewTimer.Stop();
            if (EnableCtrlHoldPreview && CtrlDown && !AltDown && !ShiftDown && !WinDown && !otherKeyDuringCtrl && !IsRecordingActive && !IsCapturing && !ctrlPreviewShown)
            {
                ctrlPreviewShown = true;
                CtrlPreviewChanged?.Invoke(true);
            }
        };
    }

    private bool CtrlDown => lCtrlDown || rCtrlDown || genericCtrlDown;
    private bool AltDown => lAltDown || rAltDown || genericAltDown;
    private bool ShiftDown => lShiftDown || rShiftDown || genericShiftDown;
    private bool WinDown => lWinDown || rWinDown;

    public void SetBindings(IEnumerable<ShortcutBinding> bindings)
    {
        var next = bindings == null
            ? Array.Empty<ShortcutBinding>()
            : bindings.Where(b => b != null && b.Enabled && b.Gesture.IsValid).ToArray();
        lock (stateLock)
        {
            activeBindings = next;
        }
    }

    public void BeginCapture(Action<string> onCaptured, Action onCancelled = null)
    {
        if (onCaptured == null) throw new ArgumentNullException(nameof(onCaptured));
        lock (stateLock)
        {
            captureOnCaptured = onCaptured;
            captureOnCancelled = onCancelled;
            captureHasPeakModifiers = false;
            capturePeakGesture = default;
            HideCtrlPreview();
        }
    }

    public void CancelCapture()
    {
        Action cancel;
        lock (stateLock)
        {
            cancel = captureOnCancelled;
            ClearCaptureState();
        }
        if (cancel != null) Dispatch(() => cancel());
    }

    public bool Start()
    {
        if (hookHandle != IntPtr.Zero || disposed) return hookHandle != IntPtr.Zero;
        using var ready = new System.Threading.ManualResetEventSlim(false);
        hookThread = new System.Threading.Thread(() =>
        {
            System.Threading.SynchronizationContext.SetSynchronizationContext(null);
            hookThreadId = GetCurrentThreadId();
            // Force thread message queue creation before installing WH_KEYBOARD_LL
            PeekMessage(out _, IntPtr.Zero, 0, 0, 0);
            using var process = Process.GetCurrentProcess();
            using var module = process.MainModule;
            IntPtr moduleHandle = module != null ? GetModuleHandle(module.ModuleName) : IntPtr.Zero;
            hookHandle = SetWindowsHookEx(WhKeyboardLl, hookDelegate, moduleHandle, 0);
            ready.Set();
            if (hookHandle == IntPtr.Zero) return;

            try
            {
                while (!disposed && GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0)
                {
                    TranslateMessage(ref msg);
                    DispatchMessage(ref msg);
                }
            }
            catch { }
            finally
            {
                IntPtr h = hookHandle;
                hookHandle = IntPtr.Zero;
                if (h != IntPtr.Zero)
                {
                    try { UnhookWindowsHookEx(h); } catch { }
                }
            }
        })
        {
            IsBackground = true,
            Name = "TypeBridge-KeyboardHook",
            Priority = System.Threading.ThreadPriority.Highest,
        };
        hookThread.SetApartmentState(System.Threading.ApartmentState.MTA);
        hookThread.Start();
        ready.Wait(1500);
        return hookHandle != IntPtr.Zero;
    }

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && lParam != IntPtr.Zero)
        {
            var info = Marshal.PtrToStructure<KbdLlHookStruct>(lParam);
            if (info.dwExtraInfo.ToUInt64() != MaskingExtraInfo)
            {
                int msg = wParam.ToInt32();
                bool isDown = msg == WmKeyDown || msg == WmSysKeyDown;
                bool isUp = msg == WmKeyUp || msg == WmSysKeyUp;
                if (isDown || isUp)
                {
                    bool swallow;
                    lock (stateLock)
                    {
                        long now = Environment.TickCount64;
                        if (!IsRecordingActive && !IsCapturing && lastHookEventTick > 0 && (now - lastHookEventTick) > StaleModifierResetMs)
                        {
                            ReconcileAsyncModifierState();
                        }
                        lastHookEventTick = now;
                        swallow = FeedKeyEventCore((int)info.vkCode, isDown, default);
                    }
                    if (swallow) return new IntPtr(1);
                }
            }
        }
        return CallNextHookEx(hookHandle, nCode, wParam, lParam);
    }

    internal void AdjustHoldStartedTickForTest(long deltaMs)
    {
        lock (stateLock) { holdStartedTick -= deltaMs; }
    }

    public bool FeedKeyEvent(int vk, bool isDown, IntPtr foregroundOverride = default)
    {
        lock (stateLock)
        {
            return FeedKeyEventCore(vk, isDown, foregroundOverride);
        }
    }

    private bool FeedKeyEventCore(int vk, bool isDown, IntPtr foregroundOverride = default)
    {
        if (captureOnCaptured == null && IsIgnorableAuxiliaryKey(vk))
            return false;

        long now = Environment.TickCount64;
        bool isUp = !isDown;
        bool wasCtrl = CtrlDown;
        bool wasAlt = AltDown;
        bool wasShift = ShiftDown;
        bool wasWin = WinDown;

        bool isCtrlKey = IsCtrlVk(vk);
        bool isAltKey = IsAltVk(vk);
        bool isShiftKey = IsShiftVk(vk);
        bool isWinKey = IsWinVk(vk);
        bool isModifierKey = isCtrlKey || isAltKey || isShiftKey || isWinKey;

        if (vk == VkLControl) lCtrlDown = isDown;
        else if (vk == VkRControl) rCtrlDown = isDown;
        else if (vk == VkControl) genericCtrlDown = isDown;
        else if (vk == VkLMenu) lAltDown = isDown;
        else if (vk == VkRMenu) rAltDown = isDown;
        else if (vk == VkMenu) genericAltDown = isDown;
        else if (vk == VkLShift) lShiftDown = isDown;
        else if (vk == VkRShift) rShiftDown = isDown;
        else if (vk == VkShift) genericShiftDown = isDown;
        else if (vk == VkLWin) lWinDown = isDown;
        else if (vk == VkRWin) rWinDown = isDown;

        bool isFirstPress = false;
        if (!isModifierKey)
        {
            if (isDown)
            {
                isFirstPress = pressedNonModifiers.Add(vk);
                if (!isFirstPress && vk == swallowedVk)
                    return true;
            }
            else
            {
                pressedNonModifiers.Remove(vk);
                if (vk == swallowedVk)
                {
                    if (activeHoldBinding != null
                        && !activeHoldBinding.Gesture.IsModifierOnly
                        && activeHoldBinding.Gesture.PrimaryVk == vk
                        && IsRecordingActive
                        && !IsHandsFreeActive)
                    {
                        var ended = activeHoldBinding;
                        activeHoldBinding = null;
                        swallowedVk = 0;
                        Dispatch(() => ShortcutHoldReleased?.Invoke(ended));
                        return true;
                    }
                    swallowedVk = 0;
                    return true;
                }
            }
        }

        // 1. Live shortcut capture mode for MainWindow setup UI
        if (captureOnCaptured != null)
        {
            return ProcessCaptureKey(vk, isDown, isModifierKey, isFirstPress);
        }

        // 2. Escape cancels Hold recordings immediately; Hands-Free Toggle recordings require Shift+Esc
        //    so pressing Esc inside another app or modal never destroys a long hands-free dictation.
        if (IsRecordingActive && isDown && vk == VkEscape && (!IsHandsFreeActive || ShiftDown))
        {
            ResetGestureState();
            swallowedVk = VkEscape;
            Dispatch(() => ShortcutCancelRequested?.Invoke());
            return true;
        }

        // 3. Active Press-and-Hold recording
        if (IsRecordingActive && !IsHandsFreeActive && activeHoldBinding != null)
        {
            if (activeHoldBinding.Gesture.IsModifierOnly)
            {
                if (!isModifierKey && isDown && isFirstPress)
                {
                    if (holdStartedTick > 0 && (now - holdStartedTick) < HoldComboGraceMs)
                    {
                        ResetGestureState();
                        Dispatch(() => ShortcutCancelRequested?.Invoke());
                    }
                    return false;
                }

                if (isModifierKey && isUp && !HasRequiredModifiers(activeHoldBinding.Gesture))
                {
                    var ended = activeHoldBinding;
                    activeHoldBinding = null;
                    holdStartedTick = 0;
                    otherKeyDuringChord = false;
                    bareCtrlPressed = false;
                    HideCtrlPreview();
                    Dispatch(() => ShortcutHoldReleased?.Invoke(ended));
                }
                return false;
            }
            else
            {
                if (isModifierKey && isUp && !HasRequiredModifiers(activeHoldBinding.Gesture))
                {
                    var ended = activeHoldBinding;
                    activeHoldBinding = null;
                    Dispatch(() => ShortcutHoldReleased?.Invoke(ended));
                }
                return false;
            }
        }

        // 4. Active Toggle / Hands-Free recording
        if (IsRecordingActive && IsHandsFreeActive)
        {
            if (!isModifierKey && isDown && isFirstPress)
            {
                otherKeyDuringCtrl = true;
                otherKeyDuringChord = true;
                toggleChordStopArmed = false;

                var stopMatch = FindActiveToggleFinishMatch(vk);
                if (stopMatch != null)
                {
                    if (WinDown) SendMaskingKeyTap();
                    swallowedVk = vk;
                    ResetGestureState();
                    Dispatch(() => ShortcutStopRequested?.Invoke());
                    return true;
                }
                return false;
            }

            if (isModifierKey)
            {
                if (isDown && pressedNonModifiers.Count == 0)
                {
                    var modStopMatch = FindModifierOnlyMatch(ShortcutBehavior.Toggle);
                    if (modStopMatch != null && !ExactModifiersMatch(wasCtrl, wasAlt, wasShift, wasWin, modStopMatch.Gesture))
                    {
                        if (WinDown) SendMaskingKeyTap();
                        toggleChordStopArmed = true;
                        otherKeyDuringChord = false;
                        bareCtrlPressed = false;
                        return false;
                    }
                }
                else if (isUp && toggleChordStopArmed && !CtrlDown && !AltDown && !ShiftDown && !WinDown)
                {
                    bool validStop = !otherKeyDuringChord;
                    toggleChordStopArmed = false;
                    otherKeyDuringChord = false;
                    if (validStop)
                    {
                        ResetGestureState();
                        Dispatch(() => ShortcutStopRequested?.Invoke());
                    }
                    return false;
                }

                if (EnableDoubleTapCtrl && isCtrlKey
                    && (activeToggleBinding == null || activeToggleBinding.Id == "dictate_toggle_double_ctrl"))
                {
                    HandleBareCtrlDoubleTap(isDown, wasCtrl, now, foregroundOverride, finishRecording: true);
                }
            }
            return false;
        }

        // 5. Idle state: detect non-modifier bindings, modifier-only bindings, or bare Ctrl
        if (!isModifierKey)
        {
            if (isDown)
            {
                otherKeyDuringCtrl = true;
                otherKeyDuringChord = true;
                HideCtrlPreview();

                if (isFirstPress)
                {
                    var match = FindNonModifierMatch(vk);
                    if (match != null)
                    {
                        if (WinDown) SendMaskingKeyTap();
                        bareCtrlPressed = false;
                        lastBareCtrlTapTick = 0;
                        swallowedVk = vk;
                        IntPtr fg = foregroundOverride != IntPtr.Zero ? foregroundOverride : GetForegroundWindow();

                        if (match.Behavior == ShortcutBehavior.Hold)
                        {
                            activeHoldBinding = match;
                            otherKeyDuringChord = false;
                            Dispatch(() => ShortcutHoldStarted?.Invoke(match, fg));
                        }
                        else if (match.Behavior == ShortcutBehavior.Toggle)
                        {
                            activeToggleBinding = match;
                            Dispatch(() => ShortcutToggleTriggered?.Invoke(match, fg));
                        }
                        else
                        {
                            Dispatch(() => ShortcutInstantTriggered?.Invoke(match, fg));
                        }
                        return true;
                    }
                }
            }
            return false;
        }

        // Modifier-only key transitions while idle
        if (isDown && pressedNonModifiers.Count == 0)
        {
            var modMatch = FindModifierOnlyMatch();
            if (modMatch != null && !ExactModifiersMatch(wasCtrl, wasAlt, wasShift, wasWin, modMatch.Gesture))
            {
                if (WinDown) SendMaskingKeyTap();
                bareCtrlPressed = false;
                otherKeyDuringCtrl = true;
                HideCtrlPreview();
                IntPtr fg = foregroundOverride != IntPtr.Zero ? foregroundOverride : GetForegroundWindow();

                if (modMatch.Behavior == ShortcutBehavior.Hold)
                {
                    activeHoldBinding = modMatch;
                    holdStartedTick = now;
                    otherKeyDuringChord = false;
                    pendingModifierTapBinding = null;
                    Dispatch(() => ShortcutHoldStarted?.Invoke(modMatch, fg));
                }
                else
                {
                    pendingModifierTapBinding = modMatch;
                    pendingModifierTapFg = fg;
                    pendingModifierTapTick = now;
                    otherKeyDuringChord = false;
                }
                return false;
            }
        }
        else if (isUp && pendingModifierTapBinding != null && !CtrlDown && !AltDown && !ShiftDown && !WinDown)
        {
            var pending = pendingModifierTapBinding;
            IntPtr fg = pendingModifierTapFg;
            bool validTap = !otherKeyDuringChord && (now - pendingModifierTapTick) <= ModifierTapMaxMs;
            pendingModifierTapBinding = null;
            otherKeyDuringChord = false;
            if (validTap)
            {
                if (pending.Behavior == ShortcutBehavior.Toggle)
                {
                    activeToggleBinding = pending;
                    Dispatch(() => ShortcutToggleTriggered?.Invoke(pending, fg));
                }
                else
                {
                    Dispatch(() => ShortcutInstantTriggered?.Invoke(pending, fg));
                }
            }
            return false;
        }

        if (AltDown || ShiftDown || WinDown)
        {
            bareCtrlPressed = false;
            otherKeyDuringCtrl = true;
            HideCtrlPreview();
            return false;
        }

        if (isCtrlKey)
        {
            HandleBareCtrlDoubleTap(isDown, wasCtrl, now, foregroundOverride, finishRecording: false);
        }

        return false;
    }

    private bool ProcessCaptureKey(int vk, bool isDown, bool isModifierKey, bool isFirstPress)
    {
        if (isDown && vk == VkEscape)
        {
            var cancel = captureOnCancelled;
            ClearCaptureState();
            swallowedVk = VkEscape;
            if (cancel != null) Dispatch(() => cancel());
            return true;
        }

        if (!isModifierKey && isDown && isFirstPress)
        {
            int modCount = (CtrlDown ? 1 : 0) + (AltDown ? 1 : 0) + (ShiftDown ? 1 : 0) + (WinDown ? 1 : 0);
            if (modCount > 0 || ParsedGesture.IsStandaloneCaptureKey(vk))
            {
                if (WinDown) SendMaskingKeyTap();
                string formatted = new ParsedGesture(CtrlDown, AltDown, ShiftDown, WinDown, vk).ToString();
                var cb = captureOnCaptured;
                ClearCaptureState();
                swallowedVk = vk;
                Dispatch(() => cb?.Invoke(formatted));
                return true;
            }
            return false;
        }

        if (isModifierKey)
        {
            if (isDown && pressedNonModifiers.Count == 0)
            {
                int modCount = (CtrlDown ? 1 : 0) + (AltDown ? 1 : 0) + (ShiftDown ? 1 : 0) + (WinDown ? 1 : 0);
                if (modCount >= 2)
                {
                    if (WinDown) SendMaskingKeyTap();
                    captureHasPeakModifiers = true;
                    capturePeakGesture = new ParsedGesture(CtrlDown, AltDown, ShiftDown, WinDown, 0);
                }
            }
            else if (!isDown && captureHasPeakModifiers && !CtrlDown && !AltDown && !ShiftDown && !WinDown)
            {
                string formatted = capturePeakGesture.ToString();
                var cb = captureOnCaptured;
                ClearCaptureState();
                Dispatch(() => cb?.Invoke(formatted));
            }
        }

        return false;
    }

    private void HandleBareCtrlDoubleTap(bool isDown, bool wasCtrl, long now, IntPtr foregroundOverride, bool finishRecording)
    {
        if (isDown && !wasCtrl && !AltDown && !ShiftDown && !WinDown)
        {
            bareCtrlPressed = true;
            otherKeyDuringCtrl = false;
            ctrlDownTick = now;
            if (!finishRecording && EnableCtrlHoldPreview)
            {
                Dispatch(() =>
                {
                    ctrlPreviewTimer.Stop();
                    ctrlPreviewTimer.Start();
                });
            }
        }
        else if (!isDown && !CtrlDown)
        {
            HideCtrlPreview();

            if (bareCtrlPressed && !otherKeyDuringCtrl && !AltDown && !ShiftDown && !WinDown && (now - ctrlDownTick) < 300)
            {
                if (EnableDoubleTapCtrl && lastBareCtrlTapTick > 0 && (now - lastBareCtrlTapTick) <= DoubleTapThresholdMs)
                {
                    lastBareCtrlTapTick = 0;
                    if (finishRecording)
                    {
                        Dispatch(() => ShortcutStopRequested?.Invoke());
                    }
                    else
                    {
                        IntPtr fg = foregroundOverride != IntPtr.Zero ? foregroundOverride : GetForegroundWindow();
                        var fallbackToggle = FindFirstBindingByTool("dictate", ShortcutBehavior.Toggle)
                            ?? new ShortcutBinding
                            {
                                Id = "dictate_toggle_double_ctrl",
                                Label = "הכתבה חופשית",
                                GestureText = "Ctrl x2",
                                Behavior = ShortcutBehavior.Toggle,
                                Enabled = true,
                                ToolKind = "dictate",
                            };
                        activeToggleBinding = fallbackToggle;
                        Dispatch(() => ShortcutToggleTriggered?.Invoke(fallbackToggle, fg));
                    }
                }
                else
                {
                    lastBareCtrlTapTick = now;
                }
            }
            else
            {
                lastBareCtrlTapTick = 0;
            }

            bareCtrlPressed = false;
            otherKeyDuringCtrl = false;
        }
    }

    private ShortcutBinding FindNonModifierMatch(int vk)
    {
        foreach (var b in activeBindings)
        {
            if (!b.Enabled || b.Gesture.IsModifierOnly || b.Gesture.PrimaryVk != vk) continue;
            if (ExactModifiersMatch(CtrlDown, AltDown, ShiftDown, WinDown, b.Gesture))
                return b;
        }
        return null;
    }

    private ShortcutBinding FindActiveToggleFinishMatch(int vk)
    {
        if (activeToggleBinding != null
            && !activeToggleBinding.Gesture.IsModifierOnly
            && activeToggleBinding.Gesture.PrimaryVk == vk
            && ExactModifiersMatch(CtrlDown, AltDown, ShiftDown, WinDown, activeToggleBinding.Gesture))
        {
            return activeToggleBinding;
        }

        foreach (var b in activeBindings)
        {
            if (!b.Enabled || b.Behavior != ShortcutBehavior.Toggle || b.Gesture.IsModifierOnly || b.Gesture.PrimaryVk != vk)
                continue;
            if (ExactModifiersMatch(CtrlDown, AltDown, ShiftDown, WinDown, b.Gesture))
                return b;
        }
        return null;
    }

    private ShortcutBinding FindModifierOnlyMatch(ShortcutBehavior? requiredBehavior = null)
    {
        foreach (var b in activeBindings)
        {
            if (!b.Enabled || !b.Gesture.IsModifierOnly) continue;
            if (requiredBehavior.HasValue && b.Behavior != requiredBehavior.Value) continue;
            if (ExactModifiersMatch(CtrlDown, AltDown, ShiftDown, WinDown, b.Gesture))
                return b;
        }
        return null;
    }

    private ShortcutBinding FindFirstBindingByTool(string toolKind, ShortcutBehavior behavior)
    {
        foreach (var b in activeBindings)
        {
            if (b.Enabled && b.ToolKind == toolKind && b.Behavior == behavior)
                return b;
        }
        return null;
    }

    private static bool ExactModifiersMatch(bool ctrl, bool alt, bool shift, bool win, ParsedGesture gesture) =>
        ctrl == gesture.Ctrl && alt == gesture.Alt && shift == gesture.Shift && win == gesture.Win;

    private bool HasRequiredModifiers(ParsedGesture gesture) =>
        (!gesture.Ctrl || CtrlDown)
        && (!gesture.Alt || AltDown)
        && (!gesture.Shift || ShiftDown)
        && (!gesture.Win || WinDown);

    private static bool IsCtrlVk(int vk) => vk == VkControl || vk == VkLControl || vk == VkRControl;
    private static bool IsAltVk(int vk) => vk == VkMenu || vk == VkLMenu || vk == VkRMenu;
    private static bool IsShiftVk(int vk) => vk == VkShift || vk == VkLShift || vk == VkRShift;
    private static bool IsWinVk(int vk) => vk == VkLWin || vk == VkRWin;

    private static bool IsIgnorableAuxiliaryKey(int vk) =>
        (vk >= 0xA6 && vk <= 0xB7) // Browser, Volume, Media, App-Launch keys
        || vk == 0x14              // CapsLock
        || vk == 0x90              // NumLock
        || vk == 0xE5              // IME ProcessKey
        || vk == 0xFF;             // OEM / Fn pulse

    private void ReconcileAsyncModifierState()
    {
        lCtrlDown = IsKeyPhysicallyDown(VkLControl);
        rCtrlDown = IsKeyPhysicallyDown(VkRControl);
        genericCtrlDown = false;
        lAltDown = IsKeyPhysicallyDown(VkLMenu);
        rAltDown = IsKeyPhysicallyDown(VkRMenu);
        genericAltDown = false;
        lShiftDown = IsKeyPhysicallyDown(VkLShift);
        rShiftDown = IsKeyPhysicallyDown(VkRShift);
        genericShiftDown = false;
        lWinDown = IsKeyPhysicallyDown(VkLWin);
        rWinDown = IsKeyPhysicallyDown(VkRWin);
        if (pressedNonModifiers.Count > 0)
        {
            pressedNonModifiers.RemoveWhere(k => !IsKeyPhysicallyDown(k));
        }
    }

    private static bool IsKeyPhysicallyDown(int vk) => (GetAsyncKeyState(vk) & 0x8000) != 0;

    private void ClearCaptureState()
    {
        captureOnCaptured = null;
        captureOnCancelled = null;
        captureHasPeakModifiers = false;
        capturePeakGesture = default;
    }

    private void HideCtrlPreview()
    {
        if (EnableCtrlHoldPreview)
        {
            Dispatch(() => ctrlPreviewTimer.Stop());
        }
        if (ctrlPreviewShown)
        {
            ctrlPreviewShown = false;
            Dispatch(() => CtrlPreviewChanged?.Invoke(false));
        }
    }

    private void ResetGestureState()
    {
        bareCtrlPressed = false;
        otherKeyDuringCtrl = false;
        otherKeyDuringChord = false;
        holdStartedTick = 0;
        activeHoldBinding = null;
        activeToggleBinding = null;
        pendingModifierTapBinding = null;
        toggleChordStopArmed = false;
        HideCtrlPreview();
    }

    private void Dispatch(Action action)
    {
        if (dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished) return;
        dispatcher.BeginInvoke(action);
    }

    private static void SendMaskingKeyTap()
    {
        var info = new UIntPtr(MaskingExtraInfo);
        keybd_event(VkMasking, 0, 0, info);
        keybd_event(VkMasking, 0, 2, info);
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        try { Dispatch(() => ctrlPreviewTimer.Stop()); } catch { }
        uint tid = hookThreadId;
        if (tid != 0)
        {
            try { PostThreadMessage(tid, 0x0012 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero); } catch { }
            try { hookThread?.Join(500); } catch { }
        }
        IntPtr h = hookHandle;
        hookHandle = IntPtr.Zero;
        if (h != IntPtr.Zero)
        {
            try { UnhookWindowsHookEx(h); } catch { }
        }
    }

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct KbdLlHookStruct
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeHookMsg
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
    }

    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern int GetMessage(out NativeHookMsg lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")] private static extern bool PeekMessage(out NativeHookMsg lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);
    [DllImport("user32.dll")] private static extern bool TranslateMessage(ref NativeHookMsg lpMsg);
    [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref NativeHookMsg lpMsg);
    [DllImport("user32.dll")] private static extern bool PostThreadMessage(uint idThread, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string lpModuleName);
    [DllImport("user32.dll")] private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
}
