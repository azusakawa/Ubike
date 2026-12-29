const https=require('https'),zlib=require('zlib');
function get(url){return new Promise((res,rej)=>{https.get(url,{headers:{Accept:'application/json'}},r=>{const c=[];r.on('data',d=>c.push(d));r.on('end',()=>{let b=Buffer.concat(c);if(r.headers['content-encoding']==='gzip')b=zlib.gunzipSync(b);res(b);});}).on('error',rej);});}
(async()=>{
  const L=JSON.parse((await get('https://i3s.nlsc.gov.tw/building/i3s/SceneServer/layers/0')).toString());
  // node tree
  console.log('=== LAYER KEYS ===');
  console.log(Object.keys(L).join(', '));
  // nodes / children
  if(L.nodes){console.log('nodes len',L.nodes.length);
    for(let i=0;i<Math.min(3,L.nodes.length);i++){
      const n=L.nodes[i];
      console.log('node',i,'keys',Object.keys(n).join(','));
      console.log('  mbs',JSON.stringify(n.mbs));
      console.log('  children',n.children?n.children.length:0,'parentNode',n.parentNode,'level',n.level);
    }
  }
  // extent
  console.log('store.extent',JSON.stringify(L.store.extent));
  console.log('nodePages',JSON.stringify(L.nodePages));
})().catch(e=>console.log('ERR',e.message));