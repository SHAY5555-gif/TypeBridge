package app.typebridge;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import org.json.JSONException;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.FileVisitResult;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.UUID;

/** Each new capture owns its own retry files. Earlier recordings stay where they are. */
final class CaptureStorage {
    static final String KEEP_AUDIO = "keep-new-recordings";

    private static final String FINISHED = "completed-audio/";
    private static final String DISCARDED = "discarded-audio/";
    private static final String SESSION = "(keep|temp)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

    static File begin(Context context) throws IOException {
        boolean keep = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE)
            .getBoolean(KEEP_AUDIO, false);
        File session = new File(new File(context.getFilesDir(), "recordings"),
            (keep ? "keep-" : "temp-") + UUID.randomUUID());
        Files.createDirectories(session.toPath());
        return new File(session, "capture.m4a");
    }

    static File archive(Context context) {
        return new File(context.getFilesDir(), "saved-audio");
    }

    private static boolean owns(Context context, File audio) {
        File session = audio.getParentFile();
        File root = new File(context.getFilesDir(), "recordings");
        return session != null && root.equals(session.getParentFile())
                && "capture.m4a".equals(audio.getName()) && session.getName().matches(SESSION);
    }

    // Revoke only this take's retry. A different surface may already own the pending slot.
    static void discard(Context context, SharedPreferences draft, File audio, String previous) {
        if (!owns(context, audio)) return;
        synchronized (draft) {
            var changes = draft.edit().putBoolean(DISCARDED + audio.getParentFile().getName(), true);
            String pending = draft.getString("pendingRecording", "");
            try {
                if (!pending.isEmpty() && audio.getAbsolutePath().equals(new JSONObject(pending).optString("audio"))) {
                    changes.remove("pendingRecording");
                    if (!previous.isEmpty()) {
                        File prior = new File(new JSONObject(previous).getString("audio"));
                        if (!audio.equals(prior) && prior.isFile()) changes.putString("pendingRecording", previous);
                    }
                }
            } catch (JSONException ignored) { /* Don't replace an unrecognized recovery record. */ }
            changes.apply();
        }
    }

    static void finishDiscard(Context context, SharedPreferences draft, File audio) {
        if (owns(context, audio)) finish(context, draft, audio.getParentFile().getName());
    }

    // The draft and cleanup intent must survive the same commit before audio can be released.
    static boolean complete(Context context, SharedPreferences draft, SharedPreferences.Editor result, File audio) {
        File session = audio.getParentFile();
        boolean owned = owns(context, audio);
        synchronized (draft) {
            String pending = draft.getString("pendingRecording", "");
            try {
                if (!pending.isEmpty() && audio.getAbsolutePath().equals(new JSONObject(pending).optString("audio")))
                    result.remove("pendingRecording");
            } catch (JSONException ignored) { /* Preserve an unrecognized recovery record. */ }
            if (owned) result.putBoolean(FINISHED + session.getName(), true);
            if (!result.commit()) return false;
        }
        if (owned) finish(context, draft, session.getName());
        return true;
    }

    static void recover(Context context) {
        for (String store : new String[]{"draft", "keyboard-draft"}) {
            SharedPreferences draft = context.getSharedPreferences(store, Context.MODE_PRIVATE);
            for (var entry : draft.getAll().entrySet()) {
                String key = entry.getKey();
                if (Boolean.TRUE.equals(entry.getValue())) {
                    if (key.startsWith(FINISHED)) finish(context, draft, key.substring(FINISHED.length()));
                    if (key.startsWith(DISCARDED)) finish(context, draft, key.substring(DISCARDED.length()));
                }
            }
        }
    }

    private static synchronized void finish(Context context, SharedPreferences draft, String name) {
        boolean discard = draft.getBoolean(DISCARDED + name, false);
        if (!name.matches(SESSION) || (!discard && !draft.getBoolean(FINISHED + name, false))) return;
        try {
            File root = new File(context.getFilesDir(), "recordings");
            File session = new File(root, name);
            File audio = new File(session, "capture.m4a");
            if (Files.isSymbolicLink(root.toPath()) || Files.isSymbolicLink(audio.toPath())
                    || !new File(root.getCanonicalFile(), name).equals(session.getCanonicalFile())) return;
            if (!session.exists()) {
                draft.edit().remove(FINISHED + name).remove(DISCARDED + name).apply();
                return;
            }
            if (!discard && session.getName().startsWith("keep-") && audio.isFile()) {
                Path folder = archive(context).toPath();
                if (Files.isSymbolicLink(folder)) return;
                Files.createDirectories(folder);
                Files.move(audio.toPath(), folder.resolve(session.getName().substring(5) + ".m4a"));
            }
            if (!Files.isDirectory(session.toPath(), LinkOption.NOFOLLOW_LINKS)) return;
            Files.walkFileTree(session.toPath(), new SimpleFileVisitor<Path>() {
                @Override public FileVisitResult visitFile(Path path, BasicFileAttributes attributes) throws IOException {
                    Files.deleteIfExists(path);
                    return FileVisitResult.CONTINUE;
                }
                @Override public FileVisitResult postVisitDirectory(Path directory, IOException error) throws IOException {
                    if (error != null) throw error;
                    Files.deleteIfExists(directory);
                    return FileVisitResult.CONTINUE;
                }
            });
            draft.edit().remove(FINISHED + name).remove(DISCARDED + name).apply();
        } catch (IOException error) {
            android.util.Log.w("TypeBridge", "CAPTURE_FINALIZATION_FAILED");
        }
    }
}
