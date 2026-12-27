package app.typebridge;

import android.app.Dialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.inputmethodservice.InputMethodService;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.view.KeyEvent;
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
import android.widget.ScrollView;

public final class BridgeKeyboard extends InputMethodService {
    private KeyboardInputView keyboardView;
    private VoicePanel panel;
    private LinearLayout voiceContainer;
    private FrameLayout root;
    private Configuration inputConfiguration;
    private boolean resizing;
    private boolean panelBackDown;
    private int lastInsetLeft;
    private int lastInsetRight;
    private int lastInsetBottom;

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
        inputConfiguration = new Configuration(getResources().getConfiguration());
        // Some Android versions rebuild the IME window on size changes even
        // when the input method handles orientation. The recorder belongs to
        // these views, so attach them to the new frame until the take finishes.
        if (root != null && (keyboardView.hasVoiceWork() || panel.hasVoiceWork()
                || (resizing && voiceContainer.getVisibility() == View.VISIBLE))) {
            if (root.getParent() instanceof android.view.ViewGroup oldFrame) oldFrame.removeView(root);
            panel.setExplicitHostWindow(currentImeWindow());
            return root;
        }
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
        // Keep navigation reachable when a landscape display or a large font
        // leaves less height than the expanded draft and its actions need.
        ScrollView recordingArea = new ScrollView(this);
        recordingArea.addView(panel);
        voiceContainer.addView(recordingArea, new LinearLayout.LayoutParams(-1, -2, 1f));
        BridgeUi chromeUi = new BridgeUi(this);
        LinearLayout actions = panel.row();
        actions.setPadding(dp(16), dp(2), dp(16), dp(8));
        Button backToKeys = chromeUi.button("מקלדת", "bridge", false);
        fitNavigationButton(backToKeys);
        backToKeys.setOnClickListener(view -> {
            showVoiceMode(false);
            if (keyboardView != null) keyboardView.setPanelMode(KeyboardInputView.PanelMode.KEYS);
        });
        actions.addView(backToKeys, new LinearLayout.LayoutParams(0, dp(40), 1));
        Button settings = chromeUi.button("הגדרות", "settings", false);
        fitNavigationButton(settings);
        settings.setOnClickListener(view -> openVoiceSettings());
        LinearLayout.LayoutParams setLp = new LinearLayout.LayoutParams(0, dp(40), 1);
        setLp.setMarginStart(dp(6));
        actions.addView(settings, setLp);
        Button switchKeyboard = chromeUi.button("החלפה", "globe", false);
        fitNavigationButton(switchKeyboard);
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

