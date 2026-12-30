// bake-osm.js — download real OSM vector features (rivers, lakes, roads, railways) and bake
// them into mapdata/osm.json for terrain-conforming 3D ribbons.
// Usage: node tools/bake-osm.js [--cache <dir>]   (cache holds osm_rivers.json, osm_lakes.json, ...)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'mapdata', 'osm.json');
// embed the features only inside the game terrain mesh extent (world.js BOUNDS)
const B = { lonW: 119.53, lonE: 122.34, latN: 25.82, latS: 20.64 };
const BBOX = `${B.latS},${B.lonW},${B.latN},${B.lonE}`;
const UA = 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)';
const QUERIES = {
  rivers: `[out:json][timeout:120];way["waterway"="river"](${BBOX});out geom;`,
  lakes: `[out:json][timeout:180];(way["natural"="water"](${BBOX});relation["natural"="water"](${BBOX});way["waterway"="reservoir"](${BBOX});relation["waterway"="reservoir"](${BBOX}););out geom;`,
  roads: `[out:json][timeout:120];way["highway"~"motorway|trunk|primary"](${BBOX});out geom;`,
  rails: `[out:json][timeout:120];way["railway"~"rail|light_rail"](${BBOX});out geom;`,
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round4 = n => Math.round(n * 1e4) / 1e4;

// ---------- heights (same mapping as world.js) ----------
const HM_W = 1152, HM_H = 2176, WM_X0 = 851 * 256, WM_Y0 = 435 * 256, WM_PX = 262144;
const hmBuf = fs.readFileSync(path.join(ROOT, 'terrain', 'heightmap.bin'));
const HM = new Float32Array(hmBuf.buffer, hmBuf.byteOffset + 8, HM_W * HM_H);
function heightM(lon, lat) {
  const X = (lon + 180) / 360 * WM_PX;
  const s = Math.sin(lat * Math.PI / 180);
  const Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WM_PX;
  const px = Math.max(0, Math.min(HM_W - 1, (X - WM_X0) / 2));
  const py = Math.max(0, Math.min(HM_H - 1, (Y - WM_Y0) / 2));
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  const x1 = Math.min(x0 + 1, HM_W - 1), y1 = Math.min(y0 + 1, HM_H - 1);
  return HM[y0 * HM_W + x0] * (1 - fx) * (1 - fy) + HM[y0 * HM_W + x1] * fx * (1 - fy) +
    HM[y1 * HM_W + x0] * (1 - fx) * fy + HM[y1 * HM_W + x1] * fx * fy;
}

// ---------- geometry helpers ----------
function toPts(geom) { return (geom || []).map(p => [round4(p.lon), round4(p.lat)]); }
const inside = (lon, lat) => lon >= B.lonW && lon <= B.lonE && lat >= B.latS && lat <= B.latN;
// split a polyline at the terrain bounds, returning the runs that stay inside
function clipLine(pts) {
  const runs = []; let cur = [];
  for (const p of pts) {
    if (inside(p[0], p[1])) cur.push(p);
    else { if (cur.length > 1) runs.push(cur); cur = []; }
  }
  if (cur.length > 1) runs.push(cur);
  return runs;
}
function lineMeters(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const la = (pts[i - 1][1] + pts[i][1]) / 2 * Math.PI / 180;
    s += Math.hypot((pts[i][0] - pts[i - 1][0]) * Math.PI / 180 * 6371000 * Math.cos(la), (pts[i][1] - pts[i - 1][1]) * Math.PI / 180 * 6371000);
  }
  return s;
}
function ringAreaM2(pts) {
  if (pts.length < 3) return 0;
  let a = 0; const k = Math.cos(pts[0][1] * Math.PI / 180);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += (p[0] * k) * q[1] - (q[0] * k) * p[1];
  }
  return Math.abs(a / 2) * (Math.PI / 180 * 6371000) ** 2;
}
function simplify(pts, tol) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], ay = pts[a][1], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L2 = dx * dx + dy * dy;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      const t = L2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / L2)) : 0;
      const ex = px - t * dx, ey = py - t * dy, d = ex * ex + ey * ey;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol * tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function flatLine(pts) { const out = []; for (const p of pts) out.push(p[0], p[1]); return out; }
