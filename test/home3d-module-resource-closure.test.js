const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {handleAccountRequest}=require('../lib/account-routes');
const {allowedFile}=require('../lib/preview-bundle');
const root=path.resolve(__dirname,'..');
function closure(entry){const seen=new Set(),queue=[entry];while(queue.length){const file=queue.pop();if(seen.has(file))continue;seen.add(file);const source=fs.readFileSync(path.join(root,file),'utf8');for(const match of source.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\s+from\s*)?['"]([^'"]+)['"]/g)){const specifier=match[1];if(!specifier.startsWith('.')&&!specifier.startsWith('/'))continue;const dependency=specifier.startsWith('/')?specifier.slice(1):path.posix.normalize(path.posix.join(path.posix.dirname(file),specifier));assert.ok(!dependency.startsWith('../'),'module imports remain inside application root');if(/\.(?:mjs|js)$/.test(dependency))queue.push(dependency);}}return seen;}
async function get(pathname,admin=false){let status,headers,body;const req={method:'GET',headers:{host:'synthetic.test'},socket:{remoteAddress:'127.0.0.1'}},res={writeHead(code,value){status=code;headers=value;},end(value){body=value;},setHeader(){}};const handled=await handleAccountRequest(req,res,{accounts:{enabled:true,session:()=>admin?{id:'synthetic-resource-admin',role:'admin'}:null},security:{localOnly:true,accessToken:''},pathname,root});return {handled,status,headers,body};}
test('the complete real 3D module import closure is both publicly served and explicitly preview packaged',async()=>{
 const files=closure('home3d/app.mjs'),missingPreview=[],missingPublic=[];
 assert.ok(files.size>100);assert.ok(files.has('home3d/spatial-device-navigation.mjs'));
 for(const file of files){
  if(!allowedFile(file))missingPreview.push(file);
  const response=await get('/'+file);
  if(response.handled!==true||response.status!==200){missingPublic.push(file);continue;}
  assert.match(response.headers['Content-Type'],/javascript/);
  assert.equal(Buffer.compare(Buffer.from(response.body),fs.readFileSync(path.join(root,file))),0,'served module bytes '+file);
 }
 assert.deepEqual({missingPreview,missingPublic},{missingPreview:[],missingPublic:[]});
});

test('resource closure registration does not open arbitrary modules private paths or traversal',async()=>{for(const file of ['home3d/synthetic-unregistered-module.mjs','home3d/../config.json','home3d/runtime/synthetic.json','lib/accounts.js']){assert.equal(allowedFile(file),file==='lib/accounts.js','preview uses its own explicit backend bundle policy');const anonymous=await get('/'+file);assert.equal(anonymous.status,401);const admin=await get('/'+file,true);assert.equal(admin.status,404);}});
