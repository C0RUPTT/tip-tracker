// Run: node --test tests/   (from the tip-tracker folder)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/calc.js');
const P = require('../js/parser.js');

// Text as it appears on the real "Employee Clock Out" slip (name replaced).
const REAL_SLIP = `
Employee Clock Out
Unit # 28
11/29/2026 07:48 PM
SAMPLE SERVER
Job: TP Server
Time in: 11:29 AM
Time out: 7:48 PM
Hours this shift: 08:19
Hours this week: 22:10
Sales: $1,397.90
Tipshare: $58.33
Carry Over Tips: $0.00
Declared Tips: $166.54
Charge Tips: $224.87
*** TIP TRACKING ***
****************************
Please verify your hours. You are required to report 100% of your tips.
`;

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('real slip: every field is read', () => {
  const { fields, missing } = P.parseSlip(REAL_SLIP);
  assert.deepEqual(missing, []);
  assert.equal(fields.date, '2026-11-29');
  assert.equal(fields.job, 'TP Server');
  assert.equal(fields.timeIn, '11:29');
  assert.equal(fields.timeOut, '19:48');
  near(fields.hoursShift, 8 + 19 / 60);
  near(fields.hoursWeek, 22 + 10 / 60);
  assert.equal(fields.sales, 1397.9);
  assert.equal(fields.tipShare, 58.33);
  assert.equal(fields.carryOver, 0);
  assert.equal(fields.declaredTips, 166.54);
  assert.equal(fields.chargeTips, 224.87);
});

test('real slip: math checks out and take-home does not double-subtract tip share', () => {
  assert.equal(C.declaredFrom(224.87, 58.33), 166.54);
  assert.equal(C.checkDeclared(224.87, 58.33, 166.54).status, 'ok');
  const shift = { chargeTips: 224.87, tipShare: 58.33, declaredTips: 166.54, cashTips: 20, hours: 8 + 19 / 60, wage: 2.13, carryOver: 0 };
  const p = C.shiftPay(shift);
  assert.equal(p.takeHomeTips, 186.54);           // 166.54 + 20, NOT 166.54 - 58.33 + 20
  assert.equal(p.wages, C.round2((8 + 19 / 60) * 2.13));
  assert.equal(p.total, C.round2(p.wages + 186.54));
  near(p.effectiveHourly, C.round2(p.total / (8 + 19 / 60)), 0.001);
  assert.deepEqual(C.shiftFlags(shift), []);
});

test('cash 0 means take-home = declared', () => {
  const p = C.shiftPay({ declaredTips: 166.54, cashTips: 0, hours: 8, wage: 0 });
  assert.equal(p.takeHomeTips, 166.54);
});

test('nonzero carry over is flagged and never added', () => {
  const s = { chargeTips: 100, tipShare: 20, declaredTips: 80, carryOver: 12.5, cashTips: 0, hours: 5, wage: 5 };
  assert.equal(C.shiftPay(s).takeHomeTips, 80);
  const flags = C.shiftFlags(s);
  assert.equal(flags.length, 1);
  assert.match(flags[0], /Carry Over/);
});

test('mismatch between charge-share and declared is flagged', () => {
  const flags = C.shiftFlags({ chargeTips: 100, tipShare: 20, declaredTips: 70 });
  assert.equal(flags.length, 1);
  assert.match(flags[0], /\$80\.00/);
});

test('hours parsing: H:MM is not decimal', () => {
  near(C.parseHours('08:19'), 8.316666, 1e-4);
  near(C.parseHours('8.5'), 8.5);
  near(C.parseHours('8h 19m'), 8.316666, 1e-4);
  assert.equal(C.parseHours('8:75'), null);
  assert.equal(C.parseHours(''), null);
  assert.equal(C.formatHM(8 + 19 / 60), '8:19');
  assert.equal(C.formatHoursLong(8 + 19 / 60), '8h 19m');
});

test('OCR noise: $ read as S, O for 0, spaced decimals, values on next line', () => {
  const noisy = `
11/29/2026 07:48 PM
Job: TP Server
Time in: 11:29 AM
Time out: 7:48 PM
Hours this shift: O8:19
Sales: S1,397.9O
Tlpshare: $58. 33
Carry Over Tips: $0.00
Declared Tips:
$166.54
Charge Tips $224.87
`;
  const { fields } = P.parseSlip(noisy);
  assert.equal(fields.sales, 1397.9);
  assert.equal(fields.tipShare, 58.33);
  assert.equal(fields.declaredTips, 166.54);
  assert.equal(fields.chargeTips, 224.87);
  near(fields.hoursShift, 8 + 19 / 60);
});

test('one missing tip number is computed from the other two', () => {
  const { fields, found } = P.parseSlip('Tipshare: $58.33\nCharge Tips: $224.87');
  assert.equal(fields.declaredTips, 166.54);
  assert.equal(found.declaredTips, 'computed');
});

test('weekStart is Monday, local dates', () => {
  assert.equal(C.weekStart('2026-11-29'), '2026-11-23'); // Sunday -> previous Monday
  assert.equal(C.weekStart('2026-11-30'), '2026-11-30');
  assert.equal(C.parseISODate('2026-11-29').getDay(), 0);
});

// Real Tesseract output from a small, blurry, tilted test photo: labels lost letters.
test('fuzzy labels: one or two misread letters still match', () => {
  const ocr = `Employee clock out
Unit # 28
11/29 20260 07:48 PM
SAMPLE   SERV ER
job: TP server
rime in:  11:29 AM
rime out  7:48 PM
Hours  this shift: 08:19
Hours thls week: 22:10
sales:                            $1,397 .90
ripshare:                      $58.33
carry Ovef  Tips:                $0.00
peclared Tips:               $166.54
Charge Tips:                  5224.87
xx TIP TRACKING i
1 have verified my hours and tips: 1 am
required to report 100% of my tips:`;
  const { fields, missing } = P.parseSlip(ocr);
  assert.deepEqual(missing, []);
  assert.equal(fields.date, '2026-11-29');
  assert.equal(fields.timeIn, '11:29');
  assert.equal(fields.timeOut, '19:48');
  assert.equal(fields.sales, 1397.9);
  assert.equal(fields.tipShare, 58.33);
  assert.equal(fields.carryOver, 0);
  assert.equal(fields.declaredTips, 166.54);
  assert.equal(fields.chargeTips, 224.87);
});

test('fuzzy labels do not grab unrelated lines', () => {
  const { fields } = P.parseSlip('Employee Clock Out\nUnit # 28\nI have verified my hours and tips.\nTIP TRACKING');
  for (const k of ['job', 'sales', 'tipShare', 'declaredTips', 'chargeTips', 'hoursShift']) assert.equal(fields[k], null, k);
});

test('column layout: labels first, amounts after, are paired in order', () => {
  const { fields } = P.parseSlip(`Sales:\nTipshare:\nCarry Over Tips:\nDeclared Tips:\nCharge Tips:\n$1,397.90\n$58.33\n$0.00\n$166.54\n$224.87`);
  assert.equal(fields.sales, 1397.9);
  assert.equal(fields.tipShare, 58.33);
  assert.equal(fields.carryOver, 0);
  assert.equal(fields.declaredTips, 166.54);
  assert.equal(fields.chargeTips, 224.87);
});

