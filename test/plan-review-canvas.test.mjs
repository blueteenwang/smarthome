import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPlanReviewCanvas} from '../home3d/plan-review-canvas.mjs';
function fixture({state,blocked=false,rect,ctm}={}){
 const listeners=new Map(),attrs=new Map([['viewBox','0 0 200 100']]),selected=new Set(),choices=[],views=[],captures=[];
 let task='first';const svg={style:{touchAction:'pan-y'},getAttribute:key=>attrs.get(key),setAttribute:(key,value)=>attrs.set(key,value),contains:node=>node===svg||node?.owner===svg,
  getScreenCTM:()=>ctm,getBoundingClientRect:()=>rect||({left:10,top:20,width:400,height:200}),addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name)},setPointerCapture:id=>captures.push(id),releasePointerCapture(){}};
 const polygon={owner:svg,dataset:{candidateId:'region-one'},getAttribute:key=>key==='data-candidate-id'?'region-one':null};polygon.closest=()=>polygon;
 const controller=mountPlanReviewCanvas({svg,taskId:'first',isCurrent:id=>id===task,choose:(id,value)=>{choices.push({id,value});if(!blocked){if(value)selected.add(id);else selected.delete(id);}},isSelected:id=>selected.has(id),viewState:state,onViewChange:value=>views.push(value)});
 const event=(name,patch={})=>{let prevented=false;const e={target:polygon,button:0,pointerId:1,isPrimary:true,clientX:110,clientY:70,preventDefault(){prevented=true},stopPropagation(){},...patch};listeners.get(name)?.(e);return{prevented};};
 return{controller,svg,polygon,listeners,attrs,selected,choices,views,captures,event,setTask:value=>task=value};
}
test('pointer and Enter/Space selection always request the canonical guard and never own selection',()=>{
 const f=fixture();f.event('click');f.event('keydown',{key:'Enter'});f.event('keydown',{key:' '});assert.deepEqual(f.choices,[{id:'region-one',value:true},{id:'region-one',value:false},{id:'region-one',value:true}]);
 f.event('keydown',{key:'Enter',repeat:true});f.event('keydown',{key:'Enter',isComposing:true});f.event('keydown',{key:'ArrowDown'});assert.equal(f.choices.length,3);
 const refused=fixture({blocked:true});refused.event('click');refused.event('click');assert.deepEqual(refused.choices.map(value=>value.value),[true,true]);assert.equal(refused.selected.size,0);
 f.event('click',{target:{dataset:{candidateId:'foreign'}}});assert.equal(f.choices.length,3);
});
test('zoom, pan, fit and re-mount retain only finite copied viewport state without changing selected candidates',()=>{
 const state={viewBox:[20,10,100,50]},f=fixture({state});assert.equal(f.attrs.get('viewBox'),'20 10 100 50');
 f.controller.zoomIn();assert.ok(state.viewBox[2]<100);const zoomed=[...state.viewBox];assert.deepEqual(f.views.at(-1).viewBox,zoomed);assert.notEqual(f.views.at(-1).viewBox,state.viewBox);
 const pointer={target:f.svg,clientX:110,clientY:70};f.event('pointerdown',pointer);f.event('pointermove',{...pointer,clientX:150,clientY:90});f.event('pointerup',{...pointer,clientX:150,clientY:90});
 assert.ok(state.viewBox[0]<zoomed[0]);assert.ok(state.viewBox[1]<zoomed[1]);assert.deepEqual(f.choices,[]);
 const second=fixture({state});assert.equal(second.attrs.get('viewBox'),state.viewBox.join(' '));
 second.controller.fit({viewBox:[-10,-5,400,200]});assert.equal(second.attrs.get('viewBox'),'-10 -5 400 200');second.controller.fit();assert.equal(second.attrs.get('viewBox'),'0 0 200 100');
 assert.equal(second.controller.fit({viewBox:[0,0,-1,10]}),false);assert.equal(second.attrs.get('viewBox'),'0 0 200 100');
});
test('a drag or multi-touch never leaks a selection click; a later intentional tap remains selectable',()=>{
 const f=fixture();f.event('pointerdown');f.event('pointermove',{clientX:145,clientY:90});f.event('pointerup');f.event('click');assert.deepEqual(f.choices,[]);
 f.event('pointerdown');f.event('pointerup');f.event('click');assert.equal(f.choices.length,1); f.event('pointerdown');f.event('pointerdown',{pointerId:2,isPrimary:false});f.event('pointerup',{pointerId:2});f.event('pointerup');f.event('click');assert.equal(f.choices.length,1);
});
test('ordinary page scrolling is not consumed; explicit pinch-wheel zoom does not alter selection',()=>{
 const f=fixture(),before=f.attrs.get('viewBox');assert.equal(f.event('wheel',{deltaY:100}).prevented,false);assert.equal(f.attrs.get('viewBox'),before);
 assert.equal(f.event('wheel',{deltaY:-100,ctrlKey:true}).prevented,true);assert.notEqual(f.attrs.get('viewBox'),before);assert.deepEqual(f.choices,[]);
});
test('old task callbacks and disposed SVG events cannot mutate a reopened task or its viewport',()=>{
 const state={viewBox:[0,0,200,100]},f=fixture({state}),oldClick=f.listeners.get('click'),oldMove=f.listeners.get('pointermove');
 f.event('pointerdown');f.setTask('second');const old=[...state.viewBox];oldClick({target:f.polygon,preventDefault(){},stopPropagation(){}});oldMove({pointerId:1,clientX:180,clientY:90});assert.deepEqual(f.choices,[]);assert.deepEqual(state.viewBox,old);assert.equal(f.controller.zoomIn(),false);
 f.setTask('first');f.controller.dispose();assert.equal(f.listeners.size,0);oldClick({target:f.polygon});assert.deepEqual(f.choices,[]);assert.equal(f.controller.fit(),false);assert.equal(f.svg.style.touchAction,'pan-y');
});


