const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const featOff=8+vcount*44;
  // dump raw bytes of first 3 features
  console.log('=== raw bytes of feature table ===');
  for(let f=0;f<3;f++){
    const o=featOff+f*16;
    let hex='';
    for(let i=0;i<16;i++)hex+=buf[o+i].toString(16).padStart(2,'0')+' ';
    console.log('f'+f, hex.trim());
  }
  // interpret as [id u64][faceRange u32×2]
  console.log('=== as [id u64][faceRange u32×2] ===');
  for(let f=0;f<3;f++){
    const o=featOff+f*16;
    const lo=dv.getUint32(o,true),hi=dv.getUint32(o+4,true);
    const a=dv.getUint32(o+8,true),b=dv.getUint32(o+12,true);
    console.log('f'+f,'id',hi*4294967296+lo,'faceRange',a,b);
  }
  // check: are the u32 values decreasing? (like vertex indices)
  console.log('=== pattern check ===');
  const vals=[];
  for(let f=0;f<Math.min(20,fcount);f++){
    const o=featOff+f*16;
    vals.push([dv.getUint32(o,true),dv.getUint32(o+4,true),dv.getUint32(o+8,true),dv.getUint32(o+12,true)]);
  }
  console.log('first 20 features u32:',JSON.stringify(vals));
})().catch(e=>console.log('ERR',e.stack));