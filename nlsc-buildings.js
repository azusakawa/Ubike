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
// 每城一條獨立 material,附 1024×1024 遮罩貼圖:Ring 0 OSM 足跡覆蓋的子格 texel 設 1 則 shader discard 隱藏 NLSC
const nlscMasks = new Map(); // layer -> { tex, data, origin: [x0, z0], extent: [ex, ez], mesh, mat }
export function setNlscSubHidden(x, z, hidden) {
  // 找包含 (x,z) 的城市層,將其 225 m 子格矩形的 texel 設為 hidden
  for (const [layer, e] of nlscMasks) {
    if (x < e.origin[0] || z < e.origin[1] || x >= e.origin[0] + e.extent[0] || z >= e.origin[1] + e.extent[1]) continue;
    const sx = Math.floor(x / 225) * 225, sz = Math.floor(z / 225) * 225;
    const tx0 = Math.floor((sx - e.origin[0]) / e.extent[0] * 1024), tx1 = Math.floor((sx + 225 - e.origin[0]) / e.extent[0] * 1024);
    const tz0 = Math.floor((sz - e.origin[1]) / e.extent[1] * 1024), tz1 = Math.floor((sz + 225 - e.origin[1]) / e.extent[1] * 1024);
    for (let ty = Math.max(0, tz0); ty < Math.min(1024, tz1); ty++) for (let tx = Math.max(0, tx0); tx < Math.min(1024, tx1); tx++) {
      e.data[(ty * 1024 + tx) * 4 + 3] = hidden ? 255 : 0;
    }
    e.tex.needsUpdate = true;
    return;
  }
}
function buildCityMesh(city, layer) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(city.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(city.colors, 4, true)); // normalized u8
  geo.computeVertexNormals();
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < city.positions.length; i += 3) {
    x0 = Math.min(x0, city.positions[i]); x1 = Math.max(x1, city.positions[i]);
    z0 = Math.min(z0, city.positions[i + 2]); z1 = Math.max(z1, city.positions[i + 2]);
  }
  const maskData = new Uint8Array(1024 * 1024 * 4); // 全 0 = 顯示
  const maskTex = new THREE.DataTexture(maskData, 1024, 1024);
  maskTex.minFilter = THREE.NearestFilter; maskTex.magFilter = THREE.NearestFilter;
  const mat = facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'nlsc', meta: false });
  const baseOnBeforeCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.uniforms.uMask = { value: maskTex };
    shader.uniforms.uMaskOrigin = { value: new THREE.Vector2(x0, z0) };
    shader.uniforms.uMaskExtent = { value: new THREE.Vector2(Math.max(1, x1 - x0), Math.max(1, z1 - z0)) };
    shader.fragmentShader = 'uniform sampler2D uMask;\nuniform vec2 uMaskOrigin;\nuniform vec2 uMaskExtent;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
    {
      vec2 muv = (vWPos.xz - uMaskOrigin) / uMaskExtent;
      if (muv.x >= 0.0 && muv.x < 1.0 && muv.y >= 0.0 && muv.y < 1.0 && texture2D(uMask, muv).a > 0.5) discard;
    }`
    );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'nlsc_buildings';
  mesh.castShadow = true; mesh.receiveShadow = true;
  nlscMasks.set(layer, { tex: maskTex, data: maskData, origin: [x0, z0], extent: [Math.max(1, x1 - x0), Math.max(1, z1 - z0)], mesh, mat });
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
  for (let L = 0; L < NUM_LAYERS; L++) {
    const city = cities[L];
    if (city) {
      registerNlscBuildings(city.positions); // 全台官方建築:牆面線段 + 屋頂三角面 → 碰撞/相機/OSM 重疊過濾
      group.add(buildCityMesh(city, L));
      totalVerts += city.vcount;
    }
  }
  scene.add(group);
  if (totalVerts > 0) console.log('NLSC buildings: loaded ' + totalVerts + ' verts');
  return group;
}

export { readCityBinary, buildCityMesh, NUM_LAYERS };