test('letterboxed meet viewports map pan and cursor zoom through the actual content rectangle',()=>{
 const rect={left:0,top:0,width:600,height:200},f=fixture({rect});
 f.event('pointerdown',{clientX:200,clientY:100});
 f.event('pointermove',{clientX:240,clientY:120});f.event('pointerup');
 assert.deepEqual(f.attrs.get('viewBox').split(' ').map(Number),[-20,-10,200,100],'content scale is 2px per world unit, not viewport width / viewBox width');
 f.controller.fit();
 f.event('wheel',{clientX:200,clientY:100,deltaY:-100,ctrlKey:true});
 const [x,z,w,h]=f.attrs.get('viewBox').split(' ').map(Number);
 assert.ok(Math.abs((50-x)/w-.25)<1e-10);assert.ok(Math.abs((50-z)/h-.5)<1e-10,'cursor anchor stays over the same world point');
});
test('an invertible screen CTM takes precedence and stays fixed for the duration of a drag',()=>{
 const f=fixture({rect:{left:0,top:0,width:600,height:200},ctm:{a:0,b:2,c:-2,d:0,e:500,f:100}});
 f.event('pointerdown',{clientX:400,clientY:200});f.event('pointermove',{clientX:380,clientY:240});f.event('pointerup');
 assert.deepEqual(f.attrs.get('viewBox').split(' ').map(Number),[-20,-10,200,100]);assert.deepEqual(f.choices,[]);
});
test('an ordinary pointer down/up/click keeps the polygon target and captures only when dragging really begins',()=>{
 const f=fixture();f.event('pointerdown');assert.deepEqual(f.captures,[]);f.event('pointerup');f.event('click');assert.equal(f.choices.length,1);
 f.event('pointerdown');f.event('pointermove',{clientX:113,clientY:72});assert.deepEqual(f.captures,[]);
 f.event('pointermove',{clientX:130,clientY:90});assert.deepEqual(f.captures,[1]);f.event('pointerup');f.event('click');assert.equal(f.choices.length,1,'the click synthesized after a real drag cannot toggle a polygon');
});

