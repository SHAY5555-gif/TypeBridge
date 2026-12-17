import http from 'node:http';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createProviders, ProviderError } from './providers.mjs';
import { processRecording, validateInput } from './pipeline.mjs';
import { createDesktopBridge } from './desktop.mjs';
import { rewriteText, validateRewrite } from './rewrite.mjs';
import { createDeviceStore } from './devices.mjs';
import { connectRelay, loadIdentity, resolveRelay } from './remote.mjs';
import { createWorkspaceStore } from './workspace.mjs';
import { createCloudSync } from './cloud.mjs';
import { createAccountManager } from './auth.mjs';
import { createCloudLink, DEFAULT_CLOUD_URL } from './cloud-link.mjs';
import { createProviderKeyStore } from './provider-keys.mjs';
import { handleMcpRequest, mcpSignature } from './mcp.mjs';
import { createLiveStreamManager } from './live-stream.mjs';
import { mobileSpeech, reviewLiveText } from './speech-review.mjs';
import { cleanDictationText, normalizeCasualStyle } from './casual-clean.mjs';
import { stripVoiceCommands } from './voice-commands.mjs';

export const APP_VERSION = '0.11.9';
const UPDATE_RELEASE_REPO = 'SHAY5555-gif/TypeBridge';

export function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function isTrustedReleaseUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    return parsed.protocol === 'https:' && (parsed.hostname === 'github.com' || parsed.hostname.endsWith('.githubusercontent.com'));
  } catch {
    return false;
  }
}

