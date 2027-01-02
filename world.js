// world.js — 真實 DEM 地形 + 真實 OSM 3D 地圖資料(河川/湖泊/公路/鐵路/生態)
// DEM: Mapzen Terrarium z10 瓦片 (153 張) → 2× 降採樣 → terrain/heightmap.bin
import * as THREE from 'three';
import { terrainMaterial, waterMaterial, roadMaterial } from './surfaces.js';

// ---------- DEM(1152×2176 Float32LE,單位:公尺) ----------
// 格式:[0..3] 寬(Uint32LE) [4..7] 高(Uint32LE) [8..] 海拔(公尺),row-major
const HM_W = 1152, HM_H = 2176;
const WM_X0 = 851 * 256, WM_Y0 = 435 * 256; // z10 Web Mercator 像素原點
const WM_PX = 262144;                      // z10 總像素(2^10 × 256)
let hm = null;

export async function loadDEM() {
  const buf = await (await fetch('terrain/heightmap.bin')).arrayBuffer();
  const dv = new DataView(buf);
  const w = dv.getUint32(0, true), h = dv.getUint32(4, true);
  if (w !== HM_W || h !== HM_H) console.warn('heightmap size mismatch', w, h, 'expected', HM_W, HM_H);
  hm = new Float32Array(buf, 8, HM_W * HM_H);
}

function g(px, py) {
  px = px < 0 ? 0 : px > HM_W - 1 ? HM_W - 1 : px;
  py = py < 0 ? 0 : py > HM_H - 1 ? HM_H - 1 : py;
  return hm[py * HM_W + px];
}

export function heightM(lon, lat) {
  if (!hm) return 0;
  const X = (lon + 180) / 360 * WM_PX;
  const s = Math.sin(lat * Math.PI / 180);
  const Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WM_PX;
  const px = (X - WM_X0) / 2, py = (Y - WM_Y0) / 2;
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  return g(x0, y0) * (1 - fx) * (1 - fy) + g(x0 + 1, y0) * fx * (1 - fy) +
    g(x0, y0 + 1) * (1 - fx) * fy + g(x0 + 1, y0 + 1) * fx * fy;
}

// ---------- 真實 OSM 向量資料(mapdata/osm.json,由 tools/bake-osm.js 產生) ----------
let mapData = { rivers: [], roads: { motorway: [], trunk: [], primary: [] }, rails: [], lakes: [] };
let lakeIndex = null;
// 全島都市範圍(OSM place 節點圓盤,mapdata/urban.json):用於地形水泥灰鋪面
let urbanCells = null, urbanPlaces = null;
function buildUrbanIndex() {
  urbanCells = new Map(); urbanPlaces = [];
  if (!urbanIndex) return;
  const arr = urbanIndex.places || [];
  const key = (cx, cz) => cx * 65536 + cz;
  for (let i = 0; i + 2 < arr.length; i += 3) {
    const lon = arr[i], lat = arr[i + 1], r = arr[i + 2], id = urbanPlaces.length;
    urbanPlaces.push(lon, lat, r);
    // 圓盤 bbox(經緯度)覆蓋的 0.1° 格
    const dLat = r / KY, dLon = r / (KX * Math.cos(lat * Math.PI / 180) * 0.97);
    const cx0 = Math.floor((lon - dLon) / 0.1), cx1 = Math.floor((lon + dLon) / 0.1);
    const cz0 = Math.floor((lat - dLat) / 0.1), cz1 = Math.floor((lat + dLat) / 0.1);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const k = key(cx, cz); let a = urbanCells.get(k);
      if (!a) urbanCells.set(k, a = []);
      a.push(id);
    }
  }
}
let urbanIndex = null;
function inUrban(lon, lat) {
  if (!urbanCells) return false;
  const list = urbanCells.get(Math.floor(lon / 0.1) * 65536 + Math.floor(lat / 0.1));
  if (!list) return false;
  for (const id of list) {
    const o = id * 3, dx = (lon - urbanPlaces[o]) * KX, dz = (lat - urbanPlaces[o + 1]) * KY, r = urbanPlaces[o + 2];
    if (dx * dx + dz * dz <= r * r) return true;
  }
  return false;
}

