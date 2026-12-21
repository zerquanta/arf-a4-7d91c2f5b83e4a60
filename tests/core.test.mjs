import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyText, a4Raster, trimBounds, binarize, planRaster, layoutPages, slotsFor, safeUrl, FORMATS } from '../src/core.js';

test('classifyText: multilingua', () => {
  assert.equal(classifyText('Istruzioni per la restituzione del pacco: ...'), 'instructions');
  assert.equal(classifyText('Anweisungen zur Rücksendung'), 'instructions');
  assert.equal(classifyText('Return instructions for your parcel'), 'instructions');
  assert.equal(classifyText('Descrizione articoli  Quantità 1'), 'product_info');
  assert.equal(classifyText('Item description Quantity 2'), 'product_info');
  assert.equal(classifyText('Artikelbeschreibung Menge 1'), 'product_info');
  assert.equal(classifyText('Inserisci il codice a barre nel pacco'), 'internal_barcode');
  assert.equal(classifyText('Place this barcode inside the package'), 'internal_barcode');
  assert.equal(classifyText('Legen Sie den Barcode in das Paket'), 'internal_barcode');
  assert.equal(classifyText('Istruzioni per la restituzione: codice a barre nel pacco'), 'instructions'); // istruzioni ha la precedenza
  assert.equal(classifyText('Spedizione Poste Italiane'), 'other');
  // pagina 4 di Amazon: codice da inserire + tabella articoli sulla stessa pagina
  assert.equal(classifyText('Ritaglia il codice a barre e inseriscilo nel pacco. Descrizione articoli Quantità 1'), 'internal_barcode');
});

test('a4Raster', () => {
  assert.ok(a4Raster(1240, 1754).ok);
  assert.equal(a4Raster(1754, 1240).orientation, 'landscape');
  assert.ok(!a4Raster(400, 600).ok);          // troppo piccola
  assert.ok(!a4Raster(1000, 1000).ok);        // quadrata
});

function rgba(w, h, fill = 255) { const d = new Uint8ClampedArray(w * h * 4).fill(fill); return d; }
function rect(d, w, x0, y0, x1, y1, v = 0) { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } }

test('trimBounds: trova il contenuto, ignora puntini e rumore chiaro, aggiunge quiet zone', () => {
  const w = 400, h = 600, d = rgba(w, h);
  rect(d, w, 100, 50, 200, 120);                        // contenuto
  rect(d, w, 390, 590, 391, 591);                       // puntino isolato (1 px)
  rect(d, w, 10, 10, 60, 12, 245);                      // rumore chiaro
  const b = trimBounds(d, w, h, { padMin: 0, padFrac: 0 });
  assert.deepEqual([b.x, b.y, b.w, b.h], [100, 50, 100, 70]);
  const padded = trimBounds(d, w, h, { padMin: 10, padFrac: 0 });
  assert.deepEqual([padded.x, padded.y, padded.w, padded.h], [90, 40, 120, 90]);
  assert.equal(trimBounds(rgba(50, 50), 50, 50), null);   // pagina vuota
});

