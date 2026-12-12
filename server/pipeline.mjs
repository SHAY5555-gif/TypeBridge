import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { ProviderError } from './providers.mjs';
import { classifyAppStyle } from './workspace.mjs';
import { stripVoiceCommands } from './voice-commands.mjs';
import { validateLanguageInput } from './languages.mjs';
import { cleanDictationText, normalizeCasualStyle } from './casual-clean.mjs';

export const MIME_TYPES = new Set(['audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/webm', 'audio/ogg']);
export const MAX_AUDIO_BYTES = 512 * 1024 * 1024;
export const MAX_LOCAL_AUDIO_BYTES = Number.MAX_SAFE_INTEGER;
const IN_MEMORY_AUDIO_LOAD_LIMIT_BYTES = 32 * 1024 * 1024;
const DEFAULT_SEGMENT_PCM_BYTES = 4 * 1024 * 1024;
const FINGERPRINT_SAMPLE_BYTES = 64 * 1024;
const JUDGE_CHUNK_CHARS = 10000;

function fingerprintBuffer(buffer) {
  if (buffer.length <= FINGERPRINT_SAMPLE_BYTES * 2) {
    return createHash('sha256').update(buffer).digest('hex');
  }
  const hash = createHash('sha256');
  hash.update(String(buffer.length));
  hash.update(':');
  hash.update(buffer.subarray(0, FINGERPRINT_SAMPLE_BYTES));
  hash.update(buffer.subarray(buffer.length - FINGERPRINT_SAMPLE_BYTES));
  return hash.digest('hex');
}

