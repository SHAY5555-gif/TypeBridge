package app.typebridge;

import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Google Gboard Material 3 (GM3) visual system, Material You dynamic color resolver,
 * and monochrome 24dp vector icon engine reconstructed from Gboard 18.6.3 style sheets.
 */
final class BridgeUi {
    // GM3 Light Surface & Google Blue tokens (matched to Gboard 18.6.3 style_sheet_material3_light)
    static final int PAPER = Color.rgb(248, 249, 252);           // #F8F9FC GM3 Surface
    static final int SURFACE_CONTAINER = Color.rgb(236, 238, 244); // #ECEEF4 Gboard Keyboard Body
    static final int INK = Color.rgb(31, 31, 31);                // #1F1F1F GM3 On-Surface
    static final int MUTED = Color.rgb(68, 71, 70);              // #444746 GM3 On-Surface-Variant
    static final int ACCENT = Color.rgb(11, 87, 208);            // #0B57D0 GM3 Primary Blue
    static final int ON_ACCENT_LIGHT = Color.WHITE;              // #FFFFFF GM3 On-Primary
    static final int LAVENDER = Color.rgb(211, 227, 253);        // #D3E3FD GM3 Secondary/Primary Container
    static final int ON_CONTAINER = Color.rgb(4, 30, 73);        // #041E49 GM3 On-Primary-Container
    static final int TONAL_CHIP = Color.rgb(232, 237, 245);      // #E8EDF5 GM3 Surface Container High
    static final int LINE = Color.rgb(216, 220, 228);            // #D8DCE4 GM3 Outline Variant
    static final int CORAL = Color.rgb(179, 38, 30);             // #B3261E GM3 Error

    // GM3 Dark tokens (matched to Gboard 18.6.3 style_sheet_material3_dark)
    static final int SURFACE_DARK = Color.rgb(17, 19, 24);           // #111318
    static final int SURFACE_CONTAINER_DARK = Color.rgb(30, 31, 35); // #1E1F23 Gboard Dark Keyboard Body
    static final int KEY_DARK = Color.rgb(55, 57, 63);               // #37393F GM3 Surface Bright
    static final int KEY_MOD_LIGHT = Color.rgb(214, 220, 232);       // #D6DCE8 GM3 Surface Variant
    static final int KEY_MOD_DARK = Color.rgb(43, 45, 51);           // #2B2D33 GM3 Dark Surface Variant
    static final int INK_DARK = Color.rgb(227, 227, 227);            // #E3E3E3
    static final int MUTED_DARK = Color.rgb(154, 160, 166);          // #9AA0A6
    static final int ACCENT_DARK = Color.rgb(168, 199, 250);         // #A8C7FA GM3 Dark Primary
    static final int ON_ACCENT_DARK = Color.rgb(6, 46, 111);         // #062E6F GM3 Dark On-Primary

    static final class GboardPalette {
        final boolean dark;
        final int keyboardBg;
        final int keyBg;
        final int keyPressedBg;
        final int modKeyBg;
        final int modKeyActiveBg;
        final int actionKeyBg;
        final int actionKeyFg;
        final int keyShadow;
        final int label;
        final int hint;
        final int headerIcon;
        final int cardBg;
        final int cardStroke;
        final int popupBg;
        final int ripple;

        GboardPalette(
                boolean dark,
                int keyboardBg,
                int keyBg,
                int keyPressedBg,
                int modKeyBg,
                int modKeyActiveBg,
                int actionKeyBg,
                int actionKeyFg,
                int keyShadow,
                int label,
                int hint,
                int headerIcon,
                int cardBg,
                int cardStroke,
                int popupBg,
                int ripple) {
            this.dark = dark;
            this.keyboardBg = keyboardBg;
            this.keyBg = keyBg;
            this.keyPressedBg = keyPressedBg;
            this.modKeyBg = modKeyBg;
            this.modKeyActiveBg = modKeyActiveBg;
            this.actionKeyBg = actionKeyBg;
            this.actionKeyFg = actionKeyFg;
            this.keyShadow = keyShadow;
            this.label = label;
            this.hint = hint;
            this.headerIcon = headerIcon;
            this.cardBg = cardBg;
            this.cardStroke = cardStroke;
            this.popupBg = popupBg;
            this.ripple = ripple;
        }
    }

