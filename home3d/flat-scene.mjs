import {projectVacuumPosition,vacuumSourceInfo} from './vacuum-position.mjs';
import * as FloorModule from '../lib/camera-floor-map.js';
import {openingAtWorld} from './opening-model.mjs';
import {cameraTrackRows} from './camera-spatial.mjs';
import {roomPresence,presenceStyle} from './spatial-presence.mjs';
import {coverState,isCurtainEntity,coverVisualStyle,coverMotionEvidence} from './cover-state.mjs';
import {devicePresentations,modelAxisScale} from './device-presentation.mjs';
import {DEFAULT_MAX_AGE_MS} from './state-observation.mjs';
const G = globalThis.HomeLayout;
// Functional plan editor for browsers where WebGL2 is unavailable.
export class FlatScene {
  constructor(host, callbacks) {
    this.host = host;
    this.cb = callbacks;
    this.top = true;
    this.flat = true;
    this.active = false;
    this.edit = false;
    this.motionMaxAgeMs=DEFAULT_MAX_AGE_MS;
    this.reduced=Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    this.scale = 24;
    this.center = { x: 0, z: 0 };
    this.selected = null;
    this.draft = [];
    this.cutaway = true;
    const c = document.createElement("canvas");
    c.tabIndex = 0;
    c.setAttribute(
      "aria-label",
      "平面兼容视图；通过空间列表选择，也可在编辑模式拖动对象。",
    );
    host.append(c);
    this.canvas = c;
    this.ctx = c.getContext("2d");
    this.resize = new ResizeObserver(() => {
      c.width = host.clientWidth * devicePixelRatio;
      c.height = host.clientHeight * devicePixelRatio;
      this.draw();
    });
    this.resize.observe(host);
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.scale = Math.max(
          5,
          Math.min(100, this.scale * (e.deltaY > 0 ? 0.9 : 1.1)),
        );
        this.draw();
      },
      { passive: false },
    );
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("pointerdown", (e) => {
      if(e.isPrimary===false||this.start)return;
      this.start = {
        id:e.pointerId,button:e.button,moved:false,at:performance.now(),
        point: this.point(e),
        client: { x: e.clientX, y: e.clientY },
      };
      c.setPointerCapture(e.pointerId);
      if (e.button !== 0) {
        this.pan = { ...this.center };
        c.setPointerCapture(e.pointerId);
        return;
      }
      const hit = this.pick(e);
      this.start.roomId=this.positionPicking?this.positionFloor(this.start.point)?.roomId:hit?.type==="room"?hit.id:null;
      if(this.edit&&hit?.type==='room'&&Number.isInteger(hit.openingIndex)){this.cb.select(hit);this.start=null;try{c.releasePointerCapture(e.pointerId);}catch{}return;}
      if (this.edit && !this.drawing && hit) {
        if(this.cb.select({
          type: ["vertex","openingHandle"].includes(hit.type) ? "room" : hit.type,
          id: hit.id,...(Number.isInteger(hit.openingIndex)?{openingIndex:hit.openingIndex,wall:hit.wall}:{}),
        })===false){this.start=null;try{c.releasePointerCapture(e.pointerId);}catch{}return;}
        this.drag = hit;
        this.cb.drag({ phase: "start", hit, point: this.start.point });
        c.setPointerCapture(e.pointerId);
      }
    });
    c.addEventListener("pointermove", (e) => {
      if(this.start){if(e.pointerId!==this.start.id||e.isPrimary===false)return;this.start.moved ||= Math.hypot(e.clientX-this.start.client.x,e.clientY-this.start.client.y)>5;}
      const p = this.point(e);
      if (this.pan) {
        this.center.x =
          this.pan.x - (e.clientX - this.start.client.x) / this.scale;
        this.center.z =
          this.pan.z - (e.clientY - this.start.client.y) / this.scale;
        this.draw();
        return;
      }
      if (this.drag) {
        this.cb.drag({
          phase: "move",
          hit: this.drag,
          point: p,
          start: this.start.point,
        });
        return;
      }
      this.cb.hover?.(this.pick(e), e);
    });
    c.addEventListener("pointerup", (e) => {
      if(!this.start||e.pointerId!==this.start.id||e.button!==this.start.button||e.isPrimary===false)return;
      const start=this.start;this.start=null;
      if (this.pan) {
        this.pan = null;
        return;
      }
      const moved = start.moved || Math.hypot(e.clientX-start.client.x,e.clientY-start.client.y)>5;
      if (this.drag) {
        this.cb.drag({
          phase: moved ? "end" : "cancel",
          hit: this.drag,
          point: this.point(e),
          start: start.point,
        });
        this.drag = null;
        this.previewPos = null;
        return;
      }
      if (moved){this.surfaceTap=null;return;}
      if (this.drawing) this.cb.point(this.point(e));
      else {
        if(this.positionPicking&&!this.edit){
          const floor=this.positionFloor(this.point(e));
          if(floor&&start.roomId===floor.roomId&&performance.now()-start.at<=600){
            this.setPositionPicking(false);this.lastPositionPickAt=performance.now();
            if(this.cb.positionFocus)this.cb.positionFocus(floor.point,floor.roomId);else this.focusPosition(floor.point,{roomId:floor.roomId});
          }
          return;
        }
        if(performance.now()-(this.lastPositionPickAt??-Infinity)<450)return;
        const hit = this.pick(e);
        if(hit?.type==='cameraTrack'&&!this.edit){this.surfaceTap=null;this.cb.cameraTrack?.(hit.cameraId);return;}
        if (hit?.type === "device" && !this.edit) {
          this.surfaceTap=null;
          const now = performance.now();
          if (this.lastControl?.id !== hit.id || now - this.lastControl.at > 450) {
            this.lastControl = { id: hit.id, at: now };
            this.cb.control(hit.id);
          }
        } else if(hit?.type==='room'&&!this.edit&&start.roomId===hit.id&&performance.now()-start.at<=600){
          this.navigateRoom(hit.id);
        } else {
          if(hit&&!this.edit&&performance.now()-start.at<=600){
            const previous=this.surfaceTap,now=performance.now();
            this.surfaceTap={id:hit.id,type:hit.type,at:now,x:e.clientX,y:e.clientY};
            if(previous&&previous.id===hit.id&&previous.type===hit.type&&now-previous.at<450&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<10){
              const floor=this.positionFloor(this.point(e));if(floor){this.surfaceTap=null;this.navigateRoom(floor.roomId);return;}
            }
          }
          this.cb.select(hit);
        }
      }
    });
    const cancelPointer=()=>{const dragging=Boolean(this.drag);this.start=null;this.drag=null;this.pan=null;this.previewPos=null;if(dragging)this.cb.drag({phase:'cancel'});};
    c.addEventListener('pointercancel',cancelPointer);
    c.addEventListener('lostpointercapture',()=>{if(this.start)cancelPointer();});
    c.addEventListener("dblclick", (e) => {
      if (this.drawing) this.cb.finishDrawing();
      else {
        if(this.edit||this.positionPicking||performance.now()-(this.lastPositionPickAt??-Infinity)<600)return;
        const hit = this.pick(e);
        if(hit&&hit.type!=='device'){const floor=this.positionFloor(this.point(e));if(floor)this.navigateRoom(floor.roomId);}
      }
    });
  }
  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left - r.width / 2) / this.scale + this.center.x,
      z: (e.clientY - r.top - r.height / 2) / this.scale + this.center.z,
    };
  }
  openingHandles(){const layout=this.openingPreviewLayout||this.layout,s=this.openingPreviewSelection||this.selected,r=layout?.rooms.find(r=>r.id===s?.id),o=Number.isInteger(s?.openingIndex)&&r?.openings[s.openingIndex];if(!this.edit||!o)return[];const a=G.localToWorld(r,r.points[o.wall]),b=G.localToWorld(r,r.points[(o.wall+1)%r.points.length]),L=Math.hypot(b.x-a.x,b.z-a.z);return [['body',o.offset*L],['start',o.offset*L-o.width/2],['end',o.offset*L+o.width/2]].map(([handle,t])=>({x:a.x+(b.x-a.x)*t/L,z:a.z+(b.z-a.z)*t/L,type:'openingHandle',id:r.id,openingIndex:s.openingIndex,handle,wall:o.wall}));}
  previewOpening(layout,selection){this.openingPreviewLayout=layout;this.openingPreviewSelection=selection;this.draw();}
  devicePosition(id){const d=this.layout?.devices?.find(d=>d.entityId===id),r=d&&this.layout.rooms.find(r=>r.id===d.roomId);if(!r)return null;const entity=this.catalog?.devices?.find(e=>e.entity_id===id),map=d.vacuumMap;
    if(!this.edit&&id.startsWith('vacuum.')&&map){const source=vacuumSourceInfo(entity,{sourceKey:this.catalog?.positionSourceKey,field:map.field,axes:map.axes}),result=projectVacuumPosition(entity,map,{layout:this.layout,geometry:globalThis.CameraFloorMap||FloorModule.default,sourceKey:source?.sourceKey,mapId:source?.mapId,allowStateTimestamp:true});if(result.position)return {...result.position,y:.13};}return G.localToWorld(r,d);}
  project(p) {
    return {
      x: (p.x - this.center.x) * this.scale + this.host.clientWidth / 2,
      y: (p.z - this.center.z) * this.scale + this.host.clientHeight / 2,
      visible: true,
    };
  }
  pick(e) {
    if (!this.layout) return null;
    const p = this.point(e);
    if(this.edit)for(const handle of this.openingHandles())if(Math.hypot(handle.x-p.x,handle.z-p.z)<.18)return handle;
    if(!this.edit&&this.cameraSpatial)for(const row of cameraTrackRows(this.cameraSpatial,{...this.cameraSpatialOptions,layout:this.layout}))if(Math.hypot(row.position.x-p.x,row.position.z-p.z)<.3)return {type:'cameraTrack',id:row.key,cameraId:row.cameraId};
    if (this.edit && this.selected?.type === "plan" && this.layout.plan)
      return { type: "plan", id: "plan" };
    if(this.edit)for(const room of this.layout.rooms)for(let wall=0;wall<room.points.length;wall++){const openingIndex=openingAtWorld(this.layout,room.id,wall,{...p,y:1});if(openingIndex!==null)return{type:'room',id:room.id,wall,openingIndex};}
    for (const d of this.layout.devices) {
      const r = this.layout.rooms.find((r) => r.id === d.roomId),
        w = this.devicePosition(d.entityId)||G.localToWorld(r,d);
      if (Math.hypot(w.x - p.x, w.z - p.z) < 0.38)
        return { type: "device", id: d.entityId };
    }
    for (const r of this.layout.rooms) {
      const local = G.worldToLocal(r, p);
      if (this.edit && this.selected?.id === r.id)
        for (let i = 0; i < r.points.length; i++)
          if (
            Math.hypot(local.x - r.points[i].x, local.z - r.points[i].z) < 0.22
          )
            return { type: "vertex", id: r.id, index: i };
      if (G.inside(local, r.points)) return { type: "room", id: r.id };
    }
    return null;
  }
  setLayout(layout, catalog, { fit = false } = {}) {
    if(this.coverMotionStarts){const ids=new Set(layout.devices.map(device=>device.entityId));for(const id of this.coverMotionStarts.keys())if(!ids.has(id))this.coverMotionStarts.delete(id);}
    this.rotationPreview = null;
    this.layout = layout;
    this.catalog = catalog;
    if (layout.plan?.imageId !== this.imageId) {
      this.imageId = layout.plan?.imageId;
      this.image = null;
      if (this.imageId) {
        const img = new Image();
        img.onload = () => {
          if (this.imageId === layout.plan.imageId) {
            this.image = img;
            this.draw();
          }
        };
        img.src = "/api/home3d/image/" + this.imageId;
      }
    }
    if (fit) this.fit();
    this.draw();
  }
  setCameraSpatial(snapshot,options={}) {this.cameraSpatial=snapshot;this.cameraSpatialOptions=options;this.draw();this.cameraSpatialAnimate();}
  cameraSpatialAnimate(){
    clearTimeout(this.cameraSpatialTimer);this.cameraSpatialTimer=null;
    if(!this.active||this.edit||document.hidden||!(this.layout?.devices?.some(d=>d.vacuumMap)||this.cameraSpatial&&cameraTrackRows(this.cameraSpatial,{...this.cameraSpatialOptions,layout:this.layout}).length))return;
    this.cameraSpatialTimer=setTimeout(()=>{this.draw();this.cameraSpatialAnimate();},100);
  }
  setHouseholdContext(context,options={}) { this.householdContext=context;this.householdOptions=options;this.draw(); }
  setActive(v) {
    this.active = v;
    if (v) this.draw();
    this.cameraSpatialAnimate();
  }
  setSelection(s) {
    if (s?.type !== this.selected?.type || s?.id !== this.selected?.id)
      this.rotationPreview = null;
    this.selected = s;
    this.draw();
  }
  setEdit(v) {
    this.edit = v;
    this.draw();
    this.cameraSpatialAnimate();
  }
  setTop() {
    this.top = true;
    this.draw();
  }
  setDraft(points) {
    this.draft = points;
    this.draw();
  }
  drawCurtain(device,placement,room,point) {
    const c=this.ctx,state=coverState(device),axis=modelAxisScale(placement.appearance?.axisScale);
    const width=.84*this.scale*axis.x,depth=Math.max(8,.1*this.scale*axis.z);
    c.save();c.translate(point.x,point.y);c.rotate(((room.rotation||0)-(placement.rotation||0))*Math.PI/180);
    c.fillStyle="#698794";c.fillRect(-width/2,-depth/2,width,depth);
    c.strokeStyle="#dce4e5";c.lineWidth=2;c.strokeRect(-width/2,-depth/2,width,depth);
    if(state.known){
      c.fillStyle=placement.appearance?.color||"#b8c7cf";
      if(coverVisualStyle(device,placement)==='roller_blind')c.fillRect(-width/2,-depth/2,width,depth*(.03+.97*(1-state.fraction)));
      else {const fabric=width*(.045+.345*(1-state.fraction))/.84;c.fillRect(-width/2,-depth/2,fabric,depth);c.fillRect(width/2-fabric,-depth/2,fabric,depth);}
    }
    else {c.fillStyle="#dce4e5";c.font="bold 11px sans-serif";c.textAlign="center";c.fillText("?",0,4);}
    if(state.movement){
      const now=Date.now();this.coverMotionStarts??=new Map();
      if(!this.coverMotionStarts.has(device.entity_id))this.coverMotionStarts.set(device.entity_id,now);
      const motion=coverMotionEvidence(device,{now,startedAt:this.coverMotionStarts.get(device.entity_id),maxAgeMs:this.motionMaxAgeMs});
      // The compatibility view is event-driven: show a dashed direction cue,
      // not a background animation or a made-up intermediate position.
      if(motion.active&&!this.reduced){c.save();c.globalAlpha=.55;c.strokeStyle='#8fe9d1';c.setLineDash?.([3,2]);c.strokeRect(-width/2,-depth/2,width,depth);c.fillStyle='#8fe9d1';c.font='bold 11px sans-serif';c.textAlign='center';c.fillText(motion.movement==='opening'?'← →':'→ ←',0,-depth/2-3);c.restore();}
    }else this.coverMotionStarts?.delete(device.entity_id);
    c.restore();
  }
  refreshObservations(catalog) {
    this.catalog=catalog;
    this.draw();
  }
  updateDevices(catalog) {
    this.catalog = catalog;
    this.draw();this.cameraSpatialAnimate();
  }
  preview(type, id, pos) {
    this.previewPos = { type, id, pos };
    this.draw();
  }
  previewObjectRotation(selection, rotation) {
    if (selection?.type !== "device" || !Number.isFinite(rotation) ||
        rotation < -180 || rotation > 180 ||
        !this.layout?.devices.some(d => d.entityId === selection.id)) return false;
    this.rotationPreview = { id: selection.id, rotation };
    this.draw();
    return true;
  }
  navigateRoom(roomId) {
    this.surfaceTap=null;
    if(this.cb.enterRoom)return this.cb.enterRoom(roomId);
    return this.focusRoom(roomId);
  }
  setPositionPicking(enabled) {
    this.positionPicking=Boolean(enabled)&&!this.edit&&!this.drawing;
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
  focusPosition(point, {roomId} = {}) {
    const floor=this.positionFloor(point,roomId);
    if(!floor||this.edit||this.drawing)return false;
    this.center={...floor.point};this.scale=60;this.focusedRoomId=floor.roomId;this.viewFraming='position';
    this.draw();return true;
  }
  focusDevice(id, { screenPoint } = {}) {
    const placement = this.layout?.devices.find(d => d.entityId === id),
      room = placement && this.layout.rooms.find(r => r.id === placement.roomId),
      width = this.host.clientWidth, height = this.host.clientHeight;
    if (!room || !Number.isFinite(placement.x) || !Number.isFinite(placement.z) ||
        !(width > 0 && height > 0)) return false;
    const world = G.localToWorld(room, placement);
    if (!Number.isFinite(world.x) || !Number.isFinite(world.z)) return false;
    const point = screenPoint && Number.isFinite(screenPoint.x) && Number.isFinite(screenPoint.y)
      ? screenPoint : { x: width / 2, y: height / 2 };
    this.scale = Math.max(36, Math.min(60, this.scale));
    this.center = {
      x: world.x - (point.x - width / 2) / this.scale,
      z: world.z - (point.y - height / 2) / this.scale,
    };
    this.draw();
    return true;
  }
  focusRoom(id, {select=true} = {}) {
    const room=this.layout.rooms.find(room=>room.id===id),width=this.host.clientWidth,height=this.host.clientHeight;
    if(!room?.points?.length||!(width>0&&height>0))return false;
    const points=room.points.map(point=>G.localToWorld(room,point));
    if(points.some(point=>![point.x,point.z].every(Number.isFinite)))return false;
    const xs=points.map(point=>point.x),zs=points.map(point=>point.z),
      minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
    this.center={x:(minX+maxX)/2,z:(minZ+maxZ)/2};
    this.scale=Math.min(100,width*.78/Math.max(.1,maxX-minX),height*.78/Math.max(.1,maxZ-minZ));
    if(select)this.cb.select({type:'room',id});
    this.draw();
    return true;
  }
  fit() {
    if (!this.layout) return;
    const points = this.layout.rooms.flatMap((r) =>
      r.points.map((p) => G.localToWorld(r, p)),
    );
    if (this.layout.plan) {
      const p = this.layout.plan;
      points.push(
        { x: p.x - p.width / 2, z: p.z - p.depth / 2 },
        { x: p.x + p.width / 2, z: p.z + p.depth / 2 },
      );
    }
    if (!points.length) points.push({ x: -7, z: -5 }, { x: 7, z: 5 });
    const xs = points.map((p) => p.x),
      zs = points.map((p) => p.z);
    this.center = {
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      z: (Math.min(...zs) + Math.max(...zs)) / 2,
    };
    this.scale = Math.min(
      this.host.clientWidth / (Math.max(...xs) - Math.min(...xs) + 8),
      this.host.clientHeight / (Math.max(...zs) - Math.min(...zs) + 5),
    );
    this.draw();
  }
  draw() {
    if (!this.active || !this.ctx || !this.layout || document.hidden) return;
    const c = this.ctx,
      w = this.host.clientWidth,
      h = this.host.clientHeight;
    c.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    c.fillStyle = "#0b1420";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#1b3042";
    c.lineWidth = 1;
    const step = this.scale;
    for (let x = w / 2 - this.center.x * step; x < w; x += step) {
      if (x < 0) continue;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    for (let y = h / 2 - this.center.z * step; y < h; y += step) {
      if (y < 0) continue;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
    if (this.layout.plan && this.image) {
      const p =
          this.previewPos?.type === "plan"
            ? { ...this.layout.plan, ...this.previewPos.pos }
            : this.layout.plan,
        s = this.project(p);
      c.save();
      c.translate(s.x, s.y);
      c.rotate((p.rotation * Math.PI) / 180);
      c.globalAlpha = this.edit ? p.opacity : 0.15;
      c.drawImage(
        this.image,
        (-p.width * step) / 2,
        (-p.depth * step) / 2,
        p.width * step,
        p.depth * step,
      );
      c.restore();
    }
    for (const r0 of this.layout.rooms) {
      const r =
          this.previewPos?.type === "room" && this.previewPos.id === r0.id
            ? { ...r0, ...this.previewPos.pos }
            : r0,
        points = r.points.map((p) => this.project(G.localToWorld(r, p)));
      c.beginPath();
      points.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.closePath();
      const floor=G.floorAppearance(r);
      c.fillStyle = floor.color;
      c.fill();
      if(floor.finish!=='plain'){
        c.save();c.clip();c.strokeStyle='#00000018';c.lineWidth=.7;
        const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x));
        const minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
        const step=floor.tiled?28:14;
        for(let y=minY;y<=maxY;y+=step){c.beginPath();c.moveTo(minX,y);c.lineTo(maxX,y);c.stroke();}
        for(let x=minX;x<=maxX;x+=floor.tiled?28:70){c.beginPath();c.moveTo(x,minY);c.lineTo(x,maxY);c.stroke();}
        c.restore();
        // Canvas save/restore preserves styles and clipping, not the current
        // path. Rebuild the room polygon after drawing the pattern's lines.
        c.beginPath();points.forEach((point,index)=>index?c.lineTo(point.x,point.y):c.moveTo(point.x,point.y));c.closePath();
      }
      c.strokeStyle = this.selected?.id === r.id ? "#7af1d0" : "#aac5d4";
      c.lineWidth = this.selected?.id === r.id ? 3 : 2;
      c.stroke();
      if(!this.edit&&this.householdContext){
        const observed=this.householdContext?.rooms?.find(room=>room.id===r.id),state=roomPresence(r,observed,{...this.householdOptions,now:Date.now()}),style=presenceStyle(state);
        if(state.show&&style){c.save();c.globalAlpha=style.opacity;c.fillStyle=style.color;c.fill();c.globalAlpha=style.lineOpacity;c.strokeStyle=style.color;c.lineWidth=3;c.setLineDash?.(style.dashed?[6,4]:[]);c.stroke();c.restore();}
      }
      if (this.edit && this.selected?.id === r.id)
        for (const p of points) {
          c.fillStyle = "#7af1d0";
          c.beginPath();
          c.arc(p.x, p.y, 5, 0, Math.PI * 2);
          c.fill();
        }
    }
    // Draw openings after all room fills so both sides remain visibly connected.
    for(const room of this.layout.rooms)for(const opening of room.openings||[]){
      const a=room.points[opening.wall],b=room.points[(opening.wall+1)%room.points.length],length=Math.hypot(b.x-a.x,b.z-a.z);
      const u=opening.offset-opening.width/2/length,v=opening.offset+opening.width/2/length;
      const p=this.project(G.localToWorld(room,{x:a.x+(b.x-a.x)*u,z:a.z+(b.z-a.z)*u})),q=this.project(G.localToWorld(room,{x:a.x+(b.x-a.x)*v,z:a.z+(b.z-a.z)*v}));
      c.beginPath();c.moveTo(p.x,p.y);c.lineTo(q.x,q.y);c.strokeStyle=G.floorAppearance(room).color;c.lineWidth=7;c.stroke();
      if(opening.type!=='passage'){c.strokeStyle=opening.type==='door'?'#99795d':'#90b6c3';c.lineWidth=2;c.stroke();}
    }
    const presentations=devicePresentations(this.layout,this.catalog);
    for (const d0 of this.layout.devices) {
      const d =
          this.previewPos?.type === "device" &&
          this.previewPos.id === d0.entityId
            ? { ...d0, ...this.previewPos.pos }
            : d0,
        r = this.layout.rooms.find((r) => r.id === d.roomId),
        p = this.project(this.previewPos?.type === "device" && this.previewPos.id === d.entityId ? G.localToWorld(r,d) : this.devicePosition(d.entityId)||G.localToWorld(r,d)),
        entity = this.catalog.devices.find((v) => v.entity_id === d.entityId),
        on =
          entity &&
          !["off", "closed", "unavailable", "unknown"].includes(entity.state);
      if(isCurtainEntity(entity)&&!presentations.get(d.entityId)?.markerOnly)this.drawCurtain(entity,d,r,p);
      else {
        c.fillStyle = on ? "#7af1d0" : "#617a90";
        c.beginPath();c.arc(p.x,p.y,7,0,Math.PI*2);c.fill();c.strokeStyle="#112431";c.lineWidth=2;c.stroke();
      }
      // Match the 3D mesh's local +Z front and the containing room's rotation.
      // Keep preview state separate from movement and from the saved layout.
      const rotation = this.rotationPreview?.id === d.entityId
          ? this.rotationPreview.rotation : d.rotation || 0,
        angle = ((r.rotation || 0) - rotation) * Math.PI / 180,
        dx = -Math.sin(angle), dy = Math.cos(angle),
        selected = this.selected?.type === "device" && this.selected.id === d.entityId,
        length = selected ? 24 : 17,
        tipX = p.x + dx * length, tipY = p.y + dy * length;
      c.strokeStyle = selected ? "#ffffff" : on ? "#7af1d0" : "#91a8ba";
      c.beginPath();
      c.moveTo(p.x + dx * 8, p.y + dy * 8);
      c.lineTo(tipX, tipY);
      c.moveTo(tipX - dx * 5 - dy * 4, tipY - dy * 5 + dx * 4);
      c.lineTo(tipX, tipY);
      c.lineTo(tipX - dx * 5 + dy * 4, tipY - dy * 5 - dx * 4);
      c.stroke();
    }
    if (this.draft.length) {
      c.beginPath();
      this.draft
        .map((p) => this.project(p))
        .forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.strokeStyle = "#7af1d0";
      c.lineWidth = 2;
      c.stroke();
    }
    if(!this.edit&&this.cameraSpatial)for(const row of cameraTrackRows(this.cameraSpatial,{...this.cameraSpatialOptions,layout:this.layout})){const p=this.project(row.position);c.save();c.globalAlpha=row.opacity;c.fillStyle=row.kind==='person'?'#8ce2ce':'#e2c69d';c.beginPath();c.arc(p.x,p.y-7,row.kind==='person'?4:3,0,Math.PI*2);c.fill();c.fillRect(p.x-5,p.y-2,10,row.kind==='person'?13:6);c.restore();}
    if(this.edit)for(const handle of this.openingHandles()){const p=this.project(handle);c.beginPath();c.fillStyle='#9ef4d8';c.arc(p.x,p.y,handle.handle==='body'?8:6,0,Math.PI*2);c.fill();}
    this.cb.frame?.();
  }
  dispose() {
    clearTimeout(this.cameraSpatialTimer);
    this.coverMotionStarts?.clear();
    this.resize.disconnect();
    this.canvas.remove();
  }
}
