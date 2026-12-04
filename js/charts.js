/*
 * charts.js: deliberately simple bar charts.
 * Every bar has its dollar value printed on it, every bar is labelled, and each
 * chart has one plain-English sentence underneath saying what it means.
 */
(function (root) {
  'use strict';
  const C = root.TipCalc;
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  /** bars: [{label, sub, value|null, text}] */
  function barSVG(bars) {
    const W = 340, H = 210, top = 26, bottom = 40, left = 4, right = 4;
    const ph = H - top - bottom;
    const max = Math.max(1, ...bars.map(b => b.value || 0));
    const slot = (W - left - right) / bars.length;
    const bw = Math.min(34, slot * 0.62);
    let out = `<svg viewBox="0 0 ${W} ${H}" role="img" class="chart-svg">`;
    out += `<line x1="${left}" x2="${W - right}" y1="${top + ph}" y2="${top + ph}" class="axis"/>`;
    bars.forEach((b, i) => {
      const cx = left + slot * i + slot / 2;
      const has = b.value !== null && b.value !== undefined;
      const h = has ? Math.max(2, (b.value / max) * ph) : 0;
      const y = top + ph - h;
      if (has) {
        const r = Math.min(4, bw / 2, h);
        // bar with rounded top corners only, anchored to the baseline
        out += `<path class="bar" d="M${cx - bw / 2},${top + ph} V${y + r} Q${cx - bw / 2},${y} ${cx - bw / 2 + r},${y} H${cx + bw / 2 - r} Q${cx + bw / 2},${y} ${cx + bw / 2},${y + r} V${top + ph} Z"><title>${esc(b.label)}: ${esc(b.text)}</title></path>`;
        out += `<text x="${cx}" y="${y - 6}" class="val">${esc(b.text)}</text>`;
      } else {
        out += `<text x="${cx}" y="${top + ph - 6}" class="val none">—</text>`;
      }
      out += `<text x="${cx}" y="${top + ph + 16}" class="lbl">${esc(b.label)}</text>`;
      if (b.sub) out += `<text x="${cx}" y="${top + ph + 31}" class="sub">${esc(b.sub)}</text>`;
    });
    return out + '</svg>';
  }

  function card(title, subtitle, svg, takeaway) {
    return `<div class="card chart"><h3>${esc(title)}</h3><p class="chart-sub">${esc(subtitle)}</p>${svg}<p class="takeaway">${esc(takeaway)}</p></div>`;
  }

  function byWeekday(shifts) {
    const g = DAYS.map(() => []);
    for (const s of shifts) g[(C.parseISODate(s.date).getDay() + 6) % 7].push(s);
    return g;
  }

  function shiftsLabel(n) { return n ? n + (n === 1 ? ' shift' : ' shifts') : 'none'; }

  function compareTakeaway(groups, values, fmt, phrase, unitPhrase) {
    const idx = values.map((v, i) => (v === null ? null : i)).filter(i => i !== null);
    if (!idx.length) return 'No shifts in this period yet.';
    if (idx.length === 1) return `So far you've only worked ${DAYS[idx[0]]}s here (${fmt(values[idx[0]])}${unitPhrase}). Add more shifts to compare days.`;
    let best = idx[0], worst = idx[0];
    for (const i of idx) { if (values[i] > values[best]) best = i; if (values[i] < values[worst]) worst = i; }
    if (values[best] === values[worst]) return `Every day you worked averaged the same: ${fmt(values[best])}${unitPhrase}.`;
    const few = groups[best].length < 3 ? ` (only ${shiftsLabel(groups[best].length)} so far, so this may change)` : '';
    return `${DAYS[best]}s ${phrase}: ${fmt(values[best])}${unitPhrase} on average, ${fmt(values[best] - values[worst])} more than ${DAYS[worst]}s${few}.`;
  }

  function hourlyByWeekday(shifts) {
    const groups = byWeekday(shifts);
    const values = groups.map(g => { const s = C.summarize(g); return g.length && s.hours ? s.effectiveHourly : null; });
    const bars = groups.map((g, i) => ({ label: SHORT[i], sub: g.length ? shiftsLabel(g.length) : '', value: values[i], text: values[i] === null ? '' : C.money(values[i], { whole: true }) }));
    return card('Pay per hour, by day of the week',
      'Average of wage + all tips, per hour worked',
      barSVG(bars),
      compareTakeaway(groups, values, v => C.money(v), 'pay you the most per hour', ' an hour'));
  }

  function tipsByWeekday(shifts) {
    const groups = byWeekday(shifts);
    const values = groups.map(g => (g.length ? C.round2(C.summarize(g).tips / g.length) : null));
    const bars = groups.map((g, i) => ({ label: SHORT[i], sub: g.length ? shiftsLabel(g.length) : '', value: values[i], text: values[i] === null ? '' : C.money(values[i], { whole: true }) }));
    return card('Take-home tips per shift, by day of the week',
      'Average Declared Tips + cash for one shift',
      barSVG(bars),
      compareTakeaway(groups, values, v => C.money(v), 'bring the most tips', ' per shift'));
  }

  function weeklyTotals(shifts, weeksBack) {
    const today = C.toISODate(new Date());
    const thisWeek = C.weekStart(today);
    const weeks = [];
    for (let i = weeksBack - 1; i >= 0; i--) {
      const d = C.parseISODate(thisWeek); d.setDate(d.getDate() - 7 * i);
      weeks.push(C.toISODate(d));
    }
    const sums = weeks.map(w => C.summarize(shifts.filter(s => C.weekStart(s.date) === w)));
    const fmtWeek = iso => { const d = C.parseISODate(iso); return (d.getMonth() + 1) + '/' + d.getDate(); };
    const bars = weeks.map((w, i) => ({ label: fmtWeek(w), sub: i === weeks.length - 1 ? 'this wk' : '', value: sums[i].count ? sums[i].total : null, text: C.money(sums[i].total, { whole: true }) }));
    const worked = sums.map((s, i) => ({ s, w: weeks[i] })).filter(x => x.s.count);
    let take;
    const past = worked.filter(x => x.w !== thisWeek);
    if (!worked.length) take = 'No shifts in the last ' + weeksBack + ' weeks yet.';
    else if (!past.length) take = `This week so far you've earned ${C.money(worked[0].s.total)}.`;
    else if (past.length === 1) take = `In the week of ${fmtWeek(past[0].w)} you earned ${C.money(past[0].s.total)}. Save more weeks to compare them.`;
    else {
      const best = past.reduce((a, b) => (b.s.total > a.s.total ? b : a));
      const avg = past.reduce((a, b) => a + b.s.total, 0) / past.length;
      take = `Your best full week was the week of ${fmtWeek(best.w)} at ${C.money(best.s.total)}. A typical week you worked brought in about ${C.money(avg, { whole: true })}.`;
    }
    return card('Total pay each week',
      'Wages + tips, weeks starting Monday (last ' + weeksBack + ' weeks)',
      barSVG(bars), take);
  }

  function render(container, shifts, days) {
    let list = shifts;
    if (days) {
      const from = new Date(); from.setDate(from.getDate() - days + 1);
      const fromISO = C.toISODate(from);
      list = shifts.filter(s => s.date >= fromISO);
    }
    if (!shifts.length) {
      container.innerHTML = '<div class="card empty">Charts appear here once you\'ve saved a few shifts.</div>';
      return;
    }
    container.innerHTML = hourlyByWeekday(list) + tipsByWeekday(list) + weeklyTotals(shifts, 8);
  }

  root.TipCharts = { render, barSVG };
})(self);
