import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import os from 'node:os';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createCloudBackend, createMemoryCloudStore } from '../server/cloud-backend.mjs';
import { createCloudSync } from '../server/cloud.mjs';
import { createServer } from '../server/index.mjs';
import { createHubBridge } from '../ui-src/bridge.js';
import { attachHistoryAudio, historyErrorMessage } from '../ui-src/history-audio.js';
import { databaseForm, editDatabaseField, saveDatabaseForm, deleteStudioNote, noteEditor } from '../ui-src/workspace-form.js';

function browserStorage(t, { pausePolling = true } = {}) {
  const storage = new Map();
  if (pausePolling) t.mock.method(globalThis, 'setInterval', () => 0);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete globalThis.sessionStorage;
  });
  return storage;
}

function browserWindow(t) {
  const page = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: page });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else delete globalThis.window;
  });
  return page;
}

test('Studio engine switches and browser reloads agree on the selection', async t => {
  const storage = browserStorage(t);
  storage.set('typebridge.token', 's'.repeat(48));
  storage.set('typebridge.selectedProviders', '[]');
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  let bridge = createHubBridge();
  const selection = () => bridge.getSnapshot().preferences.selectedProviders;
  assert.deepEqual(selection(), ['elevenlabs']);

  for (const [id, enabled, expected] of [
    ['elevenlabs', false, ['elevenlabs']],
    ['gemini', true, ['elevenlabs', 'gemini']],
    ['elevenlabs', false, ['gemini']],
    ['qwen', true, ['gemini', 'qwen']],
    ['gemini', false, ['qwen']],
    ['qwen', false, ['elevenlabs']],
  ]) {
    await bridge.setProviderEnabled(id, enabled);
    assert.deepEqual(selection(), expected);
    bridge = createHubBridge();
    assert.deepEqual(selection(), expected);
    await bridge.invoke('refreshHistory');
    assert.deepEqual(selection(), expected);
  }
  await bridge.setProviderEnabled('gemini', true);
  bridge.disconnectBrowser();
  await bridge.connectBrowserToken('n'.repeat(48));
  bridge = createHubBridge();
  assert.deepEqual(selection(), ['elevenlabs']);
});

test('native Studio hydrates a legacy empty engine preference and sends an explicit default', async t => {
  const page = browserWindow(t);
  const webview = new EventTarget();
  const dispatch = data => webview.dispatchEvent(new MessageEvent('message', { data }));
  const hydrate = selectedProviders => dispatch({ type: 'snapshot', data: { preferences: { selectedProviders } } });
  const calls = [];
  webview.postMessage = message => {
    if (message.type !== 'invoke') return;
    calls.push([message.action, message.payload]);
    dispatch({ type: 'response', requestId: message.requestId, result: { ok: true } });
  };
  page.chrome = { webview };

  const bridge = createHubBridge();
  hydrate([]);
  assert.deepEqual(bridge.getSnapshot().preferences.selectedProviders, ['elevenlabs']);
  hydrate(['gemini']);
  await bridge.setProviderEnabled('gemini', false);
  assert.deepEqual(calls, [['updatePreferences', { selectedProviders: ['elevenlabs'] }]]);
});

function assertDraftUnload(page, shouldWarn) {
  const event = new Event('beforeunload', { cancelable: true });
  // Node's Event lacks BeforeUnloadEvent's writable legacy returnValue.
  Object.defineProperty(event, 'returnValue', { value: '', writable: true });
  assert.equal(page.dispatchEvent(event), !shouldWarn);
  assert.equal(event.returnValue, shouldWarn ? true : '');
}

async function workspaceFixture(t, transcribe = async () => ({ output: 'Synthetic desktop transcript', transcript: 'Synthetic desktop transcript' })) {
  const token = 's'.repeat(48);
  const writes = [];
  const sink = 'http://127.0.0.1:12345';
  const sinkFetch = async (url, options) => {
    writes.push({ url, auth: options.headers.authorization, body: options.body && JSON.parse(options.body) });
    assert.equal(new URL(url).origin, sink);
    return Response.json({});
  };
  const cloud = createCloudSync({ env: {}, discoverParent: false, fetcher: sinkFetch });
  const receiver = await listenLoopback(t, createServer({
    token, cloud, providerEnv: {}, providerFetcher: sinkFetch,
    registry: { adapters: [], judge: null },
    rewrite: async input => ({ output: `${input.presetPrompt} ${input.text}` }),
    process: transcribe,
  }));

  browserStorage(t);
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (route, options) => {
    const url = new URL(route, receiver);
    assert.equal(url.origin, receiver);
    return fetchHttp(url, { ...options, redirect: 'error' });
  });
  const bridge = createHubBridge();
  await bridge.connectBrowserToken(token);
  await bridge.invoke('refreshHistory');
  return { bridge, token, sink, writes, cloud };
}

test('Studio workspace and personal database settings round-trip through the receiver and survive reload', async (t) => {
  const { bridge, sink, writes } = await workspaceFixture(t);

  const cases = [
    ['dictionary', 'addDictionary', 'deleteDictionary', { term: 'qa term', replacement: 'QA Term' }, 'term'],
    ['snippets', 'addSnippet', 'deleteSnippet', { trigger: 'qa trigger', expansion: 'Studio QA synthetic text' }, 'trigger'],
    ['presets', 'addPreset', 'deletePreset', { name: 'QA format', prompt: 'Use short sentences.' }, 'name'],
    ['notes', 'saveNote', 'deleteNote', { title: 'QA note', content: 'Draft.', pinned: true }, 'title'],
    ['meetings', 'summarizeMeeting', 'deleteMeeting', { title: 'QA meeting', transcript: 'Synthetic discussion.' }, 'title'],
  ];
  const added = new Map();
  for (const [collection, action, , payload, key] of cases) {
    await bridge.invoke(action, payload);
    const row = bridge.getSnapshot()[collection].find((item) => item[key] === payload[key]);
    assert.ok(row?.id, `missing ${collection} item after save`);
    added.set(collection, row.id);
  }
  await bridge.invoke('saveNote', { title: 'QA neighboring note', content: 'Untouched.' });
  await bridge.invoke('updatePreferences', { selectedPresetId: added.get('presets') });
  const polished = await bridge.invoke('polishDraft', { text: 'Synthetic draft' });
  assert.equal(polished.output, 'Use short sentences. Synthetic draft');
  await bridge.invoke('saveNote', { id: added.get('notes'), title: 'QA edited note', content: 'Edited.', pinned: true });
  assert.equal(bridge.getSnapshot().notes.length, 2);

  const reloaded = createHubBridge();
  assert.equal(reloaded.isBrowserAuthenticated(), true);
  await reloaded.invoke('refreshHistory');
  assert.equal(reloaded.getSnapshot().notes[0].title, 'QA edited note');
  assert.equal(reloaded.getSnapshot().notes[0].pinned, true);
  for (const [collection, , action] of cases) {
    const id = added.get(collection);
    assert.ok(reloaded.getSnapshot()[collection].some((item) => item.id === id));
    await reloaded.invoke(action, { id });
    assert.equal(reloaded.getSnapshot()[collection].some((item) => item.id === id), false);
  }
  const afterDelete = createHubBridge();
  await afterDelete.invoke('refreshHistory');
  for (const [collection, id] of added) {
    assert.equal(afterDelete.getSnapshot()[collection].some((item) => item.id === id), false);
  }
  assert.deepEqual(afterDelete.getSnapshot().notes.map((note) => note.title), ['QA neighboring note']);

  // Saving a local sink configuration does not run a connection test or sync.
  await afterDelete.invoke('updatePreferences', { cloudSyncEnabled: false });
  await saveDatabaseForm(afterDelete, { mode: 'webhook', webhookUrl: `${sink}/synthetic-sink` });
  const afterConfigReload = createHubBridge();
  await afterConfigReload.invoke('refreshHistory');
  assert.equal(afterConfigReload.getSnapshot().cloudStatus.configured, true);
  assert.equal(afterConfigReload.getSnapshot().cloudStatus.mode, 'webhook');
  assert.equal(afterConfigReload.getSnapshot().preferences.cloudSyncEnabled, false);
  assert.equal(writes.length, 0);
  await afterConfigReload.invoke('disconnectCloud');
  assert.equal(afterConfigReload.getSnapshot().cloudStatus.configured, false);
});

