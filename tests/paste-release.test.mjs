import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPasteRecord } from '../scripts/verify-paste-release.mjs';

const commit = 'a'.repeat(40);
const common = {
  target: 'windows-codex', state: 'inserted', exactText: true, insertions: 1,
  submitted: false, clipboardUnchanged: true, replayed: false,
};
const record = {
  commit, android: { ...common, physicalPhone: true }, desktop: { ...common, remoteSession: true },
  safety: { multiline: true, focusChange: true, readOnly: true, password: true, slowProvider: true, clipboardChange: true },
};
const check = data => verifyPasteRecord(data, 'candidate-tree', sha => sha === commit ? 'candidate-tree' : 'other-tree');

test('paste gate accepts the tested tree and rejects missing or stale source', () => {
  assert.doesNotThrow(() => check(record));
  assert.throws(() => check({ ...record, safety: undefined }));
  for (const scenario of Object.keys(record.safety)) {
    assert.throws(() => check({ ...record, safety: { ...record.safety, [scenario]: false } }));
  }
  for (const candidate of [undefined, {}, { ...record, commit: 'HEAD' }, { ...record, commit: 'b'.repeat(40) }]) {
    assert.throws(() => check(candidate));
  }
});

test('both routes need a real editor observation with exactly one insertion', () => {
  for (const source of ['android', 'desktop']) {
    assert.throws(() => check({ ...record, [source]: null }));
    for (const mismatch of [
      { target: 'test-buffer' }, { state: 'queued' }, { state: 'uncertain' }, { exactText: false },
      { insertions: 0 }, { insertions: 2 }, { submitted: true }, { clipboardUnchanged: false },
      { replayed: true }, source === 'android' ? { physicalPhone: false } : { remoteSession: false },
    ]) {
      assert.throws(() => check({ ...record, [source]: { ...record[source], ...mismatch } }));
    }
  }
});
