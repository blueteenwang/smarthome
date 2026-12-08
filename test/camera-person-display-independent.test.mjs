import {freshCameraDetection} from '../home3d/room-experience.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {cameraTrackRows} from '../home3d/camera-spatial.mjs';
import {cameraPresenceRooms} from '../home3d/household-context.mjs';
const now=10000;
const room={id:'synthetic-room',name:'Synthetic',x:8,z:-3,rotation:37,points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}]};
const layout={rooms:[room]};
const camera={id:'synthetic-camera',name:'Synthetic camera',status:'ready',sourceRevision:'synthetic-revision',frameAt:now,roomIds:[room.id],counts:{person:1,cat:0,dog:0}};
const track={id:'synthetic-track',cameraId:camera.id,roomId:room.id,kind:'person',confidence:.8,position:Model.localToWorld(room,{x:2,z:1}),accuracy:'estimated',frameAt:now,expiresAt:now+5000};
const snapshot={enabled:true,sourceRevision:camera.sourceRevision,generatedAt:now,cameras:[camera],observations:[{cameraId:camera.id,kind:'person',confidence:.8,frameAt:now}],tracks:[]};
test('detected count establishes room presence without inventing a located avatar',()=>{const rooms=cameraPresenceRooms([{id:room.id,occupancy:{value:'unknown'}}],layout,snapshot,{trusted:true,now});assert.equal(rooms[0].occupancy.peopleConfirmed,true);assert.equal(rooms[0].occupancy.reason,'camera-observed');assert.equal(cameraTrackRows(snapshot,{layout,now}).length,0);});
test('valid world coordinates in a translated rotated room render; unresolved/stale/invalid coordinates do not',()=>{assert.equal(cameraTrackRows({...snapshot,tracks:[track]},{layout,now}).length,1);for(const patch of [{roomId:'synthetic-area-not-layout-room'},{frameAt:now-5000,expiresAt:now+100},{position:{x:999,z:999}},{confidence:.39},{accuracy:'unknown'},{positionEvidence:{method:'body_estimate',radiusMeters:.1,observedAt:now}}])assert.equal(cameraTrackRows({...snapshot,tracks:[{...track,...patch}]},{layout,now}).length,0);});
class Element {constructor(){this.children=[];this.hidden=false;}append(n){this.children.push(n);}replaceChildren(){this.children=[];}setAttribute(){}}
function summary(tracks){const source=fs.readFileSync(new URL('../home3d/room-experience.mjs',import.meta.url),'utf8');const start=source.indexOf('  renderSpatialRoomSummary(){'),end=source.indexOf('  renderCameraSpatial(){',start);const method=source.slice(start,end).trim();const context=vm.createContext({Date:{now:()=>now},document:{hidden:false,createElement:()=>new Element()},setTimeout:()=>1,clearTimeout(){},cameraTrackRows,freshCameraDetection});const render=vm.runInContext('({'+method+'}).renderSpatialRoomSummary',context);const box=new Element(),rx={spatialRoomSummary:box,mode:'3d',active:true,app:{edit:false,layout,cameraSpatial:{snapshot:{...snapshot,tracks},snapshotCatalogRevision:camera.sourceRevision},catalogSource:{sourceRevision:camera.sourceRevision}}};render.call(rx);return box;}
test('fresh count with an unrenderable raw track still explains position pending',()=>{const invalid={...track,position:{x:999,z:999}};assert.equal(cameraTrackRows({...snapshot,tracks:[invalid]},{layout,now}).length,0);const box=summary([invalid]);assert.equal(box.hidden,false,'raw expiresAt alone must not suppress the position-pending summary');assert.match(box.children[0].textContent,/位置待确认/);});
test('a located pet cannot hide the pending position of a newly detected person',()=>{const pet={...track,id:'synthetic-pet',kind:'cat'};assert.equal(cameraTrackRows({...snapshot,tracks:[pet]},{layout,now}).length,1);const box=summary([pet]);assert.equal(box.hidden,false,'position coverage must match target kind, rather than total actor count');assert.match(box.children[0].textContent,/检测到 1 人/);});
test('a valid person hides the pending summary while another camera track cannot cover it',()=>{assert.equal(summary([track]).hidden,true);assert.equal(summary([{...track,cameraId:'other-synthetic-camera'}]).hidden,false);});
