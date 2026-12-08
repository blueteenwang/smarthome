import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),G=require('../home-layout-model');globalThis.HomeLayout=G;
const {SemanticPlanReview}=await import('../home3d/semantic-review.mjs');
function fixture(t,extra={}){
 const previous=globalThis.HomeUI,errors=[],opened=[],applied=[];globalThis.HomeUI={open:()=>opened.push(true),close(){},error:(_dialog,message)=>errors.push(message)};t.after(()=>{globalThis.HomeUI=previous;});
 const plan={imageId:'00000000-0000-0000-0000-000000000000',x:0,z:0,width:20,depth:15,rotation:0,opacity:.7},layout={...G.empty(),plan,revision:4};
 const rooms=[{id:'confirmed-room',name:'Synthetic room',x:0,z:0,rotation:0,height:2.7,color:'#40586b',spaceId:null,openings:[],points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]}];
 const proposal={version:1,recognitionVersion:2,verification:{method:'numbered-wall-evidence',status:'completed',passes:2},sourceRevision:4,plan:structuredClone(plan),rooms,assessment:[{id:'confirmed-room',geometrySource:'local-refined',requiresReview:true,confidence:null,note:'Synthetic wall evidence'}],warnings:[],...extra};
 const checkbox={checked:false},selected={checked:true},nodes=new Map(),gate={innerHTML:'',hidden:true,insertAdjacentHTML(_where,text){this.innerHTML+=text;},querySelector:()=>checkbox};
 nodes.set('[data-evaluation]',gate);nodes.set('[data-reference-confirmed]',checkbox);nodes.set('[data-room-id="confirmed-room"]',selected);nodes.set('[data-name-id="confirmed-room"]',{value:'Synthetic room'});nodes.set('[name="semantic-mode"]:checked',{value:'rebuild'});
 const dialog={querySelector(selector){if(!nodes.has(selector))nodes.set(selector,{textContent:'',innerHTML:''});return nodes.get(selector);},querySelectorAll:()=>[]};
 let refined=0;const view=Object.assign(Object.create(SemanticPlanReview.prototype),{proposal,reviewDialog:dialog,getLayout:()=>layout,getCatalog:()=>({spaces:[],devices:[]}),status:message=>errors.push(message),apply:(...args)=>applied.push(args),preview(){},consequence(){},refine:async original=>{refined++;return {...original,hybrid:{version:2},rooms:[...original.rooms,{...structuredClone(original.rooms[0]),id:'rejected-dimension-frame'}]};}});
 return {view,proposal,layout,errors,applied,opened,nodes,checkbox,refined:()=>refined};
}
test('completed numbered backend review preserves exact rooms and metadata without legacy worker refinement or network',async t=>{
 const f=fixture(t),before=structuredClone(f.proposal);await f.view.openReview();assert.equal(f.refined(),0);assert.deepEqual(f.view.proposal,before);assert.equal(f.opened.length,1);assert.match(f.nodes.get('[data-summary]').textContent,/墙线与房名复核/);assert.equal(f.checkbox.checked,false);assert.equal(f.nodes.get('[data-apply]').disabled,true);assert.equal(f.applied.length,0);
 f.view.applyProposal();assert.equal(f.applied.length,0);assert.match(f.errors.at(-1),/对照底图/);
 f.checkbox.checked=true;f.view.applyProposal();assert.equal(f.applied.length,1);assert.equal(f.applied[0][0].rooms.length,1);assert.deepEqual(f.applied[0][0].rooms[0].points,before.rooms[0].points);assert.equal(f.layout.rooms.length,0);
});
test('numbered review retains stale-layout protection before application',async t=>{
 const f=fixture(t);await f.view.openReview();f.checkbox.checked=true;f.layout.revision++;f.view.applyProposal();assert.equal(f.applied.length,0);assert.match(f.errors.at(-1),/布局已改变/);assert.equal(f.refined(),0);
});
test('legacy or incomplete proposals retain their existing refinement path',async t=>{
 for(const extra of [{recognitionVersion:1},{verification:{method:'numbered-wall-evidence',status:'unavailable'}},{verification:{method:'other',status:'completed'}}]){
  const f=fixture(t,extra);await f.view.openReview();assert.equal(f.refined(),1);assert.equal(f.view.proposal.rooms.length,2);
 }
});
