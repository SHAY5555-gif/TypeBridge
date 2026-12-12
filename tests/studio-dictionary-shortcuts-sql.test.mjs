import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { once } from 'node:events';
import { test } from 'node:test';
import { createServer } from '../server/index.mjs';
import { createCloudSync } from '../server/cloud.mjs';
import { SUPABASE_TRANSCRIPTS_SQL } from '../server/convex-template.mjs';
import { createHubBridge } from '../ui-src/bridge.js';

function replaceGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

async function connectReceiver(t) {
  const token = 'synthetic-csv-receiver'.repeat(2);
  const receiver = createServer({ token, registry: { adapters: [], judge: null }, providerEnv: {},
    cloud: createCloudSync({ env: {}, discoverParent: false }) });
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  t.after(() => { receiver.closeAllConnections(); receiver.close(); });
  const origin = `http://127.0.0.1:${receiver.address().port}`;
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (route, options) => fetchHttp(origin + route, options));
  t.mock.method(globalThis, 'setInterval', () => 0);
  replaceGlobal(t, 'sessionStorage', { getItem: () => null, setItem() {} });
  const bridge = createHubBridge();
  await bridge.connectBrowserToken(token);
  return bridge;
}

test('browser CSV controls round-trip a picked UTF-8 file through the owned dictionary endpoints', async t => {
  const bridge = await connectReceiver(t);
  const file = new File(['\uFEFFterm,replacement\r\nבדיקה,דוגמה\r\n'], 'synthetic.csv');
  assert.deepEqual(await bridge.invoke('importDictionaryCsv', { file }), { imported: 1 });
  assert.deepEqual(bridge.getSnapshot().dictionary.map(d => [d.term, d.replacement]), [['בדיקה', 'דוגמה']]);

  let download;
  const link = { click() { download = resolveObjectURL(this.href); }, remove() {} };
  replaceGlobal(t, 'document', { createElement: () => link, body: { appendChild() {} } });
  await bridge.invoke('exportDictionaryCsv');
  assert.equal(link.download, 'typebridge-dictionary.csv');
  assert.match(download.type, /text\/csv/);
  assert.match(await download.text(), /"בדיקה","דוגמה","imported",false/);
});

test('oversized CSV files and imports the receiver would truncate are rejected before upload', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected upload'));
  const bridge = createHubBridge();
  const large = { size: 1024 * 1024 + 1, text: () => assert.fail('oversized file was read') };
  await assert.rejects(bridge.invoke('importDictionaryCsv', { file: large }), /1 MiB/);
  const file = new File(['term,replacement\n' + 'sample,example\n'.repeat(300)], 'rows.csv');
  await assert.rejects(bridge.invoke('importDictionaryCsv', { file }), /300/);
  assert.equal(request.mock.callCount(), 0);
});

test('CSV actions reject denied and incomplete receiver responses', async t => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => response);
  const bridge = createHubBridge();
  const file = new File(['sample,example'], 'sample.csv');
  for (const action of ['importDictionaryCsv', 'exportDictionaryCsv']) {
    response = Response.json({ error: 'FORBIDDEN' }, { status: 403 });
    await assert.rejects(bridge.invoke(action, { file }), /FORBIDDEN/);
    response = Response.json({});
    await assert.rejects(bridge.invoke(action, { file }), /מהשרת/);
  }
});

test('SQL copy uses the receiver schema and propagates clipboard and missing-schema failures', async t => {
  const writes = [];
  const clipboard = { async writeText(text) { writes.push(text); } };
  replaceGlobal(t, 'navigator', { clipboard });
  await assert.rejects(createHubBridge().invoke('copySupabaseSql'), /מהשרת/);
  assert.deepEqual(writes, []);
  const bridge = await connectReceiver(t);
  await bridge.invoke('copySupabaseSql');
  assert.deepEqual(writes, [SUPABASE_TRANSCRIPTS_SQL]);
  clipboard.writeText = async () => { throw new Error('NotAllowedError'); };
  await assert.rejects(bridge.invoke('copySupabaseSql'), /לא ניתן להעתיק/);
});

test('browser rejects native wake and shortcut actions while still saving typed preset shortcuts', async t => {
  const bridge = await connectReceiver(t);
  for (const action of ['setVoiceActivation', 'saveVoicePhrases', 'resetVoicePhrases', 'resetShortcuts',
    'capturePresetShortcut', 'captureShortcut', 'cancelShortcutCapture', 'updateShortcutEnabled', 'updateShortcutBehavior']) {
    await assert.rejects(bridge.invoke(action), /אפליקציית המחשב/);
  }
  await assert.rejects(bridge.invoke('updatePreferences', { doubleTapCtrlToggle: true }), /אפליקציית המחשב/);
  assert.equal(bridge.getSnapshot().preferences.doubleTapCtrlToggle, false);
  const preset = { name: 'Synthetic shortcut', prompt: 'Use short sentences.', shortcut: 'Ctrl+Alt+9' };
  await bridge.invoke('addPreset', preset);
  assert.equal(bridge.getSnapshot().presets.find(p => p.name === preset.name)?.shortcut, preset.shortcut);
});

test('SQL uses the Windows native handler and the receiver schema on the Mac WebView', async t => {
  const calls = [];
  const writes = [];
  const webview = new EventTarget();
  const dispatch = data => webview.dispatchEvent(new MessageEvent('message', { data }));
  webview.postMessage = msg => {
    if (msg.type !== 'invoke') return;
    calls.push(msg.action);
    dispatch({ type: 'response', requestId: msg.requestId, result: { ok: true } });
  };
  replaceGlobal(t, 'window', { chrome: { webview } });
  replaceGlobal(t, 'navigator', { clipboard: { writeText: async text => writes.push(text) } });
  const bridge = createHubBridge();
  dispatch({ type: 'snapshot', data: { platform: 'windows' } });
  await bridge.invoke('copySupabaseSql');
  dispatch({ type: 'snapshot', data: { platform: 'macos', cloudStatus: { supabaseSql: SUPABASE_TRANSCRIPTS_SQL } } });
  await bridge.invoke('copySupabaseSql');
  assert.deepEqual(calls, ['copySupabaseSql']);
  assert.deepEqual(writes, [SUPABASE_TRANSCRIPTS_SQL]);
});
