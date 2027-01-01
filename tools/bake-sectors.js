// bake-sectors.js — bake 900 m OSM district sectors around the start (Daan) for offline seed
// Usage: node tools/bake-sectors.js [--cache <dir>] [--center lon,lat] [--half N] [--out <dir>]
// Output: mapdata/sectors/s_<ix>_<iz>.json  (same canonical format the runtime sector parser produces)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'mapdata', 'sectors');
const KX = 102141.035, KY = 110751.056, LON0 = 120.0, LAT0 = 25.8;
const wx = lon => (lon - LON0) * KX, wz = lat => (LAT0 - lat) * KY;
const lonOf = x => x / KX + LON0, latOf = z => LAT0 - z / KY;
const SECTOR = 900;
const UA = 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round6 = n => Math.round(n * 1e6) / 1e6;
const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// road class codes (keep in sync with district.js ROAD_CLASSES)
const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'living_street', 'pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track'];
const ROAD_DEFAULT_W = [36, 24, 22, 16, 12, 8, 7, 4.5, 5, 6, 2.5, 2.5, 2.2, 2, 3.5];
// area kinds (keep in sync with district.js AREA_KINDS)
const AREA_KINDS = ['park', 'garden', 'grass', 'playground', 'pitch', 'water', 'urban', 'forest', 'farmland'];

function toPts(geom) { return (geom || []).map(p => [round6(p.lon), round6(p.lat)]); }
function lineMeters(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const la = (pts[i - 1][1] + pts[i][1]) / 2 * Math.PI / 180;
    s += Math.hypot((pts[i][0] - pts[i - 1][0]) * Math.PI / 180 * 6371000 * Math.cos(la), (pts[i][1] - pts[i - 1][1]) * Math.PI / 180 * 6371000);
  }
  return s;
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
function buildingHeight(t) {
  let h = parseLen(t.height);
  if (!(h >= 2.5 && h <= 250)) {
    const lv = parseFloat(t['building:levels']);
    h = lv > 0 ? lv * 3.2 + 0.6 : 9;
  }
  return Math.round(Math.max(3, Math.min(180, h)) * 10) / 10;
}
function roadWidth(code, t) {
  let w = parseLen(t.width);
  if (!(w >= 1.5 && w <= 60)) {
    const lanes = parseInt(t.lanes, 10);
    w = lanes > 0 && code <= 7 ? lanes * 3.4 + 2 : ROAD_DEFAULT_W[code];
  }
  return Math.round(Math.max(1.5, Math.min(60, w)) * 10) / 10;
}
function areaKind(t) {
  if (t.natural === 'water') return 'water';
  if (t.natural === 'wood' || t.natural === 'scrub' || t.landuse === 'forest') return 'forest';
  const lu = t.landuse;
  if (lu === 'grass' || lu === 'meadow' || lu === 'village_green' || lu === 'recreation_ground') return 'grass';
  if (lu === 'farmland' || lu === 'farmyard' || lu === 'orchard' || lu === 'allotments' || lu === 'vineyard') return 'farmland';
  if (lu === 'residential' || lu === 'commercial' || lu === 'industrial' || lu === 'retail' || lu === 'construction') return 'urban';
  const l = t.leisure;
  if (l === 'park' || l === 'garden' || l === 'grass' || l === 'playground' || l === 'pitch') return l;
  return null;
}

// ---- clipping in world metres ----
function clipHalf(ring, nx, nz, c) { // keep nx*x + nz*z <= c  (ring: [[x,z],...])
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const dp = nx * p[0] + nz * p[1] - c, dq = nx * q[0] + nz * q[1] - c;
    if (dp <= 0) out.push(p);
    if ((dp < 0) !== (dq < 0)) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
function clipPolyRect(ring, x0, z0, x1, z1) {
  let r = ring;
  r = clipHalf(r, -1, 0, -x0); r = clipHalf(r, 1, 0, x1);
  r = clipHalf(r, 0, -1, -z0); r = clipHalf(r, 0, 1, z1);
  const out = [];
  for (const p of r) { const l = out[out.length - 1]; if (!l || Math.hypot(l[0] - p[0], l[1] - p[1]) > 0.02) out.push(p); }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.02) out.pop();
  return out;
}
function clipLineRect(pts, x0, z0, x1, z1) {
  const out = []; let cur = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], dx = pts[i + 1][0] - ax, dz = pts[i + 1][1] - az;
    let t0 = 0, t1 = 1, ok = true;
    const pq = [[-dx, ax - x0], [dx, x1 - ax], [-dz, az - z0], [dz, z1 - az]];
    for (const [p, q] of pq) {
      if (Math.abs(p) < 1e-9) { if (q < 0) { ok = false; break; } }
      else { const r = q / p; if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; } }
    }
    if (!ok) { cur = null; continue; }
    const A = [ax + dx * t0, az + dz * t0], B = [ax + dx * t1, az + dz * t1];
    if (cur && Math.hypot(cur[cur.length - 1][0] - A[0], cur[cur.length - 1][1] - A[1]) < 0.05) cur.push(B);
    else { cur = [A, B]; out.push(cur); }
  }
  return out;
}
function polyArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
function polyCentroid(ring) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-6) { let sx = 0, sz = 0; for (const p of ring) { sx += p[0]; sz += p[1]; } return [sx / ring.length, sz / ring.length]; }
  return [cx / (3 * a), cz / (3 * a)];
}

