package app.typebridge;

import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class ModelOptions {
    final Map<String, String> models, efforts, speeds;

    ModelOptions(JSONObject catalog) throws JSONException {
        models = choices(catalog.getJSONArray("translationModel"));
        efforts = choices(catalog.getJSONArray("translationEffort"));
        speeds = choices(catalog.getJSONArray("translationSpeed"));
    }

    private static Map<String, String> choices(JSONArray entries) throws JSONException {
        Map<String, String> result = new LinkedHashMap<>();
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.getJSONObject(i);
            Object value = entry.get("value");
            Object label = entry.get("label");
            if (!(value instanceof String) || !(label instanceof String)
                    || ((String) value).trim().isEmpty() || ((String) label).trim().isEmpty()
                    || result.containsKey(value)) {
                throw new JSONException("Invalid model settings option");
            }
            result.put((String) value, (String) label);
        }
        return result;
    }
}
