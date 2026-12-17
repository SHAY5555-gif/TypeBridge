package app.typebridge;

enum WritingAction {
    POLISH("ליטוש ניסוח", "spark", "Polish with paragraph breaks between ideas. Use bullets for real lists. Keep voice and meaning."),
    TRANSLATE("תרגום", "translate", ""),
    SUMMARY("תקציר", "summary", "Summarize the key points concisely in the original language. Preserve names, dates, amounts and decisions."),
    SHORTEN("קיצור", "shorten", "Make this noticeably shorter without losing the request or its details. Preserve tone."),
    ORGANIZE("סידור לפסקאות", "organize", "Organize the source into readable paragraphs. Use actual blank lines and a list if useful. Preserve every fact."),
    BULLETS("תבליטים", "bullets", "Format the ideas as a plain text bulleted list. Start each item on a new line with •. Keep actionable details."),
    EMOJI("הוספת אימוג׳ים", "emoji", "Format this message with natural line breaks and a few relevant emojis. Preserve meaning and tone."),
    OFFLINE("תרגום עם Google", "offline", ""),
    CUSTOM("הוראה אישית", "keyboard", "");

    final String label, icon, prompt;
    WritingAction(String label, String icon, String prompt) {
        this.label = label;
        this.icon = icon;
        this.prompt = prompt;
    }

    static final WritingAction[] MENU = { TRANSLATE, SUMMARY, SHORTEN, ORGANIZE, BULLETS, EMOJI, OFFLINE, CUSTOM };

    String execute(BridgeClient client, String source, String command, String language, String target, String context) throws Exception {
        if (this == OFFLINE) return OfflineTranslation.translate(source);
        String instruction = this == CUSTOM ? command.trim() : prompt;
        if (this == CUSTOM && (instruction.isEmpty() || instruction.length() > 1200)) throw new IllegalArgumentException();
        String mode = this == TRANSLATE ? "translate" : "polish";
        var response = client.edit(source, java.util.UUID.randomUUID().toString(), mode, language, target, context, instruction);
        String result = response.optString("output", "").trim();
        if (result.isEmpty() || !response.optBoolean("transformed", true)) throw new java.io.IOException("REWRITE_FAILED");
        return result;
    }
}
