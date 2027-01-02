// district.js — 街廓幾何與物理註冊:
//   官方未覆蓋的 OSM 建築(女兒牆/屋突/臨寬路騎樓退縮+方柱)、鋪面(水泥/綠地/水池)、
//   道路(路面+2.5 m 人行道+路緣)、標線(中央黃虛線/車道白虛線/邊線/斑馬線/停止線)、
//   樹木與街道家具(避開建築與車道),全部同時登記 local.js 物理網格(owner 可卸載)
import * as THREE from 'three';
import * as W from './world.js';
import { facadeMaterial, greenMaterial, GLSL_NOISE } from './facade.js';
import { roadMaterial, walkMaterial, pathMaterial, waterMaterial } from './surfaces.js';
import { addSurfSeg, addSurfRing, addObstaclePoly, addObstacleCircle, addCrown, nlscRoofAt, nlscRoofHeight, suppressNlsc, unsuppressNlsc, flatRing, groundAt } from './local.js';

// 與 tools/bake-sectors.js 及 sectors.js 執行期解析器保持同步
export const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'living_street', 'pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track'];
export const AREA_KINDS = ['park', 'garden', 'grass', 'playground', 'pitch', 'water', 'urban', 'forest', 'farmland'];
export const WALK_W = 2.5;
const WALK_LIFT = 0.15;
const GCELL = 32; // 街廓內查詢網格(道路/建築排除、騎樓判定)

// ---------- 色彩/雜湊 ----------
const s2l = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const lin = c => [s2l(c[0]), s2l(c[1]), s2l(c[2])];
const hash = n => { const s = Math.sin(n) * 43758.5453; return s - Math.floor(s); };

const AREA_COLORS = {
  park: [0.34, 0.52, 0.26], garden: [0.40, 0.52, 0.28], grass: [0.44, 0.56, 0.28],
  playground: [0.62, 0.55, 0.42], pitch: [0.36, 0.54, 0.30],
  forest: [0.24, 0.42, 0.20], farmland: [0.56, 0.58, 0.34],
};
const CONCRETE = [0.64, 0.63, 0.60];
// 建築色系/立面樣式(style 與 facade.js 同步): 米白、淺灰、淡卡其、暗紅磚、商辦玻璃帷幕
const BLD_PALETTE = [
  { col: [0.80, 0.78, 0.73], style: 0, upTo: 28 },
  { col: [0.72, 0.72, 0.70], style: 1, upTo: 52 },
  { col: [0.76, 0.69, 0.55], style: 2, upTo: 76 },
  { col: [0.60, 0.36, 0.30], style: 3, upTo: 90 },
  { col: [0.49, 0.58, 0.64], style: 4, upTo: 100 },
];
const pickBuildingStyle = h => BLD_PALETTE.find(s => h * 100 < s.upTo) || BLD_PALETTE[0];
const C_WALK = lin([0.70, 0.69, 0.66]), C_CURB = lin([0.82, 0.81, 0.78]), C_SKIRT = lin([0.56, 0.55, 0.53]);
const C_MARK = lin([0.85, 0.83, 0.80]), C_YELLOW = lin([0.93, 0.80, 0.30]); // 標線略暖灰白 #d8d5cc
const C_SOFFIT = lin([0.74, 0.72, 0.69]);
const C_EDGE = lin([0.78, 0.77, 0.74]); // 綠地與人行道交界的水泥緣石
const SIGN_COLS = [[0.62, 0.24, 0.20], [0.20, 0.36, 0.56], [0.20, 0.48, 0.32], [0.72, 0.55, 0.24], [0.85, 0.82, 0.74], [0.36, 0.28, 0.50], [0.28, 0.30, 0.33]];
const CLASS_LIFT = [0.14, 0.13, 0.12, 0.10, 0.08, 0.06, 0.04, 0.02]; // motorway..service 疊放次序(差距 > 同級偏差,路口重疊不會 Z-fighting)
const PAVED_MAX = 7;
const WALK_STEP = 3; // 有人行道的道路沿線每 3 m 一站,讓路口處的人行道切口精確