test('mergeParses fills gaps from a second read', () => {
  const a = P.parseSlip('Tipshare: $58.33\nHours this shift: 08:19');
  const b = P.parseSlip('Charge Tips: $224.87\nDeclared Tips: $166.54\n11/29/2026');
  const m = P.mergeParses(a, b);
  assert.equal(m.fields.chargeTips, 224.87);
  assert.equal(m.fields.declaredTips, 166.54);
  assert.equal(m.found.declaredTips, 'same line');
  assert.equal(m.fields.date, '2026-11-29');
});

test('paycheck deductions: rate from paystubs, applied to wages + Declared Tips only', () => {
  assert.equal(C.deductionRate([]), null);
  const rate = C.deductionRate([{ gross: 800, deductions: 120 }, { gross: 1200, deductions: 180 }]);
  near(rate, 0.15);
  assert.equal(C.percent(rate), '15.0%');
  assert.equal(C.keepFrom(60, rate), 51);           // "if I make $60, I keep $51"
  const shift = { declaredTips: 166.54, cashTips: 20, hours: 8 + 19 / 60, wage: 2.13 };
  const a = C.afterDeductions(shift, rate);
  // wages 17.71 + declared 166.54 = 184.25 taxed; 15% = 27.64; total 204.25 - 27.64 = 176.61
  assert.equal(a.taxed, 184.25);
  assert.equal(a.deductions, 27.64);
  assert.equal(a.kept, 176.61);                     // the $20 cash is kept in full
  assert.equal(C.afterDeductions(shift, null), null);
  const sum = C.summarize([shift, shift], rate);
  assert.equal(sum.kept, 353.22);
  assert.equal(C.summarize([shift], null).kept, null);
});

// ── tax estimate without a paystub (Oregon, single, 2026 tables) ──
const T = require('../js/tax.js');

test('tax estimate: $40,000 a year, $36,000 of it tips', () => {
  const e = T.yearlyTaxes(40000, 36000, 2026);
  // federal: 40,000 - 16,100 - 25,000 (tips) < 0  -> $0
  assert.equal(e.federal, 0);
  near(e.fica, 3060, 0.01);                       // 7.65%
  // Oregon: 40,000 - 25,000 - 0 - 2,910 = 12,090 -> 216.13 + 462.38 + 60.38 = 738.88 - 263 = 475.88
  near(e.oregon, 475.875, 0.01);
  near(e.paidLeave, 240, 0.01);
  near(e.transit, 40, 0.01);
  near(e.rate, (3060 + 475.875 + 240 + 40) / 40000, 1e-9); // about 9.5%
});

test('tax estimate: no tips means no tips deduction, federal brackets apply', () => {
  const e = T.yearlyTaxes(50000, 0, 2026);
  // 50,000 - 16,100 = 33,900 -> 1,240 + (33,900 - 12,400) x 12% = 1,240 + 2,580 = 3,820
  near(e.federal, 3820, 0.01);
  // Oregon: 50,000 - 3,820 - 2,910 = 43,270 -> 216.13 + 462.38 + 31,870 x 8.75% = 3,467.13 - 263 = 3,465.13 (rounded pieces)
  near(e.oregon, 0.0475 * 4550 + 0.0675 * 6850 + 0.0875 * (43270 - 11400) - 263, 0.01);
});

test('tax estimate from shifts: paced over at least 14 days, cash tips not counted', () => {
  const shifts = [{ date: '2026-12-01', declaredTips: 166.54, cashTips: 50, hours: 8 + 19 / 60, wage: 2.13 }];
  const e = T.estimateFromShifts(shifts, '2026-12-04');
  // one shift = 17.71 + 166.54 = 184.25 per 14 days -> x 365/14
  near(e.income, 184.25 * 365 / 14, 0.01);
  assert.equal(e.shiftsUsed, 1);
  assert.equal(e.taxYear, 2026);
  assert.ok(e.rate > 0.08 && e.rate < 0.12, String(e.rate));
  // with no shifts: only payroll taxes (7.65% + 0.6% + 0.1%)
  near(T.estimateFromShifts([], '2026-12-04').rate, 0.0835, 1e-9);
});

test('unpaid break, overtime and tip in', () => {
  const s = { hours: 8.5, breakMinutes: 30, wage: 16.8, payMultiplier: 1.5, declaredTips: 100, cashTips: 10, tipIn: 15 };
  const p = C.shiftPay(s);
  assert.equal(p.hours, 8);                   // 8:30 minus 30 min break
  assert.equal(p.wages, 201.6);               // 8 x 16.80 x 1.5
  assert.equal(p.takeHomeTips, 125);          // 100 + 10 + 15
  assert.equal(p.total, 326.6);
  assert.equal(p.effectiveHourly, 40.83);
  // taxes apply to wages + declared + tip in (not cash); none for a job outside payroll
  assert.equal(C.afterDeductions(s, 0.1).deductions, 31.66);
  const off = C.afterDeductions(s, 0.1, false);
  assert.equal(off.deductions, 0);
  assert.equal(off.kept, 326.6);
});

test('summarize: totals by kind, per-job payroll', () => {
  const a = { jobId: 'r', hours: 8, wage: 16.8, chargeTips: 224.87, tipShare: 58.33, declaredTips: 166.54, cashTips: 20, sales: 1397.9 };
  const b = { jobId: 'b', hours: 4, wage: 22, cashTips: 0 };
  const t = C.summarize([a, b], 0.1, s => s.jobId === 'r');
  assert.equal(t.count, 2);
  assert.equal(t.hours, 12);
  assert.equal(t.wages, 222.4);               // 134.40 + 88
  assert.equal(t.chargeTips, 224.87);
  assert.equal(t.tipShare, 58.33);
  assert.equal(t.cash, 20);
  assert.equal(t.total, 408.94);              // 222.40 + 166.54 + 20
  // kept: restaurant 320.94 - 10% of (134.40 + 166.54) = 290.85; babysitting 88 untouched
  assert.equal(t.kept, 378.85);
});

test('overtime: from the slip\'s Hours this week, only the part past 40', () => {
  const s = { id: 'x', jobId: 'r', date: '2026-11-27', hours: 8, hoursWeek: 44, wage: 16.8 };
  const o = C.overtimeFor(s, [], 1);
  assert.equal(o.from, 'slip');
  assert.equal(o.before, 36);
  assert.equal(o.otHours, 4);
  // the real slip: 22:10 this week -> no overtime
  assert.equal(C.overtimeFor({ jobId: 'r', date: '2026-11-29', hours: 8 + 19 / 60, hoursWeek: 22 + 10 / 60 }, [], 1).otHours, 0);
  // a misread week total smaller than the shift is ignored
  assert.equal(C.overtimeFor({ jobId: 'r', date: '2026-11-29', hours: 8, hoursWeek: 2 }, [], 1).from, 'log');
});

test('overtime: from logged shifts in the same workweek and job', () => {
  const mk = (id, date, hours, jobId = 'r', extra = {}) => Object.assign({ id, jobId, date, hours }, extra);
  const all = [
    mk('a', '2026-11-23', 9), mk('b', '2026-11-24', 9), mk('c', '2026-11-25', 9), mk('d', '2026-11-26', 9), // Mon-Thu: 36h
    mk('z', '2026-11-22', 10),            // Sunday before: other week (week starts Monday)
    mk('y', '2026-11-25', 10, 'b'),       // other job
  ];
  const fri = mk('f', '2026-11-27', 8.5, 'r', { breakMinutes: 30 }); // 8h paid
  assert.equal(C.overtimeFor(fri, all, 1).otHours, 4);
  // workweek starting Sunday pulls the 10h Sunday shift in: 46 before -> all 8h overtime
  assert.equal(C.overtimeFor(fri, all, 0).otHours, 8);
  // a later shift in the week doesn't count toward an earlier one
  assert.equal(C.overtimeFor(all[0], all.concat(fri), 1).otHours, 0);
});

