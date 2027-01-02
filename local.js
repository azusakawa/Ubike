// local.js — 全島統一物理核心:
//   · groundAt: 地形 + 街廓路面/人行道/步道/綠地/鋪面 + 全島主要公路橋面(world.roadDeckAt)
//   · resolveMove: 海面、NLSC 建築牆面(全台官方模型)、街廓建築/水池/樹幹/街道家具 推出並沿牆滑行
//   · cameraBlocked: 建築、樹幹/樹冠、NLSC 牆面與屋頂
// 街廓物件以 owner 標記,可隨動態街廓卸載;NLSC 為全域常駐(32 m 空間網格)
import * as W from './world.js';

const CELL = 32; // 空間網格邊長(公尺)
const cellKey = (ix, iz) => ix * 65536 + iz;
const cellOf = (x, z) => cellKey(Math.floor(x / CELL), Math.floor(z / CELL));

const P = {
  surf: new Map(),      // 地表: { seg:[ax,az,bx,bz], half, lift, owner } 或 { ring:Float64Array, lift, owner }
  obs: new Map(),       // 障礙: 非負=polys[id], 負=-(circles[id]+1)
  polys: [], circles: [],
  crowns: [], crownCells: new Map(), // 樹冠橢球 { x, z, cy, rx, ry, owner }
  owners: new Map(),    // owner -> { surf:Set, obs:Set, crown:Set }
};
const nlsc = {
  roofCells: new Map(), roofs: [], // [ax,az,bx,bz,cx,cz,topY]
  wallCells: new Map(), walls: [], // [ax,az,bx,bz,topY]
  wallIndex: new Map(),
};
// Ring 0 抑制:OSM 建築接管的足跡內,NLSC 屋頂/牆面暫停(由 OSM 建築含騎樓的碰撞接管)
const nlscSupp = new Map(); // owner -> rings[] (flatRing)
const nlscSuppCells = new Map(); // cellKey -> [{ owner, ring }]
export function suppressNlsc(owner, rings) {
  nlscSupp.set(owner, rings);
  for (const r of rings) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
    for (const k of addToGrid(nlscSuppCells, x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, { owner, ring: r })) { /* 索引已建 */ }
  }
}
export function unsuppressNlsc(owner) {
  if (!nlscSupp.has(owner)) return;
  nlscSupp.delete(owner);
  for (const [k, arr] of nlscSuppCells) {
    const keep = arr.filter(e => e.owner !== owner);
    if (keep.length) nlscSuppCells.set(k, keep); else nlscSuppCells.delete(k);
  }
}
export function getNlscSuppressions() {
  const out = [];
  for (const rings of nlscSupp.values()) for (const r of rings) out.push(r);
  return out;
}
function nlscSuppressed(x, z) {
  const list = nlscSuppCells.get(cellOf(x, z));
  if (!list) return false;
  for (const e of list) if (pointInFlat(x, z, e.ring)) return true;
  return false;
}

function pointInFlat(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
export function flatRing(ring) {
  const out = new Float64Array(ring.length * 2);
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    out[i * 2] = Array.isArray(p) ? p[0] : p.x;
    out[i * 2 + 1] = Array.isArray(p) ? p[1] : p.y;
  }
  return out;
}
function touch(owner, kind, k) {
  if (!owner) return;
  let o = P.owners.get(owner);
  if (!o) P.owners.set(owner, o = { surf: new Set(), obs: new Set(), crown: new Set() });
  o[kind].add(k);
}
function addToGrid(map, x0, z0, x1, z1, val) {
  const ix0 = Math.floor(x0 / CELL), ix1 = Math.floor(x1 / CELL), iz0 = Math.floor(z0 / CELL), iz1 = Math.floor(z1 / CELL);
  const keys = [];
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
    const k = cellKey(ix, iz); keys.push(k);
    let a = map.get(k);
    if (!a) map.set(k, a = []);
    a.push(val);
  }
  return keys;
}

