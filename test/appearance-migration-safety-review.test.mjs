import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Appearance from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {applianceVisualState} from '../home3d/device-visual-motion.mjs';
const legacy=['sofa','armchair','coffee_table','tvstand','bed','single_bed','nightstand','wardrobe','table','round_table','marble_table','marble_round_table','chair','stool','bench','desk','bookcase','sideboard','shoe_cabinet','plant','rug','floor_lamp','fridge','tv','washer','ac'];
const deviceLegacy=['auto','light','ceiling_light','downlight','strip_light','floor_lamp','cover','roller_blind','climate','tower_ac','fan','ceiling_fan','media_player','speaker','switch','camera','vacuum','sensor','fridge','washer'];
function room(items=[]){return {id:'synthetic-room',name:'Synthetic room',spaceId:'synthetic-area',x:0,z:0,rotation:0,height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items}};}
function item(model,id='synthetic_item'){return {id,model,name:'Synthetic item',x:.123,z:-.456,rotation:37,scale:1.2,axisScale:{x:1.1,y:.8,z:1.4},color:'#708090',hidden:true};}
function layout(items=legacy.map((m,i)=>item(m,'synthetic_'+i))){return {...G.empty(),rooms:[room(items)],devices:[],hiddenDevices:['sensor.synthetic_hidden']};}

test('all 26 legacy furniture models migrate purely, idempotently and preserve geometry identity and editable fields',()=>{
 const input=layout(),before=JSON.stringify(input),next=G.validate(input);
 assert.equal(JSON.stringify(input),before);assert.equal(next.rooms[0].decor.items.length,26);
 for(const [i,output] of next.rooms[0].decor.items.entries()){const original=input.rooms[0].decor.items[i];assert.equal('model' in output,false);assert.deepEqual(output.appearance,Appearance.normalizeFurniture(original));assert.equal(G.furnitureModel(output),legacy[i]);for(const key of ['id','name','x','z','rotation','scale','axisScale','color','hidden'])assert.deepEqual(output[key],original[key]);}
 assert.deepEqual(G.validate(next),next);assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.deepEqual(next.hiddenDevices,input.hiddenDevices);assert.equal(next.rooms[0].spaceId,'synthetic-area');
});
test('all old device styles migrate while position, physical scale, hidden state and inference boundaries remain unchanged',()=>{
 for(const model of deviceLegacy){const input=layout([]);input.devices=[{entityId:'sensor.synthetic',roomId:'synthetic-room',x:.4,z:-.2,y:.8,rotation:41,featured:true,inferredPosition:true,appearance:{model,color:'#708090',axisScale:{x:1.2,y:.7,z:2}}}];const before=JSON.stringify(input),next=G.validate(input),actual=next.devices[0];assert.equal(JSON.stringify(input),before);assert.equal(actual.entityId,'sensor.synthetic');assert.equal(actual.inferredPosition,true);assert.equal(actual.featured,true);assert.deepEqual(actual.appearance,Appearance.normalizeDevice(input.devices[0].appearance));assert.equal('model' in actual.appearance,false);assert.equal(G.deviceAppearanceModel(actual.appearance),model);for(const key of ['roomId','x','z','y','rotation'])assert.equal(actual[key],input.devices[0][key]);assert.deepEqual(G.validate(next),next);}
});
test('legacy/canonical contradictions and unsupported styling fail instead of silently changing objects',()=>{
 assert.throws(()=>Appearance.normalizeFurniture({model:'table',appearance:{type:'table',material:'marble'}}));assert.throws(()=>Appearance.normalizeDevice({model:'fan',type:'climate'}));
 for(const appearance of [{type:'table',style:'tower'},{type:'sofa',material:'marble'},{type:'not-a-type'}, {type:'table',style:'standard',material:'wood',unexpected:true}])assert.throws(()=>Appearance.normalizeFurniture({appearance}));
 assert.deepEqual(Appearance.normalizeFurniture({model:'marble_round_table',appearance:{type:'table',style:'round',material:'marble'}}),{type:'table',style:'round',material:'marble'});
 let getterCalls=0;const accessor={type:'table'};Object.defineProperty(accessor,'style',{get(){getterCalls++;return 'standard';},enumerable:true});assert.throws(()=>Appearance.normalizeFurniture({appearance:accessor}));assert.equal(getterCalls,0);assert.throws(()=>Appearance.normalizeDevice(Object.create({type:'fan'})));assert.throws(()=>Appearance.normalizeFurniture({appearance:JSON.parse('{"type":"table","__proto__":{}}')}));
});
test('visual types never grant controls, service capabilities or appliance operation to a sensor',()=>{
 const sensor={entity_id:'sensor.synthetic',state:'on',available:true,stateObservation:{status:'fresh',confirmedAt:1000},observationAt:1000,attributes:{friendly_name:'Synthetic sensor',supported_features:65535,percentage:100,hvac_action:'cooling'}},base=DeviceModel.panelControls(sensor);
 for(const row of Appearance.catalog('device'))for(const style of row.styles){const appearance=Appearance.normalizeDevice({type:row.id,style:style.id}),device={...sensor,appearance},controls=DeviceModel.panelControls(device);assert.deepEqual(controls,base);assert.equal(controls.actions.length,0);for(const action of ['on','off','open','close','play','temperature'])assert.equal(DeviceModel.panelActionAllowed(device,action),false);for(const kind of ['fan','ceiling_fan','climate','tower_ac'])assert.equal(applianceVisualState(device,kind,{now:1000,createdAt:1000}).working,false);}
 const actual={...sensor,entity_id:'fan.synthetic',attributes:{supported_features:1,percentage:40}},before=DeviceModel.panelControls(actual);assert.deepEqual(DeviceModel.panelControls({...actual,appearance:{type:'climate',style:'tower',material:'default'}}),before);
});
test('canonical furniture edits preserve sibling objects, associations, transforms and reversible history',()=>{
 const initial=G.validate(layout([item('marble_table'),item('chair','synthetic_sibling')])),selection='synthetic-room::synthetic_item',input=JSON.stringify(initial),next=G.setFurniture(initial,selection,{appearance:{type:'table',style:'round',material:'marble'}});
 assert.equal(JSON.stringify(initial),input);assert.equal(G.furnitureModel(next.rooms[0].decor.items[0]),'marble_round_table');for(const key of ['id','name','x','z','rotation','scale','axisScale','color','hidden'])assert.deepEqual(next.rooms[0].decor.items[0][key],initial.rooms[0].decor.items[0][key]);assert.equal(next.rooms[0].spaceId,initial.rooms[0].spaceId);assert.deepEqual(next.rooms[0].decor.items[1],initial.rooms[0].decor.items[1]);
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');const context=vm.createContext({HomeLayout:G,structuredClone,console});vm.runInContext(source+'\nglobalThis.TestApp=Home3DApp;',context);const app=Object.assign(Object.create(context.TestApp.prototype),{layout:initial,undo:[],redo:[],render(){},status(){},scene:{setDraft(){}},selected:null});assert.equal(app.commit(next),true);app.history(-1);assert.deepEqual(JSON.parse(JSON.stringify(app.layout)),initial);app.history(1);assert.deepEqual(JSON.parse(JSON.stringify(app.layout)),next);assert.deepEqual(G.validate(JSON.parse(JSON.stringify(app.layout))),next);
});


