import test from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { fileURLToPath } from 'node:url';
import { createDeviceStore } from '../server/devices.mjs';
import { newIdentity, sealRequest, openRequest, sealResponse, openResponse } from '../server/crypto.mjs';
import { createServer } from '../server/index.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectRelay, resolveRelay } from '../server/remote.mjs';

test('one-time pairing, expiry, scoped tokens and revocation', () => {
  let time = 10000;
  const devices = createDeviceStore({ now: () => time });
  const invitation = devices.invite();
  const input = { invite: invitation.invite, name: 'Phone', installationId: 'phone-installation-one' };
  const first = devices.pair(input);
  assert.deepEqual(devices.pair(input), first, 'lost pairing response can be retried by the same installation');
  assert.throws(() => devices.pair({ ...input, installationId: 'phone-installation-two' }), /PAIRING_USED/);
  assert.equal(devices.authorize(first.token), first.deviceId);
  assert.equal(devices.authorize('wrong'), null);
  assert.ok(!JSON.stringify(devices.list()).includes(first.token));
  devices.revoke(first.deviceId);
  assert.equal(devices.authorize(first.token), null);
  assert.throws(() => devices.pair(input), /PAIRING_EXPIRED/);
  const expired = devices.invite(); time += 300001;
  assert.throws(() => devices.pair({ ...input, invite: expired.invite }), /PAIRING_EXPIRED/);
});

test('encrypted envelopes bind key, request ID and direction and reject tampering', () => {
  const identity = newIdentity();
  const payload = { text: 'שלום English 🌍', token: 'private-token' };
  const sealed = sealRequest(identity.publicKey, payload);
  assert.ok(!JSON.stringify(sealed.envelope).includes('private-token'));
  const opened = openRequest(identity.privateKey, sealed.envelope);
  assert.deepEqual(opened.request, payload);
  const response = sealResponse(opened.key, sealed.envelope.id, { status: 200, body: payload });
  assert.deepEqual(openResponse(sealed.key, response).body, payload);
  assert.throws(() => openResponse(sealed.key, sealed.envelope));
  assert.throws(() => openResponse(sealed.key, { ...response, id: 'f'.repeat(32) }));
  const changed = Buffer.from(response.data, 'base64url'); changed[0] ^= 1;
  assert.throws(() => openResponse(sealed.key, { ...response, data: changed.toString('base64url') }));
  assert.throws(() => openRequest(newIdentity().privateKey, sealed.envelope));
});

