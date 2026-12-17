import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createLiveStreamManager } from '../server/live-stream.mjs';
import { liveRisk, mobileSpeech, reviewLiveText } from '../server/speech-review.mjs';
import { createProviders } from '../server/providers.mjs';
import { validateRewrite, rewriteText } from '../server/rewrite.mjs';
import { createPreviewHandler } from '../scripts/private-preview/api.mjs';

const live = { requestId: 'committed-100', text: 'יש פגישה בשעה 9.', mode: 'dictation',
  language: 'he', targetLanguage: 'zh', committed: true };
const translation = { ...live, mode: 'translate', translationEngine: 'qwen-mt-flash' };
const path = '/api/speech/resolve';
const clear = async () => ({ single: 0.99, clear: 0.97 });

test('confirmed, clear single-language speech can finish without the batch pipeline', async () => {
  for (const text of [live.text, 'The meeting is at 9.', '我们九点见。']) {
    const r = await mobileSpeech(path, { ...live, text }, { scoreSpeech: clear });
    assert.equal(r.accepted, true);
    assert.equal(r.reason, 'decision');
    assert.equal(r.output, text);
    assert.equal(r.transcript, text);
    assert.equal(r.live, true);
  }
  assert.equal((await reviewLiveText(live.text, {})).reason, 'local');
});

test('incomplete, mixed and broken transcripts take the recording path before any edits or classification', async () => {
  let calls = 0;
  const registry = { scoreSpeech: () => { calls++; }, translateQwen: () => { calls++; } };
  for (const p of [{ committed: false }, { text: '' }, { text: 'שלום world' }, { text: '你好 שלום' },
    { text: 'Hello, 你好' }, { text: 'bad [inaudible] sentence' }, { text: 'אה אה אה אה' }, { text: '????' }]) {
    assert.equal((await mobileSpeech(path, { ...translation, ...p }, registry)).accepted, false);
  }
  assert.equal(calls, 0);
  assert.equal(liveRisk('זה עולה 15.60 ₪!'), '');
  await assert.rejects(mobileSpeech(path, { ...live, text: 'x'.repeat(64001) }, registry), /INVALID_REQUEST/);
  await assert.rejects(mobileSpeech(path, { ...live, deliverToDesktop: true }, registry), /REVIEW_REQUIRED/);
});

test('low confidence, errors and invalid probabilities never pass the Decision check', async () => {
  for (const scores of [undefined, { single: 0.99, clear: 0.3 }, { single: 0.4, clear: 0.93 },
    { single: 1.1, clear: 0.89 }, { single: NaN, clear: 0.99 }, { single: '1', clear: 0.9 }]) {
    assert.equal((await reviewLiveText(live.text, { scoreSpeech: async () => scores })).accepted, false);
  }
  const failed = await reviewLiveText(live.text, { scoreSpeech: async () => { throw new Error('timeout'); } });
  assert.deepEqual(failed, { accepted: false, reason: 'unavailable' });
});

test('ticket and decision use the scoped registry and return no reusable key', async () => {
  let scopeCalls = 0;
  const registry = createProviders({
    ELEVENLABS_API_KEY: 'fixture-provider', GEMINI_API_KEY: 'fixture-rule', GEMINI_CREDENTIAL_SCOPE: 'user_supplied',
  }, async (url, init) => {
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/single-use-token/realtime_scribe')) {
      assert.equal(init.headers['xi-api-key'], 'fixture-provider');
      return Response.json({ token: 'once' });
    }
    assert.ok(url.endsWith('/v1beta/decisions'));
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, 'gemini-decision-2');
    assert.equal(payload.input, live.text);
    assert.equal(payload.questions.single.type, 'noul');
    assert.deepEqual(Object.keys(payload).sort(), ['input', 'model', 'questions']);
    return Response.json({ answers: { single: { noul: 0.99 }, clear: { noul: 0.95 } } });
  }, () => { scopeCalls++; });
  assert.deepEqual(await mobileSpeech('/api/speech/ticket', {}, registry), { token: 'once', model: 'scribe_v3_live' });
  assert.equal((await mobileSpeech(path, live, registry)).accepted, true);
  assert.equal(scopeCalls, 2);
  await assert.rejects(mobileSpeech('/api/speech/ticket', {}, {}), /LIVE_UNAVAILABLE/);
  assert.throws(() => createProviders({ GEMINI_API_KEY: 'fixture' }), /identity is not verified/);
});

