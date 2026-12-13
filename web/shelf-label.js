"use strict";

// Isolate a bright shelf label from the surrounding shelf.
function shelfLabelRegion(image, rectify = false, palette = "yellow", rank = 0, original = null) {
  const sample = document.createElement("canvas");
  const imageWidth = image.naturalWidth || image.width;
  const imageHeight = image.naturalHeight || image.height;
  const scale = Math.min(1, 360 / Math.max(imageWidth, imageHeight));
  const w = sample.width = Math.round(imageWidth * scale);
  const h = sample.height = Math.round(imageHeight * scale);
  const context = sample.getContext("2d");
  context.drawImage(image, 0, 0, w, h);
  const { data } = context.getImageData(0, 0, w, h);
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < mask.length; p++) {
    const [red, green, blue] = data.subarray(p * 4, p * 4 + 3);
    const low = Math.min(red, green, blue);
    const high = Math.max(red, green, blue);
    mask[p] = palette === "yellow"
      ? red > 145 && green > 140 && Math.min(red, green) - blue > 32 && red - green < 12
      : palette === "warm" ? red > 155 && green > 123 && Math.min(red, green) - blue > 36 && red - green < 92
        : palette === "muted" ? red > 103 && green > 98 && Math.min(red, green) - blue > 25 && red - green < 82
        : palette === "red" ? red > 132 && red - green > 49 && red - blue > 43
        : palette === "neutral" ? low > 158 && high - low < 39
        : low > 145 && high > 181 && high - low < 105;
  }
  const components = [];
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const pixels = [p];
    mask[p] = 0;
    let left = w, right = 0, top = h, bottom = 0;
    for (const point of pixels) {
      const x = point % w;
      const y = Math.floor(point / w);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      const neighbors = [x ? point - 1 : -1, x + 1 < w ? point + 1 : -1, point - w, point + w];
      for (const next of neighbors) {
        if (mask[next]) {
          mask[next] = 0;
          pixels.push(next);
        }
      }
    }
    const width = right - left + 1;
    const height = bottom - top + 1;
    if (width < 30 || height < 15 || width / height < (palette === "yellow" ? .75 : .52) || width / height > (palette === "red" ? 8 : 4)
        || pixels.length < width * height * .37 || pixels.length < w * h * .014) continue;
    components.push({ left, right, top, bottom, pixels });
  }
  components.sort((a, b) => b.pixels.length - a.pixels.length);
  const best = components[rank];
  if (!best) return null;

  const { left, right, pixels } = best;
  const top = Array(right - left + 1).fill(h);
  const bottom = Array(right - left + 1).fill(0);
  for (const point of pixels) {
    const x = point % w - left;
    const y = Math.floor(point / w);
    top[x] = Math.min(top[x], y);
    bottom[x] = Math.max(bottom[x], y);
  }
  const columns = top.map((y, x) => x).filter(x => x > top.length * .14 && x < top.length * .86 && bottom[x] - top[x] > 10);
  if (columns.length < 10) return null;
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const center = mean(columns);
  const variance = mean(columns.map(x => (x - center) ** 2));
  const fit = edge => {
    const middle = mean(columns.map(x => edge[x]));
    const slope = mean(columns.map(x => (x - center) * (edge[x] - middle))) / variance;
    return x => middle + slope * (x - center);
  };
  const topEdge = fit(top);
  const lower = fit(bottom);
  const height = lower(center) - topEdge(center);
  if (height < 12) return null;
  const upper = x => topEdge(x) - (palette === "warm" ? height * .22 : 0);
  if (rectify === "rotate") {
    const angle = shelfEdgeAngle(pixels, w, h, best.left, best.right);
    if (Math.abs(angle) < .05 || Math.abs(angle) > .75) return null;
    const rotated = document.createElement("canvas");
    const sin = Math.abs(Math.sin(angle));
    const cos = Math.cos(angle);
    const factor = Math.min(1, 1600 / Math.max(imageWidth, imageHeight));
    const width = imageWidth * factor;
    const height = imageHeight * factor;
    rotated.width = Math.ceil(width * cos + height * sin);
    rotated.height = Math.ceil(height * cos + width * sin);
    const context = rotated.getContext("2d");
    context.translate(rotated.width / 2, rotated.height / 2);
    context.rotate(-angle);
    context.drawImage(image, -width / 2, -height / 2, width, height);
    return shelfLabelRegion(rotated, false, palette);
  }
  if (rectify) {
    const sides = Array.from({ length: best.bottom - best.top + 1 }, () => [w, 0]);
    for (const point of pixels) {
      const x = point % w;
      const side = sides[Math.floor(point / w) - best.top];
      side[0] = Math.min(side[0], x);
      side[1] = Math.max(side[1], x);
    }
    const rows = sides.map((_, y) => y).filter(y => y > sides.length * .30 && y < sides.length * .70 && sides[y][1] - sides[y][0] > 15);
    if (rows.length >= 6) {
      const cy = mean(rows);
      const fitSide = side => {
        const mid = mean(rows.map(y => sides[y][side]));
        const slope = rows.reduce((sum, y) => sum + (y - cy) * (sides[y][side] - mid), 0)
          / rows.reduce((sum, y) => sum + (y - cy) ** 2, 0);
        return [mid - slope * (cy + best.top), slope];
      };
      const corner = (edge, [intercept, slope]) => {
        const edgeSlope = edge(1) - edge(0);
        const y = (edge(intercept - left)) / (1 - edgeSlope * slope);
        return [(intercept + slope * y) * imageWidth / w, y * imageHeight / h];
      };
      const a = fitSide(0);
      const b = fitSide(1);
      const floor = x => lower(x) + (rectify === "extended" ? height * .12 : 0);
      const quad = [corner(upper, a), corner(upper, b), corner(floor, b), corner(floor, a)];
      if (rectify === "extended") {
        for (const [l, r] of [[0, 1], [3, 2]]) {
          const dx = (quad[r][0] - quad[l][0]) * .035;
          const dy = (quad[r][1] - quad[l][1]) * .035;
          quad[l][0] -= dx; quad[l][1] -= dy;
          quad[r][0] += dx; quad[r][1] += dy;
        }
      }
      const corrected = warpShelfLabel(original?.image ?? image,
        original ? quad.map(original.unrotate) : quad, rectify === "smooth");
      if (corrected) return corrected;
    }
  }

  // Flatten the slanted top and bottom edges while retaining the source pixels.
  const crop = document.createElement("canvas");
  crop.width = Math.max(860, Math.round((right - left + 1) / scale));
  crop.height = Math.round(crop.width * height / (right - left + 1));
  const out = crop.getContext("2d");
  const sourceX = imageWidth / w;
  const sourceY = imageHeight / h;
  const strip = (right - left + 1) / crop.width;
  for (let x = 0; x < crop.width; x++) {
    const column = x * strip;
    const y = upper(column) - 2;
    const segmentHeight = lower(column) + 2 - y;
    if (segmentHeight > 0) {
      out.drawImage(image, (left + column) * sourceX, y * sourceY, strip * sourceX, segmentHeight * sourceY,
        x, 0, 1, crop.height);
    }
  }
  return crop;
}

function shelfEdgeAngle(pixels, width, height, left, right) {
  const filled = new Uint8Array(width * height);
  for (const p of pixels) filled[p] = 1;
  const edges = pixels.filter(p => {
    const x = p % width;
    return x >= left + (right - left) * .10 && x <= right - (right - left) * .10
      && (!filled[p - width] || !filled[p + width]);
  });
  let bestAngle = 0;
  let bestScore = 0;
  for (let degrees = -36; degrees <= 36; degrees++) {
    const angle = degrees * Math.PI / 180;
    const slope = Math.tan(angle);
    const bins = new Uint16Array(height + width * 2);
    for (const p of edges) {
      const y = Math.floor(p / width);
      bins[Math.round(y - slope * (p % width)) + width]++;
    }
    let strongest = 0;
    let second = 0;
    let position = 0;
    for (let i = 1; i + 1 < bins.length; i++) {
      const support = bins[i - 1] + bins[i] + bins[i + 1];
      if (support > strongest) {
        strongest = support;
        position = i;
      }
    }
    for (let i = 1; i + 1 < bins.length; i++) {
      if (Math.abs(i - position) < 12) continue;
      second = Math.max(second, bins[i - 1] + bins[i] + bins[i + 1]);
    }
    const score = strongest + second * .55;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = angle;
    }
  }
  return bestAngle;
}

