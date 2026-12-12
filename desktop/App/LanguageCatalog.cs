using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

namespace TypeBridge.Desktop;

public sealed record LanguageEntry(
    string Code,
    string Name,
    string HebrewName,
    string SearchTags,
    bool SpokenSupported = true,
    bool TargetSupported = true);

public static class LanguageCatalog
{
    public static IReadOnlyList<LanguageEntry> All { get; } = new LanguageEntry[]
    {
        new("auto", "Auto Detect", "זיהוי אוטומטי", "auto detect זיהוי אוטומטי", SpokenSupported: true, TargetSupported: false),
        new("he", "Hebrew", "עברית", "israel ישראל ivrit עברית"),
        new("en", "English", "אנגלית", "usa uk us britain australia india indian אנגלית"),
        new("ar", "Arabic", "ערבית", "middle east egypt levant gulf ערבית"),

        // Major global
        new("es", "Spanish", "ספרדית", "spain mexico latam latin america ספרד ספרדית"),
        new("fr", "French", "צרפתית", "france canada quebec צרפת צרפתית"),
        new("de", "German", "גרמנית", "germany austria switzerland גרמניה גרמנית"),
        new("ru", "Russian", "רוסית", "russia רוסיה רוסית"),
        new("pt", "Portuguese", "פורטוגזית", "brazil portugal ברזיל פורטוגל פורטוגזית"),
        new("it", "Italian", "איטלקית", "italy איטליה איטלקית"),
        new("zh", "Chinese (Mandarin)", "סינית (מנדרינית)", "china mandarin taiwan singapore סין סינית מנדרינית"),
        new("yue", "Cantonese", "קנטונזית", "hong kong הונג קונג קנטונזית"),
        new("ja", "Japanese", "יפנית", "japan יפן יפנית"),
        new("ko", "Korean", "קוריאנית", "korea south korea קוריאה קוריאנית"),

        // India & South Asia
        new("hi", "Hindi", "הינדי (הודו)", "india indian hindustani הודו הודית הינדי הינדית"),
        new("bn", "Bengali", "בנגלית", "india indian bangladesh bangla הודו הודית בנגלדש בנגלית"),
        new("ta", "Tamil", "טמילית", "india indian sri lanka sri lankan srilanka singapore הודו הודית סרי לנקה טמילית"),
        new("te", "Telugu", "טלוגו", "india indian andhra telangana הודו הודית טלוגו"),
        new("mr", "Marathi", "מראטהית", "india indian mumbai maharashtra הודו הודית מראטהית"),
        new("gu", "Gujarati", "גוג'ראטית", "india indian gujarat הודו הודית גוגראטית"),
        new("kn", "Kannada", "קנאדה", "india indian karnataka bengaluru הודו הודית קנאדה"),
        new("ml", "Malayalam", "מליאלאם", "india indian kerala הודו הודית מליאלאם"),
        new("pa", "Punjabi", "פנג'אבית", "india indian panjabi punjab pakistan הודו הודית פנגאבית"),
        new("ur", "Urdu", "אורדו", "india indian pakistan הודו הודית פקיסטן אורדו"),
        new("or", "Odia", "אודיה", "india indian oriya odisha הודו הודית אודיה"),
        new("as", "Assamese", "אסאמית", "india indian assam הודו הודית אסאמית"),
        new("ne", "Nepali", "נפאלית", "nepal india indian נפאל הודו נפאלית"),
        new("sa", "Sanskrit", "סנסקריט", "india indian הודו הודית סנסקריט"),
        new("sd", "Sindhi", "סינדהית", "india indian pakistan הודו סינדהית"),
        new("ks", "Kashmiri", "קשמירית", "india indian kashmir הודו קשמירית"),
        new("kok", "Konkani", "קונקנית", "india indian goa הודו קונקנית"),
        new("mai", "Maithili", "מאיטהילית", "india indian bihar הודו מאיטהילית"),
        new("doi", "Dogri", "דוגרי", "india indian jammu הודו דוגרי"),
        new("mni", "Manipuri (Meitei)", "מניפורית", "india indian manipur הודו מניפורית"),
        new("bho", "Bhojpuri", "בהוג'פורית", "india indian bihar הודו"),
        new("sat", "Santali", "סנטלית", "india indian הודו סנטלית"),
        new("brx", "Bodo", "בודו", "india indian assam הודו בודו"),

        // Sri Lanka (Tamil also listed above)
        new("si", "Sinhala", "סינהלית (סרי לנקה)", "sri lanka sri lankan srilanka srilankan sinhalese סרי לנקה סרי לנקית סינהלית סינהלה"),

        // Philippines
        new("fil", "Filipino / Tagalog", "פיליפינית / טאגאלוג", "philippines philippine tagalog filipino pilipino manila tl פיליפינים פיליפינית טאגאלוג"),
        new("ceb", "Cebuano", "סבואנו (פיליפינים)", "philippines philippine filipino bisaya visayan cebu פיליפינים סבואנו"),
        new("ilo", "Ilocano", "אילוקנו (פיליפינים)", "philippines philippine filipino ilokano פיליפינים אילוקנו"),
        new("hil", "Hiligaynon", "היליגאינון (פיליפינים)", "philippines philippine filipino ilonggo פיליפינים"),
        new("war", "Waray", "ווראי (פיליפינים)", "philippines philippine filipino winaray פיליפינים"),
        new("bik", "Bikol", "ביקול (פיליפינים)", "philippines philippine filipino bicol פיליפינים"),
        new("pam", "Kapampangan", "קפמפנגן (פיליפינים)", "philippines philippine filipino pampangan פיליפינים"),
        new("pag", "Pangasinan", "פנגסינן (פיליפינים)", "philippines philippine filipino פיליפינים"),

        // Southeast & East Asia / Pacific
        new("vi", "Vietnamese", "וייטנאמית", "vietnam וייטנאם וייטנאמית"),
        new("th", "Thai", "תאית", "thailand תאילנד תאית תאילנדית"),
        new("id", "Indonesian", "אינדונזית", "indonesia bahasa אינדונזיה אינדונזית"),
        new("ms", "Malay", "מלאית", "malaysia singapore brunei מלזיה מלאית"),
        new("jv", "Javanese", "ג'אוונית", "indonesia java"),
        new("su", "Sundanese", "סונדנית", "indonesia"),
        new("my", "Burmese", "בורמזית", "myanmar burma מיאנמר בורמזית"),
        new("km", "Khmer", "חמרית (קמבודית)", "cambodia קמבודיה חמרית קמבודית"),
        new("lo", "Lao", "לאית", "laos לאוס לאית"),
        new("dv", "Dhivehi", "דיבהי (מלדיביים)", "maldives divehi מלדיביים"),
        new("bo", "Tibetan", "טיבטית", "tibet טיבט טיבטית"),
        new("mn", "Mongolian", "מונגולית", "mongolia מונגוליה מונגולית"),
        new("mi", "Maori", "מאורית", "new zealand מאורית"),
        new("sm", "Samoan", "סמואית", "samoa"),
        new("to", "Tongan", "טונגנית", "tonga"),
        new("haw", "Hawaiian", "הוואית", "hawaii הוואי"),

        // Europe, Caucasus & Central Asia
        new("nl", "Dutch", "הולנדית", "netherlands belgium flemish הולנד הולנדית"),
        new("pl", "Polish", "פולנית", "poland פולין פולנית"),
        new("uk", "Ukrainian", "אוקראינית", "ukraine אוקראינה אוקראינית"),
        new("tr", "Turkish", "טורקית", "turkey turkiye טורקיה טורקית"),
        new("el", "Greek", "יוונית", "greece cyprus יוון יוונית"),
        new("cs", "Czech", "צ'כית", "czechia צכיה צכית"),
        new("sk", "Slovak", "סלובקית", "slovakia סלובקיה סלובקית"),
        new("ro", "Romanian", "רומנית", "romania moldova רומניה רומנית"),
        new("hu", "Hungarian", "הונגרית", "hungary הונגריה הונגרית"),
        new("bg", "Bulgarian", "בולגרית", "bulgaria בולגריה בולגרית"),
        new("sr", "Serbian", "סרבית", "serbia סרביה סרבית"),
        new("hr", "Croatian", "קרואטית", "croatia קרואטיה קרואטית"),
        new("bs", "Bosnian", "בוסנית", "bosnia בוסניה בוסנית"),
        new("sl", "Slovenian", "סלובנית", "slovenia slovene סלובניה סלובנית"),
        new("da", "Danish", "דנית", "denmark דנמרק דנית"),
        new("sv", "Swedish", "שוודית", "sweden שוודיה שוודית"),
        new("no", "Norwegian", "נורווגית", "norway bokmal נורווגיה נורווגית"),
        new("fi", "Finnish", "פינית", "finland פינלנד פינית"),
        new("et", "Estonian", "אסטונית", "estonia אסטוניה אסטונית"),
        new("lv", "Latvian", "לטבית", "latvia לטביה לטבית"),
        new("lt", "Lithuanian", "ליטאית", "lithuania ליטא ליטאית"),
        new("is", "Icelandic", "איסלנדית", "iceland איסלנד איסלנדית"),
        new("ga", "Irish", "אירית", "ireland gaelic אירלנד אירית"),
        new("cy", "Welsh", "וולשית", "wales וולשית"),
        new("gd", "Scottish Gaelic", "גאלית סקוטית", "scotland סקוטלנד"),
        new("ca", "Catalan", "קטלאנית", "catalonia spain קטלוניה קטלאנית"),
        new("eu", "Basque", "בסקית", "basque spain בסקית"),
        new("gl", "Galician", "גליסית", "galicia spain גליסית"),
        new("mt", "Maltese", "מלטזית", "malta מלטה מלטזית"),
        new("sq", "Albanian", "אלבנית", "albania kosovo אלבניה אלבנית"),
        new("mk", "Macedonian", "מקדונית", "north macedonia מקדונית"),
        new("be", "Belarusian", "בלארוסית", "belarus בלארוס בלארוסית"),
        new("hy", "Armenian", "ארמנית", "armenia ארמניה ארמנית"),
        new("ka", "Georgian", "גאורגית", "georgia גאורגיה גאורגית"),
        new("az", "Azerbaijani", "אזרית", "azerbaijan azeri אזרבייגן אזרית"),
        new("kk", "Kazakh", "קזחית", "kazakhstan קזחסטן קזחית"),
        new("uz", "Uzbek", "אוזבקית", "uzbekistan אוזבקיסטן אוזבקית"),
        new("ky", "Kyrgyz", "קירגיזית", "kyrgyzstan קירגיזסטן קירגיזית"),
        new("tg", "Tajik", "טג'יקית", "tajikistan טגיקיסטן"),
        new("tk", "Turkmen", "טורקמנית", "turkmenistan טורקמניסטן"),
        new("yi", "Yiddish", "יידיש", "jewish יידיש"),
        new("lb", "Luxembourgish", "לוקסמבורגית", "luxembourg לוקסמבורג"),

        // Middle East & Africa
        new("fa", "Persian (Farsi)", "פרסית", "iran afghanistan dari farsi איראן פרסית"),
        new("ku", "Kurdish", "כורדית", "kurdistan kurmanji sorani כורדיסטן כורדית"),
        new("ps", "Pashto", "פשטו", "afghanistan pakistan אפגניסטן פשטו"),
        new("am", "Amharic", "אמהרית", "ethiopia אתיופיה אמהרית"),
        new("ti", "Tigrinya", "טיגרינית", "eritrea ethiopia אריתריאה אתיופיה טיגרינית"),
        new("om", "Oromo", "אורומו", "ethiopia"),
        new("so", "Somali", "סומלית", "somalia סומליה סומלית"),
        new("sw", "Swahili", "סוואהילית", "kenya tanzania uganda africa סוואהילית"),
        new("zu", "Zulu", "זולו", "south africa זולו"),
        new("xh", "Xhosa", "קוסה", "south africa"),
        new("af", "Afrikaans", "אפריקאנס", "south africa אפריקאנס"),
        new("yo", "Yoruba", "יורובה", "nigeria יורובה"),
        new("ig", "Igbo", "איגבו", "nigeria"),
        new("ha", "Hausa", "האוסה", "nigeria niger"),
        new("mg", "Malagasy", "מלגשית", "madagascar מדגסקר"),
        new("rw", "Kinyarwanda", "קיניארואנדה", "rwanda רואנדה"),
        new("sn", "Shona", "שונה", "zimbabwe"),
        new("ny", "Chichewa", "צ'יצ'ווה", "malawi nyanja"),
        new("wo", "Wolof", "וולוף", "senegal"),
        new("lg", "Luganda", "לוגנדה", "uganda ganda"),
        new("ln", "Lingala", "לינגלה", "congo"),

        // Americas & Classical
        new("ht", "Haitian Creole", "קריאולית האיטית", "haiti האיטי"),
        new("qu", "Quechua", "קצ'ואה", "peru bolivia פרו"),
        new("gn", "Guarani", "גוארני", "paraguay פרגוואי"),
        new("la", "Latin", "לטינית", "classical לטינית"),
        new("eo", "Esperanto", "אספרנטו", "constructed אספרנטו"),
    };

