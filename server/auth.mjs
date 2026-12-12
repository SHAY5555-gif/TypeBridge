import { operatorSetting } from './operator-settings.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const OWNER_EMAIL = operatorSetting('OWNER_GOOGLE_EMAIL').toLowerCase();
// The subject is opaque and case sensitive. Both operator settings must match.
export function googleOwnerPolicy(ownerEmail, ownerSubject) {
  const email = String(ownerEmail || '').trim().toLowerCase();
  const subject = String(ownerSubject || '').trim();
  return (candidateEmail, candidateSubject) => Boolean(email && subject && subject !== 'typebridge:demo' && candidateSubject === subject &&
    typeof candidateEmail === 'string' && candidateEmail.trim().toLowerCase() === email);
}

export function googleProfileKey(account) {
  if (!account?.signedIn) return 'local_default';
  if (typeof account.sub !== 'string' || !account.sub.trim()) return '';
  return 'google-sub:' + createHash('sha256').update(account.sub).digest('hex');
}

// The private operator mapping authorizes access to older email-indexed profiles.
// An email returned by a new login cannot establish ownership of those records.
export function legacyGoogleProfiles(env) {
  const raw = operatorSetting('TYPEBRIDGE_LEGACY_GOOGLE_PROFILES', env);
  const keys = new Map();
  if (!raw) return keys;
  const bindings = JSON.parse(raw);
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw new Error('INVALID_LEGACY_GOOGLE_PROFILES');
  const usedEmails = new Set();
  for (const [subject, value] of Object.entries(bindings)) {
    const email = typeof value === 'string' && value.trim().toLowerCase();
    if (!subject.trim() || !email || !email.includes('@') || usedEmails.has(email)) throw new Error('INVALID_LEGACY_GOOGLE_PROFILES');
    usedEmails.add(email);
    keys.set(googleProfileKey({ signedIn: true, sub: subject }), 'google:' + email);
  }
  return keys;
}

export const DEFAULT_OAUTH_RELAY = operatorSetting('TYPEBRIDGE_OAUTH_RELAY_URL');

function emptyAccount() {
  return {
    signedIn: false,
    sub: '',
    email: '',
    name: '',
    picture: '',
    isOwner: false,
    connectedAt: '',
  };
}

