const copy=value=>structuredClone(value);
const manualId=()=> 'nav_'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'_'+Math.random().toString(36).slice(2)).replace(/-/g,'');
/** A local draft editor. Persistence and navigation authority stay with the app. */
export class NavigationPointEditor {
  constructor({getLayout,getSnapshot,capture,onSave,onStatus,isActive=()=>true}={}){Object.assign(this,{getLayout,getSnapshot,capture,onSave,onStatus,isActive});this.undo=[];this.busy=false;}
  open(roomId,trigger){
    if(this.busy||this.isActive?.()===false||globalThis.document?.hidden===true)return false;
    const layout=this.getLayout?.(),room=layout?.rooms?.find(r=>r.id===roomId);
    if(!room){this.onStatus?.('请先选择一个房间。',true);return false;}
    if(this.dialog){if(this.roomId===roomId){this.dialog.focus?.();return true;}this.onStatus?.('请先保存或取消当前房间的编辑。',true);return false;}
    if(this.draft&&this.undo.length&&this.roomId!==roomId){this.onStatus?.('请先保存或取消原房间未保存的导航点草稿。',true);return this.open(this.roomId,trigger);}
    const retained=this.draft&&this.roomId===roomId;
    if(!retained){this.clear();this.roomId=roomId;this.baseRevision=layout.revision;this.draft=copy(layout);}
    const snapshot=this.getSnapshot?.(roomId);this.validity=new Map((snapshot?.waypoints||snapshot?.points||[]).filter(p=>p.source!=='auto'&&(!p.roomId||p.roomId===roomId)).map(p=>[p.persistedId||p.id,{valid:p.valid,reason:p.reason}]));this.auto=(snapshot?.waypoints||snapshot?.points||[]).filter(p=>p.source==='auto'&&(!snapshot.currentRoomId||snapshot.currentRoomId===roomId)).map(p=>({...p,position:p.position||globalThis.HomeLayout.worldToLocal(room,p.point)}));
    const doc=trigger?.ownerDocument||globalThis.document,ui=globalThis.HomeUI;
    if(!doc||!ui?.open)throw Error('导航点编辑界面尚未就绪');
    const element=(tag,text,className)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
    const dialog=this.dialog=element('dialog',undefined,'hs-dialog hs-task-dialog hs-dialog-wide h3-navigation-editor');dialog.setAttribute('aria-label','编辑导航点');dialog.dataset.guardChanges='true';
    const style=element('style');style.textContent='.h3-navigation-editor{width:min(680px,calc(100vw - 24px));box-sizing:border-box}.h3-navigation-editor button,.h3-navigation-editor input{min-height:44px;box-sizing:border-box}.h3-navigation-editor button{min-width:44px}.h3-navigation-editor .np-actions{display:flex;gap:8px;flex-wrap:wrap}.h3-navigation-editor .np-list{display:grid;gap:8px;padding:0;list-style:none}.h3-navigation-editor .np-point{width:100%;text-align:left;white-space:normal;overflow-wrap:anywhere}.h3-navigation-editor input{width:100%;max-width:100%}.h3-navigation-editor .hs-dialog-footer{flex-wrap:wrap}.h3-navigation-editor [aria-pressed=true]{outline:2px solid #80bdff}';dialog.append(style);
    const header=element('header',undefined,'hs-dialog-header');header.append(element('h2','编辑导航点'));const cancelTop=element('button','×');cancelTop.type='button';cancelTop.dataset.navigationAction='cancel';cancelTop.setAttribute('aria-label','取消编辑');cancelTop.onclick=()=>this.close('cancel');header.append(cancelTop);dialog.append(header);
    const body=element('div',undefined,'hs-dialog-body');body.setAttribute('data-dialog-body','');body.append(element('p',room.name+' · 编辑只保存在草稿中，点击保存后生效。'));
    this.notice=element('p',retained?(this.baseRevision===layout.revision?'已继续未保存的草稿。':'户型已更新，已保留原草稿；请取消后重新编辑，旧草稿无法保存。'):'先选择一个点，或保存当前室内视角。');this.notice.setAttribute('role','status');body.append(this.notice);
    this.list=element('ul',undefined,'np-list');body.append(this.list);
    const label=element('label','导航点名称');this.name=element('input');this.name.type='text';this.name.maxLength=40;this.name.setAttribute('aria-label','导航点名称');label.append(this.name);body.append(label);
    this.controls=[];const actions=element('div',undefined,'np-actions');const button=(text,key,fn)=>{const n=element('button',text);n.type='button';n.dataset.navigationAction=key;n.onclick=()=>{if(!this.busy)fn();};this.controls.push(n);actions.append(n);return n;};
    this.renameButton=button('应用名称','rename',()=>this.rename());this.updateButton=button('更新为当前视角','update',()=>this.update());this.deleteButton=button('删除','delete',()=>this.remove());this.undoButton=button('撤销','undo',()=>this.revert());this.addButton=button('保存当前视角','add',()=>this.add());this.restoreButton=button('恢复自动点','restore',()=>this.change(d=>globalThis.HomeLayout.navigationRestoreAuto(d,this.roomId)));body.append(actions);
    this.error=element('p');this.error.setAttribute('data-dialog-error','');this.error.setAttribute('role','alert');this.error.hidden=true;body.append(this.error);dialog.append(body);
    const footer=element('footer',undefined,'hs-dialog-footer');const adjust=element('button','返回画面调整');adjust.type='button';adjust.dataset.navigationAction='adjust';adjust.onclick=()=>this.close('adjust');const cancel=element('button','取消');cancel.type='button';cancel.dataset.navigationAction='cancel';cancel.onclick=()=>this.close('cancel');this.saveButton=element('button','保存');this.saveButton.type='button';this.saveButton.dataset.navigationAction='save';this.saveButton.onclick=()=>this.save();footer.append(adjust,cancel,this.saveButton);dialog.append(footer);
    dialog.addEventListener('cancel',event=>{if(this.busy){event.preventDefault();event.stopImmediatePropagation();}});
    dialog.addEventListener('close',()=>this.finalize(dialog,dialog.navigationCloseMode||'cancel'));
    doc.body.append(dialog);this.render();ui.open(dialog,trigger);if(this.undo.length)this.markDirty();return true;
  }
  clear(){this.draft=null;this.roomId=null;this.baseRevision=null;this.undo=[];this.selected=null;this.auto=[];}
  room(){return this.draft?.rooms.find(r=>r.id===this.roomId);}
  rows(){const nav=this.room()?.navigation||{},exclusions=nav.exclusions||[];return [...(nav.points||[]).map(p=>({...p,...this.validity?.get(p.id),key:'manual:'+p.id})),...(this.auto||[]).filter(p=>!exclusions.some(e=>Math.hypot(e.x-p.position.x,e.z-p.position.z)<=e.radius)).map(p=>({...p,key:'auto:'+p.id}))];}
  render(){if(!this.dialog)return;const rows=this.rows();this.list.replaceChildren();for(const row of rows){const li=this.list.ownerDocument.createElement('li'),button=this.list.ownerDocument.createElement('button');button.type='button';button.className='np-point';button.textContent=(row.name||'自动导航点')+(row.source==='auto'?' · 自动':' · 已保存')+(row.valid===false?' · 需要调整':'');button.setAttribute('aria-pressed',String(this.selected===row.key));button.onclick=()=>{if(this.busy)return;this.selected=row.key;this.render();};li.append(button);this.list.append(li);}const selected=rows.find(p=>p.key===this.selected);if(!selected)this.selected=null;this.name.value=selected?.name||'';this.name.disabled=this.busy||!selected;for(const b of [this.renameButton,this.updateButton,this.deleteButton])b.disabled=this.busy||!selected;this.undoButton.disabled=this.busy||!this.undo.length;this.saveButton.disabled=this.busy||!this.undo.length;this.restoreButton.disabled=this.busy||!this.room()?.navigation?.exclusions?.length;}
  live(){return Boolean(this.dialog?.open)&&this.dialog.ownerDocument.hidden!==true&&this.isActive?.()!==false;}
  fail(error){if(this.live())globalThis.HomeUI.error?.(this.dialog,error?.message||String(error));}
  change(fn){if(this.busy||!this.live())return false;try{const next=fn(copy(this.draft));if(JSON.stringify(next)===JSON.stringify(this.draft))return false;this.undo.push({layout:copy(this.draft),validity:new Map(this.validity||[])});this.draft=next;this.render();this.markDirty();return true;}catch(error){this.fail(error);return false;}}
  pose(){const pose=this.capture?.(this.roomId);if(!pose||!Number.isFinite(pose.position?.x)||!Number.isFinite(pose.position?.z))throw Error('请先进入本房间并调整到可站立的位置，再返回保存视角。');return pose;}
  selectedRow(){return this.rows().find(p=>p.key===this.selected);}
  upsert(draft,row,patch){const G=globalThis.HomeLayout;let id=row.id;if(row.source==='auto'){draft=G.navigationExclude(draft,this.roomId,{x:row.position.x,z:row.position.z,radius:.3});id=manualId();}const value={...row,...patch},point={id,name:value.name||'导航点',position:value.position,heading:value.heading??0,pitch:value.pitch??0,fov:value.fov??72,height:value.height??Math.min(1.6,(this.room()?.height||2.7)-.2),source:row.source==='auto'?'auto-edit':row.source};return G.navigationUpsert(draft,this.roomId,point);}
  rename(){if(!this.live())return;const row=this.selectedRow();if(!row)return;const name=this.name.value.trim();if(!name){this.fail(Error('请输入导航点名称。'));return;}this.change(d=>this.upsert(d,row,{name}));}
  update(){if(!this.live())return;const row=this.selectedRow();if(!row)return;try{const pose=this.pose();if(this.change(d=>this.upsert(d,row,{...pose,name:this.name.value.trim()||row.name||'导航点'}))){this.validity?.delete(row.id);this.render();}}catch(error){this.fail(error);}}
  add(){if(!this.live())return;try{const pose=this.pose();this.change(d=>globalThis.HomeLayout.navigationUpsert(d,this.roomId,{...pose,id:manualId(),name:'导航点 '+((this.room()?.navigation?.points?.length||0)+1),source:'manual'}));}catch(error){this.fail(error);}}
  remove(){if(!this.live())return;const row=this.selectedRow();if(!row)return;this.change(d=>row.source==='auto'?globalThis.HomeLayout.navigationExclude(d,this.roomId,{x:row.position.x,z:row.position.z,radius:.3}):globalThis.HomeLayout.navigationDelete(d,this.roomId,row.id));}
  revert(){if(this.busy||!this.live()||!this.undo.length)return;const previous=this.undo.pop();this.draft=previous.layout;this.validity=previous.validity;this.selected=null;this.render();if(!this.undo.length)globalThis.HomeUI.clean?.(this.dialog);}
  async save(){
    if(this.busy||!this.live()||!this.undo.length)return false;
    if(this.getLayout?.()?.revision!==this.baseRevision){this.fail(Error('户型已更新，请取消后重新编辑；本次草稿尚未保存。'));return false;}
    const dialog=this.dialog;this.busy=true;globalThis.HomeUI.error?.(dialog,'');globalThis.HomeUI.busy?.(dialog,true);this.render();
    try{
      await this.onSave(copy(this.draft),this.baseRevision);this.busy=false;
      if(this.dialog!==dialog||!dialog.open)return true;
      globalThis.HomeUI.busy?.(dialog,false);this.close('saved');
      if(this.isActive?.()!==false&&dialog.ownerDocument.hidden!==true)this.onStatus?.('导航点已保存。');return true;
    }catch(error){this.busy=false;if(this.dialog===dialog&&dialog.open){globalThis.HomeUI.busy?.(dialog,false);this.fail(error);this.render();}return false;}
  }
  markDirty(){const EventType=this.dialog?.ownerDocument?.defaultView?.Event||globalThis.Event;this.dialog?.dispatchEvent?.(new EventType('change',{bubbles:true}));}
  close(mode='cancel'){if(this.busy||!this.dialog)return false;const dialog=this.dialog;dialog.navigationCloseMode=mode;if(mode==='cancel'){globalThis.HomeUI.close(dialog);return false;}globalThis.HomeUI.clean?.(dialog);globalThis.HomeUI.close(dialog,{force:true});this.finalize(dialog,mode);return true;}
  finalize(dialog,mode){if(dialog.navigationFinalized)return;dialog.navigationFinalized=true;if(this.dialog===dialog)this.dialog=null;dialog.remove();if(mode!=='adjust')this.clear();else this.onStatus?.('草稿已保留；调整室内视角后，再打开编辑导航点。');}
  dispose(){if(this.busy)return false;if(this.dialog)this.close('dispose');else this.clear();return true;}
}
