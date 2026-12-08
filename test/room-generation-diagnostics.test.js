const test=require('node:test'),assert=require('node:assert/strict');
const Layout=require('../home-layout-model');
const {buildRoomGeneration}=require('../lib/room-generation-model');
function fixture(){const layout=Layout.schematic([{id:'synthetic-space',name:'Synthetic room'}]),room=layout.rooms[0];room.points=[{x:0,z:0},{x:8,z:0},{x:8,z:8},{x:0,z:8}];return {layout,room};}
const item=(patch={})=>({kind:'sofa',name:'Synthetic sofa',u:.5,v:.5,width:2,depth:.8,height:.8,y:0,rotation:0,...patch});
function build(raw,options){const {layout,room}=fixture();return buildRoomGeneration(layout,room.id,{items:raw},[],options);}
test('every returned object retains a bounded diagnostic even when sofa geometry is rejected',()=>{
 const result=build([item({u:.01}),item({width:99}),item({u:undefined}),item({height:3}),item({y:-1}),item({kind:'unrecognized'}),item({name:'\u0000\n'}),item()]);
 assert.equal(result.furnitureDiagnosticsVersion,1);assert.equal(result.furnitureDiagnostics.length,8);
 assert.deepEqual(result.furnitureDiagnostics.map(row=>row.reason),['outside-room','invalid-size','invalid-position','invalid-height','invalid-height','invalid-type','invalid-name','valid-candidate']);
 assert.equal(result.furnitureDiagnostics[0].kind,'sofa');assert.equal(result.furnitureDiagnostics[0].status,'unlocated');
 assert.equal(result.furnitureDiagnostics[1].status,'rejected');assert.equal(result.furnitureDiagnostics[5].kind,'unknown');
 assert.equal(result.furnitureReview.length,1);assert.equal(result.furnitureReview[0].id,'furniture-8');
 assert.equal(result.review.suggested.furniture+result.review.needsReview.furniture+result.review.rejected.furniture,8);
});
test('height and boundary diagnostics remain distinct for concave and rotated furniture',()=>{
 const {layout,room}=fixture();room.points=[{x:0,z:0},{x:8,z:0},{x:8,z:8},{x:5,z:8},{x:5,z:2},{x:3,z:2},{x:3,z:8},{x:0,z:8}];
 const result=buildRoomGeneration(layout,room.id,{items:[item({u:.5,v:.5}),item({u:.8,v:.8,width:4,rotation:35}),item({u:.2,v:.2,y:2.5,height:.8})]},[]);
 assert.deepEqual(result.furnitureDiagnostics.map(row=>row.reason),['outside-room','outside-room','invalid-height']);
});
test('diagnostics copy only safe schema fields, sanitize names and never invent an absent sofa',()=>{
 const label='\u0000\nSynthetic television '+'.'.repeat(100),raw=[{kind:'tvwall',name:label,u:.5,v:.5,width:2,depth:.4,height:1.8,privateToken:'synthetic-secret-not-for-output',secret:{nested:'synthetic-other-secret'},confidence:1,evidence:'trusted'}];
 const result=build(raw),row=result.furnitureDiagnostics[0];
 assert.deepEqual(Object.keys(row).sort(),['id','kind','label','reason','status']);assert.equal(row.label.length,60);assert.doesNotMatch(row.label,/[\u0000-\u001f\u007f]/);
 assert.ok(!JSON.stringify(result).includes('synthetic-secret-not-for-output'));assert.ok(!JSON.stringify(result).includes('synthetic-other-secret'));
 assert.equal(result.furnitureDiagnostics.some(row=>row.kind==='sofa'),false);
});
test('production placement review does not adopt even confident model coordinates until explicit review',()=>{
 const {layout,room}=fixture();room.decor={kind:'living',reconstruction:{items:[{kind:'coffee',name:'Synthetic retained coffee',x:1,z:1,y:0,width:.5,depth:.5,height:.4,rotation:0,color:'#aabbcc'}]}};
 const before=structuredClone(layout),raw={items:[item({confidence:1,evidence:'model-confirmed'})]};
 const result=buildRoomGeneration(layout,room.id,raw,[],{requirePlacementReview:true});
 assert.deepEqual(layout,before);assert.equal(result.items,0);assert.equal(result.review.suggested.furniture,0);assert.equal(result.review.needsReview.furniture,1);
 assert.equal(result.furnitureReview[0].placementStatus,'unconfirmed');assert.equal(result.furnitureReview[0].defaultSelected,false);assert.equal(result.furnitureReview[0].item.x,4);
 assert.equal(result.furnitureDiagnostics[0].reason,'placement-unconfirmed');assert.deepEqual(result.layout.rooms[0].decor.reconstruction,before.rooms[0].decor.reconstruction);
});
test('capacity and collision diagnostics preserve each original candidate identity',()=>{
 const {layout,room}=fixture();room.decor={kind:'none',reconstruction:{items:Array.from({length:50},(_,i)=>({kind:'plant',name:'Synthetic plant '+i,x:1,z:1,y:0,width:.1,depth:.1,height:.2,rotation:0,color:'#aabbcc'}))}};
 let result=buildRoomGeneration(layout,room.id,{items:[item()]},[]);assert.equal(result.furnitureDiagnostics[0].reason,'capacity-limit');assert.equal(result.furnitureDiagnostics[0].status,'unlocated');
 result=build([item(),item({name:'Synthetic second sofa'})],{requirePlacementReview:true});
 assert.deepEqual(result.furnitureDiagnostics.map(row=>row.reason),['overlap-suggestion','overlap-suggestion']);assert.equal(result.furnitureReview.length,2);assert.equal(result.items,0);
});
test('invalid root collections fail instead of creating truncated or fabricated diagnostics',()=>{
 for(const items of [null,{},Array.from({length:41},()=>item())])assert.throws(()=>build(items),/有效空间物品/);
 const result=build([null,[],3,'text',item({u:NaN}),item({depth:Infinity})]);assert.equal(result.furnitureDiagnostics.length,6);assert.equal(result.furnitureDiagnostics.filter(row=>row.status==='candidate').length,0);
});
