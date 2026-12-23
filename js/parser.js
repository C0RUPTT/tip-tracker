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
 *   banquet  true if the slip is for a banquet account ("Banquet 1" where a name would be)
 *
 * Double shifts: when you work lunch AND dinner, the checkout sheet prints a
 * block for each shift (Job, Time in, Time out, Hours, tips...). parseShifts()
 * splits the sheet wherever a field starts over and returns one parse per
 * shift. A block that is only the sum of the others (a "total") is dropped,
 * so nothing is counted twice.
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
    if (h > 12 || h < 1 || parseInt(min, 10) > 59) return null; // 12-hour clock: 1-12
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
    // a banquet/party checkout is printed for a "Banquet 1" account instead of a person
    fields.banquet = lines.some(l => /\bb[a4]nq[uv]?[eo]t\b/i.test(l));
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
    fields.banquet = !!(a.fields.banquet || b.fields.banquet);
    let dateAlt = a.dateAlt || null;
    if (a.fields.date && b.fields.date && a.fields.date !== b.fields.date) { dateAlt = b.fields.date; found.date = 'check'; }
    for (const k of Object.keys(fields)) {
      if ((fields[k] === null || found[k] === 'computed') && b.fields[k] !== null && b.found[k] !== 'computed') {
        fields[k] = b.fields[k]; found[k] = b.found[k];
      }
    }
    // re-check the tip triangle after merging
    const r2 = n => Math.round(n * 100) / 100;
    if (fields.chargeTips !== null && fields.tipShare !== null && fields.declaredTips === null) { fields.declaredTips = r2(fields.chargeTips - fields.tipShare); found.declaredTips = 'computed'; }
    const missing = Object.keys(fields).filter(k => fields[k] === null);
    return { fields, found, lines: a.lines.concat(['— second read —'], b.lines), missing, raw: a.raw, header: a.header, dateAlt };
  }

  // ── several shifts on one sheet (lunch + dinner) ───────────────────────

  const SHIFT_KEYS = ['timeIn', 'timeOut', 'hoursShift', 'tipShare', 'declaredTips', 'chargeTips'];
  const keyCount = p => SHIFT_KEYS.filter(k => p.fields[k] !== null && p.found[k] !== 'computed').length;

  /** Split the sheet's lines into blocks: a new block starts where a field shows up a second time. */
  function splitBlocks(lines) {
    const starts = [0];
    let seen = new Set(), lastField = -1;
    lines.forEach((line, i) => {
      const c = classify(line);
      if (!c) return;
      const k = c.field.key;
      if (seen.has(k)) {
        // the new block begins after the previous block's last field (and its values),
        // so a header like "Employee Clock Out" or "DINNER" goes with the shift it names
        let s = i;
        while (s - 1 > lastField && !isValueOnly(lines[s - 1])) s--;
        if (s > starts[starts.length - 1]) starts.push(s);
        seen = new Set();
      }
      seen.add(k); lastField = i;
    });
    return starts.map((s, j) => lines.slice(s, starts[j + 1]));
  }

  const near = (a, b, eps) => a !== null && b !== null && Math.abs(a - b) <= eps;
  const sum = (ps, k) => ps.reduce((t, p) => (t === null || p.fields[k] === null ? null : t + p.fields[k]), 0);

  /** Is this block just the total of the others (same hours and tips added up)? */
  function isTotal(p, others) {
    if (others.length < 2 || p.fields.timeIn !== null || p.fields.hoursShift === null) return false;
    if (!near(p.fields.hoursShift, sum(others, 'hoursShift'), 2 / 60)) return false;
    const d = p.fields.declaredTips;
    return d === null || near(d, sum(others, 'declaredTips'), 0.02);
  }

  /**
   * parseShifts(text) -> [parse, parse, ...], one per shift on the sheet (always at least one).
   * A plain one-shift slip gives exactly what parseSlip gives.
   */
  function parseShifts(text) {
    const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const blocks = splitBlocks(lines);
    const header = headerTime(lines);
    if (blocks.length < 2) { const p = parseSlip(text); p.header = header; fixTimes(p); return [p]; }
    // a scrap with fewer than 2 shift numbers (an OCR misread) is not a shift: join it to its neighbour
    let groups = blocks.slice();
    for (let changed = true; changed && groups.length > 1;) {
      changed = false;
      for (let i = 0; i < groups.length; i++) {
        if (keyCount(parseSlip(groups[i].join('\n'))) >= 2) continue;
        const j = i > 0 ? i - 1 : 1;
        const [a, b] = j < i ? [j, i] : [i, j];
        groups.splice(a, 2, groups[a].concat(groups[b]));
        changed = true; break;
      }
    }
    let parses = groups.map(g => parseSlip(g.join('\n')));
    if (parses.length > 2) parses = parses.filter((p, i) => !isTotal(p, parses.filter((_, j) => j !== i)));
    // the date is usually printed once at the top: share it with every shift
    const date = readDate(lines.join('\n'));
    for (const p of parses) {
      if (!p.fields.date && date) { p.fields.date = date; p.found.date = 'same line'; p.missing = p.missing.filter(k => k !== 'date'); }
    }
    // the time printed at the top is when the sheet was printed: the last shift's time out
    parses[parses.length - 1].header = header;
    parses.forEach(p => fixTimes(p));
    return parses;
  }

  // ── times that add up: time out - time in = Hours this shift ──────────

  /** The clock-out time printed at the top of the slip (next to the date or the name). */
  function headerTime(lines) {
    for (const l of lines) {
      if (classify(l)) break;
      const m = l.match(/\b[0-9oO]{1,2}\s*[:;.]\s*[0-9oO]{2}\s*[AaPp]/);
      if (m) { const t = readTime(m[0]); if (t) return t; }
    }
    return null;
  }

  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const toTime = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const length = (a, b) => ((toMin(b) - toMin(a)) % 1440 + 1440) % 1440 || 1440;

  /**
   * OCR misreads a digit now and then (8:48 as 3:48). Time in, time out, Hours this shift and the
   * time printed at the top must agree, so: keep the reads that add up; otherwise go with the time
   * read twice (by both passes, or as both time out and the printed time); otherwise work a
   * missing one out from the other two. alts = the same shift from another read of the photo.
   */
  function fixTimes(p, alts) {
    const rawOf = q => q.raw || { timeIn: q.fields.timeIn, timeOut: q.fields.timeOut, hours: q.fields.hoursShift, header: q.header || null };
    p.raw = rawOf(p);
    const all = [p.raw].concat((alts || []).map(rawOf));
    const ins = all.map(r => r.timeIn).filter(Boolean);
    const outs = all.map(r => r.timeOut).concat(all.map(r => r.header)).filter(Boolean);
    const hrs = all.map(r => r.hours).filter(h => h !== null && h !== undefined && h > 0 && h <= 24);
    const set = (k, v, how) => { if (p.fields[k] !== v) { p.fields[k] = v; p.found[k] = how; } };
    const done = () => { p.missing = p.missing.filter(k => p.fields[k] === null || p.fields[k] === undefined); };
    if (!hrs.length) {
      if (p.fields.timeIn && p.fields.timeOut) { set('hoursShift', length(p.fields.timeIn, p.fields.timeOut) / 60, 'computed'); }
      return done();
    }
    for (const h of hrs) for (const a of ins) for (const b of outs) {
      if (Math.abs(length(a, b) - h * 60) <= 1) {
        set('timeIn', a, a === p.raw.timeIn ? p.found.timeIn : 'computed');
        set('timeOut', b, b === p.raw.timeOut ? p.found.timeOut : 'computed');
        set('hoursShift', h, p.found.hoursShift); return done();
      }
    }
    // Nothing adds up. "Hours this week" includes this shift, so hours above it are a misread
    // ("03:40" as 13:40): use time in and out if they fit, or else drop the stray leading 1.
    // Times that differ from the hours by exactly 10 hours point to the same misread digit.
    const week = p.fields.hoursWeek ? p.fields.hoursWeek * 60 : null;
    const fits = m => week === null || m <= week + 1;
    let h = hrs[0] * 60;
    for (const a of ins) for (const b of outs) {
      const len = length(a, b);
      if (fits(len) && (!fits(h) || Math.abs(Math.abs(len - h) - 600) <= 1)) {
        set('timeIn', a, a === p.raw.timeIn ? p.found.timeIn : 'computed');
        set('timeOut', b, b === p.raw.timeOut ? p.found.timeOut : 'computed');
        set('hoursShift', len / 60, 'computed'); return done();
      }
    }
    if (!fits(h)) {
      const ok = hrs.find(x => fits(x * 60));
      if (ok) { h = ok * 60; set('hoursShift', ok, 'computed'); }
      else if (h > 600 && fits(h - 600)) { h -= 600; set('hoursShift', h / 60, 'computed'); }
      else p.found.hoursShift = p.found.hoursWeek = 'check';
    }
    const twice = arr => arr.find(v => arr.filter(x => x === v).length >= 2);
    const out2 = twice(outs), in2 = twice(ins);
    if (out2) { set('timeOut', out2, out2 === p.raw.timeOut ? p.found.timeOut : 'computed'); set('timeIn', toTime(toMin(out2) - h), 'computed'); }
    else if (in2) { set('timeIn', in2, p.found.timeIn); set('timeOut', toTime(toMin(in2) + h), 'computed'); }
    else if (p.raw.timeIn) {
      if (!p.raw.timeOut) set('timeOut', toTime(toMin(p.raw.timeIn) + h), 'computed');
      else p.found.timeOut = p.found.timeIn = 'check'; // they don't add up and nothing says which is right
    } else {
      const b = p.raw.header || p.raw.timeOut;
      if (b) { set('timeOut', b, b === p.raw.timeOut ? p.found.timeOut : 'computed'); set('timeIn', toTime(toMin(b) - h), 'computed'); }
    }
    done();
  }

  /** Combine two reads of the same sheet, shift by shift. */
  function mergeShiftLists(a, b) {
    if (a.length === b.length) return a.map((p, i) => { const m = mergeParses(p, b[i]); fixTimes(m, [b[i]]); return m; });
    return b.length > a.length ? b : a; // the read that found more shifts wins
  }

  const api = { SLIP_FIELDS, parseSlip, parseShifts, mergeParses, mergeShiftLists, readMoney, readHM, readTime, readDate, editDistance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SlipParser = api;
})(typeof self !== 'undefined' ? self : this);
