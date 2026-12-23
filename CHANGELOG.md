# Changelog

## 0.6.3 — revisione completa

- **Link `/gp/r.html`:** la destinazione veniva decodificata due volte, alterando i token con `%2F`, `%2B`, `%3D`.
- **404:** da un indirizzo annidato il reindirizzamento andava in ciclo infinito.
- **Aggiornamenti PWA:** la pagina non si ricarica più alla prima installazione né con un PDF aperto; la nuova cache scarica file freschi.
- **PDF:** due file scelti di seguito non si mescolano; si può riscegliere lo stesso file; memoria di PDF.js liberata.
- **v2:** se non riconosce nessuna etichetta, le pagine non classificate restano selezionate.
- **Bookmarklet v2:** la copia delle sezioni Amazon non porta con sé script o gestori inline.
- Privacy e README allineati alle librerie locali; versione unificata.

## 0.6.2 — codice a barre anche nella v1

- Bookmarklet v1: stessa correzione della v2 (immagine del codice sul foglio da inserire nel pacco). `bookmarklet.min.js` ora è generato da `npm run build`.
- PWA v1: la pagina con codice e tabella articoli è selezionata come foglio interno.

## 0.6.1 — codice a barre da inserire nel pacco (v2)

- Il bookmarklet v2 trova l'immagine del codice a barre (piccola, non A4, accanto al testo) e la mette sul foglio da inserire nel pacco; prima usciva solo la frase. Se non la trova lo segnala.
- Le immagini marcate come etichette da Amazon sono riconosciute anche se non hanno proporzioni A4.
- PDF: la pagina con codice e tabella articoli non è più classificata come semplice riepilogo.
- In questa versione la v1 non era ancora corretta (vedi 0.6.2).

## 0.6.0 — motore v2 (la v1 resta disponibile)

La v1 (PWA e `bookmarklet.min.js`) è invariata ed è selezionabile: **Motore → v1 classica** nella scheda PDF e **Versione bookmarklet → v1** nella scheda Bookmarklet. La v2 è il default.

- **Fallback con rendering:** se nel PDF non c'è un A4 raster recuperabile, la pagina viene resa a ~300 dpi e ritagliata.
- **Ritaglio sul contenuto** (interruttore) e **dimensione originale** come default: l'etichetta mantiene la misura fisica voluta da Amazon invece di essere ridimensionata a caso.
- **Stampa nitida:** raster a multiplo intero della risoluzione sorgente, niente interpolazione; opzione bianco/nero netto.
- **Formati:** A4, A5, A6, 10×15 cm, 2 o 4 per foglio A4 (anche etichette di più colli) con linee di taglio.
- **Anteprima reale** con righello in mm, dimensioni e dpi; avvisi per bassa risoluzione e margini ≤ 5 mm; promemoria "scala 100%".
- **Bookmarklet v2:** pagine landscape corrette, nessuna pagina bianca finale, foglio interno clonato dal DOM (barcode compreso), riconoscimento multilingua (it, en, de, fr, es, nl, sv, pl).
- Logica condivisa in `src/core.js`; build con `npm run build`, test con `npm test`; librerie PDF in `vendor/` (offline, CDN solo come riserva).

## 0.5.0 — debug

- Debug completo anche **dentro il bookmarklet Amazon**, con pulsante `Copia debug`.
- Bookmarklet più robusto: rileva A4 portrait/landscape, istruzioni, foglio interno/barcode e riepilogo articolo.
- `Vista pulita` separata da `Stampa / Salva PDF`, più affidabile anche da mobile.
- Bookmarklet minificato su una sola riga per facilitarne l'installazione nei preferiti Android.
- Validazione più stretta dei link `/gp/r.html`: anche la destinazione incorporata deve restare su un dominio Amazon consentito.
- Share Target Android con ID univoco, limite PDF 80 MB e pulizia della copia temporanea locale.
- Barra di avanzamento durante analisi ed esportazione PDF.
- Deduplica migliorata delle immagini A4 e indicazione delle pagine sorgente.
- Riconoscimento A4 più tollerante per diverse risoluzioni raster.
- Stima DPI delle etichette recuperate.
- Supporto a fogli A4 landscape, se dovessero comparire.
- Gestione aggiornamenti PWA/service worker con avviso `Aggiorna ora`.
- Stato Online/Offline e Installata/Browser in home.
- Shortcuts PWA per PDF, Link Amazon e Bookmarklet.
- Privacy e documentazione aggiornate.

## 0.4.0

- Prima release GitHub Pages/PWA.
- Correzione PDF client-side, Share Target Android e bookmarklet Amazon.