// Reads the public release feed and returns the installer for this OS with its published SHA-256.
export async function fetchLatestRelease({ fetcher = fetch, platform = process.platform, currentVersion = APP_VERSION, repo = UPDATE_RELEASE_REPO } = {}) {
  const res = await fetcher(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'TypeBridge-Updater' },
    redirect: 'follow',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new ProviderError(`UPDATE_CHECK_HTTP_${res.status}`, 502);
  const release = await res.json();
  const latest = String(release?.tag_name || '').replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+$/.test(latest)) throw new ProviderError('UPDATE_CHECK_INVALID', 502);
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const pattern = platform === 'darwin' ? /-macos-universal\.dmg$/ : (platform === 'win32' ? /-windows-x64\.zip$/ : null);
  const asset = pattern ? assets.find(a => pattern.test(String(a?.name || '')) && isTrustedReleaseUrl(a?.browser_download_url)) : null;
  const sums = assets.find(a => a?.name === 'SHA256SUMS.txt' && isTrustedReleaseUrl(a?.browser_download_url));
  let sha256 = '';
  if (asset && sums) {
    const sumsRes = await fetcher(sums.browser_download_url, {
      headers: { 'user-agent': 'TypeBridge-Updater' },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    if (sumsRes.ok) {
      for (const line of (await sumsRes.text()).split(/\r?\n/)) {
        const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
        if (match && match[2].trim() === asset.name) { sha256 = match[1].toLowerCase(); break; }
      }
    }
  }
  const newer = compareVersions(latest, currentVersion) > 0;
  return {
    current: currentVersion,
    latest,
    newer,
    available: Boolean(newer && asset && sha256),
    url: asset?.browser_download_url || '',
    fileName: asset?.name || '',
    size: Number(asset?.size || 0),
    sha256,
    notes: String(release.body || '').slice(0, 4000),
    publishedAt: String(release.published_at || ''),
    checkedAt: new Date().toISOString(),
  };
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sendOAuthHtml(response, statusCode, { ok, title, message }) {
  const accent = ok ? '#c4b5fd' : '#ffb7a1';
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#10101a; color:#f5f3ff; font-family:Segoe UI,Arial,sans-serif; padding:24px; }
  .card { max-width:460px; background:#1a1827; border:1px solid #3c3450; border-radius:16px; padding:28px; text-align:center; }
  h1 { margin:0 0 12px; font-size:22px; color:${accent}; }
  p { margin:0; line-height:1.6; color:#d7d0eb; }
</style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
  response.writeHead(statusCode, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  response.end(html);
}

const MIME_TO_EXT = {
  'audio/wav': 'wav',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
};

const EXT_TO_MIME = {
  wav: 'audio/wav',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  webm: 'audio/webm',
};

function sanitizeHistoryItem(item) {
  return {
    ...item,
    transcript: typeof item.transcript === 'string' ? item.transcript.replace(/[\u2013\u2014]/g, '-') : '',
    output: typeof item.output === 'string' ? item.output.replace(/[\u2013\u2014]/g, '-') : '',
  };
}

const root = fileURLToPath(new URL('../', import.meta.url));
const BODY_LIMIT = 512 * 1024 * 1024;
const CACHE_BUFFER_LIMIT = 16 * 1024 * 1024;
const MAX_TEXT_DELIVERY_LENGTH = 2_000_000;
const publicFiles = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/receiver.js', ['web/receiver.js', 'text/javascript; charset=utf-8']],
  ['/THIRD-PARTY.txt', ['web/THIRD-PARTY.txt', 'text/plain; charset=utf-8']],
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
]);

async function bodyJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new ProviderError('JSON_REQUIRED', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new ProviderError('REQUEST_TOO_LARGE', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ProviderError('INVALID_JSON', 400); }
}

function reply(response, status, data) {
  if (response.destroyed) return;
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  response.end(JSON.stringify(data));
}

export function createServer({ token, registry = null, process = processRecording, rewrite = rewriteText,
  devices = createDeviceStore(), remote = {}, dataDirectory = '', workspace = null, cloud = null,
  auth = null, providerKeys = null, cloudUrl = '', providerEnv = globalThis.process.env, providerFetcher = fetch,
  liveWebSocket = globalThis.WebSocket } = {}) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('A pairing token of at least 32 characters is required');
  const expected = Buffer.from(`Bearer ${token}`);
  const hasCustomRegistry = Boolean(registry);
  const keyStore = providerKeys || createProviderKeyStore({ dataDirectory, env: providerEnv });
  let accountManager;
  let activeRegistry = registry;
  let allowHostedFallback = true;

  function providerAccountScope(account) {
    return JSON.stringify([Boolean(account?.signedIn), account?.sub || '', Boolean(account?.isOwner)]);
  }

  function isCurrentProviderScope({ localRegistry, accountScope }) {
    return localRegistry === activeRegistry && accountScope === providerAccountScope(accountManager.getAccount());
  }

  function requireProviderScope(scope) {
    if (!isCurrentProviderScope(scope)) throw new ProviderError('PROVIDER_SELECTION_CHANGED', 409);
  }

  function reloadProviders() {
    if (hasCustomRegistry && activeRegistry) return activeRegistry;
    const account = accountManager.getAccount();
    const { env, allowHosted } = keyStore.getProviderConfig(account, providerEnv);
    allowHostedFallback = allowHosted;
    const accountScope = providerAccountScope(account);
    const localRegistry = createProviders(env, providerFetcher, () => requireProviderScope({ localRegistry, accountScope }));
    activeRegistry = localRegistry;
    return activeRegistry;
  }
  accountManager = auth || createAccountManager({
    dataDirectory,
    env: providerEnv,
    fetcher: providerFetcher,
    onChange: () => { reloadProviders(); },
  });
  if (!activeRegistry) reloadProviders();

  const cloudLink = createCloudLink({
    cloudUrl,
    dataDirectory,
    fetcher: providerFetcher,
    onAccountSync: async (acc) => {
      await accountManager.applyVerifiedAccount(acc);
      reloadProviders();
    },
  });

  if (!hasCustomRegistry && cloudLink.isSignedInDesktop()) {
    const initialCloudAcc = cloudLink.getStatus().account;
    if (initialCloudAcc?.signedIn && !accountManager.getAccount().signedIn) {
      void accountManager.applyVerifiedAccount(initialCloudAcc).catch(() => {});
    }
  }

  function canUseHostedFallback() {
    return allowHostedFallback && !hasCustomRegistry && cloudLink.getHostedProcessingConsent().enabled;
  }

  function captureProcessingScope() {
    return {
      localRegistry: activeRegistry,
      accountScope: providerAccountScope(accountManager.getAccount()),
      hostedScope: allowHostedFallback && !hasCustomRegistry ? cloudLink.captureHostedProcessingScope() : null,
    };
  }

  function getEffectiveProvidersView() {
    const cloudCaps = canUseHostedFallback()
      ? cloudLink.getCloudCapabilities()
      : { available: false, providers: [] };
    const cloudById = new Map((cloudCaps.providers || []).map((p) => [p.id, p]));
    return activeRegistry.adapters.map(({ id, label, model, configured }) => {
      const cloudP = cloudById.get(id);
      const effectiveConfigured = Boolean(configured || (cloudCaps.available && (cloudP ? cloudP.configured : true)));
      return { id, label, model: model || cloudP?.model || '', configured: effectiveConfigured };
    });
  }

  function getEffectiveJudgeView() {
    const localJudge = activeRegistry.judge || { provider: 'sol', model: '', configured: false };
    if (localJudge.configured || !canUseHostedFallback()) {
      return {
        provider: localJudge.provider,
        route: localJudge.route || 'openai',
        model: localJudge.model,
        reasoningEffort: localJudge.reasoningEffort || 'medium',
        translateEffort: localJudge.translateEffort || 'low',
        serviceTier: localJudge.serviceTier || 'ultrafast',
        configured: Boolean(localJudge.configured),
      };
    }
    const cloudCaps = cloudLink.getCloudCapabilities();
    if (cloudCaps.judge?.configured) {
      return {
        provider: cloudCaps.judge.provider,
        route: cloudCaps.judge.route || 'openai',
        model: cloudCaps.judge.model,
        reasoningEffort: cloudCaps.judge.reasoningEffort || 'medium',
        translateEffort: cloudCaps.judge.translateEffort || 'low',
        serviceTier: cloudCaps.judge.serviceTier || 'ultrafast',
        configured: true,
      };
    }
    return { provider: localJudge.provider, model: localJudge.model, configured: Boolean(cloudCaps.available) };
  }

  function shouldRouteTranscribeToCloud(input, { hostedScope, localRegistry }) {
    if (!hostedScope || !canUseHostedFallback()) return false;
    const requestedIds = Array.isArray(input.providers) ? input.providers : [];
    if (requestedIds.length > 0) {
      const matched = localRegistry.adapters.filter((a) => requestedIds.includes(a.id));
      return matched.length === 0 || matched.some((a) => !a.configured);
    }
    return !localRegistry.adapters.some((a) => a.configured);
  }

  function selectRecordingTranslation(input, engine) {
    if (engine === undefined || engine === '') return;
    if (engine !== 'qwen-mt-flash' || input.mode !== 'translate' || !['zh', 'he'].includes(input.targetLanguage)) {
      throw new ProviderError('INVALID_TRANSLATION_ENGINE', 400);
    }
    if (input.deliverToDesktop) throw new ProviderError('REVIEW_REQUIRED', 400);
    input.translationEngine = engine;
    input.fingerprint += ':' + engine;
  }

  // A user-selected MT engine translates the transcript once, including on
  // full-file recovery. Do not send audio, selection or dictionary to MT.
  async function translateRecording(input, opts, scope) {
    const speech = await executeTranscribe({
      ...input, mode: 'dictation', translationEngine: '', presetId: '', presetPrompt: '',
    }, opts);
    requireProviderScope(scope);
    if (speech.emptyAfterVoiceCommandStrip) return { ...speech, mode: 'translate' };
    const original = speech.transcript || speech.output || '';
    try {
      const params = validateRewrite({
        requestId: input.requestId, text: original, language: input.language, targetLanguage: input.targetLanguage,
        mode: 'translate', translationEngine: input.translationEngine,
      });
      const translated = await rewriteText(params, scope.localRegistry, { timeoutMs: 16000 });
      requireProviderScope(scope);
      return { ...speech, mode: 'translate', transcript: original, output: translated.output,
        transformed: true, judge: translated.judge, latencyMs: (speech.latencyMs || 0) + translated.latencyMs };
    } catch (error) {
      requireProviderScope(scope);
      if (['PROVIDER_SELECTION_CHANGED', 'HOSTED_PROCESSING_CONSENT_REQUIRED'].includes(error?.code)) throw error;
      return { ...speech, mode: 'translate', transcript: original, output: original, transformed: false,
        judge: null, needsReview: true, warnings: [...(speech.warnings || []), 'REWRITE_FAILED'] };
    }
  }

  async function executeTranscribe(input, opts = {}) {
    requireProviderScope(opts);
    if (input.translationEngine) return translateRecording(input, opts, opts);
    if (shouldRouteTranscribeToCloud(input, opts)) {
      return cloudLink.transcribeViaCloud(input, opts);
    }
    let localRes;
    try {
      localRes = await process(input, opts.localRegistry, opts);
    } catch (error) {
      requireProviderScope(opts);
      throw error;
    }
    if (!isCurrentProviderScope(opts)) return localRes;
    if ((input.mode !== 'dictation' || Boolean(input.presetPrompt))
      && !opts.localRegistry.judge?.configured
      && opts.hostedScope && canUseHostedFallback()
      && (localRes.transcript || localRes.output)) {
      try {
        const rewritten = await cloudLink.rewriteViaCloud({
          requestId: `${String(input.requestId || 'desk').slice(0, 62)}-rw`,
          text: localRes.transcript || localRes.output,
          mode: input.mode === 'dictation' ? 'polish' : input.mode,
          language: input.language,
          targetLanguage: input.targetLanguage,
          context: input.context || '',
          presetId: input.presetId || '',
          presetPrompt: input.presetPrompt || '',
          appContext: input.appContext || null,
          dictionaryTerms: input.dictionaryTerms || [],
        }, opts);
        localRes.output = rewritten.output;
        localRes.uncertainties = rewritten.uncertainties || [];
        localRes.corrections = rewritten.corrections || [];
        localRes.judge = rewritten.judge || null;
        localRes.transformed = true;
        localRes.warnings = (localRes.warnings || []).filter((w) => w !== 'JUDGE_NOT_CONFIGURED');
      } catch {
        // Preserve local ASR transcript cleanly if cloud rewrite fails
      }
    }
    return localRes;
  }

  async function executeRewrite(input, opts = {}) {
    requireProviderScope(opts);
    if (input.translationEngine && opts.desktopRequest) return rewriteText(input, opts.localRegistry, opts);
    const available = input.translationEngine === 'qwen-mt-flash'
      ? opts.localRegistry.translateQwen : opts.localRegistry.judge?.configured;
    if (!available && opts.hostedScope && canUseHostedFallback()) {
      return cloudLink.rewriteViaCloud(input, opts);
    }
    try {
      return await rewrite(input, opts.localRegistry, opts);
    } catch (error) {
      requireProviderScope(opts);
      throw error;
    }
  }

  const operations = new Map();
  const pendingHistoryRetries = new Set();
  const recordingBuffers = new Map();
  const recordingsDir = dataDirectory ? path.join(dataDirectory, 'recordings') : '';
  const historyFile = dataDirectory ? path.join(dataDirectory, 'desktop-history.json') : '';
  const history = [];
  const store = workspace || createWorkspaceStore({ dataDirectory });
  const cloudSync = cloud || createCloudSync({
    dataDirectory,
    env: providerEnv,
    fetcher: providerFetcher,
    getAccount: () => accountManager.getAccount(),
  });
  function sortAndTrimHistory() {
    const ts = item => {
      const t = Date.parse(item?.createdAt || '');
      return Number.isFinite(t) ? t : 0;
    };
    history.sort((a, b) => ts(a) - ts(b));
    while (history.length > 100) history.shift();
  }
  if (recordingsDir) {
    mkdirSync(recordingsDir, { recursive: true });
    if (existsSync(historyFile)) {
      try {
        const saved = JSON.parse(readFileSync(historyFile, 'utf8'));
        if (Array.isArray(saved)) {
          for (const row of saved) {
            if (row && typeof row === 'object') history.push(sanitizeHistoryItem(row));
          }
          sortAndTrimHistory();
        }
      } catch { /* Corrupted history JSON is ignored safely. */ }
    }
  }
  function syncDiskHistory() {
    if (!historyFile || !existsSync(historyFile)) return;
    try {
      const saved = JSON.parse(readFileSync(historyFile, 'utf8'));
      if (!Array.isArray(saved)) return;
      for (const row of saved) {
        if (!row || typeof row !== 'object') continue;
        const rowId = row.requestId || row.id;
        if (!rowId) continue;
        if (!history.some(entry => entry.requestId === rowId || entry.id === rowId)) {
          history.push(sanitizeHistoryItem(row));
        }
      }
      sortAndTrimHistory();
    } catch { /* Ignore transient read races cleanly. */ }
  }
  function persistHistory() {
    if (!historyFile) return;
    try { writeFileSync(historyFile, JSON.stringify(history.slice(-100), null, 2)); } catch { }
  }
  function upsertHistory(item) {
    syncDiskHistory();
    const clean = sanitizeHistoryItem(item);
    const existingIndex = history.findIndex(entry => entry.requestId === clean.requestId || entry.id === clean.id);
    if (existingIndex >= 0) history[existingIndex] = clean;
    else history.push(clean);
    sortAndTrimHistory();
    persistHistory();
    return clean;
  }
  function makeFailedHistoryEntry({ id, body = {}, mode = 'dictation', language = 'he', targetLanguage = 'en', providers = [], audioFile = '', mimeType = 'audio/wav', errorCode = 'PROCESSING_FAILED', providerErrors = [] }) {
    return {
      id,
      requestId: id,
      mode,
      language,
      targetLanguage,
      providers,
      transcript: '',
      output: '',
      uncertainties: [],
      corrections: [],
      warnings: [],
      candidates: providerErrors,
      providerErrors,
      needsReview: false,
      transformed: false,
      judge: null,
      latencyMs: 0,
      createdAt: new Date().toISOString(),
      audioFile,
      mimeType,
      hasAudio: true,
      status: 'failed',
      error: errorCode,
      source: typeof body.source === 'string' ? body.source : (body._defaultSource || 'desktop'),
      durationSec: Number(body.durationSec || 0),
      appContext: body.appContext || null,
      presetId: typeof body.presetId === 'string' ? body.presetId : '',
      stripWakePhrase: body.stripWakePhrase === true,
      stripStopPhrase: body.stripStopPhrase === true,
      wakePhrase: typeof body.wakePhrase === 'string' ? body.wakePhrase : '',
      stopPhrase: typeof body.stopPhrase === 'string' ? body.stopPhrase : '',
      sequence: 0,
    };
  }
  function saveAudioRecording(id, mimeType, buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return '';
    const ext = MIME_TO_EXT[mimeType] || 'webm';
    const filename = `${id}.${ext}`;
    if (buffer.length <= CACHE_BUFFER_LIMIT) {
      recordingBuffers.set(id, { buffer, mimeType, filename });
    }
    if (recordingsDir) {
      try { writeFileSync(path.join(recordingsDir, filename), buffer); } catch { }
    }
    return filename;
  }
  function deleteAudioRecording(id, preferredFile = '') {
    recordingBuffers.delete(id);
    if (!recordingsDir) return;
    const candidates = new Set();
    if (preferredFile && !preferredFile.includes('..') && !path.isAbsolute(preferredFile)) {
      candidates.add(path.join(recordingsDir, path.basename(preferredFile)));
    }
    for (const ext of Object.values(MIME_TO_EXT)) {
      candidates.add(path.join(recordingsDir, `${id}.${ext}`));
    }
    for (const candidate of candidates) {
      try { if (existsSync(candidate)) unlinkSync(candidate); } catch { }
    }
  }
  function loadAudioRecording(id, preferredFile = '', preferredMime = '') {
    const cached = recordingBuffers.get(id);
    if (cached) {
      const diskPath = recordingsDir ? path.join(recordingsDir, cached.filename) : '';
      return {
        buffer: cached.buffer,
        filePath: diskPath && existsSync(diskPath) ? diskPath : '',
        size: cached.buffer.length,
        mimeType: cached.mimeType || preferredMime || 'audio/wav',
        filename: cached.filename,
      };
    }
    if (!recordingsDir) return null;
    if (preferredFile && !preferredFile.includes('..') && !path.isAbsolute(preferredFile)) {
      const candidate = path.join(recordingsDir, path.basename(preferredFile));
      if (existsSync(candidate)) {
        const stats = statSync(candidate);
        const ext = path.extname(candidate).replace(/^\./, '').toLowerCase();
        return {
          buffer: stats.size <= CACHE_BUFFER_LIMIT ? readFileSync(candidate) : null,
          filePath: candidate,
          size: stats.size,
          mimeType: preferredMime || EXT_TO_MIME[ext] || 'audio/wav',
          filename: path.basename(candidate),
        };
      }
    }
    for (const [ext, mime] of Object.entries(EXT_TO_MIME)) {
      const candidate = path.join(recordingsDir, `${id}.${ext}`);
      if (existsSync(candidate)) {
        const stats = statSync(candidate);
        return {
          buffer: stats.size <= CACHE_BUFFER_LIMIT ? readFileSync(candidate) : null,
          filePath: candidate,
          size: stats.size,
          mimeType: preferredMime || mime,
          filename: `${id}.${ext}`,
        };
      }
    }
    return null;
  }
  function enrichInput(input) {
    const terms = store.getVocabularyTerms();
    if (terms.length && !input.dictionaryTerms?.length) input.dictionaryTerms = terms;
    if (input.presetId && !input.presetPrompt && (input.mode !== 'dictation' || input.presetId !== 'polish-default')) {
      const preset = store.findPreset(input.presetId);
      if (preset) input.presetPrompt = preset.prompt;
    }
    return input;
  }
  function buildDictationAudioPayload(body, isAdmin, prefix, registry) {
    const rawPayload = {
      requestId: body.requestId || `${prefix}-${Date.now()}`,
      mimeType: body.mimeType || 'audio/wav',
      mode: 'dictation',
      language: body.language || 'he',
      providers: Array.isArray(body.providers) ? body.providers : [],
    };
    if (body.audioBase64) {
      rawPayload.audioBase64 = body.audioBase64;
    } else if (isAdmin && typeof body.audioFile === 'string' && body.audioFile.trim()) {
      const loaded = loadAudioRecording(body.requestId || '', body.audioFile.trim(), body.mimeType || 'audio/wav');
      if (!loaded) throw new ProviderError('RECORDING_NOT_FOUND', 404);
      if (loaded.filePath) rawPayload.audioFilePath = loaded.filePath;
      else rawPayload.audioBuffer = loaded.buffer;
      rawPayload.mimeType = loaded.mimeType;
    }
    return enrichInput(validateInput(rawPayload, registry.adapters.map(item => item.id)));
  }
  function finalizeTranscriptResult(item, durationSec = 0) {
    if (typeof item.transcript === 'string') item.transcript = store.applyDictionaryAndSnippets(item.transcript);
    if (typeof item.output === 'string') item.output = store.applyDictionaryAndSnippets(item.output);
    store.recordDictationStat({
      text: item.output || item.transcript || '',
      durationSec,
      appName: item.appContext?.appName || (item.source === 'phone' ? 'Phone' : 'Desktop'),
      createdAt: item.createdAt,
    });
    return item;
  }
  function automaticSyncScope() {
    return cloudSync.captureSyncScope?.({ automatic: true }) ?? null;
  }

  function scheduleCloudSync(item, scope) {
    if (!scope) return;
    if (!item || /^phone(?:$|[-_])/i.test(item.source || '') || item.status === 'failed' || item.cloudId) return;
    const text = (item.output || item.transcript || '').trim();
    if (!text) return;
    const model = item.candidates?.[0]?.model || (Array.isArray(item.providers) ? item.providers.join('+') : 'typebridge');
    cloudSync.pushTranscript({
      text,
      language: item.language || 'he',
      model,
      source: 'typebridge-desktop',
      capturedAt: item.createdAt,
    }, scope).then(cloudRow => {
      if (cloudRow?.id || cloudRow?._id) {
        item.cloudId = cloudRow.id || cloudRow._id;
        item.cloudSyncedAt = cloudRow.created_at || new Date().toISOString();
        persistHistory();
      }
    }).catch(() => { /* Background cloud sync keeps local history intact on offline/network errors. */ });
  }
  const desktop = createDesktopBridge();
  const liveManager = createLiveStreamManager({
    getApiKey: () => {
      const account = accountManager.getAccount();
      return keyStore.getMergedEnv(account, providerEnv).ELEVENLABS_API_KEY || '';
    },
    WebSocketImpl: liveWebSocket,
    defaultModel: providerEnv.ELEVENLABS_LIVE_MODEL || 'scribe_v3_live',
  });
  const pendingCloudJobs = [];
  // Fast-paste jobs arrive over the direct relay tunnel and are handed to the desktop long-poll immediately.
  const fastJobs = [];
  const fastWaiters = new Map();
  const recentFastResults = new Map();
  const duplicateCloudIds = new Set();
  const pollWakers = new Set();
  let receiverLastPollAt = 0;
  let receiverPaused = false;
  let updateCache = { at: 0, data: null };
  function wakePollers() {
    for (const wake of [...pollWakers]) wake();
  }
  function waitForWake(ms) {
    return new Promise(resolve => {
      let timer;
      const done = () => { clearTimeout(timer); pollWakers.delete(done); resolve(); };
      timer = setTimeout(done, Math.max(0, ms));
      pollWakers.add(done);
    });
  }
  function rememberFastResult(id, result) {
    recentFastResults.set(id, { state: result.state, reason: result.reason || '', at: Date.now() });
    const cutoff = Date.now() - 10 * 60_000;
    for (const [key, value] of recentFastResults) {
      if (value.at < cutoff || recentFastResults.size > 300) recentFastResults.delete(key);
      else break;
    }
  }
  function cloudAckState(state) {
    return ['inserted', 'blocked', 'uncertain'].includes(state) ? state : 'uncertain';
  }
  function settleFastJob(id, state, reason = '') {
    const result = { state, reason };
    rememberFastResult(id, result);
    if (duplicateCloudIds.delete(id)) {
      void cloudLink.ack({ id, state: cloudAckState(state), reason }).catch(() => {});
    }
    const waiter = fastWaiters.get(id);
    if (!waiter) return false;
    fastWaiters.delete(id);
    clearTimeout(waiter.timer);
    for (const resolve of waiter.resolvers) resolve(result);
    return true;
  }
  const originalDesktopEnqueue = desktop.enqueue;
  desktop.enqueue = (...args) => {
    const result = originalDesktopEnqueue(...args);
    wakePollers();
    return result;
  };
  cloudLink.setFastDeliveryHandler(async ({ id, text, senderName }) => {
    const previous = recentFastResults.get(id);
    if (previous) return { state: previous.state, reason: previous.reason };
    const pending = fastWaiters.get(id);
    if (pending) return new Promise(resolve => pending.resolvers.push(resolve));
    if (!receiverLastPollAt || Date.now() - receiverLastPollAt > 15000) return { state: 'blocked', reason: 'DESKTOP_RECEIVER_OFFLINE' };
    if (receiverPaused) return { state: 'blocked', reason: 'RECEIVER_PAUSED' };
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        const index = fastJobs.findIndex(job => job.id === id);
        if (index >= 0) fastJobs.splice(index, 1);
        settleFastJob(id, index >= 0 ? 'blocked' : 'uncertain', index >= 0 ? 'DESKTOP_RECEIVER_TIMEOUT' : 'DESKTOP_ACK_TIMEOUT');
      }, 15000);
      fastWaiters.set(id, { resolvers: [resolve], timer });
      fastJobs.push({ id, text, senderName: senderName || '', fast: true });
      wakePollers();
    });
  });
  let sequence = 0;
  let active = 0;
  const mcpChallenges = new WeakMap();
  async function mcpResult(rpc) {
    syncDiskHistory();
    return await handleMcpRequest(rpc, { workspace: store, cloud: cloudSync, dataDirectory, getHistory: () => history }) || { ok: true };
  }
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/api/mcp/identity' && request.method === 'GET') {
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
        const challenge = url.searchParams.get('challenge') || '';
        if (!local || request.headers['x-typebridge-remote'] === '1' || !/^[0-9a-f]{64}$/.test(challenge)) {
          throw new ProviderError('INVALID_MCP_IDENTITY_REQUEST', 403);
        }
        mcpChallenges.set(request.socket, challenge);
        reply(response, 200, { proof: mcpSignature(token, 'receiver', challenge, request.socket.localPort, request.socket.remotePort) });
        return;
      }
      // This credential authorizes one MCP message on the same loopback connection that obtained the challenge.
      if (url.pathname === '/api/mcp' && request.method === 'POST' && request.headers['x-typebridge-mcp-signature'] !== undefined) {
        const socket = request.socket;
        const challenge = mcpChallenges.get(socket);
        mcpChallenges.delete(socket);
        const signature = request.headers['x-typebridge-mcp-signature'];
        if (!challenge || request.headers['x-typebridge-remote'] === '1' || typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) {
          throw new ProviderError('UNAUTHORIZED', 401);
        }
        const rpc = await bodyJson(request);
        const sign = (purpose, message) => mcpSignature(token, purpose, challenge, socket.localPort, socket.remotePort, message);
        if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign('request', rpc), 'hex'))) {
          throw new ProviderError('UNAUTHORIZED', 401);
        }
        const result = await mcpResult(rpc);
        response.setHeader('x-typebridge-mcp-signature', sign('response', result));
        reply(response, 200, result);
        return;
      }
      if (publicFiles.has(url.pathname) && request.method === 'GET') {
        const [file, type] = publicFiles.get(url.pathname);
        const content = await readFile(path.join(root, file));
        response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store',
          'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
        response.end(content);
        return;
      }
      if (url.pathname === '/api/pair' && request.method === 'POST') {
        reply(response, 200, devices.pair(await bodyJson(request)));
        return;
      }
      if (url.pathname === '/api/auth/google/callback' && request.method === 'GET') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        try {
          const account = await accountManager.completeGoogleCallback({
            state: url.searchParams.get('state') || '',
            ticket: url.searchParams.get('ticket') || '',
            error: url.searchParams.get('error') || '',
          });
          sendOAuthHtml(response, 200, {
            ok: true,
            title: 'Connected to TypeBridge',
            message: `Signed in with Google as ${account.email}. You can close this tab and return to TypeBridge.`,
          });
        } catch (err) {
          sendOAuthHtml(response, 400, {
            ok: false,
            title: 'Google Sign-In Failed',
            message: `Could not complete sign-in (${err?.message || 'unknown error'}). Return to TypeBridge and try again.`,
          });
        }
        return;
      }
      if (url.pathname === '/api/auth/cloud/callback' && request.method === 'GET') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        try {
          const account = await cloudLink.completeGoogleCallback({
            state: url.searchParams.get('state') || '',
            error: url.searchParams.get('error') || '',
          });
          sendOAuthHtml(response, 200, {
            ok: true,
            title: 'Connected to TypeBridge Cloud',
            message: `Signed in with Google as ${account.email}. All your TypeBridge devices are now linked in the cloud.`,
          });
        } catch (err) {
          sendOAuthHtml(response, 400, {
            ok: false,
            title: 'Google Cloud Sign-In Failed',
            message: `Could not complete sign-in (${err?.message || 'unknown error'}). Return to TypeBridge and try again.`,
          });
        }
        return;
      }
      if (url.pathname === '/api/auth/convex/callback' && request.method === 'GET') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        try {
          const cloudStatus = await cloudSync.completeConvexOAuthCallback({
            state: url.searchParams.get('state') || '',
            ticket: url.searchParams.get('ticket') || '',
            error: url.searchParams.get('error') || '',
          });
          sendOAuthHtml(response, 200, {
            ok: true,
            title: 'Convex Connected',
            message: `Connected deployment ${cloudStatus.convexUrl}. Return to TypeBridge.`,
          });
        } catch (err) {
          sendOAuthHtml(response, 400, {
            ok: false,
            title: 'Convex Connection Failed',
            message: `Could not connect Convex (${err?.message || 'unknown error'}). Return to TypeBridge and try again.`,
          });
        }
        return;
      }
      const supplied = Buffer.from(request.headers.authorization || '');
      const isAdmin = request.headers['x-typebridge-remote'] !== '1' && supplied.length === expected.length && timingSafeEqual(supplied, expected);
      const owner = isAdmin ? 'local' : devices.authorize((request.headers.authorization || '').replace(/^Bearer /, ''));
      if (!owner) throw new ProviderError('UNAUTHORIZED', 401);
      const adminOnlyPrefixes = ['/api/admin/', '/api/account', '/api/auth/', '/api/providers/', '/api/dictionary', '/api/snippets', '/api/presets', '/api/notes', '/api/meetings', '/api/stats', '/api/cloud', '/api/lens', '/api/mcp', '/api/live/', '/api/update/'];
      const adminOnlyExact = ['/api/providers', '/api/desktop/poll', '/api/desktop/ack', '/api/results', '/api/history', '/api/history/audio', '/api/history/retranscribe'];
      if (!isAdmin && (adminOnlyPrefixes.some(p => url.pathname.startsWith(p)) || adminOnlyExact.includes(url.pathname))) throw new ProviderError('FORBIDDEN', 403);
      const localPort = () => {
        const addr = server.address();
        return (addr && typeof addr === 'object' ? addr.port : 0) || Number(globalThis.process.env.TYPEBRIDGE_PORT || 4318);
      };
      if (url.pathname === '/api/admin/devices' && request.method === 'GET') {
        reply(response, 200, { devices: devices.list(), remote: { connected: Boolean(remote.connected), relay: remote.relay } }); return;
      }
      if (url.pathname === '/api/update/status' && request.method === 'GET') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        const force = url.searchParams.get('force') === '1';
        if (force || !updateCache.data || Date.now() - updateCache.at > 30 * 60_000) {
          try {
            updateCache = { at: Date.now(), data: await fetchLatestRelease({ fetcher: providerFetcher }) };
          } catch (err) {
            if (!updateCache.data) {
              reply(response, 200, { current: APP_VERSION, latest: '', available: false, error: err?.code || 'UPDATE_CHECK_FAILED' });
              return;
            }
          }
        }
        reply(response, 200, updateCache.data);
        return;
      }
      if (url.pathname === '/api/admin/invite' && request.method === 'POST') {
        if (!remote.identity || !remote.connected) throw new ProviderError('RELAY_NOT_CONNECTED', 503);
        const { ttl = 'permanent' } = await bodyJson(request);
        if (!['3h', '24h', 'permanent'].includes(ttl)) throw new ProviderError('INVALID_TTL', 400);
        reply(response, 200, { v: 1, relay: remote.relay, room: remote.identity.room, publicKey: remote.identity.publicKey, ...devices.invite(ttl) }); return;
      }
      if (url.pathname === '/api/admin/revoke' && request.method === 'POST') {
        const id = (await bodyJson(request)).id;
        const result = devices.revoke(id);
        desktop.cancelOwner(id);
        reply(response, 200, result); return;
      }
      if (url.pathname === '/api/status' && request.method === 'GET') {
        if (!isAdmin) {
          const { id, name, connected } = desktop.status();
          const providers = getEffectiveProvidersView().map(({ id, configured }) => ({ id, configured }));
          reply(response, 200, { desktop: { id, name, connected }, providers });
          return;
        }
        syncDiskHistory();
        const currentAccount = accountManager.getAccount();
        reply(response, 200, {
          name: 'TypeBridge', version: APP_VERSION,
          providers: getEffectiveProvidersView(),
          judge: getEffectiveJudgeView(),
          desktop: desktop.status(),
          account: currentAccount,
          providerKeys: keyStore.getKeyStatus(currentAccount, providerEnv),
          cloud: cloudSync.getStatus(),
          cloudLink: cloudLink.getStatus(),
          stats: store.getStats(history),
        });
        return;
      }
      if (url.pathname === '/api/account' && request.method === 'GET') {
        const currentAccount = accountManager.getAccount();
        reply(response, 200, {
          account: currentAccount,
          providerKeys: keyStore.getKeyStatus(currentAccount, providerEnv),
          cloud: cloudSync.getStatus(),
          cloudLink: cloudLink.getStatus(),
        });
        return;
      }
      if (url.pathname === '/api/account/logout' && request.method === 'POST') {
        const [account] = await Promise.all([
          accountManager.signOut(),
          cloudLink.isEnabled() ? cloudLink.logout() : null,
        ]);
        reloadProviders();
        reply(response, 200, {
          account,
          providerKeys: keyStore.getKeyStatus(account, providerEnv),
          providers: activeRegistry.adapters.map(({ id, label, model, configured }) => ({ id, label, model, configured })),
          judge: { provider: activeRegistry.judge.provider, model: activeRegistry.judge.model, configured: activeRegistry.judge.configured },
          cloud: cloudSync.getStatus(),
          cloudLink: cloudLink.getStatus(),
        });
        return;
      }
      if (url.pathname === '/api/auth/google/start' && request.method === 'POST') {
        const body = await bodyJson(request);
        if (cloudLink.isEnabled()) {
          reply(response, 200, cloudLink.startGoogleSignIn({ loopbackPort: Number(body.port || localPort()) }));
          return;
        }
        reply(response, 200, accountManager.startGoogleSignIn({
          port: body.port || localPort(),
          relayUrl: remote?.relay || '',
        }));
        return;
      }
      if (url.pathname === '/api/providers/hosted-processing') {
        if (request.method === 'GET') {
          reply(response, 200, cloudLink.getHostedProcessingConsent());
          return;
        }
        if (request.method === 'POST') {
          const { enabled } = await bodyJson(request);
          if (typeof enabled !== 'boolean') throw new ProviderError('INVALID_REQUEST', 400);
          reply(response, 200, cloudLink.setHostedProcessingAllowed(enabled));
          return;
        }
        throw new ProviderError('METHOD_NOT_ALLOWED', 405);
      }
      if ((url.pathname === '/api/providers/keys' || url.pathname === '/api/providers') && request.method === 'GET') {
        const currentAccount = accountManager.getAccount();
        reply(response, 200, {
          providerKeys: keyStore.getKeyStatus(currentAccount, providerEnv),
          providers: activeRegistry.adapters.map(({ id, label, model, configured }) => ({ id, label, model, configured })),
          judge: getEffectiveJudgeView(),
        });
        return;
      }
      if ((url.pathname === '/api/providers/keys' || url.pathname === '/api/providers') && request.method === 'POST') {
        const body = await bodyJson(request);
        const currentAccount = accountManager.getAccount();
        keyStore.saveKeys(currentAccount, body, providerEnv);
        if (!hasCustomRegistry) reloadProviders();
        reply(response, 200, {
          providerKeys: keyStore.getKeyStatus(currentAccount, providerEnv),
          providers: activeRegistry.adapters.map(({ id, label, model, configured }) => ({ id, label, model, configured })),
          judge: getEffectiveJudgeView(),
        });
        return;
      }
      // ---- Workspace & Cloud Endpoints ----
      if (url.pathname === '/api/dictionary' && request.method === 'GET') {
        reply(response, 200, { items: store.listDictionary() }); return;
      }
      if (url.pathname === '/api/dictionary' && request.method === 'POST') {
        const item = store.upsertDictionaryItem(await bodyJson(request));
        reply(response, 200, { item, items: store.listDictionary() }); return;
      }
      if (url.pathname === '/api/dictionary' && request.method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const res = store.deleteDictionaryItem(id);
        reply(response, 200, { ...res, items: store.listDictionary() }); return;
      }
      if (url.pathname === '/api/dictionary/learn-edit' && request.method === 'POST') {
        const body = await bodyJson(request);
        const account = accountManager.getAccount();
        const corrections = account.signedIn && account.isOwner && account.sub && account.sub === body?.ownerSubject
          ? await cloudLink.learnFromEdit(body?.originalText, body?.editedText)
          : [];
        const currentAccount = accountManager.getAccount();
        const learned = currentAccount.sub === account.sub && currentAccount.signedIn === account.signedIn
          ? store.saveLearnedCorrections(corrections)
          : [];
        reply(response, 200, { learned, items: store.listDictionary() }); return;
      }
      if (url.pathname === '/api/dictionary/import' && request.method === 'POST') {
        const body = await bodyJson(request);
        const res = store.importDictionary(body.csv ?? body.items ?? '');
        reply(response, 200, { ...res, items: store.listDictionary() }); return;
      }
      if (url.pathname === '/api/dictionary/export' && request.method === 'GET') {
        reply(response, 200, { csv: store.exportDictionary(), items: store.listDictionary() }); return;
      }
      if (url.pathname === '/api/snippets' && request.method === 'GET') {
        reply(response, 200, { items: store.listSnippets() }); return;
      }
      if (url.pathname === '/api/snippets' && request.method === 'POST') {
        const item = store.upsertSnippet(await bodyJson(request));
        reply(response, 200, { item, items: store.listSnippets() }); return;
      }
      if (url.pathname === '/api/snippets' && request.method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const res = store.deleteSnippet(id);
        reply(response, 200, { ...res, items: store.listSnippets() }); return;
      }
      if (url.pathname === '/api/presets' && request.method === 'GET') {
        reply(response, 200, { items: store.listPresets() }); return;
      }
      if (url.pathname === '/api/presets' && request.method === 'POST') {
        const item = store.upsertPreset(await bodyJson(request));
        reply(response, 200, { item, items: store.listPresets() }); return;
      }
      if (url.pathname === '/api/presets' && request.method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const res = store.deletePreset(id);
        reply(response, 200, { ...res, items: store.listPresets() }); return;
      }
      if (url.pathname === '/api/notes' && request.method === 'GET') {
        const q = url.searchParams.get('q') || '';
        reply(response, 200, { items: store.listNotes({ query: q }) }); return;
      }
      if (url.pathname === '/api/notes' && request.method === 'POST') {
        const scope = automaticSyncScope();
        const body = await bodyJson(request);
        const note = store.upsertNote(body);
        if (body.syncToCloud !== false && scope) {
          cloudSync.pushTranscript({ text: `${note.title}\n${note.content}`, language: 'he', model: 'typebridge-note', source: 'typebridge-note' }, scope)
            .then(cloudRow => {
              if (cloudRow?.id) store.upsertNote({ id: note.id, title: note.title, content: note.content, cloudId: cloudRow.id });
            }).catch(() => {});
        }
        reply(response, 200, { item: note, items: store.listNotes() }); return;
      }
      if (url.pathname === '/api/notes' && request.method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const res = store.deleteNote(id);
        reply(response, 200, { ...res, items: store.listNotes() }); return;
      }
      if (url.pathname === '/api/meetings' && request.method === 'GET') {
        reply(response, 200, { items: store.listMeetings() }); return;
      }
      if (url.pathname === '/api/meetings' && request.method === 'POST') {
        const item = store.upsertMeeting(await bodyJson(request));
        reply(response, 200, { item, items: store.listMeetings() }); return;
      }
      if (url.pathname === '/api/meetings/summarize' && request.method === 'POST') {
        const processingScope = captureProcessingScope();
        const summaryJudge = processingScope.localRegistry.judge;
        const scope = automaticSyncScope();
        const body = await bodyJson(request);
        let transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
        if (!transcript && (body.audioBase64 || (isAdmin && typeof body.audioFile === 'string' && body.audioFile.trim()))) {
          const input = buildDictationAudioPayload(body, isAdmin, 'meet', processingScope.localRegistry);
          const tr = await executeTranscribe(input, { ...processingScope, timeoutMs: 14400000, postTransform: store.applyDictionaryAndSnippets });
          transcript = tr.output || tr.transcript || '';
        }
        if (!transcript) throw new ProviderError('MEETING_TEXT_REQUIRED', 400);
        let summaryData = { summary: transcript.slice(0, 500), actionItems: [], decisions: [] };
        if (isCurrentProviderScope(processingScope) && summaryJudge?.configured && typeof summaryJudge.summarizeMeeting === 'function') {
          summaryData = await summaryJudge.summarizeMeeting({
            transcript,
            title: body.title || 'פגישה',
            language: body.language || 'he',
          }, AbortSignal.timeout(600000));
        } else if (isCurrentProviderScope(processingScope) && processingScope.hostedScope && canUseHostedFallback()) {
          try {
            const rw = await cloudLink.rewriteViaCloud({
              requestId: `meet-sum-${Date.now()}`,
              text: transcript.slice(0, 180000),
              mode: 'command',
              language: body.language || 'he',
              targetLanguage: body.language || 'he',
              presetPrompt: `Summarize this meeting ("${body.title || 'פגישה'}") concisely in language "${body.language || 'he'}", listing key points, decisions, and action items.`,
            }, processingScope);
            if (rw?.output) summaryData = { summary: rw.output, actionItems: [], decisions: [] };
          } catch { /* Keep transcript preview summary if cloud rewrite fails */ }
        }
        const meeting = store.upsertMeeting({
          id: body.id,
          title: body.title || 'פגישה מוקלטת',
          transcript,
          summary: summaryData.summary,
          actionItems: summaryData.actionItems || [],
          decisions: summaryData.decisions || [],
          durationSec: Number(body.durationSec || 0),
        });
        if (body.syncToCloud !== false && scope) {
          cloudSync.pushTranscript({
            text: `[Meeting: ${meeting.title}]\n${meeting.summary}\n\n${meeting.transcript}`.slice(0, 9500),
            language: body.language || 'he',
            model: summaryJudge?.model || 'typebridge-meeting',
            source: 'typebridge-meeting',
          }, scope).then(cloudRow => {
            if (cloudRow?.id) store.upsertMeeting({ id: meeting.id, cloudId: cloudRow.id });
          }).catch(() => {});
        }
        reply(response, 200, { item: meeting, items: store.listMeetings() }); return;
      }
      if (url.pathname === '/api/meetings' && request.method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        const res = store.deleteMeeting(id);
        reply(response, 200, { ...res, items: store.listMeetings() }); return;
      }
      if (url.pathname === '/api/stats' && request.method === 'GET') {
        syncDiskHistory();
        reply(response, 200, { stats: store.getStats(history), cloud: cloudSync.getStatus() }); return;
      }
      if (url.pathname === '/api/auth/convex/start' && request.method === 'POST') {
        const body = await bodyJson(request);
        const connect = await cloudSync.startConvexConnect({
          port: body.port || localPort(),
          relayUrl: body.relayUrl || remote?.relay || '',
        });
        reply(response, 200, { connect, cloud: cloudSync.getStatus() }); return;
      }
      if (url.pathname === '/api/cloud/status' && request.method === 'GET') {
        reply(response, 200, { cloud: cloudSync.getStatus() }); return;
      }
      if (url.pathname === '/api/cloud/convex/projects' && request.method === 'GET') {
        const projects = await cloudSync.listConvexProjects();
        reply(response, 200, { projects }); return;
      }
      if (url.pathname === '/api/cloud/convex/select' && request.method === 'POST') {
        const body = await bodyJson(request);
        const cloud = await cloudSync.selectConvexProject(body);
        reply(response, 200, { cloud }); return;
      }
      if (url.pathname === '/api/cloud/config' && request.method === 'POST') {
        const body = await bodyJson(request);
        reply(response, 200, { cloud: await cloudSync.configure(body) }); return;
      }
      if (url.pathname === '/api/cloud/test' && request.method === 'POST') {
        reply(response, 200, await cloudSync.testConnection()); return;
      }
      if (url.pathname === '/api/cloud/disconnect' && request.method === 'POST') {
        reply(response, 200, { cloud: cloudSync.disconnect() }); return;
      }
      if (url.pathname === '/api/cloud/sync' && request.method === 'POST') {
        syncDiskHistory();
        const result = await cloudSync.syncHistoryItems(history, () => persistHistory());
        reply(response, 200, { ...result, cloud: cloudSync.getStatus(), history: [...history].reverse() }); return;
      }
      if (url.pathname === '/api/cloud/transcripts' && request.method === 'GET') {
        const limit = Number(url.searchParams.get('limit') || 40);
        const items = cloudSync.isConfigured() ? await cloudSync.listTranscripts({ limit }) : [];
        reply(response, 200, { configured: cloudSync.isConfigured(), items }); return;
      }
      if (url.pathname === '/api/lens' && request.method === 'POST') {
        const processingScope = captureProcessingScope();
        const judge = processingScope.localRegistry.judge;
        const body = await bodyJson(request);
        let question = typeof body.question === 'string' ? body.question.trim() : '';
        if (!question && (body.audioBase64 || (isAdmin && typeof body.audioFile === 'string' && body.audioFile.trim()))) {
          const input = buildDictationAudioPayload(body, isAdmin, 'lens', processingScope.localRegistry);
          const tr = await executeTranscribe(input, { ...processingScope, postTransform: store.applyDictionaryAndSnippets });
          question = tr.output || tr.transcript || '';
        }
        if (!question) throw new ProviderError('LENS_QUESTION_REQUIRED', 400);
        if (!isCurrentProviderScope(processingScope)) {
          reply(response, 409, { error: 'PROVIDER_SELECTION_CHANGED', question }); return;
        }
        if (!judge?.configured || typeof judge.askScreen !== 'function') {
          throw new ProviderError('JUDGE_NOT_CONFIGURED', 503);
        }
        const lensResult = await judge.askScreen({
          question,
          windowTitle: body.windowTitle || '',
          appName: body.appName || '',
          screenText: body.screenText || '',
          imageBase64: body.imageBase64 || '',
          mimeType: body.imageMimeType || 'image/png',
          language: body.language || 'he',
        }, AbortSignal.timeout(30000));
        reply(response, 200, {
          question,
          title: (lensResult.title || body.windowTitle || 'תשובת מסך').replace(/[\u2013\u2014]/g, '-'),
          answer: (lensResult.answer || '').replace(/[\u2013\u2014]/g, '-'),
          appName: body.appName || '',
          windowTitle: body.windowTitle || '',
        });
        return;
      }
      if (url.pathname === '/api/mcp' && request.method === 'POST') {
        const rpc = await bodyJson(request);
        reply(response, 200, await mcpResult(rpc)); return;
      }
      if (url.pathname === '/api/desktop/poll' && request.method === 'POST') {
        let clientAborted = false;
        response.once('close', () => {
          if (!response.writableEnded) clientAborted = true;
        });
        const body = await bodyJson(request);
        // Optional long poll: hold up to waitMs and return the moment a paste job arrives.
        const waitMs = Math.min(Math.max(Number(body.waitMs) || 0, 0), 9000);
        const deadline = Date.now() + waitMs;
        let localPoll;
        let jobs;
        while (true) {
          localPoll = desktop.poll(body);
          receiverLastPollAt = Date.now();
          receiverPaused = body.paused === true;
          jobs = [...(localPoll.jobs || [])];
          if (receiverPaused) {
            for (const job of fastJobs.splice(0)) settleFastJob(job.id, 'blocked', 'RECEIVER_PAUSED');
          } else {
            if (fastJobs.length > 0) jobs.push(...fastJobs.splice(0));
            if (pendingCloudJobs.length > 0) jobs.push(...pendingCloudJobs.splice(0));
          }
          if (cloudLink.isEnabled()) {
            const cloudPoll = await cloudLink.poll({ paused: body.paused }).catch(() => ({ jobs: [] }));
            for (const job of Array.isArray(cloudPoll?.jobs) ? cloudPoll.jobs : []) {
              const jobId = String(job?.id || '');
              const fastResult = recentFastResults.get(jobId);
              if (fastResult) {
                // Already handled through the direct tunnel: confirm the queued copy without pasting twice.
                void cloudLink.ack({ id: jobId, state: cloudAckState(fastResult.state), reason: fastResult.reason || '' }).catch(() => {});
                continue;
              }
              if (fastWaiters.has(jobId)) {
                duplicateCloudIds.add(jobId);
                continue;
              }
              jobs.push(job);
            }
          }
          if (jobs.length > 0 || waitMs === 0 || Date.now() >= deadline || clientAborted || response.destroyed) break;
          await waitForWake(Math.min(900, deadline - Date.now()));
        }
        if (clientAborted || response.destroyed || response.writableEnded) {
          for (const job of jobs) {
            if (job?.fast) fastJobs.unshift(job);
            else if (job && cloudLink.isCloudDelivery(job.id)) pendingCloudJobs.push(job);
          }
          return;
        }
        reply(response, 200, { ...localPoll, jobs, longPoll: true });
        return;
      }
      if (url.pathname === '/api/desktop/ack' && request.method === 'POST') {
        const body = await bodyJson(request);
        const ackId = String(body?.id || '');
        if (fastWaiters.has(ackId) || recentFastResults.has(ackId)) {
          const state = cloudAckState(body.state);
          const reason = typeof body.reason === 'string' && /^[A-Z_0-9]{0,80}$/.test(body.reason) ? body.reason : '';
          if (!settleFastJob(ackId, state, reason)) rememberFastResult(ackId, { state, reason });
          reply(response, 200, { id: ackId, state, reason, fast: true });
          return;
        }
        if (cloudLink.isEnabled() && cloudLink.isCloudDelivery(body?.id)) {
          reply(response, 200, await cloudLink.ack(body));
          return;
        }
        reply(response, 200, desktop.acknowledge(body));
        return;
      }
      if (url.pathname === '/api/desktop/delivery' && request.method === 'GET') {
        reply(response, 200, desktop.delivery(url.searchParams.get('id'), isAdmin ? undefined : owner));
        return;
      }
      if (['/api/speech/ticket', '/api/speech/resolve'].includes(url.pathname) && request.method === 'POST') {
        const scope = captureProcessingScope();
        const body = await bodyJson(request);
        requireProviderScope(scope);
        const result = shouldRouteTranscribeToCloud({ providers: ['elevenlabs'] }, scope)
          ? await cloudLink.speechViaCloud(url.pathname, body, scope.hostedScope)
          : await mobileSpeech(url.pathname, body, scope.localRegistry);
        requireProviderScope(scope);
        reply(response, 200, result);
        return;
      }
      if (url.pathname === '/api/live/start' && request.method === 'POST') {
        const body = await bodyJson(request);
        const scope = captureProcessingScope();
        scope.hostedLive = shouldRouteTranscribeToCloud({ providers: ['elevenlabs'] }, scope);
        const ticket = scope.hostedLive
          ? (await cloudLink.speechViaCloud('/api/speech/ticket', {}, scope.hostedScope))?.token : '';
        if (scope.hostedLive && (typeof ticket !== 'string' || !ticket)) throw new ProviderError('LIVE_UNAVAILABLE', 503);
        const started = liveManager.startSession({
          syncScope: automaticSyncScope(),
          processingScope: scope, ticket,
          checkScope: () => {
            requireProviderScope(scope);
            if (scope.hostedLive) {
              const current = cloudLink.captureHostedProcessingScope();
              if (!current || current.scope !== scope.hostedScope.scope || current.revision !== scope.hostedScope.revision) {
                throw new ProviderError('HOSTED_PROCESSING_CONSENT_REQUIRED', 403);
              }
            }
          },
          language: typeof body.language === 'string' ? body.language : 'en',
          casualStyle: typeof body.casualStyle === 'string' ? body.casualStyle : 'casual',
          model: typeof body.model === 'string' ? body.model : '',
        });
        reply(response, 200, started);
        return;
      }
      if (url.pathname === '/api/live/chunk' && request.method === 'POST') {
        const body = await bodyJson(request);
        reply(response, 200, liveManager.pushChunk(String(body.sessionId || ''), {
          pcmBase64: typeof body.pcmBase64 === 'string' ? body.pcmBase64 : '',
        }));
        return;
      }
      if (url.pathname === '/api/live/cancel' && request.method === 'POST') {
        const body = await bodyJson(request);
        reply(response, 200, liveManager.cancelSession(String(body.sessionId || '')));
        return;
      }
      if (url.pathname === '/api/live/finish' && request.method === 'POST') {
        syncDiskHistory();
        const body = await bodyJson(request);
        const reqId = typeof body.requestId === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(body.requestId)
          ? body.requestId
          : `live-${Date.now()}`;
        const fin = await liveManager.finishSession(String(body.sessionId || ''), {
          tailPcmBase64: typeof body.tailPcmBase64 === 'string' ? body.tailPcmBase64 : '',
          waitMs: Number(body.waitMs || 1500),
        });
        const style = normalizeCasualStyle(body.casualStyle, 'casual');
        let rawTranscript = String(fin.rawText || '');
        if (!rawTranscript.trim()) {
          throw new ProviderError('EMPTY_TRANSCRIPT', 502);
        }
        const shouldStripVoice = Boolean(body.stripWakePhrase || body.stripStopPhrase);
        if (shouldStripVoice) {
          rawTranscript = stripVoiceCommands(rawTranscript, {
            stripWake: Boolean(body.stripWakePhrase),
            stripStop: Boolean(body.stripStopPhrase),
            wakePhrase: typeof body.wakePhrase === 'string' ? body.wakePhrase : '',
            stopPhrase: typeof body.stopPhrase === 'string' ? body.stopPhrase : '',
          });
          if (!rawTranscript.trim()) {
            const audioName = typeof body.audioFile === 'string' ? body.audioFile.trim() : '';
            deleteAudioRecording(reqId, audioName);
            reply(response, 200, {
              id: reqId,
              requestId: reqId,
              mode: 'dictation',
              language: typeof body.language === 'string' ? body.language : 'en',
              transcript: '',
              output: '',
              transformed: true,
              emptyAfterVoiceCommandStrip: true,
              status: 'empty_voice_command',
              live: true,
              latencyMs: fin.latencyMs,
            });
            return;
          }
        }
        const scope = fin.processingScope;
        requireProviderScope(scope);
        const mode = body.mode || 'dictation';
        if (!['dictation', 'translate', 'polish'].includes(mode)) throw new ProviderError('INVALID_MODE', 400);
        const language = typeof body.language === 'string' ? body.language : 'en';
        const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage : 'en';
        const presetId = mode === 'polish' && typeof body.presetId === 'string' ? body.presetId.slice(0, 80) : '';
        const cleaned = cleanDictationText(rawTranscript, style);
        if (!cleaned.trim()) throw new ProviderError('EMPTY_TRANSCRIPT', 502);
        const fast = mode === 'translate' && body.translationEngine === 'qwen-mt-flash';
        if (body.translationEngine && (!fast || !['he', 'zh'].includes(targetLanguage))) {
          throw new ProviderError('INVALID_TRANSLATION_ENGINE', 400);
        }
        const params = mode === 'dictation' ? null : enrichInput(validateRewrite({
          requestId: reqId, text: cleaned, mode, language, targetLanguage, presetId, appContext: body.appContext,
          translationEngine: fast ? body.translationEngine : '',
        }));
        const verdict = scope.hostedLive
          ? await cloudLink.speechViaCloud('/api/speech/resolve', {
            ...(fast ? {} : params), requestId: reqId, text: rawTranscript, mode: fast ? 'dictation' : mode, committed: true,
          }, scope.hostedScope)
          : await reviewLiveText(rawTranscript, scope.localRegistry);
        requireProviderScope(scope);
        if (verdict?.accepted !== true) throw new ProviderError('LIVE_REQUIRES_FULL', 409);

        // Use the reviewed text as input. A failed edit is a recoverable draft,
        // never a successful translation and never a reason to insert the source.
        let edit = null;
        if (params) {
          try {
            edit = fast ? await rewriteText(params, scope.localRegistry, { timeoutMs: 16000 })
              : scope.hostedLive ? verdict : await executeRewrite(params, { ...scope, timeoutMs: 27000 });
          } catch (error) {
            if (['PROVIDER_SELECTION_CHANGED', 'HOSTED_PROCESSING_CONSENT_REQUIRED'].includes(error?.code)) throw error;
          }
          requireProviderScope(scope);
        }
        if (response.destroyed) return;
        const transformed = !params || Boolean(edit?.transformed !== false && typeof edit?.output === 'string' && edit.output.trim());
        const audioFile = typeof body.audioFile === 'string' && body.audioFile.trim()
          ? path.basename(body.audioFile.trim())
          : '';
        const durationSec = Number(body.durationSec || 0);
        const nowIso = new Date().toISOString();
        const published = upsertHistory(finalizeTranscriptResult({
          id: reqId,
          requestId: reqId,
          mode,
          language,
          targetLanguage,
          appContext: body.appContext || null,
          presetId,
          transcript: cleaned,
          output: edit && transformed ? edit.output : cleaned,
          uncertainties: edit?.uncertainties || [],
          corrections: edit?.corrections || [],
          warnings: transformed ? [] : ['REWRITE_FAILED'],
          candidates: [{ provider: 'elevenlabs', model: fin.model, text: cleaned, latencyMs: fin.latencyMs }],
          providers: ['elevenlabs'],
          audioFile,
          mimeType: 'audio/wav',
          hasAudio: Boolean(audioFile),
          needsReview: !transformed || Boolean(edit?.needsReview),
          transformed,
          live: true,
          judge: edit?.judge || null,
          status: 'completed',
          error: '',
          providerErrors: [],
          source: 'desktop',
          durationSec,
          latencyMs: fin.latencyMs,
          createdAt: nowIso,
          updatedAt: nowIso,
          sequence: ++sequence,
        }, durationSec));
        scheduleCloudSync(published, fin.syncScope);
        reply(response, 200, published);
        return;
      }
      if (url.pathname === '/api/desktop/send' && request.method === 'POST') {
        const input = await bodyJson(request);
        if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.requestId)
          || typeof input.text !== 'string' || !input.text.trim() || input.text.length > MAX_TEXT_DELIVERY_LENGTH) throw new ProviderError('INVALID_TEXT', 400);
        const target = desktop.requireConnected(input.desktopTargetId);
        reply(response, 200, desktop.enqueue({ requestId: input.requestId, output: input.text }, target, owner));
        return;
      }
      if (url.pathname === '/api/cloud-link/status' && request.method === 'GET') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        const status = cloudLink.isEnabled()
          ? await cloudLink.refreshDevices().catch(() => cloudLink.getStatus())
          : cloudLink.getStatus();
        reply(response, 200, status);
        return;
      }
      if (url.pathname === '/api/cloud-link/pair/invite' && request.method === 'POST') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        reply(response, 200, await cloudLink.createGuestInvite(await bodyJson(request)));
        return;
      }
      if (url.pathname === '/api/cloud-link/pair/claim' && request.method === 'POST') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        const body = await bodyJson(request);
        reply(response, 200, await cloudLink.claimGuestInvite({
          inviteInput: body?.code || body?.invite || body?.qrUri || '',
          ttl: body?.ttl || '',
        }));
        return;
      }
      if (url.pathname === '/api/cloud-link/guest/leave' && request.method === 'POST') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        reply(response, 200, await cloudLink.leaveGuestTarget());
        return;
      }
      if (url.pathname === '/api/cloud-link/guest/disconnect' && request.method === 'POST') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        reply(response, 200, await cloudLink.disconnectGuest(await bodyJson(request)));
        return;
      }
      if (url.pathname === '/api/cloud-link/devices/revoke' && request.method === 'POST') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        reply(response, 200, await cloudLink.revokeCloudDevice(await bodyJson(request)));
        return;
      }
      if (url.pathname === '/api/cloud-link/send' && request.method === 'POST') {
        if (request.headers['x-typebridge-remote'] === '1') throw new ProviderError('FORBIDDEN', 403);
        const input = await bodyJson(request);
        if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.requestId)
          || typeof input.text !== 'string' || !input.text.trim() || input.text.length > MAX_TEXT_DELIVERY_LENGTH) throw new ProviderError('INVALID_TEXT', 400);
        reply(response, 200, await cloudLink.sendToDevice(input));
        return;
      }
      if (url.pathname === '/api/results' && request.method === 'GET') {
        const since = Number(url.searchParams.get('since') || 0);
        if (!Number.isSafeInteger(since) || since < 0) throw new ProviderError('INVALID_CURSOR', 400);
        reply(response, 200, { cursor: sequence, results: history.filter(item => item.sequence > since && item.status !== 'failed') });
        return;
      }
      if (url.pathname === '/api/history' && request.method === 'GET') {
        syncDiskHistory();
        reply(response, 200, { history: [...history].reverse() });
        return;
      }
      if (url.pathname === '/api/history/audio' && request.method === 'GET') {
        syncDiskHistory();
        const id = url.searchParams.get('id') || '';
        if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new ProviderError('INVALID_REQUEST_ID', 400);
        const entry = history.find(item => item.requestId === id || item.id === id);
        const audioData = loadAudioRecording(id, entry?.audioFile || '', entry?.mimeType || '');
        if (!audioData) throw new ProviderError('RECORDING_NOT_FOUND', 404);
        response.writeHead(200, {
          'content-type': audioData.mimeType,
          'content-length': String(audioData.size),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        if (audioData.buffer) {
          response.end(audioData.buffer);
        } else {
          const stream = createReadStream(audioData.filePath);
          stream.on('error', () => {
            if (!response.destroyed) response.destroy();
          });
          stream.pipe(response);
        }
        return;
      }
      if (url.pathname === '/api/history/retranscribe' && request.method === 'POST') {
        const processingScope = captureProcessingScope();
        const scope = automaticSyncScope();
        syncDiskHistory();
        const body = await bodyJson(request);
        const id = typeof body.id === 'string' ? body.id : '';
        if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new ProviderError('INVALID_REQUEST_ID', 400);
        if (pendingHistoryRetries.has(id)) throw new ProviderError('HISTORY_RETRY_PENDING', 409);
        const entry = history.find(item => item.requestId === id || item.id === id);
        const audioData = loadAudioRecording(id, entry?.audioFile || '', entry?.mimeType || '');
        if (!audioData) throw new ProviderError('RECORDING_NOT_FOUND', 404);
        const input = enrichInput(validateInput({
          requestId: id,
          ...(audioData.filePath ? { audioFilePath: audioData.filePath } : { audioBuffer: audioData.buffer }),
          mimeType: audioData.mimeType,
          mode: typeof body.mode === 'string' ? body.mode : (entry?.mode || 'dictation'),
          language: typeof body.language === 'string' ? body.language : (entry?.language || 'he'),
          targetLanguage: typeof body.targetLanguage === 'string' ? body.targetLanguage : (entry?.targetLanguage || 'en'),
          context: typeof body.context === 'string' ? body.context : '',
          providers: Array.isArray(body.providers) ? body.providers : (Array.isArray(entry?.providers) ? entry.providers : []),
          deliverToDesktop: body.deliverToDesktop === true,
          desktopTargetId: typeof body.desktopTargetId === 'string' ? body.desktopTargetId : '',
          appContext: body.appContext || entry?.appContext || null,
          presetId: typeof body.presetId === 'string' ? body.presetId : (entry?.presetId || ''),
          stripWakePhrase: typeof body.stripWakePhrase === 'boolean' ? body.stripWakePhrase : Boolean(entry?.stripWakePhrase),
          stripStopPhrase: typeof body.stripStopPhrase === 'boolean' ? body.stripStopPhrase : Boolean(entry?.stripStopPhrase),
          wakePhrase: typeof body.wakePhrase === 'string' ? body.wakePhrase : (entry?.wakePhrase || ''),
          stopPhrase: typeof body.stopPhrase === 'string' ? body.stopPhrase : (entry?.stopPhrase || ''),
          casualStyle: typeof body.casualStyle === 'string' ? body.casualStyle : (entry?.casualStyle || 'clean'),
        }, processingScope.localRegistry.adapters.map(item => item.id)));
        selectRecordingTranslation(input, body.translationEngine);
        if (active >= 2) throw new ProviderError('SERVER_BUSY', 429);
        const desktopTarget = input.deliverToDesktop ? desktop.requireConnected(input.desktopTargetId) : null;
        pendingHistoryRetries.add(id);
        active++;
        try {
          const result = await executeTranscribe(input, { ...processingScope, postTransform: store.applyDictionaryAndSnippets });
          const durationSec = Number(body.durationSec || entry?.durationSec || 0);
          const published = upsertHistory(finalizeTranscriptResult({
            ...(entry || {}),
            ...result,
            id,
            requestId: id,
            createdAt: entry?.createdAt || result.createdAt,
            providers: input.providers,
            audioFile: audioData.filename,
            mimeType: audioData.mimeType,
            hasAudio: true,
            status: 'completed',
            error: '',
            providerErrors: (result.candidates || []).filter(c => c.error),
            source: typeof body.source === 'string' ? body.source : (entry?.source || 'desktop'),
            durationSec,
            sequence: ++sequence,
            updatedAt: new Date().toISOString(),
          }, durationSec));
          if (body.syncToCloud !== false) scheduleCloudSync(published, scope);
          if (desktopTarget) published.delivery = desktop.enqueue(published, desktopTarget, owner);
          reply(response, 200, published);
        } catch (error) {
          upsertHistory({
            ...(entry || {}),
            id,
            requestId: id,
            mode: input.mode,
            language: input.language,
            targetLanguage: input.targetLanguage,
            providers: input.providers,
            audioFile: audioData.filename,
            mimeType: audioData.mimeType,
            hasAudio: true,
            status: 'failed',
            error: error.code || 'PROCESSING_FAILED',
            providerErrors: error instanceof ProviderError && Array.isArray(error.providerErrors) ? error.providerErrors : [],
            transcript: entry?.transcript || '',
            output: entry?.output || '',
            candidates: error instanceof ProviderError && Array.isArray(error.providerErrors) ? error.providerErrors : (entry?.candidates || []),
            durationSec: Number(body.durationSec || entry?.durationSec || 0),
            createdAt: entry?.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            source: entry?.source || 'desktop',
            sequence: 0,
          });
          reply(response, error.status || 502, {
            error: error.code || 'PROCESSING_FAILED',
            recordingId: id,
            ...(error instanceof ProviderError && error.providerErrors ? { providerErrors: error.providerErrors } : {}),
          });
        } finally {
          pendingHistoryRetries.delete(id);
          active--;
        }
        return;
      }
      if (!['/api/transcribe', '/api/rewrite'].includes(url.pathname) || request.method !== 'POST') throw new ProviderError('NOT_FOUND', 404);
      const isRewrite = url.pathname === '/api/rewrite';
      const draftAccount = isAdmin && isRewrite ? providerAccountScope(accountManager.getAccount()) : '';
      const processingScope = captureProcessingScope();
      const scope = isAdmin && !isRewrite ? automaticSyncScope() : null;
      const body = await bodyJson(request);
      if (draftAccount && draftAccount !== providerAccountScope(accountManager.getAccount())) throw new ProviderError('PROVIDER_SELECTION_CHANGED', 409);
      const candidateOpKey = typeof body.requestId === 'string' ? `${owner}:${body.requestId}` : '';
      let preSavedFile = '';
      let transcribePayload = body;
      if (!isRewrite) {
        const internalAudioFields = ['audioFilePath', 'audioBuffer', 'audioSourceUrl', 'audioSourceKey', 'audioSourceBytes'];
        if (internalAudioFields.some(field => Object.hasOwn(body, field))) {
          throw new ProviderError('INVALID_AUDIO', 400);
        }
        if (isAdmin && !body.audioBase64 && typeof body.audioFile === 'string' && body.audioFile.trim()) {
          const loaded = loadAudioRecording(body.requestId || '', body.audioFile.trim(), body.mimeType || 'audio/wav');
          if (!loaded) throw new ProviderError('RECORDING_NOT_FOUND', 404);
          preSavedFile = loaded.filename;
          transcribePayload = {
            ...body,
            ...(loaded.filePath ? { audioFilePath: loaded.filePath } : { audioBuffer: loaded.buffer }),
            mimeType: loaded.mimeType,
          };
        } else if (isAdmin && candidateOpKey && !operations.has(candidateOpKey)
          && typeof body.audioBase64 === 'string' && body.audioBase64.length > 0
          && /^[a-zA-Z0-9-]{8,80}$/.test(body.requestId)
          && MIME_TO_EXT[body.mimeType]
          && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.audioBase64)) {
          const rawBuf = Buffer.from(body.audioBase64, 'base64');
          if (rawBuf.length > 0) {
            preSavedFile = saveAudioRecording(body.requestId, body.mimeType, rawBuf);
          }
        }
      }
      let input;
      try {
        input = enrichInput(isRewrite ? validateRewrite(body) : validateInput(transcribePayload, processingScope.localRegistry.adapters.map(item => item.id)));
        if (isAdmin && isRewrite && input.translationEngine && !['he', 'zh'].includes(input.targetLanguage)) {
          throw new ProviderError('INVALID_TRANSLATION_ENGINE', 400);
        }
        if (!isRewrite && isAdmin) selectRecordingTranslation(input, body.translationEngine);
      } catch (validationError) {
        if (!isRewrite && preSavedFile && body.requestId && !operations.has(owner + ':' + body.requestId)) {
          upsertHistory(makeFailedHistoryEntry({
            id: body.requestId,
            body: { ...body, _defaultSource: isAdmin ? 'desktop' : 'phone' },
            mode: typeof body.mode === 'string' ? body.mode : 'dictation',
            language: typeof body.language === 'string' ? body.language : 'he',
            targetLanguage: typeof body.targetLanguage === 'string' ? body.targetLanguage : 'en',
            providers: Array.isArray(body.providers) ? body.providers : [],
            audioFile: preSavedFile,
            mimeType: body.mimeType,
            errorCode: validationError.code || 'VALIDATION_FAILED',
          }));
        }
        throw validationError;
      }
      const operationKey = owner + ':' + input.requestId;
      let operation = operations.get(operationKey);
      if (operation && operation.fingerprint !== input.fingerprint) throw new ProviderError('REQUEST_ID_CONFLICT', 409);
      if (!operation) {
        if (active >= 2) throw new ProviderError('SERVER_BUSY', 429);
        const desktopTarget = input.deliverToDesktop ? desktop.requireConnected(input.desktopTargetId) : null;
        let audioFile = preSavedFile;
        if (isAdmin && !isRewrite && !audioFile && Buffer.isBuffer(input.audio)) {
          audioFile = saveAudioRecording(input.requestId, input.mimeType, input.audio);
        } else if (!isRewrite && !audioFile && input.audioFilePath) {
          audioFile = path.basename(input.audioFilePath);
        } else if (!isRewrite && audioFile && Buffer.isBuffer(input.audio) && input.audio.length <= CACHE_BUFFER_LIMIT) {
          recordingBuffers.set(input.requestId, { buffer: input.audio, mimeType: input.mimeType, filename: audioFile });
        }
        // Bound the retry cache without evicting an in-flight request.
        if (operations.size >= 100) {
          const oldest = [...operations].find(([, value]) => value.done);
          if (oldest) operations.delete(oldest[0]);
        }
        active++;
        operation = { fingerprint: input.fingerprint, draftAccount, done: false };
        operations.set(operationKey, operation);
        const opOpts = { ...processingScope, desktopRequest: isAdmin, postTransform: store.applyDictionaryAndSnippets };
        operation.promise = (isRewrite ? executeRewrite(input, opOpts) : executeTranscribe(input, opOpts)).then(result => {
          if (!isAdmin && !devices.isActive(owner)) throw new ProviderError('DEVICE_REVOKED', 401);
          if (isRewrite) {
            if (typeof result.output === 'string') result.output = store.applyDictionaryAndSnippets(result.output);
            return { status: 200, data: result };
          }
          if (result.emptyAfterVoiceCommandStrip && !(result.output || result.transcript || '').trim()) {
            if (isAdmin) deleteAudioRecording(input.requestId, audioFile);
            return {
              status: 200,
              data: {
                ...result,
                id: input.requestId,
                status: 'empty_voice_command',
              },
            };
          }
          if (!isAdmin) {
            const data = { ...result, id: input.requestId, requestId: input.requestId, status: 'completed' };
            if (desktopTarget) data.delivery = desktop.enqueue(data, desktopTarget, owner);
            return { status: 200, data };
          }
          const published = upsertHistory(finalizeTranscriptResult({
            ...result,
            id: input.requestId,
            providers: input.providers,
            audioFile,
            mimeType: input.mimeType,
            hasAudio: true,
            status: 'completed',
            error: '',
            providerErrors: (result.candidates || []).filter(c => c.error),
            source: typeof body.source === 'string' ? body.source : (isAdmin ? 'desktop' : 'phone'),
            durationSec: Number(body.durationSec || 0),
            sequence: ++sequence,
          }, Number(body.durationSec || 0)));
          if (body.syncToCloud !== false) scheduleCloudSync(published, scope);
          if (desktopTarget) published.delivery = desktop.enqueue(published, desktopTarget, owner);
          return { status: 200, data: published };
        }).catch(error => {
          if (isAdmin && !isRewrite) {
            const providerErrors = error instanceof ProviderError && Array.isArray(error.providerErrors) ? error.providerErrors : [];
            upsertHistory(makeFailedHistoryEntry({
              id: input.requestId,
              body: { ...body, _defaultSource: isAdmin ? 'desktop' : 'phone' },
              mode: input.mode,
              language: input.language,
              targetLanguage: input.targetLanguage,
              providers: input.providers,
              audioFile,
              mimeType: input.mimeType,
              errorCode: error.code || 'PROCESSING_FAILED',
              providerErrors,
            }));
          }
          return {
            status: error.status || 502,
            data: {
              error: error.code || 'PROCESSING_FAILED',
              ...(!isRewrite ? { recordingId: input.requestId } : {}),
              ...(error instanceof ProviderError && error.providerErrors ? { providerErrors: error.providerErrors } : {}),
            },
          };
        })
          .finally(() => { operation.done = true; active--; });
      }
      const result = await operation.promise;
      // Include a repeated request that finds the earlier answer in the operation cache.
      if (operation.draftAccount && operation.draftAccount !== providerAccountScope(accountManager.getAccount())) {
        throw new ProviderError('PROVIDER_SELECTION_CHANGED', 409);
      }
      reply(response, result.status, result.data);
    } catch (error) {
      reply(response, error.status || 500, { error: error.code || 'INTERNAL_ERROR' });
    }
  });
  server.on('close', () => {
    liveManager.closeAll();
    cloudLink.stopFastChannel();
    wakePollers();
  });
  server.requestTimeout = 0;
  server.headersTimeout = 10000;
  return server;
}

