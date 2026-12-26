package app.typebridge;

import android.graphics.Color;
import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.format.DateFormat;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.LinearLayout.LayoutParams;
import android.widget.ListView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

/** A filtered view of the existing history. No derived index or search terms are persisted. */
final class HistorySheet extends PanelSheet {
    private final List<JSONObject> entries = new ArrayList<>();
    private final List<JSONObject> visible = new ArrayList<>();
    private final Consumer<JSONObject> open;
    private final ListView list;
    private final long today, yesterday;

    HistorySheet(BridgeUi ui, TranscriptHistory history, String message, Consumer<JSONObject> open) {
        super(ui, "היסטוריה", "סגירת היסטוריה");
        this.open = open;
        Calendar day = Calendar.getInstance();
        day.set(Calendar.HOUR_OF_DAY, 0);
        day.set(Calendar.MINUTE, 0);
        day.set(Calendar.SECOND, 0);
        day.set(Calendar.MILLISECOND, 0);
        today = day.getTimeInMillis();
        day.add(Calendar.DATE, -1);
        yesterday = day.getTimeInMillis();

        try {
            JSONArray items = history.entries();
            for (int i = 0; i < items.length(); i++) entries.add(items.getJSONObject(i));
        } catch (JSONException error) {
            entries.clear();
            message = "לא ניתן לפתוח את ההיסטוריה כרגע. הטיוטה שלך נשמרה.";
        }
        frame.removeView(scroll);
        EditText search = searchField("חיפוש בתמלולים");
        LayoutParams field = new LayoutParams(-1, ui.dp(50));
        field.topMargin = ui.dp(18);
        frame.addView(search, field);
        search.setVisibility(entries.isEmpty() ? View.GONE : View.VISIBLE);
        TextView empty = ui.text(entries.isEmpty() ? message : "לא נמצאו תמלולים מתאימים", 16, BridgeUi.MUTED);
        empty.setPadding(0, ui.dp(30), 0, 0);
        empty.setGravity(Gravity.CENTER_HORIZONTAL);
        frame.addView(empty, new LayoutParams(-1, 0, 1));
        list = new ListView(ui.context);
        list.setDivider(null);
        list.setSelector(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        list.setVerticalScrollBarEnabled(false);
        list.setPadding(0, ui.dp(8), 0, ui.dp(20));
        list.setClipToPadding(false);
        list.setEmptyView(empty);
        list.setOnItemClickListener((parent, view, pos, id) -> open.accept(visible.get(pos)));
        frame.addView(list, new LayoutParams(-1, 0, 1));
        visible.addAll(entries);
        Entries adapter = new Entries();
        list.setAdapter(adapter);
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable value) {
                String term = value.toString().trim().toLowerCase(Locale.ROOT);
                visible.clear();
                for (JSONObject entry : entries) {
                    if (term.isEmpty() || entry.optString("text").toLowerCase(Locale.ROOT).contains(term)) visible.add(entry);
                }
                adapter.notifyDataSetChanged();
                list.setSelection(0);
            }
        });
    }

    private String dayLabel(long when) {
        if (when == 0) return "טיוטה קודמת";
        if (when >= today) return "היום";
        if (when >= yesterday) return "אתמול";
        return DateFormat.format("dd/MM/yyyy", when).toString();
    }

    @Override void scrollToTop() { list.smoothScrollToPosition(0); }

    private final class Entries extends BaseAdapter {
        @Override public int getCount() { return visible.size(); }
        @Override public JSONObject getItem(int position) { return visible.get(position); }
        @Override public long getItemId(int position) { return position; }

        @Override public View getView(int position, View convertView, ViewGroup parent) {
            Row row = convertView == null ? new Row() : (Row) convertView.getTag();
            JSONObject item = getItem(position);
            long created = item.optLong("createdAt");
            String day = dayLabel(created);
            boolean first = position == 0 || !day.equals(dayLabel(getItem(position - 1).optLong("createdAt")));
            row.date.setVisibility(first ? View.VISIBLE : View.GONE);
            row.date.setText(day);
            boolean polished = item.optBoolean("polished");
            row.kind.setText(polished ? "תמלול מלוטש" : "תמלול");
            row.kind.setCompoundDrawablesRelative(ui.glyph(polished ? "spark" : "waveform", ui.accent(), 19), null, null, null);
            String time = created == 0 ? "" : "  ·  " + DateFormat.format("HH:mm", created);
            String status = item.optBoolean("delivered") ? "הודבק" : "נשמר";
            row.time.setText(TextUtils.concat(status, time));
            String text = item.optString("text");
            row.preview.setText(text.length() > 200 ? text.substring(0, Character.offsetByCodePoints(text, 0, 100)) + "…" : text);
            row.preview.setOnClickListener(v -> open.accept(item));
            return row.root;
        }
    }

    private final class Row {
        final LinearLayout root = ui.column();
        final TextView date = ui.text("", 18, BridgeUi.INK);
        final TextView kind = ui.text("", 14, BridgeUi.ACCENT);
        final TextView time = ui.text("", 14, BridgeUi.MUTED);
        final Button preview = ui.button("", null, false);

        Row() {
            root.setTag(this);
            date.setTypeface(ui.heading);
            date.setPadding(ui.dp(4), ui.dp(18), ui.dp(4), ui.dp(13));
            root.addView(date);
            LinearLayout card = ui.column();
            card.setBackground(ui.outlinedSurface(ui.card(), ui.line(), 21, .65f));
            card.setPadding(ui.dp(17), ui.dp(17), ui.dp(17), ui.dp(12));
            LayoutParams params = new LayoutParams(-1, -2);
            params.bottomMargin = ui.dp(11);
            root.addView(card, params);
            LinearLayout meta = ui.row();
            kind.setTypeface(ui.medium);
            kind.setCompoundDrawablePadding(ui.dp(7));
            meta.addView(kind, new LayoutParams(0, -2, 1));
            meta.addView(time);
            card.addView(meta);
            preview.setBackground(ui.touchSurface(Color.TRANSPARENT, 13));
            preview.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
            preview.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            preview.setTextSize(16);
            preview.setTypeface(ui.regular);
            preview.setPadding(0, ui.dp(10), 0, ui.dp(4));
            preview.setLineSpacing(ui.dp(4), 1);
            preview.setMaxLines(2);
            preview.setEllipsize(TextUtils.TruncateAt.END);
            preview.setCompoundDrawablesRelative(null, null, ui.glyph("chevron_left", ui.muted(), 17), null);
            preview.setCompoundDrawablePadding(ui.dp(14));
            card.addView(preview, new LayoutParams(-1, -2));
        }
    }
}
