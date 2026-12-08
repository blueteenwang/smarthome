import {deviceChoices as laundryDeviceChoices,deviceGroups as laundryGroups} from './device-groups.mjs';
import * as FurnitureLibrary from './furniture-library.mjs';
import {layoutUuid} from './layout-id.mjs';
import {placementForModel,placementForModelAt,objectPartFootprints,doorClearances} from './model-placement.mjs';
import {devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap,resolvedDeviceModel} from './device-presentation.mjs';
import {furnishingObject,disposeTree} from './objects.mjs';
const G = globalThis.HomeLayout;
const clone = (value) => JSON.parse(JSON.stringify(value));
// A bounded, presentation-only placement search. Existing coordinates and HA
// membership stay untouched; a failed search still keeps a selectable draft.
export function suggestedDevicePlacement(layout,room,entity,catalog,preferred,existingPlacement={}) {
  const origin=preferred||G.interior(room.points);
  if(!Number.isFinite(origin?.x)||!Number.isFinite(origin?.z)||!Number.isFinite(room.height))throw Error('请选择有效空间');
  const model=resolvedDeviceModel(entity,existingPlacement),dimensions=deviceModelDimensions(existingPlacement,{entity});
  const defaultHeight=model==='climate'?Math.max(-dimensions.bottom,Math.min(2.15,room.height-.18-dimensions.top)):model==='tower_ac'?0:['washer','dryer'].includes(model)?.12:Math.min(.35,room.height);
  const mountWall=model==='climate'&&existingPlacement.y===undefined&&existingPlacement.rotation===undefined;
  const placement={...existingPlacement,entityId:entity.entity_id,roomId:room.id,x:origin.x,z:origin.z,y:existingPlacement.y??defaultHeight,rotation:existingPlacement.rotation??0,featured:existingPlacement.featured??true};
  const others=layout.devices.filter(p=>p.roomId===room.id),source={rooms:[room],devices:others};
  const presentations=devicePresentations(source,catalog,{strictDeviceCollisions:true}),entities=new Map((catalog.devices||[]).map(row=>[row.entity_id,row]));
  const bounds=(p,e)=>{const d=deviceModelDimensions(p,{entity:e});return {x:p.x,z:p.z,width:d.width,depth:d.depth,rotation:p.rotation||0,bottom:p.y+d.bottom,top:p.y+d.top};};
  const occupied=others.filter(p=>presentations.get(p.entityId)?.reason!=='inferred-location').map(p=>bounds(p,entities.get(p.entityId)));
  const decor=room.decor,furniture=[];
  if(decor&&(decor.kind&&decor.kind!=='none'||decor.items?.some(item=>!item.hidden)||decor.reconstruction?.items?.length)) {
    const group=furnishingObject(room);
    if(group)try {
      for(const object of group.children)if(object.visible&&object.userData.model!=='rug'&&!/_rug$/.test(object.userData.key||''))furniture.push(...objectPartFootprints(object));
    }finally{disposeTree(group);}
  }
  const obstacles=[...occupied,...furniture,...doorClearances(room)].filter(b=>Object.values(b).every(Number.isFinite)&&b.width>0&&b.depth>0&&b.top>b.bottom);
  const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z),span=Math.min(Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs));
  const wallPoints=[];
  if(mountWall)for(let i=0;i<room.points.length;i++){
    const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    const margin=dimensions.width/2+.04;if(length<2*margin)continue;
    const projection=((origin.x-a.x)*dx+(origin.z-a.z)*dz)/(length*length);
    const t=Math.max(margin/length,Math.min(1-margin/length,projection));
    for(const side of [-1,1]){
      const nx=-dz/length*side,nz=dx/length*side,offset=dimensions.depth/2+.035;
      const candidate={x:a.x+dx*t+nx*offset,z:a.z+dz*t+nz*offset,rotation:(-Math.atan2(nx,nz)*180/Math.PI+360)%360};
      if(G.inside(candidate,room.points))wallPoints.push(candidate);
    }
  }
  wallPoints.sort((a,b)=>Math.hypot(a.x-origin.x,a.z-origin.z)-Math.hypot(b.x-origin.x,b.z-origin.z));
  const points=mountWall?wallPoints:[origin],limit=Math.min(2,span*.45);
  for(const distance of [.25,.5,.75,1,1.5,2])if(!mountWall&&distance<=limit)for(let i=0;i<8;i++)points.push({x:origin.x+Math.cos(i*Math.PI/4)*distance,z:origin.z+Math.sin(i*Math.PI/4)*distance});
  for(const point of points) {
    const candidate={...placement,...(point.rotation===undefined?{}:{rotation:point.rotation}),x:Math.round(point.x*1000)/1000,z:Math.round(point.z*1000)/1000},box=bounds(candidate,entity),padded={...box,width:box.width+.04,depth:box.depth+.04};
    if(box.bottom<-.05||box.top>room.height+.05||!footprintInRoom(padded,room)||obstacles.some(obstacle=>footprintsOverlap(padded,obstacle)))continue;
    const decision=devicePresentations({...layout,devices:[...layout.devices,candidate]},catalog,{strictDeviceCollisions:true}).get(entity.entity_id);
    if(!decision?.markerOnly)return {placement:candidate,adjusted:Math.hypot(candidate.x-origin.x,candidate.z-origin.z)>.01,markerOnly:false};
    if(decision.reason==='render-budget')break;
  }
  return {placement,adjusted:false,markerOnly:true};
}
function devicePlacementMessage(result) {
  return result.markerOnly?'已添加到草稿；当前仅显示标记，请调整位置或尺寸后保存。':result.adjusted?'已避开遮挡，放在附近空位；保存布局后保留。':'已添加到草稿，可撤销；保存布局后保留。';
}
// One short task for furniture models and existing HA devices; no device execution.
export class ObjectDialog {
  constructor({
    root,
    trigger,
    getLayout,
    getCatalog,
    beforeOpen,
    onEmpty,
    apply,
    screenPoint,
    canvas,
  }) {
    Object.assign(this, {
      root,
      trigger,
      getLayout,
      getCatalog,
      beforeOpen,
      onEmpty,
      apply,
      screenPoint,
      canvas,
    });
  }
  close(options) { this.library?.close(options); }
  destroy() { this.library?.destroy(); }
  open(preferredRoom, initial = {}) {
    if (this.screenPoint) {
      this.library ||= new ObjectLibrary(this);
      return this.library.open(preferredRoom, initial);
    }
    if (!this.beforeOpen()) return;
    if (!this.getLayout().rooms.length) {
      this.onEmpty();
      return;
    }
    if (!this.addObjectDialog) {
      const holder = document.createElement("div");
      holder.innerHTML = `<dialog class="hs-dialog hs-dialog-compact" aria-labelledby="addObjectTitle"><header class="hs-dialog-header"><h2 id="addObjectTitle">添加到 3D 空间</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭添加对象">×</button></header><form><div class="hs-dialog-body" data-dialog-body><p class="hs-dialog-error" data-dialog-error role="alert" tabindex="-1" hidden></p><fieldset class="hs-choice-group"><legend>添加类型</legend><label><input type="radio" name="mode" value="model" checked><span><strong>家具与电器模型</strong><small>用于布置空间</small></span></label><label><input type="radio" name="mode" value="device"><span><strong>智能设备</strong><small>从已连接设备中选择</small></span></label></fieldset><label>所属空间<select name="room" aria-label="所属空间" required></select></label><div data-model-fields><label>对象类型<select name="model" aria-label="对象类型">${[...new Set(FurnitureLibrary.appearanceCatalog('furniture').map(item=>item.category||'家具'))].map(category=>`<optgroup label="${category}">${FurnitureLibrary.appearanceCatalog('furniture').filter(item=>(item.category||'家具')===category).map(item=>`<option value="${item.id}">${item.label}</option>`).join('')}</optgroup>`).join('')}</select></label><div data-task-appearance></div><label class="h3-check"><input name="customColor" type="checkbox"> 自定义颜色</label><label>模型颜色<input name="modelColor" type="color" value="#b58863" disabled></label><p>模型用于布置，可拖动、改名、旋转和移除，不发送设备指令。</p></div><div data-device-fields hidden><label>搜索设备<input name="query" placeholder="输入名称筛选" autocomplete="off"></label><label>选择设备<select name="entity" aria-label="选择设备"></select></label><details><summary>更多实体</summary><label><input type="checkbox" name="aux"> 包含辅助实体与传感器</label></details><p>从当前 HA 设备中选择，只添加展示位置，不改变 HA 配置。</p></div><label>展示名称<input name="displayName" maxlength="60" placeholder="可选，留空使用默认名称"></label><p>添加后可在俯视图拖动，点击保存布局后保留。</p></div><footer class="hs-dialog-footer"><button class="secondary" type="button" data-dialog-close>取消</button><button type="submit" class="hs-primary">添加对象</button></footer></form></dialog>`;
      this.root.append(holder);
      this.addObjectDialog = holder.querySelector("dialog");
      this.addObjectForm = holder.querySelector("form");
      const form = this.addObjectForm;
      const choices = () => {
        const query = form.elements.query.value.trim().toLowerCase();
        const placedIds=this.getLayout().devices.map(p=>p.entityId);
        const groups=laundryGroups(this.getCatalog().devices,{placedIds});
        const laundry=new Set(groups.map(g=>g.primary.entity_id));
        const memberNames=new Map(groups.map(g=>[g.primary.entity_id,g.members.map(m=>m.attributes?.friendly_name||m.entity_id).join(' ')]));
        const devices = laundryDeviceChoices(this.getCatalog().devices,{placedIds,showAux:form.elements.aux.checked}).filter(
          (d) =>
            (form.elements.aux.checked || laundry.has(d.entity_id) || G.displayRole(d) === "primary") &&
            !this.getLayout().devices.some((p) => p.entityId === d.entity_id) &&
            [d.attributes?.friendly_name||d.entity_id,memberNames.get(d.entity_id)||''].join(' ')
              .toLowerCase()
              .includes(query),
        );
        form.elements.entity.replaceChildren(
          new Option(
            devices.length ? "请选择设备" : "没有匹配的未放置设备",
            "",
          ),
          ...devices.map(
            (d) =>
              new Option(
                groups.find(g=>g.primary.entity_id===d.entity_id)?.name || d.attributes?.friendly_name || d.entity_id,
                d.entity_id,
              ),
          ),
        );
      };
      const mode = () => {
        const device = form.elements.mode.value === "device";
        this.addObjectDialog.querySelector("[data-model-fields]").hidden =
          device;
        this.addObjectDialog.querySelector("[data-device-fields]").hidden =
          !device;
        form.elements.entity.required = device;
        choices();
      };
      form
        .querySelectorAll('[name="mode"]')
        .forEach((input) => (input.onchange = mode));
      const renderAppearance=(value={type:form.elements.model.value},focus)=>{
        const node=form.querySelector?.('[data-task-appearance]');if(!node)return;
        const appearance=FurnitureLibrary.furnitureAppearance(value);
        node.innerHTML=FurnitureLibrary.appearanceEditor('furniture',appearance,{attribute:'name',prefix:'',includeType:false}).replace('name="style"','name="modelStyle"').replace('name="material"','name="modelMaterial"');
        for(const [field,name] of [['style','modelStyle'],['material','modelMaterial']]){
          const input=form.elements[name];
          if(input)input.onchange=()=>renderAppearance(FurnitureLibrary.updateFurnitureAppearance(appearance,field,input.value),name);
        }
        if(focus)form.elements[focus]?.focus?.();
      };
      this.renderAddAppearance=renderAppearance;
      form.elements.model.onchange=()=>renderAppearance();renderAppearance();
      form.elements.customColor.onchange=()=>{form.elements.modelColor.disabled=!form.elements.customColor.checked;};
      form.elements.query.oninput = choices;
      form.elements.aux.onchange = choices;
      this.addObjectMode = mode;
      form.onsubmit = (e) => {
        e.preventDefault();
        try {
          const next = clone(this.getLayout()),
            room = next.rooms.find((r) => r.id === form.elements.room.value);
          if (!room) throw Error("请选择空间");
          const zone = G.furnishingZone(room),
            center = zone ? { x: zone.x, z: zone.z } : G.interior(room.points);
          const name = form.elements.displayName.value.trim();
          let selection,devicePlacement;
          if (form.elements.mode.value === "device") {
            const entity = this.getCatalog().devices.find(
              (d) => d.entity_id === form.elements.entity.value,
            );
            if (!entity) throw Error("请选择已连接设备");
            if (next.devices.some((p) => p.entityId === entity.entity_id))
              throw Error("这个设备已经在布局中，可直接选择编辑");
            next.hiddenDevices = (next.hiddenDevices || []).filter(
              (id) => id !== entity.entity_id,
            );
            devicePlacement=suggestedDevicePlacement(next,room,entity,this.getCatalog(),center);
            next.devices.push({...devicePlacement.placement,...(name?{name}:{})});
            selection = { type: "device", id: entity.entity_id };
          } else {
            const appearance=FurnitureLibrary.furnitureAppearance({type:form.elements.model.value,...(form.elements.modelStyle?.value?{style:form.elements.modelStyle.value}:{}),...(form.elements.modelMaterial?.value?{material:form.elements.modelMaterial.value}:{})});
            const placement=placementForModel(next,room.id,FurnitureLibrary.furnitureMesh(appearance));
            if(!placement)throw Error(room.openings?.some(opening=>['door','passage','sliding'].includes(opening.type))
              ? "暂未找到避开门口且能放下该模型的空位，请调整已有家具或选择其他空间"
              : "暂未找到能放下该模型的空位，请调整已有家具或选择其他空间");
            room.decor = {
              kind: "auto",
              rotation: 0,
              x: 0,
              z: 0,
              scale: 1,
              ...room.decor,
            };
            room.decor.items ||= [];
            const key =
              "custom_" + layoutUuid(globalThis.crypto).replaceAll("-", "");
            room.decor.items.push({
              id: key,
              appearance,
              ...(form.elements.customColor.checked?{color:form.elements.modelColor.value}:{}),
              ...placement,
              scale: 1,
              ...(name ? { name } : {}),
            });
            selection = { type: "furniture", id: room.id + "::" + key };
          }
          G.validate(next);
          HomeUI.close(this.addObjectDialog, { force: true });
          this.apply(next, selection, devicePlacement?devicePlacementMessage(devicePlacement):undefined);
        } catch (error) {
          HomeUI.error(this.addObjectDialog, error.message);
        }
      };
    }
    const form = this.addObjectForm;
    form.reset();
    form.elements.model.onchange?.();
    form.elements.room.replaceChildren(
      ...this.getLayout().rooms.map((room) => new Option(room.name, room.id)),
    );
    const selectedRoom = preferredRoom;
    if (
      selectedRoom &&
      this.getLayout().rooms.some((room) => room.id === selectedRoom)
    )
      form.elements.room.value = selectedRoom;
    if(initial.appearance||initial.model){const appearance=FurnitureLibrary.furnitureAppearance(initial);if(appearance){form.elements.model.value=appearance.type;this.renderAddAppearance(appearance);if(form.elements.modelStyle)form.elements.modelStyle.value=appearance.style;if(form.elements.modelMaterial&&appearance.material!=='fabric')form.elements.modelMaterial.value=appearance.material;}}
    if (typeof initial.name === "string") form.elements.displayName.value=initial.name.replace(/[\u0000-\u001f\u007f]/g,"").slice(0,60);
    if(/^#[a-f0-9]{6}$/i.test(initial.color||'')){form.elements.customColor.checked=true;form.elements.modelColor.value=initial.color;}
    form.elements.modelColor.disabled=!form.elements.customColor.checked;
    this.addObjectMode();
    HomeUI.open(this.addObjectDialog, this.trigger);
  }
}

const libraryEsc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function libraryInside(point,points) {
  let inside=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++) {
    const a=points[i],b=points[j];
    if((a.z>point.z)!==(b.z>point.z)&&point.x<(b.x-a.x)*(point.z-a.z)/(b.z-a.z)+a.x)inside=!inside;
  }
  return inside;
}
function libraryIcon(id,device=false) {
  const kind=device?id.split('.')[0]:id;
  const shapes=(!device&&FurnitureLibrary.furnitureIconPath(id))||(/sofa|armchair/.test(kind)?'<rect x="5" y="13" width="30" height="16" rx="4"/><path d="M9 13V8h22v5M10 29v4m20-4v4M10 20h20"/>':
    /bed/.test(kind)?'<rect x="7" y="7" width="26" height="27" rx="2"/><path d="M7 16h26M11 10h7v4h-7zm11 0h7v4h-7z"/>':
    /table|desk|stand|stool|bench/.test(kind)?'<path d="M5 14h30v7H5zm5 7v12m20-12v12"/>':
    /chair/.test(kind)?'<path d="M12 6h16v17H12zm-3 17h22v5H9zm3 5v7m16-7v7"/>':
    /light|lamp/.test(kind)?'<path d="M14 24c0-4-5-5-5-11a11 11 0 0 1 22 0c0 6-5 7-5 11zm0 4h12m-10 4h8"/>':
    /cover|curtain/.test(kind)?'<path d="M5 6h30M8 7v26l10-6V7m4 0v20l10 6V7"/>':
    /fan/.test(kind)?'<circle cx="20" cy="20" r="3"/><path d="M20 17C9 2 38 4 23 18m0 3c19-2 5 22-2 2m-4-3C5 35 1 8 17 17"/>':
    /switch/.test(kind)?'<path d="M20 4v14M12 9a14 14 0 1 0 16 0"/>':
    /sensor/.test(kind)?'<circle cx="20" cy="20" r="5"/><path d="M10 10a14 14 0 0 0 0 20m20 0a14 14 0 0 0 0-20"/>':
    /climate|ac/.test(kind)?'<rect x="5" y="9" width="30" height="17" rx="3"/><path d="M10 21h20m-18 9v4m8-4v4m8-4v4"/>':
    /media|tv|monitor/.test(kind)?'<path d="M4 7h32v23H4zm16 23v5m-7 0h14"/>':
    /plant/.test(kind)?'<path d="M14 24h12l-2 11h-8zm6 0V10c-14-11-17 9 0 9 17-20 20 3 0 0"/>':
    '<rect x="8" y="6" width="24" height="28" rx="3"/><path d="M8 20h24m-12-14v28m-4-20v3m8-3v3"/>');
  return `<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${shapes}</svg>`;
}

