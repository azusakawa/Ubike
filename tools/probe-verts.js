const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const posOff=8;
  // dump first 30 vertices as (x,y,z)
  console.log('=== first 30 vertices ===');
  for(let v=0;v<30;v++){
    const x=dv.getFloat32(posOff+v*12,true);
    const y=dv.getFloat32(posOff+v*12+4,true);
    const z=dv.getFloat32(posOff+v*12+8,true);
    console.log('v'+v, x.toFixed(6), y.toFixed(6), z.toFixed(4));
  }
  // unique x, y, z counts
  const xs=new Set(),ys=new Set(),zs=new Set();
  for(let v=0;v<vcount;v++){
    xs.add(dv.getFloat32(posOff+v*12,true).toFixed(6));
    ys.add(dv.getFloat32(posOff+v*12+4,true).toFixed(6));
    zs.add(dv.getFloat32(posOff+v*12+8,true).toFixed(4));
  }
  console.log('unique X',xs.size,'Y',ys.size,'Z',zs.size);
})().catch(e=>console.log('ERR',e.stack));