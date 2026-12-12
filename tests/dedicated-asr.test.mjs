import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviders } from '../server/providers.mjs';

test('dedicated Gemini transcription uses Interactions with audio and verbatim mode', async () => {
  const registry = createProviders({ GEMINI_API_KEY: 'test', GEMINI_CREDENTIAL_SCOPE: 'personal',
    GEMINI_CREDENTIAL_ITEM_ID: 'sample-item', GEMINI_CREDENTIAL_PROJECT_ID: 'sample-project',
    TYPEBRIDGE_GEMINI_ALLOWED_ITEM: 'sample-item', TYPEBRIDGE_GEMINI_ALLOWED_PROJECT: 'sample-project',
  }, async (url, request) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    const body = JSON.parse(request.body);
    assert.equal(body.model, 'gemini-3.5-transcribe');
    assert.equal(body.store, false);
    assert.deepEqual(body.generation_config.transcription_config.mode, { type: 'verbatim' });
    assert.deepEqual(body.generation_config.transcription_config.language_codes, ['he-IL']);
    assert.equal(body.input[0].type, 'audio');
    assert.equal(body.input[0].mime_type, 'audio/wav');
    return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'שלום שי' }] }] });
  });
  assert.equal(await registry.adapters[0].transcribe({ audio: Buffer.from('wav'), mimeType: 'audio/wav', language: 'he', context: '' }), 'שלום שי');
});

test('latest Qwen adapter uses native ASR response and explicit workspace endpoint', async () => {
  const registry = createProviders({ QWEN_API_KEY: 'test', QWEN_API_URL: 'https://workspace.ap-southeast-1.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation' }, async (url, request) => {
    assert.ok(url.includes('/services/aigc/multimodal-generation/generation'));
    const body = JSON.parse(request.body);
    assert.equal(body.model, 'qwen-audio-3.1-asr-flash');
    assert.equal(body.input.messages[0].content[0].type, 'input_audio');
    assert.equal(body.parameters.format, 'wav');
    return Response.json({ output: { sentence: { text: 'hello' } } });
  });
  assert.equal(await registry.adapters.find(adapter => adapter.id === 'qwen').transcribe({ audio: Buffer.from('wav'), mimeType: 'audio/wav' }), 'hello');
});

test('Qwen identifies Android M4A audio and accepts the documented sentence list', async () => {
  const registry = createProviders({ QWEN_API_KEY: 'test', QWEN_API_URL: 'https://workspace.ap-southeast-1.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation' }, async (url, request) => {
    const body = JSON.parse(request.body);
    assert.equal(body.parameters.format, 'm4a');
    assert.ok(body.input.messages[0].content[0].input_audio.data.startsWith('data:audio/mp4;base64,'));
    return Response.json({ output: { sentences: [{ text: 'Hello.' }, { text: 'Another sentence.' }] } });
  });
  assert.equal(await registry.adapters.find(item => item.id === 'qwen').transcribe({ audio: Buffer.from('audio'), mimeType: 'audio/mp4' }), 'Hello. Another sentence.');
});

test('ElevenLabs adapter defaults to scribe_v3 and sends expected multipart payload', async () => {
  const registry = createProviders({ ELEVENLABS_API_KEY: 'test-eleven-key' }, async (url, request) => {
    assert.equal(url, 'https://api.elevenlabs.io/v1/speech-to-text');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers['xi-api-key'], 'test-eleven-key');
    assert.ok(request.body instanceof FormData);
    assert.equal(request.body.get('model_id'), 'scribe_v3');
    assert.equal(request.body.get('tag_audio_events'), 'false');
    assert.equal(request.body.get('no_verbatim'), 'true');
    assert.equal(request.body.get('timestamps_granularity'), 'none');
    assert.equal(request.body.get('language_code'), 'he');
    assert.ok(request.body.get('file') instanceof Blob);
    return Response.json({ text: 'שלום בדיקה' });
  });
  const adapter = registry.adapters.find(item => item.id === 'elevenlabs');
  assert.equal(adapter.label, 'ElevenLabs Scribe v3');
  assert.equal(adapter.model, 'scribe_v3');
  assert.equal(await adapter.transcribe({ audio: Buffer.from('audio'), mimeType: 'audio/mp4', language: 'he' }), 'שלום בדיקה');
});