test('overtime pay: regular hours at wage, overtime at 1.5x; old whole-shift multiplier still works', () => {
  const p = C.shiftPay({ hours: 8, wage: 16.8, otHours: 4, cashTips: 0 });
  assert.equal(p.otHours, 4);
  assert.equal(p.wages, 168);                 // 4 x 16.80 + 4 x 25.20
  const old = C.shiftPay({ hours: 8, wage: 16.8, payMultiplier: 1.5 });
  assert.equal(old.wages, 201.6);
  assert.equal(C.summarize([{ hours: 8, wage: 16.8, otHours: 4 }, { hours: 5, wage: 16.8 }]).otHours, 4);
  assert.equal(C.weekStart('2026-11-29', 0), '2026-11-29'); // Sunday start
  assert.equal(C.weekStart('2026-11-28', 0), '2026-11-22');
});

test('hours typed on a number pad get their colon', () => {
  assert.equal(C.autoColonHours('819'), '8:19');
  assert.equal(C.autoColonHours('2210'), '22:10');
  assert.equal(C.autoColonHours('130'), '1:30');
  assert.equal(C.autoColonHours('8'), '8');
  assert.equal(C.autoColonHours('40'), '40');
  assert.equal(C.autoColonHours('8.5'), '8.5');
  assert.equal(C.autoColonHours('22:10'), '22:10');
  assert.equal(C.formatHoursSpoken(C.parseHours('22:10')), '22 hours 10 minutes');
  assert.equal(C.formatHoursSpoken(1), '1 hour');
});

// ── double shift: lunch + dinner on one checkout sheet ──
const DOUBLE_SHEET = `
Employee Clock Out
Unit # 28
11/29/2026 09:05 PM
SAMPLE SERVER
Job: TP Server
Time in: 10:58 AM
Time out: 3:02 PM
Hours this shift: 04:04
Hours this week: 18:00
Sales: $612.40
Tipshare: $24.10
Carry Over Tips: $0.00
Declared Tips: $71.90
Charge Tips: $96.00
Employee Clock Out
Unit # 28
11/29/2026 09:05 PM
Job: TP Server
Time in: 4:30 PM
Time out: 9:05 PM
Hours this shift: 04:35
Hours this week: 22:35
Sales: $880.10
Tipshare: $34.23
Carry Over Tips: $0.00
Declared Tips: $106.64
Charge Tips: $140.87
*** TIP TRACKING ***
Please verify your hours. You are required to report 100% of your tips.
`;

test('double shift sheet: two shifts, each with its own hours and tips', () => {
  const shifts = P.parseShifts(DOUBLE_SHEET);
  assert.equal(shifts.length, 2);
  const [a, b] = shifts.map(s => s.fields);
  assert.equal(a.date, '2026-11-29'); assert.equal(b.date, '2026-11-29');
  assert.equal(a.timeIn, '10:58'); assert.equal(a.timeOut, '15:02'); near(a.hoursShift, 4 + 4 / 60);
  assert.equal(a.declaredTips, 71.9); assert.equal(a.chargeTips, 96); assert.equal(a.tipShare, 24.1);
  assert.equal(b.timeIn, '16:30'); assert.equal(b.timeOut, '21:05'); near(b.hoursShift, 4 + 35 / 60);
  assert.equal(b.declaredTips, 106.64); assert.equal(b.chargeTips, 140.87); assert.equal(b.tipShare, 34.23);
});

test('a one-shift slip is still one shift', () => {
  const shifts = P.parseShifts(REAL_SLIP);
  assert.equal(shifts.length, 1);
  assert.deepEqual(shifts[0].fields, P.parseSlip(REAL_SLIP).fields);
});

test('double shift sheet with the date printed once and a total block: total is not a third shift', () => {
  const text = `11/29/2026
LUNCH
Time in: 11:00 AM
Time out: 3:00 PM
Hours this shift: 04:00
Declared Tips: $70.00
Charge Tips: $90.00
DINNER
Time in: 5:00 PM
Time out: 9:30 PM
Hours this shift: 04:30
Declared Tips: $110.00
Charge Tips: $140.00
TOTAL
Hours this shift: 08:30
Declared Tips: $180.00
Charge Tips: $230.00`;
  const shifts = P.parseShifts(text);
  assert.equal(shifts.length, 2);
  assert.deepEqual(shifts.map(s => s.fields.date), ['2026-11-29', '2026-11-29']);
  assert.deepEqual(shifts.map(s => s.fields.declaredTips), [70, 110]);
});

test('an OCR scrap that repeats one label does not become a shift', () => {
  const shifts = P.parseShifts(REAL_SLIP + '\nTipshare: $58.33\n');
  assert.equal(shifts.length, 1);
});

test('no double counting: scanning a shift that is already saved', () => {
  const lunch = { id: 'l', date: '2026-11-29', timeIn: '10:58', timeOut: '15:02', hours: 4 + 4 / 60, declaredTips: 71.9, chargeTips: 96, tipShare: 24.1, cashTips: 20 };
  const dinner = { id: 'd', date: '2026-11-29', timeIn: '16:30', timeOut: '21:05', hours: 4 + 35 / 60, declaredTips: 106.64, chargeTips: 140.87, tipShare: 34.23 };
  const read = s => Object.assign({}, s, { id: undefined, cashTips: undefined });
  // lunch slip saved, then the lunch + dinner sheet: lunch skipped, dinner new
  assert.equal(C.compareToSaved(read(lunch), [lunch]).action, 'skip');
  assert.equal(C.compareToSaved(read(dinner), [lunch]).action, 'new');
  // both saved from the big sheet, then the separate slips: both skipped
  assert.equal(C.compareToSaved(read(dinner), [lunch, dinner]).action, 'skip');
  // another day is never a match
  assert.equal(C.compareToSaved(Object.assign(read(lunch), { date: '2026-11-30' }), [lunch]).action, 'new');
  // same shift, numbers changed (slip reprinted later): replaces the saved one
  const r = C.compareToSaved(Object.assign(read(lunch), { declaredTips: 80, chargeTips: 104.1 }), [lunch, dinner]);
  assert.equal(r.action, 'overlap'); assert.equal(r.suggest, 'replace'); assert.deepEqual(r.matches.map(x => x.id), ['l']);
  // the whole double saved as one shift, then the lunch slip (same time in): suggested as the same shift
  const whole = { id: 'w', date: '2026-11-29', timeIn: '10:58', timeOut: '21:05', hours: 8 + 39 / 60, declaredTips: 178.54 };
  assert.deepEqual([C.compareToSaved(read(lunch), [whole]).action, C.compareToSaved(read(lunch), [whole]).suggest], ['overlap', 'replace']);
  // lunch and dinner saved, then one slip for the whole day: suggested to replace both
  const r2 = C.compareToSaved(read(whole), [lunch, dinner]);
  assert.equal(r2.action, 'overlap'); assert.equal(r2.suggest, 'replace'); assert.deepEqual(r2.matches.map(x => x.id).sort(), ['d', 'l']);
  // no times on the saved one: matched by the same hours and tips
  assert.equal(C.compareToSaved(read(lunch), [Object.assign({}, lunch, { timeIn: '', timeOut: '' })]).action, 'skip');
});

