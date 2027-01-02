// sectors.js — 900 m 世界對齊街廓管理:
//   起點 3×3 預烘種子(mapdata/sectors) + 其餘以 Overpass 執行期抓取(IndexedDB 快取),
//   玩家 1.3 km 內排隊載入、超過 2.9 km 卸載;一次一個請求,端點依序備援,失敗退避重試
import * as W from './world.js';
import { buildSector, disposeDistrict, disposeSubLayer, rebuildSub, ROAD_CLASSES as RUNTIME_RC, AREA_KINDS as RUNTIME_AK } from './district.js';
import { redrawNlscMask } from './nlsc-buildings.js';
import { unregisterOwner } from './local.js';

export const SECTOR = 900;
export const SUB = 225; // 900 m 街廓邏輯拆 4×4 子格,獨立升降級
const LOAD_R = 1300, UNLOAD_R = 1800;
const RING0_R = 250, RING1_R = 1100; // Ring 0:0–250 m 高細節;Ring 1:250 m–1.1 km 標準;1.1–1.8 km 保留;>1.8 km 卸載
const FETCH_TIMEOUT = 20000;
const CACHE_V = 1;
const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// ---- 解析器常數(與 tools/bake-sectors.js 同步) ----
const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'living_street', 'pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track'];
const ROAD_DEFAULT_W = [36, 24, 22, 16, 12, 8, 7, 4.5, 5, 6, 2.5, 2.5, 2.2, 2, 3.5];
const AREA_KINDS = ['park', 'garden', 'grass', 'playground', 'pitch', 'water', 'urban', 'forest', 'farmland'];
if (RUNTIME_RC.join() !== ROAD_CLASSES.join() || RUNTIME_AK.join() !== AREA_KINDS.join()) console.warn('sector parser constants out of sync with district.js');

// ---------- 街廓狀態 ----------
let scene = null, seedKeys = null, paused = false;
let queue = [], busyRec = null, manifestPromise = null, dbPromise = null, obsText = '';
let playerX = 0, playerZ = 0;
let maskDirty = true, maskCenterX = 0, maskCenterZ = 0;
export function markNlscMaskDirty() { maskDirty = true; }
let sectorMs = 0;
const sectors = new Map(); // key -> { key, ix, iz, state, dist, group, owner, stats, tries, retryAt, lastErr, detail, subs: Map<subKey, ring> }

