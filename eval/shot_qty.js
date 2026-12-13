// Scan one image, then show the result text for quantities 1..3 and screenshot quantity 2
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const [appDir, img, out] = process.argv.slice(2);
const NM = path.join(__dirname, "node_modules");
const map = u => { u = new URL(u); let m;
  if (u.host === "app.local") return path.join(appDir, u.pathname.slice(1) || "index.html");
  if ((m = u.pathname.match(/^\/npm\/tesseract\.js@[^/]+\/(.*)$/))) return path.join(NM, "tesseract.js", m[1]);
  if ((m = u.pathname.match(/^\/npm\/tesseract\.js-core@[^/]+\/(.*)$/))) return path.join(NM, "tesseract.js-core", m[1]);
  if ((m = u.pathname.match(/^\/npm\/@tesseract\.js-data\/(.*)$/))) return path.join(NM, "@tesseract.js-data", m[1]);
  if ((m = u.pathname.match(/^\/npm\/@techstark\/opencv-js@[^/]+\/(.*)$/))) return path.join(NM, "@techstark/opencv-js", m[1]); };
(async () => {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 });
  await page.route("**/*", r => { const f = map(r.request().url()); return f && fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".wasm": "application/wasm" }[path.extname(f)] }) : r.abort(); });
  await page.goto("http://app.local/index.html");
  await page.setInputFiles("#upload", img);
  await page.waitForFunction(() => !/正在|準備/.test(document.getElementById("status").textContent) && document.getElementById("status").textContent.length > 4, null, { timeout: 120000 });
  for (const q of ["1", "2", "3", "4"]) {
    await page.fill("[name=quantity]", q);
    await page.waitForTimeout(300);
    console.log(q, "|", await page.textContent("#actual-label"), await page.textContent("#total"), "|", await page.textContent("#condition"));
    if (q === "2") await page.screenshot({ path: out, fullPage: true });
  }
  console.log("hint:", await page.isVisible("#gift-hint"), await page.textContent("#gift-hint"));
  await b.close();
})();
