import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { fileURLToPath } from 'node:url';

test('review computer separates reading and publishing and serves only sealed state', async t => {
  const read = randomBytes(32).toString('base64url');
  const write = randomBytes(32).toString('base64url');
  const digest = value => createHash('sha256').update(value).digest('hex');
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../qa/review-computer/worker.mjs', import.meta.url))],
    bundle: true, write: false, format: 'esm', loader: { '.html': 'text' }
  });
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: '2026-11-01', port: 0,
    bindings: { READ_DIGEST: digest(read), WRITE_DIGEST: digest(write) },
    durableObjects: { REVIEW_COMPUTER: { className: 'ReviewComputer', useSQLite: true } }
  }));
  t.after(() => mf.dispose());
  const url = new URL('/state', await mf.ready);
  const call = (method, token, body) => fetch(url, { method, body, headers: { authorization: 'Bearer '+token } });
  const blob = randomBytes(12).toString('base64url')+'.'+randomBytes(64).toString('base64url');
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await call('GET', write)).status, 401);
  assert.equal((await call('GET', read)).status, 503);
  assert.equal((await call('PUT', read, blob)).status, 401);
  assert.equal((await call('PUT', write, 'an invalid plaintext document')).status, 400);
  const coldReaders = [call('GET', read), call('GET', read)];
  const firstResponse = Promise.race(coldReaders);
  const answeredEarly = await Promise.race([firstResponse.then(() => true), delay(150, false)]);
  assert.equal(answeredEarly, false, 'A cold reader should wait for the next heartbeat');
  assert.equal((await call('PUT', write, blob)).status, 204);
  for (const res of await Promise.all(coldReaders)) {
    assert.equal(res.status, 200);
    assert.equal(await res.text(), blob);
  }
  const res = await call('GET', read);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(await res.text(), blob);
  assert.equal((await fetch(new URL('/other',url))).status, 404);
  const page = await fetch(new URL('/',url));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Review computer access code/);
});
