import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.mjs';
import { mcpSignature } from '../server/mcp.mjs';

const entry = fileURLToPath(new URL('../server/mcp.mjs', import.meta.url));

test('MCP signatures bind the message and both local connection ports by direction', () => {
  const sign = (purpose, server, client, message) => mcpSignature('fixture key', purpose, 'fixture challenge', server, client, message);
  const msg = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const signature = sign('request', 12345, 54321, msg);
  assert.equal(signature, sign('request', 12345, 54321, msg));
  assert.notEqual(signature, sign('request', 12346, 54321, msg));
  assert.notEqual(signature, sign('request', 12345, 54322, msg));
  assert.notEqual(signature, sign('response', 12345, 54321, msg));
  assert.notEqual(signature, sign('request', 12345, 54321, { ...msg, id: 2 }));
});

async function launch(t, dataDir, port, executable = entry) {
  const env = { TYPEBRIDGE_DATA: dataDir };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  if (port !== undefined) env.TYPEBRIDGE_MCP_PORT = String(port);
  const child = spawn(process.execPath, [executable], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const closed = once(child, 'close');
  t.after(async () => { child.stdin.end(); await closed; });
  let id = 0;
  return async (name, args = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'typebridge_' + name, arguments: args } }) + '\n');
    const line = await lines.next();
    assert.equal(line.done, false);
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    return reply.error || JSON.parse(reply.result.content[0].text);
  };
}

test('desktop stdio shares authenticated receiver history and notes, while standalone reads disk history', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'tb-mcp-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const token = randomBytes(24).toString('hex');
  const tokenPath = path.join(dataDir, 'pairing-token');
  await writeFile(tokenPath, token, { mode: 0o600 });
  const historyFile = path.join(dataDir, 'desktop-history.json');
  await writeFile(historyFile, JSON.stringify([
    { requestId: 's1', output: 'Synthetic marker', createdAt: '2026-11-28T00:00:00Z',
      appContext: { appName: 'Fixture editor', selectedText: 'synthetic selection', surroundingText: 'synthetic context' },
      audioFile: 'synthetic-private-path' },
    { requestId: 's2', output: 'Older fixture', createdAt: '2026-11-27T00:00:00Z' },
  ]));
  const cloudWrites = [];
  let autoSync = false;
  const cloud = {
    isConfigured: () => true,
    getStatus: () => ({ configured: true, autoSync, syncedCount: cloudWrites.length, webhookUrl: 'https://sync.invalid/private-fixture' }),
    pushTranscript: async row => { cloudWrites.push(row); return { id: 'fixture-cloud-note' }; },
    listTranscripts: async () => [{ text: 'Cloud fixture', privateMetadata: 'unrequested content' }],
  };
  const server = createServer({ token, dataDirectory: dataDir, providerEnv: {}, cloud, cloudUrl: '' });
  const verifiedSockets = new WeakSet();
  let authorizedRpcCount = 0;
  server.on('request', req => {
    if (req.url.startsWith('/api/mcp/identity?')) {
      assert.equal(req.headers.authorization, undefined);
      verifiedSockets.add(req.socket);
    } else if (req.url === '/api/mcp') {
      assert.ok(verifiedSockets.has(req.socket));
      assert.equal(req.headers.authorization, undefined);
      assert.match(req.headers['x-typebridge-mcp-signature'], /^[0-9a-f]{64}$/);
      authorizedRpcCount++;
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const port = server.address().port;
  const desktop = await launch(t, dataDir, port);
  // Run the legacy installation beside a clean project root: it discovers .env files beside server/.
  const isolatedServer = path.join(dataDir, 'fixture-install', 'server');
  await mkdir(isolatedServer, { recursive: true });
  for (const name of await readdir(path.dirname(entry))) {
    if (name.endsWith('.mjs')) await copyFile(path.join(path.dirname(entry), name), path.join(isolatedServer, name));
  }
  const standalone = await launch(t, dataDir, undefined, path.join(isolatedServer, 'mcp.mjs'));
  for (const client of [desktop, standalone]) {
    const first = (await client('list_history', { limit: 1 })).items[0];
    assert.equal(first.requestId, 's1');
    assert.deepEqual(first.appContext, { appName: 'Fixture editor' });
    assert.equal(first.audioFile, undefined);
    const { localMatches } = await client('search_transcripts', { query: 'marker', includeCloud: false });
    assert.deepEqual(localMatches, [first]);
  }
  assert.equal((await desktop('search_transcripts', { query: 'missing', includeCloud: false })).localMatches.length, 0);
  assert.deepEqual((await desktop('search_transcripts', { query: 'cloud' })).cloudMatches, [{ text: 'Cloud fixture' }]);
  assert.deepEqual((await desktop('get_stats')).cloud, { configured: true, syncedCount: 0 });
  const { note } = await desktop('create_note', { title: 'MCP fixture', content: 'Synthetic note' });
  const result = await fetch(`http://127.0.0.1:${port}/api/notes`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(result.status, 200);
  assert.ok((await result.json()).items.some(row => row.id === note.id));
  assert.equal(cloudWrites.length, 0);
  autoSync = true;
  for (const key of ['CloudSyncEnabled', 'cloudSyncEnabled']) {
    await writeFile(path.join(dataDir, 'desktop-preferences.json'), JSON.stringify({ [key]: false }));
    await desktop('create_note', { title: 'Private fixture', content: 'Synthetic note' });
    assert.equal(cloudWrites.length, 0);
  }
  await writeFile(path.join(dataDir, 'desktop-preferences.json'), JSON.stringify({ cloudSyncEnabled: true }));
  await desktop('create_note', { title: 'Synced fixture', content: 'Synthetic note' });
  assert.deepEqual(cloudWrites.map(row => row.text), ['Synced fixture\nSynthetic note']);
  const countBeforeMismatch = authorizedRpcCount;
  await writeFile(tokenPath, 'incorrect-test-token');
  assert.equal((await desktop('list_history')).code, -32000);
  assert.equal(authorizedRpcCount, countBeforeMismatch);
  const invalid = await launch(t, dataDir, 'bad-port');
  assert.equal((await invalid('list_history')).code, -32000);
});
