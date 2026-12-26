package app.typebridge;

import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.LinearLayout.LayoutParams;
import android.widget.TextView;

/** Preview the current draft and its source without mutating either when the sheet closes. */
final class ReviewSheet extends PanelSheet {
    private final LinearLayout body;

    ReviewSheet(BridgeUi ui, String current, String original, boolean polished, String notes,
                Runnable copy, Runnable undo, Runnable translate, Runnable start) {
        super(ui, "פרטי התמלול", "סגירת פרטים");
        body = ui.column();
        scroll.addView(body);
        if (!current.trim().isEmpty()) {
            LinearLayout card = card();
            LinearLayout row = ui.row();
            TextView label = ui.text(polished ? "אחרי ליטוש" : "הטיוטה שלך", 18, BridgeUi.ACCENT);
            label.setTypeface(ui.heading);
            label.setCompoundDrawablesRelative(ui.glyph(polished ? "spark" : "edit", ui.accent(), 21), null, null, null);
            label.setCompoundDrawablePadding(ui.dp(8));
            row.addView(label, new LayoutParams(0, -2, 1));
            ImageButton copyButton = ui.iconButton("copy", "העתקת הטקסט");
            copyButton.setOnClickListener(v -> copy.run());
            row.addView(copyButton, new LayoutParams(ui.dp(44), ui.dp(44)));
            card.addView(row);
            content(card, current);
            LinearLayout footer = ui.row();
            footer.setPadding(0, ui.dp(9), 0, 0);
            if (undo != null) footer.addView(action("ביטול הליטוש", "undo", undo));
            TextView words = ui.text(current.trim().split("\\s+").length + " מילים", 13, BridgeUi.MUTED);
            words.setGravity(Gravity.END);
            footer.addView(words, new LayoutParams(0, -2, 1));
            card.addView(footer);
        }
        TextView source = ui.text("התמלול המקורי", 15, BridgeUi.MUTED);
        source.setTypeface(ui.medium);
        source.setPadding(ui.dp(8), ui.dp(12), ui.dp(8), ui.dp(12));
        body.addView(source);
        LinearLayout card = card();
        content(card, original.isEmpty() ? "הטקסט הוזן ידנית." : original);
        if (!notes.isEmpty()) {
            TextView info = ui.text(notes, 14, BridgeUi.MUTED);
            info.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
            info.setPadding(0, ui.dp(12), 0, 0);
            card.addView(info);
        }
        LinearLayout more = ui.row();
        more.addView(action("תרגום הטיוטה", "translate", translate), new LayoutParams(0, -2, 1));
        LayoutParams second = new LayoutParams(0, -2, 1);
        second.setMarginStart(ui.dp(9));
        more.addView(action("תמלול חדש", "plus", start), second);
        body.addView(more);
        Button done = ui.button("חזרה לטיוטה", "edit", true);
        done.setTextSize(17);
        done.setOnClickListener(v -> dismiss());
        LayoutParams params = new LayoutParams(-1, ui.dp(58));
        params.setMargins(0, ui.dp(8), 0, ui.dp(18));
        frame.addView(done, params);
    }

    private Button action(String name, String icon, Runnable run) {
        Button button = ui.button(name, icon, false);
        button.setMinimumHeight(ui.dp(48));
        button.setOnClickListener(v -> { dismiss(); run.run(); });
        return button;
    }

    private void content(LinearLayout parent, String value) {
        TextView text = ui.text(value, 18, BridgeUi.INK);
        text.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        text.setTextIsSelectable(true);
        text.setLineSpacing(ui.dp(6), 1);
        text.setPadding(0, ui.dp(8), 0, ui.dp(8));
        parent.addView(text);
    }

    private LinearLayout card() {
        LinearLayout card = ui.column();
        card.setBackground(ui.outlinedSurface(ui.card(), ui.line(), 22, .65f));
        card.setPadding(ui.dp(20), ui.dp(15), ui.dp(20), ui.dp(15));
        LayoutParams layout = new LayoutParams(-1, -2);
        layout.bottomMargin = ui.dp(16);
        body.addView(card, layout);
        return card;
    }
}
