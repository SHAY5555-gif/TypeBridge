package app.typebridge;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.view.View;

/** Scale both axes together from the 384dp artboard. System insets never stretch the microphone. */
@android.annotation.SuppressLint("ViewConstructor")
final class VoiceArt extends View {
    private static final int[] TRACE = {
        4,5,9,6,11,18,8,19,26,15,32,44,24,16,31,55,77,46,28,48,22,13,31,18,10,7,11,8,8,4,3,4,2,
        5,4,6,12,7,5,8,12,17,24,16,34,23,52,35,27,49,64,39,24,46,29,12,18,8,19,15,6,10,7,4,4,3
    };
    private static final Shader.TileMode CLAMP = Shader.TileMode.CLAMP;
    private final float density;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Drawable mic, devices;
    private final float[] samples = new float[57];
    private boolean recording, dark, compact, pairing;
    private final Shader rim = new LinearGradient(-60, -72, 57, 70,
            new int[]{0xa0d2dcff,0x268f9cff,0x338e72fc,0xa69795ff}, new float[]{0,.35f,.75f,1}, CLAMP);
    private final Shader glass = new LinearGradient(-36, -65, 40, 77,
            new int[]{0xff96b8ff,0xff6486ff,0xff505cf5,0xff6b46ee,0xff8872ff},
            new float[]{0,.25f,.58f,.9f,1}, CLAMP);
    private final Shader light = new RadialGradient(-32, -66, 96,
            new int[]{0xa6d9f0ff,0x38a2c3ff,0x005b85ff}, new float[]{0,.46f,1}, CLAMP);
    private final Shader edge = new LinearGradient(-42,-59,36,71,
            new int[]{0xf2f2faff,0x73bdcaff,0x80897bdf,0xbfe7d4ff}, new float[]{0,.35f,.78f,1}, CLAMP);
    private final Shader haze = new RadialGradient(0,0,188,
            new int[]{0x754351ed,0x385669ff,0x14373ad6,0x0023253c}, new float[]{0,.44f,.72f,1}, CLAMP);
    private final Shader dayHaze = new RadialGradient(0,0,188,
            new int[]{0x458596ff,0x2b849aff,0x00c0cbff}, new float[]{0,.51f,1}, CLAMP);
    private final Shader liveHaze = new RadialGradient(0,0,211,0x30ff827a,0x00ff827a,CLAMP);
    private final Shader glow = new RadialGradient(0,4,111,
            new int[]{0x955364ff,0x765364ff,0x1e657bff,0x00657bff}, new float[]{0,.60f,.82f,1},CLAMP);

    VoiceArt(BridgeUi ui) {
        super(ui.context);
        density = getResources().getDisplayMetrics().density;
        mic = ui.materialIcon("mic_filled", Color.WHITE);
        devices = ui.materialIcon("devices", ui.dark ? 0xffbcc5ff : ui.accent());
        mic.setBounds(-28,-28,28,28);
        devices.setBounds(-31,-31,31,31);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        paint.setStrokeCap(Paint.Cap.ROUND);
        dark = ui.dark;
        // Cache the static, multi-stop gradients as a single layer. Some GLES
        // drivers cannot render this combination reliably in a display list.
        setLayerType(LAYER_TYPE_SOFTWARE, null);
    }

    static VoiceArt devices(BridgeUi ui) {
        VoiceArt art = new VoiceArt(ui);
        art.pairing = true;
        return art;
    }

    void display(boolean active, boolean night, boolean keyboard) {
        if (recording != active) setLayerType(active ? LAYER_TYPE_NONE : LAYER_TYPE_SOFTWARE, null);
        recording = active;
        dark = night;
        compact = keyboard;
        if (!active) java.util.Arrays.fill(samples, 0f);
        invalidate();
    }

