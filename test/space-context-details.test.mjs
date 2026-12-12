import test from 'node:test';
import assert from 'node:assert/strict';
import {HouseholdContextView,roomBasisSignature} from '../home3d/household-context.mjs';

function fixture(t){
  const original=globalThis.document,nodes=new Map();
  function element(){return {ownerDocument:{createElement:()=>element()},open:false,hidden:false,textContent:'',value:'',dataset:{},children:[],listeners:new Map(),append(...items){this.children.push(...items);},prepend(...items){this.children.unshift(...items);},insertBefore(item,before){const index=this.children.indexOf(before);this.children.splice(index<0?this.children.length:index,0,item);},setAttribute(name,value){this[name]=String(value);},replaceChildren(){this.children=[];},addEventListener(type,callback){this.listeners.set(type,callback);},querySelector(selector){return nodes.get(selector);},set innerHTML(html){this.html=html;for(const match of html.matchAll(/<\w+\b[^>]*\b(data-h[cam]-[\w-]+)[^>]*>/g)){const node=element();node.hidden=/\shidden(?:\s|>)/.test(match[0]);nodes.set('['+match[1]+']',node);}},get innerHTML(){return this.html;}};}
  nodes.set('.hc-insights-body',element());
  globalThis.document={hidden:false,createElement:element};
  const rooms=[{id:'synthetic-room',spaceId:'synthetic-area'}],calls=[];
  const app={active:true,edit:false,dirty:false,layout:{rooms},saved:{revision:1,rooms:structuredClone(rooms)},api:async(path,options)=>{calls.push({path,options});return {rooms:[]};}};
  const view=new HouseholdContextView(app,{after(){}});view.roomId=rooms[0].id;
  view.state={rooms:[{...rooms[0],devices:[],recentChanges:[]}],connection:{state:'online'}};view.checkedAt=Date.now();
  t.after(()=>{clearTimeout(view.timer);clearTimeout(view.basisExpiryTimer);clearTimeout(view.planExpiryTimer);view.basisController?.abort();view.planController?.abort();view.handoffController?.abort();globalThis.document=original;});
  return {view,nodes,calls,close(){view.details.open=false;view.details.listeners.get('toggle')();}};
}
function packet(){return {schemaVersion:1,mode:'observe',executable:false,scope:{roomId:'synthetic-room',spaceId:'synthetic-area'},contextId:'synthetic-context',generatedAt:Date.now(),expiresAt:Date.now()+30000,summary:{headline:'示例依据',lines:[]},readiness:{status:'ready',gaps:[]}};}

test('space insights start closed, with device diagnostics inside and current status outside',t=>{
  const {view,calls}=fixture(t);view.render();
  assert.equal(view.details.open,false);
  const html=view.host.innerHTML,outer=html.indexOf('data-hc-insights');
  assert.ok(html.indexOf('data-hc-occupancy')<outer);
  for(const attr of ['data-hc-devices','data-hc-events','data-hc-basis','data-hc-plan'])assert.ok(html.indexOf(attr)>outer);
  assert.equal(calls.length,0);
});

test('expanding insights never generates a plan or model request and nested reads remain lazy',async t=>{
  const {view,calls}=fixture(t);view.details.open=true;view.details.listeners.get('toggle')();view.render();view.tick();
  assert.equal(calls.length,0);
  view.q('[data-hc-basis]').open=true;view.app.api=async(path,options)=>{calls.push({path,options});return packet();};
  await view.loadBasis();assert.equal(calls.length,1);assert.ok(view.basis);
});

test('closing all insights aborts a basis read, rejects its late response and reopening stays lazy',async t=>{
  const {view,close}=fixture(t);view.details.open=true;view.q('[data-hc-basis]').open=true;
  let release,signal,reads=0;view.app.api=async(path,options)=>{reads++;signal=options.signal;return new Promise(resolve=>release=resolve);};
  const pending=view.loadBasis();close();assert.equal(signal.aborted,true);assert.equal(view.q('[data-hc-basis]').open,false);
  release(packet());await pending;assert.equal(view.basis,null);
  view.details.open=true;view.details.listeners.get('toggle')();view.render();await view.loadBasis();assert.equal(reads,1);
});

