import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const account = { signedIn: true, sub: 'fixture-owner', email: 'account@example.invalid', isOwner: true };
const cloudUrl = 'https://bootstrap.example.invalid';
const qwenUrl = 'https://qwen.example.invalid/asr';
const token = 'fixture-desktop-token-'.repeat(2);
const managed = (key, item, project = 'approved') => ({
  GEMINI_API_KEY: key, GEMINI_CREDENTIAL_SCOPE: 'personal',
  GEMINI_CREDENTIAL_ITEM_ID: item, GEMINI_CREDENTIAL_PROJECT_ID: project,
  TYPEBRIDGE_GEMINI_ALLOWED_ITEM: item, TYPEBRIDGE_GEMINI_ALLOWED_PROJECT: project,
});
const local = managed('local-placeholder', 'local-item');
const cloud = managed('cloud-placeholder', 'cloud-item');
const audio = { mimeType: 'audio/wav', audioBase64: 'AA==', language: 'en' };

let createServer, createProviderKeyStore;
const directory = mkdtempSync(path.join(os.tmpdir(), 'tb-fixture-policy-'));
const previousEnv = process.env;
test.after(() => { process.env = previousEnv; rmSync(directory, { recursive: true, force: true }); });
test.before(async () => {
  const policyFile = path.join(directory, 'policy.json');
  writeFileSync(policyFile, JSON.stringify({ TYPEBRIDGE_GEMINI_BLOCKED_ITEM: 'file-blocked' }));
  process.env = { TYPEBRIDGE_POLICY_FILE: policyFile, ELEVENLABS_API_KEY: 'startup-placeholder', TEMP: directory, TMPDIR: directory };
  ({ createServer } = await import('../server/index.mjs'));
  ({ createProviderKeyStore } = await import('../server/provider-keys.mjs'));
});

