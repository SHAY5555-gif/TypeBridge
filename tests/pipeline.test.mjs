import test from 'node:test';
import assert from 'node:assert/strict';
import { processRecording, validateInput, splitWavIntoSegments } from '../server/pipeline.mjs';
import { createProviders, ProviderError } from '../server/providers.mjs';
import { createServer } from '../server/index.mjs';

const source = { requestId: 'test-request-123', audioBase64: 'UklGRg==', mimeType: 'audio/wav' };
const input = (patch = {}) => validateInput({ ...source, ...patch }, ['one', 'two']);
const adapter = (id, text) => ({ id, model: 'test', configured: true, transcribe: async () => text });
const noJudge = { configured: false, provider: 'sol', model: 'gpt-6.1-sol' };

test('parallel candidates preserve source text when the judge is unavailable', async () => {
  const result = await processRecording(input(), { adapters: [adapter('one', 'שלום שי'), adapter('two', 'שלום שיי')], judge: noJudge });
  assert.equal(result.output, 'שלום שי');
  assert.equal(result.needsReview, true);
  assert.equal(result.judge, null);
  assert.deepEqual(result.warnings, ['JUDGE_NOT_CONFIGURED']);
});

test('one failing provider leaves a usable candidate and reports the failure', async () => {
  const failing = { ...adapter('two', ''), transcribe: async () => { throw new Error('private-token-must-not-leak'); } };
  const result = await processRecording(input(), { adapters: [adapter('one', 'שלום'), failing], judge: noJudge });
  assert.equal(result.output, 'שלום');
  assert.equal(result.candidates[1].error, 'PROVIDER_FAILED');
  assert.ok(!JSON.stringify(result).includes('private-token'));
});

test('judge resolves disagreements and translates in one call', async () => {
  let calls = 0;
  const judge = { configured: true, provider: 'sol', model: 'gpt-6.1-sol', resolve: async data => {
    calls++;
    assert.equal(data.candidates.length, 2);
    assert.equal(data.mode, 'translate');
    return { transcript: 'שלום שי', output: 'Hello Shay', uncertainties: ['שי'], corrections: [] };
  } };
  const result = await processRecording(input({ mode: 'translate' }), { adapters: [adapter('one', 'שלום שי'), adapter('two', 'שלום שיי')], judge });
  assert.equal(calls, 1);
  assert.equal(result.output, 'Hello Shay');
  assert.equal(result.needsReview, true);
  assert.equal(result.transformed, true);
});

test('failed translation is explicitly marked as source text', async () => {
  const result = await processRecording(input({ mode: 'translate' }), { adapters: [adapter('one', 'שלום')], judge: noJudge });
  assert.equal(result.transformed, false);
  assert.equal(result.needsReview, true);
});

test('a malformed or incomplete judge cannot replace the transcript', async () => {
  const judge = { ...noJudge, configured: true, resolve: async () => ({ transcript: 'made up', output: 'wrong', uncertainties: [] }) };
  const result = await processRecording(input({ mode: 'polish' }), { adapters: [adapter('one', 'I has a question')], judge });
  assert.equal(result.output, 'I has a question');
  assert.equal(result.transformed, false);
});

test('missing selected provider, invalid input and unverified Gemini identity fail closed', async () => {
  assert.throws(() => input({ audioBase64: 'bad!' }), /INVALID_AUDIO/);
  assert.throws(() => input({ context: 'a'.repeat(2001) }), /INVALID_CONTEXT/);
  assert.throws(() => createProviders({ GEMINI_API_KEY: 'wrong-account' }), /identity is not verified/);
  await assert.rejects(processRecording(input({ providers: ['two'] }), { adapters: [{ ...adapter('two', ''), configured: false }], judge: noJudge }), /SELECTED_PROVIDER_UNAVAILABLE/);
});

