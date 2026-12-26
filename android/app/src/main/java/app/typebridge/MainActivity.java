package app.typebridge;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.ScrollView;

public final class MainActivity extends Activity {
    private VoicePanel panel;

    @Override public void onCreate(Bundle state) {
        setTheme(BridgeUi.nightForApp(this) ? R.style.TypeBridgeNight : R.style.TypeBridgeDay);
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            BridgeUi.navigationInset(view, insets);
            if (Build.VERSION.SDK_INT >= 30) {
                var safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                if (panel != null) panel.setTyping(insets.isVisible(WindowInsets.Type.ime()));
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        panel = new VoicePanel(this, false, () -> requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1), null);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(panel, new ScrollView.LayoutParams(-1, -2));
        root.addView(scroll, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        panel.handleAuthIntent(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (panel != null) panel.handleAuthIntent(intent);
    }

    @Override protected void onResume() {
        super.onResume();
        if (panel != null) panel.onHostResume();
    }

    @Override protected void onStop() { if (panel != null) panel.onHostStop(); super.onStop(); }
    @Override protected void onDestroy() { if (panel != null) panel.dispose(); super.onDestroy(); }
}