function rotateForShelfRead(image, angle) {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const scale = Math.min(1, 1400 / Math.max(width, height));
  const span = width * scale, depth = height * scale;
  const rotated = document.createElement("canvas");
  rotated.width = Math.ceil(span * Math.cos(angle) + depth * Math.abs(Math.sin(angle)));
  rotated.height = Math.ceil(depth * Math.cos(angle) + span * Math.abs(Math.sin(angle)));
  const context = rotated.getContext("2d");
  context.translate(rotated.width / 2, rotated.height / 2);
  context.rotate(angle);
  context.drawImage(image, -span / 2, -depth / 2, span, depth);
  return {
    canvas: rotated, image,
    unrotate: ([x, y]) => {
      const dx = x - rotated.width / 2;
      const dy = y - rotated.height / 2;
      return [
        (dx * Math.cos(angle) + dy * Math.sin(angle)) / scale + width / 2,
        (-dx * Math.sin(angle) + dy * Math.cos(angle)) / scale + height / 2
      ];
    }
  };
}

function warpShelfLabel(image, [a, b, c, d], smooth = false) {
  const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const width = (distance(a, b) + distance(d, c)) / 2;
  const height = (distance(a, d) + distance(b, c)) / 2;
  if (!Number.isFinite(width + height) || width < 45 || height < 25 || width / height < .52 || width / height > 4) return null;
  const source = document.createElement("canvas");
  const imageWidth = image.naturalWidth || image.width;
  const imageHeight = image.naturalHeight || image.height;
  const scale = Math.min(1, 1600 / Math.max(imageWidth, imageHeight));
  source.width = Math.round(imageWidth * scale);
  source.height = Math.round(imageHeight * scale);
  const input = source.getContext("2d");
  input.drawImage(image, 0, 0, source.width, source.height);
  const { data } = input.getImageData(0, 0, source.width, source.height);
  const output = document.createElement("canvas");
  output.width = 900;
  output.height = Math.round(900 * height / width);
  const context = output.getContext("2d");
  const pixels = context.createImageData(output.width, output.height);
  for (let y = 0; y < output.height; y++) {
    const v = y / (output.height - 1);
    for (let x = 0; x < output.width; x++) {
      const u = x / (output.width - 1);
      const sample = (a, b, c, d) => ((a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + c * u) * v) * scale;
      const px = Math.max(0, Math.min(source.width - 1, sample(a[0], b[0], c[0], d[0])));
      const py = Math.max(0, Math.min(source.height - 1, sample(a[1], b[1], c[1], d[1])));
      const sx = smooth ? Math.floor(px) : Math.round(px);
      const sy = smooth ? Math.floor(py) : Math.round(py);
      const from = (sy * source.width + sx) * 4;
      const to = (y * output.width + x) * 4;
      if (smooth) {
        const dx = px - sx;
        const dy = py - sy;
        const nextX = sx + 1 < source.width ? 4 : 0;
        const nextY = sy + 1 < source.height ? source.width * 4 : 0;
        for (let channel = 0; channel < 3; channel++) {
          const i = from + channel;
          pixels.data[to + channel] = (data[i] * (1 - dx) + data[i + nextX] * dx) * (1 - dy)
            + (data[i + nextY] * (1 - dx) + data[i + nextY + nextX] * dx) * dy;
        }
      } else {
        pixels.data[to] = data[from];
        pixels.data[to + 1] = data[from + 1];
        pixels.data[to + 2] = data[from + 2];
      }
      pixels.data[to + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  return output;
}


function shelfRegion(canvas, left, top, right, bottom, threshold = 141) {
  const crop = document.createElement("canvas");
  const x = Math.round(left * canvas.width);
  const y = Math.round(top * canvas.height);
  const w = crop.width = Math.round(right * canvas.width) - x;
  const h = crop.height = Math.round(bottom * canvas.height) - y;
  const context = crop.getContext("2d");
  context.drawImage(canvas, x, y, w, h, 0, 0, w, h);
  if (!threshold) return crop;
  const pixels = context.getImageData(0, 0, w, h);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const shade = pixels.data[i + 1] >= threshold ? 255 : 0;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = shade;
  }
  context.putImageData(pixels, 0, 0);
  return crop;
}

function shelfPeriod(text) {
  const compact = text.normalize("NFKC").replace(/\s/g, "");
  const match = compact.match(/(?:^|[^\d])(\d{1,2})[/.-](\d{1,2})[~～−–—-](\d{1,2})[/.-](\d{1,2})(?!\d)/)
    ?? compact.match(/(?:^|[^\d])(\d{2})\/?(\d{2})[~～−–—-]?(\d{2})\/(\d{2})(?!\d)/);
  if (!match) return "";
  const [, fromMonth, fromDay, toMonth, toDay] = match;
  const valid = (month, day) => Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31;
  return valid(fromMonth, fromDay) && valid(toMonth, toDay) ? fromMonth + "/" + fromDay + " 至 " + toMonth + "/" + toDay : "";
}

function printedRetailPrices(text) {
  const compact = text.normalize("NFKC").replace(/[ \t]/g, "");
  const amounts = pattern => [...new Set([...compact.matchAll(pattern)].map(match => Number(match[1])))];
  const regular = amounts(/(?:原價|原售價|一般售價|一般價|平日價|定價)[:：]?\s*(?:NT\$|\$)?(\d+(?:\.\d{1,2})?)元/g);
  const offer = amounts(/(?<!會員)(?:特價|促銷價|活動價|優惠價)[:：]?\s*(?:NT\$|\$)?(\d+(?:\.\d{1,2})?)元/g);
  const promo = /限時特賣|限時特價|特價|促銷價|活動價|優惠價/.test(compact);
  const complex = /會員|福利卡|任[選兩二\d]|買.{0,8}送|第[二三2-9]件|滿.{0,6}折|即期|效期|到期/.test(compact);
  return { compact, regular, offer, promo, complex };
}

function hasShelfExpiry(text) {
  const compact = text.normalize("NFKC").replace(/\s/g, "");
  return /效期\d{1,2}[/.-]\d{1,2}(?:前|以前)|即期品/.test(compact)
    || (/促銷/.test(compact) && /效[惠其欺]\d{1,2}[/.-]\d{1,2}前/.test(compact));
}

function redShelfPanel(image) {
  const scale = Math.min(1, 420 / Math.max(image.naturalWidth, image.naturalHeight));
  const sample = document.createElement("canvas");
  const width = sample.width = Math.round(image.naturalWidth * scale);
  const height = sample.height = Math.round(image.naturalHeight * scale);
  const context = sample.getContext("2d");
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const red = new Uint8Array(width * height);
  for (let i = 0; i < red.length; i++) {
    const [r, g, b] = data.subarray(i * 4, i * 4 + 3);
    red[i] = r >= 88 && r - g > 25 && r - b > 23;
  }
  let best;
  for (let i = 0; i < red.length; i++) {
    if (!red[i]) continue;
    const points = [i];
    red[i] = 0;
    let left = width, right = 0, top = height, bottom = 0;
    for (const p of points) {
      const x = p % width, y = Math.floor(p / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const n of [x ? p - 1 : -1, x + 1 < width ? p + 1 : -1, p - width, p + width]) {
        if (red[n]) { red[n] = 0; points.push(n); }
      }
    }
    const w = right - left + 1, h = bottom - top + 1;
    if (w < width * .27 || w / h < 2.6 || w / h > 17 || bottom > height * .48
        || points.length < w * h * .34) continue;
    if (!best || points.length > best.points.length) best = { top, left, right, bottom, points };
  }
  if (!best) return null;
  const { top, left, right, bottom, points } = best;
  const span = right - left + 1;
  const slope = Math.tan(shelfEdgeAngle(points, width, height, left, right));
  const shift = span * slope;
  if (Math.abs(shift) > span * .27) return null;
  const y = Math.max(0, top + Math.max(0, -shift) - span * .025);
  const origin = Math.max(0, left - span * .095);
  const panelWidth = Math.min(width - origin, span * 1.18);
  const available = Math.min(height - y - Math.max(0, shift), (bottom - top + Math.abs(shift)) + span * .70);
  if (available < span * .40) return null;
  const panel = document.createElement("canvas");
  panel.width = 850;
  panel.height = Math.round(panel.width * available / panelWidth);
  const out = panel.getContext("2d");
  const factor = panel.width / panelWidth;
  out.fillStyle = "white";
  out.fillRect(0, 0, panel.width, panel.height);
  out.setTransform(scale * factor, -slope * scale * factor, 0, scale * factor,
    -origin * factor, (slope * origin - y) * factor);
  out.drawImage(image, 0, 0);
  return { panel, bannerHeight: Math.min(.25, (bottom - top - Math.abs(shift) + span * .04) / available) };
}

function panelInk(source, type) {
  const canvas = document.createElement("canvas");
  const scale = type === "contrast" || type === "padded" ? 2 : 1;
  const padding = scale === 2 ? 25 : 18;
  canvas.width = source.width * scale + padding * 2;
  canvas.height = source.height * scale + padding * 2;
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, padding, padding, source.width * scale, source.height * scale);
  if (type === "padded") return canvas;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const [r, g, b] = pixels.data.subarray(i, i + 3);
    const inside = i / 4 % canvas.width >= padding && i / 4 % canvas.width < canvas.width - padding
      && Math.floor(i / 4 / canvas.width) >= padding && Math.floor(i / 4 / canvas.width) < canvas.height - padding;
    const value = type === "contrast" ? (g - 72) * 2.8 : inside && (type === "letters" ? g > 143 && r > 166
      : r - Math.min(g, b) > 22 && g < 210) ? 0 : 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

async function recoverGiftTotal(worker, tesseract, panel, texts, stillCurrent) {
  // A damaged leading digit can be recovered from the rounded-down average
  // and the surviving last digit in a two-bag total printed in whole dollars.
  const endings = new Set(texts.flatMap(text => [...text.matchAll(
    /買[二兩2][件包袋組盒瓶][a-zA-Z?](\d)元/g
  )].map(match => Number(match[1]))));
  if (endings.size !== 1) return null;
  const averages = [];
  for (const contrast of [false, true]) {
    if (!stillCurrent()) return null;
    const region = shelfRegion(panel, .58, .68, .83, .92, 0);
    await worker.setParameters({
      tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD
    });
    const { data } = await worker.recognize(panelInk(region, contrast ? "contrast" : "padded"));
    if (data.confidence >= 80 && /^[1-9]\d{1,3}$/.test(data.text.trim())) {
      averages.push(Number(data.text.trim()));
    }
  }
  if (averages.length !== 2 || averages[0] !== averages[1]) return null;
  const [ending] = endings;
  return [averages[0] * 2, averages[0] * 2 + 1].find(total => total % 10 === ending) ?? null;
}

async function recognizeMultiPricePanel(worker, tesseract, image, firstPass, stillCurrent) {
  const layout = redShelfPanel(image);
  if (!layout || !stillCurrent()) return null;
  const { panel, bannerHeight } = layout;
  const read = async (bounds, mode, contrast) => {
    if (!stillCurrent()) return "";
    await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: mode });
    const region = shelfRegion(panel, ...bounds, 0);
    const { data } = await worker.recognize(contrast ? panelInk(region, contrast) : region);
    return data.text.normalize("NFKC").replace(/[ \t]/g, "");
  };
  const block = tesseract.PSM.SPARSE_TEXT;
  const texts = [firstPass.data.text.normalize("NFKC").replace(/[ \t]/g, "")];
  for (const bounds of [[0, .39, .59, .98], [0, .52, .58, .997], [0, .56, .56, .97]]) {
    texts.push(await read(bounds, block));
    texts.push(await read(bounds, block, "ink"));
  }
  for (const top of [.48, .54, .60, .66, .72, .76]) {
    texts.push(await read([.015, top, .455, Math.min(.93, top + .12)], tesseract.PSM.SINGLE_LINE));
  }
  for (const top of [.465, .495]) {
    texts.push(await read([.04, top, .40, top + .20], block, "contrast"));
  }
  if (image.naturalWidth >= 850) {
    texts.push(await read([0, .55, .48, .77], tesseract.PSM.SINGLE_BLOCK));
    texts.push(await read([0, .40, .55, .99], block, "contrast"));
  }
  const getAmounts = pattern => [...new Set(texts.flatMap(text =>
    [...text.matchAll(pattern)].map(match => Number(match[1]))
  ))].filter(value => value > 0);
  const regulars = getAmounts(/單[件包袋組盒瓶杯](?:售價|價)?[:：]?(\d{2,5}(?:\.\d{1,2})?)元/g);
  const totals = getAmounts(/(?:買|任選?)[二兩2][件包袋組盒瓶杯](?:合計|共)?[:：]?(\d{2,5}(?:\.\d{1,2})?)元/g);
  if (regulars.length === 1 && totals.length === 1) {
    const [regular] = regulars;
    const [offer] = totals;
    if (offer >= regular * 2) {
      const difference = Math.round((offer - regular * 2) * 100) / 100;
      return { priceComparison: true, issues: [`牌面單買每件 ${regular} 元，單買兩件共 ${regular * 2} 元。`
        + (difference > 0 ? `組合價 ${offer} 元，比單買兩件貴 ${difference} 元。` : `組合價 ${offer} 元，與單買兩件同價。`)] };
    }
    const mix = texts.some(text => /任選?[二兩2][件包袋組盒瓶杯]/.test(text));
    // Two eligible units for the price of one is equivalent to buy one, get one.
    const gift = mix && offer === regular;
    return {
      ...Pricing.parse(""), kind: gift ? "gift" : mix ? "mix" : "bundle",
      regular, offer, group: gift ? 1 : 2, free: gift ? 1 : "", mixGift: gift,
      visualPriceMatch: true, issues: [], listedBase: true
    };
  }
  const banner = await read([.02, .022, .98, Math.max(.09, bannerHeight)], tesseract.PSM.SINGLE_LINE, "letters")
    + "\n" + await read([.02, .022, .98, Math.max(.09, bannerHeight)], tesseract.PSM.SINGLE_LINE)
    + "\n" + await read([.26, .035, .73, Math.min(.26, bannerHeight + .035)], tesseract.PSM.SINGLE_LINE)
    + "\n" + await read([.26, .035, .73, Math.min(.26, bannerHeight + .035)], tesseract.PSM.SINGLE_LINE, "letters");
  const gift = /買[1一Ilj][\]｜|]?送[1一Ilj』\]]|BUY1GET1FREE/i.test(banner);
  const giftTotal = gift && !regulars.length && totals.length <= 1
    ? totals[0] ?? await recoverGiftTotal(worker, tesseract, panel, texts, stillCurrent)
    : null;
  if (giftTotal) {
    return {
      ...Pricing.parse(""), kind: "gift", regular: giftTotal, group: 1, free: 1,
      originalMissing: true, visualPriceMatch: true, issues: []
    };
  }
  if (gift) {
    return { issues: ["讀到買一送一，組合總價的字樣不清楚，請核對兩件合計金額。"] };
  }
  if (/買多.{0,2}多|平均一件|買[二兩2][件包袋組盒瓶]/.test([banner, ...texts].join("\n"))) {
    return { issues: ["牌面的大字是優惠平均價，單買價或組合總價仍需核對。"] };
  }
  return null;
}

