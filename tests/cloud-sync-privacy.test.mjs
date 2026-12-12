import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCloudSync } from '../server/cloud.mjs';
import { SUPABASE_TRANSCRIPTS_SQL } from '../server/convex-template.mjs';
import { createProviderKeyStore } from '../server/provider-keys.mjs';
import { createServer } from '../server/index.mjs';

const isolated = { env: {}, discoverParent: false };

test('a bulk sync stops at the first destination change and keeps remaining history local', async t => {
  for (const change of ['endpoint', 'table', 'credential', 'account']) await t.test(change, async () => {
    let account = { signedIn: true, isOwner: true, sub: 'scope-one', email: 'one@example.test' };
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    const writes = [];
    const cloud = createCloudSync({ ...isolated, getAccount: () => account, fetcher: async (_url, init) => {
      writes.push(JSON.parse(init.body).text);
      started.resolve();
      await release.promise;
      return Response.json([{ id: 'first-entry' }]);
    } });
    cloud.configure({ mode: 'supabase', supabaseUrl: 'https://first.example.test', supabaseKey: 'fixture-first' });
    const rows = [{ output: 'First synthetic note' }, { output: 'Next synthetic note' }];
    const pending = cloud.syncHistoryItems(rows);
    await started.promise;
    if (change === 'endpoint') cloud.configure({ supabaseUrl: 'https://second.example.test', supabaseKey: 'fixture-second' });
    if (change === 'table') cloud.configure({ supabaseTable: 'alternate_notes' });
    if (change === 'credential') cloud.configure({ supabaseKey: 'fixture-second' });
    if (change === 'account') account = { signedIn: false, email: '', sub: '', isOwner: false };
    release.resolve();
    const result = await pending;
    assert.equal(result.synced, 1);
    assert.equal(result.error, 'SYNC_DESTINATION_CHANGED');
    assert.deepEqual(writes, ['First synthetic note']);
    assert.equal(rows[0].cloudId, 'first-entry');
    assert.equal(rows[1].cloudId, undefined);
  });
});

test('audio completed after a database change stays in local desktop history', async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const writes = [];
  const cloud = createCloudSync({ ...isolated, fetcher: async (url, init) => {
    writes.push([url, JSON.parse(init.body).text]);
    return Response.json({ id: 'written' });
  } });
  cloud.configure({ webhookUrl: 'https://first.example.test/notes' });
  const token = 'fixture-receiver-token'.repeat(2);
  const receiver = createServer({ token, cloud, cloudUrl: '', providerEnv: {}, process: async input => {
    started.resolve();
    await release.promise;
    return { requestId: input.requestId, output: 'Synthetic dictation', transcript: 'Synthetic dictation', candidates: [] };
  } });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => receiver.close());
  const endpoint = 'http://127.0.0.1:' + receiver.address().port;
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const dictate = requestId => fetch(endpoint + '/api/transcribe', { method: 'POST', headers, body: JSON.stringify({
    requestId, audioBase64: 'AA==', mimeType: 'audio/wav', language: 'en',
  }) });
  const first = dictate('fixture-original-target');
  await started.promise;
  cloud.configure({ webhookUrl: 'https://second.example.test/notes' });
  release.resolve();
  assert.equal((await first).status, 200);
  const history = await (await fetch(endpoint + '/api/history', { headers })).json();
  assert.equal(history.history[0].output, 'Synthetic dictation');
  assert.equal(history.history[0].cloudId, undefined);
  assert.deepEqual(writes, []);
  assert.equal((await dictate('fixture-new-target')).status, 200);
  assert.deepEqual(writes, [['https://second.example.test/notes', 'Synthetic dictation']]);
});

test('a legacy local profile is sealed on open and restored on restart', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'typebridge-private-db-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = path.join(directory, 'cloud-config.json');
  const legacy = { mode: 'webhook', webhookUrl: 'https://fixture.invalid/hook', webhookSecret: 'fixture-hook',
    supabaseUrl: 'https://fixture.invalid/db', supabaseKey: 'sb_secret_fixture', syncedCount: 4, autoSync: false };
  writeFileSync(config, JSON.stringify(legacy));
  const options = { ...isolated, dataDirectory: directory, fetcher: (url, request) => {
    assert.equal(request.redirect, 'error');
    if (url === legacy.webhookUrl) assert.equal(request.headers.authorization, 'Bearer ' + legacy.webhookSecret);
    else {
      assert.equal(request.headers.apikey, legacy.supabaseKey);
      assert.equal(request.headers.authorization, undefined);
    }
    return Response.json([]);
  } };
  const initial = createCloudSync(options);
  assert.equal(initial.getStatus().configured, true);
  const encrypted = readFileSync(config, 'utf8');
  assert.equal(JSON.parse(encrypted).version, 2);
  for (const field of ['webhookSecret', 'supabaseKey', 'webhookUrl']) assert.ok(!encrypted.includes(legacy[field]));
  if (process.platform !== 'win32') assert.equal(statSync(path.join(directory, '.keystore.key')).mode & 0o777, 0o600);
  const restored = createCloudSync(options);
  assert.equal(restored.getStatus().autoSync, false);
  assert.equal(restored.getStatus().syncedCount, 4);
  assert.equal((await restored.testConnection()).ok, true);
  await restored.pushTranscript({ text: 'fixture' });
  restored.configure({ mode: 'supabase' });
  assert.equal((await restored.testConnection()).ok, true);
});

test('an unavailable profile key leaves both stores recoverable', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'typebridge-key-recovery-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = { ...isolated, dataDirectory: directory };
  const cloud = createCloudSync(options);
  cloud.configure({ supabaseUrl: 'https://fixture.invalid', supabaseKey: 'fixture' });
  const account = { signedIn: false };
  createProviderKeyStore(options).saveKeys(account, { openai: 'fixture' }, {});
  const files = ['cloud-config.json', 'provider-keys.json'].map(name => path.join(directory, name));
  const expected = files.map(file => readFileSync(file));
  const key = path.join(directory, '.keystore.key');
  const recovery = path.join(directory, 'fixture-key-backup');
  renameSync(key, recovery);
  const locked = createCloudSync(options);
  assert.equal(locked.getStatus().lastError, 'CLOUD_PROFILE_UNAVAILABLE');
  assert.throws(() => locked.configure({ autoSync: false }), /CLOUD_PROFILE_UNAVAILABLE/);
  assert.throws(() => createProviderKeyStore(options).saveKeys(account, {}, {}), /PROVIDER_KEYSTORE_UNAVAILABLE/);
  assert.equal(existsSync(key), false);
  assert.deepEqual(files.map(file => readFileSync(file)), expected);
  renameSync(recovery, key);
  assert.equal(createCloudSync(options).isConfigured(), true);
  assert.equal(createProviderKeyStore(options).getKeyStatus(account, {}).providers.openai.hasSavedKey, true);
});

test('database setup requires secure remote transport and a private Supabase table', () => {
  const cloud = createCloudSync(isolated);
  for (const field of ['convexUrl', 'supabaseUrl', 'webhookUrl']) {
    assert.throws(() => cloud.configure({ [field]: 'http://sync.invalid/db' }), { status: 400 });
    assert.doesNotThrow(() => cloud.configure({ [field]: 'http://127.0.0.1:8000/db' }));
  }
  assert.match(SUPABASE_TRANSCRIPTS_SQL, /enable row level security/i);
  assert.match(SUPABASE_TRANSCRIPTS_SQL, /revoke all privileges .* from public, anon, authenticated/i);
  assert.match(SUPABASE_TRANSCRIPTS_SQL, /grant select, insert .* to service_role/i);
});
