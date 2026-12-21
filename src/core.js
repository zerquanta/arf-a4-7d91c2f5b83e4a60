// Logica pura (senza DOM) condivisa da PWA v2 e bookmarklet v2.
// Unica fonte per: classificazione multilingua, riconoscimento A4, ritaglio,
// piano di rasterizzazione nitida e impaginazione (formati / n-up).

export const ENGINE_VERSION = '2.0.1';
export const A4_MM = [210, 297];
export const OUT_DPI = 300;

/* ------------------------------------------------------------------ i18n */
const KW = {
  instructions: [
    'istruzioni per la restituzione', 'return instructions', 'instructions for returning',
    'how to return your', 'rücksendeanweisungen', 'anweisungen zur rücksendung',
    'anleitung zur rücksendung', 'instructions de retour', 'instructions pour le retour',
    'instrucciones de devolución', 'instrucciones para la devolución', 'instructies voor het retourneren',
    'retourinstructies', 'instrukcje zwrotu', 'returinstruktioner', 'instruções de devolução'
  ],
  itemWords: [
    'descrizione articoli', 'item description', 'description of items', 'artikelbeschreibung',
    'description de l\'article', 'description des articles', 'descripción del artículo',
    'descripción de los artículos', 'artikelomschrijving', 'opis artykułu', 'artikelbeskrivning'
  ],
  qtyWords: ['quantità', 'quantita', 'quantity', 'menge', 'quantité', 'quantite', 'cantidad', 'aantal', 'ilość', 'antal'],
  barcodeWords: ['codice a barre', 'barcode', 'strichcode', 'code-barres', 'code barre', 'código de barras', 'streepjescode', 'kod kreskowy', 'streckkod'],
  packWords: ['pacco', 'package', 'parcel', 'paket', 'colis', 'paquete', 'pakket', 'paczk']
};
const has = (t, list) => list.some(w => t.includes(w));
export const mentionsBarcode = s => has(String(s || '').toLowerCase(), KW.barcodeWords);
export const normalizeText = s => String(s || '').replace(/\s+/g, ' ').trim();

/** @returns {'instructions'|'product_info'|'internal_barcode'|'other'} */
export function classifyText(text) {
  const t = normalizeText(text).toLowerCase();
  if (has(t, KW.instructions)) return 'instructions';
  // il barcode viene prima del riepilogo: nella pagina Amazon (e nella sua stampa) il codice da
  // inserire nel pacco sta sulla stessa pagina della tabella articoli e non va scartato con lei
  if (has(t, KW.barcodeWords) && has(t, KW.packWords)) return 'internal_barcode';
  if (has(t, KW.itemWords) && has(t, KW.qtyWords)) return 'product_info';
  return 'other';
}

/* ------------------------------------------------------------ riconoscimento */
export function a4Raster(w, h) {
  const area = w * h, r = w / h;
  const portrait = area >= 700000 && w >= 650 && h >= 850 && r >= .62 && r <= .79;
  const landscape = area >= 700000 && w >= 850 && h >= 650 && r >= 1.27 && r <= 1.62;
  return { ok: portrait || landscape, orientation: portrait ? 'portrait' : landscape ? 'landscape' : null, ratio: r };
}

export function safeUrl(raw, base) {
  try {
    const u = new URL(raw, base);
    const p = u.pathname.replace(/(\/spr\/returns\/label\/)[^/]+/i, '$1[ID]').replace(/([0-9a-f]{8})-[0-9a-f-]{27,}/ig, '[ID]');
    return `${u.protocol}//${u.host}${p}`;
  } catch { return '[invalid-url]'; }
}

/* ------------------------------------------------------------------ ritaglio */
const lumOf = (r, g, b, a) => {
  const l = (r * 299 + g * 587 + b * 114) / 1000;
  return a >= 255 ? l : l + (255 - l) * (1 - a / 255); // alpha composto su bianco
};

/**
 * Trova il rettangolo che contiene il contenuto non bianco.
 * `data` = RGBA (ImageData.data). Ignora puntini isolati (minRun) e rumore chiaro (lum).
 * Aggiunge un margine (quiet zone dei barcode) pari a padFrac del lato più lungo.
 * @returns {{x:number,y:number,w:number,h:number,full:boolean}|null} null se vuoto
 */
