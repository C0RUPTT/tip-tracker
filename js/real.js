/*
 * real.js: "real hourly", what work pays for ALL the time it takes (pure functions, no DOM).
 *
 *   Real hourly = (what you keep after taxes - gas) / (paid hours + unpaid time)
 *   Unpaid time = driving + getting ready + unpaid breaks
 *
 * Worked out per workday and job, not per shift, so a double doesn't pay for the drive twice:
 *   - one round trip and getting ready once, however many shifts that day
 *   - the gap between two shifts is your own time, home or not (eating, a nap, your phone): never counted
 *   - a gap of GAP_HOME minutes or more = you went home: one more round trip. Your answer is saved on
 *     the later shift (wentHome: true | false); without one the length of the gap decides.
 *   - a banquet checkout adds its money but no time and no trip
 *
 * job.trip     = { driveMin, miles, readyMin }   one way, one way, per workday
 * car          = { mpg, priceOn(date) }        priceOn = gas price that month (gas.js)
 */
(function (root) {
  'use strict';
  const C = typeof module !== 'undefined' && module.exports ? require('./calc.js') : root.TipCalc;
  const GAP_HOME = 60;      // minutes between two shifts
  const DINNER_FROM = '15:00';
  const ENOUGH = 5;         // shifts needed before a narrow group (Friday dinners) is used
  const RECENT = 20;        // only the latest shifts count toward what to expect

  const pos = v => Math.max(0, C.num(v) || 0);
  const isSetUp = job => !!(job && job.trip && C.num(job.trip.driveMin) !== null);
  const gasPerMile = (car, date) => (car && pos(car.mpg) ? pos(car.priceOn(date)) / pos(car.mpg) : 0);

  /** Gaps between one day's shifts for one job: [{ shift (the later one), minutes, ask, home }]. */
  function gapsBetween(shifts) {
    const timed = shifts.filter(s => !s.banquet).map(s => ({ s, t: C.span(s) })).filter(x => x.t).sort((a, b) => a.t[0] - b.t[0]);
    const gaps = [];
    for (let i = 1, end = timed.length ? timed[0].t[1] : 0; i < timed.length; i++) {
      const { s, t } = timed[i], minutes = t[0] - end;
      if (minutes > 0) {
        const ask = minutes >= GAP_HOME;
        gaps.push({ shift: s, minutes, ask, home: ask && s.wentHome !== false });
      }
      end = Math.max(end, t[1]);
    }
    return gaps;
  }

  /** Time and gas for one workday at one job. All times in hours. */
  function workday(shifts, job, car) {
    const trip = job.trip || {}, own = shifts.filter(s => !s.banquet);
    const gaps = gapsBetween(shifts);
    const trips = own.length ? 1 + gaps.filter(g => g.home).length : 0;
    const paid = own.reduce((t, s) => t + C.paidHours(s), 0);
    const breaks = own.reduce((t, s) => t + pos(s.hours) - C.paidHours(s), 0);
    const drive = trips * 2 * pos(trip.driveMin) / 60;
    const ready = own.length ? pos(trip.readyMin) / 60 : 0;
    return { trips, gaps, paid, breaks, drive, ready, unpaid: breaks + drive + ready, gas: trips * 2 * pos(trip.miles) * gasPerMile(car, shifts[0].date) };
  }

  const perHour = (kept, gas, hours) => (hours > 0 ? C.round2((kept - gas) / hours) : null);

  /**
   * One shift's part of its workday (day = all of that day's shifts at the job, this one included).
   * Went home in between: each side has its own round trip. Stayed: the trip is split between the
   * shifts it was for. Getting ready is split between all of them. So the parts add up to the day.
   * null for a banquet checkout: tips only, no hours of its own.
   */
  function shiftPart(shift, day, job, car, kept) {
    if (shift.banquet) return null;
    const own = day.filter(s => !s.banquet), d = workday(day, job, car);
    const starts = d.gaps.filter(g => g.home).map(g => C.span(g.shift)[0]);      // first shift after each time at home
    const run = s => { const t = C.span(s); return t ? starts.filter(x => x <= t[0]).length : 0; };
    const sharing = own.filter(s => run(s) === run(shift)).length;
    const paid = C.paidHours(shift), breaks = pos(shift.hours) - paid;
    const drive = d.trips ? d.drive / d.trips / sharing : 0, gas = d.trips ? C.round2(d.gas / d.trips / sharing) : 0, ready = d.ready / own.length;
    const unpaid = breaks + drive + ready;
    return { paid, breaks, drive, ready, unpaid, gas, kept, shifts: own.length, sharing, hourly: perHour(kept, gas, paid + unpaid) };
  }

  /** Many shifts: every workday added up. kept = what's left of their pay after taxes. Jobs must be set up. */
  function realPay(shifts, jobs, car, kept) {
    const days = {};
    for (const s of shifts) (days[s.date + '|' + s.jobId] = days[s.date + '|' + s.jobId] || []).push(s);
    const t = { trips: 0, paid: 0, breaks: 0, drive: 0, ready: 0, unpaid: 0, gas: 0 };
    for (const list of Object.values(days)) {
      const d = workday(list, jobs.find(j => j.id === list[0].jobId) || {}, car);
      for (const k of Object.keys(t)) t[k] += d[k];
    }
    t.gas = C.round2(t.gas);
    return Object.assign(t, { kept, hourly: perHour(kept, t.gas, t.paid + t.unpaid) });
  }

  // ── short or long shifts ──
  const LENGTHS = [
    { key: 'short', label: 'Under 4h', words: 'under 4 hours' },
    { key: 'mid', label: '4 to 6h', words: 'of 4 to 6 hours' },
    { key: 'long', label: 'Over 6h', words: 'over 6 hours' },
  ];
  const lengthOf = hours => { const m = Math.round(hours * 60); return m < 240 ? 'short' : m <= 360 ? 'mid' : 'long'; };
  const median = xs => quantile(xs.slice().sort((a, b) => a - b), 0.5);

  /**
   * Typical (median) real hourly by how long the workday was, for one job. A double is one long day.
   * Returns LENGTHS with { count, hourly }; hourly is null under ENOUGH days, when it could be luck.
   */
  function byLength(shifts, job, car, rate) {
    const days = {}, found = { short: [], mid: [], long: [] };
    for (const s of shifts) if (s.jobId === job.id) (days[s.date] = days[s.date] || []).push(s);
    for (const list of Object.values(days)) {
      const d = realPay(list, [job], car, C.summarize(list, rate || 0, () => job.payroll !== false).kept);
      if (d.paid > 0) found[lengthOf(d.paid)].push(d.hourly);
    }
    return LENGTHS.map(l => Object.assign({}, l, { count: found[l.key].length, hourly: found[l.key].length >= ENOUGH ? C.round2(median(found[l.key])) : null }));
  }

  /** Value at share q (0 to 1) of a sorted list. */
  function quantile(sorted, q) {
    const i = (sorted.length - 1) * q, lo = Math.floor(i);
    return sorted[lo] + ((sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (i - lo));
  }
  const partOf = s => (s.timeIn ? (s.timeIn < DINNER_FROM ? 'lunch' : 'dinner') : null);

  /**
   * What a shift you might pick up usually pays, from your own past shifts.
   * want = { day: 0-6 | null, part: 'lunch' | 'dinner' | null, hours: number | null (null = your usual) }
   * Too few like it: a wider group is used instead (Friday dinners -> dinners -> all); `group` says which.
   * With hours given, shifts of about that length come first: a short shift can pay differently per hour.
   * A job that never had tips pays its wage, so there's one number, not a range.
   * Returns { status: 'ok' | 'few' | 'hours', range, rows: [{ key, kept, hourly }], hours, count, group }.
   */
  function expect(shifts, job, car, rate, want) {
    const keepRate = job.payroll === false ? 0 : rate || 0;
    const mine = shifts.filter(s => s.jobId === job.id && !s.banquet && C.paidHours(s) > 0).sort((a, b) => (a.date < b.date ? 1 : -1));
    const tipped = mine.some(s => C.shiftPay(s).takeHomeTips > 0);
    const day = want.day === undefined ? null : want.day, part = want.part || null;
    const dayOf = s => C.parseISODate(s.date).getDay();
    const len = want.hours ? lengthOf(want.hours) : null, none = { day: null, part: null, len: null };
    const groups = (len ? [{ day, part, len }, { day: null, part, len }] : [])
      .concat([{ day, part }, { part }], len ? [{ len }] : [], [{}]).map(g => Object.assign({}, none, g))
      .map(g => Object.assign(g, { list: mine.filter(s => (g.day === null || dayOf(s) === g.day) && (!g.part || partOf(s) === g.part) && (!g.len || lengthOf(C.paidHours(s)) === g.len)).slice(0, RECENT) }));
    const g = groups.find(x => x.list.length >= ENOUGH) || groups[groups.length - 1];
    const hours = want.hours || (g.list.length ? median(g.list.map(C.paidHours)) : null);
    const out = { range: tipped, count: g.list.length, group: { day: g.day, part: g.part, len: g.len }, hours, rows: [] };
    if (!hours) return Object.assign(out, { status: 'hours' });
    let rates;
    if (!tipped && C.num(job.wage)) rates = [['typical', job.wage * (1 - keepRate)]];
    else {
      if (g.list.length < ENOUGH) return Object.assign(out, { status: 'few' });
      const each = g.list.map(s => C.afterDeductions(s, rate || 0, job.payroll !== false).kept / C.paidHours(s)).sort((a, b) => a - b);
      rates = [['slow', quantile(each, 0.2)], ['typical', quantile(each, 0.5)], ['good', quantile(each, 0.8)]];
    }
    const d = workday([{ hours }], job, car);
    out.rows = rates.map(([key, r]) => ({ key, kept: C.round2(r * hours), hourly: perHour(r * hours, d.gas, hours + d.unpaid) }));
    return Object.assign(out, { status: 'ok' });
  }

  const api = { GAP_HOME, ENOUGH, LENGTHS, lengthOf, byLength, isSetUp, gasPerMile, gapsBetween, workday, shiftPart, realPay, expect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TipReal = api;
})(typeof self !== 'undefined' ? self : this);
