package app.typebridge;

/** Conservative near-silence detection, not a speech or language classifier. */
final class SilenceTimer {
    static final long QUIET_MILLIS = 120_000;
    static final int QUIET_PEAK = 64;
    private long lastSound;

    void reset(long now) { lastSound = now; }
    long quietMillis(long now) { return Math.max(0, now - lastSound); }

    boolean observe(long now, int peak) {
        // A missing meter reading cannot establish silence.
        if (peak < 0 || peak > QUIET_PEAK) lastSound = now;
        return quietMillis(now) >= QUIET_MILLIS;
    }
}