test('database and note saves honor both the open switch and the saved opt-out after reload', async t => {
  const { bridge, sink, token, writes } = await workspaceFixture(t);
  await saveDatabaseForm(bridge, { mode: 'webhook', webhookUrl: `${sink}/notes` });
  const note = { title: 'Synthetic title', content: 'Synthetic note body' };
  const meeting = { title: 'Synthetic meeting', transcript: 'Synthetic meeting transcript' };
  await bridge.invoke('saveNote', note);
  assert.deepEqual(writes.map(w => w.body.text), [`${note.title}\n${note.content}`]);
  await bridge.invoke('updatePreferences', { cloudSyncEnabled: false });
  await bridge.invoke('refreshHistory');
  assert.equal(bridge.getSnapshot().cloudStatus.autoSync, true, 'the form has not been saved yet');
  assert.equal(bridge.getSnapshot().preferences.cloudSyncEnabled, false);
  await bridge.invoke('saveNote', { ...note, content: 'Only on the receiver' });
  await bridge.invoke('summarizeMeeting', meeting);
  assert.ok(bridge.getSnapshot().notes.some(n => n.content === 'Only on the receiver'));
  assert.ok(bridge.getSnapshot().meetings.some(m => m.transcript === meeting.transcript));
  await saveDatabaseForm(bridge, {});

  const reloaded = createHubBridge();
  await reloaded.invoke('refreshHistory');
  assert.equal(reloaded.getSnapshot().preferences.cloudSyncEnabled, false);
  await saveDatabaseForm(reloaded, { webhookUrl: `${sink}/other` });
  assert.equal(reloaded.getSnapshot().cloudStatus.autoSync, false);
  const post = async (route, payload) => {
    const res = await fetch(route, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(res.status, 200);
    return res.json();
  };
  // A caller with stale preferences or an older caller omitting the flag cannot override the saved opt-out.
  await post('/api/notes', { ...note, syncToCloud: true });
  await post('/api/notes', note);
  const transcript = await post('/api/transcribe', { requestId: 'synthetic-dictation', mimeType: 'audio/wav', audioBase64: 'AAAA' });
  assert.equal(transcript.output, 'Synthetic desktop transcript');
  assert.equal(writes.length, 1);
  await reloaded.invoke('updatePreferences', { cloudSyncEnabled: true });
  await saveDatabaseForm(reloaded, {});
  await reloaded.invoke('saveNote', { title: 'Shared again', content: 'After explicit opt-in' });
  assert.equal(writes.length, 2);
  assert.equal(writes[1].body.text, 'Shared again\nAfter explicit opt-in');
});

// Use the rendered snapshot for the first keystroke, just as the Studio form does.
function editFields(bridge, fields, edits = {}) {
  const { cloudStatus } = bridge.getSnapshot();
  for (const [field, value] of Object.entries(fields)) edits = editDatabaseField(cloudStatus, edits, field, value);
  return edits;
}

test('the database form preserves the actual saved destination and bearer across masked status and polling', async t => {
  const { bridge, cloud, sink, writes } = await workspaceFixture(t);
  const url = `${sink}/original`;
  await saveDatabaseForm(bridge, editFields(bridge, { mode: 'webhook', webhookUrl: url, webhookSecret: 'synthetic-bearer' }));
  const status = cloud.getStatus;
  t.mock.method(cloud, 'getStatus', () => ({ ...status(), webhookUrl: 'opaque-location-314', webhookSecret: 'opaque-display-271' }));
  const reloaded = createHubBridge();
  await reloaded.invoke('refreshHistory');
  assert.equal(databaseForm(reloaded.getSnapshot().cloudStatus).webhookSecret, '');
  const edits = { mode: 'supabase', supabaseUrl: `${sink}/in-progress`, supabaseTable: 'edited' };
  await reloaded.invoke('refreshHistory');
  const form = databaseForm(reloaded.getSnapshot().cloudStatus, edits);
  assert.deepEqual([form.mode, form.supabaseUrl, form.supabaseTable], [edits.mode, edits.supabaseUrl, edits.supabaseTable]);
  await saveDatabaseForm(reloaded, edits);
  assert.equal(status().mode, 'supabase');
  assert.equal(status().supabaseUrl, edits.supabaseUrl);
  assert.equal(status().supabaseTable, edits.supabaseTable);
  await saveDatabaseForm(reloaded, { mode: 'webhook' });
  await reloaded.invoke('updatePreferences', { cloudSyncEnabled: false });
  await saveDatabaseForm(reloaded, {});
  async function checkPing(expectedUrl, expectedAuth) {
    const before = writes.length;
    assert.equal((await reloaded.invoke('testCloud')).ok, true);
    assert.equal(writes.length, before + 1);
    assert.deepEqual([writes.at(-1).url, writes.at(-1).auth, writes.at(-1).body.event], [expectedUrl, expectedAuth, 'typebridge.ping']);
  }
  await checkPing(url, 'Bearer synthetic-bearer');
  await saveDatabaseForm(reloaded, editFields(reloaded, { webhookSecret: 'synthetic-replacement' }));
  await checkPing(url, 'Bearer synthetic-replacement');
  await saveDatabaseForm(reloaded, editFields(reloaded, { removeWebhookSecret: true }));
  await checkPing(url, undefined);
  await saveDatabaseForm(reloaded, editFields(reloaded, { webhookSecret: 'synthetic-original-only' }));
  await saveDatabaseForm(reloaded, { webhookUrl: `${sink}/new` });
  await checkPing(`${sink}/new`, undefined);
});

for (const [mode, key] of [['supabase', 'supabaseKey'], ['convex', 'accessToken'], ['webhook', 'webhookSecret']]) {
  test(`two Studio sessions cannot apply a stale ${mode} credential after a poll`, async t => {
    const { bridge: editor, sink, cloud, writes } = await workspaceFixture(t);
    const urlField = `${mode}Url`;
    const first = `${sink}/first`, second = `${sink}/second`;
    await saveDatabaseForm(editor, editFields(editor, { mode, [urlField]: first, [key]: 'dev:fixture-first' }));
    const other = createHubBridge();
    await other.invoke('refreshHistory');
    let typing = editFields(editor, { [key]: 'dev:fixture-' });
    const removal = editFields(editor, { removeWebhookSecret: true });
    await editor.invoke('updatePreferences', { cloudSyncEnabled: false });
    await saveDatabaseForm(other, editFields(other, { [urlField]: second, [key]: 'dev:fixture-second' }));
    const before = cloud.getStatus();
    const isConflict = error => error.cause?.status === 409 && error.cause.message === 'DESTINATION_CHANGED';
    // Even another keystroke after polling B must retain A as the precondition.
    await editor.invoke('refreshHistory');
    assert.equal(editor.getSnapshot().cloudStatus.destinationIds[mode], before.destinationIds[mode]);
    typing = editFields(editor, { [key]: 'dev:fixture-replacement' }, typing);
    assert.equal(databaseForm(editor.getSnapshot().cloudStatus, typing)[urlField], typing.editStart[urlField]);
    if (mode === 'webhook') {
      assert.equal(before.webhookUrl, typing.editStart.webhookUrl);
      assert.ok(!JSON.stringify(before).includes(second));
      await assert.rejects(saveDatabaseForm(editor, removal), isConflict);
    }
    await assert.rejects(saveDatabaseForm(editor, typing), isConflict);
    assert.deepEqual(cloud.getStatus(), before);
    assert.equal(writes.length, 0);
    assert.equal((await other.invoke('testCloud')).ok, true);
    assert.equal(writes.length, 1);
    assert.equal(new URL(writes[0].url).pathname.split('/')[1], 'second');
    assert.equal(writes[0].auth, `${mode === 'convex' ? 'Convex' : 'Bearer'} dev:fixture-second`);

    const fresh = editFields(other, { [key]: 'dev:fixture-for-second' });
    await saveDatabaseForm(other, fresh);
    assert.equal((await other.invoke('testCloud')).ok, true);
    assert.equal(writes[1].url, writes[0].url);
    assert.equal(writes[1].auth, `${mode === 'convex' ? 'Convex' : 'Bearer'} dev:fixture-for-second`);
  });
}

test('Studio protects typed drafts across stale polls and disconnects until cleared or replaced', async (t) => {
  const storage = browserStorage(t);
  const page = browserWindow(t);
  let result = { requestId: 'first', sequence: 1, output: 'first synthetic result' };
  let offline = false;
  let expired = false;
  const request = t.mock.method(globalThis, 'fetch', async (route) => {
    if (offline) throw new TypeError('Failed to fetch');
    if (expired && route === '/api/status') return Response.json({}, { status: 401 });
    return Response.json(route.startsWith('/api/results') ? { results: [result] } : {});
  });
  const bridge = createHubBridge();
  assertDraftUnload(page, false);
  const token = 's'.repeat(32);
  await bridge.connectBrowserToken(token);
  const refresh = () => bridge.invoke('refreshHistory');
  const draft = () => bridge.getSnapshot().preferences.draftText;
  await refresh();
  assert.equal(draft(), 'first synthetic result');
  assertDraftUnload(page, false);
  const callsBeforeEdit = request.mock.callCount();
  await bridge.invoke('updateDraft', { text: 'edited text' });
  assertDraftUnload(page, true);
  assert.equal(request.mock.callCount(), callsBeforeEdit);
  assert.deepEqual([...storage.keys()], ['typebridge.token']);

  offline = true;
  await refresh();
  assert.equal(draft(), 'edited text');
  assertDraftUnload(page, true);
  offline = false;
  await refresh();
  assert.equal(draft(), 'edited text');
  assertDraftUnload(page, true);

  expired = true;
  await refresh();
  assert.equal(bridge.isBrowserAuthenticated(), false);
  assert.equal(draft(), '');
  assertDraftUnload(page, true);
  await assert.rejects(bridge.connectBrowserToken(token), { message: 'קוד החיבור נדחה' });
  assert.equal(storage.size, 0);
  assert.equal(draft(), '');
  expired = false;
  await bridge.connectBrowserToken(token);
  await refresh();
  assert.equal(draft(), 'edited text');
  assertDraftUnload(page, true);

  await bridge.invoke('updateDraft', { text: '' });
  assertDraftUnload(page, false);
  assert.equal(draft(), '');
  await bridge.invoke('updateDraft', { text: 'another edit' });
  await bridge.invoke('updateDraft', { text: ' \n' });
  assertDraftUnload(page, false);
  await bridge.invoke('updateDraft', { text: 'discard this edit' });
  assertDraftUnload(page, true);
  await bridge.invoke('clearDraft');
  assertDraftUnload(page, false);
  await refresh();
  assert.equal(draft(), '');
  assertDraftUnload(page, false);

  await bridge.invoke('updateDraft', { text: 'edit before a new result' });
  assertDraftUnload(page, true);
  result = { requestId: 'second', sequence: 2, output: 'new synthetic result' };
  await refresh();
  assert.equal(draft(), 'new synthetic result');
  assertDraftUnload(page, false);
  result = { requestId: 'after-restart', sequence: 1, output: 'result after receiver restart' };
  await refresh();
  assert.equal(draft(), 'result after receiver restart');
  assertDraftUnload(page, false);
});

test('an edit before the initial results baseline survives a slow read and re-pairing', async t => {
  browserStorage(t);
  const page = browserWindow(t);
  let gate = Promise.withResolvers();
  let sequence = 1;
  t.mock.method(globalThis, 'fetch', async route => {
    if (!route.startsWith('/api/results')) return Response.json({});
    await gate.promise;
    return Response.json({ results: [{ sequence, output: `Receiver result ${sequence}` }] });
  });
  const bridge = createHubBridge();
  for (const token of ['a'.repeat(48), 'b'.repeat(48)]) {
    await bridge.connectBrowserToken(token);
    const poll = bridge.invoke('refreshHistory');
    await bridge.invoke('updateDraft', { text: 'My pending edit' });
    gate.resolve();
    await poll;
    await bridge.invoke('refreshHistory');
    assert.equal(bridge.getSnapshot().preferences.draftText, 'My pending edit');
    assertDraftUnload(page, true);
    sequence++;
    await bridge.invoke('refreshHistory');
    assert.equal(bridge.getSnapshot().preferences.draftText, `Receiver result ${sequence}`);
    assertDraftUnload(page, false);
    bridge.disconnectBrowser();
    gate = Promise.withResolvers();
  }
});

test('workspace data survives a transient poll but never a denial or a change of credential', async t => {
  browserStorage(t);
  const collections = ['notes', 'meetings', 'snippets', 'dictionary', 'presets'];
  let code = 200;
  let delayed;
  t.mock.method(globalThis, 'fetch', async route => {
    const name = route.split('/').at(-1);
    if (!collections.includes(name)) return Response.json({});
    const response = Response.json(code === 200 ? { items: [{ id: name, content: `Session A ${name}` }] } : {}, { status: code });
    if (delayed) await delayed.promise;
    return response;
  });
  const bridge = createHubBridge();
  const refresh = () => bridge.invoke('refreshHistory');
  function checkWorkspace(hasRows) {
    for (const name of collections) assert.deepEqual(bridge.getSnapshot()[name], hasRows ? [{ id: name, content: `Session A ${name}` }] : []);
  }
  await bridge.connectBrowserToken('a'.repeat(48));
  await refresh();
  checkWorkspace(true);
  code = 503;
  await refresh();
  checkWorkspace(true);
  code = 403;
  await refresh();
  checkWorkspace(false);
  code = 200;
  await refresh();
  checkWorkspace(true);
  const held = delayed = Promise.withResolvers();
  const oldPoll = refresh();
  delayed = null;
  code = 403;
  const connect = bridge.connectBrowserToken('b'.repeat(48));
  checkWorkspace(false);
  await connect;
  held.resolve();
  await oldPoll;
  await refresh();
  checkWorkspace(false);
  code = 200;
  await refresh();
  bridge.disconnectBrowser();
  checkWorkspace(false);
});

test('a draft loaded from History is absent from every snapshot when pairing another valid credential', async t => {
  browserStorage(t);
  const page = browserWindow(t);
  const owner = 'a'.repeat(32), device = 'b'.repeat(32);
  const saved = { id: 'synthetic-older', sequence: 1, output: 'Synthetic private history text' };
  const latest = { id: 'synthetic-latest', sequence: 2, output: 'Synthetic latest result' };
  let delayed;
  let expired = false;
  const denied = new Set();
  t.mock.method(globalThis, 'fetch', async (route, { headers }) => {
    const pairedDevice = headers.authorization === `Bearer ${device}`;
    assert.ok(pairedDevice || headers.authorization === `Bearer ${owner}`);
    if (route === '/api/status' && !pairedDevice && expired) return Response.json({}, { status: 401 });
    if (route === '/api/history' || route.startsWith('/api/results')) {
      if (pairedDevice) {
        denied.add(route);
        return Response.json({}, { status: 403 });
      }
      if (delayed) await delayed.promise;
      return Response.json(route === '/api/history' ? { history: [latest, saved] } : { results: [saved, latest] });
    }
    return Response.json({});
  });
  const bridge = createHubBridge();
  await bridge.connectBrowserToken(owner);
  await bridge.invoke('refreshHistory');
  const row = bridge.getSnapshot().history.find(item => item.id === saved.id);
  await bridge.invoke('updateDraft', { text: row.outputText });
  assert.equal(bridge.getSnapshot().preferences.draftText, saved.output);
  assertDraftUnload(page, true);

  const held = delayed = Promise.withResolvers();
  const oldPoll = bridge.invoke('refreshHistory');
  delayed = null;
  const snapshots = [];
  bridge.subscribe(snapshot => snapshots.push(snapshot));
  snapshots.length = 0; // Skip the owner's current snapshot delivered by subscribe.
  expired = true;
  await bridge.invoke('refreshHistory');
  assert.equal(bridge.isBrowserAuthenticated(), false);
  await bridge.connectBrowserToken(device);
  await bridge.invoke('refreshHistory');
  held.resolve();
  await oldPoll;
  assert.equal(bridge.isBrowserAuthenticated(), true);
  assert.deepEqual(denied, new Set(['/api/results?since=0', '/api/history']));
  assert.ok(snapshots.length > 0);
  for (const snapshot of snapshots) {
    assert.deepEqual(snapshot.history, []);
    assert.equal(snapshot.preferences.draftText, '');
  }
  assertDraftUnload(page, false);
});

test('completing a Studio deletion only resets an editor still on that note', async t => {
  const { bridge } = await workspaceFixture(t);
  for (const title of ['One', 'Two', 'Three']) await bridge.invoke('saveNote', { title, content: `Body ${title}` });
  const [one, two, three] = ['One', 'Two', 'Three'].map(title => bridge.getSnapshot().notes.find(n => n.title === title));
  let editor = noteEditor(one);
  const remove = id => deleteStudioNote(bridge, id, update => { editor = update(editor); });
  const deletingOne = remove(one.id);
  editor = { ...noteEditor(two), content: 'Unsaved edit of Two' };
  await deletingOne;
  assert.equal(editor.content, 'Unsaved edit of Two');
  assert.ok(!bridge.getSnapshot().notes.some(n => n.id === one.id));
  const deletingTwo = remove(two.id);
  editor = { ...noteEditor(), content: 'New unsaved note' };
  await deletingTwo;
  assert.equal(editor.content, 'New unsaved note');
  editor = noteEditor(three);
  await remove(three.id);
  assert.deepEqual(editor, noteEditor());
});

function syntheticWav() {
  return Buffer.from('524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000000', 'hex');
}

async function saveSyntheticRecording(token, requestId, wav = syntheticWav()) {
  const response = await fetch('/api/transcribe', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId, mimeType: 'audio/wav', audioBase64: wav.toString('base64'), source: 'desktop' }),
  });
  assert.equal(response.status, 200);
  return response.json();
}

