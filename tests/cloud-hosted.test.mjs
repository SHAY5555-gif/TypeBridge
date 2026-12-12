import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createHostedCloudHandler } from '../api/index.mjs';
import { createCloudBackend, createConvexCloudStore, createMemoryCloudStore, DEFAULT_CLOUD_URL } from '../server/cloud-backend.mjs';
import { newIdentity, openRequest, sealRequest } from '../server/crypto.mjs';
import { resolveRelay } from '../server/remote.mjs';

const keystoreSecret = 'fixture-only-keystore-material';
const relayOrigin = 'https://relay.example.test';
const relayEnv = { TYPEBRIDGE_OAUTH_RELAY_URL: relayOrigin };

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function listenRelay(t, bindings) {
  const relay = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: fileURLToPath(new URL('../relay/worker.mjs', import.meta.url)),
    compatibilityDate: '2026-11-01', host: '127.0.0.1', port: 0,
    durableObjects: { ROOMS: { className: 'Room', useSQLite: true } }, bindings,
  }));
  t.after(() => relay.dispose());
  return new URL(await relay.ready).origin;
}

async function checkJson(res, status) {
  assert.equal(res.status, status);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('content-type'), /^application\/json/);
  return res.json();
}

test('unconfigured hosted Cloud serves independent public routes and fails closed on account routes', async t => {
  const unhealthyConfigs = [
    ['absent store', {}, false],
    ['missing admin key', { CONVEX_URL: 'http://127.0.0.1:1', CLOUD_KEYSTORE_SECRET: keystoreSecret }, false],
    ['missing store URL', { CONVEX_ADMIN_KEY: 'fixture-only-convex', CLOUD_KEYSTORE_SECRET: keystoreSecret }, false],
    ['missing keystore', { CONVEX_URL: 'http://127.0.0.1:1', CONVEX_ADMIN_KEY: 'fixture-only-convex' }, true],
  ];
  for (const [name, env, convex] of unhealthyConfigs) {
    await t.test(name, async t => {
      const origin = await listen(t, createHostedCloudHandler({ ...relayEnv, ...env }));
      const health = await checkJson(await fetch(`${origin}/api/index?__route=health`), 503);
      assert.equal(health.ok, false);
      assert.equal(health.error, 'ACCOUNT_STORAGE_UNAVAILABLE');
      assert.equal(health.convex, convex);
      assert.equal(health.service, 'typebridge-cloud');
      assert.equal(health.relayUrl, relayOrigin);
      assert.equal(typeof health.version, 'string');
      assert.ok(!Object.hasOwn(health, 'handoffOk'));
      const probe = await checkJson(await fetch(`${origin}/api/health?probe=1`), 503);
      assert.deepEqual(probe, { ...health, handoffOk: false });

      const directory = await mkdtemp(join(tmpdir(), 'typebridge-discovery-'));
      t.after(() => rm(directory, { recursive: true, force: true }));
      assert.equal(await resolveRelay({ cloudUrl: origin, directory }), relayOrigin);
      assert.equal(await resolveRelay({ cloudUrl: origin, directory, fetcher: async () => Response.error() }), relayOrigin);

      const catalog = await checkJson(await fetch(`${origin}/api/index?__route=model-options`), 200);
      assert.equal(catalog.translationModel[0].value, 'gpt-6.2-sol');
      assert.equal(catalog.translationEffort[0].value, 'low');
      assert.equal(catalog.translationSpeed[0].value, 'ultrafast');
      for (const [route, method, expected] of [
        ['privacy', 'GET', `${relayOrigin}/privacy`],
        ['account-deletion', 'HEAD', `${relayOrigin}/privacy#account-deletion`],
        ['download/android', 'GET', 'https://github.com/SHAY5555-gif/TypeBridge/releases/latest/download/TypeBridge-android.apk'],
      ]) {
        const res = await fetch(`${origin}/api/index?__route=${route}`, { method, redirect: 'manual' });
        assert.equal(res.status, 302);
        assert.equal(res.headers.get('location'), expected);
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }

      const authorization = 'Bearer fixture-only-session';
      const protectedRes = await fetch(`${origin}/api/index?__route=providers/keys`, { headers: { authorization } });
      assert.deepEqual(await checkJson(protectedRes, 503), { error: 'CLOUD_UNAVAILABLE' });
      const auth = await fetch(`${origin}/api/auth/google/start`);
      assert.deepEqual(await checkJson(auth, 503), { error: 'CLOUD_UNAVAILABLE' });
      const register = await fetch(`${origin}/api/cloud/devices/register-host`, { method: 'POST' });
      assert.deepEqual(await checkJson(register, 503), { error: 'CLOUD_UNAVAILABLE' });
    });
  }
});

