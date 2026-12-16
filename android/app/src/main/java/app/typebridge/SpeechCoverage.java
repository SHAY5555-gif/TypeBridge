package app.typebridge;

import java.util.BitSet;
import org.json.JSONArray;
import org.json.JSONObject;

/** A clean sentence can still be missing speech, especially after a language switch.
 * Keep one activity bit per 20 ms of PCM, never another copy of the recording. */
final class SpeechCoverage {
    private static final int SAMPLES = 320, WINDOWS_PER_SECOND = 50;
    private static final int PADDING = 16, MAX_MISSED = 12;
    private final BitSet active = new BitSet();
    private int count, energy, windows, coveredThrough;
    private boolean valid = true, hasWord;

    void add(byte[] pcm, int size) {
        if ((size & 1) != 0) { valid = false; return; }
        for (int i = 0; i < size; i += 2) {
            int sample = (pcm[i] & 255) | (pcm[i + 1] << 8);
            energy += Math.abs(sample);
            if (++count == SAMPLES) {
                if (energy >= 300 * SAMPLES) active.set(windows);
                windows++;
                energy = count = 0;
            }
        }
    }

    void account(JSONArray words) {
        boolean timed = false;
        for (int i = 0; words != null && i < words.length(); i++) {
            JSONObject word = words.optJSONObject(i);
            if (word == null || !"word".equals(word.optString("type"))) continue;
            double start = word.optDouble("start"), end = word.optDouble("end");
            if (!Double.isFinite(start) || !Double.isFinite(end) || start < 0 || end < start
                    || end * WINDOWS_PER_SECOND > windows + WINDOWS_PER_SECOND) {
                valid = false;
                return;
            }
            int from = (int) (start * WINDOWS_PER_SECOND) - PADDING;
            int to = (int) Math.ceil(end * WINDOWS_PER_SECOND) + PADDING;
            checkGap(from);
            coveredThrough = Math.max(coveredThrough, to);
            timed = hasWord = true;
        }
        valid &= timed;
    }

    private void checkGap(int until) {
        int missed = 0;
        for (int i = active.nextSetBit(coveredThrough); i >= 0 && i < until; i = active.nextSetBit(i + 1)) {
            if (++missed > MAX_MISSED) { valid = false; return; }
        }
    }

    boolean complete() {
        checkGap(windows);
        return valid && hasWord;
    }
}
