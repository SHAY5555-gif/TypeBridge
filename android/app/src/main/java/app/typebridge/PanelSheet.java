package app.typebridge;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.LinearLayout.LayoutParams;
import android.widget.RadioButton;
import android.widget.ScrollView;
import android.widget.TextView;

/** Common navigation, insets and typography for the full-screen detail panels. */
class PanelSheet extends Dialog {
    final BridgeUi ui;
    final LinearLayout frame, heading;
    final ScrollView scroll;
    final TextView title;
    final ImageButton close;
    AppTabs tabs;

    PanelSheet(BridgeUi ui, String name, String closing) {
        super(ui.context, ui.dark ? R.style.TypeBridgeNight : R.style.TypeBridgeDay);
        this.ui = ui;
        frame = ui.column();
        frame.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        frame.setBackgroundColor(ui.paper());
        frame.setFocusableInTouchMode(true);
        frame.setOnApplyWindowInsetsListener((v, bars) -> {
            BridgeUi.navigationInset(v, bars);
            v.setPadding(ui.dp(20) + bars.getSystemWindowInsetLeft(), ui.dp(8) + bars.getSystemWindowInsetTop(),
                    ui.dp(20) + bars.getSystemWindowInsetRight(), bars.getSystemWindowInsetBottom());
            return bars;
        });

        heading = ui.row();
        close = ui.iconButton("back", closing);
        close.setBackground(ui.touchSurface(android.graphics.Color.TRANSPARENT, 24));
        close.setOnClickListener(v -> dismiss());
        heading.addView(close, new LayoutParams(ui.dp(48), ui.dp(48)));
        title = ui.text(name, 24, BridgeUi.INK);
        ui.displayText(title, 26);
        title.setTypeface(ui.heading);
        title.setLetterSpacing(-.02f);
        heading.addView(title, new LayoutParams(0, -2, 1));
        heading.setMinimumHeight(ui.dp(58));

        frame.addView(heading, new LayoutParams(-1, -2));

        scroll = new ScrollView(ui.context);
        scroll.setClipToPadding(false);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setPadding(0, ui.dp(16), 0, ui.dp(25));
        frame.addView(scroll, new LayoutParams(-1, 0, 1));
        setContentView(frame);
        Window window = getWindow();
        if (window != null) {
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                    | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
            ui.window(window, ui.dark);
        }
        setCanceledOnTouchOutside(false);
    }

    void navigation(AppTabs.Tab selected, Runnable other, Runnable home) {
        Runnable swap = () -> {
            dismiss();
            other.run();
        };
        Runnable top = this::scrollToTop;
        Runnable dictation = () -> {
            dismiss();
            home.run();
        };
        tabs = new AppTabs(ui, selected, dictation,
                selected == AppTabs.Tab.HISTORY ? top : swap,
                selected == AppTabs.Tab.SETTINGS ? top : swap);
        LayoutParams lp = new LayoutParams(-1, -2);
        lp.setMargins(-ui.dp(20), 0, -ui.dp(20), 0);
        frame.addView(tabs, lp);
    }

    @Override public void show() {
        super.show();
        if (getWindow() != null) getWindow().setLayout(-1, -1);
    }

    void scrollToTop() { scroll.smoothScrollTo(0, 0); }

    LinearLayout choiceCard() {
        LinearLayout panel = ui.column();
        panel.setBackground(ui.outlinedSurface(ui.card(), ui.line(), 21, .65f));
        GradientDrawable divider = ui.surface(ui.line(), 0);
        divider.setSize(1, Math.max(1, ui.dp(.65f)));
        panel.setDividerDrawable(divider);
        panel.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        panel.setDividerPadding(ui.dp(17));
        return panel;
    }

    Drawable badge(String icon) {
        return layered(ui.surface(ui.subtle(), 12), ui.materialIcon(icon, ui.accent()), 36, 7);
    }

    private Drawable layered(Drawable base, Drawable icon, int size, int padding) {
        LayerDrawable drawable = new LayerDrawable(new Drawable[]{base, icon});
        int p = ui.dp(padding);
        drawable.setLayerInset(1, p, p, p, p);
        drawable.setBounds(0, 0, ui.dp(size), ui.dp(size));
        return drawable;
    }

    Drawable selectionMark() {
        StateListDrawable mark = new StateListDrawable();
        mark.addState(new int[]{android.R.attr.state_checked},
                layered(ui.surface(ui.accent(), 12), ui.materialIcon("check", ui.onAccent()), 22, 4));
        mark.addState(new int[0], ui.outlinedSurface(Color.TRANSPARENT, ui.muted(), 12, 1.3f));
        mark.setBounds(0, 0, ui.dp(22), ui.dp(22));
        return mark;
    }

    // Keep each choice a single, checkable Android control, including its description.
    void option(LinearLayout card, String name, String description, String icon, boolean selected, Runnable action) {
        RadioButton item = new RadioButton(ui.context);
        item.setButtonDrawable(null);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        item.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        item.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        item.setTypeface(ui.medium);
        item.setTextSize(16);
        item.setTextColor(ui.ink());
        item.setChecked(selected);
        item.setBackground(ui.touchSurface(Color.TRANSPARENT, 20));
        item.setMinHeight(ui.dp(description.isEmpty() ? 64 : 82));
        item.setCompoundDrawablesRelative(icon == null ? null : badge(icon), null, selectionMark(), null);
        item.setCompoundDrawablePadding(ui.dp(13));
        item.setPadding(ui.dp(16), ui.dp(12), ui.dp(16), ui.dp(12));
        if (description.isEmpty()) item.setText(name);
        else {
            SpannableString lines = new SpannableString(name + "\n" + description);
            int start = name.length() + 1;
            lines.setSpan(new ForegroundColorSpan(ui.muted()), start, lines.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            lines.setSpan(new RelativeSizeSpan(.83f), start, lines.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            item.setText(lines);
            item.setContentDescription(name);
            if (android.os.Build.VERSION.SDK_INT >= 30) item.setStateDescription(description);
        }
        item.setOnClickListener(v -> {
            dismiss();
            action.run();
        });
        card.addView(item, new LayoutParams(-1, -2));
    }

    EditText searchField(String hint) {
        EditText search = ui.field(hint, 1);
        search.setSingleLine();
        search.setContentDescription(hint);
        search.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        search.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        search.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        search.setBackground(ui.outlinedSurface(ui.card(), ui.line(), 17, .8f));
        search.setCompoundDrawablesRelative(ui.glyph("search", ui.muted(), 20), null, null, null);
        search.setCompoundDrawablePadding(ui.dp(9));
        search.setSaveEnabled(false);
        search.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        search.setImeOptions(search.getImeOptions() | android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        return search;
    }
}
