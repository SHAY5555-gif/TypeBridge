import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVoiceCommands } from '../server/voice-commands.mjs';
import { processRecording, validateInput } from '../server/pipeline.mjs';
import { createServer } from '../server/index.mjs';

const sampleWav = Buffer.from('RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'latin1');

test('stripVoiceCommands removes English and Hebrew wake phrases only at start', () => {
  assert.equal(stripVoiceCommands('TypeBridge, hello world', { stripWake: true }), 'hello world');
  assert.equal(stripVoiceCommands('Type bridge. How are you?', { stripWake: true }), 'How are you?');
  assert.equal(stripVoiceCommands('Hey type bridge please send the email', { stripWake: true }), 'please send the email');
  assert.equal(stripVoiceCommands('TypeBridge, TypeBridge open the document', { stripWake: true }), 'open the document');
  assert.equal(stripVoiceCommands('טייפ ברידג\' שלום לכולם', { stripWake: true }), 'שלום לכולם');
  assert.equal(stripVoiceCommands('טייפברידג\', מה נשמע?', { stripWake: true }), 'מה נשמע?');
  assert.equal(stripVoiceCommands('היי טייפ ברידג\', תכתוב מייל', { stripWake: true }), 'תכתוב מייל');
  assert.equal(stripVoiceCommands('TypeBridge update TypeBridge settings', { stripWake: true }), 'update TypeBridge settings');
  assert.equal(stripVoiceCommands('TypeBridge, hello world', { stripWake: false }), 'TypeBridge, hello world');
});

test('stripVoiceCommands removes English and Hebrew stop phrases at end while preserving sentence punctuation', () => {
  assert.equal(stripVoiceCommands('שלום עולם איי פינישד', { stripStop: true }), 'שלום עולם');
  assert.equal(stripVoiceCommands('שלום עולם, אי אם פינישד.', { stripStop: true }), 'שלום עולם');
  assert.equal(stripVoiceCommands('מה שלומך היום? איים פינישד!', { stripStop: true }), 'מה שלומך היום?');
  assert.equal(stripVoiceCommands('המשפט הסתיים. I finished.', { stripStop: true }), 'המשפט הסתיים.');
  assert.equal(stripVoiceCommands('Hello world, I am finished.', { stripStop: true }), 'Hello world');
  assert.equal(stripVoiceCommands('Hello world! I\'m finished', { stripStop: true }), 'Hello world!');
  assert.equal(stripVoiceCommands('תודה רבה פינישד.', { stripStop: true }), 'תודה רבה');
  assert.equal(stripVoiceCommands('תודה רבה, פינישט', { stripStop: true }), 'תודה רבה');
  assert.equal(stripVoiceCommands('בדיקה אחרונה, איי פיניש.', { stripStop: true }), 'בדיקה אחרונה');
  assert.equal(stripVoiceCommands('הודעה חדשה אני סיימתי.', { stripStop: true }), 'הודעה חדשה');
  assert.equal(stripVoiceCommands('Call me when the build is finished. I finished.', { stripStop: true }), 'Call me when the build is finished.');
  assert.equal(stripVoiceCommands('TypeBridge, write this down I finished.', { stripWake: true, stripStop: true }), 'write this down');
  assert.equal(stripVoiceCommands('TypeBridge. I finished.', { stripWake: true, stripStop: true }), '');
  assert.equal(stripVoiceCommands('טייפ ברידג\' איי פינישד', { stripWake: true, stripStop: true }), '');
  assert.equal(stripVoiceCommands('We are finished here.', { stripStop: false }), 'We are finished here.');
});

test('processRecording strips voice commands before calling judge and on judge output in polish and translate modes', async () => {
  const seenCandidates = [];
  const adapter = { id: 'one', model: 'test-asr', configured: true, async transcribe() { return 'TypeBridge שלום עולם איי פינישד'; } };
  const judge = {
    configured: true,
    provider: 'sol',
    model: 'gpt-6.1-sol',
    async resolve(payload) {
      seenCandidates.push(payload.candidates.map(c => c.text));
      return {
        transcript: 'שלום עולם',
        output: payload.mode === 'translate' ? 'Hello world.' : 'שלום עולם!',
        uncertainties: [],
        corrections: [],
      };
    },
  };

  const polished = await processRecording(
    validateInput({
      requestId: 'voice-strip-polish-01',
      audioBuffer: sampleWav,
      mimeType: 'audio/wav',
      mode: 'polish',
      language: 'he',
      stripWakePhrase: true,
      stripStopPhrase: true,
    }, ['one']),
    { adapters: [adapter], judge },
  );
  assert.deepEqual(seenCandidates[0], ['שלום עולם']);
  assert.equal(polished.output, 'שלום עולם!');

  const translated = await processRecording(
    validateInput({
      requestId: 'voice-strip-trans-01',
      audioBuffer: sampleWav,
      mimeType: 'audio/wav',
      mode: 'translate',
      language: 'he',
      targetLanguage: 'en',
      stripWakePhrase: true,
      stripStopPhrase: true,
    }, ['one']),
    { adapters: [adapter], judge },
  );
  assert.deepEqual(seenCandidates[1], ['שלום עולם']);
  assert.equal(translated.output, 'Hello world.');
});

test('server returns emptyAfterVoiceCommandStrip cleanly without adding history when only voice commands were spoken', async t => {
  const token = 'd'.repeat(48);
  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-voicecmd-'));
  let judgeCalled = false;
  const server = createServer({
    token,
    dataDirectory: dataDir,
    registry: {
      adapters: [
        { id: 'elevenlabs', label: 'ElevenLabs Scribe v3', model: 'scribe_v3', configured: true, async transcribe() { return 'TypeBridge. I finished.'; } },
      ],
      judge: {
        configured: true,
        provider: 'sol',
        model: 'gpt-6.1-sol',
        async resolve() {
          judgeCalled = true;
          return { transcript: 'should not happen', output: 'should not happen', uncertainties: [], corrections: [] };
        },
      },
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const auth = { authorization: `Bearer ${token}` };
  const res = await fetch(root + '/api/transcribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'voice-empty-cmd-01',
      audioBase64: sampleWav.toString('base64'),
      mimeType: 'audio/wav',
      mode: 'polish',
      language: 'he',
      providers: ['elevenlabs'],
      stripWakePhrase: true,
      stripStopPhrase: true,
      source: 'desktop',
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'empty_voice_command');
  assert.equal(body.emptyAfterVoiceCommandStrip, true);
  assert.equal(body.output, '');
  assert.equal(judgeCalled, false);
  assert.equal(existsSync(path.join(dataDir, 'recordings', 'voice-empty-cmd-01.wav')), false);

  const hist = await fetch(root + '/api/history', { headers: auth }).then(r => r.json());
  assert.equal(hist.history.length, 0);
});

test('stripVoiceCommands handles default Bridgy and that\'s it in English and Hebrew ASR forms', () => {
  assert.equal(
    stripVoiceCommands("Bridgy, hello world. That's it.", { stripWake: true, stripStop: true }),
    'hello world.',
  );
  assert.equal(
    stripVoiceCommands("היי ברידג'י תכתוב הודעה דאטס איט", { stripWake: true, stripStop: true }),
    'תכתוב הודעה',
  );
  assert.equal(
    stripVoiceCommands("Bridgy. That's it.", { stripWake: true, stripStop: true }),
    '',
  );
  assert.equal(
    stripVoiceCommands("Bridgie, send the file and that's it!", { stripWake: true, stripStop: true }),
    'send the file',
  );
  assert.equal(
    stripVoiceCommands('Bridge e, hello, that is it.', { stripWake: true, stripStop: true }),
    'hello',
  );
  assert.equal(
    stripVoiceCommands("Bridgy, I think that's it for today, that's it.", { stripWake: true, stripStop: true }),
    "I think that's it for today",
  );
});

test('stripVoiceCommands respects explicit wakePhrase and stopPhrase without stripping unrelated legacy commands', () => {
  const opts = { stripWake: true, stripStop: true, wakePhrase: 'Bridgy', stopPhrase: "that's it" };
  assert.equal(
    stripVoiceCommands("Bridgy, TypeBridge is awesome. That's it.", opts),
    'TypeBridge is awesome.',
  );
  assert.equal(
    stripVoiceCommands("Bridgy, I finished the report. That's it.", opts),
    'I finished the report.',
  );
});

test('stripVoiceCommands supports custom single and comma-separated phrases in English and Hebrew', () => {
  const customOpts = {
    stripWake: true,
    stripStop: true,
    wakePhrase: 'Jarvis, Computer',
    stopPhrase: 'over and out, זהו',
  };
  assert.equal(
    stripVoiceCommands('Hey Jarvis, please check this over and out.', customOpts),
    'please check this',
  );
  assert.equal(
    stripVoiceCommands('Computer, open mail, זהו!', customOpts),
    'open mail',
  );
  assert.equal(
    stripVoiceCommands('התחל, שלום לכולם זהו.', {
      stripWake: true,
      stripStop: true,
      wakePhrase: 'התחל',
      stopPhrase: 'זהו',
    }),
    'שלום לכולם',
  );
  assert.equal(
    stripVoiceCommands('StartNow, check it. StopNow!', {
      stripWake: true,
      stripStop: true,
      wakePhrase: 'StartNow',
      stopPhrase: 'StopNow',
    }),
    'check it.',
  );
  assert.equal(
    stripVoiceCommands('thank you! dont stop', { stripStop: true, stopPhrase: "don't stop" }),
    'thank you!',
  );
});

test('HTTP /api/transcribe honours custom wakePhrase and stopPhrase and skips history when empty after strip', async t => {
  const token = 'e'.repeat(48);
  const dataDir = mkdtempSync(path.join(tmpdir(), 'typebridge-voicecustom-'));
  let nextTranscript = '';
  const judgeSeen = [];
  const server = createServer({
    token,
    dataDirectory: dataDir,
    registry: {
      adapters: [
        { id: 'elevenlabs', label: 'ElevenLabs Scribe v3', model: 'scribe_v3', configured: true, async transcribe() { return nextTranscript; } },
      ],
      judge: {
        configured: true,
        provider: 'sol',
        model: 'gpt-6.1-sol',
        async resolve(payload) {
          judgeSeen.push(payload.candidates.map(c => c.text));
          return { transcript: payload.candidates[0].text, output: payload.candidates[0].text + '!', uncertainties: [], corrections: [] };
        },
      },
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const root = `http://127.0.0.1:${server.address().port}`;
  const auth = { authorization: `Bearer ${token}` };

  nextTranscript = 'Hey Jarvis, send the invoice over and out.';
  const resContent = await fetch(root + '/api/transcribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'voice-custom-01',
      audioBase64: sampleWav.toString('base64'),
      mimeType: 'audio/wav',
      mode: 'polish',
      language: 'en',
      providers: ['elevenlabs'],
      stripWakePhrase: true,
      stripStopPhrase: true,
      wakePhrase: 'Jarvis, Computer',
      stopPhrase: 'over and out, זהו',
      source: 'desktop',
    }),
  });
  assert.equal(resContent.status, 200);
  const bodyContent = await resContent.json();
  assert.deepEqual(judgeSeen[0], ['send the invoice']);
  assert.equal(bodyContent.output, 'send the invoice!');

  nextTranscript = 'Computer. זהו!';
  const resEmpty = await fetch(root + '/api/transcribe', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      requestId: 'voice-custom-02',
      audioBase64: sampleWav.toString('base64'),
      mimeType: 'audio/wav',
      mode: 'polish',
      language: 'en',
      providers: ['elevenlabs'],
      stripWakePhrase: true,
      stripStopPhrase: true,
      wakePhrase: 'Jarvis, Computer',
      stopPhrase: 'over and out, זהו',
      source: 'desktop',
    }),
  });
  assert.equal(resEmpty.status, 200);
  const bodyEmpty = await resEmpty.json();
  assert.equal(bodyEmpty.status, 'empty_voice_command');
  assert.equal(bodyEmpty.emptyAfterVoiceCommandStrip, true);
  assert.equal(bodyEmpty.output, '');
  assert.equal(judgeSeen.length, 1);
  assert.equal(existsSync(path.join(dataDir, 'recordings', 'voice-custom-02.wav')), false);
});
