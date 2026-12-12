import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCloudSync } from '../server/cloud.mjs';
import { createWorkspaceStore } from '../server/workspace.mjs';
import { readDictionaryCsv } from '../ui-src/dictionary-csv.js';
import { editDatabaseField, saveDatabaseForm } from '../ui-src/workspace-form.js';

const first = 'https://workspace.invalid/first';
const second = 'https://workspace.invalid/second';
const isolated = { env: {}, discoverParent: false, fetcher: () => assert.fail('unexpected request') };

test('Supabase destination and key change together, including after reload', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'typebridge-db-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let expectedPath = '/first/rest/v1/fixture_table';
  let expectedKey = 'fixture-one';
  const open = () => createCloudSync({ ...isolated, dataDirectory: dir, fetcher: (url, options) => {
    assert.equal(new URL(url).pathname, expectedPath);
    assert.equal(options.headers.apikey, expectedKey);
    return Response.json([]);
  } });
  const cloud = open();
  cloud.configure({ convexUrl: 'https://convex.invalid', accessToken: 'fixture-convex' });
  cloud.configure({ supabaseUrl: first, supabaseKey: 'fixture-one', supabaseTable: 'fixture_table' });
  cloud.configure({ supabaseUrl: 'https://WORKSPACE.invalid:443/first/', autoSync: false });
  const before = cloud.getStatus();
  assert.equal(before.configured, true);

  for (const input of [
    { supabaseUrl: second }, { supabaseUrl: second, accessToken: 'fixture-other-provider' },
    { supabaseUrl: second, supabaseKey: 'fixture-one' }, { supabaseUrl: 'not a URL', supabaseKey: 'fixture-two' },
    { supabaseUrl: second, supabaseKey: 'fixture-two', supabaseTable: 'not a table name' },
  ]) {
    assert.throws(() => cloud.configure({ mode: 'webhook', autoSync: true, ...input }), { status: 400 });
    assert.deepEqual(cloud.getStatus(), before);
  }

  const restored = open();
  assert.equal(restored.getStatus().targetUrl, first);
  assert.equal(restored.getStatus().autoSync, false);
  assert.deepEqual(await cloud.listTranscripts(), []);
  assert.deepEqual(await restored.listTranscripts(), []);
  restored.configure({ supabaseUrl: second, supabaseKey: 'fixture-two' });
  expectedPath = '/second/rest/v1/fixture_table';
  expectedKey = 'fixture-two';
  const reloaded = open();
  assert.deepEqual(await reloaded.listTranscripts(), []);
  assert.equal(reloaded.getStatus().autoSync, false);
});

test('Convex retains same-destination credentials and uses only replacement credentials on a move', async () => {
  let expected;
  const cloud = createCloudSync({ ...isolated, convexUrl: first, accessToken: 'fixture-default-access',
    env: { CONVEX_URL: first, CONVEX_DEPLOY_KEY: 'fixture-default-deploy' },
    fetcher: (url, options) => {
      const { args } = JSON.parse(options.body);
      assert.deepEqual([url, options.headers.authorization, args.accessToken, args._access?.secret], expected);
      return Response.json({ value: [] });
    },
  });
  async function check(url, deployKey, accessToken) {
    expected = [`${url}/api/query`, deployKey && `Convex ${deployKey}`, accessToken, deployKey ? undefined : accessToken];
    assert.deepEqual(await cloud.listTranscripts(), []);
  }
  cloud.configure({ convexUrl: `${first}/`, autoSync: false });
  await check(first, 'fixture-default-deploy', 'fixture-default-access');
  cloud.configure({ mode: 'webhook', webhookUrl: 'https://hook.invalid', webhookSecret: 'fixture-hook' });
  const before = cloud.getStatus();
  for (const change of [{}, { accessToken: '  ' }, { supabaseKey: 'fixture-supabase' }, { deployKey: 'fixture-default-deploy' }]) {
    assert.throws(() => cloud.configure({ mode: 'convex', convexUrl: second, ...change }), { code: 'NEW_CONVEX_CREDENTIAL_REQUIRED' });
    assert.deepEqual(cloud.getStatus(), before);
  }
  cloud.configure({ convexUrl: second, accessToken: 'fixture-second-access' });
  await check(second, undefined, 'fixture-second-access');
  cloud.configure({ deployKey: 'fixture-second-deploy' });
  cloud.configure({ mode: 'webhook' });
  cloud.configure({ mode: 'convex' });
  await check(second, 'fixture-second-deploy', 'fixture-second-access');
  cloud.configure({ convexUrl: 'https://third.invalid', accessToken: 'dev:fixture-third' });
  await check('https://third.invalid', 'dev:fixture-third', undefined);
  assert.equal(cloud.getStatus().autoSync, false);
});

test('database credentials require a valid HTTP(S) base, including during initial setup', () => {
  for (const [urlField, keyField] of [['convexUrl', 'deployKey'], ['supabaseUrl', 'supabaseKey']]) {
    const cloud = createCloudSync(isolated);
    const before = cloud.getStatus();
    for (const url of [undefined, '', 'https://', 'ftp://fixture.invalid', `${first}?view=table`, `${first}#table`]) {
      assert.throws(() => cloud.configure({ ...(url === undefined ? {} : { [urlField]: url }), [keyField]: 'fixture-key' }), { status: 400 });
      assert.deepEqual(cloud.getStatus(), before);
    }
    assert.equal(cloud.configure({ [urlField]: first }).configured, false);
    assert.equal(cloud.configure({ [keyField]: 'fixture-key' }).configured, true);
  }
});

