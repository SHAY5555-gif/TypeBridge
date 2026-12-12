import { googleProfileKey, legacyGoogleProfiles } from './auth.mjs';
import { operatorSetting } from './operator-settings.mjs';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { profileKeyReader, writePrivateJson } from './private-profile.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { ProviderError } from './providers.mjs';
import { STUDENT_CONVEX_PUSH_TEMPLATE, SUPABASE_TRANSCRIPTS_SQL } from './convex-template.mjs';
import { DEFAULT_OAUTH_RELAY } from './auth.mjs';

const MAX_CLOUD_TEXT = 10000;
const TYPEBRIDGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONVEX_CLI_CLIENT_ID = 'HFtA247jp9iNs08NTLIB7JsNPMmRIyfi';
const VALID_MODES = new Set(['convex', 'supabase', 'webhook']);
const MASKED_WEBHOOK_URL = '••••••••';

function stripQuotes(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseEnvFile(filePath) {
  const result = {};
  if (!filePath || !existsSync(filePath)) return result;
  try {
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = stripQuotes(trimmed.slice(eq + 1));
      if (val) result[key] = val;
    }
  } catch {
    // Ignore unreadable env files.
  }
  return result;
}

function discoverProjectEnv(extraEnvDirs = []) {
  const candidates = [
    ...extraEnvDirs,
    TYPEBRIDGE_ROOT,
  ];
  const merged = {};
  for (const dir of candidates) {
    if (!dir) continue;
    for (const filename of ['.env', '.env.local']) {
      const parsed = parseEnvFile(path.join(dir, filename));
      for (const [k, v] of Object.entries(parsed)) {
        if (!merged[k]) merged[k] = v;
      }
    }
  }
  return merged;
}

function normalizeConvexUrl(rawUrl, deployment) {
  return databaseUrl(stripQuotes(rawUrl) || (deployment ? `https://${deployment}.convex.cloud` : ''));
}

// Compare the complete base URL used to build requests, including any path.
function databaseUrl(value) {
  const base = stripQuotes(value);
  if (!/^https?:\/\/[^/]/i.test(base) || /[\s\\?#]/.test(base)) return '';
  try {
    const url = new URL(base);
    return url.username || url.password ? '' : url.href.replace(/\/+$/, '');
  } catch { return ''; }
}

// Validate configured destinations and saved legacy settings before every request.
function secureDestination(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '[::1]' ||
      /^127(?:\.\d{1,3}){3}$/.test(url.hostname));
  } catch {
    return false;
  }
}

function emptyProfile() {
  return {
    mode: 'convex',
    convexUrl: '',
    accessToken: '',
    deployKey: '',
    managementToken: '',
    projectName: '',
    deploymentName: '',
    supabaseUrl: '',
    supabaseKey: '',
    supabaseTable: 'transcripts',
    webhookUrl: '',
    webhookSecret: '',
    autoSync: true,
    lastSyncedAt: '',
    syncedCount: 0,
    lastError: '',
    authState: 'idle',
    userCode: '',
    verificationUri: '',
    disconnected: false,
  };
}

