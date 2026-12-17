import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from '../server/index.mjs';
import { reviewLiveText } from '../server/speech-review.mjs';

function gate() {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
}

async function fixture(t, { scoreSpeech, edit, auth, full, translateQwen } = {}) {
  const token = randomBytes(36).toString('base64url');
  const sockets = [];
  const history = async () => (await send('/api/history')).body.history;
  const pcm = Buffer.alloc(6400, 7).toString('base64');
  let batch = 0;

  class SpeechSocket extends EventTarget {
    constructor(url) {
      super();
      this.lang = new URL(url).searchParams.get('language_code');
      this.frames = [];
      this.committing = gate();
      sockets.push(this);
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    emit(message_type, text, end = 0.2) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        message_type, text, words: [{ type: 'word', start: 0, end }],
      }) }));
    }
    send(frame) {
      const input = JSON.parse(frame);
      this.frames.push(input);
      if (input.commit) {
        this.committing.open();
        if (this.reply) this.reply();
      } else {
        this.emit('partial_transcript', 'interim');
      }
    }
    close() { this.closed = true; }
  }

  const registry = {
    adapters: [{ id: 'elevenlabs', model: 'scribe_v3', configured: true }],
    scoreSpeech, translateQwen,
    judge: { provider: 'fixture', model: 'editor', configured: true, async resolve(input) {
      return { output: await edit(input), uncertainties: [], corrections: [] };
    } },
  };
  const server = createServer({
    token, auth, registry, liveWebSocket: SpeechSocket, providerEnv: { ELEVENLABS_API_KEY: 'fixture' },
    async process(input) {
      batch++;
      const text = full ? await full(input) : 'תמלול מלא';
      return { requestId: input.requestId, mode: input.mode, language: input.language, transcript: text,
        output: text, transformed: true, candidates: [], createdAt: new Date().toISOString() };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });

  async function send(path, data) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: data ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: data && JSON.stringify(data), signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  }

  async function start(language = 'he', audio = pcm) {
    const { status, body: { sessionId } } = await send('/api/live/start', { language });
    assert.equal(status, 200);
    const socket = sockets.at(-1);
    assert.equal(socket.lang, language);
    const ack = await send('/api/live/chunk', { sessionId, pcmBase64: audio });
    assert.equal(ack.body.previewText, 'interim');
    const finish = (requestId, text, params = {}) => {
      if (text) socket.reply = () => socket.emit('committed_transcript_with_timestamps', text);
      return send('/api/live/finish', {
        sessionId, requestId, language, durationSec: 0.2, audioFile: requestId + '.wav', waitMs: 2000, ...params,
      });
    };
    return { sessionId, socket, finish };
  }

  function transcribe(requestId) {
    return send('/api/transcribe', { requestId, language: 'he', mode: 'dictation', providers: ['elevenlabs'],
      audioBase64: 'UklGRg==', mimeType: 'audio/wav', deliverToDesktop: false, source: 'desktop' });
  }
  return { start, send, history, transcribe, batches: () => batch };
}

test('two live streams finish independently without merging audio, previews or history', async t => {
  const f = await fixture(t);
  const a = await f.start();
  const pending = a.finish('desk-live-first');
  await a.socket.committing.promise;
  const b = await f.start('zh', Buffer.alloc(6400, 9).toString('base64'));
  const second = await b.finish('desk-live-second', '你好世界');
  assert.equal(second.status, 200);
  assert.equal(second.body.output, '你好世界');
  assert.equal(second.body.live, true);
  assert.equal(a.socket.closed, undefined);
  assert.notEqual(a.socket.frames[0].audio_base_64, b.socket.frames[0].audio_base_64);
  assert.equal((await f.history()).length, 1);
  a.socket.emit('committed_transcript_with_timestamps', 'בוקר טוב');
  const first = await pending;
  assert.equal(first.body.output, 'בוקר טוב');
  assert.equal(f.batches(), 0);
  assert.equal((await f.history()).length, 2);
  assert.equal((await a.finish('desk-live-first')).status, 404);
  assert.equal((await f.history()).length, 2);
});

