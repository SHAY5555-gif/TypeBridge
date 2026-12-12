package app.typebridge;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Local history and draft reset share one preference transaction. */
final class TranscriptHistory {
    private final SharedPreferences draft;

    static final String RETAIN_TEXT = "retain-completed-transcripts";
    private final SharedPreferences options;

    TranscriptHistory(SharedPreferences draft, SharedPreferences options) {
        this.draft = draft;
        this.options = options;
    }

    boolean enabled() { return options.getBoolean(RETAIN_TEXT, false); }

    JSONArray entries() throws JSONException {
        return new JSONArray(draft.getString("history", "[]"));
    }

    boolean save(JSONObject entry, boolean clearDraft) throws JSONException {
        return update(enabled() ? entry : null, clearDraft);
    }

    private boolean update(JSONObject entry, boolean clearDraft) throws JSONException {
        SharedPreferences.Editor edit = draft.edit();
        if (entry != null) {
            JSONArray previous = entries();
            boolean exists = false;
            for (int i = 0; i < previous.length(); i++) {
                if (entry.getString("id").equals(previous.getJSONObject(i).optString("id"))) exists = true;
            }
            if (!exists) {
                JSONArray next = new JSONArray().put(entry);
                for (int i = 0; i < previous.length(); i++) next.put(previous.getJSONObject(i));
                edit.putString("history", next.toString());
            }
        }
        if (clearDraft) {
            for (String key : new String[]{"text", "before", "transcript", "notes", "sent", "deliveryId", "deliveryText", "manualRequestId"}) edit.putString(key, "");
            edit.putBoolean("polished", false);
        }
        return edit.commit();
    }

    void migratePrevious() throws JSONException {
        String previous = draft.getString("previous", "");
        if (!previous.trim().isEmpty()) update(new JSONObject().put("id", "legacy-previous")
            .put("text", previous).put("createdAt", 0).put("delivered", false), false);
    }
}
