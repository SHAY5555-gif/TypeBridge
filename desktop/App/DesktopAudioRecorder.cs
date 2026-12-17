using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace TypeBridge.Desktop;

public sealed class AudioInputDeviceInfo
{
    public int DeviceId { get; init; }
    public string Name { get; init; } = "";
    public override string ToString() => Name;
}

public sealed class RecordedAudioClip
{
    public byte[] WavBytes { get; init; }
    public string WavFilePath { get; init; } = "";
    public string RecordingId { get; init; } = "";
    public long TotalWavBytes { get; init; }
    public TimeSpan Duration { get; init; }
    public double PeakRms { get; init; }
    public bool HasVoice { get; init; }
}

/// <summary>
/// Thread-unsafe fixed-capacity circular byte buffer aligned on 16-bit PCM frame boundaries.
/// </summary>
public sealed class CircularPcmBuffer
{
    private readonly byte[] buffer;
    private int writePos;
    private int storedBytes;

    public int Capacity => buffer.Length;
    public int StoredBytes => storedBytes;

    public CircularPcmBuffer(int capacityBytes)
    {
        int aligned = Math.Max(2, capacityBytes & ~1);
        buffer = new byte[aligned];
    }

    public void Clear()
    {
        writePos = 0;
        storedBytes = 0;
    }

    public void Write(byte[] source, int offset, int count)
    {
        if (source == null || count <= 0) return;
        int len = Math.Min(count, source.Length - offset);
        if (len <= 0) return;

        if (len >= buffer.Length)
        {
            int tailOffset = offset + (len - buffer.Length);
            Buffer.BlockCopy(source, tailOffset, buffer, 0, buffer.Length);
            writePos = 0;
            storedBytes = buffer.Length;
            return;
        }

        int firstCopy = Math.Min(len, buffer.Length - writePos);
        Buffer.BlockCopy(source, offset, buffer, writePos, firstCopy);
        int remaining = len - firstCopy;
        if (remaining > 0)
        {
            Buffer.BlockCopy(source, offset + firstCopy, buffer, 0, remaining);
        }
        writePos = (writePos + len) % buffer.Length;
        storedBytes = Math.Min(buffer.Length, storedBytes + len);
    }

    public byte[] ReadTail(int requestedBytes)
    {
        int alignedReq = Math.Min(requestedBytes & ~1, storedBytes & ~1);
        if (alignedReq <= 0) return Array.Empty<byte>();

        byte[] output = new byte[alignedReq];
        int startPos = (writePos - alignedReq + buffer.Length) % buffer.Length;
        int firstPart = Math.Min(alignedReq, buffer.Length - startPos);
        Buffer.BlockCopy(buffer, startPos, output, 0, firstPart);
        int secondPart = alignedReq - firstPart;
        if (secondPart > 0)
        {
            Buffer.BlockCopy(buffer, 0, output, firstPart, secondPart);
        }
        return output;
    }
}

public sealed class DesktopAudioRecorder : IDisposable
{
    public const int DefaultSampleRate = 16000;
    public const int Channels = 1;
    public const int BitsPerSample = 16;
    public const int BytesPerSecond = DefaultSampleRate * Channels * (BitsPerSample / 8);
    public const int PreRollCapacityBytes = BytesPerSecond * 8;
    public const int MinPreservedTailAudioBytes = BytesPerSecond / 4; // 250ms minimum speech safety floor
    public const int BarCount = 14;

    private const int BufferMilliseconds = 50;
    private const int BufferCount = 6;
    private const int HeaderFlushIntervalMs = 1500;
    private const int MaxInMemoryWavBytes = 48 * 1024 * 1024;
    private const uint WaveMapper = 0xFFFFFFFFu;
    private const uint CallbackEvent = 0x00050000u;
    private const uint WhdrDone = 0x00000001u;
    private const double NoiseThreshold = 0.03;
    private const double VoiceThreshold = 0.10;

    private struct PendingAudioChunk
    {
        public byte[] PcmCopy;
        public byte[] RecordingPcmCopy;
        public string RecordingId;
        public long RecordingOffset;
        public long TotalAfterChunk;
        public double SmoothedRms;
        public double[] Bars;
        public TimeSpan Elapsed;
        public bool EmitLevel;
    }

