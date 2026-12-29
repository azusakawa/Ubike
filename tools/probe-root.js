const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/json'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const root=JSON.parse((await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/root')).toString());
  console.log('=== ROOT NODE ===');
  console.log(JSON.stringify(root,null,1).slice(0,2000));
})().catch(e=>console.log('ERR',e.message));