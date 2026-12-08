const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Layout = require('../home-layout-model');
const { createHomePlanUnderstanding } = require('../lib/services/home-plan-understanding');
const { createPlanLocalCandidates } = require('../lib/adapters/plan-local-candidates');
const { encodeReviewPng, decodeReviewPng } = require('../lib/adapters/plan-review-png');

const plan = { imageId: '00000000-0000-0000-0000-000000000000', x: 3, z: -2, width: 20, depth: 17, rotation: 37, opacity: .7 };
const polygon = [[300.23,250.44],[650.37,250.44],[650.37,700.19],[300.23,700.19]];
const room = (name='Synthetic room', points=polygon) => ({ name, kind:'living', polygon:points, confidence:.8 });
const response = value => new Response(JSON.stringify({ usage:{prompt_tokens:100,completion_tokens:50}, choices:[{message:{content:JSON.stringify(value)}}] }), {status:200});
const initial = {rooms:[room()], uncertainties:[]};
function fixture(t, provider, dimensions={width:997,height:613}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-detail-review-'));
  t.after(() => fs.rmSync(dataDir,{recursive:true,force:true}));
  const width=400,height=300,rgba=Buffer.alloc(width*height*4,255);
  const wall=(x0,y0,x1,y1)=>{for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)rgba.set([20,20,20,255],(y*width+x)*4);};
  for(const [x0,x1] of [[30,190],[210,370]]){wall(x0,30,x1,38);wall(x0,262,x1,270);wall(x0,30,x0+8,270);wall(x1-8,30,x1,270);}
  const bytes=encodeReviewPng({width,height,rgba});
  const layout = {...Layout.empty(),revision:7,plan}, before = structuredClone(layout);
  const calls=[], usage=[]; let authorized=true;
  const service = createHomePlanUnderstanding({
    config:{ai:{model:'synthetic-vision',baseUrl:'https://synthetic.invalid/chat',apiKey:'synthetic-key'},homeAssistant:{token:'never-send-ha-secret'}},
    store:{get:()=>structuredClone(layout),image:()=>bytes}, dataDir,
    TokenUsage:{recordFromResponse:(...args)=>usage.push(args)},
    request:async (_url,options) => {const body=JSON.parse(options.body);calls.push(body);return provider(calls.length,{body,options,layout});},
  });
  return {service,calls,usage,bytes,layout,before,dataDir,revoke:()=>{authorized=false;},input:{plan,revision:7,consent:true,assertAuthorized:()=>{if(!authorized)throw Object.assign(Error('revoked'),{status:403});}}};
}
function originalPolygon(candidate) {
  return candidate.points.map(point=>{
    const local=Layout.worldToLocal(plan,Layout.localToWorld(candidate,point));
    return [(local.x/plan.width+.5)*1000,(local.z/plan.depth+.5)*1000];
  });
}
function closePolygon(actual,expected,tolerance=1e-6) {
  assert.equal(actual.length,expected.length);
  actual.forEach((p,i)=>p.forEach((n,j)=>assert.ok(Math.abs(n-expected[i][j])<tolerance,`${n} != ${expected[i][j]}`)));
}