    private readonly object syncRoot = new();
    private readonly double[] rmsWindow = new double[3];
    private readonly CircularPcmBuffer preRollBuffer = new(PreRollCapacityBytes);
    private int rmsWindowIndex;
    private IntPtr waveInHandle = IntPtr.Zero;
    private AutoResetEvent bufferEvent;
    private ManualResetEventSlim stopEvent;
    private Thread workerThread;
    private MemoryStream pcmStream;
    private FileStream wavFileStream;
    private string liveWavPath = "";
    private string liveRecordingId = "";
    private long pcmByteCount;
    private long totalMonitoredPcmBytes;
    private long lastHeaderFlushTick;
    private GCHandle[] dataPins;
    private byte[][] rawBuffers;
    private IntPtr[] hdrPointers;
    private bool recording;
    private bool monitoring;
    private int monitoredDeviceId = int.MinValue;
    private int activeDeviceId = int.MinValue;
    private volatile bool stopping;
    private DateTime startedUtc;
    private double peakRms;
    private bool hasVoice;
    private readonly Random random = new();

    public event Action<double, double[], TimeSpan> AudioLevelChanged;
    public event Action<byte[], int, long, double> MonitorPcmCaptured;
    public event Action<string, long, byte[]> RecordingPcmCaptured;

    public bool IsRecording
    {
        get { lock (syncRoot) return recording; }
    }

    public bool IsMonitoring
    {
        get { lock (syncRoot) return monitoring; }
    }

    public int MonitoredDeviceId
    {
        get { lock (syncRoot) return monitoring ? monitoredDeviceId : int.MinValue; }
    }

    public long TotalMonitoredPcmBytes
    {
        get { lock (syncRoot) return totalMonitoredPcmBytes; }
    }

    public static bool HasCaptureDevice() => waveInGetNumDevs() > 0;

    public static List<AudioInputDeviceInfo> GetInputDevices()
    {
        var list = new List<AudioInputDeviceInfo>
        {
            new AudioInputDeviceInfo { DeviceId = -1, Name = "מיקרופון ברירת מחדל של המערכת" },
        };
        uint count = waveInGetNumDevs();
        int capsSize = Marshal.SizeOf<WaveInCapsW>();
        for (uint i = 0; i < count; i++)
        {
            var caps = new WaveInCapsW();
            if (waveInGetDevCapsW(i, ref caps, (uint)capsSize) == 0 && !string.IsNullOrWhiteSpace(caps.szPname))
            {
                list.Add(new AudioInputDeviceInfo { DeviceId = (int)i, Name = caps.szPname.Trim() });
            }
            else
            {
                list.Add(new AudioInputDeviceInfo { DeviceId = (int)i, Name = $"מיקרופון #{i + 1}" });
            }
        }
        return list;
    }

    public void StartMonitoring(int deviceId = -1)
    {
        bool needRestartExisting = false;
        lock (syncRoot)
        {
            uint numDevs = waveInGetNumDevs();
            if (numDevs == 0)
                throw new InvalidOperationException("NO_MICROPHONE_FOUND");

            if (waveInHandle != IntPtr.Zero)
            {
                if (recording)
                {
                    if (activeDeviceId == deviceId)
                    {
                        monitoring = true;
                        monitoredDeviceId = deviceId;
                    }
                    return;
                }
                if (monitoring && monitoredDeviceId == deviceId)
                {
                    return;
                }
                needRestartExisting = true;
            }
        }

        if (needRestartExisting)
        {
            StopHardwareCapture();
        }

        lock (syncRoot)
        {
            if (waveInHandle != IntPtr.Zero)
            {
                if (activeDeviceId == deviceId || recording)
                {
                    monitoring = true;
                    monitoredDeviceId = activeDeviceId;
                }
                return;
            }

            rmsWindow[0] = rmsWindow[1] = rmsWindow[2] = 0;
            rmsWindowIndex = 0;
            preRollBuffer.Clear();
            totalMonitoredPcmBytes = 0;

            OpenAndStartHardwareUnsafe(deviceId);
            monitoring = true;
            monitoredDeviceId = deviceId;
            activeDeviceId = deviceId;
            workerThread = new Thread(CaptureLoop) { IsBackground = true, Name = "TypeBridgeAudioCapture" };
            workerThread.Start();
        }
    }

