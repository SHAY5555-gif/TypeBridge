import { definePrimitive } from '@ui-sdk/core';

// Bespoke Vercel UI SDK primitive for the TypeBridge Live Dictation Orb.
export const dictationOrbPrimitive = definePrimitive({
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
      options().onToggle?.(!s.recording);
    },
  }),
  slots: (slot) => ({
    root: slot({
      state: (s) => s,
      attrs: (s) => ({
        type: 'button',
        'aria-pressed': s.recording ? 'true' : 'false',
        'aria-busy': s.disabled && s.transcribing ? 'true' : undefined,
        disabled: s.disabled || undefined,
        'data-recording': s.recording ? '' : undefined,
        'data-transcribing': s.transcribing ? '' : undefined,
        'data-voice-active': s.voiceActive ? '' : undefined,
      }),
      press: ({ api }) => api.toggle(),
    }),
  }),
  agent: { actions: ['toggle'] },
});

// Bespoke Vercel UI SDK primitive for live global shortcut key capture pills.
export const shortcutCapturePrimitive = definePrimitive({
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
      options().onToggleCapture?.(!s.capturing);
    },
    cancelCapture() {
      const s = store.get();
      if (s.capturing) options().onCancelCapture?.();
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
      press: ({ api }) => api.toggleCapture(),
      on: {
        keydown(event, { api, store }) {
          if (store.get().capturing && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            api.cancelCapture();
          }
        },
      },
    }),
  }),
  agent: { actions: ['toggleCapture', 'cancelCapture'] },
});
