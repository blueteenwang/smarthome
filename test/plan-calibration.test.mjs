import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import {calibrationFromSegment,calibrateLayout} from '../home3d/plan-calibration.mjs';
const plan = (width=16,depth=12) => ({imageId:'11111111-1111-4111-8111-111111111111',x:3,z:-2,width,depth,rotation:37,opacity:.7});
const segment = lengthMeters => ({start:{u:.2,v:.4},end:{u:.7,v:.4},lengthMeters});
const almost = (actual,expected,tolerance=.002) => assert.ok(Math.abs(actual-expected)<tolerance,`${actual} ≈ ${expected}`);
function fixture(){
  return Model.validate({...Model.empty(),plan:plan(),rooms:[{id:'synthetic-room',name:'示例空间',spaceId:null,x:5,z:1,rotation:30,height:2.7,color:'#40586b',points:[{x:-2,z:-1.5},{x:2,z:-1.5},{x:2,z:1.5},{x:-2,z:1.5}],openings:[{wall:0,type:'door',width:1,offset:.5}],decor:{kind:'none',floor:'stone',scale:1,x:.1,z:-.1,reconstruction:{items:[{kind:'coffee',name:'示例茶几',color:'#bbbbbb',x:.6,z:0,y:0,width:.8,depth:.8,height:.4,rotation:30}]},items:[{id:'manual_table',model:'table',name:'示例桌',x:-.7,z:0,scale:1.1,rotation:15}]}}],devices:[{entityId:'light.synthetic_lamp',roomId:'synthetic-room',x:1,z:.5,y:2.3,rotation:25}]});
}
test('two-point measurement accounts for decorative margins, resolution, aspect and image rotation',()=>{
  for(const ppm of [10,40,80])for(const padding of [[0,0],[4,2],[11,7]]){
    const width=(12+padding[0]*2)*ppm,height=(8+padding[1]*2)*ppm;
    const start={u:(padding[0]+1)*ppm/width,v:(padding[1]+1)*ppm/height};
    const end={u:(padding[0]+9)*ppm/width,v:start.v};
    const next=calibrationFromSegment(plan(16,16*height/width),{start,end,lengthMeters:8});
    almost(next.width,width/ppm);almost(next.depth,height/ppm);
    const rotated=calibrationFromSegment(plan(16,16*width/height),{start:{u:1-start.v,v:start.u},end:{u:1-end.v,v:end.u},lengthMeters:8});
    almost(rotated.width,height/ppm);almost(rotated.depth,width/ppm);
  }
});
test('diagonal and vertical measurements use the image aspect ratio rather than normalized distance alone',()=>{
  const next=calibrationFromSegment(plan(16,8),{start:{u:.1,v:.1},end:{u:.3,v:.4},lengthMeters:5});
  almost(next.width,20);almost(next.depth,10);assert.equal(next.rotation,37);assert.equal(next.x,3);assert.equal(next.z,-2);
  const vertical=calibrationFromSegment(plan(16,8),{start:{u:.4,v:.1},end:{u:.4,v:.6},lengthMeters:5});almost(vertical.width,20);almost(vertical.depth,10);
  const reverse=calibrationFromSegment(plan(16,8),{start:{u:.3,v:.4},end:{u:.1,v:.1},lengthMeters:5});almost(reverse.width,next.width);
});
test('calibration records an explicit measured segment even when the ruler was already correct',()=>{
  const original=plan(),next=calibrationFromSegment(original,segment(8));
  assert.notEqual(next,original);assert.equal(next.width,16);assert.equal(next.calibration.method,'segment');assert.deepEqual(next.calibration.start,{u:.2,v:.4});assert.equal(original.calibration,undefined);
});
test('uniform calibration rescales room geometry, door widths and placements while preserving real heights and furniture sizes',()=>{
  const source=fixture(),before=structuredClone(source),result=calibrateLayout(source,segment(16),Model),next=result.layout;
  assert.deepEqual(source,before);assert.equal(result.factor,2);assert.equal(next.plan.width,32);assert.equal(next.plan.depth,24);assert.equal(next.plan.x,3);assert.equal(next.plan.z,-2);assert.equal(next.plan.rotation,37);
  const room=next.rooms[0],item=room.decor.reconstruction.items[0];assert.equal(room.x,7);assert.equal(room.z,4);assert.equal(room.height,2.7);assert.equal(room.rotation,30);assert.equal(Model.area(room.points),Model.area(source.rooms[0].points)*4);assert.equal(room.openings[0].width,2);
  assert.equal(next.devices[0].x,2);assert.equal(next.devices[0].z,1);assert.equal(next.devices[0].y,2.3);assert.equal(next.devices[0].rotation,25);
  assert.equal(item.x,1.2);assert.equal(item.width,.8);assert.equal(item.depth,.8);assert.equal(item.height,.4);assert.equal(room.decor.items[0].x,-1.4);assert.equal(room.decor.items[0].scale,1.1);assert.equal(room.decor.x,.1);assert.equal(room.decor.scale,1);
  assert.deepEqual(next.hiddenDevices,source.hiddenDevices);assert.equal(next.revision,source.revision);assert.equal(room.spaceId,null);
});
test('shrinking a room preserves known furniture size and reports a boundary review instead of silently shrinking or moving it',()=>{
  const source=fixture();source.rooms[0].decor.reconstruction.items[0].width=2.4;
  const result=calibrateLayout(source,segment(4),Model),item=result.layout.rooms[0].decor.reconstruction.items[0];
  assert.equal(item.width,2.4);assert.equal(item.x,.3);assert.ok(result.warnings.some(row=>row.code==='furniture-boundary'));
});
test('invalid and extremely short segments cannot introduce non-finite, out-of-image or oversized layouts',()=>{
  for(const invalid of [null,{},segment(NaN),segment(Infinity),segment(0),segment(121),{...segment(8),start:{u:-.1,v:.2}},{...segment(8),end:{u:1.1,v:.2}},{...segment(8),end:{u:.2,v:.4}},{...segment(8),end:{u:.2001,v:.4001}},segment(100)])
    assert.throws(()=>calibrationFromSegment(plan(),invalid));
  assert.throws(()=>calibrateLayout({...Model.empty()},segment(8),Model),/底图/);
  assert.throws(()=>calibrationFromSegment(plan(0,0),segment(8)),/底图/);
});
test('a calibrated result that violates shared edit limits fails atomically',()=>{
  const source=fixture(),before=structuredClone(source);source.rooms[0].x=70;
  const unchanged=structuredClone(source);assert.throws(()=>calibrateLayout(source,segment(16),Model),/未修改草稿/);assert.deepEqual(source,unchanged);
  assert.equal(before.rooms[0].x,5);
});
test('repeating the same measurement is idempotent and never compounds furniture sizes',()=>{
  const first=calibrateLayout(fixture(),segment(16),Model),second=calibrateLayout(first.layout,segment(16),Model);
  almost(second.factor,1);assert.deepEqual(second.layout.rooms,first.layout.rooms);assert.deepEqual(second.layout.devices,first.layout.devices);
});
test('calibration keeps every room vertex registered to the same rotated image location',()=>{
  for(const rotation of [-127,0,41,90]){
    const input=fixture();input.rooms[0].rotation=rotation;
    const next=calibrateLayout(input,segment(12),Model),before=input.rooms[0],after=next.layout.rooms[0];
    for(let i=0;i<before.points.length;i++){
      const a=Model.localToWorld(before,before.points[i]),b=Model.localToWorld(after,after.points[i]);
      almost(b.x,input.plan.x+(a.x-input.plan.x)*next.factor);almost(b.z,input.plan.z+(a.z-input.plan.z)*next.factor);
    }
  }
});

test('arbitrary image endpoints survive millimetre quantization in shared persistence',()=>{
 for(const u of [.7,.777,.69125]){
  const layout=Model.empty();layout.plan=plan();
  const segment={start:{u:.123,v:.3},end:{u,v:.3},lengthMeters:13.143};
  const result=calibrateLayout(layout,segment,Model),stored=Model.validate(JSON.parse(JSON.stringify(result.layout)));
  assert.equal(stored.plan.calibration.lengthMeters,13.143);
  const invalid=structuredClone(stored);invalid.plan.width+=.1;assert.throws(()=>Model.validate(invalid),/标定线/);
 }
});
