const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const featOff=8+vcount*44;
  // dump first 10 features as raw u32
  console.log('=== feature table (first 10) ===');
  for(let f=0;f<10;f++){
    const o=featOff+f*16;
    const a=dv.getUint32(o,true),b=dv.getUint32(o+4,true),c=dv.getUint32(o+8,true),d=dv.getUint32(o+12,true);
    console.log('f'+f, 'u32:',a,b,c,d);
  }
  // dump last 3 features
  console.log('=== feature table (last 3) ===');
  for(let f=fcount-3;f<fcount;f++){
    const o=featOff+f*16;
    const a=dv.getUint32(o,true),b=dv.getUint32(o+4,true),c=dv.getUint32(o+8,true),d=dv.getUint32(o+12,true);
    console.log('f'+f, 'u32:',a,b,c,d);
  }
  // check if faceRange values are vertex indices
  const posOff=8;
  // for feature 0, faceRange [217304, 0] - check what vertices are at those indices
  // but 217304 > 9600, so it's not a vertex index
  console.log('vcount',vcount,'fcount',fcount);
  console.log('faceRange[0] max', 217304, 'vcount', vcount);
})().catch(e=>console.log('ERR',e.stack));