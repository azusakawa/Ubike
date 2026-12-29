// 單檔靜態伺服器:免安裝、無外部依賴。node server.js 後開 http://localhost:8765
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const root = __dirname;
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
};
const binaryTypes = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'model/gltf-binary', 'model/gltf+json', 'application/wasm', 'application/octet-stream']);
http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(root, path.normalize(p));
  if (!f.startsWith(path.resolve(root))) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('404'); }
    const ext = path.extname(f).toLowerCase();
    let ct = mime[ext] || 'application/octet-stream';
    if (!binaryTypes.has(ct)) ct += '; charset=utf-8';
    res.writeHead(200, { 'Content-Type': ct });
    res.end(d);
  });
}).listen(8765, () => {
  console.log('Ubike 全台漫遊 → http://localhost:8765');
  try { cp.exec('start "" http://localhost:8765'); } catch (e) { /* 無圖形環境就印上面那行 */ }
});