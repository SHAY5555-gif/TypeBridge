import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDesktopBridge } from '../server/desktop.mjs';
import { createServer } from '../server/index.mjs';
import { ProviderError } from '../server/providers.mjs';

test('pause prevents new deliveries and revocation cancels queued device text', () => {
  const desktop = createDesktopBridge();
  const receiver = { clientId: 'desktop-one', name: 'HOME' };
  desktop.poll(receiver);
  desktop.enqueue({ requestId: 'recording-revoked', output: 'must not appear' }, receiver.clientId, 'phone-one');
  desktop.cancelOwner('phone-one');
  assert.equal(desktop.poll(receiver).jobs.length, 0);
  assert.equal(desktop.delivery('recording-revoked').reason, 'DEVICE_REVOKED');
  desktop.enqueue({ requestId: 'recording-paused', output: 'do not replay after resume' }, receiver.clientId);
  desktop.poll({ ...receiver, paused: true });
  assert.equal(desktop.status().connected, false);
  assert.throws(() => desktop.requireConnected(receiver.clientId), /DESKTOP_NOT_CONNECTED/);
  assert.throws(() => desktop.poll({ clientId: 'other-desktop', name: 'Other' }), /DESKTOP_ALREADY_CONNECTED/);
  assert.equal(desktop.poll(receiver).jobs.length, 0);
  assert.equal(desktop.delivery('recording-paused').reason, 'RECEIVER_PAUSED');
});

test('desktop presence expires and prevents routing to the wrong computer', () => {
  let time = 100;
  const desktop = createDesktopBridge({ now: () => time });
  assert.equal(desktop.status().connected, false);
  desktop.poll({ clientId: 'desktop-one', name: 'HOME' });
  assert.equal(desktop.requireConnected('desktop-one'), 'desktop-one');
  assert.throws(() => desktop.requireConnected('desktop-two'), /DESKTOP_NOT_CONNECTED/);
  time += 8001;
  assert.equal(desktop.status().connected, false);
});

test('uncertain or unprocessed output cannot be automatically inserted', () => {
  const desktop = createDesktopBridge();
  desktop.poll({ clientId: 'desktop-one', name: 'HOME' });
  desktop.enqueue({ requestId: 'recording-one', output: 'unclear', needsReview: true }, 'desktop-one');
  desktop.enqueue({ requestId: 'recording-two', output: 'source', transformed: false }, 'desktop-one');
  assert.equal(desktop.poll({ clientId: 'desktop-one', name: 'HOME' }).jobs.length, 0);
  assert.equal(desktop.delivery('recording-one').state, 'review_required');
});

test('delivery is offered until acknowledged and is never offered after insertion', () => {
  const desktop = createDesktopBridge();
  const receiver = { clientId: 'desktop-one', name: 'HOME' };
  desktop.poll(receiver);
  desktop.enqueue({ requestId: 'recording-one', output: 'hello' }, receiver.clientId);
  assert.equal(desktop.poll(receiver).jobs[0].text, 'hello');
  assert.equal(desktop.poll(receiver).jobs[0].id, 'recording-one');
  assert.throws(() => desktop.acknowledge({ clientId: 'desktop-other', id: 'recording-one', state: 'inserted' }), /DELIVERY_NOT_FOUND/);
  desktop.acknowledge({ clientId: receiver.clientId, id: 'recording-one', state: 'inserted' });
  assert.equal(desktop.poll(receiver).jobs.length, 0);
  assert.equal(desktop.delivery('recording-one').state, 'inserted');
  assert.equal(desktop.enqueue({ requestId: 'recording-one', output: 'hello' }, receiver.clientId).state, 'inserted');
  assert.equal(desktop.poll(receiver).jobs.length, 0);
});

