// nlsc-buildings.js ??NLSC I3S building model integration
// Decodes I3S MeshPyramid geometry and places buildings in the world

import * as THREE from 'three';

const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';

// World coordinate system (from world.js)
const LON0 = 120.0, LAT0 = 25.8, DEG2U = 45;
const wx = lon => (lon - LON0) * DEG2U;
const wz = lat => (LAT0 - lat) * DEG2U;
const V_SCALE = 0.0045; // world units per meter

async function fetchBinary(url) {
  const r = await fetch(url, { headers: { Accept: 'application/octet-stream' } });
  return r.arrayBuffer();
}

// decode geometry binary
function decodeGeometry(buf) {
  const dv = new DataView(buf);
  const vcount = dv.getUint32(0, true), fcount = dv.getUint32(4, true);
  const posOff = 8;
  const normOff = posOff + vcount * 3 * 4;
  const uvOff = normOff + vcount * 3 * 4;
  const colOff = uvOff + vcount * 2 * 4;
  const regOff = colOff + vcount * 4;
  const featOff = regOff + vcount * 4 * 2;

  const positions = new Float32Array(vcount * 3);
  const normals = new Float32Array(vcount * 3);
  const uvs = new Float32Array(vcount * 2);
  const colors = new Uint8Array(vcount * 4);

  for (let v = 0; v < vcount; v++) {
    positions[v * 3] = dv.getFloat32(posOff + v * 12, true);
    positions[v * 3 + 1] = dv.getFloat32(posOff + v * 12 + 4, true);
    positions[v * 3 + 2] = dv.getFloat32(posOff + v * 12 + 8, true);
    normals[v * 3] = dv.getFloat32(normOff + v * 12, true);
    normals[v * 3 + 1] = dv.getFloat32(normOff + v * 12 + 4, true);
    normals[v * 3 + 2] = dv.getFloat32(normOff + v * 12 + 8, true);
    uvs[v * 2] = dv.getFloat32(uvOff + v * 8, true);
    uvs[v * 2 + 1] = dv.getFloat32(uvOff + v * 8 + 4, true);
    colors[v * 4] = new Uint8Array(buf, colOff + v * 4, 1)[0];
    colors[v * 4 + 1] = new Uint8Array(buf, colOff + v * 4 + 1, 1)[0];
    colors[v * 4 + 2] = new Uint8Array(buf, colOff + v * 4 + 2, 1)[0];
    colors[v * 4 + 3] = new Uint8Array(buf, colOff + v * 4 + 3, 1)[0];
  }

  return { vcount, fcount, positions, normals, uvs, colors };
}

// build Three.js mesh from decoded geometry
function buildMesh(g, mbs) {
  const { vcount, positions, normals, uvs, colors } = g;
  
  // convert local coordinates to world coordinates
  // X, Y are degree offsets from mbs center
  // Z is height relative to mbs[2] (reference height)
  const worldPositions = new Float32Array(vcount * 3);
  for (let v = 0; v < vcount; v++) {
    const localX = positions[v * 3];     // degree offset
    const localY = positions[v * 3 + 1]; // degree offset
    const localZ = positions[v * 3 + 2]; // height relative to mbs[2]
    
    // convert to lon/lat
    const lon = mbs[0] + localX;
    const lat = mbs[1] + localY;
    
    // convert to absolute height
    const absHeight = mbs[2] + localZ;
    
    // convert to world coordinates
    const wxVal = wx(lon);
    const wzVal = wz(lat);
    const wyVal = absHeight * V_SCALE;
    
    worldPositions[v * 3] = wxVal;
    worldPositions[v * 3 + 1] = wyVal;
    worldPositions[v * 3 + 2] = wzVal;
  }
  
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(worldPositions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 4));
  
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  
  return mesh;
}

// load and build buildings for a layer
export async function loadBuildings(scene, layerId) {
  const layerUrl = `${BASE}/layers/${layerId}`;
  const layerResp = await fetch(layerUrl, { headers: { Accept: 'application/json' } });
  const layer = await layerResp.json();
  
  // get root node
  const rootUrl = `${BASE}/layers/${layerId}/nodes/root`;
  const rootResp = await fetch(rootUrl, { headers: { Accept: 'application/json' } });
  const root = await rootResp.json();
  
  const mbs = root.mbs;
  
  // get geometry
  const geomUrl = `${BASE}/layers/${layerId}/nodes/0/geometries/0`;
  const geomBuf = await fetchBinary(geomUrl);
  const g = decodeGeometry(geomBuf);
  
  // build mesh
  const mesh = buildMesh(g, mbs);
  scene.add(mesh);
  
  return mesh;
}

export { decodeGeometry, buildMesh, fetchBinary, BASE };