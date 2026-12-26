package app.typebridge;

import android.Manifest;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.*;
import android.content.res.Configuration;
import android.content.ClipboardManager;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Predicate;

@android.annotation.SuppressLint({"ViewConstructor", "SetTextI18n"})
final class VoicePanel extends LinearLayout {
    static final int BACKGROUND = BridgeUi.PAPER;
    static final int MUTED = BridgeUi.MUTED;
    private static final String[][] PROVIDERS = {
        {"elevenlabs", "ElevenLabs Scribe v3", "Scribe v3"},
        {"gemini", "Gemini Transcribe", "Gemini"},
        {"qwen", "Qwen ASR", "Qwen"}
    };
    private final BridgeUi ui;
    private final BridgeClient client;
    private final AudioCapture capture = new AudioCapture();
    private final SilenceTimer silence = new SilenceTimer();
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final SharedPreferences preferences, draft;
    private final TranscriptHistory history;
    private final boolean keyboard;
    private final Runnable requestPermission;
    private final Predicate<String> insert;
    private final TextView connectionStatus, status, draftTitle, wordCount, heroTitle, heroSubtitle;
    private final EditText output;
    private final Button retry, undo, languageButton, modeButton, engineButton, details, newTranscription;
    private final ImageButton copy, ai;
    private final AppTabs tabs;
    private final VoiceActionButton connect, writeByHand;
    private final Space beforeArt, beforeOptions, beforeTabs;
    private PanelSheet connectionDialog, choiceDialog;
    private TextView connectionDetail;
    private final LinearLayout hero, draftHeader, editorTools, sheet, header, cloudBar, draftTools;
    private final DictationChoices choices;
    private final TextView brand, recordingBadge, recordingMode, elapsed;
    private final VoiceActionButton pairButton;
    private final VoiceActionButton record, send, polish;
    private final ImageButton translate;
    private boolean typing;
    // View state only. The editor remains the single source of truth for an unsent draft.
    private boolean draftMinimized;
    private static final String RESTORED_DRAFT = "הטיוטה נשמרה. אפשר להמשיך לערוך או ללטש.";
    private int lastAppearance = -1;
    private final Button signInCloudBtn, targetSwitchBtn, guestDisconnectBtn;
    private final VoiceArt wave;
    private final Map<String, Boolean> availableProviders = new LinkedHashMap<>();
    private final Map<String, CheckBox> settingsProviderBoxes = new LinkedHashMap<>();
    private final List<JSONObject> cloudTargets = new ArrayList<>();
    private boolean recording, busy, checkingConnection, checkingPendingAuth, desktopConnected, programmatic, writing;
    private int cloudIncomingPollTick = 0;
    private volatile boolean disposed;
    private boolean polished, pendingDesktopOutput, pendingAppend;
    enum DraftEdit {
        POLISH("אחרי הליטוש", "ביטול הליטוש"),
        TRANSLATE("התרגום שלך", "ביטול התרגום"),
        AI("אחרי העריכה", "ביטול העריכה");

        final String title, undo;
        DraftEdit(String title, String undo) { this.title = title; this.undo = undo; }
        static DraftEdit stored(String value) {
            if ("TRANSLATE".equals(value)) return TRANSLATE;
            if ("AI".equals(value)) return AI;
            return POLISH;
        }
    }
    private DraftEdit lastDraftEdit = DraftEdit.POLISH;
    private File completedCapture;
    private String desktopId = "", currentDeliveryId = "", manualRequestId = "", manualText = "", sentText = "";
    private String lastPersistedDraftText = "";
    private DraftHandoff handoff;
    private JSONObject modelSettings;
    private ModelOptions modelOptions;
    private boolean loadingModelOptions;
    private LinearLayout modelSection, modelDetail;
    private String beforeRewrite = "", transcript = "", sourceNotes = "", rewriteId = "", rewriteSource = "", rewriteMode = "";
    private String emptyStatus = "";
    private int modeIndex;
    private boolean instant;
    private AudioCapture.Recording pendingAudio;
    private String pendingId, pendingMode, pendingLanguage, pendingTarget, pendingContext, pendingDesktopId;
    private JSONArray pendingProviders;
    private long recordingStarted;
    private Dialog settingsDialog, historyDialog, reviewDialog;
    private ScreenRecordingGuard screenGuard;
    private Window explicitHostWindow;
    private boolean stoppedByScreenOffLimit;

