import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const BUILTIN_PRESETS = Object.freeze([
  {
    id: 'polish-default',
    name: 'ליטוש רגיל',
    prompt: 'Edit into clean, natural written prose in its original language without changing meaning.',
    shortcut: 'Ctrl+Alt+1',
    builtin: true,
  },
  {
    id: 'email-formal',
    name: 'מייל רשמי',
    prompt: 'Format as a polite, clear professional email with structured paragraphs, greeting and sign-off in the original language.',
    shortcut: 'Ctrl+Alt+2',
    builtin: true,
  },
  {
    id: 'whatsapp-casual',
    name: 'וואטסאפ / צ\'אט קליל',
    prompt: 'Format as a concise, natural casual chat message for WhatsApp, Slack or Telegram without stiff formality.',
    shortcut: 'Ctrl+Alt+3',
    builtin: true,
  },
  {
    id: 'summary-bullets',
    name: 'סיכום בנקודות',
    prompt: 'Organize the spoken points into a concise, scannable bulleted list preserving every key detail.',
    shortcut: 'Ctrl+Alt+4',
    builtin: true,
  },
  {
    id: 'code-technical',
    name: 'פרומפט טכני / קוד',
    prompt: 'Preserve technical identifiers verbatim including camelCase, snake_case, file paths, API routes and CLI flags.',
    shortcut: 'Ctrl+Alt+5',
    builtin: true,
  },
  {
    id: 'english-pro',
    name: 'אנגלית עסקית',
    prompt: 'Translate and polish into clear, idiomatic business English.',
    shortcut: 'Ctrl+Alt+6',
    builtin: true,
  },
]);

const DEFAULT_SNIPPETS = [
  {
    id: 'snip-he-sig',
    trigger: 'חתימת מייל',
    expansion: 'בברכה,\nשי',
    enabled: true,
    usageCount: 0,
  },
  {
    id: 'snip-en-sig',
    trigger: 'email signature',
    expansion: 'Best regards,',
    enabled: true,
    usageCount: 0,
  },
];

function cleanStr(value, maxLen = 4000) {
  return typeof value === 'string'
    ? value.replace(/[\u2013\u2014]/g, '-').trim().slice(0, maxLen)
    : '';
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function dictionaryCsvRows(csv) {
  // Quoted fields can span lines. Outside quotes, accept both CSV and legacy tab separators.
  const field = /(?:[^\S\t\r\n]*"((?:[^"]|"")*)"[^\S\t\r\n]*|([^,\t\r\n]*))(\r\n|[,\t\r\n]|$)/y;
  const rows = [];
  let start = 0;
  let parts = [];
  while (start < csv.length && rows.length < 300) {
    const [, quoted, bare, separator] = field.exec(csv);
    if (bare?.trimStart().startsWith('"')) throw new Error('INVALID_DICTIONARY_CSV');
    if (parts.length < 3) parts.push(quoted === undefined ? bare.trim() : quoted.replace(/""/g, '"').trim());
    if (separator === ',' || separator === '\t') continue;
    const end = field.lastIndex;
    if (csv.slice(start, end).trim()) {
      const [term, replacement, category] = parts;
      rows.push({ term, replacement, category });
    }
    start = end;
    parts = [];
  }
  return rows;
}

