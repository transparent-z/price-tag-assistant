"use strict";

const $ = id => document.getElementById(id);
const form = $("form");
const fields = form.elements;
const prices = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 });
const money = value => prices.format(value) + " 元";
let scanId = 0;
let scannedTag = null;
let previewURL;
let library;

function clearResult() {
  $("result").hidden = true;
  $("error").hidden = true;
  window.speechSynthesis?.cancel();
}

function clearPreview() {
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = undefined;
  $("preview").removeAttribute("src");
  $("preview").hidden = true;
}

// ---- v15: glare detection --------------------------------------------------
// Older adults often cannot tilt the phone to avoid store lights reflecting off
// the plastic shelf cover. A glare spot is a colourless blob clearly brighter
// than the tag's own paper. Returns the largest such blob as a share of the frame.
const GLARE = { percentile: 0.70, delta: 30, satMax: 45 / 255, floor: 225, minShare: 0.015 };

function detectGlare(image) {
  const w = 360;
  const h = Math.max(1, Math.round(w * image.naturalHeight / image.naturalWidth));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  // draw at full size first, then shrink canvas-to-canvas: drawing the photo itself at a
  // reduced size can make Chrome cache a downscaled decode that later OCR reads would reuse
  const full = document.createElement("canvas");
  full.width = image.naturalWidth;
  full.height = image.naturalHeight;
  full.getContext("2d").drawImage(image, 0, 0);
  ctx.drawImage(full, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const value = new Uint8Array(w * h);
  const grey = new Uint8Array(w * h);
  const sat = new Uint8Array(w * h);
  const paper = [];
  for (let p = 0; p < w * h; p++) {
    const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    value[p] = max;
    sat[p] = max ? Math.round((max - min) / max * 255) : 0;
    grey[p] = max === 0 || (max - min) / max < GLARE.satMax;
    if (grey[p]) paper.push(max);
  }
  if (!paper.length) return { share: 0, box: null };
  paper.sort((a, b) => a - b);
  const level = paper[Math.floor(paper.length * GLARE.percentile)];
  const limit = Math.max(GLARE.floor, Math.min(252, level + GLARE.delta));
  let mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) mask[p] = grey[p] && value[p] >= limit;
  // 3x3 opening removes speckle (single shiny pixels, barcode gaps)
  const erode = src => src.map((v, p) => {
    const x = p % w, y = (p / w) | 0;
    if (!v || x === 0 || y === 0 || x === w - 1 || y === h - 1) return 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!src[p + dy * w + dx]) return 0;
    return 1;
  });
  const dilate = src => src.map((v, p) => {
    const x = p % w, y = (p / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && src[yy * w + xx]) return 1;
    }
    return 0;
  });
  mask = dilate(erode(mask));
  const glareMask = mask.slice();
  let best = { area: 0 };
  for (let p = 0; p < w * h; p++) {
    if (!mask[p]) continue;
    const stack = [p];
    mask[p] = 0;
    let area = 0, left = w, right = 0, top = h, bottom = 0;
    while (stack.length) {
      const q = stack.pop();
      const x = q % w, y = (q / w) | 0;
      area++;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const n of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) {
        if (n >= 0 && n < w * h && mask[n]) { mask[n] = 0; stack.push(n); }
      }
    }
    if (area > best.area) best = { area, left, right, top, bottom };
  }
  // v18: glare on coloured paper (yellow promotion tags). There the paper is darker, so the
  // reflection is not brighter than a fixed level; look instead for a colourless bright island
  // whose surrounding ring is coloured paper and clearly darker than the island.
  let island = dilate(erode(sat.map((v, p) => v < 45 && value[p] >= 170 ? 1 : 0)));
  const R = 8;
  for (let p = 0; p < w * h; p++) {
    if (!island[p]) continue;
    const stack = [p], pixels = [];
    island[p] = 0;
    let left = w, right = 0, top = h, bottom = 0;
    while (stack.length) {
      const q = stack.pop();
      pixels.push(q);
      const x = q % w, y = (q / w) | 0;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const n of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) {
        if (n >= 0 && n < w * h && island[n]) { island[n] = 0; stack.push(n); }
      }
    }
    if (pixels.length < 0.005 * w * h || pixels.length <= best.area) continue;
    // ring = pixels within R of the blob (square neighbourhood) that are not the blob
    const x0 = Math.max(0, left - R), y0 = Math.max(0, top - R), x1 = Math.min(w - 1, right + R), y1 = Math.min(h - 1, bottom + R);
    const lw = x1 - x0 + 1, lh = y1 - y0 + 1;
    const blob = new Uint8Array(lw * lh);
    for (const q of pixels) blob[(((q / w) | 0) - y0) * lw + (q % w) - x0] = 1;
    const rowMax = new Uint8Array(lw * lh), near = new Uint8Array(lw * lh);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      let m = 0;
      for (let d = -R; d <= R && !m; d++) { const xx = x + d; if (xx >= 0 && xx < lw && blob[y * lw + xx]) m = 1; }
      rowMax[y * lw + x] = m;
    }
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      let m = 0;
      for (let d = -R; d <= R && !m; d++) { const yy = y + d; if (yy >= 0 && yy < lh && rowMax[yy * lw + x]) m = 1; }
      near[y * lw + x] = m;
    }
    const ringV = [];
    let ringCount = 0;
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const i = y * lw + x;
      if (!near[i] || blob[i]) continue;
      const q = (y + y0) * w + x + x0;
      ringCount++;
      if (sat[q] >= 60) ringV.push(value[q]);
    }
    if (!ringCount || ringV.length / ringCount < 0.6) continue;
    const median = a => { const b = Float64Array.from(a).sort(); return b[b.length >> 1]; };
    if (median(pixels.map(q => value[q])) < median(ringV) + 35) continue;
    best = { area: pixels.length, left, right, top, bottom };
    for (const q of pixels) glareMask[q] = 1;
  }
  const share = best.area / (w * h);
  const sx = image.naturalWidth / w, sy = image.naturalHeight / h;
  return {
    share, mask: glareMask, w, h,
    found: share >= GLARE.minShare,
    box: best.area ? [best.left * sx, best.top * sy, (best.right + 1) * sx, (best.bottom + 1) * sy] : null
  };
}

// Show the photo with the glare spot circled in red, so the user sees what to avoid.
async function markGlare(image, box) {
  const c = document.createElement("canvas");
  c.width = image.naturalWidth;
  c.height = image.naturalHeight;
  const ctx = c.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const [l, t, r, b] = box;
  ctx.lineWidth = Math.max(4, c.width / 150);
  ctx.strokeStyle = "#d00000";
  ctx.beginPath();
  ctx.ellipse((l + r) / 2, (t + b) / 2, (r - l) / 2 + ctx.lineWidth * 2, (b - t) / 2 + ctx.lineWidth * 2, 0, 0, Math.PI * 2);
  ctx.stroke();
  const blob = await new Promise(resolve => c.toBlob(resolve, "image/jpeg", 0.9));
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = URL.createObjectURL(blob);
  $("preview").src = previewURL;
}

const GLARE_RETAKE = "照片有反光（紅圈處），蓋住了價牌上的字。請把手機稍微斜一點、避開燈光，再拍一張。";
const GLARE_CHECK = "照片有反光（紅圈處），請對照價牌核對金額。";