test('stale queued recordings expire instead of appearing minutes later', () => {
  let time = 100;
  const desktop = createDesktopBridge({ now: () => time });
  const receiver = { clientId: 'desktop-one', name: 'HOME' };
  desktop.poll(receiver);
  desktop.enqueue({ requestId: 'recording-one', output: 'hello' }, receiver.clientId);
  time += 60001;
  assert.equal(desktop.poll(receiver).jobs.length, 0);
  assert.equal(desktop.delivery('recording-one').state, 'expired');
});

test('phone request reaches the recognized desktop and receipt is visible on the phone', async t => {
  const token = 'a'.repeat(48);
  const server = createServer({ token, registry: { adapters: [], judge: {} } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body) => fetch(root + route, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const receiver = { clientId: 'desktop-one', name: 'HOME' };
  await post('/api/desktop/poll', receiver);
  const sent = await post('/api/desktop/send', { requestId: 'phone-recording', desktopTargetId: 'desktop-one', text: 'שלום' });
  assert.equal(sent.status, 200);
  const poll = await post('/api/desktop/poll', receiver).then(response => response.json());
  assert.equal(poll.jobs[0].text, 'שלום');
  await post('/api/desktop/ack', { clientId: 'desktop-one', id: 'phone-recording', state: 'inserted' });
  const receipt = await fetch(root + '/api/desktop/delivery?id=phone-recording', { headers: { authorization: `Bearer ${token}` } }).then(response => response.json());
  assert.equal(receipt.state, 'inserted');
});

test('desktop transcribe saves audio recording, retains failed attempts in history, and supports audio playback and retranscribe', async t => {
  const token = 'b'.repeat(48);
  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-hist-'));
  let failNext = true;
  const server = createServer({
    token,
    dataDirectory: dataDir,
    registry: {
      adapters: [
        { id: 'elevenlabs', label: 'ElevenLabs Scribe v3', model: 'scribe_v3', configured: true, async transcribe() { return 'שלום מהמחשב'; } },
      ],
      judge: { provider: 'gemini', model: 'gemini-2.5-flash', configured: true },
    },
    process: async (input, registry) => {
      if (failNext) throw new ProviderError('ALL_PROVIDERS_FAILED', 502, [{ provider: 'elevenlabs', model: 'scribe_v3', error: 'PROVIDER_TIMEOUT' }]);
      const adapter = registry.adapters.find(a => input.providers.includes(a.id)) || registry.adapters[0];
      const text = await adapter.transcribe(input);
      return {
        requestId: input.requestId,
        mode: input.mode,
        language: input.language,
        targetLanguage: input.targetLanguage,
        transcript: text,
        output: text,
        uncertainties: [],
        corrections: [],
        warnings: [],
        candidates: [{ provider: adapter.id, model: adapter.model, text, latencyMs: 42 }],
        needsReview: false,
        transformed: true,
        judge: null,
        latencyMs: 42,
        createdAt: new Date().toISOString(),
      };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const auth = { authorization: `Bearer ${token}` };
  const sampleWav = Buffer.from('RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'latin1');

  const failedRes = await fetch(root + '/api/transcribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'desk-retry-test-01',
      audioBase64: sampleWav.toString('base64'),
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
      source: 'desktop',
    }),
  });
  assert.equal(failedRes.status, 502);
  const failedBody = await failedRes.json();
  assert.equal(failedBody.error, 'ALL_PROVIDERS_FAILED');
  assert.equal(failedBody.recordingId, 'desk-retry-test-01');

  assert.equal(existsSync(path.join(dataDir, 'recordings', 'desk-retry-test-01.wav')), true);
  assert.equal(existsSync(path.join(dataDir, 'desktop-history.json')), true);

  const histAfterFail = await fetch(root + '/api/history', { headers: auth }).then(r => r.json());
  assert.equal(histAfterFail.history.length, 1);
  assert.equal(histAfterFail.history[0].status, 'failed');
  assert.equal(histAfterFail.history[0].hasAudio, true);

  const audioRes = await fetch(root + '/api/history/audio?id=desk-retry-test-01', { headers: auth });
  assert.equal(audioRes.status, 200);
  assert.equal(audioRes.headers.get('content-type'), 'audio/wav');
  const fetchedAudio = Buffer.from(await audioRes.arrayBuffer());
  assert.deepEqual(fetchedAudio, sampleWav);

  failNext = false;
  const retryRes = await fetch(root + '/api/history/retranscribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      id: 'desk-retry-test-01',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
    }),
  });
  assert.equal(retryRes.status, 200);
  const retryBody = await retryRes.json();
  assert.equal(retryBody.status, 'completed');
  assert.equal(retryBody.output, 'שלום מהמחשב');

  const histAfterRetry = await fetch(root + '/api/history', { headers: auth }).then(r => r.json());
  assert.equal(histAfterRetry.history.length, 1);
  assert.equal(histAfterRetry.history[0].status, 'completed');
  assert.equal(histAfterRetry.history[0].output, 'שלום מהמחשב');

  const savedHistory = JSON.parse(readFileSync(path.join(dataDir, 'desktop-history.json'), 'utf8'));
  assert.equal(savedHistory[0].output, 'שלום מהמחשב');
});

