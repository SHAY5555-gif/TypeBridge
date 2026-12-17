import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import {
  Combobox,
  ComboboxContent,
  ComboboxCreate,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxList,
  ComboboxTrigger,
} from '@ui-sdk/react/combobox';
import {
  Select,
  SelectContent,
  SelectList,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from '@ui-sdk/react/password-input';
import {
  createToaster,
  Toast,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from '@ui-sdk/react/toast';
import {
  AlignRight,
  List,
  Pilcrow,
  Smile,
  WandSparkles,
  ArrowDownCircle,
  BookOpen,
  ChevronDown,
  ClipboardPaste,
  Clock,
  Cloud,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FileText,
  Flame,
  Gauge,
  Globe,
  Keyboard,
  Languages,
  Link2,
  LogOut,
  Mail,
  MessageSquare,
  Mic,
  Monitor,
  Moon,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { DictationOrbButton, ShortcutCapturePill } from './primitives.jsx';
import { WORLD_LANGUAGES } from '../server/languages.mjs';
import { databaseForm, editDatabaseField, remainingDatabaseEdits, saveDatabaseForm, noteEditor, deleteStudioNote } from './workspace-form.js';
import { attachHistoryAudio, historyErrorMessage } from './history-audio.js';

const hubToaster = createToaster();

function buildLanguageItems(includeAuto, currentValue) {
  const base = WORLD_LANGUAGES
    .filter((entry) => includeAuto || entry.code !== 'auto')
    .map((entry) => ({
      value: entry.code,
      label: entry.code === 'auto'
        ? 'זיהוי אוטומטי (Auto Detect)'
        : `${entry.hebrewName} (${entry.name})`,
      keywords: [
        entry.code,
        entry.bcp47 || '',
        entry.name,
        entry.nativeName || '',
        entry.hebrewName || '',
        ...(entry.exactAliases || []),
        ...(entry.searchTags || []),
      ].filter(Boolean),
    }));

  const cleaned = String(currentValue || '').trim();
  if (cleaned && !base.some((x) => x.value.toLowerCase() === cleaned.toLowerCase())) {
    base.unshift({
      value: cleaned,
      label: `${cleaned} (שפה / ניב מותאם)`,
      keywords: [cleaned],
    });
  }
  return base;
}

function groupHistoryByDate(items) {
  const groups = [];
  const byKey = new Map();
  const now = new Date();
  const todayStr = now.toDateString();
  const yest = new Date(now.getTime() - 86400000).toDateString();

  for (const item of items) {
    let label = 'היסטוריה קודמת';
    if (item.createdAt) {
      const dt = new Date(item.createdAt);
      if (!Number.isNaN(dt.getTime())) {
        const ds = dt.toDateString();
        if (ds === todayStr) label = 'היום';
        else if (ds === yest) label = 'אתמול';
        else label = dt.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
      }
    }
    if (!byKey.has(label)) {
      const grp = { label, items: [] };
      byKey.set(label, grp);
      groups.push(grp);
    }
    byKey.get(label).items.push(item);
  }
  return groups;
}

function BrowserHistoryPlayer({ bridge, id, setAudioRow }) {
  const player = useRef(null);
  const [hint, setHint] = useState('ההקלטה נטענת...');
  useEffect(() => attachHistoryAudio(player.current,
    signal => bridge.invoke('playHistoryAudio', { id, signal }),
    error => {
      setAudioRow(current => current === id ? '' : current);
      if (error) hubToaster('השמעת ההקלטה נכשלה', {
        description: historyErrorMessage(error, 'לא ניתן לטעון או לנגן את ההקלטה. נסו שוב או בחרו הקלטה אחרת.'),
      });
    },
    () => setHint('לחצו על הפעלה בנגן כדי לשמוע את ההקלטה.')
  ), [bridge, id, setAudioRow]);
  return <>
    <audio controls ref={player} onPlaying={() => setHint('')} aria-label="נגן ההקלטה שנבחרה" style={{ maxWidth: '100%' }} />
    <div role="status">{hint}</div>
  </>;
}

function HostedProcessingSetting({ bridge }) {
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  function checkedStatus(result) {
    if (typeof result?.available !== 'boolean' || typeof result.enabled !== 'boolean') throw new Error('INVALID_PROCESSING_STATUS');
    return result;
  }
  useEffect(() => {
    let active = true;
    bridge.invoke('getHostedProcessing').then(checkedStatus).then(result => {
      if (active) setStatus(result);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [bridge, attempt]);

  if (failed) return <div role="status" className="tb-setting-row">
    <span>לא ניתן לאמת את ההרשאה לעיבוד בענן.</span>
    <button type="button" className="tb-btn tb-btn-sm" onClick={() => {
      setStatus(null); setFailed(false); setAttempt(n => n + 1);
    }}>בדיקה חוזרת</button>
  </div>;
  if (!status?.available) return null;
  return <div className="tb-setting-row">
    <div>
      <div className="tb-setting-title" id="hosted-processing-label">עיבוד בענן כשאין מנוע מקומי זמין</div>
      <div className="tb-setting-sub" id="hosted-processing-help">הפעלת האפשרות מאפשרת לשלוח הקלטות וטקסט לשירות TypeBridge המחובר ולספקי התמלול והעריכה שלו.</div>
    </div>
    <Switch className="tb-switch" aria-labelledby="hosted-processing-label" aria-describedby="hosted-processing-help"
      checked={status.enabled} disabled={saving} onCheckedChange={async enabled => {
        setSaving(true);
        try {
          setStatus(checkedStatus(await bridge.invoke('setHostedProcessing', { enabled })));
        } catch {
          setFailed(true);
        } finally {
          setSaving(false);
        }
      }}>
      <SwitchThumb className="tb-switch-thumb" />
    </Switch>
  </div>;
}

export function App({ bridge }) {
  const [session, setSession] = useState(() => bridge.getSnapshot().browserSession || 0);
  useEffect(() => {
    if (!bridge.isWebView) return bridge.subscribe(next => setSession(next.browserSession || 0));
  }, [bridge]);
  return <Studio key={session} bridge={bridge} />;
}

function Studio({ bridge }) {
  const [snap, setSnap] = useState(() => bridge.getSnapshot());
  const [hydrated, setHydrated] = useState(() => bridge.hasLiveSnapshot());
  const [authed, setAuthed] = useState(() => bridge.isBrowserAuthenticated());
  const [wave, setWave] = useState(() => bridge.getWaveform());
  const [livePreview, setLivePreview] = useState(() => (bridge.getLivePreview ? bridge.getLivePreview() : ''));
  const [activeTab, setActiveTab] = useState('home');
  const [compactNav, setCompactNav] = useState(false);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('typebridge.theme') || 'light';
    } catch {
      return 'light';
    }
  });

  // Local interactive states
  const [draftLocal, setDraftLocal] = useState(() => bridge.getSnapshot().preferences.draftText || '');
  const [practiceText, setPracticeText] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const [audioRow, setAudioRow] = useState('');
  const [dictSection, setDictSection] = useState('dictionary');
  const [dictFilter, setDictFilter] = useState('all');
  const [dictSearch, setDictSearch] = useState('');
  const [dictTerm, setDictTerm] = useState('');
  const [dictReplacement, setDictReplacement] = useState('');
  const dictionaryFileInput = React.useRef(null);
  const [snipTrigger, setSnipTrigger] = useState('');
  const [snipExpansion, setSnipExpansion] = useState('');
  const [presetName, setPresetName] = useState('');
  const [presetPrompt, setPresetPrompt] = useState('');
  const [presetShortcut, setPresetShortcut] = useState('');
  const [notesSection, setNotesSection] = useState('notes');
  const [noteSearch, setNoteSearch] = useState('');
  const [editor, setEditor] = useState(noteEditor);
  const { id: activeNoteId, title: noteTitle, content: noteContent, pinned: notePinned } = editor;
  const editNote = patch => setEditor(current => ({ ...current, ...patch }));
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingTranscript, setMeetingTranscript] = useState('');
  const [guestTtl, setGuestTtl] = useState('3h');
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [claimTtl, setClaimTtl] = useState('3h');
  const [dbEdits, setDbEdits] = useState({});
  const editDb = (field, value) => setDbEdits(current => editDatabaseField(snap.cloudStatus, current, field, value));
  const setDbMode = mode => editDb('mode', mode);
  const { mode: dbMode, convexUrl, accessToken: convexToken, supabaseUrl, supabaseKey, supabaseTable,
    webhookUrl, webhookSecret, removeWebhookSecret } = databaseForm(snap.cloudStatus, dbEdits);
  const [wakeInput, setWakeInput] = useState(() => bridge.getSnapshot().preferences.voiceWakePhrase || 'Bridgy');
  const [stopInput, setStopInput] = useState(() => bridge.getSnapshot().preferences.voiceStopPhrase || "that's it");
  const [openAiKey, setOpenAiKey] = useState('');
  const [vercelGatewayKey, setVercelGatewayKey] = useState('');
  const [elevenKey, setElevenKey] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [qwenKey, setQwenKey] = useState('');
  const [lensOpen, setLensOpen] = useState(false);
  const [lensQuestion, setLensQuestion] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [gateToken, setGateToken] = useState('');
  const [gateError, setGateError] = useState('');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('typebridge.theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    if (bridge.isWebView) return;
    const viewport = window.matchMedia('(max-width: 640px)');
    const update = () => setCompactNav(viewport.matches);
    update();
    viewport.addEventListener('change', update);
    return () => viewport.removeEventListener('change', update);
  }, [bridge]);

  useEffect(() => {
    let previous = bridge.getSnapshot();
    const unsubSnap = bridge.subscribe((next, isAuth) => {
      setSnap({ ...next });
      setHydrated(true);
      setAuthed(isAuth);
      setDraftLocal(next.preferences.draftText || '');
      setWakeInput(next.preferences.voiceWakePhrase || 'Bridgy');
      setStopInput(next.preferences.voiceStopPhrase || "that's it");
      if (next.presetShortcutDraft) {
        setPresetShortcut(next.presetShortcutDraft);
      }
      if (previous.account?.email !== next.account?.email || previous.account?.signedIn !== next.account?.signedIn) {
        setDbEdits({});
      }
      if (next.notesDenied && !previous.notesDenied) setEditor(noteEditor());
      previous = next;
    });

    const unsubWave = bridge.subscribeWaveform((nextWave) => {
      setWave({ ...nextWave });
    });

    const unsubLive = bridge.subscribeLivePreview
      ? bridge.subscribeLivePreview((nextText) => setLivePreview(nextText || ''))
      : () => {};

    const unsubEvents = bridge.subscribeEvents((evt) => {
      if (evt.type === 'navigate' && evt.tab) {
        setActiveTab(evt.tab);
      } else if (evt.type === 'lensOpened') {
        setActiveTab('home');
        setLensOpen(true);
      } else if (evt.type === 'toast' && evt.title) {
        hubToaster(evt.title, {
          description: evt.description || '',
        });
      }
    });

    return () => {
      unsubSnap();
      unsubWave();
      unsubLive();
      unsubEvents();
    };
  }, [bridge]);

  function notify(title, description = '') {
    hubToaster(title, { description });
  }

  function notifyDelivery(receipt, targetName) {
    if (receipt?.state === 'inserted') return notify('הטקסט הודבק ביעד', targetName);
    if (['queued', 'claimed'].includes(receipt?.state)) return notify('הטיוטה ממתינה לאישור מהיעד', targetName);
    if (receipt?.state === 'blocked') {
      if (receipt.reason === 'CLIPBOARD_ONLY') return notify('הטקסט נמצא בלוח של מכשיר היעד', 'הדביקו אותו בשדה הרצוי במכשיר היעד.');
      if (receipt.reason === 'REMOTE_SESSION_MANUAL_PASTE_REQUIRED') return notify('נדרשת הדבקה ידנית בחלון המרוחק', 'העתיקו את הטיוטה והדביקו בשדה הרצוי.');
      if (['INVALID_TEXT', 'REQUEST_TOO_LARGE', 'PAYLOAD_TOO_LARGE'].includes(receipt.reason)) return notify('הטיוטה לא נשלחה', 'בדקו שיש טקסט בטיוטה וקצרו אותה אם היא ארוכה מדי.');
      return notify('הטיוטה לא הודבקה', targetName);
    }
    if (receipt?.state === 'expired') return notify('בקשת ההדבקה פגה', targetName);
    notify('לא התקבל אישור הדבקה', 'בדקו את שדה היעד לפני ניסיון נוסף.');
  }

  async function retranscribeHistory(id) {
    try {
      await bridge.invoke('retranscribeHistory', { id });
      notify('תמלול מחדש הושלם');
    } catch (error) {
      const fallback = bridge.isWebView && error.message ? error.message : 'בדקו את החיבור לשרת ואת הגדרות ספק התמלול.';
      notify('התמלול מחדש לא הושלם', historyErrorMessage(error, fallback));
    }
  }

  async function runAction(key, fn) {
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      notify('הפעולה לא הושלמה', err?.message || 'נסו שוב בעוד רגע');
    } finally {
      setBusyAction('');
    }
  }

  const prefs = snap.preferences || {};
  const spokenLangItems = useMemo(
    () => buildLanguageItems(true, prefs.language || 'he'),
    [prefs.language]
  );
  const targetLangItems = useMemo(
    () => buildLanguageItems(false, prefs.targetLanguage || 'en'),
    [prefs.targetLanguage]
  );

  const [writingOpen, setWritingOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [writingBusy, setWritingBusy] = useState(false);

  const targetName = WORLD_LANGUAGES.find(entry => entry.code === prefs.targetLanguage)?.hebrewName || prefs.targetLanguage || 'אנגלית';
  const pending = snap.pendingRecordings || (snap.isTranscribing ? 1 : 0);
  const liveLabel = {
    connecting: 'מתחבר לתמלול בזמן אמת',
    live: 'זמן אמת',
    fallback: 'החיבור לא הושלם. ההקלטה תתומלל במלואה בסיום.',
    full: 'ההקלטה תתומלל במלואה בסיום',
  }[snap.liveState];
  const edits = [
    { id: 'translate', label: 'תרגום ל' + targetName, icon: Languages, prompt: '' },
    { id: 'summary', label: 'תקציר', icon: FileText, prompt: 'Summarize the key points concisely in the original language. Preserve names, dates, amounts and decisions.' },
    { id: 'shorten', label: 'קיצור', icon: AlignRight, prompt: 'Make this noticeably shorter without losing the request or its details. Preserve tone.' },
    { id: 'paragraphs', label: 'סידור לפסקאות', icon: Pilcrow, prompt: 'Organize the source into readable paragraphs. Use actual blank lines and a list if useful. Preserve every fact.' },
    { id: 'bullets', label: 'תבליטים', icon: List, prompt: 'Format the ideas as a plain text bulleted list. Start each item on a new line with •. Keep actionable details.' },
    { id: 'emoji', label: 'הוספת אימוג׳ים', icon: Smile, prompt: 'Format this message with natural line breaks and a few relevant emojis. Preserve meaning and tone.' },
  ];

  async function editDraft(mode, prompt) {
    if (writingBusy || !draftLocal.trim()) return;
    setWritingBusy(true);
    try {
      await bridge.invoke('polishDraft', { text: draftLocal, mode, instruction: prompt });
      setWritingOpen(false);
      setInstruction('');
      notify(mode === 'translate' ? 'הטיוטה תורגמה' : 'הטיוטה עודכנה');
    } catch (error) {
      if (error?.message === 'DRAFT_CHANGED') {
        notify('הטיוטה השתנתה', 'השינויים שלך נשמרו. אפשר להפעיל את הכלי שוב על הנוסח החדש.');
      } else if (['TRANSLATION_UNAVAILABLE', 'TRANSLATION_INCOMPLETE', 'INVALID_QWEN_REGION'].includes(error?.message)) {
        notify('התרגום המהיר לא הושלם', 'המקור נשמר. בדקו את חיבור Qwen או כבו תרגום מהיר ונסו שוב.');
      } else {
        notify('הפעולה לא הושלמה', error?.message === 'REWRITE_FAILED' ? 'הטיוטה המקורית נשמרה' : error?.message || 'נסו שוב בעוד רגע');
      }
    } finally {
      setWritingBusy(false);
    }
  }

  const targetPicker = (
    <select
      className="tb-select-trigger tb-quick-target"
      aria-label="שפת יעד לתרגום"
      value={prefs.targetLanguage || 'en'}
      disabled={writingBusy}
      onChange={event => bridge.invoke('updatePreferences', { targetLanguage: event.target.value })}
    >
      {targetLangItems.map(item => (
        <option key={item.value} value={item.value}>
          {WORLD_LANGUAGES.find(language => language.code === item.value)?.hebrewName || item.label}
        </option>
      ))}
    </select>
  );

  const qwenAvailable = Boolean(snap.providerKeys?.providers?.qwen?.configured);
  const fastTranslation = bridge.isWebView && ['zh', 'he'].includes(prefs.targetLanguage) && (
    <div className="tb-fast-translation">
      <Switch className="tb-switch" aria-label="תרגום מהיר עם Qwen MT"
        checked={prefs.fastChinese === true} disabled={writingBusy || (!qwenAvailable && !prefs.fastChinese)}
        onCheckedChange={fastChinese => bridge.invoke('updatePreferences', { fastChinese })}>
        <SwitchThumb className="tb-switch-thumb" />
      </Switch>
      <span>תרגום מהיר עם <bdi>Qwen MT</bdi></span>
      <span className="tb-queue-status">
        {qwenAvailable ? 'לתרגום לעברית או לסינית, הטקסט נשלח ל-Alibaba Cloud. עד 9,000 תווים.'
          : 'נדרש חיבור Qwen בהגדרות הספקים.'}
      </span>
    </div>
  );

  const presetSelectItems = useMemo(() => [
    { value: '__none__', label: 'ללא תבנית קבועה' },
    ...(snap.presets || []).map((p) => ({
      value: p.id,
      label: p.shortcut ? `${p.name} (${p.shortcut})` : p.name,
    })),
  ], [snap.presets]);

  const micSelectItems = useMemo(() => {
    const list = snap.microphones || [];
    if (list.length === 0) return [{ value: '-1', label: 'מיקרופון ברירת מחדל של המערכת' }];
    return list.map((m) => ({ value: String(m.deviceId), label: m.name }));
  }, [snap.microphones]);

  const dbModeItems = useMemo(() => [
    { value: 'convex', label: 'Convex Cloud (מומלץ - זמן אמת)' },
    { value: 'supabase', label: 'Supabase (PostgreSQL REST)' },
    { value: 'webhook', label: 'Custom Webhook (POST JSON)' },
  ], []);

  const behaviorItems = useMemo(() => [
    { value: 'toggle', label: 'לחיצה להפעלה / סיום (Toggle)' },
    { value: 'hold', label: 'החזקה לדיבור (Push-to-Talk)' },
  ], []);

  const pasteTargetItems = useMemo(() => {
    const items = [{ value: 'local', label: 'יעד הדבקה: המחשב הזה (מקומי)' }];
    const gt = snap.cloudLink?.guestTarget;
    if (gt?.active) {
      const onlineTag = gt.hostOnline === false ? ' (לא מקוון)' : ' (מחובר בקוד)';
      items.push({
        value: 'guest',
        label: `מחשב יעד: ${gt.hostName || 'מחשב מרוחק'}${onlineTag}`,
      });
    }
    const meshDevices = (snap.cloudLink?.devices || []).filter((d) => (d.canRevoke ?? !d.isSelf));
    for (const dev of meshDevices) {
      const stateTag = (dev.canSend ?? (!dev.isSelf && dev.online)) ? 'מחובר' : 'לא מקוון';
      const kindTag = dev.kind === 'phone' ? 'טלפון' : 'מחשב';
      items.push({
        value: `device:${dev.id}`,
        label: `${kindTag} בחשבון: ${dev.name} (${stateTag})`,
      });
    }
    if (
      prefs.pasteTargetMode === 'device'
      && prefs.pasteTargetDeviceId
      && !items.some((i) => i.value === `device:${prefs.pasteTargetDeviceId}`)
    ) {
      items.push({
        value: `device:${prefs.pasteTargetDeviceId}`,
        label: `מחשב יעד: ${prefs.pasteTargetLabel || 'מחשב מרוחק'}`,
      });
    }
    return items;
  }, [snap.cloudLink?.devices, snap.cloudLink?.guestTarget, prefs.pasteTargetMode, prefs.pasteTargetDeviceId, prefs.pasteTargetLabel]);

  const activePasteTargetValue = useMemo(() => {
    if (prefs.pasteTargetMode === 'guest' && snap.cloudLink?.guestTarget?.active) {
      return 'guest';
    }
    if (prefs.pasteTargetMode === 'device' && prefs.pasteTargetDeviceId) {
      return `device:${prefs.pasteTargetDeviceId}`;
    }
    return 'local';
  }, [prefs.pasteTargetMode, prefs.pasteTargetDeviceId, snap.cloudLink?.guestTarget]);

  const activeRemoteTargetLabel = useMemo(() => {
    if (activePasteTargetValue === 'guest') {
      return snap.cloudLink?.guestTarget?.hostName || prefs.pasteTargetLabel || 'מחשב יעד';
    }
    if (activePasteTargetValue.startsWith('device:')) {
      const id = activePasteTargetValue.slice('device:'.length);
      const found = (snap.cloudLink?.devices || []).find((d) => d.id === id);
      return found?.name || prefs.pasteTargetLabel || 'מחשב מרוחק';
    }
    return '';
  }, [activePasteTargetValue, snap.cloudLink?.devices, snap.cloudLink?.guestTarget, prefs.pasteTargetLabel]);

  function applyPasteTargetSelection(val) {
    if (!val || val === 'local') {
      bridge.invoke('updatePreferences', {
        pasteTargetMode: 'local',
        pasteTargetDeviceId: '',
        pasteTargetLabel: '',
      });
      return;
    }
    if (val === 'guest') {
      bridge.invoke('updatePreferences', {
        pasteTargetMode: 'guest',
        pasteTargetDeviceId: snap.cloudLink?.guestTarget?.hostDeviceId || '',
        pasteTargetLabel: snap.cloudLink?.guestTarget?.hostName || 'מחשב יעד',
      });
      return;
    }
    if (val.startsWith('device:')) {
      const id = val.slice('device:'.length);
      const dev = (snap.cloudLink?.devices || []).find((d) => d.id === id);
      bridge.invoke('updatePreferences', {
        pasteTargetMode: 'device',
        pasteTargetDeviceId: id,
        pasteTargetLabel: dev?.name || '',
      });
    }
  }

  // Expose deterministic self-test interface for DiagnosticsFixture.RunUiSelfTest
  useEffect(() => {
    window.__typebridgeTest = {
      ready: true,
      hydrated,
      getState: () => ({
        hydrated,
        activeTab,
        theme,
        spokenLanguage: prefs.language || 'he',
        targetLanguage: prefs.targetLanguage || 'en',
        spokenLanguageOptionCount: spokenLangItems.length,
        historyCount: (snap.history || []).length,
        dictionaryCount: (snap.dictionary || []).length,
        snippetsCount: (snap.snippets || []).length,
        presetsCount: (snap.presets || []).length,
        notesCount: (snap.notes || []).length,
        meetingsCount: (snap.meetings || []).length,
        shortcutsCount: (prefs.shortcuts || []).length,
        enginesCount: 3,
        micCount: (snap.microphones || []).length,
        micOptionCount: micSelectItems.length,
        totalWordsText: Number(snap.stats?.totalWords || 0).toLocaleString('en-US'),
        mcpConfigured: Boolean(snap.mcpConfigJson),
        guestTtlCount: 3,
        dbMode,
        voiceActivationEnabled: Boolean(prefs.voiceActivationEnabled),
        wakePhrase: prefs.voiceWakePhrase || '',
        stopPhrase: prefs.voiceStopPhrase || '',
        casualStyle: prefs.casualStyle || 'casual',
        liveMode: prefs.liveMode || 'always',
        liveLanguages: prefs.liveLanguages || ['en'],
        pasteTargetMode: prefs.pasteTargetMode || 'local',
        platform: snap.platform || 'windows',
      }),
      setTab: (nextTab) => {
        setActiveTab(nextTab);
        if (nextTab === 'cloud') bridge.invoke('refreshDevices').catch(() => {});
        return true;
      },
      setTheme: (nextTheme) => {
        setTheme(nextTheme === 'dark' ? 'dark' : 'light');
        return true;
      },
      selectLanguage: async (kind, code) => {
        const patch = kind === 'target' ? { targetLanguage: code } : { language: code };
        await bridge.invoke('updatePreferences', patch);
        return true;
      },
      setVoicePhrases: async (wake, stop) => {
        setWakeInput(wake);
        setStopInput(stop);
        await bridge.invoke('saveVoicePhrases', { wakePhrase: wake, stopPhrase: stop });
        return true;
      },
      resetVoicePhrases: async () => {
        await bridge.invoke('resetVoicePhrases', {});
        return true;
      },
      setDbMode: (mode) => {
        setDbMode(mode);
        return true;
      },
    };
    if (hydrated && bridge.isWebView) {
      window.chrome.webview.postMessage({ type: 'hubHydrated' });
    }
  }, [hydrated, activeTab, theme, prefs, snap, dbMode, spokenLangItems.length, micSelectItems.length, bridge]);

  // Filtered lists
  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    const list = snap.history || [];
    if (!q) return list;
    return list.filter((h) =>
      (h.bodyText || '').toLowerCase().includes(q)
      || (h.titleLine || '').toLowerCase().includes(q)
    );
  }, [snap.history, historyQuery]);

  const groupedHistory = useMemo(
    () => groupHistoryByDate(filteredHistory),
    [filteredHistory]
  );

  useEffect(() => {
    if (audioRow && (activeTab !== 'home' || !filteredHistory.some(item => item.id === audioRow && item.hasAudio))) {
      setAudioRow('');
    }
  }, [activeTab, filteredHistory, audioRow]);

  const filteredDictionary = useMemo(() => {
    const q = dictSearch.trim().toLowerCase();
    return (snap.dictionary || []).filter((item) => {
      if (dictFilter === 'manual' && item.autoLearned) return false;
      if (dictFilter === 'auto' && !item.autoLearned) return false;
      if (!q) return true;
      return (item.term || '').toLowerCase().includes(q)
        || (item.replacement || '').toLowerCase().includes(q);
    });
  }, [snap.dictionary, dictFilter, dictSearch]);

  const filteredNotes = useMemo(() => {
    const q = noteSearch.trim().toLowerCase();
    const list = snap.notes || [];
    if (!q) return list;
    return list.filter((n) =>
      (n.title || '').toLowerCase().includes(q)
      || (n.content || '').toLowerCase().includes(q)
    );
  }, [snap.notes, noteSearch]);

  if (!authed && !bridge.isWebView) {
    return (
      <div className="tb-browser-gate" dir="rtl">
        <form
          className="tb-gate-card"
          onSubmit={async (e) => {
            e.preventDefault();
            setGateError('');
            try {
              await bridge.connectBrowserToken(gateToken);
            } catch (err) {
              setGateError(err?.message || 'קוד החיבור נדחה');
            }
          }}
        >
          <div className="tb-brand-left">
            <div className="tb-brand-mark"><Mic size={17} strokeWidth={2} /></div>
            <div className="tb-brand-title" dir="ltr">
              TypeBridge <span className="tb-version-pill">{snap.preview ? 'Preview' : snap.version}</span>
            </div>
          </div>
          <h1 className="tb-page-title">חיבור למרחב הכתיבה המקומי</h1>
          <p className="tb-page-subtitle">
            הזינו את קוד החיבור של השרת המקומי כדי לפתוח את מרכז השליטה בדפדפן.
          </p>
          <PasswordInput
            className="tb-password-root"
            value={gateToken}
            onValueChange={setGateToken}
            autoComplete="off"
          >
            <PasswordInputControl
              className="tb-password-control"
              placeholder="הדביקו קוד חיבור (Pairing Token)"
            />
            <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת קוד">
              <Eye size={15} />
            </PasswordInputToggle>
          </PasswordInput>
          {(gateError || snap.browserGateMessage) && <div className="tb-badge" data-tone="danger" role="alert">{gateError || snap.browserGateMessage}</div>}
          <button type="submit" className="tb-btn tb-btn-primary">חיבור למכשיר</button>
        </form>
      </div>
    );
  }

  const providerMap = new Map((snap.providers || []).map((p) => [p.id, p]));
  const windowsHost = bridge.isWindowsHost();
  const selectedProviders = prefs.selectedProviders;
  const syncedHistoryCount = (snap.history || []).filter((h) => h.cloudSynced).length;

  const liveLanguagesList = Array.isArray(prefs.liveLanguages) ? prefs.liveLanguages : ['en'];
  const liveLanguageSet = new Set(liveLanguagesList.map((c) => String(c || '').toLowerCase()));

  function toggleLiveLanguage(code, enabled) {
    const clean = String(code || '').trim().toLowerCase();
    if (!clean) return;
    const next = new Set(liveLanguageSet);
    if (enabled) next.add(clean);
    else next.delete(clean);
    bridge.invoke('updatePreferences', { liveLanguages: Array.from(next) });
  }

  const extraLiveLanguages = liveLanguagesList.filter((code) => {
    const lower = String(code || '').toLowerCase();
    return lower && !['en', 'he', 'auto'].includes(lower);
  });

  function renderElevenLabsLiveAndCasualSection(testIdSuffix) {
    const currentCasual = prefs.casualStyle || 'casual';
    const currentLiveMode = prefs.liveMode || 'always';
    return (
      <section className="tb-card" data-testid={`elevenlabs-live-card-${testIdSuffix}`}>
        <div className="tb-card-header">
          <div>
            <h2 className="tb-card-title">מהירות הכתבה, סגנון קז׳ואל ותמלול חי (ElevenLabs Scribe)</h2>
            <p className="tb-card-desc">
              ניקוי מיידי של מילות מילוי ("אה", "אממ"), שלוש נקודות ופסיקים מיותרים באפס השהיה, ותמלול חי בזמן דיבור עם תצוגה מקדימה לפי שפה.
            </p>
          </div>
          <span className="tb-badge" data-tone={prefs.isCurrentLanguageLive ? 'positive' : 'default'}>
            {prefs.isCurrentLanguageLive ? 'שפה פעילה: Scribe v3 Live' : 'שפה פעילה: Scribe v3 איכותי'}
          </span>
        </div>

        <div className="tb-setting-row">
          <div>
            <div className="tb-setting-title">סגנון ניקוי הכתבה מהיר (ללא השהיית AI נוספת)</div>
            <div className="tb-setting-sub">
              מפעיל no_verbatim ב-ElevenLabs בתוספת ניקוי מיידי של "אה", שלוש נקודות ופסיקים כבדים
            </div>
          </div>
          <SegmentedControl
            className="tb-segmented"
            value={currentCasual}
            onValueChange={(val) => val && bridge.invoke('updatePreferences', { casualStyle: val })}
          >
            <SegmentedControlIndicator className="tb-segmented-indicator" />
            <SegmentedControlItem className="tb-segmented-item" value="casual">
              קז׳ואל מהיר (ללא "אה" ופסיקים)
            </SegmentedControlItem>
            <SegmentedControlItem className="tb-segmented-item" value="clean">
              נקי עם פיסוק
            </SegmentedControlItem>
            <SegmentedControlItem className="tb-segmented-item" value="verbatim">
              מילולי מלא
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        <div className="tb-setting-row">
          <div>
            <div className="tb-setting-title">מצב תמלול חי בזמן דיבור (Scribe v3 Live + תצוגה מקדימה)</div>
            <div className="tb-setting-sub">
              כשהתמלול החי ברור ובשפה אחת, הטקסט מוכן בסיום הדיבור. כשיש ערבוב שפות, חוסר בהירות או ניתוק, נעבור לתמלול ההקלטה המלאה.
            </div>
          </div>
          <SegmentedControl
            className="tb-segmented"
            value={currentLiveMode}
            onValueChange={(val) => val && bridge.invoke('updatePreferences', { liveMode: val })}
          >
            <SegmentedControlIndicator className="tb-segmented-indicator" />
            <SegmentedControlItem className="tb-segmented-item" value="per_language">
              לפי שפה
            </SegmentedControlItem>
            <SegmentedControlItem className="tb-segmented-item" value="always">
              חי עם גיבוי (מומלץ)
            </SegmentedControlItem>
            <SegmentedControlItem className="tb-segmented-item" value="off">
              תמלול מלא בלבד
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        {currentLiveMode === 'per_language' && (
          <div className="tb-list-rows" data-testid={`live-languages-list-${testIdSuffix}`}>
            {[
              { code: 'en', title: 'אנגלית (English)', subOn: 'לייב מהיר + תצוגה מקדימה בזמן דיבור', subOff: 'רגיל איכותי (Scribe v3)' },
              { code: 'he', title: 'עברית (Hebrew)', subOn: 'לייב מהיר + תצוגה מקדימה בזמן דיבור', subOff: 'רגיל איכותי (Scribe v3 - מומלץ לדיוק מרבי בעברית)' },
              { code: 'auto', title: 'זיהוי שפה אוטומטי (Auto)', subOn: 'לייב מהיר + תצוגה מקדימה בזמן דיבור', subOff: 'רגיל איכותי (Scribe v3)' },
            ].map((row) => {
              const isLive = liveLanguageSet.has(row.code);
              return (
                <div key={row.code} className="tb-row-item">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span className="tb-setting-title">{row.title}</span>
                      <span className="tb-badge" data-tone={isLive ? 'positive' : 'default'}>
                        {isLive ? 'לייב פעיל' : 'רגיל איכותי'}
                      </span>
                    </div>
                    <div className="tb-setting-sub">{isLive ? row.subOn : row.subOff}</div>
                  </div>
                  <Switch
                    className="tb-switch"
                    checked={isLive}
                    onCheckedChange={(next) => toggleLiveLanguage(row.code, next)}
                    aria-label={row.title}
                  >
                    <SwitchThumb className="tb-switch-thumb" />
                  </Switch>
                </div>
              );
            })}

            {extraLiveLanguages.map((code) => {
              const meta = WORLD_LANGUAGES.find((l) => l.code.toLowerCase() === String(code).toLowerCase());
              const label = meta ? `${meta.hebrewName} (${meta.name})` : code;
              return (
                <div key={code} className="tb-row-item">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span className="tb-setting-title">{label}</span>
                      <span className="tb-badge" data-tone="positive">לייב פעיל</span>
                    </div>
                    <div className="tb-setting-sub">לייב מהיר + תצוגה מקדימה בזמן דיבור</div>
                  </div>
                  <Switch
                    className="tb-switch"
                    checked
                    onCheckedChange={(next) => toggleLiveLanguage(code, next)}
                    aria-label={label}
                  >
                    <SwitchThumb className="tb-switch-thumb" />
                  </Switch>
                </div>
              );
            })}

            <div style={{ maxWidth: '340px', marginTop: '4px' }}>
              <label className="tb-field-label">הוספת שפה נוספת למצב לייב</label>
              <Combobox
                items={targetLangItems}
                value=""
                onValueChange={(val) => {
                  if (val) toggleLiveLanguage(val, true);
                }}
                filter="contains"
              >
                <div className="tb-combo-box-wrap">
                  <ComboboxInput
                    className="tb-combo-input"
                    placeholder="חפשו שפה להפעלה בלייב (למשל Spanish, Russian)..."
                  />
                  <ComboboxTrigger className="tb-combo-trigger" aria-label="בחירת שפה ללייב">
                    <ChevronDown size={15} />
                  </ComboboxTrigger>
                </div>
                <ComboboxContent className="tb-combo-popup" sideOffset={6}>
                  <ComboboxList className="tb-combo-list" />
                  <ComboboxEmpty className="tb-combo-empty">לא נמצאה שפה ברשימה</ComboboxEmpty>
                </ComboboxContent>
              </Combobox>
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <>
      <Tabs
        className="tb-shell-tabs"
        orientation={compactNav ? 'horizontal' : 'vertical'}
        value={activeTab}
        onValueChange={(next) => {
          if (!next) return;
          setActiveTab(next);
          if (next === 'cloud') bridge.invoke('refreshDevices').catch(() => {});
        }}
      >
        {/* Right-Docked Studio Sidebar */}
        <aside className="tb-sidebar" data-testid="sidebar">
          <div className="tb-brand-row">
            <div className="tb-brand-left">
              <div className="tb-brand-mark">
                <Mic size={17} strokeWidth={2} />
              </div>
              <div className="tb-brand-title" dir="ltr">
                TypeBridge
                <span className="tb-version-pill">{snap.preview ? 'Preview' : snap.version}</span>
              </div>
            </div>
            {(snap.update?.available || snap.update?.installing) && (
              <button
                type="button"
                className="tb-update-btn"
                data-testid="update-button"
                disabled={Boolean(snap.update?.installing)}
                title={`עדכון לגרסה ${snap.update?.latest || ''}`}
                onClick={() => {
                  bridge.invoke('installUpdate').catch((err) => notify('העדכון נכשל', err?.message || ''));
                }}
              >
                <ArrowDownCircle size={14} strokeWidth={2.1} />
                <span>
                  {snap.update?.installing
                    ? `${Math.round((snap.update?.progress || 0) * 100)}%`
                    : `Update ${snap.update?.latest || ''}`}
                </span>
              </button>
            )}
            <button
              type="button"
              className="tb-icon-btn"
              data-testid="theme-toggle"
              title={theme === 'dark' ? 'מעבר למצב בהיר' : 'מעבר למצב כהה'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun size={15} strokeWidth={1.85} /> : <Moon size={15} strokeWidth={1.85} />}
            </button>
          </div>

          <TabsList className="tb-nav-list" aria-label="ניווט ראשי">
            <TabsTab className="tb-nav-tab" value="home" data-testid="nav-home">
              <span className="tb-nav-icon"><Sparkles size={16} strokeWidth={1.8} /></span>
              <span>בית והיסטוריה</span>
              {(snap.history || []).length > 0 && (
                <span className="tb-nav-badge">{(snap.history || []).length}</span>
              )}
            </TabsTab>
            <TabsTab className="tb-nav-tab" value="dictionary" data-testid="nav-dictionary">
              <span className="tb-nav-icon"><BookOpen size={16} strokeWidth={1.8} /></span>
              <span>מילון וקיצורים</span>
              {(snap.dictionary || []).length > 0 && (
                <span className="tb-nav-badge">{(snap.dictionary || []).length}</span>
              )}
            </TabsTab>
            <TabsTab className="tb-nav-tab" value="styles" data-testid="nav-styles">
              <span className="tb-nav-icon"><Languages size={16} strokeWidth={1.8} /></span>
              <span>סגנונות ושפות</span>
            </TabsTab>
            <TabsTab className="tb-nav-tab" value="notes" data-testid="nav-notes">
              <span className="tb-nav-icon"><FileText size={16} strokeWidth={1.8} /></span>
              <span>פתקים ופגישות</span>
              {((snap.notes || []).length + (snap.meetings || []).length) > 0 && (
                <span className="tb-nav-badge">
                  {(snap.notes || []).length + (snap.meetings || []).length}
                </span>
              )}
            </TabsTab>
            <TabsTab className="tb-nav-tab" value="cloud" data-testid="nav-cloud">
              <span className="tb-nav-icon"><Cloud size={16} strokeWidth={1.8} /></span>
              <span>מכשירים וענן</span>
            </TabsTab>
            <TabsTab className="tb-nav-tab" value="settings" data-testid="nav-settings">
              <span className="tb-nav-icon"><Sliders size={16} strokeWidth={1.8} /></span>
              <span>הגדרות ומקשים</span>
            </TabsTab>
          </TabsList>

          <div className="tb-sidebar-spacer" />

          {/* Live System Health & Quick Controls Footer */}
          <div className="tb-sidebar-card" data-testid="status-card">
            <div className="tb-health-row">
              <span className="tb-health-dot" data-state={snap.healthState || 'Ready'} />
              <span>{snap.status || 'מוכן להדבקה'}</span>
            </div>
            <div className="tb-sidebar-sub">{snap.lastActivity || 'מוכן להכתבה בכל חלון'}</div>
            <div className="tb-sidebar-actions">
              <button
                type="button"
                className="tb-btn tb-btn-sm"
                style={{ flex: 1 }}
                disabled={!bridge.isWebView}
                title={!bridge.isWebView ? 'השהיית ההכתבה זמינה באפליקציית המחשב' : undefined}
                onClick={() => bridge.invoke('togglePause')}
              >
                <Pause size={13} />
                <span>{snap.paused ? 'המשך' : 'השהה'}</span>
              </button>
              <button
                type="button"
                className="tb-btn tb-btn-sm"
                style={{ flex: 1 }}
                disabled={!bridge.isWebView}
                onClick={() => bridge.invoke('cycleFloatingBar')}
                title={bridge.isWebView ? 'החלפת מצב תצוגת הסרגל הצף' : 'הסרגל הצף זמין באפליקציית המחשב'}
              >
                <span>
                  {prefs.floatingBarMode === 'talking_only'
                    ? 'סרגל: בדיבור'
                    : prefs.floatingBarMode === 'hidden'
                      ? 'סרגל: מוסתר'
                      : 'סרגל: זעיר'}
                </span>
              </button>
            </div>
          </div>
        </aside>

        {/* Scrollable Studio Workspace */}
        <main className="tb-main-scroll">
          {/* 1. HOME & HISTORY */}
          <TabsPanel className="tb-panel" value="home" data-testid="panel-home">
            <header className="tb-page-header">
              <div>
                <h1 className="tb-page-title">מרכז ההכתבה החיה</h1>
                <p className="tb-page-subtitle">
                  {snap.preview ? 'אפשר להתחיל הקלטה נוספת בזמן שהתמלול הקודם מסתיים. ההיסטוריה נשמרת במחשב הזה.'
                    : 'הכתבה מהירה ללא השהיה לכל שדה טקסט במחשב, עם שמירת שמע אוטומטית וליטוש חכם.'}
                </p>
              </div>
              <div className="tb-header-pills">
                <button
                  type="button"
                  className="tb-btn tb-btn-soft"
                  onClick={async () => {
                    if (bridge.isWebView) await bridge.invoke('captureLens');
                    setLensOpen(true);
                  }}
                >
                  <ScanSearch size={15} strokeWidth={1.8} />
                  <span>עדשת מסך חכמה</span>
                </button>
                {snap.preview ? (
                  <button type="button" className="tb-btn" onClick={() => setActiveTab('settings')}>
                    <Sliders size={14} strokeWidth={1.8} />
                    <span>הגדרות תמלול</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => setActiveTab('cloud')}
                  >
                    <Globe size={14} strokeWidth={1.8} />
                    <span>
                      {snap.account?.signedIn ? snap.account.email : 'חיבור Google וענן'}
                    </span>
                  </button>
                )}
              </div>
            </header>

            {/* Wispr-Style Hero Metrics */}
            <section className="tb-metrics-grid" data-testid="hero-metrics">
              <div className="tb-metric-card">
                <div className="tb-metric-top">
                  <span>רצף ימי עבודה</span>
                  <Flame size={15} strokeWidth={1.8} />
                </div>
                <div className="tb-metric-value">{snap.stats?.dayStreak || 0} ימים</div>
                <div className="tb-metric-foot">קצב עקבי ללא הקלדה ידנית</div>
              </div>
              <div className="tb-metric-card">
                <div className="tb-metric-top">
                  <span>מילים שהוכתבו</span>
                  <MessageSquare size={15} strokeWidth={1.8} />
                </div>
                <div className="tb-metric-value" data-testid="stat-total-words">
                  {Number(snap.stats?.totalWords || 0).toLocaleString('en-US')}
                </div>
                <div className="tb-metric-foot">
                  היום: {Number(snap.stats?.wordsToday || 0).toLocaleString('en-US')} מילים
                </div>
              </div>
              <div className="tb-metric-card">
                <div className="tb-metric-top">
                  <span>מהירות דיבור ממוצעת</span>
                  <Gauge size={15} strokeWidth={1.8} />
                </div>
                <div className="tb-metric-value"><span dir="ltr">{Math.round(snap.stats?.averageWpm || 0)} WPM</span></div>
                <div className="tb-metric-foot">מהיר פי 3.4 מהקלדה רגילה</div>
              </div>
              <div className="tb-metric-card">
                <div className="tb-metric-top">
                  <span>זמן שנחסך</span>
                  <Clock size={15} strokeWidth={1.8} />
                </div>
                <div className="tb-metric-value">{Math.round(snap.stats?.minutesSaved || 0)} דק׳</div>
                <div className="tb-metric-foot">
                  מסונכרן לענן: {syncedHistoryCount} תמלולים
                </div>
              </div>
            </section>

            {/* Active Shortcut & Wake Strip */}
            {snap.preview ? (
              <div className="tb-shortcut-strip" data-testid="preview-dictation">
                <div className="tb-shortcut-chips">
                  <span>הקליטו מהכפתור למטה. קיצורי המערכת נשארים בגרסה הרגילה.</span>
                </div>
                <div className="tb-btn-group">
                  <span id="preview-paste-label">הדבקה אוטומטית לשדה הפעיל</span>
                  <Switch
                    className="tb-switch"
                    aria-labelledby="preview-paste-label"
                    checked={Boolean(prefs.instantPaste)}
                    onCheckedChange={(next) => bridge.invoke('updatePreferences', { instantPaste: next })}
                  >
                    <SwitchThumb className="tb-switch-thumb" />
                  </Switch>
                </div>
              </div>
            ) : (
              <div className="tb-shortcut-strip">
                <div className="tb-shortcut-chips">
                  <span>החזקה לדיבור:</span>
                  <kbd className="tb-kbd">{snap.shortcutHints?.holdGesture || 'Ctrl+Win'}</kbd>
                  <span>הפעלה חופשית:</span>
                  <kbd className="tb-kbd">{snap.shortcutHints?.toggleGesture || 'Ctrl+Alt+Space'}</kbd>
                  {prefs.voiceActivationEnabled && (
                    <>
                      <span>הפעלה קולית:</span>
                      <kbd className="tb-kbd">
                        "{snap.shortcutHints?.primaryWake || 'Bridgy'}" / "{snap.shortcutHints?.primaryStop || "that's it"}"
                      </kbd>
                    </>
                  )}
                </div>
                <div className="tb-btn-group">
                  <Select
                    items={pasteTargetItems}
                    value={activePasteTargetValue}
                    onValueChange={(val) => applyPasteTargetSelection(val)}
                  >
                    <SelectTrigger className="tb-select-trigger" data-testid="paste-target-select" aria-label="יעד הדבקה">
                      <Monitor size={13} />
                      <SelectValue placeholder="יעד הדבקה: המחשב הזה" />
                      <ChevronDown size={13} />
                    </SelectTrigger>
                    <SelectContent className="tb-select-popup" sideOffset={6}>
                      <SelectList className="tb-select-list" />
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    className="tb-btn tb-btn-sm"
                    onClick={() => setActiveTab('cloud')}
                    title="חיבור ממחשב למחשב ושיתוף מסך"
                  >
                    <Link2 size={13} />
                    <span>מחשב למחשב</span>
                  </button>
                  <button
                    type="button"
                    className="tb-btn tb-btn-sm"
                    onClick={() => setActiveTab('settings')}
                  >
                    <Keyboard size={13} />
                    <span>עריכת קיצורים</span>
                  </button>
                </div>
              </div>
            )}

            {activePasteTargetValue !== 'local' && (
              <div className="tb-shortcut-strip" data-testid="remote-target-banner">
                <div className="tb-shortcut-chips">
                  <Monitor size={14} />
                  <strong>הדבקה אוטומטית למחשב מרוחק פעילה:</strong>
                  <span className="tb-badge" data-tone="positive">{activeRemoteTargetLabel}</span>
                  <span style={{ color: 'var(--fg-secondary)' }}>
                    כל הכתבה במחשב זה תוצפן ותודבק ישירות בשדה הפעיל במחשב היעד (מתאים לשיתוף מסך ועבודה מרחוק).
                  </span>
                </div>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  onClick={() => applyPasteTargetSelection('local')}
                >
                  החזר להדבקה במחשב זה
                </button>
              </div>
            )}

            {/* Live Dictation & Draft Studio */}
            <section className="tb-card" data-testid="draft-studio">
              <div className="tb-studio-bar">
                <div className="tb-btn-group">
                  <DictationOrbButton
                    className="tb-orb-btn"
                    data-testid="record-orb"
                    disabled={!bridge.isWebView}
                    recording={snap.isDictating}
                    transcribing={snap.isTranscribing}
                    voiceActive={wave.voiceActive}
                    onToggle={() => bridge.invoke('toggleRecord')}
                  >
                    {snap.isDictating ? <Square size={15} fill="currentColor" /> : <Mic size={16} />}
                    <span>
                      {!bridge.isWebView ? 'הקלטה זמינה באפליקציית המחשב' : snap.isDictating ? 'סיום ותמלול' : snap.isTranscribing ? 'הקלטה נוספת' : 'הקלטה במחשב'}
                    </span>
                  </DictationOrbButton>
                  {snap.isDictating && (
                    <button
                      type="button"
                      className="tb-btn tb-btn-danger"
                      onClick={() => bridge.invoke('cancelRecord')}
                    >
                      ביטול
                    </button>
                  )}
                </div>

                <div className="tb-waveform-box">
                  <div className="tb-waveform-bars" aria-hidden="true">
                    {(wave.bars || []).map((h, idx) => (
                      <span
                        key={idx}
                        className="tb-wave-bar"
                        data-recording={snap.isDictating ? 'true' : 'false'}
                        data-active={wave.voiceActive ? 'true' : 'false'}
                        style={{ height: `${Math.max(3, Math.min(24, Number(h || 3)))}px` }}
                      />
                    ))}
                  </div>
                  <span className="tb-timer-mono">{wave.elapsedText || '0:00'}</span>
                </div>

                <div className="tb-btn-group">
                  <SegmentedControl
                    className="tb-segmented"
                    value={prefs.mode || 'dictation'}
                    onValueChange={(val) => val && bridge.invoke('updatePreferences', { mode: val })}
                  >
                    <SegmentedControlIndicator className="tb-segmented-indicator" />
                    <SegmentedControlItem className="tb-segmented-item" value="dictation">
                      הכתבה נקייה
                    </SegmentedControlItem>
                    <SegmentedControlItem className="tb-segmented-item" value="polish">
                      ניסוח מלוטש
                    </SegmentedControlItem>
                    <SegmentedControlItem className="tb-segmented-item" value="translate">
                      תרגום ישיר
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <Select
                    items={presetSelectItems}
                    value={prefs.selectedPresetId || '__none__'}
                    onValueChange={(val) =>
                      bridge.invoke('updatePreferences', {
                        selectedPresetId: !val || val === '__none__' ? '' : val,
                      })
                    }
                  >
                    <SelectTrigger className="tb-select-trigger" aria-label="תבנית ניסוח">
                      <SelectValue placeholder="ללא תבנית קבועה" />
                      <ChevronDown size={14} />
                    </SelectTrigger>
                    <SelectContent className="tb-select-popup" sideOffset={6}>
                      <SelectList className="tb-select-list" />
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {bridge.isWebView && (
                <div className="tb-live-controls" data-testid="desktop-live-mode">
                  <div className="tb-btn-group">
                    <SegmentedControl
                      className="tb-segmented"
                      value={prefs.liveMode || 'always'}
                      onValueChange={value => value && bridge.invoke('updatePreferences', { liveMode: value })}
                    >
                      <SegmentedControlIndicator className="tb-segmented-indicator" />
                      <SegmentedControlItem className="tb-segmented-item" value="always">זמן אמת</SegmentedControlItem>
                      <SegmentedControlItem className="tb-segmented-item" value="per_language">לפי שפה</SegmentedControlItem>
                      <SegmentedControlItem className="tb-segmented-item" value="off">תמלול מלא</SegmentedControlItem>
                    </SegmentedControl>
                    {prefs.mode === 'translate' && targetPicker}
                  </div>
                  <span role="status" className="tb-queue-status" data-testid="pending-transcriptions">
                    {pending > 0 ? (
                      <><Clock size={14} />{pending === 1 ? 'הקלטה אחת בעיבוד' : pending + ' הקלטות בעיבוד'}</>
                    ) : snap.isDictating ? 'שינוי הגדרות יחול על ההקלטה הבאה'
                      : (prefs.selectedProviders?.length !== 1 || prefs.selectedProviders[0] !== 'elevenlabs')
                        ? 'זמן אמת זמין כשבוחרים רק ב-ElevenLabs'
                        : prefs.liveMode === 'off' || (prefs.liveMode === 'per_language' && !prefs.isCurrentLanguageLive)
                          ? 'תמלול מלא בסיום הדיבור'
                          : 'תמלול מלא אוטומטי כשיש ערבוב שפות או מילים לא ברורות'}
                  </span>
                </div>
              )}

              {prefs.mode === 'translate' && fastTranslation}

              {snap.isDictating && liveLabel && (
                <div className="tb-live-preview-box" data-testid="live-preview-box">
                  {snap.liveState === 'live' && <span className="tb-badge">{liveLabel}</span>}
                  <span
                    className={livePreview ? 'tb-live-preview-text' : 'tb-live-preview-text tb-live-preview-muted'}
                    dir="auto"
                  >
                    {snap.liveState === 'live' ? livePreview || 'מקשיב לדיבור…' : liveLabel}
                  </span>
                </div>
              )}

              <textarea
                className="tb-textarea tb-draft-area"
                data-testid="draft-textarea"
                dir="auto"
                value={draftLocal}
                onChange={(e) => {
                  const next = e.target.value;
                  setDraftLocal(next);
                  bridge.invoke('updateDraft', { text: next });
                }}
                placeholder="דברו בכל חלון או לחצו על 'הקלטה במחשב'. הטקסט האחרון נשמר כאן לעריכה, ליטוש או הדבקה חכמה..."
              />

              <div className="tb-toolbar-row">
                <div className="tb-btn-group">
                  <button
                    type="button"
                    className="tb-btn tb-btn-primary"
                    disabled={!draftLocal.trim() || writingBusy}
                    onClick={() => {
                      const mode = prefs.mode === 'translate' ? 'translate' : 'polish';
                      const basic = !prefs.selectedPresetId || prefs.selectedPresetId === 'polish-default';
                      editDraft(mode, mode === 'polish' && basic
                        ? 'Polish with paragraph breaks between ideas. Use bullets for real lists. Keep voice and meaning.' : '');
                    }}
                  >
                    <Sparkles size={14} />
                    <span>{prefs.mode === 'translate' ? 'תרגם טיוטה' : 'לטש ניסוח'}</span>
                  </button>
                  {bridge.isWebView && (
                    <button type="button" className="tb-btn" data-testid="draft-ai"
                      aria-haspopup="dialog" disabled={!draftLocal.trim() || writingBusy}
                      onClick={() => setWritingOpen(true)}>
                      <WandSparkles size={14} /> כלי AI
                    </button>
                  )}
                  <button
                    type="button"
                    className="tb-btn"
                    disabled={!snap.canUndoPolish}
                    onClick={() => bridge.invoke('undoPolish')}
                  >
                    <Undo2 size={14} />
                    <span>בטל ליטוש</span>
                  </button>
                  <button
                    type="button"
                    className="tb-btn tb-btn-soft"
                    disabled={!draftLocal.trim()}
                    onClick={() =>
                      runAction('paste', async () => {
                        if (!bridge.isWebView) {
                          setPracticeText((prev) => (prev ? `${prev} ${draftLocal}` : draftLocal));
                          notify('בוצעה הדבקה');
                          return;
                        }
                        const res = await bridge.invoke('pasteDraft', { text: draftLocal });
                        if (res?.target === 'practice') {
                          setPracticeText((prev) => (prev ? `${prev} ${draftLocal}` : draftLocal));
                        }
                        notify('בוצעה הדבקה', res?.message || '');
                      })
                    }
                  >
                    <ClipboardPaste size={14} />
                    <span>הדבק בשדה התרגול</span>
                  </button>
                  {activePasteTargetValue !== 'local' && (
                    <button
                      type="button"
                      className="tb-btn tb-btn-soft"
                      disabled={!draftLocal.trim() || busyAction === 'sendRemoteDraft'}
                      onClick={() =>
                        runAction('sendRemoteDraft', async () => {
                          const res = await bridge.invoke('sendDraftToActiveTarget', { text: draftLocal });
                          notifyDelivery(res, res?.targetName || activeRemoteTargetLabel);
                        })
                      }
                    >
                      <Send size={14} />
                      <span>הדבק ב-{activeRemoteTargetLabel}</span>
                    </button>
                  )}
                </div>

                <div className="tb-btn-group">
                  <button
                    type="button"
                    className="tb-btn"
                    disabled={!draftLocal.trim()}
                    onClick={() => {
                      bridge.invoke('copyText', { text: draftLocal });
                      notify('הטיוטה הועתקה ללוח');
                    }}
                  >
                    <Copy size={14} />
                    <span>העתק</span>
                  </button>
                  <button
                    type="button"
                    className="tb-btn"
                    disabled={!draftLocal}
                    onClick={() => {
                      setDraftLocal('');
                      bridge.invoke('clearDraft');
                    }}
                  >
                    <Trash2 size={14} />
                    <span>נקה</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="tb-field-label">שדה תרגול מהיר (לבדיקת הכתבה והדבקה במקום)</label>
                <input
                  type="text"
                  className="tb-input"
                  dir="auto"
                  id="PracticeField"
                  value={practiceText}
                  onChange={(e) => setPracticeText(e.target.value)}
                  placeholder="מקמו כאן את הסמן והחזיקו Ctrl+Win כדי לבדוק הכתבה מיידית..."
                />
              </div>
            </section>

            {/* Date-Grouped Transcript History */}
            <section className="tb-card" data-testid="history-section">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">יומן הכתבות ושחזור הקלטות</h2>
                  <p className="tb-card-desc">
                    כל הקלטה נשמרת מקומית בקובץ שמע כך שלעולם לא תאבדו משפט גם ללא אינטרנט.
                  </p>
                </div>
                <div className="tb-btn-group">
                  <div style={{ position: 'relative', width: '210px' }}>
                    <input
                      type="search"
                      className="tb-input"
                      value={historyQuery}
                      onChange={(e) => setHistoryQuery(e.target.value)}
                      placeholder="חיפוש בתמלולים..."
                    />
                  </div>
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => bridge.invoke('refreshHistory')}
                  >
                    <RefreshCw size={13} />
                    <span>רענון</span>
                  </button>
                  <button
                    type="button"
                    className="tb-btn tb-btn-soft"
                    disabled={busyAction === 'syncCloud'}
                    onClick={() =>
                      runAction('syncCloud', async () => {
                        const r = await bridge.invoke('syncCloudNow');
                        notify('סנכרון הושלם', `סונכרנו ${r?.count ?? 0} תמלולים לענן`);
                      })
                    }
                  >
                    <Cloud size={14} />
                    <span>סנכרון ענן</span>
                  </button>
                </div>
              </div>

              {groupedHistory.length === 0 ? (
                <div className="tb-empty-state">
                  {snap.preview ? 'התחילו עם ״הקלטה במחשב״. כל הקלטה תופיע כאן בנפרד.'
                    : <>עדיין אין הכתבות שמורות. התחילו להכתיב עם {snap.shortcutHints?.holdGesture || 'Ctrl+Win'} והן יופיעו כאן.</>}
                </div>
              ) : (
                groupedHistory.map((grp) => (
                  <div key={grp.label}>
                    <div className="tb-date-group-label">{grp.label}</div>
                    <div className="tb-history-list">
                      {grp.items.map((item) => {
                        const isFailed = item.status === 'failed';
                        const isCanceled = item.errorCode === 'RECORDING_CANCELED_SAVED';
                        const isPlaying = (bridge.isWebView ? snap.playingHistoryId : audioRow) === item.id;
                        return (
                          <article key={item.id} className="tb-history-item" data-testid="history-row">
                            <div className="tb-history-meta-row">
                              <div className="tb-history-title">
                                <span>{item.titleLine}</span>
                                <span
                                  className="tb-badge"
                                  data-tone={isCanceled ? 'amber' : isFailed ? 'danger' : 'default'}
                                >
                                  {item.statusLabel}
                                </span>
                                {item.cloudSynced && (
                                  <span className="tb-badge" data-tone="positive">בענן</span>
                                )}
                              </div>
                              <span className="tb-timer-mono" style={{ fontSize: '11.5px', color: 'var(--fg-muted)' }}>
                                {item.metaLine}
                              </span>
                            </div>

                            <div className="tb-history-body tb-selectable">{item.bodyText}</div>

                            <div className="tb-btn-group">
                              {item.hasAudio && (
                                <button
                                  type="button"
                                  className="tb-btn tb-btn-sm tb-btn-soft"
                                  aria-pressed={isPlaying}
                                  onClick={() => bridge.isWebView
                                    ? runAction('playHistory', () => bridge.invoke('playHistoryAudio', { id: item.id }))
                                    : setAudioRow(current => current === item.id ? '' : item.id)}
                                >
                                  {isPlaying ? <Square size={12} /> : <Play size={12} />}
                                  <span>{isPlaying ? (bridge.isWebView ? 'עצירת השמעה' : 'סגירת הנגן') : 'השמעת הקלטה'}</span>
                                </button>
                              )}
                              {item.hasAudio && (
                                <button
                                  type="button"
                                  className="tb-btn tb-btn-sm"
                                  disabled={Boolean(snap.retryingHistoryId)}
                                  onClick={() => retranscribeHistory(item.id)}
                                >
                                  <RotateCcw size={12} />
                                  <span>{snap.retryingHistoryId === item.id ? 'מתבצע תמלול מחדש...' : 'תמלול מחדש'}</span>
                                </button>
                              )}
                              {Boolean(item.outputText) && (
                                <>
                                  <button
                                    type="button"
                                    className="tb-btn tb-btn-sm"
                                    onClick={() => {
                                      setDraftLocal(item.outputText);
                                      bridge.invoke('updateDraft', { text: item.outputText });
                                      notify('נטען לטיוטה');
                                    }}
                                  >
                                    <span>טעינה לטיוטה</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="tb-btn tb-btn-sm"
                                    onClick={() => {
                                      bridge.invoke('copyText', { text: item.outputText });
                                      notify('הטקסט הועתק ללוח');
                                    }}
                                  >
                                    <Copy size={12} />
                                    <span>העתקה</span>
                                  </button>
                                </>
                              )}
                            </div>
                            {!bridge.isWebView && isPlaying && item.hasAudio && (
                              <BrowserHistoryPlayer bridge={bridge} id={item.id} setAudioRow={setAudioRow} />
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </section>
          </TabsPanel>

          {/* 2. DICTIONARY & SNIPPETS */}
          <TabsPanel className="tb-panel" value="dictionary" data-testid="panel-dictionary">
            <header className="tb-page-header">
              <div>
                <h1 className="tb-page-title">מילון אישי וקיצורי קול</h1>
                <p className="tb-page-subtitle">
                  למדו את TypeBridge שמות פרטיים, מונחים מקצועיים וביטויים שמתרחבים אוטומטית בזמן דיבור.
                </p>
              </div>
              <SegmentedControl
                className="tb-segmented"
                value={dictSection}
                onValueChange={(v) => v && setDictSection(v)}
              >
                <SegmentedControlIndicator className="tb-segmented-indicator" />
                <SegmentedControlItem className="tb-segmented-item" value="dictionary">
                  מילון אישי ({(snap.dictionary || []).length})
                </SegmentedControlItem>
                <SegmentedControlItem className="tb-segmented-item" value="snippets">
                  קיצורי קול ({(snap.snippets || []).length})
                </SegmentedControlItem>
              </SegmentedControl>
            </header>

            {dictSection === 'dictionary' ? (
              <section className="tb-card">
                <div className="tb-card-header">
                  <div className="tb-btn-group">
                    <SegmentedControl
                      className="tb-segmented"
                      value={dictFilter}
                      onValueChange={(v) => v && setDictFilter(v)}
                    >
                      <SegmentedControlIndicator className="tb-segmented-indicator" />
                      <SegmentedControlItem className="tb-segmented-item" value="all">הכל</SegmentedControlItem>
                      <SegmentedControlItem className="tb-segmented-item" value="manual">ידני</SegmentedControlItem>
                      <SegmentedControlItem className="tb-segmented-item" value="auto">נלמד אוטומטית</SegmentedControlItem>
                    </SegmentedControl>
                    <input
                      type="search"
                      className="tb-input"
                      style={{ width: '200px' }}
                      value={dictSearch}
                      onChange={(e) => setDictSearch(e.target.value)}
                      placeholder="חיפוש מונח..."
                    />
                  </div>
                  <div className="tb-btn-group">
                    {!bridge.isWebView && (
                      <input
                        ref={dictionaryFileInput}
                        type="file"
                        accept=".csv,text/csv"
                        hidden
                        onChange={e => {
                          const file = e.target.files[0];
                          e.target.value = '';
                          if (file) runAction('importDictionaryCsv', async () => {
                            const { imported } = await bridge.invoke('importDictionaryCsv', { file });
                            notify(imported ? `יובאו ${imported} מונחים למילון האישי` : 'לא נמצאו מונחים לייבוא');
                          });
                        }}
                      />
                    )}
                    <button
                      type="button"
                      className="tb-btn tb-btn-sm"
                      disabled={busyAction === 'importDictionaryCsv'}
                      onClick={() => bridge.isWebView
                        ? runAction('importDictionaryCsv', () => bridge.invoke('importDictionaryCsv'))
                        : dictionaryFileInput.current.click()}
                    >
                      <Upload size={13} />
                      <span>ייבוא CSV</span>
                    </button>
                    <button
                      type="button"
                      className="tb-btn tb-btn-sm"
                      disabled={busyAction === 'exportDictionaryCsv'}
                      onClick={() => runAction('exportDictionaryCsv', async () => {
                        const result = await bridge.invoke('exportDictionaryCsv');
                        if (result.downloadRequested) notify('נשלחה בקשה להורדת המילון כקובץ CSV');
                      })}
                    >
                      <Download size={13} />
                      <span>ייצוא CSV</span>
                    </button>
                  </div>
                </div>

                <div className="tb-two-col">
                  <input
                    type="text"
                    className="tb-input"
                    dir="auto"
                    value={dictTerm}
                    onChange={(e) => setDictTerm(e.target.value)}
                    placeholder="איך שזה נשמע (למשל: קונקס / אנטיגרביטי)"
                  />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      className="tb-input"
                      dir="auto"
                      value={dictReplacement}
                      onChange={(e) => setDictReplacement(e.target.value)}
                      placeholder="איות מדויק להחלפה (למשל: Convex / Antigravity)"
                    />
                    <button
                      type="button"
                      className="tb-btn tb-btn-primary"
                      disabled={!dictTerm.trim()}
                      onClick={async () => {
                        await bridge.invoke('addDictionary', {
                          term: dictTerm.trim(),
                          replacement: (dictReplacement || dictTerm).trim(),
                        });
                        setDictTerm('');
                        setDictReplacement('');
                        notify('נוסף למילון האישי');
                      }}
                    >
                      <Plus size={14} />
                      <span>הוסף</span>
                    </button>
                  </div>
                </div>

                {filteredDictionary.length === 0 ? (
                  <div className="tb-empty-state">אין מונחים תואמים במילון האישי.</div>
                ) : (
                  <div className="tb-list-rows" data-testid="dictionary-list">
                    {filteredDictionary.map((d) => (
                      <div key={d.id} className="tb-row-item">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <strong dir="auto">{d.term}</strong>
                          {d.replacement && d.replacement !== d.term && (
                            <span style={{ color: 'var(--fg-secondary)' }} dir="auto">
                              {'->'} {d.replacement}
                            </span>
                          )}
                          <span className="tb-badge" data-tone={d.autoLearned ? 'positive' : 'default'}>
                            {d.autoLearned ? 'נלמד אוטומטית' : 'ידני'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="tb-btn tb-btn-sm tb-btn-danger"
                          aria-label={`מחיקת מונח: ${d.term}`}
                          disabled={busyAction === 'deleteDictionary'}
                          onClick={() => runAction('deleteDictionary', () => bridge.invoke('deleteDictionary', { id: d.id }))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <section className="tb-card">
                <div>
                  <h2 className="tb-card-title">קיצורי קול (Voice Snippets)</h2>
                  <p className="tb-card-desc">
                    אמרו מילת הזנקה קצרה והיא תוחלף אוטומטית בטקסט מלא, קישור או חתימה קבועה.
                  </p>
                </div>

                <div className="tb-two-col">
                  <input
                    type="text"
                    className="tb-input"
                    dir="auto"
                    value={snipTrigger}
                    onChange={(e) => setSnipTrigger(e.target.value)}
                    placeholder="מילת הזנקה בקול (למשל: חתימה שלי)"
                  />
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      className="tb-input"
                      dir="auto"
                      value={snipExpansion}
                      onChange={(e) => setSnipExpansion(e.target.value)}
                      placeholder="הטקסט המלא שייכתב..."
                    />
                    <button
                      type="button"
                      className="tb-btn tb-btn-primary"
                      disabled={!snipTrigger.trim() || !snipExpansion.trim()}
                      onClick={async () => {
                        await bridge.invoke('addSnippet', {
                          trigger: snipTrigger.trim(),
                          expansion: snipExpansion.trim(),
                        });
                        setSnipTrigger('');
                        setSnipExpansion('');
                        notify('קיצור הקול נשמר');
                      }}
                    >
                      <Plus size={14} />
                      <span>שמור</span>
                    </button>
                  </div>
                </div>

                {(snap.snippets || []).length === 0 ? (
                  <div className="tb-empty-state">עדיין לא הוגדרו קיצורי קול.</div>
                ) : (
                  <div className="tb-list-rows" data-testid="snippets-list">
                    {(snap.snippets || []).map((s) => (
                      <div key={s.id} className="tb-row-item">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <strong dir="auto">"{s.trigger}"</strong>
                          <span style={{ color: 'var(--fg-secondary)', fontSize: '12.5px' }} dir="auto">
                            {s.expansion}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="tb-btn tb-btn-sm tb-btn-danger"
                          aria-label={`מחיקת קיצור קול: ${s.trigger}`}
                          disabled={busyAction === 'deleteSnippet'}
                          onClick={() => runAction('deleteSnippet', () => bridge.invoke('deleteSnippet', { id: s.id }))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </TabsPanel>

          {/* 3. STYLES, LANGUAGES & ENGINES */}
          <TabsPanel className="tb-panel" value="styles" data-testid="panel-styles">
            <header className="tb-page-header">
              <div>
                <h1 className="tb-page-title">שפות עולם, מנועי תמלול וסגנונות AI</h1>
                <p className="tb-page-subtitle">
                  תמיכה ב-115+ שפות וניבים (כולל הודו, סרי לנקה, פיליפינים וניבים מותאמים) ללא מגבלת אורך הקלטה.
                </p>
              </div>
            </header>

            {/* Universal Searchable Language Comboboxes (@ui-sdk/react/combobox) */}
            <section className="tb-card">
              <div>
                <h2 className="tb-card-title">בחירת שפת דיבור ושפת יעד לתרגום</h2>
                <p className="tb-card-desc">
                  חפשו לפי שם שפה, מדינה או קוד (למשל India, Sri Lanka, Philippines, Tamil, Tagalog) או הקלידו ניב חופשי כמו Hinglish.
                </p>
              </div>
              <div className="tb-two-col">
                <div>
                  <label className="tb-field-label">שפת הדיבור במקור</label>
                  <Combobox
                    items={spokenLangItems}
                    value={prefs.language || 'he'}
                    onValueChange={(val) => val && bridge.invoke('updatePreferences', { language: val })}
                    filter="contains"
                  >
                    <div className="tb-combo-box-wrap">
                      <ComboboxInput
                        className="tb-combo-input"
                        data-testid="spoken-language-input"
                        placeholder="חפשו שפה או הקלידו ניב..."
                      />
                      <ComboboxTrigger className="tb-combo-trigger" aria-label="פתיחת רשימת שפות">
                        <ChevronDown size={15} />
                      </ComboboxTrigger>
                    </div>
                    <ComboboxContent className="tb-combo-popup" sideOffset={6}>
                      <ComboboxList className="tb-combo-list" />
                      <ComboboxCreate
                        className="tb-combo-create"
                        minLength={2}
                        onCreate={(text) => {
                          const cleaned = String(text || '').trim();
                          if (cleaned) bridge.invoke('updatePreferences', { language: cleaned });
                        }}
                      >
                        {(st) => `השתמש בשפה מותאמת: "${st.query}"`}
                      </ComboboxCreate>
                      <ComboboxEmpty className="tb-combo-empty">לא נמצאה שפה ברשימה</ComboboxEmpty>
                    </ComboboxContent>
                  </Combobox>
                </div>

                <div>
                  <label className="tb-field-label">שפת היעד (במצב תרגום ישיר)</label>
                  <Combobox
                    items={targetLangItems}
                    value={prefs.targetLanguage || 'en'}
                    onValueChange={(val) => val && bridge.invoke('updatePreferences', { targetLanguage: val })}
                    filter="contains"
                  >
                    <div className="tb-combo-box-wrap">
                      <ComboboxInput
                        className="tb-combo-input"
                        data-testid="target-language-input"
                        placeholder="בחרו שפת יעד לתרגום..."
                      />
                      <ComboboxTrigger className="tb-combo-trigger" aria-label="פתיחת שפות תרגום">
                        <ChevronDown size={15} />
                      </ComboboxTrigger>
                    </div>
                    <ComboboxContent className="tb-combo-popup" sideOffset={6}>
                      <ComboboxList className="tb-combo-list" />
                      <ComboboxCreate
                        className="tb-combo-create"
                        minLength={2}
                        onCreate={(text) => {
                          const cleaned = String(text || '').trim();
                          if (cleaned) bridge.invoke('updatePreferences', { targetLanguage: cleaned });
                        }}
                      >
                        {(st) => `תרגם אל ניב מותאם: "${st.query}"`}
                      </ComboboxCreate>
                      <ComboboxEmpty className="tb-combo-empty">לא נמצאה שפה ברשימה</ComboboxEmpty>
                    </ComboboxContent>
                  </Combobox>
                </div>
              </div>
            </section>

            {/* Multi-Engine ASR Architecture */}
            <section className="tb-card" data-testid="engines-section">
              <div>
                <h2 className="tb-card-title tb-engine-title">
                  מנועי תמלול פעילים <bdi dir="ltr" lang="en" className="tb-engine-qualifier">(Multi-Engine Consensus)</bdi>
                </h2>
                <p className="tb-card-desc">
                  ניתן להפעיל מנוע יחיד למהירות שיא או לשלב מספר מנועים להשוואה והכרעה אוטומטית.
                </p>
              </div>
              <div className="tb-list-rows">
                {[
                  { id: 'elevenlabs', title: 'ElevenLabs Scribe v3', desc: 'דיוק עילאי בעברית, אנגלית ו-99 שפות נוספות כולל הקלטות ארוכות' },
                  { id: 'gemini', title: 'Gemini Transcribe', desc: 'הבנת הקשר טכני עמוק, תרגום רב-לשוני וזיהוי מונחי קוד' },
                  { id: 'qwen', title: 'Qwen ASR', desc: 'מנוע גיבוי מהיר רב-לשוני להשוואה והצלבת תוצאות' },
                ].map((eng) => {
                  const info = providerMap.get(eng.id);
                  const configured = info ? info.configured : true;
                  const checked = selectedProviders.includes(eng.id);
                  return (
                    <div key={eng.id} className="tb-row-item" data-testid={`engine-${eng.id}`}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span className="tb-setting-title" dir="ltr">{eng.title}</span>
                          <span className="tb-badge" data-tone={configured ? 'positive' : 'amber'}>
                            {configured ? 'מוגדר ומוכן' : 'חסר מפתח API'}
                          </span>
                        </div>
                        <div className="tb-setting-sub">{eng.desc}</div>
                      </div>
                      <Switch
                        className="tb-switch"
                        checked={checked}
                        onCheckedChange={(next) => bridge.setProviderEnabled(eng.id, next)
                          .catch(() => notify('לא ניתן לשמור את בחירת מנועי התמלול'))}
                        aria-label={eng.title}
                      >
                        <SwitchThumb className="tb-switch-thumb" />
                      </Switch>
                    </div>
                  );
                })}
              </div>
            </section>

            {renderElevenLabsLiveAndCasualSection('styles')}

            {/* Typeless-Inspired Per-App Tone Adaptation */}
            <section className="tb-card">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">התאמת טון אוטומטית לפי האפליקציה הפעילה</h2>
                  <p className="tb-card-desc">
                    TypeBridge מזהה את חלון היעד ומתאים את הפיסוק והמבנה באופן אוטומטי.
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '12.5px', color: 'var(--fg-secondary)' }}>התאמה אוטומטית</span>
                  <Switch
                    className="tb-switch"
                    aria-label="התאמת טון אוטומטית"
                    checked={Boolean(prefs.autoToneMatch)}
                    onCheckedChange={(next) => bridge.invoke('updatePreferences', { autoToneMatch: next })}
                  >
                    <SwitchThumb className="tb-switch-thumb" />
                  </Switch>
                </div>
              </div>
              <div className="tb-tone-grid">
                <div className="tb-tone-card">
                  <div className="tb-tone-app"><Code2 size={14} /> <span>עורכי קוד וטרמינל</span></div>
                  <div className="tb-tone-desc">שמירת מזהי camelCase, שמות קבצים ופקודות טכניות מדויקות.</div>
                </div>
                <div className="tb-tone-card">
                  <div className="tb-tone-app"><Mail size={14} /> <span>אימייל ופניות</span></div>
                  <div className="tb-tone-desc">חלוקה לפסקאות בהירות, ניסוח מכבד ופתיחה וסיום מסודרים.</div>
                </div>
                <div className="tb-tone-card">
                  <div className="tb-tone-app"><MessageSquare size={14} /> <span>צ׳אט ו-WhatsApp</span></div>
                  <div className="tb-tone-desc">משפטים טבעיים, קלילים וזריזים ללא רשמיות מיותרת.</div>
                </div>
                <div className="tb-tone-card">
                  <div className="tb-tone-app"><FileText size={14} /> <span>מסמכים וסיכומים</span></div>
                  <div className="tb-tone-desc">ניקוי מילות מילוי ("אהמ", "כאילו") ופיסוק דקדוקי מלא.</div>
                </div>
              </div>
            </section>

            {/* Custom AI Presets */}
            <section className="tb-card">
              <div>
                <h2 className="tb-card-title">{snap.preview && windowsHost ? 'תבניות AI אישיות' : 'תבניות AI אישיות וקיצורי מקלדת ייעודיים'}</h2>
                <p className="tb-card-desc">
                  {snap.preview ? 'צרו הוראות עיצוב קבועות לשימוש מתוך חלון ההכתבה.' : bridge.isWebView
                    ? 'צרו פקודות עיצוב קבועות עם קיצור מקלדת גלובלי משלהן (למשל סיכום בנקודות או מייל באנגלית).'
                    : 'אפשר להקליד קיצור לתבנית. לכידת מקשים והפעלה באמצעות הקיצור זמינות באפליקציית המחשב.'}
                </p>
              </div>
              <div className="tb-two-col">
                <input
                  type="text"
                  className="tb-input"
                  dir="auto"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="שם התבנית (למשל: סיכום מנהלים)"
                />
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    type="text"
                    className="tb-input"
                    dir="ltr"
                    value={presetShortcut}
                    onChange={(e) => setPresetShortcut(e.target.value)}
                    disabled={snap.preview && windowsHost}
                    placeholder={snap.preview && windowsHost ? 'קיצורי המערכת כבויים בבדיקה' : 'קיצור אופציונלי (Ctrl+Alt+2)'}
                  />
                  <ShortcutCapturePill
                    className="tb-capture-pill"
                    capturing={Boolean(snap.capturingPresetShortcut)}
                    disabled={!bridge.isWebView || (snap.preview && windowsHost)}
                    gesture={presetShortcut}
                    onToggleCapture={() => bridge.invoke('capturePresetShortcut')}
                    onCancelCapture={() => bridge.invoke('cancelShortcutCapture')}
                  >
                    {snap.capturingPresetShortcut ? 'לחצו על מקשים...' : 'לכידה'}
                  </ShortcutCapturePill>
                </div>
              </div>
              <div className="tb-preset-prompt-row">
                <div className="tb-preset-prompt-label">
                  <label className="tb-field-label" htmlFor="studio-preset-prompt">הנחיית AI לתבנית</label>
                  <p id="studio-preset-prompt-example" className="tb-setting-sub">למשל: הפכו את הטקסט לרשימת נקודות.</p>
                </div>
                <input
                  id="studio-preset-prompt"
                  type="text"
                  className="tb-input"
                  dir="auto"
                  aria-describedby="studio-preset-prompt-example"
                  value={presetPrompt}
                  onChange={(e) => setPresetPrompt(e.target.value)}
                />
                <button
                  type="button"
                  className="tb-btn tb-btn-primary"
                  disabled={!presetName.trim() || !presetPrompt.trim()}
                  onClick={async () => {
                    await bridge.invoke('addPreset', {
                      name: presetName.trim(),
                      prompt: presetPrompt.trim(),
                      shortcut: presetShortcut.trim(),
                    });
                    setPresetName('');
                    setPresetPrompt('');
                    setPresetShortcut('');
                    notify('התבנית נוספה');
                  }}
                >
                  <Plus size={14} />
                  <span>שמור תבנית</span>
                </button>
              </div>

              <div className="tb-list-rows" data-testid="presets-list">
                {(snap.presets || []).map((p) => (
                  <div key={p.id} className="tb-row-item">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <strong>{p.name}</strong>
                        {p.shortcut && <kbd className="tb-kbd">{p.shortcut}</kbd>}
                        <span className="tb-badge">{p.builtin ? 'מובנה' : 'אישי'}</span>
                      </div>
                      <div className="tb-setting-sub" dir={p.builtin ? 'ltr' : 'auto'} lang={p.builtin ? 'en' : undefined}>{p.prompt}</div>
                    </div>
                    {!p.builtin && (
                      <button
                        type="button"
                        className="tb-btn tb-btn-sm tb-btn-danger"
                        aria-label={`מחיקת תבנית: ${p.name}`}
                        disabled={busyAction === 'deletePreset'}
                        onClick={() => runAction('deletePreset', () => bridge.invoke('deletePreset', { id: p.id }))}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </TabsPanel>

          {/* 4. NOTES & MEETINGS */}
          <TabsPanel className="tb-panel" value="notes" data-testid="panel-notes">
            <header className="tb-page-header">
              <div>
                <h1 className="tb-page-title">פתקים קוליים וסיכום פגישות</h1>
                <p className="tb-page-subtitle">
                  מרחב מחשבה מהיר לרעיונות קוליים ולהקלטת פגישות ארוכות ללא הגבלת זמן או גודל קובץ.
                </p>
              </div>
              <SegmentedControl
                className="tb-segmented"
                value={notesSection}
                onValueChange={(v) => v && setNotesSection(v)}
              >
                <SegmentedControlIndicator className="tb-segmented-indicator" />
                <SegmentedControlItem className="tb-segmented-item" value="notes">
                  פתקים קוליים ({(snap.notes || []).length})
                </SegmentedControlItem>
                <SegmentedControlItem className="tb-segmented-item" value="meetings">
                  פגישות וסיכומים ({(snap.meetings || []).length})
                </SegmentedControlItem>
              </SegmentedControl>
            </header>

            {notesSection === 'notes' ? (
              <div className="tb-notes-layout">
                <section className="tb-card" style={{ padding: '14px' }}>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="search"
                      className="tb-input"
                      value={noteSearch}
                      onChange={(e) => setNoteSearch(e.target.value)}
                      placeholder="חיפוש בפתקים..."
                    />
                    <button
                      type="button"
                      className="tb-btn tb-btn-primary tb-btn-sm"
                      aria-label="פתק חדש"
                      onClick={() => setEditor(noteEditor())}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  {filteredNotes.length === 0 ? (
                    <div className="tb-empty-state">
                      {(snap.notes || []).length ? 'לא נמצאו פתקים תואמים.' : 'אין פתקים שמורים עדיין.'}
                    </div>
                  ) : (
                    <div className="tb-list-rows" data-testid="notes-list">
                      {filteredNotes.map((n) => (
                        <div
                          key={n.id}
                          className="tb-row-item"
                          style={{ borderColor: activeNoteId === n.id ? 'var(--accent)' : undefined }}
                        >
                          <button
                            type="button"
                            className="tb-note-open"
                            aria-label={`פתיחת פתק: ${n.title || 'פתק ללא כותרת'}`}
                            aria-pressed={activeNoteId === n.id}
                            onClick={() => setEditor(noteEditor(n))}
                          >
                            <span style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
                              {n.pinned && <Pin size={12} color="var(--accent)" />}
                              <span>{n.title || 'פתק ללא כותרת'}</span>
                            </span>
                            <span className="tb-setting-sub" style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {n.content}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm tb-btn-danger"
                            aria-label={`מחיקת פתק: ${n.title || 'פתק ללא כותרת'}`}
                            disabled={busyAction === 'deleteNote'}
                            onClick={() => runAction('deleteNote', () => deleteStudioNote(bridge, n.id, setEditor))}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="tb-card">
                  <div className="tb-toolbar-row">
                    <input
                      type="text"
                      className="tb-input"
                      style={{ flex: 1 }}
                      dir="auto"
                      value={noteTitle}
                      onChange={(e) => editNote({ title: e.target.value })}
                      placeholder="כותרת הפתק..."
                    />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', color: 'var(--fg-secondary)' }}>נעיצה בראש</span>
                      <Switch className="tb-switch" aria-label="נעיצה בראש" checked={notePinned} onCheckedChange={pinned => editNote({ pinned })}>
                        <SwitchThumb className="tb-switch-thumb" />
                      </Switch>
                    </div>
                  </div>
                  <textarea
                    className="tb-textarea"
                    style={{ flex: 1, minHeight: '240px' }}
                    dir="auto"
                    value={noteContent}
                    onChange={(e) => editNote({ content: e.target.value })}
                    placeholder="כתבו או הכתיבו תוכן לפתק..."
                  />
                  <div className="tb-toolbar-row">
                    <button
                      type="button"
                      className="tb-btn"
                      onClick={() => editNote({ content: draftLocal })}
                    >
                      ייבוא מהטיוטה הנוכחית
                    </button>
                    <button
                      type="button"
                      className="tb-btn tb-btn-primary"
                      disabled={busyAction === 'saveNote' || (!noteTitle.trim() && !noteContent.trim())}
                      onClick={() => runAction('saveNote', async () => {
                        await bridge.invoke('saveNote', {
                          id: activeNoteId,
                          title: noteTitle.trim(),
                          content: noteContent.trim(),
                          pinned: notePinned,
                        });
                        setEditor(current => current === editor ? noteEditor() : current);
                        notify('הפתק נשמר');
                      })}
                    >
                      שמירת פתק
                    </button>
                  </div>
                </section>
              </div>
            ) : (
              <section className="tb-card">
                <div className="tb-studio-bar">
                  <input
                    type="text"
                    className="tb-input"
                    style={{ maxWidth: '300px' }}
                    dir="auto"
                    value={meetingTitle}
                    onChange={(e) => setMeetingTitle(e.target.value)}
                    placeholder="נושא הפגישה (למשל: סקירת מוצר שבועית)"
                  />
                  <div className="tb-btn-group">
                    <DictationOrbButton
                      className="tb-orb-btn"
                      recording={snap.isDictating && snap.isMeetingRecording}
                      disabled={!bridge.isWebView || (snap.isDictating && !snap.isMeetingRecording)}
                      transcribing={snap.isTranscribing}
                      voiceActive={wave.voiceActive}
                      onToggle={() => bridge.invoke('toggleMeetingRecord', { title: meetingTitle })}
                    >
                      {snap.isDictating && snap.isMeetingRecording ? <Square size={14} fill="currentColor" /> : <Mic size={15} />}
                      <span>
                        {!bridge.isWebView ? 'הקלטת פגישה זמינה באפליקציית המחשב' : snap.isDictating && snap.isMeetingRecording
                          ? `עצור וסכם פגישה (${wave.elapsedText})`
                          : 'התחל הקלטת פגישה'}
                      </span>
                    </DictationOrbButton>
                  </div>
                </div>

                <div>
                  <label className="tb-field-label">או הדביקו תמלול קיים לסיכום חכם של החלטות ומשימות</label>
                  <textarea
                    className="tb-textarea"
                    dir="auto"
                    value={meetingTranscript}
                    onChange={(e) => setMeetingTranscript(e.target.value)}
                    placeholder="הדביקו כאן תמלול פגישה..."
                  />
                  <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="tb-btn tb-btn-primary"
                      disabled={!meetingTranscript.trim() || busyAction === 'sumMeet'}
                      onClick={() =>
                        runAction('sumMeet', async () => {
                          await bridge.invoke('summarizeMeeting', {
                            title: meetingTitle.trim(),
                            transcript: meetingTranscript.trim(),
                          });
                          setMeetingTranscript('');
                          setMeetingTitle('');
                          notify('סיכום הפגישה נוצר');
                        })
                      }
                    >
                      <Sparkles size={14} />
                      <span>חלץ סיכום, החלטות ומשימות</span>
                    </button>
                  </div>
                </div>

                <div className="tb-list-rows" data-testid="meetings-list">
                  {(snap.meetings || []).map((m) => (
                    <div key={m.id} className="tb-history-item">
                      <div className="tb-history-meta-row">
                        <strong>{m.title || 'פגישה מוקלטת'}</strong>
                        <div className="tb-btn-group">
                          <span className="tb-badge">{m.metaLine || ''}</span>
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm tb-btn-danger"
                            aria-label={`מחיקת פגישה: ${m.title || 'פגישה מוקלטת'}`}
                            disabled={busyAction === 'deleteMeeting'}
                            onClick={() => runAction('deleteMeeting', () => bridge.invoke('deleteMeeting', { id: m.id }))}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="tb-history-body tb-selectable">{m.summaryBody || m.summary}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </TabsPanel>

          {/* 5. CLOUD MESH, COMPUTER-TO-COMPUTER PAIRING & BYODB */}
          <TabsPanel className="tb-panel" value="cloud" data-testid="panel-cloud">
            {snap.preview ? (
              <header className="tb-page-header">
                <div>
                  <h1 className="tb-page-title">TypeBridge Preview</h1>
                  <p className="tb-page-subtitle">בגרסת הבדיקה ההיסטוריה נשמרת במחשב זה בלבד. סנכרון וחיבור למכשירים אחרים מושבתים.</p>
                </div>
              </header>
            ) : <>
            <header className="tb-page-header">
              <div>
                <h1 className="tb-page-title">מכשירים, הדבקה ממחשב למחשב וענן אישי</h1>
                <p className="tb-page-subtitle">
                  הדבקה מוצפנת בין מחשבים (Windows ו-Mac, כולל בזמן שיתוף מסך ומחשב של אדם אחר), חיבור טלפון ומסד אישי.
                </p>
              </div>
            </header>

            {/* Computer-to-Computer Remote Dictation & Screen Sharing Card */}
            <section className="tb-card" data-testid="pc-to-pc-section">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">
                    <Monitor size={17} />
                    <span>הדבקה ממחשב למחשב (Screen Sharing / שלט רחוק בין מחשבים)</span>
                  </h2>
                  <p className="tb-card-desc">
                    הכתיבו במיקרופון של המחשב הנוכחי והדביקו אוטומטית בשדה הפעיל במחשב אחר (Mac או Windows) - בחשבון שלכם או במחשב של מישהו אחר באמצעות קוד חיבור מוצפן מקצה לקצה.
                  </p>
                </div>
                <Select
                  items={pasteTargetItems}
                  value={activePasteTargetValue}
                  onValueChange={(val) => applyPasteTargetSelection(val)}
                >
                  <SelectTrigger className="tb-select-trigger" data-testid="cloud-paste-target-select" aria-label="יעד הדבקה" style={{ minWidth: '250px' }}>
                    <Monitor size={14} />
                    <SelectValue placeholder="יעד הדבקה: המחשב הזה" />
                    <ChevronDown size={14} />
                  </SelectTrigger>
                  <SelectContent className="tb-select-popup" sideOffset={6}>
                    <SelectList className="tb-select-list" />
                  </SelectContent>
                </Select>
              </div>

              {snap.cloudLink?.guestTarget?.active && (
                <div className="tb-row-item" data-testid="active-guest-target-row">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <strong>מחובר למחשב יעד: {snap.cloudLink.guestTarget.hostName}</strong>
                      <span
                        className="tb-badge"
                        data-tone={snap.cloudLink.guestTarget.hostOnline === false ? 'amber' : 'positive'}
                      >
                        {snap.cloudLink.guestTarget.hostOnline === false ? 'לא מקוון כרגע' : 'מחובר ומוכן להדבקה'}
                      </span>
                    </div>
                    <div className="tb-setting-sub">
                      {snap.cloudLink.guestTarget.expirySummary || 'מוצפן מקצה לקצה ללא שמירת היסטוריה בענן'}
                    </div>
                  </div>
                  <div className="tb-btn-group">
                    {activePasteTargetValue !== 'guest' && (
                      <button
                        type="button"
                        className="tb-btn tb-btn-sm tb-btn-primary"
                        onClick={() => applyPasteTargetSelection('guest')}
                      >
                        הגדר כיעד הדבקה פעיל
                      </button>
                    )}
                    <button
                      type="button"
                      className="tb-btn tb-btn-sm tb-btn-danger"
                      onClick={() =>
                        runAction('leaveGuest', async () => {
                          await bridge.invoke('leaveGuestTarget');
                          notify('החיבור למחשב היעד נותק');
                        })
                      }
                    >
                      נתק חיבור למחשב יעד
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label className="tb-field-label">
                  התחברות למחשב אחר באמצעות קוד חיבור (ללא צורך באותו חשבון Google או מצלמת QR)
                </label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    type="text"
                    className="tb-input"
                    data-testid="pair-code-input"
                    style={{ flex: 1, minWidth: '240px' }}
                    dir="ltr"
                    value={pairCodeInput}
                    onChange={(e) => setPairCodeInput(e.target.value)}
                    placeholder="typebridge://pair?data=... (הדביקו קוד חיבור ממחשב היעד)"
                  />
                  <SegmentedControl
                    className="tb-segmented"
                    value={claimTtl}
                    onValueChange={(v) => v && setClaimTtl(v)}
                  >
                    <SegmentedControlIndicator className="tb-segmented-indicator" />
                    <SegmentedControlItem className="tb-segmented-item" value="3h">3 שעות</SegmentedControlItem>
                    <SegmentedControlItem className="tb-segmented-item" value="24h">24 שעות</SegmentedControlItem>
                    <SegmentedControlItem className="tb-segmented-item" value="permanent">קבוע</SegmentedControlItem>
                  </SegmentedControl>
                  <button
                    type="button"
                    className="tb-btn tb-btn-primary"
                    data-testid="claim-pair-code-btn"
                    disabled={!pairCodeInput.trim() || busyAction === 'claimCode'}
                    onClick={() =>
                      runAction('claimCode', async () => {
                        const res = await bridge.invoke('claimPairingCode', {
                          code: pairCodeInput.trim(),
                          ttl: claimTtl,
                        });
                        setPairCodeInput('');
                        notify('חובר למחשב היעד והוגדר להדבקה', res?.hostName || '');
                      })
                    }
                  >
                    <Link2 size={14} />
                    <span>התחבר למחשב יעד</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Google Cloud Mesh Card */}
            <section className="tb-card">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">
                    <ShieldCheck size={17} />
                    <span>רשת המכשירים שלי בחשבון Google</span>
                  </h2>
                  <p className="tb-card-desc">
                    {snap.account?.signedIn
                      ? `מחובר אל ${snap.account.email}${snap.account.isOwner ? ' (בעלים)' : ''} · כל מכשיר עם אותו חשבון מתחבר אוטומטית בענן.`
                      : 'התחברו עם חשבון Google במחשב ובאפליקציית האנדרואיד כדי להזרים הכתבות בין כל המכשירים שלכם ללא QR.'}
                  </p>
                </div>
                <div className="tb-btn-group">
                  <button
                    type="button"
                    className="tb-btn tb-btn-primary"
                    data-testid="google-signin-btn"
                    disabled={!bridge.isWebView && busyAction === 'googleIn'}
                    onClick={() =>
                      runAction('googleIn', async () => {
                        await bridge.invoke('googleSignIn');
                        notify('נפתח דפדפן להתחברות Google');
                      })
                    }
                  >
                    <span>{snap.account?.signedIn ? 'החלפת חשבון Google' : 'חיבור עם Google'}</span>
                  </button>
                  {snap.account?.signedIn && (
                    <button
                      type="button"
                      className="tb-btn"
                      onClick={() => bridge.invoke('googleSignOut')}
                    >
                      <LogOut size={14} />
                      <span>התנתקות</span>
                    </button>
                  )}
                </div>
              </div>

              {(snap.cloudLink?.devices || []).length > 0 && (
                <div className="tb-list-rows" data-testid="cloud-devices-list">
                  {(snap.cloudLink.devices || []).map((dev) => (
                    <div key={dev.id} className="tb-row-item">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {dev.kind === 'phone' ? <Smartphone size={15} /> : <Monitor size={15} />}
                        <div>
                          <div className="tb-setting-title">{dev.name || dev.kind}</div>
                          <div className="tb-setting-sub">{dev.detailLine}</div>
                        </div>
                      </div>
                      <div className="tb-btn-group">
                        {dev.canSend && (
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm"
                            onClick={() => {
                              applyPasteTargetSelection(`device:${dev.id}`);
                              notify('יעד ההדבקה הוגדר', dev.name);
                            }}
                          >
                            <Monitor size={12} />
                            <span>קבע כיעד הדבקה</span>
                          </button>
                        )}
                        {dev.canSend && (
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm tb-btn-soft"
                            onClick={() =>
                              runAction(`send-${dev.id}`, async () => {
                                const receipt = await bridge.invoke('sendDraftToCloudDevice', {
                                  deviceId: dev.id,
                                  text: draftLocal,
                                });
                                notifyDelivery(receipt, dev.name);
                              })
                            }
                          >
                            <Send size={12} />
                            <span>שלח טיוטה</span>
                          </button>
                        )}
                        {dev.canRevoke && (
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm tb-btn-danger"
                            disabled={busyAction === `revokeDevice-${dev.id}`}
                            onClick={() => runAction(`revokeDevice-${dev.id}`, () => bridge.invoke('revokeCloudDevice', { deviceId: dev.id }))}
                          >
                            הסר
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Guest QR & Copyable Pairing Code (3h / 24h / Permanent) */}
            <section className="tb-card" data-testid="guest-qr-section">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">קוד QR וקוד חיבור להדבקה במחשב זה (ממחשב אחר או מטלפון)</h2>
                  <p className="tb-card-desc">
                    אפשרו למחשב אחר (בשיתוף מסך) או לטלפון עם חשבון אחר להדביק טקסט ישירות במחשב הזה למשך 3 שעות, 24 שעות או חיבור קבוע.
                  </p>
                </div>
                {(bridge.isWebView || snap.cloudLink?.enabled) && (
                  <SegmentedControl
                    className="tb-segmented"
                    data-testid="guest-ttl-control"
                    value={guestTtl}
                    onValueChange={(v) => v && setGuestTtl(v)}
                  >
                    <SegmentedControlIndicator className="tb-segmented-indicator" />
                    <SegmentedControlItem className="tb-segmented-item" value="3h">3 שעות (ברירת מחדל)</SegmentedControlItem>
                    <SegmentedControlItem className="tb-segmented-item" value="24h">24 שעות</SegmentedControlItem>
                    <SegmentedControlItem className="tb-segmented-item" value="permanent">חיבור קבוע</SegmentedControlItem>
                  </SegmentedControl>
                )}
              </div>

              <div style={{ display: 'flex', gap: '20px', alignItems: 'center', flexWrap: 'wrap' }}>
                {bridge.isWebView && (
                  <div className="tb-qr-frame">
                    {snap.qrInvite?.dataUrl ? (
                      <img src={snap.qrInvite.dataUrl} alt="QR Code" />
                    ) : (
                      <span style={{ fontSize: '12px', color: '#6E7285', textAlign: 'center' }}>
                        לחצו על יצירת קוד להצגת QR
                      </span>
                    )}
                  </div>
                )}
                <div style={{ flex: 1, minWidth: '240px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {bridge.isWebView ? (
                    <div className="tb-setting-sub">{snap.qrInvite?.hint}</div>
                  ) : (
                    <p className="tb-card-desc" id="studio-pairing-desktop-help">
                      ליצירת קוד QR, פתחו את ״מכשירים וענן״ באפליקציית TypeBridge במחשב שאליו תרצו להתחבר.
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {snap.cloudLink?.enabled && (
                      <button
                        type="button"
                        className="tb-btn tb-btn-primary"
                        disabled={!bridge.isWebView || busyAction === 'qr'}
                        aria-describedby={bridge.isWebView ? undefined : 'studio-pairing-desktop-help'}
                        onClick={() =>
                          runAction('qr', async () => {
                            await bridge.invoke('createPairingQr', { ttl: guestTtl, mode: 'cloud' });
                          })
                        }
                      >
                        יצירת קוד QR להדבקה במחשב זה
                      </button>
                    )}
                    {snap.cloudLink?.enabled && (
                      <button
                        type="button"
                        className="tb-btn tb-btn-soft"
                        data-testid="copy-pair-code-btn"
                        disabled={busyAction === 'copyPair'}
                        onClick={() =>
                          runAction('copyPair', async () => {
                            const copied = await bridge.invoke('copyPairingCode', { ttl: guestTtl });
                            if (copied?.ok === false) throw new Error('לא ניתן להעתיק את קוד החיבור ללוח.');
                            notify('קוד החיבור הועתק ללוח', 'הדביקו אותו במחשב השולח תחת ״מחשב למחשב״');
                          })
                        }
                      >
                        <Copy size={13} />
                        <span>העתק קוד חיבור למחשב אחר</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={snap.cloudLink?.enabled ? 'tb-btn tb-btn-sm' : 'tb-btn tb-btn-primary'}
                      disabled={!bridge.isWebView || busyAction === 'qr'}
                      aria-describedby={bridge.isWebView ? undefined : 'studio-pairing-desktop-help'}
                      onClick={() =>
                        runAction('qr', async () => {
                          await bridge.invoke('createPairingQr', { ttl: guestTtl, mode: 'private' });
                        })
                      }
                    >
                      חיבור ישיר לעיבוד מקומי במחשב
                    </button>
                  </div>
                  {(snap.cloudLink?.hostedGuests || []).length > 0 && (
                    <div className="tb-list-rows">
                      {(snap.cloudLink.hostedGuests || []).map((g) => (
                        <div key={g.sessionId} className="tb-row-item">
                          <div>
                            <strong>{g.guestDeviceName}</strong>
                            <div className="tb-setting-sub">{g.expirySummary}</div>
                          </div>
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm tb-btn-danger"
                            disabled={busyAction === `disconnectGuest-${g.sessionId}`}
                            onClick={() => runAction(`disconnectGuest-${g.sessionId}`, () => bridge.invoke('disconnectGuest', { sessionId: g.sessionId }))}
                          >
                            ניתוק אורח
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Convex & BYODB */}
            <section className="tb-card" data-testid="byodb-section">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">
                    <Database size={17} />
                    <span>מסד נתונים אישי בענן <bdi dir="ltr">(Convex / Supabase / Webhook)</bdi></span>
                  </h2>
                  <p className="tb-card-desc">
                    {snap.cloudStatus?.configured
                      ? `מחובר (${snap.cloudStatus.mode || 'convex'}) אל ${snap.cloudStatus.targetUrl || snap.cloudStatus.convexUrl} · סונכרנו ${snap.cloudStatus.syncedCount || 0}`
                      : 'חברו בלחיצה אחת פרויקט Convex אישי או הזינו פרטי מסד נתונים משלכם.'}
                  </p>
                </div>
                <div className="tb-btn-group">
                  <button
                    type="button"
                    className="tb-btn tb-btn-primary"
                    data-testid="tap-convex-btn"
                    disabled={!bridge.isWebView && busyAction === 'tapConvex'}
                    onClick={() =>
                      runAction('tapConvex', async () => {
                        const r = await bridge.invoke('tapConvex');
                        notify('חיבור Convex נפתח בדפדפן', bridge.isWebView && r?.userCode ? `קוד אימות: ${r.userCode}` : '');
                      })
                    }
                  >
                    Tap to Connect Convex
                  </button>
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() =>
                      runAction('testDb', async () => {
                        const r = await bridge.invoke('testCloud');
                        notify(r?.ok ? 'החיבור למסד תקין' : 'בדיקת החיבור נכשלה', r?.detail || '');
                      })
                    }
                  >
                    בדיקת חיבור
                  </button>
                  {snap.cloudStatus?.configured && (
                    <button
                      type="button"
                      className="tb-btn tb-btn-danger"
                      onClick={() => bridge.invoke('disconnectCloud')}
                    >
                      ניתוק מסד
                    </button>
                  )}
                </div>
              </div>

              {snap.cloudStatus?.userCode && (bridge.isWebView || snap.cloudStatus.authState === 'pending_browser') && (
                <div className="tb-shortcut-strip">
                  <span>{bridge.isWebView ? 'קוד אימות Convex בדפדפן:' : 'הזינו את הקוד הבא בחלון האימות של Convex:'}</span>
                  <kbd className="tb-kbd" dir="ltr">{snap.cloudStatus.userCode}</kbd>
                </div>
              )}

              <div className="tb-toolbar-row">
                <div>
                  <label className="tb-field-label">סוג מסד נתונים (BYODB)</label>
                  <Select items={dbModeItems} value={dbMode} onValueChange={(v) => v && setDbMode(v)}>
                    <SelectTrigger className="tb-select-trigger" data-testid="db-mode-trigger" aria-label="סוג מסד נתונים">
                      <SelectValue />
                      <ChevronDown size={14} />
                    </SelectTrigger>
                    <SelectContent className="tb-select-popup" sideOffset={6}>
                      <SelectList className="tb-select-list" />
                    </SelectContent>
                  </Select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '12.5px', color: 'var(--fg-secondary)' }}>סנכרון אוטומטי לכל תמלול</span>
                  <Switch
                    className="tb-switch"
                    aria-label="סנכרון אוטומטי לכל תמלול"
                    checked={Boolean(prefs.cloudSyncEnabled)}
                    onCheckedChange={(next) => bridge.invoke('updatePreferences', { cloudSyncEnabled: next })}
                  >
                    <SwitchThumb className="tb-switch-thumb" />
                  </Switch>
                </div>
              </div>

              {dbMode === 'convex' && (
                <div className="tb-two-col" data-testid="db-panel-convex">
                  <input
                    type="url"
                    className="tb-input"
                    dir="ltr"
                    value={convexUrl}
                    onChange={(e) => editDb('convexUrl', e.target.value)}
                    placeholder="https://your-project.convex.cloud"
                  />
                  <PasswordInput className="tb-password-root" value={convexToken} onValueChange={v => editDb('accessToken', v)} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="Convex Deploy Key (prod:...)" />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                </div>
              )}

              {dbMode === 'supabase' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} data-testid="db-panel-supabase">
                  <div className="tb-two-col">
                    <input
                      type="url"
                      className="tb-input"
                      dir="ltr"
                      value={supabaseUrl}
                      onChange={(e) => editDb('supabaseUrl', e.target.value)}
                      placeholder="https://xyz.supabase.co"
                    />
                    <PasswordInput className="tb-password-root" value={supabaseKey} onValueChange={v => editDb('supabaseKey', v)} autoComplete="off">
                      <PasswordInputControl className="tb-password-control" placeholder="Supabase secret / service_role key" />
                      <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                    </PasswordInput>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      className="tb-input"
                      dir="ltr"
                      value={supabaseTable}
                      onChange={(e) => editDb('supabaseTable', e.target.value)}
                      placeholder="transcripts"
                    />
                    <button
                      type="button"
                      className="tb-btn"
                      disabled={busyAction === 'copySupabaseSql'}
                      onClick={() => runAction('copySupabaseSql', async () => {
                        await bridge.invoke('copySupabaseSql');
                        notify('פקודת ה-SQL הועתקה ללוח');
                      })}
                    >
                      העתק SQL ליצירת טבלה
                    </button>
                  </div>
                </div>
              )}

              {dbMode === 'webhook' && (
                <div className="tb-two-col" data-testid="db-panel-webhook">
                  <input
                    type="password"
                    autoComplete="off"
                    className="tb-input"
                    dir="ltr"
                    value={webhookUrl}
                    onChange={(e) => editDb('webhookUrl', e.target.value)}
                    placeholder="https://api.example.com/transcripts"
                  />
                  <PasswordInput className="tb-password-root" disabled={Boolean(removeWebhookSecret)} value={webhookSecret} onValueChange={v => editDb('webhookSecret', v)} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="Bearer Secret (אופציונלי)" />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת סוד"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                  {snap.cloudStatus?.webhookUrl && (
                    <label><input type="checkbox" checked={Boolean(removeWebhookSecret)} onChange={e => editDb('removeWebhookSecret', e.target.checked)} /> הסרת הסוד השמור בשמירה</label>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="tb-btn tb-btn-primary"
                  disabled={busyAction === 'saveDb'}
                  onClick={() =>
                    runAction('saveDb', async () => {
                      if (!await saveDatabaseForm(bridge, dbEdits)) {
                        notify('יש להזין כתובת למסד הנתונים');
                        return;
                      }
                       setDbEdits(current => remainingDatabaseEdits(current, dbEdits));
                      notify('הגדרות מסד הנתונים נשמרו');
                    })
                  }
                >
                  שמירת הגדרות מסד
                </button>
              </div>
            </section>
            </>}
          </TabsPanel>

          {/* 6. SETTINGS, VOICE ACTIVATION & SHORTCUTS */}
          <TabsPanel className="tb-panel" value="settings" data-testid="panel-settings">
            <header className="tb-page-header">
              <div>
                <h1 className="tb-page-title">הגדרות, הפעלה קולית וקיצורי מקשים</h1>
                <p className="tb-page-subtitle">
                  הפעלה קולית, הגדרות הקלטה ומפתחות ספקים.
                </p>
              </div>
            </header>

            {renderElevenLabsLiveAndCasualSection('settings')}

            {/* Hands-Free Voice Activation */}
            <section className="tb-card" data-testid="voice-activation-card">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">הפעלה וסיום קוליים ללא מגע (Hands-Free Wake Word)</h2>
                  <p className="tb-card-desc" id="voice-desktop-help">
                    {windowsHost ? 'האזנה מקומית חסכונית עם סינון שקט (0% מאמץ בחדר שקט). ניתן להזין מספר ביטויים מופרדים בפסיק.' : 'הפעלה קולית זמינה באפליקציית המחשב ל-Windows.'}
                  </p>
                </div>
                <Switch
                  className="tb-switch"
                  data-testid="voice-activation-switch"
                  disabled={!windowsHost}
                  aria-describedby="voice-desktop-help"
                  aria-label="הפעלה וסיום קוליים ללא מגע"
                  checked={windowsHost && Boolean(prefs.voiceActivationEnabled)}
                  onCheckedChange={(next) => bridge.invoke('setVoiceActivation', { enabled: next })}
                >
                  <SwitchThumb className="tb-switch-thumb" />
                </Switch>
              </div>

              <div className="tb-two-col">
                <div>
                  <label className="tb-field-label">מילת התחלה (Wake Phrase)</label>
                  <input
                    type="text"
                    className="tb-input"
                    data-testid="wake-phrase-input"
                    disabled={!windowsHost}
                    aria-describedby="voice-desktop-help"
                    dir="ltr"
                    value={wakeInput}
                    onChange={(e) => setWakeInput(e.target.value)}
                    placeholder="Bridgy"
                  />
                </div>
                <div>
                  <label className="tb-field-label">מילת סיום והדבקה (Stop Phrase)</label>
                  <input
                    type="text"
                    className="tb-input"
                    data-testid="stop-phrase-input"
                    disabled={!windowsHost}
                    aria-describedby="voice-desktop-help"
                    dir="ltr"
                    value={stopInput}
                    onChange={(e) => setStopInput(e.target.value)}
                    placeholder="that's it"
                  />
                </div>
              </div>

              <div className="tb-btn-group">
                <button
                  type="button"
                  className="tb-btn tb-btn-primary"
                  data-testid="save-voice-phrases-btn"
                  disabled={!windowsHost}
                  onClick={() => runAction('saveVoicePhrases', async () => {
                    await bridge.invoke('saveVoicePhrases', {
                      wakePhrase: wakeInput,
                      stopPhrase: stopInput,
                    });
                    notify('מילות ההפעלה הקולית נשמרו');
                  })}
                >
                  שמירת מילות הפעלה
                </button>
                <button
                  type="button"
                  className="tb-btn"
                  data-testid="reset-voice-phrases-btn"
                  disabled={!windowsHost}
                  onClick={() => runAction('resetVoicePhrases', async () => {
                    await bridge.invoke('resetVoicePhrases', {});
                    notify("אופס לברירת המחדל (Bridgy / that's it)");
                  })}
                >
                  איפוס לברירת מחדל
                </button>
              </div>
            </section>

            {/* Global Keyboard Shortcuts */}
            {!(snap.preview && windowsHost) && (<section className="tb-card" data-testid="shortcuts-card">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">קיצורי מקלדת גלובליים במערכת</h2>
                  <p className="tb-card-desc">
                    {snap.preview ? 'קיצורים אלה זמינים רק כשחלון הבדיקה פעיל.'
                      : bridge.isWebView ? 'מופעלים ברקע ללא השהיית מקלדת או עכבר. לחצו על כל קיצור כדי ללכוד צירוף חדש.' : 'קיצורי מקלדת גלובליים זמינים באפליקציית המחשב.'}
                  </p>
                  {bridge.isWebView && snap.platform === 'macos' && (
                    <p className="tb-card-desc" data-testid="shortcuts-mac-hint">
                      אפשר להקליט גם את מקש Fn לבד (החזקה לדיבור), לחיצה כפולה על מקש אחד (למשל Fn פעמיים) או מקשי Ctrl ו-Option בלבד. כשההקלטה הופעלה בלחיצה כפולה, לחיצה אחת מסיימת אותה. אם Fn פותח אמוג'י או הכתבה של אפל, בחרו בהגדרות המערכת &gt; מקלדת באפשרות "ללא פעולה" עבור מקש הגלובוס.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  disabled={!bridge.isWebView}
                  onClick={() => runAction('resetShortcuts', async () => {
                    await bridge.invoke('resetShortcuts');
                    notify('כל הקיצורים אופסו לברירת המחדל');
                  })}
                >
                  איפוס קיצורים
                </button>
              </div>

              <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">לחיצה כפולה מהירה על מקש Ctrl</div>
                  <div className="tb-setting-sub">הפעלה וסיום של הכתבה חופשית בשתי הקשות על Ctrl</div>
                </div>
                <Switch
                  className="tb-switch"
                  aria-label="לחיצה כפולה מהירה על מקש Ctrl"
                  disabled={!bridge.isWebView}
                  checked={Boolean(prefs.doubleTapCtrlToggle)}
                  onCheckedChange={(next) => bridge.invoke('updatePreferences', { doubleTapCtrlToggle: next })}
                >
                  <SwitchThumb className="tb-switch-thumb" />
                </Switch>
              </div>

              <div className="tb-list-rows" data-testid="shortcuts-list">
                {(prefs.shortcuts || []).map((sc) => {
                  const isCapturing = snap.capturingShortcutId === sc.id;
                  const isInstant = sc.behavior === 'instant';
                  return (
                    <div key={sc.id} className="tb-row-item">
                      <div style={{ flex: 1 }}>
                        <div className="tb-setting-title">{sc.label}</div>
                        <div className="tb-setting-sub">{sc.description}</div>
                      </div>

                      <div className="tb-btn-group">
                        {isInstant ? (
                          <span className="tb-badge">פעולה מיידית</span>
                        ) : (
                          <Select
                            items={behaviorItems}
                            disabled={!bridge.isWebView}
                            value={sc.behavior || 'toggle'}
                            onValueChange={(val) =>
                              val && bridge.invoke('updateShortcutBehavior', { id: sc.id, behavior: val })
                            }
                          >
                            <SelectTrigger className="tb-select-trigger" style={{ minWidth: '185px' }}>
                              <SelectValue />
                              <ChevronDown size={13} />
                            </SelectTrigger>
                            <SelectContent className="tb-select-popup" sideOffset={6}>
                              <SelectList className="tb-select-list" />
                            </SelectContent>
                          </Select>
                        )}

                        <ShortcutCapturePill
                          className="tb-capture-pill"
                          capturing={isCapturing}
                          disabled={!bridge.isWebView}
                          gesture={sc.gesture || ''}
                          onToggleCapture={() => bridge.invoke('captureShortcut', { id: sc.id })}
                          onCancelCapture={() => bridge.invoke('cancelShortcutCapture')}
                        >
                          {isCapturing ? 'לחצו על מקשים...' : (sc.gesture || 'לא מוגדר')}
                        </ShortcutCapturePill>

                        <Switch
                          className="tb-switch"
                          checked={Boolean(sc.enabled)}
                          disabled={!bridge.isWebView}
                          onCheckedChange={(next) =>
                            bridge.invoke('updateShortcutEnabled', { id: sc.id, enabled: next })
                          }
                        >
                          <SwitchThumb className="tb-switch-thumb" />
                        </Switch>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>)}

            {/* Audio, Floating Capsule & Smart Accessibility */}
            <section className="tb-card">
              <h2 className="tb-card-title">מיקרופון, סרגל צף ונגישות חכמה</h2>

              <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">התקן מיקרופון להקלטה</div>
                  <div className="tb-setting-sub">בחירת מקור הקלט לקול ולהפעלה הקולית</div>
                </div>
                <div className="tb-btn-group">
                  <Select
                    items={micSelectItems}
                    value={String(prefs.selectedMicrophoneId ?? -1)}
                    onValueChange={(val) =>
                      val !== null && bridge.invoke('selectMicrophone', { deviceId: Number(val) })
                    }
                  >
                    <SelectTrigger className="tb-select-trigger" data-testid="mic-select-trigger" aria-label="התקן מיקרופון" style={{ minWidth: '240px' }}>
                      <SelectValue />
                      <ChevronDown size={14} />
                    </SelectTrigger>
                    <SelectContent className="tb-select-popup" sideOffset={6}>
                      <SelectList className="tb-select-list" />
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    className="tb-btn tb-btn-sm"
                    aria-label="רענון רשימת מיקרופונים"
                    onClick={() => bridge.invoke('refreshMicrophones')}
                  >
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>

              <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">מצב תצוגת הסרגל הצף בתחתית המסך</div>
                  <div className="tb-setting-sub" id="float-desktop-help">{bridge.isWebView ? 'קפסולה זעירה קבועה, הצגה בזמן דיבור בלבד או הסתרה מלאה' : 'הסרגל הצף זמין באפליקציית המחשב'}</div>
                </div>
                <SegmentedControl
                  className="tb-segmented"
                  value={prefs.floatingBarMode || 'pill'}
                  disabled={!bridge.isWebView}
                  aria-describedby="float-desktop-help"
                  onValueChange={(val) => val && bridge.invoke('setFloatingBarMode', { mode: val })}
                >
                  <SegmentedControlIndicator className="tb-segmented-indicator" />
                  <SegmentedControlItem className="tb-segmented-item" value="pill">קפסולה זעירה</SegmentedControlItem>
                  <SegmentedControlItem className="tb-segmented-item" value="talking_only">בדיבור בלבד</SegmentedControlItem>
                  <SegmentedControlItem className="tb-segmented-item" value="hidden">מוסתר תמיד</SegmentedControlItem>
                </SegmentedControl>
              </div>

              <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">הנמכת מוזיקה ושמע מערכת בזמן דיבור (Auto-Duck)</div>
                  <div className="tb-setting-sub">מנמיך זמנית סרטונים או מוזיקה ברקע כדי למנוע רעשים בתמלול</div>
                </div>
                <Switch
                  className="tb-switch"
                  aria-label="הנמכת שמע מערכת בזמן דיבור"
                  checked={Boolean(prefs.autoDuckAudio)}
                  onCheckedChange={(next) => bridge.invoke('updatePreferences', { autoDuckAudio: next })}
                >
                  <SwitchThumb className="tb-switch-thumb" />
                </Switch>
              </div>

              <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">עריכה קולית של טקסט מסומן</div>
                  <div className="tb-setting-sub">כשטקסט מסומן בחלון אחר, אמרו הוראת עריכה והוא ישוכתב במקום</div>
                </div>
                <Switch
                  className="tb-switch"
                  aria-label="עריכה קולית של טקסט מסומן"
                  checked={Boolean(prefs.voiceCommandOnSelection)}
                  onCheckedChange={(next) => bridge.invoke('updatePreferences', { voiceCommandOnSelection: next })}
                >
                  <SwitchThumb className="tb-switch-thumb" />
                </Switch>
              </div>

              {windowsHost && snap.account?.isOwner && <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">למידת תיקוני איות בענן</div>
                  <div className="tb-setting-sub">לאחר תיקון ידני, הטקסט שהודבק והטקסט הערוך נשלחים דרך TypeBridge לשירות Vercel AI Gateway. תיקוני האיות שנבחרו נשמרים במילון האישי.</div>
                </div>
                <Switch
                  className="tb-switch"
                  aria-label="למידת תיקוני איות בענן"
                  checked={Boolean(prefs.autoLearnEdits)}
                  onCheckedChange={(next) => bridge.invoke('updatePreferences', { autoLearnEdits: next })}
                >
                  <SwitchThumb className="tb-switch-thumb" />
                </Switch>
              </div>}

              <div className="tb-setting-row">
                <div>
                  <div className="tb-setting-title">
                    {snap.platform === 'macos' ? 'הפעלה אוטומטית עם הכניסה ל-Mac' : 'הפעלה אוטומטית עם עליית המחשב'}
                  </div>
                  <div className="tb-setting-sub" id="login-desktop-help">{snap.preview ? 'גרסת הבדיקה נפתחת ידנית בלבד.' : windowsHost ? 'הרצה שקטה באזור ההתראות מיד עם פתיחת המחשב' : 'הפעלה עם עליית המחשב זמינה באפליקציית המחשב ל-Windows.'}</div>
                </div>
                <Switch
                  className="tb-switch"
                  aria-label="הפעלה אוטומטית עם עליית המחשב"
                  checked={Boolean(snap.startAtLogin)}
                  disabled={!windowsHost || snap.preview}
                  aria-describedby="login-desktop-help"
                  onCheckedChange={(next) => bridge.invoke('setStartAtLogin', { enabled: next })}
                >
                  <SwitchThumb className="tb-switch-thumb" />
                </Switch>
              </div>
            </section>

            {/* Provider API Keys (@ui-sdk/react/password-input) */}
            <section className="tb-card" data-testid="provider-keys-card">
              <div>
                <h2 className="tb-card-title">מפתחות API למנועי התמלול, התרגום והליטוש</h2>
                <p className="tb-card-desc">
                  המפתחות שמזינים כאן נשמרים מוצפנים במחשב ומשמשים לחיבור ישיר לספקים שבחרתם.
                </p>
              </div>
              {(snap.account?.signedIn || snap.cloudLink?.guestTarget?.active) && (
                <HostedProcessingSetting bridge={bridge} key={JSON.stringify([snap.account?.email, snap.cloudLink?.guestTarget?.sessionId])} />
              )}
              <div className="tb-two-col">
                <div>
                  <label className="tb-field-label">ElevenLabs API Key</label>
                  <PasswordInput className="tb-password-root" value={elevenKey} onValueChange={setElevenKey} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="xi-..." />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                </div>
                <div>
                  <label className="tb-field-label">Gemini API Key</label>
                  <PasswordInput className="tb-password-root" value={geminiKey} onValueChange={setGeminiKey} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="AIza..." />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                </div>
                <div>
                  <label className="tb-field-label">
                    OpenAI API Key {snap.providerKeys?.providers?.openai?.configured ? '· מחובר' : ''}
                  </label>
                  <PasswordInput className="tb-password-root" value={openAiKey} onValueChange={setOpenAiKey} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="sk-..." />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                </div>
                <div>
                  <label className="tb-field-label">
                    Vercel AI Gateway Key {snap.providerKeys?.providers?.vercelGateway?.configured ? '· מחובר' : ''}
                  </label>
                  <PasswordInput className="tb-password-root" value={vercelGatewayKey} onValueChange={setVercelGatewayKey} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="vck_..." />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                </div>
                <div>
                  <label className="tb-field-label">Qwen / DashScope API Key</label>
                  <PasswordInput className="tb-password-root" value={qwenKey} onValueChange={setQwenKey} autoComplete="off">
                    <PasswordInputControl className="tb-password-control" placeholder="sk-..." />
                    <PasswordInputToggle className="tb-password-toggle" aria-label="הצגת מפתח"><Eye size={14} /></PasswordInputToggle>
                  </PasswordInput>
                </div>
              </div>
              <div className="tb-btn-group">
                <button
                  type="button"
                  className="tb-btn tb-btn-primary"
                  onClick={() =>
                    runAction('saveKeys', async () => {
                      await bridge.invoke('saveProviders', {
                        openai: openAiKey,
                        vercelGateway: vercelGatewayKey,
                        elevenlabs: elevenKey,
                        qwen: qwenKey,
                        gemini: geminiKey,
                      });
                      setOpenAiKey('');
                      setVercelGatewayKey('');
                      setElevenKey('');
                      setQwenKey('');
                      setGeminiKey('');
                      notify('מפתחות ה-API נשמרו ונטענו מיידית');
                    })
                  }
                >
                  שמירת מפתחות
                </button>
                <button
                  type="button"
                  className="tb-btn"
                  onClick={() =>
                    runAction('clearKeys', async () => {
                      await bridge.invoke('clearProviders');
                      notify('מפתחות ה-API השמורים נוקו');
                    })
                  }
                >
                  ניקוי מפתחות שמורים
                </button>
              </div>

              {snap.providerKeys?.modelSettings?.connected && (
                <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }} data-testid="translation-model-settings">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
                    <div>
                      <div className="tb-setting-title">מודל תרגום, מאמץ חשיבה ומהירות (OpenAI / Vercel Gateway)</div>
                      <div className="tb-setting-sub">
                        ברירת מחדל: GPT-6.2 Sol עם חשיבה קלה (Low) לתרגום ומהירות Ultra-Fast
                      </div>
                    </div>
                    <span className="tb-badge" data-tone="positive" dir="ltr">
                      {(snap.providerKeys?.modelSettings?.translationModel || 'gpt-6.2-sol')} · {(snap.providerKeys?.modelSettings?.translationSpeed || 'ultrafast')}
                    </span>
                  </div>
                  <div className="tb-two-col">
                    <div>
                      <label className="tb-field-label">מודל תרגום וליטוש</label>
                      <select
                        className="tb-input"
                        dir="ltr"
                        value={snap.providerKeys?.modelSettings?.translationModel || 'gpt-6.2-sol'}
                        onChange={(e) =>
                          runAction('saveModel', async () => {
                            await bridge.invoke('saveModelSettings', { translationModel: e.target.value });
                            notify('מודל התרגום עודכן', e.target.value);
                          })
                        }
                      >
                        <option value="gpt-6.2-sol">GPT-6.2 Sol (Recommended)</option>
                        <option value="gpt-6.2-astra">GPT-6.2 Astra</option>
                        <option value="gpt-6.1-sol">GPT-6.1 Sol</option>
                        <option value="gemini-3.8-flash">Gemini 3.8 Flash</option>
                      </select>
                    </div>
                    <div>
                      <label className="tb-field-label">מאמץ חשיבה בתרגום (Thinking Effort)</label>
                      <select
                        className="tb-input"
                        dir="ltr"
                        value={snap.providerKeys?.modelSettings?.translationEffort || 'low'}
                        onChange={(e) =>
                          runAction('saveEffort', async () => {
                            await bridge.invoke('saveModelSettings', { translationEffort: e.target.value });
                            notify('מאמץ החשיבה בתרגום עודכן', e.target.value);
                          })
                        }
                      >
                        <option value="low">Low (Fastest Translation · Recommended)</option>
                        <option value="medium">Medium (Balanced)</option>
                        <option value="high">High (Deep Reasoning)</option>
                        <option value="max">Max</option>
                      </select>
                    </div>
                    <div>
                      <label className="tb-field-label">מהירות עיבוד (Speed Tier)</label>
                      <select
                        className="tb-input"
                        dir="ltr"
                        value={snap.providerKeys?.modelSettings?.translationSpeed || 'ultrafast'}
                        onChange={(e) =>
                          runAction('saveSpeed', async () => {
                            await bridge.invoke('saveModelSettings', { translationSpeed: e.target.value });
                            notify('מהירות העיבוד עודכנה', e.target.value);
                          })
                        }
                      >
                        <option value="ultrafast">Ultra-Fast (Recommended)</option>
                        <option value="fast">Fast (Priority)</option>
                        <option value="default">Standard</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* MCP Server Config */}
            <section className="tb-card" data-testid="mcp-card">
              <div className="tb-card-header">
                <div>
                  <h2 className="tb-card-title">חיבור MCP לסוכני AI (Cursor / Claude / Antigravity)</h2>
                  <p className="tb-card-desc">
                    מאפשר לסוכני קוד לשלוף תמלולים, פתקים וסיכומי פגישות ישירות מתוך TypeBridge.
                  </p>
                </div>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  disabled={!snap.mcpConfigJson?.trim()}
                  aria-describedby={!snap.mcpConfigJson?.trim() ? 'mcp-config-help' : undefined}
                  onClick={async () => {
                    if (!snap.mcpConfigJson?.trim()) return;
                    try {
                      await bridge.invoke('copyText', { text: snap.mcpConfigJson });
                      notify('הגדרת שרת ה-MCP הועתקה ללוח');
                    } catch {
                      notify('לא ניתן להעתיק את ההגדרה ללוח');
                    }
                  }}
                >
                  <Copy size={13} />
                  <span>העתק JSON</span>
                </button>
              </div>
              {snap.mcpConfigJson?.trim()
                ? <pre className="tb-code-block tb-selectable">{snap.mcpConfigJson}</pre>
                : <p className="tb-setting-sub" id="mcp-config-help">את הגדרת ה-MCP ניתן להעתיק מתוך הגדרות אפליקציית המחשב.</p>}
            </section>
          </TabsPanel>
        </main>
      </Tabs>

      {bridge.isWebView && (
        <Dialog open={writingOpen} onOpenChange={setWritingOpen}>
          <DialogBackdrop className="tb-dialog-backdrop" />
          <DialogContent className="tb-dialog-content tb-writing-dialog" data-testid="draft-ai-panel" dir="rtl">
            <div className="tb-toolbar-row">
              <DialogTitle>כלי AI לטיוטה</DialogTitle>
              <DialogClose className="tb-icon-btn" aria-label="סגירה"><X size={16} /></DialogClose>
            </div>
            <DialogDescription>התוצאה תחליף את הטיוטה. אפשר לחזור לטקסט המקורי בעזרת ״בטל ליטוש״.</DialogDescription>
            <div className="tb-toolbar-row">
              <span className="tb-field-label">שפת יעד לתרגום</span>
              {targetPicker}
            </div>
            {fastTranslation}
            <div className="tb-writing-options">
              {edits.map(({ id, icon: Icon, label, prompt }) => (
                <button type="button" className="tb-btn" key={id} data-testid={'draft-ai-' + id}
                  disabled={writingBusy || !draftLocal.trim()}
                  onClick={() => editDraft(id === 'translate' ? 'translate' : 'polish', prompt)}>
                  <Icon size={16} />{label}
                </button>
              ))}
            </div>
            <form onSubmit={event => {
              event.preventDefault();
              if (instruction.trim()) editDraft('polish', instruction.trim());
            }}>
              <label htmlFor="draft-command" className="tb-field-label">הוראה אישית</label>
              <textarea id="draft-command" className="tb-textarea" value={instruction} dir="auto"
                onChange={event => setInstruction(event.target.value)}
                disabled={writingBusy} rows={3} maxLength={1200} placeholder="למשל, סדר לפי סדר עדיפויות ושמור על ניסוח יומיומי" />
              <div className="tb-toolbar-row">
                <span role="status">{writingBusy ? 'מעבד את הטיוטה…' : ''}</span>
                <button className="tb-btn tb-btn-primary" type="submit"
                  disabled={writingBusy || !draftLocal.trim() || !instruction.trim()}>
                  <Sparkles size={15} />החל על הטיוטה
                </button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* Screen Lens Modal (@ui-sdk/react/dialog) */}
      <Dialog open={lensOpen} onOpenChange={setLensOpen}>
        <DialogBackdrop className="tb-dialog-backdrop" />
        <DialogContent className="tb-dialog-content">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <DialogTitle style={{ margin: 0, fontSize: '17px' }}>עדשת מסך חכמה (Screen Lens)</DialogTitle>
            <DialogClose className="tb-icon-btn" aria-label="סגירה">
              <X size={15} />
            </DialogClose>
          </div>
          <DialogDescription style={{ margin: '0 0 12px', color: 'var(--fg-secondary)', fontSize: '12.5px' }}>
            {bridge.isWebView
              ? (snap.lens?.targetSummary || 'לכדו את החלון הפעיל ושאלו שאלה על מה שמופיע על המסך.')
              : 'לכידת מסך ושאלות על החלון הפעיל זמינות באפליקציית המחשב.'}
          </DialogDescription>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div className="tb-lens-actions">
              <button
                type="button"
                className="tb-btn"
                disabled={!bridge.isWebView}
                onClick={() => bridge.invoke('captureLens')}
              >
                <ScanSearch size={14} />
                <span>לכד מסך מחדש</span>
              </button>
              <div className="tb-lens-question">
                <label className="tb-field-label" htmlFor="studio-lens-question">שאלה על החלון הפעיל</label>
                <input
                  id="studio-lens-question"
                  type="text"
                  className="tb-input"
                  dir="auto"
                  value={lensQuestion}
                  disabled={!bridge.isWebView}
                  onChange={(e) => setLensQuestion(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="tb-btn tb-btn-primary"
                disabled={!bridge.isWebView || !lensQuestion.trim() || busyAction === 'askLens'}
                onClick={() =>
                  runAction('askLens', async () => {
                    await bridge.invoke('askLens', { question: lensQuestion.trim() });
                  })
                }
              >
                שאל
              </button>
            </div>

            {snap.lens?.answer && (
              <div className="tb-history-item">
                <div className="tb-history-body tb-selectable">{snap.lens.answer}</div>
                <div>
                  <button
                    type="button"
                    className="tb-btn tb-btn-sm"
                    onClick={() => {
                      bridge.invoke('copyText', { text: snap.lens.answer });
                      notify('התשובה הועתקה ללוח');
                    }}
                  >
                    <Copy size={12} />
                    <span>העתק תשובה</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Toast Notifications (@ui-sdk/react/toast) */}
      <ToastRegion toaster={hubToaster} className="tb-toast-region" aria-label="הודעות מערכת">
        {() => (
          <Toast className="tb-toast">
            <div>
              <ToastTitle style={{ fontWeight: 600, fontSize: '13px' }} />
              <ToastDescription style={{ fontSize: '12px', color: 'var(--fg-secondary)' }} />
            </div>
            <ToastClose className="tb-icon-btn" aria-label="סגירת הודעה">
              <X size={13} />
            </ToastClose>
          </Toast>
        )}
      </ToastRegion>
    </>
  );
}
