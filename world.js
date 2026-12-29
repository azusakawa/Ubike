// world.js — 真實 DEM 地形 + 世界建設(河川/道路/鐵道/城市/生態)
// DEM:Mapzen Terrarium(z8,8 張 256×256 PNG),decode: h = R*256 + G + B/256 - 32768 (m)
import * as THREE from 'three';

// ---------- DEM(單一二元.heightmap,1152×2176,單位:公尺)----------
// 資料源:z10 terrarium 瓦片(153 張,2304×4352)→ 2× box 降取樣 → terrain/heightmap.bin
// 格式:[0..3] 寬(Uint32LE) [4..7] 高(Uint32LE) [8..] Float32LE 海拔(公尺),row-major
const HM_W = 1152, HM_H = 2176;
const WM_X0 = 851 * 256, WM_Y0 = 435 * 256; // Web Mercator 像素原點(z10 瓦片grid)
const WM_PX = 262144;                      // z10 Web Mercator 總像素(2^10 × 256)
let hm = null;

export async function loadDEM() {
  const buf = await (await fetch('terrain/heightmap.bin')).arrayBuffer();
  const dv = new DataView(buf);
  const w = dv.getUint32(0, true), h = dv.getUint32(4, true);
  if (w !== HM_W || h !== HM_H) console.warn('heightmap size mismatch', w, h, 'expected', HM_W, HM_H);
  hm = new Float32Array(buf, 8, HM_W * HM_H);
}

// 雙線性取樣 heightmap(回傳公尺)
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
  // Web Mercator 像素 → heightmap 像素(heightmap 為 z10 grid 的 2× 降取樣)
  const px = (X - WM_X0) / 2, py = (Y - WM_Y0) / 2;
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const fx = px - x0, fy = py - y0;
  return g(x0, y0) * (1 - fx) * (1 - fy) + g(x0 + 1, y0) * fx * (1 - fy) +
    g(x0, y0 + 1) * (1 - fx) * fy + g(x0 + 1, y0 + 1) * fx * fy;
}

// ---------- 海岸線 polygon(經緯,近似真實輪廓,供 minimap)----------
export const COAST = [
  [122.0, 25.3], [121.9, 25.0], [121.75, 24.75], [121.6, 24.3], [121.4, 23.9],
  [121.2, 23.4], [121.1, 22.9], [120.95, 22.4], [120.85, 21.95], [120.6, 21.9],
  [120.4, 22.2], [120.2, 22.6], [120.1, 23.0], [120.05, 23.5], [120.2, 24.0],
  [120.4, 24.5], [120.7, 25.0], [121.1, 25.2], [121.6, 25.3],
];

// ---------- 世界座標系(經緯 → 世界單位,equirectangular)----------
export const LON0 = 120.0, LAT0 = 25.8, DEG2U = 45;
export const wx = lon => (lon - LON0) * DEG2U;
export const wz = lat => (LAT0 - lat) * DEG2U;
export const V_SCALE = 0.009; // 世界單位/公尺(垂直 exaggeration ~12×,山勢寫實)
export const heightAt = (x, z) => heightM(x / DEG2U + LON0, LAT0 - z / DEG2U) * V_SCALE;

// ---------- 地形網格 ----------
export function buildTerrain(scene, SEG = 512) {
  const lonW = 119.53, lonE = 122.34, latN = 25.82, latS = 20.64;
  const geo = new THREE.PlaneGeometry(1, 1, SEG, SEG);
  // 直接把每個頂點放到真實世界座標,避免 translate 對齊錯誤
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5; // [0,1]  west→east
    const v = pos.getY(i) + 0.5; // [0,1]  north→south
    const lon = lonW + u * (lonE - lonW);
    const lat = latN - v * (latN - latS);
    const m = heightM(lon, lat);
    pos.setXYZ(i, wx(lon), m * V_SCALE, wz(lat));
    let c;
    if (m < 0) c = [0.10, 0.30, 0.55];          // 海
    else if (m < 200) c = [0.42, 0.66, 0.30];   // 平原/丘陵
    else if (m < 1000) c = [0.25, 0.50, 0.24];  // 森林
    else if (m < 2000) c = [0.45, 0.42, 0.28];  // 高山褐
    else if (m < 3200) c = [0.52, 0.50, 0.46];  // 岩灰
    else c = [0.93, 0.93, 0.96];                // 雪
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  scene.add(mesh);
  return mesh;
}