test('closed parent prevents basis, plan and handoff requests even if a child is opened',async t=>{
  const {view,calls}=fixture(t);view.q('[data-hc-basis]').open=true;view.q('[data-hc-plan]').open=true;
  await view.loadBasis();await view.loadPlan();await view.loadHandoff();assert.equal(calls.length,0);
});

test('closing insights retains a visible route to check a submitted automation request',t=>{
  const {view,close}=fixture(t);view.details.open=true;view.q('[data-hc-plan]').open=true;
  const controller=new AbortController();view.handoffController=controller;view.handoffSubmitted=true;view.handoffLoading=true;
  close();assert.equal(controller.signal.aborted,true);assert.equal(view.handoffInterrupted,true);
  assert.equal(view.q('[data-hc-plan]').open,false);assert.equal(view.q('[data-hc-interrupted]').hidden,false);
  assert.equal(view.q('[data-hc-interrupted-history]').hidden,false);assert.match(view.q('[data-hc-interrupted-message]').textContent,/运行记录核对/);
  view.tick();assert.equal(view.q('[data-hc-interrupted]').hidden,false);
});

test('closing insights during model generation keeps its possible cost visible',t=>{
  const {view,close}=fixture(t);view.details.open=true;view.q('[data-hc-plan]').open=true;
  view.planLoading=true;view.planProviderRequested='model';const controller=new AbortController();view.planController=controller;
  close();assert.equal(controller.signal.aborted,true);assert.equal(view.planModelUncertain,true);
  assert.equal(view.q('[data-hc-interrupted]').hidden,false);assert.match(view.q('[data-hc-interrupted-message]').textContent,/可能产生费用/);
});

test('changing rooms or leaving the page closes insights without triggering requests',t=>{
  const {view,calls}=fixture(t);view.details.open=true;view.selectRoom('synthetic-other');assert.equal(view.details.open,false);
  clearTimeout(view.timer);view.timer=null;view.details.open=true;view.setActive(false);assert.equal(view.details.open,false);assert.equal(calls.length,0);
});

// Browsers queue native details toggle events: child and parent closures may run
// after the room/page transition already reset the in-flight model request.
test('queued parent and child toggle events preserve cancelled model cost uncertainty',t=>{
  for(const transition of ['close','room','inactive']){
    const {view,close}=fixture(t);view.details.open=true;view.q('[data-hc-plan]').open=true;
    view.planLoading=true;view.planProviderRequested='model';view.planController=new AbortController();
    if(transition==='close')close();
    else if(transition==='room')view.selectRoom('synthetic-other');
    else view.setActive(false);
    view.details.listeners.get('toggle')();view.q('[data-hc-plan]').listeners.get('toggle')();
    assert.equal(view.planModelUncertain,true,transition);
    assert.equal(view.q('[data-hc-interrupted]').hidden,false,transition);
    assert.match(view.q('[data-hc-interrupted-message]').textContent,/可能产生费用/,transition);
  }
});


test('closing insights while handoff confirmation is pending sends no automation request',async t=>{
  const {view,calls,close}=fixture(t),original=globalThis.HomeUI;let consent;
  t.after(()=>{globalThis.HomeUI=original;});globalThis.HomeUI={confirm:()=>new Promise(resolve=>consent=resolve)};
  view.details.open=true;view.q('[data-hc-plan]').open=true;
  view.plan={executable:false,expiresAt:Date.now()+30000,provider:{kind:'local',status:'local',modelEligible:false},budget:{modelCalls:0},steps:[],blockers:[],gaps:[],handoff:{status:'eligible',receiptId:'synthetic-receipt',expiresAt:Date.now()+30000}};
  view.planKeyRead=view.basisKey();view.planSemanticRead=roomBasisSignature(view.state,view.roomId);
  const pending=view.loadHandoff();assert.equal(view.handoffConfirming,true);close();consent(true);await pending;
  assert.equal(calls.length,0);assert.equal(view.plan,null);assert.equal(view.handoffConfirming,false);
});
