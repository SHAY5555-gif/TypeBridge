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
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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

    // Express unambiguous Mandarin whole hours as clocks. Leave fractions, ranges and decimals alone.
    private static final Pattern WHOLE_HOUR = Pattern.compile(
            "(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|明早|今晚)(十[一二]?|[一二两兩三四五六七八九]|1[012]|0?[1-9])[点點]"
                    + "(?![半钟鐘刻多几幾零〇一二两兩三四五六七八九十0-9分差至到])");
    private static final Pattern CLOCK = Pattern.compile("(?<![0-9])([01]?[0-9]|2[0-3])[:：]([0-5][0-9])(?![0-9])");

    static String prepareClocks(String source) {
        Matcher m = WHOLE_HOUR.matcher(source);
        StringBuffer out = new StringBuffer();
        while (m.find()) {
            String hour = m.group(2);
            int n;
            if (hour.startsWith("十")) n = hour.length() == 1 ? 10 : 10 + "零一二".indexOf(hour.charAt(1));
            else if ("两".equals(hour) || "兩".equals(hour)) n = 2;
            else if (Character.isDigit(hour.charAt(0))) n = Integer.parseInt(hour);
            else n = "零一二三四五六七八九".indexOf(hour);
            m.appendReplacement(out, m.group(1) + n + ":00");
        }
        return m.appendTail(out).toString();
    }

    static boolean clocksPreserved(String source, String result) {
        Matcher expected = CLOCK.matcher(source);
        if (!expected.find()) return true;
        Matcher translated = CLOCK.matcher(prepareClocks(result));
        java.util.List<Integer> found = new java.util.ArrayList<>();
        while (translated.find()) found.add(Integer.parseInt(translated.group(1)) * 60 + Integer.parseInt(translated.group(2)));
        do {
            int minutes = Integer.parseInt(expected.group(1)) * 60 + Integer.parseInt(expected.group(2));
            if (!found.remove(Integer.valueOf(minutes))) return false;
        } while (expected.find());
        return true;
    }

    static String translate(String text) throws Exception {
        boolean hebrew = text.matches("(?s).*\\p{InHebrew}.*");
        boolean chinese = text.matches("(?s).*\\p{IsHan}.*");
        if (hebrew == chinese || text.length() > 4500) throw new IllegalArgumentException("OFFLINE_LANGUAGE");
        if (!Tasks.await(ready(), 4, TimeUnit.SECONDS)) throw new IllegalStateException("OFFLINE_NOT_READY");
        var config = new TranslatorOptions.Builder().setSourceLanguage(hebrew ? HE : ZH)
                .setTargetLanguage(hebrew ? ZH : HE).build();
        try (var translator = Translation.getClient(config)) {
            String source = chinese ? prepareClocks(text) : text;
            String result = Tasks.await(translator.translate(source), 20, TimeUnit.SECONDS);
            if (result == null || result.trim().isEmpty()) throw new java.io.IOException("EMPTY_TRANSLATION");
            if (!clocksPreserved(source, result)) throw new java.io.IOException("OFFLINE_CLOCK");
            return result.trim();
        }
    }

    static String error(Exception error) {
        if ("OFFLINE_CLOCK".equals(error.getMessage())) return "לא ניתן לאמת את השעה בתרגום. המקור נשמר";
        if ("OFFLINE_LANGUAGE".equals(error.getMessage())) return "בחרו טקסט בעברית או בסינית, עד 4,500 תווים";
        if ("OFFLINE_NOT_READY".equals(error.getMessage())) return "יש להוריד שפות מראש בהגדרות האפליקציה";
        return "התרגום במכשיר לא הושלם. המקור נשמר";
    }
}
