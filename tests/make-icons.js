// Renders the app icons with Playwright. Run once: node tests/make-icons.js
const { chromium } = require('playwright');
const path = require('path');
const svg = s => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 100 100">
<rect width="100" height="100" fill="#0f766e"/>
<rect x="24" y="16" width="52" height="68" rx="5" fill="#fff"/>
<path d="M24 78 l6.5 6 6.5-6 6.5 6 6.5-6 6.5 6 6.5-6 6.5 6 6.5-6 V84 H24z" fill="#0f766e"/>
<text x="50" y="62" font-family="Helvetica, Arial, sans-serif" font-size="40" font-weight="700" text-anchor="middle" fill="#0f766e">$</text>
<rect x="33" y="24" width="34" height="4" rx="2" fill="#9ccfc9"/>
</svg>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [name, s] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
    await p.setViewportSize({ width: s, height: s });
    await p.setContent(`<body style="margin:0">${svg(s)}</body>`);
    await p.screenshot({ path: path.join(__dirname, '..', 'icons', name), omitBackground: false });
  }
  await b.close();
})();
