import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// chmod does not set a Windows DACL. Protect the key before writing its bytes,
// including when upgrading an existing installation with inherited permissions.
function restrictKeyFile(filename) {
  const stat = lstatSync(filename);
  if (!stat.isFile()) throw new Error('KEYSTORE_INVALID_FILE');
  if (process.platform !== 'win32') {
    chmodSync(filename, 0o600);
    return;
  }
  const command = [
    "$ErrorActionPreference = 'Stop'",
    '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
    '$acl = [Security.AccessControl.FileSecurity]::new()',
    '$acl.SetAccessRuleProtection($true, $false)',
    "$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))",
    '[IO.File]::SetAccessControl($env:TYPEBRIDGE_KEY_PATH, $acl)',
  ].join('; ');
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, TYPEBRIDGE_KEY_PATH: filename }, windowsHide: true, stdio: 'ignore',
  });
}

function writePrivateFile(filename, content, createKey = false) {
  mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const staged = filename + '.' + randomUUID() + '.tmp';
  const fd = openSync(staged, 'wx', 0o600);
  try {
    try {
      if (createKey) restrictKeyFile(staged);
      writeFileSync(fd, content, 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (createKey) linkSync(staged, filename);
    else renameSync(staged, filename);
    if (process.platform !== 'win32') {
      const directory = openSync(path.dirname(filename), 'r');
      try { fsyncSync(directory); } finally { closeSync(directory); }
    }
  } finally {
    if (existsSync(staged)) unlinkSync(staged);
  }
}

export function writePrivateJson(filename, value) {
  writePrivateFile(filename, JSON.stringify(value));
}

export function profileKeyReader(filename) {
  let cached;
  return function readKey(create = true) {
    if (cached) return cached;
    if (!filename) return (cached = randomBytes(32));
    let created = false;
    if (create && !existsSync(filename)) {
      const directory = path.dirname(filename);
      const localConfig = path.join(directory, 'cloud-config.json');
      if (['cloud-profiles.json', 'provider-keys.json'].some(name => existsSync(path.join(directory, name))) ||
          (existsSync(localConfig) && Object.hasOwn(JSON.parse(readFileSync(localConfig, 'utf8')), 'encryptedProfile'))) {
        throw new Error('KEYSTORE_MISSING_KEY');
      }
      try {
        // Publish a fully written key without replacing a concurrent writer's key.
        writePrivateFile(filename, randomBytes(32).toString('base64'), true);
        created = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    if (!created) restrictKeyFile(filename);
    const encoded = readFileSync(filename, 'utf8').trim();
    const decoded = Buffer.from(encoded, 'base64');
    if (decoded.length !== 32 || decoded.toString('base64') !== encoded) throw new Error('KEYSTORE_INVALID_KEY');
    cached = decoded;
    return cached;
  };
}
