package app.typebridge;

import android.util.Base64;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.*;
import javax.crypto.*;
import javax.crypto.spec.*;

final class RemoteCrypto {
    private static final int FLAGS = Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING;
    static String encode(byte[] bytes) { return Base64.encodeToString(bytes, FLAGS); }
    static byte[] decode(String value) { return Base64.decode(value, FLAGS); }
    static String hex(byte[] bytes) { StringBuilder out=new StringBuilder(); for(byte b:bytes)out.append(String.format(java.util.Locale.ROOT,"%02x",b&255)); return out.toString(); }
    static final class Request {
        final byte[] key;
        final String id;
        final JSONObject envelope;
        Request(String publicKey, JSONObject value) throws Exception {
            SecureRandom random=new SecureRandom(); key=new byte[32]; random.nextBytes(key);
            byte[] identifier=new byte[16]; random.nextBytes(identifier); id=hex(identifier);
            Cipher rsa=Cipher.getInstance("RSA/ECB/OAEPPadding");
            rsa.init(Cipher.ENCRYPT_MODE, KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(decode(publicKey))),
                new OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA256,PSource.PSpecified.DEFAULT));
            byte[] iv=new byte[12]; random.nextBytes(iv);
            Cipher aes=Cipher.getInstance("AES/GCM/NoPadding"); aes.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,iv));
            aes.updateAAD(("TypeBridge/1/"+id+"/request").getBytes(StandardCharsets.UTF_8));
            envelope=new JSONObject().put("id",id).put("key",encode(rsa.doFinal(key))).put("iv",encode(iv))
                .put("data",encode(aes.doFinal(value.toString().getBytes(StandardCharsets.UTF_8))));
        }
        JSONObject open(JSONObject value) throws Exception {
            if(!id.equals(value.getString("id")))throw new SecurityException("RESPONSE_MISMATCH");
            Cipher aes=Cipher.getInstance("AES/GCM/NoPadding"); aes.init(Cipher.DECRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,decode(value.getString("iv"))));
            aes.updateAAD(("TypeBridge/1/"+id+"/response").getBytes(StandardCharsets.UTF_8));
            return new JSONObject(new String(aes.doFinal(decode(value.getString("data"))),StandardCharsets.UTF_8));
        }
    }
    static JSONObject validatePairing(String raw) throws Exception {
        if(raw.length()>4096 || !raw.startsWith("typebridge://pair?data="))throw new IllegalArgumentException("זה אינו קוד חיבור של TypeBridge");
        JSONObject qr=new JSONObject(new String(decode(raw.substring("typebridge://pair?data=".length())),StandardCharsets.UTF_8));
        java.net.URI relay=java.net.URI.create(qr.getString("relay"));
        if(qr.getInt("v")!=1 || !"https".equals(relay.getScheme()) || relay.getHost()==null || relay.getUserInfo()!=null
            || relay.getQuery()!=null || relay.getFragment()!=null || !(relay.getPath().isEmpty()||relay.getPath().equals("/"))) throw new IllegalArgumentException("כתובת החיבור אינה תקינה");
        String room=hex(MessageDigest.getInstance("SHA-256").digest(decode(qr.getString("publicKey"))));
        if(!room.equals(qr.getString("room")) || !qr.getString("invite").matches("[A-Za-z0-9_-]{43}") || qr.getLong("expiresAt")<System.currentTimeMillis()) throw new IllegalArgumentException("הקוד פג תוקף. יש ליצור קוד חדש במחשב");
        return qr;
    }

    static final class CloudQrInvite {
        final String cloudUrl;
        final String invite;
        final String hostDeviceId;
        final String hostName;
        final String defaultTtl;
        final long expiresAt;

        CloudQrInvite(String cloudUrl, String invite, String hostDeviceId, String hostName, String defaultTtl, long expiresAt) {
            this.cloudUrl = cloudUrl;
            this.invite = invite;
            this.hostDeviceId = hostDeviceId;
            this.hostName = hostName;
            this.defaultTtl = defaultTtl;
            this.expiresAt = expiresAt;
        }
    }

    private static JSONObject decodePairJson(String raw) throws Exception {
        String trimmed = raw == null ? "" : raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 4096) throw new IllegalArgumentException("זה אינו קוד חיבור של TypeBridge");
        if (trimmed.startsWith("typebridge://pair?data=")) {
            return new JSONObject(new String(decode(trimmed.substring("typebridge://pair?data=".length())), StandardCharsets.UTF_8));
        }
        if (trimmed.startsWith("{")) {
            return new JSONObject(trimmed);
        }
        throw new IllegalArgumentException("זה אינו קוד חיבור של TypeBridge");
    }

    static boolean isCloudQr(String raw) {
        try {
            return decodePairJson(raw).optInt("v", 0) == 2;
        } catch (Exception ignored) {
            return false;
        }
    }

    static CloudQrInvite parseCloudQr(String raw) throws Exception {
        JSONObject qr = decodePairJson(raw);
        if (qr.optInt("v", 0) != 2) throw new IllegalArgumentException("זה אינו קוד חיבור ענן של TypeBridge");
        String rawUrl = qr.optString("cloudUrl", "").trim().replaceAll("/+$", "");
        java.net.URI cloudUri = java.net.URI.create(rawUrl);
        boolean localHost = "127.0.0.1".equals(cloudUri.getHost()) || "localhost".equals(cloudUri.getHost()) || "10.0.2.2".equals(cloudUri.getHost());
        if (!("https".equals(cloudUri.getScheme()) || ("http".equals(cloudUri.getScheme()) && localHost))
                || cloudUri.getHost() == null || cloudUri.getUserInfo() != null
                || cloudUri.getQuery() != null || cloudUri.getFragment() != null) {
            throw new IllegalArgumentException("כתובת הענן בקוד אינה תקינה");
        }
        String invite = qr.optString("invite", "").trim();
        String hostDeviceId = qr.optString("hostDeviceId", "").trim();
        if (invite.length() < 12 || hostDeviceId.isEmpty()) {
            throw new IllegalArgumentException("פרטי הקוד חסרים או לא תקינים");
        }
        long expiresAt = qr.optLong("expiresAt", 0L);
        if (expiresAt > 0 && expiresAt < System.currentTimeMillis()) {
            throw new IllegalArgumentException("הקוד פג תוקף. יש ליצור קוד חדש במחשב");
        }
        String hostName = qr.optString("hostName", "מחשב אורח").trim();
        if (hostName.isEmpty()) hostName = "מחשב אורח";
        String ttl = qr.optString("defaultTtl", "3h");
        if (!"3h".equals(ttl) && !"24h".equals(ttl) && !"permanent".equals(ttl)) ttl = "3h";
        return new CloudQrInvite(rawUrl, invite, hostDeviceId, hostName, ttl, expiresAt);
    }
}
