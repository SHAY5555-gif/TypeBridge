import { definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';

// Bespoke Vercel UI SDK primitive for the TypeBridge Live Dictation Orb.
const dictationOrbPrimitive = definePrimitive({
  name: 'dictation-orb',
  options: {
    recording: 'boolean',
    transcribing: 'boolean',
    voiceActive: 'boolean',
    disabled: 'boolean',
    onToggle: 'callback',
  },
  state: (options) => ({
    recording: Boolean(options.recording),
    transcribing: Boolean(options.transcribing),
    voiceActive: Boolean(options.voiceActive),
    disabled: Boolean(options.disabled),
  }),
  sync: (options) => ({
    recording: Boolean(options.recording),
    transcribing: Boolean(options.transcribing),
    voiceActive: Boolean(options.voiceActive),
    disabled: Boolean(options.disabled),
  }),
  api: ({ store, options }) => ({
    toggle() {
      const s = store.get();
      if (s.disabled) return;
      options.onToggle?.(!s.recording);
    },
  }),
  slots: (slot) => ({
    root: slot({
      state: (s) => s,
      attrs: (s) => ({
        type: 'button',
        'aria-pressed': s.recording ? 'true' : 'false',
        'aria-busy': s.transcribing ? 'true' : undefined,
        disabled: s.disabled || undefined,
        'data-recording': s.recording ? '' : undefined,
        'data-transcribing': s.transcribing ? '' : undefined,
        'data-voice-active': s.voiceActive ? '' : undefined,
      }),
      handlers: ({ api }) => ({
        onClick() {
          api.toggle();
        },
      }),
    }),
  }),
  agent: { actions: ['toggle'] },
});

const orbParts = createParts(dictationOrbPrimitive, { root: 'button' });
export const DictationOrbButton = orbParts.Root;

// Bespoke Vercel UI SDK primitive for live global shortcut key capture pills.
const shortcutCapturePrimitive = definePrimitive({
  name: 'shortcut-capture',
  options: {
    capturing: 'boolean',
    gesture: 'string',
    disabled: 'boolean',
    onToggleCapture: 'callback',
    onCancelCapture: 'callback',
  },
  state: (options) => ({
    capturing: Boolean(options.capturing),
    gesture: options.gesture || '',
    disabled: Boolean(options.disabled),
  }),
  sync: (options) => ({
    capturing: Boolean(options.capturing),
    gesture: options.gesture || '',
    disabled: Boolean(options.disabled),
  }),
  api: ({ store, options }) => ({
    toggleCapture() {
      const s = store.get();
      if (s.disabled) return;
      options.onToggleCapture?.(!s.capturing);
    },
    cancelCapture() {
      const s = store.get();
      if (s.capturing) options.onCancelCapture?.();
    },
  }),
  slots: (slot) => ({
    root: slot({
      state: (s) => s,
      attrs: (s) => ({
        type: 'button',
        'aria-pressed': s.capturing ? 'true' : 'false',
        disabled: s.disabled || undefined,
        'data-capturing': s.capturing ? '' : undefined,
        'data-has-gesture': s.gesture ? '' : undefined,
      }),
      handlers: ({ api, store }) => ({
        onClick() {
          api.toggleCapture();
        },
        onKeyDown(event) {
          if (store.get().capturing && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            api.cancelCapture();
          }
        },
      }),
    }),
  }),
  agent: { actions: ['toggleCapture', 'cancelCapture'] },
});

const shortcutParts = createParts(shortcutCapturePrimitive, { root: 'button' });
export const ShortcutCapturePill = shortcutParts.Root;