test('canonical device property edits preserve entity authority, calibration flags, scale and color',()=>{
 const input=layout([]);input.devices=[{entityId:'sensor.synthetic',roomId:'synthetic-room',x:.4,z:-.2,y:.8,rotation:41,featured:true,inferredPosition:true,appearance:{model:'fan',color:'#708090',axisScale:{x:1.2,y:.7,z:2}}}];const initial=G.validate(input),before=JSON.stringify(initial),selection={type:'device',id:'sensor.synthetic'};
 const next=G.updateProperty(initial,selection,'appearance.type','climate');assert.equal(JSON.stringify(initial),before);assert.equal(G.deviceAppearanceModel(next.devices[0].appearance),'climate');for(const key of ['entityId','roomId','x','z','y','rotation','featured','inferredPosition'])assert.deepEqual(next.devices[0][key],initial.devices[0][key]);for(const key of ['color','axisScale'])assert.deepEqual(next.devices[0].appearance[key],initial.devices[0].appearance[key]);
 const tower=G.updateProperty(next,selection,'appearance.style','tower');assert.equal(G.deviceAppearanceModel(tower.devices[0].appearance),'tower_ac');assert.equal(tower.devices[0].entityId,'sensor.synthetic');assert.equal(tower.devices[0].inferredPosition,true);assert.throws(()=>G.updateProperty(tower,selection,'lighting.intensity',1));
});

test('explicit rollback exports all 26 furniture and 20 device styles without data loss or source mutation',()=>{
 const input=layout();input.devices=deviceLegacy.map((model,i)=>({entityId:'sensor.synthetic_'+i,roomId:'synthetic-room',x:.4,z:-.2,y:.8,rotation:41,featured:true,inferredPosition:true,appearance:{model,color:'#708090',axisScale:{x:1.2,y:.7,z:2}}}));const canonical=G.validate(input),before=JSON.stringify(canonical),old=G.exportLegacyAppearance(canonical);
 assert.equal(JSON.stringify(canonical),before);for(const [i,row] of old.rooms[0].decor.items.entries()){assert.equal(row.model,legacy[i]);assert.equal('appearance' in row,false);for(const key of ['id','name','x','z','rotation','scale','axisScale','color','hidden'])assert.deepEqual(row[key],canonical.rooms[0].decor.items[i][key]);}for(const [i,row] of old.devices.entries()){assert.equal(row.appearance.model,deviceLegacy[i]);assert.equal('type' in row.appearance,false);assert.deepEqual(row.appearance.axisScale,canonical.devices[i].appearance.axisScale);assert.equal(row.appearance.color,canonical.devices[i].appearance.color);assert.equal(row.entityId,canonical.devices[i].entityId);assert.equal(row.inferredPosition,true);}assert.deepEqual(G.validate(old),canonical);assert.deepEqual(G.exportLegacyAppearance(G.validate(old)),old);
});
