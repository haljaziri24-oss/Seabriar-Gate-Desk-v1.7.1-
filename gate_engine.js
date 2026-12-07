/* C4-A Customs Document Gate — rule engine (GR-C4 V1.1, §3.2–§5).
   Pure functions, no network. Input = readings rows in the pack's template layout.
   The AI reads; this engine judges. Every result carries the clause that decided it. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GateEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FIELDS = [
    { name: 'Shipper (exporter)', short: 'Shipper', clause: '4.1', kind: 'name', on: ['T', 'INV', 'PL', 'COO', 'DEC'] },
    { name: 'Consignee (importer)', short: 'Consignee', clause: '4.1', kind: 'name', on: ['T', 'INV', 'PL', 'COO', 'DEC'] },
    { name: 'Invoice number', short: 'Invoice no.', clause: '4.2', kind: 'inv', on: ['INV', 'PL', 'COO', 'DEC'] },
    { name: 'Goods description', short: 'Goods', clause: '4.3', kind: 'desc', on: ['T', 'INV', 'PL', 'COO', 'DEC'] },
    { name: 'HS code (first six digits)', short: 'HS code', clause: '4.4', kind: 'hs', on: ['INV', 'DEC'] },
    { name: 'Number of packages', short: 'Packages', clause: '4.5', kind: 'pk', on: ['T', 'INV', 'PL', 'DEC'] },
    { name: 'Gross weight (kg)', short: 'Gross weight', clause: '4.6', kind: 'gw', on: ['T', 'INV', 'PL', 'DEC'] },
    { name: 'Invoice value and currency', short: 'Value', clause: '4.7', kind: 'val', on: ['INV', 'DEC'] },
    { name: 'Country of origin', short: 'Origin', clause: '4.8', kind: 'org', on: ['INV', 'COO', 'DEC'] },
    { name: 'Container no. (sea) / AWB no. (air)', short: 'Container / AWB', clause: '4.9', kind: 'cn', on: ['T', 'PL', 'DEC'] },
    { name: 'Declaration number', short: 'Declaration no.', clause: '4.10', kind: 'dn', on: ['DEC'] }
  ];
  var LEGAL = ['wll', 'co', 'company', 'ltd', 'limited', 'llc', 'fze', 'gmbh', 'pvt', 'srl', 'sl', 'sdn', 'bhd'];
  var DOC_NAMES = { BL: 'bill of lading', AWB: 'air waybill', INV: 'commercial invoice', PL: 'packing list', COO: 'certificate of origin', DEC: 'draft import declaration' };
  var PARTY = { BL: 'the carrier', AWB: 'the carrier', INV: 'the shipper', PL: 'the shipper', COO: 'the shipper (certificate issued by the chamber of commerce)', DEC: 'the desk (Seabriar import desk prepares the declaration)' };
  var CD = 'CANNOT DETERMINE';
  var STATUS = {
    MISSING: 'HOLD — MISSING DOCUMENT', NODEC: 'HOLD — NO DECLARATION NUMBER',
    CD: 'HOLD — CANNOT DETERMINE (UNREADABLE)', MISMATCH: 'HOLD — MISMATCH', PASS: 'GATE PASSED — READY FOR BROKER REVIEW'
  };

  function s(x) { return (x === undefined || x === null) ? '' : String(x).trim(); }
  function up(x) { return s(x).toUpperCase(); }

  // §4 normalisers. Each returns {ok, key, num?}
  var NORM = {
    name: function (v) {
      var t = s(v).replace(/\./g, '').replace(/[^A-Za-z0-9]+/g, ' ').toLowerCase().split(' ')
        .filter(function (w) { return w && LEGAL.indexOf(w) < 0; });
      return { ok: true, key: t.join(' ') };
    },
    desc: function (v) { return { ok: true, key: s(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() }; },
    inv: function (v) { return { ok: true, key: up(v).replace(/\s+/g, '') }; },
    hs: function (v) { var d = s(v).replace(/\D/g, ''); return d.length >= 6 ? { ok: true, key: d.slice(0, 6) } : { ok: false, why: 'fewer than six digits' }; },
    pk: function (v) { var m = s(v).replace(/,/g, '').match(/\d+/); return m ? { ok: true, key: String(parseInt(m[0], 10)) } : { ok: false, why: 'no whole number' }; },
    gw: function (v) { var t = s(v).replace(/[,\s]|kg/gi, ''); var n = Number(t); return (t !== '' && isFinite(n)) ? { ok: true, key: t, num: n } : { ok: false, why: 'not a number' }; },
    val: function (v) {
      var t = up(v), c = t.match(/[A-Z]{3}/), a = t.replace(/[A-Z,\s]/g, '').match(/\d+(\.\d+)?/);
      if (!c || !a) return { ok: false, why: 'currency code or amount missing' };
      return { ok: true, key: c[0] + ' ' + Math.round(Number(a[0]) * 100) };
    },
    org: function (v) { return { ok: true, key: s(v).toLowerCase().replace(/\s+/g, ' ') }; },
    cn: function (v) { return { ok: true, key: up(v).replace(/[\s-]/g, '') }; },
    dn: function (v) { return { ok: true, key: up(v) }; }
  };

  function parseCSV(text) {
    var rows = [], row = [], f = '', q = false, i, ch;
    text = String(text).replace(/^﻿/, '');
    for (i = 0; i < text.length; i++) {
      ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',' || ch === '\t') { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    rows = rows.filter(function (r) { return r.some(function (c) { return s(c) !== ''; }); });
    if (rows.length && /shipment/i.test(rows[0][0])) rows.shift();
    return rows.map(function (r) {
      return { shipment_id: up(r[0]), document: up(r[1]), field: s(r[2]), value: s(r[3]), status: up(r[4]), note: s(r[5]), read_by: s(r[6]),
        second_value: s(r[7]), second_status: up(r[8]), second_reader: s(r[9]) };
    });
  }

  // §3.2 / §3.3: the reading that the rules may use
  function effective(r) {
    var v = s(r.value), st = up(r.status);
    if (up(v) === CD || st === CD) return { state: 'CD', why: 'unreadable on the page (' + (r.note || 'no note') + ')', clause: '3.3' };
    if (v === '' || up(v) === 'NOT STATED') return { state: 'BLANK', why: 'nothing printed in the box (NOT STATED)', clause: '4.10' };
    if (st === 'LOW') {
      if (!r.second_value) return { state: 'CD', why: 'LOW reading not yet re-read by a second person', clause: '3.2' };
      if (s(r.second_value) === v) return { state: 'OK', value: v, status: 'MEDIUM', note: 're-read by ' + (r.second_reader || 'second member') };
      return { state: 'CD', why: 'LOW reading and the re-read gave a different value ("' + r.second_value + '")', clause: '3.2' };
    }
    if (['HIGH', 'MEDIUM'].indexOf(st) < 0) return { state: 'CD', why: 'no evidence status recorded', clause: '3.1' };
    return { state: 'OK', value: v, status: st, note: r.note };
  }

  function cdAction(d, fields) {
    return 'Obtain a legible copy of the ' + DOC_NAMES[d] + ' (' + d + ') from ' + PARTY[d] + ': ' + fields.join(', ') + ' could not be read. The gate offers no value (§3.3).';
  }

  function carriers(field, mode) {
    return field.on.map(function (d) { return d === 'T' ? (mode === 'AIR' ? 'AWB' : 'BL') : d; });
  }

  function runShipment(sid, info, readings, present) {
    var mode = info.mode, expected = info.documents_expected, out = { id: sid, mode: mode, ref: info.desk_job_ref, loaded_at: info.loaded_at, expected: expected, present: present, fields: [], reasons: [], fixes: [], belowHigh: [] };
    var missing = expected.filter(function (d) { return present.indexOf(d) < 0; });
    out.missing = missing;
    missing.forEach(function (d) {
      out.reasons.push({ code: 'MISSING', text: 'Required ' + d + ' (' + DOC_NAMES[d] + ') is not in the shipment folder', clause: '1.2' });
      out.fixes.push({ doc: d, party: PARTY[d], action: 'Obtain the ' + DOC_NAMES[d] + ' (' + d + ') from ' + PARTY[d] + '.' });
    });
    FIELDS.forEach(function (F) {
      var docs = carriers(F, mode).filter(function (d) { return expected.indexOf(d) >= 0 && present.indexOf(d) >= 0; });
      var res = { field: F.name, short: F.short, clause: F.clause, readings: [], result: '', detail: '' };
      docs.forEach(function (d) {
        var r = readings.filter(function (x) { return x.document === d && x.field === F.name; })[0];
        if (!r) { res.readings.push({ doc: d, raw: '', state: 'CD', why: 'no reading recorded for this document', clause: '3.1' }); return; }
        var e = effective(r), rr = { doc: d, raw: r.value, status: r.status, note: r.note, read_by: r.read_by, state: e.state, why: e.why, clause: e.clause, eff_status: e.status };
        if (e.state === 'OK') {
          var n = NORM[F.kind](e.value);
          if (!n.ok) { rr.state = 'CD'; rr.why = 'value as read cannot be compared: ' + n.why; rr.clause = F.clause; }
          else { rr.key = n.key; rr.num = n.num; }
          if (e.status !== 'HIGH') out.belowHigh.push(d + ' · ' + F.short + ': "' + r.value + '" ' + e.status + (e.note ? ' (' + e.note + ')' : ''));
        }
        if (e.state === 'BLANK' && F.kind !== 'dn') { rr.state = 'CD'; rr.why = 'required value is missing on the document (NOT STATED)'; rr.clause = '4.11'; }
        res.readings.push(rr);
      });
      var cds = res.readings.filter(function (x) { return x.state === 'CD'; });
      if (F.kind === 'dn') {
        var r0 = res.readings[0];
        if (!r0) { res.result = CD; res.detail = 'no DEC in the folder'; }
        else if (r0.state === 'BLANK') { res.result = 'BLANK'; res.detail = 'DEC declaration-number box is blank'; }
        else if (r0.state === 'CD') { res.result = CD; res.detail = 'DEC: ' + r0.why; }
        else { res.result = 'PRESENT'; res.detail = 'DEC: ' + r0.raw; out.decNumber = r0.raw; }
      } else if (!res.readings.length) {
        res.result = CD; res.detail = 'no document that carries this field is present';
      } else if (cds.length) {
        res.result = CD; res.detail = cds.map(function (x) { return x.doc + ': ' + x.why; }).join('; ');
      } else if (F.kind === 'gw') {
        var ref = res.readings.filter(function (x) { return x.doc === 'PL'; })[0];
        if (!ref) { res.result = CD; res.detail = 'packing list (the reference) not present'; }
        else {
          res.readings.forEach(function (x) { x.agrees = 100 * Math.abs(x.num - ref.num) <= ref.num; x.outlier = !x.agrees; });
          var off = res.readings.filter(function (x) { return !x.agrees; });
          res.result = off.length ? 'MISMATCH' : 'AGREE';
          res.detail = off.length ? off.map(function (x) { return x.doc + ' ' + x.raw + ' kg vs PL ' + ref.raw + ' kg (limit ±1 % = ' + (ref.num / 100) + ' kg, difference ' + Math.abs(x.num - ref.num) + ' kg)'; }).join('; ')
            : 'all within 1 % of PL ' + ref.raw + ' kg';
        }
      } else {
        var count = {}; res.readings.forEach(function (x) { count[x.key] = (count[x.key] || 0) + 1; });
        var max = Math.max.apply(null, Object.keys(count).map(function (k) { return count[k]; }));
        var tie = Object.keys(count).filter(function (k) { return count[k] === max; }).length > 1;
        res.readings.forEach(function (x) { x.outlier = Object.keys(count).length > 1 && (tie || count[x.key] < max); });
        if (Object.keys(count).length === 1) { res.result = 'AGREE'; res.detail = 'all ' + res.readings.length + ' documents agree'; }
        else { res.result = 'MISMATCH'; res.detail = res.readings.map(function (x) { return x.doc + ' "' + x.raw + '"'; }).join(' · '); }
      }
      out.fields.push(res);
    });
    var dec = out.fields[10];
    if (dec.result === 'BLANK') {
      out.reasons.push({ code: 'NODEC', text: 'Declaration number is blank on the DEC', clause: '4.10' });
      out.fixes.push({ doc: 'DEC', party: PARTY.DEC, action: 'Desk to complete the declaration number on the draft declaration (DEC) before the file goes to the broker.' });
    }
    out.fields.forEach(function (f) {
      if (f.result === CD) {
        out.reasons.push({ code: 'CD', text: f.short + ' CANNOT DETERMINE — ' + f.detail, clause: f.clause === '4.10' ? '4.10' : (f.clause === '4.6' ? '4.6, 4.11' : '3.3, 4.11') });
        f.readings.filter(function (x) { return x.state === 'CD'; }).forEach(function (x) {
          var ex = out.fixes.filter(function (z) { return z.cdDoc === x.doc; })[0];
          if (ex) { ex.fields.push(f.short); ex.action = cdAction(x.doc, ex.fields); return; }
          out.fixes.push({ doc: x.doc, cdDoc: x.doc, fields: [f.short], party: PARTY[x.doc], action: cdAction(x.doc, [f.short]) });
        });
      }
    });
    out.fields.forEach(function (f) {
      if (f.result === 'MISMATCH') {
        out.reasons.push({ code: 'MISMATCH', text: f.short + ' MISMATCH — ' + f.detail, clause: f.clause });
        f.readings.filter(function (x) { return x.outlier; }).forEach(function (x) {
          out.fixes.push({ doc: x.doc, party: PARTY[x.doc], action: 'Ask ' + PARTY[x.doc] + ' to correct or confirm the ' + DOC_NAMES[x.doc] + ' (' + x.doc + '): ' + f.short + ' reads "' + x.raw + '"' + (f.readings.every(function (z) { return z.outlier; }) ? ' — the documents disagree with each other; the desk confirms which one is right' : ' and disagrees with the other documents') + ' (§' + f.clause + ').' });
        });
      }
    });
    var order = ['MISSING', 'NODEC', 'CD', 'MISMATCH'];
    var first = order.filter(function (c) { return out.reasons.some(function (r) { return r.code === c; }); })[0];
    out.status = first ? STATUS[first] : STATUS.PASS;
    out.statusCode = first || 'PASS';
    out.agreeCount = out.fields.filter(function (f) { return f.result === 'AGREE'; }).length;
    // dedupe fixes
    var seen = {}; out.fixes = out.fixes.filter(function (f) { var k = f.action; if (seen[k]) return false; seen[k] = 1; return true; });
    return out;
  }

  function run(readings, index, presentMap) {
    var ids = Object.keys(index);
    return ids.map(function (sid) {
      var rs = readings.filter(function (r) { return r.shipment_id === sid; });
      var present = presentMap && presentMap[sid] ? presentMap[sid] : index[sid].documents_expected.filter(function (d) { return rs.some(function (r) { return r.document === d; }); });
      return runShipment(sid, index[sid], rs, present);
    });
  }

  function handoff(sh, preparedBy, checkedBy, date) {
    if (sh.statusCode !== 'PASS') return null;
    return [
      '# Broker hand-off note — ' + sh.id + ' (DRAFT — for the broker\'s review)', '',
      '**For the broker\'s review — the gate does not clear goods.**', '',
      '| Item | Entry |', '|---|---|',
      '| Shipment | ' + sh.id + ' (' + sh.mode + ', loaded at ' + sh.loaded_at + ') |',
      '| Desk job reference | ' + sh.ref + ' |',
      '| Documents checked (codes) | ' + sh.present.join(', ') + ' |',
      '| Gate status (GR-C4 §5) | ' + sh.status + ' |',
      '| Fields read and agreeing (count) | ' + sh.agreeCount + ' of 10 compared fields agree (§4.1–4.9); declaration number present (§4.10) |',
      '| Declaration number (as read) | ' + sh.decNumber + ' |',
      '| Readings below HIGH, and who re-read them | ' + (sh.belowHigh.length ? sh.belowHigh.join('; ') : 'None — every reading HIGH') + ' |',
      '| Points for the broker\'s attention (no legal judgement by the gate) | None raised by the gate. Classification, value and origin are for the broker to decide. |',
      '| Prepared by / date | ' + (preparedBy || '') + ' / ' + (date || '') + ' |',
      '| Checked by (second member) | ' + (checkedBy || '') + ' |', '',
      '*The gate checks agreement between documents. Classification, value, origin and filing are decided by the licensed broker and the customs authority.*', '',
      '*SYNTHETIC — for teaching. Every company, person, number and document is fictional.*'
    ].join('\n');
  }

  return { FIELDS: FIELDS, STATUS: STATUS, PARTY: PARTY, DOC_NAMES: DOC_NAMES, NORM: NORM, parseCSV: parseCSV, effective: effective, run: run, runShipment: runShipment, handoff: handoff };
});
