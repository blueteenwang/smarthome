import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomScanView} from '../home3d/room-scan.mjs';

function fixture(t) {
  const previous={document:globalThis.document,HomeUI:globalThis.HomeUI,fetch:globalThis.fetch};
  t.after(()=>Object.assign(globalThis,previous));globalThis.document={hidden:false};
  const nodes=new Map(),calls=[],file={name:'synthetic.glb',size:100};let busy=false;
  globalThis.HomeUI={busy(_d,value){busy=value;calls.push(['busy',value]);},close(){assert.equal(busy,false);calls.push(['close']);},error(_d,message){calls.push(['error',message]);}};
  const view=Object.assign(Object.create(RoomScanView.prototype),{rx:{active:true,mode:'scan',roomId:'synthetic-a',app:{status:message=>calls.push(['status',message])}},active:true,roomId:'synthetic-a',sequence:0,host:{hidden:false},dialog:{querySelector:()=>({files:[file]})},q(selector){if(!nodes.has(selector))nodes.set(selector,{});return nodes.get(selector);},read:async()=>({asset:null})});
  return {view,nodes,calls,file};
}
test('hidden or inactive scan mode makes no metadata or model request',async t=>{
  const {view}=fixture(t);let reads=0;view.read=async()=>{reads++;return {asset:null};};
  globalThis.document.hidden=true;await view.show('synthetic-a');globalThis.document.hidden=false;view.rx.active=false;await view.show('synthetic-a');view.rx.active=true;view.rx.mode='photo';await view.show('synthetic-a');assert.equal(reads,0);
});
test('concurrent reads are deduplicated and a retired room response cannot paint another room',async t=>{
  const {view,nodes}=fixture(t);const resolvers=[];view.read=()=>new Promise(resolve=>resolvers.push(resolve));
  const first=view.show('synthetic-a');await view.show('synthetic-a');assert.equal(resolvers.length,1);
  view.rx.roomId='synthetic-b';const next=view.show('synthetic-b');assert.equal(resolvers.length,2);
  resolvers[1]({asset:null,stale:true});await next;const status=nodes.get('[data-scan-status]').textContent;
  resolvers[0]({asset:null});await first;assert.equal(nodes.get('[data-scan-status]').textContent,status);assert.match(status,/来源已改变/);
});
test('load failure exposes retry, and leaving releases resources before return reloads',async t=>{
  const {view,nodes}=fixture(t);view.read=async()=>{throw Error('synthetic offline');};await view.show('synthetic-a');assert.equal(nodes.get('[data-scan-retry]').hidden,false);
  let disposed=0,loads=0;view.viewer={setActive(){},dispose(){disposed++;}};view.setActive(false);assert.equal(disposed,1);assert.equal(view.viewer,null);
  view.show=async()=>{loads++;};view.setActive(true);assert.equal(loads,1);
});
test('successful import clears busy before closing and does not refresh another room',t=>{
  const {view,calls}=fixture(t);view.active=false;view.rx.app.status=()=>{};globalThis.HomeUI.busy(view.dialog,true);view.finishImport('synthetic-other');assert.deepEqual(calls.slice(-2),[['busy',false],['close']]);
});
test('lost upload response recovers only its request receipt without another PUT',async t=>{
  const {view,calls,file}=fixture(t);view.importRoom='synthetic-a';view.expected='none';view.active=false;let puts=0,id;
  globalThis.fetch=async(_url,options)=>{puts++;assert.equal(options.body,file);assert.equal(options.headers['If-Match'],'none');id=options.headers['X-Request-Id'];throw Error('synthetic lost response');};view.read=async()=>({asset:{requestId:id}});
  await view.upload();assert.equal(puts,1);assert.equal(calls.filter(row=>row[0]==='close').length,1);assert.equal(calls.filter(row=>row[0]==='error').length,0);
});
test('unknown upload outcome blocks blind resubmission and preserves the selected file',async t=>{
  const {view,calls}=fixture(t);view.importRoom='synthetic-a';view.expected='none';let puts=0;globalThis.fetch=async()=>{puts++;throw Error('synthetic offline');};view.read=async()=>{throw Error('synthetic still offline');};
  await view.upload();await view.upload();assert.equal(puts,1);assert.equal(view.uncertain,true);assert.equal(calls.some(row=>row[0]==='close'),false);assert.equal(view.dialog.querySelector().files[0].name,'synthetic.glb');
});
test('validation failure cannot upload or alter the current asset',async t=>{
  const {view,file}=fixture(t);view.expected='synthetic-old';file.name='synthetic.mp4';let sends=0;globalThis.fetch=()=>{sends++;};await view.upload();assert.equal(sends,0);assert.equal(view.expected,'synthetic-old');
});
