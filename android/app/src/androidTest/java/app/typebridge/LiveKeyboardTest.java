package app.typebridge;

import android.content.Context;
import android.inputmethodservice.InputMethodService;
import android.os.SystemClock;
import android.test.InstrumentationTestCase;
import android.text.InputType;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.widget.EditText;
import android.widget.LinearLayout;
import java.util.ArrayList;
import java.util.List;

@SuppressWarnings("deprecation")
public final class LiveKeyboardTest extends InstrumentationTestCase {
    private Context context() { return getInstrumentation().getTargetContext(); }

    private static final class Host extends InputMethodService {
        private final EditorInfo info = new EditorInfo();
        private final EditText editor;
        private final InputConnection connection;
        Host(Context context) {
            attachBaseContext(context);
            editor = new EditText(context);
            editor.setInputType(InputType.TYPE_CLASS_TEXT);
            connection = editor.onCreateInputConnection(info);
        }
        @Override public EditorInfo getCurrentInputEditorInfo() { return info; }
        @Override public InputConnection getCurrentInputConnection() { return connection; }
    }

    private static EditorInfo editorField(int id) {
        EditorInfo field = new EditorInfo();
        field.packageName = "test.editor";
        field.fieldId = id;
        field.inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE;
        return field;
    }

    public void testRotationRebindsOnlyTheRecordingAndOnlyOncePerClientRestart() {
        DictationEditor target = new DictationEditor();
        target.start(editorField(42), 100, 7);
        assertTrue(target.matches(editorField(42), 100, 7));
        target.resizing(1000);
        target.restarted(editorField(42), 100, 8, true, 1020);
        assertTrue(target.waitMillis(1030) > 0);
        target.restarted(editorField(42), 100, 9, false, 1260);
        assertEquals(0L, target.waitMillis(1260));
        assertTrue(target.matches(editorField(42), 100, 9));
        assertFalse(target.matches(editorField(17), 100, 9));
        target.resizing(1600);
        target.restarted(editorField(42), 100, 10, false, 1800);
        assertTrue(target.matches(editorField(42), 100, 10));
        target.restarted(editorField(42), 100, 11, false, 1850);
        assertFalse(target.matches(editorField(42), 100, 11));
    }

    public void testRotationCannotFollowAnUnknownStaleOrDifferentEditor() {
        for (int scenario = 0; scenario < 8; scenario++) {
            DictationEditor target = new DictationEditor();
            EditorInfo before = editorField(scenario == 0 ? View.NO_ID : 42);
            EditorInfo after = editorField(before.fieldId);
            if (scenario == 1) after.packageName = "test.other";
            if (scenario == 2) after.fieldId++;
            if (scenario == 3) after.inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD;
            if (scenario == 4) after.fieldName = "other";
            target.start(before, 100, 1);
            if (scenario != 7) target.resizing(1000);
            int uid = scenario == 5 ? 101 : 100;
            target.restarted(after, uid, 2, false, scenario == 6 ? 4000 : 1200);
            assertFalse("Changed editor " + scenario, target.matches(after, uid, 2));
            target.resizing(5000);
            target.restarted(before, 100, 3, false, 5050);
            assertFalse("Reopened editor " + scenario, target.matches(before, 100, 3));
        }
    }

    public void testSkippedSpeechForcesFullRecordingEvenWhenTheTextLooksClear() throws Exception {
        byte[] loud = new byte[32000];
        java.util.Arrays.fill(loud, (byte) 5);
        byte[] quiet = new byte[32000];
        org.json.JSONArray first = new org.json.JSONArray("[{\"type\":\"word\",\"start\":0,\"end\":1}]");
        org.json.JSONArray last = new org.json.JSONArray("[{\"type\":\"word\",\"start\":2,\"end\":3}]");
        for (int missing = 0; missing < 4; missing++) {
            SpeechCoverage sample = new SpeechCoverage();
            sample.add(loud, loud.length);
            sample.add(missing == 2 ? loud : quiet, loud.length);
            sample.add(loud, loud.length);
            if (missing != 0) sample.account(first);
            if (missing != 1) sample.account(last);
            assertEquals(missing == 3, sample.complete());
        }
        SpeechCoverage invalid = new SpeechCoverage();
        invalid.account(null);
        assertFalse(invalid.complete());
    }

    public void testOnlyVerifiedSilenceIsExcludedFromFullTranscription() {
        byte[] noise = new byte[32006];
        for (int i = 0; i < noise.length; i += 2) noise[i] = 9;
        var coverage = new SpeechCoverage();
        assertFalse(coverage.onlySilence(0));
        coverage.add(noise, noise.length);
        assertTrue(coverage.onlySilence(noise.length / 2));
        assertFalse(coverage.onlySilence(noise.length / 2 + 1));
        coverage.add(new byte[]{-13, -1}, 2);
        assertFalse(coverage.onlySilence(noise.length / 2 + 1));
        var interrupted = new SpeechCoverage();
        interrupted.add(noise, noise.length);
        interrupted.add(noise, 3);
        assertFalse(interrupted.onlySilence(noise.length / 2));
    }