function tokenizeWords(text) {
  return cleanStr(text, 20000)
    .replace(/[.,!?;:"'()[\]{}]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function classifyAppStyle(appName = '', windowTitle = '') {
  const combined = `${appName} ${windowTitle}`.toLowerCase();
  if (/(code|cursor|devenv|windowsterminal|powershell|pwsh|cmd|rider|idea|pycharm|webstorm|vim|nvim|wezterm|alacritty)/.test(combined)) {
    return 'code';
  }
  if (/(whatsapp|telegram|slack|discord|teams|signal|messages)/.test(combined)) {
    return 'chat';
  }
  if (/(outlook|thunderbird|gmail|proton mail|mail -|inbox)/.test(combined)) {
    return 'email';
  }
  if (/(winword|word|notion|obsidian|google docs|docs\.google|onenote)/.test(combined)) {
    return 'document';
  }
  return 'general';
}

export function createWorkspaceStore({ dataDirectory = '', now = Date.now } = {}) {
  const filePath = dataDirectory ? path.join(dataDirectory, 'workspace.json') : '';
  const state = {
    dictionary: [],
    snippets: [...DEFAULT_SNIPPETS.map(s => ({ ...s, createdAt: new Date(now()).toISOString() }))],
    customPresets: [],
    notes: [],
    meetings: [],
    stats: {
      totalWords: 0,
      totalRecordings: 0,
      totalAudioSeconds: 0,
      activeDays: {},
      dayWords: {},
      appCounts: {},
    },
  };

  if (filePath) {
    mkdirSync(path.dirname(filePath), { recursive: true });
    if (existsSync(filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        if (Array.isArray(parsed.dictionary)) state.dictionary = parsed.dictionary;
        if (Array.isArray(parsed.snippets) && parsed.snippets.length) state.snippets = parsed.snippets;
        if (Array.isArray(parsed.customPresets)) state.customPresets = parsed.customPresets;
        if (Array.isArray(parsed.notes)) state.notes = parsed.notes;
        if (Array.isArray(parsed.meetings)) state.meetings = parsed.meetings;
        if (parsed.stats && typeof parsed.stats === 'object') {
          state.stats = {
            totalWords: Number(parsed.stats.totalWords || 0),
            totalRecordings: Number(parsed.stats.totalRecordings || 0),
            totalAudioSeconds: Number(parsed.stats.totalAudioSeconds || 0),
            activeDays: parsed.stats.activeDays || {},
            dayWords: parsed.stats.dayWords || {},
            appCounts: parsed.stats.appCounts || {},
          };
        }
      } catch {
        // Ignore corrupted workspace JSON and keep clean defaults.
      }
    }
  }

  function persist() {
    if (!filePath) return;
    try {
      writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Ignore write failures in read-only test sandboxes.
    }
  }

  // ---- Personal Dictionary ----
  function listDictionary() {
    return [...state.dictionary].sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
  }

  function upsertDictionaryItem(input = {}) {
    const term = cleanStr(input.term, 120);
    const replacement = cleanStr(input.replacement || term, 160);
    if (!term) throw new Error('DICTIONARY_TERM_REQUIRED');
    const existing = state.dictionary.find(
      item => item.term.toLowerCase() === term.toLowerCase()
    );
    const stamp = new Date(now()).toISOString();
    if (existing) {
      existing.replacement = replacement;
      existing.category = cleanStr(input.category || existing.category || 'custom', 40);
      if (input.autoLearned === false) existing.autoLearned = false;
      existing.updatedAt = stamp;
      persist();
      return existing;
    }
    const entry = {
      id: cleanStr(input.id, 80) || `dict-${randomUUID().slice(0, 8)}`,
      term,
      replacement,
      category: cleanStr(input.category || (input.autoLearned ? 'auto-learned' : 'custom'), 40),
      autoLearned: Boolean(input.autoLearned),
      usageCount: 0,
      createdAt: stamp,
      updatedAt: stamp,
    };
    state.dictionary.unshift(entry);
    if (state.dictionary.length > 500) state.dictionary.length = 500;
    persist();
    return entry;
  }

  function deleteDictionaryItem(id) {
    const before = state.dictionary.length;
    state.dictionary = state.dictionary.filter(item => item.id !== id);
    if (state.dictionary.length !== before) persist();
    return { deleted: state.dictionary.length !== before };
  }

  function importDictionary(payload) {
    let added = 0;
    const items = Array.isArray(payload);
    const rows = items ? payload.slice(0, 300) : dictionaryCsvRows(String(payload || ''));
    for (const [index, row] of rows.entries()) {
      if (!row?.term || ((items || index === 0) && /^(term|word|מילה)$/i.test(row.term))) continue;
      upsertDictionaryItem({
        term: row.term,
        replacement: row.replacement || row.term,
        category: row.category || 'imported',
        autoLearned: false,
      });
      added++;
    }
    return { imported: added, total: state.dictionary.length };
  }

  function exportDictionary() {
    const header = 'term,replacement,category,autoLearned';
    const lines = state.dictionary.map(d =>
      `"${d.term.replace(/"/g, '""')}","${d.replacement.replace(/"/g, '""')}","${(d.category || 'custom').replace(/"/g, '""')}",${Boolean(d.autoLearned)}`
    );
    return [header, ...lines].join('\n');
  }

  function getVocabularyTerms() {
    return state.dictionary.slice(0, 100).map(item =>
      item.replacement && item.replacement !== item.term
        ? `${item.term} -> ${item.replacement}`
        : item.term
    );
  }

  function saveLearnedCorrections(corrections) {
    const learned = [];
    for (const { term, replacement } of corrections) {
      const key = term.toLowerCase();
      if (state.dictionary.some(item => item.term.toLowerCase() === key)) continue;
      learned.push(upsertDictionaryItem({ term, replacement, autoLearned: true }));
    }
    return learned;
  }

  // ---- Voice Snippets ----
  function listSnippets() {
    return [...state.snippets];
  }

  function upsertSnippet(input = {}) {
    const trigger = cleanStr(input.trigger, 120);
    const expansion = cleanStr(input.expansion, 4000);
    if (!trigger || !expansion) throw new Error('SNIPPET_FIELDS_REQUIRED');
    const existing = input.id
      ? state.snippets.find(s => s.id === input.id)
      : state.snippets.find(s => s.trigger.toLowerCase() === trigger.toLowerCase());
    const stamp = new Date(now()).toISOString();
    if (existing) {
      existing.trigger = trigger;
      existing.expansion = expansion;
      existing.enabled = input.enabled !== false;
      existing.updatedAt = stamp;
      persist();
      return existing;
    }
    const item = {
      id: `snip-${randomUUID().slice(0, 8)}`,
      trigger,
      expansion,
      enabled: input.enabled !== false,
      usageCount: 0,
      createdAt: stamp,
      updatedAt: stamp,
    };
    state.snippets.unshift(item);
    persist();
    return item;
  }

  function deleteSnippet(id) {
    const before = state.snippets.length;
    state.snippets = state.snippets.filter(s => s.id !== id);
    if (state.snippets.length !== before) persist();
    return { deleted: state.snippets.length !== before };
  }

  function applyDictionaryAndSnippets(text) {
    if (typeof text !== 'string' || !text.trim()) return text || '';
    let result = text;
    let mutated = false;

    for (const snippet of state.snippets) {
      if (snippet.enabled === false || !snippet.trigger) continue;
      const pattern = new RegExp(`(^|\\s)${escapeRegExp(snippet.trigger)}(?=$|[\\s.,!?;:])`, 'gi');
      if (pattern.test(result)) {
        result = result.replace(pattern, (_, prefix) => `${prefix}${snippet.expansion}`);
        snippet.usageCount = (snippet.usageCount || 0) + 1;
        mutated = true;
      }
    }

    for (const entry of state.dictionary) {
      if (!entry.term || !entry.replacement || entry.term === entry.replacement) continue;
      const pattern = new RegExp(`(^|\\s)${escapeRegExp(entry.term)}(?=$|[\\s.,!?;:])`, 'gi');
      if (pattern.test(result)) {
        result = result.replace(pattern, (_, prefix) => `${prefix}${entry.replacement}`);
        entry.usageCount = (entry.usageCount || 0) + 1;
        mutated = true;
      }
    }

    if (mutated) persist();
    return result.replace(/[\u2013\u2014]/g, '-');
  }

  // ---- Custom AI Polish Presets ----
  function listPresets() {
    return [...BUILTIN_PRESETS, ...state.customPresets];
  }

  function findPreset(id) {
    return listPresets().find(p => p.id === id) || null;
  }

  function upsertPreset(input = {}) {
    const name = cleanStr(input.name, 80);
    const prompt = cleanStr(input.prompt, 1200);
    const shortcut = cleanStr(input.shortcut || '', 40);
    if (!name || !prompt) throw new Error('PRESET_FIELDS_REQUIRED');
    const existing = input.id
      ? state.customPresets.find(p => p.id === input.id)
      : state.customPresets.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.name = name;
      existing.prompt = prompt;
      existing.shortcut = shortcut;
      persist();
      return existing;
    }
    const preset = {
      id: `preset-${randomUUID().slice(0, 8)}`,
      name,
      prompt,
      shortcut,
      builtin: false,
    };
    state.customPresets.unshift(preset);
    persist();
    return preset;
  }

  function deletePreset(id) {
    const before = state.customPresets.length;
    state.customPresets = state.customPresets.filter(p => p.id !== id);
    if (state.customPresets.length !== before) persist();
    return { deleted: state.customPresets.length !== before };
  }

  // ---- Voice Notes Hub (Second Brain) ----
  function listNotes({ query = '' } = {}) {
    const needle = cleanStr(query, 200).toLowerCase();
    const sorted = [...state.notes].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt));
    });
    if (!needle) return sorted;
    return sorted.filter(n =>
      `${n.title} ${n.content} ${(n.tags || []).join(' ')}`.toLowerCase().includes(needle)
    );
  }

  function upsertNote(input = {}) {
    const content = cleanStr(input.content, 20000);
    const title = cleanStr(input.title || content.split(/\r?\n/)[0] || 'פתק קולי', 120);
    if (!content) throw new Error('NOTE_CONTENT_REQUIRED');
    const stamp = new Date(now()).toISOString();
    const tags = Array.isArray(input.tags)
      ? input.tags.map(t => cleanStr(t, 40)).filter(Boolean).slice(0, 10)
      : [];
    const existing = input.id ? state.notes.find(n => n.id === input.id) : null;
    if (existing) {
      if (existing.content !== content) {
        existing.versions = existing.versions || [];
        existing.versions.unshift({ content: existing.content, updatedAt: existing.updatedAt });
        if (existing.versions.length > 10) existing.versions.length = 10;
      }
      existing.title = title;
      existing.content = content;
      if (typeof input.pinned === 'boolean') existing.pinned = input.pinned;
      if (Array.isArray(input.tags)) existing.tags = tags;
      if (input.cloudId) existing.cloudId = cleanStr(input.cloudId, 120);
      existing.updatedAt = stamp;
      persist();
      return existing;
    }
    const note = {
      id: `note-${randomUUID().slice(0, 8)}`,
      title,
      content,
      pinned: Boolean(input.pinned),
      tags,
      versions: [],
      cloudId: cleanStr(input.cloudId || '', 120),
      createdAt: stamp,
      updatedAt: stamp,
    };
    state.notes.unshift(note);
    if (state.notes.length > 300) state.notes.length = 300;
    persist();
    return note;
  }

  function deleteNote(id) {
    const before = state.notes.length;
    state.notes = state.notes.filter(n => n.id !== id);
    if (state.notes.length !== before) persist();
    return { deleted: state.notes.length !== before };
  }

  // ---- Long-Form Meetings ----
  function listMeetings() {
    return [...state.meetings].sort((a, b) =>
      String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))
    );
  }

  function upsertMeeting(input = {}) {
    const transcript = cleanStr(input.transcript, 1000000);
    const summary = cleanStr(input.summary, 100000);
    const title = cleanStr(input.title || `פגישה ${new Date(now()).toLocaleDateString('he-IL')}`, 140);
    if (!transcript && !summary) throw new Error('MEETING_TEXT_REQUIRED');
    const stamp = new Date(now()).toISOString();
    const actionItems = Array.isArray(input.actionItems)
      ? input.actionItems.map(x => cleanStr(x, 300)).filter(Boolean)
      : [];
    const decisions = Array.isArray(input.decisions)
      ? input.decisions.map(x => cleanStr(x, 300)).filter(Boolean)
      : [];

    const existing = input.id ? state.meetings.find(m => m.id === input.id) : null;
    if (existing) {
      if (transcript) existing.transcript = transcript;
      if (summary) existing.summary = summary;
      if (title) existing.title = title;
      if (actionItems.length) existing.actionItems = actionItems;
      if (decisions.length) existing.decisions = decisions;
      if (input.durationSec) existing.durationSec = Number(input.durationSec);
      if (input.audioFile) existing.audioFile = cleanStr(input.audioFile, 120);
      if (input.cloudId) existing.cloudId = cleanStr(input.cloudId, 120);
      existing.updatedAt = stamp;
      persist();
      return existing;
    }
    const meeting = {
      id: cleanStr(input.id, 80) || `meet-${randomUUID().slice(0, 8)}`,
      title,
      transcript,
      summary,
      actionItems,
      decisions,
      durationSec: Number(input.durationSec || 0),
      audioFile: cleanStr(input.audioFile || '', 120),
      cloudId: cleanStr(input.cloudId || '', 120),
      createdAt: stamp,
      updatedAt: stamp,
    };
    state.meetings.unshift(meeting);
    if (state.meetings.length > 100) state.meetings.length = 100;
    persist();
    return meeting;
  }

  function deleteMeeting(id) {
    const before = state.meetings.length;
    state.meetings = state.meetings.filter(m => m.id !== id);
    if (state.meetings.length !== before) persist();
    return { deleted: state.meetings.length !== before };
  }

  // ---- Productivity & WPM Analytics ----
  function recordDictationStat({ text = '', durationSec = 0, appName = '', createdAt } = {}) {
    const words = tokenizeWords(text).length;
    if (!words) return;
    const dateKey = new Date(createdAt || now()).toISOString().slice(0, 10);
    state.stats.totalWords += words;
    state.stats.totalRecordings += 1;
    state.stats.totalAudioSeconds += Math.max(0, Number(durationSec) || Math.max(2, Math.round(words / 2.2)));
    state.stats.activeDays[dateKey] = (state.stats.activeDays[dateKey] || 0) + 1;
    state.stats.dayWords[dateKey] = (state.stats.dayWords[dateKey] || 0) + words;
    const cleanApp = cleanStr(appName || 'Desktop', 80);
    state.stats.appCounts[cleanApp] = (state.stats.appCounts[cleanApp] || 0) + 1;
    persist();
  }

  function computeStreak() {
    const days = Object.keys(state.stats.activeDays).sort().reverse();
    if (!days.length) return 0;
    const today = new Date(now()).toISOString().slice(0, 10);
    const yesterday = new Date(now() - 86400000).toISOString().slice(0, 10);
    if (days[0] !== today && days[0] !== yesterday) return 0;
    let streak = 1;
    let cursor = Date.parse(days[0] + 'T00:00:00Z');
    const set = new Set(days);
    while (set.has(new Date(cursor - 86400000).toISOString().slice(0, 10))) {
      streak++;
      cursor -= 86400000;
    }
    return streak;
  }

  function getStats(history = []) {
    const todayKey = new Date(now()).toISOString().slice(0, 10);
    const weekCutoff = new Date(now() - 7 * 86400000).toISOString().slice(0, 10);
    const historyWords = history.reduce((sum, item) => sum + tokenizeWords(item.output || item.transcript || '').length, 0);
    const totalWords = Math.max(state.stats.totalWords, historyWords);
    const wordsToday = state.stats.dayWords[todayKey] || 0;
    const wordsThisWeek = Object.entries(state.stats.dayWords)
      .filter(([day]) => day >= weekCutoff)
      .reduce((sum, [, count]) => sum + count, 0);
    const audioMinutes = state.stats.totalAudioSeconds / 60;
    const averageWpm = audioMinutes > 0.08 && totalWords > 0
      ? Math.min(260, Math.max(60, Math.round(totalWords / audioMinutes)))
      : (totalWords > 0 ? 132 : 0);
    const minutesSaved = totalWords > 0 ? Math.max(1, Math.round(totalWords / 45)) : 0;
    const topApps = Object.entries(state.stats.appCounts)
      .map(([app, count]) => ({ app, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    return {
      totalWords,
      wordsToday,
      wordsThisWeek,
      totalRecordings: Math.max(state.stats.totalRecordings, history.length),
      averageWpm,
      minutesSaved,
      dayStreak: computeStreak(),
      topApps,
      dictionaryCount: state.dictionary.length,
      autoLearnedCount: state.dictionary.filter(d => d.autoLearned).length,
      snippetsCount: state.snippets.filter(s => s.enabled !== false).length,
      presetsCount: listPresets().length,
      notesCount: state.notes.length,
      meetingsCount: state.meetings.length,
    };
  }

  return {
    listDictionary,
    upsertDictionaryItem,
    deleteDictionaryItem,
    importDictionary,
    exportDictionary,
    getVocabularyTerms,
    saveLearnedCorrections,
    listSnippets,
    upsertSnippet,
    deleteSnippet,
    applyDictionaryAndSnippets,
    listPresets,
    findPreset,
    upsertPreset,
    deletePreset,
    listNotes,
    upsertNote,
    deleteNote,
    listMeetings,
    upsertMeeting,
    deleteMeeting,
    recordDictationStat,
    getStats,
  };
}
