// Makes realistic "iPhone photo" versions of the slip: 4032x3024 JPEG, tilt, perspective, uneven light, blur, faded print.
const { chromium } = require('playwright');
const SLIP = `
<div style="text-align:center;font-weight:bold">Employee Clock Out</div>
<div style="text-align:center">Unit # 28</div>
<div style="text-align:center">11/29/2026 07:48 PM</div>
<div style="text-align:center">SAMPLE SERVER</div><br>
<div>Job: TP Server</div>
<div>Time in: 11:29 AM</div>
<div>Time out: 7:48 PM</div>
<div>Hours this shift: 08:19</div>
<div>Hours this week: 22:10</div><br>
<div style="display:flex;justify-content:space-between"><span>Sales:</span><span>$1,397.90</span></div>
<div style="display:flex;justify-content:space-between"><span>Tipshare:</span><span>$58.33</span></div>
<div style="display:flex;justify-content:space-between"><span>Carry Over Tips:</span><span>$0.00</span></div>
<div style="display:flex;justify-content:space-between"><span>Declared Tips:</span><span>$166.54</span></div>
<div style="display:flex;justify-content:space-between"><span>Charge Tips:</span><span>$224.87</span></div><br>
<div style="text-align:center">*** TIP TRACKING ***</div>
<div style="text-align:center">********************************</div>
<div style="text-align:center">********************************</div>
<div style="font-size:.8em">I have verified my hours and tips. I am required to report 100% of my tips.</div>`;
const variants = {
  // slip width as fraction of frame, rotation, perspective, blur px, ink color, light gradient strength
  easy:   { w: 0.55, rot: -2, persp: 4,  blur: 0.8, ink: '#333', light: 0.25 },
  medium: { w: 0.42, rot: 4,  persp: 10, blur: 1.4, ink: '#555', light: 0.45 },
  hard:   { w: 0.33, rot: -7, persp: 16, blur: 2.0, ink: '#6a6a6a', light: 0.6 },
  faded:  { w: 0.45, rot: 3,  persp: 8,  blur: 1.6, ink: '#9a9a96', light: 0.5 },
  tiny:   { w: 0.26, rot: -4, persp: 12, blur: 1.6, ink: '#555', light: 0.4 },
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1008, height: 1344 }, deviceScaleFactor: 3 }); // 3024x4032 portrait
  for (const [name, v] of Object.entries(variants)) {
    const W = 1008 * v.w;
    await p.setContent(`<html><body style="margin:0;width:1008px;height:1344px;overflow:hidden;
      background:radial-gradient(circle at 30% 20%, #6b4f3a, #2e2119 80%);display:flex;align-items:center;justify-content:center">
      <div style="perspective:900px"><div style="width:${W}px;padding:${W*0.07}px;background:#f1efe8;color:${v.ink};
        font:${W*0.047}px/1.5 'DejaVu Sans Mono',monospace;transform:rotate(${v.rot}deg) rotateX(${v.persp}deg);
        box-shadow:0 10px 30px rgba(0,0,0,.6);filter:blur(${v.blur/3}px)">${SLIP}</div></div>
      <div style="position:fixed;inset:0;background:linear-gradient(115deg, rgba(255,255,240,${v.light*0.4}), rgba(0,0,0,${v.light}))"></div>
      </body></html>`);
    await p.screenshot({ path: require('path').join(__dirname, 'photos', `photo-${name}.jpg`), type: 'jpeg', quality: 80 });
  }
  await b.close();
})();
