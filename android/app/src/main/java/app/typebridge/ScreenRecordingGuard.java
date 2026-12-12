package app.typebridge;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

/**
 * Coordinates screen wakefulness during active voice dictation and enforces the 5-minute
 * continuous screen-off safety cap without ever discarding recorded audio:
 * - While visible, keeps the device screen awake (FLAG_KEEP_SCREEN_ON + View.setKeepScreenOn).
 * - If the user manually turns off the screen, holds a PARTIAL_WAKE_LOCK + foreground mic service
 *   so recording continues uninterrupted while the screen is off.
 * - If the screen turns back on within 5 minutes, cancels the screen-off countdown and keeps recording.
 * - If the screen remains off continuously for 5 minutes, invokes onScreenOffLimitReached once so
 *   the caller finalizes, saves, and transcribes everything recorded up to that point.
 */
final class ScreenRecordingGuard {
    static final long DEFAULT_SCREEN_OFF_LIMIT_MS = 5L * 60L * 1000L;
    private static final long WAKE_LOCK_LEASE_MS = 10L * 60L * 1000L;

    private final Context context;
    private final Handler handler;
    private final long screenOffLimitMs;
    private final Runnable onScreenOffLimitReached;

    private PowerManager.WakeLock cpuWakeLock;
    private BroadcastReceiver screenReceiver;
    private boolean active;
    private boolean screenCurrentlyOff;
    private boolean limitTriggered;
    private long screenOffSinceElapsedMs;
    private long lastWakeLockRenewMs;

    private final Runnable timeoutRunnable = this::checkElapsedAndFireIfDue;

    ScreenRecordingGuard(Context context, Runnable onScreenOffLimitReached) {
        this(context, DEFAULT_SCREEN_OFF_LIMIT_MS, onScreenOffLimitReached);
    }

    ScreenRecordingGuard(Context context, long screenOffLimitMs, Runnable onScreenOffLimitReached) {
        this.context = context;
        this.handler = new Handler(Looper.getMainLooper());
        this.screenOffLimitMs = Math.max(250L, screenOffLimitMs);
        this.onScreenOffLimitReached = onScreenOffLimitReached;
    }

    void start(Window hostWindow, View hostView) {
        if (active) {
            setKeepScreenAwake(context, hostWindow, hostView, true);
            return;
        }
        active = true;
        limitTriggered = false;
        screenCurrentlyOff = false;
        screenOffSinceElapsedMs = 0L;

        setKeepScreenAwake(context, hostWindow, hostView, true);
        acquireCpuWakeLock();
        RecordingKeepAliveService.acquire(context);
        registerScreenReceiver();

        if (!isDeviceInteractive(context)) {
            onScreenTurnedOff();
        }
    }

    void stop(Window hostWindow, View hostView) {
        handler.removeCallbacks(timeoutRunnable);
        setKeepScreenAwake(context, hostWindow, hostView, false);
        if (!active) {
            releaseCpuWakeLock();
            return;
        }
        active = false;
        screenCurrentlyOff = false;
        screenOffSinceElapsedMs = 0L;
        unregisterScreenReceiver();
        releaseCpuWakeLock();
        RecordingKeepAliveService.release(context);
    }

    /**
     * Called periodically from the recording tick loop to renew the bounded CPU wake lock on
     * multi-hour recordings and double-check the screen-off deadline via elapsedRealtime().
     */
    void onRecordingTick() {
        if (!active) return;
        long now = SystemClock.elapsedRealtime();
        if (cpuWakeLock != null && cpuWakeLock.isHeld() && (now - lastWakeLockRenewMs) > (WAKE_LOCK_LEASE_MS / 2)) {
            try {
                cpuWakeLock.acquire(WAKE_LOCK_LEASE_MS);
                lastWakeLockRenewMs = now;
            } catch (Throwable ignored) {
            }
        }
        if (screenCurrentlyOff) {
            checkElapsedAndFireIfDue();
        }
    }

    void notifyExternalScreenOffObserved() {
        if (active && !screenCurrentlyOff && !isDeviceInteractive(context)) {
            onScreenTurnedOff();
        }
    }

    boolean isActive() {
        return active;
    }

