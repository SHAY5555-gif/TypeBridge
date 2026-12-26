package app.typebridge;

import android.graphics.Color;
import android.text.TextUtils;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** One set of live selectors, stacked at rest and compact while editing a draft. */
@android.annotation.SuppressLint("ViewConstructor")
final class DictationChoices extends LinearLayout {
    final Button language, mode, engine;
    private final BridgeUi ui;
    private final Option[] options;
    private boolean compact;
    private String engineValue = "";

    DictationChoices(BridgeUi ui) {
        super(ui.context);
        this.ui = ui;
        setLayoutDirection(LAYOUT_DIRECTION_RTL);
        options = new Option[] {
            new Option("שפת דיבור", "שפת הדיבור", "globe"),
            new Option("מצב כתיבה", "מצב כתיבה", "text"),
            new Option("מנוע תמלול", "מנוע תמלול", "layers")
        };
        language = options[0].value;
        mode = options[1].value;
        engine = options[2].value;
        for (Option option : options) addView(option);
    }

    void values(String spoken, String writingMode, String provider) {
        language.setText(spoken);
        mode.setText(writingMode);
        engineValue = provider;
        engine.setTooltipText(provider);
        engine.setText(engineLabel());
    }

    private String engineLabel() {
        if (engineValue.contains("מנועים")) return engineValue.split(" \\(")[0];
        android.content.res.Configuration config = getResources().getConfiguration();
        if (!compact && config.screenWidthDp >= 380 * config.fontScale) return engineValue;
        if (engineValue.contains("Scribe")) return compact ? "Scribe" : "Scribe v3";
        if (engineValue.contains("Gemini")) return "Gemini";
        if (engineValue.contains("Qwen")) return "Qwen";
        return "בחירה";
    }

    void style(boolean editing) {
        compact = editing;
        engine.setText(engineLabel());
        setOrientation(compact ? HORIZONTAL : VERTICAL);
        android.graphics.drawable.GradientDrawable divider = ui.surface(ui.line(), 0);
        divider.setSize(1, Math.max(1, ui.dp(.65f)));
        setDividerDrawable(divider);
        setDividerPadding(ui.dp(18));
        setShowDividers(compact ? SHOW_DIVIDER_NONE : SHOW_DIVIDER_MIDDLE);
        setBackground(compact ? null : ui.outlinedSurface(ui.card(), ui.line(), 22, .7f));
        setElevation(0);
        setPadding(0, compact ? ui.dp(2) : 0, 0, compact ? ui.dp(2) : 0);
        for (int i = 0; i < options.length; i++) options[i].style(i);
    }

    private final class Option extends LinearLayout {
        final TextView label;
        final Button value;
        final String icon;

        Option(String name, String description, String icon) {
            super(ui.context);
            this.icon = icon;
            setGravity(Gravity.CENTER_VERTICAL);
            label = ui.text(name, 15, ui.ink());
            label.setTypeface(ui.medium);
            label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            setLayoutDirection(LAYOUT_DIRECTION_LTR);
            label.setLayoutDirection(LAYOUT_DIRECTION_RTL);
            label.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            value = ui.button("", null, false);
            value.setContentDescription(description);
            value.setMaxLines(1);
            value.setHorizontallyScrolling(false);
            value.setEllipsize(TextUtils.TruncateAt.END);
            value.setMinHeight(ui.dp(46));
            value.setTextDirection(TEXT_DIRECTION_FIRST_STRONG);
            value.setCompoundDrawablePadding(ui.dp(9));
            value.setLayoutDirection(LAYOUT_DIRECTION_RTL);
            addView(value);
            addView(label, new LayoutParams(0, -2, 1));
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            setOnClickListener(v -> { if (value.isEnabled()) value.performClick(); });
        }

        void style(int index) {
            LayoutParams row = compact ? new LayoutParams(0, -1, 1) : new LayoutParams(-1, -2);
            if (compact && index == 1) row.setMargins(ui.dp(7), 0, ui.dp(7), 0);
            setLayoutParams(row);
            boolean shortScreen = getResources().getConfiguration().screenHeightDp < 740;
            setMinimumHeight(ui.dp(compact ? 48 : shortScreen ? 54 : 62));
            setPadding(ui.dp(compact ? 0 : 12), 0, ui.dp(compact ? 0 : 17), 0);
            setBackground(compact ? ui.outlinedSurface(ui.card(), ui.line(), 15, .8f)
                    : ui.touchSurface(Color.TRANSPARENT, 18));
            label.setVisibility(compact ? GONE : VISIBLE);
            label.setTextColor(ui.ink());
            ui.displayText(label, 17);
            label.setCompoundDrawablesRelative(ui.glyph(icon, ui.accent(), 21), null, null, null);
            label.setCompoundDrawablePadding(ui.dp(10));
            value.setLayoutParams(new LayoutParams(0, -2, compact ? 1 : 1.05f));
            value.setPadding(ui.dp(3), 0, ui.dp(3), 0);
            value.setCompoundDrawablePadding(ui.dp(compact ? 4 : 9));
            BridgeUi.fitLabel(value, 11, compact ? 14 : 16);
            // Let language names and translation targets wrap before truncating them.
            value.setMaxLines(index < 2 ? 2 : 1);
            value.setTypeface(compact ? ui.medium : ui.regular);
            value.setTextColor(compact ? ui.ink() : ui.muted());
            value.setGravity(Gravity.CENTER_VERTICAL | (compact ? Gravity.CENTER_HORIZONTAL : Gravity.END));
            value.setTextAlignment(compact ? TEXT_ALIGNMENT_CENTER : TEXT_ALIGNMENT_VIEW_END);
            value.setBackground(ui.touchSurface(Color.TRANSPARENT, 14));
            value.setCompoundDrawablesRelative(compact ? ui.glyph(icon, ui.accent(), 17) : null, null,
                    ui.glyph(compact ? "chevron_down" : "chevron_left", ui.muted(), 15), null);
        }
    }
}
