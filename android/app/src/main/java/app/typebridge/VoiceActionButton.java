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
        setLetterSpacing(0);
        int text = stop ? BridgeUi.INK : secondary ? ui.ink() : ui.onAccent();
        int icon = secondary ? ui.accent() : text;
        symbol = ui.glyph(name, icon, compact ? 18 : 21);
        setBackground(stop ? ui.touchSurface(BridgeUi.INK_DARK, 30)
                : secondary ? ui.touchSurface(ui.subtle(), 17) : ui.primary());
        setTypeface(compact ? ui.medium : ui.heading);
        setTextColor(text);
        setTextSize(compact ? 14 : 18);
        setElevation(ui.dp(secondary || ui.dark ? 0 : 3));
    }

    void prompt() {
        symbol = null;
        setElevation(0);
        setTypeface(ui.heading);
        setTextColor(ui.ink());
        ui.displayText(this, 26);
        setLetterSpacing(-.022f);
        setBackground(ui.touchSurface(android.graphics.Color.TRANSPARENT, 22));
    }

    void withIcon(String name, int color, int size) {
        symbol = ui.glyph(name, color, size);
        setTextColor(color);
        setTypeface(ui.medium);
        setElevation(0);
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        float length = getPaint().measureText(getText().toString());
        int iconWidth = symbol == null ? 0 : symbol.getBounds().width();
        int gap = Math.min(ui.dp(9), (int) (getWidth() - length - iconWidth) - getPaddingLeft() - getPaddingRight());
        if (symbol == null || gap < ui.dp(4)) {
            super.onDraw(canvas);
            return;
        }
        int space = iconWidth + gap;
        int save = canvas.save();
        canvas.translate(-space / 2f, 0);
        super.onDraw(canvas);
        canvas.restoreToCount(save);
        save = canvas.save();
        canvas.translate((getWidth() + length - space) / 2 + gap,
                (getHeight() - symbol.getBounds().height()) / 2f);
        symbol.draw(canvas);
        canvas.restoreToCount(save);
    }
}
