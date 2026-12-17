package app.typebridge;

import android.inputmethodservice.InputMethodService;
import android.text.InputType;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.ExtractedTextRequest;
import android.view.inputmethod.InputConnection;

/** A delayed AI response must never overwrite a different field or a newer edit. */
record EditorSelection(EditorInfo editor, InputConnection connection, String text, int start, int end, int offset) {
    static boolean allowed(EditorInfo info) {
        if (info == null || info.inputType == InputType.TYPE_NULL) return false;
        int type = info.inputType & (InputType.TYPE_MASK_CLASS | InputType.TYPE_MASK_VARIATION);
        return type != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD)
                && type != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)
                && type != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)
                && type != (InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
    }

    static EditorSelection capture(InputMethodService ime) {
        var editor = ime.getCurrentInputEditorInfo();
        var ic = ime.getCurrentInputConnection();
        if (!allowed(editor) || ic == null) return null;
        var data = ic.getExtractedText(new ExtractedTextRequest(), 0);
        if (data == null || data.text == null || data.startOffset < 0 || data.partialStartOffset > 0) return null;
        int start = Math.min(data.selectionStart, data.selectionEnd);
        int end = Math.max(data.selectionStart, data.selectionEnd);
        if (start < 0 || end > data.text.length() || (start == end && data.startOffset != 0)) return null;
        return new EditorSelection(editor, ic, data.text.toString(), start, end, data.startOffset);
    }

    String source() { return start == end ? text : text.substring(start, end); }

    boolean replace(InputMethodService ime, String result) {
        if (!equals(capture(ime)) || result.trim().isEmpty()) return false;
        if (source().equals(result)) return true;
        int from = start == end ? 0 : start + offset;
        int to = start == end ? text.length() : end + offset;
        connection.beginBatchEdit();
        try {
            if (!connection.setSelection(from, to)) return false;
            if (connection.commitText(result, 1)) return true;
            connection.setSelection(start + offset, end + offset);
            return false;
        } finally { connection.endBatchEdit(); }
    }
}