// ---------- 水面(海/湖)----------
export function buildWater(scene) {
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(400, 500, 32, 32),
    new THREE.MeshLambertMaterial({ color: 0x2a6fb0, transparent: true, opacity: 0.75 })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.02;
  water.name = 'water';
  scene.add(water);
  return water;
}

// 水面動畫(波浪)
export function animateWater(water, time) {
  if (!water || !water.geometry) return;
  const pos = water.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const wave = Math.sin(x * 0.1 + time * 2) * 0.3 + Math.cos(y * 0.1 + time * 1.5) * 0.2;
    pos.setZ(i, wave);
  }
  pos.needsUpdate = true;
  water.geometry.computeVertexNormals();
}

// ---------- 河川(沿河谷的藍色帶狀,真實比例)----------
// 河流寬度(公尺):主要河川50-100m,次要河川20-50m
const RIVER_WIDTHS = {
  '濁水溪': 80, '高屏溪': 70, '下淡水溪': 60, '曾文溪': 40,
  '大安溪': 35, '大甲溪': 30, '烏溪': 45, '北港溪': 25,
  'show水溪': 30, '蘭陽溪': 35, '和平溪': 25, '美豐溪': 20,
};

export function buildRivers(scene) {
  const mat = new THREE.MeshLambertMaterial({ color: 0x3d8fbf });
  const RIVERS = [
    // 北部
    [[121.5, 25.2], [121.4, 25.1], [121.3, 25.0], '基隆河', 25],
    [[121.6, 25.1], [121.5, 25.0], [121.4, 24.9], '桃園觀音溪', 20],
    [[121.3, 24.9], [121.1, 24.8], [120.9, 24.7], '大漢溪', 30],
    [[121.0, 24.8], [120.8, 24.7], [120.6, 24.6], '新店溪', 25],
    [[120.9, 24.7], [120.7, 24.6], [120.5, 24.5], '頭前溪', 20],
    [[120.7, 24.5], [120.5, 24.4], [120.3, 24.3], '後豐溪', 20],
    [[120.8, 24.4], [120.6, 24.3], [120.4, 24.2], '大甲溪', 30],
    [[120.6, 24.2], [120.4, 24.1], [120.2, 24.0], '大安溪', 35],
    [[120.9, 24.1], [120.7, 24.0], [120.5, 23.9], '烏溪', 45],
    [[120.7, 23.9], [120.5, 23.8], [120.3, 23.7], '濁水溪', 80],
    [[120.5, 23.7], [120.3, 23.6], [120.1, 23.5], '北港溪', 25],
    [[120.3, 23.5], [120.1, 23.4], [119.9, 23.3], '朴子溪', 25],
    [[120.4, 23.4], [120.2, 23.3], [120.0, 23.2], '八掌溪', 20],
    [[120.2, 23.3], [120.0, 23.2], [119.8, 23.1], '急水溪', 20],
    [[120.3, 23.2], [120.1, 23.1], [119.9, 23.0], '曾文溪', 40],
    [[120.2, 23.1], [120.0, 23.0], [119.8, 22.9], '鹽水溪', 20],
    [[120.3, 23.0], [120.1, 22.9], [119.9, 22.8], '二仁溪', 20],
    [[120.4, 22.9], [120.2, 22.8], [120.0, 22.7], '阿公店溪', 20],
    [[120.5, 22.8], [120.3, 22.7], [120.1, 22.6], '高屏溪', 70],
    [[120.6, 22.7], [120.4, 22.6], [120.2, 22.5], '東港溪', 20],
    [[120.7, 22.6], [120.5, 22.5], [120.3, 22.4], '四重溪', 20],
    [[120.8, 22.5], [120.6, 22.4], [120.4, 22.3], '牡丹溪', 20],
    [[120.9, 22.4], [120.7, 22.3], [120.5, 22.2], '卑南溪', 25],
    [[121.0, 22.3], [120.8, 22.2], [120.6, 22.1], '太平溪', 20],
    // 东部
    [[121.6, 24.6], [121.4, 24.5], [121.2, 24.4], '蘭陽溪', 35],
    [[121.7, 24.3], [121.5, 24.1], [121.3, 24.0], '蘇澳榮溪', 20],
    [[121.8, 24.1], [121.6, 23.9], [121.4, 23.8], '大南澳溪', 25],
    [[121.9, 23.9], [121.7, 23.7], [121.5, 23.6], '和平溪', 25],
    [[121.5, 23.5], [121.3, 23.3], [121.1, 23.1], '秀姑巒溪', 25],
    [[121.4, 23.1], [121.2, 22.9], [121.0, 22.7], '富源溪', 20],
    [[121.3, 22.7], [121.1, 22.5], [120.9, 22.3], '利嘉溪', 20],
    [[121.2, 22.3], [121.0, 22.1], [120.8, 21.9], '太麻里溪', 20],
    [[121.1, 21.9], [120.9, 21.7], [120.7, 21.5], '南王溪', 20],
  ];
  for (const river of RIVERS) {
    const pts = river.slice(0, -1);
    const width = river[river.length - 1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const ax = wx(a[0]), az = wz(a[1]), bx = wx(b[0]), bz = wz(b[1]);
      const len = Math.hypot(bx - ax, bz - az);
      const m = new THREE.Mesh(new THREE.BoxGeometry(width * 0.3, 0.25, len), mat);
      m.position.set((ax + bx) / 2, heightAt((ax + bx) / 2, (az + bz) / 2) + 0.35, (az + bz) / 2);
      m.rotation.y = Math.atan2(bx - ax, bz - az);
      scene.add(m);
    }
  }
}