// 全島 OSM 地覆柵格(mapdata/landcover.bin, tools/bake-landcover.js):與地形網格同範圍、row-major 由南到北
let lcGrid = null, lcW = 0, lcH = 0, lcNames = null;
// 地覆色盤(sRGB);farmland/urban 由 n 噪聲混色;色調與 district.js 的草地/森林/都市鋪面對齊,消除街廓邊界色塊落差
const LC_RGB = {
  forest: [0.20, 0.40, 0.18], scrub: [0.36, 0.42, 0.25], grass: [0.44, 0.54, 0.28],
  park: [0.34, 0.52, 0.26], sports: [0.36, 0.54, 0.30], cemetery: [0.43, 0.47, 0.39],
  military: [0.34, 0.42, 0.25], rock: [0.50, 0.47, 0.42], sand: [0.72, 0.67, 0.52],
  wetland: [0.28, 0.40, 0.33], water: [0.10, 0.27, 0.40],
};
async function loadLandcover() {
  try {
    const resp = await fetch('mapdata/landcover.bin');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (buf.length < 10 || buf[0] !== 0x4c || buf[1] !== 0x4b || buf[2] !== 0x43 || buf[3] !== 0x31) throw new Error('bad header');
    const dv = new DataView(buf.buffer, buf.byteOffset);
    const w = dv.getUint16(4, true), h = dv.getUint16(6, true), nl = dv.getUint16(8, true);
    const names = new TextDecoder().decode(buf.subarray(10, 10 + nl)).split(',');
    const out = new Uint8Array(w * h);
    let i = 10 + nl, o = 0;
    while (i < buf.length) {
      const v = buf[i++]; let n = 0, sh = 0, b;
      do { b = buf[i++]; n |= (b & 127) << sh; sh += 7; } while (b & 128);
      out.fill(v, o, o + n); o += n;
    }
    if (o !== w * h) throw new Error('RLE size ' + o + ' != ' + w * h);
    lcW = w; lcH = h; lcNames = names; lcGrid = out;
    console.log('OSM landcover: ' + w + '×' + h + ', classes=' + (names.length - 1));
  } catch (e) {
    console.warn('OSM landcover unavailable, terrain keeps procedural cover:', e.message);
  }
}
export async function loadMapData() {
  try {
    const resp = await fetch('mapdata/osm.json');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    mapData = await resp.json();
  } catch (e) {
    console.warn('OSM map data unavailable, 3D rivers/roads/lakes skipped:', e.message);
  }
  lakeIndex = null;
  urbanIndex = null;
  try {
    const resp = await fetch('mapdata/urban.json');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    urbanIndex = await resp.json();
  } catch (e) {
    console.warn('urban mask unavailable, terrain keeps rural tints:', e.message);
  }
  await loadLandcover();
  buildUrbanIndex();
  const r = mapData.roads || {};
  console.log('OSM map data: ' + mapData.rivers.length + ' river ways, ' + mapData.lakes.length + ' lakes, ' +
    ['motorway', 'trunk', 'primary'].map(k => (r[k] || []).length).reduce((a, b) => a + b, 0) + ' road ways, ' +
    mapData.rails.length + ' rail ways');
  return mapData;
}

export function getMapData() { return mapData; }

// ---------- 世界座標系(1 世界單位 = 1 公尺,水平垂直皆 1:1) ----------
// 等距圓柱投影,以台灣中心緯度 23.5°N 的 WGS84 公尺/度為基準
export const LON0 = 120.0, LAT0 = 25.8;
export const KX = 102141.035, KY = 110751.056; // WGS84 每度公尺數 @ 23.5°N
export const V_SCALE = 1;
export const wx = lon => (lon - LON0) * KX;
export const wz = lat => (LAT0 - lat) * KY;
export const lonOf = x => x / KX + LON0;
export const latOf = z => LAT0 - z / KY;
export const BOUNDS = { lonW: 119.53, lonE: 122.34, latN: 25.82, latS: 20.64 };
// 當地緯度的真實 WGS84 每度公尺數,用於速度/里程換算(投影誤差 ≤2.4%)
export function metersPerDeg(lat) {
  const s = Math.sin(lat * Math.PI / 180), w = Math.sqrt(1 - 0.00669437999014 * s * s);
  return [6378137 * Math.cos(lat * Math.PI / 180) * Math.PI / 180 / w,
    6378137 * (1 - 0.00669437999014) * Math.PI / 180 / (w * w * w)];
}
let TG = null, TX = 0, TY = 0; // 地形網格高度(公尺),layout: iy=0 南 → iy=TY 北;row stride = TX+1

// 與 buildTerrain 網格三角形完全一致的高度插值,讓自行車/地標/緯帶貼合渲染地形
export function heightAt(x, z) {
  const lon = lonOf(x), lat = latOf(z);
  if (!TG) return heightM(lon, lat) * V_SCALE;
  const u = Math.max(0, Math.min(1, (lon - BOUNDS.lonW) / (BOUNDS.lonE - BOUNDS.lonW)));
  const v = Math.max(0, Math.min(1, (lat - BOUNDS.latS) / (BOUNDS.latN - BOUNDS.latS)));
  const S = TX, T = TY, RX = S + 1;
  const gx = Math.min(S, u * S), gy = Math.min(T, v * T);
  const ix = Math.min(S - 1, Math.floor(gx)), iy = Math.min(T - 1, Math.floor(gy));
  const fx = gx - ix, fy = gy - iy;
  const a = TG[iy * RX + ix], b = TG[(iy + 1) * RX + ix];
  const c = TG[(iy + 1) * RX + ix + 1], d = TG[iy * RX + ix + 1];
  const m = fx + fy <= 1 ? a + (d - a) * fx + (b - a) * fy : c + (b - c) * (1 - fx) + (d - c) * (1 - fy);
  return m * V_SCALE;
}