test('cash tips are never taxed: not in deductions, not in the tax estimate', () => {
  const base = { date: '2026-11-29', hours: 8, wage: 16.8, declaredTips: 166.54, chargeTips: 224.87, tipShare: 58.33 };
  const noCash = C.afterDeductions(base, 0.2, true);
  const withCash = C.afterDeductions(Object.assign({}, base, { cashTips: 100 }), 0.2, true);
  assert.equal(withCash.taxed, noCash.taxed);            // cash is not part of what's taxed
  assert.equal(withCash.deductions, noCash.deductions);  // so taxes don't change
  assert.equal(withCash.kept, C.round2(noCash.kept + 100)); // all $100 of cash is kept
  const T = require('../js/tax.js');
  const a = T.estimateFromShifts([base], '2026-11-30'), b = T.estimateFromShifts([Object.assign({}, base, { cashTips: 500 })], '2026-11-30');
  assert.equal(b.total, a.total); assert.equal(b.rate, a.rate);
});

test('extra pay on the stubs: what the check paid beyond the logged shifts', () => {
  const job = { id: 'j', payroll: true };
  const sh = (date, declaredTips, hours) => ({ id: date, jobId: 'j', date, hours, wage: 16.8, declaredTips, cashTips: 50 });
  const shifts = [sh('2026-12-04', 400, 20), sh('2026-12-09', 450, 15), sh('2026-12-16', 500, 20), sh('2026-12-19', 64, 0)];
  const stubs = [{ id: 'b', date: '2026-12-14', gross: 766, deductions: 153.2 }, { id: 'c', date: '2026-12-21', gross: 742, deductions: 148.4 }];
  // the check date (Dec 14, a Monday) or the day the money landed (Dec 10) both mean Nov 30 - Dec 6
  for (const pay of [null, { freq: 'weekly', startDay: 1, payDay: 4 }]) {
    assert.equal(C.stubPeriod('2026-12-14', pay, 1).from, '2026-11-30');
    assert.equal(C.stubPeriod('2026-12-10', pay, 1).from, '2026-11-30');
  }
  const x = C.extraPay(stubs, shifts, [job], 1);
  near(x.stubs.b.extra, 30, 0.02); near(x.stubs.c.extra, 40, 0.02);
  near(x.average.j, 35, 0.02);
  const r = C.deductionRate(stubs), kept = list => C.addExtra(C.summarize(list, r), C.extraFor(list, shifts, x, [job], 1), r).onCheckKept;
  near(kept([shifts[0]]), 612.8, 0.02);  // what really landed
  near(kept([shifts[1]]), 593.6, 0.02);
  near(kept(shifts.slice(2)), C.round2((900 + 35) * (1 - r)), 0.5); // no stub yet: the average, once for the week
  near(C.extraFor([shifts[2]], shifts, x, [job], 1), 17.5, 0.02);          // half the week's shifts, half the extra
  // a missing shift isn't extra pay
  const miss = C.extraPay(stubs, [sh('2026-12-04', 300, 18)], [job], 1);
  assert.equal(miss.stubs.b.ok, false); assert.deepEqual(miss.average, {});
  assert.equal(C.extraFor(shifts, shifts, miss, [job], 1), 0);
});

test('a saved shift with a mistyped year is judged by the day it was saved', () => {
  const saved = '2026-12-06T18:00:00.000Z';
  assert.equal(C.fixSavedYear({ date: '2020-12-05', createdAt: saved }), '2026-12-05');
  assert.equal(C.fixSavedYear({ date: '2026-12-05', createdAt: saved }), '2026-12-05');
  assert.equal(C.fixSavedYear({ date: '2025-12-05', createdAt: saved }), '2025-12-05');
  assert.equal(C.fixSavedYear({ date: '2020-12-05' }), '2020-12-05');
});

// ── budget app connection ──
const B = require('../js/budget.js');

test('budget app: the connect code', () => {
  const key = 'a'.repeat(48);
  assert.deepEqual(B.parseCode(`  https://b.example/api/tips#${key}\n`), { url: 'https://b.example/api/tips', key });
  for (const bad of ['', 'hello', 'https://b.example/api/tips', `http://b.example/api/tips#${key}`, 'https://b.example/api/tips#short']) assert.equal(B.parseCode(bad), null);
});

test('budget app: sends only cash, and only what changed', () => {
  const a = { id: 'a', date: '2026-12-08', cashTips: 40, declaredTips: 100, hours: 5, wage: 16.8 };
  const b = { id: 'b', date: '2026-12-09', cashTips: 0, declaredTips: 90 };
  const first = B.changes([a, b], {}, C);
  assert.deepEqual(first.shifts, [{ id: 'a', date: '2026-12-08', cash: 40 }]);
  assert.deepEqual(B.changes([a, b], first.now, C).shifts, []);
  assert.deepEqual(B.changes([Object.assign({}, a, { cashTips: 55 }), b], first.now, C).shifts, [{ id: 'a', date: '2026-12-08', cash: 55 }]);
  assert.deepEqual(B.changes([b], first.now, C).removed, ['a']);                                  // deleted
  assert.deepEqual(B.changes([Object.assign({}, a, { cashTips: 0 })], first.now, C).removed, ['a']); // no cash after all
});

test('banquet checkout during the regular shift: tips count, shared time counts once', () => {
  const shift = { id: 'r', date: '2026-12-05', timeIn: '11:00', timeOut: '21:00', hours: 10, declaredTips: 150 };
  const banquet = { date: '2026-12-05', timeIn: '14:00', timeOut: '17:30', hours: 3.5, declaredTips: 220 };
  const cmp = C.compareToSaved(banquet, [shift]);
  assert.equal(cmp.action, 'overlap'); assert.equal(cmp.suggest, 'extra');
  assert.equal(C.overlapMinutes(banquet, shift), 210);
  // regular shift saved first: the banquet gives up its time
  assert.deepEqual(C.splitOverlap(banquet, [shift]), { own: ['r'], shrink: [] });
  const saved = Object.assign({ id: 'b', slipHours: 3.5, overlapIds: ['r'] }, banquet);
  saved.hours = C.countedHours(saved, [shift]);
  assert.equal(saved.hours, 0);
  const day = C.summarize([shift, saved]);
  assert.equal(day.hours, 10);                // 11:00-21:00 once, not 13.5 hours
  assert.equal(day.tips, 370);                // both checkouts' tips
  // banquet runs past clock out: only the extra time counts
  const late = Object.assign({}, banquet, { timeIn: '19:00', timeOut: '22:30', slipHours: 3.5 });
  assert.equal(C.countedHours(late, [shift]), 1.5);
  // banquet saved first, then the regular shift: the banquet (the shorter one) gives up the time
  const b2 = Object.assign({ id: 'b' }, banquet);
  assert.equal(C.compareToSaved(Object.assign({}, shift, { id: undefined }), [b2]).suggest, 'extra');
  assert.deepEqual(C.splitOverlap(Object.assign({}, shift, { id: undefined }), [b2]), { own: [], shrink: ['b'] });
  // scanning the banquet slip again: same slip hours and tips -> already saved
  assert.equal(C.compareToSaved(Object.assign({}, banquet), [shift, saved]).action, 'skip');
});