function sectorQuery(south, west, north, east) {
  const BB = `${south},${west},${north},${east}`;
  return `[out:json][timeout:90];(way["building"](${BB});relation["building"](${BB});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|living_street|pedestrian|footway|cycleway|path|steps|track)$"](${BB});way["leisure"~"^(park|garden|grass|playground|pitch)$"](${BB});relation["leisure"~"^(park|garden)$"](${BB});way["natural"~"^(water|wood|scrub)$"](${BB});relation["natural"="water"](${BB});way["landuse"~"^(residential|commercial|industrial|retail|construction|grass|meadow|forest|farmland|farmyard|orchard|allotments|vineyard|recreation_ground|village_green)$"](${BB});node["natural"="tree"](${BB});node["amenity"~"^(bench|waste_basket|drinking_water|bicycle_rental|fountain)$"](${BB});node["highway"="street_lamp"](${BB}););out geom;`;
}
async function fetchOverpass(ql) {
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Accept': '*/*' },
        body: 'data=' + encodeURIComponent(ql),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()).slice(0, 100));
      return await res.json();
    } catch (e) { lastErr = e; console.log('  ' + url.split('/')[2] + ' failed: ' + e.message); await sleep(3000); }
  }
  throw lastErr;
}

function processSector(raw, ix, iz) {
  const x0 = ix * SECTOR, z0 = iz * SECTOR, x1 = x0 + SECTOR, z1 = z0 + SECTOR;
  const lonW = lonOf(x0), lonE = lonOf(x1), latN = latOf(z0), latS = latOf(z1);
  const buildings = [], roads = [], areas = [], trees = [], pois = { bench: [], lamp: [], bin: [], water: [], rent: [], fountain: [] };
  const POI_KIND = { bench: 'bench', waste_basket: 'bin', drinking_water: 'water', fountain: 'fountain' };
  for (const e of raw.elements || []) {
    const t = e.tags || {};
    if (e.type === 'node') {
      const x = wx(e.lon), z = wz(e.lat);
      if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
      if (t.natural === 'tree') trees.push(round6(e.lon), round6(e.lat));
      else if (t.highway === 'street_lamp') pois.lamp.push(round6(e.lon), round6(e.lat));
      else if (t.amenity === 'bicycle_rental') pois.rent.push(round6(e.lon), round6(e.lat), t.name || t.operator || 'YouBike');
      else if (POI_KIND[t.amenity]) pois[POI_KIND[t.amenity]].push(round6(e.lon), round6(e.lat));
      continue;
    }
    if (t.building && t.building !== 'no') {
      let rings = [];
      if (e.type === 'way' && e.geometry) rings = [toPts(e.geometry)];
      else if (e.type === 'relation') rings = stitchRings(relOuter(e));
      for (const ring of rings) {
        const s = simplifyRing(ring, 8e-6);
        if (s.length < 3) continue;
        const wr = s.map(p => [wx(p[0]), wz(p[1])]);
        if (Math.abs(polyArea(wr)) < 8) continue;
        const c = polyCentroid(wr);
        if (c[0] < x0 || c[0] >= x1 || c[1] < z0 || c[1] >= z1) continue; // 以形心歸屬街廓
        buildings.push([buildingHeight(t), ...flat(s)]);
      }
      continue;
    }
    const rcode = ROAD_CLASSES.indexOf(t.highway);
    if (rcode >= 0 && e.type === 'way' && e.geometry && e.geometry.length >= 2) {
      const pts = simplify(toPts(e.geometry), 6e-6);
      if (pts.length < 2 || lineMeters(pts) < 2) continue;
      const wp = pts.map(p => [wx(p[0]), wz(p[1])]);
      // 每段先細分到 ≤ 30 m 再裁切,避免長直線在邊界被切斷後端點落在格外
      const dense = [];
      for (let i = 0; i < wp.length - 1; i++) {
        const a = wp[i], b = wp[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(d / 30));
        for (let k = (i ? 1 : 0); k <= n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
      }
      for (const c of clipLineRect(dense, x0, z0, x1, z1)) {
        if (c.length < 2) continue;
        let len = 0; for (let i = 1; i < c.length; i++) len += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
        if (len < 2) continue;
        const ll = c.map(p => [round6(lonOf(p[0])), round6(latOf(p[1]))]);
        roads.push([rcode, roadWidth(rcode, t), ...flat(ll)]); // 每個裁切片段各自一條(不跨缺口相連)
      }
      continue;
    }
    const ak = areaKind(t);
    if (ak && (e.type === 'way' || e.type === 'relation')) {
      let rings = [];
      if (e.type === 'way' && e.geometry) rings = [toPts(e.geometry)];
      else if (e.type === 'relation') rings = stitchRings(relOuter(e));
      for (const ring of rings) {
        const s = simplifyRing(ring, 12e-6);
        if (s.length < 3) continue;
        const wr = s.map(p => [wx(p[0]), wz(p[1])]);
        for (const c of [clipPolyRect(wr, x0, z0, x1, z1)]) {
          if (c.length < 3 || Math.abs(polyArea(c)) < 25) continue;
          const ll = c.map(p => [round6(lonOf(p[0])), round6(latOf(p[1]))]);
          areas.push([AREA_KINDS.indexOf(ak), ...flat(ll)]);
        }
      }
    }
  }
  return {
    source: 'OpenStreetMap contributors', license: 'ODbL 1.0',
    ix, iz, x0, z0, size: SECTOR, generated: new Date().toISOString().slice(0, 10),
    roadClasses: ROAD_CLASSES, areaKinds: AREA_KINDS,
    buildings, roads, areas, trees, pois,
    _bbox: [latS, lonW, latN, lonE],
  };
}

(async () => {
  let cacheDir = null, center = [121.5355, 25.0315], half = 1, outDir = OUT_DIR;
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--cache') cacheDir = process.argv[++i];
    else if (a === '--center') center = process.argv[++i].split(',').map(Number);
    else if (a === '--half') half = parseInt(process.argv[++i], 10);
    else if (a === '--out') outDir = process.argv[++i];
  }
  fs.mkdirSync(outDir, { recursive: true });
  const cix = Math.floor(wx(center[0]) / SECTOR), ciz = Math.floor(wz(center[1]) / SECTOR);
  for (let ix = cix - half; ix <= cix + half; ix++) for (let iz = ciz - half; iz <= ciz + half; iz++) {
    const outPath = path.join(outDir, `s_${ix}_${iz}.json`);
    const cacheFile = cacheDir ? path.join(cacheDir, `sector_${ix}_${iz}.json`) : null;
    let raw;
    if (cacheFile && fs.existsSync(cacheFile)) raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8').replace(/^\uFEFF/, ''));
    else {
      const x0 = ix * SECTOR, z0 = iz * SECTOR;
      const q = sectorQuery(latOf(z0 + SECTOR), lonOf(x0), latOf(z0), lonOf(x0 + SECTOR));
      console.log(`fetching sector ${ix},${iz} ...`);
      raw = await fetchOverpass(q);
      if (cacheFile) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(raw)); }
      await sleep(2500);
    }
    const out = processSector(raw, ix, iz);
    const meta = out._bbox; delete out._bbox;
    fs.writeFileSync(outPath, JSON.stringify(out));
    console.log(`sector ${ix},${iz}: bld ${out.buildings.length} roads ${out.roads.length} areas ${out.areas.length} trees ${out.trees.length / 2} size ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB bbox ${meta.map(v => v.toFixed(5)).join(',')}`);
  }
  // 種子清單(執行期先用本機檔,其餘街廓才向 Overpass 抓取)
  const keys = [];
  for (const f of fs.readdirSync(outDir)) { const m = f.match(/^s_(-?\d+)_(-?\d+)\.json$/); if (m) keys.push(m[1] + '_' + m[2]); }
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ sector: SECTOR, keys }));
  console.log('index:', keys.length, 'seed sectors');
})().catch(e => { console.error('ERR', e.stack); process.exit(1); });
