import { relayOrigin } from './remote.mjs';
import { assertProviderScope, isManagedGemini } from './operator-settings.mjs';
import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual } from 'node:crypto';
import { createProviders, ProviderError } from './providers.mjs';
import { modelOptions } from './model-options.mjs';
import { applySavedModelEnv, buildModelSettingsView, sanitizeModelSettings } from './provider-keys.mjs';
import { processRecording, validateInput } from './pipeline.mjs';
import { isRecordingPath } from './recording-store.mjs';
import { rewriteText, validateRewrite } from './rewrite.mjs';
import { mobileSpeech } from './speech-review.mjs';
import { DEFAULT_OAUTH_RELAY, OWNER_EMAIL, googleOwnerPolicy } from './auth.mjs';
import { createEditJudge, EDIT_DECISION_MODEL } from './edit-learning.mjs';

export const CLOUD_VERSION = '0.11.9';
export const DEFAULT_CLOUD_URL = 'https://typebridge-cloud.vercel.app';
const ONLINE_WINDOW_MS = 45_000;
const INVITE_TTL_MS = 10 * 60 * 1000;
const AUTH_TICKET_TTL_MS = 5 * 60 * 1000;
const RELAY_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_JSON_BYTES = 25 * 1024 * 1024;
const KEY_NAMES = ['openai', 'vercelGateway', 'elevenlabs', 'gemini', 'qwen'];
const VALID_TTLS = new Set(['3h', '24h', 'permanent']);
const TTL_MS = {
  '3h': 3 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  permanent: undefined,
};
const SAFE_MODEL_ENV_KEYS = [
  'GEMINI_MODEL',
  'GEMINI_JUDGE_MODEL',
  'OPENAI_TRANSCRIBE_MODEL',
  'ELEVENLABS_MODEL',
  'QWEN_API_URL',
  'QWEN_MODEL',
  'SOL_MODEL',
  'SOL_REASONING_EFFORT',
  'SOL_TRANSLATE_REASONING_EFFORT',
  'SOL_SERVICE_TIER',
];

function sha256Hex(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
}

function sha256Base64Url(value) {
  return createHash('sha256').update(String(value || '')).digest('base64url');
}

function randomToken(prefix, byteLen = 24) {
  return `${prefix}${randomBytes(byteLen).toString('base64url')}`;
}

