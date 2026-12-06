// PDF sintetici (nessun dato reale) per i test.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { deflateSync } from 'node:zlib';

function crc32(buf) { let c, crc = ~0; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
export function png(w, h, pix /* (x,y)=>0..255 */) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, o = 0; y < h; y++) { raw[o++] = 0; for (let x = 0; x < w; x++) { const v = pix(x, y); raw[o++] = v; raw[o++] = v; raw[o++] = v; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A4 150 dpi (1240×1754): etichetta 560×380 px nel quadrante in alto a sinistra, con barcode a barre da 3 px. */
export function labelPng() {
  return png(1240, 1754, (x, y) => {
    const X = x - 100, Y = y - 120;
    if (X < 0 || Y < 0 || X >= 560 || Y >= 380) return 255;
    if (X < 3 || Y < 3 || X >= 557 || Y >= 377) return 0;           // cornice
    if (Y > 40 && Y < 200 && X > 30 && X < 530) return (Math.floor((X - 30) / 3) * 7 % 5 < 2) ? 0 : 255; // barcode
    if (Y > 230 && Y < 330 && X > 30 && X < 300) return ((X >> 3) + (Y >> 3)) % 2 ? 0 : 255;             // finto QR
    return 255;
  });
}

export async function makeFixturePdf({ withVector = true } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const A4 = [595.28, 841.89];
  // 1) raster A4 con etichetta nel quadrante
  let p = doc.addPage(A4); p.drawImage(await doc.embedPng(labelPng()), { x: 0, y: 0, width: A4[0], height: A4[1] });
  // 2) etichetta solo vettoriale (nessuna immagine)
  if (withVector) {
    p = doc.addPage(A4); p.drawRectangle({ x: 60, y: 600, width: 300, height: 180, borderColor: rgb(0, 0, 0), borderWidth: 2 });
    for (let i = 0; i < 60; i++) p.drawRectangle({ x: 70 + i * 4.5, y: 650, width: i % 3 ? 1.5 : 3, height: 100, color: rgb(0, 0, 0) });
    p.drawText('SPEDIZIONE', { x: 70, y: 620, size: 14, font });
  }
  // 3) istruzioni IT  4) istruzioni DE (testo lungo → pagina "documento")
  const long = ' Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore.';
  p = doc.addPage(A4); p.drawText('Istruzioni per la restituzione del pacco', { x: 50, y: 780, size: 16, font });
  for (let i = 0; i < 8; i++) p.drawText(`${i + 1}.${long}`, { x: 50, y: 740 - i * 20, size: 8, font });
  p = doc.addPage(A4); p.drawText('Anweisungen zur Rücksendung', { x: 50, y: 780, size: 16, font });
  for (let i = 0; i < 8; i++) p.drawText(`${i + 1}.${long}`, { x: 50, y: 740 - i * 20, size: 8, font });
  return Buffer.from(await doc.save());
}