    public void testDraftCountsAndLegacyEditLabels() {
        assertEquals("", VoicePanel.draftCount("  \n "));
        assertEquals("מילה אחת", VoicePanel.draftCount("שלום"));
        assertEquals("3 מילים", VoicePanel.draftCount("שלום\n  hello there"));
        assertEquals("5 תווים", VoicePanel.draftCount("你好 世界。"));
        assertEquals("תו אחד", VoicePanel.draftCount("你"));
        assertEquals("2 מילים", VoicePanel.draftCount("• שלום\n• hello ☀️"));
        assertEquals("", VoicePanel.draftCount("😀"));
        assertEquals("2 תווים", VoicePanel.draftCount("你😀"));
        assertEquals("ביטול הליטוש", VoicePanel.DraftEdit.stored("").undo);
        assertEquals("ביטול התרגום", VoicePanel.DraftEdit.stored("TRANSLATE").undo);
        assertEquals("ביטול העריכה", VoicePanel.DraftEdit.stored("AI").undo);
    }

    public void testPinyinPrefixesAndPhrases() {
        PinyinLexicon.load(context());
        assertEquals("你好", PinyinLexicon.choices("nihao").get(0).word());
        assertEquals("谢谢", PinyinLexicon.choices("xiexie").get(0).word());
        assertTrue(PinyinLexicon.choices("nihao").contains(new PinyinLexicon.Choice("你", 2)));
        assertEquals(new PinyinLexicon.Choice("你好谢谢", 11), PinyinLexicon.choices("nihaoxiexiew").get(0));
        assertTrue(PinyinLexicon.choices("zh").isEmpty());
        assertTrue(PinyinLexicon.choices("").isEmpty());
    }

    private static void press(View keyboard, String... labels) {
        for (String label : labels) {
            View key = find(keyboard, label);
            assertNotNull(label, key);
            assertTrue(label, key.performClick());
        }
    }

