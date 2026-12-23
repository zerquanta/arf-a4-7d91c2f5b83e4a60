// Build: bookmarklet v2 (bundle+minify), vendor locale, checksum.
// Uso:  npm run build        → rigenera i file
//       node tools/build.mjs --check → fallisce se i file committati non sono aggiornati (CI)
import { build } from 'esbuild';
import { readFile, writeFile, copyFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const check = process.argv.includes('--check');
const root = fileURLToPath(new URL('..', import.meta.url));
const r = p => join(root, p);
const problems = [];

async function emit(path, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  let old = null; try { old = await readFile(r(path)); } catch { }
  if (old && old.equals(buf)) return;
  if (check) { problems.push(path); return; }
  await writeFile(r(path), buf); console.log('scritto', path);
}

// 1) bookmarklet v2
const res = await build({ entryPoints: [r('src/bookmarklet-v2.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none' });
// Gli a-capo restano solo dentro template literal: li riscriviamo come escape \n (equivalente)
// così il bookmarklet è su una sola riga, come richiesto da un URL javascript:.
const code = res.outputFiles[0].text.trim().replace(/\r?\n/g, '\\n');
new Function(code); // errore di sintassi → build fallita
if (/%[0-9a-fA-F]{2}/.test(code)) throw new Error('bookmarklet v2 contiene sequenze %XX: verrebbero decodificate in un URL javascript:');
await emit('bookmarklet-v2.min.js', code + '\n');

// 1b) bookmarklet v1: stessa minificazione, così non va più allineato a mano
const v1 = (await build({ entryPoints: [r('bookmarklet-source.js')], minify: true, target: 'es2020', write: false, legalComments: 'none' })).outputFiles[0].text.trim().replace(/\r?\n/g, '\\n');
new Function(v1);
if (/%[0-9a-fA-F]{2}/.test(v1)) throw new Error('bookmarklet v1 contiene sequenze %XX');
await emit('bookmarklet.min.js', v1 + '\n');

// 2) vendor locale (versioni fissate in package.json)
const vendor = [
  ['node_modules/pdfjs-dist/build/pdf.min.mjs', 'vendor/pdf.min.mjs'],
  ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'vendor/pdf.worker.min.mjs'],
  ['node_modules/pdf-lib/dist/pdf-lib.esm.min.js', 'vendor/pdf-lib.esm.min.js']
];
for (const [from, to] of vendor) await emit(to, await readFile(r(from)));

// 3) elenco file + checksum
const skip = new Set(['.git', 'node_modules', '.github', 'tests', 'tools']);
async function walk(d) {
  const out = [];
  for (const n of await readdir(r(d))) {
    if (skip.has(n) || n === 'SHA256SUMS.txt' || n === 'package-lock.json' || n === 'package.json' || n === '.gitignore') continue;
    const p = d ? `${d}/${n}` : n; const s = await stat(r(p));
    if (s.isDirectory()) out.push(...await walk(p)); else out.push(p);
  }
  return out;
}
const files = (await walk('')).sort();
await emit('FILES.txt', files.join('\n') + '\n');
const sums = [];
for (const f of [...new Set([...files, 'FILES.txt'])].sort()) sums.push(`${createHash('sha256').update(await readFile(r(f))).digest('hex')}  ${f}`);
await emit('SHA256SUMS.txt', sums.join('\n') + '\n');

if (check && problems.length) { console.error('File non aggiornati, esegui `npm run build`:', problems.join(', ')); process.exit(1); }
console.log(check ? 'build: tutto aggiornato' : 'build: ok');