    VoicePanel(Context context, boolean keyboard, Runnable requestPermission, Predicate<String> insert) {
        super(context);
        this.keyboard = keyboard; this.requestPermission = requestPermission; this.insert = insert;
        ui = new BridgeUi(context); client = new BridgeClient(context);
        screenGuard = new ScreenRecordingGuard(context, () -> finishRecording(true));
        preferences = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        draft = context.getSharedPreferences(keyboard ? "keyboard-draft" : "draft", Context.MODE_PRIVATE);
        history = new TranscriptHistory(draft, preferences);
        try { history.migratePrevious(); } catch (org.json.JSONException ignored) { /* Preserve unreadable history and the current draft. */ }
        modeIndex = Math.max(0, Math.min(2, preferences.getInt("mode", 0)));
        // A separate preference migrates existing automatic users to review-first exactly once.
        instant = !keyboard && preferences.getBoolean("instant-after-review-v1", false);
        setClipToPadding(false);
        setOrientation(VERTICAL);
        if (keyboard) setPadding(dp(21), dp(13), dp(21), dp(12));
        else setPadding(dp(20), dp(7), dp(20), dp(3));
        setBackgroundColor(BACKGROUND); setLayoutDirection(LAYOUT_DIRECTION_RTL);
        setFocusableInTouchMode(true);

        header = row();
        // Preserve the English wordmark on the left across device locales.
        header.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        brand = label("TypeBridge", 21, BridgeUi.INK);
        brand.setTypeface(ui.wordmark);
        brand.setTextDirection(TEXT_DIRECTION_LTR);
        brand.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        brand.setLetterSpacing(-.035f);
        BridgeUi.fitLabel(brand, 13, 19);
        brand.setMaxWidth(dp(190));
        header.addView(brand, new LayoutParams(0, dp(48), 1));
        connect = new VoiceActionButton(ui);
        connect.setText("חיבור");
        connect.setContentDescription("חיבור למחשב");
        connect.setOnClickListener(v -> showConnection());
        connect.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        header.addView(connect, new LayoutParams(dp(108), dp(46)));
        if (!keyboard) addView(header, new LayoutParams(-1, dp(61)));

        connectionStatus = label("בודק חיבור למחשב…", 12, BridgeUi.ON_CONTAINER);
        connectionStatus.setTypeface(ui.medium);
        connectionStatus.setGravity(Gravity.CENTER);
        connectionStatus.setOnClickListener(v -> openConnectionSettings());
        connectionStatus.setPadding(dp(8), dp(3), dp(8), dp(5));
        connectionStatus.setMaxLines(2);
        connectionStatus.setEllipsize(TextUtils.TruncateAt.END);
        if (!keyboard) addView(connectionStatus, new LayoutParams(-1, -2));
        connectionStatus.setTextDirection(TEXT_DIRECTION_FIRST_STRONG);

        cloudBar = ui.column();
        cloudBar.setGravity(Gravity.CENTER_HORIZONTAL);
        cloudBar.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        signInCloudBtn = ui.button("התחברות עם Google", null, true);
        signInCloudBtn.setOnClickListener(v -> startGoogleSignInBrowser());
        pairButton = new VoiceActionButton(ui);
        pairButton.setText("סריקת קוד QR");
        pairButton.setOnClickListener(v -> getContext().startActivity(
                new Intent(getContext(), PairActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        targetSwitchBtn = ui.button("יעד הדבקה ⌄", "computer", false);
        targetSwitchBtn.setOnClickListener(v -> chooseCloudTarget());
        guestDisconnectBtn = ui.button("ניתוק אורח", "close", false);
        guestDisconnectBtn.setOnClickListener(v -> disconnectActiveGuest());
        for (Button action : new Button[]{pairButton, signInCloudBtn, targetSwitchBtn, guestDisconnectBtn}) {
            action.setMinHeight(dp(58));
            ui.displayText(action, 18);
            action.setTextDirection(TEXT_DIRECTION_FIRST_STRONG);
            cloudBar.addView(action, spaced(12));
        }

        choices = new DictationChoices(ui);
        languageButton = choices.language;
        modeButton = choices.mode;
        engineButton = choices.engine;
        languageButton.setOnClickListener(v -> chooseLanguage());
        modeButton.setOnClickListener(v -> chooseMode());
        engineButton.setOnClickListener(v -> chooseEngine());
        refreshChoices();

        draftHeader = row();
        draftTitle = label("הטיוטה שלך", keyboard ? 16 : 26, BridgeUi.INK);
        draftTitle.setTypeface(ui.heading);
        draftHeader.addView(draftTitle, weight(-2));
        newTranscription = ui.button("תמלול חדש", "plus", false);
        newTranscription.setTextSize(13);
        newTranscription.setPadding(dp(10), 0, dp(10), 0);
        newTranscription.setOnClickListener(v -> newDraft());
        draftHeader.addView(newTranscription, new LayoutParams(-2, dp(44)));
        LayoutParams heading = new LayoutParams(-1, -2);
        heading.topMargin = dp(8);
        heading.bottomMargin = dp(10);
        addView(draftHeader, heading);
        addView(choices, new LayoutParams(-1, -2));
        beforeArt = new Space(context);
        beforeOptions = new Space(context);
        beforeTabs = new Space(context);
        if (!keyboard) addView(beforeArt, new LayoutParams(-1, 0, 1));

        // The editor owns its scroll. Text length never sets the height of the action area.
        sheet = ui.column();
        addView(sheet, new LayoutParams(-1, dp(220), 1));
        LinearLayout tools = row();
        TextView caption = label("תמלול", 14, BridgeUi.ACCENT);
        caption.setCompoundDrawablesRelative(ui.glyph("waveform", ui.accent(), 20), null, null, null);
        caption.setCompoundDrawablePadding(dp(8));
        tools.addView(caption, weight(-2));
        details = ui.button("מקור ופרטים", "info", false);
        details.setTextSize(12);
        details.setPadding(dp(9), 0, dp(9), 0);
        details.setOnClickListener(v -> showSource());
        tools.addView(details, new LayoutParams(-2, dp(42)));
        copy = ui.iconButton("copy", "העתקת הטקסט");
        copy.setOnClickListener(v -> copyText());
        tools.addView(copy, new LayoutParams(dp(42), dp(42)));
        draftTools = tools;
        sheet.addView(draftTools);
        FrameLayout stage = new FrameLayout(context);
        sheet.addView(stage, new LayoutParams(-1, 0, 1));
        output = ui.field("", 2); output.setContentDescription("טיוטה לעריכה");
        output.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        output.setTextDirection(TEXT_DIRECTION_FIRST_STRONG); output.setGravity(Gravity.TOP | Gravity.START);
        output.setTextSize(18); output.setLineSpacing(dp(6), 1);
        output.setPadding(0, dp(keyboard ? 3 : 12), 0, dp(keyboard ? 3 : 12));
        output.setBackgroundColor(Color.TRANSPARENT);
        output.setSaveEnabled(false); // Private draft storage owns lifecycle restoration.
        output.setOnFocusChangeListener((v, hasFocus) -> {
            if (hasFocus && !programmatic) writing = true;
        });
        stage.addView(output, new FrameLayout.LayoutParams(-1, -1));
        hero = ui.column();
        hero.setGravity(Gravity.CENTER);
        recordingBadge = label("מקליט", 14, 0xFFFF9EAF);
        recordingBadge.setTypeface(ui.medium);
        recordingBadge.setCompoundDrawablesRelative(ui.glyph("wave_circle", 0xFFFF9EAF, 16), null, null, null);
        recordingBadge.setCompoundDrawablePadding(dp(6));
        recordingBadge.setPadding(dp(14), dp(6), dp(14), dp(6));
        recordingBadge.setBackground(ui.surface(0x23FF7C94, 20));
        if (!keyboard) header.addView(recordingBadge, new LayoutParams(-2, -2));
        elapsed = label("00:00", 60, Color.WHITE);
        elapsed.setTypeface(ui.wordmark);
        elapsed.setGravity(Gravity.CENTER);
        elapsed.setTextDirection(TEXT_DIRECTION_LTR);
        elapsed.setMaxLines(1);
        elapsed.setAutoSizeTextTypeUniformWithConfiguration(26, 64, 2, android.util.TypedValue.COMPLEX_UNIT_SP);
        hero.addView(elapsed, new LayoutParams(-1, dp(94)));
        recordingMode = label("", 16, 0xFFBEC7E1);
        recordingMode.setGravity(Gravity.CENTER);
        hero.addView(recordingMode, new LayoutParams(-1, -2));
        wave = new VoiceArt(ui);
        hero.addView(wave, new LayoutParams(-1, 0, 1));
        heroTitle = label("", 34, BridgeUi.INK);
        heroTitle.setTypeface(ui.heading);
        heroTitle.setGravity(Gravity.CENTER);
        hero.addView(heroTitle, new LayoutParams(-1, -2));
        heroSubtitle = label("", 15, BridgeUi.MUTED);
        heroSubtitle.setGravity(Gravity.CENTER);
        heroSubtitle.setPadding(dp(14), dp(4), dp(14), dp(12));
        hero.addView(heroSubtitle, new LayoutParams(-1, -2));
        hero.setOnClickListener(v -> {
            if (keyboard) editByHand();
            else if (!recording && !busy) toggleRecording();
        });
        hero.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        wave.setOnClickListener(v -> {
            if (!keyboard && !recording && !busy) toggleRecording();
            else if (keyboard) editByHand();
        });
        stage.addView(hero, new FrameLayout.LayoutParams(-1, -1));

        editorTools = row();
        wordCount = label("", 12, BridgeUi.MUTED);
        editorTools.addView(wordCount, weight(-2));
        undo = ui.button("ביטול הליטוש", "undo", false);
        undo.setTextSize(12);
        undo.setPadding(dp(6), 0, dp(6), 0);
        undo.setOnClickListener(v -> restoreBeforeRewrite());
        editorTools.addView(undo, new LayoutParams(-2, dp(42)));
        translate = ui.iconButton("translate", "תרגום הטיוטה");
        translate.setOnClickListener(v -> chooseTarget(true));
        editorTools.addView(translate, new LayoutParams(dp(44), dp(44)));
        sheet.addView(editorTools);
        status = label("", 13, BridgeUi.MUTED);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, dp(4), 0, dp(6));
        status.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        addView(status, new LayoutParams(-1, -2));
        if (!keyboard) {
            status.setVisibility(GONE);
            status.addTextChangedListener(new TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
                @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                    status.setVisibility(s.length() == 0 ? GONE : VISIBLE);
                }
                @Override public void afterTextChanged(Editable s) {}
            });
        }
        retry = ui.button("ניסיון חוזר לתמלול", null, false); retry.setVisibility(GONE);
        retry.setOnClickListener(v -> retryRecording()); addView(retry, new LayoutParams(-1, dp(44)));
        LinearLayout actions = row();
        actions.setClipChildren(false);
        polish = new VoiceActionButton(ui);
        polish.setText("ליטוש הניסוח");
        ui.displayText(polish, 14);
        polish.setOnClickListener(v -> rewrite("polish"));
        ai = ui.iconButton("ai", "כלי AI");
        ai.setBackground(ui.surface(BridgeUi.LAVENDER, 26));
        ai.setOnClickListener(v -> chooseWritingAction());
        LayoutParams aiLp = new LayoutParams(dp(50), dp(52));
        aiLp.setMarginEnd(dp(6));
        actions.addView(ai, aiLp);
        record = new VoiceActionButton(ui);
        record.setOnClickListener(v -> toggleRecording());
        actions.addView(polish, weight(52)); LayoutParams rec=weight(52); rec.setMarginStart(dp(8)); actions.addView(record,rec);
        addView(actions);
        writeByHand = new VoiceActionButton(ui);
        writeByHand.setText("כתיבה במקלדת");
        ui.displayText(writeByHand, 17);
        writeByHand.setOnClickListener(v -> editByHand());
        LayoutParams typeSpace = new LayoutParams(-1, dp(48));
        typeSpace.gravity = Gravity.CENTER_HORIZONTAL;
        typeSpace.topMargin = 0;
        if (!keyboard) addView(writeByHand, typeSpace);
        send = new VoiceActionButton(ui);
        send.setOnClickListener(v -> {
            if (insert != null) {
                if (insert.test(text())) { sentText=text(); persistDraft(); archiveAndClear(true, UUID.randomUUID().toString()); render(); }
                else status.setText("השדה אינו זמין. הטיוטה נשמרה.");
            } else sendEditedText();
        });
        LayoutParams sendParams = new LayoutParams(-1,dp(54)); sendParams.topMargin=dp(10); addView(send,sendParams);

        tabs = new AppTabs(ui, AppTabs.Tab.DICTATION, this::showDictation, this::showHistory, this::showSettings);
        if (!keyboard) {
            addView(beforeOptions, new LayoutParams(-1, 0, 1));
            addView(beforeTabs, new LayoutParams(-1, 0, 1));
            LayoutParams bottom = new LayoutParams(-1, -2);
            bottom.setMargins(-dp(20), dp(8), -dp(20), 0);
            addView(tabs, bottom);
        }

        String initialDraftText = draft.getString("text", "");
        lastPersistedDraftText = initialDraftText;
        programmatic=true; output.setText(initialDraftText); programmatic=false;
        beforeRewrite=draft.getString("before",""); transcript=draft.getString("transcript","");
        sourceNotes=draft.getString("notes",""); sentText=draft.getString("sent",""); polished=draft.getBoolean("polished",false);
        lastDraftEdit=DraftEdit.stored(draft.getString("draftEdit",""));
        currentDeliveryId=draft.getString("deliveryId",""); manualText=draft.getString("deliveryText","");
        manualRequestId=draft.getString("manualRequestId","");
        handoff=DraftHandoff.restore(draft,manualRequestId,manualText);
        output.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
            @Override public void onTextChanged(CharSequence s,int start,int before,int count) {
                draftMinimized = false;
                if (!programmatic) { emptyStatus=""; polished=false; manualRequestId=""; rewriteId=""; persistDraft(); render(); }
            }
            @Override public void afterTextChanged(Editable s) {}
        });
        render();
        if(currentDeliveryId.isEmpty() && !text().trim().isEmpty() && text().equals(sentText)) archiveAndClear(true, "legacy-sent-"+UUID.randomUUID());
        if(!text().isEmpty()) status.setText(text().equals(sentText)?"הטקסט כבר הודבק במחשב.":RESTORED_DRAFT);
        restorePendingRecording();
        renderCloudBar();
        handler.post(connectionCheck);
    }

    private String text() { return output.getText().toString(); }
    private LayoutParams weight(int height) { return new LayoutParams(0, height < 0 ? height : dp(height), 1); }
    private String language() { return LanguageCatalog.getSpokenLanguage(preferences); }
    private String target() { return LanguageCatalog.getTargetLanguage(preferences); }
    private String targetLabel() { return BridgeUi.compactLanguage(target()); }
    private String providerLabel(String id) {
        for (String[] provider : PROVIDERS) {
            if (provider[0].equals(id)) {
                return availableProviders.getOrDefault(id, true) ? provider[1] : provider[1] + "  ·  לא מוגדר במחשב";
            }
        }
        return id;
    }
    private String engineSummary() {
        List<String> shorts = new ArrayList<>();
        String singleFull = "";
        for (String[] provider : PROVIDERS) {
            if (providerChecked(provider[0])) {
                shorts.add(provider[2]);
                singleFull = provider[1];
            }
        }
        if (shorts.isEmpty()) return "בחירת מנוע תמלול";
        if (shorts.size() == 1) return "מנוע: " + singleFull;
        return "מנוע: " + shorts.size() + " מנועים (" + String.join(", ", shorts) + ")";
    }
    private void showDictation() {
        if (keyboard || recording || busy || !currentDeliveryId.isEmpty()) return;
        hideKeyboard();
        writing = false;
        draftMinimized = !text().trim().isEmpty();
        render();
        if (getParent() instanceof ScrollView scroll) scroll.post(() -> scroll.scrollTo(0, 0));
    }

    private void editByHand() {
        if (recording || busy || !currentDeliveryId.isEmpty()) return;
        if (draftMinimized) {
            draftMinimized = false;
            render();
            return;
        }
        writing = true;
        render();
        output.requestFocus();
        ((InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE))
                .showSoftInput(output, InputMethodManager.SHOW_IMPLICIT);
    }

    private String writingModeLabel() {
        return modeIndex == 1 ? "תרגום ל" + targetLabel() : modeIndex == 2 ? "תמלול מלוטש" : "תמלול";
    }

    private void refreshChoices() {
        modeIndex = Math.max(0, Math.min(2, preferences.getInt("mode", 0)));
        String mode = writingModeLabel();
        choices.values(BridgeUi.compactLanguage(language()), mode, engineSummary().replace("מנוע: ", ""));
        if (settingsDialog instanceof SettingsSheet sheet && sheet.isShowing()) sheet.refreshValues();
    }

    @Override protected void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        lastAppearance = -1;
        stylePanel(hero.getVisibility() == VISIBLE, !text().trim().isEmpty());
    }

    void refreshKeyboardAppearance() {
        if (keyboard) stylePanel(hero.getVisibility() == VISIBLE, !text().trim().isEmpty());
    }

    private void stylePanel(boolean showHero, boolean hasText) {
        boolean compact = keyboard || !showHero;
        boolean night = keyboard
                ? BridgeUi.resolveGboardPalette(getContext(), preferences.getInt("kb-theme", 2)).dark
                : BridgeUi.nightForApp(getContext());
        int appearance = (night ? 1 : 0) | (recording ? 2 : 0) | (showHero ? 4 : 0) | (hasText ? 8 : 0);
        if (lastAppearance == appearance) return;
        lastAppearance = appearance;
        ui.dark = recording || night;
        if (!keyboard) {
            getContext().setTheme(night ? R.style.TypeBridgeNight : R.style.TypeBridgeDay);
            ui.window(resolveHostWindow(), ui.dark);
        }
        setBackgroundColor(ui.paper());
        brand.setTextColor(ui.ink());
        tabs.style();
        connect.setBackground(ui.outlinedButton(ui.card(), 23));
        connect.withIcon("computer", ui.muted(), 20);
        ui.displayText(connect, 16);
        connectionStatus.setTextColor(ui.muted());
        connectionStatus.setBackground(ui.touchSurface(Color.TRANSPARENT, 14));
        for (Button b : new Button[]{targetSwitchBtn, newTranscription, undo, details, retry}) {
            b.setTextColor(ui.accent());
            b.setBackground(ui.touchSurface(ui.subtle(), 16));
            for (android.graphics.drawable.Drawable d : b.getCompoundDrawables()) {
                if (d != null) d.setTint(ui.accent());
            }
        }
        pairButton.setBackground(ui.primary());
        pairButton.setTextColor(ui.onAccent());
        pairButton.withIcon("qr", ui.onAccent(), 22);
        guestDisconnectBtn.setTextColor(ui.dark ? 0xFFFF9EAF : BridgeUi.CORAL);
        guestDisconnectBtn.setBackground(ui.touchSurface(ui.raised(), 18));
        signInCloudBtn.setBackground(ui.outlinedButton(ui.card(), 18));
        signInCloudBtn.setTextColor(ui.ink());
        choices.style(compact);
        if (!keyboard) {
            // Move the same buttons. Current labels, listeners and enabled state follow the editor.
            if ((indexOfChild(choices) > indexOfChild(sheet)) != showHero) {
                removeView(choices);
                addView(choices, indexOfChild(showHero ? beforeTabs : beforeArt));
            }
            int flex = showHero && !recording ? INVISIBLE : GONE;
            beforeArt.setVisibility(flex);
            beforeOptions.setVisibility(flex);
            beforeTabs.setVisibility(flex);
        }
        boolean landscape = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        LayoutParams sheetParams = (LayoutParams) sheet.getLayoutParams();
        int available = getResources().getConfiguration().screenHeightDp;
        int idleHeight = landscape ? 178 : Math.max(164, Math.min(248, available - 474));
        sheetParams.height = dp(keyboard ? (showHero ? 132 : 174) : recording ? 366 : showHero ? idleHeight : 242);
        sheetParams.weight = keyboard || landscape || (showHero && !recording) ? 0 : 1;
        int bleed = showHero && !keyboard ? -dp(20) : 0;
        sheetParams.setMargins(bleed, showHero ? 0 : dp(10), bleed, showHero ? 0 : dp(10));
        sheet.setLayoutParams(sheetParams);

        sheet.setBackground(showHero ? null : ui.outlinedSurface(ui.card(), ui.line(), 23, .8f));
        int pad = showHero ? 0 : dp(keyboard ? 7 : 14);
        sheet.setPadding(pad, pad / 2, pad, pad / 2);
        sheet.setElevation(0);
        wave.display(recording, night, keyboard);
        recordingBadge.setVisibility(recording && !keyboard ? VISIBLE : GONE);
        connect.setVisibility(recording ? GONE : VISIBLE);
        elapsed.setVisibility(recording && !keyboard ? VISIBLE : GONE);
        recordingMode.setVisibility(recording && !keyboard ? VISIBLE : GONE);
        if (recording) {
            elapsed.setText(LanguageCatalog.formatElapsedSeconds((SystemClock.elapsedRealtime() - recordingStarted) / 1000));
            recordingMode.setText(languageButton.getText() + "   ·   " + modeButton.getText());
        }
        ui.displayText(heroTitle, keyboard ? 20 : recording ? 22 : 25);
        heroTitle.setTextColor(ui.ink());
        heroSubtitle.setTextColor(ui.muted());
        draftTitle.setTextColor(ui.ink());
        wordCount.setTextColor(ui.muted());
        output.setTextColor(ui.ink());
        status.setTextColor(ui.muted());
        styleHeaderButton(copy, "copy");
        styleHeaderButton(translate, "translate");
        TextView caption = (TextView) draftTools.getChildAt(0);
        caption.setTextColor(ui.accent());
        caption.setCompoundDrawablesRelative(ui.glyph("waveform", ui.accent(), 20), null, null, null);
        boolean secondary = hasText && !showHero;
        boolean atRest = !keyboard && showHero && !recording;
        if (atRest) record.prompt();
        else record.style(recording ? "stop" : "mic", secondary, recording, keyboard || secondary);
        if (secondary && !keyboard) ui.displayText(record, 14);
        LayoutParams rec = (LayoutParams) record.getLayoutParams();
        rec.height = dp(atRest ? 48 : secondary || keyboard ? 52 : 58);
        int inset = recording && !keyboard ? Math.max(0, (getResources().getConfiguration().screenWidthDp - 286) / 2) : 0;
        rec.setMarginStart(secondary ? dp(7) : dp(inset));
        rec.setMarginEnd(dp(inset));
        rec.gravity = Gravity.TOP;
        rec.bottomMargin = recording && !keyboard ? dp(36) : 0;
        record.setLayoutParams(rec);
        send.style("send", false, false, keyboard);
        polish.withIcon("spark", ui.accent(), 18);
        polish.setBackground(ui.touchSurface(ui.subtle(), 17));
        ai.setImageDrawable(ui.materialIcon("ai", ui.accent()));
        ai.setBackground(ui.touchSurface(ui.subtle(), 17));
        writeByHand.withIcon("keyboard", ui.accent(), 21);
        writeByHand.setBackground(ui.touchSurface(Color.TRANSPARENT, 20));
    }

    private void styleHeaderButton(ImageButton button, String symbol) {
        button.setImageDrawable(ui.materialIcon(symbol, ui.ink()));
        button.setBackground(ui.touchSurface(ui.card(), 24));
    }

    private void syncChrome() {
        if (keyboard) return;
        header.setVisibility(typing && !recording ? GONE : VISIBLE);
        tabs.setVisibility(typing || recording ? GONE : VISIBLE);
        choices.setVisibility(typing || recording ? GONE : VISIBLE);
        renderCloudBar();
    }

    private void chooseEngine() {
        showSettings(SettingsStart.ENGINES);
    }

    private PanelSheet choicePage(String title) {
        PanelSheet page = new PanelSheet(ui, title, "ביטול");
        choiceDialog = page;
        page.setOnDismissListener(dialog -> {
            if (choiceDialog == page) choiceDialog = null;
        });
        return page;
    }

    private void chooseLanguage() {
        LanguageCatalog.showPickerDialog(
                choicePage("באיזו שפה מדברים?"),
                language(),
                true,
                code -> {
                    LanguageCatalog.setSpokenLanguage(preferences, code);
                    refreshChoices();
                });
    }
    private void chooseMode() {
        PanelSheet page = choicePage("מצב כתיבה");
        LinearLayout body = ui.column();
        page.scroll.addView(body);
        TextView intro = label("מה להכין מההקלטה?", 16, BridgeUi.MUTED);
        intro.setPadding(dp(5), dp(6), dp(5), dp(10));
        body.addView(intro);
        LinearLayout modes = page.choiceCard();
        page.option(modes, "תמלול", "כתיבה של מה שנאמר", "waveform", modeIndex == 0, () -> setMode(0));
        page.option(modes, "ליטוש", "שיפור הניסוח אחרי ההקלטה", "spark", modeIndex == 2, () -> setMode(2));
        page.option(modes, "תרגום", "כתיבה בשפה אחרת", "translate", modeIndex == 1, () -> chooseTarget(false));
        body.addView(modes);
        body.addView(label("אפשר ללטש גם טיוטה שכבר נכתבה.", 14, BridgeUi.MUTED), spaced(18));
        page.show();
    }

    private void setMode(int index) {
        preferences.edit().putInt("mode", index).apply();
        refreshChoices();
    }

    private void chooseTarget(boolean existing) {
        LanguageCatalog.showPickerDialog(
                choicePage(existing ? "תרגום הטיוטה" : "שפת התרגום"),
                target(),
                false,
                code -> {
                    LanguageCatalog.setTargetLanguage(preferences, code);
                    if (!existing) preferences.edit().putInt("mode", 1).apply();
                    refreshChoices();
                    if (existing) rewrite("translate");
                });
    }
    static String draftCount(String text) {
        int words = 0, characters = 0;
        boolean inWord = false, ideographs = false;
        for (int i = 0; i < text.length();) {
            int c = text.codePointAt(i);
            i += Character.charCount(c);
            if (Character.isWhitespace(c) || Character.isSpaceChar(c)) {
                inWord = false;
                continue;
            }
            if (!inWord && Character.isLetterOrDigit(c)) {
                words++;
                inWord = true;
            }
            characters++;
            if (!ideographs && c >= 0x3000) ideographs = Character.isIdeographic(c);
        }
        if (ideographs) return characters == 1 ? "תו אחד" : characters + " תווים";
        return words == 0 ? "" : words == 1 ? "מילה אחת" : words + " מילים";
    }

    private void render() {
        boolean hasText=!text().trim().isEmpty(), sending=!currentDeliveryId.isEmpty();
        boolean locked=busy||recording||sending;
        if (locked || !hasText) draftMinimized = false;
        boolean showHero = draftMinimized || (!hasText && !writing && !output.hasFocus()) || recording;
        int previous = lastAppearance;
        stylePanel(showHero, hasText);
        if (lastAppearance != previous) syncChrome();
        hero.setVisibility(showHero ? VISIBLE : GONE);
        output.setVisibility(showHero ? GONE : VISIBLE);
        draftHeader.setVisibility(showHero ? GONE : VISIBLE);
        draftTools.setVisibility(showHero ? GONE : VISIBLE);
        editorTools.setVisibility(showHero ? GONE : VISIBLE);
        heroTitle.setText(recording ? "מקשיב לך" : busy ? "מכין את המילים…" : "דבר חופשי");
        heroSubtitle.setText(recording ? (preferences.getBoolean("auto-stop-silence", false)
                ? "ההקלטה תיעצר אחרי שתי דקות של שקט"
                : instant && !pendingAppend ? "בסיום ההקלטה הטקסט יישלח להדבקה" : "בסיום ההקלטה הטקסט יופיע בטיוטה")
                : busy ? "עוד רגע הטיוטה תהיה מוכנה"
                : instant ? "הדבקה מיידית פעילה. ההקלטה תישלח בסיום." : "אפשר לערוך את הטיוטה לפני ההדבקה.");
        if (!keyboard) {
            heroTitle.setVisibility(recording || busy ? VISIBLE : GONE);
            heroSubtitle.setVisibility(recording || busy || (instant && !draftMinimized) ? VISIBLE : GONE);
            writeByHand.setText(draftMinimized ? "חזרה לטיוטה" : "כתיבה במקלדת");
            if (RESTORED_DRAFT.contentEquals(status.getText())) status.setVisibility(draftMinimized ? GONE : VISIBLE);
            connect.setEnabled(!locked);
            tabs.home.setEnabled(!locked);
        }
        writeByHand.setVisibility(showHero && !locked ? VISIBLE : GONE);
        translate.setEnabled(hasText && !locked);
        connectionStatus.setEnabled(!locked);
        wave.setClickable(!recording && !busy);
        hero.setClickable(!recording && !busy);
        draftTitle.setText(polished ? lastDraftEdit.title : "הטיוטה שלך");
        undo.setText(lastDraftEdit.undo);
        wordCount.setText(hasText ? draftCount(text()) : "");
        output.setEnabled(!locked);
        ai.setEnabled(hasText && !locked);
        ai.setVisibility(hasText && !showHero ? VISIBLE : GONE);
        ai.setAlpha(ai.isEnabled() ? 1f : .4f);
        polish.setEnabled(hasText&&!locked);
        polish.setVisibility(hasText && !showHero ? VISIBLE : GONE);
        polish.setAlpha(polish.isEnabled()?1:.4f);
        undo.setVisibility(beforeRewrite.isEmpty()?GONE:VISIBLE); undo.setEnabled(!locked);
        details.setEnabled(!locked); copy.setEnabled(hasText&&!locked);
        languageButton.setEnabled(!locked); modeButton.setEnabled(!locked); engineButton.setEnabled(!locked); tabs.settings.setEnabled(!locked);
        newTranscription.setEnabled(!locked); tabs.history.setEnabled(!locked);
        record.setEnabled(!busy&&!sending);
        boolean prompt = !keyboard && showHero && !recording;
        record.setVisibility(prompt && busy ? GONE : VISIBLE);
        record.setContentDescription(draftMinimized ? "הוספת הקלטה לטיוטה"
                : prompt ? "התחלת הקלטה" : recording ? "סיום הקלטה" : null);
        record.setText(draftMinimized ? "הוספת הקלטה לטיוטה"
                : prompt ? "לחיצה להקלטה" : recording ? (keyboard ? "סיום הקלטה" : "סיום ותמלול")
                : hasText && !text().equals(sentText) ? "הוספת הקלטה" : "התחלת הקלטה");
        record.setAlpha(record.isEnabled() ? 1 : .55f);
        send.setVisibility(hasText && !showHero ? VISIBLE : GONE);
        send.setText(text().equals(sentText)&&hasText ? "הטקסט הודבק" : keyboard?"הכנסה לשדה":"הדבקה במחשב");
        send.setEnabled(hasText&&!locked&&!text().equals(sentText)&&(keyboard||desktopConnected));
        send.setAlpha(send.isEnabled()?1:.4f);
        if (!hasText && !recording && !busy) status.setText(emptyStatus);
    }
    private void replaceText(String value) { programmatic=true; output.setText(value); output.setSelection(output.length()); output.clearFocus(); programmatic=false; persistDraft(); render(); }
    private void persistDraft() {
        SharedPreferences.Editor edit = draftEdit();
        if (completedCapture == null) {
            edit.apply();
        } else if (CaptureStorage.complete(getContext(), draft, edit, completedCapture)) {
            completedCapture = null;
        }
    }
    private SharedPreferences.Editor draftEdit() {
        String current = text();
        lastPersistedDraftText = current;
        SharedPreferences.Editor edit=draft.edit().putString("text",current).putString("before",beforeRewrite).putString("transcript",transcript)
            .putString("notes",sourceNotes).putString("sent",sentText).putBoolean("polished",polished).putString("draftEdit",lastDraftEdit.name())
            .putString("deliveryId",currentDeliveryId).putString("deliveryText",manualText).putString("manualRequestId",manualRequestId);
        if(handoff!=null && handoff.id.equals(manualRequestId)) handoff.save(edit);
        else edit.remove("handoffId").remove("handoffTarget").remove("handoffScope").remove("handoffIndex")
                .remove("handoffGeneration").remove("handoffMultipart").remove("handoffLegacyMultipart").remove("handoffAttempted")
                .remove("handoffPartLimit").remove("handoffKnownQueue");
        return edit;
    }
    private void hideKeyboard() { output.clearFocus(); ((InputMethodManager)getContext().getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(getWindowToken(),0); }

    private void toggleRecording() {
        if(busy||!currentDeliveryId.isEmpty()) return;
        if(recording) { finishRecording(); return; }
        if(getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED) { requestPermission.run(); return; }
        if (!client.hasAuth()) {
            status.setText(BridgeClient.PRIVATE_PREVIEW ? "סרקו את קוד החיבור של גרסת הבדיקה." : "יש להתחבר לחשבון Google או לסרוק QR בהגדרות.");
            if (keyboard) showSettings(); else showConnection();
            return;
        }
        if(selectedProviders().length()==0) { status.setText("יש לבחור מנוע תמלול."); chooseEngine(); return; }
        if(instant&&!desktopConnected&&!client.isCloudMode()) { status.setText("אין חיבור למחשב. אפשר לעבור לאישור לפני הדבקה בהגדרות."); return; }
        hideKeyboard();
        try {
            emptyStatus="";
            stoppedByScreenOffLimit=false;
            pendingAppend=!text().trim().isEmpty()&&!text().equals(sentText);
            refreshChoices();
            capture.start(getContext(), client.recordingDestination().scope(), ()->handler.post(()->finishRecording(false)));
            recording=true; recordingStarted=SystemClock.elapsedRealtime(); silence.reset(recordingStarted);
            screenGuard.start(resolveHostWindow(), this);
            status.setText(""); retry.setVisibility(GONE); render(); handler.post(recordingTick);
            prefetchFastTarget();
        } catch(Exception error) { status.setText("לא ניתן להקליט. בדקו את הרשאת המיקרופון."); }
    }
    private final Runnable recordingTick=new Runnable() {
        @Override public void run() {
            if(!recording||disposed) return;
            screenGuard.onRecordingTick();
            if(!recording||disposed) return;
            long now=SystemClock.elapsedRealtime(), seconds=(now-recordingStarted)/1000;
            int amplitude=capture.amplitude();
            if(silence.observe(now,amplitude)&&preferences.getBoolean("auto-stop-silence",false)) { finishRecording(false); return; }
            String liveText = capture.livePreview();
            String time = LanguageCatalog.formatElapsedSeconds(seconds);
            if (!time.contentEquals(elapsed.getText())) elapsed.setText(time);
            status.setText(liveText.isEmpty() ? (keyboard ? time + "  ·  מקליט" : "")
                    : liveText.substring(Math.max(0, liveText.length() - 90)));
            wave.push(amplitude<0?0:Math.min(1f,(float)Math.sqrt(amplitude/32767f))); handler.postDelayed(this,90);
        }
    };
    private void finishRecording() {
        finishRecording(false);
    }
    private void finishRecording(boolean fromScreenOffLimit) {
        if(!recording) return; recording=false;
        stoppedByScreenOffLimit=fromScreenOffLimit;
        screenGuard.stop(resolveHostWindow(), this);
        handler.removeCallbacks(recordingTick);
        try {
            pendingAudio=capture.stop(silence); pendingId=UUID.randomUUID().toString();
            pendingMode=new String[]{"dictation","translate","polish"}[modeIndex]; pendingLanguage=language(); pendingTarget=target();
            pendingContext=preferences.getString("context",""); pendingProviders=selectedProviders();
            // When auto-stopped after 5 minutes of continuous screen-off, always preserve in draft for user review/continuation.
            pendingDesktopOutput=!fromScreenOffLimit&&instant&&!pendingAppend;
            pendingDesktopId=(pendingDesktopOutput&&desktopConnected)?desktopId:"";
            savePendingRecording();
            upload();
        } catch(Exception error) {
            showRecordingStatus(error instanceof AudioSegments.NoRecordedAudio
                    ? ProcessingFailure.describe(error) : "ההקלטה קצרה מדי. אפשר לנסות שוב.");
            render();
        }
    }
    private void retryRecording() {
        if (pendingAudio == null || busy) return;
        if (!client.hasAuth()) { status.setText("יש לבחור חיבור בהגדרות כדי לחדש את התמלול."); return; }
        BridgeClient.RecordingDestination destination = client.recordingDestination();
        if (!destination.scope().equals(pendingAudio.destinationScope())) {
            final AudioCapture.Recording saved = pendingAudio;
            new AlertDialog.Builder(getContext()).setTitle("בחירת יעד להקלטה השמורה")
                .setMessage("היעד המקורי השתנה או אינו ידוע. להמשיך את עיבוד ההקלטה בחיבור הבא?\n\n" + destination.label())
                .setNegativeButton("ביטול", null)
                .setPositiveButton("שליחה ליעד הזה", (dialog, button) -> {
                    if (pendingAudio != saved || busy || !destination.scope().equals(client.recordingDestination().scope())) return;
                    // Preserve completed local parts of legacy recordings after explicit destination selection.
                    if (!saved.destinationScope().isEmpty()) pendingId = UUID.randomUUID().toString();
                    pendingAudio = saved.forDestination(destination.scope());
                    pendingDesktopOutput = false;
                    pendingDesktopId = "";
                    try { savePendingRecording(); }
                    catch (org.json.JSONException error) { status.setText("לא ניתן לשמור את היעד. ההקלטה נשמרה."); return; }
                    retryRecording();
                }).show();
            return;
        }
        JSONArray selected = selectedProviders();
        if (selected.length() == 0) { status.setText("יש לבחור מנוע זמין בהגדרות."); return; }
        if (!selected.toString().equals(pendingProviders.toString())) {
            pendingProviders = selected;
            // A new provider selection is a new operation; keep the old recording and results.
            pendingId = UUID.randomUUID().toString();
            try { savePendingRecording(); }
            catch (org.json.JSONException error) { status.setText("לא ניתן לשמור את בחירת המנועים. ההקלטה נשמרה."); return; }
        }
        upload();
    }
    private void upload() {
        if(pendingAudio==null||busy) return;
        final AudioCapture.Recording completing = pendingAudio;
        emptyStatus="";
        busy=true; retry.setVisibility(GONE); status.setText("מתמלל את ההקלטה…"); render();
        prefetchFastTarget();
        executor.execute(()->{
            try {
                JSONObject result=client.transcribe(completing,pendingId,pendingMode,pendingLanguage,pendingTarget,pendingContext,pendingProviders,
                    (done,total)->{
                        if(disposed)throw new CancellationException("Recording saved for retry");
                        handler.post(()->{ if(!disposed&&busy) status.setText("תמלול מלא של ההקלטה… "+(total==0?100:done*100/total)+"%"); });
                    });
                final String rawOutput = result.optString("output", "");
                if (disposed) {
                    saveCompletedWhileDisposed(draft, rawOutput, pendingAppend, completing.file());
                    return;
                }
                handler.post(()->{
                    if(disposed) {
                        saveCompletedWhileDisposed(draft, rawOutput, pendingAppend, completing.file());
                        return;
                    }
                    completedCapture=completing.file(); pendingAudio=null;
                    boolean pausedScreenOff = stoppedByScreenOffLimit;
                    stoppedByScreenOffLimit = false;
                    if(rawOutput.trim().isEmpty()) {
                        busy=false; persistDraft(); render();
                        showRecordingStatus(text().trim().isEmpty()?"לא זוהה דיבור בהקלטה. אפשר להקליט שוב.":"לא זוהה דיבור בהקלטה. הטיוטה הקיימת נשמרה.");
                        return;
                    }
                    boolean canSendNow=desktopConnected&&!desktopId.isEmpty()&&(pendingDesktopId.isEmpty()||pendingDesktopId.equals(desktopId));
                    boolean hasUnsentExisting=!text().trim().isEmpty()&&!text().equals(sentText);
                    boolean shouldAppend=(pendingAppend&&!text().trim().isEmpty())||hasUnsentExisting;
                    boolean sendComplete=pendingDesktopOutput&&!shouldAppend&&!result.optBoolean("needsReview")&&result.optBoolean("transformed")&&canSendNow;
                    boolean deferredOfflineSend=pendingDesktopOutput&&!shouldAppend&&!canSendNow&&client.isCloudMode();
                    beforeRewrite="";
                    lastDraftEdit = "translate".equals(pendingMode) ? DraftEdit.TRANSLATE : DraftEdit.POLISH;
                    polished = ("polish".equals(pendingMode) || ("translate".equals(pendingMode) && !shouldAppend))
                            && result.optBoolean("transformed");
                    transcript=result.optString("transcript"); sourceNotes=describeResult(result);
                    sentText=""; manualRequestId=""; rewriteId="";
                    String content=(shouldAppend?text().replaceFirst("\\s+$","")+"\n\n":"")+rawOutput;
                    busy=false; replaceText(content);
                    if (pausedScreenOff) {
                        status.setText("ההקלטה נעצרה אחרי 5 דקות של מסך כבוי · הטקסט נשמר ואפשר להמשיך להקליט.");
                    } else if (deferredOfflineSend) {
                        status.setText("התמלול מוכן בטיוטה · המחשב כבוי כרגע, אפשר להעתיק או להדביק כשיחובר.");
                    } else {
                        status.setText(result.optBoolean("needsReview")?"יש מילים לבדיקה. אפשר לערוך לפני ההדבקה.":"הטיוטה מוכנה. אפשר ללטש או להדביק.");
                    }
                    if(!result.optBoolean("transformed")) status.setText("translate".equals(pendingMode)
                            ? "התרגום לא הושלם. תמלול המקור נשמר." : "העיבוד לא הושלם. תמלול המקור נשמר.");
                    if(sendComplete) sendEditedText();
                });
            } catch(Exception error) {
                handler.post(()->{
                    if(disposed) return;
                    busy=false; render(); showRecordingStatus(ProcessingFailure.describe(error));
                    retry.setVisibility(VISIBLE);
                });
            }
        });
    }
    private void showRecordingStatus(String message) {
        if (text().trim().isEmpty()) emptyStatus = message;
        status.setText(message);
    }
    private void saveCompletedWhileDisposed(SharedPreferences targetDraft, String rawOutput, boolean appendPreferred, File source) {
        saveCompleted(getContext(), targetDraft, rawOutput, appendPreferred, source);
    }

    static void saveCompleted(Context context, SharedPreferences targetDraft, String rawOutput, boolean appendPreferred, File source) {
        if (targetDraft == null) return;
        String trimmed = rawOutput == null ? "" : rawOutput.trim();
        SharedPreferences.Editor ed = targetDraft.edit();
        if (!trimmed.isEmpty()) {
            String existing = targetDraft.getString("text", "");
            String sent = targetDraft.getString("sent", "");
            boolean keepExisting = !existing.trim().isEmpty() && (appendPreferred || !existing.equals(sent));
            String next = keepExisting ? (existing.replaceFirst("\\s+$", "") + "\n\n" + rawOutput) : rawOutput;
            ed.putString("text", next).putString("sent", "");
        }
        CaptureStorage.complete(context, targetDraft, ed, source);
    }
    private void prefetchFastTarget() {
        if (!client.isCloudMode() || !desktopConnected || desktopId.isEmpty()) return;
        final String target = desktopId;
        try { executor.execute(() -> client.prefetchDeliveryTarget(target)); }
        catch (RejectedExecutionException ignored) { /* Panel is closing. */ }
    }
    private void savePendingRecording() throws org.json.JSONException {
        savePendingDraft(draft, pendingAudio, pendingId, pendingMode, pendingLanguage, pendingTarget, pendingContext, pendingProviders, pendingAppend);
    }

    static void savePendingDraft(SharedPreferences targetDraft, AudioCapture.Recording audio, String id, String mode, String language, String target, String recContext, JSONArray providers, boolean append) throws org.json.JSONException {
        if (targetDraft == null || audio == null) return;
        JSONObject pending = new JSONObject()
            .put("audio", audio.file().getAbsolutePath())
            .put("destinationScope", audio.destinationScope())
            .put("id", id)
            .put("mode", mode)
            .put("language", language)
            .put("target", target)
            .put("context", recContext != null ? recContext : "")
            .put("providers", providers != null ? providers : new JSONArray())
            .put("append", append)
            .put("capturedMicros", audio.capturedMicros())
            .put("trimMicros", audio.trimMicros());
        synchronized (targetDraft) {
            targetDraft.edit().putString("pendingRecording", pending.toString()).apply();
        }
    }

    @Override public void onWindowFocusChanged(boolean hasWindowFocus) {
        super.onWindowFocusChanged(hasWindowFocus);
        if (hasWindowFocus && !recording && !busy) refreshChoices();
        if (!keyboard && hasWindowFocus && pendingAudio == null && !recording && !busy) {
            restorePendingRecording();
        }
    }
    private void restorePendingRecording() {
        String saved=draft.getString("pendingRecording",""); if(saved.isEmpty()) return;
        try {
            JSONObject pending=new JSONObject(saved); File audio=new File(pending.getString("audio"));
            String path = audio.getCanonicalPath();
            boolean retained = path.startsWith(new File(getContext().getFilesDir(),"recordings").getCanonicalPath()+File.separator);
            boolean legacy = path.startsWith(getContext().getCacheDir().getCanonicalPath()+File.separator);
            if(!audio.isFile()||(!retained&&!legacy)) return;
            long captured = pending.optLong("capturedMicros"), trim = pending.optLong("trimMicros");
            // Without capture timing the trim is only a locator for the old segment cache.
            pendingAudio=new AudioCapture.Recording(audio, captured, trim, pending.optString("destinationScope")); pendingId=pending.getString("id");
            pendingMode=pending.getString("mode"); pendingLanguage=pending.getString("language");
            pendingTarget=pending.getString("target"); pendingContext=pending.optString("context"); pendingProviders=pending.getJSONArray("providers");
            pendingAppend=pending.optBoolean("append");
            // Recovery always requires review, even if immediate insertion was previously enabled.
            pendingDesktopOutput=false; pendingDesktopId=""; retry.setVisibility(VISIBLE);
            showRecordingStatus("יש הקלטה שמורה שטרם הושלמה. אפשר להמשיך את התמלול.");
        } catch(Exception ignored) { status.setText("לא ניתן לפתוח את ההקלטה השמורה. הטיוטה נשמרה."); }
    }
    private String describeResult(JSONObject result) {
        StringBuilder notes=new StringBuilder();
        for(String field:new String[]{"uncertainties","corrections"}) {
            JSONArray values=result.optJSONArray(field);
            if(values!=null) for(int i=0;i<values.length();i++) notes.append("• ").append(values.optString(i)).append("\n");
        }
        JSONArray warnings=result.optJSONArray("warnings");
        if(warnings!=null&&warnings.length()>0) notes.append("חלק ממנועי העיבוד לא היו זמינים.\n");
        return notes.toString();
    }
    private void chooseWritingAction() {
        if (busy || recording || text().trim().isEmpty()) return;
        CharSequence[] labels = new CharSequence[WritingAction.MENU.length];
        for (int i = 0; i < labels.length; i++) {
            WritingAction action = WritingAction.MENU[i];
            labels[i] = action == WritingAction.OFFLINE ? action.label + " · במכשיר" : action.label;
        }
        new AlertDialog.Builder(getContext()).setTitle("כלי AI לטיוטה").setItems(labels, (dialog, index) -> {
            WritingAction action = WritingAction.MENU[index];
            if (action == WritingAction.TRANSLATE) { chooseTarget(true); return; }
            if (action == WritingAction.CUSTOM) {
                EditText field = ui.field("מה לעשות עם הטקסט?", 2);
                field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1200)});
                new AlertDialog.Builder(getContext()).setTitle(action.label).setView(field)
                        .setNegativeButton("ביטול", null)
                        .setPositiveButton("ביצוע", (d, w) -> {
                            String prompt = field.getText().toString().trim();
                            if (!prompt.isEmpty()) editDraft(action, prompt);
                        }).show();
            } else editDraft(action, "");
        }).show();
    }

    private void editDraft(WritingAction action, String instruction) {
        if (busy || recording || text().trim().isEmpty() || !currentDeliveryId.isEmpty()) return;
        String original = text(), lang = language(), dest = target(), context = preferences.getString("context", "");
        busy = true;
        hideKeyboard();
        render();
        status.setText(action.label + "…");
        executor.execute(() -> {
            try {
                String result = action.execute(client, original, instruction, lang, dest, context);
                handler.post(() -> {
                    if (disposed) return;
                    busy = false;
                    if (!original.equals(text())) { render(); status.setText("הטיוטה השתנתה. הפעולה בוטלה"); return; }
                    if (original.equals(result)) {
                        render();
                        status.setText("הטיוטה נשארה ללא שינוי");
                        return;
                    }
                    beforeRewrite = original;
                    polished = true;
                    lastDraftEdit = action == WritingAction.OFFLINE ? DraftEdit.TRANSLATE : DraftEdit.AI;
                    sentText = manualRequestId = rewriteId = sourceNotes = "";
                    replaceText(result);
                    status.setText(action == WritingAction.OFFLINE ? ui.translationBadge(false) : "הטיוטה עודכנה");
                });
            } catch (Exception ex) {
                handler.post(() -> {
                    if (disposed) return;
                    busy = false;
                    render();
                    status.setText(action == WritingAction.OFFLINE ? OfflineTranslation.error(ex) : "הפעולה נכשלה. המקור נשמר");
                });
            }
        });
    }

    private void rewrite(String mode) {
        if(busy||recording||!currentDeliveryId.isEmpty()||text().trim().isEmpty()) return;
        if(text().length()>2000000) { status.setText("הטיוטה ארוכה מדי לעיבוד."); return; }
        hideKeyboard();
        String source=text();
        boolean translating = mode.equals("translate");
        String failure = translating ? "התרגום לא הושלם. הטקסט המקורי נשמר. אפשר לנסות שוב."
                : "הליטוש לא הושלם. הטקסט המקורי נשמר. אפשר לנסות שוב.";
        String options=mode+"|"+language()+"|"+target()+"|"+preferences.getString("context","")+"|"+preferences.getBoolean("fast-chinese", false);
        if(rewriteId.isEmpty()||!source.equals(rewriteSource)||!options.equals(rewriteMode)) {
            rewriteId=UUID.randomUUID().toString(); rewriteSource=source; rewriteMode=options;
        }
        String id=rewriteId, lang=language(), dest=target(), context=preferences.getString("context","");
        busy=true; status.setText(mode.equals("polish")?"מלטש את הניסוח, שומר על המשמעות…":"מתרגם את הטיוטה…"); render();
        executor.execute(()->{
            try {
                JSONObject result=client.rewrite(source,id,mode,mode.equals("translate") ? "auto" : lang,dest,context);
                handler.post(()->{
                    if(disposed) return;
                    String rewritten = result.optString("output", "");
                    if (rewritten.trim().isEmpty() || !result.optBoolean("transformed", true)) {
                        busy = false;
                        render();
                        status.setText(failure);
                        return;
                    }
                    if (!source.equals(text())) {
                        busy=false; render(); status.setText("הטיוטה השתנתה. הפעולה בוטלה"); return;
                    }
                    if (source.equals(rewritten)) {
                        busy = false;
                        rewriteId = "";
                        render();
                        status.setText("הטיוטה נשארה ללא שינוי");
                        return;
                    }
                    lastDraftEdit = translating ? DraftEdit.TRANSLATE : DraftEdit.POLISH;
                    busy=false; beforeRewrite=source; polished=true; sourceNotes=describeResult(result); manualRequestId=""; sentText="";
                    replaceText(rewritten); rewriteId="";
                    String ready = translating ? "התרגום מוכן" : "הניסוח מוכן";
                    status.setText(ready + (result.optBoolean("needsReview") ? ", ויש מילים לבדיקה לפני השליחה." : ". ההדבקה תקרה רק בלחיצה שלך."));
                });
            } catch(Exception error) {
                handler.post(()->{
                    if(disposed) return; busy=false;
                    // Confirmed failures can use a new operation; ambiguous network retries retain the ID.
                    if(Arrays.asList("REWRITE_FAILED","REWRITE_TIMEOUT","JUDGE_NOT_CONFIGURED").contains(error.getMessage())) rewriteId="";
                    render(); status.setText(failure);
                });
            }
        });
    }
    private void restoreBeforeRewrite() {
        if(beforeRewrite.isEmpty()||busy||recording) return;
        String restore=beforeRewrite; beforeRewrite=""; polished=false; sourceNotes=""; sentText=""; rewriteId=""; manualRequestId="";
        replaceText(restore); status.setText("הטיוטה המקורית שוחזרה.");
    }
    private void copyText() {
        if(text().trim().isEmpty()) return;
        ((ClipboardManager)getContext().getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("TypeBridge",text()));
        status.setText("הטקסט הועתק.");
    }
    private void showSource() {
        ReviewSheet review = new ReviewSheet(ui, text(), beforeRewrite.isEmpty() ? transcript : beforeRewrite,
                polished, sourceNotes, this::copyText, beforeRewrite.isEmpty() ? null : this::restoreBeforeRewrite,
                () -> chooseTarget(true), this::newDraft);
        reviewDialog = review;
        if (keyboard && review.getWindow() != null) {
            WindowManager.LayoutParams params = review.getWindow().getAttributes();
            params.type = WindowManager.LayoutParams.TYPE_APPLICATION_ATTACHED_DIALOG;
            params.token = getWindowToken();
            review.getWindow().setAttributes(params);
        }
        review.show();
    }
    private void newDraft() {
        if(busy||recording||!currentDeliveryId.isEmpty()) return;
        confirmDraftReplacement(() -> archiveAndClear(false, UUID.randomUUID().toString()));
    }

    private void confirmDraftReplacement(Runnable replace) {
        if (!history.enabled() && !text().trim().isEmpty()) {
            new AlertDialog.Builder(getContext()).setTitle("להחליף את הטיוטה?")
                .setMessage("שמירת ההיסטוריה כבויה. אם תמשיך, הטיוטה הנוכחית תימחק.")
                .setNegativeButton("שמירת הטיוטה", null)
                .setPositiveButton("החלפת הטיוטה", (dialog, which) -> replace.run()).show();
        } else {
            replace.run();
        }
    }
    private JSONObject historyEntry(String value, boolean delivered, String id) throws org.json.JSONException {
        return new JSONObject().put("id",id).put("text",value).put("before",beforeRewrite).put("transcript",transcript)
            .put("notes",sourceNotes).put("polished",polished).put("draftEdit",lastDraftEdit.name()).put("delivered",delivered).put("createdAt",System.currentTimeMillis());
    }
    private boolean archiveAndClear(boolean delivered, String id) {
        try {
            JSONObject entry=text().trim().isEmpty()?null:historyEntry(text(),delivered,id);
            if(!history.save(entry,true)) throw new IllegalStateException("History write failed");
        } catch(Exception error) { status.setText("לא ניתן לשמור בהיסטוריה. הטקסט נשאר בטיוטה."); return false; }
        hideKeyboard();
        beforeRewrite=""; transcript=""; sourceNotes=""; sentText=""; polished=false; writing=false;
        currentDeliveryId=""; manualText=""; manualRequestId=""; rewriteId=""; rewriteSource=""; rewriteMode="";
        if (pendingAudio == null) {
            pendingId=null; pendingAppend=false; pendingDesktopOutput=false; retry.setVisibility(GONE);
        }
        emptyStatus=delivered?"הטקסט הודבק. מוכנים לתמלול הבא.":"אפשר להתחיל תמלול חדש.";
        replaceText(""); return true;
    }
    private void showSavedAudio() {
        File[] files = CaptureStorage.archive(getContext()).listFiles(file -> file.isFile() && file.getName().endsWith(".m4a"));
        AlertDialog.Builder dialog = new AlertDialog.Builder(getContext()).setTitle("הקלטות שמורות").setNegativeButton("סגירה", null);
        if (files == null || files.length == 0) {
            dialog.setMessage("אין הקלטות שמורות במכשיר הזה.").show();
            return;
        }
        Arrays.sort(files, Comparator.comparingLong(File::lastModified).reversed().thenComparing(File::getName));
        String[] labels = new String[files.length];
        for (int i = 0; i < files.length; i++)
            labels[i] = android.text.format.DateFormat.format("dd/MM/yyyy HH:mm:ss", files[i].lastModified()).toString();
        dialog.setItems(labels, (whichDialog, index) -> {
            android.media.MediaPlayer player = new android.media.MediaPlayer();
            AlertDialog playing = new AlertDialog.Builder(getContext()).setTitle(labels[index])
                .setNegativeButton("סיום האזנה", null).create();
            playing.setOnDismissListener(d -> player.release());
            player.setOnPreparedListener(ready -> { if (playing.isShowing()) ready.start(); });
            player.setOnCompletionListener(done -> playing.dismiss());
            player.setOnErrorListener((failed, what, extra) -> {
                playing.dismiss();
                Toast.makeText(getContext(), "לא ניתן להשמיע את ההקלטה.", Toast.LENGTH_SHORT).show();
                return true;
            });
            try {
                player.setDataSource(files[index].getAbsolutePath());
                playing.show();
                player.prepareAsync();
            } catch (java.io.IOException | IllegalStateException error) {
                if (playing.isShowing()) playing.dismiss(); else player.release();
                Toast.makeText(getContext(), "לא ניתן להשמיע את ההקלטה.", Toast.LENGTH_SHORT).show();
            }
        }).show();
    }

    private void showHistory() {
        if (busy || recording || !currentDeliveryId.isEmpty()) return;
        hideKeyboard();
        HistorySheet page = new HistorySheet(ui, history,
                history.enabled() ? "תמלולים שתסיים יישמרו כאן." : "שמירת ההיסטוריה כבויה. אפשר להפעיל אותה בהגדרות.",
                this::showHistoryEntry);
        historyDialog = page;
        if (!keyboard) page.navigation(AppTabs.Tab.HISTORY, this::showSettings, this::showDictation);
        page.show();
    }
    private void showHistoryEntry(JSONObject entry) {
        TextView text=label(entry.optString("text"),17,BridgeUi.INK); text.setTextIsSelectable(true);
        text.setTextDirection(TEXT_DIRECTION_FIRST_STRONG); text.setPadding(dp(22),dp(16),dp(22),dp(16));
        ScrollView scroll=new ScrollView(getContext()); scroll.addView(text);
        new AlertDialog.Builder(getContext()).setTitle("תמלול מההיסטוריה").setView(scroll).setNegativeButton("חזרה",null)
            .setPositiveButton("פתיחה כטיוטה",(d,w)->confirmDraftReplacement(() -> {
                if(busy||recording||!currentDeliveryId.isEmpty()||!archiveAndClear(false,UUID.randomUUID().toString())) return;
                beforeRewrite=entry.optString("before"); transcript=entry.optString("transcript"); sourceNotes=entry.optString("notes"); polished=entry.optBoolean("polished");
                lastDraftEdit=DraftEdit.stored(entry.optString("draftEdit"));
                replaceText(entry.optString("text")); if(historyDialog!=null) historyDialog.dismiss();
                status.setText("התמלול נפתח כטיוטה. אפשר לערוך או להדביק.");
            })).show();
    }
    private void acceptDelivery(String partId, JSONObject receipt, boolean freshSend) {
        if(handoff==null || !handoff.id.equals(currentDeliveryId) || !partId.equals(handoff.partId())) return;
        String id=handoff.id;
        String state=receipt==null?"":receipt.optString("state");
        if("inserted".equals(state)) {
            if(handoff.hasSuffix()) {
                handoff.confirmPart();
                runDeliveryPart();
                return;
            }
            if(text().equals(manualText)) archiveAndClear(true,"delivery-"+id);
            else {
                try {
                    if(!history.save(historyEntry(manualText,true,"delivery-"+id),false)) throw new IllegalStateException("History write failed");
                    currentDeliveryId=""; manualRequestId=""; manualText=""; persistDraft(); render();
                    status.setText("הטקסט הודבק. הטיוטה הנוכחית נשארה לעריכה.");
                } catch(Exception error) { status.setText("לא ניתן לשמור בהיסטוריה. הטקסט נשאר בטיוטה."); }
            }
            return;
        }
        boolean pending="queued".equals(state) || "claimed".equals(state);
        boolean provenRejection=false;
        if(pending && freshSend) {
            handoff.queuedWithoutAmbiguity=!receipt.optBoolean("unconfirmedFastAttempt");
            draftEdit().commit();
        } else if(!pending) {
            currentDeliveryId="";
            boolean clipboard=receipt!=null && "CLIPBOARD_ONLY".equals(receipt.optString("reason"));
            // A later rejection cannot disprove an earlier ambiguous submission.
            boolean receiverDeclined=handoff.queuedWithoutAmbiguity && "blocked".equals(state) && Arrays.asList(
                    "NO_EDITABLE_INPUT_FIELD","NO_INPUT_FIELD","NO_ACTIVE_EDITOR","UNSUPPORTED_INPUT_FIELD",
                    "DISABLED_INPUT_FIELD","READ_ONLY_INPUT_FIELD","PASSWORD_FIELD","MODIFIER_KEY_HELD",
                    "FOCUS_CHANGED","WINDOW_REJECTED_INPUT","CLIPBOARD_UNAVAILABLE","ACCESSIBILITY_PERMISSION_REQUIRED",
                    "INVALID_TEXT","INVALID_DELIVERY_ID","CONTROL_CHARACTERS","DELIVERY_PAYLOAD_EXPIRED").contains(receipt.optString("reason"));
            provenRejection=(freshSend && ("blocked".equals(state) || "review_required".equals(state)) || receiverDeclined)
                    && !(clipboard && handoff.multipart());
            handoff.queuedWithoutAmbiguity=false;
            if(provenRejection) {
                if(handoff.index==0) manualRequestId="";
                else handoff.retryRejectedSuffix();
            }
            persistDraft();
        }
        render();
        if (handoff.multipart() && !"queued".equals(state) && !"claimed".equals(state)) {
            status.setText("אושרה הדבקה של "+handoff.index+" מתוך "+handoff.parts.size()+" חלקים. הטיוטה המלאה נשמרה. "
                    +(receipt!=null && "CLIPBOARD_ONLY".equals(receipt.optString("reason"))
                        ? "רק החלק הנוכחי הועתק ללוח ביעד." : "יש לבדוק את הטקסט ביעד."));
        } else if(!freshSend && !provenRejection && currentDeliveryId.isEmpty() && !"CLIPBOARD_ONLY".equals(receipt==null?"":receipt.optString("reason"))) {
            status.setText("הטיוטה נשמרה. יש לבדוק את השדה ביעד. לחיצה נוספת תבדוק שוב את האישור.");
        } else {
            status.setText(receipt==null?"החיבור חודש. יש לבדוק את השדה במחשב לפני שליחה חוזרת.":deliveryMessage(receipt));
        }
    }
    private String providerPreference(String id) {
        return client.providerPreference(id);
    }
    private boolean providerChecked(String id) {
        return client.providerChecked(preferences, id);
    }
    private JSONArray checkedProviders() {
        JSONArray checked = new JSONArray();
        for (String[] provider : PROVIDERS) {
            String id = provider[0];
            if (providerChecked(id)) checked.put(id);
        }
        return checked;
    }
    private JSONArray selectedProviders() {
        JSONArray checked = checkedProviders();
        if (checked.length() == 0) return checked;
        JSONArray availableChecked = new JSONArray();
        for (int i = 0; i < checked.length(); i++) {
            String id = checked.optString(i);
            if (availableProviders.getOrDefault(id, true)) availableChecked.put(id);
        }
        return availableChecked.length() > 0 ? availableChecked : checked;
    }
    private final Runnable connectionCheck=new Runnable() {
        @Override public void run() {
            if(disposed) return;
            if(!client.hasAuth()) {
                desktopConnected=false; desktopId="";
                if (modelSettings != null) {
                    modelSettings = null;
                    renderModelOptions();
                }
                cloudTargets.clear();
                connectionStatus.setText(BridgeClient.PRIVATE_PREVIEW ? "בדיקה פרטית · ממתין לקוד חיבור" : "לא מחובר לענן  ·  התחברו עם Google או סרקו QR");
                renderCloudBar();
                render();
            } else if(!checkingConnection) {
                checkingConnection=true;
                String deliveryId=busy || currentDeliveryId.isEmpty() || handoff==null ? "" : handoff.partId();
                boolean canQuery=handoff!=null && !handoff.legacyMultipart && (handoff.scope.isEmpty() || handoff.scope.equals(client.deliveryScope(handoff.target)));
                final boolean shouldPollCloud = ((++cloudIncomingPollTick & 1) == 0)
                        && client.isSignedInCloud() && !recording && !busy && currentDeliveryId.isEmpty()
                        && canReceiveCloudText();
                executor.execute(()->{
                    try {
                        JSONObject state=client.status(), computer=state.optJSONObject("desktop");
                        JSONObject receipt=deliveryId.isEmpty() || !canQuery ? null : client.delivery(deliveryId);
                        JSONObject incomingJob = null;
                        if (shouldPollCloud) {
                            try {
                                JSONObject poll = client.pollCloudIncoming();
                                JSONArray jobs = poll.optJSONArray("jobs");
                                if (jobs != null && jobs.length() > 0) incomingJob = jobs.optJSONObject(0);
                            } catch (Exception ignored) { }
                        }
                        final JSONObject finalJob = incomingJob;
                        handler.post(()->{
                            if(disposed) return;
                            cloudTargets.clear();
                            JSONArray tArr = state.optJSONArray("targets");
                            if (tArr != null) {
                                for (int i = 0; i < tArr.length(); i++) {
                                    JSONObject t = tArr.optJSONObject(i);
                                    if (t != null) cloudTargets.add(t);
                                }
                            }
                            if (client.isCloudMode()) {
                                JSONObject guestObj = state.optJSONObject("guest");
                                JSONObject guestHostObj = state.optJSONObject("guestHost");
                                boolean guestActive = client.hasActiveGuest() && guestObj != null && guestObj.optBoolean("active", false);
                                String chosenName = "";
                                String chosenId = "";
                                boolean chosenConnected = false;
                                String selectedId = client.selectedTargetDeviceId();
                                String selectedOfflineName = "";
                                boolean selectedExistsInTargets = false;
                                if (guestActive && client.useGuestTarget()) {
                                    boolean guestOnline = guestHostObj != null
                                            ? guestHostObj.optBoolean("connected")
                                            : (computer != null && computer.optBoolean("connected"));
                                    if (guestOnline) {
                                        chosenConnected = true;
                                        chosenId = "__guest__";
                                        chosenName = guestHostObj != null
                                                ? guestHostObj.optString("name", client.guestHostName())
                                                : computer.optString("name", client.guestHostName());
                                    }
                                } else if (!selectedId.isEmpty()) {
                                    for (JSONObject t : cloudTargets) {
                                        if (selectedId.equals(t.optString("id"))) {
                                            selectedExistsInTargets = true;
                                            if (t.optBoolean("online")) {
                                                chosenConnected = true;
                                                chosenId = t.optString("id");
                                                chosenName = t.optString("name");
                                            } else {
                                                selectedOfflineName = t.optString("name", "מחשב");
                                            }
                                            break;
                                        }
                                    }
                                }
                                if (!chosenConnected && !(guestActive && client.useGuestTarget()) && !selectedExistsInTargets && computer != null && computer.optBoolean("connected")) {
                                    chosenConnected = true;
                                    chosenId = computer.optString("id");
                                    chosenName = computer.optString("name");
                                }
                                desktopConnected = chosenConnected;
                                desktopId = chosenId;
                                if (desktopConnected) {
                                    connectionStatus.setText("מחובר ל־" + chosenName + "  ·  מוכן להדבקה");
                                } else if (!selectedOfflineName.isEmpty()) {
                                    connectionStatus.setText("יעד: " + selectedOfflineName + " (כבוי)  ·  תמלול פעיל בענן");
                                } else if (guestActive && client.useGuestTarget()) {
                                    connectionStatus.setText("אורח אל " + client.guestHostName() + "  ·  ממתין לחיבור המחשב המארח");
                                } else if (client.isSignedInCloud()) {
                                    connectionStatus.setText("מחובר לענן (" + client.activeAccountEmail() + ")  ·  תמלול פעיל גם כשהמחשב כבוי");
                                } else if (client.hasActiveGuest()) {
                                    connectionStatus.setText("אורח אל " + client.guestHostName() + "  ·  המחשב המארח לא מקוון כרגע");
                                } else {
                                    connectionStatus.setText("השרת זמין  ·  המחשב לא מחובר");
                                }
                            } else {
                                desktopConnected=computer!=null&&computer.optBoolean("connected");
                                desktopId=computer==null?"":computer.optString("id");
                                connectionStatus.setText(client.usingPreview() ? "גרסת הבדיקה מחוברת · תמלול ותרגום זמינים" : desktopConnected?"מחובר ל־"+computer.optString("name")+"  ·  מוכן להדבקה":"השרת זמין  ·  המחשב לא מחובר");
                            }

                            JSONArray providers=state.optJSONArray("providers");
                            if(providers!=null) for(int i=0;i<providers.length();i++) {
                                JSONObject p=providers.optJSONObject(i); if(p!=null) availableProviders.put(p.optString("id"),p.optBoolean("configured"));
                            }
                            JSONObject pkObj = state.optJSONObject("providerKeys");
                            JSONObject msObj = pkObj == null ? null : pkObj.optJSONObject("modelSettings");
                            if (!Objects.equals(String.valueOf(modelSettings), String.valueOf(msObj))) {
                                modelSettings = msObj;
                                renderModelOptions();
                            }
                            if(settingsDialog!=null&&settingsDialog.isShowing()) {
                                for(Map.Entry<String,CheckBox> entry:settingsProviderBoxes.entrySet()) {
                                    entry.getValue().setText(providerLabel(entry.getKey()));
                                }
                            }
                            if(!deliveryId.isEmpty()) {
                                acceptDelivery(deliveryId,receipt,false);
                            }
                            if (finalJob != null) {
                                String jobId = finalJob.optString("id", "");
                                String jobText = finalJob.optString("text", "");
                                String sender = finalJob.optString("senderName", "מכשיר אחר");
                                if (!jobId.isEmpty()) {
                                    IncomingHandoff result = client.receiveCloudJob(finalJob, () -> receiveCloudText(jobText, sender));
                                    executor.execute(() -> {
                                        try { client.ackCloudIncoming(finalJob, result.state, result.reason); } catch (Exception ignored) { }
                                    });
                                }
                            }
                            renderCloudBar();
                            checkingConnection=false; render();
                        });
                    } catch(Exception error) {
                        handler.post(()->{
                            if(disposed)return;
                            desktopConnected=false;
                            if (!client.hasAuth()) {
                                connectionStatus.setText(BridgeClient.PRIVATE_PREVIEW ? "בדיקה פרטית · ממתין לקוד חיבור" : "לא מחובר לענן  ·  התחברו עם Google או סרקו QR");
                            } else if (client.isCloudMode()) {
                                connectionStatus.setText("מחובר לענן (" + (client.isSignedInCloud() ? client.activeAccountEmail() : client.guestHostName()) + ")  ·  בודק קליטה");
                            } else {
                                if (client.usingPreview()) connectionStatus.setText("גרסת הבדיקה אינה זמינה · בדקו את הרשת והקוד");
                                else connectionStatus.setText(R.string.computer_disconnected);
                            }
                            renderCloudBar();
                            checkingConnection=false; render();
                        });
                    }
                });
            }
            handler.postDelayed(this,client.usingPreview() ? 30000 : 1800);
        }
    };
    private boolean canReceiveCloudText() {
        if (keyboard) return getContext() instanceof BridgeKeyboard && ((BridgeKeyboard) getContext()).canReceiveCloudText();
        return hasWindowFocus();
    }

    IncomingHandoff receiveCloudText(String value, String sender) {
        if (!canReceiveCloudText() || recording || busy || !currentDeliveryId.isEmpty() || value.isEmpty()) {
            return IncomingHandoff.BLOCKED;
        }
        if (keyboard) return ((BridgeKeyboard) getContext()).receiveCloudText(value);
        IncomingHandoff result = IncomingHandoff.standbyCopy(value, text -> IncomingHandoff.copy(getContext(), text));
        boolean savedToDraft = text().isEmpty() && draft.getString("text", "").isEmpty() && pendingAudio == null;
        if (savedToDraft) replaceText(value);
        if (result == IncomingHandoff.COPIED) status.setText("התקבל טקסט מ־" + sender + " והועתק ללוח.");
        else if (savedToDraft) status.setText("התקבל טקסט מ־" + sender + " ונשמר בטיוטה.");
        else status.setText("לא ניתן להדביק את הטקסט שהתקבל.");
        return result;
    }

    private String deliveryMessage(JSONObject receipt) {
        if(receipt==null) return "ממתין לאישור מהמחשב…";
        switch(receipt.optString("state")) {
            case "inserted": return "הטקסט הודבק בתיבת הקלט במחשב.";
            case "queued": case "claimed": return "מדביק בתיבת הקלט במחשב…";
            case "review_required": return "יש לבדוק את הטקסט וללחוץ על הדבקה במחשב.";
            case "blocked":
                if ("CLIPBOARD_ONLY".equals(receipt.optString("reason"))) return "הטקסט הועתק ללוח במכשיר היעד. יש להדביק אותו שם.";
                if ("DELIVERY_RELAY_UNAVAILABLE".equals(receipt.optString("reason"))) return "הממסר אינו זמין. הטיוטה נשמרה ואפשר לנסות שוב.";
                return "לחץ בתוך תיבת קלט במחשב ואז נסה שוב.";
            case "uncertain": return "יש לבדוק במחשב אם הטקסט הוכנס לפני שליחה חוזרת.";
            default: return "זמן השליחה פג. לחץ בתיבת הקלט ונסה שוב.";
        }
    }
    private void sendEditedText() {
        if(busy||recording||!currentDeliveryId.isEmpty()||text().trim().isEmpty()||text().equals(sentText)) return;
        if(text().length()>2000000) { status.setText("הטיוטה ארוכה מדי להדבקה."); return; }
        if(!desktopConnected) { status.setText("המחשב אינו מחובר."); return; }
        hideKeyboard();
        String value=text();
        if (manualRequestId.isEmpty() || !value.equals(manualText) || handoff==null) {
            manualRequestId=UUID.randomUUID().toString();
            manualText=value;
            handoff=new DraftHandoff(manualRequestId,desktopId,client.deliveryScope(desktopId),value,
                    client.isCloudMode() ? BridgeClient.PASTE_PART_LIMIT : 0,false);
        }
        currentDeliveryId=manualRequestId;
        runDeliveryPart();
    }

    private void runDeliveryPart() {
        final String partId=handoff.partId();
        if(handoff.legacyMultipart || (!handoff.scope.isEmpty() && !handoff.scope.equals(client.deliveryScope(handoff.target)))) {
            acceptDelivery(partId,null,false);
            return;
        }
        final boolean query=handoff.attempted;
        final String expectedScope=handoff.scope.isEmpty() ? client.deliveryScope(handoff.target) : handoff.scope;
        final String value=handoff.parts.get(handoff.index), target=handoff.target;
        handoff.attempted=true;
        // Persist the exact ID before any network write, including an automatic suffix after a receipt.
        if(!draftEdit().commit()) {
            handoff.attempted=query;
            currentDeliveryId="";
            status.setText("לא ניתן לשמור את מצב השליחה. הטיוטה נשמרה במסך.");
            render();
            return;
        }
        busy=true;
        render();
        executor.execute(()->{
            try {
                JSONObject receipt=query ? client.delivery(partId) : client.sendText(value,partId,target,expectedScope);
                handler.post(()->{
                    if(disposed) return;
                    busy=false;
                    acceptDelivery(partId,receipt,!query);
                    render();
                });
            } catch(Exception error) {
                handler.post(()->{
                    if(disposed) return;
                    busy=false;
                    boolean rejected=!query && error instanceof ProcessingFailure && (((ProcessingFailure)error).beforePaste || Arrays.asList(
                            "DESKTOP_NOT_CONNECTED","DESKTOP_OFFLINE","DESKTOP_QUEUE_FULL","TARGET_DEVICE_NOT_FOUND",
                            "RECIPIENT_UPDATE_REQUIRED","RECIPIENT_KEY_REQUIRED","ENCRYPTED_DELIVERY_REQUIRED",
                            "GUEST_SESSION_EXPIRED","GUEST_SESSION_REVOKED","GUEST_SESSION_NOT_FOUND","UNAUTHORIZED"
                    ).contains(error.getMessage()));
                    JSONObject receipt=null;
                    if(rejected) {
                        try { receipt=new JSONObject().put("state","blocked").put("reason",error.getMessage()); }
                        catch(org.json.JSONException ignored) { /* Unknown outcome retains the attempted part. */ }
                    }
                    acceptDelivery(partId,receipt,rejected);
                    if(rejected && !handoff.multipart()) status.setText(ProcessingFailure.describeDelivery(error));
                    render();
                });
            }
        });
    }
    private Window resolveHostWindow() {
        return explicitHostWindow != null ? explicitHostWindow : ScreenRecordingGuard.findActivityWindow(getContext());
    }
    void setExplicitHostWindow(Window window) {
        explicitHostWindow = window;
        if (recording && screenGuard != null) {
            ScreenRecordingGuard.setKeepScreenAwake(getContext(), resolveHostWindow(), this, true);
        }
    }
    void onHostStop() {
        persistDraft();
        if (recording && screenGuard != null) {
            screenGuard.notifyExternalScreenOffObserved();
        }
    }
    void onHostScreenNonInteractive() {
        persistDraft();
        if (recording && screenGuard != null) {
            screenGuard.notifyExternalScreenOffObserved();
        }
    }
    boolean isRecording() {
        return recording;
    }
    ScreenRecordingGuard screenGuardForTest() {
        return screenGuard;
    }
    void rebuildScreenGuardWithLimitForTest(long limitMs) {
        if (screenGuard != null) {
            screenGuard.stop(resolveHostWindow(), this);
        }
        screenGuard = new ScreenRecordingGuard(getContext(), limitMs, () -> finishRecording(true));
        if (recording) {
            screenGuard.start(resolveHostWindow(), this);
        }
    }
    private void stopAndPersistPendingOnly() {
        if (!recording) return;
        recording = false;
        screenGuard.stop(resolveHostWindow(), this);
        handler.removeCallbacks(recordingTick);
        try {
            pendingAudio = capture.stop(silence);
            pendingId = UUID.randomUUID().toString();
            pendingMode = new String[]{"dictation", "translate", "polish"}[modeIndex];
            pendingLanguage = language();
            pendingTarget = target();
            pendingContext = preferences.getString("context", "");
            pendingProviders = selectedProviders();
            pendingDesktopOutput = false;
            pendingDesktopId = "";
            savePendingRecording();
        } catch (Exception ignored) {
        }
    }
    void stopCapture() {
        persistDraft();
        if(recording) finishRecording(false);
    }
    void dispose() {
        persistDraft();
        stopAndPersistPendingOnly();
        disposed=true;
        if (settingsDialog != null) settingsDialog.dismiss();
        if (historyDialog != null) historyDialog.dismiss();
        if (choiceDialog != null) choiceDialog.dismiss();
        if (connectionDialog != null) connectionDialog.dismiss();
        if (reviewDialog != null) reviewDialog.dismiss();
        executor.shutdown(); handler.removeCallbacksAndMessages(null);
    }
    void setTyping(boolean typing) {
        if (keyboard || this.typing == typing) return;
        this.typing = typing;
        syncChrome();
    }

    void handleAuthIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"typebridge".equals(data.getScheme()) || !"auth".equals(data.getHost())) return;
        intent.setData(null);
        completeCloudOAuth(data);
    }

    void onHostResume() {
        if (disposed) return;
        if (!recording && !busy) refreshChoices();
        syncExternalDraftIfChanged();
        renderCloudBar();
        if (client.hasPendingGoogleSignIn() && !client.isSignedInCloud() && !checkingPendingAuth) {
            checkingPendingAuth = true;
            executor.execute(() -> {
                try {
                    client.completeGoogleSignIn(null);
                    handler.post(() -> {
                        checkingPendingAuth = false;
                        if (disposed) return;
                        renderCloudBar();
                        status.setText("מחובר אל Google בענן TypeBridge!");
                        handler.post(connectionCheck);
                    });
                } catch (Exception ignored) {
                    handler.post(() -> checkingPendingAuth = false);
                }
            });
        }
    }

    private void syncExternalDraftIfChanged() {
        if (recording || busy || !currentDeliveryId.isEmpty()) return;
        String diskText = draft.getString("text", "");
        if (!diskText.equals(lastPersistedDraftText)) {
            lastPersistedDraftText = diskText;
            if (!diskText.isEmpty() && !diskText.equals(text())) {
                sentText = draft.getString("sent", "");
                replaceText(diskText);
                status.setText("הטיוטה עודכנה מההקלטה האחרונה.");
            }
        }
    }

    private void showPreviewConnection() {
        EditText secret = ui.field("קוד חיבור פרטי", 1);
        secret.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        secret.setTextDirection(TEXT_DIRECTION_LTR);
        secret.setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO);
        AlertDialog dialog = new AlertDialog.Builder(getContext()).setTitle("TypeBridge Preview")
                .setMessage("סרקו את קוד ה-QR הפרטי או הדביקו את קוד החיבור. ההיסטוריה של המקלדת הרגילה נשארת בנפרד.")
                .setView(secret).setNegativeButton("ביטול", null)
                .setNeutralButton("סריקת QR", (d, w) -> getContext().startActivity(
                        new Intent(getContext(), PairActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)))
                .setPositiveButton("חיבור", (d, w) -> {
                    String code = secret.getText().toString().trim();
                    secret.setText("");
                    status.setText("בודק את קוד החיבור…");
                    executor.execute(() -> {
                        try {
                            client.connectPreview(code);
                            handler.post(() -> {
                                if (disposed) return;
                                renderCloudBar();
                                status.setText("גרסת הבדיקה מחוברת");
                                handler.removeCallbacks(connectionCheck);
                                handler.post(connectionCheck);
                            });
                        } catch (Exception ex) {
                            handler.post(() -> { if (!disposed) status.setText("החיבור נכשל. בדקו את הרשת ואת תוקף הקוד."); });
                        }
                    });
                }).create();
        dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
    }

    private void openConnectionSettings() {
        if (connectionDialog != null) connectionDialog.dismiss();
        showSettings(SettingsStart.CONNECTION);
    }

    private void showConnection() {
        if (keyboard || recording || busy || connectionDialog != null) return;
        hideKeyboard();
        PanelSheet page = new PanelSheet(ui, "חיבור למחשב", "סגירת החיבור");
        connectionDialog = page;
        LinearLayout body = ui.column();
        body.setGravity(Gravity.CENTER_HORIZONTAL);
        page.scroll.setFillViewport(true);
        page.scroll.addView(body);
        body.addView(new Space(getContext()), new LayoutParams(-1, 0, 1));
        body.addView(VoiceArt.devices(ui), new LayoutParams(-1, dp(210)));
        TextView heading = label("מחברים את המכשירים", 24, BridgeUi.INK);
        heading.setTypeface(ui.heading);
        ui.displayText(heading, 26);
        heading.setGravity(Gravity.CENTER);
        body.addView(heading, spaced(14));
        TextView explanation = label("אפשר להכתיב בטלפון ולהדביק את הטקסט ישירות במחשב.", 16, BridgeUi.MUTED);
        explanation.setGravity(Gravity.CENTER);
        explanation.setPadding(dp(16), 0, dp(16), 0);
        body.addView(explanation, spaced(10));
        connectionDetail = label("", 14, BridgeUi.MUTED);
        connectionDetail.setGravity(Gravity.CENTER);
        connectionDetail.setPadding(dp(14), dp(10), dp(14), dp(10));
        connectionDetail.setBackground(ui.touchSurface(ui.raised(), 18));
        connectionDetail.setOnClickListener(v -> openConnectionSettings());
        body.addView(connectionDetail, spaced(16));
        body.addView(new Space(getContext()), new LayoutParams(-1, 0, 1));
        body.addView(cloudBar);
        Button settings = ui.button("הגדרות חיבור למחשב", null, false);
        settings.setTextColor(ui.accent());
        settings.setBackground(ui.touchSurface(Color.TRANSPARENT, 16));
        settings.setMinimumHeight(dp(48));
        settings.setOnClickListener(v -> openConnectionSettings());
        body.addView(settings, spaced(12));
        page.setOnDismissListener(d -> {
            connectionDetail = null;
            body.removeView(cloudBar);
            connectionDialog = null;
        });
        renderCloudBar();
        page.show();
    }

    private void renderCloudBar() {
        if (keyboard || cloudBar == null) return;
        String label = desktopConnected ? "מחובר" : client.hasActiveGuest() ? "אורח"
                : client.isSignedInCloud() ? "ענן" : "חיבור";
        if (!label.contentEquals(connect.getText())) connect.setText(label);
        connect.setTooltipText(connectionStatus.getText());
        if (Build.VERSION.SDK_INT >= 30) connect.setStateDescription(connectionStatus.getText());
        boolean hasAuth = client.hasAuth();
        connectionStatus.setVisibility(hasAuth && !recording && !typing ? VISIBLE : GONE);
        if (connectionDetail != null) {
            connectionDetail.setVisibility(hasAuth ? VISIBLE : GONE);
            connectionDetail.setText(connectionStatus.getText());
        }
        if (recording || typing) {
            cloudBar.setVisibility(GONE);
            return;
        }
        pairButton.setVisibility(client.hasAuth() || BridgeClient.PRIVATE_PREVIEW ? GONE : VISIBLE);
        if (!client.hasAuth()) {
            cloudBar.setVisibility(VISIBLE);
            if (BridgeClient.PRIVATE_PREVIEW) {
                signInCloudBtn.setText("חיבור ל-TypeBridge Preview");
                signInCloudBtn.setOnClickListener(v -> showPreviewConnection());
            } else {
                signInCloudBtn.setText("התחברות עם Google");
                signInCloudBtn.setOnClickListener(v -> startGoogleSignInBrowser());
            }
            signInCloudBtn.setVisibility(VISIBLE);
            targetSwitchBtn.setVisibility(GONE);
            guestDisconnectBtn.setVisibility(GONE);
            return;
        }
        if (!client.isCloudMode()) {
            if (client.isSignedInCloud() || client.hasActiveGuest()) {
                cloudBar.setVisibility(VISIBLE);
                signInCloudBtn.setText("מעבר לענן האישי (" + (client.isSignedInCloud() ? client.activeAccountEmail() : client.guestHostName()) + ")");
                signInCloudBtn.setOnClickListener(v -> {
                    client.selectDesktop(false);
                    renderCloudBar();
                    handler.post(connectionCheck);
                });
                signInCloudBtn.setVisibility(VISIBLE);
                targetSwitchBtn.setVisibility(GONE);
                guestDisconnectBtn.setVisibility(GONE);
            } else {
                cloudBar.setVisibility(GONE);
            }
            return;
        }
        signInCloudBtn.setOnClickListener(v -> startGoogleSignInBrowser());
        signInCloudBtn.setVisibility(GONE);
        boolean hasGuest = client.hasActiveGuest();
        boolean showTargetBtn = !cloudTargets.isEmpty() || (client.isSignedInCloud() && hasGuest);
        targetSwitchBtn.setVisibility(showTargetBtn ? VISIBLE : GONE);
        if (showTargetBtn) {
            String targetLabel = (hasGuest && client.useGuestTarget())
                    ? "אורח: " + client.guestHostName()
                    : (!client.selectedTargetDeviceId().isEmpty() ? targetNameById(client.selectedTargetDeviceId()) : "אוטומטי");
            targetSwitchBtn.setText("יעד: " + targetLabel + " ⌄");
        }
        guestDisconnectBtn.setVisibility(hasGuest ? VISIBLE : GONE);
        if (hasGuest) {
            guestDisconnectBtn.setText("ניתוק (" + formatGuestTtlLabel(client.guestTtlKind()) + ")");
        }
        cloudBar.setVisibility((showTargetBtn || hasGuest) ? VISIBLE : GONE);
    }

    private String targetNameById(String id) {
        for (JSONObject t : cloudTargets) {
            if (id.equals(t.optString("id"))) return t.optString("name", "מכשיר");
        }
        return "מכשיר";
    }

    private static String formatGuestTtlLabel(String ttl) {
        if ("permanent".equals(ttl)) return "קבוע";
        if ("24h".equals(ttl)) return "24 שעות";
        return "3 שעות";
    }

    private void showDemoSignIn() {
        EditText code = ui.field("קוד גישה להדגמה", 1);
        code.setSingleLine(true);
        code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        code.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        code.setSaveEnabled(false);
        code.setTextDirection(TEXT_DIRECTION_LTR);
        LinearLayout form = ui.column();
        form.addView(code);
        TextView error = label("", 13, BridgeUi.CORAL);
        error.setTextDirection(TEXT_DIRECTION_RTL);
        error.setPadding(dp(12), dp(6), dp(12), 0);
        error.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        error.setVisibility(GONE);
        form.addView(error);
        AlertDialog dialog = new AlertDialog.Builder(getContext())
                .setTitle("כניסה לחשבון הדגמה")
                .setMessage("זהו חשבון משותף לבדיקות. השתמשו בתוכן ובמפתחות בדיקה בלבד.")
                .setView(form).setNegativeButton("ביטול", null).setPositiveButton("כניסה", null).create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String value = code.getText().toString().trim();
            if (!value.matches("[A-Za-z0-9_-]{43}")) {
                error.setText("בדקו את קוד הגישה");
                error.setVisibility(VISIBLE);
                return;
            }
            error.setVisibility(GONE);
            dialog.setCancelable(false);
            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(false);
            view.setEnabled(false);
            executor.execute(() -> {
                try {
                    client.signInDemo(value);
                    handler.post(() -> {
                        if (disposed) return;
                        code.setText("");
                        dialog.dismiss();
                        if (settingsDialog != null) settingsDialog.dismiss();
                        renderCloudBar();
                        refreshChoices();
                        status.setText("חשבון ההדגמה מחובר");
                        handler.post(connectionCheck);
                    });
                } catch (Exception ex) {
                    handler.post(() -> {
                        if (disposed || !dialog.isShowing()) return;
                        dialog.setCancelable(true);
                        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(true);
                        view.setEnabled(true);
                        error.setText("הכניסה נכשלה. בדקו את הקוד ואת החיבור ונסו שוב.");
                        error.setVisibility(VISIBLE);
                    });
                }
            });
        });
    }
    private void startGoogleSignInBrowser() {
        try {
            Uri uri = client.beginGoogleSignIn();
            getContext().startActivity(new Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            status.setText("פתח את Google בדפדפן להשלמת ההתחברות…");
        } catch (Exception ex) {
            status.setText("לא ניתן לפתוח את ההתחברות כרגע.");
        }
    }

    private void completeCloudOAuth(Uri callbackUri) {
        status.setText("משלים חיבור לחשבון Google בענן…");
        executor.execute(() -> {
            try {
                client.completeGoogleSignIn(callbackUri);
                handler.post(() -> {
                    if (disposed) return;
                    if (settingsDialog != null && settingsDialog.isShowing()) settingsDialog.dismiss();
                    renderCloudBar();
                    status.setText("חשבון Google חובר בענן! המכשירים שלך מסונכרנים.");
                    handler.post(connectionCheck);
                });
            } catch (Exception ex) {
                handler.post(() -> {
                    if (!disposed) status.setText("ההתחברות בוטלה או פג תוקפה. נסו שוב.");
                });
            }
        });
    }

    private void disconnectActiveGuest() {
        status.setText("מנתק מחשב אורח…");
        executor.execute(() -> {
            client.disconnectGuest();
            handler.post(() -> {
                if (disposed) return;
                renderCloudBar();
                if (settingsDialog != null && settingsDialog.isShowing()) settingsDialog.dismiss();
                status.setText("חיבור האורח נותק.");
                handler.post(connectionCheck);
            });
        });
    }

    private void chooseCloudTarget() {
        List<String> labels = new ArrayList<>();
        List<String> ids = new ArrayList<>();
        if (!cloudTargets.isEmpty()) {
            labels.add("אוטומטי (המחשב הפעיל)");
            ids.add("");
        }
        if (client.hasActiveGuest()) {
            labels.add("מחשב אורח: " + client.guestHostName() + " (" + formatGuestTtlLabel(client.guestTtlKind()) + ")");
            ids.add("__guest__");
        }
        for (JSONObject t : cloudTargets) {
            String name = t.optString("name", "מחשב");
            String kind = "phone".equals(t.optString("kind")) ? "טלפון" : "מחשב";
            String stateTag = t.optBoolean("online") ? "מחובר" : "כבוי";
            labels.add(name + " (" + kind + " · " + stateTag + ")");
            ids.add(t.optString("id"));
        }
        if (labels.isEmpty()) return;
        new AlertDialog.Builder(getContext())
                .setTitle("בחירת יעד להדבקה")
                .setItems(labels.toArray(new String[0]), (d, which) -> {
                    String picked = ids.get(which);
                    if ("__guest__".equals(picked)) {
                        client.setUseGuestTarget(true);
                    } else {
                        client.setSelectedTargetDeviceId(picked);
                    }
                    renderCloudBar();
                    handler.post(connectionCheck);
                }).show();
    }

    private void showStudentKeysDialog() {
        LinearLayout form = ui.column();
        form.setLayoutDirection(LAYOUT_DIRECTION_RTL);
        form.setPadding(dp(20), dp(14), dp(20), dp(8));
        EditText elField = ui.field("ElevenLabs API Key", 1); elField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); elField.setTextDirection(TEXT_DIRECTION_LTR); form.addView(elField);
        EditText gemField = ui.field("Gemini API Key", 1); gemField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); gemField.setTextDirection(TEXT_DIRECTION_LTR); form.addView(gemField);
        EditText qwenField = ui.field("Qwen / DashScope API Key", 1); qwenField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); qwenField.setTextDirection(TEXT_DIRECTION_LTR); form.addView(qwenField);
        EditText oaiField = ui.field("OpenAI API Key", 1); oaiField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); oaiField.setTextDirection(TEXT_DIRECTION_LTR); form.addView(oaiField);
        EditText vgwField = ui.field("Vercel AI Gateway Key", 1); vgwField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); vgwField.setTextDirection(TEXT_DIRECTION_LTR); form.addView(vgwField);
        ScrollView sc = new ScrollView(getContext()); sc.addView(form);
        new AlertDialog.Builder(getContext())
                .setTitle("מפתחות API אישיים בענן")
                .setView(sc)
                .setPositiveButton("שמירה", (d, w) -> {
                    JSONObject body = new JSONObject();
                    try {
                        String el = elField.getText().toString().trim(); if (!el.isEmpty()) body.put("elevenlabs", el);
                        String gem = gemField.getText().toString().trim(); if (!gem.isEmpty()) body.put("gemini", gem);
                        String qw = qwenField.getText().toString().trim(); if (!qw.isEmpty()) body.put("qwen", qw);
                        String oai = oaiField.getText().toString().trim(); if (!oai.isEmpty()) body.put("openai", oai);
                        String vgw = vgwField.getText().toString().trim(); if (!vgw.isEmpty()) body.put("vercelGateway", vgw);
                    } catch (Exception ignored) { }
                    executor.execute(() -> {
                        try {
                            client.saveCloudProviderKeys(body);
                            handler.post(() -> {
                                if (!disposed) status.setText("מפתחות ה-API נשמרו בהצפנה בענן.");
                                handler.post(connectionCheck);
                            });
                        } catch (Exception ex) {
                            handler.post(() -> { if (!disposed) status.setText("שמירת המפתחות נכשלה."); });
                        }
                    });
                })
                .setNegativeButton("ביטול", null)
                .show();
    }
    int dp(int value) { return ui.dp(value); }
    LinearLayout row() { return ui.row(); }
    TextView label(String value,int size,int color) { return ui.text(value,size,color); }
    Button button(String text) { return ui.button(text,null,false); }

    private enum SettingsStart { INDEX, CONNECTION, ENGINES }
    private void showSettings() { showSettings(SettingsStart.INDEX); }

    private void showSettings(SettingsStart start) {
        if (busy || recording || (settingsDialog != null && settingsDialog.isShowing())) return;
        hideKeyboard();
        SettingsSheet pages = new SettingsSheet(ui);
        settingsDialog = pages;
        pages.group("הכתבה וכתיבה");
        pages.link("שפת דיבור", "globe", () -> LanguageCatalog.shortLabel(language()),
                "בחירת שפה זיהוי אוטומטי", this::chooseLanguage);
        pages.link("מצב כתיבה", "text", this::writingModeLabel,
                "תמלול תרגום ליטוש", this::chooseMode);
        LinearLayout providers = pages.page("מנועי תמלול", "layers",
                () -> engineSummary().replace("מנוע: ", ""), "ספקים ElevenLabs Scribe Gemini Qwen השוואה");
        providerSettings(pages, providers);
        if (start == SettingsStart.ENGINES) {
            Button done = ui.button("סיום", null, true);
            done.setMinHeight(dp(52));
            done.setOnClickListener(v -> pages.dismiss());
            providers.addView(done, spaced(22));
            Button all = ui.button("הגדרות מלאות", null, false);
            all.setMinHeight(dp(48));
            all.setBackground(ui.touchSurface(Color.TRANSPARENT, 16));
            all.setTextColor(ui.accent());
            all.setOnClickListener(v -> pages.cancel());
            providers.addView(all, spaced(6));
        }

        LinearLayout models = pages.page("מודל תרגום וליטוש", "spark",
                () -> "רמת חשיבה ומהירות עיבוד", "מאמץ חשיבה בתרגום רמת חשיבה מהירות עיבוד מודל תרגום OpenAI Vercel Gateway");
        modelDetail = ui.column();
        modelDetail.setPadding(0, 0, 0, dp(14));
        models.addView(modelDetail);
        LinearLayout recordingOptions = pages.page("הקלטה והדבקה", "waveform",
                () -> instant && !keyboard ? "הדבקה מיידית פעילה" : "בדיקה לפני הדבקה",
                "עצירה אוטומטית שקט הדבקה מיידית אישור");
        pages.illustration(recordingOptions, R.drawable.tb_settings, "לפני ההדבקה",
                "בחרו אם לבדוק את הטיוטה או להעביר אותה ישירות למחשב.");
        recordingSettings(pages, recordingOptions);
        LinearLayout languages = pages.page("שפות ותרגום", "translate",
                () -> LanguageCatalog.shortLabel(language()) + " · " + targetLabel(),
                "שפת דיבור מצב כתיבה יעד תמלול חי תרגום מהיר עברית סינית");
        languageSettings(pages, languages);
        LinearLayout words = pages.page("מילים ושמות", "book", () -> "מונחים שחשוב לזהות", "מילון הקשר לכתיבה");
        EditText context = writingContext(pages, words);
        pages.setOnDismissListener(d -> {
            preferences.edit().putString("context", context.getText().toString()).apply();
            if (settingsDialog != pages) return;
            settingsDialog = null;
            modelOptions = null;
            settingsProviderBoxes.clear();
            modelSection = null;
            modelDetail = null;
        });
        storageSettings(pages, pages.page("שמירה במכשיר", "note",
                () -> history.enabled() ? "שמירת היסטוריה פעילה" : "שמירת היסטוריה כבויה",
                "שמירת טקסט תמלולים מקומית עותק הקלטות חדשות האזנה"));
        pages.link("היסטוריית תמלולים", "history", () -> "צפייה ופתיחה כטיוטה", "היסטוריה טיוטות", () -> {
            pages.dismiss();
            showHistory();
        });

        pages.group("מכשירים וחשבון");
        LinearLayout connection = pages.page("חיבור למחשב", "computer",
                () -> connectionStatus.getText().toString(), "מכשירים סריקת QR שרת כתובת קוד חיבור מתקדם אורח");
        pages.illustration(connection, R.drawable.tb_devices, "מחברים את המכשירים",
                "סרקו את הקוד שמופיע במחשב כדי לבחור יעד להדבקה.");
        deviceSettings(pages, connection);
        LinearLayout access = pages.page("מקלדת והכתבה צפה", "keyboard",
                () -> "בחירת מקלדת והרשאות", "הרשאת מיקרופון נגישות כפתור צף");
        pages.action(access, "הרשאת מיקרופון", "mic", requestPermission);
        pages.action(access, "הפעלת מקלדת TypeBridge", "keyboard",
                () -> getContext().startActivity(new Intent(android.provider.Settings.ACTION_INPUT_METHOD_SETTINGS)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        pages.action(access, "בחירת מקלדת TypeBridge", "grid",
                () -> ((InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE)).showInputMethodPicker());
        pages.action(access, "הכתבה צפה בכל מקלדת", "wave_circle", this::showAccessibilityDisclosure);
        LinearLayout account = pages.page("חשבון וענן", "cloud",
                () -> client.isSignedInCloud() ? "מחובר" : "כניסה וחיבור מכשירים",
                "Google חשבון הדגמה התנתקות מפתחות אישיים API מודל מהירות פרטיות מחיקה");
        accountSettings(pages, account);
        pages.action(models, "חשבון וענן", "cloud", () -> pages.open("חשבון וענן", account));
        renderModelOptions();

        if (!keyboard) {
            pages.group("תצוגה");
            String[] modes = {"בהיר", "כהה", "לפי המכשיר"};
            int theme = Math.max(0, Math.min(2, preferences.getInt("app-theme", 2)));
            LinearLayout appearance = pages.page("מראה האפליקציה", "contrast", () -> modes[theme],
                    "מצב בהיר כהה תצוגה מערכת ערכת נושא");
            for (int i = 0; i < modes.length; i++) {
                int selected = i;
                Button item = pages.action(appearance, modes[i], new String[]{"sun", "moon", "contrast"}[i], () -> {
                    preferences.edit().putInt("app-theme", selected).apply();
                    pages.dismiss();
                    lastAppearance = -1;
                    stylePanel(hero.getVisibility() == VISIBLE, !text().trim().isEmpty());
                });
                item.setSelected(theme == i);
                if (theme == i) {
                    item.setBackground(ui.touchSurface(ui.subtle(), 16));
                    item.setCompoundDrawablesRelative(item.getCompoundDrawablesRelative()[0], null,
                            ui.glyph("check", ui.accent(), 18), null);
                }
            }
            appearance.addView(label("אפשר לבחור בנפרד את המראה של המקלדת בכלי המקלדת.", 14, BridgeUi.MUTED));
        }
        if (!keyboard) pages.navigation(AppTabs.Tab.SETTINGS, this::showHistory, this::showDictation);
        pages.show();
        if (start == SettingsStart.CONNECTION) pages.open("חיבור למחשב", connection);
        if (start == SettingsStart.ENGINES) pages.open("מנועי תמלול", providers);
    }

    private LayoutParams spaced(int top) {
        LayoutParams p = new LayoutParams(-1, -2);
        p.topMargin = dp(top);
        return p;
    }

    private EditText writingContext(SettingsSheet pages, LinearLayout body) {
        final int limit = 2000;
        TextView hint = label("הוסיפו שמות, מונחים והקשר שיעזרו למנוע התמלול לזהות מילים מיוחדות.", 15, BridgeUi.INK);
        hint.setCompoundDrawablesRelative(ui.glyph("book", ui.accent(), 26), null, null, null);
        hint.setCompoundDrawablePadding(dp(14));
        hint.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        hint.setBackground(ui.surface(ui.subtle(), 18));
        hint.setPadding(dp(18), dp(16), dp(18), dp(16));
        body.addView(hint);
        LinearLayout card = pages.card();
        card.setShowDividers(SHOW_DIVIDER_NONE);
        TextView heading = label("הקשר לכתיבה", 14, BridgeUi.MUTED);
        heading.setPadding(dp(16), dp(16), dp(16), 0);
        card.addView(heading);
        EditText field = ui.field("שמות, מונחים והקשר לכתיבה", 6);
        field.setBackground(null);
        field.setPadding(dp(16), dp(10), dp(16), dp(10));
        field.setText(preferences.getString("context", ""));
        field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(limit)});
        card.addView(field);
        TextView count = label("", 13, BridgeUi.MUTED);
        count.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        count.setPadding(dp(16), 0, dp(16), dp(14));
        String format = "%,d / %,d";
        count.setText(String.format(Locale.US, format, field.length(), limit));
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) {
                count.setText(String.format(Locale.US, format, s.length(), limit));
            }
        });
        card.addView(count);
        body.addView(card, spaced(18));
        Button save = ui.button("שמירה", "check", true);
        save.setMinimumHeight(dp(56));
        save.setOnClickListener(v -> pages.dismiss());
        body.addView(save, spaced(18));
        return field;
    }

    private void recordingSettings(SettingsSheet pages, LinearLayout body) {
        LinearLayout controls = pages.card();
        if (!keyboard) {
            Switch instantSwitch = new Switch(getContext());
            instantSwitch.setText("הדבקה מיידית בסיום ההקלטה");
            pages.styleChoice(instantSwitch, "clipboard");
            instantSwitch.setChecked(instant);
            instantSwitch.setOnCheckedChangeListener((v, checked) -> {
                instant = checked;
                preferences.edit().putBoolean("instant-after-review-v1", checked).apply();
                render();
            });
            controls.addView(instantSwitch);
        }
        Switch silenceStop = new Switch(getContext());
        silenceStop.setText("עצירה אוטומטית אחרי שתי דקות רצופות של שקט");
        pages.styleChoice(silenceStop, "waveform");
        silenceStop.setChecked(preferences.getBoolean("auto-stop-silence", false));
        silenceStop.setOnCheckedChangeListener((v, checked) ->
                preferences.edit().putBoolean("auto-stop-silence", checked).apply());
        controls.addView(silenceStop);
        body.addView(controls);
        if (!keyboard) {
            body.addView(label("כשהדבקה מיידית כבויה, אפשר לערוך וללטש את הטיוטה לפני שליחתה למחשב.",
                    14, BridgeUi.MUTED), spaced(14));
        }
    }

    private void providerSettings(SettingsSheet pages, LinearLayout body) {
        settingsProviderBoxes.clear();
        body.addView(label("אפשר לבחור מנוע אחד או כמה מנועים כדי להשוות בין התוצאות.", 15, BridgeUi.MUTED));
        LinearLayout engines = pages.card();
        for (String[] provider : PROVIDERS) {
            String id = provider[0];
            String icon = switch (id) {
                case "elevenlabs" -> "waveform";
                case "gemini" -> "spark";
                default -> "server";
            };
            CheckBox choice = new CheckBox(getContext());
            choice.setText(providerLabel(id));
            pages.styleChoice(choice, icon);
            choice.setChecked(providerChecked(id));
            choice.setOnCheckedChangeListener((v, checked) -> {
                preferences.edit().putBoolean(providerPreference(id), checked).apply();
                refreshChoices();
            });
            settingsProviderBoxes.put(id, choice);
            engines.addView(choice);
        }
        body.addView(engines, spaced(16));
        TextView note = label("הבחירה נשמרת אוטומטית. מנועים שאינם מוגדרים במחשב מסומנים ברשימה.", 14, BridgeUi.MUTED);
        note.setCompoundDrawablesRelative(ui.glyph("info", ui.muted(), 18), null, null, null);
        note.setCompoundDrawablePadding(dp(8));
        body.addView(note, spaced(16));
    }

    private void languageSettings(SettingsSheet pages, LinearLayout body) {
        LinearLayout options = pages.card();
        pages.option(options, "שפת דיבור", "globe", () -> LanguageCatalog.shortLabel(language()), this::chooseLanguage);
        pages.option(options, "מצב כתיבה", "text", this::writingModeLabel, this::chooseMode);
        pages.option(options, "שפת תרגום", "translate", this::targetLabel, () -> chooseTarget(false));
        body.addView(options);
        addSection(body, "תמלול ותרגום");
        CheckBox streaming = new CheckBox(getContext());
        streaming.setText("תמלול חי עם גיבוי מלא");
        pages.styleChoice(streaming, "waveform");
        streaming.setChecked(preferences.getBoolean("live-first", true));
        streaming.setOnCheckedChangeListener((v, enabled) -> preferences.edit().putBoolean("live-first", enabled).apply());
        LinearLayout streamingCard = pages.card();
        streamingCard.addView(streaming);
        body.addView(streamingCard, spaced(8));
        body.addView(label("עם ElevenLabs בלבד, הקול מוזרם בזמן הדיבור. בדיקת בהירות הטקסט נעזרת ב-Gemini Decision 2 כשהוא מוגדר. בשילוב שפות או בניתוק נעבור לתמלול מלא. כבו לתמלול מלא תמיד.", 13, BridgeUi.MUTED), spaced(8));
        CheckBox fast = new CheckBox(getContext());
        fast.setText("תרגום מהיר לסינית ולעברית · Qwen");
        pages.styleChoice(fast, "translate");
        fast.setChecked(preferences.getBoolean("fast-chinese", false));
        fast.setOnCheckedChangeListener((v, enabled) -> preferences.edit().putBoolean("fast-chinese", enabled).apply());
        LinearLayout fastCard = pages.card();
        fastCard.addView(fast);
        body.addView(fastCard, spaced(8));
        body.addView(label("הטקסט לתרגום יישלח ל-Alibaba Cloud. לתרגום מקומי בחרו בכלי AI אחרי הורדת השפות.", 13, BridgeUi.MUTED), spaced(8));
        Button prepare = button("הורדת עברית וסינית לשימוש ללא רשת");
        prepare.setOnClickListener(v -> {
            prepare.setEnabled(false);
            prepare.setText("מוריד שפות…");
            OfflineTranslation.prepare().addOnCompleteListener(task -> {
                prepare.setEnabled(!task.isSuccessful());
                prepare.setText(task.isSuccessful() ? "עברית וסינית זמינות ללא רשת" : "ההורדה נכשלה · נסו שוב");
            });
        });
        prepare.setMinimumHeight(dp(52));
        body.addView(prepare, spaced(12));
        OfflineTranslation.ready().addOnSuccessListener(yes -> {
            if (yes) { prepare.setText("עברית וסינית זמינות ללא רשת"); prepare.setEnabled(false); }
        });
        TextView attribution = label("", 12, BridgeUi.INK);
        attribution.setText(ui.translationBadge(ui.dark));
        attribution.setGravity(Gravity.CENTER);
        body.addView(attribution);
    }

    private void storageSettings(SettingsSheet pages, LinearLayout body) {
        LinearLayout controls = pages.card();
        CheckBox retainText = new CheckBox(getContext());
        retainText.setText("שמירת היסטוריית תמלולים במכשיר הזה");
        pages.styleChoice(retainText, "history");
        retainText.setChecked(history.enabled());
        retainText.setOnCheckedChangeListener((button, enabled) ->
            preferences.edit().putBoolean(TranscriptHistory.RETAIN_TEXT, enabled).apply());
        controls.addView(retainText);
        CheckBox keepAudio = new CheckBox(getContext());
        keepAudio.setText("שמירת עותק מקומי של הקלטות חדשות");
        pages.styleChoice(keepAudio, "mic");
        keepAudio.setChecked(preferences.getBoolean(CaptureStorage.KEEP_AUDIO, false));
        keepAudio.setOnCheckedChangeListener((button, enabled) ->
            preferences.edit().putBoolean(CaptureStorage.KEEP_AUDIO, enabled).apply());
        controls.addView(keepAudio);
        body.addView(controls);
        addSection(body, "הקלטות ותמלולים");
        pages.action(body, "האזנה להקלטות שנשמרו", "waveform", this::showSavedAudio);
        pages.action(body, "היסטוריית תמלולים", "history", () -> {
            pages.dismiss();
            showHistory();
        });
    }

    private void deviceSettings(SettingsSheet pages, LinearLayout body) {
        if ((client.hasEncryptedDesktop() || client.hasManualServer()) && (client.isSignedInCloud() || client.hasActiveGuest())) {
            Switch privateDesktop = new Switch(getContext());
            privateDesktop.setText(client.hasEncryptedDesktop() ? "עיבוד והדבקה במחשב המצומד בהצפנה מקצה לקצה" : "עיבוד והדבקה בשרת שהוגדר ידנית");
            pages.styleChoice(privateDesktop, "computer");
            privateDesktop.setChecked(client.destination() != BridgeClient.Destination.CLOUD);
            privateDesktop.setOnCheckedChangeListener((button, selected) -> {
                client.selectDesktop(selected);
                renderCloudBar();
            });
            LinearLayout destination = pages.card();
            destination.addView(privateDesktop);
            body.addView(destination);
            body.addView(label("כשהאפשרות כבויה, ההכתבה והטקסט נשלחים לעיבוד בענן TypeBridge.", 13, BridgeUi.MUTED), spaced(8));
        }
        Button scan = ui.button("סריקת QR וחיבור ללא כבל", "qr", true);
        scan.setMinimumHeight(dp(56));
        body.addView(scan, spaced(body.getChildCount() > 1 ? 14 : 0));
        scan.setOnClickListener(v->getContext().startActivity(new Intent(getContext(),PairActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        if (client.hasActiveGuest()) {
            Button discGuest = ui.button("ניתוק מחיבור אורח (" + client.guestHostName() + ")", null, false);
            discGuest.setTextColor(Color.WHITE);
            discGuest.setBackground(ui.surface(BridgeUi.CORAL, 18));
            LayoutParams dgLp = new LayoutParams(-1, dp(48)); dgLp.topMargin = dp(10);
            body.addView(discGuest, dgLp);
            discGuest.setOnClickListener(v -> disconnectActiveGuest());
        }
        TextView connected = label(connectionStatus.getText().toString(), 14, BridgeUi.MUTED);
        connected.setGravity(Gravity.CENTER);
        body.addView(connected, spaced(12));
        LinearLayout connection = ui.column();
        connection.setVisibility(GONE);
        addSection(body, "שרת פרטי");
        pages.action(body, "פרטי חיבור מתקדמים", "server",
                () -> connection.setVisibility(connection.getVisibility() == GONE ? VISIBLE : GONE));
        body.addView(connection, spaced(6));
        EditText url=ui.field("כתובת השרת",1); url.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI); url.setTextDirection(TEXT_DIRECTION_LTR); url.setText(client.url()); connection.addView(url);
        EditText token=ui.field("קוד חיבור",1); token.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD); token.setTextDirection(TEXT_DIRECTION_LTR); if (!client.usingPreview()) token.setText(client.token()); connection.addView(token, spaced(10));
        Button connect=ui.button("שמירה ובדיקת חיבור", "check", true); connect.setMinimumHeight(dp(52)); connection.addView(connect, spaced(12));
        connect.setOnClickListener(v->{
            try { client.save(url.getText().toString().trim(),token.getText().toString().trim()); connected.setText("החיבור נשמר. בודק את המחשב…"); }
            catch(RuntimeException error) { connected.setText("יש להזין כתובת תקינה וקוד חיבור."); }
        });
    }

    private void accountSettings(SettingsSheet pages, LinearLayout body) {
        if (BridgeClient.PRIVATE_PREVIEW) {
            Button link = button("חיבור לגרסת הבדיקה");
            body.addView(link, new LayoutParams(-1, dp(48)));
            link.setOnClickListener(v -> { settingsDialog.dismiss(); showPreviewConnection(); });
        } else if (client.isSignedInCloud()) {
            body.addView(label(client.isDemoAccount() ? "חשבון הדגמה של TypeBridge" : "מחובר אל Google: " + client.activeAccountEmail() + " (סנכרון אוטומטי)", 14, BridgeUi.ACCENT));
            if (!client.isDemoAccount()) {
                Button studentKeys = ui.button("מפתחות API ו־Vercel Gateway", "key", false);
                LayoutParams skLp = new LayoutParams(-1, dp(48)); skLp.topMargin = dp(8);
                body.addView(studentKeys, skLp);
                studentKeys.setOnClickListener(v -> showStudentKeysDialog());
            }
            if (!client.isDemoAccount()) openModelOptions(body);
            Button googleSignOut = button(client.isDemoAccount() ? "התנתקות מחשבון ההדגמה" : "התנתקות מחשבון Google");
            LayoutParams soLp = new LayoutParams(-1, dp(48)); soLp.topMargin = dp(8);
            body.addView(googleSignOut, soLp);
            googleSignOut.setOnClickListener(v -> {
                settingsDialog.dismiss();
                executor.execute(() -> {
                    client.signOutCloudAccount();
                    handler.post(() -> {
                        if (!disposed) { renderCloudBar(); status.setText("החשבון נותק."); handler.post(connectionCheck); }
                    });
                });
            });
        } else {
            body.addView(label("התחברו עם Google כדי לחבר אוטומטית את כל המכשירים שלכם בענן גם כשהמחשב כבוי.", 13, BridgeUi.MUTED));
            Button googleSignIn = ui.button("התחברות עם Google", "cloud", true);
            googleSignIn.setMinimumHeight(dp(56));
            body.addView(googleSignIn, spaced(16));
            googleSignIn.setOnClickListener(v -> { settingsDialog.dismiss(); startGoogleSignInBrowser(); });
            Button demo = ui.button("כניסה לחשבון הדגמה", "user", false);
            demo.setMinimumHeight(dp(52));
            body.addView(demo, spaced(10));
            demo.setOnClickListener(v -> showDemoSignIn());
        }

        addSection(body, "פרטיות ונתונים");
        pages.action(body, "מדיניות הפרטיות", "info", () -> {
            if (!BridgeClient.PRIVATE_PREVIEW) { openAccountPage("/api/privacy"); return; }
            new AlertDialog.Builder(getContext()).setTitle("פרטיות בגרסת הבדיקה")
                    .setMessage("תמלול חי שולח שמע ל-ElevenLabs וטקסט לבדיקה ב-Gemini. במקרה הצורך ההקלטה המלאה נשלחת לתמלול. עריכה ותרגום רגיל משתמשים ב-OpenAI. תרגום מהיר שולח טקסט ל-Qwen. תרגום במכשיר משתמש במודלים מקומיים לאחר הורדה. שרת הבדיקה אינו שומר היסטוריה. הטיוטות וההקלטות נשמרות במכשיר.")
                    .setPositiveButton("סגירה", null).show();
        });
        Button deletion = button("בקשת מחיקת חשבון TypeBridge והנתונים שלו");
        deletion.setTextColor(ui.dark ? 0xFFFFA6BE : BridgeUi.CORAL);
        deletion.setBackground(ui.touchSurface(Color.TRANSPARENT, 16));
        deletion.setMinimumHeight(dp(52));
        if (!BridgeClient.PRIVATE_PREVIEW) body.addView(deletion, spaced(8));
        deletion.setOnClickListener(v -> openAccountPage("/api/account-deletion"));
    }

    private void openAccountPage(String path) {
        Uri origin = Uri.parse(client.cloudUrl());
        if (!"https".equalsIgnoreCase(origin.getScheme()) || origin.getHost() == null || origin.getUserInfo() != null) {
            Toast.makeText(getContext(), "נדרשת כתובת ענן מאובטחת.", Toast.LENGTH_LONG).show();
            return;
        }
        Uri page = origin.buildUpon().path(path).clearQuery().fragment(null).build();
        try {
            getContext().startActivity(new Intent(Intent.ACTION_VIEW, page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException ex) {
            Toast.makeText(getContext(), "יש לפתוח את הקישור בדפדפן: " + page, Toast.LENGTH_LONG).show();
        }
    }

    private void showAccessibilityDisclosure() {
        String message =
            "TypeBridge מבקשת להפעיל את שירות הנגישות של אנדרואיד אך ורק כדי לזהות שדה טקסט פעיל שאינו סיסמה, להציג לידו את כפתור ההכתבה הצף ולהזין לתוכו את הטקסט שהכתבת.\n\n"
            + "האפליקציה אינה קוראת סיסמאות, אינה אוספת תוכן מסך אישי או הקלדות, ואינה שולחת או משתפת מידע משירות הנגישות מחוץ למכשיר.\n\n"
            + "TypeBridge uses the Android AccessibilityService API only to detect an active non-password text field, show the floating dictation button next to it, and insert the text you dictate.\n\n"
            + "TypeBridge does not read passwords, capture keystrokes, or collect, store, or share screen content via AccessibilityService.";
        new AlertDialog.Builder(getContext())
            .setTitle("הרשאת נגישות / Accessibility Disclosure")
            .setMessage(message)
            .setPositiveButton("אני מסכים / Agree", (d, w) ->
                getContext().startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)))
            .setNegativeButton("לא כעת / Not now", null)
            .show();
    }
    private void openModelOptions(LinearLayout body) {
        modelSection = ui.column();
        body.addView(modelSection);
        final Dialog dialog = settingsDialog;
        final String origin = client.cloudUrl();
        loadingModelOptions = true;
        modelOptions = client.cachedModelOptions(origin);
        renderModelOptions();
        executor.execute(() -> {
            ModelOptions fetched = null;
            try {
                fetched = client.fetchModelOptions(origin);
            } catch (Exception unavailable) {
                // Retain the last complete catalog for this cloud server.
            }
            final ModelOptions fresh = fetched;
            handler.post(() -> {
                if (disposed || settingsDialog != dialog || !dialog.isShowing() || !origin.equals(client.cloudUrl())) return;
                loadingModelOptions = false;
                if (fresh != null) modelOptions = fresh;
                renderModelOptions();
            });
        });
    }

    private void renderModelOptions() {
        if (modelDetail == null || !(settingsDialog instanceof SettingsSheet pages)) return;
        boolean signedIn = client.isSignedInCloud() && !client.isDemoAccount();
        boolean connected = signedIn && modelSettings != null && modelSettings.optBoolean("connected");
        String reason = null;
        if (!signedIn) {
            if (client.isDemoAccount()) reason = "בחשבון הדגמה אי אפשר לשנות את הגדרות המודל.";
            else if ("preview".equals(BuildConfig.BUILD_TYPE) && client.cloudUrl().equals("https://preview.invalid"))
                reason = "הגרסה הזאת נועדה לבדיקה מקומית. שינוי ההגדרות דורש חיבור לחשבון ענן עם ספק פעיל.";
            else reason = "כדי לבחור מודל, רמת חשיבה ומהירות יש להתחבר לחשבון ענן עם ספק פעיל.";
        } else if (!connected) {
            reason = modelSettings == null ? "ממתינים להגדרות הספק מהחשבון."
                    : "יש לחבר ספק בחשבון וענן כדי לערוך את ההגדרות.";
        } else if (modelOptions == null) {
            reason = loadingModelOptions ? "טוען אפשרויות מהענן…"
                    : "האפשרויות אינן זמינות. אפשר לפתוח שוב את ההגדרות כדי לנסות שנית.";
        }
        // The account page and shortcut share the same catalog and saved values.
        modelDetail.removeAllViews();
        renderModelCard(pages, modelDetail, reason);
        if (modelSection != null) {
            modelSection.removeAllViews();
            if (connected) {
                addSection(modelSection, "מודל תרגום ומהירות (OpenAI / Vercel Gateway)");
                renderModelCard(pages, modelSection, reason);
            }
        }
    }

    private void renderModelCard(SettingsSheet pages, LinearLayout body, String reason) {
        LinearLayout card = pages.card();
        ModelOptions available = reason == null ? modelOptions : null;
        addModelOption(pages, card, "מודל תרגום וליטוש", "layers", "translationModel",
                available == null ? null : available.models, "המודל לעיבוד הטקסט");
        addModelOption(pages, card, "רמת חשיבה", "spark", "translationEffort",
                available == null ? null : available.efforts, "מאמץ החשיבה של המודל בתרגום");
        addModelOption(pages, card, "מהירות עיבוד", "waveform", "translationSpeed",
                available == null ? null : available.speeds, "עדיפות ומהירות התגובה");
        body.addView(card, spaced(8));
        if (reason != null) {
            TextView note = label(reason, 15, BridgeUi.MUTED);
            note.setPadding(dp(6), dp(14), dp(6), dp(16));
            body.addView(note);
        } else card.setPadding(0, dp(2), 0, dp(2));
    }

    private void addModelOption(SettingsSheet pages, LinearLayout card, String title, String icon,
            String field, Map<String, String> options, String explanation) {
        if (options == null || options.isEmpty()) {
            pages.modelRow(card, title, icon, options == null ? explanation : "אין אפשרויות זמינות", null);
            return;
        }
        String current = modelSettings.optString(field);
        String shown = options.getOrDefault(current, current.isEmpty() ? "בחירה" : current);
        pages.modelRow(card, title, icon, shown, () -> {
            PanelSheet sheet = choicePage(title);
            LinearLayout cardOptions = sheet.choiceCard();
            for (Map.Entry<String, String> entry : options.entrySet()) {
                String value = entry.getKey();
                sheet.option(cardOptions, entry.getValue(), "", icon, current.equals(value),
                        () -> saveModelSetting(field, value));
            }
            sheet.scroll.addView(cardOptions);
            sheet.show();

        });
    }

    private void saveModelSetting(String field, String value) {
        final Dialog dialog = settingsDialog;
        executor.execute(() -> {
            try {
                JSONObject result = client.saveProviderSettings(new JSONObject().put(field, value));
                JSONObject saved = result.getJSONObject("providerKeys").getJSONObject("modelSettings");
                if (!value.equals(saved.optString(field))) throw new org.json.JSONException("Option was not saved");
                handler.post(() -> {
                    if (!disposed && dialog == settingsDialog && dialog.isShowing()) {
                        modelSettings = saved;
                        renderModelOptions();
                        status.setText("הגדרת המודל נשמרה.");
                    }
                });
            } catch (Exception ex) {
                handler.post(() -> {
                    if (!disposed && dialog == settingsDialog && dialog.isShowing())
                        Toast.makeText(getContext(), "שמירת הגדרת המודל נכשלה.", Toast.LENGTH_SHORT).show();
                });
            }
        });
    }

    private void addSection(LinearLayout body,String title) {
        TextView label=label(title,14,BridgeUi.INK); label.setTypeface(ui.medium); label.setPadding(0,dp(24),0,dp(10)); body.addView(label);
    }
}
