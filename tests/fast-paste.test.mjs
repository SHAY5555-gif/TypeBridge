import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createCloudBackend, createMemoryCloudStore } from '../server/cloud-backend.mjs';
import { createCloudLink } from '../server/cloud-link.mjs';
import { createServer, compareVersions, fetchLatestRelease } from '../server/index.mjs';
import { sealRequest, openResponse } from '../server/crypto.mjs';

const RELAY_WORKER_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../relay/worker.mjs');

async function waitUntil(fn, timeoutMs = 10000, stepMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('TIMED_OUT_WAITING');
}

test('fast paste goes phone to desktop in one direct relay hop, rejects forged tickets, and never pastes the queued copy twice', { timeout: 60000 }, async (t) => {
  const deliverySecret = 'fast-relay-' + randomBytes(12).toString('hex');
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: RELAY_WORKER_PATH,
    compatibilityDate: '2026-11-01',
    durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
    port: 0,
    bindings: { TYPEBRIDGE_DELIVERY_SECRET: deliverySecret },
  }));
  t.after(() => mf.dispose());
  const relayUrl = String(await mf.ready).replace(/\/$/, '');

  const store = createMemoryCloudStore();
  let cloudOrigin = '';
  let handler = null;
  const cloudSrv = http.createServer((req, res) => handler(req, res));
  await new Promise((r) => cloudSrv.listen(0, '127.0.0.1', r));
  cloudOrigin = `http://127.0.0.1:${cloudSrv.address().port}`;
  handler = createCloudBackend({
    store,
    keystoreSecret: 'fast-keystore-' + randomBytes(12).toString('hex'),
    deliveryRelaySecret: deliverySecret,
    oauthRelayUrl: relayUrl,
    publicOrigin: cloudOrigin,
    ownerEmail: 'user@example.com',
  });

  const deskDir = mkdtempSync(path.join(tmpdir(), 'tb-fast-desk-'));
  t.after(() => {
    cloudSrv.closeAllConnections();
    cloudSrv.close();
    rmSync(deskDir, { recursive: true, force: true });
  });

  // Sign the desktop in once so cloud-link.json and the delivery key exist on disk.
  const bootstrapLink = createCloudLink({ cloudUrl: cloudOrigin, dataDirectory: deskDir, hostName: 'Fast-Desk' });
  {
    const { authUrl, state } = bootstrapLink.startGoogleSignIn({ loopbackPort: 4318 });
    const challenge = new URL(authUrl).searchParams.get('challenge');
    await store.upsertUserAndCreateAuthTicket({
      googleSub: 'sub-fast-user', email: 'user@example.com', name: 'Fast User', picture: '', isOwner: true,
      state, clientChallenge: challenge, expiresAt: Date.now() + 60000, now: Date.now(),
    });
    await bootstrapLink.completeGoogleCallback({ state, error: '' });
    bootstrapLink.stopFastChannel();
  }

  const deskToken = 'f'.repeat(48);
  const deskServer = createServer({ token: deskToken, dataDirectory: deskDir, cloudUrl: cloudOrigin, providerEnv: {} });
  await new Promise((r) => deskServer.listen(0, '127.0.0.1', r));
  const deskRoot = `http://127.0.0.1:${deskServer.address().port}`;
  const deskHeaders = { authorization: `Bearer ${deskToken}`, 'content-type': 'application/json' };

  // Simulated desktop UI: long-polls the local service and pastes every job it receives.
  const received = [];
  let stopUi = false;
  const uiLoop = (async () => {
    while (!stopUi) {
      const res = await fetch(`${deskRoot}/api/desktop/poll`, {
        method: 'POST',
        headers: deskHeaders,
        body: JSON.stringify({ clientId: 'fast-ui-client-1', name: 'Fast-Desk', paused: false, waitMs: 1500 }),
      }).then((r) => r.json()).catch(() => ({ jobs: [] }));
      for (const job of res.jobs || []) {
        received.push({ id: job.id, text: job.text, at: performance.now() });
        await fetch(`${deskRoot}/api/desktop/ack`, {
          method: 'POST',
          headers: deskHeaders,
          body: JSON.stringify({ clientId: 'fast-ui-client-1', id: job.id, state: 'inserted', reason: '' }),
        });
      }
    }
  })();
  t.after(async () => {
    stopUi = true;
    await uiLoop.catch(() => {});
    deskServer.closeAllConnections();
    deskServer.close();
  });

  await waitUntil(async () => {
    const st = await fetch(`${deskRoot}/api/cloud-link/status`, { headers: deskHeaders }).then((r) => r.json());
    return st.fastPaste?.connected === true;
  }, 15000, 150);

  // Phone signs in to the same Google account.
  const verifier = randomBytes(32).toString('base64url');
  const phoneState = 'st_' + randomBytes(16).toString('base64url');
  await store.upsertUserAndCreateAuthTicket({
    googleSub: 'sub-fast-user', email: 'user@example.com', name: 'Fast User', picture: '', isOwner: true,
    state: phoneState, clientChallenge: createHash('sha256').update(verifier, 'utf8').digest('base64url'),
    expiresAt: Date.now() + 60000, now: Date.now(),
  });
  const phone = await fetch(`${cloudOrigin}/api/auth/google/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state: phoneState, verifier, installationId: 'tb-and-fast-phone-1', kind: 'phone', name: 'Pixel-Fast' }),
  }).then((r) => r.json());
  assert.equal(phone.ok, true);
  const phoneHeaders = { authorization: `Bearer ${phone.token}`, 'content-type': 'application/json' };

  const target = await fetch(`${cloudOrigin}/api/cloud/delivery-target`, {
    method: 'POST', headers: phoneHeaders, body: JSON.stringify({ desktopTargetId: '', useGuest: false }),
  }).then((r) => r.json());
  assert.ok(target.fast, 'delivery-target must offer the direct tunnel');
  assert.equal(target.fast.room, createHash('sha256').update(Buffer.from(target.publicKey, 'base64url')).digest('hex'));
  assert.equal(target.fast.relay, relayUrl);
  assert.equal(target.fast.ticket.senderName, 'Pixel-Fast');

  async function sendDirect(payload) {
    const { key, envelope } = sealRequest(target.publicKey, payload);
    const res = await fetch(`${target.fast.relay}/room/${target.fast.room}/request`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope),
    });
    assert.equal(res.status, 200);
    return openResponse(key, await res.json());
  }

  // 1. Happy path: one relay hop, pasted and confirmed in well under a second.
  const started = performance.now();
  const ok = await sendDirect({ id: 'fast-req-0001', recipient: target.id, text: 'הדבקה מהירה מהטלפון', ticket: target.fast.ticket });
  const elapsed = performance.now() - started;
  assert.equal(ok.status, 200);
  assert.equal(ok.body.state, 'inserted');
  assert.equal(ok.body.fast, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].text, 'הדבקה מהירה מהטלפון');
  assert.ok(elapsed < 1000, `fast paste took ${Math.round(elapsed)}ms`);

  // 2. Forged ticket and wrong recipient are rejected and never reach the desktop.
  const forged = await sendDirect({
    id: 'fast-req-0002', recipient: target.id, text: 'זיוף',
    ticket: { ...target.fast.ticket, sig: Buffer.alloc(32, 7).toString('base64url') },
  });
  assert.equal(forged.status, 401);
  const renamed = await sendDirect({
    id: 'fast-req-0003', recipient: target.id, text: 'שם מזויף', ticket: { ...target.fast.ticket, senderName: 'Someone-Else' },
  });
  assert.equal(renamed.status, 401);
  const wrongRecipient = await sendDirect({ id: 'fast-req-0004', recipient: 'not-this-desktop', text: 'x', ticket: target.fast.ticket });
  assert.equal(wrongRecipient.status, 403);
  assert.equal(received.length, 1);

  // 3. A fallback copy of the same request through the queued cloud path is confirmed without a second paste.
  const queued = sealRequest(target.publicKey, { id: 'fast-req-0001', recipient: target.id, text: 'הדבקה מהירה מהטלפון' });
  const queuedRes = await fetch(`${cloudOrigin}/api/desktop/send`, {
    method: 'POST',
    headers: phoneHeaders,
    body: JSON.stringify({
      requestId: 'fast-req-0001',
      envelope: queued.envelope,
      retryTag: randomBytes(32).toString('hex'),
      recipient: target.id,
      desktopTargetId: target.id,
      waitMs: 6000,
    }),
  }).then((r) => r.json());
  assert.equal(queuedRes.state, 'inserted');
  assert.equal(received.length, 1, 'queued duplicate must not paste twice');

  // 4. The queue path still works for new requests when the tunnel is not used.
  const plain = sealRequest(target.publicKey, { id: 'queue-req-0005', recipient: target.id, text: 'נתיב תור רגיל' });
  const plainRes = await fetch(`${cloudOrigin}/api/desktop/send`, {
    method: 'POST',
    headers: phoneHeaders,
    body: JSON.stringify({
      requestId: 'queue-req-0005',
      envelope: plain.envelope,
      retryTag: randomBytes(32).toString('hex'),
      recipient: target.id,
      desktopTargetId: target.id,
      waitMs: 6000,
    }),
  }).then((r) => r.json());
  assert.equal(plainRes.state, 'inserted');
  assert.equal(received.length, 2);
  assert.equal(received[1].text, 'נתיב תור רגיל');
});

test('update checker picks the installer for this OS with its published checksum and compares versions numerically', async () => {
  assert.equal(compareVersions('0.10.5', '0.10.4'), 1);
  assert.equal(compareVersions('0.10.10', '0.10.9'), 1);
  assert.equal(compareVersions('v0.11.0', '0.10.99'), 1);
  assert.equal(compareVersions('0.10.4', '0.10.4'), 0);
  assert.equal(compareVersions('0.9.9', '0.10.0'), -1);

  const sha = 'a'.repeat(64);
  const fakeFetch = async (url) => {
    const u = String(url);
    if (u === 'https://api.github.com/repos/SHAY5555-gif/TypeBridge/releases/latest') {
      return Response.json({
        tag_name: 'v0.10.9',
        body: 'Faster paste',
        assets: [
          { name: 'TypeBridge-0.10.9-macos-universal.dmg', size: 900, browser_download_url: 'https://github.com/SHAY5555-gif/TypeBridge/releases/download/v0.10.9/TypeBridge-0.10.9-macos-universal.dmg' },
          { name: 'TypeBridge-0.10.9-windows-x64.zip', size: 500, browser_download_url: 'https://github.com/SHAY5555-gif/TypeBridge/releases/download/v0.10.9/TypeBridge-0.10.9-windows-x64.zip' },
          { name: 'Evil-0.10.9-windows-x64.zip', size: 1, browser_download_url: 'https://evil.example/x.zip' },
          { name: 'SHA256SUMS.txt', size: 10, browser_download_url: 'https://github.com/SHAY5555-gif/TypeBridge/releases/download/v0.10.9/SHA256SUMS.txt' },
        ],
      });
    }
    if (u.endsWith('/SHA256SUMS.txt')) {
      return new Response(`${sha}  TypeBridge-0.10.9-macos-universal.dmg\n${'b'.repeat(64)}  TypeBridge-0.10.9-windows-x64.zip\n`);
    }
    throw new Error('Unexpected ' + u);
  };
  const mac = await fetchLatestRelease({ fetcher: fakeFetch, platform: 'darwin', currentVersion: '0.10.5' });
  assert.equal(mac.available, true);
  assert.equal(mac.latest, '0.10.9');
  assert.equal(mac.sha256, sha);
  assert.match(mac.url, /macos-universal\.dmg$/);
  const win = await fetchLatestRelease({ fetcher: fakeFetch, platform: 'win32', currentVersion: '0.10.5' });
  assert.equal(win.available, true);
  assert.equal(win.sha256, 'b'.repeat(64));
  assert.match(win.url, /^https:\/\/github\.com\/.+windows-x64\.zip$/);
  const same = await fetchLatestRelease({ fetcher: fakeFetch, platform: 'win32', currentVersion: '0.10.9' });
  assert.equal(same.available, false);
});
