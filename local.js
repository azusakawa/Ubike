// local.js — 起點大安森林公園周邊 1.2 km 的真實 OSM 近景:
// 建築輪廓+高度、次要道路/巷弄/步道、公園與水池、樹木(OSM 節點 + 公園內依真實邊界散布)
import * as THREE from 'three';
import * as W from './world.js';
import { facadeMaterial } from './facade.js';

export const LOCAL_CENTER = { lon: 121.5355, lat: 25.0315 };
export const LOCAL_RADIUS = 1200;      // 資料擷取半徑(公尺)
export const LOCAL_CLIP_RADIUS = 1120; // 此半徑內由 OSM 建築取代 NLSC(避免重疊)

const s2l = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const lin = c => [s2l(c[0]), s2l(c[1]), s2l(c[2])];
const hash = n => { const s = Math.sin(n) * 43758.5453; return s - Math.floor(s); };

function makeBuilder() { return { pos: [], col: [], idx: [] }; }
function vert(B, x, y, z, c) { B.pos.push(x, y, z); B.col.push(c[0], c[1], c[2]); return B.pos.length / 3 - 1; }
function buildMesh(B, name, material) {
  if (!B || !B.pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(B.idx), 1));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  return mesh;
}

// OSM 經緯度陣列 → 世界座標 [x,z],沿線最多每 maxStep 公尺補點
function toWorldLine(flat, start, maxStep) {
  const out = []; let px = 0, pz = 0;
  for (let i = start; i + 1 < flat.length; i += 2) {
    const x = W.wx(flat[i]), z = W.wz(flat[i + 1]);
    if (!out.length) { out.push([x, z]); px = x; pz = z; continue; }
    const dx = x - px, dz = z - pz, d = Math.hypot(dx, dz);
    if (d < 0.05) continue;
    const n = Math.max(1, Math.ceil(d / maxStep));
    for (let k = 1; k <= n; k++) out.push([px + dx * k / n, pz + dz * k / n]);
    px = x; pz = z;
  }
  return out;
}
function toRing(flat, start) {
  const out = [];
  for (let i = start; i + 1 < flat.length; i += 2) {
    const x = W.wx(flat[i]), z = W.wz(flat[i + 1]);
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - x, last.y - z) > 0.05) out.push(new THREE.Vector2(x, z));
  }
  if (out.length > 2 && out[0].distanceTo(out[out.length - 1]) < 0.05) out.pop();
  return out;
}
function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].y, xj = ring[j].x, zj = ring[j].y;
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

// ---------- 物理:地表高度、碰撞、相機遮擋(模組狀態,由 buildLocal 建立) ----------
const CELL = 32; // 空間網格邊長(公尺)
const cellKey = (ix, iz) => ix * 65536 + iz;
const cellOf = (x, z) => cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
let P = null; // { surf, obs, polys, circles, crowns, crownCells }
const nlsc = { cells: new Map(), tris: [] }; // 1.12 km 外的 NLSC 建築屋頂三角面 [ax,az,bx,bz,cx,cz,topY]

function flatRing(ring) {
  const out = new Float64Array(ring.length * 2);
  for (let i = 0; i < ring.length; i++) { out[i * 2] = ring[i].x; out[i * 2 + 1] = ring[i].y; }
  return out;
}
function pointInFlat(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function addToGrid(map, x0, z0, x1, z1, val) {
  const ix0 = Math.floor(x0 / CELL), ix1 = Math.floor(x1 / CELL), iz0 = Math.floor(z0 / CELL), iz1 = Math.floor(z1 / CELL);
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const k = cellKey(ix, iz); let a = map.get(k);
    if (!a) map.set(k, a = []);
    a.push(val);
  }
}
function addSurfSeg(pts, half, lift) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    addToGrid(P.surf, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half,
      [a[0], a[1], b[0], b[1], half, lift]);
  }
}
function addSurfGreen(ring) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  const r = flatRing(ring);
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
  addToGrid(P.surf, x0, z0, x1, z1, { ring: r, lift: 0.12 });
}
function addPoly(ring, water, top) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y); }
  const id = P.polys.length;
  P.polys.push({ ring: flatRing(ring), x0, x1, z0, z1, water: !!water, top: top || 0 });
  addToGrid(P.obs, x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, id);
}
function addCircle(x, z, r, kind, y0, h) {
  const id = P.circles.length;
  P.circles.push({ x, z, r, kind, y0: y0 || 0, h: h || 0 });
  addToGrid(P.obs, x - r - 0.4, z - r - 0.4, x + r + 0.4, z + r + 0.4, -id - 1);
}
function addCrown(x, z, cy, rx, ry) {
  const id = P.crowns.length;
  P.crowns.push({ x, z, cy, rx, ry });
  addToGrid(P.crownCells, x - rx, z - rx, x + rx, z + rx, id);
}

