package app.typebridge;

import android.content.Context;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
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
    private View pendingClick;

    TypingSurface(Context context) { super(context); }

    // View posts ordinary button clicks. A new pointer may arrive before that post
    // is delivered. Finish a modifier after dispatching its up, before the next down.
    void bindModifier(View key) {
        int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        Runnable hold = () -> {
            if (key.isPressed() && key.isAttachedToWindow() && key.performLongClick()) key.setPressed(false);
        };
        key.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    v.setPressed(true);
                    if (v.isLongClickable()) v.postDelayed(hold, ViewConfiguration.getLongPressTimeout());
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (event.getX() < -slop || event.getX() > v.getWidth() + slop
                            || event.getY() < -slop || event.getY() > v.getHeight() + slop) v.setPressed(false);
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.removeCallbacks(hold);
                    if (event.getActionMasked() == MotionEvent.ACTION_UP && v.isPressed()) pendingClick = v;
                    v.setPressed(false);
                    break;
            }
            return true;
        });
    }

    private void send(MotionEvent source, int action) {
        // A layout switch creates unmeasured rows. Only pay for synchronous layout
        // when the next tap actually arrives before Android has drawn those rows.
        if (action == MotionEvent.ACTION_DOWN && getWidth() > 0 && getChildCount() > 0 && getChildAt(0).getWidth() == 0) {
            measure(MeasureSpec.makeMeasureSpec(getWidth(), MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
            layout(getLeft(), getTop(), getRight(), getTop() + getMeasuredHeight());
        }
        MotionEvent local = MotionEvent.obtain(downAt, source.getEventTime(), action, x, y, source.getMetaState());
        try { super.dispatchTouchEvent(local); }
        finally { local.recycle(); }
        View clicked = pendingClick;
        pendingClick = null;
        if (clicked != null) clicked.performClick();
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
        pendingClick = null;
        super.onDetachedFromWindow();
    }
}