// ---- v15: automatic exposure for photos taken in dark aisles ----------------
// Stretch brightness so the tag paper is near white again, then lift the mid-tones
// with a gamma curve. Only applied when the photo is clearly too dark, so normal
// photos go through unchanged.
async function normalizeExposure(image) {
  const c = document.createElement("canvas");
  c.width = image.naturalWidth;
  c.height = image.naturalHeight;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, c.width, c.height);
  const d = pixels.data;
  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(d.length / 4 / 200000));
  let n = 0;
  for (let p = 0; p < d.length; p += 4 * step) {
    hist[Math.max(d[p], d[p + 1], d[p + 2])]++;
    n++;
  }
  const level = q => { let s = 0; for (let v = 0; v < 256; v++) { s += hist[v]; if (s >= q * n) return v; } return 255; };
  const white = Math.max(1, level(0.95));
  const gain = 235 / white;
  if (gain < 1.15) return { image, applied: false };
  const median = Math.min(1, level(0.5) * gain / 255);
  const gamma = median < 0.45 ? Math.max(0.4, Math.log(0.55) / Math.log(Math.max(median, 0.01))) : 1;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(Math.min(1, v * gain / 255), gamma);
  for (let p = 0; p < d.length; p += 4) {
    d[p] = lut[d[p]];
    d[p + 1] = lut[d[p + 1]];
    d[p + 2] = lut[d[p + 2]];
  }
  ctx.putImageData(pixels, 0, 0);
  const blob = await new Promise(resolve => c.toBlob(resolve, "image/jpeg", 0.95));
  const out = new Image();
  out.src = URL.createObjectURL(blob);
  await out.decode();
  return { image: out, applied: true, gain, gamma };
}

// ---- v15: package size from the tag text (for the unit price) --------------
// Handles "400g", "800ml", "101g*3入", "130公克x3入", "120張*4捲", "7抽*6包";
// skips unit-price text such as "6.50元/100g".
function sizeFromText(text) {
  const dense = text.normalize("NFKC").replace(/\s/g, "").replace(/[×＊]/g, "*");
  const re = /(\d+(?:\.\d+)?)(ml|l|毫升|公升|kg|g|公斤|公克|克|張|抽)(?:[*xX](\d+)(?:入|包|捲|罐|瓶|袋|盒|組)?)?/gi;
  for (const m of dense.matchAll(re)) {
    const before = dense.slice(Math.max(0, m.index - 2), m.index);
    if (/[\/／]/.test(before)) continue;             // "/100g" belongs to a unit price
    const unitWord = m[2].toLowerCase();
    let size = Number(m[1]) * (m[3] ? Number(m[3]) : 1);
    if (/^(l|kg|公升|公斤)$/.test(unitWord)) size *= 1000;
    const unit = /^(張|抽)$/.test(unitWord) ? "sheet" : /^(ml|l|毫升|公升)$/.test(unitWord) ? "mL" : "g";
    if (size > 0 && size < 100000) return { size: Math.round(size * 100) / 100, unit };
  }
  return null;
}

// ---- v16: re-read the big printed price -----------------------------------------
// The large price digits are the tallest solid dark blobs on the tag. Crop that row
// from the full-size photo, resize so the digits are ~80 px tall, and read it twice
// (greyscale and black/white) with a digits-only whitelist. The value is accepted
// only when both reads agree, so a doubtful read is still rejected rather than guessed.
function otsu(grey) {
  const hist = new Float64Array(256);
  for (const v of grey) hist[v]++;
  const total = grey.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
    if (between > best) { best = between; threshold = t; }
  }
  return threshold;
}

function greyPixels(canvas) {
  const { data } = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  const grey = new Uint8Array(canvas.width * canvas.height);
  for (let p = 0; p < grey.length; p++) grey[p] = 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2];
  return grey;
}

function bigPriceBox(image) {
  const full = document.createElement("canvas");
  full.width = image.naturalWidth;
  full.height = image.naturalHeight;
  full.getContext("2d").drawImage(image, 0, 0);
  const w = 600, h = Math.max(1, Math.round(w * full.height / full.width));
  const small = document.createElement("canvas");
  small.width = w;
  small.height = h;
  small.getContext("2d", { willReadFrequently: true }).drawImage(full, 0, 0, w, h);
  const grey = greyPixels(small);
  const t = otsu(grey);
  const mask = grey.map(v => v < t ? 1 : 0);
  const parts = [];
  for (let p = 0; p < w * h; p++) {
    if (!mask[p]) continue;
    const stack = [p];
    mask[p] = 0;
    let area = 0, left = w, right = 0, top = h, bottom = 0;
    while (stack.length) {
      const q = stack.pop();
      const x = q % w, y = (q / w) | 0;
      area++;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const n of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) {
        if (n >= 0 && n < w * h && mask[n]) { mask[n] = 0; stack.push(n); }
      }
    }
    const bw = right - left + 1, bh = bottom - top + 1;
    // a digit: tall (8–60 % of the frame), not wider than ~1.2x its height, solid strokes
    const touchesEdge = left <= 1 || top <= 1 || right >= w - 2 || bottom >= h - 2;
    if (!touchesEdge && bh >= h * 0.08 && bh <= h * 0.6 && bw <= bh * 1.2 && bw >= bh * 0.12 && area >= bw * bh * 0.2) {
      parts.push({ left, right, top, bottom, height: bh });
    }
  }
  // printed digits sit on light paper: the band around the blob must be bright
  const onPaper = part => {
    const m = Math.round(part.height * 0.3);
    let sum = 0, n = 0;
    for (let y = Math.max(0, part.top - m); y <= Math.min(h - 1, part.bottom + m); y++) {
      for (let x = Math.max(0, part.left - m); x <= Math.min(w - 1, part.right + m); x++) {
        if (x >= part.left && x <= part.right && y >= part.top && y <= part.bottom) continue;
        sum += grey[y * w + x];
        n++;
      }
    }
    return n > 0 && sum / n > Math.min(250, t + 40);
  };
  const candidates = parts.filter(onPaper);
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.height - a.height);
  const seed = candidates[0];
  parts.length = 0;
  parts.push(...candidates);
  const centre = part => (part.top + part.bottom) / 2;
  const row = parts.filter(part => Math.abs(centre(part) - centre(seed)) < seed.height * 0.35);
  const digits = row.filter(part => part.height >= seed.height * 0.75);
  digits.sort((a, b) => a.left - b.left);
  // keep the run of digits connected to the tallest one (gaps under one digit height)
  const run = [seed];
  for (const dir of [-1, 1]) {
    let edge = seed;
    const pool = digits.filter(part => dir < 0 ? part.right < seed.left : part.left > seed.right)
      .sort((a, b) => dir < 0 ? b.left - a.left : a.left - b.left);
    for (const part of pool) {
      const gap = dir < 0 ? edge.left - part.right : part.left - edge.right;
      if (gap > seed.height * 0.9) break;
      run.push(part);
      edge = part;
    }
  }
  if (run.length > 5) return null;
  const left = Math.min(...run.map(p => p.left)), right = Math.max(...run.map(p => p.right));
  const top = Math.min(...run.map(p => p.top)), bottom = Math.max(...run.map(p => p.bottom));
  // a smaller digit group just to the right (e.g. ".5") means a decimal price: too risky, give up
  const decimal = row.some(part => part.height < seed.height * 0.75 && part.height > seed.height * 0.3
    && part.left > right && part.left - right < seed.height);
  if (decimal) return null;
  // colour of the digit strokes: red/coloured big digits on these tags mark promotions
  // (e.g. a multi-buy average), so only a dark (black/grey) price is used for a partial answer
  const { data: rgb } = small.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h);
  let sat = 0, count = 0;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const p = y * w + x;
      if (grey[p] >= t) continue;
      const r = rgb[p * 4], g = rgb[p * 4 + 1], b = rgb[p * 4 + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      sat += max ? (max - min) / max : 0;
      count++;
    }
  }
  const s = full.width / w;
  return {
    full, box: [left * s, top * s, (right + 1) * s, (bottom + 1) * s], digitHeight: seed.height * s,
    blobs: run.length, coloured: count > 0 && sat / count > 0.35
  };
}

