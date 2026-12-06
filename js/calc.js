/*
 * calc.js: all the pay math in one place (pure functions, no DOM).
 *
 * The rule, matching the "Employee Clock Out" slip:
 *   Declared Tips   = Charge Tips - Tipshare        (the slip already did this)
 *   Take-home tips  = Declared Tips + Cash tips + Tip in   (tip share is NOT subtracted again)
 *   Paid hours      = hours - unpaid break
 *   Wages           = regular hours x wage + overtime hours x wage x 1.5
 *                     Overtime (Oregon restaurants) = hours past 40 in the workweek, so usually
 *                     only part of a shift. See overtimeFor(). Shifts saved before v1.4 may carry a
 *                     whole-shift payMultiplier instead; that still applies to the regular hours.
 *   Total pay       = wages + take-home tips
 *   Effective $/hr  = total pay / hours
 *
 * Paycheck deductions (optional, from the user's own paystubs):
 *   Deduction rate  = total deductions / gross pay   (summed over every paystub entered)
 *   Deductions      = rate x (wages + Declared Tips + Tip in)  (what payroll sees and withholds on);
 *                     zero for a job that isn't paid through payroll (e.g. babysitting)
 *   You keep        = total pay - deductions          (cash tips not on the slip are kept in full)
 *
 * Carry Over Tips is stored but never added or subtracted: its meaning is not
 * known yet (it was $0.00 on the only real slip), so a nonzero value is flagged.
 */
