package app.typebridge;

import android.Manifest;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.*;
import android.content.res.Configuration;
import android.content.ClipboardManager;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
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
    private final Button record, polish, send, retry, undo, languageButton, modeButton, engineButton, details, newTranscription;
    private final Button cancelVoice;
    private DictationTask activeTask;
    private boolean retrying, appendTake;
    private String inputWarning = "";
    private String temporaryMessage = "";
    private final Runnable clearMessage = this::clearTemporaryMessage;
    private final ImageButton copy, settings, historyButton, ai;
    private final LinearLayout hero, draftHeader, editorTools, sheet, header, choices, cloudBar;
    private final Button signInCloudBtn, targetSwitchBtn, guestDisconnectBtn;
    private final BridgeUi.Wave wave;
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
    private LinearLayout modelSection;
    private String beforeRewrite = "", transcript = "", sourceNotes = "", rewriteId = "", rewriteSource = "", rewriteMode = "";
    private String emptyStatus = "";
    private int modeIndex;
    private boolean instant;
    private AudioCapture.Recording pendingAudio;
    private String pendingId, pendingMode, pendingLanguage, pendingTarget, pendingContext, pendingDesktopId;
    private JSONArray pendingProviders;
    private long recordingStarted;
    private Dialog settingsDialog, historyDialog;
    private ScreenRecordingGuard screenGuard;
    private Window explicitHostWindow;
    private Dialog keyboardDialog;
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
        setOrientation(VERTICAL); setPadding(dp(20), dp(12), dp(20), dp(12));
        setBackgroundColor(BACKGROUND); setLayoutDirection(LAYOUT_DIRECTION_RTL);
        setFocusableInTouchMode(true);

        header = row(); header.setLayoutDirection(LAYOUT_DIRECTION_LTR);
        settings = ui.iconButton("settings", "הגדרות");
        settings.setOnClickListener(v -> showSettings());
        header.addView(settings, new LayoutParams(dp(42), dp(42)));
        historyButton = ui.iconButton("history", "היסטוריה");
        historyButton.setOnClickListener(v -> showHistory());
        LayoutParams historySpace = new LayoutParams(dp(42), dp(42)); historySpace.setMarginStart(dp(8));
        header.addView(historyButton, historySpace);
        String name = BridgeClient.PRIVATE_PREVIEW
                ? context.getApplicationInfo().loadLabel(context.getPackageManager()).toString() : "TypeBridge";
        TextView brand = label(name, BridgeClient.PRIVATE_PREVIEW ? 17 : 21, BridgeUi.INK); brand.setTypeface(ui.medium); brand.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        BridgeUi.fitLabel(brand, 10, BridgeClient.PRIVATE_PREVIEW ? 17 : 21);
        header.addView(brand, new LayoutParams(0, dp(42), 1));
        ImageView mark = new ImageView(context);
        mark.setImageDrawable(ui.materialIcon("mic_filled", BridgeUi.ACCENT));
        mark.setBackground(ui.surface(BridgeUi.LAVENDER, 18));
        mark.setPadding(dp(8), dp(8), dp(8), dp(8));
        LayoutParams markLp = new LayoutParams(dp(36), dp(36));
        markLp.setMarginStart(dp(10));
        header.addView(mark, markLp);
        if (!keyboard) addView(header);
        connectionStatus = label("בודק חיבור למחשב…", 12, BridgeUi.ON_CONTAINER);
        connectionStatus.setTypeface(ui.medium);
        connectionStatus.setGravity(Gravity.CENTER);
        connectionStatus.setPadding(dp(14), dp(6), dp(14), dp(6));
        connectionStatus.setBackground(ui.surface(BridgeUi.LAVENDER, 20));
        LayoutParams badge = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
        badge.gravity = Gravity.CENTER_HORIZONTAL; badge.topMargin = dp(10); badge.bottomMargin = dp(8);
        if (!keyboard) addView(connectionStatus, badge);

        cloudBar = row();
        cloudBar.setGravity(Gravity.CENTER);
        cloudBar.setPadding(0, 0, 0, dp(8));
        signInCloudBtn = ui.button("התחברות עם Google (חיבור אוטומטי בענן)", null, true);
        signInCloudBtn.setTextSize(12);
        signInCloudBtn.setPadding(dp(14), dp(6), dp(14), dp(6));
        signInCloudBtn.setOnClickListener(v -> startGoogleSignInBrowser());
        cloudBar.addView(signInCloudBtn, new LayoutParams(-2, dp(34)));

        targetSwitchBtn = ui.button("יעד הדבקה ⌄", null, false);
        targetSwitchBtn.setTextSize(12);
        targetSwitchBtn.setPadding(dp(12), dp(6), dp(12), dp(6));
        targetSwitchBtn.setOnClickListener(v -> chooseCloudTarget());
        cloudBar.addView(targetSwitchBtn, new LayoutParams(-2, dp(34)));

        guestDisconnectBtn = ui.button("ניתוק אורח", null, false);
        guestDisconnectBtn.setTextSize(12);
        guestDisconnectBtn.setTextColor(Color.WHITE);
        guestDisconnectBtn.setBackground(ui.surface(BridgeUi.CORAL, 17));
        guestDisconnectBtn.setPadding(dp(12), dp(6), dp(12), dp(6));
        guestDisconnectBtn.setOnClickListener(v -> disconnectActiveGuest());
        LayoutParams discSpace = new LayoutParams(-2, dp(34));
        discSpace.setMarginStart(dp(8));
        cloudBar.addView(guestDisconnectBtn, discSpace);
        if (!keyboard) addView(cloudBar, new LayoutParams(-1, -2));

        choices = row();
        languageButton = ui.button("", null, false); modeButton = ui.button("", null, false);
        for (Button b : new Button[]{languageButton, modeButton}) {
            b.setPadding(dp(8), 0, dp(8), 0);
            BridgeUi.fitLabel(b, 10, 14);
        }
        languageButton.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x220B57D0), ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 20, 1f), ui.surface(Color.BLACK, 20)));
        modeButton.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x220B57D0), ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 20, 1f), ui.surface(Color.BLACK, 20)));
        languageButton.setContentDescription("שפת הדיבור"); modeButton.setContentDescription("מצב כתיבה");
        languageButton.setOnClickListener(v -> chooseLanguage());
        modeButton.setOnClickListener(v -> chooseMode());
        choices.addView(languageButton, weight(40)); LayoutParams option = weight(40); option.setMarginStart(dp(8)); choices.addView(modeButton, option);
        addView(choices);
        engineButton = ui.button("", null, false);
        engineButton.setPadding(dp(10), 0, dp(10), 0);
        BridgeUi.fitLabel(engineButton, 10, 13);
        engineButton.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x220B57D0), ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 20, 1f), ui.surface(Color.BLACK, 20)));
        engineButton.setContentDescription("מנוע תמלול");
        engineButton.setOnClickListener(v -> chooseEngine());
        LayoutParams engineSpace = new LayoutParams(-1, dp(40)); engineSpace.topMargin = dp(8);
        addView(engineButton, engineSpace);

        sheet = ui.column(); sheet.setBackground(ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 24, 1f));
        sheet.setPadding(dp(18), dp(16), dp(18), dp(12));
        boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        // The ScrollView first measures at unconstrained height. Give the sheet a
        // text-independent base; fillViewport distributes extra portrait room by weight.
        LayoutParams sheetParams = new LayoutParams(LayoutParams.MATCH_PARENT,
                dp(keyboard ? 132 : 220), keyboard || landscape ? 0 : 1);
        sheetParams.topMargin = dp(14); sheetParams.bottomMargin = dp(10); addView(sheet, sheetParams);
        draftHeader = row();
        draftTitle = label("הטיוטה שלך", 13, BridgeUi.ACCENT); draftTitle.setTypeface(ui.medium);
        draftHeader.addView(draftTitle, weight(-2));
        wordCount = label("", 12, BridgeUi.MUTED); draftHeader.addView(wordCount);
        newTranscription = ui.button("תמלול חדש", null, false);
        newTranscription.setTextSize(12); newTranscription.setPadding(dp(12), 0, dp(12), 0);
        newTranscription.setOnClickListener(v -> newDraft());
        LayoutParams newSpace = new LayoutParams(-2, dp(36)); newSpace.setMarginStart(dp(10));
        draftHeader.addView(newTranscription, newSpace);
        sheet.addView(draftHeader);
        FrameLayout stage = new FrameLayout(context);
        sheet.addView(stage, new LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
        output = ui.field("", 2); output.setContentDescription("טיוטה לעריכה");
        output.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        output.setTextDirection(TEXT_DIRECTION_FIRST_STRONG); output.setGravity(Gravity.TOP | Gravity.START);
        output.setTextSize(18); output.setLineSpacing(dp(6), 1);
        int editorPadding = dp(keyboard ? 3 : 12);
        output.setPadding(0, editorPadding, 0, editorPadding);
        output.setBackgroundColor(Color.TRANSPARENT);
        output.setSaveEnabled(false); // Private draft storage owns lifecycle restoration.
        output.setOnFocusChangeListener((v, hasFocus) -> {
            if (hasFocus && !programmatic) writing = true;
        });
        stage.addView(output, new FrameLayout.LayoutParams(-1, -1));
        hero = ui.column(); hero.setGravity(Gravity.CENTER);
        wave = new BridgeUi.Wave(context);
        hero.addView(wave, new LayoutParams(LayoutParams.MATCH_PARENT, dp(keyboard ? 26 : 74)));
        heroTitle = label("דבר חופשי.", keyboard ? 20 : 27, BridgeUi.INK); heroTitle.setTypeface(ui.medium); heroTitle.setGravity(Gravity.CENTER);
        LayoutParams titleLp = new LayoutParams(-1, -2); titleLp.topMargin = dp(keyboard ? 4 : 10);
        hero.addView(heroTitle, titleLp);
        heroSubtitle = label("", 14, BridgeUi.MUTED); heroSubtitle.setGravity(Gravity.CENTER);
        refreshChoices();
        LayoutParams sub = new LayoutParams(-1, -2); sub.topMargin=dp(8); sub.bottomMargin=dp(16); hero.addView(heroSubtitle,sub);
        hero.setOnClickListener(v -> { if (!recording && !busy) { writing=true; hero.setVisibility(GONE); output.setVisibility(VISIBLE); output.requestFocus(); ((InputMethodManager)context.getSystemService(Context.INPUT_METHOD_SERVICE)).showSoftInput(output, InputMethodManager.SHOW_IMPLICIT); } });
        stage.addView(hero, new FrameLayout.LayoutParams(-1, -1));

        editorTools = row();
        undo = ui.button("ביטול הליטוש", null, false);
        undo.setTextSize(12); undo.setBackgroundColor(Color.TRANSPARENT); undo.setTextColor(BridgeUi.ACCENT);
        undo.setOnClickListener(v -> restoreBeforeRewrite());
        editorTools.addView(undo, weight(40));
        details = ui.button("מקור ופרטים", null, false); details.setTextSize(12); details.setBackgroundColor(Color.TRANSPARENT);
        details.setOnClickListener(v -> showSource()); editorTools.addView(details, weight(40));
        copy = ui.iconButton("copy", "העתקת הטקסט"); copy.setOnClickListener(v -> copyText());
        editorTools.addView(copy, new LayoutParams(dp(40), dp(40)));
        sheet.addView(editorTools);

        status = label("", 12, BridgeUi.MUTED);
        status.setGravity(Gravity.CENTER); status.setPadding(0,dp(4),0,dp(8)); status.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        addView(status, new LayoutParams(-1,-2));
        retry = ui.button("ניסיון חוזר לתמלול", null, false); retry.setVisibility(GONE);
        retry.setOnClickListener(v -> retryRecording()); addView(retry, new LayoutParams(-1, dp(44)));
        LinearLayout actions = row();
        polish = ui.button("ליטוש הניסוח", "spark", false);
        polish.setTextColor(BridgeUi.ON_CONTAINER);
        polish.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x220B57D0), ui.surface(BridgeUi.LAVENDER, 26), ui.surface(Color.BLACK, 26)));
        polish.setOnClickListener(v -> rewrite("polish"));
        polish.setPadding(dp(6), dp(4), dp(6), dp(4));
        polish.setCompoundDrawablePadding(dp(4));
        BridgeUi.fitLabel(polish, 10, 14);
        ai = ui.iconButton("ai", "כלי AI");
        ai.setBackground(ui.surface(BridgeUi.LAVENDER, 26));
        ai.setOnClickListener(v -> chooseWritingAction());
        LayoutParams aiLp = new LayoutParams(dp(50), dp(52));
        aiLp.setMarginEnd(dp(6));
        actions.addView(ai, aiLp);
        cancelVoice = ui.button("ביטול", null, false);
        var cancelIcon = ui.materialIcon("close", InputSignal.RED);
        cancelIcon.setBounds(0, 0, dp(20), dp(20));
        cancelVoice.setCompoundDrawablesRelative(cancelIcon, null, null, null);
        cancelVoice.setTextColor(InputSignal.RED);
        BridgeUi.fitLabel(cancelVoice, 11, 15);
        cancelVoice.setPadding(dp(6), 0, dp(6), 0);
        cancelVoice.setOnClickListener(v -> cancelVoice());
        actions.addView(cancelVoice, weight(52));
        record = ui.button("התחלת הקלטה", "mic", true);
        record.setPadding(dp(6), dp(6), dp(6), dp(6));
        record.setCompoundDrawablePadding(dp(4));
        BridgeUi.fitLabel(record, 10, 15);
        record.setOnClickListener(v -> toggleRecording());
        actions.addView(polish, weight(52)); LayoutParams rec=weight(52); rec.setMarginStart(dp(8)); actions.addView(record,rec);
        addView(actions);
        send = ui.button(keyboard ? "הכנסה לשדה" : "הדבקה במחשב", "send", true);
        send.setPadding(dp(22), dp(8), dp(22), dp(8));
        send.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), ui.surface(BridgeUi.ACCENT, 27), ui.surface(Color.BLACK, 27)));
        send.setOnClickListener(v -> {
            if (insert != null) {
                if (insert.test(text())) { sentText=text(); persistDraft(); archiveAndClear(true, UUID.randomUUID().toString()); render(); }
                else status.setText("השדה אינו זמין. הטיוטה נשמרה.");
            } else sendEditedText();
        });
        LayoutParams sendParams = new LayoutParams(-1,dp(54)); sendParams.topMargin=dp(10); addView(send,sendParams);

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
                if (!programmatic) { emptyStatus=""; polished=false; manualRequestId=""; rewriteId=""; persistDraft(); render(); }
            }
            @Override public void afterTextChanged(Editable s) {}
        });
        render();
        if(currentDeliveryId.isEmpty() && !text().trim().isEmpty() && text().equals(sentText)) archiveAndClear(true, "legacy-sent-"+UUID.randomUUID());
        if(!text().isEmpty()) status.setText(text().equals(sentText)?"הטקסט כבר הודבק במחשב.":"הטיוטה נשמרה. אפשר להמשיך לערוך או ללטש.");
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
    void refreshChoices() {
        modeIndex = Math.max(0, Math.min(2, preferences.getInt("mode", 0)));
        languageButton.setText(BridgeUi.compactLanguage(language()) + "  ⌄");
        modeButton.setText((modeIndex==1 ? "תרגום ל" + targetLabel() : modeIndex==2 ? "תמלול מלוטש" : "תמלול") + "  ⌄");
        engineButton.setText(engineSummary() + "  ⌄");
        if (!recording && !busy) heroSubtitle.setText(dictationHint());
    }

    private String dictationHint() {
        return switch (modeIndex) {
            case 1 -> "נתרגם את הדיבור ל" + targetLabel() + ".";
            case 2 -> "נתמלל ונלטש את הניסוח.";
            default -> "נתמלל את הדברים כפי שנאמרו.";
        };
    }

    @Override protected void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (keyboard) {
            sizeKeyboardSheet(hero.getVisibility() == VISIBLE);
            revealDraftAction();
            return;
        }
        boolean landscape = config.orientation == Configuration.ORIENTATION_LANDSCAPE;
        LayoutParams params = (LayoutParams) sheet.getLayoutParams();
        params.height = dp(220);
        params.weight = landscape ? 0 : 1;
        sheet.setLayoutParams(params);
    }

    private void revealDraftAction() {
        if (!keyboard || send.getVisibility() != VISIBLE || recording || busy
                || getResources().getConfiguration().orientation != Configuration.ORIENTATION_LANDSCAPE) return;
        // The wide layout has space for the draft and Insert together below
        // the language controls. Reveal them without moving focus or typing.
        send.post(() -> {
            if (!disposed && send.isShown() && send.isEnabled()) {
                send.requestRectangleOnScreen(new android.graphics.Rect(0, 0, send.getWidth(), send.getHeight()), true);
            }
        });
    }
    // The expanded keyboard has an IME window, not an Activity token.
    private void showChoice(Dialog dialog) {
        if (disposed) return;
        if (!keyboard) { dialog.show(); return; }
        Window window = dialog.getWindow();
        if (window == null || !isShown() || getWindowToken() == null) return;
        dismissKeyboardDialog();
        WindowManager.LayoutParams params = window.getAttributes();
        params.type = WindowManager.LayoutParams.TYPE_APPLICATION_ATTACHED_DIALOG;
        params.token = getWindowToken();
        window.setAttributes(params);
        window.addFlags(WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM);
        keyboardDialog = dialog;
        dialog.setOnDismissListener(d -> {
            if (keyboardDialog == d) keyboardDialog = null;
        });
        try { dialog.show(); }
        catch (WindowManager.BadTokenException detached) { keyboardDialog = null; }
    }

    void dismissKeyboardDialog() {
        if (keyboardDialog != null) {
            keyboardDialog.dismiss();
            keyboardDialog = null;
        }
    }

    private void chooseEngine() {
        String[] labels = new String[PROVIDERS.length];
        boolean[] checked = new boolean[PROVIDERS.length];
        for (int i = 0; i < PROVIDERS.length; i++) {
            String id = PROVIDERS[i][0];
            labels[i] = availableProviders.getOrDefault(id, true) ? PROVIDERS[i][1] : PROVIDERS[i][1] + " (לא מוגדר במחשב)";
            checked[i] = providerChecked(id);
        }
        showChoice(new AlertDialog.Builder(getContext()).setTitle("מנועי תמלול")
            .setMultiChoiceItems(labels, checked, (dialog, which, isChecked) -> {
                preferences.edit().putBoolean(providerPreference(PROVIDERS[which][0]), isChecked).apply();
                refreshChoices();
            })
            .setPositiveButton("סיום", null)
            .setNeutralButton("הגדרות מלאות", (d, w) -> showSettings())
            .create());
    }
    private void chooseLanguage() {
        showChoice(LanguageCatalog.pickerDialog(
                getContext(),
                ui,
                "באיזו שפה מדברים?",
                language(),
                true,
                code -> {
                    LanguageCatalog.setSpokenLanguage(preferences, code);
                    refreshChoices();
                }));
    }
    private void chooseMode() {
        showChoice(new AlertDialog.Builder(getContext()).setTitle("מה להכין מההקלטה?")
            .setSingleChoiceItems(new String[]{"תמלול כפי שנאמר","תרגום לשפה אחרת","תמלול וליטוש אוטומטי"},modeIndex,(dialog,index)->{
                dialog.dismiss();
                if (index == 1) chooseTarget(false);
                else { preferences.edit().putInt("mode", index).apply(); refreshChoices(); }
            }).create());
    }
    private void chooseTarget(boolean existing) {
        showChoice(LanguageCatalog.pickerDialog(
                getContext(),
                ui,
                existing ? "תרגום הטיוטה" : "שפת התרגום",
                target(),
                false,
                code -> {
                    LanguageCatalog.setTargetLanguage(preferences, code);
                    if (!existing) preferences.edit().putInt("mode", 1).apply();
                    refreshChoices();
                    if (existing) rewrite("translate");
                }));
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

    private void sizeKeyboardSheet(boolean showHero) {
        Configuration config = getResources().getConfiguration();
        boolean compact = showHero && config.screenHeightDp < 500;
        // The brief cancellation notice can expire between locating a button
        // and tapping it. Keep space for the wrapping hint so the IME stays put.
        int rows = !compact && config.screenWidthDp <= 320 * config.fontScale ? 2 : 1;
        if (status.getMinLines() != rows) status.setMinLines(rows);
        setPadding(dp(20), dp(compact ? 2 : 12), dp(20), dp(compact ? 2 : 12));
        status.setPadding(0, dp(compact ? 0 : 4), 0, dp(compact ? 2 : 8));
        heroSubtitle.setVisibility(compact ? GONE : VISIBLE);
        var meter = wave.getLayoutParams();
        int meterHeight = dp(compact ? 18 : 26);
        if (meter.height != meterHeight) {
            meter.height = meterHeight;
            wave.setLayoutParams(meter);
        }
        sheet.setPadding(dp(18), dp(compact ? 2 : 16), dp(18), dp(compact ? 2 : 12));
        LayoutParams params = (LayoutParams) sheet.getLayoutParams();
        // The hint may wrap when the user increases Android's font scale.
        // Keep the editable draft bounded but let the prompt grow to fit.
        sheet.setMinimumHeight(showHero ? dp(compact ? 56 : 132) : 0);
        int height = showHero ? LayoutParams.WRAP_CONTENT : dp(172);
        int gap = dp(compact ? 3 : 14);
        if (params.height != height || params.topMargin != gap) {
            params.height = height;
            params.topMargin = gap;
            params.bottomMargin = dp(compact ? 2 : 10);
            sheet.setLayoutParams(params);
        }
    }

    private void render() {
        boolean hasText=!text().trim().isEmpty(), sending=!currentDeliveryId.isEmpty();
        boolean locked=busy||recording||sending;
        boolean showHero=(!hasText&&!writing&&!output.hasFocus())||recording;
        if (keyboard) sizeKeyboardSheet(showHero);
        sheet.setBackground(ui.outlinedSurface(Color.WHITE, recording ? BridgeUi.ACCENT : BridgeUi.LINE, 24, recording ? 1.5f : 1f));
        wave.active(recording);
        hero.setVisibility(showHero?VISIBLE:GONE); output.setVisibility(showHero?GONE:VISIBLE);
        draftHeader.setVisibility(!showHero?VISIBLE:GONE); editorTools.setVisibility(!showHero?VISIBLE:GONE);
        heroTitle.setText(recording?(inputWarning.isEmpty()?"מקשיב לך…":inputWarning):busy?"מכין את המילים…":"דבר חופשי.");
        heroSubtitle.setText(recording?(preferences.getBoolean("auto-stop-silence",false)?"סיום בלחיצה, או אחרי שתי דקות רצופות של שקט":"סיום בלחיצה  ·  הקלטה ללא הגבלת זמן"):busy?"עוד רגע הטיוטה תהיה מוכנה":dictationHint());
        draftTitle.setText(polished ? lastDraftEdit.title : "הטיוטה שלך");
        undo.setText(lastDraftEdit.undo);
        wordCount.setText(hasText ? draftCount(text()) : "");
        output.setEnabled(!locked);
        ai.setEnabled(hasText && !locked);
        boolean cancellable = recording || activeTask != null;
        cancelVoice.setVisibility(cancellable ? VISIBLE : GONE);
        cancelVoice.setContentDescription(recording ? "ביטול ההקלטה" : retrying ? "ביטול ניסיון חוזר" : "ביטול התמלול");
        ai.setVisibility(hasText && !cancellable ? VISIBLE : GONE);
        ai.setAlpha(ai.isEnabled() ? 1f : .4f);
        polish.setEnabled(hasText&&!locked);
        polish.setVisibility(hasText && !cancellable ? VISIBLE : GONE);
        polish.setAlpha(polish.isEnabled()?1:.4f);
        undo.setVisibility(beforeRewrite.isEmpty()?GONE:VISIBLE); undo.setEnabled(!locked);
        details.setEnabled(!locked); copy.setEnabled(hasText&&!locked);
        languageButton.setEnabled(!locked); modeButton.setEnabled(!locked); engineButton.setEnabled(!locked); settings.setEnabled(!locked);
        newTranscription.setEnabled(!locked); historyButton.setEnabled(!locked);
        record.setEnabled(!busy&&!sending);
        record.setText(activeTask!=null?"מתמלל…":recording?"סיום הקלטה":hasText&&!text().equals(sentText)?"הוספת הקלטה":"התחלת הקלטה");
        boolean secondaryRecord = (hasText || activeTask != null) && !recording;
        record.setAlpha(record.isEnabled() ? 1f : .68f);
        int recFill = recording ? BridgeUi.CORAL : (secondaryRecord ? BridgeUi.TONAL_CHIP : BridgeUi.ACCENT);
        int recText = secondaryRecord ? BridgeUi.INK : Color.WHITE;
        int recIconColor = secondaryRecord ? BridgeUi.ACCENT : Color.WHITE;
        record.setTextColor(recText);
        record.setBackground(new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x280B57D0),ui.surface(recFill,26),ui.surface(Color.BLACK,26)));
        var recIcon = ui.materialIcon(recording ? "stop" : activeTask != null ? "spark" : "mic", recIconColor);
        recIcon.setBounds(0, 0, dp(20), dp(20));
        record.setCompoundDrawablesRelative(recIcon,null,null,null);
        boolean newDraft = hasText && send.getVisibility() != VISIBLE;
        send.setVisibility(hasText?VISIBLE:GONE);
        send.setText(text().equals(sentText)&&hasText ? "הטקסט הודבק" : keyboard?"הכנסה לשדה":"הדבקה במחשב");
        send.setEnabled(hasText&&!locked&&!text().equals(sentText)&&(keyboard||desktopConnected));
        send.setAlpha(send.isEnabled()?1:.4f);
        if (newDraft) revealDraftAction();
        if (!hasText && !recording && !busy && temporaryMessage.isEmpty()) {
            status.setText(!emptyStatus.isEmpty() ? emptyStatus
                    : keyboard ? "אפשר לערוך את הטיוטה לפני ההכנסה לשדה."
                    : instant ? "הדבקה מיידית פעילה. ההקלטה תישלח בסיום."
                    : "אפשר ללטש ולערוך לפני ההדבקה במחשב.");
        }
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

    private void cancelVoice() {
        if (recording) {
            recording = false;
            screenGuard.stop(resolveHostWindow(), this);
            handler.removeCallbacks(recordingTick);
            capture.cancel();
        } else if (activeTask != null) {
            activeTask.cancel();
            activeTask = null;
            busy = false;
            if (!retrying) pendingAudio = null;
        } else return;
        stoppedByScreenOffLimit = false;
        setInputWarning("");
        if (pendingAudio == null) restorePendingRecording();
        if (pendingAudio == null) showTemporaryMessage("בוטל", false);
        else showRetryStatus();
        retry.setVisibility(pendingAudio == null ? GONE : VISIBLE);
        render();
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) clearTemporaryMessage();
        return super.dispatchTouchEvent(event);
    }

    private void showTemporaryMessage(String message, boolean warning) {
        handler.removeCallbacks(clearMessage);
        temporaryMessage = message;
        status.setTextColor(warning ? InputSignal.RED : BridgeUi.MUTED);
        status.setText(message);
        handler.postDelayed(clearMessage, warning ? 3000 : 1600);
    }

    private void clearTemporaryMessage() {
        if (temporaryMessage.isEmpty()) return;
        handler.removeCallbacks(clearMessage);
        boolean visible = temporaryMessage.contentEquals(status.getText());
        temporaryMessage = "";
        if (!recording && !busy && !disposed) {
            status.setTextColor(BridgeUi.MUTED);
            if (visible) {
                status.setText("");
                render();
            }
        }
    }

    private void setInputWarning(String warning) {
        if (inputWarning.equals(warning)) return;
        inputWarning = warning;
        status.setTextColor(warning.isEmpty() ? BridgeUi.MUTED : InputSignal.RED);
        heroTitle.setTextColor(warning.isEmpty() ? BridgeUi.INK : InputSignal.RED);
        if (!warning.isEmpty()) status.setText("בדקו את הגישה למיקרופון במכשיר");
        if (recording) heroTitle.setText(warning.isEmpty() ? "מקשיב לך…" : warning);
    }

    private void toggleRecording() {
        if(busy||!currentDeliveryId.isEmpty()) return;
        if(recording) { finishRecording(); return; }
        clearTemporaryMessage();
        setInputWarning("");
        if (getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            showTemporaryMessage("נדרשת הרשאת מיקרופון", true);
            requestPermission.run();
            return;
        }
        if (!client.hasAuth()) { status.setText(BridgeClient.PRIVATE_PREVIEW ? "סרקו את קוד החיבור של גרסת הבדיקה." : "יש להתחבר לחשבון Google או לסרוק QR בהגדרות."); showSettings(); return; }
        if(selectedProviders().length()==0) { status.setText("יש לבחור מנוע תמלול."); chooseEngine(); return; }
        if(instant&&!desktopConnected&&!client.isCloudMode()) { status.setText("אין חיבור למחשב. אפשר לעבור לאישור לפני הדבקה בהגדרות."); return; }
        hideKeyboard();
        try {
            emptyStatus="";
            stoppedByScreenOffLimit=false;
            appendTake=!text().trim().isEmpty()&&!text().equals(sentText);
            refreshChoices();
            capture.start(getContext(), client.recordingDestination().scope(), () -> finishRecording(false));
            recording=true; recordingStarted=SystemClock.elapsedRealtime(); silence.reset(recordingStarted);
            screenGuard.start(resolveHostWindow(), this);
            retry.setVisibility(GONE); render(); handler.post(recordingTick);
            prefetchFastTarget();
        } catch (InputSignal.Muted muted) {
            showTemporaryMessage(InputSignal.MUTED, true);
        } catch (Exception error) { showTemporaryMessage("אין גישה למיקרופון. בדקו את ההרשאה.", true); }
    }
    private final Runnable recordingTick=new Runnable() {
        @Override public void run() {
            if(!recording||disposed) return;
            screenGuard.onRecordingTick();
            if(!recording||disposed) return;
            long now=SystemClock.elapsedRealtime(), seconds=(now-recordingStarted)/1000;
            int amplitude=capture.amplitude();
            if(silence.observe(now,amplitude)&&preferences.getBoolean("auto-stop-silence",false)) { finishRecording(false); return; }
            setInputWarning(capture.warning());
            String liveText = capture.livePreview();
            if (inputWarning.isEmpty()) status.setText(liveText.isEmpty() ? LanguageCatalog.formatElapsedSeconds(seconds)+"  ·  מקליט"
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
        setInputWarning("");
        try {
            pendingAudio=capture.stop(silence); pendingId=UUID.randomUUID().toString();
            pendingAppend=appendTake;
            pendingMode=new String[]{"dictation","translate","polish"}[modeIndex]; pendingLanguage=language(); pendingTarget=target();
            pendingContext=preferences.getString("context",""); pendingProviders=selectedProviders();
            // When auto-stopped after 5 minutes of continuous screen-off, always preserve in draft for user review/continuation.
            pendingDesktopOutput=!pendingAudio.interrupted()&&!fromScreenOffLimit&&instant&&!pendingAppend;
            pendingDesktopId=(pendingDesktopOutput&&desktopConnected)?desktopId:"";
            String previous = savePendingRecording();
            if (pendingAudio.interrupted()) {
                retry.setVisibility(VISIBLE);
                render();
                showRetryStatus();
                return;
            }
            upload(new DictationTask(getContext(), draft, pendingAudio, previous), false);
        } catch(Exception error) {
            if (pendingAudio != null) retry.setVisibility(VISIBLE);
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
            showChoice(new AlertDialog.Builder(getContext()).setTitle("בחירת יעד להקלטה השמורה")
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
                }).create());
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
        upload(new DictationTask(), true);
    }
    private void upload(DictationTask task, boolean retryRequest) {
        if(pendingAudio==null||busy) return;
        final AudioCapture.Recording completing = pendingAudio;
        final String id = pendingId, mode = pendingMode, language = pendingLanguage, target = pendingTarget, context = pendingContext;
        final JSONArray providers = pendingProviders;
        final boolean append = pendingAppend;
        retrying = retryRequest;
        activeTask = task;
        emptyStatus="";
        busy=true; retry.setVisibility(GONE); status.setText("מתמלל את ההקלטה…"); render();
        prefetchFastTarget();
        task.execute(executor, () -> {
            try {
                JSONObject result=client.transcribe(completing, id, mode, language, target, context, providers,
                    (done,total)->{
                        if(disposed)throw new CancellationException("Recording saved for retry");
                        task.post(()->{ if(!disposed&&busy) status.setText("תמלול מלא של ההקלטה… "+(total==0?100:done*100/total)+"%"); });
                    });
                final String rawOutput = result.optString("output", "");
                task.post(() -> {
                    activeTask = null;
                    if(disposed) {
                        saveCompletedWhileDisposed(draft, rawOutput, append, completing.file());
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
                task.post(() -> {
                    activeTask = null;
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
    private String savePendingRecording() throws org.json.JSONException {
        return savePendingDraft(draft, pendingAudio, pendingId, pendingMode, pendingLanguage, pendingTarget, pendingContext, pendingProviders, pendingAppend);
    }

    static String savePendingDraft(SharedPreferences targetDraft, AudioCapture.Recording audio, String id, String mode, String language, String target, String recContext, JSONArray providers, boolean append) throws org.json.JSONException {
        if (targetDraft == null || audio == null) return "";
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
        if (audio.interrupted()) pending.put("interrupted", true);
        synchronized (targetDraft) {
            String previous = targetDraft.getString("pendingRecording", "");
            targetDraft.edit().putString("pendingRecording", pending.toString()).apply();
            return previous;
        }
    }

    @Override public void onWindowFocusChanged(boolean hasWindowFocus) {
        super.onWindowFocusChanged(hasWindowFocus);
        if (hasWindowFocus && !recording && !busy) refreshChoices();
        if (!keyboard && hasWindowFocus && pendingAudio == null && !recording && !busy) {
            restorePendingRecording();
        }
    }
    private void showRetryStatus() {
        showRecordingStatus(pendingAudio != null && pendingAudio.interrupted()
                ? "ההקלטה נקטעה. אפשר לתמלל את החלק שנשמר."
                : "יש הקלטה שמורה שטרם הושלמה. אפשר להמשיך את התמלול.");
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
            pendingAudio=new AudioCapture.Recording(audio, captured, trim, pending.optString("destinationScope"),
                    null, pending.optBoolean("interrupted")); pendingId=pending.getString("id");
            pendingMode=pending.getString("mode"); pendingLanguage=pending.getString("language");
            pendingTarget=pending.getString("target"); pendingContext=pending.optString("context"); pendingProviders=pending.getJSONArray("providers");
            pendingAppend=pending.optBoolean("append");
            // Recovery always requires review, even if immediate insertion was previously enabled.
            pendingDesktopOutput=false; pendingDesktopId=""; retry.setVisibility(VISIBLE);
            showRetryStatus();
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
        showChoice(new AlertDialog.Builder(getContext()).setTitle("כלי AI לטיוטה").setItems(labels, (dialog, index) -> {
            WritingAction action = WritingAction.MENU[index];
            if (action == WritingAction.TRANSLATE) { chooseTarget(true); return; }
            if (action == WritingAction.CUSTOM) {
                EditText field = ui.field("מה לעשות עם הטקסט?", 2);
                field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1200)});
                showChoice(new AlertDialog.Builder(getContext()).setTitle(action.label).setView(field)
                        .setNegativeButton("ביטול", null)
                        .setPositiveButton("ביצוע", (d, w) -> {
                            String prompt = field.getText().toString().trim();
                            if (!prompt.isEmpty()) editDraft(action, prompt);
                        }).create());
            } else editDraft(action, "");
        }).create());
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
        LinearLayout content=ui.column(); content.setPadding(dp(22),dp(12),dp(22),dp(18));
        String original=!beforeRewrite.isEmpty()?beforeRewrite:transcript;
        TextView source=label(original.isEmpty()?"הטקסט הוזן ידנית.":original,16,BridgeUi.INK);
        source.setTextIsSelectable(true); source.setTextDirection(TEXT_DIRECTION_FIRST_STRONG); content.addView(source);
        if(!sourceNotes.isEmpty()) { TextView notes=label(sourceNotes,14,BridgeUi.MUTED); notes.setPadding(0,dp(18),0,0); content.addView(notes); }
        ScrollView scroll=new ScrollView(getContext()); scroll.addView(content);
        showChoice(new AlertDialog.Builder(getContext()).setTitle("מקור ופרטים").setView(scroll).setPositiveButton("חזרה לטיוטה",null)
            .setNeutralButton("תרגום הטיוטה",(d,w)->chooseTarget(true))
            .setNegativeButton("תמלול חדש",(d,w)->newDraft()).create());
    }
    private void newDraft() {
        if(busy||recording||!currentDeliveryId.isEmpty()) return;
        confirmDraftReplacement(() -> archiveAndClear(false, UUID.randomUUID().toString()));
    }

    private void confirmDraftReplacement(Runnable replace) {
        if (!history.enabled() && !text().trim().isEmpty()) {
            showChoice(new AlertDialog.Builder(getContext()).setTitle("להחליף את הטיוטה?")
                .setMessage("שמירת ההיסטוריה כבויה. אם תמשיך, הטיוטה הנוכחית תימחק.")
                .setNegativeButton("שמירת הטיוטה", null)
                .setPositiveButton("החלפת הטיוטה", (dialog, which) -> replace.run()).create());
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
        if(busy||recording||!currentDeliveryId.isEmpty()) return;
        hideKeyboard();
        LinearLayout body=ui.column(); body.setLayoutDirection(LAYOUT_DIRECTION_RTL); body.setPadding(dp(22),dp(16),dp(22),dp(20));
        try {
            JSONArray entries=history.entries();
            if(entries.length()==0) body.addView(label(history.enabled() ? "תמלולים שתסיים יישמרו כאן." : "שמירת ההיסטוריה כבויה. אפשר להפעיל אותה בהגדרות.",16,BridgeUi.MUTED));
            for(int i=0;i<entries.length();i++) {
                JSONObject entry=entries.getJSONObject(i); String value=entry.optString("text");
                String date=entry.optLong("createdAt")==0?"טיוטה קודמת":android.text.format.DateFormat.format("dd/MM/yyyy HH:mm",entry.optLong("createdAt")).toString();
                TextView meta=label(date+"  ·  "+(entry.optBoolean("delivered")?"הודבק":"נשמר"),12,BridgeUi.MUTED);
                meta.setPadding(0,dp(14),0,dp(6)); body.addView(meta);
                Button item=ui.button(value.length()>100?value.substring(0,100)+"…":value,null,false);
                item.setTextDirection(TEXT_DIRECTION_FIRST_STRONG); item.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
                body.addView(item,new LayoutParams(-1,-2));
                item.setOnClickListener(v->showHistoryEntry(entry));
            }
        } catch(org.json.JSONException error) { body.addView(label("לא ניתן לפתוח את ההיסטוריה כרגע. הטיוטה שלך נשמרה.",16,BridgeUi.MUTED)); }
        ScrollView scroll=new ScrollView(getContext()); scroll.addView(body);
        historyDialog=new AlertDialog.Builder(getContext()).setTitle("היסטוריה").setView(scroll).setPositiveButton("סגירה",null).create();
        historyDialog.show();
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
                modelSettings = null;
                renderModelOptions();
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
    boolean hasVoiceWork() {
        return recording || activeTask != null;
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
            pendingAppend = appendTake;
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
        dismissKeyboardDialog();
        persistDraft();
        stopAndPersistPendingOnly();
        disposed=true; if(settingsDialog!=null) settingsDialog.dismiss(); if(historyDialog!=null) historyDialog.dismiss();
        executor.shutdown(); handler.removeCallbacksAndMessages(null);
    }
    void setTyping(boolean typing) {
        if(keyboard) return;
        header.setVisibility(typing?GONE:VISIBLE);
        connectionStatus.setVisibility(typing?GONE:VISIBLE);
        if (typing) cloudBar.setVisibility(GONE);
        else renderCloudBar();
        choices.setVisibility(typing?GONE:VISIBLE);
        engineButton.setVisibility(typing?GONE:VISIBLE);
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

    private void renderCloudBar() {
        if (keyboard || cloudBar == null) return;
        if (!client.hasAuth()) {
            cloudBar.setVisibility(VISIBLE);
            if (BridgeClient.PRIVATE_PREVIEW) {
                signInCloudBtn.setText("חיבור ל-TypeBridge Preview");
                signInCloudBtn.setOnClickListener(v -> showPreviewConnection());
            } else {
                signInCloudBtn.setText("התחברות עם Google (חיבור אוטומטי בענן)");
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

    private void showSettings() {
        if(busy||recording) return;
        if (keyboard && getContext() instanceof BridgeKeyboard ime) {
            if (client.hasAuth()) ime.openVoiceSettings();
            else requestPermission.run();
            return;
        }
        hideKeyboard();
        settingsDialog=new Dialog(getContext());
        LinearLayout body=ui.column(); body.setLayoutDirection(LAYOUT_DIRECTION_RTL); body.setPadding(dp(24),dp(22),dp(24),dp(24));
        body.setBackground(ui.surface(BACKGROUND,28));
        LinearLayout heading=row();
        TextView title=label("ההעדפות שלך",25,BridgeUi.INK); title.setTypeface(ui.medium); heading.addView(title,weight(-2));
        ImageButton close=ui.iconButton("close","סגירת הגדרות"); close.setOnClickListener(v->settingsDialog.dismiss());
        heading.addView(close,new LayoutParams(dp(44),dp(44))); body.addView(heading);
        addSection(body, "תמלול ותרגום");
        CheckBox streaming = new CheckBox(getContext());
        streaming.setText("תמלול חי עם גיבוי מלא");
        streaming.setChecked(preferences.getBoolean("live-first", true));
        streaming.setOnCheckedChangeListener((v, enabled) -> preferences.edit().putBoolean("live-first", enabled).apply());
        body.addView(streaming, new LayoutParams(-1, dp(46)));
        body.addView(label("עם ElevenLabs בלבד, הקול מוזרם בזמן הדיבור. בדיקת בהירות הטקסט נעזרת ב-Gemini Decision 2 כשהוא מוגדר. בשילוב שפות או בניתוק נעבור לתמלול מלא. כבו לתמלול מלא תמיד.", 13, BridgeUi.INK));
        CheckBox fast = new CheckBox(getContext());
        fast.setText("תרגום מהיר לסינית ולעברית · Qwen");
        fast.setChecked(preferences.getBoolean("fast-chinese", false));
        fast.setOnCheckedChangeListener((v, enabled) -> preferences.edit().putBoolean("fast-chinese", enabled).apply());
        body.addView(fast, new LayoutParams(-1, dp(48)));
        body.addView(label("הטקסט לתרגום יישלח ל-Alibaba Cloud. לתרגום מקומי בחרו בכלי AI אחרי הורדת השפות.", 13, BridgeUi.INK));
        Button prepare = button("הורדת עברית וסינית לשימוש ללא רשת");
        prepare.setOnClickListener(v -> {
            prepare.setEnabled(false);
            prepare.setText("מוריד שפות…");
            OfflineTranslation.prepare().addOnCompleteListener(task -> {
                prepare.setEnabled(!task.isSuccessful());
                prepare.setText(task.isSuccessful() ? "עברית וסינית זמינות ללא רשת" : "ההורדה נכשלה · נסו שוב");
            });
        });
        body.addView(prepare, new LayoutParams(-1, dp(52)));
        OfflineTranslation.ready().addOnSuccessListener(yes -> {
            if (yes) { prepare.setText("עברית וסינית זמינות ללא רשת"); prepare.setEnabled(false); }
        });
        TextView attribution = label("", 12, BridgeUi.INK);
        attribution.setText(ui.translationBadge(false));
        attribution.setGravity(Gravity.CENTER);
        body.addView(attribution);
        addSection(body, "שמירה במכשיר");
        CheckBox retainText = new CheckBox(getContext());
        retainText.setText("שמירת היסטוריית תמלולים במכשיר הזה");
        retainText.setChecked(history.enabled());
        retainText.setOnCheckedChangeListener((button, enabled) ->
            preferences.edit().putBoolean(TranscriptHistory.RETAIN_TEXT, enabled).apply());
        body.addView(retainText, new LayoutParams(-1, dp(48)));
        CheckBox keepAudio = new CheckBox(getContext());
        keepAudio.setText("שמירת עותק מקומי של הקלטות חדשות");
        keepAudio.setChecked(preferences.getBoolean(CaptureStorage.KEEP_AUDIO, false));
        keepAudio.setOnCheckedChangeListener((button, enabled) ->
            preferences.edit().putBoolean(CaptureStorage.KEEP_AUDIO, enabled).apply());
        body.addView(keepAudio, new LayoutParams(-1, dp(48)));
        Button recordingsLink = button("האזנה להקלטות שנשמרו");
        recordingsLink.setOnClickListener(v -> showSavedAudio());
        LayoutParams recordingsLayout = new LayoutParams(-1, dp(48));
        recordingsLayout.bottomMargin = dp(8);
        body.addView(recordingsLink, recordingsLayout);
        Button historyLink=button("היסטוריית תמלולים"); body.addView(historyLink,new LayoutParams(-1,dp(48)));
        historyLink.setOnClickListener(v->{ settingsDialog.dismiss(); showHistory(); });
        addSection(body,"לפני ההדבקה");
        Switch instantSwitch=new Switch(getContext()); instantSwitch.setText("הדבקה מיידית בסיום ההקלטה"); instantSwitch.setTextSize(14); instantSwitch.setTypeface(ui.regular); instantSwitch.setTextColor(BridgeUi.INK);
        instantSwitch.setButtonTintList(ColorStateList.valueOf(BridgeUi.ACCENT));
        instantSwitch.setLayoutDirection(LAYOUT_DIRECTION_RTL); instantSwitch.setTextDirection(TEXT_DIRECTION_RTL); instantSwitch.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        instantSwitch.setPadding(dp(14),0,dp(14),0); instantSwitch.setBackground(ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 16, 1f));
        instantSwitch.setChecked(instant);
        instantSwitch.setOnCheckedChangeListener((v,checked)->{ instant=checked; preferences.edit().putBoolean("instant-after-review-v1",checked).apply(); render(); });
        if(!keyboard) { LayoutParams swSpace=new LayoutParams(-1,dp(50)); swSpace.bottomMargin=dp(6); body.addView(instantSwitch,swSpace); }
        CheckBox silenceStop=new CheckBox(getContext()); silenceStop.setText("עצירה אוטומטית אחרי שתי דקות רצופות של שקט"); silenceStop.setTextSize(13.5f); silenceStop.setTypeface(ui.regular); silenceStop.setTextColor(BridgeUi.INK);
        silenceStop.setButtonTintList(ColorStateList.valueOf(BridgeUi.ACCENT));
        silenceStop.setLayoutDirection(LAYOUT_DIRECTION_RTL); silenceStop.setTextDirection(TEXT_DIRECTION_RTL); silenceStop.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        silenceStop.setPadding(dp(14),0,dp(14),0); silenceStop.setBackground(ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 16, 1f));
        silenceStop.setChecked(preferences.getBoolean("auto-stop-silence",false));
        silenceStop.setOnCheckedChangeListener((v,checked)->preferences.edit().putBoolean("auto-stop-silence",checked).apply());
        LayoutParams ssSpace=new LayoutParams(-1,dp(48)); ssSpace.bottomMargin=dp(6); body.addView(silenceStop,ssSpace);
        body.addView(label("כשהאפשרות כבויה, הטיוטה מחכה לעריכה ולליטוש. רק לחיצה על הדבקה תעביר אותה למחשב.",13,BridgeUi.MUTED));
        addSection(body,"מנועי תמלול");
        settingsProviderBoxes.clear();
        for(String[] provider:PROVIDERS) {
            String id=provider[0];
            CheckBox choice=new CheckBox(getContext()); choice.setText(providerLabel(id)); choice.setTextSize(14); choice.setTypeface(ui.regular); choice.setTextColor(BridgeUi.INK);
            choice.setButtonTintList(ColorStateList.valueOf(BridgeUi.ACCENT));
            choice.setLayoutDirection(LAYOUT_DIRECTION_RTL); choice.setTextDirection(TEXT_DIRECTION_RTL); choice.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
            choice.setPadding(dp(14),0,dp(14),0); choice.setBackground(ui.outlinedSurface(Color.WHITE, BridgeUi.LINE, 16, 1f));
            choice.setEnabled(true);
            choice.setChecked(providerChecked(id));
            choice.setOnCheckedChangeListener((v,checked)->{ preferences.edit().putBoolean(providerPreference(id),checked).apply(); refreshChoices(); });
            settingsProviderBoxes.put(id,choice);
            LayoutParams boxSpace=new LayoutParams(-1,dp(48)); boxSpace.bottomMargin=dp(6);
            body.addView(choice,boxSpace);
        }
        body.addView(label("אפשר לבחור כמה מנועים להשוואה. מנוע שאינו מוגדר במחשב מסומן בהתאם.",12,BridgeUi.MUTED));
        addSection(body,"מילים ושמות שחשוב לזהות");
        EditText context=ui.field("שמות, מונחים והקשר לכתיבה",2);
        context.setText(preferences.getString("context","")); context.setFilters(new InputFilter[]{new InputFilter.LengthFilter(2000)});
        body.addView(context);
        settingsDialog.setOnDismissListener(d->{ preferences.edit().putString("context",context.getText().toString()).apply(); settingsProviderBoxes.clear(); modelSection = null; });
        if ((client.hasEncryptedDesktop() || client.hasManualServer()) && (client.isSignedInCloud() || client.hasActiveGuest())) {
            Switch privateDesktop = new Switch(getContext());
            privateDesktop.setText(client.hasEncryptedDesktop() ? "עיבוד והדבקה במחשב המצומד בהצפנה מקצה לקצה" : "עיבוד והדבקה בשרת שהוגדר ידנית");
            privateDesktop.setChecked(client.destination() != BridgeClient.Destination.CLOUD);
            privateDesktop.setOnCheckedChangeListener((button, selected) -> {
                client.selectDesktop(selected);
                renderCloudBar();
            });
            body.addView(privateDesktop);
            body.addView(label("כשהאפשרות כבויה, ההכתבה והטקסט נשלחים לעיבוד בענן TypeBridge.", 13, BridgeUi.MUTED));
        }
        addSection(body,"חשבון וענן TypeBridge");
        if (BridgeClient.PRIVATE_PREVIEW) {
            Button link = button("חיבור לגרסת הבדיקה");
            body.addView(link, new LayoutParams(-1, dp(48)));
            link.setOnClickListener(v -> { settingsDialog.dismiss(); showPreviewConnection(); });
        } else if (client.isSignedInCloud()) {
            body.addView(label(client.isDemoAccount() ? "חשבון הדגמה של TypeBridge" : "מחובר אל Google: " + client.activeAccountEmail() + " (סנכרון אוטומטי)", 14, BridgeUi.ACCENT));
            if (!client.isDemoAccount()) {
                Button studentKeys = button("מפתחות API ו־Vercel Gateway");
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
            Button googleSignIn = ui.button("התחברות עם Google (חיבור אוטומטי)", null, true);
            LayoutParams siLp = new LayoutParams(-1, dp(50)); siLp.topMargin = dp(8);
            body.addView(googleSignIn, siLp);
            googleSignIn.setOnClickListener(v -> { settingsDialog.dismiss(); startGoogleSignInBrowser(); });
            Button demo = button("כניסה לחשבון הדגמה");
            body.addView(demo, new LayoutParams(-1, dp(48)));
            demo.setOnClickListener(v -> showDemoSignIn());
        }

        Button privacy = button("מדיניות הפרטיות");
        body.addView(privacy, new LayoutParams(-1, dp(48)));
        privacy.setOnClickListener(v -> {
            if (!BridgeClient.PRIVATE_PREVIEW) { openAccountPage("/api/privacy"); return; }
            new AlertDialog.Builder(getContext()).setTitle("פרטיות בגרסת הבדיקה")
                    .setMessage("תמלול חי שולח שמע ל-ElevenLabs וטקסט לבדיקה ב-Gemini. במקרה הצורך ההקלטה המלאה נשלחת לתמלול. עריכה ותרגום רגיל משתמשים ב-OpenAI. תרגום מהיר שולח טקסט ל-Qwen. תרגום במכשיר משתמש במודלים מקומיים לאחר הורדה. שרת הבדיקה אינו שומר היסטוריה. הטיוטות וההקלטות נשמרות במכשיר.")
                    .setPositiveButton("סגירה", null).show();
        });
        Button deletion = button("בקשת מחיקת חשבון TypeBridge והנתונים שלו");
        if (!BridgeClient.PRIVATE_PREVIEW) body.addView(deletion, new LayoutParams(-1, dp(48)));
        deletion.setOnClickListener(v -> openAccountPage("/api/account-deletion"));

        addSection(body,"חיבור למחשב");
        Button scan=button("סריקת QR וחיבור ללא כבל"); body.addView(scan,new LayoutParams(-1,dp(52)));
        scan.setOnClickListener(v->getContext().startActivity(new Intent(getContext(),PairActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)));
        if (client.hasActiveGuest()) {
            Button discGuest = ui.button("ניתוק מחיבור אורח (" + client.guestHostName() + ")", null, false);
            discGuest.setTextColor(Color.WHITE);
            discGuest.setBackground(ui.surface(BridgeUi.CORAL, 18));
            LayoutParams dgLp = new LayoutParams(-1, dp(48)); dgLp.topMargin = dp(10);
            body.addView(discGuest, dgLp);
            discGuest.setOnClickListener(v -> disconnectActiveGuest());
        }
        TextView connected=label(connectionStatus.getText().toString(),14,BridgeUi.ACCENT); body.addView(connected);
        Button advanced=button("פרטי חיבור מתקדמים"); LayoutParams space=new LayoutParams(-1,dp(48)); space.topMargin=dp(12); body.addView(advanced,space);
        LinearLayout connection=ui.column(); connection.setVisibility(GONE);
        advanced.setOnClickListener(v->connection.setVisibility(connection.getVisibility()==GONE?VISIBLE:GONE)); body.addView(connection);
        EditText url=ui.field("כתובת השרת",1); url.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI); url.setTextDirection(TEXT_DIRECTION_LTR); url.setText(client.url()); connection.addView(url);
        EditText token=ui.field("קוד חיבור",1); token.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD); token.setTextDirection(TEXT_DIRECTION_LTR); if (!client.usingPreview()) token.setText(client.token()); connection.addView(token);
        Button connect=button("שמירה ובדיקת חיבור"); connection.addView(connect,new LayoutParams(-1,dp(48)));
        connect.setOnClickListener(v->{
            try { client.save(url.getText().toString().trim(),token.getText().toString().trim()); connected.setText("החיבור נשמר. בודק את המחשב…"); }
            catch(RuntimeException error) { connected.setText("יש להזין כתובת תקינה וקוד חיבור."); }
        });
        Button ime=button("מקלדת TypeBridge, הכתבה צפה והרשאות"); body.addView(ime,space);
        ime.setOnClickListener(v->new AlertDialog.Builder(getContext()).setTitle("מקלדת, הכתבה צפה והרשאות")
            .setItems(new String[]{"הרשאת מיקרופון","1. הפעלת מקלדת TypeBridge","2. בחירת מקלדת TypeBridge","3. הפעלת כפתור הכתבה צף בכל מקלדת (נגישות)"},(d,index)->{
                if(index==0) requestPermission.run();
                else if(index==1) getContext().startActivity(new Intent(android.provider.Settings.ACTION_INPUT_METHOD_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                else if(index==2) ((InputMethodManager)getContext().getSystemService(Context.INPUT_METHOD_SERVICE)).showInputMethodPicker();
                else showAccessibilityDisclosure();
            }).show());
        TextView version=label("TypeBridge " + BuildConfig.VERSION_NAME,11,BridgeUi.MUTED); version.setGravity(Gravity.CENTER); version.setPadding(0,dp(20),0,0); body.addView(version);
        ScrollView scroll=new ScrollView(getContext()); scroll.setFillViewport(true); scroll.addView(body); settingsDialog.setContentView(scroll);
        Window window=settingsDialog.getWindow();
        if(window!=null) {
            window.setBackgroundDrawableResource(android.R.color.transparent); window.setGravity(Gravity.BOTTOM);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        settingsDialog.show();
        if(window!=null) {
            window.getDecorView().setPadding(0,dp(24),0,0);
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT);
        }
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
        if (modelSection == null) return;
        modelSection.removeAllViews();
        if (!client.isSignedInCloud() || client.isDemoAccount() || modelSettings == null
                || !modelSettings.optBoolean("connected")) return;
        addSection(modelSection, "מודל תרגום ומהירות (OpenAI / Vercel Gateway)");
        if (modelOptions == null) {
            String message = loadingModelOptions ? "טוען אפשרויות מהענן…" : "האפשרויות אינן זמינות. פתחו שוב את ההגדרות כדי לנסות שנית.";
            modelSection.addView(label(message, 13, BridgeUi.MUTED));
            return;
        }
        addModelOption("מודל תרגום וליטוש", "translationModel", modelOptions.models);
        addModelOption("מאמץ חשיבה בתרגום", "translationEffort", modelOptions.efforts);
        addModelOption("מהירות עיבוד", "translationSpeed", modelOptions.speeds);
    }

    private void addModelOption(String title, String field, Map<String, String> options) {
        if (options.isEmpty()) return;
        String current = modelSettings.optString(field);
        Button pick = button(title + ": " + current);
        LayoutParams lp = new LayoutParams(-1, dp(46));
        lp.bottomMargin = dp(6);
        modelSection.addView(pick, lp);
        pick.setOnClickListener(v -> {
            List<String> values = new ArrayList<>(options.keySet());
            String[] labels = options.values().toArray(new String[0]);
            new AlertDialog.Builder(getContext())
                    .setTitle(title)
                    .setSingleChoiceItems(labels, values.indexOf(current), (dialog, which) -> {
                        dialog.dismiss();
                        saveModelSetting(field, values.get(which));
                    })
                    .setNegativeButton("ביטול", null)
                    .show();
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
