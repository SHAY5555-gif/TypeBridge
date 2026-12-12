import { newIdentity, openRequest, sealRequest, sealResponse } from '../server/crypto.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createCloudBackend, createMemoryCloudStore } from '../server/cloud-backend.mjs';
import { createDemoHandler, demoSpeechAdapter, demoRewriteJudge } from '../api/demo.mjs';
import { createServer } from '../server/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELAY_WORKER_PATH = path.resolve(__dirname, '../relay/worker.mjs');

function makeDummyWavBase64() {
  const buf = Buffer.alloc(44 + 1600, 0);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + 1600, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(1600, 40);
  return buf.toString('base64');
}

async function startMockServer(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let jsonBody = null;
    try { jsonBody = rawBody ? JSON.parse(rawBody) : null; } catch { jsonBody = null; }
    await handler(req, res, { rawBody, jsonBody });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function createMockGoogleOidc() {
  const profiles = {
    'owner-code': { sub: 'google-sub-owner', email: 'owner@example.org', name: 'Example Owner', picture: 'https://example.invalid/owner.png', email_verified: true },
    'student-code': { sub: 'google-sub-student', email: 'student@example.com', name: 'Student User', picture: 'https://example.invalid/student.png', email_verified: true },
    'guest-code': { sub: 'google-sub-guest', email: 'guest@example.com', name: 'Guest User', picture: 'https://example.invalid/guest.png', email_verified: true },
  };
  return startMockServer(async (req, res, { rawBody }) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/auth' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('MOCK_GOOGLE_AUTH');
      return;
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(rawBody);
      const code = form.get('code') || '';
      if (!profiles[code]) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ access_token: `mock-tok:${code}`, token_type: 'Bearer' }));
      return;
    }
    if (url.pathname === '/userinfo' && req.method === 'GET') {
      const auth = String(req.headers.authorization || '').replace(/^Bearer mock-tok:/, '');
      const profile = profiles[auth];
      if (!profile) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(profile));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
}

function startOAuthRelayMiniflare(oidcBaseUrl) {
  return new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: RELAY_WORKER_PATH,
    compatibilityDate: '2026-11-01',
    durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
    port: 0,
    bindings: {
      TYPEBRIDGE_DELIVERY_SECRET: 'fixture-only-delivery-relay',
      GOOGLE_CLIENT_ID: 'mock-google-client-id',
      GOOGLE_CLIENT_SECRET: 'mock-google-client-secret',
      OAUTH_STATE_SECRET: 'test-oauth-state-secret-0123456789abcdef',
      OAUTH_GOOGLE_AUTH_URL: `${oidcBaseUrl}/auth`,
      OAUTH_GOOGLE_TOKEN_URL: `${oidcBaseUrl}/token`,
      OAUTH_GOOGLE_USERINFO_URL: `${oidcBaseUrl}/userinfo`,
    },
  }));
}

async function waitUntil(fn, timeoutMs = 8000, stepMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, stepMs));
  }
  throw new Error('TIMED_OUT_WAITING');
}

function pkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier, 'utf8').digest('base64url');
  const state = randomBytes(20).toString('base64url');
  return { state, verifier, challenge };
}

test('Relay OAuth redirect_origin allows cloud deployment origin and rejects untrusted origins', { timeout: 25000 }, async t => {
  const oidc = await createMockGoogleOidc();
  t.after(oidc.close);
  const mf = startOAuthRelayMiniflare(oidc.baseUrl);
  t.after(() => mf.dispose());
  const relayUrl = String(await mf.ready).replace(/\/$/, '');

  const { state, challenge } = pkcePair();
  const okUrl = new URL(`${relayUrl}/oauth/google/start`);
  okUrl.searchParams.set('redirect_origin', 'https://typebridge-cloud.vercel.app');
  okUrl.searchParams.set('state', state);
  okUrl.searchParams.set('challenge', challenge);
  const okRes = await fetch(okUrl, { redirect: 'manual' });
  assert.equal(okRes.status, 302);
  const okLocation = new URL(okRes.headers.get('location'));
  assert.equal(okLocation.origin, oidc.baseUrl);
  assert.equal(okLocation.searchParams.get('redirect_uri'), `${relayUrl}/oauth/google/callback`);

  const longSignedState = `${'A'.repeat(215)}.${'B'.repeat(43)}`;
  const signedUrl = new URL(`${relayUrl}/oauth/google/start`);
  signedUrl.searchParams.set('redirect_origin', 'https://typebridge-cloud.vercel.app');
  signedUrl.searchParams.set('state', longSignedState);
  signedUrl.searchParams.set('challenge', challenge);
  const signedRes = await fetch(signedUrl, { redirect: 'manual' });
  assert.equal(signedRes.status, 302);

  const badUrl = new URL(`${relayUrl}/oauth/google/start`);
  badUrl.searchParams.set('redirect_origin', 'https://evil.example');
  badUrl.searchParams.set('state', state);
  badUrl.searchParams.set('challenge', challenge);
  const badRes = await fetch(badUrl, { redirect: 'manual' });
  assert.equal(badRes.status, 400);
  assert.equal((await badRes.json()).error, 'INVALID_OAUTH_REQUEST');
});

