const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  console.log('vcount',vcount,'fcount',fcount);
  // PerAttributeArray: separate arrays in order position, normal, uv0, color, region
  // position: vcount*3 f32; normal: vcount*3 f32; uv0: vcount*2 f32; color: vcount*4 u8; region: vcount*4 u16
  let off=8;
  const posOff=off; off+=vcount*3*4;
  const normOff=off; off+=vcount*3*4;
  const uvOff=off; off+=vcount*2*4;
  const colOff=off; off+=vcount*4;
  const regOff=off; off+=vcount*4*2;
  const featOff=off;
  console.log('offsets pos',posOff,'norm',normOff,'uv',uvOff,'col',colOff,'reg',regOff,'feat',featOff,'end',off,'actual',buf.length);
  // print first 5 vertices as (x,y,z) from position array
  for(let v=0;v<5;v++){
    const x=dv.getFloat32(posOff+v*12,true),y=dv.getFloat32(posOff+v*12+4,true),z=dv.getFloat32(posOff+v*12+8,true);
    console.log('v',v,'pos',x.toFixed(6),y.toFixed(6),z.toFixed(4));
  }
  // print first 5 normals, check magnitude
  for(let v=0;v<5;v++){
    const x=dv.getFloat32(normOff+v*12,true),y=dv.getFloat32(normOff+v*12+4,true),z=dv.getFloat32(normOff+v*12+8,true);
    const m=Math.sqrt(x*x+y*y+z*z);
    console.log('n',v,'norm',x.toFixed(4),y.toFixed(4),z.toFixed(4),'|n|',m.toFixed(4));
  }
  // print first 5 uvs and colors
  for(let v=0;v<5;v++){
    const u=dv.getFloat32(uvOff+v*8,true),w=dv.getFloat32(uvOff+v*8+4,true);
    const r=buf[colOff+v*4],g=buf[colOff+v*4+1],b=buf[colOff+v*4+2],a=buf[colOff+v*4+3];
    console.log('v',v,'uv',u.toFixed(3),w.toFixed(3),'col',r,g,b,a);
  }
  // feature table: first 3 and last
  for(let f=0;f<3;f++){
    const lo=dv.getUint32(featOff+f*16,true),hi=dv.getUint32(featOff+f*16+4,true);
    const a=dv.getUint32(featOff+f*16+8,true),b=dv.getUint32(featOff+f*16+12,true);
    console.log('feat',f,'id',hi*4294967296+lo,'faceRange',a,b);
  }
  const lf=fcount-1;
  const lo=dv.getUint32(featOff+lf*16,true),hi=dv.getUint32(featOff+lf*16+4,true);
  const a=dv.getUint32(featOff+lf*16+8,true),b=dv.getUint32(featOff+lf*16+12,true);
  console.log('featLast','id',hi*4294967296+lo,'faceRange',a,b);
})().catch(e=>console.log('ERR',e.stack));