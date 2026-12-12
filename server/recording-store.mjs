// Temporary private storage for long recordings on the hosted Cloud.
//
// A Vercel Function accepts at most 4.5 MB per request, so long recordings never pass through it.
// The Cloud hands the desktop a presigned upload link for one random path in a private Vercel Blob
// store. The desktop uploads the whole file there in one request, ElevenLabs downloads it through a
// presigned read link, and the Cloud deletes it right after transcription.
//
// This follows the presign protocol of @vercel/blob 2.4 (issueSignedToken + HMAC-signed query) so
// the Cloud needs no extra package.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const DEFAULT_API_URL = 'https://vercel.com/api/blob';
const API_VERSION = '12';
const PATH_PREFIX = 'rec/';
const PATH_PATTERN = /^rec\/([0-9a-f]{64})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:wav|webm|m4a|mp4|ogg|mp3))$/;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const UPLOAD_VALID_MS = 3 * 60 * 60 * 1000;
const READ_VALID_MS = 60 * 60 * 1000;
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

const EXTENSIONS = new Map([
  ['audio/wav', 'wav'], ['audio/webm', 'webm'], ['audio/mp4', 'm4a'], ['audio/x-m4a', 'm4a'],
  ['audio/m4a', 'm4a'], ['audio/ogg', 'ogg'], ['audio/mpeg', 'mp3'],
]);

function canonicalString(operation, pathname, entries) {
  const lines = [`operation=${operation}`, `pathname=${pathname}`];
  for (const [key, value] of entries) if (value) lines.push(`${key}=${value}`);
  return lines.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).join('\n');
}

function sign(clientSigningToken, operation, pathname, entries) {
  return createHmac('sha256', clientSigningToken).update(canonicalString(operation, pathname, entries)).digest('base64url');
}

function recordingTag(ownerScope, filename) {
  return createHmac('sha256', ownerScope).update(filename).digest('hex');
}

export function createRecordingPath(ownerScope, extension) {
  const filename = randomUUID() + '.' + extension;
  return `${PATH_PREFIX}${recordingTag(ownerScope, filename)}/${filename}`;
}

export function isRecordingPath(pathname, ownerScope) {
  const match = typeof pathname === 'string' && PATH_PATTERN.exec(pathname);
  if (!match || !/^[0-9a-f]{64}$/.test(ownerScope)) return false;
  return timingSafeEqual(Buffer.from(match[1], 'hex'), Buffer.from(recordingTag(ownerScope, match[2]), 'hex'));
}

export function createRecordingStore({ token, fetcher = fetch, apiUrl = DEFAULT_API_URL, now = () => Date.now() } = {}) {
  const cleanToken = String(token || '').trim();
  const storeId = cleanToken.split('_')[3] || '';
  if (!cleanToken.startsWith('vercel_blob_rw_') || !storeId) return null;
  const blobHost = `https://${storeId.toLowerCase()}.private.blob.vercel-storage.com`;

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetcher(`${apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cleanToken}`,
        'x-api-version': API_VERSION,
        'x-vercel-blob-store-id': storeId,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`BLOB_API_${res.status}`);
    return res.json();
  }

  function issue(pathname, operations, validUntil, limits = {}) {
    return api('/signed-token', {
      method: 'POST',
      body: { pathname, operations, validUntil, ...limits },
    });
  }

  function withSignature(url, entries, signed, signature) {
    const out = new URL(url);
    for (const [key, value] of entries) out.searchParams.set(key, value);
    out.searchParams.set('vercel-blob-delegation', signed.delegationToken);
    out.searchParams.set('vercel-blob-signature', signature);
    return out.toString();
  }

  return {
    storeId,

    async createUpload({ sizeBytes, mimeType, ownerScope }) {
      const extension = EXTENSIONS.get(mimeType);
      if (!/^[0-9a-f]{64}$/.test(ownerScope) || !extension || !Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) return null;
      const pathname = createRecordingPath(ownerScope, extension);
      const validUntil = now() + UPLOAD_VALID_MS;
      const signed = await issue(pathname, ['put'], validUntil, {
        maximumSizeInBytes: sizeBytes,
        allowedContentTypes: [mimeType],
      });
      const entries = [
        ['vercel-blob-allowed-content-types', mimeType],
        ['vercel-blob-cache-control-max-age', '0'],
        ['vercel-blob-maximum-size-in-bytes', String(sizeBytes)],
      ];
      const signature = sign(signed.clientSigningToken, 'put', pathname, entries);
      const url = new URL(`${apiUrl}/`);
      url.searchParams.set('pathname', pathname);
      return {
        pathname,
        uploadUrl: withSignature(url, entries, signed, signature),
        method: 'PUT',
        headers: {
          'x-api-version': API_VERSION,
          'x-vercel-blob-access': 'private',
          'x-content-type': mimeType,
          'x-vercel-blob-store-id': storeId,
        },
        expiresAt: new Date(validUntil).toISOString(),
      };
    },

    // Returns a read link and the stored size, or null when nothing was uploaded at this path.
    async openForReading(pathname, ownerScope) {
      if (!isRecordingPath(pathname, ownerScope)) return null;
      const signed = await issue(pathname, ['get', 'head'], now() + READ_VALID_MS);
      const readUrl = withSignature(`${blobHost}/${pathname}`, [], signed, sign(signed.clientSigningToken, 'get', pathname, []));
      const headUrl = withSignature(`${blobHost}/${pathname}`, [], signed, sign(signed.clientSigningToken, 'head', pathname, []));
      const res = await fetcher(headUrl, { method: 'HEAD' });
      if (res.status === 404 || res.status === 403) return null;
      if (!res.ok) throw new Error(`BLOB_HEAD_${res.status}`);
      const sizeBytes = Number(res.headers.get('content-length') || 0);
      if (!sizeBytes) return null;
      return { readUrl, sizeBytes };
    },

    async remove(pathname, ownerScope) {
      if (!isRecordingPath(pathname, ownerScope)) return;
      await api('/delete', { method: 'POST', body: { urls: [`${blobHost}/${pathname}`] } });
    },

    // Deletes uploads that were never transcribed (for example when the desktop went offline).
    async removeStale() {
      const cutoff = now() - STALE_AFTER_MS;
      let cursor;
      let removed = 0;
      do {
        const query = new URLSearchParams({ prefix: PATH_PREFIX, limit: '1000' });
        if (cursor) query.set('cursor', cursor);
        const page = await api('?' + query);
        const urls = (page.blobs || []).filter(blob => Date.parse(blob.uploadedAt) < cutoff).map(blob => blob.url);
        if (urls.length) await api('/delete', { method: 'POST', body: { urls } });
        removed += urls.length;
        if (page.hasMore && (!page.cursor || page.cursor === cursor)) throw new Error('BLOB_INVALID_CURSOR');
        cursor = page.hasMore ? page.cursor : null;
      } while (cursor);
      return removed;
    },
  };
}
