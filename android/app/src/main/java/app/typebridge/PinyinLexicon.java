package app.typebridge;

import android.content.Context;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Read-only, offline Simplified Chinese input. No typed history is stored. */
final class PinyinLexicon {
    private static volatile Map<String, String[]> dictionary;
    record Choice(String word, int consumed) { }

    static synchronized void load(Context context) {
        if (dictionary != null) return;
        Map<String, String[]> map = new HashMap<>();
        try (var reader = new BufferedReader(new InputStreamReader(context.getAssets().open("pinyin.tsv"), StandardCharsets.UTF_8))) {
            String row;
            while ((row = reader.readLine()) != null) {
                int end = row.indexOf('\t');
                if (end > 0) map.put(row.substring(0, end), row.substring(end + 1).split(" "));
            }
            dictionary = map;
        } catch (IOException ignored) { /* Literal input remains available. */ }
    }

    static List<Choice> choices(String keys) {
        List<Choice> out = new ArrayList<>();
        var map = dictionary;
        if (map == null || keys.isEmpty()) return out;
        // Keep the most likely segmentation first and expose other characters to scroll.
        String[] best = new String[keys.length() + 1];
        int[] cost = new int[best.length];
        best[keys.length()] = "";
        for (int i = keys.length() - 1; i >= 0; i--) {
            cost[i] = Integer.MAX_VALUE;
            for (int end = Math.min(keys.length(), i + 24); end > i; end--) {
                String[] words = map.get(keys.substring(i, end));
                if (words != null && best[end] != null && cost[end] + 1 < cost[i]) {
                    best[i] = words[0] + best[end];
                    cost[i] = cost[end] + 1;
                }
            }
        }
        if (best[0] != null) out.add(new Choice(best[0], keys.length()));
        for (int end = Math.min(keys.length(), 24); end > 0; end--) {
            String[] words = map.get(keys.substring(0, end));
            if (words == null) continue;
            for (String word : words) {
                Choice choice = new Choice(word, end);
                if (!out.contains(choice)) out.add(choice);
                if (out.size() >= 60) return out;
            }
        }
        return out;
    }
}
