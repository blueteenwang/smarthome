import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  async initialize() {'),source.indexOf('\n  setupRoomPreview()'));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function harness(){
 const catalog=deferred(),layout=deferred(),frames=[],calls=[];
 const initialize=vm.runInNewContext('({'+method+'}).initialize',{
  G:{validate:value=>value},clone:value=>structuredClone(value),
  observeCatalog:value=>value,failObservation:()=>({devices:[],spaces:[],unavailable:true}),displayCatalog:value=>value,observationLabel:()=>'',
  requestAnimationFrame:callback=>frames.push(callback),
  RoomExperience:class{async initialize(){calls.push('experience');}},
 });
 const app={initialized:false,catalogSource:{devices:[],spaces:[]},scene:{},semanticReview:{refresh(){}},
  api:path=>path.endsWith('/layout')?layout.promise:catalog.promise,
  render:fit=>calls.push(fit?'layout-painted':'catalog-projected'),
  status:(text,error)=>calls.push({text,error}),el:()=>({}),connect:()=>calls.push('connected')};
 return{app,calls,frames,layout,catalog,run:()=>initialize.call(app)};
}
const fixture=()=>({rooms:[{id:'fictional-room'}],devices:[]});
test('saved layout paints before a slow catalog; live metadata waits for a complete paint',async()=>{
 const h=harness(),pending=h.run();h.layout.resolve(fixture());await flush();
 assert.ok(h.calls.includes('layout-painted'));assert.ok(!h.calls.includes('catalog-projected'));
 assert.equal(h.app.catalogSource.devices.length,0);
 h.catalog.resolve({devices:[{entity_id:'light.example'}],spaces:[]});await flush();
 assert.ok(!h.calls.includes('catalog-projected'));
 h.frames.shift()();assert.equal(h.frames.length,1);h.frames.shift()();await pending;
 assert.ok(h.calls.indexOf('layout-painted')<h.calls.indexOf('catalog-projected'));
 assert.equal(h.app.catalogSource.devices[0].entity_id,'light.example');assert.ok(h.calls.includes('connected'));
});
test('catalog failure keeps the saved layout and marks device state unavailable',async()=>{
 const h=harness(),pending=h.run();h.catalog.reject(Error('offline'));h.layout.resolve(fixture());await flush();
 h.frames.shift()();h.frames.shift()();await pending;
 assert.equal(h.app.layout.rooms[0].id,'fictional-room');assert.equal(h.app.catalogSource.unavailable,true);
 assert.ok(h.calls.some(row=>row.text?.includes('HA 暂不可用')));
});
test('layout failure stays retryable and an independent catalog rejection is handled',async()=>{
 const h=harness(),pending=h.run();h.layout.reject(Error('layout unavailable'));await pending;h.catalog.reject(Error('catalog unavailable'));await flush();
 assert.equal(h.app.initialized,false);assert.ok(!h.calls.includes('layout-painted'));
 assert.ok(h.calls.some(row=>row.error===true&&row.text==='layout unavailable'));
});
test('first catalog rebuilds device entry points without replacing an in-progress property edit',async()=>{
 const h=harness(),pending=h.run();h.layout.resolve(fixture());await flush();
 const draft={value:'unfinished'};h.app.pendingProperties=draft;h.app.layout.rooms[0].name='local edit';
 for(const key of ['renderScene','renderSpaces','renderLabels','renderButtons'])h.app[key]=()=>h.calls.push(key);
 h.catalog.resolve({devices:[{entity_id:'light.example'}],spaces:[]});h.frames.shift()();h.frames.shift()();await pending;
 assert.equal(h.app.pendingProperties,draft);assert.equal(h.app.layout.rooms[0].name,'local edit');
 assert.ok(h.calls.includes('renderLabels'));assert.ok(h.calls.includes('renderSpaces'));
 assert.ok(!h.calls.includes('catalog-projected'));
});
