// Dual-mode bridge connecting the Vercel UI SDK React Hub either to:
// 1. Native Windows Desktop C# Host via WebView2 PostWebMessageAsJson (zero polling overhead)
// 2. Local HTTP Server (/api/*) when opened in a standalone web browser
import { downloadDictionaryCsv, readDictionaryCsv } from './dictionary-csv.js';

const DEFAULT_PROVIDER = 'elevenlabs';
const BROWSER_PROVIDER_KEY = 'typebridge.selectedProviders';

function normalizeSelectedProviders(selected) {
  return Array.isArray(selected) && selected.length ? selected : [DEFAULT_PROVIDER];
}

const DEFAULT_SNAPSHOT = {
  version: '0.11.9',
  platform: 'windows',
  update: {
    available: false,
    latest: '',
    current: '',
    installing: false,
    progress: 0,
    error: '',
  },
  mode: 'desktop',
  status: 'מוכן להדבקה',
  lastActivity: 'מוכן להכתבה מהירה בכל חלון',
  paused: false,
  healthState: 'Ready',
  isDictating: false,
  isMeetingRecording: false,
  isTranscribing: false,
  pendingRecordings: 0,
  liveState: 'idle',
  canUndoPolish: false,
  playingHistoryId: '',
  capturingShortcutId: '',
  capturingPresetShortcut: false,
  presetShortcutDraft: '',
  startAtLogin: false,
  mcpConfigJson: '',
  preferences: {
    selectedProviders: [DEFAULT_PROVIDER],
    language: 'he',
    mode: 'dictation',
    targetLanguage: 'en',
    selectedMicrophoneId: -1,
    selectedPresetId: '',
    floatingBarMode: 'pill',
    voiceActivationEnabled: true,
    voiceWakePhrase: 'Bridgy',
    voiceStopPhrase: "that's it",
    instantPaste: true,
    autoDuckAudio: true,
    autoToneMatch: true,
    voiceCommandOnSelection: true,
    autoLearnEdits: false,
    cloudSyncEnabled: true,
    doubleTapCtrlToggle: false,
    casualStyle: 'casual',
    liveMode: 'always',
    liveLanguages: ['en'],
    isCurrentLanguageLive: false,
    pasteTargetMode: 'local',
    pasteTargetDeviceId: '',
    pasteTargetLabel: '',
    draftText: '',
    shortcuts: [],
  },
  shortcutHints: {
    holdGesture: 'Ctrl+Win',
    toggleGesture: 'Ctrl+Alt+Space',
    voiceLabel: 'הפעלה קולית ("Bridgy" / "that\'s it")',
    primaryWake: 'Bridgy',
    primaryStop: "that's it",
  },
  microphones: [],
  providers: [],
  providerKeys: {
    providers: {},
    modelSettings: {
      connected: false,
      openAiConfigured: false,
      vercelGatewayConfigured: false,
      translationModel: 'gpt-6.2-sol',
      translationEffort: 'low',
      translationSpeed: 'ultrafast',
      judgeRoute: 'auto',
    },
  },
  history: [],
  dictionary: [],
  snippets: [],
  presets: [],
  notes: [],
  meetings: [],
  stats: {
    totalWords: 0,
    wordsToday: 0,
    averageWpm: 0,
    minutesSaved: 0,
    dayStreak: 0,
    topApps: [],
  },
  account: {
    signedIn: false,
    email: '',
    name: '',
    isOwner: false,
  },
  cloudStatus: {
    configured: false,
    mode: 'convex',
    convexUrl: '',
    supabaseUrl: '',
    supabaseTable: 'transcripts',
    supabaseSql: '',
    webhookUrl: '',
    targetUrl: '',
    projectName: '',
    authState: 'idle',
    userCode: '',
    lastError: '',
    syncedCount: 0,
  },
  cloudLink: {
    enabled: false,
    connected: false,
    devices: [],
    hostedGuests: [],
    guestTarget: null,
  },
  localDevices: [],
  remoteRelayOnline: false,
  qrInvite: {
    dataUrl: '',
    pairCode: '',
    hint: 'צרו קוד QR או העתיקו קוד חיבור למחשב אחר או לטלפון אורח.',
    expiresAt: 0,
    ttl: '3h',
  },
  lens: {
    hasSnapshot: false,
    targetSummary: '',
    question: '',
    answer: '',
  },
};