test('configured hosted Cloud keeps health and authentication response contracts', async t => {
  const origin = await listen(t, createHostedCloudHandler({
    ...relayEnv,
    CONVEX_URL: 'http://127.0.0.1:1', CONVEX_ADMIN_KEY: 'fixture-only-convex', CLOUD_KEYSTORE_SECRET: keystoreSecret,
  }));
  const health = await checkJson(await fetch(`${origin}/api/health`), 200);
  assert.equal(health.ok, true);
  assert.equal(health.convex, true);
  assert.equal(health.service, 'typebridge-cloud');
  assert.equal(health.relayUrl, relayOrigin);
  assert.ok(!Object.hasOwn(health, 'handoffOk'));
  assert.deepEqual(await checkJson(await fetch(`${origin}/api/health?probe=1`), 200), { ...health, handoffOk: false });
  assert.deepEqual(await checkJson(await fetch(`${origin}/api/status`), 401), { error: 'UNAUTHORIZED' });
  assert.throws(() => createCloudBackend({ keystoreSecret }), /Cloud store is required/);
  assert.throws(() => createCloudBackend({ store: createMemoryCloudStore() }), /CLOUD_KEYSTORE_SECRET/);
});

test('hosted Google start uses the relay callback allowlist before reaching the fixture provider', async t => {
  const preview = { VERCEL_ENV: 'preview', VERCEL_URL: 'typebridge-fixture-preview.vercel.app' };
  const provider = await listen(t, (req, res) => {
    res.writeHead(new URL(req.url, 'http://127.0.0.1').pathname === '/authorize' ? 200 : 404).end();
  });
  const localRelay = await listenRelay(t, {
    GOOGLE_CLIENT_ID: 'fixture-client', GOOGLE_CLIENT_SECRET: 'fixture-only-secret', OAUTH_STATE_SECRET: 'fixture-only-state-key',
    ALLOWED_OAUTH_ORIGINS: `https://${preview.VERCEL_URL},https://configured.example.test`,
    OAUTH_GOOGLE_AUTH_URL: `${provider}/authorize`,
  });
  for (const [name, env, expected, relayStatus = 302] of [
    ['Preview uses its deployment hostname', preview, 'https://typebridge-fixture-preview.vercel.app'],
    ['a new Preview needs its own allowlist entry', { ...preview, VERCEL_URL: 'typebridge-fixture-next.vercel.app' }, 'https://typebridge-fixture-next.vercel.app', 400],
    ['explicit origin wins in Preview', { ...preview, PUBLIC_CLOUD_ORIGIN: 'https://configured.example.test/' }, 'https://configured.example.test'],
    ['Preview without a deployment hostname uses the default', { VERCEL_ENV: 'preview' }, DEFAULT_CLOUD_URL],
    ['production ignores the deployment hostname', { ...preview, VERCEL_ENV: 'production' }, DEFAULT_CLOUD_URL],
    ['development ignores the deployment hostname', { ...preview, VERCEL_ENV: 'development' }, DEFAULT_CLOUD_URL],
  ]) {
    await t.test(name, async t => {
      const origin = await listen(t, createHostedCloudHandler({
        TYPEBRIDGE_OAUTH_RELAY_URL: localRelay, ...env,
        CONVEX_URL: 'http://127.0.0.1:1', CONVEX_ADMIN_KEY: 'fixture-only-convex', CLOUD_KEYSTORE_SECRET: keystoreSecret,
      }));
      const params = new URLSearchParams({ state: 'fixture-oauth-state', challenge: 'a'.repeat(43), platform: 'android' });
      const res = await fetch(`${origin}/api/auth/google/start?${params}`, {
        redirect: 'manual',
        headers: {
          host: 'request.example.test',
          'x-forwarded-host': 'forwarded.example.test',
          forwarded: 'host=another.example.test;proto=http',
        },
      });
      assert.equal(res.status, 302);
      const relay = new URL(res.headers.get('location'));
      assert.equal(relay.origin, localRelay);
      assert.equal(relay.pathname, '/oauth/google/start');
      assert.equal(relay.searchParams.get('redirect_origin'), expected);
      const handoff = await fetch(relay, { redirect: 'manual' });
      assert.equal(handoff.status, relayStatus);
      if (relayStatus === 400) {
        assert.deepEqual(await handoff.json(), { error: 'INVALID_OAUTH_REQUEST' });
        return;
      }
      const authorize = new URL(handoff.headers.get('location'));
      assert.equal(authorize.origin, provider);
      assert.equal(authorize.pathname, '/authorize');
      assert.equal(authorize.searchParams.get('client_id'), 'fixture-client');
      assert.equal(authorize.searchParams.get('redirect_uri'), `${localRelay}/oauth/google/callback`);
      assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
      assert.equal((await fetch(authorize, { redirect: 'manual' })).status, 200);
    });
  }
});

