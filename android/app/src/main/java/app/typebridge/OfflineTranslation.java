package app.typebridge;

import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.util.concurrent.TimeUnit;

/** Downloads happen only from the preparation button. The offline action never falls back to a server. */
final class OfflineTranslation {
    static final String ATTRIBUTION = "Powered by Google Translate";
    private static final String HE = TranslateLanguage.HEBREW;
    private static final String ZH = TranslateLanguage.CHINESE;

    private static TranslateRemoteModel model(String code) {
        return new TranslateRemoteModel.Builder(code).build();
    }

    static Task<Void> prepare() {
        var manager = RemoteModelManager.getInstance();
        var conditions = new DownloadConditions.Builder().build();
        return Tasks.whenAll(manager.download(model(HE), conditions), manager.download(model(ZH), conditions));
    }

    static Task<Boolean> ready() {
        var m = RemoteModelManager.getInstance();
        return Tasks.whenAllSuccess(m.isModelDownloaded(model(HE)), m.isModelDownloaded(model(ZH)))
                .continueWith(t -> t.isSuccessful() && t.getResult().stream().allMatch(Boolean.TRUE::equals));
    }

    static String translate(String text) throws Exception {
        boolean hebrew = text.matches("(?s).*\\p{InHebrew}.*");
        boolean chinese = text.matches("(?s).*\\p{IsHan}.*");
        if (hebrew == chinese || text.length() > 4500) throw new IllegalArgumentException("OFFLINE_LANGUAGE");
        if (!Tasks.await(ready(), 4, TimeUnit.SECONDS)) throw new IllegalStateException("OFFLINE_NOT_READY");
        var config = new TranslatorOptions.Builder().setSourceLanguage(hebrew ? HE : ZH)
                .setTargetLanguage(hebrew ? ZH : HE).build();
        try (var translator = Translation.getClient(config)) {
            String result = Tasks.await(translator.translate(text), 20, TimeUnit.SECONDS);
            if (result == null || result.trim().isEmpty()) throw new java.io.IOException("EMPTY_TRANSLATION");
            return result.trim();
        }
    }

    static String error(Exception error) {
        if ("OFFLINE_LANGUAGE".equals(error.getMessage())) return "בחרו טקסט בעברית או בסינית, עד 4,500 תווים";
        if ("OFFLINE_NOT_READY".equals(error.getMessage())) return "יש להוריד שפות מראש בהגדרות האפליקציה";
        return "התרגום במכשיר לא הושלם. המקור נשמר";
    }
}