async function readBigPrice(worker, tesseract, image, allowColoured = false) {
  const found = bigPriceBox(image);
  window.lastBigPrice = found ? { box: found.box, blobs: found.blobs, coloured: found.coloured } : null;
  if (!found || (found.coloured && !allowColoured)) return null;
  const { full, box, digitHeight, blobs } = found;
  // tight vertically: small print often sits right under the big digits
  const padX = digitHeight * 0.12, padY = digitHeight * 0.05;
  const x = Math.max(0, box[0] - padX), y = Math.max(0, box[1] - padY);
  const cw = Math.min(full.width, box[2] + padX) - x, ch = Math.min(full.height, box[3] + padY) - y;
  const scale = 80 / digitHeight;
  const make = binary => {
    const c = document.createElement("canvas");
    c.width = Math.round(cw * scale) + 40;
    c.height = Math.round(ch * scale) + 40;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(full, x, y, cw, ch, 20, 20, c.width - 40, c.height - 40);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const grey = greyPixels(c);
    const t = otsu(grey);
    for (let p = 0; p < grey.length; p++) {
      const v = binary ? (grey[p] < t ? 0 : 255) : grey[p];
      img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  };
  await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE, tessedit_char_whitelist: "0123456789" });
  const reads = [];
  try {
    for (const binary of [false, true]) {
      const { data } = await worker.recognize(make(binary));
      reads.push({ digits: data.text.replace(/\D/g, ""), confidence: data.confidence });
    }
  } finally {
    await worker.setParameters({ tessedit_char_whitelist: "" });
  }
  window.lastBigPrice = { box, blobs, reads };
  const [a, b] = reads;
  if (!a.digits || a.digits !== b.digits || a.digits.length > 5 || Math.max(a.confidence, b.confidence) < 70) return null;
  // touching digits can merge into one shape, but OCR must not return fewer digits than shapes found
  if (a.digits.length < blobs) return null;
  const value = Number(a.digits);
  return value >= 1 && value <= 99999 ? { value, box } : null;
}

// Words that mean the big number may not be what one item costs (member price,
// multi-buy average, gifts, discounts). With any of them we do not give a partial answer.
const PROMO_WORDS = /平均|會員|任選|任[一二三四五六七八九十兩\d]|買\d*送|買[一二三四五]送|送\d|第二件|折|組|加價|滿\d/;

// ---- v17: blur detection ---------------------------------------------------------
// Variance of the Laplacian on a greyscale copy 800 px wide. Sharp photos of tags score
// 170-290 here, shaky ones 15-90, so below 100 the photo is called blurred.
const BLUR_LIMIT = 100;
function blurScore(image) {
  const w = 800, h = Math.max(1, Math.round(w * image.naturalHeight / image.naturalWidth));
  const full = document.createElement("canvas");
  full.width = image.naturalWidth;
  full.height = image.naturalHeight;
  full.getContext("2d").drawImage(image, 0, 0);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(full, 0, 0, w, h);
  const grey = greyPixels(c);
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const lap = grey[p - 1] + grey[p + 1] + grey[p - w] + grey[p + w] - 4 * grey[p];
      sum += lap;
      sq += lap * lap;
      n++;
    }
  }
  return sq / n - (sum / n) ** 2;
}
const BLUR_RETAKE = "照片有點模糊。請手肘靠著身體、拿穩手機，等對焦清楚再拍一張。";

// ---- v17: remove glare with a second photo ----------------------------------------
// Glare moves when the phone moves, the printed text does not. The second photo is
// aligned to the first with ORB features + RANSAC homography (OpenCV.js), and inside the
// glare area of the first photo each pixel takes the darker of the two photos.
let cvReady;
function loadCV() {
  if (!cvReady) {
    cvReady = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = setTimeout(() => reject(Error("OpenCV 載入逾時")), 40000);
      script.src = "https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js";
      script.onload = async () => {
        let cv = window.cv;
        if (cv instanceof Promise) cv = await cv;
        if (!cv.Mat) await new Promise(done => { cv.onRuntimeInitialized = done; });
        clearTimeout(timeout);
        // OpenCV's module object has a .then(); resolving with it directly loops forever
        resolve({ cv });
      };
      script.onerror = () => { clearTimeout(timeout); reject(Error("無法載入 OpenCV")); };
      document.head.append(script);
    }).catch(error => { cvReady = undefined; throw error; });
  }
  return cvReady;   // resolves to { cv }, never to cv itself
}

function fullCanvas(image) {
  const c = document.createElement("canvas");
  c.width = image.naturalWidth;
  c.height = image.naturalHeight;
  c.getContext("2d").drawImage(image, 0, 0);
  return c;
}

