import test from 'node:test';
import assert from 'node:assert/strict';
import { processRecording } from '../server/pipeline.mjs';

test('one provider with unclear speech still requires human review', async () => {
  const result = await processRecording({ providers: [], mode: 'dictation' }, {
    adapters: [{ id: 'one', configured: true, transcribe: async () => 'Meet [unclear] tomorrow' }],
    judge: { configured: false },
  });
  assert.equal(result.needsReview, true);
  assert.equal(result.output, 'Meet [unclear] tomorrow');
});
