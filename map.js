// map.js — 扁平化向量地圖(俯視、無暈渲陰影,OSM Carto 風格色票):
// 全島:海陸底圖 + 主要公路/鐵路/河川/湖泊;起點周邊 3.2 km(mapdata/streets.json)另有街道層級
// 道路(含巷弄/步道)、河川、地類(公園/住宅區/水池)、建築輪廓。
// 右上小地圖固定在街道層級(1 CSS px = 2 m,以北為上、以玩家為中心);
// M 鍵放大地圖可從街道層級一路縮放到全島。
import * as W from './world.js';

const B = W.BOUNDS;
export const X0 = W.wx(B.lonW), Z0 = W.wz(B.latN);
export const SX = W.wx(B.lonE) - X0, SZ = W.wz(B.latS) - Z0;
const MPP = 200;            // 海陸底圖 1 px = 200 m
const BW = Math.ceil(SX / MPP), BH = Math.ceil(SZ / MPP);
const MINI_W = 210, MINI_H = 270, MINI_K = 0.5; // 小地圖:1 px = 2 m(街道層級,可視 420×540 m)
const BIG_OPEN_K = 0.25;    // 放大圖開啟:1 px = 4 m(可視約 3.6×2.5 km)
const BIG_KMAX = 2;         // 放大圖最緊:1 px = 0.5 m
const OVERVIEW_K = 1 / MPP; // 低於此縮放(1 px ≥ 200 m)直接畫全島向量底圖點陣

const WATER = '#aad3df';
const BLD_FILL = '#d9d0c9', BLD_LINE = '#c7bab0';
const LAND_BANDS = [[250, [242, 239, 233]], [1000, [233, 240, 226]], [2500, [222, 233, 215]], [1e9, [230, 226, 216]]];
const AREA_COL = {
  residential: '#e8e5df', commercial: '#f2ddd9', industrial: '#ebe1e9', retail: '#fce1d9', cemetery: '#c3d8bb',
  forest: '#c3dfb3', wood: '#c3dfb3', park: '#cdebb0', garden: '#cdebb0', grass: '#d8f0c4',
  playground: '#f1e6c8', pitch: '#cdebb0', water: WATER,
};
// 道路樣式(扁平向量風格):f=路面色 c=外殼色 d=虛線色 min=最小線寬(px) cw=外殼單邊厚(px)
const STYLE = {
  motorway: { f: '#e8849a', c: '#b45a72', min: 2.2, cw: 1.2 },
  trunk: { f: '#f7a98f', c: '#c4715c', min: 2.0, cw: 1.1 },
  primary: { f: '#fbd29b', c: '#c69852', min: 1.8, cw: 1.0 },
  secondary: { f: '#f7f0b0', c: '#b7ad6c', min: 1.4, cw: 0.9 },
  tertiary: { f: '#ffffff', c: '#c4c0b6', min: 1.1, cw: 0.8 },
  residential: { f: '#ffffff', c: '#c9c5bc', min: 0.9, cw: 0.7 },
  unclassified: { f: '#ffffff', c: '#c9c5bc', min: 0.9, cw: 0.7 },
  living_street: { f: '#ffffff', c: '#c9c5bc', min: 0.8, cw: 0.6 },
  service: { f: '#f6f4f0', c: '#d5d0c8', min: 0.6, cw: 0.5 },
  pedestrian: { f: '#ece5da', c: '#c9bfae', min: 0.9, cw: 0.5 },
  track: { d: '#bfb28e', dash: [2.5, 2], min: 0.7 },
  footway: { d: '#b4a48c', dash: [2, 2], min: 0.8 },
  path: { d: '#b4a48c', dash: [2, 2], min: 0.8 },
  steps: { d: '#a59681', dash: [1.2, 1.4], min: 0.8 },
  cycleway: { d: '#7fa6c6', dash: [3, 2], min: 0.8 },
};
const RANK = {
  footway: 0, path: 0, steps: 0, cycleway: 0, track: 0, service: 1, pedestrian: 1, living_street: 1,
  residential: 2, unclassified: 2, tertiary: 3, secondary: 4, primary: 5, trunk: 6, motorway: 7,
};
const GLOBAL_ROAD_W = { motorway: 36, trunk: 24, primary: 16 };

