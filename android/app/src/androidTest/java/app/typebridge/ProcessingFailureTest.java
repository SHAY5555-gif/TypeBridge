package app.typebridge;

import android.test.InstrumentationTestCase;
import org.json.JSONObject;

@SuppressWarnings("deprecation")
public final class ProcessingFailureTest extends InstrumentationTestCase {
    public void testProviderFailuresKeepRetryCodeAndExplainBillingWithoutRawSecrets() throws Exception {
        ProcessingFailure error = new ProcessingFailure(new JSONObject("{\"error\":\"ALL_PROVIDERS_FAILED\",\"message\":\"private-key\",\"providerErrors\":[{\"provider\":\"gemini\",\"error\":\"PROVIDER_HTTP_402\"},{\"provider\":\"qwen\",\"error\":\"PROVIDER_HTTP_403\"}]}"));
        assertEquals("ALL_PROVIDERS_FAILED",error.getMessage());
        String message=ProcessingFailure.describe(error);
        assertTrue(message.contains("ההקלטה שמורה"));
        assertTrue(message.contains("יתרת התשלום"));
        assertTrue(message.contains("אין הרשאה"));
        assertFalse(message.contains("private-key"));
    }

    public void testUnknownProviderMessagesCannotReachTheScreen() throws Exception {
        ProcessingFailure error = new ProcessingFailure(new JSONObject("{\"error\":\"ALL_PROVIDERS_FAILED\",\"providerErrors\":[{\"provider\":\"secret-provider\",\"error\":\"secret-key\"},{\"provider\":\"elevenlabs\",\"error\":\"secret-value\"}]}"));
        assertFalse(ProcessingFailure.describe(error).contains("secret"));
        assertTrue(ProcessingFailure.describe(error).contains("ElevenLabs"));
    }
}