function stitchRings(geoms) {
  const segs = geoms.map(toPts).filter(g => g.length >= 2);
  const rings = [];
  while (segs.length) {
    let cur = segs.shift();
    for (let guard = 0; guard < 2000; guard++) {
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

// ---------- widths (metres; world.js is 1 unit = 1 m) ----------
// 主要河川取河口級寬度(約 0.5-2.2 km);其餘 unnamed 小河以 15 m 計
const RIVER_W = {
  '濁水溪': 2156, '高屏溪': 1929, '淡水河': 1362, '大甲溪': 1248, '大安溪': 1135, '烏溪': 1248, '大肚溪': 1248,
  '曾文溪': 1135, '蘭陽溪': 1021, '花蓮溪': 953, '卑南溪': 953, '秀姑巒溪': 863, '北港溪': 817,
  '朴子溪': 726, '八掌溪': 681, '急水溪': 590, '鹽水溪': 590, '二仁溪': 590, '阿公店溪': 499,
  '東港溪': 726, '林邊溪': 681, '基隆河': 817, '大漢溪': 817, '新店溪': 681, '頭前溪': 681,
  '中港溪': 590, '後龍溪': 590, '大里溪': 545, '新虎尾溪': 499, '北勢溪': 499, '南勢溪': 499,
};
function riverWidth(name) { return RIVER_W[name] || 15; }
const ROAD_CLASSES = ['motorway', 'trunk', 'primary'];
const ROAD_TOL = 0.0012, RAIL_TOL = 0.0012, RIVER_TOL = 0.0009;

async function fetchOverpass(ql) {
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
    body: 'data=' + encodeURIComponent(ql),
  });
  if (!res.ok) throw new Error('Overpass HTTP ' + res.status + ': ' + (await res.text()).slice(0, 160));
  return res.json();
}
async function loadRaw(name, cacheDir) {
  if (cacheDir) return JSON.parse(fs.readFileSync(path.join(cacheDir, 'osm_' + name + '.json'), 'utf8').replace(/^\uFEFF/, ''));
  console.log('fetching ' + name + ' from Overpass ...');
  const j = await fetchOverpass(QUERIES[name]);
  await sleep(3000);
  return j;
}

(async () => {
  const c = process.argv.indexOf('--cache');
  const cacheDir = c >= 0 ? process.argv[c + 1] : null;
  const rawRivers = await loadRaw('rivers', cacheDir);
  const rawLakes = await loadRaw('lakes', cacheDir);
  const rawRoads = await loadRaw('roads', cacheDir);
  const rawRails = await loadRaw('rails', cacheDir);
  const stats = {};

  // ----- rivers -----
  const rivers = [];
  for (const e of rawRivers.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const name = e.tags && e.tags.name || '';
    for (const pts of clipLine(toPts(e.geometry))) {
      if (lineMeters(pts) < (name ? 0.7 : 2.5) * 1000) continue;
      const s = simplify(pts, RIVER_TOL);
      if (s.length >= 2) rivers.push([riverWidth(name), ...flatLine(s)]);
    }
  }
  stats.rivers = rivers.length;

  // ----- roads / rails -----
  const roads = { motorway: [], trunk: [], primary: [] };
  for (const e of rawRoads.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const cls = e.tags && e.tags.highway;
    if (!ROAD_CLASSES.includes(cls)) continue; // drops *_link ramps
    for (const run of clipLine(toPts(e.geometry))) {
      const pts = simplify(run, ROAD_TOL);
      if (pts.length >= 2) roads[cls].push(flatLine(pts));
    }
  }
  stats.roads = Object.fromEntries(ROAD_CLASSES.map(k => [k, roads[k].length]));
  const rails = [];
  for (const e of rawRails.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const t = e.tags || {};
    if (t.service) continue; // yard / siding / spur / crossover
    if (t.railway === 'rail' && t.usage && t.usage !== 'main' && t.usage !== 'branch') continue;
    for (const run of clipLine(toPts(e.geometry))) {
      const pts = simplify(run, RAIL_TOL);
      if (pts.length >= 2) rails.push(flatLine(pts));
    }
  }
  stats.rails = rails.length;

  // ----- lakes / reservoirs -----
  const OK_WATER = new Set(['reservoir', 'lake', 'pond', 'lagoon', 'basin', '']);
  const BAD_NAME = /港|碼頭|迴船池|航道|船渠|漁港|滯洪池|沉砂池/;
  const lakeRings = [];
  function addLake(name, ring, kind) {
    if (ring.length < 4) return;
    const a = ringAreaM2(ring);
    if (a < (kind === 'way' ? 250000 : 100000)) return;
    // strip near-duplicate closing point and simplify slightly
    const pts = ring.slice();
    if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-5) pts.pop();
    if (pts.length < 3) return;
    // drop lakes mostly outside the terrain mesh (e.g. mainland China coast caught by the bbox query)
    let cx = 0, cy = 0; for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= pts.length; cy /= pts.length;
    if (!inside(cx, cy)) return;
    // water level: lower-third of boundary samples + centroid (DEM ~280 m/px, so treat as approximate)
    const hs = pts.map(p => heightM(p[0], p[1]));
    hs.push(heightM(cx, cy));
    hs.sort((x, y) => x - y);
    const level = Math.max(0, Math.round(hs[Math.floor(hs.length * 0.35)]));
    lakeRings.push({ n: name || '', l: level, a: +(a / 1e6).toFixed(2), p: flatLine(pts.map(p => [round4(p[0]), round4(p[1])])) });
  }
  for (const e of rawLakes.elements) {
    const t = e.tags || {};
    const wtype = t.water || '';
    if (!OK_WATER.has(wtype)) continue;
    if (t.landuse === 'harbour' || t.harbour || t.natural === 'bay' || t.natural === 'strait') continue;
    if (wtype === '' && !t.name) continue;
    if (BAD_NAME.test(t.name || '')) continue;
    if (e.type === 'way' && e.geometry) {
      addLake(t.name, toPts(e.geometry), 'way');
    } else if (e.type === 'relation') {
      const outers = (e.members || []).filter(m => m.role === 'outer' && m.type === 'way' && m.geometry).map(m => m.geometry);
      for (const ring of stitchRings(outers)) addLake(t.name, ring, 'rel');
    }
  }
  lakeRings.sort((x, y) => y.a - x.a);
  stats.lakes = lakeRings.length;

  // ----- write output -----
  const out = {
    source: 'OpenStreetMap contributors', license: 'ODbL 1.0', bbox: BBOX, generated: new Date().toISOString().slice(0, 10),
    note: 'features clipped to terrain BOUNDS; lon/lat degrees WGS84; rivers=[width,lon,lat,...]; roads/rails=[[lon,lat,...]]; lakes={n,l(level m),a(km2),p:[lon,lat,...]}',
    rivers, roads, rails, lakes: lakeRings,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));
  const bytes = fs.statSync(OUT).size;
  console.log('wrote ' + path.relative(ROOT, OUT) + ' (' + (bytes / 1024).toFixed(0) + ' KB)');
  console.log(JSON.stringify(stats));
  console.log('major lakes:', lakeRings.filter(l => ['日月潭', '曾文水庫', '翡翠水庫', '石門水庫', '德基水庫', '烏山頭水庫 (珊瑚潭)', '南化水庫', '鯉魚潭水庫', '澄清湖', '龍鑾潭'].includes(l.n)).map(l => `${l.n}:${l.a}km2@${l.l}m`).join(' | '));
})().catch(e => { console.error('ERR', e.stack || e); process.exit(1); });
