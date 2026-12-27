package app.typebridge;

import android.Manifest;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.inputmethodservice.InputMethodService;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewConfiguration;
import android.view.Window;
import android.view.inputmethod.EditorInfo;
import android.widget.HorizontalScrollView;
import android.graphics.drawable.InsetDrawable;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupWindow;
import android.widget.ScrollView;
import android.widget.Space;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Google Gboard 18.6.3 Material 3 (GM3) reconstructed multilingual keyboard (Hebrew / English / Two-Page Symbols)
 * with inline Gboard Voice Typing bar (keeping keys live underneath), 2x4 Access Points power grid,
 * inline quick settings, clipboard drawer, spacebar cursor trackpad, and Material You dynamic colors.
 */
@android.annotation.SuppressLint({"SetTextI18n", "ClickableViewAccessibility", "ViewConstructor"})
final class KeyboardInputView extends LinearLayout {
    private static final String[] NUMBER_ROW = {"1", "2", "3", "4", "5", "6", "7", "8", "9", "0"};

    // Exact Gboard 18.6.3 Israeli Hebrew layout (res/uzJ.xml + res/tpS.xml: D01..D10, C01..C10, B00..B08)
    static final String[][] HEBREW_ROWS = {
        {"'", "-", "ק", "ר", "א", "ט", "ו", "ן", "ם", "פ"},
        {"ש", "ד", "ג", "כ", "ע", "י", "ח", "ל", "ך", "ף"},
        {"ז", "ס", "ב", "ה", "נ", "מ", "צ", "ת", "ץ"}
    };
    static final String[][] ENGLISH_ROWS = {
        {"q", "w", "e", "r", "t", "y", "u", "i", "o", "p"},
        {"a", "s", "d", "f", "g", "h", "j", "k", "l"},
        {"z", "x", "c", "v", "b", "n", "m"}
    };
    private static final String[][] SYMBOL_ROWS = {
        {"1", "2", "3", "4", "5", "6", "7", "8", "9", "0"},
        {"@", "#", "₪", "$", "_", "&", "-", "+", "(", ")"},
        {"*", "\"", "'", ":", ";", "!", "?", "/"}
    };
    private static final String[][] SYMBOL_MORE_ROWS = {
        {"~", "`", "|", "•", "√", "π", "÷", "×", "§", "Δ"},
        {"€", "£", "¥", "^", "°", "=", "{", "}", "\\", "%"},
        {"[", "]", "<", ">", "≤", "≥", "±", "≠"}
    };
    private static final String[] QUICK_PUNCTUATION = {"?", "!", "\"", "'", "/", ":", ";", "@", "₪", "-"};

    enum Mode { HEBREW, ENGLISH, PINYIN, SYMBOLS, SYMBOLS_MORE }
    enum PanelMode { KEYS, ACCESS_GRID, SETTINGS, CLIPBOARD, PICK_SPOKEN_LANG, PICK_TARGET_LANG, AI }

    private final InputMethodService ime;
    private final BridgeUi ui;
    private final BridgeClient client;
    private final SharedPreferences options, kbDraftPrefs, appDraftPrefs;
    private final TranscriptHistory history;
    private final AudioCapture capture = new AudioCapture();
    private final SilenceTimer silence = new SilenceTimer();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final Runnable openAppSettings;
    private final Runnable openFullVoicePanel;
    private final Runnable onAppearanceChanged;
    private String langRegionFilter = "common";

    // Gboard 44dp Header Strip (Dual-state: Idle Access Strip <-> Inline Voice Typing Strip)
    // A candidate can disappear on the first tap. A second tap in the same spot
    // must not press the newly exposed microphone, translate or clipboard button.
    static final class SuggestionHeader extends FrameLayout {
        private final int tapRadius;
        private float lastX, lastY;
        private long releasedAt = -1;
        private boolean justSelected;

        SuggestionHeader(Context context) {
            super(context);
            var config = ViewConfiguration.get(context);
            tapRadius = Math.min(config.getScaledDoubleTapSlop(), 3 * config.getScaledTouchSlop());
        }

        void candidateAccepted() { justSelected = releasedAt >= 0; }