    public void testPinyinSpaceKeepsUnfinishedSyllableAndLatinIsExplicit() throws Throwable {
        PinyinLexicon.load(context());
        runTestOnUiThread(() -> {
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.PINYIN);
                press(keyboard, "n", "i", "h", "a", "o", "w");
                View primary = find(keyboard, "你好");
                assertSame(primary, ((ViewGroup) primary.getParent()).getChildAt(0));
                assertEquals("", host.editor.getText().toString());
                press(keyboard, "中文 · 拼音", "中文 · 拼音", "אישור", ".");
                assertEquals("你好", host.editor.getText().toString());
                press(keyboard, "o", "אישור");
                assertEquals("你好我", host.editor.getText().toString());
                press(keyboard, "n", "i", "ABC · ni", "x", "i", "e", "x", "i", "e", ".");
                assertEquals("你好我ni谢谢。", host.editor.getText().toString());
                press(keyboard, "n", "i");
                View old = find(keyboard, "你");
                keyboard.onEditorStarted(host.info);
                old.performClick();
                assertEquals("你好我ni谢谢。", host.editor.getText().toString());
                assertNull(find(keyboard, "你"));
            } finally {
                keyboard.dispose();
            }
        });
    }

    public void testChineseTypingAndSystemPickerPersistIndependentlyOfSpeech() throws Throwable {
        PinyinLexicon.load(context());
        runTestOnUiThread(() -> {
            var prefs = context().getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            var original = prefs.getAll();
            String spoken = LanguageCatalog.getSpokenLanguage(prefs);
            String target = LanguageCatalog.getTargetLanguage(prefs);
            prefs.edit().putInt("kb-lang", 1).putBoolean("kb-pinyin", false).remove("kb-system-language").apply();
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.onSystemLanguage("en");
                keyboard.openInlineSettings();
                press(keyboard, "סינית · 中文");
                assertEquals(KeyboardInputView.PanelMode.KEYS, keyboard.currentPanelMode());
                assertTrue(prefs.getBoolean("kb-pinyin", false));
                assertEquals(2, prefs.getInt("kb-lang", -1));
                keyboard.dispose();
                keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
                keyboard.onSystemLanguage("en");
                press(keyboard, "n", "i", "h", "a", "o", "中文 · 拼音", "ABC");
                assertEquals("你好", host.editor.getText().toString());
                keyboard.openInlineSettings();
                assertTrue(((View) find(keyboard, "סינית במקש החלפת השפה").getParent()).performClick());
                assertFalse(prefs.getBoolean("kb-pinyin", true));
                keyboard.setPanelMode(KeyboardInputView.PanelMode.KEYS);
                keyboard.onSystemLanguage("zh");
                press(keyboard, "w", "o", "中文 · 拼音", "החלפת שפה");
                keyboard.onSystemLanguage("zh");
                press(keyboard, "ש");
                keyboard.onSystemLanguage("en");
                press(keyboard, "a");
                assertEquals("你好我שa", host.editor.getText().toString());
                assertEquals(spoken, LanguageCatalog.getSpokenLanguage(prefs));
                assertEquals(target, LanguageCatalog.getTargetLanguage(prefs));
            } finally {
                keyboard.dispose();
                var restore = prefs.edit();
                for (String key : new String[]{"kb-lang", "kb-pinyin", "kb-system-language"}) {
                    Object saved = original.get(key);
                    if (saved instanceof Integer i) restore.putInt(key, i);
                    else if (saved instanceof Boolean v) restore.putBoolean(key, v);
                    else if (saved instanceof String s) restore.putString(key, s);
                    else restore.remove(key);
                }
                restore.apply();
            }
        });
    }

    public void testPinyinNeverComposesPasswordsAndRestoresInNormalEditor() throws Throwable {
        PinyinLexicon.load(context());
        runTestOnUiThread(() -> {
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.PINYIN);
                press(keyboard, "n", "i");
                host.info.inputType = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD;
                keyboard.onEditorStarted(host.info);
                press(keyboard, "n", "i", ".");
                assertEquals("ni.", host.editor.getText().toString());
                assertNull(find(keyboard, "你"));
                host.info.inputType = InputType.TYPE_CLASS_TEXT;
                keyboard.onEditorStarted(host.info);
                press(keyboard, "n", "i", "中文 · 拼音");
                assertEquals("ni.你", host.editor.getText().toString());
            } finally {
                keyboard.dispose();
            }
        });
    }

    public void testSelectedTextCannotOverwriteNewerTextOrPasswords() throws Throwable {
        runTestOnUiThread(() -> {
            Host host = new Host(context());
            host.editor.setText("left middle right");
            host.editor.setSelection(5, 11);
            EditorSelection selected = EditorSelection.capture(host);
            assertNotNull(selected);
            assertEquals("middle", selected.source());
            assertTrue(selected.replace(host, "middle"));
            assertEquals(5, host.editor.getSelectionStart());
            assertEquals(11, host.editor.getSelectionEnd());
            assertTrue(selected.replace(host, "center"));
            assertEquals("left center right", host.editor.getText().toString());
            assertFalse(selected.replace(host, "stale"));
            host.editor.setSelection(3);
            EditorSelection all = EditorSelection.capture(host);
            assertEquals("left center right", all.source());
            host.editor.append("!");
            assertFalse(all.replace(host, "stale"));
            for (int variation : new int[]{InputType.TYPE_TEXT_VARIATION_PASSWORD,
                    InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD, InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD}) {
                host.info.inputType = InputType.TYPE_CLASS_TEXT | variation;
                assertNull(EditorSelection.capture(host));
            }
            host.info.inputType = InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD;
            assertNull(EditorSelection.capture(host));
        });
    }

    private static void touch(TypingSurface keys, long down, int delay, int action, int... ids) {
        var props = new MotionEvent.PointerProperties[ids.length];
        var coords = new MotionEvent.PointerCoords[ids.length];
        for (int i = 0; i < ids.length; i++) {
            props[i] = new MotionEvent.PointerProperties();
            props[i].id = ids[i];
            props[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            coords[i] = new MotionEvent.PointerCoords();
            coords[i].x = ids[i] * 100 + 50;
            coords[i].y = 40;
            coords[i].pressure = 1;
        }
        MotionEvent event = MotionEvent.obtain(down, down + delay, action, ids.length, props, coords,
                0, 0, 1, 1, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
        try { assertTrue(keys.dispatchTouchEvent(event)); }
        finally { event.recycle(); }
    }

    public void testOverlappingPointersCommitInDownOrderAndCancelCleanly() throws Throwable {
        runTestOnUiThread(() -> {
            TypingSurface keys = new TypingSurface(context());
            keys.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
            List<Integer> committed = new ArrayList<>();
            for (int i = 0; i < 3; i++) {
                final int letter = i;
                View key = new View(context());
                key.setOnTouchListener((v, event) -> {
                    if (event.getActionMasked() == MotionEvent.ACTION_UP) committed.add(letter);
                    return true;
                });
                keys.addView(key, new LinearLayout.LayoutParams(100, 80));
            }
            keys.measure(View.MeasureSpec.makeMeasureSpec(300, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(80, View.MeasureSpec.EXACTLY));
            keys.layout(0, 0, 300, 80);
            for (boolean reverse : new boolean[]{true, false}) {
                long start = SystemClock.uptimeMillis();
                touch(keys, start, 0, MotionEvent.ACTION_DOWN, 0);
                touch(keys, start, 3, MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), 0, 1);
                assertEquals(java.util.Collections.singletonList(0), committed);
                touch(keys, start, 8, MotionEvent.ACTION_POINTER_UP | ((reverse ? 1 : 0) << MotionEvent.ACTION_POINTER_INDEX_SHIFT), 0, 1);
                touch(keys, start, 11, MotionEvent.ACTION_UP, reverse ? 0 : 1);
                assertEquals(java.util.Arrays.asList(0, 1), committed);
                committed.clear();
            }
            long start = SystemClock.uptimeMillis();
            touch(keys, start, 0, MotionEvent.ACTION_DOWN, 0);
            touch(keys, start, 2, MotionEvent.ACTION_POINTER_DOWN | 256, 0, 1);
            touch(keys, start, 5, MotionEvent.ACTION_POINTER_DOWN | 512, 0, 1, 2);
            touch(keys, start, 9, MotionEvent.ACTION_CANCEL, 0, 1, 2);
            assertEquals(java.util.Arrays.asList(0, 1), committed);
        });
    }

    private static View find(View root, String desc) {
        if (desc.contentEquals(String.valueOf(root.getContentDescription()))) return root;
        if (root instanceof android.widget.TextView text && desc.contentEquals(text.getText())) return root;
        if (root instanceof ViewGroup group) {
            for (int i = 0; i < group.getChildCount(); i++) {
                View match = find(group.getChildAt(i), desc);
                if (match != null) return match;
            }
        }
        return null;
    }

    private static android.graphics.Rect bounds(ViewGroup root, View key) {
        android.graphics.Rect rect = new android.graphics.Rect(0, 0, key.getWidth(), key.getHeight());
        root.offsetDescendantRectToMyCoords(key, rect);
        return rect;
    }

    private static void tapKey(ViewGroup root, android.graphics.Rect key) {
        long time = SystemClock.uptimeMillis();
        for (int action : new int[]{MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
            MotionEvent e = MotionEvent.obtain(time, time, action, key.centerX(), key.centerY(), 0);
            try { assertTrue(root.dispatchTouchEvent(e)); }
            finally { e.recycle(); }
        }
    }

    public void testShiftAndTypingBeforeNextFrame() throws Throwable {
        runTestOnUiThread(() -> {
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.ENGLISH);
                keyboard.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                keyboard.layout(0, 0, 1080, keyboard.getMeasuredHeight());
                View shift = find(keyboard, "Shift");
                ViewGroup keys = (ViewGroup) shift.getParent().getParent();
                var a = bounds(keys, find(keys, "a"));
                var b = bounds(keys, find(keys, "b"));
                var modifier = bounds(keys, shift);
                // Deliberately keep all input on the same frame, including the case changes.
                tapKey(keys, modifier);
                tapKey(keys, a);
                tapKey(keys, b);
                assertEquals("Ab", host.editor.getText().toString());
                tapKey(keys, modifier);
                tapKey(keys, modifier);
                tapKey(keys, a);
                tapKey(keys, b);
                assertEquals("AbAB", host.editor.getText().toString());
                tapKey(keys, modifier);
                tapKey(keys, a);
                assertEquals("AbABa", host.editor.getText().toString());
            } finally {
                keyboard.dispose();
            }
        });
    }

    public void testPageAndLanguageChangesAcceptNextTapWithoutWaitingForLayout() throws Throwable {
        runTestOnUiThread(() -> {
            var prefs = context().getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            var original = prefs.getAll();
            prefs.edit().putBoolean("kb-pinyin", true).putBoolean("kb-number-row", false).apply();
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.ENGLISH);
                keyboard.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                keyboard.layout(0, 0, 1080, keyboard.getMeasuredHeight());
                ViewGroup keys = (ViewGroup) find(keyboard, "Shift").getParent().getParent();
                var layout = bounds(keys, find(keys, "?123"));
                var first = bounds(keys, find(keys, "q"));
                var second = bounds(keys, find(keys, "w"));
                var globe = bounds(keys, find(keys, "החלפת שפה"));
                tapKey(keys, layout);
                tapKey(keys, first);
                tapKey(keys, second);
                assertEquals("12", host.editor.getText().toString());
                tapKey(keys, layout);
                tapKey(keys, first);
                assertEquals("12q", host.editor.getText().toString());
                tapKey(keys, globe);
                tapKey(keys, globe);
                assertNotNull(find(keys, "ש"));
                tapKey(keys, first);
                assertEquals("12q'", host.editor.getText().toString());
            } finally {
                keyboard.dispose();
                var restore = prefs.edit();
                for (String key : new String[]{"kb-lang", "kb-pinyin", "kb-number-row"}) {
                    Object saved = original.get(key);
                    if (saved instanceof Integer i) restore.putInt(key, i);
                    else if (saved instanceof Boolean v) restore.putBoolean(key, v);
                    else restore.remove(key);
                }
                restore.apply();
            }
        });
    }

    private void checkSpeechOption(String label, String key, boolean initial) throws Throwable {
        runTestOnUiThread(() -> {
            var prefs = context().getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            boolean present = prefs.contains(key);
            boolean saved = prefs.getBoolean(key, initial);
            prefs.edit().putBoolean(key, initial).apply();
            var keyboard = new KeyboardInputView(new Host(context()), () -> {}, () -> {}, () -> {});
            try {
                keyboard.openInlineSettings();
                for (boolean expected : new boolean[]{!initial, initial}) {
                    View row = (View) find(keyboard, label).getParent();
                    assertTrue(row.performClick());
                    assertEquals(expected, prefs.getBoolean(key, !expected));
                    View current = (View) find(keyboard, label).getParent();
                    assertNotNull(find(current, expected ? "פעיל" : "כבוי"));
                    assertNull(find(current, expected ? "כבוי" : "פעיל"));
                }
                keyboard.setPanelMode(KeyboardInputView.PanelMode.KEYS);
                keyboard.openInlineSettings();
                assertNotNull(find((View) find(keyboard, label).getParent(), initial ? "פעיל" : "כבוי"));
            } finally {
                keyboard.dispose();
                if (present) prefs.edit().putBoolean(key, saved).apply();
                else prefs.edit().remove(key).apply();
            }
        });
    }

    public void testLiveSettingMatchesSavedValueAfterEachTap() throws Throwable {
        checkSpeechOption("תמלול חי עם גיבוי מלא", "live-first", true);
    }

    public void testFastTranslationMatchesSavedValueAfterEachTap() throws Throwable {
        checkSpeechOption("תרגום מהיר לסינית ולעברית · Qwen", "fast-chinese", false);
    }

    public void testLocalTranslationPreservesClockTimes() {
        String sentence = "明天早上九点能在博物馆门口见面吗？";
        String normalized = OfflineTranslation.prepareClocks(sentence);
        assertEquals("明天早上9:00能在博物馆门口见面吗？", normalized);
        assertTrue(OfflineTranslation.clocksPreserved(normalized, "מחר בשעה 09:00 בבוקר"));
        assertFalse(OfflineTranslation.clocksPreserved(normalized, "מחר בבוקר"));
        assertFalse(OfflineTranslation.clocksPreserved(normalized, "מחר בשעה 09:30"));
        assertFalse(OfflineTranslation.clocksPreserved("9:00, 10:05", "9:00"));
        assertTrue(OfflineTranslation.clocksPreserved("9:00, 10:05", "10:05, 09:00"));
        assertTrue(OfflineTranslation.clocksPreserved("9:00", "明天早上九点见"));
        assertEquals("下午2:00和晚上11:00", OfflineTranslation.prepareClocks("下午两点和晚上十一点"));
        for (String unchanged : new String[]{"早上九点半", "上午七点四十五分", "零点五", "晚上九点多", "下午三点到五点", "你好"}) {
            assertEquals(unchanged, OfflineTranslation.prepareClocks(unchanged));
        }
    }

    public void testKeyFeedbackResetsImmediatelyOnRelease() throws Throwable {
        runTestOnUiThread(() -> {
            var key = new BridgeUi(context()).gboardKeyDrawable(0xffffffff, 0xff333333, 6, true, 0x66000000);
            var bitmap = android.graphics.Bitmap.createBitmap(90, 120, android.graphics.Bitmap.Config.ARGB_8888);
            var canvas = new android.graphics.Canvas(bitmap);
            key.setBounds(0, 0, 90, 120);
            key.draw(canvas);
            int idle = bitmap.getPixel(45, 60);
            key.setState(new int[]{android.R.attr.state_pressed});
            key.draw(canvas);
            assertTrue(idle != bitmap.getPixel(45, 60));
            key.setState(new int[0]);
            key.setVisible(false, false);
            key.setVisible(true, true);
            key.draw(canvas);
            assertEquals(idle, bitmap.getPixel(45, 60));
        });
    }

    private static void tapHeader(View header, long time, float x) {
        MotionEvent down = MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x, 20, 0);
        MotionEvent up = MotionEvent.obtain(time, time + 20, MotionEvent.ACTION_UP, x, 20, 0);
        try {
            assertTrue(header.dispatchTouchEvent(down));
            header.dispatchTouchEvent(up);
        } finally {
            down.recycle();
            up.recycle();
        }
    }

    public void testChoosingPinyinGuardsOnlyTheNewlyExposedButton() throws Throwable {
        runTestOnUiThread(() -> {
            var header = new KeyboardInputView.SuggestionHeader(context());
            var surface = new View(context());
            List<Integer> taps = new ArrayList<>();
            surface.setOnTouchListener((v, event) -> {
                if (event.getActionMasked() == MotionEvent.ACTION_DOWN) taps.add((int)event.getX());
                return true;
            });
            header.addView(surface);
            header.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(120, View.MeasureSpec.EXACTLY));
            header.layout(0, 0, 1080, 120);
            long t = SystemClock.uptimeMillis();
            tapHeader(header, t, 414);
            header.candidateAccepted();
            tapHeader(header, t + 125, 416);
            assertEquals(java.util.Collections.singletonList(414), taps);
            tapHeader(header, t + 225, 414);
            header.candidateAccepted();
            tapHeader(header, t + 280, 900);
            header.candidateAccepted();
            tapHeader(header, t + 310 + android.view.ViewConfiguration.getDoubleTapTimeout(), 900);
            assertEquals(java.util.Arrays.asList(414, 414, 900, 900), taps);
        });
    }

    public void testPinyinTapRestoresToolbarBeforeNextFrameAndScrollCancels() throws Throwable {
        PinyinLexicon.load(context());
        runTestOnUiThread(() -> {
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.PINYIN);
                press(keyboard, "n", "i", "h", "a", "o");
                keyboard.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                keyboard.layout(0, 0, 1080, keyboard.getMeasuredHeight());
                View choice = find(keyboard, "你好");
                View strip = (View) choice.getParent().getParent();
                ViewGroup header = (ViewGroup) strip.getParent();
                long now = SystemClock.uptimeMillis();
                for (int action : new int[]{MotionEvent.ACTION_DOWN, MotionEvent.ACTION_CANCEL}) {
                    var event = MotionEvent.obtain(now, now, action, 10, 10, 0);
                    try { assertTrue(choice.dispatchTouchEvent(event)); }
                    finally { event.recycle(); }
                }
                assertEquals("", host.editor.getText().toString());
                assertFalse(choice.isPressed());
                tapKey(header, bounds(header, choice));
                assertEquals("你好", host.editor.getText().toString());
                assertEquals(View.GONE, strip.getVisibility());
                assertEquals(View.VISIBLE, find(keyboard, "הגדרות מקלדת").getVisibility());
            } finally {
                keyboard.dispose();
            }
        });
    }

    public void testPinyinDuringVoiceKeepsControlsAndNeverInsertsRawKeys() throws Throwable {
        PinyinLexicon.load(context());
        runTestOnUiThread(() -> {
            Host host = new Host(context());
            var keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.PINYIN);
                keyboard.simulateRecordingVisualForPreview(true);
                assertTrue(find(keyboard, "n").performClick());
                assertTrue(find(keyboard, "i").performClick());
                assertEquals("", host.editor.getText().toString());
                int width = Math.round(320 * context().getResources().getDisplayMetrics().density);
                keyboard.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                keyboard.layout(0, 0, width, keyboard.getMeasuredHeight());
                View choice = find(keyboard, "你");
                assertNotNull(choice);
                View strip = (View) choice.getParent().getParent();
                assertEquals(View.VISIBLE, strip.getVisibility());
                for (String label : new String[] { "ביטול ההקלטה", "מחיקה", "סיום והדבקה" }) {
                    View control = find(keyboard, label);
                    assertNotNull(label, control);
                    assertEquals(View.VISIBLE, control.getVisibility());
                    android.graphics.Rect bounds = new android.graphics.Rect(0, 0, control.getWidth(), control.getHeight());
                    ((ViewGroup) strip.getParent()).offsetDescendantRectToMyCoords(control, bounds);
                    assertTrue(label, bounds.right <= strip.getLeft() || bounds.left >= strip.getRight());
                }
                assertTrue(choice.performClick());
                assertEquals("你", host.editor.getText().toString());
                assertEquals(View.GONE, strip.getVisibility());
            } finally {
                keyboard.simulateRecordingVisualForPreview(false);
                keyboard.dispose();
            }
        });
    }

    public void testLeavingPinyinDoesNotSelectAnUnconfirmedWord() throws Throwable {
        PinyinLexicon.load(context());
        runTestOnUiThread(() -> {
            var options = context().getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            int previous = options.getInt("kb-lang", 0);
            boolean had = options.contains("kb-lang");
            Host host = new Host(context());
            KeyboardInputView keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                keyboard.setModeForPreview(KeyboardInputView.Mode.PINYIN);
                assertTrue(find(keyboard, "n").performClick());
                assertTrue(find(keyboard, "החלפת שפה").performClick());
                assertEquals("", host.editor.getText().toString());
                assertTrue(find(keyboard, "ש").performClick());
                assertEquals("ש", host.editor.getText().toString());
            } finally {
                keyboard.dispose();
                if (had) options.edit().putInt("kb-lang", previous).apply();
                else options.edit().remove("kb-lang").apply();
            }
        });
    }

    public void testNarrowAiMenuShowsChineseDestinationAndActions() throws Throwable {
        runTestOnUiThread(() -> {
            android.content.res.Configuration config = new android.content.res.Configuration(context().getResources().getConfiguration());
            config.fontScale = 1.3f;
            config.screenWidthDp = 320;
            Context narrow = context().createConfigurationContext(config);
            var options = narrow.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            String previous = options.getString("target-code", null);
            options.edit().putString("target-code", "zh").apply();
            Host host = new Host(narrow);
            KeyboardInputView keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                assertTrue(find(keyboard, "כלי AI").performClick());
                int width = Math.round(320 * narrow.getResources().getDisplayMetrics().density);
                keyboard.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                keyboard.layout(0, 0, width, keyboard.getMeasuredHeight());
                for (WritingAction action : WritingAction.MENU) {
                    String label = action == WritingAction.TRANSLATE ? "תרגום לסינית" : action.label;
                    android.widget.TextView button = (android.widget.TextView) find(keyboard, label);
                    assertNotNull(label, button);
                    assertNotNull(label, button.getLayout());
                    assertEquals(label, 0, button.getLayout().getEllipsisCount(0));
                }
            } finally {
                keyboard.dispose();
                options.edit().putString("target-code", previous).apply();
            }
        });
    }

    public void testTargetRegionsFitNarrowKeyboardWithLargeFont() throws Throwable {
        runTestOnUiThread(() -> {
            var config = new android.content.res.Configuration(context().getResources().getConfiguration());
            config.fontScale = 1.3f;
            config.screenWidthDp = 320;
            Context narrow = context().createConfigurationContext(config);
            var keyboard = new KeyboardInputView(new Host(narrow), () -> {}, () -> {}, () -> {});
            try {
                keyboard.setPanelMode(KeyboardInputView.PanelMode.PICK_TARGET_LANG);
                int width = Math.round(320 * narrow.getResources().getDisplayMetrics().density);
                keyboard.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                keyboard.layout(0, 0, width, keyboard.getMeasuredHeight());
                for (String label : new String[]{"נפוצות", "הודו", "סרי לנקה", "פיליפינים",
                        "כל השפות", "אסיה", "אירופה", "מזה\"ת ואפריקה"}) {
                    var chip = (android.widget.TextView) find(keyboard, label);
                    assertNotNull(label, chip);
                    assertNotNull(label, chip.getLayout());
                    assertEquals(label, 0, chip.getLayout().getEllipsisCount(0));
                    assertTrue(label, chip.getRight() <= ((View) chip.getParent()).getWidth());
                    assertTrue(label, chip.getLeft() >= 0);
                }
            } finally {
                keyboard.dispose();
            }
        });
    }

    public void testFavoriteLanguageOrderForSpeechAndTranslation() {
        for (String region : new String[]{"common", "all"}) {
            var spoken = LanguageCatalog.search("", true, region);
            var target = LanguageCatalog.search("", false, region);
            assertEquals("he", spoken.get(0).code);
            assertEquals("en", spoken.get(1).code);
            assertEquals("zh", spoken.get(2).code);
            assertEquals("en", target.get(0).code);
            assertEquals("he", target.get(1).code);
            assertEquals("zh", target.get(2).code);
            assertTrue(spoken.stream().anyMatch(e -> e.code.equals("auto")));
            assertFalse(target.stream().anyMatch(e -> e.code.equals("auto")));
        }
    }

    public void testToolNavigationUnwindsAndDoesNotLeakIntoAnotherField() throws Throwable {
        runTestOnUiThread(() -> {
            var options = context().getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            boolean had = options.contains("mode");
            int initial = options.getInt("mode", 0);
            options.edit().putInt("mode", 0).apply();
            Host host = new Host(context());
            int[] opens = {0};
            var keyboard = new KeyboardInputView(host, () -> {}, () -> opens[0]++, () -> {});
            try {
                press(keyboard, "ליטוש ניסוח", "כלי מקלדת");
                ((View) find(keyboard, "הגדרות").getParent()).performClick();
                assertNotNull(find(keyboard, "חזרה לכלים"));
                assertNull(find(keyboard, "שפת תרגום"));
                press(keyboard, "תרגום קולי");
                assertNotNull(find(keyboard, "שפת תרגום"));
                press(keyboard, "כיבוי תרגום קולי ל" + LanguageCatalog.shortLabel(LanguageCatalog.getTargetLanguage(options)));
                assertNull(find(keyboard, "שפת תרגום"));
                String spoken = LanguageCatalog.displayLabel(LanguageCatalog.getSpokenLanguage(options));
                press(keyboard, "כעת: " + spoken + " · לכל שפות העולם (110+)");
                assertNotNull(find(keyboard, "חזרה להגדרות"));
                assertTrue(keyboard.handleBack());
                assertNotNull(find(keyboard, "שפת הקלדה"));
                press(keyboard, "חזרה לכלים");
                assertNotNull(find(keyboard, "החלפת מקלדת"));
                keyboard.openVoiceSettings();
                press(keyboard, "חזרה להכתבה");
                assertEquals(1, opens[0]);
                assertTrue(keyboard.handleBack());
                assertFalse(keyboard.handleBack());
                press(keyboard, "כלי AI", "הגדרות מקלדת", "לוח והיסטוריה", "כלי AI");
                assertTrue(keyboard.handleBack());
                assertFalse(keyboard.handleBack());
                press(keyboard, "כלי AI", "הגדרות מקלדת");
                keyboard.onEditorStarted(new EditorInfo());
                assertFalse(keyboard.handleBack());
                assertEquals("", host.editor.getText().toString());
            } finally {
                keyboard.dispose();
                if (had) options.edit().putInt("mode", initial).apply();
                else options.edit().remove("mode").apply();
            }
        });
    }

    public void testInputWarningsRecoverAndNeverDiscardEarlierAudio() {
        var signal = new InputSignal();
        signal.reset(0);
        signal.observe(0, 0, true);
        assertEquals(InputSignal.MUTED, signal.warning());
        assertTrue(signal.noAudio());
        signal.observe(800, 0, false);
        assertEquals("", signal.warning());
        signal.observe(2800, 0, false);
        assertEquals("", signal.warning());
        signal.observe(3100, 0, false);
        assertEquals(InputSignal.NO_INPUT, signal.warning());
        assertTrue(signal.noAudio());
        signal.observe(3400, 1, false);
        assertEquals("", signal.warning());
        signal.observe(3900, 0, true);
        assertEquals(InputSignal.MUTED, signal.warning());
        assertFalse(signal.noAudio());
        signal.observe(4300, 150, false);
        assertEquals("", signal.warning());
        signal.reset(5000);
        signal.observe(10000, -1, false);
        assertEquals("", signal.warning());
        assertFalse(signal.noAudio());
    }

    public void testCancelDropsQueuedCallbacksAndCannotAffectNextTake() throws Throwable {
        var delivered = new ArrayList<String>();
        runTestOnUiThread(() -> {
            var cancelled = new DictationTask();
            cancelled.post(() -> delivered.add("late"));
            cancelled.cancel();
            cancelled.cancel();
            cancelled.post(() -> delivered.add("late failure"));
            cancelled.execute(Runnable::run, () -> fail("Started a cancelled request"));
            new DictationTask().post(() -> delivered.add("next"));
        });
        getInstrumentation().waitForIdleSync();
        assertEquals(java.util.Collections.singletonList("next"), delivered);
    }

    public void testDiscardRemovesOnlyThisTakeEvenWithAudioRetentionEnabled() throws Exception {
        Context c = context();
        var options = c.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        boolean had = options.contains(CaptureStorage.KEEP_AUDIO);
        boolean keep = options.getBoolean(CaptureStorage.KEEP_AUDIO, false);
        options.edit().putBoolean(CaptureStorage.KEEP_AUDIO, true).apply();
        var draft = c.getSharedPreferences("test-cancel-" + java.util.UUID.randomUUID(), Context.MODE_PRIVATE);
        try {
            var take = CaptureStorage.begin(c);
            var retry = new java.io.File(take.getParentFile(), "retry.json");
            assertTrue(take.createNewFile());
            assertTrue(retry.createNewFile());
            var other = CaptureStorage.begin(c);
            assertTrue(other.createNewFile());
            String earlier = new org.json.JSONObject().put("audio", other.getAbsolutePath()).toString();
            String pending = new org.json.JSONObject().put("audio", take.getAbsolutePath()).toString();
            draft.edit().putString("pendingRecording", pending).putString("text", "existing").apply();
            new DictationTask(c, draft, new AudioCapture.Recording(take, 500000, 0), earlier).cancel();
            assertFalse(take.getParentFile().exists());
            assertFalse(new java.io.File(CaptureStorage.archive(c), take.getParentFile().getName().substring(5) + ".m4a").exists());
            assertTrue(other.exists());
            assertEquals(earlier, draft.getString("pendingRecording", ""));
            assertEquals("existing", draft.getString("text", ""));
            var obsolete = CaptureStorage.begin(c);
            assertTrue(obsolete.createNewFile());
            new DictationTask(c, draft, new AudioCapture.Recording(obsolete, 100000, 0), "").cancel();
            assertEquals(earlier, draft.getString("pendingRecording", ""));
            assertTrue(other.exists());
            new DictationTask(c, draft, new AudioCapture.Recording(other, 500000, 0), "").cancel();
            assertFalse(draft.contains("pendingRecording"));
        } finally {
            if (had) options.edit().putBoolean(CaptureStorage.KEEP_AUDIO, keep).apply();
            else options.edit().remove(CaptureStorage.KEEP_AUDIO).apply();
        }
    }

    public void testTranslationStateAndToolbarSurviveRecreation() throws Throwable {
        runTestOnUiThread(() -> {
            var options = context().getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
            int previous = options.getInt("mode", 0);
            boolean had = options.contains("mode");
            options.edit().putInt("mode", 0).apply();
            Host host = new Host(context());
            KeyboardInputView keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
            try {
                assertNotNull(find(keyboard, "כלי AI"));
                View translate = find(keyboard, "תרגום קולי");
                assertNotNull(translate);
                assertFalse(translate.isSelected());
                assertTrue(translate.performClick());
                assertTrue(translate.isSelected());
                assertEquals(1, options.getInt("mode", -1));
                String active = translate.getContentDescription().toString();
                assertTrue(active.contains(LanguageCatalog.shortLabel(LanguageCatalog.getTargetLanguage(options))));
                keyboard.dispose();
                keyboard = new KeyboardInputView(host, () -> {}, () -> {}, () -> {});
                View restored = find(keyboard, active);
                assertNotNull(restored);
                assertTrue(restored.isSelected());
                assertTrue(restored.performClick());
                assertFalse(restored.isSelected());
                assertEquals(0, options.getInt("mode", -1));
            } finally {
                keyboard.dispose();
                if (had) options.edit().putInt("mode", previous).apply();
                else options.edit().remove("mode").apply();
            }
        });
    }
}