    boolean isScreenOffCountdownActive() {
        return active && screenCurrentlyOff && !limitTriggered;
    }

    void simulateScreenOffForTest() {
        if (active) {
            onScreenTurnedOff();
        }
    }

    void simulateScreenOnForTest() {
        if (active) {
            onScreenTurnedOn();
        }
    }

    static boolean isDeviceInteractive(Context context) {
        if (context == null) return true;
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isInteractive();
        } catch (Throwable ignored) {
            return true;
        }
    }

    static boolean isKeyguardLocked(Context context) {
        if (context == null) return false;
        try {
            KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Throwable ignored) {
            return false;
        }
    }

    static void setKeepScreenAwake(Context context, Window explicitWindow, View hostView, boolean awake) {
        if (hostView != null) {
            hostView.setKeepScreenOn(awake);
        }
        Window win = explicitWindow != null ? explicitWindow : findActivityWindow(context);
        if (win != null) {
            try {
                if (awake) {
                    win.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    win.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    static Window findActivityWindow(Context ctx) {
        Context cur = ctx;
        int guard = 0;
        while (cur instanceof ContextWrapper && guard++ < 12) {
            if (cur instanceof Activity) {
                return ((Activity) cur).getWindow();
            }
            cur = ((ContextWrapper) cur).getBaseContext();
        }
        return null;
    }

    private void onScreenTurnedOff() {
        if (!active || limitTriggered) return;
        if (!screenCurrentlyOff) {
            screenCurrentlyOff = true;
            screenOffSinceElapsedMs = SystemClock.elapsedRealtime();
        }
        handler.removeCallbacks(timeoutRunnable);
        handler.postDelayed(timeoutRunnable, screenOffLimitMs);
    }

    private void onScreenTurnedOn() {
        screenCurrentlyOff = false;
        screenOffSinceElapsedMs = 0L;
        handler.removeCallbacks(timeoutRunnable);
    }

    private void checkElapsedAndFireIfDue() {
        if (!active || !screenCurrentlyOff || limitTriggered) return;
        long elapsed = SystemClock.elapsedRealtime() - screenOffSinceElapsedMs;
        if (elapsed >= screenOffLimitMs) {
            limitTriggered = true;
            screenCurrentlyOff = false;
            handler.removeCallbacks(timeoutRunnable);
            if (onScreenOffLimitReached != null) {
                onScreenOffLimitReached.run();
            }
        } else {
            handler.removeCallbacks(timeoutRunnable);
            handler.postDelayed(timeoutRunnable, Math.max(50L, screenOffLimitMs - elapsed));
        }
    }

    private void acquireCpuWakeLock() {
        try {
            Context app = context.getApplicationContext() != null ? context.getApplicationContext() : context;
            PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            if (cpuWakeLock == null) {
                cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TypeBridge:DictationAudio");
                cpuWakeLock.setReferenceCounted(false);
            }
            cpuWakeLock.acquire(WAKE_LOCK_LEASE_MS);
            lastWakeLockRenewMs = SystemClock.elapsedRealtime();
        } catch (Throwable ignored) {
        }
    }

    private void releaseCpuWakeLock() {
        try {
            if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
                cpuWakeLock.release();
            }
        } catch (Throwable ignored) {
        }
    }

    private void registerScreenReceiver() {
        if (screenReceiver != null || context == null) return;
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                if (intent == null || !active) return;
                String action = intent.getAction();
                if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    onScreenTurnedOff();
                } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                    onScreenTurnedOn();
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        try {
            Context target = context.getApplicationContext() != null ? context.getApplicationContext() : context;
            if (Build.VERSION.SDK_INT >= 33) {
                target.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                target.registerReceiver(receiver, filter);
            }
            screenReceiver = receiver;
        } catch (Throwable ignored) {
        }
    }

    private void unregisterScreenReceiver() {
        if (screenReceiver == null || context == null) return;
        try {
            Context target = context.getApplicationContext() != null ? context.getApplicationContext() : context;
            target.unregisterReceiver(screenReceiver);
        } catch (Throwable ignored) {
        } finally {
            screenReceiver = null;
        }
    }
}