function fingerprintFile(filePath, fileSize) {
  const hash = createHash('sha256');
  hash.update(String(fileSize));
  hash.update(':');
  const fd = openSync(filePath, 'r');
  try {
    const headLen = Math.min(fileSize, FINGERPRINT_SAMPLE_BYTES);
    const headBuf = Buffer.allocUnsafe(headLen);
    const headRead = readSync(fd, headBuf, 0, headLen, 0);
    hash.update(headBuf.subarray(0, headRead));
    if (fileSize > FINGERPRINT_SAMPLE_BYTES) {
      const tailLen = Math.min(fileSize - headLen, FINGERPRINT_SAMPLE_BYTES);
      const tailBuf = Buffer.allocUnsafe(tailLen);
      const tailRead = readSync(fd, tailBuf, 0, tailLen, fileSize - tailLen);
      hash.update(tailBuf.subarray(0, tailRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function cleanMeta(value, maxLen = 500) {
  return typeof value === 'string' ? value.replace(/[\u2013\u2014]/g, '-').slice(0, maxLen) : '';
}

function sanitizeAppContext(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const appName = cleanMeta(raw.appName, 120);
  const windowTitle = cleanMeta(raw.windowTitle, 240);
  const styleCategory = cleanMeta(raw.styleCategory, 40) || classifyAppStyle(appName, windowTitle);
  const surroundingText = cleanMeta(raw.surroundingText, 800);
  const selectedText = cleanMeta(raw.selectedText, 4000);
  if (!appName && !windowTitle && !surroundingText && !selectedText) return null;
  return { appName, windowTitle, styleCategory, surroundingText, selectedText };
}

export function validateInput(input, providerIds) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ProviderError('INVALID_REQUEST', 400);
  const {
    requestId, audioBase64, audioBuffer, audioFilePath = '', mimeType, mode = 'dictation', language = 'he', targetLanguage = 'en',
    context = '', providers = [], deliverToDesktop = false, desktopTargetId = '',
    appContext = null, presetId = '', presetPrompt = '', dictionaryTerms = [],
    stripWakePhrase = false, stripStopPhrase = false, wakePhrase = '', stopPhrase = '',
    casualStyle = 'clean', audioSourceUrl = '', audioSourceKey = '', audioSourceBytes = 0,
  } = input;
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(requestId)) throw new ProviderError('INVALID_REQUEST_ID', 400);
  if (!MIME_TYPES.has(mimeType)) throw new ProviderError('UNSUPPORTED_AUDIO', 400);
  let audio = null;
  let cleanFilePath = '';
  let audioSizeBytes = 0;
  let fingerprintAudioKey;
  let cleanSourceUrl = '';
  if (typeof audioSourceUrl === 'string' && audioSourceUrl) {
    // Set only by the Cloud after it verified an upload in its own private store. Providers that
    // support it fetch the recording from this link themselves, so it is never split or buffered.
    if (!audioSourceUrl.startsWith('https://') || !Number.isFinite(audioSourceBytes) || audioSourceBytes <= 0
      || typeof audioSourceKey !== 'string' || !audioSourceKey) throw new ProviderError('INVALID_AUDIO', 400);
    cleanSourceUrl = audioSourceUrl;
    audioSizeBytes = audioSourceBytes;
    fingerprintAudioKey = `source:${audioSourceKey}`;
  } else if (typeof audioFilePath === 'string' && audioFilePath.trim()) {
    cleanFilePath = audioFilePath.trim();
    let stats;
    try {
      stats = statSync(cleanFilePath);
    } catch {
      throw new ProviderError('INVALID_AUDIO', 400);
    }
    if (!stats.isFile() || !stats.size || stats.size > MAX_LOCAL_AUDIO_BYTES) {
      throw new ProviderError('INVALID_AUDIO', 400);
    }
    audioSizeBytes = stats.size;
    if (Buffer.isBuffer(audioBuffer) && audioBuffer.length) {
      audio = audioBuffer;
    } else if (audioSizeBytes <= IN_MEMORY_AUDIO_LOAD_LIMIT_BYTES) {
      audio = readFileSync(cleanFilePath);
    }
    fingerprintAudioKey = audio ? fingerprintBuffer(audio) : fingerprintFile(cleanFilePath, audioSizeBytes);
  } else if (Buffer.isBuffer(audioBuffer)) {
    if (!audioBuffer.length || audioBuffer.length > MAX_LOCAL_AUDIO_BYTES) throw new ProviderError('INVALID_AUDIO', 400);
    audio = audioBuffer;
    audioSizeBytes = audioBuffer.length;
    fingerprintAudioKey = fingerprintBuffer(audio);
  } else {
    if (typeof audioBase64 !== 'string' || !audioBase64.length || audioBase64.length > Math.ceil(MAX_AUDIO_BYTES / 3) * 4
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(audioBase64)) throw new ProviderError('INVALID_AUDIO', 400);
    audio = Buffer.from(audioBase64, 'base64');
    if (!audio.length || audio.length > MAX_AUDIO_BYTES) throw new ProviderError('INVALID_AUDIO', 400);
    audioSizeBytes = audio.length;
    fingerprintAudioKey = audioBase64;
  }
  if (!['dictation', 'translate', 'polish', 'command'].includes(mode)) throw new ProviderError('INVALID_MODE', 400);
  const validLanguage = validateLanguageInput(language, { allowAuto: true });
  const validTargetLanguage = validateLanguageInput(targetLanguage, { allowAuto: false });
  if (!validLanguage || !validTargetLanguage) throw new ProviderError('INVALID_LANGUAGE', 400);
  if (typeof context !== 'string' || context.length > 2000) throw new ProviderError('INVALID_CONTEXT', 400);
  if (!Array.isArray(providers) || providers.length > 4 || providers.some(id => !providerIds.includes(id))) throw new ProviderError('INVALID_PROVIDERS', 400);
  if (typeof deliverToDesktop !== 'boolean' || typeof desktopTargetId !== 'string' || (desktopTargetId && !/^[a-zA-Z0-9-]{8,80}$/.test(desktopTargetId))) throw new ProviderError('INVALID_DESKTOP_TARGET', 400);
  if (typeof stripWakePhrase !== 'boolean' || typeof stripStopPhrase !== 'boolean'
    || typeof wakePhrase !== 'string' || typeof stopPhrase !== 'string') throw new ProviderError('INVALID_REQUEST', 400);
  const cleanAppContext = sanitizeAppContext(appContext);
  const cleanPresetId = cleanMeta(presetId, 80);
  const cleanPresetPrompt = cleanMeta(presetPrompt, 1200);
  const cleanWakePhrase = cleanMeta(wakePhrase, 240).trim();
  const cleanStopPhrase = cleanMeta(stopPhrase, 240).trim();
  const resolvedCasualStyle = normalizeCasualStyle(casualStyle, 'clean');
  const cleanDictionary = Array.isArray(dictionaryTerms)
    ? dictionaryTerms.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim().slice(0, 120)).slice(0, 100)
    : [];
  const fingerprint = createHash('sha256').update(JSON.stringify({
    fingerprintAudioKey, mimeType, mode, language: validLanguage, targetLanguage: validTargetLanguage, context, providers, deliverToDesktop, desktopTargetId,
    appContext: cleanAppContext, presetId: cleanPresetId,
    ...(resolvedCasualStyle !== 'clean' ? { casualStyle: resolvedCasualStyle } : {}),
    ...(stripWakePhrase ? { stripWakePhrase: true } : {}),
    ...(stripStopPhrase ? { stripStopPhrase: true } : {}),
    ...(stripWakePhrase && cleanWakePhrase ? { wakePhrase: cleanWakePhrase } : {}),
    ...(stripStopPhrase && cleanStopPhrase ? { stopPhrase: cleanStopPhrase } : {}),
  })).digest('hex');
  return {
    requestId, audio, audioFilePath: cleanFilePath, audioSourceUrl: cleanSourceUrl, audioSizeBytes, mimeType, mode, language: validLanguage, targetLanguage: validTargetLanguage, context,
    providers: [...new Set(providers)], deliverToDesktop, desktopTargetId,
    appContext: cleanAppContext, presetId: cleanPresetId, presetPrompt: cleanPresetPrompt,
    dictionaryTerms: cleanDictionary, stripWakePhrase, stripStopPhrase,
    wakePhrase: cleanWakePhrase, stopPhrase: cleanStopPhrase, casualStyle: resolvedCasualStyle, fingerprint,
  };
}

function buildPcmWavHeader({ channels, sampleRate, bitsPerSample, dataLength }) {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const hdr = Buffer.allocUnsafe(44);
  hdr.write('RIFF', 0, 'ascii');
  hdr.writeUInt32LE(36 + dataLength, 4);
  hdr.write('WAVE', 8, 'ascii');
  hdr.write('fmt ', 12, 'ascii');
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(channels, 22);
  hdr.writeUInt32LE(sampleRate, 24);
  hdr.writeUInt32LE(byteRate, 28);
  hdr.writeUInt16LE(blockAlign, 32);
  hdr.writeUInt16LE(bitsPerSample, 34);
  hdr.write('data', 36, 'ascii');
  hdr.writeUInt32LE(dataLength, 40);
  return hdr;
}

/**
 * Splits a PCM WAV buffer into valid WAV segments targeting ~maxSegmentPcmBytes (~105-128s at 16kHz).
 * Cuts are nudged toward the lowest-energy 100ms pause within +-4s so words are never clipped mid-syllable.
 */
export function splitWavIntoSegments(wavBuffer, maxSegmentPcmBytes = 4 * 1024 * 1024) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length <= 44) return [wavBuffer];
  if (wavBuffer.toString('ascii', 0, 4) !== 'RIFF' || wavBuffer.toString('ascii', 8, 12) !== 'WAVE') {
    return [wavBuffer];
  }
  let fmt = null;
  let dataOffset = -1;
  let dataLength = 0;
  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const id = wavBuffer.toString('ascii', offset, offset + 4);
    const size = wavBuffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= wavBuffer.length) {
      fmt = {
        audioFormat: wavBuffer.readUInt16LE(body),
        channels: wavBuffer.readUInt16LE(body + 2),
        sampleRate: wavBuffer.readUInt32LE(body + 4),
        byteRate: wavBuffer.readUInt32LE(body + 8),
        blockAlign: wavBuffer.readUInt16LE(body + 12),
        bitsPerSample: wavBuffer.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, Math.max(0, wavBuffer.length - body));
      break;
    }
    offset = body + size + (size & 1);
  }
  if (!fmt || dataOffset < 0 || fmt.audioFormat !== 1 || fmt.blockAlign <= 0 || dataLength <= maxSegmentPcmBytes) {
    return [wavBuffer];
  }

  const align = value => Math.max(fmt.blockAlign, Math.floor(value / fmt.blockAlign) * fmt.blockAlign);
  const targetBytes = align(maxSegmentPcmBytes);
  const pcm = wavBuffer.subarray(dataOffset, dataOffset + dataLength);
  const segments = [];
  let cursor = 0;
  while (cursor < pcm.length) {
    if (pcm.length - cursor <= targetBytes) {
      const slice = pcm.subarray(cursor);
      if (slice.length > 0) {
        segments.push(Buffer.concat([buildPcmWavHeader({ ...fmt, dataLength: slice.length }), slice]));
      }
      break;
    }

    let cut = align(cursor + targetBytes);
    if (fmt.bitsPerSample === 16 && fmt.byteRate > 0) {
      const radius = align(Math.min(4 * fmt.byteRate, Math.floor(targetBytes / 3)));
      const windowBytes = align(Math.max(fmt.blockAlign, Math.floor(fmt.byteRate * 0.1)));
      const minCut = align(cursor + Math.max(fmt.blockAlign, Math.floor(targetBytes * 0.55)));
      const maxCut = align(Math.min(pcm.length - fmt.blockAlign, cursor + targetBytes + radius));
      let bestPos = cut;
      let bestEnergy = Infinity;
      for (let pos = minCut; pos + windowBytes <= maxCut; pos += windowBytes) {
        let sumSq = 0;
        let samples = 0;
        for (let p = pos; p + 1 < pos + windowBytes; p += 2) {
          const sample = pcm.readInt16LE(p);
          sumSq += sample * sample;
          samples++;
        }
        const meanSq = samples > 0 ? sumSq / samples : Infinity;
        if (meanSq < bestEnergy) {
          bestEnergy = meanSq;
          bestPos = align(pos + Math.floor(windowBytes / 2));
        }
      }
      cut = Math.max(cursor + fmt.blockAlign, Math.min(pcm.length, bestPos));
    }

    const slice = pcm.subarray(cursor, cut);
    segments.push(Buffer.concat([buildPcmWavHeader({ ...fmt, dataLength: slice.length }), slice]));
    cursor = cut;
  }
  return segments.length ? segments : [wavBuffer];
}