// ---------- 湖泊輔助 ----------
function pointInRing(lon, lat, flat) {
  let inside = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const xi = flat[i], yi = flat[i + 1], xj = flat[j], yj = flat[j + 1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function getLakeIndex() {
  if (lakeIndex) return lakeIndex;
  lakeIndex = (mapData.lakes || []).map(L => {
    let minLon = 1e9, maxLon = -1e9, minLat = 1e9, maxLat = -1e9;
    for (let i = 0; i < L.p.length; i += 2) {
      minLon = Math.min(minLon, L.p[i]); maxLon = Math.max(maxLon, L.p[i]);
      minLat = Math.min(minLat, L.p[i + 1]); maxLat = Math.max(maxLat, L.p[i + 1]);
    }
    return { minLon, maxLon, minLat, maxLat, level: L.l || 0, p: L.p };
  });
  return lakeIndex;
}
function lakeLevelAt(x, z) {
  const idx = getLakeIndex();
  if (!idx.length) return -Infinity;
  const lon = lonOf(x), lat = latOf(z);
  for (const L of idx) {
    if (lon >= L.minLon && lon <= L.maxLon && lat >= L.minLat && lat <= L.maxLat && pointInRing(lon, lat, L.p)) {
      return L.level * V_SCALE;
    }
  }
  return -Infinity;
}
function surfaceY(x, z, deck) {
  let h = heightAt(x, z);
  if (deck) {
    const lv = lakeLevelAt(x, z);
    if (lv > -Infinity) h = Math.max(h, lv + 0.12);
  }
  return h;
}

// ---------- 地形網格 ----------
// 以下顏色代碼皆以 sRGB 撰寫(設計工具所見);Three.js 頂點色為線性,寫入前轉換
const s2l = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const srgb = a => a.map(s2l);

// ---------- 地覆變化 ----------
// OSM 土地-util 多邊形全島fetch需30-70MB(都會區0.1°框即2.3MB),且在370m/格下僅成粗塊;
// 改以海拔+坡度+位置的多倍频値-noise 直接產生地覆色塊,避免巨量下載
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) { // 値-noise,bilinear smooth
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, oct) { // multi-octave fractal noise,回傳 [0,1]
  let v = 0, amp = 0.5, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) { v += amp * vnoise(x * f, y * f); tot += amp; amp *= 0.5; f *= 2.1; }
  return v / tot;
}
// 地覆色盤(以海拔/坡度/位置變化):較前版加入橄榄/枯黄/灰調,避免全綠單色
const LANDCOVER = {
  paddy:  [0.48, 0.64, 0.20], // 稻田( Growing season亮綠)
  field:  [0.52, 0.50, 0.26], // 旱田/剛收割(橄榄黄绿)
  grass:  [0.44, 0.52, 0.28], // 草原/牧地
  forest: [0.12, 0.32, 0.14], // 森林深綠
  scrub:  [0.36, 0.40, 0.24], // 灌叢
  dry:    [0.56, 0.50, 0.30], // 乾季枯黃
  rock:   [0.48, 0.46, 0.43], // 裸岩
  urban:  [0.52, 0.52, 0.50], // 都市灰(低海拔平緩)
};
function baseTerrainColor(m) {
  if (m < 0) return [0.08, 0.24, 0.42];          // 海床
  if (m < 50) return [0.52, 0.66, 0.38];         // 平原
  if (m < 300) return [0.38, 0.58, 0.30];        // 丘陵/台地
  if (m < 1200) return [0.20, 0.43, 0.22];       // 森林
  if (m < 2200) return [0.32, 0.37, 0.25];       // 霧林帶
  if (m < 3000) return [0.44, 0.42, 0.36];       // 高山岩地
  if (m < 3550) return [0.64, 0.62, 0.60];       // 高山裸岩
  return [0.93, 0.94, 0.97];                     // 雪線以上
}

// 真實 OSM 地覆 → 地形色;高海拔漸淡回依海拔的山帶色,陡坡混向裸岩
function landcoverColor(cls, m, n, slope) {
  let c;
  if (cls === 'urban') { const v = 0.60 + 0.08 * n; c = [v + 0.015, v + 0.015, v]; }
  else if (cls === 'farmland') {
    const p = n > 0.5 ? LANDCOVER.paddy : LANDCOVER.field, f = 0.88 + 0.2 * n;
    c = [p[0] * f, p[1] * f, p[2] * f];
  } else if (cls === 'water') c = [0.10 + 0.02 * n, 0.27 + 0.03 * n, 0.42 + 0.03 * n];
  else {
    const b = LC_RGB[cls] || LANDCOVER.grass, f = 0.86 + 0.28 * n;
    c = [b[0] * f, b[1] * f, b[2] * f];
  }
  if (cls === 'water') return c;
  const hi = Math.max(0, Math.min(0.85, (m - 1900) / 1500));
  if (hi > 0) {
    const bc = baseTerrainColor(m);
    c = [c[0] + (bc[0] - c[0]) * hi, c[1] + (bc[1] - c[1]) * hi, c[2] + (bc[2] - c[2]) * hi];
  }
  // 陡坡混裸岩僅限中高海拔;低海拔森林/農地陡坡仍為植被(如太魯閣峽谷崖壁長滿林木)
  if (cls !== 'sand' && m > 900) {
    const rockMix = Math.max(0, Math.min(1, (slope - 0.55) / 0.6)) * (m > 1500 ? 0.6 : 0.35);
    const rock = m > 900 ? [0.47, 0.45, 0.41] : [0.32, 0.38, 0.28];
    c = [c[0] + (rock[0] - c[0]) * rockMix, c[1] + (rock[1] - c[1]) * rockMix, c[2] + (rock[2] - c[2]) * rockMix];
  }
  return c;
}

