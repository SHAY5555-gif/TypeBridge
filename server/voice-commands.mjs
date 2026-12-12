export const DEFAULT_WAKE_PHRASE = 'Bridgy';
export const DEFAULT_STOP_PHRASE = "that's it";

const WAKE_GREETING = String.raw`(?:(?:hey|hi|ok|okay|היי|הי|אוקיי|אוקי)[\s,.:;!?\-]+)?`;
const BRIDGY_CORE = String.raw`(?:bridg(?:y|ie|ey)|bridge\s*-?\s*e|ברידג['’׳]?י|בריג['’׳]?י|ברידגי|בריגי)`;
const TYPEBRIDGE_CORE = String.raw`(?:type\s*-?\s*bridge|טייפ\s*-?\s*ברידג['’׳]?|טייפ\s*-?\s*בריג['’׳]?|טייפברידג['’׳]?|טייפבריג['’׳]?)`;

const THATS_IT_STOP = String.raw`(?:(?:and\s+)?(?:that['’]?s|thats|that\s+is)\s+it|(?:אנד\s+)?(?:דאט['’׳]?ס|דט['’׳]?ס|דאת['’׳]?ס|זאט['’׳]?ס|זט['’׳]?ס|ת['’׳]?אט['’׳]?ס)[\s\-]*איט)`;
const LEGACY_FINISHED_STOP = String.raw`(?:(?:and\s+)?(?:i\s+am|i['’]?m|im|i)\s+finish(?:ed|t)?|finish(?:ed)?|(?:(?:איי\s+אם|אי\s+אם|איים|איימ|איי|אי)\s+)?(?:פינישד|פינישט|פיניש)|אני\s+סיימתי)`;

const MAX_PHRASES = 12;
const MAX_PHRASE_LENGTH = 60;

const BRIDGY_KEYS = new Set([
  'bridgy', 'bridgie', 'bridgey', 'bridge e',
  "ברידג'י", 'ברידג׳י', "בריג'י", 'בריג׳י', 'ברידגי', 'בריגי',
]);

const TYPEBRIDGE_KEYS = new Set([
  'typebridge', 'type bridge', 'type-bridge',
  "טייפ ברידג'", 'טייפ ברידג׳', "טייפברידג'", 'טייפברידג׳',
  'טייפ ברידג', 'טייפברידג', "טייפ בריג'", 'טייפ בריג׳',
]);

const THATS_IT_KEYS = new Set([
  "that's it", 'that’s it', 'thats it', 'that is it',
  "and that's it", 'and thats it', 'and that is it',
  'דאטס איט', "דאט'ס איט", 'דאט׳ס איט', 'דטס איט', "דט'ס איט",
  'זאטס איט', "זאט'ס איט", 'דאתס איט', "תאט'ס איט", 'תאטס איט',
]);

