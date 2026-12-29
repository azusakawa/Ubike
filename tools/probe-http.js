const https=require('https'),zlib=require('zlib');
function raw(url,accept){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:accept}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>res({status:r.statusCode,headers:r.headers,body:Buffer.concat(c)}));}).on('error',rej);});}
(async()=>{
  for(const [path,acc] of [
    ['/layers/0','application/json'],
    ['/layers/0','*/*'],
    ['/layers/0/nodes/0','application/json'],
    ['/layers/0/nodes/0/geometries/0','application/octet-stream'],
    ['/layers/0/nodes/0/attributeDefinitions','application/json'],
  ]){
    const r=await raw('https://i3s.nlsc.gov.tw/building/i3s/SceneServer'+path,acc);
    const b=r.body;
    let head=b.slice(0,16).toString('hex');
    let dec=b;
    if(r.headers['content-encoding']==='gzip'){dec=zlib.gunzipSync(b);}
    let txt=dec.slice(0,200).toString('utf8').replace(/\s+/g,' ');
    console.log('---',path,'acc='+acc);
    console.log('  status',r.status,'ctype',r.headers['content-type'],'cenc',r.headers['content-encoding'],'len',b.length);
    console.log('  head',head);
    console.log('  preview',txt.slice(0,180));
  }
})().catch(e=>console.log('ERR',e.message));