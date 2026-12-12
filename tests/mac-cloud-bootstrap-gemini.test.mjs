import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

function buildTestWav(durationSec) {
  const sampleRate = 16000;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const pcmBytes = totalSamples * 2;
  const buf = Buffer.alloc(44 + pcmBytes);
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
    buf.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 220) / sampleRate) * 9000), 44 + i * 2);
  }
  return buf;
}

function listenAsync(srv) {
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
}

test('a signed-in non-owner enters local keys and sends a two-minute recording directly from the Mac', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-mac-boot-gemini-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const previousEnv = process.env;
  process.env = {
    TYPEBRIDGE_POLICY_FILE: path.join(tmpDir, 'no-policy.json'), TEMP: tmpDir, TMPDIR: tmpDir,
    ...(process.platform === 'win32' && { SystemRoot: previousEnv.SystemRoot }),
  };
  t.after(() => { process.env = previousEnv; });
  const { createServer } = await import('../server/index.mjs');
  const { createCloudBackend } = await import('../server/cloud-backend.mjs');

  const ownerUser = { _id: 'u_owner_1', googleSub: 'sub_owner', email: 'owner@example.com', name: 'Owner', isOwner: true };
  const devicesByTokenHash = new Map();
  const cloudStore = {
    async authenticateToken({ tokenHash }) {
      const dev = devicesByTokenHash.get(tokenHash);
      if (!dev) return null;
      return { kind: 'device', device: dev, user: ownerUser, guestSession: null, guestHostDevice: null };
    },
    async registerOrUpdateHostDevice({ installationId, deviceName, tokenHash, now }) {
      const dev = { _id: 'dev_mac_1', installationId, name: deviceName, kind: 'desktop', userId: ownerUser._id, lastSeenAt: now };
      devicesByTokenHash.set(tokenHash, dev);
      return { device: dev, user: ownerUser };
    },
    async listUserDevicesAndGuests() { return { devices: [], hostedGuests: [], activeGuest: null }; },
    async registerDeliveryKey() { return true; },
    async getUserKeys() { return null; },
  };

  let cloudProviderHits = 0;
  const cloudHandler = createCloudBackend({
    store: cloudStore,
    keystoreSecret: 'a'.repeat(40),
    deliveryRelaySecret: 'b'.repeat(40),
    ownerEmail: 'owner@example.com', ownerSubject: 'sub_owner',
    ownerEnv: {
      ELEVENLABS_API_KEY: 'el-boot-key',
      GEMINI_API_KEY: 'gm-boot-key',
      GEMINI_CREDENTIAL_SCOPE: 'personal',
      GEMINI_CREDENTIAL_ITEM_ID: 'item-personal',
      GEMINI_CREDENTIAL_PROJECT_ID: 'project-personal',
      TYPEBRIDGE_GEMINI_ALLOWED_ITEM: 'item-personal',
      TYPEBRIDGE_GEMINI_ALLOWED_PROJECT: 'project-personal',
    },
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
      assert.equal(init.headers['x-goog-api-key'], 'gm-boot-key');
      cloudProviderHits++;
      return Response.json({ status: 'completed', output_text: 'Synthetic hosted speech.' });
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
    body: JSON.stringify({ installationId: 'tb-desk-mac-boot-1234', name: 'MacBook-Air.local' }),
  }).then((r) => r.json());
  assert.equal(regRes.ok, true);

  const linkKey = crypto.randomBytes(32);
  fs.writeFileSync(path.join(macDataDir, 'cloud-link.key'), linkKey.toString('base64'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', linkKey, iv);
  const ct = Buffer.concat([cipher.update(regRes.token, 'utf8'), cipher.final()]);
  fs.writeFileSync(path.join(macDataDir, 'cloud-link.json'), JSON.stringify({
    installationId: 'tb-desk-mac-boot-1234',
    cloudUrl: cloudOrigin,
    device: regRes.device,
    account: { signedIn: true, sub: 'sub_owner', email: 'owner@example.com', name: 'Owner', isOwner: true },
    tokenEnc: `${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`,
  }));

  // About 2 minutes of audio: larger than the 3 MB Cloud inline limit.
  const wav = buildTestWav(118);
  assert.ok(wav.length > 3 * 1024 * 1024);
  const recId = 'desk-9de3a40e692f492a';
  fs.writeFileSync(path.join(macDataDir, 'recordings', `${recId}.wav`), wav);

  const calls = [];
  const cloudKeyWrites = [];
  const macFetcher = async (url, init = {}) => {
    const u = String(url);
    if (new URL(u).origin === cloudOrigin) {
      if (new URL(u).pathname === '/api/providers/keys' && init.method === 'POST') cloudKeyWrites.push('POST');
      if (['/api/transcribe', '/api/rewrite'].includes(new URL(u).pathname)) calls.push(['hosted', new URL(u).pathname]);
      return fetch(url, init);
    }
    if (u === 'https://api.elevenlabs.io/v1/speech-to-text') {
      calls.push(['elevenlabs', init.headers['xi-api-key'], init.body.get('file').size]);
      return new Response(JSON.stringify({ text: 'תמלול של שתי דקות ישירות מהמחשב.' }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (u === 'https://generativelanguage.googleapis.com/v1beta/interactions') {
      calls.push(['gemini', init.headers['x-goog-api-key']]);
      return Response.json({ status: 'completed', output_text: 'Synthetic transcription.' });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const macToken = 'm'.repeat(48);
  const macServer = createServer({
    token: macToken,
    dataDirectory: macDataDir,
    cloudUrl: cloudOrigin,
    // The shipped app has no owner email locally, so this account is non-owner on the Mac.
    providerEnv: { OWNER_GOOGLE_EMAIL: 'not-this-account@example.com' },
    providerFetcher: macFetcher,
  });
  const macPort = await listenAsync(macServer);
  t.after(() => macServer.close());
  const headers = { authorization: `Bearer ${macToken}`, 'content-type': 'application/json' };

  const desktopUrl = `http://127.0.0.1:${macPort}`;
  const post = (endpoint, body) => fetch(desktopUrl + endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
  const shortSpeech = requestId => post('/api/transcribe', {
    requestId, audioBase64: 'AA==', mimeType: 'audio/wav', providers: ['gemini'],
  });
  assert.equal((await shortSpeech('fixture-no-consent')).status, 503);
  assert.equal(cloudProviderHits, 0);
  assert.equal((await post('/api/providers/hosted-processing', { enabled: true })).status, 200);
  const hostedSpeech = await shortSpeech('fixture-hosted-speech');
  assert.equal(hostedSpeech.status, 200);
  assert.equal((await hostedSpeech.json()).output, 'Synthetic hosted speech.');
  assert.equal(cloudProviderHits, 1);
  assert.deepEqual(calls, [['hosted', '/api/transcribe']]);
  assert.equal((await post('/api/providers/hosted-processing', { enabled: false })).status, 200);
  assert.equal((await shortSpeech('fixture-withdrawn')).status, 503);
  assert.equal(cloudProviderHits, 1);
  calls.length = 0;

  const configured = await fetch(`http://127.0.0.1:${macPort}/api/providers/keys`, {
    method: 'POST', headers, body: JSON.stringify({ elevenlabs: 'local-speech-fixture', gemini: 'local-gemini-fixture' }),
  });
  assert.equal(configured.status, 200);
  assert.equal((await configured.json()).providerKeys.isolated, true);

  const res = await fetch(`http://127.0.0.1:${macPort}/api/transcribe`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      requestId: recId,
      audioFile: `${recId}.wav`,
      mimeType: 'audio/wav',
      mode: 'dictation',
      language: 'he',
      targetLanguage: 'en',
      providers: ['elevenlabs'],
      deliverToDesktop: false,
      source: 'desktop',
      durationSec: 118,
    }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  assert.equal(json.status, 'completed');
  assert.deepEqual(calls, [['elevenlabs', 'local-speech-fixture', wav.length]]);
  assert.match(json.output, /שתי דקות/);

  const gemini = await fetch(`http://127.0.0.1:${macPort}/api/transcribe`, {
    method: 'POST', headers,
    body: JSON.stringify({ requestId: 'fixture-gemini', audioBase64: 'AA==', mimeType: 'audio/wav', providers: ['gemini'] }),
  });
  assert.equal(gemini.status, 200);
  assert.deepEqual(calls, [['elevenlabs', 'local-speech-fixture', wav.length], ['gemini', 'local-gemini-fixture']]);
  assert.equal(cloudProviderHits, 1);
  assert.deepEqual(cloudKeyWrites, []);
});