test('SVG owns touch gestures while the surrounding page is untouched and pinch keeps its world anchor',()=>{
 const f=fixture({rect:{left:0,top:0,width:400,height:200}});
 assert.equal(f.svg.style.touchAction,'none');
 f.event('pointerdown',{pointerId:1,pointerType:'touch',clientX:100,clientY:100});
 f.event('pointerdown',{pointerId:2,pointerType:'touch',isPrimary:false,clientX:300,clientY:100});
 f.event('pointermove',{pointerId:1,pointerType:'touch',clientX:50,clientY:100});
 f.event('pointermove',{pointerId:2,pointerType:'touch',clientX:350,clientY:100});
 const [x,y,w,h]=f.attrs.get('viewBox').split(' ').map(Number);
 assert.ok(Math.abs(w-200*2/3)<1e-9);assert.ok(Math.abs(h-100*2/3)<1e-9);
 assert.ok(Math.abs(x+w/2-100)<1e-9);assert.ok(Math.abs(y+h/2-50)<1e-9);
 f.event('pointerup',{pointerId:2});f.event('pointerup',{pointerId:1});f.event('click');assert.equal(f.choices.length,0);
 f.controller.dispose();assert.equal(f.svg.style.touchAction,'pan-y');
});
test('two-finger panning and transition back to one finger rebase without jumping or selecting',()=>{
 const f=fixture({rect:{left:0,top:0,width:400,height:200}});
 f.event('pointerdown',{pointerId:1,clientX:100,clientY:100});f.event('pointerdown',{pointerId:2,isPrimary:false,clientX:300,clientY:100});
 f.event('pointermove',{pointerId:1,clientX:140,clientY:120});f.event('pointermove',{pointerId:2,clientX:340,clientY:120});
 assert.deepEqual(f.attrs.get('viewBox').split(' ').map(Number),[-20,-10,200,100]);
 f.event('pointerup',{pointerId:2});assert.deepEqual(f.attrs.get('viewBox').split(' ').map(Number),[-20,-10,200,100]);
 f.event('pointermove',{pointerId:1,clientX:160,clientY:140}); assert.deepEqual(f.attrs.get('viewBox').split(' ').map(Number),[-30,-20,200,100]);
 f.event('pointerup',{pointerId:1});f.event('click');f.event('click');assert.equal(f.choices.length,0,'delayed synthetic clicks stay blocked until a fresh gesture');
 f.event('pointerdown',{pointerId:3,clientX:200,clientY:100});f.event('pointerup',{pointerId:3});f.event('click');assert.equal(f.choices.length,1);
});
test('third fingers, cancellation, leaving and expired tasks terminate touch motion without choosing a candidate',()=>{
 for(const stop of ['third','pointercancel','pointerleave','expired']){
  const f=fixture({rect:{left:0,top:0,width:400,height:200}});
  f.event('pointerdown',{pointerId:1,clientX:100,clientY:100});f.event('pointerdown',{pointerId:2,isPrimary:false,clientX:300,clientY:100});
  if(stop==='third')f.event('pointerdown',{pointerId:3,isPrimary:false,clientX:200,clientY:160});
  else if(stop==='expired')f.setTask('second');else f.event(stop,{pointerId:1});
  const stopped=f.attrs.get('viewBox');f.event('pointermove',{pointerId:2,clientX:400,clientY:180});f.event('pointerup',{pointerId:2});f.event('click');
  assert.equal(f.attrs.get('viewBox'),stopped,stop);assert.equal(f.choices.length,0,stop);
  f.controller.dispose();
 }
});
test('touch pinch shares the existing zoom bounds and never writes selection while held at a limit',()=>{
 const f=fixture({rect:{left:0,top:0,width:400,height:200}});
 f.event('pointerdown',{pointerId:1,clientX:190,clientY:100});f.event('pointerdown',{pointerId:2,isPrimary:false,clientX:210,clientY:100});
 f.event('pointermove',{pointerId:2,clientX:10000,clientY:100});assert.ok(Math.abs(Number(f.attrs.get('viewBox').split(' ')[2])-30)<1e-9);
 f.event('pointermove',{pointerId:2,clientX:192,clientY:100});assert.ok(Math.abs(Number(f.attrs.get('viewBox').split(' ')[2])-800)<1e-9);
 assert.equal(f.choices.length,0);
});

