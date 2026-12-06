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

  /** Shifts worked: a banquet slip counts as part of the shift it happened in. */
  const shiftCount = g => C.summarize(g).count;
  function shiftsLabel(n) { return n ? n + (n === 1 ? ' shift' : ' shifts') : 'none'; }

  function compareTakeaway(groups, values, fmt, phrase, unitPhrase) {
    const idx = values.map((v, i) => (v === null ? null : i)).filter(i => i !== null);
    if (!idx.length) return 'No shifts in this period yet.';
    if (idx.length === 1) return `So far you've only worked ${DAYS[idx[0]]}s here (${fmt(values[idx[0]])}${unitPhrase}). Add more shifts to compare days.`;
    let best = idx[0], worst = idx[0];
    for (const i of idx) { if (values[i] > values[best]) best = i; if (values[i] < values[worst]) worst = i; }
    if (values[best] === values[worst]) return `Every day you worked averaged the same: ${fmt(values[best])}${unitPhrase}.`;
    const few = shiftCount(groups[best]) < 3 ? ` (only ${shiftsLabel(shiftCount(groups[best]))} so far, so this may change)` : '';
    return `${DAYS[best]}s ${phrase}: ${fmt(values[best])}${unitPhrase} on average, ${fmt(values[best] - values[worst])} more than ${DAYS[worst]}s${few}.`;
  }

  function hourlyByWeekday(shifts) {
    const groups = byWeekday(shifts);
    const values = groups.map(g => { const s = C.summarize(g); return g.length && s.hours ? s.effectiveHourly : null; });
    const bars = groups.map((g, i) => ({ label: SHORT[i], sub: g.length ? shiftsLabel(shiftCount(g)) : '', value: values[i], text: values[i] === null ? '' : C.money(values[i], { whole: true }) }));
    return card('Pay per hour, by day of the week',
      'Average of wage + all tips, per hour worked',
      barSVG(bars),
      compareTakeaway(groups, values, v => C.money(v), 'pay you the most per hour', ' an hour'));
  }

  function tipsByWeekday(shifts) {
    const groups = byWeekday(shifts);
    const values = groups.map(g => (g.length ? C.round2(C.summarize(g).tips / shiftCount(g)) : null));
    const bars = groups.map((g, i) => ({ label: SHORT[i], sub: g.length ? shiftsLabel(shiftCount(g)) : '', value: values[i], text: values[i] === null ? '' : C.money(values[i], { whole: true }) }));
    return card('Take-home tips per shift, by day of the week',
      'Average Declared Tips + cash for one shift',
      barSVG(bars),
      compareTakeaway(groups, values, v => C.money(v), 'bring the most tips', ' per shift'));
  }

  /** timeline = { title, sub, unit: 'day'|'week'|'month', buckets: [{ label, sub, shifts }] } */
  function totalsOverTime(timeline) {
    const sums = timeline.buckets.map(b => C.summarize(b.shifts));
    const bars = timeline.buckets.map((b, i) => ({ label: b.label, sub: b.sub || '', value: sums[i].count ? sums[i].total : null, text: C.money(sums[i].total, { whole: true }) }));
    const worked = timeline.buckets.map((b, i) => ({ b, s: sums[i] })).filter(x => x.s.count);
    const unit = timeline.unit;
    let take;
    if (!worked.length) take = 'No shifts in this period yet.';
    else if (worked.length === 1) take = `All of it came from ${unit === 'day' ? worked[0].b.long : 'the ' + unit + ' of ' + worked[0].b.long}: ${C.money(worked[0].s.total)}.`;
    else {
      const best = worked.reduce((a, b) => (b.s.total > a.s.total ? b : a));
      const avg = worked.reduce((a, b) => a + b.s.total, 0) / worked.length;
      take = `Your best ${unit} was ${best.b.long} at ${C.money(best.s.total)}. A typical ${unit} you worked brought in about ${C.money(avg, { whole: true })}.`;
    }
    return card(timeline.title, timeline.sub, barSVG(bars), take);
  }

  /** list = shifts in the chosen period; timeline = buckets for the "over time" chart. */
  function render(container, list, timeline) {
    if (!list.length) {
      container.innerHTML = '<div class="card empty">No shifts in this period. Charts appear here once there are some.</div>';
      return;
    }
    container.innerHTML = hourlyByWeekday(list) + tipsByWeekday(list) + totalsOverTime(timeline);
  }

  root.TipCharts = { render, barSVG };
})(self);
