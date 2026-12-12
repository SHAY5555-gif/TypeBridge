import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRewrite, rewriteText } from '../server/rewrite.mjs';
import { createServer } from '../server/index.mjs';

const input = (patch = {}) => validateRewrite({ requestId: 'rewrite-example', text: 'I, uh, I has a question.', ...patch });
const judge = { configured: true, provider: 'sol', model: 'gpt-6.1-sol', resolve: async () => ({
  output: 'I have a question.', uncertainties: [], corrections: ['Removed repetition and corrected the verb.'],
}) };

test('rewriting uses the edited text only and preserves the original for undo', async () => {
  for (const source of ['I, uh, I has a question.', 'אני אה אני רוצה לשלוח את זה מחר אולי.']) {
    const registry = { judge: { ...judge, resolve: async data => {
      assert.equal(data.mode, 'polish');
      assert.deepEqual(data.candidates, [{ provider: 'edited-draft', text: source }]);
      return { output: 'A valid result', uncertainties: ['uncertain name'], corrections: [] };
    } } };
    const result = await rewriteText(input({ text: source }), registry);
    assert.equal(result.original, source);
    assert.equal(result.needsReview, true);
  }
});

test('rewrite validation rejects empty, oversized, and automatic delivery requests', () => {
  for (const patch of [{ text: ' ' }, { text: 'a'.repeat(2_000_001) }, { requestId: 'x' }, { mode: 'dictation' }, { language: '12345' }, { language: '<script>' }, { targetLanguage: 'auto' }, { context: [] }, { deliverToDesktop: true }]) {
    assert.throws(() => input(patch));
  }
});

test('rewrite failure cannot be presented as a successful edit', async () => {
  await assert.rejects(rewriteText(input(), { judge: { configured: false } }), /JUDGE_NOT_CONFIGURED/);
  for (const result of [{ output: '' }, { output: 'x', uncertainties: [] }, { output: 'a'.repeat(4_000_001), uncertainties: [], corrections: [] }]) {
    await assert.rejects(rewriteText(input(), { judge: { ...judge, resolve: async () => result } }), /REWRITE_FAILED/);
  }
  await assert.rejects(rewriteText(input(), { judge: { ...judge, resolve: async () => { throw Error('secret-provider-message'); } } }), error => error.code === 'REWRITE_FAILED' && !error.message.includes('secret'));
});

test('rewriting is authenticated, idempotent, separate from ASR and never queues insertion', async t => {
  let calls = 0;
  const registry = { adapters: [], judge: { ...judge, resolve: async data => { calls++; await new Promise(r => setTimeout(r, 20)); return judge.resolve(data); } } };
  const token = 'r'.repeat(48), server = createServer({ token, registry });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const post = (route, body, auth = true) => fetch(root + route, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const draft = { requestId: 'rewrite-live-draft', text: 'I, uh, I has a question.' };
  const receiver = { clientId: 'desktop-test', name: 'Test' };
  await post('/api/desktop/poll', receiver);
  assert.equal((await post('/api/rewrite', draft, false)).status, 401);
  const pair = await Promise.all([post('/api/rewrite', draft), post('/api/rewrite', draft)]);
  assert.equal(pair[0].status, 200);
  assert.deepEqual(await pair[0].json(), await pair[1].json());
  assert.equal(calls, 1);
  assert.equal((await post('/api/rewrite', { ...draft, text: 'changed' })).status, 409);
  assert.deepEqual((await (await post('/api/desktop/poll', receiver)).json()).jobs, []);
  // Only the separate explicit send action may deliver the reviewed version.
  const send = await post('/api/desktop/send', { requestId: 'approved-version', text: 'I have a question.', desktopTargetId: receiver.clientId });
  assert.equal(send.status, 200);
  const jobs = (await (await post('/api/desktop/poll', receiver)).json()).jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].text, 'I have a question.');
});
