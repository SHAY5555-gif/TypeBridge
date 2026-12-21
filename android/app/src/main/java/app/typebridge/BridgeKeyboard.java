package app.typebridge;

import android.app.Dialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.inputmethodservice.InputMethodService;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.view.inputmethod.InputMethodSubtype;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

public final class BridgeKeyboard extends InputMethodService {
    private KeyboardInputView keyboardView;
    private VoicePanel panel;
    private LinearLayout voiceContainer;
    private FrameLayout root;
    private int lastInsetLeft;
    private int lastInsetRight;
    private int lastInsetBottom;
    private final AgentEditor agent = new AgentEditor();
    private boolean composing;
    private boolean editorVisible;

    boolean agentEnabled() { return agent.enabled(); }

    void enableAgent(boolean enabled) {
        agent.setEnabled(enabled && keyboardView != null && keyboardView.isAiStrip());
        updateAgent(false);
    }

    void keyboardStateChanged(KeyboardInputView view) {
        if (view != keyboardView) return;
        if (!view.isAiStrip()) enableAgent(false);
        else updateAgent(false);
    }

    private void updateAgent(boolean newEditor) {
        if (!agent.enabled()) return;
        boolean visible = editorVisible && keyboardView != null && keyboardView.isShown() && isInputViewShown();
        boolean blocked = composing || keyboardView == null || keyboardView.agentInputBusy();
        agent.update(this, newEditor, visible, blocked);
    }

    private boolean wantsAiStrip() {
        return getSharedPreferences("dictation-options", MODE_PRIVATE).getBoolean("kb-ai-strip", false);
    }

    @Override public boolean onEvaluateInputViewShown() {
        return wantsAiStrip() || super.onEvaluateInputViewShown();
    }

    @Override public boolean onShowInputRequested(int flags, boolean configChange) {
        // A mirrored phone can have a hardware keyboard. The strip has no letter keys to suppress.
        return wantsAiStrip() || super.onShowInputRequested(flags, configChange);
    }

