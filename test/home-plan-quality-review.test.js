const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Layout=require('../home-layout-model');
const {createHomePlanUnderstanding}=require('../lib/services/home-plan-understanding');
const {normalizeSemanticPlan}=require('../lib/home-plan-semantic');
const {encodeReviewPng}=require('../lib/adapters/plan-review-png');
const plan={imageId:'00000000-0000-0000-0000-000000000000',x:3,z:-2,width:20,depth:20,rotation:37,opacity:.7};
const room=(name='示例房间',polygon=[[100,100],[450,100],[450,900],[100,900]])=>({name,kind:'living',polygon,confidence:.8});
const result=rooms=>new Response(JSON.stringify({usage:{prompt_tokens:100,completion_tokens:50},choices:[{message:{content:JSON.stringify({rooms,uncertainties:[]})}}]}),{status:200});
function fixture(t,provider){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-plan-quality-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const bytes=encodeReviewPng({width:1000,height:800,rgba:Buffer.alloc(1000*800*4,255)});
 const layout={...Layout.empty(),revision:7,plan},config={ai:{model:'synthetic-vision',baseUrl:'https://synthetic-model.invalid/chat',apiKey:'synthetic-private-key'},homeAssistant:{token:'synthetic-ha-private',url:'synthetic-household-context'}};
 const calls=[],usage=[],phases=[];let authorized=true;
 const service=createHomePlanUnderstanding({config,store:{get:()=>structuredClone(layout),image:()=>bytes},dataDir,TokenUsage:{recordFromResponse:(...args)=>usage.push(args)},request:async(url,options)=>{const body=JSON.parse(options.body);calls.push({url,body,options});return provider?provider(calls.length,{body,options,layout,config}):result([room()]);}});
 return {service,config,layout,calls,usage,phases,dataDir,revoke:()=>{authorized=false;},input:{plan,revision:7,consent:true,onPhase:phase=>phases.push(phase),assertAuthorized:()=>{if(!authorized)throw Object.assign(Error('revoked'),{status:403});}}};
}
test('configured floorplan analysis performs complete understanding and independent image review with separate usage, without HA metadata',async t=>{
 const f=fixture(t,n=>n===1?result([room()]):result([room(),room('示例厨房',[[550,100],[900,100],[900,900],[550,900]])]));
 const before=JSON.stringify(f.layout),p=await f.service.analyze(f.input);
 assert.equal(p.rooms.length,2);assert.ok(p.assessment.every(a=>a.geometrySource==='model'&&a.requiresReview===true));assert.deepEqual(p.verification,{status:'completed',passes:2});assert.equal(f.calls.length,2);
 assert.equal(f.calls[0].body.messages[0].content[1].image_url.url,f.calls[1].body.messages[0].content[1].image_url.url);
 const review=f.calls[1].body.messages[0].content[0].text;assert.match(review,/第二轮几何复核/);assert.match(review,/待复核草稿/);
 assert.equal(JSON.stringify(f.calls.map(c=>c.body)).includes('synthetic-ha-private'),false);assert.equal(JSON.stringify(f.calls.map(c=>c.body)).includes('synthetic-private-key'),false);assert.equal(JSON.stringify(f.calls.map(c=>c.body)).includes('synthetic-household-context'),false);
 assert.deepEqual(f.usage.map(u=>u[1]),['floorplan_understanding','floorplan_verification']);assert.equal(JSON.stringify(f.layout),before);assert.ok(f.phases.includes('reviewing_model'));
 assert.equal(f.service.get().maxDurationMs,120000);assert.equal(f.service.get().configured,true);
});
for(const kind of ['provider','geometry'])test('failed '+kind+' review retains a clearly marked initial valid draft without extra retry',async t=>{
 const f=fixture(t,n=>n===1?result([room()]):kind==='provider'?new Response(JSON.stringify({error:'synthetic-secret-provider-message'}),{status:503}):result([room('invalid',[[100,100],[2000,100],[2000,900],[100,900]])]));
 const p=await f.service.analyze(f.input);assert.equal(p.rooms.length,1);assert.equal(p.verification.status,'unavailable');assert.match(p.warnings.join(' '),/复核未完成/);assert.equal(JSON.stringify(p).includes('synthetic-secret-provider-message'),false);assert.equal(f.calls.length,2);assert.equal(f.usage.length,2);
});
test('cancelling the review request cannot persist the first draft, and the sent review is recorded once as unknown usage',async t=>{
 let entered;const gate=new Promise(resolve=>entered=resolve);
 const f=fixture(t,(n,{options})=>n===1?result([room()]):{ok:true,status:200,body:{async *[Symbol.asyncIterator](){entered();await new Promise(()=>{});}}});
 const controller=new AbortController(),pending=f.service.analyze({...f.input,signal:controller.signal});await gate;controller.abort();await assert.rejects(pending,{status:408});assert.equal(f.service.get().proposal,null);assert.equal(fs.existsSync(path.join(f.dataDir,'home3d-data/semantic-source.json')),false);assert.equal(f.usage.length,2);assert.equal(f.usage[1][3].statusCode,499);
});
test('revoking before review prevents the second dispatch and publishes neither source nor initial proposal',async t=>{
 const f=fixture(t);await assert.rejects(f.service.analyze({...f.input,onPhase:phase=>{if(phase==='reviewing_model')f.revoke();}}),{status:403});assert.equal(f.calls.length,1);assert.equal(f.usage.length,1);assert.equal(f.service.get().proposal,null);assert.equal(fs.existsSync(path.join(f.dataDir,'home3d-data/semantic-source.json')),false);
});
test('a layout revision change during review is a 409 and cannot degrade into publishing the initial draft',async t=>{
 const f=fixture(t,(n,{layout})=>{if(n===2)layout.revision++;return result([room()]);});await assert.rejects(f.service.analyze(f.input),{status:409});assert.equal(f.service.get().proposal,null);assert.equal(f.usage.length,2);assert.equal(f.usage[1][3].statusCode,499);
});
test('both passes keep the original configured model snapshot despite live configuration changes',async t=>{
 const f=fixture(t,(_n,{config})=>{config.ai.model='synthetic-replaced-model';config.ai.apiKey='synthetic-replaced-key';return result([room()]);});await f.service.analyze(f.input);assert.deepEqual(f.calls.map(c=>c.body.model),['synthetic-vision','synthetic-vision']);assert.deepEqual(f.calls.map(c=>c.options.headers.Authorization),['Bearer synthetic-private-key','Bearer synthetic-private-key']);
});
test('a valid short corner is retained instead of silently deleting a physical wall turn',()=>{
 const normalized=normalizeSemanticPlan({rooms:[room('示例凹角',[[100,100],[500,100],[500,500],[300,500],[300,492],[100,492]])]},plan);assert.equal(normalized.rooms[0].points.length,6);
});
test('configuration discovery allows anonymous custom vision endpoints but missing commercial credentials never dispatch',async t=>{
 const f=fixture(t);delete f.config.ai.apiKey;assert.equal(f.service.get().configured,true);f.config.ai.baseUrl='https://api.openai.com/v1/chat/completions';assert.equal(f.service.get().configured,false);await assert.rejects(f.service.analyze(f.input),{status:400});assert.equal(f.calls.length,0);f.config.ai.baseUrl='https://USER:PASSWORD@synthetic.invalid/chat';assert.equal(f.service.get().configured,false);
});