        @Override public boolean dispatchTouchEvent(MotionEvent event) {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                long gap = event.getEventTime() - releasedAt;
                boolean repeat = justSelected && gap >= 0 && gap <= ViewConfiguration.getDoubleTapTimeout()
                        && Math.hypot(event.getX() - lastX, event.getY() - lastY) <= tapRadius;
                justSelected = false;
                releasedAt = -1;
                if (repeat) return true;
            } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                lastX = event.getX();
                lastY = event.getY();
                releasedAt = event.getEventTime();
            }
            return super.dispatchTouchEvent(event);
        }
    }

    private final SuggestionHeader headerStrip;
    private final LinearLayout idleHeaderRow;
    private final LinearLayout voiceHeaderRow;
    private final ImageButton gridLauncherBtn;
    private final ImageButton headerSettingsBtn;
    private final ImageButton headerClipboardBtn;
    private final ImageButton headerTranslateBtn;
    private final ImageButton headerPolishBtn;
    private final TextView idleStatusBanner;
    private final LinearLayout idleIconsGroup;
    private final ImageButton headerMicBtn;

    private final Button cancelVoice;
    private final TextView voiceLangChip;
    private DictationTask activeTask;
    private String processingLabel = "";
    private String inputWarning = "";
    private final TextView voiceStateLabel;
    private final VoiceMicOrb voiceMicOrb;
    private final ImageButton voiceBackspaceBtn;

    private final LinearLayout quickPunctBar;
    private final TypingSurface keyContainer;
    private final List<KeyView> englishLetters = new ArrayList<>(26);
    private ImageButton englishShift;
    private final FrameLayout inlineHost;
    private final ScrollView inlineScroll;
    private final LinearLayout inlineBody;

    private PopupWindow keyPreviewPopup;
    private PopupWindow statusPopup;
    private final Runnable dismissNotice = this::dismissStatus;
    private TextView keyPreviewText;

    private Mode mode = Mode.HEBREW;
    private Mode lastLetterMode = Mode.HEBREW;
    private PanelMode panelMode = PanelMode.KEYS;
    private record PanelReturn(PanelMode mode, int scroll, boolean fullVoice) {}
    private final java.util.ArrayDeque<PanelReturn> panelParents = new java.util.ArrayDeque<>();
    private BridgeUi.GboardPalette palette;
    private boolean shifted = false;
    private boolean capsLock = false;
    private boolean recording = false;
    private boolean busy = false;
    private boolean disposed = false;
    private long recordingStarted = 0L;
    private long lastShiftTapMs = 0L;
    private long backspaceStartMs = 0L;
    private long lastSpaceTapMs = 0L;
    private View activeBackspaceView = null;
    private boolean backspaceHeld = false;
    private boolean backspaceRepeatScheduled = false;
    private final ImageButton headerAiBtn;
    private final Button translationBanner;
    private final LinearLayout commandBar;
    private final TextView commandLabel;
    private final HorizontalScrollView candidates;
    private final LinearLayout candidateRow;
    private String pinyin = "";
    private boolean loadingPinyin;
    private String command = "";
    private EditorSelection commandSource;
    private boolean choosingVoiceTarget;
    private int editorGeneration;
    private final DictationEditor recordingEditor = new DictationEditor();
    private String pendingScreenOffTranscript = "";
    private ScreenRecordingGuard screenGuard;

    private final Runnable backspaceRepeat = new Runnable() {
        @Override public void run() {
            backspaceRepeatScheduled = false;
            if (disposed || !backspaceHeld || panelMode != PanelMode.KEYS
                    || activeBackspaceView == null
                    || !activeBackspaceView.isAttachedToWindow()
                    || !activeBackspaceView.isShown()
                    || !activeBackspaceView.isPressed()) {
                stopBackspaceRepeat();
                return;
            }
            long elapsed = SystemClock.elapsedRealtime() - backspaceStartMs;
            if (elapsed > 1400L) {
                deletePreviousWord();
                if (backspaceHeld && activeBackspaceView != null && activeBackspaceView.isAttachedToWindow() && activeBackspaceView.isPressed()) {
                    backspaceRepeatScheduled = true;
                    handler.postDelayed(this, 120);
                }
            } else {
                performBackspace();
                if (backspaceHeld && activeBackspaceView != null && activeBackspaceView.isAttachedToWindow() && activeBackspaceView.isPressed()) {
                    backspaceRepeatScheduled = true;
                    handler.postDelayed(this, elapsed > 700L ? 38 : 65);
                }
            }
        }
    };

    void stopBackspaceRepeat() {
        backspaceHeld = false;
        backspaceRepeatScheduled = false;
        handler.removeCallbacks(backspaceRepeat);
        if (activeBackspaceView != null) {
            activeBackspaceView.setPressed(false);
            activeBackspaceView = null;
        }
    }

    boolean isBackspaceRepeatingForTest() {
        return backspaceHeld || backspaceRepeatScheduled;
    }

    private final Runnable recordingTick = new Runnable() {
        @Override public void run() {
            if (!recording || disposed) return;
            screenGuard.onRecordingTick();
            if (!recording || disposed) return;
            long now = SystemClock.elapsedRealtime();
            long secs = (now - recordingStarted) / 1000L;
            int amp = capture.amplitude();
            if (silence.observe(now, amp) && options.getBoolean("auto-stop-silence", false)) {
                stopAndTranscribe(false);
                return;
            }
            float norm = amp < 0 ? 0.14f : Math.min(1f, (float) Math.sqrt(amp / 32767f));
            if (!inputWarning.equals(capture.warning())) {
                inputWarning = capture.warning();
                updateToolbarVisuals();
            }
            voiceMicOrb.setLevel(inputWarning.isEmpty() ? norm : 0);
            if (inputWarning.isEmpty()) {
                String preview = capture.livePreview();
                voiceStateLabel.setText(preview.isEmpty() ? "דבר עכשיו · " + LanguageCatalog.formatElapsedSeconds(secs) : preview);
            }
            handler.postDelayed(this, 75);
        }
    };

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) dismissStatus();
        return super.dispatchTouchEvent(event);
    }

    KeyboardInputView(InputMethodService ime, Runnable openAppSettings, Runnable openFullVoicePanel, Runnable onAppearanceChanged) {
        super(ime);
        this.ime = ime;
        this.openAppSettings = openAppSettings;
        this.openFullVoicePanel = openFullVoicePanel;
        this.onAppearanceChanged = onAppearanceChanged;
        this.ui = new BridgeUi(ime);
        this.client = new BridgeClient(ime);
        this.options = ime.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        this.kbDraftPrefs = ime.getSharedPreferences("keyboard-draft", Context.MODE_PRIVATE);
        this.appDraftPrefs = ime.getSharedPreferences("draft", Context.MODE_PRIVATE);
        this.history = new TranscriptHistory(kbDraftPrefs, options);
        this.palette = BridgeUi.resolveGboardPalette(ime, themeMode());
        this.pendingScreenOffTranscript = kbDraftPrefs.getString("pending-screen-off-text", "");
        this.screenGuard = new ScreenRecordingGuard(ime, () -> stopAndTranscribe(true));

        int savedLang = options.getInt("kb-lang", 0);
        mode = savedLang == 1 ? Mode.ENGLISH : savedLang == 2 && pinyinEnabled() ? Mode.PINYIN : Mode.HEBREW;
        if (pinyinEnabled()) loadPinyin();
        lastLetterMode = mode;

        setOrientation(VERTICAL);
        setPadding(dp(3), dp(2), dp(3), dp(4));

        // 1. Authentic 44dp Gboard Top Suggestion / Access-Points Header Strip
        headerStrip = new SuggestionHeader(ime);
        headerStrip.setLayoutDirection(LAYOUT_DIRECTION_LTR);

        idleHeaderRow = new LinearLayout(ime);
        idleHeaderRow.setOrientation(HORIZONTAL);
        idleHeaderRow.setGravity(Gravity.CENTER_VERTICAL);
        idleHeaderRow.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        idleHeaderRow.setPadding(dp(5), 0, dp(5), 0);

        gridLauncherBtn = headerIconButton("כלי מקלדת", v -> {
            performHaptic();
            if (panelMode == PanelMode.KEYS) setPanelMode(PanelMode.ACCESS_GRID);
            else backFromPanel();
        });
        idleHeaderRow.addView(gridLauncherBtn, new LayoutParams(dp(36), dp(36)));

        FrameLayout centerSlot = new FrameLayout(ime);
        idleIconsGroup = new LinearLayout(ime);
        idleIconsGroup.setOrientation(HORIZONTAL);
        idleIconsGroup.setGravity(Gravity.CENTER);
        idleIconsGroup.setLayoutDirection(LAYOUT_DIRECTION_LTR);

        headerSettingsBtn = headerIconButton("הגדרות מקלדת", v -> {
            performHaptic();
            togglePanel(PanelMode.SETTINGS);
        });
        headerClipboardBtn = headerIconButton("לוח והיסטוריה", v -> {
            performHaptic();
            togglePanel(PanelMode.CLIPBOARD);
        });
        headerTranslateBtn = headerIconButton("תרגום קולי", v -> {
            performHaptic();
            toggleTranslation();
        });
        headerTranslateBtn.setOnLongClickListener(v -> {
            performHaptic();
            choosingVoiceTarget = true;
            setPanelMode(PanelMode.PICK_TARGET_LANG);
            return true;
        });
        headerPolishBtn = headerIconButton("ליטוש ניסוח", v -> {
            performHaptic();
            polishActiveText();
        });

        headerAiBtn = headerIconButton("כלי AI", v -> {
            performHaptic();
            togglePanel(PanelMode.AI);
        });
        idleIconsGroup.addView(new Space(ime), new LayoutParams(0, 1, 1f));
        for (ImageButton btn : new ImageButton[]{headerClipboardBtn, headerTranslateBtn, headerPolishBtn, headerAiBtn, headerSettingsBtn}) {
            idleIconsGroup.addView(btn, new LayoutParams(0, dp(44), 8f));
            idleIconsGroup.addView(new Space(ime), new LayoutParams(0, 1, 1f));
        }
        centerSlot.addView(idleIconsGroup, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        idleStatusBanner = new TextView(ime);
        idleStatusBanner.setTextSize(12.5f);
        idleStatusBanner.setTypeface(ui.medium);
        idleStatusBanner.setGravity(Gravity.CENTER);
        idleStatusBanner.setSingleLine(true);
        idleStatusBanner.setEllipsize(TextUtils.TruncateAt.END);
        idleStatusBanner.setVisibility(GONE);
        idleStatusBanner.setOnClickListener(v -> {
            if (!pendingScreenOffTranscript.isEmpty()) {
                InputConnection ic = ime.getCurrentInputConnection();
                if (ic != null) {
                    performHaptic();
                    if (EditorSelection.allowed(ime.getCurrentInputEditorInfo())
                            && insertTextSmart(pendingScreenOffTranscript)) {
                        clearPendingScreenOffTranscript();
                        showStatus("הטקסט שנשמר הודבק");
                    }
                }
            }
        });
        centerSlot.addView(idleStatusBanner, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        LayoutParams centerLp = new LayoutParams(0, LayoutParams.MATCH_PARENT, 1f);
        centerLp.setMarginStart(dp(4));
        centerLp.setMarginEnd(dp(4));
        idleHeaderRow.addView(centerSlot, centerLp);

        headerMicBtn = headerIconButton("הכתבה קולית", v -> {
            performHaptic();
            toggleRecording();
        });
        headerMicBtn.setOnLongClickListener(v -> {
            performHaptic();
            openFullVoicePanel.run();
            return true;
        });
        idleHeaderRow.addView(headerMicBtn, new LayoutParams(dp(38), dp(38)));
        headerStrip.addView(idleHeaderRow, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        // 1b. Gboard Inline Voice Typing Header Row (active during recording / transcribing)
        voiceHeaderRow = new LinearLayout(ime);
        voiceHeaderRow.setOrientation(HORIZONTAL);
        voiceHeaderRow.setGravity(Gravity.CENTER_VERTICAL);
        voiceHeaderRow.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        voiceHeaderRow.setPadding(dp(5), 0, dp(5), 0);
        voiceHeaderRow.setVisibility(GONE);

        cancelVoice = new Button(ime);
        cancelVoice.setText("ביטול");
        cancelVoice.setTextSize(13);
        cancelVoice.setTypeface(ui.medium);
        cancelVoice.setMinWidth(0);
        cancelVoice.setMinimumWidth(0);
        cancelVoice.setMinHeight(0);
        cancelVoice.setMinimumHeight(0);
        cancelVoice.setPadding(0, 0, 0, 0);
        cancelVoice.setStateListAnimator(null);
        cancelVoice.setOnClickListener(v -> {
            performHaptic();
            cancelActiveVoice();
        });
        voiceHeaderRow.addView(cancelVoice, new LayoutParams(dp(54), dp(38)));

        voiceLangChip = new TextView(ime);
        voiceLangChip.setGravity(Gravity.CENTER);
        voiceLangChip.setAllCaps(false);
        voiceLangChip.setTextSize(11.5f);
        voiceLangChip.setTypeface(ui.medium);
        voiceLangChip.setMinHeight(0);
        voiceLangChip.setMinimumHeight(0);
        voiceLangChip.setMinWidth(0);
        voiceLangChip.setMinimumWidth(0);
        voiceLangChip.setPadding(dp(10), 0, dp(10), 0);
        voiceLangChip.setSingleLine(true);
        voiceLangChip.setEllipsize(TextUtils.TruncateAt.END);
        LayoutParams vChipLp = new LayoutParams(LayoutParams.WRAP_CONTENT, dp(28));
        vChipLp.setMarginStart(dp(4));
        voiceHeaderRow.addView(voiceLangChip, vChipLp);

        voiceStateLabel = new TextView(ime);
        voiceStateLabel.setTextSize(13f);
        voiceStateLabel.setTypeface(ui.medium);
        voiceStateLabel.setGravity(Gravity.CENTER);
        voiceStateLabel.setIncludeFontPadding(false);
        voiceStateLabel.setMaxLines(1);
        voiceStateLabel.setEllipsize(TextUtils.TruncateAt.START);
        LayoutParams vStateLp = new LayoutParams(0, LayoutParams.MATCH_PARENT, 1f);
        vStateLp.setMarginStart(dp(6));
        vStateLp.setMarginEnd(dp(6));
        voiceHeaderRow.addView(voiceStateLabel, vStateLp);

        voiceBackspaceBtn = headerIconButton("מחיקה", v -> {
            performHaptic();
            performBackspace();
        });
        LayoutParams vDelLp = new LayoutParams(dp(34), dp(34));
        vDelLp.setMarginEnd(dp(4));
        voiceHeaderRow.addView(voiceBackspaceBtn, vDelLp);

        voiceMicOrb = new VoiceMicOrb(ime);
        voiceMicOrb.setContentDescription("סיום והדבקה");
        voiceMicOrb.setOnClickListener(v -> {
            performHaptic();
            if (recording) stopAndTranscribe();
            else if (!busy) toggleRecording();
        });
        voiceHeaderRow.addView(voiceMicOrb, new LayoutParams(dp(38), dp(38)));
        headerStrip.addView(voiceHeaderRow, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        commandBar = new LinearLayout(ime);
        commandBar.setGravity(Gravity.CENTER_VERTICAL);
        commandBar.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        ImageButton dismiss = headerIconButton("ביטול הוראה", v -> endCommand(false));
        ImageButton apply = headerIconButton("ביצוע הוראה", v -> endCommand(true));
        dismiss.setImageDrawable(ui.materialIcon("back", palette.label));
        apply.setImageDrawable(ui.materialIcon("send", palette.label));
        commandLabel = new TextView(ime);
        commandLabel.setHint("מה לעשות עם הטקסט?");
        commandLabel.setTextColor(palette.label);
        commandLabel.setHintTextColor(palette.hint);
        commandLabel.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        commandLabel.setSingleLine();
        commandLabel.setEllipsize(TextUtils.TruncateAt.START);
        commandBar.addView(dismiss, new LayoutParams(dp(44), dp(44)));
        commandBar.addView(commandLabel, new LayoutParams(0, -1, 1));
        commandBar.addView(apply, new LayoutParams(dp(44), dp(44)));
        headerStrip.addView(commandBar, new FrameLayout.LayoutParams(-1, -1));
        candidates = new HorizontalScrollView(ime);
        candidates.setHorizontalScrollBarEnabled(false);
        candidateRow = new LinearLayout(ime);
        candidateRow.setGravity(Gravity.CENTER_VERTICAL);
        candidates.addView(candidateRow, new FrameLayout.LayoutParams(-2, -1));
        headerStrip.addView(candidates, new FrameLayout.LayoutParams(-1, -1));
        addView(headerStrip, new LayoutParams(LayoutParams.MATCH_PARENT, dp(46)));
        translationBanner = new Button(ime);
        translationBanner.setAllCaps(false);
        translationBanner.setTextSize(13);
        translationBanner.setTypeface(ui.medium);
        BridgeUi.fitLabel(translationBanner, 10, 13);
        translationBanner.setPadding(dp(10), 0, dp(10), 0);
        translationBanner.setStateListAnimator(null);
        translationBanner.setOnClickListener(v -> {
            choosingVoiceTarget = true;
            setPanelMode(PanelMode.PICK_TARGET_LANG);
        });
        addView(translationBanner, new LayoutParams(-1, dp(34)));

        // Quick punctuation popup bar (toggled by long-pressing '.')
        quickPunctBar = new LinearLayout(ime);
        quickPunctBar.setOrientation(HORIZONTAL);
        quickPunctBar.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        quickPunctBar.setGravity(Gravity.CENTER_VERTICAL);
        quickPunctBar.setPadding(dp(3), 0, dp(3), dp(3));
        quickPunctBar.setVisibility(GONE);
        addView(quickPunctBar, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        // 2. Main Gboard Key Rows Container
        keyContainer = new TypingSurface(ime);
        keyContainer.setOrientation(VERTICAL);
        keyContainer.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        addView(keyContainer, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        // 3. Inline Drawer Host (2x4 Access Grid, Quick Settings, Clipboard, Language Picker)
        inlineHost = new FrameLayout(ime);
        inlineHost.setVisibility(GONE);
        inlineScroll = new ScrollView(ime);
        inlineScroll.setFillViewport(true);
        inlineScroll.setVerticalScrollBarEnabled(false);
        inlineBody = new LinearLayout(ime);
        inlineBody.setOrientation(VERTICAL);
        inlineBody.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        inlineBody.setPadding(dp(8), dp(4), dp(8), dp(8));
        inlineScroll.addView(inlineBody, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
        inlineHost.addView(inlineScroll, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        addView(inlineHost, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

        applyThemeToChrome();
        rebuildKeys();
    }

    int themeMode() {
        return Math.max(0, Math.min(2, options.getInt("kb-theme", 2)));
    }

    boolean isDarkTheme() {
        if (palette == null) palette = BridgeUi.resolveGboardPalette(ime, themeMode());
        return palette.dark;
    }

    int currentBackgroundColor() {
        if (palette == null) palette = BridgeUi.resolveGboardPalette(ime, themeMode());
        return palette.keyboardBg;
    }

    PanelMode currentPanelMode() {
        return panelMode;
    }

    boolean isKeyContainerVisible() {
        return keyContainer.getVisibility() == VISIBLE;
    }

    void openInlineSettings() {
        setVisibility(VISIBLE);
        setPanelMode(PanelMode.SETTINGS);
    }

    void openVoiceSettings() {
        panelParents.push(new PanelReturn(panelMode, inlineScroll.getScrollY(), true));
        displayPanel(PanelMode.SETTINGS, 0);
    }

    void openAccessPointsGrid() {
        setVisibility(VISIBLE);
        setPanelMode(PanelMode.ACCESS_GRID);
    }

    private static Mode typingMode(String language) {
        return switch (language) {
            case "zh" -> Mode.PINYIN;
            case "he" -> Mode.HEBREW;
            case "en" -> Mode.ENGLISH;
            default -> null;
        };
    }

    private static String typingLanguage(Mode mode) {
        return mode == Mode.PINYIN ? "zh" : mode == Mode.ENGLISH ? "en" : "he";
    }

    void onSystemLanguage(String language) {
        Mode target = typingMode(language);
        if (target == null) return;
        String previous = options.getString("kb-system-language", "");
        // Android can keep reporting its default subtype after a manual globe change.
        // Only a new selection should override the user's saved layout.
        if (language.equals(previous)) return;
        options.edit().putString("kb-system-language", language).apply();
        if ((!previous.isEmpty() || target == Mode.PINYIN) && target != lastLetterMode) {
            applyTypingMode(target);
        }
    }

    private void selectTypingMode(Mode target) {
        applyTypingMode(target);
        if (ime instanceof BridgeKeyboard service) service.syncPickerLanguage(typingLanguage(target));
    }

    private void applyTypingMode(Mode target) {
        cancelPinyin();
        mode = lastLetterMode = target;
        var edit = options.edit().putInt("kb-lang", target == Mode.PINYIN ? 2 : target == Mode.ENGLISH ? 1 : 0);
        if (target == Mode.PINYIN && !pinyinEnabled()) {
            edit.putBoolean("kb-pinyin", true);
            loadPinyin();
        }
        edit.apply();
        capsLock = false;
        syncEnglishAutoCaps();
        if (panelMode != PanelMode.KEYS) setPanelMode(PanelMode.KEYS);
        rebuildKeys();
    }

    void setModeForPreview(Mode targetMode) {
        mode = targetMode;
        if (targetMode == Mode.HEBREW || targetMode == Mode.ENGLISH || targetMode == Mode.PINYIN) {
            lastLetterMode = targetMode;
        }
        setPanelMode(PanelMode.KEYS);
        rebuildKeys();
    }

    void setSimulatedVoiceHeaderForPreview(boolean active, float level, String statusLabel) {
        recording = active;
        busy = false;
        setPanelMode(PanelMode.KEYS);
        updateToolbarVisuals();
        if (active) {
            voiceMicOrb.setLevel(level);
            if (statusLabel != null && !statusLabel.isEmpty()) {
                voiceStateLabel.setText(statusLabel);
            }
        }
    }

    private int editorUid() {
        var binding = ime.getCurrentInputBinding();
        return binding == null ? -1 : binding.getUid();
    }

    void beforeResize() {
        if (hasVoiceWork()) recordingEditor.resizing(SystemClock.elapsedRealtime());
    }

    void onEditorStarted(EditorInfo info) {
        dismissStatus();
        editorGeneration++;
        if (hasVoiceWork()) recordingEditor.restarted(info, editorUid(), editorGeneration,
                ime instanceof BridgeKeyboard service && service.isResizingInputView(), SystemClock.elapsedRealtime());
        commandSource = null;
        command = "";
        cancelPinyin();
        choosingVoiceTarget = false;
        updateToolbarVisuals();
        stopBackspaceRepeat();
        capsLock = false;
        if (panelMode != PanelMode.KEYS) setPanelMode(PanelMode.KEYS);
        dismissQuickPunct();
        syncEnglishAutoCaps();
        rebuildKeys();
        if (recording) {
            screenGuard.start(resolveImeWindow(), this);
            updateToolbarVisuals();
            handler.removeCallbacks(recordingTick);
            handler.post(recordingTick);
        } else if (!pendingScreenOffTranscript.isEmpty()) {
            showPendingScreenOffBanner();
        }
    }

    void onSelectionUpdated(int newSelStart, int newSelEnd) {
        syncEnglishAutoCapsAndRefresh();
    }

    void onConfigUpdated() {
        dismissStatus();
        applyThemeToChrome();
        if (panelMode == PanelMode.KEYS) rebuildKeys();
        else if (panelMode == PanelMode.ACCESS_GRID) renderAccessPointsGrid();
        else if (panelMode == PanelMode.SETTINGS) renderInlineSettings();
        else if (panelMode == PanelMode.PICK_SPOKEN_LANG) renderInlineLanguagePicker(true);
        else if (panelMode == PanelMode.PICK_TARGET_LANG) renderInlineLanguagePicker(false);
        else if (panelMode == PanelMode.AI) renderAi();
        else renderInlineClipboard();
    }

    private int keyHeightPx() {
        int pref = options.getInt("kb-height", 1);
        if (pref == 0) return dp(48);
        if (pref == 2) return dp(62);
        return dp(56);
    }

    private boolean showKeyBorders() { return options.getBoolean("kb-borders", true); }
    private boolean showNumberRow() { return options.getBoolean("kb-number-row", false); }
    private boolean hapticsEnabled() { return options.getBoolean("kb-haptics", true); }
    private boolean doubleSpaceEnabled() { return options.getBoolean("kb-double-space", true); }
    private boolean keyPreviewEnabled() { return options.getBoolean("kb-key-preview", true); }

    private int expectedKeysHeightPx() {
        int kh = keyHeightPx();
        int rowPitch = kh;
        int extraNum = (showNumberRow() && (mode == Mode.HEBREW || mode == Mode.ENGLISH || mode == Mode.PINYIN))
                ? (Math.max(dp(36), kh - dp(8)) + dp(5))
                : 0;
        return extraNum + 4 * rowPitch + dp(4);
    }

    private void togglePanel(PanelMode next) {
        if (panelMode == next) backFromPanel();
        else setPanelMode(next);
    }

    private String backLabel() {
        if (!panelParents.isEmpty() && panelParents.peek().fullVoice()) return "חזרה להכתבה";
        return switch (panelParents.isEmpty() ? PanelMode.KEYS : panelParents.peek().mode()) {
            case SETTINGS -> "חזרה להגדרות";
            case ACCESS_GRID -> "חזרה לכלים";
            case CLIPBOARD -> "חזרה ללוח";
            case AI -> "חזרה לכלי AI";
            default -> "חזרה למקלדת";
        };
    }

    private void backFromPanel() {
        PanelReturn parent = panelParents.poll();
        if (parent == null) setPanelMode(PanelMode.KEYS);
        else {
            displayPanel(parent.mode(), parent.scroll());
            if (parent.fullVoice()) openFullVoicePanel.run();
        }
    }

    boolean canHandleBack() {
        return quickPunctBar.isShown() || !pinyin.isEmpty() || commandSource != null || panelMode != PanelMode.KEYS;
    }

    boolean handleBack() {
        if (quickPunctBar.isShown()) dismissQuickPunct();
        else if (!pinyin.isEmpty()) cancelPinyin();
        else if (commandSource != null) endCommand(false);
        else if (panelMode != PanelMode.KEYS) backFromPanel();
        else return false;
        dismissStatus();
        return true;
    }

    void setPanelMode(PanelMode next) {
        if (next == PanelMode.KEYS) panelParents.clear();
        else if (next != panelMode) {
            // A shortcut to an existing parent unwinds the path. Pickers are leaves.
            PanelReturn prior = null;
            for (PanelReturn parent : panelParents) {
                if (parent.fullVoice()) break;
                if (parent.mode() == next) { prior = parent; break; }
            }
            if (prior != null) {
                while (panelParents.peek() != prior) panelParents.pop();
                backFromPanel();
                return;
            }
            if (panelMode != PanelMode.KEYS && panelMode != PanelMode.PICK_SPOKEN_LANG
                    && panelMode != PanelMode.PICK_TARGET_LANG) {
                panelParents.push(new PanelReturn(panelMode, inlineScroll.getScrollY(), false));
            }
            langRegionFilter = "common";
        }
        displayPanel(next, next == panelMode ? inlineScroll.getScrollY() : 0);
    }

    private void displayPanel(PanelMode next, int scroll) {
        dismissStatus();
        stopBackspaceRepeat();
        if (next != PanelMode.PICK_TARGET_LANG) choosingVoiceTarget = false;
        panelMode = next;
        dismissKeyPreview();
        dismissQuickPunct();
        if (next == PanelMode.KEYS) {
            inlineHost.setVisibility(GONE);
            keyContainer.setVisibility(VISIBLE);
        } else {
            int lockH = keyContainer.getHeight() > dp(120) ? keyContainer.getHeight() : expectedKeysHeightPx();
            ViewGroup.LayoutParams lp = inlineHost.getLayoutParams();
            lp.height = lockH;
            inlineHost.setLayoutParams(lp);
            keyContainer.setVisibility(GONE);
            inlineHost.setVisibility(VISIBLE);
            if (next == PanelMode.ACCESS_GRID) renderAccessPointsGrid();
            else if (next == PanelMode.SETTINGS) renderInlineSettings();
            else if (next == PanelMode.PICK_SPOKEN_LANG) renderInlineLanguagePicker(true);
            else if (next == PanelMode.PICK_TARGET_LANG) renderInlineLanguagePicker(false);
            else if (next == PanelMode.AI) renderAi();
            else renderInlineClipboard();
            inlineScroll.scrollTo(0, scroll);
            if (scroll > 0) inlineScroll.post(() -> {
                if (!disposed && panelMode == next) inlineScroll.scrollTo(0, scroll);
            });
        }
        updateToolbarVisuals();
    }

    private void applyThemeToChrome() {
        palette = BridgeUi.resolveGboardPalette(ime, themeMode());
        setBackgroundColor(palette.keyboardBg);
        idleStatusBanner.setTextColor(palette.label);
        voiceStateLabel.setTextColor(palette.label);
        updateToolbarVisuals();
    }

    private void updateToolbarVisuals() {
        if (palette == null) palette = BridgeUi.resolveGboardPalette(ime, themeMode());
        boolean voiceStripActive = recording || busy;
        boolean composing = !pinyin.isEmpty() && panelMode == PanelMode.KEYS;
        // Let Pinyin use the middle of the voice strip without hiding cancel, delete or stop.
        boolean simultaneous = voiceStripActive && composing;
        boolean warning = recording && !inputWarning.isEmpty();
        // During Pinyin, show a compact warning beside the candidates. Otherwise use the full label.
        boolean showChip = simultaneous ? warning : !warning;
        voiceLangChip.setVisibility(showChip ? VISIBLE : GONE);
        voiceLangChip.setMaxWidth(dp(simultaneous ? 76 : 92));
        voiceStateLabel.setVisibility(simultaneous ? INVISIBLE : VISIBLE);
        var area = (FrameLayout.LayoutParams) candidates.getLayoutParams();
        int left = simultaneous ? dp(warning ? 146 : 66) : 0;
        int right = simultaneous ? dp(86) : 0;
        if (area.leftMargin != left || area.rightMargin != right) {
            area.setMargins(left, 0, right, 0);
            candidates.setLayoutParams(area);
        }
        boolean custom = commandSource != null && !voiceStripActive;
        idleHeaderRow.setVisibility(voiceStripActive || custom || composing ? GONE : VISIBLE);
        candidates.setVisibility(composing ? VISIBLE : GONE);
        commandBar.setVisibility(custom && !composing ? VISIBLE : GONE);
        boolean translating = options.getInt("mode", 0) == 1;
        String targetName = LanguageCatalog.shortLabel(LanguageCatalog.getTargetLanguage(options));
        translationBanner.setVisibility(translating && !custom && panelMode == PanelMode.KEYS ? VISIBLE : GONE);
        translationBanner.setEnabled(!voiceStripActive);
        translationBanner.setBackground(pillSurface(palette.modKeyBg, 0, 16));
        translationBanner.setTextColor(palette.label);
        String target = LanguageCatalog.getTargetLanguage(options);
        boolean fast = ("zh".equals(target) || "he".equals(target)) && options.getBoolean("fast-chinese", false);
        String destination = BridgeUi.compactLanguage(target);
        String translationLabel = "תרגום קולי ל" + destination + (fast ? " · Qwen" : "");
        translationBanner.setText(voiceStripActive ? translationLabel : translationLabel + "  ·  שינוי שפה ⌄");
        headerTranslateBtn.setSelected(translating);
        headerTranslateBtn.setContentDescription(translating ? "כיבוי תרגום קולי ל" + targetName : "תרגום קולי");
        voiceHeaderRow.setVisibility(voiceStripActive ? VISIBLE : GONE);

        boolean drawerOpen = panelMode != PanelMode.KEYS;
        styleHeaderCircleButton(gridLauncherBtn, drawerOpen ? "chevron_down" : "grid", drawerOpen, true);
        gridLauncherBtn.setContentDescription(drawerOpen ? backLabel() : "כלי מקלדת");
        styleHeaderCircleButton(headerClipboardBtn, "clipboard", panelMode == PanelMode.CLIPBOARD, false);
        styleHeaderCircleButton(headerTranslateBtn, "translate", options.getInt("mode", 0) == 1, false);
        styleHeaderCircleButton(headerAiBtn, "ai", panelMode == PanelMode.AI, false);
        styleHeaderCircleButton(headerPolishBtn, "spark", options.getInt("mode", 0) == 2, false);
        styleHeaderCircleButton(headerSettingsBtn, "settings", panelMode == PanelMode.SETTINGS, false);
        styleHeaderCircleButton(headerMicBtn, "mic", false, false);

        cancelVoice.setContentDescription(recording ? "ביטול ההקלטה" : processingLabel.isEmpty() ? "ביטול התמלול" : "ביטול הפעולה");
        cancelVoice.setTextColor(palette.dark ? 0xffffb4ab : InputSignal.RED);
        cancelVoice.setBackground(pillSurface(palette.modKeyBg, 0, 19));
        styleHeaderCircleButton(voiceBackspaceBtn, "backspace", false, false);

        int recMode = options.getInt("mode", 0);
        String spokenShort = LanguageCatalog.shortLabel(LanguageCatalog.getSpokenLanguage(options));
        String chipLabel = recMode == 2 ? (spokenShort + " · ליטוש") : spokenShort;
        voiceLangChip.setText(chipLabel);
        if (warning && simultaneous) voiceLangChip.setText(InputSignal.MUTED.equals(inputWarning) ? "מושתק" : "אין קלט");
        voiceLangChip.setTextColor(warning ? Color.WHITE : palette.label);
        voiceLangChip.setBackground(pillSurface(warning ? InputSignal.RED : palette.modKeyBg, 0, 14));
        voiceStateLabel.setTextColor(warning ? Color.WHITE : palette.label);
        voiceStateLabel.setBackground(warning ? pillSurface(InputSignal.RED, 0, 16) : null);
        voiceStateLabel.setAccessibilityLiveRegion(warning ? ACCESSIBILITY_LIVE_REGION_ASSERTIVE : ACCESSIBILITY_LIVE_REGION_NONE);
        voiceMicOrb.setEnabled(recording);
        voiceMicOrb.setClickable(recording);
        voiceMicOrb.setContentDescription(recording ? "סיום והדבקה" : null);
        voiceMicOrb.configureColors(warning ? InputSignal.RED : palette.actionKeyBg,
                warning ? Color.WHITE : palette.actionKeyFg, recording, busy);
        if (busy && !recording) {
            voiceStateLabel.setText(!processingLabel.isEmpty() ? processingLabel
                    : translating ? "מתמלל ומתרגם…" : recMode == 2 ? "מתמלל ומלטש…" : "מתמלל…");
        } else if (recording) {
            voiceStateLabel.setText(warning ? inputWarning : "דבר עכשיו…");
        }
    }

    private ImageButton headerIconButton(String desc, OnClickListener listener) {
        ImageButton b = new ImageButton(ime);
        b.setContentDescription(desc);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(8), dp(8), dp(8), dp(8));
        b.setOnClickListener(listener);
        return b;
    }

    private void styleHeaderCircleButton(ImageButton btn, String iconName, boolean active, boolean subtlePillIdle) {
        int iconColor = active ? (palette.dark ? palette.actionKeyFg : BridgeUi.ON_CONTAINER) : palette.headerIcon;
        if (active && palette.dark) {
            iconColor = palette.actionKeyFg;
        }
        int bgColor;
        if (active) {
            bgColor = palette.dark ? palette.actionKeyBg : BridgeUi.LAVENDER;
        } else if (subtlePillIdle) {
            bgColor = palette.modKeyBg;
            iconColor = palette.label;
        } else {
            bgColor = Color.TRANSPARENT;
        }
        Drawable icon = ui.materialIcon(iconName, iconColor);
        if (!active && !subtlePillIdle) {
            icon.setAlpha(208); // Gboard 0.81 header icon visual weight
        }
        btn.setImageDrawable(icon);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(bgColor);
        shape.setCornerRadius(dp(99));
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.BLACK);
        mask.setCornerRadius(dp(99));
        btn.setBackground(new RippleDrawable(ColorStateList.valueOf(palette.ripple), shape, mask));
    }

    void rebuildKeys() {
        stopBackspaceRepeat();
        if (palette == null) palette = BridgeUi.resolveGboardPalette(ime, themeMode());
        englishLetters.clear();
        englishShift = null;
        keyContainer.removeAllViews();
        int kh = keyHeightPx();
        if (showNumberRow() && (mode == Mode.HEBREW || mode == Mode.ENGLISH || mode == Mode.PINYIN)) {
            int numH = Math.max(dp(36), kh - dp(8));
            keyContainer.addView(buildNumberRow(numH));
        }

        if (mode == Mode.HEBREW) {
            String[] row1 = HEBREW_ROWS[0].clone();
            if (isEmailOrUriField()) {
                row1[0] = "_";
            }
            keyContainer.addView(buildWeightedLetterRow(row1, showNumberRow() ? null : NUMBER_ROW, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(HEBREW_ROWS[1], null, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(HEBREW_ROWS[2], null, kh, 0f, false, false, false, true));
        } else if (mode == Mode.ENGLISH || mode == Mode.PINYIN) {
            keyContainer.addView(buildWeightedLetterRow(ENGLISH_ROWS[0], showNumberRow() ? null : NUMBER_ROW, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(ENGLISH_ROWS[1], null, kh, 50f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(ENGLISH_ROWS[2], null, kh, 0f, true, false, false, true));
        } else if (mode == Mode.SYMBOLS) {
            keyContainer.addView(buildWeightedLetterRow(SYMBOL_ROWS[0], null, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(SYMBOL_ROWS[1], null, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(SYMBOL_ROWS[2], null, kh, 0f, false, true, false, true));
        } else {
            keyContainer.addView(buildWeightedLetterRow(SYMBOL_MORE_ROWS[0], null, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(SYMBOL_MORE_ROWS[1], null, kh, 0f, false, false, false, false));
            keyContainer.addView(buildWeightedLetterRow(SYMBOL_MORE_ROWS[2], null, kh, 0f, false, false, true, true));
        }
        keyContainer.addView(buildGboardBottomRow(kh));
        // Draw smaller keycaps inside a contiguous touch grid, including the gaps.
        for (int i = 0; i < keyContainer.getChildCount(); i++) {
            LinearLayout row = (LinearLayout) keyContainer.getChildAt(i);
            row.setPadding(0, 0, 0, 0);
            for (int j = 0; j < row.getChildCount(); j++) {
                View key = row.getChildAt(j);
                if (key instanceof Space || key.getBackground() == null) continue;
                setKeyBackground(key, key.getBackground());
            }
        }
    }

    private void setKeyBackground(View key, Drawable drawable) {
        int left = key.getPaddingLeft(), right = key.getPaddingRight(), top = key.getPaddingTop(), bottom = key.getPaddingBottom();
        key.setBackground(new InsetDrawable(drawable, dp(3), dp(5), dp(3), dp(5)));
        key.setPadding(left, top, right, bottom);
    }

    private boolean isEmailOrUriField() {
        EditorInfo info = ime.getCurrentInputEditorInfo();
        if (info == null) return false;
        int variation = info.inputType & InputType.TYPE_MASK_VARIATION;
        return variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                || variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
                || variation == InputType.TYPE_TEXT_VARIATION_URI;
    }

    private LinearLayout buildNumberRow(int numH) {
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        row.setWeightSum(1000f);
        row.setPadding(0, dp(1), 0, dp(2));
        for (String digit : NUMBER_ROW) {
            KeyView key = createTextKey(digit, "", numH, 17f, 100f, palette.keyBg, palette.label, 6f, showKeyBorders());
            attachLetterBehavior(key, "", null);
            row.addView(key);
        }
        return row;
    }

    /**
     * Builds a Gboard row on a strict weightSum=1000 coordinate grid matching Gboard's SoftKeyboardView XMLs.
     */
    private LinearLayout buildWeightedLetterRow(
            String[] keys,
            String[] topHints,
            int kh,
            float sideInsetWeight,
            boolean withShift,
            boolean withMoreSym,
            boolean withMainSym,
            boolean withBackspace) {
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        row.setWeightSum(1000f);
        row.setPadding(0, dp(3), 0, dp(3));

        float remainingWeight = 1000f - (sideInsetWeight * 2f);
        if (sideInsetWeight > 0f) {
            row.addView(new Space(ime), new LayoutParams(0, kh, sideInsetWeight));
        }

        if (withShift) {
            remainingWeight -= 150f;
            row.addView(buildShiftKey(kh, 150f));
        } else if (withMoreSym || withMainSym) {
            remainingWeight -= 145f;
            KeyView pageBtn = createTextKey(
                    withMoreSym ? "=\\<" : "?123",
                    "",
                    kh,
                    13.5f,
                    145f,
                    palette.modKeyBg,
                    palette.label,
                    6f,
                    false);
            pageBtn.setTypeface(ui.medium);
            keyContainer.bindModifier(pageBtn);
            pageBtn.setOnClickListener(v -> {
                performHaptic();
                mode = (mode == Mode.SYMBOLS) ? Mode.SYMBOLS_MORE : Mode.SYMBOLS;
                rebuildKeys();
            });
            row.addView(pageBtn);
        }

        if (withBackspace) {
            remainingWeight -= 150f;
        }

        float perKeyWeight = keys.length > 0 ? (remainingWeight / keys.length) : 100f;
        for (int i = 0; i < keys.length; i++) {
            String raw = keys[i];
            boolean upper = mode == Mode.ENGLISH && (shifted || capsLock);
            String ch = upper ? raw.toUpperCase(Locale.US) : raw;
            String visibleHint = (topHints != null && i < topHints.length) ? topHints[i] : "";
            String longOutput = visibleHint;
            if (TextUtils.isEmpty(longOutput) && mode == Mode.HEBREW) {
                if ("'".equals(raw)) longOutput = "\"";
                else if ("-".equals(raw)) longOutput = "/";
                else if ("ג".equals(raw)) longOutput = "ג׳";
                else if ("ז".equals(raw)) longOutput = "ז׳";
                else if ("צ".equals(raw)) longOutput = "צ׳";
                else if ("ת".equals(raw)) longOutput = "ת׳";
            }

            float sp;
            if (ch.length() > 1) sp = 14.5f;
            else if (mode == Mode.ENGLISH) sp = upper ? 19.5f : 21f;
            else if (mode == Mode.HEBREW) sp = 20f;
            else sp = 19f;

            KeyView key = createTextKey(ch, visibleHint, kh, sp, perKeyWeight, palette.keyBg, palette.label, 6f, showKeyBorders());
            if (mode == Mode.ENGLISH) englishLetters.add(key);
            attachLetterBehavior(key, longOutput, null);
            row.addView(key);
        }

        if (withBackspace) {
            row.addView(buildBackspaceKey(kh, 150f));
        }

        if (sideInsetWeight > 0f) {
            row.addView(new Space(ime), new LayoutParams(0, kh, sideInsetWeight));
        }
        return row;
    }

    private View buildShiftKey(int kh, float weight) {
        if (mode == Mode.PINYIN) {
            KeyView latin = createTextKey("ABC", "", kh, 14f, weight, shiftBackground(), shiftForeground(), 7f, false);
            keyContainer.bindModifier(latin);
            latin.setOnClickListener(v -> selectTypingMode(Mode.ENGLISH));
            return latin;
        }
        ImageButton btn = createIconKey(shiftIcon(), "Shift", kh, weight, shiftBackground(), shiftForeground(), 6f);
        englishShift = btn;
        keyContainer.bindModifier(btn);
        btn.setOnClickListener(v -> {
            performHaptic();
            long now = SystemClock.elapsedRealtime();
            if (capsLock) {
                capsLock = false;
                shifted = false;
            } else if (shifted && (now - lastShiftTapMs) <= 420L) {
                capsLock = true;
            } else {
                shifted = !shifted;
            }
            lastShiftTapMs = now;
            refreshEnglishCase();
        });
        return btn;
    }

    private String shiftIcon() { return capsLock ? "caps_lock" : shifted ? "shift_filled" : "shift"; }
    private int shiftBackground() { return capsLock || shifted ? palette.modKeyActiveBg : palette.modKeyBg; }
    private int shiftForeground() {
        return capsLock || shifted ? (palette.dark ? Color.WHITE : BridgeUi.ON_CONTAINER) : palette.label;
    }

    // Keep every letter's hit area alive while Shift, Caps Lock or automatic capitalization changes.
    private void refreshEnglishCase() {
        if (mode != Mode.ENGLISH || englishShift == null) return;
        boolean upper = shifted || capsLock;
        for (KeyView key : englishLetters) {
            String letter = key.getText().toString();
            key.setText(upper ? letter.toUpperCase(Locale.US) : letter.toLowerCase(Locale.US));
            key.setTextSize(upper ? 19.5f : 21f);
        }
        englishShift.setImageDrawable(ui.materialIcon(shiftIcon(), shiftForeground()));
        setKeyBackground(englishShift, ui.gboardKeyDrawable(shiftBackground(), palette.keyShadow, 6f, false, palette.ripple));
    }

    private View buildBackspaceKey(int kh, float weight) {
        ImageButton del = createIconKey("backspace", "מחיקה", kh, weight, palette.modKeyBg, palette.label, 6f);
        // Touch deletes on ACTION_DOWN; accessibility and keyboard activation use click.
        del.setOnClickListener(v -> performBackspace());
        final float[] downX = {0f};
        final float[] lastSwipeX = {0f};
        final boolean[] swipingDelete = {false};
        del.addOnAttachStateChangeListener(new OnAttachStateChangeListener() {
            @Override public void onViewAttachedToWindow(View v) {}
            @Override public void onViewDetachedFromWindow(View v) {
                if (v == activeBackspaceView) {
                    stopBackspaceRepeat();
                }
            }
        });
        del.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    backspaceRepeatScheduled = false;
                    handler.removeCallbacks(backspaceRepeat);
                    activeBackspaceView = v;
                    backspaceHeld = true;
                    v.setPressed(true);
                    performHaptic();
                    downX[0] = event.getRawX();
                    lastSwipeX[0] = downX[0];
                    swipingDelete[0] = false;
                    backspaceStartMs = SystemClock.elapsedRealtime();
                    performBackspace();
                    if (backspaceHeld && activeBackspaceView == v && v.isAttachedToWindow() && v.isPressed()) {
                        backspaceRepeatScheduled = true;
                        handler.postDelayed(backspaceRepeat, 360);
                    }
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float curX = event.getRawX();
                    if (!swipingDelete[0] && downX[0] - curX > dp(22)) {
                        swipingDelete[0] = true;
                        backspaceHeld = false;
                        backspaceRepeatScheduled = false;
                        handler.removeCallbacks(backspaceRepeat);
                        deletePreviousWord();
                        lastSwipeX[0] = curX;
                        performHaptic();
                    } else if (swipingDelete[0] && lastSwipeX[0] - curX >= dp(24)) {
                        deletePreviousWord();
                        lastSwipeX[0] = curX;
                        performHaptic();
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    swipingDelete[0] = false;
                    stopBackspaceRepeat();
                    v.setPressed(false);
                    return true;
            }
            return false;
        });
        return del;
    }

    /**
     * Exact Gboard 18.6.3 Bottom Row (res/ivv.xml + style_sheet_default_pill_shaped_key_border + 4dp bottom gap):
     * [?123 pill: 150] [comma: 100] [Globe: 100] [Spacebar: 400] [period: 100] [Action pill: 150] = 1000.
     */
    private LinearLayout buildGboardBottomRow(int kh) {
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        row.setWeightSum(1000f);
        row.setPadding(0, dp(3), 0, dp(4)); // Gboard bottom_row_bottom_gap_4dp

        boolean inSymbols = mode == Mode.SYMBOLS || mode == Mode.SYMBOLS_MORE;
        String symLabel = inSymbols ? (lastLetterMode == Mode.PINYIN ? "中文" : lastLetterMode == Mode.ENGLISH ? "ABC" : "אבג") : "?123";
        KeyView symBtn = createTextKey(symLabel, "", kh, 13.5f, 150f, palette.modKeyBg, palette.label, 999f, false);
        symBtn.setTypeface(ui.medium);
        keyContainer.bindModifier(symBtn);
        symBtn.setOnClickListener(v -> {
            performHaptic();
            cancelPinyin();
            mode = inSymbols ? lastLetterMode : Mode.SYMBOLS;
            rebuildKeys();
        });
        row.addView(symBtn);

        KeyView comma = createTextKey(",", "", kh, 19f, 100f, palette.keyBg, palette.label, 6f, showKeyBorders());
        attachLetterBehavior(comma, "/", () -> openInlineSettings());
        row.addView(comma);

        ImageButton globeBtn = createIconKey("globe", "החלפת שפה", kh, 100f, palette.keyBg, palette.headerIcon, 6f);
        if (showKeyBorders()) {
            globeBtn.setBackground(ui.gboardKeyDrawable(palette.keyBg, palette.keyShadow, 6f, true, palette.ripple));
        }
        keyContainer.bindModifier(globeBtn);
        globeBtn.setOnClickListener(v -> {
            performHaptic();
            selectTypingMode(lastLetterMode == Mode.HEBREW ? Mode.ENGLISH
                    : lastLetterMode == Mode.ENGLISH && pinyinEnabled() ? Mode.PINYIN : Mode.HEBREW);
        });
        globeBtn.setOnLongClickListener(v -> {
            showImePicker();
            return true;
        });
        row.addView(globeBtn);

        row.addView(buildSpaceKey(kh, 400f));

        KeyView period = createTextKey(".", "", kh, 19f, 100f, palette.keyBg, palette.label, 6f, showKeyBorders());
        attachLetterBehavior(period, "", this::toggleQuickPunctStrip);
        row.addView(period);

        ImageButton enter = createIconKey(actionKeyIconKind(), "אישור", kh, 150f, palette.actionKeyBg, palette.actionKeyFg, 999f);
        enter.setOnClickListener(v -> {
            performHaptic();
            performEnter();
        });
        row.addView(enter);

        return row;
    }

    private KeyView buildSpaceKey(int kh, float weight) {
        KeyView space = createTextKey(spaceLabel(), "", kh, 12.5f, weight, palette.keyBg, palette.hint, 6f, showKeyBorders());
        final float[] downX = {0f};
        final float[] lastCursorX = {0f};
        final boolean[] dragging = {false};
        final boolean[] longPressed = {false};
        final Runnable spaceLongPress = () -> {
            if (dragging[0] || disposed || !space.isAttachedToWindow() || !space.isPressed()) return;
            longPressed[0] = true;
            space.setPressed(false);
            showImePicker();
        };

        space.setOnClickListener(v -> {
            performHaptic();
            handleSpaceTap();
        });
        space.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    v.setPressed(true);
                    dismissQuickPunct();
                    downX[0] = event.getRawX();
                    lastCursorX[0] = downX[0];
                    dragging[0] = false;
                    longPressed[0] = false;
                    handler.postDelayed(spaceLongPress, 500);
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float curX = event.getRawX();
                    if (!dragging[0] && Math.abs(curX - downX[0]) > dp(10)) {
                        dragging[0] = true;
                        handler.removeCallbacks(spaceLongPress);
                        space.setText("‹      ›");
                        performHaptic();
                    }
                    if (dragging[0]) {
                        float stepPx = dp(11);
                        while (curX - lastCursorX[0] >= stepPx) {
                            sendDpadKey(KeyEvent.KEYCODE_DPAD_RIGHT);
                            lastCursorX[0] += stepPx;
                            performHaptic();
                        }
                        while (lastCursorX[0] - curX >= stepPx) {
                            sendDpadKey(KeyEvent.KEYCODE_DPAD_LEFT);
                            lastCursorX[0] -= stepPx;
                            performHaptic();
                        }
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    handler.removeCallbacks(spaceLongPress);
                    boolean wasDrag = dragging[0];
                    boolean wasLong = longPressed[0];
                    v.setPressed(false);
                    dragging[0] = false;
                    longPressed[0] = false;
                    space.setText(spaceLabel());
                    if (event.getActionMasked() == MotionEvent.ACTION_UP && !wasDrag && !wasLong) {
                        v.performClick();
                    }
                    return true;
            }
            return false;
        });
        return space;
    }

    private String spaceLabel() {
        Mode display = (mode == Mode.SYMBOLS || mode == Mode.SYMBOLS_MORE) ? lastLetterMode : mode;
        if (display == Mode.PINYIN && !EditorSelection.allowed(ime.getCurrentInputEditorInfo())) return "English";
        return display == Mode.PINYIN ? "中文 · 拼音" : display == Mode.ENGLISH ? "English" : "עברית";
    }

    private String actionKeyIconKind() {
        EditorInfo info = ime.getCurrentInputEditorInfo();
        if (info == null) return "enter";
        boolean multiLine = (info.inputType & InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0;
        if (multiLine) return "enter";
        switch (info.imeOptions & EditorInfo.IME_MASK_ACTION) {
            case EditorInfo.IME_ACTION_SEARCH: return "search";
            case EditorInfo.IME_ACTION_SEND: return "send";
            case EditorInfo.IME_ACTION_DONE: return "done";
            case EditorInfo.IME_ACTION_GO:
            case EditorInfo.IME_ACTION_NEXT: return "arrow_forward";
            default: return "enter";
        }
    }

    private KeyView createTextKey(
            String label,
            String hint,
            int kh,
            float textSp,
            float weight,
            int fillColor,
            int fgColor,
            float radiusDp,
            boolean bottomShadow) {
        KeyView b = new KeyView(ime);
        b.setText(label);
        b.setHintGlyph(hint);
        b.setAllCaps(false);
        b.setIncludeFontPadding(false);
        b.setTextSize(textSp);
        b.setTypeface(ui.regular);
        b.setTextColor(fgColor);
        b.setHintColor(palette.hint);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(0, TextUtils.isEmpty(hint) ? 0 : dp(2), 0, 0);
        b.setStateListAnimator(null);
        b.setBackground(ui.gboardKeyDrawable(fillColor, palette.keyShadow, radiusDp, bottomShadow, palette.ripple));
        LayoutParams lp = new LayoutParams(0, kh, weight);
        b.setLayoutParams(lp);
        return b;
    }

    private ImageButton createIconKey(
            String iconKind,
            String desc,
            int kh,
            float weight,
            int fillColor,
            int iconColor,
            float radiusDp) {
        ImageButton b = new ImageButton(ime);
        b.setContentDescription(desc);
        b.setScaleType(ImageView.ScaleType.CENTER);
        int iconPx = "globe".equals(iconKind) ? dp(20) : dp(22);
        Drawable icon = ui.materialIcon(iconKind, iconColor);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setMaxWidth(iconPx);
        b.setImageDrawable(icon);
        int pad = (kh - iconPx) / 2;
        b.setPadding(dp(6), pad, dp(6), pad);
        b.setStateListAnimator(null);
        b.setBackground(ui.gboardKeyDrawable(fillColor, palette.keyShadow, radiusDp, false, palette.ripple));
        LayoutParams lp = new LayoutParams(0, kh, weight);
        b.setLayoutParams(lp);
        return b;
    }

    private void attachLetterBehavior(KeyView key, String longHintText, Runnable customLongAction) {
        final boolean[] longTriggered = {false};
        final Runnable longPressTask = () -> {
            if (disposed || !key.isAttachedToWindow() || !key.isPressed()) return;
            longTriggered[0] = true;
            key.setPressed(false);
            dismissKeyPreview();
            performHaptic();
            if (customLongAction != null) {
                customLongAction.run();
            } else if (!TextUtils.isEmpty(longHintText)) {
                commitAndSyncShift(longHintText);
            }
        };

        key.setOnClickListener(v -> {
            dismissQuickPunct();
            commitAndSyncShift(key.getText().toString());
        });

        boolean hasLong = customLongAction != null || !TextUtils.isEmpty(longHintText);
        key.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    v.setPressed(true);
                    longTriggered[0] = false;
                    performHaptic();
                    showKeyPreview(key, key.getText().toString());
                    if (hasLong) {
                        handler.removeCallbacks(longPressTask);
                        handler.postDelayed(longPressTask, 260);
                    }
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float x = event.getX();
                    float y = event.getY();
                    if (x < -dp(12) || x > v.getWidth() + dp(12) || y < -dp(18) || y > v.getHeight() + dp(18)) {
                        handler.removeCallbacks(longPressTask);
                        v.setPressed(false);
                        dismissKeyPreview();
                    }
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    handler.removeCallbacks(longPressTask);
                    v.setPressed(false);
                    dismissKeyPreview();
                    return true;
                case MotionEvent.ACTION_UP:
                    handler.removeCallbacks(longPressTask);
                    boolean wasPressed = v.isPressed();
                    v.setPressed(false);
                    dismissKeyPreview();
                    if (!longTriggered[0] && wasPressed) {
                        v.performClick();
                    }
                    longTriggered[0] = false;
                    return true;
            }
            return false;
        });
    }

    private void showKeyPreview(View anchor, String label) {
        if (!keyPreviewEnabled() || panelMode != PanelMode.KEYS || !isAttachedToWindow() || getWindowToken() == null) {
            return;
        }
        if (keyPreviewPopup == null) {
            keyPreviewText = new TextView(ime);
            keyPreviewText.setTypeface(ui.regular);
            keyPreviewText.setTextSize(26f);
            keyPreviewText.setGravity(Gravity.CENTER);
            keyPreviewPopup = new PopupWindow(keyPreviewText, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, false);
            keyPreviewPopup.setTouchable(false);
            keyPreviewPopup.setFocusable(false);
            keyPreviewPopup.setOutsideTouchable(false);
            keyPreviewPopup.setClippingEnabled(false);
            keyPreviewPopup.setInputMethodMode(PopupWindow.INPUT_METHOD_NOT_NEEDED);
        }
        keyPreviewText.setText(label);
        keyPreviewText.setTextColor(palette.label);
        GradientDrawable bubble = new GradientDrawable();
        bubble.setColor(palette.popupBg);
        bubble.setCornerRadius(dp(12));
        bubble.setStroke(Math.max(1, dp(0.8f)), palette.cardStroke);
        keyPreviewText.setBackground(bubble);
        keyPreviewText.setElevation(dp(8));

        int w = Math.max(anchor.getWidth() + dp(12), dp(48));
        int h = dp(58);
        int[] loc = new int[2];
        anchor.getLocationInWindow(loc);
        int x = Math.max(dp(2), loc[0] + anchor.getWidth() / 2 - w / 2);
        int y = Math.max(0, loc[1] - h - dp(4));
        try {
            if (keyPreviewPopup.isShowing()) {
                keyPreviewPopup.update(x, y, w, h);
            } else {
                keyPreviewPopup.setWidth(w);
                keyPreviewPopup.setHeight(h);
                keyPreviewPopup.showAtLocation(this, Gravity.NO_GRAVITY, x, y);
            }
        } catch (Exception ignored) {
        }
    }

    private void dismissKeyPreview() {
        if (keyPreviewPopup != null && keyPreviewPopup.isShowing()) {
            try { keyPreviewPopup.dismiss(); } catch (Exception ignored) { }
        }
    }

    private void toggleQuickPunctStrip() {
        if (quickPunctBar.getVisibility() == VISIBLE) {
            dismissQuickPunct();
            return;
        }
        quickPunctBar.removeAllViews();
        for (String symbol : QUICK_PUNCTUATION) {
            Button btn = new Button(ime);
            btn.setText(symbol);
            btn.setAllCaps(false);
            btn.setTextSize(16f);
            btn.setTypeface(ui.medium);
            btn.setTextColor(palette.label);
            btn.setMinHeight(0);
            btn.setMinimumHeight(0);
            btn.setMinWidth(0);
            btn.setMinimumWidth(0);
            btn.setPadding(0, 0, 0, 0);
            btn.setStateListAnimator(null);
            btn.setBackground(ui.gboardKeyDrawable(palette.keyBg, palette.keyShadow, 8f, true, palette.ripple));
            btn.setOnClickListener(v -> {
                performHaptic();
                commitCharacter(symbol);
                dismissQuickPunct();
            });
            LayoutParams lp = new LayoutParams(0, dp(36), 1f);
            lp.setMargins(dp(2), 0, dp(2), 0);
            quickPunctBar.addView(btn, lp);
        }
        quickPunctBar.setVisibility(VISIBLE);
    }

    private void dismissQuickPunct() {
        if (quickPunctBar != null && quickPunctBar.getVisibility() != GONE) {
            quickPunctBar.setVisibility(GONE);
        }
    }

    /**
     * Authentic Gboard 2x4 Access Points Power Grid (opened by the top-left 2x2 grid icon).
     */
    private void renderAccessPointsGrid() {
        inlineBody.removeAllViews();
        int recMode = options.getInt("mode", 0);
        int theme = themeMode();
        String themeTag = theme == 2 ? "דינמי" : (theme == 1 ? "כהה" : "בהיר");
        int hPref = options.getInt("kb-height", 1);
        String hTag = hPref == 0 ? "קומפקטי" : (hPref == 2 ? "גבוה" : "רגיל");

        Object[][] row1 = {
            {"settings", "הגדרות", false, (Runnable) () -> setPanelMode(PanelMode.SETTINGS)},
            {"palette", "ערכת נושא (" + themeTag + ")", false, (Runnable) () -> {
                int next = (themeMode() + 1) % 3;
                options.edit().putInt("kb-theme", next).apply();
                applyThemeToChrome();
                rebuildKeys();
                onAppearanceChanged.run();
                renderAccessPointsGrid();
            }},
            {"clipboard", "לוח העתקה", false, (Runnable) () -> setPanelMode(PanelMode.CLIPBOARD)},
            {"translate", "תרגום חי", recMode == 1, (Runnable) () -> {
                toggleTranslation();
            }}
        };

        Object[][] row2 = {
            {"spark", "ליטוש ניסוח", recMode == 2, (Runnable) () -> {
                setPanelMode(PanelMode.KEYS);
                polishActiveText();
            }},
            {"globe", "שפת דיבור", false, (Runnable) () -> setPanelMode(PanelMode.PICK_SPOKEN_LANG)},
            {"resize", "גובה (" + hTag + ")", false, (Runnable) () -> {
                int next = (options.getInt("kb-height", 1) + 1) % 3;
                options.edit().putInt("kb-height", next).apply();
                rebuildKeys();
                renderAccessPointsGrid();
            }},
            {"bridge", "החלפת מקלדת", false, (Runnable) this::showImePicker}
        };

        inlineBody.addView(buildAccessGridRow(row1));
        View spacer = new View(ime);
        inlineBody.addView(spacer, new LayoutParams(LayoutParams.MATCH_PARENT, dp(8)));
        inlineBody.addView(buildAccessGridRow(row2));

        Button fullStudioBtn = new Button(ime);
        fullStudioBtn.setText("מסך הכתבה מלא ואפליקציית TypeBridge");
        fullStudioBtn.setAllCaps(false);
        fullStudioBtn.setTextSize(12f);
        fullStudioBtn.setTypeface(ui.medium);
        fullStudioBtn.setTextColor(palette.hint);
        fullStudioBtn.setMinHeight(0);
        fullStudioBtn.setMinimumHeight(0);
        fullStudioBtn.setPadding(dp(12), dp(7), dp(12), dp(7));
        fullStudioBtn.setStateListAnimator(null);
        fullStudioBtn.setBackground(pillSurface(Color.TRANSPARENT, 0, 14));
        fullStudioBtn.setOnClickListener(v -> {
            performHaptic();
            openFullVoicePanel.run();
        });
        LayoutParams footLp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        footLp.topMargin = dp(6);
        inlineBody.addView(fullStudioBtn, footLp);
    }

    private LinearLayout buildAccessGridRow(Object[][] items) {
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        row.setWeightSum(4f);
        for (Object[] item : items) {
            String iconKind = (String) item[0];
            String title = (String) item[1];
            boolean active = (Boolean) item[2];
            Runnable action = (Runnable) item[3];

            LinearLayout cell = new LinearLayout(ime);
            cell.setOrientation(VERTICAL);
            cell.setGravity(Gravity.CENTER);
            cell.setPadding(dp(4), dp(8), dp(4), dp(6));
            cell.setOnClickListener(v -> {
                performHaptic();
                action.run();
            });

            FrameLayout circle = new FrameLayout(ime);
            int circleBg = active ? palette.actionKeyBg : palette.modKeyBg;
            int iconFg = active ? palette.actionKeyFg : palette.label;
            circle.setBackground(pillSurface(circleBg, 0, 99));
            ImageView iv = new ImageView(ime);
            iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
            iv.setImageDrawable(ui.materialIcon(iconKind, iconFg));
            int pad = dp(12);
            iv.setPadding(pad, pad, pad, pad);
            circle.addView(iv, new FrameLayout.LayoutParams(dp(46), dp(46), Gravity.CENTER));
            cell.addView(circle, new LayoutParams(dp(46), dp(46)));

            TextView lbl = new TextView(ime);
            lbl.setText(title);
            lbl.setTextSize(11f);
            lbl.setTypeface(ui.regular);
            lbl.setTextColor(palette.label);
            lbl.setGravity(Gravity.CENTER);
            lbl.setMaxLines(1);
            lbl.setEllipsize(TextUtils.TruncateAt.END);
            lbl.setPadding(0, dp(5), 0, 0);
            cell.addView(lbl, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));

            row.addView(cell, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f));
        }
        return row;
    }

    private void renderInlineSettings() {
        inlineBody.removeAllViews();
        inlineBody.addView(panelHeader("הגדרות מקלדת", this::backFromPanel));

        inlineBody.addView(sectionTitle("שפת הקלדה"));
        inlineBody.addView(stringChipRow(
            new String[]{"עברית", "English", "סינית · 中文"},
            new String[]{"he", "en", "zh"},
            typingLanguage(lastLetterMode),
            code -> selectTypingMode(typingMode(code))
        ));

        int recMode = Math.max(0, Math.min(2, options.getInt("mode", 0)));
        inlineBody.addView(sectionTitle("מצב הכתבה קולית"));
        inlineBody.addView(chipRow(
            new String[]{"תמלול", "ליטוש", "תרגום"},
            new int[]{0, 2, 1},
            recMode,
            val -> {
                options.edit().putInt("mode", val).apply();
                updateToolbarVisuals();
                renderInlineSettings();
            }
        ));

        if (recMode == 1) {
            String currentTarget = LanguageCatalog.getTargetLanguage(options);
            inlineBody.addView(sectionTitle("שפת תרגום"));
            inlineBody.addView(stringChipRow(
                new String[]{"English", "עברית", "סינית", "ערבית", "הינדי", "סינהלית", "פיליפינית"},
                new String[]{"en", "he", "zh", "ar", "hi", "si", "fil"},
                currentTarget,
                code -> {
                    LanguageCatalog.setTargetLanguage(options, code);
                    updateToolbarVisuals();
                    renderInlineSettings();
                }
            ));
            inlineBody.addView(allLanguagesButton(currentTarget, () -> setPanelMode(PanelMode.PICK_TARGET_LANG)));
        }

        String currentSpoken = LanguageCatalog.getSpokenLanguage(options);
        inlineBody.addView(sectionTitle("שפת דיבור"));
        inlineBody.addView(stringChipRow(
            new String[]{"עברית", "English", "סינית", "אוטומטי", "ערבית", "הינדי", "פיליפינית"},
            new String[]{"he", "en", "zh", "auto", "ar", "hi", "fil"},
            currentSpoken,
            code -> {
                LanguageCatalog.setSpokenLanguage(options, code);
                updateToolbarVisuals();
                renderInlineSettings();
            }
        ));
        inlineBody.addView(allLanguagesButton(currentSpoken, () -> setPanelMode(PanelMode.PICK_SPOKEN_LANG)));

        inlineBody.addView(sectionTitle("תמלול ותרגום"));
        inlineBody.addView(toggleCard("תמלול חי עם גיבוי מלא", options.getBoolean("live-first", true), enabled -> {
            options.edit().putBoolean("live-first", enabled).apply();
            renderInlineSettings();
        }));
        inlineBody.addView(toggleCard("תרגום מהיר לסינית ולעברית · Qwen", options.getBoolean("fast-chinese", false), enabled -> {
            options.edit().putBoolean("fast-chinese", enabled).apply();
            updateToolbarVisuals();
            renderInlineSettings();
        }));
        inlineBody.addView(sectionTitle("מנועי תמלול"));
        inlineBody.addView(buildEngineChipRow());

        int theme = themeMode();
        inlineBody.addView(sectionTitle("ערכת נושא (Gboard Material 3)"));
        inlineBody.addView(chipRow(
            new String[]{"דינמי (אוטומטי)", "בהיר", "כהה"},
            new int[]{2, 0, 1},
            theme,
            val -> {
                options.edit().putInt("kb-theme", val).apply();
                applyThemeToChrome();
                rebuildKeys();
                onAppearanceChanged.run();
                renderInlineSettings();
            }
        ));

        int heightPref = Math.max(0, Math.min(2, options.getInt("kb-height", 1)));
        inlineBody.addView(sectionTitle("גובה מקשים"));
        inlineBody.addView(chipRow(
            new String[]{"קומפקטי", "רגיל (Gboard)", "גבוה"},
            new int[]{0, 1, 2},
            heightPref,
            val -> {
                options.edit().putInt("kb-height", val).apply();
                rebuildKeys();
                setPanelMode(PanelMode.SETTINGS);
            }
        ));

        int cushionPref = Math.max(0, Math.min(2, options.getInt("kb-bottom-space", 0)));
        inlineBody.addView(sectionTitle("מרווח מתחת למקלדת"));
        inlineBody.addView(chipRow(
            new String[]{"רגיל", "נוח", "גבוה"},
            new int[]{0, 1, 2},
            cushionPref,
            val -> {
                options.edit().putInt("kb-bottom-space", val).apply();
                onAppearanceChanged.run();
                renderInlineSettings();
            }
        ));

        inlineBody.addView(sectionTitle("העדפות הקלדה"));
        inlineBody.addView(toggleCard("סינית במקש החלפת השפה", pinyinEnabled(), enabled -> {
            if (enabled) {
                selectTypingMode(Mode.PINYIN);
            } else {
                options.edit().putBoolean("kb-pinyin", false).apply();
                if (lastLetterMode == Mode.PINYIN) selectTypingMode(Mode.HEBREW);
                else renderInlineSettings();
            }
        }));
        inlineBody.addView(toggleCard("גבולות מקשים (Gboard Key Borders)", showKeyBorders(), next -> {
            options.edit().putBoolean("kb-borders", next).apply();
            rebuildKeys();
            renderInlineSettings();
        }));
        inlineBody.addView(toggleCard("שורת מספרים קבועה (1-0)", showNumberRow(), next -> {
            options.edit().putBoolean("kb-number-row", next).apply();
            rebuildKeys();
            renderInlineSettings();
        }));
        inlineBody.addView(toggleCard("רטט בלחיצה על מקשים", hapticsEnabled(), next -> {
            options.edit().putBoolean("kb-haptics", next).apply();
            renderInlineSettings();
        }));
        inlineBody.addView(toggleCard("נקודה אוטומטית ברווח כפול", doubleSpaceEnabled(), next -> {
            options.edit().putBoolean("kb-double-space", next).apply();
            renderInlineSettings();
        }));
        inlineBody.addView(toggleCard("חלונית תצוגה מעל המקש", keyPreviewEnabled(), next -> {
            options.edit().putBoolean("kb-key-preview", next).apply();
            renderInlineSettings();
        }));
        inlineBody.addView(toggleCard("עצירה אוטומטית אחרי 2 דקות שקט", options.getBoolean("auto-stop-silence", false), next -> {
            options.edit().putBoolean("auto-stop-silence", next).apply();
            renderInlineSettings();
        }));

        inlineBody.addView(sectionTitle("חשבון וענן TypeBridge"));
        TextView accountCard = new TextView(ime);
        String accSummary = client.isSignedInCloud()
                ? "חשבון Google מחובר: " + client.activeAccountEmail() + " (סנכרון אוטומטי בענן)"
                : (client.hasActiveGuest()
                    ? "חיבור אורח פעיל למחשב: " + client.guestHostName()
                    : "לא מחובר לענן. התחברו ל-Google באפליקציה.");
        accountCard.setText(accSummary);
        accountCard.setTextSize(12.5f);
        accountCard.setTypeface(ui.regular);
        accountCard.setTextColor(palette.hint);
        accountCard.setPadding(dp(12), dp(9), dp(12), dp(9));
        accountCard.setBackground(pillSurface(palette.cardBg, palette.cardStroke, 14));
        LayoutParams accLp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        accLp.bottomMargin = dp(6);
        inlineBody.addView(accountCard, accLp);

        if (client.hasActiveGuest()) {
            Button disconnectGuestBtn = new Button(ime);
            disconnectGuestBtn.setText("ניתוק מחיבור אורח");
            disconnectGuestBtn.setAllCaps(false);
            disconnectGuestBtn.setTextSize(12.5f);
            disconnectGuestBtn.setTypeface(ui.medium);
            disconnectGuestBtn.setTextColor(Color.WHITE);
            disconnectGuestBtn.setMinHeight(0);
            disconnectGuestBtn.setMinimumHeight(0);
            disconnectGuestBtn.setPadding(dp(12), dp(9), dp(12), dp(9));
            disconnectGuestBtn.setStateListAnimator(null);
            disconnectGuestBtn.setBackground(pillSurface(BridgeUi.CORAL, 0, 14));
            disconnectGuestBtn.setOnClickListener(v -> {
                performHaptic();
                disconnectGuestBtn.setEnabled(false);
                executor.execute(() -> {
                    client.disconnectGuest();
                    handler.post(() -> {
                        if (!disposed) {
                            showStatus("חיבור האורח נותק.");
                            renderInlineSettings();
                        }
                    });
                });
            });
            LayoutParams discLp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
            discLp.bottomMargin = dp(6);
            inlineBody.addView(disconnectGuestBtn, discLp);
        }

        Button openAppBtn = new Button(ime);
        openAppBtn.setText("פתיחת אפליקציית TypeBridge המלאה (חיבור והרשאות)");
        openAppBtn.setAllCaps(false);
        openAppBtn.setTextSize(12.5f);
        openAppBtn.setTypeface(ui.medium);
        openAppBtn.setTextColor(palette.label);
        openAppBtn.setMinHeight(0);
        openAppBtn.setMinimumHeight(0);
        openAppBtn.setPadding(dp(12), dp(10), dp(12), dp(10));
        openAppBtn.setStateListAnimator(null);
        openAppBtn.setBackground(pillSurface(palette.cardBg, palette.cardStroke, 16));
        openAppBtn.setOnClickListener(v -> {
            performHaptic();
            openAppSettings.run();
        });
        LayoutParams appLp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        appLp.topMargin = dp(8);
        appLp.bottomMargin = dp(4);
        inlineBody.addView(openAppBtn, appLp);
    }

    private LinearLayout buildEngineChipRow() {
        String[][] engines = {
            {"elevenlabs", "Scribe v3"},
            {"gemini", "Gemini"},
            {"qwen", "Qwen"}
        };
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        for (int i = 0; i < engines.length; i++) {
            String id = engines[i][0];
            String label = engines[i][1];
            boolean active = client.providerChecked(options, id);
            Button chip = choiceChip(label, active);
            chip.setOnClickListener(v -> {
                performHaptic();
                boolean next = !active;
                if (!next && selectedProvidersCount(id) == 0) {
                    showStatus("יש להשאיר מנוע תמלול אחד פעיל לפחות.");
                    return;
                }
                options.edit().putBoolean(client.providerPreference(id), next).apply();
                renderInlineSettings();
            });
            LayoutParams lp = new LayoutParams(0, dp(36), 1f);
            if (i < engines.length - 1) lp.setMarginEnd(dp(6));
            row.addView(chip, lp);
        }
        return row;
    }

    private int selectedProvidersCount(String excludingId) {
        int count = 0;
        for (String id : new String[]{"elevenlabs", "gemini", "qwen"}) {
            if (id.equals(excludingId)) continue;
            if (client.providerChecked(options, id)) count++;
        }
        return count;
    }

    private interface StringChoiceConsumer { void accept(String value); }

    private Button allLanguagesButton(String currentCode, Runnable onClick) {
        Button moreBtn = new Button(ime);
        moreBtn.setText("כעת: " + LanguageCatalog.displayLabel(currentCode) + " · לכל שפות העולם (110+)");
        moreBtn.setAllCaps(false);
        moreBtn.setTextSize(12f);
        moreBtn.setTypeface(ui.medium);
        moreBtn.setTextColor(palette.actionKeyBg);
        moreBtn.setMinHeight(0);
        moreBtn.setMinimumHeight(0);
        moreBtn.setPadding(dp(10), dp(7), dp(10), dp(7));
        moreBtn.setStateListAnimator(null);
        moreBtn.setBackground(pillSurface(palette.cardBg, palette.cardStroke, 12));
        moreBtn.setOnClickListener(v -> {
            performHaptic();
            onClick.run();
        });
        LayoutParams lp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(5);
        moreBtn.setLayoutParams(lp);
        return moreBtn;
    }

    private LinearLayout stringChipRow(String[] labels, String[] values, String selectedValue, StringChoiceConsumer onSelect) {
        if (labels.length > 4) {
            LinearLayout rows = new LinearLayout(ime);
            rows.setOrientation(VERTICAL);
            for (int offset = 0; offset < labels.length; offset += 4) {
                int end = Math.min(labels.length, offset + 4);
                LayoutParams layout = new LayoutParams(-1, -2);
                if (offset > 0) layout.topMargin = dp(5);
                rows.addView(stringChipRow(java.util.Arrays.copyOfRange(labels, offset, end),
                        java.util.Arrays.copyOfRange(values, offset, end), selectedValue, onSelect), layout);
            }
            return rows;
        }
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        for (int i = 0; i < labels.length; i++) {
            final String v = values[i];
            Button chip = choiceChip(labels[i], selectedValue != null && v.equalsIgnoreCase(selectedValue));
            chip.setMaxLines(1);
            chip.setEllipsize(TextUtils.TruncateAt.END);
            chip.setPadding(dp(3), dp(4), dp(3), dp(4));
            chip.setOnClickListener(btn -> {
                performHaptic();
                onSelect.accept(v);
            });
            // Size each label first so short regions can give space to longer names.
            chip.setMinWidth(dp(44));
            LayoutParams lp = new LayoutParams(LayoutParams.WRAP_CONTENT, dp(34), 1f);
            if (i < labels.length - 1) lp.setMarginEnd(dp(4));
            row.addView(chip, lp);
        }
        return row;
    }

    private void renderInlineLanguagePicker(boolean isSpoken) {
        inlineBody.removeAllViews();
        inlineBody.addView(panelHeader(
                isSpoken ? "בחירת שפת דיבור (110+ שפות)" : "בחירת שפת תרגום (110+ שפות)",
                this::backFromPanel));

        inlineBody.addView(stringChipRow(
            new String[]{"נפוצות", "הודו", "סרי לנקה", "פיליפינים"},
            new String[]{"common", "india", "sri_lanka", "philippines"},
            langRegionFilter,
            region -> {
                langRegionFilter = region;
                inlineScroll.scrollTo(0, 0);
                renderInlineLanguagePicker(isSpoken);
            }
        ));

        LinearLayout secondRow = stringChipRow(
            new String[]{"כל השפות", "אסיה", "אירופה", "מזה\"ת ואפריקה"},
            new String[]{"all", "asia", "europe", "mideast_africa"},
            langRegionFilter,
            region -> {
                langRegionFilter = region;
                inlineScroll.scrollTo(0, 0);
                renderInlineLanguagePicker(isSpoken);
            }
        );
        LayoutParams row2Lp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        row2Lp.topMargin = dp(5);
        row2Lp.bottomMargin = dp(8);
        inlineBody.addView(secondRow, row2Lp);

        String current = isSpoken ? LanguageCatalog.getSpokenLanguage(options) : LanguageCatalog.getTargetLanguage(options);
        List<LanguageCatalog.Entry> entries = LanguageCatalog.search("", isSpoken, langRegionFilter);
        for (LanguageCatalog.Entry entry : entries) {
            boolean selected = entry.code.equalsIgnoreCase(current);
            LinearLayout card = new LinearLayout(ime);
            card.setOrientation(HORIZONTAL);
            card.setGravity(Gravity.CENTER_VERTICAL);
            card.setLayoutDirection(LAYOUT_DIRECTION_RTL);
            card.setPadding(dp(12), dp(8), dp(12), dp(8));
            card.setBackground(pillSurface(palette.cardBg, selected ? palette.actionKeyBg : palette.cardStroke, 14));
            card.setOnClickListener(v -> {
                performHaptic();
                if (isSpoken) LanguageCatalog.setSpokenLanguage(options, entry.code);
                else {
                    LanguageCatalog.setTargetLanguage(options, entry.code);
                    if (choosingVoiceTarget) options.edit().putInt("mode", 1).apply();
                }
                backFromPanel();
                showStatus("נבחרה שפה: " + LanguageCatalog.shortLabel(entry.code));
            });

            LinearLayout col = new LinearLayout(ime);
            col.setOrientation(VERTICAL);
            String titleStr = (entry.hebrewName != null && !entry.hebrewName.isEmpty() && !entry.hebrewName.equals(entry.name))
                    ? (entry.hebrewName + "  (" + entry.name + ")")
                    : entry.name;
            TextView titleView = new TextView(ime);
            titleView.setText(titleStr);
            titleView.setTextSize(13f);
            titleView.setTypeface(selected ? ui.medium : ui.regular);
            titleView.setTextColor(selected ? palette.actionKeyBg : palette.label);
            col.addView(titleView);

            TextView subView = new TextView(ime);
            subView.setText(entry.nativeName + "  [" + entry.code + "]");
            subView.setTextSize(11f);
            subView.setTypeface(ui.regular);
            subView.setTextColor(palette.hint);
            col.addView(subView);

            card.addView(col, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f));
            if (selected) {
                ImageView check = new ImageView(ime);
                check.setImageDrawable(ui.materialIcon("check", palette.actionKeyBg));
                card.addView(check, new LayoutParams(dp(18), dp(18)));
            }
            LayoutParams cLp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
            cLp.bottomMargin = dp(5);
            inlineBody.addView(card, cLp);
        }

        Button customInAppBtn = new Button(ime);
        customInAppBtn.setText("הקלדת שפה / ניב מותאם אישית באפליקציה");
        customInAppBtn.setAllCaps(false);
        customInAppBtn.setTextSize(12f);
        customInAppBtn.setTypeface(ui.medium);
        customInAppBtn.setTextColor(palette.label);
        customInAppBtn.setMinHeight(0);
        customInAppBtn.setMinimumHeight(0);
        customInAppBtn.setPadding(dp(12), dp(9), dp(12), dp(9));
        customInAppBtn.setStateListAnimator(null);
        customInAppBtn.setBackground(pillSurface(palette.cardBg, palette.cardStroke, 14));
        customInAppBtn.setOnClickListener(v -> {
            performHaptic();
            openAppSettings.run();
        });
        LayoutParams appLp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        appLp.topMargin = dp(6);
        appLp.bottomMargin = dp(4);
        inlineBody.addView(customInAppBtn, appLp);
    }

    private void renderInlineClipboard() {
        inlineBody.removeAllViews();
        inlineBody.addView(panelHeader("לוח והיסטוריית תמלולים", this::backFromPanel));

        String clip = currentClipboardText();
        if (!clip.isEmpty()) {
            inlineBody.addView(sectionTitle("מועתק עכשיו בלוח"));
            inlineBody.addView(pasteItemCard(clip, "הדבקה מלוח הטלפון", true));
        }

        List<String> recent = recentTranscriptTexts();
        inlineBody.addView(sectionTitle("תמלולים אחרונים להדבקה מהירה"));
        if (recent.isEmpty()) {
            TextView empty = new TextView(ime);
            empty.setText(clip.isEmpty() ? "הלוח ריק כרגע." : "עוד אין תמלולים שמורים בהיסטוריה.");
            empty.setTextSize(13f);
            empty.setTypeface(ui.regular);
            empty.setTextColor(palette.hint);
            empty.setPadding(dp(4), dp(8), dp(4), dp(10));
            inlineBody.addView(empty);
        } else {
            for (String item : recent) {
                inlineBody.addView(pasteItemCard(item, "הקש להכנסה לשדה", false));
            }
        }
    }

    private LinearLayout panelHeader(String titleText, Runnable onDone) {
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        row.setPadding(dp(2), 0, dp(2), dp(6));

        TextView title = new TextView(ime);
        title.setText(titleText);
        title.setTextSize(14f);
        title.setTypeface(ui.medium);
        title.setTextColor(palette.label);
        row.addView(title, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f));

        Button backBtn = new Button(ime);
        backBtn.setText(backLabel());
        backBtn.setAllCaps(false);
        backBtn.setTextSize(12f);
        backBtn.setTypeface(ui.medium);
        backBtn.setTextColor(palette.actionKeyFg);
        backBtn.setMinHeight(0);
        backBtn.setMinimumHeight(0);
        backBtn.setPadding(dp(14), dp(5), dp(14), dp(5));
        backBtn.setStateListAnimator(null);
        backBtn.setBackground(pillSurface(palette.actionKeyBg, 0, 99));
        backBtn.setOnClickListener(v -> {
            performHaptic();
            onDone.run();
        });
        row.addView(backBtn, new LayoutParams(LayoutParams.WRAP_CONTENT, dp(30)));
        return row;
    }

    private TextView sectionTitle(String text) {
        TextView tv = new TextView(ime);
        tv.setText(text);
        tv.setTextSize(11.5f);
        tv.setTypeface(ui.medium);
        tv.setTextColor(palette.hint);
        tv.setPadding(dp(2), dp(8), dp(2), dp(4));
        return tv;
    }

    private interface IntChoiceConsumer { void accept(int value); }
    private interface BoolConsumer { void accept(boolean value); }

    private LinearLayout chipRow(String[] labels, int[] values, int selectedValue, IntChoiceConsumer onSelect) {
        LinearLayout row = new LinearLayout(ime);
        row.setOrientation(HORIZONTAL);
        row.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        for (int i = 0; i < labels.length; i++) {
            final int v = values[i];
            Button chip = choiceChip(labels[i], v == selectedValue);
            chip.setOnClickListener(btn -> {
                performHaptic();
                onSelect.accept(v);
            });
            LayoutParams lp = new LayoutParams(0, dp(36), 1f);
            if (i < labels.length - 1) lp.setMarginEnd(dp(5));
            row.addView(chip, lp);
        }
        return row;
    }

    private Button choiceChip(String label, boolean active) {
        Button b = new Button(ime);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(12f);
        b.setTypeface(ui.medium);
        b.setTextColor(active ? palette.actionKeyFg : palette.label);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(6), dp(4), dp(6), dp(4));
        b.setStateListAnimator(null);
        b.setBackground(pillSurface(active ? palette.actionKeyBg : palette.cardBg, active ? 0 : palette.cardStroke, 18));
        return b;
    }

    private LinearLayout toggleCard(String label, boolean checked, BoolConsumer onToggle) {
        LinearLayout card = new LinearLayout(ime);
        card.setOrientation(HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        card.setPadding(dp(12), dp(9), dp(12), dp(9));
        card.setBackground(pillSurface(palette.cardBg, palette.cardStroke, 14));
        card.setOnClickListener(v -> {
            performHaptic();
            onToggle.accept(!checked);
        });

        TextView title = new TextView(ime);
        title.setText(label);
        title.setTextSize(13f);
        title.setTypeface(ui.regular);
        title.setTextColor(palette.label);
        card.addView(title, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f));

        TextView pill = new TextView(ime);
        pill.setText(checked ? "פעיל" : "כבוי");
        pill.setTextSize(11.5f);
        pill.setTypeface(ui.medium);
        pill.setTextColor(checked ? palette.actionKeyFg : palette.hint);
        pill.setPadding(dp(11), dp(4), dp(11), dp(4));
        pill.setBackground(pillSurface(checked ? palette.actionKeyBg : palette.modKeyBg, 0, 99));
        card.addView(pill, new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT));

        LayoutParams lp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(6);
        card.setLayoutParams(lp);
        return card;
    }

    private LinearLayout pasteItemCard(String value, String metaLabel, boolean primary) {
        LinearLayout card = new LinearLayout(ime);
        card.setOrientation(VERTICAL);
        card.setPadding(dp(12), dp(9), dp(12), dp(9));
        card.setBackground(pillSurface(palette.cardBg, primary ? palette.actionKeyBg : palette.cardStroke, 14));
        card.setOnClickListener(v -> {
            performHaptic();
            insertTextSmart(value);
            setPanelMode(PanelMode.KEYS);
            showStatus("הוכנס לשדה");
        });

        TextView body = new TextView(ime);
        body.setText(value);
        body.setMaxLines(2);
        body.setEllipsize(TextUtils.TruncateAt.END);
        body.setTextSize(13.5f);
        body.setTypeface(ui.regular);
        body.setTextColor(palette.label);
        body.setTextDirection(TEXT_DIRECTION_FIRST_STRONG);
        card.addView(body);

        TextView meta = new TextView(ime);
        meta.setText(metaLabel);
        meta.setTextSize(11f);
        meta.setTypeface(ui.regular);
        meta.setTextColor(primary ? palette.actionKeyBg : palette.hint);
        meta.setPadding(0, dp(3), 0, 0);
        card.addView(meta);

        LayoutParams lp = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(6);
        card.setLayoutParams(lp);
        return card;
    }

    private String currentClipboardText() {
        try {
            ClipboardManager cm = (ClipboardManager) ime.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip()) return "";
            ClipData clip = cm.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return "";
            CharSequence label = clip.getDescription() != null ? clip.getDescription().getLabel() : null;
            if (label != null && BridgeAccessibilityService.AUTO_PASTE_LABEL.contentEquals(label)) return "";
            CharSequence cs = clip.getItemAt(0).coerceToText(ime);
            return cs == null ? "" : cs.toString().trim();
        } catch (Exception ignored) {
            return "";
        }
    }

    private List<String> recentTranscriptTexts() {
        Set<String> unique = new LinkedHashSet<>();
        collectHistoryTexts(kbDraftPrefs, unique, 6);
        collectHistoryTexts(appDraftPrefs, unique, 6);
        return new ArrayList<>(unique);
    }

    private void collectHistoryTexts(SharedPreferences prefs, Set<String> out, int limit) {
        if (out.size() >= limit) return;
        try {
            JSONArray entries = new TranscriptHistory(prefs, options).entries();
            for (int i = 0; i < entries.length() && out.size() < limit; i++) {
                String value = entries.optJSONObject(i) != null ? entries.getJSONObject(i).optString("text", "").trim() : "";
                if (!value.isEmpty()) out.add(value);
            }
        } catch (Exception ignored) {
        }
    }

    private void showImePicker() {
        performHaptic();
        InputMethodManager imm = (InputMethodManager) ime.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.showInputMethodPicker();
    }

    private void performHaptic() {
        if (hapticsEnabled()) {
            performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
        }
    }

    private void handleSpaceTap() {
        if (finishPinyin()) return;
        if (commandSource != null) { commitCharacter(" "); return; }
        long now = SystemClock.elapsedRealtime();
        InputConnection ic = ime.getCurrentInputConnection();
        if (doubleSpaceEnabled() && (now - lastSpaceTapMs) <= 320L && ic != null) {
            CharSequence before = ic.getTextBeforeCursor(2, 0);
            if (before != null && before.length() == 2 && before.charAt(1) == ' ' && Character.isLetterOrDigit(before.charAt(0))) {
                ic.deleteSurroundingTextInCodePoints(1, 0);
                ic.commitText(". ", 1);
                lastSpaceTapMs = 0L;
                syncEnglishAutoCapsAndRefresh();
                return;
            }
        }
        lastSpaceTapMs = now;
        commitCharacter(" ");
        syncEnglishAutoCapsAndRefresh();
    }

    private void sendDpadKey(int keyCode) {
        if (commandSource != null || !pinyin.isEmpty()) return;
        InputConnection ic = ime.getCurrentInputConnection();
        if (ic == null) return;
        ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, keyCode));
        ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, keyCode));
    }

    private void commitAndSyncShift(String s) {
        if (mode == Mode.PINYIN && EditorSelection.allowed(ime.getCurrentInputEditorInfo())) {
            if (s.matches("[a-z]")) {
                stopBackspaceRepeat();
                if (pinyin.length() < 48) pinyin += s;
                renderPinyin();
                return;
            }
            if (finishPinyin() && !pinyin.isEmpty()) return;
            if (s.equals(".")) s = "。";
            else if (s.equals(",")) s = "，";
        }
        commitCharacter(s);
        if (mode == Mode.ENGLISH && !capsLock) {
            boolean before = shifted;
            shifted = false;
            syncEnglishAutoCaps();
            if (before != shifted) refreshEnglishCase();
        }
    }

    private void syncEnglishAutoCaps() {
        if (mode != Mode.ENGLISH || capsLock) return;
        EditorInfo info = ime.getCurrentInputEditorInfo();
        InputConnection ic = ime.getCurrentInputConnection();
        if (info == null || ic == null || info.inputType == InputType.TYPE_NULL) return;
        int capMask = info.inputType & (
            InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            | InputType.TYPE_TEXT_FLAG_CAP_WORDS
            | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        );
        shifted = capMask != 0 && ic.getCursorCapsMode(info.inputType) != 0;
    }

    private void syncEnglishAutoCapsAndRefresh() {
        if (mode != Mode.ENGLISH || capsLock) return;
        boolean before = shifted;
        syncEnglishAutoCaps();
        if (before != shifted) refreshEnglishCase();
    }

    private boolean commitCharacter(String s) {
        stopBackspaceRepeat();
        if (commandSource != null) {
            if (command.length() + s.length() > 1200) return false;
            command += s;
            commandLabel.setText(command);
            return true;
        }
        InputConnection ic = ime.getCurrentInputConnection();
        return ic != null && ic.commitText(s, 1);
    }

    private boolean insertTextSmart(String text) {
        stopBackspaceRepeat();
        InputConnection ic = ime.getCurrentInputConnection();
        if (ic == null) return false;
        CharSequence before = ic.getTextBeforeCursor(1, 0);
        String prefix = (before != null && before.length() > 0 && !Character.isWhitespace(before.charAt(0))) ? " " : "";
        if (!ic.commitText(prefix + text, 1)) return false;
        syncEnglishAutoCapsAndRefresh();
        return true;
    }

    private void performBackspace() {
        if (!pinyin.isEmpty()) {
            pinyin = pinyin.substring(0, pinyin.length() - 1);
            renderPinyin();
            if (pinyin.isEmpty()) stopBackspaceRepeat();
            return;
        }
        if (commandSource != null) {
            if (!command.isEmpty()) command = command.substring(0, command.offsetByCodePoints(command.length(), -1));
            commandLabel.setText(command);
            return;
        }
        InputConnection ic = ime.getCurrentInputConnection();
        if (ic == null) return;
        CharSequence selected = ic.getSelectedText(0);
        if (TextUtils.isEmpty(selected)) {
            ic.deleteSurroundingTextInCodePoints(1, 0);
        } else {
            ic.commitText("", 1);
        }
        syncEnglishAutoCapsAndRefresh();
    }

    private void deletePreviousWord() {
        if (commandSource != null || !pinyin.isEmpty()) { performBackspace(); return; }
        InputConnection ic = ime.getCurrentInputConnection();
        if (ic == null) return;
        CharSequence before = ic.getTextBeforeCursor(48, 0);
        if (TextUtils.isEmpty(before)) return;
        int i = before.length();
        while (i > 0 && Character.isWhitespace(before.charAt(i - 1))) i--;
        if (i == before.length()) {
            while (i > 0 && Character.isLetterOrDigit(before.charAt(i - 1))) i--;
            if (i == before.length() && i > 0) i--;
        }
        int deleteLen = before.length() - i;
        if (deleteLen <= 0) deleteLen = 1;
        ic.deleteSurroundingText(deleteLen, 0);
        syncEnglishAutoCapsAndRefresh();
    }

    private void performEnter() {
        stopBackspaceRepeat();
        if (finishPinyin()) return;
        if (commandSource != null) { endCommand(true); return; }
        InputConnection ic = ime.getCurrentInputConnection();
        if (ic == null) return;
        EditorInfo info = ime.getCurrentInputEditorInfo();
        int action = info != null ? (info.imeOptions & EditorInfo.IME_MASK_ACTION) : EditorInfo.IME_ACTION_NONE;
        boolean multiLine = info != null && (info.inputType & InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0;
        if (!multiLine && action != EditorInfo.IME_ACTION_NONE && action != EditorInfo.IME_ACTION_UNSPECIFIED) {
            ic.performEditorAction(action);
        } else {
            ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER));
            ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER));
        }
    }

    void simulateRecordingVisualForPreview(boolean active) {
        recording = active;
        if (active) {
            setPanelMode(PanelMode.KEYS);
            voiceMicOrb.setLevel(0.65f);
        } else {
            voiceMicOrb.setLevel(0f);
        }
        updateToolbarVisuals();
        if (active) voiceStateLabel.setText("דבר עכשיו · 0:03");
    }

    private Window resolveImeWindow() {
        try {
            Dialog dlg = ime.getWindow();
            return dlg != null ? dlg.getWindow() : null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private void saveTranscriptToAppDraftAndClipboard(String text) {
        try {
            ClipboardManager cm = (ClipboardManager) ime.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("TypeBridge", text));
        } catch (Throwable ignored) {
        }
        try {
            String existingDraft = appDraftPrefs.getString("text", "").trim();
            String combined = existingDraft.isEmpty() ? text : (existingDraft + "\n\n" + text);
            appDraftPrefs.edit().putString("text", combined).putString("sent", "").apply();
        } catch (Throwable ignored) {
        }
    }

    private void showPendingScreenOffBanner() {
        if (recording || busy || pendingScreenOffTranscript.isEmpty()) return;
        dismissStatus();
        idleStatusBanner.setText("התמלול נשמר · הקש להדבקה");
        idleIconsGroup.setVisibility(GONE);
        idleStatusBanner.setVisibility(VISIBLE);
    }

    private void clearPendingScreenOffTranscript() {
        pendingScreenOffTranscript = "";
        idleStatusBanner.setVisibility(GONE);
        idleIconsGroup.setVisibility(VISIBLE);
        kbDraftPrefs.edit().remove("pending-screen-off-text").apply();
    }

    private void cancelActiveVoice() {
        if (recording) {
            recording = false;
            screenGuard.stop(resolveImeWindow(), this);
            handler.removeCallbacks(recordingTick);
            capture.cancel();
            voiceMicOrb.setLevel(0f);
        } else if (activeTask != null) {
            activeTask.cancel();
            activeTask = null;
            busy = false;
        }
        updateToolbarVisuals();
    }

    private void toggleRecording() {
        stopBackspaceRepeat();
        dismissStatus();
        if (busy) return;
        if (recording) {
            stopAndTranscribe(false);
            return;
        }
        if (ime.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            showStatus("יש לאשר הרשאת מיקרופון באפליקציית TypeBridge.", true);
            openAppSettings.run();
            return;
        }
        if (!client.hasAuth()) {
            showStatus(BridgeClient.PRIVATE_PREVIEW ? "חברו את גרסת הבדיקה באפליקציה" : "יש להתחבר ל-Google או לסרוק QR באפליקציה.");
            openAppSettings.run();
            return;
        }
        try {
            if (panelMode != PanelMode.KEYS) setPanelMode(PanelMode.KEYS);
            recordingEditor.start(ime.getCurrentInputEditorInfo(), editorUid(), editorGeneration);
            capture.start(ime, client.recordingDestination().scope(), () -> stopAndTranscribe(false));
            inputWarning = "";
            recording = true;
            recordingStarted = SystemClock.elapsedRealtime();
            silence.reset(recordingStarted);
            screenGuard.start(resolveImeWindow(), this);
            updateToolbarVisuals();
            handler.post(recordingTick);
        } catch (InputSignal.Muted muted) {
            showStatus(InputSignal.MUTED, true);
        } catch (Exception err) {
            showStatus("לא ניתן להתחיל הקלטה. בדקו הרשאת מיקרופון.", true);
        }
    }

    private void stopAndTranscribe() {
        stopAndTranscribe(false);
    }

    private void postDictation(DictationTask task, Runnable apply) {
        task.post(() -> {
            long delay = recordingEditor.waitMillis(SystemClock.elapsedRealtime());
            if (delay > 0 && !disposed) {
                // The previous connection can still accept a commit while its view is going away.
                // Recheck cancellation on delivery, including a second quick rotation.
                new android.os.Handler(android.os.Looper.getMainLooper())
                        .postDelayed(() -> postDictation(task, apply), delay);
            } else apply.run();
        });
    }

    private void stopAndTranscribe(boolean fromScreenOffLimit) {
        stopBackspaceRepeat();
        if (!recording) return;
        recording = false;
        screenGuard.stop(resolveImeWindow(), this);
        handler.removeCallbacks(recordingTick);
        voiceMicOrb.setLevel(0f);
        final AudioCapture.Recording audio;
        try {
            audio = capture.stop(silence);
        } catch (Exception err) {
            updateToolbarVisuals();
            if (!capture.warning().isEmpty()) showStatus(capture.warning(), true);
            else showStatus(err instanceof AudioSegments.NoRecordedAudio ? "לא נקלט שמע. נסו שוב" : "ההקלטה קצרה מדי");
            return;
        }


        final String reqId = UUID.randomUUID().toString();
        final String modeStr = new String[]{"dictation", "translate", "polish"}[Math.max(0, Math.min(2, options.getInt("mode", 0)))];
        final String lang = LanguageCatalog.getSpokenLanguage(options);
        final String target = LanguageCatalog.getTargetLanguage(options);
        final String context = options.getString("context", "");
        final JSONArray providers = selectedProviders();

        // Persist the finalized audio recording immediately so zero speech is ever lost even if
        // the process is killed while the screen is off or the network is unreachable.
        String previous = "";
        boolean saved = false;
        try {
            previous = VoicePanel.savePendingDraft(appDraftPrefs, audio, reqId, modeStr, lang, target, context, providers, true);
            saved = true;
        } catch (Exception ignored) { }
        if (audio.interrupted()) {
            updateToolbarVisuals();
            showStatus(saved ? "ההקלטה נקטעה · החלק שהוקלט נשמר באפליקציה"
                    : "ההקלטה נקטעה ולא ניתן לשמור לניסיון חוזר", true);
            return;
        }

        DictationTask task = new DictationTask(ime, appDraftPrefs, audio, previous);
        activeTask = task;
        busy = true;
        processingLabel = "";
        updateToolbarVisuals();
        task.execute(executor, () -> {
            try {
                JSONObject res = client.transcribe(audio, reqId, modeStr, lang, target, context, providers, (done, total) ->
                        task.post(() -> {
                            if (!disposed && busy) voiceStateLabel.setText("translate".equals(modeStr)
                                    ? "תמלול מלא ותרגום…" : "תמלול מלא של ההקלטה…");
                        }));
                String text = res.optString("output", "").trim();
                postDictation(task, () -> {
                    activeTask = null;
                    if ("translate".equals(modeStr) && !res.optBoolean("transformed") && !text.isEmpty()) {
                        VoicePanel.saveCompleted(ime, appDraftPrefs, res.optString("transcript", text), true, audio.file());
                        if (!disposed) {
                            busy = false;
                            updateToolbarVisuals();
                            showStatus("התרגום נכשל. המקור נשמר באפליקציה");
                        }
                        return;
                    }
                    if (disposed) {
                        if (!text.isEmpty()) saveTranscriptToAppDraftAndClipboard(text);
                        CaptureStorage.complete(ime, appDraftPrefs, appDraftPrefs.edit(), audio.file());
                        return;
                    }
                    busy = false;
                    updateToolbarVisuals();
                    if (text.isEmpty()) {
                        showStatus(fromScreenOffLimit ? "ההקלטה נעצרה (5 דק׳ מסך כבוי)" : "לא זוהה דיבור בהקלטה");
                        CaptureStorage.complete(ime, appDraftPrefs, appDraftPrefs.edit(), audio.file());
                        return;
                    }
                    boolean canInsertDirect = ime.isInputViewShown()
                            && recordingEditor.matches(ime.getCurrentInputEditorInfo(), editorUid(), editorGeneration)
                            && !fromScreenOffLimit
                            && ScreenRecordingGuard.isDeviceInteractive(ime)
                            && !ScreenRecordingGuard.isKeyguardLocked(ime)
                            && insertTextSmart(text);
                    if (canInsertDirect) {
                        clearPendingScreenOffTranscript();
                    } else {
                        pendingScreenOffTranscript = pendingScreenOffTranscript.isEmpty()
                                ? text
                                : (pendingScreenOffTranscript + " " + text);
                        kbDraftPrefs.edit().putString("pending-screen-off-text", pendingScreenOffTranscript).apply();
                        saveTranscriptToAppDraftAndClipboard(text);
                        showPendingScreenOffBanner();
                    }
                    try {
                        history.save(new JSONObject()
                            .put("id", reqId)
                            .put("text", text)
                            .put("transcript", res.optString("transcript", text))
                            .put("createdAt", System.currentTimeMillis())
                            .put("delivered", canInsertDirect), false);
                    } catch (Exception ignored) { }
                    CaptureStorage.complete(ime, appDraftPrefs, appDraftPrefs.edit(), audio.file());
                });
            } catch (Exception error) {
                task.post(() -> {
                    activeTask = null;
                    if (disposed) return;
                    busy = false;
                    updateToolbarVisuals();
                    showStatus("התמלול נכשל · ההקלטה נשמרה באפליקציה");
                });
            }
        });
    }

    private void toggleTranslation() {
        int next = options.getInt("mode", 0) == 1 ? 0 : 1;
        options.edit().putInt("mode", next).apply();
        dismissStatus();
        if (panelMode == PanelMode.PICK_TARGET_LANG || panelMode == PanelMode.PICK_SPOKEN_LANG) backFromPanel();
        else if (panelMode == PanelMode.SETTINGS) renderInlineSettings();
        else if (panelMode == PanelMode.ACCESS_GRID) renderAccessPointsGrid();
        updateToolbarVisuals();
    }

    private boolean pinyinEnabled() { return options.getBoolean("kb-pinyin", BridgeClient.PRIVATE_PREVIEW); }

    private void loadPinyin() {
        if (loadingPinyin || PinyinLexicon.loaded()) return;
        loadingPinyin = true;
        // A long transcription or translation must not block the offline dictionary.
        java.util.concurrent.CompletableFuture.runAsync(() -> {
            PinyinLexicon.load(ime.getApplicationContext());
            handler.post(() -> {
                loadingPinyin = false;
                if (!disposed && !pinyin.isEmpty()) renderPinyin();
            });
        });
    }

    private void renderPinyin() {
        candidateRow.removeAllViews();
        updateToolbarVisuals();
        if (pinyin.isEmpty()) return;
        var choices = PinyinLexicon.choices(pinyin);
        if (choices.isEmpty()) {
            TextView hint = new TextView(ime);
            hint.setText(loadingPinyin ? "טוען מילון…" : PinyinLexicon.loaded() ? "להמשיך להקליד" : "המילון לא זמין");
            hint.setTextColor(palette.label);
            hint.setPadding(dp(10), 0, dp(10), 0);
            hint.setGravity(Gravity.CENTER);
            candidateRow.addView(hint, new LayoutParams(-2, dp(40)));
        } else {
            addCandidate(choices.get(0), false);
        }
        addCandidate(new PinyinLexicon.Choice(pinyin, pinyin.length()), true);
        for (int i = 1; i < choices.size(); i++) addCandidate(choices.get(i), false);
        candidates.scrollTo(0, 0);
    }

    private void addCandidate(PinyinLexicon.Choice choice, boolean literal) {
        TextView option = new TextView(ime);
        boolean primary = candidateRow.getChildCount() == 0;
        option.setText(literal ? "ABC · " + choice.word() : choice.word());
        option.setTextSize(literal ? 15 : 21);
        option.setSingleLine();
        option.setGravity(Gravity.CENTER);
        option.setTextColor(primary ? palette.actionKeyFg : palette.label);
        option.setPadding(dp(13), 0, dp(13), 0);
        if (primary) option.setBackground(pillSurface(palette.actionKeyBg, 0, 16));
        option.setOnTouchListener(KeyboardInputView::onCandidateTouch);
        option.setOnClickListener(v -> {
            if (v.getParent() != candidateRow || disposed) return;
            performHaptic();
            choosePinyin(choice);
            if (pinyin.isEmpty()) headerStrip.candidateAccepted();
        });
        candidateRow.addView(option, new LayoutParams(-2, dp(40)));
    }

    // A TextView normally posts its click. Accept on release so a different toolbar
    // action in the same frame reaches the toolbar, not the old candidate strip.
    private static boolean onCandidateTouch(View option, MotionEvent event) {
        boolean inside = event.getX() >= 0 && event.getX() < option.getWidth()
                && event.getY() >= 0 && event.getY() < option.getHeight();
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN -> option.setPressed(inside);
            case MotionEvent.ACTION_MOVE -> {
                if (!inside) option.setPressed(false);
            }
            case MotionEvent.ACTION_UP -> {
                boolean accept = option.isPressed() && inside;
                option.setPressed(false);
                if (accept) option.performClick();
            }
            // The horizontal scroll view sends CANCEL when a swipe takes over.
            default -> option.setPressed(false);
        }
        return true;
    }

    private void choosePinyin(PinyinLexicon.Choice choice) {
        if (choice.consumed() > pinyin.length() || !EditorSelection.allowed(ime.getCurrentInputEditorInfo())) return;
        if (!commitCharacter(choice.word())) return;
        pinyin = pinyin.substring(choice.consumed());
        renderPinyin();
    }

    void cancelPinyin() {
        // Switching layouts is not a selection of the top candidate.
        if (pinyin.isEmpty()) return;
        pinyin = "";
        renderPinyin();
    }

    private boolean finishPinyin() {
        if (pinyin.isEmpty()) return false;
        var choices = PinyinLexicon.choices(pinyin);
        // Space and Enter accept only Chinese. Latin text requires the explicit ABC choice.
        if (!choices.isEmpty()) choosePinyin(choices.get(0));
        return true;
    }

    private void renderAi() {
        inlineBody.removeAllViews();
        TextView title = sectionTitle("כלי AI לטקסט המסומן או לכל השדה");
        title.setPadding(dp(4), 0, dp(4), dp(2));
        inlineBody.addView(title);
        LinearLayout row = null;
        for (int i = 0; i < WritingAction.MENU.length; i++) {
            WritingAction action = WritingAction.MENU[i];
            if (i % 2 == 0) {
                row = new LinearLayout(ime);
                row.setLayoutDirection(LAYOUT_DIRECTION_RTL);
                inlineBody.addView(row, new LayoutParams(-1, dp(42)));
            }
            String label = action == WritingAction.TRANSLATE
                    ? "תרגום ל" + BridgeUi.compactLanguage(LanguageCatalog.getTargetLanguage(options)) : action.label;
            Button b = ui.button(label, action.icon, false);
            b.setTextSize(13);
            b.setTextColor(palette.label);
            b.setMinWidth(0);
            b.setMinHeight(0);
            b.setPadding(dp(7), 0, dp(7), 0);
            b.setCompoundDrawablePadding(dp(5));
            BridgeUi.fitLabel(b, 10, 13);
            b.setBackground(pillSurface(palette.cardBg, palette.cardStroke, 15));
            Drawable icon = ui.materialIcon(action.icon, palette.label);
            icon.setBounds(0, 0, dp(20), dp(20));
            b.setCompoundDrawablesRelative(icon, null, null, null);
            b.setOnClickListener(v -> {
                setPanelMode(PanelMode.KEYS);
                beginEdit(action);
            });
            if (action == WritingAction.TRANSLATE) b.setOnLongClickListener(v -> {
                choosingVoiceTarget = false;
                setPanelMode(PanelMode.PICK_TARGET_LANG);
                return true;
            });
            LayoutParams lp = new LayoutParams(0, dp(38), 1);
            lp.setMargins(dp(3), dp(2), dp(3), dp(2));
            row.addView(b, lp);
        }
        TextView note = sectionTitle("התרגום עם Google פועל במכשיר · עברית וסינית");
        note.setPadding(dp(4), dp(2), dp(4), 0);
        note.setGravity(Gravity.CENTER);
        note.setTextSize(11);
        inlineBody.addView(note);
    }

    private void polishActiveText() { beginEdit(WritingAction.POLISH); }

    private void beginEdit(WritingAction action) {
        if (busy || recording) return;
        var selected = EditorSelection.capture(ime);
        if (selected == null || selected.source().trim().isEmpty()) {
            showStatus("בחרו טקסט או כתבו הודעה בשדה רגיל");
            return;
        }
        if (action != WritingAction.OFFLINE && !client.hasAuth()) {
            showStatus("יש להתחבר באפליקציה");
            return;
        }
        if (action == WritingAction.CUSTOM) {
            commandSource = selected;
            command = "";
            commandLabel.setText("");
            updateToolbarVisuals();
            return;
        }
        runEdit(action, selected, "");
    }

    private void endCommand(boolean submit) {
        EditorSelection selection = commandSource;
        if (selection == null) return;
        if (submit && command.trim().isEmpty()) return;
        String instruction = command;
        command = "";
        commandLabel.setText("");
        commandSource = null;
        updateToolbarVisuals();
        if (submit && selection.equals(EditorSelection.capture(ime))) runEdit(WritingAction.CUSTOM, selection, instruction);
        else if (submit) showStatus("השדה השתנה. ההוראה בוטלה");
    }

    private void runEdit(WritingAction action, EditorSelection selection, String instruction) {
        DictationTask task = new DictationTask();
        activeTask = task;
        busy = true;
        processingLabel = action.label + "…";
        updateToolbarVisuals();
        int generation = editorGeneration;
        String lang = action == WritingAction.TRANSLATE ? "auto" : LanguageCatalog.getSpokenLanguage(options);
        String target = LanguageCatalog.getTargetLanguage(options);
        String context = options.getString("context", "");
        task.execute(executor, () -> {
            try {
                String output = action.execute(client, selection.source(), instruction, lang, target, context);
                task.post(() -> {
                    activeTask = null;
                    if (disposed) return;
                    busy = false;
                    updateToolbarVisuals();
                    if (generation != editorGeneration || !selection.replace(ime, output)) {
                        showStatus("השדה השתנה. הטקסט נשאר כפי שהוא");
                    } else if (selection.source().equals(output)) {
                        showStatus("הטקסט נשאר ללא שינוי");
                    } else {
                        showStatus(action == WritingAction.OFFLINE ? ui.translationBadge(palette.dark) : "הטקסט עודכן");
                    }
                });
            } catch (Exception error) {
                task.post(() -> {
                    activeTask = null;
                    if (disposed) return;
                    busy = false;
                    updateToolbarVisuals();
                    showStatus(action == WritingAction.OFFLINE ? OfflineTranslation.error(error) : "הפעולה נכשלה. המקור נשמר");
                });
            }
        });
    }

    private JSONArray selectedProviders() {
        JSONArray checked = new JSONArray();
        for (String id : new String[]{"elevenlabs", "gemini", "qwen"}) {
            if (client.providerChecked(options, id)) checked.put(id);
        }
        if (checked.length() == 0) checked.put(client.defaultSpeechProvider());
        return checked;
    }

    private void showStatus(CharSequence msg) {
        showStatus(msg, false);
    }

    // Feedback must never replace a toolbar action or move the next tap target.
    private void showStatus(CharSequence msg, boolean warning) {
        dismissStatus();
        if (disposed || !isShown() || getWidth() == 0) return;
        TextView notice = new TextView(ime);
        notice.setText(msg);
        notice.setTypeface(ui.medium);
        notice.setTextSize(13f);
        notice.setTextColor(warning ? Color.WHITE : palette.actionKeyFg);
        notice.setBackground(pillSurface(warning ? InputSignal.RED : palette.actionKeyBg, 0, 16));
        notice.setGravity(Gravity.CENTER);
        notice.setPadding(dp(14), dp(7), dp(14), dp(7));
        notice.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        notice.measure(MeasureSpec.makeMeasureSpec(Math.max(1, getWidth() - dp(16)), MeasureSpec.AT_MOST),
                MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
        int[] loc = new int[2];
        getLocationInWindow(loc);
        statusPopup = new PopupWindow(notice, notice.getMeasuredWidth(), notice.getMeasuredHeight(), false);
        statusPopup.setTouchable(false);
        statusPopup.setInputMethodMode(PopupWindow.INPUT_METHOD_NOT_NEEDED);
        try {
            statusPopup.showAtLocation(this, Gravity.NO_GRAVITY, loc[0] + (getWidth() - notice.getMeasuredWidth()) / 2,
                    loc[1] - notice.getMeasuredHeight() - dp(6));
            handler.postDelayed(dismissNotice, warning ? 3000 : 1600);
        } catch (android.view.WindowManager.BadTokenException detached) {
            dismissStatus();
        }
    }

    void dismissStatus() {
        handler.removeCallbacks(dismissNotice);
        if (statusPopup != null) {
            statusPopup.dismiss();
            statusPopup = null;
        }
    }

    boolean isRecording() {
        return recording;
    }

    boolean hasVoiceWork() {
        return recording || activeTask != null;
    }

    ScreenRecordingGuard screenGuardForTest() {
        return screenGuard;
    }

    String pendingScreenOffTranscriptForTest() {
        return pendingScreenOffTranscript;
    }

    void onHostScreenNonInteractive() {
        dismissKeyPreview();
        dismissQuickPunct();
        if (recording && screenGuard != null) {
            screenGuard.notifyExternalScreenOffObserved();
        }
    }

    void stopAndTranscribeIfRecording() {
        dismissKeyPreview();
        dismissQuickPunct();
        if (recording) {
            stopAndTranscribe(false);
        }
    }

    private void stopAndPersistPendingOnly() {
        dismissKeyPreview();
        dismissQuickPunct();
        if (!recording) return;
        recording = false;
        screenGuard.stop(resolveImeWindow(), this);
        handler.removeCallbacks(recordingTick);
        voiceMicOrb.setLevel(0f);
        try {
            AudioCapture.Recording audio = capture.stop(silence);
            String modeStr = new String[]{"dictation", "translate", "polish"}[Math.max(0, Math.min(2, options.getInt("mode", 0)))];
            VoicePanel.savePendingDraft(
                    appDraftPrefs,
                    audio,
                    UUID.randomUUID().toString(),
                    modeStr,
                    LanguageCatalog.getSpokenLanguage(options),
                    LanguageCatalog.getTargetLanguage(options),
                    options.getString("context", ""),
                    selectedProviders(),
                    true);
        } catch (Exception ignored) {
        }
    }

    @Override protected void onDetachedFromWindow() {
        dismissStatus();
        dismissKeyPreview();
        stopBackspaceRepeat();
        super.onDetachedFromWindow();
    }

    void dispose() {
        disposed = true;
        dismissStatus();
        stopAndPersistPendingOnly();
        handler.removeCallbacksAndMessages(null);
        executor.shutdownNow();
    }

    private Drawable pillSurface(int bgColor, int strokeColor, int radiusDp) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(bgColor);
        shape.setCornerRadius(dp(radiusDp));
        if (strokeColor != 0) {
            shape.setStroke(Math.max(1, dp(0.8f)), strokeColor);
        }
        GradientDrawable mask = new GradientDrawable();
        mask.setColor(Color.BLACK);
        mask.setCornerRadius(dp(radiusDp));
        return new RippleDrawable(ColorStateList.valueOf(palette != null ? palette.ripple : 0x220B57D0), shape, mask);
    }

    private int dp(float v) { return ui.dp(v); }

    // The input method uses a framework theme, not an AppCompat activity theme.
    // AppCompat arrived transitively with the translator and is not the key renderer.
    @android.annotation.SuppressLint("AppCompatCustomView")
    private static final class KeyView extends Button {
        private final Paint hintPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private String hintGlyph = "";

        KeyView(Context context) {
            super(context);
            hintPaint.setTextAlign(Paint.Align.RIGHT);
            hintPaint.setTypeface(Typeface.DEFAULT);
            hintPaint.setTextSize(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 9.5f, context.getResources().getDisplayMetrics()));
        }

        void setHintGlyph(String hint) {
            hintGlyph = hint == null ? "" : hint;
            invalidate();
        }

        void setHintColor(int color) {
            hintPaint.setColor(color);
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (!hintGlyph.isEmpty()) {
                float d = getResources().getDisplayMetrics().density;
                canvas.drawText(hintGlyph, getWidth() - 6f * d, 15.5f * d, hintPaint);
            }
        }
    }

    /**
     * Authentic Gboard Voice Typing circular mic button with live voice-amplitude halo ring.
     */
    private static final class VoiceMicOrb extends View {
        private final Paint haloPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint corePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private int fillColor = BridgeUi.ACCENT;
        private int iconColor = Color.WHITE;
        private float level = 0f;
        private boolean recording = false;
        private boolean busy = false;

        VoiceMicOrb(Context context) {
            super(context);
            haloPaint.setStyle(Paint.Style.FILL);
            corePaint.setStyle(Paint.Style.FILL);
        }

        void configureColors(int fill, int fg, boolean isRec, boolean isBusy) {
            fillColor = fill;
            iconColor = fg;
            recording = isRec;
            busy = isBusy;
            invalidate();
        }

        void setLevel(float v) {
            level = Math.max(0f, Math.min(1f, v));
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float maxR = Math.min(cx, cy);
            if (maxR <= 0f) return;

            float coreR = maxR * 0.72f;
            if (recording) {
                float haloR = coreR + (maxR - coreR) * (0.35f + 0.65f * level);
                haloPaint.setColor(Color.argb(68, (fillColor >> 16) & 0xFF, (fillColor >> 8) & 0xFF, fillColor & 0xFF));
                canvas.drawCircle(cx, cy, haloR, haloPaint);
            }
            corePaint.setColor(fillColor);
            canvas.drawCircle(cx, cy, coreR, corePaint);

            BridgeUi.Icon icon = new BridgeUi.Icon(busy ? "spark" : "mic_filled", iconColor);
            int iconHalf = Math.round(coreR * 0.62f);
            icon.setBounds(Math.round(cx) - iconHalf, Math.round(cy) - iconHalf, Math.round(cx) + iconHalf, Math.round(cy) + iconHalf);
            icon.draw(canvas);
        }
    }
}
