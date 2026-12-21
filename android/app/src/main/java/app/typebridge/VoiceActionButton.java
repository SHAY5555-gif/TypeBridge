package app.typebridge;

import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.widget.Button;

/** Keep the symbol and Hebrew label together in the center, including on wide screens. */
@android.annotation.SuppressLint({"AppCompatCustomView", "ViewConstructor"})
final class VoiceActionButton extends Button {
    private final BridgeUi ui;
    private Drawable symbol;

    VoiceActionButton(BridgeUi ui) {
        super(ui.context);
        this.ui = ui;
        setAllCaps(false);
        setGravity(Gravity.CENTER);
        setMinWidth(0);
        setMinimumWidth(0);
        setStateListAnimator(null);
        setMaxLines(1);
        setEllipsize(TextUtils.TruncateAt.END);
        setHorizontallyScrolling(false);
        setPadding(ui.dp(8), 0, ui.dp(8), 0);
    }

    void style(String name, boolean secondary, boolean stop, boolean compact) {
        int text = stop ? BridgeUi.INK : secondary ? ui.ink() : ui.onAccent();
        int icon = stop ? 0xFFD92A50 : secondary ? ui.accent() : text;
        symbol = ui.glyph(name, icon, compact ? 18 : 21);
        setBackground(stop ? ui.touchSurface(android.graphics.Color.WHITE, 20)
                : secondary ? ui.touchSurface(ui.subtle(), 17) : ui.primary());
        setTypeface(compact ? ui.medium : ui.heading);
        setTextColor(text);
        setTextSize(compact ? 14 : 18);
        setElevation(ui.dp(secondary || ui.dark ? 0 : 3));
    }

    @Override protected void onDraw(Canvas canvas) {
        float length = getPaint().measureText(getText().toString());
        int space = symbol == null ? 0 : symbol.getBounds().width() + ui.dp(9);
        if (space == 0 || length + space + ui.dp(16) > getWidth()) {
            super.onDraw(canvas);
            return;
        }
        int save = canvas.save();
        canvas.translate(-space / 2f, 0);
        super.onDraw(canvas);
        canvas.restoreToCount(save);
        save = canvas.save();
        canvas.translate((getWidth() + length - space) / 2 + ui.dp(9),
                (getHeight() - symbol.getBounds().height()) / 2f);
        symbol.draw(canvas);
        canvas.restoreToCount(save);
    }
}