    void push(float level) {
        System.arraycopy(samples, 1, samples, 0, samples.length - 1);
        samples[samples.length - 1] = Math.max(0, Math.min(1, level));
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float scale = Math.min(density, getWidth() / 384f);
        float designHeight = recording ? 188 : pairing ? 210 : 248;
        scale = Math.min(scale, getHeight() / designHeight);
        if (scale <= 0) return;
        int save = canvas.save();
        canvas.translate(getWidth() * .5f, getHeight() * .5f);
        canvas.scale(scale, scale);
        if (recording) drawLevels(canvas);
        else if (pairing) drawPairing(canvas);
        else drawMicrophone(canvas);
        canvas.restoreToCount(save);
    }

    private void circle(Canvas canvas, float r, float line, int color, Shader shader) {
        paint.setStyle(line > 0 ? Paint.Style.STROKE : Paint.Style.FILL);
        paint.setColor(color);
        paint.setShader(shader);
        paint.setStrokeWidth(line);
        canvas.drawCircle(0, 0, r, paint);
        paint.setShader(null);
    }

    private void wash(Canvas canvas, Shader gradient, float heightScale) {
        int saved = canvas.save();
        canvas.scale(1, heightScale);
        paint.setColor(Color.WHITE);
        paint.setStyle(Paint.Style.FILL);
        paint.setShader(gradient);
        canvas.drawRect(-220,-220,220,220,paint);
        paint.setShader(null);
        canvas.restoreToCount(saved);
    }

    private void drawMicrophone(Canvas canvas) {
        wash(canvas, dark ? haze : dayHaze, .67f);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(2.45f);
        for (int i = 0; i < TRACE.length; i++) {
            float distance = Math.abs(i - 32.5f);
            float alpha = (.1f + (float) Math.pow(TRACE[i] / 77f, .48) * .74f)
                    * Math.min(1, (33 - distance) / 6 + .12f);
            paint.setColor(dark ? i < 33 ? 0xff77c7ff : 0xffb097ff : 0xff4454ce);
            paint.setAlpha(Math.round(alpha * 255));
            float x = (i - 32.5f) * 5.86f;
            float h = Math.max(.1f, (TRACE[i] - 2.45f) / 2);
            canvas.drawLine(x, -h, x, h, paint);
        }
        circle(canvas, 110, .9f, dark ? 0x30667bff : 0x1f4454ce, null);
        circle(canvas, 95.5f, .8f, dark ? 0x52a2aeff : 0x304454ce, null);
        circle(canvas, 83, 0, dark ? 0xe6222964 : 0xdde1e7ff, null);
        circle(canvas, 83, 1.15f, Color.WHITE, rim);
        circle(canvas, 75.5f, 0, dark ? 0xff0b0c11 : Color.WHITE, null);
        circle(canvas, 75.5f, 1.15f, dark ? 0x75667bff : 0x75dcdfec, null);
        circle(canvas, 110, 0, dark ? Color.WHITE : 0x99ffffff, glow);
        circle(canvas, 70, 0, Color.WHITE, glass);
        circle(canvas, 69, 0, Color.WHITE, light);
        circle(canvas, 69.4f, 1.2f, Color.WHITE, edge);
        mic.draw(canvas);
    }

    private void drawPairing(Canvas canvas) {
        wash(canvas, dark ? haze : dayHaze, .56f);
        circle(canvas, 102, 1, 0x29667bff, null);
        circle(canvas, 82, 1, 0x3da2aeff, null);
        circle(canvas, 63, 0, dark ? 0xff1d223d : 0xffe5e9ff, null);
        circle(canvas, 63, 1, 0x61a2aeff, null);
        devices.draw(canvas);
    }

    // The active trace is always derived from the recorder, never the illustrative idle trace.
    private void drawLevels(Canvas canvas) {
        if (!compact) wash(canvas, liveHaze, .45f);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(3.5f);
        for (int i = 0; i < samples.length; i++) {
            paint.setColor(i < 18 ? 0xffff8a57 : i < 34 ? 0xffff827a : 0xffff9abd);
            paint.setAlpha(Math.round(255 - 166 * Math.abs(i - 28) / 28f));
            float x = (i - 28) * 6;
            float h = .3f + 77 * samples[i];
            canvas.drawLine(x, -h, x, h, paint);
        }
    }
}
