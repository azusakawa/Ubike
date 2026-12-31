// bake-urban.js — OSM place nodes across Taiwan → mapdata/urban.json
// Output: { source, note, radii: {kind: m}, places: [lon, lat, r, ...] } (world.js turns urban discs into concrete-grey terrain tint)
// Usage: node tools/bake-urban.js [--cache <dir>]
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'mapdata', 'urban.json');
const UA = 'ubike-taiwan-map/1.0 (https://github.com/azusakawa/Ubike)';
const QUERY = '[out:json][timeout:120];node["place"~"^(city|town|village|suburb|quarter|neighbourhood)$"](20.6,119.5,25.8,122.4);out;';
const RADII = { city: 4500, town: 1800, suburb: 1100, quarter: 800, neighbourhood: 650, village: 450 };
const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round6 = n => Math.round(n * 1e6) / 1e6;

async function fetchOverpass(ql) {
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, 'Accept': '*/*' },
        body: 'data=' + encodeURIComponent(ql),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()).slice(0, 100));
      return await res.json();
    } catch (e) { lastErr = e; console.log('  ' + url + ' failed: ' + e.message); await sleep(2000); }
  }
  throw lastErr;
}

(async () => {
  const ci = process.argv.indexOf('--cache');
  const cacheDir = ci >= 0 ? process.argv[ci + 1] : null;
  let raw;
  const cacheFile = cacheDir ? path.join(cacheDir, 'urban_places.json') : null;
  if (cacheFile && fs.existsSync(cacheFile)) raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8').replace(/^\uFEFF/, ''));
  else {
    console.log('fetching place nodes from Overpass ...');
    raw = await fetchOverpass(QUERY);
    if (cacheFile) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(raw)); }
  }
  const places = [];
  const count = {};
  for (const e of raw.elements || []) {
    if (e.type !== 'node') continue;
    const t = e.tags || {}, r = RADII[t.place];
    if (!r) continue;
    places.push(round6(e.lon), round6(e.lat), r);
    count[t.place] = (count[t.place] || 0) + 1;
  }
  const out = {
    source: 'OpenStreetMap contributors', license: 'ODbL 1.0',
    note: 'place discs [lon,lat,radius_m,...]; kinds=' + Object.keys(RADII).join('|'),
    generated: new Date().toISOString().slice(0, 10),
    radii: RADII, places,
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log('urban: places', places.length / 3, JSON.stringify(count), 'size', (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
})().catch(e => { console.error('ERR', e.stack); process.exit(1); });
