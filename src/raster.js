// Helper canvas (richiedono il DOM) condivisi da PWA v2 e bookmarklet v2.
import { trimBounds, binarize } from './core.js';

const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/** Blob | URL/data-URI | <img> → canvas a dimensioni native. */
export async function toCanvas(src) {
  let img;
  if (src instanceof Blob) {
    if (typeof createImageBitmap === 'function') {
      const bm = await createImageBitmap(src);
      const c = mk(bm.width, bm.height); const x = c.getContext('2d', { alpha: false });
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bm, 0, 0); bm.close?.();
      return c;
    }
    const u = URL.createObjectURL(src);
    try { img = await loadImg(u); } finally { URL.revokeObjectURL(u); }
  } else if (typeof src === 'string') img = await loadImg(src);
  else img = src;
  const c = mk(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const x = c.getContext('2d', { alpha: false });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
  return c;
}
function loadImg(u) {
  return new Promise((res, rej) => {
    const im = new Image(); im.decoding = 'async';
    const t = setTimeout(() => rej(new Error('timeout immagine')), 8000);
    im.onload = () => { clearTimeout(t); res(im); };
    im.onerror = () => { clearTimeout(t); rej(new Error('immagine non caricabile')); };
    im.src = u;
  });
}

/** Rettangolo di contenuto (può lanciare se il canvas è "tainted" da CORS). */
export function contentBounds(canvas, opts) {
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  return trimBounds(d.data, canvas.width, canvas.height, opts);
}

/** Disegna la porzione `crop` di `src` secondo il piano (rotazione, fattore intero, B/N). */
export function renderPlan(src, crop, plan, { bw = false } = {}) {
  const out = mk(plan.outW, plan.outH);
  const x = out.getContext('2d', { alpha: false, willReadFrequently: bw });
  x.fillStyle = '#fff'; x.fillRect(0, 0, out.width, out.height);
  x.imageSmoothingEnabled = plan.smooth;
  if (plan.smooth) x.imageSmoothingQuality = 'high';
  const c = crop || { x: 0, y: 0, w: src.width, h: src.height };
  if (plan.rot) {
    x.translate(plan.outW, 0); x.rotate(Math.PI / 2);
    x.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, plan.outH, plan.outW);
  } else x.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, plan.outW, plan.outH);
  if (bw) {
    x.setTransform(1, 0, 0, 1, 0, 0);
    const d = x.getImageData(0, 0, out.width, out.height); binarize(d.data); x.putImageData(d, 0, 0);
  }
  return out;
}

export const canvasToBlob = (c, type = 'image/png', q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Impossibile creare immagine')), type, q));

/** Miniatura JPEG (data URL) del ritaglio, per le anteprime. */
export function cropThumb(src, crop, maxSide = 640) {
  const c = crop || { x: 0, y: 0, w: src.width, h: src.height };
  const s = Math.min(1, maxSide / Math.max(c.w, c.h));
  const t = mk(Math.max(1, Math.round(c.w * s)), Math.max(1, Math.round(c.h * s)));
  const x = t.getContext('2d', { alpha: false }); x.fillStyle = '#fff'; x.fillRect(0, 0, t.width, t.height);
  x.imageSmoothingQuality = 'high'; x.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', .85);
}
