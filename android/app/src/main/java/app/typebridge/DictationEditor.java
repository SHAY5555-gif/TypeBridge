package app.typebridge;

import android.view.View;
import android.view.inputmethod.EditorInfo;
import java.util.Objects;

/** A rotation can restart both the IME and its client. Track only field metadata, never draft text. */
final class DictationEditor {
    private record Field(int uid, String app, int id, String name, int type) {
        static Field from(EditorInfo info, int uid) {
            if (uid < 0 || !EditorSelection.allowed(info) || info.packageName == null
                    || info.packageName.isEmpty()) return null;
            if ((info.fieldId == 0 || info.fieldId == View.NO_ID)
                    && (info.fieldName == null || info.fieldName.isEmpty())) return null;
            return new Field(uid, info.packageName, info.fieldId, info.fieldName, info.inputType);
        }
    }

    private Field original;
    private int generation;
    private boolean reconnected;
    private long reconnectUntil;
    private long settleUntil;

    void start(EditorInfo info, int uid, int editorGeneration) {
        original = Field.from(info, uid);
        generation = editorGeneration;
        reconnected = false;
        reconnectUntil = settleUntil = 0;
    }

    void resizing(long now) {
        // The framework may restart input inside onConfigurationChanged, then
        // the app recreates its editor asynchronously. Allow one client restart.
        reconnectUntil = now + 1800;
        settleUntil = now + 550;
    }

    void restarted(EditorInfo info, int uid, int newGeneration, boolean insideResize, long now) {
        if (generation + 1 == newGeneration && original != null && now < reconnectUntil
                && original.equals(Field.from(info, uid))) {
            generation = newGeneration;
            reconnected = true;
        }
        if (!insideResize) reconnectUntil = settleUntil = 0;
    }

    long waitMillis(long now) { return Math.max(0, settleUntil - now); }

    boolean matches(EditorInfo info, int uid, int editorGeneration) {
        return generation == editorGeneration && EditorSelection.allowed(info)
                && (!reconnected || Objects.equals(original, Field.from(info, uid)));
    }
}