export function buildTerrain(scene, segX = 768, segY = 1536) {
  const { lonW, lonE, latN, latS } = BOUNDS;
  const rl = lonE - lonW, rt = latN - latS, cw = rl / segX, ch = rt / segY;
  const geo = new THREE.PlaneGeometry(1, 1, segX, segY);
  const RX = segX + 1, RY = segY + 1, pos = geo.attributes.position;
  TG = new Float32Array(RX * RY); TX = segX; TY = segY;
  for (let iy = 0; iy < RY; iy++) for (let ix = 0; ix < RX; ix++) TG[iy * RX + ix] = heightM(lonW + ix * cw, latS + iy * ch);
  // 挖出湖盆: 地形網格比多數湖窄, 對湖緣 1.25 格內的頂點一併下挖, 避免相鄰三角形蓋住水面
  const R = 1.25, R2 = R * R;
  for (const L of mapData.lakes || []) {
    const n = L.p.length / 2, sx = new Float64Array(n + 1), sy = new Float64Array(n + 1);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i <= n; i++) {
      const k = (i % n) * 2;
      sx[i] = (L.p[k] - lonW) / cw; sy[i] = (L.p[k + 1] - latS) / ch;
      x0 = Math.min(x0, sx[i]); x1 = Math.max(x1, sx[i]); y0 = Math.min(y0, sy[i]); y1 = Math.max(y1, sy[i]);
    }
    const cut = (L.l || 0) - 20;
    const gx0 = Math.max(0, Math.floor(x0 - R)), gx1 = Math.min(segX, Math.ceil(x1 + R));
    const gy0 = Math.max(0, Math.floor(y0 - R)), gy1 = Math.min(segY, Math.ceil(y1 + R));
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
      let hit = false;
      for (let i = 0; i < n; i++) { // 湖內(格點座標 even-odd)
        const ax = sx[i], ay = sy[i], bx = sx[i + 1], by = sy[i + 1];
        if ((ay > gy) !== (by > gy) && gx < (bx - ax) * (gy - ay) / (by - ay) + ax) hit = !hit;
      }
      if (!hit) {
        let md = R2;
        for (let i = 0; i < n; i++) { // 距湖緣 < R 格
          const ax = sx[i], ay = sy[i], dx = sx[i + 1] - ax, dy = sy[i + 1] - ay, L2 = dx * dx + dy * dy;
          const t = L2 ? Math.max(0, Math.min(1, ((gx - ax) * dx + (gy - ay) * dy) / L2)) : 0;
          const ex = gx - (ax + t * dx), ey = gy - (ay + t * dy), d = ex * ex + ey * ey;
          if (d < md) md = d;
        }
        hit = md < R2;
      }
      if (hit) { const k = gy * RX + gx; if (cut < TG[k]) TG[k] = cut; }
    }
  }
  for (let iy = 0; iy < RY; iy++) for (let ix = 0; ix < RX; ix++) {
    const i = iy * RX + ix;
    pos.setXYZ(i, wx(lonW + ix * cw), TG[i] * V_SCALE, wz(latS + iy * ch));
  }
  // 依海拔 + 坡度 + 地覆(位置噪声)上色;地覆色塊打破均一流綠(頂點數值 = 公尺)
  const col = new Float32Array(pos.count * 3);
  const cellLonM = (rl / segX) * KX, cellLatM = (rt / segY) * KY;
  for (let iy = 0; iy < RY; iy++) {
    const lat = latS + (iy / segY) * rt, cosLat = Math.cos(lat * Math.PI / 180);
    for (let ix = 0; ix < RX; ix++) {
      const i = iy * RX + ix, m = TG[i];
      let c = baseTerrainColor(m);
      if (m >= 0) {
        const lon = lonW + (ix / segX) * rl;
        const hx1 = TG[iy * RX + Math.min(segX, ix + 1)], hx0 = TG[iy * RX + Math.max(0, ix - 1)];
        const hy1 = TG[Math.min(segY, iy + 1) * RX + ix], hy0 = TG[Math.max(0, iy - 1) * RX + ix];
        const slope = Math.atan(Math.hypot((hx1 - hx0) / (2 * cellLonM * cosLat), (hy1 - hy0) / (2 * cellLatM)));
        // 地覆:優先用全島真實 OSM 地覆柵格;缺資料處才退回海拔/坡度/位置噪聲與 place 圓盤都市色
        const n = fbm(lon * 6.0, lat * 6.0, 4);
        const cls = lcGrid ? lcNames[lcGrid[Math.min(lcH - 1, Math.floor(iy / segY * lcH)) * lcW + Math.min(lcW - 1, Math.floor(ix / segX * lcW))]] : '';
        if (cls && cls !== 'none') {
          c = landcoverColor(cls, m, n, slope);
        } else if (m < 500 && inUrban(lon, lat)) {
          const v = 0.54 + 0.10 * n; // 水泥灰,帶低頻明暗變化
          c = [v + 0.015, v + 0.015, v];
        } else {
          let lc;
          if (m < 300) lc = slope < 0.3 ? (n > 0.5 ? LANDCOVER.paddy : LANDCOVER.field) : LANDCOVER.grass;
          else if (m < 1200) lc = n > 0.5 ? LANDCOVER.forest : LANDCOVER.grass;
          else if (m < 2200) lc = LANDCOVER.scrub;
          else lc = LANDCOVER.dry;
          const lcMix = 0.55 + 0.3 * n;
          c = [c[0] + (lc[0] - c[0]) * lcMix, c[1] + (lc[1] - c[1]) * lcMix, c[2] + (lc[2] - c[2]) * lcMix];
          // 陡坡趨勢向裸岩
          const rockMix = Math.max(0, Math.min(1, (slope - 0.5) / 0.6)) * (m > 700 ? 0.6 : 0.3);
          const rock = m > 900 ? [0.47, 0.45, 0.41] : [0.32, 0.38, 0.28];
          c = [c[0] + (rock[0] - c[0]) * rockMix, c[1] + (rock[1] - c[1]) * rockMix, c[2] + (rock[2] - c[2]) * rockMix];
        }
      }
      col[i * 3] = s2l(c[0]); col[i * 3 + 1] = s2l(c[1]); col[i * 3 + 2] = s2l(c[2]);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // buildTerrain 以 iy=0=南 重新排列頂點,需反轉三角形繞向讓法線朝上(否則從上方會被背面剔除)
  const idx = geo.index.array;
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  geo.index.needsUpdate = true;
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, terrainMaterial());
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

// ---------- 海面 ----------
export function buildWater(scene) {
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(1200000, 1200000, 16, 16),
    waterMaterial({ color: 0x2470b3, transparent: true, opacity: 0.82 })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set((wx(BOUNDS.lonW) + wx(BOUNDS.lonE)) / 2, 0.02, (wz(BOUNDS.latN) + wz(BOUNDS.latS)) / 2);
  water.name = 'water';
  scene.add(water);
  return water;
}

// 小振幅波浪,避免大浪蓋過沿海平原
export function animateWater(water, time) {
  if (!water || !water.geometry) return;
  const pos = water.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    pos.setZ(i, Math.sin(x * 0.017 + time * 1.2) * 0.35 + Math.cos(y * 0.013 + time * 0.9) * 0.25);
  }
  pos.needsUpdate = true;
  water.geometry.computeVertexNormals();
}

