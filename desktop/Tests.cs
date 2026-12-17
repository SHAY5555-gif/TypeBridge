using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

namespace TypeBridge.Desktop
{
    internal sealed class MemoryJournal : IDeliveryJournal
    {
        public readonly Dictionary<string, InsertionResult> Entries = new Dictionary<string, InsertionResult>();
        public InsertionResult Find(string id) { return Entries.ContainsKey(id) ? Entries[id] : null; }
        public void Save(string id, InsertionResult result) { Entries[id] = result; }
    }
    internal sealed class FakeSink : ITextSink
    {
        public int Calls;
        public string Text;
        public InsertionResult Result = InsertionResult.Of("inserted", "");
        public Func<string, InsertionResult> OnInsert;
        public InsertionResult Insert(string text) { Calls++; Text = text; return OnInsert == null ? Result : OnInsert(text); }
    }
    internal sealed class FakePasteTransport : NativeInsertion.IPasteTransport
    {
        public uint CurrentSequence = 10u;
        public bool FailStage;
        public uint? AcceptedInputCount;
        public bool IncrementSequenceBeforeRestore;
        public int CaptureCalls;
        public string StagedText;
        public int RestoreCalls;
        public int RestoredItemCount;
        public byte[] ActiveClipboardBytes = new byte[] { 1, 2, 3 };
        public readonly NativeInsertion.ClipboardBackup InitialBackup = new NativeInsertion.ClipboardBackup();
        public readonly List<NativeInsertion.Input[]> SentBatches = new List<NativeInsertion.Input[]>();
        public readonly List<int> SleepCalls = new List<int>();

        public FakePasteTransport()
        {
            InitialBackup.Captured = true;
            InitialBackup.Items.Add(new NativeInsertion.ClipboardFormatItem { Format = 13u, Data = new byte[] { 0x41, 0x00, 0x00, 0x00 } });
        }

        public NativeInsertion.ClipboardBackup CaptureClipboard()
        {
            CaptureCalls++;
            NativeInsertion.ClipboardBackup copy = new NativeInsertion.ClipboardBackup();
            copy.Captured = InitialBackup.Captured;
            copy.Sequence = CurrentSequence;
            for (int i = 0; i < InitialBackup.Items.Count; i++)
            {
                copy.Items.Add(new NativeInsertion.ClipboardFormatItem
                {
                    Format = InitialBackup.Items[i].Format,
                    Data = (byte[])InitialBackup.Items[i].Data.Clone()
                });
            }
            return copy;
        }

        public bool IsClipboardCurrent(uint sequenceNumber) { return sequenceNumber == CurrentSequence; }

        public bool StageClipboardText(string crlfText, uint expectedSequence, out uint sequenceNumber)
        {
            if (FailStage || !IsClipboardCurrent(expectedSequence))
            {
                sequenceNumber = 0u;
                return false;
            }
            StagedText = crlfText;
            CurrentSequence++;
            ActiveClipboardBytes = Encoding.Unicode.GetBytes(crlfText + "\0");
            sequenceNumber = CurrentSequence;
            return true;
        }

        public void RestoreClipboard(NativeInsertion.ClipboardBackup backup, uint expectedSequence)
        {
            if (IncrementSequenceBeforeRestore) CurrentSequence++;
            RestoreCalls++;
            if (backup == null || !backup.Captured) return;
            if (expectedSequence == 0u || CurrentSequence != expectedSequence) return;
            RestoredItemCount = backup.Items.Count;
            ActiveClipboardBytes = backup.Items.Count > 0 ? (byte[])backup.Items[0].Data.Clone() : new byte[0];
        }

        public uint SendInputs(NativeInsertion.Input[] inputs)
        {
            SentBatches.Add(inputs);
            return AcceptedInputCount ?? (inputs != null ? (uint)inputs.Length : 0u);
        }