test('Studio fetches the selected WAV and submits only one provider job for overlapping retries of that row', { timeout: 10000 }, async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const ids = ['fixture-wav-a', 'fixture-wav-b'];
  const processed = [];
  const { bridge, token, writes } = await workspaceFixture(t, async ({ requestId, deliverToDesktop }) => {
    assert.equal(deliverToDesktop, false);
    processed.push(requestId);
    if (processed.length > 2) {
      started.resolve();
      await finish.promise;
    }
    return { requestId, output: `Synthetic result ${processed.length}` };
  });
  const wav = syntheticWav();
  for (const [i, id] of ids.entries()) {
    wav.writeInt16LE(i + 1, 44);
    await saveSyntheticRecording(token, id, wav);
  }
  const page = await fetch('/');
  assert.match(page.headers.get('content-security-policy'), /(?:^|; )media-src 'self' blob:(?:;|$)/);
  for (const [i, id] of ids.entries()) {
    const audio = await bridge.invoke('playHistoryAudio', { id });
    assert.equal(audio.type, 'audio/wav');
    wav.writeInt16LE(i + 1, 44);
    assert.deepEqual(Buffer.from(await audio.arrayBuffer()), wav);
  }
  await assert.rejects(bridge.invoke('playHistoryAudio', { id: 'missing-wav' }), /RECORDING_NOT_FOUND/);
  const otherTab = createHubBridge();
  await otherTab.invoke('refreshHistory');
  const retry = b => b.invoke('retranscribeHistory', { id: ids[0] });
  const first = retry(bridge);
  try {
    await started.promise;
    assert.equal(bridge.getSnapshot().retryingHistoryId, ids[0]);
    await assert.rejects(retry(bridge), /HISTORY_RETRY_PENDING/);
    await assert.rejects(retry(otherTab), { status: 409, message: 'HISTORY_RETRY_PENDING' });
  } finally { finish.resolve(); }
  await first;
  assert.deepEqual(processed, [...ids, ids[0]]);
  assert.equal(bridge.getSnapshot().retryingHistoryId, '');
  for (const [i, id] of ids.entries()) {
    assert.equal(bridge.getSnapshot().history.find(row => row.id === id).outputText, `Synthetic result ${i === 0 ? 3 : 2}`);
  }
  const posts = fetch.mock.calls.filter(call => call.arguments[0] === '/api/history/retranscribe');
  assert.equal(posts.length, 2, 'the same tab should reject the second click before HTTP');
  for (const { arguments: [, options] } of posts) {
    assert.equal(options.headers.authorization, `Bearer ${token}`);
    assert.deepEqual(JSON.parse(options.body), { id: ids[0], syncToCloud: true });
  }
  const gets = fetch.mock.calls.filter(call => call.arguments[0].startsWith('/api/history/audio'));
  assert.deepEqual(gets.map(call => call.arguments[0]), [...ids, 'missing-wav'].map(id => `/api/history/audio?id=${id}`));
  assert.ok(gets.every(call => call.arguments[1].headers.authorization === `Bearer ${token}`));
  assert.deepEqual(writes, []);
});

