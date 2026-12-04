/*
 * store.js: data lives ONLY on this phone (localStorage). Nothing is sent anywhere.
 * Each person uses their own iPhone, so each person's data is separate and private.
 * Photos are never saved; only the numbers you confirm.
 */
(function (root) {
  'use strict';
  const KEY = 'tipTracker.v1';

  function blank() {
    return { version: 1, shifts: [], settings: { wage: null, lastBackup: null, paystubs: [] } };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.shifts)) return blank();
      d.settings = Object.assign(blank().settings, d.settings || {});
      if (!Array.isArray(d.settings.paystubs)) d.settings.paystubs = [];
      return d;
    } catch (e) {
      console.error('load failed', e);
      return blank();
    }
  }

  let data = load();

  function save() {
    localStorage.setItem(KEY, JSON.stringify(data));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  const Store = {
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
      save();
      return { added, updated };
    },
    exportCSV(calc) {
      const cols = ['date', 'job', 'timeIn', 'timeOut', 'hours', 'wage', 'sales', 'chargeTips', 'tipShare', 'declaredTips', 'carryOver', 'cashTips', 'takeHomeTips', 'wages', 'totalPay', 'effectiveHourly', 'note'];
      const esc = v => {
        if (v === null || v === undefined) return '';
        const s = String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      const rows = [cols.join(',')];
      for (const s of this.all().reverse()) {
        const p = calc.shiftPay(s);
        const r = Object.assign({}, s, {
          hours: s.hours != null ? calc.round2(s.hours) : '',
          takeHomeTips: p.takeHomeTips, wages: p.wages, totalPay: p.total, effectiveHourly: p.effectiveHourly,
        });
        rows.push(cols.map(c => esc(r[c])).join(','));
      }
      return rows.join('\n') + '\n';
    },
    eraseAll() { data = blank(); save(); },
    _reload() { data = load(); },
  };

  root.Store = Store;
})(self);
