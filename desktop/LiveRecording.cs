using System;
using System.Collections.Generic;
using System.IO;

namespace TypeBridge.Desktop
{
    internal static class DesktopLivePolicy
    {
        public static string Upgrade(int? version, string mode, IList<string> languages,
            string language, string operation, IList<string> providers)
        {
            // The old Hebrew default wrote an English-only list on first launch.
            if (!version.HasValue && mode == "per_language" && language == "he" && operation == "dictation"
                && languages != null && languages.Count == 1 && languages[0] == "en"
                && providers != null && providers.Count == 1 && providers[0] == "elevenlabs") return "always";
            return mode;
        }
    }

    // Audio callbacks may arrive after Stop, or after the next recording starts.
    // Match the file and byte offset before accepting a chunk. Any gap, overflow
    // or trim that reaches an already sent chunk requires the full WAV instead.
    internal sealed class LiveRecording
    {
        private readonly string id;
        private readonly long limit;
        private readonly MemoryStream pending = new MemoryStream();
        private long received;
        private bool failed, sealedTail;

        public LiveRecording(string recordingId, long maxBytes = 8 * 1024 * 1024)
        {
            id = recordingId;
            limit = maxBytes;
        }

        public void Append(string recordingId, long offset, byte[] chunk)
        {
            if (id != recordingId || chunk == null || chunk.Length == 0) return;
            lock (pending)
            {
                if (failed || sealedTail) return;
                if (offset != received || pending.Length + chunk.Length > limit)
                {
                    failed = true;
                    return;
                }
                pending.Write(chunk, 0, chunk.Length);
                received += chunk.Length;
            }
        }

        public byte[] Drain()
        {
            lock (pending)
            {
                if (failed) throw new InvalidOperationException("LIVE_INCOMPLETE");
                if (sealedTail) return new byte[0];
                var data = pending.ToArray();
                pending.SetLength(0);
                return data;
            }
        }

        public bool Seal(long expectedBytes, int requestedTrim)
        {
            lock (pending)
            {
                if (sealedTail) return false;
                sealedTail = true;
                long excess = received - expectedBytes;
                if (failed || expectedBytes <= 0 || excess < 0 || excess > pending.Length
                    || (excess > 0 && excess != (requestedTrim & ~1L))) return false;
                pending.SetLength(pending.Length - excess);
                return true;
            }
        }

        public byte[] TakeTail()
        {
            lock (pending)
            {
                if (failed || !sealedTail) throw new InvalidOperationException("LIVE_INCOMPLETE");
                var data = pending.ToArray();
                pending.SetLength(0);
                return data;
            }
        }
    }
}
