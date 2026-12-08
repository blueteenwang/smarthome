/* One household selection, projected into plan, device and real-view presentations. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.HomeNavigation=api;})(typeof globalThis==='object'?globalThis:this,function(){
 const views=new Set(['plan','devices','live','photo']);
 const clean=value=>typeof value==='string'&&value.length>0?value:null;
 function selection(value={}){return {spaceId:clean(value.spaceId),roomId:clean(value.roomId)};}
 function resolve(value,rooms=[]){
  const chosen=selection(value);
  if(chosen.roomId){const room=rooms.find(r=>r.id===chosen.roomId);if(!room)return {kind:'missing',rooms:[]};if(chosen.spaceId&&room.spaceId!==chosen.spaceId)return {kind:'conflict',rooms:[]};return {kind:'room',room,rooms:[room]};}
  if(!chosen.spaceId)return {kind:'overview',rooms:[]};
  const matches=rooms.filter(r=>r.spaceId===chosen.spaceId);
  return matches.length===1?{kind:'room',room:matches[0],rooms:matches}:{kind:matches.length?'ambiguous':'unmodeled',rooms:matches};
 }
 function deviceMatches(value,device,{rooms=[],placements=[],spaceOf=()=>null}={}){
  const chosen=selection(value);const resolved=resolve(chosen,rooms);if(['missing','conflict'].includes(resolved.kind))return false;if(!chosen.spaceId&&!chosen.roomId)return true;
  if(chosen.roomId){const room=rooms.find(r=>r.id===chosen.roomId);if(!room)return false;
   if(!room.spaceId||rooms.filter(r=>r.spaceId===room.spaceId).length>1)return placements.some(p=>p.entityId===device.entity_id&&p.roomId===room.id);
   return spaceOf(device)===room.spaceId;
  }
  return spaceOf(device)===chosen.spaceId;
 }
 function key(value,rooms=[]){const chosen=selection(value);return chosen.roomId&&(!chosen.spaceId||rooms.filter(r=>r.spaceId===chosen.spaceId).length>1)?'room:'+chosen.roomId:chosen.spaceId?'space:'+chosen.spaceId:'all';}
 function fromKey(value,rooms=[]){if(value==='all')return selection();if(value.startsWith('space:'))return selection({spaceId:value.slice(6)});if(value.startsWith('room:')){const id=value.slice(5),room=rooms.find(r=>r.id===id);return selection({roomId:id,spaceId:room?.spaceId});}return selection();}
 function options(spaces=[],rooms=[]){
  const list=[{value:'all',label:'全屋'}],known=new Set(),nameCounts=new Map(),nameOrder=new Map();for(const space of spaces)nameCounts.set(space.name,(nameCounts.get(space.name)||0)+1);
  for(const space of spaces){if(!space?.id||known.has(space.id))continue;known.add(space.id);const linked=rooms.filter(r=>r.spaceId===space.id);const name=space.name||'未命名空间';nameOrder.set(name,(nameOrder.get(name)||0)+1);list.push({value:'space:'+space.id,label:name+(nameCounts.get(space.name)>1?' · 区域 '+nameOrder.get(name):'')});if(linked.length>1)for(const room of linked)list.push({value:'room:'+room.id,label:'↳ '+(room.name||'户型房间')});}
  for(const room of rooms)if(!room.spaceId||!known.has(room.spaceId))list.push({value:'room:'+room.id,label:(room.name||'户型空间')+(room.spaceId?' · 区域待同步':' · 未关联区域')});
  return list;
 }
 function create({document:doc,read,write,spaces,activate,renderDevices,spaceOf}){
  let rooms=[],placements=[],page='home',pendingView=null,requestId=0,modelSignature=null,secondaryView=null;
  const nav=doc.createElement('section');nav.id='familyNavigation';nav.className='family-navigation';
  nav.innerHTML='<nav class="family-tasks" aria-label="家庭任务"><button type="button" data-home-section="overview">总览</button><button type="button" data-home-section="space">空间</button></nav><div class="family-space-tools" data-family-space-tools hidden><label class="family-space-label">空间<select aria-label="当前空间" data-family-space></select></label><label class="family-view-label"><select aria-label="空间视图" data-family-view-select><option value="plan">户型</option><option value="devices">设备</option><option value="live">摄像头</option><option value="photo">照片</option><option value="scan" disabled hidden>扫描模型</option></select></label><div class="family-views" role="group" aria-label="兼容视图入口" hidden aria-hidden="true"><button type="button" hidden tabindex="-1" data-family-view="plan" title="三维户型与设备位置">户型</button><button type="button" hidden tabindex="-1" data-family-view="devices">设备</button><button type="button" hidden tabindex="-1" data-family-view="live">摄像头</button><button type="button" hidden tabindex="-1" data-family-view="photo">照片</button></div></div><p class="family-navigation-notice" data-family-notice role="status" hidden></p>';
  const choose=nav.querySelector('[data-family-space]'),viewSelect=nav.querySelector('[data-family-view-select]'),notice=nav.querySelector('[data-family-notice]');
  const current=()=>({...selection(read()),view:views.has(read().view)?read().view:'plan'});
  const tell=message=>{notice.textContent=message||'';notice.hidden=!message;};
  function render(){
   const chosen=current(),isFamily=['home','spaces','home3d'].includes(page);nav.hidden=!isFamily;
   nav.querySelector('[data-family-space-tools]').hidden=page==='home';
   nav.dataset.compactSpace=String(page!=='home');
   nav.querySelectorAll('[data-home-section]').forEach(b=>{const active=b.dataset.homeSection===(page==='home'?'overview':'space');b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false');b.hidden=page!=='home'&&b.dataset.homeSection==='space';if(b.dataset.homeSection==='overview'){b.textContent=page==='home'?'总览':'‹ 总览';b.setAttribute('aria-label',page==='home'?'家庭总览':'返回家庭总览');}});
   const list=options(spaces(),rooms),chosenKey=key(chosen,rooms);if(!list.some(item=>item.value===chosenKey))list.push({value:chosenKey,label:'原选空间已不可用'});
   const signature=JSON.stringify(list);if(choose.dataset.options!==signature){choose.replaceChildren(...list.map(item=>{const option=doc.createElement('option');option.value=item.value;option.textContent=item.label;return option;}));choose.dataset.options=signature;}choose.value=chosenKey;
   nav.querySelectorAll('[data-family-view]').forEach(b=>{const active=!secondaryView&&b.dataset.familyView===chosen.view;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
   if(viewSelect)viewSelect.value=secondaryView||chosen.view;
  }
  function request(chosen,view,{commit=true,preflight=false}={}){
   const previous=current();if(commit)write({...selection(chosen),view});
   const event=new CustomEvent('homesense-family-request',{cancelable:true,detail:{selection:selection(chosen),view,requestId:++requestId,preflight}});
   if(!window.dispatchEvent(event)){if(commit)write(previous);render();tell(event.detail.reason||'请先完成当前编辑，再切换空间或视图。');return false;}
   if(!preflight)secondaryView=null;render();return true;
  }
  function openView(view){
   if(!views.has(view))return false;const chosen=current();
   if(['live','photo'].includes(view)&&!chosen.spaceId&&!chosen.roomId){tell('请先选择一个空间，再查看摄像头或照片。');return false;}
   const target=view==='devices'?'spaces':'home3d';
   if(!request(chosen,view,{commit:false,preflight:true}))return false;
   if(page==='home3d'&&target!=='home3d'){activate(target);if(doc.documentElement.dataset.view!==target)return false;write({...chosen,view});tell('');render();renderDevices();return true;}
   pendingView=view;activate(target);if(doc.documentElement.dataset.view!==target){pendingView=null;return false;}
   if(!request(chosen,view)){pendingView=null;return false;}pendingView=null;tell('');if(target==='spaces')renderDevices();return true;
  }
  function select(value){const chosen=selection(value),view=current().view;if(!request(chosen,view))return false;tell('');renderDevices();return true;}
  choose.onchange=()=>{const before=key(current(),rooms);if(!select(fromKey(choose.value,rooms)))choose.value=before;};
  nav.querySelectorAll('[data-family-view]').forEach(button=>button.onclick=()=>openView(button.dataset.familyView));
  if(viewSelect)viewSelect.onchange=()=>{if(!openView(viewSelect.value))viewSelect.value=secondaryView||current().view;};
  window.addEventListener('homesense-family-model',({detail})=>{
   const nextSignature=JSON.stringify(detail);const changed=modelSignature!==nextSignature;modelSignature=nextSignature;rooms=(detail?.rooms||[]).map(r=>({id:r.id,name:r.name,spaceId:r.spaceId||null}));placements=(detail?.placements||[]).map(p=>({entityId:p.entityId,roomId:p.roomId}));render();if(changed&&!secondaryView&&page==='home3d'&&(current().spaceId||current().roomId))request(current(),current().view,{commit:false});
  });
  window.addEventListener('homesense-family-ready',()=>{const chosen=current();request(chosen,pendingView||chosen.view,{commit:false});});
  window.addEventListener('homesense-family-selection',({detail})=>{if(!detail||page!=='home3d')return;const view=detail.view==='3d'?'plan':detail.view;if(view==='scan'){secondaryView='scan';write({...selection(detail),view:current().view});render();return;}if(!views.has(view))return;secondaryView=null;write({...selection(detail),view});render();});
  window.addEventListener('homesense-family-select',({detail})=>{if(select(detail||{}))openView(current().view==='devices'?'devices':'plan');});
  return {element:nav,render,sync(next){if(page!==next)secondaryView=null;page=next;if(next==='spaces')write({...current(),view:'devices'});else if(next==='home3d'&&current().view==='devices')write({...current(),view:'plan'});render();},openView,select,current,deviceMatches:device=>deviceMatches(current(),device,{rooms,placements,spaceOf}),catalog:()=>({rooms,placements})};
 }
 function bindSpatialApp(app){
  app.familyNavigationBound=true;
  let epoch=0,emptyNode=null;
  const originalRoot=app.root;
  function announceModel(){if(!app.initialized)return;window.dispatchEvent(new CustomEvent('homesense-family-model',{detail:{rooms:app.layout.rooms.map(r=>({id:r.id,name:r.name,spaceId:r.spaceId||null})),placements:app.layout.devices.map(p=>({entityId:p.entityId,roomId:p.roomId}))}}));}
  function announceSelection(){if(app.active&&!app.familyApplying)app.familyPresentation=app.experience?.mode==='3d'?'plan':app.experience?.mode;app.syncFamilyViewTools?.();if(!app.familyNavigationReady||app.familyApplying||!app.active)return;const id=app.experience?.roomId,room=app.layout.rooms.find(r=>r.id===id);window.dispatchEvent(new CustomEvent('homesense-family-selection',{detail:{spaceId:room?.spaceId||null,roomId:room?.id||null,view:app.experience?.mode||'3d'}}));}
  const clearEmpty=()=>{emptyNode?.remove();emptyNode=null;app.root.querySelector('.h3-family-empty')?.remove();app.root.dataset.familyUnmodeled='false';};
  function unavailable(result,chosen){
   app.experience?.showOverview({fit:false});app.experience?.stopLive();app.scene?.lock?.(false);
   const stage=app.root.querySelector('.h3-stage-shell');if(stage)stage.hidden=true;app.scene?.setActive?.(false);const panel=app.el('inspector');if(panel)panel.hidden=true;
   clearEmpty();app.root.dataset.familyUnmodeled='true';
   const empty=document.createElement('section'),generation=epoch;emptyNode=empty;const valid=()=>app.active&&!app.edit&&generation===epoch&&emptyNode===empty&&empty.isConnected===true;empty.className='h3-family-empty';empty.setAttribute('role','status');
   const title=document.createElement('strong'),text=document.createElement('p');
   title.textContent=result.kind==='ambiguous'?'请选择这个空间的户型房间':result.kind==='unmodeled'?'这个空间还没有户型模型':'原选空间已发生变化';
   text.textContent=result.kind==='ambiguous'?'同一家庭区域关联了多个户型房间，请明确选择；设备列表仍可按区域使用。':result.kind==='unmodeled'?'设备可以直接使用；建立或关联户型后，即可在这里查看位置与实景。':'请重新选择当前空间。已保存布局不受影响。';empty.append(title,text);
   for(const room of result.rooms||[]){const button=document.createElement('button');button.type='button';button.textContent=room.name||'户型房间';button.onclick=()=>{if(valid())window.dispatchEvent(new CustomEvent('homesense-family-select',{detail:{spaceId:room.spaceId||null,roomId:room.id}}));};empty.append(button);}
   const devices=document.createElement('button');devices.type='button';devices.textContent='查看设备';devices.onclick=()=>{if(valid())app.navigate('spaces');};empty.append(devices);(stage||app.root.lastElementChild).before(empty);
  }
  async function apply(detail){
   const id=++epoch,chosen=selection(detail.selection),target=detail.view==='plan'?'3d':detail.view;
   if(!app.initialized||!app.experience||target==='devices')return;
   app.familyPresentation=detail.view;app.familyApplying=true;app.familyTransition=id;app.root.dataset.familyLoading='true';app.syncFamilyViewTools?.();clearEmpty();
   const stage=app.root.querySelector('.h3-stage-shell'),panel=app.experience.panel;
   for(const node of [stage,panel])if(node){node.hidden=true;node.inert=true;node.setAttribute?.('aria-busy','true');}
   app.experience.updateActive?.();
   try{
    const result=resolve(chosen,app.layout.rooms);
    if(result.kind==='overview'){app.experience.showOverview();return;}
    if(result.kind!=='room'){unavailable(result,chosen);return;}
    if(app.experience.roomId!==result.room.id||!app.experience.state)await app.experience.chooseRoom(result.room.id,{familyMode:target,contextOnly:true});
    if(id!==epoch||app.root!==originalRoot||!app.active)return;
    app.experience.setMode(target,{persist:false});
   }catch(error){if(id===epoch&&app.active)app.status(error.message||'空间暂时无法载入，请重试。',true);}
   finally{if(id===epoch){app.familyTransition=null;app.root.dataset.familyLoading='false';app.familyApplying=false;for(const node of [stage,panel])if(node){node.inert=false;node.removeAttribute?.('aria-busy');}app.syncFamilyViewTools?.();if(app.root.dataset.familyUnmodeled!=='true'){app.experience.updateActive?.();announceSelection();}}}
  }
  const listener=event=>{
   if(!app.initialized)return;
   if(app.edit){const context=resolve(event.detail.selection,app.layout.rooms),same=context.kind==='room'?context.room.id===app.experience?.roomId:context.kind==='overview'&&!app.experience?.roomId;if(event.detail.view==='plan'&&same)return;event.detail.reason='请先结束布局编辑，再切换空间或视图。';app.status(event.detail.reason,true);event.preventDefault();return;}
   if(app.experience?.overlayEditor?.active&&!app.experience.overlayEditor.canLeave()){event.detail.reason='请先完成或取消当前点位编辑，再切换空间或视图。';event.preventDefault();return;}
   if(!app.active||event.detail?.preflight===true)return;
   void apply(event.detail||{});
  };
  // The family selector owns room browsing. Keep the original room manager only
  // while editing; standalone Home3D instances never bind this adapter.
  const managed=[],detached=new Map();
  const manage=node=>{
    if(!node?.before||!document.createComment)return;
    const marker=document.createComment('family workspace control');node.before(marker);
    for(const child of [node,...(node.querySelectorAll?.('[data-h3]')||[])]){const name=child.dataset?.h3;if(name)detached.set(name,child);}
    managed.push({node,marker});
  };
  manage(app.el('spacesToggle'));manage(app.root.querySelector('.h3-left'));
  app.familyDetachedControls=detached;
  app.syncFamilyControls=()=>{
    for(const {node,marker} of managed){if(app.edit){if(!node.isConnected)marker.after(node);}else node.remove();}
    if(!app.edit){app.root.dataset.spacesOpen='false';app.el('spacesToggle')?.setAttribute?.('aria-expanded','false');}
  };
  app.syncFamilyControls();app.syncFamilyViewTools?.();
  window.addEventListener('homesense-family-request',listener);
  app.familyModelChanged=announceModel;app.familySelectionChanged=announceSelection;
  app.familyNavigationInitialize=()=>{app.familyNavigationReady=true;announceModel();window.dispatchEvent(new CustomEvent('homesense-family-ready'));};
  if(app.initialized&&app.experience)app.familyNavigationInitialize();
  return {announceModel,announceSelection};
 }
 return Object.freeze({selection,resolve,deviceMatches,key,fromKey,options,create,bindSpatialApp});
});
