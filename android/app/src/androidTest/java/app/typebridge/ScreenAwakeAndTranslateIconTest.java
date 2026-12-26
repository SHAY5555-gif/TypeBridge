package app.typebridge;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.inputmethodservice.InputMethodService;
import android.test.InstrumentationTestCase;
import android.view.View;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.widget.EditText;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

@SuppressWarnings("deprecation")
public final class ScreenAwakeAndTranslateIconTest extends InstrumentationTestCase {
    private Context context;
    private Activity activity;
    private ServerSocket server;
    private volatile boolean running;
    private volatile String nextTranscriptText = "Full continuous dictation across screen off.";
    private final AtomicInteger transcriptions = new AtomicInteger();
    private final AtomicInteger desktopSends = new AtomicInteger();
    private volatile boolean holdFirstResponse;
    private final java.util.concurrent.CountDownLatch requestReceived = new java.util.concurrent.CountDownLatch(1);
    private final java.util.concurrent.CountDownLatch allowResponse = new java.util.concurrent.CountDownLatch(1);
    private final Map<String, Map<String, ?>> savedPrefs = new LinkedHashMap<>();

    private static final class PreviewImeHost extends InputMethodService {
        EditorInfo activeInfo;
        InputConnection activeIc;

        PreviewImeHost(Context base) {
            attachBaseContext(base);
        }

        @Override public EditorInfo getCurrentInputEditorInfo() {
            return activeInfo;
        }

        @Override public InputConnection getCurrentInputConnection() {
            return activeIc;
        }
    }

    @Override protected void setUp() throws Exception {
        super.setUp();
        context = getInstrumentation().getTargetContext();
        for (String name : new String[]{"connection", "dictation-options", "draft", "keyboard-draft"}) {
            savedPrefs.put(name, new HashMap<>(context.getSharedPreferences(name, Context.MODE_PRIVATE).getAll()));
        }
        server = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
        running = true;
        Thread responder = new Thread(() -> {
            while (running) {
                try {
                    handle(server.accept());
                } catch (Exception e) {
                    if (running) throw new RuntimeException(e);
                }
            }
        });
        responder.setDaemon(true);
        responder.start();

        context.getSharedPreferences("connection", Context.MODE_PRIVATE).edit()
                .clear()
                .putString("url", "http://127.0.0.1:" + server.getLocalPort())
                .putString("token", "test-pairing-" + "x".repeat(40))
                .commit();
        SharedPreferences opts = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        opts.edit()
                .putBoolean("provider-elevenlabs", true)
                .putBoolean("provider-gemini", false)
                .putBoolean("provider-qwen", false)
                .putBoolean("instant-after-review-v1", true)
                .putInt("kb-theme", 0)
                .putInt("kb-lang", 0)
                .commit();
        LanguageCatalog.setSpokenLanguage(opts, "he");
        LanguageCatalog.setTargetLanguage(opts, "en");
        context.getSharedPreferences("draft", Context.MODE_PRIVATE).edit().clear().commit();
        context.getSharedPreferences("keyboard-draft", Context.MODE_PRIVATE).edit().clear().commit();
    }

    @Override protected void tearDown() throws Exception {
        if (activity != null) {
            getInstrumentation().runOnMainSync(() -> activity.finish());
            getInstrumentation().waitForIdleSync();
            activity = null;
        }
        running = false;
        if (server != null) server.close();
        for (Map.Entry<String, Map<String, ?>> entry : savedPrefs.entrySet()) {
            SharedPreferences.Editor ed = context.getSharedPreferences(entry.getKey(), Context.MODE_PRIVATE).edit().clear();
            for (Map.Entry<String, ?> kv : entry.getValue().entrySet()) {
                String k = kv.getKey();
                Object v = kv.getValue();
                if (v instanceof String) ed.putString(k, (String) v);
                else if (v instanceof Boolean) ed.putBoolean(k, (Boolean) v);
                else if (v instanceof Integer) ed.putInt(k, (Integer) v);
                else if (v instanceof Long) ed.putLong(k, (Long) v);
                else if (v instanceof Float) ed.putFloat(k, (Float) v);
            }
            ed.commit();
        }
        super.tearDown();
    }

