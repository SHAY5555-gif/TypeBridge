// Public display options. Adding a supported value here updates the Android settings after a cloud deployment.
export const modelOptions = {
  translationModel: [
    { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (מומלץ)' },
    { value: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
    { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
    { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  ],
  translationEffort: [
    { value: 'low', label: 'Low · מהיר לתרגום (מומלץ)' },
    { value: 'medium', label: 'Medium · מאוזן' },
    { value: 'high', label: 'High · מעמיק' },
    { value: 'max', label: 'Max · מקסימלי' },
  ],
  translationSpeed: [
    { value: 'ultrafast', label: 'Ultra-Fast · מהירות שיא (מומלץ)' },
    { value: 'fast', label: 'Fast · עדיפות גבוהה' },
    { value: 'default', label: 'Standard · רגיל' },
  ],
};

// xhigh predates the catalog. Existing API callers and saved preferences can still use it.
export const supportedEfforts = new Set([...modelOptions.translationEffort.map(option => option.value), 'xhigh']);
export const selectableTiers = new Set(modelOptions.translationSpeed.map(option => option.value));
