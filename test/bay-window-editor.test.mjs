import test from 'node:test';
import assert from 'node:assert/strict';
import G from '../home-layout-model.js';
import {addLayoutOpening,removeLayoutOpening} from '../home3d/opening-model.mjs';
import {openingEditDraft,applyOpeningEdit,dragOpening,openOpeningEditor} from '../home3d/opening-editor.mjs';
import {applyOpeningPatch,handleOpeningDrag} from '../home3d/opening-interaction.mjs';

const room=(id='synthetic_room',z=0)=>({id,name:'Synthetic room',spaceId:null,x:0,z,rotation:0,height:2.7,points:[{x:0,z:0},{x:8,z:0},{x:8,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}});
const layout=()=>G.validate({...G.empty(),rooms:[room()]});
const opening=(extra={})=>({wall:0,type:'glazing',offset:.5,width:6,bay:{sill:.45,depth:.5},...extra});
const withBay=()=>{const l=layout();l.rooms[0].openings=[opening()];return G.validate(l)};

test('bay parameters roundtrip with a wide existing glazing type and do not change room or other fields',()=>{
 const before=layout(),next=addLayoutOpening(before,'synthetic_room',opening());
 assert.deepEqual(next.rooms[0].openings,[opening()]);assert.deepEqual(G.validate(next),next);assert.equal(before.rooms[0].openings.length,0);
 assert.deepEqual(next.rooms[0].points,before.rooms[0].points);assert.deepEqual(next.devices,before.devices);
 const plain=addLayoutOpening(before,'synthetic_room',opening({bay:undefined}));assert.deepEqual(plain.rooms[0].openings,[{wall:0,type:'glazing',offset:.5,width:6}]);
});

test('bay schema rejects malformed values, hidden fields, wrong types and insufficient glass height',()=>{
 for(const bay of [null,[],{}, {sill:.45}, {sill:.45,depth:.5,unknown:1},{sill:'0.45',depth:.5},{sill:NaN,depth:.5},{sill:.1499,depth:.5},{sill:1.2001,depth:.5},{sill:.45,depth:0},{sill:.45,depth:Infinity},{sill:.45,depth:1.2001}]){
  const l=layout();l.rooms[0].openings=[opening({bay})];assert.throws(()=>G.validate(l),undefined,JSON.stringify(bay));
 }
 const accessor={depth:.5};Object.defineProperty(accessor,'sill',{enumerable:true,get(){throw Error('Getter must not run')}});const a=layout();a.rooms[0].openings=[opening({bay:accessor})];assert.throws(()=>G.validate(a),/字段无效/);
 for(const type of ['door','passage','sliding']){const l=layout();l.rooms[0].openings=[opening({type,width:1})];assert.throws(()=>G.validate(l),/仅可用于窗/);}
 const low=layout();low.rooms[0].height=1;low.rooms[0].openings=[opening({bay:{sill:.601,depth:.5}})];assert.throws(()=>G.validate(low),/高度/);
});

test('local footprint respects winding and room transforms without expanding its floor outline',()=>{
 const a=withBay().rooms[0],expected=[{x:1,z:0},{x:7,z:0},{x:7,z:.5},{x:1,z:.5}];assert.deepEqual(G.openingBayFootprint(a,a.openings[0]),expected);
 const b={...a,x:3,z:-2,rotation:37,points:[...a.points].reverse()};b.openings=[opening({wall:2})];const footprint=G.openingBayFootprint(b,b.openings[0]);assert.deepEqual(footprint,[expected[1],expected[0],expected[3],expected[2]]);assert.ok(footprint.every(p=>G.inside(p,b.points)));
 assert.deepEqual(G.openingBayFootprint(a,{wall:0,type:'window',offset:.5,width:1}),[]);
});

test('a bay cannot cross a concave notch even if all four platform corners are inside',()=>{
 const l=layout();l.rooms[0].points=[{x:0,z:0},{x:8,z:0},{x:8,z:4},{x:4.1,z:4},{x:4.1,z:.25},{x:3.9,z:.25},{x:3.9,z:4},{x:0,z:4}];l.rooms[0].openings=[opening()];assert.throws(()=>G.validate(l),/超出空间轮廓/);
 const narrow=layout();narrow.rooms[0].points=[{x:0,z:0},{x:8,z:0},{x:8,z:.4},{x:0,z:.4}];narrow.rooms[0].openings=[opening()];assert.throws(()=>G.validate(narrow),/超出空间轮廓/);
});

test('shared wall bay rejection applies to JSON imports and helper mutations without requiring peer opening',()=>{
 for(const gap of [0,.1,.25]){const l=G.validate({...G.empty(),rooms:[room('synthetic_a'),room('synthetic_b',4+gap)]});l.rooms[0].openings=[opening({wall:2})];assert.throws(()=>G.validate(l),/外侧墙边/);const b=G.validate({...G.empty(),rooms:[room('synthetic_a'),room('synthetic_b',4+gap)]});assert.throws(()=>addLayoutOpening(b,'synthetic_a',opening({wall:2})),/外侧墙边/);}
 const distant=G.validate({...G.empty(),rooms:[room('synthetic_a'),room('synthetic_b',4.3)]});assert.ok(addLayoutOpening(distant,'synthetic_a',opening({wall:2})).rooms[0].openings[0].bay);
});

test('editing, dragging and removal preserve bay values; changing away from a window clears them',()=>{
 const l=withBay(),before=JSON.stringify(l),d=openingEditDraft(l,'synthetic_room',0);d.input=dragOpening(l.rooms[0],d.input,'body',4.2);assert.deepEqual(d.input.bay,{sill:.45,depth:.5});const moved=applyOpeningEdit(d);assert.deepEqual(moved.rooms[0].openings[0].bay,d.input.bay);assert.equal(JSON.stringify(l),before);assert.equal(removeLayoutOpening(moved,'synthetic_room',0).rooms[0].openings.length,0);
 d.input.type='window';d.input.width=3;assert.deepEqual(applyOpeningEdit(d).rooms[0].openings[0].bay,{sill:.45,depth:.5});d.input.type='door';d.input.width=1;assert.equal(applyOpeningEdit(d).rooms[0].openings[0].bay,undefined);
});

class Node{constructor(){this.nodes=new Map();this.listeners={};this.style={};this.dataset={};this.children=[];this.value='';this.isConnected=false;}querySelector(k){if(!this.nodes.has(k))this.nodes.set(k,new Node());return this.nodes.get(k)}setAttribute(k,v){this[k]=v}append(n){this.children.push(n);n.isConnected=true}addEventListener(k,f){this.listeners[k]=f}dispatchEvent(){}focus(){}remove(){this.isConnected=false}set innerHTML(v){this.html=v}get innerHTML(){return this.html}}
function ui(){const oldD=globalThis.document,oldH=globalThis.HomeUI;let dialog;const calls=[],app={active:true,edit:true,layout:withBay(),root:new Node(),catalogSource:{sourceRevision:'synthetic_source'},commit(next){calls.push(next);app.layout=next}};globalThis.document={createElement:()=>dialog=new Node()};globalThis.HomeUI={open(d){assert.equal(d.isConnected,true)},clean(){},error(_d,message){dialog.message=message},busy(){},close(d){d.listeners.close?.()},confirm:async()=>true};return{app,calls,get dialog(){return dialog},restore(){globalThis.document=oldD;globalThis.HomeUI=oldH}}}

test('shared editor opens existing bay values, previews sill, retains failed input, undoes and retries',async()=>{
 const f=ui();try{const task=openOpeningEditor({app:f.app,roomId:'synthetic_room',index:0}),d=f.dialog;assert.equal(d.querySelector('[data-bay-enabled]').checked,true);assert.equal(d.querySelector('[data-bay-sill]').value,.45);assert.equal(d.querySelector('[data-bay-depth]').value,.5);assert.match(d.querySelector('[data-wall]').innerHTML,/data-bay-preview/);
 d.querySelector('[data-bay-sill]').onchange({target:{value:'.6'}});d.querySelector('[data-bay-depth]').onchange({target:{value:'.7'}});assert.deepEqual(task.draft.input.bay,{sill:.6,depth:.7});d.querySelector('[data-undo]').onclick();assert.deepEqual(task.draft.input.bay,{sill:.6,depth:.5});
 d.querySelector('[data-bay-depth]').onchange({target:{value:'1.4'}});assert.equal(d.querySelector('[type=submit]').disabled,true);assert.match(d.message,/进深/);assert.equal(task.draft.input.bay.depth,1.4);d.querySelector('[data-bay-depth]').onchange({target:{value:'.7'}});
 f.app.commit=()=>{throw Error('Synthetic rejected')};await d.querySelector('form').onsubmit({preventDefault(){}});assert.equal(d.isConnected,true);assert.deepEqual(task.draft.input.bay,{sill:.6,depth:.7});assert.match(d.message,/Synthetic rejected/);
 f.app.commit=next=>{f.calls.push(next);f.app.layout=next};await d.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.calls.length,1);assert.equal(d.isConnected,false);assert.deepEqual(f.app.layout.rooms[0].openings[0].bay,{sill:.6,depth:.7});
 const reopened=openOpeningEditor({app:f.app,roomId:'synthetic_room',index:0});assert.deepEqual(reopened.draft.input.bay,{sill:.6,depth:.7});reopened.cancel();assert.equal(f.calls.length,1);
 }finally{f.restore()}
});