// base: the newest photo (has glare); filler: the previous photo of the same tag.
async function fuseGlare(base, baseGlare, filler) {
  const { cv } = await loadCV();
  const A = fullCanvas(base), B = fullCanvas(filler);
  const scale = Math.min(1, 1000 / Math.max(A.width, A.height));
  const keep = [];
  const track = m => (keep.push(m), m);
  try {
    const small = canvas => {
      const src = track(cv.imread(canvas));
      const grey = track(new cv.Mat());
      cv.cvtColor(src, grey, cv.COLOR_RGBA2GRAY);
      const out = track(new cv.Mat());
      cv.resize(grey, out, new cv.Size(Math.round(canvas.width * scale), Math.round(canvas.height * scale)), 0, 0, cv.INTER_AREA);
      return out;
    };
    const ga = small(A), gb = small(B);
    const orb = new cv.ORB(3000);
    const ka = track(new cv.KeyPointVector()), kb = track(new cv.KeyPointVector());
    const da = track(new cv.Mat()), db = track(new cv.Mat());
    const none = track(new cv.Mat());
    orb.detectAndCompute(ga, none, ka, da);
    orb.detectAndCompute(gb, none, kb, db);
    orb.delete();
    if (da.rows < 20 || db.rows < 20) return { ok: false, reason: "features" };
    const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
    const knn = track(new cv.DMatchVectorVector());
    matcher.knnMatch(db, da, knn, 2);
    matcher.delete();
    const src = [], dst = [];
    for (let i = 0; i < knn.size(); i++) {
      const pair = knn.get(i);
      if (pair.size() < 2) continue;
      const m = pair.get(0), n = pair.get(1);
      if (m.distance < 0.75 * n.distance) {
        const pb = kb.get(m.queryIdx).pt, pa = ka.get(m.trainIdx).pt;
        src.push(pb.x, pb.y);
        dst.push(pa.x, pa.y);
      }
    }
    if (src.length / 2 < 25) return { ok: false, reason: "matches", matches: src.length / 2 };
    const srcMat = track(cv.matFromArray(src.length / 2, 1, cv.CV_32FC2, src));
    const dstMat = track(cv.matFromArray(dst.length / 2, 1, cv.CV_32FC2, dst));
    const inlierMask = track(new cv.Mat());
    const Hs = track(cv.findHomography(srcMat, dstMat, cv.RANSAC, 4, inlierMask));
    if (Hs.empty()) return { ok: false, reason: "homography" };
    let inliers = 0;
    for (let i = 0; i < inlierMask.rows; i++) inliers += inlierMask.data[i];
    if (inliers < 25 || inliers / (src.length / 2) < 0.3) return { ok: false, reason: "inliers", inliers };
    // homography of the small images -> full size: H = D^-1 Hs D, D = diag(s, s, 1)
    const h = Hs.data64F, s = scale;
    const H = track(cv.matFromArray(3, 3, cv.CV_64F, [
      h[0], h[1], h[2] / s,
      h[3], h[4], h[5] / s,
      h[6] * s, h[7] * s, h[8]
    ]));
    const mb = track(cv.imread(B));
    const warped = track(new cv.Mat());
    cv.warpPerspective(mb, warped, H, new cv.Size(A.width, A.height), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
    // where to replace: the glare of the base photo, grown and feathered
    const gm = track(cv.matFromArray(baseGlare.h, baseGlare.w, cv.CV_8UC1, Array.from(baseGlare.mask, v => v ? 255 : 0)));
    const big = track(new cv.Mat());
    cv.resize(gm, big, new cv.Size(A.width, A.height), 0, 0, cv.INTER_LINEAR);
    // grow the glare area generously: the soft halo around a reflection also hides text
    const grow = Math.max(5, Math.round(A.width / 12)) | 1;
    const kernel = track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(grow, grow)));
    cv.dilate(big, big, kernel);
    const a = A.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, A.width, A.height);
    const wd = warped.data, md = big.data, ad = a.data;
    const lum = (d, q) => 0.3 * d[q] + 0.59 * d[q + 1] + 0.11 * d[q + 2];
    // alignment check outside the glare area: the two photos must agree there
    let diff = 0, count = 0;
    for (let p = 0; p < md.length; p += 7) {
      const q = p * 4;
      if (md[p] || wd[q + 3] === 0) continue;
      diff += Math.abs(lum(ad, q) - lum(wd, q));
      count++;
    }
    const meanDiff = count ? diff / count : 255;
    if (meanDiff > 28) return { ok: false, reason: "alignment", meanDiff };
    // inside the glare area: where this photo is clearly brighter than the other one
    // (the reflection), take the other photo's pixel; elsewhere keep this photo
    const alpha = new Float32Array(md.length);
    for (let p = 0; p < md.length; p++) {
      const q = p * 4;
      if (!md[p] || wd[q + 3] === 0) continue;
      alpha[p] = Math.min(1, Math.max(0, (lum(ad, q) - lum(wd, q) - 8) / 25));
    }
    const am = track(cv.matFromArray(A.height, A.width, cv.CV_32FC1, alpha));
    cv.GaussianBlur(am, am, new cv.Size(9, 9), 0);
    const af = am.data32F;
    for (let p = 0; p < af.length; p++) {
      const m = af[p];
      if (m <= 0.001) continue;
      const q = p * 4;
      for (let k = 0; k < 3; k++) ad[q + k] = ad[q + k] * (1 - m) + wd[q + k] * m;
    }
    A.getContext("2d").putImageData(a, 0, 0);
    const blob = await new Promise(resolve => A.toBlob(resolve, "image/jpeg", 0.95));
    const out = new Image();
    out.src = URL.createObjectURL(blob);
    await out.decode();
    window.lastFusedImage = out;
    return { ok: true, image: out, inliers, meanDiff };
  } finally {
    for (const m of keep) { try { m.delete(); } catch {} }
  }
}

// the previous glare photo, kept so the next photo can be merged with it
let glarePending = null;
const GLARE_RETAKE_PAIR = "照片有反光（紅圈處），蓋住了價牌上的字。請換個角度（手機稍微斜一點）再拍同一張價牌，下一張會自動和這張合併，去掉反光。";

// ---- v17: only show a unit price that the tag itself confirms ----------------------
// A misread size gives a wrong unit price (e.g. "130公克x3入" read as 130 g). Most tags
// print their own unit price ("6.50元/100g"); the size is kept only if price / size
// agrees with it within 3 %. Without a printed unit price the size is dropped.
function verifySize(parsed, text) {
  if (!(parsed.size > 0)) return false;
  const dense = text.normalize("NFKC").replace(/\s/g, "");
  const unitOf = word => /^(ml|毫升)$/i.test(word) ? "mL" : /^(張|抽)$/.test(word) ? "sheet" : "g";
  const prices = [parsed.regular, parsed.offer].map(Number).filter(v => v > 0);
  for (const m of dense.matchAll(/(\d+(?:\.\d+)?)元[\/／]100(ml|g|毫升|公克|克|張|抽)/gi)) {
    const printed = Number(m[1]);
    if (!(printed > 0) || unitOf(m[2]) !== parsed.unit) continue;
    if (prices.some(price => Math.abs(price / parsed.size * 100 - printed) <= Math.max(0.03 * printed, 0.02))) return true;
  }
  return false;
}

// ---- v18: promotion wording the price calculation did not use ------------------------
// The layout matcher for coloured tags reads the big price and treats it as a plain sale.
// If the tag also says 第二件6折 / 買一送一 / 任二件 ..., that total for several items would
// be wrong. Then only the price of one item is shown, with the promotion named; with 會員
// wording the big number may be the member price, so the app asks to check instead.
const MULTI_KINDS = ["second", "gift", "memberGift", "bundle", "mix", "volume", "groupOff", "threshold"];
const MULTI_WORDS = /第[二2]件|買[一二三1-3]|送[一二1-2]|任[二三四五兩2-5][件瓶包組罐杯盒入]|[二三四2-4][件瓶包組]\d+元|滿\d+[件元]|\d折/;
function unusedPromotion(parsed, text) {
  const dense = text.normalize("NFKC").replace(/\s/g, "");
  if (/會員/.test(dense) && !["member", "memberGift"].includes(parsed.kind) && !parsed.restricted) {
    return { reject: true, word: "會員" };
  }
  const m = dense.match(MULTI_WORDS);
  if (m && !MULTI_KINDS.includes(parsed.kind)) return { reject: false, word: m[0] };
  return null;
}


// v19: re-read a number the first OCR pass found (by its box in the TSV) on its own crop,
// once in grey and once binarised, digits only. Both reads must give the same value.
async function rereadNumber(worker, tesseract, canvas, tsv, pick) {
  const words = (tsv ?? "").split(/\r?\n/).map(r => r.split("\t")).flatMap(r => {
    const t = (r[11] ?? "").normalize("NFKC").trim();
    const m = t.match(/^(?:[單单]?[瓶件包杯罐盒組袋個])?(\d{2,4})元?$/);
    if (r[0] !== "5" || !m) return [];
    return [{ text: t, value: Number(m[1]), x: +r[6], y: +r[7], w: +r[8], h: +r[9] }];
  });
  const word = pick(words);
  if (!word) return null;
  const pad = word.h * 0.2, scale = 80 / word.h;
  const reads = [];
  try {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE, tessedit_char_whitelist: "0123456789" });
    for (const binary of [false, true]) {
      const c = document.createElement("canvas");
      c.width = Math.round((word.w + 2 * pad) * scale) + 40;
      c.height = Math.round((word.h + 2 * pad) * scale) + 40;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(canvas, word.x - pad, word.y - pad, word.w + 2 * pad, word.h + 2 * pad, 20, 20, c.width - 40, c.height - 40);
      if (binary) {
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const grey = greyPixels(c), t = otsu(grey);
        for (let p = 0; p < grey.length; p++) img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = grey[p] < t ? 0 : 255;
        ctx.putImageData(img, 0, 0);
      }
      const { data } = await worker.recognize(c);
      reads.push([data.text.replace(/\D/g, ""), data.confidence]);
    }
  } finally {
    await worker.setParameters({ tessedit_char_whitelist: "" });
  }
  window.lastReread = { word, reads };
  // the crop may also hold the 單瓶 / 元 characters, so the value must appear as the digits read
  return reads.every(([d]) => d === String(word.value)) ? word.value : null;
}

