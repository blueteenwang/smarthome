import {ApplianceModelScene} from './appliance-model-scene.mjs';
import {isSleepingMatSupportedByBed} from './bed-surface-support.mjs';
import {windowOpeningMetrics} from './window-opening-metrics.mjs';
import {buildInteriorRoomVisibility,visibleInteriorRoomIds} from './interior-room-visibility.mjs';
import {mobileRenderPolicy,shouldRefreshShadow} from './mobile-render-policy.mjs';
import {markPerformancePhase,markPerformanceDraw} from './performance-segments.mjs';
import {createOpeningCasing} from './opening-casing.mjs';
import {decorativeLightHostBounds} from './decorative-light-fixtures.mjs';
import {lightCircuitObservation,furnitureLightIds,lightBindingCandidate} from './light-circuit.mjs';
import {overheadStructureWall,updateOverheadStructureVisibility} from './architectural-details.mjs';
import {bayWindowMetrics,createBayWindowPlatform,BAY_WINDOW_BASE,bayWindowPointBlocked,bayWindowOverlapsBox,bayWindowPassageClearWidth} from './bay-window.mjs';
import {buildSharedWallPlan,projectSharedWallOpenings} from './shared-wall-model.mjs';
import {wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps} from './shared-wall-render.mjs';
import {createWaypointNavigation} from './spatial-waypoints.mjs';
import {OpeningManipulator} from './opening-manipulator.mjs';
import {syncVacuumVisual,tickVacuumVisual} from './vacuum-visual.mjs';
import {openingAtWorld} from './opening-model.mjs';
import {CameraActors} from './camera-spatial.mjs';
import {SceneLabelVisibility} from './label-visibility.mjs';
import {createRoomConcealedWallFinish} from './concealed-wall-finish.mjs';
import {slidingOpeningHeight} from './owlnest-adapter.mjs';
import {passageBridges,duplicatedOpeningSources,duplicatedOpeningCasingSources,concealedOpeningHeights,doorOpeningHeight,doorFaceSources} from './opening-model.mjs';
import {setTelevisionPreviewTexture,televisionScreenState} from './television-screen.mjs';
import {PresenceOverlay} from './spatial-presence.mjs';
import {footprintInRoom,footprintsOverlap} from "./device-presentation.mjs";
import {objectFootprint,objectPartFootprints,partFootprintsOverlap,doorClearances} from "./model-placement.mjs";
import { isRenderedHit } from "./render-hit.mjs";
import { OwlnestScene, cutawayWallHeight, openingCutawayHeight, slidingGlassOpening, concealedDoorOpening, bronzeEntryDoorOpening, uniformWoodDoorOpening, woodDoorAxisReversed } from "./owlnest-scene.mjs";
import { DetailScene } from "./detail-scene.mjs";
import { RoomLighting,syncBoundFurnitureLight,syncDecorativeFurnitureLights } from "./lighting.mjs";
import {resolveAirerLight} from './airer-link.mjs';
import {syncDisplayCabinetLight} from './display-cabinet.mjs';
import {syncMediaWallLight} from './media-wall.mjs';
import { devicePresentations } from "./device-presentation.mjs";
import { frameCamera } from "./display-policy.mjs";
import { DEFAULT_MAX_AGE_MS } from "./state-observation.mjs";
import {createRoomEnvironment,ContactShadows,WindowDaylight,createRoomTrim} from './room-environment.mjs';
import * as THREE from "/vendor/three/three.module.min.js";
import { OrbitControls } from "/vendor/three/OrbitControls.js";
import {
  deviceObject,
  appearanceColor,
  tickDeviceVisual,
  disposeTree,
  floorMaterial,
  furnishingObject,
  syncFurnitureFixedParts,
} from "./objects.mjs";
const G = globalThis.HomeLayout;
const EMPTY_WAYPOINTS=Object.freeze([]);
// Track only physical transforms; screen shaders and air-flow cues do not cast shadows.
// Reuse scalar buffers rather than serializing all geometry on every frame.
function shadowPoseChanged(cache, object) {
  if (!object) return false;
  let values=cache.get(object),index=0,changed=!values;
  if(!values){values=[];cache.set(object,values);}
  const value=next=>{if(values[index]!==next){values[index]=next;changed=true;}index++;};
  const pose=node=>{value(Boolean(node));if(!node)return;value(node.visible!==false);
    for(const part of ['position','rotation','scale'])for(const axis of ['x','y','z'])value(node[part]?.[axis]);};
  pose(object);value(object.parent?.visible!==false);
  const data=object.userData||{};
  value(data.coverDisplay?.displayFraction);value(data.airerDisplay?.drop);
  const appliance=data.applianceDisplay;
  pose(appliance?.rotor);pose(appliance?.head);
  for(const panel of appliance?.louvers||[])pose(panel);
  pose(data.spinActive?data.spin:null);
  const vacuum=data.vacuumDisplay;pose(vacuum?.root);
  for(const brush of vacuum?.brushes||[])pose(brush);
  // A newly loaded local model replaces children without changing the root pose.
  value(object.children?.length);value(data.referenceModel);value(data.openFurniture);
  if(values.length!==index){values.length=index;changed=true;}
  return changed;
}
// Poll clocks and registry metadata do not change device geometry. Live display
// references are refreshed separately so freshness and motion remain authoritative.
function deviceVisualSignature(entity,placement={}) {
  return JSON.stringify([entity.entity_id,entity.state,entity.available,entity.attributes,
    entity.coverSemantics,entity.display_name,entity.displayName,entity.name,entity.entity_category,entity.display_role,entity.stateObservation?.status,placement.appearance?.mount==='wall']);
}
// Lamp optics are state, not geometry. Retain everything else conservatively
// so a model/style/name/placement edit still follows the normal rebuild path.
function lampGeometrySignature(entity,placement,presentation) {
  const attributes={...entity.attributes};
  for(const key of ['brightness','rgb_color','color_temp_kelvin','color_temp','hs_color','xy_color','color_mode','rssi','power','voltage'])delete attributes[key];
  return JSON.stringify([entity.entity_id,attributes,entity.display_name,entity.displayName,entity.name,entity.entity_category,entity.display_role,placement,presentation]);
}
// Socket telemetry does not alter its body; its authoritative LED is refreshed separately.
function powerGeometrySignature(entity,placement,presentation) {
  const attributes={...entity.attributes};for(const key of ['rssi','power','voltage'])delete attributes[key];
  return JSON.stringify([entity.entity_id,attributes,entity.display_name,entity.displayName,entity.name,entity.entity_category,entity.display_role,placement,presentation]);
}
// These reported values change runtime displays, never appliance body geometry.
function applianceGeometrySignature(entity,placement,presentation) {
  const attributes={...entity.attributes};
  for(const key of ['temperature','current_temperature','target_temp_high','target_temp_low','hvac_action','fan_mode','swing_mode','swing_horizontal_mode','preset_mode','percentage','oscillating','direction','current_humidity','humidity','rssi','power','voltage'])delete attributes[key];
  return JSON.stringify([entity.entity_id,attributes,entity.display_name,entity.displayName,entity.name,entity.entity_category,entity.display_role,placement,presentation]);
}
function typedAppliance(node){return Boolean(node?.userData?.applianceDisplay||node?.userData?.centralAirDisplay||node?.userData?.laundryAppliance);}
function syncTypedApplianceState(node,entity,ready,{now=Date.now(),reduced=false}={}) {
  const reported=ready&&entity?entity:{entity_id:entity?.entity_id||node.userData.id,state:'unavailable',available:false,stateObservation:{status:'stale'}};
  if(node.userData.applianceDisplay)node.userData.applianceDisplay.entity=reported;
  if(node.userData.centralAirDisplay)node.userData.centralAirDisplay.entity=reported;
  tickDeviceVisual(node,0,{now,reduced,active:node.visible!==false});
  const on=reported.entity_id?.split('.')[0]!=='sensor'&&reported.available!==false&&reported.stateObservation?.status!=='stale'&&!['off','false','0','closed','paused','idle','standby','unavailable','unknown','none','null','','clear','not detected','no one','无人'].includes(String(reported.state??'').trim().toLowerCase());node.userData.on=on;
  const locator=node.userData.groundLocator;if(locator?.material){locator.material.color.set(on?node.userData.color:0x607180);locator.material.opacity=on?.7:.35;}
}
// Touch tablets often advertise a desktop-sized viewport. Budget physical input
// and canvas pixels rather than assuming only phone-width screens need restraint.
function deviceRenderBudget({width=1280,height=800,touchPoints=0,coarse=false,deviceMemory,hardwareConcurrency}={}) {
  const short=Math.min(width,height),long=Math.max(width,height);
  const lowPower=(coarse||touchPoints>1)&&short<=1600&&long<=2560;
  const phone=lowPower&&short<=600&&long<=1100;
  // Missing capability hints are not evidence of a slow device. Touch includes
  // large tablets/hybrid displays even when they exceed the shadow-policy size.
  const constrained=[deviceMemory,hardwareConcurrency].some(value=>Number.isFinite(value)&&value>0&&value<=4);
  const touch=coarse||touchPoints>1,dynamicResolution=touch||constrained;
  const maxPixels=phone?1800000:constrained?1800000:touch?2600000:4200000;
  return {lowPower,phone,dynamicResolution,pixelRatio:phone?2:1.6,
    interactionPixelRatio:phone?.9:constrained?1:touch?1.15:1.6,
    maxPixels,interactionMaxPixels:phone?900000:constrained?1000000:touch?1500000:maxPixels,
    resolutionSettleMs:dynamicResolution?400:160,shadowSize:lowPower?512:1024,
    antialias:mobileRenderPolicy({phone}).antialias,interactionMs:lowPower?1000/30:16};
}
function budgetPixelRatio(budget,width,height,pixelRatio=1) {
  const native=Number.isFinite(pixelRatio)&&pixelRatio>0?pixelRatio:1;
  return Math.min(native,budget.pixelRatio,Math.sqrt(budget.maxPixels/Math.max(1,width*height)));
}
// A local-clock display approximation, not measured sunlight or an HA device state.
function daylightProfile(mode='auto',now=Date.now()) {
  const date=new Date(now),hour=date.getHours()+date.getMinutes()/60;
  const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
  const amount=mode==='day'?1:mode==='night'?0:Number.isFinite(hour)?smooth((hour-6)/2)*(1-smooth((hour-17)/2)):0;
  const between=(night,day)=>night+(day-night)*amount;
  return {amount,hemisphere:between(1,1.6),sun:3.15*amount,fill:between(.22,.44),environment:between(.11,.18)};
}
export class HomeScene {
  constructor(host, callbacks) {
    this.host = host;
    this.cb = callbacks;
    this.active = false;
    this.edit = false;
    this.drawing = false;
    this.selected = null;
    this.cutaway = true;
    this.presentation = true;
    this.top = false;
    this.focusedRoomId = null;
    this.viewFraming = "overview";
    this.motionMaxAgeMs = DEFAULT_MAX_AGE_MS;
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x17212c);
    this.scene.fog = new THREE.Fog(0x17212c, 45, 125);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 220);
    this.camera.position.set(17, 19, 22);
    this.renderBudget=deviceRenderBudget({width:globalThis.innerWidth||host.clientWidth,height:globalThis.innerHeight||host.clientHeight,touchPoints:globalThis.navigator?.maxTouchPoints||0,coarse:matchMedia("(any-pointer: coarse)").matches,deviceMemory:globalThis.navigator?.deviceMemory,hardwareConcurrency:globalThis.navigator?.hardwareConcurrency});
    this.renderer = new THREE.WebGLRenderer({
      antialias: this.renderBudget.antialias,
      alpha: false,
      powerPreference: "low-power",
    });
    this.appliedPixelRatio=budgetPixelRatio(this.renderBudget,host.clientWidth||1,host.clientHeight||1,devicePixelRatio);
    this.renderer.setPixelRatio(this.appliedPixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.shadowDirty = true;
    this.shadowPoses = new WeakMap();
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.roomEnvironment=createRoomEnvironment(THREE,this.renderer,this.scene);
    this.contactShadows=new ContactShadows(THREE,{baked:this.renderBudget.lowPower});
    this.windowDaylight=new WindowDaylight(THREE,{lowPower:this.renderBudget.lowPower});
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute(
      "aria-label",
      "家庭户型视图。拖动环绕，双指平移或缩放；设备也可通过标记与空间列表操作。",
    );
    host.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.reduced;
    this.controls.enableRotate = true;
    this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.controls.dampingFactor = 0.09;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 110;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener("start", () => this.beginCameraInteraction());
    this.controls.addEventListener("change", () => {
      this.renderDirty=true;this.cameraMotionUntil=performance.now()+120;
      this.updateCameraAtmosphere();
      if(this.interacting&&!this.tween&&!this.framingView)this.viewFraming="manual";
    });
    this.controls.addEventListener("end", () => {
      this.interacting = false;
      // Orbiting is a view change: keep GLB furniture, floor maps and state mounted.
      this.constrainBrowseCamera();
    });
    this.hemisphereLight=new THREE.HemisphereLight(0xdde8f2, 0x50463c, 1.6);
    this.scene.add(this.hemisphereLight);
    const sun = new THREE.DirectionalLight(0xfff0da, 3.2);
    sun.position.set(-12, 24, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.renderBudget.shadowSize,this.renderBudget.shadowSize);
    sun.shadow.camera.left = -30;
    sun.shadow.camera.right = 30;
    sun.shadow.camera.top = 30;
    sun.shadow.camera.bottom = -30;
    sun.shadow.bias = -0.0005;
    sun.shadow.intensity = 0.82;
    this.sunLight=sun;
    this.scene.add(sun,sun.target);
    this.roomLighting = new RoomLighting(THREE, this.scene, G, {
      reduced: this.reduced,
      lowPower: this.renderBudget.lowPower,
      realLights: true,
    });
    const blue = new THREE.DirectionalLight(0xc7d9ed, .44);
    blue.position.set(14, 10, -12);
    this.fillLight=blue;
    this.scene.add(blue);
    this.updateDaylight(Date.now(),true);
    this.grid = new THREE.GridHelper(160, 160, 0x314c61, 0x182a3c);
    this.grid.position.y = -0.09;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.14;
    this.grid.visible = false;
    this.scene.add(this.grid);
    this.base = new THREE.Mesh(
      new THREE.PlaneGeometry(190, 190),
      new THREE.MeshStandardMaterial({ color: 0x0d1825, roughness: 0.92 }),
    );
    this.base.rotation.x = -Math.PI / 2;
    this.base.position.y = -0.12;
    this.base.receiveShadow = true;
    this.scene.add(this.base);
    this.details = new DetailScene(this, disposeTree);
    this.openScene = new OwlnestScene(this, disposeTree,{floorMaterialFactory:floorMaterial});
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.presenceOverlay = new PresenceOverlay(THREE,this.scene);
    this.cameraActors = new CameraActors(THREE,this.scene);
    this.outline = new THREE.Group();
    this.scene.add(this.outline);
    this.guides = new THREE.Group();
    this.scene.add(this.guides);
    this.draft = new THREE.Group();
    this.scene.add(this.draft);
    this.roomNodes = new Map();
    this.deviceNodes = new Map();
    this.furnitureNodes = new Map();
    this.plan = null;
    this.ray = new THREE.Raycaster();
    this.ray.params.Line.threshold = 0.15;
    this.ndc = new THREE.Vector2();
    this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const c = this.renderer.domElement;
    c.addEventListener("pointerdown", (e) => this.down(e));
    c.addEventListener("pointermove", (e) => this.move(e));
    c.addEventListener("pointerup", (e) => this.up(e));
    c.addEventListener("pointercancel", () => this.cancelDrag());
    c.addEventListener("lostpointercapture", () => {if(this.pointer||this.drag)this.cancelDrag();});
    c.addEventListener("dblclick", (e) => this.doubleClick(e));
    c.addEventListener("wheel",e=>this.interiorWheel(e),{passive:false});
    c.addEventListener("keydown",e=>this.interiorKey(e));
    c.addEventListener("blur",()=>{if(this.interiorView)this.cancelDrag();});
    c.addEventListener("contextmenu",e=>{if(this.interiorView)e.preventDefault();});
    c.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.setActive(false);
      this.cb.error("3D 图形连接中断，请重新打开此页面。布局已保留。");
    });
    this.resize = new ResizeObserver(() => this.resizeViewport(host.getBoundingClientRect()));
    this.resize.observe(host);
    this.tick = this.tick.bind(this);
    this.lastRender = 0;
    this.lastTime = performance.now();
  }
  beginCameraInteraction() {
    this.cancelInteriorEntry({suppress:true});
    this.cameraGestureOrigin={framing:this.viewFraming,roomId:this.focusedRoomId,hadTween:Boolean(this.tween)};
    if(this.interiorView){this.tween=null;this.renderDirty=true;return;}
    this.renderDirty=true;this.interacting=true;this.tween=null;
    this.cb.hover?.(null);
    if(!this.edit)this.viewFraming='manual';
  }
  resizeViewport(rect, {reframe=false,smooth=false}={}) {
    this.countPerformance('resizeViewportCalls');
    if(![rect?.width,rect?.height].every(value=>Number.isFinite(value)&&value>0))return false;
    const sizeChanged=this.bufferViewportWidth!==rect.width||this.bufferViewportHeight!==rect.height;
    const previousWidth=this.framedViewportWidth||this.viewportWidth,previousHeight=this.framedViewportHeight||this.viewportHeight;
    let ratio=this.appliedPixelRatio;
    if(this.renderBudget){
      const budget=this.renderBudget,interactive=(budget.phone||budget.dynamicResolution)&&Boolean(this.resolutionIsInteractive||this.interacting||this.drag||this.tween||this.interiorView?.route);
      const limit=interactive?budget.interactionPixelRatio:budget.pixelRatio;
      ratio=Math.min(globalThis.devicePixelRatio||1,limit,Math.sqrt((interactive?(budget.interactionMaxPixels??budget.maxPixels):budget.maxPixels)/Math.max(1,rect.width*rect.height)));
    }
    const ratioChanged=Number.isFinite(ratio)&&(!Number.isFinite(this.appliedPixelRatio)||Math.abs(ratio-this.appliedPixelRatio)>.001);
    // Duplicate ResizeObserver/application notifications must not rewrite the
    // canvas buffer. Explicit camera framing still runs even at identical size.
    if(!sizeChanged&&!ratioChanged&&!reframe&&!smooth)return true;
    this.renderDirty=true;this.viewportWidth=rect.width;this.viewportHeight=rect.height;
    this.camera.aspect=rect.width/rect.height;this.camera.updateProjectionMatrix();
    if(ratioChanged)this.countPerformance('pixelRatioChanges');
    if(sizeChanged||ratioChanged){
      if(ratioChanged&&typeof this.renderer.setDrawingBufferSize==='function')this.renderer.setDrawingBufferSize(rect.width,rect.height,ratio);
      else {
        if(ratioChanged)this.renderer.setPixelRatio(ratio);
        if(sizeChanged)this.renderer.setSize(rect.width,rect.height,false);
      }
      if(Number.isFinite(ratio))this.appliedPixelRatio=ratio;
      this.bufferViewportWidth=rect.width;this.bufferViewportHeight=rect.height;
    }
    const substantial=!previousWidth||!previousHeight||Math.abs(rect.width-previousWidth)/previousWidth>.2||Math.abs(rect.height-previousHeight)/previousHeight>.2;
    if(this.layout&&(substantial||reframe)){
      const animate=smooth||Boolean(this.tween);
      if(this.focusedRoomId&&this.viewFraming==='room'){if(!this.focusRoom(this.focusedRoomId,{select:false,immediate:!animate}))this.fit({smooth:animate});}
      else if(!this.viewFraming||this.viewFraming==='overview')this.fit({smooth:animate});
    }
    this.updateCameraAtmosphere();
    return true;
  }
  setDetailModels(enabled) {
    this.details.setEnabled(enabled);
    if (this.layout) this.setLayout(this.layout, this.catalog);
  }
  scaleCameraForView(object) {
    if(object?.userData?.physicalDisplay!=='camera'||!object.userData.modelRoot)return;
    // Keep physical metre dimensions in editing; browse cameras are visual aids.
    const axis=object.userData.axisScale||{x:1,y:1,z:1},factor=this.edit?1:3.5;
    object.userData.modelRoot.scale.set(axis.x*factor,axis.y*factor,axis.z*factor);
    object.userData.cameraViewScale=factor;
  }
  setLayout(layout, catalog, { fit = false } = {}) {
    this.cancelInteriorEntry();
    if(this.interiorView){const room=layout?.rooms?.find(room=>room.id===this.interiorView.roomId);if(!room||this.interiorView.eye.y>room.height-.1||!G.inside(G.worldToLocal(room,this.interiorView.eye),room.points))this.exitInterior();}
    this.renderDirty=true;this.shadowDirty=true;this.shadowPoses=new WeakMap();
    const preview=this.televisionPreview;
    const priorPlacement=preview&&this.layout?.devices.find(item=>item.entityId===preview.entityId);
    const nextPlacement=preview&&layout.devices.find(item=>item.entityId===preview.entityId);
    if(preview&&!(preview.independent&&this.active&&priorPlacement&&nextPlacement&&
        priorPlacement.roomId===nextPlacement.roomId&&this.catalog?.sourceRevision===catalog.sourceRevision&&
        catalog.devices.some(entity=>entity.entity_id===preview.entityId)))this.clearTelevisionPreview('layout-changed');
    const previousTelevisions=new Map([...(this.deviceNodes||[])].flatMap(([id,node])=>node.userData?.televisionDisplay?[[id,node.userData.televisionDisplay]]:[]));
    const previousAirers=new Map([...(this.deviceNodes||[])].flatMap(([id,node])=>node.userData?.airerDisplay?[[id,node.userData.airerDisplay.fraction]]:[]));
    this.contactShadows?.dispose();
    this.windowDaylight?.dispose();
    this.roomLighting?.prepareRebuild?.();
    this.details.beginLayout(layout);
    this.compatibleClips=[];this.wallSectionCaps=[];this.overheadStructures=[];
    this.layout = layout;
    const wallLayout=this.prepareSharedWallLayout(layout);
    this.interiorRoomGraph=buildInteriorRoomVisibility(wallLayout);this.roomContentRoots=new Map();this.roomDeviceRoots=new Map();
    this.sharedClipPlanes=new Map();
    this.concealedOpeningHeights=wallLayout.rooms.some(room=>room.openings?.some(opening=>opening.finish==='concealed'))?concealedOpeningHeights(wallLayout):new Map();
    this.hiddenOpeningSources=typeof duplicatedOpeningSources==='function'?duplicatedOpeningSources(wallLayout):new Set();
    this.hiddenOpeningCasingSources=wallLayout.rooms.some(room=>room.openings?.some(opening=>opening.casing))?duplicatedOpeningCasingSources(wallLayout):new Set();
    this.catalog = catalog;
    this.catalogEntities=new Map(catalog.devices.map(entity=>[entity.entity_id,entity]));
    if(this.focusedRoomId&&!layout.rooms.some(room=>room.id===this.focusedRoomId)){
      this.focusedRoomId=null;if(this.viewFraming==='room')this.viewFraming='overview';
    }
    const observed=layout.rooms.some(r=>r.decor?.reconstruction);
    this.scene.background.set(observed?'#dfe3df':'#17212c');
    this.scene.fog.color.set(observed?'#dfe3df':'#17212c');
    this.applianceModels?.dispose();
    for (const child of [...this.world.children]) {
      this.world.remove(child);
      disposeTree(child);
    }
    this.openScene.clearRetired();
    const architecture = this.openScene.prepare(wallLayout,{walls:false,openingShift:(id,wall,opening)=>{const room=layout.rooms.find(r=>r.id===id);return room?sharedOpeningShift(room,wall,opening.offset,this.sharedWallPlan):null;}});
    this.architectureWallBase=architecture ? .12 : .1;
    this.host.dataset.engine = this.openScene.status.engine;
    this.cb.engine?.(this.openScene.status);
    this.roomNodes.clear();
    this.deviceNodes.clear();
    this.furnitureNodes.clear();this.invalidateFurnitureLighting();this.interiorObstaclesDirty=true;this.invalidateWaypoints();
    this.deviceFingerprints = new Map();
    const states = new Map(catalog.devices.map((d) => [d.entity_id, d]));
    for (const room of layout.rooms) {
      const group = new THREE.Group();
      group.position.set(room.x, 0, room.z);
      group.rotation.y = (-room.rotation * Math.PI) / 180;
      group.userData = { type: "room", id: room.id };
      this.world.add(group);
      this.roomNodes.set(room.id, group);
      const deviceRoot=new THREE.Group();deviceRoot.userData.interiorContent=true;group.add(deviceRoot);
      this.roomDeviceRoots.set(room.id,deviceRoot);this.roomContentRoots.set(room.id,[deviceRoot]);
      if (!architecture) {
      const shape = new THREE.Shape();
      room.points.forEach((p, i) =>
        i ? shape.lineTo(p.x, -p.z) : shape.moveTo(p.x, -p.z),
      );
      shape.closePath();
      const floor = new THREE.Mesh(
        new THREE.ExtrudeGeometry(shape, { depth: 0.13, bevelEnabled: false }),
        floorMaterial(room),
      );
      this.details.floor(room, floor);
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -0.02;
      floor.userData.roomSurface = true;
      floor.receiveShadow = true;
      floor.castShadow = mobileRenderPolicy({phone:this.renderBudget?.phone}).floorCastShadow;
      group.add(floor);
      const boundary = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(
          room.points.map((p) => new THREE.Vector3(p.x, 0.13, p.z)),
        ),
        new THREE.LineBasicMaterial({
          color: room.color,
          transparent: true,
          opacity: 0.28,
        }),
      );
      group.add(boundary);
      }
      const furnishing = furnishingObject(room);
      if (furnishing) {
        group.add(furnishing);
        this.details.furniture(room, furnishing);
        this.openScene.furniture(room, furnishing);
        for (const item of furnishing.children){
          this.furnitureNodes.set(item.userData.id, item);
          if(item.userData.overheadStructure)this.overheadStructures.push({room,node:item,wall:overheadStructureWall(room,item)});
        }
        // Render masks are separate from user visibility and architectural shared walls.
        const content=new THREE.Group();content.userData.interiorContent=true;
        for(const item of [...furnishing.children])if(!item.userData.overheadStructure&&!item.userData.architecturalSolid)content.add(item);
        furnishing.add(content);this.roomContentRoots.get(room.id).push(content);
      }
      const renderRoom=wallLayout.rooms.find(r=>r.id===room.id)||room;
      for(let i=0;i<room.points.length;i++)this.wall(group,renderRoom,i,cutawayWallHeight(this,room,i),{renderOpenings:!architecture});
    }
    this.updateOverheadStructures();
    architecture?.attach(this.roomNodes);
    for(const room of wallLayout.rooms){
      const parent=this.roomNodes.get(room.id),trim=createRoomTrim(THREE,room);
      if(parent&&trim)parent.add(trim);
    }
    for(const bridge of typeof passageBridges==='function'?passageBridges(wallLayout):[]){
      const room=layout.rooms.find(r=>r.id===bridge.roomId),parent=this.roomNodes.get(bridge.roomId);if(!room||!parent)continue;
      const shape=new THREE.Shape(),points=bridge.points.map(p=>G.worldToLocal(room,p));
      points.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();
      const mesh=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth:.13,bevelEnabled:false}),floorMaterial(room));
      mesh.rotation.x=-Math.PI/2;mesh.position.y=-.02;mesh.receiveShadow=true;mesh.userData={type:'room',id:room.id,roomSurface:true,passageBridge:true};parent.add(mesh);
    }
    this.devicePresentation = devicePresentations(layout,catalog);
    for (const placement of layout.devices) {
      const group = this.roomDeviceRoots?.get(placement.roomId)||this.roomNodes.get(placement.roomId),
        entity = states.get(placement.entityId);
      if (!group) continue;
      const d = entity || {
        entity_id: placement.entityId,
        state: "unavailable",
        attributes: { friendly_name: "未连接设备" },
      };
      const presentation = this.devicePresentation.get(placement.entityId);
      const object = deviceObject(d, placement, Boolean(presentation?.markerOnly), {...presentation,motionMaxAgeMs:this.motionMaxAgeMs,previousTelevisionDisplay:previousTelevisions.get(placement.entityId),previousAirerFraction:previousAirers.get(placement.entityId),airerLightEntity:resolveAirerLight(placement,catalog)});
      this.scaleCameraForView(object);
      group.add(object);
      object.visible = this.deviceVisible(d, presentation);
      if(object.userData?.groundLocator)object.userData.groundLocator.visible=this.edit||!this.presentation;
      if(object.userData?.lampDisplay)object.userData.lampGeometrySignature=lampGeometrySignature(d,placement,presentation);
      if(object.userData?.powerDisplay)object.userData.powerGeometrySignature=powerGeometrySignature(d,placement,presentation);
      if(typedAppliance(object))object.userData.applianceGeometrySignature=applianceGeometrySignature(d,placement,presentation);
      this.deviceNodes.set(placement.entityId, object);
      if(object.userData?.vacuumDisplay)syncVacuumVisual(object,d,placement,{layout:this.layout,sourceKey:catalog.positionSourceKey,now:Date.now(),edit:this.edit,allowStateTimestamp:true});
      this.deviceFingerprints.set(placement.entityId, deviceVisualSignature(d,placement));
    }
    if(this.televisionPreview){
      const current=this.televisionPreview,node=this.deviceNodes.get(current.entityId);
      if(!node?.visible||!setTelevisionPreviewTexture(node?.userData?.televisionDisplay,current.texture,{independent:current.independent}))this.clearTelevisionPreview('layout-changed');
    }
    this.syncApplianceModelDisplays();
    this.contactShadows?.rebuild(layout,this.roomNodes,this.furnitureNodes);
    this.windowDaylight?.rebuild(layout,this.roomNodes);
    this.updateDaylight(Date.now(),true);
    this.refreshObservations(catalog,{invalidate:false});
    this.roomLighting.sync(layout, catalog, this.roomNodes);
    this.presenceOverlay?.rebuild(layout);
    this.cameraActors?.setLayout(layout);
    this.loadPlan(layout.plan);
    this.updateSceneShadows();
    this.updateCameraAtmosphere({rebuild:true});
    this.setSelection(this.selected);
    this.rebuildEntryWaypoints?.();
    if (fit) this.fit();
    // Geometry arrives asynchronously; each settled model invalidates the cache,
    // including failed loads that leave the original fallback visible.
    for(const pending of [...(this.openScene.pending||[]),...(this.details.pending||[])])
      Promise.resolve(pending).then(()=>{this.syncApplianceModelDisplays();this.invalidateFurnitureLighting();this.interiorObstaclesDirty=true;this.entryWaypointsDirty=true;this.invalidateWaypoints();this.contactShadows?.invalidate();this.renderDirty=true;this.shadowDirty=true;if(this.roomLighting)this.roomLighting.materialRefreshElapsed=.5;},()=>{this.syncApplianceModelDisplays();this.invalidateFurnitureLighting();this.interiorObstaclesDirty=true;this.entryWaypointsDirty=true;this.invalidateWaypoints();this.contactShadows?.invalidate();this.renderDirty=true;this.shadowDirty=true;if(this.roomLighting)this.roomLighting.materialRefreshElapsed=.5;});
  }
  prepareSharedWallLayout(layout) {
    const signature=JSON.stringify(layout.rooms.map(r=>[r.id,r.x,r.z,r.rotation,r.height,r.points,r.openings]));
    if(signature!==this.sharedWallSignature){
      const projection=projectSharedWallOpenings(layout),plan=buildSharedWallPlan(projection.layout);
      const conflicts=plan.issues.filter(issue=>issue.kind==='opening-conflict');
      plan.pairs=plan.pairs.filter(pair=>!conflicts.some(issue=>[pair.a,pair.b].every(side=>issue.walls?.some(w=>w.roomId===side.roomId&&w.wall===side.wall))));
      this.sharedWallSignature=signature;this.sharedWallPlan=plan;this.sharedWallOpenings=new Map(projection.layout.rooms.map(r=>[r.id,r.openings]));
    }
    this.sharedRoomColors=new Map(layout.rooms.map(r=>[r.id,r.decor?.wallColor||'#e5e1d6']));
    return {...layout,rooms:layout.rooms.map(r=>({...r,openings:this.sharedWallOpenings.get(r.id)||r.openings}))};
  }
  sharedWallClip(pair) {
    if(!this.sharedClipPlanes.has(pair.id)){
      const sources=[pair.a,pair.b].map(side=>({room:this.layout.rooms.find(r=>r.id===side.roomId),wall:side.wall}));
      const plane=new THREE.Plane(new THREE.Vector3(0,-1,0),Math.min(...sources.map(s=>cutawayWallHeight(this,s.room,s.wall)))+(this.architectureWallBase??.1)+(!this.cutaway&&!this.edit ? .02 : 0));
      this.sharedClipPlanes.set(pair.id,plane);this.compatibleClips.push({plane,room:sources[0].room,wall:sources[0].wall,sharedSources:sources});
    }
    return this.sharedClipPlanes.get(pair.id);
  }
  wall(group, room, index, height, {renderOpenings=true}={}) {
    const base=this.architectureWallBase??.1,plane=new THREE.Plane(new THREE.Vector3(0,-1,0),height+base+(!this.cutaway&&!this.edit ? .02 : 0));
    this.compatibleClips.push({plane,room,wall:index});
    this.renderer.localClippingEnabled=true;
    // Full wall/opening geometry is retained when the camera-facing cut changes.
    height=room.height;
    const a = room.points[index],
      b = room.points[(index + 1) % room.points.length],
      length = Math.hypot(a.x - b.x, a.z - b.z),
      angle = Math.atan2(b.z - a.z, b.x - a.x),
      openings = room.openings
        .filter((o) => o.wall === index)
        .sort((a, b) => a.offset - b.offset);
    const material = new THREE.MeshStandardMaterial({
      color: room.decor?.wallColor || 0xe5e1d6,
      roughness: 0.92,
      metalness: 0,
      clippingPlanes:[plane],
      clipShadows:true,
    });
    const add=(start,end,bottom,top)=>{
      for(const mesh of wallSectionMeshes(THREE,{room,index,start,end,bottom,top,material,sharedPlan:this.sharedWallPlan,roomColors:this.sharedRoomColors,base,clippingPlaneForShared:pair=>this.sharedWallClip(pair)})){group.add(mesh);if(mesh.wallSectionCap)(this.wallSectionCaps ||= []).push(mesh.wallSectionCap);}
    };
    let cursor = 0;
    for (const o of openings) {
      const start = o.offset * length - o.width / 2,
        end = start + o.width;
      add(cursor, start, 0, height);
      const bay=o.bay?bayWindowMetrics(room,o):null;
      const bottom = bay?bay.sill+BAY_WINDOW_BASE-base:o.type === "window" ? windowOpeningMetrics(room,o).bottom : 0,
        top = bay?bay.top+BAY_WINDOW_BASE-base:o.type==='window'?windowOpeningMetrics(room,o).top:o.height!==undefined?doorOpeningHeight(room,o):o.type==='passage'?room.height:o.finish==='concealed'?(this.concealedOpeningHeights?.get(room.id+'::'+room.openings.indexOf(o))??Math.max(.2,room.height-.1)):o.type==='glazing'?Math.max(.2,room.height-.1):Math.min(room.height, o.type === "window" ? 2.05 : o.type==='sliding'?slidingOpeningHeight(room.height):2.15);
      add(start, end, 0, Math.min(bottom, height));
      add(start, end, Math.min(top, height), height);
      const shift=sharedOpeningShift(room,index,o.offset,this.sharedWallPlan),localShift=shift?G.worldToLocal({...room,x:0,z:0},shift):{x:0,z:0};
      const hidden=this.hiddenOpeningSources?.has(room.id+'::'+room.openings.indexOf(o));
      if(o.casing&&!hidden&&!this.hiddenOpeningCasingSources?.has(room.id+'::'+room.openings.indexOf(o))){
        const casingHeight=o.type==='passage'?Math.min(top,room.height-o.casing.width):top;
        if(casingHeight<=0)throw Error('门套宽度超过空间高度，请减小门套宽度');
        // Full-height passages keep their data; the visible lintel wraps inward below the ceiling.
        const casing=createOpeningCasing(THREE,{width:o.width,height:casingHeight,casing:o.casing,topInset:o.height!==undefined,clippingPlane:plane,base});
        casing.position.set(a.x+(b.x-a.x)*o.offset+localShift.x,base,a.z+(b.z-a.z)*o.offset+localShift.z);casing.rotation.y=-angle;
        if(casing.openingCasingSections)(this.wallSectionCaps ||= []).push(...casing.openingCasingSections);
        casing.traverse(node=>{if(node.isMesh){node.material.clippingPlanes=node.userData.openingCasingSectionCap?[]:[plane];node.material.clipShadows=!node.userData.openingCasingSectionCap;Object.assign(node.userData,{type:'room',id:room.id,wall:index,roomSurface:true});}});group.add(casing);
      }
      if((o.type==='sliding'||o.type==='glazing'||bay)&&o.finish!=='concealed'&&height>.2&&!hidden&&renderOpenings){
        const slider=o.finish==='concealed'?concealedDoorOpening(o.width,top):slidingGlassOpening(o.width,bay?bay.height:top,{fixed:o.type==='glazing'||!!bay,panels:o.panels});
        slider.position.set(a.x+(b.x-a.x)*o.offset,bay?BAY_WINDOW_BASE+bay.sill:base,a.z+(b.z-a.z)*o.offset);
        slider.position.x+=localShift.x;slider.position.z+=localShift.z;slider.rotation.y=-angle;
        // Transparent fixed glazing stays tall while opaque walls cut away.
        const openingPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),(o.type==='glazing'||bay?(this.edit?.18:room.height):openingCutawayHeight(this,room,index,top))+base);
        this.compatibleClips.push({plane:openingPlane,room,wall:index,...(o.type==='glazing'||bay?{fixedGlazing:true}:{openingHeight:top})});
        slider.traverse(node=>{if(node.isMesh){node.material.clippingPlanes=[openingPlane];node.material.clipShadows=true;node.userData={type:'room',id:room.id,wall:index,roomSurface:true,openingGlass:node.material.transparent===true&&node.material.opacity<.75};}});
        group.add(slider);
      }
      if(o.type==='door'&&['bronze_entry','wood_uniform'].includes(o.finish)&&height>.2&&!hidden&&renderOpenings){
        const signed=room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0);
        const door=o.finish==='wood_uniform'?uniformWoodDoorOpening(o.width,top,o.doorAppearance?{...o.doorAppearance,reversed:woodDoorAxisReversed(G.localToWorld(room,a),G.localToWorld(room,b))}:undefined):bronzeEntryDoorOpening(o.width,top,{interiorSide:Math.sign(signed)});
        door.position.set(a.x+(b.x-a.x)*o.offset+localShift.x,base,a.z+(b.z-a.z)*o.offset+localShift.z);door.rotation.y=-angle;
        const faceDoorSources=doorFaceSources(this.layout,room,o),clipTop=faceDoorSources.length?Math.min(...faceDoorSources.map(s=>openingCutawayHeight(this,s.room,s.wall,s.openingHeight))):openingCutawayHeight(this,room,index,top);
        const openingPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),clipTop+base);
        this.compatibleClips.push({plane:openingPlane,room,wall:index,openingHeight:top,...(faceDoorSources.length?{faceDoorSources}:{})});
        door.traverse(node=>{if(node.isMesh){node.material.clippingPlanes=[openingPlane];node.material.clipShadows=true;node.userData={type:'room',id:room.id,wall:index,roomSurface:true,doorFinish:o.finish};}});group.add(door);
      }
      if (o.type === "window" && !bay && height > 0.2&&!hidden&&renderOpenings) {
        const pane = new THREE.Mesh(
          new THREE.BoxGeometry(
            o.width,
            Math.min(height, 2.05) - (Math.min(0.8, height * 0.4)),
            0.025,
          ),
          new THREE.MeshStandardMaterial({
            color: 0x8bd5f6,
            transparent: true,
            opacity: 0.24,
            metalness: 0.2,
            roughness: 0.15,
            clippingPlanes:[plane],
            clipShadows:true,
          }),
        );
        pane.position.set(
          a.x + (b.x - a.x) * o.offset,
          (Math.min(0.8, height * 0.4)) +
            (Math.min(height, 2.05) - (Math.min(0.8, height * 0.4))) / 2 +
            base,
          a.z + (b.z - a.z) * o.offset,
        );
        pane.position.x+=localShift.x;pane.position.z+=localShift.z;pane.rotation.y = -angle;
        pane.userData={type:"room",id:room.id,wall:index,roomSurface:true,openingGlass:true};
        group.add(pane);
      }
      if(bay&&!hidden){const platform=createBayWindowPlatform(THREE,room,o,{clippingPlane:plane});if(platform){group.add(platform);if(platform.baySectionCap)(this.wallSectionCaps ||= []).push(platform.baySectionCap);}}
      cursor = end;
    }
    add(cursor, length, 0, height);
    if(openings.some(o=>o.finish==='concealed'||o.faceFinish?.style==='concealed')){
      const doorHeight=Math.max(...openings.filter(o=>o.finish==='concealed'||o.faceFinish?.style==='concealed').map(o=>o.faceFinish?doorOpeningHeight(room,o):o.height??this.concealedOpeningHeights?.get(room.id+'::'+room.openings.indexOf(o))??Math.max(.2,room.height-.1)));
      const doorPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),openingCutawayHeight(this,room,index,doorHeight)+base);
      this.compatibleClips.push({plane:doorPlane,room,wall:index,openingHeight:doorHeight});
      const finish=createRoomConcealedWallFinish(THREE,room,index,{base,clippingPlane:plane,doorClippingPlane:doorPlane,openingHeights:this.concealedOpeningHeights});
      if(finish)group.add(finish);
    }
    material.dispose();
  }
  loadPlan(plan) {
    const signature = JSON.stringify([plan, this.edit]);
    if (signature === this.planSignature) return;
    this.planSignature = signature;
    if (this.plan) {
      this.scene.remove(this.plan);
      disposeTree(this.plan);
      this.plan = null;
    }
    if (!plan) return;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(plan.width, plan.depth),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: this.edit ? plan.opacity : Math.min(0.13, plan.opacity),
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.rotation.set(-Math.PI / 2, 0, (-plan.rotation * Math.PI) / 180);
    mesh.position.set(plan.x, 0.005, plan.z);
    mesh.userData = { type: "plan", id: "plan" };
    this.plan = mesh;
    this.scene.add(mesh);
    new THREE.TextureLoader().load(
      "/api/home3d/image/" + plan.imageId,
      (texture) => {
        if (this.plan !== mesh) {
          texture.dispose();
          return;
        }
        texture.colorSpace = THREE.SRGBColorSpace;
        mesh.material.map = texture;
        mesh.material.needsUpdate = true;
      },
      undefined,
      () => this.cb.error("户型底图无法读取，请重新导入。"),
    );
  }
  get lightingPreviewId() { return this.roomLighting?.previewId || this.roomLighting?.settingsPreview?.id || null; }
  setLightingSettingsPreview(id,settings) {
    if(id&&(!this.active||!this.edit||this.selected?.type!=='device'||this.selected.id!==id))return false;
    const accepted=this.roomLighting.setSettingsPreview(id,settings);
    if(accepted)this.renderDirty=true;return accepted;
  }
  setLightingPreview(id) {
    this.renderDirty=true;
    if(id) {
      const device=this.catalog?.devices.find(d=>d.entity_id===id);
      if(!this.active || !this.edit || this.selected?.type!=='device' || this.selected.id!==id ||
        !id.startsWith('light.') || !this.layout?.devices.some(p=>p.entityId===id) ||
        !device || device.available===false || !['on','off'].includes(device.state))return false;
    }
    return this.roomLighting.setPreview(id);
  }
  setSelection(selection) {
    this.renderDirty=true;
    const previewId=this.lightingPreviewId||this.roomLighting?.settingsPreview?.id;
    if(previewId && (selection?.type!=='device' || selection.id!==previewId))
      this.roomLighting.setPreview(null);
    this.selected = selection;
    this.updateOverheadStructures();
    this.roomLighting?.setFocusRoom?.(!this.edit&&selection?.type==='room'?selection.id:null);
    this.roomLighting?.setFocusLight?.(!this.edit&&selection?.type==='device'?selection.id:null);
    this.furnitureOutline = null;
    for (const child of [...this.outline.children]) {
      this.outline.remove(child);
      if(child!==this.openingManipulator?.group)disposeTree(child);
    }
    if(!selection||!this.layout){this.openingManipulator?.clear();return;}
    if(this.edit&&selection.type==='room'&&Number.isInteger(selection.openingIndex)){this.previewOpening(this.layout,selection);return;}
    this.openingManipulator?.clear();
    const room = this.layout.rooms.find(
      (r) =>
        r.id ===
        (selection.type === "room"
          ? selection.id
          : selection.type === "furniture"
            ? this.furnitureNodes.get(selection.id)?.userData.roomId
            : this.layout.devices.find((d) => d.entityId === selection.id)
                ?.roomId),
    );
    if (room) {
      const pts = room.points.map((p) => {
        const w = G.localToWorld(room, p);
        return new THREE.Vector3(w.x, 0.19, w.z);
      });
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x75f5d1 }),
      );
      this.outline.add(line);
      if (this.edit && selection.type === "room")
        room.points.forEach((p, i) => {
          const w = G.localToWorld(room, p),
            handle = new THREE.Mesh(
              new THREE.SphereGeometry(0.13, 12, 8),
              new THREE.MeshBasicMaterial({ color: 0x7bf5d0 }),
            );
          handle.position.set(w.x, 0.22, w.z);
          handle.userData = { type: "vertex", id: room.id, index: i };
          this.outline.add(handle);
        });
    }
    if (selection.type === "furniture") {
      const item = this.furnitureNodes.get(selection.id);
      if (item?.visible) {
        item.updateWorldMatrix(true, true);
        this.furnitureOutline = new THREE.Box3Helper(
          new THREE.Box3().setFromObject(item),
          0x7bf5d0,
        );
        this.outline.add(this.furnitureOutline);
      }
    }
    if (selection.type === "device") {
      const node=this.deviceNodes?.get(selection.id),physical=node?.userData?.modelRoot;
      if(node?.visible&&physical){
        physical.updateWorldMatrix(true,true);
        const bounds=new THREE.Box3().setFromObject(physical);
        if(!bounds.isEmpty()){
          const helper=new THREE.Box3Helper(bounds,0x7bf5d0);
          helper.material.transparent=true;helper.material.opacity=.65;helper.material.depthWrite=false;
          helper.raycast=()=>{};
          this.outline.add(helper);
        }
      }
      const placement = this.layout.devices.find(
        (d) => d.entityId === selection.id,
      );
      if (room && placement) {
        const w = G.localToWorld(room, placement),
          presentation = this.devicePresentation?.get(placement.entityId),
          radius = presentation?.markerOnly ? Math.max(.05, presentation.markerRadius * 1.5) : .33,
          halo = new THREE.Mesh(
            new THREE.RingGeometry(radius, radius + .04, 32),
            new THREE.MeshBasicMaterial({
              color: 0x7bf5d0,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
          );
        halo.rotation.x = -Math.PI / 2;
        halo.position.set(w.x, 0.2, w.z);
        this.outline.add(halo);
      }
    }
  }
  setDraft(points) {
    this.renderDirty=true;
    for (const child of [...this.draft.children]) {
      this.draft.remove(child);
      disposeTree(child);
    }
    if (!points.length) return;
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(
        points.map((p) => new THREE.Vector3(p.x, 0.25, p.z)),
      ),
      new THREE.LineBasicMaterial({ color: 0x8affd7 }),
    );
    this.draft.add(line);
    for (const p of points) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0x8affd7 }),
      );
      dot.position.set(p.x, 0.25, p.z);
      this.draft.add(dot);
    }
  }
  point(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      (-(event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.ray.setFromCamera(this.ndc, this.camera);
    const out = new THREE.Vector3();
    return this.ray.ray.intersectPlane(this.ground, out)
      ? { x: out.x, z: out.z }
      : null;
  }
  pick(event) {
    this.countPerformance?.('pickCalls');
    this.point(event);
    if (this.edit && this.selected?.type === "plan" && this.plan) {
      const planHit = this.ray.intersectObject(this.plan)[0];
      if (planHit) return { type: "plan", id: "plan", world: planHit.point };
    }
    const handles=this.edit&&this.openingManipulator?.group.visible?this.ray.intersectObjects(this.openingManipulator.group.children,true).filter(h=>h.object.userData.type==='openingHandle'):[];
    const hits = [...handles,...this.ray.intersectObjects(
      [...this.outline.children, ...this.world.children,...(this.cameraActors?.group.children||[]),...(this.waypointGroup?.visible?this.waypointGroup.children:[]),...(this.entryWaypointGroup?.visible?this.entryWaypointGroup.children:[])],
      true,
    )];
    // Enlarged invisible device touch spheres are an empty-space fallback.
    // They must never steal a real foreground computer, furniture, door or wall.
    const deviceProxies=[];
    const visibleHits=this.edit?hits:hits.filter(hit=>{
      const parent=hit.object.parent,material=Array.isArray(hit.object.material)?hit.object.material[hit.face?.materialIndex||0]:hit.object.material;
      if(parent?.userData.type==='device'&&parent.userData.hit===hit.object&&material?.visible===false){deviceProxies.push(hit);return false;}
      return true;
    });
    for (const hit of [...visibleHits,...deviceProxies]) {
      if (!isRenderedHit(hit)&&!(hit.object.userData.waypointProxy&&hit.object.parent===this.waypointGroup&&this.waypointGroup.visible)&&!(hit.object.userData.entryWaypointProxy&&hit.object.visible!==false&&hit.object.parent===this.entryWaypointGroup&&this.entryWaypointGroup.visible&&this.entryRoomVisible?.(hit.object.userData.roomId)!==false)) continue;
      let node = hit.object;
      while (node && !node.userData.type) node = node.parent;
      if(node?.userData.type==='entryWaypoint'&&this.entryRoomVisible?.(node.userData.roomId)===false)continue;
      if (node?.userData.type && node.visible){
        const furnitureSurface=!this.edit&&node.userData.type==='furniture';
        const linkedFurniture=furnitureSurface&&(()=>{
          const item=this.layout.rooms?.find(room=>room.id===node.userData.roomId)?.decor?.items?.find(item=>item.id===node.userData.key);
          return item&&!item.hidden&&furnitureLightIds(item).some(id=>lightBindingCandidate(this.catalog?.devices?.find(device=>device.entity_id===id)));
        })();
        const hitMaterial=Array.isArray(hit.object.material)?hit.object.material[hit.face?.materialIndex||0]:hit.object.material;
        // Architectural glass remains visible but does not block a device behind it.
        // Frames, opaque walls, edit handles and device glass keep their hit priority.
        if(!this.edit&&node.userData.type==='room'&&hit.object.userData.openingGlass===true&&hitMaterial?.transparent===true&&hitMaterial.opacity<.75)continue;
        // A roller model's transparent window pane is not curtain fabric.
        if(!this.edit&&node.userData.type==='device'&&node.userData.coverDisplay?.kind==='roller_blind'&&!hit.object.userData.coverFabric&&hitMaterial?.transparent===true&&hitMaterial.opacity<.75)continue;
        const floor=node.userData.type==='room'&&hit.object.userData.roomSurface===true&&node.userData.wall===undefined&&hit.point.y>=-.03&&hit.point.y<=.18;
        if(!this.edit&&floor){
          const proxy=deviceProxies.find(candidate=>candidate.distance<hit.distance&&isRenderedHit(candidate));
          if(proxy)return {...proxy.object.parent.userData,world:proxy.point,roomFloor:false};
        }
        const openingIndex=this.edit&&node.userData.type==='room'?openingAtWorld(this.layout,node.userData.id,node.userData.wall,hit.point):null;
        const result={ ...node.userData,...(furnitureSurface?{furnitureSurface:true}:{}),...(linkedFurniture?{furnitureLightControl:true}:{}),...(openingIndex!==null?{openingIndex}:{}), world: hit.point,roomFloor:floor };
        return this.interiorView&&this.waypointGroup?.visible?this.pickNearbyWaypoint(event,result):this.entryWaypointGroup?.visible?this.pickNearbyEntryWaypoint(event,result):result;
      }
    }
    return null;
  }
  pickNearbyWaypoint(event,hit) {
    const view=this.interiorView;
    if(!view||hit?.type!=='room'||!hit.roomFloor||hit.id!==view.roomId||!this.waypointGroup?.visible)return hit;
    const rect=this.renderer.domElement.getBoundingClientRect();if(!rect.width||!rect.height)return hit;
    let best=null,bestDistance=22;this.waypointRay ||= new THREE.Raycaster();
    for(const ring of this.waypointGroup.children){
      if(ring.userData.waypointProxy)continue;
      const screen=ring.position.clone().project(this.camera);if(screen.z< -1||screen.z>1)continue;
      const distance=Math.hypot(event.clientX-(rect.left+(screen.x+1)*rect.width/2),event.clientY-(rect.top+(1-screen.y)*rect.height/2));
      if(distance>bestDistance)continue;
      const direction=ring.position.clone().sub(this.camera.position),length=direction.length();this.waypointRay.set(this.camera.position,direction.normalize());
      const blocked=this.waypointRay.intersectObjects([...this.world.children,...this.outline.children],true).some(row=>row.distance<length-.02&&isRenderedHit(row));
      if(!blocked){bestDistance=distance;best={type:'waypoint',id:ring.userData.id,roomId:view.roomId,world:ring.position.clone()};}
    }
    return best||hit;
  }
  doubleClick(e) {
    this.cancelInteriorEntry({suppress:true});
    if(this.interiorView)return;
    if(this.drawing){this.cb.finishDrawing();return;}
    if(this.edit||this.active===false||this.positionPicking||performance.now()-(this.lastPositionPickAt??-Infinity)<600)return;
    const hit=this.pick(e),tap=this.deviceTap;
    if(hit?.type==='cameraTrack')return;
    this.deviceTap=null;
    if(hit?.type==='device'&&tap?.pair&&tap.id===hit.id&&performance.now()-tap.at<600){
      this.cb.quickLight?.(hit.id);
    }else if(hit&&hit.type!=='device'){
      const floor=this.positionFloor(this.point(e));
      if(floor&&this.focusedRoomId!==floor.roomId)this.navigateRoom(floor.roomId);
    }
  }
  down(e) {
    this.cancelInteriorEntry({suppress:true});
    if(this.interiorView&&!this.pointer&&(this.interiorObstaclesDirty||!this.interiorView.obstacles)){this.interiorView.obstacles=this.interiorObstacles(this.layout.rooms.find(r=>r.id===this.interiorView.roomId));this.interiorObstaclesDirty=false;}
    if(this.interiorView&&e.button===2){
      this.interiorView.touchPoints.clear();this.interiorView.pinch=null;
      this.pointer={id:e.pointerId,x:e.clientX,y:e.clientY,moved:true,button:2};this.interiorView.gesture={x:e.clientX,y:e.clientY,pan:true};
      this.renderer.domElement.setPointerCapture?.(e.pointerId);this.interacting=true;e.preventDefault?.();return;
    }
    if(this.interiorView&&e.pointerType==='touch'){
      const view=this.interiorView;view.touchPoints.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(view.touchPoints.size>=2){const [a,b]=[...view.touchPoints.values()];view.pinch={distance:Math.hypot(a.x-b.x,a.y-b.y),fov:this.camera.fov,x:(a.x+b.x)/2,y:(a.y+b.y)/2};view.gesture=null;if(this.pointer)this.pointer.moved=true;this.renderer.domElement.setPointerCapture?.(e.pointerId);return;}
    }
    if(e.isPrimary===false){if(e.pointerType==='touch'&&this.drag)this.cancelDrag();this.deviceTap=null;if(this.pointer)this.pointer.moved=true;return;}
    if (e.button !== 0 || e.isPrimary===false || this.pointer) return;
    this.pointer = { id:e.pointerId,x:e.clientX,y:e.clientY,moved:false,at:performance.now() };
    this.renderer.domElement.setPointerCapture(e.pointerId);
    if(this.interiorView){this.tween=null;if(this.waypointGroup?.visible){const hit=this.pick(e);this.pointer.waypointId=hit?.type==='waypoint'?hit.id:null;}this.interiorView.gesture={x:e.clientX,y:e.clientY,yaw:this.interiorView.yaw,pitch:this.interiorView.pitch};this.interacting=true;this.renderDirty=true;return;}
    const hit = this.pick(e),
      point = this.point(e);
    this.pointer.entryWaypointId=hit?.type==='entryWaypoint'?hit.id:null;this.pointer.entryWaypointRevision=this.entryWaypointRevision||0;
    this.pointer.roomId=this.positionPicking?this.positionFloor(point)?.roomId:hit?.type==='room'?hit.id:null;
    if(this.positionPicking||this.editNavigation)return;
    if(this.edit&&hit?.type!=='openingHandle'&&Number.isInteger(hit?.openingIndex))return;
    if (this.edit && !this.drawing && hit && point) {
      if(this.cb.select({
        type: ["vertex","openingHandle"].includes(hit.type) ? "room" : hit.type,
        id: hit.id,
        wall: hit.wall,...(Number.isInteger(hit.openingIndex)?{openingIndex:hit.openingIndex}:{}),
      })===false){this.pointer=null;try{this.renderer.domElement.releasePointerCapture(e.pointerId);}catch{}return;}
      this.drag = { hit, start: point };
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.cb.drag({ phase: "start", hit, point });
    }
  }
  move(e) {
    if(this.interiorView?.touchPoints.has(e.pointerId)){
      const view=this.interiorView;view.touchPoints.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(view.pinch){if(view.touchPoints.size===2){const [a,b]=[...view.touchPoints.values()],distance=Math.hypot(a.x-b.x,a.y-b.y),x=(a.x+b.x)/2,y=(a.y+b.y)/2,p=view.pinch;
        if(Math.hypot(x-p.x,y-p.y)>=2){this.moveInterior({right:-(x-p.x)*.005,forward:(y-p.y)*.005});p.x=x;p.y=y;}
        if(p.distance>=24&&distance>=12)this.setInteriorFov(p.fov*p.distance/distance);
      }return;}
    }
    if(this.pointer){if(e.pointerId!==this.pointer.id||e.isPrimary===false)return;this.pointer.moved ||= Math.hypot(e.clientX-this.pointer.x,e.clientY-this.pointer.y)>5;}
    if(this.interiorView&&this.pointer){
      const view=this.interiorView,g=view.gesture;if(g?.pan){this.moveInterior({right:-(e.clientX-g.x)*.005,forward:(e.clientY-g.y)*.005});g.x=e.clientX;g.y=e.clientY;return;}if(g&&this.pointer.moved){view.yaw=g.yaw-(e.clientX-g.x)*.004;view.pitch=Math.max(-1.2,Math.min(1.2,g.pitch+(e.clientY-g.y)*.004));this.applyInteriorLook();}return;
    }
    if (this.drag) {
      const point = this.point(e);
      if (point)
        this.cb.drag({
          phase: "move",
          hit: this.drag.hit,
          point,
          start: this.drag.start,
        });
      return;
    }
    // OrbitControls already owns touch navigation. Hover raycasts traverse the
    // complete model hierarchy and cannot select anything during a gesture.
    // Keep tap picking in down/up and all drawing/edit/destination paths intact.
    if((!this.edit||this.editNavigation)&&!this.drawing&&!this.positionPicking&&
      (this.interacting||this.pointer?.moved||e.pointerType==='touch')){
      if(this.renderer.domElement.style.cursor!=='grabbing')this.renderer.domElement.style.cursor='grabbing';
      return;
    }
    const hit = this.pick(e);
    const cursor = this.drawing||this.positionPicking
      ? "crosshair"
      : hit
        ? this.edit
          ? "grab"
          : "pointer"
        : "grab";
    if(this.renderer.domElement.style.cursor!==cursor)this.renderer.domElement.style.cursor=cursor;
    this.cb.hover?.(hit, e);
  }
  up(e) {
    if(this.interiorView&&this.pointer?.button===2&&e.pointerId===this.pointer.id){this.pointer=null;this.interiorView.gesture=null;this.interacting=false;return;}
    if(this.interiorView?.touchPoints.has(e.pointerId)){
      const view=this.interiorView;view.touchPoints.delete(e.pointerId);
      if(view.pinch){if(this.pointer?.id===e.pointerId)this.pointer=null;if(view.touchPoints.size===2){const [a,b]=[...view.touchPoints.values()];view.pinch={distance:Math.hypot(a.x-b.x,a.y-b.y),fov:this.camera.fov,x:(a.x+b.x)/2,y:(a.y+b.y)/2};}if(!view.touchPoints.size){view.pinch=null;view.gesture=null;this.interacting=false;}return;}
    }
    if(!this.pointer||e.pointerId!==this.pointer.id||e.button!==0||e.isPrimary===false)return;
    const pointer=this.pointer;this.pointer=null;
    if(this.interiorView){this.interiorView.gesture=null;this.interacting=false;}
    const moved=pointer.moved||Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)>5;
    if (this.drag) {
      const drag = this.drag;
      this.drag = null;
      this.controls.enabled = true;
      try {
        this.renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {}
      if (moved)
        this.cb.drag({
          phase: "end",
          hit: drag.hit,
          point: this.point(e),
          start: drag.start,
        });
      else this.cb.drag({ phase: "cancel" });
      return;
    }
    if (moved){this.deviceTap=null;this.surfaceTap=null;return;}
    const origin=this.cameraGestureOrigin;this.cameraGestureOrigin=null;
    if(origin?.framing==='room'&&!origin.hadTween&&origin.roomId===this.focusedRoomId&&performance.now()-pointer.at<=600)this.viewFraming='room';
    if (this.drawing) {
      const point = this.point(e);
      if (point) this.cb.point(point);
      return;
    }
    // In destination mode the floor plane wins over every foreground model.
    // Never let an unsuccessful destination tap fall through to device control.
    if(this.positionPicking&&(!this.edit||this.editNavigation)&&!this.drawing){
      const floor=this.positionFloor(this.point(e));
      if(floor&&pointer.roomId===floor.roomId&&performance.now()-pointer.at<=600){
        this.setPositionPicking(false);this.deviceTap=null;this.lastPositionPickAt=performance.now();
        if(this.cb.positionFocus)this.cb.positionFocus(floor.point,floor.roomId);else this.focusPosition(floor.point,{roomId:floor.roomId});
      }
      return;
    }
    if(performance.now()-(this.lastPositionPickAt??-Infinity)<450)return;
    const hit = this.pick(e);
    if(!this.interiorView&&hit?.type==='entryWaypoint'){if(pointer.entryWaypointId===hit.id&&pointer.entryWaypointRevision===(this.entryWaypointRevision||0)&&performance.now()-pointer.at<=500)this.activateEntryWaypoint?.(hit.id);return;}
    if(this.interiorView&&hit?.type==='waypoint'){if(pointer.waypointId===hit.id&&performance.now()-pointer.at<=500)this.navigateToWaypoint(hit.id);return;}
    if(this.interiorView&&hit?.type!=='device'&&hit?.type!=='cameraTrack'&&!hit?.furnitureSurface)return;
    if(hit?.type==='cameraTrack'&&!this.edit){this.deviceTap=null;this.surfaceTap=null;this.cb.cameraTrack?.(hit.cameraId);return;}
    if(!this.edit&&hit?.type==='furniture'&&hit.furnitureSurface){
      this.deviceTap=null;this.surfaceTap=null;
      if(performance.now()-pointer.at<=600)this.cb.select({type:'furniture',id:hit.id});
      return;
    }
    if (hit?.type === "device" && !this.edit) {
        this.surfaceTap=null;
        const now = performance.now(),previous=this.deviceTap;
      this.deviceTap=now-pointer.at<=600?{id:hit.id,at:now,x:e.clientX,y:e.clientY,pair:Boolean(previous&&previous.id===hit.id&&now-previous.at<600&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<10)}:null;
      if (this.lastControl?.id !== hit.id || now - this.lastControl.at > 450) {
        this.lastControl = { id: hit.id, at: now };
        this.cb.control(hit.id);
      }
    } else if(hit?.type==='room'&&!this.edit){
      this.deviceTap=null;
      if(pointer.roomId===hit.id&&performance.now()-pointer.at<=600){
        if(hit.roomFloor===true){
          const sameRoom=['room','manual','position'].includes(this.viewFraming)&&this.focusedRoomId===hit.id;
          if(!sameRoom)this.navigateRoom(hit.id);
        }
        else this.cb.select({type:'room',id:hit.id,wall:hit.wall});
      }
    } else if (hit) {
      this.deviceTap=null;
      if(!this.edit&&performance.now()-pointer.at<=600){
        const previous=this.surfaceTap,now=performance.now();
        this.surfaceTap={id:hit.id,type:hit.type,at:now,x:e.clientX,y:e.clientY};
        if(previous&&previous.id===hit.id&&previous.type===hit.type&&now-previous.at<450&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<10){
          const floor=this.positionFloor(this.point(e));if(floor){this.surfaceTap=null;this.navigateRoom(floor.roomId);return;}
        }
      }
      this.cb.select({ type: this.editNavigation&&["vertex","openingHandle"].includes(hit.type)?"room":hit.type, id: hit.id, wall: hit.wall,...(Number.isInteger(hit.openingIndex)?{openingIndex:hit.openingIndex}:{}) });
    }
    else {this.deviceTap=null;this.cb.select(null);}
  }
  cancelDrag() {
    this.cancelInteriorEntry({suppress:true});
    if(this.interiorView){this.deviceTap=null;this.pointer=null;this.interiorView.gesture=null;this.interiorView.touchPoints.clear();this.interiorView.pinch=null;this.interacting=false;return;}
    this.deviceTap=null;
    this.pointer = null;
    this.drag = null;
    this.controls.enabled = true;
    this.cb.drag({ phase: "cancel" });
  }
  listFurniture(roomId) {
    return [...this.furnitureNodes.values()]
      .filter((item) => !roomId || item.userData.roomId === roomId)
      .map((item) => this.furnitureData(item.userData.id));
  }
  decorativeLightDefaults(id){
    const node=this.furnitureNodes.get(id);if(!node)return null;
    const bounds=decorativeLightHostBounds(THREE,node);if(bounds.isEmpty())return null;
    const size=bounds.getSize(new THREE.Vector3());
    return {x:0,y:Math.min(.5,size.y*.5),z:size.z/2+.008,width:Math.min(.6,size.x*.8),height:.012,depth:.012};
  }
  validateDecorativeLightPlacement(id,nextLayout){
    const split=id.indexOf('::'),room=nextLayout.rooms.find(room=>room.id===id.slice(0,split));
    if(!room)throw Error('家具所属空间不存在');
    const group=furnishingObject(room);if(!group)throw Error('无法检查装饰灯位置');
    try{
      group.updateMatrixWorld(true);const host=group.children.find(node=>node.userData.id===id);
      if(!host)throw Error('家具不存在，请重新选择');
      const segmentInside=(a,b)=>{
        const dx=b.x-a.x,dz=b.z-a.z,cuts=[0,1];
        for(let i=0;i<room.points.length;i++){const c=room.points[i],d=room.points[(i+1)%room.points.length],ex=d.x-c.x,ez=d.z-c.z,det=dx*ez-dz*ex;if(Math.abs(det)<1e-9)continue;const t=((c.x-a.x)*ez-(c.z-a.z)*ex)/det,u=((c.x-a.x)*dz-(c.z-a.z)*dx)/det;if(t>0&&t<1&&u>=-1e-7&&u<=1+1e-7)cuts.push(t);}
        cuts.sort((a,b)=>a-b);return G.inside(a,room.points)&&G.inside(b,room.points)&&cuts.slice(1).every((v,i)=>{const t=(v+cuts[i])/2;return G.inside({x:a.x+dx*t,z:a.z+dz*t},room.points)});
      };
      host.traverse(node=>{
        if(!node.isMesh||!node.geometry||node.material?.userData?.furnitureLightRole!=='decorative')return;
        node.geometry.computeBoundingBox();const box=node.geometry.boundingBox,corners=[];
        for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])corners.push(new THREE.Vector3(x,y,z).applyMatrix4(node.matrixWorld));
        if(corners.some(p=>p.y<-.001||p.y>room.height+1e-6))throw Error('装饰灯超出房间高度，请调整高度、尺寸或角度');
        for(let i=0;i<corners.length;i++)for(let j=i+1;j<corners.length;j++)if(!segmentInside(corners[i],corners[j]))throw Error('装饰灯超出空间轮廓，请调整位置或尺寸');
      });return true;
    }finally{disposeTree(group);}
  }
  furnitureData(id) {
    const item = this.furnitureNodes.get(id);
    if (!item) return null;
    return {
      id,
      roomId: item.userData.roomId,
      key: item.userData.key,
      label: item.userData.label,
      hidden: !item.visible&&!item.userData.overheadCutawayHidden,
      x: +item.position.x.toFixed(3),
      z: +item.position.z.toFixed(3),
      y: Math.max(0,item.position.y-.12),
      rotation: +((-item.rotation.y * 180) / Math.PI).toFixed(3),
      scale: item.scale.x / item.userData.baseScale / (item.userData.axisScale?.x||1),
      axisScale: {...(item.userData.axisScale||{x:1,y:1,z:1})},
      model: item.userData.model,
      appearance: item.userData.appearance ? {...item.userData.appearance}:null,
      color: item.userData.color || null,
      defaultColor: item.userData.defaultColor || null,
      effectiveColor: item.userData.effectiveColor || item.userData.color || item.userData.defaultColor || null,
      lightEntityId:item.userData.lightEntityId||'',
      builtInLightsEnabled:this.layout?.rooms?.find(room=>room.id===item.userData.roomId)?.decor?.items?.find(value=>value.id===item.userData.key)?.builtInLightsEnabled??true,
      decorativeLights:JSON.parse(JSON.stringify(this.layout?.rooms?.find(room=>room.id===item.userData.roomId)?.decor?.items?.find(value=>value.id===item.userData.key)?.decorativeLights||[])),
    };
  }
  deviceGeometry(id) {
    const placement=this.layout.devices.find(device=>device.entityId===id);
    if(!placement)return null;
    const live=this.deviceNodes?.get(id)?.userData.modelRoot;
    if(live)return objectFootprint(live);
    // Compact markers retain their hit size. Measure the full model instead.
    const source=this.catalog?.devices?.find(device=>device.entity_id===id)||{entity_id:id,state:'unknown',attributes:{}};
    const model=deviceObject(source,placement,false);
    try{return objectFootprint(model.userData.modelRoot);}finally{disposeTree(model);}
  }
  furnitureGeometry(id) {
    const object=this.furnitureNodes.get(id),room=this.layout.rooms.find(room=>room.id===object?.userData.roomId);
    if(!object||!room)return null;
    const shape=objectFootprint(object);
    if(!shape)return null;
    return {shape:{...shape,id:object.userData.id,model:object.userData.model,key:object.userData.key,parts:objectPartFootprints(object),anchor:{x:object.position.x,z:object.position.z}},doors:doorClearances(room),
      others:[...this.furnitureNodes.values()].filter(node=>node!==object&&node.visible&&node.userData.roomId===room.id&&node.userData.model!=='rug'&&!(!node.userData.model&&/_rug$/.test(node.userData.key||'')))
        .map(node=>{const shape=objectFootprint(node);return shape&&{...shape,id:node.userData.id,model:node.userData.model,key:node.userData.key,parts:objectPartFootprints(node)};}).filter(Boolean)};
  }
  setFurnitureConflict(conflict) {
    this.furnitureOutline?.material?.color?.set(conflict?0xf37979:0x64cbb1);
  }
  // Generate the same validated replacement for measuring and collision checks.
  // The caller owns the returned group and must dispose it after inspection.
  furnitureReplacement(id, patch = {}) {
    const object=this.furnitureNodes.get(id),current=this.furnitureData(id);
    if(!object||!current)return null;
    const requestedModel=patch.appearance?G.furnitureModel({appearance:patch.appearance}):patch.model;
    if(!requestedModel)return null;
    let next=G.setFurniture(this.layout,id,{model:requestedModel,
      x:patch.x??current.x,z:patch.z??current.z,rotation:patch.rotation??current.rotation,
      scale:patch.scale??current.scale});
    const axes=patch.axisScale??current.axisScale;
    for(const axis of ['x','y','z'])next=G.updateProperty(next,{type:'furniture',id},'axisScale.'+axis,axes[axis]??1);
    const room=next.rooms.find(r=>r.id===current.roomId),group=furnishingObject(room);
    const replacement=group?.children.find(node=>node.userData.id===id);
    if(!replacement){if(group)disposeTree(group);return null;}
    return {group,object:replacement};
  }
  furnitureAppearanceSize(id, patch = {}) {
    const object=this.furnitureNodes.get(id),current=this.furnitureData(id);
    if(!object||!current)return null;
    const room=this.layout.rooms.find(r=>r.id===current.roomId);
    let previous=G.Appearance.normalizeFurniture(current.appearance?{appearance:current.appearance}:current.model?{model:current.model}:{});
    if(!previous&&!current.model&&!current.appearance){
      const observed=/^observed_(\d+)$/.exec(current.key||'');
      if(current.key==='living_sofa'||observed&&room?.decor?.reconstruction?.items?.[Number(observed[1])]?.kind==='sofa')
        previous=G.Appearance.normalizeFurniture({model:'sofa'});
    }
    const requested=G.Appearance.normalizeFurniture(patch);
    if(!previous||previous.type!==requested?.type||previous.style===requested.style)return null;
    const measured=objectFootprint(object);
    if(!measured)throw Error('暂时无法测量家具尺寸，请重试。');
    const replacement=this.furnitureReplacement(id,{...patch,axisScale:{x:1,y:1,z:1}});
    if(!replacement)throw Error('暂时无法测量家具尺寸，请重试。');
    try {
      const target=objectFootprint(replacement.object);
      if(!target)throw Error('暂时无法测量家具尺寸，请重试。');
      const axisScale={x:measured.width/target.width,y:(measured.top-measured.bottom)/(target.top-target.bottom),z:measured.depth/target.depth};
      if(Object.values(axisScale).some(value=>!Number.isFinite(value)||value<.1||value>10))
        throw Error('这个样式无法保留当前尺寸：三轴比例需要在 0.1 到 10 之间，请先调整家具尺寸。');
      // Validate without rounding or silently clamping the measured dimensions.
      for(const axis of ['x','y','z'])G.updateProperty(this.layout,{type:'furniture',id},'axisScale.'+axis,axisScale[axis]);
      return {axisScale};
    } finally {disposeTree(replacement.group);}
  }
  furnitureFits(id, patch = {}) {
    const object = this.furnitureNodes.get(id),
      room = this.layout.rooms.find((r) => r.id === object?.userData.roomId);
    if (!object || !room) return false;
    const current = this.furnitureData(id);
    let generated=null, copy;
    const requestedModel=patch.appearance?G.furnitureModel({appearance:patch.appearance}):patch.model;
    if(requestedModel && requestedModel!==current.model){
      // Validate the replacement's real geometry, not the previous object's footprint.
      try {
        const replacement=this.furnitureReplacement(id,patch);
        generated=replacement?.group;copy=replacement?.object;
      } catch {if(generated)disposeTree(generated);return false;}
      if(!copy){if(generated)disposeTree(generated);return false;}
    }else copy=object.clone(true);
    if(copy.userData.overheadCutawayHidden)copy.visible=true;
    try {
    if (patch.x !== undefined) copy.position.x = patch.x;
    if (patch.z !== undefined) copy.position.z = patch.z;
    if(patch.y!==undefined&&!generated)copy.position.y+=patch.y-(current.y||0);
    if (patch.rotation !== undefined)
      copy.rotation.set(0, (-patch.rotation * Math.PI) / 180, 0);
    if (patch.scale !== undefined && !generated)
      copy.scale.multiplyScalar(patch.scale / current.scale);
    if(patch.axisScale&&!generated){for(const axis of ['x','y','z'])copy.scale[axis]*=(patch.axisScale[axis]??1)/(current.axisScale?.[axis]??1);syncFurnitureFixedParts(copy,patch.axisScale);}
    copy.updateMatrixWorld(true);
    const candidate=objectFootprint(copy);
    if (!candidate || candidate.top>room.height+.02 || !footprintInRoom(candidate,room)) return false;
    if(copy.userData.architecturalSolid&&doorClearances(room).some(clearance=>footprintsOverlap(candidate,clearance)))return false;
    // A preset rug may sit below furniture in either selection direction.
    // A user-added model whose ID happens to end in _rug is still solid.
    if ((!copy.userData.model && /_rug$/.test(copy.userData.key || "")) || copy.userData.model==='rug') return true;
    let candidateParts;
    for(const other of this.furnitureNodes.values()) {
      if(other===object || !other.visible&&!other.userData.overheadCutawayHidden || other.userData.roomId!==room.id || (!other.userData.model && /_rug$/.test(other.userData.key || "")) || other.userData.model==='rug')continue;
      const physicalOther=other.userData.overheadCutawayHidden?other.clone(true):other;if(physicalOther!==other)physicalOther.visible=true;
      const footprint=objectFootprint(physicalOther);
      if (!footprint || !footprintsOverlap(candidate,footprint)) continue;
      if(copy.userData.model==='bamboo_sleeping_mat'||physicalOther.userData.model==='bamboo_sleeping_mat'){
        // Editing clones and live nodes have different world parents. Compare
        // bedding in the same room frame, without changing either live tree.
        const supportCopy=copy.clone(true),supportOther=physicalOther.clone(true);
        if(isSleepingMatSupportedByBed(THREE,supportCopy,supportOther)||isSleepingMatSupportedByBed(THREE,supportOther,supportCopy))continue;
      }
      // Whole-object bounds are the cheap broad phase. A compound L-shaped
      // cabinet's empty corner must not block a separate fridge's rotation.
      candidateParts ||= objectPartFootprints(copy);
      const otherParts=objectPartFootprints(physicalOther);
      if (!candidateParts.length || !otherParts.length ||
          candidateParts.some(a=>otherParts.some(b=>partFootprintsOverlap(a,b)))) return false;
    }
    return true;
    } finally {if(generated)disposeTree(generated);}
  }
  previewObjectRotation(selection, rotation) {
    this.renderDirty=true;
    if(!selection || !Number.isFinite(rotation) || rotation < -180 || rotation > 180)return false;
    const node=selection.type==='furniture'?this.furnitureNodes.get(selection.id):selection.type==='device'?this.deviceNodes.get(selection.id):null;
    if(!node)return false;
    const nextRotation=(selection.type==='furniture'?-1:1)*rotation*Math.PI/180;
    if(selection.type==='furniture'&&node.rotation.y!==nextRotation)this.roomLighting?.invalidateMaterials?.();
    node.rotation.y=nextRotation;
    node.updateWorldMatrix(true,true);
    if(selection.type==='furniture'&&this.furnitureOutline)this.furnitureOutline.box.setFromObject(node);
    return true;
  }
  preview(type, id, position) {
    const node =
      type === "plan"
        ? this.plan
        : type === "room"
          ? this.roomNodes.get(id)
          : type === "furniture"
            ? this.furnitureNodes.get(id)
            : this.deviceNodes.get(id);
    if (node) {
      const moved=node.position.x!==position.x||node.position.z!==position.z||position.y!==undefined&&node.position.y!==position.y;
      if(moved){this.renderDirty=true;if(type==='furniture'||type==='room')this.roomLighting?.invalidateMaterials?.();}
      node.position.x = position.x;
      node.position.z = position.z;
      if (position.y !== undefined) node.position.y = position.y;
      if (type === "furniture" && this.furnitureOutline) {
        node.updateWorldMatrix(true, true);
        this.furnitureOutline.box.setFromObject(node);
      }
    }
  }
  setGuides(guides=[]) {
    this.renderDirty=true;
    for(const node of [...this.guides.children]){this.guides.remove(node);disposeTree(node);}
    for(const guide of guides.slice(0,4)){
      if(![guide.from?.x,guide.from?.z,guide.to?.x,guide.to?.z].every(Number.isFinite))continue;
      const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(guide.from.x,.26,guide.from.z),new THREE.Vector3(guide.to.x,.26,guide.to.z)]);
      const line=new THREE.Line(geometry,new THREE.LineDashedMaterial({color:guide.kind==='conflict'?0xf37979:0x64cbb1,dashSize:.12,gapSize:.06,depthTest:false}));line.computeLineDistances();line.renderOrder=20;this.guides.add(line);
    }
  }
  constrainBrowseCamera() {
    if(this.interiorView)return false;
    if(!this.layout||!this.camera?.position||!this.controls?.target||this.edit||this.top||this.tween)return false;
    const target=this.controls.target;
    const ceiling=Math.max(.5,...this.layout.rooms.map(room=>Number.isFinite(room.height)?room.height:2.7))+.3;
    const clearance=Math.max(.3,ceiling-target.y);
    const minDistance=Math.max(3,clearance+.2);
    this.controls.minDistance=minDistance;
    const offset=this.camera.position.clone().sub(target);
    const distance=Math.max(minDistance,offset.length());
    const maxPolar=Math.min(Math.PI*.43,Math.acos(Math.min(.999,clearance/distance)));
    this.controls.maxPolarAngle=maxPolar;
    const polar=Math.min(maxPolar,Math.acos(Math.max(-1,Math.min(1,offset.y/(offset.length()||1)))));
    const horizontal=Math.hypot(offset.x,offset.z),sin=Math.sin(polar);
    const next=new THREE.Vector3(horizontal>1e-8?offset.x/horizontal*sin:0,Math.cos(polar),horizontal>1e-8?offset.z/horizontal*sin:sin).multiplyScalar(distance).add(target);
    if(next.distanceToSquared(this.camera.position)<1e-10)return false;
    this.camera.position.copy(next);this.camera.lookAt(target);return true;
  }
  updateOverheadStructures(){
    let changed=false;
    for(const {room,node,wall}of this.overheadStructures||[]){
      const hidden=room.decor?.items?.find(item=>item.id===node.userData.key)?.hidden===true;
      // Whole-house views always expose the contents. The wall section toggle
      // must not put roof slabs back over rooms; only the entered room owns
      // an interior ceiling. This is a render mask, never a layout mutation.
      const interior=this.interiorView?.roomId===room.id;
      if(updateOverheadStructureVisibility(node,{cutaway:!interior||this.cutaway,edit:this.edit,interior,selected:this.selected?.type==='furniture'&&this.selected.id===node.userData.id,clipHeight:cutawayWallHeight(this,room,wall)+(this.architectureWallBase??.1),hidden}))changed=true;
    }
    return changed;
  }
  updateCutaway(delta) {
    let changed=this.openScene?.updateCutaway(delta)===true;
    const blend=this.reduced?1:1-Math.exp(-12*Math.max(0,delta));
    for(const {plane,room,wall,fixedGlazing,openingHeight,sharedSources,faceDoorSources}of this.compatibleClips||[]){
      const target=(faceDoorSources?.length?Math.min(...faceDoorSources.map(s=>openingCutawayHeight(this,s.room,s.wall,s.openingHeight))):openingHeight!==undefined?openingCutawayHeight(this,room,wall,openingHeight):fixedGlazing?(this.edit?.18:room.height):sharedSources?Math.min(...sharedSources.map(s=>cutawayWallHeight(this,s.room,s.wall))):cutawayWallHeight(this,room,wall))+(this.architectureWallBase??.1)+(!this.cutaway&&!this.edit ? .02 : 0);
      const next=plane.constant+(target-plane.constant)*blend;
      if(Math.abs(next-plane.constant)>1e-6)changed=true;
      plane.constant=next;
    }
    if(updateWallSectionCaps(this.wallSectionCaps))changed=true;
    if(this.updateOverheadStructures())changed=true;
    if(changed)this.shadowDirty=true;
    return changed;
  }
  previewOpening(layout,selection){this.renderDirty=true;this.openingManipulator ||= new OpeningManipulator(THREE,this.outline);this.openingManipulator.set(layout,selection&&Number.isInteger(selection.openingIndex)?{roomId:selection.id,index:selection.openingIndex}:null,this.edit);}
  setCameraSpatial(snapshot,options={}) {this.renderDirty=true;this.cameraActors?.setSnapshot(snapshot,options);}
  setHouseholdContext(context,options={}) { this.renderDirty=true;this.presenceOverlay?.setContext(context,options); }
  setEdit(edit) {
    this.cancelInteriorEntry();
    if(edit&&this.interiorView)this.exitInterior();
    if(edit)this.roomLighting?.setFocusRoom?.(null);
    this.presenceOverlay?.setEdit(edit);
    this.cameraActors?.setEdit(edit);
    if(!edit)this.roomLighting.setPreview?.(null);
    const wasEditing = this.edit;
    this.editNavigation=false;this.editNavigationView=null;this.positionPicking=false;
    this.edit = edit;
    this.openingManipulator?.clear();
    this.setGuides([]);
    this.drawing = false;
    this.controls.mouseButtons.LEFT = edit
      ? null
      : this.top
        ? THREE.MOUSE.PAN
        : THREE.MOUSE.ROTATE;
    this.grid.visible = edit;
    if (edit) {
      if (!wasEditing) this.previousTop = this.top;
      this.setTop(true);
    } else if (wasEditing) this.setTop(this.previousTop || false);
    if (this.layout) this.setLayout(this.layout, this.catalog);
  }
  setCutaway(value) {
    this.cancelInteriorEntry();
    // A section is an outside view; exit before applying it so the saved
    // interior snapshot cannot later restore a different roof state.
    if(value&&this.interiorView)this.exitInterior();
    this.cutaway=Boolean(value);this.updateCutaway(10);
    this.renderDirty=true;this.shadowDirty=true;
    return this.cutaway;
  }
  setPresentation(value) {
    this.cancelInteriorEntry();
    if(this.interiorView)this.exitInterior();
    this.presentation = value;
    this.renderer.domElement.setAttribute(
      "aria-label",
      value
        ? "家庭户型视图。拖动环绕，双指平移或缩放。"
        : "环绕查看。拖动旋转模型，双指或滚轮缩放。",
    );
    this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.setTop(false);
    if (this.layout) {
      this.setLayout(this.layout, this.catalog);
      if(this.focusedRoomId&&this.viewFraming==='room')this.focusRoom(this.focusedRoomId,{select:false,immediate:true});
      else if(!this.viewFraming||this.viewFraming==='overview')this.fit();
    }
  }
  setTop(top) {
    this.cancelInteriorEntry();
    if(this.interiorView)this.exitInterior();
    this.top = top;
    this.controls.mouseButtons.LEFT = this.edit&&!this.editNavigation
      ? null
      : top
        ? THREE.MOUSE.PAN
        : THREE.MOUSE.ROTATE;
    this.controls.touches.ONE =
      top ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    this.controls.enableRotate = !top && (!this.edit||this.editNavigation);
    this.controls.minPolarAngle = top ? 0 : 0.05;
    this.controls.maxPolarAngle = top ? 0.001 : Math.PI * 0.43;
    this.controls.minDistance=3;
    const t = this.controls.target,
      distance = this.camera.position.distanceTo(t);
    this.camera.position
      .copy(t)
      .add(
        new THREE.Vector3(
          top ? 0 : this.presentation ? 0.12 : 0.6,
          top ? 1 : this.presentation ? 1.85 : 0.75,
          top ? 0.001 : this.presentation ? 1 : 0.8,
        )
          .normalize()
          .multiplyScalar(distance),
      );
    this.camera.lookAt(t);
    this.controls.update();
    if(this.focusedRoomId&&this.viewFraming==='room')this.focusRoom(this.focusedRoomId,{select:false,immediate:true});
    this.updateCameraAtmosphere();
  }
  // Spend the existing shadow texture on the house, including layouts away
  // from the world origin. This runs only when layout geometry is rebuilt.
  updateSceneShadows() {
    const sun=this.sunLight;if(!sun?.shadow?.camera)return false;
    const bounds=new THREE.Box3();
    for(const room of this.layout?.rooms||[])for(const point of room.points||[]){
      const p=G.localToWorld(room,point);
      bounds.expandByPoint(new THREE.Vector3(p.x,0,p.z));
      bounds.expandByPoint(new THREE.Vector3(p.x,room.height||2.7,p.z));
    }
    if(bounds.isEmpty())return false;
    const center=bounds.getCenter(new THREE.Vector3()),radius=bounds.getSize(new THREE.Vector3()).length()/2+1;
    if(!Number.isFinite(radius))return false;
    const distance=radius*2+12,direction=new THREE.Vector3(-12,24,10).normalize();
    sun.position.copy(center).addScaledVector(direction,distance);
    sun.target.position.copy(center);
    const camera=sun.shadow.camera;
    camera.left=camera.bottom=-radius;camera.right=camera.top=radius;
    camera.near=.1;camera.far=distance+radius+8;
    // A metre-based offset avoids large cabinet faces self-shadowing in stripes.
    sun.shadow.normalBias=.04;
    camera.updateProjectionMatrix();sun.updateMatrixWorld(true);sun.target.updateMatrixWorld(true);
    sun.shadow.updateMatrices(sun);
    return true;
  }
  // Fog belongs beyond the house, not between the user and a selectable device.
  // Cache geometry bounds on layout changes; camera updates inspect eight corners only.
  updateCameraAtmosphere({rebuild=false}={}) {
    const fog=this.scene?.fog;if(!fog||!this.camera?.position||!Number.isFinite(this.camera.near)||this.camera.near<=0)return false;
    if(rebuild||!this.atmosphereCorners){
      const bounds=new THREE.Box3();
      if(this.world)bounds.setFromObject(this.world);
      for(const room of this.layout?.rooms||[])for(const point of room.points||[]){
        const p=G.localToWorld(room,point);
        bounds.expandByPoint(new THREE.Vector3(p.x,0,p.z));
        bounds.expandByPoint(new THREE.Vector3(p.x,room.height||2.7,p.z));
      }
      const plan=this.layout?.plan;
      if(plan)for(const x of [-plan.width/2,plan.width/2])for(const z of [-plan.depth/2,plan.depth/2]){
        const p=G.localToWorld(plan,{x,z});bounds.expandByPoint(new THREE.Vector3(p.x,0,p.z));
      }
      if(bounds.isEmpty())bounds.set(new THREE.Vector3(-6,0,-5),new THREE.Vector3(6,3,5));
      this.atmosphereSpan=bounds.getSize(new THREE.Vector3()).length();
      bounds.expandByScalar(Math.max(.5,this.atmosphereSpan*.02));
      this.atmosphereCorners=[];
      for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z])this.atmosphereCorners.push(new THREE.Vector3(x,y,z));
    }
    const distance=Math.max(...this.atmosphereCorners.map(point=>point.distanceTo(this.camera.position)));
    if(!Number.isFinite(distance))return false;
    const margin=Math.max(5,this.atmosphereSpan*.1);
    fog.near=Math.max(45,distance+margin);
    fog.far=fog.near+Math.max(80,this.atmosphereSpan*2);
    const targetDistance=this.controls?.target?this.camera.position.distanceTo(this.controls.target):0;
    const far=Math.max(220,this.camera.near+1,targetDistance*4,fog.far*1.1);
    if(!Number.isFinite(this.camera.far)||Math.abs(this.camera.far-far)>1e-6){this.camera.far=far;this.camera.updateProjectionMatrix();}
    return true;
  }
  applyFrame(frame) {
    this.tween=null;
    this.controls.target.set(frame.target.x,frame.target.y,frame.target.z);
    this.camera.position.set(frame.position.x,frame.position.y,frame.position.z);
    this.controls.maxDistance=Math.max(110,frame.distance*2);
    this.camera.far=Math.max(220,frame.distance*4);
    this.camera.updateProjectionMatrix();
    this.framedViewportWidth=this.viewportWidth;this.framedViewportHeight=this.viewportHeight;
    this.framingView=true;try{this.controls.update();}finally{this.framingView=false;}
    this.updateCameraAtmosphere();
  }
  fit({smooth=false}={}) {
    this.cancelInteriorEntry();
    if(this.interiorView)this.exitInterior();
    this.roomLighting?.setFocusRoom?.(null);
    this.focusedRoomId=null;this.viewFraming="overview";
    if (!this.layout) return;
    const points = this.layout.rooms.flatMap((r) =>
      r.points.map((p) => G.localToWorld(r, p)),
    );
    if (this.layout.plan && (!points.length || this.edit)) {
      const p = this.layout.plan;
      points.push(
        { x: p.x - p.width / 2, z: p.z - p.depth / 2 },
        { x: p.x + p.width / 2, z: p.z + p.depth / 2 },
      );
    }
    if (!points.length) points.push({ x: -6, z: -5 }, { x: 6, z: 5 });
    const height = Math.max(
      0,
      ...this.layout.rooms.map((r) =>
        this.cutaway ? Math.min(1.75, r.height) : r.height,
      ),
    );
    const corners = points.flatMap((p) => [
      { ...p, y: 0 },
      { ...p, y: height },
    ]);
    const frame = frameCamera(
      corners,
      this.camera.aspect,
      this.camera.fov,
      this.top,
      this.presentation,
      this.layout.rooms.some(r=>!!r.decor?.reconstruction),
    );
    this.transitionFrame(frame,{immediate:!smooth});
  }
  navigateRoom(roomId) {
    // Ordinary canvas selection frames the entire room, just like its label.
    // Close floor-level viewing is reserved for explicit destination picking.
    this.deviceTap=null;this.surfaceTap=null;
    if(this.focusedRoomId===roomId&&['room','manual','position'].includes(this.viewFraming))return true;
    if(this.cb.enterRoom)return this.cb.enterRoom(roomId);
    return this.focusRoom(roomId);
  }
  setEditNavigation(enabled) {
    if(!this.edit||this.drawing)return false;
    const next=Boolean(enabled);
    if(next===Boolean(this.editNavigation))return true;
    const capturedPointer=this.pointer?.id,canvas=this.renderer?.domElement;
    const PointerEventClass=canvas?.ownerDocument?.defaultView?.PointerEvent||globalThis.PointerEvent;
    if(capturedPointer!==undefined&&PointerEventClass&&canvas?.dispatchEvent)canvas.dispatchEvent(new PointerEventClass('pointercancel',{pointerId:capturedPointer,bubbles:false}));
    if(this.pointer||this.drag)this.cancelDrag();
    if(capturedPointer!==undefined)try{this.renderer.domElement.releasePointerCapture(capturedPointer);}catch{}
    this.positionPicking=false;this.tween=null;this.deviceTap=null;this.surfaceTap=null;
    const controls=this.controls,camera=this.camera;
    if(next){
      const keys=['enabled','enableRotate','minDistance','maxDistance','minPolarAngle','maxPolarAngle'];
      this.editNavigationView={top:this.top,focusedRoomId:this.focusedRoomId,viewFraming:this.viewFraming,position:camera.position.clone(),target:controls.target.clone(),fov:camera.fov,zoom:camera.zoom,far:camera.far,
        controls:Object.fromEntries(keys.map(key=>[key,controls[key]])),left:controls.mouseButtons.LEFT,one:controls.touches.ONE};
      this.editNavigation=true;this.setTop(false);
    }else{
      const saved=this.editNavigationView;this.editNavigation=false;this.editNavigationView=null;
      if(saved){const damping=controls.enableDamping;controls.enableDamping=false;controls.update();this.top=saved.top;this.focusedRoomId=saved.focusedRoomId;this.viewFraming=saved.viewFraming;camera.position.copy(saved.position);controls.target.copy(saved.target);camera.fov=saved.fov;camera.zoom=saved.zoom;camera.far=saved.far;Object.assign(controls,saved.controls);controls.mouseButtons.LEFT=saved.left;controls.touches.ONE=saved.one;camera.updateProjectionMatrix();camera.lookAt(controls.target);controls.update();controls.enableDamping=damping;this.updateCameraAtmosphere();}
    }
    this.renderDirty=true;return true;
  }
  focusEditingSelection(selection=this.selected) {
    if(!this.edit||!this.editNavigation||this.drawing||!selection)return false;
    if(selection.type==='room')return this.focusRoom(selection.id,{select:false});
    if(selection.type==='device')return this.focusDevice(selection.id);
    if(selection.type!=='furniture')return false;
    const node=this.furnitureNodes?.get(selection.id);if(!node)return false;
    const bounds=decorativeLightHostBounds(THREE,node);if(bounds.isEmpty())return false;
    const center=bounds.getCenter(new THREE.Vector3()).applyMatrix4(node.matrixWorld);
    return this.focusPosition(center,{roomId:node.userData.roomId});
  }
  setPositionPicking(enabled) {
    this.cancelInteriorEntry();
    if(enabled&&this.interiorView)this.exitInterior();
    if(this.pointer||this.drag)this.cancelDrag();
    this.positionPicking=Boolean(enabled)&&(!this.edit||Boolean(this.editNavigation))&&!this.drawing;
    return this.positionPicking;
  }
  positionFloor(point, roomId) {
    if(!point||![point.x,point.z].every(Number.isFinite))return null;
    const rooms=this.layout?.rooms||[];
    const room=roomId?rooms.find(room=>room.id===roomId):rooms.find(room=>Array.isArray(room.points)&&G.inside(G.worldToLocal(room,point),room.points));
    if(!room||!Array.isArray(room.points)||room.points.length<3)return null;
    const local=G.worldToLocal(room,point);
    if(![local.x,local.z].every(Number.isFinite))return null;
    let bounded=local;
    if(!G.inside(local,room.points)){
      let distance=Infinity;
      for(let i=0;i<room.points.length;i++){
        const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z;
        const t=Math.max(0,Math.min(1,((local.x-a.x)*dx+(local.z-a.z)*dz)/(dx*dx+dz*dz||1)));
        const candidate={x:a.x+t*dx,z:a.z+t*dz},d=Math.hypot(local.x-candidate.x,local.z-candidate.z);
        if(d<distance){distance=d;bounded=candidate;}
      }
      const interior=G.interior(room.points);
      bounded={x:bounded.x+(interior.x-bounded.x)*.001,z:bounded.z+(interior.z-bounded.z)*.001};
      if(!G.inside(bounded,room.points))bounded=interior;
    }
    const world=G.localToWorld(room,bounded);
    if(![world.x,world.z].every(Number.isFinite))return null;
    return {point:{x:world.x,z:world.z},roomId:room.id};
  }
  savedEntryPose(room) {
    if(!room?.navigation?.points?.length)return null;
    const obstacles=this.interiorObstacles(room);
    return (room.navigation?.points||[]).find(p=>p.position&&[p.position.x,p.position.z,p.heading,p.pitch,p.fov,p.height].every(Number.isFinite)&&
      p.height>=.4&&p.height<=room.height-.2&&p.fov>=45&&p.fov<=90&&Math.abs(p.pitch)<=1.2&&this.interiorPointClear(room,p.position,obstacles))||null;
  }
  clearEntryWaypoints() {
    const aria=this.entryWaypointAria;if(aria&&!this.interiorView&&this.renderer?.domElement?.getAttribute?.('aria-label')===aria.current)this.renderer.domElement.setAttribute('aria-label',aria.previous);this.entryWaypointAria=null;
    if(this.entryWaypointGroup){this.entryWaypointGroup.parent?.remove(this.entryWaypointGroup);for(const n of this.entryWaypointGroup.children){n.geometry?.dispose();n.material?.dispose();}}
    this.entryWaypointGroup=null;this.entryWaypoints=[];
  }
  rebuildEntryWaypoints() {
    this.entryWaypointsDirty=false;this.entryWaypointRevision=(this.entryWaypointRevision||0)+1;this.clearEntryWaypoints();
    if(this.edit||this.drawing||this.active===false||this.interiorView||!this.scene?.add)return false;
    const entries=[];for(const room of this.layout?.rooms||[]){const pose=this.savedEntryPose(room);if(pose)entries.push({id:'entry:'+room.id+':'+pose.id,roomId:room.id,persistedId:pose.id,pose,point:G.localToWorld(room,pose.position),name:'进入'+room.name});}
    if(!entries.length)return false;
    const group=new THREE.Group();group.name='room-entry-waypoints';
    for(const entry of entries){const y=this.waypointFloorHeight(entry.roomId)+.015,ring=new THREE.Mesh(new THREE.RingGeometry(.085,.12,24),new THREE.MeshBasicMaterial({color:0xe8f6ff,side:THREE.DoubleSide,depthWrite:false}));ring.rotation.x=-Math.PI/2;ring.position.set(entry.point.x,y,entry.point.z);ring.userData={type:'entryWaypoint',id:entry.id,roomId:entry.roomId,name:entry.name,ariaLabel:entry.name};group.add(ring);const proxy=new THREE.Mesh(new THREE.CircleGeometry(.12,24),new THREE.MeshBasicMaterial({visible:false,side:THREE.DoubleSide}));proxy.rotation.copy(ring.rotation);proxy.position.copy(ring.position);proxy.userData={...ring.userData,entryWaypointProxy:true};group.add(proxy);}
    this.entryWaypoints=entries;this.entryWaypointGroup=group;this.scene.add(group);const canvas=this.renderer?.domElement;if(canvas?.setAttribute){const previous=canvas.getAttribute?.('aria-label')||'家庭户型视图。拖动环绕，双指平移或缩放。',current=previous+' 地面入口：'+entries.map(p=>p.name).join('、')+'；选择对应房间后按 Enter 或点击圆环进入。';this.entryWaypointAria={previous,current};canvas.setAttribute('aria-label',current);}this.syncEntryWaypointVisibility();this.renderDirty=true;return true;
  }
  entryRoomVisible(roomId) {
    if(this.active===false||this.world?.visible===false||this.scene?.visible===false||!this.layout?.rooms?.some(room=>room.id===roomId))return false;
    for(let node=this.roomNodes?.get(roomId);node;node=node.parent)if(node.visible===false)return false;
    return true;
  }
  syncEntryWaypointVisibility() {
    const group=this.entryWaypointGroup;if(!group)return false;
    const show=!this.edit&&!this.drawing&&!this.positionPicking&&!this.interiorView&&this.active!==false&&this.world?.visible!==false;
    let changed=group.visible!==show;group.visible=show;
    for(const node of group.children){const visible=show&&this.entryRoomVisible(node.userData.roomId);if(node.visible!==visible){node.visible=visible;changed=true;}}
    return changed;
  }
  pickNearbyEntryWaypoint(event,hit) {
    if(this.interiorView||this.edit||this.active===false||hit?.type!=='room'||!hit.roomFloor||!this.entryWaypointGroup?.visible)return hit;
    const rect=this.renderer.domElement.getBoundingClientRect();if(!rect.width||!rect.height)return hit;this.entryWaypointRay ||= new THREE.Raycaster();let best=null,distance=22;
    for(const ring of this.entryWaypointGroup.children){if(ring.userData.entryWaypointProxy||!ring.visible||ring.userData.roomId!==hit.id||!this.entryRoomVisible(ring.userData.roomId))continue;const screen=ring.position.clone().project(this.camera);if(screen.z< -1||screen.z>1)continue;const pixels=Math.hypot(event.clientX-(rect.left+(screen.x+1)*rect.width/2),event.clientY-(rect.top+(1-screen.y)*rect.height/2));if(pixels>distance)continue;const direction=ring.position.clone().sub(this.camera.position),length=direction.length();this.entryWaypointRay.set(this.camera.position,direction.normalize());if(this.entryWaypointRay.intersectObjects([...this.world.children,...this.outline.children],true).some(row=>row.distance<length-.02&&isRenderedHit(row)))continue;distance=pixels;best={...ring.userData,world:ring.position.clone()};}
    return best||hit;
  }
  activateEntryWaypoint(id) {
    if(this.interiorView||this.edit||this.drawing||this.positionPicking||this.active===false||!this.entryWaypointGroup?.visible)return false;
    const entry=this.entryWaypoints?.find(p=>p.id===id),room=this.layout?.rooms.find(r=>r.id===entry?.roomId),pose=this.savedEntryPose(room);
    if(!pose||pose.id!==entry.persistedId||!this.entryRoomVisible(room.id))return false;
    const world=G.localToWorld(room,pose.position),entered=this.cb.enterInterior?this.cb.enterInterior(room.id,world):this.enterInterior(room.id,{point:world});
    if(entered===false||this.interiorView?.roomId!==room.id)return false;this.applyEntryPose(room,pose);return true;
  }
  applyEntryPose(room,pose) {
    const view=this.interiorView;if(!view||view.roomId!==room.id)return false;view.yaw=pose.heading+(room.rotation||0)*Math.PI/180;view.pitch=pose.pitch;view.eye.y=pose.height;this.camera.fov=pose.fov;this.camera.updateProjectionMatrix();this.applyInteriorLook();return true;
  }
  openPassageWaypoints(room,graph) {
    const points=[],plan=this.sharedWallPlan;if(!plan?.pairs?.length)return points;
    const complete=(r,wall)=>{const a=r.points[wall],b=r.points[(wall+1)%r.points.length],length=Math.hypot(b.x-a.x,b.z-a.z);return r.openings?.some(o=>o.wall===wall&&o.type==='passage'&&Math.abs(o.offset-.5)<1e-6&&Math.abs(o.width-length)<.003);};
    const inset=(r,side,p)=>{const local=G.worldToLocal(r,p),a=r.points[side.wall],b=r.points[(side.wall+1)%r.points.length],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),t=Math.max(0,Math.min(1,((local.x-a.x)*dx+(local.z-a.z)*dz)/(len*len))),signed=r.points.reduce((sum,p,i)=>{const q=r.points[(i+1)%r.points.length];return sum+p.x*q.z-q.x*p.z;},0);return {x:a.x+dx*t-dz/len*Math.sign(signed)*.55,z:a.z+dz*t+dx/len*Math.sign(signed)*.55};};
    for(const pair of plan.pairs){if(pair.trusted!==true)continue;const source=[pair.a,pair.b].find(s=>s.roomId===room.id),targetSide=source&&[pair.a,pair.b].find(s=>s!==source),target=this.layout.rooms.find(r=>r.id===targetSide?.roomId);if(!source||!target||!this.entryRoomVisible(target.id)||!complete(room,source.wall)||!complete(target,targetSide.wall))continue;
      const sourceObstacles=this.interiorObstacles(room),targetObstacles=this.interiorObstacles(target);
      for(const t of [.5,.35,.65]){const anchor={x:source.p0.x+(source.p1.x-source.p0.x)*t,z:source.p0.z+(source.p1.z-source.p0.z)*t},sourcePosition=inset(room,source,anchor),targetPosition=inset(target,targetSide,anchor),point=G.localToWorld(target,targetPosition),from=G.localToWorld(room,sourcePosition);
        if(!this.interiorPointClear(room,sourcePosition,sourceObstacles)||!graph.canReach(sourcePosition)||!this.interiorPointClear(target,targetPosition,targetObstacles))continue;
        if(!this.openPassageCorridorClear(room,target,source.wall,targetSide.wall,from,point,sourceObstacles,targetObstacles,pair.footprint))continue;
        points.push({id:room.id+':portal:'+pair.id,source:'portal',portal:true,roomId:target.id,name:'进入'+target.name,ariaLabel:'通过开放通道进入'+target.name,sourcePosition,targetPosition,point,valid:true,pairId:pair.id});break;
      }
    }
    return points;
  }
  openPassageCorridorClear(source,target,sourceWall,targetWall,from,to,sourceObstacles,targetObstacles,bridge=[]) {
    const clear=(room,p,wall,obstacles)=>{if(!G.inside(p,room.points))return false;for(let i=0;i<room.points.length;i++){if(i===wall)continue;const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz)));if(Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz)<.18)return false;}return !obstacles.some(b=>b.bayFootprint?bayWindowPointBlocked(p,b.bayFootprint,.18):Math.hypot(p.x-Math.max(b.minX,Math.min(b.maxX,p.x)),p.z-Math.max(b.minZ,Math.min(b.maxZ,p.z)))<.18);};
    const steps=Math.max(2,Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/.025));for(let i=0;i<=steps;i++){const p={x:from.x+(to.x-from.x)*i/steps,z:from.z+(to.z-from.z)*i/steps};if(!clear(source,G.worldToLocal(source,p),sourceWall,sourceObstacles)&&!clear(target,G.worldToLocal(target,p),targetWall,targetObstacles)){if(bridge.length<3||!G.inside(p,bridge))return false;for(const [room,obstacles] of [[source,sourceObstacles],[target,targetObstacles]]){const local=G.worldToLocal(room,p);if(obstacles.some(b=>b.bayFootprint?bayWindowPointBlocked(local,b.bayFootprint,.18):Math.hypot(local.x-Math.max(b.minX,Math.min(b.maxX,local.x)),local.z-Math.max(b.minZ,Math.min(b.maxZ,local.z)))<.18))return false;}}}return true;
  }
  completeOpenPassage(waypoint) {
    const view=this.interiorView,room=this.layout?.rooms.find(r=>r.id===view?.roomId);if(!view||!room||this.edit||this.drawing||this.active===false)return false;
    const current=this.openPassageWaypoints(room,view.navigation).find(p=>p.id===waypoint.id);if(!current)return false;const target=this.layout.rooms.find(r=>r.id===current.roomId),from=G.localToWorld(room,current.sourcePosition),heading=Math.atan2(current.point.x-from.x,-(current.point.z-from.z)),pitch=view.pitch,fov=this.camera.fov,height=Math.min(view.eye.y,target.height-.2);
    const entered=this.cb.enterInterior?this.cb.enterInterior(target.id,current.point):this.enterInterior(target.id,{point:current.point});if(entered===false||this.interiorView?.roomId!==target.id)return false;return this.applyEntryPose(target,{heading:heading-(target.rotation||0)*Math.PI/180,pitch,fov,height});
  }
  cancelWaypointNavigation() {
    const view=this.interiorView;if(!view?.route)return false;
    view.route=null;this.renderDirty=true;return true;
  }
  waypointFloorHeight(roomId) {
    const root=this.roomNodes?.get(roomId);if(!root)return .11;
    root.updateWorldMatrix(true,true);let height=-Infinity;
    root.traverse(node=>{
      if(!node.geometry||node.visible===false||node.userData?.roomSurface!==true||node.userData?.wall!==undefined)return;
      node.geometry.computeBoundingBox();const bounds=node.geometry.boundingBox?.clone().applyMatrix4(node.matrixWorld);
      if(bounds&&bounds.max.y-bounds.min.y<=.2&&bounds.max.y>=-.05&&bounds.max.y<=.5)height=Math.max(height,bounds.max.y);
    });
    return Number.isFinite(height)?height:.11;
  }
  clearWaypointMeshes() {
    const group=this.waypointGroup;if(!group)return;
    group.parent?.remove(group);for(const node of group.children){node.geometry?.dispose();node.material?.dispose();}this.waypointGroup=null;
  }
  invalidateWaypoints() {
    if(!this.interiorView)return;this.interiorView.route=null;this.interiorView.navigationDirty=true;
    this.clearWaypointMeshes();this.renderDirty=true;
  }
  rebuildWaypoints() {
    const view=this.interiorView,room=this.layout?.rooms?.find(r=>r.id===view?.roomId);if(!view||!room)return false;
    view.route=null;view.obstacles=this.interiorObstacles(room);this.interiorObstaclesDirty=false;view.navigationDirty=false;
    const graph=createWaypointNavigation({points:room.points,start:G.worldToLocal(room,view.eye),clear:p=>this.interiorPointClear(room,p,view.obstacles)});
    this.navigationRevision=(this.navigationRevision||0)+1;
    const manual=(room.navigation?.points||[]).slice(0,24).map(saved=>{
      const position={...saved.position},heightValid=Number.isFinite(saved.height)&&saved.height>=.4&&saved.height<=(room.height||2.7)-.2;
      const clear=this.interiorPointClear(room,position,view.obstacles),reachable=clear&&graph.canReach(position),valid=heightValid&&reachable;
      return {...saved,id:room.id+':g'+this.navigationRevision+':manual:'+saved.id,persistedId:saved.id,roomId:room.id,position,point:G.localToWorld(room,position),valid,persisted:true,
        ...(!valid?{reason:!heightValid?'保存的视点高度已超出当前房间，请调整':!clear?'保存的位置被墙面或家具阻挡，请调整':'当前视角无法安全到达此导航点'}:{})};
    });
    const automatic=graph.waypoints.filter(w=>!(room.navigation?.exclusions||[]).some(e=>Math.hypot(w.point.x-e.x,w.point.z-e.z)<=(e.radius??.3))&&
      !manual.some(m=>m.valid&&Math.hypot(w.point.x-m.position.x,w.point.z-m.position.z)<.45))
      .map((w,index)=>({id:room.id+':g'+this.navigationRevision+':'+w.id,name:'自动导航点 '+(index+1),source:'auto',roomId:room.id,position:{...w.point},point:G.localToWorld(room,w.point),localId:w.id,valid:true,persisted:false}));
    view.navigation=graph;view.waypoints=[...manual,...automatic,...(this.openPassageWaypoints?.(room,graph)||[])];
    const portals=view.waypoints.filter(p=>p.portal);if(portals.length)this.renderer?.domElement?.setAttribute?.('aria-label','室内视角。点圆环移动；开放通道入口：'+portals.map(p=>p.name).join('、')+(portals.length===1?'；按 Enter 进入相邻空间。':'。'));
    this.clearWaypointMeshes();
    if(this.scene?.add){const group=new THREE.Group(),floorY=this.waypointFloorHeight(room.id)+.015;group.name='indoor-navigation-waypoints';
      for(const waypoint of view.waypoints){if(!waypoint.valid)continue;const ring=new THREE.Mesh(new THREE.RingGeometry(.085,.12,24),new THREE.MeshBasicMaterial({color:waypoint.portal?0x84d5c6:0xe8f6ff,side:THREE.DoubleSide,depthWrite:false}));ring.rotation.x=-Math.PI/2;ring.position.set(waypoint.point.x,floorY,waypoint.point.z);ring.userData={type:'waypoint',id:waypoint.id,roomId:room.id,name:waypoint.name,ariaLabel:waypoint.ariaLabel||waypoint.name,portal:waypoint.portal===true};group.add(ring);const proxy=new THREE.Mesh(new THREE.CircleGeometry(.12,24),new THREE.MeshBasicMaterial({visible:false,side:THREE.DoubleSide}));proxy.rotation.copy(ring.rotation);proxy.position.copy(ring.position);proxy.userData={...ring.userData,waypointProxy:true};group.add(proxy);}this.scene.add(group);this.waypointGroup=group;
    }
    this.renderDirty=true;return true;
  }
  getNavigationSnapshot() {
    const view=this.interiorView;
    const waypoints=view?.navigationDirty?EMPTY_WAYPOINTS:(view?.waypoints||EMPTY_WAYPOINTS);
    return {mode:view?'interior':'observe',currentRoomId:view?.roomId||this.focusedRoomId||null,
      eye:{x:this.camera.position.x,y:this.camera.position.y,z:this.camera.position.z},heading:view?.yaw??Math.atan2(this.controls.target.x-this.camera.position.x,this.camera.position.z-this.controls.target.z),
      revision:this.navigationRevision||0,navigating:Boolean(view?.route),status:!view?'observe':view.navigationDirty?'updating':waypoints.some(w=>w.valid!==false)?'ready':'no-reachable-waypoints',waypoints,points:waypoints};
  }
  captureNavigationPoint(roomId=this.interiorView?.roomId) {
    const view=this.interiorView,room=this.layout?.rooms?.find(r=>r.id===roomId);
    const fail=message=>{throw Error(message);};
    if(!view||!room||room.id!==view.roomId||this.edit||this.active===false)fail('请先进入要保存导航点的房间室内视角');
    if(view.route)fail('请先停止移动，再保存当前视角');
    const position=G.worldToLocal(room,view.eye),obstacles=this.interiorObstacles(room);
    if(!this.interiorPointClear(room,position,obstacles))fail('当前位置被墙面或家具阻挡，请移动到可通行区域');
    if(!Number.isFinite(view.eye.y)||view.eye.y<.4||view.eye.y>(room.height||2.7)-.2)fail('当前视点高度不适合此房间，请调整视角');
    if(![view.yaw,view.pitch,this.camera.fov].every(Number.isFinite))fail('当前视角尚未就绪');
    const heading=view.yaw-(room.rotation||0)*Math.PI/180;
    return {position:{x:position.x,z:position.z},heading:Math.atan2(Math.sin(heading),Math.cos(heading)),pitch:Math.max(-1.2,Math.min(1.2,view.pitch)),fov:Math.max(45,Math.min(90,this.camera.fov)),height:view.eye.y,source:'manual'};
  }
  navigateToWaypoint(id) {
    const view=this.interiorView;if(view)view.route=null;if(!view||this.edit||this.active===false)return false;
    if(view.navigationDirty||this.interiorObstaclesDirty)this.rebuildWaypoints();
    const waypoint=view.waypoints?.find(w=>w.id===id),room=this.layout.rooms.find(r=>r.id===view.roomId);if(!waypoint||waypoint.valid===false||!room||waypoint.portal&&this.entryRoomVisible?.(waypoint.roomId)===false)return false;
    const path=waypoint.portal?view.navigation.pathToPoint(G.worldToLocal(room,view.eye),waypoint.sourcePosition):waypoint.persisted?view.navigation.pathToPoint(G.worldToLocal(room,view.eye),waypoint.position):view.navigation.pathTo(G.worldToLocal(room,view.eye),waypoint.localId);if(!path?.length)return false;
    view.route={points:path.map(p=>G.localToWorld(room,p)),index:0,...(waypoint.portal?{portalArrival:waypoint}:{}),...(waypoint.persisted?{arrival:{heading:waypoint.heading,pitch:waypoint.pitch,fov:waypoint.fov,height:waypoint.height}}:{})};view.movementBlocked=false;this.tween=null;this.renderDirty=true;return true;
  }
  tickWaypointNavigation(delta) {
    const view=this.interiorView,route=view?.route;if(!route)return false;
    if(this.interiorObstaclesDirty||view.navigationDirty){view.route=null;return false;}
    const room=this.layout?.rooms?.find(r=>r.id===view.roomId);if(!room){view.route=null;return false;}
    let budget=Math.max(0,Math.min(.1,Number.isFinite(delta)?delta:0))*1.2,moved=false;
    while(budget>1e-6&&route.index<route.points.length){const target=route.points[route.index],dx=target.x-view.eye.x,dz=target.z-view.eye.z,distance=Math.hypot(dx,dz);
      if(distance<1e-5){route.index++;continue;}const step=Math.min(.05,budget,distance),next={x:view.eye.x+dx/distance*step,z:view.eye.z+dz/distance*step};
      if(!this.interiorPointClear(room,G.worldToLocal(room,next),view.obstacles)){view.route=null;view.movementBlocked=true;this.renderDirty=true;return false;}
      view.eye.x=next.x;view.eye.z=next.z;budget-=step;moved=true;
    }
    if(route.index>=route.points.length){
      view.route=null;
      if(route.portalArrival)return this.completeOpenPassage?.(route.portalArrival)===true;
      if(route.arrival){view.yaw=route.arrival.heading+(room.rotation||0)*Math.PI/180;view.pitch=route.arrival.pitch;view.eye.y=route.arrival.height;this.camera.fov=route.arrival.fov;this.camera.updateProjectionMatrix();moved=true;}
    }
    if(moved)this.applyInteriorLook();return moved;
  }
  bayWindowConflicts(roomId,opening,openingIndex) {
    const room=this.layout?.rooms.find(r=>r.id===roomId);if(!room||!opening?.bay)return [];
    const spec=bayWindowMetrics(room,opening),roomNode=this.roomNodes?.get(roomId),result=[];roomNode?.updateWorldMatrix(true,true);
    for(const node of this.furnitureNodes?.values?.()||[]){
      if(node.userData?.roomId!==roomId||node.visible===false||!node.userData?.overheadStructure&&/rug|wallpanel|wall_panel|wall_art/.test(node.userData?.key||''))continue;
      const transform=roomNode&&node.parent?roomNode.matrixWorld.clone().invert().multiply(node.parent.matrixWorld):null;
      for(const part of objectPartFootprints(node)){
        const box=new THREE.Box3(new THREE.Vector3(part.x-part.width/2,part.bottom,part.z-part.depth/2),new THREE.Vector3(part.x+part.width/2,part.top,part.z+part.depth/2));if(transform)box.applyMatrix4(transform);
        if(Math.min(box.max.y,BAY_WINDOW_BASE+spec.sill)-Math.max(box.min.y,BAY_WINDOW_BASE)<=1e-7||!bayWindowOverlapsBox(spec.footprint,box))continue;
        result.push({key:node.userData.key||node.userData.id,label:node.userData.label||node.userData.key||'家具'});break;
      }
    }
    const bay={x:spec.center.x+spec.normal.x*spec.depth/2,z:spec.center.z+spec.normal.z*spec.depth/2,width:spec.width,depth:spec.depth,rotation:-spec.angle*180/Math.PI,bottom:BAY_WINDOW_BASE,top:BAY_WINDOW_BASE+spec.sill};
    const index=Number.isInteger(openingIndex)?openingIndex:room.openings.indexOf(opening),passageFootprints=room.openings.filter((other,i)=>other.bay&&i!==index).map(other=>bayWindowMetrics(room,other).footprint);passageFootprints.push(spec.footprint);
    const openings=(room.openings||[]).filter(o=>['door','passage','sliding'].includes(o.type));
    if(doorClearances(room).some((door,index)=>{
      if(!footprintsOverlap(bay,door))return false;
      const opening=openings[index];return opening.type!=='passage'||bayWindowPassageClearWidth(passageFootprints,door,opening.width)<Math.min(.8,opening.width)-1e-7;
    }))result.push({key:'door-clearance',label:'门口通道'});
    return result;
  }
  interiorObstacles(room) {
    const result=[],roomNode=this.roomNodes?.get(room.id);roomNode?.updateWorldMatrix(true,true);
    for(const node of this.furnitureNodes?.values?.()||[]){
      if(node.userData?.roomId!==room.id||node.visible===false||!node.userData?.overheadStructure&&/rug|wallpanel|wall_panel|wall_art/.test(node.userData?.key||''))continue;
      const transform=roomNode&&node.parent?roomNode.matrixWorld.clone().invert().multiply(node.parent.matrixWorld):null;
      for(const part of objectPartFootprints(node)){
        if(part.top<=.18||part.bottom>=1.8)continue;
        const box=new THREE.Box3(new THREE.Vector3(part.x-part.width/2,part.bottom,part.z-part.depth/2),new THREE.Vector3(part.x+part.width/2,part.top,part.z+part.depth/2));
        if(transform)box.applyMatrix4(transform);
        result.push({minX:box.min.x,maxX:box.max.x,minZ:box.min.z,maxZ:box.max.z});
      }
    }
    for(const opening of room.openings||[]){if(!opening.bay)continue;const points=G.openingBayFootprint(room,opening);result.push({bayFootprint:points,minX:Math.min(...points.map(p=>p.x)),maxX:Math.max(...points.map(p=>p.x)),minZ:Math.min(...points.map(p=>p.z)),maxZ:Math.max(...points.map(p=>p.z))});}
    return result;
  }
  interiorPointClear(room,p,obstacles=[]) {
    if(!G.inside(p,room.points))return false;
    const radius=.18;
    for(let i=0;i<room.points.length;i++){
      const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,l=dx*dx+dz*dz;
      const t=l?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/l)):0;
      const distance=Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz),length=Math.sqrt(l),along=t*length;
      if(distance<radius)return false;
      const face=(room.openings||[]).find(o=>o.wall===i&&o.faceFinish?.style==='concealed')?.faceFinish;
      if(face&&along>=(face.span?.start??0)&&along<=(face.span?.end??length)){
        const inDoor=(room.openings||[]).some(o=>o.wall===i&&['door','sliding','passage'].includes(o.type)&&Math.abs(along-o.offset*length)<=o.width/2);
        if(!inDoor&&distance<radius+.07+(face.offset??0))return false;
      }
    }
    return !obstacles.some(b=>b.bayFootprint?bayWindowPointBlocked(p,b.bayFootprint,radius):Math.hypot(p.x-Math.max(b.minX,Math.min(b.maxX,p.x)),p.z-Math.max(b.minZ,Math.min(b.maxZ,p.z)))<radius);
  }
  moveInterior({right=0,forward=0}={}) {
    const view=this.interiorView,room=this.layout?.rooms?.find(r=>r.id===view?.roomId);
    if(view)view.route=null;
    if(!view||!room||![right,forward].every(Number.isFinite))return false;
    if(this.interiorObstaclesDirty){view.obstacles=this.interiorObstacles(room);this.interiorObstaclesDirty=false;}
    if(!this.interiorPointClear(room,G.worldToLocal(room,view.eye),view.obstacles)){if(view.movementBlocked!==true)this.renderDirty=true;view.movementBlocked=true;return false;}
    const length=Math.hypot(right,forward);if(!length)return false;
    const scale=Math.min(1,.25/length),dx=(Math.cos(view.yaw)*right+Math.sin(view.yaw)*forward)*scale,dz=(Math.sin(view.yaw)*right-Math.cos(view.yaw)*forward)*scale;
    const steps=Math.ceil(Math.hypot(dx,dz)/.05),start=view.eye.clone();let blocked=false;
    const clear=(x,z)=>this.interiorPointClear(room,G.worldToLocal(room,{x,z}),view.obstacles);
    for(let i=0;i<steps;i++){
      let x=view.eye.x+dx/steps,z=view.eye.z+dz/steps;
      if(clear(x,z)){view.eye.x=x;view.eye.z=z;continue;}
      blocked=true;
      if(clear(x,view.eye.z))view.eye.x=x;
      if(clear(view.eye.x,z))view.eye.z=z;
    }
    if(view.movementBlocked!==blocked)this.renderDirty=true;view.movementBlocked=blocked;if(start.equals(view.eye))return false;
    this.applyInteriorLook();return true;
  }
  interiorKey(event) {
    const canvas=this.renderer?.domElement,doc=canvas?.ownerDocument||globalThis.document;
    if(doc?.activeElement!==canvas||doc?.querySelector?.('dialog[open],[aria-modal="true"]')||event.altKey||event.ctrlKey||event.metaKey)return false;
    if(event.key==='Escape'&&this.positionPicking){this.setPositionPicking(false);event.preventDefault?.();return true;}
    if(event.key==='Enter'&&!event.repeat&&!this.edit&&!this.drawing&&this.active!==false){
      if(!this.interiorView){const entries=(this.entryWaypoints||[]).filter(p=>this.entryRoomVisible(p.roomId)),selected=this.focusedRoomId||this.selected?.id,entry=selected?entries.find(p=>p.roomId===selected):(entries.length===1?entries[0]:null);if(entry&&this.activateEntryWaypoint?.(entry.id)){event.preventDefault?.();return true;}}
      else {const portals=(this.interiorView.waypoints||[]).filter(p=>p.portal&&p.valid!==false);if(portals.length===1&&this.navigateToWaypoint(portals[0].id)){event.preventDefault?.();return true;}}
    }
    if(!this.interiorView)return false;
    const direction={w:[0,1],ArrowUp:[0,1],s:[0,-1],ArrowDown:[0,-1],a:[-1,0],ArrowLeft:[-1,0],d:[1,0],ArrowRight:[1,0]}[event.key?.length===1?event.key.toLowerCase():event.key];
    if(!direction)return false;this.interiorView.route=null;event.preventDefault?.();const now=performance.now();
    if(event.repeat&&now-(this.interiorKeyAt??-Infinity)<40)return true;
    this.interiorKeyAt=now;
    const step=event.repeat ? .06 : .18;
    this.moveInterior({right:direction[0]*step,forward:direction[1]*step});return true;
  }
  // Movement is bounded by the current room polygon and rendered furniture geometry.
  enterInterior(roomId,{point}={}) {
    this.cancelInteriorEntry();
    const room=this.layout?.rooms?.find(room=>room.id===roomId);
    if(!room||this.edit||this.drawing||this.active===false||!this.camera?.position||!this.controls?.target)return false;
    const entryPose=point?null:this.savedEntryPose?.(room);
    let local=point?G.worldToLocal(room,point):entryPose?{...entryPose.position}:G.interior(room.points);
    const obstacles=this.interiorObstacles(room);
    if(![local?.x,local?.z].every(Number.isFinite))return false;
    if(!this.interiorPointClear(room,local,obstacles)){
      if(point)return false;
      const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z),candidates=[];
      for(let x=0;x<11;x++)for(let z=0;z<11;z++)candidates.push({x:Math.min(...xs)+(Math.max(...xs)-Math.min(...xs))*(x+.5)/11,z:Math.min(...zs)+(Math.max(...zs)-Math.min(...zs))*(z+.5)/11});
      candidates.sort((a,b)=>Math.hypot(a.x-local.x,a.z-local.z)-Math.hypot(b.x-local.x,b.z-local.z));
      local=candidates.find(p=>this.interiorPointClear(room,p,obstacles));if(!local)return false;
    }
    if(this.interiorView)this.exitInterior();
    const controls=this.controls,savedControls={};
    for(const key of ['enabled','enableRotate','enablePan','enableZoom','enableDamping','minDistance','maxDistance','minPolarAngle','maxPolarAngle'])savedControls[key]=controls[key];
    const saved={controls:savedControls,camera:this.camera.position.clone(),target:controls.target.clone(),fov:this.camera.fov,near:this.camera.near,
      top:this.top,presentation:this.presentation,cutaway:this.cutaway,focusedRoomId:this.focusedRoomId,viewFraming:this.viewFraming,
      aria:this.renderer?.domElement?.getAttribute?.('aria-label')};
    // Flush residual Orbit damping before installing the fixed eye and target.
    controls.enableDamping=false;controls.update?.();
    const world=G.localToWorld(room,local),eye=new THREE.Vector3(world.x,entryPose?.height??Math.min(1.6,Math.max(.4,(room.height||2.7)-.2)),world.z);
    const heading=saved.target.clone().sub(saved.camera);heading.y=0;if(heading.lengthSq()<1e-8)heading.set(0,0,-1);heading.normalize();
    this.tween=null;this.positionPicking=false;this.pointer=null;this.drag=null;this.interacting=false;
    this.interiorView={roomId,eye,yaw:entryPose?entryPose.heading+(room.rotation||0)*Math.PI/180:Math.atan2(heading.x,-heading.z),pitch:entryPose?.pitch??0,saved,obstacles,gesture:null,touchPoints:new Map(),pinch:null};
    this.syncEntryWaypointVisibility?.();
    this.focusedRoomId=roomId;this.viewFraming='interior';this.top=false;this.cutaway=false;
    controls.enabled=false;controls.enableRotate=false;controls.enablePan=false;controls.enableZoom=false;
    controls.minDistance=.01;controls.maxDistance=Infinity;controls.minPolarAngle=.01;controls.maxPolarAngle=Math.PI-.01;
    this.camera.fov=entryPose?.fov??72;this.camera.near=.04;this.camera.updateProjectionMatrix();
    this.renderer?.domElement?.setAttribute?.('aria-label','室内视角。单指环顾，双指移动和缩放；移动限于当前房间。');
    this.rebuildWaypoints();this.applyInteriorLook();this.updateCutaway?.(10);this.shadowDirty=true;return true;
  }
  cancelInteriorEntry({suppress=false}={}) {
    if(this.interiorView)this.interiorView.route=null;
    if(!this.pendingInteriorEntry)return;
    clearTimeout(this.pendingInteriorEntry.timer);this.pendingInteriorEntry=null;
    if(suppress)this.interiorTapSuppressedUntil=performance.now()+450;
  }
  setInteriorFov(fov) {
    if(!this.interiorView||!Number.isFinite(fov))return false;
    this.camera.fov=Math.max(45,Math.min(90,fov));this.camera.updateProjectionMatrix();this.renderDirty=true;return true;
  }
  interiorWheel(event) {
    if(!this.interiorView||!Number.isFinite(event.deltaY)||!event.deltaY)return false;
    this.interiorView.route=null;event.preventDefault?.();return this.setInteriorFov(this.camera.fov*Math.exp(Math.max(-100,Math.min(100,event.deltaY))*.002));
  }
  leaveInteriorRoom() {
    const roomId=this.interiorView?.roomId;if(!roomId)return false;
    if(this.cb.leaveInterior)return this.cb.leaveInterior(roomId);
    this.exitInterior({restore:false});return this.focusRoom(roomId,{select:false});
  }
  updateInteriorContentVisibility() {
    if(!this.roomContentRoots?.size)return false;
    const camera=this.camera,p=camera?.position,q=camera?.quaternion,pose=[this.roomContentRoots,this.interiorRoomGraph,this.interiorView?.roomId,Boolean(this.edit),p?.x,p?.y,p?.z,q?.x,q?.y,q?.z,q?.w,camera?.fov,camera?.aspect,camera?.near,camera?.far,camera?.zoom];
    if(this.interiorVisibilityPose?.every((value,i)=>value===pose[i]))return false;
    this.interiorVisibilityPose=pose;
    let visible=null;
    if(this.interiorView&&!this.edit&&this.interiorRoomGraph){
      // Expand the optical FOV slightly so doorway edges do not pop during a drag.
      const optical=this.interiorVisibilityCamera ||= new THREE.PerspectiveCamera();
      optical.copy(this.camera,false);optical.fov=Math.min(120,this.camera.fov+12);optical.updateProjectionMatrix();optical.updateMatrixWorld(true);
      const matrix=this.interiorVisibilityMatrix ||= new THREE.Matrix4(),frustum=this.interiorVisibilityFrustum ||= new THREE.Frustum(),box=this.interiorVisibilityBox ||= new THREE.Box3();
      matrix.multiplyMatrices(optical.projectionMatrix,optical.matrixWorldInverse);frustum.setFromProjectionMatrix(matrix);
      visible=visibleInteriorRoomIds(this.interiorRoomGraph,{roomId:this.interiorView.roomId,intersectsPortal:bounds=>{box.min.set(bounds.min.x,bounds.min.y,bounds.min.z);box.max.set(bounds.max.x,bounds.max.y,bounds.max.z);return frustum.intersectsBox(box);}});
    }
    let changed=false;
    for(const [id,roots]of this.roomContentRoots)for(const root of roots){const next=!visible||visible.has(id);if(root.visible!==next){root.visible=next;changed=true;}}
    if(changed){this.roomLighting?.invalidateVisibility?.();this.renderDirty=true;this.shadowDirty=true;}return changed;
  }
  applyInteriorLook() {
    const view=this.interiorView;if(!view)return false;
    const c=Math.cos(view.pitch),direction=new THREE.Vector3(Math.sin(view.yaw)*c,Math.sin(view.pitch),-Math.cos(view.yaw)*c);
    this.camera.position.copy(view.eye);this.controls.target.copy(view.eye).add(direction);this.camera.lookAt(this.controls.target);
    this.renderDirty=true;this.cameraMotionUntil=performance.now()+120;return true;
  }
  exitInterior({restore=true}={}) {
    const view=this.interiorView;if(!view)return false;this.clearWaypointMeshes();const saved=view.saved;this.interiorView=null;
    this.tween=null;this.pointer=null;this.drag=null;this.interacting=false;Object.assign(this.controls,saved.controls);
    this.top=saved.top;this.presentation=saved.presentation;this.cutaway=saved.cutaway;this.focusedRoomId=saved.focusedRoomId;this.viewFraming=saved.viewFraming;
    this.camera.fov=saved.fov;this.camera.near=saved.near;
    if(restore){this.camera.position.copy(saved.camera);this.controls.target.copy(saved.target);this.camera.lookAt(this.controls.target);}
    this.camera.updateProjectionMatrix();if(saved.aria)this.renderer?.domElement?.setAttribute?.('aria-label',saved.aria);
    this.updateInteriorContentVisibility();
    this.rebuildEntryWaypoints?.();this.updateCutaway?.(10);this.renderDirty=true;this.shadowDirty=true;return true;
  }
  focusPosition(point, {roomId} = {}) {
    this.cancelInteriorEntry();
    if(this.interiorView)this.exitInterior();
    const floor=this.positionFloor(point,roomId);
    if(!floor||(this.edit&&!this.editNavigation)||this.drawing||!this.camera?.position||!this.controls?.target)return false;
    if(this.editNavigation&&this.top)this.setTop(false);
    const target=new THREE.Vector3(floor.point.x,0,floor.point.z);
    const offset=this.camera.position.clone().sub(this.controls.target);
    if(!offset.toArray().every(Number.isFinite)||offset.lengthSq()<1e-8)return false;
    const ceiling=Math.max(2.7,...this.layout.rooms.map(room=>Number.isFinite(room.height)?room.height:2.7))+.4;
    const distance=Math.max(4.5,ceiling+.3,this.controls.minDistance||0);
    const horizontal=Math.hypot(offset.x,offset.z);
    const polar=this.top?.001:Math.min(Math.acos(Math.min(.999,ceiling/distance)),Math.max(.05,Math.acos(Math.max(-1,Math.min(1,offset.y/offset.length())))));
    const backward=new THREE.Vector3(horizontal>1e-8?offset.x/horizontal*Math.sin(polar):0,Math.cos(polar),horizontal>1e-8?offset.z/horizontal*Math.sin(polar):Math.sin(polar));
    this.focusedRoomId=floor.roomId;this.viewFraming='position';
    this.tween={start:performance.now(),fromTarget:this.controls.target.clone(),toTarget:target,
      fromCamera:this.camera.position.clone(),toCamera:target.clone().addScaledVector(backward,distance)};
    this.controls.maxDistance=Math.max(110,distance*2);
    this.camera.far=Math.max(220,distance*4);this.camera.updateProjectionMatrix();
    this.updateCameraAtmosphere();
    return true;
  }
  focusDevice(id, { screenPoint,furniture=false } = {}) {
    this.cancelInteriorEntry();
    if(this.interiorView)this.exitInterior();
    const furnitureNode=furniture?this.furnitureNodes?.get(id):null;
    const placement = furnitureNode?{roomId:furnitureNode.userData.roomId,x:furnitureNode.position.x,y:furnitureNode.position.y,z:furnitureNode.position.z}:this.layout?.devices.find(d => d.entityId === id),
      room = placement && this.layout.rooms.find(r => r.id === placement.roomId),
      width = this.host.clientWidth, height = this.host.clientHeight;
    if (!room || !Number.isFinite(placement.x) || !Number.isFinite(placement.z) ||
        !(width > 0 && height > 0)) return false;
    const world = G.localToWorld(room, placement),
      anchor = new THREE.Vector3(world.x, placement.y ?? 0, world.z);
    if (!anchor.toArray().every(Number.isFinite)) return false;
    const node = furnitureNode||this.deviceNodes?.get(id);
    if (node) {
      node.updateWorldMatrix(true, false);
      node.getWorldPosition(anchor);
    }
    const machineScreen=!this.edit&&node?.userData?.applianceModelScreen;
    const screen=!this.edit&&node?.userData?.televisionDisplay?.mesh||machineScreen;
    const offset = this.camera.position.clone().sub(this.controls.target);
    if(screen){
      node.updateWorldMatrix(true,true);screen.getWorldPosition(anchor);
      // A TV has a single real front. Locate it from that front, even after top/back views.
      const normal=new THREE.Vector3(0,0,1).transformDirection(screen.matrixWorld);
      const ceiling=Math.max(3,...this.layout.rooms.map(r=>(r.height||2.7)+.3));
      offset.copy(normal).multiplyScalar(machineScreen?(furniture?1.1:node.userData.physicalDisplay==='washer'?1.3:1.8):5);offset.y=machineScreen?.16:Math.max(2.5,ceiling-anchor.y+.4);
      if(machineScreen)this.controls.minDistance=Math.min(this.controls.minDistance||3,.8);
      this.top=false;this.controls.minPolarAngle=.05;this.controls.maxPolarAngle=Math.PI*.43;
      this.controls.enableRotate=true;
      if(this.controls.mouseButtons)this.controls.mouseButtons.LEFT=THREE.MOUSE.ROTATE;
      if(this.controls.touches)this.controls.touches.ONE=THREE.TOUCH.ROTATE;
    }
    const currentDistance = offset.length();
    if (!(currentDistance > 0)) return false;
    const point = screenPoint && Number.isFinite(screenPoint.x) && Number.isFinite(screenPoint.y)
      ? screenPoint : { x: width / 2, y: height / 2 };
    let distance=machineScreen?Math.max(.8,currentDistance):Math.max(this.controls.minDistance||3,Math.min(8,Math.max(5,currentDistance)));
    if(screen){
      const scale=screen.getWorldScale(new THREE.Vector3()),tan=Math.tan(THREE.MathUtils.degToRad(this.camera.fov)/2)/this.camera.zoom;
      const availableX=Math.max(.1,Math.min(point.x,width-point.x)*2/width),availableY=Math.max(.1,Math.min(point.y,height-point.y)*2/height);
      const fit=Math.max(screen.geometry.parameters.width*Math.abs(scale.x)/(2*tan*this.camera.aspect*availableX*.8),screen.geometry.parameters.height*Math.abs(scale.y)/(2*tan*availableY*.8));
      distance=Math.max(distance,fit);
    }
    // Screen-aware fitting leaves the whole panel visible on narrow displays.
    const backward = offset.normalize(),
      right = new THREE.Vector3().crossVectors(this.camera.up, backward).normalize(),
      up = new THREE.Vector3().crossVectors(backward, right).normalize(),
      halfHeight = distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) / this.camera.zoom,
      target = anchor.clone()
        .addScaledVector(right, -(point.x * 2 / width - 1) * halfHeight * this.camera.aspect)
        .addScaledVector(up, -(1 - point.y * 2 / height) * halfHeight);
    this.focusedRoomId=room.id;this.focusedDeviceId=id;this.viewFraming="device";
    this.tween = {
      start: performance.now(),
      fromTarget: this.controls.target.clone(), toTarget: target,
      fromCamera: this.camera.position.clone(),
      toCamera: target.clone().addScaledVector(backward, distance),
    };
    return true;
  }
  roomFrame(room) {
    if(!Array.isArray(room?.points)||!room.points.length||!Number.isFinite(this.camera.aspect)||this.camera.aspect<=0)return null;
    const height=Number.isFinite(room.height)&&room.height>0?room.height:2.7;
    const points=room.points.map(point=>G.localToWorld(room,point));
    if(points.some(point=>![point.x,point.z].every(Number.isFinite)))return null;
    const corners=points.flatMap(point=>[{...point,y:0},{...point,y:height}]);
    return frameCamera(corners,this.camera.aspect,this.camera.fov,this.top,this.presentation,!!room.decor?.reconstruction);
  }
  focusRoom(id, { select = true, immediate = false } = {}) {
    this.cancelInteriorEntry();
    if(this.interiorView)this.exitInterior();
    const room=this.layout?.rooms.find(room=>room.id===id),frame=this.roomFrame(room);
    if(!frame)return false;
    this.focusedRoomId=id;this.viewFraming='room';this.roomFocusAt=performance.now();
    this.framedViewportWidth=this.viewportWidth;this.framedViewportHeight=this.viewportHeight;
    this.transitionFrame(frame,{immediate});
    this.updateCameraAtmosphere();
    if(select)this.cb.select({type:'room',id});
    return true;
  }
  transitionFrame(frame,{immediate=false}={}) {
    this.framedViewportWidth=this.viewportWidth;this.framedViewportHeight=this.viewportHeight;
    if(immediate||this.reduced){this.applyFrame(frame);return;}
    const target=new THREE.Vector3(frame.target.x,frame.target.y,frame.target.z),camera=new THREE.Vector3(frame.position.x,frame.position.y,frame.position.z);
    // Selection and the settled panel measurement can request the same frame.
    // Keep one transition rather than restarting its clock on every callback.
    if(this.tween?.toTarget.distanceToSquared(target)<1e-10&&this.tween?.toCamera.distanceToSquared(camera)<1e-10)return;
    this.tween={start:performance.now(),fromTarget:this.controls.target.clone(),toTarget:target,fromCamera:this.camera.position.clone(),toCamera:camera};
    this.controls.maxDistance=Math.max(110,frame.distance*2);this.camera.far=Math.max(220,frame.distance*4);this.camera.updateProjectionMatrix();
    this.renderDirty=true;
  }
  deviceVisible(entity, presentation) {
    return this.edit || !this.presentation || (!presentation?.markerOnly && Boolean(presentation?.physicalKind));
  }
  invalidateFurnitureLighting(){this.furnitureLightingCache=null;}
  syncFurnitureLightBindings(){
    const ready=this.catalog?.sourceReady!==false&&this.catalog?.stateObservation?.status!=='stale';let changed=false;
    let cache=this.furnitureLightingCache;
    if(!cache||cache.layout!==this.layout||cache.revision!==this.layout?.revision||cache.nodes!==this.furnitureNodes||cache.size!==this.furnitureNodes?.size||cache.roomRefs.length!==(this.layout?.rooms||[]).length||cache.roomRefs.some((room,index)=>room!==this.layout.rooms[index])){
      cache=this.furnitureLightingCache={layout:this.layout,revision:this.layout?.revision,nodes:this.furnitureNodes,size:this.furnitureNodes?.size,roomRefs:[...(this.layout?.rooms||[])],emptyItems:[],itemIndexes:new Map(),rooms:new Map((this.layout?.rooms||[]).map(room=>[room.id,room])),entries:new WeakMap()};
    }
    for(const room of cache.rooms.values()){
      const items=room?.decor?.items||cache.emptyItems,index=cache.itemIndexes.get(room);
      if(!index||index.items!==items||index.refs.length!==items.length||index.refs.some((entry,i)=>entry.item!==items[i]||entry.id!==items[i]?.id))
        cache.itemIndexes.set(room,{items,refs:items.map(item=>({item,id:item.id})),byId:new Map(items.map(item=>[item.id,item]))});
    }
    for(const node of this.furnitureNodes?.values?.()||[]){
      const room=cache.rooms.get(node.userData.roomId),item=cache.itemIndexes.get(room)?.byId.get(node.userData.key);
      let entry=cache.entries.get(node);
      if(!entry){entry={};cache.entries.set(node,entry);}
      const structureChanged=entry.structure?.some(part=>{
        if(part.node.material!==part.material)return true;
        if(Array.isArray(part.material)&&(part.material.length!==part.materials.length||part.materials.some((material,i)=>material!==part.material[i])))return true;
        if(part.node.userData?.decorativeLightId!==part.decorativeLightId)return true;
        if(part.lightMetadata.some(meta=>
          meta.material.name!==meta.name||meta.material.userData?.furnitureLightRole!==meta.role||
          meta.material.userData?.furnitureLightFill!==meta.fill||meta.material.userData?.decorativeLightId!==meta.id||
          meta.material.userData?.edgeSlot!==meta.edge||meta.material.userData?.mediaWallLightRole!==meta.media))return true;
        return part.node.children.length!==part.children.length||part.children.some((child,i)=>child!==part.node.children[i]);
      });
      const ids=[node.userData.lightEntityId,...(item?.decorativeLights||[]).map(light=>light.lightEntityId)];
      const signature=JSON.stringify([ready,this.catalog?.sourceRevision,item?.builtInLightsEnabled,item?.decorativeLights,node.userData.furnitureLightKind,node.userData.mediaWall,node.children?.length,ids.map(id=>{
        const entity=this.catalogEntities?.get(id),a=entity?.attributes;
        return [id,entity?.state,entity?.available,entity?.stateObservation?.status,entity?G.displayRole(entity):null,a?.brightness,a?.rgb_color,a?.color_temp_kelvin,a?.color_temp];
      })]);
      if(entry.signature===signature&&!structureChanged)continue;
      const enabled=item?.builtInLightsEnabled!==false,entity=enabled?this.catalogEntities?.get(node.userData.lightEntityId):undefined;
      if(node.userData.furnitureLightKind==='wardrobe')changed=syncBoundFurnitureLight(node,entity,{sourceReady:ready})||changed;
      else if(node.userData.lightEntityId)changed=(node.userData.mediaWall?syncMediaWallLight:syncDisplayCabinetLight)(node,ready?entity:undefined,{allowMappedSwitch:true})||changed;
      changed=syncDecorativeFurnitureLights(node,item,this.catalogEntities,{sourceReady:ready})||changed;
      entry.signature=signature;
      if(!entry.structure||structureChanged){
        entry.structure=[];node.traverse(part=>{
          const materials=Array.isArray(part.material)?part.material:part.material?[part.material]:[];
          entry.structure.push({node:part,material:part.material,
            materials:Array.isArray(part.material)?[...part.material]:null,
            decorativeLightId:part.userData?.decorativeLightId,children:[...part.children],
            lightMetadata:materials.map(material=>({material,name:material.name,
              role:material.userData?.furnitureLightRole,fill:material.userData?.furnitureLightFill,
              id:material.userData?.decorativeLightId,edge:material.userData?.edgeSlot,media:material.userData?.mediaWallLightRole}))});
        });
      }
    }
    if(changed)this.renderDirty=true;return changed;
  }
  refreshObservations(catalog,{invalidate=true,syncAppliances=true}={}) {
    const previousLightSourceReady=this.catalog?.sourceReady!==false&&this.catalog?.stateObservation?.status!=='stale';
    // The caller may explicitly project unchanged metadata without waking the
    // GPU. Authoritative visual updates keep the default immediate wakeup.
    if(invalidate)this.renderDirty=true;
    this.catalog=catalog;
    this.catalogEntities=new Map(catalog.devices.map(entity=>[entity.entity_id,entity]));
    for(const placement of this.layout?.devices||[]){const airer=this.deviceNodes.get(placement.entityId)?.userData?.airerDisplay;if(airer){airer.entity=catalog.devices.find(d=>d.entity_id===placement.entityId)||{entity_id:placement.entityId,state:'unavailable'};airer.lightEntity=resolveAirerLight(placement,catalog);}}
    const lightSourceReady=catalog.sourceReady!==false&&catalog.stateObservation?.status!=='stale';
    for(const [id,node]of this.deviceNodes||[]){const lamp=node.userData?.lampDisplay;if(!lamp)continue;lamp.entity=lightSourceReady&&this.catalogEntities.get(id)||{entity_id:id,state:'unavailable',available:false,stateObservation:{status:'stale'}};tickDeviceVisual(node,0,{now:Date.now(),reduced:this.reduced,active:node.visible!==false});}
    for(const [id,node]of this.deviceNodes||[]){const power=node.userData?.powerDisplay;if(!power)continue;power.entity=lightSourceReady&&this.catalogEntities.get(id)||{entity_id:id,state:'unavailable',available:false,stateObservation:{status:'stale'}};if(tickDeviceVisual(node,0,{now:Date.now(),reduced:this.reduced,active:node.visible!==false}))this.renderDirty=true;const on=power.on===true;if(node.userData.on!==on){node.userData.on=on;const locator=node.userData.groundLocator;if(locator?.material){locator.material.color.set(on?node.userData.color:0x607180);locator.material.opacity=on?.7:.35;}this.renderDirty=true;}}
    for(const [id,node]of this.deviceNodes||[])if(typedAppliance(node))syncTypedApplianceState(node,this.catalogEntities.get(id),lightSourceReady,{reduced:this.reduced});
    for(const entity of catalog.devices){
      const cover=this.deviceNodes.get(entity.entity_id)?.userData?.coverDisplay;
      if(cover)cover.entity=entity;
      const lamp=this.deviceNodes.get(entity.entity_id)?.userData?.lampDisplay;
      if(lamp&&lightSourceReady)lamp.entity=entity;
      const television=this.deviceNodes.get(entity.entity_id)?.userData?.televisionDisplay;
      if(television)television.entity=entity;
    }
    this.syncFurnitureLightBindings();
    if(syncAppliances)this.syncApplianceModelDisplays();
    if(previousLightSourceReady!==lightSourceReady){this.roomLighting?.sync(this.layout,catalog,this.roomNodes);this.renderDirty=true;}
  }
  syncApplianceModelDisplays(){
    if(this.applianceModelsDisposed)return;
    this.applianceModels ||= new ApplianceModelScene();
    this.applianceModels.sync({layout:this.layout,catalog:this.catalog,deviceNodes:this.deviceNodes,furnitureNodes:this.furnitureNodes});
  }
  updateDevices(catalog) {
    this.refreshObservations(catalog,{syncAppliances:false});
    this.roomLighting.sync(this.layout, catalog, this.roomNodes);
    const states = new Map(catalog.devices.map((d) => [d.entity_id, d]));
    for (const placement of this.layout.devices) {
      const d = states.get(placement.entityId) || {
          entity_id: placement.entityId,
          state: "unavailable",
          attributes: {},
        },
        signature = deviceVisualSignature(d,placement);
      const vacuumNode=this.deviceNodes.get(placement.entityId);
      if(vacuumNode?.userData?.vacuumDisplay){syncVacuumVisual(vacuumNode,d,placement,{layout:this.layout,sourceKey:catalog.positionSourceKey,now:Date.now(),edit:this.edit,allowStateTimestamp:true});this.deviceFingerprints.set(placement.entityId,signature);continue;}
      if (this.deviceFingerprints.get(placement.entityId) === signature&&(!typedAppliance(vacuumNode)||vacuumNode.userData.applianceGeometrySignature===applianceGeometrySignature(d,placement,this.devicePresentation?.get(placement.entityId))))
        continue;
      const old = this.deviceNodes.get(placement.entityId),
        lamp=old?.userData?.lampDisplay,
        lampSignature=lampGeometrySignature(d,placement,this.devicePresentation?.get(placement.entityId));
      const applianceSignature=typedAppliance(old)?applianceGeometrySignature(d,placement,this.devicePresentation?.get(placement.entityId)):null;
      if(typedAppliance(old)&&old.userData.applianceGeometrySignature===applianceSignature){
        this.deviceFingerprints.set(placement.entityId,signature);continue;
      }
      const powerSignature=old?.userData?.powerDisplay?powerGeometrySignature(d,placement,this.devicePresentation?.get(placement.entityId)):null;
      if(old?.userData?.powerDisplay&&old.userData.powerGeometrySignature===powerSignature){
        tickDeviceVisual(old,0,{now:Date.now(),reduced:this.reduced,active:old.visible!==false});this.deviceFingerprints.set(placement.entityId,signature);continue;
      }
      if((d.entity_id?.startsWith('light.')||lamp?.allowMappedSwitch===true)&&lamp?.material&&old.userData.lampGeometrySignature===lampSignature){
        tickDeviceVisual(old,0,{now:Date.now(),reduced:this.reduced,active:old.visible!==false});
        const locator=old.userData.groundLocator,on=lightCircuitObservation(lamp.entity,{allowMappedSwitch:lamp.allowMappedSwitch===true}).on;
        if(locator?.material){locator.material.color.set(on?appearanceColor(d.entity_id,placement.appearance):0x607180);locator.material.opacity=on?.7:.35;}
        this.deviceFingerprints.set(placement.entityId,signature);continue;
      }
      const room = this.roomDeviceRoots?.get(placement.roomId)||this.roomNodes.get(placement.roomId),
        previousCoverFraction=old?.userData?.coverDisplay?.displayFraction,
        previousAirerFraction=old?.userData?.airerDisplay?.fraction,
        previousTelevisionDisplay=old?.userData?.televisionDisplay;
      this.shadowDirty=true;
      if (old) {
        this.applianceModels?.releaseNode(old);
        old.parent?.remove(old);
        disposeTree(old);
      }
      if (room) {
        const next = deviceObject(
          d,
          placement,
          Boolean(this.devicePresentation?.get(placement.entityId)?.markerOnly),
          {...this.devicePresentation?.get(placement.entityId),previousCoverFraction,previousTelevisionDisplay,previousAirerFraction,airerLightEntity:resolveAirerLight(placement,catalog),motionMaxAgeMs:this.motionMaxAgeMs},
        );
        if(this.televisionPreview?.entityId===placement.entityId&&!setTelevisionPreviewTexture(next.userData?.televisionDisplay,this.televisionPreview.texture,{independent:this.televisionPreview.independent}))this.clearTelevisionPreview('device-changed');
        this.scaleCameraForView(next);
        room.add(next);
        next.visible = this.deviceVisible(d, this.devicePresentation?.get(placement.entityId));
        if(next.userData?.groundLocator)next.userData.groundLocator.visible=this.edit||!this.presentation;
        if(next.userData?.lampDisplay)next.userData.lampGeometrySignature=lampSignature;
        if(next.userData?.powerDisplay)next.userData.powerGeometrySignature=powerGeometrySignature(d,placement,this.devicePresentation?.get(placement.entityId));
        if(typedAppliance(next))next.userData.applianceGeometrySignature=applianceGeometrySignature(d,placement,this.devicePresentation?.get(placement.entityId));
        this.deviceNodes.set(placement.entityId, next);this.countPerformance('deviceRebuilds');
        this.deviceFingerprints.set(placement.entityId, signature);
      }
    }
    this.syncApplianceModelDisplays();
  }
  labelVisibility() {
    this.sceneLabelVisibility ||= new SceneLabelVisibility(THREE,{maxQueries:32});
    return this.sceneLabelVisibility.begin({camera:this.camera,world:this.world,deviceNodes:this.deviceNodes,focusedRoomId:this.focusedRoomId,viewFraming:this.viewFraming,layout:this.layout});
  }
  devicePosition(id){const node=this.deviceNodes.get(id);if(!node)return null;node.updateWorldMatrix(true,false);const p=node.getWorldPosition(new THREE.Vector3());return {x:p.x,y:p.y,z:p.z};}
  project(point) {
    const v = new THREE.Vector3(point.x, point.y || 0.2, point.z).project(
      this.camera,
    );
    return {
      x: ((v.x + 1) * this.host.clientWidth) / 2,
      y: ((1 - v.y) * this.host.clientHeight) / 2,
      visible:
        v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1,
    };
  }
  clearTelevisionPreview(reason='stopped') {
    const preview=this.televisionPreview;if(!preview)return;
    this.televisionPreview=null;
    setTelevisionPreviewTexture(this.deviceNodes.get(preview.entityId)?.userData?.televisionDisplay,null);
    try{preview.video.pause();}catch{}
    preview.texture.dispose();
    if(preview.independent)this.cb?.televisionPlaybackCleared?.({entityId:preview.entityId,reason});
  }
  setTelevisionPreview(entityId,video,{independent=false}={}) {
    this.clearTelevisionPreview('replaced');
    const display=this.deviceNodes.get(entityId)?.userData?.televisionDisplay;
    if(!this.active||!display||!video||video.tagName!=='VIDEO')return false;
    try{
      for(const source of [video.currentSrc||video.src,video.src].filter(Boolean)){
        const url=new URL(source,location.href);
        if(url.origin!==location.origin||!/^\/api\/ha-media\/preview\/[A-Za-z0-9_-]{32}$/.test(url.pathname)||url.search||url.hash)return false;
      }
      if(!video.currentSrc&&!video.src)return false;
    }catch{return false;}
    const texture=new THREE.VideoTexture(video);texture.colorSpace=THREE.SRGBColorSpace;
    this.renderDirty=true;
    this.televisionPreview={entityId,video,texture,independent:independent===true};setTelevisionPreviewTexture(display,texture,{independent:independent===true});return true;
  }
  get daylightMode() { return this._daylightMode||'auto'; }
  setDaylightMode(mode) {
    if(!['auto','day','night'].includes(mode))return false;
    if(mode===this.daylightMode&&this.daylightMinute!==undefined)return true;
    this._daylightMode=mode;this.updateDaylight(Date.now(),true);return true;
  }
  setLightingAppearance(value) {
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['strength','warmth'].includes(key))||!Number.isFinite(value.strength)||value.strength<.25||value.strength>2.5||!Number.isFinite(value.warmth)||Math.abs(value.warmth)>1)return false;
    const strength=value.strength,warmth=value.warmth,t=Math.abs(warmth);
    const tint=warmth>=0?[1,1-.12*t,1-.36*t]:[1-.28*t,1-.1*t,1];
    this.lightingAppearance={strength,warmth};
    for(const light of [this.hemisphereLight,this.sunLight,this.fillLight]){
      if(!light?.color)continue;
      light.userData ||= {};
      const base=light.userData.appearanceBaseColor ||= [light.color.r,light.color.g,light.color.b];
      light.color.setRGB(base[0]*tint[0],base[1]*tint[1],base[2]*tint[2]);
      if(light.groundColor){const ground=light.userData.appearanceBaseGround ||= [light.groundColor.r,light.groundColor.g,light.groundColor.b];light.groundColor.setRGB(ground[0]*tint[0],ground[1]*tint[1],ground[2]*tint[2]);}
    }
    this.roomLighting?.setAppearance?.({strength,tint});
    this.updateDaylight(Date.now(),true);this.renderDirty=true;return true;
  }
  updateDaylight(now=Date.now(),force=false) {
    const minute=Math.floor(now/60000);
    if(!force&&minute===this.daylightMinute)return false;
    this.daylightMinute=minute;
    const profile=daylightProfile(this.daylightMode,now),before=this.daylightAmount;
    this.daylightAmount=profile.amount;
    const strength=this.lightingAppearance?.strength??1;
    let changed=false;
    // Daylight bounce reaches downward-facing surfaces without inventing a lamp.
    if(this.hemisphereLight?.groundColor){
      const ground=this.hemisphereLight.groundColor.clone().setHex(0x50463c).lerp(this.hemisphereLight.groundColor.clone().setHex(0x8b877d),profile.amount),tint=this.roomLighting?.appearanceTint||[1,1,1];
      this.hemisphereLight.userData.appearanceBaseGround=[ground.r,ground.g,ground.b];
      ground.setRGB(ground.r*tint[0],ground.g*tint[1],ground.b*tint[2]);
      if(!this.hemisphereLight.groundColor.equals(ground)){this.hemisphereLight.groundColor.copy(ground);changed=true;}
    }
    for(const [light,intensity] of [[this.hemisphereLight,profile.hemisphere],[this.sunLight,profile.sun],[this.fillLight,profile.fill]])
      if(light&&light.intensity!==intensity*strength){light.intensity=intensity*strength;changed=true;}
    if(this.scene&&this.scene.environmentIntensity!==profile.environment*strength){this.scene.environmentIntensity=profile.environment*strength;changed=true;}
    if(this.windowDaylight?.setAppearance({amount:profile.amount,strength,tint:this.roomLighting?.appearanceTint||[1,1,1]}))changed=true;
    if(changed){this.renderDirty=true;if(before!==profile.amount)this.shadowDirty=true;}
    return changed;
  }
  setActive(active,{preserveInterior=false}={}) {
    if(!active){this.cancelInteriorEntry();if(this.pointer||this.drag||this.interiorView)this.cancelDrag();}
    if(!active&&this.interiorView){this.cancelWaypointNavigation();if(!preserveInterior)this.exitInterior();}
    this.presenceOverlay?.setActive(active);
    this.cameraActors?.setActive(active);
    if(!active){this.roomLighting?.setPreview?.(null);this.clearTelevisionPreview('inactive');}
    this.active = active;
    if(active&&!this.interiorView)this.rebuildEntryWaypoints?.();else this.syncEntryWaypointVisibility?.();
    if(active){this.updateDaylight(Date.now(),true);this.renderDirty=true;this.shadowDirty=true;}
    if (active && !this.frame) {
      this.lastTime = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    } else if (!active && this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }
  televisionAnimationView() {
    if(!this.camera?.isCamera)return null;
    this.televisionClipMatrix ||= new THREE.Matrix4();
    this.televisionViewFrustum ||= new THREE.Frustum();
    this.camera.updateMatrixWorld(true);
    this.televisionClipMatrix.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
    this.televisionViewFrustum.setFromProjectionMatrix(this.televisionClipMatrix);
    return this.televisionViewFrustum;
  }
  televisionCanAnimate(object,now,view) {
    const display=object?.userData?.televisionDisplay,screen=display?.mesh;
    if(!view||this.reduced||!display||display.disposed||!screen||display.uniforms?.uPreview?.value!=null)return false;
    for(let parent=screen;parent;parent=parent.parent)if(parent.visible===false)return false;
    const state=televisionScreenState(display.entity,{now,createdAt:display.createdAt,maxAgeMs:display.maxAgeMs});
    if(!['on','idle','buffering','playing'].includes(state))return false;
    screen.updateWorldMatrix(true,false);
    return view.intersectsObject(screen);
  }
  modalBlocksRendering() {
    const adjusting=this.cb?.lightingDialog,lightingDocument=this.host?.ownerDocument;
    if(adjusting?.open===true&&adjusting.isConnected===true&&adjusting.ownerDocument===lightingDocument&&lightingDocument?.querySelectorAll){
      const dialogs=[...lightingDocument.querySelectorAll('dialog[open]')];
      if(dialogs.length===1&&dialogs[0]===adjusting)return false;
    }
    const owner=this.cb?.previewDialog;
    // A modal owns interaction; pause the occluded house behind it.
    if(!owner)return Boolean(document.querySelector("dialog[open]"));
    // Only a renderer physically inside its explicitly supplied, open modal
    // may keep drawing. Another modal above it must still suspend this scene.
    const doc=this.host?.ownerDocument;
    if(owner.tagName!=="DIALOG"||owner.open!==true||owner.isConnected!==true||owner.ownerDocument!==doc||
      typeof owner.contains!=="function"||!owner.contains(this.host)||!doc?.querySelectorAll)return true;
    return [...doc.querySelectorAll("dialog[open]")].some(dialog=>dialog!==owner);
  }
  // Bounded, opt-in local timing. No entity identifiers or household content.
  startPerformanceCapture({restart=false}={}) {
    if(this.isPerformanceCaptureActive()&&!restart)return false;
    this.performanceCapture?.restoreRendererSize?.();
    const at=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
    const capture=this.performanceCapture={active:true,startedAt:at,endedAt:null,lastRafAt:null,samples:[],longTasks:[],longTasksSupported:false,counters:{resizeViewportCalls:0,pickCalls:0,pixelRatioChanges:0,drawingBufferResetCalls:0,drawingBufferSizeChanges:0,workspaceRectMeasures:0,deviceEvents:0,deviceRebuilds:0}};
    const renderer=this.renderer,owner=this,hooks=[];
    for(const key of ['setSize','setDrawingBufferSize'])if(typeof renderer?.[key]==='function'){
      const original=renderer[key];
      const wrapped=function(...args){
        if(owner.performanceCapture!==capture||!owner.isPerformanceCaptureActive())return original.apply(this,args);
        const canvas=renderer.domElement,width=canvas?.width,height=canvas?.height;
        capture.counters.drawingBufferResetCalls++;
        const result=original.apply(this,args);
        if(canvas&&(canvas.width!==width||canvas.height!==height))capture.counters.drawingBufferSizeChanges++;
        return result;
      };
      renderer[key]=wrapped;hooks.push({key,original,wrapped});
    }
    let observer;const Observer=globalThis.PerformanceObserver;
    if(typeof Observer==='function'&&Observer.supportedEntryTypes?.includes('longtask'))try{observer=new Observer(list=>{if(owner.performanceCapture!==capture||!owner.isPerformanceCaptureActive())return;for(const entry of list.getEntries())if(entry.startTime>=capture.startedAt&&entry.startTime<capture.startedAt+15000&&capture.longTasks.length<128)capture.longTasks.push({duration:entry.duration});});observer.observe({type:'longtask',buffered:false});capture.longTasksSupported=true;}catch{observer?.disconnect();observer=null;}
    capture.restoreRendererSize=()=>{for(const {key,original,wrapped}of hooks)if(renderer[key]===wrapped)renderer[key]=original;observer?.disconnect();};
    return true;
  }
  countPerformance(key,amount=1) {
    const capture=this.performanceCapture;
    if(capture?.active&&capture.counters&&Object.hasOwn(capture.counters,key)&&this.isPerformanceCaptureActive())capture.counters[key]+=amount;
  }
  recordPerformanceWork(key,duration) {
    const capture=this.performanceCapture;
    if(!capture?.active||!['catalogProjectionMs','catalogFilterMs','deviceProjectionMs','catalogDomMs'].includes(key)||!Number.isFinite(duration)||duration<0||!this.isPerformanceCaptureActive())return false;
    capture.workSamples ||= [];if(capture.workSamples.length>=512)capture.workSamples.shift();capture.workSamples.push({[key]:duration});return true;
  }
  performanceClock() { return typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now(); }
  isPerformanceCaptureActive() {
    const capture=this.performanceCapture;if(!capture?.active)return false;
    const at=this.performanceClock();
    if(at-capture.startedAt>=15000||capture.samples.length>=2048){capture.active=false;capture.endedAt=at;capture.restoreRendererSize?.();return false;}
    return true;
  }
  capturePerformanceFrame(time) {
    const capture=this.performanceCapture;if(!capture?.active)return null;
    const at=this.performanceClock();
    if(at-capture.startedAt>=15000||capture.samples.length>=2048){capture.active=false;capture.endedAt=at;capture.restoreRendererSize?.();return null;}
    const sample={};if(Number.isFinite(capture.lastRafAt)&&Number.isFinite(time))sample.frameGapMs=Math.max(0,time-capture.lastRafAt);
    capture.lastRafAt=Number.isFinite(time)?time:null;capture.samples.push(sample);
    if(capture.samples.length>=2048){capture.active=false;capture.endedAt=at;capture.restoreRendererSize?.();}return sample;
  }
  performanceReasons(now,drawer,requestedRender) {
    const reasons={interacting:Boolean(this.interacting),drag:Boolean(this.drag),tween:Boolean(this.tween),drawer:Boolean(drawer),motion:Boolean(this.visualMotion),requestedRender:Boolean(requestedRender)};
    reasons.lightTransition=[...(this.roomLighting?.channels?.values?.()||[])].some(c=>c.fading||Math.abs(c.current-c.source?.energy)>1e-6);
    reasons.video=Boolean(this.televisionPreview&&!this.televisionPreview.video?.paused&&!this.televisionPreview.video?.ended);
    for(const object of this.deviceNodes?.values?.()||[]){if(object.visible===false||object.parent?.visible===false)continue;const d=object.userData||{};
      if(d.televisionDisplay?.animating)reasons.television=true;
      if(d.centralAirDisplay?.motionActive)reasons.airflow=true;
      if(d.applianceDisplay?.motionActive||d.applianceDisplay?.poseAnimating||d.spinActive)reasons.appliance=true;
      if(d.airerDisplay?.motionActive||d.coverDisplay?.motionIllustration||d.coverDisplay?.state?.known&&Math.abs(d.coverDisplay.displayFraction-d.coverDisplay.target)>1e-8)reasons.cover=true;
      if(d.vacuumDisplay?.state==='cleaning')reasons.vacuum=true;
    }
    reasons.people=[...(this.cameraActors?.rows?.values?.()||[])].some(row=>row.node?.visible!==false&&(row.kind==='person'?row.poseAnimating||Math.hypot(row.node.position.x-row.track.position.x,row.node.position.z-row.track.position.z)>.001||now-row.track.frameAt>=3000&&now-row.track.frameAt<5000:row.motionUntil>now));
    return reasons;
  }
  getPerformanceSummary() {
    const capture=this.performanceCapture;
    if(capture){this.isPerformanceCaptureActive();if(capture.summary)return capture.summary;}
    const budget=this.renderBudget?{...this.renderBudget,maxPixels:Number.isFinite(this.renderBudget.maxPixels)?this.renderBudget.maxPixels:null}:null;
    if(!capture)return {status:'idle',durationMs:0,samples:0,renderedFrames:0,metrics:{},reasons:{},shadowUpdates:0,budget};
    const now=capture.active?this.performanceClock():capture.endedAt;
    const metric=(key,samples=capture.samples)=>{const values=samples.map(sample=>sample[key]).filter(Number.isFinite).sort((a,b)=>a-b);if(!values.length)return null;
      const rounded=value=>Math.round(value*100)/100;return {p50:rounded(values[Math.floor((values.length-1)*.5)]),p95:rounded(values[Math.floor((values.length-1)*.95)]),max:rounded(values.at(-1))};};
    const metrics={};for(const key of ['activeFrameGapMs','activeRenderGapMs','inputFrameGapMs','inputRenderGapMs','frameGapMs','renderGapMs','updateMs','lightingMs','shadowMs','renderMs','labelsMs','drawCalls','triangles','programs'])metrics[key]=metric(key);
    for(const key of ['catalogProjectionMs','catalogFilterMs','deviceProjectionMs','catalogDomMs'])metrics[key]=metric(key,capture.workSamples||[]);
    metrics.longTaskMs=metric('duration',capture.longTasks||[]);const phases={};for(const sample of capture.samples)if(sample.phase)phases[sample.phase]=(phases[sample.phase]||0)+1;
    const reasons={};for(const sample of capture.samples)for(const [key,active]of Object.entries(sample.reasons||{}))if(active)reasons[key]=(reasons[key]||0)+1;
    const groups={};for(const [key,shadow]of [['shadowUpdate',true],['noShadowUpdate',false]]){
      const rows=capture.samples.filter(sample=>Number.isFinite(sample.renderMs)&&Boolean(sample.shadowUpdate)===shadow);
      groups[key]={renderedFrames:rows.length,renderMs:metric('renderMs',rows),renderGapMs:metric('renderGapMs',rows)};
    }
    const summary={status:capture.active?'recording':'complete',durationMs:Math.min(15000,Math.max(0,(capture.endedAt??now)-capture.startedAt)),samples:capture.samples.length,
      renderedFrames:capture.samples.filter(sample=>Number.isFinite(sample.renderMs)).length,metrics,reasons,phases,longTasksSupported:capture.longTasksSupported,longTaskCount:capture.longTasks.length,gpuTimingMeasured:false,shadowUpdates:capture.samples.filter(sample=>sample.shadowUpdate).length,budget,counters:{...capture.counters},groups};
    if(!capture.active)capture.summary=summary;return summary;
  }
  tick(time) {
    this.frame = null;
    const performanceSample=this.capturePerformanceFrame(time);
    if (!this.active || document.hidden) {if(this.interiorView)this.interiorView.route=null;if(performanceSample){performanceSample.reasons={inactive:!this.active,hidden:document.hidden};markPerformancePhase(this.performanceCapture,performanceSample,document.hidden?'hidden':'inactive',time);}this.clearTelevisionPreview(document.hidden?'hidden':'inactive');return;}
    this.frame = requestAnimationFrame(this.tick);
    // Navigation stops for every task overlay, including lighting overlays that
    // intentionally keep rendering and non-native device drawers.
    if(this.interiorView?.route&&document.querySelector('dialog[open],[aria-modal="true"],#deviceBackdrop[open]'))this.cancelWaypointNavigation();
    if (this.modalBlocksRendering()) {if(this.interiorView)this.interiorView.route=null;if(performanceSample){performanceSample.reasons={modal:true};markPerformancePhase(this.performanceCapture,performanceSample,'modal',time);}return;}
    if(performanceSample)markPerformancePhase(this.performanceCapture,performanceSample,this.interacting||this.drag?'input':this.tween||this.interiorView?.route||time<(this.cameraMotionUntil||0)?'motion':'idle',time);
    this.updateDaylight(Date.now());
    const deviceDrawer = Boolean(document.querySelector("#deviceBackdrop[open]"));
    this.updateRenderResolution(time);
    const interval = this.renderInterval(time,deviceDrawer);
    // RAF timestamps need not divide 30/20Hz exactly. Keep the budget phase
    // instead of dropping fractional overshoot and accidentally falling to
    // 20/15Hz on a 60Hz screen. Direct input retains its existing 16ms budget.
    if (time - this.lastRender + .1 < interval) return;
    const requestedRender=this.renderDirty,wasMoving=this.visualMotion;
    const updateStarted=performanceSample?this.performanceClock():0;
    this.renderDirty=false;
    const elapsed = Math.max(0, (time - this.lastTime) / 1000), delta = Math.min(0.1, elapsed);
    this.lastTime = time;
    this.lastRender = interval>=30&&time-this.lastRender>=0&&time-this.lastRender<interval*2 ? this.lastRender+interval : time;
    // Device control keeps authoritative visual state live, while its modal
    // owns all interaction. Pause Orbit damping and camera focus animation.
    if (deviceDrawer) {
        this.drawerControlState ??= {enabled:this.controls.enabled};
      this.controls.enabled = false;
      if (this.tween) this.tween.start += elapsed * 1000;
    } else {
      if (this.drawerControlState) {this.controls.enabled=this.drawerControlState.enabled;this.drawerControlState=null;}
      if(!this.interiorView)this.controls.update();
    }
    if(this.entryWaypointsDirty&&!this.interiorView)this.rebuildEntryWaypoints?.();
    if(this.syncEntryWaypointVisibility?.())this.renderDirty=true;
    if(this.interiorView?.navigationDirty)this.rebuildWaypoints();
    if(!deviceDrawer)this.tickWaypointNavigation(delta);
    if (this.tween && !deviceDrawer) {
      const t = this.reduced ? 1 : Math.min(1, (time - this.tween.start) / 450),
        ease = 1 - (1 - t) ** 3;
      this.camera.position.lerpVectors(
        this.tween.fromCamera,
        this.tween.toCamera,
        ease,
      );
      this.controls.target.lerpVectors(
        this.tween.fromTarget,
        this.tween.toTarget,
        ease,
      );
      if (t === 1) this.tween = null;
    }
    if(!deviceDrawer)this.constrainBrowseCamera();
    this.updateInteriorContentVisibility();
    const cutawayMoving=this.updateCutaway(delta);
    // Keep older custom rotor visuals compatible; typed appliance rotors own their own state clock.
    if(!this.reduced)for(const object of this.deviceNodes.values())
      if(object.visible!==false&&object.parent?.visible!==false&&!object.userData?.applianceDisplay&&object.userData?.spinActive)
        object.userData.spin.rotation.z-=delta*5;
    const now=Date.now();
    this.syncFurnitureLightBindings();
    if(this.applianceModels?.tick(delta,{now,reduced:this.reduced,active:!this.edit}))this.renderDirty=true;
    const animationIds=this.televisionAnimationIds ||= new Set();animationIds.clear();
    let televisionView=null;
    for(const object of this.deviceNodes.values())if(object.userData?.televisionDisplay){televisionView=this.televisionAnimationView();break;}
    const selectedId=this.selected?.type==='device'?this.selected.id:null;
    if(selectedId&&this.televisionCanAnimate(this.deviceNodes.get(selectedId),now,televisionView))animationIds.add(selectedId);
    for(const [id,object]of this.deviceNodes){
      if(animationIds.size>=2)break;
      if(!animationIds.has(id)&&this.televisionCanAnimate(object,now,televisionView))animationIds.add(id);
    }
    for(const object of this.deviceNodes.values()){
      const display=object.userData?.televisionDisplay;
      const visible=object.visible&&object.parent?.visible!==false;
      const animate=display?animationIds.has(display.entityId):Boolean(visible);
      if(object.userData?.vacuumDisplay)tickVacuumVisual(object,delta,{now,edit:this.edit,reduced:this.reduced,active:visible});
      tickDeviceVisual(object,delta,{reduced:this.reduced,now,positionDelta:elapsed,active:visible,animate});
    }
    if(this.televisionPreview){
      const preview=this.televisionPreview,object=this.deviceNodes.get(preview.entityId),display=object?.userData?.televisionDisplay;
      const state=display&&televisionScreenState(display.entity,{now,createdAt:display.createdAt,maxAgeMs:display.maxAgeMs});
      if(!object?.visible||object.parent?.visible===false||!display)this.clearTelevisionPreview('device-hidden');
      else if(!preview.independent&&(this.reduced||['off','unknown','paused'].includes(state)))preview.video.pause();
    }
    const lightingStarted=performanceSample?this.performanceClock():0;
    this.roomLighting.setOverview?.(!this.edit&&!this.interiorView&&(this.top||this.viewFraming==='overview'||!this.focusedRoomId));
    this.roomLighting.setViewRoom?.(!this.edit&&this.viewFraming!=='overview'?this.focusedRoomId:null);
    this.roomLighting.tick(delta,{daylightAmount:this.daylightAmount});
    if(performanceSample)performanceSample.lightingMs=Math.max(0,this.performanceClock()-lightingStarted);
    this.presenceOverlay?.tick(delta,now,{reduced:this.reduced});
    if(this.cameraActors?.tick(delta,now,{reduced:this.reduced}))this.renderDirty=true;
    this.updateCameraAtmosphere();
    this.visualMotion=cutawayMoving||this.hasVisualMotion(now);
    const shadowStarted=performanceSample?this.performanceClock():0;
    this.updateShadowCache(time);
    if(performanceSample){performanceSample.shadowMs=Math.max(0,this.performanceClock()-shadowStarted);performanceSample.shadowUpdate=Boolean(this.renderer.shadowMap?.needsUpdate);performanceSample.updateMs=Math.max(0,this.performanceClock()-updateStarted);performanceSample.reasons=this.performanceReasons(now,deviceDrawer,requestedRender);}
    // Keep state clocks/fades above alive, but avoid submitting the same settled
    // tablet scene to the GPU (and reprojecting every label) on each idle tick.
    const draw=!this.renderBudget?.lowPower||requestedRender||this.renderDirty||wasMoving||this.visualMotion||this.renderer.shadowMap?.needsUpdate;
    if(draw){
      const renderStarted=performanceSample?this.performanceClock():0;
      this.renderer.render(this.scene, this.camera);this.renderDirty=false;
      if(performanceSample){
        const capture=this.performanceCapture;markPerformanceDraw(capture,performanceSample,time);if(Number.isFinite(capture?.lastDrawAt))performanceSample.renderGapMs=Math.max(0,time-capture.lastDrawAt);
        if(capture)capture.lastDrawAt=time;
        performanceSample.renderMs=Math.max(0,this.performanceClock()-renderStarted);performanceSample.drawCalls=this.renderer.info?.render?.calls;performanceSample.triangles=this.renderer.info?.render?.triangles;performanceSample.programs=this.renderer.info?.programs?.length;
      }
      const labelsStarted=performanceSample?this.performanceClock():0,workspaceMeasures=this.cb.frame?.();
      if(performanceSample&&Number.isSafeInteger(workspaceMeasures)&&workspaceMeasures>=0)this.performanceCapture.counters.workspaceRectMeasures+=workspaceMeasures;
      if(performanceSample)performanceSample.labelsMs=Math.max(0,this.performanceClock()-labelsStarted);
    }
  }
  updateRenderResolution(time=0) {
    const budget=this.renderBudget;
    if(!(budget?.phone||budget?.dynamicResolution)||typeof this.renderer?.setPixelRatio!=='function')return false;
    // Only deliberate input/navigation can restart the low-resolution lease.
    // Late Orbit damping/change notifications must not bounce a settled buffer.
    const moving=Boolean(this.interacting||this.drag||this.tween||this.interiorView?.route);
    if(moving)this.resolutionMotionAt=time;
    // Do not reallocate the drawing buffer for every short damping pause.
    const settling=moving||Number.isFinite(this.resolutionMotionAt)&&time-this.resolutionMotionAt<(budget.resolutionSettleMs??160);
    this.resolutionIsInteractive=settling;
    const width=this.viewportWidth||this.host?.clientWidth||1,height=this.viewportHeight||this.host?.clientHeight||1;
    const ratio=Math.min(globalThis.devicePixelRatio||1,settling?budget.interactionPixelRatio:budget.pixelRatio,Math.sqrt((settling?(budget.interactionMaxPixels??budget.maxPixels):budget.maxPixels)/Math.max(1,width*height)));
    if(Math.abs(ratio-(this.appliedPixelRatio||0))<.001)return false;
    this.countPerformance('pixelRatioChanges');
    this.renderer.setPixelRatio(ratio);this.appliedPixelRatio=ratio;this.renderDirty=true;return true;
  }
  renderInterval(time,deviceDrawer=false) {
    // Direct touch follows the display RAF; keep idle/effects and damping
    // on their existing budgets rather than capping active input at 30 fps.
    if(this.renderBudget?.lowPower&&(this.interacting||this.drag))return 16;
    if(this.renderBudget?.lowPower&&(this.interacting||this.drag||this.tween||this.interiorView?.route||time<(this.cameraMotionUntil||0)))return this.renderBudget.interactionMs;
    if(this.renderDirty)return 0;
    if(deviceDrawer)return 100;
    if(this.interacting||this.drag||this.tween||time<(this.cameraMotionUntil||0))return 16;
    return this.visualMotion?50:200;
  }
  hasVisualMotion(now=Date.now()) {
    // Real state/display clocks still tick every frame while a visible effect is
    // moving. Idle frames only check expiry; incoming observations wake immediately.
    if(this.applianceModels?.motionActive)return true;
    if(this.televisionPreview&&!this.televisionPreview.video?.paused&&!this.televisionPreview.video?.ended)return true;
    for(const object of this.deviceNodes?.values?.()||[]){
      if(object.visible===false||object.parent?.visible===false)continue;
      const data=object.userData||{},cover=data.coverDisplay,vacuum=data.vacuumDisplay;
      if(cover&&(cover.state?.known&&Math.abs(cover.displayFraction-cover.target)>1e-8||cover.motionIllustration))return true;
      if(data.airerDisplay?.motionActive||data.applianceDisplay?.motionActive||data.applianceDisplay?.poseAnimating||data.centralAirDisplay?.motionActive||data.televisionDisplay?.animating)return true;
      if(!this.reduced&&data.spinActive)return true;
      if(vacuum&&!this.edit){
        if(!this.reduced&&vacuum.state==='cleaning')return true;
        if(vacuum.target&&Math.hypot((vacuum.host?.position?.x??0)-vacuum.target.x,(vacuum.host?.position?.z??0)-vacuum.target.z)>.001)return true;
        if(Number.isFinite(vacuum.heading)&&Math.abs(Math.atan2(Math.sin(vacuum.heading-vacuum.root.rotation.y),Math.cos(vacuum.heading-vacuum.root.rotation.y)))>.001)return true;
      }
    }
    for(const channel of this.roomLighting?.channels?.values?.()||[])
      if(channel.fading||Math.abs(channel.current-channel.source?.energy)>1e-6)return true;
    if(this.presenceOverlay?.active&&!this.presenceOverlay.edit)for(const row of this.presenceOverlay.rows||[]){
      if(!this.reduced&&row.state?.kind==='motion'&&now-row.state.observedAt>=0&&now-row.state.observedAt<3000)return true;
      if(Math.abs((row.fill?.material?.opacity||0)-row.fillTarget)>1e-4||Math.abs((row.line?.material?.opacity||0)-row.lineTarget)>1e-4)return true;
    }
    if(this.cameraActors?.group?.visible!==false)for(const row of this.cameraActors?.rows?.values?.()||[]){
      if(row.poseAnimating)return true;
      if(row.kind!=='person'&&!this.reduced&&row.motionUntil>now)return true;
      if(Math.hypot(row.node.position.x-row.track.position.x,row.node.position.z-row.track.position.z)>.001)return true;
      if(now-row.track.frameAt>=3000&&now-row.track.frameAt<5000)return true;
    }
    return false;
  }
  updateShadowCache(time=0) {
    // Camera-dependent cutaway updates above mark changes until their interpolation
    // settles. Actual device poses keep moving shadows alive even with stable HA state.
    if(this.contactShadows?.update())this.renderDirty=true;
    this.shadowPoses ||= new WeakMap();
    for(const node of this.deviceNodes?.values?.()||[])if(shadowPoseChanged(this.shadowPoses,node))this.shadowDirty=true;
    for(const node of this.furnitureNodes?.values?.()||[])if(shadowPoseChanged(this.shadowPoses,node))this.shadowDirty=true;
    const shadowActors=[...(this.cameraActors?.rows?.values?.()||[])].filter(row=>row.kind!=='person'),actorCount=shadowActors.length,actorsVisible=actorCount>0&&this.cameraActors?.group?.visible!==false;
    if(actorCount!==this.shadowActorCount||actorsVisible!==this.shadowActorsVisible)this.shadowDirty=true;
    this.shadowActorCount=actorCount;this.shadowActorsVisible=actorsVisible;
    for(const row of shadowActors){
      if(shadowPoseChanged(this.shadowPoses,row.node))this.shadowDirty=true;
      if(row.node?.visible!==false&&row.motionUntil>Date.now())this.shadowDirty=true;
    }
    if(this.renderer?.shadowMap){
      // Keep the full-resolution shadow texture while touch navigation changes
      // cutaway planes. Reuse it briefly between updates instead of rendering
      // the whole house twice on every gesture frame; always flush on release.
      const navigating=this.interacting||this.drag||this.tween||time<(this.cameraMotionUntil||0);
      const defer=this.renderBudget?.lowPower&&navigating&&Number.isFinite(this.lastShadowRender)&&time>=this.lastShadowRender&&time-this.lastShadowRender<75;
      const update=this.renderBudget?.phone?shouldRefreshShadow({phone:true,navigating:Boolean(navigating),hasCache:Number.isFinite(this.lastShadowRender),dirty:this.shadowDirty===true}):this.shadowDirty===true&&!defer;
      this.renderer.shadowMap.needsUpdate=update;
      if(update){this.shadowDirty=false;this.lastShadowRender=time;}
    }
  }
  dispose() {
    this.applianceModelsDisposed=true;
    this.performanceCapture?.restoreRendererSize?.();
    this.applianceModels?.dispose();
    this.setActive(false);
    this.clearEntryWaypoints?.();
    this.resize.disconnect();
    this.openScene.dispose();
    this.details.dispose();
    this.controls.dispose();
    this.roomLighting.dispose();
    this.presenceOverlay?.dispose();
    this.openingManipulator?.dispose();
    this.cameraActors?.dispose();
    this.contactShadows?.dispose();
    this.windowDaylight?.dispose();
    this.roomEnvironment?.dispose();
    disposeTree(this.scene);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
