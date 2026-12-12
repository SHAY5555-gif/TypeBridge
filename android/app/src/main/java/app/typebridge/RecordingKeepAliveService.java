package app.typebridge;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Foreground microphone service that keeps Android's audio record pipeline alive when the user
 * locks/turns off the screen or switches apps during an active dictation recording.
 */
public final class RecordingKeepAliveService extends Service {
    private static final String CHANNEL_ID = "typebridge_active_recording";
    private static final int NOTIFICATION_ID = 4102;
    private static final String ACTION_START = "app.typebridge.action.RECORDING_START";
    private static final String ACTION_STOP = "app.typebridge.action.RECORDING_STOP";
    private static int activeClients = 0;

    static synchronized void acquire(Context context) {
        activeClients++;
        if (activeClients == 1 && context != null) {
            try {
                Context app = context.getApplicationContext();
                if (app == null) app = context;
                Intent intent = new Intent(app, RecordingKeepAliveService.class).setAction(ACTION_START);
                app.startForegroundService(intent);
            } catch (Throwable ignored) {
                // Synthetic test contexts or restricted background states degrade gracefully.
            }
        }
    }

    static synchronized void release(Context context) {
        if (activeClients > 0) activeClients--;
        if (activeClients == 0 && context != null) {
            try {
                Context app = context.getApplicationContext();
                if (app == null) app = context;
                app.stopService(new Intent(app, RecordingKeepAliveService.class));
            } catch (Throwable ignored) {
            }
        }
    }

    static synchronized int activeClientCountForTest() {
        return activeClients;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            ensureChannel();
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable ignored) {
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopForegroundCompat();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void stopForegroundCompat() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {
        }
    }

    private void ensureChannel() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "הקלטה פעילה",
                NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("שומר על ההקלטה הקולית פעילה גם כשהמסך כבוי");
        channel.setSound(null, null);
        channel.enableVibration(false);
        nm.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("TypeBridge מקליט")
                .setContentText("ההקלטה ממשיכה גם כשהמסך נכבה")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setContentIntent(pi)
                .build();
    }
}