test('Sol request uses gpt-6.2-sol, low effort for translation, medium for general, ultrafast and Vercel AI Gateway fallback', async () => {
  const seen = [];
  const registry = createProviders({ OPENAI_API_KEY: 'test-key' }, async (url, request) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const body = JSON.parse(request.body);
    seen.push({ model: body.model, effort: body.reasoning?.effort, tier: body.service_tier });
    assert.equal(body.model, 'gpt-6.2-sol');
    assert.equal(body.service_tier, 'ultrafast');
    assert.equal(body.store, false);
    return Response.json({ status: 'completed', model: body.model, service_tier: body.service_tier,
      output: [{ content: [{ type: 'output_text', text: JSON.stringify({ transcript: 'שלום', output: 'Hello', uncertainties: [], corrections: [] }) }] }] });
  });
  const result = await registry.judge.resolve({ candidates: [] }, AbortSignal.timeout(1000));
  assert.equal(result.output, 'Hello');
  const translated = await registry.judge.resolve({ mode: 'translate', targetLanguage: 'en', candidates: [{ provider: 'elevenlabs', text: 'שלום' }] }, AbortSignal.timeout(1000));
  assert.equal(translated.output, 'Hello');
  assert.deepEqual(seen, [
    { model: 'gpt-6.2-sol', effort: 'medium', tier: 'ultrafast' },
    { model: 'gpt-6.2-sol', effort: 'low', tier: 'ultrafast' },
  ]);

  let gatewayBody = null;
  const gatewayRegistry = createProviders({ VERCEL_AI_GATEWAY_API_KEY: 'vck-test' }, async (url, request) => {
    assert.equal(url, 'https://ai-gateway.vercel.sh/v1/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer vck-test');
    gatewayBody = JSON.parse(request.body);
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ transcript: 'שלום', output: 'Hi via Gateway', uncertainties: [], corrections: [] }) } }],
    });
  });
  assert.equal(gatewayRegistry.judge.configured, true);
  assert.equal(gatewayRegistry.judge.route, 'vercel-gateway');
  const gwRes = await gatewayRegistry.judge.resolve({ mode: 'translate', targetLanguage: 'en', candidates: [{ provider: 'elevenlabs', text: 'שלום' }] }, AbortSignal.timeout(1000));
  assert.equal(gwRes.output, 'Hi via Gateway');
  assert.equal(gatewayBody.model, 'openai/gpt-6.2-sol');
  assert.equal(gatewayBody.reasoning_effort, 'low');
  assert.equal(gatewayBody.service_tier, 'ultrafast');
});

test('server requires auth, coalesces duplicate uploads and rejects request ID conflicts', async t => {
  let calls = 0;
  const token = 'a'.repeat(48);
  const server = createServer({ token, registry: { adapters: [adapter('one', '')], judge: noJudge }, process: async data => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 20));
    return { requestId: data.requestId, output: 'hello' };
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + '/api/status')).status, 401);
  const send = data => fetch(base + '/api/transcribe', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const results = await Promise.all([send(source), send(source)]);
  assert.equal(results[0].status, 200);
  assert.deepEqual(await results[0].json(), await results[1].json());
  assert.equal(calls, 1);
  assert.equal((await send({ ...source, mode: 'translate' })).status, 409);
  const history = await fetch(base + '/api/results?since=0', { headers: { authorization: `Bearer ${token}` } }).then(response => response.json());
  assert.equal(history.results.length, 1);
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.ok(page.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
});

test('providers time out independently', async () => {
  const stuck = { ...adapter('two', ''), transcribe: ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) };
  // Keep the test process alive because AbortSignal's timer is unref'd.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    const result = await processRecording(input(), { adapters: [adapter('one', 'hello'), stuck], judge: noJudge }, { timeoutMs: 20 });
    assert.equal(result.output, 'hello');
    assert.equal(result.candidates[1].error, 'PROVIDER_TIMEOUT');
  } finally { clearTimeout(keepAlive); }
});

test('failed transcription returns safe per-provider causes through the HTTP API', async t => {
  const registry = { adapters: [
    { ...adapter('one', ''), transcribe: async () => { throw new ProviderError('PROVIDER_HTTP_402'); } },
    { ...adapter('two', ''), transcribe: async () => { const error = new Error('private-key'); error.code = 'secret-key'; throw error; } },
  ], judge: noJudge };
  const token = 'b'.repeat(48), server = createServer({ token, registry });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const result = await fetch(`http://127.0.0.1:${server.address().port}/api/transcribe`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(source),
  });
  assert.equal(result.status, 502);
  const failure = await result.json();
  assert.equal(failure.error, 'ALL_PROVIDERS_FAILED');
  assert.deepEqual(failure.providerErrors.map(item => item.error), ['PROVIDER_HTTP_402', 'PROVIDER_FAILED']);
  assert.ok(!JSON.stringify(failure).includes('secret-key'));
  assert.ok(!JSON.stringify(failure).includes('private-key'));
});

