/*
 * End-to-end test on an emulated iPhone.
 *   1. Draws a fake "Employee Clock Out" slip (same numbers as the real one, no real name),
 *      photographs-ish it (slight tilt, grey paper, noise) and saves tests/sample-slip.png
 *   2. Opens the app, adds a shift FROM THE PHOTO (real on-device OCR), checks every value
 *   3. Adds a shift by typing, checks the cash step can't be skipped, checks math, calendar, charts, backup
 * Run:  python3 -m http.server 8765 &   then   node tests/e2e.js   (from the tip-tracker folder)
 */
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');
const C2 = n => Math.round(n * 100) / 100;
const TipCalcHM = h => Math.floor(Math.round(h * 60) / 60) + ':' + String(Math.round(h * 60) % 60).padStart(2, '0');

const URL_ = process.env.APP_URL || 'http://localhost:8765/';
const OUT = process.env.SHOTS || path.join(__dirname, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

const SLIP_HTML = `<html><body style="margin:0;background:#8a8f8c;display:flex;justify-content:center;padding:40px">
<div id="slip" style="width:380px;background:#f3f1ea;padding:26px 22px;font:21px/1.45 'DejaVu Sans Mono','Courier New',monospace;color:#2b2b2b;
  transform:rotate(-1.2deg);box-shadow:0 6px 18px rgba(0,0,0,.35);filter:contrast(.92) blur(.35px)">
<div style="text-align:center;font-weight:bold">Employee Clock Out</div>
<div style="text-align:center">Unit # 28</div>
<div style="text-align:center">11/29/2026  07:48 PM</div>
<div style="text-align:center">SAMPLE SERVER</div><br>
Job: TP Server<br>
Time in: 11:29 AM<br>
Time out: 7:48 PM<br>
Hours this shift: 08:19<br>
Hours this week: 22:10<br><br>
Sales:            $1,397.90<br>
Tipshare:            $58.33<br>
Carry Over Tips:      $0.00<br>
Declared Tips:      $166.54<br>
Charge Tips:        $224.87<br><br>
<div style="text-align:center">*** TIP TRACKING ***</div>
<div style="text-align:center">**************************</div>
<div style="font-size:16px">Please verify your hours. You are required to report 100% of your tips.</div>
</div></body></html>`;

// A double shift: one checkout sheet with a block for lunch and one for dinner.
const block = (tin, tout, hrs, wk, sales, share, decl, charge) => `
<div style="text-align:center;font-weight:bold">Employee Clock Out</div>
<div style="text-align:center">Unit # 28</div>
<div style="text-align:center">11/29/2026  09:05 PM</div><br>
Job: TP Server<br>
Time in: ${tin}<br>
Time out: ${tout}<br>
Hours this shift: ${hrs}<br>
Hours this week: ${wk}<br><br>
Sales:            ${sales}<br>
Tipshare:            ${share}<br>
Carry Over Tips:      $0.00<br>
Declared Tips:      ${decl}<br>
Charge Tips:        ${charge}<br><br>`;
const DOUBLE_HTML = SLIP_HTML.replace('justify-content:center;', 'justify-content:center;align-items:flex-start;').replace(/(<div id="slip"[^>]*>)[\s\S]*?(<div style="text-align:center">\*\*\* TIP)/,
  (m, open, end) => open + block('10:58 AM', '3:02 PM', '04:04', '18:00', '$612.40', '$24.10', '$71.90', '$96.00') +
    block('4:30 PM', '9:05 PM', '04:35', '22:35', '$880.10', '$34.23', '$106.64', '$140.87') + end);

// A banquet checkout, laid out like the real ones: printed for a "Banquet 1" account, full party tips.
const BANQUET_HTML = SLIP_HTML.replace(/(<div id="slip"[^>]*>)[\s\S]*?(<div style="text-align:center">\*\*\* TIP)/, (m, open, end) => open + `
<div style="text-align:center">Employee Clock Out</div>
<div style="display:flex;justify-content:space-between"><span>Unit #  28</span><span>11/29/2026</span></div><br>
<div style="display:flex;justify-content:space-between"><span>Banquet 1</span><span>08:00 PM</span></div><br>
Job: TP Server<br>
Time in:           6:00 PM<br>
Time out:          8:00 PM<br>
Hours this shift:  02:00<br>
Hours this week:   04:58<br>
Sales:            $720.70<br>
Tipshare:          $30.63<br>
Carry Over Tips:    $0.00<br>
Declared Tips:    $119.37<br>
Charge Tips:      $150.00<br>` + end);

async function makeSlip(browser, html = SLIP_HTML, name = 'sample-slip.png') {
  const p = await browser.newPage({ viewport: { width: 470, height: 860 }, deviceScaleFactor: 2 });
  await p.setContent(html);
  const file = path.join(__dirname, name);
  await p.screenshot({ path: file, fullPage: true });
  await p.close();
  return file;
}

(async () => {
  const browser = await chromium.launch();
  const slip = await makeSlip(browser);
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.clock.setFixedTime(new Date('2026-12-10T12:00:00')); // the slips are from Nov-Dec 2026, so "this month" must be too
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const dialogs = []; let answer = true;
  page.on('dialog', d => { dialogs.push(d.message()); answer ? d.accept() : d.dismiss(); });

  await page.goto(URL_);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.screenshot({ path: path.join(OUT, '1-home-empty.png') });

  // ── photo flow ──
  await page.click('text=+ Add a shift');
  await page.setInputFiles('#photo-library', slip);
  await page.waitForSelector('[data-step="slip"]:not([hidden])', { timeout: 120000 });
  const v = async n => page.inputValue(`#form-slip [name="${n}"]`);
  const selectDay = async iso => { if (!(await page.getAttribute(`[data-day="${iso}"]`, 'class')).includes('sel')) await page.click(`[data-day="${iso}"]`); };
  const got = {
    date: await v('date'), job: await v('job'), timeIn: await v('timeIn'), timeOut: await v('timeOut'), hours: await v('hours'),
    sales: await v('sales'), chargeTips: await v('chargeTips'), tipShare: await v('tipShare'), declaredTips: await v('declaredTips'), carryOver: await v('carryOver'),
  };
  console.log('OCR read:', got);
  console.log('Raw OCR text:\n' + await page.textContent('#raw-text'));
  assert.deepEqual(got, {
    date: '2026-11-29', job: 'TP Server', timeIn: '11:29', timeOut: '19:48', hours: '8:19',
    sales: '1397.90', chargeTips: '224.87', tipShare: '58.33', declaredTips: '166.54', carryOver: '0.00',
  });
  assert.match(await page.textContent('#tip-check'), /Matches Declared Tips/);
  assert.equal(await page.isVisible('#carry-wrap'), false, 'Carry Over box stays hidden when it is $0.00');
  await page.screenshot({ path: path.join(OUT, '2-slip-read.png'), fullPage: true });

  await page.click('#form-slip button[type=submit]');
  // cash is ALWAYS asked next and cannot be left blank
  await page.waitForSelector('[data-step="cash"]:not([hidden])');
  await page.click('#form-cash button[type=submit]');
  assert.match(await page.textContent('#cash-error'), /Enter 0/);
  assert.equal(await page.isVisible('#cash-share-note'), false, 'the banquet cash note only shows for banquets');
  await page.screenshot({ path: path.join(OUT, '3-cash.png') });
  await page.fill('#form-cash [name=cashTips]', '20');
  await page.click('#form-cash button[type=submit]');
  await page.fill('#form-wage [name=wage]', '2.13');
  await page.click('#form-wage button[type=submit]');
  const review = await page.textContent('#review');
  // take-home = 166.54 + 20 = 186.54 ; wages = 8.3167 * 2.13 = 17.71 ; total 204.25 ; /8.3167 = 24.56
  assert.match(review, /Take-home tips\s*\$186\.54/);
  assert.match(review, /\$17\.71/);
  assert.match(review, /Total pay\s*\$204\.25/);
  assert.match(review, /\$24\.56/);
  await page.screenshot({ path: path.join(OUT, '4-review.png'), fullPage: true });
  await page.click('text=Save shift');

  // ── wage is on the home screen and remembered ──
  assert.equal(await page.inputValue('#home-jobs input[data-field=wage]'), '2.13');
  await page.fill('#home-jobs input[data-field=wage]', '2.50');
  await page.dispatchEvent('#home-jobs input[data-field=wage]', 'change');
  assert.equal(await page.evaluate(() => Store.defaultJob().wage), 2.5);

  // ── manual flow ──
  await page.click('text=+ Add a shift');
  await page.click('text=Type it in');
  await page.fill('#form-slip [name=date]', '2026-11-27');
  await page.fill('#form-slip [name=timeIn]', '16:00');
  await page.fill('#form-slip [name=timeOut]', '22:30');
  assert.equal(await v('hours'), '6:30');
  await page.fill('#form-slip [name=chargeTips]', '150');
  await page.fill('#form-slip [name=tipShare]', '30');
  assert.equal(await v('declaredTips'), '120.00');
  assert.equal(await page.isVisible('#carry-wrap'), false);
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  assert.equal(await page.inputValue('#form-wage [name=wage]'), '2.5'); // from the home screen
  await page.fill('#form-wage [name=wage]', '2.13');
  await page.click('#form-wage button[type=submit]');
  const r2 = await page.textContent('#review');
  assert.match(r2, /Take-home tips\s*\$120\.00/);  // carry over NOT added
  await page.click('text=Save shift');
  await page.screenshot({ path: path.join(OUT, '5-home.png'), fullPage: true });

  // ── a slip with a nonzero Carry Over: box appears, warning shows, not added ──
  const oddId = await page.evaluate(() => Store.upsert({ date: '2026-11-20', hours: 5, chargeTips: 100, tipShare: 20, declaredTips: 80, carryOver: 5, cashTips: 0, wage: 2.13 }).id);
  await page.evaluate(id => TipApp.startAdd(Store.get(id)), oddId);
  assert.equal(await page.isVisible('#carry-wrap'), true);
  assert.match(await page.textContent('#tip-check'), /Carry Over Tips is \$5\.00/);
  assert.equal((await page.evaluate(id => TipCalc.shiftPay(Store.get(id)), oddId)).takeHomeTips, 80);
  await page.click('[data-action=cancel]');
  await page.evaluate(id => Store.remove(id), oddId);
  await page.evaluate(() => TipApp.show('home'));

  // ── calendar ──
  await page.click('.tabbar >> text=Calendar');
  await page.evaluate(() => { document.querySelector('[data-action=prev-month]'); });
  const label = await page.textContent('#month-label');
  if (!/November 2026/.test(label)) await page.click('[data-action=prev-month]');
  // no day picked: the whole month
  let summary = await page.textContent('#month-summary');
  assert.match(summary, /2 shifts/); assert.doesNotMatch(summary, /Tips/);
  assert.match(await page.textContent('#day-label'), /All shifts in November/);
  // a day picked: that day's breakdown
  await selectDay('2026-11-29');
  summary = await page.textContent('#month-summary');
  assert.match(summary, /Sun 11\/29 · \$204\.25 · 8h 19m · \$24\.56\/hr/);
  assert.match(summary, /Keep ≈ \$[\d.]+$/); assert.doesNotMatch(summary, /Tips|Wages|Real/, 'no drive filled in yet: no real hourly');
  assert.ok((await page.$eval('#month-summary', e => e.getBoundingClientRect().height)) < 70, 'the day breakdown stays small');
  assert.match(await page.textContent('[data-day="2026-11-29"]'), /\$204/);
  await page.screenshot({ path: path.join(OUT, '6-calendar.png'), fullPage: true });
  // tap it again: back to the whole month
  await page.click('[data-day="2026-11-29"]');
  assert.match(await page.textContent('#month-summary'), /2 shifts/);
  await selectDay('2026-11-29');
  await page.click('[data-action=cal-month]');
  assert.match(await page.textContent('#month-summary'), /2 shifts/);
  await selectDay('2026-11-29');
  await page.click('#day-shifts .shift-row');
  assert.match(await page.textContent('#detail-body'), /\$204\.25/);
  await page.screenshot({ path: path.join(OUT, '7-detail.png') });
  await page.click('#detail [data-action=close]');

  // editing an old shift with a different wage does NOT change the remembered wage
  await page.click('#day-shifts .shift-row');
  await page.click('#detail [data-action=edit]');
  await page.click('#form-slip button[type=submit]');
  await page.click('#form-cash button[type=submit]');
  await page.fill('#form-wage [name=wage]', '9.99');
  await page.click('#form-wage button[type=submit]');
  await page.click('text=Save shift');
  assert.equal(await page.evaluate(() => Store.defaultJob().wage), 2.13);
  await page.evaluate(() => { const s = Store.all().find(x => x.date === '2026-11-29'); s.wage = 2.13; Store.upsert(s); });

  // ── charts ──
  await page.click('.tabbar >> text=Stats');
  await page.click('#period >> text=Year');
  assert.match(await page.textContent('#totals'), /\$338\.10/);   // 204.25 + 133.85
  assert.match(await page.textContent('#totals'), /Card tips \(Charge Tips\)\s*\$374\.87/);
  const charts = await page.textContent('#charts');
  console.log('Chart takeaways:', await page.$$eval('.takeaway', els => els.map(e => e.textContent)));
  assert.match(charts, /Sundays pay you the most per hour/);
  await page.screenshot({ path: path.join(OUT, '8-charts.png'), fullPage: true });

  // ── paycheck deductions ──
  await page.click('.tabbar >> text=Settings');
  // no paystub: the tax estimate is used right away
  assert.match(await page.textContent('#deduction-summary'), /estimated from the tax rules/);
  const estRate = await page.evaluate(() => TipTax.estimateFromShifts(Store.all(), TipCalc.toISODate(new Date())).rate);
  assert.ok(estRate > 0.08 && estRate < 0.2, 'estimate ' + estRate);
  await page.click('#estimate-details summary');
  assert.match(await page.textContent('#estimate-body'), /no tax on tips/);
  await page.screenshot({ path: path.join(OUT, '10a-tax-estimate.png'), fullPage: true });
  assert.match(await page.textContent('#stub-advice'), /Add 2–3 recent paystubs/);
  await page.fill('#form-stub [name=gross]', '1000');
  await page.fill('#form-stub [name=deductions]', '150');
  await page.click('#form-stub button[type=submit]');
  assert.match(await page.textContent('#toast'), /15\.0% taken out\. Add 2 more for the most accurate number/);
  assert.match(await page.textContent('#stub-advice'), /1 recent paystub\. Good start: add 1–2 more/);
  assert.match(await page.textContent('#deduction-summary'), /15\.0%.*your paystubs/s);
  // switch to the estimate and back
  await page.click('[data-action=use-source][data-source=rules]');
  assert.match(await page.textContent('#deduction-summary'), /estimated from the tax rules/);
  await page.click('[data-action=use-source][data-source=paystubs]');
  await page.fill('#calc-amount', '60');
  assert.match(await page.textContent('#calc-result'), /keep about \$51\.00/);
  await page.screenshot({ path: path.join(OUT, '10-deductions.png'), fullPage: true });
  await page.click('.tabbar >> text=Home');
  assert.match(await page.textContent('#home-deductions'), /15\.0%.*paystubs.*\$51\.00/);
  assert.match(await page.textContent('#sum-month'), /You keep/);
  await page.screenshot({ path: path.join(OUT, '11-home-with-wage.png'), fullPage: true });
  await page.click('.tabbar >> text=Calendar');
  await selectDay('2026-11-29');
  await page.click('#day-shifts .shift-row');
  // wages 17.71 + declared 166.54 = 184.25; 15% = 27.64; 204.25 - 27.64 = 176.61 (cash $20 kept in full)
  assert.match(await page.textContent('#detail-body'), /You keep \(estimate\)\s*\$176\.61/);
  await page.screenshot({ path: path.join(OUT, '12-detail-kept.png') });
  await page.click('#detail [data-action=close]');

  // ── backup round trip ──
  await page.click('.tabbar >> text=Settings');
  const backup = await page.evaluate(() => Store.exportJSON());
  const csv = await page.evaluate(() => Store.exportCSV(TipCalc));
  assert.equal(csv.trim().split('\n').length, 3);
  assert.ok(!/SAMPLE SERVER/.test(backup), 'employee name must never be stored');
  await page.evaluate(() => Store.eraseAll());
  const restored = await page.evaluate(b => Store.importJSON(b), backup);
  assert.equal(restored.added, 2);
  assert.equal(await page.evaluate(() => Store.settings().paystubs.length), 1, 'paystubs survive backup/restore');
  await page.screenshot({ path: path.join(OUT, '9-backup.png'), fullPage: true });

  // ── several photos at once; the second is the same shift -> skipped, not added twice ──
  await page.evaluate(() => Store.eraseAll());
  await page.click('.tabbar >> text=Home');
  assert.equal(await page.inputValue('#home-jobs input[data-field=wage]'), '', 'fresh start: no wage yet');
  assert.match(await page.textContent('#home-deductions'), /Set your hourly wage once/);
  await page.fill('#home-jobs input[data-field=wage]', '2.13');
  await page.dispatchEvent('#home-jobs input[data-field=wage]', 'change');
  await page.click('text=+ Add a shift');
  await page.setInputFiles('#photo-library', [path.join(__dirname, 'photos', 'photo-medium.jpg'), path.join(__dirname, 'photos', 'photo-hard.jpg')]);
  await page.waitForSelector('[data-step="slip"]:not([hidden])', { timeout: 120000 });
  assert.equal(await page.textContent('#batch-info'), 'Slip 1 of 2');
  assert.equal(await v('declaredTips'), '166.54');
  await page.screenshot({ path: path.join(OUT, '13-batch.png') });
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  assert.equal(await page.inputValue('#form-wage [name=wage]'), '2.13');
  await page.click('#form-wage button[type=submit]');
  await page.click('text=Save shift');
  // photo 2 is the same shift: it's skipped by itself, never saved twice
  await page.waitForFunction(() => document.querySelector('#view-home') && !document.querySelector('#view-home').hidden, null, { timeout: 120000 });
  assert.match(await page.textContent('#toast'), /saved 1 shift from 2 slips\. Already saved, not added again: Sun 11\/29 11:29 AM–7:48 PM/);
  assert.equal(await page.evaluate(() => Store.all().length), 1);

  // ── a second job (babysitting): own wage, no slip, no taxes taken out; stats filter by job ──
  await page.click('.tabbar >> text=Settings');
  await page.click('[data-action=add-job]');
  const newJob = await page.evaluate(() => Store.jobs()[1].id);
  await page.fill(`#job-list [data-job="${newJob}"][data-field=name]`, 'Babysitting');
  await page.dispatchEvent(`#job-list [data-job="${newJob}"][data-field=name]`, 'change');
  await page.fill(`#job-list [data-job="${newJob}"][data-field=wage]`, '22');
  await page.dispatchEvent(`#job-list [data-job="${newJob}"][data-field=wage]`, 'change');
  await page.uncheck(`#job-list [data-job="${newJob}"][data-field=payroll]`);
  assert.deepEqual(await page.evaluate(id => Store.job(id), newJob), { id: newJob, name: 'Babysitting', wage: 22, payroll: false });
  await page.screenshot({ path: path.join(OUT, '14-jobs.png'), fullPage: true });
  await page.click('.tabbar >> text=Home');
  assert.equal((await page.$$('#home-jobs input')).length, 2);
  await page.click('text=+ Add a shift');
  await page.click('#source-jobs >> text=Babysitting');
  await page.click('text=Type it in');
  await page.fill('#form-slip [name=date]', '2026-11-28');
  await page.fill('#form-slip [name=hours]', '4:30');
  await page.fill('#form-slip [name=breakMinutes]', '30');
  await page.click('#form-slip button[type=submit]');            // no tips typed: fine for babysitting
  await page.fill('#form-cash [name=cashTips]', '10');
  await page.click('#form-cash button[type=submit]');
  assert.equal(await page.inputValue('#form-wage [name=wage]'), '22'); // the job's own wage
  assert.equal(await page.isHidden('#ot-box'), true);              // babysitting: no payroll, no overtime box
  await page.screenshot({ path: path.join(OUT, '15-job-wage.png') });
  await page.click('#form-wage button[type=submit]');
  const r3 = await page.textContent('#review');
  assert.match(r3, /4h after a 30m break × \$22\.00/);
  assert.match(r3, /Total pay\s*\$98\.00/);                   // 4h x 22 = 88 + 10 cash
  assert.match(r3, /nothing is taken out/);
  assert.match(r3, /You keep \(estimate\)\s*\$98\.00/);
  await page.click('text=Save shift');
  await page.click('.tabbar >> text=Stats');
  await page.click('#period >> text=Year');
  await page.selectOption('#job-filter', newJob);
  assert.match(await page.textContent('#totals'), /\$98\.00/);
  assert.match(await page.textContent('#totals'), /1 shift/);
  await page.selectOption('#job-filter', 'all');
  assert.match(await page.textContent('#totals'), /2 shifts/);
  await page.click('#period >> text=Month');
  await page.click('[data-action=prev-period]');
  assert.match(await page.textContent('#period-label'), /November 2026/);
  await page.screenshot({ path: path.join(OUT, '16-stats.png'), fullPage: true });

  // ── overtime: only the hours past 40 in the week ──
  const rest = await page.evaluate(() => Store.jobs()[0].id);
  await page.evaluate(id => {
    for (const [d, h] of [['2026-11-02', 9], ['2026-11-03', 9], ['2026-11-04', 9], ['2026-11-05', 9]]) {
      Store.upsert({ jobId: id, date: d, hours: h, wage: 16.8, declaredTips: 0, cashTips: 0, otHours: 0 });
    }
  }, rest);
  await page.click('.tabbar >> text=Home');
  await page.click('text=+ Add a shift');
  await page.click('#source-jobs >> text=Restaurant');
  await page.click('text=Type it in');
  await page.fill('#form-slip [name=date]', '2026-11-06');          // Friday, 36h already that week
  await page.fill('#form-slip [name=hours]', '8:00');
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  assert.match(await page.textContent('#ot-summary'), /4:00 normal \+ 4:00 overtime/);
  assert.match(await page.textContent('#ot-why'), /36:00/);
  await page.screenshot({ path: path.join(OUT, '17-overtime.png') });
  await page.fill('#form-wage [name=wage]', '16.80');
  await page.click('#form-wage button[type=submit]');
  const r4 = await page.textContent('#review');
  assert.match(r4, /4h × \$16\.80 \+ 4h overtime × \$25\.20/);
  assert.match(r4, /Total pay\s*\$168\.00/);
  await page.click('text=Save shift');
  const fri = await page.evaluate(() => Store.all().find(s => s.date === '2026-11-06'));
  assert.equal(fri.otHours, 4);
  // a forgotten Wednesday double is added later -> Friday's overtime updates
  await page.evaluate(id => Store.upsert({ jobId: id, date: '2026-11-04', timeIn: '17:00', hours: 2, wage: 16.8, declaredTips: 0, cashTips: 0 }), rest);
  const added = await page.evaluate(() => Store.all().find(s => s.date === '2026-11-04' && s.timeIn === '17:00').id);
  await page.evaluate(id => TipApp.startAdd(Store.get(id)), added);
  await page.click('#form-slip button[type=submit]');
  await page.click('#form-cash button[type=submit]');
  await page.click('#form-wage button[type=submit]');
  await page.click('text=Save shift');
  assert.equal(await page.evaluate(() => Store.all().find(s => s.date === '2026-11-06').otHours), 6);
  // slip with Hours this week: 44:00 on a 6:00 shift -> 4:00 overtime, regardless of what's logged
  await page.click('text=+ Add a shift');
  await page.click('#source-jobs >> text=Restaurant');
  await page.click('text=Type it in');
  await page.fill('#form-slip [name=date]', '2026-11-20');
  await page.fill('#form-slip [name=hours]', '6:00');
  await page.fill('#form-slip [name=hoursWeek]', '44:00');
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  assert.match(await page.textContent('#ot-summary'), /2:00 normal \+ 4:00 overtime/);
  assert.match(await page.textContent('#ot-why'), /slip says 44:00/);
  await page.fill('#form-wage [name=otHours]', '3:00');              // he can override it
  assert.match(await page.textContent('#ot-summary'), /3:00 normal \+ 3:00 overtime/);
  await page.fill('#form-wage [name=otHours]', '9:00');
  await page.click('#form-wage button[type=submit]');
  assert.match(await page.textContent('#wage-error'), /between 0:00 and 6:00/);
  await page.click('#ot-auto');
  assert.match(await page.textContent('#ot-summary'), /2:00 normal \+ 4:00 overtime/);
  await page.click('[data-action=cancel]');
  // workweek start setting
  await page.click('.tabbar >> text=Settings');
  await page.selectOption('#week-start', '0');
  assert.equal(await page.evaluate(() => Store.settings().weekStartDay), 0);
  await page.selectOption('#week-start', '1');

  // ── a double: lunch + dinner on one checkout sheet -> two shifts; scanning it again adds nothing ──
  await page.evaluate(() => { Store.eraseAll(); Store.upsertJob({ id: Store.jobs()[0].id, wage: 16.8 }); });
  const dbl = await makeSlip(browser, DOUBLE_HTML, 'sample-double.png');
  await page.click('.tabbar >> text=Home');
  await page.click('text=+ Add a shift');
  await page.setInputFiles('#photo-library', dbl);
  await page.waitForSelector('[data-step="slip"]:not([hidden])', { timeout: 120000 });
  assert.equal(await page.textContent('#batch-info'), 'Shift 1 of 2 on this sheet (10:58 AM – 3:02 PM)');
  assert.deepEqual([await v('timeIn'), await v('timeOut'), await v('hours'), await v('declaredTips'), await v('chargeTips')], ['10:58', '15:02', '4:04', '71.90', '96.00']);
  await page.screenshot({ path: path.join(OUT, '18-double-shift.png') });
  await page.click('#form-slip button[type=submit]');
  await page.fill('#form-cash [name=cashTips]', '20');
  await page.click('#form-cash button[type=submit]');
  await page.click('#form-wage button[type=submit]');
  await page.click('text=Save shift');
  await page.waitForFunction(() => /Shift 2 of 2/.test(document.querySelector('#batch-info').textContent) && !document.querySelector('[data-step="slip"]').hidden);
  assert.equal(await page.textContent('#cancel-btn'), 'Skip this shift and finish');
  assert.deepEqual([await v('timeIn'), await v('timeOut'), await v('hours'), await v('declaredTips'), await v('chargeTips')], ['16:30', '21:05', '4:35', '106.64', '140.87']);
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  await page.click('#form-wage button[type=submit]');
  await page.click('text=Save shift');
  assert.match(await page.textContent('#toast'), /Done: saved 2 shifts\./);
  let day = await page.evaluate(() => Store.all().map(s => [s.date, s.timeIn, s.declaredTips, s.cashTips]));
  assert.deepEqual(day, [['2026-11-29', '16:30', 106.64, 0], ['2026-11-29', '10:58', 71.9, 20]]);
  // the same sheet again: both shifts are already saved
  await page.click('text=+ Add a shift');
  await page.setInputFiles('#photo-library', dbl);
  await page.waitForFunction(() => !document.querySelector('#view-home').hidden, null, { timeout: 120000 });
  assert.match(await page.textContent('#toast'), /Already saved, not added again: Sun 11\/29 10:58 AM–3:02 PM, Sun 11\/29 4:30 PM–9:05 PM/);
  assert.equal(await page.evaluate(() => Store.all().length), 2);
  // only the lunch was saved (from its own slip), then the big sheet: lunch skipped, dinner added
  await page.evaluate(() => Store.remove(Store.all().find(s => s.timeIn === '16:30').id));
  await page.click('text=+ Add a shift');
  await page.setInputFiles('#photo-library', dbl);
  await page.waitForSelector('[data-step="slip"]:not([hidden])', { timeout: 120000 });
  assert.equal(await page.textContent('#batch-info'), 'Shift 2 of 2 on this sheet (4:30 PM – 9:05 PM)');
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  await page.click('#form-wage button[type=submit]');
  await page.click('text=Save shift');
  assert.match(await page.textContent('#toast'), /saved 1 shift\. Already saved, not added again: Sun 11\/29 10:58 AM–3:02 PM/);
  day = await page.evaluate(() => Store.all().map(s => [s.timeIn, s.cashTips]));
  assert.deepEqual(day, [['16:30', 0], ['10:58', 20]]);

  // ── a banquet with its own checkout, in the middle of the dinner shift: tips added, time counted once ──
  await page.click('text=+ Add a shift');
  await page.click('text=Type it in');
  await page.fill('#form-slip [name=date]', '2026-11-29');
  await page.fill('#form-slip [name=timeIn]', '17:00');
  await page.fill('#form-slip [name=timeOut]', '19:30');
  await page.fill('#form-slip [name=hours]', '230');
  await page.fill('#form-slip [name=chargeTips]', '150');
  await page.fill('#form-slip [name=tipShare]', '30');
  await page.click('#form-slip button[type=submit]');
  assert.match(await page.textContent('#slip-error'), /overlap a shift you already saved/);
  assert.match(await page.textContent('#dup-note'), /Sun 11\/29 4:30 PM–9:05 PM/);
  assert.equal(await page.inputValue('#dup-note input:checked'), 'extra');
  await page.screenshot({ path: path.join(OUT, '19-banquet-choice.png') });
  await page.click('#form-slip button[type=submit]');
  await page.click('text=No extra cash ($0)');
  await page.click('#form-wage button[type=submit]');
  const rb = await page.textContent('#review');
  assert.match(rb, /2:30 on the slip, 0:00 counted. You were already on the clock/);
  await page.screenshot({ path: path.join(OUT, '20-banquet-review.png'), fullPage: true });
  await page.click('text=Save shift');
  assert.match(await page.textContent('#toast'), /time not counted twice/);
  let sum = await page.evaluate(() => TipCalc.summarize(Store.all().filter(s => s.date === '2026-11-29')));
  assert.equal(sum.count, 3);
  assert.equal(TipCalcHM(sum.hours), '8:39');              // 4:04 + 4:35, the banquet's 2:30 not again
  assert.equal(sum.tips, C2(71.9 + 20 + 106.64 + 120));       // its $120 declared tips are added
  // a banquet slip (full party tips, shared with another server) during the dinner shift: no question asked,
  // half the tips are added, no hours
  const bq = await makeSlip(browser, BANQUET_HTML, 'sample-banquet.png');
  await page.click('text=+ Add a shift');
  await page.setInputFiles('#photo-library', bq);
  await page.waitForSelector('[data-step="slip"]:not([hidden])', { timeout: 120000 });
  assert.equal(await page.isChecked('#form-slip [name=banquet]'), true);
  assert.equal(await v('shareCount'), '2');
  assert.deepEqual([await v('timeIn'), await v('timeOut'), await v('declaredTips'), await v('hoursWeek')], ['18:00', '20:00', '119.37', '']);
  assert.match(await page.textContent('#tip-check'), /\$119\.37 ÷ 2 = \$59\.69/);
  await page.screenshot({ path: path.join(OUT, '21-banquet-slip.png'), fullPage: true });
  await page.click('#form-slip button[type=submit]');
  assert.equal(await page.isVisible('[data-step="cash"]'), true, 'no overlap question for a banquet slip');
  assert.match(await page.textContent('#cash-share-note'), /Banquet split 2 ways: enter only your portion of the cash/);
  assert.equal(await page.isVisible('#cash-share-note'), true);
  await page.screenshot({ path: path.join(OUT, '21a-banquet-cash.png') });
  await page.click('text=No extra cash ($0)');
  await page.click('#form-wage button[type=submit]');
  const rq = await page.textContent('#review');
  assert.match(rq, /\$119\.37 split 2 ways/);
  assert.match(rq, /Banquet checkout: tips only, your part of a 2-way split/);
  await page.screenshot({ path: path.join(OUT, '22-banquet-review.png'), fullPage: true });
  await page.click('text=Save shift');
  sum = await page.evaluate(() => TipCalc.summarize(Store.all().filter(s => s.date === '2026-11-29')));
  assert.equal(sum.count, 3); // the banquet is part of the dinner shift, not one more shift
  assert.equal(TipCalcHM(sum.hours), '8:39');
  assert.equal(sum.tips, C2(71.9 + 20 + 106.64 + 120 + 59.69));

  // delete the dinner shift: the banquet's time is no longer shared, so it counts again
  const dinnerId = await page.evaluate(() => Store.all().find(s => s.timeIn === '16:30').id);
  await page.click(`#recent .shift-row[data-id="${dinnerId}"]`);
  await page.click('[data-action=delete]');
  assert.equal(await page.evaluate(() => Store.all().find(s => s.timeIn === '17:00').hours), 2.5);
  assert.equal(await page.evaluate(() => Store.all().find(s => s.timeIn === '17:00').slipHours), undefined);

  // ── bug report: a banquet saved on the wrong day (12/06) by v1.7 is moved back to its shift's day when the app opens ──
  await page.evaluate(() => {
    Store.eraseAll();
    const j = Store.jobs()[0].id;
    Store.upsert({ jobId: j, date: '2026-12-05', timeIn: '12:45', timeOut: '16:06', hours: 3.35, wage: 16.8, declaredTips: 27.43, cashTips: 0 });
    Store.upsert({ jobId: j, date: '2026-12-05', timeIn: '16:28', timeOut: '20:53', hours: 4 + 25 / 60, wage: 16.8, declaredTips: 29.85, cashTips: 0 });
    Store.upsert({ jobId: j, date: '2026-12-04', timeIn: '16:00', timeOut: '21:18', hours: 5.3, wage: 16.8, declaredTips: 100, cashTips: 0 });
    Store.upsert({ jobId: j, date: '2028-12-05', banquet: true, shareCount: 2, timeIn: '18:34', timeOut: '20:48', slipHours: 2 + 14 / 60, hours: 0, wage: 16.8, declaredTips: 119.37, chargeTips: 150, tipShare: 30.63, cashTips: 0 });
  });
  await page.reload();
  assert.match(await page.textContent('#toast'), /Moved your banquet slip from 2028 to Sat 12\/5 2026 \(the year was wrong\)/);
  assert.deepEqual(await page.evaluate(() => Store.all().map(s => s.date)), ['2026-12-05', '2026-12-05', '2026-12-05', '2026-12-04']);
  // "This week" no longer counts shifts after the week (it did: a 2028 date counted as this week)
  await page.evaluate(() => Store.upsert({ jobId: Store.jobs()[0].id, date: '2027-01-20', hours: 1, wage: 16.8, declaredTips: 1000, cashTips: 0 }));
  await page.evaluate(() => TipApp.show('home'));
  assert.doesNotMatch(await page.textContent('#sum-week'), /1,0\d\d/);
  await page.evaluate(() => Store.remove(Store.all().find(s => s.date === '2027-01-20').id));
  await page.click('.tabbar >> text=Calendar');
  while ((await page.textContent('#month-label')) !== 'December 2026') await page.click('[data-action=next-month]');
  await selectDay('2026-12-05');
  assert.match(await page.textContent('#month-summary'), /Sat 12\/5 · \$247\.45 · 7h 46m · \$31\.86\/hr[\s\S]*Keep ≈/);
  const rows = await page.$$eval('#day-shifts .shift-row', els => els.map(e => e.textContent.replace(/\s+/g, ' ')));
  assert.equal(rows.length, 3, 'both regular shifts and the banquet show on Saturday');
  assert.ok(rows.some(r => /Banquet ÷2/.test(r) && /\$59\.69/.test(r)));
  assert.match(await page.textContent('[data-day="2026-12-05"]'), /\$/);
  await page.screenshot({ path: path.join(OUT, '23-calendar-banquet.png'), fullPage: true });
  const dayOk = await page.evaluate(() => {
    const s = TipCalc.summarize(Store.all().filter(x => x.date === '2026-12-05'));
    return { tips: s.tips, hours: TipCalc.formatHM(s.hours), count: s.count };
  });
  assert.deepEqual(dayOk, { tips: 116.97, hours: '7:46', count: 2 });

  // ── position box: suggestion chips from positions used before, best first; a tap fills the box ──
  await page.evaluate(() => {
    const j = Store.jobs()[0].id;
    for (const [date, job] of [['2026-12-01', 'TP Server'], ['2026-12-02', 'TP Server'], ['2026-12-03', 'Bartender'], ['2026-11-01', 'Host']]) Store.upsert({ jobId: j, date, job, hours: 5, wage: 16.8, declaredTips: 10, cashTips: 0 });
  });
  await page.click('.tabbar >> text=Home');
  await page.click('text=+ Add a shift');
  await page.click('text=Type it in');
  assert.equal(await page.getAttribute('#form-slip [name=job]', 'placeholder'), 'TP Server');
  assert.equal(await page.isVisible('#job-chips'), false);
  await page.focus('#form-slip [name=job]');
  assert.deepEqual(await page.$$eval('#job-chips button', b => b.map(x => x.dataset.jobChip)), ['TP Server', 'Bartender', 'Host']);
  await page.screenshot({ path: path.join(OUT, '24-job-chips.png') });
  await page.type('#form-slip [name=job]', 'ba');
  assert.deepEqual(await page.$$eval('#job-chips button', b => b.map(x => x.dataset.jobChip)), ['Bartender']);
  await page.click('#job-chips >> text=Bartender');
  assert.equal(await page.inputValue('#form-slip [name=job]'), 'Bartender');
  assert.equal(await page.isVisible('#job-chips'), false, 'chips go away after a tap');
  await page.fill('#form-slip [name=job]', '');
  await page.focus('#form-slip [name=job]');
  await page.click('#job-chips >> text=TP Server');
  assert.equal(await page.inputValue('#form-slip [name=job]'), 'TP Server');
  await page.click('[data-action=cancel]');

  // ── a banquet the party paid in cash: the tip share was paid out of the cash, not taken out of card tips ──
  await page.click('text=+ Add a shift');
  await page.click('text=Type it in');
  await page.fill('#form-slip [name=date]', '2026-12-06');
  await page.fill('#form-slip [name=job]', 'TP Server');
  await page.fill('#form-slip [name=timeIn]', '18:00');
  await page.fill('#form-slip [name=timeOut]', '21:00');
  await page.fill('#form-slip [name=chargeTips]', '0');
  await page.fill('#form-slip [name=tipShare]', '33');
  assert.equal(await v('declaredTips'), '-33.00');
  await page.check('#form-slip [name=banquet]');
  await page.check('#form-slip [name=tipShareCash]');
  const tc = await page.textContent('#tip-check');
  assert.match(tc, /Tip share paid in cash: the \$33\.00 isn't taken out of the slip's tips \(your part of it: \$16\.50\)\. Your tips from the slip: \$0\.00/);
  await page.screenshot({ path: path.join(OUT, '25-tipshare-cash-slip.png'), fullPage: true });
  await page.click('#form-slip button[type=submit]');
  await page.waitForSelector('[data-step="cash"]:not([hidden])');
  const cn = await page.textContent('#cash-share-note');
  assert.match(cn, /Banquet split 2 ways/);
  assert.match(cn, /Tip share paid in cash: enter the cash you kept after paying your \$16\.50 of tip share/);
  await page.screenshot({ path: path.join(OUT, '26-tipshare-cash-cash.png') });
  await page.fill('#form-cash [name=cashTips]', '59');
  await page.click('#form-cash button[type=submit]');
  await page.waitForSelector('[data-step="wage"]:not([hidden])');
  await page.fill('#form-wage [name=wage]', '16.80');
  await page.click('#form-wage button[type=submit]');
  await page.waitForSelector('[data-step="review"]:not([hidden])');
  const rc = await page.textContent('#review');
  assert.match(rc, /tip share \$33\.00 paid in cash, your part \$16\.50, so not taken out/);
  assert.match(rc, /Take-home tips\s*\$59\.00/, 'the -$33 Declared Tips is not taken out of the cash again');
  await page.click('text=Save shift');
  const saved = await page.evaluate(() => Store.all().find(s => s.date === '2026-12-06'));
  assert.equal(saved.tipShareCash, true);
  assert.equal(await page.evaluate(id => TipCalc.shiftPay(Store.get(id)).takeHomeTips, saved.id), 59);

  // ── pay schedules (payday on each shift), and paychecks + cash on the week/month cards ──
  await page.evaluate(() => {
    Store.eraseAll();
    const j = Store.jobs()[0].id;
    Store.upsertJob({ id: j, name: 'SPAG', wage: 16.8 });
    Store.upsertJob({ name: 'Quantum', wage: 18, payroll: true });
    Store.setSetting('weekStartDay', 1);
  });
  await page.click('.tabbar >> text=Settings');
  const spag = await page.evaluate(() => Store.jobs()[0].id), quantum = await page.evaluate(() => Store.jobs()[1].id);
  await page.selectOption(`[data-job="${spag}"][data-pay=freq]`, 'weekly');
  await page.selectOption(`[data-job="${spag}"][data-pay=startDay]`, '1');
  await page.selectOption(`[data-job="${spag}"][data-pay=payDay]`, '4');
  assert.deepEqual(await page.evaluate(id => Store.job(id).pay, spag), { freq: 'weekly', startDay: 1, payDay: 4 });
  assert.match(await page.textContent('#job-list'), /Example: shifts from Mon \d+\/\d+ – Sun \d+\/\d+ are paid on Thu/);
  await page.selectOption(`[data-job="${quantum}"][data-pay=freq]`, 'biweekly');
  await page.fill(`[data-job="${quantum}"][data-pay=anchor]`, '2026-11-22');
  await page.dispatchEvent(`[data-job="${quantum}"][data-pay=anchor]`, 'change');
  assert.equal(await page.evaluate(id => Store.job(id).pay.anchor, quantum), '2026-11-22');
  await page.screenshot({ path: path.join(OUT, '27-pay-schedule.png'), fullPage: true });
  // a shift in SPAG's current pay period, one in the period before, one at Quantum
  const per = await page.evaluate(([a, b]) => {
    const t = TipCalc.toISODate(new Date()), cur = TipCalc.payPeriodFor(t, Store.job(a).pay);
    const prev = TipCalc.payPeriodFor(TipCalc.addDays(cur.from, -1), Store.job(a).pay);
    Store.upsert({ jobId: a, date: cur.from, hours: 5, wage: 16.8, declaredTips: 100, cashTips: 40, tipIn: 10 });
    Store.upsert({ jobId: a, date: prev.to, hours: 4, wage: 16.8, declaredTips: 50, cashTips: 20 });
    Store.upsert({ jobId: b, date: t, hours: 2, wage: 18, declaredTips: 0, cashTips: 0 });
    return { cur, prev, today: t };
  }, [spag, quantum]);
  await page.click('.tabbar >> text=Home');
  const wkCard = (await page.textContent('#sum-week')).replace(/\s+/g, ' ');
  assert.equal(await page.locator('#paychecks').count(), 0, 'no paychecks card on Home');
  if (per.cur.from <= per.today) assert.match(wkCard, /\$230\.00\s*on paychecks \+ \$40\.00 cash Total\s*\$270\.00/);
  assert.doesNotMatch(wkCard, /SPAG|Quantum/, 'each job\'s paycheck is on Stats only');
  await page.screenshot({ path: path.join(OUT, '28-home-paychecks.png'), fullPage: true });
  // Stats: the paycheck total, then each job's; one job picked: just that job's
  await page.click('.tabbar >> text=Stats');
  await page.click('#period [data-period=week]');
  const statText = async () => (await page.textContent('#totals')).replace(/\s+/g, ' ');
  assert.match(await statText(), /On paychecks [^$]*\$230\.00\s*SPAG\s*\$194\.00\s*Quantum\s*\$36\.00/);
  await page.screenshot({ path: path.join(OUT, '29-stats-paychecks.png'), fullPage: true });
  await page.selectOption('#job-filter', spag);
  assert.match(await statText(), /On paychecks [^$]*\$194\.00\s*\+ Cash/);
  await page.selectOption('#job-filter', 'all');
  await page.click('.tabbar >> text=Home');
  // the shift's payday is on its detail
  const prevId = await page.evaluate(([a, d]) => Store.all().find(s => s.jobId === a && s.date === d).id, [spag, per.prev.to]);
  await page.click(`#recent .shift-row[data-id="${prevId}"]`);
  assert.match((await page.textContent('#detail-body')).replace(/\s+/g, ' '), new RegExp('Payday\\s*Thu \\d+/\\d+ \\(pay period Mon \\d+/\\d+ – Sun \\d+/\\d+\\)'));
  await page.keyboard.press('Escape');

  // ── real hourly: drive + car in Settings, "went home?" on a double, Stats, picking up a shift ──
  await page.click('.tabbar >> text=Settings');
  const setBox = async (sel, v) => { await page.fill(sel, v); await page.dispatchEvent(sel, 'change'); };
  await setBox('[data-car=mpg]', '30');
  assert.match(await page.textContent('#car-hint'), /¢ of gas a mile, at about \$\d\.\d\d a gallon/);
  const gas1 = await page.evaluate(() => TipCalc.money(12 / 30 * TipGas.priceOn('2026-10-02'))), gas2 = await page.evaluate(() => TipCalc.money(24 / 30 * TipGas.priceOn('2026-10-02')));
  await setBox(`[data-job="${spag}"][data-trip=miles]`, '6');
  await setBox(`[data-job="${spag}"][data-trip=readyMin]`, '30');
  await setBox(`[data-job="${spag}"][data-trip=driveMin]`, '20');
  await page.screenshot({ path: path.join(OUT, '30-settings-drive.png'), fullPage: true });
  await page.evaluate(job => {
    Store.upsert({ id: 'rl', jobId: job, date: '2026-10-02', timeIn: '11:00', timeOut: '15:00', hours: 4, wage: 16.8, declaredTips: 80 });
    Store.upsert({ id: 'rd', jobId: job, date: '2026-10-02', timeIn: '17:00', timeOut: '22:00', hours: 5, wage: 16.8, declaredTips: 150 });
    for (let i = 1; i <= 6; i++) Store.upsert({ jobId: job, date: TipCalc.addDays('2026-10-02', -7 * i), timeIn: '17:00', timeOut: '22:00', hours: 5, wage: 16.8, declaredTips: 60 + 25 * i });
    TipApp.show('charts');
  }, spag);
  await page.click('#period [data-period=custom]');
  await page.fill('#range-from', '2026-10-02'); await page.dispatchEvent('#range-from', 'change');
  await page.fill('#range-to', '2026-10-02'); await page.dispatchEvent('#range-to', 'change');
  assert.match(await statText(), /Real hourly/);
  assert.ok((await statText()).includes('Gas to work (2 round trips)' + gas2), 'gas at that month\'s price, two trips');
  await page.click('#expect summary');
  await page.selectOption('#expect-job', spag);
  await page.selectOption('#expect-day', '5'); await page.selectOption('#expect-part', 'dinner');
  assert.match(await page.textContent('#expect-result'), /Slow[\s\S]*Typical[\s\S]*Good[\s\S]*From your last 7 Friday dinner shifts/);
  await page.screenshot({ path: path.join(OUT, '31-stats-real-hourly.png'), fullPage: true });
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.id = 'rd'; document.body.append(b); b.click(); b.remove(); });
  const real = async () => (await page.textContent('#detail .page.on .real-box')).replace(/\s+/g, ' ');
  assert.match(await real(), /\(this shift\).*5h paid \+ 55m unpaid \(driving 40m, getting ready 15m\)\. Getting ready is split between your 2 shifts that day\..*2h between shifts\. Went home\?/);
  await page.locator('#detail .page.on .real-box').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, '32-went-home.png') });
  await page.click('#detail .page.on .went-home >> text=No');
  assert.match(await real(), /5h paid \+ 35m unpaid \(driving 20m, getting ready 15m\)\. The drive and getting ready are split/, 'the gap is your own time');
  assert.equal(await page.evaluate(() => Store.get('rd').wentHome), false);
  assert.ok((await statText()).includes('Gas to work (1 round trip)' + gas1), 'Stats follows the answer');
  await page.keyboard.press('Escape');

  // ── a day with two shifts: open the day, swipe between them ──
  await page.evaluate(() => TipApp.show('calendar'));
  await page.selectOption('#month-jump', '2026-10');
  const monthSum = await page.textContent('#month-summary');
  assert.match(monthSum, /earned · 2 shifts · 9h · \$42\.36\/hrKeep ≈ \$[\d.]+ · Real ≈ \$[\d.]+\/hr$/);
  await page.screenshot({ path: path.join(OUT, '36-month-real.png') });
  await page.click('#cal [data-day="2026-10-02"]');
  assert.match(await page.textContent('#day-shifts .shift-row'), /4h/, 'the earlier shift is listed first');
  const daySum = await page.textContent('#month-summary');
  assert.match(daySum, /Keep ≈ \$[\d.]+ · Real ≈ \$[\d.]+\/hr/);
  assert.ok((await page.$eval('#month-summary', e => e.getBoundingClientRect().height)) < 70, 'still two lines');
  await page.screenshot({ path: path.join(OUT, '34-open-day.png') });
  await page.click('#day-label .open-day');
  const inView = () => page.evaluate(() => {
    const p = document.querySelector('#detail .pages'), left = p.getBoundingClientRect().left;
    const seen = [...p.children].filter(c => Math.abs(c.getBoundingClientRect().left - left) < 2).map(c => c.dataset.shift);
    return [...seen, document.querySelector('#detail .page.on').dataset.shift, document.querySelector('#detail .day-tabs .active').dataset.page].join();
  });
  const waitView = async id => {
    const want = [id, id, id].join();
    for (let i = 0; i < 40 && (await inView()) !== want; i++) await page.waitForTimeout(50);
    assert.equal(await inView(), want);
  };
  await waitView('rl');
  const reals = await page.$$eval('#detail .real-box .kv b', els => els.map(e => Number(e.textContent.slice(1))));
  const dayReal = Number(daySum.match(/Real ≈ \$([\d.]+)/)[1]);
  assert.ok(reals.length === 2 && reals[0] !== reals[1] && Math.min(...reals) < dayReal && dayReal < Math.max(...reals), 'each shift has its own; the day is in between');
  await page.screenshot({ path: path.join(OUT, '35-day-pages.png') });
  const cdp = await ctx.newCDPSession(page);
  const swipe = async dx => {
    const from = dx < 0 ? 320 : 60, touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === null ? [] : [{ x, y: 350 }] });
    await touch('touchStart', from);
    for (let k = 1; k <= 10; k++) { await touch('touchMove', from + dx * k / 10); await page.waitForTimeout(16); }
    await touch('touchEnd', null);
  };
  await swipe(-220); await waitView('rd');
  await swipe(220); await waitView('rl');
  await page.click('#detail .day-tabs button:last-child'); await waitView('rd');
  // the answer re-draws the pages and stays on this one
  await page.click('#detail .page.on .went-home >> text=Yes'); await waitView('rd');
  assert.notEqual(await page.textContent('#month-summary'), daySum, 'the day summary follows the answer');
  // Delete and Edit are for the shift in view (Delete: answered No here)
  const asked = await page.evaluate(() => {
    const real = window.confirm; let text = '';
    window.confirm = t => { text = t; return false; };
    document.querySelector('#detail [data-action=delete]').click();
    window.confirm = real;
    return text;
  });
  assert.match(asked, /Fri 10\/2, 5:00 PM/);
  await page.keyboard.press('Escape');
  // tapping the second shift opens on it
  await page.click('#day-shifts li:nth-child(2) .shift-row'); await waitView('rd');
  await page.click('#detail [data-action=edit]');
  assert.equal(await page.inputValue('#form-slip [name=timeIn]'), '17:00');
  await page.click('#cancel-btn');
  await page.click('.tabbar >> text=Stats');

  // ── short or long shifts ──
  const byLen = async () => (await page.textContent('#by-length')).replace(/\s+/g, ' ');
  assert.match(await byLen(), /at SPAG.*Not enough yet to compare/);
  await page.evaluate(job => {
    for (let i = 1; i <= 5; i++) Store.upsert({ jobId: job, date: TipCalc.addDays('2026-09-29', -7 * i), timeIn: '17:00', timeOut: '20:00', hours: 3, wage: 16.8, declaredTips: 20 });
    TipApp.show('charts');
  }, spag);
  assert.match(await byLen(), /Days under 4 hours pay you about \$[\d.]+ an hour less than days of 4 to 6 hours\./);
  await page.selectOption('#expect-day', ''); await page.fill('#expect-hours', '3');
  assert.match(await page.textContent('#expect-result'), /From your last 5 dinner shifts under 4 hours\./);
  await page.locator('#by-length').screenshot({ path: path.join(OUT, '33-short-or-long.png') });

  // ── offline: service worker ──
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
  await ctx.setOffline(true);
  await page.reload();
  assert.match(await page.textContent('#title'), /Tip Tracker/);
  await ctx.setOffline(false);

  if (errors.length) console.log('PAGE ERRORS:', errors);
  assert.deepEqual(errors.filter(e => !/favicon/.test(e)), []);
  console.log('ALL E2E CHECKS PASSED');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