// ---------- 道路/鐵道網(連接城市,真實比例)----------
// 道路寬度(公尺):國道30-40m,省道20-30m,鄉道10-15m
let _seed = 42;
const rnd = () => (_seed = (_seed * 16807) % 2147483647) / 2147483647;

export function buildRoads(scene) {
  const roadMat = new THREE.MeshLambertMaterial({ color: 0x555560 });
  const railMat = new THREE.MeshLambertMaterial({ color: 0x777788 });
  // 主要幹道(國道+省道,真實寬度)
  const ROADS = [
    // 國道1號(西部走廊,35m)
    { pts: [[121.5, 25.05], [121.3, 25.0], [121.0, 24.8], [120.7, 24.5], [120.68, 24.14], [120.4, 23.7], [120.2, 23.0], [120.3, 22.62], [120.45, 22.67], [120.8, 22.4], [120.85, 21.97]], width: 35 },
    // 國道3號(北部接入,35m)
    { pts: [[121.5, 25.05], [121.6, 24.8], [121.65, 24.4], [121.6, 24.0], [121.4, 23.5], [121.1, 23.0], [120.8, 22.4]], width: 35 },
    // 台1線(西部傳統走廊,25m)
    { pts: [[121.5, 25.05], [121.3, 24.95], [121.0, 24.7], [120.7, 24.3], [120.68, 24.14], [120.4, 23.7], [120.2, 23.0], [120.3, 22.62]], width: 25 },
    // 台9線(東部走廊,25m)
    { pts: [[121.5, 25.05], [121.8, 24.9], [122.0, 24.3], [121.9, 23.5], [121.6, 24.0], [121.1, 23.0], [120.8, 22.4]], width: 25 },
    // 台11線(東部海岸,20m)
    { pts: [[121.6, 24.0], [121.4, 23.5], [121.2, 23.0], [121.0, 22.5], [120.8, 22.0]], width: 20 },
    // 中部横断(台8線,25m)
    { pts: [[120.68, 24.14], [121.0, 24.2], [121.3, 24.2], [121.6, 24.0]], width: 25 },
    // 台14線(中部,20m)
    { pts: [[120.68, 24.14], [120.5, 23.9], [120.3, 23.7], [120.1, 23.5]], width: 20 },
    // 台17線(西南沿海,20m)
    { pts: [[120.4, 23.7], [120.2, 23.3], [120.0, 23.0], [119.9, 22.7]], width: 20 },
    // 台20線(南部,20m)
    { pts: [[120.3, 23.0], [120.5, 22.7], [120.7, 22.4], [120.85, 22.1]], width: 20 },
    // 台24線(南部,20m)
    { pts: [[120.5, 22.7], [120.7, 22.5], [120.9, 22.3]], width: 20 },
  ];
  for (const road of ROADS) {
    const pts = road.pts;
    const width = road.width;
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const ax = wx(a[0]), az = wz(a[1]), bx = wx(b[0]), bz = wz(b[1]);
      const len = Math.hypot(bx - ax, bz - az);
      const m = new THREE.Mesh(new THREE.BoxGeometry(width * 0.3, 0.15, len), roadMat);
      m.position.set((ax + bx) / 2, heightAt((ax + bx) / 2, (az + bz) / 2) + 0.25, (az + bz) / 2);
      m.rotation.y = Math.atan2(bx - ax, bz - az);
      scene.add(m);
    }
  }
  // 鐵道(西部縱貫/東部/南北,軌距1.067m→世界單位,真實寬度)
  const RAILS = [
    // 西部縱貫線(15m)
    { pts: [[121.5, 25.05], [121.3, 24.95], [121.0, 24.7], [120.7, 24.3], [120.68, 24.14], [120.4, 23.7], [120.2, 23.0], [120.3, 22.62]], width: 15 },
    // 南部路段(15m)
    { pts: [[120.3, 22.62], [120.5, 22.3], [120.8, 21.97]], width: 15 },
    // 東部幹線(15m)
    { pts: [[121.5, 25.05], [121.8, 24.9], [122.0, 24.3], [121.9, 23.5], [121.6, 24.0], [121.1, 23.0], [120.8, 22.4]], width: 15 },
    // 北迴線(15m)
    { pts: [[121.5, 25.05], [121.6, 24.8], [121.65, 24.4], [121.6, 24.0]], width: 15 },
    // 南迴線(15m)
    { pts: [[120.3, 22.62], [120.7, 22.2], [121.0, 22.5], [121.3, 22.8]], width: 15 },
    // 內灣線(12m)
    { pts: [[121.0, 24.7], [120.9, 24.6], [120.8, 24.5]], width: 12 },
    // 集集線(12m)
    { pts: [[120.68, 24.14], [120.6, 23.9], [120.5, 23.8]], width: 12 },
    // 阿里山線(12m)
    { pts: [[120.68, 24.14], [120.5, 23.5], [120.3, 23.3]], width: 12 },
  ];
  for (const rail of RAILS) {
    const pts = rail.pts;
    const width = rail.width;
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const ax = wx(a[0]), az = wz(a[1]), bx = wx(b[0]), bz = wz(b[1]);
      const len = Math.hypot(bx - ax, bz - az);
      const m = new THREE.Mesh(new THREE.BoxGeometry(width * 0.3, 0.3, len), railMat);
      m.position.set((ax + bx) / 2, heightAt((ax + bx) / 2, (az + bz) / 2) + 0.3, (az + bz) / 2);
      m.rotation.y = Math.atan2(bx - ax, bz - az);
      scene.add(m);
    }
  }
}