        public void Sleep(int milliseconds)
        {
            SleepCalls.Add(milliseconds);
        }
    }
    internal static class Tests
    {
        public static void Main()
        {
            var journal = new MemoryJournal();
            var sink = new FakeSink();
            var processor = new DeliveryProcessor(sink, journal);
            Require(processor.Deliver("recording-one", "שלום world").state == "inserted", "Unicode insertion result");
            Require(sink.Text == "שלום world", "Unicode text preserved");
            Require(processor.Deliver("recording-one", "שלום world").state == "inserted" && sink.Calls == 1, "Retry cannot insert twice");
            journal.Save("recording-two", InsertionResult.Of("uncertain", "INTERRUPTED_DELIVERY"));
            Require(processor.Deliver("recording-two", "hello").state == "uncertain" && sink.Calls == 1, "Ambiguous crash cannot replay");
            sink.Result = InsertionResult.Of("blocked", "NO_INPUT_FIELD");
            Require(processor.Deliver("recording-three", "hello").state == "blocked", "Missing field is reported");
            processor.Deliver("recording-three", "hello");
            Require(sink.Calls == 2, "Blocked result cannot later paste unexpectedly");
            Require(processor.Deliver("recording-four", "\u001bmalicious").state == "blocked" && sink.Calls == 2, "Control characters rejected");
            Require(processor.Deliver("bad", "hello").state == "blocked", "Invalid ID rejected");
            sink.Result = InsertionResult.Of("inserted", "");
            Require(processor.Deliver("recording-long-ok", new string('x', 25000)).state == "inserted", "Long multi-hour text allowed");
            Require(processor.Deliver("recording-five", new string('x', DeliveryProcessor.MaxTextLength + 1)).state == "blocked", "Oversized text rejected");
            Require(Marshal.SizeOf(typeof(NativeInsertion.Input)) == (IntPtr.Size == 8 ? 40 : 28), "Windows INPUT structure size");
            Require(NativeInsertion.WaitForModifiersReleased(100, delegate(int key) { return false; }), "No modifiers held passes immediately");
            int polls = 0;
            Require(NativeInsertion.WaitForModifiersReleased(200, delegate(int key) { polls++; return polls <= 1; }), "Transient modifier releases cleanly");
            Require(!NativeInsertion.WaitForModifiersReleased(60, delegate(int key) { return key == 0x11; }), "Persistent held modifier times out safely");

            NativeInsertion.Input[] ctrlV = NativeInsertion.BuildCtrlVInputs();
            Require(ctrlV.Length == 4
                && ctrlV[0].data.keyboard.virtualKey == 0x11 && ctrlV[0].data.keyboard.scanCode == 0x1D && ctrlV[0].data.keyboard.flags == 0u
                && ctrlV[1].data.keyboard.virtualKey == 0x56 && ctrlV[1].data.keyboard.scanCode == 0x2F && ctrlV[1].data.keyboard.flags == 0u
                && ctrlV[2].data.keyboard.virtualKey == 0x56 && ctrlV[2].data.keyboard.scanCode == 0x2F && ctrlV[2].data.keyboard.flags == 0x0002u
                && ctrlV[3].data.keyboard.virtualKey == 0x11 && ctrlV[3].data.keyboard.scanCode == 0x1D && ctrlV[3].data.keyboard.flags == 0x0002u
                && ctrlV[0].data.keyboard.extraInfo.ToUInt64() == NativeInsertion.MaskingExtraInfo
                && ctrlV[3].data.keyboard.extraInfo.ToUInt64() == NativeInsertion.MaskingExtraInfo,
                "Ctrl+V packet layout and hook masking tag");

            Require(NativeInsertion.NormalizeForClipboard("שלום\nworld\r\nline3\tend") == "שלום\r\nworld\r\nline3 end", "Clipboard CRLF and tab normalization");

            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 125; i++) sb.Append("שלום world 123456789\n");
            string longTranscript = sb.ToString();
            FakePasteTransport pasteTransport = new FakePasteTransport();
            NativeInsertion pasteInsertion = new NativeInsertion(pasteTransport);
            InsertionResult pasted = pasteInsertion.ExecutePasteWithClipboard(
                longTranscript.Replace("\r\n", "\n").Replace('\r', '\n').Replace('\t', ' '),
                delegate { return true; },
                delegate(int attempt) { return attempt == 0 ? InsertionResult.Of("inserted", "") : null; },
                InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED"));
            Require(pasted.state == "inserted"
                && pasteTransport.SentBatches.Count == 1
                && pasteTransport.SentBatches[0].Length == 4
                && pasteTransport.StagedText == NativeInsertion.NormalizeForClipboard(longTranscript)
                && pasteTransport.RestoreCalls == 1
                && pasteTransport.RestoredItemCount == 1
                && pasteTransport.ActiveClipboardBytes.Length == 4,
                "Long multi-line transcript pastes atomically with Ctrl+V and restores clipboard");

            FakePasteTransport guardTransport = new FakePasteTransport { IncrementSequenceBeforeRestore = true };
            NativeInsertion guardInsertion = new NativeInsertion(guardTransport);
            guardInsertion.ExecutePasteWithClipboard(
                "fresh transcript",
                delegate { return true; },
                null,
                InsertionResult.Of("inserted", "CLIPBOARD_PASTE"));
            byte[] sentinelBytes = new byte[] { 0x5A, 0x00 };
            guardTransport.ActiveClipboardBytes = sentinelBytes;
            guardTransport.RestoreClipboard(guardTransport.InitialBackup, 10u);
            Require(guardTransport.RestoreCalls == 2 && guardTransport.RestoredItemCount == 0 && guardTransport.ActiveClipboardBytes == sentinelBytes,
                "External clipboard changes are never overwritten during restore");

            FakePasteTransport fallbackTransport = new FakePasteTransport { FailStage = true };
            NativeInsertion fallbackInsertion = new NativeInsertion(fallbackTransport);
            InsertionResult fallbackRes = fallbackInsertion.ExecutePasteWithClipboard(
                "שלום",
                delegate { return true; },
                null,
                InsertionResult.Of("inserted", "CLIPBOARD_PASTE"));
            Require(fallbackRes.state == "inserted" && fallbackRes.reason == "UNICODE_FALLBACK"
                && fallbackTransport.SentBatches.Count == 1
                && fallbackTransport.SentBatches[0].Length == 8
                && fallbackTransport.SentBatches[0][0].data.keyboard.extraInfo.ToUInt64() == NativeInsertion.MaskingExtraInfo,
                "Clipboard lock falls back cleanly to masked Unicode SendInput");

            Require(NativeInsertion.IsRemoteDesktopProcessName("mstsc") && NativeInsertion.IsRemoteDesktopProcessName("MSRDC")
                && NativeInsertion.IsRemoteDesktopProcessName("msrdcw") && !NativeInsertion.IsRemoteDesktopProcessName("notepad")
                && !NativeInsertion.IsRemoteDesktopProcessName(""),
                "Remote Desktop and Windows App viewers are recognized");

            RunRemoteEditorTests();
            RunHiddenEditorTest();
            RunHostedClipboardTest();
            RunViewerPasteTests();
            RunDraftFeedbackTests();
            RunPairedDraftSendTests().GetAwaiter().GetResult();
            RunLiveRecordingTests();
            RunPreviewReceiverTests();
            RunRecordingQueueTests().GetAwaiter().GetResult();
            Console.WriteLine("PASS: desktop delivery, hidden editor, recording queue, clipboard and modifier checks. No foreground input was sent.");
        }