test('bay toggle and type changes disable hidden required fields, can undo and cancellation never commits',()=>{
 const f=ui();try{const task=openOpeningEditor({app:f.app,roomId:'synthetic_room',index:0}),d=f.dialog;d.querySelector('[data-bay-enabled]').onchange({target:{checked:false}});assert.equal(task.draft.input.bay,undefined);assert.equal(d.querySelector('[data-bay-depth]').disabled,true);assert.equal(d.querySelector('[data-bay-fields]').style.display,'none');d.querySelector('[data-undo]').onclick();assert.equal(task.draft.input.bay.depth,.5);d.querySelector('[data-type]').onchange({target:{value:'door'}});assert.equal(task.draft.input.bay,undefined);assert.equal(d.querySelector('[data-bay-section]').hidden,true);assert.equal(d.querySelector('[data-bay-section]').style.display,'none');d.querySelector('[data-undo]').onclick();assert.equal(task.draft.input.type,'glazing');assert.equal(task.draft.input.bay.sill,.45);d.querySelector('[data-bay-enabled]').onchange({target:{checked:false}});d.querySelector('[data-bay-enabled]').onchange({target:{checked:true}});assert.deepEqual(task.draft.input.bay,{sill:.45,depth:.5});task.cancel();assert.equal(f.calls.length,0);assert.deepEqual(f.app.layout,withBay());}finally{f.restore()}
});


