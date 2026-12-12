import { googleProfileKey, legacyGoogleProfiles } from './auth.mjs';
import { isBlockedGemini, isManagedGemini, operatorSetting } from './operator-settings.mjs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { profileKeyReader, writePrivateJson } from './private-profile.mjs';
import path from 'node:path';
import { supportedEfforts, selectableTiers } from './model-options.mjs';

const KEY_NAMES = ['openai', 'vercelGateway', 'elevenlabs', 'gemini', 'qwen'];
const VALID_ROUTES = new Set(['auto', 'openai', 'vercel-gateway']);
const GEMINI_POLICY = ['TYPEBRIDGE_GEMINI_ALLOWED_ITEM', 'TYPEBRIDGE_GEMINI_ALLOWED_PROJECT', 'TYPEBRIDGE_GEMINI_BLOCKED_ITEM'];
const GEMINI_BUNDLE = ['GEMINI_API_KEY', 'GEMINI_CREDENTIAL_SCOPE', 'GEMINI_CREDENTIAL_ITEM_ID', 'GEMINI_CREDENTIAL_PROJECT_ID', ...GEMINI_POLICY];

function conflictsWithPolicy(source, policy) {
  const item = source.GEMINI_CREDENTIAL_ITEM_ID;
  const project = source.GEMINI_CREDENTIAL_PROJECT_ID;
  const allowedItem = String(policy.TYPEBRIDGE_GEMINI_ALLOWED_ITEM || '').trim();
  const allowedProject = String(policy.TYPEBRIDGE_GEMINI_ALLOWED_PROJECT || '').trim();
  return isBlockedGemini(source, String(policy.TYPEBRIDGE_GEMINI_BLOCKED_ITEM || '').trim())
    || (item && allowedItem && item !== allowedItem)
    || (project && allowedProject && project !== allowedProject);
}

function verifiedGeminiBundle(source, policy, imported) {
  // null is a policy denial. An empty bundle means this source has no usable key.
  if (conflictsWithPolicy(source, policy) || (imported && conflictsWithPolicy(source, source))) return null;
  if (!source.GEMINI_API_KEY) return {};
  const bundle = { ...Object.fromEntries(GEMINI_BUNDLE.filter(k => source[k]).map(k => [k, source[k]])), ...policy };
  if (source.GEMINI_CREDENTIAL_SCOPE === 'user_supplied') {
    if (imported && (policy.TYPEBRIDGE_GEMINI_ALLOWED_ITEM || policy.TYPEBRIDGE_GEMINI_ALLOWED_PROJECT)) return null;
    return bundle;
  }
  return isManagedGemini(bundle) ? bundle : {};
}

function selectDesktopGemini(local, cloud, savedKey, isolated) {
  const policy = Object.fromEntries(GEMINI_POLICY.map(k => [k, operatorSetting(k, local)]).filter(([, v]) => v));
  const device = verifiedGeminiBundle(local, policy, false);
  const imported = verifiedGeminiBundle(cloud, policy, true);
  // Hosted ASR can fall back to Gemini, even for a request naming another engine.
  // With device policy, require an independently eligible account bootstrap for that route.
  const allowHosted = device !== null && imported !== null && (Boolean(imported.GEMINI_API_KEY)
    || (!cloud.GEMINI_API_KEY && !Object.keys(policy).length));
  if (device === null) return { bundle: {}, allowHosted };
  if (savedKey) return { bundle: { GEMINI_API_KEY: savedKey, GEMINI_CREDENTIAL_SCOPE: 'user_supplied' }, allowHosted };
  return { bundle: !isolated && device.GEMINI_API_KEY ? device : (imported || {}), allowHosted };
}

export function sanitizeModelSettings(source = {}, current = {}) {
  const next = { ...current };
  const nested = source?.modelSettings && typeof source.modelSettings === 'object' ? source.modelSettings : {};
  const pick = (key) => (source[key] !== undefined ? source[key] : nested[key]);

  const rawModel = pick('translationModel');
  if (rawModel === null) delete next.translationModel;
  else if (typeof rawModel === 'string') {
    const m = rawModel.trim();
    if (/^[a-zA-Z0-9._/-]{3,80}$/.test(m)) next.translationModel = m;
  }

  const rawEffort = pick('translationEffort');
  if (rawEffort === null) delete next.translationEffort;
  else if (typeof rawEffort === 'string') {
    const e = rawEffort.trim().toLowerCase();
    if (supportedEfforts.has(e)) next.translationEffort = e;
  }

  const rawSpeed = pick('translationSpeed');
  if (rawSpeed === null) delete next.translationSpeed;
  else if (typeof rawSpeed === 'string') {
    const s = rawSpeed.trim().toLowerCase();
    if (selectableTiers.has(s)) next.translationSpeed = s;
  }

  const rawRoute = pick('judgeRoute');
  if (rawRoute === null) delete next.judgeRoute;
  else if (typeof rawRoute === 'string') {
    const r = rawRoute.trim().toLowerCase();
    if (VALID_ROUTES.has(r)) next.judgeRoute = r;
  }

  return next;
}

