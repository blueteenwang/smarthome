import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomExperience} from '../home3d/room-experience.mjs';
const now=20000;
function fixture(t){
 const previous=globalThis.document;globalThis.document={hidden:false};t.after(()=>globalThis.document=previous);
 t.mock.method(Date,'now',()=>now);t.mock.method(globalThis,'setTimeout',()=>1);t.mock.method(globalThis,'clearTimeout',()=>{});
 const camera={id:'fiction-camera',sourceRevision:'spatial-source',status:'ready',frameAt:now-100,counts:{person:1,cat:0,dog:0},calibrationState:'unconfigured'};
 const host=Object.assign(Object.create(RoomExperience.prototype),{active:true,mode:'live',cameraId:camera.id,renderSpatialRoomSummary(){},spatialCalibrationButton:{},spatialDetectionSummary:{textContent:'old count',title:'old title'},app:{active:true,catalogSource:{sourceRevision:'catalog-source'},cameraSpatial:{snapshotCatalogRevision:'catalog-source',snapshot:{enabled:true,sourceRevision:'spatial-source',cameras:[camera]}}},video:{running:true,camera:{id:camera.id},showingLive:true,frameKind:'ready',playbackAt:now,image:{naturalWidth:960,naturalHeight:540}}});
 return {host,camera,render(){host.renderCameraSpatial();return host.spatialDetectionSummary.textContent;}};
}
test('independent: waiting, retained, wrong-camera, old playback and inactive page never display a numeric absence',t=>{
 const f=fixture(t);assert.match(f.render(),/检测到 1 人/);
 for(const change of [v=>v.frameKind='connecting',v=>v.retained=true,v=>v.camera.id='other-camera',v=>v.playbackAt=now-5000,v=>v.blocked=true]){
  const before={...f.host.video,camera:{...f.host.video.camera}};change(f.host.video);assert.doesNotMatch(f.render(),/检测到|未检出/);assert.equal(f.host.spatialDetectionSummary.title,'');f.host.video=before;
 }
 f.host.active=false;assert.doesNotMatch(f.render(),/检测到|未检出/);
});
test('independent: malformed and unproven results cannot become zero counts through coercion',t=>{
 const f=fixture(t);
 for(const counts of [null,{person:null,cat:0,dog:0},{person:'0',cat:0,dog:0},{person:0,cat:null,dog:0},{person:0,cat:NaN,dog:0},{person:0,cat:0,dog:-1},{person:.5,cat:0,dog:0}]){f.camera.counts=counts;assert.doesNotMatch(f.render(),/检测到|未检出/);}
 f.camera.counts={person:0,cat:0,dog:0};delete f.host.app.cameraSpatial.snapshotCatalogRevision;delete f.host.app.catalogSource.sourceRevision;assert.doesNotMatch(f.render(),/检测到|未检出/);
});
test('independent: failed, stale, future and foreign-source results never overwrite a fresh camera image with old counts',t=>{
 const f=fixture(t);
 for(const patch of [{status:'unavailable'},{frameAt:now-5000},{frameAt:now+1},{sourceRevision:'foreign'},{frameAt:now-3100}]){const before={...f.camera};Object.assign(f.camera,patch);assert.doesNotMatch(f.render(),/检测到|未检出/);Object.assign(f.camera,before);}
 f.host.app.cameraSpatial.snapshotCatalogRevision='replaced-catalog';assert.doesNotMatch(f.render(),/检测到|未检出/);
});
test('independent: valid zero is explicitly a detection miss, positive counts and position status remain distinct',t=>{
 const f=fixture(t);f.camera.counts={person:0,cat:0,dog:0};assert.equal(f.render(),'当前画面未检出人或宠物');assert.match(f.host.spatialDetectionSummary.title,/漏检|不代表.*无人/);
 f.camera.counts={person:2,cat:1,dog:1};f.camera.calibrationState='pose_ready';assert.match(f.render(),/检测到 2 人 · 2 只宠物/);assert.match(f.render(),/自动估算/);
 f.camera.calibrationState='ready';assert.doesNotMatch(f.render(),/未校准|待确认|自动估算/);
});
