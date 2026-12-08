// File review is local-only. Applying is delegated to the existing layout draft flow.
export function createImportReview({parseFile,apply,onChange=()=>{}}) {
  let generation=0,phase='idle',payload=null,error='',fileName='';
  const state=()=>({phase,payload,error,fileName});
  const publish=()=>onChange(state());
  const reset=()=>{generation++;phase='idle';payload=null;error='';fileName='';publish();};
  const select=async file=>{
    if(phase==='applying')return false;
    const current=++generation;phase='reading';payload=null;error='';fileName=String(file?.name||'布局文件');publish();
    try {
      const parsed=await parseFile(file);
      if(current!==generation)return false;
      payload=parsed;phase='ready';publish();return true;
    }catch(failure){if(current!==generation)return false;phase='error';error=failure?.message||'读取失败，请重新选择布局文件。';publish();return false;}
  };
  const confirm=async()=>{
    if(phase!=='ready'||!payload)return false;
    const current=generation,submitted=payload;phase='applying';error='';publish();
    try {
      const result=await apply(submitted,{isCurrent:()=>current===generation});
      if(current!==generation)return false;
      if(result===false)throw Error('未应用导入内容，当前布局保持不变。');
      phase='complete';publish();return true;
    }catch(failure){if(current!==generation)return false;phase='ready';error=failure?.message||'导入未完成，请重试。';publish();return false;}
  };
  return {select,confirm,reset,getState:state};
}
const controllers=new WeakMap();
export function openLayoutImport({app,parseFile,apply,trigger}) {
  let controller=controllers.get(app);
  if(!controller){controller=new LayoutImportDialog({app,parseFile,apply});controllers.set(app,controller);}
  controller.parseFile=parseFile;controller.apply=apply;controller.open(trigger);return controller;
}
export class LayoutImportDialog {
  constructor({app,parseFile,apply}){
    this.app=app;this.parseFile=parseFile;this.apply=apply;
    this.review=createImportReview({parseFile:file=>this.parseFile(file),apply:(payload,context)=>this.apply(payload,context),onChange:state=>this.paint(state)});
  }
  mount(){
    if(this.dialog)return;
    const doc=this.app.root.ownerDocument||document,dialog=doc.createElement('dialog');
    dialog.className='hs-dialog hs-dialog-compact';dialog.dataset.guardChanges='false';
    dialog.setAttribute('aria-labelledby','h3LayoutImportTitle');
    dialog.innerHTML='<header class="hs-dialog-header"><h2 id="h3LayoutImportTitle">导入布局备份</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭布局导入">×</button></header><div class="hs-dialog-body" data-dialog-body><p>恢复已经编辑好的户型、家具、材质与设备位置，无需重新描绘。</p><label>布局备份文件<input data-layout-import-file type="file" accept="application/json,.json"><small>选择 HomeSense 导出的 JSON 文件，最大 12 MB。文件在本机检查，不发送到云端。</small></label><p data-layout-import-status role="status" aria-live="polite">选择文件后先查看内容，再确认导入。</p><section data-layout-import-summary hidden aria-label="待导入布局摘要"><h3>文件内容</h3><p data-layout-import-counts></p><ul data-layout-import-warnings></ul></section><p>导入后建立可撤销的新布局草稿，核对后另存为新方案，原已保存方案保留。设备关联按同一家庭备份保留，不修改 HA 配置或操作设备；迁移到其他家庭后需要核对关联。</p><p data-layout-import-draft hidden>当前还有未保存的草稿。导入会替换当前草稿，可先取消并另存或导出当前草稿。</p><p data-dialog-error role="alert" tabindex="-1" hidden></p></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-dialog-close>取消</button><button type="button" data-layout-import-apply disabled>导入为新草稿</button></footer>';
    this.app.root.append(dialog);this.dialog=dialog;
    this.input=dialog.querySelector('[data-layout-import-file]');
    this.button=dialog.querySelector('[data-layout-import-apply]');
    this.input.onchange=()=>{const file=this.input.files?.[0];if(file)void this.review.select(file);else this.review.reset();};
    this.button.onclick=async()=>{if(await this.review.confirm()){HomeUI.busy(dialog,false);HomeUI.close(dialog,{force:true});}};
    dialog.addEventListener('close',()=>{this.review.reset();this.input.value='';});
    for(const element of dialog.querySelectorAll('button,input'))element.style.minHeight='44px';
  }
  open(trigger){
    this.mount();if(this.dialog.open)return;
    HomeUI.open(this.dialog,trigger);
    this.review.reset();this.input.value='';
    this.dialog.querySelector('[data-layout-import-draft]').hidden=!this.app.dirty;
  }
  close(){if(!this.dialog)return;this.review.reset();HomeUI.busy(this.dialog,false);HomeUI.close(this.dialog,{force:true});}
  paint({phase,payload,error,fileName}){
    if(!this.dialog)return;
    const working=phase==='applying';HomeUI.busy(this.dialog,working);
    this.input.disabled=working;this.button.disabled=phase!=='ready';
    const status=this.dialog.querySelector('[data-layout-import-status]');
    status.textContent=phase==='reading'?'正在检查文件…':phase==='ready'?'已检查：'+fileName:phase==='applying'?'正在导入，请稍候…':phase==='complete'?'已建立新布局草稿。':'选择文件后先查看内容，再确认导入。';
    const section=this.dialog.querySelector('[data-layout-import-summary]');section.hidden=!payload;
    if(payload){
      const summary=payload.summary||{};
      this.dialog.querySelector('[data-layout-import-counts]').textContent=[['rooms','个空间'],['furniture','件家具'],['devices','个设备位置']].map(([key,label])=>(Number.isFinite(summary[key])?summary[key]:0)+' '+label).join(' · ');
      const warnings=this.dialog.querySelector('[data-layout-import-warnings]');warnings.replaceChildren();
      for(const message of payload.warnings||[]){const item=this.dialog.ownerDocument.createElement('li');item.textContent=String(message);warnings.append(item);}
    }
    HomeUI.error(this.dialog,error||'');
  }
}
