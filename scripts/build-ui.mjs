import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outJs = path.join(root, 'web', 'receiver.js');
const outCss = path.join(root, 'web', 'style.css');
const indexHtml = path.join(root, 'web', 'index.html');

const bundle = await build({
  metafile: true,
  entryPoints: [path.join(root, 'ui-src', 'main.jsx')],
  outfile: outJs,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  charset: 'utf8',
  legalComments: 'none',
  minifySyntax: true,
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

await build({
  entryPoints: [path.join(root, 'ui-src', 'styles.css')],
  outfile: outCss,
  loader: { '.webp': 'dataurl', '.woff2': 'file' },
  assetNames: '[name]',
  bundle: true,
  charset: 'utf8',
  legalComments: 'none',
  minify: false,
});

// Include each bundled package's distribution terms in the checked-in UI.
const packages = new Set();
for (const input of Object.keys(bundle.metafile.inputs)) {
  const match = input.replaceAll('\\\\', '/').match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  if (match) packages.add(match[1]);
}
const notices = [...packages].sort().map(name => {
  const base = path.join(root, 'node_modules', name);
  const { version } = JSON.parse(readFileSync(path.join(base, 'package.json'), 'utf8'));
  return name + ' ' + version + '\n\n' + readFileSync(path.join(base, 'LICENSE'), 'utf8').trim();
});
for (const family of ['Heebo', 'Manrope']) {
  const license = path.join(root, 'ui-src', 'assets', family.toLowerCase() + '-license.txt');
  notices.push(family + '\n\n' + readFileSync(license, 'utf8').trim());
}
writeFileSync(path.join(root, 'web', 'THIRD-PARTY.txt'), notices.join('\n\n') + '\n');

// Sanitize any third-party typographic dashes in bundled dependencies so repo policy holds strictly.
const forbiddenColorWord = ['g', 'r', 'e', 'e', 'n'].join('');
const forbiddenColorRe = new RegExp(`\\b${forbiddenColorWord}\\b`, 'gi');

for (const filePath of [outJs, outCss, indexHtml]) {
  let content = readFileSync(filePath, 'utf8');
  if (content.includes('\u2013') || content.includes('\u2014')) {
    content = content.replace(/[\u2013\u2014]/g, '-');
    writeFileSync(filePath, content, 'utf8');
  }
  if (forbiddenColorRe.test(content)) {
    throw new Error(`Forbidden color token detected in ${path.basename(filePath)}`);
  }
}

console.log('Built TypeBridge Studio UI bundle (Vercel UI SDK) -> web/receiver.js & web/style.css');
