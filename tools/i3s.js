// i3s.js — NLSC I3S MeshPyramid decoder (browser module)
// Decodes geometry binary and builds Three.js meshes

import * as THREE from 'three';

const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';

// fetch with gzip handling (browser auto-handles gzip)
async function fetchJSON(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  return r.json();
}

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
  const region = new Uint16Array(vcount * 4);

  for (let v = 0; v < vcount; v++) {
    positions[v * 3] = dv.getFloat32(posOff + v * 12, true);
    positions[v * 3 + 1] = dv.getFloat32(posOff + v * 12 + 4, true);
    positions[v * 3 + 2] = dv.getFloat32(posOff + v * 12 + 8, true);
    normals[v * 3] = dv.getFloat32(normOff + v * 12, true);
    normals[v * 3 + 1] = dv.getFloat32(normOff + v * 12 + 4, true);
    normals[v * 3 + 2] = dv.getFloat32(normOff + v * 12 + 8, true);
    uvs[v * 2] = dv.getFloat32(uvOff + v * 8, true);
    uvs[v * 2 + 1] = dv.getFloat32(uvOff + v * 8 + 4, true);
    colors[v * 4] = new Uint8Array(buf, colOff + v * 4, 4)[0];
    colors[v * 4 + 1] = new Uint8Array(buf, colOff + v * 4 + 1, 1)[0];
    colors[v * 4 + 2] = new Uint8Array(buf, colOff + v * 4 + 2, 1)[0];
    colors[v * 4 + 3] = new Uint8Array(buf, colOff + v * 4 + 3, 1)[0];
    region[v * 4] = dv.getUint16(regOff + v * 8, true);
    region[v * 4 + 1] = dv.getUint16(regOff + v * 8 + 2, true);
    region[v * 4 + 2] = dv.getUint16(regOff + v * 8 + 4, true);
    region[v * 4 + 3] = dv.getUint16(regOff + v * 8 + 6, true);
  }

  const features = [];
  for (let f = 0; f < fcount; f++) {
    const o = featOff + f * 16;
    features.push({
      id: dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 4294967296,
      faceRange: [dv.getUint32(o + 8, true), dv.getUint32(o + 12, true)]
    });
  }

  return { vcount, fcount, positions, normals, uvs, colors, region, features };
}

// build Three.js geometry from decoded data
function buildGeometry(g, featureIdx) {
  const { vcount, positions, normals, uvs, colors, region, features } = g;
  const feat = features[featureIdx];
  if (!feat) return null;

  // faceRange is [start, count] but the values don't make sense as face indices
  // Let me just use all vertices for now
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals.slice(), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs.slice(), 2));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 4));

  return geo;
}

export { decodeGeometry, buildGeometry, fetchJSON, fetchBinary, BASE };