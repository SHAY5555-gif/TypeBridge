package app.typebridge;

import android.app.Activity;
import android.app.UiAutomation;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.ColorDrawable;
import android.media.MediaExtractor;
import android.provider.Settings;
import android.test.InstrumentationTestCase;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

@SuppressWarnings("deprecation")
public final class ReviewFlowTest extends InstrumentationTestCase {
    private Context context;
    private Activity activity;
    private ServerSocket server;
    private volatile boolean running;
    private final AtomicInteger sends = new AtomicInteger();
    private final AtomicInteger receiptQueries = new AtomicInteger();
    private final List<String> sentIds = Collections.synchronizedList(new ArrayList<>());
    private final List<String> queriedIds = Collections.synchronizedList(new ArrayList<>());
    private final Map<String,String> partStates = new java.util.concurrent.ConcurrentHashMap<>();
    private volatile String malformedTargetId="";
    private volatile String fastTicketFor="",offlineSendId="";
    private volatile boolean expiredFastTicket;
    private final AtomicInteger transcriptions = new AtomicInteger();
    private volatile byte[] lastTranscribedAudio;
    private volatile JSONObject modelFixture;
    private final List<String> modelWrites = Collections.synchronizedList(new ArrayList<>());
    private volatile String lastPartId, fixtureDesktopName = "TEST-PC";
    private static final String RECORDING_RESULT = "Long recording finished without a one-minute cutoff.";
    private volatile String lastSent = "";
    private volatile String sendState = "inserted", deliveryState = "inserted";
    private volatile String sendReason = "";
    private volatile boolean failTranscription;
    private volatile boolean queueFull;
    private volatile String lastSendId = "";
    private final Map<String, Map<String, ?>> saved = new LinkedHashMap<>();