test('a successful History retry respects the open sync switch and the saved receiver opt-out', async t => {
  const { bridge, token, sink, writes } = await workspaceFixture(t);
  const id = 'synthetic-sync-retry';
  await saveSyntheticRecording(token, id);
  await saveDatabaseForm(bridge, { mode: 'webhook', webhookUrl: `${sink}/history` });
  await bridge.invoke('updatePreferences', { cloudSyncEnabled: false });
  await bridge.invoke('refreshHistory');
  const state = bridge.getSnapshot();
  assert.equal(state.cloudStatus.configured, true);
  assert.equal(state.cloudStatus.autoSync, true);
  assert.equal(state.history.find(row => row.id === id).cloudSynced, false);
  const retry = () => bridge.invoke('retranscribeHistory', { id });
  assert.equal((await retry()).status, 'completed');
  const lastSubmit = () => JSON.parse(fetch.mock.calls.findLast(call => call.arguments[0] === '/api/history/retranscribe').arguments[1].body);
  assert.deepEqual(lastSubmit(), { id, syncToCloud: false });
  assert.deepEqual(writes, []);

  await saveDatabaseForm(bridge, {});
  await bridge.invoke('updatePreferences', { cloudSyncEnabled: true });
  assert.equal(bridge.getSnapshot().cloudStatus.autoSync, false);
  await retry();
  assert.deepEqual(lastSubmit(), { id, syncToCloud: true });
  assert.deepEqual(writes, []);

  await saveDatabaseForm(bridge, {});
  const shared = await retry();
  assert.deepEqual(writes.map(w => [w.url, w.body.text]), [[`${sink}/history`, shared.output]]);
});

