package app.typebridge;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaRecorder;
import android.os.Process;
import android.os.SystemClock;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicInteger;

/** One microphone, one clock. The retry file is encoded even if the live socket fails. */
final class PcmCapture {
    static final int RATE = 16000;
    private static final int FRAME = 3200; // 100 ms, mono PCM16
    private final LiveSpeech live;
    private final AtomicInteger peak = new AtomicInteger();
    private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    private AudioRecord mic;
    private MediaCodec encoder;
    private MediaMuxer muxer;
    private Thread worker;
    private volatile boolean stopping;
    private volatile boolean failed;
    private long samples;
    private int track = -1;
    private boolean wroteSample;
    private boolean muxerStopped;

    PcmCapture(LiveSpeech live) { this.live = live; }

    @SuppressLint("MissingPermission")
    void start(File path, Runnable onError) throws IOException {
        try {
            int minimum = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (minimum < 1) throw new IOException("UNSUPPORTED_PCM");
            mic = new AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(10 * FRAME, minimum * 2));
            MediaFormat fmt = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 1);
            fmt.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            fmt.setInteger(MediaFormat.KEY_BIT_RATE, 64000);
            fmt.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, FRAME);
            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
            encoder.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            encoder.start();
            muxer = new MediaMuxer(path.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            mic.startRecording();
            if (mic.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException("MIC_UNAVAILABLE");
            worker = new Thread(() -> record(onError), "TypeBridge-audio");
            worker.start();
        } catch (IOException | RuntimeException ex) {
            release();
            live.cancel();
            throw ex;
        }
    }

    private void record(Runnable onError) {
        byte[] frame = new byte[FRAME];
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
            while (!stopping) {
                int n = mic.read(frame, 0, FRAME, AudioRecord.READ_BLOCKING);
                if (n <= 0) {
                    if (stopping) break;
                    throw new IOException("MIC_READ_FAILED");
                }
                ByteBuffer pcm = ByteBuffer.wrap(frame, 0, n).order(ByteOrder.LITTLE_ENDIAN);
                int max = 0;
                while (pcm.remaining() >= 2) max = Math.max(max, Math.abs((int) pcm.getShort()));
                peak.accumulateAndGet(max, Math::max);
                encode(frame, n);
                live.offer(frame, n);
            }
            encode(frame, 0);
        } catch (Exception ex) {
            failed = true;
            live.cancel();
        } finally {
            release();
            if (!stopping) onError.run();
        }
    }

    private void encode(byte[] bytes, int count) throws IOException {
        long deadline = SystemClock.elapsedRealtime() + 1000;
        int offset = 0;
        do {
            int slot = encoder.dequeueInputBuffer(5000);
            if (slot >= 0) {
                ByteBuffer buf = encoder.getInputBuffer(slot);
                if (buf == null) throw new IOException("AAC_INPUT");
                int size = Math.min(buf.remaining(), count - offset) & ~1;
                if (size == 0 && count != 0) throw new IOException("AAC_FRAME");
                buf.put(bytes, offset, size);
                encoder.queueInputBuffer(slot, 0, size, samples * 1000000L / RATE,
                        count == 0 ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0);
                samples += size / 2;
                offset += size;
            }
            boolean flush = count == 0 && slot >= 0;
            while (SystemClock.elapsedRealtime() < deadline) {
                int out = encoder.dequeueOutputBuffer(info, flush ? 5000 : 0);
                if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    track = muxer.addTrack(encoder.getOutputFormat());
                    muxer.start();
                } else if (out >= 0) {
                    try {
                        if (info.size > 0 && (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
                            ByteBuffer data = encoder.getOutputBuffer(out);
                            if (track < 0 || data == null) throw new IOException("AAC_OUTPUT");
                            muxer.writeSampleData(track, data, info);
                            wroteSample = true;
                        }
                    } finally { encoder.releaseOutputBuffer(out, false); }
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return;
                } else if (!flush) break;
            }
            if (SystemClock.elapsedRealtime() >= deadline) throw new IOException("AAC_STALLED");
        } while (count == 0 || offset < count);
    }

    private void release() {
        if (mic != null) try { mic.release(); } catch (RuntimeException ignored) { }
        if (encoder != null) try { encoder.release(); } catch (RuntimeException ignored) { }
        if (muxer != null) {
            if (track >= 0) try {
                muxer.stop();
                muxerStopped = true;
            } catch (RuntimeException ex) { failed = true; }
            try { muxer.release(); } catch (RuntimeException ignored) { }
        }
    }

    boolean silenced() {
        if (android.os.Build.VERSION.SDK_INT < 29) return false;
        var config = mic.getActiveRecordingConfiguration();
        return config != null && config.isClientSilenced();
    }

    int amplitude() { return peak.getAndSet(0); }
    String preview() { return live.preview(); }
    boolean interrupted() { return failed; }
    long stop() throws IOException {
        stopping = true;
        try { mic.stop(); } catch (RuntimeException ignored) { }
        try { worker.join(1450); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); failed = true; }
        if (worker.isAlive() || !muxerStopped || !wroteSample) {
            live.cancel();
            throw new IOException("RECORDING_INCOMPLETE");
        }
        if (live.onlySilence(samples)) {
            live.cancel();
            throw new AudioSegments.NoRecordedAudio();
        }
        // A source or encoder failure can still leave a finalized AAC prefix.
        // Never treat a partial live response as the end of this take.
        if (failed) live.cancel();
        else live.endAudio();
        return samples * 1000000L / RATE;
    }

    void cancel() {
        live.cancel();
        try { stop(); } catch (IOException ignored) { }
    }
}
