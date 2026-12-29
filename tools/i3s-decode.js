// I3S MeshPyramid decoder (Node). Usage: node i3s-decode.js <layerId> <nodeId>
const https=require('https'),zlib=require('zlib');
function get(url,acc){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:acc||'*/*'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}

// geometry binary -> {positions:Float32Array(3n), normals, colors:Uint8Array(4n), uvs, region, features:[{id,faceRange:[a,b]}]}
function decodeGeometry(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vertexCount=dv.getUint32(0,true), featureCount=dv.getUint32(4,true);
  const vStart=8, vStride=44, fStart=vStart+vertexCount*vStride, fStride=16;
  const positions=new Float32Array(vertexCount*3);
  const normals=new Float32Array(vertexCount*3);
  const colors=new Uint8Array(vertexCount*4);
  const uvs=new Float32Array(vertexCount*2);
  const region=new Uint16Array(vertexCount*4);
  for(let v=0;v<vertexCount;v++){
    const o=vStart+v*vStride;
    positions[v*3]=dv.getFloat32(o,true);positions[v*3+1]=dv.getFloat32(o+4,true);positions[v*3+2]=dv.getFloat32(o+8,true);
    normals[v*3]=dv.getFloat32(o+12,true);normals[v*3+1]=dv.getFloat32(o+16,true);normals[v*3+2]=dv.getFloat32(o+20,true);
    uvs[v*2]=dv.getFloat32(o+24,true);uvs[v*2+1]=dv.getFloat32(o+28,true);
    colors[v*4]=buf[o+32];colors[v*4+1]=buf[o+33];colors[v*4+2]=buf[o+34];colors[v*4+3]=buf[o+35];
    region[v*4]=dv.getUint16(o+36,true);region[v*4+1]=dv.getUint16(o+38,true);region[v*4+2]=dv.getUint16(o+40,true);region[v*4+3]=dv.getUint16(o+42,true);
  }
  const features=[];
  for(let f=0;f<featureCount;f++){
    const o=fStart+f*fStride;
    // featureId is UInt64 -> read as two u32 (lo, hi); faceRange two u32
    const lo=dv.getUint32(o,true), hi=dv.getUint32(o+4,true);
    const a=dv.getUint32(o+8,true), b=dv.getUint32(o+12,true);
    features.push({id:hi*4294967296+lo, faceRange:[a,b]});
  }
  return {vertexCount,featureCount,positions,normals,colors,uvs,region,features};
}

(async()=>{
  const [lid,nid]=process.argv.slice(2).map(Number);
  const buf=await get(`https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/${lid}/nodes/${nid}/geometries/${nid}`,'application/octet-stream');
  const g=decodeGeometry(buf);
  console.log('verts',g.vertexCount,'feats',g.featureCount,'bytes',buf.length);
  // bounding box of positions
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9,minZ=1e9,maxZ=-1e9;
  for(let i=0;i<g.vertexCount;i++){
    const x=g.positions[i*3],y=g.positions[i*3+1],z=g.positions[i*3+2];
    if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
  }
  console.log('X',minX.toFixed(5),maxX.toFixed(5));
  console.log('Y',minY.toFixed(5),maxY.toFixed(5));
  console.log('Z',minZ.toFixed(3),maxZ.toFixed(3));
  // first 3 features
  console.log('feat0',JSON.stringify(g.features[0]));
  console.log('feat1',JSON.stringify(g.features[1]));
  console.log('featLast',JSON.stringify(g.features[g.featureCount-1]));
  // unique color count
  const cs=new Set();for(let i=0;i<g.vertexCount;i++)cs.add(g.colors[i*4]+','+g.colors[i*4+1]+','+g.colors[i*4+2]);
  console.log('unique colors',cs.size,'sample',[...cs].slice(0,3));
})().catch(e=>console.log('ERR',e.stack));