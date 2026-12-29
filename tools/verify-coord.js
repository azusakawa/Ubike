// Verify coordinate conversion
const LON0 = 120.0, LAT0 = 25.8, DEG2U = 45;
const wx = lon => (lon - LON0) * DEG2U;
const wz = lat => (LAT0 - lat) * DEG2U;
const V_SCALE = 0.0045;

// node 0 mbs
const mbs = [121.561350, 25.084326, 1013.78998, 16880.83175];

// first few vertices from the geometry
const verts = [
  [-0.018692, -0.059550, -1002.1070],
  [-0.019080, -0.059652, -923.6616],
  [-0.019532, -0.059775, -999.3445],
];

console.log('=== coordinate conversion ===');
for (const [x, y, z] of verts) {
  const lon = mbs[0] + x;
  const lat = mbs[1] + y;
  const wxVal = wx(lon);
  const wzVal = wz(lat);
  const wyVal = z * V_SCALE;
  console.log(`local (${x}, ${y}, ${z}) -> lon/lat (${lon.toFixed(6)}, ${lat.toFixed(6)}) -> world (${wxVal.toFixed(3)}, ${wyVal.toFixed(3)}, ${wzVal.toFixed(3)})`);
}

// check: what if Z is relative to mbs[2]?
console.log('\n=== if Z is relative to mbs[2] ===');
for (const [x, y, z] of verts) {
  const absHeight = mbs[2] + z;
  console.log(`local z=${z} + mbs[2]=${mbs[2]} -> abs height=${absHeight.toFixed(3)}m`);
}