async function recognizePostedPrice(worker, tesseract, image, firstPass, stillCurrent) {
  const { canvas, data } = firstPass;
  const contexts = [data.text];
  const giftTerms = text => text.match(/買([1-9])(?:件|瓶|包|盒)?送([1-9])|BUY([1-9])GET([1-9])FREE/i);
  const dense = text => text.normalize("NFKC").replace(/\s/g, "");
  const candidates = [shelfLabelRegion(image, true, "warm"), shelfLabelRegion(image), shelfLabelRegion(image, "rotate", "warm")].filter(Boolean);
  for (const label of candidates) {
    if (!stillCurrent()) return null;
    await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT });
    const { data: reading } = await worker.recognize(label);
    contexts.push(reading.text);
    if (/促銷價|特價/.test(dense(reading.text)) || giftTerms(dense(reading.text))) break;
  }
  let all = contexts.map(dense).join("\n");
  const gift = giftTerms(all);
  if (/原價|一般價|非會員|限會員|會員價|效期|即期|第[二2]件|折抵/.test(all) || !stillCurrent()) return null;
  const numeric = (data.tsv ?? "").split(/\r?\n/).map(line => line.split("\t")).flatMap(row => {
    const match = row[11]?.normalize("NFKC").match(/^(\d{2,5}(?:\.\d{1,2})?)(?:元)?$/);
    if (row[0] !== "5" || !match || +row[9] < canvas.height * .047
        || +row[9] > canvas.height * .40 || +row[10] < 45) return [];
    return [{ value: Number(match[1]), x: +row[6], y: +row[7], w: +row[8], h: +row[9] }];
  }).sort((a, b) => b.h - a.h);
  const price = numeric[0];
  if (!price || numeric.some(other => other.value !== price.value && other.h > price.h * .70)) return null;
  if (!gift && !/促銷價|特價|活動價/.test(all)) {
    const heading = await rereadSaleBanner(worker, tesseract, image, canvas, price, stillCurrent);
    all += "\n" + dense(heading);
    if (!/促銷價|特價|活動價/.test(all)) return null;
  }
  await worker.setParameters({ tessedit_char_whitelist: "0123456789.", tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD });
  const bounds = [
    Math.max(0, price.x - price.h * .10) / canvas.width,
    Math.max(0, price.y - price.h * .13) / canvas.height,
    Math.min(canvas.width, price.x + price.w + price.h * .15) / canvas.width,
    Math.min(canvas.height, price.y + price.h * 1.12) / canvas.height
  ];
  let confirmed = false;
  for (const threshold of [135, 158]) {
    if (!stillCurrent()) return null;
    const { data: check } = await worker.recognize(shelfRegion(canvas, ...bounds, threshold));
    const read = check.text.trim();
    if (/^\d{2,5}(?:\.\d{1,2})?$/.test(read) && Number(read) === price.value && check.confidence >= 65) confirmed = true;
  }
  if (!confirmed) return null;
  const source = Pricing.parse(contexts.at(-1));
  if (/限購/.test(all) && !source.limit) return null;
  const group = gift ? Number(gift[1] ?? gift[3]) : "";
  const free = gift ? Number(gift[2] ?? gift[4]) : "";
  return {
    ...Pricing.parse(""), kind: gift ? "gift" : "sale", regular: price.value,
    offer: gift ? "" : price.value, group, free, limit: source.limit, originalMissing: true,
    visualPriceMatch: true, issues: []
  };
}