test('overlapping corner bay platforms are rejected while separated platforms remain valid',()=>{
 const l=layout();l.rooms[0].openings=[opening({width:2,offset:1.2/8,bay:{sill:.45,depth:.5}}),opening({wall:3,width:2,offset:.7,bay:{sill:.5,depth:.5}})];assert.throws(()=>G.validate(l),/相互重叠/);
 l.rooms[0].openings[1].offset=.4;assert.equal(G.validate(l).rooms[0].openings.length,2);
});

test('actual scene platform conflicts block apply, preserve input and recover after reducing depth',async()=>{
 const f=ui();try{f.app.scene={bayWindowConflicts:(_room,o)=>o.bay.depth>.3?[{label:'Synthetic sofa'}]:[]};const task=openOpeningEditor({app:f.app,roomId:'synthetic_room',index:0}),d=f.dialog;assert.equal(d.querySelector('[type=submit]').disabled,true);assert.match(d.message,/Synthetic sofa/);await d.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.calls.length,0);assert.equal(task.draft.input.bay.depth,.5);d.querySelector('[data-bay-depth]').onchange({target:{value:'.25'}});assert.equal(d.querySelector('[type=submit]').disabled,false);assert.equal(d.message,'');await d.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.calls.length,1);assert.equal(f.app.layout.rooms[0].openings[0].bay.depth,.25);}finally{f.restore()}
});


