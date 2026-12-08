import test from 'node:test';import assert from 'node:assert/strict';import{registerHooks}from'node:module';import{fileURLToPath,pathToFileURL}from'node:url';
const repo=fileURLToPath(new URL('../',import.meta.url));registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?pathToFileURL(repo+s.slice(1)).href:s,c)}});
const{default:G}=await import('../home-layout-model.js'),{default:A}=await import('../home-appearance-model.js');globalThis.HomeLayout=G;
const{openingWallLimits,addLayoutOpening}=await import('../home3d/opening-model.mjs'),{openingEditDraft,applyOpeningEdit,dragOpening}=await import('../home3d/opening-editor.mjs'),{createRoomOutlineModel}=await import('../home3d/room-outline-model.mjs'),{projectSharedWallOpenings}=await import('../home3d/shared-wall-model.mjs'),{toOwlnestPlan}=await import('../home3d/owlnest-adapter.mjs');
const room=(id='synthetic_a',x=0)=>({id,name:'Synthetic room',spaceId:null,x,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none'}}),base=()=>G.validate({...G.empty(),rooms:[room(),room('synthetic_b',4)]});
const close={wall:1,type:'door',offset:(4-.055-.5)/4,width:1,height:2.3,edgeMargin:.055,finish:'wood_uniform',doorAppearance:{color:'#918678',angle:0}};
test('explicit door corner clearance permits measured edge placement without changing old minimum or non-door validation',()=>{
 const l=base();l.rooms[0].openings=[close];const next=G.validate(l),saved=next.rooms[0].openings[0];assert.equal(saved.edgeMargin,.055);assert.equal(saved.offset,close.offset);assert.ok(Math.abs(4-saved.offset*4-saved.width/2-.055)<1e-12);assert.deepEqual(G.validate(A.toLegacyLayout(next)),next);
 const omitted=structuredClone(l);delete omitted.rooms[0].openings[0].edgeMargin;assert.throws(()=>G.validate(omitted),/不能超出墙边/);
 for(const edgeMargin of [-.001,.301,NaN,Infinity,'0.05',null]){const bad=structuredClone(l);bad.rooms[0].openings[0].edgeMargin=edgeMargin;assert.throws(()=>G.validate(bad));}
 for(const type of ['window','glazing','passage']){const bad=structuredClone(l);bad.rooms[0].openings=[{wall:0,type,width:1,offset:.5,edgeMargin:.055}];assert.throws(()=>G.validate(bad),/仅门支持/);}
 const outside=structuredClone(l);outside.rooms[0].openings[0].offset=(4-.054-.5)/4;assert.throws(()=>G.validate(outside),/不能超出墙边/);
 assert.equal(openingWallLimits(l.rooms[0],1).edgeMargin,.1);assert.equal(openingWallLimits(l.rooms[0],1,'door',.055).maxWidth,3.89);assert.throws(()=>openingWallLimits(l.rooms[0],1,'door',-.1));
});
test('submillimetre explicit clearance retains its measured value on a noninteger wall without relaxing the limit',()=>{
 for(const edgeMargin of [.0555,.05549]){
  const r=room();r.points[1].x=r.points[2].x=3.741;const opening={...close,wall:0,edgeMargin,offset:(3.741-edgeMargin-.5)/3.741};r.openings=[opening];const l=G.validate({...G.empty(),rooms:[r]});assert.equal(l.rooms[0].openings[0].edgeMargin,edgeMargin);assert.equal(l.rooms[0].openings[0].offset,opening.offset);assert.deepEqual(G.validate(A.toLegacyLayout(l)),l);
  const bad=structuredClone(l);bad.rooms[0].openings[0].offset+=.00001/3.741;assert.throws(()=>G.validate(bad),/不能超出墙边/);
 }
});
test('ordinary door editing and safe shared projection preserve edge clearance height appearance and both physical copies',()=>{
 const next=addLayoutOpening(base(),'synthetic_a',{...close,offset:.5},{neighborRoomId:'synthetic_b'}),draft=openingEditDraft(next,'synthetic_a',0);draft.input.offset=close.offset;draft.input.edgeMargin=.055;const edited=applyOpeningEdit(draft);
 for(const r of edited.rooms){const o=r.openings[0];assert.equal(o.edgeMargin,.055);assert.equal(o.height,2.3);assert.deepEqual(o.doorAppearance,close.doorAppearance);}
 const projected=projectSharedWallOpenings(edited);assert.equal(projected.issues.filter(i=>i.kind==='opening-conflict').length,0);assert.deepEqual(projected.layout,edited);assert.equal(toOwlnestPlan(edited).supported,true);
 const dragged=dragOpening(edited.rooms[0],close,'body',99);assert.ok(Math.abs(4-(dragged.offset*4+dragged.width/2)-.055)<.00001);assert.equal(dragged.edgeMargin,.055);
 const m=createRoomOutlineModel({Model:G});assert.deepEqual(m.move(edited,'synthetic_a',2,{x:4,z:4}),edited);
 const unusual=room();unusual.points[1].x=unusual.points[2].x=3.741;const edge={...close,wall:0,offset:.5};const atEdge=dragOpening(unusual,edge,'body',99);const edgeLayout=G.validate({...G.empty(),rooms:[{...unusual,openings:[atEdge]}]});assert.ok(Math.abs(3.741-(edgeLayout.rooms[0].openings[0].offset*3.741+1/2)-.055)<1e-10);
 const moved=structuredClone(edited);moved.rooms[0].openings[0].edgeMargin=.3;assert.throws(()=>G.validate(moved),/不能超出墙边/);
});