test('real local Worker + WebSocket + encryption + device authorization round trip', { timeout: 30000 }, async t => {
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, scriptPath: fileURLToPath(new URL('../relay/worker.mjs', import.meta.url)),
    compatibilityDate: '2026-11-01', durableObjects: { ROOMS: { className: 'Room', useSQLite: true } }, port: 0 }));
  t.after(() => mf.dispose());
  const relay = String(await mf.ready).replace(/\/$/, '');
  const identity = newIdentity(), devices = createDeviceStore(), token = 'master-token-'.repeat(4);
  const remote = { identity, relay, connected: false };
  const server = createServer({ token, devices, remote, registry: { adapters: [{ id: 'synthetic', label: 'Example engine', model: 'fixture-model', configured: true }], judge: {} } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  let ready;
  const connected = new Promise(resolve => { ready = resolve; });
  const close = connectRelay({ identity, relay, port: server.address().port, onStatus: state => { Object.assign(remote, state); if (state.connected) ready(); } });
  t.after(close);
  await Promise.race([connected, new Promise((_, reject) => setTimeout(() => reject(new Error('relay did not connect')), 10000).unref())]);
  async function request(path, bearer, body) {
    const sealed = sealRequest(identity.publicKey, { path, token: bearer, method: body ? 'POST' : 'GET', ...(body ? { body } : {}) });
    const response = await fetch(`${relay}/room/${identity.room}/request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealed.envelope) });
    assert.equal(response.status, 200);
    return openResponse(sealed.key, await response.json());
  }
  const invite = devices.invite();
  const paired = await request('/api/pair', '', { invite: invite.invite, installationId: 'test-installation-one', name: 'Test phone' });
  assert.equal(paired.status, 200);
  const phoneToken = paired.body.token;
  const phoneStatus = await request('/api/status', phoneToken);
  assert.equal(phoneStatus.status, 200);
  assert.deepEqual(Object.keys(phoneStatus.body).sort(), ['desktop', 'providers']);
  assert.deepEqual(Object.keys(phoneStatus.body.desktop).sort(), ['connected', 'id', 'name']);
  assert.equal(phoneStatus.body.desktop.connected, false);
  assert.deepEqual(phoneStatus.body.providers, [{ id: 'synthetic', configured: true }]);
  assert.equal((await request('/api/status', token)).status, 401, 'master token is unusable over relay');
  assert.equal((await request('/api/desktop/poll', phoneToken, { clientId: 'stolen-desktop', name: 'bad' })).status, 403);
  assert.equal((await request('/api/admin/devices', phoneToken)).status, 403);
  const local = `http://127.0.0.1:${server.address().port}`;
  await fetch(local + '/api/desktop/poll', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'test-desktop', name: 'TEST-PC' }) });
  const connectedStatus = await request('/api/status', phoneToken);
  assert.deepEqual(connectedStatus.body.desktop, { id: 'test-desktop', name: 'TEST-PC', connected: true });
  const adminStatus = await (await fetch(local + '/api/status', { headers: { authorization: `Bearer ${token}` } })).json();
  for (const field of ['account', 'providerKeys', 'cloud', 'cloudLink', 'stats']) assert.ok(field in adminStatus);
  const sent = await request('/api/desktop/send', phoneToken, { requestId: 'remote-text-request', text: 'שלום from the phone', desktopTargetId: 'test-desktop' });
  assert.equal(sent.body.state, 'queued');
  const second = devices.pair({ invite: devices.invite().invite, installationId: 'test-installation-two', name: 'Other phone' });
  assert.equal((await request('/api/desktop/delivery?id=remote-text-request', second.token)).status, 404);
  assert.equal((await request('/api/desktop/send', second.token, { requestId: 'remote-text-request', text: 'שלום from the phone', desktopTargetId: 'test-desktop' })).status, 409);
  devices.revoke(paired.body.deviceId);
  assert.equal((await request('/api/status', phoneToken)).status, 401);
  assert.equal((await request('/api/status', second.token)).status, 200);
  close();
  let offline;
  for (let attempt = 0; attempt < 20; attempt++) {
    const packet = sealRequest(identity.publicKey, { path: '/api/status', method: 'GET', token: second.token });
    offline = await fetch(`${relay}/room/${identity.room}/request`, { method: 'POST', body: JSON.stringify(packet.envelope) });
    if (offline.status === 503) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(offline.status, 503);
  assert.equal((await offline.json()).error, 'DESKTOP_OFFLINE');
});

test('relay discovery caches the trusted service origin for offline startup', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'typebridge-discovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cloudUrl = 'https://cloud.example.org';
  const relay = 'https://relay.example.org';
  const fetcher = async url => {
    assert.equal(url.href, cloudUrl + '/api/health');
    return Response.json({ service: 'typebridge-cloud', relayUrl: relay });
  };
  assert.equal(await resolveRelay({ cloudUrl, directory, fetcher }), relay);
  const unavailable = { service: 'typebridge-cloud', ok: false, error: 'ACCOUNT_STORAGE_UNAVAILABLE', relayUrl: 'https://new-relay.example.org' };
  for (const response of [
    Response.json(unavailable, { status: 502 }),
    Response.json({ ...unavailable, error: 'MAINTENANCE' }, { status: 503 }),
    Response.json({ ...unavailable, ok: true }, { status: 503 }),
    Response.json({ ...unavailable, service: 'other-service' }, { status: 503 }),
    Response.json({ ...unavailable, relayUrl: unavailable.relayUrl + '/health' }, { status: 503 }),
    new Response(JSON.stringify(unavailable), { status: 503 }),
  ]) {
    assert.equal(await resolveRelay({ cloudUrl, directory, fetcher: async () => response }), relay);
  }
  const offline = async () => { throw new Error('offline'); };
  assert.equal(await resolveRelay({ cloudUrl, directory, fetcher: offline }), relay);
  await assert.rejects(resolveRelay({ cloudUrl: 'https://other.example.org', directory, fetcher: offline }), /DISCOVERY_FAILED/);
  await assert.rejects(resolveRelay({ configured: 'https://relay.example.org/private' }), /INVALID_RELAY_ORIGIN/);
});
