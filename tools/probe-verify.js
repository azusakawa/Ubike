// Verify coordinate transform: decode node 0 geometry, check building positions vs attributes
const https = require('https'), zlib = require('zlib');
function get(url) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: 'application/octet-stream' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';
const LON0 = 120.0, LAT0 = 25.8, DEG2U = 45, V_SCALE = 0.0045;

(async () => {
  // node 0 mbs
  const mbs = [121.561350, 25.084326, 1013.78998, 16880.83175];
  // get attribute f_2 (BUILDNAME) for node 0
  function decString(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const count = dv.getUint32(0, true), total = dv.getUint32(4, true);
    const counts = []; for (let i = 0; i < count; i++) counts.push(dv.getUint32(8 + i * 4, true));
    const start = 8 + count * 4; const out = []; let off = start;
    for (let i = 0; i < count; i++) { out.push(buf.slice(off, off + counts[i]).toString('utf8')); off += counts[i]; }
    return out;
  }
  const names = decString(await get(BASE + '/layers/0/nodes/0/attributes/f_2/0'));
  console.log('first 5 BUILDNAME:', names.slice(0, 5).map(n => n.replace(/\0/g, '')));

  // get geometry
  const buf = await get(BASE + '/layers/0/nodes/0/geometries/0');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const vcount = dv.getUint32(0, true), fcount = dv.getUint32(4, true);
  const posOff = 8;
  console.log('verts', vcount, 'feats', fcount);

  // compute bbox of all positions
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let v = 0; v < vcount; v++) {
    const x = dv.getFloat32(posOff + v * 12, true);
    const y = dv.getFloat32(posOff + v * 12 + 4, true);
    const z = dv.getFloat32(posOff + v * 12 + 8, true);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  console.log('local bbox X', minX.toFixed(6), maxX.toFixed(6), 'range', (maxX - minX).toFixed(6));
  console.log('local bbox Y', minY.toFixed(6), maxY.toFixed(6), 'range', (maxY - minY).toFixed(6));
  console.log('local bbox Z', minZ.toFixed(4), maxZ.toFixed(4), 'range', (maxZ - minZ).toFixed(4));

  // convert to lon/lat/height
  console.log('\nif X,Y are deg offsets from mbs center:');
  console.log('  lon range', (mbs[0] + minX).toFixed(6), (mbs[0] + maxX).toFixed(6));
  console.log('  lat range', (mbs[1] + minY).toFixed(6), (mbs[1] + maxY).toFixed(6));
  console.log('  if Z is height relative to mbs[2]:');
  console.log('  abs height range', (mbs[2] + minZ).toFixed(3), (mbs[2] + maxZ).toFixed(3), 'm');

  // compare to layer extent
  console.log('\nlayer extent: [121.462071250697,24.9626010802605,121.664474565215,25.2082983706288]');
})().catch(e => console.log('ERR', e.message));