        [DllImport("user32.dll")] private static extern int CountClipboardFormats();

        private static void RunHostedClipboardTest()
        {
            // Never touch the clipboard on a developer machine or a self-hosted runner.
            if (Environment.GetEnvironmentVariable("GITHUB_ACTIONS") != "true"
                || Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted"
                || Environment.GetEnvironmentVariable("RUNNER_OS") != "Windows") return;
            Require(CountClipboardFormats() == 0, "Disposable runner must start with an empty clipboard");
            Exception failure = null;
            var thread = new System.Threading.Thread(delegate()
            {
                try
                {
                    var transport = NativeInsertion.Win32PasteTransport.Instance;
                    const string draft = "שלום\r\n你好";
                    System.Windows.Forms.Clipboard.SetText("original");
                    var original = transport.CaptureClipboard();
                    Require(original.Captured && original.Items.Count > 0, "Capture native clipboard");
                    uint staged;
                    Require(transport.IsClipboardCurrent(original.Sequence), "Native clipboard snapshot changed");
                    Require(transport.StageClipboardText(draft, original.Sequence, out staged), "Stage multiline Unicode");
                    Require(staged != 0, "Native clipboard ownership lost on close");
                    Require(transport.IsClipboardCurrent(staged), "Native clipboard sequence changed after close");
                    Require(System.Windows.Forms.Clipboard.GetText() == draft, "Native clipboard Unicode mismatch");
                    transport.RestoreClipboard(original, staged);
                    Require(System.Windows.Forms.Clipboard.GetText() == "original", "Restore native clipboard");

                    original = transport.CaptureClipboard();
                    System.Windows.Forms.Clipboard.SetText("new copy");
                    Require(!transport.StageClipboardText(draft, original.Sequence, out staged)
                        && System.Windows.Forms.Clipboard.GetText() == "new copy", "Preserve copy before staging");
                    original = transport.CaptureClipboard();
                    Require(transport.StageClipboardText(draft, original.Sequence, out staged), "Stage second draft");
                    System.Windows.Forms.Clipboard.SetText("newer copy");
                    transport.RestoreClipboard(original, staged);
                    Require(System.Windows.Forms.Clipboard.GetText() == "newer copy", "Preserve copy during paste");
                }
                catch (Exception ex) { failure = ex; }
            });
            thread.SetApartmentState(System.Threading.ApartmentState.STA);
            thread.IsBackground = true;
            thread.Start();
            Require(thread.Join(10000), "Native clipboard test timed out");
            if (failure != null) throw new Exception("Native clipboard check failed", failure);
            Console.WriteLine("PASS native clipboard staging, restore and both ownership changes on hosted Windows.");
        }

