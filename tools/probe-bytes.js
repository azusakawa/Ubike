const https=require('https'),zlib=require('zlib');
function get(url,acc){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:acc||'*/*'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const buf=await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0/geometries/0','application/octet-stream');
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const vcount=dv.getUint32(0,true),fcount=dv.getUint32(4,true);
  console.log('header vcount',vcount,'fcount',fcount,'total',buf.length);
  // hex dump first 96 bytes after header
  let hex='';for(let i=8;i<72;i++)hex+=buf[i].toString(16).padStart(2,'0')+' ';
  console.log('bytes[8..72] hex:',hex.trim());
  // interpret first 44-byte block as f32 at each 4-byte slot
  console.log('f32 at offsets 8..52 (step4):');
  for(let o=8;o<52;o+=4){console.log('  +'+(o-8),dv.getFloat32(o,true).toExponential(4));}
  // try u32 interpretations
  console.log('u32 at offsets 8..52 (step4):');
  for(let o=8;o<52;o+=4){console.log('  +'+(o-8),dv.getUint32(o,true));}
  // try u16
  console.log('u16 at offsets 8..52 (step2):');
  for(let o=8;o<52;o+=2){console.log('  +'+(o-8),dv.getUint16(o,true));}
})().catch(e=>console.log('ERR',e.message));