// 實際地表頂面:地形 + 路面(+0.35)/步道(+0.24)/綠地(+0.12),與 local.js 幾何一致
export function groundAt(x, z) {
  const base = W.heightAt(x, z);
  if (!P) return base;
  const list = P.surf.get(cellOf(x, z));
  if (!list) return base;
  let lift = 0;
  for (const e of list) {
    if (Array.isArray(e)) {
      if (e[5] > lift && distToSeg(x, z, e[0], e[1], e[2], e[3]) < e[4]) lift = e[5];
    } else if (e.lift > lift && pointInFlat(x, z, e.ring)) lift = e.lift;
  }
  return base + lift;
}

function nlscTopAt(x, z) {
  const list = nlsc.cells.get(cellOf(x, z));
  if (!list) return 0;
  for (const id of list) {
    const o = id * 7, ax = nlsc.tris[o], az = nlsc.tris[o + 1], bx = nlsc.tris[o + 2], bz = nlsc.tris[o + 3], cx = nlsc.tris[o + 4], cz = nlsc.tris[o + 5];
    const s1 = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const s2 = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
    const s3 = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
    if (!((s1 < 0 || s2 < 0 || s3 < 0) && (s1 > 0 || s2 > 0 || s3 > 0))) return nlsc.tris[o + 6];
  }
  return 0;
}

// NLSC 建築(1.12 km 外)只收屋頂三角面:牆面在 XZ 投影成線段,不會擋到路
export function registerNlscRoofs(pos) {
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az, e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const L = Math.hypot(nx, ny, nz);
    if (Math.abs(ny) / (L || 1) < 0.6) continue; // 斜屋頂/牆面略過
    const areaXZ = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
    if (areaXZ < 2) continue;
    const id = nlsc.tris.length / 7;
    nlsc.tris.push(ax, az, bx, bz, cx, cz, Math.max(ay, by, cy));
    addToGrid(nlsc.cells, Math.min(ax, bx, cx), Math.min(az, bz, cz), Math.max(ax, bx, cx), Math.max(az, bz, cz), id);
  }
}