test('two full transcriptions can run at once and a failed or canceled live stream never publishes a partial', async t => {
  const slow = gate(), entered = gate();
  const f = await fixture(t, { full: async input => {
    if (input.requestId === 'desk-slow-full') { entered.open(); await slow.promise; }
    return input.requestId;
  } });
  const first = f.transcribe('desk-slow-full');
  await entered.promise;
  try {
    const second = await f.transcribe('desk-fast-full');
    assert.equal(second.body.output, 'desk-fast-full');
    const a = await f.start();
    await f.send('/api/live/cancel', { sessionId: a.sessionId });
    assert.equal(a.socket.closed, true);
    assert.equal((await a.finish('desk-cancelled')).status, 404);
    const failed = await f.start();
    failed.socket.reply = () => failed.socket.dispatchEvent(new Event('close'));
    assert.equal((await failed.finish('desk-incomplete')).body.error, 'LIVE_INCOMPLETE');
    assert.equal((await f.history()).length, 1);
  } finally { slow.open(); }
  assert.equal((await first).body.output, 'desk-slow-full');
  assert.equal((await f.history()).length, 2);
});

test('mixed, low confidence and missing audio coverage take the full path once per recording', async t => {
  const f = await fixture(t, { scoreSpeech: async text => ({ single: 1, clear: text === 'איכות נמוכה' ? 0.4 : 1 }) });
  for (const [index, text] of ['שלום world', 'דיבור [לא ברור]', 'איכות נמוכה', 'מילים חסרות'].entries()) {
    const id = 'desk-fallback-' + index;
    const a = await f.start('he', index === 3 ? Buffer.alloc(64000, 7).toString('base64') : undefined);
    const result = await a.finish(id, text);
    assert.equal(result.body.error, 'LIVE_REQUIRES_FULL');
    assert.equal((await f.history()).length, index);
    assert.equal((await f.transcribe(id)).body.output, 'תמלול מלא');
    assert.equal((await f.transcribe(id)).body.output, 'תמלול מלא');
    assert.equal((await f.history()).length, index + 1);
    assert.equal(f.batches(), index + 1);
  }
});

test('live translation and polish edit the confirmed text and preserve the source on a failed edit', async t => {
  const calls = [];
  const f = await fixture(t, { edit: async input => {
    calls.push([input.mode, input.candidates[0].text, input.targetLanguage]);
    if (input.candidates[0].text === 'תקלה') throw new Error('unavailable');
    return input.mode === 'translate' ? '明天见' : '• אחת\n• שתיים';
  } });
  const options = { mode: 'translate', targetLanguage: 'zh' };
  const translation = await (await f.start()).finish('desk-test-translate', 'נתראה מחר', options);
  assert.equal(translation.body.output, '明天见');
  assert.equal(translation.body.transcript, 'נתראה מחר');
  assert.equal(translation.body.transformed, true);
  assert.deepEqual(calls[0], ['translate', 'נתראה מחר', 'zh']);
  const polish = await (await f.start()).finish('desk-test-polish', 'אחת שתיים', { mode: 'polish' });
  assert.equal(polish.body.output, '• אחת\n• שתיים');
  const failed = await (await f.start()).finish('desk-test-failed-edit', 'תקלה', options);
  assert.equal(failed.body.transformed, false);
  assert.equal(failed.body.needsReview, true);
  assert.equal(failed.body.transcript, 'תקלה');
  assert.equal(f.batches(), 0);
  assert.equal((await f.history()).length, 3);
});

test('the optional quality decision falls back on timeout, invalid probabilities or mixed languages', async () => {
  for (const scoreSpeech of [async () => { throw new Error('timeout'); },
    async () => ({ clear: NaN, single: 1 }), async () => ({ single: 0.45, clear: 0.99 })]) {
    assert.equal((await reviewLiveText('hello there', { scoreSpeech })).accepted, false);
  }
  assert.equal((await reviewLiveText('你好世界', {})).accepted, true);
});

