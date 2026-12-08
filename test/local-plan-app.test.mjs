import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
import {reviewCandidates} from '../home3d/plan-recognition.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const scope=vm.createContext({HomeLayout:Layout,reviewCandidates,structuredClone,console});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',scope);const App=scope.App;
const plan={imageId:'11111111-1111-4111-8111-111111111111',x:0,z:0,width:10,depth:8,rotation:0,opacity:.7};
const box=(x0,z0,x1,z1)=>[{x:x0,z:z0},{x:x1,z:z0},{x:x1,z:z1},{x:x0,z:z1}];
function result(){const rawRegions=[{id:'region-1',points:box(5,5,45,75),area:28,recommended:true,reason:null,parentId:null,conflictsWith:['region-3']},{id:'region-2',points:box(55,5,95,75),area:28,recommended:true,reason:null,parentId:null,conflictsWith:[]},{id:'region-3',points:box(15,20,30,40),area:3,recommended:false,reason:'nested-outline',parentId:'region-1',conflictsWith:['region-1']}];return {width:100,height:80,rawRegions,regions:rawRegions.slice(0,2),ambiguousRegions:rawRegions.slice(2)};}
function fixture(open){const f={active:true,layout:Layout.validate({...Layout.empty(),plan}),lastLocalRecognition:null,localReviewButton:{hidden:true},localPlanReview:{open},commits:0,el:()=>({}),status(){},renderButtons(){this.buttonRenders=(this.buttonRenders||0)+1;},commit(next){this.layout=Layout.validate(next);this.commits++;return true;},setEdit(){},select(){},scene:{fit(){}}};f.applyLocalRecognition=(...args)=>App.prototype.applyLocalRecognition.call(f,...args);return f;}

test('recognition cancellation retains the imported plan without creating a room or granting HA scope',async()=>{
 let shown;const f=fixture(async args=>{shown=args;return null;}),before=structuredClone(f.layout);
 assert.equal(await App.prototype.reviewLocalRecognition.call(f,result(),plan,JSON.stringify(f.layout)),false);
 assert.equal(f.commits,0);assert.notEqual(f.newSchemeDraft,true);assert.deepEqual(f.layout,before);assert.equal(shown.candidates.length,3);assert.equal(shown.candidates.filter(c=>!c.recommended).length,1);assert.equal(f.localReviewButton.hidden,false);
});

test('only explicitly selected original geometry enters the draft, never geometry returned by the review payload',async()=>{
 const f=fixture(async args=>({candidateIds:[args.candidates[2].id],rooms:[{id:'forged',spaceId:'untrusted'}]}));
 await App.prototype.reviewLocalRecognition.call(f,result(),plan,JSON.stringify(f.layout));
 assert.equal(f.commits,1);assert.equal(f.layout.rooms.length,1);assert.equal(f.layout.rooms[0].spaceId,null);assert.notEqual(f.layout.rooms[0].id,'forged');assert.equal(Layout.area(f.layout.rooms[0].points),3);assert.equal(f.newSchemeDraft,true,'recognized geometry defaults to saving a new scheme');assert.ok(f.buttonRenders>0);
});

test('late review results cannot overwrite a changed draft or a deactivated page',async()=>{
 for(const mutation of ['layout','inactive']){
  const f=fixture(async args=>{if(mutation==='layout')f.layout={...f.layout,name:'newer synthetic draft'};else f.active=false;return {candidateIds:[args.candidates[0].id]};});
  await assert.rejects(App.prototype.reviewLocalRecognition.call(f,result(),plan,JSON.stringify(f.layout)),/布局已变化/);assert.equal(f.commits,0);
 }
});

test('existing overlaps stay visible but disabled, and forged, duplicate or conflicting choices cannot partially apply',async()=>{
 for(const choice of ['disabled','unknown','duplicate','conflict']){
  const f=fixture(async args=>{
   const ids=args.candidates.map(c=>c.id);
   if(choice==='disabled'){assert.equal(args.candidates[0].disabled,true);assert.equal(args.candidates[0].reason,'existing-overlap');return {candidateIds:[ids[0]]};}
   return {candidateIds:choice==='unknown'?['unknown']:choice==='duplicate'?[ids[1],ids[1]]:[ids[0],ids[2]]};
  });
  if(choice==='disabled')f.layout=Layout.validate({...f.layout,rooms:[reviewCandidates(result(),plan,'existing')[0].room]});
  const before=structuredClone(f.layout);await assert.rejects(App.prototype.reviewLocalRecognition.call(f,result(),plan,JSON.stringify(f.layout)));assert.equal(f.commits,0);assert.notEqual(f.newSchemeDraft,true);assert.deepEqual(f.layout,before);
 }
});
