import { ProviderError } from './providers.mjs';
import { validateRewrite, rewriteText } from './rewrite.mjs';

// Never publish an interim hypothesis, even if it looks like a complete sentence.
const scripts = [/\p{Script=Hebrew}/u, /\p{Script=Latin}/u, /\p{Script=Han}/u,
  /\p{Script=Arabic}/u, /\p{Script=Cyrillic}/u, /\p{Script=Devanagari}/u,
  /\p{Script=Hangul}/u, /[\p{Script=Hiragana}\p{Script=Katakana}]/u];

export function liveRisk(text) {
  if (typeof text !== 'string' || !text.trim() || !/[\p{L}\p{N}]/u.test(text) || text.length > 64000) return 'empty_or_long';
  if (/\uFFFD|\[(?:unclear|inaudible|noise|music|silence|לא ברור)\]|<unk>|[?？]{4,}|(\p{L})\1{5,}/iu.test(text)
      || /(?:^|\s)([\p{L}\p{N}]{2,})(?:\s+\1){3,}(?:\s|$)/iu.test(text)) return 'unclear';
  if (scripts.filter(re => re.test(text)).length > 1) return 'mixed';
  return '';
}

export async function reviewLiveText(text, registry) {
  const risk = liveRisk(text);
  if (risk) return { accepted: false, reason: risk };
  if (!registry.scoreSpeech) return { accepted: true, reason: 'local' };
  try {
    const scores = await registry.scoreSpeech(text, AbortSignal.timeout(1100));
    if (![scores?.clear, scores?.single].every(p => Number.isFinite(p) && p >= 0 && p <= 1)) {
      return { accepted: false, reason: 'unavailable' };
    }
    if (scores.single < 0.8) return { accepted: false, reason: 'mixed' };
    if (scores.clear < 0.8) return { accepted: false, reason: 'unclear' };
    return { accepted: true, reason: 'decision' };
  } catch {
    return { accepted: false, reason: 'unavailable' };
  }
}

// These routes are shared by authenticated hosted devices and paired phones.
// The response never conveys a reusable provider key or writes desktop history.
export async function mobileSpeech(path, input, registry) {
  if (path === '/api/speech/ticket') {
    if (!registry.speechTicket) throw new ProviderError('LIVE_UNAVAILABLE', 503);
    const token = await registry.speechTicket(AbortSignal.timeout(4000));
    if (typeof token !== 'string' || !token) throw new ProviderError('LIVE_UNAVAILABLE', 503);
    return { token, model: 'scribe_v3_live' };
  }
  if (path !== '/api/speech/resolve') throw new ProviderError('NOT_FOUND', 404);
  if (!input || !['dictation', 'translate', 'polish'].includes(input.mode)
      || typeof input.text !== 'string' || input.text.length > 64000) throw new ProviderError('INVALID_REQUEST', 400);
  if (input.committed !== true || !input.text.trim()) return { accepted: false, reason: 'incomplete' };
  const params = validateRewrite({ ...input, mode: input.mode === 'dictation' ? 'polish' : input.mode });
  const verdict = await reviewLiveText(input.text, registry);
  if (!verdict.accepted) return verdict;
  let result = { output: input.text, needsReview: false, uncertainties: [], corrections: [] };
  if (input.mode !== 'dictation') {
    try {
      result = await rewriteText(params, registry, { timeoutMs: 45000 });
    } catch (error) {
      // Keep a valid dictation, but never label or deliver the source as a translation.
      if (!(error instanceof ProviderError) || error.code === 'PROVIDER_SELECTION_CHANGED') throw error;
      return { requestId: params.requestId, mode: input.mode, accepted: true, output: input.text,
        transcript: input.text, transformed: false, needsReview: true, live: true, reason: 'rewrite_failed' };
    }
  }
  return { ...result, requestId: params.requestId, mode: input.mode, accepted: true,
    transcript: input.text, transformed: true, live: true, reason: verdict.reason };
}