// ---------- 城市(建築群)+ 村莊 + 農田 + 植被 ----------
export const CITY = [
  [121.5, 25.05, 'Taipei'], [121.3, 25.0, 'Taoyuan'], [120.68, 24.14, 'Taichung'],
  [120.45, 23.48, 'Chiayi'], [120.2, 23.0, 'Tainan'], [120.3, 22.62, 'Kaohsiung'],
  [120.45, 22.67, 'Pingtung'], [121.6, 24.0, 'Hualien'], [121.75, 24.75, 'Yilan'],
  [121.74, 25.13, 'Keelung'],
];

export function buildCities(scene) {
  const mats = [0xc9c9c9, 0xa8b0b8, 0xb8a890, 0x90a0b0].map(c => new THREE.MeshLambertMaterial({ color: c }));
  for (const [cl, ca] of CITY) {
    const cx = wx(cl), cz = wz(ca);
    for (let i = 0; i < 10; i++) {
      const hx = cx + (rnd() - .5) * 16, hz = cz + (rnd() - .5) * 16;
      const w = 3 + rnd() * 4, d = 3 + rnd() * 4, h = 4 + rnd() * 9;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats[(rnd() * mats.length) | 0]);
      b.position.set(hx, heightAt(hx, hz) + h / 2, hz);
      scene.add(b);
    }
  }
}

