import { createParts } from '@ui-sdk/react/primitive';
import { dictationOrbPrimitive, shortcutCapturePrimitive } from './studio-controls.js';

const orbParts = createParts(dictationOrbPrimitive, { root: 'button' });
export const DictationOrbButton = orbParts.Root;

const shortcutParts = createParts(shortcutCapturePrimitive, { root: 'button' });
export const ShortcutCapturePill = shortcutParts.Root;
