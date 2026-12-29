const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
function decString(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const count=dv.getUint32(0,true), total=dv.getUint32(4,true);
  const counts=[];for(let i=0;i<count;i++)counts.push(dv.getUint32(8+i*4,true));
  const start=8+count*4;const out=[];let off=start;
  for(let i=0;i<count;i++){out.push(buf.slice(off,off+counts[i]).toString('utf8'));off+=counts[i];}
  return out;
}
(async()=>{
  const base='https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0';
  // get BUILDNAME (f_2) and BUILD_H (f_9) for feature 0
  const names=decString(await get(base+'/attributes/f_2/0'));
  const heights=decString(await get(base+'/attributes/f_9/0'));
  const ge=decString(await get(base+'/attributes/f_18/0'));
  const gn=decString(await get(base+'/attributes/f_19/0'));
  console.log('feature 0: name=',names[0],'height=',heights[0],'E=',ge[0],'N=',gn[0]);
  // get geometry
  const buf=await get(base+'/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const posOff=8;
  // compute z range
  let minZ=1e9,maxZ=-1e9;
  for(let v=0;v<vcount;v++){
    const z=dv.getFloat32(posOff+v*12+8,true);
    if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
  }
  console.log('geometry z range',minZ.toFixed(4),maxZ.toFixed(4),'span',(maxZ-minZ).toFixed(4));
  console.log('attribute height',heights[0]);
  // node 0 mbs
  console.log('node0 mbs[2]=1013.78998, mbs[3]=16880.83175');
})().catch(e=>console.log('ERR',e.stack));