// ---------- 帶狀幾何工具 ----------
const STEP = 400; // 沿線取樣間距(公尺,≈ 地形網格一格,確保貼地)

function samplePath(flat, start) {
  const out = [];
  for (let i = start + 2; i + 1 < flat.length; i += 2) {
    const ax = wx(flat[i - 2]), az = wz(flat[i - 1]);
    const bx = wx(flat[i]), bz = wz(flat[i + 1]);
    const dx = bx - ax, dz = bz - az, dist = Math.hypot(dx, dz);
    if (dist < 1e-6) { if (!out.length) out.push([ax, az]); continue; }
    const n = Math.max(1, Math.ceil(dist / STEP));
    for (let k = out.length ? 1 : 0; k <= n; k++) out.push([ax + dx * k / n, az + dz * k / n]);
  }
  return out;
}

function makeBuilder(color) {
  return { pos: [], col: color ? [] : null, idx: [], uv: [], lat: [] };
}
function pushVert(B, x, y, z, c, u, v, lat) {
  const i = B.pos.length / 3;
  B.pos.push(x, y, z);
  if (B.col) B.col.push(c[0], c[1], c[2]);
  B.uv.push(u, v);
  B.lat.push(lat);
  return i;
}
function perp(pts, i) {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  let tx = b[0] - a[0], tz = b[1] - a[1];
  const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
  return [-tz, tx];
}