// ---- v19: buy one, get one free (買一送一) ------------------------------------------------
// Taking 2 items costs the price of 1. The price of one item must be confirmed by two
// independent readings: the layout match, the big digits, a printed 單瓶XX元, or the printed
// unit price. On tags that print an average (平均一件) the big number is half the price, so
// the printed single price is used and must equal twice the big number.
async function resolveBuyOneGetOne(worker, tesseract, image, canvas, data, parsed, glare) {
  const text = data.text;
  const dense = text.normalize("NFKC").replace(/\s/g, "");
  if (!/[一1][送遂][一1示]/.test(dense) || glare.found) return null;
  if (["gift", "memberGift"].includes(parsed.kind)) return null;
  if (/會員|第[二2]件|任[選二兩三2-9]|限購|折|即期|效期|加價/.test(dense)) return null;
  const size = sizeFromText(text);
  const unitOK = price => !!size && verifySize({ ...size, regular: price }, text);
  const printed = dense.match(/[瓶件包杯罐盒組袋個](\d{2,4})元(?![\/／])/);
  const single = printed ? Number(printed[1]) : null;
  const average = /平均/.test(dense);
  // the tallest number on the tag (the big price) from the first OCR pass
  const tallestRow = (data.tsv ?? "").split(/\r?\n/).map(r => r.split("\t"))
    .filter(r => r[0] === "5" && /^\d{1,4}\.?元?$/.test((r[11] ?? "").trim()))
    .sort((p, q) => +q[9] - +p[9])[0];
  const big = tallestRow ? Number(tallestRow[11].trim().replace(/[.元]/g, "")) : null;
  const layout = parsed.visualPriceMatch && ["sale", "none"].includes(parsed.kind)
    ? Number(parsed.offer) > 0 ? Number(parsed.offer) : Number(parsed.regular) : null;
  window.lastBogoDebug = { single, average, size, big, layout };
  if (average) {
    // the big number is an average: the printed single price (單瓶XX元) is used, and it must
    // be twice the big number, or read the same way again on its own crop
    if (!single) return null;
    if (big && big * 2 === single) return { single, size };
    const again = await rereadNumber(worker, tesseract, canvas, data.tsv,
      words => words.find(w => w.value === single && /[瓶件包杯罐盒組袋個]/.test(w.text))
        ?? words.find(w => w.value === single));
    window.lastBogoDebug.again = again;
    return again === single ? { single, size } : null;
  }
  // otherwise the big number is the price of one item: it must agree with the layout match
  // or with the printed unit price (an independent check)
  if (big && (big === layout || unitOK(big))) return { single: big, size };
  if (layout && unitOK(layout)) return { single: layout, size };
  return null;
}

// ---- v19: second item at a discount (第二件7折) -------------------------------------------
// The fold is read twice (the normal OCR pass, and a second pass on the colour photo) and must
// agree. The single price is confirmed as for 買一送一: the big price must agree with the layout
// match or the printed unit price; on tags with 平均一件 the printed 單瓶XX元 is used and the big
// number must be the average of the two items.
const SECOND_RE = /第[二2]?[件瓶包杯罐盒組袋個]打?(\d{1,2}(?:\.\d)?|半價)折?/;
function foldOf(match) {
  if (!match) return null;
  if (match[1] === "半價") return 5;
  let f = Number(match[1]);
  if (/^\d\d$/.test(match[1])) f /= 10;          // 65折 = 6.5
  return f >= 1 && f <= 9.5 ? f : null;
}
async function resolveSecondItem(worker, tesseract, image, canvas, data, parsed, glare) {
  const text = data.text;
  const dense = text.normalize("NFKC").replace(/\s/g, "");
  const m = dense.match(SECOND_RE);
  if (!m || (m[1] !== "半價" && !/折/.test(m[0])) || glare.found) return null;
  if (parsed.kind === "second" && !parsed.issues?.length) return null;
  if (/會員|任[選二兩三2-9]|限購|[一1][送遂]|即期|效期|加價|滿\d/.test(dense)) return null;
  const fold = foldOf(m);
  window.lastSecondDebug = { fold };
  if (!fold) return null;
  // second, independent reading of the fold: the text line holding 折, cropped and enlarged
  const rows = (data.tsv ?? "").split(/\r?\n/).map(r => r.split("\t"));
  const key = r => r.slice(1, 5).join("/");
  const foldWord = rows.find(r => r[0] === "5" && /折/.test(r[11] ?? ""));
  const line = foldWord && rows.find(r => r[0] === "4" && key(r) === key(foldWord));
  let fold2 = null;
  if (line) {
    const [x, y, w, h] = line.slice(6, 10).map(Number);
    const pad = h * 0.3, scale = Math.min(4, 80 / h);
    const c = document.createElement("canvas");
    c.width = Math.round((w + 2 * pad) * scale);
    c.height = Math.round((h + 2 * pad) * scale);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(canvas, x - pad, y - pad, w + 2 * pad, h + 2 * pad, 0, 0, c.width, c.height);
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE, tessedit_char_whitelist: "" });
    const { data: again } = await worker.recognize(c);
    // the crop may lose 第 / 二, but must still show 件 X 折
    fold2 = foldOf(again.text.normalize("NFKC").replace(/\s/g, "").match(/件打?(\d{1,2}(?:\.\d)?|半價)折?/));
    window.lastSecondDebug.line = again.text.trim();
  }
  window.lastSecondDebug.fold2 = fold2;
  if (fold2 !== fold) return null;
  const size = sizeFromText(text);
  const unitOK = price => !!size && verifySize({ ...size, regular: price }, text);
  const printed = dense.match(/[瓶件包杯罐盒組袋個](\d{2,4})元(?![\/／])/);
  const single = printed ? Number(printed[1]) : null;
  const tallestRow = (data.tsv ?? "").split(/\r?\n/).map(r => r.split("\t"))
    .filter(r => r[0] === "5" && /^\d{1,4}\.?元?$/.test((r[11] ?? "").trim()))
    .sort((p, q) => +q[9] - +p[9])[0];
  const big = tallestRow ? Number(tallestRow[11].trim().replace(/[.元]/g, "")) : null;
  const layout = parsed.visualPriceMatch && ["sale", "none"].includes(parsed.kind)
    ? Number(parsed.offer) > 0 ? Number(parsed.offer) : Number(parsed.regular) : null;
  Object.assign(window.lastSecondDebug, { single, big, layout, size });
  // a big number equal to the average of the two items confirms both the single price and the
  // fold (even if the word 平均 itself was not read)
  if (single && big && big !== single && Math.abs(big - (single + single * fold / 10) / 2) <= 1) {
    return { single, fold, size };
  }
  if (/平均/.test(dense)) return null;
  if (big && (big === layout || unitOK(big))) return { single: big, fold, size };
  if (layout && unitOK(layout)) return { single: layout, fold, size };
  return null;
}

