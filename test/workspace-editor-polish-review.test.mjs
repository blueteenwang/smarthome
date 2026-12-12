import * as inspectorTasks from '../home3d/workspace-panels.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import * as lightCircuit from '../home3d/light-circuit.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import HomeLayout from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import {resolvedDeviceModel} from '../home3d/device-presentation.mjs';
import {devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
import {furnitureSizeMarkup,bindFurnitureSize} from '../home3d/furniture-size-editor.mjs';
import {lightEditorMarkup,bindLightEditor} from '../home3d/light-editor.mjs';
const source=fs.readFileSync('home3d/app.mjs','utf8');
const realm=vm.createContext({...inspectorTasks,...fridgeBinding,...lightCircuit,...laundryPolicy,HomeLayout,DeviceModel,FurnitureLibrary,resolvedDeviceModel,devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls,furnitureSizeMarkup,bindFurnitureSize,lightEditorMarkup,bindLightEditor,appearanceColor:(_id,appearance)=>appearance.color||'#aabbcc'});
vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp')+'\nglobalThis.App=Home3DApp;',realm);
function fixture({edit=true,kind='climate',available=true}={}){
 const device={entity_id:kind+'.synthetic_polish',state:available?'off':'unavailable',available,attributes:{friendly_name:'Synthetic fixture',device_class:kind==='media_player'?'tv':undefined,supported_features:128+256+16384,temperature:24,min_temp:16,max_temp:30,hvac_modes:['off','cool']}};
 const room={id:'synthetic-room',name:'Synthetic room',spaceId:null,height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]};
 const placement={entityId:device.entity_id,roomId:room.id,name:'Synthetic custom',nameSource:'custom',x:1.237,z:-.875,y:1.95,rotation:37.25,appearance:{type:kind==='climate'?'climate':kind==='media_player'?'media_player':'light',style:'standard',material:'default',color:'#aabbcc'}};
 const buttons=new Map(),elements=new Map(),commands=[];
 const node=()=>({dataset:{},innerHTML:'',hidden:false,textContent:'',setAttribute(){},removeAttribute(){},querySelectorAll:()=>[],querySelector(selector){
   if(selector==='[data-edit-object]'&&this.innerHTML.includes('data-edit-object')){if(!buttons.has(selector))buttons.set(selector,{addEventListener(type,fn){this[type]=fn;}});return buttons.get(selector);}
   return null;
 }});
 const app=Object.assign(Object.create(realm.App.prototype),{syncRoomCardPanel(){},syncRoomPowerIcons(){},edit,active:true,busy:false,selected:{type:'device',id:device.entity_id},layout:{rooms:[room],devices:[placement]},catalog:{spaces:[],devices:[device]},controlBusy:new Set(),scene:{deviceNodes:new Map(),devicePresentation:new Map()},visibleDevices:()=>[],clearAnglePreview(){},furnitureSizeState:()=>({shape:{width:.65,depth:.2,height:.24},scale:1,device:true}),televisionSupports:()=>[{id:'synthetic-room::cabinet',label:'Synthetic cabinet'}],el(key){if(!elements.has(key))elements.set(key,node());return elements.get(key);},api(){commands.push('api');throw Error('Rendering cannot execute');},setEdit(value){commands.push(['edit',value]);return false;}});
 return {app,device,placement,elements,buttons,commands};
}
const html=f=>{f.app.renderProperties();return f.elements.get('properties').innerHTML;};
function section(markup,label){const start=markup.indexOf('<legend>'+label+'</legend>');assert.ok(start>=0,label+' missing');return markup.slice(start,markup.indexOf('</fieldset>',start));}
test('actual device editor keeps exact installation coordinates once and groups one task before dimensions and appearance',()=>{
 const f=fixture(),before=JSON.stringify({layout:f.app.layout,catalog:f.app.catalog}),markup=html(f),installation=section(markup,'安装位置');
 for(const [key,value] of [['x','1.237'],['z','-0.875'],['y','1.95']]){assert.equal(markup.split('data-prop="'+key+'"').length-1,1);assert.match(installation,new RegExp('data-prop="'+key+'"[^>]*value="'+value+'"[^>]*step="any"'));}
 assert.match(installation,/data-wall-climate-mount/);assert.match(installation,/data-device-height-step="-.1"/);assert.match(installation,/data-device-height-step=".1"/);
 const order=['安装位置','模型尺寸','方向','外观'].map(label=>markup.indexOf('<legend>'+label+'</legend>'));assert.ok(order.every((value,i)=>i===0||value>order[i-1]));
 assert.equal(JSON.stringify({layout:f.app.layout,catalog:f.app.catalog}),before);assert.deepEqual(f.commands,[]);
});
test('television cabinet action belongs to installation while identity and supported appearance stay editable once',()=>{
 const f=fixture({kind:'media_player'}),markup=html(f),installation=section(markup,'安装位置'),appearance=section(markup,'外观');
 assert.match(installation,/data-tv-support/);assert.match(installation,/data-tv-place/);assert.doesNotMatch(installation,/data-wall-climate-mount/);
 for(const key of ['name','roomId','appearance.type','appearance.color'])assert.equal(markup.split('data-prop="'+key+'"').length-1,1);
 assert.match(appearance,/data-prop="appearance.type"/);assert.match(appearance,/data-prop="appearance.color"/);assert.match(markup,/Synthetic custom/);
});
test('draft apply remains one labelled editor action after fields and does not imply saved or executed state',()=>{
 const f=fixture(),markup=html(f);assert.equal(markup.split('data-apply-properties').length-1,1);
 const actions=markup.slice(markup.indexOf('<div class="h3-editor-actions">'));assert.match(actions,/应用到草稿，再保存布局/);assert.match(actions,/type="button" data-apply-properties/);assert.ok(markup.indexOf('h3-editor-actions')>markup.lastIndexOf('data-prop='));assert.doesNotMatch(markup,/data-panel-action|data-panel-range/);assert.deepEqual(f.commands,[]);
});
test('daily device view exposes real controls before the edit shortcut and respects the existing edit transition result',()=>{
 const f=fixture({edit:false,kind:'media_player'}),markup=html(f);assert.ok(markup.indexOf('data-panel-action="power"')>=0);assert.ok(markup.indexOf('data-panel-action="power"')<markup.indexOf('data-edit-object'));
 assert.match(markup,/调整外观与位置/);assert.doesNotMatch(markup,/data-prop=|data-apply-properties|h3-installation/);
 f.buttons.get('[data-edit-object]').click();assert.deepEqual(f.commands,[['edit',true]]);assert.equal(f.app.edit,false);assert.equal(f.app.layout.devices[0].entityId,f.device.entity_id);
});
test('unavailable daily state never receives control authority from the visual editor shortcut',()=>{
 const f=fixture({edit:false,kind:'media_player',available:false}),markup=html(f);const controls=markup.slice(markup.indexOf('data-panel-controls'),markup.indexOf('data-edit-object'));
 const actions=[...controls.matchAll(/<button\b[^>]*data-panel-action[^>]*>/g)];assert.ok(actions.length);assert.ok(actions.every(([tag])=>/\bdisabled(?:\s|>)/.test(tag)));assert.equal(DeviceModel.panelActionAllowed(f.device,'power'),false);assert.deepEqual(f.commands,[]);
});
