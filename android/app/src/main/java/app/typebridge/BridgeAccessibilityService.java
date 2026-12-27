package app.typebridge;

import android.Manifest;
import android.accessibilityservice.AccessibilityService;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Accessibility-powered Gboard-style Material 3 floating dictation pill.
 * Appears automatically whenever an editable text field is focused while another keyboard
 * is active, records audio on tap, transcribes via TypeBridge, and inserts text directly
 * at the cursor without ever capturing placeholder hints such as "Message".
 */
@android.annotation.SuppressLint({"SetTextI18n", "ClickableViewAccessibility"})
public final class BridgeAccessibilityService extends AccessibilityService {
    static final String AUTO_PASTE_LABEL = "TypeBridgeAutoPaste";

    private static final Set<String> KNOWN_PLACEHOLDERS = new HashSet<>(Arrays.asList(
            "message",
            "message...",
            "message…",
            "type a message",
            "type a message...",
            "write a message",
            "write a message...",
            "send a message",
            "text message",
            "rcs message",
            "add a caption...",
            "add a comment...",
            "search",
            "search...",
            "ask anything",
            "ask gemini",
            "reply",
            "reply...",
            "הודעה",
            "הודעה...",
            "כתיבת הודעה",
            "כתוב הודעה",
            "כתבו הודעה",
            "הקלד הודעה",
            "חיפוש",
            "שאל כל דבר"
    ));

    private WindowManager windowManager;
    private WindowManager.LayoutParams overlayParams;
    private LinearLayout pillRoot;
    private ImageView micIconView;
    private TextView labelView;
    private ImageView cancelIconView;
    private LevelBars levelBars;

    private BridgeUi ui;
    private BridgeClient client;
    private SharedPreferences options;
    private TranscriptHistory history;
    private AudioCapture capture;
    private SilenceTimer silence;
    private Handler handler;
    private ExecutorService executor;
    private ScreenRecordingGuard screenGuard;

    private AccessibilityNodeInfo activeEditableNode;
    private AccessibilityNodeInfo lastEditableNode;
    private boolean overlayAttached = false;
    private boolean recording = false;
    private boolean busy = false;
    private DictationTask activeTask;
    private String inputWarning = "";
    private boolean destroyed = false;
    private long recordingStarted = 0L;

    static String stripInvisibleBidi(CharSequence cs) {
        if (cs == null || cs.length() == 0) return "";
        StringBuilder sb = new StringBuilder(cs.length());
        for (int i = 0; i < cs.length(); i++) {
            char ch = cs.charAt(i);
            if ((ch >= '\u200B' && ch <= '\u200F')
                    || (ch >= '\u202A' && ch <= '\u202E')
                    || (ch >= '\u2060' && ch <= '\u2069')
                    || ch == '\uFEFF') {
                continue;
            }
            sb.append(ch);
        }
        return sb.toString();
    }

    static boolean isKnownInputPlaceholder(String candidate) {
        if (candidate == null) return false;
        String normalized = stripInvisibleBidi(candidate).trim().toLowerCase(Locale.ROOT);
        if (normalized.isEmpty()) return false;
        if (KNOWN_PLACEHOLDERS.contains(normalized)) return true;
        int end = normalized.length();
        while (end > 0) {
            char ch = normalized.charAt(end - 1);
            if (ch == '.' || ch == '\u2026' || Character.isWhitespace(ch)) {
                end--;
            } else {
                break;
            }
        }
        String stripped = normalized.substring(0, end);
        return !stripped.isEmpty() && KNOWN_PLACEHOLDERS.contains(stripped);
    }

    /**
     * Distinguishes real user-entered field text from placeholder hints across standard EditText,
     * WhatsApp WaEditText, Telegram EditTextCaption, Jetpack Compose BasicTextField, and WebViews.
     */
    static String sanitizeEditableText(
            CharSequence rawText,
            CharSequence rawHint,
            boolean showingHint,
            int selStart,
            int selEnd,
            boolean matchesNonEditableChild) {
        if (showingHint || rawText == null) return "";
        String cleanText = stripInvisibleBidi(rawText);
        if (cleanText.trim().isEmpty()) return "";

        String cleanHint = stripInvisibleBidi(rawHint);
        if (!cleanHint.trim().isEmpty() && cleanText.trim().equalsIgnoreCase(cleanHint.trim())) {
            return "";
        }

        boolean noForwardCursor = selStart <= 0 && selEnd <= 0;
        if (noForwardCursor && matchesNonEditableChild) {
            return "";
        }
        if (noForwardCursor && isKnownInputPlaceholder(cleanText)) {
            return "";
        }
        return rawText.toString();
    }

