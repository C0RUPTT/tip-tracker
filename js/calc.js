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
 *   On the paycheck = wages + Declared Tips + Tip in   (cash tips are already in your pocket)
 *   Effective $/hr  = total pay / hours
 *
 * Paycheck deductions (optional, from the user's own paystubs):
 *   Deduction rate  = total deductions / gross pay   (summed over every paystub entered)
 *   Deductions      = rate x (wages + Declared Tips + Tip in)  (what payroll sees and withholds on);
 *                     zero for a job that isn't paid through payroll (e.g. babysitting)
 *   You keep        = total pay - deductions          (cash tips not on the slip are kept in full)
 *
 * Banquet / party checkouts (shift.banquet): printed for a banquet account, with the whole party's
 * tips. Your part = the slip's tips / shift.shareCount (the servers who shared it). Tips only: the
 * hours are already on your own clock-out, so they count 0 (shift.slipHours keeps what's printed).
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
  /** How many servers a banquet checkout's tips are split between (1 = not split). */
  const shareOf = s => { const n = Math.round(num(s.shareCount) || 1); return n > 1 ? n : 1; };

  /**
   * The slip's tips before any banquet split. Normally Declared Tips (Charge Tips − Tipshare).
   * With shift.tipShareCash the tip share was paid out of cash tips instead (e.g. a party that paid
   * cash), so it isn't taken out of the card tips: you get all of Charge Tips, and the cash you type
   * is what you kept after paying the tip share.
   */
  function slipTips(shift) {
    const printed = num(shift.declaredTips) !== null ? num(shift.declaredTips) : (declaredFrom(shift.chargeTips, shift.tipShare) || 0);
    if (!shift.tipShareCash) return printed;
    return num(shift.chargeTips) !== null ? num(shift.chargeTips) : round2(printed + (num(shift.tipShare) || 0));
  }

  function shiftPay(shift) {
    const share = shareOf(shift);
    const declared = slipTips(shift) / share;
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
      share,
      tipShareCash: shift.tipShareCash ? round2((num(shift.tipShare) || 0) / share) : 0, // your part, paid from cash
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

  /** iso + n days, as ISO (local dates, so daylight saving can't shift it). */
  function addDays(iso, n) {
    const d = parseISODate(iso);
    d.setDate(d.getDate() + n);
    return toISODate(d);
  }
  /** Whole days from a to b (b - a). */
  function daysBetween(a, b) {
    const x = parseISODate(a), y = parseISODate(b);
    return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 864e5);
  }

  /**
   * A job's pay schedule (job.pay), and which pay period a day falls in.
   *   freq 'weekly'       periods of 7 days starting on startDay (0 = Sun ... 6 = Sat)
   *        'biweekly'     periods of 14 days; anchor = the first day of any one period
   *        'semimonthly'  1st–15th and 16th–end of the month
   *        'monthly'      the calendar month
   *   Payday, weekly / biweekly: the first payDay weekday after the period ends, plus payLagWeeks weeks
   *     (e.g. worked Mon 11/23 – Sun 11/29, paid the Thursday after: Thu 12/3).
   *   Payday, semimonthly / monthly: payDelay days after the period ends (0 = the last day).
   * Returns { from, to, payday } or null if the schedule isn't set up.
   */
  const PAY_FREQS = ['weekly', 'biweekly', 'semimonthly', 'monthly'];
  function payPeriodFor(iso, pay) {
    if (!pay || !PAY_FREQS.includes(pay.freq) || !iso) return null;
    let from, to;
    if (pay.freq === 'weekly') {
      from = weekStart(iso, pay.startDay == null ? 1 : pay.startDay); to = addDays(from, 6);
    } else if (pay.freq === 'biweekly') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pay.anchor || '')) return null;
      const off = ((daysBetween(pay.anchor, iso) % 14) + 14) % 14;
      from = addDays(iso, -off); to = addDays(from, 13);
    } else {
      const d = parseISODate(iso), y = d.getFullYear(), m = d.getMonth();
      const last = toISODate(new Date(y, m + 1, 0)), first = toISODate(new Date(y, m, 1));
      if (pay.freq === 'monthly') { from = first; to = last; }
      else if (d.getDate() <= 15) { from = first; to = toISODate(new Date(y, m, 15)); }
      else { from = toISODate(new Date(y, m, 16)); to = last; }
    }
    let payday;
    if (pay.freq === 'weekly' || pay.freq === 'biweekly') {
      const want = pay.payDay == null ? 5 : Number(pay.payDay);
      const dow = parseISODate(to).getDay();
      payday = addDays(to, ((want - dow + 7) % 7 || 7) + 7 * (Math.max(0, Number(pay.payLagWeeks) || 0)));
    } else {
      payday = addDays(to, Math.max(0, Math.round(num(pay.payDelay) || 0)));
    }
    return { from, to, payday };
  }

  /**
   * The paychecks to show on Home for one job: every period whose payday is today or later
   * (the one being worked now included), oldest first, plus the last one already paid.
   * Returns { upcoming: [periods], last: period | null } or null without a schedule.
   */
  function paychecksAround(todayISO, pay) {
    let p = payPeriodFor(todayISO, pay);
    if (!p) return null;
    const upcoming = [p];
    for (let i = 0; i < 8; i++) {
      p = payPeriodFor(addDays(p.from, -1), pay);
      if (p.payday < todayISO) return { upcoming: upcoming.reverse(), last: p };
      upcoming.push(p);
    }
    return { upcoming: upcoming.reverse(), last: null };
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

  /**
   * How many paystubs to add: 1 is enough to start, 2-3 recent ones is the sweet spot (the share
   * taken out moves a little from check to check). Stubs from before this year or older than about
   * 6 months are "old": withholding resets each January and changes with a raise or a new W-4.
   * Returns { recent, old: [stubs], status: 'none'|'start'|'good'|'plenty', text }.
   */
  const PAYSTUBS_IDEAL = 3;
  function paystubAdvice(stubs, todayISO) {
    const today = parseISODate(todayISO || toISODate(new Date()));
    const cutoff = new Date(today); cutoff.setMonth(cutoff.getMonth() - 6);
    const yearStart = new Date(today.getFullYear(), 0, 1);
    const isOld = p => p.date && (parseISODate(p.date) < cutoff || parseISODate(p.date) < yearStart);
    const old = (stubs || []).filter(isOld), recent = (stubs || []).length - old.length;
    let status, text;
    if (!recent) { status = 'none'; text = `Add 2–3 recent paystubs for the most accurate number (${PAYSTUBS_IDEAL} is ideal). One is enough to start.`; }
    else if (recent === 1) { status = 'start'; text = `1 recent paystub. Good start: add 1–2 more for the most accurate number (${PAYSTUBS_IDEAL} is ideal).`; }
    else if (recent < PAYSTUBS_IDEAL) { status = 'good'; text = `${recent} recent paystubs: good. One more makes it as accurate as it gets.`; }
    else { status = 'plenty'; text = `✅ ${recent} recent paystubs: that's plenty. More won't change much.`; }
    if (old.length) text += ` ${old.length === 1 ? '1 paystub is' : old.length + ' paystubs are'} old (before this year or over 6 months ago): remove ${old.length === 1 ? 'it' : 'them'} if your withholding changed since (new year, raise, new W-4).`;
    return { recent, old, status, text };
  }

  // ── extra pay on the paystub that isn't hours or tips ──
  /**
   * Oregon restaurants owe extra pay when they change your schedule (stub lines "OR Full Rate" and "OR Half
   * Rate"). It's never on a clock-out slip, so checks come out higher than the logged shifts. Each paystub's
   * gross is compared with the shifts of the period it paid for; what's left over is the extra.
   */
  const EXTRA_MAX = 0.1; // more than 10% over (or 1.5% under) the logged shifts: a shift or date is wrong, not extra pay

  /** The pay period a shift's day is in: the job's schedule, or its workweek if no schedule is set. */
  function workPeriod(iso, pay, startDay) {
    const p = payPeriodFor(iso, pay);
    if (p) return p;
    const from = weekStart(iso, startDay == null ? 1 : startDay);
    return { from, to: addDays(from, 6), payday: null };
  }
  /** The period a paystub paid for. Checks can be dated a few days after the money lands. */
  function stubPeriod(date, pay, startDay) {
    let p = payPeriodFor(date, pay);
    if (p) {
      for (let i = 0; i < 6 && p.payday > date; i++) p = payPeriodFor(addDays(p.from, -1), pay);
      return p;
    }
    p = workPeriod(addDays(date, -4), null, startDay);
    return p.to > addDays(date, -4) ? workPeriod(addDays(p.from, -1), null, startDay) : p;
  }
  /**
   * Compares every paystub with the shifts logged for it. jobs: payroll jobs only.
   * Returns { stubs: { [stubId]: { from, to, logged, extra, ok } }, byPeriod: { "jobId|from": extra }, average: { [jobId]: $ per period } }.
   */
  function extraPay(stubs, shifts, jobs, startDay) {
    const out = { stubs: {}, byPeriod: {}, average: {} };
    const logged = {};
    for (const s of shifts) {
      const job = jobs.find(j => j.id === s.jobId);
      if (!job) continue;
      const p = shiftPay(s), k = job.id + '|' + workPeriod(s.date, job.pay, startDay).from;
      logged[k] = (logged[k] || 0) + p.wages + p.declared + p.tipIn;
    }
    for (const stub of (stubs || []).slice().sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : 1))) {
      const gross = num(stub.gross);
      if (!stub.date || !(gross > 0)) continue;
      let best = null;
      for (const job of jobs) {
        const p = stubPeriod(stub.date, job.pay, startDay), k = job.id + '|' + p.from, sum = round2(logged[k] || 0);
        if (!sum) continue;
        const extra = round2(gross - sum);
        const ok = extra <= sum * EXTRA_MAX && extra >= -sum * 0.015 && !(k in out.byPeriod);
        if (!best || (ok && !best.ok) || (ok === best.ok && Math.abs(extra) < Math.abs(best.extra))) best = { from: p.from, to: p.to, logged: sum, extra, ok, k, jobId: job.id };
      }
      if (!best) continue;
      if (best.ok) out.byPeriod[best.k] = Math.max(0, best.extra);
      out.stubs[stub.id] = best;
    }
    for (const job of jobs) {
      const seen = Object.keys(out.byPeriod).filter(k => k.startsWith(job.id + '|')).map(k => out.byPeriod[k]);
      if (seen.length) out.average[job.id] = round2(seen.reduce((a, b) => a + b, 0) / seen.length);
    }
    return out;
  }
  /** The extra pay to expect for some of the shifts: a period's own when its stub is in, else the average, by the share of the period's shifts in the list. */
  function extraFor(list, all, info, jobs, startDay) {
    const key = s => { const job = jobs.find(j => j.id === s.jobId); return job && info.average[job.id] != null ? job.id + '|' + workPeriod(s.date, job.pay, startDay).from : null; };
    const count = xs => { const n = {}; for (const s of xs) { const k = key(s); if (k) n[k] = (n[k] || 0) + 1; } return n; };
    const part = count(list), whole = count(all);
    let sum = 0;
    for (const k of Object.keys(part)) sum += (k in info.byPeriod ? info.byPeriod[k] : info.average[k.split('|')[0]]) * part[k] / whole[k];
    return round2(sum);
  }
  /** Adds extra pay to a summary's after-tax numbers. What was earned per hour and in total stays as logged. */
  function addExtra(sum, extra, rate) {
    if (!extra || sum.kept === null) return Object.assign(sum, { extra: 0 });
    const net = round2(extra * (1 - rate));
    return Object.assign(sum, { extra, kept: round2(sum.kept + net), onCheckKept: round2(sum.onCheckKept + net) });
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
    const t = { total: 0, hours: 0, otHours: 0, tips: 0, wages: 0, kept: 0, onCheck: 0, deductions: 0, chargeTips: 0, tipShare: 0, declared: 0, cash: 0, tipIn: 0, sales: 0 };
    for (const s of shifts) {
      const p = shiftPay(s);
      t.total += p.total; t.hours += p.hours; t.otHours += p.otHours; t.tips += p.takeHomeTips; t.wages += p.wages;
      t.chargeTips += (num(s.chargeTips) || 0) / p.share; t.tipShare += (num(s.tipShare) || 0) / p.share;
      t.declared += p.declared; t.cash += p.cash; t.tipIn += p.tipIn; t.sales += num(s.sales) || 0;
      t.onCheck += p.wages + p.declared + p.tipIn; // what the paycheck pays; cash tips are already in your pocket
      const a = afterDeductions(s, rate, isTaxed ? isTaxed(s) : true);
      if (a) { t.kept += a.kept; t.deductions += a.deductions; }
    }
    const hasRate = rate !== null && rate !== undefined;
    for (const k of Object.keys(t)) if (k !== 'hours' && k !== 'otHours') t[k] = round2(t[k]);
    // a banquet is part of the shift it happened in, not one more shift (unless that shift isn't logged)
    const workedDays = new Set(shifts.filter(s => !s.banquet).map(s => s.date));
    const count = shifts.filter(s => !s.banquet || !workedDays.has(s.date)).length;
    return Object.assign(t, {
      count,
      effectiveHourly: t.hours ? round2(t.total / t.hours) : null,
      kept: hasRate ? t.kept : null,
      onCheckKept: hasRate ? round2(t.onCheck - t.deductions) : null,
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
    return sameHours(slipHoursOf(a), slipHoursOf(b)) && (!a.timeOut || !b.timeOut || a.timeOut === b.timeOut) &&
      ['declaredTips', 'chargeTips', 'tipShare'].every(k => sameMoney(a[k], b[k]));
  }
  /** Hours printed on the slip (a shift that shares time with another counts fewer: see countedHours). */
  const slipHoursOf = s => (num(s.slipHours) !== null ? num(s.slipHours) : num(s.hours));
  const spanLength = s => { const p = span(s); return p ? p[1] - p[0] : Math.round((slipHoursOf(s) || 0) * 60); };

  /** Minutes two shifts on the same day share (0 if a time in/out is missing). */
  function overlapMinutes(a, b) {
    if (!a || !b || a.date !== b.date) return 0;
    const x = span(a), y = span(b);
    return x && y ? Math.max(0, Math.min(x[1], y[1]) - Math.max(x[0], y[0])) : 0;
  }

  /**
   * Hours to count for a shift that shares time with others (e.g. a banquet checkout during your
   * regular shift: you were on the clock once, so that time is counted once). others = the shifts
   * whose time it gives up. Slip hours minus the shared minutes, never below 0.
   */
  function countedHours(shift, others) {
    const mins = (others || []).reduce((t, o) => t + overlapMinutes(shift, o), 0);
    return Math.max(0, Math.round(((slipHoursOf(shift) || 0) - mins / 60) * 60) / 60);
  }

  /**
   * Checks a shift read from a slip against the saved ones, so nothing is counted twice.
   * Returns { action, matches, suggest }:
   *   'new'      nothing saved overlaps it
   *   'skip'     already saved: the same shift with the same numbers
   *   'overlap'  its times overlap saved shift(s) (matches). You choose what it is; suggest is the likely one:
   *                'extra'    more tips during a shift (a banquet or party with its own checkout):
   *                           save it, count its tips, but count the shared time only once
   *                'replace'  the same shift with new numbers (same time in), or one slip for
   *                           several saved shifts: saving replaces them
   */
  function compareToSaved(shift, saved) {
    // a banquet checkout and your own clock-out are different accounts: they never stand for each other
    const others = (saved || []).filter(x => x.date === shift.date && x.id !== shift.id && !x.banquet === !shift.banquet);
    const sp = span(shift);
    const matches = others.filter(x => {
      const xp = span(x);
      if (sp && xp) return overlapMinutes(shift, x) > 0;
      if (shift.timeIn && x.timeIn) return shift.timeIn === x.timeIn;
      return sameSlip(shift, x) && num(shift.declaredTips) !== null && num(x.declaredTips) !== null;
    });
    if (!matches.length) return { action: 'new', matches };
    const same = matches.find(x => sameSlip(shift, x));
    if (same) return { action: 'skip', matches: [same] };
    const sameStart = matches.some(x => shift.timeIn && x.timeIn === shift.timeIn);
    const suggest = !sp || sameStart || matches.length > 1 ? 'replace' : 'extra';
    return { action: 'overlap', matches, suggest };
  }

  // ── a misread year on the slip (2026 read as 2028 or 2020) ──────────
  /**
   * A clock-out slip can't be from the future, and you log slips within a year or so. If the date is
   * after tomorrow, or more than a year before this year, keep the month and day and use the latest
   * year that isn't in the future. Otherwise returns the date unchanged.
   */
  function fixSlipYear(iso, todayISO) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const today = parseISODate(todayISO || toISODate(new Date()));
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    const y = today.getFullYear(), d = parseISODate(iso);
    if (d <= tomorrow && d.getFullYear() >= y - 1) return iso;
    const md = iso.slice(5);
    for (const year of [y, y - 1]) {
      const c = year + '-' + md, cd = parseISODate(c);
      if (toISODate(cd) === c && cd <= tomorrow) return c; // (Feb 29 only in leap years)
    }
    return iso;
  }

  /** The same check for a shift already saved, judged by the day it was saved, so old shifts stay put as years go by. */
  function fixSavedYear(shift) {
    const at = new Date(shift.createdAt || '');
    return isNaN(at) ? shift.date : fixSlipYear(shift.date, toISODate(at));
  }

  // ── position suggestions ("TP Server") ────────────────────────────────
  /**
   * Positions you've saved before, best first: each shift counts for one, losing half its weight
   * every 30 days, so the ones you use often AND lately come first. typed = what's in the box so far:
   * empty -> your top ones; otherwise ones starting with it, then ones containing it (any case).
   * The exact text already typed isn't suggested again. Returns [{ name, uses, score }].
   */
  function jobSuggestions(shifts, typed, todayISO, limit) {
    const today = parseISODate(todayISO || toISODate(new Date()));
    const byKey = new Map();
    for (const s of shifts || []) {
      const name = String(s.job || '').trim().replace(/\s+/g, ' ');
      if (!name) continue;
      const key = name.toLowerCase();
      const days = Math.max(0, (today - parseISODate(s.date)) / 864e5);
      const e = byKey.get(key) || { name, uses: 0, score: 0, last: '' };
      e.uses++; e.score += Math.pow(0.5, days / 30);
      if (s.date >= e.last) { e.last = s.date; e.name = name; } // the latest spelling wins
      byKey.set(key, e);
    }
    const q = String(typed || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const rank = e => (!q ? 0 : e.name.toLowerCase().startsWith(q) ? 0 : e.name.toLowerCase().split(' ').some(w => w.startsWith(q)) ? 1 : 2);
    return Array.from(byKey.values())
      .filter(e => !q || (e.name.toLowerCase().includes(q) && e.name.toLowerCase() !== q))
      .sort((a, b) => rank(a) - rank(b) || b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, limit || (q ? 4 : 3))
      .map(e => ({ name: e.name, uses: e.uses, score: Math.round(e.score * 1000) / 1000 }));
  }

  /**
   * Which day does a banquet slip belong to? A banquet always happens during one of your own shifts.
   * If none of your shifts on its date covers its times, but exactly one shift within a week does
   * (its date was misread, 12/05 as 12/06, or it was typed in on a later day), returns that date.
   * Otherwise null (it's where it should be, or we can't tell).
   */
  function banquetHome(banquet, shifts) {
    if (!banquet.banquet || !span(banquet) || banquet.dateConfirmed) return null;
    const len = span(banquet)[1] - span(banquet)[0];
    const covers = x => !x.banquet && overlapMinutes(Object.assign({}, banquet, { date: x.date }), x) >= len / 2;
    if ((shifts || []).some(x => x.date === banquet.date && covers(x))) return null;
    const near = d => Math.abs(parseISODate(d) - parseISODate(banquet.date)) <= 7 * 864e5;
    const dates = Array.from(new Set((shifts || []).filter(x => x.date !== banquet.date && near(x.date) && covers(x)).map(x => x.date)));
    return dates.length === 1 ? dates[0] : null;
  }

  /**
   * Saving a slip as extra tips during shift(s) it overlaps: the shorter of each pair gives up the
   * shared time. Returns { own: [ids this shift gives time to], shrink: [ids that give time to it] }.
   */
  function splitOverlap(shift, matches) {
    const own = [], shrink = [];
    for (const m of matches) (spanLength(m) >= spanLength(shift) ? own : shrink).push(m.id);
    return { own, shrink };
  }

  const api = {
    compareToSaved, banquetHome, fixSlipYear, paystubAdvice, PAYSTUBS_IDEAL, stubPeriod, extraPay, extraFor, addExtra, fixSavedYear, jobSuggestions, shareOf, slipTips, overlapMinutes, countedHours, splitOverlap, slipHoursOf,
    round2, num, parseHours, autoColonHours, formatHoursSpoken, formatHM, formatHoursLong, money,
    declaredFrom, checkDeclared, shiftPay, shiftFlags,
    deductionRate, afterDeductions, keepFrom, percent,
    parseISODate, toISODate, weekStart, addDays, daysBetween, payPeriodFor, paychecksAround, PAY_FREQS, summarize, paidHours, span, overtimeFor, OT_WEEK_HOURS, OT_RATE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TipCalc = api;
})(typeof self !== 'undefined' ? self : this);
