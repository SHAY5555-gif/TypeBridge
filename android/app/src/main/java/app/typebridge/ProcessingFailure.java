package app.typebridge;

import java.io.IOException;
import org.json.JSONArray;
import org.json.JSONObject;

/** Keep stable machine codes for safe retries, and render only local, known messages. */
final class ProcessingFailure extends IOException {
    private final JSONArray providers;
    final boolean beforePaste;

    ProcessingFailure(JSONObject response) {
        super(response.optString("error", "PROCESSING_FAILED"));
        providers = response.optJSONArray("providerErrors");
        beforePaste = false;
    }

    /** Target lookup and encryption can fail before either paste transport is invoked. */
    ProcessingFailure(Exception preparationError) {
        super(preparationError instanceof ProcessingFailure ? preparationError.getMessage() : "DELIVERY_PREPARATION_FAILED", preparationError);
        providers = preparationError instanceof ProcessingFailure ? ((ProcessingFailure)preparationError).providers : null;
        beforePaste = true;
    }

    static String describe(Exception error) {
        if (error instanceof AudioSegments.NoRecordedAudio) return "לא נקלט שמע בהקלטה. אפשר להקליט שוב.";
        StringBuilder message = new StringBuilder("התמלול לא הושלם. ההקלטה שמורה ואפשר לנסות שוב.");
        if (error instanceof ProcessingFailure) {
            ProcessingFailure failure = (ProcessingFailure) error;
            if (failure.providers != null) for (int i = 0; i < failure.providers.length(); i++) {
                JSONObject item = failure.providers.optJSONObject(i);
                if (item == null) continue;
                String label;
                switch (item.optString("provider")) {
                    case "gemini": label = "Gemini"; break;
                    case "elevenlabs": label = "ElevenLabs"; break;
                    case "qwen": label = "Qwen"; break;
                    default: continue;
                }
                message.append("\n").append(label).append(": ").append(reason(item.optString("error")));
            }
            else if ("GUEST_SESSION_EXPIRED".equals(failure.getMessage())) {
                message = new StringBuilder("חיבור האורח למחשב פג תוקף. אפשר לסרוק QR מחדש.");
            } else if ("GUEST_SESSION_REVOKED".equals(failure.getMessage())) {
                message = new StringBuilder("חיבור האורח נותק.");
            } else if ("UNAUTHORIZED".equals(failure.getMessage())) {
                message = new StringBuilder("יש להתחבר מחדש לחשבון Google בהגדרות.");
            } else if ("SELECTED_PROVIDER_UNAVAILABLE".equals(failure.getMessage()) || "NO_PROVIDERS_CONFIGURED".equals(failure.getMessage())) {
                message.append("\nיש לבחור מנוע זמין או להזין מפתח API אישי בהגדרות.");
            } else if ("SERVER_BUSY".equals(failure.getMessage())) message.append("\nהמחשב מעבד הקלטה אחרת. נסו שוב בעוד רגע.");
            else if ("DESKTOP_OFFLINE".equals(failure.getMessage()) || "DESKTOP_NOT_CONNECTED".equals(failure.getMessage())) {
                message = new StringBuilder("המחשב המצומד אינו מחובר כרגע. ודאו ש-TypeBridge פתוח במחשב או עברו לענן האישי.");
            } else if ("DESKTOP_TIMEOUT".equals(failure.getMessage())) {
                message = new StringBuilder("המחשב לא הגיב בזמן. ההקלטה שמורה ואפשר לנסות שוב.");
            }
        } else if (error instanceof IOException) message.append("\nיש לבדוק את החיבור למחשב ולנסות שוב.");
        return message.toString();
    }

    static String describeDelivery(Exception error) {
        if (error instanceof ProcessingFailure) {
            String code = error.getMessage();
            if ("DESKTOP_NOT_CONNECTED".equals(code) || "DESKTOP_OFFLINE".equals(code) || "TARGET_DEVICE_NOT_FOUND".equals(code)) {
                return "המחשב אינו מקוון כרגע. ודאו ש-TypeBridge רץ במחשב היעד ונסו שוב.";
            }
            if ("RECIPIENT_UPDATE_REQUIRED".equals(code) || "RECIPIENT_KEY_REQUIRED".equals(code)) {
                return "יש לעדכן את תוכנת TypeBridge במחשב היעד לגרסה העדכנית כדי לקבל הדבקה מוצפנת.";
            }
            if ("ENCRYPTED_DELIVERY_REQUIRED".equals(code)) {
                return "נדרשת גרסה עדכנית של האפליקציה להדבקה מוצפנת.";
            }
            if ("DELIVERY_RELAY_UNAVAILABLE".equals(code)) {
                return "שירות הממסר המוצפן אינו זמין כרגע. הטקסט שמור בטיוטה, נסו שוב בעוד רגע.";
            }
            if ("GUEST_SESSION_EXPIRED".equals(code)) {
                return "חיבור האורח למחשב פג תוקף. סרקו קוד QR חדש במחשב.";
            }
            if ("GUEST_SESSION_REVOKED".equals(code) || "GUEST_SESSION_NOT_FOUND".equals(code)) {
                return "חיבור האורח נותק. סרקו קוד QR חדש לחיבור למחשב.";
            }
            if ("UNAUTHORIZED".equals(code)) {
                return "יש להתחבר מחדש לחשבון Google או לסרוק קוד QR.";
            }
        }
        return "השליחה למחשב לא הושלמה. הטקסט שמור בטיוטה ואפשר לנסות שוב.";
    }

    private static String reason(String code) {
        switch (code) {
            case "PROVIDER_TIMEOUT": return "המענה התעכב מעבר לזמן ההמתנה.";
            case "PROVIDER_HTTP_402": return "יתרת התשלום נגמרה. יש לעדכן את החיוב אצל הספק.";
            case "PROVIDER_HTTP_401": return "מפתח הגישה אינו תקין.";
            case "PROVIDER_HTTP_403": return "אין הרשאה למודל בחשבון הזה.";
            case "PROVIDER_HTTP_404": return "המודל אינו זמין בחיבור שהוגדר.";
            case "PROVIDER_HTTP_429": return "מגבלת שימוש אצל הספק. אפשר להמתין או לבחור מנוע אחר.";
            case "EMPTY_TRANSCRIPT": return "לא התקבל טקסט מההקלטה.";
            default: return "השירות לא השלים את התמלול. אפשר לנסות שוב או לבחור מנוע אחר.";
        }
    }
}
