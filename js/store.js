/*
 * store.js: data lives on this phone (localStorage). Nothing is sent anywhere, unless the
 * owner connects their own budget app (budget.js: each shift's date and cash tips only).
 * Each person uses their own iPhone, so each person's data is separate and private.
 * Photos are never saved; only the numbers you confirm.
 *
 * Jobs: settings.jobs = [{ id, name, wage, payroll, pay }]. pay = the pay schedule (see payPeriodFor in calc.js), trip = the drive and getting ready (see real.js). Every shift has a jobId.
 * `payroll: false` = paid directly (e.g. babysitting): no taxes are taken out of it.
 */
(function (root) {
  'use strict';
  const KEY = 'tipTracker.v1';

  function blank() {
    return { version: 1, shifts: [], settings: { wage: null, lastBackup: null, paystubs: [], jobs: [], lastJobId: null } };
  }

  /** Older data had one wage and no jobs: make a first job and put every shift in it. */
  function migrate(d) {
    if (!Array.isArray(d.settings.paystubs)) d.settings.paystubs = [];
    if (!Array.isArray(d.settings.jobs)) d.settings.jobs = [];
    if (!d.settings.jobs.length) d.settings.jobs.push({ id: 'job-1', name: 'Restaurant', wage: d.settings.wage != null ? d.settings.wage : null, payroll: true });
    const first = d.settings.jobs[0].id;
    for (const s of d.shifts) if (!s.jobId || !d.settings.jobs.some(j => j.id === s.jobId)) s.jobId = first;
    if (!d.settings.jobs.some(j => j.id === d.settings.lastJobId)) d.settings.lastJobId = first;
    return d;
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return migrate(blank());
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.shifts)) return migrate(blank());
      d.settings = Object.assign(blank().settings, d.settings || {});
      return migrate(d);
    } catch (e) {
      console.error('load failed', e);
      return migrate(blank());
    }
  }

  let data = load();

  function save() {
    localStorage.setItem(KEY, JSON.stringify(data));
    if (Store.onSave) Store.onSave();
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  const Store = {
    onSave: null, // called after every change (budget.js)
    all() {
      return data.shifts.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.timeIn || '').localeCompare(a.timeIn || '')));
    },
    get(id) { return data.shifts.find(s => s.id === id) || null; },
    upsert(shift) {
      const now = new Date().toISOString();
      if (!shift.id) { shift.id = uid(); shift.createdAt = now; }
      shift.updatedAt = now;
      const i = data.shifts.findIndex(s => s.id === shift.id);
      if (i >= 0) data.shifts[i] = shift; else data.shifts.push(shift);
      save();
      return shift;
    },
    remove(id) {
      data.shifts = data.shifts.filter(s => s.id !== id);
      save();
    },
    settings() { return data.settings; },
    setSetting(k, v) { data.settings[k] = v; save(); },

    jobs() { return data.settings.jobs.slice(); },
    job(id) { return data.settings.jobs.find(j => j.id === id) || data.settings.jobs[0]; },
    /** The job new shifts start with: the last one used. */
    defaultJob() { return this.job(data.settings.lastJobId); },
    upsertJob(job) {
      if (!job.id) job.id = 'job-' + uid();
      const i = data.settings.jobs.findIndex(j => j.id === job.id);
      if (i >= 0) data.settings.jobs[i] = Object.assign({}, data.settings.jobs[i], job); else data.settings.jobs.push(job);
      save();
      return job;
    },
    /** Only a job with no shifts can be removed, and never the last job. */
    removeJob(id) {
      if (data.settings.jobs.length <= 1 || data.shifts.some(s => s.jobId === id)) return false;
      data.settings.jobs = data.settings.jobs.filter(j => j.id !== id);
      migrate(data); save();
      return true;
    },
    shiftCount(jobId) { return data.shifts.filter(s => s.jobId === jobId).length; },

    exportJSON() {
      return JSON.stringify({ app: 'tip-tracker', exportedAt: new Date().toISOString(), version: data.version, shifts: data.shifts, settings: data.settings }, null, 2);
    },
    /** Merge a backup: same id -> the newer updatedAt wins. Returns {added, updated}. */
    importJSON(text) {
      const d = JSON.parse(text);
      if (!d || !Array.isArray(d.shifts)) throw new Error('This file is not a Tip Tracker backup.');
      let added = 0, updated = 0;
      for (const s of d.shifts) {
        if (!s || !s.id || !s.date) continue;
        const i = data.shifts.findIndex(x => x.id === s.id);
        if (i < 0) { data.shifts.push(s); added++; }
        else if ((s.updatedAt || '') > (data.shifts[i].updatedAt || '')) { data.shifts[i] = s; updated++; }
      }
      if (d.settings && d.settings.wage && !data.settings.wage) data.settings.wage = d.settings.wage;
      for (const p of (d.settings && d.settings.paystubs) || []) {
        if (p && p.id && !data.settings.paystubs.some(x => x.id === p.id)) data.settings.paystubs.push(p);
      }
      for (const j of (d.settings && d.settings.jobs) || []) {
        if (!j || !j.id) continue;
        const mine = data.settings.jobs.find(x => x.id === j.id);
        if (!mine) data.settings.jobs.push(j);
        else if (!mine.trip && j.trip) mine.trip = j.trip;
      }
      if (d.settings && d.settings.car && !data.settings.car) data.settings.car = d.settings.car;
      migrate(data);
      save();
      return { added, updated };
    },
    exportCSV(calc) {
      const cols = ['date', 'jobName', 'position', 'timeIn', 'timeOut', 'hours', 'hoursWeek', 'breakMinutes', 'paidHours', 'overtimeHours', 'wage', 'payMultiplier', 'sales', 'chargeTips', 'tipShare', 'declaredTips', 'banquet', 'splitBetween', 'tipShareInCash', 'yourDeclaredTips', 'carryOver', 'cashTips', 'tipIn', 'takeHomeTips', 'wages', 'totalPay', 'effectiveHourly', 'onPaycheck', 'payday', 'note'];
      const esc = v => {
        if (v === null || v === undefined) return '';
        const s = String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      const rows = [cols.join(',')];
      for (const s of this.all().reverse()) {
        const p = calc.shiftPay(s), pp = calc.payPeriodFor ? calc.payPeriodFor(s.date, this.job(s.jobId).pay) : null;
        const r = Object.assign({}, s, {
          jobName: this.job(s.jobId).name, position: s.job,
          hours: s.hours != null ? calc.round2(s.hours) : '', hoursWeek: s.hoursWeek != null ? calc.round2(s.hoursWeek) : '', paidHours: calc.round2(p.hours), overtimeHours: calc.round2(p.otHours), payMultiplier: p.multiplier,
          banquet: s.banquet ? 'yes' : '', splitBetween: p.share > 1 ? p.share : '', tipShareInCash: s.tipShareCash ? 'yes' : '', yourDeclaredTips: p.declared,
          takeHomeTips: p.takeHomeTips, wages: p.wages, totalPay: p.total, effectiveHourly: p.effectiveHourly,
          onPaycheck: calc.round2(p.wages + p.declared + p.tipIn), payday: pp ? pp.payday : '',
        });
        rows.push(cols.map(c => esc(r[c])).join(','));
      }
      return rows.join('\n') + '\n';
    },
    eraseAll() { data = migrate(blank()); save(); },
    _reload() { data = load(); },
  };

  root.Store = Store;
})(self);
