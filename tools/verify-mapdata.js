// verify-mapdata.js — sanity checks for mapdata/osm.json (run: node tools/verify-mapdata.js)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const B = { lonW: 119.53, lonE: 122.34, latN: 25.82, latS: 20.64 };
const EPS = 2e-4;
const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapdata', 'osm.json'), 'utf8'));
let errors = 0;
const fail = msg => { console.error('FAIL: ' + msg); errors++; };
const inB = (lon, lat) => lon >= B.lonW - EPS && lon <= B.lonE + EPS && lat >= B.latS - EPS && lat <= B.latN + EPS;
const lineM = pts => { let s = 0; for (let i = 2; i < pts.length; i += 2) { const la = (pts[i - 1] + pts[i + 1]) / 2; s += Math.hypot((pts[i] - pts[i - 2]) * 111320 * Math.cos(la * Math.PI / 180), (pts[i + 1] - pts[i - 1]) * 111320); } return s; };
const ringAreaKm2 = pts => { let a = 0, n = pts.length; const k = Math.cos(pts[1] * Math.PI / 180); for (let i = 0; i < n; i += 2) { const j = (i + 2) % n; a += pts[i] * k * pts[j + 1] - pts[j] * k * pts[i + 1]; } return Math.abs(a / 2) * (Math.PI / 180 * 6371000) ** 2 / 1e6; };

// ---- rivers: [width_m, lon, lat, ...]
let riverKm = 0;
if (!Array.isArray(d.rivers) || d.rivers.length < 100) fail('rivers missing/short');
for (const r of d.rivers) {
  if (!(r[0] >= 5 && r[0] <= 3000)) { fail('river width(m) ' + r[0]); break; }
  if ((r.length - 1) % 2 || r.length < 5) { fail('river shape'); break; }
  for (let i = 1; i < r.length; i += 2) if (!Number.isFinite(r[i]) || !Number.isFinite(r[i + 1]) || !inB(r[i], r[i + 1])) { fail('river coord ' + r[i] + ',' + r[i + 1]); i = r.length; break; }
  riverKm += lineM(r.slice(1)) / 1000;
}
console.log('rivers:', d.rivers.length, 'ways,', riverKm.toFixed(0), 'km');

// ---- roads / rails
let roadWays = 0, roadKm = 0;
for (const cls of ['motorway', 'trunk', 'primary']) {
  const list = (d.roads || {})[cls];
  if (!Array.isArray(list) || !list.length) { fail('roads.' + cls + ' missing'); continue; }
  for (const f of list) {
    if (f.length < 4 || f.length % 2) { fail('road shape ' + cls); break; }
    for (let i = 0; i < f.length; i += 2) if (!Number.isFinite(f[i]) || !Number.isFinite(f[i + 1]) || !inB(f[i], f[i + 1])) { fail(cls + ' coord ' + f[i] + ',' + f[i + 1]); i = f.length; break; }
    roadWays++; roadKm += lineM(f) / 1000;
  }
  console.log('roads.' + cls + ':', list.length);
}
console.log('total road ways:', roadWays, roadKm.toFixed(0), 'km');
let railKm = 0;
for (const f of d.rails || []) {
  if (f.length < 4 || f.length % 2) { fail('rail shape'); break; }
  for (let i = 0; i < f.length; i += 2) if (!Number.isFinite(f[i]) || !Number.isFinite(f[i + 1]) || !inB(f[i], f[i + 1])) { fail('rail coord ' + f[i] + ',' + f[i + 1]); i = f.length; break; }
  railKm += lineM(f) / 1000;
}
console.log('rails:', (d.rails || []).length, 'ways,', railKm.toFixed(0), 'km');

// ---- lakes: need DEM to check level is not above the surrounding terrain
const hmBuf = fs.readFileSync(path.join(ROOT, 'terrain', 'heightmap.bin'));
const HM_W = 1152, HM_H = 2176, WM_X0 = 851 * 256, WM_Y0 = 435 * 256, WM_PX = 262144;
const HM = new Float32Array(hmBuf.buffer, hmBuf.byteOffset + 8, HM_W * HM_H);
function heightM(lon, lat) {
  const X = (lon + 180) / 360 * WM_PX, s = Math.sin(lat * Math.PI / 180), Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WM_PX;
  const gx = Math.max(0, Math.min(HM_W - 1, (X - WM_X0) / 2)), gy = Math.max(0, Math.min(HM_H - 1, (Y - WM_Y0) / 2));
  const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0, x1 = Math.min(x0 + 1, HM_W - 1), y1 = Math.min(y0 + 1, HM_H - 1);
  return HM[y0 * HM_W + x0] * (1 - fx) * (1 - fy) + HM[y0 * HM_W + x1] * fx * (1 - fy) + HM[y1 * HM_W + x0] * (1 - fx) * fy + HM[y1 * HM_W + x1] * fx * fy;
}
if (!Array.isArray(d.lakes) || d.lakes.length < 20) fail('lakes missing/short');
let lakeKm2 = 0; const named = new Map();
for (const L of d.lakes) {
  if (!L.p || L.p.length < 6 || L.p.length % 2) { fail('lake ring ' + L.n); continue; }
  if (!(L.l >= 0 && L.l <= 4000)) fail('lake level ' + L.n + ' ' + L.l);
  for (let i = 0; i < L.p.length; i += 2) if (!Number.isFinite(L.p[i]) || !Number.isFinite(L.p[i + 1]) || !inB(L.p[i], L.p[i + 1])) { fail('lake coord ' + L.n); break; }
  const a = ringAreaKm2(L.p);
  if (a < 0.05) fail('lake tiny ' + L.n + ' ' + a.toFixed(3));
  if (L.a && Math.abs(a - L.a) > Math.max(0.15, L.a * 0.25)) fail('lake area mismatch ' + L.n + ' ' + a.toFixed(2) + ' vs ' + L.a);
  let maxH = 0; for (let i = 0; i < L.p.length; i += 2) maxH = Math.max(maxH, heightM(L.p[i], L.p[i + 1]));
  if (L.l > maxH + 150) fail('lake level above rim ' + L.n + ' ' + L.l + ' > ' + maxH.toFixed(0));
  lakeKm2 += a; if (L.n) named.set(L.n, (named.get(L.n) || 0) + a);
}
console.log('lakes:', d.lakes.length, 'polygons,', lakeKm2.toFixed(1), 'km2');
const major = ['日月潭', '曾文水庫', '翡翠水庫', '烏山頭水庫 (珊瑚潭)', '石門水庫', '南化水庫', '鯉魚潭水庫', '德基水庫'];
for (const n of major) {
  const hit = d.lakes.find(L => L.n === n);
  if (!hit) fail('missing major lake ' + n); else console.log('  ' + n + ': ' + hit.a + ' km2 @ ' + hit.l + ' m');
}
if (!d.source || !/OpenStreetMap/.test(d.source)) fail('missing OSM attribution');

if (errors) { console.error(errors + ' check(s) failed'); process.exit(1); }
console.log('OK');