const selection=(id='1',name='Synthetic room')=>({rooms:[{candidateId:id,name,kind:'living'}],uncertainties:[]});
test('numbered-wall service labels local evidence rather than model geometry, two private passes preserve layout',async t=>{
 const f=fixture(t,()=>response(selection())),before=JSON.stringify(f.layout),evidence=await createPlanLocalCandidates(f.bytes);
 assert.equal(evidence.candidates.length,2);const p=await f.service.analyze(f.input);
 assert.deepEqual(p.verification,{status:'completed',passes:2,method:'numbered-wall-evidence'});assert.equal(p.rooms.length,1);
 closePolygon(originalPolygon(p.rooms[0]),evidence.candidates[0].polygon,.1);assert.equal(JSON.stringify(f.layout),before);
 assert.equal(f.calls.length,2);assert.deepEqual(f.usage.map(x=>x[1]),['floorplan_understanding','floorplan_verification']);
 const sent=JSON.stringify(f.calls);for(const secret of ['synthetic-ha-private','synthetic-household-context','synthetic-private-key'])assert.equal(sent.includes(secret),false);
 for(const call of f.calls){const content=call.messages[0].content;assert.equal(content.length,3);assert.match(content[0].text,/candidateId/);assert.match(content[0].text,/有效候选编号只有：1,2/);assert.match(content[0].text,/每格顶部大号数字/);for(const image of content.slice(1)){assert.ok(decodeReviewPng(Buffer.from(image.image_url.url.split(',')[1],'base64')));}const sheet=decodeReviewPng(Buffer.from(content[1].image_url.url.split(',')[1],'base64'));assert.equal(sheet.width,1024);assert.equal(sheet.height,512);}
 assert.equal(JSON.stringify(f.calls).includes('synthetic-ha-private'),false);assert.equal(JSON.stringify(f.calls).includes('synthetic-private-key'),false);
});
test('independent second pass can restore an omitted numbered room without guessing or changing its walls',async t=>{
 const f=fixture(t,n=>response(n===1?selection():{rooms:[...selection().rooms,...selection('2','Recovered room').rooms]}));
 const evidence=await createPlanLocalCandidates(f.bytes),p=await f.service.analyze(f.input);assert.equal(p.rooms.length,2);
 closePolygon(originalPolygon(p.rooms[1]),evidence.candidates[1].polygon,.1);assert.deepEqual(f.layout,f.before);
});
for(const kind of ['polygon','duplicate','unknown','merge'])test('unsafe '+kind+' candidate review is rejected and cannot change local geometry',async t=>{
 const unsafe=selection();if(kind==='polygon')unsafe.rooms[0].polygon=[[0,0],[900,0],[900,900],[0,900]];
 if(kind==='duplicate')unsafe.rooms.push({...unsafe.rooms[0]});if(kind==='unknown')unsafe.rooms[0].candidateId='999';if(kind==='merge')unsafe.rooms[0].candidateIds=['1','2'];
 const f=fixture(t,n=>response(n===1?selection():unsafe)),p=await f.service.analyze(f.input);
 assert.equal(p.verification.status,'unavailable');assert.equal(p.rooms.length,1);assert.equal(p.rooms[0].name,'Synthetic room');assert.deepEqual(f.layout,f.before);assert.equal(f.calls.length,2);
});
test('fake model geometry in the first pass fails closed rather than replacing numbered walls',async t=>{
 const value=selection();value.rooms[0].polygon=polygon;const f=fixture(t,()=>response(value));
 await assert.rejects(f.service.analyze(f.input),{status:502});assert.equal(f.calls.length,1);assert.equal(f.service.get().proposal,null);assert.deepEqual(f.layout,f.before);
});
test('cancellation while reading candidate review cannot publish a partial plan',async t=>{
 let entered;const gate=new Promise(resolve=>entered=resolve);
 const f=fixture(t,n=>n===1?response(selection()):{ok:true,status:200,body:{async *[Symbol.asyncIterator](){entered();await new Promise(()=>{});}}});
 const controller=new AbortController(),pending=f.service.analyze({...f.input,signal:controller.signal});await gate;controller.abort();await assert.rejects(pending,{status:408});
 assert.equal(f.service.get().proposal,null);assert.equal(fs.existsSync(path.join(f.dataDir,'home3d-data/semantic-source.json')),false);assert.equal(f.calls.length,2);assert.equal(f.usage[1][3].statusCode,499);assert.deepEqual(f.layout,f.before);
});
test('revocation before review prevents dispatch and discards the draft',async t=>{
 const f=fixture(t,()=>response(selection()));await assert.rejects(f.service.analyze({...f.input,onPhase:phase=>{if(phase==='reviewing_model')f.revoke();}}),{status:403});
 assert.equal(f.calls.length,1);assert.equal(f.service.get().proposal,null);assert.deepEqual(f.layout,f.before);
});
test('layout version change during candidate review cannot publish or fall back to a stale draft',async t=>{
 const f=fixture(t,(n,{layout})=>{if(n===2)layout.revision++;return response(selection());});await assert.rejects(f.service.analyze(f.input),{status:409});
 assert.equal(f.service.get().proposal,null);assert.equal(f.calls.length,2);assert.equal(f.layout.rooms.length,0);
});

