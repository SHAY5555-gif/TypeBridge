package app.typebridge;

import android.content.SharedPreferences;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.MGF1ParameterSpec;
import java.nio.charset.StandardCharsets;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.*;
import org.json.JSONObject;

final class DeliveryKeys {
    private final SharedPreferences prefs;
    DeliveryKeys(SharedPreferences prefs) { this.prefs = prefs; }

    String publicKey() throws Exception {
        synchronized (DeliveryKeys.class) {
            String existing = prefs.getString("deliveryPublic", "");
            if (!existing.isEmpty()) return existing;
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            KeyPair pair = generator.generateKeyPair();
            String pub = RemoteCrypto.encode(pair.getPublic().getEncoded());
            byte[] retry = new byte[32];
            new SecureRandom().nextBytes(retry);
            if (!prefs.edit().putString("deliveryPublic", pub)
                    .putString("deliveryPrivate", RemoteCrypto.encode(pair.getPrivate().getEncoded()))
                    .putString("deliveryRetryKey", RemoteCrypto.encode(retry)).commit()) throw new java.io.IOException("DEVICE_KEY_STORAGE_FAILED");
            return pub;
        }
    }
    String retryTag(JSONObject payload) throws Exception {
        publicKey();
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(RemoteCrypto.decode(prefs.getString("deliveryRetryKey","")), "HmacSHA256"));
        return RemoteCrypto.hex(mac.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8)));
    }
    String decrypt(JSONObject job, String recipient) throws Exception {
        JSONObject envelope = job.getJSONObject("envelope");
        byte[] encoded = RemoteCrypto.decode(prefs.getString("deliveryPrivate", ""));
        Cipher rsa = Cipher.getInstance("RSA/ECB/OAEPPadding");
        rsa.init(Cipher.DECRYPT_MODE, KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(encoded)),
                new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT));
        byte[] key = rsa.doFinal(RemoteCrypto.decode(envelope.getString("key")));
        Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
        aes.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, RemoteCrypto.decode(envelope.getString("iv"))));
        aes.updateAAD(("TypeBridge/1/" + envelope.getString("id") + "/request").getBytes(StandardCharsets.UTF_8));
        JSONObject message = new JSONObject(new String(aes.doFinal(RemoteCrypto.decode(envelope.getString("data"))), StandardCharsets.UTF_8));
        if (!job.getString("id").equals(message.getString("id")) || !recipient.equals(message.getString("recipient"))) throw new SecurityException("RECIPIENT_MISMATCH");
        return message.getString("text");
    }
}
