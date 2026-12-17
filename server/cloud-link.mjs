import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, openAsBlob, readFileSync, writeFileSync } from 'node:fs';
import { connectRelay, loadIdentity, relayOrigin } from './remote.mjs';
import { newIdentity, openRequest, openResponse, sealRequest } from './crypto.mjs';
import os from 'node:os';
import path from 'node:path';
import { ProviderError } from './providers.mjs';
import { splitTextIntoJudgeChunks } from './pipeline.mjs';

export const DEFAULT_CLOUD_URL = 'https://typebridge-cloud.vercel.app';
const CLOUD_GUEST_MAX_INLINE_BYTES = 3 * 1024 * 1024;
// Hosted transcription of an uploaded recording may run up to the Cloud function limit (300 s).
const CLOUD_UPLOADED_TRANSCRIBE_TIMEOUT_MS = 320_000;
// Upload time allowance: at least 200 KB per second.
const CLOUD_UPLOAD_MIN_BYTES_PER_MS = 200;
const OAUTH_TTL_MS = 10 * 60 * 1000;
const POLL_MIN_INTERVAL_MS = 850;
const DEVICES_REFRESH_INTERVAL_MS = 6000;
const CAPABILITIES_REFRESH_INTERVAL_MS = 60_000;
const VALID_GUEST_TTLS = new Set(['3h', '24h', 'permanent']);

function base64Url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

function sha256Base64Url(value) {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

function normalizeOrigin(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

export function parseGuestInviteInput(rawInput, expectedCloudOrigin = '') {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) throw new ProviderError('INVALID_PAIR_CODE', 400);

  let dataParam = '';
  let directInvite = '';

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    let parsedUrl;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      throw new ProviderError('INVALID_PAIR_CODE', 400);
    }
    dataParam = String(parsedUrl.searchParams.get('data') || '').trim();
    directInvite = String(parsedUrl.searchParams.get('invite') || '').trim();
  } else if (trimmed.startsWith('tb_inv_')) {
    directInvite = trimmed;
  } else {
    dataParam = trimmed;
  }

  if (dataParam) {
    let decodedObj = null;
    try {
      const normalizedB64 = dataParam.replace(/-/g, '+').replace(/_/g, '/');
      const jsonText = Buffer.from(normalizedB64, 'base64').toString('utf8');
      decodedObj = JSON.parse(jsonText);
    } catch {
      throw new ProviderError('INVALID_PAIR_CODE', 400);
    }
    if (!decodedObj || typeof decodedObj !== 'object') {
      throw new ProviderError('INVALID_PAIR_CODE', 400);
    }
    if (decodedObj.v === 1 && !decodedObj.invite) {
      throw new ProviderError('CLOUD_INVITE_REQUIRED', 400);
    }
    const invite = String(decodedObj.invite || '').trim();
    if (!invite.startsWith('tb_inv_')) {
      throw new ProviderError('INVALID_PAIR_CODE', 400);
    }
    const inviteOrigin = normalizeOrigin(decodedObj.cloudUrl || '');
    const expectedOrigin = normalizeOrigin(expectedCloudOrigin || '');
    if (inviteOrigin && expectedOrigin && inviteOrigin !== expectedOrigin) {
      throw new ProviderError('CLOUD_ORIGIN_MISMATCH', 400);
    }
    return {
      invite,
      cloudUrl: String(decodedObj.cloudUrl || '').trim(),
      hostDeviceId: String(decodedObj.hostDeviceId || '').trim(),
      hostName: String(decodedObj.hostName || '').trim(),
      defaultTtl: VALID_GUEST_TTLS.has(decodedObj.defaultTtl) ? decodedObj.defaultTtl : '3h',
      expiresAt: typeof decodedObj.expiresAt === 'number' ? decodedObj.expiresAt : 0,
    };
  }

  if (directInvite && directInvite.startsWith('tb_inv_') && directInvite.length >= 16) {
    return {
      invite: directInvite,
      cloudUrl: '',
      hostDeviceId: '',
      hostName: '',
      defaultTtl: '3h',
      expiresAt: 0,
    };
  }

  throw new ProviderError('INVALID_PAIR_CODE', 400);
}

function loadOrCreateKey(keyFile) {
  if (!keyFile) return randomBytes(32);
  if (existsSync(keyFile)) {
    try {
      const buf = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64');
      if (buf.length === 32) return buf;
    } catch { /* Regenerate invalid key cleanly below. */ }
  }
  const key = randomBytes(32);
  mkdirSync(path.dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, key.toString('base64'), { mode: 0o600 });
  return key;
}

function encryptToken(token, key) {
  if (!token) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
}