async function rereadSaleBanner(worker, tesseract, image, canvas, price, stillCurrent) {
  const x = Math.max(0, price.x - price.w * 1.25);
  const y = Math.max(0, price.y - price.h * 2.3);
  const right = Math.min(canvas.width, price.x + price.w * 1.4);
  const bottom = price.y - price.h * .30;
  if (bottom - y < 18 || !stillCurrent()) return "";
  const region = document.createElement("canvas");
  region.width = Math.round(right - x);
  region.height = Math.round(bottom - y);
  const sx = image.naturalWidth / canvas.width;
  const sy = image.naturalHeight / canvas.height;
  region.getContext("2d").drawImage(image, x * sx, y * sy, region.width * sx, region.height * sy,
    0, 0, region.width, region.height);
  const red = shelfLabelRegion(region, false, "red");
  if (!red || !stillCurrent()) return "";
  const context = red.getContext("2d");
  const pixels = context.getImageData(0, 0, red.width, red.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const glyph = pixels.data[i + 1] > 153 && pixels.data[i] > 170;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = glyph ? 0 : 255;
  }
  context.putImageData(pixels, 0, 0);
  await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
  const { data } = await worker.recognize(red);
  return data.text;
}

async function readRetailLabel(worker, tesseract, label, stillCurrent, anchoredRegular) {
  if (!stillCurrent()) return null;
  await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK });
  const { data } = await worker.recognize(label);
  const prices = printedRetailPrices(data.text);
  if (hasShelfExpiry(prices.compact)) {
    return { issues: ["這張價牌有依商品效期適用的價格，請核對手上商品的有效日期。"] };
  }
  if (!prices.regular.length && anchoredRegular) prices.regular.push(anchoredRegular);
  if (!prices.promo || prices.complex || prices.regular.length !== 1 || prices.offer.length > 1
      || (anchoredRegular && anchoredRegular !== prices.regular[0])) return null;
  const source = Pricing.parse(data.text);
  if (/限購/.test(prices.compact) && !source.limit) return null;
  let sale = prices.offer[0];
  if (!sale && stillCurrent()) {
    const bounds = dominantPriceBounds(label);
    if (!bounds) return null;
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD, tessedit_char_whitelist: "0123456789." });
    const readings = [];
    for (const threshold of [128, 160]) {
      if (!stillCurrent()) return null;
      const { data: digits } = await worker.recognize(shelfRegion(label, ...bounds, threshold));
      const text = digits.text.trim();
      if (/^\d{1,6}(?:\.\d{1,2})?$/.test(text) && digits.confidence >= 65) readings.push(Number(text));
    }
    if (readings.length !== 2 || readings[0] !== readings[1]) return null;
    sale = readings[0];
  }
  const [regular] = prices.regular;
  if (!sale || sale >= regular) return null;
  const period = shelfPeriod(prices.compact);
  return {
    ...Pricing.parse(""), regular, offer: sale, size: source.size, unit: source.unit, limit: source.limit,
    kind: period || /限時|活動期間/.test(prices.compact) ? "timed" : "sale",
    period, issues: [], visualPriceMatch: true
  };
}