export function splitTextIntoJudgeChunks(text, maxChunkChars = JUDGE_CHUNK_CHARS) {
  const source = typeof text === 'string' ? text : '';
  if (!source || source.length <= maxChunkChars) {
    return source ? [{ text: source, joiner: ' ' }] : [];
  }
  const chunks = [];
  let cursor = 0;
  const minRatio = 0.55;
  while (cursor < source.length) {
    while (cursor < source.length && /\s/.test(source[cursor])) cursor++;
    if (cursor >= source.length) break;
    if (source.length - cursor <= maxChunkChars) {
      const tail = source.slice(cursor).trim();
      if (tail) chunks.push({ text: tail, joiner: ' ' });
      break;
    }
    const minCut = cursor + Math.max(1, Math.floor(maxChunkChars * minRatio));
    const maxCut = Math.min(source.length, cursor + maxChunkChars);
    let cut = -1;
    let joiner = ' ';

    const paraBreak = source.lastIndexOf('\n\n', maxCut);
    if (paraBreak >= minCut) {
      cut = paraBreak;
      joiner = '\n\n';
    }
    if (cut < 0) {
      const lineBreak = source.lastIndexOf('\n', maxCut);
      if (lineBreak >= minCut) {
        cut = lineBreak;
        joiner = '\n';
      }
    }
    if (cut < 0) {
      for (let i = maxCut - 1; i >= minCut; i--) {
        const ch = source[i];
        const next = source[i + 1] || '';
        if ((ch === '.' || ch === '!' || ch === '?' || ch === '।') && /\s/.test(next)) {
          cut = i + 1;
          joiner = ' ';
          break;
        }
      }
    }
    if (cut < 0) {
      const spaceBreak = source.lastIndexOf(' ', maxCut);
      if (spaceBreak >= minCut) {
        cut = spaceBreak;
        joiner = ' ';
      }
    }
    if (cut <= cursor) {
      cut = maxCut;
      joiner = '';
    }
    const piece = source.slice(cursor, cut).trim();
    if (piece) chunks.push({ text: piece, joiner });
    cursor = cut;
  }
  return chunks;
}

