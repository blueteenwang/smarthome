import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {freshCameraDetection} from '../home3d/room-experience.mjs';
const source=fs.readFileSync('home3d/room-experience.mjs','utf8'),start=source.indexOf('  renderCameraSpatial(){'),end=source.indexOf('  renderLive(){',start);
const at=100000,context=vm.createContext({freshCameraDetection,Date:{now:()=>at},Number,Math,document:{hidden:false},clearTimeout(){},setTimeout(){return 1;}});
vm.runInContext('class View{'+source.slice(start,end)+'}\nthis.View=View;',context);
function fixture(){
 const camera={id:'camera-fiction',sourceRevision:'spatial-rev',status:'ready',frameAt:at-300,counts:{person:0,cat:0,dog:0},calibrationState:'ready'};
 const view=Object.assign(Object.create(context.View.prototype),{mode:'live',active:true,cameraId:camera.id,renderSpatialRoomSummary(){},spatialCalibrationButton:{},spatialDetectionSummary:{textContent:'old',title:'old'},video:{running:true,camera:{id:camera.id},showingLive:true,frameKind:'ready',playbackAt:at-100,image:{naturalWidth:1280,naturalHeight:720}},app:{active:true,catalogSource:{sourceRevision:'catalog-rev'},cameraSpatial:{snapshotCatalogRevision:'catalog-rev',snapshot:{enabled:true,sourceRevision:'spatial-rev',cameras:[camera]}}}});
 return {view,camera,summary:view.spatialDetectionSummary,render(){view.renderCameraSpatial();return view.spatialDetectionSummary.textContent;}};
}
test('missing first frame, reconnect, retained, hidden or wrong camera never claim zero people',()=>{
 for(const patch of [{running:false},{showingLive:false},{frameKind:'connecting'},{frameKind:'recovering'},{retained:true},{blocked:true},{playbackAt:null},{playbackAt:at+1},{playbackAt:at-5001},{camera:{id:'other'}},{image:{naturalWidth:1,naturalHeight:1}}]){
  const f=fixture();Object.assign(f.view.video,patch);assert.match(f.render(),/等待当前画面/);assert.equal(f.view.spatialCalibrationButton.disabled,true);assert.equal(f.summary.title,'');
 }
 const f=fixture();f.view.active=false;assert.match(f.render(),/等待当前画面/);
});
test('catalog transition and spatial-source mismatch cannot reuse old counts',()=>{
 for(const change of [f=>f.view.app.catalogSource.sourceRevision='new',f=>f.camera.sourceRevision='old',f=>delete f.view.app.cameraSpatial.snapshot.sourceRevision,f=>delete f.view.app.cameraSpatial.snapshotCatalogRevision]){
  const f=fixture();f.camera.counts.person=2;change(f);assert.match(f.render(),/核对当前摄像头检测来源/);assert.doesNotMatch(f.summary.textContent,/检测到/);
 }
});
test('stale, future, unsynchronized or unsuccessful detection cannot show a fresh zero',()=>{
 for(const patch of [{frameAt:null},{frameAt:at+1},{frameAt:at-5000},{frameAt:at-3200},{status:'waiting'},{status:'unavailable'}]){
  const f=fixture();Object.assign(f.camera,patch);assert.doesNotMatch(f.render(),/未检出|检测到|0 人/);
 }
});
test('null, string, fractional, negative and missing counts stay unknown',()=>{
 for(const counts of [{person:null,cat:0,dog:0},{person:'0',cat:0,dog:0},{person:0,cat:null,dog:0},{person:0,cat:0},{person:-1,cat:0,dog:0},{person:1.5,cat:0,dog:0}]){
  const f=fixture();f.camera.counts=counts;assert.equal(f.render(),'正在等待新鲜检测结果');assert.doesNotMatch(f.summary.textContent,/未检出|检测到|0 人/);
 }
});
test('valid zero is a limited detection result, while positive detections survive invalidated positioning',()=>{
 const f=fixture();assert.equal(f.render(),'当前画面未检出人或宠物');assert.match(f.summary.title,/漏检.*不代表空间无人/);
 f.camera.counts={person:1,cat:0,dog:1};f.camera.calibrationState='invalidated';assert.equal(f.render(),'检测到 1 人 · 1 只宠物 · 定位需更新');
 f.camera.calibrationState='pose_ready';assert.match(f.render(),/检测到 1 人.*位置为自动估算/);
 f.camera.calibrationState='ready';assert.equal(f.render(),'检测到 1 人 · 1 只宠物');
});
