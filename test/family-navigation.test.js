const test=require('node:test'),assert=require('node:assert/strict');
const Navigation=require('../family-navigation');
const rooms=[{id:'synthetic-room-a',spaceId:'synthetic-area-a',name:'同名房间'},{id:'synthetic-room-b',spaceId:'synthetic-area-b',name:'同名房间'},{id:'synthetic-local',spaceId:null,name:'本地房间'}];
test('one space context resolves exact HA identity without using coincident room names',()=>{
 assert.equal(Navigation.resolve({spaceId:'synthetic-area-a'},rooms).room.id,'synthetic-room-a');
 assert.equal(Navigation.resolve({spaceId:'synthetic-area-unmodeled'},rooms).kind,'unmodeled');
 assert.equal(Navigation.resolve({spaceId:'synthetic-area-a',roomId:'synthetic-room-b'},rooms).kind,'conflict');
 assert.equal(Navigation.resolve({roomId:'synthetic-missing'},rooms).kind,'missing');
 assert.equal(Navigation.resolve({},rooms).kind,'overview');
});
test('multiple physical rooms require an explicit room choice rather than arbitrarily selecting one',()=>{
 const shared=[...rooms,{id:'synthetic-room-extra',spaceId:'synthetic-area-a',name:'另一间'}];
 const result=Navigation.resolve({spaceId:'synthetic-area-a'},shared);assert.equal(result.kind,'ambiguous');assert.equal(result.rooms.length,2);
 assert.equal(Navigation.resolve({spaceId:'synthetic-area-a',roomId:'synthetic-room-extra'},shared).room.id,'synthetic-room-extra');
 assert.equal(Navigation.key({spaceId:'synthetic-area-a',roomId:'synthetic-room-a'},shared),'room:synthetic-room-a');
 assert.equal(Navigation.key({spaceId:'synthetic-area-a',roomId:'synthetic-room-a'},rooms),'space:synthetic-area-a');
});
test('unmodeled HA areas retain devices while unassociated or split layout rooms show only explicitly placed entities',()=>{
 const d={entity_id:'light.synthetic_a',area:'synthetic-area-a'},spaceOf=device=>device.area;
 assert.equal(Navigation.deviceMatches({spaceId:d.area},d,{rooms:[],spaceOf}),true);
 assert.equal(Navigation.deviceMatches({spaceId:'synthetic-area-b'},d,{rooms,spaceOf}),false);
 assert.equal(Navigation.deviceMatches({roomId:'synthetic-local'},d,{rooms,spaceOf}),false);
 const placements=[{entityId:d.entity_id,roomId:'synthetic-local'}];
 assert.equal(Navigation.deviceMatches({roomId:'synthetic-local'},d,{rooms,placements,spaceOf}),true);
 const split=[...rooms,{id:'synthetic-extra',spaceId:d.area}];
 assert.equal(Navigation.deviceMatches({roomId:'synthetic-room-a',spaceId:d.area},d,{rooms:split,placements,spaceOf}),false);
});
test('space options preserve all HA areas and unassociated layout rooms with round-trip identity',()=>{
 const spaces=[{id:'synthetic-area-a',name:'同名'},{id:'synthetic-area-b',name:'同名'},{id:'synthetic-unmodeled',name:'尚未建模'}];
 const before=JSON.stringify({spaces,rooms}),options=Navigation.options(spaces,rooms);
 for(const id of spaces.map(s=>s.id))assert.ok(options.some(o=>o.value==='space:'+id));
 assert.ok(options.some(o=>o.value==='room:synthetic-local'));
 assert.deepEqual(Navigation.fromKey('room:synthetic-local',rooms),{spaceId:null,roomId:'synthetic-local'});
 assert.deepEqual(Navigation.fromKey('space:synthetic-area-a',rooms),{spaceId:'synthetic-area-a',roomId:null});
 assert.equal(JSON.stringify({spaces,rooms}),before);
});
function bridge(t){
 const previous={window:globalThis.window,document:globalThis.document};const bus=new EventTarget();globalThis.window=bus;
 const host={children:[],dataset:{},querySelector:()=>null,lastElementChild:{before(node){host.children.push(node)}},append(node){this.children.push(node)}};
 const stage={hidden:false,before:node=>host.children.push(node)},inspector={hidden:false};host.querySelector=selector=>selector==='.h3-stage-shell'?stage:null;
 globalThis.document={createElement:tag=>({tagName:tag,children:[],setAttribute(){},append(...nodes){this.children.push(...nodes)},remove(){},className:'',textContent:''})};
 t.after(()=>Object.assign(globalThis,previous));
 const operations=[],app={root:host,active:true,initialized:true,layout:{rooms,devices:[]},el:name=>name==='inspector'?inspector:null,scene:{lock(){}},navigate:()=>{},status:message=>operations.push(['status',message]),experience:{roomId:null,state:{},mode:'3d',overlayEditor:{active:false},showOverview(){this.roomId=null;operations.push(['overview']);},stopLive(){operations.push(['stopLive']);},async chooseRoom(id){this.roomId=id;operations.push(['room',id]);},setMode(mode){this.mode=mode;operations.push(['mode',mode]);}}};
 Navigation.bindSpatialApp(app);app.familyNavigationInitialize();
 return {bus,app,operations,stage,host,async request(selection,view='plan'){const event=new CustomEvent('homesense-family-request',{cancelable:true,detail:{selection,view}});const accepted=bus.dispatchEvent(event);await new Promise(resolve=>setImmediate(resolve));return accepted;}};
}
test('actual spatial bridge uses exact room identity and never fetches or switches the camera source itself',async t=>{
 const f=bridge(t);await f.request({spaceId:'synthetic-area-b'},'live');assert.deepEqual(f.operations.filter(op=>op[0]==='room'),[['room','synthetic-room-b']]);assert.deepEqual(f.operations.filter(op=>op[0]==='mode'),[['mode','live']]);
});
test('unmodeled and ambiguous scopes show explicit empty choices without selecting another room',async t=>{
 const f=bridge(t);await f.request({spaceId:'synthetic-unknown'});assert.equal(f.stage.hidden,true);assert.equal(f.app.root.dataset.familyUnmodeled,'true');assert.equal(f.operations.some(op=>op[0]==='room'),false);
 f.app.layout.rooms=[...rooms,{id:'synthetic-split',spaceId:'synthetic-area-a',name:'另一个房间'}];await f.request({spaceId:'synthetic-area-a'});assert.equal(f.operations.some(op=>op[0]==='room'),false);assert.equal(f.host.children.at(-1).children.filter(node=>node.tagName==='button').length,3);
});
test('editing and an owned position editor can reject navigation without applying any new scope',async t=>{
 const f=bridge(t);f.app.edit=true;assert.equal(await f.request({spaceId:'synthetic-area-b'}),false);assert.equal(f.operations.some(op=>op[0]==='room'),false);
 f.app.edit=false;f.app.experience.overlayEditor={active:true,canLeave:()=>false};assert.equal(await f.request({spaceId:'synthetic-area-b'}),false);assert.equal(f.operations.some(op=>op[0]==='room'),false);
});
test('a superseded room read cannot set the old view after a later room selection',async t=>{
 const f=bridge(t);let release;f.app.experience.chooseRoom=async id=>{f.app.experience.roomId=id;if(id==='synthetic-room-a')await new Promise(resolve=>release=resolve);};
 const first=new CustomEvent('homesense-family-request',{cancelable:true,detail:{selection:{spaceId:'synthetic-area-a'},view:'live'}});f.bus.dispatchEvent(first);
 await f.request({spaceId:'synthetic-area-b'},'photo');release();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.operations.filter(op=>op[0]==='mode'),[['mode','photo']]);
});