test('Cloud translation loads saved selections and uses the account OpenAI or Gateway route over the hosted HTTP contract', async t => {
  const fixture = createMemoryCloudStore();
  const calls = [];
  const token = 'fixture-translation-device';
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  await fixture.upsertUserAndCreateAuthTicket({
    googleSub: 'fixture-user', email: 'fixture@example.test', name: 'Fixture', picture: '', isOwner: false,
    state: 'fixture-state', clientChallenge: 'fixture-challenge', expiresAt: now + 60000, now,
  });
  const session = await fixture.consumeAuthTicketAndRegisterDevice({
    state: 'fixture-state', expectedChallenge: 'fixture-challenge', installationId: 'fixture-phone',
    kind: 'phone', deviceName: 'Fixture phone', tokenHash, now,
  });
  assert.equal(session.ok, true);

  const convexOrigin = await listen(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { path, args, format } = JSON.parse(Buffer.concat(chunks));
    const method = { 'hub:authenticateToken': 'query', 'hub:getUserKeys': 'query', 'hub:setUserKeys': 'mutation' }[path];
    if (!method || req.url !== `/api/${method}` || format !== 'json' || req.headers.authorization !== 'Convex fixture-only-convex') {
      res.writeHead(400).end();
      return;
    }
    if (path === 'hub:setUserKeys') calls.push('encrypted-save');
    const value = await fixture[path.slice(4)](args);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'success', value }));
  });
  const store = createConvexCloudStore({ convexUrl: convexOrigin, convexAdminKey: 'fixture-only-convex' });
  const text = JSON.stringify({ transcript: 'Good morning.', output: 'Bonjour.', uncertainties: [], corrections: [] });
  let providerUnavailable = false;
  const origin = await listen(t, createCloudBackend({ store, keystoreSecret, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    if (url === 'https://api.openai.com/v1/responses') {
      calls.push('openai');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-openai');
      assert.equal(body.model, 'gpt-6.2-sol');
      assert.equal(body.reasoning.effort, 'low');
      assert.equal(body.service_tier, 'ultrafast');
      assert.equal(body.store, false);
      return Response.json({ status: 'completed', model: body.model, service_tier: body.service_tier,
        output: [{ content: [{ type: 'output_text', text }] }] });
    }
    assert.equal(url, 'https://ai-gateway.vercel.sh/v1/chat/completions');
    calls.push('gateway');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-gateway');
    assert.equal(body.model, 'openai/gpt-6.2-astra');
    assert.equal(body.reasoning_effort, 'medium');
    assert.equal(body.service_tier, 'fast');
    if (providerUnavailable) return Response.json({}, { status: 503 });
    return Response.json({ choices: [{ message: { content: text } }] });
  } }));
  const request = (path, body) => fetch(`${origin}/api/index?__route=${path}`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const rewrite = { requestId: 'fixture-translation-1', text: 'Good morning.', mode: 'translate', language: 'en', targetLanguage: 'fr' };
  const defaults = await checkJson(await request('providers/keys'), 200);
  assert.deepEqual(defaults.providerKeys.modelSettings, {
    connected: false, openAiConfigured: false, vercelGatewayConfigured: false,
    translationModel: 'gpt-6.2-sol', translationEffort: 'low', translationSpeed: 'ultrafast', judgeRoute: 'auto',
  });
  const openai = await checkJson(await request('providers/keys', { openai: 'fixture-openai' }), 200);
  assert.equal(openai.judge.route, 'openai');
  assert.equal((await checkJson(await request('rewrite', rewrite), 200)).output, 'Bonjour.');

  await checkJson(await request('providers/keys', {
    openai: null, vercelGateway: 'fixture-gateway', translationModel: 'gpt-6.2-astra',
    translationEffort: 'medium', translationSpeed: 'fast', judgeRoute: 'vercel-gateway',
  }), 200);
  const reloaded = await checkJson(await request('providers/keys'), 200);
  assert.equal(reloaded.judge.route, 'vercel-gateway');
  assert.equal(reloaded.providerKeys.modelSettings.translationModel, 'gpt-6.2-astra');
  assert.ok(!JSON.stringify(reloaded).includes('fixture-gateway'));
  const persisted = await fixture.getUserKeys({ userId: session.user._id });
  assert.ok(persisted.data && !JSON.stringify(persisted).includes('fixture-gateway'));
  assert.equal((await checkJson(await request('rewrite', rewrite), 200)).output, 'Bonjour.');
  providerUnavailable = true;
  assert.deepEqual(await checkJson(await request('rewrite', rewrite), 502), { error: 'REWRITE_FAILED' });
  assert.deepEqual(calls, ['encrypted-save', 'openai', 'encrypted-save', 'gateway', 'gateway']);
});

