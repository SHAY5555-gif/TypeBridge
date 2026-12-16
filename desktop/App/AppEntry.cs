using System;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Security.Cryptography;
using System.Text;
using System.IO.Pipes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;

namespace TypeBridge.Desktop;

public static class AppEntry
{
    internal static bool IsPreview { get; } = typeof(AppEntry).Assembly.GetName().Name == "TypeBridgePreview";

    [STAThread]
    public static int Main(string[] args)
    {
        if (Array.IndexOf(args, "--insert") >= 0)
        {
            try { Console.WriteLine(JsonSerializer.Serialize(new NativeInsertion().Insert(Console.In.ReadToEnd()))); }
            catch { Console.WriteLine(JsonSerializer.Serialize(InsertionResult.Of("uncertain", "INSERTION_INTERRUPTED"))); }
            return 0;
        }
        if (Array.IndexOf(args, "--fixture") >= 0)
        {
            DiagnosticsFixture.Run(Option(args, "--data", Path.GetTempPath()));
            return 0;
        }
        if (Array.IndexOf(args, "--self-test-ui") >= 0)
        {
            return DiagnosticsFixture.RunUiSelfTest(Option(args, "--self-test-ui", Path.Combine(Path.GetTempPath(), "typebridge-ui-test")));
        }

        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string data = IsPreview ? Path.Combine(local, "TypeBridge Preview") : Option(args, "--data", Path.Combine(local, "TypeBridge"));
        Directory.CreateDirectory(data);
        string instance = "TypeBridge-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Path.GetFullPath(data).ToUpperInvariant()))).Substring(0, 24);
        using var mutex = new Mutex(true, "Local\\" + instance, out bool acquired);
        if (!acquired)
        {
            if (Array.IndexOf(args, "--tray") < 0)
            {
                try
                {
                    using var pipe = new NamedPipeClientStream(".", instance, PipeDirection.Out, PipeOptions.CurrentUserOnly);
                    pipe.Connect(500);
                    using var writer = new StreamWriter(pipe);
                    writer.WriteLine(Array.IndexOf(args, "--background-window") >= 0 ? "background" : "show");
                }
                catch { }
            }
            return 0;
        }

        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        var service = IsPreview
            ? new BridgeService(AppContext.BaseDirectory, data, 14318)
            : new BridgeService(Option(args, "--root", AppContext.BaseDirectory), data, int.Parse(Option(args, "--port", "4318")));
        var floatingBar = new FloatingBarWindow();
        var window = new MainWindow(service, floatingBar) { ShowActivated = Array.IndexOf(args, "--background-window") < 0 };
        service.AttachDesktopUi(
            app.Dispatcher,
            floatingBar,
            () => new WindowInteropHelper(window).Handle,
            () => { window.Show(); window.Activate(); });

        var trayController = new TrayStatusController(
            app.Dispatcher,
            service,
            openSettings =>
            {
                if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
                if (openSettings) window.OpenSettingsTab();
                window.ShowActivated = true;
                window.Show();
                window.Activate();
            },
            () => app.Shutdown());
        window.Closing += (_, e) => { e.Cancel = true; window.Hide(); };
        app.Exit += (_, _) =>
        {
            floatingBar.Close();
            trayController.Dispose();
            service.Dispose();
        };

        _ = Task.Run(async () =>
        {
            while (true)
            {
                using var pipe = new NamedPipeServerStream(instance, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync();
                using var reader = new StreamReader(pipe);
                string command = await reader.ReadLineAsync();
                await app.Dispatcher.InvokeAsync(() =>
                {
                    window.ShowActivated = command == "show";
                    window.Show();
                    if (command == "show") window.Activate();
                });
            }
        });

        if (Array.IndexOf(args, "--tray") < 0) window.Show();
        _ = service.Run();
        app.Run();
        return 0;
    }

    private static string Option(string[] args, string name, string fallback)
    {
        int index = Array.IndexOf(args, name);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : fallback;
    }
}
