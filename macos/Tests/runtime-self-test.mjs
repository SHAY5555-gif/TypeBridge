// Run against an already built native binary. Use port 0 for an unused loopback port.
// node macos/Tests/runtime-self-test.mjs <TypeBridge binary> [port] [normal report directory]
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [binaryPath, portArg = '0', normalOutputPath, mode] = process.argv.slice(2);
const preview = mode === '--expect-preview';
assert.ok(!mode || preview, 'Unknown self-test mode');
const requestedPort = Number(portArg);
assert.ok(process.platform === 'darwin' && binaryPath && Number.isInteger(requestedPort)
  && requestedPort >= 0 && requestedPort <= 65535,
  'Use a built macOS binary and an unused loopback port (0 to auto-select).');
const binary = resolve(binaryPath);
const root = fileURLToPath(new URL('../../', import.meta.url));

async function checkLoopbackPort(port) {
  const listener = createServer();
  await new Promise((ready, reject) => {
    listener.once('error', reject);
    listener.listen({ host: '127.0.0.1', port, exclusive: true }, ready);
  });
  const boundPort = listener.address().port;
  await new Promise((done, reject) => listener.close(error => error ? reject(error) : done()));
  return boundPort;
}

async function runSelfTest(executable, testRoot, output, port, extraEnv = {}) {
  const args = ['--root', testRoot, '--self-test', output, '--port', String(port)];
  if (preview) args.push('--expect-preview');
  const child = spawn(executable, args, {
    cwd: scratch, stdio: ['ignore', 'inherit', 'pipe'],
    env: {
      PATH: '/usr/bin:/bin', HOME: scratch, TMPDIR: scratch,
      TYPEBRIDGE_DISABLE_CLOUD: '1', TYPEBRIDGE_REMOTE: '0',
      TYPEBRIDGE_CLOUD_URL: 'http://127.0.0.1:1',
      TYPEBRIDGE_TOKEN: 'inherited-fixture-token', NODE_OPTIONS: '--no-warnings', OPENAI_API_KEY: 'unused-test-sentinel',
      ...extraEnv,
    },
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  let timeoutError;
  const watchdog = setTimeout(() => {
    if (!child.kill('SIGSTOP')) return;
    timeoutError = 'Native self-test exceeded its 30 second outer deadline';
    // Foundation can launch Node in a separate process group. Keep the native
    // parent alive while targeting its direct child, then stop the parent too.
    try {
      const stop = spawnSync('/usr/bin/pkill', ['-KILL', '-P', String(child.pid)], {
        env: {}, stdio: 'ignore', timeout: 2_000, killSignal: 'SIGKILL',
      });
      if (stop.status !== 0 && stop.status !== 1) timeoutError += '; could not stop its runtime child';
    } finally {
      child.kill('SIGKILL');
    }
  }, 30_000);
  try {
    const [status, signal] = await once(child, 'exit');
    assert.ok(!timeoutError, timeoutError);
    assert.equal(signal, null, 'Self-test should report an exit code');
    return { status, stderr };
  } finally {
    clearTimeout(watchdog);
    child.stderr.destroy();
  }
}

async function reportIn(output) {
  return JSON.parse(await readFile(join(output, 'macos-selftest.json'), 'utf8'));
}

async function checkRealRuntime(port) {
  const runtimeRoot = join(scratch, 'runtime-root');
  await mkdir(join(runtimeRoot, 'runtime'), { recursive: true });
  await symlink(process.execPath, join(runtimeRoot, 'runtime', 'node'));
  await cp(join(root, 'server'), join(runtimeRoot, 'server'), { recursive: true });
  await cp(join(root, 'package.json'), join(runtimeRoot, 'package.json'));
  const normal = normalOutputPath ? resolve(normalOutputPath) : join(scratch, 'normal');
  const run = await runSelfTest(binary, runtimeRoot, normal, port);
  assert.equal(run.status, 0, `Real Node status should complete. ${run.stderr.trim()}`);
  assert.deepEqual(await reportIn(normal), { passed: true, failures: [] });
  await checkLoopbackPort(port);
  console.log('Real runtime: status passed and loopback port was released.');
}

async function checkPathOnlyRuntime(port) {
  const fixture = join(scratch, 'fixture');
  await mkdir(join(fixture, 'server'), { recursive: true });
  // Neither the runtime root nor the bare executable has a bundled Node.
  const bareBinary = join(fixture, 'TypeBridge');
  await copyFile(binary, bareBinary);
  await symlink(process.execPath, join(fixture, 'fixture-node'));
  await writeFile(join(fixture, 'node'), '#!/bin/sh\nexport PATH_NODE_FIXTURE=1\nexec ./fixture-node "$@"\n', { mode: 0o700 });
  await writeFile(join(fixture, 'package.json'), '{"version":"0.0.0"}');
  await writeFile(join(fixture, 'server', 'index.mjs'), `
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
const env = process.env;
assert.equal(env.PATH_NODE_FIXTURE, '1');
assert.ok(!env.PATH.split(':').includes(process.cwd()));
assert.equal(env.HOME, env.TYPEBRIDGE_DATA);
assert.equal(env.TMPDIR, env.TYPEBRIDGE_DATA);
assert.equal(env.TYPEBRIDGE_HOST, '127.0.0.1');
assert.equal(env.TYPEBRIDGE_DISABLE_CLOUD, '1');
assert.equal(env.TYPEBRIDGE_REMOTE, '0');
assert.equal(env.TYPEBRIDGE_CLOUD_URL, undefined);
assert.equal(env.NODE_OPTIONS, undefined);
assert.equal(env.OPENAI_API_KEY, undefined);
assert.ok(env.TYPEBRIDGE_TOKEN?.length >= 32);
process.on('SIGTERM', () => writeFileSync('received-term', 'true'));
createServer((request, response) => {
  assert.equal(request.method, 'GET');
  assert.equal(request.url, '/api/status');
  assert.equal(request.headers.authorization, 'Bearer ' + env.TYPEBRIDGE_TOKEN);
  writeFileSync('received-status', env.TYPEBRIDGE_DATA);
  const timer = setTimeout(() => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    version: '0.0.0', cloudLink: { enabled: false }, judge: { configured: false }, providers: [{ configured: false }],
  })), 30_000);
  response.on('close', () => clearTimeout(timer));
}).listen(Number(env.TYPEBRIDGE_PORT), env.TYPEBRIDGE_HOST);
`);

  const slow = join(scratch, 'slow');
  const started = performance.now();
  const run = await runSelfTest(bareBinary, fixture, slow, port, {
    PATH: fixture, TYPEBRIDGE_DISABLE_CLOUD: '0', TYPEBRIDGE_REMOTE: '1',
  });
  assert.equal(run.status, 1, 'A response after the deadline must fail');
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= 19_000 && elapsed < 30_000, 'Self-test should hit its deadline and stop before the delayed response');
  assert.deepEqual(await reportIn(slow), { passed: false, failures: ['Timed out waiting for local /api/status'] });
  assert.deepEqual(await readdir(slow), ['macos-selftest.json']);
  const dataDir = await readFile(join(fixture, 'received-status'), 'utf8');
  assert.equal(dirname(dataDir), scratch);
  await assert.rejects(stat(dataDir), { code: 'ENOENT' });
  assert.equal(await readFile(join(fixture, 'received-term'), 'utf8'), 'true');
  await checkLoopbackPort(port);
  console.log(`PATH-only runtime: timeout failed as expected and the child released the port (${Math.round(elapsed)} ms).`);
}

const scratch = preview
  ? await mkdtemp(join(resolve(normalOutputPath), 'profile-check-'))
  : await mkdtemp(join(await realpath(tmpdir()), 'typebridge-mac-runtime-'));
if (preview) {
  // The separate app must ignore --root and self-test its own bundled runtime.
  const port = await checkLoopbackPort(requestedPort);
  const report = join(scratch, 'proof');
  const run = await runSelfTest(binary, join(scratch, 'missing-runtime'), report, port);
  assert.equal(run.status, 0, 'The packaged Preview failed its isolation check');
  assert.deepEqual(await reportIn(report), { passed: true, failures: [] });
  await checkLoopbackPort(port);
  let contacted = false;
  const busy = createServer(socket => { contacted = true; socket.destroy(); });
  await new Promise((ready, reject) => {
    busy.once('error', reject);
    busy.listen({ host: '127.0.0.1', port: 0, exclusive: true }, ready);
  });
  try {
    const conflict = await runSelfTest(binary, scratch, join(scratch, 'busy'), busy.address().port);
    assert.equal(conflict.status, 1, 'Preview must refuse a busy port');
    assert.equal(contacted, false, 'Preview contacted another process');
  } finally {
    await new Promise(done => busy.close(done));
  }
  console.log('Preview identity, defaults, port ownership and bundled runtime passed.');
} else {
  try {
    const port = await checkLoopbackPort(requestedPort);
    await checkRealRuntime(port);
    await checkPathOnlyRuntime(port);
    assert.deepEqual((await readdir(scratch)).filter(name => name.startsWith('typebridge-runtime-')), []);
  } finally {
    await rm(scratch, { recursive: true });
  }
}
