// nlsc-buildings.js — load baked NLSC building geometry from local binaries (all cities, no clip)
// Binary format per city: [vcount u32][reserved u32][positions f32×3][uvs f32×2][colors u8×4 (RGB + alpha 255)]
// Colors are pre-baked by tools/bake-building-colors.js (atlas texel × geometry color per vertex)
import * as THREE from 'three';
import { facadeMaterial } from './facade.js';
import { registerNlscBuildings, getNlscSuppressions } from './local.js';

const NUM_LAYERS = 22; // layers 0-21 are the main city layers

// 單一共用材質 + 1 張 1024×1024 RedFormat 遮罩(1.25 m/px,覆蓋玩家中心 1280 m×1280 m,對齊 1.25 m 格線)
const MASK_RES = 1024, MASK_WORLD = 1280;
const maskData = new Uint8Array(MASK_RES * MASK_RES);
const maskTex = new THREE.DataTexture(maskData, MASK_RES, MASK_RES, THREE.RedFormat, THREE.UnsignedByteType);
maskTex.minFilter = THREE.NearestFilter; maskTex.magFilter = THREE.NearestFilter; maskTex.generateMipmaps = false;
let maskOrigin = new THREE.Vector2(0, 0);
let maskRedraws = 0;
const nlscMat = facadeMaterial({ vertexColors: true, side: THREE.DoubleSide, key: 'nlsc', meta: false });
{
  const baseOnBeforeCompile = nlscMat.onBeforeCompile;
  const maskUniforms = () => ({
    uMask: { value: maskTex },
    uMaskOrigin: { value: maskOrigin },
    uMaskSize: { value: new THREE.Vector2(MASK_WORLD, MASK_WORLD) },
  });
  const MASK_GLSL = `uniform sampler2D uMask;
uniform vec2 uMaskOrigin;
uniform vec2 uMaskSize;
vec2 nlscMaskUv(vec3 wpos) { return (wpos.xz - uMaskOrigin) / uMaskSize; }`;
  const MASK_DISCARD = `#include <color_fragment>
  {
    vec2 muv = nlscMaskUv(vWPos);
    if (muv.x >= 0.0 && muv.x < 1.0 && muv.y >= 0.0 && muv.y < 1.0 && texture2D(uMask, muv).r > 0.5) discard;
  }`;
  nlscMat.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    Object.assign(shader.uniforms, maskUniforms());
    shader.fragmentShader = MASK_GLSL + '\n' + shader.fragmentShader.replace('#include <color_fragment>', MASK_DISCARD);
  };
  // 陰影深度材質用相同 discard 邏輯(葉簇陰影以外的 NLSC 剪影)
  nlscMat.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  nlscMat.customDepthMaterial.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, maskUniforms());
    shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
      vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = MASK_GLSL + '\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + MASK_DISCARD.replace('#include <color_fragment>', ''));
  };
}
// 掃描線光柵化足跡(外擴 1.2 m 容差):只遍歷多邊形外接框
function rasterRing(ring, ox, oz) {
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cz += p[1]; }
  cx /= ring.length; cz /= ring.length;
  const exp = ring.map(p => {
    const dx = p[0] - cx, dz = p[1] - cz, L = Math.hypot(dx, dz) || 1;
    return [p[0] + dx / L * 1.2, p[1] + dz / L * 1.2];
  });
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of exp) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  const tx0 = Math.max(0, Math.floor((x0 - ox) / 1.25)), tx1 = Math.min(MASK_RES - 1, Math.ceil((x1 - ox) / 1.25));
  const tz0 = Math.max(0, Math.floor((z0 - oz) / 1.25)), tz1 = Math.min(MASK_RES - 1, Math.ceil((z1 - oz) / 1.25));
  const n = exp.length;
  for (let ty = tz0; ty <= tz1; ty++) {
    const py = oz + (ty + 0.5) * 1.25;
    const xs = [];
    for (let i = 0; i < n; i++) {
      const a = exp[i], b = exp[(i + 1) % n];
      if ((a[1] > py) !== (b[1] > py)) xs.push(a[0] + (py - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const ix0 = Math.max(0, Math.floor((xs[k] - ox) / 1.25)), ix1 = Math.min(MASK_RES - 1, Math.ceil((xs[k + 1] - ox) / 1.25));
      for (let tx = ix0; tx <= ix1; tx++) maskData[ty * MASK_RES + tx] = 255;
    }
  }
}
export function redrawNlscMask(px, pz) {
  const ox = Math.floor((px - MASK_WORLD / 2) / 1.25) * 1.25, oz = Math.floor((pz - MASK_WORLD / 2) / 1.25) * 1.25;
  maskData.fill(0);
  for (const r of getNlscSuppressions()) rasterRing(r, ox, oz);
  maskOrigin.set(ox, oz);
  maskTex.needsUpdate = true;
  maskRedraws++;
  return { cx: ox + MASK_WORLD / 2, cz: oz + MASK_WORLD / 2 };
}
export function nlscMaskStats() { return { maskRedraws }; }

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

// build a Three.js mesh from a baked city binary;22 條 mesh 統一共用 nlscMat(遮罩由 redrawNlscMask 更新)
function buildCityMesh(city) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(city.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(city.colors, 4, true)); // normalized u8
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, nlscMat);
  mesh.name = 'nlsc_buildings';
  mesh.castShadow = true; mesh.receiveShadow = true;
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
      group.add(buildCityMesh(city));
      totalVerts += city.vcount;
    }
  }
  scene.add(group);
  if (totalVerts > 0) console.log('NLSC buildings: loaded ' + totalVerts + ' verts');
  return group;
}

export { readCityBinary, buildCityMesh, NUM_LAYERS };