async function receiver(t, options) {
  const server = createServer({ token, ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return (route, body) => fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}

test('default provider environment starts and uses the synthetic ElevenLabs key', async t => {
  const calls = [];
  const request = await receiver(t, { providerFetcher: async (url, init) => {
    calls.push([url, init.headers['xi-api-key']]);
    return Response.json({ text: 'Synthetic transcription.' });
  } });
  assert.equal((await request('/api/transcribe', { ...audio, requestId: 'fixture-default', providers: ['elevenlabs'] })).status, 200);
  assert.deepEqual(calls, [['https://api.elevenlabs.io/v1/speech-to-text', 'startup-placeholder']]);
});

test('clearing a saved desktop Gemini key restores the approved local key without cloud writes', async t => {
  const keyStore = createProviderKeyStore();
  const saved = 'saved-placeholder';
  keyStore.saveKeys(account, { gemini: saved }, {});
  const remoteCredentialRequests = [];
  const used = [];
  const request = await receiver(t, {
    cloudUrl, providerKeys: keyStore,
    providerEnv: { OWNER_GOOGLE_EMAIL: account.email, OWNER_GOOGLE_SUB: account.sub, ...local },
    providerFetcher: async (url, { headers }) => {
      if (url === `${cloudUrl}/api/auth/google/complete`) return Response.json({ ok: true, token: 'device-placeholder', account });
      if (url === `${cloudUrl}/api/providers/desktop-bootstrap`) {
        remoteCredentialRequests.push('bootstrap');
        return Response.json({ ok: true, email: account.email, providers: [], judge: { configured: false } });
      }
      if (url === `${cloudUrl}/api/providers/keys`) {
        remoteCredentialRequests.push('save-keys');
        return Response.json({ providers: [] });
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/interactions') {
        used.push(headers['x-goog-api-key']);
        return Response.json({ status: 'completed', output_text: 'Synthetic transcription.' });
      }
      if ([`${cloudUrl}/api/status`, `${cloudUrl}/api/cloud/devices`, `${cloudUrl}/api/cloud/devices/key`].includes(url)) return Response.json({});
      throw new Error('Unexpected synthetic route');
    },
  });
  const { state } = await (await request('/api/auth/google/start', {})).json();
  assert.equal((await request(`/api/auth/cloud/callback?state=${state}`)).status, 200);
  const transcribe = requestId => request('/api/transcribe', { ...audio, requestId, providers: ['gemini'] });
  assert.equal((await transcribe('fixture-before-clear')).status, 200);
  const response = await request('/api/providers/keys', { clear: ['gemini'] });
  assert.equal(response.status, 200);
  const status = (await response.json()).providerKeys.providers.gemini;
  assert.deepEqual(status, { hasSavedKey: false, configured: true });
  assert.equal((await transcribe('fixture-after-clear')).status, 200);
  assert.deepEqual(used, [saved, local.GEMINI_API_KEY]);
  assert.deepEqual(remoteCredentialRequests, []);
});

const cases = [
  { name: 'verified local managed key supplies speech and judgment', local, key: 'local-placeholder' },
  { name: 'unverified local key leaves Gemini unavailable', local: { GEMINI_API_KEY: 'unverified' } },
  { name: 'remote provider availability cannot supply a missing device credential' },
  { name: 'a mismatched local project blocks saved Gemini credentials', local: { ...local, GEMINI_CREDENTIAL_PROJECT_ID: 'wrong' }, saved: 'saved-placeholder' },
  { name: 'a blocked local scope disables Gemini', local: { ...local, GEMINI_CREDENTIAL_SCOPE: 'av_design' } },
  { name: 'a blocked device item cannot be replaced by a student credential', student: true, local: managed('forbidden', 'file-blocked'), saved: 'student-saved' },
  { name: 'a student can use its own saved Gemini credential', student: true, local, saved: 'student-saved', key: 'student-saved' },
  { name: 'a student cannot inherit the device owner Gemini key', student: true, local },
  { name: 'remote account credentials do not override a local user-supplied key', saved: 'desktop-saved', key: 'desktop-saved' },
];

for (const row of cases) test(row.name, async t => {
  const calls = [];
  const remoteCredentialRequests = [];
  const store = createProviderKeyStore();
  if (row.saved || row.student) store.saveKeys(account, {
    ...(row.saved && { gemini: row.saved }),
    ...(row.student && { elevenlabs: 'student-eleven', qwen: 'student-qwen' }),
  }, {});
  const request = await receiver(t, {
    cloudUrl, providerKeys: store,
    providerEnv: { OWNER_GOOGLE_SUB: account.sub, OWNER_GOOGLE_EMAIL: row.student ? 'owner@example.invalid' : account.email,
      ELEVENLABS_API_KEY: 'local-eleven', QWEN_API_KEY: 'local-qwen', QWEN_API_URL: qwenUrl, ...row.local },
    providerFetcher: async (url, { headers }) => {
      if (url === `${cloudUrl}/api/auth/google/complete`) return Response.json({ ok: true, token: 'device-placeholder', account });
      if (url === `${cloudUrl}/api/providers/desktop-bootstrap`) {
        remoteCredentialRequests.push('bootstrap');
        assert.equal(headers.authorization, 'Bearer device-placeholder');
        // Older hosted versions included credentials here. The desktop ignores them.
        return Response.json({ ok: true, email: account.email, providers: [{ id: 'gemini', configured: true }],
          judge: { configured: true }, runtimeEnv: { ELEVENLABS_API_KEY: 'legacy-remote-eleven', ...cloud } });
      }
      if (url === `${cloudUrl}/api/providers/keys`) {
        remoteCredentialRequests.push('save-keys');
        return Response.json({});
      }
      if (url === `${cloudUrl}/api/status`) return Response.json({ providers: [{ id: 'gemini', configured: true }], judge: { provider: 'gemini', configured: true } });
      if (url === `${cloudUrl}/api/cloud/devices` || url === `${cloudUrl}/api/cloud/devices/key`) return Response.json({});
      if (url === 'https://generativelanguage.googleapis.com/v1beta/interactions') {
        calls.push(['gemini', headers['x-goog-api-key']]);
        return Response.json({ status: 'completed', output_text: 'Synthetic transcription.' });
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent') {
        calls.push(['gemini-judge', headers['x-goog-api-key']]);
        const text = JSON.stringify({ transcript: 'Synthetic text.', output: 'Edited text.', corrections: [], uncertainties: [] });
        return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
      }
      if (url === 'https://api.elevenlabs.io/v1/speech-to-text') {
        calls.push(['elevenlabs', headers['xi-api-key']]);
        return Response.json({ text: 'Synthetic transcription.' });
      }
      if (url === qwenUrl) {
        calls.push(['qwen', headers.authorization]);
        return Response.json({ output: { text: 'Synthetic transcription.' } });
      }
      calls.push(['unexpected', url]);
      return Response.json({ error: 'UNEXPECTED_ROUTE' }, { status: 403 });
    },
  });
  const { state } = await (await request('/api/auth/google/start', {})).json();
  assert.equal((await request(`/api/auth/cloud/callback?state=${state}`)).status, 200);
  const status = await (await request('/api/status')).json();
  assert.equal(status.account.isOwner, !row.student);
  assert.equal(status.providers.find(p => p.id === 'gemini').configured, Boolean(row.key));
  assert.equal(status.providerKeys.providers.gemini.configured, Boolean(row.key));

  const transcribe = (id, mode = 'dictation') => request('/api/transcribe', { ...audio, mode, requestId: `fixture-${id}`, providers: [id] });
  const gemini = await transcribe('gemini');
  assert.equal(gemini.status, row.key ? 200 : 503);
  if (!row.key) assert.equal((await gemini.json()).error, 'SELECTED_PROVIDER_UNAVAILABLE');
  const rewrite = await request('/api/rewrite', { requestId: 'fixture-rewrite', text: 'Synthetic text.' });
  assert.equal(rewrite.status, row.key ? 200 : 503);
  if (!row.key) assert.equal((await rewrite.json()).error, 'JUDGE_NOT_CONFIGURED');
  assert.equal((await transcribe('elevenlabs', row.key ? 'dictation' : 'polish')).status, 200);
  assert.equal((await transcribe('qwen')).status, 200);
  assert.deepEqual(calls, [
    ...(row.key ? [['gemini', row.key], ['gemini-judge', row.key]] : []),
    ['elevenlabs', row.student ? 'student-eleven' : 'local-eleven'],
    ['qwen', row.student ? 'Bearer student-qwen' : 'Bearer local-qwen'],
  ]);
  assert.deepEqual(remoteCredentialRequests, []);
});
