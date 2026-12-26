using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using Forms = System.Windows.Forms;

namespace TypeBridge.Desktop;

public enum FloatingBarState
{
    Collapsed,
    Preview,
    Recording,
    Processing,
    Feedback,
}

public sealed class FloatingBarWindow : Window
{
    private const int GwlExStyle = -20;
    private const int WsExToolWindow = 0x00000080;
    private const int WsExNoActivate = 0x08000000;
    private const int WsExTopMost = 0x00000008;
    private const int WmMouseActivate = 0x0021;
    private const int MaNoActivate = 3;

    private static readonly SolidColorBrush CapsuleBackground = Brush("#151515");
    private static readonly SolidColorBrush CapsuleBorder = Brush("#484848");
    private static readonly SolidColorBrush PaperText = Brush("#FAFAFA");
    private static readonly SolidColorBrush MutedLight = Brush("#B8B8B8");
    private static readonly SolidColorBrush DimBarBrush = Brush("#515151");
    private static readonly SolidColorBrush ActiveBarBrush = Brush("#FFFFFF");
    private static readonly SolidColorBrush ButtonFill = Brush("#454545");
    private static readonly SolidColorBrush Indicator = Brush("#D2D2D2");
    private static readonly SolidColorBrush RecordingIndicator = Brush("#FFFFFF");
    private static readonly SolidColorBrush WarningIndicator = Brush("#BCBCBC");
    private static readonly SolidColorBrush ProblemIndicator = Brush("#E6E6E6");
    private static readonly SolidColorBrush SecondaryButtonBg = Brush("#282828");

    private readonly Border shell;
    private readonly Grid contentGrid;
    private readonly Grid collapsedPanel;
    private readonly Grid previewPanel;
    private readonly Grid recordingPanel;
    private readonly Button nextRecordingButton;
    private readonly Border queueStatus;
    private int pendingRecordings;
    private string processingMessage = "מתמלל הקלטה…";
    private readonly Grid feedbackPanel;

    private readonly Rectangle idleHandle;
    private readonly Rectangle[] waveformBars = new Rectangle[DesktopAudioRecorder.BarCount];
    private readonly TextBlock timerText;
    private readonly TextBlock livePreviewText;
    private readonly TextBlock recordingModeText;
    private readonly TextBlock recordingEngineText;
    private readonly TextBlock previewTitleText;
    private readonly TextBlock processingText;
    private readonly Path feedbackIcon;
    private readonly TextBlock feedbackText;
    private readonly Button retryButton;
    private readonly DispatcherTimer autoCollapseTimer;
    private readonly Forms.ContextMenuStrip contextMenu;
    private readonly Forms.ToolStripMenuItem menuActionItem;
    private readonly Forms.ToolStripMenuItem menuSwitchLocalItem;
    private readonly Forms.ToolStripMenuItem menuVoiceActivationItem;
    private readonly Forms.ToolStripMenuItem menuModePillItem;
    private readonly Forms.ToolStripMenuItem menuModeTalkingItem;
    private readonly Forms.ToolStripMenuItem menuModeHiddenItem;

    private FloatingBarState currentState = FloatingBarState.Collapsed;
    private string displayMode = "pill";
    private bool forceShowActiveSession;
    private bool hoverExpanded;
    private bool hasVoiceDetected;
    private string currentIdlePrompt = "שחרר Ctrl+Win להדבקה";
    private string currentVoicePrompt = "מזהה דיבור · שחרר להדבקה";

    public FloatingBarState CurrentState => currentState;
    public string DisplayMode => displayMode;

    public bool VoiceActivationChecked { get; set; } = true;
    public string VoiceActivationLabel { get; set; } = "הפעלה קולית (\"Bridgy\" / \"that's it\")";
    public bool RemoteTargetActive { get; set; }
    public string RemoteTargetLabel { get; set; } = "";

    public event Action StartRecordingRequested;
    public event Action StopRecordingRequested;
    public event Action CancelRecordingRequested;
    public event Action RetryLastRequested;
    public event Action LensRequested;
    public event Action OpenMainWindowRequested;
    public event Action<string> DisplayModeChangeRequested;
    public event Action ToggleVoiceActivationRequested;
    public event Action SwitchToLocalPasteRequested;

