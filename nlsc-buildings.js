// nlsc-buildings.js — load baked NLSC building geometry from local binaries
// Binary format per city: [vcount u32][reserved u32][positions f32×3][uvs f32×2][colors u8×4]
import * as THREE from 'three';

const NUM_LAYERS = 22; // layers 0-21 are the main city layers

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
  const uvs = new Float32Array(buf, 8 + vcount * 12, vcount * 2);
  const colors = new Uint8Array(buf, 8 + vcount * 20, vcount * 4);
  return { positions, uvs, colors, vcount };
}

// build a Three.js mesh from a baked city binary
function buildCityMesh(city, texture) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(city.positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(city.uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(city.colors, 4, true)); // normalized u8
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({
    map: texture,
    vertexColors: true,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'nlsc_buildings';
  return mesh;
}

// load all baked city binaries and add to scene
export async function loadBuildings(scene) {
  const group = new THREE.Group();
  group.name = 'nlsc_buildings';
  let totalVerts = 0;
  
  // NLSC atlas rows are top-down; default flipY would make ~10% of vertices sample the black bottom strip
  const texture = await new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load('terrain/nlsc_texture.jpg', tex => { tex.flipY = false; tex.needsUpdate = true; resolve(tex); }, undefined, () => resolve(null));
  });
  
  const tasks = [];
  for (let L = 0; L < NUM_LAYERS; L++) tasks.push(readCityBinary(L));
  const cities = await Promise.all(tasks);
  for (const city of cities) {
    if (city) {
      group.add(buildCityMesh(city, texture));
      totalVerts += city.vcount;
    }
  }
  scene.add(group);
  if (totalVerts > 0) console.log('NLSC buildings: loaded ' + totalVerts + ' verts');
  return group;
}

export { readCityBinary, buildCityMesh, NUM_LAYERS };