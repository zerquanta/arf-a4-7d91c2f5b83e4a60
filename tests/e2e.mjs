// Test end-to-end in Chromium (manuale: `node tests/e2e.mjs`). Richiede Playwright installato globalmente.
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { makeFixturePdf } from './fixtures.mjs';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/usr/lib/node_modules/playwright')); }
const root = new URL('..', import.meta.url).pathname;
const outDir = process.env.OUT || '/tmp/arf-e2e'; await mkdir(outDir, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (q, s) => {
  try { const p = new URL(q.url, 'http://x').pathname; const f = join(root, p === '/' ? 'index.html' : p); const b = await readFile(f); s.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); s.end(b); }
  catch { s.writeHead(404); s.end('nf'); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;
let failures = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) failures++; };

const fixture = join(outDir, 'fixture.pdf'); await writeFile(fixture, await makeFixturePdf());
const browser = await chromium.launch();
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1000, height: 900 } });
await ctx.route(/cdnjs|jsdelivr/, r => r.abort());    // prova che serve solo il vendor locale
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
await page.goto(base); await page.waitForSelector('#engineSelect');
// al primo avvio il service worker prende il controllo e ricarica la pagina: aspettiamo che si assesti
await page.waitForFunction(() => navigator.serviceWorker.controller).catch(() => {}); await page.waitForTimeout(1500); await page.waitForSelector('#engineSelect');
ok(await page.$eval('#engineSelect', e => e.value) === 'v2', 'motore predefinito v2');
await page.setInputFiles('#pdfInput', fixture);
await page.waitForSelector('#analysisSection:not(.hidden)', { timeout: 30000 }).catch(async e => { console.log('ERRORS', errors, (await page.$eval('#debugOutput', x => x.textContent)).slice(-1500)); throw e; });
const comps = await page.$$eval('.component', els => els.map(e => ({ title: e.querySelector('.component-title').textContent, kind: e.querySelector('.badge').textContent, on: e.querySelector('input').checked, desc: e.querySelector('.component-desc').textContent })));
console.log(comps);
ok(comps.length === 4 && comps.filter(c => c.kind === 'Istruzioni').length === 2, `4 componenti (trovati ${comps.length})`);
ok(comps.filter(c => c.on).length === 2, 'selezionate 2 etichette (raster + vettoriale ricostruita)');
ok(comps.some(c => /ricostruita dal rendering/.test(c.title)), 'fallback rendering per la pagina vettoriale');
ok(comps.some(c => /ritagliata/.test(c.desc)), 'ritaglio sul contenuto');
ok(comps.filter(c => /Istruzioni/.test(c.title)).length === 2, 'istruzioni IT + DE (multilingua) rilevate');

async function run(format, extra = {}) {
  await page.selectOption('#formatSelect', format);
  if (extra.trim !== undefined) await page.setChecked('#optTrim', extra.trim);
  if (extra.bw !== undefined) await page.setChecked('#optBw', extra.bw);
  if (extra.scale) await page.selectOption('#optScale', extra.scale);
  await page.evaluate(() => { document.querySelector('#resultPreview').innerHTML = ''; });
  await page.click('#generateBtn'); await page.waitForSelector('#resultPreview .pv-page', { timeout: 60000 }); await page.waitForSelector('#resultPreview .pv-tips');
  await page.waitForTimeout(500);
  const info = await page.$$eval('.pv-page figcaption', els => els.map(e => e.innerText.replace(/\n/g, ' | ')));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#downloadPdfBtn')]);
  const path = join(outDir, `out-${format}${extra.tag || ''}.pdf`); await dl.saveAs(path);
  await page.locator('#resultSection').screenshot({ path: join(outDir, `preview-${format}${extra.tag || ''}.png`) });
  return { info, path };
}
let r = await run('a4'); console.log(r.info);
ok(r.info.length === 2, 'a4: 2 fogli (le 2 etichette)');
ok(/10[0-9]×7[0-9] mm/.test(r.info[0]), 'a4: etichetta alla dimensione ORIGINALE (~102×71 mm), non ingrandita');
ok(/210×297/.test(r.info[0]), 'a4: pagina verticale se l\'etichetta ci sta senza ruotare');
ok(r.info.every(t => /mm/.test(t)), 'a4: dimensioni in mm mostrate');
r = await run('four'); console.log(r.info);
ok(r.info.length === 1 && (r.info[0].match(/×/g) || []).length >= 3, 'four: 2 etichette sullo stesso foglio');
r = await run('t10x15'); console.log(r.info);
ok(r.info.length === 2 && /100×150/.test(r.info[0]), 't10x15: pagine verticali 100×150 mm');
r = await run('a4', { bw: true, scale: 'fit', tag: '-bw-fit' }); ok(r.info.length === 2, 'a4 B/N + massimo');
r = await run('a4', { trim: false, bw: false, scale: 'crisp', tag: '-notrim' }); console.log(r.info);
await page.setChecked('#optTrim', true);
// v1 ancora disponibile e funzionante
await page.selectOption('#engineSelect', 'v1');
await page.waitForFunction(() => document.querySelectorAll('.component').length > 0 && /v1/.test(document.querySelector('#generateBtn').textContent) === false);
await page.waitForTimeout(3000);
const v1 = await page.$$eval('.component .component-title', els => els.map(e => e.textContent)); console.log('v1:', v1);
ok(v1.some(t => /Etichetta/.test(t)), 'v1: etichetta raster trovata');
ok(!v1.some(t => /rendering/.test(t)), 'v1: nessun fallback rendering (comportamento invariato)');
await page.click('#generateBtn'); await page.waitForSelector('#resultSection:not(.hidden)'); 
ok(await page.$eval('#resultPreview', e => e.classList.contains('hidden') || e.children.length === 0), 'v1: nessuna anteprima v2');
// link /gp/r.html: i caratteri codificati dentro il token devono restare tali
const target = 'https://www.amazon.it/spr/returns/label/x?token=ab%2Fcd%2Bef%3D';
await page.click('.tab[data-tab="link"]'); await page.fill('#amazonLink', 'https://www.amazon.it/gp/r.html?U=' + encodeURIComponent(target)); await page.click('#prepareLinkBtn');
ok(await page.getAttribute('#openAmazonBtn', 'href') === target, 'link gp/r.html decodificato una sola volta');
// PDF senza etichette riconoscibili: la pagina resta selezionata; lo stesso file si può riscegliere
await page.click('.tab[data-tab="pdf"]'); await page.selectOption('#engineSelect', 'v2');
const { PDFDocument } = await import('pdf-lib');
const plain = await PDFDocument.create(); plain.addPage().drawText('testo qualunque '.repeat(12), { x: 20, y: 700, size: 6 });
const plainPath = join(outDir, 'plain.pdf'); await writeFile(plainPath, await plain.save());
for (const giro of [1, 2]) {
  await page.evaluate(() => { document.querySelector('#componentList').innerHTML = ''; });
  await page.setInputFiles('#pdfInput', plainPath); await page.waitForSelector('.component', { timeout: 30000 });
  ok(await page.$$eval('.component input', x => x.length === 1 && x[0].checked), `senza etichette: pagina selezionata (giro ${giro})`);
}
ok(errors.length === 0, 'nessun errore in console: ' + errors.join(' | '));
await browser.close(); server.close();
console.log(failures ? `\n${failures} FALLITI` : '\ntutto ok'); process.exit(failures ? 1 : 0);
