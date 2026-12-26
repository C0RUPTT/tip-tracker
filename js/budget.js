/*
 * budget.js: optional. Sends each shift's CASH tips to the owner's budget app, so cash counts as income on
 * the day it was earned. Off until a connect code from that app is pasted in Settings.
 *
 * Only a shift's id, date and cash tips are sent. Card tips and wages aren't: they arrive with the paycheck.
 * The connection is kept apart from the shifts (its own localStorage key), so it's never in a backup file.
 * What was already sent is remembered, so only changes go out; without a signal they wait for the next try.
 */
(function (root) {
  'use strict';
  const KEY = 'tipTracker.budget', CHUNK = 200;

  /** "https://budget.example/api/tips#key" -> { url, key }, or null. */
  function parseCode(text) {
    const m = String(text || '').trim().match(/^(https:\/\/[^\s#]+|http:\/\/localhost(?::\d+)?\/[^\s#]*)#([\w-]{20,})$/);
    return m ? { url: m[1], key: m[2] } : null;
  }

  /** What to send: { shifts: [{id, date, cash}] new or changed, removed: [ids], now: the full list once sent }. */
  function changes(shifts, sent, calc) {
    const now = {}, out = [];
    for (const s of shifts) {
      const cash = calc.shiftPay(s).cash;
      if (!(cash > 0)) continue;
      now[s.id] = s.date + '|' + cash;
      if (sent[s.id] !== now[s.id]) out.push({ id: s.id, date: s.date, cash });
    }
    return { shifts: out, removed: Object.keys(sent).filter(id => !(id in now)), now };
  }

  const api = { parseCode, changes };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const C = root.TipCalc, Store = root.Store;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } };
  const write = link => (link ? localStorage.setItem(KEY, JSON.stringify(link)) : localStorage.removeItem(KEY));
  let running = null, again = false, timer = null, onChange = () => {};

  async function post(link, body) {
    const res = await fetch(link.url, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + link.key },
      body: JSON.stringify(Object.assign({ today: C.toISODate(new Date()) }, body)),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'The budget app answered with an error (' + res.status + ').'); e.status = res.status; throw e; }
    return data;
  }

  /** Saves progress only while still connected to the same app (it may be disconnected mid-send). */
  const keep = link => { const cur = read(); if (cur && cur.key === link.key) write(link); };

  async function run(resent) {
    const link = read();
    if (!link) return;
    try {
      const todo = changes(Store.all(), link.sent, C);
      let count = null;
      const items = todo.shifts.map(s => ({ s })).concat(todo.removed.map(id => ({ id })));
      // an empty send still checks the connection, and that nothing went missing over there
      for (let i = 0; i === 0 || i < items.length; i += CHUNK) {
        const part = items.slice(i, i + CHUNK);
        count = (await post(link, { shifts: part.filter(x => x.s).map(x => x.s), removed: part.filter(x => x.id).map(x => x.id) })).count;
        for (const x of part) { if (x.s) link.sent[x.s.id] = todo.now[x.s.id]; else delete link.sent[x.id]; }
        keep(link);
      }
      link.lastSync = new Date().toISOString(); link.error = null; keep(link);
      if (!resent && typeof count === 'number' && count < Object.keys(link.sent).length) { link.sent = {}; keep(link); return run(true); }
    } catch (e) {
      // no signal: fetch throws a TypeError; it tries again when the app is next open and online
      link.error = e.status ? e.message : 'No connection right now. It will try again.';
      keep(link);
    }
  }

  function sync() {
    if (!read()) return Promise.resolve();
    if (running) { again = true; return running; }
    running = run().then(() => { running = null; onChange(); if (again) { again = false; return sync(); } });
    return running;
  }

  api.status = read;
  api.sync = sync;
  api.later = () => { clearTimeout(timer); timer = setTimeout(sync, 800); };
  api.connect = code => {
    const c = parseCode(code);
    if (!c) return false;
    write({ url: c.url, key: c.key, sent: {}, lastSync: null, error: null });
    sync();
    return true;
  };
  api.disconnect = () => { write(null); onChange(); };
  api.onChange = fn => { onChange = fn; };
  root.TipBudget = api;

  Store.onSave = api.later;
  addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  sync();
})(typeof self !== 'undefined' ? self : this);
