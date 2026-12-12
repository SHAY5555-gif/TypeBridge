import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const directory = resolve(import.meta.dirname, '../android/signing');
const properties = join(directory, 'release.properties');
const keystore = join(directory, 'typebridge-release.jks');

if (existsSync(properties) && existsSync(keystore)) {
  console.log('Reusing the existing TypeBridge Android release signing key.');
  process.exit(0);
}
if (existsSync(properties) || existsSync(keystore)) {
  throw new Error('Incomplete signing setup; preserve existing files and restore the matching pair.');
}

console.log('Creating private TypeBridge Android signing files in ' + directory);
mkdirSync(directory, { recursive: true });
const password = randomBytes(32).toString('hex');
const javaHome = process.env.JAVA_HOME || '';
const executable = javaHome
  ? join(javaHome, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool')
  : 'keytool';

execFileSync(
  executable,
  [
    '-genkeypair',
    '-keystore', keystore,
    '-alias', 'typebridge',
    '-keyalg', 'RSA',
    '-keysize', '3072',
    '-validity', '10000',
    '-storetype', 'PKCS12',
    '-storepass:env', 'TYPEBRIDGE_ANDROID_SIGN_PASSWORD',
    '-keypass:env', 'TYPEBRIDGE_ANDROID_SIGN_PASSWORD',
    '-dname', 'CN=TypeBridge Android, O=TypeBridge'
  ],
  {
    env: { ...process.env, TYPEBRIDGE_ANDROID_SIGN_PASSWORD: password },
    stdio: 'pipe',
    windowsHide: true
  }
);

writeFileSync(properties, `storePassword=${password}\nkeyPassword=${password}\n`, { flag: 'wx', mode: 0o600 });
console.log('TypeBridge Android signing key prepared.');
