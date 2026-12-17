import test from 'node:test';
import assert from 'node:assert/strict';
import { handlers } from '@ui-sdk/core/renderer';
import { dictationOrbPrimitive, shortcutCapturePrimitive } from '../ui-src/recording-controls.mjs';

test('the Studio record button accepts a second recording during transcription and stops it exactly once', t => {
  const events = [];
  const orb = dictationOrbPrimitive({ recording: false, onToggle: next => events.push(next) });
  t.after(() => orb.destroy());
  const root = orb.part('root');
  const click = () => handlers(root).click(new Event('click'));
  click();
  const during = { transcribing: true, onToggle: next => events.push('pending:' + next) };
  orb.setOptions({ ...during, recording: true });
  click();
  orb.setOptions({ ...during, recording: false });
  click();
  orb.setOptions({ ...during, recording: true });
  click();
  orb.setOptions({ ...during, disabled: true });
  click();
  assert.deepEqual(events, [true, 'pending:false', 'pending:true', 'pending:false']);
});

test('a dictation shortcut can be assigned and its capture cancelled with Escape', t => {
  const events = [];
  const opts = { onToggleCapture: next => events.push(next), onCancelCapture: () => events.push('cancel') };
  const control = shortcutCapturePrimitive(opts);
  t.after(() => control.destroy());
  const root = control.part('root');
  handlers(root).click(new Event('click'));
  control.setOptions({ ...opts, capturing: true });
  const escape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  handlers(root).keydown(escape);
  assert.equal(escape.defaultPrevented, true);
  control.setOptions({ ...opts, disabled: true });
  handlers(root).click(new Event('click'));
  assert.deepEqual(events, [true, 'cancel']);
});