    public FloatingBarWindow()
    {
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        Topmost = true;
        ShowInTaskbar = false;
        ShowActivated = false;
        ResizeMode = ResizeMode.NoResize;
        SizeToContent = SizeToContent.Manual;
        FlowDirection = FlowDirection.RightToLeft;
        Width = 42;
        Height = 10;

        shell = new Border
        {
            Background = CapsuleBackground,
            BorderBrush = CapsuleBorder,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(5),
            Padding = new Thickness(0),
            Opacity = 0.84,
            SnapsToDevicePixels = true,
            Cursor = Cursors.Hand,
            ToolTip = "לחץ להכתבה · לחצן ימני להסתרה",
        };

        contentGrid = new Grid();

        // 1. Collapsed handle
        collapsedPanel = new Grid
        {
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        idleHandle = new Rectangle
        {
            Width = 19,
            Height = 1.5,
            RadiusX = 1,
            RadiusY = 1,
            Fill = Indicator,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        collapsedPanel.Children.Add(idleHandle);

        // 2. Preview / Ctrl-held / Hover state
        previewPanel = new Grid { Visibility = Visibility.Collapsed };
        previewPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        previewPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        previewPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var microphone = new Border
        {
            Width = 26, Height = 26, CornerRadius = new CornerRadius(13),
            Background = PaperText, Margin = new Thickness(0, 0, 8, 0),
            Child = Glyph("M8,6a4,4 0 0 1 8,0v5a4,4 0 0 1 -8,0Z M4.5,11a7.5,7.5 0 0 0 15,0 M12,19v3 M9,22h6", CapsuleBackground, 15),
        };
        previewTitleText = new TextBlock
        {
            Text = "החזק Ctrl+Win או לחץ Ctrl+Alt+Space להכתבה",
            Foreground = PaperText,
            FontSize = 12,
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Margin = new Thickness(4, 0, 8, 0),
        };
        var previewActions = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var lensBtn = MakePillButton("עדשת מסך", ButtonFill, PaperText,
            "M3,8V5Q3,3 5,3H8 M16,3H19Q21,3 21,5V8 M21,16V19Q21,21 19,21H16 M8,21H5Q3,21 3,19V16 M7,11A4,4 0 1 1 15,11A4,4 0 1 1 7,11 M14,14L17,17");
        lensBtn.Margin = new Thickness(0, 0, 5, 0);
        lensBtn.Click += (_, e) =>
        {
            e.Handled = true;
            LensRequested?.Invoke();
        };
        var openWindowBtn = MakePillButton("פתח חלון", SecondaryButtonBg, PaperText);
        openWindowBtn.Click += (_, e) =>
        {
            e.Handled = true;
            OpenMainWindowRequested?.Invoke();
        };
        previewActions.Children.Add(lensBtn);
        previewActions.Children.Add(openWindowBtn);
        Grid.SetColumn(microphone, 0);
        Grid.SetColumn(previewTitleText, 1);
        Grid.SetColumn(previewActions, 2);
        previewPanel.Children.Add(microphone);
        previewPanel.Children.Add(previewTitleText);
        previewPanel.Children.Add(previewActions);

        // 3. Recording state with live 14-bar voice waveform line
        recordingPanel = new Grid { Visibility = Visibility.Collapsed };
        recordingPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        recordingPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        recordingPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var leftRec = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(2, 0, 8, 0),
        };
        leftRec.Children.Add(new Ellipse
        {
            Width = 9,
            Height = 9,
            Fill = RecordingIndicator,
            Margin = new Thickness(0, 0, 6, 0),
            VerticalAlignment = VerticalAlignment.Center,
        });
        timerText = new TextBlock
        {
            Text = "0:00",
            Foreground = PaperText,
            FontSize = 12,
            FontWeight = FontWeights.SemiBold,
            FlowDirection = FlowDirection.LeftToRight,
            VerticalAlignment = VerticalAlignment.Center,
        };
        leftRec.Children.Add(timerText);

        var centerRec = new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Center,
        };
        livePreviewText = new TextBlock
        {
            Text = "",
            Foreground = PaperText,
            FontSize = 12,
            FontWeight = FontWeights.Medium,
            TextAlignment = TextAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxWidth = 395,
            Margin = new Thickness(0, 0, 0, 2),
            Visibility = Visibility.Collapsed,
        };
        var waveContainer = new Grid
        {
            Height = 26,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var barsPanel = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            FlowDirection = FlowDirection.LeftToRight,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        for (int i = 0; i < waveformBars.Length; i++)
        {
            var bar = new Rectangle
            {
                Width = 3,
                Height = 3,
                RadiusX = 1.5,
                RadiusY = 1.5,
                Fill = DimBarBrush,
                Margin = new Thickness(1.5, 0, 1.5, 0),
                VerticalAlignment = VerticalAlignment.Center,
            };
            waveformBars[i] = bar;
            barsPanel.Children.Add(bar);
        }
        waveContainer.Children.Add(barsPanel);

        var labelsRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 1, 0, 0),
        };
        recordingModeText = new TextBlock
        {
            Text = "שחרר להדבקה",
            Foreground = MutedLight,
            FontSize = 10.5,
            VerticalAlignment = VerticalAlignment.Center,
        };
        recordingEngineText = new TextBlock
        {
            Text = "· Scribe v3",
            Foreground = Indicator,
            FontSize = 10.5,
            Margin = new Thickness(4, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        labelsRow.Children.Add(recordingModeText);
        labelsRow.Children.Add(recordingEngineText);
        centerRec.Children.Add(livePreviewText);
        centerRec.Children.Add(waveContainer);
        centerRec.Children.Add(labelsRow);

        var rightRec = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(8, 0, 0, 0),
        };
        var cancelBtn = MakePillButton("ביטול", SecondaryButtonBg, PaperText, "M6,6L18,18 M18,6L6,18");
        cancelBtn.Margin = new Thickness(0, 0, 5, 0);
        cancelBtn.Click += (_, e) =>
        {
            e.Handled = true;
            CancelRecordingRequested?.Invoke();
        };
        var stopBtn = MakePillButton("סיום", PaperText, CapsuleBackground, "M6,6H18V18H6Z", filled: true);
        stopBtn.Click += (_, e) =>
        {
            e.Handled = true;
            StopRecordingRequested?.Invoke();
        };
        rightRec.Children.Add(cancelBtn);
        rightRec.Children.Add(stopBtn);

        Grid.SetColumn(leftRec, 0);
        Grid.SetColumn(centerRec, 1);
        Grid.SetColumn(rightRec, 2);
        recordingPanel.Children.Add(leftRec);
        recordingPanel.Children.Add(centerRec);
        recordingPanel.Children.Add(rightRec);

        // 4. Processing state
        var processingPanel = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var wave = Glyph("M3,10V14 M7,6V18 M11,2V22 M15,7V17 M19,5V19 M23,10V14", PaperText, 18);
        wave.Margin = new Thickness(0, 0, 9, 0);
        processingPanel.Children.Add(wave);
        processingText = new TextBlock
        {
            Text = "מתמלל הקלטה…",
            Foreground = PaperText,
            FontSize = 12.5,
            FontWeight = FontWeights.Medium,
            VerticalAlignment = VerticalAlignment.Center,
        };
        processingPanel.Children.Add(processingText);

        // 5. Feedback / Result / Retry state
        feedbackPanel = new Grid { Visibility = Visibility.Collapsed };
        feedbackPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        feedbackPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        feedbackPanel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        feedbackIcon = Glyph(CheckMark, PaperText, 18);
        feedbackIcon.Margin = new Thickness(0, 0, 8, 0);
        feedbackText = new TextBlock
        {
            Text = "הודבק בחלון הפעיל",
            Foreground = PaperText,
            FontSize = 12,
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
        };
        retryButton = MakePillButton("נסה שוב", ButtonFill, PaperText);
        retryButton.Margin = new Thickness(8, 0, 0, 0);
        retryButton.Visibility = Visibility.Collapsed;
        retryButton.Click += (_, e) =>
        {
            e.Handled = true;
            RetryLastRequested?.Invoke();
        };
        Grid.SetColumn(feedbackIcon, 0);
        Grid.SetColumn(feedbackText, 1);
        Grid.SetColumn(retryButton, 2);
        feedbackPanel.Children.Add(feedbackIcon);
        feedbackPanel.Children.Add(feedbackText);
        feedbackPanel.Children.Add(retryButton);

        contentGrid.Children.Add(collapsedPanel);
        contentGrid.Children.Add(previewPanel);
        contentGrid.Children.Add(recordingPanel);
        nextRecordingButton = MakePillButton("+ הקלטה נוספת", ButtonFill, PaperText);
        nextRecordingButton.HorizontalAlignment = HorizontalAlignment.Center;
        nextRecordingButton.Visibility = Visibility.Collapsed;
        nextRecordingButton.Click += (_, e) =>
        {
            e.Handled = true;
            StartRecordingRequested?.Invoke();
        };
        contentGrid.Children.Add(nextRecordingButton);
        contentGrid.Children.Add(feedbackPanel);

        shell.Child = contentGrid;
        queueStatus = new Border
        {
            Background = CapsuleBackground,
            BorderBrush = CapsuleBorder,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(16),
            Height = 32,
            Margin = new Thickness(0, 4, 0, 0),
            Child = processingPanel,
            Visibility = Visibility.Collapsed,
        };
        var stack = new Grid();
        stack.RowDefinitions.Add(new RowDefinition());
        stack.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        Grid.SetRow(queueStatus, 1);
        stack.Children.Add(shell);
        stack.Children.Add(queueStatus);
        Content = stack;

        autoCollapseTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1100) };
        autoCollapseTimer.Tick += (_, _) =>
        {
            autoCollapseTimer.Stop();
            if (currentState == FloatingBarState.Feedback)
            {
                if (pendingRecordings > 0) ShowProcessing(processingMessage);
                else CollapseToIdle();
            }
        };

        contextMenu = new Forms.ContextMenuStrip { RightToLeft = Forms.RightToLeft.Yes, Renderer = new Forms.ToolStripProfessionalRenderer(new TrayStatusController.MenuPalette()) };
        menuActionItem = new Forms.ToolStripMenuItem("התחל הכתבה כעת", null, (_, _) =>
        {
            if (currentState == FloatingBarState.Recording) StopRecordingRequested?.Invoke();
            else StartRecordingRequested?.Invoke();
        });
        menuSwitchLocalItem = new Forms.ToolStripMenuItem("החזר יעד הדבקה למחשב זה (מקומי)", null, (_, _) =>
        {
            SwitchToLocalPasteRequested?.Invoke();
        }) { Visible = false };
        menuVoiceActivationItem = new Forms.ToolStripMenuItem(VoiceActivationLabel, null, (_, _) =>
        {
            ToggleVoiceActivationRequested?.Invoke();
        });
        menuModePillItem = new Forms.ToolStripMenuItem("קפסולה זעירה במנוחה", null, (_, _) => DisplayModeChangeRequested?.Invoke("pill"));
        menuModeTalkingItem = new Forms.ToolStripMenuItem("הצג רק בזמן דיבור (הסתר במנוחה)", null, (_, _) => DisplayModeChangeRequested?.Invoke("talking_only"));
        menuModeHiddenItem = new Forms.ToolStripMenuItem("הסתר סרגל צף תמיד", null, (_, _) => DisplayModeChangeRequested?.Invoke("hidden"));
        contextMenu.Items.Add(menuActionItem);
        contextMenu.Items.Add(menuSwitchLocalItem);
        contextMenu.Items.Add(menuVoiceActivationItem);
        contextMenu.Items.Add(new Forms.ToolStripSeparator());
        contextMenu.Items.Add(menuModePillItem);
        contextMenu.Items.Add(menuModeTalkingItem);
        contextMenu.Items.Add(menuModeHiddenItem);
        contextMenu.Items.Add(new Forms.ToolStripSeparator());
        contextMenu.Items.Add("פתיחת TypeBridge", null, (_, _) => OpenMainWindowRequested?.Invoke());

        shell.MouseEnter += (_, _) =>
        {
            hoverExpanded = true;
            if (currentState == FloatingBarState.Collapsed)
            {
                shell.Opacity = 1.0;
                shell.BorderBrush = Indicator;
            }
        };
        shell.MouseLeave += (_, _) =>
        {
            hoverExpanded = false;
            if (currentState == FloatingBarState.Collapsed)
            {
                shell.Opacity = 0.84;
                shell.BorderBrush = CapsuleBorder;
            }
        };
        shell.MouseLeftButtonUp += (_, _) =>
        {
            if (currentState == FloatingBarState.Collapsed || currentState == FloatingBarState.Preview)
                StartRecordingRequested?.Invoke();
        };
        shell.MouseRightButtonUp += (_, e) =>
        {
            e.Handled = true;
            menuActionItem.Text = currentState == FloatingBarState.Recording ? "סיום ותמלול" : "התחל הכתבה כעת";
            menuSwitchLocalItem.Visible = RemoteTargetActive;
            menuSwitchLocalItem.Text = string.IsNullOrWhiteSpace(RemoteTargetLabel)
                ? "החזר יעד הדבקה למחשב זה (מקומי)"
                : $"החזר להדבקה במחשב זה (כעת: {RemoteTargetLabel})";
            menuVoiceActivationItem.Text = VoiceActivationLabel;
            menuVoiceActivationItem.Checked = VoiceActivationChecked;
            menuModePillItem.Checked = displayMode == "pill";
            menuModeTalkingItem.Checked = displayMode == "talking_only";
            menuModeHiddenItem.Checked = displayMode == "hidden";
            contextMenu.Show(Forms.Control.MousePosition);
        };

        Loaded += (_, _) => PositionAtBottomCenter();
        Closed += (_, _) => contextMenu.Dispose();
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        IntPtr hwnd = new WindowInteropHelper(this).Handle;
        int exStyle = GetWindowLong(hwnd, GwlExStyle);
        SetWindowLong(hwnd, GwlExStyle, exStyle | WsExToolWindow | WsExNoActivate | WsExTopMost);
        var source = HwndSource.FromHwnd(hwnd);
        source?.AddHook(WndProc);
        PositionAtBottomCenter();
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WmMouseActivate)
        {
            handled = true;
            return new IntPtr(MaNoActivate);
        }
        return IntPtr.Zero;
    }

    public void SetCtrlPreview(bool active)
    {
        if (!active && currentState == FloatingBarState.Preview)
            CollapseToIdle();
    }

    public void SetDisplayMode(string mode, bool activeSessionNow = false)
    {
        string normalized = (mode ?? "").Trim().ToLowerInvariant();
        if (normalized is not ("pill" or "talking_only" or "hidden")) normalized = "pill";
        displayMode = normalized;

        if (!activeSessionNow) forceShowActiveSession = false;

        if (displayMode == "hidden" && !(activeSessionNow && forceShowActiveSession))
        {
            autoCollapseTimer.Stop();
            if (IsVisible) Hide();
            return;
        }

        if (displayMode == "talking_only")
        {
            bool inActiveVisual = activeSessionNow
                || currentState is FloatingBarState.Recording or FloatingBarState.Processing or FloatingBarState.Feedback;
            if (inActiveVisual)
            {
                if (!IsVisible) Show();
            }
            else
            {
                ApplyState(FloatingBarState.Collapsed);
                if (IsVisible) Hide();
            }
            return;
        }

        if (!IsVisible) Show();
        if (!activeSessionNow && currentState == FloatingBarState.Preview)
        {
            ApplyState(FloatingBarState.Collapsed);
        }
    }

    public void SetHealthIndicator(TrayVisualState state, string tooltip)
    {
        idleHandle.Fill = state switch
        {
            TrayVisualState.Problem => ProblemIndicator,
            TrayVisualState.Paused => WarningIndicator,
            TrayVisualState.Recording => RecordingIndicator,
            _ => Indicator,
        };
        shell.ToolTip = string.IsNullOrWhiteSpace(tooltip)
            ? "לחץ להכתבה · לחצן ימני להסתרה"
            : tooltip + " · לחץ להכתבה | ימני להסתרה";
    }

    public void UpdateShortcutHints(string holdGesture, string toggleGesture)
    {
        bool hasHold = !string.IsNullOrWhiteSpace(holdGesture);
        bool hasToggle = !string.IsNullOrWhiteSpace(toggleGesture);
        if (hasHold && hasToggle)
            previewTitleText.Text = $"החזק {holdGesture} או לחץ {toggleGesture} להכתבה";
        else if (hasToggle)
            previewTitleText.Text = $"לחץ {toggleGesture} להפעלה וסיום הכתבה";
        else if (hasHold)
            previewTitleText.Text = $"החזק {holdGesture} להקלטה או לחץ להכתבה";
        else
            previewTitleText.Text = "לחץ להכתבה מהירה בכל חלון";
    }

    public void ShowRecording(bool handsFree, string engineSummary, string idlePrompt = null, string voicePrompt = null, bool forceVisible = false)
    {
        autoCollapseTimer.Stop();
        forceShowActiveSession = forceVisible;
        hasVoiceDetected = false;
        timerText.Text = "0:00";
        currentIdlePrompt = !string.IsNullOrWhiteSpace(idlePrompt)
            ? idlePrompt
            : (handsFree ? "הקלטה חופשית · לחץ שוב לסיום" : "שחרר להדבקה");
        currentVoicePrompt = !string.IsNullOrWhiteSpace(voicePrompt)
            ? voicePrompt
            : (handsFree ? "מזהה דיבור · לחץ שוב לסיום" : "מזהה דיבור · שחרר להדבקה");
        recordingModeText.Text = currentIdlePrompt;
        recordingEngineText.Text = string.IsNullOrWhiteSpace(engineSummary) ? "" : "· " + engineSummary;
        livePreviewText.Text = "";
        livePreviewText.Visibility = Visibility.Collapsed;
        ResetWaveformBars();
        ApplyState(FloatingBarState.Recording);
        EnsureVisibilityForActiveState();
    }

    public void UpdateLivePreview(string previewText)
    {
        string clean = (previewText ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        if (string.IsNullOrWhiteSpace(clean))
        {
            bool wasVisible = livePreviewText.Visibility == Visibility.Visible;
            livePreviewText.Text = "";
            livePreviewText.Visibility = Visibility.Collapsed;
            if (wasVisible && currentState == FloatingBarState.Recording)
            {
                ApplyState(FloatingBarState.Recording);
            }
            return;
        }

        if (clean.Length > 68)
        {
            string tail = clean.Substring(clean.Length - 64);
            int sp = tail.IndexOf(' ');
            if (sp > 0 && sp < 18) tail = tail.Substring(sp + 1);
            clean = tail.TrimStart();
        }

        livePreviewText.FlowDirection = ContainsRtlFirstLetter(clean) ? FlowDirection.RightToLeft : FlowDirection.LeftToRight;
        livePreviewText.Text = clean;
        bool becameVisible = livePreviewText.Visibility != Visibility.Visible;
        livePreviewText.Visibility = Visibility.Visible;
        if (becameVisible && currentState == FloatingBarState.Recording)
        {
            ApplyState(FloatingBarState.Recording);
        }
    }

    private static bool ContainsRtlFirstLetter(string text)
    {
        if (string.IsNullOrEmpty(text)) return true;
        foreach (char c in text)
        {
            if (c >= '\u0590' && c <= '\u08FF') return true;
            if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) return false;
        }
        return true;
    }

    public static string FormatElapsed(TimeSpan elapsed) =>
        elapsed.TotalHours >= 1.0
            ? $"{(int)elapsed.TotalHours}:{elapsed.Minutes:00}:{elapsed.Seconds:00}"
            : $"{(int)elapsed.TotalMinutes}:{elapsed.Seconds:00}";

    public void UpdateWaveform(double rms, double[] bars, TimeSpan elapsed)
    {
        timerText.Text = FormatElapsed(elapsed);
        bool activeVoice = rms >= 0.03;
        if (activeVoice) hasVoiceDetected = true;
        SolidColorBrush barFill = activeVoice ? ActiveBarBrush : DimBarBrush;
        if (bars != null)
        {
            int count = Math.Min(bars.Length, waveformBars.Length);
            for (int i = 0; i < count; i++)
            {
                waveformBars[i].Height = bars[i];
                waveformBars[i].Fill = barFill;
            }
        }
        if (hasVoiceDetected)
        {
            recordingModeText.Text = currentVoicePrompt;
        }
    }

    public void SetPendingRecordings(int count, bool recording)
    {
        pendingRecordings = count;
        if (count > 0 && !recording)
        {
            ShowProcessing(processingMessage);
            return;
        }
        if (count == 0) processingMessage = "מתמלל הקלטה…";
        if (count == 0 && currentState == FloatingBarState.Processing) CollapseToIdle();
        else ApplyState(currentState);
    }

    public void ShowProcessing(string message = "מתמלל הקלטה…", bool recording = false)
    {
        autoCollapseTimer.Stop();
        processingMessage = message;
        ApplyState(recording ? FloatingBarState.Recording : FloatingBarState.Processing);
        EnsureVisibilityForActiveState();
    }

    public void ShowFeedback(string message, bool isError = false, bool allowRetry = false)
    {
        feedbackText.Text = message;
        feedbackIcon.Data = Geometry.Parse(isError ? AttentionMark : CheckMark);
        retryButton.Visibility = allowRetry ? Visibility.Visible : Visibility.Collapsed;
        ApplyState(FloatingBarState.Feedback);
        EnsureVisibilityForActiveState();
        autoCollapseTimer.Stop();
        autoCollapseTimer.Interval = TimeSpan.FromMilliseconds(isError || allowRetry ? 3600 : 1100);
        autoCollapseTimer.Start();
    }

    public void CollapseImmediately() => CollapseToIdle();

    private void CollapseToIdle()
    {
        autoCollapseTimer.Stop();
        forceShowActiveSession = false;
        hoverExpanded = false;
        ApplyState(FloatingBarState.Collapsed);
        if (displayMode != "pill" && IsVisible) Hide();
    }

    private void EnsureVisibilityForActiveState()
    {
        if (displayMode == "hidden" && !forceShowActiveSession)
        {
            if (IsVisible) Hide();
            return;
        }
        if (!IsVisible) Show();
        PositionAtBottomCenter();
    }

    private void ApplyState(FloatingBarState state)
    {
        currentState = state;
        collapsedPanel.Visibility = state == FloatingBarState.Collapsed ? Visibility.Visible : Visibility.Collapsed;
        previewPanel.Visibility = state == FloatingBarState.Preview ? Visibility.Visible : Visibility.Collapsed;
        recordingPanel.Visibility = state == FloatingBarState.Recording ? Visibility.Visible : Visibility.Collapsed;
        nextRecordingButton.Visibility = state == FloatingBarState.Processing ? Visibility.Visible : Visibility.Collapsed;
        bool showQueue = state == FloatingBarState.Processing || (state == FloatingBarState.Recording && pendingRecordings > 0);
        queueStatus.Visibility = showQueue ? Visibility.Visible : Visibility.Collapsed;
        processingText.Text = pendingRecordings > 1
            ? $"{processingMessage} · בהמתנה: {pendingRecordings - 1}" : processingMessage;
        feedbackPanel.Visibility = state == FloatingBarState.Feedback ? Visibility.Visible : Visibility.Collapsed;

        switch (state)
        {
            case FloatingBarState.Collapsed:
                Width = 42;
                Height = 10;
                shell.CornerRadius = new CornerRadius(5);
                shell.Padding = new Thickness(0);
                shell.Opacity = hoverExpanded ? 1.0 : 0.84;
                shell.BorderBrush = hoverExpanded ? Indicator : CapsuleBorder;
                break;
            case FloatingBarState.Preview:
                Width = 540;
                Height = 40;
                shell.CornerRadius = new CornerRadius(20);
                shell.Padding = new Thickness(16, 6, 16, 6);
                shell.Opacity = 1.0;
                shell.BorderBrush = CapsuleBorder;
                break;
            case FloatingBarState.Recording:
            {
                bool hasLivePreview = livePreviewText.Visibility == Visibility.Visible && !string.IsNullOrWhiteSpace(livePreviewText.Text);
                Width = hasLivePreview ? 580 : 476;
                Height = hasLivePreview ? 74 : 54;
                shell.CornerRadius = new CornerRadius(hasLivePreview ? 22 : 27);
                shell.Padding = new Thickness(18, 6, 18, 6);
                shell.Opacity = 1.0;
                shell.BorderBrush = CapsuleBorder;
                break;
            }
            case FloatingBarState.Processing:
                Width = 290;
                Height = 42;
                shell.CornerRadius = new CornerRadius(21);
                shell.Padding = new Thickness(18, 6, 18, 6);
                shell.Opacity = 1.0;
                shell.BorderBrush = CapsuleBorder;
                break;
            case FloatingBarState.Feedback:
                Width = retryButton.Visibility == Visibility.Visible ? 390 : 320;
                Height = 42;
                shell.CornerRadius = new CornerRadius(21);
                shell.Padding = new Thickness(16, 6, 16, 6);
                shell.Opacity = 1.0;
                shell.BorderBrush = CapsuleBorder;
                break;
        }
        if (showQueue) Height += queueStatus.Height + queueStatus.Margin.Top;
        PositionAtBottomCenter();
    }

    private double lastPlacedLeft = double.NaN;
    private double lastPlacedTop = double.NaN;

    public void PositionAtBottomCenter()
    {
        IntPtr fg = GetForegroundWindow();
        Forms.Screen screen = fg != IntPtr.Zero ? Forms.Screen.FromHandle(fg) : Forms.Screen.PrimaryScreen;
        var area = screen.WorkingArea;
        double scaleX = 1.0;
        double scaleY = 1.0;
        var source = PresentationSource.FromVisual(this);
        if (source?.CompositionTarget != null)
        {
            scaleX = source.CompositionTarget.TransformToDevice.M11;
            scaleY = source.CompositionTarget.TransformToDevice.M22;
        }
        double dipLeft = area.Left / scaleX;
        double dipTop = area.Top / scaleY;
        double dipWidth = area.Width / scaleX;
        double dipHeight = area.Height / scaleY;
        double bottomOffset = currentState == FloatingBarState.Collapsed ? 8.0 : 14.0;
        double targetLeft = dipLeft + (dipWidth - Width) / 2.0;
        double targetTop = dipTop + dipHeight - Height - bottomOffset;
        if (double.IsNaN(lastPlacedLeft) || Math.Abs(targetLeft - lastPlacedLeft) > 0.5)
        {
            Left = targetLeft;
            lastPlacedLeft = targetLeft;
        }
        if (double.IsNaN(lastPlacedTop) || Math.Abs(targetTop - lastPlacedTop) > 0.5)
        {
            Top = targetTop;
            lastPlacedTop = targetTop;
        }
    }

    private void ResetWaveformBars()
    {
        for (int i = 0; i < waveformBars.Length; i++)
        {
            waveformBars[i].Height = 3.0;
            waveformBars[i].Fill = DimBarBrush;
        }
    }

    private const string Circle = "M2,12A10,10 0 1 1 22,12A10,10 0 1 1 2,12Z ";
    private const string CheckMark = Circle + "M7.5,12L10.5,15L16.5,9";
    private const string AttentionMark = Circle + "M12,6.5V13 M12,17V17.5";

    private static Path Glyph(string path, Brush color, double size) => new()
    {
        Data = Geometry.Parse(path),
        Width = size, Height = size, Stretch = Stretch.Uniform,
        Stroke = color, StrokeThickness = 1.55,
        StrokeLineJoin = PenLineJoin.Round,
        StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
        FlowDirection = FlowDirection.LeftToRight,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
        IsHitTestVisible = false,
    };

    private static Button MakePillButton(string label, Brush bg, Brush fg, string glyph = null, bool filled = false)
    {
        object content = label;
        if (glyph != null)
        {
            Path icon = Glyph(glyph, fg, filled ? 10 : 12);
            if (filled) icon.Fill = fg;
            icon.Margin = new Thickness(0, 0, 6, 0);
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            row.Children.Add(icon);
            row.Children.Add(new TextBlock { Text = label, VerticalAlignment = VerticalAlignment.Center });
            content = row;
        }
        var borderFactory = new FrameworkElementFactory(typeof(Border));
        borderFactory.SetValue(Border.BackgroundProperty, bg);
        borderFactory.SetValue(Border.CornerRadiusProperty, new CornerRadius(12));
        borderFactory.SetValue(Border.PaddingProperty, new Thickness(12, 5, 12, 5));
        var presenter = new FrameworkElementFactory(typeof(ContentPresenter));
        presenter.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        presenter.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        borderFactory.AppendChild(presenter);

        var button = new Button
        {
            Content = content,
            Foreground = fg,
            Background = bg,
            FontSize = 11.5,
            FontWeight = FontWeights.SemiBold,
            BorderThickness = new Thickness(0),
            Cursor = Cursors.Hand,
            Focusable = false,
            Template = new ControlTemplate(typeof(Button)) { VisualTree = borderFactory },
        };
        System.Windows.Automation.AutomationProperties.SetName(button, label);
        return button;
    }

    private static SolidColorBrush Brush(string hex)
    {
        var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(hex);
        brush.Freeze();
        return brush;
    }

    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
}
