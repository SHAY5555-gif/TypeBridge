package app.typebridge;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Shared world language catalog (~110+ languages + arbitrary custom language/dialect support)
 * for the TypeBridge Android app, IME keyboard, and Accessibility floating pill.
 */
final class LanguageCatalog {
    interface LanguageConsumer {
        void accept(String codeOrCustom);
    }

    static final class Entry {
        final String code;
        final String name;
        final String nativeName;
        final String hebrewName;
        final String region;
        final boolean spokenSupported;
        final boolean targetSupported;
        final String[] exactAliases;
        final String searchBlob;

        Entry(
                String code,
                String name,
                String nativeName,
                String hebrewName,
                String region,
                boolean spokenSupported,
                boolean targetSupported,
                String[] exactAliases,
                String[] searchTags) {
            this.code = code;
            this.name = name;
            this.nativeName = nativeName;
            this.hebrewName = hebrewName;
            this.region = region;
            this.spokenSupported = spokenSupported;
            this.targetSupported = targetSupported;
            this.exactAliases = exactAliases == null ? new String[0] : exactAliases;

            StringBuilder sb = new StringBuilder();
            appendLower(sb, code);
            appendLower(sb, name);
            appendLower(sb, nativeName);
            appendLower(sb, hebrewName);
            appendLower(sb, region);
            if (exactAliases != null) {
                for (String a : exactAliases) appendLower(sb, a);
            }
            if (searchTags != null) {
                for (String t : searchTags) appendLower(sb, t);
            }
            this.searchBlob = sb.toString();
        }

        private static void appendLower(StringBuilder sb, String value) {
            if (value == null || value.isEmpty()) return;
            if (sb.length() > 0) sb.append(' ');
            sb.append(value.toLowerCase(Locale.ROOT));
        }

        boolean matchesQuery(String lowerQuery) {
            if (lowerQuery == null || lowerQuery.isEmpty()) return true;
            String[] tokens = lowerQuery.trim().split("\\s+");
            for (String token : tokens) {
                if (!token.isEmpty() && !searchBlob.contains(token)) return false;
            }
            return true;
        }
    }

