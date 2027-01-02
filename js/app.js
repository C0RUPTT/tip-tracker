/* app.js: screens and the add-a-shift flow. */
(function () {
  'use strict';
  const C = self.TipCalc, R = self.TipReal, Budget = self.TipBudget, P = self.SlipParser, Store = self.Store;
  const APP_VERSION = '1.19.0';
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const today = () => C.toISODate(new Date());
  const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function prettyDate(iso, long) {
    const d = C.parseISODate(iso);
    return long
      ? d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      : WEEKDAY[d.getDay()] + ' ' + (d.getMonth() + 1) + '/' + d.getDate();
  }
  function prettyTime(t) {
    if (!t) return '';
    let [h, m] = t.split(':').map(Number);
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + String(m).padStart(2, '0') + ' ' + ap;
  }
  const jobOf = s => Store.job(s.jobId);
  const isTaxed = s => jobOf(s).payroll !== false;   // babysitting etc. isn't run through payroll
  const multiJob = () => Store.jobs().length > 1;

  /** Where the "what you keep" percentage comes from: the tax estimate, or the user's paystubs. */
  function deductionInfo() {
    const st = Store.settings();
    const stubRate = C.deductionRate(st.paystubs);
    const est = self.TipTax.estimateFromShifts(Store.all().filter(isTaxed), today());
    const usePaystubs = stubRate !== null && st.deductionSource !== 'rules';
    return { rate: usePaystubs ? stubRate : est.rate, source: usePaystubs ? 'paystubs' : 'rules', stubRate, est };
  }
  const rate = () => deductionInfo().rate;
  /** What the paystubs paid on top of the shifts logged (schedule-change pay). */
  const payrollJobs = () => Store.jobs().filter(j => j.payroll !== false);
  const extraInfo = () => C.extraPay(Store.settings().paystubs, Store.all(), payrollJobs(), weekStartDay());
  /** Totals with what's kept, extra pay from the stubs included. */
  function totals(list, r = rate()) {
    return C.addExtra(C.summarize(list, r, isTaxed), C.extraFor(list, Store.all(), extraInfo(), payrollJobs(), weekStartDay()), r);
  }
  /** With more than one job: each job's own totals for these shifts (they're separate paychecks), in the Settings order. */
  function jobTotals(list, r = rate()) {
    if (!multiJob()) return [];
    return Store.jobs().map(job => ({ job, shifts: list.filter(s => jobOf(s).id === job.id) }))
      .filter(x => x.shifts.length).map(x => ({ name: x.job.name, t: totals(x.shifts, r) }));
  }
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), Math.max(2600, msg.length * 55));
  }

  // ── navigation ──────────────────────────────────────────────────────────
  let current = 'home';
  function show(view) {
    current = view;
    $$('.view').forEach(v => (v.hidden = v.id !== 'view-' + view));
    $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $('#title').textContent = { home: 'Tip Tracker', add: wiz.editing ? 'Edit shift' : 'Add a shift', calendar: 'Calendar', charts: 'Stats', settings: 'Settings' }[view];
    if (view === 'home') renderHome();
    if (view === 'calendar') renderCalendar();
    if (view === 'charts') renderCharts();
    if (view === 'settings') renderSettings();
    window.scrollTo(0, 0);
  }

  // ── home ────────────────────────────────────────────────────────────────
  /** A week or month on Home: what the paychecks pay, then the cash you already have, so neither is inflated. */
  function sumCard(title, s, sub) {
    return `<h3>${title}${sub ? ` <small>${sub}</small>` : ''}</h3>
      <div class="big-num">${C.money(s.onCheck)}</div><div class="small muted">on paychecks</div>
      <div class="plus-cash">+ ${C.money(s.cash)} <span>cash</span></div>
      <div class="kv total-line"><span>Total</span><b>${C.money(s.total)}</b></div>
      <div class="kv"><span>Hours</span><b>${s.hours ? C.formatHoursLong(s.hours) : '0'}</b></div>
      <div class="kv"><span>Per hour</span><b>${s.effectiveHourly === null ? '—' : C.money(s.effectiveHourly)}</b></div>
      ${s.extra ? `<div class="kv"><span>Extra pay ≈</span><b>${C.money(s.extra)}</b></div>` : ''}
      ${s.kept !== null ? `<div class="kv"><span>Checks after tax ≈</span><b>${C.money(s.onCheckKept)}</b></div><div class="kv kept"><span>You keep ≈</span><b>${C.money(s.kept)}</b></div>` : ''}`;
  }
  function shiftRow(s) {
    const p = C.shiftPay(s);
    const flag = C.shiftFlags(s).length ? ' <span class="flag" title="Needs a look">⚠️</span>' : '';
    return `<li><button class="shift-row" data-id="${esc(s.id)}">
      <span class="d">${prettyDate(s.date)}${flag}<small>${[multiJob() ? esc(jobOf(s).name) : '', s.banquet ? '🍽️ Banquet' + (p.share > 1 ? ' ÷' + p.share : '') : esc(s.job || ''), s.banquet ? '' : C.formatHoursLong(p.hours) + (p.otHours ? ' (' + C.formatHM(p.otHours) + ' OT)' : '')].filter(Boolean).join(' · ')}</small></span>
      <span class="m"><b>${C.money(p.total)}</b><small>${C.money(p.takeHomeTips)} tips · ${p.effectiveHourly === null ? '—' : C.money(p.effectiveHourly) + '/hr'}</small></span>
    </button></li>`;
  }
  function renderHomeTotals() {
    const all = Store.all(), wk = C.weekStart(today(), weekStartDay()), mo = today().slice(0, 7), r = rate();
    const wkEnd = C.addDays(wk, 6);
    $('#sum-week').innerHTML = sumCard('This week', totals(all.filter(s => s.date >= wk && s.date <= wkEnd), r), `${prettyDate(wk)} – ${prettyDate(wkEnd)}`);
    $('#sum-month').innerHTML = sumCard(MONTHS[new Date().getMonth()], totals(all.filter(s => s.date.startsWith(mo)), r));
  }

  // ── pay schedules: each job's pay periods and paydays (job.pay, see payPeriodFor in calc.js) ──
  const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function renderHome() {
    const all = Store.all();
    renderHomeTotals();
    renderPaySettings();
    $('#recent').innerHTML = all.length ? all.slice(0, 7).map(shiftRow).join('') : '<li class="empty">No shifts yet. Tap “Add a shift” after work.</li>';
    const last = Store.settings().lastBackup;
    const days = last ? (Date.now() - new Date(last).getTime()) / 864e5 : Infinity;
    const nag = $('#backup-nag');
    nag.hidden = !(all.length >= 3 && days > 14);
    nag.innerHTML = last ? `Last backup was ${Math.floor(days)} days ago. <a href="#" data-goto="settings">Save a backup</a>` : `You haven't saved a backup yet. <a href="#" data-goto="settings">Save one now</a> so your shifts are safe.`;
  }

  const wageText = w => (w != null ? Number(w).toFixed(2) : '');
  function renderPaySettings() {
    const jobs = Store.jobs();
    $('#home-jobs').innerHTML = jobs.map(j => `<label class="home-job"><span class="name">${esc(j.name)}</span>
      <span class="money-box">$<input type="text" inputmode="decimal" data-job="${esc(j.id)}" data-field="wage" value="${wageText(j.wage)}" placeholder="16.80" autocomplete="off"><span class="unit">/hr</span></span></label>`).join('');
    renderPayInfo();
  }
  /** The line under the jobs on Home (doesn't rebuild the wage boxes, so typing isn't interrupted). */
  function renderPayInfo() {
    const missing = Store.jobs().some(j => j.wage == null);
    $('#pay-settings').classList.toggle('needs-setup', missing);
    const info = deductionInfo(), r = info.rate;
    $('#home-deductions').innerHTML = (missing ? '<b>Set your hourly wage once. New shifts start with it.</b> ' : '') +
      `Taxes ≈ <b>${C.percent(r)}</b> (${info.source === 'paystubs' ? 'from your paystubs' : 'estimate'}). If you make $60, you keep about <b>${C.money(C.keepFrom(60, r))}</b>. <a href="#" data-goto="settings">Details</a>`;
  }

  /** Any job field edited on Home or in Settings: name, wage, payroll. */
  document.addEventListener('change', e => {
    const el = e.target, id = el.dataset && el.dataset.job, field = el.dataset && el.dataset.field;
    if (!id || !field) return;
    const job = Store.job(id);
    if (field === 'name') {
      const v = el.value.trim();
      if (!v) { el.value = job.name; return; }
      Store.upsertJob({ id, name: v });
      toast('Job renamed: ' + v);
    } else if (field === 'wage') {
      const v = C.num(el.value);
      if (el.value.trim() && (v === null || v < 0)) { toast('That is not a dollar amount'); el.value = wageText(job.wage); return; }
      Store.upsertJob({ id, wage: v === null ? null : C.round2(v) });
      toast(v === null ? 'Wage cleared' : `${job.name}: ${C.money(v)}/hr saved`);
    } else if (field === 'payroll') {
      Store.upsertJob({ id, payroll: el.checked });
      recalcOvertime(id);
      toast(el.checked ? `${job.name}: taxes taken out by payroll` : `${job.name}: paid directly, no taxes taken out`);
    }
    if (current === 'home') { renderPayInfo(); renderHomeTotals(); }
    if (current === 'settings') renderDeductions();
  });

  // ── add / edit wizard ──────────────────────────────────────────────────
  const STEPS = ['source', 'slip', 'cash', 'wage', 'review'];
  const STEP_NAMES = { source: 'Slip', slip: 'Check', cash: 'Cash', wage: 'Wage', review: 'Save' };
  const wiz = { step: 'source', draft: {}, editing: false, declaredTouched: false, hoursTouched: false, ocr: null, overlap: null, shrinkIds: [] };
  const fSlip = $('#form-slip'), fCash = $('#form-cash'), fWage = $('#form-wage');
  const MONEY_FIELDS = ['sales', 'chargeTips', 'tipShare', 'declaredTips', 'carryOver', 'tipIn'];

  function renderJobPick(sel) {
    const jobs = Store.jobs();
    $(sel).innerHTML = jobs.length < 2 ? '' : `<p class="job-pick-label">Which job?</p><div class="job-pick">${
      jobs.map(j => `<button type="button" data-pick-job="${esc(j.id)}" class="${j.id === wiz.draft.jobId ? 'active' : ''}">${esc(j.name)}</button>`).join('')}</div>`;
  }

  function resetDraft(existing) {
    wiz.editing = !!existing;
    wiz.draft = existing ? Object.assign({}, existing) : { date: today(), jobId: Store.defaultJob().id };
    wiz.prevJobId = existing ? existing.jobId : null;
    wiz.declaredTouched = !!existing;
    wiz.hoursTouched = !!existing;
    wiz.ocr = null;
    wiz.overlap = null; wiz.shrinkIds = [];
    $('#dup-note').hidden = true;
    $('#slip-thumb').hidden = true; $('#raw-wrap').hidden = true;
    $$('#form-slip .needs, #form-slip .computed').forEach(el => el.classList.remove('needs', 'computed'));
    $$('#form-slip .tag').forEach(el => el.remove());
  }

  function startAdd(existing) {
    endBatch();
    resetDraft(existing);
    fillSlipForm();
    show('add');
    goStep(existing ? 'slip' : 'source');
  }

  function goStep(step) {
    wiz.step = step;
    $$('#view-add .step').forEach(s => (s.hidden = s.dataset.step !== step));
    const i = STEPS.indexOf(step);
    $('#steps').innerHTML = STEPS.map((s, j) => `<li class="${j < i ? 'done' : j === i ? 'now' : ''}">${STEP_NAMES[s]}</li>`).join('');
    if (step === 'cash') {
      fCash.cashTips.value = wiz.draft.cashTips != null ? wiz.draft.cashTips : '';
      $('#cash-error').textContent = '';
      // banquet cash is NOT split by the app (only the slip's tips are): ask for your part only
      const d = wiz.draft, note = $('#cash-share-note'), n = d.banquet ? C.shareOf(d) : 1;
      const lines = [];
      if (d.banquet) lines.push(n > 1
        ? `<b>Banquet split ${n} ways:</b> enter only <b>your portion</b> of the cash, not the total. The app doesn't divide cash.`
        : '<b>Banquet:</b> enter only <b>your portion</b> of the cash, not the total.');
      if (d.tipShareCash) {
        const yours = C.round2((C.num(d.tipShare) || 0) / n);
        lines.push(`<b>Tip share paid in cash:</b> enter the cash you kept <b>after</b> paying your ${C.money(yours)} of tip share.`);
      }
      note.hidden = !lines.length;
      note.innerHTML = lines.join('<br>');
      setTimeout(() => fCash.cashTips.focus(), 50);
    }
    if (step === 'source') renderJobPick('#source-jobs');
    if (step === 'wage') {
      renderJobPick('#wage-jobs');
      const job = Store.job(wiz.draft.jobId);
      const w = wiz.draft.wage != null ? wiz.draft.wage : job.wage;
      fWage.wage.value = w != null ? w : '';
      fWage.note.value = wiz.draft.note || '';
      prepareOvertime();
      const paid = C.shiftPay(wiz.draft).hours;
      $('#wage-hint').textContent = `${job.name}: ${C.formatHoursLong(paid)} paid. ` + (wiz.editing
        ? 'Changing the wage here only changes this shift.'
        : `Changing the wage here also updates ${job.name}'s wage for next time.`);
      $('#wage-error').textContent = '';
    }
    if (step === 'review') renderReview();
    const many = inBatch(), shifts = batch.shifts.length;
    $('#batch-info').hidden = !many;
    if (many) {
      const t = wiz.draft.timeIn && wiz.draft.timeOut ? ` (${prettyTime(wiz.draft.timeIn)} – ${prettyTime(wiz.draft.timeOut)})` : '';
      $('#batch-info').textContent = [batch.files.length > 1 ? `Slip ${batch.index + 1} of ${batch.files.length}` : '',
        shifts > 1 ? `${batch.files.length > 1 ? 'shift' : 'Shift'} ${batch.part + 1} of ${shifts} on this sheet${t}` : ''].filter(Boolean).join(' · ');
    }
    const what = shifts > 1 ? 'shift' : 'slip';
    $('#cancel-btn').textContent = many ? (isLastInBatch() ? `Skip this ${what} and finish` : `Skip this ${what}`) : 'Cancel';
    window.scrollTo(0, 0);
  }

  // ── overtime: hours past 40 in the workweek, worked out per shift ──────
  const weekStartDay = () => { const v = Store.settings().weekStartDay; return v == null ? 1 : Number(v); };

  /** Work out (or keep the typed) overtime hours for the draft, then show the wage step's overtime box. */
  function prepareOvertime() {
    const d = wiz.draft, job = Store.job(d.jobId);
    const m = C.num(d.payMultiplier);
    if (m && m !== 1 && d.otHours == null) { // saved by v1.3, when overtime applied to the whole shift
      if (m === 1.5) { d.otHours = C.paidHours(d); delete d.payMultiplier; }
      else d.otHours = 0;
      d.otManual = true;
    }
    if (!d.otManual) d.otHours = job.payroll === false ? 0 : C.overtimeFor(d, Store.all(), weekStartDay()).otHours;
    fWage.otHours.value = C.formatHM(d.otHours || 0);
    hoursHint(fWage.otHours);
    renderOvertime();
  }

  function renderOvertime() {
    const d = wiz.draft, job = Store.job(d.jobId);
    const paid = C.paidHours(d);
    const typed = C.parseHours(fWage.otHours.value);
    const ot = Math.min(paid, Math.max(0, typed || 0));
    $('#ot-box').hidden = job.payroll === false && !ot;
    $('#ot-summary').innerHTML = ot
      ? `<b>${C.formatHM(paid - ot)}</b> normal + <b>${C.formatHM(ot)}</b> overtime`
      : `<b>${C.formatHM(paid)}</b> normal, no overtime`;
    const why = [];
    if (C.num(d.payMultiplier) === 2) why.push('This shift was saved as double time in an earlier version, so all of it is paid 2×.');
    if (d.otManual) why.push('You set the overtime hours yourself.');
    else {
      const o = C.overtimeFor(d, Store.all(), weekStartDay());
      const wk = prettyDate(o.weekFrom);
      if (o.from === 'slip') why.push(`Your slip says ${C.formatHM(C.num(d.hoursWeek))} this week, so ${C.formatHM(o.before)} before this shift.`);
      else why.push(`You logged ${C.formatHM(o.before)} for ${esc(job.name)} earlier this week (week starting ${wk}). If you didn't log every shift this week, check this.`);
      why.push('Overtime is the hours past 40 in the week, paid 1.5×.');
    }
    $('#ot-why').innerHTML = why.join(' ');
    $('#ot-auto').hidden = !d.otManual;
  }

  // ── hours boxes: the iPhone number pad has no ":" key ─────────────────
  // Typing only numbers puts the colon in for you, like a microwave: 819 -> 8:19, 2210 -> 22:10.
  // One or two numbers are whole hours (8 -> 8 hours). A typed "." keeps decimal hours (8.5).
  // A line under the box says what was understood, in plain words.
  const HOURS_FIELDS = [fSlip.hours, fSlip.hoursWeek, fWage.otHours];
  function hoursHint(input) {
    let hint = input.parentElement.querySelector('.hours-read');
    if (!hint) { hint = document.createElement('span'); hint.className = 'hours-read'; input.after(hint); }
    const raw = input.value.trim();
    const h = raw ? C.parseHours(raw) : null;
    hint.textContent = !raw ? '' : h === null ? 'Not a time: type it like 2210 for 22:10'
      : '= ' + C.formatHoursSpoken(h) + (raw.includes('.') && h % 1 ? ` (a decimal; for ${raw.replace('.', ':')} type it without the dot)` : '');
    hint.classList.toggle('bad', !!raw && h === null);
  }
  const refreshHoursHints = () => HOURS_FIELDS.forEach(hoursHint);
  for (const input of HOURS_FIELDS) {
    input.addEventListener('input', e => {
      if (!(e.inputType || '').startsWith('delete')) {
        const typed = C.autoColonHours(input.value);
        if (typed !== input.value) input.value = typed;
      }
      hoursHint(input);
    });
  }

  fWage.otHours.addEventListener('input', () => { wiz.draft.otManual = true; renderOvertime(); });

  /**
   * After a shift is saved, edited or deleted, shifts later in the same week may
   * have more or less overtime. Re-work the ones the app worked out itself.
   */
  function recalcOvertime(jobId) {
    const all = Store.all(), job = Store.job(jobId);
    for (const s of all) {
      if (s.jobId !== jobId || s.otManual || C.num(s.payMultiplier) > 1) continue;
      const ot = job.payroll === false ? 0 : C.overtimeFor(s, all, weekStartDay()).otHours;
      if (Math.abs((C.num(s.otHours) || 0) - ot) > 0.001) Store.upsert(Object.assign({}, s, { otHours: ot }));
    }
  }

  /**
   * Shifts that share time with another (a banquet checkout during the regular shift) count only
   * the time that isn't shared. Re-work them for a day after a save, edit or delete.
   */
  function recalcOverlaps(date) {
    for (const x of Store.all().filter(s => s.date === date && s.overlapIds && s.overlapIds.length)) {
      const partners = x.overlapIds.map(id => Store.get(id)).filter(Boolean);
      const y = Object.assign({}, x, { overlapIds: partners.map(p => p.id) });
      if (partners.length) y.hours = C.countedHours(x, partners);
      else { y.hours = C.slipHoursOf(x); delete y.slipHours; delete y.overlapIds; }
      if (y.hours !== x.hours || !y.overlapIds || y.overlapIds.length !== x.overlapIds.length) Store.upsert(y);
    }
  }

  /**
   * Put banquet slips back on the day of the shift they were part of (a misread date, or typed in
   * a day later). Runs at start and after every save, so the order slips are scanned in doesn't matter.
   */
  function repairBanquetDates(quiet) {
    const all = Store.all(), moved = [];
    for (const b of all.filter(s => s.banquet)) {
      const home = C.banquetHome(b, all);
      if (!home) continue;
      Store.upsert(Object.assign({}, b, { date: home }));
      moved.push(`your banquet slip (${prettyTime(b.timeIn)}–${prettyTime(b.timeOut)}) from ${prettyDate(b.date)} to ${prettyDate(home)}`);
    }
    if (moved.length && !quiet) toast(`Moved ${moved.join(', ')}: the day of the shift it was part of.`);
    return moved;
  }

  /** The "what is this slip?" choice when its times overlap a saved shift. */
  function renderOverlap() {
    const o = wiz.overlap, old = o.ids.map(id => Store.get(id)).filter(Boolean);
    const list = old.map(x => `<b>${esc(shiftLabel(x))}</b> (${C.money(C.shiftPay(x).total)})`).join(' and ');
    const opt = (v, title, sub) => `<label class="choice"><input type="radio" name="overlapChoice" value="${v}" ${o.choice === v ? 'checked' : ''}><span>${title}<small>${sub}</small></span></label>`;
    $('#dup-note').innerHTML = `⚠️ These times overlap ${old.length === 1 ? 'a shift' : 'shifts'} you already saved: ${list}. What is this slip?` +
      opt('extra', 'Extra tips during that shift', 'A banquet or party with its own checkout. Its tips are added; the time you were already on the clock is counted once.') +
      opt('replace', `The same shift: replace the saved one${old.length === 1 ? '' : 's'}`, 'For a reprinted slip, or one slip that covers them all. Cash you typed for them is kept.') +
      opt('skip', 'Already counted: don\'t save this', 'Its tips are already in the saved shift.');
    $('#dup-note').hidden = false;
  }
  $('#dup-note').addEventListener('change', e => {
    if (e.target.name === 'overlapChoice' && wiz.overlap) { wiz.overlap.choice = e.target.value; $('#slip-error').textContent = ''; }
  });

  /** Leave this slip without saving: the next one in a batch, else Home. */
  function skipThis(msg) {
    wiz.editing = false;
    if (inBatch()) return nextInBatch(msg);
    endBatch();
    if (msg !== 'Skipped') toast(msg);
    return show('home');
  }

  // ── position box: suggestions above the keyboard, ranked by how often and how lately used ──
  const chipBar = $('#job-chips');
  function renderJobChips() {
    if (document.activeElement !== fSlip.job) { chipBar.hidden = true; return; }
    const list = C.jobSuggestions(Store.all(), fSlip.job.value, today());
    chipBar.innerHTML = list.map(j => `<button type="button" data-job-chip="${esc(j.name)}">${esc(j.name)}${j.uses > 1 ? `<small>×${j.uses}</small>` : ''}</button>`).join('');
    chipBar.hidden = !list.length;
    placeChips();
  }
  /** Sit right above the keyboard: the visual viewport is what's left of the screen above it. */
  function placeChips() {
    const vv = window.visualViewport;
    const covered = vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
    chipBar.style.bottom = covered + 'px';
  }
  if (window.visualViewport) { visualViewport.addEventListener('resize', placeChips); visualViewport.addEventListener('scroll', placeChips); }
  fSlip.job.addEventListener('focus', renderJobChips);
  fSlip.job.addEventListener('input', renderJobChips);
  fSlip.job.addEventListener('blur', () => setTimeout(renderJobChips, 0));
  // keep the keyboard up while a chip is tapped, then fill the box
  chipBar.addEventListener('pointerdown', e => { if (e.target.closest('[data-job-chip]')) e.preventDefault(); });
  chipBar.addEventListener('mousedown', e => e.preventDefault());
  chipBar.addEventListener('click', e => {
    const b = e.target.closest('[data-job-chip]');
    if (!b) return;
    fSlip.job.value = b.dataset.jobChip;
    fSlip.job.closest('label').classList.remove('needs');
    fSlip.job.blur();
    chipBar.hidden = true;
  });

  function fillSlipForm() {
    const d = wiz.draft;
    fSlip.breakMinutes.value = d.breakMinutes ? d.breakMinutes : '';
    fSlip.date.value = d.date || '';
    fSlip.job.value = d.job || '';
    fSlip.job.placeholder = (C.jobSuggestions(Store.all(), '', today())[0] || { name: 'TP Server' }).name;
    fSlip.timeIn.value = d.timeIn || '';
    fSlip.timeOut.value = d.timeOut || '';
    const slipHours = C.slipHoursOf(d); // the slip's own hours, even if some are counted on another shift
    fSlip.hours.value = slipHours != null ? C.formatHM(slipHours) : '';
    fSlip.hoursWeek.value = C.num(d.hoursWeek) != null ? C.formatHM(C.num(d.hoursWeek)) : '';
    refreshHoursHints();
    for (const k of MONEY_FIELDS) fSlip[k].value = d[k] != null ? Number(d[k]).toFixed(2) : '';
    fSlip.banquet.checked = !!d.banquet;
    fSlip.tipShareCash.checked = !!d.tipShareCash;
    fSlip.shareCount.value = d.banquet ? String(C.shareOf(d)) : '';
    $('#share-wrap').hidden = !d.banquet;
    // Carry Over Tips is always $0.00 on his slips: only show the box if a slip says otherwise.
    $('#carry-wrap').hidden = !C.num(d.carryOver);
    $('#slip-error').textContent = '';
    $('#slip-heading').textContent = wiz.editing ? 'Shift details' : 'Check the slip numbers';
    $('#slip-hint').textContent = wiz.ocr
      ? 'Read from your photo. Compare each number with the slip and fix anything that is wrong. Yellow boxes were not found.'
      : (wiz.editing ? 'Change anything you need.' : 'Type the numbers from your clock-out slip. Leave a box empty if it is not on your slip.');
    updateTipCheck();
  }

  function mark(name, cls, text) {
    const input = fSlip[name];
    const label = input.closest('label');
    label.classList.add(cls);
    const tag = document.createElement('span'); tag.className = 'tag ' + cls; tag.textContent = text;
    label.insertBefore(tag, input);
  }

  function updateTipCheck() {
    const c = C.num(fSlip.chargeTips.value), s = C.num(fSlip.tipShare.value), d = C.num(fSlip.declaredTips.value);
    const el = $('#tip-check');
    const chk = C.checkDeclared(c, s, d);
    let html = '';
    if (chk.status === 'ok') html = `✅ ${C.money(c)} − ${C.money(s || 0)} = ${C.money(d)}. Matches Declared Tips.`;
    else if (chk.status === 'mismatch') html = `⚠️ ${C.money(c)} − ${C.money(s || 0)} = ${C.money(chk.expected)}, but Declared Tips is ${C.money(d)}. Check these three numbers. Take-home uses Declared Tips.`;
    else html = 'Declared Tips fills itself in from Charge Tips − Tipshare.';
    const n = parseInt(fSlip.shareCount.value, 10);
    const cashShare = fSlip.tipShareCash.checked;
    const total = C.slipTips({ chargeTips: c, tipShare: s, declaredTips: d, tipShareCash: cashShare });
    if (fSlip.banquet.checked && n > 1 && total) {
      html += `<br>🍽️ Banquet split ${n} ways: your part of ${cashShare ? 'Charge Tips' : 'Declared Tips'} is ${C.money(total)} ÷ ${n} = <b>${C.money(C.round2(total / n))}</b>.`;
    }
    if (cashShare) {
      const parts = fSlip.banquet.checked && n > 1 ? n : 1;
      html += `<br>💵 Tip share paid in cash: the ${C.money(s || 0)} isn't taken out of the slip's tips${parts > 1 ? ` (your part of it: ${C.money(C.round2((s || 0) / parts))})` : ''}. Your tips from the slip: <b>${C.money(C.round2(total / parts))}</b>. Next, enter the cash you kept <b>after</b> paying the tip share.`;
    }
    const carry = C.num(fSlip.carryOver.value);
    if (carry) html += `<br>⚠️ Carry Over Tips is ${C.money(carry)} on this slip (it's normally $0.00). It's saved but not added to your take-home. Check that this number is right, and send this slip to get the math sorted out.`;
    el.innerHTML = html;
    el.className = 'check ' + (chk.status === 'mismatch' || carry ? 'warn' : chk.status === 'ok' ? 'ok' : '');
  }

  fSlip.addEventListener('input', e => {
    const n = e.target.name;
    if (n === 'declaredTips') wiz.declaredTouched = fSlip.declaredTips.value !== '';
    if (n === 'hours') wiz.hoursTouched = fSlip.hours.value !== '';
    if ((n === 'chargeTips' || n === 'tipShare') && !wiz.declaredTouched) {
      const v = C.declaredFrom(fSlip.chargeTips.value, fSlip.tipShare.value);
      fSlip.declaredTips.value = v === null ? '' : v.toFixed(2);
    }
    if ((n === 'timeIn' || n === 'timeOut') && !wiz.hoursTouched && fSlip.timeIn.value && fSlip.timeOut.value) {
      const [h1, m1] = fSlip.timeIn.value.split(':').map(Number), [h2, m2] = fSlip.timeOut.value.split(':').map(Number);
      let mins = h2 * 60 + m2 - (h1 * 60 + m1); if (mins <= 0) mins += 1440;
      fSlip.hours.value = C.formatHM(mins / 60);
      hoursHint(fSlip.hours);
    }
    if (n === 'banquet') {
      $('#share-wrap').hidden = !fSlip.banquet.checked;
      if (fSlip.banquet.checked && !fSlip.shareCount.value) fSlip.shareCount.value = '2';
    }
    if (e.target.closest('label')) e.target.closest('label').classList.remove('needs');
    updateTipCheck();
  });

  fSlip.addEventListener('submit', e => {
    e.preventDefault();
    const err = $('#slip-error');
    const banquet = fSlip.banquet.checked;
    const hours = banquet && !fSlip.hours.value.trim() ? 0 : C.parseHours(fSlip.hours.value);
    const shareRaw = fSlip.shareCount.value.trim(), shareCount = shareRaw ? parseInt(shareRaw, 10) : 1;
    if (banquet && (!/^\d+$/.test(shareRaw || '1') || shareCount < 1 || shareCount > 30)) return (err.textContent = 'Split between how many servers? Type a number, like 2 (1 if it was only you).');
    if (!fSlip.date.value) return (err.textContent = 'Please enter the date of the shift.');
    if (!banquet && (!hours || hours <= 0 || hours > 24)) return (err.textContent = 'Please enter the hours worked, like 8:19 (8 hours 19 minutes).');
    const money = {};
    for (const k of MONEY_FIELDS) {
      const raw = fSlip[k].value.trim();
      const v = C.num(raw);
      if (raw && v === null) return (err.textContent = `“${raw}” is not a dollar amount.`);
      money[k] = v;
    }
    const hwRaw = fSlip.hoursWeek.value.trim();
    const hoursWeek = hwRaw ? C.parseHours(hwRaw) : null;
    if (hwRaw && !banquet && (hoursWeek === null || hoursWeek > 100)) return (err.textContent = 'Hours this week should be hours and minutes, like 22:10. Leave it empty if it isn\'t on your slip.');
    if (hwRaw && !banquet && hoursWeek < hours - 0.02) return (err.textContent = `Hours this shift (${C.formatHM(hours)}) is more than Hours this week (${C.formatHM(hoursWeek)}), so one of them is wrong. Check both against your slip.`);
    const brRaw = fSlip.breakMinutes.value.trim();
    const breakMinutes = brRaw ? parseInt(brRaw, 10) : 0;
    if (brRaw && (!/^\d+$/.test(brRaw) || breakMinutes >= hours * 60)) return (err.textContent = 'Unpaid break should be minutes, like 30, and shorter than the shift.');
    if (money.declaredTips === null && money.chargeTips !== null) money.declaredTips = C.declaredFrom(money.chargeTips, money.tipShare);
    if (money.declaredTips === null && wiz.ocr) return (err.textContent = 'Declared Tips wasn\'t found on the photo. Please type it (or Charge Tips and Tipshare). Use 0 if there were none.');
    if (money.declaredTips === null) money.declaredTips = 0; // e.g. babysitting: no slip tips
    const slip = Object.assign({}, wiz.draft, money, {
      date: fSlip.date.value, job: fSlip.job.value.trim(), timeIn: fSlip.timeIn.value, timeOut: fSlip.timeOut.value, hours, hoursWeek, breakMinutes,
    });
    delete slip.slipHours;
    if (banquet) {
      // tips only: the time is already on your own clock-out, and its week total is the banquet account's
      Object.assign(slip, { banquet: true, shareCount, slipHours: hours, hours: 0, hoursWeek: null, breakMinutes: 0, otHours: 0, otManual: false });
      if (wiz.editing && slip.date !== (Store.get(slip.id) || {}).date) slip.dateConfirmed = true; // you moved it yourself: leave it there
      delete slip.overlapIds;
    } else { delete slip.banquet; delete slip.shareCount; }
    if (fSlip.tipShareCash.checked) slip.tipShareCash = true; else delete slip.tipShareCash;
    if (wiz.editing) {
      // a shift that shares time with another keeps giving up that time
      const partners = banquet ? [] : (slip.overlapIds || []).map(id => Store.get(id)).filter(Boolean);
      if (partners.length) { slip.slipHours = hours; slip.hours = C.countedHours(slip, partners); }
    } else {
      // overlapping a saved shift? Never count anything twice: you choose what this slip is
      const cmp = C.compareToSaved(slip, Store.all());
      if (cmp.action === 'skip') return (err.textContent = `You already saved this shift (${shiftLabel(cmp.matches[0])}, ${C.money(C.shiftPay(cmp.matches[0]).total)}). Tap ${$('#cancel-btn').textContent} instead.`);
      if (cmp.action === 'new') { wiz.overlap = null; $('#dup-note').hidden = true; delete slip.overlapIds; }
      else {
        const ids = cmp.matches.map(x => x.id);
        if (!wiz.overlap || ids.join() !== wiz.overlap.ids.join()) {
          wiz.overlap = { ids, choice: cmp.suggest };
          renderOverlap();
          $('#dup-note').scrollIntoView({ block: 'center' });
          return (err.textContent = 'These times overlap a shift you already saved. Choose what this slip is (above), then tap Next.');
        }
        const choice = wiz.overlap.choice, old = cmp.matches;
        if (choice === 'skip') return skipThis('Not saved: it was already counted');
        wiz.shrinkIds = [];
        delete slip.overlapIds;
        slip.jobId = old[0].jobId;
        if (choice === 'replace' && slip.cashTips == null) {
          // keep the cash, tip in and break you typed for the shift(s) being replaced
          const add = k => old.some(x => C.num(x[k]) !== null) ? C.round2(old.reduce((t, x) => t + (C.num(x[k]) || 0), 0)) : undefined;
          slip.cashTips = add('cashTips'); slip.tipIn = add('tipIn');
          if (!breakMinutes) slip.breakMinutes = old.reduce((t, x) => t + (x.breakMinutes || 0), 0);
        }
        if (choice === 'extra' && !banquet) {
          // extra tips during a shift (banquet, party): the shorter one gives up the shared time
          const split = C.splitOverlap(slip, old);
          wiz.shrinkIds = split.shrink;
          if (split.own.length) {
            slip.overlapIds = split.own; slip.slipHours = hours;
            slip.hours = C.countedHours(slip, split.own.map(id => Store.get(id)));
            if (breakMinutes / 60 > slip.hours) slip.breakMinutes = 0; // the break was taken on the other shift
          }
        }
      }
    }
    wiz.draft = slip;
    goStep('cash'); // ALWAYS ask for cash right after the card tips
  });

  fCash.addEventListener('submit', e => {
    e.preventDefault();
    const raw = fCash.cashTips.value.trim();
    const v = C.num(raw);
    if (raw === '' || v === null || v < 0) return ($('#cash-error').textContent = 'Please enter your cash tips. Enter 0 if none (or if they are already on the slip).');
    wiz.draft.cashTips = C.round2(v);
    goStep('wage');
  });

  fWage.addEventListener('submit', e => {
    e.preventDefault();
    const raw = fWage.wage.value.trim();
    const v = C.num(raw);
    if (raw === '' || v === null || v < 0) return ($('#wage-error').textContent = 'Please enter your hourly wage (for example 16.80).');
    wiz.draft.wage = C.round2(v);
    wiz.draft.note = fWage.note.value.trim();
    const paid = C.paidHours(wiz.draft);
    const ot = fWage.otHours.value.trim() === '' ? 0 : C.parseHours(fWage.otHours.value);
    if (ot === null || ot < 0 || ot > paid + 0.001) return ($('#wage-error').textContent = `Overtime hours should be between 0:00 and ${C.formatHM(paid)} (the paid hours).`);
    wiz.draft.otHours = Math.min(ot, paid);
    goStep('review');
  });

  // ── real hourly (real.js): after taxes and gas, for all the time work takes ──
  const car = () => Object.assign({}, Store.settings().car, { priceOn: self.TipGas.priceOn });
  const mins = h => C.formatHoursLong(h);
  /** What the unpaid time is made of: "drive 40m, getting ready 30m". */
  const unpaidText = d => [d.drive && `driving ${mins(d.drive)}`, d.ready && `getting ready ${mins(d.ready)}`, d.breaks && `breaks ${mins(d.breaks)}`].filter(Boolean).join(', ');
  /** A shift's own real hourly. On a double, what's shared that day is split (the whole day's is on the calendar). */
  function realHTML(s, rate) {
    const job = jobOf(s);
    if (!R.isSetUp(job)) return '';
    const gone = current === 'add' && wiz.overlap && wiz.overlap.choice === 'replace' ? wiz.overlap.ids : [];
    const day = Store.all().filter(x => x.date === s.date && x.jobId === s.jobId && x.id !== s.id && !gone.includes(x.id)).concat(s);
    const d = R.shiftPart(s, day, job, car(), C.summarize([s], rate, isTaxed).kept);
    if (!d || d.hourly === null) return '';
    const split = [d.sharing > 1 && d.drive && 'the drive', d.shifts > 1 && d.ready && 'getting ready'].filter(Boolean).join(' and ');
    const asks = R.gapsBetween(day).filter(g => g.ask).map(g => {
      const btn = (home, text) => `<button type="button" data-action="went-home" data-homeid="${esc(g.shift.id || '')}" data-home="${home ? 1 : 0}" aria-pressed="${g.home === home}" class="${g.home === home ? 'active' : ''}">${text}</button>`;
      return `<div class="went-home"><span>${mins(g.minutes / 60)} between shifts. Went home?</span><div class="seg">${btn(true, 'Yes')}${btn(false, 'No')}</div></div>`;
    }).join('');
    return `<div class="real-box"><div class="kv"><span>Real hourly ≈${d.shifts > 1 ? ' <small>(this shift)</small>' : ''}</span><b>${C.money(d.hourly)}</b></div>
      <p class="hint small">${C.money(d.kept)} kept${d.gas ? ` − ${C.money(d.gas)} gas` : ''} ÷ ${mins(d.paid + d.unpaid)}: ${mins(d.paid)} paid${d.unpaid ? ` + ${mins(d.unpaid)} unpaid (${unpaidText(d)})` : ''}.${split ? ` ${split[0].toUpperCase() + split.slice(1)} ${split.includes(' and ') ? 'are' : 'is'} split between your ${d.shifts} shifts that day.` : ''}</p>${asks}</div>`;
  }
  /** Yes/No tapped: saved on the later shift, which may be the one being added right now. */
  function setWentHome(id, home) {
    if (current === 'add' && (!id || id === wiz.draft.id)) wiz.draft.wentHome = home;
    else { const m = Store.get(id); if (!m) return; Store.upsert(Object.assign({}, m, { wentHome: home })); }
    if (current === 'add') return renderReview();
    renderDetail();
    if (current === 'charts') renderCharts();
    if (current === 'calendar') renderCalendar(); // the day's real hourly is up there too
  }

  function breakdownHTML(s) {
    const p = C.shiftPay(s);
    const flags = C.shiftFlags(s);
    const info = deductionInfo();
    const job = jobOf(s);
    const a = C.afterDeductions(s, info.rate, job.payroll !== false);
    const brk = p.breakHours ? ` after a ${Math.round(p.breakHours * 60)}m break` : '';
    const w = C.num(s.wage) || 0;
    const wageText = p.otHours
      ? `${C.formatHoursLong(p.regularHours)} × ${C.money(w)}${p.multiplier !== 1 ? ` × ${p.multiplier}` : ''} + ${C.formatHoursLong(p.otHours)} overtime × ${C.money(w * C.OT_RATE)}`
      : `${C.formatHoursLong(p.hours)}${brk} × ${C.money(w)}${p.multiplier !== 1 ? ` × ${p.multiplier}` : ''}`;
    return `
      <div class="hero"><div class="big-num">${C.money(p.total)}</div><div>total pay · <b>${p.effectiveHourly === null ? '—' : C.money(p.effectiveHourly) + ' an hour'}</b></div>
        ${a ? `<div class="kept-line">you keep about <b>${C.money(a.kept)}</b> after taxes</div>` : ''}</div>
      <table class="breakdown">
        ${s.tipShareCash
          ? `<tr><td>Charge Tips <small>(tip share ${C.money(C.num(s.tipShare) || 0)} paid in cash${p.share > 1 ? `, your part ${C.money(p.tipShareCash)}` : ''}, so not taken out${p.share > 1 ? `; ${C.money(C.slipTips(s))} split ${p.share} ways` : ''})</small></td><td>${C.money(p.declared)}</td></tr>`
          : `<tr><td>Declared Tips <small>(Charge ${C.money(C.num(s.chargeTips) || 0)} − Tipshare ${C.money(C.num(s.tipShare) || 0)}${p.share > 1 ? `, ${C.money(C.num(s.declaredTips))} split ${p.share} ways` : ''})</small></td><td>${C.money(p.declared)}</td></tr>`}
        <tr><td>+ Cash tips${s.tipShareCash ? ' <small>(kept, after paying the tip share)</small>' : ''}</td><td>${C.money(p.cash)}</td></tr>
        ${p.tipIn ? `<tr><td>+ Tip in</td><td>${C.money(p.tipIn)}</td></tr>` : ''}
        <tr class="sub"><td>= Take-home tips</td><td>${C.money(p.takeHomeTips)}</td></tr>
        <tr><td>+ Wages <small>(${wageText})</small></td><td>${C.money(p.wages)}</td></tr>
        <tr class="total"><td>= Total pay</td><td>${C.money(p.total)}</td></tr>
        <tr><td>÷ ${C.formatHoursLong(p.hours)} = Effective pay per hour</td><td>${p.effectiveHourly === null ? '—' : C.money(p.effectiveHourly)}</td></tr>
        ${a && !a.payroll ? `<tr><td>− Taxes <small>(${esc(job.name)} isn't paid through payroll, so nothing is taken out)</small></td><td>$0.00</td></tr>` : ''}
        ${a && a.payroll ? `<tr><td>− Taxes &amp; deductions <small>(${C.percent(a.rate)} of wages + Declared Tips${p.tipIn ? ' + tip in' : ''}, ${C.money(a.taxed)}${p.cash ? `; your ${C.money(p.cash)} cash isn't taxed` : ''}; ${info.source === 'paystubs' ? 'from your paystubs' : 'tax estimate'})</small></td><td>−${C.money(a.deductions)}</td></tr>` : ''}
        ${a ? `
        <tr class="kept"><td>= You keep (estimate)</td><td>${C.money(a.kept)}</td></tr>
        <tr><td>Kept per hour</td><td>${a.keptHourly === null ? '—' : C.money(a.keptHourly)}</td></tr>` : ''}
      </table>
      ${realHTML(s, info.rate)}
      ${flags.map(f => `<p class="notice warn">⚠️ ${esc(f)}</p>`).join('')}
      <div class="kv"><span>Date</span><b>${prettyDate(s.date, true)}</b></div>
      <div class="kv"><span>Job</span><b>${esc(job.name)}</b></div>
      ${(pp => pp ? `<div class="kv"><span>Payday</span><b>${prettyDate(pp.payday)} <small>(pay period ${prettyDate(pp.from)} – ${prettyDate(pp.to)})</small></b></div>` : '')(C.payPeriodFor(s.date, job.pay))}
      ${s.job ? `<div class="kv"><span>Position</span><b>${esc(s.job)}</b></div>` : ''}
      ${s.timeIn || s.timeOut ? `<div class="kv"><span>Time</span><b>${prettyTime(s.timeIn)} – ${prettyTime(s.timeOut)}</b></div>` : ''}
      ${s.banquet ? `<p class="notice">🍽️ Banquet checkout: tips only${p.share > 1 ? `, your part of a ${p.share}-way split` : ''}. Its ${C.formatHM(C.slipHoursOf(s) || 0)} isn't counted, since you were on your own clock then. ${p.share > 1 ? 'Payroll may round your half a cent differently.' : ''}</p>` : ''}
      ${!s.banquet && C.num(s.slipHours) !== null && Math.abs(C.num(s.slipHours) - C.num(s.hours)) > 0.001 ? `<p class="notice">Hours: ${C.formatHM(C.num(s.slipHours))} on the slip, <b>${C.formatHM(C.num(s.hours))} counted</b>. You were already on the clock for your ${(s.overlapIds || []).map(id => Store.get(id) || (wiz.draft.id === id ? wiz.draft : null)).filter(Boolean).map(x => esc(shiftLabel(x))).join(' and ') || 'other'} shift then, so that time isn't counted twice.</p>` : ''}
      ${C.num(s.sales) !== null ? `<div class="kv"><span>Sales</span><b>${C.money(C.num(s.sales))}</b></div>` : ''}
      ${C.num(s.carryOver) ? `<div class="kv"><span>Carry Over Tips</span><b>${C.money(C.num(s.carryOver))}</b></div>` : ''}
      ${s.note ? `<div class="kv"><span>Note</span><b>${esc(s.note)}</b></div>` : ''}`;
  }

  function renderReview() { $('#review').innerHTML = breakdownHTML(wiz.draft); }

  function save() {
    const editing = wiz.editing;
    const ov = !editing && wiz.overlap ? wiz.overlap : null;
    // this slip covers shifts saved before (e.g. a lunch slip, now on the lunch + dinner sheet): replace them
    const replaced = ov && ov.choice === 'replace' ? ov.ids.map(id => Store.get(id)).filter(Boolean) : [];
    for (const r of replaced) Store.remove(r.id);
    const s = Store.upsert(wiz.draft);
    // extra tips during a longer shift saved before: that shift now gives up the shared time instead
    for (const id of wiz.shrinkIds) {
      const m = Store.get(id);
      if (!m) continue;
      Store.upsert(Object.assign({}, m, { slipHours: C.slipHoursOf(m), overlapIds: Array.from(new Set((m.overlapIds || []).concat(s.id))) }));
    }
    recalcOverlaps(s.date);
    const moved = repairBanquetDates(true);
    for (const r of replaced) if (r.jobId !== s.jobId) recalcOvertime(r.jobId);
    if (wiz.prevJobId && wiz.prevJobId !== s.jobId) recalcOvertime(wiz.prevJobId);
    recalcOvertime(s.jobId);
    if (!editing) { // editing an old shift never changes the job's wage
      Store.setSetting('lastJobId', s.jobId);
      Store.upsertJob({ id: s.jobId, wage: s.wage });
    }
    calMonth = s.date.slice(0, 7); calDay = null; // the calendar opens on that month, whole-month view
    wiz.editing = false;
    const movedText = moved.length ? ` Also moved ${moved.join(', ')}.` : '';
    if (inBatch()) { batch.saved++; batch.moved.push(...moved); return nextInBatch('Saved: ' + C.money(C.shiftPay(Store.get(s.id)).total) + movedText); }
    endBatch();
    toast(editing ? 'Shift updated' : (replaced.length ? 'Shift saved in place of the one already there: ' : ov && ov.choice === 'extra' ? 'Extra tips saved, time not counted twice: ' : 'Shift saved: ') + C.money(C.shiftPay(Store.get(s.id)).total) + movedText);
    show('home');
  }

  function back() {
    const i = STEPS.indexOf(wiz.step);
    if (i <= 0 || (wiz.editing && wiz.step === 'slip')) return show('home');
    goStep(STEPS[i - 1]);
  }

  // ── photo reading: one or several photos ───────────────────────────────
  // Photos are read one after another in the background; you review them in order.
  // One photo can hold several shifts (a double: lunch + dinner on one checkout sheet);
  // each is reviewed on its own. A shift that's already saved is skipped, never added twice.
  const batch = { files: [], reads: [], index: 0, part: 0, shifts: [], saved: 0, skipped: [], moved: [] };

  function endBatch() { Object.assign(batch, { files: [], reads: [], index: 0, part: 0, shifts: [], saved: 0, skipped: [], moved: [] }); }
  const inBatch = () => batch.files.length > 1 || batch.shifts.length > 1;
  const isLastInBatch = () => batch.index >= batch.files.length - 1 && batch.part >= batch.shifts.length - 1;
  const shiftLabel = s => prettyDate(s.date) + (s.timeIn ? ' ' + prettyTime(s.timeIn) + (s.timeOut ? '–' + prettyTime(s.timeOut) : '') : '');

  function onProgress(i, m) {
    if (i !== batch.index || $('#ocr-status').hidden) return;
    const n = batch.files.length, of = n > 1 ? ` ${i + 1} of ${n}` : '';
    if (m.status === 'second look') $('#ocr-msg').textContent = `Taking a second look at slip${of}…`;
    else if (m.status === 'recognizing text') {
      $('#ocr-msg').textContent = `Reading slip${of}…`;
      $('#ocr-bar').style.width = Math.round(10 + m.progress * 90) + '%';
    }
  }

  function startPhotos(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    $('#photo-camera').value = ''; $('#photo-library').value = '';
    if (!files.length) return;
    endBatch();
    batch.files = files;
    let chain = Promise.resolve();
    batch.reads = files.map((file, i) => {
      const p = chain.then(() => self.SlipOCR.readSlip(file, m => onProgress(i, m)));
      chain = p.catch(() => {});
      return p;
    });
    openBatchItem(0);
  }

  async function openBatchItem(i, part = 0) {
    batch.index = i; batch.part = part;
    if (!part) batch.shifts = [];
    const file = batch.files[i];
    resetDraft(null);
    if (current !== 'add') show('add');
    goStep('source');
    const box = $('#ocr-status'); box.hidden = false;
    $('#ocr-msg').textContent = 'Getting the reader ready (first time can take ~20 seconds)…';
    $('#ocr-bar').style.width = '5%';
    try {
      const res = await batch.reads[i];
      if (batch.index !== i || batch.files[i] !== file) return; // user moved on
      batch.shifts = res.shifts && res.shifts.length ? res.shifts : [res.parsed];
      // skip shifts that are already saved (same shift, or inside a longer saved one)
      for (; batch.part < batch.shifts.length; batch.part++) {
        const d = draftFrom(batch.shifts[batch.part]);
        const cmp = C.compareToSaved(d, Store.all());
        if (cmp.action === 'skip') { batch.skipped.push(shiftLabel(d)); continue; }
        if (cmp.action === 'overlap') wiz.overlap = { ids: cmp.matches.map(x => x.id), choice: cmp.suggest };
        return applyRead(res, file, batch.shifts[batch.part]);
      }
      batch.part = batch.shifts.length - 1;
      return nextInBatch();
    } catch (e) {
      console.error(e);
      toast('Could not read that photo. You can type the numbers instead.');
      wiz.draft.source = 'manual';
      fillSlipForm();
      goStep('slip');
    } finally {
      box.hidden = true;
    }
  }

  /** The slip's fields as shift fields. */
  function draftFrom(parsed) {
    const f = parsed.fields;
    return {
      date: pickDate(parsed),
      job: f.job || '', timeIn: f.timeIn || '', timeOut: f.timeOut || '',
      hours: f.hoursShift, hoursWeek: f.banquet ? null : f.hoursWeek, // a banquet account's week isn't yours
      sales: f.sales, chargeTips: f.chargeTips, tipShare: f.tipShare, declaredTips: f.declaredTips, carryOver: f.carryOver,
      banquet: !!f.banquet, shareCount: f.banquet ? 2 : undefined,
      source: 'photo',
    };
  }

  /**
   * The two reads of a photo disagreed on the date (a 5 read as a 6): go with the date that has a
   * saved shift during these times (e.g. the regular shift a banquet happened in). Still marked "check".
   */
  function pickDate(parsed) {
    const f = parsed.fields;
    if (!f.date) return today();
    // a year read wrong (2026 as 2028 or 2020): the slip can't be from the future or years ago
    const date = C.fixSlipYear(f.date, today()), alt = parsed.dateAlt && C.fixSlipYear(parsed.dateAlt, today());
    if (date !== f.date) { parsed.yearRead = f.date.slice(0, 4); parsed.found.date = 'check'; }
    return pickDay(Object.assign({}, parsed, { fields: Object.assign({}, f, { date }), dateAlt: alt }));
  }
  function pickDay(parsed) {
    const f = parsed.fields, alt = parsed.dateAlt;
    if (!alt || alt === f.date) return f.date;
    const s = { timeIn: f.timeIn, timeOut: f.timeOut };
    const busy = date => Store.all().some(x => x.date === date && C.overlapMinutes(Object.assign({ date }, s), x) > 0);
    return !busy(f.date) && busy(alt) ? alt : f.date;
  }

  function applyRead(res, file, parsed) {
    parsed = parsed || res.parsed;
    wiz.ocr = { text: res.text, parsed };
    const f = parsed.fields;
    Object.assign(wiz.draft, draftFrom(parsed));
    if (wiz.overlap) renderOverlap();
    wiz.declaredTouched = f.declaredTips !== null; wiz.hoursTouched = f.hoursShift !== null;
    fillSlipForm();
    const map = { hoursShift: 'hours' };
    for (const k of parsed.missing) {
      const name = map[k] || k;
      if (fSlip[name] && k !== 'hoursWeek' && k !== 'carryOver') mark(name, 'needs', 'not found');
    }
    for (const [k, how] of Object.entries(parsed.found)) {
      const name = map[k] || k;
      if (how === 'computed' && fSlip[name]) mark(name, 'computed', 'worked out');
      if (how === 'check' && fSlip[name]) mark(name, 'needs', k === 'date' && parsed.yearRead ? 'check: the year read as ' + parsed.yearRead
        : k === 'date' && parsed.dateAlt ? 'check: also read as ' + parsed.dateAlt.slice(5).replace('-', '/') : 'check this');
    }
    const img = $('#slip-thumb'); img.src = URL.createObjectURL(file); img.hidden = false;
    $('#raw-text').textContent = res.text; $('#raw-wrap').hidden = false;
    goStep('slip');
  }

  function nextInBatch(msg) {
    if (batch.part < batch.shifts.length - 1) {
      if (msg) toast(msg);
      return openBatchItem(batch.index, batch.part + 1);
    }
    if (batch.index < batch.files.length - 1) {
      if (msg) toast(msg);
      return openBatchItem(batch.index + 1);
    }
    const n = batch.files.length, saved = batch.saved, skipped = batch.skipped, many = inBatch(), movedB = batch.moved;
    endBatch();
    const dupText = (skipped.length ? ` Already saved, not added again: ${skipped.join(', ')}.` : '') + (movedB.length ? ` Moved ${movedB.join(', ')}.` : '');
    if (many) toast(`Done: saved ${saved} ${saved === 1 ? 'shift' : 'shifts'}${n > 1 ? ` from ${n} slips` : ''}.${dupText}`);
    else toast(saved ? msg || 'Saved' : dupText.trim() || 'Skipped');
    show('home');
  }

  $('#photo-camera').addEventListener('change', e => startPhotos(e.target.files));
  $('#photo-library').addEventListener('change', e => startPhotos(e.target.files));

  // ── calendar ───────────────────────────────────────────────────────────
  // calDay = the day tapped (its breakdown shows at the top), or null for the whole month
  let calMonth = today().slice(0, 7), calDay = null;
  function renderCalendar() {
    const [y, m] = calMonth.split('-').map(Number);
    const all = Store.all();
    $('#month-label').textContent = MONTHS[m - 1] + ' ' + y;
    // Tap the month to jump: only months with shifts, so one saved under the wrong year is easy to spot.
    const months = {};
    for (const s of all) months[s.date.slice(0, 7)] = (months[s.date.slice(0, 7)] || 0) + 1;
    for (const k of [calMonth, today().slice(0, 7)]) months[k] = months[k] || 0;
    $('#month-jump').innerHTML = Object.keys(months).sort().reverse().map(k => `<option value="${k}" ${k === calMonth ? 'selected' : ''}>${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)} (${months[k]} ${months[k] === 1 ? 'shift' : 'shifts'})</option>`).join('');
    const inMonth = all.filter(s => s.date.startsWith(calMonth));
    if (calDay && !calDay.startsWith(calMonth)) calDay = null;
    renderCalSummary(inMonth);
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const daysIn = new Date(y, m, 0).getDate();
    let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('');
    for (let i = 0; i < lead; i++) html += '<div class="day blank"></div>';
    for (let d = 1; d <= daysIn; d++) {
      const iso = calMonth + '-' + String(d).padStart(2, '0');
      const ds = inMonth.filter(s => s.date === iso);
      const cls = ['day', ds.length ? 'worked' : '', iso === today() ? 'today' : '', iso === calDay ? 'sel' : ''].join(' ');
      let inner = `<span class="n">${d}</span>`;
      if (ds.length) {
        const s = C.summarize(ds);
        inner += `<span class="amt">${C.money(s.total, { whole: true })}</span><span class="rate">${C.money(s.effectiveHourly, { whole: true })}/h</span>`;
      }
      html += `<button class="${cls}" data-day="${iso}">${inner}</button>`;
    }
    $('#cal').innerHTML = html;
    renderDay();
  }
  $('#month-jump').addEventListener('change', e => { calMonth = e.target.value; calDay = null; renderCalendar(); });
  /**
   * Above the calendar. No day picked: the month, then what you keep and the real hourly. A day tapped: a small two-line
   * breakdown of that day (total, hours, per hour; then what you keep and the real hourly). Tap again or ✕: month.
   */
  function renderCalSummary(inMonth) {
    const box = $('#month-summary');
    const list = calDay ? inMonth.filter(s => s.date === calDay) : inMonth;
    const sum = C.summarize(list, rate(), isTaxed);
    const perHour = sum.effectiveHourly === null ? '—' : C.money(sum.effectiveHourly) + '/hr';
    // Real: only when every job in the list has its drive filled in
    const keepLine = kept => {
      const real = list.every(s => R.isSetUp(jobOf(s))) ? R.realPay(list, Store.jobs(), car(), kept).hourly : null;
      return `<div class="cs-sub">${[kept !== null && `Keep ≈ <b class="kept">${C.money(kept)}</b>`, real !== null && `Real ≈ <b>${C.money(real)}/hr</b>`].filter(Boolean).join(' · ')}</div>`;
    };
    box.classList.toggle('day-mode', !!calDay);
    if (!calDay) {
      box.innerHTML = list.length
        ? `<b>${C.money(sum.total)}</b> earned · ${sum.count} ${sum.count === 1 ? 'shift' : 'shifts'} · ${C.formatHoursLong(sum.hours)} · <b>${perHour}</b>${keepLine(totals(list).kept)}` // kept as on Home and Stats
        : 'No shifts this month.';
      return;
    }
    const close = '<button class="cs-close" data-action="cal-month" aria-label="Show the whole month">✕</button>';
    if (!list.length) { box.innerHTML = `<div class="cs-top"><span><b>${prettyDate(calDay)}</b> · no shift saved</span>${close}</div>`; return; }
    box.innerHTML = `<div data-action="open-day"><div class="cs-top"><span><b>${prettyDate(calDay)}</b> · <b>${C.money(sum.total)}</b> · ${C.formatHoursLong(sum.hours)} · <b>${perHour}</b></span>${close}</div>
      ${keepLine(sum.kept)}</div>`;
  }

  function renderDay() {
    const [y, m] = calMonth.split('-').map(Number);
    const ds = calDay ? dayShifts(calDay) : Store.all().filter(s => s.date.startsWith(calMonth));
    $('#day-label').innerHTML = `<span>${calDay ? prettyDate(calDay, true) : `All shifts in ${MONTHS[m - 1]}`}</span>${calDay && ds.length > 1 ? `<button class="open-day" data-action="open-day">Open all ${ds.length} ›</button>` : ''}`;
    $('#day-shifts').innerHTML = ds.length ? ds.map(shiftRow).join('') : `<li class="empty">${calDay ? 'No shift saved for this day.' : 'No shifts this month.'}</li>`;
  }

  // ── stats: totals for a week / month / year / custom range ─────────────
  const stats = { period: 'month', anchor: today(), from: null, to: null, job: 'all' };
  const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const addDays = (iso, n) => { const d = C.parseISODate(iso); d.setDate(d.getDate() + n); return C.toISODate(d); };
  const md = iso => { const d = C.parseISODate(iso); return (d.getMonth() + 1) + '/' + d.getDate(); };
  const nice = iso => { const d = C.parseISODate(iso); return SHORT_MONTHS[d.getMonth()] + ' ' + d.getDate(); };

  function statsRange() {
    const a = C.parseISODate(stats.anchor), y = a.getFullYear(), m = a.getMonth();
    if (stats.period === 'week') { const f = C.weekStart(stats.anchor, weekStartDay()), t = addDays(f, 6); return { from: f, to: t, label: `${nice(f)} – ${nice(t)}, ${C.parseISODate(t).getFullYear()}` }; }
    if (stats.period === 'month') return { from: C.toISODate(new Date(y, m, 1)), to: C.toISODate(new Date(y, m + 1, 0)), label: MONTHS[m] + ' ' + y };
    if (stats.period === 'year') return { from: y + '-01-01', to: y + '-12-31', label: String(y) };
    const to = stats.to || today(), from = stats.from || addDays(to, -29);
    return from <= to ? { from, to, label: `${nice(from)} – ${nice(to)}` } : { from: to, to: from, label: `${nice(to)} – ${nice(from)}` };
  }

  /** Buckets for the "total pay over time" chart: days, weeks or months. */
  function statsTimeline(range, list) {
    const days = Math.round((C.parseISODate(range.to) - C.parseISODate(range.from)) / 864e5) + 1;
    const buckets = [];
    if (stats.period === 'week' || (stats.period === 'custom' && days <= 14)) {
      for (let d = range.from; d <= range.to; d = addDays(d, 1)) {
        buckets.push({ label: WEEKDAY[C.parseISODate(d).getDay()], sub: md(d), long: prettyDate(d), shifts: list.filter(s => s.date === d) });
      }
      return { title: 'Total pay each day', sub: 'Wages + tips', unit: 'day', buckets };
    }
    if (stats.period === 'month' || (stats.period === 'custom' && days <= 120)) {
      for (let w = C.weekStart(range.from, weekStartDay()); w <= range.to; w = addDays(w, 7)) {
        buckets.push({ label: md(w), sub: '', long: nice(w), shifts: list.filter(s => C.weekStart(s.date, weekStartDay()) === w) });
      }
      return { title: 'Total pay each week', sub: 'Wages + tips, weeks starting ' + WEEKDAY_LONG[weekStartDay()], unit: 'week', buckets };
    }
    const start = C.parseISODate(range.from);
    for (let d = new Date(start.getFullYear(), start.getMonth(), 1); C.toISODate(d) <= range.to; d.setMonth(d.getMonth() + 1)) {
      const key = C.toISODate(d).slice(0, 7);
      buckets.push({ label: SHORT_MONTHS[d.getMonth()], sub: '', long: MONTHS[d.getMonth()], shifts: list.filter(s => s.date.startsWith(key)) });
    }
    return { title: 'Total pay each month', sub: 'Wages + tips', unit: 'month', buckets };
  }

  function renderCharts() {
    $$('#period button').forEach(b => b.classList.toggle('active', b.dataset.period === stats.period));
    const range = statsRange();
    $('#period-label').textContent = range.label;
    $('#period-nav').hidden = stats.period === 'custom';
    $('#custom-range').hidden = stats.period !== 'custom';
    if (stats.period === 'custom') { $('#range-from').value = range.from; $('#range-to').value = range.to; }
    const jobs = Store.jobs();
    if (stats.job !== 'all' && !jobs.some(j => j.id === stats.job)) stats.job = 'all';
    $('.job-filter').hidden = jobs.length < 2;
    $('#job-filter').innerHTML = '<option value="all">All jobs</option>' + jobs.map(j => `<option value="${esc(j.id)}">${esc(j.name)}</option>`).join('');
    $('#job-filter').value = stats.job;

    const list = Store.all().filter(s => s.date >= range.from && s.date <= range.to && (stats.job === 'all' || s.jobId === stats.job));
    const info = deductionInfo();
    const t = totals(list, info.rate);
    const row = (label, v, cls = '') => `<div class="kv ${cls}"><span>${label}</span><b>${v}</b></div>`;
    const byJob = stats.job === 'all' ? jobTotals(list, info.rate) : [];
    const perJob = key => byJob.map(j => row(esc(j.name), C.money(j.t[key]), 'sub')).join('');
    $('#totals').innerHTML = !list.length ? '<p class="hint">No shifts in this period.</p>' : `
      <h3>Totals</h3><div class="big-num">${C.money(t.total)}</div><p class="hint small">total pay (wages + tips) from ${t.count} ${t.count === 1 ? 'shift' : 'shifts'}</p>
      ${row('On paychecks <small>(wages + Declared Tips' + (t.tipIn ? ' + tip in' : '') + ')</small>', C.money(t.onCheck))}
      ${perJob('onCheck')}
      ${row('+ Cash tips <small>(already in hand)</small>', C.money(t.cash))}
      ${t.extra ? row('+ Extra on your checks ≈ <small>(schedule-change pay, from your paystubs)</small>', C.money(t.extra)) : ''}
      ${row('Paychecks after taxes ≈', C.money(t.onCheckKept))}
      ${perJob('onCheckKept')}
      ${row('You keep after taxes ≈', C.money(t.kept), 'kept')}
      ${row('Pay per hour', t.effectiveHourly === null ? '—' : C.money(t.effectiveHourly))}
      ${realRows(list, info.rate, row)}
      ${row('Hours worked', C.formatHoursLong(t.hours))}
      ${t.otHours ? row('Overtime hours (paid 1.5×)', C.formatHoursLong(t.otHours)) : ''}
      ${row('Wages', C.money(t.wages))}
      ${row('Take-home tips', C.money(t.tips))}
      ${t.chargeTips ? row('Card tips (Charge Tips)', C.money(t.chargeTips), 'sub') : ''}
      ${t.tipShare ? row('Tipshare (tip out)', '−' + C.money(t.tipShare), 'sub') : ''}
      ${row('Declared Tips', C.money(t.declared), 'sub')}
      ${row('Cash tips', C.money(t.cash), 'sub')}
      ${t.tipIn ? row('Tip in', C.money(t.tipIn), 'sub') : ''}
      ${t.sales ? row('Sales', C.money(t.sales)) : ''}`;
    renderExpect();
    renderByLength(info.rate);
    self.TipCharts.render($('#charts'), list, statsTimeline(range, list));
  }
  /** Real hourly on Stats, for the jobs whose drive is filled in. */
  function realRows(list, r, row) {
    const jobs = Store.jobs().filter(R.isSetUp), names = Array.from(new Set(list.map(s => jobOf(s).id)));
    const real = xs => R.realPay(xs, jobs, car(), totals(xs, r).kept);
    const on = jobs.filter(j => names.includes(j.id));
    if (!on.length) return '<p class="hint small">Want your real hourly, with taxes, gas and unpaid time counted? <a href="#" data-goto="settings">Add your drive to a job</a>.</p>';
    const d = real(list.filter(s => on.some(j => j.id === s.jobId)));
    if (d.hourly === null) return '';
    const only = on.length < names.length ? `; ${on.map(j => esc(j.name)).join(', ')} only` : '';
    return row(`Real hourly ≈ <small>(after taxes and gas, unpaid time counted${only})</small>`, C.money(d.hourly), 'kept') +
      (on.length > 1 ? on.map(j => ({ j, x: real(list.filter(s => s.jobId === j.id)) })).filter(o => o.x.hourly !== null).map(o => row(esc(o.j.name), C.money(o.x.hourly), 'sub')).join('') : '') +
      row(`Unpaid time <small>(${unpaidText(d) || 'none'})</small>`, mins(d.unpaid), 'sub') +
      (d.gas ? row(`Gas to work <small>(${d.trips} round ${d.trips === 1 ? 'trip' : 'trips'})</small>`, C.money(d.gas), 'sub') : '');
  }

  /** Short or long shifts: real hourly by length, one job at a time, from every shift logged (not just this period). */
  function renderByLength(r) {
    const all = Store.all(), n = j => Store.shiftCount(j.id);
    const jobs = Store.jobs().filter(j => R.isSetUp(j) && n(j) && (stats.job === 'all' || j.id === stats.job)).sort((a, b) => n(b) - n(a));
    const box = $('#by-length'), job = jobs[0];
    if (!job) { box.innerHTML = ''; return; }
    const groups = R.byLength(all, job, car(), r), ready = groups.filter(g => g.hourly !== null);
    const bars = groups.map(g => ({ label: g.label, sub: `${g.count} ${g.count === 1 ? 'day' : 'days'}${g.hourly === null ? ', need ' + R.ENOUGH : ''}`, value: g.hourly === null ? null : Math.max(0, g.hourly), text: g.hourly === null ? '' : C.money(g.hourly) }));
    let take = `Not enough yet to compare. Each length needs at least ${R.ENOUGH} days.`;
    if (ready.length > 1) {
      const a = ready[0], b = ready[ready.length - 1], diff = C.round2(a.hourly - b.hourly);
      take = Math.abs(diff) < 1 ? `Days ${a.words} and ${b.words} pay you about the same for your time.`
        : `Days ${a.words} pay you about ${C.money(Math.abs(diff))} an hour ${diff < 0 ? 'less' : 'more'} than days ${b.words}.`;
    }
    box.innerHTML = `<div class="card chart"><h3>Short or long shifts</h3>
      <p class="chart-sub">Typical real hourly${multiJob() ? ' at ' + esc(job.name) : ''}, by hours worked that day. All your shifts, not just this period; a double is one day.${jobs.length > 1 ? ' Pick a job above to see another.' : ''}</p>
      ${self.TipCharts.barSVG(bars)}<p class="takeaway">${esc(take)}</p></div>`;
  }

  // ── "Should I pick up a shift?": slow / typical / good, from past shifts like it ──
  function renderExpect() {
    const jobs = Store.jobs(), sel = $('#expect-job'), was = sel.value;
    sel.innerHTML = jobs.map(j => `<option value="${esc(j.id)}">${esc(j.name)}</option>`).join('');
    sel.value = jobs.some(j => j.id === was) ? was : Store.defaultJob().id;
    $('#expect-job-wrap').hidden = jobs.length < 2;
    const job = Store.job(sel.value), day = $('#expect-day').value, part = $('#expect-part').value, raw = $('#expect-hours').value.trim();
    const box = $('#expect-result'), typed = raw ? C.parseHours(raw) : null;
    if (raw && !(typed > 0 && typed <= 24)) { box.innerHTML = '<p class="error">Enter hours like 5 or 5:30.</p>'; return; }
    const e = R.expect(Store.all(), job, car(), rate(), { day: day === '' ? null : Number(day), part, hours: typed });
    $('#expect-hours').placeholder = e.hours ? C.formatHM(e.hours) : '5:00';
    if (e.status === 'hours') { box.innerHTML = `<p class="hint">No ${esc(job.name)} shifts logged yet. Type the hours to see what it pays.</p>`; return; }
    if (e.status === 'few') { box.innerHTML = `<p class="hint">Needs at least ${R.ENOUGH} ${esc(job.name)} shifts to give a fair range. You have ${e.count}.</p>`; return; }
    const g = e.group, label = [g.day === null ? '' : WEEKDAY_LONG[g.day], g.part || ''].filter(Boolean).join(' ');
    const len = R.LENGTHS.find(l => l.key === g.len);
    const wider = (day !== '' && g.day === null) || (part && !g.part) || (typed && !g.len);
    const set = R.isSetUp(job), names = { slow: 'Slow', typical: e.range ? 'Typical' : 'Pays', good: 'Good' };
    box.innerHTML = `<div class="expect-row${e.rows.length === 1 ? ' one' : ''}">${e.rows.map(x => `<div class="${x.key}"><small>${names[x.key]}</small><b>${C.money(x.hourly)}<i>/hr</i></b><small>keep ${C.money(x.kept, { whole: true })}</small></div>`).join('')}</div>
      <p class="hint small">${set ? 'Real hourly: after taxes and gas, with your unpaid time counted' : 'After taxes'}, for ${mins(e.hours)}. ${e.range
        ? `From your last ${e.count} ${esc(label ? label + ' shifts' : 'shifts')}${len ? ' ' + len.words : ''}${wider ? ' (not enough shifts exactly like this one yet)' : ''}. About 1 in 5 pays less than “slow” and 1 in 5 more than “good”.`
        : 'This job pays by the hour, so there\'s no range.'}${set ? '' : ` <a href="#" data-goto="settings">Add your drive</a> to count that too.`}</p>`;
  }
  for (const id of ['#expect-job', '#expect-day', '#expect-part']) $(id).addEventListener('change', renderExpect);
  $('#expect-hours').addEventListener('input', renderExpect);
  $('#week-start').addEventListener('change', e => {
    Store.setSetting('weekStartDay', Number(e.target.value));
    for (const j of Store.jobs()) recalcOvertime(j.id);
    toast('Workweek starts on ' + e.target.selectedOptions[0].textContent + '. Overtime updated.');
  });
  $('#job-filter').addEventListener('change', e => { stats.job = e.target.value; renderCharts(); });
  $('#range-from').addEventListener('change', e => { stats.from = e.target.value || null; renderCharts(); });
  $('#range-to').addEventListener('change', e => { stats.to = e.target.value || null; renderCharts(); });

  // ── settings / backup ──────────────────────────────────────────────────
  function renderSettings() {
    const st = Store.settings();
    renderJobs();
    renderCar();
    $('#week-start').value = String(weekStartDay());
    const n = Store.all().length;
    $('#backup-status').textContent = `${n} ${n === 1 ? 'shift' : 'shifts'} saved on this phone. ` +
      (st.lastBackup ? 'Last backup: ' + new Date(st.lastBackup).toLocaleDateString() + '.' : 'No backup saved yet.');
    $('#app-version').textContent = 'Tip Tracker ' + APP_VERSION;
    renderDeductions();
    renderBudget();
  }

  // ── budget app connection (budget.js) ──
  function renderBudget() {
    const b = Budget.status(), box = $('#budget-status'), n = b ? Object.keys(b.sent).length : 0;
    $('#form-budget').hidden = !!b; $('#budget-sync').hidden = !b; $('#budget-off').hidden = !b; box.hidden = !b;
    if (!b) return;
    box.className = 'check ' + (b.error ? 'warn' : 'ok');
    box.textContent = b.error ? b.error : !b.lastSync ? 'Connecting…'
      : `✅ Connected. Cash tips from ${n} ${n === 1 ? 'shift' : 'shifts'} sent. Last: ${new Date(b.lastSync).toLocaleString()}.`;
  }
  Budget.onChange(renderBudget);
  $('#form-budget').addEventListener('submit', e => {
    e.preventDefault();
    const input = e.target.code;
    if (!Budget.connect(input.value)) return ($('#budget-error').textContent = 'That code doesn\'t look right. In the budget app, open Settings → Tip tracker and tap Copy connect code.');
    input.value = ''; $('#budget-error').textContent = '';
    renderBudget();
  });

  function renderJobs() {
    const jobs = Store.jobs();
    $('#job-list').innerHTML = jobs.map(j => {
      const n = Store.shiftCount(j.id);
      return `<li>
        <div class="row"><label>Job name <input type="text" data-job="${esc(j.id)}" data-field="name" value="${esc(j.name)}"></label>
          <label>Wage <span class="money-box">$<input type="text" inputmode="decimal" data-job="${esc(j.id)}" data-field="wage" value="${wageText(j.wage)}" placeholder="16.80"></span></label></div>
        <label class="check-row"><input type="checkbox" data-job="${esc(j.id)}" data-field="payroll" ${j.payroll !== false ? 'checked' : ''}> Paid through payroll (taxes taken out)</label>
        ${payScheduleHTML(j)}
        ${tripHTML(j)}
        <div class="job-foot"><span>${n} ${n === 1 ? 'shift' : 'shifts'}</span>${jobs.length > 1 && n === 0 ? `<button data-action="del-job" data-jobid="${esc(j.id)}">Remove</button>` : ''}</div>
      </li>`;
    }).join('');
  }

  /** The drive and getting ready, for the real hourly. Fields carry data-trip="<key>". */
  function tripHTML(j) {
    const t = j.trip || {}, box = (key, text, ph) => `<label>${text}<input type="text" inputmode="decimal" data-job="${esc(j.id)}" data-trip="${key}" value="${t[key] == null ? '' : esc(t[key])}" placeholder="${ph}" autocomplete="off"></label>`;
    return `<div class="trip"><b>Getting to work <small>(for your real hourly)</small></b><div class="trip-row">
      ${box('driveMin', 'Drive one way <small>(min)</small>', '20')}${box('miles', 'Miles one way', '8')}${box('readyMin', 'Getting ready <small>(min)</small>', '30')}</div></div>`;
  }
  function renderCar() {
    const c = car(), each = R.gasPerMile(c, today());
    for (const el of $$('[data-car]')) el.value = c[el.dataset.car] == null ? '' : c[el.dataset.car];
    $('#car-hint').textContent = each ? `About ${(each * 100).toFixed(1)}¢ of gas a mile, at about ${C.money(c.priceOn(today()))} a gallon. Each shift uses the West Coast average (without California) for its month.` : 'Fill this in to count gas. The gas price is filled in for you.';
  }
  document.addEventListener('change', e => {
    const el = e.target, trip = el.dataset && el.dataset.trip, carKey = el.dataset && el.dataset.car;
    if (!trip && !carKey) return;
    const old = trip ? Store.job(el.dataset.job).trip || {} : Store.settings().car || {}, key = trip || carKey;
    const v = C.num(el.value);
    if (el.value.trim() && (v === null || v < 0 || v > 600 || (key === 'mpg' && v === 0))) { toast('That number doesn\'t look right'); el.value = old[key] == null ? '' : old[key]; return; }
    const next = Object.assign({}, old, { [key]: v });
    if (trip) Store.upsertJob({ id: el.dataset.job, trip: next }); else Store.setSetting('car', next);
    renderCar();
    toast(trip && v !== null && next.driveMin == null ? 'Saved. Add your drive minutes too (0 if none) to see your real hourly.' : 'Saved');
  });

  /** The "when do you get paid" part of a job in Settings. Fields carry data-pay="<key>". */
  function payScheduleHTML(j) {
    const pay = j.pay || {}, id = esc(j.id), f = pay.freq || '';
    const opt = (v, text, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${text}</option>`;
    const days = cur => WEEKDAY_LONG.map((d, i) => opt(i, d, cur)).join('');
    let html = `<div class="pay-schedule"><label>When do you get paid?
      <select data-job="${id}" data-pay="freq">${opt('', 'Not set', f)}${opt('weekly', 'Every week', f)}${opt('biweekly', 'Every 2 weeks', f)}${opt('semimonthly', 'Twice a month (1st–15th, 16th–end)', f)}${opt('monthly', 'Once a month', f)}</select></label>`;
    if (f === 'weekly') html += `<label>Pay period starts on <select data-job="${id}" data-pay="startDay">${days(pay.startDay == null ? weekStartDay() : pay.startDay)}</select></label>`;
    if (f === 'biweekly') html += `<label>The first day of any one pay period <small>(look at a paystub's period start)</small>
      <input type="date" data-job="${id}" data-pay="anchor" value="${esc(pay.anchor || '')}"></label>`;
    if (f === 'weekly' || f === 'biweekly') {
      html += `<label>Payday</label><div class="inline"><select data-job="${id}" data-pay="payDay" aria-label="Payday">${days(pay.payDay == null ? 5 : pay.payDay)}</select>
        <select data-job="${id}" data-pay="payLagWeeks" aria-label="Which one">${opt(0, 'right after the period ends', pay.payLagWeeks || 0)}${opt(1, 'a week after that', pay.payLagWeeks || 0)}</select></div>`;
    }
    if (f === 'semimonthly' || f === 'monthly') html += `<label>Days from the end of the pay period to payday <small>(0 = paid on its last day)</small>
      <input type="text" inputmode="numeric" data-job="${id}" data-pay="payDelay" value="${pay.payDelay == null ? '' : esc(pay.payDelay)}" placeholder="5"></label>`;
    const last = C.payPeriodFor(today(), pay), prev = last && C.payPeriodFor(C.addDays(last.from, -1), pay);
    if (prev) html += `<p class="hint small example">Example: shifts from <b>${prettyDate(prev.from)} – ${prettyDate(prev.to)}</b> are paid on <b>${prettyDate(prev.payday)}</b>.</p>`;
    else if (f === 'biweekly') html += `<p class="hint small example">Pick the first day of a pay period to finish.</p>`;
    return html + '</div>';
  }
  document.addEventListener('change', e => {
    const el = e.target, id = el.dataset && el.dataset.job, key = el.dataset && el.dataset.pay;
    if (!id || !key) return;
    const job = Store.job(id), pay = Object.assign({}, job.pay || {});
    let v = el.value;
    if (key === 'freq') {
      if (!v) { Store.upsertJob({ id, pay: null }); renderJobs(); return toast(`${job.name}: pay schedule cleared`); }
      if (v === 'weekly' && pay.startDay == null) pay.startDay = weekStartDay();
      if ((v === 'weekly' || v === 'biweekly') && pay.payDay == null) pay.payDay = 5;
      if ((v === 'semimonthly' || v === 'monthly') && pay.payDelay == null) pay.payDelay = 5;
    } else if (key === 'payDelay') {
      const n = C.num(v);
      if (n === null || n < 0 || n > 31) { toast('Enter a number of days from 0 to 31'); el.value = pay.payDelay == null ? '' : pay.payDelay; return; }
      v = Math.round(n);
    } else if (key !== 'anchor') v = Number(v);
    pay[key] = v;
    Store.upsertJob({ id, pay });
    renderJobs();
    const p = C.payPeriodFor(today(), pay);
    toast(p ? `${job.name}: next payday ${prettyDate(C.paychecksAround(today(), pay).upcoming[0].payday)}` : `${job.name}: pay schedule saved`);
  });

  function renderDeductions() {
    const st = Store.settings();
    const stubs = (st.paystubs || []).slice().sort((x, y) => (y.date || '').localeCompare(x.date || ''));
    const info = deductionInfo(), e = info.est;
    let html = `<div class="big-num">${C.percent(info.rate)}</div>
      <div>of your wages and Declared Tips goes to taxes, ${info.source === 'paystubs'
        ? `based on <b>your paystubs</b> (${stubs.length}).`
        : '<b>estimated from the tax rules</b> (Oregon, single).'}</div>`;
    if (info.stubRate !== null) {
      html += `<div class="source-pick">
        <button data-action="use-source" data-source="rules" class="${info.source === 'rules' ? 'active' : ''}">Tax estimate<b>${C.percent(e.rate)}</b></button>
        <button data-action="use-source" data-source="paystubs" class="${info.source === 'paystubs' ? 'active' : ''}">My paystubs<b>${C.percent(info.stubRate)}</b></button></div>`;
      const gap = info.stubRate - e.rate;
      if (gap > 0.02) html += `<p class="hint small">Your checks take out more than your taxes are likely to be. The extra usually comes back as a refund at tax time, so the tax estimate is closer to what you really keep over the year.</p>`;
      else if (gap < -0.02) html += `<p class="hint small">Your checks take out less than the tax estimate, so you might owe a little at tax time.</p>`;
    }
    html += `<p class="hint small">Cash tips that aren't on your slip don't go through payroll, so they're counted in full. Jobs not paid through payroll (like babysitting) have nothing taken out here. A refund or bill at tax time isn't included.</p>`;
    $('#deduction-summary').innerHTML = html;

    const row = (label, v) => `<tr><td>${label}</td><td>${C.money(v, { whole: true })}</td></tr>`;
    $('#estimate-body').innerHTML = `
      <p class="hint small">Based on the pace of your shifts${e.shiftsUsed ? ` (${e.shiftsUsed} in the last 90 days)` : ' (no shifts yet, so only payroll taxes show)'}: about <b>${C.money(e.income, { whole: true })} a year</b> in wages + Declared Tips. ${e.taxYear} tax figures.</p>
      <table>
        ${row('Social Security + Medicare (7.65%)', e.fica)}
        ${row(`Federal income tax <small>(after the $${Math.round(e.tipsDeduction).toLocaleString()} “no tax on tips” deduction)</small>`, e.federal)}
        ${row('Oregon income tax', e.oregon)}
        ${row('Paid Leave Oregon (0.6%)', e.paidLeave)}
        ${row('Oregon transit tax (0.1%)', e.transit)}
        <tr class="total"><td>Total a year (${C.percent(e.rate)})</td><td>${C.money(e.total, { whole: true })}</td></tr>
      </table>
      <p class="hint small">The federal tips deduction covers up to $25,000 of tips a year (2025–2028); Oregon kept it for 2026. Not included: credits like the Earned Income Credit, which would make your taxes lower. An estimate, not tax advice.</p>`;

    const advice = C.paystubAdvice(stubs, today());
    $('#stub-advice').textContent = advice.text;
    $('#stub-advice').className = 'check ' + (advice.old.length ? 'warn' : advice.status === 'plenty' || advice.status === 'good' ? 'ok' : '');
    const extra = extraInfo();
    const md = iso => C.parseISODate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const compare = p => {
      const x = extra.stubs[p.id];
      if (!x) return 'No shifts logged for this check yet, or its pay date is off.';
      const range = `${md(x.from)} – ${md(x.to)}`;
      if (!x.ok) return `⚠️ Your shifts for ${range} add up to ${C.money(x.logged)}. A shift may be missing or on the wrong day, or this pay date is off.`;
      return x.extra >= 1 ? `Your shifts for ${range}: ${C.money(x.logged)}. The check had <b>${C.money(x.extra)} extra</b>, like pay for schedule changes.` : `Matches your shifts for ${range}.`;
    };
    $('#stub-list').innerHTML = stubs.map(p => `<li class="stub-row"><span>${p.date ? prettyDate(p.date) : 'Paystub'}${advice.old.includes(p) ? ' <small>(old)</small>' : ''}: ${C.money(C.num(p.gross))} gross, ${C.money(C.num(p.deductions))} taken out <small>(${C.percent(C.num(p.deductions) / C.num(p.gross))})</small>
      <small class="stub-compare">${compare(p)}</small><label class="stub-date">Pay date <input type="date" data-stubdate="${esc(p.id)}" value="${esc(p.date || '')}"></label></span>
      <button data-action="del-stub" data-stub="${esc(p.id)}">Remove</button></li>`).join('');
    updateCalc();
  }

  document.addEventListener('change', e => {
    const id = e.target.dataset && e.target.dataset.stubdate;
    if (!id || !e.target.value) return;
    Store.setSetting('paystubs', (Store.settings().paystubs || []).map(p => (p.id === id ? Object.assign({}, p, { date: e.target.value }) : p)));
    renderDeductions();
  });

  function updateCalc() {
    const r = rate();
    const amt = C.num($('#calc-amount').value);
    $('#calc-result').textContent = amt === null ? 'Type an amount.'
      : `You'd keep about ${C.money(C.keepFrom(amt, r))}. About ${C.money(amt - C.keepFrom(amt, r))} goes to taxes and other deductions.`;
  }
  $('#calc-amount').addEventListener('input', updateCalc);

  const fStub = $('#form-stub');
  fStub.addEventListener('submit', e => {
    e.preventDefault();
    const g = C.num(fStub.gross.value), d = C.num(fStub.deductions.value);
    const err = $('#stub-error');
    if (g === null || g <= 0) return (err.textContent = 'Enter the gross pay from the paystub.');
    if (d === null || d < 0) return (err.textContent = 'Enter the total deductions from the paystub (0 if none).');
    if (d >= g) return (err.textContent = 'Deductions should be less than gross pay. Check the numbers (don\'t count “tips paid out”).');
    err.textContent = '';
    const stubs = (Store.settings().paystubs || []).concat({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      date: fStub.date.value || today(), gross: C.round2(g), deductions: C.round2(d),
    });
    Store.setSetting('paystubs', stubs);
    Store.setSetting('deductionSource', 'paystubs');
    fStub.reset();
    const more = C.PAYSTUBS_IDEAL - C.paystubAdvice(stubs, today()).recent;
    toast('Paystub added: ' + C.percent(d / g) + ' taken out.' + (more > 0 ? ` Add ${more} more for the most accurate number.` : ' That\'s plenty for an accurate number.'));
    renderDeductions();
  });

  async function shareOrDownload(name, type, text) {
    const file = new File([text], name, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return true; }
      catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return true;
  }
  $('#restore-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = Store.importJSON(await f.text());
      toast(`Restored: ${r.added} added, ${r.updated} updated`);
      renderSettings();
    } catch (err) { alert('Could not restore: ' + err.message); }
    e.target.value = '';
  });

  // ── detail dialog ──────────────────────────────────────────────────────
  let detailId = null;
  function openDetail(id) {
    const s = Store.get(id); if (!s) return;
    detailId = id;
    const dlg = $('#detail');
    renderDetail();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    dlg.scrollTop = 0;
    toPage(dayShifts(s.date).findIndex(x => x.id === id)); // needs the dialog open: a closed one has no width
  }
  /** A day's shifts, earliest first (no time in: last). */
  const dayShifts = date => Store.all().filter(s => s.date === date).sort((a, b) => (a.timeIn || '99').localeCompare(b.timeIn || '99'));
  /** The open shift, with the day's other shifts on pages beside it: swipe, or tap a tab. detailId = the page in view. */
  function renderDetail() {
    const list = dayShifts(Store.get(detailId).date), body = $('#detail-body'), old = $('.pages', body), left = old ? old.scrollLeft : 0;
    const tab = s => `<button type="button" role="tab" data-page="${esc(s.id)}">${s.banquet ? 'Banquet' : s.timeIn ? prettyTime(s.timeIn) : 'Shift'}<small>${C.money(C.shiftPay(s).total)}</small></button>`;
    body.innerHTML = (list.length > 1 ? `<div class="seg day-tabs" role="tablist" aria-label="Shifts this day">${list.map(tab).join('')}</div>` : '') +
      `<div class="pages">${list.map(s => `<div class="page" data-shift="${esc(s.id)}">${breakdownHTML(s)}</div>`).join('')}</div>`;
    const pages = $('.pages', body);
    pages.scrollLeft = left;
    pages.addEventListener('scroll', () => {
      const page = pages.children[Math.round(pages.scrollLeft / (pages.clientWidth || 1))];
      if (page && page.dataset.shift !== detailId) { detailId = page.dataset.shift; markPage(); }
    }, { passive: true });
    markPage();
  }
  /** "Fri 10/2, 5:00 PM, $234.00": so it's clear which shift Delete means. */
  const shiftName = s => [prettyDate(s.date), prettyTime(s.timeIn), C.money(C.shiftPay(s).total)].filter(Boolean).join(', ');
  function markPage() {
    for (const p of $$('#detail .page')) p.classList.toggle('on', p.dataset.shift === detailId);
    for (const b of $$('#detail [data-page]')) { b.classList.toggle('active', b.dataset.page === detailId); b.setAttribute('aria-selected', b.dataset.page === detailId); }
  }
  function toPage(i, smooth) {
    const pages = $('#detail .pages');
    pages.scrollTo({ left: Math.max(0, i) * pages.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
  }
  function closeDetail() { const d = $('#detail'); if (d.close) d.close(); else d.removeAttribute('open'); }

  // ── one click handler for everything ───────────────────────────────────
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-action],[data-view],[data-day],[data-id],[data-goto],[data-period],[data-pick-job],[data-page]');
    if (!t) return;
    if (t.dataset.goto) { e.preventDefault(); return show(t.dataset.goto); }
    if (t.dataset.view) return show(t.dataset.view);
    if (t.dataset.day) { calDay = calDay === t.dataset.day ? null : t.dataset.day; return renderCalendar(); } // tap again: whole month
    if (t.dataset.id) return openDetail(t.dataset.id);
    if (t.dataset.page) return toPage($$('#detail [data-page]').indexOf(t), true);
    if (t.dataset.period) { stats.period = t.dataset.period; stats.anchor = today(); return renderCharts(); }
    if (t.dataset.pickJob) {
      const job = Store.job(t.dataset.pickJob);
      wiz.draft.jobId = job.id;
      wiz.draft.wage = undefined; // use the new job's wage
      if (wiz.step === 'wage') { fWage.wage.value = wageText(job.wage); goStep('wage'); } else renderJobPick('#source-jobs');
      return;
    }
    switch (t.dataset.action) {
      case 'add': return startAdd(null);
      case 'manual': wiz.draft.source = 'manual'; wiz.ocr = null; fillSlipForm(); return goStep('slip');
      case 'back': return back();
      case 'cancel': return skipThis('Skipped');
      case 'cash-zero': fCash.cashTips.value = '0'; return fCash.requestSubmit ? fCash.requestSubmit() : fCash.dispatchEvent(new Event('submit', { cancelable: true }));
      case 'save': return save();
      case 'ot-auto': wiz.draft.otManual = false; return prepareOvertime();
      case 'open-day': return openDetail(dayShifts(calDay)[0].id);
      case 'cal-month': calDay = null; return renderCalendar();
      case 'prev-month': case 'next-month': {
        const [y, m] = calMonth.split('-').map(Number);
        const d = new Date(y, m - 1 + (t.dataset.action === 'next-month' ? 1 : -1), 1);
        calMonth = C.toISODate(d).slice(0, 7);
        return renderCalendar();
      }
      case 'prev-period': case 'next-period': {
        const dir = t.dataset.action === 'next-period' ? 1 : -1, d = C.parseISODate(stats.anchor);
        if (stats.period === 'week') d.setDate(d.getDate() + 7 * dir);
        else if (stats.period === 'month') { d.setDate(1); d.setMonth(d.getMonth() + dir); }
        else d.setFullYear(d.getFullYear() + dir);
        stats.anchor = C.toISODate(d);
        return renderCharts();
      }
      case 'add-job': {
        const j = Store.upsertJob({ name: 'New job', wage: null, payroll: true });
        renderJobs();
        const input = $(`#job-list [data-job="${j.id}"][data-field="name"]`);
        if (input) { input.focus(); input.select(); }
        return;
      }
      case 'del-job':
        if (confirm('Remove this job?')) { Store.removeJob(t.dataset.jobid); renderJobs(); }
        return;
      case 'went-home': return setWentHome(t.dataset.homeid, t.dataset.home === '1');
      case 'close': return closeDetail();
      case 'edit': { closeDetail(); return startAdd(Store.get(detailId)); }
      case 'delete':
        if (confirm(`Delete this shift (${shiftName(Store.get(detailId))})? This cannot be undone.`)) { const gone = Store.get(detailId); Store.remove(detailId); if (gone) { recalcOverlaps(gone.date); recalcOvertime(gone.jobId); } closeDetail(); show(current); toast('Shift deleted'); }
        return;
      case 'backup':
        if (await shareOrDownload('tip-tracker-backup-' + today() + '.json', 'application/json', Store.exportJSON())) {
          Store.setSetting('lastBackup', new Date().toISOString()); renderSettings();
        }
        return;
      case 'use-source':
        Store.setSetting('deductionSource', t.dataset.source);
        return renderDeductions();
      case 'del-stub':
        if (confirm('Remove this paystub?')) {
          Store.setSetting('paystubs', (Store.settings().paystubs || []).filter(p => p.id !== t.dataset.stub));
          renderDeductions();
        }
        return;
      case 'csv': return shareOrDownload('tip-tracker-' + today() + '.csv', 'text/csv', Store.exportCSV(C));
      case 'budget-sync': toast('Sending…'); return Budget.sync();
      case 'budget-off':
        if (confirm('Stop sending cash tips to the budget app? What it already has stays there.')) Budget.disconnect();
        return;
      case 'erase':
        if (confirm('Erase ALL shifts on this phone?') && confirm('Really erase everything? Save a backup first if you might want it.')) {
          Budget.disconnect(); // so an erased phone doesn't delete the income over there
          Store.eraseAll(); toast('All data erased'); renderSettings();
        }
        return;
    }
  });

  // ── start ──────────────────────────────────────────────────────────────
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW failed', err));
  }
  // One time: work out overtime for shifts saved before overtime was split by the week.
  if (!Store.settings().overtimeV2) { for (const j of Store.jobs()) recalcOvertime(j.id); Store.setSetting('overtimeV2', true); }
  // Banquet slips saved on the wrong day by version 1.7 (or typed in a day later): put them back.
  // Shifts saved under the wrong year (2026 read or typed as 2028 or 2020): move them to the real one.
  const fixedYears = [];
  for (const s of Store.all()) {
    const d = s.date > today() ? C.fixSlipYear(s.date, today()) : C.fixSavedYear(s);
    if (d !== s.date) { Store.upsert(Object.assign({}, s, { date: d })); fixedYears.push(`${s.banquet ? 'your banquet slip' : 'a shift'} from ${s.date.slice(0, 4)} to ${prettyDate(d)} ${d.slice(0, 4)}`); }
  }
  if (fixedYears.length) for (const j of Store.jobs()) recalcOvertime(j.id);
  const fixedAtStart = fixedYears.concat(repairBanquetDates(true));
  show('home');
  if (fixedAtStart.length) toast(`Moved ${fixedAtStart.join(', ')}${fixedYears.length ? ' (the year was wrong)' : ': the day of the shift it was part of'}.`);
  self.TipApp = { show, startAdd };
})();