// ── what OCR really made of a folded, real lunch + dinner sheet and a banquet slip (names removed) ──
const REAL_DOUBLE_OCR = `:        Employee Clock Out             w= a de ;
Unit # 28                 12/05/2026 b>, 5 2
EE —         0:53 PH     a =
BP Server                           Re
/            Time in:          12:45 PM                pray ga ©
, Ses   Time out:        4:06 PM            4        SK
.    pl Hours this shift: 03:21                i            == =
(ll Hours this week: 10:54                 E             a
‘         Sales:          $363.79                 E                =
.  2         Tipshare:        $15.46                 e                 z
       Carry Over Tips: $0.00                  E
2 Ue    Declared Tips: $27.43               :
pas Wl Charge Tips:     $42.89
-            Bik TIP TRACKING *o            |                 :
AEE A Job: TP Server                           E
Ce        Time in:           4:28 PM               i
er        iRmEsOUL:      8:53 PM               E
Ca        Hours this shift: 04:25
=         Hours this week: 15:19
Te         Sales:          $277.35
A         Tipshare:        $11.79                      x         v,
Er        lM Carry Over Tips: $0.00                 :                 :
<7             Declared Tips: $29.85
=                 Charge Tips:      $41.64
-                  kkk TIP TRACKING *ok+
Ry        This is verification for hours                       N            :
a          WH [Keep this for your records                                 x
Federal law requires you to report     | =        py`;

test('real lunch + dinner sheet: both shifts, and a garbled "Time out" is worked out from the hours', () => {
  const s = P.parseShifts(REAL_DOUBLE_OCR).map(p => p.fields);
  assert.equal(s.length, 2);
  assert.deepEqual([s[0].date, s[0].timeIn, s[0].timeOut, C.formatHM(s[0].hoursShift), s[0].declaredTips, s[0].chargeTips, s[0].tipShare], ['2026-12-05', '12:45', '16:06', '3:21', 27.43, 42.89, 15.46]);
  assert.deepEqual([s[1].date, s[1].timeIn, s[1].timeOut, C.formatHM(s[1].hoursShift), s[1].declaredTips, s[1].chargeTips, s[1].tipShare], ['2026-12-05', '16:28', '20:53', '4:25', 29.85, 41.64, 11.79]);
  assert.equal(s[0].banquet, false);
});

const BANQUET_PASS1 = `= — 3             Employee Clock Out             fb, Sea  > :
Fammmm Unit 4 20            12/06/2026 cA
r ae  Banquet 1                    08:48 PM   7  x Je
ER Job: TP Server                      a
of BRRLEEUE          6:34 PM             Ge
> Time out:          3:48 PM              %      re
BRIN fours this shift: 02:14                    LSE
SE 0Us this week:   04:58                 =     :
Ee Colcs:            $720.70              a
se,    Carry Over Tips: $0.00
a     Declared Tips: $119.37                 =
=     Charge Tips:     $150.00               E
——               sxx TIP TRACKING **             A
Report 100% of your tips!!          2           |`;
const BANQUET_PASS2 = `ro         Employee Clock Out          RY: Gp . Li
grec Unit # 28                 12/05/2026 WEAR esis oar
== eed Job: TP Server                          rT
= Fa line nm         5:34 PM            BF x 2 4
a. Oo Time out:           8:48 PM               \\ EN
SESW Hours this shift: 02:14                ew ae =
=  Hours this week: ~~ 04:58               N=
Eo] Sales:           $720.70                EE
= V4 carry Over Tips: $0.00                  Et ue
= 4    Declared Tips: ~~ $113.37              A Ef oneE
=F AY Charge Tips:     $150.00                 EE`;

test('real banquet slip: misread times are fixed by the hours and the printed time; a date the two reads disagree on is flagged', () => {
  const [b] = P.mergeShiftLists(P.parseShifts(BANQUET_PASS1), P.parseShifts(BANQUET_PASS2));
  const f = b.fields;
  assert.equal(f.banquet, true);
  assert.deepEqual([f.timeIn, f.timeOut, C.formatHM(f.hoursShift)], ['18:34', '20:48', '2:14']); // not 3:48 PM / 5:34 PM
  assert.deepEqual([f.declaredTips, f.chargeTips, f.tipShare], [119.37, 150, 30.63]);          // not $113.37
  assert.equal(b.found.date, 'check');
  assert.deepEqual([f.date, b.dateAlt].sort(), ['2026-12-05', '2026-12-06']);
});

test('banquet: tips split between the servers, no hours, never mistaken for the regular shift', () => {
  const dinner = { id: 'd', date: '2026-12-05', timeIn: '16:28', timeOut: '20:53', hours: 4 + 25 / 60, wage: 16.8, declaredTips: 29.85, chargeTips: 41.64, tipShare: 11.79 };
  const banquet = { id: 'b', date: '2026-12-05', banquet: true, shareCount: 2, timeIn: '18:34', timeOut: '20:48', slipHours: 2 + 14 / 60, hours: 0, declaredTips: 119.37, chargeTips: 150, tipShare: 30.63 };
  const p = C.shiftPay(banquet);
  assert.equal(p.declared, 59.69); assert.equal(p.hours, 0); assert.equal(p.wages, 0); assert.equal(p.total, 59.69);
  assert.equal(C.compareToSaved(Object.assign({}, banquet, { id: undefined }), [dinner]).action, 'new');
  assert.equal(C.compareToSaved(Object.assign({}, dinner, { id: undefined }), [banquet]).action, 'new');
  assert.equal(C.compareToSaved(Object.assign({}, banquet, { id: undefined }), [dinner, banquet]).action, 'skip'); // the same banquet slip again
  const day = C.summarize([dinner, banquet], 0.1);
  assert.equal(C.formatHM(day.hours), '4:25');
  assert.equal(day.declared, C.round2(29.85 + 59.69));
  assert.equal(C.afterDeductions(banquet, 0.1, true).taxed, 59.69); // only your half goes to payroll
});

test('a banquet saved on the wrong day goes back to the day of the shift it was part of', () => {
  const lunch = { id: 'l', date: '2026-12-05', timeIn: '12:45', timeOut: '16:06', hours: 3.35, declaredTips: 27.43 };
  const dinner = { id: 'd', date: '2026-12-05', timeIn: '16:28', timeOut: '20:53', hours: 4 + 25 / 60, declaredTips: 29.85 };
  const banquet = { id: 'b', date: '2026-12-06', banquet: true, shareCount: 2, timeIn: '18:34', timeOut: '20:48', hours: 0, declaredTips: 119.37 };
  assert.equal(C.banquetHome(banquet, [lunch, dinner, banquet]), '2026-12-05');
  assert.equal(C.banquetHome(Object.assign({}, banquet, { date: '2026-12-05' }), [lunch, dinner]), null);      // already right
  assert.equal(C.banquetHome(banquet, [lunch, banquet]), null);                                                  // no shift covers it
  assert.equal(C.banquetHome(Object.assign({}, banquet, { dateConfirmed: true }), [dinner]), null);               // moved by hand: left alone
  assert.equal(C.banquetHome(banquet, [dinner, Object.assign({}, dinner, { id: 'x', date: '2026-12-07' })]), null); // two candidates: can't tell
  assert.equal(C.banquetHome(Object.assign({}, banquet, { date: '2026-12-20' }), [dinner]), null);              // more than a week away
});