    static final List<Entry> WORLD_LANGUAGES = Arrays.asList(
        new Entry("auto", "Auto Detect", "Auto Detect", "זיהוי אוטומטי", "common", true, false,
            new String[]{"auto-detect", "detect", "זיהוי אוטומטי", "אוטומטי"},
            new String[]{"auto", "detect", "any"}),
        new Entry("he", "Hebrew", "עברית", "עברית", "common", true, true,
            new String[]{"hebrew", "iw", "heb", "he-il", "עברית"},
            new String[]{"israel", "ישראל", "hebrew", "ivrit"}),
        new Entry("en", "English", "English", "אנגלית", "common", true, true,
            new String[]{"english", "eng", "en-us", "en-gb", "en-au", "en-in", "אנגלית"},
            new String[]{"usa", "uk", "us", "britain", "australia", "india", "indian"}),
        new Entry("ar", "Arabic", "العربية", "ערבית", "common", true, true,
            new String[]{"arabic", "ara", "ar-sa", "ar-eg", "ar-il", "ערבית"},
            new String[]{"middle east", "levant", "gulf", "egypt"}),

        // Major global languages
        new Entry("es", "Spanish", "Español", "ספרדית", "europe", true, true,
            new String[]{"spanish", "spa", "castilian", "es-es", "es-mx", "es-419", "ספרדית"},
            new String[]{"spain", "mexico", "latam", "latin america"}),
        new Entry("fr", "French", "Français", "צרפתית", "europe", true, true,
            new String[]{"french", "fra", "fre", "fr-fr", "fr-ca", "צרפתית"},
            new String[]{"france", "canada", "quebec"}),
        new Entry("de", "German", "Deutsch", "גרמנית", "europe", true, true,
            new String[]{"german", "deu", "ger", "de-de", "de-at", "de-ch", "גרמנית"},
            new String[]{"germany", "austria", "switzerland"}),
        new Entry("ru", "Russian", "Русский", "רוסית", "europe", true, true,
            new String[]{"russian", "rus", "ru-ru", "רוסית"},
            new String[]{"russia"}),
        new Entry("pt", "Portuguese", "Português", "פורטוגזית", "europe", true, true,
            new String[]{"portuguese", "por", "pt-br", "pt-pt", "פורטוגזית"},
            new String[]{"brazil", "portugal", "ברזיל", "פורטוגל"}),
        new Entry("it", "Italian", "Italiano", "איטלקית", "europe", true, true,
            new String[]{"italian", "ita", "it-it", "איטלקית"},
            new String[]{"italy", "איטליה"}),
        new Entry("zh", "Chinese (Mandarin)", "中文 (普通话)", "סינית (מנדרינית)", "asia", true, true,
            new String[]{"chinese", "mandarin", "cmn", "zho", "zh-cn", "zh-hans", "zh-tw", "zh-hant", "סינית", "מנדרינית"},
            new String[]{"china", "taiwan", "singapore", "סין", "טייוואן"}),
        new Entry("yue", "Cantonese", "粵語", "קנטונזית", "asia", true, true,
            new String[]{"cantonese", "yue", "zh-hk", "קנטונזית"},
            new String[]{"hong kong", "guangdong", "הונג קונג"}),
        new Entry("ja", "Japanese", "日本語", "יפנית", "asia", true, true,
            new String[]{"japanese", "jpn", "ja-jp", "יפנית"},
            new String[]{"japan", "יפן"}),
        new Entry("ko", "Korean", "한국어", "קוריאנית", "asia", true, true,
            new String[]{"korean", "kor", "ko-kr", "קוריאנית"},
            new String[]{"korea", "south korea", "קוריאה"}),

        // Indian & South Asian languages
        new Entry("hi", "Hindi", "हिन्दी", "הינדי (הודו)", "india", true, true,
            new String[]{"hindi", "hin", "hi-in", "הינדי", "הינדית"},
            new String[]{"india", "indian", "hindustani", "הודו", "הודית"}),
        new Entry("bn", "Bengali", "বাংলা", "בנגלית", "india", true, true,
            new String[]{"bengali", "bangla", "ben", "bn-in", "bn-bd", "בנגלית", "בנגלי"},
            new String[]{"india", "indian", "bangladesh", "הודו", "הודית", "בנגלדש"}),
        new Entry("ta", "Tamil", "தமிழ்", "טמילית", "india", true, true,
            new String[]{"tamil", "tam", "ta-in", "ta-lk", "טמילית"},
            new String[]{"india", "indian", "sri lanka", "sri lankan", "srilanka", "singapore", "הודו", "הודית", "סרי לנקה", "סרי לנקית"}),
        new Entry("te", "Telugu", "తెలుగు", "טלוגו", "india", true, true,
            new String[]{"telugu", "tel", "te-in", "טלוגו"},
            new String[]{"india", "indian", "andhra", "telangana", "הודו", "הודית"}),
        new Entry("mr", "Marathi", "मराठी", "מראטהית", "india", true, true,
            new String[]{"marathi", "mar", "mr-in", "מראטהית", "מרטהית"},
            new String[]{"india", "indian", "mumbai", "maharashtra", "הודו", "הודית"}),
        new Entry("gu", "Gujarati", "ગુજરાતી", "גוג'ראטית", "india", true, true,
            new String[]{"gujarati", "guj", "gu-in", "גוג'ראטית", "גוגראטית"},
            new String[]{"india", "indian", "gujarat", "הודו", "הודית"}),
        new Entry("kn", "Kannada", "ಕನ್ನಡ", "קנאדה", "india", true, true,
            new String[]{"kannada", "kan", "kn-in", "קנאדה"},
            new String[]{"india", "indian", "karnataka", "bengaluru", "הודו", "הודית"}),
        new Entry("ml", "Malayalam", "മലയാളം", "מליאלאם", "india", true, true,
            new String[]{"malayalam", "mal", "ml-in", "מליאלאם"},
            new String[]{"india", "indian", "kerala", "הודו", "הודית"}),
        new Entry("pa", "Punjabi", "ਪੰਜਾਬੀ", "פנג'אבית", "india", true, true,
            new String[]{"punjabi", "panjabi", "pan", "pa-in", "pa-pk", "פנג'אבית", "פנגאבית"},
            new String[]{"india", "indian", "punjab", "pakistan", "הודו", "הודית"}),
        new Entry("ur", "Urdu", "اردو", "אורדו", "india", true, true,
            new String[]{"urdu", "urd", "ur-pk", "ur-in", "אורדו"},
            new String[]{"india", "indian", "pakistan", "הודו", "הודית", "פקיסטן"}),
        new Entry("or", "Odia", "ଓଡ଼ିଆ", "אודיה", "india", true, true,
            new String[]{"odia", "oriya", "ori", "ory", "or-in", "אודיה", "אוריה"},
            new String[]{"india", "indian", "odisha", "הודו", "הודית"}),
        new Entry("as", "Assamese", "অসমীয়া", "אסאמית", "india", true, true,
            new String[]{"assamese", "asm", "as-in", "אסאמית"},
            new String[]{"india", "indian", "assam", "הודו", "הודית"}),
        new Entry("ne", "Nepali", "नेपाली", "נפאלית", "india", true, true,
            new String[]{"nepali", "nep", "ne-np", "ne-in", "נפאלית"},
            new String[]{"nepal", "india", "indian", "נפאל", "הודו"}),
        new Entry("sa", "Sanskrit", "संस्कृतम्", "סנסקריט", "india", true, true,
            new String[]{"sanskrit", "san", "sa-in", "סנסקריט"},
            new String[]{"india", "indian", "הודו", "הודית"}),
        new Entry("sd", "Sindhi", "سنڌي", "סינדהית", "india", true, true,
            new String[]{"sindhi", "snd", "sd-in", "sd-pk", "סינדהית"},
            new String[]{"india", "indian", "pakistan", "הודו"}),
        new Entry("ks", "Kashmiri", "कॉशुर", "קשמירית", "india", true, true,
            new String[]{"kashmiri", "kas", "ks-in", "קשמירית"},
            new String[]{"india", "indian", "kashmir", "הודו"}),
        new Entry("kok", "Konkani", "कोंकणी", "קונקנית", "india", true, true,
            new String[]{"konkani", "kok", "kok-in", "קונקנית"},
            new String[]{"india", "indian", "goa", "הודו"}),
        new Entry("mai", "Maithili", "मैथिली", "מאיטהילית", "india", true, true,
            new String[]{"maithili", "mai", "mai-in", "מאיטהילית"},
            new String[]{"india", "indian", "bihar", "הודו"}),
        new Entry("doi", "Dogri", "डोगरी", "דוגרי", "india", true, true,
            new String[]{"dogri", "doi", "doi-in", "דוגרי"},
            new String[]{"india", "indian", "jammu", "הודו"}),
        new Entry("mni", "Manipuri (Meitei)", "মৈতৈলোন্", "מניפורית", "india", true, true,
            new String[]{"manipuri", "meitei", "mni", "mni-in", "מניפורית"},
            new String[]{"india", "indian", "manipur", "הודו"}),
        new Entry("bho", "Bhojpuri", "भोजपुरी", "בהוג'פורית", "india", true, true,
            new String[]{"bhojpuri", "bho", "bho-in", "בהוג'פורית"},
            new String[]{"india", "indian", "bihar", "הודו"}),
        new Entry("sat", "Santali", "ᱥᱟᱱᱛᱟᱲᱤ", "סנטלית", "india", true, true,
            new String[]{"santali", "sat", "sat-in", "סנטלית"},
            new String[]{"india", "indian", "הודו"}),
        new Entry("brx", "Bodo", "बर'", "בודו", "india", true, true,
            new String[]{"bodo", "brx", "brx-in", "בודו"},
            new String[]{"india", "indian", "assam", "הודו"}),

        // Sri Lankan languages (Tamil is listed above and matched in Sri Lanka filter too)
        new Entry("si", "Sinhala", "සිංහල", "סינהלית (סרי לנקה)", "sri_lanka", true, true,
            new String[]{"sinhala", "sinhalese", "sin", "si-lk", "סינהלית", "סינהלה"},
            new String[]{"sri lanka", "sri lankan", "srilanka", "srilankan", "סרי לנקה", "סרי לנקית"}),

        // Philippine languages
        new Entry("fil", "Filipino / Tagalog", "Filipino / Tagalog", "פיליפינית / טאגאלוג", "philippines", true, true,
            new String[]{"filipino", "tagalog", "tl", "tgl", "fil-ph", "tl-ph", "pilipino", "פיליפינית", "טאגאלוג"},
            new String[]{"philippines", "philippine", "manila", "פיליפינים"}),
        new Entry("ceb", "Cebuano", "Binisaya / Cebuano", "סבואנו (פיליפינים)", "philippines", true, true,
            new String[]{"cebuano", "bisaya", "visayan", "ceb", "ceb-ph", "סבואנו"},
            new String[]{"philippines", "philippine", "filipino", "cebu", "פיליפינים"}),
        new Entry("ilo", "Ilocano", "Ilokano", "אילוקנו (פיליפינים)", "philippines", true, true,
            new String[]{"ilocano", "ilokano", "ilo", "ilo-ph", "אילוקנו"},
            new String[]{"philippines", "philippine", "filipino", "פיליפינים"}),
        new Entry("hil", "Hiligaynon", "Hiligaynon / Ilonggo", "היליגאינון (פיליפינים)", "philippines", true, true,
            new String[]{"hiligaynon", "ilonggo", "hil", "hil-ph", "היליגאינון"},
            new String[]{"philippines", "philippine", "filipino", "פיליפינים"}),
        new Entry("war", "Waray", "Winaray", "ווראי (פיליפינים)", "philippines", true, true,
            new String[]{"waray", "winaray", "war", "war-ph", "ווראי"},
            new String[]{"philippines", "philippine", "filipino", "פיליפינים"}),
        new Entry("bik", "Bikol", "Bikol", "ביקול (פיליפינים)", "philippines", true, true,
            new String[]{"bikol", "bicol", "bik", "bik-ph", "ביקול"},
            new String[]{"philippines", "philippine", "filipino", "פיליפינים"}),
        new Entry("pam", "Kapampangan", "Kapampangan", "קפמפנגן (פיליפינים)", "philippines", true, true,
            new String[]{"kapampangan", "pampangan", "pam", "pam-ph"},
            new String[]{"philippines", "philippine", "filipino", "פיליפינים"}),
        new Entry("pag", "Pangasinan", "Pangasinan", "פנגסינן (פיליפינים)", "philippines", true, true,
            new String[]{"pangasinan", "pag", "pag-ph"},
            new String[]{"philippines", "philippine", "filipino", "פיליפינים"}),

        // Southeast & East Asia / Pacific
        new Entry("vi", "Vietnamese", "Tiếng Việt", "וייטנאמית", "asia", true, true,
            new String[]{"vietnamese", "vie", "vi-vn", "וייטנאמית"},
            new String[]{"vietnam", "וייטנאם"}),
        new Entry("th", "Thai", "ไทย", "תאית", "asia", true, true,
            new String[]{"thai", "tha", "th-th", "תאית", "תאילנדית"},
            new String[]{"thailand", "תאילנד"}),
        new Entry("id", "Indonesian", "Bahasa Indonesia", "אינדונזית", "asia", true, true,
            new String[]{"indonesian", "ind", "id-id", "bahasa indonesia", "אינדונזית"},
            new String[]{"indonesia", "אינדונזיה"}),
        new Entry("ms", "Malay", "Bahasa Melayu", "מלאית", "asia", true, true,
            new String[]{"malay", "msa", "zsm", "ms-my", "מלאית"},
            new String[]{"malaysia", "singapore", "brunei", "מלזיה"}),
        new Entry("jv", "Javanese", "Basa Jawa", "ג'אוונית", "asia", true, true,
            new String[]{"javanese", "jav", "jv-id", "ג'אוונית"},
            new String[]{"indonesia", "java"}),
        new Entry("su", "Sundanese", "Basa Sunda", "סונדנית", "asia", true, true,
            new String[]{"sundanese", "sun", "su-id", "סונדנית"},
            new String[]{"indonesia"}),
        new Entry("my", "Burmese", "မြန်မာဘာသာ", "בורמזית", "asia", true, true,
            new String[]{"burmese", "myanmar", "mya", "my-mm", "בורמזית"},
            new String[]{"myanmar", "burma", "מיאנמר"}),
        new Entry("km", "Khmer", "ភាសាខ្មែរ", "חמרית (קמבודית)", "asia", true, true,
            new String[]{"khmer", "cambodian", "khm", "km-kh", "חמרית", "קמבודית"},
            new String[]{"cambodia", "קמבודיה"}),
        new Entry("lo", "Lao", "ລາວ", "לאית", "asia", true, true,
            new String[]{"lao", "lo-la", "לאית"},
            new String[]{"laos", "לאוס"}),
        new Entry("dv", "Dhivehi", "ދިވެހި", "דיבהי (מלדיביים)", "asia", true, true,
            new String[]{"dhivehi", "divehi", "maldivian", "div", "dv-mv"},
            new String[]{"maldives", "מלדיביים"}),
        new Entry("bo", "Tibetan", "བོད་སྐད་", "טיבטית", "asia", true, true,
            new String[]{"tibetan", "bod", "bo-cn", "טיבטית"},
            new String[]{"tibet"}),
        new Entry("mn", "Mongolian", "Монгол", "מונגולית", "asia", true, true,
            new String[]{"mongolian", "mon", "mn-mn", "מונגולית"},
            new String[]{"mongolia", "מונגוליה"}),
        new Entry("mi", "Maori", "Te Reo Māori", "מאורית", "asia", true, true,
            new String[]{"maori", "mri", "mi-nz", "מאורית"},
            new String[]{"new zealand"}),
        new Entry("sm", "Samoan", "Gagana Samoa", "סמואית", "asia", true, true,
            new String[]{"samoan", "smo", "sm-ws"},
            new String[]{"samoa"}),
        new Entry("to", "Tongan", "Lea Faka-Tonga", "טונגנית", "asia", true, true,
            new String[]{"tongan", "ton", "to-to"},
            new String[]{"tonga"}),
        new Entry("haw", "Hawaiian", "Ōlelo Hawaiʻi", "הוואית", "asia", true, true,
            new String[]{"hawaiian", "haw", "haw-us"},
            new String[]{"hawaii"}),

        // Europe & Caucasus & Central Asia
        new Entry("nl", "Dutch", "Nederlands", "הולנדית", "europe", true, true,
            new String[]{"dutch", "flemish", "nld", "nl-nl", "nl-be", "הולנדית"},
            new String[]{"netherlands", "belgium", "הולנד", "בלגיה"}),
        new Entry("pl", "Polish", "Polski", "פולנית", "europe", true, true,
            new String[]{"polish", "pol", "pl-pl", "פולנית"},
            new String[]{"poland", "פולין"}),
        new Entry("uk", "Ukrainian", "Українська", "אוקראינית", "europe", true, true,
            new String[]{"ukrainian", "ukr", "uk-ua", "אוקראינית"},
            new String[]{"ukraine", "אוקראינה"}),
        new Entry("tr", "Turkish", "Türkçe", "טורקית", "europe", true, true,
            new String[]{"turkish", "tur", "tr-tr", "טורקית"},
            new String[]{"turkey", "turkiye", "טורקיה"}),
        new Entry("el", "Greek", "Ελληνικά", "יוונית", "europe", true, true,
            new String[]{"greek", "ell", "el-gr", "יוונית"},
            new String[]{"greece", "cyprus", "יוון", "קפריסין"}),
        new Entry("cs", "Czech", "Čeština", "צ'כית", "europe", true, true,
            new String[]{"czech", "ces", "cs-cz", "צ'כית"},
            new String[]{"czechia", "צ'כיה"}),
        new Entry("sk", "Slovak", "Slovenčina", "סלובקית", "europe", true, true,
            new String[]{"slovak", "slk", "sk-sk", "סלובקית"},
            new String[]{"slovakia", "סלובקיה"}),
        new Entry("ro", "Romanian", "Română", "רומנית", "europe", true, true,
            new String[]{"romanian", "ron", "ro-ro", "רומנית"},
            new String[]{"romania", "moldova", "רומניה"}),
        new Entry("hu", "Hungarian", "Magyar", "הונגרית", "europe", true, true,
            new String[]{"hungarian", "hun", "hu-hu", "הונגרית"},
            new String[]{"hungary", "הונגריה"}),
        new Entry("bg", "Bulgarian", "Български", "בולגרית", "europe", true, true,
            new String[]{"bulgarian", "bul", "bg-bg", "בולגרית"},
            new String[]{"bulgaria", "בולגריה"}),
        new Entry("sr", "Serbian", "Српски", "סרבית", "europe", true, true,
            new String[]{"serbian", "srp", "sr-rs", "סרבית"},
            new String[]{"serbia", "סרביה"}),
        new Entry("hr", "Croatian", "Hrvatski", "קרואטית", "europe", true, true,
            new String[]{"croatian", "hrv", "hr-hr", "קרואטית"},
            new String[]{"croatia", "קרואטיה"}),
        new Entry("bs", "Bosnian", "Bosanski", "בוסנית", "europe", true, true,
            new String[]{"bosnian", "bos", "bs-ba", "בוסנית"},
            new String[]{"bosnia"}),
        new Entry("sl", "Slovenian", "Slovenščina", "סלובנית", "europe", true, true,
            new String[]{"slovenian", "slovene", "slv", "sl-si", "סלובנית"},
            new String[]{"slovenia", "סלובניה"}),
        new Entry("da", "Danish", "Dansk", "דנית", "europe", true, true,
            new String[]{"danish", "dan", "da-dk", "דנית"},
            new String[]{"denmark", "דנמרק"}),
        new Entry("sv", "Swedish", "Svenska", "שוודית", "europe", true, true,
            new String[]{"swedish", "swe", "sv-se", "שוודית"},
            new String[]{"sweden", "שוודיה"}),
        new Entry("no", "Norwegian", "Norsk", "נורווגית", "europe", true, true,
            new String[]{"norwegian", "bokmal", "nb", "nn", "nor", "nb-no", "no-no", "נורווגית"},
            new String[]{"norway", "נורווגיה"}),
        new Entry("fi", "Finnish", "Suomi", "פינית", "europe", true, true,
            new String[]{"finnish", "fin", "fi-fi", "פינית"},
            new String[]{"finland", "פינלנד"}),
        new Entry("et", "Estonian", "Eesti", "אסטונית", "europe", true, true,
            new String[]{"estonian", "est", "et-ee", "אסטונית"},
            new String[]{"estonia"}),
        new Entry("lv", "Latvian", "Latviešu", "לטבית", "europe", true, true,
            new String[]{"latvian", "lav", "lv-lv", "לטבית"},
            new String[]{"latvia"}),
        new Entry("lt", "Lithuanian", "Lietuvių", "ליטאית", "europe", true, true,
            new String[]{"lithuanian", "lit", "lt-lt", "ליטאית"},
            new String[]{"lithuania"}),
        new Entry("is", "Icelandic", "Íslenska", "איסלנדית", "europe", true, true,
            new String[]{"icelandic", "isl", "is-is", "איסלנדית"},
            new String[]{"iceland"}),
        new Entry("ga", "Irish", "Gaeilge", "אירית", "europe", true, true,
            new String[]{"irish", "gaelic", "gle", "ga-ie", "אירית"},
            new String[]{"ireland", "אירלנד"}),
        new Entry("cy", "Welsh", "Cymraeg", "וולשית", "europe", true, true,
            new String[]{"welsh", "cym", "cy-gb", "וולשית"},
            new String[]{"wales"}),
        new Entry("gd", "Scottish Gaelic", "Gàidhlig", "גאלית סקוטית", "europe", true, true,
            new String[]{"scottish gaelic", "gla", "gd-gb"},
            new String[]{"scotland"}),
        new Entry("ca", "Catalan", "Català", "קטלאנית", "europe", true, true,
            new String[]{"catalan", "cat", "ca-es", "קטלאנית"},
            new String[]{"catalonia", "spain"}),
        new Entry("eu", "Basque", "Euskara", "בסקית", "europe", true, true,
            new String[]{"basque", "eus", "eu-es", "בסקית"},
            new String[]{"basque", "spain"}),
        new Entry("gl", "Galician", "Galego", "גליסית", "europe", true, true,
            new String[]{"galician", "glg", "gl-es", "גליסית"},
            new String[]{"galicia", "spain"}),
        new Entry("mt", "Maltese", "Malti", "מלטזית", "europe", true, true,
            new String[]{"maltese", "mlt", "mt-mt", "מלטזית"},
            new String[]{"malta"}),
        new Entry("sq", "Albanian", "Shqip", "אלבנית", "europe", true, true,
            new String[]{"albanian", "sqi", "sq-al", "אלבנית"},
            new String[]{"albania", "kosovo"}),
        new Entry("mk", "Macedonian", "Македонски", "מקדונית", "europe", true, true,
            new String[]{"macedonian", "mkd", "mk-mk", "מקדונית"},
            new String[]{"north macedonia"}),
        new Entry("be", "Belarusian", "Беларуская", "בלארוסית", "europe", true, true,
            new String[]{"belarusian", "bel", "be-by", "בלארוסית"},
            new String[]{"belarus"}),
        new Entry("hy", "Armenian", "Հայերեն", "ארמנית", "europe", true, true,
            new String[]{"armenian", "hye", "hy-am", "ארמנית"},
            new String[]{"armenia", "ארמניה"}),
        new Entry("ka", "Georgian", "ქართული", "גאורגית", "europe", true, true,
            new String[]{"georgian", "kat", "ka-ge", "גאורגית"},
            new String[]{"georgia", "גאורגיה"}),
        new Entry("az", "Azerbaijani", "Azərbaycan", "אזרית", "europe", true, true,
            new String[]{"azerbaijani", "azeri", "aze", "az-az", "אזרית"},
            new String[]{"azerbaijan", "אזרבייג'ן"}),
        new Entry("kk", "Kazakh", "Қазақша", "קזחית", "europe", true, true,
            new String[]{"kazakh", "kaz", "kk-kz", "קזחית"},
            new String[]{"kazakhstan"}),
        new Entry("uz", "Uzbek", "Oʻzbekcha", "אוזבקית", "europe", true, true,
            new String[]{"uzbek", "uzb", "uz-uz", "אוזבקית"},
            new String[]{"uzbekistan"}),
        new Entry("ky", "Kyrgyz", "Кыргызча", "קירגיזית", "europe", true, true,
            new String[]{"kyrgyz", "kir", "ky-kg", "קירגיזית"},
            new String[]{"kyrgyzstan"}),
        new Entry("tg", "Tajik", "Тоҷикӣ", "טג'יקית", "europe", true, true,
            new String[]{"tajik", "tgk", "tg-tj", "טג'יקית"},
            new String[]{"tajikistan"}),
        new Entry("tk", "Turkmen", "Türkmençe", "טורקמנית", "europe", true, true,
            new String[]{"turkmen", "tuk", "tk-tm", "טורקמנית"},
            new String[]{"turkmenistan"}),
        new Entry("yi", "Yiddish", "ייִדיש", "יידיש", "europe", true, true,
            new String[]{"yiddish", "yid", "יידיש"},
            new String[]{"jewish"}),
        new Entry("lb", "Luxembourgish", "Lëtzebuergesch", "לוקסמבורגית", "europe", true, true,
            new String[]{"luxembourgish", "ltz", "lb-lu"},
            new String[]{"luxembourg"}),

        // Middle East & Africa
        new Entry("fa", "Persian (Farsi)", "فارسی", "פרסית", "mideast_africa", true, true,
            new String[]{"persian", "farsi", "fas", "fa-ir", "פרסית"},
            new String[]{"iran", "afghanistan", "dari", "איראן"}),
        new Entry("ku", "Kurdish", "Kurdî / کوردی", "כורדית", "mideast_africa", true, true,
            new String[]{"kurdish", "kurmanji", "sorani", "ckb", "kmr", "kur", "כורדית"},
            new String[]{"kurdistan"}),
        new Entry("ps", "Pashto", "پښتو", "פשטו", "mideast_africa", true, true,
            new String[]{"pashto", "pushto", "pus", "ps-af", "פשטו"},
            new String[]{"afghanistan", "pakistan"}),
        new Entry("am", "Amharic", "አማርኛ", "אמהרית", "mideast_africa", true, true,
            new String[]{"amharic", "amh", "am-et", "אמהרית"},
            new String[]{"ethiopia", "אתיופיה"}),
        new Entry("ti", "Tigrinya", "ትግርኛ", "טיגרינית", "mideast_africa", true, true,
            new String[]{"tigrinya", "tir", "ti-et", "ti-er", "טיגרינית"},
            new String[]{"eritrea", "ethiopia"}),
        new Entry("om", "Oromo", "Afaan Oromoo", "אורומו", "mideast_africa", true, true,
            new String[]{"oromo", "orm", "om-et"},
            new String[]{"ethiopia"}),
        new Entry("so", "Somali", "Soomaali", "סומלית", "mideast_africa", true, true,
            new String[]{"somali", "som", "so-so", "סומלית"},
            new String[]{"somalia"}),
        new Entry("sw", "Swahili", "Kiswahili", "סוואהילית", "mideast_africa", true, true,
            new String[]{"swahili", "kiswahili", "swa", "sw-ke", "sw-tz", "סוואהילית"},
            new String[]{"kenya", "tanzania", "uganda", "africa"}),
        new Entry("zu", "Zulu", "isiZulu", "זולו", "mideast_africa", true, true,
            new String[]{"zulu", "isizulu", "zul", "zu-za", "זולו"},
            new String[]{"south africa"}),
        new Entry("xh", "Xhosa", "isiXhosa", "קוסה", "mideast_africa", true, true,
            new String[]{"xhosa", "isixhosa", "xho", "xh-za"},
            new String[]{"south africa"}),
        new Entry("af", "Afrikaans", "Afrikaans", "אפריקאנס", "mideast_africa", true, true,
            new String[]{"afrikaans", "afr", "af-za", "אפריקאנס"},
            new String[]{"south africa"}),
        new Entry("yo", "Yoruba", "Yorùbá", "יורובה", "mideast_africa", true, true,
            new String[]{"yoruba", "yor", "yo-ng"},
            new String[]{"nigeria"}),
        new Entry("ig", "Igbo", "Igbo", "איגבו", "mideast_africa", true, true,
            new String[]{"igbo", "ibo", "ig-ng"},
            new String[]{"nigeria"}),
        new Entry("ha", "Hausa", "Hausa", "האוסה", "mideast_africa", true, true,
            new String[]{"hausa", "hau", "ha-ng"},
            new String[]{"nigeria", "niger"}),
        new Entry("mg", "Malagasy", "Malagasy", "מלגשית", "mideast_africa", true, true,
            new String[]{"malagasy", "mlg", "mg-mg"},
            new String[]{"madagascar"}),
        new Entry("rw", "Kinyarwanda", "Ikinyarwanda", "קיניארואנדה", "mideast_africa", true, true,
            new String[]{"kinyarwanda", "kin", "rw-rw"},
            new String[]{"rwanda"}),
        new Entry("sn", "Shona", "chiShona", "שונה", "mideast_africa", true, true,
            new String[]{"shona", "sna", "sn-zw"},
            new String[]{"zimbabwe"}),
        new Entry("ny", "Chichewa", "Chichewa", "צ'יצ'ווה", "mideast_africa", true, true,
            new String[]{"chichewa", "nyanja", "nya", "ny-mw"},
            new String[]{"malawi"}),
        new Entry("wo", "Wolof", "Wolof", "וולוף", "mideast_africa", true, true,
            new String[]{"wolof", "wol", "wo-sn"},
            new String[]{"senegal"}),
        new Entry("lg", "Luganda", "Luganda", "לוגנדה", "mideast_africa", true, true,
            new String[]{"luganda", "ganda", "lug", "lg-ug"},
            new String[]{"uganda"}),
        new Entry("ln", "Lingala", "Lingála", "לינגלה", "mideast_africa", true, true,
            new String[]{"lingala", "lin", "ln-cd"},
            new String[]{"congo"}),

        // Americas & Classical / Constructed
        new Entry("ht", "Haitian Creole", "Kreyòl Ayisyen", "קריאולית האיטית", "americas", true, true,
            new String[]{"haitian", "haitian creole", "hat", "ht-ht"},
            new String[]{"haiti"}),
        new Entry("qu", "Quechua", "Runa Simi", "קצ'ואה", "americas", true, true,
            new String[]{"quechua", "que", "qu-pe"},
            new String[]{"peru", "bolivia"}),
        new Entry("gn", "Guarani", "Avañeʼẽ", "גוארני", "americas", true, true,
            new String[]{"guarani", "grn", "gn-py"},
            new String[]{"paraguay"}),
        new Entry("la", "Latin", "Latina", "לטינית", "americas", true, true,
            new String[]{"latin", "lat", "לטינית"},
            new String[]{"classical"}),
        new Entry("eo", "Esperanto", "Esperanto", "אספרנטו", "americas", true, true,
            new String[]{"esperanto", "epo", "אספרנטו"},
            new String[]{"constructed"})
    );

