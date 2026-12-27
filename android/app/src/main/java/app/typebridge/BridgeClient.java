package app.typebridge;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.text.TextUtils;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Supplier;

final class BridgeClient {
    static final boolean PRIVATE_PREVIEW = "preview".equals(BuildConfig.BUILD_TYPE) && !BuildConfig.PREVIEW_ORIGIN.isEmpty();
    static final String DEFAULT_CLOUD_URL = "preview".equals(BuildConfig.BUILD_TYPE)
            ? (BuildConfig.PREVIEW_ORIGIN.isEmpty() ? "https://preview.invalid" : BuildConfig.PREVIEW_ORIGIN)
            : CloudConnection.PRIMARY;
    private final SharedPreferences settings;
    private final SharedPreferences options;
    private final SharedPreferences incomingReceipts;

    BridgeClient(Context context) {
        settings = context.getSharedPreferences("connection", Context.MODE_PRIVATE);
        options = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE);
        if (PRIVATE_PREVIEW && !options.contains("target-code") && !options.contains("target")) {
            LanguageCatalog.setTargetLanguage(options, "zh");
        }
        incomingReceipts = context.getSharedPreferences("cloud-incoming-receipts", Context.MODE_PRIVATE);
    }

    String url() { return settings.getString("url", BuildConfig.PREVIEW_ORIGIN.isEmpty() ? "http://127.0.0.1:4318" : BuildConfig.PREVIEW_ORIGIN); }
    String token() { return settings.getString("token", ""); }
    String cloudUrl() {
        String configured = settings.getString("cloudUrl", DEFAULT_CLOUD_URL).trim().replaceAll("/+$", "");
        return configured.isEmpty() ? DEFAULT_CLOUD_URL : configured;
    }
    String cloudToken() { return settings.getString("cloudToken", ""); }
    String activeAccountEmail() { return settings.getString("accountEmail", ""); }
    boolean isDemoAccount() { return settings.getBoolean("demoAccount", false); }
    String providerPreference(String id) { return (isDemoAccount() ? "demo-provider-" : "provider-") + id; }
    String defaultSpeechProvider() { return isDemoAccount() ? "qwen" : "elevenlabs"; }
    boolean providerChecked(SharedPreferences options, String id) {
        return options.getBoolean(providerPreference(id), defaultSpeechProvider().equals(id));
    }
    String activeAccountName() { return settings.getString("accountName", ""); }
    boolean isOwner() { return settings.getBoolean("accountIsOwner", false); }

    boolean hasExplicitLocalTestOverride() {
        String u = settings.getString("url", "");
        String t = settings.getString("token", "");
        return !settings.contains("processingDestination") && !t.isEmpty() && (u.startsWith("http://127.0.0.1:") || u.startsWith("http://localhost:"));
    }

    boolean isSignedInCloud() {
        return !hasExplicitLocalTestOverride() && !cloudToken().isEmpty();
    }

    String guestToken() {
        if (hasExplicitLocalTestOverride()) return "";
        String tok = settings.getString("guestToken", "");
        if (tok.isEmpty()) return "";
        long exp = settings.getLong("guestExpiresAt", 0L);
        if (exp > 0L && System.currentTimeMillis() >= exp) {
            clearGuestLocal();
            return "";
        }
        return tok;
    }

    boolean hasActiveGuest() { return !guestToken().isEmpty(); }
    String guestHostName() { return settings.getString("guestHostName", ""); }
    String guestTtlKind() { return settings.getString("guestTtlKind", "3h"); }
    long guestExpiresAt() { return settings.getLong("guestExpiresAt", 0L); }
    boolean hasEncryptedDesktop() { return !token().isEmpty() && !settings.getString("room", "").isEmpty() && !settings.getString("publicKey", "").isEmpty(); }
    enum Destination { CLOUD, MANUAL, PAIRED }

    private static final class Route {
        final Destination mode;
        final String url, token, room, publicKey;
        final String cloudOrigin, accountToken, guestOrigin, guestToken, scope, label;
        final boolean useGuest;
        final String guestDeviceId, accountEmail, accountDeviceId, guestSessionId;

        private static String value(java.util.Map<String, ?> values, String key, String fallback) {
            return values.get(key) instanceof String text ? text : fallback;
        }

        Route(Destination mode, java.util.Map<String, ?> values) {
            this.mode = mode;
            url = (String) values.get("url");
            token = (String) values.get("token");
            room = (String) values.get("room");
            publicKey = (String) values.get("publicKey");
            String configured = value(values, "cloudUrl", "").trim().replaceAll("/+$", "");
            cloudOrigin = configured.isEmpty() ? DEFAULT_CLOUD_URL : configured;
            accountToken = value(values, "cloudToken", "");
            guestOrigin = value(values, "guestCloudUrl", cloudOrigin);
            long expires = values.get("guestExpiresAt") instanceof Long time ? time : 0L;
            guestToken = expires > 0 && expires <= System.currentTimeMillis() ? "" : value(values, "guestToken", "");
            useGuest = !guestToken.isEmpty() && (accountToken.isEmpty() || !Boolean.FALSE.equals(values.get("useGuestTarget")));
            guestDeviceId = value(values, "guestHostDeviceId", "");
            accountEmail = value(values, "accountEmail", "");
            accountDeviceId = value(values, "cloudDeviceId", "");
            guestSessionId = value(values, "guestSessionId", "");
            String identity;
            if (mode == Destination.CLOUD) {
                identity = new JSONArray(java.util.Arrays.asList("cloud", cloudOrigin, accountToken, guestOrigin, guestToken,
                        useGuest, accountDeviceId, guestSessionId,
                        guestDeviceId)).toString();
                String name = useGuest ? value(values, "guestHostName", "") : accountEmail;
                label = (useGuest ? guestOrigin : cloudOrigin) + "\n" + name;
            } else {
                identity = new JSONArray(java.util.Arrays.asList(mode.name(), url, token, room, publicKey)).toString();
                label = mode == Destination.PAIRED ? value(values, "computerName", "") + "\n" + url : url;
            }
            try {
                scope = RemoteCrypto.encode(MessageDigest.getInstance("SHA-256").digest(identity.getBytes(StandardCharsets.UTF_8)));
            } catch (java.security.NoSuchAlgorithmException impossible) { throw new AssertionError(impossible); }
        }
    }

    record RecordingDestination(String scope, String label) {}

    RecordingDestination recordingDestination() {
        Route active = route();
        return new RecordingDestination(active.scope, active.label);
    }

    private Route cloudRoute() { return new Route(Destination.CLOUD, settings.getAll()); }

    private void requireCurrent(Route expected) throws IOException {
        if (!expected.scope.equals(route().scope)) throw new IOException("DESTINATION_CHANGED");
    }

    // Snapshot the endpoint and its credentials together for the entire delivery.
    private Route route() { return new Route(destination(), settings.getAll()); }

    boolean hasManualServer() {
        return !settings.getString("url", "").isEmpty() && !token().isEmpty()
                && settings.getString("room", "").isEmpty() && settings.getString("publicKey", "").isEmpty();
    }

    Destination destination() {
        String saved = settings.getString("processingDestination", "");
        if ("manual".equals(saved)) return Destination.MANUAL;
        if ("paired".equals(saved)) return Destination.PAIRED;
        if ("cloud".equals(saved)) return Destination.CLOUD;
        // Older installs stored a URL/token for a manual server, or a room/key for a QR pairing.
        if (settings.getBoolean("privateDesktop", false)) return Destination.PAIRED;
        boolean hasLegacyChoice = settings.contains("privateDesktop");
        if (!hasLegacyChoice && (!settings.getString("room", "").isEmpty() || !settings.getString("publicKey", "").isEmpty())) return Destination.PAIRED;
        if (!hasLegacyChoice && hasManualServer()) return Destination.MANUAL;
        if (isSignedInCloud() || hasActiveGuest()) return Destination.CLOUD;
        return hasEncryptedDesktop() ? Destination.PAIRED : Destination.MANUAL;
    }

    boolean privateDesktopSelected() { return destination() == Destination.PAIRED; }
    void selectDesktop(boolean selected) {
        String next = selected ? (hasEncryptedDesktop() ? "paired" : "manual") : "cloud";
        settings.edit().putString("processingDestination", next).commit();
    }
    boolean isCloudMode() { return destination() == Destination.CLOUD && (isSignedInCloud() || hasActiveGuest()); }
    boolean hasAuth() {
        return switch (destination()) {
            case CLOUD -> isSignedInCloud() || hasActiveGuest();
            case PAIRED -> hasEncryptedDesktop();
            case MANUAL -> hasManualServer();
        };
    }
    boolean useGuestTarget() { return hasActiveGuest() && (!isSignedInCloud() || settings.getBoolean("useGuestTarget", true)); }
    void setUseGuestTarget(boolean useGuest) { settings.edit().putBoolean("useGuestTarget", useGuest).apply(); }
    String selectedTargetDeviceId() { return settings.getString("selectedTargetDeviceId", ""); }
    void setSelectedTargetDeviceId(String id) {
        settings.edit().putString("selectedTargetDeviceId", id == null ? "" : id).putBoolean("useGuestTarget", false).apply();
    }

    String installationId() {
        String existing = settings.getString("installationId", "");
        if (existing.length() >= 6) return existing;
        String created = "tb-and-" + UUID.randomUUID();
        settings.edit().putString("installationId", created).commit();
        return created;
    }

    boolean usingPreview() {
        return PRIVATE_PREVIEW && url().equals(BuildConfig.PREVIEW_ORIGIN) && destination() == Destination.MANUAL;
    }

    void connectPreview(String code) throws Exception {
        if (!PRIVATE_PREVIEW || !code.matches("tbp1[.][A-Za-z0-9]{32}[.][A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("INVALID_PREVIEW");
        }
        JSONObject result = http(BuildConfig.PREVIEW_ORIGIN + "/api/status", null, code, "", 8000, 12000);
        if (!result.optBoolean("privatePreview")) throw new IOException("INVALID_PREVIEW");
        save(BuildConfig.PREVIEW_ORIGIN, code);
    }

    void save(String url, String token) {
        if (token.startsWith("tbp1.") && (!PRIVATE_PREVIEW || !BuildConfig.PREVIEW_ORIGIN.equals(url))) {
            throw new IllegalArgumentException("INVALID_PREVIEW");
        }
        URI parsed = URI.create(url);
        boolean local = "127.0.0.1".equals(parsed.getHost()) || "localhost".equals(parsed.getHost()) || "10.0.2.2".equals(parsed.getHost());
        if (!("https".equals(parsed.getScheme()) || ("http".equals(parsed.getScheme()) && local))
                || parsed.getHost() == null || parsed.getUserInfo() != null || parsed.getQuery() != null
                || parsed.getFragment() != null || !(parsed.getPath().isEmpty() || "/".equals(parsed.getPath()))) {
            throw new IllegalArgumentException("יש להזין כתובת HTTPS, או localhost בחיבור USB");
        }
        if (token.length() < 32) throw new IllegalArgumentException("קוד החיבור קצר מדי");
        if (url.replaceAll("/+$", "").equals(url()) && token.equals(token()) && hasEncryptedDesktop()) {
            selectDesktop(true);
            return;
        }
        settings.edit().putString("url", url.replaceAll("/+$", "")).putString("token", token).remove("room").remove("publicKey").remove("privateDesktop").remove("computerName").remove("deviceId").putString("processingDestination", "manual").apply();
    }

    Uri beginGoogleSignIn() throws Exception {
        SecureRandom rng = new SecureRandom();
        byte[] verifierBytes = new byte[32];
        byte[] stateBytes = new byte[24];
        rng.nextBytes(verifierBytes);
        rng.nextBytes(stateBytes);
        String verifier = RemoteCrypto.encode(verifierBytes);
        String challenge = RemoteCrypto.encode(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.UTF_8)));
        String state = RemoteCrypto.encode(stateBytes);
        settings.edit()
                .putString("oauthState", state)
                .putString("oauthVerifier", verifier)
                .putLong("oauthStartedAt", System.currentTimeMillis())
                .commit();
        String base = cloudUrl();
        return Uri.parse(base + "/api/auth/google/start?state=" + Uri.encode(state) + "&challenge=" + Uri.encode(challenge) + "&platform=android");
    }

    boolean hasPendingGoogleSignIn() {
        String state = settings.getString("oauthState", "");
        String verifier = settings.getString("oauthVerifier", "");
        long startedAt = settings.getLong("oauthStartedAt", 0L);
        return !state.isEmpty() && !verifier.isEmpty() && (System.currentTimeMillis() - startedAt) < 15 * 60_000L;
    }

    JSONObject completeGoogleSignIn(Uri callbackUri) throws Exception {
        if (callbackUri != null) {
            String err = callbackUri.getQueryParameter("error");
            if (err != null && !err.isEmpty()) {
                clearPendingOAuth();
                throw new IOException(err);
            }
        }
        String savedState = settings.getString("oauthState", "");
        String verifier = settings.getString("oauthVerifier", "");
        String callbackState = callbackUri == null ? savedState : callbackUri.getQueryParameter("state");
        if (savedState.isEmpty() || verifier.isEmpty() || callbackState == null || !savedState.equals(callbackState)) {
            clearPendingOAuth();
            throw new IOException("OAUTH_STATE_MISMATCH");
        }
        JSONObject payload = new JSONObject()
                .put("state", savedState)
                .put("verifier", verifier)
                .put("installationId", installationId())
                .put("kind", "phone")
                .put("name", Build.MODEL == null || Build.MODEL.isEmpty() ? "Android Phone" : Build.MODEL);
        JSONObject result = http(cloudUrl() + "/api/auth/google/complete", payload, "", "");
        saveCloudSession(result, cloudUrl(), false);
        return result;
    }

    void signInDemo(String code) throws Exception {
        String base = DEFAULT_CLOUD_URL + "/demo";
        JSONObject payload = new JSONObject().put("code", code).put("installationId", installationId());
        JSONObject result = http(base + "/api/auth/demo", payload, "", "");
        saveCloudSession(result, base, true);
    }

    private void saveCloudSession(JSONObject result, String base, boolean demo) throws Exception {
        clearCachedTarget();
        JSONObject acc = result.optJSONObject("account");
        JSONObject dev = result.optJSONObject("device");
        settings.edit()
                .putString("cloudToken", result.getString("token"))
                .putString("cloudUrl", base)
                .putBoolean("demoAccount", demo)
                .putString("cloudDeviceId", dev == null ? "" : dev.optString("id", ""))
                .putString("accountEmail", acc == null ? "" : acc.optString("email", ""))
                .putString("accountName", acc == null ? "" : acc.optString("name", ""))
                .putBoolean("accountIsOwner", acc != null && acc.optBoolean("isOwner", false))
                .remove("oauthState").remove("oauthVerifier").remove("oauthStartedAt")
                .commit();
    }

    private void clearPendingOAuth() {
        settings.edit().remove("oauthState").remove("oauthVerifier").remove("oauthStartedAt").commit();
    }

    void signOutCloudAccount() {
        String tok = cloudToken();
        String base = cloudUrl();
        clearCloudAccountLocal();
        if (!tok.isEmpty()) {
            try { http(base + "/api/account/logout", new JSONObject(), tok, ""); } catch (Exception ignored) { }
        }
    }

    private void clearCloudAccountLocal() {
        clearCachedTarget();
        SharedPreferences.Editor editor = settings.edit();
        if (isDemoAccount()) editor.remove("cloudUrl");
        editor.remove("demoAccount")
                .remove("cloudToken").remove("cloudDeviceId")
                .remove("accountEmail").remove("accountName").remove("accountIsOwner")
                .remove("selectedTargetDeviceId")
                .commit();
    }

    JSONObject claimGuestQr(RemoteCrypto.CloudQrInvite invite, String chosenTtl) throws Exception {
        JSONObject payload = new JSONObject()
                .put("invite", invite.invite)
                .put("ttl", chosenTtl)
                .put("installationId", installationId())
                .put("name", Build.MODEL == null || Build.MODEL.isEmpty() ? "Guest Phone" : Build.MODEL);
        String cTok = isSignedInCloud() && invite.cloudUrl.equals(cloudUrl()) ? cloudToken() : "";
        JSONObject result = http(invite.cloudUrl + "/api/cloud/pair/claim", payload, cTok, "");
        JSONObject session = result.getJSONObject("session");
        clearCachedTarget();
        SharedPreferences.Editor edit = settings.edit()
                .putString("guestToken", result.getString("guestToken"))
                .putString("guestCloudUrl", result.optString("cloudUrl", invite.cloudUrl))
                .putString("guestSessionId", session.optString("sessionId", ""))
                .putString("guestHostDeviceId", session.optString("hostDeviceId", invite.hostDeviceId))
                .putString("guestHostName", session.optString("hostName", invite.hostName))
                .putString("guestTtlKind", session.optString("ttlKind", chosenTtl))
                .putBoolean("useGuestTarget", true);
        if (session.has("expiresAt") && !session.isNull("expiresAt")) {
            edit.putLong("guestExpiresAt", session.optLong("expiresAt", 0L));
        } else {
            edit.remove("guestExpiresAt");
        }
        edit.putBoolean("privateDesktop", false).putString("processingDestination", "cloud").commit();
        return result;
    }

    void disconnectGuest() {
        String gTok = settings.getString("guestToken", "");
        String cTok = isSignedInCloud() ? cloudToken() : "";
        String gUrl = settings.getString("guestCloudUrl", cloudUrl());
        String sessId = settings.getString("guestSessionId", "");
        clearGuestLocal();
        String bearer = !gTok.isEmpty() ? gTok : (gUrl.equals(cloudUrl()) ? cTok : "");
        if (!bearer.isEmpty()) {
            try {
                JSONObject body = new JSONObject();
                if (!sessId.isEmpty()) body.put("sessionId", sessId);
                http(gUrl + "/api/cloud/guest/disconnect", body, bearer, "");
            } catch (Exception ignored) { }
        }
    }

    void clearGuestLocal() {
        clearCachedTarget();
        settings.edit()
                .remove("guestToken").remove("guestCloudUrl").remove("guestSessionId")
                .remove("guestHostDeviceId").remove("guestHostName").remove("guestTtlKind")
                .remove("guestExpiresAt").remove("useGuestTarget")
                .commit();
    }

    void pair(JSONObject qr) throws Exception {
        String installation = installationId();
        JSONObject payload = new JSONObject().put("invite", qr.getString("invite")).put("installationId", installation).put("name", Build.MODEL);
        JSONObject result = remote(qr.getString("relay"), qr.getString("room"), qr.getString("publicKey"), "", "/api/pair", payload);
        settings.edit().putString("url", qr.getString("relay")).putString("room", qr.getString("room"))
                .putBoolean("privateDesktop", true).putString("processingDestination", "paired").remove("selectedTargetDeviceId").putString("publicKey", qr.getString("publicKey")).putString("token", result.getString("token"))
                .putString("computerName", result.getString("name")).putString("deviceId", result.getString("deviceId")).commit();
    }

    JSONObject status() throws Exception {
        JSONObject res = request("/api/status", null);
        if (isCloudMode() && res.has("guest") && !res.isNull("guest")) {
            JSONObject guest = res.optJSONObject("guest");
            if (guest != null && !guest.optBoolean("active", false) && hasActiveGuest()) {
                clearGuestLocal();
            }
        }
        return res;
    }

    JSONObject delivery(String id) throws Exception {
        try { return request("/api/desktop/delivery?id=" + id, null); }
        catch (IOException error) {
            if ("DELIVERY_NOT_FOUND".equals(error.getMessage())) return null;
            throw error;
        }
    }

    private static java.util.List<String[]> splitChunksWithJoiners(String text, int maxChars) {
        java.util.List<String[]> parts = new java.util.ArrayList<>();
        if (text == null || text.isEmpty()) return parts;
        int start = 0;
        int len = text.length();
        while (start < len) {
            if (len - start <= maxChars) {
                parts.add(new String[]{text.substring(start), ""});
                break;
            }
            int hardEnd = start + maxChars;
            int minSplit = start + Math.max(1, maxChars / 2);
            int split = -1;
            String joiner = " ";

            for (int i = hardEnd; i > minSplit; i--) {
                char c = text.charAt(i - 1);
                if (c == '\n') {
                    split = i;
                    joiner = "\n";
                    break;
                }
            }
            if (split < 0) {
                for (int i = hardEnd; i > minSplit; i--) {
                    char prev = text.charAt(i - 1);
                    char beforePrev = i >= 2 ? text.charAt(i - 2) : '\0';
                    if (prev == ' ' && (beforePrev == '.' || beforePrev == '!' || beforePrev == '?' || beforePrev == '׃')) {
                        split = i;
                        joiner = " ";
                        break;
                    }
                }
            }
            if (split < 0) {
                for (int i = hardEnd; i > minSplit; i--) {
                    if (Character.isWhitespace(text.charAt(i - 1))) {
                        split = i;
                        joiner = " ";
                        break;
                    }
                }
            }
            if (split <= start) {
                split = hardEnd;
                // Preserve older persisted boundaries. New cloud parts must not bisect a Unicode character.
                if (maxChars==PASTE_PART_LIMIT && Character.isHighSurrogate(text.charAt(split-1))
                        && Character.isLowSurrogate(text.charAt(split))) split--;
                joiner = "";
            }
            parts.add(new String[]{text.substring(start, split), joiner});
            start = split;
        }
        return parts;
    }

    static final int PASTE_PART_LIMIT = 200000; // Windows NativeInsertion accepts at most this many UTF-16 units.
    static final int OLD_PASTE_PART_LIMIT = 400000;

    static java.util.List<String> pasteParts(String text, int limit) {
        if (limit<=0 || text.length()<=limit) return java.util.Collections.singletonList(text);
        java.util.List<String> parts=new java.util.ArrayList<>();
        for (String[] part:splitChunksWithJoiners(text,limit)) parts.add(part[0]);
        return parts;
    }

    String deliveryScope(String target) {
        return deliveryScope(route(), target);
    }

    private static String deliveryScope(Route active, String target) {
        String account=active.mode==Destination.CLOUD
                ? active.cloudOrigin+"\n"+active.accountDeviceId+"\n"+active.accountEmail
                    +("\n"+("__guest__".equals(target) ? active.guestSessionId : ""))
                : active.url+"\n"+active.room+"\n"+active.publicKey;
        return UUID.nameUUIDFromBytes((active.mode+"\n"+account).getBytes(StandardCharsets.UTF_8)).toString();
    }

    // Direct fast-paste target cache: the cloud-issued ticket stays valid for minutes, so the
    // lookup can run while the recording is still being transcribed and the paste is one relay hop.
    private final Object targetCacheLock = new Object();
    private JSONObject cachedTarget;
    private String cachedTargetKey = "";
    private long cachedTargetAt;
    private static final long TARGET_CACHE_MS = 4 * 60_000L;

    private static String targetKey(Route route, String desktopId, boolean sendGuest) {
        return route.scope + "/" + (sendGuest ? "__guest__" : desktopId);
    }

    private JSONObject takeCachedTarget(Route route, String desktopId, boolean sendGuest) {
        synchronized (targetCacheLock) {
            if (cachedTarget == null || !cachedTargetKey.equals(targetKey(route, desktopId, sendGuest))) return null;
            JSONObject fast = cachedTarget.optJSONObject("fast");
            JSONObject ticket = fast == null ? null : fast.optJSONObject("ticket");
            long now = System.currentTimeMillis();
            if (ticket == null || now - cachedTargetAt > TARGET_CACHE_MS || ticket.optLong("exp", 0L) - now < 30_000L) {
                cachedTarget = null;
                return null;
            }
            return cachedTarget;
        }
    }

    private void clearCachedTarget() {
        synchronized (targetCacheLock) { cachedTarget = null; cachedTargetKey = ""; }
    }

    void prefetchDeliveryTarget(String desktopId) {
        try {
            Route active = route();
            if (active.mode != Destination.CLOUD) return;
            String safeId = desktopId == null ? "" : desktopId;
            boolean sendGuest = "__guest__".equals(safeId) || (safeId.isEmpty() && active.useGuest);
            if (safeId.isEmpty() || takeCachedTarget(active, safeId, sendGuest) != null) return;
            JSONObject body = new JSONObject()
                    .put("requestId", "prefetch-" + UUID.randomUUID())
                    .put("useGuest", sendGuest)
                    .put("desktopTargetId", sendGuest ? "" : safeId);
            JSONObject target = request("/api/cloud/delivery-target", body, active);
            if (target.optJSONObject("fast") == null) return;
            synchronized (targetCacheLock) {
                requireCurrent(active);
                cachedTarget = target;
                cachedTargetKey = targetKey(active, safeId, sendGuest);
                cachedTargetAt = System.currentTimeMillis();
            }
        } catch (Exception ignored) {
            // Prefetch is an optimization only; sending looks the target up again.
        }
    }

    private JSONObject fetchDeliveryTarget(JSONObject body, Route targetRoute) throws Exception {
        JSONObject target = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                target = request("/api/cloud/delivery-target", body, targetRoute);
                break;
            } catch (ProcessingFailure pf) {
                if (attempt == 0 && "RECIPIENT_UPDATE_REQUIRED".equals(pf.getMessage())) {
                    try { Thread.sleep(900); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); throw pf; }
                } else {
                    throw pf;
                }
            }
        }
        return target;
    }

    private static final class FastAttempt {
        boolean dispatched;
        JSONObject receipt;
    }

    private FastAttempt sendFast(JSONObject target, JSONObject message, Route route) {
        FastAttempt attempt=new FastAttempt();
        JSONObject fast = target == null ? null : target.optJSONObject("fast");
        if (fast == null) return attempt;
        try {
            JSONObject ticket = fast.getJSONObject("ticket");
            if (ticket.optLong("exp", 0L) - System.currentTimeMillis() < 5_000L) return attempt;
            String publicKey = target.getString("publicKey");
            String room = fast.getString("room");
            String expectedRoom = RemoteCrypto.hex(MessageDigest.getInstance("SHA-256").digest(RemoteCrypto.decode(publicKey)));
            if (!room.matches("[a-f0-9]{64}") || !room.equals(expectedRoom)) return attempt;
            String relay = fast.getString("relay").replaceAll("/+$", "");
            URI relayUri = URI.create(relay);
            if (!"https".equals(relayUri.getScheme()) || relayUri.getHost() == null || relayUri.getUserInfo() != null
                    || relayUri.getQuery() != null || relayUri.getFragment() != null) return attempt;
            JSONObject payload = new JSONObject(message.toString()).put("ticket", ticket);
            RemoteCrypto.Request sealed = new RemoteCrypto.Request(publicKey, payload);
            requireCurrent(route);
            attempt.dispatched=true;
            JSONObject response = sealed.open(http(relay + "/room/" + room + "/request", sealed.envelope, "", "", 4000, 12000));
            if (response.optInt("status") != 200) return attempt;
            JSONObject receipt = response.optJSONObject("body");
            if(receipt!=null && !receipt.optString("state").isEmpty()) attempt.receipt=receipt;
        } catch (Exception ignored) { /* Keep whether the HTTP call crossed the transport boundary. */ }
        return attempt;
    }

    JSONObject sendText(String text, String id, String desktopId) throws Exception {
        return sendText(text, id, desktopId, "");
    }

    JSONObject sendText(String text, String id, String desktopId, String expectedScope) throws Exception {
        Route targetRoute=route();
        if (!expectedScope.isEmpty() && !expectedScope.equals(deliveryScope(targetRoute, desktopId))) {
            throw new ProcessingFailure(new IOException("DESTINATION_CHANGED"));
        }
        if (targetRoute.mode==Destination.CLOUD && text.length()>OLD_PASTE_PART_LIMIT)
            throw new IllegalArgumentException("Paste part exceeds cloud limit");
        JSONObject body = new JSONObject();
        body.put("requestId", id);
        boolean fastDispatched = false;
        if (targetRoute.mode == Destination.CLOUD) {
            try {
                boolean sendGuest = "__guest__".equals(desktopId) || (desktopId.isEmpty() && targetRoute.useGuest);
                body.put("useGuest",sendGuest).put("desktopTargetId",sendGuest ? "" : desktopId);
                JSONObject target=desktopId.isEmpty() ? null : takeCachedTarget(targetRoute, desktopId, sendGuest);
                boolean fromCache=target!=null;
                if(target==null) target=fetchDeliveryTarget(body,targetRoute);
                String recipient=target.getString("id");
                String expectedRecipient = sendGuest ? targetRoute.guestDeviceId : desktopId;
                if (!expectedRecipient.isEmpty() && !expectedRecipient.equals(recipient)) throw new IOException("DESTINATION_CHANGED");
                JSONObject message=new JSONObject().put("id",id).put("recipient",recipient).put("text",text);
                FastAttempt fast=sendFast(target,message,targetRoute);
                fastDispatched=fast.dispatched;
                if(fast.receipt!=null) return fast.receipt;
                if(fromCache) {
                    clearCachedTarget();
                    target=fetchDeliveryTarget(body,targetRoute);
                    recipient=target.getString("id");
                    if (!expectedRecipient.isEmpty() && !expectedRecipient.equals(recipient)) throw new IOException("DESTINATION_CHANGED");
                    message.put("recipient",recipient);
                }
                body.put("envelope",new RemoteCrypto.Request(target.getString("publicKey"),message).envelope);
                body.put("recipient",recipient).put("retryTag",new DeliveryKeys(settings).retryTag(message));
                if(!sendGuest) body.put("desktopTargetId",recipient);
                body.put("waitMs",5000);
            } catch(Exception error) {
                if(fastDispatched) return new JSONObject().put("state","uncertain").put("reason","FAST_ROUTE_UNCONFIRMED");
                throw new ProcessingFailure(error);
            }
        } else {
            body.put("text", text);
            body.put("desktopTargetId", desktopId);
        }
        try {
            JSONObject receipt=request("/api/desktop/send", body, targetRoute);
            if (fastDispatched) {
                if ("blocked".equals(receipt.optString("state"))) return new JSONObject().put("state","uncertain").put("reason","FAST_ROUTE_UNCONFIRMED");
                receipt.put("unconfirmedFastAttempt",true);
            }
            return receipt;
        } catch (ProcessingFailure error) {
            if (fastDispatched) return new JSONObject().put("state","uncertain").put("reason","FAST_ROUTE_UNCONFIRMED");
            if (targetRoute.mode == Destination.CLOUD && "DELIVERY_RELAY_UNAVAILABLE".equals(error.getMessage())) {
                return new JSONObject().put("state","blocked").put("reason",error.getMessage());
            }
            throw error;
        } catch(IOException error) {
            if(!fastDispatched && java.util.Arrays.asList("DESTINATION_CHANGED","SIGN_IN_REQUIRED",
                    "PRIVATE_PAIRING_REQUIRED","SERVER_CONNECTION_REQUIRED").contains(error.getMessage()))
                throw new ProcessingFailure(error);
            throw error;
        }
    }

    JSONObject pollCloudIncoming() throws Exception {
        if (!isSignedInCloud()) return new JSONObject().put("jobs", new JSONArray());
        if (!isCloudMode()) return new JSONObject().put("jobs", new JSONArray());
        DeliveryKeys keys = new DeliveryKeys(settings);
        String deviceId = settings.getString("cloudDeviceId", "");
        if (!deviceId.equals(settings.getString("deliveryKeyRegistered", ""))) {
            request("/api/cloud/devices/key", new JSONObject().put("publicKey", keys.publicKey()), cloudRoute());
            settings.edit().putString("deliveryKeyRegistered", deviceId).apply();
        }
        JSONObject response = request("/api/cloud/devices/poll", new JSONObject().put("paused", false), cloudRoute());
        JSONArray jobs = response.optJSONArray("jobs");
        for (int i = jobs == null ? -1 : jobs.length() - 1; i >= 0; i--) {
            JSONObject job = jobs.getJSONObject(i);
            if (!job.has("envelope")) continue;
            try { job.put("text", keys.decrypt(job, deviceId)); }
            catch (Exception error) {
                ackCloudIncoming(job, "blocked", "INVALID_ENVELOPE");
                jobs.remove(i);
            }
        }
        return response;
    }

    JSONObject ackCloudIncoming(String id, String state, String reason) throws Exception {
        return ackCloudIncoming(new JSONObject().put("id",id),state,reason);
    }

    JSONObject ackCloudIncoming(JSONObject job, String state, String reason) throws Exception {
        if (!isSignedInCloud()) return new JSONObject();
        JSONObject ack = new JSONObject().put("id",job.getString("id")).put("state",state).put("reason",reason == null ? "" : reason);
        if (job.has("receiptKey")) ack.put("receiptKey",job.getString("receiptKey"));
        return request("/api/cloud/devices/ack", ack, cloudRoute());
    }

    IncomingHandoff receiveCloudJob(JSONObject job, Supplier<IncomingHandoff> receive) {
        String receiptKey = job.optString("receiptKey");
        if (receiptKey.matches("[0-9a-f]{64}")) return receiveCloudOnce(receiptKey, receive);
        // Older hubs cannot distinguish the same request ID from two different senders.
        // Preserve their normal editor handoff but never issue an unscoped positive receipt.
        IncomingHandoff result = receiveCloudOnce("legacy/" + job.optString("id"), receive);
        return result == IncomingHandoff.BLOCKED ? result : IncomingHandoff.UNCERTAIN;
    }

    // Called by both receivers on the main looper. Claim locally before touching an external editor.
    IncomingHandoff receiveCloudOnce(String requestId, Supplier<IncomingHandoff> receive) {
        String scope = cloudUrl() + "\n" + settings.getString("cloudDeviceId", "") + "\n" + requestId;
        String key = UUID.nameUUIDFromBytes(scope.getBytes(StandardCharsets.UTF_8)).toString() + "/";
        long now = System.currentTimeMillis();
        SharedPreferences.Editor edit = incomingReceipts.edit();
        for (var entry : incomingReceipts.getAll().entrySet()) {
            if ((long) entry.getValue() <= now) {
                edit.remove(entry.getKey());
            } else if (entry.getKey().startsWith(key)) {
                return IncomingHandoff.valueOf(entry.getKey().substring(key.length()));
            }
        }
        // The hub's claim window is two minutes. Keep only receipt metadata across retries and restarts.
        long expiry = now + 10 * 60_000L;
        String pending = key + IncomingHandoff.UNCERTAIN.name();
        if (!edit.putLong(pending, expiry).commit()) return IncomingHandoff.BLOCKED;
        IncomingHandoff receipt;
        try { receipt = receive.get(); }
        catch (RuntimeException e) { return IncomingHandoff.UNCERTAIN; }
        incomingReceipts.edit().remove(pending).putLong(key + receipt.name(), expiry).commit();
        return receipt;
    }

    JSONObject saveCloudProviderKeys(JSONObject payload) throws Exception {
        String token = cloudToken();
        if (token.isEmpty()) throw new IOException("SIGN_IN_REQUIRED");
        return http(cloudUrl() + "/api/providers/keys", payload, token, "");
    }

    ModelOptions cachedModelOptions(String origin) {
        try {
            return new ModelOptions(new JSONObject(settings.getString("modelOptions:" + origin, "")));
        } catch (org.json.JSONException ignored) {
            return null;
        }
    }

    ModelOptions fetchModelOptions(String origin) throws Exception {
        JSONObject catalog = http(origin + "/api/model-options", null, "", "", 4000, 5000, true);
        ModelOptions options = new ModelOptions(catalog);
        settings.edit().putString("modelOptions:" + origin, catalog.toString()).apply();
        return options;
    }

    JSONObject saveProviderSettings(JSONObject payload) throws Exception {
        if (isSignedInCloud() && isCloudMode()) {
            return saveCloudProviderKeys(payload);
        }
        return request("/api/providers/keys", payload);
    }

    JSONObject rewrite(String text, String id, String mode, String language, String target, String context) throws Exception {
        return edit(text, id, mode, language, target, context, "");
    }

    JSONObject edit(String text, String id, String mode, String language, String target, String context, String prompt) throws Exception {
        return rewrite(text, id, mode, language, target, context, route(), prompt, engineFor(mode, target));
    }

    private String engineFor(String mode, String target) {
        return "translate".equals(mode) && ("zh".equals(target) || "he".equals(target))
                && options.getBoolean("fast-chinese", false) ? "qwen-mt-flash" : "";
    }

    private JSONObject rewrite(String text, String id, String mode, String language, String target, String context, Route targetRoute, String prompt, String engine) throws Exception {
        if (text != null && text.length() > 9000) {
            java.util.List<String[]> chunks = splitChunksWithJoiners(text, 9000);
            StringBuilder out = new StringBuilder();
            JSONArray allUncertainties = new JSONArray();
            JSONArray allCorrections = new JSONArray();
            boolean needsReview = false;
            for (int i = 0; i < chunks.size(); i++) {
                String chunkText = chunks.get(i)[0];
                String joiner = chunks.get(i)[1];
                if (chunkText.trim().isEmpty()) {
                    out.append(chunkText);
                    continue;
                }
                JSONObject partRes = rewrite(chunkText.trim(), id + "-part-" + (i + 1), mode, language, target, context, targetRoute, prompt, engine);
                String partOut = partRes.optString("output", "");
                if (partOut.trim().isEmpty()) throw new IOException("REWRITE_FAILED");
                if (out.length() > 0 && !partOut.isEmpty()) {
                    char lastChar = out.charAt(out.length() - 1);
                    char firstChar = partOut.charAt(0);
                    if (!Character.isWhitespace(lastChar) && !Character.isWhitespace(firstChar) && !joiner.isEmpty()) {
                        out.append(joiner);
                    }
                }
                out.append(partOut);
                JSONArray unc = partRes.optJSONArray("uncertainties");
                if (unc != null) {
                    for (int j = 0; j < unc.length(); j++) allUncertainties.put(unc.opt(j));
                }
                JSONArray cor = partRes.optJSONArray("corrections");
                if (cor != null) {
                    for (int j = 0; j < cor.length(); j++) allCorrections.put(cor.opt(j));
                }
                needsReview |= partRes.optBoolean("needsReview", false);
            }
            JSONObject combined = new JSONObject();
            combined.put("output", out.toString());
            combined.put("uncertainties", allUncertainties);
            combined.put("corrections", allCorrections);
            combined.put("needsReview", needsReview);
            return combined;
        }
        JSONObject body = new JSONObject();
        body.put("requestId", id);
        body.put("text", text);
        body.put("mode", mode);
        body.put("language", language);
        body.put("targetLanguage", target);
        body.put("context", context);
        if (!prompt.isEmpty()) body.put("presetPrompt", prompt);
        if (!engine.isEmpty()) body.put("translationEngine", engine);
        JSONObject result = request("/api/rewrite", body, targetRoute);
        requireCurrent(targetRoute);
        if (!engine.isEmpty() && !"qwen".equals(result.optJSONObject("judge") == null ? "" : result.optJSONObject("judge").optString("provider"))) {
            throw new IOException("TRANSLATION_UNAVAILABLE");
        }
        return result;
    }

    LiveSpeech liveSpeech(String scope, SharedPreferences prefs) {
        Route current = route();
        if (!current.scope.equals(scope) || !hasAuth() || isDemoAccount() || !prefs.getBoolean("live-first", true)
                || !providerChecked(prefs, "elevenlabs") || providerChecked(prefs, "qwen") || providerChecked(prefs, "gemini")) return null;
        return new LiveSpeech(LanguageCatalog.getSpokenLanguage(prefs), () -> {
            JSONObject result = request("/api/speech/ticket", new JSONObject(), current);
            requireCurrent(current);
            return result.getString("token");
        });
    }

    JSONObject transcribe(AudioCapture.Recording audio, String requestId, String mode, String language, String target, String context, JSONArray providers, BiConsumer<Integer,Integer> progress) throws Exception {
        Route targetRoute = route();
        if (!targetRoute.scope.equals(audio.destinationScope())) throw new IOException("DESTINATION_CHANGED");
        DictationTask.checkpoint();
        String engine = engineFor(mode, target);
        JSONObject accepted = null;
        if (audio.live() != null && providers.length() == 1 && "elevenlabs".equals(providers.optString(0))) {
            String text = audio.live().take(language);
            if (!text.isEmpty()) {
                try {
                    boolean split = !engine.isEmpty() && text.length() > 9000;
                    JSONObject candidate = request("/api/speech/resolve", new JSONObject().put("text", text)
                            .put("committed", true).put("mode", split ? "dictation" : mode).put("requestId", requestId)
                            .put("context", context).put("translationEngine", split ? "" : engine)
                            .put("language", language).put("targetLanguage", target), targetRoute);
                    if (candidate.optBoolean("accepted") && !candidate.optString("output").trim().isEmpty()) {
                        requireCurrent(targetRoute);
                        if (!split) {
                            if (!engine.isEmpty() && candidate.optBoolean("transformed")
                                    && (candidate.optJSONObject("judge") == null || !"qwen".equals(candidate.getJSONObject("judge").optString("provider")))) {
                                candidate.put("transformed", false).put("output", text).put("needsReview", true);
                            }
                            return candidate;
                        }
                        accepted = candidate;
                    }
                } catch (Exception unavailable) {
                    // Missing or interrupted live review goes through the durable recording path.
                }
            }
        }
        DictationTask.checkpoint();
        requireCurrent(targetRoute);
        boolean separateTranslation = !engine.isEmpty();
        if (accepted == null) {
            String asrMode = separateTranslation ? "dictation" : mode;
            accepted = RecordingTranscriber.run(audio, requestId,
                    (part, id) -> transcribePart(part, id, asrMode, language, target, context, providers, targetRoute), progress);
            requireCurrent(targetRoute);
            if (!separateTranslation) return accepted;
        }
        DictationTask.checkpoint();
        if ("dictation".equals(mode)) return accepted;
        String source = accepted.optString("transcript", "").trim();
        if (source.isEmpty()) throw new IOException("EMPTY_TRANSCRIPT");
        try {
            JSONObject edited = rewrite(source, requestId + "-edit", mode, language, target, context, targetRoute, "", engine);
            if (edited.optString("output", "").trim().isEmpty()) throw new IOException("REWRITE_FAILED");
            return edited.put("transcript", source).put("transformed", true).put("live", accepted.optBoolean("live"))
                    .put("needsReview", accepted.optBoolean("needsReview") || edited.optBoolean("needsReview"));
        } catch (Exception failure) {
            requireCurrent(targetRoute);
            return accepted.put("output", source).put("transformed", false).put("needsReview", true);
        }
    }

    private JSONObject transcribePart(File audio, String requestId, String mode, String language, String target, String context, JSONArray providers, Route targetRoute) throws Exception {
        if (audio.length() <= 0 || audio.length() > 32 * 1024 * 1024) throw new IOException("ההקלטה ריקה או גדולה מדי");
        JSONObject body = new JSONObject();
        body.put("requestId", requestId);
        body.put("audioBase64", Base64.encodeToString(Files.readAllBytes(audio.toPath()), Base64.NO_WRAP));
        body.put("mimeType", "audio/mp4");
        body.put("mode", mode);
        body.put("language", language);
        body.put("targetLanguage", target);
        body.put("context", context);
        body.put("providers", providers);
        // Only the complete recording may be offered for insertion, never an individual part.
        body.put("deliverToDesktop", false);
        body.put("desktopTargetId", "");
        return request("/api/transcribe", body, targetRoute);
    }

    private JSONObject request(String path, JSONObject body) throws Exception {
        return request(path, body, route());
    }

    private JSONObject request(String path, JSONObject body, Route targetRoute) throws Exception {
        DictationTask.checkpoint();
        // A route change during a multi-request delivery must not send its payload to the new destination.
        requireCurrent(targetRoute);
        if (targetRoute.mode == Destination.CLOUD) {
            String cTok = targetRoute.accountToken;
            String gTok = targetRoute.guestToken;
            boolean delivery = path.equals("/api/cloud/delivery-target") || path.equals("/api/desktop/send");
            boolean guestDelivery = delivery && body != null && body.optBoolean("useGuest", targetRoute.useGuest);
            boolean useGuestHost = !gTok.isEmpty() && (guestDelivery || cTok.isEmpty() || path.startsWith("/api/cloud/guest")
                    || (targetRoute.useGuest && (path.startsWith("/api/desktop/") || path.equals("/api/status")
                    || path.equals("/api/transcribe") || path.equals("/api/rewrite") || path.startsWith("/api/speech/"))));
            String base = useGuestHost ? targetRoute.guestOrigin : targetRoute.cloudOrigin;
            String accountToken = base.equals(targetRoute.cloudOrigin) ? cTok : "";
            String scopedGuest = base.equals(targetRoute.guestOrigin) ? gTok : "";
            String primary = accountToken.isEmpty() ? scopedGuest : accountToken;
            if (primary.isEmpty()) throw new IOException("SIGN_IN_REQUIRED");
            String guestHeader = accountToken.isEmpty() ? "" : scopedGuest;
            try {
                return http(base + path, body, primary, guestHeader);
            } catch (ProcessingFailure failure) {
                requireCurrent(targetRoute);
                String code = failure.getMessage();
                if ("GUEST_SESSION_EXPIRED".equals(code) || "GUEST_SESSION_REVOKED".equals(code)) {
                    clearGuestLocal();
                } else if ("UNAUTHORIZED".equals(code) && !accountToken.isEmpty()) {
                    clearCloudAccountLocal();
                    if (!scopedGuest.isEmpty() && useGuestHost && !path.equals("/api/transcribe") && !path.equals("/api/rewrite")
                            && !path.startsWith("/api/speech/")) {
                        return http(base + path, body, scopedGuest, "");
                    }
                }
                throw failure;
            }
        }
        if (targetRoute.mode == Destination.PAIRED) {
            if (TextUtils.isEmpty(targetRoute.url) || TextUtils.isEmpty(targetRoute.room)
                    || TextUtils.isEmpty(targetRoute.publicKey) || TextUtils.isEmpty(targetRoute.token)) {
                throw new IOException("PRIVATE_PAIRING_REQUIRED");
            }
            return remote(targetRoute.url, targetRoute.room, targetRoute.publicKey, targetRoute.token, path, body);
        }
        if (TextUtils.isEmpty(targetRoute.url) || TextUtils.isEmpty(targetRoute.token)
                || !TextUtils.isEmpty(targetRoute.room) || !TextUtils.isEmpty(targetRoute.publicKey)) {
            throw new IOException("SERVER_CONNECTION_REQUIRED");
        }
        return http(targetRoute.url + path, body, targetRoute.token, "", false);
    }

    private static JSONObject remote(String relay, String room, String publicKey, String token, String path, JSONObject body) throws Exception {
        JSONObject payload = new JSONObject().put("method", body == null ? "GET" : "POST").put("path", path).put("token", token);
        if (body != null) payload.put("body", body);
        RemoteCrypto.Request sealed;
        try { sealed=new RemoteCrypto.Request(publicKey,payload); }
        catch(Exception error) {
            if("/api/desktop/send".equals(path)) throw new ProcessingFailure(error);
            throw error;
        }
        JSONObject response = sealed.open(http(relay + "/room/" + room + "/request", sealed.envelope, "", ""));
        JSONObject result = response.getJSONObject("body");
        if (response.getInt("status") < 200 || response.getInt("status") >= 300) throw new ProcessingFailure(result);
        return result;
    }

    private static JSONObject http(String address, JSONObject body, String bearer, String guestTokenHeader) throws Exception {
        return http(address, body, bearer, guestTokenHeader, true);
    }

    private static JSONObject http(String address, JSONObject body, String bearer, String guestTokenHeader, boolean hosted) throws Exception {
        boolean live = address.endsWith("/api/speech/ticket") || address.endsWith("/api/speech/resolve");
        boolean editing = address.endsWith("/api/speech/resolve") && body != null && !"dictation".equals(body.optString("mode"));
        return http(address, body, bearer, guestTokenHeader, live ? 3000 : 10000, editing ? 50000 : live ? 4000 : body == null ? 15000 : 300000, hosted);
    }

    private static JSONObject http(String address, JSONObject body, String bearer, String guestTokenHeader, int connectTimeoutMs, int readTimeoutMs) throws Exception {
        return http(address, body, bearer, guestTokenHeader, connectTimeoutMs, readTimeoutMs, false);
    }

    private static JSONObject http(String address, JSONObject body, String bearer, String guestTokenHeader, int connectTimeoutMs, int readTimeoutMs, boolean hosted) throws Exception {
        byte[] data = body == null ? null : body.toString().getBytes(StandardCharsets.UTF_8);
        CloudConnection.Opener opener = (url, timeout) -> {
            DictationTask.checkpoint();
            HttpURLConnection connection = (HttpURLConnection) URI.create(url).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(timeout);
            connection.setReadTimeout(readTimeoutMs);
            String token = bearer;
            if (token != null && token.startsWith("tbp1.")) {
                if (!PRIVATE_PREVIEW || !url.startsWith(BuildConfig.PREVIEW_ORIGIN + "/api/")
                        || !token.matches("tbp1[.][A-Za-z0-9]{32}[.][A-Za-z0-9_-]{43}")) {
                    throw new IOException("INVALID_PREVIEW");
                }
                String[] parts = token.split("[.]");
                connection.setRequestProperty("x-vercel-protection-bypass", parts[1]);
                token = parts[2];
            }
            if (token != null && !token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (guestTokenHeader != null && !guestTokenHeader.isEmpty()) connection.setRequestProperty("X-TypeBridge-Guest-Token", guestTokenHeader);
            if (data != null) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(data.length);
            }
            DictationTask.track(connection);
            return connection;
        };
        HttpURLConnection connection = hosted && !"preview".equals(BuildConfig.BUILD_TYPE)
                ? CloudConnection.ROUTE.open(address, connectTimeoutMs, opener)
                : opener.open(address, connectTimeoutMs);
        try {
            if (data != null) {
                DictationTask.checkpoint();
                try (var stream = connection.getOutputStream()) {
                    DictationTask.checkpoint();
                    stream.write(data);
                }
            }
            int code = connection.getResponseCode();
            var responseStream = code >= 200 && code < 300 ? connection.getInputStream() : connection.getErrorStream();
            if (responseStream == null) throw new IOException("HTTP " + code);
            String response;
            try (var stream = responseStream; var bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = stream.read(buffer)) != -1) {
                    if (bytes.size() + count > 16 * 1024 * 1024) throw new IOException("Response too large");
                    bytes.write(buffer, 0, count);
                }
                response = bytes.toString(StandardCharsets.UTF_8.name());
            }
            DictationTask.checkpoint();
            JSONObject result = new JSONObject(response);
            if (code < 200 || code >= 300) throw new ProcessingFailure(result);
            return result;
        } finally {
            DictationTask.track(null);
            connection.disconnect();
        }
    }
}