// 單層帶狀面(河川、鐵軌中心線):可選擇平截面(flatCross)或沿兩側地形;lateral = 中心線側移(公尺)
function addStrip(B, pts, width, color, offset, flatCross, deck, lateral = 0) {
  const n = pts.length; if (n < 2) return;
  const half = width / 2, base = B.pos.length / 3;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  for (let i = 0; i < n; i++) {
    const [px, pz] = pts[i], [ox, oz] = perp(pts, i);
    const cx = px + ox * lateral, cz = pz + oz * lateral;
    const lx = cx + ox * half, lz = cz + oz * half, rx = cx - ox * half, rz = cz - oz * half;
    const yc = surfaceY(cx, cz, deck);
    const u = cum[i] / 4;
    if (flatCross) {
      const y = yc + offset;
      pushVert(B, lx, y, lz, color, u, 1, 1); pushVert(B, rx, y, rz, color, u, 0, -1);
    } else {
      pushVert(B, lx, Math.max(heightAt(lx, lz), yc) + offset, lz, color, u, 1, 1);
      pushVert(B, rx, Math.max(heightAt(rx, rz), yc) + offset, rz, color, u, 0, -1);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
    B.idx.push(a, d, b, a, c, d); // 朝上的正面
  }
}

// 有厚度與側牆的帶狀面(公路、鐵路路基):平頂貼中心地形,下坡側補牆避免懸空
function addRibbon(B, pts, width, topColor, sideColor, offset) {
  const n = pts.length; if (n < 2) return;
  const half = width / 2, base = B.pos.length / 3;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  for (let i = 0; i < n; i++) {
    const [px, pz] = pts[i], [ox, oz] = perp(pts, i);
    const lx = px + ox * half, lz = pz + oz * half, rx = px - ox * half, rz = pz - oz * half;
    const yTop = surfaceY(px, pz, true) + offset;
    const bl = Math.min(heightAt(lx, lz) - 0.05, yTop - 0.3);
    const br = Math.min(heightAt(rx, rz) - 0.05, yTop - 0.3);
    const u = cum[i] / 4;
    pushVert(B, lx, yTop, lz, topColor, u, 1, 1);  // 0 topL
    pushVert(B, rx, yTop, rz, topColor, u, 0, -1);  // 1 topR
    pushVert(B, lx, bl, lz, sideColor, u, 1, 1);   // 2 botL
    pushVert(B, rx, br, rz, sideColor, u, 0, -1);   // 3 botR
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 4, b = a + 4;
    B.idx.push(
      a, b + 1, a + 1, a, b, b + 1,           // 頂面(朝上)
      a, a + 2, b + 2, a, b + 2, b,           // 左側牆
      a + 1, b + 1, b + 3, a + 1, b + 3, a + 3 // 右側牆
    );
  }
}

function finishMesh(B, name, scene, matOpts = {}, color) {
  if (!B.pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  if (B.col) geo.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  if (B.uv && B.uv.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2));
  if (B.lat && B.lat.length) geo.setAttribute('aLat', new THREE.Float32BufferAttribute(B.lat, 1));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(B.idx), 1));
  geo.computeVertexNormals();
  const { phong, water, material, ...opts } = matOpts;
  let mat;
  if (material) mat = material;
  else if (water) mat = waterMaterial({ color: color !== undefined ? color : 0xffffff, vertexColors: !!B.col, ...opts });
  else mat = new THREE.MeshStandardMaterial({ color: color !== undefined ? color : 0xffffff, vertexColors: !!B.col, side: THREE.DoubleSide, roughness: 0.92, metalness: 0.0, ...opts });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  scene.add(mesh);
  return mesh;
}

// 水面有微弱太陽反射(Phong 鏡面),讓它看起來是水而非蓝色_paint
const WATER_SPEC = { water: true };

// ---------- 真實河川 ----------
export function buildRivers(scene) {
  const c = new THREE.Color(0x3a86bd), color = [c.r, c.g, c.b]; // linear vertex color, same tone as lakes_osm
  const B = makeBuilder(color);
  for (const r of mapData.rivers || []) {
    const pts = samplePath(r, 1);
    if (pts.length >= 2) addStrip(B, pts, r[0], color, 0.15, false, false);
  }
  return finishMesh(B, 'rivers_osm', scene, WATER_SPEC);
}

