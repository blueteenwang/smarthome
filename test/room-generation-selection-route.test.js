const test=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {createHome3dRoutes}=require('../lib/routes/home3d');

test('actual generation route forwards an explicit empty/subset choice and preserves omission for compatibility',async()=>{
 const calls=[];
 const route=createHome3dRoutes({RoomGeneration:{apply(...args){calls.push(args);return {saved:true};}},SpatialRegistry:{allRooms:()=>[],haBindings:new Map()},HomeState:{snapshot:()=>({})},haRequest:async()=>[],getHaRealtime:()=>null})[0];
 for(const input of [{jobId:'synthetic-job',deviceIds:[]},{jobId:'synthetic-job',deviceIds:['light.synthetic']},{jobId:'synthetic-job'},{jobId:'synthetic-job',furnitureIds:[]},{jobId:'synthetic-job',deviceIds:[],furnitureIds:['furniture-1']}]){
  const req=Readable.from([Buffer.from(JSON.stringify(input))]);req.method='POST';req.account={role:'admin'};
  let status;await route.handle(req,{writeHead(value){status=value;},end(){}},new URL('http://synthetic.invalid/api/home3d/rooms/demo/generation/apply'));
  assert.equal(status,200);const args=calls.at(-1);assert.equal(args[0],'demo');assert.equal(args[1],input.jobId);
  assert.deepEqual(args[3],Object.fromEntries(['deviceIds','furnitureIds'].filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]])));
 }
 const denied=Readable.from([Buffer.from('{}')]);denied.method='POST';denied.account={role:'member'};let status;
 await route.handle(denied,{writeHead(value){status=value;},end(){}},new URL('http://synthetic.invalid/api/home3d/rooms/demo/generation/apply'));
 assert.equal(status,403);assert.equal(calls.length,5);
});
