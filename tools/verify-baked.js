// Verify baked city binary: read header, positions, check world-space bbox
const fs = require('fs'), path = require('path');
const LON0 = 120.0, LAT0 = 25.8, DEG2U = 45;

function readCity(L) {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'buildings', 'city_' + L + '.bin'));
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const vcount = dv.getUint32(0, true);
  const positions = new Float32Array(buf.buffer, buf.byteOffset + 8, vcount * 3);
  return { vcount, positions };
}

// world x,z -> lon,lat (inverse of baker)
function toLonLat(x, z) { return [x / DEG2U + LON0, LAT0 - z / DEG2U]; }

for (const L of [0, 3, 4, 13]) {
  const { vcount, positions } = readCity(L);
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9, maxY = -1e9;
  for (let v = 0; v < vcount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const [lonMin, latMin] = toLonLat(minX, maxZ);
  const [lonMax, latMax] = toLonLat(maxX, minZ);
  console.log('city_' + L + ': ' + vcount + ' verts');
  console.log('  world bbox x[' + minX.toFixed(1) + ',' + maxX.toFixed(1) + '] y[' + minY.toFixed(2) + ',' + maxY.toFixed(2) + '] z[' + minZ.toFixed(1) + ',' + maxZ.toFixed(1) + ']');
  console.log('  lon[' + lonMin.toFixed(4) + ',' + lonMax.toFixed(4) + '] lat[' + latMin.toFixed(4) + ',' + latMax.toFixed(4) + ']');
}