    @Override protected void setUp() throws Exception {
        super.setUp(); context=getInstrumentation().getTargetContext();
        for(String name:new String[]{"connection","dictation-options","draft"}) saved.put(name,new HashMap<>(context.getSharedPreferences(name,0).getAll()));
        server=new ServerSocket(0,4,InetAddress.getByName("127.0.0.1")); running=true;
        Thread responder=new Thread(()->{ while(running) { try { handle(server.accept()); } catch(Exception e) { if(running) throw new RuntimeException(e); } } }); responder.setDaemon(true); responder.start();
        new BridgeClient(context).save("http://127.0.0.1:"+server.getLocalPort(), "test-pairing-"+"x".repeat(40));
        context.getSharedPreferences("dictation-options",0).edit().putBoolean("desktop-output",true)
            .putBoolean("provider-elevenlabs",true).putBoolean("provider-gemini",false).putBoolean("provider-qwen",false)
            .remove("instant-after-review-v1").remove(TranscriptHistory.RETAIN_TEXT).remove(CaptureStorage.KEEP_AUDIO).commit();
        context.getSharedPreferences("draft",0).edit().clear().commit();
        launch();
    }
    private void launch() {
        activity=getInstrumentation().startActivitySync(new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        getInstrumentation().waitForIdleSync();
    }
    @Override protected void tearDown() throws Exception {
        if(activity!=null) finishAndAwaitDraft();
        running=false; if(server!=null)server.close();
        for(var entry:saved.entrySet()) {
            SharedPreferences.Editor edit=context.getSharedPreferences(entry.getKey(),0).edit().clear();
            for(var item:entry.getValue().entrySet()) {
                Object value=item.getValue(); String key=item.getKey();
                if(value instanceof String)edit.putString(key,(String)value);
                else if(value instanceof Boolean)edit.putBoolean(key,(Boolean)value);
                else if(value instanceof Integer)edit.putInt(key,(Integer)value);
                else if(value instanceof Long)edit.putLong(key,(Long)value);
                else if(value instanceof Float)edit.putFloat(key,(Float)value);
            }
            edit.commit();
        }
        super.tearDown();
    }
    private View find(View view,String name) {
        if(name.contentEquals(view.getContentDescription()==null?"":view.getContentDescription()))return view;
        if(view instanceof TextView&&name.contentEquals(((TextView)view).getText()))return view;
        if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++) { View found=find(((ViewGroup)view).getChildAt(i),name); if(found!=null)return found; }
        return null;
    }
    private View view(String name) { View result=find(activity.getWindow().getDecorView(),name); assertNotNull(name,result); return result; }
    private void click(String text) { getInstrumentation().runOnMainSync(()->{View b=view(text); assertTrue(text+" enabled",b.isEnabled()); b.performClick();}); }
    private void edit(String text) { getInstrumentation().runOnMainSync(()->((EditText)view("טיוטה לעריכה")).setText(text)); }
    private String text() { final String[] value={""}; getInstrumentation().runOnMainSync(()->value[0]=((EditText)view("טיוטה לעריכה")).getText().toString()); return value[0]; }
    private void awaitText(String expected) throws Exception {
        long until=System.currentTimeMillis()+6000;
        while(System.currentTimeMillis()<until&&!expected.equals(text()))Thread.sleep(60);
        assertEquals(expected,text());
    }
    private void screenshot(String name) throws Exception {
        getInstrumentation().waitForIdleSync();
        getInstrumentation().getUiAutomation().waitForIdle(300,2000);
        Bitmap image=getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull(image); try(FileOutputStream file=new FileOutputStream(new File(context.getCacheDir(),name+".png"))) {image.compress(Bitmap.CompressFormat.PNG,100,file);} image.recycle();
    }
    public void testInboundStandbyPreservesExistingDraftAndCannotConfirmInsertion() {
        String original = "My existing draft";
        String incoming = "  Synthetic incoming text\n";
        edit(original);
        getInstrumentation().runOnMainSync(() -> {
            View current = view("טיוטה לעריכה");
            while (!(current instanceof VoicePanel)) current = (View) current.getParent();
            VoicePanel panel = (VoicePanel) current;
            assertEquals(IncomingHandoff.COPIED, panel.receiveCloudText(incoming, "Fixture"));
            assertEquals(original, context.getSharedPreferences("draft", 0).getString("text", ""));
            ((EditText) view("טיוטה לעריכה")).setText("");
            assertEquals(IncomingHandoff.COPIED, panel.receiveCloudText(incoming, "Fixture"));
            assertEquals(incoming, context.getSharedPreferences("draft", 0).getString("text", ""));
        });
        assertEquals(incoming, text());
    }
    public void testIncomingEditorReceiptFollowsOneAndroidCommitAtSelection() {
        edit("first last");
        getInstrumentation().runOnMainSync(() -> {
            EditText target = (EditText) view("טיוטה לעריכה");
            target.setSelection(6);
            android.view.inputmethod.InputConnection input = target.onCreateInputConnection(
                    new android.view.inputmethod.EditorInfo());
            assertNotNull(input);
            IncomingHandoff result = IncomingHandoff.commitToEditor(input, "middle ", () -> true);
            assertEquals("first middle last", target.getText().toString());
            assertEquals(13, target.getSelectionStart());
            assertEquals("inserted", result.state);
        });
    }
    public void testFilteredOrChangedEditorCannotConfirmInsertion() throws Throwable {
        runTestOnUiThread(() -> {
            EditText target = new EditText(activity);
            activity.setContentView(target);
            target.setSingleLine(true);
            target.setText("abcdef");
            target.requestFocus();
            target.setSelection(2);
            target.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(8)});
            var input = target.onCreateInputConnection(new android.view.inputmethod.EditorInfo());
            assertEquals(IncomingHandoff.UNCERTAIN, IncomingHandoff.commitToEditor(input, "123456", () -> true));
            assertEquals("ab12cdef", target.getText().toString());
            assertEquals(IncomingHandoff.UNCERTAIN, IncomingHandoff.commitToEditor(input, "xyz", () -> true));
            assertEquals("ab12cdef", target.getText().toString());
            target.setFilters(new android.text.InputFilter[0]);
            int[] reads = {0};
            assertEquals(IncomingHandoff.UNCERTAIN, IncomingHandoff.commitToEditor(input, "X", () -> ++reads[0] <= 2));
            assertEquals("ab12Xcdef", target.getText().toString());
        });
    }

    public void testStaleAndLegacyUnknownReceiptsAreQueriedWithoutResending() throws Exception {
        for (long timestamp : new long[]{System.currentTimeMillis() - 11 * 60_000L, 0L}) {
            getInstrumentation().runOnMainSync(() -> activity.finish());
            getInstrumentation().waitForIdleSync();
            String value = "Keep ambiguous delivery " + timestamp;
            context.getSharedPreferences("draft", 0).edit().clear().putString("text",value)
                    .putString("manualRequestId",UUID.randomUUID().toString()).putString("deliveryText",value)
                    .putLong("manualRequestStarted",timestamp).commit();
            deliveryState = "unknown";
            int before = receiptQueries.get();
            launch();
            awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב"); awaitEnabled("תמלול חדש");
            assertTrue(receiptQueries.get() > before);
            awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב"); awaitEnabled("תמלול חדש");
            assertEquals(0,sends.get());
            assertEquals(value,text());
        }
    }
    public void testQueueCapacityRejectionAllowsFreshUnchangedSend() throws Exception {
        edit("Synthetic queue capacity retry");
        queueFull=true; awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב"); awaitEnabled("תמלול חדש");
        String rejectedId=lastSendId;
        assertFalse(rejectedId.isEmpty());
        queueFull=false; awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב"); awaitText("");
        assertEquals(2,sends.get());
        assertFalse(rejectedId.equals(lastSendId));
    }
    public void testPartialLargePasteOnlyQueriesInsteadOfReplayingTheFirstPart() throws Exception {
        sendState="uncertain";sendReason="PARTIAL_DELIVERY";deliveryState="unknown";
        String value="Synthetic partially pasted draft";
        edit(value);awaitEnabled("הדבקה במחשב");click("הדבקה במחשב");awaitEnabled("תמלול חדש");
        assertEquals(1,sends.get());
        awaitEnabled("הדבקה במחשב");click("הדבקה במחשב");awaitEnabled("תמלול חדש");
        assertEquals(1,sends.get());assertTrue(receiptQueries.get()>0);assertEquals(value,text());
    }

    private void finishAndAwaitDraft() throws InterruptedException {
        if (!activity.isDestroyed()) getInstrumentation().runOnMainSync(()->activity.finish());
        long until=android.os.SystemClock.elapsedRealtime()+10000;
        while(!activity.isDestroyed() && android.os.SystemClock.elapsedRealtime()<until) Thread.sleep(50);
        assertTrue("Previous Activity finished writing its draft",activity.isDestroyed());
        getInstrumentation().waitForIdleSync();
    }

    private String prepareMultipart(String id) throws Exception {
        finishAndAwaitDraft();
        String value="x ".repeat(BridgeClient.PASTE_PART_LIMIT/2)+"Synthetic suffix";
        BridgeClient client=new BridgeClient(context);
        String target="desktop-ui-test";
        DraftHandoff handoff=new DraftHandoff(id,target,client.deliveryScope(target),value,BridgeClient.PASTE_PART_LIMIT,false);
        var edit=context.getSharedPreferences("draft",0).edit().clear().putString("text",value)
                .putString("deliveryText",value).putString("manualRequestId",id);
        handoff.save(edit);
        assertTrue(edit.commit());
        launch();
        assertEquals(value.length(),text().length());
        return value;
    }
    private void sendDraft() throws Exception { awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב"); }
    private void awaitSends(int count) throws Exception {
        long until=android.os.SystemClock.elapsedRealtime()+15000;
        while(sends.get()<count && android.os.SystemClock.elapsedRealtime()<until) Thread.sleep(70);
        assertEquals(count,sends.get());
    }
    public void testQueuedFirstPartAndClaimedSuffixResumeAfterRestart() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(TranscriptHistory.RETAIN_TEXT,true).commit();
        String id="qa-queued",first=id+"-part-1",second=id+"-part-2";
        String value=prepareMultipart(id);
        partStates.put(first,"queued"); partStates.put(second,"claimed");
        deliveryState="claimed";
        sendDraft(); awaitSends(1); restart();
        deliveryState="inserted";
        awaitSends(2); awaitText("");
        assertEquals(Arrays.asList(first,second),sentIds);
        assertTrue(queriedIds.contains(first)); assertTrue(queriedIds.contains(second));
        assertEquals("Synthetic suffix",lastSent);
        assertEquals(value,history().getJSONObject(0).getString("text"));
    }
    public void testAmbiguousSuffixPreservesIdAcrossRelayRejectionAndLostAck() throws Exception {
        String id="qa-lost",first=id+"-part-1",second=id+"-part-2";
        String value=prepareMultipart(id);
        partStates.put(second,"uncertain"); deliveryState="blocked"; sendReason="DELIVERY_RELAY_UNAVAILABLE";
        sendDraft(); awaitSends(2); awaitEnabled("תמלול חדש"); restart();
        sendDraft(); awaitEnabled("תמלול חדש"); assertEquals(value,text());
        deliveryState="unknown"; sendDraft(); awaitEnabled("תמלול חדש");
        deliveryState="inserted"; sendDraft(); awaitText("");
        assertEquals(Arrays.asList(first,second),sentIds);
        assertEquals(second,queriedIds.get(queriedIds.size()-1));
    }
    public void testFirstClipboardPartPreservesWholeDraftAndNeverResends() throws Exception {
        String id="qa-clipboard",first=id+"-part-1";
        String value=prepareMultipart(id);
        partStates.put(first,"blocked"); sendReason="CLIPBOARD_ONLY"; deliveryState="unknown";
        sendDraft(); awaitSends(1); awaitEnabled("תמלול חדש");
        awaitShown("אושרה הדבקה של 0 מתוך 2 חלקים. הטיוטה המלאה נשמרה. רק החלק הנוכחי הועתק ללוח ביעד.");
        restart(); sendDraft(); awaitEnabled("תמלול חדש"); assertEquals(value,text());
        assertEquals(Collections.singletonList(first),sentIds); assertTrue(queriedIds.contains(first));
    }
    public void testDefinitiveSuffixFailureRetriesOnlyUnsentSuffix() throws Exception {
        String id="qa-reject",first=id+"-part-1",second=id+"-part-2";
        prepareMultipart(id); partStates.put(second,"blocked"); sendReason="DELIVERY_RELAY_UNAVAILABLE";
        sendDraft(); awaitSends(2); awaitEnabled("תמלול חדש"); restart(); sendDraft(); awaitText("");
        assertEquals(Arrays.asList(first,second,second+"-retry-1"),sentIds);
        assertEquals("Synthetic suffix",lastSent);
    }
    public void testAmbiguousSingleSendNeverChangesIdOnLaterRelayRejection() throws Exception {
        edit("Fixture before lost ACK");
        sendState="uncertain";
        sendDraft(); awaitSends(1); awaitEnabled("תמלול חדש");
        String id=lastSendId;
        deliveryState="blocked"; sendReason="DELIVERY_RELAY_UNAVAILABLE";
        restart(); sendDraft(); awaitEnabled("תמלול חדש");
        assertEquals("Fixture before lost ACK",text());
        deliveryState="inserted"; sendDraft(); awaitText("");
        assertEquals(Collections.singletonList(id),sentIds);
        assertEquals(Arrays.asList(id,id),queriedIds);
    }
    private void verifyQueuedReceiverRefusal(String reason) throws Exception {
        String id="queued-refusal",suffix=id+"-part-2";
        prepareMultipart(id);
        partStates.put(suffix,"queued"); deliveryState="claimed";
        sendDraft(); awaitSends(2);
        var draft=context.getSharedPreferences("draft",0);
        long until=android.os.SystemClock.elapsedRealtime()+6000;
        while(!draft.getBoolean("handoffKnownQueue",false) && android.os.SystemClock.elapsedRealtime()<until) Thread.sleep(50);
        assertTrue(draft.getBoolean("handoffKnownQueue",false));
        restart();
        sendReason=reason; deliveryState="blocked"; awaitEnabled("תמלול חדש");
        assertTrue(queriedIds.contains(suffix));
        sendDraft(); awaitText("");
        assertEquals(Arrays.asList(id+"-part-1",suffix,suffix+"-retry-1"),sentIds);
    }
    public void testQueuedReceiverRefusalRetriesOnlyItsSuffixAfterRestart() throws Exception {
        verifyQueuedReceiverRefusal("NO_EDITABLE_INPUT_FIELD");
    }
    public void testQueuedFocusChangedBeforeInputRetriesOnlyItsSuffixAfterRestart() throws Exception {
        verifyQueuedReceiverRefusal("FOCUS_CHANGED");
    }
    private void useCloudFixture() {
        context.getSharedPreferences("connection",0).edit().clear()
                .putString("cloudUrl","http://127.0.0.1:"+server.getLocalPort()).putString("cloudToken","fixture")
                .putString("cloudDeviceId","fixture-android").putString("processingDestination","cloud").commit();
    }
    public void testCloudTargetPreparationFailureRetriesOnlyUnsubmittedSuffix() throws Exception {
        String id="before-enqueue",suffix=id+"-part-2";
        useCloudFixture();
        prepareMultipart(id); malformedTargetId=suffix;
        sendDraft(); awaitSends(1); awaitEnabled("תמלול חדש");
        assertEquals(Collections.singletonList(id+"-part-1"),sentIds);
        restart(); malformedTargetId=""; sendDraft(); awaitText("");
        assertEquals(Arrays.asList(id+"-part-1",suffix+"-retry-1"),sentIds);
        assertEquals("Synthetic suffix",lastSent);
        assertFalse(queriedIds.contains(suffix));
    }
    public void testExpiredFastTicketThenQueueRejectionRetriesOnlyItsSuffix() throws Exception {
        String id="expired-fast",suffix=id+"-part-2";
        useCloudFixture(); prepareMultipart(id);
        fastTicketFor=suffix; expiredFastTicket=true; offlineSendId=suffix;
        sendDraft(); awaitSends(2); awaitEnabled("תמלול חדש"); restart(); sendDraft(); awaitText("");
        assertEquals(Arrays.asList(id+"-part-1",suffix,suffix+"-retry-1"),sentIds);
        assertEquals("Synthetic suffix",lastSent);
    }
    public void testDispatchedFastRequestThenQueueRejectionOnlyQueriesItsSuffix() throws Exception {
        String id="unconfirmed-fast",suffix=id+"-part-2";
        useCloudFixture(); String value=prepareMultipart(id);
        fastTicketFor=suffix; offlineSendId=suffix; deliveryState="unknown";
        sendDraft(); awaitSends(2); awaitEnabled("תמלול חדש"); restart(); sendDraft(); awaitEnabled("תמלול חדש");
        assertEquals(value,text());
        assertEquals(Arrays.asList(id+"-part-1",suffix),sentIds);
        assertEquals(suffix,queriedIds.get(queriedIds.size()-1));
    }
    public void testNewPasteBoundariesPreserveUnicodeAndLegacyPendingParts() {
        int limit=BridgeClient.PASTE_PART_LIMIT;
        String value="z".repeat(limit-1)+"😀"+"w".repeat(limit);
        List<String> parts=BridgeClient.pasteParts(value,limit);
        assertEquals(value,String.join("",parts));
        for(String part:parts) {
            assertTrue(part.length()<=limit);
            assertFalse(Character.isHighSurrogate(part.charAt(part.length()-1)));
            assertFalse(Character.isLowSurrogate(part.charAt(0)));
        }
        String oldId="persisted-old-boundary";
        var draft=context.getSharedPreferences("draft",0);
        draft.edit().putString("handoffId",oldId).putBoolean("handoffMultipart",true)
                .putInt("handoffIndex",1).putBoolean("handoffAttempted",true).remove("handoffPartLimit").commit();
        DraftHandoff restored=DraftHandoff.restore(draft,oldId,value);
        assertEquals(BridgeClient.OLD_PASTE_PART_LIMIT,restored.partLimit);
        assertEquals(value.substring(BridgeClient.OLD_PASTE_PART_LIMIT),restored.parts.get(restored.index));
        assertEquals(oldId+"-part-2",restored.partId());
        assertTrue(restored.attempted);
    }
    public void testTranslationModelReasoningAndSpeedSurviveReopening() throws Exception {
        finishAndAwaitDraft();
        modelFixture = new JSONObject().put("connected", true).put("translationModel", "one")
                .put("translationEffort", "low").put("translationSpeed", "standard");
        String origin = "http://127.0.0.1:" + server.getLocalPort();
        context.getSharedPreferences("connection", 0).edit().clear()
                .putString("cloudUrl", origin).putString("cloudToken", "local-fixture")
                .putString("processingDestination", "cloud").commit();
        launch();
        click("הגדרות");
        typeInDialogField("חיפוש בהגדרות", "רמת חשיבה");
        clickDialogTextByDesc("מודל תרגום וליטוש");
        checkSettingsSummary("מודל תרגום וליטוש", "Model One");
        checkSettingsSummary("רמת חשיבה", "Low");
        checkSettingsSummary("מהירות עיבוד", "Standard");
        clickDialogTextByDesc("מהירות עיבוד");
        clickDialogText("ביטול");
        checkSettingsSummary("מהירות עיבוד", "Standard");
        assertTrue(modelWrites.isEmpty());
        selectModelChoice("מודל תרגום וליטוש", "Model Two");
        selectModelChoice("רמת חשיבה", "High");
        selectModelChoice("מהירות עיבוד", "Priority");
        assertEquals(Arrays.asList("translationModel=two", "translationEffort=high", "translationSpeed=fast"), modelWrites);
        clickDialogTextByDesc("סגירת הגדרות");
        restart();
        click("הגדרות");
        clickDialogTextByDesc("מודל תרגום וליטוש");
        checkSettingsSummary("מודל תרגום וליטוש", "Model Two");
        checkSettingsSummary("רמת חשיבה", "High");
        checkSettingsSummary("מהירות עיבוד", "Priority");
        screenshot("settings-model-options");
        clickDialogTextByDesc("סגירת הגדרות");
    }

    private void checkSettingsSummary(String title, String label) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 6000;
        do {
            AccessibilityNodeInfo item = dialogControl(title, false);
            if (item.isEnabled() && !item.findAccessibilityNodeInfosByText(label).isEmpty()) return;
            Thread.sleep(60);
        } while (android.os.SystemClock.elapsedRealtime() < deadline);
        fail("Missing enabled setting " + title + " with value " + label);
    }

    private void selectModelChoice(String title, String label) throws Exception {
        clickDialogTextByDesc(title);
        long until = android.os.SystemClock.elapsedRealtime() + 6000;
        boolean selected = false;
        while (!selected && android.os.SystemClock.elapsedRealtime() < until) {
            AccessibilityNodeInfo root = getInstrumentation().getUiAutomation().getRootInActiveWindow();
            if (root != null) {
                for (AccessibilityNodeInfo option : root.findAccessibilityNodeInfosByText(label)) {
                    if (option.isCheckable() && android.text.TextUtils.equals(label, option.getText())) {
                        selected = option.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                        if (selected) break;
                    }
                }
            }
            if (!selected) Thread.sleep(60);
        }
        assertTrue("Model option not selectable: " + label, selected);
        checkSettingsSummary(title, label);
    }

    public void testEngineSelectorAndSettingsCheckboxesRemainEnabled() throws Exception {
        getInstrumentation().runOnMainSync(() -> {
            Button engine = (Button) view("מנוע תמלול");
            assertEquals(View.VISIBLE, engine.getVisibility());
            assertTrue(engine.isEnabled());
            assertTrue(engine.getText().toString().contains("ElevenLabs Scribe v3"));
        });
        click("הגדרות");
        clickDialogTextByDesc("מנועי תמלול");
        long until = System.currentTimeMillis() + 6000;
        boolean foundAll = false;
        while (System.currentTimeMillis() < until && !foundAll) {
            AccessibilityNodeInfo root = getInstrumentation().getUiAutomation().getRootInActiveWindow();
            if (root != null) {
                boolean eleven = false, gemini = false, qwen = false;
                for (AccessibilityNodeInfo n : root.findAccessibilityNodeInfosByText("ElevenLabs Scribe v3")) {
                    if (n.isCheckable() && n.isEnabled()) eleven = true;
                }
                for (AccessibilityNodeInfo n : root.findAccessibilityNodeInfosByText("Gemini Transcribe")) {
                    if (n.isCheckable() && n.isEnabled()) gemini = true;
                }
                for (AccessibilityNodeInfo n : root.findAccessibilityNodeInfosByText("Qwen ASR")) {
                    if (n.isCheckable() && n.isEnabled()) qwen = true;
                }
                foundAll = eleven && gemini && qwen;
            }
            if (!foundAll) Thread.sleep(80);
        }
        assertTrue("All transcription engine checkboxes must be enabled in Settings", foundAll);
        clickDialogTextByDesc("סגירת הגדרות");
    }

    private AccessibilityNodeInfo dialogControl(String name, boolean editable) throws Exception {
        long until = android.os.SystemClock.elapsedRealtime() + 6000;
        while (android.os.SystemClock.elapsedRealtime() < until) {
            AccessibilityNodeInfo root = getInstrumentation().getUiAutomation().getRootInActiveWindow();
            java.util.ArrayDeque<AccessibilityNodeInfo> queue = new java.util.ArrayDeque<>();
            if (root != null) queue.add(root);
            while (!queue.isEmpty()) {
                AccessibilityNodeInfo node = queue.remove();
                if (editable) {
                    // Searching visible text alone misses a hint when the field already holds a value.
                    if (node.isEditable() && android.text.TextUtils.equals(name, node.getHintText())) return node;
                } else if (node.isClickable() && android.text.TextUtils.equals(name, node.getContentDescription())) {
                    return node;
                }
                for (int i = 0; i < node.getChildCount(); i++) {
                    AccessibilityNodeInfo child = node.getChild(i);
                    if (child != null) queue.add(child);
                }
            }
            Thread.sleep(60);
        }
        throw new AssertionError("Dialog control unavailable: " + name);
    }

    private void clickDialogTextByDesc(String desc) throws Exception {
        assertTrue(dialogControl(desc, false).performAction(AccessibilityNodeInfo.ACTION_CLICK));
        getInstrumentation().waitForIdleSync();
    }

    private void typeInDialogField(String hint, String value) throws Exception {
        android.os.Bundle args = new android.os.Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
        assertTrue(dialogControl(hint, true).performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args));
        getInstrumentation().waitForIdleSync();
    }

    public void testSettingsChoicesAndWritingContextSurviveReopening() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("dictation-options", 0);
        boolean initial = prefs.getBoolean("auto-stop-silence", false);
        prefs.edit().putString("context", "Weekly sync").commit();
        click("הגדרות");
        clickDialogTextByDesc("הקלטה והדבקה");
        clickDialogText("עצירה אוטומטית אחרי שתי דקות רצופות של שקט");
        assertEquals(!initial, prefs.getBoolean("auto-stop-silence", initial));
        screenshot("settings-recording");
        clickDialogTextByDesc("חזרה להגדרות");
        clickDialogTextByDesc("מילים ושמות");
        String sample = "TypeBridge, שיחת צוות";
        typeInDialogField("שמות, מונחים והקשר לכתיבה", sample);
        screenshot("settings-writing");
        clickDialogText("שמירה");
        restart();
        assertEquals(sample, prefs.getString("context", ""));
        assertEquals(!initial, prefs.getBoolean("auto-stop-silence", initial));
        click("הגדרות");
        clickDialogTextByDesc("שפות ותרגום");
        screenshot("settings-languages");
        clickDialogTextByDesc("סגירת הגדרות");
    }

    public void testMultipleEngineSummarySurvivesBackAndReopen() throws Exception {
        click("הגדרות");
        clickDialogTextByDesc("מנועי תמלול");
        toggleEngine("ElevenLabs Scribe v3");
        toggleEngine("Gemini Transcribe");
        toggleEngine("Qwen ASR");
        clickDialogTextByDesc("חזרה להגדרות");
        checkSettingsSummary("מנועי תמלול", "Gemini · Qwen");
        clickDialogTextByDesc("סגירת הגדרות");
        restart();
        click("הגדרות");
        checkSettingsSummary("מנועי תמלול", "Gemini · Qwen");
        clickDialogTextByDesc("סגירת הגדרות");
    }

    private void toggleEngine(String provider) throws Exception {
        UiAutomation automation = getInstrumentation().getUiAutomation();
        awaitSettingsText(provider);
        for (AccessibilityNodeInfo item : automation.getRootInActiveWindow().findAccessibilityNodeInfosByText(provider)) {
            if (item.isCheckable() && item.isEnabled()) {
                assertTrue(item.performAction(AccessibilityNodeInfo.ACTION_CLICK));
                getInstrumentation().waitForIdleSync();
                return;
            }
        }
        fail("Missing engine " + provider);
    }

    public void testSettingsSummaryKeepsItsAlignmentOnBack() throws Exception {
        click("הגדרות");
        Bitmap before = settingsRowImage("שפת דיבור");
        clickDialogTextByDesc("מנועי תמלול");
        clickDialogTextByDesc("חזרה להגדרות");
        Bitmap after = settingsRowImage("שפת דיבור");
        try {
            assertTrue("Speech language summary moved after Back", before.sameAs(after));
        } finally {
            before.recycle();
            after.recycle();
        }
        clickDialogTextByDesc("סגירת הגדרות");
    }

    private Bitmap settingsRowImage(String label) throws Exception {
        UiAutomation automation = getInstrumentation().getUiAutomation();
        Rect bounds = new Rect();
        dialogControl(label, false).getBoundsInScreen(bounds);
        automation.waitForIdle(350, 3000);
        Bitmap screen = automation.takeScreenshot();
        assertNotNull(screen);
        try {
            return Bitmap.createBitmap(screen, bounds.left, bounds.top, bounds.width(), bounds.height());
        } finally {
            screen.recycle();
        }
    }

    public void testSettingsAndModelPickerMatchEditorInBothSystemModes() throws Throwable {
        runTestOnUiThread(() -> {
            boolean lightEditor = Color.luminance(VoicePanel.BACKGROUND) >= 0.5f;
            for (int night : new int[]{Configuration.UI_MODE_NIGHT_NO, Configuration.UI_MODE_NIGHT_YES}) {
                ContextThemeWrapper host = new ContextThemeWrapper(activity, R.style.AppTheme);
                Configuration override = new Configuration();
                override.uiMode = night;
                host.applyOverrideConfiguration(override);
                assertEquals(night, host.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK);
                SettingsSheet sheet = new SettingsSheet(new BridgeUi(host));
                ViewGroup content = sheet.findViewById(android.R.id.content);
                int paper = ((ColorDrawable) content.getChildAt(0).getBackground()).getColor();
                assertEquals("Settings background", lightEditor, Color.luminance(paper) >= 0.5f);
                assertEquals("Settings title", !lightEditor, Color.luminance(sheet.ink) >= 0.5f);
                Context picker = new android.app.AlertDialog.Builder(sheet.getContext()).getContext();
                android.content.res.TypedArray colors = picker.obtainStyledAttributes(
                        new int[]{android.R.attr.textColorPrimary});
                try {
                    assertTrue(colors.hasValue(0));
                    assertEquals("Model picker text", !lightEditor, Color.luminance(colors.getColor(0, 0)) >= 0.5f);
                } finally {
                    colors.recycle();
                }
            }
        });
    }

    public void testSettingsSearchBackAndReopenPreserveDraft() throws Exception {
        String original = "Draft before settings";
        edit(original);
        click("הגדרות");
        typeInDialogField("חיפוש בהגדרות", "no-such-setting");
        awaitSettingsText("לא נמצאו הגדרות מתאימות");
        clickDialogTextByDesc("ניקוי חיפוש");
        typeInDialogField("חיפוש בהגדרות", "שקט");
        clickDialogTextByDesc("הקלטה והדבקה");
        awaitSettingsText("עצירה אוטומטית אחרי שתי דקות רצופות של שקט");
        clickDialogTextByDesc("חזרה להגדרות");
        assertEquals("שקט", dialogControl("חיפוש בהגדרות", true).getText().toString());
        clickDialogTextByDesc("סגירת הגדרות");
        awaitText(original);
        restart();
        awaitText(original);
        click("הגדרות");
        clickDialogTextByDesc("מנועי תמלול");
        clickDialogTextByDesc("סגירת הגדרות");
        awaitText(original);
        assertEquals(0, sends.get());
        assertEquals(0, transcriptions.get());
    }

    public void testSettingsTranslationAndReviewTogglesPersistSeparately() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("dictation-options", 0);
        prefs.edit().putBoolean("live-first", true).putBoolean("fast-chinese", false).commit();
        String target = LanguageCatalog.getTargetLanguage(prefs);
        click("הגדרות");
        clickDialogTextByDesc("שפות ותרגום");
        clickDialogText("תמלול חי עם גיבוי מלא");
        clickDialogText("תרגום מהיר לסינית ולעברית · Qwen");
        clickDialogTextByDesc("חזרה להגדרות");
        clickDialogTextByDesc("הקלטה והדבקה");
        clickDialogText("הדבקה מיידית בסיום ההקלטה");
        clickDialogTextByDesc("סגירת הגדרות");
        restart();
        assertFalse(prefs.getBoolean("live-first", true));
        assertTrue(prefs.getBoolean("fast-chinese", false));
        assertTrue(prefs.getBoolean("instant-after-review-v1", false));
        assertEquals(target, LanguageCatalog.getTargetLanguage(prefs));
        assertEquals(0, sends.get());
    }

    private void awaitSettingsText(String text) throws Exception {
        long until = android.os.SystemClock.elapsedRealtime() + 6000;
        while (android.os.SystemClock.elapsedRealtime() < until) {
            AccessibilityNodeInfo root = getInstrumentation().getUiAutomation().getRootInActiveWindow();
            if (root != null && !root.findAccessibilityNodeInfosByText(text).isEmpty()) return;
            Thread.sleep(60);
        }
        fail("Missing setting: " + text);
    }

    public void testReviewRewriteUndoFailureAndExplicitSend() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(TranscriptHistory.RETAIN_TEXT,true).commit();
        screenshot("review-home");
        assertFalse(context.getSharedPreferences("dictation-options",0).getBoolean("instant-after-review-v1",false));
        String original="I, uh, I has a question. Maybe tomorrow we can, can discuss it.";
        edit(original); click("ליטוש הניסוח");
        getInstrumentation().runOnMainSync(()->assertFalse(view("הדבקה במחשב").isEnabled()));
        awaitText("I have a question. Maybe we can discuss it tomorrow.");
        assertEquals("Polishing must not send",0,sends.get());
        screenshot("review-polished");
        click("ביטול הליטוש"); awaitText(original);
        edit("אני אה אני רוצה לשלוח את זה מחר אולי."); click("ליטוש הניסוח");
        awaitText("אני רוצה לשלוח את זה מחר, אולי.");
        screenshot("review-hebrew");
        getInstrumentation().runOnMainSync(()->activity.finish()); getInstrumentation().waitForIdleSync(); launch();
        assertEquals("אני רוצה לשלוח את זה מחר, אולי.",text());
        click("ביטול הליטוש"); awaitText("אני אה אני רוצה לשלוח את זה מחר אולי.");
        edit("FAIL: keep my unsent draft"); click("ליטוש הניסוח");
        long until=System.currentTimeMillis()+6000;
        final boolean[] enabled={false};
        do { Thread.sleep(60); getInstrumentation().runOnMainSync(()->enabled[0]=view("ליטוש הניסוח").isEnabled()); } while(!enabled[0]&&System.currentTimeMillis()<until);
        assertTrue(enabled[0]); assertEquals("FAIL: keep my unsent draft",text()); assertEquals(0,sends.get());
        edit("Reviewed and manually edited text.");
        click("הדבקה במחשב");
        until=System.currentTimeMillis()+6000;
        while(sends.get()==0&&System.currentTimeMillis()<until)Thread.sleep(60);
        assertEquals(1,sends.get()); assertEquals("Reviewed and manually edited text.",lastSent);
        awaitText("");
        assertEquals(1,history().length());
        assertEquals(lastSent,history().getJSONObject(0).getString("text"));
        assertTrue(history().getJSONObject(0).getBoolean("delivered"));
        screenshot("review-ready-for-next");
    }
    private JSONArray history() throws Exception {
        return new JSONArray(context.getSharedPreferences("draft",0).getString("history","[]"));
    }
    private void restart() {
        getInstrumentation().runOnMainSync(()->activity.finish()); getInstrumentation().waitForIdleSync(); launch();
    }
    private void awaitEnabled(String name) throws Exception {
        long until=System.currentTimeMillis()+6000; final boolean[] enabled={false};
        do { getInstrumentation().runOnMainSync(()->enabled[0]=view(name).isEnabled()); if(!enabled[0])Thread.sleep(60); }
        while(!enabled[0]&&System.currentTimeMillis()<until);
        assertTrue(name+" enabled",enabled[0]);
    }
    private void awaitShown(String name) throws Exception {
        long until = android.os.SystemClock.elapsedRealtime() + 6000;
        boolean[] shown = {false};
        do {
            getInstrumentation().runOnMainSync(() -> {
                View found = find(activity.getWindow().getDecorView(), name);
                shown[0] = found != null && found.isShown();
            });
            if (shown[0]) return;
            Thread.sleep(50);
        } while (android.os.SystemClock.elapsedRealtime() < until);
        fail("Expected visible status: " + name);
    }
    private void clickDialogText(String text) throws Exception {
        long until=System.currentTimeMillis()+6000;
        while(System.currentTimeMillis()<until) {
            AccessibilityNodeInfo root=getInstrumentation().getUiAutomation().getRootInActiveWindow();
            if(root!=null) for(AccessibilityNodeInfo node:root.findAccessibilityNodeInfosByText(text)) {
                if(text.contentEquals(node.getText()==null?"":node.getText())&&node.isClickable()) {
                    assertTrue(node.performAction(AccessibilityNodeInfo.ACTION_CLICK)); getInstrumentation().waitForIdleSync(); return;
                }
            }
            Thread.sleep(60);
        }
        fail("Dialog action unavailable: "+text);
    }
    public void testRealRecordingContinuesBeyondOneMinute() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(CaptureStorage.KEEP_AUDIO,true).commit();
        long began=System.currentTimeMillis();
        awaitEnabled("התחלת הקלטה"); click("התחלת הקלטה");
        long until=android.os.SystemClock.elapsedRealtime()+63_000;
        while(android.os.SystemClock.elapsedRealtime()<until) {
            Thread.sleep(1000);
            getInstrumentation().runOnMainSync(()->assertTrue(view("סיום הקלטה").isEnabled()));
        }
        screenshot("recording-past-minute"); click("סיום הקלטה");
        awaitText(RECORDING_RESULT);
        assertTrue(transcriptions.get()>0); assertEquals(0,sends.get());
        long longest=0;
        File recordingsDir = CaptureStorage.archive(context);
        File[] recordedFiles = recordingsDir.listFiles();
        if (recordedFiles != null) for(File file:recordedFiles) {
            if(!file.isFile()||!file.getName().endsWith(".m4a")||file.lastModified()<began)continue;
            android.media.MediaExtractor extractor=new android.media.MediaExtractor();
            try { extractor.setDataSource(file.getAbsolutePath()); longest=Math.max(longest,extractor.getTrackFormat(0).getLong(android.media.MediaFormat.KEY_DURATION)); }
            finally { extractor.release(); }
        }
        android.util.Log.i("TypeBridgeRecordingTest", "Sustained capture: encodedMicros=" + longest + ", fixtureRequests=" + transcriptions.get());
        assertTrue("The real encoded audio exceeds one minute; got " + longest + " us",longest>60_000_000);
    }
    public void testImpossibleWallClockTrimUploadsOriginalAac() throws Exception {
        File source = LongRecordingTest.syntheticAudio(context.getCacheDir(), 3, 0);
        byte[] original = Files.readAllBytes(source.toPath());
        long encodedDuration = LongRecordingTest.duration(source);
        assertTrue(encodedDuration >= 3_000_000);
        BridgeClient client = new BridgeClient(context);
        for (long trim : new long[]{encodedDuration, encodedDuration + 2_000_000}) {
            JSONObject result = client.transcribe(new AudioCapture.Recording(source, trim + 1_000_000, trim, client.recordingDestination().scope()),
                UUID.randomUUID().toString(), "dictation", "auto", "", "", new JSONArray().put("elevenlabs"), (done, total) -> {});
            assertTrue("The normal transcribe endpoint must receive the full original AAC container",
                Arrays.equals(original, lastTranscribedAudio));
            assertEquals(RECORDING_RESULT, result.getString("transcript"));
            assertEquals(RECORDING_RESULT, result.getString("output"));
        }
        assertEquals(2, transcriptions.get());
        assertEquals(0, sends.get());

        List<File> trimmed = AudioSegments.split(new AudioCapture.Recording(source, encodedDuration, encodedDuration - 500_000), AudioSegments.PART_MICROS);
        assertEquals(1, trimmed.size());
        long retained = LongRecordingTest.duration(trimmed.get(0));
        assertTrue("A valid trim can leave less than a second; got " + retained + " us",
            retained >= 450_000 && retained <= 550_000);
    }
    public void testRetryRetainsSpeechWhenOnlyPartOfThePauseWasEncoded() throws Exception {
        File cache = context.getCacheDir();
        File source = LongRecordingTest.syntheticAudio(cache, 12, 0, 10);
        SharedPreferences draft = context.getSharedPreferences("draft", 0);
        VoicePanel.savePendingDraft(draft, new AudioCapture.Recording(source, 20_000_000, 9_000_000, new BridgeClient(context).recordingDestination().scope()),
            UUID.randomUUID().toString(), "dictation", "auto", "", "", new JSONArray().put("elevenlabs"), false);
        JSONObject pending = new JSONObject(draft.getString("pendingRecording", ""));
        restart(); click("ניסיון חוזר לתמלול"); awaitText(RECORDING_RESULT);
        String timedPartId = lastPartId;
        File uploaded = File.createTempFile("synthetic-upload-", ".m4a", cache);
        try {
            Files.write(uploaded.toPath(), lastTranscribedAudio);
            long retained = LongRecordingTest.duration(uploaded);
            assertTrue("Keep ten seconds of signal plus the one-second margin", retained >= 10_950_000 && retained <= 11_050_000);
            assertSameAudioPrefix(source, uploaded, 10_000_000);
        } finally { Files.deleteIfExists(uploaded.toPath()); }

        // Same persisted operation from before duration was recorded. Its old part ID
        // may be cached at the endpoint, but the retry must upload the full source.
        edit(""); pending.remove("capturedMicros");
        draft.edit().putString("pendingRecording", pending.toString()).commit();
        restart(); click("ניסיון חוזר לתמלול"); awaitText(RECORDING_RESULT);
        assertTrue(Arrays.equals(Files.readAllBytes(source.toPath()), lastTranscribedAudio));
        assertFalse(timedPartId.equals(lastPartId));
        assertEquals(2, transcriptions.get());
        assertEquals(0, sends.get());
    }
    private static void assertSameAudioPrefix(File source, File uploaded, long endMicros) throws Exception {
        MediaExtractor expected = new MediaExtractor(), actual = new MediaExtractor();
        try {
            expected.setDataSource(source.getAbsolutePath()); expected.selectTrack(0);
            actual.setDataSource(uploaded.getAbsolutePath()); actual.selectTrack(0);
            ByteBuffer a = ByteBuffer.allocate(16 * 1024), b = ByteBuffer.allocate(16 * 1024);
            while (expected.getSampleTime() >= 0 && expected.getSampleTime() < endMicros) {
                int size = expected.readSampleData(a, 0);
                assertEquals("Missing or shortened AAC frame", size, actual.readSampleData(b, 0));
                a.position(0).limit(size); b.position(0).limit(size);
                assertTrue("The protected AAC frames must be unchanged and in order", a.equals(b));
                a.clear(); b.clear(); expected.advance(); actual.advance();
            }
            assertTrue("Fixture covers the whole signal", expected.getSampleTime() >= endMicros);
        } finally { expected.release(); actual.release(); }
    }

    public void testUpgradeAfterLastPartFailureKeepsPaidPrefixAndRetriesFullTail() throws Exception {
        File source = LongRecordingTest.syntheticAudio(context.getCacheDir(), 190, 0);
        byte[] original = Files.readAllBytes(source.toPath());
        long trim = 5_000_000;
        List<File> old = AudioSegments.split(new AudioCapture.Recording(source, LongRecordingTest.duration(source), trim), AudioSegments.PART_MICROS);
        List<File> full = AudioSegments.split(source);
        assertEquals(3, old.size()); assertEquals(3, full.size());
        assertTrue(LongRecordingTest.duration(old.get(2)) < LongRecordingTest.duration(full.get(2)));
        String operation = "legacy-last-operation", lastId = operation + "-part-2";
        LongRecordingTest.legacyState(old.get(0), operation, operation + "-part-0", "Paid first.");
        LongRecordingTest.legacyState(old.get(1), operation, operation + "-part-1", "Paid middle.");
        LongRecordingTest.legacyState(old.get(2), operation, lastId, null);
        String before = "Unsent draft.";
        edit(before);
        SharedPreferences draft = context.getSharedPreferences("draft", 0);
        String pending = new JSONObject().put("audio", source.getAbsolutePath()).put("id", operation)
            .put("trimMicros", trim).put("mode", "dictation").put("language", "auto").put("target", "en")
            .put("providers", new JSONArray().put("elevenlabs")).put("context", "").put("append", true).toString();
        draft.edit().putString("pendingRecording", pending).commit();

        failTranscription = true;
        restart(); click("ניסיון חוזר לתמלול"); clickDialogText("שליחה ליעד הזה"); awaitShown("ניסיון חוזר לתמלול");
        assertEquals(1, transcriptions.get()); assertFalse(lastId.equals(lastPartId));
        assertTrue(Arrays.equals(Files.readAllBytes(full.get(2).toPath()), lastTranscribedAudio));
        JSONObject rebound = new JSONObject(draft.getString("pendingRecording", ""));
        assertEquals(new BridgeClient(context).recordingDestination().scope(), rebound.getString("destinationScope"));
        assertEquals(operation, rebound.getString("id"));
        assertEquals(before, text());
        pending = rebound.toString();

        failTranscription = false;
        restart(); click("ניסיון חוזר לתמלול"); awaitText(before + "\n\nPaid first.\n\nPaid middle.\n\n" + RECORDING_RESULT);
        assertEquals(2, transcriptions.get()); assertEquals(0, sends.get());
        assertTrue(Arrays.equals(original, Files.readAllBytes(source.toPath())));

        // Same pending snapshot and identical prefix, but a different provider selection on Retry.
        edit(before); draft.edit().putString("pendingRecording", pending).commit();
        context.getSharedPreferences("dictation-options", 0).edit().putBoolean("provider-elevenlabs", false).putBoolean("provider-qwen", true).commit();
        failTranscription = true;
        restart(); click("ניסיון חוזר לתמלול"); awaitShown("ניסיון חוזר לתמלול");
        JSONObject changed = new JSONObject(draft.getString("pendingRecording", ""));
        assertFalse(operation.equals(changed.getString("id")));
        assertEquals("qwen", changed.getJSONArray("providers").getString(0));
        assertEquals(3, transcriptions.get()); assertFalse((operation + "-part-0").equals(lastPartId));
        assertTrue(Arrays.equals(Files.readAllBytes(full.get(0).toPath()), lastTranscribedAudio));
        assertEquals(before, text()); assertEquals(0, sends.get());
    }
    public void testLegacyRecordingRequiresDestinationConfirmation() throws Exception {
        File source = LongRecordingTest.syntheticAudio(context.getCacheDir(), 3, 0);
        SharedPreferences draft = context.getSharedPreferences("draft", 0);
        JSONObject legacy = new JSONObject().put("audio", source.getAbsolutePath()).put("id", UUID.randomUUID().toString())
            .put("mode", "dictation").put("language", "auto").put("target", "en").put("providers", new JSONArray().put("elevenlabs"));
        draft.edit().putString("pendingRecording", legacy.toString()).commit();
        restart();
        click("ניסיון חוזר לתמלול");
        clickDialogText("ביטול");
        assertEquals(0, transcriptions.get());
        assertEquals(legacy.toString(), draft.getString("pendingRecording", ""));
        assertTrue(source.isFile());
        click("ניסיון חוזר לתמלול");
        clickDialogText("שליחה ליעד הזה");
        awaitText(RECORDING_RESULT);
        assertEquals(1, transcriptions.get());
        assertEquals(0, sends.get());
    }

    public void testEmptySavedRecordingFailsWithoutClearingRetryOrDraft() throws Exception {
        checkEmptyRecording("Unsent draft before empty recording");
    }
    public void testFirstEmptyRecordingKeepsDiagnosisAfterConnectionRefresh() throws Exception {
        checkEmptyRecording("");
    }
    private void checkEmptyRecording(String draftText) throws Exception {
        File empty = File.createTempFile("synthetic-empty-", ".m4a", context.getCacheDir());
        try {
            edit(draftText);
            SharedPreferences draft = context.getSharedPreferences("draft", 0);
            VoicePanel.savePendingDraft(draft, new AudioCapture.Recording(empty, 4_000_000, 3_000_000, new BridgeClient(context).recordingDestination().scope()),
                UUID.randomUUID().toString(), "dictation", "auto", "", "", new JSONArray().put("elevenlabs"), true);
            String pending = draft.getString("pendingRecording", "");
            assertFalse(pending.isEmpty());
            restart();
            click("ניסיון חוזר לתמלול");
            String diagnosis = "לא נקלט שמע בהקלטה. אפשר להקליט שוב.";
            awaitShown(diagnosis);
            if (draftText.isEmpty()) {
                // Wait for a specific later response to be rendered, not a nominal poll interval.
                fixtureDesktopName = "REFRESHED";
                awaitShown("מחובר ל־REFRESHED  ·  מוכן להדבקה");
            }
            getInstrumentation().runOnMainSync(() -> {
                assertTrue(view(diagnosis).isShown());
                View retry = view("ניסיון חוזר לתמלול");
                assertTrue(retry.isShown() && retry.isEnabled());
            });
            assertEquals(draftText, text());
            assertEquals(pending, draft.getString("pendingRecording", ""));
            assertTrue(empty.isFile());
            assertEquals(0L, empty.length());
            assertEquals(0, transcriptions.get());
            assertEquals(0, sends.get());
        } finally { Files.deleteIfExists(empty.toPath()); }
    }
    public void testFailedRecordingCanResumeAfterRestartWithoutAutomaticSend() throws Exception {
        failTranscription=true;
        click("התחלת הקלטה"); Thread.sleep(1500); click("סיום הקלטה");
        long until=System.currentTimeMillis()+6000;
        while(transcriptions.get()==0&&System.currentTimeMillis()<until)Thread.sleep(60);
        awaitEnabled("התחלת הקלטה");
        String pending=context.getSharedPreferences("draft",0).getString("pendingRecording","");
        assertFalse(pending.isEmpty()); assertTrue(new File(new JSONObject(pending).getString("audio")).isFile());
        assertTrue("Normal capture persists elapsed time for retry", new JSONObject(pending).getLong("capturedMicros") > 0);
        restart(); failTranscription=false; click("ניסיון חוזר לתמלול");
        awaitText(RECORDING_RESULT);
        assertEquals(2,transcriptions.get()); assertEquals(0,sends.get());
        assertEquals("",context.getSharedPreferences("draft",0).getString("pendingRecording",""));
    }
    public void testInterruptedFinalizationRetriesOnlyMarkedCaptures() throws Exception {
        SharedPreferences draft = context.getSharedPreferences("draft", 0);
        File active = CaptureStorage.begin(context);
        Files.write(active.toPath(), new byte[]{1});
        draft.edit().putString("pendingRecording", new JSONObject().put("audio", active.getAbsolutePath()).toString()).commit();

        File completed = CaptureStorage.begin(context);
        Files.write(completed.toPath(), new byte[]{2});
        File part = new File(completed.getParentFile(), "capture.m4a.synthetic.result.json");
        Files.write(part.toPath(), new byte[]{3});
        // Simulate process death after the result transaction commits but before filesystem cleanup.
        String marker = "completed-audio/" + completed.getParentFile().getName();
        draft.edit().putString("text", "טיוטה ששוחזרה").putBoolean(marker, true).commit();
        CaptureStorage.recover(context);
        CaptureStorage.recover(context);
        assertFalse(completed.getParentFile().exists());
        assertFalse(draft.contains(marker));
        assertTrue(active.isFile());
        assertEquals("טיוטה ששוחזרה", draft.getString("text", ""));

        // A late callback from a different session must preserve the newer retry reference.
        File late = CaptureStorage.begin(context);
        Files.write(late.toPath(), new byte[]{4});
        assertTrue(CaptureStorage.complete(context, draft, draft.edit(), late));
        assertEquals(active.getAbsolutePath(), new JSONObject(draft.getString("pendingRecording","")).getString("audio"));
        assertTrue(active.isFile());
        TranscriptHistory history = new TranscriptHistory(draft, context.getSharedPreferences("dictation-options", 0));
        assertTrue(history.save(null, true));
        assertEquals(active.getAbsolutePath(), new JSONObject(draft.getString("pendingRecording","")).getString("audio"));

        java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
        File older = CaptureStorage.begin(context);
        VoicePanel.savePendingDraft(draft, new AudioCapture.Recording(older, 0, 0), "older",
            "clean", "he", "en", "", new JSONArray(), false);
        java.util.concurrent.FutureTask<Boolean> completeOlder = new java.util.concurrent.FutureTask<>(() -> {
            start.await();
            return CaptureStorage.complete(context, draft, draft.edit(), older);
        });
        new Thread(completeOlder).start();
        start.countDown();
        VoicePanel.savePendingDraft(draft, new AudioCapture.Recording(active, 0, 0), "newer",
            "clean", "he", "en", "", new JSONArray(), false);
        assertTrue(completeOlder.get(5, java.util.concurrent.TimeUnit.SECONDS));
        assertEquals("newer", new JSONObject(draft.getString("pendingRecording","")).getString("id"));
        assertTrue(CaptureStorage.complete(context, draft, draft.edit(), active));
        assertFalse(active.getParentFile().exists());
    }
    public void testCompletedAudioAndRetryPartsRespectIndependentOptIn() throws Exception {
        File fixture = LongRecordingTest.syntheticAudio(context.getCacheDir(), 3, 0);
        byte[] expected = Files.readAllBytes(fixture.toPath());
        for (boolean keep : new boolean[]{false, true}) {
            if (keep) {
                click("הגדרות");
                clickDialogTextByDesc("שמירה במכשיר");
                clickDialogText("שמירת עותק מקומי של הקלטות חדשות");
                clickDialogTextByDesc("סגירת הגדרות");
            }
            getInstrumentation().runOnMainSync(() -> activity.finish());
            getInstrumentation().waitForIdleSync();
            File source = CaptureStorage.begin(context);
            Files.write(source.toPath(), expected);
            File session = source.getParentFile();
            File archived = new File(CaptureStorage.archive(context), session.getName().substring(5) + ".m4a");
            SharedPreferences draft = context.getSharedPreferences("draft", 0);
            draft.edit().putString("text", "").commit();
            AudioCapture.Recording recording = new AudioCapture.Recording(source, 3_000_000, 0,
                new BridgeClient(context).recordingDestination().scope());
            VoicePanel.savePendingDraft(draft, recording, UUID.randomUUID().toString(), "clean", "he", "en", "",
                new JSONArray().put("elevenlabs"), false);
            failTranscription = true;
            launch();
            click("ניסיון חוזר לתמלול");
            awaitShown("ניסיון חוזר לתמלול");
            assertTrue(source.isFile());
            assertFalse(archived.exists());
            failTranscription = false;
            click("ניסיון חוזר לתמלול");
            awaitText(RECORDING_RESULT);
            assertFalse("Finished audio and retry results must leave staging", session.exists());
            assertEquals(keep, archived.isFile());
            if (keep) {
                assertTrue(Arrays.equals(expected, Files.readAllBytes(archived.toPath())));
                Files.delete(archived.toPath());
            }
            assertEquals(0, history().length());
        }
    }
    public void testCompletedHistoryIsOptionalAcrossRestart() throws Exception {
        String retained = "תמלול שנבחר לשמירה";
        edit("תמלול להדבקה בלבד");
        sendDraft();
        awaitText("");
        assertEquals(0, history().length());

        edit("טיוטה שעוד לא נשלחה");
        click("תמלול חדש");
        clickDialogText("שמירת הטיוטה");
        restart();
        assertEquals("טיוטה שעוד לא נשלחה", text());
        click("הגדרות");
        clickDialogTextByDesc("שמירה במכשיר");
        clickDialogText("שמירת היסטוריית תמלולים במכשיר הזה");
        clickDialogTextByDesc("סגירת הגדרות");
        edit(retained);
        sendDraft();
        awaitText("");
        assertEquals(retained, history().getJSONObject(0).getString("text"));

        click("הגדרות");
        clickDialogTextByDesc("שמירה במכשיר");
        clickDialogText("שמירת היסטוריית תמלולים במכשיר הזה");
        clickDialogTextByDesc("סגירת הגדרות");
        restart();
        edit("תמלול נוסף להדבקה בלבד");
        sendDraft();
        awaitText("");
        assertEquals(1, history().length());
        assertEquals(retained, history().getJSONObject(0).getString("text"));
    }
    public void testNewTranscriptionArchivesAndRestoresWithoutSending() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(TranscriptHistory.RETAIN_TEXT,true).commit();
        String first="התמלול הראשון נשמר בהיסטוריה", second="A separate second transcription.";
        edit(first); screenshot("review-new-transcription"); click("תמלול חדש"); awaitText("");
        assertEquals(first,history().getJSONObject(0).getString("text"));
        assertFalse(history().getJSONObject(0).getBoolean("delivered"));
        edit(second); click("תמלול חדש"); awaitText(""); restart();
        assertEquals("",text()); assertEquals(2,history().length());
        click("היסטוריה"); screenshot("review-history"); clickDialogText(first); clickDialogText("פתיחה כטיוטה");
        awaitText(first); assertEquals(0,sends.get());
        edit("Unsent current draft"); click("היסטוריה"); clickDialogText(second); clickDialogText("פתיחה כטיוטה");
        awaitText(second); assertEquals(3,history().length());
        assertEquals("Unsent current draft",history().getJSONObject(0).getString("text"));
        assertEquals(0,sends.get());
    }
    public void testLandscapeKeepsDraftEditorAndSendReachable() throws Throwable {
        UiAutomation automation = getInstrumentation().getUiAutomation();
        int originalRotation = activity.getWindowManager().getDefaultDisplay().getRotation();
        boolean autoRotate = Settings.System.getInt(context.getContentResolver(), Settings.System.ACCELEROMETER_ROTATION, 0) != 0;
        try {
            rotateDisplay(automation, Configuration.ORIENTATION_PORTRAIT);
            edit("One short draft."); restart();
            awaitEnabled("הדבקה במחשב");
            getInstrumentation().waitForIdleSync();
            int[] shortBounds = new int[2];
            runTestOnUiThread(() -> {
                shortBounds[0] = view("טיוטה לעריכה").getHeight();
                shortBounds[1] = view("הדבקה במחשב").getBottom();
            });
            String draft = "Synthetic draft line.\n".repeat(300);
            edit(draft); restart();
            awaitEnabled("הדבקה במחשב");
            getInstrumentation().waitForIdleSync();
            runTestOnUiThread(() -> {
                EditText editor = (EditText) view("טיוטה לעריכה");
                assertEquals(draft, editor.getText().toString());
                assertTrue("Portrait editor has room to read the draft", editor.getHeight() > editor.getLineHeight());
                assertEquals("Portrait editor stays bounded", shortBounds[0], editor.getHeight());
                assertTrue("The draft scrolls inside the editor", editor.canScrollVertically(1) || editor.canScrollVertically(-1));
                assertEquals("Draft length cannot push actions down", shortBounds[1], view("הדבקה במחשב").getBottom());
            });
            rotateDisplay(automation, Configuration.ORIENTATION_LANDSCAPE);
            runTestOnUiThread(() -> {
                EditText editor = (EditText) view("טיוטה לעריכה");
                assertEquals(draft, editor.getText().toString());
                assertTrue("Landscape editor must have room to display text", editor.getHeight() > editor.getLineHeight());
                View send = view("הדבקה במחשב");
                send.requestRectangleOnScreen(new Rect(0, 0, send.getWidth(), send.getHeight()), true);
                Rect visible = new Rect();
                assertTrue("Send must be scrollable into view", send.getGlobalVisibleRect(visible));
                assertEquals(send.getHeight(), visible.height());
            });
            assertEquals("Rotation must not send the draft", 0, sends.get());
        } finally {
            try { assertTrue(automation.setRotation(originalRotation)); }
            finally { if (autoRotate) assertTrue(automation.setRotation(UiAutomation.ROTATION_UNFREEZE)); }
            getInstrumentation().waitForIdleSync();
        }
    }
    private void rotateDisplay(UiAutomation automation, int orientation) throws Exception {
        int rotation = activity.getWindowManager().getDefaultDisplay().getRotation();
        // The natural orientation can be landscape on a tablet or unfolded display.
        if (activity.getResources().getConfiguration().orientation != orientation) rotation = (rotation + 1) % 4;
        assertTrue(automation.setRotation(rotation));
        long until = android.os.SystemClock.uptimeMillis() + 6000;
        while (activity.getResources().getConfiguration().orientation != orientation
                && android.os.SystemClock.uptimeMillis() < until) Thread.sleep(50);
        getInstrumentation().waitForIdleSync();
        assertEquals(orientation, activity.getResources().getConfiguration().orientation);
    }
    public void testQueuedDeliverySurvivesRestartAndArchivesOnceAfterReceipt() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(TranscriptHistory.RETAIN_TEXT,true).commit();
        sendState="queued"; deliveryState="claimed"; String value="Archive only after the computer confirms insertion.";
        edit(value); awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב");
        long until=System.currentTimeMillis()+6000;
        while(sends.get()==0&&System.currentTimeMillis()<until)Thread.sleep(60);
        assertEquals(1,sends.get()); assertEquals(value,text()); assertEquals(0,history().length());
        getInstrumentation().runOnMainSync(()->assertFalse(view("תמלול חדש").isEnabled()));
        restart(); assertEquals(value,text()); assertEquals(0,history().length());
        deliveryState="inserted"; awaitText("");
        assertEquals(1,history().length()); assertEquals(value,history().getJSONObject(0).getString("text"));
        restart(); assertEquals("",text()); assertEquals(1,history().length()); assertEquals(1,sends.get());
    }
    public void testRejectedOrUncertainDeliveryKeepsDraftUntilNewTranscription() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(TranscriptHistory.RETAIN_TEXT,true).commit();
        for(String state:new String[]{"blocked","uncertain"}) {
            sendState=state; deliveryState=state; String value="Keep this draft when delivery is "+state;
            edit(value); awaitEnabled("הדבקה במחשב"); click("הדבקה במחשב"); awaitEnabled("תמלול חדש");
            assertEquals(value,text()); assertEquals(state.equals("blocked")?0:1,history().length());
            click("תמלול חדש"); awaitText("");
            assertEquals(value,history().getJSONObject(0).getString("text"));
            assertFalse(history().getJSONObject(0).getBoolean("delivered"));
        }
    }
    public void testPreviouslySentDraftMigratesAndCorruptHistoryNeverClearsText() throws Exception {
        context.getSharedPreferences("dictation-options",0).edit().putBoolean(TranscriptHistory.RETAIN_TEXT,true).commit();
        getInstrumentation().runOnMainSync(()->activity.finish()); getInstrumentation().waitForIdleSync();
        context.getSharedPreferences("draft",0).edit().putString("text","Already pasted before update")
            .putString("sent","Already pasted before update").putString("previous","Older saved draft").commit();
        launch(); assertEquals("",text()); assertEquals(2,history().length());
        restart(); assertEquals(2,history().length());
        edit("Keep this recoverable draft");
        context.getSharedPreferences("draft",0).edit().putString("history","invalid json").commit();
        click("תמלול חדש"); assertEquals("Keep this recoverable draft",text());
        assertEquals("invalid json",context.getSharedPreferences("draft",0).getString("history",""));
    }
    private static JSONArray options(String a, String first, String b, String second) throws JSONException {
        return new JSONArray().put(new JSONObject().put("value", a).put("label", first))
                .put(new JSONObject().put("value", b).put("label", second));
    }

    private void handle(Socket socket) throws Exception {
        try(socket) {
            InputStream in=socket.getInputStream(); ByteArrayOutputStream headerBytes=new ByteArrayOutputStream(); int next;
            String headers="";
            while((next=in.read())!=-1) {headerBytes.write(next); headers=headerBytes.toString("UTF-8"); if(headers.endsWith("\r\n\r\n"))break;}
            int length=0; for(String line:headers.split("\r\n"))if(line.toLowerCase(Locale.US).startsWith("content-length:"))length=Integer.parseInt(line.substring(15).trim());
            byte[] bytes=new byte[length]; for(int offset=0;offset<length;) {int read=in.read(bytes,offset,length-offset);if(read<0)break;offset+=read;}
            String route=headers.split(" ")[1]; JSONObject body=length==0?new JSONObject():new JSONObject(new String(bytes,StandardCharsets.UTF_8));
            JSONObject reply; int status=200;
            if(route.equals("/api/status")) {
                reply=new JSONObject("{\"desktop\":{\"connected\":true,\"id\":\"desktop-ui-test\",\"name\":\"TEST-PC\"},\"providers\":[{\"id\":\"elevenlabs\",\"configured\":true},{\"id\":\"gemini\",\"configured\":false},{\"id\":\"qwen\",\"configured\":false}],\"judge\":{\"configured\":true}}");
                reply.getJSONObject("desktop").put("name", fixtureDesktopName);
                if (modelFixture != null) reply.put("providerKeys", new JSONObject().put("modelSettings", modelFixture));
            } else if (modelFixture != null && route.equals("/api/model-options")) {
                reply = new JSONObject()
                        .put("translationModel", options("one", "Model One", "two", "Model Two"))
                        .put("translationEffort", options("low", "Low", "high", "High"))
                        .put("translationSpeed", options("standard", "Standard", "fast", "Priority"));
            } else if (modelFixture != null && route.equals("/api/providers/keys") && body.length() == 1) {
                String key = body.keys().next();
                modelWrites.add(key + "=" + body.getString(key));
                modelFixture.put(key, body.getString(key));
                reply = new JSONObject().put("providerKeys", new JSONObject().put("modelSettings", modelFixture));
            } else if(route.equals("/api/rewrite")) {
                Thread.sleep(250);
                if(body.getString("text").startsWith("FAIL")) {status=502;reply=new JSONObject().put("error","REWRITE_FAILED");}
                else reply=new JSONObject().put("output",body.getString("text").contains("אני")?"אני רוצה לשלוח את זה מחר, אולי.":"I have a question. Maybe we can discuss it tomorrow.").put("uncertainties",new JSONArray()).put("corrections",new JSONArray());
            } else if(route.equals("/api/cloud/delivery-target")) {
                String id=body.optString("requestId");
                reply=new JSONObject().put("id",body.optString("desktopTargetId"));
                if(!malformedTargetId.equals(id)) reply.put("publicKey",new DeliveryKeys(context.getSharedPreferences("connection",0)).publicKey());
                if(fastTicketFor.equals(id)) {
                    byte[] key=RemoteCrypto.decode(reply.getString("publicKey"));
                    String room=RemoteCrypto.hex(java.security.MessageDigest.getInstance("SHA-256").digest(key));
                    // The live-ticket case reaches a closed IPv4 loopback port. The expired ticket stops before transport.
                    reply.put("fast",new JSONObject().put("room",room).put("relay","https://127.0.0.1:1")
                            .put("ticket",new JSONObject().put("exp",System.currentTimeMillis()+(expiredFastTicket ? -60000 : 60000))));
                }
            } else if(route.equals("/api/desktop/send")) {
                lastSendId=body.getString("requestId");
                lastSent=body.has("text") ? body.getString("text") : new DeliveryKeys(context.getSharedPreferences("connection",0))
                        .decrypt(body.put("id",lastSendId),body.getString("recipient"));
                sentIds.add(lastSendId); sends.incrementAndGet();
                if(offlineSendId.equals(lastSendId)){status=409;reply=new JSONObject().put("error","DESKTOP_OFFLINE");}
                else if(queueFull){status=429;reply=new JSONObject().put("error","DESKTOP_QUEUE_FULL");}
                else reply=new JSONObject().put("state",partStates.getOrDefault(lastSendId,sendState)).put("reason",sendReason);
            } else if(route.equals("/api/transcribe")) {
                assertFalse("Individual audio parts must never paste",body.getBoolean("deliverToDesktop"));
                lastPartId = body.getString("requestId");
                lastTranscribedAudio = android.util.Base64.decode(body.getString("audioBase64"), android.util.Base64.DEFAULT);
                transcriptions.incrementAndGet();
                if(failTranscription) { status=502;reply=new JSONObject().put("error","ALL_PROVIDERS_FAILED"); }
                else reply=new JSONObject().put("transcript",RECORDING_RESULT)
                    .put("output",RECORDING_RESULT).put("transformed",true).put("needsReview",false);
            } else if(route.startsWith("/api/desktop/delivery")) {
                receiptQueries.incrementAndGet();
                queriedIds.add(android.net.Uri.parse(route).getQueryParameter("id"));
                reply=new JSONObject().put("state",deliveryState).put("reason",sendReason);
            }
            else { status=404;reply=new JSONObject().put("error","NOT_FOUND"); }
            byte[] payload=reply.toString().getBytes(StandardCharsets.UTF_8);
            OutputStream out=socket.getOutputStream(); out.write(("HTTP/1.1 "+status+" OK\r\nContent-Type: application/json\r\nContent-Length: "+payload.length+"\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8)); out.write(payload); out.flush();
        }
    }
}
