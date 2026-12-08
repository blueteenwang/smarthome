import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import DeviceModel from '../device-model.js';

// Exercise the production 3D event bridge and shared controller together, with no HTTP server.
function integration(devices) {
 const requests=[],pending=[],results=[],listeners=new Map();
 const document={addEventListener(){},body:{},activeElement:null};
 const window={DeviceModel,addEventListener:(name,callback)=>listeners.set(name,callback)};
 const sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]};
 const context=vm.createContext({window,document,DeviceModel,setTimeout,state:{devices}});
 vm.runInContext(fs.readFileSync(new URL('../device-controls.js',import.meta.url),'utf8'),context);
 const controls=window.DeviceControls.create({getDevices:()=>devices,sheet,dialog:{open:false,addEventListener(){}},wait:async()=>{},onToast(){},onResult:(...args)=>results.push(args),request:async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});return {ok:true}},refresh:async id=>{const d=devices.find(d=>d.entity_id===id),sent=requests.at(-1)?.body;if(sent?.entity_id===id&&sent.temperature!==undefined)d.attributes.temperature=sent.temperature;}});
 context.quickDevice=(...args)=>pending.push(controls.quickAction(...args));
 context.toggleDevice=(...args)=>pending.push(controls.toggle(...args));
 context.openDevice=()=>results.push(['details']);
 const source=fs.readFileSync(new URL('../ui-integration.js',import.meta.url),'utf8');
 vm.runInContext(source.slice(source.lastIndexOf('window.addEventListener("homesense-home3d-control"')),context);
 return {requests,results,async send(detail){listeners.get('homesense-home3d-control')({detail});await Promise.all(pending.splice(0));}};
}
const climate=()=>({entity_id:'climate.fixture',state:'cool',attributes:{supported_features:1,temperature:22,target_temp_step:.5,min_temp:16,max_temp:30}});
test('3D numeric target action reaches the existing controller route without coercion or extra model calls',async()=>{
 const device=climate(),f=integration([device]);
 await f.send({device,intent:'action',action:{key:'temperature',value:22.5}});
 assert.deepEqual(f.requests,[{path:'/api/ha/services/climate/set_temperature',body:{entity_id:'climate.fixture',temperature:22.5}}]);
 assert.equal(f.results.at(-1)[2],'confirmed');
});
test('3D bridge cannot turn an arbitrary service, unsafe switch or malformed target into a quick command',async()=>{
 const device=climate(),switchDevice={entity_id:'switch.fixture',state:'on',attributes:{friendly_name:'演示灯'}};
 const f=integration([device,switchDevice]);
 for(const action of [{key:'temperature',value:'22.5'},{key:'temperature',value:30},{key:'force_on'},{key:'service',value:'turn_off'}])await f.send({device,intent:'action',action});
 await f.send({device:switchDevice,intent:'action',action:{key:'power'}});
 assert.equal(f.requests.length,0);assert.ok(f.results.every(result=>result[2]==='warning'));
});
test('late 3D state cannot override newer unknown state to enable a quick device action',async()=>{
 const stale={entity_id:'light.fixture',state:'on',last_updated:'2026-01-01T00:00:01Z',attributes:{}};
 const f=integration([{...stale,state:'unknown',last_updated:'2026-01-01T00:00:02Z'}]);
 await f.send({device:stale,intent:'action',action:{key:'power'}});
 assert.equal(f.requests.length,0);assert.equal(f.results.at(-1)[2],'warning');
});
