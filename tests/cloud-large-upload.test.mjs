import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createCloudBackend } from '../server/cloud-backend.mjs';
import { createCloudLink } from '../server/cloud-link.mjs';
import { createRecordingPath, createRecordingStore, isRecordingPath } from '../server/recording-store.mjs';

function buildTestWav(durationSec) {
  const sampleRate = 16000;
  const pcmBytes = Math.floor(durationSec * sampleRate) * 2;
  const buf = Buffer.alloc(44 + pcmBytes, 1);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + pcmBytes, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(pcmBytes, 40);
  return buf;
}

function listenAsync(srv) {
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
}

// In-memory stand-in for the private Vercel Blob store.
function createMemoryRecordingStore() {
  const files = new Map();
  const pending = new Map();
  let n = 0;
  return {
    files,
    removed: [],
    async createUpload({ sizeBytes, mimeType, ownerScope }) {
      if (mimeType !== 'audio/wav' || !Number.isInteger(sizeBytes) || sizeBytes <= 0) return null;
      const pathname = createRecordingPath(ownerScope, 'wav');
      const key = `k${++n}`;
      pending.set(key, { pathname, sizeBytes });
      return { pathname, uploadUrl: `https://blob.test/upload/${key}`, method: 'PUT', headers: { 'x-content-type': mimeType }, expiresAt: '' };
    },
    acceptUpload(key, bytes) {
      const p = pending.get(key);
      if (!p || bytes.length > p.sizeBytes) return false;
      files.set(p.pathname, bytes);
      pending.delete(key);
      return true;
    },
    async openForReading(pathname, ownerScope) {
      if (!isRecordingPath(pathname, ownerScope) || !files.has(pathname)) return null;
      return { readUrl: `https://blob.test/read/${pathname}?sig=x`, sizeBytes: files.get(pathname).length };
    },
    async remove(pathname) { this.removed.push(pathname); files.delete(pathname); },
    async removeStale() { return 0; },
  };
}

async function setup(t, { recordingStore }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-cloud-upload-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const user = { _id: 'u_owner_1', googleSub: 'sub_owner', email: 'owner@example.com', name: 'Owner', isOwner: true };
  const devices = new Map();
  const store = {
    async authenticateToken({ tokenHash }) {
      const dev = devices.get(tokenHash);
      return dev ? { kind: 'device', device: dev, user, guestSession: null, guestHostDevice: null } : null;
    },
    async registerOrUpdateHostDevice({ installationId, deviceName, tokenHash, now }) {
      const dev = { _id: 'dev_1', installationId, name: deviceName, kind: 'desktop', userId: user._id, lastSeenAt: now };
      devices.set(tokenHash, dev);
      return { device: dev, user };
    },
    async listUserDevicesAndGuests() { return { devices: [], hostedGuests: [], activeGuest: null }; },
    async registerDeliveryKey() { return true; },
    async getUserKeys() { return null; },
  };
  const elevenCalls = [];
  const cloudHandler = createCloudBackend({
    store,
    keystoreSecret: 'a'.repeat(40),
    deliveryRelaySecret: 'b'.repeat(40),
    ownerEmail: 'owner@example.com', ownerSubject: 'sub_owner',
    ownerEnv: { ELEVENLABS_API_KEY: 'el-cloud-key' },
    enableHostedHistory: false,
    recordingStore,
    fetchImpl: async (url, init = {}) => {
      if (String(url) === 'https://api.elevenlabs.io/v1/speech-to-text') {
        elevenCalls.push({ sourceUrl: init.body.get('source_url'), hasFile: init.body.has('file') });
        return new Response(JSON.stringify({ text: 'תמלול שלם של הקלטה ארוכה מקישור פרטי.' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new Error(`Unexpected Cloud URL: ${url}`);
    },
  });
  let largestCloudBody = 0;
  const cloudHttp = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      largestCloudBody = Math.max(largestCloudBody, raw.length);
      req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
      cloudHandler(req, res);
    });
  });
  const cloudPort = await listenAsync(cloudHttp);
  t.after(() => cloudHttp.close());
  const cloudOrigin = `http://127.0.0.1:${cloudPort}`;

  const reg = await fetch(`${cloudOrigin}/api/cloud/devices/register-host`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ installationId: 'tb-desk-upload-1234', name: 'Desk.local' }),
  }).then((r) => r.json());
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const linkKey = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dataDir, 'cloud-link.key'), linkKey.toString('base64'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', linkKey, iv);
  const ct = Buffer.concat([cipher.update(reg.token, 'utf8'), cipher.final()]);
  fs.writeFileSync(path.join(dataDir, 'cloud-link.json'), JSON.stringify({
    installationId: 'tb-desk-upload-1234', cloudUrl: cloudOrigin, device: reg.device,
    account: { signedIn: true, sub: 'sub_owner', email: 'owner@example.com', name: 'Owner', isOwner: true },
    tokenEnc: `${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`,
  }));

  const uploads = [];
  const link = createCloudLink({
    cloudUrl: cloudOrigin,
    dataDirectory: dataDir,
    fetcher: async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith('https://blob.test/upload/')) {
        const bytes = Buffer.from(await init.body.arrayBuffer());
        uploads.push(bytes.length);
        const ok = recordingStore.acceptUpload(u.split('/').pop(), bytes);
        return new Response(ok ? '{}' : 'denied', { status: ok ? 200 : 403 });
      }
      return fetch(url, init);
    },
  });
  link.setHostedProcessingAllowed(true);
  return { link, tmpDir, elevenCalls, uploads, largestCloudBody: () => largestCloudBody, cloudOrigin, deviceToken: reg.token };
}