let landMask = null, overview = null, gLayers = null, sLayers = null;

// ---------- 幾何 ----------
function mkPts(flat, start) {
  const n = Math.max(0, Math.floor((flat.length - start) / 2));
  const p = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) { p[i * 2] = W.wx(flat[start + i * 2]); p[i * 2 + 1] = W.wz(flat[start + i * 2 + 1]); }
  return p;
}
function bboxOf(p) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i], z = p[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return [x0, z0, x1, z1];
}
function buildGlobalLayers() {
  const map = W.getMapData();
  gLayers = { lakes: [], rivers: [], rails: [], roads: [] };
  for (const L of map.lakes || []) { const p = mkPts(L.p, 0); gLayers.lakes.push({ p, b: bboxOf(p) }); }
  for (const r of map.rivers || []) { const p = mkPts(r, 1); gLayers.rivers.push({ w: r[0], p, b: bboxOf(p) }); }
  for (const r of map.rails || []) { const p = mkPts(r, 0); gLayers.rails.push({ p, b: bboxOf(p) }); }
  for (const cls of ['motorway', 'trunk', 'primary'])
    for (const r of (map.roads && map.roads[cls]) || []) {
      const p = mkPts(r, 0); gLayers.roads.push({ cls, w: GLOBAL_ROAD_W[cls], p, b: bboxOf(p) });
    }
}

