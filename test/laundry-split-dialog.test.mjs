import test from 'node:test';
import assert from 'node:assert/strict';
import {LaundrySplitDialog} from '../home3d/laundry-split-dialog.mjs';

function harness({applyResult=true,applyError}={}){
  const errors=[],commits=[],busy=[];
  const state={active:true,edit:true,selectedId:'example_room::example_stack',layout:{rooms:[{id:'example_room',decor:{items:[{id:'example_stack',model:'stacked_washer_overhead',x:1,z:2,rotation:30,scale:1}]}}],devices:[]},catalog:{devices:[{entity_id:'sensor.example_washer',deviceId:'example_machine_one',attributes:{friendly_name:'示例设备甲'}},{entity_id:'switch.example_dryer',deviceId:'example_machine_two',attributes:{friendly_name:'示例设备乙'}}]}};
  const root={children:[],append(dialog){this.children.push(dialog);}};
  let activeDialog;
  globalThis.document={createElement(tag){
   const node={tagName:tag.toUpperCase(),ownerDocument:globalThis.document,dataset:{},children:[],append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[];this.append(...items);},setAttribute(key,value){this[key]=value;if(key==='name'&&activeDialog)activeDialog.form.elements[value]=this;},get value(){return this._value??(this.tagName==='SELECT'?(this.children.find(n=>n.selected)||this.children[0])?.value:'')??'';},set value(value){this._value=String(value);}};
   if(tag==='dialog'){activeDialog=node;Object.assign(node,{form:{elements:{washer:{value:''},dryer:{value:''}}},querySelector(selector){if(selector==='form')return this.form;if(selector.startsWith('[data-laundry-binding='))return {append(){}};throw Error('Unknown test selector '+selector);},remove(){this.removed=true;}});}return node;
  }};
  globalThis.HomeUI={error(dialog,message){errors.push(message);dialog.error=message;},busy(dialog,value){busy.push(value);},open(dialog){dialog.open=true;},close(dialog){dialog.open=false;dialog.closed=true;}};
  const controller=new LaundrySplitDialog({root,getState:()=>state,apply(layout,selection){commits.push({layout,selection});if(applyError)throw Error(applyError);return applyResult;}});
  const open=options=>controller.open({selectionId:'example_room::example_stack',...options});
  const submit=()=>controller.dialog.form.onsubmit({preventDefault(){}});
  return {state,root,controller,commits,errors,busy,open,submit};
}
test('only the active editor owning the current selection can open the split task',()=>{
  for(const patch of [{active:false},{edit:false},{selectedId:'example_room::other'}]){const h=harness();Object.assign(h.state,patch);assert.equal(h.open(),false);assert.equal(h.root.children.length,0);}
  const h=harness();assert.equal(h.open(),true);assert.match(h.controller.dialog.innerHTML,/暂不关联真实设备/);assert.equal(h.controller.dialog.open,true);
});
test('both unbound choices produce independent furniture through the real split helper',()=>{
  const h=harness(),before=structuredClone(h.state.layout);h.open();h.submit();
  assert.equal(h.commits.length,1);const {layout,selection}=h.commits[0];assert.equal(layout.devices.length,0);assert.deepEqual(layout.rooms[0].decor.items.map(item=>item.appearance?.type),[undefined,'washer','dryer','sideboard']);
  assert.deepEqual(selection,{type:'furniture',id:'example_room::example_stack_washer'});assert.deepEqual(h.state.layout,before);assert.equal(h.controller.dialog.closed,true);
});
test('explicit distinct physical devices become two independent placements with matching floor and yaw',()=>{
  const h=harness();h.open();const fields=h.controller.dialog.form.elements;fields.washer.value='sensor.example_washer';fields.dryer.value='switch.example_dryer';h.submit();
  const {layout,selection}=h.commits[0];assert.equal(layout.devices.length,2);assert.deepEqual(layout.devices.map(p=>p.entityId),['sensor.example_washer','switch.example_dryer']);assert.deepEqual(layout.devices.map(p=>p.y),[.12,1.04]);assert.deepEqual(layout.devices.map(p=>p.rotation),[-30,-30]);assert.deepEqual(layout.devices.map(p=>p.appearance.type),['washer','dryer']);assert.deepEqual(selection,{type:'device',id:'sensor.example_washer'});
});
test('partial selection, duplicate entity and same physical device retain input and show an actionable error',()=>{
  for(const scenario of ['partial','same_entity','same_device']){
    const h=harness();if(scenario==='same_device')h.state.catalog.devices[1].deviceId=h.state.catalog.devices[0].deviceId;
    h.open();const fields=h.controller.dialog.form.elements;fields.washer.value='sensor.example_washer';fields.dryer.value=scenario==='partial'?'':scenario==='same_entity'?'sensor.example_washer':'switch.example_dryer';const selected=fields.dryer.value;h.submit();
    assert.equal(h.commits.length,0);assert.equal(h.controller.dialog.open,true);assert.equal(fields.washer.value,'sensor.example_washer');assert.equal(fields.dryer.value,selected);assert.match(h.errors.at(-1),/分别选择|不同设备/);assert.equal(h.busy.at(-1),false);
  }
});
test('stale snapshots and closed or changed editor contexts cannot commit',()=>{
  for(const mutate of [h=>{h.state.layout.rooms[0].decor.items[0].x=3;},h=>{h.state.active=false;},h=>{h.state.edit=false;},h=>{h.state.selectedId='example_room::other';}]){const h=harness();h.open();mutate(h);h.submit();assert.equal(h.commits.length,0);assert.match(h.errors.at(-1),/布局已变化/);assert.equal(h.controller.dialog.open,true);}
});
test('apply rejection or failure keeps the task and selected inputs available',()=>{
  for(const options of [{applyResult:false},{applyError:'示例保存失败'}]){const h=harness(options);h.open();const fields=h.controller.dialog.form.elements;fields.washer.value='sensor.example_washer';fields.dryer.value='switch.example_dryer';h.submit();assert.equal(h.commits.length,1);assert.equal(h.controller.dialog.open,true);assert.equal(fields.dryer.value,'switch.example_dryer');assert.match(h.errors.at(-1),/尚未应用|示例保存失败/);assert.equal(h.busy.at(-1),false);}
});
test('cancelling through shared task UI does not create a layout transaction',()=>{
  const h=harness();h.open();assert.match(h.controller.dialog.innerHTML,/data-dialog-close>取消/);globalThis.HomeUI.close(h.controller.dialog);assert.equal(h.controller.dialog.open,false);assert.equal(h.commits.length,0);
});
test('renderer snapshot supports a generated legacy stack with no explicit source item',()=>{
  const h=harness();h.state.layout.rooms[0].decor.items=[];h.open({sourceModel:'stacked_washer',sourceFrame:{x:2,z:3,y:.2,rotation:-15,scale:.7}});h.submit();assert.equal(h.commits.length,1);const items=h.commits[0].layout.rooms[0].decor.items;assert.equal(items.length,3);assert.equal(items[1].x,2);assert.equal(items[1].y,.2);assert.equal(items[2].y,.2+.92*.7);
});