// ---------- 共用材質/幾何(跨街廓共用,卸載時只釋放各街廓自己的幾何) ----------
const MAT = {
  road: roadMaterial(),
  walk: walkMaterial(),
  path: pathMaterial(),
  mark: (() => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    // 世界座標遮罩:輪胎磨損斑塊 + 柏油透底(標線非純平塗)
    m.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
      vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`);
      shader.fragmentShader = 'varying vec3 vWPos;\n' + GLSL_NOISE + shader.fragmentShader.replace('#include <color_fragment>',
        `#include <color_fragment>
      {
        vec2 q = mod(vWPos.xz, 512.0);
        float wear = fNoise(q * 0.13 + 3.0) * 0.6 + fNoise(q * 0.45 + 1.1) * 0.4;
        diffuseColor.rgb *= 0.78 + 0.30 * wear; // 磨損處透出深色柏油
        diffuseColor.rgb *= 1.0 - 0.18 * smoothstep(0.65, 0.85, fNoise(q * 0.03 + 7.0));
      }`);
    };
    m.customProgramCacheKey = () => 'mark-pbr-v1';
    return m;
  })(),
  green: greenMaterial(),
  prop: new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.0 }),
  water: waterMaterial({ color: 0x2f6fa8 }),
  facade: facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'district' }),
};
const FX = (() => {
  const unit = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 4.4, 6); trunkGeo.translate(0, 2.2, 0);
  // 葉簇貼圖幾何:交錯豎直卡片(正交對 + 傾斜),每張 1×1 單位、uv 0..1;Ring 1 用 3 張低面數、Ring 0 用 7 張高細節
  const leafGeoOf = quads => {
    const pos = [], uv = [], idx = [];
    const quad = (yaw, tilt) => {
      const dir = [Math.sin(yaw), 0, Math.cos(yaw)];
      const side = [-dir[2], 0, dir[0]];
      const base = pos.length / 3;
      const cy = Math.cos(tilt);
      const tl = [-side[0] * 0.5, 0.5 * cy, -side[2] * 0.5], tr = [side[0] * 0.5, 0.5 * cy, side[2] * 0.5];
      const bl = [-side[0] * 0.5, -0.5, -side[2] * 0.5], br = [side[0] * 0.5, -0.5, side[2] * 0.5];
      pos.push(...tl, ...tr, ...br, ...bl);
      uv.push(0, 1, 1, 1, 1, 0, 0, 0);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (const [yaw, tilt] of quads) quad(yaw, tilt);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const leafGeoLo = leafGeoOf([[0, 0], [Math.PI / 2, 0], [Math.PI / 4, 0.25]]);
  const leafGeoHi = leafGeoOf([[0, 0], [Math.PI / 2, 0], [Math.PI / 4, 0.25], [-Math.PI / 4, 0.25], [Math.PI * 0.75, 0.35], [Math.PI * 0.6, 0.15], [-Math.PI * 0.7, 0.15]]);
  const leafTex = (() => {
    const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    for (let i = 0; i < 260; i++) { // 葉簇斑塊,底部深綠、頂部亮綠(由底至頂受光漸層烘進貼圖)
      const x = 20 + hash(i * 3.1) * (S - 40), y = 20 + hash(i * 7.7) * (S - 40);
      const r = 8 + hash(i * 1.3) * 22, t = 1 - y / S;
      ctx.fillStyle = `rgba(${40 + t * 40 | 0},${110 + t * 60 | 0},${40 + t * 20 | 0},0.85)`;
      ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.7, hash(i) * 3.14, 0, 6.283); ctx.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const L = (c, o) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.0, ...(o || {}) });
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.0 });
  leafMat.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.4 });
  return {
    unit, cyl, trunkGeo, leafGeoLo, leafGeoHi, leafMat,
    trunk: L(0x5a4632),
    mWood: L(0x8a5a33), mIron: L(0x3a3f44), mPole: L(0x50565c), mLamp: L(0xfff0c0, { emissive: 0x665522, roughness: 0.35 }),
    mGreen: L(0x2f5d3a), mStone: L(0x9a958c), mYellow: L(0xf2a900),
    mPoiWater: new THREE.MeshStandardMaterial({ color: 0x3a86bd, roughness: 0.12, metalness: 0.0 }),
    // Ring 0 實體模組:窗框、玻璃、陽台板、冷氣架
    mFrame: L(0x1d2125), mGlass: L(0x2a4258, { roughness: 0.15, metalness: 0.3 }), mBalcony: L(0x9a958c),
    // 屋頂水塔/冷氣、號誌燈、招牌
    mTank: new THREE.MeshStandardMaterial({ color: 0xc6ccd2, roughness: 0.3, metalness: 0.25 }),
    mAC: L(0xb7b8b2), mSteel: L(0x7d838a, { metalness: 0.6, roughness: 0.45 }),
    mSignal: L(0x1d2125), mOff: L(0x14171a),
    mRed: L(0xff3b30, { emissive: 0xe0241a }), mAmber: L(0xffb300, { emissive: 0xb87a00 }), mGreen: L(0x2fe060, { emissive: 0x0e8a30 }),
    mSignGreen: L(0x1f7a4d), mSignWhite: L(0xf2f4f2),
    disc: new THREE.CircleGeometry(0.5, 18),
    mSigns: [0x9e2f28, 0x2e5d8c, 0x2f7d4f, 0xc18a2a, 0xe4dfd0, 0x5a3f7a, 0x3c4046].map(c => L(c)),
  };
})();

// ---------- 幾何小工具 ----------
function makeBuilder(meta, lat) { return { pos: [], col: [], idx: [], meta: meta ? [] : null, lat: lat ? [] : null, uv: [], aSubId: [] }; }
function vert(B, x, y, z, c, m) {
  B.pos.push(x, y, z); B.col.push(c[0], c[1], c[2]); B.uv.push(0, 0); B.aSubId.push(B.subId ?? 0);
  if (B.meta) { if (m) B.meta.push(m[0], m[1], m[2]); else B.meta.push(0, 0, 0); }
  if (B.lat) B.lat.push(999);
  return B.pos.length / 3 - 1;
}
function buildMesh(B, name, material) {
  if (!B || !B.pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  if (B.meta) geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(B.meta, 3));
  if (B.lat) geo.setAttribute('aLat', new THREE.Float32BufferAttribute(B.lat, 1));
  if (B.uv && B.uv.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2));
  if (B.aSubId && B.aSubId.length) geo.setAttribute('aSubId', new THREE.Float32BufferAttribute(B.aSubId, 1));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(B.idx), 1));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  return mesh;
}

function toRing(entry, start) {
  const out = [];
  for (let i = start; i + 1 < entry.length; i += 2) {
    const x = W.wx(entry[i]), z = W.wz(entry[i + 1]);
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - x, last[1] - z) > 0.05) out.push([x, z]);
  }
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.05) out.pop();
  return out;
}
function lineToWorld(entry, start) {
  const out = [];
  for (let i = start; i + 1 < entry.length; i += 2) {
    const x = W.wx(entry[i]), z = W.wz(entry[i + 1]);
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - x, last[1] - z) > 0.05) out.push([x, z]);
  }
  return out;
}
function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
// 多邊形向內微縮 d 公尺(CCW 環;用內角平分線,尖角處限制 miter 長度)
function insetRing(ring, d) {
  const n = ring.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    const p0 = ring[(i - 1 + n) % n], p1 = ring[i], p2 = ring[(i + 1) % n];
    let e0x = p1[0] - p0[0], e0z = p1[1] - p0[1], L0 = Math.hypot(e0x, e0z) || 1;
    let e1x = p2[0] - p1[0], e1z = p2[1] - p1[1], L1 = Math.hypot(e1x, e1z) || 1;
    const n0x = -e0z / L0, n0z = e0x / L0, n1x = -e1z / L1, n1z = e1x / L1;
    const mx = n0x + n1x, mz = n0z + n1z, ml = Math.hypot(mx, mz);
    const k = 2 * d / Math.max(0.5, ml);
    out[i] = ml < 1e-5 ? [p1[0] + n0x * d, p1[1] + n0z * d] : [p1[0] + mx / ml * k, p1[1] + mz / ml * k];
  }
  return out;
}
function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
function polyLen(pts) { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; }
function offsetLine(pts, off) {
  const n = pts.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    out[i] = [pts[i][0] - tz * off, pts[i][1] + tx * off];
  }
  return out;
}
const cellKey = (ix, iz) => ix * 65536 + iz;
function gridAdd(map, x0, z0, x1, z1, val) {
  const ix0 = Math.floor(x0 / GCELL), ix1 = Math.floor(x1 / GCELL), iz0 = Math.floor(z0 / GCELL), iz1 = Math.floor(z1 / GCELL);
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const k = cellKey(ix, iz); let a = map.get(k);
    if (!a) map.set(k, a = []);
    a.push(val);
  }
}
const cellList = (map, x, z) => map.get(cellKey(Math.floor(x / GCELL), Math.floor(z / GCELL)));

// ---------- 帶狀路面 ----------
function stations(pts) {
  const n = pts.length, st = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    st[i] = { x: pts[i][0], z: pts[i][1], ox: -tz, oz: tx, h: W.heightAt(pts[i][0], pts[i][1]) };
  }
  return st;
}
// 沿線雙側各一頂點的面帶(每面帶獨立頂點 → 路緣/人行道轉折保持銳利法線)
// uvA/uvB:各頂點的 v 值(標量或逐站陣列);u 由沿線累積距離 / tile 決定,供貼圖材質使用
function strip2(B, st, offA, yA, colA, offB, yB, colB, latA, latB, uvA, uvB, tile = 4) {
  const n = st.length, base = B.pos.length / 3;
  const ar = Array.isArray;
  const oa = ar(offA), ob = ar(offB), la = ar(latA), lb = ar(latB), ua = ar(uvA), ub = ar(uvB);
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(st[i].x - st[i - 1].x, st[i].z - st[i - 1].z));
  for (let i = 0; i < n; i++) {
    const s = st[i], o1 = oa ? offA[i] : offA, o2 = ob ? offB[i] : offB;
    const a = vert(B, s.x + s.ox * o1, s.h + yA, s.z + s.oz * o1, colA);
    const b = vert(B, s.x + s.ox * o2, s.h + yB, s.z + s.oz * o2, colB);
    if (B.lat) { B.lat[a] = (la ? latA[i] : latA) ?? 999; B.lat[b] = (lb ? latB[i] : latB) ?? 999; }
    if (B.uv) { B.uv.push(cum[i] / tile, ua ? uvA[i] : (uvA ?? 0)); B.uv.push(cum[i] / tile, ub ? uvB[i] : (uvB ?? 0)); }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 2, b = a + 2;
    B.idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
}
function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}
// 是否落在其他車行道路的車道內(可加緩衝 margin);同向延續段(同一條路被 OSM 切成多段,中心線幾乎重疊且平行)不算路口
function inPaved(ctx, x, z, ri, margin, cx, cz, tx, tz) {
  const list = cellList(ctx.roadGrid, x, z);
  if (!list) return false;
  for (const s of list) {
    if (s.ri === ri || !s.paved) continue;
    if (tx !== undefined) {
      const dx = s.bx - s.ax, dz = s.bz - s.az, L = Math.hypot(dx, dz) || 1, ux = dx / L, uz = dz / L;
      if (Math.abs(tx * ux + tz * uz) > 0.985 && Math.abs((cx - s.ax) * uz - (cz - s.az) * ux) < 0.8) continue;
    }
    if (distToSeg(x, z, s.ax, s.az, s.bx, s.bz) < s.half + margin) return true;
  }
  return false;
}
// 人行道是否可用(留 0.3 m 緩衝,路口處切開人行道)
function clearWalk(ctx, x, z, ri, cx, cz, tx, tz) { return !inPaved(ctx, x, z, ri, 0.3, cx, cz, tx, tz); }
// 人行道可鋪寬度(0..WALK_W,0.25 m 級距):沿路緣法線往外取樣,碰到其他車行道路車道邊緣就停(不留縫)
function walkWidth(ctx, s, side, hw0, ri, tx, tz) {
  for (let w = 0.5; w <= WALK_W + 1e-6; w += 0.25) {
    const d = hw0 + w;
    if (inPaved(ctx, s.x + s.ox * d * side, s.z + s.oz * d * side, ri, 0, s.x, s.z, tx, tz)) return w - 0.25;
  }
  return WALK_W;
}
// 回傳 { runs:{1:[[i0,i1],...],'-1':[...]}, wid:{1:[...],'-1':[...]} } 兩側人行道可鋪的連續站段與各站寬度
// 被平行巷弄/側車道擋住時只縮窄人行道而不整段挖空,路面與他路之間才不會露出地形
function walkRuns(ctx, st, width, ri) {
  const hw0 = width / 2, runs = { 1: [], [-1]: [] }, wid = { 1: [], [-1]: [] };
  for (const side of [1, -1]) {
    let start = -1;
    for (let i = 0; i <= st.length; i++) {
      const s = st[i], tx = s ? -s.oz : 0, tz = s ? s.ox : 0;
      const w = s ? walkWidth(ctx, s, side, hw0, ri, tx, tz) : 0, ok = w >= 0.5;
      wid[side][i] = ok ? w : 0;
      if (ok) { if (start < 0) start = i; }
      else if (start >= 0) { if (i - start >= 2) runs[side].push([start, i - 1]); start = -1; }
    }
  }
  return { runs, wid };
}
function addPavedRibbon(B, WK, st, width, lift, hasWalk, top, side, runs) {
  const hw0 = width / 2, hw = hw0 + WALK_W;
  strip2(B, st, hw0, lift, side, hw0, lift - 0.7, side, 999, 999, 1, 1);
  strip2(B, st, hw0, lift, top, -hw0, lift, top, 1, -1, 1, 0);
  strip2(B, st, -hw0, lift, side, -hw0, lift - 0.7, side, 999, 999, 0, 0);
  if (!hasWalk) return;
  for (const sgn of [1, -1]) {
    const W = runs.wid[sgn], o = sgn;
    for (const [i0, i1] of runs.runs[sgn]) {
      const sub = st.slice(i0, i1 + 1), ws = W.slice(i0, i1 + 1), out = ws.map(w => (hw0 + w) * o);
      strip2(B, sub, out, lift + WALK_LIFT, C_SKIRT, out, lift - 0.65, C_SKIRT, 999, 999, ws, ws);
      strip2(WK, sub, out, lift + WALK_LIFT, C_WALK, hw0 * o, lift + WALK_LIFT, C_WALK, ws, 0, ws, 0, 1);
      strip2(B, sub, hw0 * o, lift + WALK_LIFT, C_CURB, hw0 * o, lift, C_CURB, 999, 999, 0, 0);
    }
  }
}
function addFootRibbon(B, st, width, lift, top, side) {
  const hw = width / 2;
  strip2(B, st, hw, lift, side, hw, lift - 0.4, side);
  strip2(B, st, hw, lift, top, -hw, lift, top);
  strip2(B, st, -hw, lift, side, -hw, lift - 0.4, side);
}

// ---------- 標線 ----------
function stripMark(B, pts, halfW, yFn, col) {
  const n = pts.length; if (n < 2) return;
  const base = B.pos.length / 3;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    const nx = -tz * halfW, nz = tx * halfW;
    const lx = pts[i][0] + nx, lz = pts[i][1] + nz, rx = pts[i][0] - nx, rz = pts[i][1] - nz;
    vert(B, lx, yFn(lx, lz), lz, col); vert(B, rx, yFn(rx, rz), rz, col);
  }
  for (let i = 0; i < n - 1; i++) { const a = base + i * 2, b = a + 2; B.idx.push(a, b, a + 1, a + 1, b, b + 1); }
}
function polyCum(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}
function polyAt(pts, cum, s) {
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const t = (s - cum[lo]) / Math.max(1e-9, cum[lo + 1] - cum[lo]);
  return [pts[lo][0] + (pts[lo + 1][0] - pts[lo][0]) * t, pts[lo][1] + (pts[lo + 1][1] - pts[lo][1]) * t];
}
function subPolyline(pts, cum, s0, s1) {
  if (s1 <= s0 + 0.05) return [];
  const out = [polyAt(pts, cum, s0)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > s0 + 0.05 && cum[i] < s1 - 0.05) out.push(pts[i]);
  out.push(polyAt(pts, cum, s1));
  return out;
}
// 車道頂面高度:與路面帶相同(沿中心線站點線性內插),讓標線貼齊路面帶而不下陷
function ribbonHeight(r, x, z) {
  const st = r.st; let best = 1e18, h = W.heightAt(x, z);
  for (let i = 0; i < st.length - 1; i++) {
    const a = st[i], b = st[i + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
    const t = L2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2)) : 0;
    const ex = x - (a.x + dx * t), ez = z - (a.z + dz * t), d = ex * ex + ez * ez;
    if (d < best) { best = d; h = a.h + (b.h - a.h) * t; }
  }
  return h;
}
// 路口判定:端點接觸其他車行道路(距中心線 ≤ 0.8 m,且非近乎同向的延續段);回傳斑馬線起點、標線跳過距離
const JUNC_SIN = 0.45;
function junctionInfo(ctx, r, ri, end, tx, tz) {
  const p = end ? r.pts[r.pts.length - 1] : r.pts[0];
  const list = cellList(ctx.roadGrid, p[0], p[1]);
  if (!list) return null;
  let ext = -1;
  for (const s of list) {
    if (s.ri === ri || !s.paved) continue;
    if (distToSeg(p[0], p[1], s.ax, s.az, s.bx, s.bz) > 0.8) continue;
    const L = Math.hypot(s.bx - s.ax, s.bz - s.az);
    const sin = L ? Math.abs((tx * (s.bz - s.az) - tz * (s.bx - s.ax)) / L) : 0;
    if (sin < JUNC_SIN) continue; // 同路的下一段/延續段,不是路口
    ext = Math.max(ext, s.half / sin); // 斜交路口沿本路方向佔的長度
  }
  if (ext < 0) return null;
  const s0 = Math.max(1.8, ext + 1.2);
  return { s0, skip: s0 + 4.4 };
}
// 本路中段被其他道路端點「T 形接入」時(未切段),回傳要淨空的沿線區間
function interiorJunctionSpans(r, ri, ends, cum) {
  const spans = [];
  for (const e of ends) {
    if (e.ri === ri) continue;
    let bestS = -1, bestD = 0.8;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
      const t = L2 ? Math.max(0, Math.min(1, ((e.x - a[0]) * dx + (e.z - a[1]) * dz) / L2)) : 0;
      const qx = a[0] + dx * t, qz = a[1] + dz * t, d = Math.hypot(e.x - qx, e.z - qz);
      if (d < bestD) { bestD = d; bestS = cum[i] + Math.sqrt(L2) * t; }
    }
    if (bestS < 0.5 || bestS > r.total - 0.5) continue; // 端點對端點由 junctionInfo 處理
    const pa = polyAt(r.pts, cum, Math.max(0, bestS - 1.0)), pb = polyAt(r.pts, cum, Math.min(r.total, bestS + 1.0));
    const lx = pb[0] - pa[0], lz = pb[1] - pa[1], ll = Math.hypot(lx, lz) || 1;
    const sin = Math.abs((lx / ll) * e.tz - (lz / ll) * e.tx);
    if (sin < JUNC_SIN) continue;
    const R = (e.half + e.walk) / sin + 1.2 + 4.4; // 相交道路半寬(含人行道)+斑馬線/停止線區
    spans.push([Math.max(0, bestS - R), Math.min(r.total, bestS + R)]);
  }
  return spans;
}
// 由 [0.8, total-0.8] 扣掉路口淨空區間,回傳可畫標線的線段
function markPieces(total, spans) {
  const end = total - 0.8, out = [];
  if (end <= 0.8) return out;
  let cur = 0.8;
  const sp = spans.map(([a, b]) => [Math.max(0, a), Math.min(total, b)]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  for (const [a, b] of sp) {
    if (b <= cur) continue;
    if (a > cur + 0.4) out.push([cur, Math.min(a, end)]);
    cur = Math.max(cur, b);
    if (cur >= end) break;
  }
  if (cur < end - 0.4) out.push([cur, end]);
  return out.filter(([a, b]) => b - a >= 0.4);
}
function addMarkings(ctx, rds) {
  ctx.rds = rds;
  const B = ctx.marks;
  const ends = [];
  for (let i = 0; i < rds.length; i++) {
    const q = rds[i];
    if (!q.paved) continue;
    const n = q.pts.length, p0 = q.pts[0], p1 = q.pts[1], pn = q.pts[n - 1], pm = q.pts[n - 2];
    const l0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, l1 = Math.hypot(pn[0] - pm[0], pn[1] - pm[1]) || 1;
    const half = q.width / 2, walk = q.hasWalk ? WALK_W : 0;
    ends.push({ ri: i, x: p0[0], z: p0[1], tx: (p1[0] - p0[0]) / l0, tz: (p1[1] - p0[1]) / l0, half, walk });
    ends.push({ ri: i, x: pn[0], z: pn[1], tx: (pn[0] - pm[0]) / l1, tz: (pn[1] - pm[1]) / l1, half, walk });
  }
  for (let ri = 0; ri < rds.length; ri++) {
    const r = rds[ri];
    if (!r.paved || r.code > 4) continue;
    const pts = r.pts, n = pts.length, cum = polyCum(pts);
    let t0x = pts[1][0] - pts[0][0], t0z = pts[1][1] - pts[0][1], L0 = Math.hypot(t0x, t0z) || 1;
    let t1x = pts[n - 1][0] - pts[n - 2][0], t1z = pts[n - 1][1] - pts[n - 2][1], L1 = Math.hypot(t1x, t1z) || 1;
    const j0 = junctionInfo(ctx, r, ri, false, t0x / L0, t0z / L0);
    const j1 = junctionInfo(ctx, r, ri, true, t1x / L1, t1z / L1);
    const spans = interiorJunctionSpans(r, ri, ends, cum);
    if (j0) spans.push([0, j0.skip]);
    if (j1) spans.push([r.total - j1.skip, r.total]);
    const pieces = markPieces(r.total, spans);
    const yBase = (x, z) => ribbonHeight(r, x, z) + r.lift;
    const yY = (x, z) => yBase(x, z) + 0.022; // 黃線最低
    const yW = (x, z) => yBase(x, z) + 0.036;
    for (const [a, b] of pieces) {
      if (r.code <= 4 && r.width >= 7) {
        // 中央雙黃實線:止於路口 R 之外
        for (const off of [0.11, -0.11]) {
          const l = subPolyline(offsetLine(pts, off), cum, a, b);
          if (l.length >= 2) stripMark(B, l, 0.06, yY, C_YELLOW);
        }
      }
      if (r.width >= 13) {
        for (const off of [r.width / 4, -r.width / 4]) {
          const line = offsetLine(pts, off);
          let s = a;
          for (; s + 4 <= b + 1e-6; s += 12) {
            stripMark(B, [polyAt(line, cum, s), polyAt(line, cum, s + 4)], 0.075, yW, C_MARK);
          }
        }
      }
      if (r.width >= 9) {
        for (const off of [r.width / 2 - 0.35, -(r.width / 2 - 0.35)]) {
          const l = subPolyline(offsetLine(pts, off), cum, a, b);
          if (l.length >= 2) stripMark(B, l, 0.06, yW, C_MARK);
        }
      }
    }
    if (r.width >= 7 && r.total >= 10) {
      if (j0) drawJunction(ctx, r, true, j0);
      if (j1) drawJunction(ctx, r, false, j1);
    }
  }
}
function drawJunction(ctx, r, fromStart, j) {
  const B = ctx.marks, w = r.width;
  const pts = fromStart ? r.pts : r.pts.slice().reverse();
  const cum = polyCum(pts), total = cum[cum.length - 1];
  const s0 = j.s0;
  if (total < s0 + 5) return;
  // 標線高度依交會處最高路面統一計算(相交各路 lift 與 ribbon 高度的最大值),避免路面斜切斑馬線
  const p = fromStart ? pts[0] : pts[pts.length - 1];
  let maxLift = r.lift;
  const near = cellList(ctx.roadGrid, p[0], p[1]) || [];
  for (const s of near) if (distToSeg(p[0], p[1], s.ax, s.az, s.bx, s.bz) < 0.8) maxLift = Math.max(maxLift, ctx.rds[s.ri].lift);
  const yFn = (x, z) => {
    let h = ribbonHeight(r, x, z);
    for (const s of cellList(ctx.roadGrid, x, z) || []) {
      if (s.ri === r.ri) continue;
      if (distToSeg(x, z, s.ax, s.az, s.bx, s.bz) < 1.2) h = Math.max(h, ribbonHeight(ctx.rds[s.ri], x, z));
    }
    return h + maxLift + 0.052; // 斑馬線/停止線高於黃白標線
  };
  // 斑馬線:沿路方向 3 m 寬(白條 0.5 m、間隔 0.5 m),位於橫向道路車道外緣之外
  const a = polyAt(pts, cum, s0), b = polyAt(pts, cum, s0 + 3.0);
  for (let u = -(w / 2 - 0.9); u <= w / 2 - 0.9 + 1e-6; u += 1.0) {
    stripMark(B, offsetLine([a, b], u), 0.25, yFn, C_MARK);
  }
  // 停止線:斑馬線後方 0.6 m、寬 0.4 m,橫跨車道
  stripMark(B, [polyAt(pts, cum, s0 + 3.6), polyAt(pts, cum, s0 + 4.0)], w / 2 - 0.35, yFn, C_MARK);
}

// ---------- 建築幾何 ----------
function addWallQuad(B, a, b, y0, y1, c, m) {
  const i0 = B.pos.length / 3;
  const va = vert(B, a[0], y0, a[1], c, m); B.uv[va * 2] = a[0] / 4; B.uv[va * 2 + 1] = y0 / 4;
  const vb = vert(B, b[0], y0, b[1], c, m); B.uv[vb * 2] = b[0] / 4; B.uv[vb * 2 + 1] = y0 / 4;
  const vc = vert(B, b[0], y1, b[1], c, m); B.uv[vc * 2] = b[0] / 4; B.uv[vc * 2 + 1] = y1 / 4;
  const vd = vert(B, a[0], y1, a[1], c, m); B.uv[vd * 2] = a[0] / 4; B.uv[vd * 2 + 1] = y1 / 4;
  B.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
}
function addWalls(B, ring, y0, y1, col, m) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05) continue;
    addWallQuad(B, a, b, y0, y1, col, m);
  }
}
function addFlatQuad(B, a, b, c, d, y, col) {
  const i0 = B.pos.length / 3;
  for (const p of [a, b, c, d]) vert(B, p[0], y, p[1], col);
  B.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
}
function addRoof(B, ring, y, col) {
  let faces;
  try { faces = THREE.ShapeUtils.triangulateShape(ring.map(p => new THREE.Vector2(p[0], p[1])), []); } catch (e) { return; }
  if (!faces.length) return;
  const rb = B.pos.length / 3;
  const rc = [col[0] * 1.04, col[1] * 1.04, col[2] * 1.04];
  for (const p of ring) vert(B, p[0], y, p[1], rc);
  for (const f of faces) B.idx.push(rb + f[0], rb + f[2], rb + f[1]);
}
function addBox(B, x0, z0, x1, z1, y0, y1, col, topCol) {
  const t = topCol || col;
  const sides = [[[x0, z0], [x1, z0]], [[x1, z0], [x1, z1]], [[x1, z1], [x0, z1]], [[x0, z1], [x0, z0]]];
  for (const [a, b] of sides) addWallQuad(B, a, b, y0, y1, col);
  addFlatQuad(B, [x0, z0], [x1, z0], [x1, z1], [x0, z1], y1, t);
}
function addParapet(B, ring, top, col) {
  const n = ring.length, th = 0.22, ph = 1.2, pc = [col[0] * 0.88, col[1] * 0.88, col[2] * 0.88];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez);
    if (L < 0.1) continue;
    const tx = ex / L, tz = ez / L, nx = -tz, nz = tx;
    const a2 = [a[0] - tx * th * 0.5, a[1] - tz * th * 0.5], b2 = [b[0] + tx * th * 0.5, b[1] + tz * th * 0.5];
    const a3 = [a2[0] + nx * th, a2[1] + nz * th], b3 = [b2[0] + nx * th, b2[1] + nz * th];
    addWallQuad(B, a2, b2, top, top + ph, pc);
    addWallQuad(B, b3, a3, top, top + ph, pc);
    addFlatQuad(B, a2, b2, b3, a3, top + ph, [pc[0] * 1.06, pc[1] * 1.06, pc[2] * 1.06]);
  }
}
function addRoofBoxes(ctx, ring, cx, cz, top, col) {
  const B = ctx.prop, seed = cx * 0.071 + cz * 0.137;
  const placed = [];
  // 在屋頂多邊形內找不重疊的落點(k 為種子序號)
  const spot = (rad, k) => {
    const v = ring[Math.floor(hash(seed + k * 3.1 + 1.7) * ring.length) % ring.length];
    const t = 0.18 + hash(seed + k * 5.3 + 2.9) * 0.42;
    const px = cx + (v[0] - cx) * t, pz = cz + (v[1] - cz) * t;
    for (const p of placed) if (Math.hypot(p[0] - px, p[1] - pz) < p[2] + rad + 0.35) return null;
    if (![[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sx, sz]) => pointInRing(px + sx * rad, pz + sz * rad, ring))) return null;
    placed.push([px, pz, rad]);
    return [px, pz];
  };
  const pushB = (mat, x, y, z, sx, sy, sz, rot) => { let a = ctx.fxBox.get(mat); if (!a) ctx.fxBox.set(mat, a = []); a.push(x, y, z, sx, sy, sz, rot); };
  const pushC = (mat, x, y, z, d, h) => { let a = ctx.fxCyl.get(mat); if (!a) ctx.fxCyl.set(mat, a = []); a.push(x, y, z, d, h); };
  // 樓梯間/機房
  const n = 1 + Math.floor(hash(seed) * 2);
  for (let k = 0; k < n; k++) {
    const hw = 1.1 + hash(seed + k * 7.7 + 0.3) * 1.3, hd = 0.9 + hash(seed + k * 9.1 + 4.1) * 1.1;
    const bh = 1.4 + hash(seed + k * 11.3 + 6.7) * 1.8;
    const pos = spot(Math.max(hw, hd), k);
    if (!pos) continue;
    const [px, pz] = pos;
    const g = 0.50 + hash(seed + k * 13.7) * 0.12, c = lin([g, g, g - 0.015]);
    addBox(B, px - hw, pz - hd, px + hw, pz + hd, top, top + bh, c, [c[0] * 1.08, c[1] * 1.08, c[2] * 1.08]);
  }
  // 不鏽鋼水塔:水泥/鋼架底座 + 圓桶 + 桶蓋
  if (hash(seed + 23.1) > 0.22) {
    const tanks = 1 + Math.floor(hash(seed + 27.7) * 2);
    for (let k = 0; k < tanks; k++) {
      const r = 0.55 + hash(seed + k * 4.3 + 31.0) * 0.22, th = 1.5 + hash(seed + k * 2.9 + 37.0) * 0.6;
      const pos = spot(r * 1.1, k + 5);
      if (!pos) continue;
      const [px, pz] = pos, stand = 0.42;
      pushB(FX.mSteel, px, top + stand / 2, pz, r * 1.55, stand, r * 1.55, 0);
      pushC(FX.mTank, px, top + stand + th / 2, pz, r * 2, th);
      pushC(FX.mSteel, px, top + stand + th + 0.05, pz, r * 1.15, 0.1);
    }
  }
  // 冷氣室外機(淺灰機體 + 深色底座)
  const acs = 1 + Math.floor(hash(seed + 41.3) * 3);
  for (let k = 0; k < acs; k++) {
    const pos = spot(0.55, k + 9);
    if (!pos) continue;
    const [px, pz] = pos, yaw = hash(seed + k * 3.7 + 43.0) * Math.PI;
    pushB(FX.mIron, px, top + 0.03, pz, 0.95, 0.06, 0.5, yaw);
    pushB(FX.mAC, px, top + 0.42, pz, 0.85, 0.72, 0.36, yaw);
  }
}
// 臨寬路(路寬 ≥12 m、距路緣 ≤3 m)且最接近的那條邊
function wideRoadEdge(ctx, ring) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 3) continue;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    const list = cellList(ctx.roadGrid, mx, mz);
    if (!list) continue;
    for (const s of list) {
      if (!s.wide) continue;
      const d = distToSeg(mx, mz, s.ax, s.az, s.bx, s.bz) - s.half;
      if (d <= 3.1 && d < bd) { bd = d; best = i; }
    }
  }
  return best;
}
function addBuilding(ctx, entry) {
  const h = entry[0];
  let ring = toRing(entry, 1);
  if (ring.length < 3) return;
  let area = ringArea(ring);
  if (Math.abs(area) < 8) return;
  if (area < 0) { ring.reverse(); area = -area; }
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cz += p[1]; }
  cx /= ring.length; cz /= ring.length;
  if (ctx.sub && (Math.floor(cx / 225) !== ctx.sub.six || Math.floor(cz / 225) !== ctx.sub.siz)) return;
  // 官方 NLSC 屋頂覆蓋:中心 + 頂點有 ≥50% 落在官方屋頂內就跳過(不重複疊圖)
  // Ring 0(detail)不跳過:改用 NLSC 屋頂高度作 OSM 建築的真實高度,並以 OSM 足跡抑制該區 NLSC
  let cov = nlscRoofAt(cx, cz) > 0 ? 1 : 0;
  for (const p of ring) if (nlscRoofAt(p[0], p[1]) > 0) cov++;
  if (!ctx.detail && cov / (ring.length + 1) >= 0.5) { ctx.st.skippedNlsc++; return; }
  // 每棟輪廓內縮 5 cm:相鄰連棟共用牆面不再完全貼合,避免垂直閃爍
  ring = insetRing(ring, 0.05);
  if (Math.abs(ringArea(ring)) < 6) return;
  let minH = 1e9, maxH = -1e9; cx = 0; cz = 0;
  for (const p of ring) {
    cx += p[0]; cz += p[1];
    const t = W.heightAt(p[0], p[1]);
    if (t < minH) minH = t; if (t > maxH) maxH = t;
  }
  cx /= ring.length; cz /= ring.length;
  const base = minH - 0.6;
  const gy = W.heightAt(cx, cz);
  let top = Math.max(gy + h, maxH + 2.5);
  if (top - base < 3) return;
  // Ring 0:NLSC 屋頂高度為真實高度上限
  if (ctx.detail) {
    const nh = nlscRoofHeight(cx, cz);
    if (nh > 0) top = Math.max(top, nh);
  }
  const sty = pickBuildingStyle(hash(cx * 0.013 + cz * 0.017));
  const col = lin(sty.col);
  const fmeta = [gy, sty.style, 0];
  // 記入排除樹/家具用的完整足跡
  let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
  for (const p of ring) { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); bz0 = Math.min(bz0, p[1]); bz1 = Math.max(bz1, p[1]); }
  const bo = { ring, x0: bx0, x1: bx1, z0: bz0, z1: bz1 };
  ctx.buildings.push(bo);
  gridAdd(ctx.bldGrid, bx0 - 2, bz0 - 2, bx1 + 2, bz1 + 2, bo);

  const fac = ctx.fac, prop = ctx.prop;
  let edge = -1, inset = null;
  const slabY = gy + 3.6;
  if (h >= 7 && top - slabY >= 2.2) edge = wideRoadEdge(ctx, ring);
  let nx = 0, nz = 0, ax = 0, az = 0, ex = 0, ez = 0;
  if (edge >= 0) {
    const n = ring.length, a = ring[edge], b = ring[(edge + 1) % n];
    ex = b[0] - a[0]; ez = b[1] - a[1]; const L = Math.hypot(ex, ez);
    nx = -ez / L; nz = ex / L; ax = a[0]; az = a[1]; // 街面邊(CCW 內側在左)
    const DEPTH = 2.5, ir = ring.map(p => [p[0], p[1]]);
    ir[edge] = [a[0] + nx * DEPTH, a[1] + nz * DEPTH];
    ir[(edge + 1) % n] = [b[0] + nx * DEPTH, b[1] + nz * DEPTH];
    if (Math.abs(ringArea(ir)) >= area * 0.3) inset = ir;
  }
  addObstaclePoly(ctx.owner, inset || ring, false, top + 1.2);
  ctx.st.buildings++;
  if (inset) {
    ctx.st.arcades++;
    const groundCol = [col[0] * 0.5 + 0.32, col[1] * 0.5 + 0.31, col[2] * 0.5 + 0.29]; // 一樓明亮淺色牆
    addWalls(fac, inset, base, slabY, groundCol, fmeta);
    addWalls(fac, ring, slabY, top, col, fmeta);
    addRoof(fac, ring, top, col);
    // 騎樓天花板(樓板底面,朝向下方):街面邊 a→b 與退縮邊之間的淺灰斜面
    addFlatQuad(prop, [ax, az], [ax + ex, az + ez], [ax + ex + nx * 2.5, az + ez + nz * 2.5], [ax + nx * 2.5, az + nz * 2.5], slabY - 0.015, C_SOFFIT);
    // 街面邊方柱 0.36 m(略內縮 0.22 m 不凸出人行道)
    const cols = Math.max(2, Math.round(Math.hypot(ex, ez) / 4.2) + 1);
    const cc = [col[0] * 0.85, col[1] * 0.85, col[2] * 0.85];
    for (let k = 0; k < cols; k++) {
      const t = k / (cols - 1);
      const px = ax + ex * t + nx * 0.22, pz = az + ez * t + nz * 0.22;
      addBox(prop, px - 0.18, pz - 0.18, px + 0.18, pz + 0.18, base, slabY, cc, cc);
      addObstacleCircle(ctx.owner, px, pz, 0.28, 0, base, slabY - base);
    }
    // 騎樓招牌帶:一樓樓板下方沿街面分段彩色招牌(無文字),微凸出騎樓柱線
    const Ls = Math.hypot(ex, ez), sgn = hash(cx * 0.03 + cz * 0.041);
    const s0 = slabY - 0.92, s1 = slabY - 0.08, sxu = ex / Ls, szu = ez / Ls, ox = -nx, oz = -nz;
    const span = 3.6 + sgn * 2.8;
    for (let u = 0; u < Ls - 0.5; u += span) {
      const u1 = Math.min(Ls, u + span - 0.08);
      const c = lin(SIGN_COLS[Math.floor(hash(sgn * 91.7 + u * 0.37 + cx * 0.011) * SIGN_COLS.length) % SIGN_COLS.length]);
      const o = 0.10 + 0.06 * hash(sgn * 13.1 + u * 0.91);
      const p0 = [ax + sxu * u + ox * o, az + szu * u + oz * o], p1 = [ax + sxu * u1 + ox * o, az + szu * u1 + oz * o];
      addWallQuad(prop, p0, p1, s0, s1, c);
      addFlatQuad(prop, p0, p1, [p1[0] + nx * 0.14, p1[1] + nz * 0.14], [p0[0] + nx * 0.14, p0[1] + nz * 0.14], s1, [c[0] * 1.12, c[1] * 1.12, c[2] * 1.12]);
      addFlatQuad(prop, p0, p1, [p1[0] + nx * 0.14, p1[1] + nz * 0.14], [p0[0] + nx * 0.14, p0[1] + nz * 0.14], s0, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]);
    }
  } else {
    addWalls(fac, ring, base, top, col, fmeta);
    addRoof(fac, ring, top, col);
  }
  addParapet(prop, ring, top, col);
  addRoofBoxes(ctx, ring, cx, cz, top, col);
  if (ctx.detail) ctx.nlscFootprints.push(ring); // Ring 0:OSM 足跡抑制 NLSC(碰撞與 shader 遮罩)
  // Ring 0:實體 3D 模組(內凹窗框+玻璃、陽台、冷氣架),以世界座標雜湊決定,InstancedMesh 統一實例化
  if (ctx.detail) {
    const mod = (mat, x, y, z, sx, sy, sz, rot) => { let a = ctx.modBox.get(mat); if (!a) ctx.modBox.set(mat, a = []); a.push(x, y, z, sx, sy, sz, rot); };
    const n = ring.length;
    for (let ei = 0; ei < n; ei++) {
      const a = ring[ei], b = ring[(ei + 1) % n];
      const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez);
      if (L < 1.2) continue;
      const nx = -ez / L, nz = ex / L; // CCW 環的內側法線(同騎樓判定),外側取負
      const ox = -nx, oz = -nz, yaw = Math.atan2(ex, ez);
      for (let fl = 0, y = base + 3.2; y + 1.6 < top; fl++, y += 3.2) {
        for (let u = 1.4; u < L - 0.7; u += 2.7) {
          if (hash(cx * 0.13 + cz * 0.071 + ei * 17.3 + fl * 3.1 + u * 0.37) < 0.25) continue; // 盲牆
          const px = a[0] + ex * u / L + ox * 0.07, pz = a[1] + ez * u / L + oz * 0.07;
          mod(FX.mFrame, px, y + 0.8, pz, 1.5, 1.6, 0.12, yaw);
          mod(FX.mGlass, px + ox * 0.07, y + 0.8, pz + oz * 0.07, 1.3, 1.4, 0.06, yaw);
        }
        if (hash(cx * 0.29 + cz * 0.11 + ei * 7.7 + fl * 5.3) > 0.72 && L > 3) {
          const u = L * 0.5;
          mod(FX.mBalcony, a[0] + ex * u / L + ox * 0.8, y + 0.1, a[1] + ez * u / L + oz * 0.8, 2.2, 0.12, 1.2, yaw);
        }
        if (hash(cx * 0.41 + cz * 0.23 + ei * 3.9 + fl * 7.1) > 0.55) {
          const u = L * (0.2 + hash(ei * 3.3 + fl * 1.7) * 0.5);
          mod(FX.mAC, a[0] + ex * u / L + ox * 0.25, y + 0.4, a[1] + ez * u / L + oz * 0.25, 0.8, 0.5, 0.45, yaw);
        }
      }
    }
  }
}

// ---------- 地形貼合多邊形(綠地/鋪面) ----------
function addArea(B, ring, color, lift) {
  const pts = ring.map(p => new THREE.Vector2(p[0], p[1]));
  let faces;
  try { faces = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { return; }
  if (!faces.length) return;
  const push = (a, b, c) => {
    const i0 = B.pos.length / 3;
    for (const p of [a, b, c]) {
      const vi = vert(B, p.x, W.heightAt(p.x, p.y) + lift, p.y, color);
      B.uv[vi * 2] = p.x / 4; B.uv[vi * 2 + 1] = p.y / 4; // 世界座標 4 m 瓷片 uv
    }
    B.idx.push(i0, i0 + 1, i0 + 2);
  };
  // 細分到約 40 m(最多 3 層)讓綠地/鋪面貼合 374 m 地形網格,同時控制頂點數量
  const rec = (a, b, c, d) => {
    const ab = Math.hypot(a.x - b.x, a.y - b.y), bc = Math.hypot(b.x - c.x, b.y - c.y), ca = Math.hypot(c.x - a.x, c.y - a.y);
    if (d <= 0 || Math.max(ab, bc, ca) <= 40) { push(a, b, c); return; }
    const mab = new THREE.Vector2().addVectors(a, b).multiplyScalar(0.5);
    const mbc = new THREE.Vector2().addVectors(b, c).multiplyScalar(0.5);
    const mca = new THREE.Vector2().addVectors(c, a).multiplyScalar(0.5);
    rec(a, mab, mca, d - 1); rec(mab, b, mbc, d - 1); rec(mca, mbc, c, d - 1); rec(mab, mbc, mca, d - 1);
  };
  for (const f of faces) rec(pts[f[0]], pts[f[1]], pts[f[2]], 3);
}
// 綠地外緣 15 cm 水泥緣石帶(貼合地形;ECW 環向內偏移)
function addEdgeBorder(B, ring, w, lift, col) {
  if (ring.length < 3 || Math.abs(ringArea(ring)) < 4) return;
  const inner = insetRing(ring, w);
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], c = inner[(i + 1) % n], d = inner[i];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 18));
    for (let j = 0; j < k; j++) {
      const t0 = j / k, t1 = (j + 1) / k;
      const p = [
        [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
        [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
        [d[0] + (c[0] - d[0]) * t1, d[1] + (c[1] - d[1]) * t1],
        [d[0] + (c[0] - d[0]) * t0, d[1] + (c[1] - d[1]) * t0],
      ];
      const i0 = B.pos.length / 3;
      for (const q of p) vert(B, q[0], W.heightAt(q[0], q[1]) + lift, q[1], col);
      B.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    }
  }
}

// ---------- 排除檢查(樹/街道家具 vs 建築、NLSC、道路、水) ----------
function inBuilding(ctx, x, z, margin) {
  const list = cellList(ctx.bldGrid, x, z);
  if (!list) return false;
  for (const b of list) {
    if (x < b.x0 - margin || x > b.x1 + margin || z < b.z0 - margin || z > b.z1 + margin) continue;
    if (pointInRing(x, z, b.ring)) return true;
    if (margin > 0) {
      const r = b.ring;
      for (let i = 0; i < r.length; i++) {
        const a = r[i], q = r[(i + 1) % r.length];
        if (distToSeg(x, z, a[0], a[1], q[0], q[1]) < margin) return true;
      }
    }
  }
  return false;
}
function inWater(ctx, x, z) {
  for (const w of ctx.waters) {
    if (x < w.x0 || x > w.x1 || z < w.z0 || z > w.z1) continue;
    if (pointInRing(x, z, w.ring)) return true;
  }
  return false;
}
function inCarriageway(ctx, x, z, margin) {
  const list = cellList(ctx.roadGrid, x, z);
  if (!list) return false;
  for (const s of list) if (s.paved && distToSeg(x, z, s.ax, s.az, s.bx, s.bz) < s.half + margin) return true;
  return false;
}
function onOrNearRoad(ctx, x, z, extra) {
  const list = cellList(ctx.roadGrid, x, z);
  if (!list) return false;
  for (const s of list) {
    const lim = s.half + s.walk + (s.paved ? extra : 0.3);
    if (distToSeg(x, z, s.ax, s.az, s.bx, s.bz) < lim) return true;
  }
  return false;
}
function nearPath(ctx, x, z) {
  let bd = 8, bx = 0, bz = 0;
  const list = cellList(ctx.roadGrid, x, z);
  if (!list) return null;
  for (const s of list) {
    const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz;
    const t = L2 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2)) : 0;
    const qx = s.ax + t * dx, qz = s.az + t * dz, d = Math.hypot(x - qx, z - qz);
    if (d > 0.1 && d < bd) { bd = d; bx = qx; bz = qz; }
  }
  return bd < 8 ? Math.atan2(bx - x, bz - z) : null;
}

// ---------- 樹木 ----------
function makeTree(ctx, x, z, s, seed, hi) {
  const rot = hash(seed * 7.13) * 6.283;
  const rx = s * (2.0 + hash(seed * 3.7) * 1.0), ry = s * (2.0 + hash(seed * 5.1) * 1.0);
  const y = groundAt(x, z);
  ctx.trees.push({ x, z, y, s, rx, ry, rot, hi: !!hi });
  addObstacleCircle(ctx.owner, x, z, 0.24 * s + 0.06, 0, y, 4.4 * s); // 樹幹碰撞/遮擋
  addCrown(ctx.owner, x, z, y + 4.4 * s + ry * 0.45, rx, ry);
  ctx.st.trees++;
}
const START_X = W.wx(121.5355), START_Z = W.wz(25.0315);
function addTrees(ctx, data, six, siz, ring) {
  const hi = ring === 0;
  const inSub = (x, z) => Math.floor(x / 225) === six && Math.floor(z / 225) === siz;
  let seed = 1;
  for (let i = 0; i + 1 < (data.trees || []).length; i += 2) {
    const x = W.wx(data.trees[i]), z = W.wz(data.trees[i + 1]);
    if (!inSub(x, z)) continue;
    if (inBuilding(ctx, x, z, 0.5) || nlscRoofAt(x, z) > 0 || onOrNearRoad(ctx, x, z, 0.3) || inWater(ctx, x, z)) continue;
    makeTree(ctx, x, z, 0.8 + hash(seed * 1.9) * 0.45, seed++, hi);
  }
  // 公園/花園內依真實邊界散布(避開建築、道路含人行道、水池與起點 18 m);森林以較疏間距長出較大樹冠
  for (let pi = 0; pi < ctx.parks.length; pi++) {
    const pr = ctx.parks[pi].ring, b = ctx.parks[pi], SPACING = b.wild ? 24 : 14, skip = b.wild ? 0.32 : 0.18;
    for (let gx = Math.floor(b.x0 / SPACING); gx <= Math.floor(b.x1 / SPACING); gx++) {
      for (let gz = Math.floor(b.z0 / SPACING); gz <= Math.floor(b.z1 / SPACING); gz++) {
        const h = hash(gx * 127.1 + gz * 311.7 + pi * 17.3 + 3.1);
        if (h < skip) continue;
        const x = (gx + 0.2 + hash(gx * 3.1 + gz * 7.7 + pi) * 0.6) * SPACING;
        const z = (gz + 0.2 + hash(gx * 5.3 + gz * 2.9 + pi) * 0.6) * SPACING;
        if (!inSub(x, z)) continue;
        if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
        if (Math.hypot(x - START_X, z - START_Z) < 18) continue;
        if (!pointInRing(x, z, pr)) continue;
        if (inWater(ctx, x, z)) continue;
        if (inBuilding(ctx, x, z, 0.8) || nlscRoofAt(x, z) > 0) continue;
        if (onOrNearRoad(ctx, x, z, 2.2)) continue;
        const s = (b.wild ? 1.0 : 0.85) + hash(gx * 9.1 + gz * 4.3 + pi) * 0.5;
        makeTree(ctx, x, z, s, 90000 + gx * 131 + gz * 17 + pi, hi);
      }
    }
  }
}

// ---------- 路口轉角補面:人行道在路口被切開後,相鄰兩臂路緣交點到人行道外緣之間會露出地形,鋪上柏油補齊 ----------
function addJunctionPads(ctx, rds) {
  const seen = new Set(), top = lin([0.275, 0.28, 0.295]);
  const tri = (a, b, c) => {
    const ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    if (ny < 0) { const t = b; b = c; c = t; }
    const i0 = ctx.road.pos.length / 3, v = ctx.road.pos;
    for (const q of [a, b, c]) vert(ctx.road, q[0], q[2], q[1], top);
    ctx.road.idx.push(i0, i0 + 1, i0 + 2);
  };
  for (const r of rds) {
    if (!r.paved) continue;
    for (const end of [0, 1]) {
      const p = end ? r.pts[r.pts.length - 1] : r.pts[0];
      const key = Math.round(p[0] / 0.8) + ',' + Math.round(p[1] / 0.8);
      if (seen.has(key)) continue;
      seen.add(key);
      const list = cellList(ctx.roadGrid, p[0], p[1]) || [];
      const arms = [];
      for (const s of list) {
        if (!s.paved || distToSeg(p[0], p[1], s.ax, s.az, s.bx, s.bz) > 0.8) continue;
        const dx = s.bx - s.ax, dz = s.bz - s.az, L = Math.hypot(dx, dz);
        if (L < 0.5) continue;
        const ux = dx / L, uz = dz / L, t = (p[0] - s.ax) * ux + (p[1] - s.az) * uz;
        const qx = s.ax + ux * Math.max(0, Math.min(L, t)), qz = s.az + uz * Math.max(0, Math.min(L, t));
        const mk = (ax, az) => arms.push({ ux: ax, uz: az, qx, qz, half: s.half, walk: s.walk, ri: s.ri, ang: Math.atan2(az, ax) });
        if (t > 0.5 && t < L - 0.5) { mk(ux, uz); mk(-ux, -uz); } else if (t <= 0.5) mk(ux, uz); else mk(-ux, -uz);
      }
      const n = arms.length;
      if (n < 2) continue;
      arms.sort((a, b) => a.ang - b.ang);
      for (let i = 0; i < n; i++) {
        const A = arms[i], B = arms[(i + 1) % n];
        const gap = B.ang + (i + 1 === n ? Math.PI * 2 : 0) - A.ang;
        if (gap < 0.12 || gap > Math.PI - 0.05 || (A.walk <= 0 && B.walk <= 0)) continue; // 同向延續或無人行道不補
        let nax = -A.uz, naz = A.ux; if (nax * B.ux + naz * B.uz < 0) { nax = -nax; naz = -naz; }
        let nbx = -B.uz, nbz = B.ux; if (nbx * A.ux + nbz * A.uz < 0) { nbx = -nbx; nbz = -nbz; }
        const det = nax * nbz - naz * nbx;
        if (Math.abs(det) < 0.1) continue;
        const bA = A.half + A.qx * nax + A.qz * naz, bB = B.half + B.qx * nbx + B.qz * nbz;
        const cx = (bA * nbz - naz * bB) / det, cz = (nax * bB - bA * nbx) / det;
        if (Math.hypot(cx - p[0], cz - p[1]) > 14) continue;
        // 外緣多延伸 1 m:人行道站距 3 m,路口旁第一站可能離路緣 0.3~3.3 m,延伸段補滿站距造成的缺角
        const wa = (A.walk > 0 ? A.walk : 0) + 1, wb = (B.walk > 0 ? B.walk : 0) + 1, ht = 0.02;
        const yAt = (x, z) => Math.max(ribbonHeight(rds[A.ri], x, z) + rds[A.ri].lift, ribbonHeight(rds[B.ri], x, z) + rds[B.ri].lift) + ht;
        const V = [[cx, cz], [cx + nax * wa, cz + naz * wa], [cx + nax * wa + nbx * wb, cz + naz * wa + nbz * wb], [cx + nbx * wb, cz + nbz * wb]]
          .map(([x, z]) => [x, z, yAt(x, z)]);
        const poly = [V[0], V[1], V[2], V[3]].filter((q, k, arr) => k === 0 || Math.hypot(q[0] - arr[k - 1][0], q[1] - arr[k - 1][1]) > 0.05);
        if (poly.length >= 3) {
          for (let k = 1; k + 1 < poly.length; k++) tri(poly[0], poly[k], poly[k + 1]);
          addSurfRing(ctx.owner, poly.map(q => [q[0], q[1]]), Math.max(rds[A.ri].lift, rds[B.ri].lift) + ht);
        }
      }
    }
  }
}

// ---------- 路口號誌與沿路路燈(程序化,沿車行道路) ----------
// 台灣車輛號誌樣式:懸臂式、橫向三色燈箱(面向來車由左至右紅/黃/綠)、每燈獨立遮光罩、吊掛於懸臂下,
// 燈桿上另有行人號誌(上紅下綠)與懸臂上的綠底白框路名牌(無文字)
function addSignalsAndLamps(ctx, rds, addBoxF, addCylF, addDiscF) {
  for (const r of rds) {
    if (!r.paved || r.width < 7) continue;
    const pts = r.pts, n = pts.length, cum = polyCum(pts), total = cum[cum.length - 1];
    if (r.code <= 5) for (const end of [0, 1]) {
      const p = end ? pts[n - 1] : pts[0], q = end ? pts[n - 2] : pts[1];
      let tx = p[0] - q[0], tz = p[1] - q[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
      const list = cellList(ctx.roadGrid, p[0], p[1]);
      if (!list) continue;
      let ext = -1, seed = r.ri * 1.37;
      for (const s of list) {
        if (s.ri === r.ri || !s.paved) continue;
        if (distToSeg(p[0], p[1], s.ax, s.az, s.bx, s.bz) > 0.8) continue;
        const sl = Math.hypot(s.bx - s.ax, s.bz - s.az) || 1;
        const sin = Math.abs((tx * (s.bz - s.az) - tz * (s.bx - s.ax)) / sl);
        if (sin < JUNC_SIN) continue;
        ext = Math.max(ext, s.half / sin); seed += s.ax * 0.013 + s.az * 0.017 + sin;
      }
      if (ext < 0 || total < ext + 10) continue;
      const back = Math.max(1.8, ext + 1.2) + 0.5;
      const c = polyAt(pts, cum, end ? total - back : back); // 近停止線處
      const rx = -tz, rz = tx; // 行進方向右側(台灣靠右行駛,燈桿設於右側人行道)
      const off = r.width / 2 + 0.65, sx = c[0] + rx * off, sz = c[1] + rz * off;
      if (inBuilding(ctx, sx, sz, 0.3) || nlscRoofAt(sx, sz) > 0 || inWater(ctx, sx, sz) || inCarriageway(ctx, sx, sz, 0.25)) continue;
      const y = groundAt(sx, sz);
      addCylF(FX.mPole, sx, y + 3.1, sz, 0.18, 6.2);
      addObstacleCircle(ctx.owner, sx, sz, 0.22, 1, y, 6.2);
      const dx = -rx, dz = -rz, armLen = Math.max(2.4, r.width / 2 - 0.3), yaw = Math.atan2(dx, dz), armY = y + 5.86;
      addBoxF(FX.mPole, sx + dx * (armLen * 0.5 + 0.1), armY, sz + dz * (armLen * 0.5 + 0.1), 0.12, 0.12, armLen, yaw); // 懸臂
      const fx = -tx, fz = -tz, yawF = Math.atan2(fx, fz); // 燈面朝來車
      const vxr = fz, vzr = -fx; // 面向來車時畫面右方
      const hx = sx + dx * (armLen - 0.55), hz = sz + dz * (armLen - 0.55), hy = armY - 0.42;
      addBoxF(FX.mPole, hx, armY - 0.13, hz, 0.07, 0.26, 0.07, yawF); // 吊架
      addBoxF(FX.mSignal, hx, hy, hz, 1.24, 0.46, 0.20, yawF); // 橫向燈箱
      const lit = hash(seed + ext * 0.73 + end * 3.1) > 0.5 ? 0 : 2; // 0 紅 1 黃 2 綠
      const lens = [[FX.mRed, -0.40, 0], [FX.mAmber, 0, 1], [FX.mGreen, 0.40, 2]];
      for (const [mat, lx, j] of lens) {
        const ox = vxr * lx, oz = vzr * lx;
        addDiscF(j === lit ? mat : FX.mOff, hx + ox + fx * 0.105, hy, hz + oz + fz * 0.105, yawF, 0.30);
        addBoxF(FX.mSignal, hx + ox + fx * 0.11, hy + 0.195, hz + oz + fz * 0.11, 0.34, 0.035, 0.24, yawF); // 遮光罩
      }
      // 懸臂上的路名牌(綠底白框)
      const px = sx + dx * (armLen * 0.45), pz = sz + dz * (armLen * 0.45);
      addBoxF(FX.mSignWhite, px + fx * 0.02, armY - 0.22, pz + fz * 0.02, 0.92, 0.30, 0.04, yawF);
      addBoxF(FX.mSignGreen, px + fx * 0.045, armY - 0.22, pz + fz * 0.045, 0.86, 0.24, 0.03, yawF);
      // 行人號誌(燈桿上,面向對側人行道;與本路車行燈相反)
      const fp = -rx, fz2 = -rz, yawP = Math.atan2(fp, fz2), ppx = sx + fp * 0.22, ppz = sz + fz2 * 0.22, py = y + 2.75;
      addBoxF(FX.mPole, ppx - fp * 0.1, py, ppz - fz2 * 0.1, 0.07, 0.07, 0.24, yawP);
      addBoxF(FX.mSignal, ppx, py, ppz, 0.32, 0.60, 0.16, yawP);
      addDiscF(lit === 0 ? FX.mGreen : FX.mOff, ppx + fp * 0.085, py - 0.14, ppz + fz2 * 0.085, yawP, 0.21);
      addDiscF(lit === 0 ? FX.mOff : FX.mRed, ppx + fp * 0.085, py + 0.14, ppz + fz2 * 0.085, yawP, 0.21);
      addBoxF(FX.mSignal, ppx + fp * 0.1, py + 0.14 + 0.13, ppz + fz2 * 0.1, 0.25, 0.03, 0.16, yawP);
      addBoxF(FX.mSignal, ppx + fp * 0.1, py - 0.14 + 0.13, ppz + fz2 * 0.1, 0.25, 0.03, 0.16, yawP);
      ctx.st.furniture++;
    }
    // --- 路燈:沿路每 ~34 m 交錯兩側,距路緣 0.75 m(人行道上),避開其他道路/建築/水面 ---
    const spacing = 34 + (r.ri % 3) * 3;
    for (let s = 14 + (r.ri % 4) * 4, k = 0; s < total - 10; s += spacing, k++) {
      const a = polyAt(pts, cum, Math.max(0, s - 1)), b = polyAt(pts, cum, Math.min(total, s + 1));
      let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
      const side = ((k + r.ri) & 1) ? 1 : -1, c = polyAt(pts, cum, s);
      const off = r.width / 2 + 0.75, lx = c[0] - tz * side * off, lz = c[1] + tx * side * off;
      if (!clearWalk(ctx, lx, lz, r.ri) || inBuilding(ctx, lx, lz, 0.35) || nlscRoofAt(lx, lz) > 0 || inWater(ctx, lx, lz)) continue;
      const y = groundAt(lx, lz), dx = tz * side, dz = -tx * side, yaw = Math.atan2(dx, dz);
      addCylF(FX.mPole, lx, y + 2.9, lz, 0.14, 5.8);
      addBoxF(FX.mPole, lx + dx * 0.7, y + 5.68, lz + dz * 0.7, 0.07, 0.07, 1.45, yaw);
      addBoxF(FX.mLamp, lx + dx * 1.38, y + 5.6, lz + dz * 1.38, 0.26, 0.1, 0.56, yaw);
      addObstacleCircle(ctx.owner, lx, lz, 0.18, 1, y, 5.8);
      ctx.st.furniture++;
    }
  }
}

// ---------- 街道家具(OSM 節點;避開建築/NLSC/車道/水面) ----------
function addFurniture(ctx, data, six, siz, ring) {
  const pois = data.pois || {};
  const inSub = (x, z) => Math.floor(x / 225) === six && Math.floor(z / 225) === siz;
  const detail = ring === 0; // Ring 1 省略細部街道家具(長椅/垃圾桶/飲水台/噴泉)
  const boxParts = ctx.fxBox, cylParts = ctx.fxCyl, discParts = ctx.fxDisc;
  const addBoxF = (mat, x, y, z, sx, sy, sz, rot) => { let a = boxParts.get(mat); if (!a) boxParts.set(mat, a = []); a.push(x, y, z, sx, sy, sz, rot); };
  const addCylF = (mat, x, y, z, d, h) => { let a = cylParts.get(mat); if (!a) cylParts.set(mat, a = []); a.push(x, y, z, d, h); };
  const addDiscF = (mat, x, y, z, rot, d) => { let a = discParts.get(mat); if (!a) discParts.set(mat, a = []); a.push(x, y, z, rot, d); };
  const loc = (x, z, th, lx, lz) => [x + lx * Math.cos(th) + lz * Math.sin(th), z - lx * Math.sin(th) + lz * Math.cos(th)];
  const ok = (x, z, m) => !inBuilding(ctx, x, z, 0.25) && nlscRoofAt(x, z) === 0 && !inCarriageway(ctx, x, z, m) && !inWater(ctx, x, z);
  const forPts = (arr, fn) => { for (let i = 0; i + 1 < (arr || []).length; i += 2) { const x = W.wx(arr[i]), z = W.wz(arr[i + 1]); if (inSub(x, z)) fn(x, z, i / 2); } };

  if (detail) forPts(pois.bench, (x, z, k) => {
    if (!ok(x, z, 0.4)) return;
    const y = groundAt(x, z), th = nearPath(ctx, x, z) ?? hash(k * 1.7 + x * 0.01) * 6.283;
    addBoxF(FX.mWood, x, y + 0.45, z, 1.6, 0.06, 0.42, th);
    const [bx, bz] = loc(x, z, th, 0, -0.22);
    addBoxF(FX.mWood, bx, y + 0.74, bz, 1.6, 0.34, 0.06, th);
    for (const s of [-0.68, 0.68]) { const [lx, lz] = loc(x, z, th, s, 0); addBoxF(FX.mIron, lx, y + 0.22, lz, 0.07, 0.44, 0.4, th); }
    addObstacleCircle(ctx.owner, x, z, 0.55, 2, y, 0.9); ctx.st.furniture++;
  });
  forPts(pois.lamp, (x, z, k) => {
    if (!ok(x, z, 0.35)) return;
    const y = groundAt(x, z), th = nearPath(ctx, x, z) ?? hash(k * 2.3 + x * 0.013) * 6.283;
    addCylF(FX.mPole, x, y + 2.6, z, 0.12, 5.2);
    const [ax, az] = loc(x, z, th, 0, 0.45); addBoxF(FX.mPole, ax, y + 5.17, az, 0.06, 0.06, 0.9, th);
    const [hx, hz] = loc(x, z, th, 0, 0.9); addBoxF(FX.mLamp, hx, y + 5.1, hz, 0.2, 0.09, 0.42, th);
    addObstacleCircle(ctx.owner, x, z, 0.17, 1, y, 5.2); ctx.st.furniture++;
  });
  if (detail) forPts(pois.bin, (x, z) => {
    if (!ok(x, z, 0.35)) return;
    const y = groundAt(x, z);
    addCylF(FX.mGreen, x, y + 0.48, z, 0.42, 0.96); addCylF(FX.mIron, x, y + 0.99, z, 0.48, 0.07);
    addObstacleCircle(ctx.owner, x, z, 0.3, 3, y, 1.0); ctx.st.furniture++;
  });
  if (detail) forPts(pois.water, (x, z) => {
    if (!ok(x, z, 0.35)) return;
    const y = groundAt(x, z);
    addCylF(FX.mStone, x, y + 0.42, z, 0.28, 0.84); addBoxF(FX.mStone, x, y + 0.82, z, 0.55, 0.1, 0.42, 0);
    addBoxF(FX.mPoiWater, x, y + 0.87, z, 0.3, 0.02, 0.22, 0);
    addObstacleCircle(ctx.owner, x, z, 0.32, 5, y, 0.9); ctx.st.furniture++;
  });
  if (detail) forPts(pois.fountain, (x, z) => {
    if (!ok(x, z, 1.9)) return;
    const y = groundAt(x, z);
    addCylF(FX.mStone, x, y + 0.28, z, 3.4, 0.56); addCylF(FX.mPoiWater, x, y + 0.52, z, 3.0, 0.06);
    addCylF(FX.mStone, x, y + 0.9, z, 0.5, 1.2);
    addObstacleCircle(ctx.owner, x, z, 1.75, 6, y, 1.2); ctx.st.furniture++;
  });
  const rent = pois.rent || [];
  for (let i = 0; i + 2 < rent.length; i += 3) {
    const x = W.wx(rent[i]), z = W.wz(rent[i + 1]);
    if (!inSub(x, z) || !ok(x, z, 1.0)) continue;
    const y = groundAt(x, z), th = nearPath(ctx, x, z) ?? ((i / 3) * 2.39996);
    addBoxF(FX.mIron, x, y + 0.035, z, 5.0, 0.07, 1.5, th);
    for (let k = -2; k <= 2; k++) {
      const [px, pz] = loc(x, z, th, k * 0.95, 0.55); addCylF(FX.mPole, px, y + 0.42, pz, 0.07, 0.78);
      const [bx, bz] = loc(x, z, th, k * 0.95, -0.12); addBoxF(FX.mYellow, bx, y + 0.62, bz, 0.13, 0.44, 1.25, th);
      const [hx, hz] = loc(x, z, th, k * 0.95, 0.5); addBoxF(FX.mYellow, hx, y + 0.97, hz, 0.5, 0.06, 0.08, th);
    }
    for (const k of [-1.7, 0, 1.7]) { const [cx, cz] = loc(x, z, th, k, 0); addObstacleCircle(ctx.owner, cx, cz, 1.05, 4, y, 0.95); }
    ctx.st.furniture++;
  }
}

// ---------- 主建置 ----------
const TOTALS = { sectors: 0, buildings: 0, skippedNlsc: 0, arcades: 0, roads: 0, walks: 0, areas: 0, trees: 0, furniture: 0 };
export function districtTotals() { return { ...TOTALS }; }

export function buildSectorBase(scene, owner, data, key) {
  const ctx = {
    owner, detail: false, fac: makeBuilder(true), prop: makeBuilder(), road: makeBuilder(false, true), walk: makeBuilder(false, true), path: makeBuilder(), marks: makeBuilder(),
    green: makeBuilder(), water: makeBuilder(),
    roadGrid: new Map(), bldGrid: new Map(), buildings: [], waters: [], parks: [], trees: [], fxBox: new Map(), fxCyl: new Map(), fxDisc: new Map(), modBox: new Map(), nlscFootprints: [],
    st: { buildings: 0, skippedNlsc: 0, arcades: 0, roads: 0, walks: 0, areas: 0, trees: 0, furniture: 0 },
  };

  // ----- 道路:先建路網(供人行道切口/路口判定/騎樓查詢),再產幾何與標線 -----
  const rds = [];
  for (const r of data.roads || []) {
    const code = r[0], width = r[1];
    const pts = lineToWorld(r, 2);
    if (pts.length < 2 || width < 1.5) continue;
    const paved = code <= PAVED_MAX;
    const hasWalk = paved && width >= 7;
    const lift = (paved ? 0.35 + CLASS_LIFT[code] : 0.24) +
      Math.floor(hash(pts[0][0] * 0.013 + pts[0][1] * 0.017 + code) * 4) * 0.003; // 同級 ±0..9 mm 疊放偏差
    const ri = rds.length;
    rds.push({ code, width, pts, paved, hasWalk, lift, ri, total: polyLen(pts) });
    // 32 m 網格(擴張 12 m 供 nearPath/樹木/家具/騎樓/人行道切口查詢)
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const seg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], half: width / 2, walk: hasWalk ? WALK_W : 0, paved, wide: paved && width >= 12, ri };
      gridAdd(ctx.roadGrid, Math.min(a[0], b[0]) - seg.half - seg.walk - 12, Math.min(a[1], b[1]) - seg.half - seg.walk - 12,
        Math.max(a[0], b[0]) + seg.half + seg.walk + 12, Math.max(a[1], b[1]) + seg.half + seg.walk + 12, seg);
    }
  }
  for (const r of rds) {
    const { code, width, pts, paved, hasWalk, lift, ri } = r;
    const st = stations(hasWalk ? resample(pts, WALK_STEP) : pts);
    r.st = st;
    if (paved) {
      const h = hash(pts[0][0] * 0.011 + pts[0][1] * 0.009);
      const g = 0.29 + h * 0.08; // 晴天柏油 #4a4e54~#5e6268
      const top = lin([g, g + 0.005, g + 0.02]);
      const side = [top[0] * 0.6, top[1] * 0.6, top[2] * 0.62];
      const runs = hasWalk ? walkRuns(ctx, st, width, ri) : null;
      addPavedRibbon(ctx.road, ctx.walk, st, width, lift, hasWalk, top, side, runs);
      // 路口端點:路面帶沿端點方向延伸跨到相交道路遠側路緣,補滿路口內(尤其斜交/錯位路口)未覆蓋的缺口
      const extAt = (atEnd) => {
        const q = atEnd ? r.pts[r.pts.length - 1] : r.pts[0], p2 = atEnd ? r.pts[r.pts.length - 2] : r.pts[1];
        const tx = q[0] - p2[0], tz = q[1] - p2[1], L = Math.hypot(tx, tz) || 1;
        const j = junctionInfo(ctx, r, ri, atEnd, tx / L, tz / L);
        if (!j) return null;
        const e = Math.min(40, j.s0 - 0.7), n = st.length, b = atEnd ? st[n - 1] : st[0], a = atEnd ? st[n - 2] : st[1];
        const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1;
        return { e, x: b.x + dx / d * e, z: b.z + dz / d * e, ox: b.ox, oz: b.oz, h: b.h + (b.h - a.h) / d * e };
      };
      const ex0 = extAt(false), ex1 = extAt(true);
      if (ex0) addPavedRibbon(ctx.road, ctx.walk, [ex0, st[0]], width, lift, false, top, side, null);
      if (ex1) addPavedRibbon(ctx.road, ctx.walk, [st[st.length - 1], ex1], width, lift, false, top, side, null);
      const sPts = pts.slice();
      if (ex0) sPts.unshift([ex0.x, ex0.z]);
      if (ex1) sPts.push([ex1.x, ex1.z]);
      addSurfSeg(owner, sPts, width / 2, lift);
      if (hasWalk) {
        const hw0 = width / 2;
        let any = false;
        for (const sgn of [1, -1]) for (const [i0, i1] of runs.runs[sgn]) {
          // 依實際人行道寬分段落物理面(被側車道擋住處較窄)
          let line = [], half = 0;
          const flush = () => { if (line.length >= 2) addSurfSeg(owner, line, half, lift + WALK_LIFT); line = []; };
          for (let i = i0; i <= i1; i++) {
            const s = st[i], w = runs.wid[sgn][i], mid = hw0 + w / 2;
            if (line.length && Math.abs(w - half * 2) > 0.01) flush();
            half = w / 2;
            line.push([s.x + s.ox * mid * sgn, s.z + s.oz * mid * sgn]);
          }
          flush();
          any = true;
        }
        if (any) ctx.st.walks++;
      }
    } else {
      const top = code === 10 ? lin([0.62, 0.38, 0.29]) : (code === 8 || code === 9) ? lin([0.74, 0.68, 0.55])
        : code === 11 ? lin([0.52, 0.47, 0.41]) : code === 13 ? lin([0.42, 0.37, 0.30]) : lin([0.66, 0.60, 0.48]);
      addFootRibbon(ctx.path, st, width, lift, top, [top[0] * 0.65, top[1] * 0.65, top[2] * 0.62]);
      addSurfSeg(owner, pts, width / 2, lift);
    }
    ctx.st.roads++;
  }
  addJunctionPads(ctx, rds);
  addMarkings(ctx, rds);

  // ----- 鋪面/綠地/水池 -----
  for (const a of data.areas || []) {
    const kind = AREA_KINDS[a[0]], ring = toRing(a, 1);
    if (!kind || ring.length < 3) continue;
    if (kind === 'water') {
      let lvl = -1e9, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const p of ring) { lvl = Math.max(lvl, W.heightAt(p[0], p[1])); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      let faces = [];
      try { faces = THREE.ShapeUtils.triangulateShape(ring.map(p => new THREE.Vector2(p[0], p[1])), []); } catch (e) { }
      const base = ctx.water.pos.length / 3;
      for (const p of ring) ctx.water.pos.push(p[0], lvl + 0.45, p[1]);
      for (const f of faces) ctx.water.idx.push(base + f[0], base + f[1], base + f[2]);
      ctx.waters.push({ ring, x0, x1, z0, z1 });
      addObstaclePoly(owner, ring, true, 0);
    } else {
      const green = kind !== 'urban';
      const col = lin(green ? (AREA_COLORS[kind] || AREA_COLORS.grass) : CONCRETE);
      const lift = (green ? 0.118 : 0.102) + hash(ring[0][0] * 0.021 + ring[0][1] * 0.017) * 0.006;
      addArea(ctx.green, ring, col, lift);
      // 公園/花園/草地等整齊綠地加水泥緣石;森林與農地為自然地表,不加緣石
      if (green && kind !== 'forest' && kind !== 'farmland') addEdgeBorder(ctx.green, ringArea(ring) < 0 ? ring.slice().reverse() : ring, 0.15, lift + 0.012, C_EDGE);
      addSurfRing(owner, ring, lift);
      if (kind === 'park' || kind === 'garden' || kind === 'forest') {
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (const p of ring) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
        ctx.parks.push({ ring, x0, x1, z0, z1, wild: kind === 'forest' });
      }
    }
    ctx.st.areas++;
  }

// ----- 基礎層:道路/標線/人行道/綠地/水池/號誌路燈,載入後維持不變直到卸載 -----
  {
    const boxParts = ctx.fxBox, cylParts = ctx.fxCyl, discParts = ctx.fxDisc;
    const addBoxF = (mat, x, y, z, sx, sy, sz, rot) => { let a = boxParts.get(mat); if (!a) boxParts.set(mat, a = []); a.push(x, y, z, sx, sy, sz, rot); };
    const addCylF = (mat, x, y, z, d, h) => { let a = cylParts.get(mat); if (!a) cylParts.set(mat, a = []); a.push(x, y, z, d, h); };
    const addDiscF = (mat, x, y, z, rot, d) => { let a = discParts.get(mat); if (!a) discParts.set(mat, a = []); a.push(x, y, z, rot, d); };
    addSignalsAndLamps(ctx, rds, addBoxF, addCylF, addDiscF);
  }
  const baseGroup = new THREE.Group();
  baseGroup.name = 'district_' + owner;
  const add = m => { if (m) baseGroup.add(m); };
  add(buildMesh(ctx.road, 'roads', MAT.road));
  add(buildMesh(ctx.walk, 'walks', MAT.walk));
  add(buildMesh(ctx.path, 'paths', MAT.path));
  add(buildMesh(ctx.marks, 'marks', MAT.mark));
  add(buildMesh(ctx.green, 'paving', MAT.green));
  if (ctx.water.pos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(ctx.water.pos, 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(ctx.water.idx), 1));
    geo.computeVertexNormals();
    const wm = new THREE.Mesh(geo, MAT.water); wm.name = 'water';
    baseGroup.add(wm);
  }
  const addInstanced = (map, geo, stride, set) => {
    if (!map) return;
    for (const [mat, arr] of map) {
      const n = arr.length / stride, m = new THREE.InstancedMesh(geo, mat, n), d = new THREE.Object3D();
      for (let i = 0; i < n; i++) { const o = i * stride; d.position.set(arr[o], arr[o + 1], arr[o + 2]); set(d, arr, o); d.updateMatrix(); m.setMatrixAt(i, d.matrix); }
      m.instanceMatrix.needsUpdate = true; baseGroup.add(m);
    }
  };
  addInstanced(ctx.fxBox, FX.unit, 7, (d, a, o) => { d.rotation.set(0, a[o + 6], 0); d.scale.set(a[o + 3], a[o + 4], a[o + 5]); });
  addInstanced(ctx.fxCyl, FX.cyl, 5, (d, a, o) => { d.rotation.set(0, 0, 0); d.scale.set(a[o + 3], a[o + 4], a[o + 3]); });
  addInstanced(ctx.fxDisc, FX.disc, 5, (d, a, o) => { d.rotation.set(0, a[o + 3], 0); d.scale.set(a[o + 4], a[o + 4], 1); });
  baseGroup.traverse(o => { if (o.isMesh || o.isInstancedMesh) o.receiveShadow = true; });
  scene.add(baseGroup);
  W.setSectorGlobalVisible(key, true);
  for (const k of Object.keys(ctx.st)) TOTALS[k] += ctx.st[k];
  TOTALS.sectors++;
  return { group: baseGroup, ctx };
}

// 子格層:建築(依足跡質心歸屬)+ 樹木 + 街道家具,依 ring 決定細節
export function buildSubLayer(scene, subOwner, data, six, siz, ring, baseCtx) {
  const ctx = {
    owner: subOwner, detail: ring === 0, sub: { six, siz },
    fac: makeBuilder(true), prop: makeBuilder(),
    roadGrid: baseCtx.roadGrid, bldGrid: baseCtx.bldGrid, buildings: baseCtx.buildings, waters: baseCtx.waters, parks: baseCtx.parks,
    road: baseCtx.road, walk: baseCtx.walk, path: baseCtx.path, marks: baseCtx.marks, green: baseCtx.green, water: baseCtx.water,
    trees: [], fxBox: new Map(), fxCyl: new Map(), fxDisc: new Map(), modBox: new Map(), nlscFootprints: [],
    st: { buildings: 0, skippedNlsc: 0, arcades: 0, roads: 0, walks: 0, areas: 0, trees: 0, furniture: 0 },
  };
  for (const e of data.buildings || []) addBuilding(ctx, e);
  if (ctx.detail && ctx.nlscFootprints.length) suppressNlsc(subOwner, ctx.nlscFootprints.map(r => flatRing(r)));
  addTrees(ctx, data, six, siz, ring);
  addFurniture(ctx, data, six, siz, ring);
  const group = new THREE.Group();
  group.name = 'district_' + subOwner;
  group.userData = { owner: subOwner, ring };
  const add = m => { if (m) group.add(m); };
  add(buildMesh(ctx.fac, 'buildings', MAT.facade));
  add(buildMesh(ctx.prop, 'props', MAT.prop));
  // 樹木:依 hi 分兩組 InstancedMesh(Ring 0 高細節、Ring 1 低面數)
  const hiTrees = ctx.trees.filter(t => t.hi), loTrees = ctx.trees.filter(t => !t.hi);
  const buildTreeSet = (list, geo) => {
    if (!list.length) return;
    const tr = new THREE.InstancedMesh(FX.trunkGeo, FX.trunk, list.length);
    const lf = new THREE.InstancedMesh(geo, FX.leafMat, list.length);
    const d = new THREE.Object3D();
    list.forEach((t, i) => {
      d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.s, t.s, t.s); d.updateMatrix();
      tr.setMatrixAt(i, d.matrix);
      d.position.set(t.x, t.y + 4.4 * t.s + t.ry * 0.45, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.rx, t.ry, t.rx); d.updateMatrix();
      lf.setMatrixAt(i, d.matrix);
    });
    tr.name = 'tree_trunks'; lf.name = 'tree_leaves';
    tr.instanceMatrix.needsUpdate = true; lf.instanceMatrix.needsUpdate = true;
    tr.castShadow = true; lf.castShadow = true;
    group.add(tr, lf);
  };
  if (hiTrees.length || loTrees.length) {
    // 樹幹共用一組即可;葉簇依 hi 分組
    const tr = new THREE.InstancedMesh(FX.trunkGeo, FX.trunk, ctx.trees.length);
    const d = new THREE.Object3D();
    ctx.trees.forEach((t, i) => { d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.s, t.s, t.s); d.updateMatrix(); tr.setMatrixAt(i, d.matrix); });
    tr.name = 'tree_trunks'; tr.instanceMatrix.needsUpdate = true; tr.castShadow = true;
    group.add(tr);
    const addLeafSet = (list, geo) => {
      if (!list.length) return;
      const lf = new THREE.InstancedMesh(geo, FX.leafMat, list.length);
      list.forEach((t, i) => { d.position.set(t.x, t.y + 4.4 * t.s + t.ry * 0.45, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.rx, t.ry, t.rx); d.updateMatrix(); lf.setMatrixAt(i, d.matrix); });
      lf.name = 'tree_leaves'; lf.instanceMatrix.needsUpdate = true; lf.castShadow = true;
      group.add(lf);
    };
    addLeafSet(hiTrees, FX.leafGeoHi); addLeafSet(loTrees, FX.leafGeoLo);
  }
  const addInstanced = (map, geo, stride, set) => {
    if (!map) return;
    for (const [mat, arr] of map) {
      const n = arr.length / stride, m = new THREE.InstancedMesh(geo, mat, n), d = new THREE.Object3D();
      for (let i = 0; i < n; i++) { const o = i * stride; d.position.set(arr[o], arr[o + 1], arr[o + 2]); set(d, arr, o); d.updateMatrix(); m.setMatrixAt(i, d.matrix); }
      m.instanceMatrix.needsUpdate = true; group.add(m);
    }
  };
  addInstanced(ctx.fxBox, FX.unit, 7, (d, a, o) => { d.rotation.set(0, a[o + 6], 0); d.scale.set(a[o + 3], a[o + 4], a[o + 5]); });
  addInstanced(ctx.fxCyl, FX.cyl, 5, (d, a, o) => { d.rotation.set(0, 0, 0); d.scale.set(a[o + 3], a[o + 4], a[o + 3]); });
  addInstanced(ctx.fxDisc, FX.disc, 5, (d, a, o) => { d.rotation.set(0, a[o + 3], 0); d.scale.set(a[o + 4], a[o + 4], 1); });
  addInstanced(ctx.modBox, FX.unit, 7, (d, a, o) => { d.rotation.set(0, a[o + 6], 0); d.scale.set(a[o + 3], a[o + 4], a[o + 5]); });
  scene.add(group);
  group.traverse(o => {
    if (o.isMesh || o.isInstancedMesh) {
      if (o.name === 'buildings' || o.name === 'props' || o.name === 'tree_trunks' || o.name === 'tree_leaves') o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  for (const k of Object.keys(ctx.st)) TOTALS[k] += ctx.st[k];
  return { group, stats: ctx.st };
}

// 卸載子格層:完整釋放該 sub 的幾何與物理資料,並解除 NLSC 抑制
export function disposeSubLayer(group) {
  if (!group) return;
  if (group.userData && group.userData.owner) {
    unsuppressNlsc(group.userData.owner);
    unregisterOwner(group.userData.owner);
  }
  group.traverse(o => {
    if (o.isInstancedMesh) o.dispose();
    else if (o.isMesh && o.geometry) o.geometry.dispose();
  });
  if (group.parent) group.parent.remove(group);
  group.clear();
}

// 卸載街廓基礎層
export function disposeDistrict(group) {
  if (!group) return;
  group.traverse(o => {
    if (o.isInstancedMesh) o.dispose();
    else if (o.isMesh && o.geometry) o.geometry.dispose();
  });
  if (group.parent) group.parent.remove(group);
  group.clear();
}

// 900 m 街廓:基礎層 + Ring 0 子格獨立群組 + Ring 1 子格合併批次
const subDistOf = (x, z, six, siz) => Math.hypot(x - (six * 225 + 112.5), z - (siz * 225 + 112.5));
export function buildSector(scene, owner, data, px, pz, key) {
  const [ix, iz] = key.split('_').map(Number);
  const base = buildSectorBase(scene, owner, data, key);
  const subs = new Map();
  const ring1Batch = { fac: makeBuilder(true), prop: makeBuilder(), trees: [], ranges: new Map(), fxBox: new Map(), fxCyl: new Map(), fxDisc: new Map(), modBox: new Map() };
  for (let sx = 0; sx < 4; sx++) for (let sz = 0; sz < 4; sz++) {
    const six = ix * 4 + sx, siz = iz * 4 + sz;
    const ring = subDistOf(px, pz, six, siz) <= 250 ? 0 : 1;
    if (ring === 0) {
      const built = buildSubLayer(scene, 'sub_' + six + '_' + siz, data, six, siz, ring, base.ctx);
      subs.set(six + '_' + siz, { group: built.group, ring, owner: 'sub_' + six + '_' + siz, stats: built.stats });
    } else {
      buildRing1Sub(base.ctx, data, six, siz, ring1Batch);
      subs.set(six + '_' + siz, { group: null, ring, owner: 'sub_' + six + '_' + siz, stats: null, batch: true });
    }
  }
  const ring1Group = finishRing1Batch(scene, ring1Batch);
  scene.add(ring1Group);
  return { baseGroup: base.group, subs, baseCtx: base.ctx, ring1: ring1Group.userData.ring1 };
}

// Ring 1 子格累積進合併批次:建築(帶 aSubId)+ 樹木(記錄 [start, count] 區間)
function buildRing1Sub(baseCtx, data, six, siz, batch) {
  const ctx = {
    owner: 'sub_' + six + '_' + siz, detail: false, sub: { six, siz },
    fac: batch.fac, prop: batch.prop,
    roadGrid: baseCtx.roadGrid, bldGrid: baseCtx.bldGrid, buildings: baseCtx.buildings, waters: baseCtx.waters, parks: baseCtx.parks,
    road: baseCtx.road, walk: baseCtx.walk, path: baseCtx.path, marks: baseCtx.marks, green: baseCtx.green, water: baseCtx.water,
    trees: [], fxBox: new Map(), fxCyl: new Map(), fxDisc: new Map(), modBox: new Map(), nlscFootprints: [],
    st: { buildings: 0, skippedNlsc: 0, arcades: 0, roads: 0, walks: 0, areas: 0, trees: 0, furniture: 0 },
  };
  batch.fac.subId = sxSubIndex(six, siz); batch.prop.subId = sxSubIndex(six, siz);
  for (const e of data.buildings || []) addBuilding(ctx, e);
  const treeStart = batch.trees.length;
  addTrees(ctx, data, six, siz, 1);
  batch.trees.push(...ctx.trees);
  batch.ranges.set(six + '_' + siz, { start: treeStart, count: ctx.trees.length, trees: ctx.trees });
  addFurniture(ctx, data, six, siz, 1);
  for (const [k, v] of ctx.fxBox) { let a = batch.fxBox.get(k); if (!a) batch.fxBox.set(k, a = []); a.push(...v); }
  for (const [k, v] of ctx.fxCyl) { let a = batch.fxCyl.get(k); if (!a) batch.fxCyl.set(k, a = []); a.push(...v); }
  for (const [k, v] of ctx.fxDisc) { let a = batch.fxDisc.get(k); if (!a) batch.fxDisc.set(k, a = []); a.push(...v); }
  for (const [k, v] of ctx.modBox) { let a = batch.modBox.get(k); if (!a) batch.modBox.set(k, a = []); a.push(...v); }
  for (const k of Object.keys(ctx.st)) TOTALS[k] += ctx.st[k];
}
const sxSubIndex = (six, siz) => ((six % 4) * 4 + (siz % 4));
// 合併批次完成:fac/prop 帶 aSubId 材質 + 樹木 InstancedMesh(記錄每子格區間)
function finishRing1Batch(scene, batch) {
  const group = new THREE.Group();
  group.name = 'ring1_batch';
  const facMat = facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'ring1', meta: true, subId: true });
  const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.0 });
  propMat.onBeforeCompile = shader => {
    propMat.userData.shaders = propMat.userData.shaders || [];
    propMat.userData.shaders.push(shader);
    shader.vertexShader = 'attribute float aSubId;\nvarying float vSubId;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSubId = aSubId;');
    shader.fragmentShader = 'uniform float uSubHidden[16];\nvarying float vSubId;\n' + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n    if (uSubHidden[int(vSubId)] > 0.5) discard;');
  };
  propMat.userData.shaders = [];
  const add = m => { if (m) group.add(m); };
  add(buildMesh(batch.fac, 'ring1_buildings', facMat));
  add(buildMesh(batch.prop, 'ring1_props', propMat));
  // 樹木:單一 trunk + leaf InstancedMesh(leafGeoLo)
  const trunkMesh = new THREE.InstancedMesh(FX.trunkGeo, FX.trunk, batch.trees.length);
  const leafMesh = new THREE.InstancedMesh(FX.leafGeoLo, FX.leafMat, batch.trees.length);
  const d = new THREE.Object3D();
  batch.trees.forEach((t, i) => {
    d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.s, t.s, t.s); d.updateMatrix();
    trunkMesh.setMatrixAt(i, d.matrix);
    d.position.set(t.x, t.y + 4.4 * t.s + t.ry * 0.45, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.rx, t.ry, t.rx); d.updateMatrix();
    leafMesh.setMatrixAt(i, d.matrix);
  });
  trunkMesh.name = 'ring1_trunks'; leafMesh.name = 'ring1_leaves';
  trunkMesh.instanceMatrix.needsUpdate = true; leafMesh.instanceMatrix.needsUpdate = true;
  trunkMesh.castShadow = true; leafMesh.castShadow = true;
  group.add(trunkMesh, leafMesh);
  const addInstanced = (map, geo, stride, set) => {
    if (!map) return;
    for (const [mat, arr] of map) {
      const n = arr.length / stride, m = new THREE.InstancedMesh(geo, mat, n), dd = new THREE.Object3D();
      for (let i = 0; i < n; i++) { const o = i * stride; dd.position.set(arr[o], arr[o + 1], arr[o + 2]); set(dd, arr, o); dd.updateMatrix(); m.setMatrixAt(i, dd.matrix); }
      m.instanceMatrix.needsUpdate = true; group.add(m);
    }
  };
  addInstanced(batch.fxBox, FX.unit, 7, (dd, a, o) => { dd.rotation.set(0, a[o + 6], 0); dd.scale.set(a[o + 3], a[o + 4], a[o + 5]); });
  addInstanced(batch.fxCyl, FX.cyl, 5, (dd, a, o) => { dd.rotation.set(0, 0, 0); dd.scale.set(a[o + 3], a[o + 4], a[o + 3]); });
  addInstanced(batch.fxDisc, FX.disc, 5, (dd, a, o) => { dd.rotation.set(0, a[o + 3], 0); dd.scale.set(a[o + 4], a[o + 4], 1); });
  addInstanced(batch.modBox, FX.unit, 7, (dd, a, o) => { dd.rotation.set(0, a[o + 6], 0); dd.scale.set(a[o + 3], a[o + 4], a[o + 5]); });
  group.traverse(o => { if (o.isMesh || o.isInstancedMesh) o.receiveShadow = true; });
  group.userData.ring1 = { facMat, propMat, trunkMesh, leafMesh, ranges: batch.ranges, trees: batch.trees };
  return group;
}

// 子格升降級:只清除並重建該 sub 層
// ring1→ring0:隱藏合併批次的該子格建築與樹木,並建獨立高細節子格群組
// ring0→ring1:卸載高細節子格群組,恢復合併批次該子格的建築與樹木
export function rebuildSub(rec, scene, subOwner, data, six, siz, ring, oldGroup) {
  const subIdx = sxSubIndex(six, siz);
  if (oldGroup) disposeSubLayer(oldGroup);
  if (ring === 0) {
    // 隱藏合併批次對應子格的建築
    if (rec.ring1) {
      for (const mat of [rec.ring1.facMat, rec.ring1.propMat]) {
        for (const sh of mat.userData.shaders || []) sh.uniforms.uSubHidden.value[subIdx] = 1;
      }
      // 樹木實例矩陣縮放歸零
      const rg = rec.ring1.ranges.get(six + '_' + siz);
      if (rg) {
        const d = new THREE.Object3D();
        d.scale.set(0, 0, 0);
        for (let i = rg.start; i < rg.start + rg.count; i++) {
          d.position.set(0, 0, 0); d.rotation.set(0, 0, 0); d.updateMatrix();
          rec.ring1.trunkMesh.setMatrixAt(i, d.matrix);
          rec.ring1.leafMesh.setMatrixAt(i, d.matrix);
        }
        rec.ring1.trunkMesh.instanceMatrix.needsUpdate = true;
        rec.ring1.leafMesh.instanceMatrix.needsUpdate = true;
      }
    }
    return buildSubLayer(scene, subOwner, data, six, siz, ring, rec.baseCtx).group;
  }
  // 降級為 ring1:恢復合併批次
  if (rec.ring1) {
    for (const mat of [rec.ring1.facMat, rec.ring1.propMat]) {
      for (const sh of mat.userData.shaders || []) sh.uniforms.uSubHidden.value[subIdx] = 0;
    }
    const rg = rec.ring1.ranges.get(six + '_' + siz);
    if (rg) {
      const d = new THREE.Object3D();
      for (let i = 0; i < rg.count; i++) {
        const t = rg.trees[i];
        d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.s, t.s, t.s); d.updateMatrix();
        rec.ring1.trunkMesh.setMatrixAt(rg.start + i, d.matrix);
        d.position.set(t.x, t.y + 4.4 * t.s + t.ry * 0.45, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.rx, t.ry, t.rx); d.updateMatrix();
        rec.ring1.leafMesh.setMatrixAt(rg.start + i, d.matrix);
      }
      rec.ring1.trunkMesh.instanceMatrix.needsUpdate = true;
      rec.ring1.leafMesh.instanceMatrix.needsUpdate = true;
    }
  }
  return null;
}