        private static void RunHiddenEditorTest()
        {
            // Real Win32 Edit control on its own message loop. Never show or focus it.
            var ready = new System.Threading.ManualResetEventSlim();
            IntPtr handle = IntPtr.Zero;
            System.Windows.Forms.TextBox editor = null;
            System.Windows.Forms.ApplicationContext loop = null;
            var thread = new System.Threading.Thread(delegate()
            {
                using (var form = new System.Windows.Forms.Form())
                using (var box = new System.Windows.Forms.TextBox { Multiline = true })
                {
                    form.Controls.Add(box);
                    form.CreateControl();
                    editor = box;
                    handle = box.Handle;
                    loop = new System.Windows.Forms.ApplicationContext();
                    ready.Set();
                    System.Windows.Forms.Application.Run(loop);
                }
            });
            thread.IsBackground = true;
            thread.SetApartmentState(System.Threading.ApartmentState.STA);
            thread.Start();
            Require(ready.Wait(10000), "Background editor started");
            try
            {
                var element = System.Windows.Automation.AutomationElement.FromHandle(handle);
                Func<bool> isTarget = () => element.Current.NativeWindowHandle == handle.ToInt32()
                    && element.Current.ProcessId == System.Diagnostics.Process.GetCurrentProcess().Id;
                Func<bool> unchanged = () => isTarget() && NativeInsertion.ReadText(element) == "";
                const string text = "שלום\n你好 from Windows";
                var blocked = NativeInsertion.TryNativeReplace(element, text, isTarget, handle, () => false);
                Require(blocked.state == "blocked" && unchanged(), "A changed input cancels before the native write");
                var result = NativeInsertion.TryNativeReplace(element, text, isTarget, handle, unchanged);
                Require(result.state == "inserted" && NativeInsertion.ReadText(element).Replace("\r\n", "\n") == text,
                    "A real edit changes its value exactly once and still reports success");

                const string original = "שלום שם שם";
                editor.Invoke((Action)delegate { editor.Text = original; editor.Select(0, 4); });
                var replaced = NativeInsertion.TryNativeReplace(element, "שלום שם", isTarget, handle,
                    () => isTarget() && NativeInsertion.ReadText(element) == original);
                Require(replaced.state == "inserted" && NativeInsertion.ReadText(element) == "שלום שם שם שם",
                    "Replacing a selection next to repeated words is confirmed once");
            }
            finally
            {
                loop.ExitThread();
                ready.Dispose();
            }
        }

        private static void RunRemoteEditorTests()
        {
            int probes = 0;
            int delay = 0;
            string result = NativeInsertion.WaitForEditor(() => true, () => ++probes < 3 ? "NO_INPUT_FIELD" : null,
                ms => delay += ms);
            Require(result == null && probes == 3 && delay == 150, "A cold accessibility provider can settle");
            probes = 0;
            result = NativeInsertion.WaitForEditor(() => probes == 0, () => { probes++; return "NO_INPUT_FIELD"; }, ms => { });
            Require(result == "FOCUS_CHANGED" && probes == 1, "Never follow focus into another editor");
            probes = 0;
            result = NativeInsertion.WaitForEditor(() => true, () => { probes++; return "NO_INPUT_FIELD"; }, ms => { });
            Require(result == "NO_INPUT_FIELD" && probes == 4, "An unavailable provider has a bounded wait");
            foreach (string refused in new[] { "PASSWORD_FIELD", "READ_ONLY_INPUT_FIELD", "DISABLED_INPUT_FIELD",
                "NO_EDITABLE_INPUT_FIELD", "FOCUS_CHANGED" })
            {
                probes = 0;
                result = NativeInsertion.WaitForEditor(() => true, () => { probes++; return refused; }, ms => { });
                Require(result == refused && probes == 1, "An explicit refusal cannot become an insertion");
            }

            const string window = "Chrome_WidgetWin_1";
            const string message = "שלום 你好 QA";
            Require(NativeInsertion.PreferUnicode(window, message)
                && !NativeInsertion.PreferUnicode("Other", message)
                && !NativeInsertion.PreferUnicode(window, new string('x', 1025))
                && !NativeInsertion.PreferUnicode(window, "a\nb")
                && !NativeInsertion.PreferUnicode(window, "a\rb"), "Only short single-line editor text skips the clipboard");
            var uncertain = InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED");
            var transport = new FakePasteTransport();
            var sink = new NativeInsertion(transport);
            var sent = sink.SendUnicode(message, () => true,
                attempt => attempt < 5 ? null : InsertionResult.Of("inserted", ""), uncertain);
            Require(sent.state == "inserted" && transport.SentBatches.Count == 1 && transport.CaptureCalls == 0
                && transport.RestoreCalls == 0 && transport.StagedText == null, "A delayed readback never replays a paste");
            var keys = transport.SentBatches[0];
            for (int i = 0; i < message.Length; i++)
            {
                var down = keys[i * 2].data.keyboard;
                var up = keys[i * 2 + 1].data.keyboard;
                Require(down.virtualKey == 0 && down.scanCode == message[i] && down.flags == 4 &&
                    up.virtualKey == 0 && up.scanCode == message[i] && up.flags == 6,
                    "Preserve multilingual text as Unicode packets without command keys");
            }
            Require(sink.SendUnicode(message, () => false, null, uncertain).reason == "FOCUS_CHANGED"
                && transport.SentBatches.Count == 1, "Loss of focus cancels before dispatch");
            transport.AcceptedInputCount = 1;
            Require(sink.SendUnicode(message, () => true, null, uncertain).reason == "PARTIAL_INSERTION"
                && transport.SentBatches.Count == 2, "Partial dispatch cannot fall back and duplicate text");
            transport.AcceptedInputCount = null;
            Require(sink.SendUnicode(message, () => true, attempt => null, uncertain).state == "uncertain"
                && transport.SentBatches.Count == 3, "A successful OS call alone is not proof of insertion");
            Require(NativeInsertion.VerifiedChange("", message, message)
                && NativeInsertion.VerifiedChange("AB", "A" + message + "B", message)
                && NativeInsertion.VerifiedChange("AxB", "A" + message + "B", message)
                && NativeInsertion.VerifiedChange("ABB", "AB", "A")
                && NativeInsertion.VerifiedChange("ABB", "ABBB", "AB")
                && !NativeInsertion.VerifiedChange("AXB", "AZB", "A")
                && !NativeInsertion.VerifiedChange("AB", "A", "")
                && !NativeInsertion.VerifiedChange("AB", "A", "AB")
                && !NativeInsertion.VerifiedChange(message, message, message)
                && !NativeInsertion.VerifiedChange("", message + message, message)
                && !NativeInsertion.VerifiedChange("AB", "AX" + message + "B", message),
                "Verify the actual insertion including surrounding text");
            var busy = new FakePasteTransport();
            busy.InitialBackup.Captured = false;
            var fallback = new NativeInsertion(busy);
            var multiline = fallback.ExecutePasteWithClipboard("one\ntwo", () => true, null, uncertain);
            Require(multiline.state == "blocked" && busy.StagedText == null && busy.SentBatches.Count == 0,
                "An unavailable clipboard cannot be overwritten or simulated with Enter");
            var changed = new FakePasteTransport();
            var changedResult = new NativeInsertion(changed).ExecutePasteWithClipboard("one\ntwo", delegate
            {
                if (changed.StagedText != null) changed.CurrentSequence++;
                return true;
            }, null, uncertain);
            Require(changedResult.reason == "CLIPBOARD_CHANGED" && changed.SentBatches.Count == 0
                && changed.RestoredItemCount == 0, "Never paste or overwrite a newer clipboard item");
            var outOfTime = new FakePasteTransport();
            var lateSink = new NativeInsertion(outOfTime) { HasClipboardBudget = () => false };
            Require(lateSink.ExecutePasteWithClipboard("a\nb", () => true, null, uncertain).reason == "CLIPBOARD_TIMEOUT"
                && outOfTime.StagedText == null, "Reserve enough time to restore before staging");
            var slow = new FakePasteTransport();
            using (var resume = new System.Threading.ManualResetEventSlim())
            {
                var stalled = new NativeInsertion(slow).ExecutePasteWithClipboard("a\nb", delegate
                {
                    if (slow.StagedText != null) resume.Wait(1400);
                    return true;
                }, null, uncertain);
                resume.Set();
                Require(stalled.reason == "ACCESSIBILITY_TIMEOUT" && slow.SentBatches.Count == 0
                    && slow.RestoredItemCount == 1, "Abandon late checks without leaving staged clipboard data");
            }
            var interrupted = new FakePasteTransport();
            try
            {
                new NativeInsertion(interrupted).ExecutePasteWithClipboard("one\ntwo", () => true,
                    attempt =>
                    {
                        Require(interrupted.RestoredItemCount == 1, "The clipboard is restored before editor readback");
                        throw new InvalidOperationException();
                    }, uncertain);
            }
            catch (InvalidOperationException) { }
            Require(interrupted.RestoreCalls == 1 && interrupted.RestoredItemCount == 1,
                "Restore the captured clipboard even if the editor disappears during verification");
            Require(NativeInsertion.TimeoutReceipt("").reason == "ACCESSIBILITY_TIMEOUT"
                && NativeInsertion.TimeoutReceipt("clipboard").reason == "CLIPBOARD_TIMEOUT"
                && NativeInsertion.TimeoutReceipt("clipboard\ndispatch").state == "uncertain"
                && NativeInsertion.TimeoutReceipt("dispatch").reason == "INSERTION_NOT_VERIFIED",
                "Distinguish inaccessible controls, a delayed clipboard and an unconfirmed insertion");
        }

