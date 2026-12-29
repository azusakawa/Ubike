// Probe NLSC I3S geometry binary layout. Prints structured stats only.
const https = require('https');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>res(Buffer.concat(c)));}).on('error',rej);});}

(async()=>{
  const base='https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0';
  const g=await get(base+'/geometries/0');
  console.log('geom bytes',g.length);
  // Header: assume [u32 vertexCount][u32 featureCount]
  const dv=new DataView(g.buffer,g.byteOffset,g.byteLength);
  const vcount=dv.getUint32(0,true), fcount=dv.getUint32(4,true);
  console.log('vcount',vcount,'fcount',fcount);
  // candidate per-vertex stride
  const perV=44; // pos3f32+norm3f32+uv2f32+col4u8+region4u16 = 12+12+8+4+8=44
  const vStart=8;
  // Walk first few vertices printing x,y,z as f32 at various offsets to detect stride
  for(let i=0;i<3;i++){
    const o=vStart+i*perV;
    const x=dv.getFloat32(o,true),y=dv.getFloat32(o+4,true),z=dv.getFloat32(o+8,true);
    console.log('v',i,'xyz',x.toFixed(3),y.toFixed(3),z.toFixed(3));
  }
  // Try to locate the feature table. After vertex block: vStart+vcount*perV
  const fStart=vStart+vcount*perV;
  console.log('fStart',fStart,'remaining',g.length-fStart,'fcount*16',fcount*16);
  // Dump first 64 bytes of the feature section as two u32 + two f32 interpretations
  for(let i=0;i<4;i++){
    const o=fStart+i*16;
    const a=dv.getUint32(o,true),b=dv.getUint32(o+4,true),c=dv.getUint32(o+8,true),d=dv.getUint32(o+12,true);
    console.log('f',i,'u32x4',a,b,c,d);
  }
})().catch(e=>console.log('ERR',e.message));