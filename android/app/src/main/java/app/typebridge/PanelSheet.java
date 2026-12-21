package app.typebridge;

import android.app.Dialog;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.LinearLayout.LayoutParams;
import android.widget.ScrollView;
import android.widget.TextView;

/** Common navigation, insets and typography for the full-screen detail panels. */
class PanelSheet extends Dialog {
    final BridgeUi ui;
    final LinearLayout frame, heading;
    final ScrollView scroll;
    final TextView title;

    PanelSheet(BridgeUi ui, String name, String closing) {
        super(ui.context, ui.dark ? R.style.TypeBridgeNight : R.style.TypeBridgeDay);
        this.ui = ui;
        frame = ui.column();
        frame.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        frame.setBackgroundColor(ui.paper());
        frame.setFocusableInTouchMode(true);
        frame.setOnApplyWindowInsetsListener((v, bars) -> {
            BridgeUi.navigationInset(v, bars);
            v.setPadding(ui.dp(21) + bars.getSystemWindowInsetLeft(), ui.dp(15) + bars.getSystemWindowInsetTop(),
                    ui.dp(21) + bars.getSystemWindowInsetRight(), bars.getSystemWindowInsetBottom());
            return bars;
        });

        heading = ui.row();
        title = ui.text(name, 32, BridgeUi.INK);
        title.setTypeface(ui.heading);
        heading.addView(title, new LayoutParams(0, -2, 1));
        ImageButton close = ui.iconButton("close", closing);
        close.setOnClickListener(v -> dismiss());
        heading.addView(close, new LayoutParams(ui.dp(44), ui.dp(44)));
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

    @Override public void show() {
        super.show();
        if (getWindow() != null) getWindow().setLayout(-1, -1);
    }

    EditText searchField(String hint) {
        EditText search = ui.field(hint, 1);
        search.setSingleLine();
        search.setContentDescription(hint);
        search.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        search.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        search.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        search.setBackground(ui.surface(ui.dark ? 0xFF1D243C : 0xFFE8ECF6, 17));
        search.setCompoundDrawablesRelative(ui.glyph("search", ui.muted(), 20), null, null, null);
        search.setCompoundDrawablePadding(ui.dp(9));
        search.setSaveEnabled(false);
        search.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        search.setImeOptions(search.getImeOptions() | android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        return search;
    }
}
