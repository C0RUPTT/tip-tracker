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
