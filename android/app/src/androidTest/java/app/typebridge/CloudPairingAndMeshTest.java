package app.typebridge;

import android.content.Context;
import android.content.SharedPreferences;
import android.test.InstrumentationTestCase;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@SuppressWarnings("deprecation")
public final class CloudPairingAndMeshTest extends InstrumentationTestCase {
    private Context context;
    private BridgeClient client;
    private ServerSocket server;
    private String baseUrl;
    private volatile boolean running;
    private final Map<String, Map<String, ?>> savedPrefs = new LinkedHashMap<>();

    private final List<String> routes = Collections.synchronizedList(new ArrayList<>());
    private volatile JSONObject catalog;
    private volatile String lastSendAuth = "";
    private volatile JSONObject lastSendBody = new JSONObject();
    private volatile JSONObject lastAckBody = new JSONObject();
    private volatile JSONObject lastClaimBody = new JSONObject();
    private volatile String registeredKey = "";
    private volatile boolean disconnectCalled;
    private volatile String lastKeyAuth = "";
    private volatile int sendStatus = 200;
    private volatile String sendError = "";
    private volatile boolean issueFastTicket;
    private volatile boolean rejectSecondPart;
    private volatile int transientTargetUpdateFailures = 0;

    @Override
    protected void setUp() throws Exception {
        super.setUp();
        context = getInstrumentation().getTargetContext();
        for (String name : new String[]{"connection", "dictation-options", "draft", "cloud-incoming-receipts"}) {
            savedPrefs.put(name, new HashMap<>(context.getSharedPreferences(name, 0).getAll()));
        }
        server = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"));
        baseUrl = "http://127.0.0.1:" + server.getLocalPort();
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

        context.getSharedPreferences("connection", 0).edit()
                .clear()
                .putString("cloudUrl", baseUrl)
                .commit();
        client = new BridgeClient(context);
    }

    @Override
    protected void tearDown() throws Exception {
        running = false;
        if (server != null) server.close();
        for (Map.Entry<String, Map<String, ?>> entry : savedPrefs.entrySet()) {
            SharedPreferences.Editor edit = context.getSharedPreferences(entry.getKey(), 0).edit().clear();
            for (Map.Entry<String, ?> item : entry.getValue().entrySet()) {
                String key = item.getKey();
                Object value = item.getValue();
                if (value instanceof String) edit.putString(key, (String) value);
                else if (value instanceof Boolean) edit.putBoolean(key, (Boolean) value);
                else if (value instanceof Integer) edit.putInt(key, (Integer) value);
                else if (value instanceof Long) edit.putLong(key, (Long) value);
                else if (value instanceof Float) edit.putFloat(key, (Float) value);
            }
            edit.commit();
        }
        super.tearDown();
    }

    public void testGuestTargetPrefetchIsScopedToSession() {
        SharedPreferences prefs = context.getSharedPreferences("connection", 0);
        prefs.edit().putString("processingDestination", "cloud").putString("guestToken", "test-guest")
                .putString("guestSessionId", "first").commit();
        issueFastTicket = true;
        client.prefetchDeliveryTarget("__guest__");
        client.prefetchDeliveryTarget("__guest__");
        assertEquals(1, Collections.frequency(routes, "/api/cloud/delivery-target"));
        prefs.edit().putString("guestSessionId", "second").commit();
        client.prefetchDeliveryTarget("__guest__");
        assertEquals(2, Collections.frequency(routes, "/api/cloud/delivery-target"));
    }