    boolean canReceiveCloudText() {
        EditorInfo editor = getCurrentInputEditorInfo();
        if (!isInputViewShown() || editor == null || editor.inputType == InputType.TYPE_NULL
                || getPackageName().equals(editor.packageName)) return false;
        int type = editor.inputType & (InputType.TYPE_MASK_CLASS | InputType.TYPE_MASK_VARIATION);
        return type != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD)
                && type != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)
                && type != (InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)
                && type != (InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
    }

    IncomingHandoff receiveCloudText(String value) {
        var input = getCurrentInputConnection();
        EditorInfo editor = getCurrentInputEditorInfo();
        return IncomingHandoff.commitToEditor(input, value,
                () -> canReceiveCloudText() && getCurrentInputConnection() == input && getCurrentInputEditorInfo() == editor);
    }

    @Override public View onCreateInputView() {
        disposeChildren();
        root = new FrameLayout(this);

        keyboardView = new KeyboardInputView(this, this::openAppSettings, () -> showVoiceMode(true), this::applySafePaddingAndTheme);
        var manager = getSystemService(InputMethodManager.class);
        if (manager != null) applySubtype(manager.getCurrentInputMethodSubtype());
        root.addView(keyboardView, new FrameLayout.LayoutParams(-1, -2));

        voiceContainer = new LinearLayout(this);
        voiceContainer.setOrientation(LinearLayout.VERTICAL);
        voiceContainer.setBackgroundColor(VoicePanel.BACKGROUND);
        voiceContainer.setVisibility(View.GONE);
        panel = new VoicePanel(this, true, this::openAppSettings, text -> {
            var input = getCurrentInputConnection();
            return input != null && input.commitText(text, 1);
        });
        voiceContainer.addView(panel);
        BridgeUi chromeUi = new BridgeUi(this);
        LinearLayout actions = panel.row();
        actions.setPadding(dp(16), dp(2), dp(16), dp(8));
        Button backToKeys = chromeUi.button("מקלדת", "bridge", false);
        backToKeys.setTextSize(13f);
        backToKeys.setOnClickListener(view -> showVoiceMode(false));
        actions.addView(backToKeys, new LinearLayout.LayoutParams(0, dp(40), 1));
        Button settings = chromeUi.button("הגדרות", "settings", false);
        settings.setTextSize(13f);
        settings.setOnClickListener(view -> {
            showVoiceMode(false);
            if (keyboardView != null) keyboardView.openInlineSettings();
        });
        LinearLayout.LayoutParams setLp = new LinearLayout.LayoutParams(0, dp(40), 1);
        setLp.setMarginStart(dp(6));
        actions.addView(settings, setLp);
        Button switchKeyboard = chromeUi.button("החלפה", "globe", false);
        switchKeyboard.setTextSize(13f);
        switchKeyboard.setOnClickListener(view -> {
            var imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm != null) imm.showInputMethodPicker();
        });
        LinearLayout.LayoutParams swLp = new LinearLayout.LayoutParams(0, dp(40), 1);
        swLp.setMarginStart(dp(6));
        actions.addView(switchKeyboard, swLp);
        voiceContainer.addView(actions);
        root.addView(voiceContainer, new FrameLayout.LayoutParams(-1, -2));

        root.setOnApplyWindowInsetsListener((view, insets) -> {
            captureInsets(insets);
            applySafePaddingAndTheme();
            return insets;
        });
        applySafePaddingAndTheme();

        return root;
    }

    @Override protected void onCurrentInputMethodSubtypeChanged(InputMethodSubtype subtype) {
        super.onCurrentInputMethodSubtypeChanged(subtype);
        applySubtype(subtype);
    }

    private void applySubtype(InputMethodSubtype subtype) {
        if (keyboardView != null) keyboardView.onSystemLanguage(subtypeLanguage(subtype));
    }

    @SuppressWarnings("deprecation")
    private static String subtypeLanguage(InputMethodSubtype subtype) {
        if (subtype == null || !"keyboard".equals(subtype.getMode())) return "";
        if (subtype.containsExtraValueKey("TypeBridgeAiStrip")) return "ai";
        String tag = subtype.getLanguageTag();
        // Installed keyboards can still have the legacy locale-only subtypes in method.xml.
        if (tag.isEmpty()) tag = subtype.getLocale().replace('_', '-');
        String language = java.util.Locale.forLanguageTag(tag).getLanguage();
        return language.equals("iw") ? "he" : language;
    }

    @SuppressWarnings("deprecation")
    void syncPickerLanguage(String language) {
        var manager = getSystemService(InputMethodManager.class);
        if (manager == null || !isInputViewShown()) return;
        // Keep the checkmark in Android's picker in sync when the user has enabled
        // multiple subtypes. Never enable an OS language or switch to another IME.
        if (language.equals(subtypeLanguage(manager.getCurrentInputMethodSubtype()))) return;
        String id = new ComponentName(this, BridgeKeyboard.class).flattenToShortString();
        for (var method : manager.getEnabledInputMethodList()) {
            if (!id.equals(method.getId())) continue;
            for (var subtype : manager.getEnabledInputMethodSubtypeList(method, false)) {
                if (!language.equals(subtypeLanguage(subtype))) continue;
                try {
                    if (Build.VERSION.SDK_INT >= 28) switchInputMethod(id, subtype);
                    else {
                        Window window = currentImeWindow();
                        if (window != null && window.getAttributes().token != null) {
                            manager.setInputMethodAndSubtype(window.getAttributes().token, id, subtype);
                        }
                    }
                } catch (IllegalArgumentException | SecurityException ignored) {
                    // The IME can lose its window during a layout change. Keep the local choice.
                }
                return;
            }
            return;
        }
    }

    @Override public void onStartInput(EditorInfo info, boolean restarting) {
        super.onStartInput(info, restarting);
        composing = false;
        editorVisible = false;
        updateAgent(true);
    }

    @Override public void onStartInputView(EditorInfo info, boolean restarting) {
        super.onStartInputView(info, restarting);
        Window imeWin = currentImeWindow();
        if (panel != null) panel.setExplicitHostWindow(imeWin);
        if (keyboardView != null) keyboardView.onEditorStarted(info);
        editorVisible = true;
        updateAgent(true);
        if (root != null) root.post(() -> updateAgent(false));
        applySafePaddingAndTheme();
        if (root != null) root.requestApplyInsets();
    }

    @Override public void onUpdateSelection(int oldSelStart, int oldSelEnd, int newSelStart, int newSelEnd, int candidatesStart, int candidatesEnd) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd);
        composing = candidatesStart >= 0 && candidatesEnd > candidatesStart;
        updateAgent(false);
        if (keyboardView != null) keyboardView.onSelectionUpdated(newSelStart, newSelEnd);
    }

    @Override public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (keyboardView != null) keyboardView.onConfigUpdated();
        applySafePaddingAndTheme();
        if (root != null) root.requestApplyInsets();
    }

    private void captureInsets(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) {
            int mask = WindowInsets.Type.systemBars()
                | WindowInsets.Type.navigationBars()
                | WindowInsets.Type.mandatorySystemGestures()
                | WindowInsets.Type.tappableElement()
                | WindowInsets.Type.captionBar()
                | WindowInsets.Type.displayCutout();
            if (Build.VERSION.SDK_INT >= 34) mask |= WindowInsets.Type.systemOverlays();
            android.graphics.Insets vis = insets.getInsets(mask);
            android.graphics.Insets fallback = insets.getInsetsIgnoringVisibility(
                WindowInsets.Type.navigationBars()
                    | WindowInsets.Type.mandatorySystemGestures()
                    | WindowInsets.Type.tappableElement()
            );
            android.graphics.Insets side = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            lastInsetLeft = side.left;
            lastInsetRight = side.right;
            lastInsetBottom = Math.max(vis.bottom, fallback.bottom);
        } else {
            captureLegacyInsets(insets);
        }
    }

    @SuppressWarnings("deprecation")
    private void captureLegacyInsets(WindowInsets insets) {
        lastInsetLeft = insets.getSystemWindowInsetLeft();
        lastInsetRight = insets.getSystemWindowInsetRight();
        lastInsetBottom = insets.getSystemWindowInsetBottom();
    }

    private void applySafePaddingAndTheme() {
        if (root == null) return;
        SharedPreferences options = getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        int cushionMode = options.getInt("kb-bottom-space", 0);
        int extraBottomPx = cushionMode == 2 ? dp(22) : (cushionMode == 1 ? dp(12) : dp(2));

        int navFramePx = resolveNavBarFrameHeightPx();
        int navMode = readSecureInt("navigation_mode", 0);
        int hideBtn = readGlobalInt("navigation_bar_button_to_hide_keyboard", 1);

        int systemBottom = 0;
        if (Build.VERSION.SDK_INT >= 35 || lastInsetBottom > 0) {
            if (navMode != 2 || hideBtn != 0) {
                systemBottom = Math.max(lastInsetBottom, navFramePx);
            } else {
                systemBottom = Math.max(lastInsetBottom, dp(20));
            }
        }

        boolean voiceShowing = voiceContainer != null && voiceContainer.getVisibility() == View.VISIBLE;
        int bgColor = voiceShowing
            ? VoicePanel.BACKGROUND
            : (keyboardView != null ? keyboardView.currentBackgroundColor() : BridgeUi.SURFACE_CONTAINER);
        root.setBackgroundColor(bgColor);
        root.setPadding(lastInsetLeft, 0, lastInsetRight, systemBottom + extraBottomPx);

        boolean darkNavSurface = !voiceShowing && keyboardView != null && keyboardView.isDarkTheme();
        styleSoftInputNavBar(darkNavSurface);
    }

    private void styleSoftInputNavBar(boolean darkSurface) {
        Dialog dlg = getWindow();
        Window w = dlg != null ? dlg.getWindow() : null;
        if (w == null) return;
        if (Build.VERSION.SDK_INT < 35) setLegacyTransparentNavColor(w);
        if (Build.VERSION.SDK_INT >= 29) w.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController ic = w.getInsetsController();
            if (ic != null) {
                ic.setSystemBarsAppearance(
                    darkSurface ? 0 : WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                );
            }
        } else {
            setLegacyLightNavFlag(w.getDecorView(), !darkSurface);
        }
    }

    @SuppressWarnings("deprecation")
    private static void setLegacyTransparentNavColor(Window w) {
        w.setNavigationBarColor(Color.TRANSPARENT);
    }

    @SuppressWarnings("deprecation")
    private static void setLegacyLightNavFlag(View decor, boolean light) {
        int flags = decor.getSystemUiVisibility();
        if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        decor.setSystemUiVisibility(flags);
    }

    private int resolveNavBarFrameHeightPx() {
        int px = readAndroidDimen("navigation_bar_frame_height");
        if (px <= 0) px = readAndroidDimen("navigation_bar_height");
        int minPx = dp(48);
        int maxPx = dp(64);
        if (px < minPx) return minPx;
        return Math.min(px, maxPx);
    }

    private int readAndroidDimen(String name) {
        int id = getResources().getIdentifier(name, "dimen", "android");
        return id > 0 ? getResources().getDimensionPixelSize(id) : 0;
    }

    private int readSecureInt(String key, int fallback) {
        try { return Settings.Secure.getInt(getContentResolver(), key, fallback); }
        catch (Exception ignored) { return fallback; }
    }

    private int readGlobalInt(String key, int fallback) {
        try { return Settings.Global.getInt(getContentResolver(), key, fallback); }
        catch (Exception ignored) { return fallback; }
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private Window currentImeWindow() {
        Dialog dlg = getWindow();
        return dlg != null ? dlg.getWindow() : null;
    }

    private void showVoiceMode(boolean showVoice) {
        if (keyboardView == null || voiceContainer == null) return;
        keyboardView.stopBackspaceRepeat();
        if (panel != null) panel.setExplicitHostWindow(currentImeWindow());
        if (showVoice) {
            keyboardView.stopAndTranscribeIfRecording();
            keyboardView.setVisibility(View.GONE);
            voiceContainer.setVisibility(View.VISIBLE);
        } else {
            if (panel != null) panel.stopCapture();
            voiceContainer.setVisibility(View.GONE);
            keyboardView.setVisibility(View.VISIBLE);
        }
        updateAgent(true);
        applySafePaddingAndTheme();
    }

    private void openAppSettings() {
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private void disposeChildren() {
        if (keyboardView != null) { keyboardView.dispose(); keyboardView = null; }
        if (panel != null) { panel.dispose(); panel = null; }
    }

    @Override public void onFinishInputView(boolean finishingInput) {
        editorVisible = false;
        updateAgent(true);
        super.onFinishInputView(finishingInput);
    }

    @Override public void onWindowHidden() {
        editorVisible = false;
        updateAgent(true);
        if (keyboardView != null) keyboardView.stopBackspaceRepeat();
        boolean nonInteractive = !ScreenRecordingGuard.isDeviceInteractive(this)
                || ScreenRecordingGuard.isKeyguardLocked(this);
        if (nonInteractive) {
            // Screen turned off or device locked: keep recording alive and let ScreenRecordingGuard
            // enforce the 5-minute continuous screen-off cap without losing a single word.
            if (keyboardView != null) keyboardView.onHostScreenNonInteractive();
            if (panel != null) panel.onHostScreenNonInteractive();
        } else {
            // User manually dismissed the keyboard while screen is active: transcribe & save (never discard!).
            if (keyboardView != null) keyboardView.stopAndTranscribeIfRecording();
            if (panel != null) panel.stopCapture();
        }
        super.onWindowHidden();
    }

    @Override public void onFinishInput() {
        editorVisible = false;
        updateAgent(true);
        if (keyboardView != null) {
            keyboardView.stopBackspaceRepeat();
            keyboardView.cancelPinyin();
        }
        // Never cancel or interrupt an active voice recording on input connection transitions
        // or screen lock events.
        if (!ScreenRecordingGuard.isDeviceInteractive(this)) {
            if (keyboardView != null) keyboardView.onHostScreenNonInteractive();
            if (panel != null) panel.onHostScreenNonInteractive();
        }
        super.onFinishInput();
    }

    @Override public boolean onEvaluateFullscreenMode() { return false; }

    @Override public void onDestroy() {
        enableAgent(false);
        disposeChildren();
        super.onDestroy();
    }
}
