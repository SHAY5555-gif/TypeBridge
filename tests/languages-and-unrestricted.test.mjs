import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLD_LANGUAGES,
  resolveLanguageMeta,
  validateLanguageInput,
  searchLanguages,
} from '../server/languages.mjs';
import { rewriteText, validateRewrite } from '../server/rewrite.mjs';

test('world language catalog includes 110+ languages covering India, Sri Lanka, and Philippines', () => {
  assert.ok(WORLD_LANGUAGES.length >= 110);

  const indiaCodes = searchLanguages('India').map((x) => x.code);
  for (const expected of ['hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'ur', 'or', 'as', 'ne', 'sa']) {
    assert.ok(indiaCodes.includes(expected), `Missing Indian language ${expected}`);
  }
  assert.ok(searchLanguages('הודו').some((x) => x.code === 'hi'));

  const sriLankaCodes = searchLanguages('Sri Lanka').map((x) => x.code);
  assert.ok(sriLankaCodes.includes('si'));
  assert.ok(sriLankaCodes.includes('ta'));
  assert.ok(searchLanguages('סרי לנקה').some((x) => x.code === 'si'));

  const phCodes = searchLanguages('Philippines').map((x) => x.code);
  for (const expected of ['fil', 'ceb', 'ilo', 'hil', 'war', 'bik', 'pam', 'pag']) {
    assert.ok(phCodes.includes(expected), `Missing Philippine language ${expected}`);
  }
  assert.ok(searchLanguages('פיליפינים').some((x) => x.code === 'fil'));
});

test('language validation & metadata resolution handle aliases, BCP-47 tags, and custom dialects', () => {
  assert.equal(validateLanguageInput('auto', { allowAuto: true }), 'auto');
  assert.equal(validateLanguageInput('auto', { allowAuto: false }), null);
  assert.equal(validateLanguageInput('Hindi'), 'hi');
  assert.equal(validateLanguageInput('Sinhala'), 'si');
  assert.equal(validateLanguageInput('Tagalog'), 'fil');
  assert.equal(validateLanguageInput('פיליפינית'), 'fil');

  assert.equal(validateLanguageInput('Hinglish'), 'Hinglish');
  assert.equal(validateLanguageInput('Sri Lankan Tamil'), 'Sri Lankan Tamil');
  assert.equal(validateLanguageInput('ta-LK'), 'ta');
  assert.equal(validateLanguageInput('ta-SG'), 'ta-SG');

  assert.equal(validateLanguageInput(''), null);
  assert.equal(validateLanguageInput('12345'), null);
  assert.equal(validateLanguageInput('\u0007bell'), null);
  assert.equal(validateLanguageInput('<script>'), null);

  const siMeta = resolveLanguageMeta('si');
  assert.equal(siMeta.elevenlabsCode, 'sin');
  assert.equal(siMeta.bcp47, 'si-LK');

  const taLkMeta = resolveLanguageMeta('ta-LK');
  assert.equal(taLkMeta.code, 'ta');
  assert.equal(taLkMeta.bcp47, 'ta-LK');

  const filMeta = resolveLanguageMeta('Tagalog');
  assert.equal(filMeta.code, 'fil');
  assert.equal(filMeta.elevenlabsCode, 'fil');

  const customMeta = resolveLanguageMeta('Hinglish');
  assert.equal(customMeta.isCustom, true);
  assert.equal(customMeta.displayName, 'Hinglish');
});

test('rewriteText processes >25000 char input in chunks for any target language', async () => {
  const longText = Array.from({ length: 420 }, (_, idx) => `Line ${idx}: long dictation content for multi-hour translation testing.`).join('\n');
  assert.ok(longText.length > 25000);
  const validated = validateRewrite({
    requestId: 'rewrite-long-1',
    text: longText,
    mode: 'translate',
    language: 'Hindi',
    targetLanguage: 'Cebuano',
    context: '',
  });
  assert.equal(validated.language, 'hi');
  assert.equal(validated.targetLanguage, 'ceb');

  let calls = 0;
  const judge = {
    configured: true,
    provider: 'sol',
    model: 'gpt-6.1-sol',
    resolve: async (payload) => {
      calls++;
      assert.equal(payload.language, 'hi');
      assert.equal(payload.targetLanguage, 'ceb');
      const chunk = payload.candidates[0].text;
      return {
        output: `CEB:${chunk}`,
        uncertainties: [],
        corrections: [],
      };
    },
  };
  const res = await rewriteText(validated, { judge });
  assert.ok(calls >= 2);
  assert.ok(res.output.includes('CEB:Line 0:'));
  assert.ok(res.output.includes('Line 419:'));
});
