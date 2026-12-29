// NLSC I3S MeshPyramid geometry decoder (Node)
const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}

function decodeGeometry(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const posOff=8;
  // PerAttributeArray: separate arrays in order position, normal, uv0, color, region
  const normOff=posOff+vcount*3*4;
  const uvOff=normOff+vcount*3*4;
  const colOff=uvOff+vcount*2*4;
  const regOff=colOff+vcount*4;
  const featOff=regOff+vcount*4*2;
  
  const positions=new Float32Array(vcount*3);
  const normals=new Float32Array(vcount*3);
  const uvs=new Float32Array(vcount*2);
  const colors=new Uint8Array(vcount*4);
  const region=new Uint16Array(vcount*4);
  
  for(let v=0;v<vcount;v++){
    positions[v*3]=dv.getFloat32(posOff+v*12,true);
    positions[v*3+1]=dv.getFloat32(posOff+v*12+4,true);
    positions[v*3+2]=dv.getFloat32(posOff+v*12+8,true);
    normals[v*3]=dv.getFloat32(normOff+v*12,true);
    normals[v*3+1]=dv.getFloat32(normOff+v*12+4,true);
    normals[v*3+2]=dv.getFloat32(normOff+v*12+8,true);
    uvs[v*2]=dv.getFloat32(uvOff+v*8,true);
    uvs[v*2+1]=dv.getFloat32(uvOff+v*8+4,true);
    colors[v*4]=buf[colOff+v*4];
    colors[v*4+1]=buf[colOff+v*4+1];
    colors[v*4+2]=buf[colOff+v*4+2];
    colors[v*4+3]=buf[colOff+v*4+3];
    region[v*4]=dv.getUint16(regOff+v*8,true);
    region[v*4+1]=dv.getUint16(regOff+v*8+2,true);
    region[v*4+2]=dv.getUint16(regOff+v*8+4,true);
    region[v*4+3]=dv.getUint16(regOff+v*8+6,true);
  }
  
  const features=[];
  for(let f=0;f<fcount;f++){
    const o=featOff+f*16;
    // feature table: [u32, 0, u32, 0] pattern - actually [faceStart, faceCount, ?, ?]
    // but the values don't make sense as face indices
    // Let me just read the 4 u32s
    const a=dv.getUint32(o,true),b=dv.getUint32(o+4,true),c=dv.getUint32(o+8,true),d=dv.getUint32(o+12,true);
    features.push({a,b,c,d});
  }
  
  return {vcount,fcount,positions,normals,uvs,colors,region,features};
}

(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const g=decodeGeometry(buf);
  console.log('verts',g.vcount,'feats',g.fcount);
  // compute bbox
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9,minZ=1e9,maxZ=-1e9;
  for(let v=0;v<g.vcount;v++){
    const x=g.positions[v*3],y=g.positions[v*3+1],z=g.positions[v*3+2];
    if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
  }
  console.log('bbox X',minX.toFixed(6),maxX.toFixed(6));
  console.log('bbox Y',minY.toFixed(6),maxY.toFixed(6));
  console.log('bbox Z',minZ.toFixed(4),maxZ.toFixed(4));
  // check unique values
  const xs=new Set(),ys=new Set(),zs=new Set();
  for(let v=0;v<g.vcount;v++){
    xs.add(g.positions[v*3].toFixed(6));
    ys.add(g.positions[v*3+1].toFixed(6));
    zs.add(g.positions[v*3+2].toFixed(4));
  }
  console.log('unique X',xs.size,'Y',ys.size,'Z',zs.size);
})().catch(e=>console.log('ERR',e.stack));