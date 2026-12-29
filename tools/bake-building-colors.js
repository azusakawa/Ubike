// bake-building-colors.js — sample each NLSC I3S node's palette atlas for per-vertex colors
// Bake only the colors section of buildings/city_*.bin:
// RGB u8 + alpha 255. Color = atlas texel x geometry vertex color (both sRGB bytes),
// stored as-is like the terrain/river/road vertex colors in world.js (positions and UVs stay untouched).
const https = require('https'), zlib = require('zlib'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const httpGet = url => new Promise((res, rej) => {
  https.get(url, { headers: { Accept: '*/*', 'User-Agent': 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)' } }, r => {
    const c = []; r.on('data', d => c.push(d));
    r.on('end', () => {
      let b = Buffer.concat(c);
      if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b);
      if (r.statusCode !== 200) return rej(new Error('HTTP ' + r.statusCode + ' ' + url));
      res(b);
    });
  }).on('error', rej);
});

async function openChrome() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'nlsc-cdp-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  let wsUrl;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    await sleep(100);
    try {
      const port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      const list = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
      const page = list.find(t => t.type === 'page');
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch {}
  }
  if (!wsUrl) { proc.kill(); throw new Error('no Chrome DevTools endpoint'); }
  const ws = new WebSocket(wsUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let seq = 0; const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  const close = async () => { ws.close(); proc.kill(); await sleep(300); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} };
  return { send, close };
}

// runs in the browser: decode atlas images and sample each vertex's texel (u,v are 0..65535 atlas coords)
const SAMPLE_FN = `(async (payload) => {
  const decode = async (t) => {
    const bin = atob(t.b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const img = await createImageBitmap(new Blob([u8], { type: t.mime }));
    const c = new OffscreenCanvas(img.width, img.height), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, d: ctx.getImageData(0, 0, img.width, img.height).data };
  };
  const tex = []; for (const t of payload.tex) tex.push(await decode(t));
  const V = payload.v, n = V.length / 3, out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = tex[V[i * 3]], u = V[i * 3 + 1], v = V[i * 3 + 2];
    const px = Math.min(t.w - 1, Math.floor(u / 65535 * t.w)), py = Math.min(t.h - 1, Math.floor(v / 65535 * t.h));
    const o = (py * t.w + px) * 4;
    out[i * 3] = t.d[o]; out[i * 3 + 1] = t.d[o + 1]; out[i * 3 + 2] = t.d[o + 2];
  }
  let s = ''; const CH = 0x8000;
  for (let i = 0; i < out.length; i += CH) s += String.fromCharCode.apply(null, out.subarray(i, i + CH));
  return JSON.stringify({ b64: btoa(s), sizes: tex.map(t => [t.w, t.h]) });
})`;