function sliceCandidateNearFraction(text, startFrac, endFrac) {
  const len = text.length;
  if (!len) return '';
  let start = Math.max(0, Math.min(len, Math.floor(startFrac * len)));
  let end = Math.max(start, Math.min(len, Math.ceil(endFrac * len)));
  if (start > 0 && start < len && !/\s/.test(text[start - 1])) {
    const nextSpace = text.indexOf(' ', start);
    if (nextSpace > start && nextSpace - start < 40) start = nextSpace + 1;
  }
  if (end < len && end > start && !/\s/.test(text[end])) {
    const nextSpace = text.indexOf(' ', end);
    if (nextSpace >= end && nextSpace - end < 40) end = nextSpace;
  }
  return text.slice(start, end).trim();
}

function validateJudgeResult(resolved, requireTranscript = true) {
  if ((requireTranscript && (typeof resolved?.transcript !== 'string' || !resolved.transcript.trim()))
    || typeof resolved?.output !== 'string' || !resolved.output.trim()
    || !Array.isArray(resolved?.uncertainties) || resolved.uncertainties.some(item => typeof item !== 'string')
    || !Array.isArray(resolved?.corrections) || resolved.corrections.some(item => typeof item !== 'string')) {
    throw new Error('Invalid judge response');
  }
  return resolved;
}

