import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Only operator settings belong here. API requests cannot supply routing policy.
const file = process.env.TYPEBRIDGE_POLICY_FILE || (process.platform === 'win32' && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'TypeBridge', 'deployment-policy.json') : '');
let settings = {};
if (file && existsSync(file)) {
  try { settings = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('Cannot load private deployment policy.'); }
}

export function operatorSetting(name, env = process.env) {
  return String(env[name] || settings[name] || '').trim();
}

export function isManagedGemini(env) {
  return Boolean(env.GEMINI_CREDENTIAL_ITEM_ID && env.GEMINI_CREDENTIAL_PROJECT_ID)
    && env.GEMINI_CREDENTIAL_SCOPE === 'personal'
    && env.GEMINI_CREDENTIAL_ITEM_ID === operatorSetting('TYPEBRIDGE_GEMINI_ALLOWED_ITEM', env)
    && env.GEMINI_CREDENTIAL_PROJECT_ID === operatorSetting('TYPEBRIDGE_GEMINI_ALLOWED_PROJECT', env);
}

export function isBlockedGemini(env, blocked = operatorSetting('TYPEBRIDGE_GEMINI_BLOCKED_ITEM', env)) {
  return env.GEMINI_CREDENTIAL_SCOPE === 'av_design' || Boolean(blocked && env.GEMINI_CREDENTIAL_ITEM_ID === blocked);
}

export function assertProviderScope(env) {
  if (isBlockedGemini(env)) throw new Error('Blocked provider credential scope.');
}
