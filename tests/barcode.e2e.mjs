// Bookmarklet (v2; `BM=v1` per la v1) su una pagina con la STRUTTURA di quella Amazon reale (dati inventati):
// etichette .return-label-image e codice piccolo, accanto al testo, servito da un'altra origine senza CORS.
// Usa due server locali veri (nessuna intercettazione: così si comporta come un browser). `node tests/barcode.e2e.mjs`
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { labelPng, png } from './fixtures.mjs';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/usr/lib/node_modules/playwright')); }
const root = new URL('..', import.meta.url).pathname;
const out = process.env.OUT || '/tmp/arf-e2e'; await mkdir(out, { recursive: true });
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const V = process.env.BM === 'v1' ? 'v1' : 'v2';
const code = (await readFile(join(root, V === 'v1' ? 'bookmarklet.min.js' : 'bookmarklet-v2.min.js'), 'utf8')).trim();
const listen = handler => new Promise(res => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => res(s)); });
const barcode = png(467, 135, (x, y) => (x >= 66 && x < 400 && y >= 8 && Math.floor(x / 3) % 2 ? 0 : 255));
const s3 = await listen((q, r) => { r.writeHead(200, { 'content-type': 'image/png' }); r.end(barcode); });
const src = `http://localhost:${s3.address().port}/code.gif?sig=a&b=c`;
const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><div><div><div><h3>Istruzioni per la restituzione del pacco</h3><ul><li>${'Codice a barre da inserire nel pacco (foglio 4). '.repeat(3)}</li></ul></div>
<div><div class="page-break"><img class="return-label-image" alt="" src="/label" width="739"></div></div></div>
<div><h3>Codice a barre identificativo</h3></div><div><span>Ritaglia il codice a barre e inseriscilo all'interno del pacco.</span></div><hr>
<div><div><img class="return-label-image" alt="Codice a barre identificativo" src="${src.replace(/&/g, '&amp;')}" width="467" height="135"></div></div>
<div><table><tr><th>Descrizione articoli</th><th>Quantità</th></tr><tr><td>Oggetto di prova con un nome lungo</td><td>1</td></tr></table></div></div></body></html>`;
const shop = await listen((q, r) => { if (q.url === '/label') { r.writeHead(200, { 'content-type': 'image/png' }); r.end(labelPng()); } else { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); } });
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const ctx = await browser.newContext(); const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://127.0.0.1:${shop.address().port}/`);
await page.evaluate(c => { new Function(c)(); }, code);
await page.waitForSelector('[data-status]');
const titles = await page.$$eval('[data-list] label b', els => els.map(e => e.textContent));
ok(titles.includes('Codice a barre da inserire nel pacco'), 'codice trovato: ' + titles.join(', '));
const [pop] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-preview]')]);
const sel = V === 'v1' ? '.text-sheet img' : '.docin img';
await pop.waitForSelector(sel, { state: 'attached' });
await pop.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth), null, { timeout: 10000 }).catch(() => {});
const imgs = await pop.$$eval(sel, els => els.map(i => [i.naturalWidth, i.naturalHeight, i.style.width]));
ok(imgs.length === 1 && imgs[0][0] === 467 && imgs[0][2] === '123.6mm', 'codice caricato nel foglio da stampare, largo 123,6 mm ' + JSON.stringify(imgs));
await pop.screenshot({ path: join(out, `bm-barcode-${V}.png`), fullPage: true });
ok(await pop.$$eval('.sheet', s => s.length) === 2, V + ': 2 fogli, etichetta + codice');
ok(!errors.length, 'nessun errore: ' + errors.join('|'));
await browser.close(); s3.close(); shop.close(); console.log(fails ? `${fails} FALLITI` : 'tutto ok'); process.exit(fails ? 1 : 0);
