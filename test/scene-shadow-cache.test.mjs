import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {markPerformancePhase,markPerformanceDraw} from '../home3d/performance-segments.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from '../home3d/mobile-render-policy.mjs';
import {updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const c=vm.createContext({ApplianceModelScene,markPerformancePhase,markPerformanceDraw,mobileRenderPolicy,shouldRefreshShadow,Date,Math,console,updateWallSectionCaps,globalThis:{HomeLayout:{}}});
vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.ShadowScene=HomeScene;this.poseChanged=shadowPoseChanged;',c);
const pose=()=>({visible:true,position:{x:0,y:0,z:0},rotation:{x:0,y:0,z:0},scale:{x:1,y:1,z:1},userData:{},children:[],parent:{visible:true}});
function scene(){const s=Object.create(c.ShadowScene.prototype);Object.assign(s,{renderer:{shadowMap:{}},deviceNodes:new Map(),furnitureNodes:new Map(),cameraActors:{rows:new Map(),group:{visible:true}}});return s;}
function frame(s){s.updateShadowCache();return s.renderer.shadowMap.needsUpdate;}
test('static scene reuses one shadow result while the ordinary render loop stays independent',()=>{const s=scene();s.deviceNodes.set('d',pose());s.furnitureNodes.set('f',pose());assert.equal(frame(s),true);for(let i=0;i<50;i++)assert.equal(frame(s),false);s.shadowDirty=true;assert.equal(frame(s),true);assert.equal(frame(s),false);});
test('dragging or hiding a physical root invalidates its cached shadow',()=>{const s=scene(),n=pose();s.deviceNodes.set('d',n);frame(s);n.position.x=.2;assert.equal(frame(s),true);assert.equal(frame(s),false);n.parent.visible=false;assert.equal(frame(s),true);});
test('curtain fraction and drying rack height update shadows with unchanged HA state',()=>{const s=scene(),n=pose();n.userData.coverDisplay={displayFraction:0};n.userData.airerDisplay={drop:.14};s.deviceNodes.set('d',n);frame(s);n.userData.coverDisplay.displayFraction=.12;assert.equal(frame(s),true);assert.equal(frame(s),false);n.userData.airerDisplay.drop=.3;assert.equal(frame(s),true);});
test('fan rotor and air conditioner louvers keep their physical shadows animated',()=>{const s=scene(),n=pose(),rotor=pose(),louver=pose();n.userData.applianceDisplay={rotor,louvers:[louver]};s.deviceNodes.set('d',n);frame(s);rotor.rotation.y=.1;assert.equal(frame(s),true);louver.rotation.x=.2;assert.equal(frame(s),true);assert.equal(frame(s),false);});
test('robot motion and side brushes invalidate independently of telemetry revisions',()=>{const s=scene(),n=pose(),root=pose(),brush=pose();n.userData.vacuumDisplay={root,brushes:[brush]};s.deviceNodes.set('v',n);frame(s);brush.rotation.y=.3;assert.equal(frame(s),true);root.rotation.y=.1;assert.equal(frame(s),true);n.position.z=.2;assert.equal(frame(s),true);});
test('furniture transforms and late model attachment invalidate shadows',()=>{const s=scene(),n=pose();s.furnitureNodes.set('f',n);frame(s);n.rotation.y=1;assert.equal(frame(s),true);n.children.push(pose());assert.equal(frame(s),true);n.userData.referenceModel='loaded';assert.equal(frame(s),true);assert.equal(frame(s),false);});
test('pet targets disappearing or a hidden populated actor group cannot leave stale shadows',()=>{const s=scene(),n=pose();s.cameraActors.rows.set('pet',{kind:'dog',node:n,motionUntil:0});frame(s);assert.equal(frame(s),false);s.cameraActors.group.visible=false;assert.equal(frame(s),true);assert.equal(frame(s),false);s.cameraActors.rows.delete('pet');assert.equal(frame(s),true);assert.equal(frame(s),false);s.cameraActors.group.visible=true;assert.equal(frame(s),false,'an empty group casts no shadows');});
test('neutral people do not invalidate house shadows while their deletion still wakes the display',()=>{const s=scene(),n=pose();frame(s);assert.equal(frame(s),false);s.cameraActors.rows.set('person',{kind:'person',node:n,motionUntil:0});assert.equal(frame(s),false);n.position.x=.5;assert.equal(frame(s),false);s.renderDirty=false;s.cameraActors.setSnapshot=()=>s.cameraActors.rows.delete('person');s.setCameraSpatial({enabled:true,tracks:[]});assert.equal(s.cameraActors.rows.size,0);assert.equal(s.renderDirty,true);assert.equal(frame(s),false);});
test('cutaway interpolation invalidates only actual plane changes and then settles',()=>{const s=scene();s.openScene={updateCutaway:()=>false};s.compatibleClips=[];s.updateCutaway(.05);assert.notEqual(s.shadowDirty,true);s.openScene.updateCutaway=()=>true;s.updateCutaway(.05);assert.equal(s.shadowDirty,true);});
test('idle cadence preserves camera interaction, motion and immediate event wakeups',()=>{const s=scene();assert.equal(s.renderInterval(1000),200);s.visualMotion=true;assert.equal(s.renderInterval(1000),50);s.interacting=true;assert.equal(s.renderInterval(1000),16);s.interacting=false;s.cameraMotionUntil=1100;assert.equal(s.renderInterval(1000),16);assert.equal(s.renderInterval(1000,true),100);s.renderDirty=true;assert.equal(s.renderInterval(1000,true),0);});
test('physical curtain and airer changes retain smooth cadence even when incoming HA state is unchanged',()=>{const s=scene(),n=pose();s.deviceNodes.set('d',n);n.userData.coverDisplay={state:{known:true},displayFraction:.1,target:.8};assert.equal(s.hasVisualMotion(1000),true);n.userData.coverDisplay.displayFraction=.8;assert.equal(s.hasVisualMotion(1000),false);n.userData.airerDisplay={motionActive:true};assert.equal(s.hasVisualMotion(1000),true);});
test('lighting fade and presence tint transition do not fall back to idle cadence',()=>{const s=scene();s.roomLighting={channels:new Map([['x',{current:.2,source:{energy:1}}]])};assert.equal(s.hasVisualMotion(1000),true);s.roomLighting.channels.get('x').current=1;assert.equal(s.hasVisualMotion(1000),false);s.presenceOverlay={active:true,edit:false,rows:[{state:{kind:'presence'},fillTarget:.1,lineTarget:0,fill:{material:{opacity:0}},line:{material:{opacity:0}}}]};assert.equal(s.hasVisualMotion(1000),true);s.presenceOverlay.rows[0].fill.material.opacity=.1;assert.equal(s.hasVisualMotion(1000),false);});
test('TV animation, live video and central AC keep the established animated cadence',()=>{const s=scene(),n=pose();s.deviceNodes.set('d',n);n.userData.televisionDisplay={animating:true};assert.equal(s.hasVisualMotion(),true);n.userData.televisionDisplay.animating=false;n.userData.centralAirDisplay={motionActive:true};assert.equal(s.hasVisualMotion(),true);n.userData.centralAirDisplay.motionActive=false;s.televisionPreview={video:{paused:false,ended:false}};assert.equal(s.hasVisualMotion(),true);s.televisionPreview.video.paused=true;assert.equal(s.hasVisualMotion(),false);});
test('camera-target interpolation and fading preserve visual motion until settled or expired',()=>{const s=scene(),n=pose(),row={node:n,track:{position:{x:1,z:0},frameAt:0},motionUntil:0};s.cameraActors.rows.set('p',row);assert.equal(s.hasVisualMotion(1000),true);n.position.x=1;assert.equal(s.hasVisualMotion(1000),false);assert.equal(s.hasVisualMotion(3500),true);assert.equal(s.hasVisualMotion(5000),false);});
test('incoming observations wake immediately without needing device commands',()=>{const s=scene();s.layout={devices:[]};s.renderDirty=false;s.refreshObservations({devices:[]});assert.equal(s.renderDirty,true);assert.equal(s.renderInterval(1000),0);});


test('touch navigation reuses full-quality shadows between bounded refreshes and flushes when settled',()=>{
 const s=scene();s.renderBudget={lowPower:true,pixelRatio:1.6,shadowSize:512,antialias:true};s.interacting=true;
 let draws=0;for(let i=0;i<60;i++){s.shadowDirty=true;s.updateShadowCache(i*16);if(s.renderer.shadowMap.needsUpdate)draws++;}
 assert.equal(draws,12);assert.equal(s.shadowDirty,true);
 s.interacting=false;s.updateShadowCache(945);assert.equal(s.renderer.shadowMap.needsUpdate,true);assert.equal(s.shadowDirty,false);
 assert.equal(s.renderBudget.pixelRatio,1.6);assert.equal(s.renderBudget.shadowSize,512);assert.equal(s.renderBudget.antialias,true);
 s.updateShadowCache(960);assert.equal(s.renderer.shadowMap.needsUpdate,false);
});
test('desktop and a touch scene first frame never defer dirty shadows',()=>{
 const s=scene();s.interacting=true;s.shadowDirty=true;s.renderBudget={lowPower:true};s.updateShadowCache(1);assert.equal(s.renderer.shadowMap.needsUpdate,true);
 s.renderBudget.lowPower=false;s.shadowDirty=true;s.updateShadowCache(2);assert.equal(s.renderer.shadowMap.needsUpdate,true);
});

test('direct touch is not software-capped at 30fps while idle and passive animations retain budgets',()=>{
 const s=scene();s.renderBudget={lowPower:true,interactionMs:1000/30};s.renderDirty=false;
 assert.equal(s.renderInterval(1000),200);s.visualMotion=true;assert.equal(s.renderInterval(1000),50);s.visualMotion=false;assert.equal(s.renderInterval(1000,true),100);
 s.renderDirty=true;assert.equal(s.renderInterval(1000),0);s.renderDirty=false;
 s.interacting=true;assert.equal(s.renderInterval(1000),16);s.interacting=false;s.drag={};assert.equal(s.renderInterval(1000),16);s.drag=null;
 s.tween={};assert.equal(s.renderInterval(1000),1000/30);s.tween=null;s.cameraMotionUntil=1100;assert.equal(s.renderInterval(1000),1000/30);
});

test('phone navigation reuses an existing shadow for the whole gesture and flushes retained dirty state on release',()=>{
 const s=scene();s.renderBudget={lowPower:true,phone:true};s.interacting=true;s.shadowDirty=true;
 s.updateShadowCache(0);assert.equal(s.renderer.shadowMap.needsUpdate,true);assert.equal(s.lastShadowRender,0);
 for(const time of [16,100,1000,5000]){s.shadowDirty=true;s.updateShadowCache(time);assert.equal(s.renderer.shadowMap.needsUpdate,false);assert.equal(s.shadowDirty,true);assert.equal(s.lastShadowRender,0);}
 s.interacting=false;s.updateShadowCache(5017);assert.equal(s.renderer.shadowMap.needsUpdate,true);assert.equal(s.shadowDirty,false);assert.equal(s.lastShadowRender,5017);
 s.updateShadowCache(5034);assert.equal(s.renderer.shadowMap.needsUpdate,false);
});