// 移動解析:海面阻擋 → NLSC 屋頂(軸分離滑動)→ 本地建築/水池/樹幹/街道家具(推出,沿牆滑行)
export function resolveMove(ox, oz, nx, nz, r) {
  let x = nx, z = nz;
  if (W.heightAt(x, z) < 0.05) { x = ox; z = oz; }
  // shortcut: NLSC 建築用軸分離滑動(非逐邊推出),全島 1.12 km 外稀疏市區夠用;要更貼牆再改逐邊
  if (nlscTopAt(x, z) > 0.5) {
    if (!(nlscTopAt(x, oz) > 0.5)) z = oz; else if (!(nlscTopAt(ox, z) > 0.5)) x = ox; else { x = ox; z = oz; }
  }
  if (!P) return [x, z];
  for (let it = 0; it < 3; it++) {
    let moved = false;
    const list = P.obs.get(cellOf(x, z));
    if (!list) break;
    for (const id of list) {
      if (id >= 0) {
        const o = P.polys[id];
        if (x < o.x0 - r || x > o.x1 + r || z < o.z0 - r || z > o.z1 + r) continue;
        const ring = o.ring;
        let best = Infinity, qx = 0, qz = 0;
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const ax = ring[j], az = ring[j + 1], dx = ring[i] - ax, dz = ring[i + 1] - az, L2 = dx * dx + dz * dz;
          const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0;
          const ex = ax + t * dx, ez = az + t * dz, d = Math.hypot(x - ex, z - ez);
          if (d < best) { best = d; qx = ex; qz = ez; }
        }
        const inside = pointInFlat(x, z, ring);
        if (!inside && best >= r) continue;
        let dx = qx - x, dz = qz - z; const d = Math.hypot(dx, dz) || 1e-6;
        if (inside) { x = qx + dx / d * r; z = qz + dz / d * r; }
        else { x = qx - dx / d * r; z = qz - dz / d * r; }
        moved = true;
      } else {
        const c = P.circles[-id - 1], rr = r + c.r;
        const dx = x - c.x, dz = z - c.z, d2 = dx * dx + dz * dz;
        if (d2 < rr * rr) {
          const d = Math.sqrt(d2);
          if (d < 1e-6) { x = c.x + rr; z = c.z; } else { x = c.x + dx / d * rr; z = c.z + dz / d * rr; }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return [x, z];
}

// 第三人稱相機遮擋:建築(屋頂以下)、樹幹、樹冠、NLSC 建築
export function cameraBlocked(x, z, y) {
  const ck = cellOf(x, z);
  const list = P && P.obs.get(ck);
  if (list) for (const id of list) {
    if (id >= 0) {
      const o = P.polys[id];
      if (o.water || y > o.top || x < o.x0 - 0.2 || x > o.x1 + 0.2 || z < o.z0 - 0.2 || z > o.z1 + 0.2) continue;
      if (pointInFlat(x, z, o.ring)) return true;
    } else {
      const c = P.circles[-id - 1];
      if (c.kind !== 0 || y > c.y0 + c.h) continue;
      if (Math.hypot(x - c.x, z - c.z) < c.r + 0.15) return true;
    }
  }
  const cl = P && P.crownCells.get(ck);
  if (cl) for (const i of cl) {
    const c = P.crowns[i], dx = (x - c.x) / c.rx, dz = (z - c.z) / c.rx, dy = (y - c.cy) / c.ry;
    if (dx * dx + dz * dz + dy * dy < 1) return true;
  }
  return y < nlscTopAt(x, z);
}

// ---------- 帶狀路面 ----------
function addRibbon(B, pts, width, topC, sideC, off, thick) {
  const n = pts.length; if (n < 2) return;
  const base = B.pos.length / 3, half = width / 2;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    const ox = -tz * half, oz = tx * half, y = W.heightAt(p[0], p[1]) + off;
    vert(B, p[0] + ox, y, p[1] + oz, topC);   // 0 topL
    vert(B, p[0] - ox, y, p[1] - oz, topC);   // 1 topR
    vert(B, p[0] + ox, y - thick, p[1] + oz, sideC); // 2 botL
    vert(B, p[0] - ox, y - thick, p[1] - oz, sideC); // 3 botR
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 4, b = a + 4;
    B.idx.push(a, b + 1, a + 1, a, b, b + 1, a, b + 2, a + 2, a, b, b + 2, a + 1, a + 3, b + 3, a + 1, b + 3, b + 1);
  }
}

// 中央虛線:沿線每 dash+gap 公尺畫一段,貼在路面頂面
function addCenterDashes(B, pts, color) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1]; if (total < 12) return;
  let seg = 0;
  const at = s => {
    while (seg < cum.length - 2 && cum[seg + 1] < s) seg++;
    const t = (s - cum[seg]) / Math.max(1e-6, cum[seg + 1] - cum[seg]);
    return [pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * t, pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * t];
  };
  const WID = 0.09, DASH = 4, GAP = 6;
  for (let s = 2; s + DASH <= total - 2; s += DASH + GAP) {
    const a = at(s), b = at(s + DASH);
    let tx = b[0] - a[0], tz = b[1] - a[1]; const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    const ox = -tz * WID, oz = tx * WID, mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    const y = W.heightAt(mx, mz) + 0.365;
    const i0 = B.pos.length / 3;
    vert(B, a[0] + ox, y, a[1] + oz, color); vert(B, a[0] - ox, y, a[1] - oz, color);
    vert(B, b[0] + ox, y, b[1] + oz, color); vert(B, b[0] - ox, y, b[1] - oz, color);
    B.idx.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3);
  }
}