test('a failed retry of the newest result leaves the newer typed draft and unload warning intact', async t => {
  const page = browserWindow(t);
  let failingId;
  const { bridge, token } = await workspaceFixture(t, async ({ requestId }) => {
    if (requestId === failingId) throw new Error('Synthetic provider failure');
    return { requestId, output: `Synthetic result for ${requestId}` };
  });
  const older = await saveSyntheticRecording(token, 'synthetic-older');
  const newest = await saveSyntheticRecording(token, 'synthetic-newest');
  await bridge.invoke('refreshHistory');
  assert.equal(bridge.getSnapshot().preferences.draftText, newest.output);
  const text = 'Synthetic typed draft after the newest recording';
  await bridge.invoke('updateDraft', { text });
  failingId = newest.id;
  await assert.rejects(bridge.invoke('retranscribeHistory', { id: newest.id }), { status: 502 });
  assert.equal(bridge.getSnapshot().history.find(row => row.id === newest.id).status, 'failed');
  const { results } = await fetch('/api/results?since=0', { headers: { authorization: `Bearer ${token}` } }).then(res => res.json());
  assert.deepEqual(results.map(row => row.id), [older.id]);
  await bridge.invoke('refreshHistory');
  assert.equal(bridge.getSnapshot().preferences.draftText, text);
  assertDraftUnload(page, true);

  failingId = undefined;
  const recovered = await bridge.invoke('retranscribeHistory', { id: newest.id });
  assert.equal(bridge.getSnapshot().preferences.draftText, recovered.output);
  assertDraftUnload(page, false);
});

test('Studio retry rejects provider errors and unconfirmed responses without leaving the row busy', async t => {
  browserStorage(t);
  let response = Response.json({ error: 'ALL_PROVIDERS_FAILED' }, { status: 502 });
  t.mock.method(globalThis, 'fetch', async route => route.endsWith('/retranscribe') ? response : Response.json({}));
  const bridge = createHubBridge();
  const retry = () => bridge.invoke('retranscribeHistory', { id: 'fixture-wav-a' });
  await assert.rejects(retry(), /UNAUTHORIZED/);
  await bridge.connectBrowserToken('s'.repeat(48));
  await assert.rejects(retry(), error => historyErrorMessage(error).includes('ספקי התמלול'));
  assert.equal(bridge.getSnapshot().retryingHistoryId, '');
  response = Response.json({ ok: true });
  await assert.rejects(retry(), /RETRY_NOT_CONFIRMED/);
  response = Response.json({ id: 'fixture-wav-b', status: 'completed' });
  await assert.rejects(retry(), /RETRY_NOT_CONFIRMED/);
  assert.equal(bridge.getSnapshot().retryingHistoryId, '');
  response = Response.json({ error: 'FORBIDDEN' }, { status: 403 });
  await assert.rejects(retry(), error => historyErrorMessage(error).includes('אין הרשאה'));
  assert.equal(bridge.isBrowserAuthenticated(), true);
  response = Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  await assert.rejects(retry(), /UNAUTHORIZED/);
  assert.equal(bridge.isBrowserAuthenticated(), false);
  assert.match(bridge.getSnapshot().browserGateMessage, /קוד החיבור/);
});

test('the row player releases stopped, ended and failed audio and ignores a superseded download', async t => {
  const blob = new Blob(['synthetic recording'], { type: 'audio/wav' });
  const created = t.mock.method(URL, 'createObjectURL', () => 'blob:synthetic');
  const revoked = t.mock.method(URL, 'revokeObjectURL', () => {});
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const audio = Object.assign(new EventTarget(), {
    play: t.mock.fn(async () => {}), pause: t.mock.fn(), load: t.mock.fn(),
    removeAttribute(key) { delete this[key]; },
  });
  const closed = t.mock.fn(), needsGesture = t.mock.fn();
  const mount = fetchBlob => attachHistoryAudio(audio, fetchBlob, closed, needsGesture);
  const pending = Promise.withResolvers();
  let signal;
  mount(s => { signal = s; return pending.promise; })();
  assert.equal(signal.aborted, true);
  pending.resolve(blob);
  await tick();
  assert.equal(created.mock.callCount(), 0);

  for (const exit of ['stop', 'ended', 'error', 'blocked']) {
    if (exit === 'blocked') audio.play.mock.mockImplementation(async () => { throw new DOMException('', 'NotAllowedError'); });
    const release = mount(async () => blob);
    await tick();
    assert.equal(audio.src, 'blob:synthetic');
    if (exit === 'ended' || exit === 'error') {
      audio.dispatchEvent(new Event(exit));
      assert.equal(audio.src, undefined);
    }
    release(); // Also called on unmount after ended or error.
    assert.equal(audio.src, undefined);
  }
  assert.equal(needsGesture.mock.callCount(), 1);
  assert.deepEqual(closed.mock.calls.map(c => c.arguments[0]?.message), [undefined, 'MEDIA_ERROR']);
  assert.equal(audio.play.mock.callCount(), 4);
  assert.equal(audio.pause.mock.callCount(), 4);
  assert.equal(audio.load.mock.callCount(), 4);
  assert.equal(revoked.mock.callCount(), created.mock.callCount());
});