export async function pairingToken(directory = process.env.TYPEBRIDGE_DATA || path.join(root, '.local')) {
  if (process.env.TYPEBRIDGE_TOKEN) return process.env.TYPEBRIDGE_TOKEN;
  await mkdir(directory, { recursive: true });
  const filename = path.join(directory, 'pairing-token');
  try { await writeFile(filename, randomBytes(24).toString('hex'), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return (await readFile(filename, 'utf8')).trim();
}

// Early Node 24 releases lack import.meta.main. The CLI path may retain a filesystem alias.
function isLegacyMainEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (import.meta.main ?? isLegacyMainEntry()) {
  const token = await pairingToken();
  const directory = process.env.TYPEBRIDGE_DATA || path.join(root, '.local');
  const remote = { identity: await loadIdentity(directory), connected: false, relay: process.env.TYPEBRIDGE_RELAY || process.env.TYPEBRIDGE_OAUTH_RELAY_URL || '' };
  const devices = createDeviceStore({ filename: path.join(directory, 'devices.json') });
  const cloudUrl = process.env.TYPEBRIDGE_DISABLE_CLOUD === '1' ? '' : (process.env.TYPEBRIDGE_CLOUD_URL || DEFAULT_CLOUD_URL);
  const server = createServer({ token, devices, remote, dataDirectory: directory, cloudUrl });
  const host = process.env.TYPEBRIDGE_HOST || '127.0.0.1';
  const port = Number(process.env.TYPEBRIDGE_PORT || 4318);
  let closeRelay, retryRelay;
  let stopped = false;
  async function startRelay() {
    try {
      const relay = await resolveRelay({ configured: remote.relay, cloudUrl, directory });
      if (stopped) return;
      remote.relay = relay;
      closeRelay = connectRelay({ identity: remote.identity, relay, port, onStatus: state => Object.assign(remote, state) });
    } catch {
      if (!stopped) retryRelay = setTimeout(startRelay, 30000);
    }
  }
  server.listen(port, host, () => {
    if (process.env.TYPEBRIDGE_REMOTE !== '0' && (remote.relay || cloudUrl)) void startRelay();
    console.log(`TypeBridge listening at http://${host}:${port}`);
    console.log('Pairing token is stored in .local/pairing-token. Provider secrets are never sent to clients.');
  });
  const shutdown = () => {
    stopped = true;
    clearTimeout(retryRelay);
    closeRelay?.();
    server.close();
    server.closeAllConnections();
    // Open relay sockets and timers would keep a stale runtime alive after its app quits; always exit.
    setTimeout(() => process.exit(0), 800).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
