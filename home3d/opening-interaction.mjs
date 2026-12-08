import {openingEditDraft,applyOpeningEdit,dragOpening,assertOpeningBayClear} from './opening-editor.mjs';
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function openingSelection(next,roomId,input){const room=next.rooms.find(r=>r.id===roomId),index=room.openings.findIndex(o=>o.wall===input.wall&&o.type===input.type&&Math.abs(o.offset-input.offset)<=.00051&&Math.abs(o.width-input.width)<=.00051);return {type:'room',id:roomId,wall:input.wall,openingIndex:index};}
export function applyOpeningPatch(app,patch){
 const s=app.selected;if(!app.edit||s?.type!=='room'||!Number.isInteger(s.openingIndex))return false;
 try{const draft=openingEditDraft(app.layout,s.id,s.openingIndex);draft.input={...draft.input,...patch};const next=applyOpeningEdit(draft);assertOpeningBayClear(app,s.id,draft.input,draft.index);app.selected=openingSelection(next,s.id,draft.input);if(app.commit(next,'门窗已调整，可撤销；保存布局后保留。')===false){app.selected=s;return false;}return true;}catch(error){app.status(error.message,true);return false;}
}
export function handleOpeningDrag(app,event){
 if(event.phase==='start'&&event.hit?.type==='openingHandle'){
  if(app.edit&&!app.busy&&app.active!==false&&globalThis.document?.hidden!==true){try{app.openingDrag={layout:app.layout,selected:app.selected,draft:openingEditDraft(app.layout,event.hit.id,event.hit.openingIndex),start:{...event.point},original:null};app.openingDrag.original=structuredClone(app.openingDrag.draft.input);}catch(error){app.status(error.message,true);}}
  return true;
 }
 const state=app.openingDrag;if(!state)return event.hit?.type==='openingHandle';
 const cancel=()=>{app.openingDrag=null;app.scene?.previewOpening?.(app.layout,app.selected);};
 if(event.phase==='cancel'){cancel();return true;}
 if(!app.edit||app.busy||app.active===false||globalThis.document?.hidden===true||app.layout!==state.layout||!event.point){cancel();return true;}
 try{
  const G=globalThis.HomeLayout,room=state.layout.rooms.find(r=>r.id===state.draft.roomId),a=G.localToWorld(room,room.points[state.original.wall]),b=G.localToWorld(room,room.points[(state.original.wall+1)%room.points.length]),L=Math.hypot(b.x-a.x,b.z-a.z),delta=((event.point.x-state.start.x)*(b.x-a.x)+(event.point.z-state.start.z)*(b.z-a.z))/L;
  const anchor=state.original.offset*L+(event.hit.handle==='start'?-state.original.width/2:event.hit.handle==='end'?state.original.width/2:0);
  state.draft.input=dragOpening(room,state.original,event.hit.handle,anchor+delta);const next=applyOpeningEdit(state.draft),selected=openingSelection(next,state.draft.roomId,state.draft.input);assertOpeningBayClear(app,state.draft.roomId,state.draft.input,state.draft.index);
  if(event.phase==='move'){app.scene?.previewOpening?.(next,selected);app.status('门窗宽 '+state.draft.input.width.toFixed(2)+' 米 · 松开应用，可撤销。');return true;}
  if(event.phase==='end'){app.openingDrag=null;if(equal(state.original,state.draft.input)){app.scene?.previewOpening?.(app.layout,app.selected);return true;}app.selected=selected;if(app.commit(next,'门窗已调整，可撤销；保存布局后保留。')===false){app.selected=state.selected;app.scene?.previewOpening?.(app.layout,app.selected);}return true;}
 }catch(error){if(event.phase==='end')cancel();app.status(error.message,true);return true;}
 return true;
}
