import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = new URL('../server/index.mjs', import.meta.url);
const token = 'test'.repeat(12);
const host = '127.0.0.1';

function isolatedEnv(t) {
  const scratch = mkdtempSync(join(tmpdir(), 'typebridge-entry-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  return {
    scratch,
    env: {
      TYPEBRIDGE_DATA: join(scratch, 'data'), TYPEBRIDGE_TOKEN: token,
      TYPEBRIDGE_DISABLE_CLOUD: '1', TYPEBRIDGE_REMOTE: '0', TYPEBRIDGE_HOST: host, TYPEBRIDGE_PORT: '0',
    },
  };
}

test('server CLI serves status from both its normal path and a directory alias', async t => {
  const { scratch, env } = isolatedEnv(t);
  const alias = join(scratch, 'server-alias');
  const script = fileURLToPath(entry);
  symlinkSync(dirname(script), alias, process.platform === 'win32' ? 'junction' : 'dir');

  for (const [label, filename] of [['normal path', script], ['directory alias', join(alias, 'index.mjs')]]) {
    const reservation = createServer().listen(0, host);
    await once(reservation, 'listening');
    const port = reservation.address().port;
    const released = once(reservation, 'close');
    reservation.close();
    await released;

    const child = spawn(process.execPath, [filename], { env: { ...env, TYPEBRIDGE_PORT: String(port) }, timeout: 10_000 });
    const closed = once(child, 'close');
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    try {
      const url = `http://${host}:${port}`;
      let started = false;
      for await (const line of createInterface({ input: child.stdout })) {
        if (line === `TypeBridge listening at ${url}`) {
          started = true;
          break;
        }
      }
      assert.ok(started, `${label}: server exited before listening. ${stderr}`);
      const response = await fetch(`${url}/api/status`, {
        headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5_000),
      });
      assert.equal(response.status, 200, label);
      assert.equal((await response.json()).cloudLink.enabled, false, label);
    } finally {
      child.kill();
      await closed;
    }
  }
});

test('importing the server as a module does not start it or create runtime data', t => {
  const { env } = isolatedEnv(t);
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createServer } from ${JSON.stringify(entry.href)};
    assert.equal(typeof createServer, 'function');
  `], { env, encoding: 'utf8', timeout: 5_000 });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, '');
  assert.equal(existsSync(env.TYPEBRIDGE_DATA), false);
});