export function applySavedModelEnv(saved = {}, target = {}) {
  if (saved.vercelGateway) target.VERCEL_AI_GATEWAY_API_KEY = saved.vercelGateway;
  if (saved.translationEffort && supportedEfforts.has(saved.translationEffort)) {
    target.SOL_TRANSLATE_REASONING_EFFORT = saved.translationEffort;
  }
  if (saved.translationSpeed && selectableTiers.has(saved.translationSpeed)) {
    target.SOL_SERVICE_TIER = saved.translationSpeed;
  }
  if (saved.judgeRoute && VALID_ROUTES.has(saved.judgeRoute) && saved.judgeRoute !== 'auto') {
    target.SOL_ROUTE = saved.judgeRoute;
  }
  if (saved.translationModel && /^[a-zA-Z0-9._/-]{3,80}$/.test(saved.translationModel)) {
    if (saved.translationModel.startsWith('gemini-')) {
      target.JUDGE_PROVIDER = 'gemini';
      target.GEMINI_JUDGE_MODEL = saved.translationModel;
    } else {
      target.SOL_MODEL = saved.translationModel;
      if (target.OPENAI_API_KEY || target.VERCEL_AI_GATEWAY_API_KEY || target.AI_GATEWAY_API_KEY) {
        target.JUDGE_PROVIDER = 'sol';
      }
    }
  }
  return target;
}

export function buildModelSettingsView(saved = {}, mergedEnv = {}) {
  const openAiConfigured = Boolean(mergedEnv.OPENAI_API_KEY);
  const vercelGatewayConfigured = Boolean(mergedEnv.VERCEL_AI_GATEWAY_API_KEY || mergedEnv.AI_GATEWAY_API_KEY);
  return {
    connected: openAiConfigured || vercelGatewayConfigured,
    openAiConfigured,
    vercelGatewayConfigured,
    translationModel: saved.translationModel || mergedEnv.SOL_MODEL || 'gpt-6.2-sol',
    translationEffort: saved.translationEffort || mergedEnv.SOL_TRANSLATE_REASONING_EFFORT || 'low',
    translationSpeed: saved.translationSpeed || mergedEnv.SOL_SERVICE_TIER || 'ultrafast',
    judgeRoute: saved.judgeRoute || mergedEnv.SOL_ROUTE || 'auto',
  };
}

