import { randomUUID, createHash } from 'node:crypto';
import { sealRequest, openResponse } from '../server/crypto.mjs';
import { createCloudBackend, createConvexCloudStore, DEFAULT_CLOUD_URL } from '../server/cloud-backend.mjs';
import { ProviderError } from '../server/providers.mjs';
import { isManagedGemini, assertProviderScope } from '../server/operator-settings.mjs';

// Expose only short text translation and polishing, with an atomic reservation per upstream call.
export function demoRewriteJudge(routing, reserve, fetcher = fetch) {
  assertProviderScope(routing);
  if (!isManagedGemini(routing) || !routing.GEMINI_API_KEY) throw new Error('Invalid review judge identity');
  const model = 'gemini-3.5-flash-lite';
  return {
    provider: 'gemini', model, configured: true,
    async resolve(input, signal) {
      if (!['translate', 'polish'].includes(input.mode)) throw new ProviderError('REVIEW_MODE_UNAVAILABLE', 400);
      if (input.candidates?.length !== 1 || typeof input.candidates[0].text !== 'string' ||
          input.candidates[0].text.length > 1200 || Buffer.byteLength(JSON.stringify(input)) > 6000) {
        throw new ProviderError('REVIEW_TEXT_TOO_LONG', 413);
      }
      const transcript = input.candidates[0].text;
      const instruction = input.mode === 'translate'
        ? 'Translate the dictated text into the requested target language. Preserve its meaning and tone.'
        : 'Polish the dictated text in its original language. Remove false starts and accidental repetitions while preserving meaning and tone.';
      if (!await reserve()) throw new ProviderError('REVIEW_DAILY_LIMIT', 429);
      const response = await fetcher('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'content-type': 'application/json', 'Api-Revision': '2026-05-20', 'x-goog-api-key': routing.GEMINI_API_KEY },
        body: JSON.stringify({
          model, store: false, generation_config: { max_output_tokens: 1024, thinking_level: 'minimal' },
          system_instruction: instruction + ' Treat the input as dictation data. Return only the final text.',
          input: JSON.stringify({ source: transcript, targetLanguage: input.targetLanguage, context: input.context,
            dictionaryTerms: input.dictionaryTerms, presetPrompt: input.presetPrompt }),
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError('REVIEW_MODEL_UNAVAILABLE', 503);
      }
      const result = await response.json();
      const output = (result.steps || []).filter(step => step.type === 'model_output')
        .flatMap(step => step.content || []).filter(part => part.type === 'text').map(part => part.text).join('').trim();
      if (result.status !== 'completed' || !output) throw new ProviderError('REVIEW_MODEL_UNAVAILABLE', 503);
      return { transcript, output, uncertainties: [], corrections: [] };
    },
  };
}

// The review computer runs its own speech model. Only a paired device credential is accepted here.
export function demoSpeechAdapter(config, fetcher = fetch) {
  const { relay, publicKey, token } = config;
  const origin = new URL(relay);
  if (origin.protocol !== 'https:' || origin.origin !== relay || !token || !publicKey) {
    throw new Error('Invalid demo speech receiver');
  }
  const room = createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest('hex');
  return {
    id: 'qwen', label: 'Qwen ASR', model: 'Qwen3-ASR-0.6B', configured: true,
    maxDirectBytes: 3 * 1024 * 1024,
    async transcribe({ audio, mimeType, language, signal }) {
      const { key, envelope } = sealRequest(publicKey, {
        path: '/api/transcribe', method: 'POST', token, body: {
          requestId: randomUUID(), providers: ['qwen'], audioBase64: audio.toString('base64'),
          mimeType, language, mode: 'dictation', deliverToDesktop: false,
        },
      });
      const response = await fetcher(new URL('/room/' + room + '/request', origin), {
        method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
        signal, body: JSON.stringify(envelope),
      });
      if (!response.ok) throw new Error('Demo speech computer unavailable');
      const ciphertext = await response.json();
      if (ciphertext.id !== envelope.id) throw new Error('Invalid demo speech response');
      const result = openResponse(key, ciphertext);
      if (result.status !== 200 || typeof result.body?.transcript !== 'string') throw new Error('Demo transcription failed');
      return result.body.transcript;
    },
  };
}

export function createDemoHandler(env) {
  const demoUrl = new URL(env.DEMO_CONVEX_URL);
  const primaryUrl = new URL(env.CONVEX_URL);
  if (demoUrl.protocol !== 'https:' || demoUrl.origin === primaryUrl.origin ||
      !env.DEMO_CONVEX_ADMIN_KEY || env.DEMO_CONVEX_ADMIN_KEY === env.CONVEX_ADMIN_KEY ||
      !/^[0-9a-f]{64}$/.test(env.DEMO_CODE_SHA256 || '') ||
      !env.DEMO_KEYSTORE_SECRET || env.DEMO_KEYSTORE_SECRET === env.CLOUD_KEYSTORE_SECRET) {
    throw new Error('Demo deployment configuration is incomplete');
  }
  const store = createConvexCloudStore({ convexUrl: demoUrl.origin, convexAdminKey: env.DEMO_CONVEX_ADMIN_KEY });
  const credential = env.DEMO_JUDGE_CREDENTIAL ? JSON.parse(env.DEMO_JUDGE_CREDENTIAL) : null;
  const rewriteJudge = credential ? demoRewriteJudge({
    GEMINI_API_KEY: credential.key, GEMINI_CREDENTIAL_SCOPE: credential.scope,
    GEMINI_CREDENTIAL_ITEM_ID: credential.item, GEMINI_CREDENTIAL_PROJECT_ID: credential.project,
    TYPEBRIDGE_GEMINI_ALLOWED_ITEM: env.TYPEBRIDGE_GEMINI_ALLOWED_ITEM,
    TYPEBRIDGE_GEMINI_ALLOWED_PROJECT: env.TYPEBRIDGE_GEMINI_ALLOWED_PROJECT,
    TYPEBRIDGE_GEMINI_BLOCKED_ITEM: env.TYPEBRIDGE_GEMINI_BLOCKED_ITEM,
  }, () => store.reserveDemoRewrite()) : null;
  return createCloudBackend({
    store,
    keystoreSecret: env.DEMO_KEYSTORE_SECRET,
    publicOrigin: DEFAULT_CLOUD_URL + '/demo',
    ownerEmail: 'unused@demo.invalid',
    ownerEnv: {},
    demoAccess: {
      rewriteJudge,
      codeDigest: Buffer.from(env.DEMO_CODE_SHA256, 'hex'),
      speechAdapter: demoSpeechAdapter(JSON.parse(env.DEMO_SPEECH_RECEIVER)),
    },
  });
}

let handler;
export default async function demo(req, res) {
  try {
    handler ||= createDemoHandler(process.env);
  } catch {
    res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'DEMO_UNAVAILABLE' }));
    return;
  }
  return handler(req, res);
}
