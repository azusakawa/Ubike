const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const posOff=8;
  // The feature table has [u32, 0, u32, 0] pattern. Let me check if the u32 values are vertex indices.
  // For f0: [217406, 0, 217304, 0]
  // But 217406 > 9600, so it's not a vertex index.
  // Maybe the feature table is [objectId u32][? u32][objectId u32][? u32]?
  // Let me check the last few features
  const featOff=8+vcount*44;
  console.log('=== last 5 features ===');
  for(let f=fcount-5;f<fcount;f++){
    const o=featOff+f*16;
    const a=dv.getUint32(o,true),b=dv.getUint32(o+4,true),c=dv.getUint32(o+8,true),d=dv.getUint32(o+12,true);
    console.log('f'+f, a, b, c, d);
  }
  // check: are the u32 values related to vertex indices?
  // vcount=9600, fcount=3000. If each feature has ~3 vertices, then 3000*3=9000, close to 9600.
  // Maybe the feature table is [vertexStart u32][vertexCount u32][? u32][? u32]?
  // For f0: [217406, 0, 217304, 0] - but 217406 > 9600, so not a vertex index.
  console.log('vcount',vcount,'fcount',fcount,'vcount/fcount',vcount/fcount);
})().catch(e=>console.log('ERR',e.stack));