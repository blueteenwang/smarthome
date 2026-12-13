import {LabelPlanCache} from '../home3d/label-plan-cache.mjs';
import * as workspacePanels from '../home3d/workspace-panels.mjs';
import * as operationFeedback from '../home3d/device-action-feedback.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import * as lightCircuit from '../home3d/light-circuit.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import * as policy from '../home3d/display-policy.mjs';
import {deviceVisualKind,resolvedDeviceModel} from '../home3d/device-presentation.mjs';
import {DeviceChangeFeedback} from '../home3d/device-change-feedback.mjs';
import {roomPresence} from '../home3d/spatial-presence.mjs';
const source=fs.readFileSync('home3d/app.mjs','utf8'),css=fs.readFileSync('home3d/workspace.css','utf8');
const realm=vm.createContext({LabelPlanCache,...workspacePanels,...operationFeedback,...fridgeBinding,...lightCircuit,...laundryPolicy,resolvedDeviceModel,HomeLayout:G,DeviceModel,DeviceChangeFeedback,roomPresence,document:{hidden:false},...policy,deviceVisualKind,matchMedia:()=>({matches:true}),selectedAnchorGeometry:()=>null,lightEditorMarkup:()=>'',bindLightEditor(){},bindFurnitureSize(){}});
vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp')+'\nglobalThis.App=Home3DApp;',realm);
function fixture({physical=true,edit=false,movement='opening',entityState=null}={}){
 const device={entity_id:physical?'cover.synthetic_ui':'fan.synthetic_ui',state:entityState||movement||'open',attributes:{friendly_name:'Synthetic named device',supported_features:15,current_position:50}},room={id:'synthetic-room',name:'Synthetic room',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4}]},placement={entityId:device.entity_id,roomId:room.id,name:'Synthetic exact name',x:1,z:1,y:1.4,rotation:0};
 const caption={textContent:''},pin={dataset:{selected:'true'},attrs:{},style:{},classList:{toggle(){}},offsetWidth:260,querySelector:()=>caption,setAttribute(k,v){this.attrs[k]=v}};
 const element=()=>({dataset:{},hidden:false,innerHTML:'',textContent:'',querySelector:()=>null,querySelectorAll:()=>[],setAttribute(){},removeAttribute(){},contains:()=>false});const elements=new Map();
 const labels={clientWidth:390,clientHeight:600};elements.set('labels',labels);
 const app=Object.assign(Object.create(realm.App.prototype),{syncRoomCardPanel(){},syncRoomPowerIcons(){},edit,labels:true,selected:{type:'device',id:device.entity_id},layout:{rooms:[room],devices:edit?[]:[placement]},catalog:{spaces:[],devices:[device]},root:{querySelector:()=>null},controlBusy:new Set(),scene:{presentation:true,project:()=>({x:195,y:200,visible:true}),deviceNodes:new Map([[device.entity_id,{userData:physical?{coverDisplay:{state:{movement}}}:{}}]])},pinNodes:[{placement,room,node:pin}],labelNodes:[],el(key){if(!elements.has(key))elements.set(key,element());return elements.get(key)},clearAnglePreview(){},clearLightPreview(){},inlineDeviceActions:()=>'',visibleDevices:()=>[],furnitureSizeState:()=>null});
 return {app,pin,device,elements};
}
test('real selected physical curtain projection remains a 44px target and retains its accessible name',()=>{
 const f=fixture();f.app.updatePinStates();f.app.projectLabels();const p=f.app.pinScreenPositions[0];
 assert.equal(f.pin.dataset.physical,'true');assert.equal(f.pin.dataset.selected,'true');assert.equal(p.width,44);assert.equal(p.height,44);assert.equal(f.pin.hidden,false);
 assert.match(f.pin.attrs['aria-label'],/Synthetic exact name/);assert.match(f.pin.title,/Synthetic exact name/);
 assert.match(css, /\.h3-device-pin\[data-physical="true"\]\{[^}]*width:44px;[^}]*height:44px/);
 assert.match(css, /\.h3-device-pin\[data-physical="true"\] \.h3-device-name\{display:none\}/);
});
test('real nonphysical selected marker keeps its measured expanded name width',()=>{
 const f=fixture({physical:false});f.app.updatePinStates();f.app.projectLabels();assert.equal(f.pin.dataset.physical,'false');assert.equal(f.app.pinScreenPositions[0].width,260);assert.equal(f.pin.hidden,false);assert.match(f.pin.attrs['aria-label'],/Synthetic exact name/);
});
test('real physical curtain details explain illustrative movement without claiming an actual predicted percentage',()=>{
 const f=fixture();f.app.renderProperties();const html=f.elements.get('properties').innerHTML;
 assert.match(html,/data-cover-motion-note/);assert.match(html,/虚线帘布表示运动方向，实际开度以 HA 回报为准/);assert.match(html,/Synthetic exact name/);
});
test('real stopped, unknown, nonphysical and editing details never show the movement illustration note',()=>{
 for(const options of [{movement:null},{movement:null,entityState:'unknown'},{movement:null,physical:false},{edit:true}]){
  const f=fixture(options);f.app.renderProperties();assert.doesNotMatch(f.elements.get('properties').innerHTML,/data-cover-motion-note/);
 }
});
