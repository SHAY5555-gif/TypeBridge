package app.typebridge;

import android.content.Context;
import android.test.InstrumentationTestCase;
import org.json.JSONObject;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;

@SuppressWarnings("deprecation")
public final class RemotePairingTest extends InstrumentationTestCase {
    private static String checkPairedStatus(JSONObject status) throws Exception {
        // A paired device receives the minimal status view, never the admin view.
        assertEquals(2, status.length());
        assertNotNull(status.getJSONArray("providers"));
        return status.getJSONObject("desktop").getString("id");
    }

    public void testEncryptedConnectionWithoutDesktopInput() throws Exception {
        Context context=getInstrumentation().getTargetContext();
        var prefs=context.getSharedPreferences("connection",0);
        var saved=new HashMap<>(prefs.getAll());
        boolean verified=false;
        try {
            String raw=new String(Files.readAllBytes(new java.io.File(context.getFilesDir(),"test-pairing-qr.txt").toPath()),StandardCharsets.UTF_8);
            JSONObject qr=RemoteCrypto.validatePairing(raw);
            // A signed-in phone must continue to use the key pinned from the physical QR.
            prefs.edit().putString("cloudToken", "fixture-cloud-token").putString("cloudUrl", "http://127.0.0.1:1").commit();
            BridgeClient client=new BridgeClient(context); client.pair(qr);
            assertTrue(client.isSignedInCloud());
            assertTrue(client.privateDesktopSelected());
            assertFalse(client.isCloudMode());
            if ("true".equals(((android.test.InstrumentationTestRunner)getInstrumentation()).getArguments().getString("syntheticReceiver"))) {
                JSONObject delivery = client.sendText("TypeBridge private delivery fixture", "private-test-message", "fixture-receiver");
                assertEquals("queued", delivery.getString("state"));
            }
            JSONObject status=client.status();
            String receiver = checkPairedStatus(status);
            assertTrue(client.token().length()>=32);
            assertEquals(qr.getString("relay"),client.url());
            assertEquals(qr.getString("room"),prefs.getString("room",""));
            client.save(client.url(),client.token());
            assertEquals(qr.getString("room"),prefs.getString("room",""));
            assertEquals(receiver, checkPairedStatus(client.status()));
            // Status and pairing only. Never enqueue text to the user's foreground.
            JSONObject expired=new JSONObject(qr.toString()).put("expiresAt",1);
            String expiredRaw="typebridge://pair?data="+RemoteCrypto.encode(expired.toString().getBytes(StandardCharsets.UTF_8));
            try { RemoteCrypto.validatePairing(expiredRaw); fail("Expired invite accepted"); } catch(IllegalArgumentException expected) { }
            JSONObject wrongKey=new JSONObject(qr.toString()).put("room","0".repeat(64));
            try { RemoteCrypto.validatePairing("typebridge://pair?data="+RemoteCrypto.encode(wrongKey.toString().getBytes(StandardCharsets.UTF_8))); fail("Wrong key accepted"); } catch(IllegalArgumentException expected) { }
            verified=true;
        } finally {
            boolean keep="true".equals(((android.test.InstrumentationTestRunner)getInstrumentation()).getArguments().getString("keep"));
            if(!keep || !verified) {
            var edit=prefs.edit().clear();
            for(var item:saved.entrySet()) {
                Object value=item.getValue();
                if(value instanceof String)edit.putString(item.getKey(),(String)value);
                else if(value instanceof Boolean)edit.putBoolean(item.getKey(),(Boolean)value);
                else if(value instanceof Integer)edit.putInt(item.getKey(),(Integer)value);
                else if(value instanceof Long)edit.putLong(item.getKey(),(Long)value);
            }
            edit.commit();
            }
        }
    }

    public void testExistingConnectionTranscribesWithBothProvidersWithoutDelivery() throws Exception {
        Context context=getInstrumentation().getTargetContext();
        BridgeClient client=new BridgeClient(context);
        JSONObject status=client.status();
        if (client.hasEncryptedDesktop()) checkPairedStatus(status);
        else assertEquals("TypeBridge",status.getString("name"));
        boolean qwen=false, scribe=false;
        var providers=status.getJSONArray("providers");
        for(int i=0;i<providers.length();i++) {
            JSONObject provider=providers.getJSONObject(i);
            if("qwen".equals(provider.getString("id")))qwen=provider.getBoolean("configured");
            if("elevenlabs".equals(provider.getString("id")))scribe=provider.getBoolean("configured");
        }
        assertTrue(qwen); assertTrue(scribe);
        String draft=context.getSharedPreferences("draft",0).getString("text","");
        java.io.File audio=new java.io.File(context.getFilesDir(),"provider-check.m4a");
        assertTrue("Provide an explicit audio fixture before running the live check",audio.isFile());
        JSONObject result=client.transcribe(new AudioCapture.Recording(audio,0,0,client.recordingDestination().scope()),java.util.UUID.randomUUID().toString(),"polish","he","en","",
            new org.json.JSONArray().put("elevenlabs").put("qwen"),(done,total)->{});
        assertTrue(result.getString("output").length()>0);
        assertTrue(result.getBoolean("transformed"));
        assertEquals(0,result.getJSONArray("warnings").length());
        assertEquals(draft,context.getSharedPreferences("draft",0).getString("text",""));
        // BridgeClient always requests review and never queues insertion for a part.
        assertFalse(result.has("delivery"));
    }
}
