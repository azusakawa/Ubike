// Verify coordinate system by checking a known building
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
  // get CENT_E_97, CENT_N_97 for feature 0
  const ge=decString(await get(base+'/attributes/f_18/0'));
  const gn=decString(await get(base+'/attributes/f_19/0'));
  console.log('feature 0: E=',ge[0],'N=',gn[0]);
  // get geometry
  const buf=await get(base+'/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const posOff=8;
  // compute centroid of first feature
  // but I don't know which vertices belong to feature 0
  // let me just compute the bbox of all vertices
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
  for(let v=0;v<vcount;v++){
    const x=dv.getFloat32(posOff+v*12,true);
    const y=dv.getFloat32(posOff+v*12+4,true);
    if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;
  }
  console.log('geometry bbox X',minX.toFixed(6),maxX.toFixed(6));
  console.log('geometry bbox Y',minY.toFixed(6),maxY.toFixed(6));
  // node 0 mbs
  console.log('node0 mbs[0]=121.561350, mbs[1]=25.084326');
  // if X, Y are degree offsets, then:
  // actual_lon = 121.561350 + X
  // actual_lat = 25.084326 + Y
  console.log('if X,Y are deg offsets:');
  console.log('  lon range', (121.561350+minX).toFixed(6), (121.561350+maxX).toFixed(6));
  console.log('  lat range', (25.084326+minY).toFixed(6), (25.084326+maxY).toFixed(6));
})().catch(e=>console.log('ERR',e.stack));