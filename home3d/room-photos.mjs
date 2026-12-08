import {renderFurniturePlacementPreview} from "./furniture-placement-preview.mjs";
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const REVIEW_FIELDS={suggested:['furniture','devicePositionsAdded','devicePositionsUpdated'],preserved:['manualFurniture','manualDevicePositions','deviceStyles','roomStyle'],hidden:['devices'],needsReview:['devices','furniture'],rejected:['devices','furniture']};
function hasReview(review){return review?.version===1&&Object.entries(REVIEW_FIELDS).every(([group,keys])=>keys.every(key=>Number.isSafeInteger(review[group]?.[key])&&review[group][key]>=0));}
const PLACEMENT_REASONS={suggested:'根据素材得到的位置建议，尚需核对','manual-preserved':'保留人工位置，不会被本次建议覆盖','hidden-preserved':'保留隐藏决定，不在本次恢复',missing:'没有可靠的户型位置',duplicate:'同一设备有多个相互冲突的建议',invalid:'位置资料无效，未采用'};
function deviceRows(job){
  const rows=job?.preview?.deviceReview;if(!Array.isArray(rows))return null;
  const ids=new Set();
  if(!rows.every(row=>row&&typeof row.entityId==='string'&&row.entityId&&!ids.has(row.entityId)&&ids.add(row.entityId)&&['added','updated','manual','hidden','unresolved'].includes(row.status)))return null;
  return rows;
}
function furnitureRows(job){
  const rows=job?.preview?.furnitureReview;if(!Array.isArray(rows))return null;
  const ids=new Set();
  if(!rows.every(row=>row&&typeof row.id==='string'&&row.id&&!ids.has(row.id)&&ids.add(row.id)&&typeof row.label==='string'&&typeof row.kind==='string'&&['replace-generated','append-preserved'].includes(row.mode)&&typeof row.defaultSelected==='boolean'))return null;
  if(rows.some(row=>row.conflictsWith!==undefined&&(!Array.isArray(row.conflictsWith)||new Set(row.conflictsWith).size!==row.conflictsWith.length||row.conflictsWith.some(id=>!ids.has(id)||id===row.id))||row.blockedReason!==undefined&&row.blockedReason!=='overlap-preserved'||row.needsReviewReason!==undefined&&row.needsReviewReason!=='manual-footprint-unverified'))return null;
  return rows;
}
function furnitureChoiceError(rows,selected){
  if(!rows)return '';
  for(const row of rows){
    if(!selected.has(row.id))continue;
    if(row.blockedReason)return row.label+' 与保留家具重叠，本次不能采用。';
    const other=rows.find(candidate=>selected.has(candidate.id)&&(row.conflictsWith?.includes(candidate.id)||candidate.conflictsWith?.includes(row.id)));
    if(other)return row.label+' 与 '+other.label+' 占位重叠，请取消其中一项；不会自动替你取消选择。';
  }
  return '';
}
const validEcho=(value,expected)=>Array.isArray(value)&&value.every(id=>typeof id==='string'&&id)&&new Set(value).size===value.length&&sameIds(value,expected);
const sameIds=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&JSON.stringify([...new Set(a)].sort())===JSON.stringify([...new Set(b)].sort());
export class RoomPhotosDialog {
  constructor(app,button){this.app=app;this.button=button;button.onclick=()=>this.open();}
  path(suffix=''){return '/api/home3d/rooms/'+encodeURIComponent(this.roomId)+suffix;}
  mount(){
    if(this.dialog)return;
    const dialog=document.createElement('dialog');dialog.className='hs-dialog h3-photo-task';dialog.dataset.guardChanges='false';dialog.setAttribute('aria-labelledby','roomPhotosTitle');
    dialog.innerHTML=`<header class="hs-dialog-header"><div><h2 id="roomPhotosTitle">空间照片</h2><p>照片保存在本机 · 手动定位可用 · 模型布置建议可选</p></div><button class="hs-close" data-dialog-close aria-label="关闭空间照片">×</button></header><div class="hs-dialog-body" data-dialog-body><label>所属空间<select data-room aria-label="所属空间"></select></label><p data-model></p><button type="button" class="secondary" data-scale hidden>先校准户型尺寸</button><div class="h3-photo-upload"><button type="button" data-upload>＋ 上传空间照片</button><input type="file" data-files accept="image/jpeg,image/png,image/webp" multiple hidden><span>同一空间可上传 12 张照片，每张不超过 8MB</span></div><p>建议从不同角度拍到门窗、沙发与电视墙，便于模型对齐户型。上传只把照片保存在本机，不自动分析。点击生成后需明确同意本次把全部参考照片和已有户型图发送到当前模型；只使用临时物件编号/类型，不发送 HA 凭据或真实设备标识。已确认的照片设备标记可用临时编号及画面位置辅助本次生成，不代表准确的三维坐标。生成或更新布置仍需核对并应用。</p><div class="h3-photo-gallery" data-gallery></div><p class="h3-photo-progress" data-progress role="status" aria-live="polite"></p><section data-result tabindex="-1" aria-label="生成布置核对摘要"></section><p data-dialog-error role="alert" tabindex="-1" hidden></p><p>照片仅辅助生成可编辑布置建议，不是精确重建或设备身份识别。尺寸、遮挡和方向仍需核对，设备操作沿用既有目录与权限。</p></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-return data-dialog-close>返回空间</button><button type="button" class="secondary" data-recover hidden>重读应用结果</button><button type="button" class="secondary" data-retry hidden>重试原应用</button><button type="button" class="secondary" data-cancel hidden>取消生成</button><button type="button" class="secondary" data-discard hidden>放弃旧建议并重新生成</button><button type="button" class="secondary" data-undo hidden>撤销本次生成</button><button type="button" data-generate>使用配置模型生成</button><button type="button" class="hs-primary" data-apply hidden>应用并保存空间</button></footer>`;
    this.app.root.append(dialog);this.dialog=dialog;this.q=s=>dialog.querySelector(s);
    this.q('[data-room]').onchange=()=>{if(this.pendingApply){this.q('[data-room]').value=this.pendingApply.roomId;HomeUI.error(this.dialog,'请先核对原任务的应用结果，不能切换空间');return;}this.cancelOwnedGeneration();this.roomId=this.q('[data-room]').value;this.removed=null;this.refresh();};
    this.q('[data-upload]').onclick=()=>this.q('[data-files]').click();
    this.q('[data-files]').onchange=()=>this.upload();
    this.q('[data-generate]').onclick=()=>this.generate();
    this.q('[data-scale]').onclick=async()=>{HomeUI.close(this.dialog,{force:true});await this.app.calibratePlan();};
    this.q('[data-recover]').onclick=()=>this.recoverApply();
    this.q('[data-retry]').onclick=()=>this.retryApply();
    this.q('[data-apply]').onclick=()=>this.apply();
    this.q('[data-discard]').onclick=()=>this.discardAndGenerate();
    this.q('[data-undo]').onclick=()=>this.undo();
    this.q('[data-cancel]').onclick=()=>this.run(()=>this.cancelGeneration());
    dialog.addEventListener('close',()=>{if(this.pendingApply)this.app.status('本次应用结果尚未核对，重新打开会恢复原任务。',true);this.cancelOwnedGeneration();clearTimeout(this.timer);this.token=(this.token||0)+1;});
  }
  async open(preferredRoom){
    this.mount();const rooms=this.app.layout.rooms;
    if(!rooms.length){this.app.status('请先导入户型并建立空间，再上传照片。',true);return;}
    this.q('[data-room]').replaceChildren(...rooms.map(r=>new Option(r.name,r.id)));
    this.roomId=this.pendingApply?.roomId||rooms.find(r=>r.id===preferredRoom)?.id||(this.app.selected?.type==='room'&&rooms.find(r=>r.id===this.app.selected.id)?.id)||rooms.find(r=>/客厅|客餐厅/.test(r.name))?.id||rooms[0].id;
    this.q('[data-room]').value=this.roomId;HomeUI.open(this.dialog,this.button);await this.refresh();
  }
  async run(action){HomeUI.error(this.dialog,'');try{await action();}catch(e){HomeUI.error(this.dialog,e.message);}}
  async refresh(){
    clearTimeout(this.timer);const token=this.token=(this.token||0)+1,room=this.roomId;
    await this.run(async()=>{
      this.contextToken=null;
      const [images,state]=await Promise.all([this.app.api(this.path('/photos')),this.app.api(this.path('/generation'))]);
      if(token!==this.token||room!==this.roomId)return;
      this.photos=images.photos;this.job=this.pendingApply&&state.job?.id!==this.pendingApply.jobId?this.pendingApply.job:state.job;if(this.request&&state.job&&this.request.requestId===state.job.id&&state.job.status!=='running')this.request=null;if(this.ownedJob&&this.ownedJob.id===state.job?.id&&state.job.status!=='running')this.ownedJob=null;this.contextToken=state.contextToken;this.sendPhotoCount=state.sendPhotoCount;this.includesPlan=state.includesPlan;this.model=state.model;this.confirmedPhotoLinkCount=Number.isSafeInteger(state.confirmedPhotoLinkCount)&&state.confirmedPhotoLinkCount>=0?state.confirmedPhotoLinkCount:0;this.q('[data-model]').textContent='当前模型：'+(state.model||'尚未配置，请先在设置 → 模型与智能中配置')+(this.confirmedPhotoLinkCount?' · 可复用 '+this.confirmedPhotoLinkCount+' 个已确认照片标记，减少重复辨认':'');
      this.render();if(this.pendingApply)HomeUI.error(this.dialog,state.job?.id!==this.pendingApply.jobId?'原任务已变化，不能确认上次应用结果。原选择已保留，请重读核对。':'本次应用结果尚待核对，原选择已锁定，请重读应用结果。');if(state.job?.status==='running')this.timer=setTimeout(()=>this.refresh(),1200);
    });
  }
  render(){
    const gallery=this.q('[data-gallery]');gallery.replaceChildren();
    for(const [i,photo] of this.photos.entries()){
      const card=document.createElement('div');card.className='h3-photo-card';
      card.innerHTML=`<img src="${photo.url}" alt="空间照片 ${i+1}" loading="lazy"><span>视角 ${i+1}</span><button type="button" aria-label="移除视角 ${i+1}">移除</button>`;
      card.querySelector('button').onclick=()=>this.run(async()=>{await this.app.api(this.path('/photos/'+photo.id),{method:'DELETE'});this.removed=photo.id;await this.refresh();});gallery.append(card);
    }
    if(!this.photos.length)gallery.innerHTML='<p>还没有这个空间的照片。可一次选择多张，不需要重复填写设备。</p>';
    if(this.removed){const undo=document.createElement('button');undo.textContent='撤销移除照片';undo.onclick=()=>this.run(async()=>{await this.app.api(this.path('/photos/'+this.removed),{method:'POST',body:'{}'});this.removed=null;await this.refresh();});gallery.append(undo);}
    const job=this.job,running=job?.status==='running',locked=Boolean(this.pendingApply||this.applying||this.recovering);
    this.q('[data-room]').disabled=running||locked;this.q('[data-upload]').disabled=running||locked;
    gallery.querySelectorAll('button').forEach(b=>b.disabled=running||locked);
    const oldUncommitted=job?.status==='ready'&&job.recoveryPending&&job.recoveryCommitted!==true&&(job.canDiscardUncommitted===true||(!Object.hasOwn(job,'canDiscardUncommitted')&&!hasReview(job.preview?.review)));
    const discardAfterRead=oldUncommitted&&this.pendingApply?.reread===true&&!this.pendingApply.conflict&&job.canDiscardUncommitted===true;
    this.q('[data-discard]').hidden=!oldUncommitted;this.q('[data-generate]').hidden=Boolean(oldUncommitted);
    const needsScale=Boolean(this.app.layout?.plan&&!this.app.layout?.plan.calibration);
    this.q('[data-scale]').hidden=!needsScale;
    this.q('[data-generate]').disabled=Boolean(this.generating)||running||locked||!this.photos.length||this.app.dirty||needsScale;
    this.q('[data-generate]').textContent=job?'重新生成空间':'使用配置模型生成';
    this.q('[data-cancel]').hidden=!running;
    this.q('[data-apply]').hidden=job?.status!=='ready'||(!hasReview(job?.preview?.review)&&job?.recoveryCommitted!==true);
    this.q('[data-apply]').textContent=job?.recoveryCommitted?'继续完成上次保存':'应用并保存布置';
    this.q('[data-undo]').hidden=job?.status!=='applied';this.q('[data-undo]').disabled=locked;
    this.q('[data-apply]').disabled=locked;this.q('[data-discard]').disabled=Boolean(this.applying||this.recovering||this.generating||(locked&&!discardAfterRead));
    this.q('[data-recover]').hidden=!this.pendingApply;this.q('[data-recover]').disabled=Boolean(this.applying||this.recovering);
    this.q('[data-retry]').hidden=!this.pendingApply?.reread||Boolean(this.pendingApply?.conflict);this.q('[data-retry]').disabled=Boolean(this.applying||this.recovering);
    this.q('[data-return]').textContent=this.pendingApply?'稍后核对':'返回空间';
    this.q('[data-progress]').textContent=this.pendingApply?'本次应用结果尚未核对，原选择已锁定，请重读应用结果。':needsScale?'请先校准户型尺寸并保存，再生成家具布置，避免家具与空间比例失真。':this.app.dirty?'当前布局有未保存修改，请返回空间先保存布局。':running?'模型正在融合 '+job.photoIds.length+' 张照片与户型、设备资料… '+Math.floor((Date.now()-job.startedAt)/1000)+' 秒':job?.status==='applied'?'已应用并保存到正式布局，重新打开仍会保留。':job?.status==='undone'?'已恢复生成前的布局。':job?.discardedUncommitted?'旧建议已放弃，照片与当前布局保留，可重新生成。':'';
    this.renderResult(job);const furniture=this.furnitureSelectionFor(job);if(this.selectionFor(job)?.invalid||furniture?.invalid||furniture&&furnitureChoiceError(furnitureRows(job),furniture.selected))this.q('[data-apply]').disabled=true;
    if(['failed','cancelled'].includes(job?.status)&&!job.discardedUncommitted)HomeUI.error(this.dialog,job.error);
  }
  renderResult(job){
    const result=this.q('[data-result]');result.replaceChildren();
    if(!job?.preview)return;
    const line=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;result.append(node);};
    line('h3',this.pendingApply?'应用结果待核对':({ready:'应用前核对布置建议',applied:'已保存的布置建议',undone:'已撤销的布置建议',cancelled:'已取消的布置建议',failed:'未完成的布置建议'})[job.status]||'历史布置建议');
    const review=job.preview.review,available=hasReview(review);
    if(available){
      line('p','建议位置：'+review.suggested.furniture+' 件家具；设备位置新增 '+review.suggested.devicePositionsAdded+' 个、更新已有推断 '+review.suggested.devicePositionsUpdated+' 个。均需核对，不是设备身份识别。');
      line('p','保留人工：'+review.preserved.manualFurniture+' 件家具、'+review.preserved.manualDevicePositions+' 个设备位置；保留设备样式 '+review.preserved.deviceStyles+' 项、房间样式 '+review.preserved.roomStyle+' 项。');
      line('p','隐藏保留：'+review.hidden.devices+' 个设备，应用后仍保持隐藏。');
      line('p','待核对：'+review.needsReview.devices+' 个设备、'+review.needsReview.furniture+' 件家具；没有可靠位置的不自动补点，设备仍可从既有目录操作。');
      if(review.rejected.devices||review.rejected.furniture)line('p','未采用：'+review.rejected.devices+' 项设备建议、'+review.rejected.furniture+' 项家具建议，因不在允许范围或资料无效。');
    }else{
      line('p',job.recoveryCommitted?'上次布局已保存，可继续核对并完成原操作；不会重复保存或重新生成。旧任务分类统计不可用，不补造数字。':job.recoveryPending?'旧保存记录尚未落入当前布局且缺少核对信息，暂不允许应用。原资料已保留；可放弃尚未保存的旧建议，再重新生成。放弃不删除照片或改变当前布局。':job.discardedUncommitted?'旧建议已放弃，当前布局与照片保留；可重新生成并核对。':job.status==='ready'?'旧任务缺少人工位置与隐藏决定的核对信息，请重新生成后再应用。旧任务与照片仍保留，不补造统计。':'旧任务分类统计不可用，不补造数字；已应用的任务仍可按既有条件撤销。');
    }
    this.renderFurnitureReview(job,result);
    this.renderDeviceReview(job,result);
    if(!available&&typeof job.preview.summary==='string'&&job.preview.summary.trim())line('p','任务说明：'+job.preview.summary.replace(/（ID:[^）]*）/g,'').split(/(?<=[。！？])/).slice(0,2).join(''));
    line('p','应用只保存布置，不操作设备、不更改自动化许可；不确定位置保留待核对。');
    if(job.status==='ready'&&this.resultFocusKey!==job.id){this.resultFocusKey=job.id;result.focus({preventScroll:true});result.scrollIntoView({block:'start',behavior:'auto'});}
  }
  selectionFor(job){
    const rows=deviceRows(job);if(!rows)return job?.preview&&Object.hasOwn(job.preview,'deviceReview')?{invalid:true,selected:new Set()}:null;
    this.selectionDrafts ||= new Map();
    const key=this.roomId+'|'+job.id,eligible=new Set(rows.filter(row=>['added','updated'].includes(row.status)).map(row=>row.entityId));
    let draft=this.selectionDrafts.get(key);
    if(!draft){
      const chosen=job.selectedDeviceIds===undefined?[...eligible]:job.selectedDeviceIds;
      const invalid=!Array.isArray(chosen)||(Array.isArray(chosen)&&new Set(chosen).size!==chosen.length)||chosen.some(id=>typeof id!=='string'||!eligible.has(id));
      draft={key,selected:new Set(invalid?[]:chosen),invalid};this.selectionDrafts.set(key,draft);
    }
    if([...draft.selected].some(id=>!eligible.has(id)))draft.invalid=true;
    return draft;
  }
  furnitureSelectionFor(job){
    const rows=furnitureRows(job);if(!rows)return job?.preview&&Object.hasOwn(job.preview,'furnitureReview')?{invalid:true,selected:new Set()}:null;
    this.furnitureDrafts ||= new Map();
    const key=this.roomId+'|'+job.id,eligible=new Set(rows.map(row=>row.id));let draft=this.furnitureDrafts.get(key);
    if(!draft){
      const chosen=job.selectedFurnitureIds===undefined?rows.filter(row=>row.defaultSelected).map(row=>row.id):job.selectedFurnitureIds;
      const invalid=!Array.isArray(chosen)||(Array.isArray(chosen)&&new Set(chosen).size!==chosen.length)||chosen.some(id=>typeof id!=='string'||!eligible.has(id));
      draft={key,selected:new Set(invalid?[]:chosen),invalid};this.furnitureDrafts.set(key,draft);
    }
    if([...draft.selected].some(id=>!eligible.has(id)))draft.invalid=true;
    return draft;
  }
  renderFurnitureReview(job,result){
    const rows=furnitureRows(job),heading=document.createElement('h4');heading.textContent='逐件家具';result.append(heading);
    const note=document.createElement('p');
    if(!rows){note.textContent=Object.hasOwn(job.preview,'furnitureReview')?'家具清单无效，不能采用；请重读或重新生成后核对。':'旧任务没有逐件家具明细，沿用原任务，不补造名单；如需逐件选择，请重新生成。';result.append(note);return;}
    const draft=this.furnitureSelectionFor(job),locked=Boolean(this.pendingApply||this.applying||this.recovering||draft.invalid||job.status!=='ready');
    note.textContent='只采用勾选的家具；全部取消会保留原家具。人工原物与隐藏决定保留。添加为新家具不会识别或替换原物，可能与旧物重复，请逐件核对。';result.append(note);
    const previewHolder=document.createElement('div');result.append(previewHolder);
    const updatePreview=()=>{const room=this.app.layout?.rooms?.find(r=>r.id===this.roomId),preview=renderFurniturePlacementPreview({room,rows,selected:draft.selected});previewHolder.replaceChildren(...(preview?[preview]:[]));};updatePreview();
    this.renderFurnitureDiagnostics(job,result);
    if(draft.invalid){const error=document.createElement('p');error.textContent='家具采用记录或清单已变化，请重读并核对；原选择不会自动替换。';result.append(error);}
    for(const row of rows){
      const wrapper=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');
      const action=row.mode==='append-preserved'?'添加为新家具':'采用家具建议';
      input.type='checkbox';input.checked=job.status==='applied'&&!this.pendingApply&&Array.isArray(job.selectedFurnitureIds)?job.selectedFurnitureIds.includes(row.id):draft.selected.has(row.id);input.disabled=locked||Boolean(row.blockedReason);
      input.setAttribute('aria-label',action+'：'+row.label);text.textContent=row.label+' · '+action;
      if(row.blockedReason)text.textContent+=' · 与保留家具重叠，本次不可采用';
      else if(row.conflictsWith?.length)text.textContent+=' · 与 '+rows.filter(other=>row.conflictsWith.includes(other.id)).map(other=>other.label).join('、')+' 占位重叠，不能同时采用';
      if(row.placementStatus==='unconfirmed')text.textContent+=job.status==='applied'?' · 已按选择采用，位置仍可调整':' · 位置待确认，勾选表示已核对';
      if(row.kind==='tvwall')text.textContent+=' · 照片示意，不会移动 HA 电视';
      if(row.needsReviewReason)text.textContent+=' · 人工模型尺寸未知，请核对后再添加';
      const locate=document.createElement('button');locate.type='button';locate.textContent=(job.status==='ready'?'保存所选并定位 ':'调整位置 ')+row.label;locate.disabled=Boolean(this.pendingApply||this.applying||this.recovering)||locked&&job.status!=='applied'||Boolean(row.blockedReason)||job.status==='ready'&&!draft.selected.has(row.id);locate.onclick=()=>this.focusFurniturePlacement(row.id);
      input.onchange=()=>{
        if(row.blockedReason||this.pendingApply||this.applying||this.recovering||job.status!=='ready'||this.furnitureSelectionFor(this.job)!==draft){input.checked=draft.selected.has(row.id);return;}
        if(input.checked)draft.selected.add(row.id);else draft.selected.delete(row.id);
        const error=furnitureChoiceError(rows,draft.selected);HomeUI.error(this.dialog,error);
        this.q('[data-apply]').disabled=Boolean(error||draft.invalid||this.selectionFor(job)?.invalid);locate.disabled=!draft.selected.has(row.id)||Boolean(error);updatePreview();
      };
      wrapper.append(input,text);result.append(wrapper);if(['ready','applied'].includes(job.status))result.append(locate);
    }
  }
  renderFurnitureDiagnostics(job,result){
    const reasons={'invalid-type':'类型无法使用','invalid-name':'名称缺失或无效','invalid-position':'没有有效户型坐标','outside-room':'物品超出房间边界','invalid-size':'尺寸无效','invalid-height':'底部高度或总高度无效','capacity-limit':'物品数量达到上限','overlap-suggestion':'与其它建议重叠','overlap-preserved':'与保留家具重叠','placement-unconfirmed':'位置尚未确认','valid-candidate':'可核对候选'};
    const rows=job.preview?.furnitureDiagnostics,section=document.createElement('section'),heading=document.createElement('h4');heading.textContent='未定位与未采用原因';section.append(heading);
    if(job.preview?.furnitureDiagnosticsVersion!==1||!Array.isArray(rows)||rows.length>40){const p=document.createElement('p');p.textContent='旧任务没有逐件过滤记录，无法确定遗漏物品是未识别还是被校验排除；不会补造原因。';section.append(p);}
    else {
      const pending=rows.filter(row=>row?.status!=='candidate');
      if(!pending.length){const p=document.createElement('p');p.textContent='模型返回的物品均已列入候选；这不证明照片中没有其它物品。';section.append(p);}
      for(const row of pending){const line=document.createElement('p');line.textContent=String(row.label||'未命名物品').slice(0,60)+' · '+(reasons[row.reason]||'信息不足，需手动核对');section.append(line);
        if(['sofa','chair','bed','desk','wardrobe','plant','fridge','washer','dining','tvwall'].includes(row.kind)){const button=document.createElement('button');button.type='button';button.textContent='手动补充 '+String(row.label||'物品').slice(0,60);button.disabled=Boolean(this.pendingApply||this.applying||this.recovering||!this.app.openAddObject);button.onclick=()=>this.addMissingFurniture(row.kind,row.label);section.append(button);}
      }
    }
    const add=document.createElement('button');add.type='button';add.textContent='补充遗漏家具';add.disabled=Boolean(this.pendingApply||this.applying||this.recovering||!this.app.openAddObject);add.onclick=()=>this.addMissingFurniture();section.append(add);result.append(section);
  }
  addMissingFurniture(kind,label){
    if(this.pendingApply||this.applying||this.recovering||!this.app.openAddObject)return;
    const map={dining:'table',tvwall:'tv'},model=map[kind]||kind,room=this.roomId;
    HomeUI.close(this.dialog,{force:true});this.app.openAddObject(room,{...(model?{model}:{}),...(typeof label==='string'?{name:label}: {})});
  }
  async focusFurniturePlacement(candidateId){
    if(this.pendingApply||this.applying||this.recovering||this.app.dirty){HomeUI.error(this.dialog,'请先核对应用结果并保存当前草稿，再调整位置');return;}
    const rows=furnitureRows(this.job),row=rows?.find(v=>v.id===candidateId);if(!row||row.blockedReason)return;
    const roomId=this.roomId,jobId=this.job.id;
    const focus=async()=>{
      if(this.roomId!==roomId||this.job?.id!==jobId||this.job.status!=='applied'){this.app.status('布局或任务已变化，请从空间家具清单选择对象调整。',true);return;}
      const selected=new Set(this.job.selectedFurnitureIds||[]),chosen=rows.filter(v=>selected.has(v.id)),index=chosen.findIndex(v=>v.id===candidateId),room=this.app.layout.rooms.find(v=>v.id===roomId),items=room?.decor?.reconstruction?.items||[],offset=items.length-chosen.length;
      let itemIndex=offset+index;
      if(row.geometry){const matches=items.map((item,i)=>({item,i})).filter(({item})=>item.kind===row.kind&&item.name===row.label&&['x','z','y','width','depth','height','rotation'].every(k=>Number.isFinite(item[k])&&Math.abs(item[k]-row.geometry[k])<=.001));itemIndex=matches.length===1?matches[0].i:-1;}
      else if(this.app.saved?.revision!==this.job.appliedRevision)itemIndex=-1;
      const item=items[itemIndex];
      if(index<0||itemIndex<0||!item||item.kind!==row.kind||item.name!==row.label){this.app.status('家具记录已变化，请从空间家具清单选择对象调整。',true);return;}
      if(await this.app.setEdit(true)===false)return;this.app.scene?.focusRoom?.(roomId);this.app.select({type:'furniture',id:roomId+'::observed_'+itemIndex});this.app.status('正在调整照片家具示意位置；保存后生效，不会移动 HA 设备。');
    };
    if(this.job.status==='ready'){if(!this.furnitureSelectionFor(this.job)?.selected.has(candidateId)){HomeUI.error(this.dialog,'请先核对并勾选这件家具');return;}await this.apply({onSaved:focus});}
    else if(this.job.status==='applied'){HomeUI.close(this.dialog,{force:true});await focus();}
  }
  renderDeviceReview(job,result){
    const rows=deviceRows(job),heading=document.createElement('h4');heading.textContent='逐设备位置';result.append(heading);
    if(!rows){const note=document.createElement('p');note.textContent=Object.hasOwn(job.preview,'deviceReview')?'逐设备清单无效，不能采用；请重读或重新生成后核对。':'旧任务没有逐设备明细，不补造名单；按原任务核对。若需逐项选择，请重新生成。';result.append(note);return;}
    const draft=this.selectionFor(job),locked=Boolean(this.pendingApply||this.applying||this.recovering||draft.invalid||job.status!=='ready');
    const note=document.createElement('p');note.textContent='仅勾选的位置会采用；全部取消不采用设备位置建议。人工位置与隐藏决定保持只读。'+(job.status==='ready'?'“保存所选并定位”先保存布局选择，再进入手动调整，不操作设备。':'');result.append(note);
    if(draft.invalid){const error=document.createElement('p');error.textContent='逐设备采用记录或清单已变化，请重读并核对；原选择不会自动替换。';result.append(error);}
    for(const row of rows){
      const label=typeof row.label==='string'&&row.label.trim()?row.label:'未命名设备';
      const reason=PLACEMENT_REASONS[row.reason]||'位置尚未确认，请核对';
      if(['added','updated'].includes(row.status)){
        const wrapper=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');
        input.type='checkbox';input.checked=job.status==='applied'&&!this.pendingApply&&Array.isArray(job.selectedDeviceIds)?job.selectedDeviceIds.includes(row.entityId):draft.selected.has(row.entityId);input.disabled=locked;
        input.setAttribute('aria-label','采用'+label+'的位置建议');
        text.textContent=label+' · '+(row.status==='added'?'新增位置建议':'更新已有推断位置')+' · '+reason;
        input.onchange=()=>{
          if(this.pendingApply||this.applying||this.recovering||job.status!=='ready'||this.selectionFor(this.job)!==draft){input.checked=draft.selected.has(row.entityId);return;}
          if(input.checked)draft.selected.add(row.entityId);else draft.selected.delete(row.entityId);
        };
        wrapper.append(input,text);result.append(wrapper);
      }else{
        const line=document.createElement('p');line.textContent=label+' · '+({manual:'人工位置保留',hidden:'保持隐藏',unresolved:'未定位'})[row.status]+' · '+reason;result.append(line);
        if(row.status==='unresolved'){
          const button=document.createElement('button');button.type='button';button.textContent=(job.status==='ready'?'保存所选并定位 ':'手动定位 ')+label;button.disabled=Boolean(this.pendingApply||this.applying||this.recovering||typeof this.app.focusDeviceForPlacement!=='function');button.onclick=()=>this.focusPlacement(row.entityId);result.append(button);
        }
      }
    }
  }
  async focusPlacement(entityId){
    if(this.pendingApply||this.applying||this.recovering){HomeUI.error(this.dialog,'请先核对原任务的应用结果，再手动定位');return;}
    if(this.app.dirty){HomeUI.error(this.dialog,'当前布局有草稿，请先保存或撤销后再手动定位');return;}
    const row=deviceRows(this.job)?.find(item=>item.entityId===entityId&&item.status==='unresolved');
    if(!row){HomeUI.error(this.dialog,'该设备不在当前待定位清单，请重新读取');return;}
    const room=this.roomId,jobId=this.job.id;
    const navigate=async()=>{
      if(this.roomId!==room||this.job?.id!==jobId){this.app.status('原空间布置已保存，但当前任务已切换。请重新打开原空间手动定位。',true);return;}
      try{if(await this.app.focusDeviceForPlacement(entityId,room)!==true)throw Error('未能进入手动定位');}
      catch(error){this.app.status(error.message+'；可重新打开空间照片核对，原选择已保留。',true);}
    };
    if(this.job.status==='ready'){await this.apply({onSaved:navigate});}
    else if(['applied','undone'].includes(this.job.status)){HomeUI.close(this.dialog,{force:true});await navigate();}
    else HomeUI.error(this.dialog,'请先读取可用的布置结果，再手动定位');
  }

  async upload(){
    const files=Array.from(this.q('[data-files]').files);if(!files.length)return;
    await this.run(async()=>{if(files.some(f=>f.size>8*1024*1024))throw Error('每张照片不超过 8MB');if(files.length+(this.photos?.length||0)>12)throw Error('同一空间最多 12 张照片');
      HomeUI.busy(this.dialog,true);try{for(const [i,file] of files.entries()){this.q('[data-progress]').textContent='正在保存照片 '+(i+1)+' / '+files.length;await this.app.api(this.path('/photos'),{method:'POST',headers:{'Content-Type':file.type},body:file});}}finally{HomeUI.busy(this.dialog,false);this.q('[data-files]').value='';await this.refresh();window.dispatchEvent(new CustomEvent('home3d-room-photos-changed',{detail:{roomId:this.roomId}}));}
    });
  }
  async generate(){
    if(this.app.layout?.plan&&!this.app.layout?.plan.calibration){HomeUI.error(this.dialog,'请先校准户型尺寸并保存，再生成布置建议');return;}
    if(this.generating)return;
    this.generating=true;
    await this.run(async()=>{
      if(this.pendingApply)throw Error('请先核对原任务应用结果，再重新生成');
      if(this.app.dirty)throw Error('请先保存当前布局');
      await this.refresh();const room=this.roomId,token=this.contextToken,revision=this.app.saved.revision;
      if(!token)throw Error('请重新读取当前空间的照片与户型资料');
      if(!await this.app.getVisualConsent({purpose:'根据参考照片生成空间',roomName:this.app.layout.rooms.find(r=>r.id===room)?.name,photoCount:this.sendPhotoCount||this.photos.length,includesFloorPlan:this.includesPlan!==false,modelLabel:this.model,confirmedPhotoLinkCount:this.confirmedPhotoLinkCount}))return;
      if(room!==this.roomId||token!==this.contextToken||revision!==this.app.saved.revision)throw Error('照片或布局资料已变化，请重新读取并确认');
      const key=room+':'+token+':'+revision;
      this.request=this.request?.key===key?this.request:{key,requestId:crypto.randomUUID()};
      const epoch=this.token;const result=await this.app.api(this.path('/generation'),{method:'POST',body:JSON.stringify({revision,requestId:this.request.requestId,consent:true,contextToken:token})});
      if(result.job?.contextToken)this.ownedJob={roomId:room,id:result.job.id,contextToken:result.job.contextToken};
      if(room!==this.roomId||epoch!==this.token||this.dialog.open===false){this.cancelOwnedGeneration();return;}
      this.job=result.job;this.render();await this.refresh();
    });
    this.generating=false;this.render();
  }
  cancelOwnedGeneration(){
    const job=this.ownedJob;if(!job?.contextToken)return;this.ownedJob=null;
    this.app.api('/api/home3d/rooms/'+encodeURIComponent(job.roomId)+'/generation/cancel',{method:'POST',body:JSON.stringify({contextToken:job.contextToken})}).catch(()=>{if(this.roomId===job.roomId)HomeUI.error(this.dialog,'旧生成任务取消结果尚未确认，请重新读取任务状态。');});
  }
  async cancelGeneration(){
    const room=this.roomId,token=this.job?.contextToken;if(!token)throw Error('请先重新读取生成任务，再取消');
    await this.app.api('/api/home3d/rooms/'+encodeURIComponent(room)+'/generation/cancel',{method:'POST',body:JSON.stringify({contextToken:token})});
    if(this.ownedJob?.contextToken===token)this.ownedJob=null;if(room===this.roomId)await this.refresh();
  }
  async discardAndGenerate(){
    let discarded=false;
    await this.run(async()=>{
      const pending=this.pendingApply;
      if(pending&&(!pending.reread||pending.conflict||this.job?.canDiscardUncommitted!==true))throw Error('请先重读并核对原任务的应用结果');
      if(this.app.dirty)throw Error('当前布局有未保存修改，请先返回空间保存或撤销，再核对旧任务');
      const room=this.roomId,job=this.job,epoch=this.token;
      if(pending&&(pending.roomId!==room||pending.jobId!==job?.id))throw Error('原任务已变化，请返回原空间核对');
      if(!job?.id)throw Error('请先重新读取旧任务');
      HomeUI.busy(this.dialog,true);
      try{
        const result=await this.app.api(this.path('/generation/cancel'),{method:'POST',body:JSON.stringify({discardUncommitted:true,jobId:job.id,...(job.contextToken?{contextToken:job.contextToken}:{})})});
        if(room!==this.roomId||epoch!==this.token||this.job?.id!==job.id||this.pendingApply!==pending||result.job?.id!==job.id||result.job?.discardedUncommitted!==true||result.job.status!=='cancelled')throw Error('旧任务放弃结果尚未确认，请重新读取并核对');
        this.job=result.job;if(pending)this.pendingApply=null;this.request=null;discarded=true;this.render();
      }finally{HomeUI.busy(this.dialog,false);}
    });
    if(discarded)await this.generate();
  }
  accept(layout,message){this.app.layout=globalThis.HomeLayout.validate(layout);this.app.saved=structuredClone(this.app.layout);this.app.undo=[];this.app.redo=[];this.app.selected={type:'room',id:this.roomId};this.app.setEdit(false);this.app.render();this.app.scene?.focusRoom?.(this.roomId);this.app.status(message);this.app.experience?.refresh(true);}
  async apply({onSaved}={}){
    if(this.pendingApply){HomeUI.error(this.dialog,'请先重读应用结果，不能修改选择或重复提交');return;}
    await this.run(async()=>{
      if(this.app.dirty)throw Error('当前布局已修改，请先保存并重新生成，避免覆盖');
      if(!hasReview(this.job?.preview?.review)&&this.job?.recoveryCommitted!==true)throw Error('旧任务缺少分类核对信息，请重新生成后应用');
      const draft=this.selectionFor(this.job);
      if(draft?.invalid)throw Error('逐设备采用记录无效，请重新读取并核对');
      const furniture=this.furnitureSelectionFor(this.job);
      if(furniture?.invalid)throw Error('家具采用记录无效，请重新读取并核对');
      const furnitureError=furniture&&furnitureChoiceError(furnitureRows(this.job),furniture.selected);if(furnitureError)throw Error(furnitureError);
      const body={jobId:this.job.id,...(draft?{deviceIds:[...draft.selected].sort()}:{} ),...(furniture?{furnitureIds:[...furniture.selected].sort()}:{} )};
      await this.submitApplication({roomId:this.roomId,jobId:this.job.id,job:this.job,body,onSaved});
    });
  }
  async submitApplication(pending){
    this.pendingApply=pending;pending.reread=false;this.applying=true;HomeUI.busy(this.dialog,true);
    try{
      const result=await this.app.api('/api/home3d/rooms/'+encodeURIComponent(pending.roomId)+'/generation/apply',{method:'POST',body:JSON.stringify(pending.body)});
      if(result.job?.id!==pending.jobId)throw Error('应用返回的任务已变化，请重读原任务结果');
      for(const [field,echo] of [['deviceIds','selectedDeviceIds'],['furnitureIds','selectedFurnitureIds']])if(Object.hasOwn(pending.body,field)&&!validEcho(result.job?.[echo],pending.body[field]))throw Error('采用回执缺失、无效或与原选择不同，请重读应用结果');
      this.accept(result.layout,'布置建议已保存；家具与设备位置按本次核对选项采用，人工位置、隐藏决定与设备权限保持原有规则。');this.job=result.job;this.pendingApply=null;
    }catch(error){pending.uncertain=!error.status;throw error;}
    finally{this.applying=false;HomeUI.busy(this.dialog,false);this.render();}
    HomeUI.close(this.dialog,{force:true});
    if(pending.onSaved)await pending.onSaved();
  }
  async retryApply(){
    const pending=this.pendingApply;
    if(this.app.dirty){HomeUI.error(this.dialog,'当前布局有草稿，请先保存或撤销后再核对原应用');return;}
    if(!pending?.reread||pending.conflict){HomeUI.error(this.dialog,'请先重读并核对原任务');return;}
    await this.run(()=>this.submitApplication(pending));
  }
  async recoverApply(){
    await this.run(async()=>{
      const pending=this.pendingApply;if(!pending)return;
      if(this.app.dirty)throw Error('当前布局有草稿，请先保存或撤销，再读取应用结果');
      const room=this.roomId,jobId=this.job?.id,token=this.token,savedRevision=this.app.saved?.revision;
      const assertCurrent=()=>{
        if(this.pendingApply!==pending||room!==pending.roomId||jobId!==pending.jobId||this.roomId!==room||this.job?.id!==jobId||this.token!==token||this.app.dirty||this.app.saved?.revision!==savedRevision){
          if(this.pendingApply===pending)pending.reread=false;
          throw Error('当前空间、任务或布局草稿已变化，迟到结果未应用；请返回原任务重新核对，原选择已保留');
        }
      };
      assertCurrent();
      let continuePlacement=null;
      this.recovering=true;HomeUI.busy(this.dialog,true);
      try{
        const state=await this.app.api('/api/home3d/rooms/'+encodeURIComponent(pending.roomId)+'/generation');
        assertCurrent();
        const job=state.job;
        if(!job||job.id!==pending.jobId)throw Error('原任务已变化，无法确认本次结果；原选择已保留，不会覆盖新任务');
        for(const [field,echo] of [['deviceIds','selectedDeviceIds'],['furnitureIds','selectedFurnitureIds']]){
          if(Object.hasOwn(pending.body,field)&&(['applied','undone'].includes(job.status)||Object.hasOwn(job,echo))&&!validEcho(job[echo],pending.body[field])){
            pending.conflict=true;pending.reread=false;
            throw Error('原任务的采用回执缺失、无效或为其他采用选项，无法确认本次结果。原选择已保留，请重读核对。');
          }
        }
        this.job=job;pending.reread=true;pending.conflict=false;
        if(['applied','undone'].includes(job.status)){
          const layout=await this.app.api('/api/home3d/layout');
          assertCurrent();
          this.accept(layout,pending.conflict?'此任务已按其他选项保存，已读取当前布局；本次选择未覆盖。':job.status==='undone'?'此任务已撤销，已读取当前布局。':'当前任务已有应用记录，已读取当前布局，无需重复提交。');
          if(job.status==='applied'&&!pending.conflict&&[['deviceIds','selectedDeviceIds'],['furnitureIds','selectedFurnitureIds']].every(([field,echo])=>!Object.hasOwn(pending.body,field)||validEcho(job[echo],pending.body[field])))continuePlacement=pending.onSaved;
          this.pendingApply=null;
        }else if(job.status==='ready'&&!pending.uncertain&&!job.recoveryPending&&!Array.isArray(job.selectedDeviceIds)&&!Array.isArray(job.selectedFurnitureIds)){
          this.pendingApply=null;HomeUI.error(this.dialog,'本次请求未完成应用，选择已保留；请核对错误或重新生成后再提交。');
        }else if(pending.conflict){HomeUI.error(this.dialog,'原任务已固定为其他采用选项，不能用本次选择覆盖；请核对当前布局。');}
        else{HomeUI.error(this.dialog,job.canDiscardUncommitted===true?'已核对当前布局未保存这次建议。原选择仍锁定；可重试原应用，或明确放弃尚未保存的建议再重新生成。':'尚无完整应用结果，选择继续锁定；可以显式重试原应用，不会更换采用项。');}
      }finally{this.recovering=false;HomeUI.busy(this.dialog,false);this.render();}
      if(continuePlacement){HomeUI.close(this.dialog,{force:true});await continuePlacement();}
    });
  }
  async undo(){await this.run(async()=>{if(this.pendingApply)throw Error('请先核对原任务的应用结果');if(this.app.dirty)throw Error('请先保存或撤销当前布局修改，再撤销生成');const result=await this.app.api(this.path('/generation/undo'),{method:'POST',body:JSON.stringify({jobId:this.job.id})});this.accept(result.layout,'已撤销照片生成，恢复此前布局。');this.job=result.job;this.render();});}
}
