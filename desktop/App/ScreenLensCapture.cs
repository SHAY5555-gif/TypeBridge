using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
using Forms = System.Windows.Forms;

namespace TypeBridge.Desktop;

public sealed class ScreenLensSnapshot
{
    public string AppName { get; init; } = "";
    public string WindowTitle { get; init; } = "";
    public string ScreenText { get; init; } = "";
    public string ImageBase64 { get; init; } = "";
}

public static class ScreenLensCapture
{
    public static ScreenLensSnapshot CaptureWindow(IntPtr windowHandle)
    {
        if (windowHandle == IntPtr.Zero) windowHandle = GetForegroundWindow();
        var ctx = DesktopContextInspector.CaptureContext(windowHandle);

        Rectangle bounds = Rectangle.Empty;
        if (windowHandle != IntPtr.Zero && GetWindowRect(windowHandle, out RECT rect))
        {
            int w = rect.Right - rect.Left;
            int h = rect.Bottom - rect.Top;
            if (w >= 80 && h >= 80 && w <= 4500 && h <= 3000)
                bounds = new Rectangle(rect.Left, rect.Top, w, h);
        }
        if (bounds.IsEmpty)
        {
            var screen = windowHandle != IntPtr.Zero ? Forms.Screen.FromHandle(windowHandle) : Forms.Screen.PrimaryScreen;
            bounds = screen.Bounds;
        }

        string base64 = "";
        try
        {
            using var raw = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(raw))
            {
                g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
            }

            Bitmap toEncode = raw;
            Bitmap scaled = null;
            if (raw.Width > 1280)
            {
                int newW = 1280;
                int newH = Math.Max(1, (int)Math.Round(raw.Height * (1280.0 / raw.Width)));
                scaled = new Bitmap(newW, newH, PixelFormat.Format24bppRgb);
                using var sg = Graphics.FromImage(scaled);
                sg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                sg.DrawImage(raw, 0, 0, newW, newH);
                toEncode = scaled;
            }
            try
            {
                using var ms = new MemoryStream();
                toEncode.Save(ms, ImageFormat.Png);
                base64 = Convert.ToBase64String(ms.ToArray());
            }
            finally
            {
                scaled?.Dispose();
            }
        }
        catch { }

        string uiaText = ExtractWindowText(windowHandle);
        if (string.IsNullOrWhiteSpace(uiaText)) uiaText = ctx.SurroundingText;

        return new ScreenLensSnapshot
        {
            AppName = ctx.AppName,
            WindowTitle = ctx.WindowTitle,
            ScreenText = uiaText,
            ImageBase64 = base64,
        };
    }

    private static string ExtractWindowText(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero) return "";
        try
        {
            var root = AutomationElement.FromHandle(hwnd);
            if (root == null) return "";
            var textControls = root.FindAll(TreeScope.Descendants,
                new OrCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)));
            var sb = new StringBuilder();
            int maxItems = Math.Min(textControls.Count, 80);
            for (int i = 0; i < maxItems; i++)
            {
                var el = textControls[i];
                string val = el.Current.Name ?? "";
                if (string.IsNullOrWhiteSpace(val) && el.TryGetCurrentPattern(ValuePattern.Pattern, out object vp))
                    val = ((ValuePattern)vp).Current.Value ?? "";
                if (!string.IsNullOrWhiteSpace(val))
                {
                    sb.AppendLine(val.Trim());
                    if (sb.Length >= 4000) break;
                }
            }
            return sb.ToString().Trim();
        }
        catch
        {
            return "";
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
}
