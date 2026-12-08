const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {handleAccountRequest}=require('../lib/account-routes');
test('reachable 3D browser modules are explicitly served with JavaScript MIME before authentication',async()=>{
 const root=path.resolve('.'),pending=['home3d/entry.mjs','home3d/app.mjs'],seen=new Set();
 while(pending.length){
  const file=pending.pop();if(seen.has(file))continue;seen.add(file);
  const source=fs.readFileSync(path.join(root,file),'utf8');
  let status,headers,body;
  const handled=await handleAccountRequest({method:'GET',headers:{host:'localhost'}},{writeHead(s,h){status=s;headers=h},end(v){body=v}},
   {accounts:{enabled:true,session:()=>null},security:{localOnly:true},pathname:'/'+file,root});
  assert.equal(handled,true,file);assert.equal(status,200,file);assert.match(headers['Content-Type'],/javascript/,file);
  assert.equal(String(body),source,file);
  for(const match of source.matchAll(/(?:from\s*|import\s*\()\s*["']([^"']+)["']/g)){
   const spec=match[1];if(!spec.startsWith('.'))continue;
   const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),spec));
   if(target.startsWith('home3d/')&&target.endsWith('.mjs'))pending.push(target);
  }
 }
 assert.ok(seen.has('home3d/light-editor.mjs'));assert.ok(seen.size>20);
 let status;const result=await handleAccountRequest({method:'GET',headers:{host:'localhost'}},{writeHead(s){status=s},end(){}},
  {accounts:{enabled:true,session:()=>null},security:{localOnly:true},pathname:'/config.json',root});
 assert.equal(result,true);assert.equal(status,401,'source serving must not expose private configuration');
});