// ---------- 真實湖泊/水庫(每湖一條 mesh,小湖歸屬單一街廓時與街廓水池互斥) ----------
const SECTOR_W = 900; // 與 sectors.js SECTOR 同步:全域公路/湖泊按 900 m 世界對齊街廓切分
const globalRoadPieces = new Map(), globalLakePieces = new Map(); // sector key -> Mesh[]
const roadMaskMats = new Map(); // sector key -> [roadMaterial] (街廓載入時以遮罩 discard 簡化公路,橋面保留)
function regGlobalPiece(map, key, mesh) { let a = map.get(key); if (!a) map.set(key, a = []); a.push(mesh); }
// 街廓載入時隱藏該範圍的全域粗略公路/湖面,卸載時顯示(權責互斥:同一範圍只畫一套)
// 公路以材質遮罩 discard(橋面保留),湖面以 mesh.visible 切換
export function setSectorGlobalVisible(key, loaded) {
  setRoadMask(key, loaded);
  for (const m of globalLakePieces.get(key) || []) m.visible = !loaded;
}
const sectorKeyOf = (x, z) => Math.floor(x / SECTOR_W) + '_' + Math.floor(z / SECTOR_W);
// 將取樣折線依 900 m 網格線切成各街廓的折線段
function splitBySector(pts) {
  const pieces = new Map();
  const push = (key, p) => {
    let arr = pieces.get(key); if (!arr) pieces.set(key, arr = []);
    const last = arr[arr.length - 1];
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-6) arr.push(p);
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const ts = [0, 1];
    if (ax !== bx) { const lo = Math.min(ax, bx), hi = Math.max(ax, bx); for (let gx = Math.ceil(lo / SECTOR_W) * SECTOR_W; gx < hi; gx += SECTOR_W) ts.push((gx - ax) / (bx - ax)); }
    if (az !== bz) { const lo = Math.min(az, bz), hi = Math.max(az, bz); for (let gz = Math.ceil(lo / SECTOR_W) * SECTOR_W; gz < hi; gz += SECTOR_W) ts.push((gz - az) / (bz - az)); }
    ts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < ts.length; k++) {
      const A = [ax + (bx - ax) * ts[k], az + (bz - az) * ts[k]], B2 = [ax + (bx - ax) * ts[k + 1], az + (bz - az) * ts[k + 1]];
      const key = sectorKeyOf((A[0] + B2[0]) / 2, (A[1] + B2[1]) / 2);
      push(key, A); push(key, B2);
    }
  }
  return pieces;
}
export function buildLakes(scene) {
  let li = 0;
  for (const L of mapData.lakes || []) {
    const p = L.p, contour = [];
    for (let i = 0; i < p.length; i += 2) {
      const x = wx(p[i]), z = wz(p[i + 1]);
      const last = contour[contour.length - 1];
      if (!last || Math.hypot(last.x - x, last.y - z) > 1e-5) contour.push(new THREE.Vector2(x, z));
    }
    if (contour.length > 2 && contour[0].distanceTo(contour[contour.length - 1]) < 1e-5) contour.pop();
    if (contour.length < 3) continue;
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const B = makeBuilder(null);
    const y = Math.max(0, (L.l || 0) * V_SCALE + 0.08);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const c of contour) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); z0 = Math.min(z0, c.y); z1 = Math.max(z1, c.y); B.pos.push(c.x, y, c.y); }
    for (const f of faces) B.idx.push(f[0], f[1], f[2]);
    const mesh = finishMesh(B, 'lake_' + (li++), scene, { ...WATER_SPEC, color: 0x3a86bd, transparent: true, opacity: 0.9 });
    if (mesh) mesh.receiveShadow = true;
    // 只有外框落在單一街廓內的湖才與街廓水池互斥;跨街廓大湖保留全域面(街廓水池鋪在其上)
    if (mesh && x1 - x0 < SECTOR_W && z1 - z0 < SECTOR_W) regGlobalPiece(globalLakePieces, sectorKeyOf((x0 + x1) / 2, (z0 + z1) / 2), mesh);
  }
  return null;
}

// ---------- 真實公路(國道/省道) ----------
// 路寬為真實公尺:國道約 36 m、省道 24 m、主要道路 16 m
const ROAD_STYLE = {
  motorway: { w: 36, top: [0.33, 0.34, 0.37], side: [0.21, 0.22, 0.24] },
  trunk:    { w: 24, top: [0.38, 0.39, 0.41], side: [0.24, 0.25, 0.27] },
  primary:  { w: 16, top: [0.44, 0.45, 0.47], side: [0.27, 0.28, 0.30] },
};
// ---------- 全島主要公路橋面/路面高度網格(供 groundAt 貼地:跨河高架橋面在上) ----------
const DECK_CELL = 64;
let deckGrid = null, deckSegs = null;
function addDeckSeg(ax, az, bx, bz, ya, yb, half) {
  const id = deckSegs.length / 7;
  deckSegs.push(ax, az, bx, bz, ya, yb, half);
  const ix0 = Math.floor((Math.min(ax, bx) - half) / DECK_CELL), ix1 = Math.floor((Math.max(ax, bx) + half) / DECK_CELL);
  const iz0 = Math.floor((Math.min(az, bz) - half) / DECK_CELL), iz1 = Math.floor((Math.max(az, bz) + half) / DECK_CELL);
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const k = ix * 65536 + iz; let a = deckGrid.get(k);
    if (!a) deckGrid.set(k, a = []);
    a.push(id);
  }
}
// 回傳 (x,z) 所在主要公路(含橋面)頂面高度;不在路上回傳 -Infinity
export function roadDeckAt(x, z) {
  if (!deckGrid) return -Infinity;
  const list = deckGrid.get(Math.floor(x / DECK_CELL) * 65536 + Math.floor(z / DECK_CELL));
  if (!list) return -Infinity;
  let best = -Infinity;
  for (const id of list) {
    const o = id * 7, ax = deckSegs[o], az = deckSegs[o + 1], bx = deckSegs[o + 2], bz = deckSegs[o + 3];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
    const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0;
    const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
    if (d <= deckSegs[o + 6]) {
      const y = deckSegs[o + 4] + (deckSegs[o + 5] - deckSegs[o + 4]) * t;
      if (y > best) best = y;
    }
  }
  return best;
}

