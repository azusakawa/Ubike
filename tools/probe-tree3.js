// Traverse layer 0 tree (node JSON only, fast), report per-level node counts
const https = require('https'), zlib = require('zlib');
function get(url) { return new Promise((res, rej) => { https.get(url, { headers: { Accept: 'application/json' } }, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { let b = Buffer.concat(c); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); res(b); }); }).on('error', rej); }); }
const BASE = 'https://i3s.nlsc.gov.tw/building/i3s/SceneServer';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const t0 = Date.now();
  const levelCount = {};
  let frontierIds = ['root'];
  const seen = new Set();
  let total = 0;
  while (frontierIds.length) {
    const ids = frontierIds; frontierIds = [];
    const nodes = [];
    for (const id of ids) {
      nodes.push(JSON.parse((await get(BASE + '/layers/0/nodes/' + id)).toString()));
      await sleep(60);
    }
    for (const node of nodes) {
      if (seen.has(String(node.id))) continue;
      seen.add(String(node.id));
      total++;
      const lv = node.level;
      levelCount[lv] = (levelCount[lv] || 0) + 1;
      if (node.children) for (const c of node.children) frontierIds.push(String(c.id));
    }
    if (total > 3000) { console.log('SAFETY BREAK at', total); break; }
  }
  console.log('per-level node counts:', JSON.stringify(levelCount));
  console.log('TOTAL nodes:', total, 'in', Date.now() - t0, 'ms');
})().catch(e => console.log('ERR', e.message));