export async function resolveJudgeForLongText(judge, payload, { timeoutMs = 1800000, signal, chunkChars = JUDGE_CHUNK_CHARS, requireTranscript = true } = {}) {
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  const primaryText = String(candidates[0]?.text || '');
  if (!primaryText || primaryText.length <= chunkChars) {
    const judgeSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    return validateJudgeResult(await judge.resolve(payload, judgeSignal), requireTranscript);
  }

  const chunks = splitTextIntoJudgeChunks(primaryText, chunkChars);
  if (chunks.length <= 1) {
    const judgeSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    return validateJudgeResult(await judge.resolve(payload, judgeSignal), requireTranscript);
  }

  const results = new Array(chunks.length);
  let nextIdx = 0;
  let offset = 0;
  const spans = chunks.map((chunk) => {
    const startFrac = offset / primaryText.length;
    offset += chunk.text.length;
    const endFrac = Math.min(1, offset / primaryText.length);
    return { ...chunk, startFrac, endFrac };
  });

  const workerCount = Math.min(2, spans.length);
  async function worker() {
    while (true) {
      if (signal?.aborted) throw new ProviderError('REQUEST_CANCELLED', 499);
      const idx = nextIdx++;
      if (idx >= spans.length) break;
      const span = spans[idx];
      const chunkCandidates = candidates.map((cand, cIdx) => {
        if (cIdx === 0) return { ...cand, text: span.text };
        const sliced = sliceCandidateNearFraction(String(cand.text || ''), span.startFrac, span.endFrac);
        return { ...cand, text: sliced || span.text };
      });
      const chunkSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
      const resolved = validateJudgeResult(
        await judge.resolve({ ...payload, candidates: chunkCandidates }, chunkSignal),
        requireTranscript,
      );
      results[idx] = {
        ...resolved,
        transcript: typeof resolved.transcript === 'string' && resolved.transcript.trim() ? resolved.transcript : span.text,
      };
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  let mergedTranscript = '';
  let mergedOutput = '';
  const uncertaintiesSet = new Set();
  const correctionsSet = new Set();
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const sep = i === 0 ? '' : (spans[i - 1].joiner ?? ' ');
    mergedTranscript += (mergedTranscript ? sep : '') + r.transcript.trim();
    mergedOutput += (mergedOutput ? sep : '') + r.output.trim();
    for (const u of r.uncertainties) {
      if (uncertaintiesSet.size < 200 && u.trim()) uncertaintiesSet.add(u.trim());
    }
    for (const c of r.corrections) {
      if (correctionsSet.size < 200 && c.trim()) correctionsSet.add(c.trim());
    }
  }
  return {
    transcript: mergedTranscript,
    output: mergedOutput,
    uncertainties: [...uncertaintiesSet],
    corrections: [...correctionsSet],
  };
}

function readChunkExact(fd, length, position) {
  const buf = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const n = readSync(fd, buf, offset, length - offset, position + offset);
    if (n <= 0) break;
    offset += n;
  }
  return offset === length ? buf : buf.subarray(0, offset);
}

/**
 * Inspects a potentially multi-GB PCM WAV file on disk and returns byte-range segment descriptors
 * without loading the full WAV file into RAM. Returns null if splitting is not needed or not PCM WAV.
 */
export function planWavSegmentsFromFile(filePath, maxSegmentPcmBytes = DEFAULT_SEGMENT_PCM_BYTES) {
  let fileSize = 0;
  try {
    fileSize = statSync(filePath).size;
  } catch {
    return null;
  }
  if (fileSize <= 44 || fileSize <= maxSegmentPcmBytes + 44) return null;

  const fd = openSync(filePath, 'r');
  try {
    const riff = readChunkExact(fd, 12, 0);
    if (riff.length < 12 || riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }
    let fmt = null;
    let dataOffset = -1;
    let dataLength = 0;
    let offset = 12;
    while (offset + 8 <= fileSize) {
      const hdr = readChunkExact(fd, 8, offset);
      if (hdr.length < 8) break;
      const id = hdr.toString('ascii', 0, 4);
      const size = hdr.readUInt32LE(4);
      const body = offset + 8;
      if (id === 'fmt ' && size >= 16 && body + 16 <= fileSize) {
        const fmtBuf = readChunkExact(fd, 16, body);
        if (fmtBuf.length >= 16) {
          fmt = {
            audioFormat: fmtBuf.readUInt16LE(0),
            channels: fmtBuf.readUInt16LE(2),
            sampleRate: fmtBuf.readUInt32LE(4),
            byteRate: fmtBuf.readUInt32LE(8),
            blockAlign: fmtBuf.readUInt16LE(12),
            bitsPerSample: fmtBuf.readUInt16LE(14),
          };
        }
      } else if (id === 'data') {
        dataOffset = body;
        const remaining = Math.max(0, fileSize - body);
        dataLength = (size === 0 || size === 0xffffffff) ? remaining : Math.min(size, remaining);
        break;
      }
      offset = body + size + (size & 1);
    }
    if (!fmt || dataOffset < 0 || fmt.audioFormat !== 1 || fmt.blockAlign <= 0 || dataLength <= maxSegmentPcmBytes) {
      return null;
    }

    const align = value => Math.max(fmt.blockAlign, Math.floor(value / fmt.blockAlign) * fmt.blockAlign);
    const targetBytes = align(maxSegmentPcmBytes);
    const descriptors = [];
    let cursor = 0;
    while (cursor < dataLength) {
      if (dataLength - cursor <= targetBytes) {
        const len = dataLength - cursor;
        if (len > 0) descriptors.push({ startByte: dataOffset + cursor, byteLength: len, fmt });
        break;
      }
      let cut = align(cursor + targetBytes);
      if (fmt.bitsPerSample === 16 && fmt.byteRate > 0) {
        const radius = align(Math.min(4 * fmt.byteRate, Math.floor(targetBytes / 3)));
        const windowBytes = align(Math.max(fmt.blockAlign, Math.floor(fmt.byteRate * 0.1)));
        const minCut = align(cursor + Math.max(fmt.blockAlign, Math.floor(targetBytes * 0.55)));
        const maxCut = align(Math.min(dataLength - fmt.blockAlign, cursor + targetBytes + radius));
        if (maxCut > minCut + windowBytes) {
          const searchBuf = readChunkExact(fd, maxCut - minCut, dataOffset + minCut);
          let bestPos = cut;
          let bestEnergy = Infinity;
          for (let pos = minCut; pos + windowBytes <= minCut + searchBuf.length; pos += windowBytes) {
            const relStart = pos - minCut;
            let sumSq = 0;
            let samples = 0;
            for (let p = relStart; p + 1 < relStart + windowBytes; p += 2) {
              const sample = searchBuf.readInt16LE(p);
              sumSq += sample * sample;
              samples++;
            }
            const meanSq = samples > 0 ? sumSq / samples : Infinity;
            if (meanSq < bestEnergy) {
              bestEnergy = meanSq;
              bestPos = align(pos + Math.floor(windowBytes / 2));
            }
          }
          cut = Math.max(cursor + fmt.blockAlign, Math.min(dataLength, bestPos));
        }
      }
      descriptors.push({ startByte: dataOffset + cursor, byteLength: cut - cursor, fmt });
      cursor = cut;
    }
    return descriptors.length > 1 ? descriptors : null;
  } finally {
    closeSync(fd);
  }
}