test('Studio protects a history load and a changed rewrite, but a failed or unchanged rewrite stays clean', async (t) => {
  browserStorage(t);
  const page = browserWindow(t);
  const historyText = 'synthetic history text';
  const resultText = 'unmodified receiver result';
  let rewrite = Response.json({ error: 'REWRITE_FAILED' }, { status: 503 });
  t.mock.method(globalThis, 'fetch', async (route) => {
    if (route === '/api/history') return Response.json({ history: [{ id: 'saved', output: historyText }] });
    if (route.startsWith('/api/results')) return Response.json({ results: [{ id: 'incoming', sequence: 1, output: resultText }] });
    if (route === '/api/rewrite') return rewrite;
    return Response.json({});
  });
  const bridge = createHubBridge();
  await bridge.connectBrowserToken('s'.repeat(48));
  await bridge.invoke('refreshHistory');
  assertDraftUnload(page, false);

  const draft = () => bridge.getSnapshot().preferences.draftText;
  const polish = () => bridge.invoke('polishDraft', { text: draft() });
  await assert.rejects(polish(), /REWRITE_FAILED/);
  assert.equal(draft(), resultText);
  assertDraftUnload(page, false);
  rewrite = Response.json({ output: resultText });
  await polish();
  assertDraftUnload(page, false);

  rewrite = Response.json({ output: 'polished synthetic text' });
  await polish();
  assert.equal(draft(), 'polished synthetic text');
  assertDraftUnload(page, true);
  await bridge.invoke('clearDraft');
  assertDraftUnload(page, false);

  const [item] = bridge.getSnapshot().history;
  await bridge.invoke('updateDraft', { text: item.outputText });
  assert.equal(draft(), historyText);
  assertDraftUnload(page, true);
  rewrite = Response.json({ error: 'REWRITE_FAILED' }, { status: 503 });
  await assert.rejects(polish(), /REWRITE_FAILED/);
  assert.equal(draft(), historyText);
  assertDraftUnload(page, true);

  const pending = Promise.withResolvers();
  rewrite = pending.promise;
  const polishing = polish();
  await bridge.invoke('updateDraft', { text: 'Typed during rewrite' });
  pending.resolve(Response.json({ output: 'Result for the older draft' }));
  await polishing;
  assert.equal(draft(), 'Typed during rewrite');
  assertDraftUnload(page, true);
});

test('Studio distinguishes standalone Chromium, WebView2 and the Mac host using the native snapshot', async t => {
  browserStorage(t);
  const page = browserWindow(t);
  page.chrome = {};
  const browser = createHubBridge();
  assert.equal(browser.isWebView, false);
  assert.equal(browser.isWindowsHost(), false);
  const settings = [
    ['setFloatingBarMode', { mode: 'talking_only' }],
    ['setVoiceActivation', { enabled: false }],
    ['setStartAtLogin', { enabled: true }],
  ];
  for (const [action, payload] of settings) await assert.rejects(browser.invoke(action, payload), /[א-ת]/);

  for (const platform of ['macos', 'windows']) {
    const calls = [];
    const webview = page.chrome.webview = new EventTarget();
    const dispatch = data => webview.dispatchEvent(new MessageEvent('message', { data }));
    webview.postMessage = msg => {
      if (msg.type !== 'invoke') return;
      calls.push([msg.action, msg.payload]);
      dispatch({ type: 'response', requestId: msg.requestId, result: { ok: true } });
    };
    const bridge = createHubBridge();
    assert.equal(bridge.isWebView, true);
    assert.equal(bridge.isWindowsHost(), false, 'wait for the host instead of using the Windows default');
    const devices = [{ id: 'native-peer', detailLine: 'Native status', canSend: false, canRevoke: false }];
    dispatch({ type: 'snapshot', data: { platform, preferences: { cloudSyncEnabled: false }, cloudLink: { devices } } });
    assert.equal(bridge.isWindowsHost(), platform === 'windows');
    const [device] = bridge.getSnapshot().cloudLink.devices;
    assert.equal(device.canSend, false);
    assert.equal(device.canRevoke, false);
    const supported = [...(platform === 'windows' ? settings : settings.slice(0, 1)),
      ['playHistoryAudio', { id: 'fixture-wav-a' }], ['retranscribeHistory', { id: 'fixture-wav-b' }],
      ['revokeCloudDevice', { deviceId: 'native-peer' }]];
    for (const [action, payload] of supported) await bridge.invoke(action, { ...payload });
    assert.deepEqual(calls, supported);
  }
});

test('native Studio uses host draft actions and saves its own sync preference without sending display values', async (t) => {
  const page = browserWindow(t);
  const actions = [];
  const webview = new EventTarget();
  webview.postMessage = (message) => {
    if (message.type !== 'invoke') return;
    actions.push(message);
    webview.dispatchEvent(new MessageEvent('message', {
      data: { type: 'response', requestId: message.requestId, result: { ok: true } },
    }));
  };
  page.chrome = { webview };
  const bridge = createHubBridge();
  for (const action of ['updateDraft', 'polishDraft', 'clearDraft']) {
    assert.deepEqual(await bridge.invoke(action, { text: 'synthetic native text' }), { ok: true });
    assertDraftUnload(page, false);
  }
  assert.deepEqual(actions.map(m => m.action), ['updateDraft', 'polishDraft', 'clearDraft']);
  webview.dispatchEvent(new MessageEvent('message', { data: { type: 'snapshot', data: {
    preferences: { cloudSyncEnabled: false },
    cloudStatus: { mode: 'webhook', configured: true, autoSync: true, webhookUrl: 'opaque-native-location', webhookSecret: 'opaque-native-display' },
  } } }));
  await saveDatabaseForm(bridge, {});
  assert.equal(actions.at(-1).action, 'saveCloudConfig');
  assert.deepEqual(actions.at(-1).payload, { mode: 'webhook', autoSync: false });
  const count = actions.length;
  await assert.rejects(saveDatabaseForm(bridge, editFields(bridge, { webhookSecret: 'fixture-new' })), /Studio/);
  assert.equal(actions.length, count, 'a display mask alone cannot bind a credential');
  const expected = 'a'.repeat(64);
  const sendDestination = webhook => webview.dispatchEvent(new MessageEvent('message', { data: { type: 'snapshot', data: {
    cloudStatus: { mode: 'webhook', webhookUrl: 'opaque-native-location', destinationIds: { webhook } },
  } } }));
  sendDestination(expected);
  const edit = editFields(bridge, { webhookSecret: 'fixture-new' });
  sendDestination('b'.repeat(64));
  await saveDatabaseForm(bridge, edit);
  assert.deepEqual(actions.at(-1).payload, { mode: 'webhook', autoSync: false, webhookSecret: 'fixture-new', expectedDestination: expected });
});

test('a browser host copies a claimable invitation with the selected lifetime and reports clipboard denial', async (t) => {
  browserStorage(t);
  t.mock.method(os, 'hostname', () => 'Synthetic Studio');
  const cloudServer = createHttpServer();
  const cloudUrl = await listenLoopback(t, cloudServer);
  const noUpstream = () => { throw new Error('Unexpected upstream request'); };
  cloudServer.on('request', createCloudBackend({
    store: createMemoryCloudStore(), publicOrigin: cloudUrl, oauthRelayUrl: cloudUrl,
    keystoreSecret: 'synthetic-fixture-only', fetchImpl: noUpstream,
  }));
  const fetchHttp = globalThis.fetch;
  const listenPeer = token => listenLoopback(t, createServer({
    token, cloudUrl, providerEnv: {}, registry: { adapters: [], judge: null },
    cloud: createCloudSync({ env: {}, discoverParent: false, fetcher: noUpstream }),
    providerFetcher: (url, options) => {
      assert.equal(new URL(url).origin, cloudUrl);
      return fetchHttp(url, { ...options, redirect: 'error' });
    },
  }));
  const hostToken = 'h'.repeat(48), peerToken = 'p'.repeat(48);
  const host = await listenPeer(hostToken), peer = await listenPeer(peerToken);
  const request = t.mock.method(globalThis, 'fetch', (route, options) => {
    const url = new URL(route, host);
    assert.equal(url.origin, host);
    return fetchHttp(url, { ...options, redirect: 'error' });
  });
  const bridge = createHubBridge();
  for (const [action, payload] of [
    ['createPairingQr', { mode: 'private', ttl: '3h' }],
    ['createPairingQr', { mode: 'cloud', ttl: '24h' }],
  ]) {
    await assert.rejects(bridge.invoke(action, payload), /באפליקציית המחשב/);
  }
  assert.equal(request.mock.callCount(), 0);
  await bridge.connectBrowserToken(hostToken);
  await bridge.invoke('refreshDevices');
  assert.equal(bridge.getSnapshot().cloudLink.enabled, true);
  let copied;
  const clipboard = { async writeText(text) { copied = text; } };
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  t.after(() => original ? Object.defineProperty(navigator, 'clipboard', original) : delete navigator.clipboard);
  await bridge.invoke('copyPairingCode', { ttl: '24h' });
  assert.ok(copied?.startsWith('typebridge://pair?data='));
  const claim = await fetchHttp(`${peer}/api/cloud-link/pair/claim`, {
    method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${peerToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ code: copied }),
  });
  assert.equal(claim.status, 200);
  const { guestTarget } = await claim.json();
  assert.equal(guestTarget.active, true);
  assert.equal(guestTarget.ttlKind, '24h');
  clipboard.writeText = async () => { throw new Error('clipboard denied'); };
  await assert.rejects(bridge.invoke('copyPairingCode', { ttl: 'permanent' }), /ללוח/);
});