test('the explicit MT path sends source text alone, never prompts or app context', async () => {
  const registry = createProviders({ QWEN_API_KEY: 'fixture' }, async (url, init) => {
    assert.equal(new URL(url).hostname, 'dashscope-intl.aliyuncs.com');
    assert.deepEqual(JSON.parse(init.body), {
      model: 'qwen-mt-flash', messages: [{ role: 'user', content: live.text }],
      translation_options: { source_lang: 'he', target_lang: 'zh' },
    });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '九点开会。' } }] });
  });
  const r = await mobileSpeech(path, { ...translation, context: 'ignored', appContext: { selectedText: 'ignored' } }, registry);
  assert.equal(r.transformed, true);
  assert.equal(r.output, '九点开会。');
  assert.equal(r.judge.provider, 'qwen');
  assert.equal(r.transcript, live.text);
  assert.throws(() => validateRewrite({ ...translation, mode: 'polish' }), /INVALID_TRANSLATION_ENGINE/);
  const bad = createProviders({ QWEN_API_KEY: 'fixture', QWEN_API_URL: 'https://example.invalid' }, assert.fail);
  await assert.rejects(rewriteText(validateRewrite(translation), bad), /INVALID_QWEN_REGION/);
});

test('an unavailable or truncated translation is a recoverable draft, never a successful translation', async () => {
  const partial = createProviders({ QWEN_API_KEY: 'fixture' }, async () =>
    Response.json({ choices: [{ finish_reason: 'length', message: { content: '九' } }] }));
  for (const registry of [{}, partial, { translateQwen: async () => { throw new Error('offline'); } }]) {
    const r = await mobileSpeech(path, translation, registry);
    assert.equal(r.transformed, false);
    assert.equal(r.needsReview, true);
    assert.equal(r.output, live.text);
    assert.equal(r.transcript, live.text);
  }
});

test('edits keep paragraphs, honor custom instructions, and do not reuse a prior prompt fingerprint', async () => {
  const params = validateRewrite({ ...live, mode: 'polish', presetPrompt: 'Use bullets' });
  assert.notEqual(params.fingerprint, validateRewrite({ ...live, mode: 'polish', presetPrompt: 'Shorten' }).fingerprint);
  const r = await rewriteText(params, { judge: { configured: true, resolve: async data => {
    assert.equal(data.presetPrompt, 'Use bullets');
    return { output: '• אחת\n• שתיים', uncertainties: [], corrections: [] };
  } } });
  assert.equal(r.output, '• אחת\n• שתיים');
});

test('a partial and a close cannot be mistaken for a final commit, and only aligned commits are consumed', async () => {
  for (const committed of [false, true]) {
    class Socket extends EventTarget {
      constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
      close() {}
      send(raw) {
        const msg = JSON.parse(raw);
        const emit = (message_type, text) => this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ message_type, text, words: [{ type: 'word', start: 0, end: 0.01 }] }),
        }));
        if (!msg.commit) return emit('partial_transcript', 'hello');
        if (!committed) return this.dispatchEvent(new Event('close'));
        emit('committed_transcript', 'hello there');
        emit('committed_transcript_with_timestamps', 'hello there');
      }
    }
    const manager = createLiveStreamManager({ getApiKey: () => 'fixture', WebSocketImpl: Socket });
    const { sessionId } = manager.startSession();
    await Promise.resolve();
    assert.equal(manager.pushChunk(sessionId, { pcmBase64: 'AAAAAA==' }).partialText, 'hello');
    if (committed) assert.equal((await manager.finishSession(sessionId)).rawText, 'hello there');
    else await assert.rejects(manager.finishSession(sessionId), /LIVE_INCOMPLETE/);
    assert.throws(() => manager.pushChunk(sessionId), /LIVE_SESSION_NOT_FOUND/);
    manager.closeAll();
  }
});

