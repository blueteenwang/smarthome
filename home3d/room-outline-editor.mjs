import {createRoomOutlineModel} from './room-outline-model.mjs';
import {mountPlanReviewCanvas} from './plan-review-canvas.mjs';
const copy=value=>JSON.parse(JSON.stringify(value));
const point=(m,x,y)=>({x:m.a*x+m.c*y+m.e,z:m.b*x+m.d*y+m.f});
export function svgLocalPoint(svg,event){
 const x=event.clientX,y=event.clientY;if(!Number.isFinite(x)||!Number.isFinite(y))return null;
 try{const m=svg.getScreenCTM?.(),d=m&&m.a*m.d-m.b*m.c;if(m&&[m.a,m.b,m.c,m.d,m.e,m.f,d].every(Number.isFinite)&&Math.abs(d)>1e-12)return point({a:m.d/d,b:-m.b/d,c:-m.c/d,d:m.a/d,e:(m.c*m.f-m.d*m.e)/d,f:(m.b*m.e-m.a*m.f)/d},x,y);}catch{}
 const box=String(svg.getAttribute('viewBox')||'').trim().split(/[\s,]+/).map(Number),r=svg.getBoundingClientRect();
 if(box.length!==4||!box.every(Number.isFinite)||box[2]<=0||box[3]<=0||!r.width||!r.height)return null;
 const scale=Math.min(r.width/box[2],r.height/box[3]),left=r.left+(r.width-box[2]*scale)/2,top=r.top+(r.height-box[3]*scale)/2;
 return{x:box[0]+(x-left)/scale,z:box[1]+(y-top)/scale};
}
export function planImagePlacement(plan,room,Model){
 if(!plan||!room||!Model||!/^[A-Za-z0-9_-]{1,160}$/.test(plan.imageId||'')||!Number.isFinite(plan.width)||!Number.isFinite(plan.depth)||plan.width<=0||plan.depth<=0)return null;
 const origin=Model.worldToLocal(room,Model.localToWorld(plan,{x:0,z:0})),x=Model.worldToLocal(room,Model.localToWorld(plan,{x:1,z:0})),z=Model.worldToLocal(room,Model.localToWorld(plan,{x:0,z:1}));
 return{href:'/api/home3d/image/'+plan.imageId,x:-plan.width/2,y:-plan.depth/2,width:plan.width,height:plan.depth,transform:`matrix(${x.x-origin.x} ${x.z-origin.z} ${z.x-origin.x} ${z.z-origin.z} ${origin.x} ${origin.z})`};
}
export class RoomOutlineEditor{
 constructor(app,{Model=globalThis.HomeLayout,model,requestFrame=globalThis.requestAnimationFrame||((fn)=>setTimeout(fn,0)),cancelFrame=globalThis.cancelAnimationFrame||clearTimeout}={}){this.app=app;this.Model=Model;this.model=model||createRoomOutlineModel({Model});this.requestFrame=requestFrame;this.cancelFrame=cancelFrame;this.active=false;this.token=0;}
 get dirty(){return this.active&&(Boolean(this.error)||Boolean(this.fieldDirty)||JSON.stringify(this.draft)!==this.base);}
 room(){return this.draft?.rooms.find(room=>room.id===this.roomId);}
 current(){return this.active&&this.app.edit===true&&JSON.stringify(this.app.layout)===this.base&&(this.app.catalogSource?.sourceRevision??this.app.catalog?.sourceRevision??null)===this.sourceRevision;}
 mount(){
  if(this.dialog)return;
  const dialog=document.createElement('dialog');dialog.className='hs-dialog h3-outline-dialog';dialog.setAttribute('aria-labelledby','h3OutlineTitle');
  dialog.innerHTML='<header class="hs-dialog-header"><h2 id="h3OutlineTitle">校正轮廓</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭轮廓校正">×</button></header><div class="hs-dialog-body" data-dialog-body><p class="h3-outline-hint">拖动角点调整；点边线添加角点。保留门窗原位置；带门窗墙边仅可沿原方向延长或缩短。</p><div class="h3-outline-toolbar"><button type="button" class="secondary" data-zoom-in aria-label="放大轮廓">＋</button><button type="button" class="secondary" data-zoom-out aria-label="缩小轮廓">−</button><button type="button" class="secondary" data-fit>适应窗口</button><label><input type="checkbox" data-background checked> 底图</label><button type="button" class="secondary" data-undo>撤销</button></div><div class="h3-outline-grid"><div class="h3-outline-stage"><svg role="group" aria-label="校正房间轮廓，拖动角点或点边添加；双指缩放，空白处拖动" preserveAspectRatio="xMidYMid meet" tabindex="0"><image data-image preserveAspectRatio="none"/><g data-fill></g><g data-edges></g><g data-openings pointer-events="none"></g><g data-vertices></g></svg></div><aside class="h3-outline-controls"><p data-selection role="status"></p><div class="h3-outline-coordinates"><label>横向 X（米）<input data-x type="number" step="0.01" aria-label="角点横向坐标，米"></label><label>纵向 Z（米）<input data-z type="number" step="0.01" aria-label="角点纵向坐标，米"></label></div><button type="button" class="secondary" data-align-horizontal>下一墙边水平</button><button type="button" class="secondary" data-align-vertical>下一墙边竖直</button><p data-alignment-report role="status"></p><button type="button" class="secondary" data-add>添加角点</button><button type="button" class="secondary" data-remove>删除选中角点</button><p class="h3-dialog-note">方向键微调角点；Delete 删除。仅修改本次草稿。</p><p data-dialog-error role="alert" tabindex="-1" hidden></p></aside></div></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-dialog-close>取消</button><button type="button" data-apply>应用轮廓</button></footer>';
  this.app.root.append(dialog);this.dialog=dialog;this.q=selector=>dialog.querySelector(selector);this.svg=this.q('svg');
  for(const [selector,action]of [['[data-zoom-in]',()=>this.navigation?.zoomIn()],['[data-zoom-out]',()=>this.navigation?.zoomOut()],['[data-fit]',()=>this.navigation?.fit()],['[data-undo]',()=>this.undo()],['[data-remove]',()=>this.remove()],['[data-add]',()=>this.add()],['[data-align-horizontal]',()=>this.align('horizontal')],['[data-align-vertical]',()=>this.align('vertical')],['[data-apply]',()=>this.apply()]])this.q(selector).onclick=action;
  this.q('[data-background]').oninput=event=>event.stopPropagation();this.q('[data-background]').onchange=event=>{event.stopPropagation();this.q('[data-image]').style.display=this.q('[data-background]').checked?'':'none';};
  for(const axis of ['x','z']){this.q('[data-'+axis+']').oninput=()=>{this.fieldDirty=true;this.paint();};this.q('[data-'+axis+']').onchange=()=>{if(this.fieldDirty)this.numeric();};}
  dialog.addEventListener('keydown',event=>this.keydown(event));
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','pointerleave','lostpointercapture'])this.svg.addEventListener(type,event=>this.pointer(type,event),true);
  dialog.addEventListener('close',()=>{this.cancelDrag();this.active=false;this.token++;this.navigation?.dispose();this.navigation=null;if(this.clickHandler)this.svg.removeEventListener('click',this.clickHandler);});
  document.addEventListener('visibilitychange',()=>{if(!this.active)return;if(document.hidden){this.cancelDrag();if(this.viewState?.viewBox)this.navigation?.fit({viewBox:this.viewState.viewBox});}else this.paint();});
 }
 open(roomId,trigger){
  if(this.active)return false;this.mount();
  const base=JSON.stringify(this.app.layout),draft=this.Model.validate(copy(this.app.layout));if(!draft.rooms.some(room=>room.id===roomId))throw Error('请先选择一个空间');
  this.clearAlignmentReport();this.base=base;this.draft=draft;this.roomId=roomId;this.sourceRevision=this.app.catalogSource?.sourceRevision??this.app.catalog?.sourceRevision??null;this.selected=0;this.history=[];this.error='';this.fieldDirty=false;this.active=true;this.token++;this.drag=null;this.frame=null;this.viewState={};
  const points=this.room().points,x=Math.min(...points.map(p=>p.x)),z=Math.min(...points.map(p=>p.z)),w=Math.max(...points.map(p=>p.x))-x,h=Math.max(...points.map(p=>p.z))-z,pad=Math.max(.5,Math.max(w,h)*.12);
  this.svg.setAttribute('viewBox',[x-pad,z-pad,w+pad*2,h+pad*2].join(' '));
  const image=planImagePlacement(draft.plan,this.room(),this.Model),node=this.q('[data-image]');node.replaceChildren();node.removeAttribute('href');
  node.style.display=image?'':'none';this.q('[data-background]').checked=Boolean(image);this.q('[data-background]').disabled=!image;
  if(image)for(const [key,value]of Object.entries(image))node.setAttribute(key,String(value));
  const token=this.token;this.navigation=mountPlanReviewCanvas({svg:this.svg,taskId:token,isCurrent:id=>this.active&&!document.hidden&&id===this.token,choose(){},isSelected:()=>false,viewState:this.viewState,onViewChange:()=>this.paint()});
  this.clickHandler=event=>this.click(event);this.svg.addEventListener('click',this.clickHandler);this.suppressClick=false;HomeUI.open(this.dialog,trigger);this.paint();return true;
 }
 mark(){if(this.dirty)this.dialog.dispatchEvent(new Event('input',{bubbles:true}));else HomeUI.clean(this.dialog);}
 clearAlignmentReport(){const node=this.q?.('[data-alignment-report]');if(node)node.textContent='';}
 fail(message){this.error=message;this.clearAlignmentReport();this.paint();return false;}
 operate(type,args,{record=true}={}){
  if(!this.current())return this.fail('布局或家庭来源已变化，请保留当前输入并重新打开校正');
  try{const before=this.draft,next=this.model[type](before,this.roomId,...args);if(record&&JSON.stringify(next)!==JSON.stringify(before)){this.history.push(before);if(this.history.length>40)this.history.shift();}this.draft=next;this.error='';this.clearAlignmentReport();this.paint();if(record)this.mark();return true;}catch(error){return this.fail(error.message||'这个轮廓无法应用，请调整角点');}
 }
 align(axis){
  if(this.fieldDirty&&!this.numeric())return false;
  if(!this.current())return this.fail('布局或家庭来源已变化，请重新打开校正');
  try{const before=this.draft,{layout,report}=this.model.align(before,this.roomId,this.selected,axis);
   if(JSON.stringify(layout)!==JSON.stringify(before)){this.history.push(before);if(this.history.length>40)this.history.shift();}
   this.draft=layout;this.error='';this.paint();const node=this.q('[data-alignment-report]');if(node)node.textContent=`墙线已${axis==='vertical'?'竖直':'水平'}对齐；${report.openingDirectionsAdjusted?'本墙门窗方向随墙调整，':'门窗方向未调整，'}门窗中心最大位移 ${(report.maxOpeningShift*1000).toFixed(2)} 毫米。请核对预览后应用。`;this.mark();return true;
  }catch(error){return this.fail(error.message||'墙线无法安全对齐');}
 }
 numeric(){const x=this.q('[data-x]').value,z=this.q('[data-z]').value;if(x.trim()===''||z.trim()===''||!Number.isFinite(Number(x))||!Number.isFinite(Number(z)))return this.fail('请输入有效的角点坐标');const changed=this.operate('move',[this.selected,{x:Number(x),z:Number(z)}]);if(changed){this.fieldDirty=false;this.paint();this.mark();}return changed;}
 add(){if(this.fieldDirty&&!this.numeric())return;const index=this.selected;if(!Number.isInteger(index))return;if(this.operate('insert',[index,.5])){this.selected=index+1;this.paint();}}
 remove(){if(this.fieldDirty&&!this.numeric())return;if(!Number.isInteger(this.selected))return;const index=this.selected;if(this.operate('remove',[index])){this.selected=Math.min(index,this.room().points.length-1);this.paint();}}
 undo(){this.clearAlignmentReport();if(this.drag)this.cancelDrag();if(this.fieldDirty){this.fieldDirty=false;this.error='';const p=this.room().points[this.selected];for(const key of ['x','z'])this.q('[data-'+key+']').value=p?String(p[key]):'';this.paint();this.mark();return;}const prior=this.history.pop();if(!prior)return;this.draft=prior;this.selected=Math.min(this.selected,this.room().points.length-1);this.error='';this.paint();this.mark();}
 keydown(event){
  event.stopPropagation();const input=event.target?.matches?.('input,textarea,select');
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();return;}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();this.undo();return;}
  if(event.key==='Escape')return;
  if(input)return;
  if(['Delete','Backspace'].includes(event.key)){event.preventDefault();this.remove();return;}
  const moves={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]},move=moves[event.key];
  const target=event.target?.closest?.('[data-vertex-index]');if(target&&['Enter',' '].includes(event.key)){event.preventDefault();if(this.fieldDirty&&!this.numeric())return;this.selected=Number(target.dataset.vertexIndex);this.paint();return;}
  if(move&&Number.isInteger(this.selected)){event.preventDefault();if(this.fieldDirty&&!this.numeric())return;const p=this.room().points[this.selected],step=event.altKey ? .01 : event.shiftKey ? .5 : .1;this.operate('move',[this.selected,{x:p.x+move[0]*step,z:p.z+move[1]*step}]);}
 }
 pointer(type,event){
  if(!this.active)return;
  const cancel=()=>{event.preventDefault?.();event.stopImmediatePropagation?.();this.cancelDrag();};
  if(type==='pointerdown'){
   if(this.drag){if(event.pointerId!==this.drag.id)cancel();return;}
   const hit=event.target?.closest?.('[data-vertex-index]');if(!hit||!this.svg.contains(hit)){if(event.isPrimary!==false)this.suppressClick=false;return;}if(event.isPrimary===false||event.button!==undefined&&event.button!==0)return;
   if(!this.current()||document.hidden)return;if(this.fieldDirty&&!this.numeric()){event.preventDefault();event.stopImmediatePropagation();return;}const index=Number(hit.dataset.vertexIndex);if(!Number.isInteger(index)||!this.room().points[index])return;
   event.preventDefault();event.stopImmediatePropagation();this.suppressClick=true;this.selected=index;this.drag={id:event.pointerId,before:this.draft,error:this.error,index};try{this.svg.setPointerCapture?.(event.pointerId);}catch{}this.paint();return;
  }
  if(!this.drag||event.pointerId!==this.drag.id)return;
  if((type==='lostpointercapture'||type==='pointerleave')&&event.target!==this.svg)return;
  if(['pointercancel','pointerleave','lostpointercapture'].includes(type)){cancel();return;}
  if(type==='pointermove'){
   event.preventDefault();event.stopImmediatePropagation();if(document.hidden||!this.current()){this.cancelDrag();return;}
   this.pendingPoint=svgLocalPoint(this.svg,event);if(!this.pendingPoint)return;
   if(this.frame===null)this.frame=this.requestFrame(()=>{this.frame=null;this.flushDrag();});return;
  }
  if(type==='pointerup'){
   event.preventDefault();event.stopImmediatePropagation();this.pendingPoint=svgLocalPoint(this.svg,event)||this.pendingPoint;this.flushDrag();const drag=this.drag;this.drag=null;if(this.frame!==null)this.cancelFrame(this.frame);this.frame=null;this.pendingPoint=null;
   try{this.svg.releasePointerCapture?.(event.pointerId);}catch{}
   if(JSON.stringify(this.draft)!==JSON.stringify(drag.before)){this.history.push(drag.before);if(this.history.length>40)this.history.shift();this.mark();}this.paint();
  }
 }
 flushDrag(){if(!this.drag||!this.pendingPoint)return;const p=this.pendingPoint;this.pendingPoint=null;this.operate('move',[this.drag.index,p],{record:false});}
 cancelDrag(){
  if(this.frame!==null&&this.frame!==undefined)this.cancelFrame(this.frame);this.frame=null;this.pendingPoint=null;const drag=this.drag;this.drag=null;if(!drag)return;
  this.draft=drag.before;this.error=drag.error;try{this.svg.releasePointerCapture?.(drag.id);}catch{}if(this.active)this.paint();
 }
 click(event){
  if(event.defaultPrevented||this.suppressClick&&!(event.detail===0&&!event.pointerType)||!this.current()||document.hidden)return;const hit=event.target?.closest?.('[data-edge-index]');if(!hit||!this.svg.contains(hit))return;
  if(this.fieldDirty&&!this.numeric())return;const index=Number(hit.dataset.edgeIndex),points=this.room().points,a=points[index],b=points[(index+1)%points.length],p=svgLocalPoint(this.svg,event);if(!a||!b||!p)return;
  const dx=b.x-a.x,dz=b.z-a.z,t=((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz);if(this.operate('insert',[index,t])){this.selected=index+1;this.paint();}
 }
 paint(){
  if(!this.active||!this.room())return;const room=this.room(),points=room.points,ns='http://www.w3.org/2000/svg',box=String(this.svg.getAttribute('viewBox')).split(/[\s,]+/).map(Number),rect=this.svg.getBoundingClientRect(),scale=Math.min((rect.width||600)/box[2],(rect.height||400)/box[3]),unit=1/scale;
  const focused=document.activeElement,focusedIndex=this.svg.contains(focused)?focused?.dataset?.vertexIndex:null;
  for(const key of ['fill','edges','openings','vertices'])this.q('[data-'+key+']').replaceChildren();
  const draw=(group,tag,attrs)=>{const n=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,String(v));this.q('[data-'+group+']').append(n);return n;};
  draw('fill','polygon',{points:points.map(p=>p.x+','+p.z).join(' '),fill:'var(--mint,#71d7b4)','fill-opacity':.13,stroke:'none','pointer-events':'none'});
  points.forEach((a,i)=>{const b=points[(i+1)%points.length];draw('edges','line',{x1:a.x,y1:a.z,x2:b.x,y2:b.z,stroke:'var(--mint,#71d7b4)','stroke-width':2*unit,'data-edge-index':i});draw('edges','line',{x1:a.x,y1:a.z,x2:b.x,y2:b.z,stroke:'transparent','stroke-width':44*unit,'data-edge-index':i});});
  for(const opening of room.openings||[]){const a=points[opening.wall],b=points[(opening.wall+1)%points.length],length=Math.hypot(b.x-a.x,b.z-a.z),half=opening.width/length/2,start=opening.offset-half,end=opening.offset+half;
   draw('openings','line',{x1:a.x+(b.x-a.x)*start,y1:a.z+(b.z-a.z)*start,x2:a.x+(b.x-a.x)*end,y2:a.z+(b.z-a.z)*end,stroke:['door','passage','sliding'].includes(opening.type)?'#f0b76d':'#7bbfff','stroke-width':7*unit});}
  points.forEach((p,i)=>{draw('vertices','circle',{cx:p.x,cy:p.z,r:22*unit,fill:'transparent','data-vertex-index':i,role:'button',tabindex:0,'aria-label':`角点 ${i+1}，横向 ${p.x} 米，纵向 ${p.z} 米`,'aria-pressed':i===this.selected});draw('vertices','circle',{cx:p.x,cy:p.z,r:(i===this.selected?8:6)*unit,fill:i===this.selected?'#fff':'#71d7b4',stroke:'#16322d','stroke-width':2*unit,'data-vertex-index':i,'pointer-events':'none'});});
  const chosen=points[this.selected];this.q('[data-selection]').textContent=chosen?`已选角点 ${this.selected+1} · 共 ${points.length} 个`:'请选择角点';
  for(const key of ['x','z'])if(!this.fieldDirty&&document.activeElement!==this.q('[data-'+key+']'))this.q('[data-'+key+']').value=chosen?String(chosen[key]):'';
  this.q('[data-add]').disabled=points.length>=32||!chosen;this.q('[data-undo]').disabled=!this.history.length;this.q('[data-remove]').disabled=points.length<=3||!chosen;this.q('[data-apply]').disabled=!this.dirty||Boolean(this.error&&!this.fieldDirty)||!this.current()||Boolean(this.drag);
  HomeUI.error(this.dialog,this.error||(!this.current()?'布局或家庭来源已变化，当前草稿保留，请重新打开校正':''));
  if(focusedIndex!==null&&focusedIndex!==undefined&&!document.hidden)this.q('[data-vertices]').querySelector(`[data-vertex-index="${focusedIndex}"][tabindex]`)?.focus({preventScroll:true});
 }
 apply(){
  if(!this.active||this.applying)return false;if(this.drag)return this.fail('请先结束角点拖动');if(!this.current())return this.fail('布局或家庭来源已变化，当前草稿已保留');if(this.fieldDirty&&!this.numeric())return false;if(this.error||!this.dirty)return false;
  this.applying=true;try{const next=this.Model.validate(copy(this.draft));if(this.app.commit(next,'轮廓已校正，可撤销；保存布局后保留。')!==true)return this.fail('轮廓尚未应用，当前草稿已保留，请重试');HomeUI.clean(this.dialog);HomeUI.close(this.dialog,{force:true});return true;}catch(error){return this.fail(error.message||'轮廓尚未应用，当前草稿已保留');}finally{this.applying=false;}
 }
 async requestLeave(navigate){if(!this.active)return true;this.cancelDrag();if(this.dirty&&!await HomeUI.confirm({title:'放弃这次轮廓校正？',message:'尚未应用的轮廓修改将被清除，原布局保持。',action:'放弃并离开',cancel:'继续校正'},this.dialog))return false;HomeUI.close(this.dialog,{force:true});navigate?.();return true;}
}