    static String extractVerifiedRealText(AccessibilityNodeInfo node) {
        if (node == null) return "";
        if (node.isShowingHintText()) return "";
        CharSequence rawText = node.getText();
        if (rawText == null || rawText.length() == 0) return "";
        CharSequence rawHint = node.getHintText();
        int selStart = node.getTextSelectionStart();
        int selEnd = node.getTextSelectionEnd();

        boolean matchesChildLabel = false;
        String trimmedClean = stripInvisibleBidi(rawText).trim();
        int children = node.getChildCount();
        if (children > 0 && selStart <= 0 && selEnd <= 0 && !trimmedClean.isEmpty()) {
            for (int i = 0; i < children; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child == null) continue;
                try {
                    if (!child.isEditable() && child.getText() != null) {
                        String childClean = stripInvisibleBidi(child.getText()).trim();
                        if (trimmedClean.equalsIgnoreCase(childClean)) {
                            matchesChildLabel = true;
                            break;
                        }
                    }
                } finally {
                    child.recycle();
                }
            }
        }
        return sanitizeEditableText(rawText, rawHint, false, selStart, selEnd, matchesChildLabel);
    }

    static String composeReplacementText(String verifiedExisting, int selStart, int selEnd, String dictatedText) {
        String existing = verifiedExisting == null ? "" : verifiedExisting;
        if (existing.isEmpty()) {
            return dictatedText;
        }
        if (selStart >= 0 && selStart <= existing.length() && selEnd >= 0 && selEnd <= existing.length()) {
            int start = Math.min(selStart, selEnd);
            int end = Math.max(selStart, selEnd);
            String prefix = (start > 0 && !Character.isWhitespace(existing.charAt(start - 1))) ? " " : "";
            String suffix = (end < existing.length() && !Character.isWhitespace(existing.charAt(end))) ? " " : "";
            return existing.substring(0, start) + prefix + dictatedText + suffix + existing.substring(end);
        }
        String prefix = !Character.isWhitespace(existing.charAt(existing.length() - 1)) ? " " : "";
        return existing + prefix + dictatedText;
    }

    private final Runnable checkFocusHidden = () -> {
        if (destroyed || recording || busy) return;
        AccessibilityNodeInfo current = findFocusedEditable();
        if (current != null && !isTypeBridgeImeSelected()) {
            activeEditableNode = current;
            lastEditableNode = current;
            showPill();
        } else {
            activeEditableNode = null;
            hidePill();
        }
    };

    private final Runnable recordingTick = new Runnable() {
        @Override public void run() {
            if (!recording || destroyed) return;
            if (screenGuard != null) screenGuard.onRecordingTick();
            if (!recording || destroyed) return;
            long now = SystemClock.elapsedRealtime();
            long secs = (now - recordingStarted) / 1000L;
            int amp = capture.amplitude();
            if (silence.observe(now, amp) && options.getBoolean("auto-stop-silence", false)) {
                stopAndInsert(false);
                return;
            }
            float norm = amp < 0 ? 0.12f : Math.min(1f, (float) Math.sqrt(amp / 32767f));
            if (!inputWarning.equals(capture.warning())) {
                inputWarning = capture.warning();
                updatePillVisuals();
            }
            levelBars.push(inputWarning.isEmpty() ? norm : 0);
            labelView.setText(inputWarning.isEmpty() ? LanguageCatalog.formatElapsedSeconds(secs) + " · הדבק" : inputWarning);
            handler.postDelayed(this, 90);
        }
    };

    private final Runnable returnToIdleSoon = () -> {
        if (destroyed || recording || busy) return;
        updatePillVisuals();
        handler.postDelayed(checkFocusHidden, 200);
    };

    private final Runnable cloudIncomingPoll = new Runnable() {
        @Override public void run() {
            if (destroyed) return;
            if (!recording && !busy && client != null && client.isSignedInCloud()) {
                AccessibilityNodeInfo rootWin = getRootInActiveWindow();
                boolean inOwnApp = rootWin != null && getPackageName().contentEquals(rootWin.getPackageName() == null ? "" : rootWin.getPackageName());
                if (!inOwnApp) {
                    executor.execute(() -> {
                        try {
                            JSONObject poll = client.pollCloudIncoming();
                            JSONArray jobs = poll.optJSONArray("jobs");
                            if (jobs != null && jobs.length() > 0) {
                                JSONObject job = jobs.optJSONObject(0);
                                if (job != null) {
                                    String id = job.optString("id", "");
                                    String text = job.optString("text", "");
                                    if (!id.isEmpty()) {
                                        handler.post(() -> {
                                            if (destroyed) return;
                                            IncomingHandoff result = client.receiveCloudJob(job, () -> {
                                                if (recording || busy || isOwnAppWindowActive()) return IncomingHandoff.BLOCKED;
                                                return receiveCloudText(text);
                                            });
                                            executor.execute(() -> {
                                                try { client.ackCloudIncoming(job, result.state, result.reason); }
                                                catch (Exception ignored) { }
                                            });
                                            updatePillVisuals();
                                            if (result == IncomingHandoff.INSERTED) labelView.setText("הודבק מהענן");
                                            else if (result == IncomingHandoff.COPIED) labelView.setText("הועתק מהענן");
                                            else if (result == IncomingHandoff.UNCERTAIN) labelView.setText("יש לבדוק אם הטקסט הודבק");
                                            else labelView.setText("לא ניתן להדביק את הטקסט");
                                            showPill();
                                            handler.removeCallbacks(returnToIdleSoon);
                                            handler.postDelayed(returnToIdleSoon, 1800);
                                        });
                                    }
                                }
                            }
                        } catch (Exception ignored) { }
                    });
                }
            }
            handler.postDelayed(this, 2800);
        }
    };

    @Override public void onServiceConnected() {
        super.onServiceConnected();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        handler = new Handler(Looper.getMainLooper());
        executor = Executors.newFixedThreadPool(2);
        ui = new BridgeUi(this);
        client = new BridgeClient(this);
        options = getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        history = new TranscriptHistory(getSharedPreferences("draft", Context.MODE_PRIVATE), options);
        capture = new AudioCapture();
        silence = new SilenceTimer();
        screenGuard = new ScreenRecordingGuard(this, () -> stopAndInsert(true));
        buildAndAttachOverlay();
        handler.postDelayed(cloudIncomingPoll, 2500);
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (destroyed || event == null || pillRoot == null) return;
        if (isTypeBridgeImeSelected() || isOwnAppWindowActive()) {
            if (!recording && !busy) {
                activeEditableNode = null;
                hidePill();
            }
            return;
        }

        // Showing the floating button emits events from our own overlay.
        // They do not change the focused field in the underlying application.
        if (getPackageName().contentEquals(event.getPackageName() == null ? "" : event.getPackageName())) return;

        int type = event.getEventType();
        if (type == AccessibilityEvent.TYPE_VIEW_FOCUSED || type == AccessibilityEvent.TYPE_VIEW_CLICKED) {
            AccessibilityNodeInfo source = event.getSource();
            if (source != null && source.isEditable() && !source.isPassword() && !isOwnAppNode(source)) {
                activeEditableNode = source;
                lastEditableNode = source;
                handler.removeCallbacks(checkFocusHidden);
                showPill();
                return;
            }
        }

        AccessibilityNodeInfo focused = findFocusedEditable();
        if (focused != null) {
            activeEditableNode = focused;
            lastEditableNode = focused;
            handler.removeCallbacks(checkFocusHidden);
            showPill();
        } else if (!recording && !busy) {
            handler.removeCallbacks(checkFocusHidden);
            handler.postDelayed(checkFocusHidden, 300);
        }
    }

    @Override public void onInterrupt() {
        cancelRecording();
    }

    @Override public void onDestroy() {
        destroyed = true;
        stopAndPersistPendingOnly();
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (executor != null) executor.shutdownNow();
        if (overlayAttached && windowManager != null && pillRoot != null) {
            try { windowManager.removeView(pillRoot); } catch (Exception ignored) { }
            overlayAttached = false;
        }
        super.onDestroy();
    }

    private boolean isOwnAppNode(AccessibilityNodeInfo node) {
        if (node == null) return false;
        CharSequence pkg = node.getPackageName();
        return pkg != null && getPackageName().contentEquals(pkg);
    }

    private boolean isOwnAppWindowActive() {
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION && window.isFocused()) {
                return isOwnAppNode(window.getRoot());
            }
        }
        return false;
    }

    private AccessibilityNodeInfo findFocusedEditable() {
        AccessibilityNodeInfo focused = findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focused != null && focused.isEditable() && !focused.isPassword() && !isOwnAppNode(focused)) return focused;
        return null;
    }

    private boolean isTypeBridgeImeSelected() {
        try {
            String ime = Settings.Secure.getString(getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
            return ime != null && ime.startsWith(getPackageName() + "/");
        } catch (Exception ignored) {
            return false;
        }
    }

    private void buildAndAttachOverlay() {
        float density = getResources().getDisplayMetrics().density;
        int dp8 = Math.round(8 * density);
        int dp12 = Math.round(12 * density);
        int iconPx = Math.round(18 * density);

        pillRoot = new LinearLayout(this);
        pillRoot.setOrientation(LinearLayout.HORIZONTAL);
        pillRoot.setGravity(Gravity.CENTER_VERTICAL);
        pillRoot.setPadding(dp12, dp8, dp12, dp8);
        pillRoot.setElevation(8 * density);
        pillRoot.setVisibility(View.GONE);

        micIconView = new ImageView(this);
        micIconView.setScaleType(ImageView.ScaleType.FIT_CENTER);
        LinearLayout.LayoutParams micLp = new LinearLayout.LayoutParams(iconPx, iconPx);
        micLp.setMargins(0, 0, Math.round(6 * density), 0);
        pillRoot.addView(micIconView, micLp);

        levelBars = new LevelBars(this);
        levelBars.setVisibility(View.GONE);
        LinearLayout.LayoutParams waveLp = new LinearLayout.LayoutParams(Math.round(38 * density), Math.round(18 * density));
        waveLp.setMargins(0, 0, Math.round(6 * density), 0);
        pillRoot.addView(levelBars, waveLp);

        labelView = new TextView(this);
        labelView.setText("הכתבה");
        labelView.setTextSize(13f);
        labelView.setTypeface(ui.medium);
        pillRoot.addView(labelView);

        cancelIconView = new ImageView(this);
        cancelIconView.setScaleType(ImageView.ScaleType.FIT_CENTER);
        cancelIconView.setVisibility(View.GONE);
        int pad4 = Math.round(3 * density);
        cancelIconView.setPadding(Math.round(8 * density), pad4, pad4, pad4);
        cancelIconView.setOnClickListener(v -> {
            if (activeTask != null) {
                activeTask.cancel();
                activeTask = null;
                busy = false;
                updatePillVisuals();
            } else cancelRecording();
            labelView.setText("בוטל");
            handler.removeCallbacks(returnToIdleSoon);
            handler.postDelayed(returnToIdleSoon, 1000);
        });
        pillRoot.addView(cancelIconView, new LinearLayout.LayoutParams(Math.round(36 * density), Math.round(32 * density)));

        updatePillVisuals();

        overlayParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        overlayParams.gravity = Gravity.BOTTOM | Gravity.END;
        overlayParams.x = Math.round(16 * density);
        overlayParams.y = Math.round(320 * density);

        attachDragAndTapHandler(density);

        try {
            windowManager.addView(pillRoot, overlayParams);
            overlayAttached = true;
        } catch (Exception ignored) {
            overlayAttached = false;
        }
    }

    private void attachDragAndTapHandler(float density) {
        final float touchSlop = 8 * density;
        final float[] downRaw = new float[2];
        final int[] startPos = new int[2];
        final boolean[] moved = new boolean[1];

        pillRoot.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downRaw[0] = event.getRawX();
                    downRaw[1] = event.getRawY();
                    startPos[0] = overlayParams.x;
                    startPos[1] = overlayParams.y;
                    moved[0] = false;
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getRawX() - downRaw[0];
                    float dy = event.getRawY() - downRaw[1];
                    if (!moved[0] && Math.hypot(dx, dy) > touchSlop) moved[0] = true;
                    if (moved[0] && overlayAttached) {
                        overlayParams.x = Math.max(0, startPos[0] - Math.round(dx));
                        overlayParams.y = Math.max(40, startPos[1] - Math.round(dy));
                        try { windowManager.updateViewLayout(pillRoot, overlayParams); } catch (Exception ignored) { }
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    if (!moved[0]) onPillTapped();
                    return true;
            }
            return false;
        });
    }

    static int computeOverlayFlags(int currentFlags, boolean keepScreenAwake) {
        if (keepScreenAwake) {
            return currentFlags | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        }
        return currentFlags & ~WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
    }

    private void setOverlayKeepScreenAwake(boolean awake) {
        if (pillRoot != null) {
            pillRoot.setKeepScreenOn(awake);
        }
        if (overlayParams != null) {
            int updated = computeOverlayFlags(overlayParams.flags, awake);
            if (updated != overlayParams.flags) {
                overlayParams.flags = updated;
                if (overlayAttached && windowManager != null && pillRoot != null) {
                    try { windowManager.updateViewLayout(pillRoot, overlayParams); } catch (Exception ignored) { }
                }
            }
        }
    }

    private void appendToSavedAppDraft(String text) {
        try {
            SharedPreferences appDraft = getSharedPreferences("draft", MODE_PRIVATE);
            String existing = appDraft.getString("text", "").trim();
            String combined = existing.isEmpty() ? text : (existing + "\n\n" + text);
            appDraft.edit().putString("text", combined).putString("sent", "").apply();
        } catch (Exception ignored) {
        }
    }

    private void stopAndPersistPendingOnly() {
        if (!recording) return;
        recording = false;
        if (screenGuard != null) screenGuard.stop(null, pillRoot);
        setOverlayKeepScreenAwake(false);
        if (handler != null) handler.removeCallbacks(recordingTick);
        try {
            AudioCapture.Recording audio = capture.stop(silence);
            String modeStr = new String[]{"dictation", "translate", "polish"}[Math.max(0, Math.min(2, options.getInt("mode", 0)))];
            VoicePanel.savePendingDraft(
                    getSharedPreferences("draft", MODE_PRIVATE),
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

    private void onPillTapped() {
        if (busy) return;
        if (recording) {
            stopAndInsert(false);
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            labelView.setText("נדרש אישור מיקרופון");
            startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return;
        }
        if (!client.hasAuth()) {
            labelView.setText("יש להתחבר בהגדרות");
            startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return;
        }
        try {
            handler.removeCallbacks(returnToIdleSoon);
            inputWarning = "";
            capture.start(this, client.recordingDestination().scope(), () -> stopAndInsert(false));
            recording = true;
            recordingStarted = SystemClock.elapsedRealtime();
            silence.reset(recordingStarted);
            if (screenGuard != null) screenGuard.start(null, pillRoot);
            setOverlayKeepScreenAwake(true);
            updatePillVisuals();
            handler.post(recordingTick);
        } catch (InputSignal.Muted muted) {
            labelView.setTextColor(InputSignal.RED);
            labelView.setText(InputSignal.MUTED);
            handler.postDelayed(returnToIdleSoon, 3000);
        } catch (Exception err) {
            labelView.setText("שגיאת מיקרופון");
            handler.postDelayed(returnToIdleSoon, 1600);
        }
    }

    private void stopAndInsert(boolean fromScreenOffLimit) {
        if (!recording) return;
        recording = false;
        if (screenGuard != null) screenGuard.stop(null, pillRoot);
        setOverlayKeepScreenAwake(false);
        handler.removeCallbacks(recordingTick);
        final AudioCapture.Recording audio;
        try {
            audio = capture.stop(silence);
        } catch (Exception err) {
            updatePillVisuals();
            labelView.setText(err instanceof AudioSegments.NoRecordedAudio ? "לא נקלט שמע" : "קצר מדי");
            handler.postDelayed(returnToIdleSoon, 1200);
            return;
        }

        final String reqId = UUID.randomUUID().toString();
        final String modeStr = new String[]{"dictation", "translate", "polish"}[Math.max(0, Math.min(2, options.getInt("mode", 0)))];
        final String lang = LanguageCatalog.getSpokenLanguage(options);
        final String target = LanguageCatalog.getTargetLanguage(options);
        final String context = options.getString("context", "");
        final JSONArray providers = selectedProviders();
        final SharedPreferences appDraft = getSharedPreferences("draft", MODE_PRIVATE);

        String previous = "";
        boolean saved = false;
        try {
            previous = VoicePanel.savePendingDraft(appDraft, audio, reqId, modeStr, lang, target, context, providers, true);
            saved = true;
        } catch (Exception ignored) { }
        if (audio.interrupted()) {
            updatePillVisuals();
            labelView.setTextColor(InputSignal.RED);
            labelView.setText(saved ? "נקטע · נשמר באפליקציה" : "נקטע · השמירה נכשלה");
            handler.postDelayed(returnToIdleSoon, 3000);
            return;
        }

        busy = true;
        updatePillVisuals();
        DictationTask task = new DictationTask(this, appDraft, audio, previous);
        activeTask = task;
        task.execute(executor, () -> {
            try {
                JSONObject res = client.transcribe(audio, reqId, modeStr, lang, target, context, providers, (done, total) -> {});
                String text = res.optString("output", "").trim();
                task.post(() -> {
                    activeTask = null;
                    if ("translate".equals(modeStr) && !res.optBoolean("transformed")) {
                        VoicePanel.saveCompleted(this, appDraft, res.optString("transcript", text), true, audio.file());
                        if (!destroyed) {
                            busy = false;
                            updatePillVisuals();
                            labelView.setText("התרגום נכשל · המקור נשמר");
                            handler.postDelayed(returnToIdleSoon, 3000);
                        }
                        return;
                    }
                    if (destroyed) {
                        if (!text.isEmpty()) {
                            copyToClipboard(text);
                            appendToSavedAppDraft(text);
                        }
                        CaptureStorage.complete(this, appDraft, appDraft.edit(), audio.file());
                        return;
                    }
                    busy = false;
                    if (text.isEmpty()) {
                        updatePillVisuals();
                        labelView.setText(fromScreenOffLimit ? "נעצר (5 דק׳)" : "לא זוהה דיבור");
                    } else {
                        boolean screenInteractive = ScreenRecordingGuard.isDeviceInteractive(this)
                                && !ScreenRecordingGuard.isKeyguardLocked(this);
                        boolean inserted = !fromScreenOffLimit && screenInteractive && insertIntoFocusedNode(text);
                        if (!inserted) {
                            copyToClipboard(text);
                            appendToSavedAppDraft(text);
                        }
                        updatePillVisuals();
                        labelView.setText(inserted ? "הודבק" : (fromScreenOffLimit ? "נשמר (5 דק׳) · הועתק" : "נשמר והועתק ללוח"));
                        try {
                            history.save(new JSONObject()
                                .put("id", reqId)
                                .put("text", text)
                                .put("transcript", res.optString("transcript", text))
                                .put("createdAt", System.currentTimeMillis())
                                .put("delivered", inserted), false);
                        } catch (Exception ignored) { }
                    }
                    CaptureStorage.complete(this, appDraft, appDraft.edit(), audio.file());
                    handler.removeCallbacks(returnToIdleSoon);
                    handler.postDelayed(returnToIdleSoon, fromScreenOffLimit ? 4000 : 1800);
                });
            } catch (Exception err) {
                task.post(() -> {
                    activeTask = null;
                    if (destroyed) return;
                    busy = false;
                    updatePillVisuals();
                    labelView.setText("שגיאה · נשמר באפליקציה");
                    handler.removeCallbacks(returnToIdleSoon);
                    handler.postDelayed(returnToIdleSoon, 2200);
                });
            }
        });
    }

    private boolean insertIntoFocusedNode(String dictatedText) {
        AccessibilityNodeInfo node = findFocusedEditable();
        boolean restoredFocus = false;
        if (node == null && activeEditableNode != null) {
            if (activeEditableNode.refresh() && activeEditableNode.isEditable() && !activeEditableNode.isPassword()) {
                node = activeEditableNode;
                restoredFocus = true;
            }
        }
        if (node == null && lastEditableNode != null) {
            if (lastEditableNode.refresh() && lastEditableNode.isEditable() && !lastEditableNode.isPassword()) {
                node = lastEditableNode;
                restoredFocus = true;
            }
        }
        if (node == null) return false;
        if (restoredFocus) {
            node.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        }
        return insertAtNode(node, dictatedText);
    }

    private boolean insertAtNode(AccessibilityNodeInfo node, String dictatedText) {
        String verifiedExisting = extractVerifiedRealText(node);
        int selStart = node.getTextSelectionStart();
        int selEnd = node.getTextSelectionEnd();

        // Primary path: native ACTION_PASTE directly at the host editor's real cursor.
        // This never reads placeholder text ("Message") into the buffer and preserves rich spans/mentions.
        String pastePayload = dictatedText;
        if (!verifiedExisting.isEmpty() && selStart > 0 && selStart <= verifiedExisting.length()) {
            int insertPos = Math.min(selStart, selEnd >= 0 ? selEnd : selStart);
            if (insertPos > 0 && insertPos <= verifiedExisting.length()
                    && !Character.isWhitespace(verifiedExisting.charAt(insertPos - 1))) {
                pastePayload = " " + dictatedText;
            }
        } else if (!verifiedExisting.isEmpty() && selStart < 0
                && !Character.isWhitespace(verifiedExisting.charAt(verifiedExisting.length() - 1))) {
            pastePayload = " " + dictatedText;
        }

        if (pasteWithClipboardRestore(node, pastePayload, false)) {
            return true;
        }

        // Fallback path for custom views without ACTION_PASTE: use verifiedExisting (never placeholder text).
        String newFullText = composeReplacementText(verifiedExisting, selStart, selEnd, dictatedText);
        int targetCursor = newFullText.length();
        if (!verifiedExisting.isEmpty() && selStart >= 0 && selStart <= verifiedExisting.length()
                && selEnd >= 0 && selEnd <= verifiedExisting.length()) {
            int start = Math.min(selStart, selEnd);
            String prefix = (start > 0 && !Character.isWhitespace(verifiedExisting.charAt(start - 1))) ? " " : "";
            targetCursor = Math.min(newFullText.length(), start + prefix.length() + dictatedText.length());
        }

        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, newFullText);
        if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            Bundle sel = new Bundle();
            sel.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, targetCursor);
            sel.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, targetCursor);
            node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, sel);
            return true;
        }

        return false;
    }

    private IncomingHandoff receiveCloudText(String text) {
        AccessibilityNodeInfo field = findFocusedEditable();
        if (field != null && !text.isEmpty()) {
            CharSequence content = field.getText();
            String existing = field.isShowingHintText() || content == null ? "" : content.toString();
            int start = Math.min(field.getTextSelectionStart(), field.getTextSelectionEnd());
            int end = Math.max(field.getTextSelectionStart(), field.getTextSelectionEnd());
            if (start >= 0 && end <= existing.length()) {
                String payload = start > 0 && !Character.isWhitespace(existing.charAt(start - 1)) ? " " + text : text;
                // ACTION_PASTE edits only the selection. A whole-field write could truncate an unrelated suffix.
                if (pasteWithClipboardRestore(field, payload, true)) {
                    if (existing.length() > 8192 || payload.length() > 8192) return IncomingHandoff.UNCERTAIN;
                    String expected = existing.substring(0, start) + payload + existing.substring(end);
                    if (!field.refresh() || !field.equals(findFocusedEditable()) || field.isShowingHintText()) return IncomingHandoff.UNCERTAIN;
                    CharSequence after = field.getText();
                    return after != null && expected.contentEquals(after)
                            && field.getTextSelectionStart() == start + payload.length()
                            && field.getTextSelectionEnd() == start + payload.length()
                            ? IncomingHandoff.INSERTED : IncomingHandoff.UNCERTAIN;
                }
            }
        }
        return IncomingHandoff.standbyCopy(text, value -> IncomingHandoff.copy(this, value));
    }

    private boolean pasteWithClipboardRestore(AccessibilityNodeInfo node, String payload, boolean requireMarker) {
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard == null) return false;

        ClipData backup = null;
        try {
            if (clipboard.hasPrimaryClip()) {
                backup = clipboard.getPrimaryClip();
            }
        } catch (Exception ignored) {
        }

        ClipData staged = ClipData.newPlainText(AUTO_PASTE_LABEL, payload);
        if (Build.VERSION.SDK_INT >= 33) {
            PersistableBundle extras = new PersistableBundle();
            extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, false);
            staged.getDescription().setExtras(extras);
        }
        try {
            if (requireMarker) {
                if (!IncomingHandoff.writeMarkedClip(clipboard, staged)) return false;
            } else {
                clipboard.setPrimaryClip(staged);
            }
        } catch (RuntimeException denied) {
            return false;
        }

        boolean pasted = node.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        final ClipData savedBackup = backup;
        if (pasted && handler != null) {
            handler.postDelayed(() -> {
                try {
                    ClipData cur = clipboard.getPrimaryClip();
                    CharSequence curLabel = (cur != null && cur.getDescription() != null) ? cur.getDescription().getLabel() : null;
                    if (curLabel != null && AUTO_PASTE_LABEL.contentEquals(curLabel)) {
                        if (savedBackup != null) {
                            clipboard.setPrimaryClip(savedBackup);
                        } else if (Build.VERSION.SDK_INT >= 28) {
                            clipboard.clearPrimaryClip();
                        }
                    }
                } catch (Exception ignored) {
                }
            }, 650);
        }
        return pasted;
    }

    private void copyToClipboard(String text) {
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("TypeBridge", text));
    }

    private JSONArray selectedProviders() {
        JSONArray checked = new JSONArray();
        for (String id : new String[]{"elevenlabs", "gemini", "qwen"}) {
            if (client.providerChecked(options, id)) checked.put(id);
        }
        if (checked.length() == 0) checked.put(client.defaultSpeechProvider());
        return checked;
    }

    private void cancelRecording() {
        if (recording) {
            recording = false;
            if (screenGuard != null) screenGuard.stop(null, pillRoot);
            setOverlayKeepScreenAwake(false);
            if (handler != null) handler.removeCallbacks(recordingTick);
            if (capture != null) capture.cancel();
            updatePillVisuals();
        }
    }

    private void showPill() {
        if (pillRoot != null && pillRoot.getVisibility() != View.VISIBLE) {
            updatePillVisuals();
            pillRoot.setVisibility(View.VISIBLE);
        }
    }

    private void hidePill() {
        if (pillRoot != null && pillRoot.getVisibility() != View.GONE) {
            pillRoot.setVisibility(View.GONE);
        }
    }

    private void updatePillVisuals() {
        if (pillRoot == null) return;
        float density = getResources().getDisplayMetrics().density;
        BridgeUi.GboardPalette pal = BridgeUi.resolveGboardPalette(this, 2);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(22 * density);

        if (recording) {
            boolean warning = !inputWarning.isEmpty();
            bg.setColor(warning ? InputSignal.RED : pal.actionKeyBg);
            micIconView.setVisibility(View.GONE);
            levelBars.setColors(pal.actionKeyFg, pal.actionKeyFg);
            levelBars.setVisibility(View.VISIBLE);
            cancelIconView.setImageDrawable(new BridgeUi.Icon("close", pal.actionKeyFg));
            cancelIconView.setContentDescription("ביטול ההקלטה");
            cancelIconView.setVisibility(View.VISIBLE);
            labelView.setTextColor(warning ? Color.WHITE : pal.actionKeyFg);
            labelView.setText(warning ? inputWarning : "0:00 · הדבק");
        } else if (busy) {
            bg.setColor(pal.cardBg);
            bg.setStroke(Math.max(1, Math.round(1f * density)), pal.cardStroke);
            micIconView.setImageDrawable(new BridgeUi.Icon("spark", pal.actionKeyBg));
            micIconView.setVisibility(View.VISIBLE);
            levelBars.setVisibility(View.GONE);
            cancelIconView.setImageDrawable(new BridgeUi.Icon("close", pal.label));
            cancelIconView.setContentDescription("ביטול התמלול");
            cancelIconView.setVisibility(View.VISIBLE);
            labelView.setTextColor(pal.label);
            labelView.setText("מתמלל...");
        } else {
            bg.setColor(pal.cardBg);
            bg.setStroke(Math.max(1, Math.round(1f * density)), pal.cardStroke);
            micIconView.setImageDrawable(new BridgeUi.Icon("mic", pal.actionKeyBg));
            micIconView.setVisibility(View.VISIBLE);
            levelBars.setVisibility(View.GONE);
            cancelIconView.setVisibility(View.GONE);
            labelView.setTextColor(pal.label);
            labelView.setText("הכתבה");
        }
        pillRoot.setBackground(bg);
    }

    private static final class LevelBars extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float[] levels = new float[6];
        private int colorPrimary = Color.WHITE;
        private int colorSecondary = Color.WHITE;

        LevelBars(Context c) {
            super(c);
            paint.setStrokeCap(Paint.Cap.ROUND);
        }

        void setColors(int primary, int secondary) {
            colorPrimary = primary;
            colorSecondary = secondary;
            invalidate();
        }

        void push(float v) {
            System.arraycopy(levels, 1, levels, 0, levels.length - 1);
            levels[levels.length - 1] = v;
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth(), h = getHeight();
            if (w <= 0 || h <= 0) return;
            paint.setStrokeWidth(Math.max(3f, w / 10f));
            float step = w / (levels.length + 1);
            for (int i = 0; i < levels.length; i++) {
                paint.setColor(i % 2 == 0 ? colorPrimary : colorSecondary);
                float bh = 3f + levels[i] * (h * 0.42f);
                float x = (i + 1) * step;
                canvas.drawLine(x, h / 2f - bh, x, h / 2f + bh, paint);
            }
        }
    }
}
