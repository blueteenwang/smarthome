import * as LayoutModule from '../home-layout-model.js';
const model=()=>globalThis.HomeLayout||LayoutModule.default;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function roomConnections(layout,roomId){
 if(!layout.rooms.some(room=>room.id===roomId))throw Error('空间已移除');
 return layout.rooms.filter(room=>room.id!==roomId).map(room=>{const edge=(layout.connections||[]).find(edge=>edge.fromRoomId===roomId&&edge.toRoomId===room.id||edge.toRoomId===roomId&&edge.fromRoomId===room.id);return {roomId:room.id,name:room.name,state:edge?edge.passable===false?'blocked':'passable':'unknown'};});
}
export function applyRoomConnections(layout,roomId,rows){
 const options=roomConnections(layout,roomId),ids=new Set(options.map(row=>row.roomId));
 if(!Array.isArray(rows)||rows.length!==options.length||new Set(rows.map(row=>row.roomId)).size!==rows.length||rows.some(row=>!ids.has(row.roomId)||!['unknown','passable','blocked'].includes(row.state)))throw Error('请核对当前空间通路');
 const next=structuredClone(layout),preserved=(next.connections||[]).filter(edge=>edge.fromRoomId!==roomId&&edge.toRoomId!==roomId);
 next.connections=[...preserved,...rows.filter(row=>row.state!=='unknown').map(row=>({fromRoomId:roomId,toRoomId:row.roomId,passable:row.state==='passable'}))];
 if(!next.connections.length)delete next.connections;
 return model().validate(next);
}
export function retainRoomConnections(layout){
 if(!Array.isArray(layout.connections))return layout;
 const ids=new Set(layout.rooms.map(room=>room.id));
 layout.connections=layout.connections.filter(edge=>ids.has(edge.fromRoomId)&&ids.has(edge.toRoomId));
 if(!layout.connections.length)delete layout.connections;
 return layout;
}
export function openRoomConnections({app,roomId,trigger}={}){
 const UI=globalThis.HomeUI;if(!app?.layout||!app.edit||app.active===false||app.busy||!UI)return false;
 let rows;try{rows=roomConnections(app.layout,roomId);}catch(error){app.status?.(error.message,true);return false;}
 const baseline=JSON.stringify(app.layout),source=app.catalogSource?.sourceRevision,room=app.layout.rooms.find(row=>row.id===roomId),dialog=document.createElement('dialog');
 dialog.className='hs-dialog hs-dialog-compact';dialog.setAttribute('aria-label','空间通路');
 dialog.innerHTML=`<form><header class="hs-dialog-header"><h2>${esc(room.name)} · 空间通路</h2><button type="button" data-dialog-close aria-label="关闭空间通路">×</button></header><div class="hs-dialog-body"><p id="roomConnectionHelp">登记你确认的直接通路，供人员移动推断参考；不会控制门锁。未确认及未列出的路线保持未知，不能证明两处无法到达。</p>${rows.length?rows.map(row=>`<label>${esc(row.name)}<select data-connection-room="${esc(row.roomId)}" aria-describedby="roomConnectionHelp"><option value="unknown" ${row.state==='unknown'?'selected':''}>尚未确认</option><option value="passable" ${row.state==='passable'?'selected':''}>已确认可直接通行</option><option value="blocked" ${row.state==='blocked'?'selected':''}>已确认无直接通路</option></select></label>`).join(''):'<p>请先添加另一个空间，再登记通路。</p>'}<p data-dialog-error role="alert" hidden></p></div><footer class="hs-dialog-footer"><button type="button" data-dialog-close>取消</button><button type="submit" ${rows.length?'':'disabled'}>应用到布局草稿</button></footer></form>`;
 app.root.append(dialog);let active=true,busy=false;
 dialog.addEventListener('close',()=>{active=false;dialog.remove();},{once:true});
 dialog.querySelector('form').onsubmit=event=>{event.preventDefault();if(busy)return;UI.error(dialog,'');try{
  if(!active||app.active===false||!app.edit||app.busy||JSON.stringify(app.layout)!==baseline||app.catalogSource?.sourceRevision!==source)throw Error('布局或来源已变化，请关闭后重新编辑通路');
  const values=[...dialog.querySelectorAll('[data-connection-room]')].map(input=>({roomId:input.dataset.connectionRoom,state:input.value})),next=applyRoomConnections(app.layout,roomId,values);
  busy=true;UI.busy(dialog,true);if(app.commit(next,'空间通路已应用，可撤销；保存布局后保留。')!==true)throw Error('通路尚未应用，请重试');
  UI.clean?.(dialog);UI.busy(dialog,false);UI.close(dialog,{force:true});
 }catch(error){busy=false;UI.busy(dialog,false);UI.error(dialog,error.message||'通路尚未应用，请重试');}};
 UI.open(dialog,trigger);UI.clean?.(dialog);return dialog;
}