function browserCloudLinkSnapshot(cloudLink) {
  return {
    ...cloudLink,
    // The cloud roster contains this receiver's own account devices; guest targets are separate.
    devices: (cloudLink.devices || []).map((dev) => {
      const isPeer = dev.isSelf === false && typeof dev.id === 'string' && dev.id.trim() !== '';
      const online = dev.online === true && dev.paused !== true;
      const kindLabel = dev.kind === 'phone' ? 'טלפון' : 'מחשב';
      const stateLabel = dev.isSelf ? 'המכשיר הזה' : (online ? 'מחובר כעת' : 'לא מקוון');
      return {
        ...dev,
        detailLine: dev.detailLine ?? `${kindLabel} · ${stateLabel}`,
        canSend: isPeer && online && (dev.canSend ?? true),
        canRevoke: isPeer && (dev.canRevoke ?? true),
      };
    }),
  };
}

export function createHubBridge() {
  const isWebView = typeof window !== 'undefined' && Boolean(window.chrome && window.chrome.webview);
  let snapshot = structuredClone(DEFAULT_SNAPSHOT);
  snapshot.mode = isWebView ? 'desktop' : 'browser';
  if (!isWebView) snapshot.preferences.cloudSyncEnabled = false; // Await the receiver's saved preference.

  let waveform = {
    rms: 0,
    bars: new Array(14).fill(3),
    elapsedText: '0:00',
    voiceActive: false,
  };
  let livePreviewText = '';

  let browserToken = !isWebView && typeof sessionStorage !== 'undefined'
    ? (sessionStorage.getItem('typebridge.token') || '')
    : '';
  if (browserToken) {
    try {
      snapshot.preferences.selectedProviders = normalizeSelectedProviders(JSON.parse(sessionStorage.getItem(BROWSER_PROVIDER_KEY)));
    } catch { /* Keep the default if the saved selection is unreadable. */ }
  }
  let browserAuthenticated = isWebView || Boolean(browserToken);
  let hasLiveSnapshot = !isWebView;

  const listeners = new Set();
  const waveListeners = new Set();
  const livePreviewListeners = new Set();
  const eventListeners = new Set();
  const pendingCalls = new Map();
  let nextReqId = 1;
  let browserPollTimer = null;
  let browserRefreshId = 0;
  let appliedBrowserRefreshId = 0;
  let browserSession = 0;
  let browserAccount;
  let pendingSyncPreference;
  const deniedCollection = Object.freeze([]);
  let previousBrowserResultKeys = null;
  let editedBeforeBaseline = false;
  let browserDraftDirty = false;
  let disconnectedDraft = null;

  function emitSnapshot() {
    for (const fn of listeners) fn(snapshot, browserAuthenticated);
  }

  function warnBeforeDraftUnload(event) {
    event.preventDefault();
    event.returnValue = true;
  }

  function setBrowserDraftDirty(dirty) {
    if (dirty === browserDraftDirty) return;
    browserDraftDirty = dirty;
    if (typeof window === 'undefined') return;
    if (dirty) window.addEventListener('beforeunload', warnBeforeDraftUnload);
    else window.removeEventListener('beforeunload', warnBeforeDraftUnload);
  }

  function updateBrowserDraft(draftText) {
    if (previousBrowserResultKeys === null) editedBeforeBaseline = true;
    if (!draftText.trim()) setBrowserDraftDirty(false);
    else if (draftText !== snapshot.preferences.draftText) setBrowserDraftDirty(true);
    snapshot = {
      ...snapshot,
      preferences: { ...snapshot.preferences, draftText },
    };
    emitSnapshot();
  }

  function emitWaveform() {
    for (const fn of waveListeners) fn(waveform);
  }

  function emitLivePreview() {
    for (const fn of livePreviewListeners) fn(livePreviewText);
  }

  function emitEvent(evt) {
    for (const fn of eventListeners) fn(evt);
  }

  if (isWebView) {
    window.chrome.webview.addEventListener('message', (event) => {
      const msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'snapshot' && msg.data) {
        const preferences = { ...snapshot.preferences, ...msg.data.preferences };
        preferences.selectedProviders = normalizeSelectedProviders(preferences.selectedProviders);
        snapshot = {
          ...snapshot,
          ...msg.data,
          mode: 'desktop',
          preferences,
          shortcutHints: { ...snapshot.shortcutHints, ...(msg.data.shortcutHints || {}) },
          stats: { ...snapshot.stats, ...(msg.data.stats || {}) },
          account: { ...snapshot.account, ...(msg.data.account || {}) },
          providerKeys: {
            ...snapshot.providerKeys,
            ...(msg.data.providerKeys || {}),
            providers: { ...(snapshot.providerKeys?.providers || {}), ...(msg.data.providerKeys?.providers || {}) },
            modelSettings: { ...(snapshot.providerKeys?.modelSettings || {}), ...(msg.data.providerKeys?.modelSettings || {}) },
          },
          cloudStatus: { ...snapshot.cloudStatus, ...(msg.data.cloudStatus || {}) },
          cloudLink: { ...snapshot.cloudLink, ...(msg.data.cloudLink || {}) },
          qrInvite: { ...snapshot.qrInvite, ...(msg.data.qrInvite || {}) },
          lens: { ...snapshot.lens, ...(msg.data.lens || {}) },
        };
        if (!snapshot.isDictating) {
          waveform = { rms: 0, bars: new Array(14).fill(3), elapsedText: '0:00', voiceActive: false };
          emitWaveform();
        }
        if (livePreviewText && (!snapshot.isDictating || snapshot.liveState !== 'live')) {
          livePreviewText = '';
          emitLivePreview();
        }
        hasLiveSnapshot = true;
        emitSnapshot();
        return;
      }

      if (msg.type === 'livePreview') {
        livePreviewText = snapshot.isDictating && snapshot.liveState === 'live' ? String(msg.text || '') : '';
        emitLivePreview();
        return;
      }

      if (msg.type === 'waveform') {
        waveform = {
          rms: Number(msg.rms || 0),
          bars: Array.isArray(msg.bars) && msg.bars.length > 0 ? msg.bars : waveform.bars,
          elapsedText: msg.elapsedText || '0:00',
          voiceActive: Number(msg.rms || 0) >= 0.03,
        };
        emitWaveform();
        return;
      }

      if (msg.type === 'response' && msg.requestId) {
        const entry = pendingCalls.get(msg.requestId);
        if (entry) {
          pendingCalls.delete(msg.requestId);
          if (msg.ok === false) entry.reject(new Error(msg.error || 'ACTION_FAILED'));
          else entry.resolve(msg.result);
        }
        return;
      }

      if (msg.type === 'navigate' || msg.type === 'toast' || msg.type === 'lensOpened') {
        emitEvent(msg);
      }
    });

    window.chrome.webview.postMessage({ type: 'ready' });
  } else {
    if (browserToken) {
      startBrowserSync();
    }
  }

  async function browserFetch(route, options = {}, format = 'json') {
    const session = browserSession;
    const headers = {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(browserToken ? { authorization: `Bearer ${browserToken}` } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(route, { ...options, headers });
    if (session !== browserSession) throw new Error('SESSION_CHANGED');
    if (res.status === 401 || (res.status === 403 && route === '/api/status')) {
      disconnectBrowser(browserAuthenticated ? 'החיבור פג. הזינו שוב את קוד החיבור.' : '');
      throw new Error('UNAUTHORIZED');
    }
    if (res.ok && format === 'blob') {
      const blob = await res.blob();
      if (session !== browserSession) throw new Error('SESSION_CHANGED');
      return blob;
    }
    const text = await res.text();
    if (session !== browserSession) throw new Error('SESSION_CHANGED');
    if (!res.ok) {
      let reason;
      try { reason = JSON.parse(text).error; } catch { /* Some receivers return an empty error body. */ }
      throw Object.assign(new Error(reason || `HTTP_${res.status}`), { status: res.status });
    }
    return text ? JSON.parse(text) : {};
  }

  async function openBrowserAuth(route, getAuthUrl, failureMessage) {
    // Reserve the tab while the click still has user activation, before awaiting HTTP.
    const tab = window.open('', '_blank');
    if (!tab) throw new Error('אפשרו פתיחת חלונות קופצים ונסו שוב.');
    try {
      tab.opener = null;
      const response = await browserFetch(route, { method: 'POST', body: '{}' });
      const authUrl = getAuthUrl(response);
      const url = new URL(authUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || tab.closed) {
        throw new Error('INVALID_AUTH_HANDOFF');
      }
      tab.location.replace(authUrl);
      return response;
    } catch {
      tab.close();
      throw new Error(failureMessage);
    }
  }

  function readBrowserAccount(account) {
    if (account) {
      if (browserAccount && (account.email !== browserAccount.email || account.signedIn !== browserAccount.signedIn)) {
        pendingSyncPreference = undefined;
      }
      browserAccount = account;
    }
    return browserAccount || snapshot.account;
  }

  async function refreshBrowserState() {
    if (!browserToken) return;
    const session = browserSession;
    const refreshId = ++browserRefreshId;
    try {
      const [statusData, resultsData, historyData, dictionary, snippets, presets, notes, meetings, statsData] = await Promise.all([
        browserFetch('/api/status').catch(() => null),
        browserFetch('/api/results?since=0').catch(err => err.status === 403 ? { results: deniedCollection } : null),
        browserFetch('/api/history').catch(err => err.status === 403 ? { history: [] } : null),
        readBrowserCollection('dictionary'),
        readBrowserCollection('snippets'),
        readBrowserCollection('presets'),
        readBrowserCollection('notes'),
        readBrowserCollection('meetings'),
        browserFetch('/api/stats').catch(err => err.status === 403 ? { stats: DEFAULT_SNAPSHOT.stats } : null),
      ]);
      if (session !== browserSession || refreshId < appliedBrowserRefreshId) return;
      appliedBrowserRefreshId = refreshId;

      const results = resultsData?.results;
      const resultsDenied = results === deniedCollection;
      let incomingDraft;
      if (resultsDenied) {
        previousBrowserResultKeys = null;
        editedBeforeBaseline = browserDraftDirty;
      } else if (Array.isArray(results)) {
        // A failed retry can expose an older result at the end of the same bounded history.
        const keys = results.map(row => `${row.requestId || row.id || ''}:${row.sequence}`);
        const isNew = previousBrowserResultKeys ? !previousBrowserResultKeys.has(keys.at(-1)) : !editedBeforeBaseline;
        if (isNew) incomingDraft = results.at(-1)?.output;
        previousBrowserResultKeys = new Set(keys);
      }
      const account = readBrowserAccount(statusData?.account);
      const cloudStatus = statusData?.cloud || statusData?.database || statsData?.cloud || snapshot.cloudStatus;

      snapshot = {
        ...snapshot,
        mode: 'browser',
        status: statusData ? 'מחובר בדפדפן' : snapshot.status,
        providers: (statusData?.providers || snapshot.providers).map((p) => ({
          id: p.id,
          label: p.label,
          model: p.model || '',
          configured: Boolean(p.configured),
        })),
        account,
        providerKeys: statusData?.providerKeys
          ? {
              ...snapshot.providerKeys,
              ...statusData.providerKeys,
              providers: { ...(snapshot.providerKeys?.providers || {}), ...(statusData.providerKeys.providers || {}) },
              modelSettings: { ...(snapshot.providerKeys?.modelSettings || {}), ...(statusData.providerKeys.modelSettings || {}) },
            }
          : snapshot.providerKeys,
        cloudStatus,
        cloudLink: statusData?.cloudLink ? browserCloudLinkSnapshot(statusData.cloudLink) : snapshot.cloudLink,
        history: historyData ? (historyData.history || []).map((item) => ({
          id: item.id || item.requestId,
          titleLine: `${item.source === 'phone' ? 'טלפון' : 'מחשב'} · ${(item.providers || []).join(', ') || 'אוטומטי'}`,
          metaLine: item.createdAt ? new Date(item.createdAt).toLocaleTimeString('he-IL') : '',
          createdAt: item.createdAt || new Date().toISOString(),
          bodyText: item.status === 'failed'
            ? 'התמלול נכשל. ההקלטה שמורה לשחזור.'
            : (item.output || item.transcript || ''),
          outputText: item.output || item.transcript || '',
          status: item.status || 'completed',
          statusLabel: item.status === 'failed' ? 'נכשל · שמור' : 'הושלם',
          hasAudio: Boolean(item.hasAudio),
          cloudSynced: Boolean(item.cloudId),
        })) : snapshot.history,
        dictionary: dictionary ?? snapshot.dictionary,
        snippets: snippets ?? snapshot.snippets,
        presets: presets ?? snapshot.presets,
        notes: notes ?? snapshot.notes,
        notesDenied: notes === null ? snapshot.notesDenied : notes === deniedCollection,
        meetings: meetings ?? snapshot.meetings,
        stats: statsData?.stats || snapshot.stats,
        preferences: {
          ...snapshot.preferences,
          cloudSyncEnabled: pendingSyncPreference?.value ?? (cloudStatus.autoSync === true),
          draftText: resultsDenied && !browserDraftDirty ? '' : incomingDraft || snapshot.preferences.draftText,
        },
      };
      // The replacement came from the receiver, not from an unsaved local edit.
      if (incomingDraft) setBrowserDraftDirty(false);
      if (statusData) browserAuthenticated = true;
      emitSnapshot();
    } catch {
      // Keep last known state on transient network hiccups
    }
  }

  async function readBrowserCollection(name) {
    try {
      const result = await browserFetch(`/api/${name}`);
      return Array.isArray(result.items) ? result.items : null;
    } catch (err) {
      if (err.status === 403) return deniedCollection;
      if (err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) return [];
      return null;
    }
  }

  async function deleteBrowserCollectionItem(name, id) {
    await browserFetch(`/api/${name}?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refreshBrowserState();
    return { ok: true };
  }

  function startBrowserSync() {
    if (browserPollTimer) clearInterval(browserPollTimer);
    refreshBrowserState();
    browserPollTimer = setInterval(refreshBrowserState, 3500);
  }

  async function connectBrowserToken(rawToken) {
    const cleaned = String(rawToken || '').trim();
    if (cleaned.length < 32) throw new Error('קוד החיבור קצר מדי');
    if (browserToken && browserToken !== cleaned) disconnectBrowser();
    browserToken = cleaned;
    const session = browserSession;
    let status;
    try {
      status = await browserFetch('/api/status');
    } catch (error) {
      if (error.message === 'UNAUTHORIZED') throw new Error('קוד החיבור נדחה');
      throw error;
    }
    if (session !== browserSession) throw new Error('SESSION_CHANGED');
    let draftText = snapshot.preferences.draftText;
    if (disconnectedDraft) {
      draftText = disconnectedDraft.token === cleaned ? disconnectedDraft.text : '';
      disconnectedDraft = null;
      editedBeforeBaseline = Boolean(draftText);
      setBrowserDraftDirty(editedBeforeBaseline);
    }
    const cloudStatus = status.cloud || status.database || snapshot.cloudStatus;
    snapshot = {
      ...snapshot, account: readBrowserAccount(status.account), cloudStatus,
      preferences: { ...snapshot.preferences, draftText, cloudSyncEnabled: pendingSyncPreference?.value ?? (cloudStatus.autoSync === true) },
    };
    sessionStorage.setItem('typebridge.token', cleaned);
    browserAuthenticated = true;
    startBrowserSync();
    emitSnapshot();
  }

  function disconnectBrowser(gateMessage = '') {
    browserSession++;
    const uiSession = browserAuthenticated ? browserSession : snapshot.browserSession;
    // Keep an unsaved edit in memory, outside the gate snapshot, until pairing succeeds.
    if (browserAuthenticated && browserDraftDirty) {
      disconnectedDraft = { token: browserToken, text: snapshot.preferences.draftText };
    }
    snapshot = structuredClone(DEFAULT_SNAPSHOT);
    snapshot.mode = 'browser';
    snapshot.browserSession = uiSession;
    snapshot.browserGateMessage = gateMessage;
    snapshot.preferences.cloudSyncEnabled = false;
    pendingSyncPreference = undefined;
    browserAccount = undefined;
    browserToken = '';
    browserAuthenticated = false;
    previousBrowserResultKeys = null;
    editedBeforeBaseline = false;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('typebridge.token');
      sessionStorage.removeItem(BROWSER_PROVIDER_KEY);
    }
    if (browserPollTimer) {
      clearInterval(browserPollTimer);
      browserPollTimer = null;
    }
    emitSnapshot();
  }

  async function copyReceiverSql() {
    const sql = snapshot.cloudStatus?.supabaseSql;
    if (typeof sql !== 'string' || !sql.trim()) throw new Error('פקודת ה-SQL אינה זמינה מהשרת.');
    try { await navigator.clipboard.writeText(sql); }
    catch { throw new Error('לא ניתן להעתיק את פקודת ה-SQL ללוח.'); }
    return { ok: true };
  }

  async function setProviderEnabled(id, enabled) {
    const selected = new Set(snapshot.preferences.selectedProviders);
    if (!enabled && id === DEFAULT_PROVIDER && selected.size === 1 && selected.has(id)) return;
    if (enabled) selected.add(id);
    else selected.delete(id);
    return invoke('updatePreferences', { selectedProviders: [...selected] });
  }

  function invoke(action, payload = {}) {
    if (action === 'updatePreferences' && 'selectedProviders' in payload) {
      payload = { ...payload, selectedProviders: normalizeSelectedProviders(payload.selectedProviders) };
    }
    // Windows has a native SQL clipboard handler. The Mac WebView does not.
    if (action === 'copySupabaseSql' && (!isWebView || snapshot.platform === 'macos')) return copyReceiverSql();
    if (isWebView) {
      const requestId = `req-${nextReqId++}-${Date.now()}`;
      return new Promise((resolve, reject) => {
        pendingCalls.set(requestId, { resolve, reject });
        window.chrome.webview.postMessage({
          type: 'invoke',
          requestId,
          action,
          payload,
        });
      });
    }

    return handleBrowserInvoke(action, payload);
  }

  async function handleBrowserInvoke(action, payload) {
    switch (action) {
      case 'playHistoryAudio':
        if (!browserToken) throw new Error('UNAUTHORIZED');
        return browserFetch(`/api/history/audio?id=${encodeURIComponent(payload.id)}`, { signal: payload.signal }, 'blob');
      case 'retranscribeHistory': {
        if (!browserToken) throw new Error('UNAUTHORIZED');
        if (snapshot.retryingHistoryId) throw new Error('HISTORY_RETRY_PENDING');
        const session = browserSession;
        const id = payload.id;
        const syncToCloud = snapshot.preferences.cloudSyncEnabled && payload.syncToCloud !== false;
        snapshot = { ...snapshot, retryingHistoryId: id };
        emitSnapshot();
        let result;
        try {
          result = await browserFetch('/api/history/retranscribe', { method: 'POST', body: JSON.stringify({ id, syncToCloud }) });
          if (result.status !== 'completed' || (result.requestId || result.id) !== id) throw new Error('RETRY_NOT_CONFIRMED');
        } finally {
          // A failed provider run can also change the saved row.
          if (session === browserSession) await refreshBrowserState();
          if (session === browserSession) {
            snapshot = { ...snapshot, retryingHistoryId: '' };
            emitSnapshot();
          }
        }
        if (session !== browserSession) throw new Error('SESSION_CHANGED');
        return result;
      }
      case 'updatePreferences':
        if ('doubleTapCtrlToggle' in payload) throw new Error('קיצורי מקלדת גלובליים זמינים באפליקציית המחשב.');
        if (browserToken && 'selectedProviders' in payload) {
          sessionStorage.setItem(BROWSER_PROVIDER_KEY, JSON.stringify(payload.selectedProviders));
        }
        if (typeof payload.cloudSyncEnabled === 'boolean') pendingSyncPreference = { value: payload.cloudSyncEnabled };
        snapshot = {
          ...snapshot,
          preferences: { ...snapshot.preferences, ...payload },
        };
        emitSnapshot();
        return { ok: true };
      case 'updateDraft':
      case 'clearDraft':
        updateBrowserDraft(action === 'clearDraft' ? '' : (payload.text ?? ''));
        return { ok: true };
      case 'copyText':
        await navigator.clipboard.writeText(String(payload.text || ''));
        return { ok: true };
      case 'polishDraft': {
        const initialDraft = snapshot.preferences.draftText;
        const res = await browserFetch('/api/rewrite', {
          method: 'POST',
          body: JSON.stringify({
            requestId: `web-polish-${Date.now()}`,
            text: payload.text,
            mode: payload.mode || 'polish',
            language: snapshot.preferences.language,
            targetLanguage: snapshot.preferences.targetLanguage,
            presetId: snapshot.preferences.selectedPresetId,
          }),
        });
        if (snapshot.preferences.draftText === initialDraft) updateBrowserDraft(res.output || payload.text || '');
        return res;
      }
      case 'importDictionaryCsv': {
        const session = browserSession;
        const csv = await readDictionaryCsv(payload.file);
        if (session !== browserSession) throw new Error('SESSION_CHANGED');
        const { imported } = await browserFetch('/api/dictionary/import', { method: 'POST', body: JSON.stringify({ csv }) });
        if (!Number.isSafeInteger(imported) || imported < 0) throw new Error('לא התקבל אישור ייבוא מהשרת.');
        await refreshBrowserState();
        if (session !== browserSession) throw new Error('SESSION_CHANGED');
        return { imported };
      }
      case 'exportDictionaryCsv': {
        const { csv } = await browserFetch('/api/dictionary/export');
        downloadDictionaryCsv(csv);
        return { downloadRequested: true };
      }
      case 'addDictionary':
        await browserFetch('/api/dictionary', { method: 'POST', body: JSON.stringify(payload) });
        await refreshBrowserState();
        return { ok: true };
      case 'deleteDictionary':
        return deleteBrowserCollectionItem('dictionary', payload.id);
      case 'addSnippet':
        await browserFetch('/api/snippets', { method: 'POST', body: JSON.stringify(payload) });
        await refreshBrowserState();
        return { ok: true };
      case 'deleteSnippet':
        return deleteBrowserCollectionItem('snippets', payload.id);
      case 'addPreset':
        await browserFetch('/api/presets', { method: 'POST', body: JSON.stringify(payload) });
        await refreshBrowserState();
        return { ok: true };
      case 'deletePreset':
        return deleteBrowserCollectionItem('presets', payload.id);
      case 'saveNote':
        await browserFetch('/api/notes', { method: 'POST', body: JSON.stringify({ ...payload, syncToCloud: snapshot.preferences.cloudSyncEnabled && payload.syncToCloud !== false }) });
        await refreshBrowserState();
        return { ok: true };
      case 'deleteNote':
        return deleteBrowserCollectionItem('notes', payload.id);
      case 'summarizeMeeting':
        await browserFetch('/api/meetings/summarize', { method: 'POST', body: JSON.stringify({ ...payload, syncToCloud: snapshot.preferences.cloudSyncEnabled && payload.syncToCloud !== false }) });
        await refreshBrowserState();
        return { ok: true };
      case 'deleteMeeting':
        return deleteBrowserCollectionItem('meetings', payload.id);
      case 'getHostedProcessing':
        return browserFetch('/api/providers/hosted-processing');
      case 'setHostedProcessing':
        return browserFetch('/api/providers/hosted-processing', { method: 'POST', body: JSON.stringify({ enabled: payload.enabled }) });
      case 'saveProviders':
      case 'saveModelSettings':
        await browserFetch('/api/providers/keys', { method: 'POST', body: JSON.stringify(payload) });
        await refreshBrowserState();
        return { ok: true };
      case 'clearProviders':
        await browserFetch('/api/providers/keys', {
          method: 'POST',
          body: JSON.stringify({ clear: ['openai', 'vercelGateway', 'elevenlabs', 'gemini', 'qwen'] }),
        });
        await refreshBrowserState();
        return { ok: true };
      case 'googleSignIn': {
        await openBrowserAuth('/api/auth/google/start', (response) => response.authUrl,
          'לא ניתן לפתוח את חלון ההתחברות של Google. נסו שוב.');
        return { ok: true };
      }
      case 'googleSignOut':
        await browserFetch('/api/account/logout', { method: 'POST', body: '{}' });
        await refreshBrowserState();
        return { ok: true };
      case 'tapConvex': {
        const { connect } = await openBrowserAuth('/api/auth/convex/start', (response) => response.connect?.authUrl,
          'לא ניתן לפתוח את חלון האימות של Convex. נסו שוב.');
        await refreshBrowserState();
        return { userCode: connect.mode === 'device' ? (connect.userCode || '') : '' };
      }
      case 'saveCloudConfig': {
        const pending = pendingSyncPreference;
        const { cloud } = await browserFetch('/api/cloud/config', {
          method: 'POST', body: JSON.stringify({ ...payload, autoSync: pending?.value ?? payload.autoSync }),
        });
        if (pending === pendingSyncPreference) pendingSyncPreference = undefined;
        if (cloud) {
          appliedBrowserRefreshId = ++browserRefreshId;
          snapshot = { ...snapshot, cloudStatus: cloud, preferences: {
            ...snapshot.preferences, cloudSyncEnabled: pendingSyncPreference?.value ?? (cloud.autoSync === true),
          } };
          emitSnapshot();
        }
        await refreshBrowserState();
        return { ok: true };
      }
      case 'testCloud':
        return browserFetch('/api/cloud/test', { method: 'POST', body: '{}' });
      case 'disconnectCloud':
        await browserFetch('/api/cloud/disconnect', { method: 'POST', body: '{}' });
        await refreshBrowserState();
        return { ok: true };
      case 'syncCloudNow':
        return browserFetch('/api/cloud/sync', { method: 'POST', body: '{}' });
      case 'createPairingQr':
        throw new Error('יצירת קוד QR זמינה באפליקציית המחשב.');
      case 'copyPairingCode': {
        const invite = await browserFetch('/api/cloud-link/pair/invite', {
          method: 'POST', body: JSON.stringify({ defaultTtl: payload.ttl || '3h' }),
        });
        if (!invite.qrUri) throw new Error('לא התקבל קוד חיבור.');
        try { await navigator.clipboard.writeText(invite.qrUri); }
        catch { throw new Error('לא ניתן להעתיק את קוד החיבור ללוח.'); }
        return { ok: true };
      }
      case 'claimPairingCode': {
        const claimed = await browserFetch('/api/cloud-link/pair/claim', {
          method: 'POST',
          body: JSON.stringify({ code: payload.code || '', ttl: payload.ttl || '3h' }),
        });
        await refreshBrowserState();
        return { ok: true, hostName: claimed?.guestTarget?.hostName || '' };
      }
      case 'leaveGuestTarget':
        await browserFetch('/api/cloud-link/guest/leave', { method: 'POST', body: '{}' });
        await refreshBrowserState();
        return { ok: true };
      case 'disconnectGuest':
        await browserFetch('/api/cloud-link/guest/disconnect', {
          method: 'POST',
          body: JSON.stringify({ sessionId: payload.sessionId }),
        });
        await refreshBrowserState();
        return { ok: true };
      case 'revokeCloudDevice': {
        if (!browserToken) throw new Error('UNAUTHORIZED');
        const session = browserSession;
        const result = await browserFetch('/api/cloud-link/devices/revoke', {
          method: 'POST',
          body: JSON.stringify({ deviceId: payload.deviceId }),
        });
        if (session !== browserSession) throw new Error('SESSION_CHANGED');
        if (snapshot.preferences.pasteTargetMode === 'device' && snapshot.preferences.pasteTargetDeviceId === payload.deviceId) {
          await handleBrowserInvoke('updatePreferences', { pasteTargetMode: 'local', pasteTargetDeviceId: '', pasteTargetLabel: '' });
        }
        await refreshBrowserState();
        return result;
      }
      case 'sendDraftToCloudDevice':
        return browserFetch('/api/cloud-link/send', {
          method: 'POST',
          body: JSON.stringify({
            requestId: `web-send-${Date.now()}`,
            text: payload.text || '',
            desktopTargetId: payload.deviceId || '',
            useGuest: false,
            waitMs: 5000,
          }),
        });
      case 'sendDraftToActiveTarget': {
        const mode = snapshot.preferences.pasteTargetMode || 'local';
        if (mode === 'local') return { ok: false };
        return browserFetch('/api/cloud-link/send', {
          method: 'POST',
          body: JSON.stringify({
            requestId: `web-target-${Date.now()}`,
            text: payload.text || '',
            desktopTargetId: snapshot.preferences.pasteTargetDeviceId || '',
            useGuest: mode === 'guest',
            waitMs: 5000,
          }),
        });
      }
      case 'refreshHistory':
      case 'refreshDevices':
        await refreshBrowserState();
        return { ok: true };
      case 'setFloatingBarMode':
        throw new Error('הסרגל הצף זמין באפליקציית המחשב.');
      case 'setStartAtLogin':
        throw new Error('הפעלה עם עליית המחשב זמינה באפליקציית המחשב ל-Windows.');
      case 'setVoiceActivation':
      case 'saveVoicePhrases':
      case 'resetVoicePhrases':
        throw new Error('הפעלה קולית זמינה באפליקציית המחשב ל-Windows.');
      case 'resetShortcuts':
      case 'capturePresetShortcut':
      case 'captureShortcut':
      case 'cancelShortcutCapture':
      case 'updateShortcutBehavior':
      case 'updateShortcutEnabled':
        throw new Error('קיצורי מקלדת גלובליים זמינים באפליקציית המחשב.');
      case 'installUpdate':
      case 'checkForUpdate':
        return { ok: false, error: 'העדכון זמין מתוך אפליקציית TypeBridge במחשב.' };
      default:
        return { ok: true };
    }
  }

  return {
    isWebView,
    // WKWebView on macOS installs the same chrome.webview transport as WebView2.
    isWindowsHost: () => isWebView && hasLiveSnapshot && snapshot.platform === 'windows',
    hasLiveSnapshot: () => hasLiveSnapshot,
    getSnapshot: () => snapshot,
    getWaveform: () => waveform,
    getLivePreview: () => livePreviewText,
    isBrowserAuthenticated: () => browserAuthenticated,
    subscribe(fn) {
      listeners.add(fn);
      if (hasLiveSnapshot) {
        fn(snapshot, browserAuthenticated);
      }
      if (isWebView) {
        window.chrome.webview.postMessage({ type: 'ready' });
      }
      return () => listeners.delete(fn);
    },
    subscribeWaveform(fn) {
      waveListeners.add(fn);
      return () => waveListeners.delete(fn);
    },
    subscribeLivePreview(fn) {
      livePreviewListeners.add(fn);
      return () => livePreviewListeners.delete(fn);
    },
    subscribeEvents(fn) {
      eventListeners.add(fn);
      return () => eventListeners.delete(fn);
    },
    setProviderEnabled,
    invoke,
    connectBrowserToken,
    disconnectBrowser,
  };
}