        private static void RunViewerPasteTests()
        {
            var transport = new FakePasteTransport();
            var insertion = new NativeInsertion(transport);
            byte[] original = transport.ActiveClipboardBytes;
            string process = "";
            bool stillFocused = true;
            int localCalls = 0;
            var sink = new FakeSink { OnInsert = text => NativeInsertion.RoutePasteTarget(process, delegate {
                localCalls++;
                return insertion.ExecutePasteWithClipboard(text, () => stillFocused,
                    delegate { return InsertionResult.Of("inserted", ""); }, InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED"));
            }) };
            var receiver = new DeliveryProcessor(sink, new MemoryJournal());
            const string draft = "טיוטה לבדיקה";
            var noWindow = insertion.InsertAtCurrentFocus(draft, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            Require(noWindow.state == "blocked" && noWindow.reason == "NO_INPUT_FIELD", "A missing target window is ineligible");
            var unknown = sink.Insert(draft);
            Require(unknown.state == "blocked" && unknown.reason == "REMOTE_SESSION_TARGET_UNKNOWN", "Unidentified window is ineligible");
            foreach (string viewer in new string[] { "mstsc", "MSRDC", "msrdcw" })
            {
                process = viewer;
                string id = "delivery-" + viewer;
                var receipt = receiver.Deliver(id, draft);
                var dictation = NativeInsertion.DictationReceipt(receipt);
                Require(receipt.state == "blocked" && receipt.reason == "REMOTE_SESSION_MANUAL_PASTE_REQUIRED"
                    && dictation.state == receipt.state && dictation.reason == receipt.reason,
                    "All windows of a viewer, including its local dialogs, require manual paste");
                bool copied;
                string feedback = DraftPasteFeedback.DescribeFailure(dictation.state, dictation.reason, delegate {
                    uint sequence;
                    return transport.StageClipboardText(draft, transport.CurrentSequence, out sequence);
                }, out copied);
                Require(!copied && feedback.Contains("\"העתק\""), "Viewer refusal offers the draft Copy action");
                process = "notepad";
                int calls = sink.Calls;
                var replay = receiver.Deliver(id, draft);
                Require(replay.state == receipt.state && replay.reason == receipt.reason && sink.Calls == calls,
                    "A retry after switching to an editor returns the original viewer receipt");
            }
            Require(localCalls == 0 && transport.CaptureCalls == 0 && transport.StagedText == null
                && transport.RestoreCalls == 0 && transport.CurrentSequence == 10u && transport.ActiveClipboardBytes == original
                && transport.SentBatches.Count == 0 && transport.SleepCalls.Count == 0,
                "Viewer fallback never probes an editor, touches the clipboard, or sends input");

            stillFocused = false;
            var moved = sink.Insert(draft);
            Require(moved.state == "blocked" && moved.reason == "FOCUS_CHANGED" && transport.CurrentSequence == 10u
                && transport.ActiveClipboardBytes == original && transport.SentBatches.Count == 0,
                "A local target lost before staging does not modify the clipboard or dispatch");
            stillFocused = true;
            var local = receiver.Deliver("local-delivery", draft);
            Require(local.state == "inserted" && transport.StagedText == draft && transport.SentBatches.Count == 1
                && transport.RestoreCalls == 1, "Paired delivery still pastes automatically in an ordinary editor");
            var localControl = NativeInsertion.DictationReceipt(InsertionResult.Of("uncertain", "INSERTION_NOT_VERIFIED"));
            Require(localControl.state == "inserted" && localControl.reason == "UNVERIFIED_CUSTOM_CONTROL",
                "Local custom-control dictation keeps its existing policy");
        }

        private static void RunDraftFeedbackTests()
        {
            int writes = 0;
            Func<bool> copy = delegate { writes++; return true; };
            bool copied;
            foreach (string reason in new[] { "NO_INPUT_FIELD", "NO_EDITABLE_INPUT_FIELD" })
            {
                string message = DraftPasteFeedback.DescribeFailure("blocked", reason, copy, out copied);
                Require(copied && message.Contains("לא נמצא שדה טקסט") && message.Contains("הועתק ללוח"),
                    "Ordinary local dictation reports the no-field clipboard fallback");
                message = DraftPasteFeedback.DescribeFailure("blocked", reason, null, out copied);
                Require(!copied && !message.Contains("הועתק ללוח"), "A paired refusal does not claim a local copy");
            }
            string failedCopy = DraftPasteFeedback.DescribeFailure("blocked", "NO_INPUT_FIELD", () => false, out copied);
            Require(!copied && failedCopy.Contains("הטיוטה נשמרה") && !failedCopy.Contains("הועתק ללוח"),
                "An unavailable local clipboard leaves the draft available without claiming a copy");

            foreach (string reason in new[] { "PASSWORD_FIELD", "READ_ONLY_INPUT_FIELD" })
            {
                string message = DraftPasteFeedback.DescribeFailure("blocked", reason, copy, out copied);
                Require(!copied && message.Contains(reason == "PASSWORD_FIELD" ? "שדה סיסמה" : "לקריאה בלבד")
                    && !message.Contains("הדביקו") && !message.Contains("Ctrl+V") && !message.Contains("העתק"),
                    "Protected field feedback names the refusal without manual paste advice");
            }
            string unknownViewer = DraftPasteFeedback.DescribeFailure("blocked", "REMOTE_SESSION_TARGET_UNKNOWN", copy, out copied);
            Require(!copied && unknownViewer.Contains("\"העתק\""), "Unknown viewer target keeps the draft for explicit Copy");
            string clipboardOnly = DraftPasteFeedback.DescribeFailure("blocked", "CLIPBOARD_ONLY", copy, out copied);
            Require(!copied && clipboardOnly.Contains("ללוח במכשיר היעד") && clipboardOnly.Contains("לא הודבק"),
                "Clipboard-only describes the receiver's clipboard, not insertion or a sender copy");
            foreach (string reason in new[] { "NO_INPUT_FIELD", "REMOTE_SESSION_MANUAL_PASTE_REQUIRED", "CLIPBOARD_ONLY" })
            {
                string message = DraftPasteFeedback.DescribeFailure("uncertain", reason, copy, out copied);
                Require(!copied && message.Contains("בדקו") && !message.Contains("העתק") && !message.Contains("הועתק"),
                    "Uncertainty takes precedence over the reason on older peers");
            }
            Require(writes == 2, "Only the two ordinary local refusals wrote the clipboard");
        }

        private static async Task RunPairedDraftSendTests()
        {
            const string label = "Selected device";
            const string peer = "Replying device";
            int dispatches = 0;
            DraftSendReceipt reply = null;
            Func<string, Task<DraftSendReceipt>> send = delegate(string draft) {
                dispatches++;
                return Task.FromResult(reply);
            };
            foreach (string draft in new[] { "  ", new string('x', DeliveryProcessor.MaxTextLength + 1) })
            {
                var invalid = await DraftSendReceipt.SendAsync(draft, "device", false, label, send);
                Require(!invalid.ok && invalid.state == "blocked" && invalid.reason == "INVALID_TEXT" && invalid.targetName == label,
                    "Empty and over-limit drafts give Studio the definite rejection and target");
            }
            var missing = await DraftSendReceipt.SendAsync("draft", "", false, "", send);
            Require(missing.state == "blocked" && missing.reason == "TARGET_DEVICE_NOT_FOUND" && dispatches == 0,
                "Invalid requests never dispatch, including an explicit send without a device");

            foreach (string state in new[] { "inserted", "queued", "claimed", "blocked", "uncertain" })
            {
                string reason = state == "blocked" ? "REMOTE_SESSION_MANUAL_PASTE_REQUIRED" : "";
                reply = new DraftSendReceipt(state, reason, peer);
                var receipt = await DraftSendReceipt.SendAsync("draft", "device", false, label, send);
                Require(receipt.state == state && receipt.reason == reason && receipt.targetName == peer
                    && receipt.ok == (state == "inserted" || state == "queued" || state == "claimed"),
                    "Studio receives the full paired receipt: " + state);
            }
            reply = new DraftSendReceipt("blocked", "CLIPBOARD_ONLY", "");
            var guest = await DraftSendReceipt.SendAsync("draft", "", true, label, send);
            Require(!guest.ok && guest.state == "blocked" && guest.reason == "CLIPBOARD_ONLY" && guest.targetName == label,
                "Guest receipt keeps clipboard-only and uses the selected label when the peer omits its name");
            reply = new DraftSendReceipt(null, "", null);
            var noState = await DraftSendReceipt.SendAsync("draft", "device", false, label, send);
            Require(!noState.ok && noState.state == "uncertain", "Missing receipt state cannot claim success");

            foreach (string code in new[] { "INVALID_TEXT", "REQUEST_TOO_LARGE", "CLOUD_LINK_DISABLED", "RECIPIENT_UPDATE_REQUIRED", "DELIVERY_TARGET_CHANGED" })
            {
                var rejection = await DraftSendReceipt.SendAsync("draft", "device", false, label,
                    delegate { throw new InvalidOperationException(code); });
                bool copied;
                string message = DraftPasteFeedback.DescribeFailure(rejection.state, rejection.reason, null, out copied);
                Require(!rejection.ok && rejection.state == "blocked" && rejection.reason == code && rejection.targetName == label
                    && message.Contains("הטיוטה נשמרה") && !message.Contains("בדקו")
                    && (code != "INVALID_TEXT" || message.Contains("ארוך מדי")),
                    "Definite pre-dispatch error explains the refusal: " + code);
            }
            foreach (Exception error in new Exception[] { new TaskCanceledException(), new FormatException("INVALID_TEXT"),
                new InvalidOperationException("DESKTOP_NOT_CONNECTED"), new InvalidOperationException("GUEST_SESSION_EXPIRED") })
            {
                int attempts = 0;
                var ambiguous = await DraftSendReceipt.SendAsync("draft", "device", false, label,
                    delegate { attempts++; throw error; });
                Require(!ambiguous.ok && ambiguous.state == "uncertain" && ambiguous.targetName == label && attempts == 1,
                    "Lost or ambiguous replies do not become definite refusals or trigger retries");
            }
        }

        private static async Task RunRecordingQueueTests()
        {
            var queue = new RecordingQueue();
            var first = await queue.EnterAsync();
            var second = queue.EnterAsync();
            var third = queue.EnterAsync();
            Require(queue.Count == 3 && !second.IsCompleted && !third.IsCompleted,
                "Later recordings wait through the first paste");
            first.Dispose();
            try
            {
                using (await second)
                {
                    Require(queue.Count == 2 && !third.IsCompleted, "Second recording has the next turn");
                    throw new InvalidOperationException("synthetic transcription error");
                }
            }
            catch (InvalidOperationException) { }
            using (await third)
                Require(queue.Count == 1, "A failed clip releases the next recording");
            Require(queue.Count == 0, "The queue drains after delivery");

            var a = await queue.StartTranscriptionAsync();
            var b = await queue.StartTranscriptionAsync();
            var c = queue.StartTranscriptionAsync();
            Require(queue.Count == 3 && !c.IsCompleted, "Two simultaneous recognizers and one waiting");
            var faster = b.WaitForDeliveryAsync();
            using (var thirdClip = await c)
            {
                var last = thirdClip.WaitForDeliveryAsync();
                Require(!faster.IsCompleted && !last.IsCompleted, "Both fast transcripts wait for the first recording");
                await a.WaitForDeliveryAsync();
                Require(!faster.IsCompleted, "The next draft waits through the first delivery");
                a.Dispose();
                await faster;
                Require(!last.IsCompleted && queue.Count == 2, "Third draft waits for the second paste");
                b.Dispose();
                await last;
            }
            Require(queue.Count == 0, "All parallel work drains");
            using (var slow = await queue.StartTranscriptionAsync())
            {
                var failed = await queue.StartTranscriptionAsync();
                failed.Dispose();
                failed.Dispose();
                var next = queue.EnterAsync();
                Require(!next.IsCompleted && queue.Count == 2, "A failure cannot skip an earlier paste");
                slow.Dispose();
                using (await next) { }
            }
            Require(queue.Count == 0, "Interrupted jobs release their slot once");
        }

        private sealed class ProbeReceiver : System.Net.Http.HttpMessageHandler
        {
            public int Calls;
            protected override Task<System.Net.Http.HttpResponseMessage> SendAsync(
                System.Net.Http.HttpRequestMessage request, System.Threading.CancellationToken cancellationToken)
            {
                Calls++;
                return Task.FromResult(new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK));
            }
        }

        private static void RunPreviewReceiverTests()
        {
            var sink = new NativeInsertion();
            IntPtr window;
            var disabled = sink.InsertAtCurrentFocus("fixture", 700, IntPtr.Zero, IntPtr.Zero, out window, () => false);
            Require(disabled.reason == "PREVIEW_PASTE_DISABLED" && window == IntPtr.Zero, "No target lookup after opting out");
            var probe = new ProbeReceiver();
            var preview = new PreviewReceiver(14318, probe);
            bool alive = true;
            Func<bool> running = () => alive;
            const string marker = "TypeBridge listening at http://127.0.0.1:14318";
            const string target = "http://127.0.0.1:14318/api/status";
            using (var client = new System.Net.Http.HttpClient(preview))
            {
                Action<string> blocked = url =>
                {
                    try { client.GetAsync(url).GetAwaiter().GetResult(); }
                    catch (InvalidOperationException e) { if (e.Message == "PREVIEW_NOT_READY") return; throw; }
                    throw new Exception("Unexpected request outside the Preview receiver");
                };
                blocked(target);
                Require(!preview.ObserveOutput(marker + "0", running), "Reject a different port");
                Require(!preview.ObserveOutput(marker, () => false), "Reject an exited receiver");
                blocked(target);
                Require(preview.ObserveOutput(marker, running), "Exact Preview listener");
                blocked("http://127.0.0.1:4318/api/status");
                using (var response = client.GetAsync(target).GetAwaiter().GetResult())
                    Require(response.IsSuccessStatusCode, "Own receiver after binding");
                alive = false;
                blocked(target);
                Require(probe.Calls == 1, "Only an owned Preview request can leave Studio");
            }
        }

        private static void RunLiveRecordingTests()
        {
            var a = new LiveRecording("a", 4);
            var b = new LiveRecording("b", 4);
            a.Append("a", 0, new byte[] { 1, 2 });
            Require(BitConverter.ToString(a.Drain()) == "01-02", "Live chunk delivered once");
            a.Append("a", 2, new byte[] { 3, 4 });
            Require(a.Seal(4, 0), "Complete WAV");
            b.Append("a", 0, new byte[] { 9, 9 });
            b.Append("b", 0, new byte[] { 5, 6, 7, 8 });
            Require(b.Seal(2, 2), "Tail can be trimmed before delivery");
            Require(BitConverter.ToString(a.TakeTail()) == "03-04" && BitConverter.ToString(b.TakeTail()) == "05-06",
                "Late callbacks cannot mix sessions or change a sealed tail");
            var overflow = new LiveRecording("o", 2);
            overflow.Append("o", 0, new byte[4]);
            Require(!overflow.Seal(4, 0), "Overflow requires the original WAV");
            var gap = new LiveRecording("g");
            gap.Append("g", 2, new byte[2]);
            Require(!gap.Seal(4, 0), "Incomplete audio must use the original WAV");
            var lateTrim = new LiveRecording("t");
            lateTrim.Append("t", 0, new byte[4]);
            lateTrim.Drain();
            Require(!lateTrim.Seal(2, 2), "Already sent audio cannot be trimmed remotely");

            var providers = new[] { "elevenlabs" };
            var languages = new[] { "en" };
            Require(DesktopLivePolicy.Upgrade(null, "per_language", languages, "he", "dictation", providers) == "always", "Stock Hebrew profile");
            Require(DesktopLivePolicy.Upgrade(1, "per_language", languages, "he", "dictation", providers) == "per_language", "Explicit language selection");
            Require(DesktopLivePolicy.Upgrade(null, "off", languages, "he", "dictation", providers) == "off", "Full mode retained");
            Require(DesktopLivePolicy.Upgrade(null, "per_language", new[] { "zh" }, "he", "dictation", providers) == "per_language", "Custom list retained");
        }

        private static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    }
}