export function trimBounds(data, w, h, { lum = 235, minRun = 2, padFrac = 0.012, padMin = 6 } = {}) {
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      if (lumOf(data[i], data[i + 1], data[i + 2], data[i + 3]) < lum) { rows[y]++; cols[x]++; }
    }
  }
  let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
  while (y0 < h && rows[y0] < minRun) y0++;
  if (y0 >= h) return null;
  while (y1 > y0 && rows[y1] < minRun) y1--;
  while (x0 < w && cols[x0] < minRun) x0++;
  if (x0 >= w) return null;
  while (x1 > x0 && cols[x1] < minRun) x1--;
  const pad = Math.max(padMin, Math.round(Math.max(w, h) * padFrac));
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  return { x: x0, y: y0, w: bw, h: bh, full: bw === w && bh === h };
}

/** Binarizzazione in place (nero/bianco) per barre e QR più netti. */
export function binarize(data, threshold = 165) {
  for (let i = 0; i < data.length; i += 4) {
    const v = lumOf(data[i], data[i + 1], data[i + 2], data[i + 3]) < threshold ? 0 : 255;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return data;
}

/* ------------------------------------------------------------- impaginazione */
export const FORMATS = {
  a4:    { label: 'A4 intero (1 per foglio)',  page: [210, 297], cols: 1, rows: 1 },
  a5:    { label: 'A5 (148×210 mm)',           page: [148, 210], cols: 1, rows: 1 },
  a6:    { label: 'A6 (105×148 mm)',           page: [105, 148], cols: 1, rows: 1 },
  t10x15:{ label: '10×15 cm (termica)',        page: [100, 150], cols: 1, rows: 1 },
  two:   { label: '2 per foglio A4',           page: [210, 297], cols: 1, rows: 2 },
  four:  { label: '4 per foglio A4',           page: [210, 297], cols: 2, rows: 2 }
};
export const isMulti = f => (FORMATS[f] || FORMATS.a4).cols * (FORMATS[f] || FORMATS.a4).rows > 1;

/**
 * Piano di rasterizzazione di un contenuto cw×ch px dentro uno slot slotW×slotH mm.
 * Modi:
 * - original (default): dimensione fisica ORIGINALE (`natural` = mm per pixel sorgente), ridotta
 *   solo se non entra nello slot. Il raster esce a un multiplo INTERO della sorgente (≥300 dpi):
 *   nessuna interpolazione, nessun cambio di scala rispetto a ciò che Amazon intendeva.
 * - crisp: riempie lo slot con ingrandimento a fattore intero (può risultare un po' più piccolo).
 * - fit: riempie lo slot (ingrandimento non intero, senza interpolazione).
 * Se bisogna ridurre, si ridimensiona (smooth) a 300 dpi esatti.
 */
export function planRaster(cw, ch, slotW, slotH, { mode = 'original', natural = 0, outDpi = OUT_DPI, maxPixels = 16e6, allowRotate = true } = {}) {
  const pxPerMm = outDpi / 25.4;
  const fitP = Math.min(slotW / cw, slotH / ch);
  const fitR = allowRotate ? Math.min(slotW / ch, slotH / cw) : 0;
  const useNat = mode === 'original' && natural > 0;
  // in modalità originale si ruota solo se serve davvero (non entra senza ruotare)
  const rot = useNat ? (fitP < natural && fitR > fitP * 1.0001) : fitR > fitP * 1.0001;
  const fit = rot ? fitR : fitP;
  const iw = rot ? ch : cw, ih = rot ? cw : ch;
  let outW, outH, k, smooth = false, wMm, hMm, srcDpi;
  if (useNat && natural <= fit) {
    const dpi0 = 25.4 / natural;
    k = Math.max(1, Math.ceil(outDpi / dpi0 - 1e-3));
    outW = iw * k; outH = ih * k; wMm = iw * natural; hMm = ih * natural; srcDpi = Math.round(dpi0);
  } else {
    const f = fit * pxPerMm;
    if (f >= 1) {
      if (mode === 'fit') { k = f; outW = Math.round(iw * f); outH = Math.round(ih * f); }
      else { k = Math.floor(f); outW = iw * k; outH = ih * k; }
    } else { k = f; outW = Math.max(1, Math.round(iw * f)); outH = Math.max(1, Math.round(ih * f)); smooth = true; }
    wMm = outW / pxPerMm; hMm = outH / pxPerMm; srcDpi = Math.round(25.4 * iw / wMm);
  }
  if (outW * outH > maxPixels) {
    const r = Math.sqrt(maxPixels / (outW * outH));
    outW = Math.max(1, Math.floor(outW * r)); outH = Math.max(1, Math.floor(outH * r)); smooth = true; k = outW / iw;
  }
  return { rot, k, outW, outH, smooth, iw, ih, wMm, hMm, srcDpi };
}

export const LOW_DPI = 150;
export const dpiNote = srcDpi => srcDpi < LOW_DPI
  ? `Risoluzione sorgente bassa (~${srcDpi} dpi): i codici a barre potrebbero non essere letti. Prova «2/4 per foglio» o un formato più piccolo, oppure rigenera l'etichetta da Amazon.`
  : '';

/** Slot (mm, origine in alto a sinistra) di un foglio per il formato dato. */
export function slotsFor(format, pageMm, marginMm) {
  const F = FORMATS[format] || FORMATS.a4;
  const [pw, ph] = pageMm;
  const aw = Math.max(1, pw - 2 * marginMm), ah = Math.max(1, ph - 2 * marginMm);
  const cw = aw / F.cols, chh = ah / F.rows;
  const inner = F.cols * F.rows > 1 ? 2 : 0; // aria attorno a ogni etichetta nei fogli multipli
  const out = [];
  for (let r = 0; r < F.rows; r++) for (let c = 0; c < F.cols; c++) {
    out.push({ x: marginMm + c * cw + inner, y: marginMm + r * chh + inner, w: cw - 2 * inner, h: chh - 2 * inner });
  }
  return out;
}

/**
 * items: [{id, raster:boolean, cw, ch, natural?}] (cw/ch = px del contenuto raster; natural = mm per pixel originale).
 * Gli elementi non raster (istruzioni, riepiloghi, pagine originali) vanno su un A4 loro.
 * @returns pagine: {pageMm, kind:'raster'|'doc', itemId?, placements:[{itemId,slot,plan,x,y}]}
 */
const slotsForSize = (pageMm, m) => [Math.max(1, pageMm[0] - 2 * m), Math.max(1, pageMm[1] - 2 * m)];

export function layoutPages(items, { format = 'a4', marginMm = 5, scaleMode = 'original' } = {}) {
  const F = FORMATS[format] || FORMATS.a4;
  const multi = isMulti(format);
  const pages = [];
  let cur = null;
  const place = (page, slot, it) => {
    const plan = planRaster(it.cw, it.ch, slot.w, slot.h, { mode: scaleMode, natural: it.natural || 0 });
    page.placements.push({ itemId: it.id, slot, plan, x: slot.x + (slot.w - plan.wMm) / 2, y: slot.y + (slot.h - plan.hMm) / 2 });
  };
  for (const it of items) {
    if (!it.raster) { pages.push({ pageMm: A4_MM.slice(), kind: 'doc', itemId: it.id, placements: [] }); cur = null; continue; }
    if (multi) {
      if (!cur || cur.placements.length >= F.cols * F.rows) { cur = { pageMm: F.page.slice(), kind: 'raster', placements: [], format }; pages.push(cur); }
      place(cur, slotsFor(format, cur.pageMm, marginMm)[cur.placements.length], it);
    } else {
      // Carta fisica (A5/A6/10×15): sempre verticale, il contenuto ruota. A4: pagina orizzontale solo se
      // il contenuto è orizzontale E in verticale non starebbe alla sua dimensione (ruotato o ridotto).
      let pageMm = F.page.slice();
      if (format === 'a4' && it.cw > it.ch) {
        const p0 = planRaster(it.cw, it.ch, ...slotsForSize(pageMm, marginMm), { mode: scaleMode, natural: it.natural || 0 });
        const shrunk = it.natural && p0.wMm < it.cw * it.natural * 0.995;
        if (p0.rot || shrunk) pageMm = [F.page[1], F.page[0]];
      }
      const pg = { pageMm, kind: 'raster', placements: [], format };
      place(pg, slotsFor(format, pageMm, marginMm)[0], it);
      pages.push(pg); cur = null;
    }
  }
  return pages;
}
