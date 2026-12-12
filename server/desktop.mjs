import { randomUUID, createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { ProviderError } from './providers.mjs';

export function createDesktopBridge({ now = Date.now } = {}) {
  const instanceId = randomUUID();
  const jobs = new Map();
  let receiver = null;

  function status() {
    return {
      id: receiver?.id || '',
      name: receiver?.name || hostname(),
      connected: Boolean(receiver && !receiver.paused && now() - receiver.lastSeen < 8000),
    };
  }

  function requireConnected(targetId) {
    const current = status();
    if (!current.connected || (targetId && targetId !== current.id)) throw new ProviderError('DESKTOP_NOT_CONNECTED', 503);
    return current.id;
  }

  function enqueue({ requestId, output, transformed = true, needsReview = false }, targetId, owner = 'local') {
    const fingerprint = createHash('sha256').update(targetId + '\0' + output).digest('hex');
    const previous = jobs.get(requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint || previous.owner !== owner) throw new ProviderError('REQUEST_ID_CONFLICT', 409);
      return delivery(requestId);
    }
    if (jobs.size >= 200) {
      const finished = [...jobs].find(([, job]) => job.state !== 'queued' && job.state !== 'claimed');
      if (!finished) throw new ProviderError('DESKTOP_QUEUE_FULL', 429);
      jobs.delete(finished[0]);
    }
    jobs.set(requestId, { id: requestId, text: output, targetId, fingerprint, owner,
      state: !transformed || needsReview ? 'review_required' : 'queued',
      reason: !transformed ? 'TRANSFORMATION_INCOMPLETE' : needsReview ? 'UNCERTAIN_WORDS' : '',
      createdAt: now(),
    });
    return delivery(requestId);
  }

  function delivery(id, owner) {
    const job = jobs.get(id);
    if (!job || (owner && job.owner !== owner)) throw new ProviderError('DELIVERY_NOT_FOUND', 404);
    return { id: job.id, state: job.state, reason: job.reason, updatedAt: job.updatedAt || job.createdAt };
  }

  function poll({ clientId, name, paused = false }) {
    if (typeof clientId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(clientId)
      || typeof name !== 'string' || !name.trim() || name.length > 100) throw new ProviderError('INVALID_DESKTOP', 400);
    if (receiver && now() - receiver.lastSeen < 8000 && receiver.id !== clientId) throw new ProviderError('DESKTOP_ALREADY_CONNECTED', 409);
    receiver = { id: clientId, name: name.trim(), lastSeen: now(), paused: paused === true };
    if (receiver.paused) {
      for (const job of jobs.values()) if (job.targetId === clientId && ['queued', 'claimed'].includes(job.state)) {
        job.state = 'blocked'; job.reason = 'RECEIVER_PAUSED'; job.text = ''; job.updatedAt = now();
      }
      return { instanceId, jobs: [], desktop: status() };
    }
    for (const job of jobs.values()) {
      if (job.targetId !== clientId || !['queued', 'claimed'].includes(job.state)) continue;
      if (now() - job.createdAt > 60000) {
        job.state = 'expired';
        job.reason = 'DELIVERY_EXPIRED';
        continue;
      }
      job.state = 'claimed';
      return { instanceId, jobs: [{ id: job.id, text: job.text }], desktop: status() };
    }
    return { instanceId, jobs: [], desktop: status() };
  }

  function acknowledge({ clientId, id, state, reason = '' }) {
    const job = jobs.get(id);
    if (!job || job.targetId !== clientId) throw new ProviderError('DELIVERY_NOT_FOUND', 404);
    if (!['inserted', 'blocked', 'uncertain'].includes(state) || typeof reason !== 'string' || !/^[A-Z_0-9]{0,80}$/.test(reason)) {
      throw new ProviderError('INVALID_DELIVERY_STATUS', 400);
    }
    if (job.state === 'claimed') {
      job.state = state;
      job.reason = reason;
      job.updatedAt = now();
      job.text = '';
    }
    return delivery(id);
  }

  function cancelOwner(owner) {
    for (const job of jobs.values()) if (job.owner === owner && ['queued', 'claimed'].includes(job.state)) {
      job.state = 'blocked'; job.reason = 'DEVICE_REVOKED'; job.text = ''; job.updatedAt = now();
    }
  }
  return { status, requireConnected, enqueue, delivery, poll, acknowledge, cancelOwner };
}