    public void testCloudPartsStopWhenGuestSelectionChanges() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("connection", 0);
        prefs.edit().putString("processingDestination", "cloud").putString("cloudToken", "test-account")
                .putString("guestToken", "test-guest").putBoolean("useGuestTarget", true).commit();
        java.io.File source = LongRecordingTest.syntheticAudio(context.getCacheDir(), 95, 0);
        AudioCapture.Recording audio = new AudioCapture.Recording(source, 95_000_000, 0, client.recordingDestination().scope());
        try {
            client.transcribe(audio, "parts-" + java.util.UUID.randomUUID(), "dictation", "auto", "", "",
                    new JSONArray().put("test-engine"), (done, total) -> {
                        if (done == 1) client.setUseGuestTarget(false);
                    });
            fail("Subsequent parts must retain the same authorized processor");
        } catch (java.io.IOException expected) {
            assertEquals("DESTINATION_CHANGED", expected.getMessage());
        }
        assertEquals(1, Collections.frequency(routes, "/api/transcribe"));
        assertTrue(source.isFile());
    }

    public void testSavedRecordingRefusesChangedCloudSession() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("connection", 0);
        prefs.edit().putString("processingDestination", "cloud").putString("cloudToken", "test-account")
                .putString("guestToken", "test-guest").putBoolean("useGuestTarget", true).commit();
        String scope = client.recordingDestination().scope();
        prefs.edit().putBoolean("useGuestTarget", false).commit();
        try {
            client.transcribe(new AudioCapture.Recording(null, 0, 0, scope), "test-recording", "dictation",
                    "auto", "", "", new JSONArray(), (done, total) -> {});
            fail("A saved recording must retain the original processing destination");
        } catch (java.io.IOException expected) {
            assertEquals("DESTINATION_CHANGED", expected.getMessage());
        }
        assertTrue(routes.isEmpty());
    }

    public void testModelCatalogRefreshAndMalformedResponseKeepsCache() throws Exception {
        JSONObject item = new JSONObject().put("value", "model-a").put("label", "Model A");
        catalog = new JSONObject().put("translationModel", new JSONArray().put(item))
                .put("translationEffort", new JSONArray()).put("translationSpeed", new JSONArray());
        assertEquals("Model A", client.fetchModelOptions(baseUrl).models.get("model-a"));
        JSONObject next = new JSONObject(catalog.toString());
        next.getJSONArray("translationModel").put(new JSONObject().put("value", "model-b").put("label", "Model B"));
        catalog = next;
        assertEquals("Model B", client.fetchModelOptions(baseUrl).models.get("model-b"));
        catalog = new JSONObject();
        try {
            client.fetchModelOptions(baseUrl);
            fail("A partial catalog must not replace the last complete response");
        } catch (org.json.JSONException expected) {
            assertEquals("Model B", new BridgeClient(context).cachedModelOptions(baseUrl).models.get("model-b"));
        }
        assertNull(client.cachedModelOptions(baseUrl + "/other"));
    }

    public void testCloudQrParsingAndValidation() throws Exception {
        long validExp = System.currentTimeMillis() + 300_000L;
        JSONObject v2Default = new JSONObject()
                .put("v", 2)
                .put("cloudUrl", "https://typebridge-cloud.vercel.app")
                .put("invite", "invite-token-0123456789")
                .put("hostDeviceId", "host-dev-1")
                .put("hostName", "Office PC")
                .put("expiresAt", validExp);
        String v2Uri = "typebridge://pair?data=" + RemoteCrypto.encode(v2Default.toString().getBytes(StandardCharsets.UTF_8));
        assertTrue(RemoteCrypto.isCloudQr(v2Uri));
        assertTrue(RemoteCrypto.isCloudQr(v2Default.toString()));

        RemoteCrypto.CloudQrInvite parsedDefault = RemoteCrypto.parseCloudQr(v2Uri);
        assertEquals("https://typebridge-cloud.vercel.app", parsedDefault.cloudUrl);
        assertEquals("invite-token-0123456789", parsedDefault.invite);
        assertEquals("host-dev-1", parsedDefault.hostDeviceId);
        assertEquals("Office PC", parsedDefault.hostName);
        assertEquals("3h", parsedDefault.defaultTtl);
        assertEquals(validExp, parsedDefault.expiresAt);

        for (String ttl : new String[]{"24h", "permanent"}) {
            JSONObject obj = new JSONObject(v2Default.toString())
                    .put("cloudUrl", "http://127.0.0.1:4318")
                    .put("defaultTtl", ttl);
            RemoteCrypto.CloudQrInvite parsed = RemoteCrypto.parseCloudQr(obj.toString());
            assertEquals("http://127.0.0.1:4318", parsed.cloudUrl);
            assertEquals(ttl, parsed.defaultTtl);
        }

        JSONObject v2UnknownTtl = new JSONObject(v2Default.toString()).put("defaultTtl", "99d");
        assertEquals("3h", RemoteCrypto.parseCloudQr(v2UnknownTtl.toString()).defaultTtl);

        JSONObject v1 = new JSONObject()
                .put("v", 1)
                .put("relay", "https://relay.example.org")
                .put("room", "a".repeat(64));
        assertFalse(RemoteCrypto.isCloudQr(v1.toString()));
        assertFalse(RemoteCrypto.isCloudQr("not-a-valid-qr"));

        try {
            RemoteCrypto.validatePairing(v2Uri);
            fail("validatePairing must reject v2 cloud invite");
        } catch (Exception expected) {
            assertNotNull(expected.getMessage());
        }

        try {
            JSONObject expired = new JSONObject(v2Default.toString()).put("expiresAt", System.currentTimeMillis() - 5_000L);
            RemoteCrypto.parseCloudQr(expired.toString());
            fail("Expired invite must be rejected");
        } catch (Exception expected) {
            assertNotNull(expected.getMessage());
        }

        try {
            JSONObject insecure = new JSONObject(v2Default.toString()).put("cloudUrl", "http://example.com");
            RemoteCrypto.parseCloudQr(insecure.toString());
            fail("Non-loopback HTTP invite must be rejected");
        } catch (Exception expected) {
            assertNotNull(expected.getMessage());
        }
    }

    public void testGuestQrClaimSendDisconnectAndAutoClearOnExpiryOrRevoke() throws Exception {
        RemoteCrypto.CloudQrInvite invite = new RemoteCrypto.CloudQrInvite(
                baseUrl,
                "invite-code-abcdefghijkl",
                "host-dev-1",
                "Host PC",
                "3h",
                System.currentTimeMillis() + 600_000L
        );

        JSONObject claimed = client.claimGuestQr(invite, "3h");
        assertTrue(claimed.getBoolean("ok"));
        assertEquals("3h", lastClaimBody.getString("ttl"));
        assertTrue(client.hasActiveGuest());
        assertTrue(client.isCloudMode());
        assertEquals("gtok-123", client.guestToken());
        assertEquals("3h", client.guestTtlKind());
        assertEquals("Host PC", client.guestHostName());

        JSONObject sent = client.sendText("שלום אורח", "req-guest-1", "__guest__");
        assertEquals("inserted", sent.getString("state"));
        assertEquals("Bearer gtok-123", lastSendAuth);
        assertFalse(lastSendBody.has("text"));
        assertTrue(lastSendBody.getJSONObject("envelope").has("key"));
        assertTrue(lastSendBody.getBoolean("useGuest"));
        assertEquals("", lastSendBody.getString("desktopTargetId"));

        sendStatus = 403;
        sendError = "GUEST_SESSION_EXPIRED";
        try {
            client.sendText("לא יעבור", "req-guest-2", "__guest__");
            fail("Expected ProcessingFailure for expired guest session");
        } catch (ProcessingFailure expected) {
            assertEquals("GUEST_SESSION_EXPIRED", expected.getMessage());
        }
        assertFalse(client.hasActiveGuest());
        assertEquals("", client.guestToken());

        client.claimGuestQr(invite, "24h");
        assertTrue(client.hasActiveGuest());
        sendError = "GUEST_SESSION_REVOKED";
        try {
            client.sendText("לא יעבור", "req-guest-3", "__guest__");
            fail("Expected ProcessingFailure for revoked guest session");
        } catch (ProcessingFailure expected) {
            assertEquals("GUEST_SESSION_REVOKED", expected.getMessage());
        }
        assertFalse(client.hasActiveGuest());
        assertEquals("", client.guestToken());

        sendStatus = 200;
        sendError = "";
        client.claimGuestQr(invite, "permanent");
        assertTrue(client.hasActiveGuest());
        assertEquals("permanent", client.guestTtlKind());
        assertEquals(0L, client.guestExpiresAt());

        disconnectCalled = false;
        client.disconnectGuest();
        assertTrue(disconnectCalled);
        assertFalse(client.hasActiveGuest());
        assertEquals("", client.guestToken());
    }

    public void testManualServerStaysSelectedAcrossSignInAndRestart() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("connection", 0);
        String localToken = "example-direct-server-connection-code";
        client.save(baseUrl, localToken);
        prefs.edit().putString("cloudUrl", "http://127.0.0.1:1")
                .putString("cloudToken", "fixture-account").putString("guestToken", "fixture-guest").commit();
        BridgeClient restarted = new BridgeClient(context);
        assertTrue(restarted.isSignedInCloud());
        assertFalse(restarted.isCloudMode());
        restarted.sendText("Example text", "manual-1", "");
        assertEquals("Bearer " + localToken, lastSendAuth);
        assertEquals("Example text", lastSendBody.getString("text"));
        assertFalse(routes.contains("/api/cloud/delivery-target"));
        restarted.rewrite("Example draft", "manual-2", "polish", "en", "en", "");
        assertTrue(routes.contains("/api/rewrite"));
        restarted.selectDesktop(false);
        assertTrue(restarted.isCloudMode());
        restarted.selectDesktop(true);
        assertFalse(restarted.isCloudMode());
    }

    public void testUnavailableManualServerNeverFallsBackToCloud() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("connection", 0);
        prefs.edit().putString("cloudUrl", baseUrl).putString("cloudToken", "fixture-account").commit();
        client.save("http://127.0.0.1:1", "example-direct-server-connection-code");
        try {
            client.sendText("Synthetic offline draft", "offline-1", "");
            fail("Sending should fail while the selected server is offline");
        } catch (java.io.IOException expected) {
            assertTrue(routes.isEmpty());
        }
        prefs.edit().remove("token").commit();
        assertFalse(client.hasAuth());
        assertFalse(client.isCloudMode());
    }

    public void testLegacyHttpsServerAndProviderKeysStaySeparate() throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("connection", 0);
        prefs.edit().clear().putString("url", "https://desktop.example.org")
                .putString("token", "example-direct-server-connection-code")
                .putString("cloudUrl", baseUrl).putString("cloudToken", "fixture-account").commit();
        assertEquals(BridgeClient.Destination.MANUAL, client.destination());
        assertTrue(client.isSignedInCloud());
        client.saveCloudProviderKeys(new JSONObject());
        assertEquals("Bearer fixture-account", lastKeyAuth);
        prefs.edit().remove("cloudToken").putString("guestToken", "fixture-guest").commit();
        int count = routes.size();
        try {
            client.saveCloudProviderKeys(new JSONObject());
            fail("Account keys require a signed-in account");
        } catch (java.io.IOException expected) {
            assertEquals("SIGN_IN_REQUIRED", expected.getMessage());
            assertEquals(count, routes.size());
        }
    }

    public void testSignedInCloudMeshSendIncomingPollAckAndStandaloneRewrite() throws Exception {
        context.getSharedPreferences("connection", 0).edit()
                .clear()
                .putString("cloudUrl", baseUrl)
                .putString("cloudToken", "ctok-owner-1")
                .putString("cloudDeviceId", "device-self")
                .putString("accountEmail", "owner@example.org")
                .putString("accountName", "Example Owner")
                .putBoolean("accountIsOwner", true)
                .commit();
        client = new BridgeClient(context);

        assertFalse(client.hasExplicitLocalTestOverride());
        assertTrue(client.isSignedInCloud());
        assertTrue(client.isCloudMode());

        JSONObject meshSent = client.sendText("טקסט לטלפון שני", "req-mesh-1", "dev-phone-2");
        assertEquals("inserted", meshSent.getString("state"));
        assertEquals("Bearer ctok-owner-1", lastSendAuth);
        assertFalse(lastSendBody.getBoolean("useGuest"));
        assertEquals("dev-phone-2", lastSendBody.getString("desktopTargetId"));

        JSONObject polled = client.pollCloudIncoming();
        JSONArray jobs = polled.getJSONArray("jobs");
        assertEquals(1, jobs.length());
        assertEquals("job-in-1", jobs.getJSONObject(0).getString("id"));
        assertEquals("נכנס מהמחשב", jobs.getJSONObject(0).getString("text"));

        IncomingHandoff accepted = IncomingHandoff.INSERTED;
        client.ackCloudIncoming("job-in-1", accepted.state, accepted.reason);
        assertEquals("job-in-1", lastAckBody.getString("id"));
        assertEquals("inserted", lastAckBody.getString("state"));

        JSONObject rewritten = client.rewrite("טיוטה לבדיקה", "req-rw-1", "polish", "he", "he", "");
        assertEquals("טיוטה מתוקנת מהענן", rewritten.getString("output"));

        transientTargetUpdateFailures = 1;
        JSONObject retried = client.sendText("טקסט אחרי רישום מפתח", "req-mesh-retry-1", "dev-phone-2");
        assertEquals("inserted", retried.getString("state"));
        assertEquals(0, transientTargetUpdateFailures);

        ProcessingFailure offlineErr = new ProcessingFailure(new JSONObject().put("error", "DESKTOP_NOT_CONNECTED").put("detail", "secret-host"));
        String desc = ProcessingFailure.describeDelivery(offlineErr);
        assertTrue(desc.contains("מקוון"));
        assertFalse(desc.contains("secret-host"));
    }

    public void testInboundFailedEditorAndClipboardCannotConfirmInsertion() throws Exception {
        context.getSharedPreferences("connection", 0).edit().putString("cloudToken", "fixture-token").commit();
        IncomingHandoff rejected = IncomingHandoff.standbyCopy("synthetic", value -> {
            throw new SecurityException("Clipboard unavailable");
        });
        client.ackCloudIncoming("rejected", rejected.state, rejected.reason);
        assertEquals("blocked", lastAckBody.getString("state"));
        assertEquals("NO_ACTIVE_EDITOR", lastAckBody.getString("reason"));

        IncomingHandoff copied = IncomingHandoff.standbyCopy("synthetic", value -> true);
        client.ackCloudIncoming("copied", copied.state, copied.reason);
        assertEquals("blocked", lastAckBody.getString("state"));
        assertEquals("CLIPBOARD_ONLY", lastAckBody.getString("reason"));

        IncomingHandoff ambiguous = client.receiveCloudOnce(java.util.UUID.randomUUID().toString(), () -> {
            throw new IllegalStateException("Editor did not return a result");
        });
        client.ackCloudIncoming("unknown", ambiguous.state, ambiguous.reason);
        assertEquals("uncertain", lastAckBody.getString("state"));
    }

    public void testInboundLostAckOrInterruptedHandoffNeverRepeatsEditorCommit() {
        String id = java.util.UUID.randomUUID().toString();
        int[] edits = {0};
        assertEquals(IncomingHandoff.INSERTED, client.receiveCloudOnce(id, () -> {
            edits[0]++;
            return IncomingHandoff.INSERTED;
        }));
        BridgeClient reopened = new BridgeClient(context);
        assertEquals(IncomingHandoff.INSERTED, reopened.receiveCloudOnce(id, () -> {
            fail("Replayed receipt should bypass the editor");
            return IncomingHandoff.BLOCKED;
        }));
        assertEquals(1, edits[0]);

        String interrupted = java.util.UUID.randomUUID().toString();
        assertEquals(IncomingHandoff.UNCERTAIN, client.receiveCloudOnce(interrupted, () -> {
            throw new IllegalStateException("Interrupted edit");
        }));
        assertEquals(IncomingHandoff.UNCERTAIN, reopened.receiveCloudOnce(interrupted, () -> {
            fail("An ambiguous handoff cannot be retried automatically");
            return IncomingHandoff.INSERTED;
        }));
    }
    public void testInboundRequestIdIsScopedToTheAuthenticatedSender() throws Exception {
        JSONObject first = new JSONObject().put("id","shared-id").put("receiptKey","a".repeat(64));
        JSONObject second = new JSONObject().put("id","shared-id").put("receiptKey","b".repeat(64));
        int[] edits = {0};
        assertEquals(IncomingHandoff.INSERTED,client.receiveCloudJob(first, () -> { edits[0]++; return IncomingHandoff.INSERTED; }));
        assertEquals(IncomingHandoff.BLOCKED,client.receiveCloudJob(second, () -> { edits[0]++; return IncomingHandoff.BLOCKED; }));
        assertEquals(IncomingHandoff.INSERTED,client.receiveCloudJob(first, () -> { fail(); return IncomingHandoff.BLOCKED; }));
        assertEquals(2,edits[0]);
        JSONObject legacy = new JSONObject().put("id",java.util.UUID.randomUUID().toString());
        assertEquals(IncomingHandoff.UNCERTAIN,client.receiveCloudJob(legacy, () -> IncomingHandoff.INSERTED));
        JSONObject legacyCopy=new JSONObject().put("id",java.util.UUID.randomUUID().toString());
        assertEquals(IncomingHandoff.UNCERTAIN,client.receiveCloudJob(legacyCopy, () -> IncomingHandoff.COPIED));
        assertEquals(IncomingHandoff.UNCERTAIN,client.receiveCloudJob(legacyCopy, () -> { fail(); return IncomingHandoff.COPIED; }));
    }

    public void testUnqueuedRelayFailureAndPerPartEncryptedSendStayDistinct() throws Exception {
        context.getSharedPreferences("connection",0).edit().clear().putString("cloudUrl",baseUrl)
                .putString("cloudToken","fixture-account").putString("cloudDeviceId","device-self").commit();
        sendStatus=503;sendError="DELIVERY_RELAY_UNAVAILABLE";
        JSONObject unavailable=client.sendText("Synthetic relay retry","relay-retry-001","dev-phone-2");
        assertEquals("blocked",unavailable.getString("state"));
        assertEquals("DELIVERY_RELAY_UNAVAILABLE",unavailable.getString("reason"));
        sendStatus=200;rejectSecondPart=true;
        var parts=BridgeClient.pasteParts("a".repeat(BridgeClient.PASTE_PART_LIMIT)+"tail",BridgeClient.PASTE_PART_LIMIT);
        assertEquals(2,parts.size());
        assertEquals("inserted",client.sendText(parts.get(0),"partial-draft-001-part-1","dev-phone-2").getString("state"));
        try {
            client.sendText(parts.get(1),"partial-draft-001-part-2","dev-phone-2");
            fail("Fixture rejected part two before enqueue");
        } catch(ProcessingFailure failure) { assertEquals("DESKTOP_NOT_CONNECTED",failure.getMessage()); }
        assertEquals("partial-draft-001-part-2",lastSendBody.getString("requestId"));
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

            String[] lines = headers.split("\r\n");
            String route = lines[0].split(" ")[1];
            routes.add(route);
            Map<String, String> headerMap = new HashMap<>();
            int length = 0;
            for (int i = 1; i < lines.length; i++) {
                int idx = lines[i].indexOf(':');
                if (idx > 0) {
                    String name = lines[i].substring(0, idx).trim().toLowerCase(Locale.US);
                    String val = lines[i].substring(idx + 1).trim();
                    headerMap.put(name, val);
                    if ("content-length".equals(name)) length = Integer.parseInt(val);
                }
            }
            byte[] bytes = new byte[length];
            for (int offset = 0; offset < length; ) {
                int read = in.read(bytes, offset, length - offset);
                if (read < 0) break;
                offset += read;
            }
            JSONObject body = length == 0 ? new JSONObject() : new JSONObject(new String(bytes, StandardCharsets.UTF_8));

            int status = 200;
            JSONObject reply = new JSONObject();
            if ("/api/model-options".equals(route)) {
                reply = catalog;
            } else if ("/api/transcribe".equals(route)) {
                reply.put("transcript", "Synthetic part").put("output", "Synthetic part");
            } else if ("/api/cloud/pair/claim".equals(route)) {
                lastClaimBody = body;
                String ttl = body.optString("ttl", "3h");
                long expiresAt = "permanent".equals(ttl) ? 0L : (System.currentTimeMillis() + 3_600_000L);
                reply = new JSONObject()
                        .put("ok", true)
                        .put("guestToken", "gtok-123")
                        .put("cloudUrl", baseUrl)
                        .put("session", new JSONObject()
                                .put("sessionId", "gs-1")
                                .put("ttlKind", ttl)
                                .put("hostName", "Host PC")
                                .put("hostDeviceId", "hd-1")
                                .put("expiresAt", expiresAt));
            } else if ("/api/cloud/guest/disconnect".equals(route)) {
                disconnectCalled = true;
                reply = new JSONObject().put("ok", true);
            } else if ("/api/cloud/delivery-target".equals(route)) {
                if (transientTargetUpdateFailures > 0) {
                    transientTargetUpdateFailures--;
                    status = 409;
                    reply = new JSONObject().put("error", "RECIPIENT_UPDATE_REQUIRED");
                } else {
                    if (issueFastTicket) reply.put("fast", new JSONObject().put("ticket", new JSONObject().put("exp", System.currentTimeMillis() + 120_000)));
                    DeliveryKeys keys = new DeliveryKeys(context.getSharedPreferences("connection", 0));
                    reply.put("id", body.optBoolean("useGuest") ? "hd-1" : body.getString("desktopTargetId")).put("publicKey", keys.publicKey());
                }
            } else if ("/api/providers/keys".equals(route)) {
                lastKeyAuth = headerMap.getOrDefault("authorization", "");
                reply.put("ok", true);
            } else if ("/api/cloud/devices/key".equals(route)) {
                registeredKey = body.getString("publicKey");
                reply.put("ok", true);
            } else if ("/api/desktop/send".equals(route)) {
                lastSendAuth = headerMap.getOrDefault("authorization", "");
                lastSendBody = body;
                if (rejectSecondPart && body.optString("requestId").endsWith("-part-2")) {
                    status = 503;
                    reply = new JSONObject().put("error","DESKTOP_NOT_CONNECTED");
                } else if (sendStatus != 200) {
                    status = sendStatus;
                    reply = new JSONObject().put("error", sendError);
                } else {
                    reply = new JSONObject().put("id", body.optString("requestId")).put("state", "inserted");
                }
            } else if ("/api/cloud/devices/poll".equals(route)) {
                JSONObject payload = new JSONObject().put("id", "job-in-1").put("recipient", "device-self").put("text", "נכנס מהמחשב");
                RemoteCrypto.Request message = new RemoteCrypto.Request(registeredKey, payload);
                reply.put("jobs", new JSONArray().put(new JSONObject().put("id", "job-in-1").put("envelope", message.envelope)));
            } else if ("/api/cloud/devices/ack".equals(route)) {
                lastAckBody = body;
                reply = new JSONObject().put("ok", true);
            } else if ("/api/rewrite".equals(route)) {
                reply = new JSONObject()
                        .put("output", "טיוטה מתוקנת מהענן")
                        .put("uncertainties", new JSONArray())
                        .put("corrections", new JSONArray());
            } else {
                status = 404;
                reply = new JSONObject().put("error", "NOT_FOUND");
            }

            byte[] payload = reply.toString().getBytes(StandardCharsets.UTF_8);
            OutputStream out = socket.getOutputStream();
            out.write(("HTTP/1.1 " + status + (status == 200 ? " OK" : " Error")
                    + "\r\nContent-Type: application/json\r\nContent-Length: " + payload.length
                    + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            out.write(payload);
            out.flush();
        }
    }
}