    public static string FormatDisplay(LanguageEntry entry)
    {
        if (entry == null) return "";
        if (entry.Code == "auto") return "זיהוי אוטומטי (auto)";
        if (string.Equals(entry.HebrewName, entry.Name, StringComparison.OrdinalIgnoreCase))
            return $"{entry.Name} ({entry.Code})";
        return $"{entry.HebrewName} - {entry.Name} ({entry.Code})";
    }

    public static LanguageEntry FindByCodeOrLabel(string spec, bool allowAuto = true)
    {
        string trimmed = (spec ?? "").Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        foreach (var entry in All)
        {
            if (!allowAuto && !entry.TargetSupported) continue;
            if (allowAuto && !entry.SpokenSupported && !entry.TargetSupported) continue;
            if (string.Equals(entry.Code, trimmed, StringComparison.OrdinalIgnoreCase)
                || string.Equals(FormatDisplay(entry), trimmed, StringComparison.OrdinalIgnoreCase)
                || string.Equals(entry.Name, trimmed, StringComparison.OrdinalIgnoreCase)
                || string.Equals(entry.HebrewName, trimmed, StringComparison.OrdinalIgnoreCase))
            {
                return entry;
            }
        }
        return null;
    }

    public static string FormatCodeOrCustom(string spec, bool allowAuto = true)
    {
        var match = FindByCodeOrLabel(spec, allowAuto);
        return match != null ? FormatDisplay(match) : (spec ?? "").Trim();
    }

