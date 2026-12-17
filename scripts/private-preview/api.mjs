// Entry point for a separate, protected Preview project only. No store, sync or delivery.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createProviders, ProviderError } from '../../server/providers.mjs';
import { processRecording, validateInput } from '../../server/pipeline.mjs';
import { validateRewrite, rewriteText } from '../../server/rewrite.mjs';
import { mobileSpeech } from '../../server/speech-review.mjs';

function authorize(req, env) {
  const expiry = Date.parse(env.PREVIEW_EXPIRES_AT);
  if (env.VERCEL_ENV !== 'preview' || !Number.isFinite(expiry) || expiry <= Date.now()) return false;
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return false;
  const digest = createHash('sha256').update(token).digest();
  return (env.PREVIEW_DEVICE_DIGESTS || '').split(',').some(hex =>
    /^[a-f0-9]{64}$/.test(hex) && timingSafeEqual(Buffer.from(hex, 'hex'), digest));
}

async function dispatch(req, registry) {
  const url = new URL(req.url, 'https://preview.invalid');
  const path = url.pathname === '/api/index' ? '/api/' + url.searchParams.get('route') : url.pathname;
  if (path === '/api/status' && req.method === 'GET') {
    return { privatePreview: true, desktop: { connected: false }, targets: [],
      providers: registry.adapters.map(({ id, configured, model, label }) => ({ id, configured, model, label })),
      judge: { configured: registry.judge.configured, provider: registry.judge.provider, model: registry.judge.model } };
  }
  if (req.method !== 'POST') throw new ProviderError('NOT_FOUND', 404);
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new ProviderError('INVALID_REQUEST', 400);
  const input = req.body;
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.deliverToDesktop) throw new ProviderError('INVALID_REQUEST', 400);
  if (path === '/api/speech/ticket' || path === '/api/speech/resolve') return mobileSpeech(path, input, registry);
  if (path === '/api/rewrite') return rewriteText(validateRewrite(input), registry, { timeoutMs: 48000 });
  if (path === '/api/transcribe') {
    // Only the bytes in the authenticated request are valid input. No paths, links or external storage.
    const { requestId, audioBase64, mimeType, mode, language, targetLanguage, context, providers } = input;
    if (typeof audioBase64 !== 'string' || !audioBase64 || input.audioSourceUrl || input.audioFilePath || input.audioBuffer) {
      throw new ProviderError('INVALID_AUDIO', 400);
    }
    const params = validateInput({ requestId, audioBase64, mimeType, mode, language, targetLanguage, context, providers },
      registry.adapters.map(adapter => adapter.id));
    return processRecording(params, registry, { timeoutMs: 48000, judgeTimeoutMs: 48000, signal: AbortSignal.timeout(55000) });
  }
  throw new ProviderError('NOT_FOUND', 404);
}

export function createPreviewHandler(env, registryFactory = createProviders) {
  return async function preview(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (!authorize(req, env)) throw new ProviderError('UNAUTHORIZED', 401);
      const result = await dispatch(req, registryFactory(env));
      res.statusCode = 200;
      res.end(JSON.stringify(result));
    } catch (error) {
      const known = error instanceof ProviderError;
      res.statusCode = known ? error.status : 502;
      res.end(JSON.stringify({ error: known ? error.code : 'PROCESSING_FAILED' }));
    }
  };
}

export default createPreviewHandler(process.env);
