package app.typebridge;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.net.Uri;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructPollfd;
import android.os.Binder;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.SystemClock;
import android.util.Base64;

import java.io.BufferedInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * A one-use rendezvous over Android's authorized shell, then one local socket.
 * No network port, broadcast, files, text in arguments or clipboard fallback.
 * The only responses after pairing are readiness changes and bounded result codes.
 */
public final class AgentPipeProvider extends ContentProvider {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static AgentEditor owner;
    private static String status;
    private static Session current;

    static synchronized void publish(AgentEditor editor, long generation, String result) {
        if (owner != null && owner != editor) detach(owner);
        owner = editor;
        String next = "STATE " + generation + " " + result;
        if (current != null && !next.equals(status)) current.offer(next);
        status = next;
    }

    static synchronized void detach(AgentEditor editor) {
        if (owner != editor) return;
        owner = null;
        if (current != null) current.close();
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        // DUMP is also enforced on the manifest. Never grant this capability to another application.
        if (Binder.getCallingUid() != Process.SHELL_UID) throw new SecurityException("ADB shell only");
        if (!"/session".equals(uri.getPath()) || !"r".equals(mode)) throw new FileNotFoundException();
        synchronized (AgentPipeProvider.class) {
            if (owner == null) throw new FileNotFoundException("AGENT_DISABLED");
            if (current != null) throw new FileNotFoundException("SESSION_BUSY");
            Session session = new Session(owner);
            ParcelFileDescriptor[] pipe;
            try {
                pipe = ParcelFileDescriptor.createPipe();
            } catch (IOException unavailable) {
                throw new FileNotFoundException("PIPE_UNAVAILABLE");
            }
            current = session;
            session.offer(status);
            new Thread(() -> session.serve(pipe[1]), "ime-agent").start();
            return pipe[0];
        }
    }

    private static final class Session {
        final AgentEditor editor;
        final String address = "tb-" + UUID.randomUUID();
        final String phoneProof = UUID.randomUUID().toString();
        final String hostProof = UUID.randomUUID().toString();
        final ArrayBlockingQueue<String> replies = new ArrayBlockingQueue<>(32);
        volatile LocalSocket peer;
        volatile boolean closed;

        Session(AgentEditor editor) { this.editor = editor; }

        void offer(String line) {
            if (!closed && !replies.offer(line)) close();
        }

        void close() {
            synchronized (AgentPipeProvider.class) {
                if (closed) return;
                closed = true;
                if (current == this) current = null;
                replies.clear();
                replies.offer("");
            }
        }

        void serve(ParcelFileDescriptor ticket) {
            try (LocalServerSocket listener = new LocalServerSocket(address)) {
                try (var out = new ParcelFileDescriptor.AutoCloseOutputStream(ticket)) {
                    // Independent random proofs prevent another local process impersonating either end.
                    out.write(("TB1 " + address + " " + phoneProof + " " + hostProof + "\n")
                            .getBytes(StandardCharsets.US_ASCII));
                }
                StructPollfd fd = new StructPollfd();
                fd.fd = listener.getFileDescriptor();
                fd.events = (short) OsConstants.POLLIN;
                if (Os.poll(new StructPollfd[]{fd}, 4000) != 1 || closed) return;
                try (LocalSocket socket = listener.accept()) {
                    if (socket.getPeerCredentials().getUid() != Process.SHELL_UID || closed) return;
                    socket.setSoTimeout(3000);
                    var input = new BufferedInputStream(socket.getInputStream());
                    var output = socket.getOutputStream();
                    output.write((phoneProof + "\n").getBytes(StandardCharsets.US_ASCII));
                    if (!hostProof.equals(line(input)) || closed) return;
                    socket.setSoTimeout(0);
                    peer = socket;
                    new Thread(() -> send(output), "ime-agent-status").start();
                    receive(input);
                }
            } catch (IOException | android.system.ErrnoException disconnected) {
                // An unpaired or disconnected host never gets a replay on the next transport.
            } finally {
                try { ticket.close(); } catch (IOException ignored) { }
                close();
            }
        }

        void send(OutputStream stream) {
            try {
                while (!closed) {
                    String reply = replies.poll(5, TimeUnit.SECONDS);
                    if (closed) return;
                    if (reply == null) reply = "PING";
                    stream.write((reply + "\n").getBytes(StandardCharsets.US_ASCII));
                }
            } catch (IOException | InterruptedException disconnected) {
                // Closing input below wakes the paired reader.
            } finally {
                close();
                try { peer.shutdownInput(); } catch (IOException ignored) { }
            }
        }

        void receive(InputStream stream) {
            try {
                long sequence = 0;
                while (!closed) {
                    String[] fields = line(stream).split(" ", 3);
                    if (fields.length == 1 && "CLOSE".equals(fields[0])) return;
                    if (fields.length != 3) return;
                    long id = Long.parseLong(fields[0]);
                    long generation = Long.parseLong(fields[1]);
                    if (id <= sequence) {
                        offer("ACK " + id + " DUPLICATE");
                        continue;
                    }
                    sequence = id;
                    byte[] bytes = Base64.decode(fields[2], Base64.NO_WRAP);
                    String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
                    long deadline = SystemClock.elapsedRealtime() + 750;
                    FutureTask<String> task = new FutureTask<>(() -> closed || SystemClock.elapsedRealtime() > deadline
                            ? "CANCELLED" : editor.insert(generation, text));
                    MAIN.post(task);
                    try {
                        offer("ACK " + id + " " + task.get(1, TimeUnit.SECONDS));
                    } finally {
                        MAIN.removeCallbacks(task);
                    }
                }
            } catch (IOException | IllegalArgumentException | InterruptedException
                     | java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException disconnected) {
                // Fail closed for malformed, interrupted or ambiguous requests. Never log input.
            } finally {
                close();
            }
        }

        private static String line(InputStream stream) throws IOException {
            var result = new StringBuilder();
            while (result.length() <= 32832) {
                int c = stream.read();
                if (c == '\n') return result.toString();
                if (c < 32 || c > 126) break;
                result.append((char) c);
            }
            throw new IOException();
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return null; }
    @Override public Cursor query(Uri uri, String[] fields, String where, String[] args, String order) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
}
