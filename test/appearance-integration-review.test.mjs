import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {resolvedDeviceModel} from '../home3d/device-presentation.mjs';
import Store from '../lib/services/home-layout-store.js';
import Compiler from '../lib/household-agent-context.js';
const originalName='面板 示例主灯 左键';
const device={entity_id:'switch.synthetic_lamp',state:'off',attributes:{friendly_name:originalName}};
function room(){return {id:'synthetic-room',name:'示例空间',spaceId:'synthetic-area',height:3,x:0,z:0,rotation:0,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}};}
test('explicit custom display names retain their exact value even when equal to the original HA name',()=>{
  assert.equal(DeviceModel.displayName(device),'示例主灯');
  assert.equal(DeviceModel.displayName(device,originalName),originalName);
  assert.equal(DeviceModel.displayName(device,'我选的全称'), '我选的全称');
  assert.equal(device.attributes.friendly_name,originalName);
});
test('canonical and legacy explicit appearances take precedence over name suggestions without adding control power',()=>{
  const before=JSON.stringify(device),capabilities=DeviceModel.panelControls(device);
  assert.equal(resolvedDeviceModel(device), 'ceiling_light');
  for(const appearance of [{model:'switch'},{type:'switch',style:'standard',material:'default'}])assert.equal(resolvedDeviceModel(device,{appearance}),'switch');
  assert.equal(resolvedDeviceModel(device,{appearance:{type:'light',style:'floor',material:'default'}}),'floor_lamp');
  assert.equal(DeviceModel.quickActionAllowed(device,'power'),false);assert.equal(DeviceModel.panelActionAllowed(device,'brightness',50),false);
  assert.deepEqual(DeviceModel.panelControls(device),capabilities);assert.equal(JSON.stringify(device),before);
});
test('first legacy backup keeps all original fields and cannot be replaced by later saves of another legacy file',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-appearance-review-')),folder=path.join(dir,'home3d-data'),file=path.join(folder,'layout.json');
  fs.mkdirSync(folder);
  const original={...Model.empty(),revision:2,rooms:[room()],preservedMetadata:{purpose:'synthetic-regression-only'}};
  original.rooms[0].decor.items=[{id:'synthetic_table',model:'marble_table',x:0,z:0,rotation:37.25,scale:.8}];
  fs.writeFileSync(file,JSON.stringify(original));
  try{
    const store=Store.createHomeLayoutStore({dataDir:dir});store.load();assert.deepEqual(JSON.parse(fs.readFileSync(file)),original);
    store.save(store.get(),2);const backup=path.join(folder,'appearance-legacy-layout.json'),firstBytes=fs.readFileSync(backup,'utf8'),coherentHead=fs.readFileSync(file);assert.deepEqual(JSON.parse(firstBytes),original);
    const later={...original,revision:9,name:'另一个示例旧布局'};fs.writeFileSync(file,JSON.stringify(later));store.load();
    assert.throws(()=>store.get(),error=>error.status===503,'externally replacing only the head cannot silently diverge from saved schemes');
    assert.deepEqual(JSON.parse(fs.readFileSync(file)),later);assert.equal(fs.readFileSync(backup,'utf8'),firstBytes);
    // Restore the exact coherent head offline, then use the revision-checked
    // public write path to submit a second legacy payload legitimately.
    fs.writeFileSync(file,coherentHead);store.load();store.save(later,store.get().revision);
    assert.equal(fs.readFileSync(backup,'utf8'),firstBytes);assert.equal(JSON.parse(fs.readFileSync(file)).rooms[0].decor.items[0].appearance.material,'marble');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('household context represents canonical furniture as estimated type/style/material, never measured positions or executable authority',()=>{
  const saved=room(),now=100000;saved.decor.items=[{id:'synthetic_table',appearance:{type:'table',style:'round',material:'marble'},x:.2,z:-.3,rotation:37.25,scale:1}];
  const layout={...Model.empty(),revision:3,rooms:[saved]},context={generatedAt:now,revision:'synthetic-ctx',connection:{state:'online'},rooms:[{id:saved.id,spaceId:saved.spaceId,name:saved.name,devices:[],environment:{},activities:[],recentChanges:[]}]};
  const packet=Compiler.compileHouseholdAgentContext({layout,context,roomId:saved.id,user:{id:'synthetic-admin',role:'admin'},now});
  const item=packet.facts.furnishings[0];assert.ok(item);assert.deepEqual(item.appearance,{type:'table',style:'round',material:'marble'});assert.equal(item.certainty,'estimated');assert.equal(item.x,.2);assert.equal(item.rotation,37.25);assert.equal(packet.executable,false);assert.equal(packet.mode,'observe');
});

test('display-name provenance survives validation and explicitly choosing the original full name becomes a custom label',()=>{
  const input={...Model.empty(),rooms:[room()],devices:[{entityId:device.entity_id,roomId:'synthetic-room',x:0,z:0,y:1,rotation:0,name:originalName}]};
  const old=Model.validate(input);assert.equal(old.devices[0].name,originalName);assert.equal(Object.hasOwn(old.devices[0],'nameSource'),false);
  const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8'),start=source.indexOf('const deviceDisplayName='),end=source.indexOf('\nconst clone',start);
  assert.ok(start>=0&&end>start);const display=vm.runInNewContext(source.slice(start,end)+'\ndeviceDisplayName',{globalThis:{DeviceModel}});
  for(const nameSource of ['ha','custom']){
    const saved=Model.validate({...input,devices:[{...input.devices[0],nameSource}]});
    assert.equal(saved.devices[0].nameSource,nameSource);assert.equal(saved.devices[0].name,originalName);
    const restored=Model.validate(Model.exportLegacyAppearance(saved));assert.equal(restored.devices[0].nameSource,nameSource);
    assert.equal(display(device,saved.devices[0]),nameSource==='custom'?originalName:'示例主灯');
  }
  const named=Model.updateProperty({...old,devices:[{...old.devices[0],nameSource:'ha'}]},{type:'device',id:device.entity_id},'name',originalName);
  assert.equal(named.devices[0].nameSource,'custom');assert.equal(display(device,named.devices[0]),originalName);assert.equal(named.devices[0].entityId,device.entity_id);
  assert.equal(display(device,old.devices[0]),'示例主灯');assert.equal(input.devices[0].nameSource,undefined);
  assert.throws(()=>Model.validate({...input,devices:[{...input.devices[0],nameSource:'model-inferred'}]}),/设备名称来源无效/);
});