    public static string ResolveCodeOrCustom(string spec, bool allowAuto, string fallback)
    {
        string trimmed = (spec ?? "").Trim();
        if (string.IsNullOrEmpty(trimmed)) return fallback;
        if (!allowAuto && (string.Equals(trimmed, "auto", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "זיהוי אוטומטי", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "זיהוי אוטומטי (auto)", StringComparison.OrdinalIgnoreCase)))
        {
            return fallback;
        }
        var match = FindByCodeOrLabel(trimmed, allowAuto);
        if (match != null) return match.Code;
        if (string.Equals(trimmed, "tl", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "tagalog", StringComparison.OrdinalIgnoreCase))
        {
            return "fil";
        }
        if (trimmed.Length > 80 || !trimmed.Any(char.IsLetter)) return fallback;
        return trimmed;
    }

    public static IReadOnlyList<LanguageEntry> Search(string query, bool includeAuto = true)
    {
        string q = (query ?? "").Trim();
        var pool = All.Where(e => includeAuto ? e.SpokenSupported : e.TargetSupported);
        if (string.IsNullOrEmpty(q)) return pool.ToList();
        return pool.Where(e =>
            e.Code.Contains(q, StringComparison.OrdinalIgnoreCase)
            || e.Name.Contains(q, StringComparison.OrdinalIgnoreCase)
            || e.HebrewName.Contains(q, StringComparison.OrdinalIgnoreCase)
            || e.SearchTags.Contains(q, StringComparison.OrdinalIgnoreCase)
            || FormatDisplay(e).Contains(q, StringComparison.OrdinalIgnoreCase))
            .ToList();
    }

    public static void PopulateComboBox(ComboBox combo, bool includeAuto, string filter = "")
    {
        var items = Search(filter, includeAuto);
        combo.Items.Clear();
        foreach (var entry in items)
        {
            combo.Items.Add(new ComboBoxItem
            {
                Tag = entry.Code,
                Content = FormatDisplay(entry),
                FlowDirection = FlowDirection.RightToLeft,
            });
        }
    }
}
