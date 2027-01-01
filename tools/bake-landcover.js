// bake-landcover.js — OSM landcover/landuse polygons across Taiwan → rasterised terrain landcover
// Output: mapdata/landcover.bin (768×1536 class grid aligned with the terrain mesh vertices, RLE)
// Usage: node tools/bake-landcover.js [--cache <dir>] [--preview <file.bmp>]
// Needs network on first run; --cache stores raw Overpass tiles (gzip) for re-runs.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'mapdata', 'landcover.bin');
const B = { lonW: 119.53, lonE: 122.34, latN: 25.82, latS: 20.64 };
const GW = 768, GH = 1536; // same grid as world.js buildTerrain(768, 1536)
const CLASSES = ['none', 'forest', 'scrub', 'grass', 'farmland', 'park', 'sports', 'urban', 'cemetery', 'military', 'rock', 'sand', 'wetland', 'water'];
const CI = Object.fromEntries(CLASSES.map((n, i) => [n, i]));
const UA = 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)';
const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const TILE = 1.0, MARGIN = 0.08;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const NAT = 'wood|scrub|grassland|heath|wetland|bare_rock|scree|sand|beach|shingle|mud|fell';
const LU = 'forest|farmland|grass|meadow|orchard|vineyard|allotments|cemetery|military|quarry|recreation_ground|village_green|farmyard|greenhouse_horticulture|aquaculture|salt_pond|residential|commercial|industrial|retail|construction|education|religious|reservoir|basin';
const LEI = 'park|garden|golf_course|pitch|playground|track'; // 不含 nature_reserve:保護區不是地覆,會把整片山林塗成公園綠
function tileQuery(s, w, n, e) {
  const BB = `${s},${w},${n},${e}`;
  return `[out:json][timeout:180];(
way["natural"~"^(${NAT})$"](${BB});relation["natural"~"^(wood|scrub|grassland|wetland|bare_rock|sand|beach|shingle|mud)$"](${BB});
way["landuse"~"^(${LU})$"](${BB});relation["landuse"~"^(forest|farmland|orchard|vineyard|cemetery|military|quarry|recreation_ground|reservoir)$"](${BB});
way["leisure"~"^(${LEI})$"](${BB});relation["leisure"~"^(park|garden|golf_course)$"](${BB});
way["natural"="water"](${BB});relation["natural"="water"](${BB}););out geom;`;
}
function classify(t) {
  if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin') return 'water';
  if (t.natural === 'wood' || t.landuse === 'forest') return 'forest';
  if (t.natural === 'scrub' || t.natural === 'heath' || t.natural === 'fell') return 'scrub';
  if (t.natural === 'wetland') return 'wetland';
  if (t.natural === 'bare_rock' || t.natural === 'scree' || t.landuse === 'quarry') return 'rock';
  if (t.natural === 'sand' || t.natural === 'beach' || t.natural === 'shingle' || t.natural === 'mud') return 'sand';
  if (t.natural === 'grassland' || t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'village_green' || t.landuse === 'recreation_ground') return 'grass';
  if (t.landuse === 'farmland' || t.landuse === 'orchard' || t.landuse === 'vineyard' || t.landuse === 'allotments' || t.landuse === 'farmyard' || t.landuse === 'greenhouse_horticulture' || t.landuse === 'aquaculture' || t.landuse === 'salt_pond') return 'farmland';
  if (t.landuse === 'cemetery') return 'cemetery';
  if (t.landuse === 'military') return 'military';
  if (t.landuse === 'residential' || t.landuse === 'commercial' || t.landuse === 'industrial' || t.landuse === 'retail' || t.landuse === 'construction' || t.landuse === 'education' || t.landuse === 'religious') return 'urban';
  if (t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'golf_course') return 'park';
  if (t.leisure === 'pitch' || t.leisure === 'playground' || t.leisure === 'track') return 'sports';
  return null;
}