test('Studio browser sends a hosted-guest disconnect to the receiver and surfaces errors', async (t) => {
  browserStorage(t);
  const guest = { sessionId: 'synthetic-session' };
  const calls = [];
  const responses = [Response.json({ error: 'DISCONNECT_FAILED' }, { status: 503 }), Response.json({ ok: true })];
  t.mock.method(globalThis, 'fetch', async (route, options) => {
    calls.push([route, options.method, JSON.parse(options.body)]);
    return responses.shift();
  });
  const bridge = createHubBridge();
  await assert.rejects(bridge.invoke('disconnectGuest', guest), /DISCONNECT_FAILED/);
  assert.deepEqual(await bridge.invoke('disconnectGuest', guest), { ok: true });
  assert.deepEqual(calls, Array(2).fill(['/api/cloud-link/guest/disconnect', 'POST', guest]));
});

test('Studio browser derives owned peer actions and refreshes the roster after authenticated revoke', async t => {
  browserStorage(t);
  let devices = [
    { id: 'peer', kind: 'desktop', isSelf: false, online: true },
    { id: 'self', kind: 'desktop', isSelf: true, online: true },
    { id: 'offline', kind: 'phone', isSelf: false, online: false },
    { id: 'paused', kind: 'desktop', isSelf: false, online: true, paused: true },
    { id: 'restricted', isSelf: false, online: true, canSend: false, canRevoke: false },
    { id: '', isSelf: false, online: true },
  ];
  const route = '/api/cloud-link/devices/revoke';
  const token = 's'.repeat(48);
  let allowed = false;
  const request = t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/status') return Response.json({ account: { signedIn: true, isOwner: false }, cloudLink: { devices } });
    if (path !== route) return Response.json({});
    if (!allowed) return Response.json({ error: 'FORBIDDEN' }, { status: 403 });
    devices = devices.filter(dev => dev.id !== JSON.parse(options.body).deviceId);
    return Response.json({ ok: true });
  });
  const bridge = createHubBridge();
  const roster = () => bridge.getSnapshot().cloudLink.devices;
  const revoke = () => bridge.invoke('revokeCloudDevice', { deviceId: 'peer', ignored: true });
  await assert.rejects(revoke(), /UNAUTHORIZED/);
  await bridge.connectBrowserToken(token);
  await bridge.invoke('refreshDevices');
  assert.deepEqual(roster().map(d => [d.id, d.canSend, d.canRevoke, d.detailLine]), [
    ['peer', true, true, 'מחשב · מחובר כעת'],
    ['self', false, false, 'מחשב · המכשיר הזה'],
    ['offline', false, true, 'טלפון · לא מקוון'],
    ['paused', false, true, 'מחשב · לא מקוון'],
    ['restricted', false, false, 'מחשב · מחובר כעת'],
    ['', false, false, 'מחשב · מחובר כעת'],
  ]);

  await bridge.invoke('updatePreferences', { pasteTargetMode: 'device', pasteTargetDeviceId: 'peer', pasteTargetLabel: 'Peer' });
  await assert.rejects(revoke(), { status: 403, message: 'FORBIDDEN' });
  assert.equal(roster().some(d => d.id === 'peer'), true);
  assert.equal(bridge.getSnapshot().preferences.pasteTargetDeviceId, 'peer');
  allowed = true;
  assert.deepEqual(await revoke(), { ok: true });
  assert.equal(roster().some(d => d.id === 'peer'), false);
  const { pasteTargetMode, pasteTargetDeviceId, pasteTargetLabel } = bridge.getSnapshot().preferences;
  assert.deepEqual([pasteTargetMode, pasteTargetDeviceId, pasteTargetLabel], ['local', '', '']);
  const posts = request.mock.calls.filter(call => call.arguments[0] === route);
  assert.equal(posts.length, 2);
  for (const { arguments: [, options] } of posts) {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.authorization, `Bearer ${token}`);
    assert.equal(options.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), { deviceId: 'peer' });
  }
});

