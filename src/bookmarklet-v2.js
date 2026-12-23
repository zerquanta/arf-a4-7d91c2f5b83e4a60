// Bookmarklet v2 — si compila in bookmarklet-v2.min.js con `npm run build`.
// Rispetto alla v1: ritaglio sul contenuto, ingrandimento nitido, formati / n-up,
// pagine landscape corrette, nessuna pagina bianca finale, foglio interno clonato dal DOM
// (barcode compreso) e riconoscimento multilingua. La v1 resta disponibile a parte.
import { classifyText, a4Raster, safeUrl, normalizeText, mentionsBarcode, layoutPages, FORMATS, isMulti, dpiNote, ENGINE_VERSION } from './core.js';
import { toCanvas, contentBounds, renderPlan, cropThumb } from './raster.js';

(() => {
  const VERSION = ENGINE_VERSION + '-bookmarklet-v2';
  if (window.__arfBookmarkletOpen) return;
  window.__arfBookmarkletOpen = true;
  const Z = '2147483647';
  const logs = [];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const log = (event, data = {}) => { logs.push({ n: logs.length + 1, time: new Date().toISOString(), event, data }); refreshDebug(); };
  const debugText = () => `Amazon Return Print Fixer BOOKMARKLET v2 - DEBUG TEMPORANEO\nURL/query/token e contenuti delle etichette non vengono inclusi.\n\n${logs.map(x => `#${String(x.n).padStart(3, '0')} ${x.time} [${x.event}]\n${JSON.stringify(x.data, null, 2)}`).join('\n\n')}`;
  let debugPre = null;
  function refreshDebug() { if (debugPre) debugPre.textContent = debugText(); }
  async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch { const a = document.createElement('textarea'); a.value = t; a.style.position = 'fixed'; a.style.opacity = '0'; document.body.appendChild(a); a.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { } a.remove(); return ok; } }

  /* ----------------------------------------------------------- scansione */
  function smallest(kind, min, max) {
    const nodes = [...document.querySelectorAll('h1,h2,h3,h4,section,article,table,div,p')];
    const hits = nodes.filter(e => { const t = normalizeText(e.innerText); return t.length >= min && t.length <= max && classifyText(t) === kind; });
    hits.sort((a, b) => normalizeText(a.innerText).length - normalizeText(b.innerText).length);
    return hits[0] ? grow(hits[0], kind, max) : null;
  }
  // L'elemento più piccolo col testo giusto è spesso solo il titolo: risale al contenitore finché
  // la classificazione non cambia, la sezione resta entro il limite e non include i fogli A4 delle etichette.
  function grow(el, kind, max) {
    const big = i => (i.naturalWidth || 0) * (i.naturalHeight || 0) >= 700000;
    for (;;) {
      const p = el.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      const t = normalizeText(p.innerText);
      if (t.length > max || classifyText(t) !== kind || [...p.querySelectorAll('img')].some(i => big(i) || i.classList.contains('return-label-image'))) break;
      el = p;
    }
    return el;
  }
  // Copia fedele di una sezione (testo, immagini, SVG, canvas, barcode) con stili calcolati inline.
  function snapshot(el, maxNodes = 1800) {
    try {
      const src = [el, ...el.querySelectorAll('*')];
      if (src.length > maxNodes) return null;
      const clone = el.cloneNode(true);
      const dst = [clone, ...clone.querySelectorAll('*')];
      const dead = [];
      for (let i = 0; i < src.length; i++) {
        const s = src[i], d = dst[i];
        if (/^(SCRIPT|IFRAME|NOSCRIPT|BUTTON|INPUT|FORM|VIDEO|AUDIO|OBJECT|EMBED|LINK|META|BASE)$/i.test(s.tagName)) { dead.push(d); continue; }
        const cs = getComputedStyle(s); let css = '';
        for (const p of cs) css += `${p}:${cs.getPropertyValue(p)};`;
        d.setAttribute('style', css);
        d.removeAttribute('id'); d.removeAttribute('class');
        // la copia gira in una finestra con l'origine di Amazon: niente gestori inline né URL javascript:
        for (const a of [...d.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) d.removeAttribute(a.name);
        if (s.tagName === 'CANVAS') { try { const im = document.createElement('img'); im.src = s.toDataURL('image/png'); im.setAttribute('style', css); d.replaceWith(im); } catch { } }
        if (s.tagName === 'IMG') { d.src = s.currentSrc || s.src; d.removeAttribute('srcset'); d.removeAttribute('loading'); }
      }
      dead.forEach(n => n.remove());
      Object.assign(clone.style, { position: 'static', transform: 'none', width: '100%', maxWidth: '100%', margin: '0', float: 'none', display: 'block' });
      return clone.outerHTML;
    } catch (e) { log('snapshot.error', { error: e.message }); return null; }
  }
  const textFallback = (title, el) => `<h1 style="font-size:18pt;margin:0 0 8mm">${esc(title)}</h1><div style="font-size:11pt;line-height:1.45">${esc(normalizeText(el?.innerText).slice(0, 16000))}</div>`;

  // L'immagine del codice a barre da inserire nel pacco è piccola (es. 467×135), non un foglio A4, e sta
  // accanto al testo, non dentro: va cercata per testo alternativo o come prima immagine dopo l'istruzione.
  async function findBarcode(textEl) {
    const all = [...document.images];
    const usable = async i => {
      if (!(i.currentSrc || i.src)) return false;
      if (!i.complete) await new Promise(res => { const t = setTimeout(res, 5000); const done = () => { clearTimeout(t); res(); }; i.addEventListener('load', done, { once: true }); i.addEventListener('error', done, { once: true }); });
      const w = i.naturalWidth, h = i.naturalHeight;
      return w >= 150 && h >= 40 && !a4Raster(w, h).ok;
    };
    for (const i of all) if (mentionsBarcode(`${i.alt} ${i.title}`) && await usable(i)) return { img: i, how: 'alt' };
    if (textEl) {
      let scope = textEl;
      for (let up = 0; up < 3 && scope.parentElement && scope.parentElement !== document.body; up++) {
        scope = scope.parentElement;
        for (const i of scope.querySelectorAll('img')) {
          if (textEl.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING && await usable(i)) return { img: i, how: 'vicino al testo' };
        }
      }
    }
    return null;
  }
  // Foglio da inserire nel pacco: titolo, istruzione, linea di taglio e codice alla larghezza usata da Amazon.
  function barcodeSheet(img, textEl) {
    const title = normalizeText(img.alt) || 'Codice a barre identificativo';
    const note = normalizeText(textEl?.innerText).slice(0, 300);
    const px = Number(img.getAttribute('width')) || img.naturalWidth;
    const mm = Math.min(180, px * 25.4 / 96);
    return `<h1 style="font-size:16pt;margin:0 0 4mm">${esc(title)}</h1>${note && note !== title ? `<p style="margin:0">${esc(note)}</p>` : ''}<div style="border-top:.4mm dashed #000;margin:7mm 0 10mm"></div><div style="text-align:center"><img alt="${esc(title)}" src="${esc(img.currentSrc || img.src)}" style="width:${mm.toFixed(1)}mm;height:auto;image-rendering:pixelated"></div>`;
  }

  async function getImages() {
    const srcs = [];
    const marked = new Set([...document.querySelectorAll('img.return-label-image')].filter(i => !mentionsBarcode(i.alt)).map(i => i.currentSrc || i.src));
    for (const i of document.images) { const s = i.currentSrc || i.src; if (s) srcs.push(s); }
    let regexCount = 0;
    for (const m of document.documentElement.innerHTML.matchAll(/data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+/g)) { srcs.push(m[0]); regexCount++; }
    const uniq = [...new Set(srcs)];
    log('scan.begin', { page: safeUrl(location.href), title: document.title, dom_images: document.images.length, data_images_in_html: regexCount, unique_sources: uniq.length, ua: navigator.userAgent });
    const out = [], seen = new Set();
    for (let n = 0; n < uniq.length; n++) {
      const src = uniq[n];
      try {
        const canvas = await toCanvas(src);
        const w = canvas.width, h = canvas.height, a = a4Raster(w, h);
        log('scan.image', { index: n + 1, source: src.startsWith('data:') ? 'data:image' : safeUrl(src), width: w, height: h, a4_like: a.ok, orientation: a.orientation });
        // le immagini che Amazon marca come etichette valgono anche se non hanno proporzioni A4
        if (!a.ok && !(marked.has(src) && w * h >= 200000)) continue;
        const key = src.startsWith('data:') ? `${src.length}:${src.slice(-48)}` : src;
        if (seen.has(key)) continue; seen.add(key);
        let bbox = null, tainted = false;
        try { bbox = contentBounds(canvas); } catch (e) { tainted = true; log('scan.tainted', { index: n + 1, error: e.message }); }
        out.push({ src, canvas, w, h, bbox, tainted, thumb: tainted ? src : cropThumb(canvas, bbox || undefined) });
      } catch (e) { log('scan.image.error', { index: n + 1, source: src.startsWith('data:') ? 'data:image' : safeUrl(src), error: e.message }); }
    }
    log('scan.end', { accepted: out.length, dims: out.map(x => [x.w, x.h]), crops: out.map(x => x.bbox && [x.bbox.w, x.bbox.h]) });
    return out;
  }

  /* ------------------------------------------------------- documento di stampa */
  const keyOf = p => `pg${Math.round(p[0] * 10)}x${Math.round(p[1] * 10)}`;
  async function buildPrintHtml(cards, o) {
    const items = cards.map(c => c.kind === 'img'
      ? { id: c.id, raster: true, cw: (o.trim && c.item.bbox ? c.item.bbox : c.item).w, ch: (o.trim && c.item.bbox ? c.item.bbox : c.item).h, natural: (c.item.w >= c.item.h ? 297 : 210) / c.item.w }
      : { id: c.id, raster: false, cw: 0, ch: 0 });
    const pages = layoutPages(items, { format: o.format, marginMm: o.marginMm, scaleMode: o.scaleMode });
    const byId = new Map(cards.map(c => [c.id, c]));
    const sizes = new Map(); const warns = new Set();
    let body = '';
    for (const pg of pages) {
      const k = keyOf(pg.pageMm); sizes.set(k, pg.pageMm);
      const [w, h] = pg.pageMm;
      let inner = '';
      if (pg.kind === 'doc') {
        const c = byId.get(pg.itemId);
        inner = `<div class="docin">${c.html}</div>`;
      } else {
        for (const pl of pg.placements) {
          const c = byId.get(pl.itemId);
          let src, wMm = pl.plan.wMm, hMm = pl.plan.hMm;
          if (c.item.tainted) { src = c.item.src; const s = Math.min(pl.slot.w / c.item.w, pl.slot.h / c.item.h); wMm = c.item.w * s; hMm = c.item.h * s; }
          else src = renderPlan(c.item.canvas, o.trim ? c.item.bbox : null, pl.plan, { bw: o.bw }).toDataURL('image/png');
          const note = dpiNote(pl.plan.srcDpi); if (note) warns.add(note);
          const x = pl.slot.x + (pl.slot.w - wMm) / 2, y = pl.slot.y + (pl.slot.h - hMm) / 2;
          inner += `<img class="lab" alt="Etichetta" src="${esc(src)}" style="left:${x.toFixed(2)}mm;top:${y.toFixed(2)}mm;width:${wMm.toFixed(2)}mm;height:${hMm.toFixed(2)}mm">`;
        }
        if (isMulti(o.format)) {
          const F = FORMATS[o.format], m = o.marginMm, cw = (w - 2 * m) / F.cols, chh = (h - 2 * m) / F.rows;
          for (let c = 1; c < F.cols; c++) inner += `<i class="cut" style="left:${(m + c * cw).toFixed(2)}mm;top:${m}mm;height:${(h - 2 * m).toFixed(2)}mm;border-left:.2mm dashed #aaa"></i>`;
          for (let r = 1; r < F.rows; r++) inner += `<i class="cut" style="top:${(m + r * chh).toFixed(2)}mm;left:${m}mm;width:${(w - 2 * m).toFixed(2)}mm;border-top:.2mm dashed #aaa"></i>`;
        }
      }
      body += `<section class="sheet ${k}" style="width:${w}mm;height:${(h - .5).toFixed(2)}mm">${inner}</section>`;
    }
    const first = pages[0].pageMm;
    let css = `@page{size:${first[0]}mm ${first[1]}mm;margin:0}`;
    for (const [k, p] of sizes) css += `@page ${k}{size:${p[0]}mm ${p[1]}mm;margin:0}.${k}{page:${k}}`;
    const tips = `Per una stampa corretta: scala <b>100%</b> / «Dimensioni reali» (non «Adatta alla pagina»), carta <b>${esc(FORMATS[o.format].label)}</b>, intestazioni e piè di pagina disattivati.${[...warns].map(w => `<br>⚠ ${esc(w)}`).join('')}`;
    return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reso Amazon</title><style>${css}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#ddd;font-family:Arial,sans-serif}.sheet{position:relative;background:#fff;overflow:hidden;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}.lab{position:absolute;display:block;image-rendering:pixelated;image-rendering:crisp-edges}.cut{position:absolute;display:block}.docin{padding:10mm;width:100%;height:100%;overflow:hidden;font-size:11pt}.note{max-width:210mm;margin:8px auto;padding:8px 10px;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;font-size:13px}@media screen{.sheet{margin:10px auto;box-shadow:0 2px 12px #0003}.lab{image-rendering:auto}}@media print{html,body{background:#fff}.sheet{margin:0;box-shadow:none}.note{display:none}}</style></head><body><div class="note">${tips}</div>${body}</body></html>`;
  }

  async function openClean(cards, o, autoPrint) {
    const win = window.open('', '_blank');
    if (!win) { log('output.popup_blocked'); alert('Il browser ha bloccato la nuova scheda. Consenti i popup per Amazon e riprova.'); return; }
    try {
      win.document.open(); win.document.write('<!doctype html><title>Reso Amazon</title><p style="font:16px sans-serif;padding:20px">Preparo le etichette…</p>'); win.document.close();
      const html = await buildPrintHtml(cards, o);
      win.document.open(); win.document.write(html); win.document.close();
      log('output.open', { items: cards.length, options: o, auto_print: autoPrint });
      if (autoPrint) { const go = () => setTimeout(async () => { try { const imgs = [...win.document.images]; await Promise.all(imgs.map(i => i.decode().catch(() => { }))); if (imgs.some(i => !i.naturalWidth)) { log('output.image_broken'); alert('Un’immagine non si è caricata (il link Amazon può essere scaduto). Ricarica la pagina Amazon e riprova.'); return; } win.focus(); win.print(); log('output.print.called'); } catch (e) { log('output.print.error', { error: e.message }); } }, 450); if (win.document.readyState === 'complete') go(); else win.addEventListener('load', go, { once: true }); }
    } catch (e) { log('output.error', { error: e.message, stack: e.stack || '' }); try { win.close(); } catch { } alert('Return Fixer: ' + e.message); }
  }

  /* ----------------------------------------------------------------- pannello */
  function overlay(items, inst, internal, prod, barcode) {
    const bg = document.createElement('div');
    Object.assign(bg.style, { position: 'fixed', inset: '0', zIndex: Z, background: '#000b', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '10px', fontFamily: 'system-ui,-apple-system,Segoe UI,sans-serif' });
    const box = document.createElement('div');
    Object.assign(box.style, { background: '#fff', color: '#111', width: 'min(840px,100%)', maxHeight: '94vh', overflow: 'auto', borderRadius: '16px', padding: '16px', boxShadow: '0 20px 60px #0007' });
    const sel = 'padding:7px;border:1px solid #ccc;border-radius:7px;margin-left:4px';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;align-items:start"><div><b style="font-size:19px">Amazon Return Fixer v2</b><div style="font-size:12px;color:#666">${VERSION} · ritaglio, formati e stampa nitida direttamente da Amazon</div></div><button data-close aria-label="Chiudi">✕</button></div><div data-status style="margin:12px 0;padding:9px 11px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:9px;font-size:13px"></div><div data-list style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin:12px 0"></div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0"><button data-rec>Consigliati</button><button data-labels>Solo etichette</button><button data-all>Tutto</button></div><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:8px 0;font-size:12px;font-weight:600"><label>Formato<select data-format style="${sel}">${Object.entries(FORMATS).map(([k, f]) => `<option value="${k}">${esc(f.label)}</option>`).join('')}</select></label><label>Dimensione<select data-scale style="${sel}"><option value="original">Dimensione originale</option><option value="crisp">Riempi, nitido</option><option value="fit">Riempi al massimo</option></select></label><label>Margine<select data-margin style="${sel}"><option value="3">3 mm</option><option value="5" selected>5 mm</option><option value="7">7 mm</option><option value="10">10 mm</option></select></label><label><input data-trim type="checkbox" checked> Ritaglia sul contenuto</label><label><input data-bw type="checkbox"> Bianco/nero netto</label></div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button data-preview style="background:#e5e7eb;color:#111">Vista pulita</button><button data-print style="background:#2563eb;color:#fff">Stampa / Salva PDF</button><button data-debug style="background:#e5e7eb;color:#111">Debug</button></div><div data-debugbox style="display:none;margin-top:12px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b>Debug bookmarklet</b><button data-copydebug>Copia debug</button></div><pre data-debugpre style="white-space:pre-wrap;word-break:break-word;background:#111827;color:#d1fae5;padding:10px;border-radius:9px;max-height:300px;overflow:auto;font-size:10px"></pre></div>`;
    box.querySelectorAll('button').forEach(b => Object.assign(b.style, { border: '0', borderRadius: '9px', padding: '9px 11px', fontWeight: '650', cursor: 'pointer' }));
    const list = box.querySelector('[data-list]'); const cards = [];
    function card(id, title, desc, checked, preview, kind, extra) {
      const d = document.createElement('label');
      Object.assign(d.style, { border: '1px solid #ddd', borderRadius: '11px', padding: '9px', display: 'block', background: checked ? '#eff6ff' : '#fff' });
      d.innerHTML = `${preview || ''}<div style="display:flex;gap:7px;margin-top:7px"><input type="checkbox" ${checked ? 'checked' : ''} style="width:18px;height:18px"><div><b>${esc(title)}</b><div style="font-size:11px;color:#666">${esc(desc)}</div></div></div>`;
      const cb = d.querySelector('input'); cb.onchange = () => d.style.background = cb.checked ? '#eff6ff' : '#fff';
      list.appendChild(d); cards.push({ id, kind, el: d, cb, ...extra });
    }
    const ico = (e, bg2 = '#f3f4f6') => `<div style="height:95px;background:${bg2};display:grid;place-items:center;border-radius:7px;font-size:34px">${e}</div>`;
    if (inst) card('instructions', 'Istruzioni', 'Opzionali. Normalmente non vanno nel pacco.', false, ico('📄'), 'doc', { html: snapshot(inst) || textFallback('Istruzioni per la restituzione', inst) });
    items.forEach((x, i) => card('img' + i, items.length === 2 ? `Etichetta ${i + 1}` : `Foglio A4 ${i + 1}`,
      x.bbox ? `ritagliato ${x.bbox.w}×${x.bbox.h}px su ${x.w}×${x.h}px` : `${x.w}×${x.h}px${x.tainted ? ' · non ritagliabile (CORS)' : ''}`, true,
      `<img src="${esc(x.thumb)}" style="width:100%;height:150px;object-fit:contain;background:#f3f4f6;border-radius:7px">`, 'img', { item: x }));
    let missing = false;
    if (barcode) card('internal', 'Codice a barre da inserire nel pacco', 'Immagine del codice trovata nella pagina: va dentro il pacco.', true,
      `<img src="${esc(barcode.img.currentSrc || barcode.img.src)}" style="width:100%;height:95px;object-fit:contain;background:#fff7ed;border-radius:7px">`, 'doc', { html: barcodeSheet(barcode.img, internal), internal: true });
    else if (internal) {
      const html = snapshot(internal) || textFallback('Foglio da inserire nel pacco', internal);
      missing = !/<(img|svg|canvas)\b/i.test(html);
      card('internal', 'Foglio da inserire nel pacco', missing ? 'ATTENZIONE: ho trovato solo il testo, non l’immagine del codice a barre.' : 'Copia della sezione, immagini incluse.', true, ico(missing ? '⚠' : '📥', '#fff7ed'), 'doc', { html, internal: true });
    }
    if (prod) card('product', 'Riepilogo articolo / pagina finale', 'Opzionale; includilo solo se Amazon lo richiede.', false, ico('📦'), 'doc', { html: snapshot(prod) || textFallback('Riepilogo articolo', prod) });
    box.querySelector('[data-status]').textContent = `Trovate ${items.length} etichette${barcode ? ' · codice a barre da inserire nel pacco trovato' : missing ? ' · ⚠ codice a barre NON trovato: non usare il foglio interno, stampalo da Amazon' : ''}. Le etichette sono selezionate automaticamente.`;
    const q = s => box.querySelector(s);
    q('[data-close]').onclick = () => { bg.remove(); window.__arfBookmarkletOpen = false; log('overlay.close'); };
    q('[data-rec]').onclick = () => cards.forEach(c => { c.cb.checked = c.kind === 'img' || !!c.internal; c.cb.onchange(); });
    q('[data-labels]').onclick = () => cards.forEach(c => { c.cb.checked = c.kind === 'img'; c.cb.onchange(); });
    q('[data-all]').onclick = () => cards.forEach(c => { c.cb.checked = true; c.cb.onchange(); });
    const opts = () => ({ format: q('[data-format]').value, scaleMode: q('[data-scale]').value, marginMm: Number(q('[data-margin]').value || 5), trim: q('[data-trim]').checked, bw: q('[data-bw]').checked });
    const chosen = () => cards.filter(c => c.cb.checked);
    const go = auto => () => { const c = chosen(); if (!c.length) return alert('Seleziona almeno un elemento.'); if (auto) log('print.request', { items: c.map(x => x.kind), options: opts() }); openClean(c, opts(), auto); };
    q('[data-preview]').onclick = go(false); q('[data-print]').onclick = go(true);
    const dbg = q('[data-debugbox]'); debugPre = q('[data-debugpre]'); refreshDebug();
    q('[data-debug]').onclick = () => { dbg.style.display = dbg.style.display === 'none' ? 'block' : 'none'; refreshDebug(); };
    q('[data-copydebug]').onclick = async () => { const ok = await copyText(debugText()); alert(ok ? 'Debug copiato.' : 'Non sono riuscito a copiare automaticamente: seleziona il testo del debug.'); };
    bg.appendChild(box); document.documentElement.appendChild(bg); log('overlay.ready', { cards: cards.map(c => c.kind) });
  }

  (async () => {
    try {
      log('bookmarklet.start', { version: VERSION, page: safeUrl(location.href), title: document.title, secure_context: isSecureContext });
      const imgs = await getImages();
      const inst = smallest('instructions', 100, 9000);
      const internal = smallest('internal_barcode', 20, 6500);
      const prod = smallest('product_info', 20, 6500);
      const barcode = await findBarcode(internal);
      log('text.classify', { instructions: !!inst, internal_barcode: !!internal, product_info: !!prod, barcode_image: barcode ? { how: barcode.how, w: barcode.img.naturalWidth, h: barcode.img.naturalHeight } : null });
      if (!imgs.length && !inst && !internal && !prod && !barcode) { window.__arfBookmarkletOpen = false; log('bookmarklet.no_content'); alert('Non trovo fogli A4 o sezioni di reso in questa pagina. Apri prima la pagina etichetta / «Centro resi» e riprova.'); return; }
      overlay(imgs, inst, internal, prod, barcode);
    } catch (e) { window.__arfBookmarkletOpen = false; log('bookmarklet.failure', { error: e.message, stack: e.stack || '' }); alert('Return Fixer: ' + e.message + '\n\nRiprova e, se compare il pannello, copia il debug.'); }
  })();
})();