(async () => {
  const outDir = path.join(__dirname, '..', 'buildings');
  const chrome = await openChrome();
  let grand = 0, grandDark = 0;
  try {
    for (let L = 0; L < 22; L++) {
      const binPath = path.join(outDir, 'city_' + L + '.bin');
      const old = fs.readFileSync(binPath);
      const vcBin = old.readUInt32LE(0);
      if (old.byteLength !== 8 + vcBin * 24) throw new Error('unexpected bin size city_' + L);
      const root = JSON.parse((await httpGet(BASE + '/layers/' + L + '/nodes/root')).toString());
      const payload = { tex: [], v: [], gc: [] };
      let total = 0;
      for (const child of root.children || []) {
        const nodeUrl = BASE + '/layers/' + L + '/nodes/' + child.id;
        const node = JSON.parse((await httpGet(nodeUrl)).toString());
        const geomBuf = await httpGet(new URL(node.geometryData[0].href, nodeUrl + '/').href);
        const dv = new DataView(geomBuf.buffer, geomBuf.byteOffset, geomBuf.byteLength);
        const vc = dv.getUint32(0, true);
        if (!vc) continue;
        // layout: pos 12, normal 12, uv0 8, color 4, uvRegion 8 (44 bytes/vertex)
        // atlas layers leave color at white; vertex-color layers use a white 32x32 placeholder atlas
        const colOff = 8 + vc * 32, regionOff = 8 + vc * 36;
        const texBuf = await httpGet(new URL(node.textureData[0].href, nodeUrl + '/').href);
        const mime = texBuf[0] === 0xff && texBuf[1] === 0xd8 ? 'image/jpeg' : texBuf[0] === 0x89 && texBuf[1] === 0x50 ? 'image/png' : null;
        if (!mime) throw new Error('unknown atlas format layer ' + L + ' node ' + child.id + ': ' + texBuf.subarray(0, 4).toString('hex'));
        const ti = payload.tex.length;
        payload.tex.push({ b64: texBuf.toString('base64'), mime });
        for (let v = 0; v < vc; v++) {
          const r0 = dv.getUint16(regionOff + v * 8, true), r1 = dv.getUint16(regionOff + v * 8 + 2, true);
          const r2 = dv.getUint16(regionOff + v * 8 + 4, true), r3 = dv.getUint16(regionOff + v * 8 + 6, true);
          payload.v.push(ti, Math.round((r0 + r2) / 2), Math.round((r1 + r3) / 2));
          payload.gc.push(geomBuf[colOff + v * 4], geomBuf[colOff + v * 4 + 1], geomBuf[colOff + v * 4 + 2]);
        }
        total += vc;
        await sleep(100);
      }
      if (total !== vcBin) throw new Error('vertex count mismatch city_' + L + ': ' + total + ' vs ' + vcBin);
      const r = await chrome.send('Runtime.evaluate', { expression: SAMPLE_FN + '(' + JSON.stringify({ tex: payload.tex, v: payload.v }) + ')', awaitPromise: true, returnByValue: true });
      const val = r.result && r.result.result && r.result.result.value;
      if (typeof val !== 'string') throw new Error('sampler failed city_' + L + ': ' + JSON.stringify(r.result && r.result.exceptionDetails || r).slice(0, 400));
      const res = JSON.parse(val);
      const rgb = Buffer.from(res.b64, 'base64');
      if (rgb.length !== total * 3) throw new Error('sample size mismatch city_' + L);
      const gc = payload.gc;
      const colors = Buffer.alloc(total * 4);
      let dark = 0, minX = 255, maxX = 0, sumR = 0, sumG = 0, sumB = 0;
      for (let v = 0; v < total; v++) {
        // base color = atlas texel x geometry color (both sRGB bytes)
        const R = Math.round(rgb[v * 3] * gc[v * 3] / 255), G = Math.round(rgb[v * 3 + 1] * gc[v * 3 + 1] / 255), B = Math.round(rgb[v * 3 + 2] * gc[v * 3 + 2] / 255);
        colors[v * 4] = R; colors[v * 4 + 1] = G; colors[v * 4 + 2] = B; colors[v * 4 + 3] = 255;
        if (Math.max(R, G, B) <= 12) dark++;
        if (R < minX) minX = R; if (R > maxX) maxX = R;
        sumR += R; sumG += G; sumB += B;
      }
      const out = Buffer.from(old);
      colors.copy(out, 8 + total * 20);
      fs.writeFileSync(binPath, out);
      grand += total; grandDark += dark;
      console.log('layer ' + L + ': ' + total + ' verts, atlases ' + res.sizes.map(s => s.join('x')).join(' ') +
        ', dark ' + dark + ', mean rgb ' + [sumR, sumG, sumB].map(x => (x / total).toFixed(0)).join(','));
    }
  } finally {
    await chrome.close();
  }
  console.log('DONE: ' + grand + ' verts recolored, near-black ' + grandDark + ' (' + (100 * grandDark / grand).toFixed(2) + '%)');
})().catch(e => { console.error('ERR', e); process.exit(1); });