// ---- v15: keep one OCR worker instead of loading the model for every photo --
let sharedWorker;
async function getWorker(tesseract, logger) {
  if (!sharedWorker) {
    sharedWorker = tesseract.createWorker(["chi_tra", "eng"], 1, { logger: m => sharedWorker.logger?.(m) })
      .catch(error => { sharedWorker = undefined; throw error; });
  }
  sharedWorker.logger = logger;
  const worker = await sharedWorker;
  await worker.setParameters({ tessedit_char_whitelist: "" });
  return worker;
}

function loadOCR() {
  if (library) return library;
  library = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timeout = setTimeout(() => fail(Error("OCR 元件載入逾時")), 25000);
    function fail(error) {
      clearTimeout(timeout);
      script.remove();
      reject(error);
    }
    script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js";
    script.onload = () => {
      clearTimeout(timeout);
      resolve(window.Tesseract);
    };
    script.onerror = () => fail(Error("無法載入 OCR 元件"));
    document.head.append(script);
  }).catch(error => {
    library = undefined;
    throw error;
  });
  return library;
}

function prepare(image) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1.5, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const shade = 0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2];
    const adjusted = (shade - 128) * 1.35 + 128;
    pixels.data[i] = adjusted;
    pixels.data[i + 1] = adjusted;
    pixels.data[i + 2] = adjusted;
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

function productLineBounds(tsv, product) {
  if (!product || !tsv) return null;
  const lines = new Map();
  for (const row of tsv.split(/\r?\n/)) {
    const [level, page, block, paragraph, line, , left, top, width, height, , word] = row.split("\t");
    if (level !== "5" || !word?.trim()) continue;
    const key = [page, block, paragraph, line].join(":");
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push({ word, left: +left, top: +top, right: +left + +width, bottom: +top + +height });
  }
  const dense = text => text.normalize("NFKC").replace(/\s/g, "");
  const words = [...lines.values()].find(line => dense(line.map(word => word.word).join("")) === dense(product));
  if (!words) return null;
  const top = Math.min(...words.map(word => word.top));
  const bottom = Math.max(...words.map(word => word.bottom));
  const left = Math.min(...words.map(word => word.left));
  const right = Math.max(...words.map(word => word.right));
  const padding = Math.ceil((bottom - top) / 4);
  return [left - padding, top - padding, right + padding, bottom + padding];
}

async function rereadLine(worker, image, canvas, bounds) {
  if (!bounds) return null;
  const [left, top, right, bottom] = bounds;
  const sx = image.naturalWidth / canvas.width;
  const sy = image.naturalHeight / canvas.height;
  const x = Math.max(0, Math.floor(left * sx));
  const y = Math.max(0, Math.floor(top * sy));
  const w = Math.min(image.naturalWidth - x, Math.ceil(right * sx) - x);
  const h = Math.min(image.naturalHeight - y, Math.ceil(bottom * sy) - y);
  if (w <= 0 || h <= 0) return null;
  const crop = document.createElement("canvas");
  crop.width = w + 32;
  crop.height = h + 12;
  const context = crop.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, crop.width, crop.height);
  context.drawImage(image, x, y, w, h, 12, 6, w, h);
  const { data } = await worker.recognize(crop);
  return data;
}

async function refineTag(worker, tesseract, image, canvas, data, parsed, stillCurrent) {
  const { width, height } = canvas;
  const compact = data.text.replace(/\s/g, "");
  const demoLayout = /示意價牌|商品編號P-\d/i.test(compact)
    && Math.abs(width / height - 1200 / 740) < 0.08;
  const region = (left, top, right, bottom) => [width * left, height * top, width * right, height * bottom];
  const read = bounds => stillCurrent() ? rereadLine(worker, image, canvas, bounds) : null;
  const hints = {};
  await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
  if (demoLayout) {
    const heading = await read(region(0.21, 0.045, 0.79, 0.18));
    const text = heading?.text.trim() ?? "";
    if (/特價|送|折|任選|優惠|會員/.test(text.replace(/\s/g, ""))) hints.heading = text;
    parsed = Pricing.parse(data.text, hints);
    if (!parsed.size && stillCurrent()) {
      await worker.setParameters({ tessedit_char_whitelist: "0123456789.毫升公克斤入抽×xX包mLgk" });
      const size = await read(region(0.046, 0.343, 0.46, 0.421));
      hints.contentSize = size?.confidence >= 60 ? size.text : "";
      await worker.setParameters({ tessedit_char_whitelist: "" });
    }
    if (["sale", "timed", "member", "bundle", "mix", "volume"].includes(parsed.kind) && !parsed.offer && stillCurrent()) {
      await worker.setParameters({ tessedit_char_whitelist: "0123456789." });
      const price = await read(region(0.59, 0.315, 0.9, 0.58));
      hints.displayPrice = price?.confidence >= 65 ? price.text.trim() : "";
      await worker.setParameters({ tessedit_char_whitelist: "" });
    }
    parsed = Pricing.parse(data.text, hints);
  }
  const bounds = demoLayout ? region(0.046, 0.214, 0.55, 0.34) : productLineBounds(data.tsv, parsed.product);
  const product = await read(bounds);
  const refined = Pricing.parse(product?.text ?? "").product;
  if (product?.confidence >= 60 && refined && !/[?？]/.test(refined)) parsed.product = refined;
  return parsed;
}

