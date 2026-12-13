// node fusedview.js <appDir> <A.jpg> <B.jpg> <out.jpg>  - saves the fused photo
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const [appDir, A, B, out] = process.argv.slice(2);
const NM = path.join(__dirname, "node_modules");
const map = u => { u = new URL(u); let m;
  if (u.host === "app.local") return path.join(appDir, u.pathname.slice(1) || "index.html");
  if ((m = u.pathname.match(/^\/npm\/tesseract\.js@[^/]+\/(.*)$/))) return path.join(NM, "tesseract.js", m[1]);
  if ((m = u.pathname.match(/^\/npm\/tesseract\.js-core@[^/]+\/(.*)$/))) return path.join(NM, "tesseract.js-core", m[1]);
  if ((m = u.pathname.match(/^\/npm\/@tesseract\.js-data\/(.*)$/))) return path.join(NM, "@tesseract.js-data", m[1]);
  if ((m = u.pathname.match(/^\/npm\/@techstark\/opencv-js@[^/]+\/(.*)$/))) return path.join(NM, "@techstark/opencv-js", m[1]); };
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.route("**/*", r => { const f = map(r.request().url()); return f && fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".wasm": "application/wasm" }[path.extname(f)] || "application/octet-stream" }) : r.abort(); });
  await p.goto("http://app.local/index.html");
  const files = [A, B].map(f => ({ b64: fs.readFileSync(f).toString("base64"), name: path.basename(f) }));
  const url = await p.evaluate(async files => {
    for (const f of files) await scan(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: "image/jpeg" }));
    const img = window.lastFusedImage; if (!img) return null;
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0); return c.toDataURL("image/jpeg", 0.9);
  }, files);
  if (url) fs.writeFileSync(out, Buffer.from(url.split(",")[1], "base64"));
  console.log(url ? "saved " + out : "no fusion");
  await b.close();
})();
