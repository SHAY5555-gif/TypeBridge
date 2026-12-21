import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handlers } from '@ui-sdk/core/renderer';
import { dictationOrbPrimitive, shortcutCapturePrimitive } from '../ui-src/studio-controls.js';

test('the recorder dispatches one toggle per press using current host state', () => {
  const calls = [];
  const button = dictationOrbPrimitive({ onToggle: value => calls.push(['start', value]) });
  const { click } = handlers(button.part('root'));
  click(new Event('click'));
  button.setOptions({ recording: true, onToggle: value => calls.push(['stop', value]) });
  click(new Event('click'));
  button.setOptions({ disabled: true, onToggle: () => assert.fail('disabled recorder') });
  click(new Event('click'));
  assert.deepEqual(calls, [['start', true], ['stop', false]]);
});

test('shortcut capture reacts to a click and consumes Escape only while capturing', () => {
  const actions = [];
  const callbacks = {
    onToggleCapture: active => actions.push(active),
    onCancelCapture: () => actions.push('cancel'),
  };
  const button = shortcutCapturePrimitive(callbacks);
  const { click, keydown } = handlers(button.part('root'));
  const escape = () => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    keydown(event);
    return event.defaultPrevented;
  };
  assert.equal(escape(), false);
  click(new Event('click'));
  button.setOptions({ ...callbacks, capturing: true });
  assert.equal(escape(), true);
  button.setOptions({ ...callbacks, disabled: true });
  click(new Event('click'));
  assert.deepEqual(actions, [true, 'cancel']);
});
