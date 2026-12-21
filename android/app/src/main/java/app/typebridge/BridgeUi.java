package app.typebridge;

import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** TypeBridge surfaces, controls and the shared keyboard palette. */
final class BridgeUi {
    static final int PAPER = 0xFFF4F6FC;
    static final int INK = 0xFF121527;
    static final int MUTED = 0xFF555E78;
    static final int ACCENT = 0xFF3038DF;
    static final int ON_ACCENT_LIGHT = Color.WHITE;
    static final int LAVENDER = 0xFFE9EDFF;
    static final int ON_CONTAINER = 0xFF252F94;
    static final int TONAL_CHIP = 0xFFE9EDF7;
    static final int LINE = 0xFFE5E8F2;
    static final int CORAL = 0xFFBF2B50;
    static final int SURFACE_DARK = 0xFF10142C;
    static final int SURFACE_CONTAINER = 0xFFE1E6F4;
    static final int SURFACE_CONTAINER_DARK = 0xFF1B2033;
    static final int KEY_DARK = 0xFF33384D;
    static final int KEY_MOD_LIGHT = 0xFFC9D1E5;
    static final int KEY_MOD_DARK = 0xFF41485F;
    static final int INK_DARK = 0xFFF7F8FF;
    static final int MUTED_DARK = 0xFFBEC7E1;
    static final int ACCENT_DARK = 0xFFB4C0FF;
    static final int ON_ACCENT_DARK = 0xFF111A45;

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
     * Keep the user's separate keyboard appearance preference and dynamic colors.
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
        int modActive = 0xFF344182;
        int actBg = ACCENT_DARK;
        int actFg = ON_ACCENT_DARK;
        int label = INK_DARK;
        int hint = MUTED_DARK;
        int headerIcon = MUTED_DARK;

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
                SURFACE_CONTAINER_DARK,
                KEY_MOD_DARK,
                KEY_MOD_DARK,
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
    final Typeface regular, medium, heading, wordmark;
    boolean dark;

    BridgeUi(Context context) {
        this.context = context;
        regular = context.getResources().getFont(R.font.heebo_regular);
        medium = context.getResources().getFont(R.font.heebo_medium);
        heading = context.getResources().getFont(R.font.heebo_extrabold);
        wordmark = context.getResources().getFont(R.font.manrope_extrabold);
        dark = nightForApp(context);
    }

    static boolean nightForApp(Context context) {
        int mode = context.getSharedPreferences("dictation-options", Context.MODE_PRIVATE).getInt("app-theme", 2);
        return mode == 1 || (mode != 0 && isSystemNight(context));
    }

    int paper() { return dark ? SURFACE_DARK : PAPER; }
    int card() { return dark ? 0xFF1A2035 : Color.WHITE; }
    int ink() { return dark ? INK_DARK : INK; }
    int muted() { return dark ? MUTED_DARK : MUTED; }
    int line() { return dark ? 0xFF2B3249 : LINE; }
    int accent() { return dark ? ACCENT_DARK : ACCENT; }
    int subtle() { return dark ? 0xFF252E50 : LAVENDER; }
    int onAccent() { return dark ? ON_ACCENT_DARK : Color.WHITE; }

    // On Android 15 the three-button taskbar can keep the system colors when
    // the app overrides night mode. Match that inset only, leaving gestures clear.
    static void navigationInset(View root, WindowInsets insets) {
        if (Build.VERSION.SDK_INT < 35) return;
        int height = Math.min(insets.getInsets(WindowInsets.Type.tappableElement()).bottom,
                insets.getInsets(WindowInsets.Type.navigationBars()).bottom);
        if (height == 0) {
            root.setForeground(null);
            return;
        }
        boolean night = isSystemNight(root.getContext());
        int color = night ? 0xFF0D1022 : PAPER;
        Drawable current = root.getForeground();
        if (!(current instanceof GradientDrawable bar) || bar.getIntrinsicHeight() != height
                || !ColorStateList.valueOf(color).equals(bar.getColor())) {
            GradientDrawable background = new GradientDrawable();
            background.setColor(color);
            background.setSize(-1, height);
            root.setForegroundGravity(Gravity.FILL_HORIZONTAL | Gravity.BOTTOM);
            root.setForeground(background);
        }
        int flag = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        WindowInsetsController controls = root.getWindowInsetsController();
        if (controls != null) controls.setSystemBarsAppearance(night ? 0 : flag, flag);
    }