test('3D drag and opening property patches cannot bypass platform collision checks',()=>{
 const oldG=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{const original=withBay(),messages=[],previews=[],app={layout:original,edit:true,active:true,busy:false,selected:{type:'room',id:'synthetic_room',openingIndex:0},scene:{bayWindowConflicts:(_r,o)=>o.offset>.52||o.bay.depth>.6?[{label:'Synthetic sofa'}]:[],previewOpening:l=>previews.push(l)},status:m=>messages.push(m),commit(next){app.layout=next;return true}};
 assert.equal(applyOpeningPatch(app,{bay:{sill:.45,depth:.7}}),false);assert.equal(app.layout,original);assert.match(messages.at(-1),/Synthetic sofa/);
 const event=(phase,x)=>({phase,point:{x,z:0},hit:{type:'openingHandle',id:'synthetic_room',openingIndex:0,handle:'body'}});
 handleOpeningDrag(app,event('start',4));handleOpeningDrag(app,event('move',4.3));assert.equal(app.layout,original);assert.match(messages.at(-1),/Synthetic sofa/);handleOpeningDrag(app,event('end',4.3));assert.equal(app.layout,original);assert.equal(app.openingDrag,null);assert.equal(previews.at(-1),original);
 assert.equal(applyOpeningPatch(app,{bay:{sill:.45,depth:.25}}),true);assert.equal(app.layout.rooms[0].openings[0].bay.depth,.25);
 }finally{globalThis.HomeLayout=oldG}
});

test('bay preview preserves a conventional window upper edge instead of raising it to the ceiling',()=>{
 const f=ui();try{f.app.layout.rooms[0].openings[0]={...opening(),type:'window',width:3};const task=openOpeningEditor({app:f.app,roomId:'synthetic_room',index:0}),wall=f.dialog.querySelector('[data-wall]').innerHTML;const m=wall.match(/data-handle="body" x="[^"]*" y="([^"]*)" width="[^"]*" height="([^"]*)"/);assert.ok(m);assert.ok(Math.abs(Number(m[1])-.77)<1e-9);assert.ok(Math.abs(Number(m[2])-1.6)<1e-9);task.cancel();}finally{f.restore()}
});


test('editing replaces its original bay index for dialog, property and drag checks instead of double-counting the old platform',async()=>{
 const f=ui(),oldG=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{const seen=[];f.app.scene={bayWindowConflicts:(_r,_o,index)=>{seen.push(index);return index===0?[]:[{label:'Original platform counted twice'}]},previewOpening(){}};
 const task=openOpeningEditor({app:f.app,roomId:'synthetic_room',index:0}),d=f.dialog;assert.equal(seen.at(-1),0);d.querySelector('[data-bay-depth]').onchange({target:{value:'.25'}});assert.equal(d.querySelector('[type=submit]').disabled,false);assert.equal(seen.at(-1),0);await d.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.calls.length,1);assert.equal(seen.at(-1),0);
 f.app.selected={type:'room',id:'synthetic_room',openingIndex:0};assert.equal(applyOpeningPatch(f.app,{bay:{sill:.45,depth:.2}}),true);assert.equal(seen.at(-1),0);
 const event=(phase,x)=>({phase,point:{x,z:0},hit:{type:'openingHandle',id:'synthetic_room',openingIndex:0,handle:'body'}});handleOpeningDrag(f.app,event('start',4));handleOpeningDrag(f.app,event('end',4.1));assert.equal(f.app.openingDrag,null);assert.ok(f.app.layout.rooms[0].openings[0].offset>.5);assert.equal(seen.at(-1),0);assert.ok(seen.every(index=>index===0));
 f.app.layout=layout();const adding=openOpeningEditor({app:f.app,roomId:'synthetic_room'}),a=f.dialog;a.querySelector('[data-type]').onchange({target:{value:'glazing'}});a.querySelector('[data-bay-enabled]').onchange({target:{checked:true}});assert.equal(seen.at(-1),undefined);assert.equal(a.querySelector('[type=submit]').disabled,true);adding.cancel();
 }finally{f.restore();globalThis.HomeLayout=oldG}
});
