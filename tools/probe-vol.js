// Measure geometry volume: fetch node 1 + its children, report sizes
const https = require('https'), zlib = require('zlib');
function get(url, want) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: want === 'json' ? 'application/json' : 'application/octet-stream' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let totalBytes = 0, totalVerts = 0, totalFeats = 0;
  const n0 = JSON.parse((await get(BASE + '/layers/0/nodes/1', 'json')).toString());
  console.log('node 1 level=' + n0.level, 'mbs=' + JSON.stringify(n0.mbs.map(x => +x.toFixed(4))), 'children=' + (n0.children ? n0.children.length : 0));
  // fetch node 1 geometry
  const g1 = await get(BASE + '/layers/0/nodes/1/geometries/0');
  const dv = new DataView(g1.buffer, g1.byteOffset, g1.byteLength);
  const vc = dv.getUint32(0, true), fc = dv.getUint32(4, true);
  console.log('node 1 geom: ' + g1.length + ' bytes, ' + vc + ' verts, ' + fc + ' feats');
  totalBytes += g1.length; totalVerts += vc; totalFeats += fc;
  await sleep(300);
  // children of node 1
  if (n0.children && n0.children.length) {
    for (const c of n0.children.slice(0, 2)) {
      await sleep(300);
      const cn = JSON.parse((await get(BASE + '/layers/0/nodes/' + c.id, 'json')).toString());
      console.log('  child ' + c.id + ' level=' + cn.level + ' children=' + (cn.children ? cn.children.length : 0) + ' geomData=' + (cn.geometryData ? cn.geometryData.length : 0));
      if (cn.geometryData && cn.geometryData.length) {
        const href = cn.geometryData[0].href; // ./geometries/0
        const gb = await get(BASE + '/layers/0/nodes/' + c.id + '/' + href.replace('./', ''), 'bin');
        console.log('    child geom: ' + gb.length + ' bytes');
        totalBytes += gb.length;
      }
    }
  }
  console.log('TOTAL so far: ' + totalBytes + ' bytes, ' + totalVerts + ' verts, ' + totalFeats + ' feats');
})().catch(e => console.log('ERR', e.message));