test('day totals: a banquet adds its tips to the day and is part of a shift, not one more shift', () => {
  const lunch = { date: '2026-12-05', hours: 3.35, wage: 16.8, declaredTips: 27.43, cashTips: 0 };
  const dinner = { date: '2026-12-05', hours: 4 + 25 / 60, wage: 16.8, declaredTips: 29.85, cashTips: 10 };
  const banquet = { date: '2026-12-05', banquet: true, shareCount: 2, timeIn: '18:34', timeOut: '20:48', hours: 0, declaredTips: 119.37 };
  const without = C.summarize([lunch, dinner]), withB = C.summarize([lunch, dinner, banquet]);
  assert.equal(withB.tips, C.round2(without.tips + 59.69));
  assert.equal(withB.hours, without.hours);
  assert.equal(withB.count, 2);
  assert.ok(withB.effectiveHourly > without.effectiveHourly);
  assert.equal(C.summarize([banquet]).count, 1); // a banquet with no shift logged that day still counts as one
});

test('position suggestions: most used and most recent first, matched as you type', () => {
  const sh = (date, job) => ({ date, job });
  const shifts = [
    sh('2026-12-05', 'TP Server'), sh('2026-12-04', 'TP Server'), sh('2026-12-01', 'tp server'), sh('2026-11-28', 'TP Server'),
    sh('2026-12-05', 'Banquet Server'),
    sh('2026-06-01', 'Host'), sh('2026-06-02', 'Host'), sh('2026-06-03', 'Host'), sh('2026-06-04', 'Host'), sh('2026-06-05', 'Host'), // many, but long ago
    sh('2026-12-02', 'Bartender'), sh('2026-12-03', ''),
  ];
  const names = (t, n) => C.jobSuggestions(shifts, t, '2026-12-06', n).map(j => j.name);
  assert.deepEqual(names(''), ['TP Server', 'Banquet Server', 'Bartender']);          // empty box: top 3 (one use yesterday beats one use 4 days ago)
  assert.equal(C.jobSuggestions(shifts, '', '2026-12-06')[0].uses, 4);                 // any capitalisation is the same job
  assert.deepEqual(names('b'), ['Banquet Server', 'Bartender']);
  assert.deepEqual(names('ser'), ['TP Server', 'Banquet Server']);                     // a word starting with it
  assert.deepEqual(names('ho'), ['Host']);
  assert.deepEqual(names('TP Server'), []);                                            // already typed: nothing to suggest
  assert.deepEqual(names('zz'), []);
  assert.deepEqual(C.jobSuggestions([], '', '2026-12-06'), []);
});

test('a misread year on a slip: never in the future, never years ago', () => {
  const T = '2026-12-06';
  assert.equal(C.fixSlipYear('2028-12-05', T), '2026-12-05');   // 6 read as 8
  assert.equal(C.fixSlipYear('2020-12-05', T), '2026-12-05');   // 6 read as 0
  assert.equal(C.fixSlipYear('2026-12-05', T), '2026-12-05');   // fine
  assert.equal(C.fixSlipYear('2026-12-07', T), '2026-12-07');   // tomorrow is allowed (time zones)
  assert.equal(C.fixSlipYear('2028-12-20', T), '2025-12-20');   // this year's 12/20 hasn't happened yet
  assert.equal(C.fixSlipYear('2025-06-01', T), '2025-06-01');   // last year: fine
  assert.equal(C.fixSlipYear('2029-02-29', '2026-03-10'), '2029-02-29'); // no such day lately: left for you to fix
});

test('paystub advice: 1 to start, 3 recent is ideal, old ones flagged', () => {
  const T = '2026-12-06', st = (date) => ({ date, gross: 800, deductions: 110 });
  assert.equal(C.paystubAdvice([], T).status, 'none');
  assert.match(C.paystubAdvice([], T).text, /2–3 recent paystubs.*3 is ideal/);
  assert.equal(C.paystubAdvice([st('2026-11-27')], T).status, 'start');
  assert.equal(C.paystubAdvice([st('2026-11-27'), st('2026-11-13')], T).status, 'good');
  const three = C.paystubAdvice([st('2026-11-27'), st('2026-11-13'), st('2026-10-30')], T);
  assert.equal(three.status, 'plenty'); assert.equal(three.old.length, 0);
  // last year's and 7-month-old stubs don't count as recent, and are flagged
  const mixed = C.paystubAdvice([st('2026-11-27'), st('2025-12-19'), st('2026-04-10')], T);
  assert.equal(mixed.recent, 1); assert.equal(mixed.old.length, 2); assert.match(mixed.text, /2 paystubs are old/);
  assert.equal(C.paystubAdvice([{ gross: 800, deductions: 100 }], T).recent, 1); // no date: counted as recent
});

test('tip share paid in cash: not taken out of the card tips, and the cash typed is what you kept', () => {
  // an all-cash banquet: the slip says Charge $0, Tipshare $33, Declared -$33; split 2 ways, $59 kept in cash
  const cashParty = { banquet: true, shareCount: 2, hours: 0, chargeTips: 0, tipShare: 33, declaredTips: -33, cashTips: 59, tipShareCash: true };
  let p = C.shiftPay(cashParty);
  assert.equal(p.declared, 0);
  assert.equal(p.tipShareCash, 16.5);
  assert.equal(p.takeHomeTips, 59);
  // without the box the same slip takes your $16.50 out of the cash
  assert.equal(C.shiftPay(Object.assign({}, cashParty, { tipShareCash: false })).takeHomeTips, 42.5);
  // some card tips too: you keep all of them (split), since the tip share came out of cash
  p = C.shiftPay({ banquet: true, shareCount: 2, hours: 0, chargeTips: 40, tipShare: 33, declaredTips: 7, cashTips: 30, tipShareCash: true });
  assert.equal(p.declared, 20);
  assert.equal(p.takeHomeTips, 50);
  // a regular shift; and a slip with no Charge Tips line: Declared + Tipshare
  assert.equal(C.shiftPay({ hours: 5, chargeTips: 100, tipShare: 20, declaredTips: 80, tipShareCash: true }).declared, 100);
  assert.equal(C.slipTips({ tipShare: 20, declaredTips: 80, tipShareCash: true }), 100);
  assert.equal(C.slipTips({ tipShare: 20, declaredTips: 80 }), 80);
});

// ── pay periods and paydays ──────────────────────────────────────────────
test('weekly pay: Mon–Sun, paid the Thursday after', () => {
  const pay = { freq: 'weekly', startDay: 1, payDay: 4 };
  for (const d of ['2026-11-23', '2026-11-26', '2026-11-29']) {
    assert.deepEqual(C.payPeriodFor(d, pay), { from: '2026-11-23', to: '2026-11-29', payday: '2026-12-03' });
  }
  assert.equal(C.payPeriodFor('2026-11-30', pay).payday, '2026-12-10');
  assert.equal(C.payPeriodFor('2026-11-30', Object.assign({}, pay, { payLagWeeks: 1 })).payday, '2026-12-17');
  // payday on the same weekday the period ends: the next one, not the same day
  assert.equal(C.payPeriodFor('2026-11-23', { freq: 'weekly', startDay: 1, payDay: 0 }).payday, '2026-12-06');
});

