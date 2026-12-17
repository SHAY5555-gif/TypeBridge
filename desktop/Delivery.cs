using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace TypeBridge.Desktop
{
    public sealed class InsertionResult
    {
        public string state { get; set; }
        public string reason { get; set; }

        public static InsertionResult Of(string state, string reason)
        {
            return new InsertionResult { state = state, reason = reason };
        }
    }

    // Both Studio send actions serialize this same receipt, including refusals.
    internal sealed class DraftSendReceipt
    {
        public string state { get; private set; }
        public string reason { get; private set; }
        public string targetName { get; private set; }
        public bool ok { get { return state == "inserted" || state == "queued" || state == "claimed"; } }

        public DraftSendReceipt(string state, string reason, string targetName)
        {
            this.state = string.IsNullOrWhiteSpace(state) ? "uncertain" : state;
            this.reason = reason ?? "";
            this.targetName = targetName ?? "";
        }

        internal static async Task<DraftSendReceipt> SendAsync(string text, string targetId, bool useGuest,
            string targetLabel, Func<string, Task<DraftSendReceipt>> send)
        {
            text = (text ?? "").Trim();
            if (text.Length == 0 || text.Length > DeliveryProcessor.MaxTextLength)
                return new DraftSendReceipt("blocked", "INVALID_TEXT", targetLabel);
            if (!useGuest && string.IsNullOrWhiteSpace(targetId))
                return new DraftSendReceipt("blocked", "TARGET_DEVICE_NOT_FOUND", targetLabel);
            try
            {
                var receipt = await send(text);
                if (receipt == null) return new DraftSendReceipt("uncertain", "DELIVERY_NOT_CONFIRMED", targetLabel);
                if (string.IsNullOrWhiteSpace(receipt.targetName)) receipt.targetName = targetLabel ?? "";
                return receipt;
            }
            catch (Exception error)
            {
                // Only these service errors precede both delivery routes. Auth and offline
                // errors may instead come from the queue after a fast send lost its reply.
                switch (error is InvalidOperationException ? error.Message : null)
                {
                    case "INVALID_TEXT":
                    case "REQUEST_TOO_LARGE":
                    case "CLOUD_LINK_DISABLED":
                    case "DELIVERY_TARGET_CHANGED":
                    case "RECIPIENT_UPDATE_REQUIRED":
                        return new DraftSendReceipt("blocked", error.Message, targetLabel);
                    case "GUEST_SESSION_EXPIRED":
                    case "GUEST_SESSION_REVOKED":
                    case "GUEST_SESSION_NOT_FOUND":
                        return new DraftSendReceipt("uncertain", error.Message, targetLabel);
                    default:
                        return new DraftSendReceipt("uncertain", "DELIVERY_NOT_CONFIRMED", targetLabel);
                }
            }
        }
    }

    internal static class DraftPasteFeedback
    {
        // Only fresh local dictation supplies a clipboard writer. A paired receipt
        // describes the receiver's clipboard, never the sender's.
        internal static string DescribeFailure(string state, string reason, Func<bool> copyLocalDraft, out bool copied)
        {
            copied = false;
            if (state != "blocked") return "הטיוטה נשמרה. בדקו בשדה היעד אם הטקסט כבר הודבק.";

            switch (reason)
            {
                case "REMOTE_SESSION_MANUAL_PASTE_REQUIRED":
                case "REMOTE_SESSION_TARGET_UNKNOWN":
                    return "לא הודבק. לחצו על \"העתק\" בטיוטה והדביקו ידנית בשדה היעד.";
                case "CLIPBOARD_ONLY":
                    return "הטקסט הועתק ללוח במכשיר היעד, אך לא הודבק.";
                case "REQUEST_TOO_LARGE":
                    return "בקשת השליחה גדולה מדי. הטיוטה נשמרה.";
                case "NO_INPUT_FIELD":
                case "NO_EDITABLE_INPUT_FIELD":
                case "UNSUPPORTED_INPUT_FIELD":
                case "WINDOW_REJECTED_INPUT":
                case "DISABLED_INPUT_FIELD":
                    copied = copyLocalDraft != null && copyLocalDraft();
                    break;
            }

            string detail = ExplainRefusal(reason);
            if (copied) return "הטקסט הועתק ללוח. " + detail;
            return (detail ?? "לא הודבק.") + " הטיוטה נשמרה.";
        }

        internal static string ExplainRefusal(string reason)
        {
            switch (reason)
            {
                case "PASSWORD_FIELD": return "לא ניתן להדביק בשדה סיסמה.";
                case "READ_ONLY_INPUT_FIELD": return "השדה לקריאה בלבד.";
                case "NO_INPUT_FIELD":
                case "NO_EDITABLE_INPUT_FIELD": return "לא נמצא שדה טקסט לעריכה.";
                case "DISABLED_INPUT_FIELD": return "שדה היעד מושבת.";
                case "MODIFIER_KEY_HELD": return "שחררו את מקשי Ctrl, Alt או Shift.";
                case "PREVIEW_PASTE_DISABLED": return "ההדבקה האוטומטית כבויה.";
                case "FOCUS_CHANGED": return "שדה הכתיבה התחלף בזמן השליחה.";
                case "UNSUPPORTED_INPUT_FIELD": return "היישום הזה אינו תומך בהדבקה בטוחה.";
                case "WINDOW_REJECTED_INPUT": return "היישום דחה את הקלט או פועל בהרשאה גבוהה יותר.";
                case "INVALID_TEXT": return "טקסט הטיוטה ריק או ארוך מדי לשליחה.";
                case "CLOUD_LINK_DISABLED": return "החיבור למכשירים דרך הענן אינו פעיל.";
                case "TARGET_DEVICE_NOT_FOUND": return "מחשב היעד שנבחר אינו זמין בחשבון.";
                case "DELIVERY_TARGET_CHANGED": return "מחשב היעד השתנה. הטקסט לא נשלח.";
                case "RECIPIENT_UPDATE_REQUIRED":
                case "RECIPIENT_KEY_REQUIRED": return "מחשב היעד דורש גרסה עדכנית לקבלת טקסט מוצפן.";
                case "RECEIVER_PAUSED": return "ההדבקה במחשב היעד מושהית כרגע.";
                default: return null;
            }
        }
    }

    public interface ITextSink
    {
        InsertionResult Insert(string text);
    }

    public interface IDeliveryJournal
    {
        InsertionResult Find(string id);
        void Save(string id, InsertionResult result);
    }

    public sealed class DeliveryProcessor
    {
        public const int MaxTextLength = 2000000;
        private readonly ITextSink sink;
        private readonly IDeliveryJournal journal;

        public DeliveryProcessor(ITextSink sink, IDeliveryJournal journal)
        {
            this.sink = sink;
            this.journal = journal;
        }

        public InsertionResult Deliver(string id, string text)
        {
            if (id == null || !Regex.IsMatch(id, "^[a-zA-Z0-9-]{8,80}$"))
                return InsertionResult.Of("blocked", "INVALID_DELIVERY_ID");
            InsertionResult previous = journal.Find(id);
            if (previous != null) return previous;
            if (String.IsNullOrWhiteSpace(text) || text.Length > MaxTextLength)
                return InsertionResult.Of("blocked", "INVALID_TEXT");
            foreach (char character in text)
            {
                if (Char.IsControl(character) && character != '\r' && character != '\n' && character != '\t')
                    return InsertionResult.Of("blocked", "CONTROL_CHARACTERS");
            }
            // Persist intent before touching the keyboard. A restart cannot replay an ambiguous delivery.
            journal.Save(id, InsertionResult.Of("uncertain", "INTERRUPTED_DELIVERY"));
            InsertionResult result;
            try { result = sink.Insert(text); }
            catch { result = InsertionResult.Of("uncertain", "INSERTION_INTERRUPTED"); }
            journal.Save(id, result);
            return result;
        }
    }

    public sealed class FileDeliveryJournal : IDeliveryJournal
    {
        private readonly string filename;
        private readonly Dictionary<string, InsertionResult> deliveries = new Dictionary<string, InsertionResult>();

        public FileDeliveryJournal(string filename)
        {
            this.filename = filename;
            if (!File.Exists(filename)) return;
            foreach (string line in File.ReadLines(filename))
            {
                string[] fields = line.Split('\t');
                if (fields.Length == 3) deliveries[fields[0]] = InsertionResult.Of(fields[1], fields[2]);
            }
        }

        public InsertionResult Find(string id)
        {
            InsertionResult value;
            return deliveries.TryGetValue(id, out value) ? value : null;
        }

        public void Save(string id, InsertionResult result)
        {
            using (var stream = new FileStream(filename, FileMode.Append, FileAccess.Write, FileShare.Read, 4096, FileOptions.WriteThrough))
            using (var writer = new StreamWriter(stream, new UTF8Encoding(false)))
                writer.WriteLine(id + "\t" + result.state + "\t" + result.reason);
            deliveries[id] = result;
        }
    }
}
