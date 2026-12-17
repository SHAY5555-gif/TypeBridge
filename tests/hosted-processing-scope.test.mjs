import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import http from 'node:http';

test('desktop processing pins hosted and local provider selection throughout the request', async t => {
  const previousPolicy = process.env.TYPEBRIDGE_POLICY_FILE;
  process.env.TYPEBRIDGE_POLICY_FILE = path.join(tmpdir(), randomUUID(), 'no-policy.json');
  t.after(() => {
    if (previousPolicy === undefined) delete process.env.TYPEBRIDGE_POLICY_FILE;
    else process.env.TYPEBRIDGE_POLICY_FILE = previousPolicy;
  });
  const { createServer } = await import('../server/index.mjs');
  const token = 'synthetic-desktop-bearer-'.repeat(2);
  let subject = 'first';
  let delay = null;
  const hostedWrites = [];
  const localJudgeWrites = [];
  let speechCalls = 0;
  const receiver = createServer({
    token, cloudUrl: 'https://scope.example.invalid',
    providerEnv: { TYPEBRIDGE_POLICY_FILE: 'unused-scope-test-policy.json' },
    providerFetcher: async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/google/complete') return Response.json({
        ok: true, token: 'fixture-device-' + subject,
        account: { signedIn: true, sub: subject, email: subject + '@example.invalid', isOwner: false },
      });
      if (path === '/api/status') return Response.json({ providers: [], judge: { configured: true } });
      if (['/api/cloud/devices', '/api/cloud/devices/key'].includes(path)) return Response.json({});
      if (path === '/api/rewrite') {
        hostedWrites.push(init.headers.authorization);
        return Response.json({ output: 'Synthetic hosted edit.' });
      }
      if (path === '/v1/speech-to-text') {
        speechCalls++;
        if (delay) {
          delay.started.resolve();
          await delay.release.promise;
        }
        return Response.json({ text: 'Synthetic local dictation.' });
      }
      if (path === '/v1/responses') {
        const body = JSON.parse(init.body);
        const name = body.text.format.name;
        localJudgeWrites.push([init.headers.authorization, name]);
        const results = {
          screen_lens_answer: { title: 'Sample', answer: 'Synthetic local answer.' },
          meeting_summary: { summary: 'Synthetic meeting.', actionItems: [], decisions: [] },
          dictation_result: { transcript: 'Synthetic local dictation.', output: 'Synthetic direct edit.', uncertainties: [], corrections: [] },
        };
        return Response.json({ status: 'completed', model: body.model, service_tier: body.service_tier,
          output: [{ content: [{ type: 'output_text', text: JSON.stringify(results[name]) }] }] });
      }
      throw new Error('Unexpected fixture route');
    },
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => receiver.close());
  const base = 'http://127.0.0.1:' + receiver.address().port;
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const post = (path, body) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
  async function signIn(id) {
    subject = id;
    const { state } = await (await post('/api/auth/google/start', {})).json();
    assert.equal((await fetch(base + '/api/auth/cloud/callback?state=' + state, { headers })).status, 200);
    assert.equal((await post('/api/providers/keys', { elevenlabs: 'fixture-speech-' + id })).status, 200);
    assert.equal((await post('/api/providers/hosted-processing', { enabled: true })).status, 200);
  }
  const audio = { audioBase64: 'AA==', mimeType: 'audio/wav', providers: ['elevenlabs'], mode: 'polish', language: 'en' };
  await signIn('first');
  const initial = await post('/api/transcribe', { ...audio, requestId: 'scope-unchanged' });
  assert.equal((await initial.json()).output, 'Synthetic hosted edit.');
  assert.deepEqual(hostedWrites, ['Bearer fixture-device-first']);

  for (const [route, next] of [['/api/transcribe', 'second'], ['/api/meetings/summarize', 'third']]) {
    delay = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    const pending = post(route, { ...audio, requestId: 'scope-switch-' + next });
    await delay.started.promise;
    await signIn(next);
    delay.release.resolve();
    const result = await pending;
    assert.equal(result.status, 200);
    const data = await result.json();
    assert.equal(route === '/api/transcribe' ? data.output : data.item.summary, 'Synthetic local dictation.');
    assert.deepEqual(hostedWrites, ['Bearer fixture-device-first']);
  }
  delay = null;
  const chosen = await post('/api/transcribe', { ...audio, requestId: 'scope-new-grant' });
  assert.equal((await chosen.json()).output, 'Synthetic hosted edit.');
  assert.deepEqual(hostedWrites, ['Bearer fixture-device-first', 'Bearer fixture-device-third']);

  async function useLocalJudge(id) {
    await signIn(id);
    assert.equal((await post('/api/providers/keys', { openai: 'fixture-judge-' + id })).status, 200);
  }

  await t.test('local dictation, meeting and Lens keep the original registry after ASR', async () => {
    await useLocalJudge('local0');
    const routes = [
      ['/api/transcribe', 'dictation_result', 'Synthetic direct edit.'],
      ['/api/meetings/summarize', 'meeting_summary', 'Synthetic meeting.'],
      ['/api/lens', 'screen_lens_answer', 'Synthetic local answer.'],
    ];
    for (const [index, [route, schema, expected]] of routes.entries()) {
      delay = null;
      const payload = { ...audio, requestId: 'local-stable-' + index };
      const stable = await post(route, payload);
      assert.equal(stable.status, 200);
      const result = await stable.json();
      assert.equal(result.output || result.item?.summary || result.answer, expected);
      assert.deepEqual(localJudgeWrites.at(-1), ['Bearer fixture-judge-local' + index, schema]);
      const writesBeforeSwitch = localJudgeWrites.length;
      delay = { started: Promise.withResolvers(), release: Promise.withResolvers() };
      const pending = post(route, { ...payload, requestId: 'local-switch-' + index });
      await delay.started.promise;
      await useLocalJudge('local' + (index + 1));
      delay.release.resolve();
      const switched = await pending;
      const data = await switched.json();
      assert.equal(switched.status, route === '/api/lens' ? 409 : 200);
      assert.equal(data.output || data.item?.summary || data.question, 'Synthetic local dictation.');
      if (route === '/api/lens') assert.equal(data.error, 'PROVIDER_SELECTION_CHANGED');
      assert.equal(localJudgeWrites.length, writesBeforeSwitch);
      assert.equal(hostedWrites.length, 2);
    }
  });

  await t.test('a selection change while receiving audio returns a retry before the first provider call', async () => {
    delay = null;
    const count = speechCalls;
    const received = Promise.withResolvers();
    receiver.once('request', () => received.resolve());
    const response = Promise.withResolvers();
    const req = http.request(base + '/api/transcribe', { method: 'POST', headers }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.once('end', () => response.resolve([res.statusCode, JSON.parse(body).error]));
    });
    req.on('error', response.reject);
    req.write('{');
    await received.promise;
    await useLocalJudge('local4');
    req.end(JSON.stringify({ ...audio, requestId: 'local-body-scope' }).slice(1));
    assert.deepEqual(await response.promise, [409, 'PROVIDER_SELECTION_CHANGED']);
    assert.equal(speechCalls, count);
  });
});

