import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
for (const directory of ['server', 'relay', 'scripts', 'tests', 'web', 'api']) {
  for (const filename of await readdir(directory)) {
    if (!/\.(mjs|js)$/.test(filename)) continue;
    const result = spawnSync(process.execPath, ['--check', `${directory}/${filename}`], { stdio: 'inherit' });
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
console.log('JavaScript syntax checks passed.');