    private static final String[] LEGACY_SPOKEN = {"he", "en", "ar", "auto"};
    private static final String[] LEGACY_TARGET = {"en", "he", "ar", "es", "fr", "de", "ru"};
    private static final Map<String, Entry> BY_EXACT = new LinkedHashMap<>();

    static {
        for (Entry entry : WORLD_LANGUAGES) {
            putExact(entry.code, entry);
            putExact(entry.name, entry);
            putExact(entry.nativeName, entry);
            putExact(entry.hebrewName, entry);
            for (String alias : entry.exactAliases) {
                putExact(alias, entry);
            }
        }
    }

    private static void putExact(String key, Entry entry) {
        if (key == null) return;
        String norm = key.trim().toLowerCase(Locale.ROOT);
        if (!norm.isEmpty() && !BY_EXACT.containsKey(norm)) {
            BY_EXACT.put(norm, entry);
        }
    }

    private LanguageCatalog() {}

    static Entry findExact(String raw) {
        if (raw == null) return null;
        String norm = raw.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
        return norm.isEmpty() ? null : BY_EXACT.get(norm);
    }

    static String resolveCodeOrCustom(String raw, boolean allowAuto, String fallback) {
        String cleaned = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (cleaned.isEmpty() || cleaned.length() > 80) return fallback;
        for (int i = 0; i < cleaned.length(); i++) {
            char c = cleaned.charAt(i);
            if (c < 0x20 || c == '<' || c == '>' || c == '`' || c == '{' || c == '}' || c == '[' || c == ']') {
                return fallback;
            }
        }
        Entry exact = findExact(cleaned);
        if (exact != null) {
            if (!allowAuto && "auto".equals(exact.code)) return fallback;
            return exact.code;
        }
        if ("auto".equalsIgnoreCase(cleaned) || "auto-detect".equalsIgnoreCase(cleaned) || "detect".equalsIgnoreCase(cleaned)) {
            return allowAuto ? "auto" : fallback;
        }
        boolean hasLetter = false;
        for (int i = 0; i < cleaned.length(); i++) {
            if (Character.isLetter(cleaned.charAt(i))) {
                hasLetter = true;
                break;
            }
        }
        return hasLetter ? cleaned : fallback;
    }

