// Explore the node tree structure
const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/json'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const root=JSON.parse((await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/root')).toString());
  console.log('root id:',root.id,'level:',root.level);
  console.log('root children:',root.children?root.children.length:0);
  if(root.children){
    for(const c of root.children.slice(0,5)){
      console.log('  child:',c.id,'mbs:',JSON.stringify(c.mbs));
    }
  }
  // check node 1
  const n1=JSON.parse((await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0/nodes/1')).toString());
  console.log('\nnode 1 id:',n1.id,'level:',n1.level);
  console.log('node 1 mbs:',JSON.stringify(n1.mbs));
  console.log('node 1 children:',n1.children?n1.children.length:0);
  console.log('node 1 geometryData:',JSON.stringify(n1.geometryData));
  console.log('node 1 featureData:',JSON.stringify(n1.featureData));
})().catch(e=>console.log('ERR',e.message));