export function buildEcology(scene) {
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x8a6b45 });
  const leafMat = new THREE.MeshLambertMaterial({ color: 0x2f7d3a });
  const leaf2Mat = new THREE.MeshLambertMaterial({ color: 0x3a8f4a });
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x8f8f86 });
  // 樹:散布在地勢較低/中等處(避開高山)
  for (let i = 0; i < 300; i++) {
    const lon = 119.6 + rnd() * 2.7, lat = 20.7 + rnd() * 5.1;
    const m = heightM(lon, lat);
    if (m < 20 || m > 2200) continue; // 只種在平原/丘陵/淺山
    const x = wx(lon), z = wz(lat), s = 0.7 + rnd() * 1.0;
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.3 * s, 0.3 * s, 2 * s, 6), trunkMat);
    t.position.set(x, heightAt(x, z) + s, z);
    const l = new THREE.Mesh(new THREE.ConeGeometry(2.2 * s, 5 * s, 6), rnd() < .5 ? leafMat : leaf2Mat);
    l.position.set(x, heightAt(x, z) + 2 * s + 2.5 * s, z);
    scene.add(t, l);
  }
  // 竹叢(中部/南部)
  const bambooMat = new THREE.MeshLambertMaterial({ color: 0x4a7c3f });
  for (let i = 0; i < 100; i++) {
    const lon = 120.0 + rnd() * 1.5, lat = 23.0 + rnd() * 2.0;
    const m = heightM(lon, lat);
    if (m < 100 || m > 1500) continue;
    const x = wx(lon), z = wz(lat), s = 0.5 + rnd() * 0.8;
    const bamboo = new THREE.Mesh(new THREE.CylinderGeometry(0.15 * s, 0.2 * s, 4 * s, 6), bambooMat);
    bamboo.position.set(x, heightAt(x, z) + 2 * s, z);
    scene.add(bamboo);
  }
  // 石(高山)
  for (let i = 0; i < 60; i++) {
    const lon = 119.6 + rnd() * 2.7, lat = 20.7 + rnd() * 5.1;
    if (heightM(lon, lat) < 1500) continue;
    const x = wx(lon), z = wz(lat);
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1 + rnd() * 2, 0), rockMat);
    r.position.set(x, heightAt(x, z) + 0.6, z);
    r.rotation.set(rnd(), rnd(), rnd()); r.scale.y = 0.6;
    scene.add(r);
  }
  // 農田(西部平原色塊)
  const farmMats = [0xd8c94a, 0x9fb84f, 0xc4b03a].map(c => new THREE.MeshLambertMaterial({ color: c }));
  for (let i = 0; i < 40; i++) {
    const lon = 119.7 + rnd() * 1.2, lat = 22.0 + rnd() * 3.5; // 西部
    if (heightM(lon, lat) > 300) continue;
    const x = wx(lon), z = wz(lat);
    const f = new THREE.Mesh(new THREE.CircleGeometry(5 + rnd() * 6, 20), farmMats[(rnd() * farmMats.length) | 0]);
    f.rotation.x = -Math.PI / 2;
    f.position.set(x, heightAt(x, z) + 0.15, z);
    scene.add(f);
  }
  // 茶園(北部/中部丘陵)
  const teaMat = new THREE.MeshLambertMaterial({ color: 0x2d5a2d });
  for (let i = 0; i < 30; i++) {
    const lon = 120.5 + rnd() * 1.0, lat = 24.0 + rnd() * 1.5;
    const m = heightM(lon, lat);
    if (m < 200 || m > 1000) continue;
    const x = wx(lon), z = wz(lat);
    const tea = new THREE.Mesh(new THREE.CircleGeometry(3 + rnd() * 4, 16), teaMat);
    tea.rotation.x = -Math.PI / 2;
    tea.position.set(x, heightAt(x, z) + 0.1, z);
    scene.add(tea);
  }
  // 果園(中南部)
  const orchardMat = new THREE.MeshLambertMaterial({ color: 0x5a8f3a });
  for (let i = 0; i < 25; i++) {
    const lon = 120.0 + rnd() * 1.5, lat = 23.0 + rnd() * 2.0;
    const m = heightM(lon, lat);
    if (m < 100 || m > 800) continue;
    const x = wx(lon), z = wz(lat);
    const orchard = new THREE.Mesh(new THREE.CircleGeometry(2 + rnd() * 3, 12), orchardMat);
    orchard.rotation.x = -Math.PI / 2;
    orchard.position.set(x, heightAt(x, z) + 0.1, z);
    scene.add(orchard);
  }
  // 村莊(小屋群)
  const houseMats = [0xe8dcc8, 0xc9b8a0, 0xd0c0a8].map(c => new THREE.MeshLambertMaterial({ color: c }));
  const roofMat = new THREE.MeshLambertMaterial({ color: 0x8b2f2f });
  for (let v = 0; v < 15; v++) {
    const lon = 119.7 + rnd() * 2.5, lat = 21.0 + rnd() * 4.5;
    if (heightM(lon, lat) > 800) continue;
    const cx = wx(lon), cz = wz(lat);
    for (let i = 0; i < 5; i++) {
      const hx = cx + (rnd() - .5) * 20, hz = cz + (rnd() - .5) * 20;
      const w = 3 + rnd() * 3, d = 3 + rnd() * 3, h = 2.5 + rnd() * 2;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), houseMats[(rnd() * houseMats.length) | 0]);
      b.position.set(hx, heightAt(hx, hz) + h / 2, hz);
      const r = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.72, 2, 4), roofMat);
      r.position.set(hx, heightAt(hx, hz) + h + 1, hz);
      r.rotation.y = Math.PI / 4;
      scene.add(b, r);
    }
  }
}