    static String getSpokenLanguage(SharedPreferences prefs) {
        if (prefs.contains("language-code")) {
            return resolveCodeOrCustom(prefs.getString("language-code", "he"), true, "he");
        }
        try {
            int legacyIdx = prefs.getInt("language", 0);
            return (legacyIdx >= 0 && legacyIdx < LEGACY_SPOKEN.length) ? LEGACY_SPOKEN[legacyIdx] : "he";
        } catch (ClassCastException ignored) {
            return resolveCodeOrCustom(prefs.getString("language", "he"), true, "he");
        }
    }

    static void setSpokenLanguage(SharedPreferences prefs, String spec) {
        String resolved = resolveCodeOrCustom(spec, true, "he");
        SharedPreferences.Editor ed = prefs.edit().putString("language-code", resolved);
        for (int i = 0; i < LEGACY_SPOKEN.length; i++) {
            if (LEGACY_SPOKEN[i].equalsIgnoreCase(resolved)) {
                ed.putInt("language", i);
                break;
            }
        }
        ed.apply();
    }

    static String getTargetLanguage(SharedPreferences prefs) {
        if (prefs.contains("target-code")) {
            return resolveCodeOrCustom(prefs.getString("target-code", "en"), false, "en");
        }
        int legacyIdx = prefs.getInt("target", 0);
        return (legacyIdx >= 0 && legacyIdx < LEGACY_TARGET.length) ? LEGACY_TARGET[legacyIdx] : "en";
    }