// ---------- Overpass ----------
async function fetchTile(name, s, w, n, e, cacheDir) {
  const cf = cacheDir ? path.join(cacheDir, `lc_${name}.json.gz`) : null;
  if (cf && fs.existsSync(cf)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(cf)).toString('utf8'));
  const q = tileQuery(s, w, n, e);
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Accept': '*/*' },
        body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(200000),
      });
      if (!res.ok) { lastErr = new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 80)); continue; }
      const txt = await res.text();
      JSON.parse(txt); // validate before caching
      if (cf) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cf, zlib.gzipSync(txt)); }
      return JSON.parse(txt);
    } catch (err) { lastErr = err; console.log('  ' + url.replace(/^https:\/\//, '').split('/')[0] + ' failed: ' + String(err.message || err).slice(0, 80)); await sleep(2500); }
  }
  throw lastErr;
}

// ---------- geometry ----------
function stitchRings(geoms) {
  const segs = geoms.map(g => g.map(p => [p.lon, p.lat])).filter(g => g.length >= 2);
  const rings = [];
  while (segs.length) {
    let cur = segs.shift();
    for (let guard = 0; guard < 4000; guard++) {
      const b = cur[cur.length - 1];
      if (cur.length >= 4 && Math.hypot(cur[0][0] - b[0], cur[0][1] - b[1]) < 1e-5) break;
      let found = -1, mode = 0, best = 1e-4;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const d1 = Math.hypot(s[0][0] - b[0], s[0][1] - b[1]);
        const d2 = Math.hypot(s[s.length - 1][0] - b[0], s[s.length - 1][1] - b[1]);
        if (d1 < best) { best = d1; found = i; mode = 1; }
        else if (d2 < best) { best = d2; found = i; mode = 2; }
      }
      if (found < 0) break;
      const s = segs.splice(found, 1)[0]; if (mode === 2) s.reverse(); cur = cur.concat(s.slice(1));
    }
    const a = cur[0], b = cur[cur.length - 1];
    if (cur.length >= 4 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4) rings.push(cur.slice(0, -1));
  }
  return rings;
}
function cleanRing(pts) {
  const out = [];
  for (const p of pts) { const l = out[out.length - 1]; if (!l || Math.abs(l[0] - p[0]) + Math.abs(l[1] - p[1]) > 1e-7) out.push(p); }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) + Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-7) out.pop();
  return out.length >= 3 ? out : null;
}
// 同一格有多個次取樣類別時,較「少見/明確」的地覆優先(避免沙灘、水池、球場被都市/森林蓋掉)
const PRIO = Object.fromEntries(['none', 'urban', 'military', 'farmland', 'grass', 'scrub', 'forest', 'cemetery', 'park', 'sports', 'wetland', 'rock', 'sand', 'water'].map((n, i) => [n, i]));
const MPI = Object.fromEntries(CLASSES.map((n, i) => [i, PRIO[n] || 0]));
function shoelace(ring) {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) { const p = ring[i], q = ring[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

// even-odd scanline fill of all rings clipped to [gx0,gx1)×[gy0,gy1) cell centres
function fillFeature(f, grid, sw, gx0, gy0, gx1, gy1) {
  const rings = f.rings;
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const r of rings) for (const p of r) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; }
  const y0 = Math.max(gy0, Math.ceil(minY - 0.5)), y1 = Math.min(gy1, Math.floor(maxY - 0.5) + 1);
  if (y1 <= y0 || maxX <= gx0 || minX >= gx1) return;
  const xs = [];
  for (let j = y0; j < y1; j++) {
    const y = j + 0.5; xs.length = 0;
    for (const r of rings) {
      for (let i = 0, n = r.length; i < n; i++) {
        const a = r[i], b = r[(i + 1) % n];
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const row = j * sw;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(gx0, Math.ceil(xs[k] - 0.5)), i1 = Math.min(gx1, Math.ceil(xs[k + 1] - 0.5));
      for (let i = i0; i < i1; i++) grid[row + i] = f.code;
    }
  }
}

function processTile(raw, tx0, ty0, tx1, ty1, grid, sw, sh) {
  const kx = sw / (B.lonE - B.lonW), ky = sh / (B.latN - B.latS);
  const gxOf = lon => (lon - B.lonW) * kx, gyOf = lat => (lat - B.latS) * ky;
  const gx0 = Math.max(0, Math.ceil(gxOf(tx0) - 0.5)), gx1 = Math.min(sw, Math.ceil(gxOf(tx1) - 0.5));
  const gy0 = Math.max(0, Math.ceil(gyOf(ty0) - 0.5)), gy1 = Math.min(sh, Math.ceil(gyOf(ty1) - 0.5));
  if (gx1 <= gx0 || gy1 <= gy0) return { feats: 0, cells: 0 };
  const feats = [];
  for (const e of raw.elements || []) {
    const cls = classify(e.tags || {}); if (!cls) continue;
    let rings = [];
    if (e.type === 'way' && e.geometry) { const r = cleanRing(e.geometry.map(p => [p.lon, p.lat])); if (r) rings = [r]; }
    else if (e.type === 'relation' && e.members) {
      const outers = e.members.filter(m => m.type === 'way' && m.geometry && (m.role === 'outer' || m.role === '')).map(m => m.geometry);
      const inners = e.members.filter(m => m.type === 'way' && m.geometry && m.role === 'inner').map(m => m.geometry);
      rings = stitchRings(outers).concat(stitchRings(inners));
    }
    if (!rings.length) continue;
    let area = 0; const gr = [];
    for (const ring of rings) {
      const r = ring.map(p => [gxOf(p[0]), gyOf(p[1])]);
      const a = Math.abs(shoelace(r));
      if (a > area) area = a;
      gr.push(r);
    }
    if (area < 0.02) continue;
    feats.push({ code: CI[cls], area, rings: gr });
  }
  feats.sort((a, b) => b.area - a.area);
  for (const f of feats) fillFeature(f, grid, sw, gx0, gy0, gx1, gy1);
  let cells = 0;
  for (let j = gy0; j < gy1; j++) for (let i = gx0; i < gx1; i++) if (grid[j * sw + i]) cells++;
  return { feats: feats.length, cells };
}

// ---------- output ----------
function encodeBin(grid) {
  const bytes = [];
  for (let i = 0; i < grid.length;) {
    const v = grid[i]; let run = 1;
    while (i + run < grid.length && grid[i + run] === v) run++;
    bytes.push(v);
    let n = run;
    do { let b = n & 127; n >>= 7; if (n) b |= 128; bytes.push(b); } while (n);
    i += run;
  }
  const legend = Buffer.from(CLASSES.join(','), 'utf8');
  const head = Buffer.alloc(10); head.write('LKC1', 0, 'ascii'); head.writeUInt16LE(GW, 4); head.writeUInt16LE(GH, 6); head.writeUInt16LE(legend.length, 8);
  return Buffer.concat([head, legend, Buffer.from(bytes)]);
}
// 24-bit BMP preview (classes → palette) for quick visual QA
function previewBmp(grid, file) {
  const PAL = [[0, 0, 0], [22, 90, 38], [126, 140, 80], [170, 186, 90], [150, 160, 70], [70, 130, 60], [90, 160, 70], [150, 150, 148], [120, 132, 110], [96, 118, 76], [160, 152, 138], [214, 196, 150], [84, 116, 100], [30, 84, 134]];
  const rowSize = Math.ceil(GW * 3 / 4) * 4, size = 54 + rowSize * GH;
  const buf = Buffer.alloc(size);
  buf.write('BM', 0, 'ascii'); buf.writeUInt32LE(size, 2); buf.writeUInt32LE(54, 10); buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(GW, 18); buf.writeInt32LE(GH, 22); buf.writeUInt16LE(1, 26); buf.writeUInt16LE(24, 28); buf.writeUInt32LE(rowSize * GH, 34);
  for (let y = 0; y < GH; y++) {
    const src = (GH - 1 - y) * GW, dst = 54 + y * rowSize;
    for (let x = 0; x < GW; x++) { const c = PAL[grid[src + x]] || PAL[0]; buf[dst + x * 3] = c[2]; buf[dst + x * 3 + 1] = c[1]; buf[dst + x * 3 + 2] = c[0]; }
  }
  fs.writeFileSync(file, buf);
}

(async () => {
  const arg = k => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
  const cacheDir = arg('--cache'), preview = arg('--preview');
  const SS = Math.max(1, Math.min(4, parseInt(arg('--ss') || '2', 10) || 2));
  const sw = GW * SS, sh = GH * SS;
  const rawGrid = new Uint8Array(sw * sh), t0 = Date.now();
  let ti = 0;
  for (let lat0 = 20.5; lat0 < 25.9; lat0 += TILE) for (let lon0 = 119.5; lon0 < 122.5; lon0 += TILE) {
    const lat1 = lat0 + TILE, lon1 = lon0 + TILE;
    // skip tiles not touching terrain bounds
    if (lat1 <= B.latS || lat0 >= B.latN || lon1 <= B.lonW || lon0 >= B.lonE) continue;
    ti++;
    const name = `${lon0.toFixed(1)}_${lat0.toFixed(1)}`;
    const s = (lat0 - MARGIN).toFixed(3), w = (lon0 - MARGIN).toFixed(3), n = (lat1 + MARGIN).toFixed(3), e = (lon1 + MARGIN).toFixed(3);
    const ts = Date.now();
    const raw = await fetchTile(name, s, w, n, e, cacheDir);
    const r = processTile(raw, lon0, lat0, lon1, lat1, rawGrid, sw, sh);
    console.log(`tile ${name}: ${raw.elements.length} el → ${r.feats} polys, ${r.cells} cells, ${((Date.now() - ts) / 1000).toFixed(1)}s`);
    await sleep(1200);
  }
  let grid = rawGrid;
  if (SS > 1) { // 每個地形格由 SS×SS 次取樣決定:取優先權最高的類別
    grid = new Uint8Array(GW * GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      let best = 0, bp = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const v = rawGrid[(y * SS + sy) * sw + x * SS + sx], p = MPI[v] || 0;
        if (p > bp) { bp = p; best = v; }
      }
      grid[y * GW + x] = best;
    }
  }
  const counts = new Array(CLASSES.length).fill(0);
  for (const v of grid) if (v < counts.length) counts[v]++;
  const bin = encodeBin(grid);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, bin);
  if (preview) previewBmp(grid, preview);
  console.log('wrote ' + path.relative(ROOT, OUT) + ' (' + (bin.length / 1024).toFixed(0) + ' KB) in ' + ((Date.now() - t0) / 1000).toFixed(0) + 's, tiles ' + ti + ', supersample ' + SS + '×');
  for (let i = 1; i < CLASSES.length; i++) console.log(`  ${CLASSES[i].padEnd(9)} ${(counts[i] / GW / GH * 100).toFixed(2)}%  (${counts[i]} cells)`);
  console.log('  none      ' + (counts[0] / GW / GH * 100).toFixed(2) + '%');
})().catch(e => { console.error('ERR', e.stack || e); process.exit(1); });