// Continuous layout work uses an in-workspace library, not a blocking task modal.
// Only existing HA entities and shared furniture models are accepted; no service calls.
class ObjectLibrary {
  constructor(owner) { this.owner=owner;this.kind='model';this.query='';this.category='';this.bound=false; }
  open(preferredRoom,initial={}) {
    const o=this.owner;if(!o.beforeOpen())return false;
    if(!o.getLayout().rooms.length){o.onEmpty();return false;}
    this.roomId=o.getLayout().rooms.some(room=>room.id===preferredRoom)?preferredRoom:o.getLayout().rooms[0].id;
    if(!this.panel)this.create();
    this.opened=true;this.sourceRevision=o.getCatalog().sourceRevision;this.panel.hidden=false;this.cancel(false);this.render();this.bind();
    o.trigger?.setAttribute?.('aria-expanded','true');
    if(initial.appearance||initial.model){const appearance=FurnitureLibrary.furnitureAppearance(initial);if(appearance)this.arm({kind:'model',id:appearance.type,appearance,name:initial.name,color:initial.color});}
    this.panel.querySelector('[data-library-search]')?.focus();return true;
  }
  create() {
    this.stage=this.owner.root.querySelector('.h3-stage-shell')||this.owner.root;
    this.panel=document.createElement('aside');this.panel.className='h3-object-library h3-panel';this.panel.setAttribute('aria-label','添加对象组件库');
    this.panel.innerHTML=`<header class="h3-library-header"><strong>添加对象</strong><button type="button" data-library-close aria-label="关闭组件库">×</button></header><div class="h3-library-body"><div class="h3-library-tabs" aria-label="对象类型"><button type="button" data-library-kind="model" aria-pressed="true">家具与电器</button><button type="button" data-library-kind="device" aria-pressed="false">智能设备</button></div><label class="h3-library-search">搜索<input type="search" data-library-search placeholder="搜索家具" autocomplete="off"></label><label class="h3-library-room">空间<select data-library-room></select></label><div class="h3-library-categories" data-library-categories aria-label="家具分类"></div><label class="h3-check" data-library-aux-wrap hidden><input type="checkbox" data-library-aux>包含辅助实体</label><div class="h3-library-grid" data-library-grid></div></div><footer class="h3-library-footer"><section data-library-colors hidden aria-label="新家具配色"></section><p data-library-status role="status" aria-live="polite">拖入画布，或选择后点选位置。</p><div class="h3-row-actions"><button type="button" data-library-cancel hidden>取消放置</button><button type="button" data-library-auto hidden>放入选定空间</button></div><p data-library-error role="alert" hidden></p></footer>`;
    this.stage.append(this.panel);
    this.panel.querySelector('[data-library-close]').onclick=()=>this.close();
    this.panel.querySelector('[data-library-cancel]').onclick=()=>this.cancel();
    this.panel.querySelector('[data-library-auto]').onclick=()=>this.place(null);
    this.panel.querySelector('[data-library-search]').oninput=event=>{this.query=event.target.value;this.renderCards();};
    this.panel.querySelector('[data-library-room]').onchange=event=>{this.roomId=event.target.value;this.cancel();this.renderCards();};
    this.panel.querySelector('[data-library-aux]').onchange=()=>this.renderCards();
    for(const button of this.panel.querySelectorAll('[data-library-kind]'))button.onclick=()=>{this.kind=button.dataset.libraryKind;this.query='';this.category='';this.panel.querySelector('[data-library-search]').value='';this.cancel();this.render();};
    this.ghost=document.createElement('div');this.ghost.className='h3-library-ghost';this.ghost.hidden=true;this.ghost.setAttribute('aria-hidden','true');this.ghost.setAttribute('popover','manual');document.body.append(this.ghost);
  }
  bind() {
    if(this.bound)return;this.bound=true;
    this.onKey=event=>{if(event.key==='Escape'&&this.opened){event.preventDefault();event.stopPropagation?.();event.stopImmediatePropagation?.();if(this.armed)this.cancel();else this.close();}};
    this.onPlace=event=>{
      if(this.clickPointer&&this.clickPointer.id!==event.pointerId||this.drag&&this.drag.pointerId!==event.pointerId){this.cancel();return;}
      if(!this.opened||!this.armed||this.drag||event.button!==0||event.isPrimary===false||!this.owner.canvas?.contains(event.target))return;
      event.preventDefault();event.stopImmediatePropagation();this.clickPointer={id:event.pointerId,x:event.clientX,y:event.clientY};
    };
    this.onMove=event=>{if(this.drag&&event.pointerId===this.drag.pointerId){if(Math.hypot(event.clientX-this.drag.x,event.clientY-this.drag.y)>7)this.drag.moved=true;if(this.drag.moved){event.preventDefault();this.moveGhost(event);}}};
    this.onUp=event=>{
      if(this.drag&&event.pointerId===this.drag.pointerId){const drag=this.drag;this.drag=null;this.hideGhost();if(drag.moved){this.suppressClick=true;this.place(event);setTimeout(()=>{this.suppressClick=false;},0);}return;}
      if(this.clickPointer&&event.pointerId===this.clickPointer.id){const start=this.clickPointer;this.clickPointer=null;event.preventDefault();event.stopImmediatePropagation();if(Math.hypot(event.clientX-start.x,event.clientY-start.y)<8&&this.owner.canvas?.contains(event.target))this.place(event);}
    };
    this.onCancel=event=>{if(!event||this.drag?.pointerId===event.pointerId||this.clickPointer?.id===event.pointerId)this.cancel();};
    this.onBlur=()=>this.cancel();this.onVisibility=()=>{if(document.hidden)this.cancel();};
    document.addEventListener('keydown',this.onKey,true);document.addEventListener('visibilitychange',this.onVisibility);this.stage.addEventListener('pointerdown',this.onPlace,true);
    document.addEventListener('pointermove',this.onMove,{capture:true,passive:false});document.addEventListener('pointerup',this.onUp,true);document.addEventListener('pointercancel',this.onCancel,true);globalThis.addEventListener?.('blur',this.onBlur);
  }
  render() {
    const rooms=this.owner.getLayout().rooms;this.panel.querySelector('[data-library-room]').innerHTML=rooms.map(room=>`<option value="${libraryEsc(room.id)}"${room.id===this.roomId?' selected':''}>${libraryEsc(room.name)}</option>`).join('');
    for(const button of this.panel.querySelectorAll('[data-library-kind]'))button.setAttribute('aria-pressed',String(button.dataset.libraryKind===this.kind));
    this.panel.querySelector('[data-library-search]').placeholder=this.kind==='model'?'搜索家具':'搜索已连接设备';
    this.panel.querySelector('[data-library-aux-wrap]').hidden=this.kind!=='device';
    const categories=this.panel.querySelector('[data-library-categories]');categories.hidden=this.kind!=='model';
    categories.innerHTML=['',...FurnitureLibrary.furnitureGroups(FurnitureLibrary.appearanceCatalog('furniture')).map(group=>group.label)].map(category=>`<button type="button" data-library-category="${libraryEsc(category)}" aria-pressed="${category===this.category}">${libraryEsc(category||'全部')} <small>${category?FurnitureLibrary.appearanceCatalog('furniture').filter(item=>item.category===category).length:FurnitureLibrary.appearanceCatalog('furniture').length}</small></button>`).join('');
    for(const button of categories.querySelectorAll('[data-library-category]'))button.onclick=()=>{this.category=button.dataset.libraryCategory;this.render();};
    this.renderCards();
  }
  renderCards() {
    const layout=this.owner.getLayout(),query=this.query.trim().toLocaleLowerCase(),aux=this.panel.querySelector('[data-library-aux]').checked;
    const placed=new Set(layout.devices.map(item=>item.entityId));
    const rows=this.kind==='model'?FurnitureLibrary.furnitureRows(FurnitureLibrary.appearanceCatalog('furniture'),{category:this.category,query}).map(item=>({id:item.id,label:item.label,sub:item.category,kind:'model'})):
      (this.owner.getCatalog().devices||[]).filter(item=>(aux||G.displayRole(item)==='primary')&&(item.attributes?.friendly_name||item.entity_id).toLocaleLowerCase().includes(query)).map(item=>({id:item.entity_id,label:globalThis.DeviceModel?.displayName?.(item)||item.attributes?.friendly_name||item.entity_id,sub:placed.has(item.entity_id)?'已放置':layout.hiddenDevices?.includes(item.entity_id)?'已隐藏 · 可重新放置':'已连接设备',kind:'device',disabled:placed.has(item.entity_id)}));
    const grid=this.panel.querySelector('[data-library-grid]');
    grid.innerHTML=rows.map(item=>`<button type="button" class="h3-library-card" data-library-id="${libraryEsc(item.id)}"${item.disabled?' disabled':''} aria-pressed="${this.armed?.id===item.id}" title="${libraryEsc(item.label)}">${libraryIcon(item.id,item.kind==='device')}<span>${libraryEsc(item.label)}</span><small>${libraryEsc(item.sub||'家具')}</small></button>`).join('')||'<p class="h3-library-empty">没有匹配对象</p>';
    for(const button of grid.querySelectorAll('[data-library-id]')){
      button.onclick=()=>{if(!this.suppressClick)this.arm({kind:this.kind,id:button.dataset.libraryId});};
      button.onpointerdown=event=>{
        if(event.pointerType==='touch'||event.button!==0||event.isPrimary===false||button.disabled)return;
        event.stopPropagation();this.arm({kind:this.kind,id:button.dataset.libraryId},false);this.drag={pointerId:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
      };
    }
  }
  arm(item,refresh=true) {
    if(!this.opened)return false;if(item.kind==='model'){item.appearance=FurnitureLibrary.furnitureAppearance(item.appearance||item.id);item.id=item.appearance.type;}else item.appearance=FurnitureLibrary.deviceAppearance(item.appearance);this.armed=item;this.armedSourceRevision=this.owner.getCatalog().sourceRevision;this.panel.classList.add('h3-library-placing');this.status(`已选择${this.label(item)}，点选画布位置。`);this.panel.querySelector('[data-library-cancel]').hidden=false;this.panel.querySelector('[data-library-auto]').hidden=false;
    if(refresh)this.renderCards();
    this.renderColors();
  }
  defaultColor(value) {
    const appearance=FurnitureLibrary.furnitureAppearance(value),model=JSON.stringify(appearance);
    this.defaultColors ||= new Map();
    if(this.defaultColors.has(model))return this.defaultColors.get(model);
    let group;
    try {
      const room={id:'preview',name:'',height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],decor:{kind:'none',items:[{id:'preview',appearance,x:0,z:0,scale:1,rotation:0}]}};
      group=furnishingObject(room);
      const color=group?.children.find(item=>item.userData.key==='preview')?.userData.defaultColor;
      if(/^#[a-f0-9]{6}$/i.test(color||'')){this.defaultColors.set(model,color);return color;}
    }catch{}finally{if(group)disposeTree(group);}
    return null;
  }
  renderColors() {
    const node=this.panel.querySelector('[data-library-colors]');
    if(!node)return;
    node.hidden=!this.armed;
    if(node.hidden)return;
    const item=this.armed,isModel=item.kind==='model';item.appearance||=isModel?FurnitureLibrary.furnitureAppearance(item.id):FurnitureLibrary.deviceAppearance();const base=isModel?this.defaultColor(item.appearance):'#f2f2ee',current=item.color||item.appearance.color||base;
    node.innerHTML=`<strong>${libraryEsc(this.label())}</strong>${FurnitureLibrary.appearanceEditor(isModel?'furniture':'device',item.appearance,{attribute:'data-library-appearance',prefix:'',includeType:!isModel,typeLabel:'展示类型'})}<div class="h3-row-actions"><button type="button" data-library-original aria-pressed="${!item.color}">模型原色</button></div><div class="h3-color-palette" role="group" aria-label="家具配色">${FurnitureLibrary.furniturePalette(isModel?item.appearance:'tv').map(swatch=>`<button type="button" data-library-color="${swatch.color}" style="--swatch:${swatch.color}" title="${swatch.name}" aria-label="${swatch.name}" aria-pressed="${item.color===swatch.color}"></button>`).join('')}</div><label>自定义颜色<input type="color" data-library-custom-color value="${libraryEsc(current||'#808080')}"></label><small>仅设置这次添加的示意模型</small>`;
    const currentItem=()=>this.opened&&this.armed===item;
    for(const input of node.querySelectorAll('[data-library-appearance]'))input.onchange=()=>{if(!currentItem())return;try{if(input.checkValidity?.()===false){input.reportValidity?.();return;}const key=input.dataset.libraryAppearance,value=input.dataset.valueType==='boolean'?input.value==='true':input.type==='number'?Number(input.value):input.value;item.appearance=isModel?FurnitureLibrary.updateFurnitureAppearance(item.appearance,key,value):FurnitureLibrary.updateDeviceAppearance(item.appearance,key,value);this.renderColors();}catch(error){this.status(error.message,true);}};
    node.querySelector('[data-library-original]').onclick=()=>{if(currentItem()){delete item.color;this.renderColors();}};
    for(const button of node.querySelectorAll('[data-library-color]'))button.onclick=()=>{if(currentItem()){item.color=button.dataset.libraryColor;this.renderColors();}};
    node.querySelector('[data-library-custom-color]').onchange=event=>{if(currentItem()&&/^#[a-f0-9]{6}$/i.test(event.target.value)){item.color=event.target.value.toLowerCase();this.renderColors();}};
  }
  label(item=this.armed) {return item?.kind==='model'?FurnitureLibrary.appearanceCatalog('furniture').find(row=>row.id===item.id)?.label||'家具':(()=>{const entity=this.owner.getCatalog().devices.find(row=>row.entity_id===item?.id);return globalThis.DeviceModel?.displayName?.(entity)||entity?.attributes?.friendly_name||'设备';})();}
  status(message,error=false) {const node=this.panel.querySelector(error?'[data-library-error]':'[data-library-status]');node.textContent=message;node.hidden=false;if(!error)this.panel.querySelector('[data-library-error]').hidden=true;}
  moveGhost(event) {
    if(!this.opened||!this.armed||document.hidden||![event.clientX,event.clientY].every(Number.isFinite)){this.hideGhost();return;}
    // Viewport coordinates must never inherit the stage's transform/filter or
    // clipping. The small anchor is the exact pointer/drop point; the card sits above it.
    if(this.ghost.parentNode!==document.body)document.body.append(this.ghost);
    const label=this.label(),contentKey=JSON.stringify([this.armed.kind,this.armed.id,label,this.armed.appearance,this.armed.color]);
    if(this.ghostContentKey!==contentKey){this.ghost.innerHTML=`<span class="h3-library-ghost-card">${libraryIcon(this.armed.id,this.armed.kind==='device')}<span>${libraryEsc(label)}</span></span><span class="h3-library-ghost-anchor"></span>`;this.ghostContentKey=contentKey;}
    this.ghost.style.left=`${event.clientX}px`;this.ghost.style.top=`${event.clientY}px`;this.ghost.hidden=false;
    // Popover's nonmodal top layer also keeps the pointer preview visible during
    // native fullscreen. Unsupported browsers retain the body portal fallback.
    if(!this.ghostPopoverOpen&&this.ghost.showPopover){try{this.ghost.showPopover();this.ghostPopoverOpen=true;}catch{}}
    const rect=this.owner.canvas?.getBoundingClientRect(),hit=document.elementFromPoint?.(event.clientX,event.clientY);
    this.ghost.dataset.valid=String(Boolean(rect&&event.clientX>=rect.left&&event.clientX<=rect.right&&event.clientY>=rect.top&&event.clientY<=rect.bottom&&hit&&this.owner.canvas.contains(hit)));
  }
  hideGhost() {
    if(!this.ghost)return;
    if(this.ghostPopoverOpen){try{this.ghost.hidePopover?.();}catch{}this.ghostPopoverOpen=false;}
    this.ghost.hidden=true;this.ghost.remove?.();
  }
  place(event) {
    if(!this.opened||!this.armed||document.hidden)return false;
    const item={...this.armed};
    try {
      if(this.owner.getCatalog().sourceRevision!==this.armedSourceRevision){this.cancel();throw Error('设备来源已变化，请重新选择对象');}
      if(!this.owner.beforeOpen())return false;
      const next=clone(this.owner.getLayout());let room,point;
      if(event){
        const rect=this.owner.canvas?.getBoundingClientRect(),element=document.elementFromPoint?.(event.clientX,event.clientY);
        if(!rect||event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom||!element||!this.owner.canvas.contains(element))throw Error('请放到画布中的空间内');
        const world=this.owner.screenPoint(event);if(!world||![world.x,world.z].every(Number.isFinite))throw Error('此处无法放置，请点选空间地面');
        const matches=next.rooms.map(candidate=>({room:candidate,point:G.worldToLocal(candidate,world)})).filter(row=>libraryInside(row.point,row.room.points));
        if(matches.length!==1)throw Error(matches.length?'此处空间重叠，请调整视角后重试':'请放在空间轮廓内');
        ({room,point}=matches[0]);
      }else {room=next.rooms.find(row=>row.id===this.roomId);if(!room)throw Error('请选择有效空间');}
      let selection,devicePlacement;
      if(item.kind==='device'){
        const entity=this.owner.getCatalog().devices.find(row=>row.entity_id===item.id);
        if(!entity)throw Error('设备目录已更新，请重新选择设备');
        if(next.devices.some(row=>row.entityId===item.id))throw Error('这个设备已经在布局中，请直接选择编辑');
        point||=G.interior(room.points);next.hiddenDevices=(next.hiddenDevices||[]).filter(id=>id!==item.id);
        devicePlacement=suggestedDevicePlacement(next,room,entity,this.owner.getCatalog(),point,{appearance:FurnitureLibrary.deviceAppearance({...item.appearance,...(item.color?{color:item.color}:{})})});
        next.devices.push(devicePlacement.placement);selection={type:'device',id:item.id};
      }else {
        if(!FurnitureLibrary.appearanceCatalog('furniture').some(row=>row.id===item.id))throw Error('家具类型已变化，请重新选择');
        const appearance=FurnitureLibrary.furnitureAppearance(item.appearance||item.id),mesh=FurnitureLibrary.furnitureMesh(appearance);
        const at=point?placementForModelAt(next,room.id,mesh,point):placementForModel(next,room.id,mesh);
        if(!at)throw Error('这里放不下或会挡住门口，请换个位置');
        room.decor={kind:'auto',rotation:0,x:0,z:0,scale:1,...room.decor};room.decor.items||=[];
        const id='custom_'+layoutUuid(globalThis.crypto).replaceAll('-','');
        room.decor.items.push({id,appearance,...at,scale:1,...(item.name?{name:item.name}:{}),...(/^#[a-f0-9]{6}$/i.test(item.color||'')?{color:item.color}:{})});selection={type:'furniture',id:room.id+'::'+id};
      }
      G.validate(next);this.owner.apply(next,selection,devicePlacement?devicePlacementMessage(devicePlacement):undefined);this.roomId=room.id;this.cancel(false);this.status(devicePlacement?devicePlacementMessage(devicePlacement):'已添加到草稿，可撤销；保存布局后保留。');this.render();return true;
    }catch(error){this.status(error.message,true);return false;}
  }
  cancel(refresh=true) {
    this.armed=null;this.panel.querySelector('[data-library-colors]')?.setAttribute?.('hidden','');this.drag=null;this.clickPointer=null;this.hideGhost();
    this.panel?.classList.remove('h3-library-placing');
    if(this.panel){this.panel.querySelector('[data-library-cancel]').hidden=true;this.panel.querySelector('[data-library-auto]').hidden=true;this.status('拖入画布，或选择后点选位置。');if(refresh)this.renderCards();}
  }
  close({restoreFocus=true}={}) {
    if(!this.opened)return;this.opened=false;this.cancel(false);this.panel.hidden=true;this.owner.trigger?.setAttribute?.('aria-expanded','false');
    if(this.bound){document.removeEventListener('keydown',this.onKey,true);document.removeEventListener('visibilitychange',this.onVisibility);this.stage.removeEventListener('pointerdown',this.onPlace,true);document.removeEventListener('pointermove',this.onMove,true);document.removeEventListener('pointerup',this.onUp,true);document.removeEventListener('pointercancel',this.onCancel,true);globalThis.removeEventListener?.('blur',this.onBlur);this.bound=false;}
    if(restoreFocus)this.owner.trigger?.focus?.();
  }
  destroy() {this.close({restoreFocus:false});this.panel?.remove();this.ghost?.remove();this.panel=null;this.ghost=null;}
}
