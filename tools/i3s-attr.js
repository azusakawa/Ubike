const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
// String attr: [count u32][totalByteCount u32][count × u32 byteCounts][UTF-8 data]
function decString(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const count=dv.getUint32(0,true), total=dv.getUint32(4,true);
  const counts=[];for(let i=0;i<count;i++)counts.push(dv.getUint32(8+i*4,true));
  const start=8+count*4;
  const out=[];let off=start;
  for(let i=0;i<count;i++){out.push(buf.slice(off,off+counts[i]).toString('utf8'));off+=counts[i];}
  return {count,total,vals:out,consumed:off,remain:buf.length-off};
}
// Oid32: [count u32][count × u32]
function decOid(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const count=dv.getUint32(0,true);
  const out=[];for(let i=0;i<count;i++)out.push(dv.getUint32(4+i*4,true));
  return {count,vals:out};
}
(async()=>{
  const base='https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/attributes';
  const f0=decOid(await get(base+'/f_0/0'));
  const f2=decString(await get(base+'/f_2/0'));
  const f9=decString(await get(base+'/f_9/0'));
  const f18=decString(await get(base+'/f_18/0'));
  const f19=decString(await get(base+'/f_19/0'));
  console.log('OBJECTID count',f0.count,'first5',f0.vals.slice(0,5));
  console.log('BUILDNAME count',f2.count,'first5',f2.vals.slice(0,5),'remain',f2.remain);
  console.log('BUILD_H count',f9.count,'first5',f9.vals.slice(0,5));
  console.log('CENT_E_97 first5',f18.vals.slice(0,5));
  console.log('CENT_N_97 first5',f19.vals.slice(0,5));
})().catch(e=>console.log('ERR',e.stack));