package app.typebridge;

import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.LinearLayout.LayoutParams;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.Supplier;

/** The search index contains only setting labels. User text and credentials stay in the controls. */
final class SettingsSheet extends PanelSheet {
    private final LinearLayout home;
    private final TextView empty;
    private final ImageButton back;
    private final EditText search;
    private final List<Group> groups = new ArrayList<>();
    private boolean inside;
    private int previousScroll;

    SettingsSheet(BridgeUi ui) {
        super(ui, "הגדרות", "סגירת הגדרות");
        back = ui.iconButton("back", "חזרה להגדרות");
        back.setOnClickListener(v -> showIndex());
        back.setVisibility(View.GONE);
        heading.addView(back, 0, new LayoutParams(ui.dp(44), ui.dp(44)));
        home = ui.column();
        home.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        search = searchField("חיפוש בהגדרות");
        home.addView(search, new LayoutParams(-1, ui.dp(50)));
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) { filter(); }
        });
        empty = ui.text("לא נמצאו הגדרות מתאימות", 16, BridgeUi.MUTED);
        empty.setPadding(0, ui.dp(24), 0, 0);
        empty.setVisibility(View.GONE);
        home.addView(empty);
        scroll.addView(home);
    }

    // Let the platform handle both button and predictive back navigation.
    // Explicit close uses dismiss() and always leaves the entire settings flow.
    @Override public void cancel() {
        if (inside) showIndex();
        else super.cancel();
    }

    private void showIndex() {
        swap(home);
        inside = false;
        back.setVisibility(View.GONE);
        title.setText("הגדרות");
        title.setTextSize(32);
        if (Build.VERSION.SDK_INT >= 28) scroll.setAccessibilityPaneTitle(title.getText());
        title.setPadding(0, 0, 0, 0);
        filter();
        scroll.post(() -> scroll.scrollTo(0, previousScroll));
    }

    private void swap(LinearLayout page) {
        InputMethodManager im = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
        im.hideSoftInputFromWindow(scroll.getWindowToken(), 0);
        View parent = (View) scroll.getParent();
        parent.requestFocus();
        scroll.removeAllViews();
        scroll.addView(page);
    }

    private void open(String name, LinearLayout page) {
        previousScroll = scroll.getScrollY();
        inside = true;
        title.setText(name);
        title.setTextSize(23);
        title.setPaddingRelative(ui.dp(10), 0, 0, 0);
        back.setVisibility(View.VISIBLE);
        swap(page);
        scroll.scrollTo(0, 0);
        if (Build.VERSION.SDK_INT >= 28) scroll.setAccessibilityPaneTitle(name);
    }

    private void filter() {
        String query = search.getText().toString().trim().toLowerCase(Locale.ROOT);
        boolean any = false;
        for (Group group : groups) {
            boolean showGroup = false;
            for (Entry entry : group.entries) {
                entry.detail.setText(entry.summary.get());
                if (Build.VERSION.SDK_INT >= 30) entry.row.setStateDescription(entry.detail.getText());
                boolean visible = entry.keywords.contains(query);
                entry.row.setVisibility(visible ? View.VISIBLE : View.GONE);
                showGroup |= visible;
            }
            group.root.setVisibility(showGroup ? View.VISIBLE : View.GONE);
            any |= showGroup;
        }
        empty.setVisibility(any ? View.GONE : View.VISIBLE);
    }

    @Override public void show() {
        TextView version = ui.text("TypeBridge " + BuildConfig.VERSION_NAME, 12, BridgeUi.MUTED);
        version.setGravity(Gravity.CENTER);
        version.setPadding(0, ui.dp(24), 0, 0);
        home.addView(version);
        filter();
        super.show();
    }

    void group(String text) {
        Group group = new Group(ui.column(), ui.column());
        groups.add(group);
        TextView name = ui.text(text, 14, BridgeUi.MUTED);
        name.setPadding(ui.dp(5), ui.dp(22), ui.dp(5), ui.dp(10));
        name.setTypeface(ui.medium);
        group.root.addView(name);
        group.card.setBackground(ui.outlinedSurface(ui.card(), ui.line(), 21, .65f));
        GradientDrawable divider = ui.surface(ui.line(), 0);
        divider.setSize(1, Math.max(1, ui.dp(.65f)));
        group.card.setDividerDrawable(divider);
        group.card.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        group.card.setDividerPadding(ui.dp(17));
        group.root.addView(group.card);
        home.addView(group.root);
    }

    LinearLayout page(String name, String icon, Supplier<String> summary, String terms) {
        LinearLayout page = ui.column();
        link(name, icon, summary, terms, () -> open(name, page));
        return page;
    }

    void link(String name, String icon, Supplier<String> summary, String terms, Runnable onClick) {
        Group group = groups.get(groups.size() - 1);
        LinearLayout row = ui.row();
        row.setMinimumHeight(ui.dp(63));
        row.setPadding(ui.dp(14), ui.dp(9), ui.dp(14), ui.dp(9));
        row.setBackground(ui.touchSurface(Color.TRANSPARENT, 18));
        row.setContentDescription(name);
        row.setOnClickListener(v -> onClick.run());
        int color = switch (icon) {
            case "layers", "keyboard" -> ui.dark ? 0xFFC8ACFF : 0xFF713BDE;
            case "history", "mic" -> ui.dark ? 0xFFFFA6BE : 0xFFCC2858;
            case "book", "key" -> ui.dark ? 0xFFFFC393 : 0xFFB45113;
            case "translate", "cloud" -> ui.dark ? 0xFFA4C8FF : 0xFF155BC5;
            default -> ui.accent();
        };
        ImageView badge = new ImageView(ui.context);
        badge.setImageDrawable(ui.materialIcon(icon, color));
        badge.setPadding(ui.dp(7), ui.dp(7), ui.dp(7), ui.dp(7));
        badge.setBackground(ui.surface(BridgeUi.blend(ui.card(), color, ui.dark ? .15f : .10f), 12));
        row.addView(badge, new LayoutParams(ui.dp(36), ui.dp(36)));
        LinearLayout labels = ui.column();
        labels.setPaddingRelative(ui.dp(12), 0, ui.dp(7), 0);
        TextView label = ui.text(name, 16, BridgeUi.INK);
        label.setTypeface(ui.medium);
        labels.addView(label);
        TextView sub = ui.text("", 13, BridgeUi.MUTED);
        sub.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        sub.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        sub.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        sub.setMaxLines(1);
        sub.setEllipsize(android.text.TextUtils.TruncateAt.END);
        labels.addView(sub);
        row.addView(labels, new LayoutParams(0, -2, 1));
        ImageView arrow = new ImageView(ui.context);
        arrow.setImageDrawable(ui.materialIcon("chevron_left", ui.muted()));
        row.addView(arrow, new LayoutParams(ui.dp(17), ui.dp(17)));
        String words = (name + " " + terms).toLowerCase(Locale.ROOT);
        group.entries.add(new Entry(row, sub, summary, words));
        group.card.addView(row);
    }

    void illustration(LinearLayout page, int drawable, String heading, String subtitle) {
        LinearLayout block = ui.row();
        block.setBackground(ui.surface(ui.subtle(), 23));
        block.setPadding(ui.dp(18), ui.dp(15), ui.dp(12), ui.dp(15));
        LinearLayout labels = ui.column();
        TextView lead = ui.text(heading, 18, BridgeUi.INK);
        lead.setTypeface(ui.heading);
        labels.addView(lead);
        TextView sub = ui.text(subtitle, 14, BridgeUi.MUTED);
        sub.setPadding(0, ui.dp(5), 0, 0);
        labels.addView(sub);
        block.addView(labels, new LayoutParams(0, -2, 1));
        ImageView image = new ImageView(ui.context);
        image.setImageResource(drawable);
        block.addView(image, new LayoutParams(ui.dp(112), ui.dp(112)));
        LayoutParams layout = new LayoutParams(-1, -2);
        layout.bottomMargin = ui.dp(18);
        page.addView(block, layout);
    }

    Button action(LinearLayout page, String name, String icon, Runnable run) {
        Button button = ui.button(name, icon, false);
        button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        button.setBackground(ui.touchSurface(ui.card(), 16));
        button.setMinimumHeight(ui.dp(56));
        button.setOnClickListener(v -> run.run());
        LayoutParams params = new LayoutParams(-1, -2);
        params.bottomMargin = ui.dp(7);
        page.addView(button, params);
        return button;
    }

    private static final class Group {
        final LinearLayout root, card;
        final List<Entry> entries = new ArrayList<>();
        Group(LinearLayout root, LinearLayout card) { this.root = root; this.card = card; }
    }

    private static final class Entry {
        final LinearLayout row;
        final TextView detail;
        final Supplier<String> summary;
        final String keywords;
        Entry(LinearLayout row, TextView detail, Supplier<String> summary, String keywords) {
            this.row = row;
            this.detail = detail;
            this.summary = summary;
            this.keywords = keywords;
        }
    }
}
