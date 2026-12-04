/*
 * parser.js: turns the OCR text of an "Employee Clock Out" slip into fields.
 *
 * ── HOW TO ADJUST ──────────────────────────────────────────────────────────
 * Everything slip-specific lives in SLIP_FIELDS below. If the printer layout
 * changes or OCR keeps misreading a label, add another regex to that field's
 * `labels` list. Labels are matched against each OCR line (case-insensitive);
 * the value is read from the text AFTER the label on the same line, or from
 * the next line if the label line has no value.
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
    { key: 'job', name: 'Job', type: 'text',
      labels: [/^\s*job\s*[:.]?/i] },
    { key: 'timeIn', name: 'Time in', type: 'time',
      labels: [new RegExp('t' + I + 'me\\s*' + I + 'n\\b\\s*[:.]?', 'i')] },
    { key: 'timeOut', name: 'Time out', type: 'time',
      labels: [new RegExp('t' + I + 'me\\s*' + O + 'ut\\s*[:.]?', 'i')] },
    { key: 'hoursShift', name: 'Hours this shift', type: 'hm',
      labels: [new RegExp('h' + O + 'urs?\\s*th' + I + 's\\s*sh' + I + 'ft\\s*[:.]?', 'i'), /shift\s*hours?\s*[:.]?/i] },
    { key: 'hoursWeek', name: 'Hours this week', type: 'hm',
      labels: [new RegExp('h' + O + 'urs?\\s*th' + I + 's\\s*week\\s*[:.]?', 'i')] },
    { key: 'sales', name: 'Sales', type: 'money',
      labels: [/\bsa[l1i|]es\s*[:.]?/i] },
    { key: 'tipShare', name: 'Tipshare', type: 'money',
      labels: [new RegExp('t' + I + 'p\\s*-?\\s*shar[ec]\\s*[:.]?', 'i')] },
    { key: 'carryOver', name: 'Carry Over Tips', type: 'money',
      labels: [new RegExp('carr?y\\s*' + O + 'ver(\\s*t' + I + 'ps?)?\\s*[:.]?', 'i')] },
    { key: 'declaredTips', name: 'Declared Tips', type: 'money',
      labels: [new RegExp('dec' + I + 'ared(\\s*t' + I + 'ps?)?\\s*[:.]?', 'i')] },
    { key: 'chargeTips', name: 'Charge Tips', type: 'money',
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
    const t = s.replace(/^[\s:.\-]+/, '').replace(/\s+/g, ' ').trim();
    return t || null;
  }

  function readDate(text) {
    const m = text.match(/\b([0-9]{1,2})\s*[\/\-.]\s*([0-9]{1,2})\s*[\/\-.]\s*((?:20)?[0-9]{2})\b/);
    if (!m) return null;
    let [mo, d, y] = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    if (y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  const READERS = { money: readMoney, hm: readHM, time: readTime, text: readText };

  function lineHasAnyLabel(line) {
    return SLIP_FIELDS.some(f => f.labels.some(re => re.test(line)));
  }

  /**
   * parseSlip(text) -> { fields: {key: value|null}, found: {key: 'same line'|'next line'|'computed'},
   *                      lines: [...], missing: [keys] }
   */
  function parseSlip(text) {
    const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const fields = {};
    const found = {};

    for (const f of SLIP_FIELDS) {
      fields[f.key] = null;
      const read = READERS[f.type];
      outer:
      for (let i = 0; i < lines.length; i++) {
        for (const re of f.labels) {
          const m = lines[i].match(re);
          if (!m) continue;
          const after = lines[i].slice(m.index + m[0].length);
          let v = read(after);
          if (v !== null && v !== undefined) { fields[f.key] = v; found[f.key] = 'same line'; break outer; }
          const next = lines[i + 1];
          if (next && !lineHasAnyLabel(next)) {
            v = read(next);
            if (v !== null && v !== undefined) { fields[f.key] = v; found[f.key] = 'next line'; break outer; }
          }
        }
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

  const api = { SLIP_FIELDS, parseSlip, readMoney, readHM, readTime, readDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SlipParser = api;
})(typeof self !== 'undefined' ? self : this);