test('Google subject remains bound across email changes and reassigned addresses require recovery', async () => {
  const store = createMemoryCloudStore();
  const profile = {
    googleSub: 'original-subject', email: 'original@example.test', name: 'Test', picture: '', isOwner: false,
    state: 'fixture-state', clientChallenge: 'fixture-challenge', now: 1000, expiresAt: 2000,
  };
  const original = await store.upsertUserAndCreateAuthTicket(profile);
  assert.ok(original.userId);
  assert.deepEqual(await store.upsertUserAndCreateAuthTicket({ ...profile, googleSub: 'different-subject' }),
    { error: 'ACCOUNT_RECOVERY_REQUIRED' });
  assert.deepEqual(await store.upsertUserAndCreateAuthTicket({ ...profile, email: 'renamed@example.test' }), original);
});

test('hosted provider access rechecks the configured subject on existing device sessions', async t => {
  const user = { _id: 'fixture-owner', email: 'owner@example.test', googleSub: 'first-sub', isOwner: true };
  const auth = { kind: 'device', device: { kind: 'desktop' }, user };
  const store = { authenticateToken: async () => auth, getUserKeys: async () => null };
  for (const [configured, actual, expected] of [['first-sub', 'first-sub', true], ['first-sub', 'new-sub', false], ['', 'first-sub', false]]) {
    user.googleSub = actual;
    const origin = await listen(t, createCloudBackend({ store, keystoreSecret, ownerEmail: user.email,
      ownerSubject: configured, ownerEnv: { ELEVENLABS_API_KEY: 'synthetic-provider-key' } }));
    const status = await checkJson(await fetch(origin + '/api/providers/desktop-bootstrap', {
      method: 'POST', headers: { authorization: 'Bearer synthetic-device-session' },
    }), 200);
    assert.equal(status.isOwner, expected);
    assert.equal(status.providers.find(provider => provider.id === 'elevenlabs').configured, expected);
  }
});