function stripUndefined(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function deriveUserKey(secret, userId) {
  return createHash('sha256').update(`${secret}:userkeys:${userId}`).digest();
}

function encryptUserKeys(record, secret, userId) {
  const key = deriveUserKey(secret, userId);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptUserKeys(blob, secret, userId) {
  if (!blob?.iv || !blob?.tag || !blob?.data) return {};
  try {
    const key = deriveUserKey(secret, userId);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plain);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function signRelayState(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyRelayState(token, secret, currentMs) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expectedSig = createHmac('sha256', secret).update(parts[0]).digest('base64url');
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || currentMs > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildEffectiveEnv(user, savedKeys, ownerEnv) {
  assertProviderScope(ownerEnv);
  const isStudent = !user || !user.isOwner;
  if (isStudent) {
    const clean = {};
    for (const k of SAFE_MODEL_ENV_KEYS) {
      if (ownerEnv[k]) clean[k] = ownerEnv[k];
    }
    if (savedKeys.openai) clean.OPENAI_API_KEY = savedKeys.openai;
    if (savedKeys.elevenlabs) clean.ELEVENLABS_API_KEY = savedKeys.elevenlabs;
    if (savedKeys.qwen) {
      clean.QWEN_API_KEY = savedKeys.qwen;
      clean.DASHSCOPE_API_KEY = savedKeys.qwen;
    }
    if (savedKeys.gemini) {
      clean.GEMINI_API_KEY = savedKeys.gemini;
      clean.GEMINI_CREDENTIAL_SCOPE = 'user_supplied';
    }
    return applySavedModelEnv(savedKeys, clean);
  }

  const merged = { ...ownerEnv };
  if (savedKeys.openai) merged.OPENAI_API_KEY = savedKeys.openai;
  if (savedKeys.elevenlabs) merged.ELEVENLABS_API_KEY = savedKeys.elevenlabs;
  if (savedKeys.qwen) {
    merged.QWEN_API_KEY = savedKeys.qwen;
    merged.DASHSCOPE_API_KEY = savedKeys.qwen;
  }
  if (savedKeys.gemini) {
    merged.GEMINI_API_KEY = savedKeys.gemini;
    merged.GEMINI_CREDENTIAL_SCOPE = 'user_supplied';
    delete merged.GEMINI_CREDENTIAL_ITEM_ID;
    delete merged.GEMINI_CREDENTIAL_PROJECT_ID;
  }
  return applySavedModelEnv(savedKeys, merged);
}

function buildKeyStatus(user, savedKeys, effectiveEnv) {
  const geminiPersonalOk = isManagedGemini(effectiveEnv);
  const geminiConfigured = Boolean(effectiveEnv.GEMINI_API_KEY)
    && (effectiveEnv.GEMINI_CREDENTIAL_SCOPE === 'user_supplied' || geminiPersonalOk);
  return {
    profileId: user?.email ? `google:${user.email}` : 'guest_unauthenticated',
    isolated: Boolean(user && !user.isOwner),
    providers: {
      openai: { hasSavedKey: Boolean(savedKeys.openai), configured: Boolean(effectiveEnv.OPENAI_API_KEY) },
      vercelGateway: { hasSavedKey: Boolean(savedKeys.vercelGateway), configured: Boolean(effectiveEnv.VERCEL_AI_GATEWAY_API_KEY || effectiveEnv.AI_GATEWAY_API_KEY) },
      elevenlabs: { hasSavedKey: Boolean(savedKeys.elevenlabs), configured: Boolean(effectiveEnv.ELEVENLABS_API_KEY) },
      gemini: { hasSavedKey: Boolean(savedKeys.gemini), configured: geminiConfigured },
      qwen: { hasSavedKey: Boolean(savedKeys.qwen), configured: Boolean(effectiveEnv.DASHSCOPE_API_KEY || effectiveEnv.QWEN_API_KEY) },
    },
    modelSettings: buildModelSettingsView(savedKeys, effectiveEnv),
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(html);
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return req.body.trim() ? JSON.parse(req.body) : {};
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_JSON_BYTES) throw new ProviderError('PAYLOAD_TOO_LARGE', 413);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError('INVALID_JSON', 400);
  }
}

export function createConvexCloudStore({
  convexUrl,
  convexAdminKey,
  fetchImpl = fetch,
} = {}) {
  const baseUrl = String(convexUrl || '').trim().replace(/\/+$/, '');
  const adminKey = String(convexAdminKey || '').trim();
  if (!baseUrl || !adminKey) {
    throw new Error('CONVEX_URL and CONVEX_ADMIN_KEY are required for Convex cloud store.');
  }

  async function call(kind, fnName, args = {}) {
    const res = await fetchImpl(`${baseUrl}/api/${kind}`, {
      method: 'POST',
      headers: {
        authorization: `Convex ${adminKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        path: `hub:${fnName}`,
        args: stripUndefined(args),
        format: 'json',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || payload?.status === 'error') {
      const msg = payload?.errorMessage || `CONVEX_HTTP_${res.status}`;
      throw new Error(msg);
    }
    return payload?.value;
  }

  return {
    reserveDemoRewrite: () => call('mutation', 'reserveDemoRewrite'),
    upsertUserAndCreateAuthTicket: (args) => call('mutation', 'upsertUserAndCreateAuthTicket', args),
    consumeAuthTicketAndRegisterDevice: (args) => call('mutation', 'consumeAuthTicketAndRegisterDevice', args),
    registerOrUpdateHostDevice: (args) => call('mutation', 'registerOrUpdateHostDevice', args),
    authenticateToken: (args) => call('query', 'authenticateToken', args),
    logoutDevice: (args) => call('mutation', 'logoutDevice', args),
    revokeDevice: (args) => call('mutation', 'revokeDevice', args),
    getUserKeys: (args) => call('query', 'getUserKeys', args),
    setUserKeys: (args) => call('mutation', 'setUserKeys', args),
    listUserDevicesAndGuests: (args) => call('query', 'listUserDevicesAndGuests', args),
    createPairInvite: (args) => call('mutation', 'createPairInvite', args),
    claimPairInvite: (args) => call('mutation', 'claimPairInvite', args),
    disconnectGuestSession: (args) => call('mutation', 'disconnectGuestSession', args),
    registerDeliveryKey: args => call('mutation', 'registerDeliveryKey', args),
    enqueueDelivery: (args) => call('mutation', 'enqueueDelivery', args),
    getDeliveryByRequest: (args) => call('query', 'getDeliveryByRequest', args),
    pollDeviceQueue: (args) => call('mutation', 'pollDeviceQueue', args),
    ackDelivery: (args) => call('mutation', 'ackDelivery', args),
    purgeDelivery: (args) => call('mutation', 'purgeDelivery', args),
    recordTranscript: (args) => call('mutation', 'recordOwnerTranscript', args),
  };
}

export function createMemoryCloudStore() {
  let seq = 0;
  const users = new Map();
  const userKeys = new Map();
  const authTickets = new Map();
  const devices = new Map();
  const pairInvites = new Map();
  const guestSessions = new Map();
  const deliveries = new Map();
  const transcripts = [];

  const nextId = (prefix) => `${prefix}_${++seq}`;

  return {
    async upsertUserAndCreateAuthTicket(args) {
      const normalizedEmail = args.email.trim().toLowerCase();
      const existingEmail = [...users.values()].find((u) => u.email === normalizedEmail);
      if (existingEmail && existingEmail.googleSub !== args.googleSub) return { error: 'ACCOUNT_RECOVERY_REQUIRED' };
      let user = [...users.values()].find((u) => u.googleSub === args.googleSub);
      if (user) {
        Object.assign(user, {
          email: normalizedEmail,
          name: args.name,
          picture: args.picture,
          isOwner: args.isOwner,
          updatedAt: args.now,
        });
      } else {
        const _id = nextId('usr');
        user = {
          _id,
          googleSub: args.googleSub,
          email: normalizedEmail,
          name: args.name,
          picture: args.picture,
          isOwner: args.isOwner,
          createdAt: args.now,
          updatedAt: args.now,
        };
        users.set(_id, user);
      }
      authTickets.set(args.state, {
        _id: nextId('tkt'),
        state: args.state,
        clientChallenge: args.clientChallenge,
        userId: user._id,
        expiresAt: args.expiresAt,
        consumed: false,
        createdAt: args.now,
      });
      return { userId: user._id };
    },

    async consumeAuthTicketAndRegisterDevice(args) {
      const ticket = authTickets.get(args.state);
      if (!ticket) return { ok: false, error: 'TICKET_NOT_FOUND' };
      if (ticket.consumed) return { ok: false, error: 'TICKET_USED' };
      if (ticket.expiresAt <= args.now) return { ok: false, error: 'TICKET_EXPIRED' };
      if (ticket.clientChallenge !== args.expectedChallenge) return { ok: false, error: 'PKCE_MISMATCH' };
      ticket.consumed = true;

      let installationId = args.installationId;
      let device = [...devices.values()].find(d => d.installationId === installationId);
      if (device && device.userId !== ticket.userId &&
          (device.userId || device.revokedAt || device.tokenHash !== args.previousTokenHash)) {
        installationId = 'scoped/' + ticket.userId + '/' + installationId;
        device = [...devices.values()].find(d => d.installationId === installationId);
      }
      if (device) {
        Object.assign(device, {
          userId: ticket.userId,
          kind: args.kind,
          name: args.deviceName,
          tokenHash: args.tokenHash,
          paused: false,
          lastSeenAt: args.now,
          revokedAt: undefined,
          delegationsRevokedAt: device.revokedAt ?? device.delegationsRevokedAt,
        });
      } else {
        const _id = nextId('dev');
        device = {
          _id,
          userId: ticket.userId,
          installationId,
          kind: args.kind,
          name: args.deviceName,
          tokenHash: args.tokenHash,
          paused: false,
          lastSeenAt: args.now,
          createdAt: args.now,
        };
        devices.set(_id, device);
      }
      return { ok: true, user: users.get(ticket.userId), device: { ...device } };
    },

    async registerOrUpdateHostDevice(args) {
      let device = [...devices.values()].find((d) => d.installationId === args.installationId);
      if (device && (!args.userId || args.userId !== device.userId || device.kind !== 'desktop')) return { error: 'INSTALLATION_IN_USE' };
      if (device) {
        Object.assign(device, {
          name: args.deviceName,
          kind: 'desktop',
          tokenHash: args.tokenHash,
          paused: false,
          lastSeenAt: args.now,
          revokedAt: undefined,
          delegationsRevokedAt: device.revokedAt ?? device.delegationsRevokedAt,
          ...(args.userId ? { userId: args.userId } : {}),
        });
      } else {
        const _id = nextId('dev');
        device = {
          _id,
          userId: args.userId,
          installationId: args.installationId,
          kind: 'desktop',
          name: args.deviceName,
          tokenHash: args.tokenHash,
          paused: false,
          lastSeenAt: args.now,
          createdAt: args.now,
        };
        devices.set(_id, device);
      }
      const user = device.userId ? users.get(device.userId) : null;
      return { device: { ...device }, user: user ? { ...user } : null };
    },

    async authenticateToken(args) {
      const device = [...devices.values()].find((d) => d.tokenHash === args.tokenHash && !d.revokedAt);
      if (device) {
        const user = device.userId ? users.get(device.userId) || null : null;
        let guestSession = null;
        let guestHostDevice = null;
        if (args.guestTokenHash) {
          guestSession = [...guestSessions.values()].find((g) => g.tokenHash === args.guestTokenHash) || null;
          if (guestSession) guestHostDevice = devices.get(guestSession.hostDeviceId) || null;
        }
        return {
          kind: 'device',
          device: { ...device },
          user: user ? { ...user } : null,
          guestSession: guestSession ? { ...guestSession } : null,
          guestHostDevice: guestHostDevice ? { ...guestHostDevice } : null,
        };
      }
      let guestSession = [...guestSessions.values()].find((g) => g.tokenHash === args.tokenHash) || null;
      if (!guestSession && args.guestTokenHash) {
        guestSession = [...guestSessions.values()].find((g) => g.tokenHash === args.guestTokenHash) || null;
      }
      if (guestSession) {
        const hostDevice = devices.get(guestSession.hostDeviceId) || null;
        const guestUser = guestSession.guestUserId ? users.get(guestSession.guestUserId) || null : null;
        const hostUser = guestSession.hostUserId ? users.get(guestSession.hostUserId) || null : null;
        return {
          kind: 'guest',
          guestSession: { ...guestSession },
          hostDevice: hostDevice ? { ...hostDevice } : null,
          guestUser: guestUser ? { ...guestUser } : null,
          hostUser: hostUser ? { ...hostUser } : null,
        };
      }
      return null;
    },

    async logoutDevice(args) {
      const d = devices.get(args.deviceId);
      if (d) Object.assign(d, { revokedAt: args.now, delegationsRevokedAt: args.now });
      return { ok: true };
    },

    async revokeDevice(args) {
      const d = devices.get(args.targetDeviceId);
      if (!d || d.userId !== args.ownerUserId) return { ok: false, error: 'DEVICE_NOT_FOUND' };
      Object.assign(d, { revokedAt: args.now, delegationsRevokedAt: args.now });
      return { ok: true };
    },

    async getUserKeys(args) {
      return userKeys.get(args.userId) || null;
    },

    async setUserKeys(args) {
      userKeys.set(args.userId, {
        userId: args.userId,
        iv: args.iv,
        tag: args.tag,
        data: args.data,
        updatedAt: args.now,
      });
      return { ok: true };
    },

    async listUserDevicesAndGuests(args) {
      const devList = args.userId
        ? [...devices.values()].filter((d) => d.userId === args.userId && !d.revokedAt).map((d) => ({ ...d }))
        : [];
      const host = devices.get(args.hostDeviceId);
      const hostedGuests = host && !host.revokedAt
        ? [...guestSessions.values()]
            .filter((g) => g.hostDeviceId === args.hostDeviceId && g.createdAt > (host.delegationsRevokedAt ?? 0) && !g.revokedAt && (!g.expiresAt || g.expiresAt > args.now))
            .map((g) => ({ ...g }))
        : [];
      let activeGuest = args.guestSessionId ? guestSessions.get(args.guestSessionId) || null : null;
      const guestHost = activeGuest && devices.get(activeGuest.hostDeviceId);
      if (activeGuest && (!guestHost || guestHost.revokedAt || activeGuest.createdAt <= (guestHost.delegationsRevokedAt ?? 0) || activeGuest.revokedAt || (activeGuest.expiresAt && activeGuest.expiresAt <= args.now))) {
        activeGuest = null;
      }
      return { devices: devList, hostedGuests, activeGuest: activeGuest ? { ...activeGuest } : null };
    },

    async createPairInvite(args) {
      const hostDevice = devices.get(args.hostDeviceId);
      if (!hostDevice || hostDevice.revokedAt) return { ok: false, error: 'HOST_DEVICE_NOT_FOUND' };
      hostDevice.lastSeenAt = args.now;
      if (args.hostName) hostDevice.name = args.hostName;
      const _id = nextId('inv');
      pairInvites.set(args.inviteHash, {
        _id,
        inviteHash: args.inviteHash,
        hostDeviceId: hostDevice._id,
        hostUserId: hostDevice.userId,
        hostName: args.hostName || hostDevice.name,
        defaultTtl: args.defaultTtl,
        expiresAt: args.expiresAt,
        createdAt: args.now,
      });
      return { ok: true, inviteId: _id, hostDevice: { ...hostDevice } };
    },

    async claimPairInvite(args) {
      const invite = pairInvites.get(args.inviteHash);
      if (!invite) return { ok: false, error: 'INVITE_NOT_FOUND' };
      if (invite.claimedAt) return { ok: false, error: 'INVITE_ALREADY_USED' };
      if (invite.expiresAt <= args.now) return { ok: false, error: 'INVITE_EXPIRED' };
      const hostDevice = devices.get(invite.hostDeviceId);
      if (!hostDevice || hostDevice.revokedAt || invite.createdAt <= (hostDevice.delegationsRevokedAt ?? 0)) return { ok: false, error: 'HOST_DEVICE_NOT_FOUND' };
      invite.claimedAt = args.now;

      for (const s of guestSessions.values()) {
        if (s.hostDeviceId === hostDevice._id && !s.revokedAt && s.guestInstallationId === args.guestInstallationId) {
          s.revokedAt = args.now;
          s.revokedBy = 'replaced';
        }
      }
      const duration = TTL_MS[args.ttlKind];
      const expiresAt = duration !== undefined ? args.now + duration : undefined;
      const _id = nextId('gst');
      const session = {
        _id,
        hostDeviceId: hostDevice._id,
        hostUserId: invite.hostUserId ?? hostDevice.userId,
        hostName: invite.hostName || hostDevice.name,
        guestUserId: args.guestUserId,
        guestInstallationId: args.guestInstallationId,
        guestDeviceName: args.guestDeviceName,
        tokenHash: args.tokenHash,
        ttlKind: args.ttlKind,
        createdAt: args.now,
        expiresAt,
        lastSeenAt: args.now,
      };
      guestSessions.set(_id, session);
      return { ok: true, session: { ...session }, hostDevice: { ...hostDevice } };
    },

    async disconnectGuestSession(args) {
      const targetId = args.sessionId || args.callerGuestSessionId;
      const session = targetId ? guestSessions.get(targetId) : null;
      if (!session) return { ok: false, error: 'SESSION_NOT_FOUND' };
      const isHost = (args.callerDeviceId && session.hostDeviceId === args.callerDeviceId)
        || (args.callerUserId && session.hostUserId === args.callerUserId);
      const isGuest = (args.callerGuestSessionId && session._id === args.callerGuestSessionId)
        || (args.callerUserId && session.guestUserId === args.callerUserId);
      if (!isHost && !isGuest) return { ok: false, error: 'FORBIDDEN' };
      if (!session.revokedAt) {
        session.revokedAt = args.now;
        session.revokedBy = isHost ? 'host' : 'guest';
      }
      for (const d of deliveries.values()) {
        if (d.targetDeviceId === session.hostDeviceId && d.guestSessionId === session._id && d.state === 'queued') {
          d.state = 'expired';
          d.reason = 'GUEST_SESSION_REVOKED';
          d.updatedAt = args.now;
        }
      }
      return { ok: true, session: { ...session } };
    },

    async registerDeliveryKey({ deviceId, publicKey }) {
      const device = devices.get(deviceId);
      if (!device || device.revokedAt || (device.deliveryPublicKey && device.deliveryPublicKey !== publicKey)) return false;
      device.deliveryPublicKey = publicKey;
      return true;
    },
    async enqueueDelivery(args) {
      const key = `${args.senderKey}\0${args.requestId}`;
      const existing = deliveries.get(key);
      if (existing) {
        return {
          ok: true,
          duplicate: true,
          delivery: { ...existing },
          targetDevice: { ...(devices.get(existing.targetDeviceId) || {}) },
        };
      }
      if (args.guestSessionId) {
        const guest = guestSessions.get(args.guestSessionId);
        if (!guest) return { ok: false, error: 'GUEST_SESSION_NOT_FOUND' };
        if (guest.revokedAt) return { ok: false, error: 'GUEST_SESSION_REVOKED' };
        if (guest.expiresAt && guest.expiresAt <= args.now) return { ok: false, error: 'GUEST_SESSION_EXPIRED' };
        guest.lastSeenAt = args.now;
      }
      const targetDevice = devices.get(args.targetDeviceId);
      if (!targetDevice || targetDevice.revokedAt) return { ok: false, error: 'TARGET_DEVICE_NOT_FOUND' };
      const _id = nextId('dlv');
      const delivery = {
        _id,
        requestId: args.requestId,
        senderKey: args.senderKey,
        senderDeviceId: args.senderDeviceId,
        senderName: args.senderName,
        targetDeviceId: args.targetDeviceId,
        guestSessionId: args.guestSessionId,
        text: args.text,
        fingerprint: args.fingerprint,
        state: 'queued',
        createdAt: args.now,
        updatedAt: args.now,
      };
      deliveries.set(key, delivery);
      return { ok: true, duplicate: false, delivery: { ...delivery }, targetDevice: { ...targetDevice } };
    },

    async getDeliveryByRequest(args) {
      const d = deliveries.get(`${args.senderKey}\0${args.requestId}`);
      return d ? { ...d } : null;
    },

    async pollDeviceQueue(args) {
      const device = devices.get(args.deviceId);
      if (!device || device.revokedAt) return { ok: false, error: 'DEVICE_NOT_FOUND', delivery: null };
      device.lastSeenAt = args.now;
      device.paused = args.paused;
      for (const [k, d] of deliveries.entries()) {
        if (d.targetDeviceId === device._id && args.now - (d.updatedAt || d.createdAt) > 120_000) {
          deliveries.delete(k);
        }
      }
      if (args.paused) return { ok: true, delivery: null };
      const queued = [...deliveries.values()]
        .filter((d) => d.targetDeviceId === device._id && d.state === 'queued')
        .sort((a, b) => a.createdAt - b.createdAt);
      for (const item of queued) {
        const mapKey = `${item.senderKey}\0${item.requestId}`;
        if (args.now - item.createdAt > 120_000) {
          deliveries.delete(mapKey);
          continue;
        }
        if (item.guestSessionId) {
          const guest = guestSessions.get(item.guestSessionId);
          if (!guest || guest.revokedAt || guest.createdAt <= (device.delegationsRevokedAt ?? 0) || (guest.expiresAt && guest.expiresAt <= args.now)) {
            deliveries.delete(mapKey);
            continue;
          }
        }
        item.state = 'claimed';
        item.updatedAt = args.now;
        return { ok: true, delivery: { ...item } };
      }
      return { ok: true, delivery: null };
    },

    async ackDelivery(args) {
      const matches = [...deliveries.values()].filter(
        (item) => item.targetDeviceId === args.deviceId && item.requestId === args.requestId
          && item.state === 'claimed' && (!args.deliveryId || item._id === args.deliveryId)
          && (!args.receiptKey || item.fingerprint === 'handoff:' + args.receiptKey)
      );
      const d = matches.length === 1 ? matches[0] : null;
      if (!d) return { ok: false, error: 'DELIVERY_NOT_FOUND' };
      d.state = args.state;
      d.reason = args.reason;
      d.updatedAt = args.now;
      return { ok: true, delivery: { ...d } };
    },

    async purgeDelivery(args) {
      if (args.senderKey && args.requestId) {
        const deleted = deliveries.delete(`${args.senderKey}\0${args.requestId}`);
        return { ok: true, deleted };
      }
      if (args.deliveryId) {
        for (const [k, d] of deliveries.entries()) {
          if (d._id === args.deliveryId) {
            deliveries.delete(k);
            return { ok: true, deleted: true };
          }
        }
      }
      return { ok: true, deleted: false };
    },

    async recordTranscript(args) {
      if (!transcripts.some((t) => t.userId === args.userId && t.requestId === args.requestId)) {
        transcripts.push({ _id: nextId('tr'), ...args });
      }
      return { ok: true };
    },
  };
}

export function createCloudBackend({
  store,
  keystoreSecret = '',
  allowPublicWhenUnconfigured = false,
  deliveryRelaySecret = '',
  oauthRelayUrl = DEFAULT_OAUTH_RELAY,
  publicOrigin = DEFAULT_CLOUD_URL,
  ownerEmail = OWNER_EMAIL,
  ownerEnv = {},
  ownerSubject = ownerEnv.OWNER_GOOGLE_SUB,
  getEditGatewayToken = () => '',
  ownerLearningFeedConvexUrl = '',
  ownerLearningFeedDeployKey = '',
  enableHostedHistory = false,
  demoAccess = null,
  fetchImpl = fetch,
  now = Date.now,
  recordingStore = null,
} = {}) {
  const cleanKeystoreSecret = String(keystoreSecret || '').trim();
  const cleanDeliverySecret = String(deliveryRelaySecret || '').trim();
  const configured = Boolean(store) && cleanKeystoreSecret.length >= 16;
  if (!configured && !allowPublicWhenUnconfigured) {
    if (!store) throw new Error('Cloud store is required.');
    throw new Error('CLOUD_KEYSTORE_SECRET (at least 16 chars) is required.');
  }

  const relayBase = String(oauthRelayUrl || DEFAULT_OAUTH_RELAY).trim().replace(/\/+$/, '');
  const publicRelayOrigin = relayBase ? relayOrigin(relayBase) : '';
  const originBase = String(publicOrigin || DEFAULT_CLOUD_URL).trim().replace(/\/+$/, '');
  const isOwner = googleOwnerPolicy(ownerEmail, ownerSubject);
  const bindOwner = user => user && { ...user, isOwner: isOwner(user.email, user.googleSub) };
  if (configured) assertProviderScope(ownerEnv);
  const safeOwnerEnv = { ...ownerEnv };
  const judgeEdit = createEditJudge({ fetcher: fetchImpl });
  const lfUrl = String(ownerLearningFeedConvexUrl || '').trim().replace(/\/+$/, '');
  const lfKey = String(ownerLearningFeedDeployKey || '').trim();

  function formatAccount(user) {
    if (!user) {
      return { signedIn: false, email: '', name: '', picture: '', isOwner: false };
    }
    return {
      signedIn: true,
      sub: user.googleSub,
      email: user.email,
      name: user.name,
      picture: user.picture,
      isOwner: isOwner(user.email, user.googleSub),
    };
  }

  function isDeviceOnline(device) {
    return Boolean(device && !device.revokedAt && !device.paused && now() - device.lastSeenAt < ONLINE_WINDOW_MS);
  }

  function formatDevice(device, callerDeviceId = '') {
    return {
      id: String(device._id),
      installationId: device.installationId,
      kind: device.kind,
      name: device.name,
      paused: Boolean(device.paused),
      online: isDeviceOnline(device),
      lastSeenAt: device.lastSeenAt,
      isSelf: callerDeviceId ? String(device._id) === String(callerDeviceId) : false,
    };
  }

  function formatGuestSession(session) {
    if (!session) return null;
    const current = now();
    const expired = Boolean(session.expiresAt && current >= session.expiresAt);
    const active = Boolean(!session.revokedAt && !expired);
    return {
      active,
      sessionId: String(session._id),
      hostDeviceId: String(session.hostDeviceId),
      hostName: session.hostName,
      guestDeviceName: session.guestDeviceName,
      ttlKind: session.ttlKind,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt ?? null,
      revokedAt: session.revokedAt ?? null,
    };
  }

  function recordingOwnerScope(auth) {
    const principal = auth.kind === 'guest' ? 'guest:' + auth.guestSession._id : 'user:' + auth.user._id;
    return createHmac('sha256', cleanKeystoreSecret).update('recording-owner/1/' + principal).digest('hex');
  }

  function extractBearer(req) {
    const raw = String(req.headers.authorization || '').trim();
    if (!raw.startsWith('Bearer ')) return '';
    return raw.slice(7).trim();
  }

  async function resolveAuth(req) {
    const bearer = extractBearer(req);
    const guestHeader = String(req.headers['x-typebridge-guest-token'] || '').trim();
    if (!bearer && !guestHeader) return null;
    const primaryToken = bearer || guestHeader;
    const extraGuest = bearer && guestHeader && guestHeader !== bearer ? sha256Hex(guestHeader) : undefined;
    const auth = await store.authenticateToken({
      tokenHash: sha256Hex(primaryToken),
      guestTokenHash: extraGuest,
      now: now(),
    });
    return auth && { ...auth, user: bindOwner(auth.user), guestUser: bindOwner(auth.guestUser), hostUser: bindOwner(auth.hostUser) };
  }

  async function loadEffectiveRegistry(user, requestingUser = null) {
    const encrypted = user ? await store.getUserKeys({ userId: user._id }) : null;
    const savedKeys = user && encrypted ? decryptUserKeys(encrypted, cleanKeystoreSecret, user._id) : {};
    const effectiveEnv = buildEffectiveEnv(user, savedKeys, safeOwnerEnv);
    const registry = createProviders(effectiveEnv, fetchImpl);
    const keyStatus = buildKeyStatus(user, savedKeys, effectiveEnv);
    if (demoAccess?.speechAdapter && !savedKeys.qwen) {
      registry.adapters = registry.adapters.map(a => a.id === 'qwen' ? demoAccess.speechAdapter : a);
      keyStatus.providers.qwen.configured = true;
    }
    if (demoAccess?.rewriteJudge && requestingUser?.googleSub === 'typebridge:demo' &&
        user?._id === requestingUser._id && !registry.judge.configured) registry.judge = demoAccess.rewriteJudge;
    return { savedKeys, effectiveEnv, registry, keyStatus };
  }

  async function syncToLearningFeedOwner(result, language) {
    if (!lfUrl) return;
    const text = String(result.output || result.transcript || '').trim();
    if (!text) return;
    try {
      const headers = { 'content-type': 'application/json' };
      if (lfKey) headers.authorization = `Convex ${lfKey}`;
      await fetchImpl(`${lfUrl}/api/mutation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          path: 'transcripts:add',
          args: {
            text: text.slice(0, 10000),
            language: String(language || 'auto'),
            model: result.judge?.model || 'typebridge-cloud',
            source: 'typebridge-cloud',
          },
          format: 'json',
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Best-effort secondary mirror; never fail cloud transcription.
    }
  }

  function renderAuthReturnHtml({ ok, title, email = '', appUri = '', error = '' }) {
    const accent = ok ? '#0D9488' : '#B91C1C';
    const buttonHtml = appUri
      ? `<a class="btn" href="${escapeHtml(appUri)}">חזרה ל-TypeBridge</a>`
      : '';
    const autoScript = appUri
      ? `<script>setTimeout(function(){ window.location.replace(${JSON.stringify(appUri)}); }, 250);</script>`
      : '';
    return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F7F5F1; color: #27232B; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
  .card { max-width: 440px; width: 100%; background: #FFFFFF; border-radius: 20px; padding: 28px 24px; box-shadow: 0 10px 30px rgba(33, 25, 52, 0.1); border-top: 6px solid ${accent}; text-align: center; }
  h1 { margin: 0 0 12px; font-size: 1.45rem; color: #211934; }
  p { margin: 0 0 18px; color: #5B526D; line-height: 1.55; }
  .btn { display: inline-block; background: ${accent}; color: #FFFFFF; text-decoration: none; font-weight: 700; padding: 13px 26px; border-radius: 12px; font-size: 1rem; }
  .email { font-weight: 600; color: #211934; }
</style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    ${email ? `<p>מחובר כעת לחשבון Google:<br><span class="email">${escapeHtml(email)}</span></p><p>המכשירים שלך בחשבון זה מסתנכרנים אוטומטית בענן, גם כשהמחשב כבוי.</p>` : `<p>${escapeHtml(error || 'אירעה שגיאה בתהליך ההתחברות.')}</p>`}
    ${buttonHtml}
  </div>
  ${autoScript}
</body>
</html>`;
  }

  function resolveGuestOrTarget(auth, body = {}) {
    const wantsGuest = auth.kind === 'guest'
      || (auth.guestSession && body.useGuest !== false && !body.desktopTargetId);

    if (wantsGuest || body.useGuest === true) {
      const gs = auth.guestSession;
      if (!gs) throw new ProviderError('GUEST_SESSION_NOT_FOUND', 404);
      if (gs.revokedAt) throw new ProviderError('GUEST_SESSION_REVOKED', 403);
      if (gs.expiresAt && now() >= gs.expiresAt) throw new ProviderError('GUEST_SESSION_EXPIRED', 403);
      const hostDev = auth.kind === 'guest' ? auth.hostDevice : auth.guestHostDevice;
      if (!hostDev || hostDev.revokedAt || gs.createdAt <= (hostDev.delegationsRevokedAt ?? 0)) {
        throw new ProviderError('GUEST_SESSION_REVOKED', 403);
      }
      if (!isDeviceOnline(hostDev)) throw new ProviderError('DESKTOP_NOT_CONNECTED', 503);
      return { targetDevice: hostDev, guestSessionId: gs._id };
    }

    if (!auth.user) throw new ProviderError('UNAUTHORIZED', 401);
    return { targetDevice: null, guestSessionId: undefined };
  }

  async function selectOwnTargetDevice(auth, targetId) {
    const snapshot = await store.listUserDevicesAndGuests({
      userId: auth.user._id,
      now: now(),
    });
    const callerId = auth.device ? String(auth.device._id) : '';
    if (targetId) {
      const match = snapshot.devices.find((d) => String(d._id) === String(targetId));
      if (!match) throw new ProviderError('TARGET_DEVICE_NOT_FOUND', 404);
      if (!isDeviceOnline(match)) throw new ProviderError('DESKTOP_NOT_CONNECTED', 503);
      return match;
    }
    const candidates = snapshot.devices.filter((d) => String(d._id) !== callerId && isDeviceOnline(d));
    candidates.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'desktop' ? -1 : 1;
      return b.lastSeenAt - a.lastSeenAt;
    });
    if (!candidates.length) throw new ProviderError('DESKTOP_NOT_CONNECTED', 503);
    return candidates[0];
  }

  // Only the live relay holds the payload. Convex sees a random handoff ID.
  async function transferPayload(id, method, text) {
    if (!cleanDeliverySecret || !publicRelayOrigin) throw new ProviderError('DELIVERY_RELAY_UNAVAILABLE', 503);
    let response;
    try {
      const init = {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { authorization: 'Bearer ' + cleanDeliverySecret, 'content-type': 'text/plain;charset=UTF-8' },
      };
      if (method === 'PUT' && text !== undefined) init.body = text;
      response = await fetchImpl(new URL('/handoff/' + id, publicRelayOrigin).href, init);
    } catch { throw new ProviderError('DELIVERY_RELAY_UNAVAILABLE', 503); }
    if (method === 'POST' && response.status === 410) return null;
    if (!response.ok) throw new ProviderError('DELIVERY_RELAY_UNAVAILABLE', 503);
    return method === 'POST' ? response.text() : undefined;
  }

  // Direct tunnel: each desktop holds a WebSocket on the relay room derived from its delivery key.
  // A short-lived ticket signed with a per-desktop key lets senders paste in one relay hop without the queue.
  function fastPasteKeyFor(deviceId) {
    return createHmac('sha256', cleanKeystoreSecret).update('typebridge-fast-paste/1/' + String(deviceId)).digest();
  }

  function fastPasteRoute(auth, targetDevice, guestSessionId) {
    // Delegated deliveries use the queue, which checks revocation again at pickup.
    if (guestSessionId || !auth.device) return null;
    if (!publicRelayOrigin || !cleanKeystoreSecret || !targetDevice?.deliveryPublicKey || targetDevice.kind !== 'desktop') return null;
    let room;
    try { room = createHash('sha256').update(Buffer.from(String(targetDevice.deliveryPublicKey), 'base64url')).digest('hex'); }
    catch { return null; }
    const sender = `dev:${auth.device._id}`;
    const senderName = String(auth.device.name || 'TypeBridge').slice(0, 100);
    const exp = now() + 600_000;
    const target = String(targetDevice._id);
    const sig = createHmac('sha256', fastPasteKeyFor(target)).update(`v1|${sender}|${target}|${exp}|${senderName}`).digest('base64url');
    return { relay: publicRelayOrigin, room, ticket: { v: 1, sender, senderName, exp, sig } };
  }

  async function resolveDeliveryTarget(auth, targetDeviceId, useGuest) {
    let targetDevice = null;
    let guestSessionId;
    if (targetDeviceId && !useGuest) {
      if (!auth.user) throw new ProviderError('UNAUTHORIZED', 401);
      targetDevice = await selectOwnTargetDevice(auth, targetDeviceId);
    } else {
      const resolved = resolveGuestOrTarget(auth, { desktopTargetId: targetDeviceId, useGuest });
      if (resolved.targetDevice) {
        targetDevice = resolved.targetDevice;
        guestSessionId = resolved.guestSessionId;
      } else {
        targetDevice = await selectOwnTargetDevice(auth, targetDeviceId);
      }
    }

    return { targetDevice, guestSessionId };
  }

  async function enqueueAndOptionallyWait({ auth, requestId, envelope, retryTag, recipient, targetDeviceId, useGuest, waitMs = 3500 }) {
    const { targetDevice, guestSessionId } = await resolveDeliveryTarget(auth, targetDeviceId, useGuest);
    if (recipient !== String(targetDevice._id) || !targetDevice.deliveryPublicKey) throw new ProviderError('RECIPIENT_KEY_REQUIRED', 409);
    const senderKey = auth.device
      ? `dev:${auth.device._id}`
      : (auth.guestSession ? `guest:${auth.guestSession._id}` : 'anon');
    const senderName = auth.device?.name || auth.guestSession?.guestDeviceName || 'TypeBridge';
    const fingerprint = 'handoff:' + createHmac('sha256', cleanKeystoreSecret)
      .update(JSON.stringify([senderKey, requestId, recipient, retryTag])).digest('hex');
    const existing = await store.getDeliveryByRequest({ senderKey, requestId });
    const matchesRequest = row => row.fingerprint === fingerprint;
    if (existing && !matchesRequest(existing)) {
      throw new ProviderError('REQUEST_ID_CONFLICT', 409);
    }

    let delivery = existing;
    if (!delivery) {
      const handoffId = randomBytes(32).toString('hex');
      await transferPayload(handoffId, 'PUT', JSON.stringify(envelope));
      const enqueued = await store.enqueueDelivery({
        requestId, senderKey, senderDeviceId: auth.device?._id, senderName,
        targetDeviceId: targetDevice._id, guestSessionId, text: handoffId, fingerprint, now: now(),
      });
      if (!enqueued.ok) {
        const status = ['GUEST_SESSION_EXPIRED', 'GUEST_SESSION_REVOKED'].includes(enqueued.error) ? 403 : 503;
        throw new ProviderError(enqueued.error, status);
      }
      delivery = enqueued.delivery;
      if (!matchesRequest(delivery)) throw new ProviderError('REQUEST_ID_CONFLICT', 409);
    }
    const boundedWait = Math.min(Math.max(Number(waitMs) || 0, 0), 6500);
    if (boundedWait > 0 && ['queued', 'claimed'].includes(delivery.state)) {
      const deadline = Date.now() + boundedWait;
      while (Date.now() < deadline && ['queued', 'claimed'].includes(delivery.state)) {
        await new Promise((r) => setTimeout(r, 150));
        const polled = await store.getDeliveryByRequest({ senderKey, requestId });
        if (!polled) break;
        delivery = polled;
      }
    }

    if (['inserted', 'blocked', 'expired', 'uncertain'].includes(delivery.state) && typeof store.purgeDelivery === 'function') {
      await store.purgeDelivery({ senderKey, requestId }).catch(() => {});
    }

    return {
      id: delivery.requestId,
      requestId: delivery.requestId,
      state: delivery.state,
      reason: delivery.reason || '',
      targetId: String(targetDevice._id),
      targetName: targetDevice.name,
      updatedAt: delivery.updatedAt,
    };
  }

  return async function handleCloudRequest(req, res) {
    try {
      const rawUrl = new URL(req.url || '/', originBase);
      let pathname = rawUrl.pathname;
      if (rawUrl.searchParams.has('__route')) {
        const sub = String(rawUrl.searchParams.get('__route') || '').replace(/^\/+/, '');
        pathname = `/api/${sub}`;
        rawUrl.searchParams.delete('__route');
      }

      if ((pathname === '/api/privacy' || pathname === '/api/account-deletion') && ['GET', 'HEAD'].includes(req.method)) {
        if (!publicRelayOrigin) {
          sendJson(res, 503, { error: 'PRIVACY_PAGE_UNAVAILABLE' });
          return;
        }
        const target = new URL('/privacy', publicRelayOrigin);
        if (pathname === '/api/account-deletion') target.hash = 'account-deletion';
        res.writeHead(302, { location: target.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
        res.end();
        return;
      }

      if (pathname === '/api/download/android' && req.method === 'GET') {
        res.writeHead(302, {
          location: 'https://github.com/SHAY5555-gif/TypeBridge/releases/latest/download/TypeBridge-android.apk',
          'cache-control': 'no-store',
        });
        res.end();
        return;
      }

      if (pathname === '/api/model-options' && req.method === 'GET') {
        sendJson(res, 200, modelOptions);
        return;
      }
      if (pathname === '/api/maintenance/recordings' && req.method === 'GET') {
        const secret = String(ownerEnv.CRON_SECRET || '');
        if (!secret || !timingSafeEqual(createHash('sha256').update(extractBearer(req)).digest(),
            createHash('sha256').update(secret).digest())) throw new ProviderError('UNAUTHORIZED', 401);
        sendJson(res, 200, { removed: recordingStore ? await recordingStore.removeStale() : 0 });
        return;
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        // Relay discovery uses the fast configuration check; the handoff round trip is opt-in.
        let handoffOk;
        if (rawUrl.searchParams.get('probe') === '1') {
          handoffOk = false;
          if (configured) {
            try {
              const probeId = randomBytes(32).toString('hex');
              const probePayload = JSON.stringify({
                id: '0'.repeat(32),
                iv: '0'.repeat(16),
                key: '0'.repeat(342),
                data: 'probe',
              });
              await transferPayload(probeId, 'PUT', probePayload);
              const roundTrip = await transferPayload(probeId, 'POST');
              handoffOk = roundTrip === probePayload;
            } catch {
              // An optional relay probe does not change base configuration readiness.
            }
          }
        }
        sendJson(res, configured ? 200 : 503, {
          ok: configured,
          ...(!configured && { error: 'ACCOUNT_STORAGE_UNAVAILABLE' }),
          service: 'typebridge-cloud',
          relayUrl: publicRelayOrigin,
          version: CLOUD_VERSION,
          convex: Boolean(store),
          ...(handoffOk !== undefined ? { handoffOk } : {}),
        });
        return;
      }

      if (!configured) throw new ProviderError('CLOUD_UNAVAILABLE', 503);

      if (pathname === '/api/auth/demo' && req.method === 'POST' && demoAccess) {
        const body = await readJsonBody(req);
        const code = typeof body.code === 'string' ? body.code : '';
        if (!/^[A-Za-z0-9_-]{43}$/.test(code) ||
            !timingSafeEqual(createHash('sha256').update(code).digest(), demoAccess.codeDigest)) {
          throw new ProviderError('INVALID_DEMO_CODE', 401);
        }
        const installation = String(body.installationId || '');
        if (!/^[a-zA-Z0-9_-]{6,120}$/.test(installation)) throw new ProviderError('INVALID_INSTALLATION_ID', 400);
        const state = randomToken('demo_state_');
        const challenge = randomToken('demo_challenge_');
        const token = randomToken('tb_demo_');
        // This handler is bound to the separate demo store. All identity fields come from the server.
        await store.upsertUserAndCreateAuthTicket({
          googleSub: 'typebridge:demo', email: 'reviewer@demo.invalid', name: 'TypeBridge Demo',
          picture: '', isOwner: false, state, clientChallenge: challenge, now: now(),
          expiresAt: now() + AUTH_TICKET_TTL_MS,
        });
        const session = await store.consumeAuthTicketAndRegisterDevice({
          state, expectedChallenge: challenge,
          installationId: createHmac('sha256', cleanKeystoreSecret).update(installation).digest('hex'),
          kind: 'phone', deviceName: 'Demo phone', tokenHash: sha256Hex(token), now: now(),
        });
        if (!session.ok) throw new ProviderError('DEMO_LOGIN_FAILED', 503);
        sendJson(res, 200, { ok: true, token, cloudUrl: originBase,
          device: formatDevice(session.device, session.device._id), account: formatAccount(session.user) });
        return;
      }

      // Demo data, devices and provider credentials belong to their own deployment.
      if (demoAccess && (pathname.startsWith('/api/auth/') || pathname === '/api/cloud/devices/register-host'
          || pathname === '/api/providers/desktop-bootstrap')) throw new ProviderError('NOT_FOUND', 404);

      if (pathname === '/api/auth/google/start' && (req.method === 'GET' || req.method === 'POST')) {
        const body = req.method === 'POST' ? await readJsonBody(req) : {};
        const clientState = String(rawUrl.searchParams.get('state') || body.state || '');
        const clientChallenge = String(rawUrl.searchParams.get('challenge') || body.challenge || '');
        const platform = String(rawUrl.searchParams.get('platform') || body.platform || 'android');
        const loopbackPortRaw = rawUrl.searchParams.get('loopbackPort') ?? body.loopbackPort;
        const loopbackPort = loopbackPortRaw ? Number(loopbackPortRaw) : 0;

        if (!/^[A-Za-z0-9_-]{16,128}$/.test(clientState) || !/^[A-Za-z0-9_-]{43,128}$/.test(clientChallenge)) {
          throw new ProviderError('INVALID_OAUTH_REQUEST', 400);
        }
        if (loopbackPort && (!Number.isInteger(loopbackPort) || loopbackPort < 1024 || loopbackPort > 65535)) {
          throw new ProviderError('INVALID_CALLBACK_PORT', 400);
        }

        const relayVerifier = randomToken('', 32);
        const relayChallenge = sha256Base64Url(relayVerifier);
        const relayState = signRelayState({
          cs: clientState,
          cc: clientChallenge,
          rv: relayVerifier,
          pl: platform,
          lp: loopbackPort,
          exp: now() + RELAY_STATE_TTL_MS,
        }, cleanKeystoreSecret);

        const dest = new URL(`${relayBase}/oauth/google/start`);
        dest.searchParams.set('redirect_origin', originBase);
        dest.searchParams.set('state', relayState);
        dest.searchParams.set('challenge', relayChallenge);

        if (req.method === 'POST') {
          sendJson(res, 200, { authUrl: dest.toString(), state: clientState });
        } else {
          res.writeHead(302, { location: dest.toString(), 'cache-control': 'no-store' });
          res.end();
        }
        return;
      }

      if (pathname === '/api/auth/google/callback' && req.method === 'GET') {
        const relayState = verifyRelayState(rawUrl.searchParams.get('state') || '', cleanKeystoreSecret, now());
        if (!relayState) {
          sendHtml(res, 400, renderAuthReturnHtml({ ok: false, title: 'קישור ההתחברות פג תוקף', error: 'נסה להתחבר מחדש מתוך TypeBridge.' }));
          return;
        }
        const oauthError = rawUrl.searchParams.get('error') || '';
        const ticket = rawUrl.searchParams.get('ticket') || '';
        if (oauthError || !ticket) {
          if (relayState.lp) {
            const failDest = new URL(`http://127.0.0.1:${relayState.lp}/api/auth/cloud/callback`);
            failDest.searchParams.set('state', relayState.cs);
            failDest.searchParams.set('error', oauthError || 'missing_ticket');
            res.writeHead(302, { location: failDest.toString(), 'cache-control': 'no-store' });
            res.end();
            return;
          }
          sendHtml(res, 400, renderAuthReturnHtml({ ok: false, title: 'ההתחברות בוטלה', error: oauthError || 'לא התקבל אישור מ-Google.' }));
          return;
        }

        const redeemRes = await fetchImpl(`${relayBase}/oauth/ticket/redeem`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ticket, verifier: relayState.rv }),
          signal: AbortSignal.timeout(15000),
        });
        const redeemData = await redeemRes.json().catch(() => null);
        if (!redeemRes.ok || !redeemData?.ok || redeemData?.data?.provider !== 'google' || !redeemData?.data?.email || typeof redeemData.data.sub !== 'string' || !redeemData.data.sub.trim()) {
          sendHtml(res, 400, renderAuthReturnHtml({ ok: false, title: 'שגיאה באימות החשבון', error: redeemData?.error || 'אימות הנתונים מול Google נכשל.' }));
          return;
        }

        const profile = redeemData.data;
        const email = String(profile.email).trim().toLowerCase();
        const account = await store.upsertUserAndCreateAuthTicket({
          googleSub: String(profile.sub),
          email,
          name: String(profile.name || email),
          picture: String(profile.picture || ''),
          isOwner: isOwner(email, profile.sub),
          state: relayState.cs,
          clientChallenge: relayState.cc,
          expiresAt: now() + AUTH_TICKET_TTL_MS,
          now: now(),
        });

        if (account?.error) throw new ProviderError('ACCOUNT_RECOVERY_REQUIRED', 409);
        if (relayState.lp) {
          const okDest = new URL(`http://127.0.0.1:${relayState.lp}/api/auth/cloud/callback`);
          okDest.searchParams.set('state', relayState.cs);
          res.writeHead(302, { location: okDest.toString(), 'cache-control': 'no-store' });
          res.end();
          return;
        }

        const appUri = `typebridge://auth?state=${encodeURIComponent(relayState.cs)}`;
        sendHtml(res, 200, renderAuthReturnHtml({
          ok: true,
          title: 'TypeBridge מחובר לענן',
          email,
          appUri,
        }));
        return;
      }

      if (pathname === '/api/auth/google/complete' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const oauthState = String(body.state || '');
        const verifier = String(body.verifier || '');
        const installationId = String(body.installationId || '').trim();
        const kind = body.kind === 'desktop' ? 'desktop' : 'phone';
        const deviceName = String(body.name || (kind === 'desktop' ? 'TypeBridge Desktop' : 'TypeBridge Phone')).trim().slice(0, 100);
        if (!oauthState || !verifier || installationId.startsWith('scoped/') || !installationId || installationId.length < 6 || installationId.length > 120) {
          throw new ProviderError('INVALID_AUTH_COMPLETE', 400);
        }

        const token = randomToken('tb_dev_');
        const resAuth = await store.consumeAuthTicketAndRegisterDevice({
          state: oauthState,
          expectedChallenge: sha256Base64Url(verifier),
          previousTokenHash: extractBearer(req) ? sha256Hex(extractBearer(req)) : undefined,
          installationId,
          kind,
          deviceName,
          tokenHash: sha256Hex(token),
          now: now(),
        });
        if (!resAuth.ok) {
          const code = resAuth.error === 'PKCE_MISMATCH' ? 403 : 400;
          throw new ProviderError(resAuth.error, code);
        }
        sendJson(res, 200, {
          ok: true,
          token,
          cloudUrl: originBase,
          device: formatDevice(resAuth.device, resAuth.device._id),
          account: formatAccount(resAuth.user),
        });
        return;
      }

      if (pathname === '/api/cloud/pair/claim' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const invite = String(body.invite || '').trim();
        const ttlKind = VALID_TTLS.has(body.ttl) ? body.ttl : '3h';
        const guestInstallationId = String(body.installationId || '').trim();
        const guestDeviceName = String(body.name || 'Guest Phone').trim().slice(0, 100);
        if (!invite || !guestInstallationId || guestInstallationId.length < 6 || guestInstallationId.length > 120) {
          throw new ProviderError('INVALID_PAIR_CLAIM', 400);
        }
        const callerAuth = await resolveAuth(req);
        const guestUserId = callerAuth?.user?._id;
        const guestToken = randomToken('tb_gst_');
        const claimed = await store.claimPairInvite({
          inviteHash: sha256Hex(invite),
          ttlKind,
          guestInstallationId,
          guestDeviceName,
          guestUserId,
          tokenHash: sha256Hex(guestToken),
          now: now(),
        });
        if (!claimed.ok) {
          const status = claimed.error === 'INVITE_EXPIRED' || claimed.error === 'INVITE_ALREADY_USED' ? 410 : 404;
          throw new ProviderError(claimed.error, status);
        }
        const formattedSession = formatGuestSession(claimed.session);
        if (formattedSession && claimed.hostDevice) {
          formattedSession.hostOnline = isDeviceOnline(claimed.hostDevice);
          formattedSession.hostName = claimed.hostDevice.name || formattedSession.hostName;
        }
        sendJson(res, 200, {
          ok: true,
          guestToken,
          cloudUrl: originBase,
          session: formattedSession,
        });
        return;
      }

      if (pathname === '/api/cloud/devices/register-host' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const installationId = String(body.installationId || '').trim();
        const deviceName = String(body.name || 'TypeBridge Desktop').trim().slice(0, 100);
        if (installationId.startsWith('scoped/') || !installationId || installationId.length < 6 || installationId.length > 120) {
          throw new ProviderError('INVALID_INSTALLATION_ID', 400);
        }
        const callerAuth = await resolveAuth(req);
        if (callerAuth?.kind === 'device' && callerAuth.device?.installationId === installationId) {
          sendJson(res, 200, {
            ok: true, reuseBearer: true,
            device: formatDevice(callerAuth.device, callerAuth.device._id),
            account: formatAccount(callerAuth.user),
          });
          return;
        }
        const hostToken = randomToken('tb_hst_');
        const created = await store.registerOrUpdateHostDevice({
          installationId,
          deviceName,
          tokenHash: sha256Hex(hostToken),
          userId: callerAuth?.kind === 'device' ? callerAuth.user?._id : undefined,
          now: now(),
        });
        if (created.error) throw new ProviderError(created.error, 409);
        sendJson(res, 200, {
          ok: true,
          token: hostToken,
          device: formatDevice(created.device, created.device._id),
          account: formatAccount(created.user),
        });
        return;
      }

      const auth = await resolveAuth(req);
      if (!auth) throw new ProviderError('UNAUTHORIZED', 401);

      if (pathname === '/api/account/logout' && req.method === 'POST') {
        if (auth.device) {
          await store.logoutDevice({ deviceId: auth.device._id, now: now() });
        }
        sendJson(res, 200, { ok: true, account: formatAccount(null) });
        return;
      }

      if (pathname === '/api/cloud/guest/disconnect' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await store.disconnectGuestSession({
          sessionId: body.sessionId ? String(body.sessionId) : undefined,
          callerUserId: auth.user?._id,
          callerDeviceId: auth.device?._id,
          callerGuestSessionId: auth.guestSession?._id,
          now: now(),
        });
        if (!result.ok) {
          throw new ProviderError(result.error, result.error === 'FORBIDDEN' ? 403 : 404);
        }
        sendJson(res, 200, { ok: true, session: formatGuestSession(result.session) });
        return;
      }

      if (auth.kind === 'guest' && auth.guestSession) {
        if (!auth.hostDevice || auth.hostDevice.revokedAt || auth.guestSession.createdAt <= (auth.hostDevice.delegationsRevokedAt ?? 0)) {
          throw new ProviderError('GUEST_SESSION_REVOKED', 403);
        }
        if (auth.guestSession.revokedAt) throw new ProviderError('GUEST_SESSION_REVOKED', 403);
        if (auth.guestSession.expiresAt && now() >= auth.guestSession.expiresAt) {
          throw new ProviderError('GUEST_SESSION_EXPIRED', 403);
        }
      }

      const billingUser = auth.user || auth.guestUser || auth.hostUser || null;

      if (pathname === '/api/dictionary/learn-edit' && req.method === 'POST') {
        if (auth.kind !== 'device' || auth.device?.kind !== 'desktop' || auth.guestSession
          || !auth.user?.isOwner) {
          throw new ProviderError('FORBIDDEN', 403);
        }
        const body = await readJsonBody(req);
        const decisions = await judgeEdit(body?.originalText, body?.editedText, getEditGatewayToken(req));
        sendJson(res, 200, { model: EDIT_DECISION_MODEL, decisions });
        return;
      }

      if (pathname === '/api/providers/desktop-bootstrap' && req.method === 'POST') {
        if (auth.kind !== 'device' || auth.device?.kind !== 'desktop' || auth.guestSession || !auth.user) {
          throw new ProviderError('FORBIDDEN', 403);
        }
        const { registry } = await loadEffectiveRegistry(auth.user, auth.user);
        sendJson(res, 200, {
          ok: true,
          email: auth.user.email,
          isOwner: Boolean(auth.user.isOwner),
          runtimeEnv: {},
          providers: registry.adapters.map(({ id, label, model, configured }) => ({ id, label, model, configured })),
          judge: { provider: registry.judge.provider, model: registry.judge.model, configured: registry.judge.configured },
        });
        return;
      }

      if (pathname === '/api/providers/keys' && (req.method === 'GET' || req.method === 'POST')) {
        if (!auth.user) throw new ProviderError('UNAUTHORIZED', 401);
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          const encrypted = await store.getUserKeys({ userId: auth.user._id });
          let current = encrypted ? decryptUserKeys(encrypted, cleanKeystoreSecret, auth.user._id) : {};
          const clearSet = new Set(Array.isArray(body.clear) ? body.clear.map((x) => String(x || '').toLowerCase()) : []);
          const replaceAll = Boolean(body.replaceAll);
          for (const keyName of KEY_NAMES) {
            const lower = keyName.toLowerCase();
            if (clearSet.has(lower) || clearSet.has(keyName) || body[keyName] === null) {
              delete current[keyName];
            } else if (typeof body[keyName] === 'string') {
              const trimmed = body[keyName].trim();
              if (trimmed) current[keyName] = trimmed;
              else if (replaceAll) delete current[keyName];
            }
          }
          current = sanitizeModelSettings(body, current);
          const blob = encryptUserKeys(current, cleanKeystoreSecret, auth.user._id);
          await store.setUserKeys({ userId: auth.user._id, ...blob, now: now() });
        }
        const { registry, keyStatus } = await loadEffectiveRegistry(auth.user, auth.user);
        sendJson(res, 200, {
          providerKeys: keyStatus,
          providers: registry.adapters.map(({ id, label, model, configured }) => ({ id, label, model, configured })),
          judge: {
            provider: registry.judge.provider,
            route: registry.judge.route,
            model: registry.judge.model,
            reasoningEffort: registry.judge.reasoningEffort,
            translateEffort: registry.judge.translateEffort,
            serviceTier: registry.judge.serviceTier,
            configured: registry.judge.configured,
          },
        });
        return;
      }

      if (pathname === '/api/status' && req.method === 'GET') {
        const [{ registry, keyStatus }, listing] = await Promise.all([
          loadEffectiveRegistry(billingUser, auth.kind === 'device' ? auth.user : null),
          store.listUserDevicesAndGuests({
            userId: auth.user?._id,
            hostDeviceId: auth.device?._id,
            guestSessionId: auth.guestSession?._id,
            now: now(),
          }),
        ]);
        const callerId = auth.device ? String(auth.device._id) : '';
        const devices = listing.devices.map((d) => formatDevice(d, callerId));
        const otherOnlineTargets = devices.filter((d) => !d.isSelf && d.online);
        const seenDesktopKeys = new Set();
        const selectableTargets = devices
          .filter((d) => !d.isSelf && (d.kind === 'desktop' || d.online))
          .sort((a, b) => {
            if (Boolean(a.online) !== Boolean(b.online)) return a.online ? -1 : 1;
            const aDesk = a.kind === 'desktop' ? 0 : 1;
            const bDesk = b.kind === 'desktop' ? 0 : 1;
            if (aDesk !== bDesk) return aDesk - bDesk;
            return Number(b.lastSeenAt || 0) - Number(a.lastSeenAt || 0);
          })
          .filter((d) => {
            if (d.kind !== 'desktop') return true;
            const dedupKey = `${d.kind}:${String(d.installationId || d.name || d.id).toLowerCase()}`;
            if (seenDesktopKeys.has(dedupKey)) return false;
            seenDesktopKeys.add(dedupKey);
            return true;
          });
        const guest = formatGuestSession(auth.guestSession);
        const guestHost = auth.kind === 'guest' ? auth.hostDevice : auth.guestHostDevice;
        const guestHostOnline = guest?.active && isDeviceOnline(guestHost);

        const guestHostFormatted = guest?.active && guestHost ? formatDevice(guestHost, callerId) : null;
        const defaultDesktop = guestHostOnline
          ? guestHostFormatted
          : (otherOnlineTargets.find((d) => d.kind === 'desktop') || otherOnlineTargets[0] || null);

        sendJson(res, 200, {
          name: 'TypeBridge',
          version: CLOUD_VERSION,
          cloudMode: true,
          cloudUrl: originBase,
          providers: registry.adapters.map(({ id, label, model, configured }) => ({ id, label, model, configured })),
          judge: { provider: registry.judge.provider, model: registry.judge.model, configured: registry.judge.configured },
          desktop: {
            id: defaultDesktop?.id || '',
            name: defaultDesktop?.name || '',
            connected: Boolean(defaultDesktop?.online),
          },
          guestHost: guestHostFormatted
            ? { id: guestHostFormatted.id, name: guestHostFormatted.name, connected: Boolean(guestHostFormatted.online) }
            : null,
          account: formatAccount(auth.user || auth.guestUser),
          providerKeys: keyStatus,
          device: auth.device ? formatDevice(auth.device, callerId) : null,
          devices,
          targets: selectableTargets,
          guest: guest || { active: false },
          hostedGuests: listing.hostedGuests.map((g) => formatGuestSession(g)),
        });
        return;
      }

      if (pathname === '/api/cloud/devices' && req.method === 'GET') {
        const listing = await store.listUserDevicesAndGuests({
          userId: auth.user?._id,
          hostDeviceId: auth.device?._id,
          guestSessionId: auth.guestSession?._id,
          now: now(),
        });
        const callerId = auth.device ? String(auth.device._id) : '';
        const guestHost = auth.kind === 'guest' ? auth.hostDevice : auth.guestHostDevice;
        const activeGuest = formatGuestSession(listing.activeGuest);
        if (activeGuest && guestHost) {
          activeGuest.hostOnline = isDeviceOnline(guestHost);
          activeGuest.hostName = guestHost.name || activeGuest.hostName;
        }
        sendJson(res, 200, {
          devices: listing.devices.map((d) => formatDevice(d, callerId)),
          hostedGuests: listing.hostedGuests.map((g) => formatGuestSession(g)),
          activeGuest,
        });
        return;
      }

      if (pathname === '/api/cloud/devices/revoke' && req.method === 'POST') {
        if (!auth.user) throw new ProviderError('UNAUTHORIZED', 401);
        const body = await readJsonBody(req);
        const resRevoke = await store.revokeDevice({
          ownerUserId: auth.user._id,
          targetDeviceId: String(body.deviceId || body.id || ''),
          now: now(),
        });
        if (!resRevoke.ok) throw new ProviderError(resRevoke.error, 404);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/cloud/devices/key' && req.method === 'POST') {
        if (!auth.device) throw new ProviderError('DEVICE_REQUIRED', 403);
        const { publicKey } = await readJsonBody(req);
        try {
          if (typeof publicKey !== 'string' || publicKey.length > 440) throw new Error();
          const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
          if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength !== 2048 ||
              key.export({ format: 'der', type: 'spki' }).toString('base64url') !== publicKey) throw new Error();
        } catch { throw new ProviderError('INVALID_DEVICE_KEY', 400); }
        if (!await store.registerDeliveryKey({ deviceId: auth.device._id, publicKey })) throw new ProviderError('DEVICE_KEY_CHANGED', 409);
        sendJson(res, 200, { ok: true }); return;
      }
      if (pathname === '/api/cloud/delivery-target' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const { targetDevice, guestSessionId } = await resolveDeliveryTarget(auth, body.desktopTargetId, body.useGuest);
        if (!targetDevice.deliveryPublicKey) throw new ProviderError('RECIPIENT_UPDATE_REQUIRED', 409);
        sendJson(res, 200, {
          id: String(targetDevice._id),
          name: targetDevice.name || '',
          publicKey: targetDevice.deliveryPublicKey,
          fast: fastPasteRoute(auth, targetDevice, guestSessionId),
        });
        return;
      }
      if (pathname === '/api/cloud/devices/fast-key' && req.method === 'POST') {
        if (auth.kind !== 'device' || !auth.device || auth.device.kind !== 'desktop') throw new ProviderError('HOST_DESKTOP_REQUIRED', 403);
        if (!cleanKeystoreSecret || !publicRelayOrigin) throw new ProviderError('FAST_PASTE_UNAVAILABLE', 503);
        sendJson(res, 200, {
          key: fastPasteKeyFor(auth.device._id).toString('base64url'),
          relay: publicRelayOrigin,
          deviceId: String(auth.device._id),
        });
        return;
      }
      if (pathname === '/api/cloud/devices/poll' && req.method === 'POST') {
        if (!auth.device) throw new ProviderError('DEVICE_REQUIRED', 403);
        const body = await readJsonBody(req);
        const pollRes = await store.pollDeviceQueue({
          deviceId: auth.device._id,
          paused: Boolean(body.paused),
          now: now(),
        });
        if (!pollRes.ok) throw new ProviderError(pollRes.error || 'UNAUTHORIZED', 401);
        const job = pollRes.delivery;
        let text = job?.text;
        if (job?.fingerprint.startsWith('handoff:')) {
          try { text = await transferPayload(job.text, 'POST'); }
          catch { text = null; }
          if (text === null) {
            await store.ackDelivery({
              deviceId: auth.device._id, deliveryId: job._id, requestId: job.requestId,
              state: 'blocked', reason: 'DELIVERY_PAYLOAD_EXPIRED', now: now(),
            });
          }
        }
        sendJson(res, 200, {
          instanceId: String(auth.device._id),
          jobs: job && text !== null
            ? [job.fingerprint.startsWith('handoff:')
              ? { id: job.requestId, envelope: JSON.parse(text), recipient: String(auth.device._id), senderName: job.senderName, receiptKey: job.fingerprint.slice('handoff:'.length) }
              : { id: job.requestId, text, senderName: job.senderName }]
            : [],
        });
        return;
      }

      if (pathname === '/api/cloud/devices/ack' && req.method === 'POST') {
        if (!auth.device) throw new ProviderError('DEVICE_REQUIRED', 403);
        const body = await readJsonBody(req);
        const state = body.state;
        const requestId = String(body.id || body.requestId || '');
        if (!['inserted', 'blocked', 'uncertain'].includes(state) || !requestId
            || (body.receiptKey !== undefined && (typeof body.receiptKey !== 'string' || !/^[a-f0-9]{64}$/.test(body.receiptKey)))) {
          throw new ProviderError('INVALID_DELIVERY_STATUS', 400);
        }
        const ackRes = await store.ackDelivery({
          deviceId: auth.device._id,
          requestId,
          state,
          ...(body.receiptKey ? { receiptKey: body.receiptKey } : {}),
          reason: typeof body.reason === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(body.reason) ? body.reason : '',
          now: now(),
        });
        if (!ackRes.ok) throw new ProviderError(ackRes.error, 404);
        sendJson(res, 200, {
          id: ackRes.delivery.requestId,
          state: ackRes.delivery.state,
          reason: ackRes.delivery.reason || '',
          updatedAt: ackRes.delivery.updatedAt,
        });
        return;
      }

      if (pathname === '/api/cloud/pair/invite' && req.method === 'POST') {
        if (!auth.device || auth.device.kind !== 'desktop') {
          throw new ProviderError('HOST_DESKTOP_REQUIRED', 403);
        }
        const body = await readJsonBody(req);
        const defaultTtl = VALID_TTLS.has(body.defaultTtl) ? body.defaultTtl : '3h';
        const hostName = String(body.hostName || auth.device.name || 'TypeBridge Desktop').trim().slice(0, 100);
        const invite = randomToken('tb_inv_');
        const expiresAt = now() + INVITE_TTL_MS;
        const created = await store.createPairInvite({
          hostDeviceId: auth.device._id,
          hostName,
          inviteHash: sha256Hex(invite),
          defaultTtl,
          expiresAt,
          now: now(),
        });
        if (!created.ok) throw new ProviderError(created.error, 400);
        const qrPayload = {
          v: 2,
          cloudUrl: originBase,
          invite,
          hostDeviceId: String(auth.device._id),
          hostName,
          defaultTtl,
          expiresAt,
        };
        const encoded = Buffer.from(JSON.stringify(qrPayload), 'utf8').toString('base64url');
        const qrUri = `typebridge://pair?data=${encoded}`;
        sendJson(res, 200, {
          ok: true,
          qrPayload,
          qrUri,
          expiresAt,
          defaultTtl,
          hostDeviceId: String(auth.device._id),
          hostName,
        });
        return;
      }

      if (pathname === '/api/desktop/send' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const { requestId, envelope, retryTag, recipient } = body;
        if (!envelope || 'text' in body) throw new ProviderError('ENCRYPTED_DELIVERY_REQUIRED', 426);
        if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(requestId) ||
            typeof retryTag !== 'string' || !/^[a-f0-9]{64}$/.test(retryTag) ||
            typeof recipient !== 'string' || !/^[a-f0-9]{32}$/.test(envelope.id) ||
            typeof envelope.data !== 'string' || envelope.data.length > 3000000 || !/^[A-Za-z0-9_-]+$/.test(envelope.data) ||
            typeof envelope.key !== 'string' || !/^[A-Za-z0-9_-]{342}$/.test(envelope.key) ||
            typeof envelope.iv !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(envelope.iv)) throw new ProviderError('INVALID_ENVELOPE', 400);
        const delivery = await enqueueAndOptionallyWait({
          auth, requestId, recipient, retryTag,
          envelope: { id: envelope.id, iv: envelope.iv, key: envelope.key, data: envelope.data },
          targetDeviceId: typeof body.desktopTargetId === 'string' ? body.desktopTargetId : '',
          useGuest: body.useGuest,
          waitMs: body.waitMs,
        });
        sendJson(res, 200, delivery);
        return;
      }

      if (pathname === '/api/desktop/delivery' && req.method === 'GET') {
        const id = String(rawUrl.searchParams.get('id') || '');
        if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new ProviderError('INVALID_REQUEST_ID', 400);
        const senderKey = auth.device
          ? `dev:${auth.device._id}`
          : (auth.guestSession ? `guest:${auth.guestSession._id}` : 'anon');
        const d = await store.getDeliveryByRequest({ senderKey, requestId: id });
        if (!d) throw new ProviderError('DELIVERY_NOT_FOUND', 404);
        if (['inserted', 'blocked', 'expired', 'uncertain'].includes(d.state) && typeof store.purgeDelivery === 'function') {
          await store.purgeDelivery({ senderKey, requestId: id }).catch(() => {});
        }
        sendJson(res, 200, {
          id: d.requestId,
          state: d.state,
          reason: d.reason || '',
          updatedAt: d.updatedAt,
        });
        return;
      }

      if (['/api/speech/ticket', '/api/speech/resolve'].includes(pathname) && req.method === 'POST') {
        if (!billingUser || demoAccess) throw new ProviderError('LIVE_UNAVAILABLE', 403);
        const body = await readJsonBody(req);
        const { registry } = await loadEffectiveRegistry(billingUser, auth.kind === 'device' ? auth.user : null);
        sendJson(res, 200, await mobileSpeech(pathname, body, registry));
        return;
      }

      if (pathname === '/api/rewrite' && req.method === 'POST') {
        if (!billingUser) throw new ProviderError('UNAUTHORIZED', 401);
        const body = await readJsonBody(req);
        const input = validateRewrite(body);
        const { registry } = await loadEffectiveRegistry(billingUser, auth.kind === 'device' ? auth.user : null);
        const result = await rewriteText(input, registry);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/transcribe/upload' && req.method === 'POST') {
        if (!billingUser) throw new ProviderError('UNAUTHORIZED', 401);
        if (!recordingStore) throw new ProviderError('LARGE_AUDIO_UNAVAILABLE', 503);
        const body = await readJsonBody(req);
        const upload = await recordingStore.createUpload({ sizeBytes: body.sizeBytes, mimeType: body.mimeType, ownerScope: recordingOwnerScope(auth) });
        if (!upload) throw new ProviderError('INVALID_AUDIO', 400);
        if (!ownerEnv.CRON_SECRET) recordingStore.removeStale().catch(() => {});
        sendJson(res, 200, upload);
        return;
      }

      if (pathname === '/api/transcribe' && req.method === 'POST') {
        if (!billingUser) throw new ProviderError('UNAUTHORIZED', 401);
        // Only the Cloud may point a provider at a link, and only at its own private uploads.
        const body = await readJsonBody(req);
        for (const internalField of ['audioFilePath', 'audioBuffer', 'audioSourceUrl', 'audioSourceKey', 'audioSourceBytes']) {
          delete body[internalField];
        }
        const blobPathname = typeof body.audioBlobPathname === 'string' ? body.audioBlobPathname : '';
        const ownerScope = blobPathname ? recordingOwnerScope(auth) : '';
        if (blobPathname) {
          if (!recordingStore) throw new ProviderError('LARGE_AUDIO_UNAVAILABLE', 503);
          if (!isRecordingPath(blobPathname, ownerScope)) throw new ProviderError('INVALID_AUDIO', 400);
        }
        let result;
        let input;
        try {
          const { registry } = await loadEffectiveRegistry(billingUser, auth.kind === 'device' ? auth.user : null);
          if (blobPathname) {
            const stored = await recordingStore.openForReading(blobPathname, ownerScope);
            if (!stored) throw new ProviderError('INVALID_AUDIO', 400);
            body.audioSourceUrl = stored.readUrl;
            body.audioSourceKey = blobPathname;
            body.audioSourceBytes = stored.sizeBytes;
          }
          input = validateInput(body, registry.adapters.map((a) => a.id));
          result = await processRecording(input, registry);
        } finally {
          if (blobPathname) await recordingStore.remove(blobPathname, ownerScope).catch(() => {});
        }
        const finalText = String(result.output || result.transcript || '').trim();
        const ownHistory = enableHostedHistory === true && auth.kind === 'device' && !auth.guestSession &&
          auth.user?.isOwner && body.useGuest !== true && body.segmentChunk !== true;
        if (finalText && ownHistory) {
          await store.recordTranscript({
            userId: billingUser._id,
            ownerSubject,
            deviceId: auth.device?._id,
            requestId: input.requestId,
            text: finalText.slice(0, 200000),
            transcript: String(result.transcript || finalText).slice(0, 200000),
            language: input.language,
            mode: input.mode,
            model: result.judge?.model || result.candidates?.[0]?.model || 'typebridge-cloud',
            source: typeof body.source === 'string' ? body.source : 'phone-cloud',
            now: now(),
          });
          if (lfUrl) {
            await syncToLearningFeedOwner(result, input.language);
          }
        }
        const payload = {
          ...result,
          id: input.requestId,
          status: result.emptyAfterVoiceCommandStrip ? 'empty_voice_command' : 'completed',
        };
        if (input.deliverToDesktop && finalText) payload.delivery = { state: 'blocked', reason: 'ENCRYPT_ON_SENDING_DEVICE' };
        sendJson(res, 200, payload);
        return;
      }

      throw new ProviderError('NOT_FOUND', 404);
    } catch (error) {
      const status = error instanceof ProviderError && error.status ? error.status : 500;
      const code = error instanceof ProviderError && error.code ? error.code : 'INTERNAL_ERROR';
      sendJson(res, status, {
        error: code,
        ...(error instanceof ProviderError && error.providerErrors ? { providerErrors: error.providerErrors } : {}),
      });
    }
  };
}
