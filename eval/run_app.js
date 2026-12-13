// Runs the price-tag app's own pipeline (index.html + app.js / pricing.js / shelf-label.js)
// in headless Chromium and writes one JSON line per test.
// Usage: node run_app.js <appDir> <out.jsonl> <test1> [test2 ...]
//   a test is one image path, or "first.jpg|second.jpg": two photos of the same tag taken
//   one after the other (the second may be merged with the first to remove glare).
// Every test starts from a clean state, so photos never affect one another.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const [appDir, outFile, ...tests] = process.argv.slice(2);
const NM = path.join(__dirname, "node_modules");

function local(url) {
  const u = new URL(url);
  if (u.host === "app.local") return path.join(appDir, decodeURIComponent(u.pathname.replace(/^\/+/, "") || "index.html"));
  if (u.host === "cdn.jsdelivr.net") {
    let m;
    if ((m = u.pathname.match(/^\/npm\/tesseract\.js@[^/]+\/(.*)$/))) return path.join(NM, "tesseract.js", m[1]);
    if ((m = u.pathname.match(/^\/npm\/tesseract\.js-core@[^/]+\/(.*)$/))) return path.join(NM, "tesseract.js-core", m[1]);
    if ((m = u.pathname.match(/^\/npm\/@tesseract\.js-data\/(.*)$/))) return path.join(NM, "@tesseract.js-data", m[1]);
    if ((m = u.pathname.match(/^\/npm\/@techstark\/opencv-js@[^/]+\/(.*)$/))) return path.join(NM, "@techstark/opencv-js", m[1]);
  }
  return null;
}
const types = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".wasm": "application/wasm", ".png": "image/png", ".gz": "application/gzip" };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const missed = new Set();
  await context.route("**/*", async route => {
    const file = local(route.request().url());
    if (file && fs.existsSync(file)) {
      return route.fulfill({ body: fs.readFileSync(file), contentType: types[path.extname(file)] || "application/octet-stream", headers: { "access-control-allow-origin": "*" } });
    }
    missed.add(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", e => console.error("pageerror:", e.message));
  await page.goto("http://app.local/index.html");
  const out = fs.createWriteStream(outFile, { flags: "a" });
  for (const test of tests) {
    const images = test.split("|");
    const files = images.map(img => ({ b64: fs.readFileSync(img).toString("base64"), name: path.basename(img) }));
    const r = await page.evaluate(async files => {
      if (typeof glarePending !== "undefined") glarePending = null; window.lastBogoDebug = null; window.lastSecondDebug = null; window.lastReread = null;      // clean state per test
      document.querySelector("[name=quantity]").value = "1";
      const firstStatus = [];
      const t0 = performance.now();
      for (let i = 0; i < files.length; i++) {
        const bytes = Uint8Array.from(atob(files[i].b64), c => c.charCodeAt(0));
        const file = new File([bytes], files[i].name, { type: files[i].name.endsWith(".png") ? "image/png" : "image/jpeg" });
        await scan(file);
        if (i < files.length - 1) firstStatus.push({ status: document.getElementById("status").textContent, accepted: !!scannedTag });
      }
      const seconds = (performance.now() - t0) / 1000;
      const tag = scannedTag;
      const status = document.getElementById("status").textContent;
      const cost = n => {
        if (!tag) return null;
        for (let q = 1; q <= n; q++) {
          try {
            const r = Pricing.calculate({ ...tag, limit: tag.limit || null, quantity: q, member: false });
            if ((r.received ?? q) >= n) return r.total;
          } catch { return null; }
        }
        return null;
      };
      return {
        seconds, status, first: firstStatus, accepted: !!tag, partial: !!tag?.partial,
        bigPrice: window.lastBigPrice ?? null, exposure: window.lastExposure?.applied ?? null,
        glare: window.lastGlare ? { found: window.lastGlare.found, share: +window.lastGlare.share.toFixed(4) } : null,
        glareAfter: window.lastGlareAfter ? { found: window.lastGlareAfter.found, share: +window.lastGlareAfter.share.toFixed(4) } : null,
        fusion: window.lastFusion ?? null, blur: window.lastBlur ?? null,
        kind: tag?.kind ?? null, product: tag?.product ?? null,
        size: tag?.size ?? null, unit: tag?.unit ?? null,
        cost1: cost(1), cost2: cost(2), cost3: cost(3), ocr: window.lastOCR ?? null, bogo: window.lastBogo ?? null, bogoDebug: window.lastBogoDebug ?? null, tallest: window.lastReread ?? null, second: window.lastSecondDebug ?? null
      };
    }, files);
    r.image = images[images.length - 1];
    r.images = images;
    out.write(JSON.stringify(r) + "\n");
    console.log(images.map(i => path.basename(i)).join(" + "), r.accepted ? `cost1=${r.cost1} cost2=${r.cost2} size=${r.size}${r.unit}` : "REJECTED",
      r.fusion ? `fusion=${r.fusion.ok ? "ok" : r.fusion.reason}` : "", `${r.seconds.toFixed(1)}s`);
  }
  out.end();
  if (missed.size) console.error("unserved:", [...missed].slice(0, 5));
  await browser.close();
})();
