package app.typebridge;

import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.LayerDrawable;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;

/** Shared destinations across the main activity and the two existing full-screen dialogs. */
@android.annotation.SuppressLint({"ViewConstructor", "SetTextI18n"})
final class AppTabs extends LinearLayout {
    enum Tab { DICTATION, HISTORY, SETTINGS }
    private final BridgeUi ui;
    private final Tab selected;
    final Button home, history, settings;

    AppTabs(BridgeUi ui, Tab selected, Runnable onHome, Runnable onHistory, Runnable onSettings) {
        super(ui.context);
        this.ui = ui;
        this.selected = selected;
        setLayoutDirection(LAYOUT_DIRECTION_RTL);
        setOrientation(HORIZONTAL);
        setGravity(Gravity.CENTER_VERTICAL);
        setPadding(ui.dp(12), ui.dp(9), ui.dp(12), ui.dp(6));
        home = tab("הכתבה", onHome);
        history = tab("היסטוריה", onHistory);
        settings = tab("הגדרות", onSettings);
        style();
    }

    private Button tab(String text, Runnable onTap) {
        Button item = ui.button(text, null, false);
        item.setContentDescription(text);
        item.setPadding(0, ui.dp(2), 0, ui.dp(2));
        item.setIncludeFontPadding(false);
        item.setCompoundDrawablePadding(ui.dp(3));
        item.setMinimumHeight(ui.dp(58));
        item.setOnClickListener(v -> onTap.run());
        addView(item, new LayoutParams(0, -2, 1));
        return item;
    }

    void style() {
        android.graphics.drawable.GradientDrawable rule = ui.surface(ui.line(), 0);
        rule.setSize(-1, Math.max(1, ui.dp(.7f)));
        setForeground(rule);
        setForegroundGravity(Gravity.TOP | Gravity.FILL_HORIZONTAL);
        style(home, "waveform", Tab.DICTATION);
        style(history, "history", Tab.HISTORY);
        style(settings, "settings", Tab.SETTINGS);
    }

    private void style(Button button, String symbol, Tab tab) {
        boolean active = selected == tab;
        int tint = active ? ui.accent() : ui.hint();
        button.setSelected(active);
        button.setTextColor(tint);
        ui.displayText(button, 14);
        button.setBackground(ui.touchSurface(Color.TRANSPARENT, 20));
        LayerDrawable badge = new LayerDrawable(new Drawable[]{
                ui.surface(active ? ui.subtle() : Color.TRANSPARENT, 16),
                ui.materialIcon(symbol, tint)
        });
        badge.setLayerInset(1, ui.dp(16), ui.dp(4), ui.dp(16), ui.dp(4));
        badge.setBounds(0, 0, ui.dp(54), ui.dp(30));
        button.setCompoundDrawables(null, badge, null, null);
    }
}