// Find the large, aligned digits on the label without using fixed text coordinates.
function dominantPriceBounds(label, maxGap = .42) {
  const binary = shelfRegion(label, 0, 0, 1, 1, 139);
  const { width, height } = binary;
  const { data } = binary.getContext("2d").getImageData(0, 0, width, height);
  const seen = new Uint8Array(width * height);
  const digits = [];
  for (let p = 0; p < seen.length; p++) {
    if (seen[p] || data[p * 4]) continue;
    const points = [p];
    seen[p] = 1;
    let left = width, right = 0, top = height, bottom = 0;
    for (const point of points) {
      const x = point % width;
      const y = Math.floor(point / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (const next of [x > 0 ? point - 1 : -1, x + 1 < width ? point + 1 : -1, point - width, point + width]) {
        if (next >= 0 && next < seen.length && !seen[next] && !data[next * 4]) {
          seen[next] = 1;
          points.push(next);
        }
      }
    }
    const h = bottom - top + 1;
    const w = right - left + 1;
    if (h >= height * .14 && h <= height * .58 && w >= h * .14 && w <= h * .95
        && points.length >= h * w * .16 && left > width * .025 && right < width * .975) {
      digits.push({ left, right, top, bottom, h });
    }
  }
  digits.sort((a, b) => b.h - a.h);
  for (const seed of digits) {
    const aligned = digits.filter(d => Math.abs(d.top - seed.top) < seed.h * .18
      && Math.abs(d.bottom - seed.bottom) < seed.h * .18).sort((a, b) => a.left - b.left);
    const groups = [];
    for (const digit of aligned) {
      const last = groups.at(-1);
      if (last && digit.left - last.at(-1).right < seed.h * maxGap) last.push(digit);
      else groups.push([digit]);
    }
    const group = groups.find(row => row.includes(seed) && row.length >= 2 && row.length <= 6);
    if (group) return [
      Math.max(0, group[0].left - seed.h * .12) / width,
      Math.max(0, Math.min(...group.map(d => d.top)) - seed.h * .10) / height,
      Math.min(width, group.at(-1).right + seed.h * .12) / width,
      Math.min(height, Math.max(...group.map(d => d.bottom)) + seed.h * .10) / height
    ];
  }
  return null;
}

async function matchShelfLayout(worker, tesseract, label, stillCurrent) {
  const bounds = dominantPriceBounds(label);
  if (!bounds || !stillCurrent()) return null;
  await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT });
  const { data } = await worker.recognize(label, {}, { text: true, tsv: true });
  const compact = data.text.normalize("NFKC").replace(/[ \t]/g, "");
  let evidence = compact;
  if (!/特價|促銷|優惠價/.test(evidence) && bounds[1] > .20 && stillCurrent()) {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK });
    const { data: heading } = await worker.recognize(shelfRegion(label, .03, .02, .95, bounds[1] - .025, 145));
    evidence += "\n" + heading.text.normalize("NFKC").replace(/[ \t]/g, "");
  }
  const period = shelfPeriod(evidence);
  if (!(/特價|促銷|優惠價/.test(evidence) || period)
      || /會員|第[二三2-9]件|買.{0,8}送|任選|限購|滿.{0,6}折/.test(evidence)) return null;
  const tokens = (data.tsv ?? "").split(/\r?\n/).map(line => line.split("\t")).filter(row => row[0] === "5");
  const reference = new Set();
  let comparisonBounds;
  for (const [i, row] of tokens.entries()) {
    const value = row[11]?.normalize("NFKC") ?? "";
    const next = tokens[i + 1];
    const amount = value.match(/^(\d{2,6}(?:\.\d{1,2})?)(元)?$/);
    if (!amount || +row[10] < 70) continue;
    const sameLine = next && row.slice(1, 5).join() === next.slice(1, 5).join();
    if (!amount[2] && !(sameLine && next[11]?.startsWith("元"))) continue;
    if (tokens.slice(i, i + 4).some(token => row.slice(1, 5).join() === token.slice(1, 5).join() && /[/／]/.test(token[11]))) continue;
    const x = +row[6] / label.width;
    const y = +row[7] / label.height;
    const belowOrBeside = y >= bounds[3] - .06 || x >= bounds[2] - .02;
    if (belowOrBeside && x > .44 && y < .91 && +row[9] < (bounds[3] - bounds[1]) * label.height * .65) {
      if (hasPriceStrike(label, row)) return null;
      reference.add(Number(amount[1]));
      if (!amount[2] && sameLine) {
        const digitHeight = +row[9];
        comparisonBounds = [
          Math.max(.37, (+row[6] - digitHeight * .85) / label.width),
          Math.max(0, (+row[7] - digitHeight * .30) / label.height),
          Math.min(.98, +next[6] / label.width),
          Math.min(.98, (+row[7] + digitHeight * 1.28) / label.height)
        ];
      }
    }
  }
  if (!reference.size && bounds[3] < .83 && stillCurrent()) {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT });
    const readings = [];
    for (const threshold of [145, 0]) {
      if (!stillCurrent()) return null;
      const { data: footer } = await worker.recognize(shelfRegion(label, .40, bounds[3] - .025, .98, .96, threshold));
      const prices = [...footer.text.normalize("NFKC").replace(/[ \t]/g, "").matchAll(/(?<![\d./])(\d{2,6}(?:\.\d{1,2})?)元(?![/／])/g)];
      if (prices.length === 1) readings.push(Number(prices[0][1]));
    }
    if (readings.length && new Set(readings).size === 1) reference.add(readings[0]);
  }
  if (reference.size !== 1 || !stillCurrent()) return null;
  let [regular] = reference;
  await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD, tessedit_char_whitelist: "0123456789." });
  const readings = [];
  for (const threshold of [128, 153]) {
    if (!stillCurrent()) return null;
    const { data: price } = await worker.recognize(shelfRegion(label, ...bounds, threshold));
    const printed = price.text.trim();
    if (/^\d{2,6}(?:\.\d{1,2})?$/.test(printed) && price.confidence >= 65) readings.push(Number(printed));
  }
  if (readings.length !== 2 || readings[0] !== readings[1] || readings[0] <= 0) return null;
  if (readings[0] >= regular && comparisonBounds && comparisonBounds[2] > comparisonBounds[0]) {
    const recovered = new Set();
    for (const threshold of [135, 155]) {
      if (!stillCurrent()) return null;
      const { data: price } = await worker.recognize(shelfRegion(label, ...comparisonBounds, threshold));
      const printed = price.text.trim();
      if (/^\d{2,6}(?:\.\d{1,2})?$/.test(printed) && price.confidence >= 72 && printed.endsWith(String(regular))) {
        recovered.add(Number(printed));
      } else return null;
    }
    if (recovered.size === 1) [regular] = recovered;
  }
  if (readings[0] >= regular) return null;
  return {
    ...Pricing.parse(""), regular, offer: readings[0], period,
    kind: period || /限時|特價期間|促銷期間/.test(evidence) ? "timed" : "sale",
    issues: [], visualPriceMatch: true
  };
}

async function matchUnitPricedShelfCard(worker, tesseract, image, firstText, stillCurrent) {
  if (image.naturalWidth < 850 || !stillCurrent()) return null;
  const card = document.createElement("canvas");
  card.width = 950;
  card.height = Math.round(card.width * image.naturalHeight / image.naturalWidth);
  card.getContext("2d").drawImage(image, 0, 0, card.width, card.height);
  const read = async (region, mode) => {
    await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: mode });
    const { data } = await worker.recognize(shelfRegion(card, ...region, 0));
    return data.text.normalize("NFKC").replace(/[^\S\n]/g, "");
  };
  const detail = await read([.12, .44, .49, .63], tesseract.PSM.SPARSE_TEXT);
  const unit = detail.match(/(\d+(?:\.\d{1,2})?)元\/100(g|ml|公克|毫升|張)/i);
  if (!unit) return null;
  const pack = detail.match(/^(\d+(?:\.\d+)?)\s*(g|ml|公克|毫升|張)(?:[*x×](\d+))?/im);
  if (!pack || pack[2].toLowerCase() !== unit[2].toLowerCase()) return null;
  const derived = Math.round(Number(unit[1]) * Number(pack[1]) * Number(pack[3] ?? 1) / 100);
  if (derived < 1 || !stillCurrent()) return null;
  const heading = await read([.53, .12, .83, .30], tesseract.PSM.SPARSE_TEXT);
  const evidence = firstText.normalize("NFKC").replace(/\s/g, "") + heading;
  if (/會員|平均[一每]件|平均每件|買多|任[選二兩2]|買.{0,4}送|原價|限購|效期|即期/.test(evidence)) return null;

  await worker.setParameters({
    tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD
  });
  const regions = [[.446, .49, .83, .817], [.45, .53, .78, .75],
    [.46, .53, .777, .715], [.525, .55, .78, .76]];
  for (const region of regions) {
    const priceArea = shelfRegion(card, ...region, 0);
    const digits = dominantPriceBounds(priceArea, .64);
    for (const bounds of digits ? [digits, [0, 0, 1, 1]] : [[0, 0, 1, 1]]) {
      if (!stillCurrent()) return null;
      const { data } = await worker.recognize(panelInk(shelfRegion(priceArea, ...bounds, 0), "padded"));
      if (data.confidence < 75 || data.text.trim() !== String(derived)) continue;
      const promo = /促銷|特價|優惠價/.test(evidence);
      return {
        ...Pricing.parse(""), kind: promo ? "sale" : "none",
        regular: derived, offer: promo ? derived : "",
        visualPriceMatch: true, issues: [], originalMissing: promo, listedBase: !promo
      };
    }
  }
  return null;
}

