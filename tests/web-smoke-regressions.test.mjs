import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createHubBridge } from '../ui-src/bridge.js';

test('the static Cloud landing points to live health without advertising a version or readiness', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)[1];
  const text = body.replace(/<[^>]+>/g, ' ');

  assert.match(body, /<a\b[^>]*href="\/api\/health"/i);
  assert.doesNotMatch(text, /\bv?\d+\.\d+\.\d+\b|\bReady\b/i);
});

test('the local browser gate distinguishes too-short and rejected connection codes', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (route) => {
    assert.equal(route, '/api/status');
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  });
  const bridge = createHubBridge();

  await assert.rejects(bridge.connectBrowserToken('a'.repeat(31)), { message: 'קוד החיבור קצר מדי' });
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(bridge.connectBrowserToken('b'.repeat(32)), { message: 'קוד החיבור נדחה' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(bridge.isBrowserAuthenticated(), false);
});