export function createAccountManager({
  dataDirectory = '',
  env = process.env,
  fetcher = fetch,
  onChange = null,
} = {}) {
  const isOwner = googleOwnerPolicy(operatorSetting('OWNER_GOOGLE_EMAIL', env), operatorSetting('OWNER_GOOGLE_SUB', env));
  const accountFile = dataDirectory ? path.join(dataDirectory, 'account.json') : '';
  const pendingStates = new Map();
  let state = emptyAccount();
  let lastError = '';

  if (accountFile && existsSync(accountFile)) {
    try {
      const saved = JSON.parse(readFileSync(accountFile, 'utf8'));
      if (saved && saved.signedIn && typeof saved.email === 'string' && saved.email.trim()) {
        const email = saved.email.trim().toLowerCase();
        state = {
          signedIn: true,
          sub: typeof saved.sub === 'string' ? saved.sub : '',
          email,
          name: String(saved.name || email),
          picture: String(saved.picture || ''),
          isOwner: isOwner(email, saved.sub),
          connectedAt: String(saved.connectedAt || ''),
        };
      }
    } catch {
      // Ignore malformed account cache.
    }
  }

  function persist() {
    if (!accountFile) return;
    mkdirSync(path.dirname(accountFile), { recursive: true });
    try {
      writeFileSync(accountFile, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Ignore write failures.
    }
  }

  function getAccount() {
    return { ...state, lastError };
  }

  function pruneExpired() {
    const now = Date.now();
    for (const [key, entry] of pendingStates) {
      if (!entry || now > entry.expiresAt) pendingStates.delete(key);
    }
  }

  function resolveRelayBase(relayUrl) {
    return String(env.TYPEBRIDGE_OAUTH_RELAY_URL || DEFAULT_OAUTH_RELAY || relayUrl || env.TYPEBRIDGE_RELAY_URL)
      .trim()
      .replace(/\/$/, '');
  }

  function startGoogleSignIn({ port = 4318, relayUrl = '' } = {}) {
    pruneExpired();
    const numericPort = Number(port);
    if (!Number.isInteger(numericPort) || numericPort < 1024 || numericPort > 65535) {
      throw new Error('INVALID_CALLBACK_PORT');
    }
    const relayBase = resolveRelayBase(relayUrl);
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const oauthState = randomBytes(24).toString('base64url');
    pendingStates.set(oauthState, {
      verifier,
      relayBase,
      expiresAt: Date.now() + 600_000,
    });
    lastError = '';
    const authUrl = new URL(`${relayBase}/oauth/google/start`);
    authUrl.searchParams.set('port', String(numericPort));
    authUrl.searchParams.set('state', oauthState);
    authUrl.searchParams.set('challenge', challenge);
    return { authUrl: authUrl.toString(), state: oauthState };
  }

  async function completeGoogleCallback({ state: oauthState = '', ticket = '', error = '' } = {}) {
    pruneExpired();
    const pending = oauthState ? pendingStates.get(oauthState) : null;
    if (oauthState) pendingStates.delete(oauthState);
    if (!pending || Date.now() > pending.expiresAt) {
      lastError = 'INVALID_OAUTH_STATE';
      throw new Error('INVALID_OAUTH_STATE');
    }
    if (error) {
      lastError = String(error);
      throw new Error(lastError);
    }
    if (!ticket) {
      lastError = 'MISSING_OAUTH_TICKET';
      throw new Error('MISSING_OAUTH_TICKET');
    }

    const redeemRes = await fetcher(`${pending.relayBase}/oauth/ticket/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket, verifier: pending.verifier }),
      signal: AbortSignal.timeout(15000),
    });
    const redeemPayload = await redeemRes.json().catch(() => null);
    if (!redeemRes.ok || !redeemPayload?.ok || redeemPayload?.data?.provider !== 'google' || !redeemPayload?.data?.email || typeof redeemPayload.data.sub !== 'string' || !redeemPayload.data.sub.trim()) {
      lastError = redeemPayload?.error || `OAUTH_REDEEM_HTTP_${redeemRes.status}`;
      throw new Error(lastError);
    }

    const profile = redeemPayload.data;
    const email = String(profile.email).trim().toLowerCase();
    state = {
      signedIn: true,
      sub: typeof profile.sub === 'string' ? profile.sub : '',
      email,
      name: String(profile.name || email),
      picture: String(profile.picture || ''),
      isOwner: isOwner(email, profile.sub),
      connectedAt: String(profile.verifiedAt || new Date().toISOString()),
    };
    lastError = '';
    persist();
    if (typeof onChange === 'function') await onChange(getAccount());
    return getAccount();
  }

  async function applyVerifiedAccount(profile) {
    if (!profile || !profile.signedIn || !String(profile.email || '').trim()) {
      return signOut();
    }
    const email = String(profile.email).trim().toLowerCase();
    state = {
      signedIn: true,
      sub: typeof profile.sub === 'string' ? profile.sub : '',
      email,
      name: String(profile.name || email),
      picture: String(profile.picture || ''),
      isOwner: isOwner(email, profile.sub),
      connectedAt: String(profile.connectedAt || profile.verifiedAt || new Date().toISOString()),
    };
    lastError = '';
    persist();
    if (typeof onChange === 'function') await onChange(getAccount());
    return getAccount();
  }

  async function signOut() {
    state = emptyAccount();
    lastError = '';
    persist();
    if (typeof onChange === 'function') await onChange(getAccount());
    return getAccount();
  }

  return {
    getAccount,
    startGoogleSignIn,
    completeGoogleCallback,
    applyVerifiedAccount,
    signOut,
  };
}