    public void StopMonitoring()
    {
        bool shouldStopHardware = false;
        lock (syncRoot)
        {
            monitoring = false;
            monitoredDeviceId = int.MinValue;
            if (!recording && waveInHandle != IntPtr.Zero)
            {
                shouldStopHardware = true;
            }
        }

        if (shouldStopHardware)
        {
            StopHardwareCapture();
        }
    }

    public void StartRecording(int deviceId = -1, string outputWavPath = null, string recordingId = null, int preRollBytes = 0)
    {
        bool switchingMonitorDevice = false;
        lock (syncRoot)
        {
            if (recording) return;
            uint numDevs = waveInGetNumDevs();
            if (numDevs == 0)
                throw new InvalidOperationException("NO_MICROPHONE_FOUND");

            if (monitoring && waveInHandle != IntPtr.Zero && monitoredDeviceId != deviceId)
            {
                switchingMonitorDevice = true;
            }
        }

        if (switchingMonitorDevice)
        {
            StopHardwareCapture();
        }

        List<PendingAudioChunk> drainedChunks = null;
        byte[] preRollRecordingSeed = null;
        lock (syncRoot)
        {
            if (recording) return;

            bool reuseExistingMonitor = monitoring && waveInHandle != IntPtr.Zero && monitoredDeviceId == deviceId;
            if (reuseExistingMonitor)
            {
                drainedChunks = new List<PendingAudioChunk>(4);
                DrainCompletedBuffersUnsafe(requeue: true, drainedChunks);
            }

            CloseAndDeleteEmptyLiveStreamUnsafe();
            pcmStream?.Dispose();
            pcmStream = null;
            pcmByteCount = 0;
            liveWavPath = "";
            liveRecordingId = recordingId ?? "";
            lastHeaderFlushTick = Environment.TickCount64;

            if (!string.IsNullOrWhiteSpace(outputWavPath))
            {
                string fullPath = Path.GetFullPath(outputWavPath);
                string dir = Path.GetDirectoryName(fullPath);
                if (!string.IsNullOrWhiteSpace(dir)) Directory.CreateDirectory(dir);
                wavFileStream = new FileStream(fullPath, FileMode.Create, FileAccess.ReadWrite, FileShare.Read, 16384);
                WriteWavHeader(wavFileStream, 0, DefaultSampleRate);
                wavFileStream.Flush();
                liveWavPath = fullPath;
            }
            else
            {
                pcmStream = new MemoryStream();
            }

            peakRms = 0;
            hasVoice = false;
            startedUtc = DateTime.UtcNow;

            if (preRollBytes > 0 && preRollBuffer.StoredBytes > 0)
            {
                byte[] seed = preRollBuffer.ReadTail(preRollBytes);
                if (seed.Length > 0)
                {
                    if (wavFileStream != null)
                    {
                        wavFileStream.Write(seed, 0, seed.Length);
                    }
                    else
                    {
                        pcmStream.Write(seed, 0, seed.Length);
                    }
                    pcmByteCount = seed.Length;
                    double seedRms = ComputeRms16Bit(seed, seed.Length);
                    peakRms = seedRms;
                    if (seedRms >= NoiseThreshold) hasVoice = true;
                    startedUtc = DateTime.UtcNow - TimeSpan.FromSeconds(seed.Length / (double)BytesPerSecond);
                    if (RecordingPcmCaptured != null)
                    {
                        preRollRecordingSeed = seed;
                    }
                }
            }

            if (reuseExistingMonitor)
            {
                recording = true;
                activeDeviceId = deviceId;
            }
            else
            {
                rmsWindow[0] = rmsWindow[1] = rmsWindow[2] = 0;
                rmsWindowIndex = 0;
                try
                {
                    OpenAndStartHardwareUnsafe(deviceId);
                }
                catch
                {
                    CloseAndDeleteEmptyLiveStreamUnsafe();
                    pcmStream?.Dispose();
                    pcmStream = null;
                    throw;
                }

                if (switchingMonitorDevice)
                {
                    monitoring = true;
                    monitoredDeviceId = deviceId;
                }
                activeDeviceId = deviceId;
                recording = true;
                workerThread = new Thread(CaptureLoop) { IsBackground = true, Name = "TypeBridgeAudioCapture" };
                workerThread.Start();
            }
        }

        if (preRollRecordingSeed != null)
        {
            try { RecordingPcmCaptured?.Invoke(recordingId, 0, preRollRecordingSeed); } catch { }
        }
        EmitPendingChunks(drainedChunks);
    }

