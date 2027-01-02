# Tip Tracker (PWA)

A restaurant tip and pay tracker for iPhone, added to the home screen from Safari. It's a static website with no server and no build step, and it costs nothing to run.

- **Data:** stored only on each phone (localStorage). There are no accounts and nothing is uploaded, unless you connect your own budget app (below). Each person uses their own phone, so their data stays separate.
- **Photo reading:** Tesseract.js runs on the phone and is bundled in `vendor/tesseract`. It's free, works offline and never sends the photo anywhere.
- **Slip parsing:** done in `js/parser.js`. To support a different layout or fix a label OCR keeps misreading, add a regex to `SLIP_FIELDS`.
- **Jobs:** each job has its own wage and a "paid through payroll" switch (off = no taxes taken out, e.g. babysitting). Shifts can have an unpaid break, overtime (1.5x / 2x) and "tip in".
- **Paychecks:** each job can have a pay schedule (Settings → Jobs → "When do you get paid?"): every week, every 2 weeks, twice a month or once a month, and which day is payday (`payPeriodFor` in `js/calc.js`). Each shift's detail shows its payday and pay period. The week and month cards on Home split pay into what's on the paychecks (wages + Declared Tips + tip in) + cash tips = total, so cash doesn't inflate the paycheck number. With more than one job, Stats shows the paycheck total and each job's own paycheck under it, before and after taxes. "This week" and the Stats week follow the workweek start day.
- **Real hourly:** (kept after taxes − gas) ÷ (paid hours + driving, getting ready, unpaid breaks), in `js/real.js`. Each job has its drive, miles and getting-ready time; the car has its MPG (Settings). Gas prices are built in by month (`js/gas.js`; **add new months now and then**), so each shift uses its own month's price. It's worked out per workday, so a double counts getting ready once. A gap of an hour or more between shifts counts as going home (one more round trip); the shift's detail asks, and "No" takes that trip off (`wentHome` on the later shift). The gap itself is your own time either way, so it's never counted. A shift shows its own (`shiftPart`: its own round trip if you went home in between, otherwise the trip is split, and getting ready is always split); the calendar's day summary shows the whole day's, and Stats the period's.
- **Short or long shifts (Stats):** typical (median) real hourly for workdays under 4, 4 to 6 and over 6 hours (`byLength` in `js/real.js`), one job at a time, from all shifts. A length needs 5 days before it shows a number.
- **Should I pick up a shift? (Stats):** slow / typical / good (20th, 50th and 80th percentile of the last 20 shifts like it) from your own history. With hours typed in, past shifts of about that length are used first. Fewer than 5 like it: a wider group is used and it says so. Lunch = time in before 3 PM. A job that never had tips shows its wage, no range.
- **A day's shifts:** opening a shift also holds that day's other shifts, earliest first: swipe left and right or tap the times at the top (`renderDetail` in `js/app.js`). On the calendar, the month's and a tapped day's summary show total, hours, per hour, what you keep and the real hourly. Tap the summary or "Open all" to open the first shift. Edit and Delete act on the shift in view.
- **Stats tab:** totals for a week, month, year or custom range, filterable by job, plus simple charts for that period.
- **Several slips at once:** pick several photos; they're read in order in the background and reviewed one by one.
- **Doubles (lunch + dinner):** a checkout sheet with a block for each shift becomes one shift per block (`parseShifts` in `js/parser.js`); a "total" block that just adds them up is ignored.
- **Banquet / party checkouts:** a slip printed for a "Banquet 1" account is spotted by itself (`banquet` in `js/parser.js`). It shows the whole party's tips, so it's split between the servers (2 by default; `shareCount`) and counts tips only: no hours (you were on your own clock) and its "Hours this week" (the banquet account's) is ignored. It's never mistaken for your regular shift.
- **Tip share paid in cash:** a checkbox on the slip for when the tipshare was paid out of cash tips (e.g. a party that paid cash) instead of card tips. Your slip tips are then all of Charge Tips (split for a banquet), not Declared Tips, and the cash you type is what you kept after paying the tip share (`tipShareCash`, `slipTips` in `js/calc.js`).
- **Times that add up:** time out − time in must equal Hours this shift, and the time printed at the top is the last shift's time out. A misread digit (8:48 read as 3:48) is fixed from the others, and a missing time is worked out. If the two reads of a photo disagree on the date, the date with your overlapping shift is used and the box is marked "check".
- **Position suggestions:** the Position box offers chips above the keyboard from positions saved before (`jobSuggestions` in `js/calc.js`), ranked by how often and how lately each was used (each use loses half its weight every 30 days). Empty box: the top 3; typing: matches by start of the name or of a word. A tap fills the box.
- **Never counted twice:** a new slip is checked against saved shifts on the same day (`compareToSaved` in `js/calc.js`). The same shift (same times and slip numbers) is skipped on its own. If its times overlap a saved shift, you choose what it is:
  - **Extra tips during that shift** (a banquet or party with its own checkout; suggested when it sits inside the shift): its tips are added, and the shared time is counted once. The shorter of the two gives up the shared minutes (`hours` = counted, `slipHours` = printed, `overlapIds` = the other shift); deleting or editing either re-works it.
  - **The same shift** (suggested for the same time in, or one slip over several shifts): replaces the saved one(s), keeping the cash tips typed for them.
  - **Already counted:** not saved.
- **What you keep after taxes:** by default it's estimated from the tax rules in `js/tax.js` (Oregon, single). That covers federal brackets with the "no tax on tips" deduction, Social Security and Medicare, Oregon income tax, Paid Leave Oregon and the transit tax, applied to yearly income projected from the shifts logged. Optionally, add paystubs (gross pay and total deductions) to use what the checks really take out; Settings lets you pick either source. **Update `TAX_TABLES` in `js/tax.js` every year.**
- **Budget app (optional):** Settings → Budget app, paste the connect code from the budget app. Each shift's id, date and cash tips are then sent there (`js/budget.js`), only what changed, and again later if there's no signal. Card tips and wages aren't sent. Erasing the phone disconnects first, so it doesn't delete what was sent. The connection isn't part of a backup file.
- **Extra on checks:** each paystub's gross is compared with the shifts of the period it paid for (`extraPay` in `js/calc.js`). What's left over (like Oregon's schedule-change pay, stub lines "OR Full Rate" / "OR Half Rate") is averaged and added to the after-tax numbers. A gap over 10% is shown as a missing shift or wrong date instead.
- **Wrong years:** a shift dated more than about a year before it was saved is moved to the right year when the app opens. Tapping the month on the calendar lists every month with shifts.
- **Pay math:** in `js/calc.js`. Declared = Charge − Tipshare. Take-home = Declared + cash. Total = wages + take-home. Effective $/hr = total ÷ hours. Carry Over Tips is stored and flagged but never added.

## Files
```
index.html  styles.css  manifest.webmanifest  sw.js (offline cache; bump VERSION when publishing changes)
js/calc.js       pay math
js/gas.js        gas price by month (EIA, West Coast except California)
js/real.js       real hourly (drive, gas, unpaid time) and what a shift usually pays
js/tax.js        tax estimate without a paystub (Oregon, single; yearly tables)
js/parser.js     OCR text -> slip fields (edit SLIP_FIELDS to adjust)
js/ocr.js        photo -> text (on device)
js/store.js      on-phone storage, backup/restore, CSV
js/budget.js     optional: sends cash tips to a budget app
js/charts.js     simple bar charts + one-line takeaways
js/app.js        screens and the add-shift flow
vendor/tesseract OCR engine + English data (Apache-2.0)
tests/           unit tests, iPhone end-to-end test, sample slip image, screenshots
```

## Run locally / test
```
python3 -m http.server 8765          # then open http://localhost:8765/  (note: `/`, not /index.html)
node --test tests/unit.test.js       # math + parser (uses the real slip's numbers)
node tests/e2e.js                    # needs Playwright; emulated iPhone, real OCR, every screen and flow
node tests/photo-test.js             # reads 5 phone-style photos (tests/photos, made by tests/make-photos.js)
```

## Publish (free)
**Live site:** https://tip-tracker.c0ruptted0ne.workers.dev. It's deployed by Cloudflare Workers from the `main` branch of this repo; every push redeploys it.
- `.assetsignore` keeps `tests/` and this README off the public site.
- Only pushes to `main` publish. Cloudflare also builds other branches as previews (`wrangler preview`), and those fail because there's no Wrangler config with a `previews` block. That's harmless, but push to `main` as its own new commit, not the same commit as a branch, or the main deploy may not run.
- When you change app files, bump `VERSION` in `sw.js` so phones pick up the update on their next launch or two.
- The phones open `/`, not `/index.html`: Cloudflare redirects `/index.html`, and Safari's offline mode can't use redirected pages.