test('biweekly, semimonthly and monthly pay periods', () => {
  const b = { freq: 'biweekly', anchor: '2026-11-08', payDay: 5 };
  assert.deepEqual(C.payPeriodFor('2026-11-21', b), { from: '2026-11-08', to: '2026-11-21', payday: '2026-11-27' });
  assert.deepEqual(C.payPeriodFor('2026-11-22', b), { from: '2026-11-22', to: '2026-12-05', payday: '2026-12-11' });
  assert.equal(C.payPeriodFor('2026-11-01', b).from, '2026-10-25'); // before the anchor
  assert.equal(C.payPeriodFor('2027-03-20', b).from, '2027-03-14'); // across daylight saving
  assert.equal(C.payPeriodFor('2026-11-01', { freq: 'biweekly' }), null);
  assert.deepEqual(C.payPeriodFor('2026-02-20', { freq: 'semimonthly', payDelay: 5 }), { from: '2026-02-16', to: '2026-02-28', payday: '2026-03-05' });
  assert.deepEqual(C.payPeriodFor('2026-02-15', { freq: 'semimonthly', payDelay: 0 }), { from: '2026-02-01', to: '2026-02-15', payday: '2026-02-15' });
  assert.deepEqual(C.payPeriodFor('2026-12-31', { freq: 'monthly', payDelay: 7 }), { from: '2026-12-01', to: '2026-12-31', payday: '2027-01-07' });
  assert.equal(C.payPeriodFor('2026-12-31', null), null);
});

test('paychecksAround: the checks still to come, and the last one paid', () => {
  const pay = { freq: 'weekly', startDay: 1, payDay: 4 };
  const fri = C.paychecksAround('2026-12-11', pay);
  assert.deepEqual(fri.upcoming.map(p => p.payday), ['2026-12-17']);
  assert.equal(fri.last.payday, '2026-12-10');
  // Mon–Thu: last week's check hasn't come yet, so two are coming
  const tue = C.paychecksAround('2026-12-08', pay);
  assert.deepEqual(tue.upcoming.map(p => p.from), ['2026-11-30', '2026-12-07']);
  assert.equal(tue.last.payday, '2026-12-03');
  assert.equal(C.paychecksAround('2026-12-10', pay).upcoming[0].payday, '2026-12-10'); // payday is today
});

test('summarize: on the paycheck vs cash in hand', () => {
  const shifts = [
    { date: '2026-12-07', hours: 5, wage: 16.8, declaredTips: 100, cashTips: 40, tipIn: 10 },
    { date: '2026-12-08', hours: 0, banquet: true, shareCount: 2, declaredTips: 120, cashTips: 0 },
  ];
  const t = C.summarize(shifts, 0.2);
  assert.equal(t.onCheck, 84 + 100 + 10 + 60);
  assert.equal(t.cash, 40);
  assert.equal(C.round2(t.onCheck + t.cash), t.total);
  assert.equal(t.onCheckKept, C.round2(254 * 0.8));
  assert.equal(C.summarize(shifts).onCheckKept, null);
  // a job not paid through payroll: nothing comes out of its pay
  assert.equal(C.summarize(shifts, 0.2, () => false).onCheckKept, 254);
});

const slipWith = (tin, hours, week) => `Employee Clock Out
Unit # 28                12/23/2026
03:11 PM
Job: TP Server
${tin}
Time out:           3:11 PM
Hours this shift:   ${hours}
Hours this week:    ${week}
Sales:             $794.03
Tipshare:          $33.75
Carry Over Tips:   $0.00
Declared Tips:     $97.84
Charge Tips:       $131.59`;

test('"03:40" misread as 13:40: fixed from the times, or from Hours this week', () => {
  const read = (...a) => { const [p] = P.parseShifts(slipWith(...a)); return [p.fields.timeIn, p.fields.timeOut, C.formatHM(p.fields.hoursShift), C.formatHM(p.fields.hoursWeek)]; };
  const right = ['11:31', '15:11', '3:40', '8:47'];
  assert.deepEqual(read('Time in: 11:31 AM', '03:40', '08:47'), right);
  assert.deepEqual(read('Time in: 11:31 AM', '13:40', '08:47'), right);
  assert.deepEqual(read('T~ e nn', '13:40', '08:47'), right);                                       // time in unreadable
  assert.deepEqual(read('Time in: 11:31 AM', '13:40', '28:47'), ['11:31', '15:11', '3:40', '28:47']); // later in the week
  assert.deepEqual(read('Time in: 1:31 AM', '13:40', '28:47'), ['01:31', '15:11', '13:40', '28:47']); // a real long shift stays
});

test('hours above the week total that cannot be repaired are flagged on both fields', () => {
  const [p] = P.parseShifts(slipWith('T~ e nn', '09:40', '08:47'));
  assert.equal(p.found.hoursShift, 'check'); assert.equal(p.found.hoursWeek, 'check');
});

// ── real hourly (real.js) ──
const R = require('../js/real.js');
const spagJob = { id: 'r', wage: 16, payroll: true, trip: { driveMin: 20, miles: 6, readyMin: 30 } };
const myCar = { mpg: 30, priceOn: () => 3.75 };   // 12.5 cents a mile, $1.50 a round trip
const lunch = { id: 'l', jobId: 'r', date: '2026-12-31', timeIn: '11:00', timeOut: '15:00', hours: 4 };
const dinner = { id: 'd', jobId: 'r', date: '2026-12-31', timeIn: '17:00', timeOut: '22:00', hours: 5 };

test('real hourly: one shift', () => {
  const d = R.realPay([Object.assign({}, lunch, { breakMinutes: 30 })], [spagJob], myCar, 100);
  assert.equal(d.trips, 1);
  assert.equal(d.gas, 1.5);
  near(d.unpaid, 0.5 + 40 / 60 + 0.5, 1e-9);          // break + drive + getting ready
  assert.equal(d.hourly, C.round2(98.5 / (3.5 + 0.5 + 40 / 60 + 0.5)));
});

test('real hourly: a double goes home by default, one more trip, ready once, the gap is your own time', () => {
  const d = R.workday([dinner, lunch], spagJob, myCar);
  assert.equal(d.trips, 2);
  assert.equal(d.gas, 3);
  near(d.unpaid, 80 / 60 + 0.5, 1e-9);
  const stayed = R.workday([Object.assign({}, dinner, { wentHome: false }), lunch], spagJob, myCar);
  assert.equal(stayed.trips, 1);
  near(stayed.unpaid, 40 / 60 + 0.5, 1e-9);            // the gap is your own time here too
});

test('real hourly: the hour rule, overlaps, missing times, banquets', () => {
  const at = t => Object.assign({}, dinner, { timeIn: t });
  assert.equal(R.workday([lunch, at('16:00')], spagJob, myCar).trips, 2);   // exactly an hour
  const short = R.workday([lunch, at('15:59')], spagJob, myCar);
  assert.equal(short.trips, 1); near(short.unpaid, 40 / 60 + 0.5, 1e-9);
  assert.equal(R.workday([lunch, at('14:00')], spagJob, myCar).gaps.length, 0);
  assert.equal(R.workday([lunch, at(null)], spagJob, myCar).trips, 1);
  const banquet = { id: 'b', jobId: 'r', date: lunch.date, banquet: true, hours: 0, timeIn: '18:00', timeOut: '20:00' };
  assert.deepEqual(R.workday([lunch, banquet], spagJob, myCar).unpaid, R.workday([lunch], spagJob, myCar).unpaid);
  // other days and other jobs each have their own trip
  assert.equal(R.realPay([lunch, Object.assign({}, dinner, { date: '2027-01-01' })], [spagJob], myCar, 1).trips, 2);
  // no car numbers: time only
  assert.equal(R.workday([lunch], spagJob, null).gas, 0);
});

