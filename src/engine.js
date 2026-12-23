// Motore v2 della PWA: analisi con fallback a rendering, ritaglio sul contenuto,
// rasterizzazione nitida, formati/n-up, anteprima reale. v1 resta invariato in app.js.
import { classifyText, a4Raster, normalizeText, layoutPages, FORMATS, isMulti, dpiNote, LOW_DPI } from './core.js';
import { toCanvas, contentBounds, renderPlan, canvasToBlob, cropThumb } from './raster.js';

const RENDER_DPI = 300;
const RENDER_MAX_PX = 12e6;
const KIND_RANK = { instructions: 0, label: 1, internal_barcode: 2, other: 3, product_info: 4 };
const mmToPt = mm => mm * 72 / 25.4;

export function createEngine(ctx) {
  const { state, log, $, setProgress, escapeHtml } = ctx;

  async function renderPageCanvas(page) {
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(RENDER_DPI / 72, Math.sqrt(RENDER_MAX_PX / (base.width * base.height)));
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const x = c.getContext('2d', { alpha: false, willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: x, viewport: vp }).promise;
    return { canvas: c, dpi: Math.round(scale * 72) };
  }

  function makeRasterComponent({ kind, canvas, blob, pno, hash, how, srcDpi }) {
    const bbox = contentBounds(canvas);
    if (!bbox) return null; // pagina/immagine vuota
    const w = canvas.width, h = canvas.height;
    const url = ctx.rememberUrl(URL.createObjectURL(blob));
    const thumb = cropThumb(canvas, bbox);
    const pct = Math.round(bbox.w * bbox.h / (w * h) * 100);
    const cropTxt = bbox.full ? 'nessun bordo da ritagliare' : `ritagliata ${bbox.w}×${bbox.h}px su ${w}×${h}px (${pct}% del foglio)`;
    const natural = how === 'render' ? 25.4 / (srcDpi || RENDER_DPI) : (w >= h ? 297 : 210) / w; // mm per pixel alla dimensione originale
    const base = { natural, id: `v2:${hash || 'p' + pno}:${pno}`, kind, blob, url, hash, width: w, height: h, bbox, how,
      defaultSelected: kind === 'label' || kind === 'internal_barcode', sourcePages: [pno], thumb, dpi: srcDpi || undefined };
    if (kind === 'label') { base.title = how === 'render' ? 'Etichetta (ricostruita dal rendering)' : 'Etichetta / foglio A4'; base.description = `${how === 'render' ? 'Rendering a ~300 dpi' : 'Immagine originale'} · ${cropTxt}.`; }
    else if (kind === 'instructions') { base.title = 'Istruzioni (immagine A4)'; base.description = `Opzionale · ${cropTxt}.`; }
    else if (kind === 'product_info') { base.title = 'Riepilogo articolo (immagine A4)'; base.description = `Opzionale · ${cropTxt}.`; }
    else { base.title = 'Foglio interno / barcode'; base.description = `Da inserire nel pacco · ${cropTxt}.`; }
    return base;
  }

  async function analyze(file) {
    if (!file) throw new Error('PDF mancante');
    if (file.size > ctx.MAX_PDF_BYTES) throw new Error(`PDF troppo grande (${(file.size / 1024 / 1024).toFixed(1)} MB). Limite ${ctx.MAX_PDF_BYTES / 1024 / 1024} MB.`);
    ctx.resetDocumentState();
    await ctx.loadPdfLibs();
    const { pdfjsLib } = ctx.libs();
    const bytes = new Uint8Array(await file.arrayBuffer());
    state.sourceBytes = bytes.slice(); state.sourceName = file.name || 'reso-amazon.pdf'; state.sourceFile = file;
    log('v2.pdf.begin', { name: state.sourceName, bytes: bytes.byteLength, engine: 'v2' });
    const task = pdfjsLib.getDocument({ data: bytes, verbosity: 0 });
    state.pdfTask = task;
    const pdf = await task.promise;
    state.pdfjsDoc = pdf;
    const comps = []; const byHash = new Map(); const pagesInfo = [];
    setProgress(0, pdf.numPages, 'Apro il PDF…');
    for (let pno = 1; pno <= pdf.numPages; pno++) {
      setProgress(pno - 1, pdf.numPages, `Analizzo pagina ${pno}/${pdf.numPages}`);
      const page = await pdf.getPage(pno);
      const text = (await page.getTextContent()).items.map(x => x.str || '').join(' ');
      const kind = classifyText(text);
      const textChars = normalizeText(text).length;
      const thumb = await ctx.renderPageThumb(page);
      const ops = await page.getOperatorList();
      const hits = []; let foundA4 = 0;
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i]; let obj = null, id = null;
        try {
          if (fn === pdfjsLib.OPS.paintInlineImageXObject) { obj = ops.argsArray[i]?.[0]; id = `inline:${pno}:${i}`; }
          else if (fn === pdfjsLib.OPS.paintImageXObject || fn === pdfjsLib.OPS.paintJpegXObject) { id = ops.argsArray[i]?.[0]; obj = await ctx.waitPdfObject(page, id); }
          else continue;
          const w = obj?.width || obj?.bitmap?.width || 0, h = obj?.height || obj?.bitmap?.height || 0;
          if (!w || !h) continue;
          const a4 = a4Raster(w, h); hits.push({ w, h, a4: a4.ok });
          if (!a4.ok) continue;
          const blob = await ctx.imageObjectToBlob(obj); const hash = await ctx.sha256(blob);
          const ex = byHash.get(hash);
          if (ex) { if (!ex.sourcePages.includes(pno)) ex.sourcePages.push(pno); foundA4++; continue; }
          const canvas = await toCanvas(blob);
          const k = kind === 'instructions' ? 'instructions' : kind === 'product_info' ? 'product_info' : kind === 'internal_barcode' ? 'internal_barcode' : 'label';
          const c = makeRasterComponent({ kind: k, canvas, blob, pno, hash: hash.slice(0, 16), how: 'raster' });
          if (c) { comps.push(c); byHash.set(hash, c); foundA4++; }
          canvas.width = canvas.height = 0;
        } catch (e) { log('v2.pdf.image.skip', { page: pno, id: String(id || ''), error: e.message }); }
      }
      pagesInfo.push({ page: pno, kind, textChars, hits });
      // Fallback: nessun A4 raster recuperato → si usa il rendering della pagina
      if (!foundA4) {
        try {
          if (kind === 'instructions' || kind === 'product_info' || (kind === 'other' && textChars >= 150)) {
            comps.push({ id: `v2:page:${pno}`, kind: kind === 'other' ? 'other' : kind, copyPage: true, sourcePages: [pno], thumb, defaultSelected: false,
              title: kind === 'instructions' ? `Istruzioni (pagina ${pno})` : kind === 'product_info' ? `Riepilogo articolo (pagina ${pno})` : `Altra pagina ${pno}`,
              description: 'Pagina originale, copiata senza modifiche (opzionale).' });
          } else {
            const { canvas, dpi } = await renderPageCanvas(page);
            const blob = await canvasToBlob(canvas);
            const c = makeRasterComponent({ kind: kind === 'internal_barcode' ? 'internal_barcode' : 'label', canvas, blob, pno, hash: 'r' + pno, how: 'render', srcDpi: dpi });
            canvas.width = canvas.height = 0;
            if (c) { comps.push(c); log('v2.pdf.fallback_render', { page: pno, dpi, bbox: c.bbox }); }
            else log('v2.pdf.page_blank', { page: pno });
          }
        } catch (e) { log('v2.pdf.fallback.error', { page: pno, error: e.message }); }
      }
      log('v2.pdf.page', { page: pno, classification: kind, text_chars: textChars, images: hits, a4_found: foundA4 });
      setProgress(pno, pdf.numPages, `Pagina ${pno}/${pdf.numPages}`);
    }
    comps.sort((a, b) => (KIND_RANK[a.kind] - KIND_RANK[b.kind]) || (a.sourcePages[0] - b.sourcePages[0]));
    const labelCount = comps.filter(c => c.kind === 'label').length;
    // nessuna etichetta riconosciuta: le pagine non classificate restano selezionate (come nella v1)
    if (!labelCount) for (const c of comps) if (c.kind === 'other') c.defaultSelected = true;
    state.components = comps;
    state.analysis = { pageCount: pdf.numPages, pages: pagesInfo, labelCount, a4ImageCount: comps.filter(c => c.blob).length };
    log('v2.pdf.end', { pages: pdf.numPages, components: comps.length, labels: labelCount });
    ctx.renderComponents();
    return state.analysis;
  }

  /* ------------------------------------------------------------- esportazione */
  function options() {
    return {
      format: $('#formatSelect')?.value || 'a4',
      marginMm: Number($('#marginSelect')?.value || 5),
      trim: $('#optTrim') ? $('#optTrim').checked : true,
      bw: $('#optBw') ? $('#optBw').checked : false,
      scaleMode: $('#optScale')?.value || 'original'
    };
  }

  async function generate() {
    await ctx.loadPdfLibs();
    const { PDFDocument, pdfLib } = ctx.libs();
    const selected = ctx.selectedComponents();
    if (!selected.length) throw new Error('Seleziona almeno un elemento');
    const o = options();
    const byId = new Map(selected.map(c => [c.id, c]));
    const items = selected.map(c => {
      const crop = c.blob ? (o.trim ? c.bbox : { x: 0, y: 0, w: c.width, h: c.height }) : null;
      return { id: c.id, raster: !!c.blob, cw: crop?.w || 0, ch: crop?.h || 0, crop, natural: c.blob ? c.natural : 0 };
    });
    const itemById = new Map(items.map(i => [i.id, i]));
    const pages = layoutPages(items, { format: o.format, marginMm: o.marginMm, scaleMode: o.scaleMode });
    log('v2.export.begin', { options: o, selected: selected.map(c => ({ id: c.id, kind: c.kind })), pages: pages.length });

    const needSrc = pages.some(p => p.kind === 'doc');
    const src = needSrc ? await PDFDocument.load(state.sourceBytes, { ignoreEncryption: true }) : null;
    const out = await PDFDocument.create();
    const report = []; const cutColor = pdfLib.rgb(.72, .72, .72);
    setProgress(0, pages.length, 'Creo il PDF…');
    for (let pi = 0; pi < pages.length; pi++) {
      const pg = pages[pi];
      setProgress(pi, pages.length, `Pagina ${pi + 1}/${pages.length}`);
      if (pg.kind === 'doc') {
        const c = byId.get(pg.itemId); const [cp] = await out.copyPages(src, [(c.sourcePages[0] || 1) - 1]); out.addPage(cp);
        report.push({ title: c.title, note: 'pagina originale (A4)', page: pi + 1 }); continue;
      }
      const [pwMm, phMm] = pg.pageMm; const page = out.addPage([mmToPt(pwMm), mmToPt(phMm)]);
      for (const pl of pg.placements) {
        const c = byId.get(pl.itemId), it = itemById.get(pl.itemId);
        const srcCanvas = await toCanvas(c.blob);
        const canvas = renderPlan(srcCanvas, it.crop, pl.plan, { bw: o.bw });
        srcCanvas.width = srcCanvas.height = 0;
        const png = await out.embedPng(new Uint8Array(await (await canvasToBlob(canvas)).arrayBuffer()));
        canvas.width = canvas.height = 0;
        page.drawImage(png, { x: mmToPt(pl.x), y: mmToPt(phMm - pl.y - pl.plan.hMm), width: mmToPt(pl.plan.wMm), height: mmToPt(pl.plan.hMm) });
        report.push({ title: c.title, page: pi + 1, wMm: pl.plan.wMm, hMm: pl.plan.hMm, srcDpi: pl.plan.srcDpi, rot: pl.plan.rot, k: pl.plan.k, smooth: pl.plan.smooth });
      }
      if (isMulti(o.format)) { // linee di taglio tratteggiate
        const F = FORMATS[o.format]; const m = o.marginMm;
        const cw = (pwMm - 2 * m) / F.cols, chh = (phMm - 2 * m) / F.rows;
        for (let c = 1; c < F.cols; c++) page.drawLine({ start: { x: mmToPt(m + c * cw), y: mmToPt(m) }, end: { x: mmToPt(m + c * cw), y: mmToPt(phMm - m) }, thickness: .5, color: cutColor, dashArray: [3, 3] });
        for (let r = 1; r < F.rows; r++) page.drawLine({ start: { x: mmToPt(m), y: mmToPt(phMm - m - r * chh) }, end: { x: mmToPt(pwMm - m), y: mmToPt(phMm - m - r * chh) }, thickness: .5, color: cutColor, dashArray: [3, 3] });
      }
      setProgress(pi + 1, pages.length, `Pagina ${pi + 1}/${pages.length}`);
    }
    out.setTitle('Amazon return - corretto'); out.setAuthor('Amazon Return Print Fixer PWA'); out.setCreator(`Amazon Return Fixer v2 (${state.version || ''})`);
    const bytes = await out.save({ useObjectStreams: true });
    const blob = new Blob([bytes], { type: 'application/pdf' });
    log('v2.export.end', { bytes: blob.size, pages: pages.length, report: report.map(r => ({ page: r.page, mm: r.wMm ? [Math.round(r.wMm), Math.round(r.hMm)] : null, src_dpi: r.srcDpi, rot: !!r.rot })) });
    return { blob, bytes, pages, report, options: o };
  }

  /** Anteprima reale delle pagine di output, con righello in mm e note su scala/dpi. */
  async function renderPreview(result) {
    const box = $('#resultPreview'); if (!box) return;
    box.innerHTML = ''; box.classList.remove('hidden');
    const { pdfjsLib } = ctx.libs();
    const task = pdfjsLib.getDocument({ data: result.bytes.slice(), verbosity: 0 });
    const doc = await task.promise;
    const warns = new Set();
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i); const base = page.getViewport({ scale: 1 });
      const pageWmm = base.width * 25.4 / 72, pageHmm = base.height * 25.4 / 72;
      const cssW = Math.min(300, Math.round(pageWmm * 1.3));
      const vp = page.getViewport({ scale: cssW / base.width * (window.devicePixelRatio || 1) });
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      c.style.width = cssW + 'px'; c.style.height = Math.round(cssW * base.height / base.width) + 'px';
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const mmPx = cssW / pageWmm;
      const wrap = document.createElement('figure'); wrap.className = 'pv-page';
      const rows = result.report.filter(r => r.page === i);
      const lines = rows.map(r => {
        if (!r.wMm) return `${escapeHtml(r.title)} — ${escapeHtml(r.note || '')}`;
        const note = dpiNote(r.srcDpi); if (note) warns.add(note);
        return `${escapeHtml(r.title)} — <b>${r.wMm.toFixed(0)}×${r.hMm.toFixed(0)} mm</b> · sorgente ~${r.srcDpi} dpi${r.rot ? ' · ruotata' : ''}${r.srcDpi < LOW_DPI ? ' ⚠' : ''}`;
      }).join('<br>');
      wrap.innerHTML = `<div class="pv-ruler" style="width:${cssW}px;background-size:${(mmPx * 10).toFixed(2)}px 100%"><span>0</span><span style="left:${(mmPx * 100).toFixed(1)}px">100 mm</span></div><div class="pv-canvas"></div><figcaption>Foglio ${i} · ${pageWmm.toFixed(0)}×${pageHmm.toFixed(0)} mm<br>${lines}</figcaption>`;
      wrap.querySelector('.pv-canvas').appendChild(c); box.appendChild(wrap);
    }
    const tips = document.createElement('div'); tips.className = 'pv-tips';
    tips.innerHTML = `<b>Per stampare senza deformazioni:</b> scala <b>100% / «Dimensioni reali»</b> (non «Adatta alla pagina»), carta ${escapeHtml(FORMATS[result.options.format].label)}, disattiva intestazioni e piè di pagina. Il righello sopra ogni foglio ha un tick ogni 10 mm: dopo la stampa misura 100 mm per verificare che la scala sia corretta.${result.options.marginMm <= 5 ? '<br>⚠ Margine ≤ 5 mm: molte stampanti non stampano gli ultimi 4-5 mm; se i bordi risultano tagliati usa 7 o 10 mm.' : ''}${[...warns].map(w => `<br>⚠ ${escapeHtml(w)}`).join('')}`;
    box.appendChild(tips);
    await task.destroy();
  }

  return { analyze, generate, renderPreview, options };
}