    static void setTargetLanguage(SharedPreferences prefs, String spec) {
        String resolved = resolveCodeOrCustom(spec, false, "en");
        SharedPreferences.Editor ed = prefs.edit().putString("target-code", resolved);
        for (int i = 0; i < LEGACY_TARGET.length; i++) {
            if (LEGACY_TARGET[i].equalsIgnoreCase(resolved)) {
                ed.putInt("target", i);
                break;
            }
        }
        ed.apply();
    }

    static String shortLabel(String spec) {
        Entry entry = findExact(spec);
        if (entry != null) {
            if ("auto".equals(entry.code)) return "זיהוי שפה";
            if (entry.hebrewName != null && !entry.hebrewName.isEmpty()) return entry.hebrewName;
            return entry.name;
        }
        return (spec == null || spec.trim().isEmpty()) ? "עברית" : spec.trim();
    }

    static String displayLabel(String spec) {
        Entry entry = findExact(spec);
        if (entry != null) {
            if ("auto".equals(entry.code)) return "זיהוי אוטומטי (Auto)";
            if (entry.hebrewName != null && !entry.hebrewName.isEmpty() && !entry.hebrewName.equals(entry.name)) {
                return entry.hebrewName + " - " + entry.name;
            }
            return entry.name;
        }
        return (spec == null || spec.trim().isEmpty()) ? "" : spec.trim();
    }