// ---------- 公園/水池覆蓋面 ----------
const AREA_COLORS = {
  park: [0.34, 0.52, 0.26], garden: [0.40, 0.52, 0.28], grass: [0.44, 0.56, 0.28],
  playground: [0.62, 0.55, 0.42], pitch: [0.36, 0.54, 0.30],
};
// 覆蓋面需貼合 374 m 地形網格:把三角形細分到約 28 m 再逐頂點取 heightAt
function addArea(B, ring, color, lift) {
  const faces = THREE.ShapeUtils.triangulateShape(ring, []);
  if (!faces.length) return;
  const push = (a, b, c) => {
    const i0 = B.pos.length / 3;
    for (const p of [a, b, c]) vert(B, p.x, W.heightAt(p.x, p.y) + lift, p.y, color);
    B.idx.push(i0, i0 + 1, i0 + 2);
  };
  const rec = (a, b, c, d) => {
    const ab = Math.hypot(a.x - b.x, a.y - b.y), bc = Math.hypot(b.x - c.x, b.y - c.y), ca = Math.hypot(c.x - a.x, c.y - a.y);
    if (d <= 0 || Math.max(ab, bc, ca) <= 28) { push(a, b, c); return; }
    const mab = new THREE.Vector2().addVectors(a, b).multiplyScalar(0.5);
    const mbc = new THREE.Vector2().addVectors(b, c).multiplyScalar(0.5);
    const mca = new THREE.Vector2().addVectors(c, a).multiplyScalar(0.5);
    rec(a, mab, mca, d - 1); rec(mab, b, mbc, d - 1); rec(mca, mbc, c, d - 1); rec(mab, mbc, mca, d - 1);
  };
  for (const f of faces) rec(ring[f[0]], ring[f[1]], ring[f[2]], 5);
}

// ---------- 建築立面調色 ----------
const BLD_COLORS = [[0.78, 0.76, 0.72], [0.82, 0.77, 0.68], [0.64, 0.65, 0.67], [0.67, 0.50, 0.42],
  [0.86, 0.86, 0.84], [0.72, 0.70, 0.64], [0.58, 0.63, 0.66]];
function addBuilding(B, entry) {
  const h = entry[0], ring = toRing(entry, 1);
  if (ring.length < 3) return;
  const faces = THREE.ShapeUtils.triangulateShape(ring, []);
  if (!faces.length) return;
  let cx = 0, cz = 0, minH = 1e9, maxH = -1e9;
  for (const p of ring) { cx += p.x; cz += p.y; const th = W.heightAt(p.x, p.y); minH = Math.min(minH, th); maxH = Math.max(maxH, th); }
  cx /= ring.length; cz /= ring.length;
  const top = Math.max(W.heightAt(cx, cz) + h, maxH + 2.5);
  const base = minH - 0.6;
  addPoly(ring, false, top); // 碰撞/相機遮擋用足跡
  const col = lin(BLD_COLORS[Math.floor(hash(cx * 0.013 + cz * 0.017) * BLD_COLORS.length) % BLD_COLORS.length]);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.05) continue;
    const i0 = B.pos.length / 3;
    vert(B, a.x, base, a.y, col); vert(B, b.x, base, b.y, col);
    vert(B, b.x, top, b.y, col); vert(B, a.x, top, a.y, col);
    B.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
  }
  const rb = B.pos.length / 3;
  for (const p of ring) vert(B, p.x, top, p.y, col);
  for (const f of faces) B.idx.push(rb + f[0], rb + f[2], rb + f[1]);
}

