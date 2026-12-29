// Count total nodes and estimate geometry size for a layer by walking the node tree
const https = require('https'), zlib = require('zlib');
function get(url) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: 'application/json' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }

const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';

// BFS the node tree, collect all node URLs
async function walk(layerId) {
  let total = 0, visited = 0;
  const queue = [`layers/${layerId}/nodes/root`];
  const seen = new Set();
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    const node = JSON.parse((await get(`${BASE}/${path}`)).toString());
    visited++;
    if (node.geometryData) total += node.geometryData.length; // count geometry resources
    if (node.children) for (const c of node.children) {
      // children have id; URL is nodes/{id}
      if (c.id !== undefined) queue.push(`layers/${layerId}/nodes/${c.id}`);
    }
  }
  return { visited, total };
}

(async () => {
  // just count nodes, don't download geometry
  let totalNodes = 0;
  for (let L = 0; L <= 21; L++) {
    let n = 0;
    const queue = [`layers/${L}/nodes/root`];
    const seen = new Set();
    while (queue.length) {
      const path = queue.shift();
      if (seen.has(path)) continue; seen.add(path);
      const node = JSON.parse((await get(`${BASE}/${path}`)).toString());
      n++;
      if (node.children) for (const c of node.children) if (c.id !== undefined) queue.push(`layers/${L}/nodes/${c.id}`);
    }
    totalNodes += n;
    console.log(`layer ${L}: ${n} nodes`);
  }
  console.log('TOTAL nodes:', totalNodes);
})().catch(e => console.log('ERR', e.message));