// 從 DEM 產生扁平海陸底圖(陸地依海拔分層上淡色,無暈渲)
function buildLandMask() {
  const c = document.createElement('canvas'); c.width = BW; c.height = BH;
  const g = c.getContext('2d');
  const img = g.createImageData(BW, BH), d = img.data;
  for (let iy = 0; iy < BH; iy++) {
    const z = Z0 + (iy + 0.5) * MPP;
    for (let ix = 0; ix < BW; ix++) {
      const h = W.heightAt(X0 + (ix + 0.5) * MPP, z), p = (iy * BW + ix) * 4;
      if (h < 0) { d[p + 3] = 0; continue; }
      let col = LAND_BANDS[LAND_BANDS.length - 1][1];
      for (const [m, rgb] of LAND_BANDS) if (h < m) { col = rgb; break; }
      d[p] = col[0]; d[p + 1] = col[1]; d[p + 2] = col[2]; d[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

export function buildMapBase() {
  if (landMask) return;
  buildGlobalLayers();
  landMask = buildLandMask();
  // 全島向量底圖點陣(低縮放時用,避免每幀重畫 2 萬條道路)
  overview = document.createElement('canvas'); overview.width = BW; overview.height = BH;
  const og = overview.getContext('2d');
  og.fillStyle = WATER; og.fillRect(0, 0, BW, BH);
  og.drawImage(landMask, 0, 0);
  drawVectors(og, BW, BH, 1 / MPP, -X0 / MPP, -Z0 / MPP, false);
}

export async function loadStreetMap() {
  try {
    const resp = await fetch('mapdata/streets.json');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const d = await resp.json();
    const s = { cx: W.wx(d.center[0]), cz: W.wz(d.center[1]), R: d.radius, buildings: [], roads: [], areas: [], rivers: [] };
    const RC = d.roadClasses, AK = d.areaKinds;
    for (const ring of d.buildings) {
      const p = mkPts(ring, 0), b = bboxOf(p);
      s.buildings.push({ p, b, sz: Math.max(b[2] - b[0], b[3] - b[1]) });
    }
    for (const r of d.roads) { const p = mkPts(r, 2); s.roads.push({ cls: RC[r[0]], w: r[1], p, b: bboxOf(p) }); }
    for (const a of d.areas) { const p = mkPts(a, 1); s.areas.push({ kind: AK[a[0]], p, b: bboxOf(p) }); }
    for (const r of d.rivers) { const p = mkPts(r, 1); s.rivers.push({ w: r[0], p, b: bboxOf(p) }); }
    sLayers = s;
    console.log('street map: ' + s.buildings.length + ' buildings, ' + s.roads.length + ' roads/paths, ' + s.areas.length + ' areas, ' + s.rivers.length + ' rivers');
  } catch (e) {
    console.warn('street map unavailable; flat map shows major roads only:', e.message);
    sLayers = null;
  }
}

// 只畫底圖點陣的可視子區,避免把整張點陣放大到數十萬 px
function drawMask(g, img, vw, vh, k, ox, oy) {
  const wx0 = Math.max(X0, -ox / k), wx1 = Math.min(X0 + SX, (vw - ox) / k);
  const wz0 = Math.max(Z0, -oy / k), wz1 = Math.min(Z0 + SZ, (vh - oy) / k);
  if (wx1 <= wx0 || wz1 <= wz0) return;
  const ix0 = (wx0 - X0) / SX * img.width, ix1 = (wx1 - X0) / SX * img.width;
  const iy0 = (wz0 - Z0) / SZ * img.height, iy1 = (wz1 - Z0) / SZ * img.height;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(img, ix0, iy0, ix1 - ix0, iy1 - iy0, ox + wx0 * k, oy + wz0 * k, (wx1 - wx0) * k, (wz1 - wz0) * k);
}

// 向量圖層:地類 → 湖泊水池 → 河川 → 建築 → 鐵路 → 道路(先外殼再路面)
// 全島 osm.json 的線位只在街道資料範圍外繪製,範圍內由較精細的 streets.json 取代
function drawVectors(g, vw, vh, k, ox, oy, useStreets) {
  const vx0 = (0 - ox) / k, vx1 = (vw - ox) / k, vz0 = (0 - oy) / k, vz1 = (vh - oy) / k;
  const vis = b => b[2] >= vx0 && b[0] <= vx1 && b[3] >= vz0 && b[1] <= vz1;
  const S = useStreets ? sLayers : null;
  const pathPts = (p, close) => {
    g.beginPath(); g.moveTo(ox + p[0] * k, oy + p[1] * k);
    for (let i = 2; i < p.length; i += 2) g.lineTo(ox + p[i] * k, oy + p[i + 1] * k);
    if (close) g.closePath();
  };
  // 線位轉路徑;clipped=true 時略過街道資料圈內的線段(改由 streets.json 畫)
  const pathSeg = (p, clipped) => {
    g.beginPath();
    if (!clipped || !S) {
      g.moveTo(ox + p[0] * k, oy + p[1] * k);
      for (let i = 2; i < p.length; i += 2) g.lineTo(ox + p[i] * k, oy + p[i + 1] * k);
      return;
    }
    let pen = false;
    for (let i = 2; i < p.length; i += 2) {
      const mx = (p[i - 2] + p[i]) * 0.5, mz = (p[i - 1] + p[i + 1]) * 0.5;
      if (Math.hypot(mx - S.cx, mz - S.cz) < S.R - 30) { pen = false; continue; }
      if (!pen) { g.moveTo(ox + p[i - 2] * k, oy + p[i - 1] * k); pen = true; }
      g.lineTo(ox + p[i] * k, oy + p[i + 1] * k);
    }
  };
  g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash([]);

  // 地類(住宅區/商業區/公園/綠地/森林…,依 bake-streets 排序由下往上)
  if (S) {
    for (const a of S.areas) {
      if (a.kind === 'water' || !vis(a.b)) continue;
      g.fillStyle = AREA_COL[a.kind] || AREA_COL.grass;
      pathPts(a.p, true); g.fill();
    }
    g.fillStyle = WATER;
    for (const a of S.areas) if (a.kind === 'water' && vis(a.b)) { pathPts(a.p, true); g.fill(); }
  }
  for (const L of gLayers.lakes) if (vis(L.b)) { g.fillStyle = WATER; pathPts(L.p, true); g.fill(); }

  // 河川
  for (const r of gLayers.rivers) {
    if (!vis(r.b) || r.w < 15) continue;
    g.strokeStyle = WATER; g.lineWidth = Math.max(1, r.w * k);
    pathSeg(r.p, true); g.stroke();
  }
  if (S) for (const r of S.rivers) {
    if (!vis(r.b)) continue;
    g.strokeStyle = WATER; g.lineWidth = Math.max(1.2, r.w * k);
    pathSeg(r.p, false); g.stroke();
  }

  // 建築輪廓
  if (S && k >= 0.18) {
    g.fillStyle = BLD_FILL; g.strokeStyle = BLD_LINE; g.lineWidth = 0.7;
    for (const bl of S.buildings) {
      if (bl.sz * k < 1.6 || !vis(bl.b)) continue;
      pathPts(bl.p, true); g.fill();
      if (k >= 0.4) g.stroke();
    }
  }

  // 鐵路(虛線)
  g.strokeStyle = '#9b9b9b'; g.lineWidth = Math.max(1, Math.min(1.6, 0.0025 / k * 0.5 + 1));
  g.setLineDash([5, 4]);
  for (const r of gLayers.rails) if (vis(r.b)) { pathSeg(r.p, false); g.stroke(); }
  g.setLineDash([]);

  // 道路:先收集可見的,依等級排序
  const roads = [];
  for (const r of gLayers.roads) if (vis(r.b)) roads.push({ r, clipped: true });
  if (S) for (const r of S.roads) if (vis(r.b)) roads.push({ r, clipped: false });
  if (!roads.length) return;
  roads.sort((a, b) => (RANK[a.r.cls] ?? 2) - (RANK[b.r.cls] ?? 2));
  // 外殼
  for (const o of roads) {
    const st = STYLE[o.r.cls];
    if (!st || !st.f) continue;
    const w = Math.max(st.min, o.r.w * k);
    g.strokeStyle = st.c; g.lineWidth = w + st.cw * 2;
    pathSeg(o.r.p, o.clipped); g.stroke();
  }
  // 路面 / 虛線小徑
  for (const o of roads) {
    const st = STYLE[o.r.cls];
    if (!st) continue;
    const w = Math.max(st.min, o.r.w * k);
    if (st.f) { g.setLineDash([]); g.strokeStyle = st.f; g.lineWidth = w; }
    else { g.strokeStyle = st.d; g.lineWidth = w; g.setLineDash(st.dash || []); }
    pathSeg(o.r.p, o.clipped); g.stroke();
  }
  g.setLineDash([]);
}

function drawPlayer(g, x, y, heading, r) {
  g.save(); g.translate(x, y); g.rotate(Math.atan2(Math.cos(heading), Math.sin(heading)));
  g.beginPath(); g.moveTo(r * 1.35, 0); g.lineTo(-r * 0.9, r * 0.85); g.lineTo(-r * 0.4, 0); g.lineTo(-r * 0.9, -r * 0.85); g.closePath();
  g.fillStyle = '#ff4f4f'; g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.lineJoin = 'round'; g.fill(); g.stroke();
  g.restore();
}
function drawPin(g, x, y, s) {
  g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = s * 0.9; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - s * 2.0); g.stroke();
  g.strokeStyle = '#ffd54a'; g.lineWidth = s * 0.55; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - s * 2.0); g.stroke();
  g.beginPath(); g.arc(x, y - s * 2.5, s, 0, 7);
  g.fillStyle = '#ffd54a'; g.fill(); g.strokeStyle = 'rgba(0,0,0,.65)'; g.lineWidth = 1; g.stroke();
}
function drawLabel(g, text, x, y, color = '#fff') {
  g.font = 'bold 12px "Microsoft JhengHei", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.78)'; g.strokeText(text, x, y);
  g.fillStyle = color; g.fillText(text, x, y);
}

// ---------- 右上小地圖(街道層級、以北為上、玩家置中) ----------
export function drawMini(canvas, st) {
  if (!landMask) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const cw = Math.round(MINI_W * dpr), ch = Math.round(MINI_H * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, MINI_W, MINI_H);
  const k = MINI_K, ox = MINI_W / 2 - st.px * k, oy = MINI_H / 2 - st.pz * k;
  g.fillStyle = WATER; g.fillRect(0, 0, MINI_W, MINI_H);
  drawMask(g, landMask, MINI_W, MINI_H, k, ox, oy);
  drawVectors(g, MINI_W, MINI_H, k, ox, oy, true);
  // 景點
  for (const L of st.landmarks) {
    const x = ox + L.x * k, y = oy + L.z * k;
    if (x < -10 || y < -10 || x > MINI_W + 10 || y > MINI_H + 10) continue;
    g.beginPath(); g.arc(x, y, 4.2, 0, 7); g.fillStyle = '#e06c1f'; g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.stroke();
  }
  // 目的地:在視野內畫 pin,在視野外沿邊緣標方向點
  if (st.dest) {
    let x = ox + st.dest.x * k, y = oy + st.dest.z * k;
    if (x >= 8 && y >= 16 && x <= MINI_W - 8 && y <= MINI_H - 4) drawPin(g, x, y, 3.6);
    else {
      const dx = x - MINI_W / 2, dy = y - MINI_H / 2;
      const t = Math.min((MINI_W / 2 - 10) / Math.max(1e-6, Math.abs(dx)), (MINI_H / 2 - 10) / Math.max(1e-6, Math.abs(dy)));
      x = MINI_W / 2 + dx * t; y = MINI_H / 2 + dy * t;
      g.beginPath(); g.arc(x, y, 5, 0, 7); g.fillStyle = '#ffd54a'; g.fill();
      g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 1.2; g.stroke();
      g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fillStyle = '#7a5a00'; g.fill();
    }
  }
  // 玩家固定在中心(方向隨著車頭)
  drawPlayer(g, MINI_W / 2, MINI_H / 2, st.heading, 6);
  // 視野內的景點名稱
  for (const L of st.landmarks) {
    const x = ox + L.x * k, y = oy + L.z * k;
    if (x < 14 || y < 16 || x > MINI_W - 14 || y > MINI_H - 12) continue;
    drawLabel(g, L.name, x + 7, y - 9);
  }
  // 比例尺(固定 100 m,換算成像素:1 px = 2 m → 50 px)
  const bx = 10, by = MINI_H - 12, sw = 100 * k;
  g.fillStyle = 'rgba(255,255,255,.72)'; g.fillRect(bx - 4, by - 17, sw + 8, 24);
  g.fillStyle = '#333'; g.fillRect(bx, by, sw, 2.5); g.fillRect(bx, by - 4, 2, 6.5); g.fillRect(bx + sw - 2, by - 4, 2, 6.5);
  g.font = 'bold 10px "Microsoft JhengHei", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = '#222'; g.fillText('100 m', bx + 1, by - 5);
}

// ---------- M 鍵放大地圖(街道 ⇄ 全島) ----------
export function createBigMap({ overlay, onNavigate, getState }) {
  const canvas = overlay.querySelector('canvas');
  const foot = overlay.querySelector('.foot');
  const ctx = canvas.getContext('2d');
  const HINT = '拖曳平移 · 滾輪縮放 · 點擊地圖設定導航目的地';
  let open = false, k = BIG_OPEN_K, cx = 0, cz = 0, vw = 0, vh = 0, dpr = 1;
  let hover = null, drag = null;

  const kMin = () => Math.min(vw / SX, vh / SZ);
  const view = () => ({ k, ox: vw / 2 - cx * k, oy: vh / 2 - cz * k });
  function clampCenter() {
    const hw = vw / (2 * k), hh = vh / (2 * k);
    cx = hw * 2 >= SX ? X0 + SX / 2 : Math.max(X0 + hw, Math.min(X0 + SX - hw, cx));
    cz = hh * 2 >= SZ ? Z0 + SZ / 2 : Math.max(Z0 + hh, Math.min(Z0 + SZ - hh, cz));
  }
  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(devicePixelRatio || 1, 2);
    vw = r.width; vh = r.height;
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    draw();
  }
  function nearLandmark(x, z, kk, px) {
    const st = getState();
    for (const L of st.landmarks) if (Math.hypot(L.x - x, L.z - z) * kk < px) return L;
    return null;
  }
  function updateFoot() {
    if (!hover) { foot.textContent = HINT; return; }
    const L = nearLandmark(hover.x, hover.z, k, 14);
    const hm = Math.round(W.heightAt(hover.x, hover.z));
    foot.textContent = `${L ? L.name + ' · ' : ''}${W.latOf(hover.z).toFixed(4)}°N, ${W.lonOf(hover.x).toFixed(4)}°E · 海拔 ${hm} m`;
  }
  function draw() {
    if (!open || !landMask) return;
    const v = view(), prevK = k;
    k = v.k; // save
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = WATER; ctx.fillRect(0, 0, vw, vh);
    if (k <= OVERVIEW_K && overview) drawMask(ctx, overview, vw, vh, k, v.ox, v.oy);
    else {
      drawMask(ctx, landMask, vw, vh, k, v.ox, v.oy);
      drawVectors(ctx, vw, vh, k, v.ox, v.oy, true);
    }
    const st = getState();
    const sx = x => v.ox + x * k, sy = z => v.oy + z * k;
    const inView = (x, y) => x > -40 && y > -40 && x < vw + 40 && y < vh + 40;
    // 景點
    for (const L of st.landmarks) {
      const x = sx(L.x), y = sy(L.z);
      if (!inView(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, 4.6, 0, 7); ctx.fillStyle = '#e06c1f'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.stroke();
    }
    // 目的地與玩家
    if (st.dest) drawPin(ctx, sx(st.dest.x), sy(st.dest.z), 5);
    drawPlayer(ctx, sx(st.px), sy(st.pz), st.heading, 7);
    // 名稱標籤(重疊時自動換位或略過)
    ctx.font = 'bold 12px "Microsoft JhengHei", sans-serif'; ctx.textBaseline = 'middle';
    const boxes = [];
    const place = (text, x, y, color) => {
      const w = ctx.measureText(text).width + 8, h = 15;
      const cand = [[x + 7, y - 8], [x + 7, y + 9], [x - 7 - w, y - 8], [x - 7 - w, y + 9], [x - w / 2, y - 26], [x - w / 2, y + 13]];
      for (const [lx, ly] of cand) {
        if (lx < 2 || ly < 2 || lx + w > vw - 2 || ly + h > vh - 2) continue;
        if (boxes.some(b => lx < b.x + b.w && lx + w > b.x && ly < b.y + b.h && ly + h > b.y)) continue;
        boxes.push({ x: lx, y: ly, w, h });
        drawLabel(ctx, text, lx + 4, ly + h / 2, color);
        return true;
      }
      return false;
    };
    if (st.dest) place('目的地 · ' + (st.dest.name || '自訂點'), sx(st.dest.x), sy(st.dest.z) - 16, '#ffd54a');
    const hovL = hover ? nearLandmark(hover.x, hover.z, k, 14) : null;
    if (hovL && inView(sx(hovL.x), sy(hovL.z)) && !place(hovL.name, sx(hovL.x), sy(hovL.z), '#fff')) {
      drawLabel(ctx, hovL.name, sx(hovL.x) + 7, sy(hovL.z) - 8, '#fff');
    }
    for (const L of st.landmarks) {
      if (L === hovL) continue;
      const x = sx(L.x), y = sy(L.z);
      if (inView(x, y)) place(L.name, x, y, '#fff');
    }
    // 比例尺
    const NICE = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
    let sl = NICE[0]; for (const n of NICE) if (n * k <= 130) sl = n;
    const sw = sl * k, bx = 16, by = vh - 16;
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(bx - 7, by - 23, Math.max(sw + 14, 68), 33);
    ctx.fillStyle = '#fff'; ctx.fillRect(bx, by - 4, sw, 3); ctx.fillRect(bx, by - 8, 3, 7); ctx.fillRect(bx + sw - 3, by - 8, 3, 7);
    ctx.font = '12px "Microsoft JhengHei", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(sl >= 1000 ? (sl / 1000) + ' km' : sl + ' m', bx, by - 11);
    // 指北針
    ctx.save(); ctx.translate(vw - 26, 30);
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(0, 0, 16, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(5, 3); ctx.lineTo(0, 0); ctx.lineTo(-5, 3); ctx.closePath(); ctx.fill();
    ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', 8, 9);
    ctx.restore();
    k = prevK; // 還原(外部狀態不依賴 draw 的副作用)
    void k;
  }
  function openMap() {
    if (open) return;
    open = true; overlay.hidden = false;
    const st = getState();
    k = BIG_OPEN_K; cx = st.px; cz = st.pz;
    hover = null; drag = null;
    foot.textContent = HINT;
    resize(); clampCenter(); draw();
    if (document.pointerLockElement) document.exitPointerLock();
    requestAnimationFrame(resize);
  }
  function close() { if (!open) return; open = false; drag = null; overlay.hidden = true; }

  const localXY = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    drag = { x: e.clientX, y: e.clientY, cx, cz, moved: 0 };
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', e => {
    const [mx, my] = localXY(e), v = view();
    hover = { x: (mx - v.ox) / k, z: (my - v.oy) / k };
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      cx = drag.cx - dx / k; cz = drag.cz - dy / k; clampCenter();
    }
    updateFoot(); draw();
  });
  canvas.addEventListener('pointerup', e => {
    if (!drag) return;
    const moved = drag.moved; drag = null; canvas.classList.remove('drag');
    if (moved > 5) return;
    const [mx, my] = localXY(e), v = view();
    const wx = (mx - v.ox) / k, wz = (my - v.oy) / k;
    if (wx < X0 || wx > X0 + SX || wz < Z0 || wz > Z0 + SZ) return;
    const L = nearLandmark(wx, wz, k, 12);
    onNavigate(L ? L.x : wx, L ? L.z : wz, L ? L.name : null);
    close();
  });
  canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('drag'); });
  canvas.addEventListener('pointerleave', () => { if (!drag) { hover = null; updateFoot(); draw(); } });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); e.stopPropagation();
    const [mx, my] = localXY(e), v = view();
    const wx = (mx - v.ox) / k, wz = (my - v.oy) / k;
    k = Math.max(kMin(), Math.min(BIG_KMAX, k * Math.exp(-e.deltaY * 0.0015)));
    cx = wx - (mx - vw / 2) / k; cz = wz - (my - vh / 2) / k;
    clampCenter();
    hover = { x: wx, z: wz }; updateFoot(); draw();
  }, { passive: false });
  overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
  overlay.querySelector('.close').addEventListener('click', close);
  addEventListener('resize', () => { if (open) resize(); });

  return { open: openMap, close, toggle: () => (open ? close() : openMap()), isOpen: () => open };
}