test('desktop local audioFile transcribe and external fallback desktop-history.json sync/retranscribe work without base64', async t => {
  const token = 'c'.repeat(48);
  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-vault-'));
  const sampleWav = Buffer.from('RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'latin1');
  mkdirSync(path.join(dataDir, 'recordings'), { recursive: true });
  writeFileSync(path.join(dataDir, 'recordings', 'desk-live-stream-01.wav'), sampleWav);

  const server = createServer({
    token,
    dataDirectory: dataDir,
    registry: {
      adapters: [
        { id: 'elevenlabs', label: 'ElevenLabs Scribe v3', model: 'scribe_v3', configured: true, async transcribe() { return 'שלום מהמחשב'; } },
      ],
      judge: { provider: 'gemini', model: 'gemini-2.5-flash', configured: true },
    },
    process: async (input, registry) => {
      assert.ok(Buffer.isBuffer(input.audio));
      assert.equal(input.audio.length, sampleWav.length);
      const adapter = registry.adapters.find(a => input.providers.includes(a.id)) || registry.adapters[0];
      const text = await adapter.transcribe(input);
      return {
        requestId: input.requestId,
        mode: input.mode,
        language: input.language,
        targetLanguage: input.targetLanguage,
        transcript: text,
        output: text,
        uncertainties: [],
        corrections: [],
        warnings: [],
        candidates: [{ provider: adapter.id, model: adapter.model, text, latencyMs: 12 }],
        needsReview: false,
        transformed: false,
        judge: null,
        latencyMs: 12,
        createdAt: new Date().toISOString(),
      };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const auth = { authorization: `Bearer ${token}` };

  const liveRes = await fetch(root + '/api/transcribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'desk-live-stream-01',
      audioFile: 'desk-live-stream-01.wav',
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
      source: 'desktop',
    }),
  });
  assert.equal(liveRes.status, 200);
  const liveBody = await liveRes.json();
  assert.equal(liveBody.output, 'שלום מהמחשב');

  const histOne = await fetch(root + '/api/history', { headers: auth }).then(r => r.json());
  assert.equal(histOne.history.length, 1);
  assert.equal(histOne.history[0].hasAudio, true);
  assert.equal(histOne.history[0].id, 'desk-live-stream-01');

  writeFileSync(path.join(dataDir, 'recordings', 'desk-ext-fallback-02.wav'), sampleWav);
  const historyPath = path.join(dataDir, 'desktop-history.json');
  const existing = JSON.parse(readFileSync(historyPath, 'utf8'));
  existing.push({
    id: 'desk-ext-fallback-02',
    requestId: 'desk-ext-fallback-02',
    status: 'failed',
    hasAudio: true,
    audioFile: 'desk-ext-fallback-02.wav',
    mimeType: 'audio/wav',
    mode: 'dictation',
    language: 'he',
    createdAt: new Date().toISOString(),
  });
  writeFileSync(historyPath, JSON.stringify(existing, null, 2));

  const histTwo = await fetch(root + '/api/history', { headers: auth }).then(r => r.json());
  const extEntry = histTwo.history.find(h => h.id === 'desk-ext-fallback-02');
  assert.ok(extEntry);
  assert.equal(extEntry.status, 'failed');
  assert.equal(extEntry.hasAudio, true);

  const retryRes = await fetch(root + '/api/history/retranscribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'desk-ext-fallback-02' }),
  });
  assert.equal(retryRes.status, 200);
  const retryBody = await retryRes.json();
  assert.equal(retryBody.status, 'completed');
  assert.equal(retryBody.output, 'שלום מהמחשב');
});

