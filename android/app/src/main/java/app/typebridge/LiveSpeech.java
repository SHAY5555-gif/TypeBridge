package app.typebridge;

import android.util.Base64;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONObject;

/** The only credential sent to the phone is an expiring, single-use Scribe ticket. */
final class LiveSpeech extends WebSocketListener {
    interface Ticket { String get() throws Exception; }
    private static final OkHttpClient HTTP = new OkHttpClient.Builder().connectTimeout(4, TimeUnit.SECONDS)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build();
    private final CountDownLatch done = new CountDownLatch(1);
    private final ArrayDeque<byte[]> pending = new ArrayDeque<>();
    private final SpeechCoverage coverage = new SpeechCoverage();
    private final StringBuilder confirmed = new StringBuilder();
    private final String language;
    private final Ticket ticket;
    private volatile String preview = "";
    private WebSocket socket;
    private boolean ready, ended, finishing, closed, accepted;

    LiveSpeech(String language, Ticket ticket) {
        this.language = language;
        this.ticket = ticket;
    }

    void start() {
        Thread t = new Thread(() -> {
            try {
                String token = ticket.get();
                if (token.isEmpty()) { cancel(); return; }
                HttpUrl.Builder url = new HttpUrl.Builder().scheme("https").host("api.elevenlabs.io")
                        .addPathSegments("v1/speech-to-text/realtime")
                        .addQueryParameter("model_id", "scribe_v3_live")
                        .addQueryParameter("audio_format", "pcm_16000")
                        .addQueryParameter("commit_strategy", "manual")
                        .addQueryParameter("include_timestamps", "true")
                        .addQueryParameter("no_verbatim", "true")
                        .addQueryParameter("token", token);
                if (language.matches("[a-z]{2,3}")) url.addQueryParameter("language_code", language);
                synchronized (this) {
                    if (!closed) socket = HTTP.newWebSocket(new Request.Builder().url(url.build()).build(), this);
                }
            } catch (Exception ex) { cancel(); }
        }, "TypeBridge-live");
        t.start();
    }

    synchronized void offer(byte[] frame, int size) {
        if (ended || closed) return;
        coverage.add(frame, size);
        if (ready) send(frame, size, false);
        else if (pending.size() < 60) pending.add(Arrays.copyOf(frame, size));
        else cancel();
    }

    private void send(byte[] pcm, int count, boolean commit) {
        if (closed) return;
        try {
            JSONObject payload = new JSONObject().put("message_type", "input_audio_chunk")
                    .put("audio_base_64", Base64.encodeToString(pcm, 0, count, Base64.NO_WRAP))
                    .put("sample_rate", PcmCapture.RATE).put("commit", commit);
            if (socket.queueSize() > 256 * 1024 || !socket.send(payload.toString())) cancel();
        } catch (Exception ex) { cancel(); }
    }

    @Override public synchronized void onOpen(WebSocket ws, Response response) {
        if (closed) { ws.cancel(); return; }
        ready = true;
        while (!pending.isEmpty() && !closed) {
            byte[] data = pending.remove();
            send(data, data.length, false);
        }
        if (ended) finish();
    }

    @Override public synchronized void onMessage(WebSocket ws, String message) {
        if (closed) return;
        try {
            JSONObject body = new JSONObject(message);
            String type = body.optString("message_type", "");
            String text = body.optString("text", "").trim();
            if (type.equals("partial_transcript")) {
                preview = text;
            } else if (type.equals("committed_transcript_with_timestamps")) {
                if (!text.isEmpty()) {
                    coverage.account(body.optJSONArray("words"));
                    if (confirmed.length() > 0) confirmed.append(' ');
                    confirmed.append(text);
                    if (confirmed.length() > 64000) { cancel(); return; }
                    preview = text;
                    if (finishing) {
                        accepted = coverage.complete();
                        closed = true;
                        ws.close(1000, null);
                        done.countDown();
                    }
                }
            } else if (body.has("error") || type.contains("error") || type.equals("quota_exceeded")) {
                cancel();
            }
        } catch (Exception ex) { cancel(); }
    }

    @Override public void onFailure(WebSocket ws, Throwable error, Response response) { cancel(); }
    @Override public void onClosing(WebSocket ws, int code, String reason) { cancel(); }

    String preview() { return preview; }

    synchronized boolean onlySilence(long recordedSamples) {
        return coverage.onlySilence(recordedSamples);
    }

    synchronized void endAudio() {
        if (ended || closed) return;
        ended = true;
        if (ready) finish();
        // Also closes sessions saved for later recovery without a foreground upload.
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(this::cancel, 3000);
    }

    private void finish() {
        if (closed || finishing) return;
        finishing = true;
        send(new byte[3200], 3200, true);
    }

    String take(String expectedLanguage) {
        try {
            if (!expectedLanguage.equals(language) || !done.await(1750, TimeUnit.MILLISECONDS)) return "";
            synchronized (this) {
                if (!accepted) return "";
                accepted = false;
                return confirmed.toString();
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return "";
        } finally { cancel(); }
    }

    synchronized void cancel() {
        if (closed) return;
        closed = true;
        pending.clear();
        preview = "";
        if (socket != null) socket.cancel();
        done.countDown();
    }
}