(function (root) {
  'use strict';

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  /** "8:19" -> 8.3167, "8.5" -> 8.5, "8h 19m" -> 8.3167. Returns null if unreadable. */
  function parseHours(input) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'number') return Number.isFinite(input) ? input : null;
    const s = String(input).trim().toLowerCase();
    if (!s) return null;
    let m = s.match(/^(\d{1,3})\s*[:;]\s*(\d{1,2})$/);
    if (m) {
      const mins = parseInt(m[2], 10);
      if (mins >= 60) return null;
      return parseInt(m[1], 10) + mins / 60;
    }
    m = s.match(/^(\d{1,3})\s*h(?:ours?|rs?)?\s*(?:(\d{1,2})\s*m(?:in(?:ute)?s?)?)?$/);
    if (m) return parseInt(m[1], 10) + (m[2] ? parseInt(m[2], 10) / 60 : 0);
    m = s.match(/^(\d{1,2})\s*m(?:in(?:ute)?s?)?$/);
    if (m) return parseInt(m[1], 10) / 60;
    m = s.match(/^\d*\.?\d+$/);
    if (m) return parseFloat(s);
    return null;
  }

  /** What someone typed on a number pad (no ":" key) -> with the colon put in.
   *  "819" -> "8:19", "2210" -> "22:10", "8" -> "8", "8.5" -> "8.5" (decimal hours kept). */
  function autoColonHours(text) {
    const s = String(text == null ? '' : text).trim();
    const digits = s.replace(/:/g, '');
    if (!/^\d+$/.test(digits)) return s; // has a "." or letters: leave it as typed
    const d = digits.replace(/^0+(?=\d{3})/, '').slice(0, 5);
    if (d.length <= 2) return d;
    return d.slice(0, -2) + ':' + d.slice(-2);
  }

  /** 22.1667 -> "22 hours 10 minutes" */
  function formatHoursSpoken(hours) {
    if (hours === null || hours === undefined || !Number.isFinite(hours)) return '';
    const total = Math.round(hours * 60);
    const h = Math.floor(total / 60), m = total % 60;
    const part = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    if (!h) return part(m, 'minute');
    return m ? part(h, 'hour') + ' ' + part(m, 'minute') : part(h, 'hour');
  }

  /** 8.3167 -> "8:19" */
  function formatHM(hours) {
    if (hours === null || hours === undefined || !Number.isFinite(hours)) return '';
    let total = Math.round(hours * 60);
    const h = Math.floor(total / 60);
    const m = total % 60;
    return h + ':' + String(m).padStart(2, '0');
  }

  /** 8.3167 -> "8h 19m" */
  function formatHoursLong(hours) {
    if (hours === null || hours === undefined || !Number.isFinite(hours)) return '';
    const total = Math.round(hours * 60);
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return m + 'm';
    return m ? h + 'h ' + m + 'm' : h + 'h';
  }

  function money(n, opts) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const whole = opts && opts.whole;
    const v = whole ? Math.round(n) : round2(n);
    const neg = v < 0;
    const s = Math.abs(v).toLocaleString('en-US', {
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    });
    return (neg ? '-$' : '$') + s;
  }

  function declaredFrom(chargeTips, tipShare) {
    const c = num(chargeTips);
    if (c === null) return null;
    return round2(c - (num(tipShare) || 0));
  }

  /**
   * Compare the slip's own numbers. Returns
   *   { status: 'ok' | 'mismatch' | 'incomplete', expected, declared, diff }
   */
  function checkDeclared(chargeTips, tipShare, declaredTips) {
    const expected = declaredFrom(chargeTips, tipShare);
    const d = num(declaredTips);
    if (expected === null || d === null) return { status: 'incomplete', expected, declared: d, diff: null };
    const diff = round2(d - expected);
    return { status: Math.abs(diff) <= 0.01 ? 'ok' : 'mismatch', expected, declared: d, diff };
  }

  const OT_WEEK_HOURS = 40, OT_RATE = 1.5;

  /** Hours that are paid: hours on the slip minus any unpaid break. */
  function paidHours(shift) {
    const raw = num(shift.hours) || 0;
    const brk = Math.max(0, num(shift.breakMinutes) || 0) / 60;
    return Math.max(0, raw - brk);
  }

  /**
   * How many of this shift's hours are overtime (past 40 in the workweek).
   * 1. The slip's "Hours this week" (includes this shift) is the restaurant's own count: use it.
   * 2. Otherwise add up this job's logged shifts earlier in the same workweek.
   * startDay: 0 = Sunday ... 1 = Monday (default) ... 6 = Saturday.
   * Returns { otHours, before, weekHours, from: 'slip' | 'log', weekFrom }.
   */
  function overtimeFor(shift, allShifts, startDay) {
    const paid = paidHours(shift);
    const raw = num(shift.hours) || 0;
    const slipWeek = num(shift.hoursWeek);
    const weekFrom = weekStart(shift.date, startDay);
    let before, from;
    if (slipWeek !== null && raw && slipWeek >= raw - 0.02 && slipWeek <= 100) {
      before = slipWeek - raw; from = 'slip';
    } else {
      before = 0; from = 'log';
      for (const o of allShifts || []) {
        if (o.id === shift.id || o.jobId !== shift.jobId || weekStart(o.date, startDay) !== weekFrom) continue;
        const earlier = o.date < shift.date || (o.date === shift.date && o.timeIn && shift.timeIn && o.timeIn < shift.timeIn);
        if (earlier) before += paidHours(o);
      }
    }
    const ot = Math.min(paid, Math.max(0, before + paid - OT_WEEK_HOURS));
    return { otHours: Math.round(ot * 60) / 60, before: Math.round(before * 60) / 60, weekHours: before + paid, from, weekFrom };
  }

  /** Full breakdown for one shift record. */
  function shiftPay(shift) {
    const declared = num(shift.declaredTips) !== null
      ? num(shift.declaredTips)
      : (declaredFrom(shift.chargeTips, shift.tipShare) || 0);
    const cash = num(shift.cashTips) || 0;
    const tipIn = num(shift.tipIn) || 0;
    const hours = paidHours(shift);
    const breakHours = Math.max(0, num(shift.breakMinutes) || 0) / 60;
    const wage = num(shift.wage) || 0;
    const multiplier = num(shift.payMultiplier) || 1;
    const otHours = Math.min(hours, Math.max(0, num(shift.otHours) || 0));
    const takeHomeTips = round2(declared + cash + tipIn);
    const wages = hours ? round2((hours - otHours) * wage * multiplier + otHours * wage * OT_RATE) : 0;
    const total = round2(wages + takeHomeTips);
    return {
      declared: round2(declared),
      cash: round2(cash),
      tipIn: round2(tipIn),
      takeHomeTips,
      wages,
      total,
      hours,
      breakHours,
      multiplier,
      otHours,
      regularHours: hours - otHours,
      effectiveHourly: hours ? round2(total / hours) : null,
      tipsPerHour: hours ? round2(takeHomeTips / hours) : null,
    };
  }

  /** Warnings to show on a shift (strings). */
  function shiftFlags(shift) {
    const flags = [];
    const carry = num(shift.carryOver);
    if (carry) {
      flags.push('Carry Over Tips is ' + money(carry) + ' on this slip (it is normally $0.00). It is saved but NOT added to your take-home, because we don\'t know yet whether Declared Tips already includes it. Send this slip to get the math sorted out.');
    }
    const chk = checkDeclared(shift.chargeTips, shift.tipShare, shift.declaredTips);
    if (chk.status === 'mismatch') {
      flags.push('Charge Tips minus Tipshare is ' + money(chk.expected) + ', but Declared Tips says ' + money(chk.declared) + '. Take-home uses Declared Tips. Double-check the numbers.');
    }
    return flags;
  }

  /** "2026-11-29" -> Date at local midnight (avoids UTC off-by-one). */
  function parseISODate(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function toISODate(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  /** First day of the week containing iso date (Monday unless startDay says otherwise), as ISO string. */
  function weekStart(iso, startDay) {
    const sd = startDay == null ? 1 : Number(startDay);
    const d = parseISODate(iso);
    d.setDate(d.getDate() - (d.getDay() - sd + 7) % 7);
    return toISODate(d);
  }

  /** Share of gross pay taken out, from the paystubs entered (null if none). */
  function deductionRate(paystubs) {
    let gross = 0, ded = 0;
    for (const p of paystubs || []) {
      const g = num(p.gross), d = num(p.deductions);
      if (g > 0 && d !== null && d >= 0) { gross += g; ded += d; }
    }
    return gross > 0 ? ded / gross : null;
  }

  /** What's left of one shift after paycheck deductions (null if no rate yet). */
  function afterDeductions(shift, rate, throughPayroll) {
    if (rate === null || rate === undefined) return null;
    const p = shiftPay(shift);
    const payroll = throughPayroll !== false;
    const taxed = payroll ? round2(p.wages + p.declared + p.tipIn) : 0;
    const deductions = round2(taxed * rate);
    const kept = round2(p.total - deductions);
    return { rate, payroll, taxed, deductions, kept, keptHourly: p.hours ? round2(kept / p.hours) : null };
  }

  /** "If I make $60 (on my paycheck), what do I keep?" */
  function keepFrom(amount, rate) {
    const a = num(amount);
    if (a === null || rate === null || rate === undefined) return null;
    return round2(a * (1 - rate));
  }

  function percent(rate) {
    return (Math.round(rate * 1000) / 10).toFixed(1) + '%';
  }

  /**
   * Totals for a list of shifts. `rate` (optional) adds "kept after taxes";
   * `isTaxed(shift)` (optional) says whether a shift's job goes through payroll.
   */
  function summarize(shifts, rate, isTaxed) {
    const t = { total: 0, hours: 0, otHours: 0, tips: 0, wages: 0, kept: 0, chargeTips: 0, tipShare: 0, declared: 0, cash: 0, tipIn: 0, sales: 0 };
    for (const s of shifts) {
      const p = shiftPay(s);
      t.total += p.total; t.hours += p.hours; t.otHours += p.otHours; t.tips += p.takeHomeTips; t.wages += p.wages;
      t.chargeTips += num(s.chargeTips) || 0; t.tipShare += num(s.tipShare) || 0;
      t.declared += p.declared; t.cash += p.cash; t.tipIn += p.tipIn; t.sales += num(s.sales) || 0;
      const a = afterDeductions(s, rate, isTaxed ? isTaxed(s) : true);
      if (a) t.kept += a.kept;
    }
    const hasRate = rate !== null && rate !== undefined;
    for (const k of Object.keys(t)) if (k !== 'hours' && k !== 'otHours') t[k] = round2(t[k]);
    return Object.assign(t, {
      count: shifts.length,
      effectiveHourly: t.hours ? round2(t.total / t.hours) : null,
      kept: hasRate ? t.kept : null,
      keptHourly: hasRate && t.hours ? round2(t.kept / t.hours) : null,
    });
  }

  // ── is this shift already saved? (no double counting) ───────────────
  /** "11:29" -> minutes after midnight; a time out before the time in is the next day. */
  function span(s) {
    if (!s.timeIn || !s.timeOut) return null;
    const m = t => { const [h, mm] = String(t).split(':').map(Number); return h * 60 + mm; };
    const a = m(s.timeIn); let b = m(s.timeOut);
    if (!(a >= 0) || !(b >= 0)) return null;
    if (b <= a) b += 1440;
    return [a, b];
  }
  const sameMoney = (a, b) => { const x = num(a), y = num(b); return x === null || y === null || Math.abs(x - y) < 0.005; };
  const sameHours = (a, b) => { const x = num(a), y = num(b); return x !== null && y !== null && Math.abs(x - y) < 1.5 / 60; };
  /** Same numbers as the slip printed them (things you add yourself, like cash, are not compared). */
  function sameSlip(a, b) {
    return sameHours(a.hours, b.hours) && (!a.timeOut || !b.timeOut || a.timeOut === b.timeOut) &&
      ['declaredTips', 'chargeTips', 'tipShare'].every(k => sameMoney(a[k], b[k]));
  }

  /**
   * Checks a shift read from a slip against the saved ones, so a shift is never counted twice
   * (e.g. the lunch slip was saved, then the lunch + dinner checkout sheet is scanned).
   * Returns { action, matches }:
   *   'new'      nothing saved overlaps it
   *   'skip'     already saved: the same shift (same numbers), or inside a longer saved shift
   *   'replace'  overlaps saved shift(s) with different numbers: saving it replaces them (matches)
   */
  function compareToSaved(shift, saved) {
    const others = (saved || []).filter(x => x.date === shift.date && x.id !== shift.id);
    const sp = span(shift);
    const matches = others.filter(x => {
      const xp = span(x);
      if (sp && xp) return Math.min(sp[1], xp[1]) - Math.max(sp[0], xp[0]) > 0; // times overlap
      if (shift.timeIn && x.timeIn) return shift.timeIn === x.timeIn;
      return sameSlip(shift, x) && num(shift.declaredTips) !== null && num(x.declaredTips) !== null;
    });
    if (!matches.length) return { action: 'new', matches };
    const same = matches.find(x => sameSlip(shift, x));
    if (same) return { action: 'skip', matches: [same], why: 'same' };
    const xp = matches.length === 1 && span(matches[0]);
    if (sp && xp && xp[0] <= sp[0] && xp[1] >= sp[1] && xp[1] - xp[0] > sp[1] - sp[0]) return { action: 'skip', matches, why: 'inside' };
    return { action: 'replace', matches };
  }

  const api = {
    compareToSaved,
    round2, num, parseHours, autoColonHours, formatHoursSpoken, formatHM, formatHoursLong, money,
    declaredFrom, checkDeclared, shiftPay, shiftFlags,
    deductionRate, afterDeductions, keepFrom, percent,
    parseISODate, toISODate, weekStart, summarize, paidHours, overtimeFor, OT_WEEK_HOURS, OT_RATE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TipCalc = api;
})(typeof self !== 'undefined' ? self : this);
