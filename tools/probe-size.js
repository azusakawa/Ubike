// Parallel BFS node-tree counter for a layer
const https = require('https'), zlib = require('zlib');
function get(url) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: 'application/json' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';

async function fetchNode(layerId, id) {
  const path = id === 'root' ? 'layers/' + layerId + '/nodes/root' : 'layers/' + layerId + '/nodes/' + id;
  return JSON.parse((await get(BASE + '/' + path)).toString());
}

(async () => {
  const t = Date.now();
  let nodeCount = 0, maxLevel = 0, geomRes = 0;
  let frontierIds = ['root'];
  const seen = new Set();
  while (frontierIds.length) {
    const ids = frontierIds; frontierIds = [];
    const nodes = await Promise.all(ids.map(id => fetchNode(0, id)));
    for (const node of nodes) {
      if (seen.has(node.id)) continue;
      seen.add(String(node.id));
      nodeCount++;
      if (node.level > maxLevel) maxLevel = node.level;
      if (node.geometryData) geomRes += node.geometryData.length;
      if (node.children) for (const c of node.children) frontierIds.push(String(c.id));
    }
    if (nodeCount > 8000) { console.log('SAFETY BREAK'); break; }
  }
  console.log('layer 0: nodes=' + nodeCount, 'maxLevel=' + maxLevel, 'geomData refs=' + geomRes, 'in', Date.now() - t, 'ms');
})().catch(e => console.log('ERR', e.message));