// ---------- 主建置 ----------
export async function buildLocal(scene) {
  let data;
  try {
    const resp = await fetch('mapdata/local.json');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    data = await resp.json();
  } catch (e) {
    console.warn('local OSM detail unavailable, skipped:', e.message);
    return null;
  }
  const group = new THREE.Group(); group.name = 'local_osm';
  const RC = data.roadClasses, AK = data.areaKinds;
  P = { surf: new Map(), obs: new Map(), polys: [], circles: [], crowns: [], crownCells: new Map() };

  // ----- 道路 -----
  const paved = makeBuilder(), paths = makeBuilder(), marks = makeBuilder();
  const roadPolys = []; // 樹木避開道路用 {pts, half}
  for (const r of data.roads) {
    const code = r[0], width = r[1], cls = RC[code];
    const foot = code >= 6 && code <= 10;
    const pts = toWorldLine(r, 2, foot ? 12 : 30);
    if (pts.length < 2) continue;
    roadPolys.push({ pts, half: width / 2 });
    const h = hash(pts[0][0] * 0.011 + pts[0][1] * 0.009);
    if (!foot) {
      const g = 0.25 + h * 0.06;
      const top = code === 11 ? lin([0.42, 0.37, 0.30]) : lin([g, g + 0.005, g + 0.02]);
      const side = [top[0] * 0.62, top[1] * 0.62, top[2] * 0.64];
      addRibbon(paved, pts, width, top, side, 0.35, 0.28);
      addSurfSeg(pts, width / 2, 0.35);
      if (code <= 3 && width >= 7) addCenterDashes(marks, pts, lin([0.88, 0.80, 0.46]));
    } else {
      const top = code === 8 ? lin([0.62, 0.38, 0.29]) : code === 10 ? lin([0.68, 0.68, 0.66]) : lin([0.74, 0.68, 0.55]);
      addRibbon(paths, pts, width, top, [top[0] * 0.65, top[1] * 0.65, top[2] * 0.62], 0.24, 0.16);
      addSurfSeg(pts, width / 2, 0.24);
    }
  }
  const roadMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const markMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  group.add(buildMesh(paved, 'local_roads', roadMat), buildMesh(paths, 'local_paths', roadMat), buildMesh(marks, 'local_road_marks', markMat));

  // ----- 公園/綠地/水池 -----
  const green = makeBuilder(), waterB = makeBuilder();
  const parkRings = [], waterRings = [];
  for (const a of data.areas) {
    const kind = AK[a[0]], ring = toRing(a, 1);
    if (ring.length < 3) continue;
    if (kind === 'water') {
      let lvl = -1e9;
      for (const p of ring) lvl = Math.max(lvl, W.heightAt(p.x, p.y));
      const base = waterB.pos.length / 3;
      const faces = THREE.ShapeUtils.triangulateShape(ring, []);
      for (const p of ring) waterB.pos.push(p.x, lvl + 0.45, p.y);
      for (const f of faces) waterB.idx.push(base + f[0], base + f[1], base + f[2]);
      waterRings.push(ring);
      addPoly(ring, true, 0); // 水池不可騎入
    } else {
      addArea(green, ring, lin(AREA_COLORS[kind] || AREA_COLORS.grass), 0.12);
      addSurfGreen(ring);
      if (kind === 'park' || kind === 'garden') parkRings.push(ring);
    }
  }
  const greenMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const waterMat = new THREE.MeshPhongMaterial({ color: 0x2f6fa8, shininess: 85, specular: 0x557799, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const greenMesh = buildMesh(green, 'local_green', greenMat);
  if (greenMesh) group.add(greenMesh);
  if (waterB.pos.length) {
    waterB.col = new Array(waterB.pos.length).fill(0);
    const wm = new THREE.Mesh((() => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(waterB.pos, 3));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(waterB.idx), 1));
      g.computeVertexNormals();
      return g;
    })(), waterMat);
    wm.name = 'local_water';
    group.add(wm);
  }

  // ----- 建築 -----
  const bld = makeBuilder();
  for (const e of data.buildings) addBuilding(bld, e);
  const bldMesh = buildMesh(bld, 'local_buildings', facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'local' }));
  if (bldMesh) group.add(bldMesh);

  // ----- 樹木 -----
  const trees = [];
  const START_X = W.wx(LOCAL_CENTER.lon), START_Z = W.wz(LOCAL_CENTER.lat);
  const parkBoxes = parkRings.map(r => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of r) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.y); z1 = Math.max(z1, p.y); }
    return { r, x0, x1, z0, z1 };
  });
  const roadBoxes = roadPolys.map(o => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of o.pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    return { o, x0, x1, z0, z1 };
  });
  const nearRoad = (x, z, margin) => {
    for (const b of roadBoxes) {
      if (x < b.x0 - margin || x > b.x1 + margin || z < b.z0 - margin || z > b.z1 + margin) continue;
      const pts = b.o.pts, lim = b.o.half + margin;
      for (let i = 0; i < pts.length - 1; i++) {
        if (distToSeg(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) < lim) return true;
      }
    }
    return false;
  };
  const makeTree = (x, z, s, seed) => {
    const rot = hash(seed * 7.13) * 6.283;
    const rx = s * (2.0 + hash(seed * 3.7) * 1.0), ry = s * (2.0 + hash(seed * 5.1) * 1.0);
    const pal = [[0.22, 0.46, 0.18], [0.28, 0.52, 0.22], [0.18, 0.42, 0.17], [0.32, 0.54, 0.24], [0.24, 0.48, 0.20]];
    const c = pal[Math.floor(hash(seed * 11.7) * pal.length) % pal.length];
    const y = groundAt(x, z);
    trees.push({ x, z, y, s, rx, ry, rot, tilt: (hash(seed * 13.3) - 0.5) * 0.25, color: new THREE.Color(s2l(c[0]), s2l(c[1]), s2l(c[2])) });
    addCircle(x, z, 0.24 * s + 0.06, 0, y, 4.4 * s); // 樹幹碰撞/遮擋
    addCrown(x, z, y + 4.4 * s + ry * 0.55, rx, ry);  // 樹冠遮擋相機
  };
  // OSM 實際樹木節點
  let seed = 1;
  for (let i = 0; i + 1 < data.trees.length; i += 2) {
    const x = W.wx(data.trees[i]), z = W.wz(data.trees[i + 1]);
    makeTree(x, z, 0.8 + hash(seed * 1.9) * 0.45, seed++);
  }
  const osmTrees = trees.length;
  // 公園內依真實邊界散布(避開步道與水池)
  const SPACING = 14;
  for (let pi = 0; pi < parkBoxes.length; pi++) {
    const b = parkBoxes[pi];
    for (let gx = Math.floor(b.x0 / SPACING); gx <= Math.floor(b.x1 / SPACING); gx++) {
      for (let gz = Math.floor(b.z0 / SPACING); gz <= Math.floor(b.z1 / SPACING); gz++) {
        const h = hash(gx * 127.1 + gz * 311.7 + pi * 17.3 + 3.1);
        if (h < 0.18) continue;
        const x = (gx + 0.2 + hash(gx * 3.1 + gz * 7.7 + pi) * 0.6) * SPACING;
        const z = (gz + 0.2 + hash(gx * 5.3 + gz * 2.9 + pi) * 0.6) * SPACING;
        if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
        if (Math.hypot(x - START_X, z - START_Z) < 18) continue; // 起點小空地,避免相機卡在樹冠內
        if (!pointInRing(x, z, b.r)) continue;
        if (waterRings.some(w => pointInRing(x, z, w))) continue;
        if (nearRoad(x, z, 2.2)) continue;
        makeTree(x, z, 0.85 + hash(gx * 9.1 + gz * 4.3 + pi) * 0.5, 90000 + gx * 131 + gz * 17 + pi);
      }
    }
  }
  if (trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 4.4, 6); trunkGeo.translate(0, 2.2, 0);
    const crownGeo = new THREE.IcosahedronGeometry(1, 2);
    {
      // 樹冠半徑加入低頻擾動,避免每棵都是正球
      const pa = crownGeo.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
        const k = 1 + 0.12 * Math.sin(x * 5.1 + y * 3.7) * Math.cos(z * 4.3 + y * 2.9);
        pa.setXYZ(i, x * k, y * k, z * k);
      }
      crownGeo.computeVertexNormals();
    }
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x5a4632 }), trees.length);
    const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ flatShading: true }), trees.length);
    const d = new THREE.Object3D();
    trees.forEach((t, i) => {
      d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.rot, 0); d.scale.set(t.s, t.s, t.s); d.updateMatrix();
      trunks.setMatrixAt(i, d.matrix);
      d.position.set(t.x, t.y + 4.4 * t.s + t.ry * 0.55, t.z); d.rotation.set(t.tilt, t.rot, 0); d.scale.set(t.rx, t.ry, t.rx); d.updateMatrix();
      crowns.setMatrixAt(i, d.matrix); crowns.setColorAt(i, t.color);
    });
    trunks.name = 'local_tree_trunks'; crowns.name = 'local_tree_crowns';
    trunks.instanceMatrix.needsUpdate = true; crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    group.add(trunks, crowns);
  }

  // ----- 街道家具:OSM 真實節點(長椅/路燈/垃圾桶/飲水台/YouBike 站/噴水池),同時加入碰撞圓 -----
  const pois = data.pois || {};
  const UNIT = new THREE.BoxGeometry(1, 1, 1), CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  const mWood = new THREE.MeshLambertMaterial({ color: 0x8a5a33 });
  const mIron = new THREE.MeshLambertMaterial({ color: 0x3a3f44 });
  const mPole = new THREE.MeshLambertMaterial({ color: 0x50565c });
  const mLamp = new THREE.MeshLambertMaterial({ color: 0xfff0c0, emissive: 0x665522 });
  const mGreen = new THREE.MeshLambertMaterial({ color: 0x2f5d3a });
  const mStone = new THREE.MeshLambertMaterial({ color: 0x9a958c });
  const mYellow = new THREE.MeshLambertMaterial({ color: 0xf2a900 });
  const mPoiWater = new THREE.MeshPhongMaterial({ color: 0x3a86bd, shininess: 80, specular: 0x557799 });
  const boxParts = new Map(), cylParts = new Map();
  const addBox = (mat, x, y, z, sx, sy, sz, rot) => { let a = boxParts.get(mat); if (!a) boxParts.set(mat, a = []); a.push(x, y, z, sx, sy, sz, rot); };
  const addCyl = (mat, x, y, z, d, h) => { let a = cylParts.get(mat); if (!a) cylParts.set(mat, a = []); a.push(x, y, z, d, h); };
  // 最近的步道/道路:回傳面向它的角度(local +z 朝向路面),沒有就回傳 null
  const nearPath = (x, z) => {
    let bd = 8, bx = 0, bz = 0;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const list = P.surf.get(cellKey(ix, iz));
      if (!list) continue;
      for (const e of list) {
        if (!Array.isArray(e)) continue;
        const dx = e[2] - e[0], dz = e[3] - e[1], L2 = dx * dx + dz * dz;
        const t = L2 ? Math.max(0, Math.min(1, ((x - e[0]) * dx + (z - e[1]) * dz) / L2)) : 0;
        const qx = e[0] + t * dx, qz = e[1] + t * dz, d = Math.hypot(x - qx, z - qz);
        if (d > 0.1 && d < bd) { bd = d; bx = qx; bz = qz; }
      }
    }
    return bd < 8 ? Math.atan2(bx - x, bz - z) : null;
  };
  const loc = (x, z, th, lx, lz) => [x + lx * Math.cos(th) + lz * Math.sin(th), z - lx * Math.sin(th) + lz * Math.cos(th)];
  const forPts = (arr, fn) => { for (let i = 0; i + 1 < (arr || []).length; i += 2) fn(W.wx(arr[i]), W.wz(arr[i + 1]), i / 2); };

  forPts(pois.bench, (x, z, k) => {
    const y = groundAt(x, z), th = nearPath(x, z) ?? hash(k * 1.7 + x * 0.01) * 6.283;
    addBox(mWood, x, y + 0.45, z, 1.6, 0.06, 0.42, th);
    const [bx, bz] = loc(x, z, th, 0, -0.22);
    addBox(mWood, bx, y + 0.74, bz, 1.6, 0.34, 0.06, th);
    for (const s of [-0.68, 0.68]) { const [lx, lz] = loc(x, z, th, s, 0); addBox(mIron, lx, y + 0.22, lz, 0.07, 0.44, 0.4, th); }
    addCircle(x, z, 0.55, 2, y, 0.9);
  });
  forPts(pois.lamp, (x, z, k) => {
    const y = groundAt(x, z), th = nearPath(x, z) ?? hash(k * 2.3 + x * 0.013) * 6.283;
    addCyl(mPole, x, y + 2.6, z, 0.12, 5.2);
    const [ax, az] = loc(x, z, th, 0, 0.45); addBox(mPole, ax, y + 5.17, az, 0.06, 0.06, 0.9, th);
    const [hx, hz] = loc(x, z, th, 0, 0.9); addBox(mLamp, hx, y + 5.1, hz, 0.2, 0.09, 0.42, th);
    addCircle(x, z, 0.17, 1, y, 5.2);
  });
  forPts(pois.bin, (x, z) => {
    const y = groundAt(x, z);
    addCyl(mGreen, x, y + 0.48, z, 0.42, 0.96); addCyl(mIron, x, y + 0.99, z, 0.48, 0.07);
    addCircle(x, z, 0.3, 3, y, 1.0);
  });
  forPts(pois.water, (x, z) => {
    const y = groundAt(x, z);
    addCyl(mStone, x, y + 0.42, z, 0.28, 0.84); addBox(mStone, x, y + 0.82, z, 0.55, 0.1, 0.42, 0);
    addBox(mPoiWater, x, y + 0.87, z, 0.3, 0.02, 0.22, 0);
    addCircle(x, z, 0.32, 5, y, 0.9);
  });
  forPts(pois.fountain, (x, z) => {
    const y = groundAt(x, z);
    addCyl(mStone, x, y + 0.28, z, 3.4, 0.56); addCyl(mPoiWater, x, y + 0.52, z, 3.0, 0.06);
    addCyl(mStone, x, y + 0.9, z, 0.5, 1.2);
    addCircle(x, z, 1.75, 6, y, 1.2);
  });
  const rent = pois.rent || [];
  for (let i = 0; i + 2 < rent.length; i += 3) {
    const x = W.wx(rent[i]), z = W.wz(rent[i + 1]), y = groundAt(x, z);
    const th = nearPath(x, z) ?? ((i / 3) * 2.39996);
    addBox(mIron, x, y + 0.035, z, 5.0, 0.07, 1.5, th);
    for (let k = -2; k <= 2; k++) {
      const [px, pz] = loc(x, z, th, k * 0.95, 0.55); addCyl(mPole, px, y + 0.42, pz, 0.07, 0.78);
      const [bx, bz] = loc(x, z, th, k * 0.95, -0.12); addBox(mYellow, bx, y + 0.62, bz, 0.13, 0.44, 1.25, th);
      const [hx, hz] = loc(x, z, th, k * 0.95, 0.5); addBox(mYellow, hx, y + 0.97, hz, 0.5, 0.06, 0.08, th);
    }
    for (const k of [-1.7, 0, 1.7]) { const [cx, cz] = loc(x, z, th, k, 0); addCircle(cx, cz, 1.05, 4, y, 0.95); }
  }
  const addInstanced = (map, geo, stride, set) => {
    for (const [mat, arr] of map) {
      const n = arr.length / stride, m = new THREE.InstancedMesh(geo, mat, n), d = new THREE.Object3D();
      for (let i = 0; i < n; i++) { const o = i * stride; d.position.set(arr[o], arr[o + 1], arr[o + 2]); set(d, arr, o); d.updateMatrix(); m.setMatrixAt(i, d.matrix); }
      m.instanceMatrix.needsUpdate = true; group.add(m);
    }
  };
  addInstanced(boxParts, UNIT, 7, (d, a, o) => { d.rotation.set(0, a[o + 6], 0); d.scale.set(a[o + 3], a[o + 4], a[o + 5]); });
  addInstanced(cylParts, CYL, 5, (d, a, o) => { d.rotation.set(0, 0, 0); d.scale.set(a[o + 3], a[o + 4], a[o + 3]); });

  scene.add(group);
  const nPoi = k => (k === 'rent' ? rent.length / 3 : (pois[k] || []).length / 2);
  console.log('local OSM detail: ' + data.buildings.length + ' buildings, ' + data.roads.length + ' roads/paths, ' +
    data.areas.length + ' areas, ' + trees.length + ' trees (' + osmTrees + ' mapped) · street furniture: ' +
    ['bench', 'lamp', 'bin', 'water', 'rent', 'fountain'].map(k => k + ' ' + nPoi(k)).join(', '));
  return group;
}
