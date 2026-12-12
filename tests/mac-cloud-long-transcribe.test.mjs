import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
let createServer, createCloudBackend;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-stream-policy-'));
const previousEnv = process.env;
test.after(() => { process.env = previousEnv; fs.rmSync(directory, { recursive: true, force: true }); });
test.before(async () => {
  process.env = { TYPEBRIDGE_POLICY_FILE: path.join(directory, 'no-policy.json'), TEMP: directory, TMPDIR: directory };
  ({ createServer } = await import('../server/index.mjs'));
  ({ createCloudBackend } = await import('../server/cloud-backend.mjs'));
});

function buildTestWav(durationSec, amplitude = 9000) {
  const sampleRate = 16000;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const pcmBytes = totalSamples * 2;
  const buf = Buffer.allocUnsafe(44 + pcmBytes);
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
  for (let i = 0; i < totalSamples; i++) {
    const sample = Math.round(Math.sin((i * 2 * Math.PI * 220) / sampleRate) * amplitude);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

function listenAsync(srv) {
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
}

test('Mac desktop uses local credentials to recover and polish a full 10-minute WAV with the Cloud offline', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-mac-direct-stream-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const users = new Map();
  const devicesByTokenHash = new Map();
  const ownerUser = {
    _id: 'u_owner_1',
    googleSub: 'sub_fixture',
    email: 'desktop-owner@example.invalid',
    name: 'Fixture Owner',
    isOwner: true,
  };
  users.set(ownerUser._id, ownerUser);

  const cloudStore = {
    async authenticateToken({ tokenHash }) {
      const dev = devicesByTokenHash.get(tokenHash);
      if (!dev) return null;
      return { kind: 'device', device: dev, user: users.get(dev.userId) || null, guestSession: null, guestHostDevice: null };
    },
    async registerOrUpdateHostDevice({ installationId, deviceName, tokenHash, userId, now }) {
      const dev = { _id: 'dev_mac_1', installationId, name: deviceName, kind: deviceName === 'GuestPhone' ? 'phone' : 'desktop', userId: userId || ownerUser._id, lastSeenAt: now };
      devicesByTokenHash.set(tokenHash, dev);
      return { device: dev, user: ownerUser };
    },
    async listUserDevicesAndGuests() {
      return { devices: [], hostedGuests: [], activeGuest: null };
    },
    async registerDeliveryKey() { return true; },
    async getUserKeys() { return null; },
  };

  let cloudTranscribeHits = 0;
  const cloudHandler = createCloudBackend({
    store: cloudStore,
    keystoreSecret: 'a'.repeat(40),
    deliveryRelaySecret: 'b'.repeat(40),
    ownerEmail: ownerUser.email, ownerSubject: ownerUser.googleSub,
    ownerEnv: {
      ELEVENLABS_API_KEY: 'hosted-speech-fixture',
      OPENAI_API_KEY: 'hosted-judge-fixture',
    },
    fetchImpl: async () => {
      cloudTranscribeHits++;
      throw new Error('Desktop should stream directly to provider, not proxy audio through Cloud!');
    },
    enableHostedHistory: false,
  });

  const cloudHttp = http.createServer((req, res) => cloudHandler(req, res));
  const cloudPort = await listenAsync(cloudHttp);
  t.after(() => cloudHttp.close());
  const cloudOrigin = `http://127.0.0.1:${cloudPort}`;

  const macDataDir = path.join(tmpDir, 'mac-data');
  fs.mkdirSync(path.join(macDataDir, 'recordings'), { recursive: true });

  const regRes = await fetch(`${cloudOrigin}/api/cloud/devices/register-host`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ installationId: 'tb-desk-mac-direct-1234', name: 'Fixture Desktop' }),
  }).then((r) => r.json());
  assert.equal(regRes.ok, true);

  // Reject non-desktop or guest callers on /api/providers/desktop-bootstrap
  const unauthBoot = await fetch(`${cloudOrigin}/api/providers/desktop-bootstrap`, { method: 'POST' });
  assert.equal(unauthBoot.status, 401);
  const phoneReg = await fetch(`${cloudOrigin}/api/cloud/devices/register-host`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ installationId: 'tb-phone-test-9999', name: 'GuestPhone' }),
  }).then((r) => r.json());
  const phoneBoot = await fetch(`${cloudOrigin}/api/providers/desktop-bootstrap`, {
    method: 'POST',
    headers: { authorization: `Bearer ${phoneReg.token}` },
  });
  assert.equal(phoneBoot.status, 403);

  const linkKey = crypto.randomBytes(32);
  fs.writeFileSync(path.join(macDataDir, 'cloud-link.key'), linkKey.toString('base64'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', linkKey, iv);
  const ct = Buffer.concat([cipher.update(regRes.token, 'utf8'), cipher.final()]);
  const tokenEnc = `${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`;
  fs.writeFileSync(path.join(macDataDir, 'cloud-link.json'), JSON.stringify({
    installationId: 'tb-desk-mac-direct-1234',
    cloudUrl: cloudOrigin,
    device: regRes.device,
    account: { signedIn: true, sub: ownerUser.googleSub, email: ownerUser.email, name: ownerUser.name, isOwner: true },
    tokenEnc,
  }));

  // 10-minute (600s = 19.2 MB!) WAV file on Mac disk - must be uploaded in EXACTLY ONE unsplit call!
  const tenMinWav = buildTestWav(600);
  assert.ok(tenMinWav.length > 19_000_000);
  const failedId = 'desk-failed10min0001';
  fs.writeFileSync(path.join(macDataDir, 'recordings', `${failedId}.wav`), tenMinWav);
  fs.writeFileSync(path.join(macDataDir, 'desktop-history.json'), JSON.stringify([{
    id: failedId,
    requestId: failedId,
    mode: 'dictation',
    language: 'he',
    targetLanguage: 'en',
    providers: ['elevenlabs'],
    audioFile: `${failedId}.wav`,
    mimeType: 'audio/wav',
    hasAudio: true,
    status: 'failed',
    error: 'SELECTED_PROVIDER_UNAVAILABLE',
    durationSec: 600,
    createdAt: new Date().toISOString(),
  }]));

  let directElevenCalls = 0;
  let directUploadedBytes = 0;
  let directSolCalls = 0;

  const macFetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith(cloudOrigin)) throw new Error('Fixture Cloud is offline');
    if (u === 'https://api.elevenlabs.io/v1/speech-to-text') {
      directElevenCalls++;
      assert.equal(init.headers?.['xi-api-key'], 'el-direct-stream-key');
      const filePart = init.body?.get?.('file');
      directUploadedBytes = filePart ? filePart.size : 0;
      return new Response(JSON.stringify({ text: 'תמלול מלא של עשר דקות ברצף בקריאה אחת ישירה ללא חלוקה לקטעים.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (u === 'https://api.openai.com/v1/responses') {
      directSolCalls++;
      assert.equal(init.headers?.authorization, 'Bearer sk-direct-sol-key');
      const reqBody = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify({
        status: 'completed',
        model: reqBody.model || 'gpt-6.2-sol',
        service_tier: reqBody.service_tier || 'ultrafast',
        output: [{
          content: [{
            type: 'output_text',
            text: JSON.stringify({
              transcript: 'תמלול מלא של עשר דקות ברצף',
              output: 'תמלול מלוטש של עשר דקות ברצף בקריאה אחת.',
              uncertainties: [],
              corrections: [],
            }),
          }],
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const macToken = 'm'.repeat(48);
  const macServer = createServer({
    token: macToken,
    dataDirectory: macDataDir,
    cloudUrl: cloudOrigin,
    providerEnv: { OWNER_GOOGLE_EMAIL: ownerUser.email, OWNER_GOOGLE_SUB: ownerUser.googleSub, ELEVENLABS_API_KEY: 'el-direct-stream-key', OPENAI_API_KEY: 'sk-direct-sol-key' },
    providerFetcher: macFetcher,
  });
  const macPort = await listenAsync(macServer);
  t.after(() => macServer.close());

  const headers = { authorization: `Bearer ${macToken}`, 'content-type': 'application/json' };

  // 1. Retranscribe recovery of the 10-minute (19.2 MB) failed recording uploads in EXACTLY 1 unsplit call!
  const recovRes = await fetch(`http://127.0.0.1:${macPort}/api/history/retranscribe`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: failedId, mode: 'dictation', language: 'he', providers: ['elevenlabs'] }),
  });
  assert.equal(recovRes.status, 200);
  const recovJson = await recovRes.json();
  assert.equal(recovJson.status, 'completed');
  assert.equal(directElevenCalls, 1, '10-minute WAV must upload in ONE single unsplit call, not chunked!');
  assert.equal(directUploadedBytes, tenMinWav.length);
  assert.equal(cloudTranscribeHits, 0);
  assert.match(recovJson.output, /עשר דקות ברצף בקריאה אחת ישירה/);

  // Polishing uses the independently configured local judge.
  const polishId = 'desk-new10minpolish1';
  fs.writeFileSync(path.join(macDataDir, 'recordings', `${polishId}.wav`), tenMinWav);
  const trRes = await fetch(`http://127.0.0.1:${macPort}/api/transcribe`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: polishId,
      audioFile: `${polishId}.wav`,
      mimeType: 'audio/wav',
      mode: 'polish',
      language: 'he',
      targetLanguage: 'en',
      providers: ['elevenlabs'],
      deliverToDesktop: false,
      source: 'desktop',
      durationSec: 600,
    }),
  });
  assert.equal(trRes.status, 200);
  const trJson = await trRes.json();
  assert.equal(trJson.status, 'completed');
  assert.equal(directElevenCalls, 2); // 1 for retranscribe + 1 for new 10-min recording = ZERO chunking!
  assert.equal(directSolCalls, 1);
  assert.equal(trJson.output, 'תמלול מלוטש של עשר דקות ברצף בקריאה אחת.');
});

test('desktop sends one intact disk-backed WAV through the production multipart stream', async (t) => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-direct-wire-'));
  t.after(() => fs.rmSync(dataDirectory, { recursive: true, force: true }));
  const requestId = 'desk-direct-wire-audio';
  const audioFile = `${requestId}.wav`;
  const wav = buildTestWav(600);
  const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  fs.mkdirSync(path.join(dataDirectory, 'recordings'));
  fs.writeFileSync(path.join(dataDirectory, 'recordings', audioFile), wav);
  const sourceDigest = sha256(wav);
  const uploads = [];
  const provider = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/speech-to-text');
      assert.equal(req.headers['xi-api-key'], 'fixture-only');
      const match = /^multipart\/form-data; boundary=(.+)$/.exec(req.headers['content-type']);
      assert.ok(match);
      const trailer = Buffer.from(`\r\n--${match[1]}--\r\n`);
      const wireBytes = Number(req.headers['content-length']);
      const headerBytes = wireBytes - wav.length - trailer.length;
      assert.ok(headerBytes > 0 && headerBytes < 4096);
      let wireCount = 0;
      let audioCount = 0;
      const hash = crypto.createHash('sha256');
      const preamble = [];
      const epilogue = [];
      for await (const chunk of req) {
        const audioStart = Math.max(0, headerBytes - wireCount);
        const audioEnd = headerBytes + wav.length - wireCount;
        if (audioStart) preamble.push(chunk.subarray(0, audioStart));
        if (audioEnd < chunk.length) epilogue.push(chunk.subarray(Math.max(0, audioEnd)));
        if (audioEnd > audioStart && audioStart < chunk.length) {
          const bytes = chunk.subarray(audioStart, audioEnd);
          audioCount += bytes.length;
          hash.update(bytes);
        }
        wireCount += chunk.length;
      }
      const header = Buffer.concat(preamble).toString('utf8');
      assert.match(header, /name="model_id"\r\n\r\nscribe_v3\r\n/);
      assert.match(header, /name="file"; filename="recording\.wav"\r\nContent-Type: audio\/wav\r\n\r\n$/);
      assert.deepEqual(Buffer.concat(epilogue), trailer);
      assert.equal(wireCount, wireBytes);
      uploads.push({ bytes: audioCount, sha256: hash.digest('hex') });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: 'Synthetic streaming transcript.' }));
    } catch (error) {
      uploads.push({ error });
      res.writeHead(500).end();
    }
  });
  const providerPort = await listenAsync(provider);
  t.after(() => provider.close());
  // Redirect solely at the socket boundary; keep the native multipart builder and fs stream.
  t.mock.method(https, 'request', (url, options, callback) => {
    assert.equal(url, 'https://api.elevenlabs.io/v1/speech-to-text');
    return http.request(`http://127.0.0.1:${providerPort}/v1/speech-to-text`, options, callback);
  });

  const token = 'w'.repeat(48);
  const desktop = createServer({ token, dataDirectory, providerEnv: { ELEVENLABS_API_KEY: 'fixture-only' } });
  const port = await listenAsync(desktop);
  t.after(() => desktop.close());
  const started = performance.now();
  const response = await fetch(`http://127.0.0.1:${port}/api/transcribe`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId, audioFile, mimeType: 'audio/wav', language: 'en', mode: 'dictation',
      providers: ['elevenlabs'], source: 'desktop', deliverToDesktop: false, durationSec: 600 }),
  });
  assert.ifError(uploads[0]?.error);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).output, 'Synthetic streaming transcript.');
  assert.deepEqual(uploads, [{ bytes: wav.length, sha256: sourceDigest }]);
  t.diagnostic(`${wav.length} audio bytes, matching SHA-256 ${sourceDigest}, one request, ${Math.round(performance.now() - started)} ms`);
});