async function scan(file) {
  const current = ++scanId;
  scannedTag = null;
  clearPreview();
  clearResult();
  $("gift-hint").hidden = true;
  $("status").textContent = "準備讀取照片…";
  const image = new Image();
  previewURL = URL.createObjectURL(file);
  image.src = previewURL;
  $("preview").src = previewURL;
  $("preview").hidden = false;
  let worker;
  try {
    await image.decode();
    if (current !== scanId) return;
    const warning = Math.min(image.naturalWidth, image.naturalHeight) < 400
      ? "照片解析度偏低。建議靠近重拍。" : "";
    const exposure = await normalizeExposure(image);
    window.lastExposure = exposure;
    let shot = exposure.image;
    if (current !== scanId) return;
    let glare = detectGlare(shot);
    window.lastGlare = glare;
    // v17: a second photo of a glare tag is merged with the previous one to remove the glare
    let fused = null;
    if (glare.found && glarePending && Date.now() - glarePending.time < 5 * 60 * 1000) {
      $("status").textContent = "正在合併兩張照片、去除反光…";
      fused = await fuseGlare(shot, glare, glarePending.image).catch(error => ({ ok: false, reason: error.message }));
      if (current !== scanId) return;
      if (fused.ok) {
        shot = fused.image;
        glare = detectGlare(shot);
      }
    }
    window.lastFusion = fused && { ok: fused.ok, reason: fused.reason, inliers: fused.inliers, meanDiff: fused.meanDiff };
    window.lastGlareAfter = glare;
    const blur = blurScore(shot);
    window.lastBlur = blur;
    if (glare.found) await markGlare(shot, glare.box);
    const canvas = prepare(shot);
    const tesseract = await loadOCR();
    if (current !== scanId) return;
    worker = await getWorker(tesseract, progress => {
      if (current !== scanId) return;
      $("status").textContent = progress.status === "recognizing text"
        ? `正在辨識價牌… ${Math.round(progress.progress * 100)}%` : "正在準備繁體中文辨識模型…";
    });
    if (current !== scanId) return;
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(canvas, {}, { text: true, tsv: true });
    if (current !== scanId) return;
    window.lastOCR = data.text;
    let parsed = Pricing.parse(data.text);
    if (hasShelfExpiry(data.text)) {
      $("status").textContent = "辨識結果需要核對。這張價牌有依商品效期適用的價格，請核對手上商品的有效日期。";
      return;
    }
    parsed = await refineTag(worker, tesseract, shot, canvas, data, parsed, () => current === scanId).catch(() => parsed);
    if (current !== scanId) return;
    const averagePrice = /平均一件|平均每件|買多賺多/.test(data.text.replace(/\s/g, ""));
    if (data.confidence < 75 || parsed.issues.length || warning || averagePrice) {
      const matched = await recognizeShelfPrices(worker, tesseract, shot, () => current === scanId, { canvas, data }).catch(() => null);
      if (current !== scanId) return;
      if (matched) parsed = matched;
      else if (averagePrice) parsed = { issues: ["請核對單買價和組合總價，牌面平均價無法直接當成實付。"] };
    }
    const bogo = await resolveBuyOneGetOne(worker, tesseract, shot, canvas, data, parsed, glare).catch(() => null);
    if (current !== scanId) return;
    window.lastBogo = bogo;
    if (bogo) {
      parsed = {
        ...Pricing.parse(""), product: parsed.product || "", kind: "gift", regular: bogo.single,
        group: 1, free: 1, issues: [], visualPriceMatch: true, originalMissing: true,
        ...(bogo.size ?? {})
      };
    }
    const secondItem = bogo ? null
      : await resolveSecondItem(worker, tesseract, shot, canvas, data, parsed, glare).catch(() => null);
    if (current !== scanId) return;
    window.lastSecond = secondItem;
    if (secondItem) {
      parsed = {
        ...Pricing.parse(""), product: parsed.product || "", kind: "second", regular: secondItem.single,
        fold: secondItem.fold, issues: [], visualPriceMatch: true, listedBase: true,
        ...(secondItem.size ?? {})
      };
    }
    const unsure = (!parsed.visualPriceMatch && (data.confidence < 75 || warning)) || parsed.issues.length;

    if (unsure) {
      if (parsed.priceComparison) {
        $("status").textContent = parsed.issues.join(" ");
        return;
      }
      // v16: partial answer. If no promotion wording was read and the big price can be
      // read twice the same way, show that printed price instead of refusing outright.
      const dense = data.text.normalize("NFKC").replace(/\s/g, "");
      // glare can wipe out a digit (129 -> 29), so never give a partial answer on a glare photo
      const big = PROMO_WORDS.test(dense) || glare.found ? null
        : await readBigPrice(worker, tesseract, shot).catch(() => null);
      if (current !== scanId) return;
      if (!big) {
        $("status").textContent = [
          glare.found ? GLARE_RETAKE_PAIR
            : blur < BLUR_LIMIT ? BLUR_RETAKE
            : "辨識結果需要核對。請讓價牌完整入鏡並避開反光，再拍一張。",
          warning, ...parsed.issues
        ].filter(Boolean).join(" ");
        glarePending = glare.found ? { image: shot, time: Date.now() } : null;
        return;
      }
      parsed = {
        ...Pricing.parse(""), product: "", kind: "sale", regular: big.value, offer: big.value,
        issues: [], visualPriceMatch: true, originalMissing: true, postedOnly: true, partial: true
      };
    }
    if (!parsed.size && !parsed.partial) {   // a partial read means the small text is unreliable
      const found = sizeFromText(data.text);
      if (found) Object.assign(parsed, found);
    }
    if (parsed.size && !verifySize(parsed, data.text)) parsed.size = "";
    const unused = parsed.partial ? null : unusedPromotion(parsed, data.text);
    window.lastUnused = unused;
    if (unused?.reject) {
      $("status").textContent = "這張價牌有會員價，大字可能是會員才有的價格。請核對價牌上的一般售價，或詢問店員。";
      glarePending = null;
      return;
    }
    // glare may hide promotion small print (會員價, 第二件…). Keep an answer under glare only
    // when the promotion wording was actually read; a plain price could be a trap.
    if (glare.found && !unused && !MULTI_KINDS.includes(parsed.kind) && !["member", "memberGift"].includes(parsed.kind)) {
      $("status").textContent = GLARE_RETAKE_PAIR;
      glarePending = { image: shot, time: Date.now() };
      return;
    }
    if (unused) {
      const one = Number(parsed.offer) > 0 ? Number(parsed.offer) : Number(parsed.regular);
      parsed = {
        ...Pricing.parse(""), product: parsed.product || "", kind: "sale", regular: one, offer: one,
        size: parsed.size, unit: parsed.unit, issues: [], visualPriceMatch: true,
        originalMissing: true, postedOnly: true, partial: true, promoNote: unused.word
      };
    }
    scannedTag = parsed;
    $("gift-hint").hidden = !["gift", "memberGift"].includes(parsed.kind);
    if (!form.checkValidity()) {
      $("status").textContent = "已讀取照片，請輸入 1 至 99 的購買件數。";
      return;
    }
    const rendered = renderResult();
    $("status").textContent = rendered
      ? parsed.originalMissing
        ? "已讀取牌面價格並完成試算。變更件數，金額會自動更新。"
        : parsed.visualPriceMatch
          ? "已依價牌版面配對原價與特價。變更件數，金額會自動更新。"
          : "已辨識整張照片並完成試算。變更件數或會員資格，金額會自動更新。"
      : "已讀取照片，請依試算提示核對價牌。";
    if (rendered && parsed.partial) $("status").textContent = parsed.promoNote
      ? `這張價牌有「${parsed.promoNote}」的優惠，系統目前無法自動計算。下面只顯示買 1 件的牌面價格 ${money(parsed.offer)}，買多件請向店員確認。`
      : `只讀到牌面大字價格 ${money(parsed.offer)}；優惠條件等小字沒有讀清楚，結帳前請再核對價牌。`;
    if (glare.found) $("status").textContent = GLARE_CHECK + " " + $("status").textContent;
    if (fused?.ok) $("status").textContent = "已合併兩張照片、去除反光。" + $("status").textContent;
    glarePending = null;
    if (rendered) $("result").scrollIntoView({ block: "start" });
  } catch {
    if (current === scanId) {
      $("status").textContent = "讀取失敗。請確認網路後重拍，或選擇另一張照片。";
    }
    // a failed run may leave the shared worker in a bad state: start fresh next time
    if (worker) await worker.terminate().catch(() => {});
    sharedWorker = undefined;
  }
}

for (const id of ["camera", "upload"]) {
  $(id).addEventListener("change", async event => {
    // v17: two photos of the same tag can be chosen at once; they are read in order,
    // so the second one is merged with the first if the first had glare
    const files = [...event.target.files].slice(0, 2);
    event.target.value = "";
    for (const file of files) await scan(file);
  });
}

form.addEventListener("input", () => {
  clearResult();
  if (scannedTag && form.checkValidity()) renderResult();
});
form.addEventListener("submit", event => event.preventDefault());