test('withdrawing and renewing a grant stops remaining upload, ASR retry and rewrite chunks', async t => {
  const { createCloudLink } = await import('../server/cloud-link.mjs');
  const scenarios = [
    { name: 'live ticket', route: '/api/speech/ticket', workers: 1,
      run: link => link.speechViaCloud('/api/speech/ticket', {}, link.captureHostedProcessingScope()) },
    { name: 'live review', route: '/api/speech/resolve', workers: 1,
      run: link => link.speechViaCloud('/api/speech/resolve', { mode: 'dictation' }, link.captureHostedProcessingScope()) },
    { name: 'large upload', route: '/api/transcribe/upload', workers: 1,
      run: link => link.transcribeViaCloud({ audio: Buffer.alloc(4 * 1024 * 1024), mimeType: 'audio/wav' }) },
    { name: 'inline retry', route: '/api/transcribe', workers: 1,
      run: link => link.transcribeViaCloud({ audio: Buffer.alloc(20), mimeType: 'audio/wav' }) },
    { name: 'rewrite chunks', route: '/api/rewrite', workers: 2,
      run: link => link.rewriteViaCloud({ text: 'Synthetic sentence. '.repeat(2200), requestId: 'fixture-chunks' }) },
  ];
  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const started = Promise.withResolvers();
      const release = Promise.withResolvers();
      const writes = [];
      const link = createCloudLink({
        cloudUrl: 'https://scope.example.invalid',
        fetcher: async (url, init) => {
          const route = new URL(url).pathname;
          if (route === '/api/auth/google/complete') return Response.json({
            ok: true, token: 'fixture-device', account: { signedIn: true, sub: 'fixture-sub' },
          });
          if (['/api/cloud/devices', '/api/cloud/devices/key', '/api/status'].includes(route)) return Response.json({});
          writes.push(route);
          assert.equal(route, scenario.route);
          assert.equal(init.redirect, 'error');
          if (writes.length === scenario.workers) started.resolve();
          await release.promise;
          if (route.startsWith('/api/speech/')) return Response.json({ accepted: true, token: 'single-use-fixture' });
          if (route === '/api/transcribe/upload') return Response.json({
            pathname: 'queued.wav', uploadUrl: 'https://scope-blob.example.invalid/queued.wav',
          });
          return Response.json({ error: 'PROVIDER_UNAVAILABLE' }, { status: 503 });
        },
      });
      const { state } = link.startGoogleSignIn({ loopbackPort: 19123 });
      await link.completeGoogleCallback({ state });
      assert.equal(link.setHostedProcessingAllowed(true).enabled, true);
      const pending = scenario.run(link);
      await started.promise;
      link.setHostedProcessingAllowed(false);
      link.setHostedProcessingAllowed(true);
      release.resolve();
      await assert.rejects(pending, err => err.code === 'HOSTED_PROCESSING_CONSENT_REQUIRED');
      assert.deepEqual(writes, Array(scenario.workers).fill(scenario.route));
    });
  }
});