async function recognizeShelfPrices(worker, tesseract, image, stillCurrent, firstPass) {
  const multi = await recognizeMultiPricePanel(worker, tesseract, image, firstPass, stillCurrent);
  if (multi || !stillCurrent()) return multi;
  const { canvas, data } = firstPass;
  const firstPrices = printedRetailPrices(data.text);
  const anchor = productLineBounds(data.tsv, data.text.split(/\r?\n/).find(line => /原\s*(?:售\s*)?價\s*[:：]?\s*\d/.test(line)));
  if (anchor && stillCurrent()) {
    const [left, top, right, bottom] = anchor;
    const lineHeight = bottom - top;
    const width = canvas.width;
    const height = canvas.height;
    const x = Math.max(0, left - lineHeight * 1.8);
    const y = Math.max(0, top - lineHeight * 5);
    const rightEdge = Math.min(width, right + lineHeight * 7.5);
    const bottomEdge = Math.min(height, bottom + lineHeight * 7.8);
    const anchoredRegular = firstPrices.regular.length === 1 ? firstPrices.regular[0] : undefined;
    const monochrome = shelfRegion(canvas, x / width, y / height, rightEdge / width, bottomEdge / height, 0);
    const direct = await readRetailLabel(worker, tesseract, monochrome, stillCurrent, anchoredRegular);
    if (direct) return direct;
    const nearPrice = document.createElement("canvas");
    nearPrice.width = Math.ceil(rightEdge - x);
    nearPrice.height = Math.ceil(bottomEdge - y);
    const xScale = image.naturalWidth / width;
    const yScale = image.naturalHeight / height;
    nearPrice.getContext("2d").drawImage(image, x * xScale, y * yScale,
      nearPrice.width * xScale, nearPrice.height * yScale, 0, 0, nearPrice.width, nearPrice.height);
    const matched = await readRetailLabel(worker, tesseract, nearPrice, stillCurrent, anchoredRegular);
    if (matched) return matched;
    const isolated = shelfLabelRegion(nearPrice, true, "pale");
    if (isolated) {
      const matched = await readRetailLabel(worker, tesseract, isolated, stillCurrent, anchoredRegular);
      if (matched) return matched;
    }
  }
  const candidates = [
    shelfLabelRegion(image),
    shelfLabelRegion(image, true),
    shelfLabelRegion(image, "rotate")
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (!stillCurrent()) return null;
    const matched = await matchShelfLayout(worker, tesseract, candidate, stillCurrent);
    if (matched) return matched;
  }
  for (const candidate of candidates) {
    if (!stillCurrent()) return null;
    const matched = await matchShelfPrintTemplate(worker, tesseract, candidate, stillCurrent);
    if (matched) return matched;
  }
  const posted = await recognizePostedPrice(worker, tesseract, image, firstPass, stillCurrent);
  if (posted?.kind === "gift") return posted;
  let review = null;
  let singlePrice = posted;
  let tryFineDeskew = false;
  for (const [palette, format] of [
    ["muted", true], ["warm", true], ["muted", "rotate"], ["warm", "rotate"],
    ["muted", "smooth"], ["warm", "smooth"], ["muted", "extended"], ["warm", "extended"]
  ]) {
    if (!stillCurrent()) return null;
    const region = shelfLabelRegion(image, format, palette);
    if (!region) continue;
    const match = await matchIsolatedShelfAmounts(worker, tesseract, region, stillCurrent);
    if (match?.reviewOnly) {
      review ??= match;
      tryFineDeskew ||= region.width / region.height > 2.4;
    }
    else if (match?.issues.length) return match;
    else if (match && (!posted || match.offer === posted.offer)) {
      if (!match.originalMissing || match.crossedPrice) return match;
      singlePrice ??= match;
      tryFineDeskew ||= region.width / region.height > 2.4;
      if (!tryFineDeskew && !posted) return match;
    }
  }
  if (tryFineDeskew && image.naturalWidth < 1050) {
    for (const degrees of [3, -3, 6, -6]) {
      if (!stillCurrent()) return null;
      const tilted = rotateForShelfRead(image, degrees * Math.PI / 180);
      const region = shelfLabelRegion(tilted.canvas, "smooth", "warm", 0, tilted);
      if (!region || region.width / region.height < 2.4) continue;
      const match = await matchIsolatedShelfAmounts(worker, tesseract, region, stillCurrent);
      if (match && !match.originalMissing && !match.issues.length
          && (!singlePrice || singlePrice.offer === match.offer)) return match;
    }
  }
  if (singlePrice) return singlePrice;
  for (const palette of ["neutral", "pale"]) {
    for (const rectify of [true, "rotate"]) {
      if (!stillCurrent()) return null;
      const candidate = shelfLabelRegion(image, rectify, palette);
      if (!candidate) continue;
      const matched = await readRetailLabel(worker, tesseract, candidate, stillCurrent);
      if (matched) return matched;
      const spatial = await matchShelfLayout(worker, tesseract, candidate, stillCurrent);
      if (spatial) return spatial;
    }
  }
  if (stillCurrent()) {
    const source = document.createElement("canvas");
    const scale = Math.min(2, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    source.width = Math.round(image.naturalWidth * scale);
    source.height = Math.round(image.naturalHeight * scale);
    source.getContext("2d").drawImage(image, 0, 0, source.width, source.height);
    const matched = await readRetailLabel(worker, tesseract, source, stillCurrent);
    if (matched) return matched;
  }
  return await matchUnitPricedShelfCard(worker, tesseract, image, data.text, stillCurrent) ?? review;
}

function hasPriceStrike(label, row) {
  const x = Math.max(0, +row[6]);
  const y = Math.max(0, +row[7]);
  const width = Math.min(label.width - x, Math.floor(+row[8] * .90));
  const height = Math.min(label.height - y, +row[9]);
  if (width < 24 || height < 15) return false;
  const { data } = label.getContext("2d").getImageData(x, y, width, height);
  const levels = [];
  for (let i = 1; i < data.length; i += 4) levels.push(data[i]);
  levels.sort((a, b) => a - b);
  const ink = levels[Math.floor(levels.length * .15)];
  const paper = levels[Math.floor(levels.length * .85)];
  if (paper - ink < 25) return false;
  const threshold = ink + (paper - ink) * .52;
  const support = (row, slope) => {
    let hits = 0, run = 0, maxGap = 0;
    for (let col = 0; col < width; col++) {
      const y = Math.round(row + slope * (col - width / 2));
      if (data[(y * width + col) * 4 + 1] <= threshold) {
        hits++;
        run = 0;
      } else {
        maxGap = Math.max(maxGap, ++run);
      }
    }
    return { fraction: hits / width, gap: maxGap / width };
  };
  const offset = Math.max(4, Math.round(height * .11));
  for (let y = Math.round(height * .34); y < height * .67; y++) {
    for (const slope of [-.035, 0, .035]) {
      const row = support(y, slope);
      const adjacent = Math.max(support(y - offset, slope).fraction, support(y + offset, slope).fraction);
      if (row.fraction >= .86 && row.gap <= .09 && row.fraction - adjacent >= .18) return true;
    }
  }
  return false;
}

let digitShapes;

function normalizeDigit(canvas, threshold, lightInk) {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  let left = width, top = height, right = -1, bottom = -1;
  const mask = document.createElement("canvas");
  mask.width = width;
  mask.height = height;
  const context = mask.getContext("2d");
  const pixels = context.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const value = data[i * 4 + 1];
    if (lightInk ? value < threshold : value >= threshold) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    pixels.data[i * 4 + 3] = 255;
  }
  if (right - left < 3 || bottom - top < 7) return null;
  context.putImageData(pixels, 0, 0);
  const normalized = document.createElement("canvas");
  normalized.width = 18;
  normalized.height = 24;
  const out = normalized.getContext("2d");
  out.imageSmoothingQuality = "high";
  out.drawImage(mask, left, top, right - left + 1, bottom - top + 1, 0, 0, 18, 24);
  const result = out.getImageData(0, 0, 18, 24).data;
  return Array.from({ length: 432 }, (_, i) => result[i * 4 + 3]);
}

function closestDigit(canvas, threshold) {
  const pixels = normalizeDigit(canvas, threshold, false);
  if (!pixels) return null;
  digitShapes ??= Array.from({ length: 10 }, (_, digit) =>
    ["Arial", "Tahoma", "Calibri", "Segoe UI", "Consolas"].flatMap(family =>
      [400, 700].flatMap(weight => {
        const sample = document.createElement("canvas");
        sample.width = 100;
        sample.height = 100;
        const context = sample.getContext("2d");
        context.fillStyle = "#fff";
        context.font = weight + " 72px " + family;
        context.fillText(String(digit), 10, 80);
        const shape = normalizeDigit(sample, 128, true);
        return shape ? [shape] : [];
      })));
  const ranked = digitShapes.map((shapes, digit) => {
    const score = Math.min(...shapes.map(shape =>
      shape.reduce((sum, value, i) => sum + Math.abs(value - pixels[i]), 0) / pixels.length / 255));
    return { digit, score };
  }).sort((a, b) => a.score - b.score);
  return ranked[0].score < .37 && ranked[1].score - ranked[0].score >= .045 ? ranked[0].digit : null;
}

