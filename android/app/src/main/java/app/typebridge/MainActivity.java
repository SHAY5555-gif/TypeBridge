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
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(VoicePanel.BACKGROUND);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                var safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                var bar = BridgeUi.buttonBarClearance(this);
                view.setPadding(Math.max(safe.left, 2 * bar.left), safe.top, Math.max(safe.right, 2 * bar.right),
                        Math.max(safe.bottom, 2 * bar.bottom));
                if (panel != null) panel.setTyping(insets.isVisible(WindowInsets.Type.ime()));
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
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