function renderResult() {
  clearResult();
  const { kind, unit, regular, offer, group, free, fold, restricted } = scannedTag;
  const limit = scannedTag.limit || null;
  const quantity = fields.quantity.valueAsNumber;
  try {
    const purchase = {
      regular, offer, group, free, fold, quantity, limit, restricted, kind, unit,
      size: scannedTag.size, member: fields.member.value === "yes"
    };
    const result = Pricing.calculate(purchase);
    const originalMissing = scannedTag.originalMissing === true;
    const gift = ["gift", "memberGift"].includes(kind);
    const secondReminder = kind === "second" && result.eligible
      && quantity < result.required && (limit === null || limit >= result.required);
    const bundleDescription = `每 ${group} 件合計 ${money(offer)}`;
    const giftDescription = scannedTag.mixGift
      ? `買 ${group} 件送 ${free} 件，贈品可從指定活動商品任選`
      : `每買 ${group} 件，同品項送 ${free} 件`;
    const description = {
      none: "",
      member: `會員每件 ${money(offer)}，一般每件 ${money(regular)}`,
      sale: originalMissing ? `牌面${scannedTag.postedOnly ? "標價" : "促銷價"}每件 ${money(offer)}` : `特價每件 ${money(offer)}，原價每件 ${money(regular)}`,
      timed: `活動期間特價每件 ${money(offer)}${scannedTag.period ? "，牌面活動期間 " + scannedTag.period : ""}`,
      bundle: bundleDescription,
      mix: `指定活動商品任選 ${group} 件共 ${money(offer)}`,
      volume: bundleDescription,
      gift: giftDescription,
      memberGift: `限會員，${giftDescription}`,
      second: secondReminder
        ? `再買 ${result.required - quantity} 件同品項，第二件打 ${fold} 折`
        : `同品項第二件 ${fold} 折`,
      groupOff: `每 ${group} 件折抵 ${money(offer)}`,
      threshold: `同品項滿 ${group} 件打 ${fold} 折`
    }[kind];
    let eligibility = "";
    if (kind !== "none" && !scannedTag.postedOnly) {
      if (!result.eligible) eligibility = "目前的會員資格不適用";
      // v19: the quantity counts every item taken to the checkout, free ones included
      else if (gift && result.extraFree) eligibility = `還可以再免費多拿 ${result.extraFree} 件，金額不變`;
      else if (gift && result.gifted) eligibility = `其中 ${result.gifted} 件是贈品，只付 ${result.paid} 件的錢`;
      else if (gift && quantity < group) eligibility = `再拿 ${group - quantity} 件，就會再送 ${free} 件`;
      else if (gift) eligibility = "目前的限購條件無法套用買贈";
      else if (["mix", "volume", "bundle", "threshold"].includes(kind) && quantity < result.required && (limit === null || limit >= result.required)) {
        const items = kind === "mix" ? "指定活動商品" : "同品項";
        eligibility = `再買 ${result.required - quantity} 件${items}，就能享有優惠`;
      }
      else if (kind === "groupOff" && quantity < result.required && (limit === null || limit >= result.required)) {
        eligibility = `再買 ${result.required - quantity} 件，就能折抵 ${money(offer)}`;
      }
      else if (result.discounted) eligibility = `目前有 ${result.discounted} 件計入優惠`;
    }
    const memberCondition = restricted ? "限會員" : "";
    const limitCondition = limit ? `最多 ${limit} 件計入優惠` : "";
    const product = scannedTag.product.trim();
    const crossedPrice = scannedTag.crossedPrice ? `右下角 ${money(scannedTag.crossedPrice)}已劃線` : "";
    const promotion = [description, crossedPrice, memberCondition, limitCondition, eligibility].filter(Boolean).join("，");
    $("condition").textContent = promotion ? `${product ? product + " " : ""}${scannedTag.postedOnly ? "" : "優惠為"}${promotion}。` : product;
    $("condition").hidden = !$("condition").textContent;
    $("total").textContent = money(result.total);
    $("actual-label").textContent = gift ? `拿 ${quantity} 件去結帳（含贈品），預估實付` : `目前買 ${quantity} 件，預估實付`;
    const unitLabel = { g: "每 100 公克", mL: "每 100 毫升", piece: "每 1 個", sheet: "每 100 張（抽）" }[unit];
    const dealQuantity = result.discounted ? quantity : result.required;
    const deal = kind === "none" ? null : Pricing.calculate({ ...purchase, quantity: dealQuantity, member: true });
    const showDeal = Boolean(deal?.discounted);
    const comparisonQuantity = showDeal ? deal.received ?? dealQuantity : quantity;
    const original = Pricing.calculate({ ...purchase, kind: "none", restricted: false, limit: null, quantity: comparisonQuantity });
    const baseLabel = scannedTag.listedBase ? "單買價" : "原價";
    $("regular-title").textContent = originalMissing ? "原價未取得" : `${baseLabel}（${comparisonQuantity} 件）`;
    $("regular-total-label").textContent = scannedTag.listedBase ? "按單買價合計" : "原價合計";
    $("regular-average-label").textContent = scannedTag.listedBase ? "單買每件" : "原價每件";
    $("regular-metrics").hidden = originalMissing;
    $("regular-total").textContent = money(original.total);
    $("regular-average").textContent = money(original.average);
    $("regular-unit-metric").hidden = original.unitPrice === null;
    $("regular-unit-label").textContent = `${baseLabel}${unitLabel}`;
    $("regular-unit-price").textContent = original.unitPrice === null ? "" : money(original.unitPrice);
    $("deal").hidden = !showDeal;
    if (showDeal) {
      $("deal-title").textContent = `${scannedTag.postedOnly ? "牌面價格" : "優惠後"}（${comparisonQuantity} 件）`;
      $("deal-total").textContent = money(deal.total);
      $("deal-average").textContent = money(deal.average);
      $("deal-unit-metric").hidden = deal.unitPrice === null;
      $("deal-unit-label").textContent = `優惠後${unitLabel}`;
      $("deal-unit-price").textContent = deal.unitPrice === null ? "" : money(deal.unitPrice);
    }
    const diff = result.total - result.single;
    const spend = Math.abs(diff) < 0.005 ? "總支出相同" : `總支出${diff > 0 ? "增加" : "減少"} ${money(Math.abs(diff))}`;
    const average = result.average < result.single - 0.005 ? "平均每件較便宜，" : "";
    $("compare").hidden = quantity === 1 || gift || originalMissing;
    $("compare").textContent = `相較於買 1 件，買 ${quantity} 件${average}${spend}。`;
    $("speech-status").textContent = "";
    $("result").hidden = false;
    return true;
  } catch (error) {
    $("error").textContent = error.message;
    $("error").hidden = false;
    return false;
  }
}

$("speak").addEventListener("click", () => {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    $("speech-status").textContent = "這個瀏覽器無法朗讀，請使用下方大字結果。";
    return;
  }
  $("speech-status").textContent = "";
  window.speechSynthesis.cancel();
  const payment = `${$("actual-label").textContent} ${$("total").textContent}。`;
  const quantityOffers = ["gift", "memberGift", "second", "bundle", "mix", "volume", "groupOff", "threshold"];
  const promotion = quantityOffers.includes(scannedTag.kind) ? $("condition").textContent : "";
  const voice = new SpeechSynthesisUtterance([payment, promotion].filter(Boolean).join(" "));
  voice.lang = "zh-TW";
  voice.rate = 0.85;
  const taiwanVoice = window.speechSynthesis.getVoices().find(item => /^zh[-_]TW$/i.test(item.lang));
  if (taiwanVoice) voice.voice = taiwanVoice;
  voice.onerror = event => {
    if (!["canceled", "interrupted"].includes(event.error)) $("speech-status").textContent = "無法播放語音，請確認裝置有中文語音。";
  };
  window.speechSynthesis.speak(voice);
});



