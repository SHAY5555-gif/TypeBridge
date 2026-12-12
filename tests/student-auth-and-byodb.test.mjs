import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createServer } from '../server/index.mjs';
import { createProviders } from '../server/providers.mjs';

function makeDummyWavBase64() {
  const header = Buffer.alloc(44 + 320);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + 320, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(320, 40);
  return header.toString('base64');
}

async function startMockServer(handler) {
  const srv = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBuffer = Buffer.concat(chunks);
      let decodedBuffer = rawBuffer;
      if (req.headers['content-encoding'] === 'br' && rawBuffer.length > 0) {
        decodedBuffer = brotliDecompressSync(rawBuffer);
      }
      const rawText = decodedBuffer.toString('utf8');
      let jsonBody = null;
      let formBody = null;
      if (rawText) {
        const ct = String(req.headers['content-type'] || '');
        if (ct.includes('application/x-www-form-urlencoded')) {
          formBody = new URLSearchParams(rawText);
        } else {
          try { jsonBody = JSON.parse(rawText); } catch { jsonBody = null; }
        }
      }
      await handler(req, res, { rawBuffer, rawText, jsonBody, formBody });
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'MOCK_SERVER_ERROR' }));
    }
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const close = () => {
    srv.closeAllConnections();
    srv.close();
  };
  return { srv, baseUrl, close };
}

function createMockGoogleOidc() {
  return startMockServer(async (req, res, { formBody }) => {
    if (req.url === '/google/token' && req.method === 'POST') {
      const code = formBody?.get('code') || 'student-code';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        access_token: `mock-access-${code}`,
        token_type: 'Bearer',
        expires_in: 3600,
      }));
      return;
    }
    if (req.url === '/google/userinfo' && req.method === 'GET') {
      const auth = String(req.headers.authorization || '');
      const isOwner = auth === 'Bearer mock-access-owner-code';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(
        isOwner
          ? { sub: 'google-owner-1', email: 'owner@example.org', email_verified: true, name: 'Example Owner' }
          : { sub: 'google-student-1', email: 'student@example.com', email_verified: true, name: 'Student One' }
      ));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
}

function startOAuthRelayMiniflare(oidcBaseUrl) {
  return new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: fileURLToPath(new URL('../relay/worker.mjs', import.meta.url)),
    compatibilityDate: '2026-11-01',
    durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
    bindings: {
      PRIVACY_CONTACT_EMAIL: 'support@example.org',
      GOOGLE_CLIENT_ID: 'test-google-client-id',
      GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
      OAUTH_STATE_SECRET: '0123456789abcdef0123456789abcdef',
      OAUTH_GOOGLE_AUTH_URL: 'https://accounts.google.com/o/oauth2/v2/auth',
      OAUTH_GOOGLE_TOKEN_URL: `${oidcBaseUrl}/google/token`,
      OAUTH_GOOGLE_USERINFO_URL: `${oidcBaseUrl}/google/userinfo`,
    },
    port: 0,
  }));
}

