package app.typebridge;

import android.app.AlertDialog;
import android.app.Dialog;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.CompoundButton;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.LinearLayout.LayoutParams;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.IntConsumer;
import java.util.function.Supplier;

/** Settings owns its window, colors and navigation. The editor stays mounted underneath. */
final class SettingsSheet extends Dialog {
    private final BridgeUi ui;
    final boolean dark;
    final int ink, muted, accent;
    private final int surface, line, tint, onAccent;
    private final LinearLayout frame, index;
    private final ScrollView scroll;
    private final TextView title, empty;
    private final ImageButton back, close, clear;
    private final EditText search;
    private final List<Group> groups = new ArrayList<>();
    private final List<Runnable> summaries = new ArrayList<>();
    private final ArrayDeque<Runnable> parents = new ArrayDeque<>();

    SettingsSheet(BridgeUi ui) {
        // Match the editor underneath, even when Android requests the opposite appearance.
        this(ui, Color.luminance(VoicePanel.BACKGROUND) < Color.luminance(BridgeUi.INK));
    }

    private SettingsSheet(BridgeUi ui, boolean dark) {
        super(ui.context, dark ? R.style.SettingsNight : R.style.SettingsDay);
        this.ui = ui;
        this.dark = dark;
        ink = dark ? 0xFFF3F8FF : 0xFF10243D;
        muted = dark ? 0xFFB6C9DE : 0xFF49617B;
        accent = getContext().getColor(dark ? R.color.settings_blue_night : R.color.settings_blue_day);
        onAccent = dark ? 0xFF07192D : Color.WHITE;
        surface = dark ? 0xFF101D2D : Color.WHITE;
        line = dark ? 0xFF24384E : 0xFFD5E4F3;
        tint = dark ? 0xFF133459 : 0xFFDFEFFF;
        int paper = getContext().getColor(dark ? R.color.settings_paper_night : R.color.settings_paper_day);
        frame = ui.column();
        frame.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        frame.setBackgroundColor(paper);
        frame.setFocusableInTouchMode(true);
        frame.setOnApplyWindowInsetsListener((view, bars) -> {
            view.setPadding(dp(20) + bars.getSystemWindowInsetLeft(), dp(6) + bars.getSystemWindowInsetTop(),
                    dp(20) + bars.getSystemWindowInsetRight(), bars.getSystemWindowInsetBottom());
            return bars;
        });

        LinearLayout header = ui.row();
        header.setMinimumHeight(dp(58));
        back = iconButton(R.drawable.ic_pref_arrow_back, "סגירת הגדרות", this::cancel);
        header.addView(back, new LayoutParams(dp(48), dp(48)));
        title = ui.text("הגדרות", 22, ink);
        title.setTypeface(getContext().getResources().getFont(R.font.heebo_extrabold));
        header.addView(title, new LayoutParams(0, -2, 1));
        close = iconButton(R.drawable.ic_pref_close, "סגירת הגדרות", this::dismiss);
        close.setVisibility(View.GONE);
        header.addView(close, new LayoutParams(dp(48), dp(48)));
        frame.addView(header);
        scroll = new ScrollView(getContext());
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setClipToPadding(false);
        scroll.setPadding(0, dp(16), 0, dp(24));
        frame.addView(scroll, new LayoutParams(-1, 0, 1));
        index = ui.column();
        index.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        scroll.addView(index);

        LinearLayout filter = ui.row();
        filter.setBackground(ui.outlinedSurface(surface, line, 18, 1));
        search = field("חיפוש בהגדרות", 1);
        search.setBackground(null);
        search.setSingleLine(true);
        search.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        search.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        search.setCompoundDrawablesRelative(icon(R.drawable.ic_pref_search, accent, 21), null, null, null);
        search.setCompoundDrawablePadding(dp(9));
        search.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_SEARCH) return false;
            hideInput();
            return true;
        });
        filter.addView(search, new LayoutParams(0, -2, 1));
        clear = iconButton(R.drawable.ic_pref_close, "ניקוי חיפוש", () -> search.setText(""));
        clear.setVisibility(View.GONE);
        filter.addView(clear, new LayoutParams(dp(48), dp(48)));
        index.addView(filter);
        empty = ui.text("לא נמצאו הגדרות מתאימות", 16, muted);
        empty.setGravity(Gravity.CENTER);
        empty.setVisibility(View.GONE);
        index.addView(empty, spaced(24));
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) { filter(s.toString()); }
        });

        setContentView(frame);
        setCanceledOnTouchOutside(false);
        Window window = getWindow();
        window.setLayout(-1, -1);
        window.setStatusBarColor(paper);
        window.setNavigationBarColor(paper);
        window.getDecorView().setSystemUiVisibility(dark ? 0 :
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
    }

    @Override public void show() {
        TextView version = ui.text("TypeBridge " + BuildConfig.VERSION_NAME, 12, muted);
        version.setGravity(Gravity.CENTER);
        index.addView(version, spaced(22));
        super.show();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        // The original language and mode pickers commit before this window gets focus back.
        if (focused) refreshSummaries();
    }

    private void refreshSummaries() {
        for (Runnable refresh : summaries) refresh.run();
    }

    private void hideInput() {
        getContext().getSystemService(InputMethodManager.class).hideSoftInputFromWindow(frame.getWindowToken(), 0);
        frame.requestFocus();
    }

    @Override public void cancel() {
        if (parents.isEmpty()) super.cancel();
        else parents.pop().run();
    }

    void open(String name, LinearLayout page) {
        View previous = scroll.getChildAt(0);
        String heading = title.getText().toString();
        int offset = scroll.getScrollY();
        parents.push(() -> display(heading, previous, offset));
        display(name, page, 0);
        if (previous != index) back.setContentDescription("חזרה אל " + heading);
    }

    private void display(String heading, View page, int offset) {
        hideInput();
        title.setText(heading);
        title.setTextSize(page == index ? 22 : 20);
        back.setContentDescription(page == index ? "סגירת הגדרות" : "חזרה להגדרות");
        close.setVisibility(page == index ? View.GONE : View.VISIBLE);
        scroll.removeAllViews();
        scroll.addView(page);
        refreshSummaries();
        if (Build.VERSION.SDK_INT >= 28) scroll.setAccessibilityPaneTitle(heading);
        scroll.post(() -> {
            if (page.getParent() == scroll) scroll.scrollTo(0, offset);
        });
    }

    // Search static titles and aliases only, never account, connection or dictionary contents.
    private void filter(String text) {
        String query = text.trim().toLowerCase(Locale.ROOT);
        clear.setVisibility(text.isEmpty() ? View.GONE : View.VISIBLE);
        boolean found = false;
        for (Group group : groups) {
            boolean visible = false;
            for (int i = 0; i < group.card.getChildCount(); i++) {
                View item = group.card.getChildAt(i);
                boolean matches = ((String) item.getTag()).contains(query);
                item.setVisibility(matches ? View.VISIBLE : View.GONE);
                visible |= matches;
            }
            group.root.setVisibility(visible ? View.VISIBLE : View.GONE);
            found |= visible;
        }
        empty.setVisibility(found ? View.GONE : View.VISIBLE);
        scroll.scrollTo(0, 0);
    }

    private final class Group {
        final LinearLayout root = ui.column();
        final LinearLayout card = card();
    }

    void group(String name) {
        Group group = new Group();
        groups.add(group);
        section(group.root, name);
        group.root.addView(group.card);
        index.addView(group.root);
    }

    void link(String name, int icon, Supplier<String> summary, String aliases, Runnable action) {
        View row = option(groups.get(groups.size() - 1).card, name, icon, summary, action);
        row.setTag((name + " " + aliases).toLowerCase(Locale.ROOT));
    }

    LinearLayout page(String name, int icon, Supplier<String> summary, String aliases) {
        LinearLayout page = ui.column();
        page.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        link(name, icon, summary, aliases, () -> open(name, page));
        return page;
    }

    View option(LinearLayout card, String name, int icon, Supplier<String> summary, Runnable action) {
        return row(card, name, icon, summary, null, action);
    }

    void model(LinearLayout card, String name, int icon, String value, Runnable action) {
        // Catalog rows are rebuilt after a fetch. Do not retain them in the list of live summaries.
        row(card, name, icon, null, value, action);
    }

    private View row(LinearLayout card, String name, int icon, Supplier<String> summary,
                     String value, Runnable action) {
        LinearLayout row = ui.row();
        row.setMinimumHeight(dp(64));
        row.setPadding(dp(14), dp(10), dp(14), dp(10));
        row.setContentDescription(name);
        if (action != null) {
            row.setBackground(touch(Color.TRANSPARENT, 18));
            row.setOnClickListener(v -> action.run());
        } else row.setEnabled(false);
        row.addView(image(icon, accent, 22));
        LinearLayout labels = ui.column();
        labels.setPaddingRelative(dp(12), 0, dp(6), 0);
        TextView label = ui.text(name, 16, ink);
        label.setTypeface(ui.medium);
        labels.addView(label);
        TextView detail = ui.text("", 14, muted);
        Runnable update = () -> {
            String text = summary == null ? value : summary.get();
            detail.setText(text);
            if (Build.VERSION.SDK_INT >= 30) row.setStateDescription(text);
        };
        update.run();
        if (summary != null) summaries.add(update);
        // The page is detached and reattached on Back. Keep the start edge stable for both scripts.
        detail.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        detail.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        detail.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        detail.setPadding(0, dp(2), 0, 0);
        labels.addView(detail);
        row.addView(labels, new LayoutParams(0, -2, 1));
        if (action != null) row.addView(image(R.drawable.ic_pref_chevron_left, muted, 17));
        card.addView(row);
        return row;
    }

    void chooseModelOption(String name, int icon, String[] labels, int selected, IntConsumer choose) {
        TextView heading = ui.text(name, 18, ink);
        heading.setTypeface(ui.medium);
        heading.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        heading.setCompoundDrawablesRelative(icon(icon, accent, 22), null, null, null);
        heading.setCompoundDrawablePadding(dp(12));
        heading.setPadding(dp(20), dp(22), dp(20), dp(12));
        AlertDialog picker = new AlertDialog.Builder(getContext())
                .setCustomTitle(heading)
                .setSingleChoiceItems(labels, selected, (dialog, which) -> {
                    dialog.dismiss();
                    choose.accept(which);
                })
                .setNegativeButton("ביטול", null)
                .create();
        Window window = picker.getWindow();
        window.getDecorView().setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        window.setBackgroundDrawable(new InsetDrawable(ui.surface(surface, 24), dp(12)));
        picker.show();
    }

    LinearLayout card() {
        LinearLayout card = ui.column();
        card.setBackground(ui.outlinedSurface(surface, line, 22, 1));
        GradientDrawable divider = ui.surface(line, 0);
        divider.setSize(-1, dp(1));
        card.setDividerDrawable(divider);
        card.setDividerPadding(dp(16));
        card.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        return card;
    }

    void section(LinearLayout page, String name) {
        TextView heading = ui.text(name, 15, accent);
        heading.setTypeface(ui.medium);
        heading.setPadding(dp(5), dp(22), dp(5), dp(10));
        if (Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        page.addView(heading);
    }

    TextView note(LinearLayout page, String body) {
        TextView text = ui.text(body, 14, muted);
        text.setPadding(dp(4), 0, dp(4), 0);
        page.addView(text, spaced(12));
        return text;
    }

    void illustration(LinearLayout page, int drawable, String name, String body) {
        LinearLayout banner = ui.row();
        banner.setPadding(dp(16), dp(14), dp(12), dp(14));
        banner.setBackground(ui.surface(tint, 22));
        LinearLayout labels = ui.column();
        TextView heading = ui.text(name, 17, ink);
        heading.setTypeface(ui.medium);
        labels.addView(heading);
        labels.addView(ui.text(body, 14, muted), spaced(5));
        banner.addView(labels, new LayoutParams(0, -2, 1));
        ImageView image = new ImageView(getContext());
        image.setImageResource(drawable);
        banner.addView(image, new LayoutParams(dp(94), dp(94)));
        LayoutParams params = new LayoutParams(-1, -2);
        params.bottomMargin = dp(16);
        page.addView(banner, params);
    }

    EditText field(String hint, int lines) {
        EditText input = new EditText(getContext());
        input.setHint(hint);
        input.setTextSize(16);
        input.setTypeface(ui.regular);
        input.setTextColor(ink);
        input.setHintTextColor(muted);
        input.setMinLines(lines);
        input.setMinHeight(dp(52));
        input.setGravity(Gravity.START | (lines == 1 ? Gravity.CENTER_VERTICAL : Gravity.TOP));
        input.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        input.setPadding(dp(14), dp(11), dp(14), dp(11));
        input.setBackground(ui.outlinedSurface(surface, line, 16, 1));
        return input;
    }

    void styleChoice(CompoundButton choice, int icon) {
        choice.setTextSize(15);
        choice.setTypeface(ui.medium);
        choice.setTextColor(ink);
        choice.setMinHeight(dp(62));
        choice.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        choice.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        choice.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        choice.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        choice.setPadding(dp(14), dp(12), dp(14), dp(12));
        choice.setBackground(touch(Color.TRANSPARENT, 18));
        choice.setCompoundDrawablePadding(dp(10));
        int[][] states = {{android.R.attr.state_checked}, {}};
        if (choice instanceof Switch toggle) {
            toggle.setSwitchPadding(dp(10));
            toggle.setThumbTintList(new ColorStateList(states, new int[]{accent, muted}));
            toggle.setTrackTintList(new ColorStateList(states, new int[]{dark ? 0xFF245786 : 0xFFA6D3FF, line}));
            toggle.setCompoundDrawablesRelative(icon(icon, accent, 22), null, null, null);
        } else {
            // Keep the native checkable target, with the indicator on the same edge as the switches.
            choice.setButtonDrawable(null);
            LayerDrawable selected = new LayerDrawable(new Drawable[]{
                    ui.surface(accent, 11), icon(R.drawable.ic_pref_check, onAccent, 16)});
            selected.setLayerInset(1, dp(3), dp(3), dp(3), dp(3));
            StateListDrawable mark = new StateListDrawable();
            mark.addState(states[0], selected);
            mark.addState(states[1], ui.outlinedSurface(Color.TRANSPARENT, muted, 11, 1.3f));
            mark.setBounds(0, 0, dp(22), dp(22));
            choice.setCompoundDrawablesRelative(icon(icon, accent, 22), null, mark, null);
        }
    }

    Button action(LinearLayout page, String name, int icon, boolean primary, Runnable action) {
        Button button = new Button(getContext());
        button.setAllCaps(false);
        button.setText(name);
        button.setTypeface(ui.medium);
        button.setTextSize(15);
        button.setTextColor(primary ? onAccent : ink);
        button.setGravity(Gravity.CENTER_VERTICAL | (primary ? Gravity.CENTER_HORIZONTAL : Gravity.START));
        button.setMinHeight(dp(56));
        button.setPadding(dp(16), dp(11), dp(16), dp(11));
        button.setStateListAnimator(null);
        button.setBackground(touch(primary ? accent : surface, 17));
        button.setCompoundDrawablesRelative(icon(icon, primary ? onAccent : accent, 22), null, null, null);
        button.setCompoundDrawablePadding(dp(12));
        if (action != null) button.setOnClickListener(v -> action.run());
        page.addView(button, spaced(9));
        return button;
    }

    LayoutParams spaced(int top) {
        LayoutParams p = new LayoutParams(-1, -2);
        p.topMargin = dp(top);
        return p;
    }

    private ImageButton iconButton(int drawable, String name, Runnable action) {
        ImageButton button = new ImageButton(getContext());
        button.setImageDrawable(icon(drawable, ink, 24));
        button.setContentDescription(name);
        button.setBackground(touch(Color.TRANSPARENT, 24));
        button.setOnClickListener(v -> action.run());
        return button;
    }

    private ImageView image(int drawable, int color, int size) {
        ImageView image = new ImageView(getContext());
        image.setImageDrawable(icon(drawable, color, size));
        image.setLayoutParams(new LayoutParams(dp(size), dp(size)));
        return image;
    }

    private Drawable icon(int resource, int color, int size) {
        Drawable icon = getContext().getDrawable(resource).mutate();
        icon.setTint(color);
        icon.setBounds(0, 0, dp(size), dp(size));
        return icon;
    }

    private Drawable touch(int color, int radius) {
        int ripple = dark ? 0x33FFFFFF : (accent & 0x00FFFFFF) | 0x22000000;
        return new RippleDrawable(ColorStateList.valueOf(ripple),
                ui.surface(color, radius), ui.surface(Color.BLACK, radius));
    }

    private int dp(int size) { return ui.dp(size); }
}
