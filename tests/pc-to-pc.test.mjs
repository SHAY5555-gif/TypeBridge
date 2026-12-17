import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCloudBackend, createMemoryCloudStore } from '../server/cloud-backend.mjs';
import { createCloudLink, parseGuestInviteInput } from '../server/cloud-link.mjs';
import { createServer } from '../server/index.mjs';

function createEphemeralRelayServer(secret) {
  const handoffs = new Map();
  const srv = http.createServer(async (req, res) => {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${secret}`) {
      res.writeHead(401).end();
      return;
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/handoff/')) {
      const id = url.pathname.slice('/handoff/'.length);
      if (req.method === 'PUT') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        handoffs.set(id, Buffer.concat(chunks).toString('utf8'));
        res.writeHead(204).end();
        return;
      }
      if (req.method === 'POST') {
        if (!handoffs.has(id)) {
          res.writeHead(410).end();
          return;
        }
        const val = handoffs.get(id);
        handoffs.delete(id);
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(val);
        return;
      }
    }
    res.writeHead(404).end();
  });
  return { srv, handoffs };
}

test('parseGuestInviteInput accepts pair URI, base64url payload, and raw token while blocking origin mismatches', () => {
  const payload = {
    v: 2,
    cloudUrl: 'https://typebridge-cloud.vercel.app',
    invite: 'tb_inv_1234567890abcdef123456',
    hostDeviceId: 'dev_host_1',
    hostName: 'MacBook-Studio',
    defaultTtl: '24h',
    expiresAt: Date.now() + 60000,
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const uri = `typebridge://pair?data=${b64}`;

  const fromUri = parseGuestInviteInput(uri, 'https://typebridge-cloud.vercel.app');
  assert.equal(fromUri.invite, payload.invite);
  assert.equal(fromUri.hostName, 'MacBook-Studio');
  assert.equal(fromUri.defaultTtl, '24h');

  const fromB64 = parseGuestInviteInput(b64, 'https://typebridge-cloud.vercel.app/');
  assert.equal(fromB64.invite, payload.invite);

  const fromRaw = parseGuestInviteInput('tb_inv_1234567890abcdef123456', 'https://typebridge-cloud.vercel.app');
  assert.equal(fromRaw.invite, payload.invite);

  assert.throws(
    () => parseGuestInviteInput(uri, 'https://other-cloud.example.com'),
    (err) => err.code === 'CLOUD_ORIGIN_MISMATCH'
  );

  const v1B64 = Buffer.from(JSON.stringify({ v: 1, relay: 'wss://x', room: 'r' }), 'utf8').toString('base64url');
  assert.throws(
    () => parseGuestInviteInput(`typebridge://pair?data=${v1B64}`, 'https://typebridge-cloud.vercel.app'),
    (err) => err.code === 'CLOUD_INVITE_REQUIRED'
  );
});

test('computer-to-computer guest pairing code delivers E2EE paste across different computers and wipes handoff immediately', async (t) => {
  const relaySecret = 'relay-secret-' + randomBytes(16).toString('hex');
  const keystoreSecret = 'keystore-secret-' + randomBytes(16).toString('hex');
  const relay = createEphemeralRelayServer(relaySecret);
  await new Promise((r) => relay.srv.listen(0, '127.0.0.1', r));
  const relayOrigin = `http://127.0.0.1:${relay.srv.address().port}`;

  const store = createMemoryCloudStore();
  let cloudOrigin = '';
  const cloudSrv = http.createServer((req, res) => {
    const handler = createCloudBackend({
      store,
      keystoreSecret,
      deliveryRelaySecret: relaySecret,
      oauthRelayUrl: relayOrigin,
      publicOrigin: cloudOrigin,
      ownerEmail: 'owner@example.com',
    });
    return handler(req, res);
  });
  await new Promise((r) => cloudSrv.listen(0, '127.0.0.1', r));
  cloudOrigin = `http://127.0.0.1:${cloudSrv.address().port}`;

  const dirHostMac = mkdtempSync(path.join(tmpdir(), 'tb-mac-host-'));
  const dirSenderWin = mkdtempSync(path.join(tmpdir(), 'tb-win-sender-'));
  const tokenMac = 'm'.repeat(48);
  const tokenWin = 'w'.repeat(48);

  const macServer = createServer({ token: tokenMac, dataDirectory: dirHostMac, cloudUrl: cloudOrigin });
  const winServer = createServer({ token: tokenWin, dataDirectory: dirSenderWin, cloudUrl: cloudOrigin });
  await new Promise((r) => macServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => winServer.listen(0, '127.0.0.1', r));

  t.after(() => {
    macServer.closeAllConnections();
    macServer.close();
    winServer.closeAllConnections();
    winServer.close();
    cloudSrv.closeAllConnections();
    cloudSrv.close();
    relay.srv.closeAllConnections();
    relay.srv.close();
    rmSync(dirHostMac, { recursive: true, force: true });
    rmSync(dirSenderWin, { recursive: true, force: true });
  });

  const macUrl = `http://127.0.0.1:${macServer.address().port}`;
  const winUrl = `http://127.0.0.1:${winServer.address().port}`;
  const macHeaders = { authorization: `Bearer ${tokenMac}`, 'content-type': 'application/json' };
  const winHeaders = { authorization: `Bearer ${tokenWin}`, 'content-type': 'application/json' };

  // 1. Computer B (Mac) generates a pairing code for remote screen-sharing paste
  const inviteRes = await fetch(`${macUrl}/api/cloud-link/pair/invite`, {
    method: 'POST',
    headers: macHeaders,
    body: JSON.stringify({ defaultTtl: '3h', hostName: 'Studio-MacBook' }),
  }).then((r) => r.json());
  assert.equal(inviteRes.ok, true);
  assert.match(inviteRes.qrUri, /^typebridge:\/\/pair\?data=/);

  // Computer B polls once so its RSA-OAEP public key is registered and lastSeenAt is live
  const initialPoll = await fetch(`${macUrl}/api/desktop/poll`, {
    method: 'POST',
    headers: macHeaders,
    body: JSON.stringify({ clientId: 'mac-client-1', name: 'Studio-MacBook', paused: false }),
  }).then((r) => r.json());
  assert.deepEqual(initialPoll.jobs, []);

  // 2. Computer A (Windows) claims Computer B's pairing code via /api/cloud-link/pair/claim
  const claimRes = await fetch(`${winUrl}/api/cloud-link/pair/claim`, {
    method: 'POST',
    headers: winHeaders,
    body: JSON.stringify({ code: inviteRes.qrUri, ttl: '24h' }),
  }).then((r) => r.json());
  assert.equal(claimRes.ok, true);
  assert.equal(claimRes.guestTarget.active, true);
  assert.equal(claimRes.guestTarget.hostName, 'Studio-MacBook');
  assert.equal(claimRes.guestTarget.ttlKind, '24h');

  // A recording captured for the previous guest must not reach this new pairing.
  const stale = await fetch(`${winUrl}/api/cloud-link/send`, {
    method: 'POST', headers: winHeaders,
    body: JSON.stringify({ requestId: 'pc2pc-stale-001', text: 'Previous guest only',
      desktopTargetId: 'previous-guest-id', useGuest: true, waitMs: 0 }),
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error, 'DELIVERY_TARGET_CHANGED');
  assert.equal(relay.handoffs.size, 0);

  // 3. Computer A sends dictated Hebrew+English text to Computer B concurrently while Computer B polls & acks
  const secretSentence = 'שלום מהמחשב השולח ישירות לתוך ה-Mac בשיתוף מסך!';
  const sendPromise = fetch(`${winUrl}/api/cloud-link/send`, {
    method: 'POST',
    headers: winHeaders,
    body: JSON.stringify({
      requestId: 'pc2pc-req-0001',
      desktopTargetId: claimRes.guestTarget.hostDeviceId,
      text: secretSentence,
      useGuest: true,
      waitMs: 4000,
    }),
  }).then((r) => r.json());

  try {
    await new Promise((r) => setTimeout(r, 920));
    assert.equal(relay.handoffs.size, 1);
    const rawStoredCiphertext = [...relay.handoffs.values()][0];
    assert.equal(rawStoredCiphertext.includes(secretSentence), false, 'Relay must never hold plaintext');

    const macPoll = await fetch(`${macUrl}/api/desktop/poll`, {
      method: 'POST',
      headers: macHeaders,
      body: JSON.stringify({ clientId: 'mac-client-1', name: 'Studio-MacBook', paused: false }),
    }).then((r) => r.json());
    assert.equal(macPoll.jobs.length, 1);
    assert.equal(macPoll.jobs[0].id, 'pc2pc-req-0001');
    assert.equal(macPoll.jobs[0].text, secretSentence);
    assert.equal(relay.handoffs.size, 0, 'Relay handoff wiped immediately on pickup');

    await fetch(`${macUrl}/api/desktop/ack`, {
      method: 'POST',
      headers: macHeaders,
      body: JSON.stringify({ clientId: 'mac-client-1', id: 'pc2pc-req-0001', state: 'inserted', reason: '' }),
    });

    const sendDone = await sendPromise;
    assert.equal(sendDone.state, 'inserted');
    assert.equal(sendDone.targetName, 'Studio-MacBook');
  } finally {
    await sendPromise.catch(() => {});
  }

  // 4. Leaving guest target disconnects cleanly
  const leaveRes = await fetch(`${winUrl}/api/cloud-link/guest/leave`, {
    method: 'POST',
    headers: winHeaders,
    body: '{}',
  }).then((r) => r.json());
  assert.equal(leaveRes.guestTarget, null);
});

test('same-account Google Cloud Mesh delivers E2EE paste between two computers (Windows <-> Mac)', async (t) => {
  const relaySecret = 'mesh-relay-' + randomBytes(16).toString('hex');
  const keystoreSecret = 'mesh-ks-' + randomBytes(16).toString('hex');
  const relay = createEphemeralRelayServer(relaySecret);
  await new Promise((r) => relay.srv.listen(0, '127.0.0.1', r));
  const relayOrigin = `http://127.0.0.1:${relay.srv.address().port}`;

  const store = createMemoryCloudStore();
  let cloudOrigin = '';
  const cloudSrv = http.createServer((req, res) => {
    const handler = createCloudBackend({
      store,
      keystoreSecret,
      deliveryRelaySecret: relaySecret,
      oauthRelayUrl: relayOrigin,
      publicOrigin: cloudOrigin,
      ownerEmail: 'user@example.com',
      now: () => clock,
    });
    return handler(req, res);
  });
  await new Promise((r) => cloudSrv.listen(0, '127.0.0.1', r));
  cloudOrigin = `http://127.0.0.1:${cloudSrv.address().port}`;

  const dirCompA = mkdtempSync(path.join(tmpdir(), 'tb-mesh-a-'));
  const dirCompB = mkdtempSync(path.join(tmpdir(), 'tb-mesh-b-'));
  t.after(() => {
    cloudSrv.closeAllConnections();
    cloudSrv.close();
    relay.srv.closeAllConnections();
    relay.srv.close();
    rmSync(dirCompA, { recursive: true, force: true });
    rmSync(dirCompB, { recursive: true, force: true });
  });

  async function signInDesktop(link) {
    const { authUrl, state } = link.startGoogleSignIn({ loopbackPort: 4318 });
    const parsedStart = new URL(authUrl);
    const challenge = parsedStart.searchParams.get('challenge');
    await store.upsertUserAndCreateAuthTicket({
      googleSub: 'sub-mesh-user-1',
      email: 'user@example.com',
      name: 'Mesh User',
      picture: '',
      isOwner: true,
      state,
      clientChallenge: challenge,
      expiresAt: Date.now() + 60000,
      now: Date.now(),
    });
    await link.completeGoogleCallback({ state, error: '' });
  }

  let clock = Date.now();
  const linkA = createCloudLink({ cloudUrl: cloudOrigin, dataDirectory: dirCompA, hostName: 'Desktop-Windows', now: () => clock });
  const linkB = createCloudLink({ cloudUrl: cloudOrigin, dataDirectory: dirCompB, hostName: 'MacBook-Pro', now: () => clock });

  await signInDesktop(linkA);
  await signInDesktop(linkB);
  await linkB.poll({ paused: false });
  const statusA = await linkA.refreshDevices();

  const targetMac = statusA.devices.find((d) => d.name === 'MacBook-Pro' && !d.isSelf);
  assert.ok(targetMac, 'MacBook-Pro appears in Windows Cloud Mesh devices');
  assert.equal(targetMac.online, true);

  const sendPromise = linkA.sendToDevice({
    requestId: 'mesh-pc2mac-001',
    text: 'Paste from Windows to Mac over Google Mesh',
    desktopTargetId: targetMac.id,
    useGuest: false,
    waitMs: 4000,
  });

  try {
    await new Promise((r) => setTimeout(r, 120));
    clock += 1000;
    const pollB = await linkB.poll({ paused: false });
    assert.equal(pollB.jobs.length, 1);
    assert.equal(pollB.jobs[0].text, 'Paste from Windows to Mac over Google Mesh');
    await linkB.ack({ id: 'mesh-pc2mac-001', state: 'inserted' });

    const delivered = await sendPromise;
    assert.equal(delivered.state, 'inserted');
    assert.equal(delivered.targetName, 'MacBook-Pro');
  } finally {
    await sendPromise.catch(() => {});
  }

  const senderToken = await linkA.ensureHostRegistered();
  for (const waitMs of [0, 4000]) {
    const requestId = 'mesh-uncertain-' + waitMs;
    const send = linkA.sendToDevice({ requestId, text: 'Synthetic uncertain paste', desktopTargetId: targetMac.id, waitMs });
    let claimed = false;
    for (let attempt = 0; attempt < 30 && !claimed; attempt++) {
      clock += 1000;
      const poll = await linkB.poll({ paused: false });
      claimed = poll.jobs.some(job => job.id === requestId);
      if (!claimed) await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.ok(claimed);
    await linkB.ack({ id: requestId, state: 'uncertain', reason: 'EDITOR_RESULT_UNKNOWN' });
    const receiptUrl = cloudOrigin + '/api/desktop/delivery?id=' + requestId;
    const fetchReceipt = () => fetch(receiptUrl, { headers: { Authorization: 'Bearer ' + senderToken } });
    const submitted = await send;
    const observed = waitMs ? submitted : await (await fetchReceipt()).json();
    assert.equal(observed.state, 'uncertain');
    assert.equal(observed.reason, 'EDITOR_RESULT_UNKNOWN');
    assert.equal((await fetchReceipt()).status, 404);
  }

  const third = createCloudLink({ cloudUrl: cloudOrigin, dataDirectory: path.join(dirCompA, 'another-sender'), hostName: 'Second sender', now: () => clock });
  await signInDesktop(third);
  const sameId = 'mesh-same-id-different-senders';
  for (const [sender, value] of [[linkA, 'first sender'], [third, 'second sender']]) {
    assert.equal((await sender.sendToDevice({ requestId: sameId, text: value, desktopTargetId: targetMac.id, waitMs: 0 })).state, 'queued');
  }
  const receiverToken = await linkB.ensureHostRegistered();
  const post = (route, body) => fetch(cloudOrigin + '/api/cloud/devices/' + route, {
    method: 'POST', headers: { Authorization: 'Bearer ' + receiverToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const first = (await (await post('poll', {})).json()).jobs[0];
  const second = (await (await post('poll', {})).json()).jobs[0];
  assert.equal(first.id, sameId);
  assert.equal(second.id, sameId);
  assert.match(first.receiptKey, /^[a-f0-9]{64}$/);
  assert.notEqual(first.receiptKey, second.receiptKey);
  assert.equal((await post('ack', { id: sameId, state: 'inserted' })).status, 404);
  assert.equal((await post('ack', { id: sameId, receiptKey: second.receiptKey, state: 'blocked' })).status, 200);
  assert.equal((await post('ack', { id: sameId, receiptKey: first.receiptKey, state: 'inserted' })).status, 200);
  for (const [sender, state] of [[linkA, 'inserted'], [third, 'blocked']]) {
    const token = await sender.ensureHostRegistered();
    const receipt = await fetch(cloudOrigin + '/api/desktop/delivery?id=' + sameId, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal((await receipt.json()).state, state);
  }
  await third.logout();

  // Verify GET /api/status returns BOTH online and offline desktop computers in `targets`
  // so Android/desktop target pickers never hide the computer list when one or both computers are asleep.
  clock += 60_000; // Both desktops now exceed the 45s online window
  await linkA.poll({ paused: false }); // Desktop-Windows is online; MacBook-Pro is offline

  const { state: phoneState, verifier: phoneVerifier } = (() => {
    const v = randomBytes(32).toString('base64url');
    const c = createHash('sha256').update(v, 'utf8').digest('base64url');
    const s = 'st_' + randomBytes(16).toString('base64url');
    return { state: s, verifier: v, challenge: c };
  })();
  const phoneChallenge = createHash('sha256').update(phoneVerifier, 'utf8').digest('base64url');
  await store.upsertUserAndCreateAuthTicket({
    googleSub: 'sub-mesh-user-1',
    email: 'user@example.com',
    name: 'Mesh User',
    picture: '',
    isOwner: true,
    state: phoneState,
    clientChallenge: phoneChallenge,
    expiresAt: clock + 60000,
    now: clock,
  });
  const phoneAuth = await fetch(`${cloudOrigin}/api/auth/google/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      state: phoneState,
      verifier: phoneVerifier,
      installationId: 'tb-and-phone-status-1',
      kind: 'phone',
      name: 'SM-F9710',
    }),
  }).then((r) => r.json());
  assert.equal(phoneAuth.ok, true);

  const stOneOnline = await fetch(`${cloudOrigin}/api/status`, {
    headers: { authorization: `Bearer ${phoneAuth.token}` },
  }).then((r) => r.json());
  assert.equal(stOneOnline.desktop.connected, true);
  assert.equal(stOneOnline.desktop.name, 'Desktop-Windows');
  assert.equal(stOneOnline.targets.length, 2, 'Both Windows (online) and Mac (offline) must appear in targets');
  assert.equal(stOneOnline.targets[0].name, 'Desktop-Windows');
  assert.equal(stOneOnline.targets[0].online, true);
  assert.equal(stOneOnline.targets[1].name, 'MacBook-Pro');
  assert.equal(stOneOnline.targets[1].online, false);

  // Advance clock so BOTH computers are offline: targets still lists both computers with online=false
  clock += 60_000;
  const stBothOffline = await fetch(`${cloudOrigin}/api/status`, {
    headers: { authorization: `Bearer ${phoneAuth.token}` },
  }).then((r) => r.json());
  assert.equal(stBothOffline.desktop.connected, false);
  assert.equal(stBothOffline.targets.length, 2, 'Both computers remain visible in targets even when both are off');
  assert.equal(stBothOffline.targets.every((d) => d.online === false), true);
});