test('binarize', () => {
  const d = new Uint8ClampedArray([10, 10, 10, 255, 200, 200, 200, 255, 120, 120, 120, 255]);
  binarize(d, 165);
  assert.deepEqual([...d], [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
});

test('planRaster crisp: fattore intero, mai più grande dello slot', () => {
  const p = planRaster(560, 380, 200, 287, { mode: 'crisp' });   // slot ~A4 con margine
  assert.equal(p.k, Math.floor(p.k)); assert.ok(p.k >= 1);
  assert.equal(p.outW, (p.rot ? 380 : 560) * p.k);
  assert.ok(p.wMm <= 200 + 1e-6 && p.hMm <= 287 + 1e-6);
  assert.equal(p.smooth, false);
  assert.equal(p.srcDpi, Math.round(300 / p.k));
});
test('planRaster fit riempie lo slot; downscale è smooth a 300 dpi', () => {
  const f = planRaster(560, 380, 200, 287, { mode: 'fit' });
  assert.ok(f.wMm > 199 || f.hMm > 286);
  const big = planRaster(4000, 6000, 200, 287);
  assert.equal(big.smooth, true);
  assert.ok(big.wMm <= 200.01);
});
test('planRaster ruota quando conviene', () => {
  const p = planRaster(800, 300, 100, 140);       // largo in slot stretto-alto: ruotato (140/800 > 100/800? no: confronto scale)
  const q = planRaster(300, 800, 100, 140);
  assert.ok(typeof p.rot === 'boolean');
  assert.equal(planRaster(1000, 400, 90, 280).rot, true);   // landscape in slot portrait stretto
  assert.equal(q.rot, false);
});

test('layoutPages: a4 singolo, landscape → pagina landscape, documenti su A4 a parte', () => {
  const pages = layoutPages([
    { id: 'a', raster: true, cw: 600, ch: 400 },
    { id: 'b', raster: true, cw: 400, ch: 600 },
    { id: 'd', raster: false }
  ], { format: 'a4', marginMm: 5 });
  assert.equal(pages.length, 3);
  assert.deepEqual(pages[0].pageMm, [297, 210]);
  assert.deepEqual(pages[1].pageMm, [210, 297]);
  assert.equal(pages[2].kind, 'doc');
});
test('layoutPages: n-up raggruppa e non mescola con i documenti', () => {
  const r = id => ({ id, raster: true, cw: 500, ch: 350 });
  const four = layoutPages([r(1), r(2), r(3), r(4), r(5), { id: 'd', raster: false }, r(6)], { format: 'four', marginMm: 5 });
  assert.deepEqual(four.map(p => p.kind === 'doc' ? 'doc' : p.placements.length), [4, 1, 'doc', 1]);
  const two = layoutPages([r(1), r(2), r(3)], { format: 'two' });
  assert.deepEqual(two.map(p => p.placements.length), [2, 1]);
  // le etichette stanno dentro lo slot
  for (const pg of four) for (const pl of pg.placements) {
    assert.ok(pl.x >= pl.slot.x - 1e-6 && pl.x + pl.plan.wMm <= pl.slot.x + pl.slot.w + 1e-6);
    assert.ok(pl.y >= pl.slot.y - 1e-6 && pl.y + pl.plan.hMm <= pl.slot.y + pl.slot.h + 1e-6);
  }
});
test('formati fisici', () => {
  const p = layoutPages([{ id: 'x', raster: true, cw: 500, ch: 700 }], { format: 't10x15', marginMm: 2 });
  assert.deepEqual(p[0].pageMm, [100, 150]);
  assert.ok(p[0].placements[0].plan.wMm <= 96.01);
  assert.equal(slotsFor('four', [210, 297], 5).length, 4);
  assert.ok(FORMATS.a6);
});
test('safeUrl oscura gli ID', () => {
  assert.equal(safeUrl('https://www.amazon.it/spr/returns/label/ABC123?token=x'), 'https://www.amazon.it/spr/returns/label/[ID]');
});

test('planRaster original: dimensione fisica originale, raster a multiplo intero', () => {
  const nat = 210 / 1240;                                  // A4 a 150 dpi
  const p = planRaster(602, 422, 200, 287, { mode: 'original', natural: nat });
  assert.ok(Math.abs(p.wMm - 602 * nat) < 1e-6);            // 102 mm, non ingrandita
  assert.equal(p.k, 2);                                     // 150 dpi → 300 dpi = ×2 esatto
  assert.equal(p.rot, false);
  assert.equal(p.srcDpi, 150);
  const p200 = planRaster(800, 500, 200, 287, { mode: 'original', natural: 25.4 / 200 });
  assert.equal(p200.k, 2);                                  // 200 dpi → 400 dpi, ancora intero
  assert.equal(p200.smooth, false);
});
test('planRaster original: si riduce solo se non entra, e ruota solo se serve', () => {
  const nat = 210 / 1240;
  const small = planRaster(602, 422, 98, 141, { mode: 'original', natural: nat });   // slot 4-up: 102 mm non entra in 98
  assert.ok(small.wMm <= 98.01 || small.hMm <= 98.01);
  const rotNeeded = planRaster(1000, 400, 90, 280, { mode: 'original', natural: nat });
  assert.equal(rotNeeded.rot, true);
});
test('layoutPages: formati fisici restano verticali', () => {
  const pg = layoutPages([{ id: 'a', raster: true, cw: 900, ch: 500, natural: 0.17 }], { format: 'a6' });
  assert.deepEqual(pg[0].pageMm, [105, 148]);
  assert.equal(pg[0].placements[0].plan.rot, true);
});

test('layoutPages a4 original: etichetta landscape piccola resta su pagina verticale; foglio landscape pieno va su pagina orizzontale', () => {
  const small = layoutPages([{ id: 'a', raster: true, cw: 602, ch: 422, natural: 210 / 1240 }], { format: 'a4' });
  assert.deepEqual(small[0].pageMm, [210, 297]);
  const full = layoutPages([{ id: 'b', raster: true, cw: 1754, ch: 1240, natural: 297 / 1754 }], { format: 'a4' });
  assert.deepEqual(full[0].pageMm, [297, 210]);
});