const FINISHED_KEYS = new Set([
  'i finished', 'i am finished', "i'm finished", 'i’m finished', 'im finished',
  'finished', 'i finish', 'i am finish', "i'm finish", 'finish',
  'אני סיימתי', 'איי פינישד', 'איים פינישד', 'אי אם פינישד', 'פינישד', 'פיניש',
]);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parsePhraseList(raw) {
  if (typeof raw !== 'string') return [];
  const seen = new Set();
  const list = [];
  for (const part of raw.split(/[,;\r\n|]+/)) {
    const cleaned = part
      .replace(/^[\s"'״׳]+|[\s"'״׳]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_PHRASE_LENGTH)
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(cleaned);
    if (list.length >= MAX_PHRASES) break;
  }
  return list;
}

function tokenToPattern(token, isSingleWord) {
  if (isSingleWord && /^[a-z]{2,}[bcdfghjklmnpqrstvwxz]y$/i.test(token)) {
    const stem = escapeRegex(token.slice(0, -1));
    return `(?:${stem}(?:y|ie|ey))`;
  }
  let out = '';
  for (const ch of token) {
    if (ch === "'" || ch === '’' || ch === '׳') {
      out += "['’׳]?";
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

function buildCustomPhrasePattern(phrase) {
  const tokens = phrase.split(/[\s\-]+/).filter(Boolean);
  if (!tokens.length) return '';
  const single = tokens.length === 1;
  const primary = tokens.map(t => tokenToPattern(t, single)).join(String.raw`[\s\-]+`);

  // Also support CamelCase spoken as separate words (e.g. "StartNow" -> "Start Now")
  if (single && /[a-z][A-Z]/.test(phrase)) {
    const splitTokens = phrase.replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/).filter(Boolean);
    if (splitTokens.length > 1) {
      const splitPattern = splitTokens.map(t => tokenToPattern(t, false)).join(String.raw`[\s\-]*`);
      return `(?:${splitPattern}|${primary})`;
    }
  }
  return primary;
}

function phraseToWakePattern(phrase) {
  const key = phrase.toLowerCase();
  if (BRIDGY_KEYS.has(key)) return BRIDGY_CORE;
  if (TYPEBRIDGE_KEYS.has(key)) return TYPEBRIDGE_CORE;
  return buildCustomPhrasePattern(phrase);
}

function phraseToStopPattern(phrase) {
  const key = phrase.toLowerCase();
  if (THATS_IT_KEYS.has(key)) return THATS_IT_STOP;
  if (FINISHED_KEYS.has(key)) return LEGACY_FINISHED_STOP;
  const custom = buildCustomPhrasePattern(phrase);
  return custom ? `(?:(?:and\\s+)?${custom})` : '';
}

function buildWakeLeadingRegex(wakePhrase) {
  const hasExplicit = typeof wakePhrase === 'string' && wakePhrase.trim().length > 0;
  let core;
  if (!hasExplicit) {
    // Omitted wakePhrase preserves compatibility with both Bridgy and legacy TypeBridge commands.
    core = `(?:${BRIDGY_CORE}|${TYPEBRIDGE_CORE})`;
  } else {
    const patterns = [...new Set(
      parsePhraseList(wakePhrase)
        .sort((a, b) => b.length - a.length)
        .map(phraseToWakePattern)
        .filter(Boolean),
    )];
    core = patterns.length ? `(?:${patterns.join('|')})` : `(?:${BRIDGY_CORE}|${TYPEBRIDGE_CORE})`;
  }
  return new RegExp(
    String.raw`^[\s"'״׳(\[{\-]*${WAKE_GREETING}${core}(?=$|[\s,.:;!?'"״׳)\]}\-])[\s,.:;!?'"״׳)\]}\-]*`,
    'i',
  );
}

function buildStopTrailingRegex(stopPhrase) {
  const hasExplicit = typeof stopPhrase === 'string' && stopPhrase.trim().length > 0;
  let body;
  if (!hasExplicit) {
    // Omitted stopPhrase preserves compatibility with both "that's it" and legacy "I finished".
    body = `(?:${THATS_IT_STOP}|${LEGACY_FINISHED_STOP})`;
  } else {
    const patterns = [...new Set(
      parsePhraseList(stopPhrase)
        .sort((a, b) => b.length - a.length)
        .map(phraseToStopPattern)
        .filter(Boolean),
    )];
    body = patterns.length ? `(?:${patterns.join('|')})` : `(?:${THATS_IT_STOP}|${LEGACY_FINISHED_STOP})`;
  }
  return new RegExp(
    String.raw`(^|[\s,.:;!?'"״׳(\[{\-]+)${body}[\s.!,?;:'"״׳)\]}]*$`,
    'i',
  );
}

export function stripVoiceCommands(text, { stripWake = false, stripStop = false, wakePhrase = '', stopPhrase = '' } = {}) {
  if (typeof text !== 'string') return '';
  let result = text.trim();
  if (!result) return '';

  if (stripWake) {
    const wakeRegex = buildWakeLeadingRegex(wakePhrase);
    for (let pass = 0; pass < 2; pass++) {
      const next = result.replace(wakeRegex, '').trimStart();
      if (next === result) break;
      result = next;
      if (!result) return '';
    }
  }

  if (stripStop) {
    const stopRegex = buildStopTrailingRegex(stopPhrase);
    const match = stopRegex.exec(result);
    if (match) {
      const prefix = result.slice(0, match.index);
      if (!prefix.trim()) return '';
      const sep = match[1] || '';
      const sentencePunct = sep.match(/[.?!]+/)?.[0] || '';
      result = prefix.replace(/[\s,:\-;]+$/, '') + sentencePunct;
    }
  }

  return result.trim();
}