function makeSpeechAndSilenceWav(pcmBytes = 96000) {
  const buf = Buffer.alloc(44 + pcmBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + pcmBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(pcmBytes, 40);
  for (let offset = 0; offset + 1 < pcmBytes; offset += 2) {
    const isPause = (offset >= 28000 && offset < 35000) || (offset >= 60000 && offset < 67000);
    const amplitude = isPause ? 0 : (((offset / 2) % 2 === 0) ? 12000 : -12000);
    buf.writeInt16LE(amplitude, 44 + offset);
  }
  return buf;
}

test('splitWavIntoSegments chunks long WAVs at pauses and processRecording joins chunk transcripts', async () => {
  const wav = makeSpeechAndSilenceWav(96000);
  const segments = splitWavIntoSegments(wav, 32000);
  assert.ok(segments.length >= 3, `expected >= 3 segments, got ${segments.length}`);
  for (const seg of segments) {
    assert.equal(seg.toString('ascii', 0, 4), 'RIFF');
    assert.equal(seg.toString('ascii', 8, 12), 'WAVE');
  }

  let calls = 0;
  const produced = [];
  const chunkAdapter = {
    id: 'one',
    model: 'test',
    configured: true,
    transcribe: async ({ audio }) => {
      assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
      const label = `part-${++calls}`;
      produced.push(label);
      return label;
    },
  };
  const result = await processRecording(
    validateInput({ requestId: 'chunk-test-1234', audioBuffer: wav, mimeType: 'audio/wav' }, ['one']),
    { adapters: [chunkAdapter], judge: noJudge },
    { maxSegmentPcmBytes: 32000 },
  );
  assert.equal(calls, segments.length);
  assert.equal(result.output, produced.join(' '));
});

test('processRecording falls back to healthy configured providers when selected provider fails at runtime', async () => {
  const failingElevenLabs = {
    id: 'elevenlabs',
    model: 'scribe_v3',
    configured: true,
    transcribe: async () => { throw new ProviderError('PROVIDER_HTTP_401', 401); },
  };
  const healthyGemini = {
    id: 'gemini',
    model: 'gemini-2.5-flash',
    configured: true,
    transcribe: async () => 'שלום מהמנוע החלופי',
  };
  const result = await processRecording(
    validateInput({ ...source, providers: ['elevenlabs'] }, ['elevenlabs', 'gemini']),
    { adapters: [failingElevenLabs, healthyGemini], judge: noJudge },
  );
  assert.equal(result.output, 'שלום מהמנוע החלופי');
  assert.ok(result.warnings.includes('FALLBACK_PROVIDER_USED'));
});

test('multi-segment WAV with speech in early chunks and EMPTY_TRANSCRIPT on silent tail preserves speech without retrying or fallback', async () => {
  const wav = makeSpeechAndSilenceWav(96000);
  const segments = splitWavIntoSegments(wav, 32000);
  assert.ok(segments.length >= 3);

  let primaryCalls = 0;
  let fallbackCalls = 0;
  const primary = {
    id: 'elevenlabs',
    model: 'scribe_v3',
    configured: true,
    transcribe: async () => {
      const idx = primaryCalls++;
      if (idx >= segments.length - 1) throw new ProviderError('EMPTY_TRANSCRIPT');
      return `chunk-${idx + 1}`;
    },
  };
  const fallback = {
    id: 'gemini',
    model: 'gemini-3.5-transcribe',
    configured: true,
    transcribe: async () => {
      fallbackCalls++;
      return 'should-not-run';
    },
  };
  const result = await processRecording(
    validateInput({ requestId: 'silent-tail-chunk-test', audioBuffer: wav, mimeType: 'audio/wav', providers: ['elevenlabs'] }, ['elevenlabs', 'gemini']),
    { adapters: [primary, fallback], judge: noJudge },
    { maxSegmentPcmBytes: 32000 },
  );
  assert.equal(primaryCalls, segments.length);
  assert.equal(fallbackCalls, 0);
  assert.ok(result.output.startsWith('chunk-1 chunk-2'));
  assert.equal(result.candidates[0].error, undefined);
});

test('multi-segment WAV where every chunk throws EMPTY_TRANSCRIPT reports EMPTY_TRANSCRIPT under ALL_PROVIDERS_FAILED', async () => {
  const wav = makeSpeechAndSilenceWav(96000);
  const allSilent = {
    id: 'elevenlabs',
    model: 'scribe_v3',
    configured: true,
    transcribe: async () => { throw new ProviderError('EMPTY_TRANSCRIPT'); },
  };
  await assert.rejects(
    processRecording(
      validateInput({ requestId: 'all-silent-chunks-test', audioBuffer: wav, mimeType: 'audio/wav', providers: ['elevenlabs'] }, ['elevenlabs']),
      { adapters: [allSilent], judge: noJudge },
      { maxSegmentPcmBytes: 32000 },
    ),
    err => err instanceof ProviderError
      && err.code === 'ALL_PROVIDERS_FAILED'
      && err.providerErrors?.[0]?.error === 'EMPTY_TRANSCRIPT',
  );
});

function makeSimplePcmWav(pcmBytes, sampleRate = 16000) {
  const buf = Buffer.alloc(44 + pcmBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + pcmBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(pcmBytes, 40);
  for (let i = 44; i < buf.length; i += 2) {
    buf.writeInt16LE(((i - 44) % 32) * 300, i);
  }
  return buf;
}

test('audioFilePath streams full WAV directly to ElevenLabs while chunking Gemini on disk', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const tmpFile = path.join(os.tmpdir(), `tb-stream-test-${Date.now()}.wav`);
  const wav = makeSimplePcmWav(96000);
  fs.writeFileSync(tmpFile, wav);
  try {
    let elevenCalls = 0;
    let elevenSawFilePath = false;
    let geminiCalls = 0;
    let geminiMaxChunkBytes = 0;

    const eleven = {
      id: 'elevenlabs',
      model: 'scribe_v3',
      configured: true,
      maxDirectBytes: 256 * 1024,
      transcribe: async (req) => {
        elevenCalls++;
        elevenSawFilePath = req.audioFilePath === tmpFile && req.audioSizeBytes === wav.length;
        return 'full stream text';
      },
    };
    const gemini = {
      id: 'gemini',
      model: 'gemini-3.5-transcribe',
      configured: true,
      maxDirectBytes: 32000,
      transcribe: async (req) => {
        geminiCalls++;
        assert.ok(Buffer.isBuffer(req.audio));
        assert.equal(req.audio.subarray(0, 4).toString('ascii'), 'RIFF');
        geminiMaxChunkBytes = Math.max(geminiMaxChunkBytes, req.audio.length);
        return `g-${geminiCalls}`;
      },
    };

    const validated = validateInput(
      { requestId: 'file-stream-1', audioFilePath: tmpFile, mimeType: 'audio/wav', providers: ['elevenlabs', 'gemini'] },
      ['elevenlabs', 'gemini'],
    );
    const result = await processRecording(validated, { adapters: [eleven, gemini], judge: noJudge });
    assert.equal(elevenCalls, 1);
    assert.equal(elevenSawFilePath, true);
    assert.ok(geminiCalls >= 3);
    assert.ok(geminiMaxChunkBytes <= 32044);
    assert.equal(result.output, 'full stream text');
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
});

test('long multi-hour transcript >25000 chars chunks Judge translation and preserves India/Sri Lanka/Philippines/custom languages', async () => {
  const paragraph = 'This is a spoken sentence from a long multi-hour lecture that continues smoothly across paragraphs. ';
  const longText = Array.from({ length: 280 }, (_, idx) => `[${idx}] ${paragraph}`).join('\n');
  assert.ok(longText.length > 25000);

  let judgeCalls = 0;
  const seenTargets = [];
  const seenSpoken = [];
  const longJudge = {
    configured: true,
    provider: 'sol',
    model: 'gpt-6.1-sol',
    resolve: async (data) => {
      judgeCalls++;
      seenSpoken.push(data.language);
      seenTargets.push(data.targetLanguage);
      const text = data.candidates[0].text;
      assert.ok(text.length <= 12500);
      return {
        transcript: text,
        output: `SI:${text}`,
        uncertainties: [],
        corrections: [],
      };
    },
  };

  const validated = validateInput(
    { ...source, mode: 'translate', language: 'Filipino / Tagalog', targetLanguage: 'Sinhala' },
    ['one', 'two'],
  );
  assert.equal(validated.language, 'fil');
  assert.equal(validated.targetLanguage, 'si');

  const result = await processRecording(validated, { adapters: [adapter('one', longText)], judge: longJudge });
  assert.ok(judgeCalls >= 3);
  assert.ok(seenSpoken.every((v) => v === 'fil'));
  assert.ok(seenTargets.every((v) => v === 'si'));
  assert.equal(result.transformed, true);
  assert.ok(result.output.startsWith('SI:[0]'));
  assert.ok(result.output.includes('[279]'));

  const customValidated = validateInput(
    { ...source, mode: 'translate', language: 'Hindi', targetLanguage: 'Sri Lankan Tamil' },
    ['one'],
  );
  assert.equal(customValidated.language, 'hi');
  assert.equal(customValidated.targetLanguage, 'Sri Lankan Tamil');
});