// ---------- IndexedDB 快取 ----------
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(res => {
    try {
      if (!('indexedDB' in window)) return res(null);
      const rq = indexedDB.open('ubike-sectors', 1);
      rq.onupgradeneeded = () => { const db = rq.result; if (!db.objectStoreNames.contains('sectors')) db.createObjectStore('sectors'); };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
  return dbPromise;
}
async function idbGet(key) {
  const db = await openDb(); if (!db) return null;
  return new Promise(res => {
    try {
      const rq = db.transaction('sectors', 'readonly').objectStore('sectors').get('v' + CACHE_V + '_' + key);
      rq.onsuccess = () => { const v = rq.result; res(v && v.v === CACHE_V ? v.data : null); };
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
async function idbPut(key, data) {
  const db = await openDb(); if (!db) return;
  try { db.transaction('sectors', 'readwrite').objectStore('sectors').put({ v: CACHE_V, data }, 'v' + CACHE_V + '_' + key); } catch (e) { }
}

// ---------- 執行期 Overpass 抓取/解析(與 tools/bake-sectors.js 同一套規則) ----------
const round6 = n => Math.round(n * 1e6) / 1e6;
function toLL(geom) { return (geom || []).map(p => [round6(p.lon), round6(p.lat)]); }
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
const flat = pts => { const out = []; for (const p of pts) out.push(p[0], p[1]); return out; };
function simplifyRing(ring, tol) {
  if (ring.length < 4) return ring;
  const s = simplify(ring.concat([ring[0]]), tol);
  if (s.length > 1) s.pop();
  return s.length >= 3 ? s : ring;
}
function stitchRings(geoms) {
  const segs = geoms.map(toLL).filter(g => g.length >= 2);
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
const relOuter = e => (e.members || []).filter(m => m.type === 'way' && (m.role === 'outer' || m.role === '') && m.geometry).map(m => m.geometry);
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
// ---- 多邊形/線段裁切(世界公尺) ----
function clipHalf(ring, nx, nz, c) {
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
function processSector(raw, ix, iz) {
  const x0 = ix * SECTOR, z0 = iz * SECTOR, x1 = x0 + SECTOR, z1 = z0 + SECTOR;
  const buildings = [], roads = [], areas = [], trees = [];
  const pois = { bench: [], lamp: [], bin: [], water: [], rent: [], fountain: [] };
  const POI_KIND = { bench: 'bench', waste_basket: 'bin', drinking_water: 'water', fountain: 'fountain' };
  for (const e of raw.elements || []) {
    const t = e.tags || {};
    if (e.type === 'node') {
      const x = W.wx(e.lon), z = W.wz(e.lat);
      if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
      if (t.natural === 'tree') trees.push(round6(e.lon), round6(e.lat));
      else if (t.highway === 'street_lamp') pois.lamp.push(round6(e.lon), round6(e.lat));
      else if (t.amenity === 'bicycle_rental') pois.rent.push(round6(e.lon), round6(e.lat), t.name || t.operator || 'YouBike');
      else if (POI_KIND[t.amenity]) pois[POI_KIND[t.amenity]].push(round6(e.lon), round6(e.lat));
      continue;
    }
    if (t.building && t.building !== 'no') {
      let rings = [];
      if (e.type === 'way' && e.geometry) rings = [toLL(e.geometry)];
      else if (e.type === 'relation') rings = stitchRings(relOuter(e));
      for (const ring of rings) {
        const s = simplifyRing(ring, 8e-6);
        if (s.length < 3) continue;
        const wr = s.map(p => [W.wx(p[0]), W.wz(p[1])]);
        if (Math.abs(polyArea(wr)) < 8) continue;
        const c = polyCentroid(wr);
        if (c[0] < x0 || c[0] >= x1 || c[1] < z0 || c[1] >= z1) continue;
        buildings.push([buildingHeight(t), ...flat(s)]);
      }
      continue;
    }
    const rcode = ROAD_CLASSES.indexOf(t.highway);
    if (rcode >= 0 && e.type === 'way' && e.geometry && e.geometry.length >= 2) {
      const pts = simplify(toLL(e.geometry), 6e-6);
      if (pts.length < 2 || lineMeters(pts) < 2) continue;
      const wp = pts.map(p => [W.wx(p[0]), W.wz(p[1])]);
      const dense = [];
      for (let i = 0; i < wp.length - 1; i++) {
        const a = wp[i], b = wp[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(d / 30));
        for (let k = (i ? 1 : 0); k <= n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
      }
      for (const c of clipLineRect(dense, x0, z0, x1, z1)) {
        if (c.length < 2) continue;
        let len = 0; for (let i = 1; i < c.length; i++) len += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
        if (len < 2) continue;
        const ll = c.map(p => [round6(W.lonOf(p[0])), round6(W.latOf(p[1]))]);
        roads.push([rcode, roadWidth(rcode, t), ...flat(ll)]);
      }
      continue;
    }
    const ak = areaKind(t);
    if (ak && (e.type === 'way' || e.type === 'relation')) {
      let rings = [];
      if (e.type === 'way' && e.geometry) rings = [toLL(e.geometry)];
      else if (e.type === 'relation') rings = stitchRings(relOuter(e));
      for (const ring of rings) {
        const s = simplifyRing(ring, 12e-6);
        if (s.length < 3) continue;
        const wr = s.map(p => [W.wx(p[0]), W.wz(p[1])]);
        const c = clipPolyRect(wr, x0, z0, x1, z1);
        if (c.length < 3 || Math.abs(polyArea(c)) < 25) continue;
        const ll = c.map(p => [round6(W.lonOf(p[0])), round6(W.latOf(p[1]))]);
        areas.push([AREA_KINDS.indexOf(ak), ...flat(ll)]);
      }
    }
  }
  return {
    source: 'OpenStreetMap contributors', license: 'ODbL 1.0', ix, iz, x0, z0, size: SECTOR,
    roadClasses: ROAD_CLASSES, areaKinds: AREA_KINDS, buildings, roads, areas, trees, pois,
  };
}

// ---------- Overpass 抓取(端點依序備援) ----------
let lastNetErr = '';
async function fetchSector(ix, iz) {
  const x0 = ix * SECTOR, z0 = iz * SECTOR;
  const q = sectorQuery(W.latOf(z0 + SECTOR), W.lonOf(x0), W.latOf(z0), W.lonOf(x0 + SECTOR));
  let lastErr = null;
  for (const url of ENDPOINTS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT);
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': '*/*' },
        body: 'data=' + encodeURIComponent(q), signal: ctl.signal,
      });
      if (!res.ok) { lastErr = new Error('HTTP ' + res.status); continue; }
      const json = JSON.parse(await res.text());
      if (!json || !Array.isArray(json.elements)) { lastErr = new Error('unexpected Overpass response'); continue; }
      lastNetErr = '';
      return json;
    } catch (e) {
      lastErr = e;
    } finally { clearTimeout(timer); }
  }
  lastNetErr = String((lastErr && lastErr.message) || lastErr || 'failed');
  throw new Error('Overpass: ' + lastNetErr);
}

// ---------- 載入/建置/卸載 ----------
const keyOf = (ix, iz) => ix + '_' + iz;
function distToRect(x, z, ix, iz) {
  const dx = Math.max(ix * SECTOR - x, 0, x - (ix + 1) * SECTOR);
  const dz = Math.max(iz * SECTOR - z, 0, z - (iz + 1) * SECTOR);
  return Math.hypot(dx, dz);
}
// 子格中心距(玩家到 225 m 子格中心 (cx, cz) 的直線距離):決定子格所屬環(Ring 0 <=250 m、Ring 1 <=1.1 km、其餘保留)
function subDist(x, z, six, siz) {
  return Math.hypot(x - (six * SUB + SUB / 2), z - (siz * SUB + SUB / 2));
}
function sectorHasRing0(rec, x, z) {
  for (let sx = 0; sx < 4; sx++) for (let sz = 0; sz < 4; sz++)
    if (subDist(x, z, rec.ix * 4 + sx, rec.iz * 4 + sz) < RING0_R) return true;
  return false;
}
// 子格升降級:任一子格進入 Ring 0 且街廓尚未高細節時,以 detail 重建(升級一次,降級等卸載)
function upgradeSector(rec) {
  if (rec.state !== 'ready' || rec.detail || rec.upgrading) return;
  rec.upgrading = true;
  unregisterOwner(rec.owner);
  disposeDistrict(rec.group);
  const { group, stats } = buildDistrict(scene, rec.owner, rec.data, { detail: true });
  rec.group = group; rec.stats = stats; rec.detail = true; rec.upgrading = false;
  W.setSectorGlobalVisible(rec.key, true);
}
async function runSector(rec, allowNet) {
  try {
    let data = null, fromNet = false;
    if (seedKeys && seedKeys.has(rec.key)) {
      try { const r = await fetch('mapdata/sectors/s_' + rec.key + '.json'); if (r.ok) data = await r.json(); } catch (e) { }
    }
    if (!data) data = await idbGet(rec.key);
    if (!data) {
      if (!allowNet) { rec.state = 'idle'; return; }
      rec.state = 'fetching';
      data = processSector(await fetchSector(rec.ix, rec.iz), rec.ix, rec.iz);
      fromNet = true;
    }
    if (rec.dist > UNLOAD_R || !scene) { if (fromNet) idbPut(rec.key, data); sectors.delete(rec.key); return; }
    rec.state = 'building';
    const owner = 'sec_' + rec.key;
    const built = buildSector(scene, owner, data, playerX, playerZ, rec.key);
    rec.baseGroup = built.baseGroup; rec.subs = built.subs; rec.baseCtx = built.baseCtx; rec.data = data; rec.ring1 = built.ring1;
    rec.group = built.baseGroup; rec.owner = owner; rec.state = 'ready'; rec.tries = 0; rec.lastErr = null;
    W.setSectorGlobalVisible(rec.key, true); // 街廓接管後隱藏全域粗略公路/湖面(單一真相來源)
    maskDirty = true;
    if (fromNet) idbPut(rec.key, data);
    const tot = { buildings: 0, skippedNlsc: 0, arcades: 0, roads: 0, walks: 0, areas: 0, trees: 0, furniture: 0 };
    for (const s of built.subs.values()) if (s.stats) for (const k of Object.keys(tot)) tot[k] += s.stats[k] || 0;
    console.log(`sector ${rec.key}: base roads areas + ${built.subs.size} subs (ring0 ${[...built.subs.values()].filter(s => s.ring === 0).length})` + (fromNet ? ' [Overpass]' : ''));
  } catch (e) {
    rec.state = 'failed'; rec.tries = (rec.tries || 0) + 1; rec.lastErr = String((e && e.message) || e);
    rec.retryAt = performance.now() + Math.min(90000, 15000 * rec.tries);
    console.warn('sector ' + rec.key + ' failed: ' + rec.lastErr);
  }
}
function pump() {
  if (busyRec || paused || !queue.length) return;
  queue.sort((a, b) => a.dist - b.dist);
  let rec = queue.shift();
  while (rec && rec.state !== 'queued') rec = queue.shift();
  if (!rec) return;
  busyRec = rec; rec.state = 'working';
  runSector(rec, true).finally(() => { busyRec = null; });
}
function setHud(readyNear, needNear, loadingNear, failedNear) {
  const el = typeof document !== 'undefined' && document.getElementById('sectorhud');
  let text = '';
  if (loadingNear > 0) text = `載入周邊街道… ${readyNear}/${needNear}`;
  else if (failedNear > 0) text = '周邊街道暫時無法載入,稍後重試(仍可騎乘)';
  if (text === obsText) return;
  obsText = text;
  if (el) { el.textContent = text; el.style.display = text ? 'block' : 'none'; }
}

// 每幀呼叫:排入 1.3 km 內缺少的街廓、卸載 2.9 km 外的街廓、更新 HUD 並啟動下一個抓取
export function updateSectors(x, z) {
  if (!scene || !seedKeys) return;
  const t0 = performance.now();
  playerX = x; playerZ = z;
  const now = performance.now();
  // 需要的範圍
  const ix0 = Math.floor((x - LOAD_R) / SECTOR), ix1 = Math.floor((x + LOAD_R) / SECTOR);
  const iz0 = Math.floor((z - LOAD_R) / SECTOR), iz1 = Math.floor((z + LOAD_R) / SECTOR);
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const d = distToRect(x, z, ix, iz);
    if (d >= LOAD_R) continue;
    const key = keyOf(ix, iz);
    let rec = sectors.get(key);
    if (!rec) {
      rec = { key, ix, iz, state: 'idle', dist: d, group: null, owner: null, stats: null, tries: 0, retryAt: 0, lastErr: null, detail: false, data: null, subs: new Map() };
      sectors.set(key, rec);
    }
    rec.dist = d;
    if (rec.state === 'idle' || (rec.state === 'failed' && now >= rec.retryAt) || (rec.state === 'queued' && !queue.includes(rec))) {
      rec.state = 'queued'; rec.retryAt = 0; queue.push(rec);
    }
  }
  // 更新所有記錄距離,卸載過遠者
  for (const rec of [...sectors.values()]) {
    rec.dist = distToRect(x, z, rec.ix, rec.iz);
    if (rec.dist <= UNLOAD_R) continue;
    if (rec === busyRec) continue;
    if (rec.state === 'ready') {
      W.setSectorGlobalVisible(rec.key, false); // 卸載前先顯示全域公路/湖面,避免空窗
      for (const sub of rec.subs.values()) disposeSubLayer(sub.group);
      unregisterOwner(rec.owner);
      disposeDistrict(rec.baseGroup);
      sectors.delete(rec.key);
      maskDirty = true;
    } else if (rec.state !== 'working' && rec.state !== 'fetching' && rec.state !== 'building') {
      if (rec.state === 'queued') queue = queue.filter(r => r !== rec);
      sectors.delete(rec.key);
    } else if (rec.state === 'queued') queue = queue.filter(r => r !== rec);
  }
  // 佇列修剪
  if (queue.length) {
    queue = queue.filter(rec => {
      if (rec.dist <= UNLOAD_R && (rec.state === 'queued' || rec.state === 'idle')) return true;
      if (rec.state === 'queued') rec.state = 'idle';
      return false;
    });
  }
  // 三環子格狀態機:中心距 <=250 m 升級 ring0、>310 m 降級 ring1;每幀最多重建 1 個子格(離玩家最近者優先)
  let best = null, bestD = Infinity;
  for (const rec of sectors.values()) {
    if (rec.state !== 'ready' || !rec.subs) continue;
    for (const [k, sub] of rec.subs) {
      const [six, siz] = k.split('_').map(Number);
      const d = subDist(x, z, six, siz);
      const want = d <= 250 ? 0 : d > 310 ? 1 : sub.ring;
      if (want !== sub.ring && d < bestD) { best = { rec, k, sub, want, six, siz, d }; bestD = d; }
    }
  }
  if (best) {
    best.sub.group = rebuildSub(best.rec, scene, best.sub.owner, best.rec.data, best.six, best.siz, best.want, best.sub.group);
    best.sub.ring = best.want;
    maskDirty = true;
  }
  // 玩家移動超過 120 m(相對遮罩中心)時重繪遮罩;子格升降級/載入/卸載亦標記
  if (Math.hypot(x - maskCenterX, z - maskCenterZ) > 120) maskDirty = true;
  if (maskDirty) { const c = redrawNlscMask(x, z); maskCenterX = c.cx; maskCenterZ = c.cz; maskDirty = false; }
  let need = 0, ready = 0, loading = 0, failed = 0;
  for (const rec of sectors.values()) {
    if (rec.dist >= LOAD_R) continue;
    need++;
    if (rec.state === 'ready') ready++;
    else if (rec.state === 'failed') failed++;
    else loading++;
  }
  setHud(ready, need, loading, failed);
  pump();
  sectorMs = performance.now() - t0;
}

// 啟動:讀取種子清單、預載 1.3 km 內可離線載入的預烘街廓(不卡網路),再開放排隊抓取
export async function initSectors(sc, x, z) {
  scene = sc; paused = true;
  if (!manifestPromise) manifestPromise = fetch('mapdata/sectors/index.json').then(r => r.ok ? r.json() : null).catch(() => null);
  const manifest = await manifestPromise;
  seedKeys = new Set((manifest && manifest.keys) || []);
  openDb();
  updateSectors(x, z); // paused: 只建立佇列/記錄
  for (;;) {
    const cand = [...sectors.values()].filter(r => r.dist < LOAD_R && seedKeys.has(r.key) && (r.state === 'queued' || r.state === 'idle'));
    if (!cand.length) break;
    cand.sort((a, b) => a.dist - b.dist);
    const rec = cand[0];
    rec.state = 'working';
    await runSector(rec, false);
  }
  paused = false;
  updateSectors(x, z);
}

export function sectorStats() {
  let ring0Subs = 0, ring1Subs = 0;
  for (const rec of sectors.values()) {
    if (!rec.subs) continue;
    for (const sub of rec.subs.values()) { if (sub.ring === 0) ring0Subs++; else ring1Subs++; }
  }
  return { ring0Subs, ring1Subs, sectorMs };
}
// 除錯:列出所有子格 [key, centerX, centerZ, distToPlayer, ring]
export function subList() {
  const out = [];
  for (const rec of sectors.values()) {
    if (!rec.subs) continue;
    for (const [k, sub] of rec.subs) {
      const [six, siz] = k.split('_').map(Number);
      out.push([k, six * 225 + 112.5, siz * 225 + 112.5, +subDist(playerX, playerZ, six, siz).toFixed(1), sub.ring]);
    }
  }
  return out;
}
export function sectorStatus() {
  const near = [...sectors.values()].filter(r => r.dist < LOAD_R);
  const cur = near.map(r => ({ key: r.key, state: r.state, dist: Math.round(r.dist), err: r.lastErr || null, stats: r.stats || null }));
  return {
    ready: near.filter(r => r.state === 'ready').length, needed: near.length, busy: busyRec ? busyRec.key : null,
    queue: queue.length, netErr: lastNetErr, current: cur,
  };
}
