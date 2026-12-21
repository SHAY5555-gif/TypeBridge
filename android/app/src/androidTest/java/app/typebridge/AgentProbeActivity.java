package app.typebridge;

import android.app.Activity;
import android.os.Bundle;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Synthetic acceptance fixture. No storage, network, clipboard or accessibility-based editing. */
public final class AgentProbeActivity extends Activity {
    private TextView evidence;
    private int commits;
    private int actions;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(32, 96, 32, 32);
        String scenario = getIntent().getStringExtra("scenario");
        EditText first = field("A", scenario);
        body.addView(first);
        body.addView(field("B", "normal"));
        evidence = new TextView(this);
        body.addView(evidence);
        setContentView(body);
        first.requestFocus();
        // Taking focus can move a zero-length selection at the beginning to the end.
        if ("start".equals(scenario)) first.setSelection(0);
        report(first, "A");
        first.post(() -> getSystemService(InputMethodManager.class).showSoftInput(first, InputMethodManager.SHOW_IMPLICIT));
    }

    private EditText field(String name, String scenario) {
        EditText field = new EditText(this) {
            @Override public boolean performAccessibilityAction(int action, Bundle arguments) { return false; }
            @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(info);
                info.setEditable(false);
                info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_TEXT);
                info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_PASTE);
            }
            @Override public InputConnection onCreateInputConnection(EditorInfo info) {
                InputConnection ic = super.onCreateInputConnection(info);
                if (ic == null) return null;
                return new InputConnectionWrapper(ic, false) {
                    @Override public boolean performEditorAction(int action) {
                        actions++;
                        report((EditText) findViewWithTag(name), name);
                        return false;
                    }
                    @Override public boolean commitText(CharSequence text, int cursor) {
                        commits++;
                        boolean accepted = !"reject".equals(scenario) && super.commitText(text, cursor);
                        report((EditText) findViewWithTag(name), name);
                        return accepted;
                    }
                };
            }
        };
        field.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setTag(name);
        field.setSaveEnabled(false);
        field.setHint("otp".equals(scenario) ? "Verification code" : "Synthetic " + name);
        field.setInputType(InputType.TYPE_CLASS_TEXT | ("password".equals(scenario)
                ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        field.setImeOptions(EditorInfo.IME_ACTION_DONE | ("private".equals(scenario)
                ? EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING : 0));
        if ("limited".equals(scenario)) field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(2)});
        // Android can apply its own 5,000-unit cap to a single-line EditText.
        // Exercise the full transport limit separately from editor truncation.
        if ("long".equals(scenario)) field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(16384)});
        if ("replace".equals(scenario) || "cursor".equals(scenario) || "start".equals(scenario)) {
            field.setText("ABCD");
            field.setSelection(1, "replace".equals(scenario) ? 3 : 1);
        }
        field.setMaxLines(2);
        return field;
    }

    private void report(EditText field, String name) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(field.getText().toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (byte b : digest) out.append(String.format(java.util.Locale.ROOT, "%02x", b));
            evidence.setText(name + " " + commits + " " + actions + " " + field.getSelectionStart() + " " + out);
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