function tinyReferenceInRegion(label, region, thresholds) {
  const crop = shelfRegion(label, ...region, 0);
  const { width, height } = crop;
  if (width < 20 || height < 16) return null;
  const { data } = crop.getContext("2d").getImageData(0, 0, width, height);
  const votes = [[], []];
  let paired = false;
  for (const threshold of thresholds) {
    const parts = [];
    for (let x = 0; x < width; x++) {
      let ink = 0;
      for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 1] < threshold) ink++;
      if (ink < height * .15) continue;
      const last = parts.at(-1);
      if (last && x - last[1] <= 2) last[1] = x;
      else parts.push([x, x]);
    }
    const letters = parts.filter(([left, right]) => right - left >= height * .17);
    if (letters.length < 3) continue;
    const glyphs = letters.slice(0, 2).map(([left, right]) =>
      shelfRegion(crop, Math.max(0, left - 2) / width, 0, Math.min(width, right + 3) / width, 1, 0));
    const digits = glyphs.map(glyph => closestDigit(glyph, threshold));
    digits.forEach((digit, i) => {
      if (digit !== null) votes[i].push(digit);
    });
    paired ||= digits.every(digit => digit !== null);
  }
  if (!paired || votes.some(readings => readings.length < 2 || new Set(readings).size !== 1)) return null;
  if (votes[0][0] === 0) return null;
  return votes[0][0] * 10 + votes[1][0];
}

function readTinyShelfReference(label, mainBounds) {
  const edge = Math.max(.68, mainBounds[2] - .04);
  const baseline = mainBounds[3];
  const regions = [
    [edge, Math.max(.53, baseline - .16), .998, Math.min(.998, baseline + .065)],
    [Math.max(.80, edge), Math.max(.58, baseline - .10), .998, Math.min(.998, baseline + .11)],
    [Math.max(.85, edge), Math.max(.65, baseline - .04), .998, .998]
  ];
  const amounts = new Set();
  for (const region of regions) {
    if (region[3] - region[1] < .05) continue;
    const sample = shelfRegion(label, ...region, 0);
    const { data } = sample.getContext("2d").getImageData(0, 0, sample.width, sample.height);
    const levels = [];
    for (let i = 1; i < data.length; i += 16) levels.push(data[i]);
    levels.sort((a, b) => a - b);
    const ink = levels[Math.floor(levels.length * .14)];
    const paper = levels[Math.floor(levels.length * .80)];
    if (paper - ink < 23) continue;
    const range = [.22, .34, .46].map(fraction => Math.round(ink + (paper - ink) * fraction));
    const price = tinyReferenceInRegion(label, region, range);
    if (price) amounts.add(price);
  }
  // Retain the previous right-aligned strip when no alternative read disagrees.
  const edgePrice = tinyReferenceInRegion(label, [.875, .848, .998, .998], [94, 104, 114]);
  if (edgePrice) amounts.add(edgePrice);
  return amounts.size === 1 ? [...amounts][0] : null;
}

async function matchIsolatedShelfAmounts(worker, tesseract, label, stillCurrent) {
  const detected = dominantPriceBounds(label, .85);
  let bounds = detected ?? [.26, .20, .78, .61];
  const read = async (region, threshold, withBoxes = false) => {
    if (!stillCurrent()) return null;
    const crop = shelfRegion(label, ...region, threshold);
    const { data } = await worker.recognize(crop, {}, { text: true, tsv: withBoxes });
    return { text: data.text.normalize("NFKC").replace(/\s/g, ""), confidence: data.confidence, tsv: data.tsv, crop };
  };
  const valueOf = text => {
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(text)) return Number(text.replace(".", ""));
    if (!/^(?:\d{1,3}(?:[,，]\d{3})+|\d{2,5})(?:\.\d{1,2})?$/.test(text)) return null;
    return Number(text.replace(/[,，]/g, ""));
  };
  await worker.setParameters({ tessedit_char_whitelist: "0123456789,.", tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD });
  let main = [];
  const widePanel = label.width / label.height >= 2.25;
  const mainRegions = widePanel ? [bounds, [.26, .18, .72, .94], [.30, .22, .69, .92]] : [bounds];
  for (const region of mainRegions) {
    main = [];
    for (const threshold of [112, 145, 0]) {
      if (main.length === 2) break;
      const data = await read(region, threshold);
      const value = data && valueOf(data.text);
      if (value && data.confidence >= 55) main.push(value);
    }
    if (main.length === 2 && main[0] === main[1]) {
      bounds = region;
      break;
    }
  }
  if (main.length !== 2 || main[0] !== main[1]) return null;
  let [offer] = main;
  if (bounds[0] > .20 && offer >= 100) {
    const wideBounds = [.045, bounds[1], bounds[2], bounds[3]];
    const wide = [];
    for (const threshold of [115, 145]) {
      const data = await read(wideBounds, threshold);
      const text = data?.text ?? "";
      const grouping = text.match(/^([1-9]\d{0,2})[,.](\d{3})$/);
      if (grouping && Number(grouping[2]) === offer && data.confidence >= 65) wide.push(Number(grouping[1] + grouping[2]));
    }
    if (wide.length === 2 && wide[0] === wide[1]) offer = wide[0];
  }
  await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK });
  const { data: overview } = await worker.recognize(label, {}, { text: true, tsv: true });
  const tokens = (overview.tsv ?? "").split(/\r?\n/).map(line => line.split("\t")).filter(row => row[0] === "5");
  const wideReferences = [];
  const crossedReferences = new Set();
  for (const [i, row] of tokens.entries()) {
    const next = tokens[i + 1];
    const value = row[11]?.normalize("NFKC") ?? "";
    const match = value.match(/^(\d{1,3}(?:[,，.]\d{3})+|\d{2,5})(元)?$/);
    const nextOnLine = next && row.slice(1, 5).join() === next.slice(1, 5).join();
    if (!match || +row[6] < label.width * .53 || +row[7] < label.height * .42 || +row[10] < 56
        || (!match[2] && !(nextOnLine && next[11] === "元"))) continue;
    const price = valueOf(match[1]);
    if (price && price !== offer) {
      wideReferences.push(price);
      if (hasPriceStrike(label, row)) crossedReferences.add(price);
    }
  }
  await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
  const references = [];
  let sawCurrency = false;
  for (const [region, threshold] of [
    [[.58, Math.max(.44, bounds[3] - .12), .998, Math.min(.997, bounds[3] + .24)], 0],
    [[.79, Math.max(.49, bounds[3] - .08), .998, Math.min(.997, bounds[3] + .24)], 0],
    [[.73, Math.max(.48, bounds[3] - .16), .998, Math.min(.997, bounds[3] + .20)], 120],
    [[.62, .58, .998, .86], 143]
  ]) {
    const data = await read(region, threshold, true);
    if (!data) return null;
    const match = data.text.match(/(?:^|[^\d./])(\d{1,3}(?:[,，.]\d{3})+|\d{2,5})(?:元|圓)(?![/／])/);
    if (match && data.confidence >= 45) {
      const amount = valueOf(match[1]);
      references.push(amount);
      if (amount !== offer) {
        const cells = (data.tsv ?? "").split(/\r?\n/).map(line => line.split("\t"));
        const row = cells.find(cell => cell[0] === "5"
          && valueOf((cell[11] ?? "").normalize("NFKC").replace(/元$/, "")) === amount);
        if (row && hasPriceStrike(data.crop, row)) crossedReferences.add(amount);
      }
      if (data.confidence >= 75 && region[0] <= .60) break;
    }
    if (/元|圓/.test(data.text) && data.confidence >= 35) sawCurrency = true;
  }
  if (!references.length && bounds[3] > .72 && stillCurrent()) {
    await worker.setParameters({ tessedit_char_whitelist: "0123456789元", tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
    for (const threshold of [0, 120]) {
      const data = await read([.868, Math.max(.74, bounds[3] - .08), .999, .999], threshold);
      const match = data?.text.match(/^(\d{2,4})元$/);
      if (match && data.confidence >= 40) references.push(Number(match[1]));
    }
    if (!references.length && !wideReferences.length && bounds[2] < .84 && label.width / label.height >= 2.2) {
      const tiny = readTinyShelfReference(label, bounds);
      if (tiny && tiny > offer) references.push(tiny);
    }
    await worker.setParameters({ tessedit_char_whitelist: "" });
  }
  const distinct = [...new Set(wideReferences.length ? wideReferences : references.filter(value => value !== offer))];
  if (distinct.length === 1 && distinct[0] < offer && crossedReferences.has(distinct[0])) {
    return {
      ...Pricing.parse(""), regular: offer, offer, kind: "sale", issues: [], visualPriceMatch: true,
      originalMissing: true, postedOnly: true, crossedPrice: distinct[0]
    };
  }
  if (distinct.length === 1 && crossedReferences.has(distinct[0])
      && (!references.includes(distinct[0]) || !wideReferences.includes(distinct[0]))) {
    return { issues: ["劃線金額仍需核對，請靠近價牌重拍。"] };
  }
  if (distinct.length && (distinct.length > 1 || distinct[0] < offer)) {
    return { issues: [distinct.length === 1
      ? "牌面讀到 " + offer + " 元與 " + distinct[0] + " 元，無法可靠判定哪個適用。"
      : "牌面同時有多個金額，無法可靠判定原價與特價。"] };
  }
  await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT });
  const header = await read([.025, .025, .96, Math.max(.20, bounds[1] - .015)], 0);
  const whole = await read([0, 0, 1, 1], 0);
  const evidence = (header?.text ?? "") + (whole?.text ?? "") + overview.text.normalize("NFKC").replace(/\s/g, "");
  if (/會員|買.{0,5}送|即期|效期|第[二2]件|任選|限購/.test(evidence)) return null;
  const promo = /特價|促銷|優惠價/.test(evidence);
  if (distinct.length === 1) {
    return {
      ...Pricing.parse(""), regular: distinct[0], offer, kind: "sale", issues: [], visualPriceMatch: true
    };
  }
  const labelledPackage = /\d{2,4}(?:PC|mL|g|抽)[^。\n]{0,14}[X×]\d/i.test(evidence) && /\d{11,14}/.test(evidence);
  const conflictingThousands = [...evidence.matchAll(/(\d{1,3})[,.](\d{3})(?!\d)/g)]
    .some(match => Number(match[1] + match[2]) > offer);
  if (!conflictingThousands && (sawCurrency || promo || labelledPackage)) {
    return {
      ...Pricing.parse(""), regular: offer, offer, kind: "sale", issues: [], visualPriceMatch: true,
      originalMissing: true, postedOnly: !promo
    };
  }
  return {
    issues: ["讀到牌面大字 " + offer + "，其他金額或優惠條件仍需核對。"],
    reviewOnly: true
  };
}