async function listenLoopback(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('Studio restores contrast before paint and serves its fonts under the receiver policy', async t => {
  const base = await listenLoopback(t, createServer({
    token: 's'.repeat(48), providerEnv: {}, registry: { adapters: [], judge: null },
    cloudUrl: '', cloud: createCloudSync({ env: {}, discoverParent: false }),
  }));
  const page = await fetch(base);
  const policy = page.headers.get('content-security-policy');
  assert.match(policy, /script-src 'self';/);
  const html = await page.text();
  assert.match(html, /<script src="\.\/theme.js"><\/script>[\s\S]*<link rel="stylesheet"/);
  const bootstrap = await fetch(new URL('./theme.js', base));
  assert.match(bootstrap.headers.get('content-type'), /javascript/);
  const source = await bootstrap.text();
  for (const saved of ['dark', 'light', null, 'blocked']) {
    const dataset = { theme: 'light' };
    runInNewContext(source, {
      document: { documentElement: { dataset } },
      localStorage: {
        getItem(key) {
          if (saved === 'blocked') throw new Error('Storage blocked');
          return key === 'typebridge.theme' ? saved : null;
        },
      },
    });
    assert.equal(dataset.theme, saved === 'dark' ? 'dark' : 'light');
  }
  const css = await (await fetch(new URL('./style.css', base))).text();
  const fonts = [...css.matchAll(/url\(["']?(\.\/[\w-]+\.woff2)["']?\)/g)];
  assert.ok(fonts.length > 0);
  for (const [, path] of fonts) {
    const font = await fetch(new URL(path, base));
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await font.arrayBuffer()).toString('ascii', 0, 4), 'wOF2');
  }
});

async function studioAuthFixture(t, { linkedCloud = false } = {}) {
  const flow = { relayAvailable: true, deviceStatus: 200, deviceUrl: '' };
  const userCode = 'TEST-ONLY';
  const privateCode = 'synthetic-server-only-device-code';
  const upstream = await listenLoopback(t, createHttpServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ oauth: { convex: flow.relayAvailable } }));
    } else if (req.method === 'POST' && req.url === '/oauth2/device_authorization') {
      res.writeHead(flow.deviceStatus, { 'content-type': 'application/json' }).end(JSON.stringify(flow.deviceStatus === 200 ? {
        device_code: privateCode,
        user_code: userCode,
        verification_uri_complete: flow.deviceUrl,
        expires_in: 600,
        interval: 600,
      } : { error: privateCode }));
    } else {
      res.writeHead(404).end();
    }
  }));
  flow.deviceUrl = `${upstream}/verify?code=${userCode}&next=%2Fsetup%3Fa%3D1#device`;
  const env = { TYPEBRIDGE_OAUTH_RELAY_URL: upstream, CONVEX_AUTH_ISSUER: upstream, CONVEX_PROVISION_HOST: upstream };
  const fetchHttp = globalThis.fetch;
  const upstreamFetch = (url, options) => {
    assert.equal(new URL(url).origin, upstream, 'auth adapter must stay on loopback');
    return fetchHttp(url, { ...options, redirect: 'error' });
  };
  const token = 's'.repeat(48);
  const receiver = await listenLoopback(t, createServer({
    token, cloudUrl: linkedCloud ? upstream : '', providerEnv: env, providerFetcher: upstreamFetch,
    cloud: createCloudSync({ env, fetcher: upstreamFetch, discoverParent: false }),
    registry: { adapters: [], judge: null },
  }));

  browserStorage(t, { pausePolling: false });
  const starts = [];
  // Resolve browser-relative URLs for Node; the receiver handles every request.
  t.mock.method(globalThis, 'fetch', async (route, options) => {
    const url = new URL(route, receiver);
    assert.equal(url.origin, receiver, 'Studio requests must stay on the receiver');
    const res = await fetchHttp(url, { ...options, redirect: 'error' });
    if (options?.method === 'POST' && /\/(google|convex)\/start$/.test(url.pathname)) {
      starts.push({ route: url.pathname, status: res.status, body: await res.clone().json() });
    }
    return res;
  });
  const tabs = [];
  const navigations = [];
  let popupsAllowed = true;
  globalThis.window = { open(url, target) {
    assert.equal(url, '');
    assert.equal(target, '_blank');
    if (!popupsAllowed) return null;
    const tab = {
      opener: globalThis.window,
      closed: false,
      close() { this.closed = true; },
      location: { replace(destination) {
        assert.equal(tab.opener, null, 'the auth page must not be able to access Studio');
        navigations.push(destination);
      } },
    };
    tabs.push(tab);
    return tab;
  } };
  t.after(() => { delete globalThis.window; });
  const consoleCalls = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, level, (...args) => { consoleCalls.push(args); });
  }
  t.after(() => assert.equal(consoleCalls.length, 0, 'auth must not log URLs, codes or raw responses'));
  const bridge = createHubBridge();
  t.after(() => bridge.disconnectBrowser());
  await bridge.connectBrowserToken(token);
  return { bridge, starts, tabs, navigations, upstream, receiver, env, flow, userCode, privateCode,
    blockPopups: () => { popupsAllowed = false; } };
}

test('Studio opens the exact Google and Convex OAuth URLs and the Convex device verification URL from the receiver', async (t) => {
  const { bridge, starts, tabs, navigations, upstream, receiver, flow, userCode, privateCode } = await studioAuthFixture(t);
  const googleStart = bridge.invoke('googleSignIn');
  assert.equal(tabs.length, 1, 'reserve the tab synchronously while the click is active');
  assert.equal(navigations.length, 0);
  assert.deepEqual(await googleStart, { ok: true });
  assert.deepEqual(await bridge.invoke('tapConvex'), { userCode: '' });

  for (const [index, provider] of ['google', 'convex'].entries()) {
    const { route, status, body } = starts[index];
    assert.equal(route, `/api/auth/${provider}/start`);
    assert.equal(status, 200);
    const start = provider === 'google' ? body : body.connect;
    if (provider === 'convex') assert.equal(start.mode, 'oauth');
    assert.equal(navigations[index], start.authUrl);
    const url = new URL(navigations[index]);
    assert.equal(url.origin, upstream);
    assert.equal(url.pathname, `/oauth/${provider}/start`);
    assert.equal(url.searchParams.get('port'), new URL(receiver).port);
    assert.equal(url.searchParams.get('state'), start.state);
    assert.match(url.searchParams.get('challenge'), /^[\w-]{43}$/);
  }

  flow.relayAvailable = false;
  assert.deepEqual(await bridge.invoke('tapConvex'), { userCode });
  assert.equal(starts[2].route, '/api/auth/convex/start');
  assert.equal(starts[2].status, 200);
  assert.equal(starts[2].body.connect.mode, 'device');
  assert.equal(starts[2].body.cloud.authState, 'pending_browser');
  assert.equal(navigations[2], flow.deviceUrl);
  assert.equal(tabs.length, 3);
  assert.ok(tabs.every((tab) => !tab.closed));
  assert.equal(bridge.getSnapshot().cloudStatus.authState, 'pending_browser');
  assert.equal(bridge.getSnapshot().cloudStatus.userCode, userCode);
  assert.equal(JSON.stringify([starts, bridge.getSnapshot()]).includes(privateCode), false);
});

test('Studio preserves the Cloud-linked Google callback URL and its full query', async (t) => {
  const { bridge, starts, navigations, upstream, receiver } = await studioAuthFixture(t, { linkedCloud: true });
  assert.deepEqual(await bridge.invoke('googleSignIn'), { ok: true });
  const [{ route, status, body }] = starts;
  assert.equal(route, '/api/auth/google/start');
  assert.equal(status, 200);
  assert.deepEqual(navigations, [body.authUrl]);
  const url = new URL(navigations[0]);
  assert.equal(url.origin, upstream);
  assert.equal(url.pathname, '/api/auth/google/start');
  assert.equal(url.searchParams.get('platform'), 'desktop');
  assert.equal(url.searchParams.get('loopbackPort'), new URL(receiver).port);
  assert.equal(url.searchParams.get('state'), body.state);
  assert.match(url.searchParams.get('challenge'), /^[\w-]{43}$/);
});

test('Studio auth failures close the reserved tab, never navigate and give bounded UI errors', async (t) => {
  const { bridge, starts, tabs, navigations, upstream, env, flow, blockPopups } = await studioAuthFixture(t);
  env.TYPEBRIDGE_OAUTH_RELAY_URL = 'invalid-synthetic-relay';
  await assert.rejects(bridge.invoke('googleSignIn'), { message: 'לא ניתן לפתוח את חלון ההתחברות של Google. נסו שוב.' });

  env.TYPEBRIDGE_OAUTH_RELAY_URL = upstream;
  flow.relayAvailable = false;
  flow.deviceStatus = 503;
  const convexError = { message: 'לא ניתן לפתוח את חלון האימות של Convex. נסו שוב.' };
  await assert.rejects(bridge.invoke('tapConvex'), convexError);
  flow.deviceStatus = 200;
  flow.deviceUrl = 'javascript:void(0)';
  await assert.rejects(bridge.invoke('tapConvex'), convexError);
  assert.deepEqual(starts.map(({ route, status }) => [route, status]), [
    ['/api/auth/google/start', 500], ['/api/auth/convex/start', 500], ['/api/auth/convex/start', 200],
  ]);
  assert.equal(tabs.length, 3);
  assert.ok(tabs.every((tab) => tab.closed));

  blockPopups();
  for (const action of ['googleSignIn', 'tapConvex']) {
    await assert.rejects(bridge.invoke(action), { message: 'אפשרו פתיחת חלונות קופצים ונסו שוב.' });
  }
  assert.equal(starts.length, 3, 'blocked tabs must not create pending auth flows');
  assert.deepEqual(navigations, []);
});