test('100-item history eviction never resurrects old items and retranscribe preserves durationSec and stripWakePhrase', async t => {
  const token = 'd'.repeat(48);
  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-evict-'));
  const sampleWav = Buffer.from('RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'latin1');
  mkdirSync(path.join(dataDir, 'recordings'), { recursive: true });
  writeFileSync(path.join(dataDir, 'recordings', 'desk-fail-meta-01.wav'), sampleWav);

  const historyPath = path.join(dataDir, 'desktop-history.json');
  const seeded = [];
  const baseMs = Date.UTC(2026, 10, 13, 12, 0, 0);
  for (let i = 0; i < 100; i++) {
    const id = `seed-item-${String(i).padStart(3, '0')}`;
    seeded.push({
      id,
      requestId: id,
      status: 'completed',
      output: `seed-${i}`,
      transcript: `seed-${i}`,
      createdAt: new Date(baseMs + i * 60_000).toISOString(),
    });
  }
  // Intentionally place an older entry at the end on disk to verify startup/sync normalization sorts newest-last on disk and newest-first via GET /api/history.
  const outOfOrder = seeded.shift();
  seeded.push(outOfOrder);
  writeFileSync(historyPath, JSON.stringify(seeded, null, 2));

  let failFirst = true;
  const server = createServer({
    token,
    dataDirectory: dataDir,
    registry: {
      adapters: [
        { id: 'elevenlabs', label: 'ElevenLabs Scribe v3', model: 'scribe_v3', configured: true, async transcribe() { return 'Bridgy שלום עולם'; } },
      ],
      judge: { provider: 'gemini', model: 'gemini-3.8-flash', configured: false },
    },
    process: async (input, registry) => {
      if (failFirst) throw new ProviderError('ALL_PROVIDERS_FAILED', 502, [{ provider: 'elevenlabs', model: 'scribe_v3', error: 'PROVIDER_TIMEOUT' }]);
      return (await import('../server/pipeline.mjs')).processRecording(input, registry);
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const auth = { authorization: `Bearer ${token}` };

  const failRes = await fetch(root + '/api/transcribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'desk-fail-meta-01',
      audioFile: 'desk-fail-meta-01.wav',
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      providers: ['elevenlabs'],
      durationSec: 42.5,
      stripWakePhrase: true,
      wakePhrase: 'Bridgy',
      source: 'desktop',
    }),
  });
  assert.equal(failRes.status, 502);

  const histAfterFail = await fetch(root + '/api/history', { headers: auth }).then(r => r.json());
  assert.equal(histAfterFail.history.length, 100);
  assert.equal(histAfterFail.history[0].id, 'desk-fail-meta-01');
  assert.equal(histAfterFail.history.some(h => h.id === 'seed-item-000'), false);
  for (let i = 1; i < histAfterFail.history.length; i++) {
    assert.ok(Date.parse(histAfterFail.history[i - 1].createdAt) >= Date.parse(histAfterFail.history[i].createdAt));
  }

  failFirst = false;
  const retryRes = await fetch(root + '/api/history/retranscribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'desk-fail-meta-01' }),
  });
  assert.equal(retryRes.status, 200);
  const retryBody = await retryRes.json();
  assert.equal(retryBody.status, 'completed');
  assert.equal(retryBody.output, 'שלום עולם');
  assert.equal(retryBody.durationSec, 42.5);
});
