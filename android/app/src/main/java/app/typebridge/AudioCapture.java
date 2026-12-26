package app.typebridge;

import android.content.Context;
import android.media.MediaRecorder;
import android.os.SystemClock;
import java.io.File;
import java.io.IOException;

final class AudioCapture {
    record Recording(File file, long capturedMicros, long trimMicros, String destinationScope, LiveSpeech live) {
        Recording(File file, long capturedMicros, long trimMicros, String destinationScope) {
            this(file, capturedMicros, trimMicros, destinationScope, null);
        }
        Recording(File file, long capturedMicros, long trimMicros) { this(file, capturedMicros, trimMicros, ""); }

        Recording forDestination(String scope) { return new Recording(file, capturedMicros, trimMicros, scope); }
    }

    private Context app;
    private String destinationScope;

    private MediaRecorder recorder;
    private PcmCapture pcm;
    private LiveSpeech live;
    private File file;
    private long started;
    private final InputSignal signal = new InputSignal();
    private int generation;

    String warning() { return signal.warning(); }
    private void postError(int take, Runnable onError) {
        new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
            if (generation == take && isRecording()) onError.run();
        });
    }

    private boolean silenced() {
        if (InputSignal.muted(app)) return true;
        if (android.os.Build.VERSION.SDK_INT < 29) return false;
        try {
            if (pcm != null) return pcm.silenced();
            var config = recorder == null ? null : recorder.getActiveRecordingConfiguration();
            return config != null && config.isClientSilenced();
        } catch (RuntimeException unavailable) { return false; }
    }

    @SuppressWarnings("deprecation")
    void start(Context context, String destinationScope, Runnable onError) throws IOException {
        this.destinationScope = destinationScope;
        app = context.getApplicationContext();
        int take = ++generation;
        signal.reset(SystemClock.elapsedRealtime());
        if (InputSignal.muted(app)) throw new InputSignal.Muted();
        file = CaptureStorage.begin(context);
        var options = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        BridgeClient client = new BridgeClient(context);
        live = client.liveSpeech(destinationScope, options);
        if (live != null) {
            try {
                pcm = new PcmCapture(live);
                pcm.start(file, () -> postError(take, onError));
                live.start();
                return;
            } catch (IOException | RuntimeException unsupported) {
                if (pcm != null) live.cancel();
                pcm = null;
                live = null;
                // Some microphones cannot capture PCM16. Keep the original AAC path.
            }
        }
        recorder = new MediaRecorder();
        try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioSamplingRate(44100);
            recorder.setAudioEncodingBitRate(96000);
            recorder.setMaxDuration(0);
            recorder.setMaxFileSize(0L);
            recorder.setOutputFile(file.getAbsolutePath());
            recorder.setOnErrorListener((media, what, extra) -> postError(take, onError));
            recorder.prepare();
            started = SystemClock.elapsedRealtime();
            recorder.start();
            amplitude(); // The first read enables peak tracking for subsequent meter polls.
        } catch (IOException | RuntimeException error) { cancel(); throw error; }
    }

    Recording stop(SilenceTimer silence) throws IOException {
        if (isRecording()) silence.observe(SystemClock.elapsedRealtime(), amplitude());
        if (pcm != null) {
            try {
                long now = SystemClock.elapsedRealtime();
                long trim = Math.max(0, silence.quietMillis(now) - 1000) * 1000;
                long duration = pcm.stop();
                if (signal.noAudio()) {
                    live.cancel();
                    throw new AudioSegments.NoRecordedAudio();
                }
                return new Recording(file, duration, trim, destinationScope, live);
            } catch (AudioSegments.NoRecordedAudio silent) {
                finishSilentCapture();
                throw silent;
            } finally { pcm = null; live = null; }
        }
        if (recorder == null) throw new IOException("אין הקלטה פעילה");
        try {
            long now = SystemClock.elapsedRealtime();
            long trimMicros = Math.max(0, silence.quietMillis(now) - 1000) * 1000;
            recorder.stop();
            if (signal.noAudio()) {
                finishSilentCapture();
                throw new AudioSegments.NoRecordedAudio();
            }
            return new Recording(file, (SystemClock.elapsedRealtime() - started) * 1000, trimMicros, destinationScope);
        } catch (RuntimeException error) { throw new IOException("ההקלטה קצרה מדי. נסו שוב"); }
        finally { recorder.release(); recorder = null; }
    }

    private void finishSilentCapture() {
        // Unlike a deliberate cancel, silence respects the audio retention choice.
        var draft = app.getSharedPreferences("draft", Context.MODE_PRIVATE);
        CaptureStorage.complete(app, draft, draft.edit(), file);
    }

    void cancel() {
        if (pcm != null) { pcm.cancel(); pcm = null; live = null; }
        if (recorder != null) {
            try { recorder.stop(); } catch (RuntimeException ignored) { }
            recorder.release();
            recorder = null;
        }
        if (file != null) {
            var draft = app.getSharedPreferences("draft", Context.MODE_PRIVATE);
            CaptureStorage.discard(app, draft, file, "");
            CaptureStorage.finishDiscard(app, draft, file);
            file = null;
        }
    }

    boolean isRecording() {
        return recorder != null || pcm != null;
    }

    File currentFile() {
        return file;
    }

    String livePreview() { return pcm == null ? "" : pcm.preview(); }

    int amplitude() {
        int peak;
        try { peak = pcm != null ? pcm.amplitude() : recorder == null ? -1 : recorder.getMaxAmplitude(); }
        catch (RuntimeException ignored) { peak = -1; }
        long now = SystemClock.elapsedRealtime();
        signal.observe(now, peak, signal.checkDue(now) && silenced());
        return peak;
    }
}