test('what to expect: a range from shifts like it, wider when there are too few', () => {
  const fri = (i, tips) => ({ jobId: 'r', date: C.addDays('2026-12-25', -7 * i), timeIn: '17:00', hours: 5, wage: 0, declaredTips: tips });
  const fridays = [50, 100, 150, 200, 250].map((t, i) => fri(i, t));
  const e = R.expect(fridays, spagJob, myCar, 0, { day: 5, part: 'dinner', hours: null });
  assert.equal(e.status, 'ok'); assert.equal(e.hours, 5);
  assert.deepEqual(e.rows.map(x => x.kept), [90, 150, 210]);
  near(e.rows[1].hourly, (150 - 1.5) / (5 + 40 / 60 + 0.5), 0.005);
  const mon = R.expect(fridays, spagJob, myCar, 0, { day: 1, part: 'dinner' });
  assert.deepEqual(mon.group, { day: null, part: 'dinner', len: null });
  assert.equal(R.expect(fridays.slice(0, 3), spagJob, myCar, 0, { day: 5, part: 'dinner' }).status, 'few');
});

test('what to expect: an hourly job has one number; short shifts pay less for your time', () => {
  const job = { id: 'q', wage: 20, payroll: true, trip: { driveMin: 30, miles: 0, readyMin: 0 } };
  assert.equal(R.expect([], job, null, 0.1, {}).status, 'hours');
  const e = R.expect([], job, null, 0.1, { hours: 8 });
  assert.equal(e.rows.length, 1); assert.equal(e.rows[0].kept, 144); assert.equal(e.rows[0].hourly, 16);
  assert.equal(R.expect([], job, null, 0.1, { hours: 3 }).rows[0].hourly, 13.5);
});

test('gas price: the shift\'s own month, else the latest month before it', () => {
  const G = require('../js/gas.js'), months = Object.keys(G.GAS_PRICES).sort(), last = G.GAS_PRICES[months[months.length - 1]];
  for (const m of months) { assert.match(m, /^\d{4}-(0[1-9]|1[0-2])$/); assert.ok(G.GAS_PRICES[m] > 1.5 && G.GAS_PRICES[m] < 9); }
  assert.equal(G.priceOn('2026-05-20'), G.GAS_PRICES['2026-05']);
  assert.equal(G.priceOn('2099-01-01'), last);
  assert.equal(G.priceOn(), last);
  assert.equal(G.priceOn('2000-01-01'), G.GAS_PRICES[months[0]]);
  const may = R.workday([Object.assign({}, lunch, { date: '2026-05-20' })], spagJob, { mpg: 30, priceOn: G.priceOn });
  near(may.gas, 12 / 30 * G.GAS_PRICES['2026-05'], 1e-9);
});

test('short or long: by workday, a double is one long day, 5 days needed, median not average', () => {
  const on = (i, hours, tips, more) => Object.assign({ jobId: 'r', date: C.addDays('2026-06-01', i), hours, wage: 0, declaredTips: tips }, more);
  const job = { id: 'r', payroll: true, trip: { driveMin: 30, miles: 0, readyMin: 0 } };   // 1 unpaid hour a day
  const short = [40, 40, 40, 40, 400].map((t, i) => on(i, 3, t));
  const doubles = [0, 1, 2, 3, 4].flatMap(i => [on(10 + i, 4, 50), on(10 + i, 5, 150)]);
  const g = R.byLength(short.concat(doubles, on(20, 5, 99), on(21, 9, 999, { jobId: 'other' })), job, null, 0);
  assert.deepEqual(g.map(x => [x.key, x.count, x.hourly]), [['short', 5, 10], ['mid', 1, null], ['long', 5, 20]]);
  assert.deepEqual([3.99, 4, 6, 6.02].map(R.lengthOf), ['short', 'mid', 'mid', 'long']);
});

test('what to expect: hours typed in use shifts of that length, once there are enough', () => {
  const on = (i, hours, perHour) => ({ jobId: 'r', date: C.addDays('2026-06-01', i), timeIn: '17:00', hours, wage: 0, declaredTips: hours * perHour });
  const long = [0, 1, 2, 3, 4, 5].map(i => on(i, 7, 30)), short = [10, 11, 12, 13, 14].map(i => on(i, 3, 10));
  const all = long.concat(short);
  const e = R.expect(all, spagJob, null, 0, { part: 'dinner', hours: 3 });
  assert.deepEqual([e.group.len, e.count, e.rows[1].kept], ['short', 5, 30]);
  const few = R.expect(long.concat(short.slice(1)), spagJob, null, 0, { part: 'dinner', hours: 3 });
  assert.deepEqual([few.group.len, few.count], [null, 10]);      // only 4 short ones: every dinner instead
  assert.equal(R.expect(all, spagJob, null, 0, { part: 'dinner' }).group.len, null);
});

test('real hourly: staying between shifts pays a bit more than going home (a real double)', () => {
  const job = { id: 'r', trip: { driveMin: 10, miles: 1, readyMin: 10 } }, c = { mpg: 2, priceOn: () => 1.035 };   // $1.035 a round trip
  const a = { jobId: 'r', date: '2027-01-01', timeIn: '11:41', timeOut: '15:36', hours: 3 + 55 / 60 };
  const b = { jobId: 'r', date: '2027-01-01', timeIn: '17:28', timeOut: '20:16', hours: 2.8 };
  assert.equal(R.realPay([a, b], [job], c, 261.68).hourly, 34.39);
  assert.equal(R.realPay([a, Object.assign({}, b, { wentHome: false })], [job], c, 261.68).hourly, 36.12);
});

test('real hourly of each shift in a double: the parts add up to the day', () => {
  const job = { id: 'r', trip: { driveMin: 10, miles: 1, readyMin: 10 } }, c = { mpg: 2, priceOn: () => 1.035 };
  const a = { id: 'a', jobId: 'r', date: '2027-01-01', timeIn: '11:41', timeOut: '15:36', hours: 3 + 55 / 60 };
  const b = { id: 'b', jobId: 'r', date: '2027-01-01', timeIn: '17:28', timeOut: '20:16', hours: 2.8 };
  const adds = day => {
    const whole = R.workday(day, job, c), parts = day.filter(s => !s.banquet).map(s => R.shiftPart(s, day, job, c, 0));
    near(parts.reduce((t, p) => t + p.unpaid, 0), whole.unpaid, 1e-9);
    near(parts.reduce((t, p) => t + p.gas, 0), whole.gas, 0.02);
  };
  // went home: a round trip each, getting ready split
  assert.equal(R.shiftPart(a, [a, b], job, c, 122.36).hourly, C.round2((122.36 - 1.04) / (3 + 55 / 60 + 25 / 60)));
  assert.equal(R.shiftPart(b, [a, b], job, c, 139.32).hourly, C.round2((139.32 - 1.04) / (2.8 + 25 / 60)));
  adds([a, b]);
  // stayed: one drive each way, so half each
  const stay = Object.assign({}, b, { wentHome: false });
  near(R.shiftPart(a, [a, stay], job, c, 0).drive, 10 / 60, 1e-9);
  adds([a, stay]);
  // three shifts, home once; one without times; a banquet has none of its own
  const late = { id: 'x', jobId: 'r', date: '2027-01-01', timeIn: '20:30', timeOut: '22:00', hours: 1.5 };
  const banquet = { id: 'q', jobId: 'r', date: '2027-01-01', banquet: true, hours: 0, timeIn: '18:00', timeOut: '19:00' };
  adds([late, b, a]); adds([a, b, { id: 'n', jobId: 'r', date: '2027-01-01', hours: 2 }]); adds([a, b, banquet]);
  assert.equal(R.shiftPart(banquet, [a, b, banquet], job, c, 50), null);
  // a single shift: the same as the day
  assert.equal(R.shiftPart(a, [a], job, c, 122.36).hourly, R.realPay([a], [job], c, 122.36).hourly);
});
