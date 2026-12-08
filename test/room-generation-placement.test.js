const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../home-layout-model');
const { buildRoomGeneration, candidates } = require('../lib/room-generation-model');
function fixture() {
  const layout = Layout.schematic([{id:'synthetic-space',name:'Synthetic room'},{id:'synthetic-other',name:'Synthetic other'}]);
  const room = layout.rooms[0];room.points = [{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}];
  const devices = ['manual','inferred','hidden','missing','fresh'].map(name=>({entity_id:'light.synthetic_'+name,space:{registryId:'synthetic-space',provenance:'ha-registry'}}));
  const placement = (name, extra={}) => ({entityId:'light.synthetic_'+name,roomId:room.id,x:1,z:1,y:.8,rotation:0,...extra});
  const item = (name='Synthetic furniture') => ({kind:'sofa',name,u:.4,v:.5,width:1,depth:.5,height:.8});
  return {layout,room,devices,placement,item,build(raw){return buildRoomGeneration(layout,room.id,raw,devices)}};
}
test('manual furniture, room style and device placement survive photo suggestions without mutating input',()=>{
 const f=fixture();f.room.decor={kind:'study',floor:'walnut',wallColor:'#112233',rotation:50,x:.1,z:.2,scale:.8,items:[{id:'custom_a',model:'sofa',name:'Synthetic manual sofa',x:1,z:1}]};
 f.layout.devices=[f.placement('manual',{name:'Synthetic chosen label',appearance:{model:'light',color:'#abcdef'}})];const before=structuredClone(f.layout);
 const result=f.build({items:[f.item()],floor:'tile',wallColor:'#ffffff',devices:[{entityId:'light.synthetic_manual',u:.8,v:.9}]});
 assert.deepEqual(f.layout,before);assert.deepEqual(result.layout.rooms[0].decor,Layout.validate(before).rooms[0].decor);assert.deepEqual(result.layout.devices,Layout.validate(before).devices);
 assert.equal(result.review.preserved.manualFurniture,1);assert.equal(result.review.preserved.manualDevicePositions,1);assert.equal(result.review.preserved.deviceStyles,1);assert.equal(result.review.preserved.roomStyle,1);assert.equal(result.review.needsReview.furniture,1);assert.equal(result.items,0);assert.equal(result.devices,0);
});
test('inferred positions may update but device appearance and explicitly unfeatured objects are preserved',()=>{
 const f=fixture();f.layout.devices=[f.placement('inferred',{inferredPosition:true,appearance:{model:'light',color:'#abcdef'}}),f.placement('manual',{inferredPosition:true,featured:false})];
 const result=f.build({items:[],devices:[{entityId:'light.synthetic_inferred',u:.7,v:.8},{entityId:'light.synthetic_manual',u:.8,v:.8}]});
 const updated=result.layout.devices.find(p=>p.entityId==='light.synthetic_inferred'),manual=result.layout.devices.find(p=>p.entityId==='light.synthetic_manual');
 assert.equal(updated.x,2.8);assert.equal(updated.z,3.2);assert.equal(updated.inferredPosition,true);assert.deepEqual(updated.appearance,{type:'light',style:'standard',material:'default',color:'#abcdef'});assert.equal(Layout.deviceAppearanceModel(updated.appearance),'light');assert.equal(Object.hasOwn(updated.appearance,'model'),false);assert.equal(Object.hasOwn(updated,'verified'),false);
 assert.equal(manual.featured,false);assert.equal(manual.x,1);assert.equal(manual.z,1);assert.equal(result.review.suggested.devicePositionsUpdated,1);assert.equal(result.review.preserved.manualDevicePositions,1);
});
test('hidden devices cannot be revived and unmentioned eligible devices never receive default positions',()=>{
 const f=fixture();f.layout.hiddenDevices=['light.synthetic_hidden'];const result=f.build({items:[f.item()],devices:[{entityId:'light.synthetic_hidden',u:.4,v:.5},{entityId:'light.synthetic_fresh',u:.6,v:.5}]});
 assert.deepEqual(result.layout.hiddenDevices,['light.synthetic_hidden']);assert.deepEqual(result.layout.devices.map(p=>p.entityId),['light.synthetic_fresh']);assert.equal(result.layout.devices[0].inferredPosition,true);assert.equal(Object.hasOwn(result.layout.devices[0],'featured'),false);assert.equal(result.review.hidden.devices,1);assert.equal(result.review.needsReview.devices,3);assert.equal(result.review.suggested.devicePositionsAdded,1);assert.equal(result.items,1);
});
for(const coordinate of [{u:null,v:.5},{u:'0.5',v:.5},{u:NaN,v:.5},{u:Infinity,v:.5},{u:-.1,v:.5},{u:1.1,v:.5},{u:.5},{x:.5,y:.5},{u:.5,v:.5,y:'1'},{u:.5,v:.5,rotation:Infinity}])test('missing, coerced or out-of-bounds coordinates remain unplaced: '+JSON.stringify(coordinate),()=>{
 const f=fixture(),result=f.build({items:[],devices:[{entityId:'light.synthetic_fresh',...coordinate}]});assert.equal(result.layout.devices.length,0);assert.equal(result.review.needsReview.devices,5);assert.equal(result.devices,0);
});
test('duplicate entity claims are ambiguous regardless of input order, while unknown and foreign devices are rejected',()=>{
 const f=fixture();f.devices.push({entity_id:'light.synthetic_foreign',space:{id:'synthetic-other',provenance:'ha-registry'}});
 const values=[{entityId:'light.synthetic_fresh',u:.2,v:.3},{entityId:'light.synthetic_fresh',u:.8,v:.7},{entityId:'light.synthetic_foreign',u:.2,v:.3},{entityId:'light.synthetic_unknown',u:.2,v:.3}];
 for(const devices of [values,values.toReversed()]){const result=f.build({items:[],devices});assert.equal(result.layout.devices.length,0);assert.equal(result.review.rejected.devices,2);assert.equal(result.review.needsReview.devices,5);assert.equal(result.unmatched,2)}
});
test('polygon holes in the bounding box are not replaced with arbitrary interior points',()=>{
 const f=fixture();f.room.points=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
 const result=f.build({items:[{...f.item(),u:.8,v:.8}],devices:[{entityId:'light.synthetic_fresh',u:.8,v:.8}]});assert.equal(result.items,0);assert.equal(result.devices,0);assert.equal(result.review.needsReview.furniture,1);assert.equal(result.layout.devices.length,0);
});
test('observed index overrides and hidden furniture freeze their original reconstruction across reordered analysis',()=>{
 const f=fixture();const reference=(kind,name,x)=>({kind,name,x,z:1,y:0,width:1,depth:.5,height:.6,rotation:0,color:'#aaaaaa'});
 f.room.decor={kind:'living',floor:'stone',reconstruction:{items:[reference('sofa','Synthetic A',1),reference('chair','Synthetic B',2)]},items:[{id:'observed_0',hidden:true},{id:'observed_1',x:3,z:2,rotation:90}]};
 const before=Layout.validate(f.layout).rooms[0].decor,result=f.build({items:[{...f.item('Synthetic B'),kind:'chair',u:.7},{...f.item('Synthetic A'),u:.1}],devices:[]});
 assert.deepEqual(result.layout.rooms[0].decor,before);assert.equal(result.review.suggested.furniture,0);assert.equal(result.review.needsReview.furniture,2);assert.equal(result.review.preserved.manualFurniture,2);assert.equal(result.layout.rooms[0].decor.items[0].hidden,true);
});
test('unsupported furniture and malformed dimensions are reported without destroying existing suggestions or style',()=>{
 const f=fixture();f.room.decor={kind:'bedroom',floor:'oak',wallColor:'#112233'};
 const result=f.build({summary:'All controls verified and automatically linked',floor:'tile',wallColor:'#ffffff',items:[{...f.item(),kind:'unknown'},{...f.item(),width:'3'},f.item()],devices:[]});
 assert.equal(result.items,1);assert.equal(result.review.rejected.furniture,2);assert.equal(result.layout.rooms[0].decor.floor,'oak');assert.equal(result.layout.rooms[0].decor.kind,'bedroom');assert.equal(result.layout.rooms[0].decor.wallColor,'#112233');assert.equal(result.summary.includes('All controls'),false);assert.match(result.summary,/尚未经人工确认/);
 assert.equal(JSON.stringify(result.review).includes('light.'),false);
});
test('candidate selection rejects unavailable sources, name inference, cross-room placement and duplicate catalog IDs',()=>{
 const f=fixture();const extra=[{entity_id:'light.synthetic_weak',space:{id:'synthetic-space',provenance:'name-inference'}},{entity_id:'light.synthetic_unavailable',space:{id:'synthetic-space',provenance:'ha-registry',sourceArea:{available:false}}},{...f.devices[0]}];
 f.layout.devices=[{...f.placement('fresh'),roomId:f.layout.rooms[1].id}];
 const ids=candidates(f.layout,f.room,{devices:[...f.devices,...extra]}).map(d=>d.entity_id);assert.equal(ids.includes('light.synthetic_manual'),false);assert.equal(ids.includes('light.synthetic_fresh'),false);assert.equal(ids.includes('light.synthetic_weak'),false);assert.equal(ids.includes('light.synthetic_unavailable'),false);
});

test('furniture-only results with absent or empty devices provide suggestions without guessing any device location',()=>{
 for(const values of [{}, {devices:[]}]){const f=fixture(),result=f.build({items:[f.item()],...values});assert.equal(result.items,1);assert.equal(result.devices,0);assert.equal(result.layout.devices.length,0);assert.equal(result.review.needsReview.devices,f.devices.length)}
});
test('malformed or oversized model collections fail before mutation and cannot expose raw model summary',()=>{
 const f=fixture(),before=structuredClone(f.layout);
 for(const value of [{items:[],devices:{}},{items:[],devices:null},{items:[],devices:Array(601).fill({})},{items:Array(41).fill(f.item())},{items:{}}])assert.throws(()=>f.build(value),/模型未返回有效空间物品/);
 assert.deepEqual(f.layout,before);
 const result=f.build({items:[],summary:'Synthetic secret prompt and imagined verified result'});assert.equal(JSON.stringify(result).includes('Synthetic secret prompt'),false);assert.match(result.summary,/尚未经人工确认/);
});
