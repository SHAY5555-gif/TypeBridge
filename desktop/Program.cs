using System;
using System.Collections.Generic;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace TypeBridge.Desktop
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            bool acquired;
            using (var mutex = new Mutex(true, "Local\\TypeBridgeDesktopReceiver", out acquired))
            {
                if (!acquired) return;
                string root = args.Length == 2 && args[0] == "--root" ? Path.GetFullPath(args[1])
                    : Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", ".."));
                string local = Path.Combine(root, ".local");
                Directory.CreateDirectory(local);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var context = new ReceiverContext(local)) Application.Run(context);
            }
        }
    }

    internal sealed class Job { public string id { get; set; } public string text { get; set; } }
    internal sealed class PollResponse { public List<Job> jobs { get; set; } }

    internal sealed class ReceiverContext : ApplicationContext
    {
        private readonly NotifyIcon icon;
        private readonly Control dispatcher;
        private readonly System.Threading.Timer timer;
        private readonly HttpClient client;
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();
        private readonly DeliveryProcessor processor;
        private readonly string clientId;
        private readonly string local;
        private int polling;
        private bool disposed;
        private bool usbConnected;
        private DateTime nextUsbCheck = DateTime.MinValue;

        public ReceiverContext(string local)
        {
            this.local = local;
            string identityFile = Path.Combine(local, "desktop-client-id");
            if (!File.Exists(identityFile)) File.WriteAllText(identityFile, Guid.NewGuid().ToString());
            clientId = File.ReadAllText(identityFile).Trim();
            processor = new DeliveryProcessor(new NativeInsertion(), new FileDeliveryJournal(Path.Combine(local, "desktop-deliveries.log")));
            var handler = new HttpClientHandler { UseProxy = false };
            client = new HttpClient(handler) { BaseAddress = new Uri("http://127.0.0.1:4318"), Timeout = TimeSpan.FromSeconds(4) };
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", File.ReadAllText(Path.Combine(local, "pairing-token")).Trim());
            dispatcher = new Control();
            IntPtr unusedHandle = dispatcher.Handle;
            var menu = new ContextMenuStrip();
            menu.Items.Add("TypeBridge מופעל מהטלפון").Enabled = false;
            menu.Items.Add("סגירה", null, delegate { ExitThread(); });
            icon = new NotifyIcon { Text = "TypeBridge - מתחבר לטלפון", Icon = SystemIcons.Information, Visible = true, ContextMenuStrip = menu };
            timer = new System.Threading.Timer(delegate { RunPoll(); }, null, 0, 700);
        }

        private async void RunPoll()
        {
            if (disposed || Interlocked.CompareExchange(ref polling, 1, 0) != 0) return;
            try
            {
                RestoreUsbConnection();
                string json = await Post("/api/desktop/poll", new { clientId = clientId, name = Environment.MachineName });
                var reply = serializer.Deserialize<PollResponse>(json);
                foreach (Job job in reply.jobs ?? new List<Job>())
                {
                    InsertionResult result = processor.Deliver(job.id, job.text);
                    await Post("/api/desktop/ack", new { clientId = clientId, id = job.id, state = result.state, reason = result.reason });
                }
                UpdateStatus(true);
            }
            catch { UpdateStatus(false); }
            finally { Interlocked.Exchange(ref polling, 0); }
        }

        private void RestoreUsbConnection()
        {
            if (DateTime.UtcNow < nextUsbCheck) return;
            nextUsbCheck = DateTime.UtcNow.AddSeconds(5);
            string serialFile = Path.Combine(local, "android-serial");
            string adbFile = Path.Combine(local, "adb-path");
            if (!File.Exists(serialFile) || !File.Exists(adbFile)) return;
            string serial = File.ReadAllText(serialFile).Trim();
            string adb = File.ReadAllText(adbFile).Trim();
            if (!System.Text.RegularExpressions.Regex.IsMatch(serial, "^[a-zA-Z0-9._:-]+$") || !Path.IsPathRooted(adb) || !File.Exists(adb)) return;
            string state = Adb(adb, "-s " + serial + " get-state");
            bool available = state != null && state.Trim() == "device";
            if (available && !usbConnected)
                usbConnected = Adb(adb, "-s " + serial + " reverse tcp:4318 tcp:4318") != null;
            if (!available) usbConnected = false;
        }

        private static string Adb(string path, string arguments)
        {
            var start = new ProcessStartInfo(path, arguments) { UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true };
            using (var process = Process.Start(start))
            {
                Task<string> output = process.StandardOutput.ReadToEndAsync();
                Task<string> error = process.StandardError.ReadToEndAsync();
                if (!process.WaitForExit(2500)) { process.Kill(); return null; }
                return process.ExitCode == 0 ? output.GetAwaiter().GetResult() : null;
            }
        }

        private async Task<string> Post(string route, object body)
        {
            using (var content = new StringContent(serializer.Serialize(body), Encoding.UTF8, "application/json"))
            using (var response = await client.PostAsync(route, content))
            {
                response.EnsureSuccessStatusCode();
                return await response.Content.ReadAsStringAsync();
            }
        }

        private void UpdateStatus(bool connected)
        {
            if (disposed) return;
            File.WriteAllText(Path.Combine(local, "desktop-status.json"), serializer.Serialize(new {
                connected = connected, at = DateTime.UtcNow.ToString("o"), version = "0.2.0",
            }));
            try { dispatcher.BeginInvoke((Action)delegate { if (!disposed) icon.Text = connected ? "TypeBridge - מוכן להדבקה מהטלפון" : "TypeBridge - ממתין לחיבור"; }); }
            catch (InvalidOperationException) { }
        }

        protected override void Dispose(bool disposing)
        {
            disposed = true;
            if (disposing) { timer.Dispose(); icon.Visible = false; icon.Dispose(); dispatcher.Dispose(); client.Dispose(); }
            base.Dispose(disposing);
        }
    }
}