test('desktop uploads a long recording whole to Cloud storage and ElevenLabs transcribes it from the private link', async (t) => {
  const recordingStore = createMemoryRecordingStore();
  const { link, tmpDir, elevenCalls, uploads, largestCloudBody } = await setup(t, { recordingStore });
  const wav = buildTestWav(600); // 10 minutes, about 19 MB
  const file = path.join(tmpDir, 'long.wav');
  fs.writeFileSync(file, wav);

  const res = await link.transcribeViaCloud({
    requestId: 'desk-aaaa000000000002', audioFilePath: file, audioSizeBytes: wav.length,
    mimeType: 'audio/wav', mode: 'dictation', language: 'he', targetLanguage: 'en', providers: ['elevenlabs'],
  });

  assert.match(res.output, /הקלטה ארוכה/);
  assert.deepEqual(uploads, [wav.length], 'uploaded once, whole');
  assert.equal(elevenCalls.length, 1);
  assert.equal(elevenCalls[0].hasFile, false);
  assert.match(elevenCalls[0].sourceUrl, /^https:\/\/blob\.test\/read\/rec\//);
  assert.ok(largestCloudBody() < 64 * 1024, 'audio never passed through the Cloud function');
  assert.equal(recordingStore.files.size, 0, 'recording deleted after transcription');
  assert.equal(recordingStore.removed.length, 1);
});

test('small recordings still go inline, and a client cannot point the Cloud at its own link', async (t) => {
  const recordingStore = createMemoryRecordingStore();
  const { link, tmpDir, elevenCalls, uploads, cloudOrigin, deviceToken } = await setup(t, { recordingStore });
  const forged = await fetch(`${cloudOrigin}/api/transcribe`, {
    method: 'POST',
    headers: { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'desk-aaaa000000000005', mimeType: 'audio/wav', mode: 'dictation', language: 'he', targetLanguage: 'en',
      providers: ['elevenlabs'], audioSourceUrl: 'https://attacker.example/x.wav', audioSourceKey: 'x', audioSourceBytes: 100,
    }),
  });
  assert.equal(forged.status, 400);
  assert.equal(elevenCalls.length, 0);
  const wav = buildTestWav(10);
  const file = path.join(tmpDir, 'short.wav');
  fs.writeFileSync(file, wav);
  const res = await link.transcribeViaCloud({
    requestId: 'desk-aaaa000000000003', audioFilePath: file, audioSizeBytes: wav.length,
    mimeType: 'audio/wav', mode: 'dictation', language: 'he', targetLanguage: 'en', providers: ['elevenlabs'],
  });
  assert.match(res.output, /הקלטה ארוכה/);
  assert.equal(uploads.length, 0);
  assert.equal(elevenCalls[0].hasFile, true);
  assert.equal(elevenCalls[0].sourceUrl, null);
});

test('a Cloud without temporary storage keeps the clear size error', async (t) => {
  const { link, tmpDir } = await setup(t, { recordingStore: null });
  const wav = buildTestWav(120);
  const file = path.join(tmpDir, 'two-min.wav');
  fs.writeFileSync(file, wav);
  await assert.rejects(link.transcribeViaCloud({
    requestId: 'desk-aaaa000000000004', audioFilePath: file, audioSizeBytes: wav.length,
    mimeType: 'audio/wav', mode: 'dictation', language: 'he', targetLanguage: 'en', providers: ['elevenlabs'],
  }), (err) => err.code === 'AUDIO_TOO_LARGE_FOR_PROVIDER');
});

test('private recording operations require the issuing scope, and sweeping covers legacy and paginated uploads', async () => {
  const now = Date.UTC(2026, 0, 2);
  const deleted = [];
  const store = createRecordingStore({
    token: 'vercel_blob_rw_fixture_private',
    now: () => now,
    fetcher: async (url, init) => {
      if (url.endsWith('/signed-token')) return Response.json({ delegationToken: 'fixture', clientSigningToken: 'fixture' });
      if (url.endsWith('/delete')) {
        deleted.push(...JSON.parse(init.body).urls);
        return Response.json({});
      }
      const second = new URL(url).searchParams.get('cursor') === 'page-two';
      return Response.json({
        blobs: [
          { uploadedAt: new Date(now - 86400000), url: second ? 'legacy-blob' : 'scoped-blob' },
          { uploadedAt: new Date(now), url: 'recent-blob' },
        ],
        hasMore: !second, cursor: second ? null : 'page-two',
      });
    },
  });
  const scope = '1'.repeat(64);
  const upload = await store.createUpload({ ownerScope: scope, sizeBytes: 100, mimeType: 'audio/wav' });
  assert.ok(isRecordingPath(upload.pathname, scope));
  assert.equal(isRecordingPath(upload.pathname, '2'.repeat(64)), false);
  assert.equal(await store.openForReading(upload.pathname, '2'.repeat(64)), null);
  await store.remove(upload.pathname, '2'.repeat(64));
  assert.deepEqual(deleted, []);
  assert.equal(await store.removeStale(), 2);
  assert.deepEqual(deleted, ['scoped-blob', 'legacy-blob']);
});

test('scheduled recording cleanup runs without an upload and requires its server credential', async t => {
  let calls = 0;
  const handler = createCloudBackend({
    store: {}, keystoreSecret: 'private-test-fixture-only',
    ownerEnv: { CRON_SECRET: 'scheduled-fixture' },
    recordingStore: { async removeStale() { calls++; return 3; } },
  });
  const server = http.createServer(handler);
  const port = await listenAsync(server);
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${port}/api/maintenance/recordings`;
  assert.equal((await fetch(endpoint)).status, 401);
  const response = await fetch(endpoint, { headers: { authorization: 'Bearer scheduled-fixture' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: 3 });
  assert.equal(calls, 1);
});