export function readWavSegmentFromFile(filePath, descriptor) {
  const fd = openSync(filePath, 'r');
  try {
    const pcmSlice = readChunkExact(fd, descriptor.byteLength, descriptor.startByte);
    return Buffer.concat([buildPcmWavHeader({ ...descriptor.fmt, dataLength: pcmSlice.length }), pcmSlice]);
  } finally {
    closeSync(fd);
  }
}

// Automatically streams or splits long WAV recordings at quiet pauses and falls back to healthy configured engines on runtime errors.
export async function processRecording(input, registry, { timeoutMs = 14400000, judgeTimeoutMs = 1800000, maxSegmentPcmBytes, signal, postTransform } = {}) {
  const started = performance.now();
  const selected = input.providers.length ? registry.adapters.filter(item => input.providers.includes(item.id)) : registry.adapters.filter(item => item.configured);
  if (!selected.length) throw new ProviderError('NO_PROVIDERS_CONFIGURED', 503);
  if (selected.some(item => !item.configured)) throw new ProviderError('SELECTED_PROVIDER_UNAVAILABLE', 503);

  const explicitSegmentLimit = Number.isFinite(maxSegmentPcmBytes) && maxSegmentPcmBytes > 0 ? maxSegmentPcmBytes : null;
  const totalBytes = input.audioSizeBytes || (Buffer.isBuffer(input.audio) ? input.audio.length : 0);

  async function transcribeWithAdapter(adapter) {
    const began = performance.now();
    const adapterLimit = explicitSegmentLimit ?? adapter.maxDirectBytes ?? DEFAULT_SEGMENT_PCM_BYTES;
    const isVerbatim = input.casualStyle === 'verbatim';

    if (input.audioSourceUrl) {
      if (!adapter.supportsSourceUrl) {
        return { provider: adapter.id, model: adapter.model, error: 'AUDIO_TOO_LARGE_FOR_PROVIDER', latencyMs: Math.round(performance.now() - began) };
      }
      const providerSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
      try {
        const text = await adapter.transcribe({ ...input, verbatim: isVerbatim, sourceUrl: input.audioSourceUrl, signal: providerSignal });
        return { provider: adapter.id, model: adapter.model, text, latencyMs: Math.round(performance.now() - began) };
      } catch (error) {
        return { provider: adapter.id, model: adapter.model, error: providerSignal.aborted ? 'PROVIDER_TIMEOUT' : (error instanceof ProviderError ? error.code : 'PROVIDER_FAILED'), latencyMs: Math.round(performance.now() - began) };
      }
    }

    if (input.audioFilePath && totalBytes <= adapterLimit) {
      const providerSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
      try {
        const text = await adapter.transcribe({ ...input, verbatim: isVerbatim, signal: providerSignal });
        return { provider: adapter.id, model: adapter.model, text, latencyMs: Math.round(performance.now() - began) };
      } catch (error) {
        return { provider: adapter.id, model: adapter.model, error: providerSignal.aborted ? 'PROVIDER_TIMEOUT' : (error instanceof ProviderError ? error.code : 'PROVIDER_FAILED'), latencyMs: Math.round(performance.now() - began) };
      }
    }

    let diskSegments = null;
    let memSegments = null;
    if (input.audioFilePath && input.mimeType === 'audio/wav' && totalBytes > adapterLimit) {
      diskSegments = planWavSegmentsFromFile(input.audioFilePath, adapterLimit);
    }
    if (!diskSegments) {
      if (Buffer.isBuffer(input.audio)) {
        memSegments = input.mimeType === 'audio/wav' && input.audio.length > adapterLimit + 44
          ? splitWavIntoSegments(input.audio, adapterLimit)
          : [input.audio];
      } else if (input.audioFilePath && totalBytes > adapterLimit) {
        return { provider: adapter.id, model: adapter.model, error: 'AUDIO_TOO_LARGE_FOR_PROVIDER', latencyMs: Math.round(performance.now() - began) };
      } else {
        memSegments = [input.audio];
      }
    }

    const segmentCount = diskSegments ? diskSegments.length : memSegments.length;
    if (segmentCount <= 1 && !diskSegments) {
      const providerSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
      try {
        const text = await adapter.transcribe({ ...input, verbatim: isVerbatim, audio: memSegments[0], signal: providerSignal });
        return { provider: adapter.id, model: adapter.model, text, latencyMs: Math.round(performance.now() - began) };
      } catch (error) {
        return { provider: adapter.id, model: adapter.model, error: providerSignal.aborted ? 'PROVIDER_TIMEOUT' : (error instanceof ProviderError ? error.code : 'PROVIDER_FAILED'), latencyMs: Math.round(performance.now() - began) };
      }
    }

    const parts = new Array(segmentCount).fill('');
    let nextIndex = 0;
    let firstError = null;
    const workerCount = Math.min(2, segmentCount);
    async function worker() {
      while (!firstError) {
        const idx = nextIndex++;
        if (idx >= segmentCount) break;
        for (let attempt = 0; attempt < 2; attempt++) {
          const segSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
          try {
            const segBuffer = diskSegments ? readWavSegmentFromFile(input.audioFilePath, diskSegments[idx]) : memSegments[idx];
            const chunkText = await adapter.transcribe({
              ...input,
              verbatim: isVerbatim,
              audio: segBuffer,
              audioFilePath: '',
              signal: segSignal,
            });
            parts[idx] = typeof chunkText === 'string' ? chunkText.trim() : '';
            break;
          } catch (error) {
            if (error instanceof ProviderError && error.code === 'EMPTY_TRANSCRIPT') {
              // A quiet tail or pause chunk yields no words; keep spoken chunks from the same recording.
              parts[idx] = '';
              break;
            }
            if (signal?.aborted || attempt === 1 || (error instanceof ProviderError && ['PROVIDER_HTTP_401', 'PROVIDER_HTTP_402', 'PROVIDER_HTTP_403'].includes(error.code))) {
              firstError = segSignal.aborted ? 'PROVIDER_TIMEOUT' : (error instanceof ProviderError ? error.code : 'PROVIDER_FAILED');
              break;
            }
          }
        }
      }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (firstError) {
      return { provider: adapter.id, model: adapter.model, error: firstError, latencyMs: Math.round(performance.now() - began) };
    }
    const combined = parts.filter(Boolean).join(' ').trim();
    if (!combined) {
      return { provider: adapter.id, model: adapter.model, error: 'EMPTY_TRANSCRIPT', latencyMs: Math.round(performance.now() - began) };
    }
    return { provider: adapter.id, model: adapter.model, text: combined, latencyMs: Math.round(performance.now() - began) };
  }

  const results = await Promise.all(selected.map(transcribeWithAdapter));
  if (signal?.aborted) throw new ProviderError('REQUEST_CANCELLED', 499);
  let rawCandidates = results.filter(item => item.text?.trim());
  let usedFallback = false;
  if (!rawCandidates.length && Array.isArray(input.providers) && input.providers.length > 0 && results.some(r => r.error)) {
    const fallbackAdapters = registry.adapters.filter(item => item.configured && !selected.includes(item));
    if (fallbackAdapters.length > 0) {
      const fallbackResults = await Promise.all(fallbackAdapters.map(transcribeWithAdapter));
      if (signal?.aborted) throw new ProviderError('REQUEST_CANCELLED', 499);
      results.push(...fallbackResults);
      rawCandidates = results.filter(item => item.text?.trim());
      usedFallback = rawCandidates.length > 0;
    }
  }
  const hadRawText = rawCandidates.length > 0;
  if (!hadRawText) throw new ProviderError('ALL_PROVIDERS_FAILED', 502, results);

  const shouldStripVoiceCmds = Boolean(input.stripWakePhrase || input.stripStopPhrase);
  const voiceCmdOpts = {
    stripWake: Boolean(input.stripWakePhrase),
    stripStop: Boolean(input.stripStopPhrase),
    wakePhrase: input.wakePhrase || '',
    stopPhrase: input.stopPhrase || '',
  };
  if (shouldStripVoiceCmds) {
    for (const item of results) {
      if (typeof item.text === 'string' && item.text.trim()) {
        item.text = stripVoiceCommands(item.text, voiceCmdOpts);
      }
    }
  }

  const candidates = results.filter(item => item.text?.trim());
  if (!candidates.length) {
    return {
      requestId: input.requestId, mode: input.mode, language: input.language, targetLanguage: input.targetLanguage,
      appContext: input.appContext || null,
      presetId: input.presetId || '',
      transcript: '', output: '',
      uncertainties: [], corrections: [], warnings: results.filter(item => item.error).map(item => `${item.provider}: ${item.error}`),
      candidates: results, needsReview: false,
      transformed: true,
      emptyAfterVoiceCommandStrip: true,
      judge: null,
      latencyMs: Math.round(performance.now() - started), createdAt: new Date().toISOString(),
    };
  }

  const warnings = results.filter(item => item.error).map(item => `${item.provider}: ${item.error}`);
  if (usedFallback) warnings.push('FALLBACK_PROVIDER_USED');
  const disagreement = new Set(candidates.map(item => item.text.trim())).size > 1;
  const unclear = candidates.some(item => /\[unclear\]/i.test(item.text));
  let transcript = candidates[0].text;
  let output = transcript;
  let uncertainties = [];
  let corrections = [];
  let judged = false;
  let needsReview = disagreement || unclear;
  const needsJudge = disagreement || unclear || input.mode !== 'dictation' || Boolean(input.presetPrompt);
  if (needsJudge) {
    if (!registry.judge.configured) {
      warnings.push('JUDGE_NOT_CONFIGURED');
      needsReview = true;
    } else {
      try {
        const judgePayload = {
          candidates, mode: input.mode, language: input.language, targetLanguage: input.targetLanguage, context: input.context,
          ...(input.appContext ? { appContext: input.appContext } : {}),
          ...(input.presetPrompt ? { presetPrompt: input.presetPrompt } : {}),
          ...(input.dictionaryTerms?.length ? { dictionaryTerms: input.dictionaryTerms } : {}),
        };
        const resolved = await resolveJudgeForLongText(registry.judge, judgePayload, { timeoutMs: judgeTimeoutMs, signal });
        ({ transcript, output, uncertainties, corrections } = resolved);
        judged = true;
        needsReview = uncertainties.length > 0;
      } catch {
        warnings.push('JUDGE_FAILED_OR_TIMED_OUT');
        needsReview = true;
      }
    }
  }
  if (signal?.aborted) throw new ProviderError('REQUEST_CANCELLED', 499);
  if (shouldStripVoiceCmds) {
    transcript = stripVoiceCommands(transcript, voiceCmdOpts);
    output = stripVoiceCommands(output, voiceCmdOpts);
    if (!transcript.trim() && !output.trim()) {
      return {
        requestId: input.requestId, mode: input.mode, language: input.language, targetLanguage: input.targetLanguage,
        appContext: input.appContext || null,
        presetId: input.presetId || '',
        transcript: '', output: '',
        uncertainties, corrections, warnings, candidates: results, needsReview: false,
        transformed: true,
        emptyAfterVoiceCommandStrip: true,
        judge: judged ? { provider: registry.judge.provider, model: registry.judge.model } : null,
        latencyMs: Math.round(performance.now() - started), createdAt: new Date().toISOString(),
      };
    }
  }
  if (input.mode === 'dictation' && !judged) {
    const style = normalizeCasualStyle(input.casualStyle, 'clean');
    transcript = cleanDictationText(transcript, style);
    output = cleanDictationText(output, style);
  }
  if (typeof postTransform === 'function') {
    transcript = postTransform(transcript);
    output = postTransform(output);
  }
  return {
    requestId: input.requestId, mode: input.mode, language: input.language, targetLanguage: input.targetLanguage,
    appContext: input.appContext || null,
    presetId: input.presetId || '',
    transcript: transcript.replace(/[\u2013\u2014]/g, '-'), output: output.replace(/[\u2013\u2014]/g, '-'),
    uncertainties, corrections, warnings, candidates: results, needsReview,
    transformed: input.mode === 'dictation' || judged,
    judge: judged ? { provider: registry.judge.provider, model: registry.judge.model } : null,
    latencyMs: Math.round(performance.now() - started), createdAt: new Date().toISOString(),
  };
}
