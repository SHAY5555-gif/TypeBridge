package app.typebridge;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import java.net.HttpURLConnection;
import java.util.concurrent.CancellationException;
import java.util.concurrent.Executor;

/** One user action. Only the main thread delivers a result or cancels the action. */
final class DictationTask {
    private static final ThreadLocal<DictationTask> CURRENT = new ThreadLocal<>();
    private final Handler main = new Handler(android.os.Looper.getMainLooper());
    private final Context app;
    private final SharedPreferences draft;
    private final AudioCapture.Recording take;
    private final String previous;
    private volatile boolean cancelled;
    private Thread worker;
    private HttpURLConnection connection;

    // Edits and retries may be stopped, but don't own a newly recorded file.
    DictationTask() { this(null, null, null, ""); }

    DictationTask(Context context, SharedPreferences draft, AudioCapture.Recording take, String previous) {
        this.app = context == null ? null : context.getApplicationContext();
        this.draft = draft;
        this.take = take;
        this.previous = previous;
    }

    void execute(Executor executor, Runnable action) {
        executor.execute(() -> {
            synchronized (this) {
                if (cancelled) return;
                worker = Thread.currentThread();
            }
            CURRENT.set(this);
            try {
                action.run();
            } finally {
                CURRENT.remove();
                synchronized (this) {
                    worker = null;
                    connection = null;
                    if (cancelled) {
                        Thread.interrupted();
                        finishDiscard();
                    }
                }
            }
        });
    }

    void post(Runnable action) {
        // The user may cancel after the response arrives but before UI dispatch.
        if (!cancelled) main.post(() -> {
            if (!cancelled) action.run();
        });
    }

    synchronized void cancel() {
        if (cancelled) return;
        cancelled = true;
        if (take != null) {
            if (take.live() != null) take.live().cancel();
            CaptureStorage.discard(app, draft, take.file(), previous);
        }
        if (connection != null) {
            HttpURLConnection active = connection;
            new Thread(active::disconnect, "TypeBridge-disconnect").start();
        }
        if (worker != null) worker.interrupt();
        else finishDiscard();
    }

    private void finishDiscard() {
        if (take != null) CaptureStorage.finishDiscard(app, draft, take.file());
    }

    // Scope the synchronous HTTP and segmentation stack to this action, never to
    // the shared client. Other requests on the same device remain independent.
    static void checkpoint() {
        DictationTask task = CURRENT.get();
        if (task != null && task.cancelled) throw new CancellationException();
    }

    static void track(HttpURLConnection connection) {
        DictationTask task = CURRENT.get();
        if (task != null) synchronized (task) {
            if (connection != null) checkpoint();
            task.connection = connection;
        }
    }
}