test('implicit polygon capture transfer does not interrupt subsequent pan or pinch moves',()=>{
 const f=fixture({rect:{left:0,top:0,width:400,height:200}});
 f.event('pointerdown',{clientX:100,clientY:100,pointerType:'touch'});
 f.event('pointermove',{clientX:120,clientY:100});
 f.event('lostpointercapture',{target:f.polygon});
 f.event('pointermove',{clientX:180,clientY:100});
 assert.equal(f.attrs.get('viewBox'),'-40 0 200 100','pan continues after implicit child capture loss');
 f.event('pointerup');f.event('click',{detail:1});assert.equal(f.choices.length,0);
 const g=fixture({rect:{left:0,top:0,width:400,height:200}});
 g.event('pointerdown',{pointerId:1,clientX:100,clientY:100,pointerType:'touch'});
 g.event('pointerdown',{pointerId:2,clientX:300,clientY:100,pointerType:'touch',isPrimary:false});
 g.event('lostpointercapture',{pointerId:1,target:g.polygon});
 g.event('lostpointercapture',{pointerId:2,target:g.polygon});
 g.event('pointermove',{pointerId:1,clientX:80,clientY:100});
 const firstWidth=Number(g.attrs.get('viewBox').split(' ')[2]);
 g.event('pointermove',{pointerId:2,clientX:360,clientY:100});
 assert.ok(Number(g.attrs.get('viewBox').split(' ')[2])<firstWidth,'pinch continues across multiple updates');
 const finalBox=g.attrs.get('viewBox');
 g.event('lostpointercapture',{target:g.svg,pointerId:2});
 g.event('pointermove',{pointerId:1,clientX:50,clientY:100});
 assert.equal(g.attrs.get('viewBox'),finalBox,'actual SVG capture loss still cancels');
 g.event('click',{detail:1});assert.equal(g.choices.length,0);
});

test('pointerleave from an ended finger does not cancel the remaining rebased finger',()=>{
 const f=fixture({rect:{left:0,top:0,width:400,height:200}});
 f.event('pointerdown',{pointerId:1,clientX:100,clientY:100,pointerType:'touch'});
 f.event('pointerdown',{pointerId:2,clientX:300,clientY:100,pointerType:'touch',isPrimary:false});
 f.event('pointermove',{pointerId:2,clientX:340,clientY:100});
 f.event('pointerup',{pointerId:2,clientX:340,clientY:100});
 const before=f.attrs.get('viewBox');
 f.event('pointerleave',{pointerId:2,pointerType:'touch'});
 f.event('pointerleave',{pointerId:999,pointerType:'touch'});
 f.event('pointermove',{pointerId:1,clientX:140,clientY:120});
 assert.notEqual(f.attrs.get('viewBox'),before,'remaining finger continues after ended finger leaves');
 const moved=f.attrs.get('viewBox');
 f.event('pointerleave',{pointerId:1,pointerType:'touch'});
 f.event('pointermove',{pointerId:1,clientX:180,clientY:140});
 assert.equal(f.attrs.get('viewBox'),moved,'active finger leaving still cancels');
 f.event('pointerup',{pointerId:1});f.event('click',{detail:1,pointerType:'touch'});
 assert.equal(f.choices.length,0);
});
