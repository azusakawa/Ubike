// bake-streets.js — 下載起點(大安森林公園)周邊的街道層級 OSM 向量資料,
// 供扁平化向量地圖(map.js)在街道縮放時繪製:道路(含主要道路)、河川、公園/地類、建築輪廓。
// Usage: node tools/bake-streets.js [--cache <dir>]   → mapdata/streets.json
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'mapdata', 'streets.json');
const C = { lon: 121.5355, lat: 25.0315 }, R = 3200; // 公尺
const AROUND = `around:${R},${C.lat},${C.lon}`;
const UA = 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)';
const QUERIES = {
  buildings: `[out:json][timeout:180];(way["building"](${AROUND});relation["building"](${AROUND}););out geom;`,
  roads: `[out:json][timeout:180];way["highway"~"motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|living_street|pedestrian|footway|cycleway|path|steps|track"](${AROUND});out geom;`,
  areas: `[out:json][timeout:180];(way["leisure"~"park|garden|grass|playground|pitch"](${AROUND});relation["leisure"~"park|garden"](${AROUND});way["natural"~"water|wood"](${AROUND});relation["natural"="water"](${AROUND});way["landuse"~"residential|commercial|industrial|retail|forest|cemetery"](${AROUND}););out geom;`,
  rivers: `[out:json][timeout:90];way["waterway"="river"](${AROUND});out geom;`,
};
// 河寬(公尺):與 tools/bake-osm.js RIVER_W 同步
const RIVER_W = {
  '濁水溪': 2156, '高屏溪': 1929, '淡水河': 1362, '大甲溪': 1248, '大安溪': 1135, '烏溪': 1248, '大肚溪': 1248,
  '曾文溪': 1135, '蘭陽溪': 1021, '花蓮溪': 953, '卑南溪': 953, '秀姑巒溪': 863, '北港溪': 817,
  '朴子溪': 726, '八掌溪': 681, '急水溪': 590, '鹽水溪': 590, '二仁溪': 590, '阿公店溪': 499,
  '東港溪': 726, '林邊溪': 681, '基隆河': 817, '大漢溪': 817, '新店溪': 681, '頭前溪': 681,
  '中港溪': 590, '後龍溪': 590, '大里溪': 545, '新虎尾溪': 499, '北勢溪': 499, '南勢溪': 499,
};
const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service',
  'living_street', 'pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track'];
const ROAD_DEFAULT_W = [36, 24, 16, 20, 16, 9, 7, 4.5, 5, 6, 2.5, 2.5, 2.2, 2, 3.5];
const AREA_KINDS = ['residential', 'commercial', 'industrial', 'retail', 'cemetery', 'forest', 'wood',
  'park', 'garden', 'grass', 'playground', 'pitch', 'water'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round5 = n => Math.round(n * 1e5) / 1e5;

function toPts(geom) { return (geom || []).map(p => [round5(p.lon), round5(p.lat)]); }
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
function flat(pts) { const out = []; for (const p of pts) out.push(p[0], p[1]); return out; }
function simplifyRing(ring, tol) {
  if (ring.length < 4) return ring;
  const closed = ring.concat([ring[0]]);
  const s = simplify(closed, tol);
  if (s.length > 1) s.pop();
  return s.length >= 3 ? s : ring;
}
function stitchRings(geoms) {
  const segs = geoms.map(toPts).filter(g => g.length >= 2);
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
function relOuter(e) {
  return (e.members || []).filter(m => m.type === 'way' && (m.role === 'outer' || m.role === '') && m.geometry).map(m => m.geometry);
}
function parseLen(s) {
  if (s == null) return 0;
  const m = String(s).match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  let v = parseFloat(m[1]);
  if (/ft|feet|'/.test(String(s))) v *= 0.3048;
  return v;
}
function roadWidth(code, t) {
  let w = parseLen(t.width);
  if (!(w >= 1.5 && w <= 50)) {
    const lanes = parseInt(t.lanes, 10);
    w = lanes > 0 && code <= 6 ? lanes * 3.4 + 2 : ROAD_DEFAULT_W[code];
  }
  return Math.round(Math.max(1.5, Math.min(45, w)) * 10) / 10;
}
function rows(geoms, onRing) {
  for (const k of geoms) if (k.geometry) onRing(k.geometry);
}

async function fetchOverpass(ql) {
  let lastErr;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
        body: 'data=' + encodeURIComponent(ql),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()).slice(0, 120));
      return await res.json();
    } catch (e) { lastErr = e; console.log('  ' + url + ' failed: ' + e.message); await sleep(3000); }
  }
  throw lastErr;
}
async function loadRaw(name, cacheDir) {
  const f = path.join(cacheDir, 'streets_' + name + '.json');
  if (cacheDir && fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  console.log('fetching streets ' + name + ' from Overpass ...');
  const j = await fetchOverpass(QUERIES[name]);
  if (cacheDir) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(j)); }
  await sleep(2500);
  return j;
}

