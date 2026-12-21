package app.typebridge;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.View;
import android.widget.*;
import com.journeyapps.barcodescanner.*;
import org.json.JSONObject;

public final class PairActivity extends Activity {
    private DecoratedBarcodeView scanner;
    private TextView status;
    private boolean consumed;

    @Override public void onCreate(Bundle state) {
        setTheme(BridgeUi.nightForApp(this) ? R.style.TypeBridgeNight : R.style.TypeBridgeDay);
        super.onCreate(state);
        if (BridgeClient.PRIVATE_PREVIEW) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        BridgeUi ui = new BridgeUi(this);
        LinearLayout content = ui.column();
        ui.window(getWindow(), ui.dark);
        content.setOnApplyWindowInsetsListener((v, insets) -> {
            BridgeUi.navigationInset(v, insets);
            v.setPadding(ui.dp(22) + insets.getSystemWindowInsetLeft(), ui.dp(22) + insets.getSystemWindowInsetTop(),
                    ui.dp(22) + insets.getSystemWindowInsetRight(), ui.dp(20) + insets.getSystemWindowInsetBottom());
            return insets;
        });
        content.setBackgroundColor(ui.paper());
        content.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        TextView title = ui.text(BridgeClient.PRIVATE_PREVIEW ? "TypeBridge Preview" : "חיבור למחשב אורח", 26, BridgeUi.INK);
        title.setTypeface(ui.heading);
        title.setCompoundDrawablesRelative(ui.glyph("qr", ui.accent(), 26), null, null, null);
        title.setCompoundDrawablePadding(ui.dp(10));
        content.addView(title);
        status = ui.text(BridgeClient.PRIVATE_PREVIEW ? "סרקו את קוד החיבור הפרטי של גרסת הבדיקה."
                : "סרקו קוד QR כדי לחבר את הטלפון למחשב אחר. לחיבור אוטומטי למחשבים שלכם מספיק להתחבר לאותו חשבון Google.", 15, BridgeUi.MUTED);
        status.setPadding(0, ui.dp(12), 0, ui.dp(18));
        content.addView(status);
        scanner = new DecoratedBarcodeView(this);
        scanner.setStatusText("");
        content.addView(scanner, new LinearLayout.LayoutParams(-1, 0, 1));
        scanner.getViewFinder().setLaserVisibility(false);
        Button cancel = ui.button("חזרה", null, false);
        cancel.setOnClickListener(v -> finish());
        content.addView(cancel);
        setContentView(content);
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 2);
        }
        scanner.decodeContinuous(new BarcodeCallback() {
            public void barcodeResult(BarcodeResult result) {
                if (!consumed) accept(result.getText());
            }
        });
    }

    private void accept(String raw) {
        if (BridgeClient.PRIVATE_PREVIEW && raw != null && raw.startsWith("tbp1.")) {
            consumed = true;
            scanner.pause();
            status.setText("בודק את קוד החיבור…");
            new Thread(() -> {
                try {
                    new BridgeClient(this).connectPreview(raw);
                    runOnUiThread(() -> { Toast.makeText(this, "גרסת הבדיקה מחוברת", Toast.LENGTH_SHORT).show(); finish(); });
                } catch (Exception e) {
                    runOnUiThread(() -> {
                        status.setText("החיבור נכשל. בדקו את הרשת ואת תוקף הקוד.");
                        consumed = false;
                        if (!isFinishing() && !isDestroyed() && hasWindowFocus()) scanner.resume();
                    });
                }
            }, "TypeBridge-preview").start();
            return;
        }
        if (RemoteCrypto.isCloudQr(raw)) {
            final RemoteCrypto.CloudQrInvite invite;
            try { invite = RemoteCrypto.parseCloudQr(raw); }
            catch (Exception e) { status.setText(e.getMessage()); return; }
            consumed = true;
            scanner.pause();
            final String[] ttlValues = {"3h", "24h", "permanent"};
            final String[] ttlLabels = {"3 שעות (ברירת מחדל)", "24 שעות", "חיבור קבוע"};
            int initialIdx = "permanent".equals(invite.defaultTtl) ? 2 : ("24h".equals(invite.defaultTtl) ? 1 : 0);
            final int[] chosen = {initialIdx};
            new AlertDialog.Builder(this)
                    .setTitle("חיבור אל " + invite.hostName)
                    .setSingleChoiceItems(ttlLabels, initialIdx, (d, which) -> chosen[0] = which)
                    .setPositiveButton("חיבור", (d, w) -> {
                        String ttl = ttlValues[chosen[0]];
                        status.setText("מחבר למחשב אורח…");
                        new Thread(() -> {
                            try {
                                new BridgeClient(this).claimGuestQr(invite, ttl);
                                runOnUiThread(() -> {
                                    Toast.makeText(this, "חובר למחשב " + invite.hostName, Toast.LENGTH_LONG).show();
                                    finish();
                                });
                            } catch (Exception e) {
                                runOnUiThread(() -> {
                                    status.setText("החיבור נכשל (" + e.getMessage() + "). צרו קוד חדש ונסו שוב.");
                                    consumed = false;
                                    scanner.resume();
                                });
                            }
                        }, "TypeBridge-pair-cloud").start();
                    })
                    .setNegativeButton("ביטול", (d, w) -> { consumed = false; scanner.resume(); })
                    .setOnCancelListener(d -> { consumed = false; scanner.resume(); })
                    .show();
            return;
        }

        final JSONObject qr;
        try { qr = RemoteCrypto.validatePairing(raw); } catch (Exception e) { status.setText(e.getMessage()); return; }
        consumed = true;
        scanner.pause();
        new AlertDialog.Builder(this).setTitle("חיבור אל " + qr.optString("name", "המחשב"))
                .setMessage("המחשב יקבל את ההקלטות והטקסט שתשלחו. יש לאשר רק קוד שמוצג במחשב שלכם.")
                .setPositiveButton("חיבור", (d, w) -> {
                    status.setText("מחבר בצורה מאובטחת…");
                    new Thread(() -> {
                        try { new BridgeClient(this).pair(qr); runOnUiThread(() -> { Toast.makeText(this, "המחשב חובר בהצלחה", Toast.LENGTH_LONG).show(); finish(); }); }
                        catch (Exception e) { runOnUiThread(() -> { status.setText("החיבור לא הושלם. בדקו שהמחשב פועל וצרו קוד חדש."); consumed = false; scanner.resume(); }); }
                    }, "TypeBridge-pair").start();
                }).setNegativeButton("ביטול", (d, w) -> { consumed = false; scanner.resume(); }).setOnCancelListener(d -> { consumed = false; scanner.resume(); }).show();
    }

    @Override protected void onResume() {
        super.onResume();
        if (!consumed && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) scanner.resume();
    }

    @Override protected void onPause() { scanner.pause(); super.onPause(); }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == 2 && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) scanner.resume();
        else status.setText("יש לאפשר גישה למצלמה כדי לסרוק את הקוד.");
    }
}
