const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copy = value => structuredClone(value);
export function layoutSummary(layout) {
  const rooms=layout?.rooms||[];
  return {rooms:rooms.length,devices:(layout?.devices||[]).length,furniture:rooms.reduce((sum,room)=>sum+(room.decor?.items||[]).length,0)};
}
export function schemeName(date=new Date()) {
  return '布局 '+new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}
export function schemeComparison(current,selected) {
  const before=layoutSummary(current),after=layoutSummary(selected);
  return ['rooms','devices','furniture'].map((key,i)=>({key,label:['空间','设备','家具'][i],before:before[key],after:after[key],delta:after[key]-before[key]}));
}
// The comparison renderer owns a separate scene. It never installs device
// control callbacks or swaps the application's editable layout for a preview.
export class LayoutSchemes {
  constructor({app,createScene}) {this.app=app;this.createScene=createScene;this.serial=0;this.session=0;}
  mount() {
    if(this.dialog)return;
    const dialog=document.createElement('dialog');dialog.className='hs-dialog h3-scheme-dialog';
    dialog.setAttribute('aria-labelledby','h3SchemeTitle');dialog.dataset.guardChanges='false';
    dialog.innerHTML=`<header class="hs-dialog-header"><h2 id="h3SchemeTitle">布局与备份</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭布局方案">×</button></header><div class="hs-dialog-body" data-dialog-body><section data-scheme-library><div class="h3-scheme-heading"><p data-scheme-caption>已保存方案保存在本机。</p><div class="h3-row-actions"><button type="button" class="secondary" data-scheme-export>导出当前布局备份</button><button type="button" class="secondary" data-scheme-import>导入布局备份</button><button type="button" class="secondary" data-scheme-save-as>另存为新方案</button></div></div><div class="h3-scheme-workspace"><div class="h3-scheme-list" data-scheme-list role="group" aria-label="已保存布局方案"></div><section class="h3-scheme-comparison"><div class="h3-scheme-tabs" role="group" aria-label="对比布局"><button type="button" data-preview-current aria-pressed="false">当前方案</button><button type="button" data-preview-selected aria-pressed="true">所选方案</button></div><div class="h3-scheme-preview" data-scheme-preview aria-label="布局预览，只读"></div><p data-preview-caption role="status"></p><div class="h3-scheme-metrics" data-scheme-metrics></div><p class="h3-dialog-note">预览可拖动、缩放；不会修改布局或操作设备。</p></section></div><div class="h3-scheme-dirty" data-scheme-dirty hidden><p>当前草稿尚未保存。切换前可另存，或明确放弃草稿。</p><button type="button" data-draft-save>另存草稿并切换</button><button type="button" class="secondary" data-draft-discard>放弃草稿并切换</button></div><div class="h3-scheme-dirty" data-scheme-delete-confirm hidden><p data-scheme-delete-copy></p><button type="button" class="secondary" data-scheme-delete-cancel>保留方案</button><button type="button" class="hs-danger" data-scheme-delete-accept>确认删除方案</button></div></section><form data-scheme-form hidden><label>方案名称<input name="name" maxlength="60" required autocomplete="off"></label><p data-scheme-save-note>将当前布局另存为新方案，原方案保留。</p></form><p data-dialog-error role="alert" tabindex="-1" hidden></p></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-scheme-back hidden>返回方案列表</button><button type="button" class="secondary" data-dialog-close>取消</button><button type="button" data-scheme-retry hidden>重新载入列表</button><button type="button" class="secondary" data-scheme-rename hidden>重命名</button><button type="button" class="secondary" data-scheme-delete hidden>删除方案</button><button type="button" data-scheme-activate disabled>使用所选方案</button><button type="submit" data-scheme-create hidden>保存为新方案</button></footer>`;
    this.app.root.append(dialog);this.dialog=dialog;this.form=dialog.querySelector('[data-scheme-form]');
    this.el('export').onclick=()=>{HomeUI.close(this.dialog,{force:true});this.app.exportLayout();};
    this.el('import').onclick=()=>{HomeUI.close(this.dialog,{force:true});this.app.importJSON();};
    this.el('create').onclick=()=>this.form.requestSubmit();
    this.form.onsubmit=event=>{event.preventDefault();this.create();};
    this.el('save-as').onclick=()=>this.naming();this.el('rename').onclick=()=>this.naming({rename:true});this.el('back').onclick=()=>this.library();
    this.el('activate').onclick=()=>this.requestActivate();
    this.el('retry').onclick=()=>this.load();
    this.el('delete').onclick=()=>{this.el('delete-copy').textContent='删除“'+this.targetName+'”？该方案将无法从列表恢复，当前使用的方案不受影响。';this.el('delete-confirm').hidden=false;};
    this.el('delete-cancel').onclick=()=>{this.el('delete-confirm').hidden=true;};
    this.el('delete-accept').onclick=()=>this.remove();
    dialog.querySelector('[data-preview-current]').onclick=()=>this.preview('current');
    dialog.querySelector('[data-preview-selected]').onclick=()=>this.preview('selected');
    dialog.querySelector('[data-draft-save]').onclick=()=>{this.switchAfterSave=this.selectedId;this.naming();};
    dialog.querySelector('[data-draft-discard]').onclick=()=>this.activate(this.selectedId);
    dialog.addEventListener('close',()=>{
      this.serial++;this.session++;this.abort?.abort();this.disposePreview();
      this.resolve?.(false);this.resolve=null;this.switchAfterSave=null;
      if(this.app.active&&!document.hidden)this.app.scene?.setActive(true);
    });
  }
  el(key){return this.dialog.querySelector('[data-scheme-'+key+']');}
  allowed() {
    if(this.app.busy||this.app.drawing||this.app.outlineEditor?.active){this.app.status('请先完成当前编辑或等待保存结束。',true);return false;}
    return this.app.active!==false&&!this.app.previewInfo;
  }
  async open(trigger) {
    if(!this.allowed())return false;this.mount();this.session++;this.snapshot=copy(this.app.layout);this.sourceSaved=copy(this.app.saved);
    this.trigger=trigger;this.switchAfterSave=null;this.library();
    HomeUI.open(this.dialog,trigger);this.app.scene?.setActive(false);
    await this.load();return true;
  }
  saveAs(trigger) {
    if(!this.allowed())return Promise.resolve(false);this.mount();this.session++;
    this.snapshot=copy(this.app.layout);this.sourceSaved=copy(this.app.saved);this.trigger=trigger;this.switchAfterSave=null;
    this.naming();HomeUI.open(this.dialog,trigger);this.app.scene?.setActive(false);
    return new Promise(resolve=>{this.resolve?.(false);this.resolve=resolve;});
  }
  naming({rename=false}={}) {
    this.renameId=rename?this.selectedId:null;
    this.mode='name';this.el('library').hidden=true;this.form.hidden=false;
    this.el('activate').hidden=true;this.el('create').hidden=false;this.el('back').hidden=!this.entries;
    this.el('retry').hidden=true;this.el('delete').hidden=true;this.el('rename').hidden=true;this.dialog.dataset.guardChanges='true';
    this.form.elements.name.value=rename?this.targetName:schemeName();this.el('create').textContent=rename?'保存名称':'保存为新方案';this.el('save-note').textContent=rename?'只修改方案名称，不改变任何布局或设备。':this.switchAfterSave?'先保留当前草稿为新方案，再切换到所选方案。':'将当前布局另存为新方案，原方案保留。';
    HomeUI.error(this.dialog,'');if(this.dialog.open)HomeUI.clean(this.dialog);this.form.elements.name.focus();
    this.previewScene?.setActive(false);
  }
  library() {
    this.mode='library';this.el('library').hidden=false;this.form.hidden=true;
    this.el('activate').hidden=false;this.el('create').hidden=true;this.el('back').hidden=true;this.el('delete').hidden=!this.target||this.selectedId===this.activeId;this.el('rename').hidden=!this.target;
    this.dialog.dataset.guardChanges='false';HomeUI.error(this.dialog,'');
    this.previewScene?.setActive(true);
  }
  async load() {
    const serial=++this.serial;this.abort?.abort();this.abort=new AbortController();
    this.el('retry').hidden=true;this.el('activate').disabled=true;this.el('caption').textContent='正在读取已保存方案…';
    try {
      const result=await this.app.api('/api/home3d/schemes',{signal:this.abort.signal});
      if(serial!==this.serial||!this.dialog.open||this.app.active===false)return;
      if(!Array.isArray(result.schemes))throw Error('方案列表无效，请重试。');
      this.entries=result.schemes;this.activeId=result.activeId;
      this.snapshot=copy(this.app.layout);this.sourceSaved=copy(this.app.saved);
      this.el('caption').textContent=this.entries.length+' 个方案 · 当前布局始终保留';
      this.el('list').innerHTML=this.entries.map(row=>`<button type="button" class="h3-scheme-item" data-scheme-id="${esc(row.id)}" aria-pressed="false"><span>${esc(row.name)}</span>${row.id===this.activeId?'<small>正在使用</small>':''}<small>${Number(row.rooms)||0} 个空间 · ${Number(row.devices)||0} 个设备</small></button>`).join('');
      this.el('list').querySelectorAll('[data-scheme-id]').forEach(button=>button.onclick=()=>this.select(button.dataset.schemeId));
      if(this.entries.length)await this.select(this.entries.some(row=>row.id===this.selectedId)?this.selectedId:this.activeId||this.entries[0].id);
      else this.el('caption').textContent='还没有已保存方案，可先另存当前布局。';
    } catch(error) {
      if(serial!==this.serial||error.name==='AbortError')return;
      HomeUI.error(this.dialog,error.message);this.el('caption').textContent='读取失败，当前布局保持不变。';this.el('retry').hidden=false;
    }
  }
  async select(id) {
    const serial=++this.serial;this.abort?.abort();this.abort=new AbortController();
    this.selectedId=id;this.target=null;this.disposePreview();this.el('preview').replaceChildren();this.el('metrics').replaceChildren();this.el('activate').disabled=true;this.el('dirty').hidden=true;this.el('delete').hidden=true;this.el('rename').hidden=true;this.el('delete-confirm').hidden=true;
    HomeUI.error(this.dialog,'');this.dialog.querySelector('[data-preview-caption]').textContent='正在载入方案预览…';
    this.el('list').querySelectorAll('[data-scheme-id]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.schemeId===id)));
    try {
      const result=await this.app.api('/api/home3d/schemes/'+encodeURIComponent(id),{signal:this.abort.signal});
      if(serial!==this.serial||!this.dialog.open||this.app.active===false)return;
      this.target=globalThis.HomeLayout.validate(result.layout);this.targetName=result.scheme?.name||this.entries.find(row=>row.id===id)?.name||'所选方案';
      this.el('activate').disabled=id===this.activeId;this.el('delete').hidden=id===this.activeId;this.el('rename').hidden=false;
      this.el('activate').textContent=id===this.activeId?'正在使用':'使用所选方案';
      this.preview('selected');
    } catch(error) {if(serial===this.serial&&error.name!=='AbortError')HomeUI.error(this.dialog,error.message);}
  }
  disposePreview(){
    this.previewVersion=(this.previewVersion||0)+1;
    // Reuse the renderer's image-generation fence before disposing its meshes.
    if(this.previewScene){
      const scene=this.previewScene;this.previewScene=null;scene.plan=null;scene.imageId=null;
      try{scene.dispose();}finally{scene.renderer?.forceContextLoss?.();}
    }
  }
  preview(which) {
    if(!this.dialog.open||!this.target)return;
    const selected=which!=='current',layout=selected?this.target:this.snapshot;
    this.dialog.querySelector('[data-preview-current]').textContent=JSON.stringify(this.snapshot)!==JSON.stringify(this.sourceSaved)?'当前草稿':'当前方案';
    this.dialog.querySelector('[data-preview-current]').setAttribute('aria-pressed',String(!selected));
    this.dialog.querySelector('[data-preview-selected]').setAttribute('aria-pressed',String(selected));
    try {
      this.disposePreview();this.el('preview').replaceChildren();
      const generation=this.previewVersion;
      this.previewScene=this.createScene(this.el('preview'),{previewDialog:this.dialog,select(){},control(){},point(){},finishDrawing(){},drag(){},hover(){},frame(){},error:message=>{if(generation===this.previewVersion&&this.dialog.open)HomeUI.error(this.dialog,message);}});
      (this.previewScene.renderer?.domElement||this.previewScene.canvas)?.setAttribute('aria-label','布局方案只读预览；拖动平移，滚轮或双指缩放，不操作设备。');
      this.previewScene.setLayout(copy(layout),copy(this.app.catalog),{fit:true});
      this.previewScene.setActive(this.mode==='library');
      this.dialog.querySelector('[data-preview-caption]').textContent=selected?'预览：'+this.targetName:'对照：当前'+(this.app.dirty?'草稿':'方案');
      this.el('metrics').innerHTML=schemeComparison(this.snapshot,this.target).map(row=>`<span>${row.label}<strong>${row.before} → ${row.after}</strong></span>`).join('');
    } catch(error) {this.disposePreview();HomeUI.error(this.dialog,'预览暂不可用：'+error.message);}
  }
  requestActivate() {
    if(!this.target||this.selectedId===this.activeId)return;
    if(this.app.dirty){this.el('dirty').hidden=false;this.el('dirty').scrollIntoView({block:'nearest'});return;}
    this.activate(this.selectedId);
  }
  async create() {
    if(this.app.busy||!this.form.reportValidity())return;
    if(this.app.active===false){HomeUI.error(this.dialog,'页面已切换，请回到家庭空间后重试。');return;}
    if(this.renameId)return this.rename();
    if(this.app.pendingProperties&&!this.app.applyProperties({deferRender:true})){HomeUI.error(this.dialog,'请先修正未完成的属性输入。');return;}
    const submitted=copy(this.app.layout),revision=this.app.saved.revision,name=this.form.elements.name.value.trim(),baseline=this.editStamp(),session=this.session;
    if(!name){HomeUI.error(this.dialog,'请填写方案名称。');return;}
    this.working(true);HomeUI.error(this.dialog,'');
    try {
      const result=await this.app.api('/api/home3d/schemes',{method:'POST',body:JSON.stringify({name,layout:submitted,revision,activate:true})});
      const accepted=this.accept(result,submitted,'已另存为“'+name+'”，原方案保留。',baseline,session);
      if(session!==this.session||this.app.active===false){this.working(false);return;}
      HomeUI.clean(this.dialog);this.working(false);
      if(this.switchAfterSave){
        const id=this.switchAfterSave;this.switchAfterSave=null;this.library();
        if(accepted.preserved||this.app.dirty){HomeUI.error(this.dialog,'本次草稿已另存；保存期间的新修改仍在草稿中，尚未切换。');return;}
        await this.activate(id,{draftRetained:true});return;
      }
      this.resolve?.(true);this.resolve=null;HomeUI.close(this.dialog,{force:true});
    } catch(error) {this.working(false);if(session===this.session&&this.app.active!==false)HomeUI.error(this.dialog,this.error(error));}
  }
  editStamp() {
    const app=this.app,fields=app.el?.('properties')?.querySelectorAll?.('input,select,textarea')||[];
    return {layout:JSON.stringify(app.layout),revision:app.saved.revision,undo:app.undo,redo:app.redo,undoLength:app.undo?.length,redoLength:app.redo?.length,pending:Boolean(app.pendingProperties),fields:JSON.stringify([...fields].map(input=>[input.name,input.dataset?.prop,input.value,input.checked]))};
  }
  sameEdit(stamp) {
    if(!stamp)return true;const now=this.editStamp();
    return Object.keys(stamp).every(key=>now[key]===stamp[key]);
  }
  accept(result,submitted,message,baseline,session=this.session) {
    const app=this.app,layout=globalThis.HomeLayout.validate(result.layout);
    const visible=app.active!==false&&session===this.session;
    if(layout.revision<app.saved.revision){if(visible)app.status('返回的方案版本已过期，当前草稿保持不变。',true);return {preserved:true};}
    const unchanged=visible&&this.sameEdit(baseline)&&JSON.stringify(app.layout)===JSON.stringify(submitted)&&!app.pendingProperties;
    app.saved=copy(layout);app.layout=unchanged?copy(layout):{...app.layout,revision:layout.revision};
    app.newSchemeDraft=!unchanged;this.activeId=result.activeId;
    if(unchanged){app.undo=[];app.redo=[];app.selected=null;app.pendingProperties=false;}
    if(visible){
      try{this.renderReceipt();app.semanticReview?.refresh?.();}
      catch{app.status('方案已保存，预览更新失败；草稿仍保留，可重新载入查看。',true);return {preserved:!unchanged};}
      app.status(unchanged?message:message+' 保存期间的新修改仍在草稿中。');
    }else this.lateReceipt=message+' 当前草稿仍保留，保存时将另存为方案。';
    return {preserved:!unchanged};
  }
  async activate(id,{draftRetained=false}={}) {
    if(this.app.busy||!id)return;
    if(this.app.active===false){HomeUI.error(this.dialog,'页面已切换，未切换方案。');return;}
    const submitted=copy(this.app.layout),baseline=this.editStamp(),session=this.session;this.working(true);HomeUI.error(this.dialog,'');
    try {
      const result=await this.app.api('/api/home3d/schemes/'+encodeURIComponent(id)+'/activate',{method:'POST',body:JSON.stringify({revision:this.app.saved.revision})});
      // Explicit discard also covers uncommitted property input.
      if(this.app.active!==false&&session===this.session&&this.sameEdit(baseline))this.app.pendingProperties=false;
      // Explicitly discarded original form input is not a later edit.
      const acceptedBaseline={...baseline,pending:baseline.pending?false:baseline.pending};
      this.accept(result,submitted,'已切换布局方案；其他方案仍保留，可随时切回。',acceptedBaseline,session);
      this.working(false);if(session===this.session&&this.app.active!==false)HomeUI.close(this.dialog,{force:true});
    } catch(error) {this.working(false);if(session===this.session&&this.app.active!==false)HomeUI.error(this.dialog,(draftRetained?'草稿已另存，切换未完成；当前仍使用刚保存的方案。':'')+this.error(error));}
  }
  async rename() {
    const name=this.form.elements.name.value.trim();if(!name){HomeUI.error(this.dialog,'请填写方案名称。');return;}
    const session=this.session;
    this.working(true);HomeUI.error(this.dialog,'');
    try {
      const result=await this.app.api('/api/home3d/schemes/'+encodeURIComponent(this.renameId),{method:'PATCH',body:JSON.stringify({name,revision:this.app.saved.revision})});
      this.syncRevision(result);this.working(false);
      if(session!==this.session||this.app.active===false){this.lateReceipt='方案名称已更新，当前草稿仍保留。';return;}
      HomeUI.clean(this.dialog);this.library();await this.load();
      this.app.status('方案名称已更新。');
    } catch(error){this.working(false);if(session===this.session&&this.app.active!==false)HomeUI.error(this.dialog,this.error(error));}
  }
  syncRevision(result) {
    const revision=result.layout?.revision;
    if(!Number.isSafeInteger(revision))throw Error('结果尚未确认，请重新读取方案列表。');
    if(revision>=this.app.saved.revision){this.app.saved={...this.app.saved,revision};this.app.layout={...this.app.layout,revision};}
  }
  async remove() {
    if(this.app.busy||!this.target||this.selectedId===this.activeId)return;
    if(this.app.active===false){HomeUI.error(this.dialog,'页面已切换，未删除方案。');return;}
    const session=this.session;
    this.working(true);HomeUI.error(this.dialog,'');
    try {
      const result=await this.app.api('/api/home3d/schemes/'+encodeURIComponent(this.selectedId),{method:'DELETE',body:JSON.stringify({revision:this.app.saved.revision})});
      this.syncRevision(result);
      this.working(false);
      if(session!==this.session||this.app.active===false){this.lateReceipt='未使用的方案已删除，当前草稿仍保留。';return;}
      this.selectedId=result.activeId;this.el('delete-confirm').hidden=true;await this.load();
      this.app.status('已删除未使用的布局方案，当前布局保持不变。');
    } catch(error){this.working(false);if(session===this.session&&this.app.active!==false)HomeUI.error(this.dialog,this.error(error));}
  }
  error(error){return error.message+(error.status===409?'；当前草稿已保留，请先关闭此窗口并导出草稿，再重新载入布局。':'');}
  working(value){this.app.busy=value;HomeUI.busy(this.dialog,value);this.app.renderButtons();}
  renderReceipt(){
    const app=this.app;
    if(app.pendingProperties){app.renderScene?.();app.renderSpaces?.();app.renderLabels?.();app.renderButtons?.();}
    else{app.experience?.reconcileLayout({force:true});app.render(true);}
  }
  resume(){if(this.lateReceipt){this.renderReceipt();this.app.status(this.lateReceipt);this.lateReceipt=null;}}
  suspend(){if(this.dialog?.open){HomeUI.busy(this.dialog,false);HomeUI.close(this.dialog,{force:true});}this.serial++;this.session++;this.abort?.abort();this.disposePreview();}
}