test('Cloud-native mesh: own-account sync across phone & desktop, standalone phone ASR, student isolation, and guest QR TTL + disconnect', { timeout: 45000 }, async t => {
  const oidc = await createMockGoogleOidc();
  t.after(oidc.close);
  const mf = startOAuthRelayMiniflare(oidc.baseUrl);
  t.after(() => mf.dispose());
  const relayUrl = String(await mf.ready).replace(/\/$/, '');

  const lfMutations = [];
  const mockLearningFeed = await startMockServer(async (req, res, { jsonBody }) => {
    if (req.url === '/api/mutation' && req.method === 'POST') {
      lfMutations.push({ headers: { ...req.headers }, body: jsonBody });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'success', value: { id: 'lf-note-1' } }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  t.after(mockLearningFeed.close);

  const seenProviders = [];
  let editGatewayCalls = 0;
  let fakeNowMs = Date.parse('2026-11-14T18:00:00Z');
  const mockFetchImpl = async (url, init = {}) => {
    const urlStr = String(url);
    if (urlStr.includes('/handoff/') && init.method === 'PUT') {
      const packet = JSON.parse(init.body);
      assert.deepEqual(Object.keys(packet).sort(), ['data', 'id', 'iv', 'key']);
      assert.ok(!init.body.includes('מהטלפון') && !init.body.includes('הדבקת אורח'));
    }
    if (urlStr === 'https://ai-gateway.vercel.sh/v1/decisions') {
      editGatewayCalls++;
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-edit-oidc');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'baseten/mammoth-1');
      return Response.json({
        model: body.model,
        provider_metadata: { gateway: { routing: { finalProvider: 'baseten' } } },
        answers: body.questions.map(({ name, type }) => ({ name, type, probability: 0.99 })),
      });
    }
    if (urlStr === 'https://api.elevenlabs.io/v1/speech-to-text') {
      const headers = new Headers(init.headers || {});
      seenProviders.push({ provider: 'elevenlabs', apiKey: headers.get('xi-api-key') || '' });
      return new Response(JSON.stringify({ text: 'שלום מהענן העצמאי' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (urlStr === 'https://api.openai.com/v1/responses') {
      const headers = new Headers(init.headers || {});
      const body = JSON.parse(String(init.body || '{}'));
      seenProviders.push({ provider: 'sol', auth: headers.get('authorization') || '' });
      const rawInput = typeof body.input === 'string' ? body.input : JSON.stringify(body.input || '');
      const isPolish = rawInput.includes('"mode":"polish"');
      const output = isPolish ? 'שלום מהענן העצמאי, משופר.' : 'שלום מהענן העצמאי';
      return new Response(JSON.stringify({
        id: 'resp-mock-1',
        status: 'completed',
        model: body.model || 'gpt-6.1-sol',
        service_tier: body.service_tier || 'ultrafast',
        output: [{
          type: 'message',
          content: [{
            type: 'output_text',
            text: JSON.stringify({
              transcript: 'שלום מהענן העצמאי',
              output,
              uncertainties: [],
              corrections: isPolish ? ['פיסוק'] : [],
            }),
          }],
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (urlStr.startsWith('https://generativelanguage.googleapis.com/')) {
      const headers = new Headers(init.headers || {});
      seenProviders.push({ provider: 'gemini', apiKey: headers.get('x-goog-api-key') || '' });
      return new Response(JSON.stringify({
        candidates: [{
          finishReason: 'STOP',
          content: {
            parts: [{
              text: JSON.stringify({
                transcript: 'שלום תלמיד',
                output: 'שלום תלמיד משופר',
                uncertainties: [],
                corrections: [],
              }),
            }],
          },
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return fetch(url, init);
  };

  let cloudHandler = null;
  const cloudHttp = http.createServer((req, res) => cloudHandler(req, res));
  await new Promise(resolve => cloudHttp.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    cloudHttp.closeAllConnections();
    cloudHttp.close();
  });
  const cloudUrl = `http://127.0.0.1:${cloudHttp.address().port}`;
  const store = createMemoryCloudStore();
  const historyWrites = [];
  const recordTranscript = store.recordTranscript;
  store.recordTranscript = args => {
    historyWrites.push(args.requestId);
    return recordTranscript(args);
  };
  const enqueue = store.enqueueDelivery;
  store.enqueueDelivery = args => {
    assert.match(args.text, /^[a-f0-9]{64}$/);
    assert.match(args.fingerprint, /^handoff:[a-f0-9]{64}$/);
    return enqueue(args);
  };
  cloudHandler = createCloudBackend({
    store,
    deliveryRelaySecret: 'fixture-only-delivery-relay',
    keystoreSecret: 'test-cloud-keystore-secret-0123456789abcdef',
    oauthRelayUrl: relayUrl,
    publicOrigin: cloudUrl,
    ownerEmail: 'owner@example.org', ownerSubject: 'google-sub-owner',
    getEditGatewayToken: () => 'test-edit-oidc',
    ownerEnv: {
      ELEVENLABS_API_KEY: 'owner-el-secret',
      OPENAI_API_KEY: 'owner-openai-secret',
    },
    ownerLearningFeedConvexUrl: mockLearningFeed.baseUrl,
    ownerLearningFeedDeployKey: 'lf-secret-key',
    fetchImpl: mockFetchImpl,
    now: () => fakeNowMs,
  });

  const catalogResponse = await fetch(cloudUrl + '/api/model-options');
  assert.equal(catalogResponse.status, 200);
  const catalog = await catalogResponse.json();
  for (const field of ['translationModel', 'translationEffort', 'translationSpeed']) {
    assert.ok(catalog[field].length > 0);
    const selections = new Set();
    for (const option of catalog[field]) {
      assert.deepEqual(Object.keys(option).sort(), ['label', 'value']);
      assert.ok(option.value && option.label);
      assert.ok(!selections.has(option.value));
      selections.add(option.value);
    }
  }

  for (const [path, fragment] of [['privacy', ''], ['account-deletion', '#account-deletion']]) {
    const response = await fetch(cloudUrl + '/api/' + path + '?ignored=sample', { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), relayUrl + '/privacy' + fragment);
  }

  const deskDir = mkdtempSync(path.join(tmpdir(), 'typebridge-cloud-desk-'));
  const desktopLocalToken = 'd'.repeat(48);
  const desktopServer = createServer({
    token: desktopLocalToken,
    dataDirectory: deskDir,
    cloudUrl,
    providerEnv: { TYPEBRIDGE_OAUTH_RELAY_URL: relayUrl, OWNER_GOOGLE_SUB: 'google-sub-owner', OWNER_GOOGLE_EMAIL: 'owner@example.org' },
  });
  await new Promise(resolve => desktopServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    desktopServer.closeAllConnections();
    desktopServer.close();
    rmSync(deskDir, { recursive: true, force: true });
  });
  const desktopRoot = `http://127.0.0.1:${desktopServer.address().port}`;

  const guestDeskDir = mkdtempSync(path.join(tmpdir(), 'typebridge-guest-desk-'));
  const guestDeskToken = 'g'.repeat(48);
  const guestDeskServer = createServer({
    token: guestDeskToken,
    dataDirectory: guestDeskDir,
    cloudUrl,
    providerEnv: { TYPEBRIDGE_OAUTH_RELAY_URL: relayUrl, OWNER_GOOGLE_SUB: 'google-sub-owner', OWNER_GOOGLE_EMAIL: 'owner@example.org' },
  });
  await new Promise(resolve => guestDeskServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    guestDeskServer.closeAllConnections();
    guestDeskServer.close();
    rmSync(guestDeskDir, { recursive: true, force: true });
  });
  const guestDeskRoot = `http://127.0.0.1:${guestDeskServer.address().port}`;

  async function signInCloudClient({ code, kind, installationId, name }) {
    const { state, verifier, challenge } = pkcePair();
    const startUrl = new URL(`${cloudUrl}/api/auth/google/start`);
    startUrl.searchParams.set('state', state);
    startUrl.searchParams.set('challenge', challenge);
    startUrl.searchParams.set('platform', kind);
    const step1 = await fetch(startUrl, { redirect: 'manual' });
    assert.equal(step1.status, 302);
    const step2 = await fetch(step1.headers.get('location'), { redirect: 'manual' });
    assert.equal(step2.status, 302);
    const relayState = new URL(step2.headers.get('location')).searchParams.get('state');
    const step3 = await fetch(
      `${relayUrl}/oauth/google/callback?state=${encodeURIComponent(relayState)}&code=${encodeURIComponent(code)}`,
      { redirect: 'manual' }
    );
    assert.equal(step3.status, 302);
    const cloudCbRes = await fetch(step3.headers.get('location'));
    assert.equal(cloudCbRes.status, 200);

    const completeRes = await fetch(`${cloudUrl}/api/auth/google/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state, verifier, installationId, kind, name }),
    });
    assert.equal(completeRes.status, 200);
    return completeRes.json();
  }

  async function signInDesktopViaLoopback(deskRoot, localToken, code) {
    const startRes = await fetch(`${deskRoot}/api/auth/google/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${localToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    const { authUrl } = await startRes.json();
    const step1 = await fetch(authUrl, { redirect: 'manual' });
    assert.equal(step1.status, 302);
    const step1b = await fetch(step1.headers.get('location'), { redirect: 'manual' });
    assert.equal(step1b.status, 302);
    const relayState = new URL(step1b.headers.get('location')).searchParams.get('state');
    const step2 = await fetch(
      `${relayUrl}/oauth/google/callback?state=${encodeURIComponent(relayState)}&code=${encodeURIComponent(code)}`,
      { redirect: 'manual' }
    );
    assert.equal(step2.status, 302);
    const step3 = await fetch(step2.headers.get('location'), { redirect: 'manual' });
    assert.equal(step3.status, 302);
    const localCb = step3.headers.get('location');
    assert.ok(localCb.startsWith(`${deskRoot}/api/auth/cloud/callback`));
    const finalRes = await fetch(localCb);
    assert.equal(finalRes.status, 200);
  }

  // B. Owner signs in on Desktop + Phone 1 -> zero-QR auto-mesh + standalone Phone ASR + LF mirror.
  await signInDesktopViaLoopback(desktopRoot, desktopLocalToken, 'owner-code');
  const phone1 = await signInCloudClient({
    code: 'owner-code',
    kind: 'android',
    installationId: 'android-fold-1',
    name: 'Pixel Fold',
  });
  assert.equal(phone1.ok, true);
  assert.equal(phone1.account.isOwner, true);
  assert.equal(phone1.account.email, 'owner@example.org');

  const deskCloudStatus = await fetch(`${desktopRoot}/api/cloud-link/status`, {
    headers: { authorization: `Bearer ${desktopLocalToken}` },
  }).then(r => r.json());
  assert.equal(deskCloudStatus.enabled, true);
  assert.equal(deskCloudStatus.account.email, 'owner@example.org');
  const ownerDesktopDevice = deskCloudStatus.devices.find(d => d.isSelf && d.kind === 'desktop');
  assert.ok(ownerDesktopDevice, 'Desktop must register itself in cloud mesh');

  const learnEdit = { ownerSubject: phone1.account.sub, originalText: 'תפתח שוב את TypeBrdige במחשב', editedText: 'תפתח שוב את TypeBridge במחשב' };
  const learnResponse = await fetch(`${desktopRoot}/api/dictionary/learn-edit`, {
    method: 'POST',
    headers: { authorization: `Bearer ${desktopLocalToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(learnEdit),
  });
  assert.equal(learnResponse.status, 200);
  const learned = await learnResponse.json();
  assert.deepEqual(learned.learned.map(({ term, replacement }) => [term, replacement]), [['TypeBrdige', 'TypeBridge']]);
  const ownerDictionary = await fetch(`${desktopRoot}/api/dictionary`, {
    headers: { authorization: `Bearer ${desktopLocalToken}` },
  }).then(r => r.json());
  assert.equal(ownerDictionary.items[0].autoLearned, true);

  const phoneLearn = await fetch(`${cloudUrl}/api/dictionary/learn-edit`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(learnEdit),
  });
  assert.equal(phoneLearn.status, 403);
  assert.equal(editGatewayCalls, 1);

  const phoneDevices = await fetch(`${cloudUrl}/api/cloud/devices`, {
    headers: { authorization: `Bearer ${phone1.token}` },
  }).then(r => r.json());
  assert.ok(phoneDevices.devices.some(d => d.id === phone1.device.id && d.isSelf));
  assert.ok(phoneDevices.devices.some(d => d.id === ownerDesktopDevice.id && d.kind === 'desktop'));

  // Make Desktop appear idle/offline via clock advance past 45s window to verify Phone ASR still runs purely in cloud without storing Convex history.
  fakeNowMs += 50_000;
  const probeHealth = await fetch(`${cloudUrl}/api/health?probe=1`).then(r => r.json());
  assert.equal(probeHealth.handoffOk, true);

  const standaloneTranscribe = await fetch(`${cloudUrl}/api/transcribe`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-cloud-standalone-1',
      audioBase64: makeDummyWavBase64(),
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
      deliverToDesktop: false,
    }),
  });
  assert.equal(standaloneTranscribe.status, 200);
  const trJson = await standaloneTranscribe.json();
  assert.equal(trJson.output, 'שלום מהענן העצמאי');
  assert.equal(seenProviders[0].apiKey, 'owner-el-secret');
  assert.equal(historyWrites.length, 0, 'Hosted cloud must never store dictated transcript history by default');
  assert.equal(lfMutations.length, 0, 'Hosted cloud must never mirror transcripts unless explicitly opted in');

  const standaloneRewrite = await fetch(`${cloudUrl}/api/rewrite`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-cloud-rewrite-1',
      text: 'שלום מהענן העצמאי',
      mode: 'polish',
      language: 'he',
      targetLanguage: 'he',
    }),
  });
  assert.equal(standaloneRewrite.status, 200);
  assert.equal((await standaloneRewrite.json()).output, 'שלום מהענן העצמאי, משופר.');

  // C. Bidirectional cross-device delivery: Phone 1 -> Desktop, Desktop -> Phone 1, Phone 1 -> Phone 2.
  const deskOnlinePoll = await fetch(`${desktopRoot}/api/desktop/poll`, {
    method: 'POST',
    headers: { authorization: `Bearer ${desktopLocalToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: 'owner-desk-client-1', name: 'Owner PC', paused: false }),
  });
  assert.equal(deskOnlinePoll.status, 200);

  let stopPollingDesk = false;
  const deskWorkerPromise = (async () => {
    while (!stopPollingDesk) {
      const pollRes = await fetch(`${desktopRoot}/api/desktop/poll`, {
        method: 'POST',
        headers: { authorization: `Bearer ${desktopLocalToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: 'owner-desk-client-1', name: 'Owner PC', paused: false }),
      }).then(r => r.json());
      if (pollRes.jobs?.length) {
        const job = pollRes.jobs[0];
        await fetch(`${desktopRoot}/api/desktop/ack`, {
          method: 'POST',
          headers: { authorization: `Bearer ${desktopLocalToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ id: job.id, state: 'inserted' }),
        });
        return job;
      }
      await new Promise(r => setTimeout(r, 250));
    }
    return null;
  })();

  async function prepareDelivery(token, body, guest = false) {
    const headers = guest ? { 'x-typebridge-guest-token': token } : { authorization: 'Bearer ' + token };
    let target;
    await waitUntil(async () => {
      const r = await fetch(cloudUrl + '/api/cloud/delivery-target', {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ desktopTargetId: body.desktopTargetId, useGuest: guest }),
      });
      if (r.ok) target = await r.json();
      return !!target;
    });
    const { text, ...rest } = body;
    const { envelope } = sealRequest(target.publicKey, { text, recipient: target.id, id: body.requestId });
    return { ...rest, envelope, recipient: target.id, retryTag: 'a'.repeat(64) };
  }

  async function registerPhone(phone) {
    const identity = newIdentity();
    const response = await fetch(cloudUrl + '/api/cloud/devices/key', {
      method: 'POST', headers: { authorization: 'Bearer ' + phone.token, 'content-type': 'application/json' },
      body: JSON.stringify({ publicKey: identity.publicKey }),
    });
    assert.equal(response.status, 200);
    return identity;
  }

  const legacy = await fetch(cloudUrl + '/api/desktop/send', {
    method: 'POST', headers: { authorization: 'Bearer ' + phone1.token, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'legacy-send', text: 'fixture' }),
  });
  assert.equal(legacy.status, 426);
  const phoneKeys = await registerPhone(phone1);
  const p2dRes = await fetch(`${cloudUrl}/api/desktop/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(await prepareDelivery(phone1.token, {
      requestId: 'req-p2d-cloud-1',
      text: 'מהטלפון לדסקטופ דרך הענן',
      desktopTargetId: ownerDesktopDevice.id,
      waitMs: 4000,
    })),
  });
  assert.equal(p2dRes.status, 200);
  const p2dJson = await p2dRes.json();
  const polledOnDesk = await deskWorkerPromise;
  stopPollingDesk = true;
  assert.equal(polledOnDesk?.text, 'מהטלפון לדסקטופ דרך הענן');
  assert.equal(p2dJson.state, 'inserted');
  const purgedAfterInsert = await store.getDeliveryByRequest({
    senderKey: `dev:${phone1.device.id}`,
    requestId: 'req-p2d-cloud-1',
  });
  assert.equal(purgedAfterInsert, null, 'Completed cloud delivery record must be deleted immediately');

  let phoneReceived = null;
  const phonePollWorker = (async () => {
    return waitUntil(async () => {
      const p = await fetch(`${cloudUrl}/api/cloud/devices/poll`, {
        method: 'POST',
        headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ paused: false }),
      }).then(r => r.json());
      if (p.jobs?.length) {
        phoneReceived = openRequest(phoneKeys.privateKey, p.jobs[0].envelope).request;
        await fetch(`${cloudUrl}/api/cloud/devices/ack`, {
          method: 'POST',
          headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ id: phoneReceived.id, state: 'inserted' }),
        });
        return phoneReceived;
      }
      return null;
    });
  })();

  const d2pRes = await fetch(`${desktopRoot}/api/cloud-link/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${desktopLocalToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-d2p-cloud-1',
      text: 'מהמחשב לטלפון דרך הענן',
      desktopTargetId: phone1.device.id,
      waitMs: 4000,
    }),
  });
  assert.equal(d2pRes.status, 200);
  const d2pJson = await d2pRes.json();
  await phonePollWorker;
  assert.equal(phoneReceived?.text, 'מהמחשב לטלפון דרך הענן');
  assert.equal(d2pJson.state, 'inserted');

  const phone2 = await signInCloudClient({
    code: 'owner-code',
    kind: 'android',
    installationId: 'android-s24-2',
    name: 'Galaxy S24',
  });
  const phone2Keys = await registerPhone(phone2);
  const phone2PollWorker = waitUntil(async () => {
    const p = await fetch(`${cloudUrl}/api/cloud/devices/poll`, {
      method: 'POST',
      headers: { authorization: `Bearer ${phone2.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: false }),
    }).then(r => r.json());
    if (p.jobs?.length) {
      await fetch(`${cloudUrl}/api/cloud/devices/ack`, {
        method: 'POST',
        headers: { authorization: `Bearer ${phone2.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ id: p.jobs[0].id, state: 'inserted' }),
      });
      return openRequest(phone2Keys.privateKey, p.jobs[0].envelope).request;
    }
    return null;
  });

  const p2pRes = await fetch(`${cloudUrl}/api/desktop/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phone1.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(await prepareDelivery(phone1.token, {
      requestId: 'req-p2p-cloud-1',
      text: 'בין שני טלפונים באותו חשבון',
      desktopTargetId: phone2.device.id,
      waitMs: 4000,
    })),
  }).then(r => r.json());
  const deliveredPhone2 = await phone2PollWorker;
  assert.equal(deliveredPhone2.text, 'בין שני טלפונים באותו חשבון');
  assert.equal(p2pRes.state, 'inserted');

  // D. Student isolation: cannot use owner keys or write to owner Learning Feed, uses own encrypted cloud key.
  const studentPhone = await signInCloudClient({
    code: 'student-code',
    kind: 'android',
    installationId: 'student-phone-1',
    name: 'Student Pixel',
  });
  assert.equal(studentPhone.account.isOwner, false);
  const lfCountBeforeStudent = lfMutations.length;
  const writesBeforeStudent = historyWrites.length;
  assert.equal(writesBeforeStudent, 0);

  const studentStatusBefore = await fetch(`${cloudUrl}/api/status`, {
    headers: { authorization: `Bearer ${studentPhone.token}` },
  }).then(r => r.json());
  assert.ok(studentStatusBefore.providers.every(p => p.configured === false));

  const studentBlockedTr = await fetch(`${cloudUrl}/api/transcribe`, {
    method: 'POST',
    headers: { authorization: `Bearer ${studentPhone.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-student-blocked-1',
      audioBase64: makeDummyWavBase64(),
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
      deliverToDesktop: false,
    }),
  });
  assert.equal(studentBlockedTr.ok, false);
  assert.equal(lfMutations.length, lfCountBeforeStudent);

  const studentSaveKeys = await fetch(`${cloudUrl}/api/providers/keys`, {
    method: 'POST',
    headers: { authorization: `Bearer ${studentPhone.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ elevenlabs: 'student-el-secret', gemini: 'student-gem-secret' }),
  });
  assert.equal(studentSaveKeys.status, 200);
  const studentKeyStatus = await studentSaveKeys.json();
  assert.equal(studentKeyStatus.providers.find(p => p.id === 'elevenlabs')?.configured, true);

  const countProvidersBeforeStudent = seenProviders.length;
  const studentAllowedTr = await fetch(`${cloudUrl}/api/transcribe`, {
    method: 'POST',
    headers: { authorization: `Bearer ${studentPhone.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-student-allowed-1',
      audioBase64: makeDummyWavBase64(),
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
      deliverToDesktop: false,
    }),
  });
  assert.equal(studentAllowedTr.status, 200);
  const studentElCall = seenProviders.slice(countProvidersBeforeStudent).find(c => c.provider === 'elevenlabs');
  assert.equal(studentElCall?.apiKey, 'student-el-secret');
  assert.equal(lfMutations.length, lfCountBeforeStudent, 'Student transcripts must never mirror to owner Learning Feed');

  assert.equal(historyWrites.length, writesBeforeStudent);

  function parseCloudInviteResponse(resBody) {
    const uri = Object.values(resBody || {}).find(v => typeof v === 'string' && v.startsWith('typebridge://pair?data='));
    if (uri) {
      const decoded = JSON.parse(Buffer.from(uri.slice('typebridge://pair?data='.length), 'base64url').toString('utf8'));
      assert.equal(decoded.v, 2);
      assert.ok(decoded.invite);
      return { invite: decoded.invite, defaultTtl: decoded.defaultTtl || resBody?.defaultTtl || '3h', uri, decoded };
    }
    assert.ok(resBody?.invite, `Missing invite URI/token in ${JSON.stringify(Object.keys(resBody || {}))}`);
    return { invite: resBody.invite, defaultTtl: resBody.defaultTtl || '3h', uri: '', decoded: resBody };
  }

  // E. Cross-account Guest QR (3h default, 24h, permanent), expiration, and immediate disconnect.
  const invite3hRes = await fetch(`${guestDeskRoot}/api/cloud-link/pair/invite`, {
    method: 'POST',
    headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ hostName: 'Colleague PC' }),
  });
  assert.equal(invite3hRes.status, 200);
  const invite3hBody = await invite3hRes.json();
  const invite3h = parseCloudInviteResponse(invite3hBody);
  assert.equal(invite3h.defaultTtl, '3h');
  assert.ok(invite3h.invite);

  const claim3h = await fetch(`${cloudUrl}/api/cloud/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      invite: invite3h.invite,
      ttl: '3h',
      installationId: 'guest-phone-3h',
      name: 'Visitor Phone',
    }),
  }).then(r => r.json());
  assert.equal(claim3h.ok, true);
  assert.equal(claim3h.session.ttlKind, '3h');
  assert.ok(claim3h.guestToken);
  // A guest token alongside the owner's authenticated device must not make a history entry.
  const guestTranscription = await fetch(`${cloudUrl}/api/transcribe`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phone1.token}`, 'x-typebridge-guest-token': claim3h.guestToken, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'guest-privacy-sample', audioBase64: makeDummyWavBase64(), mimeType: 'audio/wav',
      mode: 'dictation', language: 'he', providers: ['elevenlabs'], deliverToDesktop: false }),
  });
  assert.equal(guestTranscription.status, 200);
  assert.equal(historyWrites.length, writesBeforeStudent);
  assert.equal(lfMutations.length, lfCountBeforeStudent);

  const guestOnlinePoll = await fetch(`${guestDeskRoot}/api/desktop/poll`, {
    method: 'POST',
    headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: 'guest-desk-client-1', name: 'Colleague PC', paused: false }),
  });
  assert.equal(guestOnlinePoll.status, 200);

  let stopGuestPoll = false;
  const guestHostJobPromise = (async () => {
    while (!stopGuestPoll) {
      const p = await fetch(`${guestDeskRoot}/api/desktop/poll`, {
        method: 'POST',
        headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: 'guest-desk-client-1', name: 'Colleague PC', paused: false }),
      }).then(r => r.json());
      if (p.jobs?.length) {
        await fetch(`${guestDeskRoot}/api/desktop/ack`, {
          method: 'POST',
          headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ id: p.jobs[0].id, state: 'inserted' }),
        });
        return p.jobs[0];
      }
      await new Promise(r => setTimeout(r, 250));
    }
    return null;
  })();

  const guestSendRes = await fetch(`${cloudUrl}/api/desktop/send`, {
    method: 'POST',
    headers: { 'x-typebridge-guest-token': claim3h.guestToken, 'content-type': 'application/json' },
    body: JSON.stringify(await prepareDelivery(claim3h.guestToken, {
      requestId: 'req-guest-send-1',
      text: 'הדבקת אורח על מחשב אחר',
      useGuest: true,
      waitMs: 4000,
    }, true)),
  });
  assert.equal(guestSendRes.status, 200);
  const guestDelivered = await guestHostJobPromise;
  stopGuestPoll = true;
  assert.equal(guestDelivered?.text, 'הדבקת אורח על מחשב אחר');
  assert.equal((await guestSendRes.json()).state, 'inserted');

  // Advance clock beyond 3h and confirm guest session expires with 403 GUEST_SESSION_EXPIRED.
  fakeNowMs += (3 * 60 * 60 * 1000) + 5000;
  const guestExpiredRes = await fetch(`${cloudUrl}/api/desktop/send`, {
    method: 'POST',
    headers: { 'x-typebridge-guest-token': claim3h.guestToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-guest-send-expired',
      text: 'לא אמור לעבור',
      useGuest: true,
      waitMs: 500,
    }),
  });
  assert.equal(guestExpiredRes.status, 403);
  assert.equal((await guestExpiredRes.json()).error, 'GUEST_SESSION_EXPIRED');

  // Test 24h TTL expiry calculation and permanent TTL with host-initiated disconnect.
  const invite24hBody = await fetch(`${guestDeskRoot}/api/cloud-link/pair/invite`, {
    method: 'POST',
    headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ defaultTtl: '24h', hostName: 'Colleague PC' }),
  }).then(r => r.json());
  const invite24h = parseCloudInviteResponse(invite24hBody);
  const claim24h = await fetch(`${cloudUrl}/api/cloud/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ invite: invite24h.invite, ttl: '24h', installationId: 'guest-24h', name: 'Guest 24h' }),
  }).then(r => r.json());
  assert.equal(claim24h.session.ttlKind, '24h');
  assert.equal(claim24h.session.expiresAt, fakeNowMs + 24 * 60 * 60 * 1000);

  const invitePermBody = await fetch(`${guestDeskRoot}/api/cloud-link/pair/invite`, {
    method: 'POST',
    headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ defaultTtl: 'permanent', hostName: 'Colleague PC' }),
  }).then(r => r.json());
  const invitePerm = parseCloudInviteResponse(invitePermBody);
  const claimPerm = await fetch(`${cloudUrl}/api/cloud/pair/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ invite: invitePerm.invite, ttl: 'permanent', installationId: 'guest-perm', name: 'Guest Perm' }),
  }).then(r => r.json());
  assert.equal(claimPerm.session.ttlKind, 'permanent');
  assert.ok(!claimPerm.session.expiresAt);

  // Guest phone calls /api/cloud/guest/disconnect on 24h session; host disconnects permanent session.
  const guestSelfDisc = await fetch(`${cloudUrl}/api/cloud/guest/disconnect`, {
    method: 'POST',
    headers: { 'x-typebridge-guest-token': claim24h.guestToken, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(guestSelfDisc.status, 200);
  const afterGuestDisc = await fetch(`${cloudUrl}/api/desktop/send`, {
    method: 'POST',
    headers: { 'x-typebridge-guest-token': claim24h.guestToken, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-after-disc-1', text: 'test', useGuest: true, waitMs: 500 }),
  });
  assert.equal(afterGuestDisc.status, 403);
  assert.equal((await afterGuestDisc.json()).error, 'GUEST_SESSION_REVOKED');

  const hostGuestsBefore = await fetch(`${guestDeskRoot}/api/cloud-link/status`, {
    headers: { authorization: `Bearer ${guestDeskToken}` },
  }).then(r => r.json());
  const hostedPerm = hostGuestsBefore.hostedGuests?.find(g => g.guestDeviceName === 'Guest Perm');
  assert.ok(hostedPerm?.sessionId, `Expected hosted Guest Perm session in cloud-link status, got ${JSON.stringify(hostGuestsBefore.hostedGuests)}`);

  const hostDisc = await fetch(`${guestDeskRoot}/api/cloud-link/guest/disconnect`, {
    method: 'POST',
    headers: { authorization: `Bearer ${guestDeskToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: hostedPerm.sessionId }),
  });
  assert.equal(hostDisc.status, 200);
  const afterHostDisc = await fetch(`${cloudUrl}/api/desktop/send`, {
    method: 'POST',
    headers: { 'x-typebridge-guest-token': claimPerm.guestToken, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-after-host-disc-1', text: 'test', useGuest: true, waitMs: 500 }),
  });
  assert.equal(afterHostDisc.status, 403);
  assert.equal((await afterHostDisc.json()).error, 'GUEST_SESSION_REVOKED');
});


test('isolated demo sessions survive sign-out and fresh login without granting access to the primary store', async t => {
  const code = randomBytes(32).toString('base64url');
  const separate = () => ({ store: createMemoryCloudStore(), keystoreSecret: randomBytes(32).toString('hex') });
  const primary = createCloudBackend(separate());
  const demo = createCloudBackend({ ...separate(), publicOrigin: 'https://example.invalid/demo',
    demoAccess: { codeDigest: createHash('sha256').update(code).digest() } });
  async function serve(handler) {
    const srv = http.createServer(handler);
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    t.after(() => { srv.closeAllConnections(); return new Promise(resolve => srv.close(resolve)); });
    return 'http://127.0.0.1:' + srv.address().port;
  }
  const live = await serve(primary), sandbox = await serve(demo);
  const request = (origin, path, body, token) => fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const body = { code, installationId: 'demo-test-phone' };
  assert.notEqual((await request(live, '/api/auth/demo', body)).status, 200);
  assert.equal((await request(sandbox, '/api/auth/demo', { ...body, code: 'incorrect' })).status, 401);
  const session = await (await request(sandbox, '/api/auth/demo', body)).json();
  assert.ok(session.token);
  assert.equal(session.account.isOwner, false);
  assert.equal((await request(live, '/api/status', null, session.token)).status, 401);
  assert.equal((await request(sandbox, '/api/status', null, session.token)).status, 200);
  assert.equal((await request(sandbox, '/api/providers/desktop-bootstrap', {}, session.token)).status, 404);
  assert.equal((await request(sandbox, '/api/account/logout', {}, session.token)).status, 200);
  assert.equal((await request(sandbox, '/api/status', null, session.token)).status, 401);
  const second = await (await request(sandbox, '/api/auth/demo', body)).json();
  assert.notEqual(second.token, session.token);
  assert.equal(second.account.sub, session.account.sub);
  assert.throws(() => createDemoHandler({ DEMO_CONVEX_URL: 'https://example.invalid', CONVEX_URL: 'https://example.invalid' }));
});

test('review speech uses the paired receiver and returns its real transcript', async () => {
  const receiver = newIdentity();
  const relay = 'https://relay.example';
  const adapter = demoSpeechAdapter({ relay, publicKey: receiver.publicKey, token: 'paired-test' }, async (url, init) => {
    const room = createHash('sha256').update(Buffer.from(receiver.publicKey, 'base64url')).digest('hex');
    assert.equal(url.href, relay + '/room/' + room + '/request');
    const envelope = JSON.parse(init.body);
    const { request, key } = openRequest(receiver.privateKey, envelope);
    assert.equal(request.path, '/api/transcribe');
    assert.equal(request.token, 'paired-test');
    assert.equal(request.body.audioBase64, 'dGVzdA==');
    assert.equal(request.body.deliverToDesktop, false);
    return Response.json(sealResponse(key, envelope.id, { status: 200, body: { transcript: 'Synthetic speech.' } }));
  });
  assert.equal(await adapter.transcribe({ audio: Buffer.from('test'), mimeType: 'audio/wav', language: 'en' }), 'Synthetic speech.');
});

test('review judge permits short edits within the shared budget and exposes no credential', async () => {
  const routing = {
    GEMINI_API_KEY: 'synthetic-key', GEMINI_CREDENTIAL_SCOPE: 'personal',
    GEMINI_CREDENTIAL_ITEM_ID: 'demo-item', TYPEBRIDGE_GEMINI_ALLOWED_ITEM: 'demo-item',
    GEMINI_CREDENTIAL_PROJECT_ID: 'demo-project', TYPEBRIDGE_GEMINI_ALLOWED_PROJECT: 'demo-project',
  };
  let remaining = 20;
  let calls = 0;
  const judge = demoRewriteJudge(routing, async () => remaining-- > 0, async (url, init) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(init.redirect, 'error');
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, 'gemini-3.5-flash-lite');
    assert.equal(payload.store, false);
    assert.equal(payload.generation_config.max_output_tokens, 1024);
    calls++;
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello' }] }] });
  });
  assert.equal(JSON.stringify(judge).includes('synthetic-key'), false);
  const input = { mode: 'translate', targetLanguage: 'en', candidates: [{ text: 'Bonjour' }] };
  await assert.rejects(judge.resolve({ ...input, mode: 'command' }), { code: 'REVIEW_MODE_UNAVAILABLE' });
  await assert.rejects(judge.resolve({ ...input, candidates: [{ text: 'a'.repeat(1201) }] }), { code: 'REVIEW_TEXT_TOO_LONG' });
  const attempts = await Promise.allSettled(Array.from({ length: 21 }, () => judge.resolve(input)));
  assert.equal(calls, 20);
  assert.deepEqual(attempts[0].value, { transcript: 'Bonjour', output: 'Hello', uncertainties: [], corrections: [] });
  assert.equal(attempts.filter(r => r.status === 'rejected' && r.reason.code === 'REVIEW_DAILY_LIMIT').length, 1);
  assert.throws(() => demoRewriteJudge({ ...routing, GEMINI_CREDENTIAL_PROJECT_ID: 'other' }));
});