(async () => {
  const ci = process.argv.indexOf('--cache');
  const cacheDir = ci >= 0 ? process.argv[ci + 1] : null;
  const rawBuildings = await loadRaw('buildings', cacheDir);
  const rawRoads = await loadRaw('roads', cacheDir);
  const rawAreas = await loadRaw('areas', cacheDir);
  const rawRivers = await loadRaw('rivers', cacheDir);

  // ----- buildings: [lon,lat, ...] outer rings (area >= 25 m², simplified ~1.5 m) -----
  const buildings = [];
  const addRing = ring => {
    const s = simplifyRing(ring, 1.4e-5);
    if (s.length < 3 || ringAreaM2(s) < 25) return;
    buildings.push(flat(s));
  };
  for (const e of rawBuildings.elements) {
    const t = e.tags || {};
    if (!t.building || t.building === 'no') continue;
    if (e.type === 'way' && e.geometry) addRing(toPts(e.geometry));
    else if (e.type === 'relation') for (const r of stitchRings(relOuter(e))) addRing(r);
  }

  // ----- roads: [classCode, width_m, lon,lat, ...] -----
  const roads = [];
  for (const e of rawRoads.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const t = e.tags || {}, code = ROAD_CLASSES.indexOf(t.highway);
    if (code < 0) continue;
    const pts = simplify(toPts(e.geometry), 2e-6);
    if (pts.length < 2 || lineMeters(pts) < 1.5) continue;
    roads.push([code, roadWidth(code, t), ...flat(pts)]);
  }

  // ----- areas: [kindCode, lon,lat, ...] (地類/綠地/水池,重疊時依 AREA_KINDS 順序由下往上) -----
  const areas = [];
  const addArea = (kind, ring) => {
    const kc = AREA_KINDS.indexOf(kind);
    if (kc < 0) return;
    const s = simplifyRing(ring, 6e-6);
    if (s.length < 3 || ringAreaM2(s) < 30) return;
    areas.push([kc, ...flat(s)]);
  };
  for (const e of rawAreas.elements) {
    const t = e.tags || {};
    const kind = t.natural === 'water' ? 'water' : (t.natural === 'wood' ? 'wood' : (t.leisure || t.landuse || t.natural));
    if (!kind) continue;
    if (e.type === 'way' && e.geometry) addArea(kind, toPts(e.geometry));
    else if (e.type === 'relation') for (const r of stitchRings(relOuter(e))) addArea(kind, r);
  }
  areas.sort((a, b) => AREA_KINDS.indexOf(a[0]) - AREA_KINDS.indexOf(b[0]));

  // ----- rivers: [width_m, lon,lat, ...] -----
  const rivers = [];
  for (const e of rawRivers.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const t = e.tags || {};
    const pts = simplify(toPts(e.geometry), 2e-6);
    if (pts.length < 2 || lineMeters(pts) < 5) continue;
    rivers.push([RIVER_W[t.name] || 15, ...flat(pts)]);
  }

  const out = {
    source: 'OpenStreetMap contributors', license: 'ODbL 1.0',
    note: 'street-level flat vector map around Daan start; buildings=[[lon,lat,...] rings]; roads=[classCode,width_m,lon,lat,...]; areas=[kindCode,lon,lat,...] sorted bottom-to-top; rivers=[width_m,lon,lat,...]',
    center: [C.lon, C.lat], radius: R, generated: new Date().toISOString().slice(0, 10),
    roadClasses: ROAD_CLASSES, areaKinds: AREA_KINDS,
    buildings, roads, areas, rivers,
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  const mb = n => (n / 1048576).toFixed(2) + ' MB';
  console.log('streets: buildings', buildings.length, mb(JSON.stringify(buildings).length), '| roads', roads.length, mb(JSON.stringify(roads).length),
    '| areas', areas.length, mb(JSON.stringify(areas).length), '| rivers', rivers.length, mb(JSON.stringify(rivers).length),
    '| total', mb(fs.statSync(OUT).size));
})().catch(e => { console.error('ERR', e.stack); process.exit(1); });
