import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),model=require('../device-model');
function controller(mode,{throws=false}={}){
 const events=[],device={entity_id:'light.synthetic_analytics',state:'off',attributes:{friendly_name:'Synthetic private name',supported_color_modes:['onoff']}},document={body:{},activeElement:null,addEventListener(){}},window={DeviceModel:model,HomeSenseAnalytics:{track:(...args)=>{if(throws)throw Error('Synthetic analytics failure');events.push(args);}}};
 const sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]};
 vm.runInNewContext(fs.readFileSync(new URL('../device-controls.js',import.meta.url),'utf8'),{window,document,setTimeout,clearTimeout,AbortController});
 let calls=0;
 const controls=window.DeviceControls.create({getDevices:()=>[device],request:async()=>{calls++;if(mode==='rejected')throw Object.assign(Error('Synthetic private message'),{status:403});if(mode==='uncertain')throw Error('Synthetic private network URL');return {ok:true};},refresh:async()=>{if(mode==='confirmed')device.state='on';},wait:async()=>{},onToast(){},sheet,dialog:{open:false,addEventListener(){}}});
 return {controls,events,device,calls:()=>calls};
}
for(const outcome of ['confirmed','accepted','rejected','uncertain'])test('one safe terminal event for '+outcome+' device command',async()=>{
 const f=controller(outcome);await f.controls.quickAction(f.device.entity_id,'power');
 assert.equal(f.calls(),1);assert.equal(f.events.length,1);assert.equal(f.events[0][0],'device_command');
 assert.equal(f.events[0][1].outcome,outcome);assert.equal(f.events[0][1].control_action,'power');assert.equal(f.events[0][1].control_surface,'shared_controls');assert.equal(f.events[0][1].device_type,'light');
 assert.deepEqual(Object.keys(f.events[0][1]).sort(),['control_action','control_surface','device_type','duration_ms','outcome']);
 assert.doesNotMatch(JSON.stringify(f.events),/synthetic_analytics|private|entity_id/);
});
test('analytics failures cannot change device control completion',async()=>{
 const f=controller('confirmed',{throws:true});await f.controls.quickAction(f.device.entity_id,'power');assert.equal(f.calls(),1);assert.equal(f.controls.result(f.device.entity_id).phase,'confirmed');
});
test('unavailable actions do not emit attempts',async()=>{
 const f=controller('confirmed');f.device.state='unavailable';await f.controls.quickAction(f.device.entity_id,'power');assert.equal(f.calls(),0);assert.equal(f.events.length,0);
});
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
for(const ok of [true,false])test('layout persistence outcome excludes body and URL on '+(ok?'success':'failure'),async()=>{
 const events=[],ctx=vm.createContext({HomeLayout:{},HomeSenseAnalytics:{track:(...args)=>events.push(args)},AbortController,setTimeout,clearTimeout,Blob,location:{},fetch:async()=>({ok,status:ok?200:409,json:async()=>({error:'Synthetic private error',rooms:[{name:'Synthetic household room'}]})})});
 vm.runInContext(source+'\nglobalThis.App=Home3DApp;',ctx);
 const app=Object.create(ctx.App.prototype);
 if(ok)await app.api('/api/home3d/layout',{method:'PUT',body:'Synthetic private layout'});else await assert.rejects(app.api('/api/home3d/layout',{method:'PUT',body:'Synthetic private layout'}));
 assert.equal(events.length,1);assert.equal(events[0][0],'layout_save');assert.equal(events[0][1].outcome,ok?'success':'failure');assert.deepEqual(Object.keys(events[0][1]).sort(),['duration_ms','outcome']);
 await app.api('/api/home3d/catalog').catch(()=>{});assert.equal(events.length,1,'catalog polling never emits layout events');
 await app.api('/api/home3d/schemes',{method:'POST',body:'Synthetic new layout'}).catch(()=>{});assert.equal(events.length,2,'save as a new scheme uses the same persistence metric');
 await app.api('/api/home3d/schemes/synthetic/activate',{method:'POST'}).catch(()=>{});assert.equal(events.length,2,'activation is not a layout save');
});
function taskRequestFixture(kind,mode){
 const events=[],ctx=vm.createContext({Date,AbortSignal,location:{},HomeSenseAnalytics:{track:(...args)=>events.push(args)},fetch:async()=>{if(mode==='network')throw Error('Synthetic private address');return {ok:mode==='success',status:mode==='server'?503:mode==='success'?200:403,json:async()=>({error:'Synthetic private device name'})};}});
 if(kind==='automation'){
  const src=fs.readFileSync(new URL('../automation-workspace.js',import.meta.url),'utf8');
  const request=src.slice(src.indexOf('  async function request('),src.indexOf('  function create('));
  vm.runInContext("const trackProduct=(name,params)=>{try{globalThis.HomeSenseAnalytics?.track?.(name,params);}catch{}};"+request+'\nglobalThis.request=request;',ctx);
 }else{
  const src=fs.readFileSync(new URL('../space-management.js',import.meta.url),'utf8');
  vm.runInContext('const root=globalThis;'+src.slice(src.indexOf('  async function request('),src.indexOf('  const task ='))+'\nglobalThis.request=request;',ctx);
 }
 return {ctx,events};
}
for(const kind of ['automation','space_setup'])for(const [mode,outcome] of [['success','success'],['rejected','failure'],['server','uncertain'],['network','uncertain']])test(kind+' records one terminal '+outcome+' result without payloads',async()=>{
 const f=taskRequestFixture(kind,mode),request=kind==='automation'?()=>f.ctx.request('/synthetic-definition',{method:'PUT',body:{intent:'Synthetic private intent'}}):()=>f.ctx.request('/api/spaces',{name:'Synthetic private name'});
 if(mode==='success')await request();else await assert.rejects(request());
 assert.deepEqual(f.events.map(e=>e[0]),['task_start','task_result']);assert.equal(f.events[1][1].outcome,outcome);assert.equal(f.events[1][1].task,kind);assert.doesNotMatch(JSON.stringify(f.events),/private|intent|address|definition/);
});
test('reads and compile/preview requests never count saved product tasks',async()=>{
 const a=taskRequestFixture('automation','success');await a.ctx.request('');await a.ctx.request('/compile',{method:'POST',body:{intent:'Synthetic'}});assert.equal(a.events.length,0);
 const s=taskRequestFixture('space_setup','success');await s.ctx.request('/api/spaces/sources');await s.ctx.request('/api/spaces/sources/preview',{name:'Synthetic'});assert.equal(s.events.length,0);
});
