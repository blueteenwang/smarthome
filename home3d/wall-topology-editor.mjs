const copy=value=>structuredClone(value);
const guidance={
  'unconfirmed-thick-wall':'仅合并两侧厚墙显示，不改房间轮廓、门中心、家具或设备位置。',
  'confirmed-thick-wall':'解除后恢复两侧独立墙体显示；不移动任何房间与物品。',
  'segmented-peer-opening':'原门对侧由多段墙组成。预览只补对应通道，保留原门、房间轮廓与设备位置。',
  'missing-peer-opening':'只补齐明确相邻墙面的对应门窗，不移动房间。',
  'opening-conflict':'两侧门窗不一致，请在原门窗编辑器核对。',
  'ambiguous-shared-wall':'存在多个相邻空间，无法自动选择。',
  'intervening-room':'中间还有空间，不能直接补成两侧通道。',
};
/** A bounded repair task. The app owns layout drafts, undo and persistence. */
export class WallTopologyEditor {
  constructor({getLayout,analyze,repair,onApply,onLocate,onOpenOpening,isActive=()=>true,onStatus}={}){
    Object.assign(this,{getLayout,analyze,repair,onApply,onLocate,onOpenOpening,isActive,onStatus});this.busy=false;this.selected=new Set();
  }
  reset(layout){
    if(!layout?.rooms)throw Error('户型尚未就绪，请稍后重新检查。');
    const base=copy(layout),analysis=this.analyze(copy(layout));if(!Array.isArray(analysis?.issues))throw Error('墙体检查暂未返回完整结果。');
    this.base=base;this.baseRevision=layout.revision;this.baseStamp=JSON.stringify(layout);this.selected.clear();this.previewResult=null;this.analysis=analysis;
  }
  open(trigger){
    if(this.busy||this.isActive?.()===false||globalThis.document?.hidden===true)return false;
    if(this.dialog){this.dialog.focus?.();return true;}
    const layout=this.getLayout?.();if(!layout?.rooms){this.onStatus?.('户型尚未就绪，请先读取已保存的空间。',true);return false;}
    if(typeof this.analyze!=='function'||typeof this.repair!=='function')throw Error('墙体与门洞检查尚未就绪');
    const retained=Boolean(this.base);if(!retained)this.reset(layout);
    const doc=trigger?.ownerDocument||globalThis.document,ui=globalThis.HomeUI;if(!doc?.body||!ui?.open)throw Error('共用任务界面尚未就绪');
    this.element=(tag,text,className)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
    const el=this.element,dialog=this.dialog=el('dialog',undefined,'hs-dialog hs-task-dialog hs-dialog-wide h3-wall-topology-editor');
    dialog.dataset.guardChanges='true';dialog.setAttribute('aria-label','墙体与门洞检查');
    const style=el('style');style.textContent='.h3-wall-topology-editor{width:min(680px,calc(100vw - 24px));box-sizing:border-box}.h3-wall-topology-editor .wt-list{display:grid;gap:12px;list-style:none;padding:0}.h3-wall-topology-editor .wt-issue{border-bottom:1px solid #8884;padding-bottom:12px;overflow-wrap:anywhere}.h3-wall-topology-editor .wt-actions{display:flex;gap:8px;flex-wrap:wrap}.h3-wall-topology-editor button{min-width:44px;min-height:44px;white-space:normal}.h3-wall-topology-editor label{display:flex;gap:8px;align-items:center;min-height:44px}.h3-wall-topology-editor input{flex:none;width:20px;height:20px}.h3-wall-topology-editor .hs-dialog-footer{flex-wrap:wrap}';dialog.append(style);
    const header=el('header',undefined,'hs-dialog-header');header.append(el('h2','墙体与门洞检查'));const close=el('button','×');close.type='button';close.setAttribute('aria-label','取消检查');close.onclick=()=>this.close();header.append(close);dialog.append(header);
    const body=el('div',undefined,'hs-dialog-body');body.setAttribute('data-dialog-body','');
    body.append(el('p','先核对相邻空间两侧的墙和门窗。修复只应用到布局草稿，可用布局撤销恢复；不会操作设备。'));
    this.notice=el('p',retained?'已保留上次检查与预览。':'');this.notice.setAttribute('role','status');body.append(this.notice);
    this.list=el('ul',undefined,'wt-list');body.append(this.list);
    this.previewSummary=el('p');this.previewSummary.setAttribute('role','status');body.append(this.previewSummary);
    const actions=el('div',undefined,'wt-actions');this.previewButton=el('button','预览所选修复');this.previewButton.type='button';this.previewButton.onclick=()=>this.preview();
    this.undoButton=el('button','撤销预览');this.undoButton.type='button';this.undoButton.onclick=()=>this.revert();
    this.refreshButton=el('button','重新检查（清除预览）');this.refreshButton.type='button';this.refreshButton.onclick=()=>this.refresh();actions.append(this.previewButton,this.undoButton,this.refreshButton);body.append(actions);
    const error=el('p');error.setAttribute('data-dialog-error','');error.setAttribute('role','alert');error.hidden=true;body.append(error);dialog.append(body);
    const footer=el('footer',undefined,'hs-dialog-footer'),cancel=el('button','取消');cancel.type='button';cancel.onclick=()=>this.close();this.applyButton=el('button','应用到布局草稿');this.applyButton.type='button';this.applyButton.onclick=()=>this.apply();footer.append(cancel,this.applyButton);dialog.append(footer);
    dialog.addEventListener('cancel',event=>{if(this.busy){event.preventDefault();event.stopImmediatePropagation();}});
    dialog.addEventListener('close',()=>this.finalize(dialog,dialog.wallTopologyCloseMode||'cancel'));
    doc.body.append(dialog);this.render();ui.open(dialog,trigger);if(this.previewResult)this.markDirty();return true;
  }
  issues(){return this.analysis?.issues||[];}
  live(){return Boolean(this.dialog?.open)&&this.dialog.ownerDocument.hidden!==true&&this.isActive?.()!==false;}
  current(){return JSON.stringify(this.getLayout?.())===this.baseStamp;}
  assertCurrent(){if(!this.live())throw Error('当前已离开布局编辑，请返回后重新检查。');if(!this.current())throw Error('户型已更新，已保留本次选择与预览；请重新检查后再应用。');}
  fail(error){if(this.dialog?.open)globalThis.HomeUI.error?.(this.dialog,error?.message||String(error));}
  select(id,checked){if(this.busy||!this.live())return false;const issue=this.issues().find(row=>row.id===id);if(!issue?.repairable)return false;checked?this.selected.add(id):this.selected.delete(id);this.previewResult=null;globalThis.HomeUI.clean?.(this.dialog);this.render();return true;}
  render(){
    if(!this.dialog)return;const el=this.element,issues=this.issues(),repairable=issues.filter(i=>i.repairable).length,stale=!this.current();
    this.notice.textContent=stale?'户型已更新；旧选择和预览仍保留，但不能应用。请重新检查。':issues.length?`发现 ${issues.length} 处需要核对，其中 ${repairable} 处可预览修复。`:'没有发现需要修复的相邻墙门洞问题。';
    this.list.replaceChildren();this.checkboxes=[];
    for(const issue of issues){
      const li=el('li',undefined,'wt-issue'),label=el('label'),check=el('input');check.type='checkbox';check.checked=this.selected.has(issue.id);check.disabled=this.busy||stale||!issue.repairable;check.setAttribute('aria-label',issue.message||'墙体与门洞问题');check.onchange=()=>this.select(issue.id,check.checked);label.append(check,el('span',issue.message||'相邻墙面需要核对'));li.append(label);this.checkboxes.push(check);
      const rooms=(issue.roomIds||[]).map(id=>this.base.rooms.find(r=>r.id===id)?.name||'未命名空间');if(rooms.length)li.append(el('p',rooms.join(' ↔ ')));
      li.append(el('p',guidance[issue.kind]||(issue.repairable?'可预览补齐对应门洞。':'需要人工核对后再调整。')));
      const actions=el('div',undefined,'wt-actions');
      if(typeof this.onLocate==='function'){const locate=el('button','定位墙面');locate.type='button';locate.disabled=this.busy||stale;locate.onclick=()=>this.locate(issue);actions.append(locate);}
      if(issue.source&&typeof this.onOpenOpening==='function'){const edit=el('button','在原门窗编辑器核对');edit.type='button';edit.disabled=this.busy||stale;edit.onclick=()=>this.locate(issue,true);actions.append(edit);}li.append(actions);this.list.append(li);
    }
    const selected=[...this.selected],previewMatches=this.previewResult?.selection===JSON.stringify(selected.sort());
    this.previewSummary.textContent=previewMatches?`预览将处理 ${this.previewResult.appliedIds.length} 处墙体或门洞；房间、家具与设备位置不变。${this.previewResult.remaining?`另有 ${this.previewResult.remaining} 处仍需核对。`:''}尚未应用到布局。`:'勾选可修复问题，再查看修复预览；冲突和相邻关系不明的问题不会自动修改。';
    this.previewButton.disabled=this.busy||stale||!selected.length;this.undoButton.disabled=this.busy||!this.previewResult;this.applyButton.disabled=this.busy||stale||!previewMatches;this.refreshButton.disabled=this.busy;
  }
  preview(){
    if(this.busy||!this.live())return false;
    try{this.assertCurrent();const ids=[...this.selected].sort();if(!ids.length)throw Error('请先选择可修复的问题。');
      const result=this.repair(copy(this.base),ids);if(!result?.layout?.rooms||!Array.isArray(result.appliedIds)||ids.some(id=>!result.appliedIds.includes(id)))throw Error('所选问题尚未完整匹配，请重新检查。');
      this.assertCurrent();this.previewResult={layout:copy(result.layout),appliedIds:[...result.appliedIds],selection:JSON.stringify(ids),remaining:this.analyze(result.layout).issues.length};
      globalThis.HomeUI.error?.(this.dialog,'');this.render();this.markDirty();return true;
    }catch(error){this.fail(error);return false;}
  }
  revert(){if(this.busy||!this.live()||!this.previewResult)return false;this.previewResult=null;globalThis.HomeUI.clean?.(this.dialog);this.render();return true;}
  refresh(){if(this.busy||!this.live())return false;try{this.reset(this.getLayout());globalThis.HomeUI.clean?.(this.dialog);globalThis.HomeUI.error?.(this.dialog,'');this.render();return true;}catch(error){this.fail(error);return false;}}
  async apply(){
    if(this.busy||!this.live()||!this.previewResult)return false;
    try{this.assertCurrent();if(this.previewResult.selection!==JSON.stringify([...this.selected].sort()))throw Error('所选问题已变化，请重新预览。');if(typeof this.onApply!=='function')throw Error('布局草稿暂不能应用，请稍后重试。');}catch(error){this.fail(error);return false;}
    const dialog=this.dialog,preview=this.previewResult;this.busy=true;globalThis.HomeUI.error?.(dialog,'');globalThis.HomeUI.busy?.(dialog,true);this.render();
    try{const result=await this.onApply(copy(preview.layout),this.baseRevision,{assertCurrent:()=>this.assertCurrent()});if(result===false)throw Error('布局草稿未被接受，预览已保留，请重新核对。');this.busy=false;
      if(this.dialog===dialog&&dialog.open){globalThis.HomeUI.busy?.(dialog,false);this.close('applied');this.onStatus?.('修复已应用到布局草稿，可撤销；点击布局保存后才会持久化。');}return true;
    }catch(error){this.busy=false;if(this.dialog===dialog&&dialog.open){globalThis.HomeUI.busy?.(dialog,false);this.fail(error);this.render();}return false;}
  }
  locate(issue,opening=false){if(this.busy||!this.live())return false;try{this.assertCurrent();if(!this.close('locate'))return false;(opening?this.onOpenOpening:this.onLocate)?.(copy(issue));return true;}catch(error){this.fail(error);return false;}}
  markDirty(){const EventType=this.dialog?.ownerDocument?.defaultView?.Event||globalThis.Event;this.dialog?.dispatchEvent?.(new EventType('change',{bubbles:true}));}
  close(mode='cancel'){
    if(this.busy||!this.dialog)return false;const dialog=this.dialog;dialog.wallTopologyCloseMode=mode;
    if(mode==='cancel'){globalThis.HomeUI.close(dialog);return !this.dialog;}
    globalThis.HomeUI.clean?.(dialog);globalThis.HomeUI.close(dialog,{force:true});this.finalize(dialog,mode);return true;
  }
  finalize(dialog,mode){if(dialog.wallTopologyFinalized)return;dialog.wallTopologyFinalized=true;if(this.dialog===dialog)this.dialog=null;dialog.remove();if(mode!=='locate'){this.base=null;this.analysis=null;this.previewResult=null;this.selected.clear();}}
  dispose(){if(this.busy)return false;if(this.dialog)this.close('dispose');else{this.base=null;this.analysis=null;this.previewResult=null;this.selected.clear();}return true;}
}
