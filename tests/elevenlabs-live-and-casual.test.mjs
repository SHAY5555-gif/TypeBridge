import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDictationText } from '../server/casual-clean.mjs';
import { processRecording, validateInput } from '../server/pipeline.mjs';
import { createProviders } from '../server/providers.mjs';
import { createServer } from '../server/index.mjs';

test('cleanDictationText strips fillers, ellipses, double-hyphens, and prose commas in casual mode', () => {
  const hebrewRaw = 'טוב, את שני אלה בוודאי יפעיל, אה, ללא ספק... ואני רוצה -- אממ, גם שתשים בהגדרות.';
  assert.equal(
    cleanDictationText(hebrewRaw, 'casual'),
    'טוב את שני אלה בוודאי יפעיל ללא ספק ואני רוצה גם שתשים בהגדרות'
  );
  assert.equal(
    cleanDictationText(hebrewRaw, 'clean'),
    'טוב, את שני אלה בוודאי יפעיל, ללא ספק ואני רוצה גם שתשים בהגדרות.'
  );
  assert.equal(
    cleanDictationText(hebrewRaw, 'verbatim'),
    hebrewRaw
  );

  // Real Hebrew words starting with אה / אמ must never be altered
  assert.equal(
    cleanDictationText('אהבה ואמת עם אמא ואהרון, ב-1,000 שקלים!', 'casual'),
    'אהבה ואמת עם אמא ואהרון ב-1,000 שקלים!'
  );

  // English hesitations and ellipses
  assert.equal(
    cleanDictationText('Um, hello... uh, can we test 2,500 items today?', 'casual'),
    'hello can we test 2,500 items today?'
  );
});

test('processRecording honors casualStyle verbatim vs casual on ElevenLabs adapter', async () => {
  const seenNoVerbatim = [];
  const registry = createProviders({ ELEVENLABS_API_KEY: 'test-key' }, async (_url, req) => {
    seenNoVerbatim.push(req.body.get('no_verbatim'));
    assert.equal(req.body.get('timestamps_granularity'), 'none');
    return Response.json({ text: 'שלום, אה... מה נשמע.' });
  });

  const base = {
    requestId: 'casual-test-1234',
    audioBase64: 'UklGRg==',
    mimeType: 'audio/wav',
    mode: 'dictation',
    language: 'he',
    providers: ['elevenlabs'],
  };

  const resCasual = await processRecording(
    validateInput({ ...base, casualStyle: 'casual' }, ['elevenlabs']),
    registry
  );
  assert.equal(resCasual.output, 'שלום מה נשמע');

  const resVerbatim = await processRecording(
    validateInput({ ...base, requestId: 'casual-test-5678', casualStyle: 'verbatim' }, ['elevenlabs']),
    registry
  );
  assert.equal(resVerbatim.output, 'שלום, אה... מה נשמע.');
  assert.deepEqual(seenNoVerbatim, ['true', 'false']);
});

test('live streaming endpoints stream PCM chunks, return cleaned live preview, and finalize history', async (t) => {
  const sentFrames = [];
  let openedUrl = '';
  let openedHeaders = null;

  class MockLiveWebSocket {
    constructor(url, opts) {
      openedUrl = url;
      openedHeaders = opts?.headers || null;
      this.listeners = new Map();
      queueMicrotask(() => {
        this.emit('open', {});
        this.emit('message', { data: JSON.stringify({ message_type: 'session_started' }) });
      });
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, ev) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    send(raw) {
      const frame = JSON.parse(raw);
      sentFrames.push(frame);
      if (frame.commit) {
        queueMicrotask(() => {
          this.emit('message', {
            data: JSON.stringify({
              message_type: 'committed_transcript_with_timestamps',
              words: [{ type: 'word', start: 0, end: 0.05 }],
              text: 'Um, this is live streaming... in English.',
            }),
          });
        });
      } else if (sentFrames.length === 1) {
        queueMicrotask(() => {
          this.emit('message', {
            data: JSON.stringify({
              message_type: 'partial_transcript',
              text: 'Um, this is live...',
            }),
          });
        });
      }
    }
    close() {
      this.emit('close', { code: 1000 });
    }
  }

  const token = 'c'.repeat(48);
  const server = createServer({
    token,
    providerEnv: { ELEVENLABS_API_KEY: 'live-test-key' },
    liveWebSocket: MockLiveWebSocket,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };

  // Unauthenticated callers cannot access /api/live/*
  assert.equal((await fetch(`${base}/api/live/start`, { method: 'POST', body: '{}' })).status, 401);

  const startRes = await fetch(`${base}/api/live/start`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ language: 'en', casualStyle: 'casual' }),
  });
  assert.equal(startRes.status, 200);
  const { sessionId, model } = await startRes.json();
  assert.ok(sessionId.startsWith('live-'));
  assert.equal(model, 'scribe_v3_live');
  assert.ok(openedUrl.includes('model_id=scribe_v3_live'));
  assert.ok(openedUrl.includes('include_timestamps=true'));
  assert.ok(openedUrl.includes('no_verbatim=true'));
  assert.ok(openedUrl.includes('language_code=en'));
  assert.equal(openedHeaders['xi-api-key'], 'live-test-key');

  const pcmChunk = Buffer.alloc(1600).toString('base64');
  await fetch(`${base}/api/live/chunk`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId, pcmBase64: pcmChunk }),
  });
  await new Promise((r) => setTimeout(r, 20));

  const pollChunk = await fetch(`${base}/api/live/chunk`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId, pcmBase64: '' }),
  });
  const chunkJson = await pollChunk.json();
  assert.equal(chunkJson.ok, true);
  assert.equal(chunkJson.previewText, 'this is live');

  const finishRes = await fetch(`${base}/api/live/finish`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId,
      requestId: 'desk-live-test-0001',
      language: 'en',
      casualStyle: 'casual',
      durationSec: 2.1,
    }),
  });
  assert.equal(finishRes.status, 200);
  const finished = await finishRes.json();
  assert.equal(finished.live, true);
  assert.equal(finished.output, 'this is live streaming in English');

  const histRes = await fetch(`${base}/api/history`, { headers });
  const histJson = await histRes.json();
  assert.equal(histJson.history[0].id, 'desk-live-test-0001');
  assert.equal(histJson.history[0].output, 'this is live streaming in English');
});