// ---------- 街廓註冊 API(owner 可為 null=永久) ----------
export function addSurfSeg(owner, pts, half, lift) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const keys = addToGrid(P.surf, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half,
      Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half, { seg: [a[0], a[1], b[0], b[1]], half, lift, owner });
    for (const k of keys) touch(owner, 'surf', k);
  }
}
export function addSurfRing(owner, ring, lift) {
  const r = flatRing(ring);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
  const keys = addToGrid(P.surf, x0, z0, x1, z1, { ring: r, lift, owner });
  for (const k of keys) touch(owner, 'surf', k);
}
export function addObstaclePoly(owner, ring, water, top) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of ring) { const px = Array.isArray(p) ? p[0] : p.x, pz = Array.isArray(p) ? p[1] : p.y; x0 = Math.min(x0, px); x1 = Math.max(x1, px); z0 = Math.min(z0, pz); z1 = Math.max(z1, pz); }
  const id = P.polys.length;
  P.polys.push({ ring: flatRing(ring), x0, x1, z0, z1, water: !!water, top: top || 0, owner: owner || null });
  const keys = addToGrid(P.obs, x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, id);
  for (const k of keys) touch(owner, 'obs', k);
  return id;
}
export function addObstacleCircle(owner, x, z, r, kind, y0, h) {
  const id = P.circles.length;
  P.circles.push({ x, z, r, kind: kind || 0, y0: y0 || 0, h: h || 0, owner: owner || null });
  const keys = addToGrid(P.obs, x - r - 0.4, z - r - 0.4, x + r + 0.4, z + r + 0.4, -id - 1);
  for (const k of keys) touch(owner, 'obs', k);
  return id;
}
export function addCrown(owner, x, z, cy, rx, ry) {
  const id = P.crowns.length;
  P.crowns.push({ x, z, cy, rx, ry, owner: owner || null });
  const keys = addToGrid(P.crownCells, x - rx, z - rx, x + rx, z + rx, id);
  for (const k of keys) touch(owner, 'crown', k);
  return id;
}
// 卸載某街廓(owner)的所有地表/障礙/樹冠
export function unregisterOwner(owner) {
  const o = P.owners.get(owner);
  if (!o) return;
  for (const k of o.surf) { const a = P.surf.get(k); if (!a) continue; const b = a.filter(e => e.owner !== owner); if (b.length) P.surf.set(k, b); else P.surf.delete(k); }
  for (const k of o.obs) {
    const a = P.obs.get(k); if (!a) continue;
    const keep = [];
    for (const id of a) {
      const obj = id >= 0 ? P.polys[id] : P.circles[-id - 1];
      if (!obj) continue;
      if (obj.owner === owner) { if (id >= 0) P.polys[id] = null; else P.circles[-id - 1] = null; }
      else keep.push(id);
    }
    if (keep.length) P.obs.set(k, keep); else P.obs.delete(k);
  }
  for (const k of o.crown) {
    const a = P.crownCells.get(k); if (!a) continue;
    const keep = [];
    for (const id of a) { const c = P.crowns[id]; if (!c) continue; if (c.owner === owner) P.crowns[id] = null; else keep.push(id); }
    if (keep.length) P.crownCells.set(k, keep); else P.crownCells.delete(k);
  }
  P.owners.delete(owner);
}

