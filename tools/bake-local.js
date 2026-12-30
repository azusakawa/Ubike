// bake-local.js — download real OSM detail around the start (Daan Forest Park, 1.2 km radius):
// building footprints + heights, minor roads/footpaths, parks/water, trees.
// Usage: node tools/bake-local.js [--cache <dir>]   → mapdata/local.json
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'mapdata', 'local.json');
const C = { lon: 121.5355, lat: 25.0315 }, R = 1200;
const AROUND = `around:${R},${C.lat},${C.lon}`;
const UA = 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)';
const QUERIES = {
  buildings: `[out:json][timeout:90];(way["building"](${AROUND});relation["building"](${AROUND}););out geom;`,
  roads: `[out:json][timeout:90];way["highway"~"secondary|tertiary|residential|unclassified|service|living_street|pedestrian|footway|cycleway|path|steps|track"](${AROUND});out geom;`,
  areas: `[out:json][timeout:90];(way["leisure"~"park|garden|grass|playground|pitch"](${AROUND});relation["leisure"~"park|garden"](${AROUND});way["natural"="water"](${AROUND});relation["natural"="water"](${AROUND}););out geom;`,
  trees: `[out:json][timeout:60];node["natural"="tree"](${AROUND});out;`,
  pois: `[out:json][timeout:60];(node["amenity"~"bench|waste_basket|drinking_water|bicycle_rental|fountain"](${AROUND});node["highway"="street_lamp"](${AROUND}););out;`,
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round6 = n => Math.round(n * 1e6) / 1e6;

function toPts(geom) { return (geom || []).map(p => [round6(p.lon), round6(p.lat)]); }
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
// stitch open member geometries into closed outer rings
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

// ---------- attribute parsing ----------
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
// road class codes (order fixed, keep in sync with local.js ROAD_CLASSES)
const ROAD_CLASSES = ['secondary', 'tertiary', 'residential', 'unclassified', 'service', 'living_street', 'pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track'];
const ROAD_DEFAULT_W = [20, 16, 9, 7, 4.5, 5, 6, 2.5, 2.5, 2.2, 2, 3.5];
function roadWidth(code, t) {
  const cls = ROAD_CLASSES[code];
  let w = parseLen(t.width);
  if (!(w >= 1.5 && w <= 50)) {
    const lanes = parseInt(t.lanes, 10);
    w = lanes > 0 && code <= 3 ? lanes * 3.4 + 2 : ROAD_DEFAULT_W[code];
  }
  return Math.round(Math.max(1.5, Math.min(45, w)) * 10) / 10;
}
// area codes (keep in sync with local.js AREA_KINDS)
const AREA_KINDS = ['park', 'garden', 'grass', 'playground', 'pitch', 'water'];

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
    } catch (e) { lastErr = e; console.log('  ' + url + ' failed: ' + e.message); await sleep(2000); }
  }
  throw lastErr;
}
async function loadRaw(name, cacheDir) {
  if (cacheDir && fs.existsSync(path.join(cacheDir, 'local_' + name + '.json'))) {
    return JSON.parse(fs.readFileSync(path.join(cacheDir, 'local_' + name + '.json'), 'utf8').replace(/^\uFEFF/, ''));
  }
  console.log('fetching local ' + name + ' from Overpass ...');
  const j = await fetchOverpass(QUERIES[name]);
  if (cacheDir) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(path.join(cacheDir, 'local_' + name + '.json'), JSON.stringify(j)); }
  await sleep(2500);
  return j;
}

