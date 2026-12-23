// Test del bookmarklet v2 su una pagina finta (nessun contatto con Amazon): `node tests/bookmarklet.e2e.mjs`
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { labelPng } from './fixtures.mjs';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/usr/lib/node_modules/playwright')); }
const root = new URL('..', import.meta.url).pathname;
const out = process.env.OUT || '/tmp/arf-e2e'; await mkdir(out, { recursive: true });
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const code = (await readFile(join(root, 'bookmarklet-v2.min.js'), 'utf8')).trim();
const dataUri = 'data:image/png;base64,' + labelPng().toString('base64');
const bars = Array.from({ length: 50 }, (_, i) => `<rect x="${i * 4}" y="0" width="${i % 3 ? 1.5 : 3}" height="60" fill="#000"/>`).join('');
const lang = process.env.LANG_TEST || 'it';
const T = lang === 'de'
  ? { inst: 'Anweisungen zur Rücksendung: ' + 'Bitte Paket verpacken. '.repeat(12), inner: 'Legen Sie diesen Barcode in das Paket', code: 'Barcode' }
  : { inst: 'Istruzioni per la restituzione del pacco: ' + 'Imballa bene l\'articolo. '.repeat(12), inner: 'Inserisci questo codice a barre nel pacco', code: 'codice a barre' };
const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:Arial">
<h1>Centro resi</h1>
<img src="${dataUri}" style="width:600px">
<div id="instr"><h2>${T.inst.slice(0, 40)}</h2><p>${T.inst}</p></div>
<div id="inner" style="border:2px solid #000;padding:10px;width:400px"><h3>${T.inner}</h3><p>${T.code} sotto</p>
 <a href="javascript:void(0)" onclick="window.x=1">aiuto</a>
 <svg width="200" height="60" viewBox="0 0 200 60">${bars}</svg><p style="color:#c00;font-weight:bold">RESO-12345</p></div>
</body></html>`;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
const page = await ctx.newPage(); const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.route('http://amazon.test/**', r => r.fulfill({ contentType: 'text/html', body: html }));
await page.goto('http://amazon.test/spr/returns/label/ABC');
await page.evaluate(c => { new Function(c)(); }, code);
await page.waitForSelector('[data-status]', { timeout: 20000 });
const cards = await page.$$eval('[data-list] label', ls => ls.map(l => ({ t: l.querySelector('b').textContent, on: l.querySelector('input').checked, d: l.querySelectorAll('div')[l.querySelectorAll('div').length - 1].textContent })));
console.log(cards);
ok(cards.length === 3, '3 card: istruzioni, etichetta, foglio interno');
ok(cards.find(c => /Foglio A4|Etichetta/.test(c.t))?.on, 'etichetta selezionata');
ok(/ritagliato \d+×\d+px su 1240×1754/.test(cards.find(c => /Foglio A4|Etichetta/.test(c.t)).d), 'ritaglio sul contenuto');
ok(cards.find(c => /inserire/.test(c.t))?.on && !cards.find(c => /Istruzioni/.test(c.t)).on, 'foglio interno on, istruzioni off (consigliati)');
await page.screenshot({ path: join(out, `bm-overlay-${lang}.png`) });

async function printCase(format, { selectAll = false, scale } = {}) {
  await page.selectOption('[data-format]', format); if (scale) await page.selectOption('[data-scale]', scale);
  if (selectAll) await page.click('[data-all]'); else await page.click('[data-rec]');
  const [popup] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-preview]')]);
  await popup.waitForSelector('.sheet', { timeout: 20000 });
  const sheets = await popup.$$eval('.sheet', s => s.map(e => ({ w: e.style.width, h: e.style.height, imgs: e.querySelectorAll('img.lab').length, doc: !!e.querySelector('.docin'), svg: e.querySelectorAll('svg').length })));
  await popup.screenshot({ path: join(out, `bm-print-${format}-${lang}.png`), fullPage: true });
  const pdf = await popup.pdf({ preferCSSPageSize: true, printBackground: true });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  await writeFile(join(out, `bm-${format}-${lang}.pdf`), pdf);
  ok(await popup.evaluate(() => [...document.querySelectorAll('*')].every(e => [...e.attributes].every(a => !/^on/i.test(a.name) && !/^javascript:/i.test(a.value)))), `${format}: nessun gestore inline nella copia`);
  await popup.close();
  return { sheets, pages };
}
let r = await printCase('a4'); console.log(JSON.stringify(r));
ok(r.sheets.length === 2 && r.pages === 2, 'a4: 1 etichetta + 1 foglio interno = 2 pagine, nessuna pagina bianca in coda (PDF reale: ' + r.pages + ')');
ok(r.sheets[1].doc && r.sheets[1].svg === 1, 'foglio interno clonato dal DOM con il barcode SVG');
r = await printCase('four', { selectAll: true }); console.log(JSON.stringify(r));
ok(r.pages === 3 && r.sheets.some(x => x.imgs === 1) && r.sheets.filter(x => x.doc).length === 2, 'four con tutto: etichetta + 2 documenti, PDF ' + r.pages + ' pagine');
r = await printCase('t10x15', { scale: 'fit' }); console.log(JSON.stringify(r));
ok(r.sheets[0].w === '100mm', 't10x15: foglio 100 mm');
ok(errors.length === 0, 'nessun errore pagina: ' + errors.join('|'));
await browser.close(); console.log(fails ? `${fails} FALLITI` : 'tutto ok'); process.exit(fails ? 1 : 0);
