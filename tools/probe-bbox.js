const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/octet-stream'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  const posOff=8;
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9,minZ=1e9,maxZ=-1e9;
  for(let v=0;v<vcount;v++){
    const x=dv.getFloat32(posOff+v*12,true),y=dv.getFloat32(posOff+v*12+4,true),z=dv.getFloat32(posOff+v*12+8,true);
    if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
  }
  console.log('POS bbox (raw values):');
  console.log('  X',minX.toFixed(6),maxX.toFixed(6),'range',(maxX-minX).toFixed(6));
  console.log('  Y',minY.toFixed(6),maxY.toFixed(6),'range',(maxY-minY).toFixed(6));
  console.log('  Z',minZ.toFixed(4),maxZ.toFixed(4),'range',(maxZ-minZ).toFixed(4));
  // node 0 mbs
  console.log('node0 mbs = [121.561350, 25.084326, 1013.78998, 16880.83175]');
  // If X,Y are degree offsets: convert to km
  console.log('If X,Y deg offsets: X range',((maxX-minX)*111).toFixed(2),'km,',((maxY-minY)*111).toFixed(2),'km');
  // unique X,Y,Z counts
  const xs=new Set(),ys=new Set(),zs=new Set();
  for(let v=0;v<vcount;v++){
    xs.add(dv.getFloat32(posOff+v*12,true).toFixed(6));
    ys.add(dv.getFloat32(posOff+v*12+4,true).toFixed(6));
    zs.add(dv.getFloat32(posOff+v*12+8,true).toFixed(4));
  }
  console.log('unique X',xs.size,'Y',ys.size,'Z',zs.size);
})().catch(e=>console.log('ERR',e.stack));