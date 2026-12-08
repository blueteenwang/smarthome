import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import {devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';
import {layoutUuid} from '../home3d/layout-id.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class ObjectDialog','class ObjectDialog').replace('export function suggestedDevicePlacement','function suggestedDevicePlacement');
function fixture(t,{placement=()=>({x:0,z:0,rotation:0}),cryptoProvider=crypto,appearanceFields=false}={}){
 const originals={document:globalThis.document,Option:globalThis.Option,HomeUI:globalThis.HomeUI};
 t.after(()=>Object.assign(globalThis,originals));
 const layout=Model.validate({...Model.empty(),rooms:[{id:'synthetic-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[]}}]});
 const elements=Object.fromEntries(['room','mode','model','displayName','query','entity','aux','customColor','modelColor'].map(name=>[name,{value:'',checked:false,disabled:false,replaceChildren(){}}]));
 elements.mode.value='model';elements.model.value='sofa';elements.modelColor.value='#b58863';elements.room.value='synthetic-room';
 const form={elements,reset(){elements.customColor.checked=false;},querySelectorAll:()=>[]},sections=new Map();
 const dialog={querySelector(selector){if(!sections.has(selector))sections.set(selector,{hidden:false});return sections.get(selector);}};
 if(appearanceFields){
  const fields={set innerHTML(html){
   this.html=html;
   for(const key of ['modelStyle','modelMaterial']){
    delete form.elements[key];
    const select=new RegExp('<select[^>]*name="'+key+'"[^>]*>([\\s\\S]*?)</select>').exec(html);
    if(!select)continue;
    const options=[...select[1].matchAll(/<option value="([^"]*)"([^>]*)>/g)];
    form.elements[key]={value:(options.find(row=>row[2].includes('selected'))||options[0])?.[1],focus(){}};
   }
  }};
  form.querySelector=selector=>selector==='[data-task-appearance]'?fields:null;
 }
 const holder={innerHTML:'',querySelector:s=>s==='form'?form:dialog};
 globalThis.document={createElement:()=>holder};globalThis.Option=class {constructor(label,value){this.label=label;this.value=value;}};
 const errors=[],applied=[];globalThis.HomeUI={open(){},close(){},error:(d,message)=>errors.push(message)};
 const context=vm.createContext({...laundryPolicy,FurnitureLibrary,devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap,doorClearances:()=>[],layoutUuid,HomeLayout:{...Model,validate:value=>Model.validate(JSON.parse(JSON.stringify(value)))},document:globalThis.document,Option:globalThis.Option,HomeUI:globalThis.HomeUI,crypto:cryptoProvider,placementForModel:placement});
 vm.runInContext(source+'\nglobalThis.ObjectDialog=ObjectDialog;',context);
 const task=new context.ObjectDialog({root:{append(){}},getLayout:()=>layout,getCatalog:()=>({devices:[]}),beforeOpen:()=>true,onEmpty(){throw Error('unexpected');},apply:(...args)=>applied.push(args)});
 task.open('synthetic-room');
 return {task,form,holder,applied,errors,layout};
}
test('add dialog takes every furniture option from shared catalogue and preserves default model coloring',t=>{
 const {form,holder,applied,errors}=fixture(t);
 for(const entry of Model.Appearance.catalog('furniture'))assert.ok(holder.innerHTML.includes(`value="${entry.id}"`));
 assert.equal(form.elements.modelColor.disabled,true);
 form.elements.model.value='sofa';form.onsubmit({preventDefault(){}});
 assert.deepEqual(errors,[]);assert.equal(applied.length,1);
 const item=applied[0][0].rooms[0].decor.items[0];assert.equal(item.appearance.type,'sofa');assert.equal(Object.hasOwn(item,'color'),false);
 assert.equal(applied[0][1].type,'furniture');
});
test('optional custom color is validated and persisted with the selected new furniture type',t=>{
 const {form,applied,errors,layout}=fixture(t);
 form.elements.model.value='table';form.elements.modelStyle={value:'round'};form.elements.customColor.checked=true;form.elements.customColor.onchange();assert.equal(form.elements.modelColor.disabled,false);
 form.elements.modelColor.value='#415d67';form.onsubmit({preventDefault(){}});
 assert.deepEqual(errors,[]);assert.equal(applied[0][0].rooms[0].decor.items[0].color,'#415d67');assert.equal(applied[0][0].rooms[0].decor.items[0].appearance.style,'round');
 assert.equal(layout.rooms[0].decor.items.length,0);
});
test('invalid custom colors leave the add task open and never publish a partial layout',t=>{
 const {form,applied,errors}=fixture(t);form.elements.customColor.checked=true;form.elements.modelColor.value='invalid';
 form.onsubmit({preventDefault(){}});assert.equal(applied.length,0);assert.match(errors[0],/颜色/);
});

// A placement rejection must be visible in the same task, not silently swallowed.
test('no safe placement keeps the form and source while exposing the shared task error region',t=>{
 const {form,holder,applied,errors,layout}=fixture(t,{placement:()=>null});
 layout.rooms[0].openings=[{type:'door',wall:0,offset:.5,width:.9}];
 const before=JSON.stringify(layout);form.elements.displayName.value='示例保留名称';
 form.elements.model.value='chair';form.onsubmit({preventDefault(){}});
 assert.equal(applied.length,0);assert.equal(JSON.stringify(layout),before);
 assert.equal(form.elements.displayName.value,'示例保留名称');assert.equal(form.elements.model.value,'chair');
 assert.match(errors[0],/避开门口/);
 assert.match(holder.innerHTML,/<p[^>]*data-dialog-error[^>]*role="alert"/);
 assert.match(holder.innerHTML,/class="hs-dialog-body" data-dialog-body/);
});

test('legacy add form also supports LAN secure-random fallback and retains the original draft',t=>{
 const f=fixture(t,{cryptoProvider:{getRandomValues:crypto.getRandomValues.bind(crypto)}});f.form.elements.model.value='sofa';f.form.onsubmit({preventDefault(){}});
 assert.equal(f.applied.length,1);assert.deepEqual(f.errors,[]);assert.match(f.applied[0][1].id,/::custom_[0-9a-f]{32}$/);assert.equal(f.layout.rooms[0].decor.items.length,0);
});


test('short add task updates edge finishes on style selection and safely resets when returning to a regular sofa',t=>{
 const {form,applied,errors}=fixture(t,{appearanceFields:true});
 form.elements.model.value='sofa';form.elements.model.onchange();
 assert.equal(form.elements.modelMaterial,undefined);
 form.elements.modelStyle.value='angled_right';form.elements.modelStyle.onchange();
 assert.equal(form.elements.modelMaterial.value,'fabric_marble');
 form.elements.modelMaterial.value='fabric_wood';form.elements.modelMaterial.onchange();
 assert.equal(form.elements.modelMaterial.value,'fabric_wood');
 form.elements.modelStyle.value='standard';form.elements.modelStyle.onchange();
 assert.equal(form.elements.modelMaterial,undefined);
 form.elements.modelStyle.value='angled_left';form.elements.modelStyle.onchange();
 assert.equal(form.elements.modelMaterial.value,'fabric_marble');
 form.elements.modelMaterial.value='fabric_wood';form.elements.modelMaterial.onchange();
 form.onsubmit({preventDefault(){}});
 assert.deepEqual(errors,[]);assert.equal(applied.length,1);
 const item=applied[0][0].rooms[0].decor.items[0];
 assert.equal(item.appearance.style,'angled_left');assert.equal(item.appearance.material,'fabric_wood');
});
