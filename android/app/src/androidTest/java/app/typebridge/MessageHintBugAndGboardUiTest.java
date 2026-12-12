package app.typebridge;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.inputmethodservice.InputMethodService;
import android.test.InstrumentationTestCase;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.widget.LinearLayout;
import java.io.File;
import java.io.FileOutputStream;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

@SuppressWarnings("deprecation")
public final class MessageHintBugAndGboardUiTest extends InstrumentationTestCase {
    private Context context;
    private final Map<String, Map<String, ?>> savedPrefs = new LinkedHashMap<>();

    private static final class PreviewImeHost extends InputMethodService {
        PreviewImeHost(Context base) {
            attachBaseContext(base);
        }

        @Override public EditorInfo getCurrentInputEditorInfo() {
            return null;
        }

        @Override public InputConnection getCurrentInputConnection() {
            return null;
        }
    }

    @Override protected void setUp() throws Exception {
        super.setUp();
        context = getInstrumentation().getTargetContext();
        for (String name : new String[]{"dictation-options", "keyboard-draft", "draft", "connection"}) {
            savedPrefs.put(name, new HashMap<>(context.getSharedPreferences(name, Context.MODE_PRIVATE).getAll()));
        }
    }

    @Override protected void tearDown() throws Exception {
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

    public void testMessagePlaceholderNeverPrependsToHebrewOrEnglishDictations() {
        // 1. Standard Android hint flag set
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("Message", "Message", true, 0, 0, false));

        // 2. WhatsApp / Telegram / WebView empty field where isShowingHintText() is FALSE
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("Message", "Message", false, -1, -1, false));
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("Message", null, false, 0, 0, false));
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("Type a message", null, false, 0, 0, false));
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("הודעה", null, false, -1, -1, false));
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("כתוב הודעה...", null, false, 0, 0, false));

        // 3. RTL Hebrew chat field wrapping English "Message" placeholder in invisible Unicode Bidi marks
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("\u200EMessage\u200E", null, false, 0, 0, false));
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("\u2066Message\u2069", "\u200FMessage", false, -1, -1, false));

        // 4. Jetpack Compose BasicTextField merging inner non-editable Text("Message") placeholder into node text
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("Message", null, false, 0, 0, true));
        assertEquals("", BridgeAccessibilityService.sanitizeEditableText("Ask anything", null, false, -1, -1, true));

        // 5. Real user text must NEVER be stripped
        assertEquals("שלום מה נשמע", BridgeAccessibilityService.sanitizeEditableText("שלום מה נשמע", "Message", false, 12, 12, false));
        // Even if the user literally typed the word "Message", cursor is at index 7 (> 0) and rawHint is null:
        assertEquals("Message", BridgeAccessibilityService.sanitizeEditableText("Message", null, false, 7, 7, false));

        // 6. Multi-turn Hebrew dictation simulation: zero "Message" prefix across repeated dictations
        String existingTurn1 = BridgeAccessibilityService.sanitizeEditableText("\u200EMessage", null, false, 0, 0, true);
        String afterTurn1 = BridgeAccessibilityService.composeReplacementText(existingTurn1, 0, 0, "שלום אני בדרך אליך");
        assertEquals("שלום אני בדרך אליך", afterTurn1);
        assertFalse(afterTurn1.toLowerCase().contains("message"));

        String existingTurn2 = BridgeAccessibilityService.sanitizeEditableText(afterTurn1, "Message", false, afterTurn1.length(), afterTurn1.length(), false);
        String afterTurn2 = BridgeAccessibilityService.composeReplacementText(existingTurn2, existingTurn2.length(), existingTurn2.length(), "נתראה עוד עשר דקות");
        assertEquals("שלום אני בדרך אליך נתראה עוד עשר דקות", afterTurn2);
        assertFalse(afterTurn2.toLowerCase().contains("message"));

        // After sending message in chat app, field resets to "Message" placeholder: next dictation still has zero "Message"!
        String existingTurn3 = BridgeAccessibilityService.sanitizeEditableText("Message", "Message", false, 0, 0, false);
        String afterTurn3 = BridgeAccessibilityService.composeReplacementText(existingTurn3, 0, 0, "תודה רבה");
        assertEquals("תודה רבה", afterTurn3);
    }

    public void testGboardVisualSystemGeometryAndHighDpiScreenshots() throws Exception {
        // Verify exact Gboard 18.6.3 Israeli Hebrew Row 1..3 key counts
        assertEquals(10, KeyboardInputView.HEBREW_ROWS[0].length);
        assertEquals("'", KeyboardInputView.HEBREW_ROWS[0][0]);
        assertEquals("-", KeyboardInputView.HEBREW_ROWS[0][1]);
        assertEquals("ק", KeyboardInputView.HEBREW_ROWS[0][2]);
        assertEquals("פ", KeyboardInputView.HEBREW_ROWS[0][9]);
        assertEquals(10, KeyboardInputView.HEBREW_ROWS[1].length);
        assertEquals(9, KeyboardInputView.HEBREW_ROWS[2].length);

        // Verify dynamic color hue sanitizer clamps disallowed hues
        int disallowedSample = Color.rgb(30, 190, 60);
        int clamped = BridgeUi.sanitizeDisallowedHue(disallowedSample, BridgeUi.ACCENT);
        assertEquals(BridgeUi.ACCENT, clamped);

        final Exception[] uiFailure = new Exception[1];
        getInstrumentation().runOnMainSync(() -> {
            try {
                SharedPreferences opts = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
                opts.edit()
                        .putInt("kb-theme", 0)
                        .putInt("kb-lang", 0)
                        .putInt("kb-height", 1)
                        .putBoolean("kb-borders", true)
                        .putBoolean("kb-number-row", false)
                        .putInt("mode", 0)
                        .commit();
                LanguageCatalog.setSpokenLanguage(opts, "he");
                LanguageCatalog.setTargetLanguage(opts, "en");

                PreviewImeHost imeHost = new PreviewImeHost(context);
                KeyboardInputView kb = new KeyboardInputView(imeHost, () -> {}, () -> {}, () -> {});

                int widthPx = Math.max(1080, context.getResources().getDisplayMetrics().widthPixels);

                // 1. Gboard Light Hebrew Keyboard
                Bitmap heLight = renderViewToBitmap(kb, widthPx, 0);
                assertZeroDisallowedPixels(heLight, "gboard_hebrew_light");
                savePng(heLight, "gboard_hebrew_light.png");
                heLight.recycle();

                // Verify bottom row weightSum == 1000
                LinearLayout keyContainer = findFirstLinearKeyContainer(kb);
                assertNotNull(keyContainer);
                assertEquals(4, keyContainer.getChildCount());
                LinearLayout bottomRow = (LinearLayout) keyContainer.getChildAt(3);
                assertEquals(1000f, bottomRow.getWeightSum(), 0.01f);
                assertEquals(6, bottomRow.getChildCount());

                // 2. Gboard Light English QWERTY Keyboard
                kb.setModeForPreview(KeyboardInputView.Mode.ENGLISH);
                Bitmap enLight = renderViewToBitmap(kb, widthPx, 0);
                assertZeroDisallowedPixels(enLight, "gboard_english_light");
                savePng(enLight, "gboard_english_light.png");
                enLight.recycle();

                // 3. Gboard Inline Voice Typing Active (keys remain live & visible underneath!)
                kb.setModeForPreview(KeyboardInputView.Mode.HEBREW);
                kb.setSimulatedVoiceHeaderForPreview(true, 0.78f, "דבר עכשיו · 0:04");
                assertTrue("Keys must remain visible during inline Gboard Voice Typing", kb.isKeyContainerVisible());
                Bitmap voiceActive = renderViewToBitmap(kb, widthPx, 0);
                assertZeroDisallowedPixels(voiceActive, "gboard_voice_active");
                savePng(voiceActive, "gboard_voice_active.png");
                voiceActive.recycle();
                kb.setSimulatedVoiceHeaderForPreview(false, 0f, "");

                // 4. Gboard 2x4 Access Points Power Grid
                kb.openAccessPointsGrid();
                assertEquals(KeyboardInputView.PanelMode.ACCESS_GRID, kb.currentPanelMode());
                Bitmap gridBmp = renderViewToBitmap(kb, widthPx, 0);
                assertZeroDisallowedPixels(gridBmp, "gboard_access_grid");
                savePng(gridBmp, "gboard_access_grid.png");
                gridBmp.recycle();

                // 5. Gboard Inline Quick Settings
                kb.openInlineSettings();
                assertEquals(KeyboardInputView.PanelMode.SETTINGS, kb.currentPanelMode());
                Bitmap settingsBmp = renderViewToBitmap(kb, widthPx, 0);
                assertZeroDisallowedPixels(settingsBmp, "gboard_inline_settings");
                savePng(settingsBmp, "gboard_inline_settings.png");
                settingsBmp.recycle();

                // 6. Gboard Dark Material 3 Hebrew Keyboard
                opts.edit().putInt("kb-theme", 1).commit();
                kb.setPanelMode(KeyboardInputView.PanelMode.KEYS);
                kb.onConfigUpdated();
                assertTrue(kb.isDarkTheme());
                Bitmap heDark = renderViewToBitmap(kb, widthPx, 0);
                assertZeroDisallowedPixels(heDark, "gboard_hebrew_dark");
                savePng(heDark, "gboard_hebrew_dark.png");
                heDark.recycle();
                kb.dispose();

                // 7. Gboard Material 3 Companion App (VoicePanel)
                int appHeightPx = Math.max(2100, context.getResources().getDisplayMetrics().heightPixels - 240);
                VoicePanel companion = new VoicePanel(context, false, () -> {}, null);
                Bitmap appBmp = renderViewToBitmap(companion, widthPx, appHeightPx);
                assertZeroDisallowedPixels(appBmp, "gboard_companion_app");
                savePng(appBmp, "gboard_companion_app.png");
                appBmp.recycle();
                companion.dispose();
            } catch (Exception ex) {
                uiFailure[0] = ex;
            }
        });
        if (uiFailure[0] != null) {
            throw uiFailure[0];
        }
    }

    private LinearLayout findFirstLinearKeyContainer(KeyboardInputView kb) {
        // KeyboardInputView children: [0]=headerStrip, [1]=quickPunctBar, [2]=keyContainer, [3]=inlineHost
        if (kb.getChildCount() >= 3 && kb.getChildAt(2) instanceof LinearLayout) {
            return (LinearLayout) kb.getChildAt(2);
        }
        return null;
    }

    private Bitmap renderViewToBitmap(View view, int widthPx, int fixedHeightPx) {
        int wSpec = View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY);
        int hSpec = fixedHeightPx > 0
                ? View.MeasureSpec.makeMeasureSpec(fixedHeightPx, View.MeasureSpec.EXACTLY)
                : View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED);
        view.measure(wSpec, hSpec);
        int measuredH = fixedHeightPx > 0 ? fixedHeightPx : Math.max(1, view.getMeasuredHeight());
        // Re-measure with EXACTLY so nested ScrollViews / FrameLayouts with MATCH_PARENT settle cleanly
        view.measure(wSpec, View.MeasureSpec.makeMeasureSpec(measuredH, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, widthPx, measuredH);

        Bitmap bmp = Bitmap.createBitmap(widthPx, measuredH, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        if (view.getBackground() == null) {
            canvas.drawColor(view instanceof KeyboardInputView
                    ? ((KeyboardInputView) view).currentBackgroundColor()
                    : VoicePanel.BACKGROUND);
        }
        view.draw(canvas);
        return bmp;
    }

    private void assertZeroDisallowedPixels(Bitmap bmp, String tag) {
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        int[] row = new int[w];
        for (int y = 0; y < h; y += 2) {
            bmp.getPixels(row, 0, w, 0, y, w, 1);
            for (int x = 0; x < w; x += 2) {
                int c = row[x];
                int r = (c >> 16) & 0xFF;
                int g = (c >> 8) & 0xFF;
                int b = c & 0xFF;
                if (g > r + 25 && g > b + 25) {
                    fail("Disallowed pixel in " + tag + " at (" + x + "," + y + "): rgb(" + r + "," + g + "," + b + ")");
                }
            }
        }
    }

    private void savePng(Bitmap bmp, String fileName) throws Exception {
        File out = new File(context.getCacheDir(), fileName);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, fos);
        }
    }
}
