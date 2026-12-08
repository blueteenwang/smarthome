import test from 'node:test';
import assert from 'node:assert/strict';
import {arrangeRoomLabels} from '../home3d/display-policy.mjs';
const overlaps=(a,b)=>Math.abs(a.x-b.x)<(a.width+b.width)/2+5&&Math.abs(a.y-b.y)<((a.height||24)+(b.height||40))/2+4;
const room=(extra={})=>({id:'synthetic-presence-room',x:300,y:300,width:240,visible:true,...extra});
const pin=(id,x,y,width=44,height=44)=>({id,x,y,width,height,visible:true});

test('wide presence labels find a bounded second-ring opening around a dense control cluster',()=>{
 const input=room(),pins=[-80,0,80].flatMap((x,i)=>[-45,0,45].map((y,j)=>pin('synthetic-pin-'+i+'-'+j,300+x,300+y))),before=JSON.stringify({input,pins});
 const [result]=arrangeRoomLabels([input],pins);
 assert.equal(result.visible,true);assert.equal(result.x,300);assert.equal(result.y,400);
 assert.ok(pins.every(control=>!overlaps(result,control)));
 assert.ok(Math.hypot(result.x-input.x,result.y-input.y)<=130);
 assert.equal(JSON.stringify({input,pins}),before,'label placement must not move device controls or mutate inputs');
});
test('a fully blocked room label remains hidden instead of being forced over controls',()=>{
 const input=room(),pins=[pin('synthetic-occupied-screen',300,300,1200,1200)];
 const [result]=arrangeRoomLabels([input],pins);assert.equal(result.visible,false);assert.equal(result.x,input.x);assert.equal(result.y,input.y);
});
test('new candidates retain upstream visibility and ignore invisible controls',()=>{
 const hidden=room({visible:false});assert.equal(arrangeRoomLabels([hidden],[])[0].visible,false);
 const [result]=arrangeRoomLabels([room()],[{...pin('synthetic-hidden-control',300,330,1200,1200),visible:false}]);assert.equal(result.visible,true);assert.equal(result.y,330,'unblocked labels retain the existing nearest placement');
});
test('multiple wide room badges remain separated rather than claiming the same available slot',()=>{
 const labels=[room(),room({id:'synthetic-second-room'})],pins=[-80,0,80].flatMap((x,i)=>[-45,0,45].map((y,j)=>pin('synthetic-pin-'+i+'-'+j,300+x,300+y)));
 const results=arrangeRoomLabels(labels,pins);assert.ok(results.every(r=>r.visible));assert.ok(!overlaps(results[0],results[1]));assert.ok(results.every(result=>pins.every(control=>!overlaps(result,control))));
});
