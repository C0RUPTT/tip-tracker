/* app.js: screens and the add-a-shift flow. */
(function () {
  'use strict';
  const C = self.TipCalc, P = self.SlipParser, Store = self.Store;
  const APP_VERSION = '1.2.0';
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
  /** Where the "what you keep" percentage comes from: the tax estimate, or the user's paystubs. */
  function deductionInfo() {
    const st = Store.settings();
    const stubRate = C.deductionRate(st.paystubs);
    const est = self.TipTax.estimateFromShifts(Store.all(), today());
    const usePaystubs = stubRate !== null && st.deductionSource !== 'rules';
    return { rate: usePaystubs ? stubRate : est.rate, source: usePaystubs ? 'paystubs' : 'rules', stubRate, est };
  }
  const rate = () => deductionInfo().rate;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
  }

  // ── navigation ──────────────────────────────────────────────────────────
  let current = 'home';
  function show(view) {
    current = view;
    $$('.view').forEach(v => (v.hidden = v.id !== 'view-' + view));
    $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $('#title').textContent = { home: 'Tip Tracker', add: wiz.editing ? 'Edit shift' : 'Add a shift', calendar: 'Calendar', charts: 'Charts', settings: 'Settings' }[view];
    if (view === 'home') renderHome();
    if (view === 'calendar') renderCalendar();
    if (view === 'charts') renderCharts();
    if (view === 'settings') renderSettings();
    window.scrollTo(0, 0);
  }

  // ── home ────────────────────────────────────────────────────────────────
  function sumCard(title, s) {
    return `<h3>${title}</h3><div class="big-num">${C.money(s.total)}</div>
      <div class="kv"><span>Tips</span><b>${C.money(s.tips)}</b></div>
      <div class="kv"><span>Hours</span><b>${s.hours ? C.formatHoursLong(s.hours) : '0'}</b></div>
      <div class="kv"><span>Per hour</span><b>${s.effectiveHourly === null ? '—' : C.money(s.effectiveHourly)}</b></div>
      ${s.kept !== null ? `<div class="kv kept"><span>You keep ≈</span><b>${C.money(s.kept)}</b></div>` : ''}`;
  }
  function shiftRow(s) {
    const p = C.shiftPay(s);
    const flag = C.shiftFlags(s).length ? ' <span class="flag" title="Needs a look">⚠️</span>' : '';
    return `<li><button class="shift-row" data-id="${esc(s.id)}">
      <span class="d">${prettyDate(s.date)}${flag}<small>${[esc(s.job || ''), C.formatHoursLong(p.hours)].filter(Boolean).join(' · ')}</small></span>
      <span class="m"><b>${C.money(p.total)}</b><small>${C.money(p.takeHomeTips)} tips · ${p.effectiveHourly === null ? '—' : C.money(p.effectiveHourly) + '/hr'}</small></span>
    </button></li>`;
  }
  function renderHome() {
    const all = Store.all();
    const wk = C.weekStart(today());
    const mo = today().slice(0, 7);
    const r = rate();
    $('#sum-week').innerHTML = sumCard('This week', C.summarize(all.filter(s => s.date >= wk), r));
    $('#sum-month').innerHTML = sumCard(MONTHS[new Date().getMonth()], C.summarize(all.filter(s => s.date.startsWith(mo)), r));
    renderPaySettings();
    $('#recent').innerHTML = all.length ? all.slice(0, 7).map(shiftRow).join('') : '<li class="empty">No shifts yet. Tap “Add a shift” after work.</li>';
    const last = Store.settings().lastBackup;
    const days = last ? (Date.now() - new Date(last).getTime()) / 864e5 : Infinity;
    const nag = $('#backup-nag');
    nag.hidden = !(all.length >= 3 && days > 14);
    nag.innerHTML = last ? `Last backup was ${Math.floor(days)} days ago. <a href="#" data-goto="settings">Save a backup</a>` : `You haven't saved a backup yet. <a href="#" data-goto="settings">Save one now</a> so your shifts are safe.`;
  }

  function renderPaySettings() {
    const st = Store.settings();
    const w = $('#home-wage');
    if (document.activeElement !== w) w.value = st.wage != null ? Number(st.wage).toFixed(2) : '';
    $('#pay-settings').classList.toggle('needs-setup', st.wage == null);
    const info = deductionInfo(), r = info.rate;
    $('#home-deductions').innerHTML = (st.wage == null ? '<b>Set your wage once. New shifts start with it.</b> ' : '') +
      `Taxes ≈ <b>${C.percent(r)}</b> (${info.source === 'paystubs' ? 'from your paystubs' : 'estimate'}). If you make $60, you keep about <b>${C.money(C.keepFrom(60, r))}</b>. <a href="#" data-goto="settings">Details</a>`;
  }
  $('#home-wage').addEventListener('change', e => {
    const v = C.num(e.target.value);
    if (e.target.value.trim() && (v === null || v < 0)) { toast('That is not a dollar amount'); return renderPaySettings(); }
    Store.setSetting('wage', v === null ? null : C.round2(v));
    renderPaySettings();
    toast(v === null ? 'Wage cleared' : 'Wage saved: ' + C.money(v) + '/hr');
  });

  // ── add / edit wizard ──────────────────────────────────────────────────
  const STEPS = ['source', 'slip', 'cash', 'wage', 'review'];
  const STEP_NAMES = { source: 'Slip', slip: 'Check', cash: 'Cash', wage: 'Wage', review: 'Save' };
  const wiz = { step: 'source', draft: {}, editing: false, declaredTouched: false, hoursTouched: false, ocr: null };
  const fSlip = $('#form-slip'), fCash = $('#form-cash'), fWage = $('#form-wage');
  const MONEY_FIELDS = ['sales', 'chargeTips', 'tipShare', 'declaredTips', 'carryOver'];

  function resetDraft(existing) {
    wiz.editing = !!existing;
    wiz.draft = existing ? Object.assign({}, existing) : { date: today() };
    wiz.declaredTouched = !!existing;
    wiz.hoursTouched = !!existing;
    wiz.ocr = null;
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
      setTimeout(() => fCash.cashTips.focus(), 50);
    }
    if (step === 'wage') {
      const w = wiz.draft.wage != null ? wiz.draft.wage : Store.settings().wage;
      fWage.wage.value = w != null ? w : '';
      fWage.note.value = wiz.draft.note || '';
      $('#wage-hint').textContent = `Your base pay per hour for this shift (${C.formatHoursLong(wiz.draft.hours)} worked). We'll remember it for next time.`;
      $('#wage-error').textContent = '';
    }
    if (step === 'review') renderReview();
    const inBatch = batch.files.length > 1;
    $('#batch-info').hidden = !inBatch;
    if (inBatch) $('#batch-info').textContent = `Slip ${batch.index + 1} of ${batch.files.length}`;
    $('#cancel-btn').textContent = inBatch ? (batch.index < batch.files.length - 1 ? 'Skip this slip' : 'Skip this slip and finish') : 'Cancel';
    window.scrollTo(0, 0);
  }

  function fillSlipForm() {
    const d = wiz.draft;
    fSlip.date.value = d.date || '';
    fSlip.job.value = d.job || '';
    fSlip.timeIn.value = d.timeIn || '';
    fSlip.timeOut.value = d.timeOut || '';
    fSlip.hours.value = d.hours != null ? C.formatHM(d.hours) : '';
    for (const k of MONEY_FIELDS) fSlip[k].value = d[k] != null ? Number(d[k]).toFixed(2) : '';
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
    }
    if (e.target.closest('label')) e.target.closest('label').classList.remove('needs');
    updateTipCheck();
  });

  fSlip.addEventListener('submit', e => {
    e.preventDefault();
    const err = $('#slip-error');
    const hours = C.parseHours(fSlip.hours.value);
    if (!fSlip.date.value) return (err.textContent = 'Please enter the date of the shift.');
    if (!hours || hours <= 0 || hours > 24) return (err.textContent = 'Please enter the hours worked, like 8:19 (8 hours 19 minutes).');
    const money = {};
    for (const k of MONEY_FIELDS) {
      const raw = fSlip[k].value.trim();
      const v = C.num(raw);
      if (raw && v === null) return (err.textContent = `“${raw}” is not a dollar amount.`);
      money[k] = v;
    }
    if (money.declaredTips === null && money.chargeTips !== null) money.declaredTips = C.declaredFrom(money.chargeTips, money.tipShare);
    if (money.declaredTips === null) return (err.textContent = 'Please enter Declared Tips (or Charge Tips). Use 0 if there were none.');
    const dup = Store.all().find(x => x.id !== wiz.draft.id && x.date === fSlip.date.value &&
      (!fSlip.timeIn.value || !x.timeIn || x.timeIn === fSlip.timeIn.value));
    if (dup && !confirm(`You already saved a shift on ${prettyDate(dup.date)}${dup.timeIn ? ' starting ' + prettyTime(dup.timeIn) : ''} (${C.money(C.shiftPay(dup).total)}). Is this a different shift?`)) return;
    Object.assign(wiz.draft, money, {
      date: fSlip.date.value, job: fSlip.job.value.trim(), timeIn: fSlip.timeIn.value, timeOut: fSlip.timeOut.value, hours,
    });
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
    if (raw === '' || v === null || v < 0) return ($('#wage-error').textContent = 'Please enter your hourly wage (for example 2.13).');
    wiz.draft.wage = C.round2(v);
    wiz.draft.note = fWage.note.value.trim();
    goStep('review');
  });

  function breakdownHTML(s) {
    const p = C.shiftPay(s);
    const flags = C.shiftFlags(s);
    const info = deductionInfo();
    const a = C.afterDeductions(s, info.rate);
    return `
      <div class="hero"><div class="big-num">${C.money(p.total)}</div><div>total pay · <b>${p.effectiveHourly === null ? '—' : C.money(p.effectiveHourly) + ' an hour'}</b></div>
        ${a ? `<div class="kept-line">you keep about <b>${C.money(a.kept)}</b> after taxes</div>` : ''}</div>
      <table class="breakdown">
        <tr><td>Declared Tips <small>(Charge ${C.money(C.num(s.chargeTips) || 0)} − Tipshare ${C.money(C.num(s.tipShare) || 0)})</small></td><td>${C.money(p.declared)}</td></tr>
        <tr><td>+ Cash tips</td><td>${C.money(p.cash)}</td></tr>
        <tr class="sub"><td>= Take-home tips</td><td>${C.money(p.takeHomeTips)}</td></tr>
        <tr><td>+ Wages <small>(${C.formatHoursLong(p.hours)} × ${C.money(C.num(s.wage) || 0)})</small></td><td>${C.money(p.wages)}</td></tr>
        <tr class="total"><td>= Total pay</td><td>${C.money(p.total)}</td></tr>
        <tr><td>÷ ${C.formatHoursLong(p.hours)} = Effective pay per hour</td><td>${p.effectiveHourly === null ? '—' : C.money(p.effectiveHourly)}</td></tr>
        ${a ? `<tr><td>− Taxes &amp; deductions <small>(${C.percent(a.rate)} of wages + Declared Tips, ${C.money(a.taxed)}; ${info.source === 'paystubs' ? 'from your paystubs' : 'tax estimate'})</small></td><td>−${C.money(a.deductions)}</td></tr>
        <tr class="kept"><td>= You keep (estimate)</td><td>${C.money(a.kept)}</td></tr>
        <tr><td>Kept per hour</td><td>${a.keptHourly === null ? '—' : C.money(a.keptHourly)}</td></tr>` : ''}
      </table>

      ${flags.map(f => `<p class="notice warn">⚠️ ${esc(f)}</p>`).join('')}
      <div class="kv"><span>Date</span><b>${prettyDate(s.date, true)}</b></div>
      ${s.job ? `<div class="kv"><span>Job</span><b>${esc(s.job)}</b></div>` : ''}
      ${s.timeIn || s.timeOut ? `<div class="kv"><span>Time</span><b>${prettyTime(s.timeIn)} – ${prettyTime(s.timeOut)}</b></div>` : ''}
      ${C.num(s.sales) !== null ? `<div class="kv"><span>Sales</span><b>${C.money(C.num(s.sales))}</b></div>` : ''}
      ${C.num(s.carryOver) ? `<div class="kv"><span>Carry Over Tips</span><b>${C.money(C.num(s.carryOver))}</b></div>` : ''}
      ${s.note ? `<div class="kv"><span>Note</span><b>${esc(s.note)}</b></div>` : ''}`;
  }

  function renderReview() { $('#review').innerHTML = breakdownHTML(wiz.draft); }

  function save() {
    const editing = wiz.editing;
    const s = Store.upsert(wiz.draft);
    if (!editing) Store.setSetting('wage', s.wage); // editing an old shift never changes the remembered wage
    calMonth = s.date.slice(0, 7); calDay = s.date;
    wiz.editing = false;
    if (batch.files.length > 1) { batch.saved++; return nextInBatch('Saved: ' + C.money(C.shiftPay(s).total)); }
    endBatch();
    toast(editing ? 'Shift updated' : 'Shift saved: ' + C.money(C.shiftPay(s).total));
    show('home');
  }

  function back() {
    const i = STEPS.indexOf(wiz.step);
    if (i <= 0 || (wiz.editing && wiz.step === 'slip')) return show('home');
    goStep(STEPS[i - 1]);
  }

  // ── photo reading: one or several photos ───────────────────────────────
  // Photos are read one after another in the background; you review them in order.
  const batch = { files: [], reads: [], index: 0, saved: 0 };

  function endBatch() { batch.files = []; batch.reads = []; batch.index = 0; batch.saved = 0; }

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

  async function openBatchItem(i) {
    batch.index = i;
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
      applyRead(res, file);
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

  function applyRead(res, file) {
    const parsed = res.parsed;
    wiz.ocr = { text: res.text, parsed };
    const f = parsed.fields;
    Object.assign(wiz.draft, {
      date: f.date || today(),
      job: f.job || '', timeIn: f.timeIn || '', timeOut: f.timeOut || '',
      hours: f.hoursShift, hoursWeek: f.hoursWeek,
      sales: f.sales, chargeTips: f.chargeTips, tipShare: f.tipShare, declaredTips: f.declaredTips, carryOver: f.carryOver,
      source: 'photo',
    });
    wiz.declaredTouched = f.declaredTips !== null; wiz.hoursTouched = f.hoursShift !== null;
    fillSlipForm();
    const map = { hoursShift: 'hours' };
    for (const k of parsed.missing) {
      const name = map[k] || k;
      if (fSlip[name] && k !== 'hoursWeek' && k !== 'carryOver') mark(name, 'needs', 'not found');
    }
    for (const [k, how] of Object.entries(parsed.found)) if (how === 'computed' && fSlip[k]) mark(k, 'computed', 'worked out');
    const img = $('#slip-thumb'); img.src = URL.createObjectURL(file); img.hidden = false;
    $('#raw-text').textContent = res.text; $('#raw-wrap').hidden = false;
    goStep('slip');
  }

  function nextInBatch(msg) {
    if (batch.index < batch.files.length - 1) {
      if (msg) toast(msg);
      return openBatchItem(batch.index + 1);
    }
    const n = batch.files.length, saved = batch.saved;
    endBatch();
    toast(`Done: saved ${saved} of ${n} slips`);
    show('home');
  }

  $('#photo-camera').addEventListener('change', e => startPhotos(e.target.files));
  $('#photo-library').addEventListener('change', e => startPhotos(e.target.files));

  // ── calendar ───────────────────────────────────────────────────────────
  let calMonth = today().slice(0, 7), calDay = today();
  function renderCalendar() {
    const [y, m] = calMonth.split('-').map(Number);
    $('#month-label').textContent = MONTHS[m - 1] + ' ' + y;
    const all = Store.all();
    const inMonth = all.filter(s => s.date.startsWith(calMonth));
    const sum = C.summarize(inMonth);
    $('#month-summary').innerHTML = inMonth.length
      ? `<b>${C.money(sum.total)}</b> earned · ${sum.count} ${sum.count === 1 ? 'shift' : 'shifts'} · ${C.formatHoursLong(sum.hours)} · <b>${C.money(sum.effectiveHourly)}/hr</b>`
      : 'No shifts this month.';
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
  function renderDay() {
    const ds = Store.all().filter(s => s.date === calDay);
    $('#day-label').textContent = prettyDate(calDay, true);
    $('#day-shifts').innerHTML = ds.length ? ds.map(shiftRow).join('') : '<li class="empty">No shift saved for this day.</li>';
  }

  // ── charts ─────────────────────────────────────────────────────────────
  let chartDays = 90;
  function renderCharts() {
    $$('#period button').forEach(b => b.classList.toggle('active', Number(b.dataset.days) === chartDays));
    self.TipCharts.render($('#charts'), Store.all(), chartDays);
  }

  // ── settings / backup ──────────────────────────────────────────────────
  function renderSettings() {
    const st = Store.settings();
    $('#default-wage').value = st.wage != null ? Number(st.wage).toFixed(2) : '';
    const n = Store.all().length;
    $('#backup-status').textContent = `${n} ${n === 1 ? 'shift' : 'shifts'} saved on this phone. ` +
      (st.lastBackup ? 'Last backup: ' + new Date(st.lastBackup).toLocaleDateString() + '.' : 'No backup saved yet.');
    $('#app-version').textContent = 'Tip Tracker ' + APP_VERSION;
    renderDeductions();
  }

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
    html += `<p class="hint small">Cash tips that aren't on your slip don't go through payroll, so they're counted in full. A refund or bill at tax time isn't included.</p>`;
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

    $('#stub-list').innerHTML = stubs.map(p => `<li class="stub-row"><span>${p.date ? prettyDate(p.date) : 'Paystub'}: ${C.money(C.num(p.gross))} gross, ${C.money(C.num(p.deductions))} taken out <small>(${C.percent(C.num(p.deductions) / C.num(p.gross))})</small></span>
      <button data-action="del-stub" data-stub="${esc(p.id)}">Remove</button></li>`).join('');
    updateCalc();
  }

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
    toast('Paystub added: ' + C.percent(d / g) + ' taken out');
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
  $('#default-wage').addEventListener('change', e => {
    const v = C.num(e.target.value);
    Store.setSetting('wage', v === null ? null : C.round2(v));
    toast('Hourly wage saved');
  });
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
    $('#detail-body').innerHTML = breakdownHTML(s);
    const dlg = $('#detail');
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  function closeDetail() { const d = $('#detail'); if (d.close) d.close(); else d.removeAttribute('open'); }

  // ── one click handler for everything ───────────────────────────────────
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-action],[data-view],[data-day],[data-id],[data-goto],#period button');
    if (!t) return;
    if (t.dataset.goto) { e.preventDefault(); return show(t.dataset.goto); }
    if (t.dataset.view) return show(t.dataset.view);
    if (t.dataset.day) { calDay = t.dataset.day; return renderCalendar(); }
    if (t.dataset.id) return openDetail(t.dataset.id);
    if (t.dataset.days !== undefined) { chartDays = Number(t.dataset.days); return renderCharts(); }
    switch (t.dataset.action) {
      case 'add': return startAdd(null);
      case 'manual': wiz.draft.source = 'manual'; wiz.ocr = null; fillSlipForm(); return goStep('slip');
      case 'back': return back();
      case 'cancel':
        wiz.editing = false;
        if (batch.files.length > 1) return nextInBatch('Skipped');
        endBatch();
        return show('home');
      case 'cash-zero': fCash.cashTips.value = '0'; return fCash.requestSubmit ? fCash.requestSubmit() : fCash.dispatchEvent(new Event('submit', { cancelable: true }));
      case 'save': return save();
      case 'prev-month': case 'next-month': {
        const [y, m] = calMonth.split('-').map(Number);
        const d = new Date(y, m - 1 + (t.dataset.action === 'next-month' ? 1 : -1), 1);
        calMonth = C.toISODate(d).slice(0, 7);
        return renderCalendar();
      }
      case 'close': return closeDetail();
      case 'edit': { closeDetail(); return startAdd(Store.get(detailId)); }
      case 'delete':
        if (confirm('Delete this shift? This cannot be undone.')) { Store.remove(detailId); closeDetail(); show(current); toast('Shift deleted'); }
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
      case 'erase':
        if (confirm('Erase ALL shifts on this phone?') && confirm('Really erase everything? Save a backup first if you might want it.')) {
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
  show('home');
  self.TipApp = { show, startAdd };
})();
