import { randomUUID } from 'node:crypto';
import { ProviderError } from './providers.mjs';
import { resolveLanguageMeta } from './languages.mjs';
import { cleanDictationText, normalizeCasualStyle } from './casual-clean.mjs';

const MAX_PENDING_OUTBOUND_BYTES = 4 * 1024 * 1024;
const SESSION_IDLE_TTL_MS = 90_000;
const SILENCE_PAD_PCM_B64 = Buffer.alloc(3200).toString('base64'); // 100ms at 16kHz 16-bit mono

// Match Android SpeechCoverage. An apparently fluent final sentence can omit
// an entire second language. Compare word times with energy in 20 ms windows,
// allowing 320 ms on each side for alignment and 240 ms for bumps or breaths.
class SpeechCoverage {
  windows = [];
  count = 0;
  energy = 0;
  coveredThrough = 0;
  valid = true;
  hasWord = false;

  add(pcm) {
    if (pcm.length % 2) this.valid = false;
    for (let i = 0; i + 1 < pcm.length; i += 2) {
      this.energy += Math.abs(pcm.readInt16LE(i));
      if (++this.count === 320) {
        this.windows.push(this.energy >= 300 * 320);
        this.count = this.energy = 0;
      }
    }
  }

  checkGap(until) {
    let missed = 0;
    for (let i = this.coveredThrough; i < until; i++) {
      if (this.windows[i] && ++missed > 12) {
        this.valid = false;
        return;
      }
    }
  }

  account(words) {
    let timed = false;
    for (const word of Array.isArray(words) ? words : []) {
      if (word?.type !== 'word') continue;
      const { start, end } = word;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start
          || end * 50 > this.windows.length + 50) {
        this.valid = false;
        return;
      }
      this.checkGap(Math.floor(start * 50) - 16);
      this.coveredThrough = Math.max(this.coveredThrough, Math.ceil(end * 50) + 16);
      timed = this.hasWord = true;
    }
    if (!timed) this.valid = false;
  }

  complete() {
    this.checkGap(this.windows.length);
    return this.valid && this.hasWord;
  }
}