    static List<Entry> search(String query, boolean includeAuto, String regionFilter) {
        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        List<Entry> results = new ArrayList<>();
        for (Entry entry : WORLD_LANGUAGES) {
            if (!includeAuto && !entry.targetSupported) continue;
            if (includeAuto && !entry.spokenSupported) continue;
            if (regionFilter != null && !regionFilter.isEmpty() && !"all".equals(regionFilter)) {
                boolean matchesRegion = regionFilter.equals(entry.region);
                if ("sri_lanka".equals(regionFilter) && ("si".equals(entry.code) || "ta".equals(entry.code))) {
                    matchesRegion = true;
                }
                if ("common".equals(regionFilter) && ("he".equals(entry.code) || "en".equals(entry.code)
                        || "zh".equals(entry.code)
                        || "ar".equals(entry.code) || "es".equals(entry.code) || "fr".equals(entry.code)
                        || "de".equals(entry.code) || "ru".equals(entry.code) || "hi".equals(entry.code)
                        || "si".equals(entry.code) || "fil".equals(entry.code) || "ta".equals(entry.code)
                        || "auto".equals(entry.code))) {
                    matchesRegion = true;
                }
                if (!matchesRegion) continue;
            }
            if (!entry.matchesQuery(q)) continue;
            results.add(entry);
        }
        if (regionFilter == null || regionFilter.isEmpty() || "common".equals(regionFilter) || "all".equals(regionFilter)) {
            results.sort(java.util.Comparator.comparingInt(entry -> switch (entry.code) {
                case "he" -> includeAuto ? 0 : 1;
                case "en" -> includeAuto ? 1 : 0;
                case "zh" -> 2;
                default -> 3;
            }));
        }
        return results;
    }