test('Cloud device management updates presence, reuses the host bearer, and revokes it', async t => {
  const deliveryRelaySecret = 'fixture-only-delivery-relay';
  const localRelay = await listenRelay(t, { TYPEBRIDGE_DELIVERY_SECRET: deliveryRelaySecret });
  const store = createMemoryCloudStore();
  const now = Date.now();
  const verifier = 'fixture-only-verifier';
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  await store.upsertUserAndCreateAuthTicket({
    googleSub: 'fixture-account', email: 'account@example.test', name: 'Fixture', picture: '', isOwner: false,
    state: 'fixture-account-state', clientChallenge: challenge, now, expiresAt: now + 60_000,
  });
  const origin = await listen(t, createCloudBackend({ store, keystoreSecret, oauthRelayUrl: localRelay, deliveryRelaySecret }));
  const request = (path, body, token) => fetch(`${origin}/api/${path}`, {
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const phone = await checkJson(await request('auth/google/complete', {
    state: 'fixture-account-state', verifier, installationId: 'fixture-phone', kind: 'phone',
  }), 200);
  const desktopBody = { installationId: 'fixture-desktop', name: 'Fixture desktop' };
  const desktop = await checkJson(await request('cloud/devices/register-host', desktopBody, phone.token), 200);
  const reused = await checkJson(await request('cloud/devices/register-host', desktopBody, desktop.token), 200);
  assert.equal(reused.reuseBearer, true);
  assert.ok(!Object.hasOwn(reused, 'token'));
  const fast = await checkJson(await request('cloud/devices/fast-key', {}, desktop.token), 200);
  assert.equal(fast.relay, localRelay);
  assert.equal(fast.deviceId, desktop.device.id);
  assert.equal(Buffer.from(fast.key, 'base64url').length, 32);

  const poll = await checkJson(await request('cloud/devices/poll', { paused: true }, desktop.token), 200);
  assert.deepEqual(poll.jobs, []);
  const listing = await checkJson(await request('cloud/devices', null, phone.token), 200);
  assert.ok(listing.devices.some(d => d.id === desktop.device.id && d.paused && !d.online));
  await checkJson(await request('cloud/devices/poll', { paused: false }, desktop.token), 200);
  const online = await checkJson(await request('status', null, phone.token), 200);
  assert.equal(online.desktop.connected, true);
  const delivery = 'fixture-delivery-1';
  const receiver = newIdentity();
  await checkJson(await request('cloud/devices/key', { publicKey: receiver.publicKey }, desktop.token), 200);
  const bootstrap = await checkJson(await request('providers/desktop-bootstrap', {}, desktop.token), 200);
  assert.deepEqual(bootstrap.runtimeEnv, {});
  assert.ok(bootstrap.providers.every(p => typeof p.configured === 'boolean'));
  assert.equal(typeof bootstrap.judge.configured, 'boolean');
  const invitation = await checkJson(await request('cloud/pair/invite', {}, desktop.token), 200);
  const guest = await checkJson(await request('cloud/pair/claim', {
    invite: invitation.qrPayload.invite, installationId: 'fixture-guest',
  }), 200);
  const guestTarget = await checkJson(await request('cloud/delivery-target', {}, guest.guestToken), 200);
  assert.equal(guestTarget.id, desktop.device.id);
  assert.equal(guestTarget.fast, null);
  const payload = { id: delivery, recipient: desktop.device.id, text: 'Fixture delivery' };
  const { envelope } = sealRequest(receiver.publicKey, payload);
  const sent = await checkJson(await request('desktop/send', {
    requestId: delivery, recipient: desktop.device.id, desktopTargetId: desktop.device.id,
    envelope, retryTag: 'a'.repeat(64), waitMs: 0,
  }, phone.token), 200);
  assert.equal(sent.state, 'queued');
  const receipt = () => request(`desktop/delivery?id=${delivery}`, null, phone.token);
  assert.equal((await checkJson(await receipt(), 200)).state, 'queued');
  const { jobs } = await checkJson(await request('cloud/devices/poll', { paused: false }, desktop.token), 200);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, delivery);
  assert.deepEqual(openRequest(receiver.privateKey, jobs[0].envelope).request, payload);
  assert.equal((await checkJson(await receipt(), 200)).state, 'claimed');
  await checkJson(await request('cloud/devices/ack', { id: jobs[0].id, state: 'blocked', reason: 'FIXTURE_BLOCKED' }, desktop.token), 200);
  const terminal = await checkJson(await receipt(), 200);
  assert.equal(terminal.state, 'blocked');
  assert.equal(terminal.reason, 'FIXTURE_BLOCKED');
  assert.deepEqual(await checkJson(await receipt(), 404),
    { error: 'DELIVERY_NOT_FOUND' });

  assert.equal((await checkJson(await request('cloud/devices/revoke', { deviceId: desktop.device.id }, phone.token), 200)).ok, true);
  assert.deepEqual(await checkJson(await request('status', null, guest.guestToken), 403), { error: 'GUEST_SESSION_REVOKED' });
  assert.deepEqual(await checkJson(await request('status', null, desktop.token), 401), { error: 'UNAUTHORIZED' });
  const afterRevoke = await checkJson(await request('cloud/devices', null, phone.token), 200);
  assert.ok(afterRevoke.devices.every(d => d.id !== desktop.device.id));
  await checkJson(await request('cloud/devices/register-host', desktopBody, phone.token), 200);
  assert.deepEqual(await checkJson(await request('status', null, guest.guestToken), 403), { error: 'GUEST_SESSION_REVOKED' });
  const signedOut = await checkJson(await request('account/logout', {}, phone.token), 200);
  assert.equal(signedOut.account.signedIn, false);
  assert.deepEqual(await checkJson(await request('status', null, phone.token), 401), { error: 'UNAUTHORIZED' });
});
