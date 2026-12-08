import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Layout from '../home-layout-model.js';
import {encodeReviewPng} from '../lib/adapters/plan-review-png.js';
import {createHomePlanUnderstanding} from '../lib/services/home-plan-understanding.js';
import {normalizeSemanticPlan} from '../lib/home-plan-semantic.js';
import {detectPlan,roomsFromDetection,hybridPlan} from '../home3d/plan-recognition.mjs';
import {initiallySelected} from '../home3d/semantic-review.mjs';
const plan={imageId:'00000000-0000-4000-8000-000000000001',x:7,z:-4,width:12,depth:9,rotation:37,opacity:.7};
const room=(name,polygon)=>({name,kind:'living',polygon,confidence:.99,note:'虚构几何，仅用于测试'});
const first={rooms:[room('示例客厅',[[100,100],[450,100],[450,900],[100,900]])],uncertainties:['仍需检查右侧']};
const verified={rooms:[...first.rooms,room('示例书房',[[550,100],[900,100],[900,900],[550,900]])],uncertainties:[]};
function fixture(t,{configured=true,onRequest}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'floorplan-two-path-independent-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const layout={...Layout.empty(),revision:9,plan:structuredClone(plan)},bodies=[],records=[];
 const service=createHomePlanUnderstanding({config:{perception:{enabled:false},ai:configured?{baseUrl:'https://vision.example.invalid/v1/chat/completions',model:'synthetic-vision',apiKey:'synthetic-model-secret'}:{},homeAssistant:{token:'synthetic-ha-secret'}},
  dataDir:dir,store:{get:()=>structuredClone(layout),image:()=>encodeReviewPng({width:1,height:1,rgba:Buffer.alloc(4,255)})},
  TokenUsage:{recordFromResponse:(...args)=>records.push(args)},request:async(_url,options)=>{bodies.push(JSON.parse(options.body));onRequest?.(bodies.length,layout);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(bodies.length===1?first:verified)}}],usage:{prompt_tokens:10,completion_tokens:10}}),{status:200});}});
 return {dir,layout,service,bodies,records};
}
test('configured explicit task performs two image-only passes, restores a missed room and keeps layout immutable',async t=>{
 const f=fixture(t),before=JSON.stringify(f.layout),proposal=await f.service.analyze({plan,revision:9,consent:true});
 assert.equal(f.bodies.length,2);assert.deepEqual(f.records.map(r=>r[1]),['floorplan_understanding','floorplan_verification']);assert.equal(proposal.verification.status,'completed');assert.equal(proposal.rooms.length,2);assert.equal(JSON.stringify(f.layout),before);
 for(const body of f.bodies){const serialized=JSON.stringify(body);assert.equal(serialized.includes('synthetic-ha-secret'),false);assert.equal(serialized.includes('synthetic-model-secret'),false);assert.equal(serialized.includes('"entity_id"'),false);assert.equal(body.messages[0].content[1].image_url.url.startsWith('data:image/png;base64,'),true);}
 assert.ok(fs.existsSync(path.join(f.dir,'home3d-data/semantic-proposal.json')));assert.equal(fs.existsSync(path.join(f.dir,'home3d-data/layout.json')),false);
 const local={width:320,height:240,regions:[]},hybrid=hybridPlan(local,plan,proposal);
 assert.deepEqual(hybrid.rooms.map(r=>r.name),['示例客厅','示例书房']);assert.equal(hybrid.hybrid.modelOnlyCount,2);
 for(const candidate of hybrid.rooms){const assessment=hybrid.assessment.find(a=>a.id===candidate.id);assert.equal(assessment.geometrySource,'model');assert.equal(assessment.requiresReview,true);assert.equal(initiallySelected(candidate,assessment),false);}
});
test('no model and no consent cannot dispatch vision or persist a proposal',async t=>{
 const absent=fixture(t,{configured:false});await assert.rejects(absent.service.analyze({plan,revision:9,consent:true}));assert.equal(absent.bodies.length,0);assert.equal(absent.service.get().proposal,null);
 const declined=fixture(t);await assert.rejects(declined.service.analyze({plan,revision:9,consent:false}));assert.equal(declined.bodies.length,0);assert.equal(declined.service.get().proposal,null);
});
test('layout revision changing during review rejects the whole result and leaves no new proposal',async t=>{
 const f=fixture(t,{onRequest:(pass,layout)=>{if(pass===2)layout.revision++;}});
 await assert.rejects(f.service.analyze({plan,revision:9,consent:true}),e=>e.status===409);assert.equal(f.bodies.length,2);assert.equal(f.service.get().proposal,null);assert.equal(fs.existsSync(path.join(f.dir,'home3d-data/semantic-proposal.json')),false);
});
test('explicit manual consent remains separate from automatic perception pause',async t=>{
 const f=fixture(t);assert.equal(f.service.get().running,false);assert.equal(f.bodies.length,0);await f.service.analyze({plan,revision:9,consent:true});assert.equal(f.bodies.length,2);assert.equal(f.service.get().running,false);
});
test('local-only recognition is deterministic without any semantic or provider dependency',()=>{
 const width=240,height=180,data=new Uint8ClampedArray(width*height*4).fill(255);const wall=(x0,z0,x1,z1)=>{for(let z=z0;z<z1;z++)for(let x=x0;x<x1;x++){const p=(z*width+x)*4;data[p]=data[p+1]=data[p+2]=20;}};
 wall(20,20,220,26);wall(20,154,220,160);wall(20,20,26,160);wall(214,20,220,160);
 const input={data,width,height,widthMeters:12,profile:'structural'},before=Buffer.from(data),a=detectPlan(input),b=detectPlan(input);assert.deepEqual(a,b);assert.deepEqual(Buffer.from(data),before);
 const rooms=roomsFromDetection(a,plan);assert.ok(rooms.length>0);assert.equal(Layout.validate({...Layout.empty(),rooms}).rooms.length,rooms.length);
});
test('semantic image coordinates retain translated and rotated original-image correspondence',()=>{
 const normalized=normalizeSemanticPlan(verified,plan),hybrid=hybridPlan({width:320,height:240,regions:[]},plan,normalized);
 // Shared layout validation quantizes local and world coordinates to millimetres.
 const normalizedTolerance=.002*1000/Math.min(plan.width,plan.depth);
 for(let i=0;i<hybrid.rooms.length;i++)for(let j=0;j<hybrid.rooms[i].points.length;j++){
  const p=Layout.worldToLocal(plan,Layout.localToWorld(hybrid.rooms[i],hybrid.rooms[i].points[j]));assert.ok(Math.abs((p.x/plan.width+.5)*1000-verified.rooms[i].polygon[j][0])<normalizedTolerance);assert.ok(Math.abs((p.z/plan.depth+.5)*1000-verified.rooms[i].polygon[j][1])<normalizedTolerance);
 }
});
