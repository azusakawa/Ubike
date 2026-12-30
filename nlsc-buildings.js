// nlsc-buildings.js — load baked NLSC building geometry from local binaries
// Binary format per city: [vcount u32][reserved u32][positions f32×3][uvs f32×2][colors u8×4 (RGB + alpha 255)]
// Colors are pre-baked by tools/bake-building-colors.js (atlas texel × geometry color per vertex)
import * as THREE from 'three';
import { facadeMaterial } from './facade.js';
import { LOCAL_CENTER, LOCAL_CLIP_RADIUS, registerNlscRoofs } from './local.js';
import { wx, wz } from './world.js';

const NUM_LAYERS = 22; // layers 0-21 are the main city layers
const CLIP_X = wx(LOCAL_CENTER.lon), CLIP_Z = wz(LOCAL_CENTER.lat);

// read one baked city binary, return {positions: Float32Array, uvs: Float32Array, colors: Uint8Array}
async function readCityBinary(layerId) {
  const url = 'buildings/city_' + layerId + '.bin';
  let buf;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    buf = await resp.arrayBuffer();
  } catch (e) {
    return null; // file doesn't exist
  }
  if (buf.byteLength < 8) return null;
  const dv = new DataView(buf);
  const vcount = dv.getUint32(0, true);
  if (vcount === 0 || buf.byteLength < 8 + vcount * 24) return null;
  const positions = new Float32Array(buf, 8, vcount * 3);
  // shortcut: 既有 city_*.bin 以舊世界單位烘焙(x=(lon-120)*45, z=(25.8-lat)*45, y=m*0.0045);
  // 載入時換算為公尺(world.js KX/KY、V_SCALE=1)。以更新後的 bake-buildings.js 重烘即可移除本段。
  for (let i = 0; i < vcount * 3; i += 3) {
    positions[i] *= 102141.035 / 45;
    positions[i + 1] *= 1 / 0.0045;
    positions[i + 2] *= 110751.056 / 45;
  }
  const uvs = new Float32Array(buf, 8 + vcount * 12, vcount * 2);
  const colors = new Uint8Array(buf, 8 + vcount * 20, vcount * 4);

  // 起點近景半徑內改由 mapdata/local.json 的 OSM 建築呈現:移除範圍內的 NLSC 三角面,避免重複疊圖
  const tris = Math.floor(vcount / 3);
  let dropped = 0;
  const keep = new Uint8Array(tris);
  for (let t = 0; t < tris; t++) {
    const b = t * 9;
    const cx = (positions[b] + positions[b + 3] + positions[b + 6]) / 3;
    const cz = (positions[b + 2] + positions[b + 5] + positions[b + 8]) / 3;
    if (Math.hypot(cx - CLIP_X, cz - CLIP_Z) < LOCAL_CLIP_RADIUS) { dropped++; continue; }
    keep[t] = 1;
  }
  if (!dropped) return { positions, uvs, colors, vcount };
  const nv = vcount - dropped * 3;
  const p2 = new Float32Array(nv * 3), c2 = new Uint8Array(nv * 4);
  let dp = 0;
  for (let t = 0; t < tris; t++) {
    if (!keep[t]) continue;
    const v = t * 3;
    p2.set(positions.subarray(v * 3, v * 3 + 9), dp * 3);
    c2.set(colors.subarray(v * 4, v * 4 + 12), dp * 4);
    dp += 3;
  }
  return { positions: p2, uvs, colors: c2, vcount: nv };
}

// build a Three.js mesh from a baked city binary
function buildCityMesh(city) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(city.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(city.colors, 4, true)); // normalized u8
  geo.computeVertexNormals();
  const mat = facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'nlsc' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'nlsc_buildings';
  return mesh;
}

// load all baked city binaries and add to scene
export async function loadBuildings(scene) {
  const group = new THREE.Group();
  group.name = 'nlsc_buildings';
  let totalVerts = 0;

  const tasks = [];
  for (let L = 0; L < NUM_LAYERS; L++) tasks.push(readCityBinary(L));
  const cities = await Promise.all(tasks);
  for (const city of cities) {
    if (city) {
      registerNlscRoofs(city.positions); // 屋頂三角面當碰撞/相機遮擋體
      group.add(buildCityMesh(city));
      totalVerts += city.vcount;
    }
  }
  scene.add(group);
  if (totalVerts > 0) console.log('NLSC buildings: loaded ' + totalVerts + ' verts');
  return group;
}

export { readCityBinary, buildCityMesh, NUM_LAYERS };
