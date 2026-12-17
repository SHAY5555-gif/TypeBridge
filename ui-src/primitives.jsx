import { createParts } from '@ui-sdk/react/primitive';
import { dictationOrbPrimitive, shortcutCapturePrimitive } from './recording-controls.mjs';

const orbParts = createParts(dictationOrbPrimitive, { root: 'button' });
export const DictationOrbButton = orbParts.Root;

const shortcutParts = createParts(shortcutCapturePrimitive, { root: 'button' });
export const ShortcutCapturePill = shortcutParts.Root;
