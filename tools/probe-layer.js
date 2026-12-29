const https=require('https'),zlib=require('zlib');
function get(url,acc){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:acc||'*/*'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res({status:r.statusCode,ctype:r.headers['content-type'],body:b});});}).on('error',rej);});}
(async()=>{
  const L=JSON.parse((await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0')).body);
  console.log('=== LAYER 0 ===');
  console.log(JSON.stringify(L,null,1));
})().catch(e=>console.log('ERR',e.message));