export function createCloudSync({
  dataDirectory = '',
  env = process.env,
  fetcher = fetch,
  discoverParent = true,
  convexUrl: explicitConvexUrl = '',
  accessToken: explicitAccessToken = '',
  getAccount = () => ({ signedIn: false, email: '', isOwner: false }),
} = {}) {
  const configFile = dataDirectory ? path.join(dataDirectory, 'cloud-config.json') : '';
  const profilesFile = dataDirectory ? path.join(dataDirectory, 'cloud-profiles.json') : '';
  const masterKeyFile = dataDirectory ? path.join(dataDirectory, '.keystore.key') : '';

  const discovered = discoverParent ? discoverProjectEnv([dataDirectory]) : {};
  const envUrl = settings => settings.TYPEBRIDGE_CONVEX_URL || settings.CONVEX_URL || settings.VITE_CONVEX_URL || settings.NEXT_PUBLIC_CONVEX_URL;
  const projectUrl = normalizeConvexUrl(envUrl(env) || envUrl(discovered), env.CONVEX_DEPLOYMENT || discovered.CONVEX_DEPLOYMENT);
  const defaultUrl = explicitConvexUrl ? databaseUrl(explicitConvexUrl) : projectUrl;
  // Ambient tokens belong to their configured base, never to a URL supplied later by the form.
  const defaultCredentials = [
    { url: defaultUrl, accessToken: explicitAccessToken },
    ...[env, discovered].map(settings => ({
      url: envUrl(settings) || settings.CONVEX_DEPLOYMENT
        ? normalizeConvexUrl(envUrl(settings), settings.CONVEX_DEPLOYMENT) : (projectUrl || defaultUrl),
      deployKey: settings.CONVEX_DEPLOY_KEY,
      accessToken: settings.PULSE_ACCESS_TOKEN || settings.LEARNING_FEED_ACCESS_TOKEN,
    })),
  ];
  const ensureMasterKey = profileKeyReader(masterKeyFile);
  let localConfigLocked = false;
  let studentConfigLocked = false;
  let localProfile = emptyProfile();
  const studentProfiles = new Map();
  const legacy = legacyGoogleProfiles(env);
  const pendingConvexOAuth = new Map();
  let activeDeviceFlowToken = 0;
  // Edit preconditions are receiver-local. A restart safely expires open edits.
  const destinationIdKey = randomBytes(32);

  function secureFetch(url, options = {}) {
    if (!secureDestination(url)) throw new ProviderError('SECURE_DESTINATION_REQUIRED', 400);
    return fetcher(url, { ...options, redirect: 'error' });
  }

  function encryptObject(obj) {
    const key = ensureMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64'),
    };
  }

  function decryptObject(blob) {
    if (!blob?.iv || !blob?.tag || !blob?.data) return null;
    try {
      const key = ensureMasterKey(false);
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
      const plain = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function loadProfileFields(target, saved) {
    if (!saved || typeof saved !== 'object') return;
    if (VALID_MODES.has(saved.mode)) target.mode = saved.mode;
    if (typeof saved.convexUrl === 'string') target.convexUrl = stripQuotes(saved.convexUrl);
    if (databaseUrl(target.convexUrl)) {
      target.accessToken = stripQuotes(saved.accessToken);
      target.deployKey = stripQuotes(saved.deployKey);
    }
    if (typeof saved.managementToken === 'string') target.managementToken = stripQuotes(saved.managementToken);
    if (typeof saved.projectName === 'string') target.projectName = saved.projectName;
    if (typeof saved.deploymentName === 'string') target.deploymentName = saved.deploymentName;
    if (typeof saved.supabaseUrl === 'string') target.supabaseUrl = databaseUrl(saved.supabaseUrl);
    if (target.supabaseUrl) target.supabaseKey = stripQuotes(saved.supabaseKey);
    if (typeof saved.supabaseTable === 'string' && saved.supabaseTable.trim()) target.supabaseTable = saved.supabaseTable.trim();
    if (typeof saved.webhookUrl === 'string') target.webhookUrl = stripQuotes(saved.webhookUrl);
    if (typeof saved.webhookSecret === 'string') target.webhookSecret = stripQuotes(saved.webhookSecret);
    if (typeof saved.autoSync === 'boolean') target.autoSync = saved.autoSync;
    if (typeof saved.lastSyncedAt === 'string') target.lastSyncedAt = saved.lastSyncedAt;
    if (typeof saved.syncedCount === 'number') target.syncedCount = saved.syncedCount;
    if (typeof saved.authState === 'string') target.authState = saved.authState;
    if (typeof saved.disconnected === 'boolean') target.disconnected = saved.disconnected;
  }

  if (configFile && existsSync(configFile)) {
    try {
      const saved = JSON.parse(readFileSync(configFile, 'utf8'));
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('INVALID_CLOUD_CONFIG');
      if ('version' in saved || 'encryptedProfile' in saved) {
        const decoded = saved.version === 2 && decryptObject(saved.encryptedProfile);
        if (!decoded) throw new Error('INVALID_CLOUD_CONFIG');
        loadProfileFields(localProfile, decoded);
      } else {
        // Replace the original only after the key and full encrypted payload are durable.
        writePrivateJson(configFile, { version: 2, encryptedProfile: encryptObject(saved) });
        loadProfileFields(localProfile, saved);
      }
    } catch {
      localConfigLocked = true;
      localProfile.disconnected = true;
      localProfile.lastError = 'CLOUD_PROFILE_UNAVAILABLE';
    }
  }

  if (profilesFile && existsSync(profilesFile)) {
    try {
      const disk = JSON.parse(readFileSync(profilesFile, 'utf8'));
      if (!disk?.profiles || typeof disk.profiles !== 'object' || Array.isArray(disk.profiles)) throw new Error('INVALID_CLOUD_PROFILES');
      for (const [id, blob] of Object.entries(disk.profiles)) {
        const decoded = decryptObject(blob);
        if (!decoded) throw new Error('INVALID_CLOUD_PROFILES');
        const prof = emptyProfile();
        loadProfileFields(prof, decoded);
        studentProfiles.set(id, prof);
      }
    } catch {
      // Do not replace a partially readable account store with an incomplete copy.
      studentConfigLocked = true;
      studentProfiles.clear();
    }
  }

  function currentAccount() {
    const acc = typeof getAccount === 'function' ? getAccount() : null;
    return {
      signedIn: Boolean(acc?.signedIn),
      sub: String(acc?.sub || ''),
      email: String(acc?.email || '').trim().toLowerCase(),
      isOwner: Boolean(acc?.isOwner),
    };
  }

  function isStudentAccount(acc) {
    return Boolean(acc?.signedIn && !acc?.isOwner);
  }

  function profileKeyFor(acc = currentAccount()) {
    return isStudentAccount(acc) ? googleProfileKey(acc) : 'local_default';
  }

  function getProfile(acc = currentAccount()) {
    const key = profileKeyFor(acc);
    if (!key) return emptyProfile();
    if (key === 'local_default') return localProfile;
    let prof = studentProfiles.get(key);
    if (!prof) {
      prof = { ...(studentProfiles.get(legacy.get(key)) || emptyProfile()) };
      studentProfiles.set(key, prof);
    }
    return prof;
  }

  function persistConfig(acc = currentAccount(), profile = getProfile(acc)) {
    const key = profileKeyFor(acc);
    if (!key) throw new ProviderError('VERIFIED_GOOGLE_SUBJECT_REQUIRED', 403);
    if (key === 'local_default') {
      if (localConfigLocked) throw new ProviderError('CLOUD_PROFILE_UNAVAILABLE', 503);
      if (configFile) writePrivateJson(configFile, { version: 2, encryptedProfile: encryptObject(profile) });
      return;
    }
    if (studentConfigLocked) throw new ProviderError('CLOUD_PROFILE_UNAVAILABLE', 503);
    if (!profilesFile) return;
    const serialized = { version: 1, profiles: {} };
    for (const [id, saved] of studentProfiles) {
      serialized.profiles[id] = encryptObject(id === key ? profile : saved);
    }
    writePrivateJson(profilesFile, serialized);
  }

  function isOwnerConvexUrl(rawUrl, acc = currentAccount()) {
    if (!rawUrl) return false;
    const reserved = [operatorSetting('TYPEBRIDGE_RESERVED_CONVEX_URL', env)];
    if (isStudentAccount(acc)) {
      reserved.push(defaultUrl, explicitConvexUrl, env.TYPEBRIDGE_CONVEX_URL, env.CONVEX_URL, env.VITE_CONVEX_URL,
        env.NEXT_PUBLIC_CONVEX_URL, discovered.TYPEBRIDGE_CONVEX_URL, discovered.CONVEX_URL, localProfile.convexUrl);
    }
    function deploymentHost(value) {
      try { return new URL(value).hostname.toLowerCase().replace(/\.convex\.site$/, '.convex.cloud'); }
      catch { return ''; }
    }
    const host = deploymentHost(rawUrl);
    return Boolean(host) && reserved.some(value => value && deploymentHost(value) === host);
  }

  function assertDatabaseAllowed(rawUrl, acc = currentAccount()) {
    if (!acc.isOwner && isOwnerConvexUrl(rawUrl, acc)) {
      throw new ProviderError('FORBIDDEN_OWNER_DATABASE', 403);
    }
  }

  function resolveConvexUrl(acc = currentAccount(), prof = getProfile(acc)) {
    const url = prof.convexUrl ? databaseUrl(prof.convexUrl) :
      (prof.disconnected || isStudentAccount(acc) ? '' : defaultUrl);
    return secureDestination(url) && !(isStudentAccount(acc) && isOwnerConvexUrl(url, acc)) ? url : '';
  }

  function resolveConvexTokens(acc = currentAccount(), prof = getProfile(acc)) {
    const url = resolveConvexUrl(acc, prof);
    if (!url) return { deployKey: '', accessToken: '' };
    const saved = databaseUrl(prof.convexUrl) === url ? prof : {};
    const defaults = prof.disconnected || isStudentAccount(acc) ? [] : defaultCredentials.filter(c => c.url === url);
    return {
      deployKey: saved.deployKey || stripQuotes(defaults.find(c => c.deployKey)?.deployKey),
      accessToken: saved.accessToken || stripQuotes(defaults.find(c => c.accessToken)?.accessToken),
    };
  }

  function isProfileConfigured(acc = currentAccount(), prof = getProfile(acc)) {
    if (prof.mode === 'supabase') {
      return Boolean(secureDestination(prof.supabaseUrl) && prof.supabaseKey);
    }
    if (prof.mode === 'webhook') {
      return secureDestination(prof.webhookUrl);
    }
    const url = resolveConvexUrl(acc, prof);
    if (isStudentAccount(acc) && isOwnerConvexUrl(url, acc)) return false;
    const { deployKey, accessToken } = resolveConvexTokens(acc, prof);
    return Boolean(url && (deployKey || accessToken));
  }

  function destinationId(acc, prof, mode) {
    const url = mode === 'convex' ? resolveConvexUrl(acc, prof) : prof[`${mode}Url`];
    return createHmac('sha256', destinationIdKey).update(JSON.stringify([profileKeyFor(acc), mode, url])).digest('hex');
  }

  // Keep the authorization for an in-flight write private and independent of mutable profiles.
  function captureSyncScope({ automatic = false } = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    if ((automatic && !prof.autoSync) || !isProfileConfigured(acc, prof)) return null;
    let destination;
    if (prof.mode === 'webhook') destination = [prof.webhookUrl, prof.webhookSecret];
    else if (prof.mode === 'supabase') destination = [prof.supabaseUrl, prof.supabaseTable, prof.supabaseKey];
    else destination = [resolveConvexUrl(acc, prof), resolveConvexTokens(acc, prof)];
    const fingerprint = createHmac('sha256', destinationIdKey)
      .update(JSON.stringify([acc, prof.mode, destination])).digest('hex');
    return { fingerprint, automatic };
  }

  function syncScopeIsCurrent(scope) {
    return Boolean(scope && captureSyncScope(scope)?.fingerprint === scope.fingerprint);
  }

  function displayTargetUrl(acc, prof) {
    if (prof.mode === 'supabase') return prof.supabaseUrl;
    if (prof.mode === 'webhook') return prof.webhookUrl ? MASKED_WEBHOOK_URL : '';
    return resolveConvexUrl(acc, prof);
  }

  function getStatus() {
    const acc = currentAccount();
    const prof = getProfile(acc);
    const configured = isProfileConfigured(acc, prof);
    const convexUrl = resolveConvexUrl(acc, prof);
    return {
      configured,
      mode: prof.mode,
      autoSync: prof.autoSync,
      convexUrl: convexUrl || '',
      targetUrl: displayTargetUrl(acc, prof),
      destinationIds: Object.fromEntries([...VALID_MODES].map(mode => [mode, destinationId(acc, prof, mode)])),
      supabaseUrl: prof.supabaseUrl || '',
      supabaseTable: prof.supabaseTable || 'transcripts',
      webhookUrl: prof.webhookUrl ? MASKED_WEBHOOK_URL : '',
      projectName: prof.projectName || '',
      deploymentName: prof.deploymentName || '',
      authState: prof.authState || (configured ? 'connected' : 'idle'),
      userCode: prof.userCode || '',
      verificationUri: prof.verificationUri || '',
      lastSyncedAt: prof.lastSyncedAt || '',
      syncedCount: prof.syncedCount || 0,
      lastError: prof.lastError || '',
      supabaseSql: SUPABASE_TRANSCRIPTS_SQL,
    };
  }

  function configure(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ProviderError('INVALID_CLOUD_CONFIG', 400);
    const acc = currentAccount();
    const saved = getProfile(acc);
    const prof = { ...saved };

    if (typeof input.deployment === 'string' && input.deployment.trim()) {
      assertDatabaseAllowed(input.deployment, acc);
    }
    if (typeof input.webhookUrl === 'string' && input.webhookUrl.trim()) {
      assertDatabaseAllowed(input.webhookUrl, acc);
    }

    if (typeof input.mode === 'string') {
      const m = input.mode.trim().toLowerCase();
      if (!VALID_MODES.has(m)) throw new ProviderError('INVALID_DATABASE_MODE', 400);
      prof.mode = m;
    } else if (typeof input.supabaseUrl === 'string' || typeof input.supabaseKey === 'string') {
      prof.mode = 'supabase';
    } else if (typeof input.webhookUrl === 'string') {
      prof.mode = 'webhook';
    } else if (typeof input.convexUrl === 'string' || typeof input.accessToken === 'string' || typeof input.deployKey === 'string') {
      prof.mode = 'convex';
    }

    // A Studio credential edit guards one provider. Legacy config payloads omit the precondition.
    if ('expectedDestination' in input) {
      if (typeof input.expectedDestination !== 'string' || !/^[0-9a-f]{64}$/.test(input.expectedDestination)) {
        throw new ProviderError('INVALID_EXPECTED_DESTINATION', 400);
      }
      if ((prof.mode !== 'convex' && ('deployKey' in input || 'accessToken' in input)) ||
          (prof.mode !== 'supabase' && 'supabaseKey' in input) || (prof.mode !== 'webhook' && 'webhookSecret' in input)) {
        throw new ProviderError('INVALID_EXPECTED_DESTINATION', 400);
      }
      if (input.expectedDestination !== destinationId(acc, saved, prof.mode)) {
        throw new ProviderError('DESTINATION_CHANGED', 409);
      }
    }

    const deployKey = stripQuotes(input.deployKey);
    const accessToken = stripQuotes(input.accessToken);
    if ('convexUrl' in input || deployKey || accessToken) {
      const previous = resolveConvexUrl(acc, saved);
      const url = 'convexUrl' in input ? databaseUrl(input.convexUrl) : previous;
      if (!secureDestination(url)) throw new ProviderError('INVALID_CONVEX_URL', 400);
      assertDatabaseAllowed(url, acc);
      if (url !== previous && (previous || saved.convexUrl || saved.deployKey || saved.accessToken)) {
        const old = Object.values(resolveConvexTokens(acc, saved)).concat(saved.deployKey, saved.accessToken);
        const supplied = [deployKey, accessToken].filter(Boolean);
        if (!supplied.length || supplied.some(key => old.includes(key))) throw new ProviderError('NEW_CONVEX_CREDENTIAL_REQUIRED', 400);
        prof.deployKey = '';
        prof.accessToken = '';
        prof.projectName = '';
        prof.deploymentName = '';
      }
      prof.convexUrl = url;
      if (deployKey) prof.deployKey = deployKey;
      if (/^(prod|dev|preview|instance):/i.test(accessToken)) {
        prof.deployKey = accessToken;
        prof.accessToken = '';
      } else if (accessToken) prof.accessToken = accessToken;
      prof.disconnected = false;
    }
    const supabaseKey = stripQuotes(input.supabaseKey);
    if ('supabaseUrl' in input || supabaseKey) {
      const url = 'supabaseUrl' in input ? databaseUrl(input.supabaseUrl) : saved.supabaseUrl;
      if (!secureDestination(url)) throw new ProviderError('INVALID_SUPABASE_URL', 400);
      assertDatabaseAllowed(url, acc);
      if (saved.supabaseUrl && url !== saved.supabaseUrl && (!supabaseKey || supabaseKey === saved.supabaseKey)) {
        throw new ProviderError('NEW_SUPABASE_KEY_REQUIRED', 400);
      }
      prof.supabaseUrl = url;
      if (supabaseKey) prof.supabaseKey = supabaseKey;
    }
    if (typeof input.supabaseTable === 'string' && input.supabaseTable.trim()) {
      const table = input.supabaseTable.trim();
      if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(table)) throw new ProviderError('INVALID_TABLE_NAME', 400);
      prof.supabaseTable = table;
    }
    if (typeof input.webhookUrl === 'string') {
      const url = stripQuotes(input.webhookUrl);
      if (url && !secureDestination(url)) throw new ProviderError('INVALID_WEBHOOK_URL', 400);
      if (url !== prof.webhookUrl) prof.webhookSecret = '';
      prof.webhookUrl = url;
    }
    if (typeof input.webhookSecret === 'string') {
      prof.webhookSecret = stripQuotes(input.webhookSecret);
    }
    if (typeof input.autoSync === 'boolean') prof.autoSync = input.autoSync;

    prof.lastError = '';
    prof.authState = isProfileConfigured(acc, prof) ? 'connected' : 'idle';
    persistConfig(acc, prof);
    Object.assign(saved, prof);
    return getStatus();
  }

  function isConfigured() {
    return isProfileConfigured();
  }

  async function convexCall(kind, fnPath, args = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    const url = resolveConvexUrl(acc, prof);
    if (isStudentAccount(acc) && isOwnerConvexUrl(url, acc)) {
      throw new ProviderError('FORBIDDEN_OWNER_DATABASE', 403);
    }
    const { deployKey, accessToken } = resolveConvexTokens(acc, prof);
    if (!url || (!deployKey && !accessToken)) throw new Error('CLOUD_NOT_CONFIGURED');

    const headers = { 'content-type': 'application/json' };
    if (deployKey) headers.authorization = `Convex ${deployKey}`;

    const callArgs = { ...args };
    if (accessToken) {
      callArgs.accessToken = accessToken;
      if (!deployKey) callArgs._access = { secret: accessToken, userId: 'owner' };
    }

    const response = await secureFetch(`${url}/api/${kind}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: fnPath, args: callArgs, format: 'json' }),
      signal: AbortSignal.timeout(15000),
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.status === 'error') {
      const msg = payload?.errorMessage || `CONVEX_HTTP_${response.status}`;
      prof.lastError = msg.slice(0, 200);
      throw new Error(prof.lastError);
    }
    prof.lastError = '';
    return payload?.value;
  }

  async function supabaseCall(method, pathSuffix, body = undefined, extraHeaders = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    if (!prof.supabaseUrl || !prof.supabaseKey) throw new Error('CLOUD_NOT_CONFIGURED');
    const headers = {
      apikey: prof.supabaseKey,
      ...(prof.supabaseKey.startsWith('sb_secret_') ? {} : { authorization: `Bearer ${prof.supabaseKey}` }),
      ...extraHeaders,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await secureFetch(`${prof.supabaseUrl}/rest/v1/${pathSuffix}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    const text = await response.text().catch(() => '');
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (!response.ok) {
      const msg = parsed?.message || parsed?.hint || `SUPABASE_HTTP_${response.status}`;
      prof.lastError = msg.slice(0, 200);
      throw new Error(prof.lastError);
    }
    prof.lastError = '';
    return parsed;
  }

  async function pushTranscript({ text, language = 'he', model = '', source = 'typebridge-desktop', capturedAt } = {}, scope = captureSyncScope()) {
    if (!scope) throw new Error('CLOUD_NOT_CONFIGURED');
    if (!syncScopeIsCurrent(scope)) throw new ProviderError('SYNC_DESTINATION_CHANGED', 409);
    const acc = currentAccount();
    const prof = getProfile(acc);
    const cleanText = String(text || '').replace(/[\u2013\u2014]/g, '-').trim().slice(0, MAX_CLOUD_TEXT);
    if (!cleanText) throw new Error('TRANSCRIPT_TEXT_REQUIRED');

    function recordSuccess() {
      if (!syncScopeIsCurrent(scope)) return;
      prof.syncedCount += 1;
      prof.lastSyncedAt = new Date().toISOString();
      persistConfig(acc);
    }

    if (prof.mode === 'supabase') {
      const table = prof.supabaseTable || 'transcripts';
      const rows = await supabaseCall('POST', table, {
        text: cleanText,
        language: String(language || 'auto'),
        model: String(model || 'typebridge'),
        source: String(source || 'typebridge-desktop'),
        is_processed: false,
        created_at: new Date().toISOString(),
      }, { Prefer: 'return=representation' });
      const saved = Array.isArray(rows) ? rows[0] : rows;
      recordSuccess();
      return saved || { id: `supabase:${Date.now()}`, text: cleanText, created_at: prof.lastSyncedAt };
    }

    if (prof.mode === 'webhook') {
      if (!prof.webhookUrl) throw new Error('CLOUD_NOT_CONFIGURED');
      const headers = { 'content-type': 'application/json' };
      if (prof.webhookSecret) headers.authorization = `Bearer ${prof.webhookSecret}`;
      const response = await secureFetch(prof.webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          event: 'transcript.created',
          text: cleanText,
          language: String(language || 'auto'),
          model: String(model || 'typebridge'),
          source: String(source || 'typebridge-desktop'),
          createdAt: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        prof.lastError = `WEBHOOK_HTTP_${response.status}`;
        throw new Error(prof.lastError);
      }
      const payload = await response.json().catch(() => null);
      prof.lastError = '';
      recordSuccess();
      return payload && typeof payload === 'object' ? payload : { id: `webhook:${Date.now()}`, created_at: prof.lastSyncedAt };
    }

    const at = typeof capturedAt === 'number' ? capturedAt : Date.parse(capturedAt || '');
    const ownerFeed = !isStudentAccount(acc) && isOwnerConvexUrl(resolveConvexUrl(acc, prof), acc);
    const saved = await convexCall('mutation', 'transcripts:add', {
      text: cleanText,
      ...(ownerFeed && Number.isSafeInteger(at) && at > 0 ? { capturedAt: at } : {}),
      language: String(language || 'auto'),
      model: String(model || 'typebridge'),
      source: String(source || 'typebridge-desktop'),
    });
    recordSuccess();
    return saved;
  }

  async function listTranscripts({ limit = 50, unprocessedOnly = false } = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    const bounded = Math.min(Math.max(Number(limit) || 50, 1), 200);
    if (prof.mode === 'supabase') {
      const table = prof.supabaseTable || 'transcripts';
      const filter = unprocessedOnly ? '&is_processed=eq.false' : '';
      return supabaseCall('GET', `${table}?select=*&order=created_at.desc&limit=${bounded}${filter}`);
    }
    if (prof.mode === 'webhook') return [];
    return convexCall('query', 'transcripts:list', {
      limit: bounded,
      unprocessedOnly: Boolean(unprocessedOnly),
    });
  }

  async function searchTranscripts({ source = 'typebridge-desktop', query = '', limit = 20 } = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    const bounded = Math.min(Math.max(Number(limit) || 20, 1), 30);
    if (prof.mode === 'supabase') {
      const table = prof.supabaseTable || 'transcripts';
      const q = encodeURIComponent(String(query || '').trim());
      const src = encodeURIComponent(String(source || 'typebridge-desktop'));
      return supabaseCall('GET', `${table}?select=*&source=eq.${src}&text=ilike.*${q}*&order=created_at.desc&limit=${bounded}`);
    }
    if (prof.mode === 'webhook') return [];
    return convexCall('query', 'transcripts:searchSummaries', {
      source,
      query,
      limit: bounded,
    });
  }

  async function syncHistoryItems(historyItems = [], onSynced = null) {
    const scope = captureSyncScope();
    if (!scope) return { synced: 0, skipped: historyItems.length, configured: false };
    const acc = currentAccount();
    const prof = getProfile(acc);
    let synced = 0;
    for (const item of historyItems.slice()) {
      if (!item || /^phone(?:$|[-_])/i.test(item.source || '') || item.status === 'failed' || item.cloudId) continue;
      const text = (item.output || item.transcript || '').trim();
      if (!text) continue;
      const modelName = item.candidates?.[0]?.model || (Array.isArray(item.providers) ? item.providers.join('+') : 'typebridge');
      const sourceLabel = 'typebridge-desktop';
      try {
        const cloudRow = await pushTranscript({
          text,
          language: item.language || 'he',
          model: modelName,
          source: sourceLabel,
          capturedAt: item.createdAt,
        }, scope);
        item.cloudId = cloudRow?.id || cloudRow?._id || 'synced';
        item.cloudSyncedAt = cloudRow?.created_at || new Date().toISOString();
        synced++;
        if (typeof onSynced === 'function') onSynced(item);
      } catch (err) {
        if (err?.code === 'SYNC_DESTINATION_CHANGED') return { synced, error: err.code, status: getStatus() };
        prof.lastError = err?.message || 'SYNC_FAILED';
        break;
      }
    }
    return { synced, status: getStatus() };
  }

  async function testConnection() {
    const acc = currentAccount();
    const prof = getProfile(acc);
    const url = displayTargetUrl(acc, prof);
    if (!isProfileConfigured(acc, prof)) {
      return { ok: false, mode: prof.mode, targetUrl: url, error: 'CLOUD_NOT_CONFIGURED' };
    }
    try {
      if (prof.mode === 'supabase') {
        const table = prof.supabaseTable || 'transcripts';
        await supabaseCall('GET', `${table}?select=id&limit=1`);
        return { ok: true, mode: 'supabase', targetUrl: prof.supabaseUrl };
      }
      if (prof.mode === 'webhook') {
        const headers = { 'content-type': 'application/json' };
        if (prof.webhookSecret) headers.authorization = `Bearer ${prof.webhookSecret}`;
        const response = await secureFetch(prof.webhookUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ event: 'typebridge.ping', timestamp: new Date().toISOString() }),
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`WEBHOOK_HTTP_${response.status}`);
        return { ok: true, mode: 'webhook', targetUrl: url };
      }
      await convexCall('query', 'transcripts:list', { limit: 1 });
      return { ok: true, mode: 'convex', targetUrl: url };
    } catch (err) {
      const msg = err?.message || 'CONNECTION_FAILED';
      prof.lastError = msg;
      return {
        ok: false,
        mode: prof.mode,
        targetUrl: url,
        error: msg,
        ...(prof.mode === 'supabase' ? { sql: SUPABASE_TRANSCRIPTS_SQL } : {}),
      };
    }
  }

  function disconnect() {
    activeDeviceFlowToken += 1;
    pendingConvexOAuth.clear();
    const acc = currentAccount();
    const prof = getProfile(acc);
    const keepAutoSync = prof.autoSync;
    const keepMode = prof.mode;
    Object.assign(prof, emptyProfile(), {
      mode: keepMode,
      autoSync: keepAutoSync,
      disconnected: true,
      authState: 'idle',
    });
    persistConfig(acc);
    return getStatus();
  }

  function resolveConvexEndpoints(relayUrl = '') {
    return {
      convexApiBase: String(env.CONVEX_PROVISION_HOST || 'https://api.convex.dev').trim().replace(/\/$/, ''),
      convexAuthIssuer: String(env.CONVEX_AUTH_ISSUER || 'https://auth.convex.dev').trim().replace(/\/$/, ''),
      relayBase: String(relayUrl || env.TYPEBRIDGE_OAUTH_RELAY_URL || env.TYPEBRIDGE_RELAY_URL || DEFAULT_OAUTH_RELAY)
        .trim()
        .replace(/\/$/, ''),
    };
  }

  async function convexApiJson(url, method, token, body = undefined) {
    const headers = { authorization: `Bearer ${token}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await secureFetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20000),
    });
    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(parsed?.message || parsed?.error || `CONVEX_PLATFORM_HTTP_${res.status}`);
    }
    return parsed;
  }

  async function deploy2Request(deploymentUrl, deployKey, endpoint, payload, useBrotli = true) {
    const headers = {
      authorization: `Convex ${deployKey}`,
      'content-type': 'application/json',
      'Convex-Client': 'npm-cli-1.35.0',
    };
    let body = JSON.stringify(payload);
    if (useBrotli) {
      headers['content-encoding'] = 'br';
      body = brotliCompressSync(Buffer.from(body, 'utf8'));
    }
    const res = await secureFetch(`${deploymentUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(30000),
    });
    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(parsed?.message || parsed?.error || `CONVEX_DEPLOY2_HTTP_${res.status}`);
    }
    return parsed;
  }

  async function pushTranscriptsSchema(deploymentUrl, deployKey) {
    const startPushRes = await deploy2Request(
      deploymentUrl,
      deployKey,
      '/api/deploy2/start_push',
      {
        ...STUDENT_CONVEX_PUSH_TEMPLATE,
        adminKey: deployKey,
        dryRun: false,
      },
      true
    );

    if (startPushRes?.schemaChange) {
      for (let attempt = 0; attempt < 15; attempt++) {
        const schemaStatus = await deploy2Request(
          deploymentUrl,
          deployKey,
          '/api/deploy2/wait_for_schema',
          {
            adminKey: deployKey,
            schemaChange: startPushRes.schemaChange,
            timeoutMs: 10000,
            dryRun: false,
          },
          false
        );
        if (schemaStatus?.type === 'complete') break;
        if (schemaStatus?.type === 'failed') {
          throw new Error(schemaStatus?.error || 'CONVEX_SCHEMA_VALIDATION_FAILED');
        }
      }
    }

    await deploy2Request(
      deploymentUrl,
      deployKey,
      '/api/deploy2/finish_push',
      {
        adminKey: deployKey,
        startPush: startPushRes,
        dryRun: false,
        message: 'TypeBridge auto-provision',
      },
      true
    );
  }

  async function fetchEligibleTeams(convexApiBase, token) {
    let raw = null;
    try {
      raw = await convexApiJson(`${convexApiBase}/api/teams`, 'GET', token);
    } catch {
      raw = await convexApiJson(`${convexApiBase}/api/dashboard/teams`, 'GET', token);
    }
    const list = Array.isArray(raw) ? raw : (raw?.teams || raw?.items || []);
    const excludedId = operatorSetting('TYPEBRIDGE_EXCLUDED_TEAM_ID', env);
    const excludedSlug = operatorSetting('TYPEBRIDGE_EXCLUDED_TEAM_SLUG', env);
    return list.filter(t => (!excludedId || String(t.id) !== excludedId) && (!excludedSlug || t.slug !== excludedSlug));
  }

  async function provisionFromManagementToken(managementToken, { targetProjectId = null, accountSnapshot = null } = {}) {
    const acc = accountSnapshot || currentAccount();
    const prof = getProfile(acc);
    const { convexApiBase } = resolveConvexEndpoints();
    if (!managementToken) throw new Error('MISSING_CONVEX_MANAGEMENT_TOKEN');

    prof.managementToken = managementToken;
    prof.authState = 'provisioning';
    prof.lastError = '';

    const details = await convexApiJson(`${convexApiBase}/v1/token_details`, 'GET', managementToken);
    if (details?.teamId && String(details.teamId) === operatorSetting('TYPEBRIDGE_EXCLUDED_TEAM_ID', env)) {
      throw new ProviderError('FORBIDDEN_CONVEX_TEAM', 403);
    }

    let teamId = details?.teamId || null;
    let projectId = targetProjectId || details?.projectId || null;
    let projectName = 'TypeBridge Transcripts';
    let deploymentName = '';
    let deploymentUrl = '';

    if (!projectId && !teamId) {
      const teams = await fetchEligibleTeams(convexApiBase, managementToken);
      if (teams.length === 0) throw new Error('NO_ELIGIBLE_CONVEX_TEAM');
      teamId = teams[0].id;
    }

    if (!projectId) {
      const projectsPayload = await convexApiJson(`${convexApiBase}/v1/teams/${teamId}/projects`, 'GET', managementToken);
      const projects = Array.isArray(projectsPayload) ? projectsPayload : (projectsPayload?.items || []);
      const existing = projects.find(p => p.slug === 'typebridge-transcripts' || p.name === 'TypeBridge Transcripts');
      if (existing) {
        projectId = existing.id;
        projectName = existing.name || projectName;
      } else {
        const created = await convexApiJson(`${convexApiBase}/v1/teams/${teamId}/create_project`, 'POST', managementToken, {
          projectName: 'TypeBridge Transcripts',
          deploymentType: 'prod',
        });
        projectId = created?.projectId ?? created?.id;
        deploymentName = String(created?.deploymentName || '');
        deploymentUrl = normalizeConvexUrl(created?.deploymentUrl || '', deploymentName);
        if (!projectId) throw new Error('CONVEX_PROJECT_CREATE_FAILED');
      }
    }

    if (!deploymentName || !deploymentUrl) {
      const depsPayload = await convexApiJson(`${convexApiBase}/v1/projects/${projectId}/list_deployments`, 'GET', managementToken);
      const deps = Array.isArray(depsPayload) ? depsPayload : (depsPayload?.items || []);
      let chosen = deps.find(d => d.deploymentType === 'prod') || deps[0];
      if (!chosen) {
        chosen = await convexApiJson(`${convexApiBase}/v1/projects/${projectId}/create_deployment`, 'POST', managementToken, {
          deploymentType: 'prod',
        });
      }
      deploymentName = String(chosen?.name || chosen?.deploymentName || '');
      deploymentUrl = normalizeConvexUrl(chosen?.deploymentUrl || chosen?.url || '', deploymentName);
    }

    if (!deploymentName || !deploymentUrl) throw new Error('CONVEX_DEPLOYMENT_UNAVAILABLE');
    assertDatabaseAllowed(deploymentUrl, acc);

    const keyPayload = await convexApiJson(`${convexApiBase}/v1/deployments/${deploymentName}/create_deploy_key`, 'POST', managementToken, {
      name: 'TypeBridge',
    });
    const deployKey = String(keyPayload?.deployKey || '');
    if (!deployKey) throw new Error('CONVEX_DEPLOY_KEY_FAILED');

    if (!isOwnerConvexUrl(deploymentUrl, acc)) {
      await pushTranscriptsSchema(deploymentUrl, deployKey);
    }

    prof.mode = 'convex';
    prof.convexUrl = deploymentUrl;
    prof.deployKey = deployKey;
    prof.accessToken = '';
    prof.managementToken = managementToken;
    prof.projectName = projectName;
    prof.deploymentName = deploymentName;
    prof.authState = 'connected';
    prof.userCode = '';
    prof.verificationUri = '';
    prof.disconnected = false;
    prof.lastError = '';
    persistConfig(acc);
    return getStatus();
  }

  async function pollDeviceAuthorization({ flowToken, deviceCode, intervalMs, expiresInSec, convexAuthIssuer, convexApiBase, accountSnapshot }) {
    const deadline = Date.now() + Math.min(Math.max(Number(expiresInSec) || 300, 30), 900) * 1000;
    const waitMs = Math.max(Number(intervalMs) || 3000, 50);
    const prof = getProfile(accountSnapshot);

    try {
      while (flowToken === activeDeviceFlowToken && Date.now() < deadline) {
        await new Promise(resolve => {
          const t = setTimeout(resolve, waitMs);
          if (typeof t.unref === 'function') t.unref();
        });
        if (flowToken !== activeDeviceFlowToken) return;

        const tokenRes = await secureFetch(`${convexAuthIssuer}/oauth2/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            client_id: CONVEX_CLI_CLIENT_ID,
            device_code: deviceCode,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const tokenPayload = await tokenRes.json().catch(() => null);
        if (tokenRes.ok && tokenPayload?.access_token) {
          const pat = await convexApiJson(`${convexApiBase}/v1/create_personal_access_token`, 'POST', tokenPayload.access_token, {
            name: 'TypeBridge',
          });
          if (!pat?.accessToken) throw new Error('CONVEX_PAT_FAILED');
          await provisionFromManagementToken(pat.accessToken, { accountSnapshot });
          return;
        }
        const errCode = tokenPayload?.error || '';
        if (errCode === 'authorization_pending' || errCode === 'slow_down') continue;
        if (errCode) throw new Error(errCode);
        if (!tokenRes.ok) throw new Error(`CONVEX_DEVICE_TOKEN_HTTP_${tokenRes.status}`);
      }
      if (flowToken === activeDeviceFlowToken && prof.authState !== 'connected') {
        prof.authState = 'error';
        prof.lastError = 'DEVICE_AUTH_TIMEOUT';
      }
    } catch (err) {
      if (flowToken === activeDeviceFlowToken) {
        prof.authState = 'error';
        prof.lastError = err?.message || 'CONVEX_CONNECT_FAILED';
      }
    }
  }

  async function startConvexConnect({ port = 4318, relayUrl = '' } = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    const { convexApiBase, convexAuthIssuer, relayBase } = resolveConvexEndpoints(relayUrl);

    let useOAuthRelay = false;
    if (env.CONVEX_CONNECT_MODE !== 'device') {
      try {
        const healthRes = await secureFetch(`${relayBase}/health`, { signal: AbortSignal.timeout(5000) });
        const health = await healthRes.json().catch(() => null);
        useOAuthRelay = Boolean(healthRes.ok && health?.oauth?.convex === true);
      } catch {
        useOAuthRelay = false;
      }
    }

    if (useOAuthRelay) {
      const numericPort = Number(port);
      if (!Number.isInteger(numericPort) || numericPort < 1024 || numericPort > 65535) {
        throw new Error('INVALID_CALLBACK_PORT');
      }
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const oauthState = randomBytes(24).toString('base64url');
      pendingConvexOAuth.set(oauthState, {
        verifier,
        relayBase,
        expiresAt: Date.now() + 600_000,
        accountSnapshot: acc,
      });
      prof.authState = 'pending_browser';
      prof.lastError = '';
      const authUrl = new URL(`${relayBase}/oauth/convex/start`);
      authUrl.searchParams.set('port', String(numericPort));
      authUrl.searchParams.set('state', oauthState);
      authUrl.searchParams.set('challenge', challenge);
      return { mode: 'oauth', authUrl: authUrl.toString(), state: oauthState };
    }

    const devRes = await secureFetch(`${convexAuthIssuer}/oauth2/device_authorization`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CONVEX_CLI_CLIENT_ID,
        scope: 'openid profile email',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const devData = await devRes.json().catch(() => null);
    if (!devRes.ok || !devData?.device_code) {
      throw new Error(devData?.error || `CONVEX_DEVICE_AUTH_HTTP_${devRes.status}`);
    }

    const verificationUri = String(devData.verification_uri_complete || devData.verification_uri || '');
    const userCode = String(devData.user_code || '');
    prof.authState = 'pending_browser';
    prof.userCode = userCode;
    prof.verificationUri = verificationUri;
    prof.lastError = '';

    const flowToken = ++activeDeviceFlowToken;
    const intervalOverride = Number(env.CONVEX_POLL_INTERVAL_MS);
    const intervalMs = Number.isFinite(intervalOverride) && intervalOverride > 0
      ? intervalOverride
      : Math.max(Number(devData.interval) || 3, 2) * 1000;

    void pollDeviceAuthorization({
      flowToken,
      deviceCode: devData.device_code,
      intervalMs,
      expiresInSec: Number(devData.expires_in) || Math.round(DEFAULT_POLL_TIMEOUT_MS / 1000),
      convexAuthIssuer,
      convexApiBase,
      accountSnapshot: acc,
    });

    return {
      mode: 'device',
      authUrl: verificationUri,
      userCode,
      verificationUri,
      expiresIn: Number(devData.expires_in) || 300,
    };
  }

  async function completeConvexOAuthCallback({ state: oauthState = '', ticket = '', error = '' } = {}) {
    const pending = oauthState ? pendingConvexOAuth.get(oauthState) : null;
    if (oauthState) pendingConvexOAuth.delete(oauthState);
    if (!pending || Date.now() > pending.expiresAt) {
      throw new Error('INVALID_OAUTH_STATE');
    }
    const acc = pending.accountSnapshot || currentAccount();
    const prof = getProfile(acc);
    if (error) {
      prof.authState = 'error';
      prof.lastError = String(error);
      throw new Error(prof.lastError);
    }
    if (!ticket) {
      prof.authState = 'error';
      prof.lastError = 'MISSING_OAUTH_TICKET';
      throw new Error('MISSING_OAUTH_TICKET');
    }

    const redeemRes = await secureFetch(`${pending.relayBase}/oauth/ticket/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket, verifier: pending.verifier }),
      signal: AbortSignal.timeout(15000),
    });
    const redeemPayload = await redeemRes.json().catch(() => null);
    if (!redeemRes.ok || !redeemPayload?.ok || redeemPayload?.data?.provider !== 'convex' || !redeemPayload?.data?.accessToken) {
      prof.authState = 'error';
      prof.lastError = redeemPayload?.error || `OAUTH_REDEEM_HTTP_${redeemRes.status}`;
      throw new Error(prof.lastError);
    }

    return provisionFromManagementToken(redeemPayload.data.accessToken, { accountSnapshot: acc });
  }

  async function listConvexProjects() {
    const acc = currentAccount();
    const prof = getProfile(acc);
    if (!prof.managementToken) throw new Error('CONVEX_NOT_AUTHORIZED');
    const { convexApiBase } = resolveConvexEndpoints();
    const teams = await fetchEligibleTeams(convexApiBase, prof.managementToken);
    const out = [];
    for (const team of teams) {
      const payload = await convexApiJson(`${convexApiBase}/v1/teams/${team.id}/projects`, 'GET', prof.managementToken);
      const projects = Array.isArray(payload) ? payload : (payload?.items || []);
      for (const proj of projects) {
        out.push({
          id: proj.id,
          name: proj.name || proj.slug,
          slug: proj.slug || '',
          teamId: team.id,
          teamName: team.name || team.slug || String(team.id),
        });
      }
    }
    return out;
  }

  async function selectConvexProject({ projectId } = {}) {
    const acc = currentAccount();
    const prof = getProfile(acc);
    if (!prof.managementToken) throw new Error('CONVEX_NOT_AUTHORIZED');
    if (!projectId) throw new ProviderError('MISSING_PROJECT_ID', 400);
    return provisionFromManagementToken(prof.managementToken, { targetProjectId: projectId, accountSnapshot: acc });
  }

  return {
    configure,
    isConfigured,
    getStatus,
    pushTranscript,
    captureSyncScope,
    listTranscripts,
    searchTranscripts,
    syncHistoryItems,
    testConnection,
    disconnect,
    startConvexConnect,
    completeConvexOAuthCallback,
    provisionFromManagementToken,
    listConvexProjects,
    selectConvexProject,
  };
}
