import test from 'node:test';import assert from 'node:assert/strict';
import {mountPlanReviewCanvas} from '../home3d/plan-review-canvas.mjs';
import {LocalPlanReview} from '../home3d/local-plan-review.mjs';
function element(tag='svg'){
 const listeners=new Map(),attrs=new Map(),node={tag,style:{},children:[],dataset:{},listeners,
 append(...children){for(const c of children){c.parentElement=this;this.children.push(c)}},replaceChildren(...children){this.children=[];this.append(...children)},
 setAttribute(k,v){attrs.set(k,String(v));if(k==='data-candidate-id')this.dataset.candidateId=String(v)},getAttribute:k=>attrs.get(k)??null,
 addEventListener(k,fn){if(!listeners.has(k))listeners.set(k,new Set());listeners.get(k).add(fn)},removeEventListener(k,fn){listeners.get(k)?.delete(fn)},
 contains(child){return child===this||this.children.some(c=>c.contains(child))},closest(selector){if(selector==='[data-candidate-id]'&&this.getAttribute('data-candidate-id'))return this;return this.parentElement?.closest(selector)||null},
 getBoundingClientRect:()=>({left:10,top:20,width:400,height:300}),setPointerCapture(){},releasePointerCapture(){},focus(){this.focused=true},
 querySelectorAll(selector){return this.children.flatMap(c=>[...(selector==='polygon'&&c.tag==='polygon'?[c]:[]),...c.querySelectorAll(selector)])},
 emit(type,patch={}){let prevented=false;const event={target:this,button:0,pointerId:1,isPrimary:true,clientX:100,clientY:100,key:'',preventDefault(){prevented=true},stopPropagation(){},...patch};for(const fn of [...listeners.get(type)||[]])fn(event);return{event,prevented}},};
 return node;
}
const square=(x,z,size)=>[{x,z},{x:x+size,z},{x:x+size,z:z+size},{x,z:z+size}];
function fixture(){
 const svg=element(),p=element('polygon'),child=element('polygon'),disabled=element('polygon');svg.setAttribute('viewBox','0 0 200 150');p.setAttribute('data-candidate-id','parent');child.setAttribute('data-candidate-id','child');disabled.setAttribute('data-candidate-id','disabled');svg.append(p,child,disabled);
 const rows=[{id:'parent',points:square(5,5,100),conflictsWith:['child']},{id:'child',points:square(20,20,20),conflictsWith:['parent']},{id:'disabled',points:square(120,5,30),conflictsWith:[],disabled:true}],task={id:'task-a',candidates:rows,selected:new Set(['parent'])},errors=[],view=Object.create(LocalPlanReview.prototype);view.task=task;view.ui={error(_d,text){errors.push(text)}};view.dialog={};view.render=()=>{};view.inputs=new Map();let live=true,changed=0,chosen=0;
 const canvas=mountPlanReviewCanvas({svg,taskId:task,isCurrent:id=>live&&view.task===id,choose:(id,value)=>{chosen++;return view.choose(id,value)},isSelected:id=>view.task.selected.has(id),onViewChange:()=>changed++});
 return{svg,p,child,disabled,view,task,canvas,errors,get changed(){return changed},get chosen(){return chosen},expire(){live=false}};
}
test('canvas activation delegates to the real conflict, disabled and busy selection contract',()=>{
 const f=fixture();f.svg.emit('click',{target:f.child});assert.deepEqual([...f.task.selected],['parent']);assert.match(f.errors.at(-1),/先取消/);
 f.svg.emit('click',{target:f.p});assert.equal(f.task.selected.size,0);f.svg.emit('click',{target:f.child});assert.deepEqual([...f.task.selected],['child']);
 f.svg.emit('click',{target:f.disabled});assert.deepEqual([...f.task.selected],['child']);f.view.busy=true;f.svg.emit('click',{target:f.child});assert.deepEqual([...f.task.selected],['child']);assert.ok(f.chosen>=4);f.canvas.dispose();
});
test('expired tasks and detached polygon targets cannot change current selections',()=>{
 const f=fixture(),outside=element('polygon');outside.setAttribute('data-candidate-id','parent');f.svg.emit('click',{target:outside});assert.equal(f.chosen,0);f.expire();f.svg.emit('click',{target:f.p});f.svg.emit('keydown',{target:f.p,key:'Enter'});assert.equal(f.chosen,0);assert.deepEqual([...f.task.selected],['parent']);f.canvas.dispose();
});
test('keyboard activation preserves the same selection checks and ignores unrelated keys',()=>{
 const f=fixture();f.svg.emit('keydown',{target:f.p,key:'ArrowRight'});assert.equal(f.chosen,0);f.svg.emit('keydown',{target:f.child,key:'Enter'});assert.deepEqual([...f.task.selected],['parent']);f.svg.emit('keydown',{target:f.p,key:' '});assert.equal(f.task.selected.size,0);f.canvas.dispose();
});
test('a pan or cancelled pointer gesture cannot accidentally select its starting polygon',()=>{
 for(const ending of ['pointerup','pointercancel']){const f=fixture();f.svg.emit('pointerdown',{target:f.p,clientX:50,clientY:60});f.svg.emit('pointermove',{target:f.p,clientX:105,clientY:85});f.svg.emit(ending,{target:f.p,clientX:105,clientY:85});f.svg.emit('click',{target:f.p});assert.equal(f.chosen,0);assert.deepEqual([...f.task.selected],['parent']);f.canvas.dispose();}
});
test('fit, zoom and disposal never mutate candidate geometry or layout selection',()=>{
 const f=fixture(),before=structuredClone(f.task.candidates),initial=f.svg.getAttribute('viewBox');f.canvas.zoomIn();assert.notEqual(f.svg.getAttribute('viewBox'),initial);f.canvas.zoomOut();f.canvas.fit();assert.equal(f.svg.getAttribute('viewBox'),initial);assert.deepEqual(f.task.candidates,before);assert.deepEqual([...f.task.selected],['parent']);assert.ok(f.changed>=2);f.canvas.dispose();const count=f.changed;f.svg.emit('wheel',{deltaY:-100,ctrlKey:true});f.svg.emit('click',{target:f.p});assert.equal(f.chosen,0);assert.equal(f.changed,count);
});
function rendered(t,imageUrl){
 const previous=globalThis.document;globalThis.document={createElement:tag=>element(tag),createElementNS:(_ns,tag)=>element(tag)};t.after(()=>{globalThis.document=previous});
 const f=fixture(),host=element('figure');f.task.generation=1;f.task.preview={width:200,height:150,imageUrl};f.view.q=()=>host;f.view.render=()=>f.view.syncPreview(f.view.task);f.view.renderPreview(f.task);f.canvas.dispose();t.after(()=>f.view.previewCanvas?.dispose());return{...f,host,svg:host.children.find(n=>n.tag==='svg')};
}
test('real review SVG offers keyboard checkboxes with names, selected state and disabled state',t=>{
 const f=rendered(t,'/api/home3d/plan/synthetic-image'),polygons=f.svg.querySelectorAll('polygon');assert.equal(polygons.length,3);assert.equal(f.svg.getAttribute('role'),'group');
 for(const p of polygons){assert.equal(p.getAttribute('role'),'checkbox');assert.equal(p.getAttribute('tabindex'),'0');assert.match(p.getAttribute('aria-label'),/轮廓/);assert.ok(['true','false'].includes(p.getAttribute('aria-checked')));}
 assert.equal(polygons[0].getAttribute('aria-checked'),'true');assert.equal(polygons[2].getAttribute('aria-disabled'),'true');f.svg.emit('keydown',{target:polygons[0],key:'Enter'});assert.equal(f.task.selected.has('parent'),false);assert.equal(polygons[0].getAttribute('aria-checked'),'false');
 f.view.busy=true;f.view.syncPreview(f.task);assert.ok(polygons.every(p=>p.getAttribute('aria-disabled')==='true'));f.svg.emit('click',{target:polygons[1]});assert.equal(f.task.selected.size,0);
 const labels=f.host.children.find(n=>n.tag==='div').children.map(n=>n.getAttribute('aria-label'));assert.deepEqual(labels,['放大图纸','缩小图纸','适合候选空间','查看整张图纸']);
});
test('rendering preserves the existing same-origin image restriction and rejects remote, inline and query sources',t=>{
 const valid=rendered(t,'/api/home3d/plans/synthetic-image');assert.equal(valid.svg.children.find(n=>n.tag==='image').getAttribute('href'),'/api/home3d/plans/synthetic-image');
 for(const imageUrl of ['https://image.example.invalid/plan.png','//image.example.invalid/p','data:image/svg+xml,<svg/>','javascript:alert(1)','/api/home3d/plans/image?token=synthetic','/api/home3d/plans/image#fragment','/other/plan.png']){
  valid.view.previewCanvas.dispose();valid.view.previewTask=null;valid.task.preview.imageUrl=imageUrl;valid.view.renderPreview(valid.task);const svg=valid.host.children.find(n=>n.tag==='svg');assert.equal(svg.children.filter(n=>n.tag==='image').length,0,imageUrl);
 }
});
test('a rendered old task polygon cannot mutate a replacement task or its view',t=>{
 const f=rendered(t),oldSvg=f.svg,oldPolygon=oldSvg.querySelectorAll('polygon')[0],next={...f.task,generation:2,selected:new Set(['child'])};f.view.task=next;f.view.renderPreview(next);const before=f.host.children.find(n=>n.tag==='svg').getAttribute('viewBox');oldSvg.emit('click',{target:oldPolygon});oldSvg.emit('keydown',{target:oldPolygon,key:'Enter'});oldSvg.emit('wheel',{target:oldPolygon,ctrlKey:true,deltaY:-100});assert.deepEqual([...next.selected],['child']);assert.equal(f.host.children.find(n=>n.tag==='svg').getAttribute('viewBox'),before);
});
const viewBox=f=>f.svg.getAttribute('viewBox').split(/\s+/).map(Number);
function near(actual,expected){assert.equal(actual.length,expected.length);actual.forEach((n,i)=>assert.ok(Math.abs(n-expected[i])<1e-8,`${actual} != ${expected}`));}
function touch(f,type,id,x,y){return f.svg.emit(type,{target:f.p,pointerType:'touch',pointerId:id,isPrimary:id===1,clientX:x,clientY:y});}
test('touch taps use the real choose guards while a one-finger pan never selects',()=>{
 const f=fixture();touch(f,'pointerdown',1,100,100);touch(f,'pointerup',1,100,100);f.svg.emit('click',{target:f.child});assert.deepEqual([...f.task.selected],['parent']);assert.match(f.errors.at(-1),/先取消/);
 touch(f,'pointerdown',1,100,100);touch(f,'pointermove',1,140,120);near(viewBox(f),[-20,-10,200,150]);touch(f,'pointerup',1,140,120);const chosen=f.chosen;f.svg.emit('click',{target:f.p});assert.equal(f.chosen,chosen);assert.deepEqual([...f.task.selected],['parent']);f.canvas.dispose();
});
test('two-finger zoom keeps its midpoint anchored and supports midpoint translation',()=>{
 const f=fixture(),before=structuredClone(f.task.candidates);touch(f,'pointerdown',1,100,100);touch(f,'pointerdown',2,200,100);touch(f,'pointermove',1,50,100);touch(f,'pointermove',2,250,100);near(viewBox(f),[35,20,100,75]);
 touch(f,'pointermove',1,70,120);touch(f,'pointermove',2,270,120);near(viewBox(f),[30,15,100,75]);touch(f,'pointerup',2,270,120);touch(f,'pointerup',1,70,120);f.svg.emit('click',{target:f.p});assert.equal(f.chosen,0);assert.deepEqual(f.task.candidates,before);f.canvas.dispose();
});
test('touch pan and pinch honor a nonuniform sheared screen CTM',()=>{
 const f=fixture(),m={a:2,b:.3,c:.4,d:3,e:10,f:20},det=5.88;f.svg.getScreenCTM=()=>m;
 touch(f,'pointerdown',1,100,100);touch(f,'pointermove',1,140,120);near(viewBox(f),[-112/det,-28/det,200,150]);touch(f,'pointerup',1,140,120);f.canvas.fit();
 touch(f,'pointerdown',1,100,100);touch(f,'pointerdown',2,200,100);touch(f,'pointermove',1,50,100);touch(f,'pointermove',2,250,100);near(viewBox(f),[(3*140-.4*80)/det/2,(-.3*140+2*80)/det/2,100,75]);f.canvas.dispose();
});
test('pinch to one finger rebases without jumps and still suppresses selection',()=>{
 const f=fixture();touch(f,'pointerdown',1,100,100);touch(f,'pointerdown',2,200,100);touch(f,'pointermove',2,300,100);const before=viewBox(f);touch(f,'pointerup',2,300,100);touch(f,'pointermove',1,102,101);near(viewBox(f),before);touch(f,'pointermove',1,120,110);near(viewBox(f),[before[0]-5,before[1]-2.5,before[2],before[3]]);touch(f,'pointerup',1,120,110);f.svg.emit('click',{target:f.p});assert.equal(f.chosen,0);f.canvas.dispose();
});
test('third touch, cancellation and lost capture stop the entire gesture without choosing',()=>{
 for(const ending of ['third','pointercancel','lostpointercapture']){const f=fixture();touch(f,'pointerdown',1,100,100);touch(f,'pointerdown',2,200,100);touch(f,'pointermove',2,250,100);if(ending==='third')touch(f,'pointerdown',3,300,100);else if(ending==='lostpointercapture')f.svg.emit(ending,{target:f.svg,pointerType:'touch',pointerId:2});else touch(f,ending,2,250,100);const before=viewBox(f),changed=f.changed;
  touch(f,'pointermove',1,50,50);touch(f,'pointermove',2,300,50);touch(f,'pointerup',2,300,50);touch(f,'pointerup',1,50,50);f.svg.emit('click',{target:f.p});near(viewBox(f),before);assert.equal(f.changed,changed);assert.equal(f.chosen,0,ending);
  touch(f,'pointerdown',1,100,100);touch(f,'pointerup',1,100,100);f.svg.emit('click',{target:f.p});assert.equal(f.chosen,1);assert.equal(f.task.selected.size,0);f.canvas.dispose();
 }
});
test('implicit child capture transferring to SVG does not interrupt multi-step pan or pinch',()=>{
 for(const gesture of ['pan','pinch']){const f=fixture();touch(f,'pointerdown',1,100,100);
  if(gesture==='pan')touch(f,'pointermove',1,120,100);else{touch(f,'pointerdown',2,200,100);touch(f,'pointermove',2,220,100);}
  const before=viewBox(f);f.svg.emit('lostpointercapture',{target:f.p,pointerId:1,pointerType:'touch'});if(gesture==='pinch')f.svg.emit('lostpointercapture',{target:f.p,pointerId:2,pointerType:'touch'});
  if(gesture==='pan'){touch(f,'pointermove',1,160,120);near(viewBox(f),[-30,-10,200,150]);touch(f,'pointermove',1,180,140);near(viewBox(f),[-40,-20,200,150]);}else{touch(f,'pointermove',2,300,100);near(viewBox(f),[22.5,20,100,75]);touch(f,'pointermove',1,50,100);near(viewBox(f),[37,24,80,60]);}
  assert.notDeepEqual(viewBox(f),before);touch(f,'pointerup',2,300,100);touch(f,'pointerup',1,180,140);f.svg.emit('click',{target:f.p,detail:1,pointerType:'touch'});assert.equal(f.chosen,0);assert.deepEqual([...f.task.selected],['parent']);f.canvas.dispose();
 }
});
test('native up then leave for the ended finger does not cancel the remaining finger',()=>{
 const f=fixture();touch(f,'pointerdown',1,100,100);touch(f,'pointerdown',2,200,100);touch(f,'pointermove',2,300,100);touch(f,'pointerup',2,300,100);const before=viewBox(f);
 touch(f,'pointerleave',2,300,100);touch(f,'pointerleave',99,400,100);near(viewBox(f),before);touch(f,'pointermove',1,120,110);near(viewBox(f),[before[0]-5,before[1]-2.5,before[2],before[3]]);touch(f,'pointermove',1,140,120);near(viewBox(f),[before[0]-10,before[1]-5,before[2],before[3]]);
 touch(f,'pointerleave',1,140,120);const stopped=viewBox(f),changed=f.changed;touch(f,'pointermove',1,180,140);near(viewBox(f),stopped);assert.equal(f.changed,changed);f.svg.emit('click',{target:f.p,detail:1,pointerType:'touch'});assert.equal(f.chosen,0);f.canvas.dispose();
});
test('inactive, replaced and disposed tasks cannot continue a touch gesture',()=>{
 for(const ending of ['expire','replace','dispose']){const f=fixture();touch(f,'pointerdown',1,100,100);touch(f,'pointerdown',2,200,100);const before=viewBox(f),changed=f.changed;if(ending==='expire')f.expire();else if(ending==='replace')f.view.task={...f.task,selected:new Set(['child'])};else f.canvas.dispose();touch(f,'pointermove',1,50,50);touch(f,'pointermove',2,300,50);touch(f,'pointerup',1,50,50);f.svg.emit('click',{target:f.p});near(viewBox(f),before);assert.equal(f.changed,changed);assert.equal(f.chosen,0);f.canvas.dispose();}
});
test('touch handling is confined to SVG and ordinary page scrolling stays available',t=>{
 const originalDocument=globalThis.document,originalAdd=globalThis.addEventListener;let globalListeners=0;globalThis.document={addEventListener(){globalListeners++}};globalThis.addEventListener=()=>globalListeners++;t.after(()=>{globalThis.document=originalDocument;if(originalAdd===undefined)delete globalThis.addEventListener;else globalThis.addEventListener=originalAdd});
 const f=fixture(),outside=element('section');outside.style.touchAction='pan-y';assert.equal(f.svg.style.touchAction,'none');assert.equal(globalListeners,0);assert.equal(f.svg.emit('wheel',{deltaY:100}).prevented,false);assert.equal(outside.emit('pointermove',{pointerType:'touch'}).prevented,false);assert.equal(outside.emit('wheel',{deltaY:100}).prevented,false);assert.equal(outside.style.touchAction,'pan-y');f.canvas.dispose();assert.equal(f.svg.style.touchAction,'');assert.ok([...f.svg.listeners.values()].every(set=>set.size===0));assert.equal(globalListeners,0);
});
test('assistive activation without pointerdown remains usable after touch navigation',()=>{
 for(const gesture of ['pan','pinch']){const f=fixture();touch(f,'pointerdown',1,100,100);if(gesture==='pinch'){touch(f,'pointerdown',2,200,100);touch(f,'pointermove',2,250,100);touch(f,'pointerup',2,250,100);}else touch(f,'pointermove',1,140,120);touch(f,'pointerup',1,140,120);
  f.svg.emit('click',{target:f.p,detail:1});assert.equal(f.chosen,0);f.svg.emit('click',{target:f.p,detail:0});assert.equal(f.chosen,1,gesture);assert.equal(f.task.selected.size,0);f.svg.emit('click',{target:f.disabled,detail:0});assert.equal(f.task.selected.size,0);f.view.busy=true;f.svg.emit('click',{target:f.p,detail:0});assert.equal(f.task.selected.size,0);f.canvas.dispose();
 }
});