test('database form keeps saves sparse and requires the selected provider credential for a changed URL', async () => {
  for (const [mode, key, otherKey] of [['supabase', 'supabaseKey', 'accessToken'], ['convex', 'accessToken', 'supabaseKey']]) {
    const url = `${mode}Url`;
    const calls = [];
    const expected = 'a'.repeat(64);
    const bridge = { getSnapshot: () => ({ cloudStatus: { configured: true, mode, [url]: first, [key]: 'display-only', destinationIds: { [mode]: expected } } }),
      invoke: async (action, payload) => calls.push([action, payload]) };
    await saveDatabaseForm(bridge, { [otherKey]: 'not-selected' });
    assert.deepEqual(calls.pop(), ['saveCloudConfig', { mode }]);
    await saveDatabaseForm(bridge, { [url]: `${first}/` });
    assert.deepEqual(calls.pop(), ['saveCloudConfig', { mode, [url]: `${first}/` }]);
    await assert.rejects(saveDatabaseForm(bridge, { [url]: second, [otherKey]: 'not-selected' }), /מפתח/);
    assert.equal(calls.length, 0);
    await saveDatabaseForm(bridge, editDatabaseField(bridge.getSnapshot().cloudStatus, { [url]: second }, key, 'fixture-new'));
    assert.deepEqual(calls.pop(), ['saveCloudConfig', { mode, [url]: second, [key]: 'fixture-new', expectedDestination: expected }]);
    const receiver = createCloudSync(isolated);
    receiver.configure({ mode, [url]: second, [key]: 'fixture-current' });
    bridge.invoke = (_action, payload) => receiver.configure(payload);
    await assert.rejects(saveDatabaseForm(bridge, { [url]: first }), /מפתח/);
    assert.equal(receiver.getStatus().targetUrl, second);
  }
});

test('malformed and wrong-provider config preconditions cannot partially update a profile', () => {
  const cloud = createCloudSync(isolated);
  const before = cloud.configure({ supabaseUrl: first, supabaseKey: 'fixture-original' });
  for (const payload of [null, [], 'invalid']) {
    assert.throws(() => cloud.configure(payload), { code: 'INVALID_CLOUD_CONFIG', status: 400 });
  }
  for (const expectedDestination of [null, [], {}, '', 'opaque-location']) {
    assert.throws(() => cloud.configure({ expectedDestination, supabaseKey: 'fixture-new', autoSync: false }), { code: 'INVALID_EXPECTED_DESTINATION' });
  }
  assert.throws(() => cloud.configure({ mode: 'webhook', expectedDestination: before.destinationIds.webhook, supabaseKey: 'fixture-new' }), { code: 'INVALID_EXPECTED_DESTINATION' });
  assert.deepEqual(cloud.getStatus(), before);
});

test('exported dictionary text round-trips through the file reader and receiver', async () => {
  const source = createWorkspaceStore();
  const restored = createWorkspaceStore();
  const entries = [
    { term: 'fixture,"A"', replacement: 'first\rsecond\nthird\r\nfourth, ""', category: '"fixture, set"' },
    { term: 'word', replacement: '"two"\tparts', category: 'a\n\nb' },
    { term: 'one\r\ntwo', replacement: 'one,"two"', category: 'custom' },
  ];
  for (const entry of entries) source.upsertDictionaryItem(entry);
  const csv = await readDictionaryCsv(new Blob(['\uFEFF', source.exportDictionary()]));
  assert.deepEqual(restored.importDictionary(csv), { imported: entries.length, total: entries.length });
  for (const { term, replacement, category } of restored.listDictionary()) {
    assert.deepEqual({ term, replacement, category }, entries.find(entry => entry.term === term));
  }
});

test('CSV limits count nonblank logical records including the header, with legacy tab and array imports', async () => {
  const store = createWorkspaceStore();
  const csv = ['\uFEFFword\treplacement', ...Array.from({ length: 299 }, (_, i) => `fixture-${i}\t"first\r\nsecond"`)].join('\r\n \r\n');
  assert.equal(await readDictionaryCsv(new Blob([csv])), csv.slice(1));
  const extra = `${csv}\rnot-imported,extra`;
  await assert.rejects(readDictionaryCsv(new Blob([extra])), /300/);
  assert.deepEqual(store.importDictionary(extra), { imported: 299, total: 299 });
  assert.equal(store.listDictionary().find(d => d.term === 'fixture-298').replacement, 'first\r\nsecond');
  assert.equal(store.listDictionary().some(d => d.term === 'not-imported'), false);
  assert.equal(store.importDictionary([{ term: 'array-term' }]).imported, 1);
  assert.equal(store.listDictionary().find(d => d.term === 'array-term').replacement, 'array-term');
  assert.throws(() => store.importDictionary('partial,entry\n"unfinished'), /INVALID_DICTIONARY_CSV/);
  assert.equal(store.listDictionary().some(d => d.term === 'partial'), false);
});
