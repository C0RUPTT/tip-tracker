# Tip Tracker (PWA)

A restaurant tip and pay tracker for iPhone, added to the home screen from Safari. It's a static website with no server and no build step, and it costs nothing to run.

- **Data:** stored only on each phone (localStorage). There are no accounts and nothing is uploaded. Each person uses their own phone, so their data stays separate.
- **Photo reading:** Tesseract.js runs on the phone and is bundled in `vendor/tesseract`. It's free, works offline and never sends the photo anywhere.
- **Slip parsing:** done in `js/parser.js`. To support a different layout or fix a label OCR keeps misreading, add a regex to `SLIP_FIELDS`.
- **Several slips at once:** pick several photos; they're read in order in the background and reviewed one by one, with a warning for a shift that's already saved.
- **Pay after deductions (optional):** enter paystubs (gross pay + total deductions) in Settings. Deduction rate = deductions ÷ gross; it's applied to wages + Declared Tips (cash not on the slip is kept in full). Shown as "You keep ≈" plus an "If I make $60…" calculator. This is an estimate: a refund or bill at tax time isn't included.
- **Pay math:** in `js/calc.js`. Declared = Charge − Tipshare. Take-home = Declared + cash. Total = wages + take-home. Effective $/hr = total ÷ hours. Carry Over Tips is stored and flagged but never added.

## Files
```
index.html  styles.css  manifest.webmanifest  sw.js (offline cache; bump VERSION when publishing changes)
js/calc.js       pay math
js/parser.js     OCR text -> slip fields (edit SLIP_FIELDS to adjust)
js/ocr.js        photo -> text (on device)
js/store.js      on-phone storage, backup/restore, CSV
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
- When you change app files, bump `VERSION` in `sw.js` so phones pick up the update on their next launch or two.
- The phones open `/`, not `/index.html`: Cloudflare redirects `/index.html`, and Safari's offline mode can't use redirected pages.
