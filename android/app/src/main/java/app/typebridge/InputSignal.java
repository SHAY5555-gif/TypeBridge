package app.typebridge;

import android.content.Context;
import android.media.AudioManager;
import java.io.IOException;

/** Input only. Playback volume and silent mode do not affect recording. */
final class InputSignal {
    static final int RED = 0xffb4232a;
    static final String MUTED = "המיקרופון מושתק";
    static final String NO_INPUT = "אין קלט · בדקו השתקה";
    static final class Muted extends IOException {}

    private long lastInput;
    private long nextCheck;
    private boolean blocked, received;
    private String warning = "";

    static boolean muted(Context context) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        try { return audio != null && audio.isMicrophoneMute(); }
        catch (RuntimeException unavailable) { return false; }
    }

    void reset(long now) {
        nextCheck = 0;
        lastInput = now;
        blocked = received = false;
        warning = "";
    }

    boolean checkDue(long now) { return now >= nextCheck; }

    void observe(long now, int peak, boolean silenced) {
        if (checkDue(now)) {
            nextCheck = now + 200;
            if (blocked && !silenced) lastInput = now;
            blocked = silenced;
        }
        // A quiet room can have a low, nonzero peak. Only report a flat signal
        // after a sustained interval, and don't infer mute from a missing meter.
        if (peak > 0) {
            received = true;
            lastInput = now;
        }
        warning = blocked ? MUTED : peak == 0 && now - lastInput >= 2200 ? NO_INPUT : "";
    }

    String warning() { return warning; }
    boolean noAudio() { return !received && !warning.isEmpty(); }
}
