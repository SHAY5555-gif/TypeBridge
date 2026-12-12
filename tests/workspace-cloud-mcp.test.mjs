import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server/index.mjs';
import { classifyAppStyle, createWorkspaceStore } from '../server/workspace.mjs';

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

function createMockConvexServer() {
  const rows = [];
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    calls.push({ url: req.url, body });

    if (body?.args?._access?.secret !== 'convex-test-secret' || body?.args?._access?.userId !== 'owner') {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', errorMessage: 'UNAUTHORIZED' }));
      return;
    }

    if (req.url === '/api/mutation' && body.path === 'transcripts:add') {
      const id = `conv-${rows.length + 1}`;
      rows.push({ _id: id, createdAt: Date.now(), ...body.args, _access: undefined });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'success', value: id }));
      return;
    }

    if (req.url === '/api/query' && body.path === 'transcripts:list') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'success', value: rows }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', errorMessage: 'UNKNOWN_PATH' }));
  });
  return { srv, rows, calls };
}

test('workspace store handles dictionary, snippets, presets, notes, meetings, and app style classification', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'typebridge-ws-'));
  try {
    const store = createWorkspaceStore({ dataDirectory: dir });
    assert.equal(classifyAppStyle('Slack', 'general'), 'chat');
    assert.equal(classifyAppStyle('OUTLOOK', 'Re: Hello'), 'email');
    assert.equal(classifyAppStyle('Code', 'main.js'), 'code');
    assert.equal(classifyAppStyle('WINWORD', 'Doc1'), 'document');

    store.upsertDictionaryItem({ term: 'קונקס', replacement: 'Convex' });
    store.upsertSnippet({ trigger: 'חתימה שלי', expansion: 'בברכה, שי' });
    const transformed = store.applyDictionaryAndSnippets('שלחתי קונקס. חתימה שלי');
    assert.equal(transformed, 'שלחתי Convex. בברכה, שי');

    const csvOut = store.exportDictionary();
    assert.match(csvOut, /קונקס/);
    const imp = store.importDictionary('term,replacement\nוויספר,Wispr\n"Type Bridge","TypeBridge"');
    assert.equal(imp.imported, 2);

    const learned = store.saveLearnedCorrections([
      { term: 'אוריאן', replacement: 'אוריין' },
      { term: 'קונקס', replacement: 'Connex' },
    ]);
    assert.equal(learned.length, 1);
    assert.equal(learned[0].replacement, 'אוריין');
    assert.equal(learned[0].autoLearned, true);
    assert.equal(store.listDictionary().find(item => item.term === 'קונקס').replacement, 'Convex');

    const preset = store.upsertPreset({ name: 'Slack Quick', prompt: 'Short Slack update', shortcut: 'Ctrl+1' });
    assert.ok(store.listPresets().some(p => p.id === preset.id));

    const note1 = store.upsertNote({ title: 'Idea 1', content: 'First version', pinned: true });
    const note2 = store.upsertNote({ id: note1.id, title: 'Idea 1', content: 'Second version', pinned: true });
    assert.equal(note2.versions.length, 1);
    assert.equal(store.listNotes({ query: 'Second' }).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('server v0.6.0 endpoints support transcribe snippets, command rewrite, screen lens, notes, meetings, Convex cloud sync, and MCP JSON-RPC', async t => {
  const token = 'c'.repeat(48);
  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-full-'));
  const mockConvex = createMockConvexServer();
  await new Promise(resolve => mockConvex.srv.listen(0, '127.0.0.1', resolve));
  const convexUrl = `http://127.0.0.1:${mockConvex.srv.address().port}`;

  const server = createServer({
    token,
    dataDirectory: dataDir,
    registry: {
      adapters: [
        {
          id: 'elevenlabs',
          label: 'ElevenLabs Scribe v3',
          model: 'scribe_v3',
          configured: true,
          async transcribe() { return 'שלום קונקס חתימה שלי'; },
        },
      ],
      judge: {
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        configured: true,
        async resolve({ candidates, mode, presetPrompt }) {
          const text = candidates?.[0]?.text || '';
          if (mode === 'command') {
            return { output: `[COMMAND:${presetPrompt || 'rewrite'}] ${text}`, uncertainties: [], corrections: [] };
          }
          return { output: text, uncertainties: [], corrections: [] };
        },
        async askScreen({ question, windowTitle, appName }) {
          return { title: windowTitle || appName || 'Screen', answer: `Answer for ${question} on ${appName}` };
        },
        async summarizeMeeting({ title, transcript }) {
          return {
            summary: `Summary for ${title}: ${transcript.slice(0, 40)}`,
            actionItems: ['Send release'],
            decisions: ['Ship v0.6.0'],
          };
        },
      },
    },
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    mockConvex.srv.closeAllConnections();
    mockConvex.srv.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const post = (route, body) => fetch(root + route, { method: 'POST', headers, body: JSON.stringify(body) });
  const get = route => fetch(root + route, { headers: { authorization: `Bearer ${token}` } });

  // 1. Status version check
  const statusRes = await get('/api/status').then(r => r.json());
  assert.equal(statusRes.version, '0.11.9');

  // 2. Configure Convex Cloud Sync pointing at local mock server
  const cfgRes = await post('/api/cloud/config', {
    convexUrl,
    accessToken: 'convex-test-secret',
    autoSync: false,
  }).then(r => r.json());
  assert.equal(cfgRes.cloud.configured, true);

  // 3. Dictionary & Snippet & Transcribe expansion + app context
  await post('/api/dictionary', { term: 'קונקס', replacement: 'Convex' });
  await post('/api/snippets', { trigger: 'חתימה שלי', expansion: 'תודה רבה' });

  const trRes = await post('/api/transcribe', {
    requestId: 'req-v06-test-1',
    audioBase64: makeDummyWavBase64(),
    mimeType: 'audio/wav',
    mode: 'dictation',
    language: 'he',
    providers: ['elevenlabs'],
    appContext: { appName: 'Code', windowTitle: 'README.md', selectedText: '' },
  }).then(r => r.json());
  assert.equal(trRes.output, 'שלום Convex תודה רבה');

  // 4. Selected-text voice command rewrite
  const cmdRes = await post('/api/rewrite', {
    requestId: 'req-cmd-test-1',
    text: 'Make this bullet list',
    mode: 'command',
    selectedText: 'First point second point',
  }).then(r => r.json());
  assert.match(cmdRes.output, /\[COMMAND:/);

  // 5. Screen Lens assistant
  const lensRes = await post('/api/lens', {
    requestId: 'lens-test-1',
    question: 'What is on screen?',
    appName: 'Chrome',
    windowTitle: 'Dashboard',
    screenText: 'Build passing',
  }).then(r => r.json());
  assert.equal(lensRes.answer, 'Answer for What is on screen? on Chrome');

  // 6. Notes & Meetings
  await post('/api/notes', { title: 'Sprint Note', content: 'Ship release', pinned: true, syncToCloud: true });
  const meetRes = await post('/api/meetings/summarize', {
    requestId: 'meet-test-1',
    title: 'Planning',
    transcript: 'We agreed to ship v0.6.0 today.',
    durationSec: 120,
  }).then(r => r.json());
  assert.match(meetRes.item.summary, /Summary for Planning/);
  assert.equal(meetRes.item.decisions[0], 'Ship v0.6.0');

  // 7. Manual Convex Cloud Sync & listing
  const syncRes = await post('/api/cloud/sync', {}).then(r => r.json());
  assert.ok(syncRes.synced >= 1);
  const cloudListRes = await get('/api/cloud/transcripts?limit=10').then(r => r.json());
  assert.ok(cloudListRes.items.some(row => row.text === 'שלום Convex תודה רבה'));

  // 8. Stats & MCP JSON-RPC
  const statsRes = await get('/api/stats').then(r => r.json());
  assert.ok(statsRes.stats.totalWords >= 3);

  const mcpInit = await post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).then(r => r.json());
  assert.equal(mcpInit.result.serverInfo.version, '0.8.1');
  const mcpTools = await post('/api/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }).then(r => r.json());
  assert.equal(mcpTools.result.tools.length, 7);
  const mcpCall = await post('/api/mcp', {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'typebridge_list_notes', arguments: {} },
  }).then(r => r.json());
  assert.match(mcpCall.result.content[0].text, /Sprint Note/);
});