(async () => {
  const ci = process.argv.indexOf('--cache');
  const cacheDir = ci >= 0 ? process.argv[ci + 1] : null;
  const rawBuildings = await loadRaw('buildings', cacheDir);
  const rawRoads = await loadRaw('roads', cacheDir);
  const rawAreas = await loadRaw('areas', cacheDir);
  const rawTrees = await loadRaw('trees', cacheDir);
  const rawPois = await loadRaw('pois', cacheDir);

  // ----- buildings: [height_m, lon,lat, ...] (outer ring, simplified ~0.9 m) -----
  const buildings = [];
  for (const e of rawBuildings.elements) {
    const t = e.tags || {};
    if (!t.building || t.building === 'no') continue;
    let rings = [];
    if (e.type === 'way' && e.geometry) rings = [toPts(e.geometry)];
    else if (e.type === 'relation') rings = stitchRings(relOuter(e));
    for (const ring of rings) {
      const s = simplifyRing(ring, 8e-6);
      if (s.length < 3 || ringAreaM2(s) < 8) continue;
      buildings.push([buildingHeight(t), ...flat(s)]);
    }
  }

  // ----- roads: [classCode, width_m, lon,lat, ...] -----
  const roads = [];
  for (const e of rawRoads.elements) {
    if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
    const t = e.tags || {}, code = ROAD_CLASSES.indexOf(t.highway);
    if (code < 0) continue;
    const pts = simplify(toPts(e.geometry), 6e-6);
    if (pts.length < 2 || lineMeters(pts) < 2) continue;
    roads.push([code, roadWidth(code, t), ...flat(pts)]);
  }

  // ----- areas: [kindCode, lon,lat, ...] -----
  const areas = [];
  for (const e of rawAreas.elements) {
    const t = e.tags || {};
    let kind = t.natural === 'water' ? 'water' : t.leisure;
    const kc = AREA_KINDS.indexOf(kind);
    if (kc < 0) continue;
    let rings = [];
    if (e.type === 'way' && e.geometry) rings = [toPts(e.geometry)];
    else if (e.type === 'relation') rings = stitchRings(relOuter(e));
    for (const ring of rings) {
      const s = simplifyRing(ring, 12e-6);
      if (s.length < 3 || ringAreaM2(s) < 25) continue;
      areas.push([kc, ...flat(s)]);
    }
  }

  // ----- trees: [lon, lat, ...] -----
  const trees = [];
  for (const e of rawTrees.elements) if (e.type === 'node') trees.push(round6(e.lon), round6(e.lat));

  // ----- street furniture: real OSM nodes (bench/lamp/bin/water/fountain flat [lon,lat,...]; rent [lon,lat,name,...]) -----
  const POI_KIND = { bench: 'bench', waste_basket: 'bin', drinking_water: 'water', fountain: 'fountain' };
  const pois = { bench: [], lamp: [], bin: [], water: [], rent: [], fountain: [] };
  for (const e of rawPois.elements) {
    if (e.type !== 'node') continue;
    const t = e.tags || {};
    const lon = round6(e.lon), lat = round6(e.lat);
    if (t.highway === 'street_lamp') pois.lamp.push(lon, lat);
    else if (t.amenity === 'bicycle_rental') pois.rent.push(lon, lat, t.name || t.operator || 'YouBike');
    else if (POI_KIND[t.amenity]) pois[POI_KIND[t.amenity]].push(lon, lat);
  }

  const out = {
    source: 'OpenStreetMap contributors', license: 'ODbL 1.0',
    note: 'around Daan start; buildings=[height_m,lon,lat,...]; roads=[classCode,width_m,lon,lat,...]; areas=[kindCode,lon,lat,...]; trees=[lon,lat,...]; pois={bench,lamp,bin,water,fountain:[lon,lat,...],rent:[lon,lat,name,...]}',
    center: [C.lon, C.lat], radius: R, generated: new Date().toISOString().slice(0, 10),
    roadClasses: ROAD_CLASSES, areaKinds: AREA_KINDS,
    buildings, roads, areas, trees, pois,
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log('local: buildings', buildings.length, 'roads', roads.length, 'areas', areas.length, 'trees', trees.length / 2,
    'pois', Object.entries(pois).map(([k, v]) => k + '=' + (k === 'rent' ? v.length / 3 : v.length / 2)).join(' '),
    'size', (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
})().catch(e => { console.error('ERR', e.stack); process.exit(1); });