    private void launchMainActivity() {
        activity = getInstrumentation().startActivitySync(
                new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        getInstrumentation().waitForIdleSync();
    }

    private View find(View root, String name) {
        if (name.contentEquals(root.getContentDescription() == null ? "" : root.getContentDescription())) return root;
        if (root instanceof TextView && name.contentEquals(((TextView) root).getText())) return root;
        if (root instanceof ViewGroup) {
            ViewGroup vg = (ViewGroup) root;
            for (int i = 0; i < vg.getChildCount(); i++) {
                View found = find(vg.getChildAt(i), name);
                if (found != null) return found;
            }
        }
        return null;
    }

    private VoicePanel findVoicePanel(View root) {
        if (root instanceof VoicePanel) return (VoicePanel) root;
        if (root instanceof ViewGroup) {
            ViewGroup vg = (ViewGroup) root;
            for (int i = 0; i < vg.getChildCount(); i++) {
                VoicePanel vp = findVoicePanel(vg.getChildAt(i));
                if (vp != null) return vp;
            }
        }
        return null;
    }

    private void click(String label) {
        getInstrumentation().runOnMainSync(() -> {
            View v = find(activity.getWindow().getDecorView(), label);
            assertNotNull("Expected view: " + label, v);
            assertTrue("Expected enabled: " + label, v.isEnabled());
            v.performClick();
        });
    }

    private void awaitButtonVisible(String label) throws Exception {
        long until = System.currentTimeMillis() + 6000;
        final boolean[] ready = {false};
        while (System.currentTimeMillis() < until && !ready[0]) {
            getInstrumentation().runOnMainSync(() -> {
                View v = find(activity.getWindow().getDecorView(), label);
                ready[0] = v != null && v.isShown() && v.isEnabled();
            });
            if (!ready[0]) Thread.sleep(60);
        }
        assertTrue("Timed out waiting for: " + label, ready[0]);
    }

    private String draftText() {
        final String[] val = {""};
        getInstrumentation().runOnMainSync(() -> {
            EditText ed = (EditText) find(activity.getWindow().getDecorView(), "טיוטה לעריכה");
            assertNotNull(ed);
            val[0] = ed.getText().toString();
        });
        return val[0];
    }

    private void awaitDraftText(String expected) throws Exception {
        long until = System.currentTimeMillis() + 8000;
        while (System.currentTimeMillis() < until && !expected.equals(draftText())) {
            Thread.sleep(60);
        }
        assertEquals(expected, draftText());
    }

    public void testKeepScreenAwakeAndShortScreenOffSurvival() throws Exception {
        assertEquals(5L * 60L * 1000L, ScreenRecordingGuard.DEFAULT_SCREEN_OFF_LIMIT_MS);

        int baseOverlayFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
        int awakeFlags = BridgeAccessibilityService.computeOverlayFlags(baseOverlayFlags, true);
        assertTrue((awakeFlags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0);
        int idleFlags = BridgeAccessibilityService.computeOverlayFlags(awakeFlags, false);
        assertEquals(0, idleFlags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        assertEquals(baseOverlayFlags, idleFlags);

        context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE).edit()
                .putBoolean("instant-after-review-v1", false).commit();
        nextTranscriptText = "שלום עולם ההקלטה המשיכה גם כשהמסך נכבה לכמה שניות.";

        launchMainActivity();
        Thread.sleep(350);

        final VoicePanel[] panelRef = new VoicePanel[1];
        getInstrumentation().runOnMainSync(() -> {
            panelRef[0] = findVoicePanel(activity.getWindow().getDecorView());
            assertNotNull(panelRef[0]);
            assertEquals(0, activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            panelRef[0].rebuildScreenGuardWithLimitForTest(4000L);
        });

        awaitButtonVisible("התחלת הקלטה");
        click("התחלת הקלטה");

        getInstrumentation().runOnMainSync(() -> {
            assertTrue(panelRef[0].isRecording());
            assertTrue(panelRef[0].getKeepScreenOn());
            assertTrue("FLAG_KEEP_SCREEN_ON must keep screen awake during recording",
                    (activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0);
        });

        Thread.sleep(600);

        // Simulate user manually locking/turning off the screen for 1.1s (< limit):
        getInstrumentation().runOnMainSync(() -> {
            panelRef[0].onHostStop();
            panelRef[0].screenGuardForTest().simulateScreenOffForTest();
            assertTrue("Recording must continue when screen turns off", panelRef[0].isRecording());
            assertTrue(panelRef[0].screenGuardForTest().isScreenOffCountdownActive());
        });

        Thread.sleep(1100);

        // Screen turns back on BEFORE the limit -> countdown cancelled, recording still live!
        getInstrumentation().runOnMainSync(() -> {
            assertTrue("Recording must still be running while screen is off", panelRef[0].isRecording());
            panelRef[0].screenGuardForTest().simulateScreenOnForTest();
            assertFalse(panelRef[0].screenGuardForTest().isScreenOffCountdownActive());
            assertTrue(panelRef[0].isRecording());
        });

        Thread.sleep(500);
        click("סיום הקלטה");

        awaitDraftText("שלום עולם ההקלטה המשיכה גם כשהמסך נכבה לכמה שניות.");
        assertEquals(1, transcriptions.get());

        getInstrumentation().runOnMainSync(() -> {
            assertFalse(panelRef[0].isRecording());
            assertFalse(panelRef[0].getKeepScreenOn());
            assertEquals("FLAG_KEEP_SCREEN_ON must clear once recording stops",
                    0, activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    public void testExpandedRecordingPromptFitsNarrowAndShortDisplays() throws Throwable {
        context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE).edit().putInt("mode", 0).apply();
        runTestOnUiThread(() -> {
            for (boolean portrait : new boolean[]{true, false}) {
                var config = new android.content.res.Configuration(context.getResources().getConfiguration());
                config.screenWidthDp = portrait ? 320 : 640;
                config.screenHeightDp = portrait ? 640 : 320;
                config.fontScale = 1.35f;
                Context scaled = context.createConfigurationContext(config);
                var panel = new VoicePanel(scaled, true, () -> {}, ignored -> false);
                try {
                    float density = scaled.getResources().getDisplayMetrics().density;
                    // Reserve the navigation edge and the pinned row on a rotated device.
                    int width = Math.round((portrait ? 320 : 544) * density);
                    panel.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                    panel.layout(0, 0, width, panel.getMeasuredHeight());
                    TextView hint = (TextView) find(panel, "נתמלל את הדברים כפי שנאמרו.");
                    if (portrait) {
                        assertEquals(View.VISIBLE, hint.getVisibility());
                        assertNotNull(hint.getLayout());
                        assertTrue(hint.getLayout().getHeight() <= hint.getHeight());
                    } else {
                        assertEquals(View.GONE, hint.getVisibility());
                        assertTrue("Keep Record visible above navigation", panel.getHeight() <= 246 * density);
                    }
                    TextView record = (TextView) find(panel, "התחלת הקלטה");
                    assertEquals(0, record.getLayout().getEllipsisCount(0));
                    if (portrait) {
                        int initialHeight = panel.getHeight();
                        TextView message = (TextView) find(panel, "אפשר לערוך את הטיוטה לפני ההכנסה לשדה.");
                        message.setText("בוטל");
                        panel.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                        assertTrue("A short notice must not move the controls by a line",
                                Math.abs(initialHeight - panel.getMeasuredHeight()) <= 3 * density);
                    }
                } finally {
                    panel.dispose();
                }
            }
        });
    }

    public void testExpandedKeyboardHintFollowsTheSelectedAction() throws Throwable {
        var options = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        options.edit().putInt("mode", 0).apply();
        LanguageCatalog.setTargetLanguage(options, "zh");
        runTestOnUiThread(() -> {
            var panel = new VoicePanel(context, true, () -> {}, ignored -> false);
            try {
                assertNotNull(find(panel, "נתמלל את הדברים כפי שנאמרו."));
                assertNotNull(find(panel, "אפשר לערוך את הטיוטה לפני ההכנסה לשדה."));
                options.edit().putInt("mode", 1).apply();
                panel.refreshChoices();
                assertNotNull(find(panel, "נתרגם את הדיבור ל" + BridgeUi.compactLanguage("zh") + "."));
                options.edit().putInt("mode", 2).apply();
                panel.refreshChoices();
                assertNotNull(find(panel, "נתמלל ונלטש את הניסוח."));
                assertNull(find(panel, "נתמלל את הדברים כפי שנאמרו."));
            } finally {
                panel.dispose();
            }
        });
    }

    public void testCancellingRetryOrAnotherTakeRestoresSavedRecordingStatus() throws Exception {
        var draft = context.getSharedPreferences("draft", Context.MODE_PRIVATE);
        context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE).edit()
                .putBoolean("instant-after-review-v1", false)
                .putBoolean("live-first", false).commit();
        draft.edit().putString("text", "Existing draft").commit();
        File saved = LongRecordingTest.syntheticAudio(context.getCacheDir(), 3, 0);
        var scope = new BridgeClient(context).recordingDestination().scope();
        VoicePanel.savePendingDraft(draft, new AudioCapture.Recording(saved, 3000000, 0, scope),
                java.util.UUID.randomUUID().toString(), "dictation", "he", "en", "",
                new JSONArray().put("elevenlabs"), true);
        launchMainActivity();
        String hint = "יש הקלטה שמורה שטרם הושלמה. אפשר להמשיך את התמלול.";
        awaitButtonVisible(hint);
        holdFirstResponse = true;
        click("ניסיון חוזר לתמלול");
        try {
            assertTrue(requestReceived.await(8, java.util.concurrent.TimeUnit.SECONDS));
            click("ביטול ניסיון חוזר");
            awaitButtonVisible(hint);
            awaitButtonVisible("ניסיון חוזר לתמלול");
        } finally {
            allowResponse.countDown();
        }

        click("הוספת הקלטה");
        awaitButtonVisible("סיום הקלטה");
        Thread.sleep(350);
        click("ביטול ההקלטה");
        awaitButtonVisible(hint);
        awaitButtonVisible("ניסיון חוזר לתמלול");
        assertEquals("Existing draft", draftText());
        assertTrue(saved.isFile());
        assertEquals(saved.getAbsolutePath(), new JSONObject(draft.getString("pendingRecording", "")).getString("audio"));
        assertEquals(1, transcriptions.get());
        assertEquals(0, desktopSends.get());
    }

    public void testCancelWhileServerIsWorkingAndRecordAgain() throws Exception {
        var draft = context.getSharedPreferences("draft", Context.MODE_PRIVATE);
        context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE).edit()
                .putBoolean("instant-after-review-v1", false)
                .putBoolean("live-first", false).commit();
        draft.edit().putString("text", "Existing draft").commit();
        launchMainActivity();
        awaitDraftText("Existing draft");
        awaitButtonVisible("הוספת הקלטה");
        click("הוספת הקלטה");
        awaitButtonVisible("סיום הקלטה");
        click("ביטול ההקלטה");
        assertEquals("Existing draft", draftText());
        assertEquals(0, transcriptions.get());
        assertFalse(draft.contains("pendingRecording"));

        nextTranscriptText = "Cancelled";
        holdFirstResponse = true;
        click("הוספת הקלטה");
        Thread.sleep(600);
        click("סיום הקלטה");
        try {
            assertTrue("Request never reached the test server",
                    requestReceived.await(8, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(draft.contains("pendingRecording"));
            click("ביטול התמלול");
            assertFalse(draft.contains("pendingRecording"));
            assertEquals("Existing draft", draftText());
            nextTranscriptText = "Second recording";
            click("הוספת הקלטה");
            awaitButtonVisible("סיום הקלטה");
        } finally {
            allowResponse.countDown();
        }
        Thread.sleep(600);
        assertEquals("Existing draft", draftText());
        assertFalse(draft.contains("pendingRecording"));
        click("סיום הקלטה");
        awaitDraftText("Existing draft\n\nSecond recording");
        assertEquals(2, transcriptions.get());
        assertEquals(0, desktopSends.get());
        assertFalse(draft.contains("pendingRecording"));
    }

    public void testFiveMinuteScreenOffCapPreservesTranscriptAndAllowsContinuation() throws Exception {
        launchMainActivity();
        Thread.sleep(350);

        final VoicePanel[] panelRef = new VoicePanel[1];
        getInstrumentation().runOnMainSync(() -> {
            panelRef[0] = findVoicePanel(activity.getWindow().getDecorView());
            assertNotNull(panelRef[0]);
            panelRef[0].rebuildScreenGuardWithLimitForTest(1400L);
        });

        nextTranscriptText = "חלק ראשון שנאמר לפני כיבוי ממושך של המסך.";
        awaitButtonVisible("התחלת הקלטה");
        click("התחלת הקלטה");
        Thread.sleep(500);

        // Screen turns off and stays off continuously past the safety limit:
        getInstrumentation().runOnMainSync(() -> {
            panelRef[0].onHostStop();
            panelRef[0].screenGuardForTest().simulateScreenOffForTest();
        });

        // Wait past 1.4s limit -> recording stops cleanly, transcribes into draft, and NEVER auto-sends unattended!
        awaitDraftText("חלק ראשון שנאמר לפני כיבוי ממושך של המסך.");
        assertEquals("Screen-off auto-stop must preserve in draft without unattended desktop paste", 0, desktopSends.get());

        // User wakes the screen and continues recording seamlessly ("הוספת הקלטה"):
        awaitButtonVisible("הוספת הקלטה");
        nextTranscriptText = "חלק שני אחרי הדלקת המסך מחדש.";
        click("הוספת הקלטה");
        Thread.sleep(900);
        click("סיום הקלטה");

        awaitDraftText("חלק ראשון שנאמר לפני כיבוי ממושך של המסך.\n\nחלק שני אחרי הדלקת המסך מחדש.");
    }

    public void testTranslateIconRendersFullChineseWenOppositeEnglishA() throws Exception {
        final Exception[] failure = {null};
        getInstrumentation().runOnMainSync(() -> {
            try {
                // 1. Render 256x256 closeup of the Translate icon (文 + A)
                Bitmap iconBmp = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888);
                Canvas iconCanvas = new Canvas(iconBmp);
                iconCanvas.drawColor(Color.WHITE);
                BridgeUi.Icon translateIcon = new BridgeUi.Icon("translate", BridgeUi.INK, 224);
                translateIcon.setBounds(16, 16, 240, 240);
                translateIcon.draw(iconCanvas);
                savePng(iconBmp, "translate_icon_closeup.png");

                // Verify top stem of 文 (y in [28..56], x in [80..130]) has solid ink pixels
                int topStemInk = countDarkPixels(iconBmp, 80, 28, 130, 56);
                assertTrue("Top stem of Chinese 文 must be clearly drawn, got " + topStemInk, topStemInk > 80);

                // Verify horizontal bar of 文 (y in [50..80], x in [24..180]) has wide ink span
                int horizBarInk = countDarkPixels(iconBmp, 24, 50, 180, 80);
                assertTrue("Horizontal bar of Chinese 文 must be clearly drawn, got " + horizBarInk, horizBarInk > 500);

                // Verify lower-left sweep 丿 of 文 (x in [36..100], y in [145..215])
                int leftSweepInk = countDarkPixels(iconBmp, 36, 145, 100, 215);
                assertTrue("Lower-left sweep of Chinese 文 must be clearly drawn, got " + leftSweepInk, leftSweepInk > 150);

                // Verify English 'A' on bottom-right (x in [140..238], y in [115..236])
                int englishAInk = countDarkPixels(iconBmp, 140, 115, 238, 236);
                assertTrue("English A opposite 文 must be clearly drawn, got " + englishAInk, englishAInk > 600);
                iconBmp.recycle();

                // 2. Render live KeyboardInputView header & 2x4 Access Grid showing the updated Translate icon
                PreviewImeHost imeHost = new PreviewImeHost(context);
                KeyboardInputView kb = new KeyboardInputView(imeHost, () -> {}, () -> {}, () -> {});
                int widthPx = Math.max(1080, context.getResources().getDisplayMetrics().widthPixels);

                Bitmap headerBmp = renderViewToBitmap(kb, widthPx);
                savePng(headerBmp, "gboard_header_translate_097.png");
                headerBmp.recycle();

                kb.openAccessPointsGrid();
                Bitmap gridBmp = renderViewToBitmap(kb, widthPx);
                savePng(gridBmp, "gboard_grid_translate_097.png");
                gridBmp.recycle();
                kb.dispose();
            } catch (Exception ex) {
                failure[0] = ex;
            }
        });
        if (failure[0] != null) throw failure[0];
    }

    public void testBackspaceAcrossEnglishAutoCapsNeverSticksRepeatLoop() throws Throwable {
        launchMainActivity();
        final KeyboardInputView[] kbHolder = {null};
        final EditText[] editorHolder = {null};
        runTestOnUiThread(() -> {
            context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE).edit().putInt("kb-lang", 1).commit();
            EditText editor = new EditText(activity);
            editor.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            editor.setText("A");
            editor.setSelection(1);
            ((ViewGroup) activity.findViewById(android.R.id.content)).addView(editor);
            EditorInfo info = new EditorInfo();
            info.inputType = editor.getInputType();
            InputConnection ic = editor.onCreateInputConnection(info);

            PreviewImeHost imeHost = new PreviewImeHost(activity);
            imeHost.activeInfo = info;
            imeHost.activeIc = ic;

            KeyboardInputView kb = new KeyboardInputView(imeHost, () -> {}, () -> {}, () -> {});
            ((ViewGroup) activity.findViewById(android.R.id.content)).addView(kb);
            kb.onEditorStarted(info);
            kb.onSelectionUpdated(1, 1);

            View del = visibleBackspace(kb);
            long now = android.os.SystemClock.uptimeMillis();
            del.dispatchTouchEvent(android.view.MotionEvent.obtain(now, now, android.view.MotionEvent.ACTION_DOWN, 10f, 10f, 0));
            assertEquals("", editor.getText().toString());
            assertTrue("Backspace view must stay attached during touch even across shift flip", del.isAttachedToWindow());
            del.dispatchTouchEvent(android.view.MotionEvent.obtain(now, now + 40, android.view.MotionEvent.ACTION_UP, 10f, 10f, 0));
            assertFalse("Backspace repeat must stop immediately on ACTION_UP", kb.isBackspaceRepeatingForTest());

            editor.setText("AB");
            editor.setSelection(editor.length());
            assertTrue("The visible backspace must support accessibility click",
                    visibleBackspace(kb).performAccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, null));
            assertEquals("An accessibility click must delete once", "A", editor.getText().toString());
            assertFalse("Accessibility click must not start repeat", kb.isBackspaceRepeatingForTest());

            editor.setText("Typed words remain intact");
            editor.setSelection(editor.length());
            kbHolder[0] = kb;
            editorHolder[0] = editor;
        });
        Thread.sleep(600);
        runTestOnUiThread(() -> {
            assertEquals("Typed words remain intact", editorHolder[0].getText().toString());
            assertFalse(kbHolder[0].isBackspaceRepeatingForTest());
            kbHolder[0].dispose();
        });
    }

    private View visibleBackspace(KeyboardInputView keyboard) {
        java.util.ArrayList<View> matches = new java.util.ArrayList<>();
        keyboard.findViewsWithText(matches, "מחיקה", View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION);
        View visible = matches.stream().filter(View::isShown).findFirst().orElse(null);
        assertNotNull("Visible keyboard backspace", visible);
        return visible;
    }

    private static int countDarkPixels(Bitmap bmp, int x0, int y0, int x1, int y1) {
        int count = 0;
        for (int y = y0; y < y1; y++) {
            for (int x = x0; x < x1; x++) {
                int c = bmp.getPixel(x, y);
                int r = (c >> 16) & 0xFF;
                int g = (c >> 8) & 0xFF;
                int b = c & 0xFF;
                if (r < 120 && g < 120 && b < 120) count++;
            }
        }
        return count;
    }

    private static Bitmap renderViewToBitmap(View view, int widthPx) {
        int wSpec = View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY);
        view.measure(wSpec, View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int h = Math.max(1, view.getMeasuredHeight());
        view.measure(wSpec, View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, widthPx, h);
        Bitmap bmp = Bitmap.createBitmap(widthPx, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        view.draw(c);
        return bmp;
    }

    private void savePng(Bitmap bmp, String name) throws Exception {
        File out = new File(context.getCacheDir(), name);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, fos);
        }
    }

    private void handle(Socket socket) throws Exception {
        try (socket) {
            InputStream in = socket.getInputStream();
            ByteArrayOutputStream headerBytes = new ByteArrayOutputStream();
            int next;
            String headers = "";
            while ((next = in.read()) != -1) {
                headerBytes.write(next);
                headers = headerBytes.toString("UTF-8");
                if (headers.endsWith("\r\n\r\n")) break;
            }
            if (headers.isEmpty()) return;
            int length = 0;
            for (String line : headers.split("\r\n")) {
                if (line.toLowerCase(Locale.US).startsWith("content-length:")) {
                    length = Integer.parseInt(line.substring(15).trim());
                }
            }
            byte[] bytes = new byte[length];
            for (int offset = 0; offset < length; ) {
                int read = in.read(bytes, offset, length - offset);
                if (read < 0) break;
                offset += read;
            }
            String route = headers.split(" ")[1];
            JSONObject reply;
            if (route.equals("/api/status")) {
                reply = new JSONObject("{\"desktop\":{\"connected\":true,\"id\":\"pc-1\",\"name\":\"SHAY-PC\"},\"providers\":[{\"id\":\"elevenlabs\",\"configured\":true},{\"id\":\"gemini\",\"configured\":true},{\"id\":\"qwen\",\"configured\":true}],\"judge\":{\"configured\":true}}");
            } else if (route.equals("/api/transcribe")) {
                transcriptions.incrementAndGet();
                reply = new JSONObject()
                        .put("output", nextTranscriptText)
                        .put("transcript", nextTranscriptText)
                        .put("transformed", true)
                        .put("needsReview", false);
            } else if (route.equals("/api/desktop/send")) {
                desktopSends.incrementAndGet();
                reply = new JSONObject().put("state", "inserted");
            } else {
                reply = new JSONObject();
            }
            boolean held = holdFirstResponse && route.equals("/api/transcribe") && transcriptions.get() == 1;
            if (held) {
                requestReceived.countDown();
                allowResponse.await(10, java.util.concurrent.TimeUnit.SECONDS);
            }
            byte[] data = reply.toString().getBytes(StandardCharsets.UTF_8);
            try {
                socket.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + data.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                socket.getOutputStream().write(data);
            } catch (java.net.SocketException closed) {
                if (!held) throw closed;
            }
        }
    }
}
