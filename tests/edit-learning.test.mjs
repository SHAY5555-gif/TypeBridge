
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createCloudBackend } from '../server/cloud-backend.mjs';

const model = 'baseten/mammoth-1';
const ownerEmail = 'owner@example.org';
const edit = { originalText: 'פתח את TypeBrdige במחשב עכשיו', editedText: 'פתח את TypeBridge במחשב עכשיו' };
const reply = (answers, { responseModel = model, provider = 'baseten' } = {}) => Response.json({
  model: responseModel,
  provider_metadata: { gateway: { routing: { finalProvider: provider } } },
  answers,
});
const score = (name, probability) => ({ name, type: 'predicate', probability });

async function startCloud(t, { fetchImpl, gatewayToken = 'test-oidc' }) {
  const ownerToken = 'owner-desktop-credential';
  const accounts = {
    [ownerToken]: { kind: 'device', user: { googleSub: 'synthetic-owner', email: ownerEmail, isOwner: true }, device: { kind: 'desktop' } },
    'reassigned-email-token': { kind: 'device', user: { googleSub: 'new-holder', email: ownerEmail, isOwner: true }, device: { kind: 'desktop' } },
    'student-token': { kind: 'device', user: { email: 'student@example.test', isOwner: false }, device: { kind: 'desktop' } },
    'guest-token': { kind: 'guest', hostUser: { googleSub: 'synthetic-owner', email: ownerEmail, isOwner: true }, hostDevice: { kind: 'desktop' } },
    'wrong-owner-token': { kind: 'device', user: { email: 'other@example.test', isOwner: true }, device: { kind: 'desktop' } },
    'unsigned-token': { kind: 'device', user: null, device: { kind: 'desktop' } },
  };
  const auth = new Map(Object.entries(accounts).map(([token, role]) => [createHash('sha256').update(token).digest('hex'), role]));
  const handler = createCloudBackend({
    store: { authenticateToken: ({ tokenHash }) => auth.get(tokenHash) },
    ownerEmail, ownerSubject: 'synthetic-owner',
    keystoreSecret: 'test-only-keystore-secret',
    getEditGatewayToken: () => gatewayToken,
    fetchImpl,
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return async (body, token = ownerToken) => fetch('http://127.0.0.1:' + server.address().port + '/api/dictionary/learn-edit', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('owner edit learning sends full text to Mammoth and scores dictionary safety separately', async t => {
  const calls = [];
  const post = await startCloud(t, {
    async fetchImpl(url, options) {
      calls.push({ url, headers: options.headers, body: JSON.parse(options.body) });
      return reply([
        score('dictionary_1', 0.10), score('correction_1', 0.99),
        score('correction_0', 0.98), score('dictionary_0', 0.99),
      ]);
    },
  });
  const originalText = 'פגישה עם אוריאן מחר במשרד הגדול ליד התחנה';
  const editedText = 'פגישה עם אוריין מחר במשרד הקטן ליד התחנה בבוקר';
  const response = await post({ originalText, editedText, audioBase64: 'not-used' });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://ai-gateway.vercel.sh/v1/decisions');
  assert.equal(calls[0].headers.authorization, 'Bearer test-oidc');
  assert.equal(calls[0].body.model, model);
  assert.deepEqual(calls[0].body.providerOptions, { gateway: { only: ['baseten'] } });
  assert.deepEqual(JSON.parse(calls[0].body.input), {
    originalDictation: originalText,
    editedDictation: editedText,
    candidates: [
      { term: 'אוריאן', replacement: 'אוריין' },
      { term: 'הגדול', replacement: 'הקטן' },
    ],
  });
  assert.equal(JSON.stringify(calls[0].body).includes('not-used'), false);
  const result = await response.json();
  assert.deepEqual(result.decisions.map(({ learn }) => learn), [true, false]);
  assert.equal(result.model, model);
});

test('unauthorized and non-owner clients cannot use the edit Gateway', async t => {
  let calls = 0;
  const post = await startCloud(t, { fetchImpl() { calls++; } });
  for (const token of ['student-token', 'guest-token', 'wrong-owner-token', 'reassigned-email-token', 'unsigned-token']) {
    assert.equal((await post(edit, token)).status, 403);
  }
  assert.equal((await post(edit, 'unknown-token')).status, 401);
  assert.equal(calls, 0);
});

test('additions, removals, punctuation and unrelated edits skip Gateway', async t => {
  let calls = 0;
  const post = await startCloud(t, { fetchImpl() { calls++; } });
  for (const editedText of [
    'פתח את TypeBrdige במחשב עכשיו בבוקר',
    'פתח את TypeBrdige עכשיו',
    'פתח את TypeBrdige במחשב עכשיו!',
    'שלח את הקובץ החדש',
  ]) {
    const response = await post({ ...edit, editedText });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { model, decisions: [] });
  }
  assert.equal(calls, 0);
});

test('invalid Gateway responses fail without learning and low scores stay below the threshold', async t => {
  const valid = [score('correction_0', 0.98), score('dictionary_0', 0.99)];
  const responses = [
    reply(valid, { responseModel: 'another-model' }),
    reply(valid, { provider: 'another-provider' }),
    reply([score('correction_0', '0.99'), valid[1]]),
    reply([score('correction_0', 1.01), valid[1]]),
    reply([valid[0], valid[0]]),
    reply([valid[0]]),
    Response.json({}, { status: 429 }),
    reply([score('correction_0', 0.97), valid[1]]),
  ];
  const post = await startCloud(t, { fetchImpl: async () => responses.shift() });
  for (let i = 0; i < 6; i++) {
    const response = await post(edit);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'EDIT_GATEWAY_INVALID_DECISION' });
  }
  assert.equal((await post(edit)).status, 503);
  const below = await post(edit).then(r => r.json());
  assert.equal(below.decisions[0].learn, false);
  const unavailable = await startCloud(t, { gatewayToken: '', fetchImpl: undefined });
  assert.equal((await unavailable(edit)).status, 503);
});
