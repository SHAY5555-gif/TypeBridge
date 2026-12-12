using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Speech.AudioFormat;
using System.Speech.Recognition;
using System.Threading;

namespace TypeBridge.Desktop;

/// <summary>
/// Thread-safe bounded PCM stream with seekable stubs required by System.Speech's SetInputToAudioStream.
/// </summary>
public sealed class PipePcmStream : Stream
{
    private const int DefaultMaxQueuedChunks = 160; // ~8 seconds at 50ms/chunk
    private readonly object sync = new();
    private readonly Queue<byte[]> chunks = new();
    private readonly int maxQueuedChunks;
    private byte[] currentChunk;
    private int currentOffset;
    private bool completed;
    private long totalBytesPushed;
    private long totalBytesRead;
    private int droppedChunkCount;

    public PipePcmStream(int maxQueuedChunks = DefaultMaxQueuedChunks)
    {
        this.maxQueuedChunks = Math.Max(4, maxQueuedChunks);
    }

    public long TotalBytesPushed => Interlocked.Read(ref totalBytesPushed);
    public long TotalBytesRead => Interlocked.Read(ref totalBytesRead);
    public int DroppedChunkCount => Volatile.Read(ref droppedChunkCount);

    public override bool CanRead => true;
    public override bool CanSeek => true;
    public override bool CanWrite => false;
    public override long Length => Interlocked.Read(ref totalBytesRead) + (1024L * 1024 * 1024);

    public override long Position
    {
        get => Interlocked.Read(ref totalBytesRead);
        set { }
    }

    public void Push(byte[] pcm, int length)
    {
        if (pcm == null || length <= 0) return;
        int copyLen = Math.Min(length, pcm.Length);
        var copy = new byte[copyLen];
        Buffer.BlockCopy(pcm, 0, copy, 0, copyLen);

        lock (sync)
        {
            if (completed) return;
            while (chunks.Count >= maxQueuedChunks)
            {
                chunks.Dequeue();
                Interlocked.Increment(ref droppedChunkCount);
            }
            chunks.Enqueue(copy);
            Interlocked.Add(ref totalBytesPushed, copyLen);
            Monitor.PulseAll(sync);
        }
    }

    public void Complete()
    {
        lock (sync)
        {
            if (completed) return;
            completed = true;
            Monitor.PulseAll(sync);
        }
    }

    public override int Read(byte[] buffer, int offset, int count)
    {
        if (buffer == null) throw new ArgumentNullException(nameof(buffer));
        if (offset < 0 || count < 0 || offset + count > buffer.Length) throw new ArgumentOutOfRangeException(nameof(count));
        if (count == 0) return 0;

        int written = 0;
        lock (sync)
        {
            while (written < count)
            {
                if (currentChunk == null)
                {
                    while (chunks.Count == 0 && !completed)
                    {
                        Monitor.Wait(sync);
                    }
                    if (chunks.Count == 0 && completed)
                    {
                        break;
                    }
                    currentChunk = chunks.Dequeue();
                    currentOffset = 0;
                }

                int avail = currentChunk.Length - currentOffset;
                int take = Math.Min(avail, count - written);
                Buffer.BlockCopy(currentChunk, currentOffset, buffer, offset + written, take);
                currentOffset += take;
                written += take;

                if (currentOffset >= currentChunk.Length)
                {
                    currentChunk = null;
                    currentOffset = 0;
                }
            }
        }

        if (written > 0)
        {
            Interlocked.Add(ref totalBytesRead, written);
        }
        return written;
    }

    public override long Seek(long offset, SeekOrigin origin) => Interlocked.Read(ref totalBytesRead);
    public override void SetLength(long value) { }
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override void Flush() { }
}

public sealed class VoiceWordToken
{
    public string Text { get; init; } = "";
    public float Confidence { get; init; }
}

public sealed class VoicePhraseCandidate
{
    public string GrammarName { get; init; } = "";
    public string Text { get; init; } = "";
    public float Confidence { get; init; }
    public IReadOnlyList<VoiceWordToken> Words { get; init; } = Array.Empty<VoiceWordToken>();
}

public sealed class VoiceWakeEvaluation
{
    public bool Matched { get; init; }
    public bool HasTrailingSpeech { get; init; }
    public string GrammarName { get; init; } = "";
    public string MatchedText { get; init; } = "";
    public float Confidence { get; init; }
}

public sealed class VoiceStopEvaluation
{
    public bool Matched { get; init; }
    public bool IsStandaloneStop { get; init; }
    public string GrammarName { get; init; } = "";
    public string MatchedText { get; init; } = "";
    public float Confidence { get; init; }
}

public sealed class VoiceWakeEvent
{
    public int PreRollBytes { get; init; }
    public string MatchedText { get; init; } = "";
    public float Confidence { get; init; }
    public bool HasTrailingSpeech { get; init; }
    public bool AlsoMatchedStopInSameUtterance { get; init; }
}

public sealed class VoiceStopEvent
{
    public int TrimTailBytes { get; init; }
    public string MatchedText { get; init; } = "";
    public float Confidence { get; init; }
    public bool IsStandaloneStop { get; init; }
}

/// <summary>
/// Normalized voice wake/stop phrase configuration plus expanded SAPI grammar choices and token match patterns.
/// </summary>
public sealed class VoiceCommandConfig
{
    public const string DefaultWakePhrase = "Bridgy";
    public const string DefaultStopPhrase = "that's it";
    public const int MaxPhraseCount = 12;
    public const int MaxPhraseLength = 60;

    private static readonly char[] PhraseSeparators = { ',', ';', '\r', '\n', '|' };
    private static readonly char[] OuterTrimChars = { ' ', '\t', '"', '\'', '״', '׳' };

