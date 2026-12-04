/*
 * calc.js: all the pay math in one place (pure functions, no DOM).
 *
 * The rule, matching the "Employee Clock Out" slip:
 *   Declared Tips   = Charge Tips - Tipshare        (the slip already did this)
 *   Take-home tips  = Declared Tips + Cash tips     (tip share is NOT subtracted again)
 *   Wages           = hours x hourly wage
 *   Total pay       = wages + take-home tips
 *   Effective $/hr  = total pay / hours
 *
 * Paycheck deductions (optional, from the user's own paystubs):
 *   Deduction rate  = total deductions / gross pay   (summed over every paystub entered)
 *   Deductions      = rate x (wages + Declared Tips)  (what payroll sees and withholds on)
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

  /** Full breakdown for one shift record. */
  function shiftPay(shift) {
    const declared = num(shift.declaredTips) !== null
      ? num(shift.declaredTips)
      : (declaredFrom(shift.chargeTips, shift.tipShare) || 0);
    const cash = num(shift.cashTips) || 0;
    const hours = num(shift.hours);
    const wage = num(shift.wage) || 0;
    const takeHomeTips = round2(declared + cash);
    const wages = hours ? round2(hours * wage) : 0;
    const total = round2(wages + takeHomeTips);
    return {
      declared: round2(declared),
      cash: round2(cash),
      takeHomeTips,
      wages,
      total,
      hours: hours || 0,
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

  /** Monday of the week containing iso date, as ISO string. */
  function weekStart(iso) {
    const d = parseISODate(iso);
    const dow = (d.getDay() + 6) % 7; // Mon=0
    d.setDate(d.getDate() - dow);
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
  function afterDeductions(shift, rate) {
    if (rate === null || rate === undefined) return null;
    const p = shiftPay(shift);
    const taxed = round2(p.wages + p.declared);
    const deductions = round2(taxed * rate);
    const kept = round2(p.total - deductions);
    return { rate, taxed, deductions, kept, keptHourly: p.hours ? round2(kept / p.hours) : null };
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

  function summarize(shifts, rate) {
    let total = 0, hours = 0, tips = 0, wages = 0, kept = 0;
    for (const s of shifts) {
      const p = shiftPay(s);
      total += p.total; hours += p.hours; tips += p.takeHomeTips; wages += p.wages;
      const a = afterDeductions(s, rate);
      if (a) kept += a.kept;
    }
    const hasRate = rate !== null && rate !== undefined;
    return {
      count: shifts.length,
      total: round2(total),
      hours,
      tips: round2(tips),
      wages: round2(wages),
      effectiveHourly: hours ? round2(total / hours) : null,
      kept: hasRate ? round2(kept) : null,
      keptHourly: hasRate && hours ? round2(kept / hours) : null,
    };
  }

  const api = {
    round2, num, parseHours, formatHM, formatHoursLong, money,
    declaredFrom, checkDeclared, shiftPay, shiftFlags,
    deductionRate, afterDeductions, keepFrom, percent,
    parseISODate, toISODate, weekStart, summarize,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TipCalc = api;
})(typeof self !== 'undefined' ? self : this);
