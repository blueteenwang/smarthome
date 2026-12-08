import test from 'node:test';import assert from 'node:assert/strict';
import {createImportReview,openLayoutImport} from '../home3d/layout-transfer-dialog.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('selecting and cancelling only reviews locally; confirmation is the only apply path',async()=>{
 let applied=0;const data={layout:{name:'Synthetic room'},summary:{rooms:1},warnings:[]};const task=createImportReview({parseFile:async()=>data,apply:async()=>{applied++;}});
 assert.equal(await task.confirm(),false);await task.select({name:'synthetic.json'});assert.equal(task.getState().phase,'ready');assert.equal(applied,0);task.reset();assert.equal(applied,0);assert.equal(await task.confirm(),false);
 await task.select({name:'synthetic.json'});assert.equal(await task.confirm(),true);assert.equal(applied,1);assert.equal(await task.confirm(),false);
});
test('late parse completion cannot replace a new selection or restore a closed review',async()=>{
 const first=deferred(),second=deferred();let n=0;const task=createImportReview({parseFile:()=>++n===1?first.promise:second.promise,apply:()=>assert.fail('no confirmation')});
 const a=task.select({name:'old.json'}),b=task.select({name:'new.json'});second.resolve({layout:{name:'new'}});await b;first.resolve({layout:{name:'old'}});await a;assert.equal(task.getState().payload.layout.name,'new');
 const third=deferred(),next=createImportReview({parseFile:()=>third.promise,apply:()=>assert.fail('closed')});const pending=next.select({name:'cancelled.json'});next.reset();third.resolve({layout:{}});assert.equal(await pending,false);assert.equal(next.getState().payload,null);
});
test('file validation failure retains review and a retry can succeed without applying',async()=>{
 let valid=false;const task=createImportReview({parseFile:async()=>{if(!valid)throw Error('Unsupported file');return {layout:{}};},apply:()=>assert.fail('must be explicit')});await task.select({name:'bad.json'});assert.equal(task.getState().phase,'error');assert.equal(task.getState().error,'Unsupported file');valid=true;await task.select({name:'good.json'});assert.equal(task.getState().phase,'ready');assert.equal(task.getState().error,'');
});
test('apply errors retain parsed payload for retry and duplicate confirmation is blocked',async()=>{
 const gate=deferred();let calls=0;const payload={layout:{}};const task=createImportReview({parseFile:async()=>payload,apply:async()=>{calls++;if(calls===1){await gate.promise;throw Error('Upload unavailable');}}});await task.select({name:'synthetic.json'});const first=task.confirm();assert.equal(await task.confirm(),false);gate.resolve();assert.equal(await first,false);assert.equal(task.getState().payload,payload);assert.match(task.getState().error,/Upload unavailable/);assert.equal(await task.confirm(),true);assert.equal(calls,2);
});
test('closed apply has an explicit invalidation predicate and never produces a receipt',async()=>{
 const gate=deferred();let isCurrent;const task=createImportReview({parseFile:async()=>({layout:{}}),apply:async(_payload,context)=>{isCurrent=context.isCurrent;await gate.promise;return isCurrent();}});await task.select({name:'synthetic.json'});const result=task.confirm();assert.equal(isCurrent(),true);task.reset();assert.equal(isCurrent(),false);gate.resolve();assert.equal(await result,false);assert.equal(task.getState().phase,'idle');
});

function fixture(){
 const nodes=new Map(),listeners=new Map();let registered=false;
 const doc={createElement:tag=>tag==='dialog'?dialog:{style:{},textContent:'',append(){}}};
 const node=key=>{if(!nodes.has(key))nodes.set(key,{style:{},value:'',hidden:false,disabled:false,files:[],textContent:'',replaceChildren(){},append(){}});return nodes.get(key);};
 const dialog={ownerDocument:doc,style:{},dataset:{},open:false,setAttribute(){},querySelector:node,querySelectorAll:()=>[node('button'),node('input')],addEventListener:(name,fn)=>listeners.set(name,fn)};
 const app={root:{ownerDocument:doc,append(){}},dirty:false};
 const ui={open(d){registered=true;d.open=true;},busy(){assert.equal(registered,true,'busy requires registered shared dialog');},error(d,text){node('[data-dialog-error]').textContent=text;},close(d){d.open=false;listeners.get('close')?.();}};
 return {app,dialog,nodes,node,ui};
}
test('real dialog registers before rendering and reopening uses fresh parse/apply closures',async()=>{
 const f=fixture(),previous=globalThis.HomeUI;globalThis.HomeUI=f.ui;
 try{
  let first=0,second=0;const controller=openLayoutImport({app:f.app,parseFile:async()=>({layout:{name:'first'},summary:{rooms:1,devices:2,furniture:3},warnings:['Synthetic external photo omitted']}),apply:async()=>{first++;}});
  await controller.review.select({name:'synthetic-a.json'});assert.match(f.node('[data-layout-import-counts]').textContent,/1 个空间/);assert.equal(first,0);controller.close();
  const reopened=openLayoutImport({app:f.app,parseFile:async()=>({layout:{name:'second'},summary:{rooms:2},warnings:[]}),apply:async payload=>{assert.equal(payload.layout.name,'second');second++;}});
  assert.equal(reopened,controller);await controller.review.select({name:'synthetic-b.json'});await controller.review.confirm();assert.equal(first,0);assert.equal(second,1);
 }finally{globalThis.HomeUI=previous;}
});
