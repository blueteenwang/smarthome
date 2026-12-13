import {LabelPlanCache} from './label-plan-cache.mjs';
import {planOverviewLabels} from './overview-label-policy.mjs';
import {EditorToolbar} from './editor-toolbar.mjs';
import {fridgeFurnitureRecord,fridgeBindingGroup,fridgeBindingCatalog,boundFridgeEntities} from './fridge-binding.mjs';
import {fridgePanel,syncFridgePanel} from './fridge-panel.mjs';
import {createBindingPicker} from './binding-picker.mjs';
import {DecorativeLightEditor} from './decorative-light-editor.mjs';
import {LightCircuitEditor} from './light-circuit-editor.mjs';
import {listCircuitMembers} from './light-circuit-members.mjs';
import {lightBindingCandidate,lightBindingChoices,linkedFurnitureLightContext,furnitureLightIds} from './light-circuit.mjs';
import {WallTopologyEditor} from './wall-topology-editor.mjs';
import {analyzeSharedWalls,repairSharedWallOpenings} from './shared-wall-model.mjs';
import {openRoomConnections,retainRoomConnections} from './room-connections.mjs';
import {SpatialNavigationMap} from './spatial-navigation-map.mjs';
import {NavigationPointEditor} from './navigation-point-editor.mjs';
import {laundryPanel,syncLaundryPanel} from './laundry-panel.mjs';
import {handleOpeningDrag,applyOpeningPatch} from './opening-interaction.mjs';
import {cameraPresenceRooms} from './household-context.mjs';
import {openOpeningEditor} from './opening-editor.mjs';
import {openVacuumMapEditor} from './vacuum-map-editor.mjs';
import {CameraSpatialController} from './camera-spatial.mjs';
import {LaundrySplitDialog} from './laundry-split-dialog.mjs';
import {deviceGroups as laundryGroups,deviceNames as laundryNames,groupCommonDevices as laundryPowerMember} from './device-groups.mjs';
import {openingWallLimits,openingNeighborRooms,addLayoutOpening,removeLayoutOpening} from './opening-model.mjs';
import {LayoutSchemes} from './layout-schemes.mjs';
import {createLayoutTransfer,parseLayoutTransfer} from './layout-transfer.mjs';
import {openLayoutImport} from './layout-transfer-dialog.mjs';
import * as FurnitureLibrary from './furniture-library.mjs';
import {TelevisionPlayer} from './television-player.mjs';
import {layoutUuid} from './layout-id.mjs';
import {createLayoutReloadFence} from './layout-reload-fence.mjs';
import {mountRoomDrawingTools} from './room-drawing-tools.mjs';
import {createPlanDetectionTask} from './plan-detection-task.mjs';
import {RoomOutlineEditor} from './room-outline-editor.mjs';
import {DefaultFurnishingDialog} from './default-furnishing.mjs';
import {DeviceChangeFeedback} from './device-change-feedback.mjs';
import {devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls} from './device-panel-controls.mjs';
import {airerControlModel,airerControlsMarkup,syncAirerControls} from './airer-controls.mjs';
import {resolveAirerLight} from './airer-link.mjs';
import {roomPresence} from './spatial-presence.mjs';
import {furnitureSizeMarkup,bindFurnitureSize} from './furniture-size-editor.mjs';
import {captureFurnitureDrag,furnitureMove,furnitureGuides,duplicateFurnitureLayout,furnitureHint} from './furniture-editor.mjs';
import {feedbackMarkup,operationFeedbackSelection,operationFeedbackMarkup} from './device-action-feedback.mjs';
import {spatialDeviceNavigationTarget} from './spatial-device-navigation.mjs';
import {snapVertex,snapDrawPoint} from './modeling-snap.mjs';
import {PlanCalibrationDialog} from "./plan-calibration-dialog.mjs";
import {calibrateLayout} from "./plan-calibration.mjs";
import {observeCatalog,observeDevice,failObservation,displayCatalog,observationLabel} from "./state-observation.mjs";
import { RoomExperience } from "./room-experience.mjs";
import { RoomPhotosDialog } from "./room-photos.mjs";
import { bindDevicePin } from "./display-policy.mjs";
import {
  roomDeviceSummary,
  devicePins,
  pinState,
  pinIcon,
  arrangeRoomLabels,
  arrangeDevicePins,
  deviceSelectionSummary,
} from "./display-policy.mjs";
import { appearanceColor } from "./objects.mjs";
import {DeviceAnchorOverlay,selectedAnchorGeometry} from "./device-anchor.mjs";
import {InspectorToggle,visibleWorkspaceRects,workspaceFocusPoint,captureInspectorScroll,restoreInspectorScroll,restorePropertyInputs,syncPropertyActions} from "./workspace-panels.mjs";
import {DeviceRotationControl} from "./device-rotation.mjs";
import {screenDirectionOffset} from "./object-translation.mjs";
import {lightEditorMarkup, bindLightEditor} from "./light-editor.mjs";
import { deviceVisualKind,deviceModelDimensions,resolvedDeviceModel,devicePresentations,deviceHeightStep } from "./device-presentation.mjs";
import { ObjectDialog, suggestedDevicePlacement } from "./object-dialog.mjs";
import {placementOnFurniture} from "./model-placement.mjs";
import {
  displayPlacements,
  devicesForRoom,
  catalogPage,
  reconcileSave,
  unclutterLabels,
} from "./display-policy.mjs";
import { SemanticPlanReview } from "./semantic-review.mjs";
import { LocalPlanReview } from "./local-plan-review.mjs";
import { reviewCandidates } from "./plan-recognition.mjs";
import { HomeScene } from "./scene.mjs";
import { FlatScene } from "./flat-scene.mjs";
const G = globalThis.HomeLayout;
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// Explicit user names survive HA metadata refresh; imported names follow structured defaults.
const deviceDisplayName=(device,placement)=>{
  const custom=placement?.nameSource==='custom'||(!placement?.nameSource&&placement?.name&&placement.name!==device?.attributes?.friendly_name);
  return globalThis.DeviceModel?.displayName?.(device,custom?placement.name:undefined)||placement?.name||device?.attributes?.friendly_name||device?.entity_id||'设备';
};
const clone = (v) => JSON.parse(JSON.stringify(v));
function recheckLocalCandidates(layout, candidates, adoptedIds = new Set()) {
  return candidates.map(candidate => {
    const checked = G.validateRoomCandidates([candidate.room]);
    if (checked.rooms.length !== 1) return { ...candidate, disabled: true, reason: "invalid-geometry" };
    const room = checked.rooms[0];
    if (adoptedIds.has(candidate.id)) return { ...candidate, room, disabled: true, reason: "adopted" };
    const preview = G.mergeRoomCandidates(layout, [room]);
    if (preview.overlapping) return { ...candidate, room, disabled: true, reason: "existing-overlap" };
    if (preview.capacitySkipped) return { ...candidate, room, disabled: true, reason: "capacity-limit" };
    return { ...candidate, room, disabled: false };
  });
}
const supported = new Set([
  "light",
  "cover",
  "climate",
  "fan",
  "switch",
  "media_player",
  "sensor",
  "binary_sensor",
  "camera",
  "vacuum",
]);
export class Home3DApp {
  constructor({ root, control, navigate, onDevice }) {
    this.root = root;
    this.control = control;
    this.navigate = navigate;
    this.onDevice = onDevice;
    this.layout = G.empty();
    this.saved = clone(this.layout);
    this.catalogSource = { spaces: [], devices: [] };
    this.catalog = displayCatalog(this.catalogSource);
    this.undo = [];
    this.redo = [];
    this.edit = false;
    this.selected = null;
    this.drawing = null;
    this.active = false;
    this.labelNodes = [];
    this.pinNodes = [];
    this.query = "";
    this.catalogLimit = 40;
    this.showAux = false;
    this.showPlan = false;
    this.editPlanVisible = true;
    this.snap = true;
    this.labels = false;
    this.controlBusy = new Set();
    this.deviceFeedback = new Map();
    this.busy = false;
    this.initialized = false;
    this.root.dataset.spacesOpen = "false";
    this.mount();
    this.listen();
  }
  el(key) {
    return this.root.querySelector('[data-h3="' + key + '"]')||this.familyDetachedControls?.get(key)||null;
  }
  status(text, error = false, source = null) {
    this.statusSource = source;
    this.statusError = error;
    this.el("status").textContent = text;
    this.el("bar").dataset.error = String(error);
    const feedback = this.el("feedback");
    if (feedback) {
      feedback.textContent = text;
      feedback.hidden = !error && !text.includes("识别");
      feedback.dataset.error = String(error);
    }
  }
  get dirty() {
    return (
      Boolean(this.pendingProperties) || Boolean(this.drawing?.points?.length) || Boolean(this.outlineEditor?.dirty) || Boolean(this.partitionEditor?.dirty) || Boolean(this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved') ||
      JSON.stringify(this.layout) !== JSON.stringify(this.saved)
    );
  }
  // Optional on isolated consumers; analytics failure never changes business behavior.
  trackProduct(name,params) {try{globalThis.HomeSenseAnalytics?.track?.(name,params);}catch{}}
  analyticsCall(method,...args) {try{return globalThis.HomeSenseAnalytics?.[method]?.(...args);}catch{}}
  resetAnalyticsEdit() {this.analyticsEditScope=null;this.analyticsEditReversals=0;}
  analyticsEditSignal(signal) {
    const handle=this.analyticsEditScope||this.analyticsCall?.('scope','layout_edit',{step:'save'});
    if(handle)this.analyticsEditScope=handle;
    this.analyticsCall?.('friction',handle,{signal_type:signal});
  }
  recordEditReversal() {
    if(!this.edit)return;
    this.analyticsEditReversals=(this.analyticsEditReversals||0)+1;
    if(this.analyticsEditReversals===3)this.analyticsEditSignal?.('edit_reversal');
  }
  async api(path, options = {}) {
    const analyticsSave=(path==="/api/home3d/layout"&&options.method==="PUT")||(path==="/api/home3d/schemes"&&options.method==="POST"),analyticsStarted=Date.now(),analyticsAttempt=analyticsSave?this.analyticsCall?.('begin','layout_save',{step:'save',wait_ms:10000}):null;
    let timedOut = false;
    const controller = new AbortController(),
      timer = setTimeout(() => { timedOut = true; controller.abort(); }, 12000);
    const abort=()=>controller.abort();options.signal?.addEventListener("abort",abort,{once:true});if(options.signal?.aborted)abort();
    try {
      const response = await fetch(path, {
        ...options,
        signal: controller.signal,
        headers: {
          ...(options.body instanceof Blob
            ? {}
            : { "Content-Type": "application/json" }),
          ...options.headers,
        },
      });
      if (response.status === 401) {
        location.href = "/login";
        throw Object.assign(Error("请先登录"), { status: 401 });
      }
      const body = await response.json();
      if (!response.ok)
        throw Object.assign(Error(body.error || "请求失败"), {
          status: response.status,
        });
      if(analyticsSave){const outcome=body?.ok===false||body?.saved===false?'failure':'success';if(analyticsAttempt)this.analyticsCall?.('finish',analyticsAttempt,{outcome,duration_ms:Date.now()-analyticsStarted});else this.trackProduct?.('layout_save',{outcome,duration_ms:Date.now()-analyticsStarted});}
      return body;
    } catch (error) {
      if(analyticsSave){if(analyticsAttempt){this.analyticsCall?.('error',analyticsAttempt,{error_code:error.status===409?'LAYOUT_CONFLICT':'SAVE_FAILED',severity:'recoverable'});this.analyticsCall?.('finish',analyticsAttempt,{outcome:timedOut||!error.status?'uncertain':'failure',duration_ms:Date.now()-analyticsStarted});}else this.trackProduct?.('layout_save',{outcome:'failure',duration_ms:Date.now()-analyticsStarted});}
      if (timedOut && !options.signal?.aborted)
        throw Object.assign(Error("请求超时，请重试。"), { code: "REQUEST_TIMEOUT", cause: error });
      throw error;
    } finally {
      clearTimeout(timer);options.signal?.removeEventListener("abort",abort);
    }
  }
  mount() {
    this.root.innerHTML = `<div class="h3-workspace"><header class="h3-toolbar"><div class="h3-brand"><span class="h3-brand-icon">⌂</span><div><strong>3D Home</strong></div></div><div class="h3-actions"><button data-h3="addObject">＋ 添加对象</button><button data-h3="import">导入户型图</button><button data-h3="semantic" hidden>AI 理解户型</button><button data-h3="recognize" hidden>识别空间</button><button data-h3="edit" aria-pressed="false">编辑布局</button><button data-h3="save" class="h3-primary" disabled>保存布局</button><button data-h3="immersive" aria-label="进入 3D 沉浸视图">沉浸视图</button><button data-h3="more" aria-expanded="false" aria-label="更多布局操作">···</button></div></header><div class="h3-task-feedback" data-h3="feedback" role="status" aria-live="polite" hidden></div><div class="h3-popup-links" data-h3="menu" hidden><button data-h3="room">新增空间</button><button data-h3="schematic">从 HA 生成示意布局</button><button data-h3="sync">按 HA 空间补充设备</button><button data-h3="plan">调整户型底图</button><button data-h3="export">导出布局备份</button><button data-h3="json">导入布局备份</button><button data-h3="reload">重新载入已保存布局</button><button data-h3="refresh">同步设备状态</button><button data-h3="cut" aria-pressed="true">剖切</button><button data-h3="aux" aria-pressed="false">辅助实体</button></div><div class="h3-stage-shell"><div class="h3-scene" data-h3="scene"></div><div class="h3-labels" data-h3="labels" role="group" aria-label="空间与设备标记"></div><div class="h3-hover" data-h3="hover" hidden></div><aside class="h3-left h3-panel"><div class="h3-panel-header"><h3>家庭空间</h3><span class="h3-count" data-h3="count">0</span></div><div class="h3-space-list" data-h3="spaces"></div><div class="h3-live"><i></i><span data-h3="connection">正在连接设备</span></div></aside><aside class="h3-inspector h3-panel" data-h3="inspector" hidden><div class="h3-panel-header"><h3 data-h3="inspectorTitle">空间详情</h3><button data-h3="closeInspector" aria-label="关闭属性面板">×</button></div><div class="h3-inspector-body" data-h3="properties"></div></aside><div class="h3-empty" data-h3="empty"><div class="h3-empty-symbol">⌑</div><h2>给家一个立体的坐标</h2><p>导入户型图并描绘空间，或从 HA 空间生成可校准的示意布局。设备会按已有关联分组，精确位置由你调整。</p><div class="h3-row-actions"><button data-h3="emptyImport" class="h3-primary">导入户型图</button><button data-h3="emptySchematic">先生成示意布局</button></div></div><div class="h3-edit-banner" data-h3="editBanner" hidden>拖动调整 · 角点与墙线自动对齐 · 可撤销</div><div class="h3-camera-tools" aria-label="3D 视图工具"><button data-h3="spacesToggle" class="h3-mobile-spaces" aria-expanded="false">空间</button><button data-h3="overview" aria-pressed="true" title="立体俯瞰视角">立体</button><button data-h3="perspective" aria-pressed="false">环绕</button><button data-h3="top" aria-pressed="false">俯视</button><button data-h3="fit">查看全屋</button><button data-h3="labelsButton" aria-pressed="false" aria-label="显示全屋设备标记">设备标记</button><button data-h3="planVisible" aria-pressed="false">底图</button><button data-h3="snap" aria-pressed="true" title="吸附到网格、角点和墙线">吸附</button><button data-h3="undo" disabled aria-label="撤销布局修改">↶</button><button data-h3="redo" disabled aria-label="重做布局修改">↷</button></div></div><footer class="h3-statusbar" data-h3="bar"><span data-h3="status" role="status" aria-live="polite">正在载入家庭布局…</span><span class="h3-help" data-h3="savedState">仅本机保存</span></footer></div><input data-h3="jsonFile" type="file" accept="application/json,.json" hidden>`;
    this.drawingTools = mountRoomDrawingTools({root:this.root.querySelector(".h3-stage-shell"),onFinish:()=>this.finishDrawing(),onBack:()=>this.backDrawing(),onCancel:()=>this.cancelDrawing()});
    this.createDialogs();
    const callbacks = {
      select: (s) => this.select(s),
      enterRoom: (id,point) => this.enterRoom(id,point),
      positionFocus:(point,id)=>{if(this.edit){const accepted=this.focusEditPosition(point,id);if(!accepted)this.setPositionPicking(false,{announce:false});return accepted;}this.setPositionPicking(false,{announce:false});return this.enterRoom(id,{...point,focusPosition:true});},
      enterInterior:(id,point)=>this.enterInteriorAt(id,point),
      leaveInterior:id=>this.leaveInteriorRoom(id),
      cameraTrack: id => this.openCameraTrack(id),
      control: (id) => id.startsWith("camera.")&&!this.edit?this.activateDevice(id):this.select({type:"device",id}),
      quickLight: (id) => this.activateLight(id),
      point: (p) => this.addPoint(p),
      finishDrawing: () => this.finishDrawing(),
      drag: (e) => this.drag(e),
      hover: (hit, e) => this.hover(hit, e),
      frame: () => this.projectLabels(),
      error: (message) => {if(typeof globalThis.HomeSenseAnalytics?.beginEvent==='function')this.analyticsCall?.('diagnose',undefined,{step:'render',error_code:'RESOURCE_LOAD_FAILED',severity:'recoverable'});else this.trackProduct?.('scene_error',{reason:'other'});this.status(message, true);},
    };
    try {
      this.scene = new HomeScene(this.el("scene"), callbacks);
    } catch (error) {
      if(typeof globalThis.HomeSenseAnalytics?.beginEvent==='function')this.analyticsCall?.('diagnose',undefined,{step:'render',error_code:'WEBGL_UNAVAILABLE',severity:'degraded'});else this.trackProduct?.('scene_error',{reason:'webgl'});
      this.scene = new FlatScene(this.el("scene"), callbacks);
      this.el("perspective").disabled = true;
      this.el("overview").disabled = true;
      this.el("cut").disabled = true;
      this.viewButtons(true);
      this.status("当前为平面兼容视图；开启浏览器图形加速后可使用完整 3D。");
    }

    this.cameraSpatial=new CameraSpatialController({app:this,onSnapshot:()=>{this.experience?.renderCameraSpatial?.();if(this.householdState)this.updateHouseholdContext(this.householdState,{stale:this.householdStale});}});
    this.placementHint=document.createElement('p');this.placementHint.className='h3-placement-hint';this.placementHint.hidden=true;this.placementHint.setAttribute('role','status');
    this.deviceResult=document.createElement('div');this.deviceResult.className='h3-device-result';this.deviceResult.hidden=true;
    this.root.querySelector('.h3-stage-shell').append(this.placementHint,this.deviceResult);
    this.deviceAnchor=new DeviceAnchorOverlay({host:this.root.querySelector(".h3-stage-shell")});
    this.inspectorToggle=new InspectorToggle({host:this.root.querySelector(".h3-stage-shell"),panel:this.el("inspector"),closeButton:this.el("closeInspector")});
    this.rotationControl = new DeviceRotationControl({
      host:this.root.querySelector('.h3-stage-shell'),getState:()=>this.deviceRotationState(),
      prepare:()=>this.prepareRotation(),
      nudge:(direction,meters)=>this.nudgeObject(direction,meters),
      properties:()=>this.toggleObjectProperties(),
      preview:angle=>{
        const body=this.el('properties'),input=body.querySelector('[data-angle-number]');
        if(!input)return false;
        input.value=String(angle);const slider=body.querySelector('[data-angle-slider]');if(slider)slider.value=String(angle);
        this.pendingProperties=true;return this.previewAngle(angle);
      },
      commit:()=>this.applyProperties(),cancel:()=>{this.clearAnglePreview();this.renderProperties();},
    });

    this.semanticReview = new SemanticPlanReview({
      root: this.root,
      button: this.el("semantic"),
      refine: proposal => this.prepareHybridPlan(proposal),
      openLocal: () => this.openRecognitionDialog(),
      getLayout: () => this.layout,
      getCatalog: () => this.catalog,
      apply: (next, message) => {
        this.selected = null;
        if(this.commit(next, message)===true)this.newSchemeDraft=true;
        this.renderButtons();this.setEdit(true);
        this.scene?.fit();
        this.status(message);
      },
      status: (text, error) => this.status(text, error),
    });
    this.layoutSchemes = new LayoutSchemes({app:this,createScene:(host,callbacks)=>{
      try{return new HomeScene(host,callbacks);}catch{return new FlatScene(host,callbacks);}
    }});
    const schemesButton=document.createElement('button');schemesButton.textContent='布局与备份';schemesButton.dataset.h3='schemes';
    this.el('edit').before(schemesButton);schemesButton.onclick=()=>this.layoutSchemes.open(schemesButton);
    this.localPlanReview=new LocalPlanReview({root:this.root});
    this.localReviewButton=document.createElement("button");this.localReviewButton.textContent="最近识别候选";this.localReviewButton.hidden=true;
    this.el("menu").append(this.localReviewButton);
    this.localReviewButton.onclick=()=>this.reopenLocalRecognition();
    const roomPhotosButton=document.createElement("button");roomPhotosButton.textContent="布置空间";roomPhotosButton.dataset.h3="roomPhotos";
    this.el("edit").before(roomPhotosButton);
    const calibrateButton=document.createElement("button");calibrateButton.textContent="校准尺寸";calibrateButton.dataset.h3="calibrate";this.el("import").after(calibrateButton);calibrateButton.onclick=()=>this.calibratePlan();
    this.roomPhotos=new RoomPhotosDialog(this,roomPhotosButton);
    this.furnishing=new DefaultFurnishingDialog(this,{openPhotos:id=>this.roomPhotos.open(id)});
    roomPhotosButton.onclick=()=>this.furnishing.open();
    const findDeviceButton=document.createElement('button');findDeviceButton.textContent='查找设备';findDeviceButton.dataset.h3='findDevice';findDeviceButton.setAttribute('aria-label','查找 3D 设备');this.el('edit').before(findDeviceButton);
    findDeviceButton.onclick=()=>this.openDeviceSearch();
    this.el("addObject").onclick = () => this.openAddObject();
    this.el("recognize").onclick = () => this.recognizing ? this.cancelPlanDetection(true) : this.openRecognitionDialog();
    this.el("import").onclick = () => this.openPlanDialog();
    this.el("emptyImport").onclick = () => this.openPlanDialog();
    this.el("edit").onclick = () => this.setEdit(!this.edit);
    this.el("save").onclick = () => this.save();
    this.el("immersive").onclick = async () => {
      if (this.root.dataset.immersive === "true") {
        if (document.fullscreenElement === this.root)
          await document.exitFullscreen();
        else this.setImmersive(false);
        return;
      }
      try {
        await this.root.requestFullscreen();
        this.setImmersive(true);
      } catch {
        this.setImmersive(true, true);
      }
    };
    document.addEventListener("fullscreenchange", () => {
      if (
        !this.fallbackImmersive &&
        (this.root.dataset.immersive === "true" ||
          document.fullscreenElement === this.root)
      )
        this.setImmersive(document.fullscreenElement === this.root);
    });
    document.addEventListener(
      "keydown",
      (e) => {
        if (
          e.key === "Escape" &&
          this.fallbackImmersive &&
          !this.spaceToolbar?.node.querySelector("details[open]") &&
          !document.querySelector("dialog[open]")
        ) {
          e.preventDefault();
          e.stopPropagation();
          this.setImmersive(false);
        }
      },
      true,
    );
    this.el('snap').onclick=()=>{this.snap=!this.snap;this.el('snap').setAttribute('aria-pressed',String(this.snap));this.scene?.setGuides?.([]);this.status(this.snap?'已开启角点、墙线与网格吸附。':'已关闭吸附，可自由调整位置。');};
    this.el("more").onclick = () => {
      const menu = this.el("menu");
      menu.hidden = !menu.hidden;
      this.el("more").setAttribute("aria-expanded", String(!menu.hidden));
    };
    for (const action of [
      "room",
      "schematic",
      "sync",
      "plan",
      "export",
      "json",
      "reload",
      "refresh",
    ])
      this.el(action).onclick = () => {
        this.el("menu").hidden = true;
        this.el("more").setAttribute("aria-expanded", "false");
        this[
          {
            room: "openRoomDialog",
            schematic: "generate",
            sync: "syncDevices",
            plan: "selectPlan",
            export: "exportLayout",
            json: "importJSON",
            reload: "reload",
            refresh: "refresh",
          }[action]
        ]();
      };
    const performanceButton=document.createElement('button');performanceButton.dataset.h3='performance';performanceButton.textContent='卡顿诊断';this.el('more').before(performanceButton);
    performanceButton.onclick=()=>{for(const details of [this.spaceToolbar?.more,this.spaceToolbar?.views,this.experience?.context?.details])if(details)details.open=false;this.el('menu').hidden=true;this.el('more').setAttribute('aria-expanded','false');this.openPerformanceDiagnostics();};
    const positionButton=document.createElement('button');positionButton.dataset.h3='positionPick';positionButton.textContent='指定位置';positionButton.setAttribute('aria-pressed','false');this.el('more').before(positionButton);
    positionButton.onclick=()=>{for(const details of [this.spaceToolbar?.more,this.spaceToolbar?.views,this.experience?.context?.details])if(details)details.open=false;this.setPositionPicking(!this.positionPicking);};
    for(const [key,label,action] of [['editCamera','移动视角',()=>this.setEditNavigation(!this.scene?.editNavigation)],['editFocus','靠近所选',()=>this.focusEditingSelection()]]){const button=document.createElement('button');button.type='button';button.dataset.h3=key;button.textContent=label;button.hidden=true;button.onclick=action;positionButton.before(button);}
    const interiorButton=document.createElement('button');interiorButton.dataset.h3='interior';interiorButton.textContent='室内视角';interiorButton.setAttribute('aria-pressed','false');this.el('more').before(interiorButton);interiorButton.onclick=()=>this.toggleInteriorView();
    const backButton=document.createElement('button');backButton.dataset.h3='navigationBack';backButton.textContent='‹ 返回';backButton.hidden=true;backButton.onclick=()=>this.navigateBack();this.el('more').before(backButton);this.navigationBackButton=backButton;this.navigationTouch=matchMedia('(pointer: coarse)').matches||globalThis.navigator?.maxTouchPoints>0;
    this.navigationHint=document.createElement('p');this.navigationHint.className='h3-navigation-guide';this.navigationHint.setAttribute('role','status');this.root.querySelector('.h3-stage-shell').append(this.navigationHint);
    this.navigationMap=new SpatialNavigationMap({host:this.el('scene'),worldPoint:(room,point)=>globalThis.HomeLayout.localToWorld(room,point),interiorPoint:points=>globalThis.HomeLayout.interior(points),onInteract:()=>this.scene?.cancelWaypointNavigation?.(),onRoom:id=>this.navigateFromMap(id)});
    const daylight=document.createElement('select');daylight.dataset.h3='daylight';daylight.setAttribute('aria-label','环境光照');daylight.title='仅调整3D光照，不控制设备';
    for(const [value,text] of [['auto','光照：自动'],['day','光照：白天'],['night','光照：夜晚']]){const option=document.createElement('option');option.value=value;option.textContent=text;daylight.append(option);}
    try{const mode=localStorage.getItem('homesense.3d.daylight');if(['auto','day','night'].includes(mode))daylight.value=mode;}catch{}
    this.root.querySelector('.h3-camera-tools').append(daylight);
    const applyDaylight=()=>{daylight.disabled=typeof this.scene?.setDaylightMode!=='function';this.scene?.setDaylightMode?.(daylight.value);};
    daylight.onchange=()=>{applyDaylight();try{localStorage.setItem('homesense.3d.daylight',daylight.value);}catch{}};this.applyDaylight=applyDaylight;applyDaylight();
    this.setupLightingAppearance();
    this.televisionPlayer=new TelevisionPlayer({host:this.root.querySelector('.h3-stage-shell'),request:(...args)=>this.api(...args),getScene:()=>this.scene,isActive:()=>this.active&&!document.hidden,getSource:()=>this.catalogSource?.sourceRevision,onChoose:id=>this.openControl(id),onStatus:(message,error)=>this.status(message,error)});
    if(this.scene?.cb)this.scene.cb.televisionPlaybackCleared=()=>this.televisionPlayer.sceneCleared();
    this.el("emptySchematic").onclick = () => this.generate();
    this.el("closeInspector").onclick = () => this.closeInspector();
    for(const button of [this.inspectorToggle?.foldButton,this.inspectorToggle?.restoreButton])button?.addEventListener('click',()=>this.syncRoomCardPanel());
    this.el("overview").onclick = () => {
      this.clearRoomNavigationError();
      this.scene?.setPresentation?.(true);
      this.viewButtons(false);
      this.renderLabels();
    };
    this.el("perspective").onclick = () => {
      this.scene?.setPresentation?.(false);
      this.scene?.setTop(false);
      this.viewButtons(false);
      this.renderLabels();
    };
    this.el("top").onclick = () => {
      this.scene?.setTop(true);
      this.viewButtons(true);
      this.renderLabels();
    };
    this.el("fit").onclick = () => {this.clearRoomNavigationError();return this.experience ? this.experience.showOverview() : this.scene?.fit();};
    this.el("cut").onclick = () => {
      if (!this.scene) return;
      const interior=Boolean(this.scene.interiorView);
      if(this.scene.setCutaway)this.scene.setCutaway(!this.scene.cutaway);
      else this.scene.cutaway=!this.scene.cutaway;
      if(interior&&!this.scene.interiorView)this.inspectorToggle?.restore();
      this.viewButtons(this.scene.top);this.syncNavigationBack?.();
      this.renderLabels();
    };
    this.el("labelsButton").onclick = () => {
      this.labels = !this.labels;
      this.projectLabels();
      this.el("labelsButton").setAttribute("aria-pressed", String(this.labels));
      this.el("labelsButton").setAttribute("aria-label",this.labels?"收起全屋设备标记":"显示全屋设备标记");
    };
    this.el("spacesToggle").onclick = () => {
      const open = this.root.dataset.spacesOpen !== "false";
      this.root.dataset.spacesOpen = String(!open);
      this.el("spacesToggle").setAttribute("aria-expanded", String(!open));
    };
    this.el("planVisible").onclick = () => {
      if (this.edit) this.editPlanVisible = !this.editPlanVisible;
      else this.showPlan = !this.showPlan;
      this.renderScene();
      this.renderButtons();
    };
    this.el("aux").onclick = () => this.setAux(!this.showAux);
    this.el("undo").onclick = () => this.history(-1);
    this.el("redo").onclick = () => this.history(1);
  }
  createDialogs() {
    const wrap = document.createElement("div");
    wrap.innerHTML = `<dialog class="hs-dialog hs-dialog-compact" id="home3dPlanDialog" aria-labelledby="home3dPlanTitle"><header class="hs-dialog-header"><h2 id="home3dPlanTitle">导入户型图</h2><button class="hs-close" type="button" data-dialog-close aria-label="关闭户型图导入">×</button></header><form id="home3dPlanForm"><div class="hs-dialog-body"><p class="h3-dialog-note">支持 PNG、JPG、WebP，最大 8 MB。图片保存在本机；普通识别在浏览器完成，结果需校准。AI 理解户型需要另行确认发送。彩色效果图和模糊图可能无法识别。</p><label for="home3dPlanFile">户型图片<input id="home3dPlanFile" type="file" accept="image/png,image/jpeg,image/webp" required></label><img id="home3dPlanPreview" class="h3-plan-preview" alt="待导入的户型图" hidden><input id="home3dPlanWidth" type="hidden" value="16"><p>下一步在图上选取一段已知尺寸，输入实际长度。图片边框和留白不计为房屋宽度。</p><label><input id="home3dRecognize" type="checkbox" checked> 导入后识别空间</label><p class="h3-dialog-note">按图纸标注的实际尺寸校准。导入会建立新的布局草稿，原方案保留；保存时另存为新方案。HA设备、家庭空间配置与自动化不变，可撤销。未配置模型时使用本机识别；使用模型前会单独确认发送。</p></div><footer class="hs-dialog-footer"><button class="secondary" type="button" data-dialog-close>取消</button><button type="submit">导入并重新建立空间</button></footer></form></dialog><dialog class="hs-dialog hs-dialog-compact" id="home3dRoomDialog" aria-labelledby="home3dRoomTitle"><header class="hs-dialog-header"><h2 id="home3dRoomTitle">新增空间</h2><button class="hs-close" type="button" data-dialog-close aria-label="关闭新增空间">×</button></header><form id="home3dRoomForm"><div class="hs-dialog-body"><label for="home3dSpace">关联 HA 空间<select id="home3dSpace"></select></label><label for="home3dRoomName">空间名称<input id="home3dRoomName" maxlength="60" required></label><label for="home3dRoomMethod">创建方式<select id="home3dRoomMethod"><option value="rectangle">矩形空间</option><option value="draw">沿户型图描绘轮廓</option></select></label><div class="h3-dialog-grid" id="home3dRoomDimensions"><label for="home3dRoomWidth">宽度（米）<input id="home3dRoomWidth" type="number" min="0.5" max="30" step="0.1" value="4" required></label><label for="home3dRoomDepth">长度（米）<input id="home3dRoomDepth" type="number" min="0.5" max="30" step="0.1" value="3" required></label></div><p class="h3-dialog-note">3D 展示关联不修改 HA 配置。已有家庭空间关联可在“空间管理”中维护。</p></div><footer class="hs-dialog-footer"><button class="secondary" type="button" data-dialog-close>取消</button><button type="submit">创建空间</button></footer></form></dialog>`;
    this.root.append(wrap);
    this.planDialog = wrap.querySelector("#home3dPlanDialog");
    this.planForm = wrap.querySelector("#home3dPlanForm");
    this.planFile = wrap.querySelector("#home3dPlanFile");
    this.planWidth = wrap.querySelector("#home3dPlanWidth");
    this.planPreview = wrap.querySelector("#home3dPlanPreview");
    this.recognizeChoice = wrap.querySelector("#home3dRecognize");
    this.roomDialog = wrap.querySelector("#home3dRoomDialog");
    this.roomForm = wrap.querySelector("#home3dRoomForm");
    this.roomSpace = wrap.querySelector("#home3dSpace");
    this.roomName = wrap.querySelector("#home3dRoomName");
    this.roomMethod = wrap.querySelector("#home3dRoomMethod");
    this.roomWidth = wrap.querySelector("#home3dRoomWidth");
    this.roomDepth = wrap.querySelector("#home3dRoomDepth");
    this.roomDimensions = wrap.querySelector("#home3dRoomDimensions");
    this.planFile.onchange = () => {
      if (this.previewURL) URL.revokeObjectURL(this.previewURL);
      this.previewURL = this.planFile.files[0]
        ? URL.createObjectURL(this.planFile.files[0])
        : null;
      this.planPreview.hidden = !this.previewURL;
      if (this.previewURL) this.planPreview.src = this.previewURL;
    };
    this.planDialog.addEventListener("close", () => {
      if (this.previewURL) URL.revokeObjectURL(this.previewURL);
    });
    this.planForm.onsubmit = (e) => {
      e.preventDefault();
      this.submitPlan();
    };
    this.roomForm.onsubmit = (e) => {
      e.preventDefault();
      this.submitRoom();
    };
    this.roomMethod.onchange = () =>
      (this.roomDimensions.hidden = this.roomMethod.value === "draw");
    this.roomSpace.onchange = () => this.applyHaRoomName(this.roomName,this.roomSpace.value);
  }
  async getVisualConsent({purpose="定位参考照片",roomName="所选空间",photoCount=1,includesFloorPlan=true,modelLabel,capturedAt,confirmedPhotoLinkCount}={}) {
    const count=Number.isInteger(photoCount)&&photoCount>=0?photoCount:1;
    const frame=purpose.includes("画面"),date=new Date(capturedAt);
    const frozenAt=capturedAt!==undefined&&capturedAt!==null&&!Number.isNaN(date.getTime())?date.toLocaleString():"时间未提供";
    const source=frame?"当前摄像头画面（冻结时间："+frozenAt+"），以及额外 "+count+" 张历史参考照片":count+" 张参考照片";
    const confirmed=Number.isSafeInteger(confirmedPhotoLinkCount)&&confirmedPhotoLinkCount>0?"本次还会用临时编号发送 "+confirmedPhotoLinkCount+" 个已确认照片标记及其画面位置，辅助辨认；这些不是三维坐标。":"";
    const plan=includesFloorPlan?"，以及当前户型图":"（本次不发送户型图）";
    return HomeUI.confirm({title:"允许本次"+purpose+"？",message:roomName+"：本次将发送"+source+plan+"，以及任务所需的空间/设备描述，到"+(modelLabel?"当前模型“"+modelLabel+"”":"当前已配置的视觉模型")+"；若配置为云端，将离开本机。不发送 HA 凭据或真实设备标识。仅同意本次，不会自动重试或授予以后分析权限。"+confirmed,action:"同意本次发送",cancel:"取消"});
  }
  async initialize() {
    if (this.initialized) return;
    this.initialized = true;
    const analyticsStarted=Date.now(),analyticsAttempt=this.analyticsCall?.('beginEvent','scene',{render_mode:this.scene?.flat?'flat':'webgl',wait_ms:15000});
    let analyticsSettled=false;
    try {
      // The saved floor plan can paint while live device metadata is pending.
      // Settle the catalog immediately so a layout failure cannot leave an
      // unhandled rejection; no cached state is promoted to control authority.
      const catalogResult = this.api("/api/home3d/catalog").then(
        value => ({ status: "fulfilled", value }),
        reason => ({ status: "rejected", reason }),
      );
      const results = [{ status: "fulfilled", value: await this.api("/api/home3d/layout") }];
      this.previewInfo = results[0].value.preview || null;
      this.layout = G.validate(results[0].value);
      if (this.layout.plan && !this.layout.rooms.length) this.showPlan = true;
      this.saved = clone(this.layout);
      this.semanticReview.refresh();
      this.render(true);
      this.status("布局已载入，正在同步设备状态…");
      // Give the browser a complete paint before projecting the live catalog.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // First layout paint only: not a claim that all textures or HA are ready.
      if(analyticsAttempt){this.analyticsCall?.('finish',analyticsAttempt,{outcome:this.scene?.flat?'degraded':'success',render_mode:this.scene?.flat?'flat':'webgl',duration_ms:Date.now()-analyticsStarted});analyticsSettled=true;}else if(!this.scene?.flat)this.trackProduct?.('scene_ready',{duration_ms:Date.now()-analyticsStarted});
      results[1] = await catalogResult;
      if (results[1].status === "fulfilled") this.catalogSource=observeCatalog(results[1].value);
      else this.catalogSource=failObservation(this.catalogSource);
      this.catalog=displayCatalog(this.catalogSource);
      const connection=this.el("connection"),connectionLabel=observationLabel(this.catalog,{live:this.eventLive===true});
    if(connection.textContent!==connectionLabel)connection.textContent=connectionLabel;
      // Build device pins and auto-placement from the first trusted catalog,
      // keeping the camera fit and any layout edits made during the read.
      if(this.pendingProperties){
        this.renderScene();this.renderSpaces();this.renderLabels();this.renderButtons();
      }else this.render();
      if(this.previewInfo)this.setupRoomPreview();
      else {this.experience=new RoomExperience(this);await this.experience.initialize();this.familyNavigationInitialize?.();}
      this.connect();
      this.status(
        results[1].status === "rejected"
          ? "布局已载入，HA 暂不可用；仍可编辑布局。"
          : this.scene?.flat
            ? "平面兼容视图 · 开启图形加速可使用 3D。"
            : this.layout.rooms.length
              ? "点击灯光、风扇标记直接开关；其他设备就地操作，更多调节查看详情。未定位设备以示意位置展示。"
              : this.layout.plan
                ? "底图已载入，点击“识别空间”生成轮廓，或在底图属性中手动描绘。"
                : "从户型图或 HA 空间开始建立布局。",
      );
      await this.restoreRoomPartitionPending?.();

    } catch (e) {
      if(analyticsAttempt&&!analyticsSettled){this.analyticsCall?.('error',analyticsAttempt,{error_code:'RESOURCE_LOAD_FAILED',severity:'blocking'});this.analyticsCall?.('finish',analyticsAttempt,{outcome:'failure',duration_ms:Date.now()-analyticsStarted});}else if(!analyticsAttempt)this.trackProduct?.('scene_error',{reason:'load'});
      this.initialized = false;
      this.status(e.message, true);
    }
  }

  setupRoomPreview() {
    const info=this.previewInfo;
    this.root.querySelector('.h3-brand strong').textContent=(this.layout.rooms[0]?.name||'家庭空间')+' · 空间参考预览';
    this.root.dataset.referencePreview='true';
    for(const key of ['edit','addObject','import','more','roomPhotos','findDevice','schemes'])this.el(key).hidden=true;
    const button=document.createElement('button');button.textContent='查看实景照片';
    const dialog=document.createElement('dialog');dialog.className='hs-dialog';
    dialog.innerHTML='<form method="dialog" class="hs-dialog-layout"><header class="hs-dialog-header"><h2>空间实景参考</h2></header><div class="hs-dialog-body"><p>这张已有照片用于识别家具外观和大致位置；不是实时画面。尺寸和遮挡区域仍为估计。</p><img alt="用于生成空间布置的已有实景照片" style="width:100%;border-radius:12px"></div><footer class="hs-dialog-footer"><button type="button">返回空间</button></footer></form>';
    if(/^[a-f0-9-]{36}$/.test(info.referenceImageId||''))dialog.querySelector('img').src='/api/home3d/image/'+info.referenceImageId;
    document.body.append(dialog);dialog.querySelector('button').onclick=()=>HomeUI.close(dialog);
    button.onclick=()=>HomeUI.open(dialog);this.root.querySelector('.h3-actions').prepend(button);
    const note=document.createElement('div');note.className='h3-reconstruction-note';
    note.textContent='预览方案 · 1 张实景照片 + 已有户型 + '+this.catalog.devices.length+' 个设备实体。家具尺寸与设备位置为估计，原布局未改动。';
    this.root.querySelector('.h3-toolbar').after(note);
    const understanding=document.createElement('button');understanding.textContent='空间理解';understanding.onclick=()=>this.openWorldReview();this.root.querySelector('.h3-actions').prepend(understanding);
    const controls=document.createElement('button');controls.textContent='设备 · '+this.catalog.devices.length;
    controls.onclick=()=>this.select({type:'room',id:this.layout.rooms[0].id});
    this.root.querySelector('.h3-actions').prepend(controls);
    const photoButton=document.createElement('button');photoButton.textContent='实景操作';
    photoButton.setAttribute('aria-pressed','false');
    const photo=document.createElement('div');photo.className='h3-photo-control';photo.hidden=true;
    const image=document.createElement('img');image.alt='空间已有实景照片，标记位置为估计';image.src=dialog.querySelector('img').src;
    photo.append(image);this.el('scene').parentElement.append(photo);this.photoPinNodes=[];
    const positions=info.photoAnchors||{};
    const shown=new Set();
    for(const d of this.catalog.devices){
      const domain=d.entity_id.split('.')[0];if(shown.has(domain)||!positions[domain])continue;shown.add(domain);
      const node=document.createElement('button');node.type='button';node.className='h3-device-pin';node.innerHTML=pinIcon(domain);
      const [x,y]=positions[domain];if(![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=100))continue;node.style.left=x+'%';node.style.top=y+'%';
      bindDevicePin(node,{activate:()=>this.openControl(d.entity_id),details:()=>this.openControl(d.entity_id)});
      photo.append(node);this.photoPinNodes.push({placement:{entityId:d.entity_id,inferredPosition:true},node});
    }
    this.updatePinStates();
    photoButton.onclick=()=>{
      const active=photo.hidden;photo.hidden=!active;photoButton.textContent=active?'返回 3D':'实景操作';photoButton.setAttribute('aria-pressed',String(active));
      this.el('scene').hidden=active;this.el('labels').hidden=active;this.el('hover').hidden=true;
      this.scene?.setActive(!active && this.active);
      this.status(active?'已有实景照片 · 非实时画面 · 标记位置为估计；可直接操作设备。':'3D 参考布置 · 家具尺寸与位置待校准。');
    };
    const gallery=document.createElement('div');gallery.className='h3-reference-views';
    const chooser=document.createElement('input');chooser.type='file';chooser.accept='image/jpeg,image/png,image/webp';chooser.multiple=true;chooser.hidden=true;
    const upload=document.createElement('button');upload.textContent='补充空间照片';upload.onclick=()=>chooser.click();
    let records=[{id:info.referenceImageId,url:image.src,name:'已有客厅照片'}],selected=info.referenceImageId;
    const renderViews=()=>{
      gallery.replaceChildren();records.forEach((record,index)=>{
        const view=document.createElement('button');view.textContent=index===0?'参考视角 1':'参考视角 '+(index+1);view.setAttribute('aria-pressed',String(selected===record.id));
        view.onclick=()=>{
          selected=record.id;image.src=record.url;dialog.querySelector('img').src=record.url;
          for(const entry of this.photoPinNodes)entry.node.hidden=record.id!==info.referenceImageId;
          if(photo.hidden)photoButton.onclick();
          this.status(index===0?'照片参考视角 · 设备标记位置为估计。':'补充照片已保存 · 此视角尚未定位设备，可从设备列表操作。');renderViews();
        };gallery.append(view);
      });gallery.append(upload,chooser);
    };
    chooser.onchange=async()=>{
      upload.disabled=true;upload.textContent='正在保存照片…';
      try{for(const file of chooser.files){if(file.size>8*1024*1024)throw Error('每张照片不超过 8MB');const result=await this.api('/api/room-preview/photos',{method:'POST',headers:{'Content-Type':file.type},body:file});records=result.photos;}
        note.textContent='预览方案 · '+records.length+' 张参考照片 + 已有户型 + '+this.catalog.devices.length+' 个设备实体。补充视角等待融合定位，原布局未改动。';
        this.status('照片已保存到本机，供后续多视角校准使用。');
      }catch(error){this.status(error.message,true);}finally{upload.disabled=false;upload.textContent='补充空间照片';chooser.value='';renderViews();}
    };
    note.after(gallery);renderViews();
    this.api('/api/room-preview/photos').then(result=>{records=result.photos;renderViews();}).catch(()=>{});
    this.root.querySelector('.h3-actions').prepend(photoButton);
    this.el('savedState').textContent='独立预览 · 原布局保留';
    this.scene?.fit();
  }
  async openWorldReview() {
    if(!this.worldDialog){
      const dialog=document.createElement('dialog');dialog.className='hs-dialog';
      dialog.innerHTML='<form><header class="hs-dialog-header"><h2>空间理解与待核对项</h2></header><div class="hs-dialog-body" data-dialog-body><p class="hs-dialog-error" data-dialog-error role="alert" tabindex="-1" hidden></p><div data-world-body></div></div><footer class="hs-dialog-footer"><button type="button" data-world-close>关闭</button><button type="button" data-world-undo>撤销已核对标记</button><button type="submit" class="hs-primary" data-world-save>记录已核对</button></footer></form>';
      document.body.append(dialog);dialog.querySelector('[data-world-close]').onclick=()=>HomeUI.close(dialog);this.worldDialog=dialog;
    }
    const dialog=this.worldDialog,body=dialog.querySelector('[data-world-body]'),save=dialog.querySelector('[data-world-save]'),undo=dialog.querySelector('[data-world-undo]');
    const render=world=>{
      this.worldSnapshot=world;
      body.innerHTML=`<p>${world.coverage.rooms} 个空间 · ${world.coverage.objects} 件参考物品 · ${world.coverage.devices} 个设备实体</p><p>来源：已有布局、${world.sources.filter(s=>s.kind==='photo').length} 张参考照片、HA 设备资料。核对只记录你已查看布置，不把估计尺寸当作实测，也不改动 HA。</p><p>${world.coverage.unassigned} 个设备归属待核对 · ${world.coverage.stale} 个设备资料过期</p><div class="h3-world-review-list">${world.pending.map(item=>`<label><input type="checkbox" data-world-id="${esc(item.id)}" ${item.canReview?'checked':'disabled'}><span>${esc(item.label)}<small>${esc(item.reason)}</small></span></label>`).join('')||'<p>当前参考布置已核对；新资料改变后会重新提示。</p>'}</div><p class="muted">人员活动和未接入的环境资料保持未知。设备状态是集成回报，不能证明实物动作。</p>`;
      save.disabled=!world.pending.some(item=>item.canReview);undo.hidden=!world.items.some(item=>item.review==='reviewed');
      HomeUI.clean(dialog);
    };
    const submit=async decision=>{
      const world=this.worldSnapshot,ids=decision==='undo'?world.items.filter(i=>i.review==='reviewed').map(i=>i.id):[...body.querySelectorAll('[data-world-id]:checked')].map(i=>i.dataset.worldId);
      if(!ids.length){HomeUI.error(dialog,'请先选择已查看的参考布置');return;}
      HomeUI.error(dialog,'');HomeUI.busy(dialog,true);
      try{render(await this.api('/api/room-preview/world/review',{method:'POST',body:JSON.stringify({ids,decision,revision:world.revision,generatedAt:world.generatedAt})}));this.status(decision==='undo'?'已撤销核对标记，参考布置仍保留。':'核对结果已记录；估计尺寸仍标为估计。');}
      catch(error){HomeUI.busy(dialog,false);HomeUI.error(dialog,error.message);}finally{HomeUI.busy(dialog,false);save.disabled=!this.worldSnapshot.pending.some(item=>item.canReview);undo.hidden=!this.worldSnapshot.items.some(item=>item.review==='reviewed');}
    };
    dialog.querySelector('form').onsubmit=event=>{event.preventDefault();submit('reviewed');};undo.onclick=()=>submit('undo');
    HomeUI.error(dialog,'');body.textContent='正在整理空间资料…';save.disabled=true;undo.hidden=true;HomeUI.open(dialog);
    try{render(await this.api('/api/room-preview/world'));}catch(error){body.textContent=error.message;const retry=document.createElement('button');retry.type='button';retry.textContent='重新读取';retry.onclick=()=>this.openWorldReview();body.append(retry);}
  }
  syncViewportLayout() {
    const doc=this.root.ownerDocument,win=doc?.defaultView;
    const workspace=this.root.querySelector?.('.h3-workspace');
    if(!win||!workspace?.getBoundingClientRect||!this.root.style?.setProperty)return;
    if(!this.viewportLayout){
      const state=this.viewportLayout={frame:0};
      state.schedule=()=>{
        if(state.frame)return;
        state.frame=win.requestAnimationFrame(()=>{state.frame=0;this.syncViewportLayout();});
      };
      win.addEventListener('resize',state.schedule,{passive:true});
      win.visualViewport?.addEventListener('resize',state.schedule,{passive:true});
      win.visualViewport?.addEventListener('scroll',state.schedule,{passive:true});
      if(win.ResizeObserver){
        state.observer=new win.ResizeObserver(state.schedule);
        for(const node of [doc.querySelector('#familyNavigation'),doc.querySelector('.side')])if(node)state.observer.observe(node);
      }
    }
    const viewport=win.visualViewport,height=viewport?.height||win.innerHeight,offset=viewport?.offsetTop||0;
    const previous=this.viewportLayout;
    if(previous.height!==height){this.root.style.setProperty('--h3-visible-height',height+'px');previous.height=height;}
    if(previous.offset!==offset){this.root.style.setProperty('--h3-visible-top',offset+'px');previous.offset=offset;}
    const immersive=this.root.dataset.immersive==='true',top=workspace.getBoundingClientRect().top;
    let bottom=offset+height;
    const nav=doc.querySelector('.side');
    if(!immersive&&win.innerWidth<=720&&nav){
      const rect=nav.getBoundingClientRect();
      if(rect.height>0&&rect.width>0&&rect.top<bottom&&rect.bottom>offset)bottom=Math.min(bottom,rect.top-8);
    }
    // The toolbar/status are inside this budget; the stage consumes the remaining flex space.
    const available=immersive?height-20:bottom-top-8;
    const rounded=Math.round(available);
    if(available>0&&previous.available!==rounded){this.root.style.setProperty('--h3-workspace-height',rounded+'px');previous.available=rounded;}
  }
  setImmersive(active, fallback = false) {
    if (active && fallback && !this.fallbackImmersive) {
      this.previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    if (!active && this.fallbackImmersive)
      document.body.style.overflow = this.previousBodyOverflow || "";
    this.fallbackImmersive = active && fallback;
    this.root.dataset.immersive = String(active);
    this.root.classList.toggle("h3-immersive-fallback", this.fallbackImmersive);
    this.el("immersive").textContent = this.root.dataset.unifiedToolbar==='true' ? (active ? "↙" : "⛶") : (active ? "退出沉浸" : "沉浸视图");
    this.el("immersive").title=active?"退出沉浸视图":"进入沉浸视图";
    this.el("immersive").setAttribute(
      "aria-label",
      this.familyNavigationBound ? (active ? "退出沉浸视图" : "进入沉浸视图") : (active ? "退出 3D 沉浸视图" : "进入 3D 沉浸视图"),
    );
    this.syncViewportLayout();
    const win=this.root.ownerDocument?.defaultView;
    if(win?.requestAnimationFrame){
      if(this.immersiveLayoutFrame)win.cancelAnimationFrame(this.immersiveLayoutFrame);
      this.immersiveLayoutFrame=win.requestAnimationFrame(()=>{
        this.immersiveLayoutFrame=0;
        const rect=this.el('scene')?.getBoundingClientRect();
        if(rect&&this.scene?.resizeViewport)this.scene.resizeViewport(rect,{reframe:true});
        else this.scene?.fit();
      });
    }else this.scene?.fit();
    if (!active) this.el("immersive").focus();
  }
  setActive(active) {
    if(Boolean(active)!==this.active)this.partitionEditor?.contextChanged?.();
    if(!active)this.navigationMap?.setVisible(false);
    if(!active&&this.positionPicking)this.setPositionPicking?.(false,{announce:false});
    if(!active)this.televisionPlayer?.stop();
    if(!active)this.cancelPlanDetection();
    if(this.active!==active)this.deviceChanges?.reset();
    if(!active)this.rotationControl?.abort();
    if (!active) this.clearLightPreview();
    if (!active) this.objectDialog?.close?.({restoreFocus:false});
    if (!active && this.fallbackImmersive) this.setImmersive(false);
    this.active = active;
    if(!active){this.workspaceRectCache?.dispose?.();this.workspaceRectCache=null;}
    if(!active)this.layoutSchemes?.suspend();
    if(!active)this.layoutImport?.close();
    else this.layoutSchemes?.resume();
    this.rotationControl?.sync();
    this.projectCatalog();
    this.scene?.setActive(active && !document.hidden,{preserveInterior:active && document.hidden});
    this.experience?.setActive(active);
    if(!this.experience)this.cameraSpatial?.setActive(active);
    if (active) {
      this.initialize();
      this.connect();
      clearInterval(this.observationTimer);
      this.observationTimer=setInterval(()=>{if(!document.hidden)this.projectCatalog();},1000);
      clearInterval(this.timer);
      this.timer = setInterval(() => {
        if (!document.hidden) this.refresh(false);
      }, 20000);
    } else {
      clearInterval(this.observationTimer);
      clearInterval(this.timer);
      this.events?.close();
      this.events = null;
      this.el("hover").hidden = true;
    }
  }
  connect() {
    if (!this.active || document.hidden || this.events) return;
    this.events = new EventSource("/api/home3d/events");
    this.events.onmessage = (e) => {
      try {
        const event = JSON.parse(e.data);
        if (event.type === "connected") {
          this.deviceChanges?.reset();
          this.eventLive=event.live===true;this.projectCatalog();this.experience?.context?.invalidate();
        }
        if (event.type === "device") this.updateDevice(event.device);
        if(event.type==="context")this.experience?.context?.invalidate();
      } catch {}
    };
    this.events.onerror = () => {this.eventLive=false;this.projectCatalog();this.experience?.context?.fail();};
  }
  setupLightingAppearance() {
    this.lightingAppearance={strength:1,warmth:0};
    try{const saved=JSON.parse(localStorage.getItem('homesense.3d.lighting'));if(saved&&typeof saved==='object'&&!Array.isArray(saved)&&Object.keys(saved).every(key=>['strength','warmth'].includes(key))&&Number.isFinite(saved.strength)&&saved.strength>=.25&&saved.strength<=2.5&&Number.isFinite(saved.warmth)&&Math.abs(saved.warmth)<=1)this.lightingAppearance={strength:saved.strength,warmth:saved.warmth};}catch{}
    this.scene?.setLightingAppearance?.(this.lightingAppearance);
    const button=document.createElement('button');button.type='button';button.dataset.h3='lightingAppearance';button.textContent='调光';button.setAttribute('aria-label','调整场景光照');button.disabled=typeof this.scene?.setLightingAppearance!=='function';
    this.root.querySelector('.h3-camera-tools').insertBefore(button,this.el('daylight'));button.onclick=()=>this.openLightingAppearance();
  }
  openLightingAppearance() {
    let dialog=this.lightingDialog;
    if(!dialog){
      dialog=document.createElement('dialog');dialog.className='hs-dialog hs-task-dialog h3-lighting-dialog';dialog.setAttribute('data-guard-changes','false');dialog.setAttribute('aria-label','场景光照');
      dialog.innerHTML='<div class="hs-dialog-header"><h2>场景光照</h2><button type="button" data-lighting-close aria-label="关闭光照调节">×</button></div><div class="hs-dialog-body"><p>调整当前3D画面的明暗与冷暖，拖动即时生效。</p><label class="h3-lighting-adjust">光照强度<output data-lighting-strength-output></output><input type="range" data-lighting-strength min="25" max="250" step="5" aria-label="场景光照强度"></label><label class="h3-lighting-adjust">冷暖色调<output data-lighting-warmth-output></output><input type="range" data-lighting-warmth min="-100" max="100" step="5" aria-label="场景冷暖色调"></label><div class="h3-lighting-tone-labels"><span>偏冷</span><span>中性</span><span>偏暖</span></div><p data-lighting-save-status role="status">偏好自动保存在当前浏览器，不改变实际灯具。</p></div><footer class="hs-dialog-footer"><button type="button" data-lighting-reset>恢复默认</button><button type="button" class="primary" data-lighting-close>完成</button></footer>';
      const sync=()=>{
        const {strength,warmth}=this.lightingAppearance;
        dialog.querySelector('[data-lighting-strength]').value=String(Math.round(strength*100));dialog.querySelector('[data-lighting-warmth]').value=String(Math.round(warmth*100));
        dialog.querySelector('[data-lighting-strength-output]').textContent=Math.round(strength*100)+'%';dialog.querySelector('[data-lighting-warmth-output]').textContent=warmth===0?'中性':(warmth>0?'偏暖 ':'偏冷 ')+Math.round(Math.abs(warmth)*100);
      };
      const apply=()=>{
        this.scene?.setLightingAppearance?.(this.lightingAppearance);sync();
        try{localStorage.setItem('homesense.3d.lighting',JSON.stringify(this.lightingAppearance));dialog.querySelector('[data-lighting-save-status]').textContent='已保存到当前浏览器，不改变实际灯具。';}catch{dialog.querySelector('[data-lighting-save-status]').textContent='效果已生效，浏览器未能保存；刷新后会恢复默认。';}
      };
      dialog.querySelector('[data-lighting-strength]').oninput=event=>{this.lightingAppearance={...this.lightingAppearance,strength:Number(event.target.value)/100};apply();};
      dialog.querySelector('[data-lighting-warmth]').oninput=event=>{this.lightingAppearance={...this.lightingAppearance,warmth:Number(event.target.value)/100};apply();};
      dialog.querySelector('[data-lighting-reset]').onclick=()=>{this.lightingAppearance={strength:1,warmth:0};apply();};
      dialog.querySelectorAll('[data-lighting-close]').forEach(node=>node.onclick=()=>HomeUI.close(dialog));dialog.addEventListener('close',()=>{this.root.dataset.lightAdjusting='false';});dialog.syncLighting=sync;this.lightingDialog=dialog;document.body.append(dialog);
    }
    if(this.scene?.cb)this.scene.cb.lightingDialog=dialog;
    this.root.dataset.lightAdjusting='true';
    dialog.syncLighting();HomeUI.open(dialog,this.el('lightingAppearance'));
  }
  openPerformanceDiagnostics() {
    if(!this.scene?.getPerformanceSummary){this.status('当前视图暂不支持性能记录。',true);return;}
    let dialog=this.performanceDialog;
    if(!dialog){
      dialog=document.createElement('dialog');dialog.className='hs-dialog hs-task-dialog';dialog.setAttribute('aria-label','卡顿诊断');
      dialog.innerHTML='<div class="hs-dialog-header"><h2>卡顿诊断</h2><button type="button" data-perf-close aria-label="关闭卡顿诊断">×</button></div><div class="hs-dialog-body"><p>仅在本机记录最近一次操作的耗时，不包含设备标识、画面或网络地址。</p><p data-perf-state role="status"></p><p data-perf-hint></p><p data-perf-copy-state role="status"></p><label>可复制的诊断报告<textarea data-perf-report readonly rows="14" style="display:block;width:100%;max-width:100%;box-sizing:border-box;font-size:13px" spellcheck="false"></textarea></label><p>开始记录后，连续拖动视角、双指缩放几秒，等卡顿出现，再点工具栏中的“卡顿诊断”查看报告（浏览时在“更多”里）。也可记录设备操作。</p></div><footer class="hs-dialog-footer"><button type="button" data-perf-copy>复制报告</button><button type="button" data-perf-read>刷新报告</button><button type="button" data-perf-start class="hs-primary">开始记录并返回3D</button><button type="button" data-perf-close>关闭</button></footer>';
      document.body.append(dialog);this.performanceDialog=dialog;
      for(const button of dialog.querySelectorAll('[data-perf-close]'))button.onclick=()=>HomeUI.close(dialog);
      dialog.querySelector('[data-perf-start]').onclick=()=>{if(this.scene?.active===false){this.renderPerformanceDiagnostics();return;}this.scene?.startPerformanceCapture?.({restart:true});this.performanceOperation=null;HomeUI.close(dialog);this.status('正在本机记录，请拖动、缩放几秒后再点工具栏中的卡顿诊断（浏览时在更多里）。');};
      dialog.querySelector('[data-perf-read]').onclick=()=>this.renderPerformanceDiagnostics();
      dialog.querySelector('[data-perf-copy]').onclick=()=>this.copyPerformanceReport();
    }
    this.renderPerformanceDiagnostics();HomeUI.open(dialog,this.el('performance'));
  }
  async copyPerformanceReport() {
    const dialog=this.performanceDialog,area=dialog?.querySelector('[data-perf-report]'),state=dialog?.querySelector('[data-perf-copy-state]');
    if(!area||!state)return false;
    const text=String(area.value||'');
    if(!text){state.textContent='暂无报告，请先开始记录。';return false;}
    try {if(typeof globalThis.navigator?.clipboard?.writeText==='function'){await globalThis.navigator.clipboard.writeText(text);state.textContent='报告已复制，仅保存到本机剪贴板。';return true;}}catch{}
    area.focus?.();area.select?.();area.setSelectionRange?.(0,text.length);
    try {if((dialog.ownerDocument||document).execCommand?.('copy')){state.textContent='报告已复制，仅保存到本机剪贴板。';return true;}}catch{}
    state.textContent='自动复制未成功，报告已选中，请长按文本选择“复制”。';return false;
  }
  renderPerformanceDiagnostics() {
    const dialog=this.performanceDialog,summary=this.scene?.getPerformanceSummary?.();if(!dialog||!summary)return;
    dialog.querySelector('[data-perf-state]').textContent=summary.status==='idle'?'尚无操作记录。':summary.status==='recording'?'正在记录；打开诊断时会暂停被遮挡的3D绘制。':'最近一次记录已完成。';
    const canRecord=this.scene?.active!==false;dialog.querySelector('[data-perf-start]').disabled=!canRecord;dialog.querySelector('[data-perf-hint]').textContent=canRecord?'拖动或双指缩放后，点工具栏中的卡顿诊断返回（浏览时在更多里）。':'当前3D画面未运行，请先切回3D再开始记录；已有报告仍可复制。';
    const names={catalogProjectionMs:'设备同步投影总耗时（毫秒）',catalogFilterMs:'设备目录整理（毫秒）',deviceProjectionMs:'设备模型更新（毫秒）',catalogDomMs:'设备界面更新（毫秒）',activeFrameGapMs:'连续活动帧回调间隔（毫秒）',activeRenderGapMs:'连续活动绘制间隔（毫秒）',inputFrameGapMs:'连续拖动缩放帧回调间隔（毫秒）',inputRenderGapMs:'连续拖动缩放绘制间隔（毫秒）',programs:'着色器程序数',longTaskMs:'主线程长任务（毫秒）',renderGapMs:'全程绘制间隔（毫秒，含静止和弹窗等待）',frameGapMs:'全程帧回调间隔（毫秒，含等待）',updateMs:'场景更新（毫秒）',lightingMs:'灯光计算（毫秒）',shadowMs:'阴影计算（毫秒）',renderMs:'画面绘制提交（毫秒）',labelsMs:'标签投影（毫秒）',drawCalls:'绘制调用数',triangles:'三角形数'};
    const lines=['本机卡顿诊断','记录状态：'+({idle:'尚未记录',recording:'记录中',complete:'已完成'}[summary.status]||'未知'),'记录时长：'+Math.round(summary.durationMs||0)+' 毫秒','采样数：'+(summary.samples||0)+'，绘制帧：'+(summary.renderedFrames||0)];
    if(this.performanceOperation){const op=this.performanceOperation;lines.push('控制等待：'+(op.durationMs===null?'尚未结束':Math.round(op.durationMs)+' 毫秒')+'，收到状态更新：'+op.updates);}
    for(const [key,value] of Object.entries(summary.metrics||{})){if(!value){lines.push((names[key]||key)+'：暂无样本');continue;}lines.push((names[key]||key)+'：中位 '+Number(value.p50||0).toFixed(2)+' / P95 '+Number(value.p95||0).toFixed(2)+' / 最大 '+Number(value.max||0).toFixed(2));}
    if(summary.counters){
      lines.push('诊断版本：4','分段采样数：'+JSON.stringify(summary.phases||{}),'主线程长任务：'+(summary.longTasksSupported?String(summary.longTaskCount||0)+' 次':'当前浏览器不支持采集'),'GPU完成耗时：未测量');
      const counters={deviceEvents:'设备事件数',deviceRebuilds:'设备模型重建数',resizeViewportCalls:'视口更新调用',pickCalls:'场景拾取',pixelRatioChanges:'绘制比例切换',drawingBufferResetCalls:'绘图缓冲尺寸重设调用',drawingBufferSizeChanges:'绘图缓冲实际尺寸改变',workspaceRectMeasures:'绘制帧中的界面遮挡测量'};
      for(const [key,label]of Object.entries(counters))if(Number.isSafeInteger(summary.counters[key])&&summary.counters[key]>=0)lines.push(label+'：'+summary.counters[key]);
    }
    for(const [key,label]of [['shadowUpdate','更新阴影的绘制帧'],['noShadowUpdate','复用阴影的绘制帧']]){
      const group=summary.groups?.[key];if(!group)continue;
      lines.push(label+'：'+(group.renderedFrames||0)+'，提交P95 '+Number(group.renderMs?.p95||0).toFixed(2)+' 毫秒，绘制间隔P95 '+Number(group.renderGapMs?.p95||0).toFixed(2)+' 毫秒');
    }
    lines.push('阴影更新次数：'+(summary.shadowUpdates||0),'活动原因计数：'+JSON.stringify(summary.reasons||{}),'渲染配置：'+JSON.stringify(summary.budget||{}),'注：绘制提交耗时包含浏览器与驱动调用，不能直接当成精确GPU耗时；空闲帧间隔不是卡顿结论。');
    dialog.querySelector('[data-perf-report]').value=lines.join('\n');
  }
  async refresh(feedback = true) {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const incoming = await this.api("/api/home3d/catalog");
      if(incoming.sourceRevision!==this.catalogSource.sourceRevision){this.pendingDeviceObservations=null;this.deviceFeedback?.clear();this.deviceChanges?.reset();if(this.catalogSource.sourceRevision)globalThis.dispatchEvent?.(new CustomEvent("homesense-media-context-reset"));this.objectDialog?.close?.({restoreFocus:false});if(this.catalogSource.sourceRevision)this.experience?.context?.fail();}
      this.catalogSource=observeCatalog(incoming,{previous:this.catalogSource});
      if(this.active!==false&&!document.hidden){this.projectCatalog();this.renderDeviceResult?.();}
      this.experience?.context?.invalidate();
      if (feedback || this.statusSource === "catalog") this.status("设备状态已同步。", false, "catalog");
    } catch (e) {
      if (e.name === "AbortError") return;
      this.catalogSource=failObservation(this.catalogSource);if(this.active!==false&&!document.hidden)this.projectCatalog();
      if (feedback || !this.statusError || this.statusSource === "catalog")
        this.status((e.code === "REQUEST_TIMEOUT" ? "设备状态读取超时" : "设备状态读取失败") + "，旧值仅供参考，当前状态待确认。可从更多操作重试同步设备状态。", true, "catalog");
    } finally {
      this.refreshing = false;
    }
  }
  scheduleDeviceProjection() {
    if(this.active===false || document.hidden)return;
    if(typeof requestAnimationFrame!=='function'){this.projectCatalog();return;}
    if(this.deviceProjectionFrame!=null)return;
    this.deviceProjectionFrame=requestAnimationFrame(()=>{this.deviceProjectionFrame=null;if(this.active!==false&&!document.hidden)this.projectCatalog();});
  }
  projectCatalog() {
    if(this.deviceProjectionFrame!=null){cancelAnimationFrame(this.deviceProjectionFrame);this.deviceProjectionFrame=null;}
    const pending=this.pendingDeviceObservations;
    this.pendingDeviceObservations=null;
    const scene=this.scene,measuring=scene?.isPerformanceCaptureActive?.()===true;
    const started=measuring?scene.performanceClock():0,costs={};
    const timed=(key,work)=>{if(!measuring)return work();const at=scene.performanceClock();try{return work();}finally{costs[key]=(costs[key]||0)+Math.max(0,scene.performanceClock()-at);}};
    try {
    timed('catalogFilterMs',()=>{
    if(this.cameraSpatialSource!==this.catalogSource?.sourceRevision){this.cameraSpatialSource=this.catalogSource?.sourceRevision;this.cameraSpatial?.invalidate();}
    this.experience?.context?.tick();
    this.catalog=displayCatalog(this.catalogSource);
    const connection=this.el("connection"),connectionLabel=observationLabel(this.catalog,{live:this.eventLive===true});
    if(connection.textContent!==connectionLabel)connection.textContent=connectionLabel;
    if(!this.scene?.layout)return;
    // Sources are immutable observations. Stable clock ticks still project expiry,
    // busy state and feedback, but need not stringify every device attribute again.
    const projectionState=JSON.stringify({devices:this.catalog.devices.map(device=>[device.state,device.available]),spaces:this.catalog.spaces.map(space=>space.occupancy)});
    const cached=this.catalogFingerprintCache;
    const fingerprint=cached?.source===this.catalogSource&&cached.state===projectionState?cached.value:
      JSON.stringify({devices:this.catalog.devices.map(device=>[device.entity_id,device.state,device.available,device.attributes]),spaces:this.catalog.spaces.map(space=>[space.id,space.occupancy])});
    this.catalogFingerprintCache={source:this.catalogSource,state:projectionState,value:fingerprint};

    });
    if(!this.scene?.layout)return;
    const changed=this.catalogFingerprintCache.value!==this.visualStateFingerprint;this.visualStateFingerprint=this.catalogFingerprintCache.value;
    timed('catalogDomMs',()=>{
    if (this.lightPreviewId) {
      const light=this.catalog.devices.find(device=>device.entity_id===this.lightPreviewId);
      if (!light || light.available===false || !['on','off'].includes(light.state)) this.clearLightPreview();
    }
    this.updatePinStates();this.refreshRoomSummaries?.();this.updateInlineStates();});if(!changed){timed('deviceProjectionMs',()=>this.scene.refreshObservations?.(this.catalog,{invalidate:false}));return;}
    timed('catalogDomMs',()=>this.experience?.updateStates());timed('deviceProjectionMs',()=>this.scene?.updateDevices(this.catalog));
    timed('catalogDomMs',()=>{
    if(this.lightPreviewId&&this.scene?.lightingPreviewId!==this.lightPreviewId)this.clearLightPreview();
    this.syncLightEditorState?.();
    if(!this.edit&&this.selected&&this.selected.type!=='catalog'&&!this.el("properties").contains(document.activeElement)){
      const unchanged=this.selected.type==='device'&&typeof this.deviceInspectorKey==='function'&&this.inspectorFingerprint===this.deviceInspectorKey(this.selected.id);
      if(!unchanged)this.renderProperties();
    }
    });
    } finally {
      try {
      if(pending?.size){
        const current=new Map(this.catalog.devices.map(device=>[device.entity_id,device]));
        for(const id of pending){const device=current.get(id);if(device)this.onDevice?.(device,{sourceRevision:this.catalogSource?.sourceRevision,sourceReady:this.catalog?.sourceReady===true&&this.catalog?.stateObservation?.status!=='stale'});}
        this.renderDeviceResult?.();
      }
      } finally {if(measuring){for(const [key,ms]of Object.entries(costs))scene.recordPerformanceWork(key,ms);scene.recordPerformanceWork('catalogProjectionMs',Math.max(0,scene.performanceClock()-started));}}
    }
  }
  updateDevice(d) {
    if (!d?.entity_id || !supported.has(d.entity_id.split(".")[0])) return;
    if(!this.catalogSource.devices.some(device=>device.entity_id===d.entity_id))return;
    this.scene?.countPerformance?.('deviceEvents');
    if(this.performanceOperation&&this.scene?.isPerformanceCaptureActive?.())this.performanceOperation.updates++;
    this.catalogSource=observeDevice(this.catalogSource,d);
    // Source observations are authoritative immediately; only their expensive
    // visual projection is coalesced. The set is bounded by catalog membership.
    (this.pendingDeviceObservations ||= new Set()).add(d.entity_id);
    this.scheduleDeviceProjection();
  }
  commit(next, message = "布局已修改，记得保存。", {deferRender=false,analyticsReset=false} = {}) {
    if(this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved'){this.status('布局已保存但定位同步尚未完成，请先重试定位同步。',true);return false;}
    try {
      const validated = G.validate(next);
      this.pendingProperties = false;
      this.undo.push(clone(this.layout));
      if (this.undo.length > 40) this.undo.shift();
      this.redo = [];
      this.layout = validated;
      if(analyticsReset)this.recordEditReversal?.();else this.analyticsEditReversals=0;
      if (!deferRender) this.render();
      this.status(message);
      return true;
    } catch (e) {
      this.renderScene();
      this.renderProperties();
      this.status(e.message, true);
      return false;
    }
  }
  history(direction) {
    if(this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved'){this.status('请先完成定位同步，再继续撤销或重做。',true);return;}
    if(this.drawing){if(direction<0)this.backDrawing();return;}
    this.rotationControl?.abort();
    const from = direction < 0 ? this.undo : this.redo,
      to = direction < 0 ? this.redo : this.undo;
    if (!from.length) return;
    if(this.partitionReanchors?.canRestoreHistory?.(from.at(-1))===false){this.status('这次分区已保存并保留摄像头校准，不能直接撤回旧轮廓；请重新划分并核对摄像头定位。',true);return;}
    to.push(clone(this.layout));
    this.pendingProperties = false;
    this.layout = from.pop();
    if(direction<0)this.recordEditReversal?.();else this.analyticsEditReversals=0;
    this.drawing = null;
    this.scene?.setDraft([]);
    this.render();
    this.status(direction < 0 ? "已撤销布局修改。" : "已重做布局修改。");
  }
  render(fit = false) {
    this.renderScene(fit);
    this.renderSpaces();
    this.renderProperties();
    this.renderButtons();
    this.el("empty").hidden = Boolean(
      this.layout.rooms.length || this.layout.plan || this.drawing,
    );
    this.renderLabels();
    const familyApplying=this.familyApplying;this.familyApplying=true;
    try{this.experience?.reconcileLayout();}finally{this.familyApplying=familyApplying;}
    this.familyModelChanged?.();
  }
  visibleDevices() {
    const rows=displayPlacements(this.layout, this.catalog, { showAux: this.showAux, editing: this.edit, role: G.displayRole, autoPlace: G.autoPlace });
    const represented=this.edit?new Set():boundFridgeEntities(this.layout,this.catalog);return rows.filter(p=>!represented.has(p.entityId));
  }
  setAux(value) {
    const blocked=this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave();
    if(blocked||this.busy||this.pendingProperties&&!this.applyProperties()){
      const checkbox=this.el('properties').querySelector('[data-show-aux]');if(checkbox)checkbox.checked=Boolean(this.showAux);
      return false;
    }
    this.showAux = value;
    this.catalogLimit = 40;
    this.el("aux").setAttribute("aria-pressed", String(value));
    this.render();
    this.status(
      value
        ? "辅助实体已显示，仅改变视图。"
        : "已收起辅助实体；手动标记为常显的实体仍保留。",
    );
  }
  updateHouseholdContext(context, {stale=false,syncScene=true}={}) {
    this.householdState=context;this.householdStale=stale;
    const observedRooms=(context?.rooms||[]).filter(observed=>{
      const saved=this.saved?.rooms?.find(room=>room.id===observed.id);
      const current=this.layout?.rooms?.find(room=>room.id===observed.id);
      return saved&&current&&saved.spaceId===observed.spaceId&&current.spaceId===observed.spaceId;
    });
    const rooms=cameraPresenceRooms(observedRooms,this.layout,this.cameraSpatial?.snapshot,{trusted:this.cameraSpatial?.snapshotCatalogRevision===this.catalogSource?.sourceRevision,now:Date.now()});
    const inactive=stale||this.active===false||Boolean(this.edit)||Boolean(this.dirty)||document.hidden;
    if(syncScene)this.scene?.setHouseholdContext?.(context?{...context,rooms}:null,{stale:inactive,now:Date.now()});
    this.roomObservedRooms=rooms;this.roomObservationInactive=inactive;this.roomObservedRevision=this.catalogSource?.sourceRevision;
    this.refreshRoomSummaries();
    const selected=this.selected?.type==='room'&&this.layout?.rooms?.find(room=>room.id===this.selected.id);
    const status=this.el?.('properties')?.querySelector('[data-presence-status]');
    if(status&&selected){const visual=roomPresence(selected,rooms.find(room=>room.id===selected.id),{stale:inactive,now:Date.now()});status.textContent=visual.kind==='vacant'?'无人':visual.label||'占用待确认';status.dataset.presence=visual.kind;}
  }
  refreshRoomSummaries() {
    const now=Date.now(),groups=laundryGroups(this.catalog?.devices||[]),summaries=new Map();
    const occupancyBySpace=new Map(),ranks={conflict:7,presence:6,motion:5,held:4,pending:3,unknown:2,vacant:1};
    let active=0,pending=0,running=0,lights=0,attention=0,offline=0,unknown=0,needsSync=0;
    for(const room of this.layout?.rooms||[]){
      const visual=roomPresence(room,this.roomObservedRooms?.find(row=>row.id===room.id),{stale:this.roomObservationInactive!==false||this.roomObservedRevision!==this.catalogSource?.sourceRevision,now});
      const devices=roomDeviceSummary(room,this.layout.devices||[],this.catalog?.devices||[],{groups,now});
      const occupancy=visual.kind==='vacant'?'无人':visual.label==='暂无在场信息'?'占用待确认':visual.label;
      const activity=devices.running||devices.lightOn||devices.attention||devices.stale?devices.label:'';
      const label=[occupancy,activity].filter(Boolean).join(' · ');
      summaries.set(room.id,{visual,devices,label});
      const key=room.spaceId||room.id,prior=occupancyBySpace.get(key);
      if(!prior||(ranks[visual.kind]||0)>(ranks[prior]||0))occupancyBySpace.set(key,visual.kind);
      running+=devices.running;lights+=devices.lightOn;attention+=devices.attention;offline+=devices.offline;unknown+=devices.unknown;needsSync+=devices.needsSync;
    }
    for(const kind of occupancyBySpace.values()){if(['presence','motion','held'].includes(kind))active++;if(['unknown','pending','conflict'].includes(kind))pending++;}
    this.roomSummaries=summaries;
    this.roomOverviewLabel=[active?active+'处有活动':'',running?running+'台运行':'',lights?lights+'盏灯亮':'',attention?attention+'项需关注':'',offline?offline+'项离线':'',unknown?unknown+'项状态未知':'',needsSync?'设备状态需同步 '+needsSync+'项':'',pending?'占用待确认 '+pending+'处':''].filter(Boolean).join(' · ')||(summaries.size?'当前无活动报告':'');
    for(const {room,node} of this.labelNodes||[]){
      const row=summaries.get(room.id);if(!row)continue;
      if(node.dataset.presence!==row.visual.kind)node.dataset.presence=row.visual.kind;
      const level=row.devices.attention?'attention':row.devices.running||row.devices.lightOn?'active':'quiet';
      if(node.dataset.activity!==level)node.dataset.activity=level;
      const badge=node.querySelector('[data-presence-badge]');
      const text=[row.visual.show?row.visual.label:'',row.devices.attention?'需关注 '+row.devices.attention:row.devices.running?'运行 '+row.devices.running:row.devices.lightOn?'亮灯 '+row.devices.lightOn:''].filter(Boolean).join(' · ');
      if(badge){if(badge.textContent!==text)badge.textContent=text;badge.hidden=Boolean(this.edit)||!text;if(badge.title!==row.label)badge.title=row.label;}
      if(!this.edit){const label=room.name+'，'+row.label+'，点击查看空间设备';if(node.getAttribute?.('aria-label')!==label)node.setAttribute('aria-label',label);}
    }
    const detailSummary=this.el?.('properties')?.querySelector?.('.h3-room-control-summary'),selectedRoom=this.selected?.type==='room'&&summaries.get(this.selected.id);
    if(detailSummary&&selectedRoom&&detailSummary.textContent!==selectedRoom.label)detailSummary.textContent=selectedRoom.label;
    for(const node of !this.edit&&this.el?.('spaces')?.querySelectorAll?.('[data-room-status]')||[]){const row=summaries.get(node.dataset.roomStatus);if(row&&node.textContent!==row.label)node.textContent=row.label;}
  }
  renderScene(fit = false) {
    this.clearAnglePreview();
    this.scene?.setLayout(
      {
        ...this.layout,
        plan: (this.edit ? this.editPlanVisible : this.showPlan)
          ? this.layout.plan
          : null,
        devices: this.visibleDevices(),
      },
      this.catalog,
      { fit },
    );
    this.scene?.setSelection?.(this.selected);
    this.updateHouseholdContext?.(this.householdState,{stale:this.householdStale!==false});
  }
  renderButtons() {
    this.root.dataset.edit = String(this.edit);
    try{this.partitionReanchors?.discardUndone?.(this.layout);}catch(error){this.status(error.message,true);}
    this.syncWallTopologyButton?.();
    this.syncInteriorViewButton?.();
    const positionButton=this.el("positionPick");if(positionButton)positionButton.disabled=this.busy||Boolean(this.drawing)||Boolean(this.previewInfo)||!this.layout.rooms.length||Boolean(this.edit&&!this.scene?.setEditNavigation);
    this.syncEditNavigationControls?.();
    this.syncFamilyControls?.();
    this.el("planVisible").hidden = !this.layout.plan;
    this.el("planVisible").disabled = false;
    this.el("planVisible").setAttribute(
      "aria-pressed",
      String(this.edit ? this.editPlanVisible : this.showPlan),
    );
    for (const key of ["calibrate","addObject","import","roomPhotos","save","undo","redo","room","schematic","sync","plan","export","json","reload"]) {
      const button=this.el(key);if(button)button.hidden=!this.edit;
    }
    for(const key of ["calibrate","addObject","import","roomPhotos","room","schematic","sync","plan","json","reload","semantic"]){
      const button=this.el(key);if(button)button.disabled=this.busy||Boolean(this.drawing);
    }
    if(this.el("calibrate"))this.el("calibrate").hidden=!this.edit||!this.layout.plan;
    this.el("edit").disabled=this.busy;
    this.el("semantic").hidden = !this.layout.plan || !this.edit;
    this.el("recognize").hidden = !this.layout.plan || !this.edit;
    this.el("recognize").disabled = Boolean(this.drawing || this.reviewingLocal && !this.recognizing);
    this.el("recognize").textContent = this.reviewingLocal ? "等待核对…" : this.recognizing
      ? "取消识别"
      : "本机轮廓识别";
    if(this.el("schemes")){this.el("schemes").disabled=this.busy||Boolean(this.drawing);this.el("schemes").hidden=Boolean(this.previewInfo);}
    this.el("save").disabled = (!this.dirty&&!this.partitionReanchors?.pending) || this.busy || Boolean(this.drawing)||Boolean(this.partitionEditor?.active);
    this.el("save").textContent = this.busy ? "正在保存…" : this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved' ? "重试定位同步" : this.dirty ? this.newSchemeDraft ? "另存新方案" : "保存布局" : "已保存";
    this.el("save").setAttribute("aria-label", this.busy ? "正在保存布局" : this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved' ? "重试定位同步" : this.newSchemeDraft && this.dirty ? "另存为新布局方案" : "保存布局");
    this.el("save").setAttribute("aria-busy", String(this.busy));
    this.el("undo").disabled = !this.undo.length || this.busy;
    this.el("redo").disabled = !this.redo.length || this.busy;
    this.el("savedState").textContent = this.busy ? "正在保存到本机…" : this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved' ? "布局已保存 · 定位待同步" : this.dirty
      ? "有未保存的布局修改"
      : "布局已保存 · 仅本机";
    this.el("savedState").classList.toggle("h3-dirty", this.dirty);
    this.el("edit").setAttribute("aria-pressed", String(this.edit));
    this.el("edit").textContent = this.edit ? "结束编辑" : "编辑布局";
    this.el("snap").hidden = !this.edit;
    this.el("snap").setAttribute("aria-pressed",String(this.snap));
    this.el("editBanner").hidden = !this.edit || Boolean(this.drawing);
    this.el("editBanner").textContent = this.scene?.editNavigation?"移动视角 · 拖动环绕 · 点选物件后编辑属性 · 不移动物件":"拖动调整 · 点移动视角可近看 · 可撤销";
    this.drawingTools?.update({drawing:this.drawing,busy:this.busy});
    this.el("empty").hidden = Boolean(this.layout.rooms.length || this.layout.plan || this.drawing);
    this.syncFamilyViewTools?.();
    if(this.familyNavigationBound!==true)this.syncEditorToolbar(this.edit);
  }
  syncEditorToolbar(edit=this.edit,{preserveOpen=false}={}) {
    const actions=this.root?.querySelector?.(".h3-actions"),menu=this.el("menu"),more=this.el("more");
    if(!actions||!menu||!more)return;
    if(!this.editorToolbar&&!edit)return;
    this.editorToolbar ||= new EditorToolbar({root:this.root,actions,menu,more,resolve:key=>this.el(key),isEditing:()=>this.edit});
    this.editorToolbar.sync(edit,{preserveOpen});
  }
  syncFamilyViewTools() {
    if(this.familyNavigationBound!==true)return;
    const transitioning=Boolean(this.familyTransition);
    const schemes=this.el('schemes');if(schemes){schemes.hidden=Boolean(this.previewInfo);schemes.disabled=this.busy||transitioning||Boolean(this.drawing);}
    const edit=this.el('edit');if(edit){edit.hidden=false;edit.disabled=this.busy||transitioning;}
    const more=this.el('more');if(more)more.disabled=transitioning;
    this.el('immersive')?.setAttribute('aria-label',this.root.dataset.immersive==='true'?'退出沉浸视图':'进入沉浸视图');
    this.syncSpaceToolbar();
    this.syncViewportLayout();
  }
  syncSpaceToolbar() {
    const editMenuOpen=Boolean(this.edit&&this.editorToolbar?.active&&!this.el("menu")?.hidden);
    this.syncEditorToolbar(false,{preserveOpen:this.edit});
    if(this.familyNavigationBound!==true)return;
    const doc=this.root.ownerDocument||globalThis.document,workspace=this.root.querySelector?.('.h3-workspace');
    if(!workspace?.prepend||!doc?.createElement)return;
    if(!this.spaceToolbar){
      const node=doc.createElement('div');node.className='h3-space-toolbar';node.setAttribute('role','toolbar');node.setAttribute('aria-label','空间常用工具栏');
      node.innerHTML='<span class="h3-space-context" data-space-context></span><span class="h3-space-quick" data-space-quick></span><button type="button" data-space-devices>设备</button><details class="h3-space-views"><summary>视角</summary><div class="h3-space-view-menu"></div></details><span data-space-lighting></span><span data-space-immersive></span><span data-space-diagnostics></span><details class="h3-space-more"><summary>更多</summary><div class="h3-space-more-menu"></div></details>';
      workspace.prepend(node);
      const views=node.querySelector('.h3-space-views'),more=node.querySelector('.h3-space-more');
      this.spaceToolbar={node,views,more,moves:new Map(),hidden:new Map()};
      const match=doc.defaultView?.matchMedia?.bind(doc.defaultView)||globalThis.matchMedia;
      if(match){
        this.spaceToolbar.medium=match('(min-width:900px)');this.spaceToolbar.wide=match('(min-width:1200px)');
        for(const query of [this.spaceToolbar.medium,this.spaceToolbar.wide])query.addEventListener?.('change',()=>this.syncSpaceToolbar());
      }
      const close=(details,focus=false)=>{if(!details)return;details.open=false;if(focus)details.querySelector('summary')?.focus();};
      const allDetails=()=>[views,more,this.experience?.context?.details].filter(Boolean);
      for(const details of [views,more])details.addEventListener('toggle',()=>{
        if(!details.open)return;
        for(const other of allDetails())if(other!==details)close(other);
        if(details===more){const menu=this.el('menu');if(menu)menu.hidden=false;const extra=this.experience?.header?.querySelector('.rx-extra-views');if(extra)extra.open=true;}
      });
      doc.addEventListener('pointerdown',event=>{if(!node.contains(event.target)){for(const details of allDetails())close(details);if(!event.target.closest?.('dialog')){this.spaceToolbar.returnFocus=false;this.spaceToolbar.directLightingTrigger=null;}}});
      doc.addEventListener('focusin',event=>{if(!node.contains(event.target)&&!event.target.closest?.('dialog')){this.spaceToolbar.returnFocus=false;this.spaceToolbar.directLightingTrigger=null;}});
      doc.addEventListener('task-closed',()=>{
        const state=this.spaceToolbar,relocated=state.directLightingTrigger&&node.querySelector('.h3-space-more-menu').contains(state.directLightingTrigger);
        if((state.returnFocus||relocated)&&this.root.dataset.unifiedToolbar==='true'&&!doc.querySelector('dialog[open]')){state.returnFocus=false;state.directLightingTrigger=null;more.querySelector('summary')?.focus({preventScroll:true});}
        else if(!doc.querySelector('dialog[open]'))state.directLightingTrigger=null;
      },true);
      node.addEventListener('keydown',event=>{if(event.key!=='Escape')return;const current=allDetails().find(details=>details.open);if(current){event.preventDefault();event.stopPropagation();close(current,true);}});
      node.addEventListener('click',event=>{const button=event.target.closest?.('button');if(button===this.el('lightingAppearance')&&!node.querySelector('.h3-space-more-menu').contains(button))this.spaceToolbar.directLightingTrigger=button;if(button&&node.querySelector('.h3-space-more-menu').contains(button)){this.spaceToolbar.returnFocus=true;close(more);}});
      node.querySelector('[data-space-devices]').onclick=()=>{
        if(this.busy||this.familyTransition||this.edit)return;
        more.open=false;views.open=false;
        const experience=this.experience,list=experience?.q?.('.rx-devices');
        if(experience?.roomId&&experience.mode!=='3d'&&list){list.open=!list.open;if(list.open){experience.renderDevices?.();list.scrollIntoView?.({block:'nearest',behavior:'smooth'});list.querySelector('summary')?.focus();}}
        else this.openDeviceSearch();
      };
    }
    const state=this.spaceToolbar,enabled=!this.edit&&!this.previewInfo;
    const toolbarFocus=doc.activeElement&&state.node.contains(doc.activeElement)?doc.activeElement:null;
    this.root.dataset.unifiedToolbar=String(enabled);state.node.hidden=!enabled;
    const restore=()=>{
      state.views.open=false;state.more.open=false;this.experience?.context?.closeDetails?.();this.experience?.context?.setCompactChrome?.(false);
      for(const [node,marker] of state.moves)if(marker.parentNode)marker.after(node);
      for(const [node,hidden] of state.hidden)node.hidden=hidden;
      state.hidden.clear();const menu=this.el('menu');if(menu)menu.hidden=true;
      if(toolbarFocus&&!doc.querySelector?.('dialog[open],[aria-modal="true"]')){
        const target=[toolbarFocus,this.el('edit'),this.el('immersive')].find(node=>node&&!node.hidden&&!node.disabled&&!node.closest?.('[hidden]')&&node.checkVisibility?.()!==false);
        target?.focus?.({preventScroll:true});
      }
    };
    if(!enabled){restore();this.syncEditorToolbar(this.edit);if(editMenuOpen){this.el('menu').hidden=false;this.el('more').setAttribute('aria-expanded','true');}const immersive=this.el('immersive');if(immersive)immersive.textContent=this.root.dataset.immersive==='true'?'退出沉浸':'沉浸视图';return;}
    const move=(node,parent)=>{
      if(!node||!parent)return;
      if(!state.moves.has(node)){const marker=doc.createComment('space toolbar control');node.before(marker);state.moves.set(node,marker);}
      if(node.parentNode===parent)return;
      const focused=doc.activeElement&&(doc.activeElement===node||node.contains?.(doc.activeElement))?doc.activeElement:null;
      parent.append(node);
      if(focused&&!doc.querySelector?.('dialog[open],[aria-modal="true"]')){
        if(parent===state.node.querySelector('.h3-space-more-menu')&&!state.more.open)state.more.querySelector('summary')?.focus?.({preventScroll:true});
        else focused.focus?.({preventScroll:true});
      }
    };
    const hide=(node,hidden)=>{if(!node)return;if(!state.hidden.has(node))state.hidden.set(node,node.hidden);node.hidden=hidden;};
    const view=this.familyPresentation||(this.experience?.mode==='3d'?'plan':this.experience?.mode)||'plan',plan=view==='plan'||view==='3d';
    const viewMenu=state.node.querySelector('.h3-space-view-menu'),moreMenu=state.node.querySelector('.h3-space-more-menu');
    for(const key of ['overview','perspective','top','fit','labelsButton','planVisible','daylight'])move(this.el(key),viewMenu);
    for(const key of ['overview','perspective','top','fit'])hide(this.el(key),true);
    if(!this.navigationPointButton){const button=doc.createElement('button');button.type='button';button.textContent='编辑导航点';button.dataset.h3='navigationPoints';button.onclick=()=>{state.views.open=false;this.openNavigationPointEditor(button);};viewMenu.append(button);this.navigationPointButton=button;}
    this.navigationPointButton.disabled=this.busy||Boolean(this.familyTransition);
    const viewSummary=state.views.querySelector?.('summary');if(viewSummary&&viewSummary.textContent!=='显示')viewSummary.textContent='显示';
    state.views.hidden=!plan;
    const quick=state.node.querySelector('[data-space-quick]'),medium=state.medium?.matches===true,wide=state.wide?.matches===true;
    move(state.node.querySelector('[data-space-devices]'),quick);
    move(this.el('lightingAppearance'),medium?quick:moreMenu);hide(this.el('lightingAppearance'),!plan);state.node.querySelector('[data-space-lighting]').hidden=true;
    move(this.el('immersive'),medium?state.node.querySelector('[data-space-immersive]'):moreMenu);state.node.querySelector('[data-space-immersive]').hidden=!medium;
    const immersive=this.el('immersive');if(immersive){const active=this.root.dataset.immersive==='true';immersive.textContent=active?'↙':'⛶';immersive.title=active?'退出沉浸视图':'进入沉浸视图';}
    const diagnostics=state.node.querySelector('[data-space-diagnostics]');move(this.el('performance'),moreMenu);if(diagnostics)diagnostics.hidden=true;hide(this.el('performance'),false);
    move(this.el('schemes'),moreMenu);move(this.el('edit'),wide&&plan?quick:moreMenu);move(this.el('menu'),moreMenu);
    if(this.el('menu'))this.el('menu').hidden=false;
    move(this.el('cut'),viewMenu);hide(this.el('cut'),!plan);
    move(this.el('positionPick'),viewMenu);hide(this.el('positionPick'),true);
    move(this.el('interior'),quick);hide(this.el('interior'),!plan);
    move(this.el('navigationBack'),quick);this.navigationBackState=null;this.syncNavigationBack?.();
    hide(this.el('aux'),true);
    hide(this.el('refresh'),!plan);
    const experience=this.experience;
    if(experience){
      const context=experience.context;
      if(context?.host){
        move(context.host,state.node.querySelector('[data-space-context]'));context.setCompactChrome?.(true);
        if(context.details&&state.contextDetails!==context.details){
          state.contextDetails=context.details;
          context.details.addEventListener('toggle',()=>{if(context.details.open){state.views.open=false;state.more.open=false;}});
        }
      }
      const selected=Boolean(experience.roomId&&this.layout?.rooms?.some(room=>room.id===experience.roomId)),ready=selected&&Boolean(experience.state)&&!experience.viewUnavailable,liveReady=ready&&experience.state.cameras?.some(camera=>camera.id===experience.cameraId);
      move(experience.header,moreMenu);
      const extra=experience.header.querySelector('.rx-extra-views');if(extra)extra.open=true;
      const scan=experience.header.querySelector('[data-mode="scan"]');if(scan)hide(scan,view==='scan');
      for(const key of ['[data-rx-analyze]','[data-rx-cancel]','[data-rx-place]']){
        const node=experience.q(key);move(node,moreMenu);
        if(key==='[data-rx-analyze]')node.hidden=view!=='photo'||!ready;
        if(key==='[data-rx-cancel]')node.hidden=view!=='photo'||!ready||experience.state?.job?.status!=='running';
        if(key==='[data-rx-place]')node.hidden=!['photo','live'].includes(view)||!ready;
      }
      if(experience.video?.toolbar){move(experience.video.toolbar,moreMenu);experience.video.toolbar.hidden=view!=='live'||!liveReady;}
      if(experience.spatialCalibrationButton){move(experience.spatialCalibrationButton,moreMenu);experience.spatialCalibrationButton.hidden=view!=='live'||!liveReady;}
      if(experience.scan){const node=experience.scan.q('[data-scan-import]');move(node,moreMenu);if(node)node.hidden=view!=='scan'||!selected;}
    }
    const devices=state.node.querySelector('[data-space-devices]');devices.disabled=Boolean(this.familyTransition)||Boolean(this.busy);devices.setAttribute('aria-label',experience?.roomId&&view!=='plan'?'本空间设备':'查找设备');devices.title=experience?.roomId&&view!=='plan'?'本空间设备':'查找设备';devices.textContent=devices.title;
    state.node.inert=Boolean(this.familyTransition);
  }
  renderSpaces() {
    this.el("count").textContent = this.layout.rooms.length + " 个";
    const list = this.el("spaces");
    list.replaceChildren();
    if (!this.edit) {
      const overview=document.createElement("button");overview.textContent="全屋总览";
      overview.setAttribute("aria-pressed",String(!this.selected));overview.onclick=()=>this.experience?.showOverview();list.append(overview);
    }
    for (const room of this.layout.rooms) {
      const button = document.createElement("button");
      button.setAttribute(
        "aria-pressed",
        String(this.selected?.id === room.id),
      );
      const name = document.createElement("span");
      name.textContent = room.name;
      const count = document.createElement("small");
      count.dataset.roomStatus=room.id;
      count.textContent=this.edit?this.visibleDevices().filter(d=>d.roomId===room.id).length+' 项':this.roomSummaries?.get(room.id)?.label||'占用待确认';
      button.append(name, count);
      button.onclick = () => {
        if(this.edit){if(this.select({type:'room',id:room.id})===true)this.scene?.focusRoom(room.id,{select:false});}
        else this.enterRoom(room.id);
      };
      list.append(button);
    }
    if (!this.layout.rooms.length) {
      const p = document.createElement("div");
      p.className = "h3-empty-small";
      p.textContent = "尚未建立空间";
      list.append(p);
    }
    const all = document.createElement("button");
    const available = this.catalog.devices.filter(
      (d) => G.displayRole(d) === "primary",
    );
    const placed = new Set(this.layout.devices.map((d) => d.entityId));
    all.textContent = this.edit ?
      "设备清单 · " +
      available.filter(
        (d) =>
          !placed.has(d.entity_id) &&
          !this.layout.hiddenDevices?.includes(d.entity_id),
      ).length +
      " 项待放置" : "全部设备 · " + available.length + " 项";
    all.onclick = () => this.select({ type: "catalog", id: "catalog" });
    list.append(all);
  }
  renderLabels() {
    this.el("labels").replaceChildren();
    this.labelNodes = [];
    this.pinNodes = [];
    for (const room of this.layout.rooms) {
      const node = document.createElement(this.edit ? "div" : "button");
      node.className = "h3-room-label";
      if(this.edit)node.setAttribute("aria-hidden", "true");
      else{
        node.type='button';node.setAttribute('aria-label','进入'+room.name);node.dataset.selected=String(this.selected?.type==='room'&&this.selected.id===room.id);node.setAttribute('aria-pressed',node.dataset.selected);
        let press=null,suppressed=false;
        node.onpointerdown=event=>{event.stopPropagation();suppressed=event.isPrimary===false||event.button!==0;press=suppressed?null:{id:event.pointerId,x:event.clientX,y:event.clientY,at:performance.now()};};
        node.onpointermove=event=>{event.stopPropagation();if(press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>5)suppressed=true;};
        node.onpointerup=event=>{event.stopPropagation();if(press&&(event.pointerId!==press.id||performance.now()-press.at>600||Math.hypot(event.clientX-press.x,event.clientY-press.y)>5))suppressed=true;press=null;};
        node.onpointercancel=event=>{event.stopPropagation();suppressed=true;press=null;};
        node.onclick=event=>{event.stopPropagation();if(event.detail!==0&&suppressed)return;this.enterRoom(room.id);};
      }
      const name = document.createElement("b");
      name.textContent = room.name;
      const value = document.createElement("span");
      value.textContent = this.layout.plan&&!this.layout.plan.calibration ? "尺寸待校准" : G.area(room.points).toFixed(1) + "㎡";
      node.append(name);
      const badge=document.createElement('span');badge.dataset.presenceBadge='';badge.className='h3-presence-badge';badge.hidden=true;node.append(badge);
      if (this.edit) node.append(value);
      this.el("labels").append(node);
      this.labelNodes.push({ room, node, anchor: G.localToWorld(room, G.interior(room.points)) });
    }
    {
      const interactive = !this.edit;
      for (const placement of devicePins(
        this.visibleDevices(),
        this.catalog,
        this.selected?.id,
      )) {
        const room = this.layout.rooms.find((r) => r.id === placement.roomId);
        if (!room) continue;
        const device = this.catalog.devices.find(d => d.entity_id === placement.entityId);
        const visual = deviceVisualKind(device, placement);
        const node = document.createElement(interactive ? "button" : "span");
        if (interactive) node.type = "button";
        else node.setAttribute("aria-hidden", "true");
        node.className = interactive ? "h3-device-pin" : "h3-device-badge";
        node.dataset.visualKind = visual.kind;
        node.innerHTML = pinIcon(visual.kind);
        if(interactive){const caption=document.createElement('span');caption.className='h3-device-name';node.append(caption);}
        if (interactive) bindDevicePin(node, {
          activate: () => this.activateDevice(placement.entityId),
          details: () => this.openControl(placement.entityId),
          hold: active => { this.pinPressed = active; },
        });
        this.el("labels").append(node);
        this.pinNodes.push({ placement, room, node });
      }
      this.updatePinStates();
    }
    this.updateHouseholdContext?.(this.householdState,{stale:this.householdStale!==false,syncScene:false});
    this.syncRoomLabelFocus?.();
  }
  syncRoomLabelFocus() {
    const focused=!this.edit&&this.selected?.type==='room'?this.selected.id:null;
    for(const {room,node} of this.labelNodes||[]){
      const selected=String(room.id===focused),context=focused?(room.id===focused?'selected':'other'):'none';
      if(node.dataset.focusContext!==context){node.dataset.focusContext=context;node.h3MeasuredWidth=0;}
      node.dataset.selected=selected;
      if(!this.edit)node.setAttribute('aria-pressed',selected);
    }
  }
  updatePinStates() {
    this.syncHoveredDevice?.();
    this.deviceChanges ||= new DeviceChangeFeedback();
    const recent=this.deviceChanges.update(this.catalog,{active:this.active&&!this.edit&&!document.hidden});
    const scenePins=new Set((this.pinNodes||[]).map(pin=>pin.node)),devices=new Map(this.catalog.devices.map(d=>[d.entity_id,d])),rooms=new Map(this.layout.rooms.map(room=>[room.id,room]));
    for (const { placement, node } of [...(this.pinNodes || []),...(this.photoPinNodes || [])]) {
      const device = devices.get(placement.entityId),
        state = pinState(device);
      const name =
        deviceDisplayName(device,placement);
      const busy = this.controlBusy.has(placement.entityId);
      if(node.disabled!==busy)node.disabled=busy;
      if(node.classList.contains?.("h3-pin-pending")!==busy)node.classList.toggle("h3-pin-pending",busy);
      if(node.getAttribute?.("aria-busy")!==String(busy))node.setAttribute("aria-busy",String(busy));
      if(node.dataset.state!==state.kind)node.dataset.state=state.kind;
      const modelNode=this.scene?.deviceNodes?.get(placement.entityId);
      const physicalCover=!this.edit&&device?.entity_id.startsWith('cover.')&&Boolean(modelNode?.userData?.coverDisplay);
      const physicalModel=Boolean(modelNode?.userData?.physicalDisplay);
      const physical=String(scenePins.has(node)&&modelNode?.visible!==false&&(physicalCover||physicalModel));
      if(node.dataset.physical!==physical)node.dataset.physical=physical;
      const selected=this.selected?.type==="device"&&this.selected.id===placement.entityId;
      if(node.dataset.selected!==String(selected))node.dataset.selected=String(selected);
      if(node.getAttribute?.("aria-current")!==String(selected))node.setAttribute("aria-current",String(selected));
      const change=recent.get(placement.entityId);
      if(node.dataset.recentChange!==String(Boolean(change)))node.dataset.recentChange=String(Boolean(change));
      if(change){if(node.dataset.changeToken!==String(change.token))node.dataset.changeToken=String(change.token);}else if(node.dataset.changeToken!==undefined)delete node.dataset.changeToken;
      const caption=node.querySelector?.('.h3-device-name');const captionText=name+(busy?' · 执行中':change?' · '+state.label:'');if(caption&&caption.textContent!==captionText)caption.textContent=captionText;
      const visual = deviceVisualKind(device, placement);
      const room=rooms.get(placement.roomId);
      const summary=deviceSelectionSummary({placement,device,room});
      const title=visual.label+" · "+summary.label;if(node.title!==title)node.title=title;
      const quick = device && globalThis.DeviceModel.primaryIntent(device) === 'toggle';
      const action = this.edit ? '选择并调整位置' : device?.entity_id.startsWith('camera.') ? '查看摄像头画面' : quick ? (globalThis.DeviceModel.inlineActions(device)[0]?.label || '查看设备') : '查看设备操作';
      const accessibleLabel=name+"，"+(busy?"正在执行，等待设备回读":state.label)+"，"+action+(placement.inferredPosition?"，位置示意":"");
      if(node.getAttribute?.("aria-label")!==accessibleLabel)node.setAttribute("aria-label",accessibleLabel);
    }
  }
  projectLabels() {
    this.updateNavigationMap?.();
    this.syncNavigationBack?.();
    this.rotationControl?.sync();
    if (!this.scene || this.pinPressed) {this.deviceAnchor?.clear();return;}
    const measurementStart=this.workspaceRectCache?.measurementCount||0;
    const gate=this.scene.labelVisibility?.();
    const labels=this.el("labels"),viewportWidth=labels.clientWidth,viewportHeight=labels.clientHeight;
    const viewportKey=viewportWidth+":"+viewportHeight,narrow=(this.labelMedia ||= matchMedia("(max-width:720px)")).matches;
    const overview=!this.edit&&!this.scene.interiorView&&(this.scene.top||this.scene.viewFraming==='overview'||!this.scene.focusedRoomId);
    const positions = this.labelNodes.map(record => {
      const {room,node,anchor}=record;
      if(!Object.hasOwn(record,'badge'))record.badge=node.querySelector?.('[data-presence-badge]');
      if(node.h3MeasuredText!==node.textContent){node.h3MeasuredText=node.textContent;node.h3MeasuredWidth=0;}
      if(node.h3MeasureViewport!==viewportKey){node.h3MeasureViewport=viewportKey;node.h3MeasuredWidth=0;}
      if(!node.h3MeasuredWidth&&!node.hidden){const width=node.offsetWidth;if(width>0)node.h3MeasuredWidth=width;}
      const p = anchor || G.localToWorld(room, G.interior(room.points));
      const point={...p,y:.2},projected=this.scene.project(point),badge=record.badge;
      const hasStatus=Boolean(node.dataset.focusContext!=='other'&&badge&&!badge.hidden&&badge.textContent);
      return {
        id: room.id,type:'room',summary:this.roomSummaries?.get(room.id)?.devices,
        node,
        ...projected,
        visible:projected.visible&&Boolean(this.edit||hasStatus||(gate?.roomVisible(room.id,point)??true)),
        width: node.h3MeasuredWidth || room.name.length * 7 + (this.edit ? 56 : 48),
        height:this.edit?24:44,
      };
    });
    const focused=this.selected?.type==='room'?this.selected.id:this.selected?.type==='device'?this.layout?.devices?.find(d=>d.entityId===this.selected.id)?.roomId:null;
    const rawPins = (this.pinNodes || []).map(pin=>{
      const {placement,room,node}=pin,physical=node.dataset.physical==='true',base=physical?44:narrow?44:40;
      if(!Object.hasOwn(pin,'caption'))pin.caption=node.querySelector?.('.h3-device-name');
      const selected=node.dataset.selected==='true',expanded=selected||node.dataset.recentChange==='true',label=pin.caption?.textContent||placement.name||'';
      if(pin.widthLabel!==label||pin.widthViewport!==viewportKey){pin.widthLabel=label;pin.widthViewport=viewportKey;pin.widthCache=0;}
      if(expanded&&!pin.widthCache&&node.dataset.compact!=='true'&&!node.hidden){const width=node.offsetWidth;if(width>0)pin.widthCache=width;}
      const live=placement.entityId.startsWith('vacuum.')&&!this.edit?this.scene.devicePosition?.(placement.entityId):null;
      const point={...(live||G.localToWorld(room,placement)),y:physical?Math.max(.25,placement.y||.25):.25},projected=this.scene.project(point);
      const relevant=this.labels||focused===room.id||selected||node.dataset.recentChange==='true'||this.controlBusy?.has(placement.entityId);
      const state=node.dataset.state,busy=this.controlBusy?.has(placement.entityId);
      return {id:placement.entityId,type:'device',selected,busy,summary:state==='unavailable'?{unknown:1}:node.dataset.recentChange==='true'?{running:1}:{},node,...projected,
        visible:projected.visible&&!(!this.edit&&this.scene.viewFraming==='device'&&this.scene.focusedDeviceId===placement.entityId&&this.scene.deviceNodes?.get(placement.entityId)?.userData?.applianceModelScreen)&&Boolean(this.edit||relevant&&(gate?.deviceVisible(placement.entityId,room.id,point)??true)),
        width:physical?base:expanded?(pin.widthCache||176):base,height:base};
    });
    const host=this.root?.querySelector?.('.h3-stage-shell');
    const blockedRects=host?visibleWorkspaceRects(host,this.workspaceRectCache ||= {}):[];
    const {pins,projected,visible}=(this.labelPlanCache ||= new LabelPlanCache()).get({rooms:positions,pins:rawPins,blockedRects,width:viewportWidth,height:viewportHeight,overview,edit:this.edit,showAll:this.labels,selectedId:this.selected?.id||null},()=>{
      const pins = !this.edit
        ? arrangeDevicePins(rawPins, viewportWidth, viewportHeight,{blockedRects,selectedId:this.selected?.type==='device'?this.selected.id:null,previousPositions:this.pinScreenPositions||[]})
        : rawPins;
      let projected = [
        ...pins,
        ...(!this.edit
          ? arrangeRoomLabels(positions, pins).map(p=>({...p,height:44}))
          : positions),
      ];
      const roomNodes=new Set(positions.map(room=>room.node));
      for(const p of projected)if(roomNodes.has(p.node)&&blockedRects.some(b=>p.x+p.width/2>b.left&&p.x-p.width/2<b.right&&p.y+(this.edit?12:22)>b.top&&p.y-(this.edit?12:22)<b.bottom))p.visible=false;
      let visible;
      if(overview&&!this.labels){
        const plan=planOverviewLabels(projected,{width:viewportWidth,height:viewportHeight,selectedId:this.selected?.id||null,blockedRects});
        projected=plan.items;visible=plan.visibleIds;
      }else visible=unclutterLabels(projected,this.selected?.id||null);
      return {pins,projected,visible};
    });
    this.pinScreenPositions=pins;
    const pinIds=new Set(rawPins.map(pin=>pin.id));
    for(const pin of pins)if(pinIds.has(pin.id)){const compact=String(!!pin.compact),width=pin.compact?pin.width+'px':'';if(pin.node.dataset.compact!==compact)pin.node.dataset.compact=compact;if(pin.node.style.width!==width)pin.node.style.width=width;}
    for(const item of projected){const emphasis=overview&&!this.labels?(item.emphasis||'muted'):'normal';if(item.node.dataset.overviewEmphasis!==emphasis)item.node.dataset.overviewEmphasis=emphasis;}
    for (const p of projected) {
      const hidden=!visible.has(p.id),left=p.x+"px",top=p.y+"px";
      if(p.node.hidden!==hidden)p.node.hidden=hidden;
      if(p.node.style.left!==left)p.node.style.left=left;
      if(p.node.style.top!==top)p.node.style.top=top;
    }
    const id=!this.edit&&this.selected?.type==='device'?this.selected.id:null;
    const anchor=rawPins.find(p=>p.id===id),marker=pins.find(p=>p.id===id);
    this.deviceAnchor?.update(anchor&&marker?selectedAnchorGeometry({anchor,marker:{...marker,visible:visible.has(id)},width:viewportWidth,height:viewportHeight,blockedRects}):null);
    return (this.workspaceRectCache?.measurementCount||0)-measurementStart;
  }

  clearRoomNavigationError() {
    if(!this.roomNavigationError)return;
    this.roomNavigationError=false;if(this.statusSource==='room-navigation')this.status('');
  }
  canNavigateEditing() {
    if(!this.edit||this.active===false||this.busy||this.drawing||this.previewInfo||this.familyTransition||this.partitionEditor?.active)return false;
    if(this.root?.ownerDocument?.hidden===true||this.root?.ownerDocument?.querySelector?.('dialog[open]'))return false;
    return !this.pendingProperties||this.applyProperties();
  }
  syncEditNavigationControls() {
    const moving=Boolean(this.edit&&this.scene?.editNavigation);
    const mode=this.el('editCamera'),focus=this.el('editFocus');
    if(mode){mode.hidden=!this.edit;mode.disabled=this.busy||Boolean(this.drawing)||Boolean(this.previewInfo)||!this.scene?.setEditNavigation;mode.textContent=moving?'返回拖动调整':'移动视角';mode.setAttribute('aria-pressed',String(moving));}
    if(focus){focus.hidden=!this.edit;focus.disabled=this.busy||Boolean(this.drawing)||Boolean(this.previewInfo)||!['room','device','furniture'].includes(this.selected?.type)||!this.scene?.focusEditingSelection;}
    this.root?.toggleAttribute?.('data-edit-navigation',moving);
  }
  setEditNavigation(enabled) {
    if(!this.canNavigateEditing())return false;
    if(this.scene?.setEditNavigation?.(enabled)!==true)return false;
    this.setPositionPicking(false,{announce:false});this.rotationControl?.abort();
    if(enabled&&globalThis.matchMedia?.('(max-width: 720px)').matches){this.editNavigationInspectorWasCollapsed=Boolean(this.inspectorToggle?.collapsed);this.inspectorToggle?.fold();}
    if(!enabled&&this.editNavigationInspectorWasCollapsed!==undefined){if(!this.editNavigationInspectorWasCollapsed)this.inspectorToggle?.restore();delete this.editNavigationInspectorWasCollapsed;}
    this.renderButtons();this.updateNavigationMap();this.viewButtons(Boolean(this.scene.top));
    this.status(enabled?'移动视角：拖动环绕，双指平移或缩放；点选物件可继续编辑属性。':'已恢复之前的编辑视角，可拖动调整物件。');return true;
  }
  focusEditingSelection() {
    if(!this.canNavigateEditing()||!['room','device','furniture'].includes(this.selected?.type))return false;
    if(!this.scene?.editNavigation&&this.setEditNavigation?.(true)!==true)return false;
    if(this.scene.focusEditingSelection?.(this.selected)!==true){this.status('暂时无法靠近所选对象，请选择房间或指定位置。',true);return false;}
    this.updateNavigationMap();this.status('已靠近所选对象，可环绕查看并编辑属性；拖动视角不会移动物件。');return true;
  }
  focusEditPosition(point,id) {
    if(!this.canNavigateEditing()||!this.scene?.editNavigation||!this.positionPicking||!this.layout.rooms.some(room=>room.id===id))return false;
    if(this.scene.focusPosition?.(point,{roomId:id})!==true){this.status('未找到可定位的位置，请在房间内重新选择。',true);return false;}
    this.setPositionPicking(false,{announce:false});this.updateNavigationMap();this.status('已靠近指定位置，可点选物件编辑；当前布局草稿保留。');return true;
  }
  setPositionPicking(enabled,{announce=true}={}) {
    if(enabled&&this.edit&&!this.scene?.editNavigation&&this.setEditNavigation?.(true)!==true)return false;
    if(enabled&&this.edit&&!this.canNavigateEditing())return false;
    const picking=Boolean(this.scene?.setPositionPicking?.(enabled&&this.active&&!this.busy&&!this.drawing));this.positionPicking=picking;
    this.root.toggleAttribute?.("data-position-picking",picking);
    const labels=this.el("labels");if(labels)labels.inert=picking;
    if(picking&&(!this.edit||globalThis.matchMedia?.('(max-width: 720px)').matches))this.inspectorToggle?.fold();
    const button=this.el("positionPick");button?.setAttribute("aria-pressed",String(picking));if(button)button.textContent=picking?"取消定位":"指定位置";
    const canvas=this.scene?.canvas||this.scene?.renderer?.domElement;if(canvas?.style)canvas.style.cursor=picking?"crosshair":"";if(picking)canvas?.focus?.({preventScroll:true});
    if(announce)this.status(picking?"点击画面中的目标位置靠近查看；拖动仅调整镜头，按 Esc 取消。":"已取消位置选择。");return picking;
  }
  updateNavigationMap() {
    if(!this.navigationMap)return;
    const mobileProperties=this.edit&&this.scene?.editNavigation&&globalThis.matchMedia?.('(max-width: 720px)').matches&&!this.el('inspector')?.hidden&&!this.inspectorToggle?.collapsed;
    const visible=!mobileProperties&&this.active!==false&&(!this.edit||this.scene?.editNavigation)&&!this.previewInfo&&!this.familyTransition&&['plan','3d'].includes(this.familyPresentation||'plan')&&Boolean(this.layout?.rooms?.length);
    this.navigationSnapshot=this.scene?.getNavigationSnapshot?.()||{mode:'observe',currentRoomId:this.scene?.focusedRoomId};this.navigationMap.update(this.layout,this.navigationSnapshot,visible);
  }
  navigateFromMap(id) {
    if(this.edit){
      if(!this.canNavigateEditing()||!this.scene?.editNavigation||!this.layout.rooms.some(room=>room.id===id))return false;
      this.setPositionPicking(false,{announce:false});const accepted=this.scene.focusRoom?.(id,{select:false})===true;
      if(accepted){this.updateNavigationMap();this.status('已定位到该房间，当前选中和编辑草稿保留。');}return accepted;
    }
    if(this.active===false||this.edit||this.busy||this.familyTransition||this.previewInfo)return false;
    this.scene?.cancelWaypointNavigation?.();
    if(this.scene?.interiorView?.roomId===id)return true;
    const wasInside=Boolean(this.scene?.interiorView),accepted=this.enterRoom(id);
    if(accepted&&wasInside)this.status('已在户型中定位到该房间，点进入可查看室内。');
    return accepted;
  }
  syncNavigationBack() {
    const button=this.navigationBackButton;if(!button)return;
    const interior=Boolean(this.scene?.interiorView),room=interior||['room','position','device'].includes(this.scene?.viewFraming)||this.scene?.viewFraming==='manual'&&Boolean(this.scene?.focusedRoomId);
    const enabled=!this.edit&&!this.previewInfo&&this.active!==false&&['plan','3d'].includes(this.familyPresentation||'plan');
    const blocked=Boolean(this.scene?.interiorView?.movementBlocked),nav=interior&&this.navigationSnapshot?.mode==='interior'?this.navigationSnapshot:null;const detail=blocked?'blocked':nav?.navigating?'moving':nav?.status==='no-reachable-waypoints'?'empty':'ready';const key=enabled?(interior?'interior-'+detail:room?'room':'overview'):'hidden';if(this.navigationBackState===key)return;this.navigationBackState=key;
    button.hidden=!enabled;button.textContent=interior?'‹':'⌂';button.setAttribute('aria-label',interior?'退出室内，恢复之前视角':'回到全屋');button.title=interior?'退出室内，恢复之前视角':'回到全屋';
    this.syncInteriorViewButton?.();if(this.navigationHint){this.navigationHint.hidden=!enabled;this.navigationHint.textContent=interior&&blocked?'室内 · 前方受阻，请换方向移动':interior&&detail==='moving'?'正在移动 · 拖动或缩放即可停止':interior&&detail==='empty'?'室内 · 暂无可达圆点，可手动移动':interior?(this.navigationTouch!==false?'室内 · 点圆环移动 · 拖动环顾':'室内 · 点圆环移动 · 拖动环顾 · 右键/WASD微调'):(this.scene?.enterInterior?(this.navigationTouch!==false?'观察 · 单指环绕 · 双指平移/缩放':'观察 · 左键环绕 · 右键平移 · 滚轮缩放'):'平面 · 拖动调整 · 双指缩放');}
  }
  enterInteriorAt(id,point) {
    if(this.active===false||this.edit||this.busy||this.familyTransition||this.pinPressed||!this.layout.rooms.some(room=>room.id===id))return false;
    const experience=this.experience,locked=experience?.lock;let selected=false;
    try{if(experience)experience.lock=true;selected=this.select({type:'room',id})===true;}finally{if(experience)experience.lock=locked;}
    if(!selected||!this.scene?.enterInterior?.(id,{point}))return false;
    this.inspectorToggle?.fold();this.viewButtons(false);this.syncNavigationBack();(this.scene.canvas||this.scene.renderer?.domElement)?.focus?.({preventScroll:true});
    this.status('单指环顾、双指移动或缩放，点返回恢复之前视角。');return true;
  }
  leaveInteriorRoom(id=this.scene?.interiorView?.roomId) {
    if(!this.scene?.interiorView)return false;
    this.scene.exitInterior();if(!['room','manual','position','device'].includes(this.scene.viewFraming))this.scene.focusRoom?.(id,{select:false});
    this.inspectorToggle?.restore();this.viewButtons(Boolean(this.scene.top));this.syncNavigationBack();this.status('拖动环绕，点进入查看室内，点返回查看全屋。');return true;
  }
  navigateBack() {
    if(this.edit||this.busy||this.familyTransition||this.active===false)return false;
    if(this.scene?.interiorView)return this.leaveInteriorRoom();
    this.setPositionPicking(false,{announce:false});if(this.experience)return this.experience.showOverview();return this.scene?.fit();
  }
  syncInteriorViewButton() {
    const button=this.el('interior');if(!button)return;
    const active=Boolean(this.scene?.interiorView);button.textContent='进入';button.setAttribute('aria-label','进入室内');button.title='进入室内';button.setAttribute('aria-pressed',String(active));button.hidden=active||this.edit||this.previewInfo||!this.scene?.focusedRoomId||!['room','manual','position','device'].includes(this.scene?.viewFraming)||!['plan','3d'].includes(this.familyPresentation||'plan');
    button.disabled=Boolean(this.edit||this.busy||!this.scene?.enterInterior||!this.layout.rooms.length);
  }
  toggleInteriorView() {
    for(const details of [this.spaceToolbar?.more,this.spaceToolbar?.views,this.experience?.context?.details])if(details)details.open=false;
    if(this.edit||this.busy||this.active===false)return false;
    if(this.scene?.interiorView){this.scene.exitInterior();this.inspectorToggle?.restore();this.viewButtons(Boolean(this.scene.top));this.status('已返回进入室内前的视角。');return true;}
    const id=this.selected?.type==='room'?this.selected.id:this.experience?.roomId||this.scene?.focusedRoomId;
    if(!id||!this.layout.rooms.some(room=>room.id===id)){this.status('请先选择一个房间，再进入室内视角。');return false;}
    this.setPositionPicking(false,{announce:false});
    if(!this.scene?.enterInterior){this.status('当前平面视图不支持室内浏览。',true);return false;}
    if(!this.scene.enterInterior(id)){this.status('未找到可站立的空位，请检查房间布局。',true);return false;}
    this.inspectorToggle?.fold();this.viewButtons(false);(this.scene.canvas||this.scene.renderer?.domElement)?.focus?.({preventScroll:true});
    this.status('已进入室内浏览，可移动、环顾和缩放；点返回恢复之前视角。');return true;
  }
  enterRoom(id,point) {
    const position=point?.focusPosition===true;
    if(this.active===false||this.edit||this.drawing||this.busy||this.pinPressed||this.familyTransition||!this.layout.rooms.some(room=>room.id===id))return false;
    const experience=this.experience,locked=experience?.lock,previous=this.selected;
    let selected=false;
    try{if(experience)experience.lock=true;selected=this.select({type:'room',id})===true;}
    finally{if(experience)experience.lock=locked;}
    if(!selected)return false;
    if((position?this.scene?.focusPosition?.(point,{roomId:id}):this.scene?.focusRoom?.(id,{select:false}))===false){try{if(experience)experience.lock=true;this.select(previous);}finally{if(experience)experience.lock=locked;}this.roomNavigationError=true;this.status('暂时无法定位这个空间。',true,'room-navigation');return false;}
    this.clearRoomNavigationError();if(position)this.status('已聚焦到指定位置，可直接选择设备操作。');this.syncNavigationBack?.();
    if(experience&&!locked&&(experience.roomId!==id||experience.mode!=='3d'))void experience.chooseRoom(id,{from3d:true,familyMode:'3d'});
    this.inspectorToggle?.restore();this.viewButtons(Boolean(this.scene?.top));this.renderLabels();
    return true;
  }
  select(selection) {
    if(this.familyNavigationBound&&this.familyTransition&&!this.experience?.lock)return false;
    if(this.selected?.id!==selection?.id||this.selected?.type!==selection?.type)this.rotationControl?.abort();
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return false;
    if (this.pendingProperties && !this.applyProperties()) return false;
    if (this.selected?.id !== selection?.id || this.selected?.type !== selection?.type) this.clearLightPreview();
    const sameSelection=this.selected?.id===selection?.id&&this.selected?.type===selection?.type;
    if(!this.edit&&!sameSelection&&selection?.type==='device'){
      const domain=String(selection.id).split('.')[0],kind=['light','switch','cover','fan','climate','media_player','vacuum','camera','sensor','binary_sensor'].includes(domain)?domain:'other';
      this.trackProduct?.('device_selected',{device_type:kind,control_surface:'spatial_panel'});
    }else if(!this.edit&&!sameSelection&&selection?.type==='furniture'){
      const item=this.scene?.furnitureData?.(selection.id);if(item?.appearance?.type==='fridge')this.trackProduct?.('device_selected',{device_type:'fridge',control_surface:'spatial_panel'});
    }
    this.selected = selection;
    if(selection&&this.inspectorToggle?.collapsed&&(!this.edit||!sameSelection||this.scene?.editNavigation))this.inspectorToggle.restore();
    if (selection && matchMedia("(max-width: 720px)").matches) {
      this.root.dataset.spacesOpen = "false";
      this.el("spacesToggle").setAttribute("aria-expanded", "false");
    }
    this.scene?.setSelection(selection);
    if(this.placementHint)this.placementHint.hidden=true;
    this.renderProperties();
    this.renderSpaces();
    if(selection?.type==='device'&&!(this.pinNodes||[]).some(pin=>pin.placement.entityId===selection.id))this.renderLabels?.();
    else this.updatePinStates?.();
    this.renderDeviceResult?.();
    this.experience?.onSelection(selection);
    this.syncEditNavigationControls?.();
    if(this.edit&&!sameSelection&&['device','furniture'].includes(selection?.type))this.inspectorToggle?.fold();

    return true;
  }
  async focusDeviceForPlacement(entityId, roomId) {
    if(this.dirty)throw Error("当前布局有未保存修改，请先保存或撤销，再手动定位。");
    const originalLayout=this.layout,originalCatalog=this.catalog;
    const room=this.layout.rooms.find(value=>value.id===roomId);
    const matches=this.catalog.devices.filter(device=>device.entity_id===entityId);
    const old=this.layout.devices.find(device=>device.entityId===entityId);
    if(!room||matches.length!==1||G.displayRole(matches[0])!=="primary"||
      this.layout.hiddenDevices?.includes(entityId)||old&&old.roomId!==roomId)
      throw Error("设备或空间已变化，请重新打开空间照片核对。");
    const device=matches[0];
    if(!old&&(!room.spaceId||device.space?.provenance==="name-inference"||device.space?.sourceArea?.available===false||
      ![device.space?.id,device.space?.registryId,...(device.space?.sourceAreaIds||[])].includes(room.spaceId)))
      throw Error("设备尚未可靠关联此空间，请先核对空间来源。");
    if(await this.setEdit(true)===false)throw Error("请先完成当前编辑任务，再定位设备。");
    if(this.layout!==originalLayout||this.catalog!==originalCatalog)
      throw Error("空间资料已变化，请重新打开空间照片核对后定位。");
    if(!old){
      const next=clone(this.layout);
      next.devices.push({entityId,roomId,...G.interior(room.points),y:.35,rotation:0,inferredPosition:true});
      this.commit(next,"已创建待定位参考点，可拖动调整；尚未保存或操作设备。");
    }
    this.scene?.focusRoom?.(roomId);
    this.select({type:"device",id:entityId});
    this.status("拖动设备或调整坐标后保存布局。当前位置仍为参考，不操作设备。");
    return true;
  }
  openCameraTrack(cameraId) {
    if(this.edit||this.busy||this.active===false||this.familyTransition)return false;
    const snapshot=this.cameraSpatial?.snapshot,camera=snapshot?.cameras?.find(row=>row.id===cameraId);
    if(!camera)return false;
    const refs=new Set([camera.spaceId,...(camera.spaceReferences||[])]);
    const room=this.layout.rooms.find(row=>camera.allowedRoomIds?.includes(row.id)||refs.has(row.spaceId));
    if(!room){this.status('摄像头尚未关联到有效空间，请先核对摄像头配置。',true);return false;}
    this.inspectorToggle?.fold();
    return Promise.resolve(this.experience?.openCameraDevice(null,{roomId:room.id,cameraId})).catch(()=>{this.status('摄像头画面暂时无法打开，请重试。',true);return false;});
  }
  syncHoveredDevice() {
    const tip=this.el('hover');
    if(!tip||tip.hidden||!tip.dataset?.deviceId)return;
    const d=this.catalog.devices.find(device=>device.entity_id===tip.dataset.deviceId);
    if(!d||this.edit){tip.hidden=true;return;}
    tip.textContent=deviceDisplayName(d,this.layout.devices.find(p=>p.entityId===d.entity_id))+' · '+globalThis.DeviceModel.describe(d).value;
  }
  hover(hit, event) {
    const tip = this.el("hover");
    if(!this.edit&&(hit?.type==='entryWaypoint'||hit?.type==='waypoint'&&hit.portal)){
      delete tip.dataset.deviceId;const rect=this.el('scene').getBoundingClientRect();tip.textContent=hit.ariaLabel||hit.name||'进入查看';tip.style.left=Math.min(rect.width-230,Math.max(12,event.clientX-rect.left+14))+'px';tip.style.top=Math.max(12,event.clientY-rect.top-50)+'px';tip.hidden=false;return;
    }
    if (!hit || this.edit || hit.type !== "device") {
      tip.hidden = true;
      return;
    }
    const d = this.catalog.devices.find((d) => d.entity_id === hit.id);
    if (!d) return;
    tip.dataset.deviceId=hit.id;
    const rect = this.el("scene").getBoundingClientRect();
    tip.textContent =
      (deviceDisplayName(d,this.layout.devices.find((p) => p.entityId === d.entity_id))) +
      " · " +
      globalThis.DeviceModel.describe(d).value;
    tip.style.left =
      Math.min(rect.width - 230, Math.max(12, event.clientX - rect.left + 14)) +
      "px";
    tip.style.top = Math.max(12, event.clientY - rect.top - 50) + "px";
    tip.hidden = false;
  }
  activateLight(id) {
    if(!this.active||this.edit||this.controlBusy.has(id)||this.experience?.overlayEditor?.active)return false;
    const device=this.catalog.devices.find(device=>device.entity_id===id),model=globalThis.DeviceModel;
    if(!device||!id.startsWith('light.')||!['on','off'].includes(device.state))return false;
    const power=model.inlineActions(device).find(action=>action.key==='power'&&!action.disabled);
    if(!power||!model.quickActionAllowed(device,power.key,power.value))return false;
    return this.openControl(id,{quick:true});
  }
  activateDevice(id) {
    const d = this.catalog.devices.find(device => device.entity_id === id);
    if (!d) return;
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return;
    if(this.select({type:'device',id})===false)return;
    if(!this.edit&&id.startsWith('camera.')){
      const placement=this.layout.devices.find(row=>row.entityId===id);
      this.inspectorToggle?.fold();
      Promise.resolve(this.experience?.openCameraDevice(id,{roomId:placement?.roomId})).catch(()=>this.status('摄像头画面暂时无法打开，请重试。',true));
      return;
    }
    if(!this.edit&&this.scene?.deviceNodes?.get(id)?.userData?.televisionDisplay)return this.locateDevice(id);
    if(!this.edit)this.focusDeviceOperation?.(id);
    if(!this.edit&&laundryGroups(this.catalog.devices).some(group=>group.kind==='laundry'&&group.members.some(member=>member.entity_id===id)))return;
    if (!this.edit && globalThis.DeviceModel.primaryIntent(d) === 'toggle') return this.openControl(id,{quick:true});
  }
  renderDeviceResult() {
    this.renderRoomDeviceFeedback();
    this.experience?.renderFeedback?.();
    if(!this.deviceResult)return;
    const selectedId=!this.edit&&this.selected?.type==='device'?this.selected.id:null;
    const group=selectedId&&laundryGroups(this.catalog.devices).find(g=>g.members.some(d=>d.entity_id===selectedId));
    // A currently visible room/furniture row already owns its operation notice.
    // Keep the detached strip for other devices and for after that panel closes.
    const panel=this.el('inspector'),body=this.el('properties');
    const inlineIds=new Set(panel&&!panel.hidden?[...this.root?.querySelectorAll?.('[data-room-feedback]')||[]].filter(node=>!node.hidden&&!node.closest?.('[hidden]')).map(node=>node.dataset.roomFeedback):[]);
    const records=inlineIds.size?new Map([...this.deviceFeedback].filter(([id])=>!inlineIds.has(id))):this.deviceFeedback;
    const selection=this.edit?null:operationFeedbackSelection(records,this.catalog.devices,{selectedIds:group?group.members.map(device=>device.entity_id):selectedId?[selectedId]:[]});
    const id=selection?.record?.id,markup=operationFeedbackMarkup(selection);
    this.deviceResult.dataset.detached=String(Boolean(selection?.detached));
    this.deviceResult.hidden=!markup;
    if(!markup){this.deviceResult.replaceChildren();return;}
    const inline=panel&&!panel.hidden&&body&&!selection?.detached;
    this.deviceResult.dataset.inline=String(!!inline);
    if(inline){
      const actions=body.querySelector('.device-inline-actions');
      if(this.deviceResult.parentElement!==body){if(actions)actions.after(this.deviceResult);else body.append(this.deviceResult);}
    }else if(selection?.detached){
      const stage=this.root.querySelector('.h3-stage-shell');
      if(this.deviceResult.parentElement!==stage.parentElement||this.deviceResult.nextElementSibling!==stage)stage.before(this.deviceResult);
    }else if(this.deviceResult.parentElement!==this.root.querySelector('.h3-stage-shell'))this.root.querySelector('.h3-stage-shell').append(this.deviceResult);
    if(this.deviceResult.innerHTML===markup){const retry=this.deviceResult.querySelector('[data-device-result-retry]');if(retry)retry.disabled=this.controlBusy.has(id);return;}
    this.deviceResult.innerHTML=markup;
    this.deviceResult.querySelector('[data-device-result-open]')?.addEventListener('click',()=>{
      if(this.edit||this.busy||this.experience?.overlayEditor?.active||!this.catalog.devices.some(device=>device.entity_id===id))return;
      if(this.select({type:'device',id})!==false)this.focusDeviceOperation?.(id);
    });
    this.deviceResult.querySelector('[data-device-result-retry]')?.addEventListener('click',()=>{
      if(this.edit||this.busy||this.experience?.overlayEditor?.active)return;
      window.dispatchEvent(new CustomEvent('homesense-device-result-retry',{detail:{id}}));
    });
    const retry=this.deviceResult.querySelector('[data-device-result-retry]');if(retry)retry.disabled=this.controlBusy.has(id);
  }
  airerControls(d) {
    const placement=this.layout?.devices?.find(p=>p.entityId===d?.entity_id);
    if(!placement||!['drying_rack','concealed_drying_rack'].includes(resolvedDeviceModel(d,placement)))return null;
    return airerControlModel(d,placement,globalThis.DeviceModel,{catalog:this.catalog,busy:this.controlBusy.has(d.entity_id),lightBusy:resolveAirerLight(placement,this.catalog)?this.controlBusy.has(resolveAirerLight(placement,this.catalog).entity_id):false});
  }
  bindInlineDeviceActions(root) {
    root.querySelectorAll('[data-device-action]').forEach(button=>button.onclick=()=>{
      const owner=button.closest?.('[data-airer-owner]');
      if(button.closest?.('.h3-room-card-grid')&&(!this.el('properties').contains(button)||!this.roomOwnsDevice(owner?.dataset.airerOwner||button.dataset.deviceId)||this.controlBusy?.has(button.dataset.deviceId)&&button.dataset.deviceAction!=='stop'))return;
      if(owner){const source=this.catalog.devices.find(d=>d.entity_id===owner.dataset.airerOwner),current=source&&this.airerControls(source);if(!current||![...current.actions,...(current.light?.actions||[])].some(a=>a.entityId===button.dataset.deviceId&&a.key===button.dataset.deviceAction&&!a.disabled))return;}
      this.openControl(button.dataset.deviceId,{action:{key:button.dataset.deviceAction,value:button.dataset.deviceValue===undefined?undefined:JSON.parse(button.dataset.deviceValue)}});
    });
  }
  inlineDeviceActions(d,{panel=false,laundryRaw=false,compact=false}={}) {
    if(this.edit || !d)return '';
    const airer=this.airerControls(d);if(airer)return airerControlsMarkup(airer);
    if(!laundryRaw){const group=laundryGroups(this.catalog.devices).find(g=>g.members.some(member=>member.entity_id===d.entity_id));if(group){const controls=[laundryPowerMember(group)].flat().filter(Boolean);if(panel&&!controls.length&&group.kind!=='laundry')return devicePanelMarkup(d,{model:globalThis.DeviceModel,busy:this.controlBusy.has(d.entity_id),presentation:'full',operation:this.deviceFeedback?.get(d.entity_id)});return controls.map(device=>panel?devicePanelMarkup(device,{model:globalThis.DeviceModel,busy:this.controlBusy.has(device.entity_id),presentation:group.kind==='laundry'?'compact':'full',operation:this.deviceFeedback?.get(device.entity_id)}):this.inlineDeviceActions(device,{laundryRaw:true,compact})).join('');}}
    if(panel)return devicePanelMarkup(d,{model:globalThis.DeviceModel,busy:this.controlBusy.has(d.entity_id),presentation:'full',operation:this.deviceFeedback?.get(d.entity_id)});
    const actions=globalThis.DeviceModel.inlineActions(d).slice(0,compact?3:undefined),busy=this.controlBusy.has(d.entity_id);
    return actions.length ? `<div class="device-inline-actions" role="group" aria-label="${esc(globalThis.DeviceModel.describe(d).name+' 快捷操作')}">${actions.map(a=>`<button type="button" data-device-action="${esc(a.key)}" data-device-id="${esc(d.entity_id)}" ${a.value===undefined?'':`data-device-value="${esc(JSON.stringify(a.value))}"`} ${a.disabled||busy&&a.key!=='stop'?'disabled':''}>${esc(a.label)}</button>`).join('')}</div>` : '';
  }
  updateInlineStates() {
    // The usual closed-inspector path allocates no index; visible controls share
    // one lookup table instead of scanning the whole catalog for each row.
    let devices,placedIds;
    const fridgeGroup=fridgeBindingGroup(this.layout,this.selected,this.catalog),fridgeStates=new Map((fridgeGroup?.members||[]).map(d=>[d.entity_id,d]));
    const deviceFor=id=>fridgeStates.get(id)||(devices ||= new Map(this.catalog.devices.map(device=>[device.entity_id,device]))).get(id);
    this.root.querySelectorAll('[data-room-device-state]').forEach(node=>{
      const device=deviceFor(node.dataset.roomDeviceState);
      const placed=(placedIds ||= new Set((this.layout?.devices||[]).map(placement=>placement.entityId))).has(node.dataset.roomDeviceState);
      const text=(device?globalThis.DeviceModel.describe(device).value:'暂不可用')+(node.dataset.roomDevicePlacementStatus??(placed?'':' · 已关联，尚未定位'));
      if(node.textContent!==text)node.textContent=text;
      const row=node.closest?.('[data-room-device-id]');
      if(row){const on=String(Boolean(device&&device.available!==false&&device.stateObservation?.status!=='stale'&&device.state==='on'));if(row.dataset.on!==on)row.dataset.on=on;}
    });
    this.root.querySelectorAll('[data-laundry-state]').forEach(node=>{const device=deviceFor(node.dataset.laundryState);const text=device?globalThis.DeviceModel.describe(device).value:'状态待确认';if(node.textContent!==text)node.textContent=text;});
    this.root.querySelectorAll('[data-device-action]').forEach(button=>{
      if(button.closest?.('[data-airer-owner]'))return;
      const device=deviceFor(button.dataset.deviceId);
      const value=button.dataset.deviceValue===undefined?undefined:JSON.parse(button.dataset.deviceValue);
      const action=device&&globalThis.DeviceModel.inlineActions(device).find(a=>a.key===button.dataset.deviceAction&&JSON.stringify(a.value)===JSON.stringify(value));
      const allowed=action&&!action.disabled;
      if(action){if(button.textContent!==action.label)button.textContent=action.label;const label=globalThis.DeviceModel.describe(device).name+' · '+action.label;if(button.getAttribute?.('aria-label')!==label)button.setAttribute('aria-label',label);}
      const disabled=!allowed||this.controlBusy.has(button.dataset.deviceId)&&button.dataset.deviceAction!=='stop';
      if(button.disabled!==disabled)button.disabled=disabled;
      const busy=String(this.controlBusy.has(button.dataset.deviceId));if(button.getAttribute?.('aria-busy')!==busy)button.setAttribute('aria-busy',busy);
    });
    this.root.querySelectorAll('[data-airer-owner]').forEach(section=>{
      const device=deviceFor(section.dataset.airerOwner);
      const current=device?this.airerControls(device):null;
      if(!syncAirerControls(section,current)){section.outerHTML=airerControlsMarkup(current);this.bindInlineDeviceActions(this.root);}
    });
    this.root.querySelectorAll('[data-panel-controls]').forEach(panel=>syncDevicePanelControls(panel,{device:deviceFor(panel.dataset.deviceId),model:panel.closest?.('.h3-room-power')?this.roomPowerModel():globalThis.DeviceModel,busy:this.controlBusy.has(panel.dataset.deviceId),operation:this.deviceFeedback?.get(panel.dataset.deviceId)}));
    this.root.querySelectorAll('[data-laundry-panel]').forEach(panel=>syncLaundryPanel(panel,{getDevice:deviceFor,model:globalThis.DeviceModel}));
    this.root.querySelectorAll('[data-fridge-panel]').forEach(panel=>syncFridgePanel(panel,{group:fridgeGroup,members:fridgeGroup?.members||[],model:globalThis.DeviceModel}));
    this.syncRoomPowerIcons();
    this.renderRoomDeviceFeedback();
  }
  syncRoomPowerIcons() {
    this.root.querySelectorAll('.h3-room-power [data-panel-action="power"]').forEach(button=>{
      button.title=button.getAttribute('aria-label')||'电源';
      button.textContent='⏻';
    });
  }
  roomOwnsDevice(id) {
    if(!this.active||this.edit||this.busy||this.familyTransition||this.experience?.overlayEditor?.active||this.selected?.type!=='room')return false;
    const room=this.layout?.rooms?.find(room=>room.id===this.selected.id);
    return !!room&&devicesForRoom(this.layout,this.catalog,room,G.displayRole,this.showAux).some(row=>row.id===id&&row.device?.entity_id===id);
  }
  roomPowerModel() {
    const model=globalThis.DeviceModel;
    return {...model,panelControls(device){
      const controls=model.panelControls(device),domain=device.entity_id.split('.')[0];
      return {...controls,actions:controls.actions.filter(action=>action.key==='power').map(action=>({...action,label:(device.state==='off'?'开启':'关闭')+(domain==='switch'?'开关':'灯光')})),ranges:[],selects:[]};
    }};
  }
  roomPowerMarkup(device) {
    if(this.edit||!device||! /^(light|switch)\./.test(device.entity_id))return '';
    return `<div class="h3-room-power">${devicePanelMarkup(device,{model:this.roomPowerModel(),busy:this.controlBusy.has(device.entity_id),operation:this.deviceFeedback?.get(device.entity_id)})}</div>`;
  }
  renderRoomDeviceFeedback() {
    if(!this.root?.querySelectorAll)return;
    this.root.querySelectorAll('[data-room-feedback]').forEach(node=>{
      const id=node.dataset.roomFeedback,device=this.catalog.devices.find(device=>device.entity_id===id);
      const result=(this.roomOwnsDevice(id)||this.furnitureOwnsLight?.(id)||this.furnitureOwnsAppliance?.(id))&&this.deviceFeedback?.get(id);
      const visibleResult=result?.phase==='accepted'&&result.settled!==false?{...result,message:'设备尚未确认结果，请刷新状态'}:result;
      const markup=visibleResult?feedbackMarkup(visibleResult,device,{operation:true,recentConfirmation:true}):'';
      node.hidden=!markup;
      if(node.innerHTML!==markup){
        node.innerHTML=markup;
        node.querySelector('[data-device-result-retry]')?.addEventListener('click',()=>{
          if(!(this.roomOwnsDevice(id)||this.furnitureOwnsLight?.(id)||this.furnitureOwnsAppliance?.(id))||this.controlBusy.has(id))return;
          window.dispatchEvent(new CustomEvent('homesense-device-result-retry',{detail:{id}}));
        });
      }
      const retry=node.querySelector('[data-device-result-retry]');if(retry)retry.disabled=this.controlBusy.has(id);
    });
  }
  furnitureOwnsLight(id) {
    if(!this.active||this.edit||this.busy||this.familyTransition||this.experience?.overlayEditor?.active||this.catalog?.sourceReady===false||this.catalog?.stateObservation?.status==='stale'||this.selected?.type!=='furniture')return false;
    const item=this.scene?.furnitureData?.(this.selected.id),device=this.catalog.devices.find(d=>d.entity_id===id);
    return Boolean(item&&furnitureLightIds(item).includes(id)&&lightBindingCandidate(device));
  }
  furnitureOwnsAppliance(id) {
    if(!this.active||this.edit||this.busy||this.familyTransition||this.experience?.overlayEditor?.active)return false;
    const group=fridgeBindingGroup(this.layout,this.selected,this.catalog);
    return Boolean(group?.ready&&group.members.some(d=>d.entity_id===id));
  }
  controlsDevice(id) {
    if(this.selected?.type==='room')return this.catalog?.sourceReady!==false&&this.catalog?.stateObservation?.status!=='stale'&&/^(light|switch)\./.test(id)&&this.roomOwnsDevice(id);
    if(this.selected?.type==='furniture')return this.furnitureOwnsLight(id)||this.furnitureOwnsAppliance(id);
    if(!this.active||this.edit||this.selected?.type!=='device')return false;
    if(this.selected.id===id)return true;
    return laundryGroups(this.catalog.devices).some(group=>group.members.some(d=>d.entity_id===this.selected.id)&&group.members.some(d=>d.entity_id===id));
  }
  showSpatialDevice(id) {
    if(!this.active||this.edit||this.busy||this.familyTransition)return false;
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return false;
    const target=spatialDeviceNavigationTarget(this.catalog,this.layout,id);
    if(!target)return false;
    // Cameras keep their explicit live-view flow; navigating other devices never actuates.
    if(id.startsWith('camera.'))return this.activateDevice(id);
    if(this.select({type:'device',id:target.id})!==true)return false;
    if(this.inspectorToggle?.collapsed)this.inspectorToggle.restore();
    if(target.focusId)this.locateDevice(target.focusId);
    else this.status('设备尚未定位，仍可在此查看状态与使用已提供的控制。');
    return true;
  }
  focusDeviceOperation(id) {
    if(!this.active||this.edit||this.busy||this.familyTransition||this.experience?.overlayEditor?.active)return false;
    const target=spatialDeviceNavigationTarget(this.catalog,this.layout,id);
    if(!target?.focusId)return false;
    if(this.scene?.viewFraming==='device'&&this.scene?.focusedDeviceId===target.focusId)return true;
    // Navigation cannot block or replace the original capability-checked command.
    return this.locateDevice?.(target.focusId,{announce:false})===true;
  }
  openControl(id, { quick = false, action, panelAction } = {}) {
    if(this.familyNavigationBound&&this.familyTransition)return false;
    if(panelAction&&['room','furniture'].includes(this.selected?.type)&&!this.furnitureOwnsAppliance(id)&&(panelAction.key!=='power'||panelAction.value!==undefined))return false;
    if(panelAction&&!this.controlsDevice(id))return false;
    // A clean position editor still owns the pointer; leaving checks never authorize actuation.
    if(this.experience?.overlayEditor?.active&&(quick||action||panelAction))return;
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return;
    const d = this.catalog.devices.find((d) => d.entity_id === id);
    if (!d) return;
    if (this.edit) {
      this.select({ type: "device", id });
      return;
    }
    if(id.startsWith("camera.")&&!action&&!panelAction)return this.activateDevice(id);
    console.info('[DeviceControl] '+JSON.stringify({step:'pin_click',domain:id.split('.')[0],quick}));
    if(panelAction){
      if(globalThis.DeviceModel.panelActionAllowed?.(d,panelAction.key,panelAction.value)){this.focusDeviceOperation?.(id);this.control(d,'panel-action',{key:panelAction.key,value:panelAction.value});}
      return;
    }
    if(action){
      const allowed=globalThis.DeviceModel.inlineActions(d).some(a=>!a.disabled&&a.key===action.key&&JSON.stringify(a.value)===JSON.stringify(action.value));
      if(allowed||globalThis.DeviceModel.quickActionAllowed?.(d,action.key,action.value)){this.focusDeviceOperation?.(id);this.control(d,'action',{key:action.key,value:action.value});}
      return;
    }
    if(quick&&globalThis.DeviceModel.primaryIntent(d)==='toggle')this.focusDeviceOperation?.(id);
    this.control(d, quick && globalThis.DeviceModel.primaryIntent(d) === 'toggle' ? 'toggle' : 'details');
  }
  viewButtons(top) {
    this.syncInteriorViewButton?.();
    const interior=Boolean(this.scene?.interiorView);this.el('cut')?.setAttribute('aria-pressed',String(Boolean(this.scene?.cutaway)));
    if(this.el('cut'))this.el('cut').textContent=this.scene?.cutaway?'剖切墙体':'完整墙体';
    this.applyDaylight?.();
    this.el("top").setAttribute("aria-pressed", String(top));
    this.el("perspective").setAttribute(
      "aria-pressed",
      String(!interior && !top && !this.scene?.presentation),
    );
    this.el("overview").setAttribute(
      "aria-pressed",
      String(!interior && !top && !!this.scene?.presentation),
    );
    this.el('perspective').setAttribute('aria-label',!interior&&!top&&!this.scene?.presentation?'环绕查看（当前）':'环绕查看');
  }
  async setEdit(edit) {
    const enteringObjectEdit=Boolean(edit)&&!this.edit&&['device','furniture'].includes(this.selected?.type);
    if(Boolean(edit)!==this.edit)this.partitionEditor?.contextChanged?.();
    if(this.positionPicking)this.setPositionPicking?.(false,{announce:false});
    if(!edit)this.rotationControl?.abort();
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return false;
    if(!edit&&this.drawing){this.status("轮廓仍在描绘，请先完成（Enter）或明确取消（Escape），当前草稿已保留。",true);return false;}
    if (this.pendingProperties && !this.applyProperties()) return false;
    if (!edit && this.dirty) {
      if (!await HomeUI.confirm({title:"保存布局后返回浏览？",message:"当前草稿尚未保存。保存成功后返回浏览；取消会保留输入并继续编辑。",action:"保存并返回",cancel:"继续编辑"}))return false;
      await this.save();if(this.dirty)return false;
    }
    if (this.drawing && !edit) {
      this.drawing = null;
      this.scene?.setDraft([]);
    }
    if (!edit) this.clearLightPreview();
    if(!edit)this.objectDialog?.close?.({restoreFocus:false});
    if(edit&&!this.edit){this.resetAnalyticsEdit?.();this.trackProduct?.('feature_open',{feature:'layout'});}
    this.edit = edit;
    this.root.dataset.edit = String(this.edit);
    if(edit){this.root.querySelector('.h3-family-empty')?.remove();this.root.dataset.familyUnmodeled='false';}
    this.root.dataset.spacesOpen = String(edit);
    this.scene?.setEdit(edit);
    if(edit&&this.experience)this.experience.setMode("3d",{persist:false});
    this.renderScene();
    this.viewButtons(edit || Boolean(this.scene?.top));
    this.renderLabels();
    this.renderSpaces?.();
    this.renderProperties();
    this.renderButtons();
    this.renderDeviceResult?.();
    this.experience?.reconcileLayout({force:true});
    if(enteringObjectEdit)this.inspectorToggle?.fold();
    this.status(
      edit
        ? "布局编辑中：仅改变 3D 展示，不控制设备。"
        : this.dirty
          ? "已结束编辑，仍有未保存的修改；点击保存布局或撤销。"
          : "点击灯光、风扇标记直接开关；其他设备就地操作，更多调节查看详情。未定位设备以示意位置展示。",
    );
  }
  syncLightEditorState() {
    if(!this.edit||this.selected?.type!=='device'||!this.selected.id.startsWith('light.')||this.lightPreviewId)return;
    const device=this.catalog.devices.find(device=>device.entity_id===this.selected.id),node=this.el('properties').querySelector('[data-light-status]');
    if(!node||node.dataset.error==='true')return;
    const signature=JSON.stringify([this.selected.id,device?.state,device?.available,device?.stateObservation?.status,device?.attributes?.brightness]);
    if(signature===this.lightEditorState)return;this.lightEditorState=signature;
    const known=device&&device.available!==false&&device.stateObservation?.status!=='stale';
    node.textContent=!known||!['on','off'].includes(device?.state)?'设备状态待确认，已暂停光影。':device.state==='off'?'实际灯光已关闭；光影已关闭。':'实际灯光已开启'+(Number.isFinite(device.attributes?.brightness)?' · 亮度 '+Math.round(device.attributes.brightness/255*100)+'%':'')+'，光影跟随 HA。';
  }
  clearLightPreview() {
    this.lightPreviewId = null;
    this.scene?.setLightingPreview?.(null);
    const body=this.el("properties"),button=body?.querySelector('[data-light-preview]');
    if(button){
      button.setAttribute('aria-pressed','false');
      button.textContent='预览光影（仅 3D）';
      const status=body.querySelector('[data-light-status]');
      if(status)status.textContent='预览已结束，按设备实际状态显示。';
    }
  }
  renderOpeningProperties(body,s) {
    const opening=this.layout.rooms.find(r=>r.id===s.id)?.openings[s.openingIndex];if(!opening){this.selected={type:'room',id:s.id};this.renderProperties();return;}
    this.el('inspectorTitle').textContent='门窗';
    body.innerHTML=`<h2>直接调整门窗</h2><p>在图上拖动中间把手移动，拖两端改变宽度。松开即应用，可撤销。</p><label>款式<select data-opening-kind>${Object.entries({door:'平开门',sliding:'落地推拉门',window:'窗',glazing:'落地玻璃窗',passage:'开放通道'}).map(([v,t])=>`<option value="${v}" ${v===opening.type?'selected':''}>${t}</option>`).join('')}</select></label><label>饰面<select data-opening-finish ${!['door','sliding'].includes(opening.type)?'disabled':''}><option value="">默认饰面</option><option value="concealed" ${opening.finish==='concealed'?'selected':''}>隐形格栅饰面</option></select></label>${opening.type==='sliding'?`<label>门扇<select data-opening-panels><option value="2" ${opening.panels!==4?'selected':''}>两大扇</option><option value="4" ${opening.panels===4?'selected':''}>四扇</option></select></label>`:''}<label>宽度（米）<input data-opening-width type="number" min="0.3" max="40" step="any" value="${opening.width}"></label><button data-opening-details type="button">详细编辑</button><button data-opening-room type="button">返回空间属性</button>`;
    body.querySelector('[data-opening-kind]').onchange=e=>applyOpeningPatch(this,{type:e.target.value});body.querySelector('[data-opening-finish]').onchange=e=>applyOpeningPatch(this,{finish:e.target.value||undefined});body.querySelector('[data-opening-width]').onchange=e=>applyOpeningPatch(this,{width:Number(e.target.value)});const panels=body.querySelector('[data-opening-panels]');if(panels)panels.onchange=e=>applyOpeningPatch(this,{panels:Number(e.target.value)});
    body.querySelector('[data-opening-details]').onclick=e=>this.openOpening(s.openingIndex,e.target,s.id);body.querySelector('[data-opening-room]').onclick=()=>this.select({type:'room',id:s.id});this.inspectorToggle?.sync(s);
  }
  closeInspector() {
    const roomId=!this.edit&&this.selected?.type==='room'?this.selected.id:null;
    if(this.select(null)!==true)return false;
    if(roomId){
      const label=this.labelNodes?.find(row=>row.room.id===roomId)?.node;
      (label&&!label.hidden?label:this.el('immersive'))?.focus();
    }
    return true;
  }
  syncRoomCardPanel() {
    const panel=this.el('inspector'),body=this.el('properties');
    if(!panel||!body)return;
    const room=!this.edit&&this.selected?.type==='room'?this.layout?.rooms?.find(room=>room.id===this.selected.id):null;
    const previous=this.roomCardSelection;
    this.roomCardSelection=room?.id||null;
    this.syncRoomLabelFocus?.();
    if(previous!==this.roomCardSelection){this.roomCardExpanded=false;body.scrollTop=0;}
    panel.dataset.roomCards=String(Boolean(room));
    panel.setAttribute('aria-label',room?room.name+'的设备':'属性面板');
    const state=room&&!panel.hidden?(this.roomCardExpanded?'expanded':'open'):'closed';
    const changed=this.root.dataset.roomPanel!==state;
    this.root.dataset.roomPanel=state;
    let expand=panel.querySelector('[data-room-sheet-expand]');
    if(!expand){
      expand=panel.ownerDocument.createElement('button');expand.type='button';expand.dataset.roomSheetExpand='';
      this.el('closeInspector').before(expand);
      expand.onclick=()=>{this.roomCardExpanded=!this.roomCardExpanded;this.syncRoomCardPanel();};
    }
    expand.hidden=!room;
    expand.textContent=this.roomCardExpanded?'↧':'↥';
    expand.title=this.roomCardExpanded?'恢复半屏':'展开面板';
    expand.setAttribute('aria-label',this.roomCardExpanded?'恢复半屏设备面板':'展开设备面板');
    expand.setAttribute('aria-expanded',String(Boolean(this.roomCardExpanded)));
    const title=this.el('inspectorTitle');title.hidden=Boolean(room);
    let heading=panel.querySelector('.h3-room-card-heading');
    if(!heading){
      heading=panel.ownerDocument.createElement('div');heading.className='h3-room-card-heading';
      heading.innerHTML='<select data-room-card-select aria-label="切换房间"></select><small class="h3-room-card-count"></small>';
      title.before(heading);
      const select=heading.querySelector('select');
      select.onchange=()=>{if(this.selected?.type==='room'&&this.roomCardSelection===this.selected.id)this.enterRoom(select.value);};
    }
    heading.hidden=!room;
    if(room){
      const select=heading.querySelector('select');
      const options=this.layout.rooms.map(item=>`<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
      if(select.innerHTML!==options)select.innerHTML=options;
      select.value=room.id;
      const represented=boundFridgeEntities(this.layout,this.catalog),fridges=(room.decor?.items||[]).filter(item=>!item.hidden&&item.appearance?.type==='fridge'&&item.haDeviceId).length;
      heading.querySelector('small').textContent=String(devicesForRoom(this.layout,this.catalog,room,G.displayRole,this.showAux).filter(row=>!represented.has(row.id)).length+fridges)+' 设备';
    }
    const close=this.el('closeInspector');close.setAttribute('aria-label',room?'关闭房间设备面板':'关闭属性面板');
    if(this.inspectorToggle){
      this.inspectorToggle.foldButton.setAttribute('aria-label',room?'收起房间设备面板':'收起属性面板');
      this.inspectorToggle.restoreButton.textContent=room?'房间设备':'展开属性';
      this.inspectorToggle.restoreButton.setAttribute('aria-label',room?'展开房间设备面板':'展开属性面板');
    }
    if(changed||previous!==this.roomCardSelection){
      const win=this.root.ownerDocument?.defaultView;
      if(win?.requestAnimationFrame){
        if(this.roomCardLayoutFrame)win.cancelAnimationFrame(this.roomCardLayoutFrame);
        this.roomCardLayoutFrame=win.requestAnimationFrame(()=>{
          this.roomCardLayoutFrame=0;
          const rect=this.el('scene')?.getBoundingClientRect();
          if(rect)this.scene?.resizeViewport?.(rect,{reframe:true,smooth:true});
        });
      }
    }
  }
  deviceInspectorKey(id) {
    const devices=this.catalog?.devices||[],group=laundryGroups(devices).find(row=>row.members.some(member=>member.entity_id===id));
    return JSON.stringify([id,this.catalogSource?.sourceRevision,group?.kind,group?.members||[devices.find(device=>device.entity_id===id)||null]]);
  }
  renderProperties() {
    this.clearAnglePreview();
    this.rotationControl?.sync();
    const panel = this.el("inspector"),
      body = this.el("properties"),
      s = this.selected;
    const inspectorScroll=captureInspectorScroll(body);
    if (this.lightPreviewId && (!this.edit || s?.type!=="device" || s.id!==this.lightPreviewId)) this.clearLightPreview();
    panel.dataset.opening=String(this.edit&&s?.type==='room'&&Number.isInteger(s.openingIndex));
    panel.hidden = !s;
    if (!s) {this.inspectorToggle?.sync(null);this.syncRoomCardPanel();restoreInspectorScroll(body,null,inspectorScroll);return;}
    if(this.edit&&s.type==='room'&&Number.isInteger(s.openingIndex)){this.renderOpeningProperties(body,s);restoreInspectorScroll(body,s,inspectorScroll);return;}
    let html = "";
    const field = (key, label, value, min = -80, max = 80, step = 0.1) =>
      `<label>${label}<input data-prop="${key}" type="number" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;

    const angleControl=(value)=>`<div class="h3-angle-control"><label>方向（°）<input data-angle-number data-prop="rotation" type="number" required min="-180" max="180" step="any" value="${esc(value)}"></label><input data-angle-slider type="range" min="-180" max="180" step="1" value="${esc(value)}" aria-label="拖动调整方向"><div class="h3-angle-steps"><button type="button" data-angle-step="-15" aria-label="左转15度">↶ 15°</button><button type="button" data-angle-reset aria-label="方向归零">归零</button><button type="button" data-angle-step="15" aria-label="右转15度">15° ↷</button></div><p data-angle-status role="status" aria-live="polite">${esc(value)}° · 点击图上的角度，展开滑条与快捷方向</p></div>`;
    const editorSection=(title,content)=>`<fieldset class="h3-editor-section"><legend>${title}</legend>${content}</fieldset>`;
    const palette=(key)=>`<div class="h3-color-palette" role="group" aria-label="常用颜色">${(key==='color'&&s?.type==='furniture'?FurnitureLibrary.furniturePalette(this.scene.furnitureData(s.id)).map(row=>row.color):['#e8dfd1','#b58863','#675344','#415d67','#7b8582','#b8948a','#f2f2ee','#303a3d']).map(color=>`<button type="button" data-color-key="${key}" data-color-value="${color}" style="--swatch:${color}" aria-label="选择颜色 ${color}" title="${color}"></button>`).join('')}</div>`;
    const spaceOptions = (value) =>
      '<option value="">不关联 HA 空间</option>' +
      this.catalog.spaces
        .map(
          (v) =>
            `<option value="${esc(v.id)}" ${v.id === value ? "selected" : ""}>${esc(v.name)}</option>`,
        )
        .join("");
    if (s.type === "catalog") {
      this.el("inspectorTitle").textContent = "设备清单";
      html = `<h2>查找设备</h2><p>选择已放置的设备，直接在户型中定位。</p><label class="h3-check"><input type="checkbox" data-show-aux ${this.showAux ? "checked" : ""}> 显示辅助实体与传感器</label>${this.edit ? '<button class="secondary" data-clean-aux>从布局移除辅助实体</button>' : ""}<label>设备搜索<input class="h3-search" data-device-search placeholder="名称、空间或类型，如：卧室 灯" aria-label="搜索 3D 设备" value="${esc(this.query)}"></label><label>HA 空间筛选<select data-catalog-space aria-label="HA 空间筛选"><option value="">全部空间</option>${this.catalog.spaces.map((v) => `<option value="${esc(v.id)}" ${this.catalogSpace === v.id ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label><label>放置状态<select data-catalog-placement aria-label="放置状态"><option value="">全部状态</option><option value="placed" ${this.catalogPlacement === "placed" ? "selected" : ""}>已放置</option><option value="unplaced" ${this.catalogPlacement === "unplaced" ? "selected" : ""}>未放置</option></select></label><p data-catalog-count role="status"></p><div class="h3-device-list" data-device-list></div><button data-catalog-more hidden>加载更多</button>`;
    } else if (s.type === "room") {
      const room = this.layout.rooms.find((r) => r.id === s.id);
      if (!room) {
        this.select(null);
        return;
      }
      this.el("inspectorTitle").textContent = this.edit
        ? "空间属性"
        : "房间设备";
      const linked = this.catalog.spaces.find((v) => v.id === room.spaceId);
      const roomMetadata=`<p>${this.layout.plan&&!this.layout.plan.calibration ? "尺寸待校准" : G.area(room.points).toFixed(1)+" ㎡"} · ${room.height} 米层高${linked ? " · " + esc(linked.name) : " · 未关联 HA 空间"}</p>`;
      let roomEvidence='';
      html = this.edit?`<h2>${esc(room.name)}</h2>`+roomMetadata:'';
      if (this.edit) {
        html += '<div class="h3-row-actions"><button type="button" id="h3-room-outline" data-room-outline>校正轮廓</button><button type="button" data-room-partition>划分空间</button></div>';
        const xs = room.points.map((p) => p.x),
          zs = room.points.map((p) => p.z);
        html += `<label>名称<input data-prop="name" type="text" maxlength="60" value="${esc(room.name)}"></label><label>关联 HA 空间<select data-prop="spaceId">${spaceOptions(room.spaceId)}</select></label><div class="h3-fields">${field("width", "整体宽度（米）", +(Math.max(...xs) - Math.min(...xs)).toFixed(2), 0.5, 40)}${field("depth", "整体长度（米）", +(Math.max(...zs) - Math.min(...zs)).toFixed(2), 0.5, 40)}${field("height", "层高（米）", room.height, 1, 6)}</div><details class="h3-position-fields"><summary>位置与标记</summary><div class="h3-fields">${field("x", "位置 X（米）", room.x)}${field("z", "位置 Z（米）", room.z)}${field("rotation", "旋转角度（°）", room.rotation, -180, 180, 1)}</div><label>空间标记颜色<input data-prop="color" type="color" value="${room.color}"></label></details><p>俯视时可拖动轮廓顶点。缩放空间会同步调整其设备展示位置。</p><div class="h3-row-actions"><button data-add-opening>添加门窗</button><button type="button" data-room-connections>空间通路</button><button data-delete class="h3-danger">移除此空间</button></div>${room.openings.length ? "<p>门窗 · " + room.openings.map((o, i) => `<button data-edit-opening="${i}" aria-label="编辑第 ${i + 1} 个门窗">${({door:"门",window:"窗",glazing:"落地玻璃窗",passage:"开放通道",sliding:"推拉门"})[o.type]} ${i + 1} · 编辑</button>`).join(" ") + "</p>" : ""}`;
      } else {
        const observed=this.roomObservedRooms?.find(value=>value.id===room.id);
        const visual=roomPresence(room,observed,{stale:this.roomObservationInactive!==false||this.roomObservedRevision!==this.catalogSource?.sourceRevision,now:Date.now()});
        roomEvidence=`<details class="h3-room-evidence"><summary>空间信息与判断依据</summary>${roomMetadata}<p data-presence-status>${esc(visual.kind==='vacant'?'无人':visual.label||'占用待确认')}</p><button class="secondary" data-presence-details>查看判断依据</button><button class="secondary" data-focus>重新聚焦此空间</button></details>`;
      }
      if (this.edit) {
        const decor = {
          kind: "auto",
          rotation: 0,
          x: 0,
          z: 0,
          scale: 1,
          floor: "auto",
          wallColor: "#e5e1d6",
          ...room.decor,
        };
        const floor=G.floorAppearance(room);
        html += `<section class="h3-floor-settings"><h3>地板</h3><label>材质<select data-prop="decor.floor" aria-label="地板材质">${G.floorCatalog.map(option=>`<option value="${option.id}" ${decor.floor===option.id?'selected':''}>${option.label}</option>`).join('')}</select></label><label>颜色<input type="color" data-prop="decor.floorColor" aria-label="地板颜色" value="${floor.color}"></label><button class="secondary" data-reset-floor-color ${floor.customColor?'':'disabled'}>恢复材质原色</button><p>仅改变此空间的展示；保存布局后保留。</p></section>`;
        html += `<button type="button" data-furnish-room>布置空间</button><details class="h3-decor-settings"><summary>墙面与已有示意家具</summary><label>墙面颜色<input type="color" data-prop="decor.wallColor" value="${decor.wallColor}"></label><div class="h3-fields">${field("decor.rotation", "家具方向（°）", decor.rotation, -180, 180, 15)}${field("decor.scale", "家具比例", decor.scale, 0.4, 1.2, 0.1)}${field("decor.x", "横向偏移比例", decor.x, -0.3, 0.3, 0.05)}${field("decor.z", "纵向偏移比例", decor.z, -0.3, 0.3, 0.05)}</div></details>`;
      }
      if (this.edit && room.spaceId)
        html +=
          "<p>关联空间后自动补充常用设备，指示灯等辅助实体默认不放入。已有位置和隐藏选择保持不变，也可从添加对象中手动选择。</p>";
      const laundryLabels=laundryNames(this.catalog.devices,{placedIds:this.layout.devices.map(p=>p.entityId)});
      const linkedFridges=(room.decor?.items||[]).filter(item=>!item.hidden&&item.appearance?.type==='fridge'&&item.haDeviceId),fridgeIds=boundFridgeEntities(this.layout,this.catalog);
      const devices = devicesForRoom(this.layout, this.catalog, room, G.displayRole, this.showAux).filter(row=>this.edit||!fridgeIds.has(row.id));
      if(!this.edit)this.el("inspectorTitle").textContent=room.name+" · "+(devices.length+linkedFridges.length)+" 项设备";
      html += (this.edit?`<div class="h3-panel-section"><strong>空间中的设备</strong><span>${devices.length} 项</span></div>`:'')+`<div class="h3-device-list${this.edit?'':' h3-room-card-grid'}">${devices.map(({id,device,placement,linkedFurniture=[],positionKind})=>{
        const model=device&&globalThis.DeviceModel.describe(device),linkedLabel=linkedFurniture.some(link=>link.kind==='mirror_light')?'镜灯':linkedFurniture.some(link=>link.kind==='background_light')?'背景灯':linkedFurniture.length?'柜灯':'',nativeName=laundryLabels.get(id)||deviceDisplayName(device,placement),name=placement?.nameSource==='custom'?deviceDisplayName(device,placement):linkedLabel?linkedLabel+' · '+nativeName:nativeName,placementStatus=positionKind==='furniture_linked'?(linkedLabel==='镜灯'?' · 随镜面显示':' · 随家具显示'):placement?'':' · 已关联，尚未定位';
        const action=this.edit?'编辑位置':'详情';
        const domain=id.split('.')[0],known=device&&device.available!==false&&device.stateObservation?.status!=='stale'&&!['unknown','unavailable'].includes(device.state);
        return `<div class="h3-room-device" data-domain="${esc(domain)}" data-on="${Boolean(known&&device.state==='on')}" data-room-device-id="${esc(id)}"><button data-room-device-control="${esc(id)}" aria-label="${esc(action+' '+name)}" ${device||this.edit?'':'disabled'}><span class="h3-room-card-name">${esc(name)}<small class="h3-room-card-state" data-room-device-state="${esc(id)}" data-room-device-placement-status="${esc(placementStatus)}">${esc(model?.value||'暂不可用')}${esc(placementStatus)}</small></span>${this.edit?`<span>${esc(action)} ›</span>`:''}</button>${this.roomPowerMarkup(device)||this.inlineDeviceActions(device,{compact:true})}${this.edit?'':`<div class="h3-room-feedback" data-room-feedback="${esc(id)}" hidden></div>`}</div>`;
      }).join('')||'<p>此空间暂无关联设备，可在空间管理中查看归属。</p>'}</div>`;
      if(!this.edit){
        html+=linkedFridges.map(item=>`<button type="button" data-furniture-select="${esc(room.id+'::'+item.id)}" class="h3-room-device"><span>${esc(item.name||'冰箱')}</span><small>温度、箱门与常用功能 ›</small></button>`).join('');
        html+=roomEvidence;
      }
      const furnishings = this.scene?.listFurniture?.(room.id) || [];
      if(this.edit)html += `<div class="h3-panel-section"><strong>家具与示意电器</strong><button data-add-object>＋ 添加</button></div><div class="h3-device-list">${furnishings.map((item) => `<button data-furniture-select="${esc(item.id)}"><span>${esc(item.label)}</span><small>${item.hidden ? "已移除 · 可恢复" : "示意模型"}</small></button>`).join("") || "<p>尚无家具模型，可点击添加。</p>"}</div>`;
    } else if (s.type === "furniture") {
      const item = this.scene?.furnitureData?.(s.id);
      if (!item) {
        this.select(null);
        return;
      }
      this.el("inspectorTitle").textContent = "家具与示意电器";
      const fridge=fridgeBindingGroup(this.layout,s,this.catalog);
      if(fridge&&!this.edit)this.el('inspectorTitle').textContent='冰箱控制';
      html = fridge&&!this.edit?'':`<h2>${esc(item.label)}</h2><p>${fridge?'已关联 HA 冰箱 · 状态以设备回报为准':furnitureLightIds(item).length?'灯光按关联设备状态显示':'示意模型 · 不代表已联网的真实设备'}</p>`;
      if (this.edit) {
        html += `<label>名称<input data-prop="name" maxlength="60" value="${esc(item.label)}"></label>${furnitureSizeMarkup(this.furnitureSizeState())}${editorSection("方向",angleControl(item.rotation))}<fieldset class="h3-editor-section"><legend>外观</legend>${FurnitureLibrary.appearanceEditor('furniture',FurnitureLibrary.furnitureAppearance(item),{typeLabel:'家具类型'})}<label>家具颜色<input data-prop="color" type="color" value="${esc(item.color||item.effectiveColor||item.defaultColor||'#808080')}"><small>${item.color?"自定义主体颜色":"模型默认主体颜色"}</small></label>${palette("color")}<button type="button" data-reset-furniture-color>恢复默认配色</button></fieldset><p data-furniture-turn-status role="status" aria-live="polite">当前方向 ${esc(item.rotation)}°</p><details class="h3-furniture-fields"><summary>精确位置</summary><div class="h3-fields">${field("x", "空间内 X（米）", item.x, -80, 80, .001)}${field("z", "空间内 Z（米）", item.z, -80, 80, .001)}${field("y", "垂直偏移（米）", Math.max(0,(this.scene?.furnitureNodes?.get(s.id)?.position.y??.12)-.12),0,this.layout.rooms.find(r=>r.id===item.roomId)?.height||6,.001)}</div></details><p>拖动模型移动，点击角度展开滑条与快捷方向。</p>${item.model?'<button type="button" data-furniture-copy>复制这个对象</button>':'<p class="muted">选择家具样式后可复制。</p>'}${item.hidden ? "<button data-furniture-restore>恢复到空间</button>" : '<button data-delete class="h3-danger">移除这个对象</button>'}`;
        if(['stacked_washer','stacked_washer_overhead'].includes(item.model))html+='<button type="button" data-split-laundry>拆分洗衣机与干衣机</button>';
        if(G.supportsFurnitureLight(item))html+=`<label>内置装饰灯回路<select data-prop="lightEntityId"><option value="">不关联</option>${lightBindingChoices(this.catalog.devices,item.lightEntityId).map(row=>`<option value="${esc(row.id)}" ${row.current?'selected':''}>${esc(row.unavailable?(row.device?'当前关联（需检查）：'+deviceDisplayName(row.device):'当前关联设备暂不可用'):deviceDisplayName(row.device))}</option>`).join('')}</select></label><p class="muted">内置灯跟随此设备状态；多个灯可共用同一回路，关联不会操作设备。</p>`;
        if(fridgeFurnitureRecord(this.layout,s))html+='<div data-fridge-binding></div>';
        html+=`<button type="button" data-decorative-lights>编辑装饰灯${item.decorativeLights?.length?`（${item.decorativeLights.length}盏自定义）`:""}</button>`;
      } else {
        if(fridge)html+='<button type="button" data-locate-appliance>查看机身状态</button>'+fridgePanel(fridge,{model:globalThis.DeviceModel,controls:d=>devicePanelMarkup(d,{busy:this.controlBusy.has(d.entity_id),operation:this.deviceFeedback?.get(d.entity_id)})});
        else if(fridgeFurnitureRecord(this.layout,s))html+='<p>尚未关联 HA 设备，可编辑此冰箱完成关联。</p>';
        for(const id of furnitureLightIds(item)){const linked=this.catalog.devices.find(d=>d.entity_id===id),allowed=lightBindingCandidate(linked);html+=`<section class="h3-furniture-light-circuit"><strong>${item.appearance?.type==='mirror_cabinet'?'镜灯':item.appearance?.type==='wallpanel'?'背景灯':'柜灯'}${furnitureLightIds(item).length>1?' · '+esc(linked?deviceDisplayName(linked):id):''}</strong><p data-room-device-state="${esc(id)}" data-room-device-placement-status="">${esc(linked?globalThis.DeviceModel.describe(linked).value:'暂不可用')}</p>${allowed?this.roomPowerMarkup(linked):''}<div data-room-feedback="${esc(id)}" hidden></div><button data-linked-furniture-light="${esc(id)}" ${allowed?'':'disabled'}>更多灯光设置</button>${allowed?'':'<p class="muted">关联设备暂不可用或需检查，可编辑此家具修复关联。</p>'}</section>`;}
      }
      for(const id of furnitureLightIds(item))html+=this.lightCircuitMarkup(id);
        if(!this.edit)html += "<button data-edit-object>编辑这个对象</button>";
    } else if (s.type === "device") {
      const d = this.catalog.devices.find((d) => d.entity_id === s.id),
        placement = this.layout.devices.find((p) => p.entityId === s.id)||(!this.edit?this.visibleDevices().find(p=>p.entityId===s.id):null),
        linkedFurniture=!this.edit&&this.layout.rooms.some(r=>r.decor?.items?.some(item=>item.lightEntityId===s.id||item.decorativeLights?.some(light=>light.lightEntityId===s.id)))?linkedFurnitureLightContext(this.layout,s.id):[],
        room = placement
          ? this.layout.rooms.find((r) => r.id === placement.roomId)
          : linkedFurniture.length?this.layout.rooms.find(r=>r.id===linkedFurniture[0].roomId):null;
      this.el("inspectorTitle").textContent = this.edit
        ? "设备展示位置"
        : "设备详情";
      html = `<h2>${esc(placement?.nameSource==='custom'?deviceDisplayName(d,placement):laundryNames(this.catalog.devices).get(s.id)||deviceDisplayName(d,placement))}</h2><p>${d ? (/^(sensor|binary_sensor)\./.test(d.entity_id)?`<span data-laundry-state="${esc(d.entity_id)}">${esc(globalThis.DeviceModel.describe(d).value)}</span>`:esc(this.airerControls(d)?.value||globalThis.DeviceModel.describe(d).value)) : "当前 HA 中不可用"}${room ? " · " + esc(room.name) : " · 尚未放置"}${placement?.inferredPosition?" · 位置示意":""}</p>`;
      if (!this.edit) {
        const group=d?laundryGroups(this.catalog.devices,{placedIds:this.layout.devices.map(p=>p.entityId)}).find(g=>g.members.some(member=>member.entity_id===d.entity_id)):null;
        html += group?.kind==='laundry'?laundryPanel(group,{model:globalThis.DeviceModel,controls:device=>this.inlineDeviceActions(device,{panel:true,laundryRaw:true})}):this.inlineDeviceActions(d,{panel:true});
        if(d&&(d.entity_id.startsWith('light.')||linkedFurniture.length||placement?.appearance?.type==='light')){
          const members=listCircuitMembers(this.layout,s.id).filter(member=>member.enabled!==false),count=members.reduce((sum,member)=>sum+(member.count||1),0);
          if(count>1)html+=`<p class="h3-circuit-context">同一开关控制 ${count} 处灯光，开关与调光按原设备能力统一执行。</p>`;
        }
        if(d&&['camera','sensor','binary_sensor'].includes(d.entity_id.split('.')[0]))html+=`<div class="h3-observation-actions">${d.entity_id.startsWith('camera.')?'<button type="button" data-observation-camera>查看摄像头画面</button>':''}${room?'<button type="button" data-observation-room>查看所在空间</button>':''}</div>`;
        const coverDisplay=this.scene?.deviceNodes?.get(s.id)?.userData?.coverDisplay;
        if(coverDisplay?.state?.movement)html+='<p class="muted" data-cover-motion-note>虚线帘布表示运动方向，实际开度以 HA 回报为准。</p>';
        if(placement){const screen=this.scene?.deviceNodes?.get(s.id)?.userData?.televisionDisplay;html+=`<div class="h3-device-quick-actions"><button type="button" data-locate-device>${screen?'查看屏幕':'定位到设备'}</button></div>`;}
        let deviceSettings=linkedFurniture.length?`<p class="muted">关联家具：${esc(linkedFurniture.map(item=>item.name).join('、'))}</p>`:'';
        if(group&&group.members.length>1&&group.kind!=='laundry')deviceSettings+=`<details><summary>其他功能与设备信息（${group.members.length-1}）</summary><div class="h3-device-list">${group.members.filter(member=>member.entity_id!==d.entity_id).map(member=>`<button data-room-device-details="${esc(member.entity_id)}"><span>${esc(deviceDisplayName(member))}</span><small>${esc(globalThis.DeviceModel.describe(member).value)} ›</small></button>${this.inlineDeviceActions(member,{laundryRaw:true})}`).join('')}</div></details>`;
        html += `<details class="h3-device-settings"><summary>设备设置</summary><div class="h3-device-settings-body">${d&&(d.entity_id.startsWith('light.')||placement?.appearance?.type==='light'||linkedFurnitureLightContext(this.layout,s.id).length)?this.lightCircuitMarkup(s.id):''}${deviceSettings}<div class="h3-row-actions"><button data-edit-object>调整外观与位置</button><button data-control ${d ? "" : "disabled"}>更多设备功能与信息</button></div></div></details>`;
      } else {
        if(d&&(d.entity_id.startsWith('light.')||placement?.appearance?.type==='light'))html+=this.lightCircuitMarkup(s.id);
        if(placement)html+='<button type="button" data-locate-device>定位到设备</button>';
        html += lightEditorMarkup({device:d,placement,previewActive:this.lightPreviewId===s.id});
        html += `<label>展示名称<input data-prop="name" maxlength="60" value="${esc(deviceDisplayName(d,placement))}"></label><label>3D 所属空间<select data-prop="roomId"><option value="">请选择空间</option>${this.layout.rooms.map((r) => `<option value="${r.id}" ${r.id === placement?.roomId ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>`;
        if (placement) {
        const presentation=this.scene?.devicePresentation?.get(placement.entityId);
        const reasons={'room-boundary':'模型超出空间边界','furniture-overlap':'与家具重叠','device-overlap':'与其他设备重叠','render-budget':'当前模型数量较多','inferred-location':'位置尚未校准'};
        if(presentation?.markerOnly)html+=`<p class="h3-model-fallback" role="status">当前显示定位标记：${esc(reasons[presentation.reason]||'模型暂不适合当前位置')}。调整位置或尺寸后会重新检查。</p><button type="button" data-device-reposition>就近放置</button>`;

          let installationActions='';
          if(['drying_rack','concealed_drying_rack'].includes(resolvedDeviceModel(d,placement))){
            const airer=placement.airer||{},mapping=airer.liftMapping||(d?.coverSemantics?.positionDirection==='down'?'open_down':'open_up'),linked=airer.lightEntityId||'auto';
            installationActions+=`<label>升降方向<select data-prop="airer.liftMapping"><option value="open_up" ${mapping==='open_up'?'selected':''}>100% 为收起</option><option value="open_down" ${mapping==='open_down'?'selected':''}>100% 为降下</option></select></label><label>晾衣架照明<select data-prop="airer.lightEntityId"><option value="auto" ${linked==='auto'?'selected':''}>自动关联同一 HA 设备的灯</option><option value="none" ${linked==='none'?'selected':''}>不关联</option>${!['auto','none'].includes(linked)&&!this.catalog.devices.some(e=>e.entity_id===linked)?`<option value="${esc(linked)}" selected>当前关联灯暂不可用</option>`:''}${this.catalog.devices.filter(e=>e.entity_id.startsWith('light.')).map(e=>`<option value="${esc(e.entity_id)}" ${linked===e.entity_id?'selected':''}>${esc(deviceDisplayName(e))}</option>`).join('')}</select></label><p class="muted">升降按 HA 回报开度示意；方向相反时可切换。照明独立跟随关联灯的状态。</p>`;
          }
          if(resolvedDeviceModel(d,placement)==='media_player'){
            const mount=placement.appearance?.mount||'stand';
            installationActions+=`<label>安装方式<select data-prop="appearance.mount"><option value="stand" ${mount==='stand'?'selected':''}>放在电视柜上</option><option value="wall" ${mount==='wall'?'selected':''}>壁挂</option></select></label>`;
            const supports=this.televisionSupports(placement);
            if(mount==='stand')installationActions+=supports.length?`<div class="h3-tv-support"><label>放置到电视柜<select data-tv-support>${supports.map(item=>`<option value="${esc(item.id)}">${esc(item.label)}</option>`).join('')}</select></label><button type="button" data-tv-place>放到电视柜上</button><p class="muted">按柜面高度和朝向摆放，保存布局后保留。</p></div>`:'<div class="h3-tv-support"><p>先添加电视柜，再将电视放到柜面。</p><button type="button" data-tv-add-cabinet>添加电视柜</button></div>';
          }
          html += `<fieldset class="h3-editor-section h3-installation"><legend>安装位置</legend>${field("y", "离地高度（米）", placement.y, 0, room.height, "any")}<div class="h3-size-steps"><button type="button" data-device-height-step="-.1">降低 10 厘米</button><button type="button" data-device-height-step=".1">升高 10 厘米</button></div><div class="h3-fields">${field("x", "空间内 X（米）", placement.x, -80, 80, "any")}${field("z", "空间内 Z（米）", placement.z, -80, 80, "any")}</div>${installationActions}${resolvedDeviceModel(d,placement)==='climate'?'<button type="button" data-wall-climate-mount>按壁挂位置放置</button>':''}<p>图上拖动调整位置；这里设置安装高度。</p></fieldset>`;
          html += furnitureSizeMarkup(this.furnitureSizeState()) + editorSection("方向",angleControl(placement.rotation));
          const automaticAppearance = FurnitureLibrary.deviceAppearance(placement.appearance);
          const appearance = automaticAppearance.type==='auto'&&resolvedDeviceModel(d,placement)==='camera'
            ? {...automaticAppearance,type:'camera'} : automaticAppearance;
          html += `<fieldset class="h3-device-appearance h3-editor-section"><legend>外观</legend>${FurnitureLibrary.appearanceEditor('device',appearance,{typeLabel:'展示类型'})}<label>展示颜色<input data-prop="appearance.color" type="color" value="${appearanceColor(s.id, appearance)}"></label>${palette("appearance.color")}<p>只改变 3D 外观，不改变实际设备类型或控制能力。</p><button data-reset-appearance>恢复自动样式</button></fieldset>`;
        }
        if (placement)
          html += `<label class="h3-check"><input data-featured type="checkbox" ${placement.featured ? "checked" : ""}> 在 3D 中始终显示</label><p>模型放置受限时显示定位标记，可调整位置或尺寸。</p><button data-delete class="h3-danger">从 3D 中移除</button>`;
        else
          html += "<p>选择一个布局空间后会放置在其内部，随后可拖动校准。</p>";
        if (d?.space)
          html += `<p>HA 关联：${esc(d.space.name)}${d.space.provenance === "name-inference" ? "（仅名称推断，未自动放置）" : ""}。展示位置不会修改该关联。</p>`;
      }
    } else if (s.type === "plan") {
      if(!this.edit){panel.hidden=true;return;}
      const p = this.layout.plan;
      if (!p) {
        panel.hidden = true;
        return;
      }
      this.el("inspectorTitle").textContent = "户型底图";
      html = `<h2>校准与对齐</h2><p>${p.calibration ? "已按已知长度标定" : "尺寸尚未标定，面积仅为预览估计"} · 图片仅保存在本机</p><button data-calibrate>校准尺寸</button><div class="h3-fields">${field("x", "位置 X（米）", p.x)}${field("z", "位置 Z（米）", p.z)}${field("rotation", "旋转角度（°）", p.rotation, -180, 180, 1)}${field("opacity", "透明度", p.opacity, 0, 1, 0.05)}</div><div class="h3-row-actions"><button data-trace>描绘空间</button><button data-delete class="h3-danger">移除底图</button></div>`;
    }
    if (this.edit && html.includes("data-prop"))
      html +=
        '<div class="h3-editor-actions"><small>应用到草稿，再保存布局</small><button type="button" data-cancel-properties disabled>取消输入</button><button type="button" data-apply-properties class="h3-primary" disabled>应用属性</button></div>';
    const deviceSettingsWasOpen = !this.edit && s.type==='device' && this.deviceSettingsSelection===s.id && body.querySelector(".h3-device-settings")?.open;
    this.deviceSettingsSelection = !this.edit && s.type==='device' ? s.id : null;
    const lightAdvancedWasOpen = body.querySelector("[data-light-advanced]")?.open;
    const positionWasOpen = body.querySelector(".h3-position-fields")?.open;
    const decorWasOpen = body.querySelector(".h3-decor-settings")?.open;
    const appearanceWasOpen = body.querySelector(".h3-device-appearance")?.open;
    const furnitureFieldsOpen = body.querySelector(
      ".h3-furniture-fields",
    )?.open;
    body.innerHTML = html;
    this.inspectorFingerprint = !this.edit && s.type==='device' ? this.deviceInspectorKey(s.id) : null;
    if(deviceSettingsWasOpen && body.querySelector(".h3-device-settings"))body.querySelector(".h3-device-settings").open=true;
    if(this.edit){
      for(const [key,label,prefixOptions]of [['lightEntityId','内置装饰灯回路',[['','不关联']]],['airer.lightEntityId','晾衣架照明',[['auto','自动关联同一 HA 设备的灯'],['none','不关联']]]]){
        const existing=body.querySelector(`[data-prop="${key}"]`);if(!existing)continue;
        const roomId=s.type==='furniture'?s.id.split('::')[0]:this.layout.devices.find(p=>p.entityId===s.id)?.roomId;
        const picker=createBindingPicker({document:body.ownerDocument,getContext:()=>({catalog:this.catalog,layout:this.layout,roomId,kind:'light',eligible:device=>key==='lightEntityId'?lightBindingCandidate(device):device.entity_id?.startsWith('light.')}),currentId:existing.value,prefixOptions,label,attributes:{'data-prop':key},onChange:()=>body.oninput?.({target:picker.select})});
        existing.closest('label').replaceWith(picker.root);
      }
    }
    body.querySelector("[data-room-connections]")?.addEventListener("click",event=>{if(this.pendingProperties&&!this.applyProperties())return;openRoomConnections({app:this,roomId:s.id,trigger:event.currentTarget.isConnected?event.currentTarget:this.root.querySelector("[data-room-connections]")});});
    body.querySelector("[data-locate-device]")?.addEventListener("click",()=>this.locateDevice(s.id));
    body.querySelector("[data-calibrate]")?.addEventListener("click",()=>this.calibratePlan());
    const positionDetails = body.querySelector(".h3-position-fields");
    if (positionDetails && positionWasOpen) positionDetails.open = true;
    const decorDetails = body.querySelector(".h3-decor-settings");
    if (decorDetails && decorWasOpen) decorDetails.open = true;
    const appearanceDetails = body.querySelector(".h3-device-appearance");
    if (appearanceDetails && appearanceWasOpen) appearanceDetails.open = true;
    body
      .querySelector("[data-reset-appearance]")
      ?.addEventListener("click", () => this.property("appearance", null));
    body.querySelectorAll('[data-device-height-step]').forEach(button=>button.addEventListener('click',()=>this.adjustDeviceHeight(Number(button.dataset.deviceHeightStep))));
    body.querySelector('[data-wall-climate-mount]')?.addEventListener('click',()=>this.repositionDevice(true));
    body.querySelector('[data-device-reposition]')?.addEventListener('click',()=>this.repositionDevice());
    body.querySelector('[data-tv-place]')?.addEventListener('click',()=>this.placeTelevisionOnCabinet(body.querySelector('[data-tv-support]')?.value));
    body.querySelector('[data-tv-add-cabinet]')?.addEventListener('click',()=>this.openAddObject(this.layout.devices.find(p=>p.entityId===s.id)?.roomId,{model:'tvstand'}));
    const furnitureFields = body.querySelector(".h3-furniture-fields");
    if (furnitureFields && furnitureFieldsOpen) furnitureFields.open = true;
    this.propertyValues = new Map(
      [...body.querySelectorAll("[data-prop]")].map((input) => [
        input.dataset.prop,
        input.value,
      ]),
    );
    this.pendingProperties = false;
    if (lightAdvancedWasOpen && body.querySelector('[data-light-advanced]')) body.querySelector('[data-light-advanced]').open=true;
    bindLightEditor({root:body,previewActive:this.lightPreviewId===s.id,
      apply:()=>{this.clearLightPreview();return !this.pendingProperties||this.applyProperties();},
      previewSettings:settings=>{
        if(!this.edit||this.selected?.type!=='device'||this.selected.id!==s.id)return false;
        const accepted=this.scene?.setLightingSettingsPreview?.(s.id,settings)===true;
        if(accepted){this.lightPreviewId=s.id;const button=body.querySelector('[data-light-preview]');if(button){button.setAttribute('aria-pressed','true');button.textContent='结束光影预览';}}
        return accepted;
      },
      preview:active=>{
        if (!this.edit || this.selected?.type!=='device' || this.selected.id!==s.id) return false;
        const accepted=this.scene?.setLightingPreview?.(active?s.id:null)===true;
        if(accepted){
          this.lightPreviewId=active?s.id:null;
          if(active){const placement=this.layout.devices.find(device=>device.entityId===s.id);if(placement)this.scene?.focusRoom?.(placement.roomId,{select:false});}
          this.renderProperties();
        }
        return accepted;
      },
      reset:()=>{this.clearLightPreview();this.property('lighting',null);},
    });
    const applianceLocate=body.querySelector('[data-locate-appliance]');if(applianceLocate)applianceLocate.onclick=()=>{
      if(!this.active||this.edit||this.selected?.type!=='furniture')return;
      if(globalThis.matchMedia?.('(max-width: 720px)').matches)this.inspectorToggle?.fold();
      const host=this.el('scene'),stage=this.root.querySelector('.h3-stage-shell'),point=workspaceFocusPoint(host.clientWidth,host.clientHeight,visibleWorkspaceRects(stage));
      if(point)this.scene?.focusDevice(this.selected.id,{screenPoint:point,furniture:true});
    };
    const fridgeBinding=body.querySelector('[data-fridge-binding]'),fridgeRecord=fridgeFurnitureRecord(this.layout,s);
    if(fridgeBinding&&fridgeRecord){
      const picker=createBindingPicker({document,getContext:()=>({catalog:fridgeBindingCatalog(this.catalog),layout:this.layout,roomId:fridgeRecord.room.id,recommends:d=>d.recommended===true}),currentId:fridgeRecord.item.haDeviceId||'',label:'关联 HA 冰箱',onChange:id=>{if(!this.edit||this.selected?.id!==s.id)return;if(this.pendingProperties&&!this.applyProperties())return;this.property('haDeviceId',id||null);}});
      fridgeBinding.append(picker.root);
    }
    body.querySelector('[data-room-partition]')?.addEventListener('click',event=>this.openRoomPartition(this.selected?.id,event.currentTarget));
    body.querySelector('[data-room-outline]')?.addEventListener('click',event=>this.openRoomOutline(this.selected?.id,event.currentTarget));
    body.querySelector('[data-furnish-room]')?.addEventListener('click',()=>this.furnishing.open(this.selected?.id));
    body.querySelector('[data-reset-floor-color]')?.addEventListener('click',()=>{
      if(this.pendingProperties&&!this.applyProperties())return;
      this.property('decor.floorColor',null);
    });
    body.querySelectorAll('[data-prop="appearance.type"],[data-prop="appearance.style"],[data-prop="appearance.material"],[data-prop="appearance.mount"],[data-prop="decor.floor"],[data-prop="decor.floorColor"]').forEach(input=>{
      input.onchange=()=>this.applyProperties();
    });
    body.querySelector('[data-reset-furniture-color]')?.addEventListener('click',()=>{
      if(this.pendingProperties&&!this.applyProperties())return;
      this.property('color',null);
    });
    body.querySelectorAll('[data-color-key]').forEach(button=>button.onclick=()=>{
      const input=body.querySelector(`[data-prop="${button.dataset.colorKey}"]`);
      if(input){input.value=button.dataset.colorValue;this.pendingProperties=true;this.applyProperties();}
    });
    const slider=body.querySelector('[data-angle-slider]'),number=body.querySelector('[data-angle-number]');
    if(slider&&number){
      slider.oninput=()=>{number.value=slider.value;body.oninput({target:number});};
      slider.onchange=()=>this.applyProperties();
      number.onchange=()=>this.applyProperties();
    }
    body.querySelectorAll('[data-angle-step],[data-angle-reset]').forEach(button=>button.onclick=()=>{
      if(!number||!this.edit||this.busy)return;
      const current=number.value.trim()===''?NaN:Number(number.value);
      if(!Number.isFinite(current)||!number.checkValidity()){number.reportValidity();return;}
      const angle=button.hasAttribute('data-angle-reset')?0:((current+Number(button.dataset.angleStep)+540)%360)-180;
      number.value=String(angle);if(slider)slider.value=String(angle);
      this.pendingProperties=true;this.applyProperties();
    });
    body.oninput = (event) => {
      if (!event.target.matches("[data-prop]")) return;
      if(this.selected?.type==='room'&&event.target.dataset.prop==='spaceId'){
        const room=this.layout.rooms.find(room=>room.id===this.selected.id);
        if(room)this.applyHaRoomName(body.querySelector('[data-prop="name"]'),event.target.value,{originalName:room.name,previousSpaceId:room.spaceId});
      }
      this.pendingProperties = [...body.querySelectorAll("[data-prop]")].some(
        (input) => input.value !== this.propertyValues.get(input.dataset.prop),
      );
      this.renderButtons();
      syncPropertyActions(body,{pending:this.pendingProperties,busy:this.busy});
      if(event.target.matches('[data-angle-number]')){
        if(slider)slider.value=event.target.value;
        this.previewAngle(event.target.value.trim()===''?NaN:Number(event.target.value));
      }
    };
    body.querySelector('[data-prop="spaceId"]')?.addEventListener('change',event=>body.oninput(event));
    body.querySelector('[data-cancel-properties]')?.addEventListener('click',()=>this.cancelPropertyInputs());
    body
      .querySelector("[data-apply-properties]")
      ?.addEventListener("click", () => this.applyProperties());
    body
      .querySelector("[data-add-object]")
      ?.addEventListener("click", () => this.openAddObject(s.id));
    body
      .querySelector("[data-edit-object]")
      ?.addEventListener("click", () => this.setEdit(true));
    body
      .querySelector("[data-furniture-restore]")
      ?.addEventListener("click", () => this.property("hidden", false));
    if(['furniture','device'].includes(s.type)&&this.edit)bindFurnitureSize({body,getState:()=>this.furnitureSizeState(),prepare:()=>!this.pendingProperties||this.prepareSizeProperties(),apply:scale=>this.resizeFurniture(scale),applyAxes:axisScale=>this.resizeAxes(axisScale),onLockChange:locked=>{this.sizeLocked=locked;}});
    body.querySelector('[data-split-laundry]')?.addEventListener('click',event=>this.openLaundrySplit(event.currentTarget));
    body.querySelector('[data-furniture-copy]')?.addEventListener('click',()=>this.copyFurniture());
    body.querySelectorAll("[data-furniture-turn]").forEach(button => {
      button.onclick = () => this.turnFurniture(Number(button.dataset.furnitureTurn));
    });
    body.querySelectorAll("[data-furniture-select]").forEach(
      (button) =>
        (button.onclick = () =>
          this.select({
            type: "furniture",
            id: button.dataset.furnitureSelect,
          })),
    );
    const detailSource=this.catalogSource?.sourceRevision;
    const ownsDetailButton=button=>this.active!==false&&!this.busy&&!this.familyTransition&&body.contains(button)&&button.isConnected!==false&&this.selected?.type===s.type&&this.selected?.id===s.id&&this.catalogSource?.sourceRevision===detailSource;
    body.querySelectorAll('[data-room-device-control]').forEach(button=>button.onclick=()=>{const id=button.dataset.roomDeviceControl;if(!ownsDetailButton(button))return;if(this.edit)return this.openControl(id);if(s.type!=='room'||!this.roomOwnsDevice(id))return;this.showSpatialDevice(id);});
    this.bindInlineDeviceActions(body);
    body.querySelectorAll('[data-light-circuit-edit]').forEach(button=>button.onclick=()=>{if(body.contains(button)&&this.selected?.type===s.type&&this.selected?.id===s.id)this.openLightCircuit(button.dataset.lightCircuitEdit,button);});
    body.querySelectorAll('[data-decorative-lights]').forEach(button=>button.onclick=()=>{if(this.edit&&s.type==='furniture'&&this.selected?.id===s.id&&body.contains(button))this.openDecorativeLights(s.id,button);});
    body.querySelectorAll('[data-linked-furniture-light]').forEach(button=>button.onclick=()=>{
      if(this.edit||s.type!=='furniture'||this.selected?.type!=='furniture'||this.selected.id!==s.id||!body.contains(button))return;
      const item=this.scene?.furnitureData?.(s.id),id=button.dataset.linkedFurnitureLight,device=this.catalog.devices.find(d=>d.entity_id===id);
      if(item&&furnitureLightIds(item).includes(id)&&lightBindingCandidate(device))this.openControl(id);
    });
    body.querySelectorAll('[data-panel-controls]').forEach(devicePanel=>{devicePanel.homeSenseCanControl=()=>this.controlsDevice(devicePanel.dataset.deviceId);bindDevicePanelControls(devicePanel,{model:devicePanel.closest?.('.h3-room-power')?this.roomPowerModel():globalThis.DeviceModel,getDevice:()=>this.controlsDevice(devicePanel.dataset.deviceId)?this.catalog.devices.find(d=>d.entity_id===devicePanel.dataset.deviceId):null,isBusy:id=>this.controlBusy.has(id),getOperation:()=>this.deviceFeedback?.get(devicePanel.dataset.deviceId),refresh:()=>{const id=devicePanel.dataset.deviceId;if(!devicePanel.isConnected||!this.controlsDevice(id)||this.controlBusy.has(id))return;window.dispatchEvent(new CustomEvent('homesense-device-state-refresh',{detail:{id}}));},execute:(key,value)=>this.openControl(devicePanel.dataset.deviceId,{panelAction:{key,value}})});});
    body.querySelectorAll('[data-room-device-details]').forEach(button=>button.onclick=()=>{if(!ownsDetailButton(button)||this.edit||!this.controlsDevice(button.dataset.roomDeviceDetails))return;this.showSpatialDevice(button.dataset.roomDeviceDetails);});
    const observationCurrent=button=>this.active!==false&&!this.edit&&!this.busy&&s.type==='device'&&this.selected?.type==='device'&&this.selected.id===s.id&&body.contains(button);
    body.querySelectorAll('[data-observation-camera]').forEach(button=>button.onclick=()=>{if(observationCurrent(button)&&s.id.startsWith('camera.'))this.activateDevice(s.id);});
    body.querySelectorAll('[data-observation-room]').forEach(button=>button.onclick=()=>{if(!observationCurrent(button))return;const placement=this.layout.devices.find(row=>row.entityId===s.id),room=this.layout.rooms.find(row=>row.id===placement?.roomId);if(room&&this.select({type:'room',id:room.id})===true)this.scene?.focusRoom?.(room.id,{select:false});});

    body.onchange = (event) => {
      if (event.target.matches("select[data-prop],input[type=color][data-prop]")) this.applyProperties();
    };
    body.onkeydown = (event) => {
      if (
        event.key === "Enter" &&
        !event.isComposing &&
        event.target.matches("input[data-prop]")
      ) {
        event.preventDefault();
        this.applyProperties();
      }
    };
    body.querySelector('[data-presence-details]')?.addEventListener('click',()=>{
      const context=this.experience?.context;if(!context)return;
      context.selectRoom(s.id);context.details.open=true;context.q('[data-hc-basis]').open=true;context.loadBasis();
    });
    body
      .querySelector("[data-focus]")
      ?.addEventListener("click", () => this.scene?.focusRoom(s.id));
    body
      .querySelector("[data-control]")
      ?.addEventListener("click", () => this.openControl(s.id));
    body
      .querySelector("[data-delete]")
      ?.addEventListener("click", () => this.removeSelected());
    if(s?.type==='device'&&s.id.startsWith('vacuum.')){const info=document.createElement('p');info.textContent=this.scene?.deviceNodes?.get(s.id)?.userData?.positionStatus||'位置示意 · 未提供可靠地图坐标';body.append(info);const button=document.createElement('button');button.type='button';button.textContent='地图位置与校准';button.onclick=()=>openVacuumMapEditor({app:this,entity:this.catalog.devices.find(d=>d.entity_id===s.id),placement:this.layout.devices.find(d=>d.entityId===s.id),trigger:button});body.append(button);}
    body
      .querySelector("[data-add-opening]")
      ?.addEventListener("click", () => this.openOpening());
    body
      .querySelector("[data-trace]")
      ?.addEventListener("click", () => this.openRoomDialog("draw"));
    body.querySelectorAll('[data-edit-opening]').forEach(button=>button.onclick=()=>this.select({type:'room',id:s.id,openingIndex:Number(button.dataset.editOpening),wall:this.layout.rooms.find(r=>r.id===s.id)?.openings[Number(button.dataset.editOpening)]?.wall}));
    body
      .querySelector("[data-show-aux]")
      ?.addEventListener("change", (e) => this.setAux(e.target.checked));
    body
      .querySelector("[data-featured]")
      ?.addEventListener("change", (e) =>
        this.property("featured", e.target.checked),
      );
    for (const [selector, key] of [
      ["data-catalog-space", "catalogSpace"],
      ["data-catalog-placement", "catalogPlacement"],
    ])
      body
        .querySelector("[" + selector + "]")
        ?.addEventListener("change", (e) => {
          this[key] = e.target.value;
          this.catalogLimit = 40;
          this.renderCatalogList();
        });
    body.querySelector("[data-catalog-more]")?.addEventListener("click", () => {
      this.catalogLimit += 40;
      this.renderCatalogList();
    });
    body.querySelector("[data-clean-aux]")?.addEventListener("click", () => {
      const next = clone(this.layout);
      const auxiliary = new Set(
        this.catalog.devices
          .filter((d) => G.displayRole(d) === "auxiliary")
          .map((d) => d.entity_id),
      );
      const removed = next.devices.filter((d) => auxiliary.has(d.entityId));
      next.devices = next.devices.filter((d) => !auxiliary.has(d.entityId));
      next.hiddenDevices = [
        ...new Set([
          ...(next.hiddenDevices || []),
          ...removed.map((d) => d.entityId),
        ]),
      ];
      this.commit(
        next,
        "已从草稿移除 " +
          removed.length +
          " 个辅助实体，可撤销；保存后生效。HA 设备保持不变。",
      );
    });
    this.bindDeviceList(body);
    const search = body.querySelector("[data-device-search]");
    if (search) {
      search.oninput = () => {
        this.query = search.value;
        this.catalogLimit = 40;
        this.renderCatalogList();
      };
      search.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();body.querySelector('[data-device-select]')?.click();}};
      this.renderCatalogList();
    }
    this.inspectorToggle?.sync(this.selected);
    this.syncRoomCardPanel();
    this.syncRoomPowerIcons();
    this.renderDeviceResult?.();
    syncPropertyActions(body,{pending:this.pendingProperties,busy:this.busy});
    restoreInspectorScroll(body,s,inspectorScroll);
  }
  cancelPropertyInputs() {
    if(!this.edit||!this.pendingProperties||this.busy)return false;
    restorePropertyInputs(this.el("properties"),this.propertyValues);
    this.clearAnglePreview();this.clearLightPreview();
    this.pendingProperties=false;this.renderProperties();this.renderButtons();
    this.status("已取消未应用的输入，已应用的布局草稿保持不变。");
    return true;
  }
  openDeviceSearch() {
    if(!this.active||this.busy)return false;
    const previous={query:this.query,space:this.catalogSpace,placement:this.catalogPlacement};
    this.query='';this.catalogSpace='';this.catalogPlacement='placed';this.catalogLimit=40;
    if(this.select({type:'catalog',id:'catalog'})!==true){this.query=previous.query;this.catalogSpace=previous.space;this.catalogPlacement=previous.placement;return false;}
    if(this.inspectorToggle?.collapsed)this.inspectorToggle.restore();
    this.el('properties').querySelector('[data-device-search]')?.focus();
    return true;
  }
  renderCatalogList() {
    const list = this.el("properties").querySelector("[data-device-list]");
    if (!list) return;
    const page = catalogPage({
      layout: this.layout,
      catalog: this.catalog,
      role: G.displayRole,
      query: this.query,
      showAux: this.showAux,
      spaceId: this.catalogSpace,
      placement: this.catalogPlacement,
      limit: this.catalogLimit,
    });
    const devices = page.items;
    const laundryLabels=laundryNames(this.catalog.devices,{placedIds:this.layout.devices.map(p=>p.entityId)});
    const body = this.el("properties");
    body.querySelector("[data-catalog-count]").textContent =
      `显示 ${devices.length} / ${page.total} 项`;
    body.querySelector("[data-catalog-more]").hidden = !page.remaining;
    list.innerHTML =
      devices
        .map(
          (d) =>
            `<button data-device-select="${esc(d.entity_id)}"><span>${esc(this.layout.devices.find(p=>p.entityId===d.entity_id)?.nameSource==='custom'?deviceDisplayName(d,this.layout.devices.find(p=>p.entityId===d.entity_id)):laundryLabels.get(d.entity_id)||deviceDisplayName(d,this.layout.devices.find(p=>p.entityId===d.entity_id)))}</span><small>${esc(this.layout.rooms.find(r=>r.id===this.layout.devices.find(p=>p.entityId===d.entity_id)?.roomId)?.name || d.space?.name || '未关联空间')} · ${this.layout.devices.some(p=>p.entityId===d.entity_id&&!p.hidden)&&!this.layout.hiddenDevices?.includes(d.entity_id) ? "定位" : "未展示"}</small></button>`,
        )
        .join("") || "<p>没有匹配设备。</p>";
    this.bindDeviceList(list);
  }
  bindDeviceList(parent) {
    parent
      .querySelectorAll("[data-device-select]")
      .forEach(
        (button) =>
          (button.onclick = () => {
            const id=button.dataset.deviceSelect;
            const fromSearch=this.selected?.type==='catalog';
            if(this.select({type:'device',id})===true){
              if(fromSearch&&this.visibleDevices().some(p=>p.entityId===id))this.inspectorToggle?.fold();
              this.locateDevice(id);
            }
          }),
      );
  }
  locateDevice(id,{announce=true}={}) {
    if(!this.active||this.busy||!this.scene?.focusDevice)return false;
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return false;
    this.rotationControl?.abort();
    if(this.pendingProperties&&!this.applyProperties())return false;
    const placement=this.visibleDevices().find(p=>p.entityId===id);
    if(!placement){this.status('设备尚未放入当前布局，请先进入编辑放置设备。',true);return false;}
    if(announce&&!this.edit&&this.scene.deviceNodes?.get(id)?.userData?.applianceModelScreen&&globalThis.matchMedia?.('(max-width: 720px)').matches)this.inspectorToggle?.fold();
    const host=this.el('scene'),stage=this.root.querySelector('.h3-stage-shell');
    const point=workspaceFocusPoint(host.clientWidth,host.clientHeight,visibleWorkspaceRects(stage));
    if(!point){this.status('请先收起属性或空间面板，留出查看设备的位置。',true);return false;}
    if(!this.scene.focusDevice(id,{screenPoint:point})){this.status('当前位置暂时无法定位，请重新选择设备。',true);return false;}
    if(!this.edit&&this.scene.deviceNodes?.get(id)?.userData?.televisionDisplay)this.viewButtons(false);
    if(announce)this.status(placement.inferredPosition?'已定位到位置示意，可进入布局编辑校准。':'已定位到设备；仅移动视角，设备位置未改变。');
    return true;
  }
  prepareRotation() {
    if(!this.pendingProperties)return true;
    const changed=[...this.el('properties').querySelectorAll('[data-prop]')].filter(input=>input.value!==this.propertyValues?.get(input.dataset.prop));
    if(changed.length&&changed.every(input=>input.dataset.prop==='rotation')){
      // A rejected angle must not lock the handle: start again from the last valid layout.
      this.clearAnglePreview();this.renderProperties();return true;
    }
    return this.applyProperties();
  }
  deviceRotationState() {
    if(!this.active||!this.edit||this.busy||document.hidden||document.querySelector?.('dialog[open]')||!['device','furniture'].includes(this.selected?.type))return null;
    const furniture=this.selected.type==='furniture';
    const placement=furniture?this.scene?.furnitureData?.(this.selected.id):this.layout.devices.find(d=>d.entityId===this.selected.id);
    const room=this.layout.rooms.find(r=>r.id===placement?.roomId);
    if(!placement||placement.hidden||!room||!this.scene?.point||!this.scene?.project)return null;
    const input=this.el('properties').querySelector('[data-angle-number]');
    const rotation=this.anglePreview&&input?Number(input.value):placement.rotation;
    return {id:this.selected.id,type:this.selected.type,label:furniture?'家具':'设备',directionSign:furniture?-1:1,
      rotation,center:{x:placement.x,z:placement.z},
      point:event=>{const p=this.scene.point(event);return p?G.worldToLocal(room,p):null;},
      project:p=>this.scene.project({...G.localToWorld(room,p),y:.25})};
  }

  toggleObjectProperties() {
    if(!this.active||!this.edit||this.busy||!['furniture','device'].includes(this.selected?.type))return false;
    if(this.inspectorToggle?.collapsed)this.inspectorToggle.restore();else this.inspectorToggle?.fold();
    this.rotationControl?.sync();return true;
  }
  nudgeObject(direction, meters) {
    if(!this.active||!this.edit||this.busy||this.drawing||this.scene?.editNavigation||this.scene?.positionPicking||this.scene?.pointer||this.scene?.drag||this.rotationControl?.drag||!['furniture','device'].includes(this.selected?.type))return false;
    if(this.pendingProperties&&!this.applyProperties())return false;
    const state=this.deviceRotationState();if(!state)return false;
    try {
      const delta=screenDirectionOffset(state.center,state.project,direction,meters);
      if(!delta)throw Error('当前视角不适合平移，请切到俯视后重试。');
      const position={x:+(state.center.x+delta.x).toFixed(3),z:+(state.center.z+delta.z).toFixed(3)};
      if(this.selected.type==='furniture'&&!this.scene.furnitureFits(this.selected.id,position))throw Error('这里会越过边界或与家具重叠，原位置已保留。');
      const next=G.updateProperties(this.layout,this.selected,position);
      if(this.selected.type==='device'){
        const placement=next.devices.find(item=>item.entityId===this.selected.id),room=next.rooms.find(item=>item.id===placement.roomId);
        if(!G.inside(position,room.points))throw Error('这里会超出所属空间，原位置已保留。');
        delete placement.inferredPosition;
        this.validateTelevisionPlacement(next);
      }
      return this.commit(next,`已移动 ${Math.round(meters*100)} 厘米，可撤销；保存布局后保留。`);
    } catch(error) {this.status(error.message,true);return false;}
  }
  clearAnglePreview() {
    if(!this.anglePreview)return;
    this.scene?.previewObjectRotation?.(this.anglePreview.selection,this.anglePreview.rotation);
    this.anglePreview=null;
  }
  previewAngle(rotation) {
    if(!this.edit||this.busy||!['furniture','device'].includes(this.selected?.type))return false;
    const node=this.el('properties').querySelector('[data-angle-status]');
    if(!Number.isFinite(rotation)||rotation < -180||rotation > 180){
      this.clearAnglePreview();
      if(node){node.textContent='方向需要在 −180° 到 180° 之间';node.dataset.error='true';}
      return false;
    }
    if(!this.anglePreview){
      const current=this.selected.type==='furniture'?this.scene?.furnitureData?.(this.selected.id):this.layout.devices.find(d=>d.entityId===this.selected.id);
      if(!current)return false;
      this.anglePreview={selection:{...this.selected},rotation:current.rotation};
    }
    const applied=this.scene?.previewObjectRotation?.(this.selected,rotation);
    if(node){node.textContent=applied===true?`预览 ${rotation}° · 松开后应用`:'当前视图无法预览方向，可应用后查看。';node.dataset.error=String(applied!==true);}
    return applied===true;
  }
  applyProperties({deferRender=false} = {}) {
    this.clearAnglePreview();
    try {
      let next = this.layout;
      const propertyPatch = {};
      let linkedSpaceChanged = false, furnitureGeometryChanged=false,deviceHeightChanged=false;
      for (const input of this.el("properties").querySelectorAll(
        "[data-prop]",
      )) {
        if (input.value === this.propertyValues?.get(input.dataset.prop))
          continue;
        if (input.dataset.prop === "spaceId") linkedSpaceChanged = true;
        if(['y','appearance.mount','appearance.inverted'].includes(input.dataset.prop)||input.dataset.prop==='appearance.style'&&this.selected?.id?.startsWith('camera.'))deviceHeightChanged=true;
        if(["model","appearance.type","appearance.style","appearance.material","x","y","z","rotation","scale"].includes(input.dataset.prop))furnitureGeometryChanged=true;
        if (!input.checkValidity()) throw Error("请检查属性的必填项与数值范围");
        propertyPatch[input.dataset.prop] = input.dataset.valueType==='boolean'?input.value==='true':["number","range"].includes(input.type) ? Number(input.value) : input.value;
      }
      const placement=this.selected?.type==='device'?this.layout.devices.find(item=>item.entityId===this.selected.id):null;
      const inferCameraType=placement&&(Object.hasOwn(propertyPatch,'appearance.style')||Object.hasOwn(propertyPatch,'appearance.inverted'))&&
        !Object.hasOwn(propertyPatch,'appearance.type')&&placement.entityId.startsWith('camera.')&&
        FurnitureLibrary.deviceAppearance(placement.appearance).type==='auto';
      next = G.updateProperties(next,this.selected,inferCameraType?{'appearance.type':'camera',...propertyPatch}:propertyPatch);
      if (linkedSpaceChanged && this.selected?.type === "room") {
        const room = next.rooms.find((r) => r.id === this.selected.id);
        if (room.spaceId)
          next = G.autoPlace(next, {
            devices: this.catalog.devices.filter(
              (d) =>
                d.space?.id === room.spaceId ||
                d.space?.registryId === room.spaceId || d.space?.sourceAreaIds?.includes(room.spaceId),
            ),
          }).layout;
      }
      if (this.selected?.type === "furniture" && furnitureGeometryChanged) {
        const [roomId, key] = this.selected.id.split("::");
        let patch =
          next.rooms
            .find((r) => r.id === roomId)
            ?.decor?.items?.find((item) => item.id === key) || {};
        const retainedSize=this.scene.furnitureAppearanceSize?.(this.selected.id,patch);
        if(retainedSize){
          next=G.setFurniture(next,this.selected.id,retainedSize);
          patch=next.rooms.find(r=>r.id===roomId).decor.items.find(item=>item.id===key);
        }
        if (!this.scene.furnitureFits(this.selected.id, patch))
          throw Error(retainedSize
            ? "已保留原家具尺寸，但新造型仍超出空间或碰到其他家具；原家具未改动。请调整位置或尺寸后重试。"
            : "这个位置或大小会越过边界或与家具重叠，请调整后重试");
      }
      if(deviceHeightChanged)this.validateTelevisionPlacement(next);
      this.pendingProperties = false;
      if (next !== this.layout) this.commit(next, undefined, {deferRender});
      else {
        this.renderButtons();
        this.status("属性与当前布局一致，无需修改。");
      }
      return true;
    } catch (error) {
      this.status(error.message, true);
      const angleStatus=this.el('properties').querySelector('[data-angle-status]');
      if(angleStatus){angleStatus.textContent=error.message;angleStatus.dataset.error='true';}
      return false;
    }
  }
  turnFurniture(delta) {
    if (!this.edit || this.busy || this.selected?.type !== "furniture") return false;
    const feedback = (text, error = false) => {
      this.status(text, error);
      const node = this.el("properties").querySelector("[data-furniture-turn-status]");
      if (node) { node.textContent = text; node.dataset.error = String(error); }
    };
    if (this.pendingProperties && !this.applyProperties()) {
      feedback("请先修正当前属性，再旋转家具；输入已保留。", true);
      return false;
    }
    try {
      const item = this.scene?.furnitureData?.(this.selected.id);
      if (!item || !Number.isFinite(item.rotation) || ![-90, 90].includes(delta))
        throw Error("家具暂不可编辑，请重新选择后重试。");
      const rotation = ((item.rotation + delta + 540) % 360) - 180;
      const next = G.updateProperty(this.layout, this.selected, "rotation", rotation);
      if (!this.scene.furnitureFits(this.selected.id, {rotation}))
        throw Error("旋转后会超出空间或碰到其他家具，请先移动或缩小，再旋转。");
      const message = `已${delta < 0 ? "左" : "右"}转 90° · 当前方向 ${rotation}°，保存布局后保留。`;
      this.commit(next, message);
      feedback(message);
      return true;
    } catch (error) {
      feedback(error.message, true);
      return false;
    }
  }
  property(key, value) {
    if (!this.edit) {
      this.status("请先进入布局编辑。", true);
      return;
    }
    try {
      const next = G.updateProperty(this.layout, this.selected, key, value);
      if(key==='y')this.validateTelevisionPlacement(next);
      if (
        this.selected?.type === "furniture" &&
        !["hidden", "name", "color", "haDeviceId"].includes(key) &&
        !this.scene.furnitureFits(this.selected.id, { [key]: value })
      )
        throw Error("家具会越过边界或与其他家具重叠，请调整位置或大小");
      this.commit(next);
    } catch (e) {
      this.status(e.message, true);
      this.renderProperties();
    }
  }
  lightCircuitMarkup(id){
    const members=listCircuitMembers(this.layout,id),count=members.filter(member=>member.enabled!==false).reduce((sum,member)=>sum+(member.count||1),0);
    return `<section class="h3-furniture-light-circuit h3-circuit-setting" aria-label="所控灯具"><span>所控灯具 <small>${count} 处</small></span><button type="button" data-light-circuit-edit="${esc(id)}">管理所控灯具</button></section>`;
  }
  async openLightCircuit(id,trigger){
    this.rotationControl?.abort();
    if(this.active===false||this.busy||this.drawing||this.previewInfo)return false;
    const associated=listCircuitMembers(this.layout,id);
    if(!associated.length&&!lightBindingCandidate(this.catalog.devices.find(d=>d.entity_id===id)))return false;
    if(!this.edit&&await this.setEdit(true)===false)return false;
    if(this.pendingProperties&&!this.prepareSizeProperties())return false;
    this.lightCircuitEditor ||= new LightCircuitEditor({getLayout:()=>this.layout,getCatalog:()=>this.catalog,isActive:()=>this.edit&&this.active!==false&&!this.busy&&!this.drawing&&!this.previewInfo,onApply:(next,message)=>this.commit(next,message),onStatus:(message,error)=>this.status(message,error),onEditDevice:entityId=>{this.select({type:'device',id:entityId});this.inspectorToggle?.restore?.();}});
    return this.lightCircuitEditor.open(id,trigger?.isConnected?trigger:this.el('edit'));
  }
  openDecorativeLights(id,trigger){
    this.rotationControl?.abort();
    if(!this.edit||this.active===false||this.busy)return false;
    if(this.decorativeLightEditor?.dialog)return this.decorativeLightEditor.open(id,trigger);
    if(this.pendingProperties&&!this.prepareSizeProperties())return false;
    this.decorativeLightEditor ||= new DecorativeLightEditor({getLayout:()=>this.layout,getCatalog:()=>this.catalog,getItem:key=>this.scene?.furnitureData?.(key),getDefaultLight:key=>this.scene?.decorativeLightDefaults?.(key),isActive:()=>this.edit&&this.active!==false&&!this.busy&&this.selected?.type==='furniture'&&this.selected.id===id,onApply:(next,message)=>{this.scene.validateDecorativeLightPlacement(this.decorativeLightEditor.id,next);return this.commit(next,message);},onStatus:(message,error)=>this.status(message,error)});
    // The current target is captured per task; a later selection cannot apply stale input.
    this.decorativeLightEditor.isActive=()=>this.edit&&this.active!==false&&!this.busy&&this.selected?.type==='furniture'&&this.selected.id===id;
    return this.decorativeLightEditor.open(id,trigger);
  }
  furnitureSizeState() {
    if(this.selected?.type==='device'){const placement=this.layout.devices.find(d=>d.entityId===this.selected.id);return placement?{shape:this.scene?.deviceGeometry?.(placement.entityId)||deviceModelDimensions(placement,{entity:this.catalog.devices.find(d=>d.entity_id===placement.entityId)}),scale:1,axisScale:placement.appearance?.axisScale,device:true,locked:this.sizeLocked===true}:null;}
    if(this.selected?.type!=='furniture')return null;
    const item=this.scene?.furnitureData?.(this.selected.id),geometry=this.scene?.furnitureGeometry?.(this.selected.id);
    return item&&geometry?{shape:geometry.shape,scale:item.scale,axisScale:item.axisScale,locked:this.sizeLocked===true}:null;
  }
  renderSizeChange() {
    this.renderScene();this.renderSpaces();this.renderButtons();this.renderLabels();
    this.familyModelChanged?.();
  }
  prepareSizeProperties() {
    if(!this.applyProperties({deferRender:true}))return false;
    for(const input of this.el('properties').querySelectorAll('[data-prop]'))this.propertyValues?.set(input.dataset.prop,input.value);
    this.renderSizeChange();return true;
  }
  validateTelevisionPlacement(layout) {
    if(this.selected?.type!=='device')return;
    const placement=layout.devices.find(d=>d.entityId===this.selected.id),entity=this.catalog?.devices?.find(d=>d.entity_id===this.selected.id);
    const kind=placement&&resolvedDeviceModel(entity,placement);if(!['media_player','camera'].includes(kind))return;
    if(kind==='camera'){const room=layout.rooms.find(r=>r.id===placement.roomId),body=deviceModelDimensions(placement,{entity});if(!room||placement.y+body.top>room.height+1e-6||placement.y+body.bottom< -1e-6)throw Error('摄像头会超出空间层高，已保留原模型，请调整后重试。');}
    const result=devicePresentations(layout,this.catalog||{},{strictDeviceCollisions:true}).get(placement.entityId),label=kind==='camera'?'摄像头':'电视';
    const reasons={'room-boundary':label+'会超出空间边界或层高','furniture-overlap':label+'会与家具重叠','device-overlap':label+'会与其他设备重叠'};
    if(result?.markerOnly&&reasons[result.reason])throw Error(reasons[result.reason]+'，已保留原模型，请调整后重试。');
  }
  resizeAxes(axisScale) {
    if(!this.edit||this.busy||!['furniture','device'].includes(this.selected?.type))return false;
    if(this.pendingProperties&&!this.prepareSizeProperties())return false;
    try {
      const furniture=this.selected.type==='furniture';
      let anchoredHeight=null;
      let next=furniture?G.setFurniture(this.layout,this.selected.id,{axisScale}):G.updateProperty(this.layout,this.selected,'appearance.axisScale',axisScale);
      if(!furniture){
        const before=this.layout.devices.find(d=>d.entityId===this.selected.id),entity=this.catalog?.devices?.find(d=>d.entity_id===this.selected.id);
        if(before&&resolvedDeviceModel(entity,before)==='media_player'){
          const after=next.devices.find(d=>d.entityId===before.entityId),oldBounds=deviceModelDimensions(before,{entity}),newBounds=deviceModelDimensions(after,{entity});
          // Keep the screen's stand on its original floor/cabinet contact plane.
          after.y=before.y+oldBounds.bottom-newBounds.bottom;
          next=G.validate(next);this.validateTelevisionPlacement(next);anchoredHeight=after.y;
        }
      }
      if(furniture&&!this.scene.furnitureFits(this.selected.id,{axisScale}))throw Error('这个尺寸会超出空间、层高或与其他家具重叠。');
      this.commit(next,'模型尺寸已调整；保存布局后保留。',{deferRender:true});
      if(anchoredHeight!==null){const input=this.el('properties').querySelector('[data-prop="y"]');if(input){input.value=String(anchoredHeight);this.propertyValues?.set('y',input.value);}}
      this.renderSizeChange();return true;
    }catch(error){this.status(error.message,true);return false;}
  }
  resizeFurniture(scale) {
    if(!this.edit||this.busy||this.selected?.type!=='furniture')return false;
    if(this.pendingProperties&&!this.prepareSizeProperties())return false;
    try {
      const next=G.setFurniture(this.layout,this.selected.id,{scale});
      const [roomId,key]=this.selected.id.split('::'),canonical=next.rooms.find(room=>room.id===roomId).decor.items.find(item=>item.id===key).scale;
      if(Math.abs(canonical-this.scene.furnitureData(this.selected.id).scale)<1e-9)return true;
      if(!this.scene.furnitureFits(this.selected.id,{scale:canonical}))throw Error('这个尺寸会超出空间、层高或与其他家具重叠。');
      this.commit(next,'家具大小已调整，位置与方向保持；保存布局后保留。',{deferRender:true});this.renderSizeChange();return true;
    }catch(error){this.status(error.message,true);return false;}
  }
  copyFurniture() {
    if(!this.edit||this.busy||this.selected?.type!=='furniture')return false;
    if(this.pendingProperties&&!this.applyProperties())return false;
    try {
      const next=duplicateFurnitureLayout({layout:this.layout,scene:this.scene,id:this.selected.id});
      this.selected=next.selection;
      this.commit(next.layout,'已复制并放入空位，可继续拖动调整；保存布局后保留。');
      return true;
    }catch(error){this.status(error.message,true);return false;}
  }
  async removeSelected() {
    const s = this.selected;
    if (!s) return;
    if (
      s.type === "room" &&
      !(await HomeUI.confirm({
        title: "从布局中移除此空间？",
        message:
          "空间轮廓及其中设备的 3D 位置将移除。不会删除 HA 设备或修改家庭配置；可以撤销。",
        action: "移除空间",
      }))
    )
      return;
    const next = clone(this.layout);
    if (s.type === "room") {
      next.rooms = next.rooms.filter((r) => r.id !== s.id);
      retainRoomConnections(next);
      next.devices = next.devices.filter((d) => d.roomId !== s.id);
    } else if (s.type === "device") {
      next.devices = next.devices.filter((d) => d.entityId !== s.id);
      next.hiddenDevices = [...new Set([...(next.hiddenDevices || []), s.id])];
    } else if (s.type === "furniture") {
      const [roomId, key] = s.id.split("::"),
        room = next.rooms.find((r) => r.id === roomId);
      const existing = room.decor?.items?.find((item) => item.id === key);
      if (existing?.appearance || existing?.model)
        room.decor.items = room.decor.items.filter((item) => item.id !== key);
      else {
        this.selected = null;
        this.commit(
          G.setFurniture(next, s.id, { hidden: true }),
          "对象已从示意布局移除，可以撤销。",
        );
        return;
      }
    } else if (s.type === "plan") next.plan = null;
    this.selected = null;
    this.commit(next, "已从布局移除，可撤销。");
  }
  drag(event) {
    if((event.hit?.type==='openingHandle'||this.openingDrag)&&handleOpeningDrag(this,event))return;
    if (event.phase === "start") {
      this.dragBase = clone(this.layout);
      this.dragFurniture =
        event.hit?.type === "furniture"
          ? this.scene.furnitureData(event.hit.id)
          : null;
      this.furnitureDragContext=event.hit?.type==='furniture'?captureFurnitureDrag({layout:this.dragBase,scene:this.scene,id:event.hit.id}):null;
      return;
    }
    if (event.phase === "cancel") {
      this.dragBase = null;
      this.furnitureDragContext=null;
      if(this.placementHint)this.placementHint.hidden=true;
      this.scene?.setGuides?.([]);
      this.renderScene();
      return;
    }
    if (!this.dragBase || !event.point) return;
    const next = clone(this.dragBase),
      p = {
        x: this.snap ? Math.round(event.point.x * 10) / 10 : event.point.x,
        z: this.snap ? Math.round(event.point.z * 10) / 10 : event.point.z,
      },
      hit = event.hit;
    if (hit.type === "room") {
      const room = next.rooms.find((r) => r.id === hit.id);
      room.x += p.x - event.start.x;
      room.z += p.z - event.start.z;
      if (this.snap) {
        room.x = Math.round(room.x * 10) / 10;
        room.z = Math.round(room.z * 10) / 10;
      }
      if (event.phase === "move") {
        this.scene?.preview("room", room.id, room);
        return;
      }
    } else if (hit.type === "device") {
      const d = next.devices.find((d) => d.entityId === hit.id),
        room = next.rooms.find((r) => r.id === d.roomId),
        offset = {x:event.point.x-event.start.x,z:event.point.z-event.start.z},
        target = {x:event.start.x+(this.snap?Math.round(offset.x*10)/10:offset.x),z:event.start.z+(this.snap?Math.round(offset.z*10)/10:offset.z)},
        local = G.worldToLocal(room, target),
        start = G.worldToLocal(room, event.start);
      // Preserve the grab point instead of pulling the centre under the pointer.
      d.x += local.x-start.x;
      d.z += local.z-start.z;
      if (event.phase === "move") {
        this.scene?.preview("device", d.entityId, d);
        return;
      }
      delete d.inferredPosition;
    } else if (hit.type === "furniture" && this.dragFurniture) {
      const room = next.rooms.find((r) => r.id === this.dragFurniture.roomId);
      const at = G.worldToLocal(room, p),
        start = G.worldToLocal(room, event.start);
      const position = {
        x: this.dragFurniture.x + at.x - start.x,
        z: this.dragFurniture.z + at.z - start.z,
      };
      const assisted=furnitureMove({context:this.furnitureDragContext,point:position,enabled:this.snap});
      if(assisted)Object.assign(position,assisted.position);
      if (event.phase === "move") {
        this.scene.preview("furniture", hit.id, position);
        this.scene?.setGuides?.(furnitureGuides(this.furnitureDragContext,assisted));
        this.scene?.setFurnitureConflict?.(assisted?.conflict);
        if(this.placementHint){this.placementHint.hidden=false;this.placementHint.textContent=furnitureHint(assisted);this.placementHint.dataset.error=String(assisted?.valid===false);}
        return;
      }
      this.scene?.setGuides?.([]);
      this.scene?.setFurnitureConflict?.(null);
      if(this.placementHint)this.placementHint.hidden=true;
      this.dragBase = null;
      try {
        if (assisted?.valid===false || !this.scene.furnitureFits(hit.id, position))
          throw Error("这里会越过边界或与其他家具重叠，已恢复原位置");
        this.commit(
          G.setFurniture(next, hit.id, position),
          "家具位置已调整，保存布局后保留。",
        );
      } catch (error) {
        this.renderScene();
        this.status(error.message, true);
      }
      return;
    } else if (hit.type === "plan" && next.plan) {
      next.plan.x += p.x - event.start.x;
      next.plan.z += p.z - event.start.z;
      if (this.snap) {
        next.plan.x = Math.round(next.plan.x * 10) / 10;
        next.plan.z = Math.round(next.plan.z * 10) / 10;
      }
      if (event.phase === "move") {
        this.scene?.preview("plan", "plan", next.plan);
        return;
      }
    } else if (hit.type === "vertex") {
      const room = next.rooms.find((r) => r.id === hit.id);
      const snapped=snapVertex(this.dragBase,room.id,hit.index,event.point,{enabled:this.snap});
      room.points[hit.index] = G.worldToLocal(room,snapped.point);
      this.scene?.setGuides?.(event.phase==='move'?snapped.guides:[]);
      if (event.phase === "move") {
        this.scene?.setDraft(
          room.points
            .concat(room.points[0])
            .map((q) => G.localToWorld(room, q)),
        );
        return;
      }
    } else return;
    this.dragBase = null;
    this.scene?.setDraft([]);
    this.scene?.setGuides?.([]);
    this.commit(next, "位置已调整，未操作设备。");
  }
  televisionSupports(placement) {
    return (this.scene?.listFurniture?.(placement.roomId)||[])
      .filter(item=>!item.hidden&&(item.model==='tvstand'||!item.model&&/_console$/.test(item.key||'')))
      .sort((a,b)=>Math.hypot(a.x-placement.x,a.z-placement.z)-Math.hypot(b.x-placement.x,b.z-placement.z));
  }
  placeTelevisionOnCabinet(id) {
    if(!this.active||!this.edit||this.busy||this.drawing||this.selected?.type!=='device')return false;
    if(this.pendingProperties&&!this.applyProperties())return false;
    try {
      const placement=this.layout.devices.find(p=>p.entityId===this.selected.id),room=this.layout.rooms.find(r=>r.id===placement?.roomId);
      const entity=this.catalog.devices.find(d=>d.entity_id===placement?.entityId);
      const support=this.televisionSupports(placement||{}).find(item=>item.id===id),geometry=support&&this.scene?.furnitureGeometry?.(id);
      if(!placement||!room||!entity||!geometry)throw Error('请选择当前空间中的电视柜');
      const obstacles=[...(geometry.others||[]).flatMap(item=>item.parts||[item])];
      for(const other of this.layout.devices){
        if(other===placement||other.roomId!==room.id||this.scene?.devicePresentation?.get(other.entityId)?.markerOnly)continue;
        const source=this.catalog.devices.find(d=>d.entity_id===other.entityId),bounds=deviceModelDimensions(other,{entity:source});
        const base=resolvedDeviceModel(source,other)==='vacuum'?0:other.y||0;
        obstacles.push({x:other.x,z:other.z,rotation:other.rotation||0,width:bounds.width,depth:bounds.depth,bottom:base+bounds.bottom,top:base+bounds.top});
      }
      const candidate=placementOnFurniture({placement,entity,room,support:{...geometry.shape,roomId:room.id},obstacles});
      if(!candidate)throw Error('柜面放不下这台电视，或上方有遮挡；请调整尺寸或换一个柜子');
      const next=clone(this.layout);next.devices[next.devices.findIndex(p=>p.entityId===placement.entityId)]=candidate;
      return this.commit(next,'电视已放到柜面，可撤销；保存布局后保留。');
    }catch(error){this.status(error.message,true);return false;}
  }
  adjustDeviceHeight(delta) {
    if(!this.active||!this.edit||this.busy||this.drawing||this.selected?.type!=='device')return false;
    if(this.pendingProperties&&!this.applyProperties())return false;
    try {
      const placement=this.layout.devices.find(p=>p.entityId===this.selected.id),room=this.layout.rooms.find(r=>r.id===placement?.roomId);
      const entity=this.catalog.devices.find(d=>d.entity_id===placement?.entityId);
      if(!placement||!room)throw Error('请选择已放置的设备');
      return this.commit(G.updateProperty(this.layout,this.selected,'y',deviceHeightStep(placement,entity,room,delta)),'安装高度已调整，可撤销；保存布局后保留。');
    }catch(error){this.status(error.message,true);return false;}
  }
  repositionDevice(wallMount = false) {
    if(!this.active||!this.edit||this.busy||this.drawing||this.selected?.type!=='device')return false;
    if(this.pendingProperties&&!this.applyProperties())return false;
    try {
      const current=this.layout.devices.find(p=>p.entityId===this.selected.id);
      const room=this.layout.rooms.find(r=>r.id===current?.roomId),entity=this.catalog.devices.find(d=>d.entity_id===current?.entityId);
      if(!current||!room||!entity)throw Error('设备或空间已变化，请重新选择');
      const next=clone(this.layout),without={...next,devices:next.devices.filter(p=>p.entityId!==current.entityId)};
      if(wallMount&&resolvedDeviceModel(entity,current)!=='climate')throw Error('只有壁挂空调可使用此操作');
      const placement=wallMount?{...current,y:undefined,rotation:undefined}:current;
      const result=suggestedDevicePlacement(without,room,entity,this.catalog,{x:current.x,z:current.z},placement);
      if(result.markerOnly)throw Error('附近没有足够空位，请调整尺寸或拖到其他位置');
      next.devices[next.devices.findIndex(p=>p.entityId===current.entityId)]={...result.placement};
      return this.commit(next,wallMount?'已按壁挂位置放置，可撤销；保存布局后保留。':'已放到附近空位，可撤销；保存布局后保留。');
    }catch(error){this.status(error.message,true);return false;}
  }
  openLaundrySplit(trigger) {
    if(!this.active||!this.edit||this.selected?.type!=='furniture'||this.pendingProperties&&!this.applyProperties())return false;
    const item=this.scene?.furnitureData?.(this.selected.id),node=this.scene?.furnitureNodes?.get(this.selected.id);
    if(!item||!node||!['stacked_washer','stacked_washer_overhead'].includes(item.model))return false;
    const axisScale={...(item.axisScale||{x:1,y:1,z:1})},sourceFrame={x:node.position.x,z:node.position.z,y:Math.max(0,node.position.y-.12),rotation:item.rotation,scale:node.scale.x/(axisScale.x||1),axisScale,...(item.color?{color:item.color}:{})};
    this.laundrySplitDialog ||= new LaundrySplitDialog({root:this.root,getState:()=>({layout:this.layout,catalog:this.catalog,active:this.active,edit:this.edit,selectedId:this.selected?.id}),apply:(next,selection)=>{const checked=G.validate(next);if(this.commit(checked,'已拆分洗衣机、干衣机与上柜，可分别选中；保存布局后保留。')===false)return false;this.select(selection);return true;}});
    return this.laundrySplitDialog.open({selectionId:this.selected.id,sourceModel:item.model,sourceFrame,trigger});
  }
  async openAddObject(preferredRoom, initial) {
    if(!this.edit&&await this.setEdit(true)===false)return;
    this.objectDialog ||= new ObjectDialog({
      root: this.root,
      trigger: this.el("addObject"),
      canvas: this.el("scene"),
      screenPoint: event => this.scene?.point(event),
      getLayout: () => this.layout,
      getCatalog: () => this.catalog,
      beforeOpen: () => {this.rotationControl?.abort();return this.active && this.edit && !document.hidden && (!this.pendingProperties || this.applyProperties());},
      onEmpty: () => {
        this.status("请先建立空间，再添加家具或电器。");
        this.openRoomDialog();
      },
      apply: (next, selection, message) => {
        this.setEdit(true);
        this.selected = selection;
        this.commit(
          next,
          message || "对象已添加到草稿，可直接拖动或编辑；保存布局后保留。",
        );
      },
    });
    const selectedRoom =
      preferredRoom ||
      (this.selected?.type === "room"
        ? this.selected.id
        : this.selected?.type === "furniture"
          ? this.selected.id.split("::")[0]
          : this.layout.devices.find((p) => p.entityId === this.selected?.id)
              ?.roomId);
    if(initial)this.objectDialog.open(selectedRoom,initial);else this.objectDialog.open(selectedRoom);
  }
  async openPlanDialog() {
    if(!this.edit)this.setEdit(true);
    this.planForm.reset();
    this.planPreview.hidden = true;
    HomeUI.open(this.planDialog, this.el("import"));
  }
  async png(file) {
    if (
      !file ||
      file.size > 8 * 1024 * 1024 ||
      !["image/png", "image/jpeg", "image/webp"].includes(file.type)
    )
      throw Error("请选择 8 MB 内的 PNG、JPG 或 WebP 图片");
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height)),
        canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas
        .getContext("2d")
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob || blob.size > 8 * 1024 * 1024)
        throw Error("转换后的图片过大，请缩小后导入");
      return { blob, width: canvas.width, height: canvas.height };
    } finally {
      bitmap.close();
    }
  }
  async submitPlan() {
    const base = JSON.stringify(this.layout);
    HomeUI.busy(this.planDialog, true);
    try {
      const image = await this.png(this.planFile.files[0]),
        width = Number(this.planWidth.value),
        result = await this.api("/api/home3d/image", {
          method: "POST",
          headers: { "Content-Type": "image/png" },
          body: image.blob,
        });
      if (this.active === false || this.planDialog.open === false || JSON.stringify(this.layout) !== base)
        throw Error("导入期间布局或页面已变化，未替换旧布局，请重新导入。");
      const next = clone(this.layout);
      next.rooms = [];
      retainRoomConnections(next);
      next.devices = [];
      next.hiddenDevices = [];
      next.plan = {
        imageId: result.id,
        x: 0,
        z: 0,
        width,
        depth: Math.round(((width * image.height) / image.width) * 1000) / 1000,
        rotation: 0,
        opacity: 0.78,
      };
      G.validate(next);
      HomeUI.busy(this.planDialog, false);
      HomeUI.close(this.planDialog, { force: true });
      this.editPlanVisible = true;
      if(this.commit(next, "新户型已导入为草稿；原方案保留，核对后将另存为新方案。")===true)this.newSchemeDraft=true;
      this.renderButtons();
      this.setEdit(true);
      this.select({ type: "plan", id: "plan" });
      this.scene?.fit();
      const calibrated=await this.calibratePlan();
      if (calibrated && this.recognizeChoice.checked && !this.layout.rooms.length) {
        const base=JSON.stringify(this.layout);
        const recognition=await this.semanticReview?.refresh?.();
        if(this.active===false||JSON.stringify(this.layout)!==base)return;
        if(recognition?.configured===true)await this.semanticReview.open();
        else await this.recognizePlan();
      }
    } catch (e) {
      HomeUI.busy(this.planDialog, false);
      HomeUI.error(this.planDialog, e.message);
    }
  }
  async openRoomPartition(roomId,trigger) {
    if(!this.edit||this.busy||!roomId||this.active===false)return false;
    if(this.partitionReanchors?.pending){this.status('请先保存并完成上一处分区的定位同步。',true);return false;}
    if(this.drawing||this.outlineEditor?.active){this.status('请先完成或取消当前轮廓编辑。',true);return false;}
    if(this.pendingProperties&&!this.applyProperties())return false;
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return false;
    const base=JSON.stringify(this.layout);
    try{const {RoomPartitionEditor}=await import('./room-partition-editor.mjs');if(!this.edit||this.busy||this.active===false||document.hidden||JSON.stringify(this.layout)!==base)return false;this.partitionEditor ||= new RoomPartitionEditor(this,{Model:G});return this.partitionEditor.open(roomId,trigger);}
    catch(error){this.status(error.message||'空间暂时无法划分，请重试。',true);return false;}
  }
  async stagePartitionCalibration(plans,layout) {
    if(!plans.length)return;
    const {PartitionReanchorQueue}=await import('./room-partition-camera.mjs');
    this.partitionReanchors ||= new PartitionReanchorQueue({api:(...args)=>this.api(...args),Model:G});
    await this.partitionReanchors.stage(plans,layout);
  }
  async restoreRoomPartitionPending() {
    try{if(globalThis.localStorage?.getItem('homesense.partition.reanchor.v1.pending')!=='1')return;const {PartitionReanchorQueue}=await import('./room-partition-camera.mjs');this.partitionReanchors ||= new PartitionReanchorQueue({api:(...args)=>this.api(...args),Model:G});if(await this.partitionReanchors.restore(this.saved)){this.status('布局已保存，摄像头定位仍待同步。请点击“重试定位同步”。',true);this.renderButtons();}}
    catch(error){this.status(error.message||'摄像头定位恢复计划暂时无法读取。',true);}
  }
  openRoomOutline(roomId,trigger) {
    if(!this.edit||this.busy||!roomId)return false;
    if(this.partitionEditor?.active){this.status('请先完成或取消空间划分。',true);return false;}
    if(this.drawing){this.status('请先完成或取消正在描绘的轮廓。',true);return false;}
    if(this.pendingProperties&&!this.applyProperties())return false;
    if(this.experience?.overlayEditor?.active&&!this.experience.overlayEditor.canLeave())return false;
    try{this.outlineEditor ||= new RoomOutlineEditor(this,{Model:G});return this.outlineEditor.open(roomId,trigger);}
    catch(error){this.status(error.message||'轮廓暂时无法校正。',true);return false;}
  }
  async calibratePlan() {
    if (!this.layout.plan || this.busy) return false;
    if (!this.edit && await this.setEdit(true) === false) return false;
    if (this.pendingProperties && !this.applyProperties()) return false;
    const base=JSON.stringify(this.layout),plan=clone(this.layout.plan);
    try {
      this.planCalibration ||= new PlanCalibrationDialog({root:this.root,trigger:this.el("calibrate")||this.el("import")});
      const segment=await this.planCalibration.open({plan,roomCount:this.layout.rooms.length});
      if (!segment) { this.status(plan.calibration ? "已取消重新标定，原有尺寸保持不变。" : "户型已保留，尺寸尚未确认；可点击“校准尺寸”继续。"); return false; }
      if (this.active===false || JSON.stringify(this.layout)!==base) throw Error("标定期间布局已变化，未覆盖当前修改，请重新校准");
      const result=calibrateLayout(this.layout,segment,G);
      const boundary=result.warnings.some(warning=>warning.code==='furniture-boundary');
      const manualReview=result.warnings.some(warning=>warning.code==='manual-furniture-review');
      const message=boundary ? "尺寸已校准；有家具超出空间，请核对位置。保存后生效。"
        : manualReview ? "尺寸已校准；家具尺寸与模型比例已保留，请核对占位与间距。保存后生效。"
        : "尺寸已校准，空间与设备位置已同步；保存后生效。";
      this.commit(result.layout,message);
      this.scene?.fit();return true;
    } catch(error) { this.status(error.message,true);return false; }
  }
  openRecognitionDialog() {
    if (this.layout.plan && !this.layout.plan.calibration) {
      this.calibratePlan().then(confirmed=>{if(confirmed)this.openRecognitionDialog();});
      return;
    }
    if (!this.recognitionDialog) {
      const holder = document.createElement("div");
      holder.innerHTML = `<dialog class="hs-dialog hs-dialog-compact" aria-labelledby="recognitionTitle"><header class="hs-dialog-header"><h2 id="recognitionTitle">本机轮廓识别</h2><button class="hs-close" type="button" data-dialog-close aria-label="关闭识别设置">×</button></header><form><div class="hs-dialog-body"><p>此模式仅提取闭合轮廓，识别后先核对再采用，不直接更改空间。内嵌线框可能是内部房间或图纸物件，默认留待核对。已有空间、位置和设备保持不变。</p><label>图纸识别模式<select name="profile"><option value="structural">墙线识别 · 推荐</option><option value="light">浅色线条 · 包含更多细节</option><option value="standard">标准识别 · 深色墙线</option><option value="small">小空间 · 减少窄区域过滤</option><option value="wide">大门洞 · 尝试分隔连通区域</option></select></label><p class="h3-dialog-note">默认按墙线提取空间，减少文字与地板干扰；识别不到时可尝试其他模式。轮廓和尺寸仍需核对。与已有空间重叠的候选不会自动替换或切割。</p></div><footer class="hs-dialog-footer"><button class="secondary" type="button" data-dialog-close>取消</button><button type="submit">开始补充识别</button></footer></form></dialog>`;
      this.root.append(holder);
      this.recognitionDialog = holder.querySelector("dialog");
      this.recognitionForm = holder.querySelector("form");
      this.recognitionForm.onsubmit = (e) => {
        e.preventDefault();
        const profile = this.recognitionForm.elements.profile.value;
        HomeUI.close(this.recognitionDialog, { force: true });
        this.recognizePlan({ profile });
      };
    }
    HomeUI.open(this.recognitionDialog, this.el("recognize"));
  }
  async prepareHybridPlan(proposal) {
    const base=JSON.stringify(this.layout),plan=clone(this.layout.plan);
    if(!plan||JSON.stringify(proposal.plan)!==JSON.stringify(plan))throw Error("底图已变化，请重新读取识别结果");
    this.status("正在结合房间理解核对本机墙线…");
    const attempt={};this.hybridDetectionToken=attempt;
    try{const refined=await this.detectImportedPlan(plan,'light',proposal);
      if(this.hybridDetectionToken!==attempt)throw new DOMException('本机识别已取消','AbortError');
      if(this.active===false||JSON.stringify(this.layout)!==base)throw Error("核对期间布局已变化，结果未采用");
      return refined;
    }finally{if(this.hybridDetectionToken===attempt)this.hybridDetectionToken=null;}
  }
  cancelPlanDetection(feedback=false) {
    const running=this.recognizing||this.planDetectionTask?.active;
    this.recognitionAttempt=null;this.localDetectionToken=null;this.hybridDetectionToken=null;
    this.planDetectionTask?.cancel();this.recognizing=false;
    if(running){this.renderButtons();if(feedback&&this.active)this.status("已取消本机识别，当前布局保持不变。");}
  }
  async detectImportedPlan(plan, profile, semanticProposal) {
    this.planDetectionTask ||= createPlanDetectionTask({fetch:(...args)=>fetch(...args),createImageBitmap:blob=>createImageBitmap(blob),createCanvas:()=>document.createElement('canvas'),createWorker:()=>new Worker('/home3d/plan-recognition.mjs',{type:'module'})});
    const token={};this.localDetectionToken=token;this.recognizing=true;this.renderButtons();
    try{const result=await this.planDetectionTask.run({plan,profile,semanticProposal});if(this.localDetectionToken!==token||this.active===false)throw new DOMException('本机识别已取消','AbortError');return result;}
    finally{if(this.localDetectionToken===token){this.localDetectionToken=null;this.recognizing=false;this.renderButtons();}}
  }
  async recognizePlan({ profile = "structural" } = {}) {
    if (this.recognizing || !this.layout.plan) return;
    const attempt={};this.recognitionAttempt=attempt;
    this.status("正在本机识别墙体与封闭房间，图片不会发送到外部模型…");
    const base = JSON.stringify(this.layout),
      plan = clone(this.layout.plan);
    try {
      const result = await this.detectImportedPlan(plan, profile);
      if(this.recognitionAttempt!==attempt)return;
      if (!this.active || JSON.stringify(this.layout) !== base) {
        this.status("识别期间布局已改变，未覆盖当前修改；可重新识别。", true);
        return;
      }
      if (!result.regions.length && !result.ambiguousRegions?.length) {
        this.status(
          "未识别到可靠的封闭空间。请使用黑白户型图，或在底图属性中点击“描绘空间”。",
          true,
        );
        this.setEdit(true);
        this.select({ type: "plan", id: "plan" });
        this.status(
          "底图已导入，但未识别到封闭房间；请点击右侧“描绘空间”，或更换清晰黑白户型图。",
          true,
        );
        return;
      }
      await this.reviewLocalRecognition(result, plan, base);
    } catch (error) {
      if(this.recognitionAttempt===attempt&&error.name!=="AbortError")this.status(error.message || "空间识别失败，请重试或手动描绘", true);
    } finally {
      if(this.recognitionAttempt===attempt)this.recognitionAttempt=null;
    }
  }
  async reviewLocalRecognition(result, plan, base) {
    const candidates=recheckLocalCandidates(this.layout,reviewCandidates(result,plan,"detected-"+Date.now()));
    this.lastLocalRecognition={candidates,base,adoptedIds:[]};
    if(this.localReviewButton)this.localReviewButton.hidden=false;
    this.status("轮廓识别完成，请核对要保留的空间；尚未更改布局。");
    this.reviewingLocal=true;this.renderButtons?.();
    let answer;
    try { answer=await this.localPlanReview.open({candidates,preview:{width:result.width,height:result.height,imageUrl:"/api/home3d/image/"+encodeURIComponent(plan.imageId)},baseToken:base,
      getBaseToken:()=>this.active?JSON.stringify(this.layout):null,trigger:this.el("recognize")}); }
    finally { this.reviewingLocal=false;this.renderButtons?.(); }
    return this.applyLocalRecognition(answer,candidates,base);
  }
  async reopenLocalRecognition() {
    const previous=this.lastLocalRecognition;
    if(!previous){this.status("还没有本地识别候选，请先识别户型。",true);return;}
    this.el("menu").hidden=true;this.el("more").setAttribute("aria-expanded","false");
    try {
      const answer=await this.localPlanReview.reopen({trigger:this.localReviewButton});
      return this.applyLocalRecognition(answer,previous.candidates,previous.base);
    } catch(error){this.status(error.message||"无法采用候选，请重新识别。",true);}
  }
  applyLocalRecognition(answer,candidates,base) {
    if(!answer){this.status("已取消采用，布局保持不变；可从更多操作重开最近识别候选。");return false;}
    if(!this.active||JSON.stringify(this.layout)!==base)throw Error("核对期间布局已变化，未覆盖当前草稿；请重新识别。");
    const ids=answer.candidateIds;
    if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw Error("请选择有效的轮廓候选。");
    const byId=new Map(candidates.map(candidate=>[candidate.id,candidate]));
    if(ids.some(id=>!byId.has(id)||byId.get(id).disabled))throw Error("所选轮廓已不可采用，请重新核对。");
    const selected=ids.map(id=>byId.get(id));
    if(selected.some(candidate=>candidate.conflictsWith.some(id=>ids.includes(id))))throw Error("所选轮廓互相重叠，请先取消冲突的轮廓。");
    // Only original, locally validated rooms are used; a review response cannot
    // supply replacement geometry or silently drop an incompatible selection.
    const merged=G.mergeRoomCandidates(this.layout,selected.map(candidate=>candidate.room));
    if(merged.added!==ids.length||merged.overlapping||merged.capacitySkipped)throw Error("所选轮廓存在重叠或已达空间上限，未采用任何轮廓；请重新核对。");
    const next=G.validate(merged.layout);
    const nextBase=JSON.stringify(next),session=this.lastLocalRecognition;
    const committed=this.commit(next,"已采用所选轮廓为布局草稿，请校准后保存；未修改HA关联或执行权限。");
    if(committed===false||JSON.stringify(this.layout)!==nextBase)throw Error("采用未完成，候选基线未推进；请核对草稿或撤销后重试。");
    this.newSchemeDraft=true;this.renderButtons();
    if(session&&this.lastLocalRecognition===session&&session.base===base&&session.candidates===candidates){
      const adoptedIds=new Set([...(session.adoptedIds||[]),...ids]);
      const remaining=recheckLocalCandidates(this.layout,candidates,adoptedIds);
      if(this.localPlanReview?.advanceAfterAdoption?.(answer,{baseToken:base,nextBaseToken:nextBase,candidates:remaining})===true){
        session.base=nextBase;session.candidates=remaining;session.adoptedIds=[...adoptedIds];
      }
    }
    this.setEdit(true);this.select({type:"room",id:selected[0].room.id});this.scene?.fit();
    this.status("已采用 "+ids.length+" 个轮廓草稿，其余候选保留供核对。请校准尺寸与名称，按需关联空间后保存。");
    return true;
  }
  applyHaRoomName(input,spaceId,{originalName='新空间',previousSpaceId=null}={}) {
    const selected=this.catalog.spaces.find(space=>space.id===spaceId);
    if(!input||!selected||typeof selected.name!=='string'||!selected.name.trim())return false;
    const previous=this.catalog.spaces.find(space=>space.id===previousSpaceId);
    const suggested=input.dataset.haSuggestedName;
    const unchanged=input.value===originalName||input.value===suggested||!input.value.trim();
    const automatic=!previousSpaceId||originalName===previous?.name||suggested!==undefined;
    if(!unchanged||!automatic&&input.value.trim())return false;
    input.value=selected.name.slice(0,60);input.dataset.haSuggestedName=input.value;return true;
  }
  openRoomDialog(method = "rectangle") {
    if(this.drawing){this.status("请先完成或取消当前描绘，角点已保留。",true);return false;}
    if(!this.edit)this.setEdit(true);
    this.roomForm.reset();
    this.roomSpace.replaceChildren(
      new Option("不关联 HA 空间", ""),
      ...this.catalog.spaces
        .filter((s) => !this.layout.rooms.some((r) => r.spaceId === s.id))
        .map((s) => new Option(s.name, s.id)),
    );
    this.roomMethod.value = method;
    this.roomDimensions.hidden = method === "draw";
    this.roomMethod.querySelector("[value=draw]").disabled = !this.scene;
    this.roomName.value = "新空间";
    if(this.roomName.dataset)delete this.roomName.dataset.haSuggestedName;
    HomeUI.open(this.roomDialog, this.el("more"));
  }
  submitRoom() {
    const name = this.roomName.value.trim(),
      spaceId = this.roomSpace.value || null;
    if (!name) return;
    let id;
    try{id=layoutUuid();}catch(error){HomeUI.error(this.roomDialog,error.message);return false;}
    const spec = {
      id,
      name,
      spaceId,
      x: 0,
      z: 0,
      rotation: 0,
      height: 2.7,
      color: "#40586b",
      points: [],
      openings: [],
    };
    if (this.roomMethod.value === "draw") {
      HomeUI.close(this.roomDialog, { force: true });
      this.setEdit(true);
      this.drawing = { spec, points: [] };
      this.scene.drawing = true;
      this.root.dataset.spacesOpen = "false";
      this.el("menu").hidden = true;
      this.el("more").setAttribute("aria-expanded","false");
      this.selected = null;
      this.renderProperties();
      this.renderButtons();
      this.status("点选房间角点，完成后采用轮廓。");
      return;
    }
    const w = Number(this.roomWidth.value),
      d = Number(this.roomDepth.value),
      count = this.layout.rooms.length;
    spec.x = (count % 4) * 5.2;
    spec.z = Math.floor(count / 4) * 4.5;
    spec.points = [
      { x: -w / 2, z: -d / 2 },
      { x: w / 2, z: -d / 2 },
      { x: w / 2, z: d / 2 },
      { x: -w / 2, z: d / 2 },
    ];
    try {
      const next = clone(this.layout);
      next.rooms.push(spec);
      G.validate(next);
      HomeUI.close(this.roomDialog, { force: true });
      this.commit(next);
      this.setEdit(true);
      this.select({ type: "room", id: spec.id });
      this.scene?.fit();
    } catch (e) {
      HomeUI.error(this.roomDialog, e.message);
    }
  }
  addPoint(point) {
    if (!this.drawing) return;
    const snapped=snapDrawPoint(this.drawing.points,point,{enabled:this.snap}),p=snapped.point,
      last = this.drawing.points.at(-1);
    if(this.drawing.points.length>=3 && Math.hypot(p.x-this.drawing.points[0].x,p.z-this.drawing.points[0].z)<.01){this.finishDrawing();return;}
    if (last && Math.hypot(last.x - p.x, last.z - p.z) < 0.15) return;
    this.drawing.points.push(p);
    this.scene?.setDraft(this.drawing.points);
    this.renderButtons();
    this.status("已描绘 " + this.drawing.points.length + " 个角点。");
  }
  backDrawing() {
    if(!this.drawing)return false;
    this.drawing.points.pop();
    this.scene?.setDraft(this.drawing.points);
    this.renderButtons();
    this.status("已退回一点，当前轮廓已保留。");
    return true;
  }
  cancelDrawing() {
    if(!this.drawing)return false;
    this.drawing=null;
    if(this.scene){this.scene.drawing=false;this.scene.setDraft([]);}
    this.renderButtons();
    this.status("已取消描绘，原布局保持。");
    return true;
  }
  finishDrawing() {
    if (!this.drawing) return false;
    let established=false;
    try {
      const points = G.polygon(this.drawing.points),
        center = {
          x: points.reduce((s, p) => s + p.x, 0) / points.length,
          z: points.reduce((s, p) => s + p.z, 0) / points.length,
        },
        room = {
          ...this.drawing.spec,
          ...center,
          points: points.map((p) => ({ x: p.x - center.x, z: p.z - center.z })),
        };
      const next = clone(this.layout);
      next.rooms.push(room);
      G.validate(next);
      if(this.commit(next,"空间轮廓已建立，可校准顶点并补充设备。",{deferRender:true})!==true)return false;
      established=true;
      this.drawing = null;
      this.scene.drawing = false;
      this.scene.setDraft([]);
      this.render();
      this.select({ type: "room", id: room.id });
      return true;
    } catch (e) {
      this.status(established?"空间已建立，但显示暂未刷新；布局仍保留，可保存后重试。":e.message,true);
      return established;
    }
  }
  async generate() {
    if (!this.catalog.spaces.length) {
      this.status(
        "HA 尚未提供空间。可导入户型图并手动新增空间，或检查家庭连接。",
        true,
      );
      return;
    }
    if (
      this.layout.rooms.length &&
      !(await HomeUI.confirm({
        title: "重新生成示意布局？",
        message:
          "当前草稿会被新的 HA 空间示意替换，可撤销。示意网格不代表真实户型或设备坐标。",
        action: "生成示意布局",
      }))
    )
      return;
    const analyticsReset=Boolean(this.layout.rooms.length);
    const base = G.schematic(this.catalog.spaces);
    base.revision = this.layout.revision;
    base.plan = this.layout.plan;
    const result = G.autoPlace(base, this.catalog);
    this.selected = null;
    this.commit(
      result.layout,
      "已生成待校准示意：" +
        result.added +
        " 台设备按 HA 空间放置。请校准真实位置。",
      {analyticsReset},
    );
    this.newSchemeDraft=true;this.renderButtons();
    this.setEdit(true);
    this.scene?.fit();
  }
  syncDevices() {
    if(!this.edit){this.status("请先进入布局编辑，再补充设备展示位置。",true);return;}
    try {
      const result = G.autoPlace(this.layout, this.catalog);
      if (!result.added) {
        this.status(
          "没有可自动补充的设备。请先关联布局空间与 HA 空间，或从清单手动放置。",
        );
        return;
      }
      this.commit(
        result.layout,
        "已补充 " + result.added + " 项常用实体；已有位置保持不变。",
      );
    } catch (e) {
      this.status(e.message, true);
    }
  }
  selectPlan() {
    if (!this.layout.plan) {
      this.openPlanDialog();
      return;
    }
    this.setEdit(true);
    this.select({ type: "plan", id: "plan" });
  }
  syncWallTopologyButton() {
    const doc=this.root?.ownerDocument||globalThis.document;if(!doc?.createElement||!this.el('save')?.before)return;
    if(!this.wallTopologyButton){const button=doc.createElement('button');button.type='button';button.dataset.h3='wallTopology';button.style.minHeight='44px';button.textContent='检查墙体门洞';button.onclick=()=>this.openWallTopologyEditor(button);this.el('save').before(button);this.wallTopologyButton=button;}
    const button=this.wallTopologyButton;button.hidden=!this.edit;button.disabled=this.busy||Boolean(this.drawing)||Boolean(this.familyTransition);
    if(!this.edit||this.wallCheckLayout===this.layout)return;
    clearTimeout(this.wallCheckTimer);const layout=this.layout;this.wallCheckTimer=setTimeout(()=>{
      if(!this.edit||this.layout!==layout)return;
      try{const result=analyzeSharedWalls(layout),count=result.issues.length;this.wallCheckLayout=layout;button.textContent=count?'检查墙体门洞 · '+count+'处待核对':'检查墙体门洞';const banner=this.el('editBanner');if(banner)banner.textContent=count?'发现 '+count+' 处墙体或门洞问题，点“检查墙体门洞”定位修复。':'拖动调整 · 相邻门洞同步检查 · 可撤销';}catch{button.textContent='检查墙体门洞 · 重试';}
    },160);
  }
  locateWallTopologyIssue(issue) {
    const id=issue.source?.roomId||issue.roomIds?.[0],room=this.layout.rooms.find(r=>r.id===id);if(!room)return;
    const wall=issue.walls?.find(w=>w.roomId===id)?.wall??0;
    this.select({type:'room',id,wall,...(Number.isInteger(issue.source?.openingIndex)?{openingIndex:issue.source.openingIndex}:{})});this.scene?.focusRoom?.(id,{select:false});
  }
  openWallTopologyEditor(trigger) {
    if(!this.edit||this.active===false||this.busy||this.drawing||this.familyTransition)return false;
    if(this.pendingProperties&&!this.applyProperties())return false;
    this.scene?.cancelWaypointNavigation?.();
    this.wallTopologyEditor ||= new WallTopologyEditor({getLayout:()=>this.layout,analyze:analyzeSharedWalls,repair:repairSharedWallOpenings,isActive:()=>this.edit&&this.active!==false&&!this.busy&&!this.drawing&&!this.familyTransition,onStatus:(message,error)=>this.status(message,error),onLocate:issue=>this.locateWallTopologyIssue(issue),onOpenOpening:issue=>{const source=issue.source;if(source)openOpeningEditor({app:this,roomId:source.roomId,index:source.openingIndex,trigger:this.wallTopologyButton});},onApply:(next,revision,{assertCurrent})=>{assertCurrent();if(!this.edit||this.busy||this.active===false||this.layout.revision!==revision)throw Error('布局已变化，请重新检查；修复预览已保留。');return this.commit(next,'墙体与门洞修复已应用，可撤销；保存布局后保留。');}});
    return this.wallTopologyEditor.open(trigger);
  }
  openNavigationPointEditor(trigger) {
    if(this.active===false||this.busy||this.familyTransition||this.previewInfo)return;
    if(this.edit||this.dirty){this.status('请先保存或撤销布局修改，再编辑导航点。',true);return;}
    const snapshot=this.scene?.getNavigationSnapshot?.();
    const roomId=snapshot?.currentRoomId||this.experience?.roomId||this.scene?.focusedRoomId;
    if(!roomId){this.status('先进入要编辑的房间，再选择“显示 → 编辑导航点”。',true);return;}
    this.scene?.cancelWaypointNavigation?.();
    this.navigationPointEditor ||= new NavigationPointEditor({isActive:()=>this.active!==false&&!this.edit&&!this.previewInfo&&!this.familyTransition,getLayout:()=>this.layout,getSnapshot:()=>this.scene?.getNavigationSnapshot?.(),capture:roomId=>this.scene?.captureNavigationPoint?.(roomId),onSave:(layout,revision)=>this.saveNavigationPoints(layout,revision),onStatus:(message,error)=>this.status(message,error)});
    this.navigationPointEditor.open(roomId,trigger);
  }
  async saveNavigationPoints(layout,revision) {
    if(this.active===false||this.previewInfo||this.busy||this.edit||this.dirty||this.familyTransition)throw Error('布局正在修改，请先保存或撤销修改，导航点草稿已保留。');
    if(this.saved.revision!==revision)throw Error('布局已更新，请关闭编辑器并重新打开后再试。');
    const baseline=JSON.stringify(this.layout),submitted=G.validate(layout);
    // The editor owns navigation only; never accept unrelated layout changes.
    const withoutNavigation=value=>{const copy=clone(value);for(const room of copy.rooms)delete room.navigation;return JSON.stringify(copy);};
    if(withoutNavigation(submitted)!==withoutNavigation(this.layout))throw Error('布局已变化，请重新打开导航点编辑器。');
    this.busy=true;this.renderButtons();
    try {
      const saved=G.validate(await this.api('/api/home3d/layout',{method:'PUT',body:JSON.stringify({layout:submitted,revision})}));
      const result=reconcileSave(this.layout,JSON.parse(baseline),saved);
      if(result.changedDuringSave){const previous=JSON.parse(baseline);result.layout={...result.layout,rooms:result.layout.rooms.map(room=>{const old=previous.rooms.find(row=>row.id===room.id),stored=saved.rooms.find(row=>row.id===room.id);if(!stored||JSON.stringify(room.navigation)!==JSON.stringify(old?.navigation))return room;const next={...room};if(stored.navigation)next.navigation=clone(stored.navigation);else delete next.navigation;return next;})};}
      this.layout=result.layout;this.saved=clone(result.saved);
      try{this.experience?.reconcileLayout({force:true});this.renderScene();this.renderSpaces();this.renderLabels();this.status('导航点已保存到本机，刷新和重启后保留。');}
      catch{this.status('导航点已保存，画面更新失败，请刷新页面。',true);}
      return saved;
    } catch(error) {
      if(error.status===409)error.message+='；布局已在其他地方更新，草稿保留，请关闭后重新载入布局。';
      throw error;
    } finally {this.busy=false;this.renderButtons();}
  }
  async save() {
    this.rotationControl?.abort();
    if(this.partitionEditor?.active){this.status('请先应用或取消正在划分的空间。',true);return;}
    if(this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved'){
      if(this.busy)return;this.busy=true;this.renderButtons();
      try{await this.partitionReanchors.flush(this.saved);this.undo=[];this.redo=[];this.cameraSpatial?.invalidate?.();this.status(this.partitionReanchors.lastNotice||(this.dirty?'定位已同步，其他布局修改仍在草稿中，请保存。':'布局与摄像头定位已同步。'));}
      catch(error){this.status(error.message,true);}finally{this.busy=false;this.renderButtons();}return;
    }
    if(this.drawing){this.status("请先完成或取消当前轮廓描绘，未提交布局。",true);return;}
    if (this.busy || !this.dirty) return;
    if(this.newSchemeDraft&&this.layoutSchemes)return this.layoutSchemes.saveAs(this.el("save"));
    const beforeProperties = this.layout;
    if (this.pendingProperties && !this.applyProperties({deferRender:true})) return;
    const refreshScene = this.layout !== beforeProperties;
    this.busy = true;
    this.renderButtons();
    this.status("正在保存布局到本机…");
    try {
      const submitted = G.validate(this.layout);
      if(this.partitionReanchors?.pending)await this.partitionReanchors.preflight(submitted);
      const saved = await this.api("/api/home3d/layout", {
        method: "PUT",
        body: JSON.stringify({
          layout: submitted,
          revision: this.saved.revision,
        }),
      });
      const result = reconcileSave(this.layout, submitted, G.validate(saved));
      this.layout = result.layout;
      this.saved = clone(result.saved);
      if(!this.dirty)this.resetAnalyticsEdit?.();
      const calibrationCheckpoint=this.partitionReanchors?.pending;
      if(calibrationCheckpoint){this.partitionReanchors.markSaved();await this.partitionReanchors.flush(this.saved);this.undo=[];this.redo=[];this.cameraSpatial?.invalidate?.();}
      this.experience?.reconcileLayout({force:true});
      this.status(
        this.partitionReanchors?.lastNotice||
        (result.changedDuringSave
          ? "本次提交已保存；保存期间的新修改已保留，请再次保存。"
          : "布局已保存到本机，重启后保留。"),
      );
      this.renderButtons();
    } catch (e) {
      this.status(
        e.message +
          (e.status === 409 ? "；可先导出当前草稿，再重新载入。" : ""),
        true,
      );
    } finally {
      this.busy = false;
      this.renderButtons();
    }
    // Persist first. A pending property edit must not rebuild every mesh before
    // the PUT can leave the browser. Preserve any newer unsent property input.
    if (refreshScene && this.active) {
      try {
        this.renderScene();
        this.renderSpaces();
        this.renderLabels();
        if (!this.pendingProperties) this.renderProperties();
      } catch {
        this.status(this.dirty ? "草稿已保留，视图更新失败，请重试。" : "布局已保存，视图更新失败，可重新载入。", true);
      }
    }
  }
  async reload() {
    if(this.busy||this.drawing||this.outlineEditor?.dirty||this.partitionEditor?.dirty||this.partitionReanchors?.pending){
      this.status("请先完成当前编辑或等待保存结束，草稿已保留。",true);return;
    }
    if(this.pendingProperties&&!this.applyProperties({deferRender:true}))return;
    this.reloadFence ||= createLayoutReloadFence({readState:()=>({
      layout:this.layout,saved:this.saved,undo:this.undo,redo:this.redo,
      busy:this.busy,pendingProperties:this.pendingProperties,drawing:this.drawing,
      outlineDirty:Boolean(this.outlineEditor?.dirty),
    })});
    const analyticsDiscard=this.dirty;
    const ticket=this.reloadFence.begin();
    if(!ticket)return;
    const current=()=>{
      if(this.reloadFence.current(ticket))return true;
      this.status("读取期间布局已有新修改，已保留草稿；需要时请重新载入。",true);return false;
    };
    if (
      this.dirty &&
      !(await HomeUI.confirm({
        title: "放弃未保存的布局修改？",
        message: "将重新载入本机已保存的布局。",
        action: "重新载入",
      }))
    )
      return;
    if(!current())return;
    try {
      const value=await this.api("/api/home3d/layout");
      if(!current())return;
      const incoming=G.validate(value);
      if(analyticsDiscard)this.analyticsEditSignal?.('dirty_exit');
      this.resetAnalyticsEdit?.();
      this.pendingProperties = false;
      this.newSchemeDraft=false;
      this.layout = incoming;
      this.saved = clone(this.layout);
      this.undo = [];
      this.redo = [];
      this.selected = null;
      this.render(true);
      this.status("已重新载入保存的布局。");
    } catch (e) {
      this.status(e.message, true);
    }
  }
  async exportLayout() {
    if(this.busy||this.drawing||this.outlineEditor?.active||this.previewInfo){this.status("请先完成当前任务，再导出布局备份。",true);return;}
    if(this.pendingProperties){this.status("请先应用或取消正在编辑的属性，再导出备份，避免遗漏输入。",true);return;}
    try {
      const snapshot=clone(G.validate(this.layout));let image=null;
      if(snapshot.plan){
        const response=await fetch('/api/home3d/image/'+encodeURIComponent(snapshot.plan.imageId),{credentials:'same-origin'});
        if(!response.ok)throw Error('无法读取户型底图，未生成不完整备份。');
        const blob=await response.blob();
        image=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('读取底图失败'));reader.readAsDataURL(blob);});
      }
      const envelope=createLayoutTransfer(snapshot,{validate:G.validate,image});
      const url=URL.createObjectURL(new Blob([JSON.stringify(envelope,null,2)],{type:'application/json'})),a=document.createElement('a');
      a.href=url;a.download='home3d-layout-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      this.status('已导出户型布局备份（'+(snapshot.plan?'含底图及HA关联':'含HA关联，无底图')+'）。不含实景照片、摄像头定位和HA配置，请妥善保存。');
    }catch(error){this.status(error.message||'导出失败',true);}
  }
  importJSON() {
    if(this.busy||this.drawing||this.outlineEditor?.active||this.previewInfo||this.active===false){this.status('请先完成当前任务，再导入布局备份。',true);return;}
    if(this.pendingProperties){this.status('请先应用或取消正在编辑的属性，再导入备份。',true);return;}
    const original=JSON.stringify(this.layout),revision=this.saved.revision;
    const unchanged=()=>this.active!==false&&!this.previewInfo&&!this.pendingProperties&&JSON.stringify(this.layout)===original&&this.saved.revision===revision;
    this.layoutImport=openLayoutImport({app:this,trigger:this.el('json'),
      parseFile:async file=>{
        if(file.size>12*1024*1024)throw Error('布局文件需小于12 MB');
        const payload=parseLayoutTransfer(await file.text(),{validate:G.validate});
        const known=new Set((this.catalog?.devices||[]).map(device=>device.entity_id));
        const missing=(payload.layout.devices||[]).filter(device=>!known.has(device.entityId));
        if(missing.length)payload.warnings.push('有'+missing.length+'个设备关联未在当前HA设备列表中找到；换HA后需重新关联，不会按名称猜测。');
        return payload;
      },
      apply:async(payload,{isCurrent})=>{
        let ownsBusy=false;
        const guard=()=>{if(!isCurrent()||!unchanged()||this.busy&&!ownsBusy||this.drawing||this.outlineEditor?.active||this.familyTransition||this.partitionReanchors?.pending)throw Error('导入期间布局、页面或保存任务已变化，未替换当前草稿，请重新打开导入。');};
        guard();if(!this.edit){await this.setEdit(true);guard();if(!this.edit)throw Error('尚未进入编辑，当前布局保持不变。');}
        const next=clone(payload.layout);this.busy=true;ownsBusy=true;this.renderButtons();
        try{
          if(next.plan){const bytes=Uint8Array.from(atob(payload.image.split(',')[1]),c=>c.charCodeAt(0));
            const image=await this.api('/api/home3d/image',{method:'POST',headers:{'Content-Type':'image/png'},body:new Blob([bytes],{type:'image/png'})});guard();next.plan.imageId=image.id;}
          guard();next.revision=this.saved.revision;
          this.busy=false;
          if(this.commit(next,'布局备份已导入为草稿；原方案保留，保存时将另存新方案。')!==true)throw Error('未应用导入布局，当前草稿保持不变。');
          this.newSchemeDraft=true;this.renderButtons();this.scene?.fit();
        }finally{if(ownsBusy)this.busy=false;this.renderButtons();}
      }
    });
  }
  openOpening(index,trigger,roomId=this.selected?.id) {
    return openOpeningEditor({app:this,roomId,index,trigger});
  }
  listen() {
    this.leave = (e) => {
      if(this.partitionEditor?.active){e.preventDefault();if(this.confirming)return;this.confirming=true;this.partitionEditor.requestLeave(()=>{this.confirming=false;this.navigate(e.detail.next);}).finally(()=>{this.confirming=false;});return;}
      if(this.outlineEditor?.active){e.preventDefault();if(this.confirming)return;this.confirming=true;this.outlineEditor.requestLeave(()=>{this.confirming=false;this.navigate(e.detail.next);}).finally(()=>{this.confirming=false;});return;}
      if(this.partitionReanchors?.pending&&this.partitionReanchors.record?.phase==='layout_saved'){e.preventDefault();this.status('布局已保存，但摄像头定位仍待同步，请先点击“重试定位同步”。',true);return;}
      if (!this.active || !this.dirty || this.skipLeave) return;
      e.preventDefault();
      if (this.confirming) return;
      this.confirming = true;
      HomeUI.confirm({
        title: "离开布局编辑？",
        message:
          "尚有未保存的布局修改。放弃后将恢复到上次保存的布局；继续编辑可先保存或导出。",
        action: "放弃并离开",
      })
        .then((approved) => {
          if (approved) {
            this.analyticsEditSignal?.('dirty_exit');this.resetAnalyticsEdit?.();
            this.pendingProperties = false;
            this.drawing=null;if(this.scene){this.scene.drawing=false;this.scene.setDraft([]);}
            this.layout = clone(this.saved);
            this.newSchemeDraft=false;
            this.undo = [];
            this.redo = [];
            this.selected = null;
            this.render();
            this.skipLeave = true;
            this.navigate(e.detail.next);
            this.skipLeave = false;
          }
        })
        .finally(() => (this.confirming = false));
    };
    window.addEventListener("homesense-home3d-leave", this.leave);
    window.addEventListener("beforeunload", (e) => {
      if (this.dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
    window.addEventListener("homesense-device-busy", ({detail}) => {
      if(detail.busy&&this.active&&!document.hidden){if(!this.scene?.isPerformanceCaptureActive?.())this.scene?.startPerformanceCapture?.();if(!this.performanceOperation||this.performanceOperation.durationMs!==null)this.performanceOperation={startedAt:performance.now(),durationMs:null,updates:0};}
      else if(!detail.busy&&this.performanceOperation?.durationMs===null&&this.controlBusy.has(detail.id)&&this.controlBusy.size<=1)this.performanceOperation.durationMs=Math.max(0,performance.now()-this.performanceOperation.startedAt);
      if (detail.busy) this.controlBusy.add(detail.id);
      else this.controlBusy.delete(detail.id);
      this.updatePinStates();
      this.updateInlineStates();
      this.renderDeviceResult?.();
      this.experience?.updateStates();
    });
    window.addEventListener("homesense-device-feedback", ({detail}) => {
      const result=detail.result||{id:detail.id,message:detail.message,phase:detail.phase,at:Date.now()};
      this.deviceFeedback.set(detail.id,result);
      if(result.phase==='confirmed')setTimeout(()=>{if(this.active&&this.deviceFeedback.get(detail.id)===result)this.renderDeviceResult();},6100);
      if(this.deviceFeedback.size>100)this.deviceFeedback.delete(this.deviceFeedback.keys().next().value);
      if(!this.active)return;
      this.updateInlineStates();
      this.renderDeviceResult();
    });
    window.addEventListener("homesense-tv-play",event=>{
      const choice=event.detail;
      if(!this.edit&&choice&&this.televisionPlayer?.canStart(choice.entityId)){
        event.preventDefault();this.televisionPlayer.start(choice);this.locateDevice(choice.entityId);
      }
    });
    window.addEventListener("homesense-tv-preview", ({detail}) => {
      if(!detail?.video){this.scene?.clearTelevisionPreview?.();return;}
      if(this.active&&this.catalog?.devices?.some(device=>device.entity_id===detail.entityId))this.scene?.setTelevisionPreview?.(detail.entityId,detail.video);
    });
    window.addEventListener("homesense-media-context-reset",()=>{this.televisionPlayer?.stop();this.scene?.clearTelevisionPreview?.();});
    window.addEventListener("homesense-device-state", (e) =>
      this.updateDevice(e.detail),
    );
    window.addEventListener("pagehide",()=>{this.scene?.setActive(false,{preserveInterior:true});this.televisionPlayer?.stop();this.cancelPlanDetection();this.events?.close();this.events=null;this.eventLive=false;});
    window.addEventListener("pageshow",event=>{if(event.persisted&&this.active&&!document.hidden){this.projectCatalog();this.scene?.setActive(true);this.connect();this.refresh(false);}});
    document.addEventListener("visibilitychange", () => {
      this.deviceChanges?.reset();
      this.rotationControl?.sync();
      if(!document.hidden)this.projectCatalog();
      this.scene?.setActive(this.active && !document.hidden,{preserveInterior:this.active && document.hidden});
      if (document.hidden) {
        this.clearLightPreview();
        this.televisionPlayer?.stop();
        this.objectDialog?.close?.({restoreFocus:false});
        this.events?.close();
        this.events = null;
      } else if (this.active) {
        this.connect();
        this.refresh(false);
      }
    });
    this.root.addEventListener("pointerdown", (e) => {
      if (e.target.closest('.h3-device-pin')) {
        this.pinPressed = true;
        console.info('[DeviceControl] '+JSON.stringify({step:'pin_pointerdown'}));
      }
      if (this.root.dataset.unifiedToolbar!=="true" && !e.target.closest('[data-h3="menu"],[data-h3="more"]')) {
        this.el("menu").hidden = true;
        this.el("more").setAttribute("aria-expanded", "false");
      }
    });
    const releasePin = () => requestAnimationFrame(()=>{this.pinPressed=false;});
    window.addEventListener("pointerup",releasePin);
    window.addEventListener("pointercancel",releasePin);
    window.addEventListener("blur",releasePin);
    this.root.addEventListener("keydown", (e) => {
      // Native controls own text, IME and range/select keys before workspace shortcuts.
      if(e.defaultPrevented)return;
      const target=e.target;
      if(e.isComposing||e.keyCode===229||target?.isContentEditable||target?.closest?.('input,select,textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="slider"],[role="spinbutton"]'))return;
      if(e.key==="Escape"&&this.edit&&(this.scene?.pointer||this.scene?.drag)){
        e.preventDefault();this.scene.cancelDrag();return;
      }
      if(e.key==="Escape"&&this.positionPicking){e.preventDefault();this.setPositionPicking(false);return;}
      if(e.key==="Escape"&&!this.edit&&(['room','interior','position'].includes(this.scene?.viewFraming)||this.scene?.viewFraming==='manual'&&this.scene?.focusedRoomId)){e.preventDefault();this.navigateBack();return;}
      if (e.key === "Escape" && this.root.dataset.unifiedToolbar!=="true" && !this.el("menu").hidden) {
        this.el("menu").hidden = true;
        this.el("more").setAttribute("aria-expanded", "false");
        this.el("more").focus();
        return;
      }
      if (e.key === "Escape" && this.selected && !this.drawing) {
        this.closeInspector();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        this.save();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        this.history(e.shiftKey ? 1 : -1);
        return;
      }
      if (this.drawing) {
        if (e.key === "Enter") {
          e.preventDefault();
          this.finishDrawing();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.cancelDrawing();
        } else if (e.key === "Backspace") {
          e.preventDefault();
          this.backDrawing();
        }
        return;
      }
      if (
        this.edit && !this.scene?.editNavigation && !e.ctrlKey && !e.metaKey && !e.altKey &&
        this.selected &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
      ) {
        e.preventDefault();
        const direction={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'}[e.key];
        if(['furniture','device'].includes(this.selected.type))
          this.nudgeObject(direction,e.shiftKey ? .01 : (this.rotationControl?.step||.01));
        else if(this.selected.type==='room'){
          const room=this.layout.rooms.find(room=>room.id===this.selected.id);
          if(room){const axis=['left','right'].includes(direction)?'x':'z',delta=(['left','up'].includes(direction)?-1:1)*(e.shiftKey ? .5 : .1);this.property(axis,Math.round((room[axis]+delta)*1000)/1000);}
        }
      }
    });
  }
}
