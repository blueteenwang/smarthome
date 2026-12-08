const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Navigation=require('../family-navigation');
function element(){const attributes={},children=[];return {dataset:{},hidden:false,inert:false,disabled:false,children,isConnected:true,classList:{toggle(){}},setAttribute(k,v){attributes[k]=v},getAttribute:k=>attributes[k],removeAttribute(k){delete attributes[k]},append(...nodes){children.push(...nodes)},replaceChildren(...nodes){children.splice(0,children.length,...nodes)},remove(){this.isConnected=false},querySelector(selector){return this.querySelectorAll(selector)[0]||null},querySelectorAll(selector){const m=selector.match(/^\[data-([\w-]+)(?:="([^"]+)")?\]$/);return m?children.filter(n=>{const k=m[1].replace(/-([a-z])/g,(_,c)=>c.toUpperCase());return k in n.dataset&&(m[2]===undefined||n.dataset[k]===m[2])}):[]},set innerHTML(html){for(const m of html.matchAll(/<[^/][^>]*\bdata-([\w-]+)(?:="([^"]*)")?[^>]*>/g)){const n=element();n.dataset[m[1].replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=m[2]||'';children.push(n)}}};}
function setup(t,{page='home3d',edit=false,point=false,denyRoute=false}={}){const before={window:globalThis.window,document:globalThis.document};globalThis.window=new EventTarget();const doc={createElement:element,documentElement:{dataset:{view:page}}};globalThis.document=doc;t.after(()=>Object.assign(globalThis,before));let state={spaceId:'area-a',roomId:null,view:'plan'},nav;const calls=[],stage=element(),panel=element(),nodes=new Map();const app={root:{dataset:{},querySelector:s=>s==='.h3-stage-shell'?stage:null},initialized:true,active:page==='home3d',edit,dirty:false,layout:{rooms:[{id:'room-a',spaceId:'area-a'},{id:'room-b',spaceId:'area-b'}],devices:[]},el:k=>nodes.get(k)||null,status(){},scene:{setActive(){}},experience:{roomId:'room-a',mode:'3d',state:{},panel,overlayEditor:point?{active:true,canLeave:()=>false}:null,updateActive(){},showOverview(){},stopLive(){},setMode(m){this.mode=m},async chooseRoom(id){this.roomId=id;this.state={}}}};
 nav=Navigation.create({document:doc,read:()=>state,write:v=>{state=v},spaces:()=>[{id:'area-a',name:'A'},{id:'area-b',name:'B'}],activate:p=>{calls.push(p);if(denyRoute)return;doc.documentElement.dataset.view=p;app.active=p==='home3d';nav.sync(p)},renderDevices(){},spaceOf:()=>null});nav.sync(page);Navigation.bindSpatialApp(app);calls.length=0;return {app,nav,calls,stage,panel,doc,state:()=>state,click:view=>nav.element.querySelector(`[data-family-view="${view}"]`).onclick()};}

test('scan secondary view clears stale camera selection and explicit camera navigation restores it',async t=>{
 const f=setup(t);f.click('live');await new Promise(r=>setImmediate(r));
 window.dispatchEvent(new CustomEvent('homesense-family-selection',{detail:{spaceId:'area-a',roomId:'room-a',view:'scan'}}));
 for(const view of ['plan','devices','live','photo'])assert.equal(f.nav.element.querySelector(`[data-family-view="${view}"]`).getAttribute('aria-pressed'),'false');
 assert.equal(f.state().view,'live');
 f.app.experience.mode='scan';f.click('live');await new Promise(r=>setImmediate(r));
 assert.equal(f.app.experience.mode,'live');assert.equal(f.nav.element.querySelector('[data-family-view="live"]').getAttribute('aria-pressed'),'true');
});
test('a rejected navigation does not falsely reselect the camera while scan remains open',async t=>{
 const f=setup(t);f.click('live');await new Promise(r=>setImmediate(r));
 f.app.experience.mode='scan';window.dispatchEvent(new CustomEvent('homesense-family-selection',{detail:{spaceId:'area-a',roomId:'room-a',view:'scan'}}));
 f.app.experience.overlayEditor={active:true,canLeave:()=>false};f.click('live');
 assert.equal(f.app.experience.mode,'scan');assert.equal(f.nav.element.querySelector('[data-family-view="live"]').getAttribute('aria-pressed'),'false');
});
test('changing room metadata cannot revive the prior camera view over the explicit secondary scan view',async t=>{
 const f=setup(t);f.click('live');await new Promise(r=>setImmediate(r));
 f.app.experience.mode='scan';window.dispatchEvent(new CustomEvent('homesense-family-selection',{detail:{spaceId:'area-a',roomId:'room-a',view:'scan'}}));
 window.dispatchEvent(new CustomEvent('homesense-family-model',{detail:{rooms:[{id:'room-a',spaceId:'area-a',name:'Renamed synthetic room'}],placements:[]}}));await new Promise(r=>setImmediate(r));
 assert.equal(f.app.experience.mode,'scan');assert.equal(f.nav.element.querySelector('[data-family-view="live"]').getAttribute('aria-pressed'),'false');
});
test('an explicit camera request wins over a saved secondary scan preference',async()=>{
 const text=fs.readFileSync('home3d/room-experience.mjs','utf8'),method=text.slice(text.indexOf('  async chooseRoom('),text.indexOf('  async openCameraDevice('));
 const c=vm.createContext({clearTimeout});vm.runInContext('class Fixture{'+method+'};this.F=Fixture;',c);
 const nodes=new Map(),node=()=>({hidden:false,inert:false,value:'',setAttribute(){}}),app={active:true,edit:false,selected:null,layout:{rooms:[{id:'room-a'}]},scene:{},select(){}};
 const rx=Object.assign(Object.create(c.F.prototype),{app,roomId:'room-a',sequence:1,header:node(),navigation:node(),panel:node(),stage:node(),selectionBar:node(),status:node(),q:s=>{if(!nodes.has(s))nodes.set(s,node());return nodes.get(s);},context:{selectRoom(){}},stopLive(){},refresh:async function(){this.state={preferences:{mode:'scan'}};this.cameraId='synthetic-camera';},setMode(mode){this.mode=mode;}});
 await rx.chooseRoom('room-a',{familyMode:'live',contextOnly:true});assert.equal(rx.mode,'live');
});
test('empty or failed scan reads hide the inactive model canvas and panorama action',async t=>{
 const {RoomScanView}=await import('../home3d/room-scan.mjs');const previous=globalThis.document;t.after(()=>globalThis.document=previous);globalThis.document={hidden:false};
 const nodes=new Map(),view=Object.assign(Object.create(RoomScanView.prototype),{rx:{active:true,mode:'scan'},roomId:'synthetic',sequence:0,active:true,host:{},q:s=>{if(!nodes.has(s))nodes.set(s,{});return nodes.get(s);},read:async()=>({asset:null})});
 await view.show('synthetic');assert.equal(nodes.get('.rx-scan-stage').hidden,true);assert.equal(nodes.get('[data-scan-fit]').hidden,true);
 view.read=async()=>{throw Error('synthetic offline');};await view.show('synthetic');assert.equal(nodes.get('.rx-scan-stage').hidden,true);assert.equal(nodes.get('[data-scan-fit]').hidden,true);assert.equal(nodes.get('[data-scan-retry]').hidden,false);
});
