import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { hostname } from 'node:os';
import { ProviderError } from './providers.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
export function createDeviceStore({ filename, now = Date.now } = {}) {
  const devices = filename && existsSync(filename) ? JSON.parse(readFileSync(filename, 'utf8')) : [];
  let invite = null;
  function persist() {
    if (!filename) return;
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename + '.tmp', JSON.stringify(devices), { mode: 0o600 });
    renameSync(filename + '.tmp', filename);
  }
  return {
    invite(ttlKind = "permanent") {
      invite = { secret: randomBytes(32).toString('base64url'), expiresAt: now() + 300000, ttlKind, claim: null };
      return { invite: invite.secret, expiresAt: invite.expiresAt, name: hostname() };
    },
    pair({ invite: supplied, name, installationId } = {}) {
      if (typeof supplied !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(supplied) || supplied.length !== invite?.secret.length
        || !timingSafeEqual(Buffer.from(supplied), Buffer.from(invite.secret)) || now() > invite.expiresAt)
        throw new ProviderError('PAIRING_EXPIRED', 401);
      if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f]/.test(name)
        || typeof installationId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(installationId))
        throw new ProviderError('INVALID_DEVICE', 400);
      if (invite.claim) {
        if (invite.claim.installationId !== installationId) throw new ProviderError('PAIRING_USED', 409);
        return invite.claim.result;
      }
      const token = randomBytes(32).toString('base64url');
      const device = { id: randomUUID(), name: name.trim(), tokenHash: hash(token), createdAt: now(), lastSeen: now() };
      const duration = { '3h': 10800000, '24h': 86400000 }[invite.ttlKind];
      if (duration) device.expiresAt = now() + duration;
      devices.push(device);
      persist();
      const result = { token, deviceId: device.id, name: hostname() };
      invite.claim = { installationId, result };
      return result;
    },
    authorize(token) {
      if (typeof token !== 'string' || token.length > 200) return null;
      const digest = hash(token);
      const device = devices.find(item => !item.revokedAt && item.tokenHash === digest);
      if (!device || (device.expiresAt && now() >= device.expiresAt)) return null;
      if (now() - device.lastSeen > 60000) { device.lastSeen = now(); persist(); }
      return device.id;
    },
    list() { return devices.map(({ tokenHash, ...device }) => device); },
    isActive(id) { return devices.some(item => item.id === id && !item.revokedAt && (!item.expiresAt || now() < item.expiresAt)); },
    revoke(id) {
      const device = devices.find(item => item.id === id);
      if (!device) throw new ProviderError('DEVICE_NOT_FOUND', 404);
      device.revokedAt = now();
      if (invite?.claim?.result.deviceId === id) invite = null;
      persist();
      return { revoked: true };
    },
  };
}