// ---------- NLSC 全台官方建築:牆面線段(碰撞/相機)+ 屋頂三角面(重疊過濾/相機) ----------
function addNlscWall(ax, az, bx, bz, topY) {
  if (Math.hypot(bx - ax, bz - az) < 0.5) return;
  // 去重(同一足跡邊被多個三角面/屋頂與牆面共用):量化 0.25 m 後排序端點
  const qx1 = Math.round(ax * 4), qz1 = Math.round(az * 4), qx2 = Math.round(bx * 4), qz2 = Math.round(bz * 4);
  const key = (qx1 < qx2 || (qx1 === qx2 && qz1 <= qz2)) ? `${qx1},${qz1},${qx2},${qz2}` : `${qx2},${qz2},${qx1},${qz1}`;
  const ex = nlsc.wallIndex.get(key);
  if (ex !== undefined) { if (topY > nlsc.walls[ex * 5 + 4]) nlsc.walls[ex * 5 + 4] = topY; return; }
  const id = nlsc.walls.length / 5;
  nlsc.wallIndex.set(key, id);
  nlsc.walls.push(ax, az, bx, bz, topY);
  addToGrid(nlsc.wallCells, Math.min(ax, bx) - 0.5, Math.min(az, bz) - 0.5, Math.max(ax, bx) + 0.5, Math.max(az, bz) + 0.5, id);
}
export function registerNlscBuildings(pos) {
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az, e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const L = Math.hypot(nx, ny, nz);
    if (Math.abs(ny) / (L || 1) >= 0.6) {
      const areaXZ = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
      if (areaXZ < 2) continue;
      const topY = Math.max(ay, by, cy), id = nlsc.roofs.length / 7;
      nlsc.roofs.push(ax, az, bx, bz, cx, cz, topY);
      addToGrid(nlsc.roofCells, Math.min(ax, bx, cx), Math.min(az, bz, cz), Math.max(ax, bx, cx), Math.max(az, bz, cz), id);
      // 部分縣市 NLSC 模型只有屋頂沒有牆面:屋頂三邊同時登記為足跡碰撞線(與真實牆面去重合併)
      addNlscWall(ax, az, bx, bz, topY); addNlscWall(bx, bz, cx, cz, topY); addNlscWall(cx, cz, ax, az, topY);
    } else {
      // 牆面三角在 XZ 投影為線段:取水平投影最長的邊(牆的底邊/頂邊/對角線都投影到同一足跡邊)
      let best = 0, ax2 = 0, az2 = 0, bx2 = 0, bz2 = 0, topY = 0;
      const edges = [[ax, ay, az, bx, by, bz], [bx, by, bz, cx, cy, cz], [cx, cy, cz, ax, ay, az]];
      for (const e of edges) {
        const d = Math.hypot(e[3] - e[0], e[5] - e[2]);
        if (d > best) { best = d; ax2 = e[0]; az2 = e[2]; bx2 = e[3]; bz2 = e[5]; topY = Math.max(e[1], e[4]); }
      }
      if (best >= 0.5) addNlscWall(ax2, az2, bx2, bz2, topY);
    }
  }
}
// 回傳 (x,z) 落在 NLSC 官方建築屋頂下的屋頂高度(不受 Ring 0 抑制影響,供 OSM 建築取真實高度)
export function nlscRoofHeight(x, z) {
  const list = nlsc.roofCells.get(cellOf(x, z));
  if (!list) return 0;
  for (const id of list) {
    const o = id * 7, ax = nlsc.roofs[o], az = nlsc.roofs[o + 1], bx = nlsc.roofs[o + 2], bz = nlsc.roofs[o + 3], cx = nlsc.roofs[o + 4], cz = nlsc.roofs[o + 5];
    const s1 = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const s2 = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
    const s3 = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
    if (!((s1 < 0 || s2 < 0 || s3 < 0) && (s1 > 0 || s2 > 0 || s3 > 0))) return nlsc.roofs[o + 6];
  }
  return 0;
}
// 回傳 (x,z) 是否落在 NLSC 官方建築屋頂下;是的話回傳屋頂高度(否則 0);Ring 0 抑制區內視為無 NLSC
export function nlscRoofAt(x, z) {
  if (nlscSuppressed(x, z)) return 0;
  return nlscRoofHeight(x, z);
}
export function physicsStats() {
  return {
    polys: P.polys.reduce((n, o) => n + (o ? 1 : 0), 0), circles: P.circles.reduce((n, o) => n + (o ? 1 : 0), 0),
    crowns: P.crowns.reduce((n, o) => n + (o ? 1 : 0), 0), owners: P.owners.size,
    nlscWalls: nlsc.walls.length / 5, nlscRoofs: nlsc.roofs.length / 7,
    surfCells: P.surf.size, obsCells: P.obs.size,
  };
}

// ---------- 貼地高度 ----------
// 實際地表頂面:地形 + 路面(+0.35)/人行道(+0.50)/步道(+0.24)/綠地與鋪面(+0.12),或主要公路橋面
// yRef(目前車高):一次最多容許上階 1.2 m,避免在高架橋下被吸上橋面
export function groundAt(x, z, yRef = Infinity) {
  const terrain = W.heightAt(x, z);
  const deck = W.roadDeckAt(x, z);
  const list = P.surf.get(cellOf(x, z));
  let lift = 0;
  if (list) for (const e of list) {
    if (e.lift <= lift) continue;
    if (e.seg) { if (distToSeg(x, z, e.seg[0], e.seg[1], e.seg[2], e.seg[3]) < e.half) lift = e.lift; }
    else if (pointInFlat(x, z, e.ring)) lift = e.lift;
  }
  let y = terrain;
  const local = terrain + lift;
  if (local > y && local <= yRef + 1.2) y = local;
  if (deck > y && deck <= yRef + 1.2) y = deck;
  return y;
}