async function matchShelfPrintTemplate(worker, tesseract, label, stillCurrent) {
  await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK });
  const { data } = await worker.recognize(label, {}, { text: true, tsv: true });
  const compact = data.text.replace(/[ \t]/g, "");
  const plainSale = /(?:^|\n)特價(?:Pack包?)?(?:\n|$)/i.test(compact);
  let period = shelfPeriod(compact);
  const timed = /特價期間|促銷期間|限時特價/.test(compact) || Boolean(period);
  let promotion = timed || plainSale;
  if (!stillCurrent()) return null;
  if (!promotion) {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
    for (const threshold of [0, 156]) {
      if (!stillCurrent()) return null;
      const { data: timing } = await worker.recognize(shelfRegion(label, .025, .535, .52, .66, threshold));
      const focused = timing.text.replace(/\s/g, "");
      period = shelfPeriod(focused);
      promotion = /特價|促銷|活動期間/.test(focused) || Boolean(period);
      if (promotion) break;
    }
  }
  if (!promotion || !stillCurrent()) return null;

  // Only accept a currency-labelled value in the comparison-price area.
  const tokens = (data.tsv ?? "").split(/\r?\n/).map(line => line.split("\t"))
    .filter(row => row[0] === "5");
  const prices = tokens.flatMap((row, i) => {
    const value = row[11]?.normalize("NFKC") ?? "";
    const next = tokens[i + 1];
    const inline = value.match(/^(\d+(?:\.\d{1,2})?)元$/);
    const separate = /^\d+(?:\.\d{1,2})?$/.test(value)
      && next?.[11] === "元" && row.slice(1, 5).join() === next.slice(1, 5).join();
    if ((!inline && !separate) || +row[6] < label.width * (plainSale ? .65 : .55)
        || +row[7] < label.height * (plainSale ? .58 : .42)
        || +row[7] > label.height * (plainSale ? .87 : .74) || +row[10] < 68) return [];
    return [Number(inline?.[1] ?? value)];
  });
  const original = [...new Set(prices)];
  if (original.length > 1 || !stillCurrent()) return null;
  if (!original.length) {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE });
    const readings = [];
    for (const threshold of [0, 156]) {
      if (!stillCurrent()) return null;
      const { data: price } = await worker.recognize(shelfRegion(label, .62, .515, .9, .67, threshold));
      const match = price.text.normalize("NFKC").replace(/\s/g, "").match(/^[_|]*(\d+(?:\.\d{1,2})?)元[_|]*$/);
      if (match && price.confidence >= 70) readings.push(Number(match[1]));
    }
    if (new Set(readings).size > 1) return null;
    if (readings.length) {
      original.push(readings[0]);
    } else {
      // The printed 元 sometimes merges into the digits; isolate the digit column.
      await worker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD,
        tessedit_char_whitelist: "0123456789."
      });
      let strongReading = false;
      for (const [left, right, threshold] of [[.642, .789, 134], [.63, .797, 151], [.631, .794, 0]]) {
        if (!stillCurrent()) return null;
        const { data: digits } = await worker.recognize(shelfRegion(label, left, .535, right, .674, threshold));
        const printed = digits.text.trim();
        if (/^\d{2,6}(?:\.\d{1,2})?$/.test(printed) && digits.confidence > 0) {
          readings.push(Number(printed));
          strongReading ||= digits.confidence >= 85;
        }
      }
      if (!strongReading || readings.length < 2 || new Set(readings).size !== 1) return null;
      original.push(readings[0]);
    }
  }

  await worker.setParameters({
    tessedit_pageseg_mode: tesseract.PSM.SINGLE_WORD,
    tessedit_char_whitelist: "0123456789."
  });
  const sales = [];
  const printedSales = [];
  const priceArea = plainSale ? [.19, .23, .83, .72] : [.105, .22, .76, .55];
  for (const threshold of [141, 156]) {
    if (!stillCurrent()) return null;
    const { data: price } = await worker.recognize(shelfRegion(label, ...priceArea, threshold));
    const printed = price.text.trim();
    if (/^\d{2,6}(?:\.\d{1,2})?$/.test(printed) && price.confidence > 0) {
      printedSales.push(Number(printed));
      if (price.confidence >= 75) sales.push(Number(printed));
    }
  }
  const grams = plainSale ? Number(compact.match(/(\d+(?:\.\d+)?)g克?[X×]/i)?.[1]) : 0;
  const per100g = plainSale ? Number(compact.match(/(\d+(?:\.\d+)?)元[/／]100(?:g克?|公克)/i)?.[1]) : 0;
  const unitPriceMatches = grams > 0 && per100g > 0 && printedSales.length === 2
    && printedSales.every(price => price === printedSales[0])
    && Math.abs(printedSales[0] - grams * per100g / 100) < .01;
  if (!sales.length && unitPriceMatches) sales.push(printedSales[0]);
  if (!sales.length || new Set(sales).size !== 1 || sales[0] <= 0 || sales[0] >= original[0]) return null;
  return {
    ...Pricing.parse(""),
    regular: original[0],
    offer: sales[0],
    kind: timed || period || !plainSale ? "timed" : "sale",
    size: unitPriceMatches ? grams : "",
    unit: unitPriceMatches ? "g" : "mL",
    issues: [],
    period,
    visualPriceMatch: true
  };
}