    /**
     * Guards dynamic wallpaper colors so disallowed hues never appear on any pixel.
     */
    static int sanitizeDisallowedHue(int color, int fallback) {
        int r = (color >> 16) & 0xFF;
        int g = (color >> 8) & 0xFF;
        int b = color & 0xFF;
        if (g > r + 18 && g > b + 18) {
            return fallback;
        }
        return color;
    }

    static boolean isSystemNight(Context context) {
        int mask = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mask == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * Resolves Gboard 18.6.3's exact Material 3 Light, Dark, or Android 12+ Material You Dynamic palette.
     * themeMode: 0 = Light, 1 = Dark, 2 = Auto (System DayNight + Material You Dynamic tonal palette).
     */
    static GboardPalette resolveGboardPalette(Context context, int themeMode) {
        boolean dark = themeMode == 1 || (themeMode == 2 && isSystemNight(context));
        boolean useDynamic = themeMode == 2 && Build.VERSION.SDK_INT >= 31;

        if (!dark) {
            int kbBg = SURFACE_CONTAINER;
            int keyBg = Color.WHITE;
            int keyPressed = Color.rgb(220, 224, 232);
            int modBg = KEY_MOD_LIGHT;
            int modActive = LAVENDER;
            int actBg = ACCENT;
            int actFg = Color.WHITE;
            int label = INK;
            int hint = Color.rgb(94, 94, 94);
            int headerIcon = MUTED;

            if (useDynamic) {
                try {
                    int n100 = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral1_100), SURFACE_CONTAINER);
                    int n50 = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral1_50), Color.WHITE);
                    int n200 = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral2_100), KEY_MOD_LIGHT);
                    int a600 = sanitizeDisallowedHue(context.getColor(android.R.color.system_accent1_600), ACCENT);
                    int a100 = sanitizeDisallowedHue(context.getColor(android.R.color.system_accent1_100), LAVENDER);
                    kbBg = blend(n100, SURFACE_CONTAINER, 0.35f);
                    keyBg = Color.WHITE;
                    keyPressed = blend(n200, Color.rgb(216, 220, 230), 0.5f);
                    modBg = blend(n200, KEY_MOD_LIGHT, 0.4f);
                    modActive = a100;
                    actBg = a600;
                    label = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral1_900), INK);
                    headerIcon = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral2_700), MUTED);
                    hint = headerIcon;
                    if (n50 == 0) keyBg = Color.WHITE;
                } catch (Exception ignored) {
                }
            }

            return new GboardPalette(
                    false,
                    kbBg,
                    keyBg,
                    keyPressed,
                    modBg,
                    modActive,
                    actBg,
                    actFg,
                    Color.argb(34, 18, 22, 30),
                    label,
                    hint,
                    headerIcon,
                    Color.WHITE,
                    Color.rgb(218, 222, 232),
                    Color.WHITE,
                    0x220B57D0);
        }

        int kbBg = SURFACE_CONTAINER_DARK;
        int keyBg = KEY_DARK;
        int keyPressed = Color.rgb(76, 79, 88);
        int modBg = KEY_MOD_DARK;
        int modActive = Color.rgb(0, 74, 119);
        int actBg = ACCENT_DARK;
        int actFg = ON_ACCENT_DARK;
        int label = INK_DARK;
        int hint = MUTED_DARK;
        int headerIcon = Color.rgb(196, 199, 197);

        if (useDynamic) {
            try {
                int n900 = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral1_900), SURFACE_CONTAINER_DARK);
                int n700 = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral1_700), KEY_DARK);
                int n800 = sanitizeDisallowedHue(context.getColor(android.R.color.system_neutral2_800), KEY_MOD_DARK);
                int a200 = sanitizeDisallowedHue(context.getColor(android.R.color.system_accent1_200), ACCENT_DARK);
                int a800 = sanitizeDisallowedHue(context.getColor(android.R.color.system_accent1_800), ON_ACCENT_DARK);
                int a700 = sanitizeDisallowedHue(context.getColor(android.R.color.system_accent1_700), modActive);
                kbBg = blend(n900, SURFACE_CONTAINER_DARK, 0.45f);
                keyBg = blend(n700, KEY_DARK, 0.45f);
                keyPressed = blend(keyBg, Color.WHITE, 0.14f);
                modBg = blend(n800, KEY_MOD_DARK, 0.45f);
                modActive = a700;
                actBg = a200;
                actFg = a800;
            } catch (Exception ignored) {
            }
        }

        return new GboardPalette(
                true,
                kbBg,
                keyBg,
                keyPressed,
                modBg,
                modActive,
                actBg,
                actFg,
                Color.argb(56, 0, 0, 0),
                label,
                hint,
                headerIcon,
                Color.rgb(38, 40, 46),
                Color.rgb(62, 65, 74),
                Color.rgb(62, 65, 74),
                0x30FFFFFF);
    }

    static int blend(int c1, int c2, float ratioToC2) {
        float inv = 1f - ratioToC2;
        int r = Math.round(((c1 >> 16) & 0xFF) * inv + ((c2 >> 16) & 0xFF) * ratioToC2);
        int g = Math.round(((c1 >> 8) & 0xFF) * inv + ((c2 >> 8) & 0xFF) * ratioToC2);
        int b = Math.round((c1 & 0xFF) * inv + (c2 & 0xFF) * ratioToC2);
        return Color.rgb(
                Math.max(0, Math.min(255, r)),
                Math.max(0, Math.min(255, g)),
                Math.max(0, Math.min(255, b)));
    }

    final Context context;
    final Typeface regular, medium;

    BridgeUi(Context context) {
        this.context = context;
        regular = context.getResources().getFont(R.font.heebo_regular);
        medium = context.getResources().getFont(R.font.heebo_medium);
    }

    CharSequence translationBadge(boolean dark) {
        Drawable badge = context.getDrawable(dark ? R.drawable.google_translate_white : R.drawable.google_translate_greyscale);
        if (badge == null) return OfflineTranslation.ATTRIBUTION;
        badge.setBounds(0, 0, dp(176), dp(16));
        android.text.SpannableString label = new android.text.SpannableString(OfflineTranslation.ATTRIBUTION);
        label.setSpan(new android.text.style.ImageSpan(badge, android.text.style.ImageSpan.ALIGN_BOTTOM),
                0, label.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return label;
    }

    // With three-button navigation the taskbar's touch area can extend a
    // second bar-width past the visible edge after rotating the display.
    static android.graphics.Rect buttonBarClearance(Context context) {
        var space = new android.graphics.Rect();
        if (Build.VERSION.SDK_INT < 35) return space;
        int mode;
        try { mode = android.provider.Settings.Secure.getInt(context.getContentResolver(), "navigation_mode", -1); }
        catch (SecurityException unavailable) { return space; }
        if (mode != 0) return space;
        var bars = context.getSystemService(android.view.WindowManager.class).getCurrentWindowMetrics()
                .getWindowInsets().getInsets(android.view.WindowInsets.Type.navigationBars());
        int limit = Math.round(48 * context.getResources().getDisplayMetrics().density);
        space.set(Math.min(bars.left, limit), 0, Math.min(bars.right, limit), Math.min(bars.bottom, limit));
        return space;
    }

    int dp(float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    GradientDrawable surface(int color, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        return d;
    }

    GradientDrawable outlinedSurface(int color, int strokeColor, int radiusDp, float strokeDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0f) {
            d.setStroke(Math.max(1, dp(strokeDp)), strokeColor);
        }
        return d;
    }

    /**
     * Builds an authentic Gboard keytop drawable with subtle bottom 1dp key shadow and zero side border.
     */
    Drawable gboardKeyDrawable(int fillColor, int shadowColor, float radiusDp, boolean withBottomShadow, int rippleColor) {
        float rPx = dp(radiusDp);
        GradientDrawable top = new GradientDrawable();
        top.setColor(fillColor);
        top.setCornerRadius(rPx);

        Drawable content;
        if (withBottomShadow) {
            GradientDrawable shadow = new GradientDrawable();
            shadow.setColor(shadowColor);
            shadow.setCornerRadius(rPx);
            LayerDrawable layers = new LayerDrawable(new Drawable[]{shadow, top});
            int shadowPx = Math.max(1, dp(1f));
            layers.setLayerInset(0, 0, shadowPx, 0, 0);
            layers.setLayerInset(1, 0, 0, 0, shadowPx);
            content = layers;
        } else {
            content = top;
        }

        // A deferred ripple can replay on the next visit to the keyboard, revealing old key presses.
        GradientDrawable press = new GradientDrawable();
        press.setCornerRadius(rPx);
        press.setColor(new ColorStateList(
                new int[][]{new int[]{android.R.attr.state_pressed}, new int[0]},
                new int[]{rippleColor, Color.TRANSPARENT}));
        return new LayerDrawable(new Drawable[]{content, press});
    }

    TextView text(String text, int size, int color) {
        TextView v = new TextView(context);
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(color);
        v.setTypeface(regular);
        v.setIncludeFontPadding(false);
        v.setLineSpacing(dp(3), 1);
        return v;
    }

    static void fitLabel(TextView label, int minSp, int maxSp) {
        label.setMaxLines(1);
        label.setHorizontallyScrolling(false);
        label.setEllipsize(android.text.TextUtils.TruncateAt.END);
        label.setAutoSizeTextTypeUniformWithConfiguration(minSp, maxSp, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
    }

    static String compactLanguage(String code) {
        return "zh".equals(code) ? "סינית" : LanguageCatalog.shortLabel(code);
    }

    Button button(String text, String icon, boolean primary) {
        Button b = new Button(context);
        b.setText(text);
        b.setTextSize(14.5f);
        b.setTypeface(medium);
        b.setAllCaps(false);
        b.setTextColor(primary ? Color.WHITE : INK);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(16), dp(8), dp(16), dp(8));
        b.setStateListAnimator(null);
        int fill = primary ? ACCENT : TONAL_CHIP;
        int radius = primary ? 24 : 20;
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x220B57D0), surface(fill, radius), surface(Color.BLACK, radius)));
        if (icon != null) {
            Drawable d = materialIcon(icon, primary ? Color.WHITE : ACCENT);
            d.setBounds(0, 0, dp(20), dp(20));
            b.setCompoundDrawablesRelative(d, null, null, null);
            b.setCompoundDrawablePadding(dp(8));
        }
        return b;
    }

    Drawable materialIcon(String name, int tint) {
        int resource = switch (name) {
            case "translate" -> R.drawable.ic_tb_translate;
            case "mic", "mic_filled" -> R.drawable.ic_tb_mic;
            case "settings" -> R.drawable.ic_tb_settings;
            case "clipboard" -> R.drawable.ic_tb_content_paste;
            case "backspace" -> R.drawable.ic_tb_backspace;
            case "ai" -> R.drawable.ic_tb_auto_awesome;
            case "spark" -> R.drawable.ic_tb_edit_note;
            case "grid" -> R.drawable.ic_tb_apps;
            case "globe" -> R.drawable.ic_tb_language;
            case "back" -> R.drawable.ic_tb_arrow_back;
            case "chevron_down" -> R.drawable.ic_tb_expand_more;
            case "enter" -> R.drawable.ic_tb_keyboard_return;
            case "send" -> R.drawable.ic_tb_send;
            case "search" -> R.drawable.ic_tb_search;
            case "check", "done" -> R.drawable.ic_tb_check;
            case "caps_lock" -> R.drawable.ic_tb_keyboard_capslock;
            case "bullets" -> R.drawable.ic_tb_format_list_bulleted;
            case "summary" -> R.drawable.ic_tb_subject;
            case "shorten" -> R.drawable.ic_tb_short_text;
            case "organize" -> R.drawable.ic_tb_notes;
            case "offline" -> R.drawable.ic_tb_offline_pin;
            case "emoji" -> R.drawable.ic_tb_sentiment_satisfied;
            case "keyboard" -> R.drawable.ic_tb_keyboard;
            default -> 0;
        };
        if (resource == 0) return new Icon(name, tint);
        Drawable icon = context.getDrawable(resource).mutate();
        icon.setTint(tint);
        return icon;
    }

    ImageButton iconButton(String name, String description) {
        ImageButton b = new ImageButton(context);
        b.setContentDescription(description);
        b.setImageDrawable(materialIcon(name, MUTED));
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(10), dp(10), dp(10), dp(10));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x220B57D0), surface(TONAL_CHIP, 22), surface(Color.BLACK, 22)));
        return b;
    }

    LinearLayout column() {
        LinearLayout v = new LinearLayout(context);
        v.setOrientation(LinearLayout.VERTICAL);
        return v;
    }

    LinearLayout row() {
        LinearLayout v = new LinearLayout(context);
        v.setOrientation(LinearLayout.HORIZONTAL);
        v.setGravity(Gravity.CENTER_VERTICAL);
        return v;
    }

    EditText field(String hint, int lines) {
        EditText v = new EditText(context);
        v.setHint(hint);
        v.setTextSize(16);
        v.setTypeface(regular);
        v.setTextColor(INK);
        v.setHintTextColor(MUTED);
        v.setMinLines(lines);
        v.setGravity(Gravity.TOP | Gravity.START);
        v.setPadding(dp(14), dp(12), dp(14), dp(12));
        v.setBackground(outlinedSurface(Color.WHITE, LINE, 16, 1f));
        v.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        return v;
    }

    /**
     * Crisp 24x24 Google Material Symbols vector icon set for Gboard keyboard & companion app.
     */
    static final class Icon extends Drawable {
        final String kind;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF oval = new RectF();
        private final int intrinsicSizePx;

        Icon(String kind, int color) {
            this(kind, color, 24);
        }

        Icon(String kind, int color, int intrinsicSizePx) {
            this.kind = kind;
            this.intrinsicSizePx = Math.max(16, intrinsicSizePx);
            paint.setColor(color);
            paint.setStrokeWidth(1.85f);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
        }

        @Override
        public void draw(Canvas c) {
            c.save();
            c.translate(getBounds().left, getBounds().top);
            c.scale(getBounds().width() / 24f, getBounds().height() / 24f);
            paint.setStyle(Paint.Style.STROKE);
            switch (kind) {
                case "mic":
                    c.drawRoundRect(9.2f, 3f, 14.8f, 14.2f, 2.8f, 2.8f, paint);
                    oval.set(5.8f, 7.5f, 18.2f, 18.2f);
                    c.drawArc(oval, 0, 180, false, paint);
                    c.drawLine(12f, 18.2f, 12f, 21.5f, paint);
                    c.drawLine(8.8f, 21.5f, 15.2f, 21.5f, paint);
                    break;
                case "mic_filled":
                    paint.setStyle(Paint.Style.FILL);
                    c.drawRoundRect(9f, 2.8f, 15f, 14.4f, 3f, 3f, paint);
                    paint.setStyle(Paint.Style.STROKE);
                    oval.set(5.6f, 7.5f, 18.4f, 18.4f);
                    c.drawArc(oval, 0, 180, false, paint);
                    c.drawLine(12f, 18.4f, 12f, 21.5f, paint);
                    break;
                case "stop":
                    paint.setStyle(Paint.Style.FILL);
                    c.drawRoundRect(6.5f, 6.5f, 17.5f, 17.5f, 2.5f, 2.5f, paint);
                    break;
                case "grid":
                    // Gboard 2x2 rounded-squares Access Points launcher
                    c.drawRoundRect(4f, 4f, 10.5f, 10.5f, 2f, 2f, paint);
                    c.drawRoundRect(13.5f, 4f, 20f, 10.5f, 2f, 2f, paint);
                    c.drawRoundRect(4f, 13.5f, 10.5f, 20f, 2f, 2f, paint);
                    c.drawRoundRect(13.5f, 13.5f, 20f, 20f, 2f, 2f, paint);
                    break;
                case "chevron_down":
                    c.drawLine(6f, 9.5f, 12f, 15.5f, paint);
                    c.drawLine(18f, 9.5f, 12f, 15.5f, paint);
                    break;
                case "settings":
                    // Gboard gear cog
                    c.drawCircle(12f, 12f, 3.2f, paint);
                    c.drawCircle(12f, 12f, 7.4f, paint);
                    for (int deg = 0; deg < 360; deg += 45) {
                        double rad = Math.toRadians(deg);
                        float x1 = 12f + (float) Math.cos(rad) * 7.4f;
                        float y1 = 12f + (float) Math.sin(rad) * 7.4f;
                        float x2 = 12f + (float) Math.cos(rad) * 9.3f;
                        float y2 = 12f + (float) Math.sin(rad) * 9.3f;
                        c.drawLine(x1, y1, x2, y2, paint);
                    }
                    break;
                case "translate": {
                    // Official Google Material Design Translate glyph: full Chinese character 文 (Wén) opposite English A
                    paint.setStyle(Paint.Style.FILL);
                    Path p = new Path();
                    p.setFillType(Path.FillType.EVEN_ODD);
                    // Full Chinese character 文 (top stem 丶 + horizontal bar 一 + sweeping 乂 strokes)
                    p.moveTo(12.87f, 15.07f);
                    p.rLineTo(-2.54f, -2.51f);
                    p.rLineTo(0.03f, -0.03f);
                    p.rCubicTo(1.74f, -1.94f, 2.98f, -4.17f, 3.71f, -6.53f);
                    p.lineTo(17f, 6f);
                    p.lineTo(17f, 4f);
                    p.rLineTo(-7f, 0f);
                    p.lineTo(10f, 2f);
                    p.lineTo(8f, 2f);
                    p.lineTo(8f, 4f);
                    p.lineTo(1f, 4f);
                    p.rLineTo(0f, 1.99f);
                    p.rLineTo(11.17f, 0f);
                    p.cubicTo(11.5f, 7.92f, 10.44f, 9.75f, 9f, 11.35f);
                    p.cubicTo(8.07f, 10.32f, 7.3f, 9.19f, 6.69f, 8f);
                    p.rLineTo(-2f, 0f);
                    p.rCubicTo(0.73f, 1.63f, 1.73f, 3.17f, 2.98f, 4.56f);
                    p.rLineTo(-5.09f, 5.02f);
                    p.lineTo(4f, 19f);
                    p.rLineTo(5f, -5f);
                    p.rLineTo(3.11f, 3.11f);
                    p.rLineTo(0.76f, -2.04f);
                    p.close();
                    // Capital English letter A opposite 文
                    p.moveTo(18.5f, 10f);
                    p.rLineTo(-2f, 0f);
                    p.lineTo(12f, 22f);
                    p.rLineTo(2f, 0f);
                    p.rLineTo(1.12f, -3f);
                    p.rLineTo(4.75f, 0f);
                    p.lineTo(21f, 22f);
                    p.rLineTo(2f, 0f);
                    p.lineTo(18.5f, 10f);
                    p.close();
                    // Inner counter triangle of A
                    p.moveTo(15.88f, 17f);
                    p.lineTo(17.5f, 12.67f);
                    p.lineTo(19.12f, 17f);
                    p.close();
                    c.drawPath(p, paint);
                    break;
                }
                case "backspace": {
                    // Authentic Gboard pentagon backspace outline with inner X
                    Path p = new Path();
                    p.moveTo(21f, 6f);
                    p.lineTo(9f, 6f);
                    p.lineTo(3.5f, 12f);
                    p.lineTo(9f, 18f);
                    p.lineTo(21f, 18f);
                    p.close();
                    c.drawPath(p, paint);
                    c.drawLine(11.5f, 9.5f, 16.5f, 14.5f, paint);
                    c.drawLine(16.5f, 9.5f, 11.5f, 14.5f, paint);
                    break;
                }
                case "shift": {
                    Path p = new Path();
                    p.moveTo(12f, 4.5f);
                    p.lineTo(4.5f, 12.5f);
                    p.lineTo(8.8f, 12.5f);
                    p.lineTo(8.8f, 19f);
                    p.lineTo(15.2f, 19f);
                    p.lineTo(15.2f, 12.5f);
                    p.lineTo(19.5f, 12.5f);
                    p.close();
                    c.drawPath(p, paint);
                    break;
                }
                case "shift_filled": {
                    paint.setStyle(Paint.Style.FILL);
                    Path p = new Path();
                    p.moveTo(12f, 4.5f);
                    p.lineTo(4.5f, 12.5f);
                    p.lineTo(8.8f, 12.5f);
                    p.lineTo(8.8f, 19f);
                    p.lineTo(15.2f, 19f);
                    p.lineTo(15.2f, 12.5f);
                    p.lineTo(19.5f, 12.5f);
                    p.close();
                    c.drawPath(p, paint);
                    break;
                }
                case "caps_lock": {
                    paint.setStyle(Paint.Style.FILL);
                    Path p = new Path();
                    p.moveTo(12f, 3.8f);
                    p.lineTo(4.8f, 11.4f);
                    p.lineTo(8.8f, 11.4f);
                    p.lineTo(8.8f, 16.4f);
                    p.lineTo(15.2f, 16.4f);
                    p.lineTo(15.2f, 11.4f);
                    p.lineTo(19.2f, 11.4f);
                    p.close();
                    c.drawPath(p, paint);
                    c.drawRoundRect(8.5f, 18.2f, 15.5f, 20.4f, 1f, 1f, paint);
                    break;
                }
                case "globe":
                    c.drawCircle(12f, 12f, 8.5f, paint);
                    oval.set(8.2f, 3.5f, 15.8f, 20.5f);
                    c.drawOval(oval, paint);
                    c.drawLine(3.8f, 12f, 20.2f, 12f, paint);
                    c.drawLine(5.2f, 8f, 18.8f, 8f, paint);
                    c.drawLine(5.2f, 16f, 18.8f, 16f, paint);
                    break;
                case "enter":
                    // Gboard return arrow ↵
                    c.drawLine(18.5f, 6.5f, 18.5f, 13.5f, paint);
                    c.drawLine(18.5f, 13.5f, 6f, 13.5f, paint);
                    c.drawLine(10.2f, 9.5f, 6f, 13.5f, paint);
                    c.drawLine(10.2f, 17.5f, 6f, 13.5f, paint);
                    break;
                case "send": {
                    // Gboard paper-plane send icon
                    Path p = new Path();
                    p.moveTo(4f, 5.2f);
                    p.lineTo(20f, 12f);
                    p.lineTo(4f, 18.8f);
                    p.lineTo(7f, 12f);
                    p.close();
                    c.drawPath(p, paint);
                    c.drawLine(7f, 12f, 13.5f, 12f, paint);
                    break;
                }
                case "arrow_forward":
                    c.drawLine(5f, 12f, 19f, 12f, paint);
                    c.drawLine(13.5f, 6.5f, 19f, 12f, paint);
                    c.drawLine(13.5f, 17.5f, 19f, 12f, paint);
                    break;
                case "palette":
                    c.drawCircle(12f, 12f, 8.5f, paint);
                    paint.setStyle(Paint.Style.FILL);
                    c.drawCircle(8.5f, 10f, 1.3f, paint);
                    c.drawCircle(12f, 7.8f, 1.3f, paint);
                    c.drawCircle(15.5f, 10f, 1.3f, paint);
                    c.drawCircle(14.5f, 14.8f, 1.6f, paint);
                    break;
                case "resize":
                    c.drawLine(12f, 4.5f, 12f, 19.5f, paint);
                    c.drawLine(8.5f, 8f, 12f, 4.5f, paint);
                    c.drawLine(15.5f, 8f, 12f, 4.5f, paint);
                    c.drawLine(8.5f, 16f, 12f, 19.5f, paint);
                    c.drawLine(15.5f, 16f, 12f, 19.5f, paint);
                    break;
                case "copy":
                    c.drawRoundRect(8f, 7f, 19.5f, 20.5f, 2f, 2f, paint);
                    c.drawLine(4.5f, 16.5f, 4.5f, 3.5f, paint);
                    c.drawLine(4.5f, 3.5f, 15f, 3.5f, paint);
                    break;
                case "history":
                    c.drawCircle(12f, 12f, 8.2f, paint);
                    c.drawLine(12f, 7.2f, 12f, 12f, paint);
                    c.drawLine(12f, 12f, 15.8f, 14.2f, paint);
                    break;
                case "spark": {
                    Path p = new Path();
                    p.moveTo(12f, 3f);
                    p.lineTo(14.6f, 9.4f);
                    p.lineTo(21f, 12f);
                    p.lineTo(14.6f, 14.6f);
                    p.lineTo(12f, 21f);
                    p.lineTo(9.4f, 14.6f);
                    p.lineTo(3f, 12f);
                    p.lineTo(9.4f, 9.4f);
                    p.close();
                    c.drawPath(p, paint);
                    break;
                }
                case "bridge":
                    // Keyboard switcher icon (clean Gboard keyboard outline)
                    c.drawRoundRect(3f, 6f, 21f, 18f, 2.5f, 2.5f, paint);
                    paint.setStyle(Paint.Style.FILL);
                    for (float kx = 6.5f; kx <= 17.5f; kx += 3.6f) {
                        c.drawCircle(kx, 9.5f, 0.95f, paint);
                        c.drawCircle(kx, 12.5f, 0.95f, paint);
                    }
                    paint.setStyle(Paint.Style.STROKE);
                    c.drawLine(8f, 15.5f, 16f, 15.5f, paint);
                    break;
                case "close":
                    c.drawLine(6.2f, 6.2f, 17.8f, 17.8f, paint);
                    c.drawLine(6.2f, 17.8f, 17.8f, 6.2f, paint);
                    break;
                case "computer":
                    c.drawRoundRect(2.5f, 3.5f, 21.5f, 16.8f, 2f, 2f, paint);
                    c.drawLine(12f, 16.8f, 12f, 20.5f, paint);
                    c.drawLine(8f, 20.5f, 16f, 20.5f, paint);
                    break;
                case "clipboard":
                    c.drawRoundRect(5.2f, 5.2f, 18.8f, 20.5f, 2f, 2f, paint);
                    c.drawRoundRect(9f, 3.2f, 15f, 6.8f, 1.2f, 1.2f, paint);
                    c.drawLine(8.5f, 11.2f, 15.5f, 11.2f, paint);
                    c.drawLine(8.5f, 15f, 13.8f, 15f, paint);
                    break;
                case "back":
                    c.drawLine(19f, 12f, 5f, 12f, paint);
                    c.drawLine(11f, 6f, 5f, 12f, paint);
                    c.drawLine(11f, 18f, 5f, 12f, paint);
                    break;
                case "search":
                    c.drawCircle(10.5f, 10.5f, 5.5f, paint);
                    c.drawLine(14.6f, 14.6f, 20f, 20f, paint);
                    break;
                case "done":
                case "check":
                    c.drawLine(5f, 12.5f, 9.8f, 17.3f, paint);
                    c.drawLine(9.8f, 17.3f, 19.2f, 7.2f, paint);
                    break;
                default:
                    c.drawCircle(12f, 12f, 7f, paint);
            }
            c.restore();
        }

        @Override
        public void setAlpha(int alpha) {
            paint.setAlpha(alpha);
            invalidateSelf();
        }

        @Override
        public void setColorFilter(ColorFilter filter) {
            paint.setColorFilter(filter);
        }

        @Override
        public int getOpacity() {
            return PixelFormat.TRANSLUCENT;
        }

        @Override
        public int getIntrinsicWidth() {
            return intrinsicSizePx;
        }

        @Override
        public int getIntrinsicHeight() {
            return intrinsicSizePx;
        }
    }

    static final class Wave extends View {
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        final float[] levels = new float[33];
        boolean active;

        Wave(Context c) {
            super(c);
            setContentDescription("עוצמת ההקלטה");
        }

        void active(boolean value) {
            active = value;
            if (!value) java.util.Arrays.fill(levels, 0);
            invalidate();
        }

        void push(float value) {
            System.arraycopy(levels, 1, levels, 0, levels.length - 1);
            levels[levels.length - 1] = value;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (!active) {
                float radius = getHeight() * .46f;
                paint.setColor(LAVENDER);
                paint.setStyle(Paint.Style.FILL);
                canvas.drawCircle(getWidth() / 2f, getHeight() / 2f, radius, paint);
                Icon microphone = new Icon("mic", ACCENT);
                int size = Math.round(radius * .88f), x = getWidth() / 2, y = getHeight() / 2;
                microphone.setBounds(x - size / 2, y - size / 2, x + size / 2, y + size / 2);
                microphone.draw(canvas);
                return;
            }
            paint.setColor(ACCENT);
            paint.setStrokeCap(Paint.Cap.ROUND);
            float gap = getWidth() / 40f;
            paint.setStrokeWidth(gap * .5f);
            for (int i = 0; i < levels.length; i++) {
                float x = getWidth() / 2f + (i - 16) * gap, h = 3 + levels[i] * getHeight() * .4f;
                canvas.drawLine(x, getHeight() / 2f - h, x, getHeight() / 2f + h, paint);
            }
        }
    }
}
