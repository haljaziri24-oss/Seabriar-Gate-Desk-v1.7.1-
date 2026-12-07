/* C4-A gate portal — document reader (GR-C4 §2, §3).
   Turns one page (text layer of a PDF, or OCR words of an image) into readings rows.
   It never guesses: a value is taken only from directly under its printed label;
   if nothing readable is there, the reading is CANNOT DETERMINE (something is printed
   but unreadable) or NOT STATED (the box is empty). Pure functions, no network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GateReader = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var F = {
    SH: 'Shipper (exporter)', CO: 'Consignee (importer)', IN: 'Invoice number', GD: 'Goods description',
    HS: 'HS code (first six digits)', PK: 'Number of packages', GW: 'Gross weight (kg)',
    VA: 'Invoice value and currency', OR: 'Country of origin', CN: 'Container no. (sea) / AWB no. (air)', DN: 'Declaration number'
  };
  // GR-C4 §2: which document carries which field (T = BL for sea, AWB for air)
  var CARRIES = {
    T: ['SH', 'CO', 'GD', 'PK', 'GW', 'CN'], INV: ['SH', 'CO', 'IN', 'GD', 'HS', 'PK', 'GW', 'VA', 'OR'],
    PL: ['SH', 'CO', 'IN', 'GD', 'PK', 'GW', 'CN'], COO: ['SH', 'CO', 'IN', 'GD', 'OR'],
    DEC: ['SH', 'CO', 'IN', 'GD', 'HS', 'PK', 'GW', 'VA', 'OR', 'CN', 'DN']
  };
  var DOC_LABEL = { BL: 'bill of lading', AWB: 'air waybill', INV: 'commercial invoice', PL: 'packing list', COO: 'certificate of origin', DEC: 'draft import declaration' };

  // Printed labels, as they appear on the pack's documents, compared after key() below
  var LABELS = {
    SH: ['shipper', 'shipper exporter', 'seller exporter', 'exporter', 'exporter shipper'],
    CO: ['consignee', 'buyer consignee', 'importer consignee'],
    IN: ['invoice no', 'invoice no reference'],
    GD: ['description of goods', 'description of goods said to contain', 'goods description', 'nature and quantity of goods'],
    HS: ['hs code', 'commodity code'],
    PK: ['number and kind of packages', 'packages', 'number of packages', 'no of pieces'],
    GW: ['gross weight kg'],
    VA: ['total invoice value', 'invoice value and currency'],
    OR: ['country of origin', 'country of origin of the goods'],
    DN: ['declaration number']
  };
  // v1.6: other wordings seen on documents made outside the pack. Used only when none of the labels above is printed,
  // so a pack document is read exactly as before.
  var LABELS_ALT = {
    SH: ['consignor', 'shipper consignor', 'exporter seller', 'seller', 'exporter name and address', 'shipper name and address'],
    CO: ['consignee buyer', 'consignee importer', 'importer', 'buyer', 'importer of record', 'consignee name and address'],
    IN: ['invoice number', 'commercial invoice no', 'commercial invoice number', 'invoice ref', 'invoice reference', 'inv no'],
    GD: ['goods', 'description', 'description of the goods', 'goods description and quantity'],
    HS: ['hs codes', 'commodity codes', 'tariff code', 'hs tariff code', 'hs heading', 'customs tariff code'],
    PK: ['total packages', 'no of packages', 'packages and kind', 'kind and number of packages', 'number of pieces'],
    GW: ['gross weight', 'total gross weight kg', 'total gross weight', 'gross wt kg', 'gross weight kgs'],
    VA: ['invoice value', 'total value', 'total invoice amount', 'invoice total', 'customs value and currency'],
    OR: ['origin of goods', 'country of origin goods'],
    DN: ['declaration no', 'declaration ref', 'entry number']
  };
  var CN_LABELS = {
    BL: ['container no'], AWB: ['air waybill no'],
    PL_SEA: ['container no'], PL_AIR: ['air waybill no', 'awb no'],
    DEC_SEA: ['container no'], DEC_AIR: ['transport document awb no']
  };
  var CN_SEA_ALT = ['container uld no', 'uld container no', 'container number', 'container nos', 'container no s', 'container and seal no', 'equipment no'];
  var CN_AIR_ALT = ['awb no', 'air waybill number', 'mawb no', 'awb number', 'air waybill no'];
  var CN_ALT = { BL: CN_SEA_ALT, AWB: CN_AIR_ALT, PL_SEA: CN_SEA_ALT, PL_AIR: CN_AIR_ALT, DEC_SEA: CN_SEA_ALT, DEC_AIR: CN_AIR_ALT.concat(['transport document no']) };
  // Other labels (not GR-C4 fields) — read for the parties / shipment facts panel only
  var INFO = {
    notify: ['notify party'], carrierDocNo: ['b l no', 'air waybill no'], vessel: ['vessel voyage'], flight: ['flight date'],
    pol: ['port of loading'], pod: ['port of discharge'], aod: ['airport of departure'], aoa: ['airport of destination'],
    terms: ['terms of delivery'], docDate: ['date'], onboard: ['shipped on board date'], handling: ['handling information'],
    issuer: ['issuing carrier'], seal: ['seal no'], marks: ['marks'], tdoc: ['transport document b l no', 'transport document awb no'],
    mode: ['mode of transport'], certNo: ['certificate no'], plNo: ['packing list no'], net: ['net weight kg'], chargeable: ['chargeable weight kg'],
    route: ['means of transport and route'],
    deskJob: ['desk job', 'desk job ref', 'desk job reference', 'our ref', 'job ref', 'job no']
  };
  var OTHER = ['unit price usd', 'unit price', 'amount usd', 'amount', 'quantity', 'measurement m3', 'place and date of issue', 'freight', 'executed on date', 'at place', 'certifying officer', 'totals for this shipment', 'measurement'];
  var ALL_LABELS = [];
  Object.keys(LABELS).forEach(function (k) { ALL_LABELS = ALL_LABELS.concat(LABELS[k]); });
  Object.keys(CN_LABELS).forEach(function (k) { ALL_LABELS = ALL_LABELS.concat(CN_LABELS[k]); });
  Object.keys(LABELS_ALT).forEach(function (k) { ALL_LABELS = ALL_LABELS.concat(LABELS_ALT[k].filter(function (l) { return l.indexOf(' ') > 0; })); });
  ALL_LABELS = ALL_LABELS.concat(CN_SEA_ALT, CN_AIR_ALT);
  Object.keys(INFO).forEach(function (k) { ALL_LABELS = ALL_LABELS.concat(INFO[k]); });
  ALL_LABELS = ALL_LABELS.concat(OTHER);

  function key(t) { return String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function lev(a, b) {
    var m = a.length, n = b.length, d = [], i, j; if (Math.abs(m - n) > 3) return 99;
    for (i = 0; i <= m; i++) { d[i] = [i]; } for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  // labels may be matched loosely (a misread letter in a label is harmless); values never are
  function labelIs(t, list) {
    var k = key(t); if (!k) return false;
    return list.some(function (l) { if (k === l) return true; var tol = l.length >= 14 ? 2 : (l.length >= 8 ? 1 : 0); return tol && lev(k, l) <= tol; });
  }
  function isLabel(t) { return labelIs(t, ALL_LABELS); }
  // v1.7: on forms from outside the pack, another field's label printed below or beside is not a value.
  // A text that ends with a colon ("FROM:") or starts with a short label and a colon ("DIVISION: Portland") is treated as a label.
  function labelLike(t) { var x = String(t).trim(); return isLabel(x) || /:$/.test(x) || /^[A-Za-z][A-Za-z0-9 #\/().&'-]{0,30}:\s+\S/.test(x); }

  // ---------- image helpers ----------
  function toGray(rgba, w, h) {
    var g = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) g[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000 | 0;
    return g;
  }
  // Prepare an image for OCR: erase table rules (long straight dark runs) and flatten light shading.
  // Only the copy given to OCR is changed; checks for blur use the original page.
  function prepForOcr(img) {
    var w = img.w, h = img.h, g = Uint8Array.from(img.gray), x, y, run, i, minRun = Math.max(40, w * 0.04) | 0, dark = 165;
    var erase = new Uint8Array(w * h);
    for (y = 0; y < h; y++) { run = 0; for (x = 0; x <= w; x++) { if (x < w && g[y * w + x] < dark) run++; else { if (run >= minRun) for (i = x - run; i < x; i++) erase[y * w + i] = 1; run = 0; } } }
    for (x = 0; x < w; x++) { run = 0; for (y = 0; y <= h; y++) { if (y < h && g[y * w + x] < dark) run++; else { if (run >= minRun) for (i = y - run; i < y; i++) erase[i * w + x] = 1; run = 0; } } }
    // widen each erased rule by 2 px to remove its anti-aliased edges
    var er2 = Uint8Array.from(erase), dx, dy;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (erase[y * w + x]) {
      for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++) { var yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w && g[yy * w + xx] < 235) er2[yy * w + xx] = 1; }
    }
    for (i = 0; i < w * h; i++) { if (er2[i]) g[i] = 255; else if (g[i] >= 205) g[i] = 255; }
    return { w: w, h: h, gray: g };
  }
  // Binarise for OCR: dark ink → black, light shading / watermark / blur → white
  function binarize(img, thr) {
    thr = thr || 140; var out = new Uint8Array(img.w * img.h);
    for (var i = 0; i < out.length; i++) out[i] = img.gray[i] < thr ? 0 : 255;
    return { w: img.w, h: img.h, gray: out };
  }
  function paperOf(img) {
    if (img.paper) return img.paper;
    var hist = new Uint32Array(256), i, v, best = 0, paper = 255;
    for (i = 0; i < img.gray.length; i += 7) hist[img.gray[i]]++;
    for (v = 150; v < 256; v++) if (hist[v] > best) { best = hist[v]; paper = v; }
    img.paper = paper; return paper;
  }
  // Is something printed in this box? Returns {ink, mid}: share of dark pixels and of mid-grey (blur) pixels
  function inkIn(img, x0, y0, x1, y1) {
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0); x1 = Math.min(img.w, x1 | 0); y1 = Math.min(img.h, y1 | 0);
    var n = 0, dark = 0, mid = 0, hist = new Uint32Array(256);
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) { hist[img.gray[y * img.w + x]]++; n++; }
    if (!n) return { ink: 0, mid: 0 };
    // paper = most common light value
    var paper = paperOf(img), v;
    for (v = 0; v < 256; v++) { if (v < paper - 90) dark += hist[v]; else if (v < paper - 18) mid += hist[v]; }
    var out = { ink: dark / n, mid: mid / n };
    if (out.ink > 0.01 || out.mid > 0.25) {
      // v1.6: a label in a table header (often shaded) has its value cell below a ruled line. When a ruled line crosses the
      // area under the label, the value cell is the part below that line: look there instead. Nothing else is ignored,
      // so a blurred value inside the label's own box still counts as something printed.
      var bw = x1 - x0, bh = y1 - y0, lastRule = -1, yy, xx, g, d;
      for (yy = 0; yy < bh; yy++) { d = 0; for (xx = 0; xx < bw; xx++) if (img.gray[(y0 + yy) * img.w + x0 + xx] < paper - 90) d++; if (d > 0.6 * bw) lastRule = yy; }
      if (lastRule >= 0) {
        var c0 = y0 + lastRule + 3, c1 = Math.min(img.h, c0 + bh), n2 = 0, d2 = 0, m2 = 0, colRule = new Uint8Array(bw), cnt;
        for (xx = 0; xx < bw; xx++) { cnt = 0; for (yy = c0; yy < c1; yy++) if (img.gray[yy * img.w + x0 + xx] < paper - 90) cnt++; if (cnt > 0.6 * (c1 - c0)) colRule[xx] = 1; }
        for (yy = c0; yy < c1; yy++) {
          d = 0; for (xx = 0; xx < bw; xx++) if (img.gray[yy * img.w + x0 + xx] < paper - 90) d++;
          if (d > 0.6 * bw) break;                       // the cell's bottom line: the cell ends here
          for (xx = 0; xx < bw; xx++) { if (colRule[xx]) continue; g = img.gray[yy * img.w + x0 + xx]; n2++; if (g < paper - 90) d2++; else if (g < paper - 18) m2++; }
        }
        if (n2 > 4 * bw) out = { ink: d2 / n2, mid: m2 / n2, cleaned: true };
      }
    }
    return out;
  }

  // ---------- words → lines → segments ----------
  function pdfItemsToWords(items, pageHpts, scale) {
    var out = [];
    items.forEach(function (it) {
      var t = it.transform; if (!it.str || !it.str.trim()) return;
      if (Math.abs(t[1]) > 0.01 || Math.abs(t[2]) > 0.01) return; // rotated watermark letters
      var fs = Math.sqrt(t[0] * t[0] + t[1] * t[1]);
      var base = (pageHpts - t[5]) * scale;
      out.push({ t: it.str, x0: t[4] * scale, x1: (t[4] + it.width) * scale, y0: base - 0.78 * fs * scale, y1: base + 0.22 * fs * scale, conf: 100 });
    });
    return out;
  }
  function ocrBlocksToWords(blocks) {
    var out = [];
    (blocks || []).forEach(function (b) { (b.paragraphs || []).forEach(function (p) { (p.lines || []).forEach(function (l) { (l.words || []).forEach(function (w) {
      if (!w.text || !w.text.trim()) return;
      out.push({ t: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, conf: w.confidence });
    }); }); }); });
    return out;
  }
  function segments(words) {
    var hs = words.map(function (w) { return w.y1 - w.y0; }).sort(function (a, b) { return a - b; });
    var med = hs.length ? hs[hs.length >> 1] : 20;
    words = words.filter(function (w) { var h = w.y1 - w.y0; if (h > 2.2 * med) return false; if (w.conf < 30 && w.t.replace(/[^A-Za-z0-9]/g, '').length <= 3) return false; return true; });
    var ws = words.slice().sort(function (a, b) { return (a.y0 + a.y1) - (b.y0 + b.y1); });
    var lines = [];
    ws.forEach(function (w) {
      var cy = (w.y0 + w.y1) / 2, h = w.y1 - w.y0;
      // v1.6: the nearest line, not the first one within reach (a word could join a line from another column and break its value)
      var L = null, dBest = 1e9;
      lines.forEach(function (l) { var dd = Math.abs(l.cy - cy); if (dd < Math.max(4, 0.5 * Math.max(h, l.h)) && dd < dBest) { dBest = dd; L = l; } });
      if (L) { L.words.push(w); L.cy = (L.cy * (L.words.length - 1) + cy) / L.words.length; L.h = Math.max(L.h, h); } else lines.push({ cy: cy, h: h, words: [w] });
    });
    var segs = [];
    lines.forEach(function (l) {
      l.words.sort(function (a, b) { return a.x0 - b.x0; });
      var cur = null;
      l.words.forEach(function (w) {
        if (/^[|¦\[\]]+$/.test(w.t)) { cur = null; return; } // a table border read as text: it separates cells
        w = { t: w.t.replace(/^[|¦]+|[|¦]+$/g, ''), x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1, conf: w.conf };
        if (!w.t) { cur = null; return; }
        var gap = cur ? w.x0 - cur.x1 : 1e9;
        if (cur && gap < 1.4 * l.h) { cur.t += (gap > 0.12 * l.h ? ' ' : '') + w.t; cur.x1 = Math.max(cur.x1, w.x1); cur.y0 = Math.min(cur.y0, w.y0); cur.y1 = Math.max(cur.y1, w.y1); cur.conf = Math.min(cur.conf, w.conf); cur.n++; }
        else { cur = { t: w.t, x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1, conf: w.conf, n: 1, h: l.h }; segs.push(cur); }
      });
    });
    segs.forEach(function (s) { s.t = s.t.replace(/\s+/g, ' ').trim(); });
    return segs;
  }

  function findLabel(segs, res, alt) {
    var r = segs.filter(function (s) { return labelIs(s.t, res); })
      .sort(function (a, b) { return a.y0 - b.y0; });
    if (!r.length && alt && alt.length) r = findLabel(segs, alt).map(function (s) { s.alt = true; return s; });
    return r;
  }
  // The value printed directly under a label, in the same column
  function valueUnder(segs, lab, W) {
    var tol = Math.max(0.025 * W, 1.2 * lab.h);
    var cands = segs.filter(function (s) {
      return s !== lab && s.y0 > lab.y0 + 0.5 * lab.h && s.y0 < lab.y1 + 3.2 * lab.h && Math.abs(s.x0 - lab.x0) < tol;
    }).sort(function (a, b) { return a.y0 - b.y0; });
    var v = cands[0];
    if (!v || labelLike(v.t)) return null;
    return v;
  }

  // Two-column tables (label in the left cell, value in the right cell, as in the EDITABLE copies
  // re-saved from Word): the value printed beside the label on the same row. Lines that wrap inside
  // the same cell are joined; the cell ends at the next label below.
  function valueRight(segs, lab, W) {
    var cy = (lab.y0 + lab.y1) / 2;
    var v = segs.filter(function (s) {
      return s !== lab && s.x0 > lab.x1 && s.x0 - lab.x1 < 0.5 * W && Math.abs((s.y0 + s.y1) / 2 - cy) < 0.6 * Math.max(lab.h, s.h);
    }).sort(function (a, b) { return a.x0 - b.x0; })[0];
    if (!v || labelLike(v.t)) return null;
    var nextLab = segs.filter(function (s) { return s.y0 > lab.y1 && Math.abs(s.x0 - lab.x0) < Math.max(0.025 * W, 1.2 * lab.h); })
      .sort(function (a, b) { return a.y0 - b.y0; })[0];
    var stop = nextLab ? nextLab.y0 - 0.2 * lab.h : lab.y1 + 3.2 * lab.h;
    var out = { t: v.t, x0: v.x0, x1: v.x1, y0: v.y0, y1: v.y1, conf: v.conf, h: v.h, beside: true }, last = v;
    segs.filter(function (s) { return s.y0 > v.y0 + 0.5 * v.h && s.y0 < stop && Math.abs(s.x0 - v.x0) < Math.max(0.02 * W, v.h) && !labelLike(s.t); })
      .sort(function (a, b) { return a.y0 - b.y0; })
      .forEach(function (s) { if (s.y0 - last.y1 < 1.2 * v.h) { out.t += ' ' + s.t; out.x1 = Math.max(out.x1, s.x1); out.y1 = s.y1; out.conf = Math.min(out.conf, s.conf); last = s; } });
    out.t = out.t.replace(/\s+/g, ' ').trim();
    return out;
  }
  function valueAt(segs, lab, W) { return valueUnder(segs, lab, W) || valueRight(segs, lab, W); }

  // A value that cannot be what the label asks for is rejected (never repaired)
  function implausible(k, v) {
    var t = String(v).trim();
    if (k === 'HS' && !/^\d{4}[.\s]?\d{2}([.\s]?\d{2,4})*$/.test(t)) return 'commodity code (digits only)';
    if (k === 'GW' && !/^\d{1,3}(,\d{3})*(\.\d+)?$|^\d+(\.\d+)?$/.test(t)) return 'weight in kg';
    if (k === 'PK' && !/^\d[\d,]*(\s+[A-Za-z][A-Za-z ]*)?$/.test(t)) return 'package count';
    if (k === 'VA' && !/^[A-Z]{3}\s?\d{1,3}(,\d{3})*(\.\d{2})?$/.test(t)) return 'currency code and amount';
    if (k === 'IN' && !/^[A-Za-z0-9][A-Za-z0-9\/\-. ]{2,30}$/.test(t)) return 'invoice number';
    if (k === 'IN' && /\s{1}\S+\s\S+/.test(t)) return 'invoice number';
    if (k === 'CN' && !/^[A-Z]{3,4}[\s-]?\d[\d\s-]{4,14}$|^[—–-]/.test(t) && !/^[A-Z]{3}-\d{2}-\d{5,7}$/.test(t)) return 'container or air waybill number';
    if (k === 'DN' && !/^[A-Z0-9][A-Z0-9\-\/ ]{4,30}$/.test(t)) return 'declaration number';
    if ((k === 'SH' || k === 'CO' || k === 'GD' || k === 'OR') && (t.length < 2 || /\s\|\s|\s{3,}/.test(t))) return 'single printed entry';
    return '';
  }

  // ---------- document type, shipment id, mode ----------
  function detectDoc(text, filename) {
    var t = String(text).toUpperCase(), f = String(filename || '').toUpperCase();
    // the document's title is printed near the top: the earliest title phrase wins
    // (a packing list also carries the words "Air waybill no." further down)
    var T = [['BL', /BILL OF LADING/], ['AWB', /AIR WAYBILL/], ['INV', /COMMERCIAL INVOICE/], ['PL', /PACKING LIST/], ['COO', /CERTIFICATE OF ORIGIN/], ['DEC', /IMPORT DECLARATION/]];
    var best = '', at = 1e9;
    T.forEach(function (p) { var m = t.search(p[1]); if (m >= 0 && m < at) { at = m; best = p[0]; } });
    if (best) return best;
    var m = f.match(/(?:^|[_\-\s])(BL|AWB|INV|PL|COO|DEC)(?:[_\-\s.]|$)/);
    return m ? m[1] : '';
  }
  function detectShipment(text, filename) {
    var m = String(text).match(/shipment\s+(S\s?[O0-9]{2})\b/i) || String(filename || '').match(/(?:^|[^A-Za-z0-9])(S\d{2})(?=[_\-\s.]|$)/i);
    return m ? m[1].toUpperCase().replace(/\s/g, '').replace(/^S(.)(.)$/, function (_, a, b) { return 'S' + a.replace('O', '0') + b.replace('O', '0'); }) : '';
  }

  // ---------- read one page ----------
  // page = {doc, mode:'SEA'|'AIR', source:'text'|'ocr', words, img:{w,h,gray}}
  // returns {rows:[{field, value, status, note}], info:{...}, segs}
  function readPage(page) {
    var segs = segments(page.words);
    var rows = readRows(page, segs);
    if (page.words2) {
      var rows2 = readRows(page, segments(page.words2));
      rows = rows.map(function (a, i) { return mergeRows(a, rows2[i]); });
    }
    return { rows: rows, info: readInfo(page, segs), segs: segs, text: segs.map(function (s) { return s.t; }).join('\n') };
  }
  var RANK = { MEDIUM: 3, LOW: 2 };
  function squash(v) { return String(v).replace(/\s+/g, ''); }
  // Two OCR passes over the same image (plain, and with table rules removed). They must not contradict each other.
  function mergeRows(a, b) {
    var okA = RANK[a.status], okB = RANK[b.status];
    if (okA && okB) {
      if (a.value === b.value) return RANK[a.status] >= RANK[b.status] ? a : b;
      if (squash(a.value) === squash(b.value)) { var best = a.value.length >= b.value.length ? a : b; return best; }
      // one pass stopped early (a whole-word prefix of the other): use the complete reading
      var la = a.value + ' ', lb = b.value + ' ';
      if (lb.indexOf(la) === 0) return b; if (la.indexOf(lb) === 0) return a;
      return { field: a.field, box: a.box, vbox: a.vbox || b.vbox, key: a.key || b.key, firstValues: [a.value, b.value], value: 'CANNOT DETERMINE', status: 'CANNOT DETERMINE', note: a.note.split(';')[0] + ': two OCR passes read different values ("' + a.value + '" / "' + b.value + '"); no value offered (GR-C4 3.3)' };
    }
    if (okA) return a; if (okB) return b;
    if (a.value === 'NOT STATED' && b.value !== 'NOT STATED' && !/not found/.test(b.note)) return b;
    if (/not found/.test(a.note) && !/not found/.test(b.note) && (b.value !== 'NOT STATED' || b.emptyChecked)) return b;
    return a;
  }
  function readRows(page, segs) {
    var doc = page.doc, mode = page.mode, W = page.img ? page.img.w : 1200;
    var keys = CARRIES[(doc === 'BL' || doc === 'AWB') ? 'T' : doc] || [];
    var rows = [];
    keys.forEach(function (k) {
      var res = k === 'CN' ? (doc === 'BL' || doc === 'AWB' ? CN_LABELS[doc] : CN_LABELS[doc + '_' + mode] || []) : LABELS[k];
      var alt = k === 'CN' ? (doc === 'BL' || doc === 'AWB' ? CN_ALT[doc] : CN_ALT[doc + '_' + mode] || []) : LABELS_ALT[k];
      var labs = findLabel(segs, res, alt);
      var row = { field: F[k], value: '', status: '', note: '' };
      var src = page.source === 'text' ? 'PDF text layer' : 'image text recognition (OCR)';
      if (!labs.length) {
        row.value = 'CANNOT DETERMINE'; row.status = 'CANNOT DETERMINE';
        row.note = 'Label for this field not found on the ' + DOC_LABEL[doc] + ' by ' + src + (page.source === 'text' ? '' : ' (the label itself may be blurred or printed under another name)') + '; no value offered (GR-C4 3.3). Paste a reading if the page shows it.';
        rows.push(row); return;
      }
      var lab = labs[0], v = valueAt(segs, lab, W);
      var where = '"' + lab.t + '" box of the ' + DOC_LABEL[doc];
      var split = '';
      // a party cell beside its label holds name and address together: the name is printed first, up to the first comma
      if (v && v.beside && (k === 'SH' || k === 'CO') && v.t.indexOf(',') > 0) { split = v.t.slice(v.t.indexOf(',') + 1).trim(); v = Object.assign({}, v, { t: v.t.slice(0, v.t.indexOf(',')).trim() }); }
      if (v && v.beside) where += ' (value printed beside the label' + (split ? '; address "' + split + '" left out' : '') + ')';
      row.box = { x0: lab.x0, y0: lab.y0, x1: Math.max(lab.x1, v ? v.x1 : lab.x0 + 0.3 * W), y1: v ? v.y1 : lab.y1 + 2.4 * lab.h };
      if (v) { row.vbox = { x0: v.x0, y0: v.y0, x1: v.x1, y1: v.y1, h: v.h || (v.y1 - v.y0), split: !!split }; row.key = k; }
      if (v) {
        var val = v.t;
        var bad = implausible(k, val);
        if (bad) {
          row.value = 'CANNOT DETERMINE'; row.status = 'CANNOT DETERMINE';
          row.note = where + ': the text found there ("' + val + '") does not look like a ' + bad + '; no value offered (GR-C4 3.3)';
          rows.push(row); return;
        }
        // OCR sometimes inserts a space inside a number ("17,400. 00"); close it up in number fields only
        if (page.source !== 'text' && (k === 'VA' || k === 'GW' || k === 'HS')) val = val.replace(/(\d)\s+([.,])\s*(\d)/g, '$1$2$3').replace(/(\d[.,])\s+(\d)/g, '$1$2');
        row.value = val;
        if (page.source === 'text') { row.status = 'HIGH'; row.note = where + '; read from the PDF text layer, printed text, clear'; }
        else if (v.conf >= 70) { row.status = 'MEDIUM'; row.note = where + '; OCR from an image (word score ' + Math.round(v.conf) + '/100), check against the page'; }
        else if (v.conf >= 50) { row.status = 'LOW'; row.note = where + '; OCR unsure (word score ' + Math.round(v.conf) + '/100), a second person must re-read the page (GR-C4 3.2)'; }
        else { row.value = 'CANNOT DETERMINE'; row.status = 'CANNOT DETERMINE'; row.note = where + '; OCR could not read it reliably (word score ' + Math.round(v.conf) + ' of 100); no value offered (GR-C4 3.3)'; }
        rows.push(row); return;
      }
      // nothing readable under the label: is the box empty, or is something printed there that cannot be read?
      var box = page.img ? inkIn(page.img, lab.x0, lab.y1 + 0.15 * lab.h, lab.x0 + Math.min(0.28 * W, Math.max(lab.x1 - lab.x0, 0.14 * W)), lab.y1 + 2.0 * lab.h) : null;
      if (box && (box.ink > 0.01 || box.mid > 0.25)) {
        row.value = 'CANNOT DETERMINE'; row.status = 'CANNOT DETERMINE';
        row.note = where + ': something is printed but no text could be read (blur, low contrast or image); no value offered (GR-C4 3.3)';
      } else if (box) {
        row.value = 'NOT STATED'; row.status = 'HIGH'; row.emptyChecked = !!box.cleaned || true;
        row.note = where + ' is empty: nothing printed' + (box.cleaned ? ' (the value cell below the table line was checked)' : '') + '. Source is silent.';
      } else {
        row.value = 'CANNOT DETERMINE'; row.status = 'CANNOT DETERMINE'; row.note = where + ': no value found and the page image could not be checked; no value offered (GR-C4 3.3)';
      }
      rows.push(row);
    });
    return rows;
  }
  function readInfo(page, segs) {
    var W = page.img ? page.img.w : 1200;
    var info = {};
    Object.keys(INFO).forEach(function (k) {
      var labs = findLabel(segs, INFO[k]); if (!labs.length) return;
      var v = valueAt(segs, labs[0], W); if (v) { info[k] = v.t; return; }
      // v1.6: an empty box is recorded as such (for the facts panel only)
      var lab = labs[0], bx = page.img ? inkIn(page.img, lab.x0, lab.y1 + 0.15 * lab.h, lab.x0 + Math.min(0.28 * W, Math.max(lab.x1 - lab.x0, 0.14 * W)), lab.y1 + 2.0 * lab.h) : null;
      if (bx && bx.ink <= 0.01 && bx.mid <= 0.25) info[k + 'Empty'] = true;
    });
    var fm = segs.map(function (s) { return s.t; }).join('\n').match(/teaching pack\s+([A-Za-z0-9][A-Za-z0-9\-]*)/i);
    if (fm) info.packName = fm[1];
    // second address line under shipper / consignee, for the parties panel
    ['SH', 'CO'].forEach(function (k) {
      var labs = findLabel(segs, LABELS[k], LABELS_ALT[k]); if (!labs.length) return;
      var v = valueUnder(segs, labs[0], W);
      if (!v) { var b = valueRight(segs, labs[0], W), c = b ? b.t.indexOf(',') : -1; if (c > 0) info[k === 'SH' ? 'shipperAddr' : 'consigneeAddr'] = b.t.slice(c + 1).trim(); return; }
      var a = segs.filter(function (s) { return s.y0 > v.y0 + 0.5 * v.h && s.y0 < v.y1 + 1.6 * v.h && Math.abs(s.x0 - v.x0) < 0.025 * W && !isLabel(s.t); })[0];
      if (a) info[k === 'SH' ? 'shipperAddr' : 'consigneeAddr'] = a.t;
    });
    var all = segs.map(function (s) { return s.t; }).join('\n');
    var car = all.match(/Carrier:\s*([^\n·]+?)(?:\s*\(fictional\))?\s*(?:\.|\n|$)/);
    if (car) info.carrier = car[1].trim();
    var prep = all.match(/Prepared by ([^,\n]+(?:,\s*[A-Z][^,\n]*W\.L\.L\.)?)/);
    if (prep) info.preparedBy = prep[1].trim();
    if (/licensed customs broker/i.test(all)) info.brokerMention = 'licensed customs broker (not named on the document)';
    var iss = all.match(/Issued by:\s*([^\n—]+)/); if (iss) info.issuedBy = iss[1].trim();
    return info;
  }

  return { F: F, CARRIES: CARRIES, DOC_LABEL: DOC_LABEL, toGray: toGray, binarize: binarize, prepForOcr: prepForOcr, inkIn: inkIn, pdfItemsToWords: pdfItemsToWords,
    ocrBlocksToWords: ocrBlocksToWords, segments: segments, implausible: implausible, squash: squash, valueAt: valueAt, readPage: readPage, detectDoc: detectDoc, detectShipment: detectShipment, isLabel: isLabel };
});
