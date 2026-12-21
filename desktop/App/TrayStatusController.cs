using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Threading;
using Microsoft.Win32;
using Forms = System.Windows.Forms;

namespace TypeBridge.Desktop;

public sealed class TrayStatusController : IDisposable
{
    private readonly Dispatcher dispatcher;
    private readonly BridgeService service;
    private readonly Action<bool> openMainWindow;
    private readonly Action shutdownApp;
    private readonly Dictionary<TrayVisualState, Icon> iconCache = new();
    private readonly Forms.NotifyIcon notifyIcon;
    internal sealed class MenuPalette : Forms.ProfessionalColorTable
    {
        public override Color MenuItemSelected => Color.Gainsboro;
        public override Color MenuItemBorder => Color.Gray;
        public override Color CheckBackground => Color.Silver;
        public override Color CheckSelectedBackground => Color.Silver;
        public override Color ImageMarginGradientBegin => Color.WhiteSmoke;
        public override Color ImageMarginGradientMiddle => Color.WhiteSmoke;
        public override Color ImageMarginGradientEnd => Color.WhiteSmoke;
        public override Color ToolStripDropDownBackground => Color.White;
    }

    private readonly Forms.ContextMenuStrip menu;
    private readonly Forms.ToolStripMenuItem updateMenuItem;
    private readonly Forms.ToolStripSeparator updateSeparator;
    private readonly Forms.ToolStripMenuItem statusMenuItem;
    private readonly Forms.ToolStripMenuItem dictateMenuItem;
    private readonly Forms.ToolStripMenuItem pauseMenuItem;
    private readonly Forms.ToolStripMenuItem voiceActivationMenuItem;
    private readonly Forms.ToolStripMenuItem modePillMenuItem;
    private readonly Forms.ToolStripMenuItem modeTalkingMenuItem;
    private readonly Forms.ToolStripMenuItem modeHiddenMenuItem;
    private readonly DispatcherTimer promotionTimer;

    private TrayVisualState currentVisualState = (TrayVisualState)(-1);
    private string currentTooltip = "";
    private bool disposed;

