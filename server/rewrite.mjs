import { createHash } from 'node:crypto';
import { ProviderError } from './providers.mjs';
import { validateLanguageInput } from './languages.mjs';
import { resolveJudgeForLongText } from './pipeline.mjs';

export const MAX_REWRITE_TEXT_LENGTH = 2_000_000;
export const MAX_REWRITE_OUTPUT_LENGTH = 4_000_000;

export function validateRewrite(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ProviderError('INVALID_REQUEST', 400);
  const {
    requestId, text, mode = 'polish', language = 'auto', targetLanguage = 'en',
    context = '', presetId = '', presetPrompt = '', appContext = null, dictionaryTerms = [], translationEngine = '',
  } = input;
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(requestId)) throw new ProviderError('INVALID_REQUEST_ID', 400);
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_REWRITE_TEXT_LENGTH) throw new ProviderError('INVALID_TEXT', 400);
  if (!['polish', 'translate', 'command'].includes(mode)) throw new ProviderError('INVALID_MODE', 400);
  const validLanguage = validateLanguageInput(language, { allowAuto: true });
  const validTargetLanguage = validateLanguageInput(targetLanguage, { allowAuto: false });
  if (!validLanguage || !validTargetLanguage) throw new ProviderError('INVALID_LANGUAGE', 400);
  if (typeof context !== 'string' || context.length > 2000) throw new ProviderError('INVALID_CONTEXT', 400);
  // A text-only operation can never request or enqueue desktop insertion.
  if (input.deliverToDesktop === true) throw new ProviderError('REVIEW_REQUIRED', 400);
  const cleanPresetId = typeof presetId === 'string' ? presetId.slice(0, 80) : '';
  const cleanPresetPrompt = typeof presetPrompt === 'string' ? presetPrompt.slice(0, 1200) : '';
  if (translationEngine !== '' && (mode !== 'translate' || translationEngine !== 'qwen-mt-flash')) {
    throw new ProviderError('INVALID_TRANSLATION_ENGINE', 400);
  }
  const cleanAppContext = appContext && typeof appContext === 'object' && !Array.isArray(appContext) ? appContext : null;
  const cleanDictionary = Array.isArray(dictionaryTerms) ? dictionaryTerms.slice(0, 100) : [];
  return {
    requestId, text, mode, language: validLanguage, targetLanguage: validTargetLanguage, context,
    presetId: cleanPresetId, presetPrompt: cleanPresetPrompt, appContext: cleanAppContext, dictionaryTerms: cleanDictionary,
    translationEngine,
    fingerprint: createHash('sha256').update(JSON.stringify({ type: 'rewrite', text, mode, language: validLanguage, targetLanguage: validTargetLanguage, context, presetId: cleanPresetId, presetPrompt: cleanPresetPrompt, translationEngine })).digest('hex'),
  };
}

export async function rewriteText(input, registry, { timeoutMs = 600000, signal, postTransform } = {}) {
  if (input.mode === 'translate' && input.translationEngine === 'qwen-mt-flash') {
    if (!registry.translateQwen) throw new ProviderError('TRANSLATION_UNAVAILABLE', 503);
    if (input.text.length > 9000) throw new ProviderError('INVALID_TEXT', 400);
    const started = performance.now();
    const limit = AbortSignal.timeout(Math.min(timeoutMs, 16000));
    let output;
    try {
      output = await registry.translateQwen(input, signal ? AbortSignal.any([signal, limit]) : limit);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(limit.aborted ? 'REWRITE_TIMEOUT' : 'REWRITE_FAILED', 502);
    }
    if (!output?.trim() || output.length > MAX_REWRITE_OUTPUT_LENGTH) throw new ProviderError('REWRITE_FAILED', 502);
    return { requestId: input.requestId, mode: input.mode, original: input.text,
      output: output.replace(/[\u2013\u2014]/g, '-'), uncertainties: [], corrections: [], needsReview: false,
      latencyMs: Math.round(performance.now() - started), judge: { provider: 'qwen', model: 'qwen-mt-flash' } };
  }
  if (!registry.judge.configured) throw new ProviderError('JUDGE_NOT_CONFIGURED', 503);
  const started = performance.now();
  let timedOut = false;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const onTimeout = () => { timedOut = true; };
  timeoutSignal.addEventListener('abort', onTimeout, { once: true });
  const deadline = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
  let result;
  try {
    result = await resolveJudgeForLongText(registry.judge, {
      candidates: [{ provider: 'edited-draft', text: input.text }], mode: input.mode,
      language: input.language, targetLanguage: input.targetLanguage, context: input.context,
      ...(input.presetPrompt ? { presetPrompt: input.presetPrompt } : {}),
      ...(input.appContext ? { appContext: input.appContext } : {}),
      ...(input.dictionaryTerms?.length ? { dictionaryTerms: input.dictionaryTerms } : {}),
    }, { timeoutMs, signal: deadline, requireTranscript: false });
  } catch (error) {
    if (error instanceof ProviderError && ['REVIEW_DAILY_LIMIT', 'REVIEW_TEXT_TOO_LONG', 'REVIEW_MODE_UNAVAILABLE', 'REVIEW_MODEL_UNAVAILABLE'].includes(error.code)) throw error;
    if (error?.message === 'Invalid judge response') {
      throw new ProviderError('REWRITE_FAILED', 502);
    }
    throw new ProviderError(timedOut || deadline.aborted ? 'REWRITE_TIMEOUT' : 'REWRITE_FAILED', 502);
  } finally {
    timeoutSignal.removeEventListener('abort', onTimeout);
  }
  if (deadline.aborted) throw new ProviderError('REWRITE_TIMEOUT', 502);
  if (typeof result?.output !== 'string' || !result.output.trim() || result.output.length > MAX_REWRITE_OUTPUT_LENGTH
      || !Array.isArray(result.uncertainties) || result.uncertainties.some(item => typeof item !== 'string')
      || !Array.isArray(result.corrections) || result.corrections.some(item => typeof item !== 'string')) {
    throw new ProviderError('REWRITE_FAILED', 502);
  }
  const clean = text => text.replace(/[\u2013\u2014]/g, '-');
  let finalOutput = clean(result.output);
  if (typeof postTransform === 'function') finalOutput = clean(postTransform(finalOutput));
  return { requestId: input.requestId, mode: input.mode, original: input.text, output: finalOutput,
    uncertainties: result.uncertainties.map(clean), corrections: result.corrections.map(clean),
    needsReview: result.uncertainties.length > 0, latencyMs: Math.round(performance.now() - started),
    judge: { provider: registry.judge.provider, model: registry.judge.model } };
}