    public RecordedAudioClip StopRecording(int trimTailBytes = 0)
    {
        Thread threadToJoin = null;
        bool keepHardwareAlive;
        List<PendingAudioChunk> drainedChunks = new(4);

        lock (syncRoot)
        {
            if (!recording)
            {
                return new RecordedAudioClip
                {
                    WavBytes = Array.Empty<byte>(),
                    Duration = TimeSpan.Zero,
                    PeakRms = 0,
                    HasVoice = false,
                };
            }

            keepHardwareAlive = monitoring && waveInHandle != IntPtr.Zero;
            if (keepHardwareAlive)
            {
                DrainCompletedBuffersUnsafe(requeue: true, drainedChunks);
                recording = false;
            }
            else
            {
                stopping = true;
                recording = false;
                stopEvent?.Set();
                bufferEvent?.Set();
                if (waveInHandle != IntPtr.Zero)
                {
                    waveInStop(waveInHandle);
                    waveInReset(waveInHandle);
                }
                threadToJoin = workerThread;
                workerThread = null;
            }
        }

        EmitPendingChunks(drainedChunks);

        if (threadToJoin != null && threadToJoin.IsAlive)
            threadToJoin.Join(1500);

        byte[] wavBytes = Array.Empty<byte>();
        string capturedPath;
        string capturedId;
        long totalWavBytes;
        double capturedPeak;
        bool capturedVoice;
        TimeSpan duration;
        List<PendingAudioChunk> finalHardwareChunks = null;

        lock (syncRoot)
        {
            if (!keepHardwareAlive)
            {
                finalHardwareChunks = new List<PendingAudioChunk>(4);
                DrainCompletedBuffersUnsafe(requeue: false, finalHardwareChunks);
                CleanupHandlesUnsafe();
                activeDeviceId = int.MinValue;
            }

            if (trimTailBytes > 0)
            {
                long safeTrim = trimTailBytes & ~1L;
                if (safeTrim > 0 && pcmByteCount > safeTrim + MinPreservedTailAudioBytes)
                {
                    pcmByteCount -= safeTrim;
                    if (wavFileStream != null)
                    {
                        wavFileStream.SetLength(44L + pcmByteCount);
                        wavFileStream.Seek(0, SeekOrigin.End);
                    }
                    else if (pcmStream != null)
                    {
                        pcmStream.SetLength(pcmByteCount);
                    }
                }
            }

            capturedPath = liveWavPath;
            capturedId = liveRecordingId;
            capturedPeak = peakRms;
            capturedVoice = hasVoice;
            double seconds = pcmByteCount / (double)BytesPerSecond;
            duration = TimeSpan.FromSeconds(seconds);

            if (wavFileStream != null)
            {
                try
                {
                    wavFileStream.Seek(0, SeekOrigin.Begin);
                    WriteWavHeader(wavFileStream, pcmByteCount, DefaultSampleRate);
                    wavFileStream.Flush(flushToDisk: true);
                }
                catch { }
                wavFileStream.Dispose();
                wavFileStream = null;

                totalWavBytes = pcmByteCount > 0 ? (44L + pcmByteCount) : 0;
                if (pcmByteCount > 0 && totalWavBytes <= MaxInMemoryWavBytes && File.Exists(capturedPath))
                {
                    using var reader = new FileStream(capturedPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                    wavBytes = new byte[reader.Length];
                    int offset = 0;
                    while (offset < wavBytes.Length)
                    {
                        int read = reader.Read(wavBytes, offset, wavBytes.Length - offset);
                        if (read <= 0) break;
                        offset += read;
                    }
                    if (offset < wavBytes.Length) Array.Resize(ref wavBytes, offset);
                }
            }
            else
            {
                byte[] pcmBytes = pcmStream?.ToArray() ?? Array.Empty<byte>();
                pcmStream?.Dispose();
                pcmStream = null;
                wavBytes = pcmBytes.Length > 0 ? BuildWavBytes(pcmBytes, DefaultSampleRate) : Array.Empty<byte>();
                totalWavBytes = wavBytes.Length;
                capturedPath = "";
            }
            liveWavPath = "";
            liveRecordingId = "";
            pcmByteCount = 0;
        }

        EmitPendingChunks(finalHardwareChunks);

        return new RecordedAudioClip
        {
            WavBytes = wavBytes,
            WavFilePath = capturedPath,
            RecordingId = capturedId,
            TotalWavBytes = totalWavBytes,
            Duration = duration,
            PeakRms = capturedPeak,
            HasVoice = capturedVoice,
        };
    }

    private void OpenAndStartHardwareUnsafe(int deviceId)
    {
        uint numDevs = waveInGetNumDevs();
        if (numDevs == 0)
            throw new InvalidOperationException("NO_MICROPHONE_FOUND");

        stopping = false;
        bufferEvent = new AutoResetEvent(false);
        stopEvent = new ManualResetEventSlim(false);

        var format = new WaveFormatEx
        {
            wFormatTag = 1,
            nChannels = Channels,
            nSamplesPerSec = DefaultSampleRate,
            wBitsPerSample = BitsPerSample,
            nBlockAlign = (ushort)(Channels * (BitsPerSample / 8)),
            nAvgBytesPerSec = BytesPerSecond,
            cbSize = 0,
        };

        uint targetDevice = (deviceId >= 0 && deviceId < numDevs) ? (uint)deviceId : WaveMapper;
        int openResult = waveInOpen(
            out waveInHandle,
            targetDevice,
            ref format,
            bufferEvent.SafeWaitHandle.DangerousGetHandle(),
            IntPtr.Zero,
            CallbackEvent);
        if (openResult != 0 || waveInHandle == IntPtr.Zero)
        {
            CleanupHandlesUnsafe();
            throw new InvalidOperationException("MIC_OPEN_FAILED_" + openResult);
        }

        int bytesPerBuffer = (BytesPerSecond * BufferMilliseconds) / 1000;
        rawBuffers = new byte[BufferCount][];
        dataPins = new GCHandle[BufferCount];
        hdrPointers = new IntPtr[BufferCount];
        int hdrSize = Marshal.SizeOf<WaveHdr>();

        for (int i = 0; i < BufferCount; i++)
        {
            rawBuffers[i] = new byte[bytesPerBuffer];
            dataPins[i] = GCHandle.Alloc(rawBuffers[i], GCHandleType.Pinned);
            hdrPointers[i] = Marshal.AllocHGlobal(hdrSize);
            var hdr = new WaveHdr
            {
                lpData = dataPins[i].AddrOfPinnedObject(),
                dwBufferLength = (uint)bytesPerBuffer,
            };
            Marshal.StructureToPtr(hdr, hdrPointers[i], false);
            waveInPrepareHeader(waveInHandle, hdrPointers[i], (uint)hdrSize);
            waveInAddBuffer(waveInHandle, hdrPointers[i], (uint)hdrSize);
        }

        int startResult = waveInStart(waveInHandle);
        if (startResult != 0)
        {
            CleanupHandlesUnsafe();
            throw new InvalidOperationException("MIC_START_FAILED_" + startResult);
        }
    }

    private void StopHardwareCapture()
    {
        Thread threadToJoin;
        lock (syncRoot)
        {
            if (waveInHandle == IntPtr.Zero && workerThread == null) return;
            stopping = true;
            stopEvent?.Set();
            bufferEvent?.Set();
            if (waveInHandle != IntPtr.Zero)
            {
                waveInStop(waveInHandle);
                waveInReset(waveInHandle);
            }
            threadToJoin = workerThread;
            workerThread = null;
        }

        if (threadToJoin != null && threadToJoin.IsAlive)
            threadToJoin.Join(1500);

        List<PendingAudioChunk> remaining = null;
        lock (syncRoot)
        {
            remaining = new List<PendingAudioChunk>(4);
            DrainCompletedBuffersUnsafe(requeue: false, remaining);
            CleanupHandlesUnsafe();
            activeDeviceId = int.MinValue;
        }
        EmitPendingChunks(remaining);
    }

    private void CloseAndDeleteEmptyLiveStreamUnsafe()
    {
        if (wavFileStream != null)
        {
            try { wavFileStream.Dispose(); } catch { }
            wavFileStream = null;
        }
        if (pcmByteCount == 0 && !string.IsNullOrWhiteSpace(liveWavPath) && File.Exists(liveWavPath))
        {
            try { File.Delete(liveWavPath); } catch { }
        }
    }

    private void CaptureLoop()
    {
        var handles = new WaitHandle[] { bufferEvent, stopEvent.WaitHandle };
        var pending = new List<PendingAudioChunk>(6);
        while (!stopping)
        {
            WaitHandle.WaitAny(handles, 100);
            if (stopping) break;
            pending.Clear();
            lock (syncRoot)
            {
                if ((!recording && !monitoring) || stopping) break;
                DrainCompletedBuffersUnsafe(requeue: true, pending);
            }
            EmitPendingChunks(pending);
        }
    }

    private void DrainCompletedBuffersUnsafe(bool requeue, List<PendingAudioChunk> pendingOut)
    {
        if (hdrPointers == null || waveInHandle == IntPtr.Zero) return;
        int hdrSize = Marshal.SizeOf<WaveHdr>();
        bool hasMonitorSubscribers = MonitorPcmCaptured != null;
        bool hasRecordingSubscribers = RecordingPcmCaptured != null;
        bool hasLevelSubscribers = AudioLevelChanged != null;

        for (int i = 0; i < hdrPointers.Length; i++)
        {
            IntPtr ptr = hdrPointers[i];
            if (ptr == IntPtr.Zero) continue;
            var hdr = Marshal.PtrToStructure<WaveHdr>(ptr);
            if ((hdr.dwFlags & WhdrDone) == 0) continue;

            int recorded = (int)Math.Min(hdr.dwBytesRecorded, (uint)rawBuffers[i].Length);
            if (recorded > 0)
            {
                preRollBuffer.Write(rawBuffers[i], 0, recorded);
                totalMonitoredPcmBytes += recorded;

                double rms = ComputeRms16Bit(rawBuffers[i], recorded);
                rmsWindow[rmsWindowIndex % rmsWindow.Length] = rms;
                rmsWindowIndex++;
                double smoothed = (rmsWindow[0] + rmsWindow[1] + rmsWindow[2]) / 3.0;

                bool wroteRecording = false;
                if (recording && (wavFileStream != null || pcmStream != null))
                {
                    if (wavFileStream != null)
                    {
                        wavFileStream.Write(rawBuffers[i], 0, recorded);
                        pcmByteCount += recorded;
                        long tickNow = Environment.TickCount64;
                        if (tickNow - lastHeaderFlushTick >= HeaderFlushIntervalMs)
                        {
                            wavFileStream.Seek(0, SeekOrigin.Begin);
                            WriteWavHeader(wavFileStream, pcmByteCount, DefaultSampleRate);
                            wavFileStream.Seek(0, SeekOrigin.End);
                            wavFileStream.Flush(flushToDisk: false);
                            lastHeaderFlushTick = tickNow;
                        }
                    }
                    else
                    {
                        pcmStream.Write(rawBuffers[i], 0, recorded);
                        pcmByteCount += recorded;
                    }
                    if (smoothed > peakRms) peakRms = smoothed;
                    if (smoothed >= NoiseThreshold) hasVoice = true;
                    wroteRecording = true;
                }

                byte[] pcmCopy = null;
                if (monitoring && hasMonitorSubscribers)
                {
                    pcmCopy = new byte[recorded];
                    Buffer.BlockCopy(rawBuffers[i], 0, pcmCopy, 0, recorded);
                }

                byte[] recPcmCopy = null;
                if (wroteRecording && hasRecordingSubscribers)
                {
                    if (pcmCopy != null)
                    {
                        recPcmCopy = pcmCopy;
                    }
                    else
                    {
                        recPcmCopy = new byte[recorded];
                        Buffer.BlockCopy(rawBuffers[i], 0, recPcmCopy, 0, recorded);
                    }
                }

                bool emitLevel = wroteRecording && hasLevelSubscribers;
                if (pcmCopy != null || recPcmCopy != null || emitLevel)
                {
                    pendingOut?.Add(new PendingAudioChunk
                    {
                        PcmCopy = pcmCopy,
                        RecordingPcmCopy = recPcmCopy,
                        RecordingId = liveRecordingId,
                        RecordingOffset = pcmByteCount - recorded,
                        TotalAfterChunk = totalMonitoredPcmBytes,
                        SmoothedRms = smoothed,
                        Bars = emitLevel ? ComputeWaveformBars(smoothed, random) : null,
                        Elapsed = emitLevel ? (DateTime.UtcNow - startedUtc) : TimeSpan.Zero,
                        EmitLevel = emitLevel,
                    });
                }
            }

            if (requeue && !stopping)
            {
                waveInUnprepareHeader(waveInHandle, ptr, (uint)hdrSize);
                hdr.dwBytesRecorded = 0;
                hdr.dwFlags = 0;
                Marshal.StructureToPtr(hdr, ptr, false);
                waveInPrepareHeader(waveInHandle, ptr, (uint)hdrSize);
                waveInAddBuffer(waveInHandle, ptr, (uint)hdrSize);
            }
        }
    }

    private void EmitPendingChunks(List<PendingAudioChunk> pending)
    {
        if (pending == null || pending.Count == 0) return;
        for (int i = 0; i < pending.Count; i++)
        {
            var chunk = pending[i];
            if (chunk.PcmCopy != null)
            {
                try { MonitorPcmCaptured?.Invoke(chunk.PcmCopy, chunk.PcmCopy.Length, chunk.TotalAfterChunk, chunk.SmoothedRms); } catch { }
            }
            if (chunk.RecordingPcmCopy != null)
            {
                try { RecordingPcmCaptured?.Invoke(chunk.RecordingId, chunk.RecordingOffset, chunk.RecordingPcmCopy); } catch { }
            }
            if (chunk.EmitLevel)
            {
                try { AudioLevelChanged?.Invoke(chunk.SmoothedRms, chunk.Bars, chunk.Elapsed); } catch { }
            }
        }
    }

    private void CleanupHandlesUnsafe()
    {
        if (hdrPointers != null)
        {
            int hdrSize = Marshal.SizeOf<WaveHdr>();
            for (int i = 0; i < hdrPointers.Length; i++)
            {
                if (hdrPointers[i] != IntPtr.Zero)
                {
                    if (waveInHandle != IntPtr.Zero)
                        waveInUnprepareHeader(waveInHandle, hdrPointers[i], (uint)hdrSize);
                    Marshal.FreeHGlobal(hdrPointers[i]);
                    hdrPointers[i] = IntPtr.Zero;
                }
            }
            hdrPointers = null;
        }
        if (dataPins != null)
        {
            for (int i = 0; i < dataPins.Length; i++)
            {
                if (dataPins[i].IsAllocated) dataPins[i].Free();
            }
            dataPins = null;
        }
        if (waveInHandle != IntPtr.Zero)
        {
            waveInClose(waveInHandle);
            waveInHandle = IntPtr.Zero;
        }
        bufferEvent?.Dispose();
        bufferEvent = null;
        stopEvent?.Dispose();
        stopEvent = null;
    }

    public static double ComputeRms16Bit(byte[] pcm, int length)
    {
        if (pcm == null || length < 2) return 0;
        int samples = length / 2;
        double sumSquares = 0;
        for (int i = 0; i + 1 < length; i += 2)
        {
            short sample = (short)(pcm[i] | (pcm[i + 1] << 8));
            double norm = sample / 32768.0;
            sumSquares += norm * norm;
        }
        return Math.Sqrt(sumSquares / Math.Max(1, samples));
    }

    public static double[] ComputeWaveformBars(double rms, Random rng = null)
    {
        var bars = new double[BarCount];
        double clamped = Math.Clamp(rms, 0.0, 1.0);
        double energy;
        if (clamped < NoiseThreshold)
        {
            energy = (clamped / NoiseThreshold) * 0.14;
        }
        else if (clamped < VoiceThreshold)
        {
            double t = (clamped - NoiseThreshold) / (VoiceThreshold - NoiseThreshold);
            energy = 0.22 + t * 0.42;
        }
        else
        {
            double boosted = Math.Min(1.0, (clamped - VoiceThreshold) * 2.2);
            energy = 0.62 + boosted * 0.38;
        }

        double center = (BarCount - 1) / 2.0;
        for (int i = 0; i < BarCount; i++)
        {
            double distance = Math.Abs(i - center) / center;
            double envelope = 1.0 - (distance * distance * 0.55);
            double jitter = rng == null ? 0.92 : (0.82 + rng.NextDouble() * 0.34);
            double h = 2.5 + energy * envelope * jitter * 21.5;
            bars[i] = Math.Clamp(Math.Round(h, 1), 2.5, 24.0);
        }
        return bars;
    }

    public static void WriteWavHeader(Stream stream, long pcmLength, int sampleRate = DefaultSampleRate)
    {
        uint clampedData = (uint)Math.Min((long)uint.MaxValue - 36L, Math.Max(0L, pcmLength));
        uint riffSize = 36u + clampedData;
        int byteRate = sampleRate * Channels * (BitsPerSample / 8);
        short blockAlign = (short)(Channels * (BitsPerSample / 8));
        using var writer = new BinaryWriter(stream, Encoding.ASCII, leaveOpen: true);
        writer.Write(Encoding.ASCII.GetBytes("RIFF"));
        writer.Write(riffSize);
        writer.Write(Encoding.ASCII.GetBytes("WAVE"));
        writer.Write(Encoding.ASCII.GetBytes("fmt "));
        writer.Write(16);
        writer.Write((short)1);
        writer.Write((short)Channels);
        writer.Write(sampleRate);
        writer.Write(byteRate);
        writer.Write(blockAlign);
        writer.Write((short)BitsPerSample);
        writer.Write(Encoding.ASCII.GetBytes("data"));
        writer.Write(clampedData);
        writer.Flush();
    }

    public static byte[] BuildWavBytes(byte[] pcmData, int sampleRate = DefaultSampleRate)
    {
        pcmData ??= Array.Empty<byte>();
        using var stream = new MemoryStream(44 + pcmData.Length);
        WriteWavHeader(stream, pcmData.Length, sampleRate);
        stream.Write(pcmData, 0, pcmData.Length);
        return stream.ToArray();
    }

    public static byte[] BuildSyntheticVoiceWav(int durationMs = 850, int sampleRate = DefaultSampleRate)
    {
        int sampleCount = Math.Max(1, (sampleRate * durationMs) / 1000);
        byte[] pcm = new byte[sampleCount * 2];
        for (int i = 0; i < sampleCount; i++)
        {
            double t = i / (double)sampleRate;
            double env = Math.Sin(Math.PI * i / sampleCount);
            short val = (short)(Math.Sin(2.0 * Math.PI * 220.0 * t) * 9000.0 * env);
            pcm[i * 2] = (byte)(val & 0xFF);
            pcm[i * 2 + 1] = (byte)((val >> 8) & 0xFF);
        }
        return BuildWavBytes(pcm, sampleRate);
    }

    public void Dispose()
    {
        monitoring = false;
        StopRecording();
        StopHardwareCapture();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WaveFormatEx
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WaveHdr
    {
        public IntPtr lpData;
        public uint dwBufferLength;
        public uint dwBytesRecorded;
        public IntPtr dwUser;
        public uint dwFlags;
        public uint dwLoops;
        public IntPtr lpNext;
        public IntPtr reserved;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WaveInCapsW
    {
        public ushort wMid;
        public ushort wPid;
        public uint vDriverVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szPname;
        public uint dwFormats;
        public ushort wChannels;
        public ushort wReserved1;
    }

    [DllImport("winmm.dll")] private static extern uint waveInGetNumDevs();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] private static extern int waveInGetDevCapsW(uint uDeviceID, ref WaveInCapsW pwic, uint cbwic);
    [DllImport("winmm.dll")] private static extern int waveInOpen(out IntPtr phwi, uint uDeviceID, ref WaveFormatEx pwfx, IntPtr dwCallback, IntPtr dwInstance, uint fdwOpen);
    [DllImport("winmm.dll")] private static extern int waveInPrepareHeader(IntPtr hwi, IntPtr pwh, uint cbwh);
    [DllImport("winmm.dll")] private static extern int waveInUnprepareHeader(IntPtr hwi, IntPtr pwh, uint cbwh);
    [DllImport("winmm.dll")] private static extern int waveInAddBuffer(IntPtr hwi, IntPtr pwh, uint cbwh);
    [DllImport("winmm.dll")] private static extern int waveInStart(IntPtr hwi);
    [DllImport("winmm.dll")] private static extern int waveInStop(IntPtr hwi);
    [DllImport("winmm.dll")] private static extern int waveInReset(IntPtr hwi);
    [DllImport("winmm.dll")] private static extern int waveInClose(IntPtr hwi);
}