    void window(android.view.Window window, boolean night) {
        if (window == null) return;
        // Initial rendering can run before the Activity attaches its content.
        View decor = window.getDecorView();
        window.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(night ? SURFACE_DARK : PAPER));
        window.setStatusBarColor(night ? SURFACE_DARK : PAPER);
        window.setNavigationBarColor(night ? 0xFF0D1022 : PAPER);
        if (Build.VERSION.SDK_INT >= 29) window.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) {
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            window.getInsetsController().setSystemBarsAppearance(night ? 0 : mask, mask);
            if (Build.VERSION.SDK_INT >= 35) decor.requestApplyInsets();
        } else {
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int current = decor.getSystemUiVisibility();
            int next = night ? current & ~flags : current | flags;
            if (next != current) decor.setSystemUiVisibility(next);
        }
    }

    Drawable touchSurface(int color, int radius) {
        return new RippleDrawable(ColorStateList.valueOf(0x263C50F5),
                surface(color, radius), surface(Color.BLACK, radius));
    }

    Drawable primary() {
        if (dark) return touchSurface(accent(), 19);
        GradientDrawable gradient = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xFF4557FF, 0xFF242BD6, 0xFF151DCA});
        gradient.setCornerRadius(dp(19));
        return new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), gradient, surface(Color.BLACK, 19));
    }

    Drawable glyph(String name, int color, int size) {
        Drawable d = materialIcon(name, color);
        d.setBounds(0, 0, dp(size), dp(size));
        return d;
    }

    Drawable materialIcon(String name, int tint) {
        int resource = switch (name) {
            case "mic" -> R.drawable.ic_tb_mic;
            case "mic_filled" -> R.drawable.ic_tb_mic_filled;
            case "stop" -> R.drawable.ic_tb_stop;
            case "grid" -> R.drawable.ic_tb_apps;
            case "chevron_down" -> R.drawable.ic_tb_expand_more;
            case "settings" -> R.drawable.ic_tb_settings;
            case "translate" -> R.drawable.ic_tb_translate;
            case "backspace" -> R.drawable.ic_tb_backspace;
            case "shift" -> R.drawable.ic_tb_shift;
            case "shift_filled" -> R.drawable.ic_tb_shift_filled;
            case "caps_lock" -> R.drawable.ic_tb_keyboard_capslock;
            case "globe" -> R.drawable.ic_tb_language;
            case "enter" -> R.drawable.ic_tb_keyboard_return;
            case "send" -> R.drawable.ic_tb_send;
            case "arrow_forward" -> R.drawable.ic_tb_arrow_forward;
            case "palette" -> R.drawable.ic_tb_palette;
            case "resize" -> R.drawable.ic_tb_resize;
            case "copy" -> R.drawable.ic_tb_copy;
            case "history" -> R.drawable.ic_tb_history;
            case "spark" -> R.drawable.ic_tb_auto_awesome;
            case "ai" -> R.drawable.ic_tb_assistant;
            case "bridge", "keyboard" -> R.drawable.ic_tb_keyboard;
            case "close" -> R.drawable.ic_tb_close;
            case "computer" -> R.drawable.ic_tb_computer;
            case "clipboard" -> R.drawable.ic_tb_content_paste;
            case "back" -> R.drawable.ic_tb_arrow_back;
            case "search" -> R.drawable.ic_tb_search;
            case "done", "check" -> R.drawable.ic_tb_check;
            case "chevron_left" -> R.drawable.ic_tb_chevron_left;
            case "text" -> R.drawable.ic_tb_text;
            case "layers" -> R.drawable.ic_tb_layers;
            case "wave_circle" -> R.drawable.ic_tb_wave_circle;
            case "waveform" -> R.drawable.ic_tb_waveform;
            case "book" -> R.drawable.ic_tb_book;
            case "note" -> R.drawable.ic_tb_edit_note;
            case "user" -> R.drawable.ic_tb_user;
            case "cloud" -> R.drawable.ic_tb_cloud;
            case "key" -> R.drawable.ic_tb_key;
            case "devices" -> R.drawable.ic_tb_devices;
            case "server" -> R.drawable.ic_tb_server;
            case "moon" -> R.drawable.ic_tb_moon;
            case "sun" -> R.drawable.ic_tb_sun;
            case "contrast" -> R.drawable.ic_tb_contrast;
            case "sliders" -> R.drawable.ic_tb_sliders;
            case "qr" -> R.drawable.ic_tb_qr;
            case "info" -> R.drawable.ic_tb_info;
            case "edit" -> R.drawable.ic_tb_edit;
            case "plus" -> R.drawable.ic_tb_plus;
            case "undo" -> R.drawable.ic_tb_undo;
            case "bullets" -> R.drawable.ic_tb_format_list_bulleted;
            case "summary" -> R.drawable.ic_tb_subject;
            case "shorten" -> R.drawable.ic_tb_short_text;
            case "organize" -> R.drawable.ic_tb_notes;
            case "offline" -> R.drawable.ic_tb_offline_pin;
            case "emoji" -> R.drawable.ic_tb_sentiment_satisfied;
            default -> R.drawable.ic_tb_info;
        };
        Drawable drawable = context.getDrawable(resource).mutate();
        drawable.setTint(tint);
        return drawable;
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
        v.setTextColor(color == INK ? ink() : color == MUTED ? muted() : color == ACCENT ? accent()
                : color == CORAL && dark ? 0xFFFF99AF : color);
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
        b.setTextColor(primary ? onAccent() : ink());
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(16), dp(8), dp(16), dp(8));
        b.setStateListAnimator(null);
        b.setBackground(primary ? primary() : touchSurface(subtle(), 15));
        if (icon != null) {
            Drawable d = materialIcon(icon, primary ? onAccent() : accent());
            d.setBounds(0, 0, dp(20), dp(20));
            b.setCompoundDrawablesRelative(d, null, null, null);
            b.setCompoundDrawablePadding(dp(8));
        }
        return b;
    }

    ImageButton iconButton(String name, String description) {
        ImageButton b = new ImageButton(context);
        b.setContentDescription(description);
        b.setImageDrawable(materialIcon(name, ink()));
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(10), dp(10), dp(10), dp(10));
        b.setBackground(touchSurface(card(), 24));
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
        v.setTextColor(ink());
        v.setHintTextColor(muted());
        v.setMinLines(lines);
        v.setGravity(Gravity.TOP | Gravity.START);
        v.setPadding(dp(14), dp(12), dp(14), dp(12));
        v.setBackground(outlinedSurface(card(), line(), 16, 1f));
        v.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        return v;
    }

    /** The artwork is decorative. The meter below it is driven only by captured levels. */
    static final class Wave extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float[] levels = new float[53];
        private Drawable ribbon, microphone;
        private int ribbonId;
        private boolean active, compact;

        Wave(Context context) {
            super(context);
            paint.setStrokeCap(Paint.Cap.ROUND);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        void display(boolean recording, boolean dark, boolean keyboard) {
            active = recording;
            compact = keyboard;
            if (!recording) java.util.Arrays.fill(levels, 0);
            int next = recording ? R.drawable.tb_recording : dark ? R.drawable.tb_night : R.drawable.tb_speak;
            if (!compact && next != ribbonId) {
                ribbonId = next;
                ribbon = getContext().getDrawable(next);
            }
            if (!recording && microphone == null) microphone = getContext().getDrawable(R.drawable.tb_mic);
            paint.setColor(dark || active ? 0xFFDFE6FF : ACCENT);
            invalidate();
        }

        void push(float value) {
            System.arraycopy(levels, 1, levels, 0, levels.length - 1);
            levels[levels.length - 1] = value;
            invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            int width = getWidth(), height = getHeight();
            if (!compact && ribbon != null) {
                int total = active ? Math.round(height * .84f) : height;
                int full = Math.max(width, Math.round(1.5f * total));
                int inset = (width - full) / 2;
                ribbon.setBounds(inset, 0, inset + full, total);
                ribbon.draw(canvas);
            }
            if (!active && microphone != null) {
                int size = Math.min(height, Math.round(width * .66f));
                int left = (width - size) / 2, top = (height - size) / 2;
                microphone.setBounds(left, top, left + size, top + size);
                microphone.draw(canvas);
            } else if (active) {
                float gap = width * .67f / (levels.length - 1);
                float center = compact ? height / 2f : height * .91f;
                paint.setStrokeWidth(gap * .48f);
                for (int i = 0; i < levels.length; i++) {
                    float x = width / 2f + (i - levels.length / 2) * gap;
                    float h = gap * .09f + levels[i] * height * (compact ? .4f : .078f);
                    canvas.drawLine(x, center - h, x, center + h, paint);
                }
            }
        }
    }
}