    private static readonly Dictionary<string, string[]> KnownPhraseExpansions = new(StringComparer.OrdinalIgnoreCase)
    {
        ["bridgy"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["bridgie"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["bridgey"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["bridge e"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["ברידג'י"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["בריג'י"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["ברידגי"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },
        ["בריגי"] = new[] { "bridgy", "bridgie", "bridgey", "bridge e" },

        ["typebridge"] = new[] { "type bridge", "typebridge" },
        ["type bridge"] = new[] { "type bridge", "typebridge" },
        ["טייפ ברידג"] = new[] { "type bridge", "typebridge" },
        ["טייפברידג"] = new[] { "type bridge", "typebridge" },
        ["טייפ בריג"] = new[] { "type bridge", "typebridge" },
        ["טייפבריג"] = new[] { "type bridge", "typebridge" },

        ["that's it"] = new[] { "that's it", "thats it", "that is it" },
        ["thats it"] = new[] { "that's it", "thats it", "that is it" },
        ["that is it"] = new[] { "that's it", "thats it", "that is it" },
        ["דאטס איט"] = new[] { "that's it", "thats it", "that is it" },
        ["דאט'ס איט"] = new[] { "that's it", "thats it", "that is it" },
        ["דטס איט"] = new[] { "that's it", "thats it", "that is it" },
        ["דאתס איט"] = new[] { "that's it", "thats it", "that is it" },
        ["זאטס איט"] = new[] { "that's it", "thats it", "that is it" },
        ["תאט'ס איט"] = new[] { "that's it", "thats it", "that is it" },
        ["תאטס איט"] = new[] { "that's it", "thats it", "that is it" },

        ["i finished"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish", "i am finish", "i'm finish" },
        ["i am finished"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish", "i am finish", "i'm finish" },
        ["i'm finished"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish", "i am finish", "i'm finish" },
        ["im finished"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish", "i am finish", "i'm finish" },
        ["i finish"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish", "i am finish", "i'm finish" },
        ["finished"] = new[] { "finished", "finish", "i finished", "i am finished", "i'm finished", "im finished", "i finish" },
        ["finish"] = new[] { "finished", "finish", "i finished", "i am finished", "i'm finished", "im finished", "i finish" },
        ["איי פינישד"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish" },
        ["איים פינישד"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish" },
        ["אי אם פינישד"] = new[] { "i finished", "i am finished", "i'm finished", "im finished", "i finish" },
        ["פינישד"] = new[] { "finished", "finish", "i finished", "i am finished", "i'm finished" },
        ["אני סיימתי"] = new[] { "ani siyamti", "i finished", "i am finished" },

        ["זהו"] = new[] { "zehu", "zeho" },
        ["סיימתי"] = new[] { "siyamti", "siamti" },
        ["התחל"] = new[] { "hatkhel", "hatchil", "start" },
    };

    public static VoiceCommandConfig Default { get; } = Create(DefaultWakePhrase, DefaultStopPhrase);

    public string WakePhraseRaw { get; init; } = DefaultWakePhrase;
    public string StopPhraseRaw { get; init; } = DefaultStopPhrase;
    public string PrimaryWakeDisplay { get; init; } = DefaultWakePhrase;
    public string PrimaryStopDisplay { get; init; } = DefaultStopPhrase;
    public string ConfigKey { get; init; } = "";
    public IReadOnlyList<string> SapiWakeChoices { get; init; } = Array.Empty<string>();
    public IReadOnlyList<string> SapiStopExactChoices { get; init; } = Array.Empty<string>();
    public IReadOnlyList<string> SapiStopSuffixChoices { get; init; } = Array.Empty<string>();
    public IReadOnlyList<string[]> WakeTokenPatterns { get; init; } = Array.Empty<string[]>();
    public IReadOnlyList<string[]> StopTokenPatterns { get; init; } = Array.Empty<string[]>();
    public bool IncludesLegacyFinishedPattern { get; init; }

    public static IReadOnlyList<string> ParsePhraseList(string raw)
    {
        var result = new List<string>();
        if (string.IsNullOrWhiteSpace(raw)) return result;

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string part in raw.Split(PhraseSeparators, StringSplitOptions.RemoveEmptyEntries))
        {
            string trimmed = part.Trim(OuterTrimChars);
            if (string.IsNullOrWhiteSpace(trimmed)) continue;
            string collapsed = string.Join(" ", trimmed.Split((char[])null, StringSplitOptions.RemoveEmptyEntries))
                .Replace('’', '\'')
                .Replace('׳', '\'')
                .Trim(OuterTrimChars);
            if (collapsed.Length > MaxPhraseLength)
            {
                collapsed = collapsed.Substring(0, MaxPhraseLength).Trim(OuterTrimChars);
            }
            if (string.IsNullOrWhiteSpace(collapsed)) continue;
            // Ensure at least one phonetic/alphanumeric character survives
            if (!HasRecognizableChars(collapsed)) continue;
            if (!seen.Add(collapsed)) continue;
            result.Add(collapsed);
            if (result.Count >= MaxPhraseCount) break;
        }
        return result;
    }

    private static bool HasRecognizableChars(string phrase)
    {
        foreach (string v in ExpandSinglePhrase(phrase))
        {
            if (ExtractNormalizedWords(v).Length > 0) return true;
        }
        return false;
    }

    public static string NormalizeWakePhrase(string raw)
    {
        var parsed = ParsePhraseList(raw);
        return parsed.Count > 0 ? string.Join(", ", parsed) : DefaultWakePhrase;
    }

    public static string NormalizeStopPhrase(string raw)
    {
        var parsed = ParsePhraseList(raw);
        return parsed.Count > 0 ? string.Join(", ", parsed) : DefaultStopPhrase;
    }

    public static VoiceCommandConfig Create(string wakeRaw, string stopRaw)
    {
        var wakeItems = ParsePhraseList(wakeRaw);
        if (wakeItems.Count == 0) wakeItems = new[] { DefaultWakePhrase };
        var stopItems = ParsePhraseList(stopRaw);
        if (stopItems.Count == 0) stopItems = new[] { DefaultStopPhrase };

        string normWake = string.Join(", ", wakeItems);
        string normStop = string.Join(", ", stopItems);

        var wakeVariants = new List<string>();
        var wakeSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void AddWakeVariant(string v)
        {
            if (string.IsNullOrWhiteSpace(v)) return;
            string norm = string.Join(" ", v.Split((char[])null, StringSplitOptions.RemoveEmptyEntries));
            if (ExtractNormalizedWords(norm).Length == 0) return;
            if (wakeSeen.Add(norm)) wakeVariants.Add(norm);
        }

        foreach (string item in wakeItems)
        {
            foreach (string v in ExpandSinglePhrase(item))
            {
                AddWakeVariant(v);
            }
        }

        var sapiWakeChoices = new List<string>();
        var sapiWakeSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void AddSapiWake(string s)
        {
            if (!string.IsNullOrWhiteSpace(s) && sapiWakeSeen.Add(s)) sapiWakeChoices.Add(s);
        }
        foreach (string v in wakeVariants)
        {
            AddSapiWake(v);
            string lower = v.ToLowerInvariant();
            if (!lower.StartsWith("hey ", StringComparison.Ordinal)
                && !lower.StartsWith("ok ", StringComparison.Ordinal)
                && !lower.StartsWith("okay ", StringComparison.Ordinal)
                && !lower.StartsWith("hi ", StringComparison.Ordinal))
            {
                AddSapiWake("hey " + v);
                AddSapiWake("ok " + v);
                AddSapiWake("okay " + v);
            }
        }

        var stopExactChoices = new List<string>();
        var stopExactSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var stopSuffixChoices = new List<string>();
        var stopSuffixSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var stopPatternVariants = new List<string>();
        var stopPatternSeen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        bool includesLegacyFinished = false;

        foreach (string item in stopItems)
        {
            string key = NormalizeKey(item);
            bool isFinishedPreset = key is "i finished" or "i am finished" or "i'm finished" or "im finished" or "i finish"
                or "איי פינישד" or "איים פינישד" or "אי אם פינישד" or "אני סיימתי";
            bool isExplicitSingleFinished = key is "finished" or "finish" or "פינישד";
            if (isFinishedPreset || isExplicitSingleFinished)
            {
                includesLegacyFinished = true;
            }

            foreach (string v in ExpandSinglePhrase(item))
            {
                var tokens = ExtractNormalizedWords(v);
                if (tokens.Length == 0) continue;

                if (stopPatternSeen.Add(v)) stopPatternVariants.Add(v);
                if (stopExactSeen.Add(v)) stopExactChoices.Add(v);

                if (!v.StartsWith("and ", StringComparison.OrdinalIgnoreCase))
                {
                    string withAnd = "and " + v;
                    if (stopExactSeen.Add(withAnd)) stopExactChoices.Add(withAnd);
                }

                // Keep bare "finished"/"finish" out of stop_suffix unless explicitly configured as a single-word phrase
                bool skipBareFinishedSuffix = isFinishedPreset && tokens.Length == 1 && (tokens[0] == "finished" || tokens[0] == "finish");
                if (!skipBareFinishedSuffix && stopSuffixSeen.Add(v))
                {
                    stopSuffixChoices.Add(v);
                }
            }
        }

        if (includesLegacyFinished && stopExactSeen.Add("finished"))
        {
            stopExactChoices.Add("finished");
        }
        if (stopSuffixChoices.Count == 0 && stopExactChoices.Count > 0)
        {
            foreach (string s in stopExactChoices)
            {
                if (stopSuffixSeen.Add(s)) stopSuffixChoices.Add(s);
            }
        }

        var wakePatterns = BuildTokenPatterns(wakeVariants);
        var stopPatterns = BuildTokenPatterns(stopPatternVariants);

        return new VoiceCommandConfig
        {
            WakePhraseRaw = normWake,
            StopPhraseRaw = normStop,
            PrimaryWakeDisplay = wakeItems[0],
            PrimaryStopDisplay = stopItems[0],
            ConfigKey = $"{normWake}\u001F{normStop}",
            SapiWakeChoices = sapiWakeChoices,
            SapiStopExactChoices = stopExactChoices,
            SapiStopSuffixChoices = stopSuffixChoices,
            WakeTokenPatterns = wakePatterns,
            StopTokenPatterns = stopPatterns,
            IncludesLegacyFinishedPattern = includesLegacyFinished,
        };
    }

    private static string NormalizeKey(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        string cleaned = text.Trim().Replace('’', '\'').Replace('׳', '\'').Replace('-', ' ');
        return string.Join(" ", cleaned.Split((char[])null, StringSplitOptions.RemoveEmptyEntries)).ToLowerInvariant();
    }

    private static IReadOnlyList<string> ExpandSinglePhrase(string phrase)
    {
        var results = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Add(string s)
        {
            if (string.IsNullOrWhiteSpace(s)) return;
            string cleaned = string.Join(" ", s.Split((char[])null, StringSplitOptions.RemoveEmptyEntries));
            if (ExtractNormalizedWords(cleaned).Length == 0) return;
            if (seen.Add(cleaned)) results.Add(cleaned);
        }

        string key = NormalizeKey(phrase);
        if (KnownPhraseExpansions.TryGetValue(key, out var preset)
            || KnownPhraseExpansions.TryGetValue(key.Replace("'", ""), out preset))
        {
            foreach (string p in preset) Add(p);
            return results;
        }

        if (ContainsHebrew(phrase))
        {
            Add(TransliterateHebrewToLatin(phrase));
            return results;
        }

        // Split CamelCase so "StartNow" also recognizes "start now"
        string spacedCamel = SplitCamelCase(phrase);
        foreach (string rawForm in new[] { phrase, phrase.Replace('-', ' '), spacedCamel })
        {
            string latin = SanitizeForSapi(rawForm);
            Add(latin);
            if (latin.Contains('\''))
            {
                Add(latin.Replace("'", ""));
            }
            var tokens = ExtractNormalizedWords(latin);
            if (tokens.Length == 1 && IsConsonantYWord(tokens[0]))
            {
                string stem = tokens[0].Substring(0, tokens[0].Length - 1);
                Add(stem + "ie");
                Add(stem + "ey");
            }
        }
        return results;
    }

    private static bool ContainsHebrew(string s)
    {
        foreach (char c in s)
        {
            if (c >= '\u0590' && c <= '\u05FF') return true;
        }
        return false;
    }

    private static string TransliterateHebrewToLatin(string input)
    {
        var sb = new System.Text.StringBuilder(input.Length * 2);
        foreach (char c in input)
        {
            switch (c)
            {
                case 'א': case 'ע': sb.Append('a'); break;
                case 'ב': sb.Append('b'); break;
                case 'ג': sb.Append('g'); break;
                case 'ד': sb.Append('d'); break;
                case 'ה': sb.Append('h'); break;
                case 'ו': sb.Append('o'); break;
                case 'ז': sb.Append('z'); break;
                case 'ח': sb.Append("kh"); break;
                case 'ט': case 'ת': sb.Append('t'); break;
                case 'י': sb.Append('i'); break;
                case 'כ': case 'ך': case 'ק': sb.Append('k'); break;
                case 'ל': sb.Append('l'); break;
                case 'מ': case 'ם': sb.Append('m'); break;
                case 'נ': case 'ן': sb.Append('n'); break;
                case 'ס': sb.Append('s'); break;
                case 'פ': case 'ף': sb.Append('p'); break;
                case 'צ': case 'ץ': sb.Append("ts"); break;
                case 'ר': sb.Append('r'); break;
                case 'ש': sb.Append("sh"); break;
                case '-': case ' ': case '\t': sb.Append(' '); break;
                default:
                    if (char.IsLetterOrDigit(c) && c < '\u0590') sb.Append(char.ToLowerInvariant(c));
                    break;
            }
        }
        return string.Join(" ", sb.ToString().Split((char[])null, StringSplitOptions.RemoveEmptyEntries));
    }

    private static string SplitCamelCase(string input)
    {
        if (string.IsNullOrEmpty(input)) return "";
        var sb = new System.Text.StringBuilder(input.Length + 4);
        for (int i = 0; i < input.Length; i++)
        {
            char c = input[i];
            if (i > 0 && char.IsUpper(c) && char.IsLower(input[i - 1]))
            {
                sb.Append(' ');
            }
            sb.Append(c);
        }
        return sb.ToString();
    }

    private static string SanitizeForSapi(string input)
    {
        if (string.IsNullOrWhiteSpace(input)) return "";
        var sb = new System.Text.StringBuilder(input.Length);
        foreach (char c in input)
        {
            if (char.IsLetterOrDigit(c) || c == '\'') sb.Append(char.ToLowerInvariant(c));
            else if (c == '’' || c == '׳') sb.Append('\'');
            else sb.Append(' ');
        }
        return string.Join(" ", sb.ToString().Split((char[])null, StringSplitOptions.RemoveEmptyEntries));
    }

    private static bool IsConsonantYWord(string token)
    {
        if (string.IsNullOrEmpty(token) || token.Length < 4 || token[^1] != 'y') return false;
        char prev = token[^2];
        return prev is >= 'a' and <= 'z' && prev is not ('a' or 'e' or 'i' or 'o' or 'u');
    }

    private static string[] ExtractNormalizedWords(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return Array.Empty<string>();
        var list = new List<string>();
        foreach (string part in text.Split(new[] { ' ', '-', '\t' }, StringSplitOptions.RemoveEmptyEntries))
        {
            string tok = VoiceCommandMatcher.CleanToken(part);
            if (tok.Length > 0) list.Add(tok);
        }
        return list.ToArray();
    }

    private static IReadOnlyList<string[]> BuildTokenPatterns(IEnumerable<string> variants)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var patterns = new List<string[]>();
        foreach (string v in variants)
        {
            string[] tokens = ExtractNormalizedWords(v);
            if (tokens.Length == 0) continue;
            string sig = string.Join("\0", tokens);
            if (seen.Add(sig)) patterns.Add(tokens);

            string joined = string.Concat(tokens);
            if (tokens.Length > 1 && joined.Length > 0 && seen.Add(joined))
            {
                patterns.Add(new[] { joined });
            }
        }
        return patterns
            .OrderByDescending(p => p.Length)
            .ThenByDescending(p => p.Sum(t => t.Length))
            .ToArray();
    }
}

/// <summary>
/// Pure matcher for offline English wake/stop phrase detection on SAPI results and alternates.
/// </summary>
public static class VoiceCommandMatcher
{
    private static readonly HashSet<string> WakeGreetings = new(StringComparer.OrdinalIgnoreCase)
    {
        "hey", "ok", "okay", "hi"
    };

    private static readonly HashSet<string> StopNegations = new(StringComparer.OrdinalIgnoreCase)
    {
        "not", "dont", "don't", "never"
    };

    public static readonly HashSet<string> ClauseGuardBeforeFinished = new(StringComparer.OrdinalIgnoreCase)
    {
        "is", "was", "are", "were", "be", "been", "being", "not", "almost", "nearly", "already",
        "have", "has", "had", "we", "they", "you", "he", "she", "it",
        "build", "builders", "work", "job", "task", "project", "meeting", "upload", "download", "test", "code", "file"
    };

    public static string CleanToken(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        var chars = new List<char>(text.Length);
        foreach (char c in text)
        {
            if (char.IsLetterOrDigit(c) || c == '\'') chars.Add(char.ToLowerInvariant(c));
        }
        return new string(chars.ToArray());
    }

    private static List<(string Token, float Conf)> ExtractWords(VoicePhraseCandidate phrase)
    {
        var words = new List<(string Token, float Conf)>();
        if (phrase?.Words != null && phrase.Words.Count > 0)
        {
            foreach (var w in phrase.Words)
            {
                string tok = CleanToken(w?.Text);
                if (tok.Length > 0) words.Add((tok, w.Confidence));
            }
            return words;
        }
        if (!string.IsNullOrWhiteSpace(phrase?.Text))
        {
            foreach (string raw in phrase.Text.Split(' ', StringSplitOptions.RemoveEmptyEntries))
            {
                string tok = CleanToken(raw);
                if (tok.Length > 0) words.Add((tok, phrase.Confidence));
            }
        }
        return words;
    }

    private static bool MatchSliceStats(
        List<(string Token, float Conf)> words,
        int startIndex,
        string[] pattern,
        out float minConf,
        out float maxConf,
        out float avgConf)
    {
        minConf = 1.0f;
        maxConf = 0.0f;
        avgConf = 0.0f;
        if (pattern == null || pattern.Length == 0 || startIndex < 0 || startIndex + pattern.Length > words.Count)
            return false;

        float sum = 0.0f;
        for (int i = 0; i < pattern.Length; i++)
        {
            var entry = words[startIndex + i];
            if (!string.Equals(entry.Token, pattern[i], StringComparison.Ordinal))
                return false;
            if (entry.Conf < minConf) minConf = entry.Conf;
            if (entry.Conf > maxConf) maxConf = entry.Conf;
            sum += entry.Conf;
        }
        avgConf = sum / pattern.Length;
        return true;
    }

    private static bool TryMatchWakePrefix(
        List<(string Token, float Conf)> words,
        IReadOnlyList<string[]> patterns,
        out int wakeEndIndex,
        out int patternLen,
        out float minConf,
        out float maxConf,
        out float avgConf)
    {
        wakeEndIndex = 0;
        patternLen = 0;
        minConf = 0f;
        maxConf = 0f;
        avgConf = 0f;

        if (words.Count == 0 || patterns == null) return false;

        foreach (string[] pat in patterns)
        {
            if (MatchSliceStats(words, 0, pat, out minConf, out maxConf, out avgConf))
            {
                wakeEndIndex = pat.Length;
                patternLen = pat.Length;
                return true;
            }
        }

        if (words.Count >= 2 && WakeGreetings.Contains(words[0].Token))
        {
            foreach (string[] pat in patterns)
            {
                if (MatchSliceStats(words, 1, pat, out minConf, out maxConf, out avgConf))
                {
                    wakeEndIndex = 1 + pat.Length;
                    patternLen = pat.Length;
                    return true;
                }
            }
        }

        return false;
    }

    public static VoiceWakeEvaluation EvaluateWake(
        IReadOnlyList<VoicePhraseCandidate> candidates,
        bool isHypothesis,
        VoiceCommandConfig config = null)
    {
        if (candidates == null || candidates.Count == 0)
            return new VoiceWakeEvaluation { Matched = false };

        config ??= VoiceCommandConfig.Default;

        foreach (var phrase in candidates)
        {
            if (phrase == null) continue;
            string gName = phrase.GrammarName ?? "";
            var words = ExtractWords(phrase);
            if (words.Count == 0) continue;

            if (!TryMatchWakePrefix(words, config.WakeTokenPatterns, out int wakeEndIndex, out int patLen, out float minConf, out float maxConf, out float avgConf))
                continue;

            if (isHypothesis)
            {
                bool confOk = patLen == 1
                    ? maxConf >= 0.68f
                    : (avgConf >= 0.56f && maxConf >= 0.65f && minConf >= 0.30f);

                // Fire early mid-utterance ONLY once speech continues past the wake phrase itself
                if (confOk && words.Count > wakeEndIndex)
                {
                    return new VoiceWakeEvaluation
                    {
                        Matched = true,
                        HasTrailingSpeech = true,
                        GrammarName = gName,
                        MatchedText = phrase.Text ?? "",
                        Confidence = phrase.Confidence,
                    };
                }
                continue;
            }

            if (gName is "wake_exact" or "wake_prefix" or "wake_and_stop")
            {
                if (maxConf >= 0.48f && avgConf >= 0.42f && phrase.Confidence >= 0.30f)
                {
                    bool trailing = gName != "wake_exact" && words.Count > wakeEndIndex;
                    return new VoiceWakeEvaluation
                    {
                        Matched = true,
                        HasTrailingSpeech = trailing,
                        GrammarName = gName,
                        MatchedText = phrase.Text ?? "",
                        Confidence = phrase.Confidence,
                    };
                }
                continue;
            }

            bool fallbackOk = patLen == 1
                ? maxConf >= 0.55f
                : (avgConf >= 0.46f && maxConf >= 0.52f && minConf >= 0.30f);
            if (fallbackOk)
            {
                return new VoiceWakeEvaluation
                {
                    Matched = true,
                    HasTrailingSpeech = words.Count > wakeEndIndex,
                    GrammarName = gName,
                    MatchedText = phrase.Text ?? "",
                    Confidence = phrase.Confidence,
                };
            }
        }

        return new VoiceWakeEvaluation { Matched = false };
    }

    public static VoiceStopEvaluation EvaluateStop(
        IReadOnlyList<VoicePhraseCandidate> candidates,
        VoiceCommandConfig config = null)
    {
        if (candidates == null || candidates.Count == 0)
            return new VoiceStopEvaluation { Matched = false };

        config ??= VoiceCommandConfig.Default;

        foreach (var phrase in candidates)
        {
            if (phrase == null) continue;
            string gName = phrase.GrammarName ?? "";
            var words = ExtractWords(phrase);
            int n = words.Count;
            if (n == 0) continue;

            bool matchedPattern = false;
            int k = 0;
            float minConf = 0f, maxConf = 0f, avgConf = 0f;

            foreach (string[] pat in config.StopTokenPatterns)
            {
                if (pat.Length > n) continue;
                int startIdx = n - pat.Length;
                if (!MatchSliceStats(words, startIdx, pat, out minConf, out maxConf, out avgConf))
                    continue;

                if (n > pat.Length && StopNegations.Contains(words[startIdx - 1].Token))
                    continue;

                if (pat.Length == 1 && (pat[0] == "finished" || pat[0] == "finish")
                    && n >= 2 && ClauseGuardBeforeFinished.Contains(words[n - 2].Token))
                    continue;

                matchedPattern = true;
                k = pat.Length;
                break;
            }

            if (matchedPattern)
            {
                if (gName == "stop_exact")
                {
                    if (maxConf >= 0.45f && avgConf >= 0.40f)
                    {
                        return new VoiceStopEvaluation
                        {
                            Matched = true,
                            IsStandaloneStop = true,
                            GrammarName = gName,
                            MatchedText = phrase.Text ?? "",
                            Confidence = phrase.Confidence,
                        };
                    }
                    continue;
                }

                if (gName is "stop_suffix" or "wake_and_stop")
                {
                    if (maxConf >= 0.48f && avgConf >= 0.42f && phrase.Confidence >= 0.30f)
                    {
                        bool standalone = (n == k) || (n == k + 1 && words[0].Token == "and");
                        return new VoiceStopEvaluation
                        {
                            Matched = true,
                            IsStandaloneStop = standalone,
                            GrammarName = gName,
                            MatchedText = phrase.Text ?? "",
                            Confidence = phrase.Confidence,
                        };
                    }
                    continue;
                }

                bool dictationOk;
                if (k == 1)
                {
                    dictationOk = (n == 1 && maxConf >= 0.58f)
                        || (n >= 2 && maxConf >= 0.55f && words[n - 2].Conf < 0.45f);
                }
                else
                {
                    dictationOk = maxConf >= 0.52f && avgConf >= 0.45f && (k >= 3 || minConf >= 0.25f);
                }

                if (dictationOk)
                {
                    bool standalone = (n == k) || (n == k + 1 && words[0].Token == "and");
                    return new VoiceStopEvaluation
                    {
                        Matched = true,
                        IsStandaloneStop = standalone,
                        GrammarName = gName,
                        MatchedText = phrase.Text ?? "",
                        Confidence = phrase.Confidence,
                    };
                }
            }

            // Legacy rapid Hebrew vowel + "I finished" heard as trailing "unfinished"
            if (config.IncludesLegacyFinishedPattern)
            {
                string last = words[n - 1].Token;
                float lastConf = words[n - 1].Conf;
                if (last == "unfinished" && lastConf >= 0.52f)
                {
                    if (n == 1 || (words[n - 2].Conf < 0.38f && !ClauseGuardBeforeFinished.Contains(words[n - 2].Token)))
                    {
                        return new VoiceStopEvaluation
                        {
                            Matched = true,
                            IsStandaloneStop = n == 1,
                            GrammarName = gName,
                            MatchedText = phrase.Text ?? "",
                            Confidence = phrase.Confidence,
                        };
                    }
                }
            }
        }

        return new VoiceStopEvaluation { Matched = false };
    }

    public static List<VoicePhraseCandidate> FromRecognitionResult(RecognitionResult result)
    {
        var list = new List<VoicePhraseCandidate>();
        if (result == null) return list;

        void AddPhrase(RecognizedPhrase p)
        {
            if (p == null) return;
            var words = p.Words != null
                ? p.Words.Select(w => new VoiceWordToken { Text = w.Text ?? "", Confidence = w.Confidence }).ToList()
                : new List<VoiceWordToken>();
            list.Add(new VoicePhraseCandidate
            {
                GrammarName = p.Grammar?.Name ?? "",
                Text = p.Text ?? "",
                Confidence = p.Confidence,
                Words = words,
            });
        }

        AddPhrase(result);
        if (result.Alternates != null)
        {
            foreach (var alt in result.Alternates)
            {
                if (alt != null && !ReferenceEquals(alt, result)) AddPhrase(alt);
            }
        }
        return list;
    }
}

/// <summary>
/// Continuous offline SAPI speech recognizer fed from DesktopAudioRecorder's single-handle PCM stream.
/// </summary>
public sealed class VoiceActivationMonitor : IDisposable
{
    private const long IdleRecycleBytesThreshold = 256L * 1024 * 1024; // Recycle stream safely long before 1GB boundary
    private const int StandaloneStopSafetyMarginBytes = 3840; // 120ms cushion before stop phrase
    private const int MaxStopTrimBytes = 96000; // 3s cap
    private const double VadSpeechOnsetRms = 0.011;
    private const long VadHangoverMs = 700;
    private const int VadPreOnsetBytes = 11520; // 360ms rolling lookback at 16kHz 16-bit mono
    private const int VadTrailingFlushSilenceBytes = 14400; // 450ms digital zero pad to close SAPI utterance cleanly
    private static readonly byte[] ZeroSilencePad = new byte[VadTrailingFlushSilenceBytes];
    private static readonly long UtteranceDedupeWindowTicks = TimeSpan.FromMilliseconds(350).Ticks;

    private readonly object lifecycleLock = new();
    private readonly object vadLock = new();
    private readonly CircularPcmBuffer preOnsetRing = new(VadPreOnsetBytes);
    private readonly System.Collections.Concurrent.BlockingCollection<Action> engineQueue = new();
    private readonly Thread engineWorkerThread;
    private SpeechRecognitionEngine engine;
    private PipePcmStream pipe;
    private RecognizerInfo recognizerInfo;
    private volatile VoiceCommandConfig currentConfig;
    private volatile bool shouldRun;
    private volatile bool running;
    private volatile bool recordingActive;
    private volatile bool disposing;
    private bool vadStreamingActive;
    private long lastVadSpeechTick;
    private int recycleScheduled;
    private long lastHypothesizedWakePosTicks = long.MinValue;
    private long lastWakeFiredTick;
    private long lastStopFiredPosTicks = long.MinValue;
    private long lastStopFiredTick;
    private long lastSpeechOrWakeTick;
    private int consecutiveRestartErrors;
    private int recycleCount;
    private Timer restartTimer;

    public bool IsSupported { get; private set; }
    public bool IsRunning => running;
    public long CurrentPipeBytesPushed => Volatile.Read(ref pipe)?.TotalBytesPushed ?? 0L;
    public int RecycleCount => Volatile.Read(ref recycleCount);
    public VoiceCommandConfig Config => currentConfig;
    public bool IsRecordingActive
    {
        get => recordingActive;
        set
        {
            recordingActive = value;
            if (value)
            {
                Volatile.Write(ref lastVadSpeechTick, Environment.TickCount64);
            }
            else
            {
                lastHypothesizedWakePosTicks = long.MinValue;
            }
        }
    }

    public event Action<VoiceWakeEvent> WakePhraseDetected;
    public event Action<VoiceStopEvent> StopPhraseDetected;
    public event Action<string> DiagnosticLogged;

    public VoiceActivationMonitor(VoiceCommandConfig initialConfig = null)
    {
        currentConfig = initialConfig ?? VoiceCommandConfig.Default;
        recognizerInfo = FindEnglishRecognizer();
        IsSupported = recognizerInfo != null;
        if (IsSupported)
        {
            engineWorkerThread = new Thread(RunEngineWorkerLoop)
            {
                IsBackground = true,
                Name = "TypeBridge-SAPI-Worker",
                Priority = ThreadPriority.BelowNormal,
            };
            engineWorkerThread.SetApartmentState(ApartmentState.MTA);
            engineWorkerThread.Start();
        }
    }

    private void RunEngineWorkerLoop()
    {
        // Crucial: clear SynchronizationContext so SpeechRecognitionEngine never marshals hypotheses or COM events onto WPF's STA UI Dispatcher.
        SynchronizationContext.SetSynchronizationContext(null);
        foreach (var work in engineQueue.GetConsumingEnumerable())
        {
            try
            {
                work?.Invoke();
            }
            catch (Exception ex)
            {
                DiagnosticLogged?.Invoke($"worker_err msg={ex.GetType().Name}");
            }
        }
    }

    private void PostEngineWork(Action work)
    {
        if (work == null || engineWorkerThread == null) return;
        try
        {
            if (!engineQueue.IsAddingCompleted)
            {
                engineQueue.Add(work);
            }
        }
        catch { }
    }

    public void UpdateConfig(VoiceCommandConfig nextConfig)
    {
        nextConfig ??= VoiceCommandConfig.Default;
        bool shouldRestart = false;
        lock (lifecycleLock)
        {
            if (string.Equals(currentConfig?.ConfigKey, nextConfig.ConfigKey, StringComparison.Ordinal))
                return;
            currentConfig = nextConfig;
            if (shouldRun && !disposing && IsSupported)
            {
                shouldRestart = true;
                try { restartTimer?.Dispose(); } catch { }
                restartTimer = null;
                consecutiveRestartErrors = 0;
            }
        }
        if (shouldRestart)
        {
            PostEngineWork(() =>
            {
                lock (lifecycleLock)
                {
                    if (shouldRun && !disposing && IsSupported)
                    {
                        StartEngineUnsafe();
                    }
                }
            });
        }
        DiagnosticLogged?.Invoke($"config_updated restarted={shouldRestart}");
    }

    public static RecognizerInfo FindEnglishRecognizer()
    {
        try
        {
            var installed = SpeechRecognitionEngine.InstalledRecognizers();
            return installed.FirstOrDefault(r => string.Equals(r.Culture.Name, "en-US", StringComparison.OrdinalIgnoreCase))
                ?? installed.FirstOrDefault(r => r.Culture.Name.StartsWith("en", StringComparison.OrdinalIgnoreCase));
        }
        catch
        {
            return null;
        }
    }

    public static SpeechRecognitionEngine CreateConfiguredEngine(RecognizerInfo ri, VoiceCommandConfig config = null)
    {
        if (ri == null) throw new ArgumentNullException(nameof(ri));
        config ??= VoiceCommandConfig.Default;
        var eng = new SpeechRecognitionEngine(ri);
        eng.MaxAlternates = 8;

        try { eng.InitialSilenceTimeout = TimeSpan.Zero; } catch { }
        try { eng.BabbleTimeout = TimeSpan.Zero; } catch { }
        try { eng.EndSilenceTimeout = TimeSpan.FromMilliseconds(320); } catch { }
        try { eng.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(420); } catch { }

        var wakeChoices = new Choices(config.SapiWakeChoices.ToArray());
        var wakeExactGb = new GrammarBuilder(wakeChoices) { Culture = ri.Culture };
        eng.LoadGrammar(new Grammar(wakeExactGb) { Name = "wake_exact", Priority = 10 });

        var wakePrefixGb = new GrammarBuilder { Culture = ri.Culture };
        wakePrefixGb.Append(wakeChoices);
        wakePrefixGb.AppendDictation();
        eng.LoadGrammar(new Grammar(wakePrefixGb) { Name = "wake_prefix" });

        var stopExactChoices = new Choices(config.SapiStopExactChoices.ToArray());
        var stopExactGb = new GrammarBuilder(stopExactChoices) { Culture = ri.Culture };
        eng.LoadGrammar(new Grammar(stopExactGb) { Name = "stop_exact", Priority = 10 });

        var stopSuffixChoices = new Choices(config.SapiStopSuffixChoices.ToArray());
        var stopSuffixGb = new GrammarBuilder { Culture = ri.Culture };
        stopSuffixGb.AppendDictation();
        stopSuffixGb.Append(stopSuffixChoices);
        eng.LoadGrammar(new Grammar(stopSuffixGb) { Name = "stop_suffix" });

        var wakeAndStopGb = new GrammarBuilder { Culture = ri.Culture };
        wakeAndStopGb.Append(wakeChoices);
        wakeAndStopGb.AppendDictation();
        wakeAndStopGb.Append(stopSuffixChoices);
        eng.LoadGrammar(new Grammar(wakeAndStopGb) { Name = "wake_and_stop", Priority = 5 });

        eng.LoadGrammar(new DictationGrammar() { Name = "dictation" });
        return eng;
    }

    public void Start()
    {
        if (!IsSupported || disposing) return;
        lock (lifecycleLock)
        {
            shouldRun = true;
            if (running && engine != null) return;
            consecutiveRestartErrors = 0;
        }
        PostEngineWork(() =>
        {
            lock (lifecycleLock)
            {
                if (!shouldRun || disposing || (running && engine != null)) return;
                StartEngineUnsafe();
            }
        });
    }

    public void Stop()
    {
        lock (lifecycleLock)
        {
            shouldRun = false;
            try { restartTimer?.Dispose(); } catch { }
            restartTimer = null;
        }
        PostEngineWork(() =>
        {
            lock (lifecycleLock)
            {
                if (shouldRun) return;
                StopEngineUnsafe();
            }
        });
    }

    public void FeedPcm(byte[] pcm, int length, long _totalCaptured, double rms)
    {
        if (disposing || !shouldRun || !running || pcm == null || length <= 0) return;
        long nowTick = Environment.TickCount64;
        if (rms >= 0.03)
        {
            Volatile.Write(ref lastSpeechOrWakeTick, nowTick);
        }

        var localPipe = Volatile.Read(ref pipe);
        if (localPipe == null) return;

        bool activeRec = recordingActive;
        bool speechLike = activeRec || rms >= VadSpeechOnsetRms;
        if (speechLike)
        {
            Volatile.Write(ref lastVadSpeechTick, nowTick);
        }

        lock (vadLock)
        {
            if (speechLike)
            {
                if (!vadStreamingActive)
                {
                    vadStreamingActive = true;
                    int preBytes = preOnsetRing.StoredBytes;
                    if (preBytes > 0)
                    {
                        byte[] preAudio = preOnsetRing.ReadTail(preBytes);
                        if (preAudio.Length > 0)
                        {
                            localPipe.Push(preAudio, preAudio.Length);
                        }
                    }
                    preOnsetRing.Clear();
                }
                localPipe.Push(pcm, length);
            }
            else if (vadStreamingActive)
            {
                if ((nowTick - Volatile.Read(ref lastVadSpeechTick)) <= VadHangoverMs)
                {
                    localPipe.Push(pcm, length);
                }
                else
                {
                    // Flush clean digital zero-silence once so SAPI finalizes any pending utterance, then rest at 0% CPU.
                    localPipe.Push(ZeroSilencePad, ZeroSilencePad.Length);
                    vadStreamingActive = false;
                    preOnsetRing.Clear();
                    preOnsetRing.Write(pcm, 0, length);
                }
            }
            else
            {
                preOnsetRing.Write(pcm, 0, length);
                return;
            }
        }

        if (!activeRec
            && localPipe.TotalBytesRead >= IdleRecycleBytesThreshold
            && (nowTick - Volatile.Read(ref lastSpeechOrWakeTick)) >= 1200)
        {
            RecycleAsync("idle_stream_threshold");
        }
    }

    private void StartEngineUnsafe()
    {
        StopEngineUnsafe();
        recognizerInfo ??= FindEnglishRecognizer();
        if (recognizerInfo == null)
        {
            IsSupported = false;
            return;
        }

        var localPipe = new PipePcmStream();
        var cfg = currentConfig ?? VoiceCommandConfig.Default;
        var localEngine = CreateConfiguredEngine(recognizerInfo, cfg);

        localEngine.SpeechHypothesized += OnSpeechHypothesized;
        localEngine.SpeechRecognized += OnSpeechRecognizedOrRejected;
        localEngine.SpeechRecognitionRejected += OnSpeechRecognizedOrRejected;
        localEngine.RecognizeCompleted += OnRecognizeCompleted;

        var format = new SpeechAudioFormatInfo(
            DesktopAudioRecorder.DefaultSampleRate,
            AudioBitsPerSample.Sixteen,
            AudioChannel.Mono);
        localEngine.SetInputToAudioStream(localPipe, format);

        lock (vadLock)
        {
            vadStreamingActive = false;
            preOnsetRing.Clear();
        }
        Interlocked.Exchange(ref recycleScheduled, 0);

        pipe = localPipe;
        engine = localEngine;
        running = true;
        lastHypothesizedWakePosTicks = long.MinValue;
        lastStopFiredPosTicks = long.MinValue;
        lastSpeechOrWakeTick = Environment.TickCount64;

        localEngine.RecognizeAsync(RecognizeMode.Multiple);
        DiagnosticLogged?.Invoke($"started id={recognizerInfo.Id} culture={recognizerInfo.Culture.Name}");
    }

    private void StopEngineUnsafe()
    {
        running = false;
        var localPipe = pipe;
        var localEngine = engine;
        pipe = null;
        engine = null;

        try { localPipe?.Complete(); } catch { }
        if (localEngine != null)
        {
            localEngine.SpeechHypothesized -= OnSpeechHypothesized;
            localEngine.SpeechRecognized -= OnSpeechRecognizedOrRejected;
            localEngine.SpeechRecognitionRejected -= OnSpeechRecognizedOrRejected;
            localEngine.RecognizeCompleted -= OnRecognizeCompleted;
            try { localEngine.RecognizeAsyncCancel(); } catch { }
            try { localEngine.Dispose(); } catch { }
        }
    }

    private void OnSpeechHypothesized(object sender, SpeechHypothesizedEventArgs e)
    {
        if (disposing || !shouldRun || e?.Result == null) return;
        var localPipe = Volatile.Read(ref pipe);
        if (localPipe == null) return;

        Volatile.Write(ref lastSpeechOrWakeTick, Environment.TickCount64);
        if (recordingActive) return;

        long nowTick = Environment.TickCount64;
        if (nowTick - Volatile.Read(ref lastWakeFiredTick) < 600) return;

        var audio = e.Result.Audio;
        long posTicks = audio?.AudioPosition.Ticks ?? -1L;
        if (posTicks >= 0 && Math.Abs(posTicks - Volatile.Read(ref lastHypothesizedWakePosTicks)) < UtteranceDedupeWindowTicks) return;

        var candidates = VoiceCommandMatcher.FromRecognitionResult(e.Result);
        var wakeEval = VoiceCommandMatcher.EvaluateWake(candidates, isHypothesis: true, currentConfig);
        if (!wakeEval.Matched) return;

        int preRoll;
        if (audio != null)
        {
            long uttStartBytes = ((long)(audio.AudioPosition.TotalSeconds * DesktopAudioRecorder.BytesPerSecond)) & ~1L;
            preRoll = (int)Math.Clamp(
                (localPipe.TotalBytesPushed - uttStartBytes) + 3200L,
                0L,
                DesktopAudioRecorder.PreRollCapacityBytes);
            Volatile.Write(ref lastHypothesizedWakePosTicks, posTicks);
        }
        else
        {
            preRoll = (int)Math.Min(localPipe.TotalBytesPushed, 48000L) & ~1;
        }
        Volatile.Write(ref lastWakeFiredTick, nowTick);
        DiagnosticLogged?.Invoke($"wake_hyp conf={wakeEval.Confidence:F2} preRoll={preRoll}");
        WakePhraseDetected?.Invoke(new VoiceWakeEvent
        {
            PreRollBytes = preRoll,
            MatchedText = wakeEval.MatchedText,
            Confidence = wakeEval.Confidence,
            HasTrailingSpeech = wakeEval.HasTrailingSpeech,
            AlsoMatchedStopInSameUtterance = false,
        });
    }

    private void OnSpeechRecognizedOrRejected(object sender, RecognitionEventArgs e)
    {
        if (disposing || !shouldRun || e?.Result == null) return;
        var localPipe = Volatile.Read(ref pipe);
        if (localPipe == null) return;

        Volatile.Write(ref lastSpeechOrWakeTick, Environment.TickCount64);
        var candidates = VoiceCommandMatcher.FromRecognitionResult(e.Result);
        var audio = e.Result.Audio;
        long posTicks = audio?.AudioPosition.Ticks ?? -1L;
        long nowTick = Environment.TickCount64;

        bool wokeFromHypothesisSameUtterance =
            ((posTicks >= 0 && Math.Abs(posTicks - Volatile.Read(ref lastHypothesizedWakePosTicks)) < UtteranceDedupeWindowTicks)
                && (nowTick - Volatile.Read(ref lastWakeFiredTick)) < 5000)
            || (posTicks < 0 && (nowTick - Volatile.Read(ref lastWakeFiredTick)) < 1500);

        if (!recordingActive && !wokeFromHypothesisSameUtterance)
        {
            if (nowTick - Volatile.Read(ref lastStopFiredTick) < 450)
            {
                return;
            }

            var cfg = currentConfig;
            var wakeEval = VoiceCommandMatcher.EvaluateWake(candidates, isHypothesis: false, cfg);
            if (wakeEval.Matched)
            {
                var sameUttStop = VoiceCommandMatcher.EvaluateStop(candidates, cfg);
                int preRoll;
                if (audio != null)
                {
                    long uttStartBytes = ((long)(audio.AudioPosition.TotalSeconds * DesktopAudioRecorder.BytesPerSecond)) & ~1L;
                    long uttEndBytes = ((long)((audio.AudioPosition + audio.Duration).TotalSeconds * DesktopAudioRecorder.BytesPerSecond)) & ~1L;

                    preRoll = wakeEval.HasTrailingSpeech
                        ? (int)Math.Clamp((localPipe.TotalBytesPushed - uttStartBytes) + 3200L, 0L, DesktopAudioRecorder.PreRollCapacityBytes)
                        : (int)Math.Clamp((localPipe.TotalBytesPushed - uttEndBytes) + 1600L, 0L, DesktopAudioRecorder.PreRollCapacityBytes);
                }
                else
                {
                    preRoll = wakeEval.HasTrailingSpeech
                        ? (int)Math.Min(localPipe.TotalBytesPushed, 48000L) & ~1
                        : 1600;
                }

                Volatile.Write(ref lastWakeFiredTick, nowTick);
                DiagnosticLogged?.Invoke($"wake conf={wakeEval.Confidence:F2} trailing={wakeEval.HasTrailingSpeech} sameStop={sameUttStop.Matched} preRoll={preRoll}");
                WakePhraseDetected?.Invoke(new VoiceWakeEvent
                {
                    PreRollBytes = preRoll,
                    MatchedText = wakeEval.MatchedText,
                    Confidence = wakeEval.Confidence,
                    HasTrailingSpeech = wakeEval.HasTrailingSpeech,
                    AlsoMatchedStopInSameUtterance = sameUttStop.Matched,
                });
                return;
            }
        }

        if (recordingActive)
        {
            if (((posTicks >= 0 && Math.Abs(posTicks - Volatile.Read(ref lastStopFiredPosTicks)) < UtteranceDedupeWindowTicks) || posTicks < 0)
                && (nowTick - Volatile.Read(ref lastStopFiredTick)) < 1200)
            {
                return;
            }

            var stopEval = VoiceCommandMatcher.EvaluateStop(candidates, currentConfig);
            if (!stopEval.Matched) return;

            int trimTailBytes = 0;
            if (stopEval.IsStandaloneStop && audio != null)
            {
                long uttStartBytes = ((long)(audio.AudioPosition.TotalSeconds * DesktopAudioRecorder.BytesPerSecond)) & ~1L;
                long bytesSinceStart = Math.Max(0L, localPipe.TotalBytesPushed - uttStartBytes);
                if (bytesSinceStart > StandaloneStopSafetyMarginBytes)
                {
                    trimTailBytes = (int)Math.Clamp(bytesSinceStart - StandaloneStopSafetyMarginBytes, 0L, MaxStopTrimBytes) & ~1;
                }
            }
            else if (stopEval.IsStandaloneStop)
            {
                trimTailBytes = 12800;
            }

            if (posTicks >= 0) Volatile.Write(ref lastStopFiredPosTicks, posTicks);
            Volatile.Write(ref lastStopFiredTick, nowTick);
            DiagnosticLogged?.Invoke($"stop conf={stopEval.Confidence:F2} standalone={stopEval.IsStandaloneStop} trim={trimTailBytes}");
            StopPhraseDetected?.Invoke(new VoiceStopEvent
            {
                TrimTailBytes = trimTailBytes,
                MatchedText = stopEval.MatchedText,
                Confidence = stopEval.Confidence,
                IsStandaloneStop = stopEval.IsStandaloneStop,
            });
        }
    }

    private void OnRecognizeCompleted(object sender, RecognizeCompletedEventArgs e)
    {
        if (disposing) return;
        lock (lifecycleLock)
        {
            if (!ReferenceEquals(sender, engine)) return;
            running = false;
            if (!shouldRun || disposing) return;

            if (e?.Error != null)
            {
                consecutiveRestartErrors++;
                DiagnosticLogged?.Invoke($"recognize_err count={consecutiveRestartErrors} msg={e.Error.GetType().Name}");
            }
            else
            {
                consecutiveRestartErrors = 0;
                DiagnosticLogged?.Invoke($"recognize_completed recycling inputEnded={e?.InputStreamEnded} initSilence={e?.InitialSilenceTimeout} cancelled={e?.Cancelled}");
            }

            if (consecutiveRestartErrors > 6)
            {
                DiagnosticLogged?.Invoke("too_many_errors_pausing_monitor");
                shouldRun = false;
                return;
            }
        }

        ScheduleRestart(consecutiveRestartErrors > 0 ? 900 : 120);
    }

    private void RecycleAsync(string reason)
    {
        // Guard strictly with CompareExchange so subsequent 50ms audio frames never re-trigger or reset timers in a spin loop.
        if (Interlocked.CompareExchange(ref recycleScheduled, 1, 0) != 0) return;
        Interlocked.Increment(ref recycleCount);
        DiagnosticLogged?.Invoke($"recycle reason={reason}");
        PostEngineWork(() =>
        {
            lock (lifecycleLock)
            {
                if (disposing || !shouldRun)
                {
                    Interlocked.Exchange(ref recycleScheduled, 0);
                    return;
                }
                try
                {
                    StartEngineUnsafe();
                }
                catch (Exception ex)
                {
                    consecutiveRestartErrors++;
                    Interlocked.Exchange(ref recycleScheduled, 0);
                    DiagnosticLogged?.Invoke($"restart_failed err={ex.GetType().Name}");
                }
            }
        });
    }

    private void ScheduleRestart(int delayMs)
    {
        lock (lifecycleLock)
        {
            if (disposing || !shouldRun) return;
            try { restartTimer?.Dispose(); } catch { }
            restartTimer = new Timer(_ =>
            {
                PostEngineWork(() =>
                {
                    lock (lifecycleLock)
                    {
                        if (disposing || !shouldRun) return;
                        try
                        {
                            StartEngineUnsafe();
                        }
                        catch (Exception ex)
                        {
                            consecutiveRestartErrors++;
                            DiagnosticLogged?.Invoke($"restart_failed err={ex.GetType().Name}");
                        }
                    }
                });
            }, null, delayMs, Timeout.Infinite);
        }
    }

    /// <summary>
    /// Runs an offline synthetic PCM stream through SAPI with the production grammar set for deterministic self-tests.
    /// </summary>
    public static (bool Wake, bool Stop) RunSyntheticStreamCheck(byte[] pcm16kMonoBytes, VoiceCommandConfig config = null)
    {
        var ri = FindEnglishRecognizer();
        if (ri == null) return (false, false);

        config ??= VoiceCommandConfig.Default;
        using var eng = CreateConfiguredEngine(ri, config);
        bool gotWake = false;
        bool gotStop = false;

        void Inspect(RecognitionResult r)
        {
            if (r == null) return;
            var candidates = VoiceCommandMatcher.FromRecognitionResult(r);
            if (VoiceCommandMatcher.EvaluateWake(candidates, isHypothesis: false, config).Matched) gotWake = true;
            if (VoiceCommandMatcher.EvaluateStop(candidates, config).Matched) gotStop = true;
        }

        eng.SpeechRecognized += (_, e) => Inspect(e.Result);
        eng.SpeechRecognitionRejected += (_, e) => Inspect(e.Result);

        using var ms = new MemoryStream();
        if (pcm16kMonoBytes != null && pcm16kMonoBytes.Length > 0)
        {
            ms.Write(pcm16kMonoBytes, 0, pcm16kMonoBytes.Length);
        }
        byte[] silencePad = new byte[DesktopAudioRecorder.BytesPerSecond / 2];
        ms.Write(silencePad, 0, silencePad.Length);
        ms.Position = 0;

        eng.SetInputToAudioStream(ms, new SpeechAudioFormatInfo(DesktopAudioRecorder.DefaultSampleRate, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
        eng.Recognize(TimeSpan.FromSeconds(5));
        return (gotWake, gotStop);
    }

    /// <summary>
    /// Feeds chunked 50ms PCM frames through PipePcmStream with RecognizeAsync(Multiple) to verify continuous streaming never hits premature EOF.
    /// </summary>
    public static (bool StreamStayedAlive, bool Wake, bool GuardBlocked, bool Stop) RunChunkedMultiStreamCheck(
        byte[] wakePcm,
        byte[] guardPcm,
        byte[] stopPcm,
        VoiceCommandConfig config = null)
    {
        var result = (StreamStayedAlive: false, Wake: false, GuardBlocked: false, Stop: false);
        Exception threadEx = null;
        // Run on a dedicated worker thread with null SynchronizationContext so async SAPI events are not marshaled back to a blocked WPF Dispatcher thread.
        var worker = new Thread(() =>
        {
            try
            {
                result = RunChunkedMultiStreamCheckCore(wakePcm, guardPcm, stopPcm, config);
            }
            catch (Exception ex)
            {
                threadEx = ex;
            }
        })
        {
            IsBackground = true,
            Name = "TypeBridge-SapiMultiTest",
        };
        worker.Start();
        worker.Join();
        if (threadEx != null) throw new InvalidOperationException("RunChunkedMultiStreamCheck failed", threadEx);
        return result;
    }

    private static (bool StreamStayedAlive, bool Wake, bool GuardBlocked, bool Stop) RunChunkedMultiStreamCheckCore(
        byte[] wakePcm,
        byte[] guardPcm,
        byte[] stopPcm,
        VoiceCommandConfig config)
    {
        var ri = FindEnglishRecognizer();
        if (ri == null) return (false, false, false, false);

        config ??= VoiceCommandConfig.Default;
        using var eng = CreateConfiguredEngine(ri, config);
        using var localPipe = new PipePcmStream();
        int phase = 0; // 0=wake, 1=guard, 2=stop
        bool completedByTest = false;
        bool prematureEnd = false;
        bool gotWake = false;
        bool gotGuardStop = false;
        bool gotStop = false;

        void Inspect(RecognitionResult r)
        {
            if (r == null) return;
            var candidates = VoiceCommandMatcher.FromRecognitionResult(r);
            int p = Volatile.Read(ref phase);
            if (p == 0)
            {
                if (VoiceCommandMatcher.EvaluateWake(candidates, isHypothesis: false, config).Matched) gotWake = true;
            }
            else if (p == 1)
            {
                if (VoiceCommandMatcher.EvaluateStop(candidates, config).Matched) gotGuardStop = true;
            }
            else
            {
                if (VoiceCommandMatcher.EvaluateStop(candidates, config).Matched) gotStop = true;
            }
        }

        eng.SpeechHypothesized += (_, e) =>
        {
            if (e?.Result == null || Volatile.Read(ref phase) != 0) return;
            var candidates = VoiceCommandMatcher.FromRecognitionResult(e.Result);
            if (VoiceCommandMatcher.EvaluateWake(candidates, isHypothesis: true, config).Matched) gotWake = true;
        };
        eng.SpeechRecognized += (_, e) => Inspect(e.Result);
        eng.SpeechRecognitionRejected += (_, e) => Inspect(e.Result);
        eng.RecognizeCompleted += (_, _) =>
        {
            if (!completedByTest) prematureEnd = true;
        };

        eng.SetInputToAudioStream(
            localPipe,
            new SpeechAudioFormatInfo(DesktopAudioRecorder.DefaultSampleRate, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
        eng.RecognizeAsync(RecognizeMode.Multiple);

        void PushChunked(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0) return;
            const int chunkLen = 1600;
            byte[] slice = new byte[chunkLen];
            for (int off = 0; off < bytes.Length; off += chunkLen)
            {
                int take = Math.Min(chunkLen, bytes.Length - off);
                if (take == chunkLen)
                {
                    Buffer.BlockCopy(bytes, off, slice, 0, chunkLen);
                    localPipe.Push(slice, chunkLen);
                }
                else
                {
                    byte[] tail = new byte[take];
                    Buffer.BlockCopy(bytes, off, tail, 0, take);
                    localPipe.Push(tail, take);
                }
                Thread.Sleep(5);
            }
        }

        byte[] silentChunk = new byte[1600];
        void FeedSilence(int ms)
        {
            int steps = Math.Max(1, ms / 50);
            for (int i = 0; i < steps; i++)
            {
                localPipe.Push(silentChunk, silentChunk.Length);
                Thread.Sleep(5);
            }
        }

        // Initial silence must not close the stream
        FeedSilence(500);
        Thread.Sleep(120);
        if (prematureEnd)
        {
            completedByTest = true;
            localPipe.Complete();
            try { eng.RecognizeAsyncCancel(); } catch { }
            return (false, false, false, false);
        }

        // Phase 0: Wake utterance
        PushChunked(wakePcm);
        FeedSilence(700);
        long startWait = Environment.TickCount64;
        while (!Volatile.Read(ref gotWake) && !prematureEnd && (Environment.TickCount64 - startWait) < 2500)
        {
            localPipe.Push(silentChunk, silentChunk.Length);
            Thread.Sleep(25);
        }

        // Phase 1: Guard utterance must not trigger stop
        FeedSilence(200);
        Volatile.Write(ref phase, 1);
        PushChunked(guardPcm);
        FeedSilence(750);
        startWait = Environment.TickCount64;
        while (!prematureEnd && (Environment.TickCount64 - startWait) < 600)
        {
            localPipe.Push(silentChunk, silentChunk.Length);
            Thread.Sleep(25);
        }

        // Phase 2: Stop utterance
        FeedSilence(200);
        Volatile.Write(ref phase, 2);
        PushChunked(stopPcm);
        FeedSilence(750);
        startWait = Environment.TickCount64;
        while (!Volatile.Read(ref gotStop) && !prematureEnd && (Environment.TickCount64 - startWait) < 2500)
        {
            localPipe.Push(silentChunk, silentChunk.Length);
            Thread.Sleep(25);
        }

        bool alive = !prematureEnd;
        completedByTest = true;
        localPipe.Complete();
        Thread.Sleep(40);
        try { eng.RecognizeAsyncCancel(); } catch { }
        return (alive, gotWake, !gotGuardStop, gotStop);
    }

    public void Dispose()
    {
        if (disposing) return;
        disposing = true;
        lock (lifecycleLock)
        {
            shouldRun = false;
            try { restartTimer?.Dispose(); } catch { }
            restartTimer = null;
        }
        if (engineWorkerThread != null)
        {
            using var done = new ManualResetEventSlim(false);
            PostEngineWork(() =>
            {
                lock (lifecycleLock)
                {
                    StopEngineUnsafe();
                }
                done.Set();
            });
            try { engineQueue.CompleteAdding(); } catch { }
            done.Wait(600);
        }
        else
        {
            lock (lifecycleLock)
            {
                StopEngineUnsafe();
            }
        }
        try { engineQueue.Dispose(); } catch { }
    }
}
