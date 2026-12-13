// Screenshot the app after scanning one image: node shot.js <appDir> <image> <out.png>
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const [appDir, out, ...imgs] = process.argv.slice(2);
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
  await page.setInputFiles("#upload", imgs);
  await page.waitForTimeout(3000);
  await page.waitForFunction(() => /已合併|完成試算|失敗|已依|已讀取|只讀到/.test(document.getElementById("status").textContent) && !/正在/.test(document.getElementById("status").textContent), null, { timeout: 240000 }).catch(async () => console.log("TIMEOUT status:", await page.textContent("#status")));
  await page.waitForTimeout(800);
  console.log("final status:", await page.textContent("#status"));
  await page.screenshot({ path: out, fullPage: true });
  await b.close();
})();