export function createProviderKeyStore({ dataDirectory = '', env = process.env } = {}) {
  const legacy = legacyGoogleProfiles(env);
  const keysFile = dataDirectory ? path.join(dataDirectory, 'provider-keys.json') : '';
  const masterKeyFile = dataDirectory ? path.join(dataDirectory, '.keystore.key') : '';
  const ensureMasterKey = profileKeyReader(masterKeyFile);
  let profiles = {};
  let storeLocked = false;

  function encryptProfile(record) {
    const key = ensureMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64'),
    };
  }

  function decryptProfile(blob) {
    const key = ensureMasterKey(false);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_PROVIDER_PROFILE');
    return parsed;
  }

  if (keysFile && existsSync(keysFile)) {
    try {
      const disk = JSON.parse(readFileSync(keysFile, 'utf8'));
      if (!disk?.profiles || typeof disk.profiles !== 'object' || Array.isArray(disk.profiles)) throw new Error('INVALID_PROVIDER_STORE');
      for (const [id, blob] of Object.entries(disk.profiles)) profiles[id] = decryptProfile(blob);
    } catch {
      storeLocked = true;
      profiles = {};
    }
  }

  function persist(nextProfiles) {
    if (storeLocked) throw new Error('PROVIDER_KEYSTORE_UNAVAILABLE');
    if (!keysFile) return;
    const serialized = { version: 1, profiles: {} };
    for (const [id, record] of Object.entries(nextProfiles)) {
      serialized.profiles[id] = encryptProfile(record);
    }
    writePrivateJson(keysFile, serialized);
  }

  function readSaved(account) {
    const id = googleProfileKey(account);
    return id ? { ...(profiles[id] ?? profiles[legacy.get(id)] ?? {}) } : {};
  }

  function getProviderConfig(account, baseEnv = process.env, cloudEnv = {}) {
    const saved = readSaved(account);
    const isStudent = Boolean(account?.signedIn && !account?.isOwner);
    const { bundle, allowHosted } = selectDesktopGemini(baseEnv, cloudEnv, saved.gemini, isStudent);
    const merged = { ...cloudEnv, ...baseEnv };
    for (const k of GEMINI_BUNDLE) delete merged[k];

    let env = merged;
    if (isStudent) {
      env = {};
      for (const safeVar of ['GEMINI_MODEL', 'GEMINI_JUDGE_MODEL', 'OPENAI_TRANSCRIBE_MODEL', 'ELEVENLABS_MODEL', 'QWEN_API_URL', 'QWEN_MODEL', 'SOL_MODEL', 'SOL_REASONING_EFFORT', 'SOL_TRANSLATE_REASONING_EFFORT', 'SOL_SERVICE_TIER', 'HTTP_PROXY', 'HTTPS_PROXY']) {
        if (merged[safeVar]) env[safeVar] = merged[safeVar];
      }
    }
    if (saved.openai) env.OPENAI_API_KEY = saved.openai;
    if (saved.elevenlabs) env.ELEVENLABS_API_KEY = saved.elevenlabs;
    if (saved.qwen) {
      env.QWEN_API_KEY = env.DASHSCOPE_API_KEY = saved.qwen;
    }
    applySavedModelEnv(saved, env);
    if (isStudent) {
      for (const [k, v] of Object.entries(cloudEnv)) {
        if (!GEMINI_BUNDLE.includes(k) && !env[k]) env[k] = v;
      }
    }
    return { env: Object.assign(env, bundle), allowHosted };
  }

  function getKeyStatus(account, baseEnv = process.env, cloudEnv = {}) {
    const id = googleProfileKey(account);
    const saved = readSaved(account);
    const { env: merged } = getProviderConfig(account, baseEnv, cloudEnv);
    return {
      profileId: id,
      isolated: Boolean(account?.signedIn && !account?.isOwner),
      providers: {
        openai: { hasSavedKey: Boolean(saved.openai), configured: Boolean(merged.OPENAI_API_KEY) },
        vercelGateway: { hasSavedKey: Boolean(saved.vercelGateway), configured: Boolean(merged.VERCEL_AI_GATEWAY_API_KEY || merged.AI_GATEWAY_API_KEY) },
        elevenlabs: { hasSavedKey: Boolean(saved.elevenlabs), configured: Boolean(merged.ELEVENLABS_API_KEY) },
        gemini: { hasSavedKey: Boolean(saved.gemini), configured: Boolean(merged.GEMINI_API_KEY) },
        qwen: { hasSavedKey: Boolean(saved.qwen), configured: Boolean(merged.DASHSCOPE_API_KEY || merged.QWEN_API_KEY) },
      },
      modelSettings: buildModelSettingsView(saved, merged),
    };
  }

  function saveKeys(account, input = {}, baseEnv = process.env) {
    const id = googleProfileKey(account);
    if (!id) throw new Error('VERIFIED_GOOGLE_SUBJECT_REQUIRED');
    let current = readSaved(account);
    const clearSet = new Set(Array.isArray(input.clear) ? input.clear.map(x => String(x || '').toLowerCase()) : []);
    const replaceAll = Boolean(input.replaceAll);

    for (const name of KEY_NAMES) {
      const lower = name.toLowerCase();
      if (clearSet.has(lower) || clearSet.has(name) || input[name] === null) {
        delete current[name];
        continue;
      }
      if (typeof input[name] === 'string') {
        const trimmed = input[name].trim();
        if (trimmed) {
          current[name] = trimmed;
        } else if (replaceAll) {
          delete current[name];
        }
      }
    }

    current = sanitizeModelSettings(input, current);
    const nextProfiles = { ...profiles, [id]: current };
    persist(nextProfiles);
    profiles = nextProfiles;
    return getKeyStatus(account, baseEnv);
  }

  return {
    profileId: googleProfileKey,
    saveKeys,
    getProviderConfig,
    getMergedEnv: (...args) => getProviderConfig(...args).env,
    getKeyStatus,
  };
}