    static String formatElapsedSeconds(long totalSeconds) {
        long safe = Math.max(0L, totalSeconds);
        long hours = safe / 3600L;
        long mins = (safe % 3600L) / 60L;
        long secs = safe % 60L;
        if (hours > 0) {
            return String.format(Locale.US, "%d:%02d:%02d", hours, mins, secs);
        }
        return String.format(Locale.US, "%02d:%02d", mins, secs);
    }

    static AlertDialog pickerDialog(
            Context context,
            BridgeUi ui,
            String titleText,
            String currentSpec,
            boolean allowAuto,
            LanguageConsumer onSelected) {
        LinearLayout root = ui.column();
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setPadding(ui.dp(18), ui.dp(16), ui.dp(18), ui.dp(14));
        root.setBackgroundColor(BridgeUi.PAPER);

        TextView title = ui.text(titleText, 20, BridgeUi.INK);
        title.setTypeface(ui.medium);
        // A bottom dialog button can fall behind the IME on short displays.
        LinearLayout heading = ui.row();
        heading.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button cancel = ui.button("ביטול", null, false);
        cancel.setMinWidth(ui.dp(64));
        cancel.setMinHeight(ui.dp(48));
        heading.addView(cancel);
        heading.setPadding(0, 0, 0, ui.dp(8));
        root.addView(heading);

        EditText searchBox = ui.field("חיפוש שפה, מדינה או קוד", 1);
        searchBox.setSingleLine(true);
        searchBox.setMinHeight(ui.dp(44));
        LinearLayout.LayoutParams searchLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        searchLp.bottomMargin = ui.dp(8);
        root.addView(searchBox, searchLp);

        HorizontalScrollView chipScroll = new HorizontalScrollView(context);
        chipScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout chipRow = ui.row();
        chipScroll.addView(chipRow);
        LinearLayout.LayoutParams chipLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        chipLp.bottomMargin = ui.dp(8);
        root.addView(chipScroll, chipLp);

        ScrollView listScroll = new ScrollView(context);
        LinearLayout listColumn = ui.column();
        listScroll.addView(listColumn);
        LinearLayout.LayoutParams listLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ui.dp(320));
        root.addView(listScroll, listLp);

