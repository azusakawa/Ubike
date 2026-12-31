// nlsc-buildings.js — load baked NLSC building geometry from local binaries (all cities, no clip)
// Binary format per city: [vcount u32][reserved u32][positions f32×3][uvs f32×2][colors u8×4 (RGB + alpha 255)]
// Colors are pre-baked by tools/bake-building-colors.js (atlas texel × geometry color per vertex)
import * as THREE from 'three';
import { facadeMaterial } from './facade.js';
import { registerNlscBuildings } from './local.js';

const NUM_LAYERS = 22; // layers 0-21 are the main city layers

// read one baked city binary, return {positions, uvs, colors, vcount}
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
  return { positions, uvs, colors, vcount };
}

// build a Three.js mesh from a baked city binary
function buildCityMesh(city) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(city.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(city.colors, 4, true)); // normalized u8
  geo.computeVertexNormals();
  const mat = facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'nlsc', meta: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'nlsc_buildings';
  return mesh;
}

// load all baked city binaries, register wall/roof colliders island-wide, add to scene
export async function loadBuildings(scene) {
  const group = new THREE.Group();
  group.name = 'nlsc_buildings';
  let totalVerts = 0;

  const tasks = [];
  for (let L = 0; L < NUM_LAYERS; L++) tasks.push(readCityBinary(L));
  const cities = await Promise.all(tasks);
  for (const city of cities) {
    if (city) {
      registerNlscBuildings(city.positions); // 全台官方建築:牆面線段 + 屋頂三角面 → 碰撞/相機/OSM 重疊過濾
      group.add(buildCityMesh(city));
      totalVerts += city.vcount;
    }
  }
  scene.add(group);
  if (totalVerts > 0) console.log('NLSC buildings: loaded ' + totalVerts + ' verts');
  return group;
}

export { readCityBinary, buildCityMesh, NUM_LAYERS };
