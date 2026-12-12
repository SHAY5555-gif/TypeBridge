// World language catalog and resolver shared across local and cloud TypeBridge servers.
// Contains no external dependencies so it runs identically in packaged desktop builds and Vercel.

export const WORLD_LANGUAGES = [
  { code: 'auto', bcp47: '', name: 'Auto Detect', nativeName: 'Auto Detect', hebrewName: 'זיהוי אוטומטי', spokenSupported: true, targetSupported: false, exactAliases: ['auto-detect', 'detect', 'זיהוי אוטומטי', 'אוטומטי'], searchTags: ['auto', 'detect', 'any'] },
  { code: 'he', bcp47: 'he-IL', elevenlabsCode: 'heb', name: 'Hebrew', nativeName: 'עברית', hebrewName: 'עברית', exactAliases: ['hebrew', 'iw', 'heb', 'he-il', 'עברית'], searchTags: ['israel', 'ישראל', 'hebrew', 'ivrit'] },
  { code: 'en', bcp47: 'en-US', elevenlabsCode: 'eng', name: 'English', nativeName: 'English', hebrewName: 'אנגלית', exactAliases: ['english', 'eng', 'en-us', 'en-gb', 'en-au', 'en-in', 'אנגלית'], searchTags: ['usa', 'uk', 'us', 'britain', 'australia', 'india', 'indian'] },
  { code: 'ar', bcp47: 'ar-SA', elevenlabsCode: 'ara', name: 'Arabic', nativeName: 'العربية', hebrewName: 'ערבית', exactAliases: ['arabic', 'ara', 'ar-sa', 'ar-eg', 'ar-il', 'ערבית'], searchTags: ['middle east', 'levant', 'gulf', 'egypt'] },

  // Major global languages
  { code: 'es', bcp47: 'es-ES', elevenlabsCode: 'spa', name: 'Spanish', nativeName: 'Español', hebrewName: 'ספרדית', exactAliases: ['spanish', 'spa', 'castilian', 'es-es', 'es-mx', 'es-419', 'ספרדית'], searchTags: ['spain', 'mexico', 'latam', 'latin america'] },
  { code: 'fr', bcp47: 'fr-FR', elevenlabsCode: 'fra', name: 'French', nativeName: 'Français', hebrewName: 'צרפתית', exactAliases: ['french', 'fra', 'fre', 'fr-fr', 'fr-ca', 'צרפתית'], searchTags: ['france', 'canada', 'quebec'] },
  { code: 'de', bcp47: 'de-DE', elevenlabsCode: 'deu', name: 'German', nativeName: 'Deutsch', hebrewName: 'גרמנית', exactAliases: ['german', 'deu', 'ger', 'de-de', 'de-at', 'de-ch', 'גרמנית'], searchTags: ['germany', 'austria', 'switzerland'] },
  { code: 'ru', bcp47: 'ru-RU', elevenlabsCode: 'rus', name: 'Russian', nativeName: 'Русский', hebrewName: 'רוסית', exactAliases: ['russian', 'rus', 'ru-ru', 'רוסית'], searchTags: ['russia'] },
  { code: 'pt', bcp47: 'pt-BR', elevenlabsCode: 'por', name: 'Portuguese', nativeName: 'Português', hebrewName: 'פורטוגזית', exactAliases: ['portuguese', 'por', 'pt-br', 'pt-pt', 'פורטוגזית'], searchTags: ['brazil', 'portugal', 'ברזיל', 'פורטוגל'] },
  { code: 'it', bcp47: 'it-IT', elevenlabsCode: 'ita', name: 'Italian', nativeName: 'Italiano', hebrewName: 'איטלקית', exactAliases: ['italian', 'ita', 'it-it', 'איטלקית'], searchTags: ['italy', 'איטליה'] },
  { code: 'zh', bcp47: 'cmn-Hans-CN', elevenlabsCode: 'zho', name: 'Chinese (Mandarin)', nativeName: '中文 (普通话)', hebrewName: 'סינית (מנדרינית)', exactAliases: ['chinese', 'mandarin', 'cmn', 'zho', 'zh-cn', 'zh-hans', 'zh-tw', 'zh-hant', 'סינית', 'מנדרינית'], searchTags: ['china', 'taiwan', 'singapore', 'סין', 'טייוואן'] },
  { code: 'yue', bcp47: 'yue-Hant-HK', elevenlabsCode: 'yue', name: 'Cantonese', nativeName: '粵語', hebrewName: 'קנטונזית', exactAliases: ['cantonese', 'yue', 'zh-hk', 'קנטונזית'], searchTags: ['hong kong', 'guangdong', 'הונג קונג'] },
  { code: 'ja', bcp47: 'ja-JP', elevenlabsCode: 'jpn', name: 'Japanese', nativeName: '日本語', hebrewName: 'יפנית', exactAliases: ['japanese', 'jpn', 'ja-jp', 'יפנית'], searchTags: ['japan', 'יפן'] },
  { code: 'ko', bcp47: 'ko-KR', elevenlabsCode: 'kor', name: 'Korean', nativeName: '한국어', hebrewName: 'קוריאנית', exactAliases: ['korean', 'kor', 'ko-kr', 'קוריאנית'], searchTags: ['korea', 'south korea', 'קוריאה'] },

  // Indian & South Asian languages
  { code: 'hi', bcp47: 'hi-IN', elevenlabsCode: 'hin', name: 'Hindi', nativeName: 'हिन्दी', hebrewName: 'הינדי (הודו)', exactAliases: ['hindi', 'hin', 'hi-in', 'הינדי', 'הינדית'], searchTags: ['india', 'indian', 'hindustani', 'הודו', 'הודית'] },
  { code: 'bn', bcp47: 'bn-IN', elevenlabsCode: 'ben', name: 'Bengali', nativeName: 'বাংলা', hebrewName: 'בנגלית', exactAliases: ['bengali', 'bangla', 'ben', 'bn-in', 'bn-bd', 'בנגלית', 'בנגלי'], searchTags: ['india', 'indian', 'bangladesh', 'הודו', 'הודית', 'בנגלדש'] },
  { code: 'ta', bcp47: 'ta-IN', elevenlabsCode: 'tam', name: 'Tamil', nativeName: 'தமிழ்', hebrewName: 'טמילית', exactAliases: ['tamil', 'tam', 'ta-in', 'ta-lk', 'טמילית'], searchTags: ['india', 'indian', 'sri lanka', 'sri lankan', 'srilanka', 'singapore', 'הודו', 'הודית', 'סרי לנקה'] },
  { code: 'te', bcp47: 'te-IN', elevenlabsCode: 'tel', name: 'Telugu', nativeName: 'తెలుగు', hebrewName: 'טלוגו', exactAliases: ['telugu', 'tel', 'te-in', 'טלוגו'], searchTags: ['india', 'indian', 'andhra', 'telangana', 'הודו', 'הודית'] },
  { code: 'mr', bcp47: 'mr-IN', elevenlabsCode: 'mar', name: 'Marathi', nativeName: 'मराठी', hebrewName: 'מראטהית', exactAliases: ['marathi', 'mar', 'mr-in', 'מראטהית', 'מרטהית'], searchTags: ['india', 'indian', 'mumbai', 'maharashtra', 'הודו', 'הודית'] },
  { code: 'gu', bcp47: 'gu-IN', elevenlabsCode: 'guj', name: 'Gujarati', nativeName: 'ગુજરાતી', hebrewName: 'גוג\'ראטית', exactAliases: ['gujarati', 'guj', 'gu-in', 'גוג\'ראטית', 'גוגראטית'], searchTags: ['india', 'indian', 'gujarat', 'הודו', 'הודית'] },
  { code: 'kn', bcp47: 'kn-IN', elevenlabsCode: 'kan', name: 'Kannada', nativeName: 'ಕನ್ನಡ', hebrewName: 'קנאדה', exactAliases: ['kannada', 'kan', 'kn-in', 'קנאדה'], searchTags: ['india', 'indian', 'karnataka', 'bengaluru', 'הודו', 'הודית'] },
  { code: 'ml', bcp47: 'ml-IN', elevenlabsCode: 'mal', name: 'Malayalam', nativeName: 'മലയാളം', hebrewName: 'מליאלאם', exactAliases: ['malayalam', 'mal', 'ml-in', 'מליאלאם'], searchTags: ['india', 'indian', 'kerala', 'הודו', 'הודית'] },
  { code: 'pa', bcp47: 'pa-Guru-IN', elevenlabsCode: 'pan', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', hebrewName: 'פנג\'אבית', exactAliases: ['punjabi', 'panjabi', 'pan', 'pa-in', 'pa-pk', 'פנג\'אבית', 'פנגאבית'], searchTags: ['india', 'indian', 'punjab', 'pakistan', 'הודו', 'הודית'] },
  { code: 'ur', bcp47: 'ur-PK', elevenlabsCode: 'urd', name: 'Urdu', nativeName: 'اردو', hebrewName: 'אורדו', exactAliases: ['urdu', 'urd', 'ur-pk', 'ur-in', 'אורדו'], searchTags: ['india', 'indian', 'pakistan', 'הודו', 'הודית', 'פקיסטן'] },
  { code: 'or', bcp47: 'or-IN', elevenlabsCode: 'ori', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', hebrewName: 'אודיה', exactAliases: ['odia', 'oriya', 'ori', 'ory', 'or-in', 'אודיה', 'אוריה'], searchTags: ['india', 'indian', 'odisha', 'הודו', 'הודית'] },
  { code: 'as', bcp47: 'as-IN', elevenlabsCode: 'asm', name: 'Assamese', nativeName: 'অসমীয়া', hebrewName: 'אסאמית', exactAliases: ['assamese', 'asm', 'as-in', 'אסאמית'], searchTags: ['india', 'indian', 'assam', 'הודו', 'הודית'] },
  { code: 'ne', bcp47: 'ne-NP', elevenlabsCode: 'nep', name: 'Nepali', nativeName: 'नेपाली', hebrewName: 'נפאלית', exactAliases: ['nepali', 'nep', 'ne-np', 'ne-in', 'נפאלית'], searchTags: ['nepal', 'india', 'indian', 'נפאל', 'הודו'] },
  { code: 'sa', bcp47: 'sa-IN', elevenlabsCode: 'san', name: 'Sanskrit', nativeName: 'संस्कृतम्', hebrewName: 'סנסקריט', exactAliases: ['sanskrit', 'san', 'sa-in', 'סנסקריט'], searchTags: ['india', 'indian', 'הודו', 'הודית'] },
  { code: 'sd', bcp47: 'sd-IN', elevenlabsCode: 'snd', name: 'Sindhi', nativeName: 'سنڌي', hebrewName: 'סינדהית', exactAliases: ['sindhi', 'snd', 'sd-in', 'sd-pk', 'סינדהית'], searchTags: ['india', 'indian', 'pakistan', 'הודו'] },
  { code: 'ks', bcp47: 'ks-IN', elevenlabsCode: 'kas', name: 'Kashmiri', nativeName: 'कॉशुर', hebrewName: 'קשמירית', exactAliases: ['kashmiri', 'kas', 'ks-in', 'קשמירית'], searchTags: ['india', 'indian', 'kashmir', 'הודו'] },
  { code: 'kok', bcp47: 'kok-IN', elevenlabsCode: 'kok', name: 'Konkani', nativeName: 'कोंकणी', hebrewName: 'קונקנית', exactAliases: ['konkani', 'kok', 'kok-in', 'קונקנית'], searchTags: ['india', 'indian', 'goa', 'הודו'] },
  { code: 'mai', bcp47: 'mai-IN', elevenlabsCode: 'mai', name: 'Maithili', nativeName: 'मैथिली', hebrewName: 'מאיטהילית', exactAliases: ['maithili', 'mai', 'mai-in', 'מאיטהילית'], searchTags: ['india', 'indian', 'bihar', 'הודו'] },
  { code: 'doi', bcp47: 'doi-IN', elevenlabsCode: 'doi', name: 'Dogri', nativeName: 'डोगरी', hebrewName: 'דוגרי', exactAliases: ['dogri', 'doi', 'doi-in', 'דוגרי'], searchTags: ['india', 'indian', 'jammu', 'הודו'] },
  { code: 'mni', bcp47: 'mni-IN', elevenlabsCode: 'mni', name: 'Manipuri (Meitei)', nativeName: 'মৈতৈলোন্', hebrewName: 'מניפורית', exactAliases: ['manipuri', 'meitei', 'mni', 'mni-in', 'מניפורית'], searchTags: ['india', 'indian', 'manipur', 'הודו'] },
  { code: 'bho', bcp47: 'bho-IN', elevenlabsCode: 'bho', name: 'Bhojpuri', nativeName: 'भोजपुरी', hebrewName: 'בהוג\'פורית', exactAliases: ['bhojpuri', 'bho', 'bho-in', 'בהוג\'פורית'], searchTags: ['india', 'indian', 'bihar', 'הודו'] },
  { code: 'sat', bcp47: 'sat-IN', elevenlabsCode: 'sat', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', hebrewName: 'סנטלית', exactAliases: ['santali', 'sat', 'sat-in', 'סנטלית'], searchTags: ['india', 'indian', 'הודו'] },
  { code: 'brx', bcp47: 'brx-IN', elevenlabsCode: 'brx', name: 'Bodo', nativeName: 'बर\'', hebrewName: 'בודו', exactAliases: ['bodo', 'brx', 'brx-in', 'בודו'], searchTags: ['india', 'indian', 'assam', 'הודו'] },

  // Sri Lankan languages (Tamil is already listed above)
  { code: 'si', bcp47: 'si-LK', elevenlabsCode: 'sin', name: 'Sinhala', nativeName: 'සිංහල', hebrewName: 'סינהלית (סרי לנקה)', exactAliases: ['sinhala', 'sinhalese', 'sin', 'si-lk', 'סינהלית', 'סינהלה'], searchTags: ['sri lanka', 'sri lankan', 'srilanka', 'srilankan', 'סרי לנקה', 'סרי לנקית'] },

  // Philippine languages
  { code: 'fil', bcp47: 'fil-PH', elevenlabsCode: 'fil', name: 'Filipino / Tagalog', nativeName: 'Filipino / Tagalog', hebrewName: 'פיליפינית / טאגאלוג', exactAliases: ['filipino', 'tagalog', 'tl', 'tgl', 'fil-ph', 'tl-ph', 'pilipino', 'פיליפינית', 'טאגאלוג'], searchTags: ['philippines', 'philippine', 'manila', 'פיליפינים'] },
  { code: 'ceb', bcp47: 'ceb-PH', elevenlabsCode: 'ceb', name: 'Cebuano', nativeName: 'Binisaya / Cebuano', hebrewName: 'סבואנו (פיליפינים)', exactAliases: ['cebuano', 'bisaya', 'visayan', 'ceb', 'ceb-ph', 'סבואנו'], searchTags: ['philippines', 'philippine', 'filipino', 'cebu', 'פיליפינים'] },
  { code: 'ilo', bcp47: 'ilo-PH', elevenlabsCode: 'ilo', name: 'Ilocano', nativeName: 'Ilokano', hebrewName: 'אילוקנו (פיליפינים)', exactAliases: ['ilocano', 'ilokano', 'ilo', 'ilo-ph', 'אילוקנו'], searchTags: ['philippines', 'philippine', 'filipino', 'פיליפינים'] },
  { code: 'hil', bcp47: 'hil-PH', elevenlabsCode: 'hil', name: 'Hiligaynon', nativeName: 'Hiligaynon / Ilonggo', hebrewName: 'היליגאינון (פיליפינים)', exactAliases: ['hiligaynon', 'ilonggo', 'hil', 'hil-ph', 'היליגאינון'], searchTags: ['philippines', 'philippine', 'filipino', 'פיליפינים'] },
  { code: 'war', bcp47: 'war-PH', elevenlabsCode: 'war', name: 'Waray', nativeName: 'Winaray', hebrewName: 'ווראי (פיליפינים)', exactAliases: ['waray', 'winaray', 'war', 'war-ph', 'ווראי'], searchTags: ['philippines', 'philippine', 'filipino', 'פיליפינים'] },
  { code: 'bik', bcp47: 'bik-PH', elevenlabsCode: 'bik', name: 'Bikol', nativeName: 'Bikol', hebrewName: 'ביקול (פיליפינים)', exactAliases: ['bikol', 'bicol', 'bik', 'bik-ph', 'ביקול'], searchTags: ['philippines', 'philippine', 'filipino', 'פיליפינים'] },
  { code: 'pam', bcp47: 'pam-PH', elevenlabsCode: 'pam', name: 'Kapampangan', nativeName: 'Kapampangan', hebrewName: 'קפמפנגן (פיליפינים)', exactAliases: ['kapampangan', 'pampangan', 'pam', 'pam-ph'], searchTags: ['philippines', 'philippine', 'filipino', 'פיליפינים'] },
  { code: 'pag', bcp47: 'pag-PH', elevenlabsCode: 'pag', name: 'Pangasinan', nativeName: 'Pangasinan', hebrewName: 'פנגסינן (פיליפינים)', exactAliases: ['pangasinan', 'pag', 'pag-ph'], searchTags: ['philippines', 'philippine', 'filipino', 'פיליפינים'] },

  // Southeast & East Asia / Pacific
  { code: 'vi', bcp47: 'vi-VN', elevenlabsCode: 'vie', name: 'Vietnamese', nativeName: 'Tiếng Việt', hebrewName: 'וייטנאמית', exactAliases: ['vietnamese', 'vie', 'vi-vn', 'וייטנאמית'], searchTags: ['vietnam', 'וייטנאם'] },
  { code: 'th', bcp47: 'th-TH', elevenlabsCode: 'tha', name: 'Thai', nativeName: 'ไทย', hebrewName: 'תאית', exactAliases: ['thai', 'tha', 'th-th', 'תאית', 'תאילנדית'], searchTags: ['thailand', 'תאילנד'] },
  { code: 'id', bcp47: 'id-ID', elevenlabsCode: 'ind', name: 'Indonesian', nativeName: 'Bahasa Indonesia', hebrewName: 'אינדונזית', exactAliases: ['indonesian', 'ind', 'id-id', 'bahasa indonesia', 'אינדונזית'], searchTags: ['indonesia', 'אינדונזיה'] },
  { code: 'ms', bcp47: 'ms-MY', elevenlabsCode: 'msa', name: 'Malay', nativeName: 'Bahasa Melayu', hebrewName: 'מלאית', exactAliases: ['malay', 'msa', 'zsm', 'ms-my', 'מלאית'], searchTags: ['malaysia', 'singapore', 'brunei', 'מלזיה'] },
  { code: 'jv', bcp47: 'jv-ID', elevenlabsCode: 'jav', name: 'Javanese', nativeName: 'Basa Jawa', hebrewName: 'ג\'אוונית', exactAliases: ['javanese', 'jav', 'jv-id', 'ג\'אוונית'], searchTags: ['indonesia', 'java'] },
  { code: 'su', bcp47: 'su-ID', elevenlabsCode: 'sun', name: 'Sundanese', nativeName: 'Basa Sunda', hebrewName: 'סונדנית', exactAliases: ['sundanese', 'sun', 'su-id', 'סונדנית'], searchTags: ['indonesia'] },
  { code: 'my', bcp47: 'my-MM', elevenlabsCode: 'mya', name: 'Burmese', nativeName: 'မြန်မာဘာသာ', hebrewName: 'בורמזית', exactAliases: ['burmese', 'myanmar', 'mya', 'my-mm', 'בורמזית'], searchTags: ['myanmar', 'burma', 'מיאנמר'] },
  { code: 'km', bcp47: 'km-KH', elevenlabsCode: 'khm', name: 'Khmer', nativeName: 'ភាសាខ្មែរ', hebrewName: 'חמרית (קמבודית)', exactAliases: ['khmer', 'cambodian', 'khm', 'km-kh', 'חמרית', 'קמבודית'], searchTags: ['cambodia', 'קמבודיה'] },
  { code: 'lo', bcp47: 'lo-LA', elevenlabsCode: 'lao', name: 'Lao', nativeName: 'ລາວ', hebrewName: 'לאית', exactAliases: ['lao', 'lo-la', 'לאית'], searchTags: ['laos', 'לאוס'] },
  { code: 'dv', bcp47: 'dv-MV', elevenlabsCode: 'div', name: 'Dhivehi', nativeName: 'ދިވެހި', hebrewName: 'דיבהי (מלדיביים)', exactAliases: ['dhivehi', 'divehi', 'maldivian', 'div', 'dv-mv'], searchTags: ['maldives', 'מלדיביים'] },
  { code: 'bo', bcp47: 'bo-CN', elevenlabsCode: 'bod', name: 'Tibetan', nativeName: 'བོད་སྐད་', hebrewName: 'טיבטית', exactAliases: ['tibetan', 'bod', 'bo-cn', 'טיבטית'], searchTags: ['tibet'] },
  { code: 'mn', bcp47: 'mn-MN', elevenlabsCode: 'mon', name: 'Mongolian', nativeName: 'Монгол', hebrewName: 'מונגולית', exactAliases: ['mongolian', 'mon', 'mn-mn', 'מונגולית'], searchTags: ['mongolia', 'מונגוליה'] },
  { code: 'mi', bcp47: 'mi-NZ', elevenlabsCode: 'mri', name: 'Maori', nativeName: 'Te Reo Māori', hebrewName: 'מאורית', exactAliases: ['maori', 'mri', 'mi-nz', 'מאורית'], searchTags: ['new zealand'] },
  { code: 'sm', bcp47: 'sm-WS', elevenlabsCode: 'smo', name: 'Samoan', nativeName: 'Gagana Samoa', hebrewName: 'סמואית', exactAliases: ['samoan', 'smo', 'sm-ws'], searchTags: ['samoa'] },
  { code: 'to', bcp47: 'to-TO', elevenlabsCode: 'ton', name: 'Tongan', nativeName: 'Lea Faka-Tonga', hebrewName: 'טונגנית', exactAliases: ['tongan', 'ton', 'to-to'], searchTags: ['tonga'] },
  { code: 'haw', bcp47: 'haw-US', elevenlabsCode: 'haw', name: 'Hawaiian', nativeName: 'Ōlelo Hawaiʻi', hebrewName: 'הוואית', exactAliases: ['hawaiian', 'haw', 'haw-us'], searchTags: ['hawaii'] },

  // Europe & Caucasus & Central Asia
  { code: 'nl', bcp47: 'nl-NL', elevenlabsCode: 'nld', name: 'Dutch', nativeName: 'Nederlands', hebrewName: 'הולנדית', exactAliases: ['dutch', 'flemish', 'nld', 'nl-nl', 'nl-be', 'הולנדית'], searchTags: ['netherlands', 'belgium', 'הולנד', 'בלגיה'] },
  { code: 'pl', bcp47: 'pl-PL', elevenlabsCode: 'pol', name: 'Polish', nativeName: 'Polski', hebrewName: 'פולנית', exactAliases: ['polish', 'pol', 'pl-pl', 'פולנית'], searchTags: ['poland', 'פולין'] },
  { code: 'uk', bcp47: 'uk-UA', elevenlabsCode: 'ukr', name: 'Ukrainian', nativeName: 'Українська', hebrewName: 'אוקראינית', exactAliases: ['ukrainian', 'ukr', 'uk-ua', 'אוקראינית'], searchTags: ['ukraine', 'אוקראינה'] },
  { code: 'tr', bcp47: 'tr-TR', elevenlabsCode: 'tur', name: 'Turkish', nativeName: 'Türkçe', hebrewName: 'טורקית', exactAliases: ['turkish', 'tur', 'tr-tr', 'טורקית'], searchTags: ['turkey', 'turkiye', 'טורקיה'] },
  { code: 'el', bcp47: 'el-GR', elevenlabsCode: 'ell', name: 'Greek', nativeName: 'Ελληνικά', hebrewName: 'יוונית', exactAliases: ['greek', 'ell', 'el-gr', 'יוונית'], searchTags: ['greece', 'cyprus', 'יוון', 'קפריסין'] },
  { code: 'cs', bcp47: 'cs-CZ', elevenlabsCode: 'ces', name: 'Czech', nativeName: 'Čeština', hebrewName: 'צ\'כית', exactAliases: ['czech', 'ces', 'cs-cz', 'צ\'כית'], searchTags: ['czechia', 'צ\'כיה'] },
  { code: 'sk', bcp47: 'sk-SK', elevenlabsCode: 'slk', name: 'Slovak', nativeName: 'Slovenčina', hebrewName: 'סלובקית', exactAliases: ['slovak', 'slk', 'sk-sk', 'סלובקית'], searchTags: ['slovakia', 'סלובקיה'] },
  { code: 'ro', bcp47: 'ro-RO', elevenlabsCode: 'ron', name: 'Romanian', nativeName: 'Română', hebrewName: 'רומנית', exactAliases: ['romanian', 'ron', 'ro-ro', 'רומנית'], searchTags: ['romania', 'moldova', 'רומניה'] },
  { code: 'hu', bcp47: 'hu-HU', elevenlabsCode: 'hun', name: 'Hungarian', nativeName: 'Magyar', hebrewName: 'הונגרית', exactAliases: ['hungarian', 'hun', 'hu-hu', 'הונגרית'], searchTags: ['hungary', 'הונגריה'] },
  { code: 'bg', bcp47: 'bg-BG', elevenlabsCode: 'bul', name: 'Bulgarian', nativeName: 'Български', hebrewName: 'בולגרית', exactAliases: ['bulgarian', 'bul', 'bg-bg', 'בולגרית'], searchTags: ['bulgaria', 'בולגריה'] },
  { code: 'sr', bcp47: 'sr-RS', elevenlabsCode: 'srp', name: 'Serbian', nativeName: 'Српски', hebrewName: 'סרבית', exactAliases: ['serbian', 'srp', 'sr-rs', 'סרבית'], searchTags: ['serbia', 'סרביה'] },
  { code: 'hr', bcp47: 'hr-HR', elevenlabsCode: 'hrv', name: 'Croatian', nativeName: 'Hrvatski', hebrewName: 'קרואטית', exactAliases: ['croatian', 'hrv', 'hr-hr', 'קרואטית'], searchTags: ['croatia', 'קרואטיה'] },
  { code: 'bs', bcp47: 'bs-BA', elevenlabsCode: 'bos', name: 'Bosnian', nativeName: 'Bosanski', hebrewName: 'בוסנית', exactAliases: ['bosnian', 'bos', 'bs-ba', 'בוסנית'], searchTags: ['bosnia'] },
  { code: 'sl', bcp47: 'sl-SI', elevenlabsCode: 'slv', name: 'Slovenian', nativeName: 'Slovenščina', hebrewName: 'סלובנית', exactAliases: ['slovenian', 'slovene', 'slv', 'sl-si', 'סלובנית'], searchTags: ['slovenia', 'סלובניה'] },
  { code: 'da', bcp47: 'da-DK', elevenlabsCode: 'dan', name: 'Danish', nativeName: 'Dansk', hebrewName: 'דנית', exactAliases: ['danish', 'dan', 'da-dk', 'דנית'], searchTags: ['denmark', 'דנמרק'] },
  { code: 'sv', bcp47: 'sv-SE', elevenlabsCode: 'swe', name: 'Swedish', nativeName: 'Svenska', hebrewName: 'שוודית', exactAliases: ['swedish', 'swe', 'sv-se', 'שוודית'], searchTags: ['sweden', 'שוודיה'] },
  { code: 'no', bcp47: 'nb-NO', elevenlabsCode: 'nor', name: 'Norwegian', nativeName: 'Norsk', hebrewName: 'נורווגית', exactAliases: ['norwegian', 'bokmal', 'nb', 'nn', 'nor', 'nb-no', 'no-no', 'נורווגית'], searchTags: ['norway', 'נורווגיה'] },
  { code: 'fi', bcp47: 'fi-FI', elevenlabsCode: 'fin', name: 'Finnish', nativeName: 'Suomi', hebrewName: 'פינית', exactAliases: ['finnish', 'fin', 'fi-fi', 'פינית'], searchTags: ['finland', 'פינלנד'] },
  { code: 'et', bcp47: 'et-EE', elevenlabsCode: 'est', name: 'Estonian', nativeName: 'Eesti', hebrewName: 'אסטונית', exactAliases: ['estonian', 'est', 'et-ee', 'אסטונית'], searchTags: ['estonia'] },
  { code: 'lv', bcp47: 'lv-LV', elevenlabsCode: 'lav', name: 'Latvian', nativeName: 'Latviešu', hebrewName: 'לטבית', exactAliases: ['latvian', 'lav', 'lv-lv', 'לטבית'], searchTags: ['latvia'] },
  { code: 'lt', bcp47: 'lt-LT', elevenlabsCode: 'lit', name: 'Lithuanian', nativeName: 'Lietuvių', hebrewName: 'ליטאית', exactAliases: ['lithuanian', 'lit', 'lt-lt', 'ליטאית'], searchTags: ['lithuania'] },
  { code: 'is', bcp47: 'is-IS', elevenlabsCode: 'isl', name: 'Icelandic', nativeName: 'Íslenska', hebrewName: 'איסלנדית', exactAliases: ['icelandic', 'isl', 'is-is', 'איסלנדית'], searchTags: ['iceland'] },
  { code: 'ga', bcp47: 'ga-IE', elevenlabsCode: 'gle', name: 'Irish', nativeName: 'Gaeilge', hebrewName: 'אירית', exactAliases: ['irish', 'gaelic', 'gle', 'ga-ie', 'אירית'], searchTags: ['ireland', 'אירלנד'] },
  { code: 'cy', bcp47: 'cy-GB', elevenlabsCode: 'cym', name: 'Welsh', nativeName: 'Cymraeg', hebrewName: 'וולשית', exactAliases: ['welsh', 'cym', 'cy-gb', 'וולשית'], searchTags: ['wales'] },
  { code: 'gd', bcp47: 'gd-GB', elevenlabsCode: 'gla', name: 'Scottish Gaelic', nativeName: 'Gàidhlig', hebrewName: 'גאלית סקוטית', exactAliases: ['scottish gaelic', 'gla', 'gd-gb'], searchTags: ['scotland'] },
  { code: 'ca', bcp47: 'ca-ES', elevenlabsCode: 'cat', name: 'Catalan', nativeName: 'Català', hebrewName: 'קטלאנית', exactAliases: ['catalan', 'cat', 'ca-es', 'קטלאנית'], searchTags: ['catalonia', 'spain'] },
  { code: 'eu', bcp47: 'eu-ES', elevenlabsCode: 'eus', name: 'Basque', nativeName: 'Euskara', hebrewName: 'בסקית', exactAliases: ['basque', 'eus', 'eu-es', 'בסקית'], searchTags: ['basque', 'spain'] },
  { code: 'gl', bcp47: 'gl-ES', elevenlabsCode: 'glg', name: 'Galician', nativeName: 'Galego', hebrewName: 'גליסית', exactAliases: ['galician', 'glg', 'gl-es', 'גליסית'], searchTags: ['galicia', 'spain'] },
  { code: 'mt', bcp47: 'mt-MT', elevenlabsCode: 'mlt', name: 'Maltese', nativeName: 'Malti', hebrewName: 'מלטזית', exactAliases: ['maltese', 'mlt', 'mt-mt', 'מלטזית'], searchTags: ['malta'] },
  { code: 'sq', bcp47: 'sq-AL', elevenlabsCode: 'sqi', name: 'Albanian', nativeName: 'Shqip', hebrewName: 'אלבנית', exactAliases: ['albanian', 'sqi', 'sq-al', 'אלבנית'], searchTags: ['albania', 'kosovo'] },
  { code: 'mk', bcp47: 'mk-MK', elevenlabsCode: 'mkd', name: 'Macedonian', nativeName: 'Македонски', hebrewName: 'מקדונית', exactAliases: ['macedonian', 'mkd', 'mk-mk', 'מקדונית'], searchTags: ['north macedonia'] },
  { code: 'be', bcp47: 'be-BY', elevenlabsCode: 'bel', name: 'Belarusian', nativeName: 'Беларуская', hebrewName: 'בלארוסית', exactAliases: ['belarusian', 'bel', 'be-by', 'בלארוסית'], searchTags: ['belarus'] },
  { code: 'hy', bcp47: 'hy-AM', elevenlabsCode: 'hye', name: 'Armenian', nativeName: 'Հայերեն', hebrewName: 'ארמנית', exactAliases: ['armenian', 'hye', 'hy-am', 'ארמנית'], searchTags: ['armenia', 'ארמניה'] },
  { code: 'ka', bcp47: 'ka-GE', elevenlabsCode: 'kat', name: 'Georgian', nativeName: 'ქართული', hebrewName: 'גאורגית', exactAliases: ['georgian', 'kat', 'ka-ge', 'גאורגית'], searchTags: ['georgia', 'גאורגיה'] },
  { code: 'az', bcp47: 'az-AZ', elevenlabsCode: 'aze', name: 'Azerbaijani', nativeName: 'Azərbaycan', hebrewName: 'אזרית', exactAliases: ['azerbaijani', 'azeri', 'aze', 'az-az', 'אזרית'], searchTags: ['azerbaijan', 'אזרבייג\'ן'] },
  { code: 'kk', bcp47: 'kk-KZ', elevenlabsCode: 'kaz', name: 'Kazakh', nativeName: 'Қазақша', hebrewName: 'קזחית', exactAliases: ['kazakh', 'kaz', 'kk-kz', 'קזחית'], searchTags: ['kazakhstan'] },
  { code: 'uz', bcp47: 'uz-UZ', elevenlabsCode: 'uzb', name: 'Uzbek', nativeName: 'Oʻzbekcha', hebrewName: 'אוזבקית', exactAliases: ['uzbek', 'uzb', 'uz-uz', 'אוזבקית'], searchTags: ['uzbekistan'] },
  { code: 'ky', bcp47: 'ky-KG', elevenlabsCode: 'kir', name: 'Kyrgyz', nativeName: 'Кыргызча', hebrewName: 'קירגיזית', exactAliases: ['kyrgyz', 'kir', 'ky-kg', 'קירגיזית'], searchTags: ['kyrgyzstan'] },
  { code: 'tg', bcp47: 'tg-TJ', elevenlabsCode: 'tgk', name: 'Tajik', nativeName: 'Тоҷикӣ', hebrewName: 'טג\'יקית', exactAliases: ['tajik', 'tgk', 'tg-tj', 'טג\'יקית'], searchTags: ['tajikistan'] },
  { code: 'tk', bcp47: 'tk-TM', elevenlabsCode: 'tuk', name: 'Turkmen', nativeName: 'Türkmençe', hebrewName: 'טורקמנית', exactAliases: ['turkmen', 'tuk', 'tk-tm', 'טורקמנית'], searchTags: ['turkmenistan'] },
  { code: 'yi', bcp47: 'yi', elevenlabsCode: 'yid', name: 'Yiddish', nativeName: 'ייִדיש', hebrewName: 'יידיש', exactAliases: ['yiddish', 'yid', 'יידיש'], searchTags: ['jewish'] },
  { code: 'lb', bcp47: 'lb-LU', elevenlabsCode: 'ltz', name: 'Luxembourgish', nativeName: 'Lëtzebuergesch', hebrewName: 'לוקסמבורגית', exactAliases: ['luxembourgish', 'ltz', 'lb-lu'], searchTags: ['luxembourg'] },

  // Middle East & Africa
  { code: 'fa', bcp47: 'fa-IR', elevenlabsCode: 'fas', name: 'Persian (Farsi)', nativeName: 'فارسی', hebrewName: 'פרסית', exactAliases: ['persian', 'farsi', 'fas', 'fa-ir', 'פרסית'], searchTags: ['iran', 'afghanistan', 'dari', 'איראן'] },
  { code: 'ku', bcp47: 'ku', elevenlabsCode: 'kur', name: 'Kurdish', nativeName: 'Kurdî / کوردی', hebrewName: 'כורדית', exactAliases: ['kurdish', 'kurmanji', 'sorani', 'ckb', 'kmr', 'kur', 'כורדית'], searchTags: ['kurdistan'] },
  { code: 'ps', bcp47: 'ps-AF', elevenlabsCode: 'pus', name: 'Pashto', nativeName: 'پښتو', hebrewName: 'פשטו', exactAliases: ['pashto', 'pushto', 'pus', 'ps-af', 'פשטו'], searchTags: ['afghanistan', 'pakistan'] },
  { code: 'am', bcp47: 'am-ET', elevenlabsCode: 'amh', name: 'Amharic', nativeName: 'አማርኛ', hebrewName: 'אמהרית', exactAliases: ['amharic', 'amh', 'am-et', 'אמהרית'], searchTags: ['ethiopia', 'אתיופיה'] },
  { code: 'ti', bcp47: 'ti-ER', elevenlabsCode: 'tir', name: 'Tigrinya', nativeName: 'ትግርኛ', hebrewName: 'טיגרינית', exactAliases: ['tigrinya', 'tir', 'ti-et', 'ti-er', 'טיגרינית'], searchTags: ['eritrea', 'ethiopia'] },
  { code: 'om', bcp47: 'om-ET', elevenlabsCode: 'orm', name: 'Oromo', nativeName: 'Afaan Oromoo', hebrewName: 'אורומו', exactAliases: ['oromo', 'orm', 'om-et'], searchTags: ['ethiopia'] },
  { code: 'so', bcp47: 'so-SO', elevenlabsCode: 'som', name: 'Somali', nativeName: 'Soomaali', hebrewName: 'סומלית', exactAliases: ['somali', 'som', 'so-so', 'סומלית'], searchTags: ['somalia'] },
  { code: 'sw', bcp47: 'sw-KE', elevenlabsCode: 'swa', name: 'Swahili', nativeName: 'Kiswahili', hebrewName: 'סוואהילית', exactAliases: ['swahili', 'kiswahili', 'swa', 'sw-ke', 'sw-tz', 'סוואהילית'], searchTags: ['kenya', 'tanzania', 'uganda', 'africa'] },
  { code: 'zu', bcp47: 'zu-ZA', elevenlabsCode: 'zul', name: 'Zulu', nativeName: 'isiZulu', hebrewName: 'זולו', exactAliases: ['zulu', 'isizulu', 'zul', 'zu-za', 'זולו'], searchTags: ['south africa'] },
  { code: 'xh', bcp47: 'xh-ZA', elevenlabsCode: 'xho', name: 'Xhosa', nativeName: 'isiXhosa', hebrewName: 'קוסה', exactAliases: ['xhosa', 'isixhosa', 'xho', 'xh-za'], searchTags: ['south africa'] },
  { code: 'af', bcp47: 'af-ZA', elevenlabsCode: 'afr', name: 'Afrikaans', nativeName: 'Afrikaans', hebrewName: 'אפריקאנס', exactAliases: ['afrikaans', 'afr', 'af-za', 'אפריקאנס'], searchTags: ['south africa'] },
  { code: 'yo', bcp47: 'yo-NG', elevenlabsCode: 'yor', name: 'Yoruba', nativeName: 'Yorùbá', hebrewName: 'יורובה', exactAliases: ['yoruba', 'yor', 'yo-ng'], searchTags: ['nigeria'] },
  { code: 'ig', bcp47: 'ig-NG', elevenlabsCode: 'ibo', name: 'Igbo', nativeName: 'Igbo', hebrewName: 'איגבו', exactAliases: ['igbo', 'ibo', 'ig-ng'], searchTags: ['nigeria'] },
  { code: 'ha', bcp47: 'ha-NG', elevenlabsCode: 'hau', name: 'Hausa', nativeName: 'Hausa', hebrewName: 'האוסה', exactAliases: ['hausa', 'hau', 'ha-ng'], searchTags: ['nigeria', 'niger'] },
  { code: 'mg', bcp47: 'mg-MG', elevenlabsCode: 'mlg', name: 'Malagasy', nativeName: 'Malagasy', hebrewName: 'מלגשית', exactAliases: ['malagasy', 'mlg', 'mg-mg'], searchTags: ['madagascar'] },
  { code: 'rw', bcp47: 'rw-RW', elevenlabsCode: 'kin', name: 'Kinyarwanda', nativeName: 'Ikinyarwanda', hebrewName: 'קיניארואנדה', exactAliases: ['kinyarwanda', 'kin', 'rw-rw'], searchTags: ['rwanda'] },
  { code: 'sn', bcp47: 'sn-ZW', elevenlabsCode: 'sna', name: 'Shona', nativeName: 'chiShona', hebrewName: 'שונה', exactAliases: ['shona', 'sna', 'sn-zw'], searchTags: ['zimbabwe'] },
  { code: 'ny', bcp47: 'ny-MW', elevenlabsCode: 'nya', name: 'Chichewa', nativeName: 'Chichewa', hebrewName: 'צ\'יצ\'ווה', exactAliases: ['chichewa', 'nyanja', 'nya', 'ny-mw'], searchTags: ['malawi'] },
  { code: 'wo', bcp47: 'wo-SN', elevenlabsCode: 'wol', name: 'Wolof', nativeName: 'Wolof', hebrewName: 'וולוף', exactAliases: ['wolof', 'wol', 'wo-sn'], searchTags: ['senegal'] },
  { code: 'lg', bcp47: 'lg-UG', elevenlabsCode: 'lug', name: 'Luganda', nativeName: 'Luganda', hebrewName: 'לוגנדה', exactAliases: ['luganda', 'ganda', 'lug', 'lg-ug'], searchTags: ['uganda'] },
  { code: 'ln', bcp47: 'ln-CD', elevenlabsCode: 'lin', name: 'Lingala', nativeName: 'Lingála', hebrewName: 'לינגלה', exactAliases: ['lingala', 'lin', 'ln-cd'], searchTags: ['congo'] },

  // Americas & Classical / Constructed
  { code: 'ht', bcp47: 'ht-HT', elevenlabsCode: 'hat', name: 'Haitian Creole', nativeName: 'Kreyòl Ayisyen', hebrewName: 'קריאולית האיטית', exactAliases: ['haitian', 'haitian creole', 'hat', 'ht-ht'], searchTags: ['haiti'] },
  { code: 'qu', bcp47: 'qu-PE', elevenlabsCode: 'que', name: 'Quechua', nativeName: 'Runa Simi', hebrewName: 'קצ\'ואה', exactAliases: ['quechua', 'que', 'qu-pe'], searchTags: ['peru', 'bolivia'] },
  { code: 'gn', bcp47: 'gn-PY', elevenlabsCode: 'grn', name: 'Guarani', nativeName: 'Avañeʼẽ', hebrewName: 'גוארני', exactAliases: ['guarani', 'grn', 'gn-py'], searchTags: ['paraguay'] },
  { code: 'la', bcp47: 'la', elevenlabsCode: 'lat', name: 'Latin', nativeName: 'Latina', hebrewName: 'לטינית', exactAliases: ['latin', 'lat', 'לטינית'], searchTags: ['classical'] },
  { code: 'eo', bcp47: 'eo', elevenlabsCode: 'epo', name: 'Esperanto', nativeName: 'Esperanto', hebrewName: 'אספרנטו', exactAliases: ['esperanto', 'epo', 'אספרנטו'], searchTags: ['constructed'] },
];

const BY_EXACT_KEY = new Map();
for (const entry of WORLD_LANGUAGES) {
  const keys = [
    entry.code,
    entry.bcp47,
    entry.elevenlabsCode,
    entry.name,
    entry.nativeName,
    entry.hebrewName,
    ...(entry.exactAliases || []),
  ];
  for (const key of keys) {
    if (!key) continue;
    const normalized = String(key).trim().toLowerCase();
    if (!normalized) continue;
    if (!BY_EXACT_KEY.has(normalized)) {
      BY_EXACT_KEY.set(normalized, entry);
    }
  }
}

const DISALLOWED_SYNTAX_RE = /[\u0000-\u001f\u007f<>`{}\[\]\r\n]/;
const HAS_LETTER_RE = /\p{L}/u;
const BCP47_CODE_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

export function normalizeLanguageSpec(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ');
}

export function resolveLanguageMeta(spec) {
  const cleaned = normalizeLanguageSpec(spec);
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  const direct = BY_EXACT_KEY.get(lower);
  if (direct) {
    const customRegionalTag = BCP47_CODE_RE.test(cleaned) && cleaned.includes('-') ? cleaned : direct.bcp47;
    return {
      code: direct.code,
      name: direct.name,
      nativeName: direct.nativeName,
      hebrewName: direct.hebrewName,
      bcp47: customRegionalTag || direct.bcp47 || '',
      elevenlabsCode: direct.elevenlabsCode || (direct.code === 'auto' ? '' : direct.code),
      geminiCode: direct.code === 'auto' ? '' : (customRegionalTag || direct.bcp47 || ''),
      displayName: direct.name,
      isCustom: false,
    };
  }

  // Handle "Tamil (Sri Lanka)" or "Hindi / India" style strings by matching the parenthesized/prefix token cleanly.
  const baseName = lower.split(/[/(]/)[0].trim();
  const baseMatch = baseName ? BY_EXACT_KEY.get(baseName) : null;
  if (baseMatch && baseMatch.code !== 'auto') {
    return {
      code: baseMatch.code,
      name: cleaned,
      nativeName: baseMatch.nativeName,
      hebrewName: baseMatch.hebrewName,
      bcp47: baseMatch.bcp47 || '',
      elevenlabsCode: baseMatch.elevenlabsCode || baseMatch.code,
      geminiCode: baseMatch.bcp47 || '',
      displayName: cleaned,
      isCustom: false,
    };
  }

  // Arbitrary valid BCP-47 / ISO-639 code not yet listed explicitly in WORLD_LANGUAGES.
  if (BCP47_CODE_RE.test(cleaned)) {
    const primary = lower.split('-')[0];
    return {
      code: lower,
      name: cleaned,
      nativeName: cleaned,
      hebrewName: cleaned,
      bcp47: cleaned,
      elevenlabsCode: primary,
      geminiCode: cleaned.includes('-') ? cleaned : '',
      displayName: cleaned,
      isCustom: true,
    };
  }

  // Arbitrary custom natural-language or dialect instruction (e.g. "Hinglish", "Swiss German", "Sri Lankan Tamil").
  return {
    code: cleaned,
    name: cleaned,
    nativeName: cleaned,
    hebrewName: cleaned,
    bcp47: '',
    elevenlabsCode: '',
    geminiCode: '',
    displayName: cleaned,
    isCustom: true,
  };
}

export function validateLanguageInput(raw, { allowAuto = false } = {}) {
  const cleaned = normalizeLanguageSpec(raw);
  if (!cleaned || cleaned.length > 80 || DISALLOWED_SYNTAX_RE.test(cleaned) || !HAS_LETTER_RE.test(cleaned)) {
    return null;
  }
  const resolved = resolveLanguageMeta(cleaned);
  if (!resolved) return null;
  if (resolved.code === 'auto') {
    return allowAuto ? 'auto' : null;
  }
  if (!resolved.isCustom && BY_EXACT_KEY.has(cleaned.toLowerCase())) {
    const exactEntry = BY_EXACT_KEY.get(cleaned.toLowerCase());
    return exactEntry.code;
  }
  return cleaned;
}

export function searchLanguages(query, { includeAuto = true } = {}) {
  const needle = normalizeLanguageSpec(query).toLowerCase();
  const candidates = WORLD_LANGUAGES.filter((entry) => includeAuto || entry.code !== 'auto');
  if (!needle) return candidates;
  return candidates.filter((entry) => {
    const fields = [
      entry.code,
      entry.bcp47,
      entry.elevenlabsCode,
      entry.name,
      entry.nativeName,
      entry.hebrewName,
      ...(entry.exactAliases || []),
      ...(entry.searchTags || []),
    ];
    return fields.some((value) => value && String(value).toLowerCase().includes(needle));
  });
}
