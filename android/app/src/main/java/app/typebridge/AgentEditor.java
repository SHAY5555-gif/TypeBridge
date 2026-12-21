package app.typebridge;

import android.app.KeyguardManager;
import android.content.ComponentName;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;

import java.util.regex.Pattern;

/** Main-thread gate for a single, already composed string. Never reads the editor or clipboard. */
final class AgentEditor {
    private static final Pattern PRIVATE = Pattern.compile(
            "password|passcode|passphrase|one[ _-]?time|otp|verification|security[ _-]?code|\\bpin\\b|"
            + "cvv|cvc|credit|debit|payment|card[ _-]?(number|no|expiry)|iban|"
            + "סיסמ|קוד|אימות|אשראי|תשלום|密码|驗證碼|验证码|银行卡|信用卡|رمز|المرور",
            Pattern.CASE_INSENSITIVE);
    private BridgeKeyboard service;
    private InputConnection input;
    private EditorInfo editor;
    private boolean busy;
    private boolean enabled;
    private long generation;
    private String state = "NO_EDITOR";

    boolean enabled() { return enabled; }

    void setEnabled(boolean allow) {
        if (enabled == allow) return;
        enabled = allow;
        generation++;
        if (!allow) {
            AgentPipeProvider.detach(this);
            service = null;
            input = null;
            editor = null;
            state = "NO_EDITOR";
        }
    }

    void update(BridgeKeyboard ime, boolean restarting, boolean visible, boolean blocked) {
        service = ime;
        InputConnection next = visible ? ime.getCurrentInputConnection() : null;
        EditorInfo info = visible ? ime.getCurrentInputEditorInfo() : null;
        boolean changed = restarting || next != input || info != editor || busy != blocked;
        input = next;
        editor = info;
        busy = blocked;
        String result = availability();
        if (changed || !state.equals(result)) generation++;
        state = result;
        AgentPipeProvider.publish(this, generation, state);
    }

    static boolean permitted(EditorInfo info) {
        if (!EditorSelection.allowed(info) || info.packageName == null || info.packageName.isEmpty()
                || (info.inputType & InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT
                || (info.imeOptions & EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING) != 0) return false;
        return !sensitive(info.fieldName) && !sensitive(info.hintText) && !sensitive(info.privateImeOptions);
    }

    private static boolean sensitive(CharSequence hint) {
        return hint != null && PRIVATE.matcher(hint).find();
    }

    private String availability() {
        if (!enabled || service == null) return "AGENT_DISABLED";
        if (editor == null || input == null || !service.isInputViewShown()) return "NO_EDITOR";
        if (editor != service.getCurrentInputEditorInfo() || input != service.getCurrentInputConnection()) {
            return "FOCUS_CHANGED";
        }
        if (busy) return "COMPOSING_BUSY";
        if (!permitted(editor) || service.getPackageName().equals(editor.packageName)) return "SENSITIVE_FIELD";
        PowerManager power = service.getSystemService(PowerManager.class);
        KeyguardManager lock = service.getSystemService(KeyguardManager.class);
        if (power == null || lock == null || !power.isInteractive() || lock.isKeyguardLocked()) return "NO_EDITOR";
        return "READY";
    }

    String insert(long expectedGeneration, String text) {
        if (expectedGeneration != generation) return "FOCUS_CHANGED";
        String status = availability();
        if (!"READY".equals(status)) return status;
        String selected = Settings.Secure.getString(service.getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
        if (selected == null || !new ComponentName(service, BridgeKeyboard.class)
                .equals(ComponentName.unflattenFromString(selected))) return "IME_NOT_ACTIVE";
        return commit(input, text);
    }

    static String commit(InputConnection target, String text) {
        if (text.isEmpty() || text.length() > 8192) return "REJECTED";
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isISOControl(c) || c == '\u2028' || c == '\u2029') return "REJECTED";
        }
        try {
            // The receiving app can still filter or truncate an accepted edit.
            return target.commitText(text, 1) ? "COMMIT_ACCEPTED" : "REJECTED";
        } catch (RuntimeException uncertain) {
            return "UNKNOWN";
        }
    }
}