export function createLiveStreamManager({
  getApiKey,
  WebSocketImpl = globalThis.WebSocket,
  wsBaseUrl = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime',
  defaultModel = 'scribe_v3_live',
  now = Date.now,
} = {}) {
  const sessions = new Map();

  function reapStaleSessions() {
    const cutoff = now() - SESSION_IDLE_TTL_MS;
    for (const [id, session] of sessions.entries()) {
      if (session.lastActivityAt < cutoff) {
        closeSessionInternal(session);
        sessions.delete(id);
      }
    }
  }

  function closeSessionInternal(session) {
    if (!session || session.closed) return;
    session.closed = true;
    try {
      session.ws?.close();
    } catch {
      // Ignore WebSocket close errors.
    }
    if (session.finishResolver) {
      const resolve = session.finishResolver;
      session.finishResolver = null;
      resolve();
    }
  }

  function resolveElevenLabsLang(language) {
    if (!language || language === 'auto') return '';
    const langMeta = resolveLanguageMeta(language);
    if (!langMeta?.elevenlabsCode) return '';
    return /^[a-z]{2,3}$/.test(langMeta.code) ? langMeta.code : langMeta.elevenlabsCode;
  }

  function startSession({ language = 'en', casualStyle = 'casual', model = '', syncScope = null,
    processingScope = null, ticket = '', checkScope = () => {} } = {}) {
    reapStaleSessions();
    checkScope();
    const apiKey = !ticket && typeof getApiKey === 'function' ? String(getApiKey() || '').trim() : '';
    if (!apiKey && !ticket) {
      throw new ProviderError('NO_PROVIDERS_CONFIGURED', 503);
    }
    if (typeof WebSocketImpl !== 'function') {
      throw new ProviderError('LIVE_WEBSOCKET_UNAVAILABLE', 503);
    }

    const activeModel = (typeof model === 'string' && /^[a-zA-Z0-9._-]+$/.test(model.trim()))
      ? model.trim()
      : defaultModel;
    const style = normalizeCasualStyle(casualStyle, 'casual');
    const langCode = resolveElevenLabsLang(language);

    const params = new URLSearchParams({
      model_id: activeModel,
      audio_format: 'pcm_16000',
      commit_strategy: 'manual',
      include_timestamps: 'true',
      no_verbatim: style === 'verbatim' ? 'false' : 'true',
    });
    if (langCode) params.set('language_code', langCode);
    if (ticket) params.set('token', ticket);

    const sessionId = 'live-' + randomUUID();
    const ws = new WebSocketImpl(`${wsBaseUrl}?${params.toString()}`, {
      headers: ticket ? {} : { 'xi-api-key': apiKey },
    });

    const session = {
      id: sessionId,
      syncScope,
      processingScope,
      checkScope,
      ws,
      model: activeModel,
      language: language || 'auto',
      casualStyle: style,
      startedAt: now(),
      lastActivityAt: now(),
      open: false,
      closed: false,
      finishing: false,
      commitsAfterFinish: 0,
      committedSegments: [],
      coverage: new SpeechCoverage(),
      currentPartial: '',
      pendingFrames: [],
      pendingBytes: 0,
      error: null,
      finishResolver: null,
      getRawText() {
        return [...this.committedSegments, this.currentPartial].filter(Boolean).join(' ').trim();
      },
      getPreviewText() {
        const raw = this.getRawText();
        return raw ? cleanDictationText(raw, this.casualStyle) : '';
      },
    };

    const flushPending = () => {
      if (!session.open || session.closed) return;
      if (!scopeValid(session)) return;
      while (session.pendingFrames.length > 0) {
        const frame = session.pendingFrames.shift();
        try {
          session.ws.send(frame);
        } catch {
          session.error = new ProviderError('PROVIDER_NETWORK_ERROR', 502);
          closeSessionInternal(session);
          return;
        }
      }
      session.pendingBytes = 0;
    };

    ws.addEventListener('open', () => {
      session.open = true;
      session.lastActivityAt = now();
      flushPending();
    });

    ws.addEventListener('message', (ev) => {
      session.lastActivityAt = now();
      let msg = null;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const type = String(msg?.message_type || msg?.type || '');
      if (type === 'partial_transcript') {
        session.currentPartial = String(msg.text || '').trim();
        return;
      }
      // The plain commit is followed by the same text with alignment data.
      if (type === 'committed_transcript_with_timestamps') {
        const seg = String(msg.text || '').trim();
        if (seg) {
          session.coverage.account(msg.words);
          session.committedSegments.push(seg);
        }
        session.currentPartial = '';
        if (session.finishing && seg) {
          session.commitsAfterFinish += 1;
          if (session.finishResolver) {
            const resolve = session.finishResolver;
            session.finishResolver = null;
            resolve();
          }
        }
        return;
      }
      if (msg?.error || type.includes('error') || type === 'quota_exceeded') {
        const statusHint = type === 'auth_error' ? 'PROVIDER_HTTP_401'
          : type === 'quota_exceeded' ? 'PROVIDER_HTTP_402'
          : 'PROVIDER_FAILED';
        session.error = new ProviderError(statusHint, 502);
        closeSessionInternal(session);
      }
    });

    ws.addEventListener('error', () => {
      if (!session.error) session.error = new ProviderError('PROVIDER_NETWORK_ERROR', 502);
      closeSessionInternal(session);
    });

    ws.addEventListener('close', () => {
      if (!session.closed && !session.commitsAfterFinish && !session.error) {
        session.error = new ProviderError('LIVE_INCOMPLETE', 502);
      }
      closeSessionInternal(session);
    });

    sessions.set(sessionId, session);
    return { sessionId, model: activeModel };
  }

  function scopeValid(session) {
    try {
      session.checkScope();
      return true;
    } catch {
      session.error = new ProviderError('PROVIDER_SELECTION_CHANGED', 409);
      closeSessionInternal(session);
      return false;
    }
  }

  function sendFrame(session, payloadObj) {
    if (!scopeValid(session)) return;
    const json = JSON.stringify(payloadObj);
    if (session.open && !session.closed && (session.ws.bufferedAmount || 0) < MAX_PENDING_OUTBOUND_BYTES) {
      try {
        session.ws.send(json);
      } catch {
        session.error = new ProviderError('PROVIDER_NETWORK_ERROR', 502);
        closeSessionInternal(session);
      }
      return;
    }
    if (!session.open && !session.closed && session.pendingBytes + json.length <= MAX_PENDING_OUTBOUND_BYTES) {
      session.pendingFrames.push(json);
      session.pendingBytes += json.length;
    } else if (!session.closed) {
      session.error = new ProviderError('LIVE_BACKPRESSURE', 502);
      closeSessionInternal(session);
    }
  }

  function pushChunk(sessionId, { pcmBase64 = '' } = {}) {
    const session = sessions.get(sessionId);
    if (!session) throw new ProviderError('LIVE_SESSION_NOT_FOUND', 404);
    session.lastActivityAt = now();
    if (typeof pcmBase64 === 'string' && pcmBase64.length > 0 && !session.closed && !session.finishing) {
      session.coverage.add(Buffer.from(pcmBase64, 'base64'));
      sendFrame(session, {
        message_type: 'input_audio_chunk',
        audio_base_64: pcmBase64,
        sample_rate: 16000,
      });
    }
    if (session.error?.code === 'PROVIDER_SELECTION_CHANGED') throw session.error;
    return {
      ok: !session.error && !session.closed && !session.finishing,
      sessionId,
      connected: session.open && !session.closed,
      previewText: session.getPreviewText(),
      partialText: session.currentPartial,
      committedCount: session.committedSegments.length,
      ...(session.error ? { error: session.error.code } : {}),
    };
  }

  async function finishSession(sessionId, { tailPcmBase64 = '', waitMs = 1500 } = {}) {
    const session = sessions.get(sessionId);
    if (!session) throw new ProviderError('LIVE_SESSION_NOT_FOUND', 404);
    if (session.finishing) throw new ProviderError('LIVE_ALREADY_FINISHING', 409);
    session.lastActivityAt = now();
    session.finishing = true;

    let commitAudioB64 = SILENCE_PAD_PCM_B64;
    if (typeof tailPcmBase64 === 'string' && tailPcmBase64.length > 0) {
      const tailBuf = Buffer.from(tailPcmBase64, 'base64');
      session.coverage.add(tailBuf);
      commitAudioB64 = Buffer.concat([tailBuf, Buffer.alloc(3200)]).toString('base64');
    }

    if (!session.closed) {
      sendFrame(session, {
        message_type: 'input_audio_chunk',
        audio_base_64: commitAudioB64,
        sample_rate: 16000,
        commit: true,
      });

      const boundedWait = Math.max(100, Math.min(4000, Number(waitMs) || 1500));
      if (session.commitsAfterFinish === 0 && !session.closed && !session.error) {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (session.finishResolver === onDone) session.finishResolver = null;
            resolve();
          }, boundedWait);
          function onDone() {
            clearTimeout(timer);
            resolve();
          }
          session.finishResolver = onDone;
        });
      }
    }

    closeSessionInternal(session);
    sessions.delete(sessionId);

    const rawText = session.getRawText();
    if (session.error) throw session.error;
    session.checkScope();
    if (!session.commitsAfterFinish || session.currentPartial) throw new ProviderError('LIVE_INCOMPLETE', 502);
    if (!session.coverage.complete()) throw new ProviderError('LIVE_REQUIRES_FULL', 409);
    return {
      rawText,
      syncScope: session.syncScope,
      processingScope: session.processingScope,
      cleanedText: rawText ? cleanDictationText(rawText, session.casualStyle) : '',
      model: session.model,
      casualStyle: session.casualStyle,
      latencyMs: Math.max(1, now() - session.startedAt),
    };
  }

  function cancelSession(sessionId) {
    const session = sessions.get(sessionId);
    if (session) {
      closeSessionInternal(session);
      sessions.delete(sessionId);
    }
    return { ok: true };
  }

  function closeAll() {
    for (const session of sessions.values()) {
      closeSessionInternal(session);
    }
    sessions.clear();
  }

  return {
    startSession,
    pushChunk,
    finishSession,
    cancelSession,
    closeAll,
  };
}
