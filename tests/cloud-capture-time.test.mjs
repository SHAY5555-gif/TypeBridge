import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSync } from '../server/cloud.mjs';

const OWNER_URL = 'https://owner-feed.convex.cloud';

function ownerSync(convexUrl) {
  const calls = [];
  const fetcher = async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ status: 'success', value: { _id: `row-${calls.length}` } }), { status: 200 });
  };
  const env = {
    TYPEBRIDGE_CONVEX_URL: convexUrl,
    PULSE_ACCESS_TOKEN: 'test-token',
    TYPEBRIDGE_RESERVED_CONVEX_URL: OWNER_URL,
  };
  const cloud = createCloudSync({
    env,
    fetcher,
    discoverParent: false,
    getAccount: () => ({ signedIn: true, email: 'owner@example.test', isOwner: true }),
  });
  return { cloud, calls };
}

test('the owner feed receives the dictation capture time in milliseconds', async () => {
  const { cloud, calls } = ownerSync(OWNER_URL);
  const createdAt = '2026-11-01T10:00:00.000Z';
  const result = await cloud.syncHistoryItems([{ id: '1', output: 'hello', createdAt, status: 'done' }]);
  assert.equal(result.synced, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, 'transcripts:add');
  assert.equal(calls[0].args.capturedAt, Date.parse(createdAt));
});

test('other databases never receive the capture time', async () => {
  const { cloud, calls } = ownerSync('https://other-db.convex.cloud');
  const result = await cloud.syncHistoryItems([{ id: '1', output: 'hello', createdAt: '2026-11-01T10:00:00.000Z' }]);
  assert.equal(result.synced, 1);
  assert.equal('capturedAt' in calls[0].args, false);
});

test('an invalid capture date is dropped instead of sent', async () => {
  const { cloud, calls } = ownerSync(OWNER_URL);
  const result = await cloud.syncHistoryItems([{ id: '1', output: 'hello', createdAt: 'not-a-date' }]);
  assert.equal(result.synced, 1);
  assert.equal('capturedAt' in calls[0].args, false);
});
