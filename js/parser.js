/*
 * parser.js: turns the OCR text of an "Employee Clock Out" slip into fields.
 *
 * ── HOW TO ADJUST ──────────────────────────────────────────────────────────
 * Everything slip-specific lives in SLIP_FIELDS below. Each line of OCR text is
 * matched to a field in two ways:
 *   1. `labels`: regexes (case-insensitive), tried first;
 *   2. `names`: plain label text, matched fuzzily, so OCR mistakes of a letter
 *      or two ("ripshare", "Declareq Tips", "Carry Ovef") still count.
 * If the printer layout changes, add a name or regex to the field. The value is
 * read from the text AFTER the label on the same line, or from the next line if
 * the label line has no value, or (if the OCR put all labels first and all
 * amounts after) by pairing label-only lines with amount-only lines in order.
 *
 * Value types:
 *   money  "$1,397.90"  -> 1397.9
 *   hm     "08:19"      -> 8.3167 hours (hours:minutes, NOT decimal)
 *   time   "11:29 AM"   -> "11:29"   (24h string)
 *   text   "TP Server"  -> "TP Server"
 *   date   "11/29/2026" -> "2026-11-29" (searched anywhere on the slip)
 *
 * The employee name on the slip is deliberately never read or stored.
 * ───────────────────────────────────────────────────────────────────────────
 */
