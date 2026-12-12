import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAccountManager, googleProfileKey } from '../server/auth.mjs';
import { createProviderKeyStore } from '../server/provider-keys.mjs';
import { createCloudSync } from '../server/cloud.mjs';

const owner = { signedIn: true, sub: 'subject-one', email: 'owner@example.invalid', isOwner: true };
const replacement = { ...owner, sub: 'subject-two' };
const env = { OWNER_GOOGLE_EMAIL: owner.email, OWNER_GOOGLE_SUB: owner.sub };

test('desktop recomputes owner privileges from operator policy across login and restart', async t => {
  const dataDirectory = mkdtempSync(path.join(os.tmpdir(), 'typebridge-owner-policy-'));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  const manager = createAccountManager({ dataDirectory, env });
  assert.equal((await manager.applyVerifiedAccount(owner)).isOwner, true);
  assert.equal(createAccountManager({ dataDirectory, env: { ...env, OWNER_GOOGLE_SUB: 'other' } }).getAccount().isOwner, false);
  assert.equal(createAccountManager({ dataDirectory, env: { ...env, OWNER_GOOGLE_SUB: ' ' } }).getAccount().isOwner, false);
  assert.equal((await manager.applyVerifiedAccount(replacement)).isOwner, false);
  assert.equal((await manager.applyVerifiedAccount({ ...owner, sub: '' })).isOwner, false);
});

test('legacy Google keys and database settings require an explicit verified subject binding', t => {
  const dataDirectory = mkdtempSync(path.join(os.tmpdir(), 'typebridge-google-profiles-'));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  let account = { ...owner, isOwner: false };
  const options = { dataDirectory, discoverParent: false, env: {}, getAccount: () => account };
  createProviderKeyStore(options).saveKeys(account, { openai: 'test-value' }, {});
  createCloudSync(options).configure({ mode: 'supabase', supabaseUrl: 'https://example.invalid', supabaseKey: 'test-value' });
  const subjectKey = googleProfileKey(account);
  const oldKey = 'google:' + owner.email;
  for (const name of ['provider-keys.json', 'cloud-profiles.json']) {
    const filename = path.join(dataDirectory, name);
    const data = JSON.parse(readFileSync(filename, 'utf8'));
    data.profiles[oldKey] = data.profiles[subjectKey];
    delete data.profiles[subjectKey];
    writeFileSync(filename, JSON.stringify(data));
  }
  assert.equal(createProviderKeyStore(options).getKeyStatus(account, {}).providers.openai.hasSavedKey, false);
  options.env.TYPEBRIDGE_LEGACY_GOOGLE_PROFILES = JSON.stringify({ [owner.sub]: owner.email });
  const keys = createProviderKeyStore(options);
  const cloud = createCloudSync(options);
  account = { ...replacement, isOwner: false };
  assert.equal(keys.getKeyStatus(account, {}).providers.openai.hasSavedKey, false);
  assert.equal(cloud.getStatus().supabaseUrl, '');
  account = { ...owner, email: 'renamed@example.invalid', isOwner: false };
  assert.equal(keys.getMergedEnv(account, {}).OPENAI_API_KEY, 'test-value');
  assert.equal(cloud.getStatus().supabaseUrl, 'https://example.invalid');
  keys.saveKeys(account, { openai: 'new-test-value' }, {});
  cloud.configure({ supabaseUrl: 'https://updated.example.invalid', supabaseKey: 'updated-fixture' });
  for (const name of ['provider-keys.json', 'cloud-profiles.json']) {
    const records = JSON.parse(readFileSync(path.join(dataDirectory, name), 'utf8')).profiles;
    assert.ok(records[oldKey] && records[subjectKey]);
  }
});
