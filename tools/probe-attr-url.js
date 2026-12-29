const https=require('https'),zlib=require('zlib');
function get(url,acc){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:acc||'*/*'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res({status:r.statusCode,ctype:r.headers['content-type'],len:b.length,head:b.slice(0,64)});});}).on('error',rej);});}
(async()=>{
  const base='https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/0';
  const paths=[
    '/attributes','/attributes/','/attributes/f_0','/attributes/f_0/0',
    '/attributes/0','/featureData','/featureData/0','/sharedResource','/SharedResource',
  ];
  for(const p of paths){
    try{
      const r=await get(base+p,'application/octet-stream');
      const hex=r.head.slice(0,32).toString('hex');
      console.log(p,'->',r.status,r.ctype||'',r.len,'bytes  head:',hex);
    }catch(e){console.log(p,'-> ERR',e.message);}
  }
})().catch(e=>console.log('ERR',e.message));