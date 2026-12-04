// Photo-reading test: runs the app's own OCR + parser on realistic phone-style photos
// (tests/photos/*.jpg, made by tests/make-photos.js) and checks every value.
// Run: python3 -m http.server 8765 &   then   node tests/photo-test.js        (exit code 1 if any photo misreads)
const { chromium } = require('playwright');
const path = require('path');
const URL_ = process.env.APP_URL || 'http://localhost:8765/';
const dir = path.join(__dirname, 'photos');
const files = process.argv.slice(2).length ? process.argv.slice(2) : require('fs').readdirSync(dir).filter(f => f.endsWith('.jpg')).map(f => path.join(dir, f));
let failed = 0;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto(URL_);
  for (const f of files) {
    await p.setInputFiles('#photo-library', []).catch(()=>{});
    const buf = require('fs').readFileSync(f).toString('base64');
    const t0 = Date.now();
    const r = await p.evaluate(async b64 => {
      const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const file = new File([bin], 'x.jpg', { type: 'image/jpeg' });
      const res = await SlipOCR.readSlip(file);
      const parsed = res.parsed;
      return { text: res.text, fields: parsed.fields, missing: parsed.missing, passes: res.passes };
    }, buf);
    const want = { date:'2026-11-29', job:'TP Server', timeIn:'11:29', timeOut:'19:48', sales:1397.9, tipShare:58.33, carryOver:0, declaredTips:166.54, chargeTips:224.87 };
    const wrong = Object.entries(want).filter(([k,v]) => r.fields[k] !== v).map(([k,v]) => `${k}=${JSON.stringify(r.fields[k])}`);
    const h = r.fields.hoursShift; if (!h || Math.abs(h - 8.3167) > 0.01) wrong.push('hoursShift=' + h);
    if (wrong.length) failed++;
    console.log(`== ${path.basename(f)} (${((Date.now()-t0)/1000).toFixed(1)}s, ${r.passes} pass) wrong/missing: ${wrong.length ? wrong.join(', ') : 'NONE ✅'}`);
    if (process.env.SHOW) console.log(r.text);
  }
  await b.close();
  console.log(failed ? `${failed} PHOTO(S) MISREAD` : 'ALL PHOTOS READ CORRECTLY');
  process.exit(failed ? 1 : 0);
})();
