export const CASUAL_STYLES = Object.freeze(['casual', 'clean', 'verbatim']);

export function normalizeCasualStyle(value, fallback = 'clean') {
  if (typeof value !== 'string') return fallback;
  const v = value.trim().toLowerCase();
  return CASUAL_STYLES.includes(v) ? v : fallback;
}

const FILLER_ALT = '(?:אה+|אמ{2,}|אהמ+|uh+|um+|erm+|hmm+|mm-hmm)';
const LEADING_FILLER_RE = new RegExp(`(^|[.!?\\n]\\s*)${FILLER_ALT}(?=\\s*[,.;:!?\\-]|\\s+|$)(?:\\s*[,;\\-]\\s*|\\s+)?`, 'giu');
const COMMA_WRAPPED_FILLER_RE = new RegExp(`,\\s*${FILLER_ALT}\\s*,`, 'giu');
const INLINE_FILLER_RE = new RegExp(`(?:,\\s*|\\s+)${FILLER_ALT}(?=\\s*[,.;:!?\\-\\n]|\\s+|$)(?:\\s*,)?`, 'giu');

export function cleanDictationText(raw, style = 'casual') {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/[\u2013\u2014]/g, '-');
  const normalizedStyle = normalizeCasualStyle(style, 'clean');
  if (normalizedStyle === 'verbatim') {
    return text.trim();
  }

  // Remove ellipses (... or unicode horizontal ellipsis) and abandoned false-start double hyphens
  text = text.replace(/(?:\.{2,}|\u2026+)/g, ' ');
  text = text.replace(/\s*--+\s*/g, ' ');

  // Strip standalone spoken hesitation fillers (pass twice for consecutive fillers)
  for (let pass = 0; pass < 2; pass++) {
    text = text.replace(COMMA_WRAPPED_FILLER_RE, ',');
    text = text.replace(LEADING_FILLER_RE, '$1');
    text = text.replace(INLINE_FILLER_RE, ' ');
  }

  // Normalize punctuation spacing and dangling commas
  text = text.replace(/[ \t]+([,.;:!?])/g, '$1');
  text = text.replace(/,{2,}/g, ',');
  text = text.replace(/,\s*([.!?])/g, '$1');
  text = text.replace(/(^|\n)[ \t]*,[ \t]*/g, '$1');
  text = text.replace(/,[ \t]*($|\n)/g, '$1');
  text = text.replace(/([,;:!?])(?=[^\s\d.,;:!?"')\]}])/g, '$1 ');

  if (normalizedStyle === 'casual') {
    // Strip prose commas while keeping numeric thousands separators such as 1,000
    text = text.replace(/(?<!\d),(?!\d)/g, ' ');
    text = text.replace(/;/g, ' ');
    text = text.replace(/[ \t]+([.!?])/g, '$1');
    text = text.replace(/[ \t]{2,}/g, ' ').trim();
    // Remove stiff trailing period at the end of casual dictation while keeping ? and !
    if (!/\n/.test(text)) {
      text = text.replace(/\.(?=\s*$)/, '');
    }
    return text.trim();
  }

  return text.replace(/[ \t]{2,}/g, ' ').trim();
}
