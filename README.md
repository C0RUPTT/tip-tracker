# Tip Tracker (PWA)

A restaurant tip and pay tracker for iPhone, added to the home screen from Safari. It's a static website with no server and no build step, and it costs nothing to run.

- **Data:** stored only on each phone (localStorage). There are no accounts and nothing is uploaded. Each person uses their own phone, so their data stays separate.
- **Photo reading:** Tesseract.js runs on the phone and is bundled in `vendor/tesseract`. It's free, works offline and never sends the photo anywhere.
- **Slip parsing:** done in `js/parser.js`. To support a different layout or fix a label OCR keeps misreading, add a regex to `SLIP_FIELDS`.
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
python3 -m http.server 8765          # then open http://localhost:8765
node --test tests/unit.test.js       # math + parser (uses the real slip's numbers)
node tests/e2e.js                    # needs Playwright; emulated iPhone, real OCR on tests/sample-slip.png
```

## Publish (free)
The app needs HTTPS for offline mode and the home-screen install. Any static host works. Upload this folder as it is.
- **Cloudflare Pages** (recommended): it's free and can deploy from a *private* GitHub repo. Use framework "None", no build command and output directory `/`.
- GitHub Pages: free only if the repo is public. A private repo needs a paid GitHub plan.
