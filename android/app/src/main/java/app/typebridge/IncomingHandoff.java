package app.typebridge;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.PersistableBundle;
import android.view.inputmethod.ExtractedText;
import android.view.inputmethod.ExtractedTextRequest;
import android.view.inputmethod.InputConnection;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

enum IncomingHandoff {
    INSERTED("inserted", ""),
    COPIED("blocked", "CLIPBOARD_ONLY"),
    BLOCKED("blocked", "NO_ACTIVE_EDITOR"),
    UNCERTAIN("uncertain", "EDITOR_RESULT_UNKNOWN");

    final String state;
    final String reason;
    private static final int MAX_VERIFIED_CHARS = 8192;

    IncomingHandoff(String state, String reason) {
        this.state = state;
        this.reason = reason;
    }

    static IncomingHandoff standbyCopy(String text, Predicate<String> clipboard) {
        if (text.isEmpty()) return BLOCKED;
        try {
            if (clipboard.test(text)) return COPIED;
        } catch (RuntimeException ignored) {
            // Background clipboard writes can be denied.
        }
        return BLOCKED;
    }

    static IncomingHandoff commitToEditor(InputConnection input, String value, BooleanSupplier sameField) {
        if (input == null || value.isEmpty() || !sameField.getAsBoolean()) return BLOCKED;
        ExtractedTextRequest request = new ExtractedTextRequest();
        request.hintMaxChars = MAX_VERIFIED_CHARS;
        ExtractedText before = input.getExtractedText(request, 0);
        int originalOffset = before == null ? -1 : before.startOffset;
        String expected = null;
        int expectedCursor = -1;
        if (before != null && before.text != null) {
            int start = Math.min(before.selectionStart, before.selectionEnd);
            int end = Math.max(before.selectionStart, before.selectionEnd);
            if (before.text.length() <= MAX_VERIFIED_CHARS && value.length() <= MAX_VERIFIED_CHARS
                    && start >= 0 && end <= before.text.length()) {
                expected = before.text.subSequence(0, start).toString() + value + before.text.subSequence(end, before.text.length());
                expectedCursor = start + value.length();
            }
        }
        if (!sameField.getAsBoolean()) return BLOCKED;
        if (!input.commitText(value, 1)) return BLOCKED;
        if (expected == null || !sameField.getAsBoolean()) return UNCERTAIN;
        ExtractedText after = input.getExtractedText(request, 0);
        return after != null && after.text != null && sameField.getAsBoolean()
                && after.startOffset == originalOffset && after.selectionStart == expectedCursor
                && after.selectionEnd == expectedCursor && expected.contentEquals(after.text) ? INSERTED : UNCERTAIN;
    }

    static boolean copy(Context context, String text) {
        ClipboardManager clipboard = context.getSystemService(ClipboardManager.class);
        if (clipboard == null) return false;
        return writeMarkedClip(clipboard, ClipData.newPlainText("TypeBridge", text));
    }

    static boolean writeMarkedClip(ClipboardManager clipboard, ClipData clip) {
        String marker = UUID.randomUUID().toString();
        PersistableBundle extras = clip.getDescription().getExtras();
        if (extras == null) extras = new PersistableBundle();
        extras.putString("app.typebridge.handoff", marker);
        clip.getDescription().setExtras(extras);
        clipboard.setPrimaryClip(clip);
        // Android can silently ignore a write. Verify only our marker without reading clipboard contents.
        ClipDescription active = clipboard.getPrimaryClipDescription();
        return active != null && active.getExtras() != null
                && marker.equals(active.getExtras().getString("app.typebridge.handoff"));
    }
}
