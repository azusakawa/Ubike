// bake-buildings.js ??download NLSC building geometry per city, decode, convert to world coords, write compact binary
// Output format per city: [vcount u32][positions f32?3][uvs f32?2][colors u8?4]
const https = require('https'), zlib = require('zlib'), fs = require('fs'), path = require('path');
function get(url) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: 'application/octet-stream' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// world coordinate system (matches world.js: 1 unit = 1 m, WGS84 at 23.5°N)
const LON0 = 120.0, LAT0 = 25.8, KX = 102141.035, KY = 110751.056;

function decodeGeometry(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const vcount = dv.getUint32(0, true), fcount = dv.getUint32(4, true);
  const posOff = 8;
  const normOff = posOff + vcount * 3 * 4;
  const uvOff = normOff + vcount * 3 * 4;
  const colOff = uvOff + vcount * 2 * 4;
  const regOff = colOff + vcount * 4; // color is u8?4 = 4 bytes/vertex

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
    // use uv0 if it varies, otherwise fall back to uvRegion
    let u = dv.getFloat32(uvOff + v * 8, true);
    let vCoord = dv.getFloat32(uvOff + v * 8 + 4, true);
    if (u === 0.5 && vCoord === 0.5) {
      // uv0 is constant (0.5,0.5), use uvRegion instead
      const r0 = dv.getUint16(regOff + v * 8, true) / 65535;
      const r1 = dv.getUint16(regOff + v * 8 + 2, true) / 65535;
      u = r0;
      vCoord = r1;
    }
    colors[v * 4] = buf[colOff + v * 4];
    colors[v * 4 + 1] = buf[colOff + v * 4 + 1];
    colors[v * 4 + 2] = buf[colOff + v * 4 + 2];
    colors[v * 4 + 3] = buf[colOff + v * 4 + 3];
    uvs[v * 2] = u;
    uvs[v * 2 + 1] = vCoord;
  }
  return { vcount, fcount, positions, normals, uvs, colors };
}

(async () => {
  const outDir = path.join(__dirname, '..', 'buildings');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);

  // layers 0-21 are the main city layers
  for (let L = 0; L <= 21; L++) {
    const t0 = Date.now();
    // get root node to find level-1 children
    const root = JSON.parse((await get(BASE + '/layers/' + L + '/nodes/root')).toString());
    const children = root.children || [];
    if (!children.length) { console.log('layer ' + L + ': no children'); continue; }

    let allPositions = [], allUVs = [], allColors = [], totalVerts = 0;
    for (const child of children) {
      await sleep(200);
      const mbs = child.mbs; // children array already carries mbs
      // fetch geometry
      const geomBuf = await get(BASE + '/layers/' + L + '/nodes/' + child.id + '/geometries/0');
      const g = decodeGeometry(geomBuf);
      // convert local (deg offsets + height) to world coords
      for (let v = 0; v < g.vcount; v++) {
        const lon = mbs[0] + g.positions[v * 3];
        const lat = mbs[1] + g.positions[v * 3 + 1];
        const height = mbs[2] + g.positions[v * 3 + 2];
        const wx = (lon - LON0) * KX;
        const wz = (LAT0 - lat) * KY;
        const wy = height;
        allPositions.push(wx, wy, wz);
        allUVs.push(g.uvs[v * 2], g.uvs[v * 2 + 1]);
        allColors.push(g.colors[v * 4], g.colors[v * 4 + 1], g.colors[v * 4 + 2], g.colors[v * 4 + 3]);
      }
      totalVerts += g.vcount;
      await sleep(200);
    }

    // write compact binary: [vcount u32][reserved u32][positions f32?3][uvs f32?2][colors u8?4]
    const outPath = path.join(outDir, 'city_' + L + '.bin');
    const header = Buffer.alloc(8);
    header.writeUInt32LE(totalVerts, 0);
    header.writeUInt32LE(0, 4); // reserved
    const posBuf = Buffer.from(new Float32Array(allPositions).buffer);
    const uvBuf = Buffer.from(new Float32Array(allUVs).buffer);
    const colBuf = Buffer.from(allColors);
    fs.writeFileSync(outPath, Buffer.concat([header, posBuf, uvBuf, colBuf]));
    console.log('layer ' + L + ': ' + totalVerts + ' verts, ' + (posBuf.length + uvBuf.length + colBuf.length) + ' bytes, ' + (Date.now() - t0) + 'ms');
  }
  console.log('DONE');
})().catch(e => console.log('ERR', e.stack));