async function waitUntil(predicate, timeoutMs = 4000, stepMs = 40) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicate();
    if (val) return val;
    await new Promise(resolve => setTimeout(resolve, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

test('Miniflare relay OAuth broker enforces PKCE S256 and atomic single-use tickets', { timeout: 30000 }, async t => {
  const oidc = await createMockGoogleOidc();
  t.after(oidc.close);
  const mf = startOAuthRelayMiniflare(oidc.baseUrl);
  t.after(() => mf.dispose());
  const relay = String(await mf.ready).replace(/\/$/, '');

  const health = await fetch(`${relay}/health`).then(r => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.version, '0.8.1');
  assert.equal(health.oauth.google, true);
  assert.equal(health.oauth.convex, false);

  const privacyRes = await fetch(`${relay}/privacy`);
  assert.equal(privacyRes.status, 200);
  assert.match(privacyRes.headers.get('content-type') || '', /^text\/html/);
  const privacyHtml = await privacyRes.text();
  assert.match(privacyHtml, /TypeBridge/);
  assert.match(privacyHtml, /id="account-deletion"/);
  assert.match(privacyHtml, /hashed request identifier scoped to its destination/);
  assert.match(privacyHtml, /receipts for ten minutes/);
  assert.match(privacyHtml, /mailto:support@example\.org\?subject=TypeBridge/);
  assert.match(privacyHtml, /RECORD_AUDIO/);
  assert.match(privacyHtml, /AccessibilityService/);
  assert.match(privacyHtml, /support@example\.org/);
  assert.match(privacyHtml, /transcript history stays on your local device/);
  assert.equal(/[\u2013\u2014]/.test(privacyHtml), false);

  const disclosureRes = await fetch(`${relay}/accessibility-disclosure`);
  assert.equal(disclosureRes.status, 200);
  assert.match(await disclosureRes.text(), /<video\b[^>]*\bcontrols\b[^>]*\baria-label="TypeBridge illustrated Android accessibility guide"/);

  async function mintTicket(code, port = 4567) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const clientState = randomBytes(24).toString('base64url');
    const startRes = await fetch(
      `${relay}/oauth/google/start?port=${port}&state=${clientState}&challenge=${challenge}`,
      { redirect: 'manual' }
    );
    assert.equal(startRes.status, 302);
    const idpUrl = new URL(startRes.headers.get('location'));
    const signedState = idpUrl.searchParams.get('state');
    assert.ok(signedState);

    const cbRes = await fetch(
      `${relay}/oauth/google/callback?state=${encodeURIComponent(signedState)}&code=${code}`,
      { redirect: 'manual' }
    );
    assert.equal(cbRes.status, 302);
    const loopbackUrl = new URL(cbRes.headers.get('location'));
    assert.equal(loopbackUrl.origin, `http://127.0.0.1:${port}`);
    assert.equal(loopbackUrl.pathname, '/api/auth/google/callback');
    assert.equal(loopbackUrl.searchParams.get('state'), clientState);
    const ticket = loopbackUrl.searchParams.get('ticket');
    assert.ok(ticket);
    return { verifier, ticket };
  }

  // Flow A: Wrong PKCE verifier fails with 403 and consumes ticket immediately.
  const wrongFlow = await mintTicket('student-code');
  const badRedeem = await fetch(`${relay}/oauth/ticket/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: wrongFlow.ticket, verifier: randomBytes(32).toString('base64url') }),
  });
  assert.equal(badRedeem.status, 403);
  assert.equal((await badRedeem.json()).error, 'INVALID_VERIFIER');

  const consumedAfterWrong = await fetch(`${relay}/oauth/ticket/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: wrongFlow.ticket, verifier: wrongFlow.verifier }),
  });
  assert.equal(consumedAfterWrong.status, 404);
  assert.equal((await consumedAfterWrong.json()).error, 'TICKET_NOT_FOUND');

  // Flow B: Valid PKCE verifier redeems profile once and rejects replay.
  const okFlow = await mintTicket('student-code');
  const goodRedeem = await fetch(`${relay}/oauth/ticket/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: okFlow.ticket, verifier: okFlow.verifier }),
  });
  assert.equal(goodRedeem.status, 200);
  const redeemed = await goodRedeem.json();
  assert.equal(redeemed.ok, true);
  assert.equal(redeemed.data.provider, 'google');
  assert.equal(redeemed.data.email, 'student@example.com');

  const replay = await fetch(`${relay}/oauth/ticket/redeem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: okFlow.ticket, verifier: okFlow.verifier }),
  });
  assert.equal(replay.status, 404);
  assert.equal((await replay.json()).error, 'TICKET_NOT_FOUND');
});