const {resolvePlanCandidateSelection}=require('../lib/adapters/plan-candidate-selection');
const alternativeCandidates=[
 {id:'1',polygon:[[100,100],[400,100],[400,800],[100,800]]},
 {id:'2',polygon:[[400,100],[800,100],[800,800],[400,800]]},
 {id:'3',polygon:[[100,100],[800,100],[800,800],[100,800]]},
 {id:'4',polygon:[[820,100],[990,100],[990,800],[820,800]]},
];
const alternatives=[{parentId:'3',childIds:['1','2']}];
const pick=ids=>({rooms:ids.map(id=>({candidateId:id,name:'Synthetic '+id,kind:'living'}))});
test('alternative wall partitions reject a parent alongside any of its child IDs, independent of order or numeric IDs',()=>{
 for(const ids of [['3','1'],['2','3'],['1','2','3'],[3,1],[2,3]])assert.throws(()=>resolvePlanCandidateSelection(pick(ids),alternativeCandidates,alternatives));
});
test('parent-only and child-only candidate partitions preserve exact trusted walls and unrelated rooms',()=>{
 for(const ids of [['3'],['1','2'],['1'],['3','4'],['1','2','4']]){
  const result=resolvePlanCandidateSelection(pick(ids),alternativeCandidates,alternatives);assert.equal(result.rooms.length,ids.length);
  result.rooms.forEach((room,i)=>assert.deepEqual(room.polygon,alternativeCandidates.find(c=>c.id===ids[i]).polygon));
 }
});
test('explicit non-room rejection drops unnamed candidates without granting permission to change their walls',()=>{
 const input={rooms:[{candidateId:'1',include:false,name:''},{candidateId:'2',include:true,name:'Synthetic confirmed',kind:'living'}]};
 const result=resolvePlanCandidateSelection(input,alternativeCandidates,alternatives);assert.equal(result.rooms.length,1);assert.equal(result.rooms[0].name,'Synthetic confirmed');assert.deepEqual(result.rooms[0].polygon,alternativeCandidates[1].polygon);
 input.rooms[0].polygon=[[0,0],[1,0],[1,1]];assert.throws(()=>resolvePlanCandidateSelection(input,alternativeCandidates,alternatives));
});
test('rejected child IDs permit a retained parent but rejected IDs still cannot repeat or use invalid include types',()=>{
 const input={rooms:[{candidateId:'1',include:false},{candidateId:'2',include:false},{candidateId:'3',include:true,name:'Synthetic parent',kind:'living'}]};
 assert.equal(resolvePlanCandidateSelection(input,alternativeCandidates,alternatives).rooms.length,1);
 assert.throws(()=>resolvePlanCandidateSelection({rooms:[...input.rooms,{candidateId:'1',include:false}]},alternativeCandidates,alternatives));
 for(const include of ['false',0,null,{},[]])assert.throws(()=>resolvePlanCandidateSelection({rooms:[{candidateId:'1',include,name:'Synthetic'}]},alternativeCandidates,alternatives));
 assert.throws(()=>resolvePlanCandidateSelection({rooms:[{candidateId:'1',include:false}]},alternativeCandidates,alternatives));
});
test('conflict graphs reject overlapping alternatives even when they are not a parent/child subdivision',()=>{
 const candidates=[
  {id:'1',polygon:[[0,0],[600,0],[600,600],[0,600]]},
  {id:'2',polygon:[[400,400],[900,400],[900,900],[400,900]]},
  {id:'3',polygon:[[600,0],[900,0],[900,300],[600,300]]},
 ],conflicts=[{parentId:'2',childIds:['1']}];
 assert.throws(()=>resolvePlanCandidateSelection(pick(['1','2']),candidates,conflicts));
 assert.throws(()=>resolvePlanCandidateSelection(pick([2,1]),candidates,conflicts));
 assert.equal(resolvePlanCandidateSelection(pick(['1','3']),candidates,conflicts).rooms.length,2);
 const rejected={rooms:[{candidateId:'1',include:false},{candidateId:'2',include:true,name:'Synthetic accepted'}]};assert.equal(resolvePlanCandidateSelection(rejected,candidates,conflicts).rooms.length,1);
});