    private void fitNavigationButton(Button button) {
        button.setPadding(dp(4), 0, dp(4), 0);
        button.setCompoundDrawablePadding(dp(4));
        BridgeUi.fitLabel(button, 10, 13);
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

    @Override public void onStartInputView(EditorInfo info, boolean restarting) {
        super.onStartInputView(info, restarting);
        Window imeWin = currentImeWindow();
        if (panel != null) panel.setExplicitHostWindow(imeWin);
        if (keyboardView != null) keyboardView.onEditorStarted(info);
        applySafePaddingAndTheme();
        if (root != null) root.requestApplyInsets();
    }

    @Override public void onUpdateSelection(int oldSelStart, int oldSelEnd, int newSelStart, int newSelEnd, int candidatesStart, int candidatesEnd) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd);
        if (keyboardView != null) keyboardView.onSelectionUpdated(newSelStart, newSelEnd);
    }

    boolean isResizingInputView() { return resizing; }

    @Override public void onConfigurationChanged(Configuration newConfig) {
        int sizeChanges = ActivityInfo.CONFIG_ORIENTATION | ActivityInfo.CONFIG_SCREEN_SIZE
                | ActivityInfo.CONFIG_SMALLEST_SCREEN_SIZE | ActivityInfo.CONFIG_SCREEN_LAYOUT;
        resizing = inputConfiguration != null && (inputConfiguration.diff(newConfig) & sizeChanges) != 0;
        inputConfiguration = new Configuration(newConfig);
        if (resizing && keyboardView != null) keyboardView.beforeResize();
        try {
            super.onConfigurationChanged(newConfig);
        } finally {
            resizing = false;
        }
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

        int left = lastInsetLeft, right = lastInsetRight;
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
        var bar = BridgeUi.buttonBarClearance(this);
        if (bar.left > 0 || bar.right > 0) {
            left = Math.max(left, bar.left);
            right = Math.max(right, bar.right);
            systemBottom = lastInsetBottom;
        } else if (bar.bottom > 0) {
            systemBottom = Math.max(systemBottom, 2 * bar.bottom);
        }
        root.setPadding(left, 0, right, systemBottom + extraBottomPx);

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

    @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && event.getRepeatCount() == 0) {
            panelBackDown = isInputViewShown() && keyboardView != null &&
                    (voiceContainer.isShown() || keyboardView.canHandleBack());
        }
        if (keyCode == KeyEvent.KEYCODE_BACK && panelBackDown) return true;
        return super.onKeyDown(keyCode, event);
    }

    @Override public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && panelBackDown) {
            panelBackDown = false;
            if (!event.isCanceled() && keyboardView != null && isInputViewShown()) {
                if (voiceContainer.isShown()) showVoiceMode(false);
                else keyboardView.handleBack();
            }
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    void openVoiceSettings() {
        showVoiceMode(false);
        if (keyboardView != null) keyboardView.openVoiceSettings();
    }

    private void showVoiceMode(boolean showVoice) {
        if (keyboardView == null || voiceContainer == null) return;
        keyboardView.stopBackspaceRepeat();
        if (panel != null) panel.setExplicitHostWindow(currentImeWindow());
        if (showVoice) {
            keyboardView.dismissStatus();
            if (panel != null) panel.refreshChoices();
            keyboardView.stopAndTranscribeIfRecording();
            keyboardView.setVisibility(View.GONE);
            voiceContainer.setVisibility(View.VISIBLE);
        } else {
            if (panel != null) {
                panel.dismissKeyboardDialog();
                panel.stopCapture();
            }
            voiceContainer.setVisibility(View.GONE);
            keyboardView.setVisibility(View.VISIBLE);
            keyboardView.onConfigUpdated();
        }
        applySafePaddingAndTheme();
    }

    private void openAppSettings() {
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private void disposeChildren() {
        if (keyboardView != null) { keyboardView.dispose(); keyboardView = null; }
        if (panel != null) { panel.dispose(); panel = null; }
    }

    @Override public void onWindowHidden() {
        if (keyboardView != null) keyboardView.stopBackspaceRepeat();
        panelBackDown = false;
        if (keyboardView != null) keyboardView.dismissStatus();
        if (panel != null) panel.dismissKeyboardDialog();
        boolean nonInteractive = !ScreenRecordingGuard.isDeviceInteractive(this)
                || ScreenRecordingGuard.isKeyguardLocked(this);
        if (nonInteractive) {
            // Screen turned off or device locked: keep recording alive and let ScreenRecordingGuard
            // enforce the 5-minute continuous screen-off cap without losing a single word.
            if (keyboardView != null) keyboardView.onHostScreenNonInteractive();
            if (panel != null) panel.onHostScreenNonInteractive();
        } else if (resizing) {
            // A framework window replacement may call onWindowHidden inside
            // the resize. A genuine dismissal must still finish the recording.
            new android.os.Handler(getMainLooper()).post(() -> {
                if (!isInputViewShown() && ScreenRecordingGuard.isDeviceInteractive(this)
                        && !ScreenRecordingGuard.isKeyguardLocked(this)) finishHiddenRecording();
            });
        } else {
            // User manually dismissed the keyboard while screen is active: transcribe & save (never discard!).
            finishHiddenRecording();
        }
        super.onWindowHidden();
    }

    private void finishHiddenRecording() {
        if (keyboardView != null) keyboardView.stopAndTranscribeIfRecording();
        if (panel != null) panel.stopCapture();
    }

    @Override public void onFinishInput() {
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
        disposeChildren();
        super.onDestroy();
    }
}