function decryptToken(payload, key) {
  if (!payload || typeof payload !== 'string') return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ct = Buffer.from(parts[2], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function createCloudLink({
  cloudUrl = '',
  dataDirectory = '',
  fetcher = fetch,
  hostName = os.hostname() || 'TypeBridge Desktop',
  onAccountSync = null,
  now = () => Date.now(),
} = {}) {
  const base = String(cloudUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return {
      isEnabled: () => false,
      getStatus: () => ({
        enabled: false,
        cloudUrl: '',
        connected: false,
        installationId: '',
        device: null,
        account: null,
        devices: [],
        hostedGuests: [],
        guestTarget: null,
        lastError: '',
        fastPaste: { connected: false },
      }),
      setFastDeliveryHandler: () => {},
      stopFastChannel: () => {},
      startGoogleSignIn: () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      completeGoogleCallback: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      ensureHostRegistered: async () => '',
      poll: async () => ({ jobs: [] }),
      isCloudDelivery: () => false,
      ack: async () => null,
      refreshDevices: async () => ({ enabled: false, cloudUrl: '', connected: false, devices: [], hostedGuests: [], guestTarget: null }),
      createGuestInvite: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      claimGuestInvite: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      leaveGuestTarget: async () => ({ enabled: false, cloudUrl: '', connected: false, devices: [], hostedGuests: [], guestTarget: null }),
      disconnectGuest: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      revokeCloudDevice: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      sendToDevice: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      canUseCloudProviders: () => false,
      isSignedInDesktop: () => false,
      getHostedProcessingConsent: () => ({ available: false, enabled: false }),
      captureHostedProcessingScope: () => null,
      setHostedProcessingAllowed: enabled => {
        if (enabled) throw new ProviderError('CLOUD_NOT_CONFIGURED', 409);
        return { available: false, enabled: false };
      },
      getCloudCapabilities: () => ({ available: false, providers: [], judge: null }),
      transcribeViaCloud: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      rewriteViaCloud: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      speechViaCloud: async () => { throw new ProviderError('CLOUD_LINK_DISABLED', 400); },
      learnFromEdit: async () => [],
      logout: async () => null,
    };
  }

  const stateFile = dataDirectory ? path.join(dataDirectory, 'cloud-link.json') : '';
  const keyFile = dataDirectory ? path.join(dataDirectory, 'cloud-link.key') : '';
  const secretKey = dataDirectory ? loadOrCreateKey(keyFile) : randomBytes(32);

  let identityPromise;
  let keyRegisteredFor = '';
  function deliveryIdentity() {
    identityPromise ??= dataDirectory ? loadIdentity(path.join(dataDirectory, 'delivery-keys')) : Promise.resolve(newIdentity());
    return identityPromise;
  }
  async function registerDeliveryKey() {
    if (keyRegisteredFor === deviceToken) return;
    const token = deviceToken;
    const identity = await deliveryIdentity();
    await callApi('/api/cloud/devices/key', { method: 'POST', body: { publicKey: identity.publicKey } });
    keyRegisteredFor = token;
  }

  // Direct fast-paste tunnel: a WebSocket on the relay room of this desktop's delivery key.
  // Senders post one sealed envelope to that room and get the paste receipt back in the same request.
  const FAST_TICKET_MAX_AGE_MS = 11 * 60 * 1000;
  let fastHandler = null;
  let fastStop = null;
  let fastStarting = null;
  let fastConnected = false;
  let fastKey = null;
  let fastDeviceId = '';
  let fastRetryAt = 0;

  function setFastDeliveryHandler(fn) {
    fastHandler = typeof fn === 'function' ? fn : null;
  }

  function stopFastChannel() {
    try { fastStop?.(); } catch { /* Socket already closed. */ }
    fastStop = null;
    fastConnected = false;
    fastKey = null;
    fastDeviceId = '';
  }

  async function refreshFastKey() {
    const res = await callApi('/api/cloud/devices/fast-key', { method: 'POST', body: {}, timeoutMs: 8000 });
    const key = Buffer.from(String(res?.key || ''), 'base64url');
    if (key.length !== 32) throw new ProviderError('FAST_PASTE_UNAVAILABLE', 503);
    fastKey = key;
    fastDeviceId = String(res.deviceId || device?.id || '');
    return relayOrigin(String(res.relay || ''));
  }

  function fastTicketValid(ticket, recipient) {
    if (!fastKey || !ticket || typeof ticket !== 'object' || ticket.v !== 1) return false;
    const exp = Number(ticket.exp);
    const sender = String(ticket.sender || '');
    const senderName = String(ticket.senderName || '');
    if (!Number.isSafeInteger(exp) || exp <= now() || exp - now() > FAST_TICKET_MAX_AGE_MS) return false;
    if (!/^(dev|guest):[A-Za-z0-9_-]{1,80}$/.test(sender) || senderName.length > 100) return false;
    const expected = createHmac('sha256', fastKey).update(`v1|${sender}|${recipient}|${exp}|${senderName}`).digest();
    let supplied;
    try { supplied = Buffer.from(String(ticket.sig || ''), 'base64url'); } catch { return false; }
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }

  async function handleFastRequest(request) {
    if (!request || typeof request !== 'object') return { status: 400, body: { error: 'INVALID_REQUEST' } };
    const id = String(request.id || '');
    const text = request.text;
    const recipient = String(device?.id || fastDeviceId || '');
    if (!/^[a-zA-Z0-9-]{8,80}$/.test(id) || typeof text !== 'string' || !text.trim() || text.length > 2_000_000) {
      return { status: 400, body: { error: 'INVALID_REQUEST' } };
    }
    if (!recipient || String(request.recipient || '') !== recipient) return { status: 403, body: { error: 'WRONG_RECIPIENT' } };
    let valid = fastTicketValid(request.ticket, recipient);
    if (!valid) {
      // The signing key is stable per device; refresh once in case this desktop re-registered.
      try { await refreshFastKey(); valid = fastTicketValid(request.ticket, recipient); } catch { valid = false; }
    }
    if (!valid) return { status: 401, body: { error: 'INVALID_TICKET' } };
    if (!fastHandler) return { status: 503, body: { error: 'FAST_PASTE_UNAVAILABLE' } };
    const result = await fastHandler({ id, text, senderName: String(request.ticket.senderName || '') });
    return {
      status: 200,
      body: {
        id,
        requestId: id,
        state: String(result?.state || 'uncertain'),
        reason: String(result?.reason || ''),
        targetId: recipient,
        targetName: String(device?.name || hostName || ''),
        fast: true,
      },
    };
  }

  function ensureFastChannel() {
    if (fastStop || fastStarting || !fastHandler || !deviceToken || !device?.id) return;
    if (typeof globalThis.WebSocket !== 'function' || now() < fastRetryAt) return;
    fastStarting = (async () => {
      try {
        const identity = await deliveryIdentity();
        const relay = await refreshFastKey();
        fastStop = connectRelay({
          identity,
          relay,
          handleRequest: handleFastRequest,
          onStatus: (state) => { fastConnected = Boolean(state?.connected); },
        });
      } catch {
        fastRetryAt = now() + 60_000;
      } finally {
        fastStarting = null;
      }
    })();
  }

  async function sendFast(target, payload, waitMs) {
    const fast = target?.fast;
    if (!fast?.ticket || !/^[a-f0-9]{64}$/.test(String(fast.room || '')) || typeof target.publicKey !== 'string') return null;
    const expectedRoom = createHash('sha256').update(Buffer.from(target.publicKey, 'base64url')).digest('hex');
    if (expectedRoom !== fast.room) return null;
    const relay = relayOrigin(String(fast.relay || ''));
    const { key, envelope } = sealRequest(target.publicKey, { ...payload, ticket: fast.ticket });
    const res = await fetcher(`${relay}/room/${fast.room}/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(envelope),
      redirect: 'error',
      signal: AbortSignal.timeout(Math.max(6000, Number(waitMs || 4500) + 4000)),
    });
    if (!res.ok) return null;
    const opened = openResponse(key, await res.json());
    if (opened?.status !== 200 || !opened.body?.state) return null;
    return opened.body;
  }
  let installationId = `tb-desk-${randomUUID()}`;
  let deviceToken = '';
  let approvedProcessingScope = '';
  let processingConsentRevision = 0;
  let device = null;
  let account = null;
  let devices = [];
  let hostedGuests = [];
  let guestTargetToken = '';
  let guestTarget = null;
  let connected = false;
  let lastError = '';
  let lastPollAt = 0;
  let lastDevicesRefreshAt = 0;
  let lastCapabilitiesRefreshAt = 0;
  let cloudCapabilities = { providers: [], judge: null };
  let pendingOAuth = null;
  let pollInFlight = null;
  const claimedCloudIds = new Set();

  if (stateFile && existsSync(stateFile)) {
    try {
      const saved = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (typeof saved?.installationId === 'string' && saved.installationId.length >= 6) {
        installationId = saved.installationId;
      }
      if (!saved?.cloudUrl || saved.cloudUrl === base) {
        approvedProcessingScope = String(saved?.approvedProcessingScope || '');
        deviceToken = decryptToken(saved?.tokenEnc || '', secretKey);
        device = saved?.device || null;
        account = saved?.account || null;
        guestTargetToken = decryptToken(saved?.guestTokenEnc || '', secretKey);
        guestTarget = saved?.guestTarget && typeof saved.guestTarget === 'object' ? saved.guestTarget : null;
        if (!guestTargetToken || (guestTarget?.expiresAt && now() >= guestTarget.expiresAt)) {
          guestTargetToken = '';
          guestTarget = null;
        }
      }
    } catch { /* Start with fresh state if persisted JSON cannot be parsed. */ }
  }

  function persist() {
    if (!stateFile) return;
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({
      installationId,
      cloudUrl: base,
      approvedProcessingScope,
      device,
      account,
      tokenEnc: encryptToken(deviceToken, secretKey),
      guestTokenEnc: encryptToken(guestTargetToken, secretKey),
      guestTarget,
      updatedAt: new Date(now()).toISOString(),
    }, null, 2), { mode: 0o600 });
  }

  function clearGuestTargetState() {
    if (!guestTargetToken && !guestTarget) return;
    guestTargetToken = '';
    guestTarget = null;
    persist();
  }

  function getActiveGuestTarget() {
    if (!guestTargetToken || !guestTarget) return null;
    if (guestTarget.revokedAt) {
      clearGuestTargetState();
      return null;
    }
    if (typeof guestTarget.expiresAt === 'number' && guestTarget.expiresAt > 0 && now() >= guestTarget.expiresAt) {
      clearGuestTargetState();
      return null;
    }
    return {
      active: true,
      sessionId: String(guestTarget.sessionId || ''),
      hostDeviceId: String(guestTarget.hostDeviceId || ''),
      hostName: String(guestTarget.hostName || 'TypeBridge Desktop'),
      ttlKind: String(guestTarget.ttlKind || '3h'),
      createdAt: Number(guestTarget.createdAt || 0),
      expiresAt: typeof guestTarget.expiresAt === 'number' ? guestTarget.expiresAt : null,
      hostOnline: guestTarget.hostOnline !== false,
    };
  }

  function clearSessionState({ clearAccount = true, clearGuestTarget = false } = {}) {
    deviceToken = '';
    device = null;
    if (clearAccount) account = null;
    if (clearGuestTarget) {
      guestTargetToken = '';
      guestTarget = null;
    }
    devices = [];
    hostedGuests = [];
    connected = false;
    lastDevicesRefreshAt = 0;
    claimedCloudIds.clear();
    stopFastChannel();
    persist();
  }

  async function callApi(route, { method = 'GET', body = null, bearer = deviceToken, extraHeaders = null, timeoutMs = 15000, redirect = 'follow' } = {}) {
    const headers = { accept: 'application/json' };
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (extraHeaders && typeof extraHeaders === 'object') {
      for (const [k, v] of Object.entries(extraHeaders)) {
        if (v) headers[k] = String(v);
      }
    }
    let payload;
    if (body !== null && method !== 'GET') {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetcher(`${base}${route}`, {
      method,
      headers,
      body: payload,
      redirect,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const code = data?.error || `CLOUD_HTTP_${res.status}`;
      const err = new ProviderError(code, res.status, Array.isArray(data?.providerErrors) ? data.providerErrors : undefined);
      throw err;
    }
    return data || {};
  }

  function resolveCloudBillingAuth() {
    if (deviceToken && account?.signedIn) {
      return { bearer: deviceToken, useGuest: false };
    }
    const activeGuest = getActiveGuestTarget();
    if (guestTargetToken && activeGuest?.active) {
      return { bearer: guestTargetToken, useGuest: true };
    }
    return null;
  }

  function processingScope(auth) {
    if (!auth) return '';
    return createHash('sha256').update(JSON.stringify([base, auth.useGuest, auth.bearer])).digest('hex');
  }

  function getHostedProcessingConsent() {
    const scope = processingScope(resolveCloudBillingAuth());
    return { available: Boolean(scope), enabled: Boolean(scope && scope === approvedProcessingScope) };
  }

  function setHostedProcessingAllowed(enabled) {
    const scope = processingScope(resolveCloudBillingAuth());
    if (enabled && !scope) throw new ProviderError('CLOUD_NOT_CONFIGURED', 409);
    const nextScope = enabled ? scope : '';
    if (nextScope !== approvedProcessingScope) processingConsentRevision++;
    approvedProcessingScope = nextScope;
    persist();
    return getHostedProcessingConsent();
  }

  function captureHostedProcessingScope() {
    const scope = processingScope(resolveCloudBillingAuth());
    return scope && scope === approvedProcessingScope ? { scope, revision: processingConsentRevision } : null;
  }

  function requireHostedProcessingAuth(expected) {
    const auth = resolveCloudBillingAuth();
    if (!auth) throw new ProviderError('CLOUD_NOT_CONFIGURED', 409);
    if (!expected || expected.revision !== processingConsentRevision || expected.scope !== approvedProcessingScope ||
        expected.scope !== processingScope(auth)) throw new ProviderError('HOSTED_PROCESSING_CONSENT_REQUIRED', 403);
    return auth;
  }

  function canUseCloudProviders() {
    return Boolean(resolveCloudBillingAuth());
  }

  function isSignedInDesktop() {
    return Boolean(deviceToken && account?.signedIn);
  }

  async function refreshCloudCapabilities(force = false) {
    const authCtx = resolveCloudBillingAuth();
    if (!authCtx) {
      cloudCapabilities = { providers: [], judge: null };
      return cloudCapabilities;
    }
    if (!force && lastCapabilitiesRefreshAt > 0 && now() - lastCapabilitiesRefreshAt < CAPABILITIES_REFRESH_INTERVAL_MS && cloudCapabilities.providers.length > 0) {
      return cloudCapabilities;
    }
    try {
      const st = await callApi('/api/status', {
        method: 'GET',
        bearer: authCtx.bearer,
        timeoutMs: 10000,
      });
      lastCapabilitiesRefreshAt = now();
      if (Array.isArray(st.providers)) {
        cloudCapabilities = {
          providers: st.providers,
          judge: st.judge || null,
        };
      }
    } catch {
      // Keep cached capabilities on transient network errors
    }
    return cloudCapabilities;
  }

  function getCloudCapabilities() {
    const available = canUseCloudProviders();
    if (!available) return { available: false, providers: [], judge: null };
    if (cloudCapabilities.providers.length === 0 && lastCapabilitiesRefreshAt === 0) {
      void refreshCloudCapabilities().catch(() => {});
    }
    return {
      available: true,
      providers: cloudCapabilities.providers,
      judge: cloudCapabilities.judge,
    };
  }

  function getStatus() {
    return {
      enabled: true,
      cloudUrl: base,
      connected,
      installationId,
      hasToken: Boolean(deviceToken),
      device,
      account,
      devices,
      hostedGuests,
      guestTarget: getActiveGuestTarget(),
      lastError,
      fastPaste: { connected: fastConnected },
    };
  }

  async function ensureHostRegistered() {
    if (deviceToken) {
      await registerDeliveryKey().catch(() => {});
      return deviceToken;
    }
    const register = () => callApi('/api/cloud/devices/register-host', {
      method: 'POST', bearer: '', body: { installationId, name: hostName },
    });
    let data;
    try {
      data = await register();
    } catch (error) {
      if (error.code !== 'INSTALLATION_IN_USE') throw error;
      installationId = 'tb-desk-' + randomUUID();
      persist();
      data = await register();
    }
    if (data.token) deviceToken = String(data.token);
    if (data.device) device = data.device;
    if (data.account) account = data.account;
    connected = true;
    lastError = '';
    persist();
    await registerDeliveryKey().catch(() => {});
    return deviceToken;
  }

  function startGoogleSignIn({ loopbackPort }) {
    if (!Number.isInteger(loopbackPort) || loopbackPort < 1024 || loopbackPort > 65535) {
      throw new ProviderError('INVALID_CALLBACK_PORT', 400);
    }
    const verifier = base64Url(randomBytes(32));
    const challenge = sha256Base64Url(verifier);
    const state = base64Url(randomBytes(24));
    pendingOAuth = { state, verifier, createdAt: now() };

    const authUrl = new URL(`${base}/api/auth/google/start`);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('challenge', challenge);
    authUrl.searchParams.set('platform', 'desktop');
    authUrl.searchParams.set('loopbackPort', String(loopbackPort));
    return { authUrl: authUrl.toString(), state };
  }

  async function refreshDevices() {
    const activeGuestBefore = getActiveGuestTarget();
    if (!deviceToken && !activeGuestBefore) return getStatus();
    try {
      const data = await callApi('/api/cloud/devices', {
        method: 'GET',
        bearer: deviceToken || guestTargetToken,
        extraHeaders: deviceToken && guestTargetToken ? { 'x-typebridge-guest-token': guestTargetToken } : null,
        timeoutMs: 10000,
      });
      if (deviceToken) {
        devices = Array.isArray(data.devices) ? data.devices : [];
        hostedGuests = Array.isArray(data.hostedGuests) ? data.hostedGuests : [];
      }
      if (guestTargetToken) {
        if (data.activeGuest?.active) {
          guestTarget = {
            ...guestTarget,
            ...data.activeGuest,
          };
          persist();
        } else {
          clearGuestTargetState();
        }
      }
      connected = true;
      lastError = '';
      lastDevicesRefreshAt = now();
      void refreshCloudCapabilities().catch(() => {});
    } catch (err) {
      if (!deviceToken && guestTargetToken && (err?.status === 401 || err?.status === 403)) {
        clearGuestTargetState();
      } else {
        throw err;
      }
    }
    return getStatus();
  }

  async function completeGoogleCallback({ state, error }) {
    if (error) {
      lastError = String(error);
      throw new Error(lastError);
    }
    const pending = pendingOAuth;
    pendingOAuth = null;
    if (!pending || !state || pending.state !== state || now() - pending.createdAt > OAUTH_TTL_MS) {
      lastError = 'OAUTH_STATE_INVALID';
      throw new Error(lastError);
    }
    const data = await callApi('/api/auth/google/complete', {
      method: 'POST',
      bearer: deviceToken,
      body: {
        state,
        verifier: pending.verifier,
        installationId,
        kind: 'desktop',
        name: hostName,
      },
      timeoutMs: 20000,
    });
    if (!data?.ok || !data?.token) {
      lastError = data?.error || 'CLOUD_AUTH_COMPLETE_FAILED';
      throw new Error(lastError);
    }
    deviceToken = String(data.token);
    device = data.device || null;
    account = data.account || null;
    connected = true;
    lastError = '';
    persist();
    await registerDeliveryKey().catch(() => {});
    await refreshDevices().catch(() => {});
    await refreshCloudCapabilities(true).catch(() => {});
    if (typeof onAccountSync === 'function' && account) {
      await onAccountSync(account);
    }
    return account;
  }

  async function poll({ paused = false } = {}) {
    if (!deviceToken) {
      if (guestTargetToken && (lastDevicesRefreshAt === 0 || now() - lastDevicesRefreshAt >= DEVICES_REFRESH_INTERVAL_MS)) {
        lastDevicesRefreshAt = now();
        void refreshDevices().catch(() => {});
      }
      return { jobs: [] };
    }
    if (pollInFlight) return pollInFlight;
    const elapsed = now() - lastPollAt;
    if (lastPollAt > 0 && elapsed < POLL_MIN_INTERVAL_MS && claimedCloudIds.size === 0) {
      return { jobs: [] };
    }
    pollInFlight = (async () => {
      try {
        lastPollAt = now();
        await registerDeliveryKey();
        const data = await callApi('/api/cloud/devices/poll', {
          method: 'POST',
          body: { paused: Boolean(paused) },
          timeoutMs: 8000,
        });
        connected = true;
        lastError = '';
        ensureFastChannel();
        const jobs = [];
        for (const job of data.jobs || []) {
          if (!job?.id) continue;
          if (job.envelope) {
            try {
              const { request } = openRequest((await deliveryIdentity()).privateKey, job.envelope);
              if (request.id !== job.id || request.recipient !== String(device.id) || typeof request.text !== 'string') throw new Error();
              job.text = request.text;
            } catch { await ack({ id: job.id, state: 'blocked', reason: 'INVALID_ENVELOPE' }); continue; }
          }
          claimedCloudIds.add(String(job.id));
          jobs.push(job);
        }
        if (lastDevicesRefreshAt === 0 || now() - lastDevicesRefreshAt >= DEVICES_REFRESH_INTERVAL_MS) {
          lastDevicesRefreshAt = now();
          void refreshDevices().catch(() => {});
        }
        return { jobs };
      } catch (err) {
        if (err?.status === 401 || err?.code === 'UNAUTHORIZED') {
          const hadSignedAccount = Boolean(account?.signedIn);
          clearSessionState({ clearAccount: true });
          lastError = 'UNAUTHORIZED';
          if (hadSignedAccount && typeof onAccountSync === 'function') {
            await onAccountSync({ signedIn: false }).catch(() => {});
          }
        } else {
          connected = false;
          lastError = err?.code || err?.message || 'CLOUD_POLL_FAILED';
        }
        return { jobs: [] };
      } finally {
        pollInFlight = null;
      }
    })();
    return pollInFlight;
  }

  function isCloudDelivery(id) {
    return Boolean(id && claimedCloudIds.has(String(id)));
  }

  async function ack({ id, state, reason = '' }) {
    const requestId = String(id || '');
    claimedCloudIds.delete(requestId);
    if (!deviceToken) throw new ProviderError('UNAUTHORIZED', 401);
    return callApi('/api/cloud/devices/ack', {
      method: 'POST',
      body: { id: requestId, state, reason },
      timeoutMs: 10000,
    });
  }

  async function createGuestInvite({ defaultTtl = '3h', hostName: customHost = '' } = {}) {
    await ensureHostRegistered();
    const body = { defaultTtl, hostName: String(customHost || hostName || 'TypeBridge Desktop').trim() };
    try {
      const inviteRes = await callApi('/api/cloud/pair/invite', { method: 'POST', body });
      await refreshDevices().catch(() => {});
      return inviteRes;
    } catch (err) {
      if (err?.status === 401) {
        clearSessionState({ clearAccount: true });
        await ensureHostRegistered();
        const retryRes = await callApi('/api/cloud/pair/invite', { method: 'POST', body });
        await refreshDevices().catch(() => {});
        return retryRes;
      }
      throw err;
    }
  }

  async function claimGuestInvite({ inviteInput = '', ttl = '' } = {}) {
    const parsed = parseGuestInviteInput(inviteInput, base);
    const effectiveTtl = VALID_GUEST_TTLS.has(ttl) ? ttl : parsed.defaultTtl;
    const claimed = await callApi('/api/cloud/pair/claim', {
      method: 'POST',
      bearer: deviceToken || '',
      body: {
        invite: parsed.invite,
        ttl: effectiveTtl,
        installationId,
        name: String(hostName || 'TypeBridge Desktop').trim().slice(0, 100),
      },
      timeoutMs: 15000,
    });
    if (!claimed?.ok || !claimed?.guestToken || !claimed?.session) {
      throw new ProviderError('INVALID_PAIR_CODE', 400);
    }
    guestTargetToken = String(claimed.guestToken);
    guestTarget = {
      ...claimed.session,
      hostName: claimed.session.hostName || parsed.hostName || 'TypeBridge Desktop',
      hostOnline: claimed.session.hostOnline !== false,
    };
    connected = true;
    lastError = '';
    persist();
    return {
      ok: true,
      guestTarget: getActiveGuestTarget(),
      status: getStatus(),
    };
  }

  async function leaveGuestTarget() {
    if (guestTargetToken) {
      const sessionId = guestTarget?.sessionId ? String(guestTarget.sessionId) : '';
      await callApi('/api/cloud/guest/disconnect', {
        method: 'POST',
        bearer: guestTargetToken,
        body: sessionId ? { sessionId } : {},
        timeoutMs: 10000,
      }).catch(() => {});
    }
    clearGuestTargetState();
    return getStatus();
  }

  async function disconnectGuest({ sessionId = '' } = {}) {
    if (!deviceToken) throw new ProviderError('UNAUTHORIZED', 401);
    const res = await callApi('/api/cloud/guest/disconnect', {
      method: 'POST',
      body: sessionId ? { sessionId: String(sessionId) } : {},
    });
    await refreshDevices().catch(() => {});
    return res;
  }

  async function revokeCloudDevice({ deviceId }) {
    if (!deviceToken) throw new ProviderError('UNAUTHORIZED', 401);
    const res = await callApi('/api/cloud/devices/revoke', {
      method: 'POST',
      body: { deviceId: String(deviceId || '') },
    });
    await refreshDevices().catch(() => {});
    return res;
  }

  async function sendToDevice({ requestId, text, desktopTargetId = '', useGuest = false, waitMs = 4500 }) {
    const wantsGuest = Boolean(useGuest);
    let bearer = deviceToken;
    if (wantsGuest) {
      const activeGuest = getActiveGuestTarget();
      if (!guestTargetToken || !activeGuest?.active) {
        throw new ProviderError('GUEST_SESSION_NOT_FOUND', 404);
      }
      bearer = guestTargetToken;
    } else if (!deviceToken) {
      throw new ProviderError('UNAUTHORIZED', 401);
    }

    try {
      const target = await callApi('/api/cloud/delivery-target', {
        method: 'POST',
        bearer,
        body: wantsGuest ? { useGuest: true } : { desktopTargetId, useGuest: false },
      });
      const recipient = target.id;
      // A pending recording may outlive the guest pairing shown at capture time.
      // Check before either the fast channel or the encrypted queue receives text.
      if ((desktopTargetId && desktopTargetId !== recipient) || (wantsGuest && bearer !== guestTargetToken)) {
        throw new ProviderError('DELIVERY_TARGET_CHANGED', 409);
      }
      const payload = { id: requestId, recipient, text };
      if (target.fast) {
        try {
          const fastResult = await sendFast(target, payload, waitMs);
          if (fastResult) return fastResult;
        } catch { /* Fall back to the queued cloud delivery below with the same request ID. */ }
      }
      const { envelope } = sealRequest(target.publicKey, payload);
      const retryTag = createHmac('sha256', secretKey).update(JSON.stringify(payload)).digest('hex');
      return await callApi('/api/desktop/send', {
        method: 'POST',
        bearer,
        body: {
          requestId,
          envelope,
          retryTag,
          recipient,
          desktopTargetId: recipient,
          useGuest: wantsGuest,
          waitMs,
        },
        timeoutMs: Math.max(12000, Number(waitMs || 4500) + 5500),
      });
    } catch (err) {
      if (wantsGuest && (err?.code === 'GUEST_SESSION_REVOKED' || err?.code === 'GUEST_SESSION_EXPIRED' || err?.code === 'GUEST_SESSION_NOT_FOUND')) {
        clearGuestTargetState();
      }
      throw err;
    }
  }

  function makeChunkRequestId(baseId, idx) {
    const cleanBase = String(baseId || 'cloud-req').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 62) || 'cloud-req';
    const candidate = `${cleanBase}-s${idx}`;
    return candidate.length >= 8 ? candidate : `tb-${candidate}-0000`;
  }

  function isRetryableCloudError(err) {
    if (!err) return false;
    if ([400, 401, 402, 403, 413].includes(err.status)) return false;
    return true;
  }

  async function speechViaCloud(path, body, hostedScope) {
    if (!['/api/speech/ticket', '/api/speech/resolve'].includes(path)) throw new ProviderError('NOT_FOUND', 404);
    const result = await callApi(path, {
      method: 'POST', redirect: 'error', bearer: requireHostedProcessingAuth(hostedScope).bearer, body,
      timeoutMs: path.endsWith('/ticket') || body.mode === 'dictation' ? 4000 : 50000,
    });
    requireHostedProcessingAuth(hostedScope);
    return result;
  }

  async function rewriteViaCloud(input, { postTransform, hostedScope = captureHostedProcessingScope() } = {}) {
    requireHostedProcessingAuth(hostedScope);
    const started = performance.now();
    const text = String(input.text || '');
    const chunks = splitTextIntoJudgeChunks(text, 9000);
    if (!chunks.length) throw new ProviderError('INVALID_TEXT', 400);

    const results = new Array(chunks.length);
    let nextIdx = 0;
    let firstErr = null;
    const workerCount = Math.min(2, chunks.length);

    async function worker() {
      while (!firstErr) {
        const idx = nextIdx++;
        if (idx >= chunks.length) break;
        const piece = chunks[idx];
        const reqId = chunks.length === 1 ? input.requestId : makeChunkRequestId(input.requestId, idx);
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await callApi('/api/rewrite', {
              method: 'POST', redirect: 'error',
              bearer: requireHostedProcessingAuth(hostedScope).bearer,
              timeoutMs: 55000,
              body: {
                requestId: reqId,
                text: piece.text,
                mode: input.mode || 'polish',
                language: input.language || 'auto',
                targetLanguage: input.targetLanguage || 'en',
                context: input.context || '',
                presetId: input.presetId || '',
                presetPrompt: input.presetPrompt || '',
                ...(input.translationEngine ? { translationEngine: input.translationEngine } : {}),
                appContext: input.appContext || null,
                dictionaryTerms: input.dictionaryTerms || [],
              },
            });
            results[idx] = res;
            break;
          } catch (err) {
            if (attempt === 1 || !isRetryableCloudError(err)) {
              firstErr = err;
              break;
            }
          }
        }
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (firstErr) throw firstErr;
    requireHostedProcessingAuth(hostedScope);

    let mergedOutput = '';
    const uncertainties = [];
    const corrections = [];
    for (let i = 0; i < results.length; i++) {
      const r = results[i] || {};
      const sep = i === 0 ? '' : (chunks[i - 1]?.joiner ?? ' ');
      const outPiece = String(r.output || chunks[i].text).trim();
      mergedOutput += (mergedOutput ? sep : '') + outPiece;
      for (const u of r.uncertainties || []) {
        if (typeof u === 'string' && u.trim() && uncertainties.length < 200) uncertainties.push(u.trim());
      }
      for (const c of r.corrections || []) {
        if (typeof c === 'string' && c.trim() && corrections.length < 200) corrections.push(c.trim());
      }
    }

    let finalOutput = mergedOutput.replace(/[\u2013\u2014]/g, '-');
    if (typeof postTransform === 'function') {
      finalOutput = String(postTransform(finalOutput)).replace(/[\u2013\u2014]/g, '-');
    }

    return {
      requestId: input.requestId,
      mode: input.mode || 'polish',
      original: text,
      output: finalOutput,
      uncertainties,
      corrections,
      needsReview: uncertainties.length > 0,
      latencyMs: Math.round(performance.now() - started),
      judge: results[0]?.judge || cloudCapabilities.judge || { provider: 'cloud', model: 'typebridge-cloud' },
    };
  }

  async function uploadRecordingForCloud(input, hostedScope, totalBytes) {
    let upload;
    try {
      upload = await callApi('/api/transcribe/upload', {
        method: 'POST', redirect: 'error',
        bearer: requireHostedProcessingAuth(hostedScope).bearer,
        timeoutMs: 20000,
        body: { sizeBytes: totalBytes, mimeType: input.mimeType },
      });
    } catch (err) {
      // An older Cloud without temporary storage keeps the previous size limit.
      if (err?.status === 404 || err?.code === 'LARGE_AUDIO_UNAVAILABLE') throw new ProviderError('AUDIO_TOO_LARGE_FOR_PROVIDER', 413);
      throw err;
    }
    if (typeof upload?.uploadUrl !== 'string' || !upload.uploadUrl.startsWith('https://')
      || typeof upload.pathname !== 'string' || !upload.pathname) throw new ProviderError('CLOUD_UPLOAD_FAILED', 502);
    const body = input.audioFilePath
      ? await openAsBlob(input.audioFilePath, { type: input.mimeType })
      : new Blob([input.audio], { type: input.mimeType });
    requireHostedProcessingAuth(hostedScope);
    let res;
    try {
      res = await fetcher(upload.uploadUrl, {
        method: 'PUT', redirect: 'error',
        headers: upload.headers || {},
        body,
        signal: AbortSignal.timeout(10 * 60_000 + Math.ceil(totalBytes / CLOUD_UPLOAD_MIN_BYTES_PER_MS)),
      });
    } catch {
      throw new ProviderError('CLOUD_UPLOAD_FAILED', 502);
    }
    if (!res.ok) throw new ProviderError('CLOUD_UPLOAD_FAILED', 502);
    return upload.pathname;
  }

  async function transcribeViaCloud(input, { postTransform, hostedScope = captureHostedProcessingScope() } = {}) {
    requireHostedProcessingAuth(hostedScope);
    const totalBytes = input.audioSizeBytes || (Buffer.isBuffer(input.audio) ? input.audio.length : 0);
    // The Cloud accepts small recordings inline. Longer ones are uploaded whole to the Cloud's
    // private temporary storage and transcribed from there, never split.
    const viaUpload = totalBytes > CLOUD_GUEST_MAX_INLINE_BYTES;
    let audioField;
    if (viaUpload) {
      audioField = { audioBlobPathname: await uploadRecordingForCloud(input, hostedScope, totalBytes) };
    } else {
      const rawAudio = Buffer.isBuffer(input.audio)
        ? input.audio
        : (input.audioFilePath ? readFileSync(input.audioFilePath) : null);
      if (!rawAudio?.length) throw new ProviderError('INVALID_AUDIO', 400);
      audioField = { audioBase64: rawAudio.toString('base64') };
    }

    let singleRes = null;
    let lastErr = null;
    // An uploaded recording is deleted once the Cloud has tried it, so it cannot be sent twice.
    const attempts = viaUpload ? 1 : 2;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const authCtx = requireHostedProcessingAuth(hostedScope);
        singleRes = await callApi('/api/transcribe', {
          method: 'POST', redirect: 'error',
          bearer: authCtx.bearer,
          timeoutMs: viaUpload ? CLOUD_UPLOADED_TRANSCRIBE_TIMEOUT_MS : 55000,
          body: {
            requestId: input.requestId,
            ...audioField,
            mimeType: input.mimeType,
            mode: input.mode || 'dictation',
            language: input.language || 'he',
            targetLanguage: input.targetLanguage || 'en',
            context: input.context || '',
            providers: input.providers || [],
            deliverToDesktop: false,
            appContext: input.appContext || null,
            presetId: input.presetId || '',
            presetPrompt: input.presetPrompt || '',
            dictionaryTerms: input.dictionaryTerms || [],
            stripWakePhrase: Boolean(input.stripWakePhrase),
            stripStopPhrase: Boolean(input.stripStopPhrase),
            wakePhrase: input.wakePhrase || '',
            stopPhrase: input.stopPhrase || '',
            casualStyle: input.casualStyle || 'clean',
            useGuest: authCtx.useGuest,
            source: 'desktop',
          },
        });
        break;
      } catch (err) {
        lastErr = err;
        if (attempt === attempts - 1 || !isRetryableCloudError(err)) throw err;
      }
    }
    if (!singleRes) throw lastErr || new ProviderError('PROCESSING_FAILED', 502);
    requireHostedProcessingAuth(hostedScope);
    let transcript = String(singleRes.transcript || '').replace(/[\u2013\u2014]/g, '-');
    let output = String(singleRes.output ?? transcript).replace(/[\u2013\u2014]/g, '-');
    if (typeof postTransform === 'function' && !singleRes.emptyAfterVoiceCommandStrip) {
      transcript = String(postTransform(transcript)).replace(/[\u2013\u2014]/g, '-');
      output = String(postTransform(output)).replace(/[\u2013\u2014]/g, '-');
    }
    return {
      ...singleRes,
      requestId: input.requestId,
      transcript,
      output,
    };
  }

  async function learnFromEdit(originalText, editedText) {
    if (!deviceToken || !account?.signedIn || !account.isOwner) return [];
    if (typeof originalText !== 'string' || typeof editedText !== 'string' || originalText === editedText) return [];
    try {
      const { decisions } = await callApi('/api/dictionary/learn-edit', {
        method: 'POST', body: { originalText, editedText }, timeoutMs: 9000, redirect: 'error',
      });
      return Array.isArray(decisions)
        ? decisions.filter(item => item?.learn === true && typeof item.term === 'string' && typeof item.replacement === 'string')
        : [];
    } catch {
      return [];
    }
  }

  async function logout() {
    const bearer = deviceToken;
    approvedProcessingScope = '';
    processingConsentRevision++;
    clearSessionState({ clearAccount: true });
    if (bearer) {
      await callApi('/api/account/logout', { method: 'POST', bearer, body: {}, timeoutMs: 8000 }).catch(() => {});
    }
    return { ok: true };
  }

  return {
    isEnabled: () => true,
    getStatus,
    setFastDeliveryHandler,
    stopFastChannel,
    ensureHostRegistered,
    startGoogleSignIn,
    completeGoogleCallback,
    poll,
    isCloudDelivery,
    ack,
    refreshDevices,
    createGuestInvite,
    claimGuestInvite,
    leaveGuestTarget,
    disconnectGuest,
    revokeCloudDevice,
    sendToDevice,
    canUseCloudProviders,
    isSignedInDesktop,
    getHostedProcessingConsent,
    captureHostedProcessingScope,
    setHostedProcessingAllowed,
    getCloudCapabilities,
    refreshCloudCapabilities,
    transcribeViaCloud,
    rewriteViaCloud,
    speechViaCloud,
    learnFromEdit,
    logout,
  };
}