export function buildRoads(scene) {
  const out = [];
  deckGrid = new Map(); deckSegs = [];
  // 全域只留 motorway/trunk 快速道路的粗略帶狀面;街廓載入時由 district 以真實路寬+人行道+標線接管,卸載時退回
  for (const cls of ['motorway', 'trunk']) {
    const style = ROAD_STYLE[cls];
    const top = srgb(style.top), side = srgb(style.side);
    const mats = new Map(); // sector key -> { B, mat, deckRanges }
    for (const flat of (mapData.roads && mapData.roads[cls]) || []) {
      const pts = samplePath(flat, 0);
      if (pts.length < 2) continue;
      for (const [key, piece] of splitBySector(pts)) {
        if (piece.length < 2) continue;
        let ent = mats.get(key);
        if (!ent) { ent = { B: makeBuilder(top), mat: roadMaterial(), deckRanges: [] }; mats.set(key, ent); }
        addRibbon(ent.B, piece, style.w, top, side, 0.35); // 高於河面 0.15 m, 跨河時橋面在上
        const ys = piece.map(p => surfaceY(p[0], p[1], true) + 0.35);
        // 橋面沿程區間:高於地形 0.5 m 的段落,遮罩時保留
        let cum = 0;
        for (let i = 0; i < piece.length - 1; i++) {
          const d = Math.hypot(piece[i + 1][0] - piece[i][0], piece[i + 1][1] - piece[i][1]);
          const mid = [(piece[i][0] + piece[i + 1][0]) / 2, (piece[i][1] + piece[i + 1][1]) / 2];
          if (surfaceY(mid[0], mid[1], true) - heightAt(mid[0], mid[1]) > 0.5) ent.deckRanges.push(new THREE.Vector2(cum, cum + d));
          cum += d;
          addDeckSeg(piece[i][0], piece[i][1], piece[i + 1][0], piece[i + 1][1], ys[i], ys[i + 1], style.w / 2);
        }
      }
    }
    for (const [key, ent] of mats) {
      const mesh = finishMesh(ent.B, 'roads_' + cls + '_' + key, scene, { material: ent.mat });
      if (mesh) {
        mesh.castShadow = true; mesh.receiveShadow = true;
        const [ix, iz] = key.split('_').map(Number);
        ent.mat.userData.maskRect = new THREE.Vector4(ix * SECTOR_W, iz * SECTOR_W, (ix + 1) * SECTOR_W, (iz + 1) * SECTOR_W);
        ent.mat.userData.deckRanges = ent.deckRanges.slice(0, 8);
        roadMaskMats.get(key) ? roadMaskMats.get(key).push(ent.mat) : roadMaskMats.set(key, [ent.mat]);
        for (const sh of ent.mat.userData.shaders) { // 已編譯過的 shader 同步遮罩資料
          sh.uniforms.uMaskRect.value = ent.mat.userData.maskRect;
          const dr = ent.mat.userData.deckRanges.slice();
          while (dr.length < 8) dr.push(new THREE.Vector2(0, 0));
          sh.uniforms.uDeckRanges.value = dr;
          sh.uniforms.uDeckCount.value = Math.min(8, ent.mat.userData.deckRanges.length);
        }
        out.push(mesh);
      }
    }
  }
  return out;
}
// 街廓載入/卸載時切換該街廓全域公路的遮罩
export function setRoadMask(key, on) {
  const mats = roadMaskMats.get(key);
  if (!mats) return;
  for (const mat of mats) {
    mat.userData.maskOn = on ? 1 : 0;
    for (const sh of mat.userData.shaders) sh.uniforms.uMaskOn.value = on ? 1 : 0;
  }
}

// ---------- 真實鐵路(道床 + 鋼軌) ----------
export function buildRails(scene) {
  const bedTop = srgb([0.34, 0.31, 0.28]), bedSide = srgb([0.22, 0.20, 0.18]), steel = srgb([0.72, 0.75, 0.78]);
  const bed = makeBuilder(bedTop), steelV = makeBuilder(steel);
  for (const flat of mapData.rails || []) {
    const pts = samplePath(flat, 0);
    if (pts.length < 2) continue;
    addRibbon(bed, pts, 10, bedTop, bedSide, 0.45); // 道床 10 m
    for (const lat of [-0.7175, 0.7175]) addStrip(steelV, pts, 0.08, steel, 0.55, true, true, lat); // 標準軌 1.435 m
  }
  return [finishMesh(bed, 'railways_osm', scene), finishMesh(steelV, 'rails_steel', scene)];
}

// ---------- 城市清單(供 minimap 標示) ----------
export const CITY = [
  [121.5, 25.05, 'Taipei'], [121.3, 25.0, 'Taoyuan'], [120.68, 24.14, 'Taichung'],
  [120.45, 23.48, 'Chiayi'], [120.2, 23.0, 'Tainan'], [120.3, 22.62, 'Kaohsiung'],
  [120.45, 22.67, 'Pingtung'], [121.6, 24.0, 'Hualien'], [121.75, 24.75, 'Yilan'],
  [121.74, 25.13, 'Keelung'],
];
