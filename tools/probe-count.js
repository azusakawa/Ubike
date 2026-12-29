// Walk layer 0 node tree, count nodes and levels
const https = require('https'), zlib = require('zlib');
function get(url) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: 'application/json' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';

(async () => {
  let n = 0, maxLevel = 0, geomCount = 0;
  const queue = ['root'];
  const seen = new Set();
  while (queue.length) {
    const id = queue.shift();
    const path = id === 'root' ? 'layers/0/nodes/root' : 'layers/0/nodes/' + id;
    if (seen.has(path)) continue;
    seen.add(path);
    const node = JSON.parse((await get(BASE + '/' + path)).toString());
    n++;
    if (node.level > maxLevel) maxLevel = node.level;
    if (node.geometryData) geomCount += node.geometryData.length;
    if (node.children) for (const c of node.children) if (c.id !== undefined) queue.push(String(c.id));
  }
  console.log('layer 0: nodes=' + n, 'maxLevel=' + maxLevel, 'geometryData refs=' + geomCount);
})().catch(e => console.log('ERR', e.message));