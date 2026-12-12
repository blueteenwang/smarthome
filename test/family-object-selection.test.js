const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
async function fixture(mode='3d',bound=true){
 const {RoomExperience}=await import('../home3d/room-experience.mjs');
 const inspectorTasks=await import('../home3d/workspace-panels.mjs');
 const raw=fs.readFileSync('home3d/app.mjs','utf8'),source=raw.replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const close=raw.match(/this\.el\("closeInspector"\)\.onclick = \(\) => this\.closeInspector\(\);/);assert.ok(close,'exercise the production close handler, not a substitute callback');
 const realm=vm.createContext({...inspectorTasks});vm.runInContext(source+'\nglobalThis.App=Home3DApp;\nglobalThis.bindClose=function(){'+close[0]+'};',realm);
 const element=()=>({hidden:false,inert:false,value:'',dataset:{},setAttribute(){},removeAttribute(){},focus(){},querySelector:()=>element(),querySelectorAll:()=>[]});
 const nodes=new Map(),calls={fits:0,stops:0,roomContext:[],familySelection:0,focus:[]},room={id:'synthetic-selected-room',spaceId:'synthetic-selected-area'};
 const app=Object.assign(Object.create(realm.App.prototype),{active:true,edit:false,familyNavigationBound:bound,selected:{type:'room',id:room.id},root:{dataset:{spaceView:mode==='3d'?'3d':'real'}},layout:{rooms:[room],devices:[]},catalog:{spaces:[],devices:[]},
  el(key){if(!nodes.has(key))nodes.set(key,element());return nodes.get(key)},clearAnglePreview(){},clearLightPreview(){},renderSpaces(){},updatePinStates(){},renderDeviceResult(){},viewButtons(){},familySelectionChanged(){calls.familySelection++},
  scene:{setSelection(value){calls.sceneSelection=value},fit(){calls.fits++},focusRoom(...args){calls.focus.push(args)},setPresentation(){}}});
 const view=Object.assign(Object.create(RoomExperience.prototype),{app,active:true,roomId:room.id,mode,intent:mode==='3d'?'3d':'real',sequence:0,state:{photos:[],views:[],cameras:[],preferences:{}},selection:{type:'device',id:'light.synthetic_previous'},selectedAnchor:{entityId:'light.synthetic_previous'},selectionBar:element(),header:element(),panel:element(),stage:element(),navigation:element(),status:element(),q:selector=>app.el(selector),context:{selectRoom(id){calls.roomContext.push(id)}},cancelOwnedAnalysis(){},stopLive(){calls.stops++},updateActive(){},renderPhoto(){calls.photoRender=(calls.photoRender||0)+1},video:{popover:element(),renderPins(){calls.pinRender=(calls.pinRender||0)+1}}});
 app.experience=view;realm.bindClose.call(app);
 return {app,view,calls,room,nodes};
}
for(const mode of ['3d','photo','live'])test(`actual closeInspector → App.select → RoomExperience preserves ${mode} space context`,async()=>{
 const f=await fixture(mode),sourceState=f.view.state;f.app.el('closeInspector').onclick();
 assert.equal(f.app.selected,null);assert.equal(f.app.el('inspector').hidden,true,'actual renderProperties closes the detail panel');
 assert.equal(f.view.roomId,f.room.id);assert.equal(f.view.mode,mode);assert.equal(f.view.state,sourceState);assert.equal(f.view.selection,null);assert.equal(f.view.selectedAnchor,null);assert.equal(f.view.selectionBar.hidden,true);
 assert.equal(f.calls.fits,0);assert.equal(f.calls.stops,0);assert.deepEqual(f.calls.roomContext,[]);assert.equal(f.calls.familySelection,0,'clearing an object cannot announce an all-home selection');
});
test('context-only room navigation uses real App.select without recursively resetting the room',async()=>{
 const f=await fixture();f.view.roomId='synthetic-previous-room';f.view.refresh=async()=>{f.view.sequence++;f.view.state={preferences:{},photos:[],cameras:[]};};f.view.setMode=()=>{};
 await f.view.chooseRoom(f.room.id,{familyMode:'3d',contextOnly:true});
 assert.equal(f.app.selected,null);assert.equal(f.app.el('inspector').hidden,true);assert.equal(f.view.roomId,f.room.id);assert.deepEqual(f.calls.roomContext,[f.room.id]);assert.equal(f.calls.fits,0);assert.deepEqual(f.calls.focus,[[f.room.id,{select:false}]]);
});
test('only an explicit whole-home action resets the bound family context and fits the camera',async()=>{
 const f=await fixture('live');f.view.showOverview();
 assert.equal(f.app.selected,null);assert.equal(f.view.roomId,null);assert.equal(f.view.mode,'3d');assert.deepEqual(f.calls.roomContext,[null]);assert.equal(f.calls.fits,1);assert.equal(f.calls.stops,1);assert.equal(f.calls.familySelection,1);
});
test('standalone unbound Home3D keeps its prior clear-selection overview behavior',async()=>{
 const f=await fixture('3d',false);f.app.el('closeInspector').onclick();assert.equal(f.view.roomId,null);assert.equal(f.view.mode,'3d');assert.equal(f.calls.fits,1);assert.equal(f.calls.stops,1);
});

test('actual closeInspector respects pending property leave guards before clearing bound context',async()=>{
 const f=await fixture();f.app.pendingProperties=true;f.app.applyProperties=()=>false;
 f.app.el('closeInspector').onclick();assert.equal(f.app.selected.id,f.room.id);assert.equal(f.view.roomId,f.room.id);assert.equal(f.calls.fits,0);assert.equal(f.calls.stops,0);
 f.app.applyProperties=()=>true;f.app.el('closeInspector').onclick();assert.equal(f.app.selected,null);assert.equal(f.view.roomId,f.room.id);
});