test('Student Google Sign-In isolates host keys and owner Convex DB while live hot-reloading student keys', { timeout: 30000 }, async t => {
  const oidc = await createMockGoogleOidc();
  t.after(oidc.close);
  const mf = startOAuthRelayMiniflare(oidc.baseUrl);
  t.after(() => mf.dispose());
  const relay = String(await mf.ready).replace(/\/$/, '');

  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-student-isolation-'));
  const token = 's'.repeat(48);
  const server = createServer({
    token,
    dataDirectory: dataDir,
    providerEnv: {
      OWNER_GOOGLE_EMAIL: 'owner@example.org', OWNER_GOOGLE_SUB: 'google-owner-1',
      OPENAI_API_KEY: 'host-openai-secret',
      ELEVENLABS_API_KEY: 'host-elevenlabs-secret',
      CONVEX_URL: 'https://sample-owner.convex.cloud',
      PULSE_ACCESS_TOKEN: 'host-pulse-secret',
      TYPEBRIDGE_OAUTH_RELAY_URL: relay,
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const authHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (route, body) => fetch(root + route, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  const get = route => fetch(root + route, { headers: { authorization: `Bearer ${token}` } });

  async function driveGoogleLogin(code) {
    const startRes = await post('/api/auth/google/start', {});
    assert.equal(startRes.status, 200);
    const { authUrl } = await startRes.json();

    const idpRedirect = await fetch(authUrl, { redirect: 'manual' });
    assert.equal(idpRedirect.status, 302);
    const signedState = new URL(idpRedirect.headers.get('location')).searchParams.get('state');

    const cbRedirect = await fetch(
      `${relay}/oauth/google/callback?state=${encodeURIComponent(signedState)}&code=${code}`,
      { redirect: 'manual' }
    );
    assert.equal(cbRedirect.status, 302);
    const localCallbackUrl = cbRedirect.headers.get('location');
    const finalRes = await fetch(localCallbackUrl);
    assert.equal(finalRes.status, 200);
    assert.match(String(finalRes.headers.get('content-type') || ''), /text\/html/);
  }

  // 1. Student signs in and must receive clean isolated state with zero host key/DB inheritance.
  await driveGoogleLogin('student-code');
  const studentStatus = await get('/api/status').then(r => r.json());
  assert.equal(studentStatus.account.signedIn, true);
  assert.equal(studentStatus.account.email, 'student@example.com');
  assert.equal(studentStatus.account.isOwner, false);
  assert.equal(studentStatus.providerKeys.isolated, true);
  assert.ok(studentStatus.providers.every(p => p.configured === false));
  assert.equal(studentStatus.judge.configured, false);
  assert.equal(studentStatus.cloud.configured, false);
  assert.equal(studentStatus.cloud.convexUrl, '');

  // 2. Non-owner is strictly blocked from configuring or targeting the owner Convex deployment.
  const forbiddenDbRes = await post('/api/cloud/config', {
    mode: 'convex',
    convexUrl: 'https://sample-owner.convex.cloud',
    accessToken: 'attempted-student-override',
  });
  assert.equal(forbiddenDbRes.status, 403);
  assert.equal((await forbiddenDbRes.json()).error, 'FORBIDDEN_OWNER_DATABASE');

  // 3. Student saves Gemini + ElevenLabs keys and active providers hot-reload immediately.
  const saveKeysRes = await post('/api/providers/keys', {
    gemini: 'student-gemini-key',
    elevenlabs: 'student-elevenlabs-key',
  });
  assert.equal(saveKeysRes.status, 200);
  const saveKeysBody = await saveKeysRes.json();
  assert.equal(saveKeysBody.providers.find(p => p.id === 'gemini')?.configured, true);
  assert.equal(saveKeysBody.providers.find(p => p.id === 'elevenlabs')?.configured, true);
  assert.equal(saveKeysBody.providers.find(p => p.id === 'qwen')?.configured, false);
  assert.equal(saveKeysBody.providerKeys.providers.openai.configured, false);
  assert.equal(saveKeysBody.judge.provider, 'gemini');
  assert.equal(saveKeysBody.judge.configured, true);

  // A blocked deployment credential scope must fail closed.
  assert.throws(() => createProviders({ GEMINI_API_KEY: 'x', GEMINI_CREDENTIAL_SCOPE: 'av_design' }), /Blocked provider credential scope/);

  // 4. Signing out and signing back in as owner restores owner privileges and allows owner Convex DB.
  const logoutRes = await post('/api/account/logout', {});
  assert.equal(logoutRes.status, 200);
  assert.equal((await logoutRes.json()).account.signedIn, false);

  await driveGoogleLogin('owner-code');
  const ownerStatus = await get('/api/status').then(r => r.json());
  assert.equal(ownerStatus.account.signedIn, true);
  assert.equal(ownerStatus.account.email, 'owner@example.org');
  assert.equal(ownerStatus.account.isOwner, true);
  assert.equal(ownerStatus.providerKeys.isolated, false);
  assert.equal(ownerStatus.providers.find(p => p.id === 'elevenlabs')?.configured, true);
  assert.equal(ownerStatus.judge.provider, 'sol');
  assert.equal(ownerStatus.judge.configured, true);

  const ownerDbRes = await post('/api/cloud/config', {
    mode: 'convex',
    convexUrl: 'https://sample-owner.convex.cloud',
    accessToken: 'owner-pulse-secret',
    autoSync: false,
  });
  assert.equal(ownerDbRes.status, 200);
  const ownerDbBody = await ownerDbRes.json();
  assert.equal(ownerDbBody.cloud.configured, true);
  assert.equal(ownerDbBody.cloud.convexUrl, 'https://sample-owner.convex.cloud');
});

test('Tap to Connect Convex provisions standalone student project, skips forbidden team 90001, pushes Brotli deploy2 schema, and syncs transcripts', { timeout: 30000 }, async t => {
  const requests = [];
  let tokenPollCount = 0;
  let startPushPayload = null;
  const mutationCalls = [];

  const mockConvexPlatform = await startMockServer(async (req, res, { jsonBody }) => {
    requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, jsonBody });

    if (req.url === '/oauth2/device_authorization' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        device_code: 'dc-student-1',
        user_code: 'ABCD-1234',
        verification_uri_complete: `${mockConvexPlatform.baseUrl}/verify?code=ABCD-1234`,
        interval: 1,
        expires_in: 60,
      }));
      return;
    }

    if (req.url === '/oauth2/token' && req.method === 'POST') {
      tokenPollCount += 1;
      if (tokenPollCount === 1) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'authorization_pending' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'oidc-student-tok-1', token_type: 'Bearer' }));
      return;
    }

    if (req.url === '/v1/create_personal_access_token' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer oidc-student-tok-1');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ accessToken: 'pat-student-1' }));
      return;
    }

    if (req.url === '/v1/token_details' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'accessToken' }));
      return;
    }

    if (req.url === '/api/teams' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([
        { id: 90001, slug: 'excluded-team', name: 'Excluded team' },
        { id: 777001, slug: 'student-team', name: 'Student Team' },
      ]));
      return;
    }

    if (req.url === '/v1/teams/777001/projects' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }

    if (req.url === '/v1/teams/777001/create_project' && req.method === 'POST') {
      assert.equal(jsonBody?.projectName, 'TypeBridge Transcripts');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        projectId: 8801,
        deploymentName: 'happy-otter-123',
        deploymentUrl: mockConvexPlatform.baseUrl,
      }));
      return;
    }

    if (req.url === '/v1/deployments/happy-otter-123/create_deploy_key' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ deployKey: 'prod:happy-otter-123|secretkey' }));
      return;
    }

    if (req.url === '/api/deploy2/start_push' && req.method === 'POST') {
      assert.equal(req.headers['content-encoding'], 'br');
      assert.equal(req.headers.authorization, 'Convex prod:happy-otter-123|secretkey');
      startPushPayload = jsonBody;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ schemaChange: { allocatedComponentIds: {} } }));
      return;
    }

    if (req.url === '/api/deploy2/wait_for_schema' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'complete' }));
      return;
    }

    if (req.url === '/api/deploy2/finish_push' && req.method === 'POST') {
      assert.equal(req.headers['content-encoding'], 'br');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({}));
      return;
    }

    if (req.url === '/api/mutation' && req.method === 'POST') {
      mutationCalls.push({ headers: { ...req.headers }, body: jsonBody });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'success', value: { id: 'cx-doc-1' } }));
      return;
    }

    if (req.url === '/api/query' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        status: 'success',
        value: [{ _id: 'cx-doc-1', text: 'שלום לענן של התלמיד', language: 'he', createdAt: Date.now() }],
      }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `UNHANDLED_${req.method}_${req.url}` }));
  });
  t.after(mockConvexPlatform.close);

  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-tap-convex-'));
  const token = 't'.repeat(48);
  const server = createServer({
    token,
    dataDirectory: dataDir,
    auth: {
      getAccount: () => ({ signedIn: true, sub: 'google-student-1', email: 'student@example.com', isOwner: false, name: 'Student One' }),
      startGoogleSignIn: () => { throw new Error('UNUSED'); },
      completeGoogleCallback: async () => { throw new Error('UNUSED'); },
      signOut: async () => ({ signedIn: false, email: '', isOwner: false }),
    },
    providerEnv: {
      CONVEX_CONNECT_MODE: 'device',
      CONVEX_POLL_INTERVAL_MS: '60',
      CONVEX_AUTH_ISSUER: mockConvexPlatform.baseUrl,
      TYPEBRIDGE_EXCLUDED_TEAM_ID: '90001',
      TYPEBRIDGE_EXCLUDED_TEAM_SLUG: 'excluded-team',
      CONVEX_PROVISION_HOST: mockConvexPlatform.baseUrl,
    },
    registry: {
      adapters: [
        {
          id: 'elevenlabs',
          label: 'ElevenLabs Scribe v3',
          model: 'scribe_v3',
          configured: true,
          async transcribe() { return 'שלום לענן של התלמיד'; },
        },
      ],
      judge: {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        configured: true,
        async resolve({ candidates }) {
          return { output: candidates?.[0]?.text || '', uncertainties: [], corrections: [] };
        },
      },
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const authHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (route, body) => fetch(root + route, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  const get = route => fetch(root + route, { headers: { authorization: `Bearer ${token}` } });

  const startRes = await post('/api/auth/convex/start', {}).then(r => r.json());
  assert.equal(startRes.connect.mode, 'device');
  assert.equal(startRes.connect.userCode, 'ABCD-1234');

  const connectedStatus = await waitUntil(async () => {
    const res = await get('/api/cloud/status').then(r => r.json());
    if (res.cloud.authState === 'error') throw new Error(`Convex connect failed: ${res.cloud.lastError}`);
    return res.cloud.authState === 'connected' ? res.cloud : null;
  });

  assert.equal(connectedStatus.configured, true);
  assert.equal(connectedStatus.mode, 'convex');
  assert.equal(connectedStatus.projectName, 'TypeBridge Transcripts');
  assert.equal(connectedStatus.deploymentName, 'happy-otter-123');
  assert.equal(connectedStatus.convexUrl, mockConvexPlatform.baseUrl);

  assert.equal(requests.some(r => r.url.includes('90001')), false, 'forbidden team 90001 must never be selected');
  assert.equal(requests.some(r => r.url === '/v1/teams/777001/create_project'), true);
  assert.ok(startPushPayload?.appDefinition?.schema?.source, 'Brotli start_push payload must include schema source');
  assert.ok(startPushPayload?.appDefinition?.changedModules?.some(m => m.path === 'transcripts.js'));

  const projectsRes = await get('/api/cloud/convex/projects').then(r => r.json());
  assert.ok(Array.isArray(projectsRes.projects));

  const testRes = await post('/api/cloud/test', {}).then(r => r.json());
  assert.deepEqual(testRes, { ok: true, mode: 'convex', targetUrl: mockConvexPlatform.baseUrl });

  const trRes = await post('/api/transcribe', {
    requestId: 'req-tap-convex-1',
    audioBase64: makeDummyWavBase64(),
    mimeType: 'audio/wav',
    mode: 'dictation',
    language: 'he',
    providers: ['elevenlabs'],
  });
  assert.equal(trRes.status, 200);

  await waitUntil(() => mutationCalls.length > 0);
  assert.equal(mutationCalls[0].headers.authorization, 'Convex prod:happy-otter-123|secretkey');
  assert.equal(mutationCalls[0].body.path, 'transcripts:add');
  assert.equal(mutationCalls[0].body.args.text, 'שלום לענן של התלמיד');
});

test('BYODB Supabase and Custom Webhook configure, test connection, push transcripts, list records, and disconnect', { timeout: 30000 }, async t => {
  const supabaseRows = [];
  const supabaseCalls = [];
  const webhookCalls = [];

  const mockByodb = await startMockServer(async (req, res, { jsonBody }) => {
    if (req.url.startsWith('/rest/v1/transcripts')) {
      supabaseCalls.push({ method: req.method, url: req.url, headers: { ...req.headers }, jsonBody });
      if (req.method === 'GET' && req.url.includes('select=id&limit=1')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify([{ id: 'supa-ping-1' }]));
        return;
      }
      if (req.method === 'POST') {
        const row = { id: `supa-${supabaseRows.length + 1}`, ...jsonBody };
        supabaseRows.push(row);
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify([row]));
        return;
      }
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(supabaseRows));
        return;
      }
    }

    if (req.url === '/webhook/ingest' && req.method === 'POST') {
      webhookCalls.push({ headers: { ...req.headers }, body: jsonBody });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id: `wh-${webhookCalls.length}` }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  t.after(mockByodb.close);

  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-byodb-'));
  const token = 'b'.repeat(48);
  const server = createServer({
    token,
    dataDirectory: dataDir,
    auth: {
      getAccount: () => ({ signedIn: true, sub: 'google-student-1', email: 'student@example.com', isOwner: false, name: 'Student One' }),
      startGoogleSignIn: () => { throw new Error('UNUSED'); },
      completeGoogleCallback: async () => { throw new Error('UNUSED'); },
      signOut: async () => ({ signedIn: false, email: '', isOwner: false }),
    },
    registry: {
      adapters: [
        {
          id: 'elevenlabs',
          label: 'ElevenLabs Scribe v3',
          model: 'scribe_v3',
          configured: true,
          async transcribe({ requestId }) {
            return requestId === 'req-byodb-wh-1' ? 'שלום וובהוק מותאם' : 'שלום סופאבייס';
          },
        },
      ],
      judge: {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        configured: true,
        async resolve({ candidates }) {
          return { output: candidates?.[0]?.text || '', uncertainties: [], corrections: [] };
        },
      },
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const authHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (route, body) => fetch(root + route, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  const get = route => fetch(root + route, { headers: { authorization: `Bearer ${token}` } });

  // 1. Supabase BYODB setup, connection test, sync, and query.
  const supaCfg = await post('/api/cloud/config', {
    mode: 'supabase',
    supabaseUrl: mockByodb.baseUrl,
    supabaseKey: 'sb-secret-key',
    supabaseTable: 'transcripts',
    autoSync: false,
  }).then(r => r.json());
  assert.equal(supaCfg.cloud.configured, true);
  assert.equal(supaCfg.cloud.mode, 'supabase');
  assert.match(supaCfg.cloud.supabaseSql, /create table if not exists public\.transcripts/i);

  const supaTest = await post('/api/cloud/test', {}).then(r => r.json());
  assert.deepEqual(supaTest, { ok: true, mode: 'supabase', targetUrl: mockByodb.baseUrl });
  assert.equal(supabaseCalls[0].headers.apikey, 'sb-secret-key');
  assert.equal(supabaseCalls[0].headers.authorization, 'Bearer sb-secret-key');

  const supaTranscribe = await post('/api/transcribe', {
    requestId: 'req-byodb-supa-1',
    audioBase64: makeDummyWavBase64(),
    mimeType: 'audio/wav',
    mode: 'dictation',
    language: 'he',
    providers: ['elevenlabs'],
  });
  assert.equal(supaTranscribe.status, 200);

  const syncRes = await post('/api/cloud/sync', {}).then(r => r.json());
  assert.equal(syncRes.synced, 1);
  assert.equal(supabaseRows[0].text, 'שלום סופאבייס');

  const listedRes = await get('/api/cloud/transcripts?limit=5').then(r => r.json());
  assert.equal(listedRes.configured, true);
  assert.equal(listedRes.items[0].id, 'supa-1');

  // 2. Custom Webhook BYODB setup, ping test, auto-sync, and disconnect.
  const whCfg = await post('/api/cloud/config', {
    mode: 'webhook',
    webhookUrl: `${mockByodb.baseUrl}/webhook/ingest`,
    webhookSecret: 'wh-top-secret',
    autoSync: true,
  }).then(r => r.json());
  assert.equal(whCfg.cloud.configured, true);
  assert.equal(whCfg.cloud.mode, 'webhook');

  const whTest = await post('/api/cloud/test', {}).then(r => r.json());
  assert.deepEqual(whTest, { ok: true, mode: 'webhook', targetUrl: whCfg.cloud.webhookUrl });
  assert.ok(!JSON.stringify(whCfg).includes('/webhook/ingest'));
  assert.equal(webhookCalls[0].body.event, 'typebridge.ping');
  assert.equal(webhookCalls[0].headers.authorization, 'Bearer wh-top-secret');

  const whTranscribe = await post('/api/transcribe', {
    requestId: 'req-byodb-wh-1',
    audioBase64: makeDummyWavBase64(),
    mimeType: 'audio/wav',
    mode: 'dictation',
    language: 'he',
    providers: ['elevenlabs'],
  });
  assert.equal(whTranscribe.status, 200);

  await waitUntil(() => webhookCalls.some(c => c.body?.event === 'transcript.created'));
  const createdCall = webhookCalls.find(c => c.body?.event === 'transcript.created');
  assert.equal(createdCall.headers.authorization, 'Bearer wh-top-secret');
  assert.equal(createdCall.body.text, 'שלום וובהוק מותאם');

  const discRes = await post('/api/cloud/disconnect', {}).then(r => r.json());
  assert.equal(discRes.cloud.configured, false);
  assert.equal(discRes.cloud.targetUrl, '');
});