// ---------- 移動解析 ----------
// 海面阻擋 → NLSC 牆面推出 → 街廓建築/水池/樹幹/家具推出(最多 3 輪;推出方向即滑行方向)
export function resolveMove(ox, oz, nx, nz, r) {
  let x = nx, z = nz;
  if (W.heightAt(x, z) < 0.05 && W.roadDeckAt(x, z) < 0.5) { x = ox; z = oz; }
  for (let it = 0; it < 3; it++) {
    let moved = false;
    const walls = nlsc.wallCells.get(cellOf(x, z));
    if (walls) for (const id of walls) {
      const o = id * 5, ax = nlsc.walls[o], az = nlsc.walls[o + 1], bx = nlsc.walls[o + 2], bz = nlsc.walls[o + 3];
      if (nlscSuppressed((ax + bx) / 2, (az + bz) / 2)) continue; // Ring 0:OSM 建築(含騎樓)接管牆面碰撞
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
      const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)) : 0;
      const qx = ax + t * dx, qz = az + t * dz;
      let ex = x - qx, ez = z - qz; const d = Math.hypot(ex, ez);
      if (d < r) {
        if (d < 1e-6) { const L = Math.sqrt(L2) || 1; ex = dz / L; ez = -dx / L; }
        else { ex /= d; ez /= d; }
        x = qx + ex * r; z = qz + ez * r; moved = true;
      }
    }
    const list = P.obs.get(cellOf(x, z));
    if (list) for (const id of list) {
      if (id >= 0) {
        const o = P.polys[id];
        if (!o || x < o.x0 - r || x > o.x1 + r || z < o.z0 - r || z > o.z1 + r) continue;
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
        const c = P.circles[-id - 1];
        if (!c) continue;
        const rr = r + c.r;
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

// ---------- 相機遮擋 ----------
export function cameraBlocked(x, z, y) {
  const ck = cellOf(x, z);
  const list = P.obs.get(ck);
  if (list) for (const id of list) {
    if (id >= 0) {
      const o = P.polys[id];
      if (!o || o.water || y > o.top || x < o.x0 - 0.2 || x > o.x1 + 0.2 || z < o.z0 - 0.2 || z > o.z1 + 0.2) continue;
      if (pointInFlat(x, z, o.ring)) return true;
    } else {
      const c = P.circles[-id - 1];
      if (!c || c.kind !== 0 || y > c.y0 + c.h) continue;
      if (Math.hypot(x - c.x, z - c.z) < c.r + 0.15) return true;
    }
  }
  const cl = P.crownCells.get(ck);
  if (cl) for (const i of cl) {
    const c = P.crowns[i];
    if (!c) continue;
    const dx = (x - c.x) / c.rx, dz = (z - c.z) / c.rx, dy = (y - c.cy) / c.ry;
    if (dx * dx + dz * dz + dy * dy < 1) return true;
  }
  const roofs = nlsc.roofCells.get(ck);
  if (roofs) for (const id of roofs) {
    const o = id * 7, ax = nlsc.roofs[o], az = nlsc.roofs[o + 1], bx = nlsc.roofs[o + 2], bz = nlsc.roofs[o + 3], cx = nlsc.roofs[o + 4], cz = nlsc.roofs[o + 5];
    if (nlscSuppressed((ax + bx + cx) / 3, (az + bz + cz) / 3)) continue; // Ring 0:OSM 建築接管屋頂遮擋
    if (y > nlsc.roofs[o + 6] + 0.3) continue;
    const s1 = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const s2 = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
    const s3 = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
    if (!((s1 < 0 || s2 < 0 || s3 < 0) && (s1 > 0 || s2 > 0 || s3 > 0))) return true;
  }
  const walls = nlsc.wallCells.get(ck);
  if (walls) for (const id of walls) {
    const o = id * 5, ax = nlsc.walls[o], az = nlsc.walls[o + 1], bx = nlsc.walls[o + 2], bz = nlsc.walls[o + 3];
    if (nlscSuppressed((ax + bx) / 2, (az + bz) / 2)) continue;
    if (y > nlsc.walls[o + 4] + 0.1) continue;
    if (distToSeg(x, z, ax, az, bx, bz) < 0.32) return true;
  }
  return false;
}