test('fast Chinese uses the chosen MT engine for a confirmed stream, a saved WAV, retry and a draft', async t => {
  let ordinaryEdits = 0;
  const params = { mode: 'translate', language: 'he', targetLanguage: 'zh', translationEngine: 'qwen-mt-flash' };
  const inputs = [];
  const f = await fixture(t, {
    edit: async () => { ordinaryEdits++; return 'wrong engine'; },
    full: async input => {
      assert.equal(input.mode, 'dictation');
      assert.equal(input.presetPrompt, '');
      return 'בוקר טוב';
    },
    translateQwen: async input => { inputs.push(input.text); return '早上好'; },
  });
  const clip = { ...params, requestId: 'fast-upload-001', providers: ['elevenlabs'], mimeType: 'audio/wav',
    audioBase64: 'UklGRg==', source: 'desktop', deliverToDesktop: false };
  const results = [
    await (await f.start()).finish('fast-stream-001', 'בוקר טוב', params),
    await f.send('/api/transcribe', clip),
    await f.send('/api/history/retranscribe', { ...params, id: clip.requestId }),
    await f.send('/api/rewrite', { ...params, requestId: 'fast-draft-001', text: 'בוקר טוב' }),
  ];
  for (const { status, body } of results) {
    assert.equal(status, 200);
    assert.equal(body.output, '早上好');
    assert.notEqual(body.transformed, false);
    assert.deepEqual(body.judge, { provider: 'qwen', model: 'qwen-mt-flash' });
  }
  assert.deepEqual(inputs, Array(4).fill('בוקר טוב'));
  assert.equal(ordinaryEdits, 0);
  assert.equal((await f.history()).length, 2);
  assert.equal((await f.send('/api/transcribe', { ...clip, translationEngine: '' })).status, 409);
});

test('desktop MT cannot send an unsupported target to the provider from a draft', async t => {
  let called = 0;
  const f = await fixture(t, { translateQwen: async () => { called++; return 'unexpected'; } });
  for (const targetLanguage of ['en', 'fr']) {
    const result = await f.send('/api/rewrite', {
      requestId: 'draft-language-' + targetLanguage, text: 'בוקר טוב', mode: 'translate', language: 'he',
      targetLanguage, translationEngine: 'qwen-mt-flash',
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'INVALID_TRANSLATION_ENGINE');
  }
  assert.equal(called, 0);
});

test('a delayed draft edit cannot replace text after the desktop account changes', async t => {
  let current = { signedIn: true, sub: 'first', isOwner: false };
  const started = gate();
  const finish = gate();
  const f = await fixture(t, {
    auth: { getAccount: () => current },
    translateQwen: async () => { started.open(); await finish.promise; return '早上好'; },
  });
  const draft = {
    mode: 'translate', language: 'he', targetLanguage: 'zh', translationEngine: 'qwen-mt-flash',
    requestId: 'draft-scope-test-001', text: 'בוקר טוב',
  };
  const pending = f.send('/api/rewrite', draft);
  await Promise.race([started.promise, pending]);
  current = { signedIn: true, sub: 'second', isOwner: false };
  finish.open();
  const result = await pending;
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'PROVIDER_SELECTION_CHANGED');
  assert.equal(result.body.output, undefined);
  const repeat = await f.send('/api/rewrite', draft);
  assert.equal(repeat.status, 409);
  assert.equal(repeat.body.output, undefined);
  assert.deepEqual(await f.history(), []);
});

test('an unavailable fast engine keeps the source without authorizing a paste or a different engine', async t => {
  let edits = 0;
  const f = await fixture(t, { edit: async () => { edits++; return 'unexpected'; } });
  const params = { mode: 'translate', language: 'zh', targetLanguage: 'he', translationEngine: 'qwen-mt-flash' };
  const stream = await (await f.start('zh')).finish('fast-failure-001', '你好', params);
  const clip = { ...params, requestId: 'fast-failure-002', providers: ['elevenlabs'], mimeType: 'audio/wav',
    audioBase64: 'UklGRg==', source: 'desktop', deliverToDesktop: false };
  const batch = await f.send('/api/transcribe', clip);
  for (const result of [stream, batch]) {
    assert.equal(result.status, 200);
    assert.equal(result.body.mode, 'translate');
    assert.equal(result.body.transformed, false);
    assert.equal(result.body.needsReview, true);
    assert.equal(result.body.output, result.body.transcript);
  }
  const sent = await f.send('/api/rewrite', { ...params, requestId: 'fast-failure-003', text: '你好' });
  assert.equal(sent.body.error, 'TRANSLATION_UNAVAILABLE');
  const wrong = await f.send('/api/transcribe', { ...clip, requestId: 'fast-illegal-001', mode: 'polish' });
  assert.equal(wrong.body.error, 'INVALID_TRANSLATION_ENGINE');
  assert.equal(edits, 0);
});
