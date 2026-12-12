package app.typebridge;

import android.content.Context;
import android.media.MediaRecorder;
import android.os.SystemClock;
import java.io.File;
import java.io.IOException;

final class AudioCapture {
    record Recording(File file, long capturedMicros, long trimMicros, String destinationScope) {
        Recording(File file, long capturedMicros, long trimMicros) { this(file, capturedMicros, trimMicros, ""); }

        Recording forDestination(String scope) { return new Recording(file, capturedMicros, trimMicros, scope); }
    }

    private String destinationScope;

    private MediaRecorder recorder;
    private File file;
    private long started;

    @SuppressWarnings("deprecation")
    void start(Context context, String destinationScope, Runnable onError) throws IOException {
        this.destinationScope = destinationScope;
        file = CaptureStorage.begin(context);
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
            recorder.setOnErrorListener((media, what, extra) -> onError.run());
            recorder.prepare();
            started = SystemClock.elapsedRealtime();
            recorder.start();
            amplitude(); // The first read enables peak tracking for subsequent meter polls.
        } catch (IOException | RuntimeException error) { cancel(); throw error; }
    }

    Recording stop(SilenceTimer silence) throws IOException {
        if (recorder == null) throw new IOException("אין הקלטה פעילה");
        try {
            long now = SystemClock.elapsedRealtime();
            silence.observe(now, amplitude());
            long trimMicros = Math.max(0, silence.quietMillis(now) - 1000) * 1000;
            recorder.stop();
            return new Recording(file, (SystemClock.elapsedRealtime() - started) * 1000, trimMicros, destinationScope);
        } catch (RuntimeException error) { throw new IOException("ההקלטה קצרה מדי. נסו שוב"); }
        finally { recorder.release(); recorder = null; }
    }

    void cancel() {
        if (recorder != null) {
            try { recorder.stop(); } catch (RuntimeException ignored) { }
            recorder.release();
            recorder = null;
        }
        if (file != null) {
            // Explicit user cancellation discards only the aborted temp file.
            // Normal stop() and screen-off auto-save always retain the file.
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            file = null;
        }
    }

    boolean isRecording() {
        return recorder != null;
    }

    File currentFile() {
        return file;
    }

    int amplitude() {
        try { return recorder == null ? -1 : recorder.getMaxAmplitude(); }
        catch (RuntimeException ignored) { return -1; }
    }
}
