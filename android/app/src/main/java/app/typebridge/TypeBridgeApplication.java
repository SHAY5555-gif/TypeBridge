package app.typebridge;

import android.app.Application;

public final class TypeBridgeApplication extends Application {
    @Override public void onCreate() {
        super.onCreate();
        // A previous process may have stopped after committing a result and before cleaning its files.
        new Thread(() -> CaptureStorage.recover(this), "TypeBridgeCaptureRecovery").start();
    }
}
