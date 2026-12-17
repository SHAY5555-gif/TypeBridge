// A release record is an operator's observation, never an authorization to deploy.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));

export function verifyPasteRecord(record, headTree, treeForCommit) {
  if (!/^[a-f0-9]{40}$/.test(record?.commit ?? '') || treeForCommit(record.commit) !== headTree) {
    throw new Error('Paste checks must cover this exact source tree.');
  }
  for (const safety of ['multiline', 'focusChange', 'readOnly', 'password', 'slowProvider', 'clipboardChange']) {
    if (record.safety?.[safety] !== true) throw new Error('Missing safety check ' + safety);
  }
  for (const source of ['android', 'desktop']) {
    const run = record[source];
    if (run?.target !== 'windows-codex' || run.state !== 'inserted' ||
        run.exactText !== true || run.insertions !== 1 || run.submitted !== false ||
        run.clipboardUnchanged !== true || run.replayed !== false ||
        (source === 'android' ? run.physicalPhone !== true : run.remoteSession !== true)) {
      throw new Error('Missing or failed ' + source + ' paste into Windows Codex.');
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    const path = process.env.TYPEBRIDGE_PASTE_REPORT || resolve(root, '.local', 'paste-release.json');
    const git = (...args) => execFileSync('git', args, {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    }).trim();
    if (git('status', '--porcelain')) throw new Error('Dirty checkout');
    const tree = commit => git('rev-parse', '--verify', commit + '^{tree}');
    verifyPasteRecord(JSON.parse(readFileSync(path, 'utf8')), tree('HEAD'), tree);
    console.log('Phone and desktop paste observations match this clean source tree.');
  } catch {
    console.error('Release blocked. Record both live paste checks on this clean candidate. See qa/APP-MAP.md.');
    process.exitCode = 1;
  }
}
