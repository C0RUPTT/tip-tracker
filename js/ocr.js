/*
 * ocr.js: reads the slip photo ON THE PHONE with Tesseract.js (free, open source).
 * The photo never leaves the device. All OCR files are bundled in /vendor, so it
 * also works offline after the first use.
 */
(function (root) {
  'use strict';
  const BASE = new URL('vendor/tesseract/', document.baseURI).href;
  let workerPromise = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }

  async function getWorker(onProgress) {
    if (!workerPromise) {
      workerPromise = (async () => {
        if (!root.Tesseract) await loadScript(BASE + 'tesseract.min.js');
        const worker = await root.Tesseract.createWorker('eng', 1, {
          workerPath: BASE + 'worker.min.js',
          corePath: BASE,
          langPath: BASE + 'lang',
          gzip: true,
          workerBlobURL: false,
          logger: m => onProgress && onProgress(m),
        });
        await worker.setParameters({
          tessedit_pageseg_mode: '6',          // one uniform block of text: suits a receipt
          preserve_interword_spaces: '1',
        });
        return worker;
      })().catch(e => { workerPromise = null; throw e; });
    }
    return workerPromise;
  }

  /** Grayscale + stretch contrast + size to ~1600px wide: helps faint thermal print. */
  async function prepare(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i); i.onerror = () => reject(new Error('Could not open that photo.'));
        i.src = url;
      });
      const longSide = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = Math.min(1, 2400 / longSide) * (img.naturalWidth < 900 ? 2 : 1);
      const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h);
      const d = px.data;
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) {
        const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
        d[i] = g; hist[g]++;
      }
      // contrast stretch between the 2nd and 98th percentile
      const n = w * h; let lo = 0, hi = 255, acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break; } }
      acc = 0;
      for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.02) { hi = v; break; } }
      const range = Math.max(1, hi - lo);
      for (let i = 0; i < d.length; i += 4) {
        let g = ((d[i] - lo) * 255 / range) | 0;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(px, 0, 0);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Black-and-white copy using a local (adaptive) threshold: rescues faint or unevenly lit print. */
  function binarize(src) {
    const w = src.width, h = src.height;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const px = ctx.getImageData(0, 0, w, h), d = px.data;
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += d[(y * w + x) * 4];
        integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
      }
    }
    const r = Math.max(8, Math.round(Math.min(w, h) / 40));
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const sum = integral[y1 * (w + 1) + x1] - integral[y0 * (w + 1) + x1] - integral[y1 * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
        const mean = sum / ((x1 - x0) * (y1 - y0));
        const i = (y * w + x) * 4;
        const v = d[i] < mean * 0.78 ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = v;
      }
    }
    ctx.putImageData(px, 0, 0);
    return c;
  }

  const KEY_FIELDS = ['date', 'hoursShift', 'tipShare', 'declaredTips', 'chargeTips'];

  /**
   * Reads one slip photo. Returns { text, parsed, shifts, passes }.
   * `shifts` has one parse per shift on the sheet (lunch + dinner = 2); `parsed` is the first.
   * Pass 1: grey + contrast. If any key number is missing, pass 2: black-and-white, merged in.
   */
  async function readSlip(file, onProgress) {
    const P = root.SlipParser;
    const canvas = await prepare(file);
    const worker = await getWorker(onProgress);
    const first = await worker.recognize(canvas);
    let shifts = P.parseShifts(first.data.text);
    let text = first.data.text, passes = 1;
    if (shifts.some(p => KEY_FIELDS.some(k => p.fields[k] === null))) {
      if (onProgress) onProgress({ status: 'second look', progress: 0 });
      const second = await worker.recognize(binarize(canvas));
      shifts = P.mergeShiftLists(shifts, P.parseShifts(second.data.text));
      text += '\n— second read —\n' + second.data.text;
      passes = 2;
    }
    return { text, parsed: shifts[0], shifts, passes };
  }

  root.SlipOCR = { readSlip };
})(self);
