const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../home-appearance-model');
const G=require('../home-layout-model');
function layout(){return G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[]}}],devices:[{entityId:'sensor.synthetic_display',roomId:'synthetic-room',x:1,z:1,y:1,rotation:37.25}]});}
test('canonical catalogues separate type, supported style and actually rendered material',()=>{
  const furniture=A.catalog('furniture');assert.equal(furniture.length,38);assert.deepEqual(furniture.find(r=>r.id==='wardrobe').styles.map(s=>s.id),['standard','smoked_hanging','rounded_end','flat_drawers','multi_door','flat_doors','smoked_double_hanging','flat_three']);assert.deepEqual(furniture.find(r=>r.id==='fridge').styles.map(s=>s.id),['standard','four_door']);assert.ok(furniture.some(row=>row.id==='dryer'));assert.ok(furniture.some(row=>row.id==='dryer'));
  assert.deepEqual(furniture.find(item=>item.id==='table').materials.map(item=>item.id),['wood','marble']);
  assert.equal(furniture.some(item=>item.id==='marble_table'||item.id==='round_table'),false);
  assert.equal(A.catalog('device').find(item=>item.id==='light').styles.length,23);
  assert.deepEqual(furniture.find(item=>item.id==='wallpanel').styles.map(item=>item.id),['standard','slatted','panelled','split','bulkhead','layered_headboard','padded_split','ceiling_return']);assert.equal(A.furnitureModel({appearance:{type:'wallpanel',style:'bulkhead'}}),'ceiling_bulkhead');
  for(const [kind,type,label] of [['furniture','table','长方形'],['furniture','sofa','双人 / 多人'],['furniture','bed','双人'],
    ['device','climate','壁挂'],['device','fan','落地'],['device','light','吊灯'],['device','cover','对开'],['device','media_player','电视']]){
    assert.equal(A.catalog(kind).find(item=>item.id===type).styles.find(item=>item.id==='standard').label,label);
  }
  assert.equal(G.Appearance,A);assert.equal(globalThis.HomeObjectAppearance,A);
  assert.throws(()=>A.catalog('__proto__'));assert.throws(()=>A.catalog('unknown'));
});
test('all legacy furniture migrate deterministically while retaining the same renderer mesh identifier',()=>{
  for(const row of G.furnitureCatalog){
    const source={model:row.id},before=JSON.stringify(source),appearance=A.normalizeFurniture(source);
    assert.equal(A.furnitureModel({appearance}),row.id,row.id);assert.deepEqual(A.normalizeFurniture({appearance}),appearance);
    assert.equal(JSON.stringify(source),before);assert.equal(Object.hasOwn(appearance,'model'),false);
  }
  assert.deepEqual(A.normalizeFurniture({model:'marble_round_table'}),{type:'table',style:'round',material:'marble'});
  assert.deepEqual(A.normalizeFurniture({appearance:{type:'sofa'}}),{type:'sofa',style:'standard',material:'fabric'});
  assert.equal(A.normalizeFurniture({id:'preset_sofa'}),undefined);
});
test('all legacy device appearances preserve visual model, color and exact existing axis scale semantics',()=>{
  for(const row of G.deviceAppearanceCatalog){
    const appearance=A.normalizeDevice({model:row.id,color:'#aabbcc',axisScale:{x:1.25}});
    assert.equal(A.deviceModel(appearance),row.id);assert.equal(appearance.color,'#aabbcc');
    assert.deepEqual(appearance.axisScale,{x:1.25,y:1,z:1});assert.deepEqual(A.normalizeDevice(appearance),appearance);
  }
  assert.deepEqual(A.normalizeDevice({axisScale:{x:1}}),{type:'auto',style:'standard',material:'default'});
});
test('validation serializes only one appearance authority and preserves layout facts without mutating input',()=>{
  const source=layout();source.rooms[0].decor.items=[{id:'synthetic_table',model:'marble_table',x:.2,z:-.3,rotation:37.25,scale:.9,color:'#eeece6',axisScale:{x:1.2,y:1,z:.8}}];
  source.devices[0].appearance={model:'tower_ac',color:'#aabbcc',axisScale:{z:.75}};
  const before=JSON.stringify(source),next=G.validate(source),item=next.rooms[0].decor.items[0];
  assert.equal(Object.hasOwn(item,'model'),false);assert.equal(Object.hasOwn(next.devices[0].appearance,'model'),false);
  assert.equal(G.furnitureModel(item),'marble_table');assert.equal(G.deviceAppearanceModel(next.devices[0].appearance),'tower_ac');
  assert.equal(next.devices[0].entityId,'sensor.synthetic_display');assert.equal(item.rotation,37.25);assert.equal(item.color,'#eeece6');
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.equal(JSON.stringify(source),before);
});
test('legacy setters and canonical property editing converge without duplicate authorities',()=>{
  const initial=layout(),selection={type:'furniture',id:'synthetic-room::synthetic_table'};
  let next=G.setFurniture(initial,selection.id,{model:'round_table',x:0,z:0,rotation:37.25});
  next=G.updateProperty(next,selection,'appearance.material','marble');assert.equal(G.furnitureModel(next.rooms[0].decor.items[0]),'marble_round_table');
  next=G.updateProperty(next,selection,'appearance.type','sofa');assert.deepEqual(next.rooms[0].decor.items[0].appearance,{type:'sofa',style:'standard',material:'fabric'});
  next=G.updateProperty(next,selection,'appearance.style','armchair');assert.equal(G.furnitureModel(next.rooms[0].decor.items[0]),'armchair');
  next=G.setFurniture(next,selection.id,{model:'single_bed'});assert.equal(G.furnitureModel(next.rooms[0].decor.items[0]),'single_bed');
  assert.equal(next.rooms[0].decor.items[0].rotation,37.25);assert.equal(Object.hasOwn(next.rooms[0].decor.items[0],'model'),false);
});
test('device legacy model changes and type changes preserve appearance-only color and dimensions',()=>{
  const selection={type:'device',id:'sensor.synthetic_display'};
  let next=G.updateProperty(layout(),selection,'appearance.color','#aabbcc');
  next=G.updateProperty(next,selection,'appearance.axisScale.x',1.25);
  next=G.updateProperty(next,selection,'appearance.model','tower_ac');
  assert.equal(G.deviceAppearanceModel(next.devices[0].appearance),'tower_ac');
  next=G.updateProperty(next,selection,'appearance.type','fan');next=G.updateProperty(next,selection,'appearance.style','ceiling');
  assert.equal(G.deviceAppearanceModel(next.devices[0].appearance),'ceiling_fan');assert.equal(next.devices[0].appearance.color,'#aabbcc');
  assert.deepEqual(next.devices[0].appearance.axisScale,{x:1.25,y:1,z:1});assert.equal(next.devices[0].entityId,selection.id);
  next=G.updateProperty(next,selection,'appearance',null);assert.equal(next.devices[0].appearance,undefined);
});
test('unknown fields, prototype objects, accessors and unsupported material combinations are rejected without evaluation',()=>{
  let reads=0;const accessor={type:'table'};Object.defineProperty(accessor,'style',{get(){reads++;return 'round';}});
  for(const appearance of [accessor,{type:'table',style:'floor'},{type:'table',material:'fabric'},{type:'chair',material:'marble'},{type:'table',tools:[]},Object.create({type:'table'}),[]])assert.throws(()=>A.normalizeFurniture({appearance}));
  assert.equal(reads,0);
  const deviceAccessor={};Object.defineProperty(deviceAccessor,'model',{get(){reads++;return 'fan';}});assert.throws(()=>A.normalizeDevice(deviceAccessor));assert.equal(reads,0);
  for(const appearance of [{type:'fan',service:'turn_on'},{type:'fan',material:'marble'},{type:'fan',axisScale:{x:NaN}},{type:'fan',axisScale:{y:11}},{type:'fan',axisScale:{rotate:1}},JSON.parse('{"type":"fan","__proto__":{}}')])assert.throws(()=>A.normalizeDevice(appearance));
});
test('mixed legacy/canonical input must agree and cannot silently replace a different shape or finish',()=>{
  assert.deepEqual(A.normalizeFurniture({model:'marble_table',appearance:{type:'table',material:'marble'}}),{type:'table',style:'standard',material:'marble'});
  assert.throws(()=>A.normalizeFurniture({model:'table',appearance:{type:'table',material:'marble'}}));
  assert.throws(()=>G.setFurniture(layout(),'synthetic-room::synthetic_table',{model:'table',appearance:{type:'table',material:'marble'}}));
  assert.throws(()=>A.normalizeDevice({model:'fan',type:'climate'}));
  assert.deepEqual(A.normalizeDevice({model:'tower_ac',type:'climate',style:'tower'}),{type:'climate',style:'tower',material:'default'});
});
test('media wall is a television stand style with reversible mesh projection and no new furniture type',async()=>{
  const appearance={type:'tvstand',style:'media_wall',material:'default'},catalog=A.catalog('furniture');
  assert.equal(catalog.length,38);assert.ok(catalog.some(row=>row.id==='dryer'));assert.equal(catalog.some(row=>row.id==='media_wall'),false);
  assert.deepEqual(catalog.find(row=>row.id==='tvstand').styles.map(row=>row.id),['standard','media_wall','stone_wall']);
  assert.deepEqual(A.normalizeFurniture({model:'media_wall'}),appearance);assert.equal(A.furnitureModel({appearance}),'media_wall');
  const stoneAppearance={type:'tvstand',style:'stone_wall',material:'default'};
  assert.deepEqual(A.normalizeFurniture({model:'stone_media_wall'}),stoneAppearance);assert.equal(A.furnitureModel({appearance:stoneAppearance}),'stone_media_wall');
  assert.deepEqual(A.normalizeFurniture({model:'tvstand'}),{type:'tvstand',style:'standard',material:'default'});
  assert.equal(A.furnitureModel({model:'tvstand'}),'tvstand');assert.throws(()=>A.normalizeDevice({type:'media_wall'}));
  const F=await import('../home3d/furniture-library.mjs');
  assert.match(F.appearanceEditor('furniture',appearance),/value="media_wall" selected>电视墙＋悬浮柜/);
  assert.deepEqual(F.furnitureRows(catalog,{query:'电视墙 悬浮柜'}).map(row=>row.id),['tvstand']);
});
test('media wall style edits retain placement color size siblings and device authority across save projections',()=>{
  let source=G.setFurniture(layout(),'synthetic-room::synthetic_console',{model:'tvstand',x:.3,z:-.5,rotation:37.25,scale:.9,color:'#aabbcc',axisScale:{x:1.2,y:.8,z:1.1}});
  source=G.setFurniture(source,'synthetic-room::synthetic_neighbor',{model:'coffee_table',x:2,z:1});
  const original=structuredClone(source),selection={type:'furniture',id:'synthetic-room::synthetic_console'};
  const next=G.updateProperty(source,selection,'appearance.style','media_wall'),item=next.rooms[0].decor.items[0];
  assert.equal(G.furnitureModel(item),'media_wall');assert.deepEqual({...item,appearance:original.rooms[0].decor.items[0].appearance},original.rooms[0].decor.items[0]);
  assert.deepEqual(next.rooms[0].decor.items[1],original.rooms[0].decor.items[1]);assert.deepEqual(next.devices,original.devices);
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);
  assert.deepEqual(G.updateProperty(next,selection,'appearance.style','standard'),original);assert.deepEqual(source,original);
});
test('TV mount is optional, strictly enumerated and supported only by automatic or standard television appearances',()=>{
  assert.equal(Object.hasOwn(A.normalizeDevice({type:'media_player'}),'mount'),false);
  for(const mount of ['wall','stand'])for(const type of ['auto','media_player'])assert.equal(A.normalizeDevice({type,mount}).mount,mount);
  for(const mount of ['ceiling','',null,undefined,1,{}])assert.throws(()=>A.normalizeDevice({type:'media_player',mount}));
  for(const appearance of [{type:'fan'},{type:'light'},{type:'media_player',style:'speaker'},{model:'speaker'}])assert.throws(()=>A.normalizeDevice({...appearance,mount:'wall'}));
});
test('TV mount changes preserve entity pose color and axes across JSON and legacy exports including default auto',async()=>{
  const F=await import('../home3d/furniture-library.mjs'),selection={type:'device',id:'sensor.synthetic_display'};
  let next=G.updateProperty(layout(),selection,'appearance.mount','wall');
  assert.equal(next.devices[0].appearance.type,'auto');assert.equal(next.devices[0].appearance.mount,'wall');
  next=G.updateProperty(next,selection,'appearance.type','media_player');
  next=G.updateProperty(next,selection,'appearance.color','#aabbcc');next=G.updateProperty(next,selection,'appearance.axisScale.x',1.25);
  const device=structuredClone(next.devices[0]);
  assert.equal(device.appearance.mount,'wall');assert.equal(device.rotation,37.25);
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);
  const stand=G.updateProperty(next,selection,'appearance.mount','stand');
  assert.deepEqual({...stand.devices[0],appearance:device.appearance},device);assert.equal(stand.devices[0].appearance.mount,'stand');
  const speaker=G.updateProperty(next,selection,'appearance.style','speaker');
  assert.equal(Object.hasOwn(speaker.devices[0].appearance,'mount'),false);assert.equal(speaker.devices[0].appearance.color,'#aabbcc');assert.deepEqual(speaker.devices[0].appearance.axisScale,{x:1.25,y:1,z:1});
  const fan=G.updateProperty(next,selection,'appearance.type','fan');assert.equal(fan.devices[0].appearance.mount,undefined);
  assert.equal(F.updateDeviceAppearance(device.appearance,'style','speaker').mount,undefined);
  assert.equal(F.updateDeviceAppearance(device.appearance,'model','speaker').mount,undefined);
  assert.equal(F.updateDeviceAppearance(device.appearance,'type','auto').mount,'wall');
});
test('reference furnishings reuse sofa and chair styles while island defaults to marble with reversible aliases',async()=>{
  const F=await import('../home3d/furniture-library.mjs'),rows=[['lounge_armchair','sofa','lounge','fabric'],['upholstered_chair','chair','upholstered','default'],['marble_island','island','standard','marble'],['island','island','standard','wood']];
  assert.deepEqual(A.normalizeFurniture({appearance:{type:'island'}}),{type:'island',style:'standard',material:'marble'});
  let next=layout();
  for(const [index,[model,type,style,material]] of rows.entries()){
    const appearance={type,style,material};assert.deepEqual(A.normalizeFurniture({model}),appearance);assert.equal(A.furnitureModel({appearance}),model);
    next=G.setFurniture(next,'synthetic-room::synthetic_reference_'+index,{appearance,x:index*.5,z:0,rotation:37.25,axisScale:{x:1.2,y:.9,z:.8},color:'#e8dfd1'});
  }
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);
  assert.deepEqual(next.devices,layout().devices);
  for(const [query,type] of [['中岛','island'],['弧背','sofa'],['软包','chair']])assert.ok(F.furnitureRows(A.catalog('furniture'),{query}).some(row=>row.id===type));
  assert.match(F.appearanceEditor('furniture',{type:'chair',style:'upholstered',material:'default'}),/软包餐椅/);
  assert.deepEqual(F.furniturePalette('upholstered_chair'),F.furniturePalette('sofa'));
  assert.deepEqual(F.furniturePalette('marble_island'),F.furniturePalette('marble_table'));
});
test('ring and oval light styles remain visual-only aliases and preserve television mounting and device identity',()=>{
  let next=layout();
  const selected={type:'device',id:next.devices[0].entityId};
  for(const [style,model] of [['ring','ring_pendant'],['oval','oval_pendant']]){
    assert.equal(A.deviceModel({type:'light',style}),model);assert.deepEqual(A.normalizeDevice({model}),{type:'light',style,material:'default'});
    next=G.updateProperty(next,selected,'appearance.type','light');next=G.updateProperty(next,selected,'appearance.style',style);
    assert.equal(next.devices[0].entityId,layout().devices[0].entityId);assert.equal(next.devices[0].rotation,37.25);
    assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);
    assert.throws(()=>A.normalizeDevice({type:'light',style,mount:'wall'}));
  }
  assert.equal(A.normalizeDevice({type:'media_player',mount:'wall'}).mount,'wall');
});
test('new pendant presentation bounds follow native geometry and independent axes without changing actual domain',async()=>{
  const {deviceModelDimensions,deviceVisualKind}=await import('../home3d/device-presentation.mjs');
  for(const [style,width,depth] of [['ring',1,.95],['oval',1.25,.4]]){
    const placement={entityId:'sensor.synthetic_display',appearance:{type:'light',style,axisScale:{x:2,y:.5,z:1.5}}};
    const dimensions=deviceModelDimensions(placement);
    assert.equal(dimensions.width,width*2);assert.equal(dimensions.depth,depth*1.5);assert.equal(dimensions.bottom,-.18);assert.equal(dimensions.top,.18);assert.equal(dimensions.height,.36);
    assert.equal(deviceVisualKind({entity_id:placement.entityId},placement).kind,'light');assert.equal(placement.entityId,'sensor.synthetic_display');
    assert.equal(deviceModelDimensions(placement,{base:true}).width,width);
  }
});
test('central duct vent is an explicit climate style that preserves old choices and layout-only edits',async()=>{
  const {resolvedDeviceModel,deviceVisualKind,deviceModelDimensions,deviceHeightStep}=await import('../home3d/device-presentation.mjs'),F=await import('../home3d/furniture-library.mjs');
  const appearance={type:'climate',style:'duct',material:'default'},selection={type:'device',id:'sensor.synthetic_display'};
  assert.deepEqual(A.normalizeDevice({model:'duct_ac'}),appearance);assert.equal(A.deviceModel(appearance),'duct_ac');
  assert.deepEqual(A.catalog('device').find(row=>row.id==='climate').styles.map(row=>row.id),['standard','tower','duct']);
  assert.equal(A.deviceModel({type:'climate'}),'climate');assert.equal(A.deviceModel({type:'climate',style:'tower'}),'tower_ac');
  assert.match(F.appearanceEditor('device',appearance),/value="duct" selected>中央空调长条风口/);
  const entity={entity_id:'climate.synthetic_system',attributes:{friendly_name:'中央空调',manufacturer:'Synthetic duct manufacturer'}};
  assert.equal(resolvedDeviceModel(entity,{}),'climate','name and manufacturer do not opt into a duct model');
  let next=G.updateProperty(layout(),selection,'appearance.type','climate');
  next=G.updateProperty(next,selection,'appearance.color','#e8dfd1');next=G.updateProperty(next,selection,'appearance.axisScale.x',2);
  const before=structuredClone(next);next=G.updateProperty(next,selection,'appearance.style','duct');
  assert.deepEqual({...next.devices[0],appearance:before.devices[0].appearance},before.devices[0]);
  assert.equal(next.devices[0].appearance.color,'#e8dfd1');assert.deepEqual(next.devices[0].appearance.axisScale,{x:2,y:1,z:1});
  assert.equal(deviceVisualKind({entity_id:selection.id},next.devices[0]).kind,'climate');
  assert.deepEqual(deviceModelDimensions(next.devices[0]),{width:3,depth:.18,height:.16,bottom:-.08,top:.08});
  assert.equal(deviceModelDimensions(next.devices[0],{base:true}).width,1.5);
  assert.equal(deviceHeightStep({...next.devices[0],y:2.9},{entity_id:selection.id},{height:3},1),2.92);
  assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);
  assert.throws(()=>A.normalizeDevice({type:'light',style:'duct'}));assert.throws(()=>A.normalizeDevice({...appearance,mount:'wall'}));
  assert.deepEqual(G.updateProperty(next,selection,'appearance.style','standard'),before);
});
test('marble coffee table extends the same type and preserves the existing default material enum and exact placement',async()=>{
  const F=await import('../home3d/furniture-library.mjs'),row=A.catalog('furniture').find(r=>r.id==='coffee_table');
  assert.deepEqual(row.materials,[{id:'default',label:'木质'},{id:'marble',label:'大理石'}]);
  assert.deepEqual(A.normalizeFurniture({model:'coffee_table'}),{type:'coffee_table',style:'standard',material:'default'});
  assert.deepEqual(A.normalizeFurniture({model:'marble_coffee_table'}),{type:'coffee_table',style:'standard',material:'marble'});
  const initial=G.setFurniture(layout(),'synthetic-room::synthetic_coffee',{model:'coffee_table',x:.5,z:-.4,rotation:37.25,color:'#353a3d',axisScale:{x:1.1,y:.8,z:.7}}),selection={type:'furniture',id:'synthetic-room::synthetic_coffee'};
  const next=G.updateProperty(initial,selection,'appearance.material','marble'),item=next.rooms[0].decor.items[0];
  assert.equal(G.furnitureModel(item),'marble_coffee_table');assert.deepEqual({...item,appearance:initial.rooms[0].decor.items[0].appearance},initial.rooms[0].decor.items[0]);assert.deepEqual(next.devices,initial.devices);
  assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);
  assert.deepEqual(G.updateProperty(next,selection,'appearance.material','default'),initial);
  assert.match(F.appearanceEditor('furniture',item.appearance),/value="marble" selected>大理石/);
  assert.equal(F.furnitureIconPath('marble_coffee_table'),F.furnitureIconPath('coffee_table'));
  assert.deepEqual(F.furniturePalette('marble_coffee_table'),F.furniturePalette('marble_table'));
  assert.equal(A.catalog('furniture').filter(r=>r.id==='coffee_table').length,1);
});
test('handleless utility cabinet is an optional sideboard style retaining legacy appearance and all layout-only properties',async()=>{
  const F=await import('../home3d/furniture-library.mjs'),appearance={type:'sideboard',style:'utility',material:'default'};
  assert.deepEqual(A.normalizeFurniture({model:'utility_cabinet'}),appearance);assert.equal(A.furnitureModel({appearance}),'utility_cabinet');
  assert.deepEqual(A.normalizeFurniture({model:'sideboard'}),{type:'sideboard',style:'standard',material:'default'});
  const initial=G.setFurniture(layout(),'synthetic-room::synthetic_cabinet',{model:'sideboard',x:.4,z:-.5,rotation:37.25,scale:.8,axisScale:{x:1.6,y:1.1,z:.7},color:'#e8e2d7'}),selection={type:'furniture',id:'synthetic-room::synthetic_cabinet'},next=G.updateProperty(initial,selection,'appearance.style','utility');
  assert.deepEqual({...next.rooms[0].decor.items[0],appearance:initial.rooms[0].decor.items[0].appearance},initial.rooms[0].decor.items[0]);assert.deepEqual(next.devices,initial.devices);
  assert.deepEqual(G.validate(G.exportLegacyAppearance(next)),next);assert.deepEqual(G.validate(JSON.parse(JSON.stringify(next))),next);assert.deepEqual(G.updateProperty(next,selection,'appearance.style','standard'),initial);
  assert.match(F.appearanceEditor('furniture',appearance),/value="utility" selected>无拉手地柜/);
  assert.ok(F.furnitureRows(A.catalog('furniture'),{query:'无拉手 地柜'}).some(r=>r.id==='sideboard'));
  assert.equal(A.catalog('furniture').some(r=>r.id==='utility_cabinet'),false);assert.throws(()=>A.normalizeDevice({type:'utility_cabinet'}));
});
