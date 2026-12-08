const test=require('node:test'),assert=require('node:assert/strict');const {memoryConnection}=require('../lib/memory-connection');
test('memory connection identifies configuration, authentication, scope and reachability without secrets',async()=>{
 const options={baseUrl:'http://localhost:8091',token:'synthetic'};
 assert.equal((await memoryConnection({baseUrl:'http://localhost'})).status,'not_configured');
 for(const [code,status]of [[401,'unauthorized'],[403,'unauthorized'],[404,'incompatible'],[500,'unavailable']])assert.equal((await memoryConnection({...options,fetchImpl:async()=>({status:code,ok:false})})).status,status);
 assert.equal((await memoryConnection({...options,fetchImpl:async()=>{throw Error('sensitive internal detail')}})).status,'unreachable');
 assert.equal((await memoryConnection({...options,fetchImpl:async()=>({ok:true,json:async()=>({credential:'owner'})})})).status,'wrong_scope');
 const result=await memoryConnection({...options,fetchImpl:async()=>({ok:true,json:async()=>({credential:'application',capabilities:['member-preferences']})})});assert.equal(result.status,'connected');assert.equal(JSON.stringify(result).includes('synthetic'),false);
});