        final AlertDialog dialog = new AlertDialog.Builder(context)
                .setView(root)
                .create();
        cancel.setOnClickListener(v -> dialog.cancel());

        final String[] activeRegion = {"all"};
        final String[][] regionFilters = {
            {"all", "כל השפות"},
            {"common", "נפוצות"},
            {"india", "הודו (India)"},
            {"sri_lanka", "סרי לנקה"},
            {"philippines", "פיליפינים"},
            {"asia", "אסיה"},
            {"europe", "אירופה"},
            {"mideast_africa", "מזה\"ת ואפריקה"}
        };

        final Runnable[] renderRef = new Runnable[1];
        Runnable renderChips = () -> {
            chipRow.removeAllViews();
            for (String[] rf : regionFilters) {
                boolean selected = rf[0].equals(activeRegion[0]);
                Button chip = ui.button(rf[1], null, selected);
                chip.setTextSize(12.5f);
                chip.setPadding(ui.dp(12), ui.dp(5), ui.dp(12), ui.dp(5));
                chip.setOnClickListener(v -> {
                    activeRegion[0] = rf[0];
                    if (renderRef[0] != null) renderRef[0].run();
                });
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.setMarginEnd(ui.dp(6));
                chipRow.addView(chip, lp);
            }
        };

        Runnable renderList = () -> {
            renderChips.run();
            listColumn.removeAllViews();
            String q = searchBox.getText() == null ? "" : searchBox.getText().toString().trim();
            List<Entry> matches = search(q, allowAuto, activeRegion[0]);

            String fallback = allowAuto ? "he" : "en";
            if (!q.isEmpty()) {
                String candidateCustom = resolveCodeOrCustom(q, allowAuto, "");
                if (!candidateCustom.isEmpty() && findExact(q) == null) {
                    Button customBtn = ui.button("בחירה בשפה מותאמת אישית: \"" + candidateCustom + "\"", null, true);
                    customBtn.setTextSize(13.5f);
                    customBtn.setOnClickListener(v -> {
                        dialog.dismiss();
                        onSelected.accept(candidateCustom);
                    });
                    LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    cLp.bottomMargin = ui.dp(8);
                    listColumn.addView(customBtn, cLp);
                }
            }

            if (matches.isEmpty()) {
                TextView empty = ui.text("לא נמצאה התאמה ברשימה. אפשר להקליד למעלה כל שם שפה, ניב או קוד ISO/BCP-47 ולבחור בשפה מותאמת אישית.", 13, BridgeUi.MUTED);
                empty.setPadding(ui.dp(4), ui.dp(8), ui.dp(4), ui.dp(8));
                listColumn.addView(empty);
            } else {
                String normalizedCurrent = resolveCodeOrCustom(currentSpec, allowAuto, fallback);
                for (Entry entry : matches) {
                    boolean selected = entry.code.equalsIgnoreCase(normalizedCurrent);
                    LinearLayout item = ui.row();
                    item.setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10));
                    item.setBackground(ui.surface(selected ? BridgeUi.LAVENDER : Color.WHITE, 12));
                    item.setOnClickListener(v -> {
                        dialog.dismiss();
                        onSelected.accept(entry.code);
                    });

                    LinearLayout labels = ui.column();
                    String primaryTitle = (entry.hebrewName != null && !entry.hebrewName.isEmpty() && !entry.hebrewName.equals(entry.name))
                            ? (entry.hebrewName + "  (" + entry.name + ")")
                            : entry.name;
                    TextView main = ui.text(primaryTitle, 14, selected ? BridgeUi.ACCENT : BridgeUi.INK);
                    main.setTypeface(selected ? ui.medium : ui.regular);
                    labels.addView(main);

                    String sub = entry.nativeName + "  [" + entry.code + "]";
                    TextView subView = ui.text(sub, 11, BridgeUi.MUTED);
                    labels.addView(subView);

                    item.addView(labels, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                    if (selected) {
                        TextView check = ui.text("✓", 16, BridgeUi.ACCENT);
                        check.setGravity(Gravity.CENTER);
                        item.addView(check, new LinearLayout.LayoutParams(ui.dp(24), ViewGroup.LayoutParams.WRAP_CONTENT));
                    }
                    LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    rowLp.bottomMargin = ui.dp(6);
                    listColumn.addView(item, rowLp);
                }
            }
        };
        renderRef[0] = renderList;

        searchBox.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                renderList.run();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        renderList.run();
        return dialog;
    }
}