(function (root) {
  'use strict';

  // OCR often confuses i/l/1/| and o/0; these character classes absorb that.
  const I = '[il1|!]';
  const O = '[o0]';

  const SLIP_FIELDS = [
    { key: 'job', names: ['job'], name: 'Job', type: 'text',
      labels: [/^\s*job\s*[:.]?/i] },
    { key: 'timeIn', names: ['time in'], name: 'Time in', type: 'time',
      labels: [new RegExp('t' + I + 'me\\s*' + I + 'n\\b\\s*[:.]?', 'i')] },
    { key: 'timeOut', names: ['time out'], name: 'Time out', type: 'time',
      labels: [new RegExp('t' + I + 'me\\s*' + O + 'ut\\s*[:.]?', 'i')] },
    { key: 'hoursShift', names: ['hours this shift', 'shift hours'], name: 'Hours this shift', type: 'hm',
      labels: [new RegExp('h' + O + 'urs?\\s*th' + I + 's\\s*sh' + I + 'ft\\s*[:.]?', 'i'), /shift\s*hours?\s*[:.]?/i] },
    { key: 'hoursWeek', names: ['hours this week'], name: 'Hours this week', type: 'hm',
      labels: [new RegExp('h' + O + 'urs?\\s*th' + I + 's\\s*week\\s*[:.]?', 'i')] },
    { key: 'sales', names: ['sales'], name: 'Sales', type: 'money',
      labels: [/\bsa[l1i|]es\s*[:.]?/i] },
    { key: 'tipShare', names: ['tipshare', 'tip share'], name: 'Tipshare', type: 'money',
      labels: [new RegExp('t' + I + 'p\\s*-?\\s*shar[ec]\\s*[:.]?', 'i')] },
    { key: 'carryOver', names: ['carry over tips', 'carry over'], name: 'Carry Over Tips', type: 'money',
      labels: [new RegExp('carr?y\\s*' + O + 'ver(\\s*t' + I + 'ps?)?\\s*[:.]?', 'i')] },
    { key: 'declaredTips', names: ['declared tips', 'declared'], name: 'Declared Tips', type: 'money',
      labels: [new RegExp('dec' + I + 'ared(\\s*t' + I + 'ps?)?\\s*[:.]?', 'i')] },
    { key: 'chargeTips', names: ['charge tips', 'card tips', 'credit tips'], name: 'Charge Tips', type: 'money',
      labels: [new RegExp('charge\\s*t' + I + 'ps?\\s*[:.]?', 'i'), new RegExp('(card|cred' + I + 't)\\s*t' + I + 'ps?\\s*[:.]?', 'i')] },
  ];

  // ── value readers ──────────────────────────────────────────────────────

  function cleanDigits(s) {
    return s.replace(/[oO]/g, '0').replace(/[lI|!]/g, '1').replace(/[sS]/g, '5').replace(/[bB]/g, '8');
  }

  function readMoney(s) {
    // drop a leading $ (or an S that OCR made of it) and look for d,ddd.dd
    const m = s.match(/(-)?\s*[$S5]?\s*([0-9oOlI|]{1,3}(?:[,\s][0-9oO]{3})*|[0-9oOlI|]+)\s*[.,]\s*([0-9oO]{2})(?![0-9])/);
    if (!m) {
      const whole = s.match(/[$]\s*([0-9]+)(?![0-9.,])/);
      return whole ? parseFloat(whole[1]) : null;
    }
    const intPart = cleanDigits(m[2]).replace(/[,\s]/g, '');
    if (!/^\d+$/.test(intPart)) return null;
    const v = parseFloat(intPart + '.' + cleanDigits(m[3]));
    return m[1] ? -v : v;
  }

  function readHM(s) {
    const m = s.match(/([0-9oO]{1,3})\s*[:;.]\s*([0-9oO]{2})(?![0-9])/);
    if (!m) return null;
    const h = parseInt(cleanDigits(m[1]), 10);
    const min = parseInt(cleanDigits(m[2]), 10);
    if (!(min < 60)) return null;
    return h + min / 60;
  }

  function readTime(s) {
    const m = s.match(/([0-9oO]{1,2})\s*[:;.]\s*([0-9oO]{2})\s*([AaPp])\.?\s*[Mm]?/);
    if (!m) {
      const m24 = s.match(/([0-9]{1,2})\s*:\s*([0-9]{2})/);
      if (!m24) return null;
      return m24[1].padStart(2, '0') + ':' + m24[2];
    }
    let h = parseInt(cleanDigits(m[1]), 10);
    const min = cleanDigits(m[2]);
    const pm = /p/i.test(m[3]);
    if (h > 12 || parseInt(min, 10) > 59) return null;
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
    return String(h).padStart(2, '0') + ':' + min;
  }

  function readText(s) {
    const t = s.replace(/^[\s:.\-]+/, '').replace(/[\s.,:;'"`|_\-]+$/, '').replace(/\s+/g, ' ').trim()
      .replace(/\b[a-z]/g, ch => ch.toUpperCase()); // "TP server" -> "TP Server"
    return t || null;
  }

  function readDate(text) {
    const m = text.match(/\b([0-9]{1,2})\s*[\/\-.]\s*([0-9]{1,2})\s*[\/\-. ]\s*(20[0-9]{2})/) ||
              text.match(/\b([0-9]{1,2})\s*[\/\-.]\s*([0-9]{1,2})\s*[\/\-.]\s*([0-9]{2})\b/);
    if (!m) return null;
    let [mo, d, y] = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    if (y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  const READERS = { money: readMoney, hm: readHM, time: readTime, text: readText };

  // ── fuzzy label matching ─────────────────────────────────────────────

  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return d[a.length][b.length];
  }

  const squash = t => t.toLowerCase().replace(/[^a-z]/g, '');

  /** Split "Tipshare:   $58.33" into the label part and the rest. */
  function splitLabel(line) {
    const colon = line.indexOf(':');
    const firstVal = line.search(/[$0-9]/);
    let cut;
    if (colon >= 0 && (firstVal < 0 || colon < firstVal)) cut = colon + 1;
    else cut = firstVal >= 0 ? firstVal : line.length;
    return { label: line.slice(0, cut), rest: line.slice(cut) };
  }

  /** Which field (if any) does this line carry, and what text follows the label? */
  function classify(line) {
    for (const f of SLIP_FIELDS) {
      for (const re of f.labels) {
        const m = line.match(re);
        if (m) return { field: f, rest: line.slice(m.index + m[0].length) };
      }
    }
    const { label, rest } = splitLabel(line);
    const got = squash(label);
    if (got.length < 3) return null;
    let best = null, bestD = Infinity, tie = false;
    for (const f of SLIP_FIELDS) {
      for (const n of f.names) {
        const want = squash(n);
        const allowed = Math.max(1, Math.round(want.length * 0.2));
        const dist = editDistance(got, want);
        if (dist <= allowed) {
          if (dist < bestD) { best = f; bestD = dist; tie = false; }
          else if (dist === bestD && best !== f) tie = true;
        }
      }
    }
    return best && !tie ? { field: best, rest } : null;
  }

  const isValueOnly = line => /^[\s$S5]*[-0-9oO,.\s]+$/.test(line) && READERS.money(line) !== null;

  /**
   * parseSlip(text) -> { fields: {key: value|null}, found: {key: 'same line'|'next line'|'paired'|'computed'},
   *                      lines: [...], missing: [keys] }
   */
  function parseSlip(text) {
    const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const info = lines.map(classify);
    const fields = {};
    const found = {};
    for (const f of SLIP_FIELDS) fields[f.key] = null;

    const pending = []; // label lines with no value on the same line
    info.forEach((c, i) => {
      if (!c || fields[c.field.key] !== null || pending.some(p => p.key === c.field.key)) return;
      const v = READERS[c.field.type](c.rest);
      if (v !== null && v !== undefined) { fields[c.field.key] = v; found[c.field.key] = 'same line'; }
      else pending.push({ key: c.field.key, type: c.field.type, i });
    });

    // Column layout: 2+ label-only lines in a row, then the amounts in the same order.
    const run = [];
    for (const p of pending) {
      if (p.type === 'money' && (!run.length || p.i === run[run.length - 1].i + 1)) run.push(p);
      else if (run.length < 2) { run.length = 0; if (p.type === 'money') run.push(p); }
    }
    if (run.length >= 2) {
      const vals = [];
      for (let i = run[run.length - 1].i + 1; i < lines.length && vals.length < run.length; i++) {
        if (!info[i] && isValueOnly(lines[i])) { vals.push(READERS.money(lines[i])); info[i] = { used: true }; }
        else if (info[i]) break;
      }
      if (vals.length === run.length) run.forEach((p, k) => { fields[p.key] = vals[k]; found[p.key] = 'paired'; });
    }

    // Otherwise the value may be alone on the next line.
    for (const p of pending) {
      if (fields[p.key] !== null) continue;
      const next = lines[p.i + 1];
      if (next && !info[p.i + 1]) {
        const v = READERS[p.type](next);
        if (v !== null && v !== undefined) { fields[p.key] = v; found[p.key] = 'next line'; info[p.i + 1] = { used: true }; }
      }
    }

    fields.date = readDate(lines.join('\n'));
    if (fields.date) found.date = 'same line';

    // Fill exactly one missing tip number from the other two (slip math: charge - share = declared).
    const r2 = n => Math.round(n * 100) / 100;
    const { chargeTips: c, tipShare: s, declaredTips: d } = fields;
    if (c !== null && s !== null && d === null) { fields.declaredTips = r2(c - s); found.declaredTips = 'computed'; }
    else if (c !== null && s === null && d !== null) { fields.tipShare = r2(c - d); found.tipShare = 'computed'; }
    else if (c === null && s !== null && d !== null) { fields.chargeTips = r2(d + s); found.chargeTips = 'computed'; }

    const missing = SLIP_FIELDS.map(f => f.key).concat('date').filter(k => fields[k] === null);
    return { fields, found, lines, missing };
  }

  /** Combine two parses: keep the first's values, fill its gaps from the second. */
  function mergeParses(a, b) {
    const fields = Object.assign({}, a.fields), found = Object.assign({}, a.found);
    for (const k of Object.keys(fields)) {
      if ((fields[k] === null || found[k] === 'computed') && b.fields[k] !== null && b.found[k] !== 'computed') {
        fields[k] = b.fields[k]; found[k] = b.found[k];
      }
    }
    // re-check the tip triangle after merging
    const r2 = n => Math.round(n * 100) / 100;
    if (fields.chargeTips !== null && fields.tipShare !== null && fields.declaredTips === null) { fields.declaredTips = r2(fields.chargeTips - fields.tipShare); found.declaredTips = 'computed'; }
    const missing = Object.keys(fields).filter(k => fields[k] === null);
    return { fields, found, lines: a.lines.concat(['— second read —'], b.lines), missing };
  }

  const api = { SLIP_FIELDS, parseSlip, mergeParses, readMoney, readHM, readTime, readDate, editDistance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SlipParser = api;
})(typeof self !== 'undefined' ? self : this);
