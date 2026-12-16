import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { sign } from 'node:crypto';
import path from 'node:path';
import { newIdentity, openRequest, sealResponse, b64 } from './crypto.mjs';

export function relayOrigin(value) {
  const url = new URL(value);
  if (url.origin !== value.replace(/\/$/, '') ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('INVALID_RELAY_ORIGIN');
  }
  return url.origin;
}

export async function resolveRelay({ configured, cloudUrl, directory, fetcher = fetch }) {
  if (configured) return relayOrigin(configured);
  if (!cloudUrl) throw new Error('RELAY_CONFIGURATION_REQUIRED');
  const file = path.join(directory, 'relay-discovery.json');
  try {
    const response = await fetcher(new URL('/api/health', cloudUrl), {
      redirect: 'error', signal: AbortSignal.timeout(3500),
    });
    if (!response.ok && (response.status !== 503 ||
        response.headers.get('content-type')?.split(';')[0] !== 'application/json')) {
      throw new Error('RELAY_DISCOVERY_FAILED');
    }
    const info = await response.json();
    if (info.service !== 'typebridge-cloud') throw new Error('UNEXPECTED_SERVICE');
    if (!response.ok && (info.ok !== false || info.error !== 'ACCOUNT_STORAGE_UNAVAILABLE')) {
      throw new Error('RELAY_DISCOVERY_FAILED');
    }
    const relay = relayOrigin(info.relayUrl);
    await writeFile(file, JSON.stringify({ cloudUrl, relay }), { mode: 0o600 }).catch(() => {});
    return relay;
  } catch {
    const saved = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
    if (saved.cloudUrl === cloudUrl) return relayOrigin(saved.relay);
    throw new Error('RELAY_DISCOVERY_FAILED');
  }
}

export async function loadIdentity(directory) {
  await mkdir(directory, { recursive: true });
  const filename = path.join(directory, 'remote-identity.json');
  try { return JSON.parse(await readFile(filename, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const identity = newIdentity();
  await writeFile(filename, JSON.stringify(identity), { mode: 0o600, flag: 'wx' });
  return identity;
}
export function connectRelay({ identity, relay, port, onStatus = () => {}, handleRequest = null }) {
  const parsed = new URL(relay);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1')) throw new Error('HTTPS_REQUIRED');
  let socket, timer, heartbeatTimer, pongTimer, stopped = false, backoff = 1000;
  const seen = new Map();
  const allowed = new Set(['/api/pair', '/api/status', '/api/desktop/send', '/api/desktop/delivery', '/api/transcribe', '/api/rewrite', '/api/speech/ticket', '/api/speech/resolve']);
  function stopHeartbeat() {
    clearInterval(heartbeatTimer);
    clearTimeout(pongTimer);
    heartbeatTimer = undefined;
    pongTimer = undefined;
  }
  function startHeartbeat(ws) {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (stopped || socket !== ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
        clearTimeout(pongTimer);
        pongTimer = setTimeout(() => {
          if (!stopped && socket === ws) {
            try { ws.close(); } catch { }
          }
        }, 12000);
        pongTimer.unref?.();
      } catch {
        try { ws.close(); } catch { }
      }
    }, 25000);
    heartbeatTimer.unref?.();
  }
  async function message(event) {
    try {
      const packet = JSON.parse(event.data);
      if (packet.type === 'pong') {
        clearTimeout(pongTimer);
        pongTimer = undefined;
        return;
      }
      if (packet.type === 'challenge') {
        socket.send(JSON.stringify({ type: 'authenticate', signature: b64(sign('sha256', Buffer.from(packet.nonce), identity.privateKey)) }));
      } else if (packet.type === 'ready') { backoff = 1000; startHeartbeat(socket); onStatus({ connected: true, relay }); }
      else if (packet.type === 'request') {
        const { envelope } = packet;
        if (seen.has(envelope.id)) return;
        const { key, request } = openRequest(identity.privateKey, envelope);
        seen.set(envelope.id, Date.now());
        for (const [id, at] of seen) if (Date.now() - at > 180000) seen.delete(id);
        let response;
        if (typeof handleRequest === 'function') {
          try { response = await handleRequest(request); }
          catch { response = { status: 500, body: { error: 'FAST_PASTE_FAILED' } }; }
          if (!response || typeof response.status !== 'number') response = { status: 500, body: { error: 'FAST_PASTE_FAILED' } };
        } else {
          const url = new URL(request.path, `http://127.0.0.1:${port}`);
          if (url.origin !== `http://127.0.0.1:${port}` || !allowed.has(url.pathname) || !['GET', 'POST'].includes(request.method))
            response = { status: 403, body: { error: 'FORBIDDEN' } };
          else {
            const res = await fetch(url, { method: request.method, redirect: 'error', signal: AbortSignal.timeout(65000),
              headers: { authorization: `Bearer ${request.token || ''}`, 'content-type': 'application/json', 'x-typebridge-remote': '1' },
              ...(request.method === 'POST' ? { body: JSON.stringify(request.body) } : {}) });
            response = { status: res.status, body: await res.json() };
          }
        }
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'response', envelope: sealResponse(key, envelope.id, response) }));
      }
    } catch { /* Invalid ciphertext is never forwarded, logged or retried. */ }
  }
  function connect() {
    if (stopped) return;
    stopHeartbeat();
    const url = new URL(`/room/${identity.room}/desktop`, relay);
    url.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('key', identity.publicKey);
    socket = new WebSocket(url);
    socket.addEventListener('message', message);
    socket.addEventListener('error', () => socket.close());
    socket.addEventListener('close', () => {
      stopHeartbeat();
      onStatus({ connected: false, relay });
      if (!stopped) { timer = setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 30000); }
    });
  }
  connect();
  return () => { stopped = true; stopHeartbeat(); clearTimeout(timer); socket?.close(); };
}