test('missing speech at either end or between timed words fails closed, quiet pauses do not', async () => {
  const first = { type: 'word', start: 0.05, end: 1 };
  const last = { type: 'word', start: 2, end: 3 };
  for (const [words, pause, accepted] of [
    [[first], true, false], [[last], true, false], [[first, last], false, false],
    [[], true, false], [[{ ...first, end: 300 }], true, false], [[first, last], true, true],
  ]) {
    class Socket extends EventTarget {
      constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
      close() {}
      send(raw) {
        if (!JSON.parse(raw).commit) return;
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
          message_type: 'committed_transcript_with_timestamps', text: 'hello', words,
        }) }));
      }
    }
    const manager = createLiveStreamManager({ getApiKey: () => 'fixture', WebSocketImpl: Socket });
    const { sessionId } = manager.startSession();
    const loud = Buffer.alloc(32000, 5).toString('base64');
    manager.pushChunk(sessionId, { pcmBase64: loud });
    manager.pushChunk(sessionId, { pcmBase64: pause ? Buffer.alloc(32000).toString('base64') : loud });
    const result = manager.finishSession(sessionId, { tailPcmBase64: loud });
    if (accepted) assert.equal((await result).rawText, 'hello');
    else await assert.rejects(result, /LIVE_REQUIRES_FULL/);
    manager.closeAll();
  }
});

test('a hosted live stream uses an ephemeral ticket, stops on account changes and drops pending frames', async () => {
  let socket, authorized = true, sent = 0;
  class Socket extends EventTarget {
    constructor(url, options) {
      super();
      assert.equal(new URL(url).searchParams.get('token'), 'single-use-fixture');
      assert.deepEqual(options.headers, {});
      socket = this;
    }
    send() { sent++; }
    close() {}
  }
  const manager = createLiveStreamManager({ getApiKey: assert.fail, WebSocketImpl: Socket });
  const { sessionId } = manager.startSession({ ticket: 'single-use-fixture', checkScope() {
    if (!authorized) throw new Error('changed');
  } });
  manager.pushChunk(sessionId, { pcmBase64: 'AAAA' });
  authorized = false;
  socket.dispatchEvent(new Event('open'));
  await assert.rejects(manager.finishSession(sessionId), /PROVIDER_SELECTION_CHANGED/);
  assert.equal(sent, 0);
});

test('private device preview is time limited, fails closed outside Preview, and never accepts server file input', async () => {
  const token = randomBytes(32).toString('base64url');
  const env = { VERCEL_ENV: 'preview', PREVIEW_EXPIRES_AT: new Date(Date.now() + 60000).toISOString(),
    PREVIEW_DEVICE_DIGESTS: createHash('sha256').update(token).digest('hex') };
  const call = async (override, url = '/api/status', body, bearer = token) => {
    const handler = createPreviewHandler({ ...env, ...override }, () => ({ adapters: [], judge: { configured: false } }));
    const res = { setHeader() {}, end(payload) { this.json = JSON.parse(payload); } };
    await handler({ url, method: body ? 'POST' : 'GET', body, headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' } }, res);
    return res;
  };
  assert.equal((await call({})).json.privatePreview, true);
  assert.equal((await call({ VERCEL_ENV: 'production' })).statusCode, 401);
  assert.equal((await call({ PREVIEW_EXPIRES_AT: 'invalid' })).statusCode, 401);
  assert.equal((await call({ PREVIEW_EXPIRES_AT: new Date(0).toISOString() })).statusCode, 401);
  assert.equal((await call({}, '/api/status', null, 'wrong')).statusCode, 401);
  assert.equal((await call({}, '/api/transcribe', { audioFilePath: 'fixture', audioBase64: 'AAAA' })).statusCode, 400);
  assert.equal((await call({}, '/api/transcribe', { audioSourceUrl: 'https://example.invalid' })).statusCode, 400);
  assert.equal((await call({}, '/api/desktop/send', {})).statusCode, 404);
  assert.equal((await call({}, path, live)).json.output, live.text);
});