    public TrayStatusController(
        Dispatcher dispatcher,
        BridgeService service,
        Action<bool> openMainWindow,
        Action shutdownApp)
    {
        this.dispatcher = dispatcher ?? throw new ArgumentNullException(nameof(dispatcher));
        this.service = service ?? throw new ArgumentNullException(nameof(service));
        this.openMainWindow = openMainWindow;
        this.shutdownApp = shutdownApp;

        foreach (TrayVisualState state in Enum.GetValues(typeof(TrayVisualState)))
        {
            iconCache[state] = CreateStateIcon(state);
        }

        menu = new Forms.ContextMenuStrip { RightToLeft = Forms.RightToLeft.Yes, Renderer = new Forms.ToolStripProfessionalRenderer(new MenuPalette()) };
        updateMenuItem = new Forms.ToolStripMenuItem("⬇ עדכון זמין", null, async (_, _) =>
        {
            try { await this.service.InstallUpdateAsync(); }
            catch { /* The failure reason is shown in the tray status and in TypeBridge Studio. */ }
        })
        { Visible = false, Font = new Font(Forms.Control.DefaultFont, System.Drawing.FontStyle.Bold) };
        updateSeparator = new Forms.ToolStripSeparator { Visible = false };
        statusMenuItem = new Forms.ToolStripMenuItem("TypeBridge") { Enabled = false };
        dictateMenuItem = new Forms.ToolStripMenuItem("התחל הכתבה כעת", null, (_, _) =>
        {
            if (this.service.IsDictating) _ = this.service.StopAndTranscribeAsync();
            else this.service.StartDesktopRecording(handsFree: true, targetWindow: this.service.CaptureExternalTargetWindow(), pasteOnFinish: true);
        });
        pauseMenuItem = new Forms.ToolStripMenuItem("השהיית הדבקה", null, (_, _) =>
        {
            this.service.Paused = !this.service.Paused;
        });
        voiceActivationMenuItem = new Forms.ToolStripMenuItem(this.service.GetVoiceMenuLabel(), null, (_, _) =>
        {
            this.service.SetVoiceActivationEnabled(!this.service.Preferences.VoiceActivationEnabled);
        });

        modePillMenuItem = new Forms.ToolStripMenuItem("סרגל צף: קפסולה זעירה", null, (_, _) => this.service.SetFloatingBarMode("pill"));
        modeTalkingMenuItem = new Forms.ToolStripMenuItem("סרגל צף: רק בזמן דיבור", null, (_, _) => this.service.SetFloatingBarMode("talking_only"));
        modeHiddenMenuItem = new Forms.ToolStripMenuItem("סרגל צף: מוסתר תמיד", null, (_, _) => this.service.SetFloatingBarMode("hidden"));

        menu.Items.Add(updateMenuItem);
        menu.Items.Add(updateSeparator);
        menu.Items.Add(statusMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add(dictateMenuItem);
        menu.Items.Add(pauseMenuItem);
        menu.Items.Add(voiceActivationMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add(modePillMenuItem);
        menu.Items.Add(modeTalkingMenuItem);
        menu.Items.Add(modeHiddenMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("פתיחת TypeBridge", null, (_, _) => this.openMainWindow?.Invoke(currentVisualState == TrayVisualState.Problem));
        menu.Items.Add("יציאה", null, (_, _) => this.shutdownApp?.Invoke());

        notifyIcon = new Forms.NotifyIcon
        {
            ContextMenuStrip = menu,
            Visible = true,
        };
        notifyIcon.MouseClick += (_, e) =>
        {
            if (e.Button != Forms.MouseButtons.Left) return;
            if (this.service.IsDictating)
            {
                _ = this.service.StopAndTranscribeAsync();
            }
            else
            {
                this.openMainWindow?.Invoke(currentVisualState == TrayVisualState.Problem);
            }
        };

        this.service.Changed += OnServiceChanged;
        this.service.DictationStateChanged += OnDictationStateChanged;

        Refresh();
        PromoteTrayIconInTaskbarIfUnset();

        promotionTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1500) };
        promotionTimer.Tick += (_, _) =>
        {
            promotionTimer.Stop();
            PromoteTrayIconInTaskbarIfUnset();
            Refresh();
        };
        promotionTimer.Start();
    }

    private void OnServiceChanged()
    {
        if (disposed || dispatcher.HasShutdownStarted) return;
        dispatcher.BeginInvoke((Action)Refresh);
    }

    private void OnDictationStateChanged(bool _recording, string _status)
    {
        if (disposed || dispatcher.HasShutdownStarted) return;
        dispatcher.BeginInvoke((Action)Refresh);
    }

    public void Refresh()
    {
        if (disposed) return;
        TrayStatusSnapshot snap = service.GetTrayStatusSnapshot();
        if (currentVisualState != snap.State && iconCache.TryGetValue(snap.State, out var icon))
        {
            currentVisualState = snap.State;
            notifyIcon.Icon = icon;
        }

        string tooltip = BridgeService.ClampTooltip(AppEntry.IsPreview ? "Preview · " + snap.TooltipText : snap.TooltipText);
        if (!string.Equals(currentTooltip, tooltip, StringComparison.Ordinal))
        {
            currentTooltip = tooltip;
            notifyIcon.Text = tooltip;
        }

        statusMenuItem.Text = snap.ShortStatus;
        bool showUpdate = service.UpdateAvailable || service.UpdateInstalling;
        updateMenuItem.Visible = showUpdate;
        updateSeparator.Visible = showUpdate;
        updateMenuItem.Enabled = !service.UpdateInstalling;
        updateMenuItem.Text = service.UpdateInstalling
            ? $"⬇ מוריד עדכון… {Math.Round(service.UpdateProgress * 100)}%"
            : $"⬇ עדכון לגרסה {service.UpdateLatestVersion}";
        dictateMenuItem.Text = service.IsDictating ? "סיום ותמלול" : "התחל הכתבה כעת";
        pauseMenuItem.Text = service.Paused ? "המשך הדבקה" : "השהיית הדבקה";
        voiceActivationMenuItem.Text = service.GetVoiceMenuLabel();
        voiceActivationMenuItem.Checked = service.Preferences?.VoiceActivationEnabled ?? true;

        string barMode = service.GetEffectiveFloatingBarMode();
        modePillMenuItem.Checked = barMode == "pill";
        modeTalkingMenuItem.Checked = barMode == "talking_only";
        modeHiddenMenuItem.Checked = barMode == "hidden";
    }

    public static void PromoteTrayIconInTaskbarIfUnset()
    {
        if (AppEntry.IsPreview) return;
        try
        {
            string processPath = Environment.ProcessPath ?? "";
            using var root = Registry.CurrentUser.OpenSubKey(@"Control Panel\NotifyIconSettings", writable: false);
            if (root == null) return;

            foreach (string subName in root.GetSubKeyNames())
            {
                try
                {
                    using var sub = root.OpenSubKey(subName, writable: true);
                    if (sub == null) continue;
                    string exePath = sub.GetValue("ExecutablePath") as string ?? "";
                    bool matches = (!string.IsNullOrEmpty(processPath) && string.Equals(exePath, processPath, StringComparison.OrdinalIgnoreCase))
                        || exePath.EndsWith(@"\Programs\TypeBridge\TypeBridge.exe", StringComparison.OrdinalIgnoreCase);
                    if (!matches) continue;

                    if (sub.GetValue("IsPromoted") == null)
                    {
                        sub.SetValue("IsPromoted", 1, RegistryValueKind.DWord);
                    }
                }
                catch { }
            }
        }
        catch { }
    }

    private static Icon CreateStateIcon(TrayVisualState state)
    {
        using var bmp = RenderStateBitmap(state, 32);
        IntPtr hIcon = bmp.GetHicon();
        try
        {
            using var transient = Icon.FromHandle(hIcon);
            return (Icon)transient.Clone();
        }
        finally
        {
            DestroyIcon(hIcon);
        }
    }

    public static Bitmap RenderStateBitmap(TrayVisualState state, int size = 32)
    {
        int dim = Math.Max(16, size);
        var bmp = new Bitmap(dim, dim, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.Clear(Color.Transparent);

        float scale = dim / 32f;
        Color bgColor = Color.FromArgb(28, 28, 28);
        Color borderColor = Color.Silver;

        var outerRect = new RectangleF(1.2f * scale, 1.2f * scale, 29.6f * scale, 29.6f * scale);
        using (var path = CreateRoundedRect(outerRect, 7.5f * scale))
        using (var bgBrush = new SolidBrush(bgColor))
        using (var borderPen = new Pen(borderColor, 1.8f * scale))
        {
            g.FillPath(bgBrush, path);
            g.DrawPath(borderPen, path);
        }

        // The diagonal arrow and rounded T leave room for the live status badge.
        using (var tBrush = new SolidBrush(Color.White))
        using (var crossbar = CreateRoundedRect(new RectangleF(5.6f * scale, 6f * scale, 17f * scale, 4f * scale), 1.2f * scale))
        using (var stem = CreateRoundedRect(new RectangleF(10.6f * scale, 8f * scale, 4.2f * scale, 14.8f * scale), 1.2f * scale))
        {
            g.FillPath(tBrush, crossbar);
            g.FillPath(tBrush, stem);
        }
        using (var pen = new Pen(Color.White, 1.9f * scale) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
        {
            g.DrawLine(pen, 17f * scale, 17.6f * scale, 22.2f * scale, 12.4f * scale);
            g.DrawLines(pen, new[] {
                new PointF(18.4f * scale, 12.4f * scale),
                new PointF(22.2f * scale, 12.4f * scale),
                new PointF(22.2f * scale, 16.2f * scale),
            });
        }

        // High-contrast bottom-right status badge
        float bx = 18.0f * scale;
        float by = 18.0f * scale;
        float bw = 12.6f * scale;
        float haloPad = 1.6f * scale;
        using (var haloBrush = new SolidBrush(Color.FromArgb(17, 17, 17)))
        {
            g.FillEllipse(haloBrush, bx - haloPad, by - haloPad, bw + 2 * haloPad, bw + 2 * haloPad);
        }

        Color badgeFill = Color.FromArgb(64, 64, 64);
        using (var badgeBrush = new SolidBrush(badgeFill))
        {
            g.FillEllipse(badgeBrush, bx, by, bw, bw);
        }

        using var symbolBrush = new SolidBrush(Color.White);
        using var symbolPen = new Pen(Color.White, 1.9f * scale) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };

        switch (state)
        {
            case TrayVisualState.Ready:
                g.DrawLines(symbolPen, new[]
                {
                    new PointF(bx + 3.0f * scale, by + 6.4f * scale),
                    new PointF(bx + 5.4f * scale, by + 8.8f * scale),
                    new PointF(bx + 9.7f * scale, by + 3.9f * scale),
                });
                break;

            case TrayVisualState.Recording:
                g.FillEllipse(symbolBrush, bx + 3.6f * scale, by + 3.6f * scale, 5.4f * scale, 5.4f * scale);
                break;

            case TrayVisualState.Processing:
                float dotY = by + 5.3f * scale;
                float dotD = 2.0f * scale;
                g.FillEllipse(symbolBrush, bx + 2.2f * scale, dotY, dotD, dotD);
                g.FillEllipse(symbolBrush, bx + 5.3f * scale, dotY, dotD, dotD);
                g.FillEllipse(symbolBrush, bx + 8.4f * scale, dotY, dotD, dotD);
                break;

            case TrayVisualState.Paused:
                g.FillRectangle(symbolBrush, bx + 3.5f * scale, by + 3.2f * scale, 2.0f * scale, 6.2f * scale);
                g.FillRectangle(symbolBrush, bx + 7.1f * scale, by + 3.2f * scale, 2.0f * scale, 6.2f * scale);
                break;

            case TrayVisualState.Problem:
                g.FillRectangle(symbolBrush, bx + 5.2f * scale, by + 2.3f * scale, 2.2f * scale, 5.1f * scale);
                g.FillEllipse(symbolBrush, bx + 5.1f * scale, by + 8.5f * scale, 2.4f * scale, 2.4f * scale);
                break;
        }

        return bmp;
    }

    private static GraphicsPath CreateRoundedRect(RectangleF bounds, float radius)
    {
        float d = radius * 2f;
        var path = new GraphicsPath();
        path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
        path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
        path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        promotionTimer.Stop();
        service.Changed -= OnServiceChanged;
        service.DictationStateChanged -= OnDictationStateChanged;
        try
        {
            notifyIcon.Visible = false;
            notifyIcon.Dispose();
        }
        catch { }
        try { menu.Dispose(); } catch { }
        foreach (var icon in iconCache.Values)
        {
            try { icon.Dispose(); } catch { }
        }
        iconCache.Clear();
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr hIcon);
}
