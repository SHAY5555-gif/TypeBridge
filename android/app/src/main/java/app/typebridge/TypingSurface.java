package app.typebridge;

import android.content.Context;
import android.view.MotionEvent;
import android.widget.LinearLayout;

/**
 * A new finger takes over from the previous one. Commit that key at rollover,
 * then ignore its later lift. Forward a normal one-finger gesture to each key
 * so slide-out cancellation, long press and spacebar cursor gestures still work.
 */
final class TypingSurface extends LinearLayout {
    private int pointer = -1;
    private long downAt;
    private float x, y;

    TypingSurface(Context context) { super(context); }

    private void send(MotionEvent source, int action) {
        MotionEvent local = MotionEvent.obtain(downAt, source.getEventTime(), action, x, y, source.getMetaState());
        try { super.dispatchTouchEvent(local); }
        finally { local.recycle(); }
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        int action = event.getActionMasked();
        int index = event.getActionIndex();
        int active = event.findPointerIndex(pointer);
        if (active >= 0) {
            x = event.getX(active);
            y = event.getY(active);
        }
        if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
            if (pointer >= 0) {
                send(event, action == MotionEvent.ACTION_DOWN || active < 0 ? MotionEvent.ACTION_CANCEL : MotionEvent.ACTION_UP);
            }
            pointer = event.getPointerId(index);
            downAt = event.getEventTime();
            x = event.getX(index);
            y = event.getY(index);
            send(event, MotionEvent.ACTION_DOWN);
        } else if (action == MotionEvent.ACTION_CANCEL) {
            if (pointer >= 0) send(event, MotionEvent.ACTION_CANCEL);
            pointer = -1;
        } else if (action == MotionEvent.ACTION_MOVE && active >= 0) {
            send(event, MotionEvent.ACTION_MOVE);
        } else if ((action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_POINTER_UP) && active == index) {
            send(event, MotionEvent.ACTION_UP);
            pointer = -1;
        }
        return true;
    }

    @Override protected void onDetachedFromWindow() {
        pointer = -1;
        super.onDetachedFromWindow();
    }
}
