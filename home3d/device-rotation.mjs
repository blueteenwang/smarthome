import {visibleWorkspaceRects} from './workspace-panels.mjs';
// Layout interaction only: no device API, model call or independent persistence.
export const normalizedDirection = angle => +(((angle + 180) % 360 + 360) % 360 - 180).toFixed(3);
export function rotationFromPointer(start, point, center, initial) {
  if (!start || !point || Math.hypot(point.x-center.x,point.z-center.z)<.02) return initial;
  const bearing = p => Math.atan2(p.x-center.x,p.z-center.z);
  return normalizedDirection(initial+(bearing(point)-bearing(start))*180/Math.PI);
}

export function rotationButtonPosition(point,width,height,blocked=[],size={width:108,height:44}) {
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,Math.max(min,max)));
  const w=size.width,h=size.height,gap=size.gap??24;
  const candidates=[[point.x-w/2,point.y-h-gap],[point.x-w/2,point.y+gap],[point.x+gap,point.y-h/2],[point.x-w-gap,point.y-h/2],[width-w-8,8],[8,8]];
  for(const b of blocked)candidates.push([b.x+b.width+6,point.y-h/2],[b.x-w-6,point.y-h/2],[point.x-w/2,b.y+b.height+6],[point.x-w/2,b.y-h-6]);
  const positions=candidates.map(([x,y])=>({x:clamp(x,8,width-w-8),y:clamp(y,8,height-h-8)}));
  return positions.find(p=>p.x+w<=width-8&&p.y+h<=height-8&&blocked.every(b=>p.x+w+4<=b.x||p.x>=b.x+b.width+4||p.y+h+4<=b.y||p.y>=b.y+b.height+4))||null;
}

export class DeviceRotationControl {
  constructor({host,getState,prepare,preview,commit,cancel,nudge,properties}) {
    Object.assign(this,{host,getState,prepare,preview,commit,cancel,nudge,properties});
    this.step=.01;this.snap=false;
    this.root=document.createElement('div');this.root.className='h3-device-rotation';this.root.hidden=true;
    this.needle=document.createElement('span');this.needle.className='h3-direction-needle';this.needle.textContent='↑';this.needle.setAttribute('aria-hidden','true');
    this.button=document.createElement('button');this.button.type='button';this.button.title='拖动旋转；方向键微调，Shift 加速，Esc 取消';
    this.output=document.createElement('output');this.button.append(this.output,' ▾');this.button.className='h3-transform-angle';
    this.tools=document.createElement('div');this.tools.className='h3-transform-tools';this.tools.setAttribute('role','group');this.tools.setAttribute('aria-label','调整所选物品');
    const make=(text,label,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.title=label;b.setAttribute('aria-label',label);b.onclick=e=>{e.preventDefault();e.stopPropagation();if(!this.drag)action();};return b;};
    this.moveTools=document.createElement('div');this.moveTools.className='h3-transform-row';
    for(const [direction,text,label] of [['left','←','向画面左侧移动'],['up','↑','向画面上方移动'],['down','↓','向画面下方移动'],['right','→','向画面右侧移动']])this.moveTools.append(make(text,label,()=>{this.nudge?.(direction,this.step);this.sync();}));
    this.stepButton=make('1 cm','移动步长，点击切换1、5、10厘米',()=>{this.step=this.step===.01?.05:this.step===.05?.1:.01;this.stepButton.textContent=Math.round(this.step*100)+' cm';});this.moveTools.append(this.stepButton);this.moveTools.hidden=!nudge;
    const turn=document.createElement('div');turn.className='h3-transform-row';this.turnTools=turn;
    this.snapButton=make('15°','旋转按15度吸附',()=>{this.snap=!this.snap;this.snapButton.setAttribute('aria-pressed',String(this.snap));});this.snapButton.setAttribute('aria-pressed','false');
    turn.append(make('−1°','逆向旋转1度',()=>this.turn(-1)),this.button,make('+1°','正向旋转1度',()=>this.turn(1)),this.snapButton);
    if(properties)turn.append(make('属性','展开或收起物品属性',()=>this.properties()));
    this.rotationTools=document.createElement('div');this.rotationTools.className='h3-angle-editor';this.rotationTools.hidden=true;
    const angleRow=document.createElement('div');angleRow.className='h3-angle-editor-row';
    const back=make('移动','返回移动调整',()=>this.closeEditor());
    this.number=document.createElement('input');this.number.type='number';this.number.step='any';this.number.inputMode='decimal';this.number.setAttribute('aria-label','旋转角度（度），输入后按回车');this.number.title='输入角度后按回车，或离开输入框应用';
    this.number.onchange=()=>this.applyEditorAngle(this.number.value);
    this.number.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();this.applyEditorAngle(this.number.value);}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();this.number.value=String(this.getState()?.rotation??0);this.closeEditor();}};
    const quick=(text,label,action)=>{const b=make(text,label,action);b.onpointerdown=e=>{e.preventDefault();e.stopPropagation();};return b;};
    angleRow.append(back,this.number,quick('↶ 90°','左转90度',()=>{if(this.editorOpen&&this.editorId===this.getState()?.id)this.turn(-90);}),quick('90° ↷','右转90度',()=>{if(this.editorOpen&&this.editorId===this.getState()?.id)this.turn(90);}));
    this.slider=document.createElement('input');this.slider.type='range';this.slider.min='-180';this.slider.max='180';this.slider.step='1';this.slider.className='h3-angle-editor-slider';this.slider.setAttribute('aria-label','拖动调整旋转角度');
    this.slider.onpointerdown=e=>{if(e.button===0&&e.isPrimary!==false){e.stopPropagation();this.beginScrub();}};
    this.slider.oninput=()=>this.previewScrub(Number(this.slider.value));
    this.slider.onchange=()=>{if(!this.scrub?.keyboard)this.finishScrub();};
    this.slider.onpointerup=()=>this.finishScrub();this.slider.onpointercancel=()=>this.cancelScrub();
    this.slider.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();this.cancelScrub();}else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))this.beginScrub(true);};
    this.slider.onkeyup=()=>{if(this.scrub?.keyboard)this.finishScrub();};this.slider.onblur=()=>this.finishScrub();
    const presets=document.createElement('div');presets.className='h3-angle-editor-presets';
    for(const value of [0,90,180,-90]){const b=quick(value+'°','方向设为'+value+'度',()=>this.applyEditorAngle(value));b.dataset.anglePreset=String(value);presets.append(b);}
    this.rotationTools.append(angleRow,this.slider,presets);
    this.tools.append(this.moveTools,turn,this.rotationTools);this.root.append(this.needle,this.tools);host.append(this.root);
    this.button.onpointerdown=e=>this.down(e);this.button.onpointermove=e=>this.move(e);this.button.onpointerup=e=>this.up(e);
    this.button.onpointercancel=()=>{this.abort();this.sync();};this.button.onlostpointercapture=()=>{this.abort();this.sync();};
    this.button.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.openEditor();}else this.key(e);};this.button.onclick=e=>{e.preventDefault();e.stopPropagation();if(this.ignoreAngleClick){this.ignoreAngleClick=false;return;}this.openEditor();};
    this.blur=()=>{this.abort();this.sync();};window.addEventListener('blur',this.blur);
  }
  sync() {
    const state=this.getState();
    if(!state || this.drag && this.drag.id!==state.id || this.scrub && this.scrub.id!==state.id || this.editorOpen&&this.editorId!==state.id){this.abort();if(!this.root.hidden)this.root.hidden=true;return;}
    const angle=this.scrub?.angle??this.drag?.angle??state.rotation;
    if(this.rotationTools){
      const setHidden=(node,hidden)=>{if(node.hidden!==hidden)node.hidden=hidden;};
      setHidden(this.rotationTools,!this.editorOpen);setHidden(this.moveTools,Boolean(this.editorOpen)||!this.nudge);setHidden(this.turnTools,Boolean(this.editorOpen));
      const mode=String(Boolean(this.editorOpen));if(this.tools.dataset.angleEditor!==mode)this.tools.dataset.angleEditor=mode;
      const focused=this.host.ownerDocument?.activeElement;
      if(focused!==this.number&&!this.scrub&&this.number.value!==String(angle))this.number.value=String(angle);
      if(!this.scrub&&this.slider.value!==String(angle))this.slider.value=String(angle);
      const valueText=angle+'度';if(this.slider.getAttribute('aria-valuetext')!==valueText)this.slider.setAttribute('aria-valuetext',valueText);
      this.rotationTools.querySelectorAll('[data-angle-preset]').forEach(b=>{const pressed=String(normalizedDirection(Number(b.dataset.anglePreset))===normalizedDirection(angle));if(b.getAttribute('aria-pressed')!==pressed)b.setAttribute('aria-pressed',pressed);});
    }
    const p=state.project(state.center),r=angle*Math.PI/180;
    const end=state.project({x:state.center.x+(state.directionSign??1)*Math.sin(r)*.5,z:state.center.z+Math.cos(r)*.5});
    if(!p.visible){if(!this.root.hidden)this.root.hidden=true;return;}
    if(this.root.hidden)this.root.hidden=false;
    const left=p.x+'px',top=p.y+'px';if(this.root.style.left!==left)this.root.style.left=left;if(this.root.style.top!==top)this.root.style.top=top;
    const width=this.host?.clientWidth,height=this.host?.clientHeight;
    if(width>0&&height>0&&!this.scrub){
      const blocked=this.host.ownerDocument?visibleWorkspaceRects(this.host).map(r=>({x:r.left,y:r.top,width:r.width,height:r.height})):[];
      if(this.tools)blocked.push({x:p.x-16,y:p.y-16,width:32,height:32});
      const target=this.tools||this.button;
      const editorWidth=Math.min(256,width-16),editorHeight=Math.min(146,height-16);
      if(this.tools){for(const [key,value]of [['--angle-editor-width',editorWidth+'px'],['--angle-editor-height',editorHeight+'px']])if(this.tools.style.getPropertyValue?.(key)!==value)this.tools.style.setProperty?.(key,value);}
      let position=rotationButtonPosition(p,width,height,blocked,this.tools?{width:this.editorOpen?editorWidth:256,height:this.editorOpen?editorHeight:this.nudge?100:56,gap:this.editorOpen?20:24}:undefined);
      if(!position&&this.editorOpen)position=rotationButtonPosition(p,width,height,blocked.slice(0,-1),{width:editorWidth,height:editorHeight,gap:20});
      if(this.tools){
        let compact=false;
        if(!position&&!this.editorOpen){position=rotationButtonPosition(p,width,height,blocked,{width:148,height:this.nudge?192:100});compact=true;}
        const mode=compact?'true':'false';if(this.tools.dataset.compact!==mode)this.tools.dataset.compact=mode;
      }
      if(target.hidden!==!position)target.hidden=!position;
      if(!position)return;
      const left=position.x-p.x+'px',top=position.y-p.y+'px';
      if(target.style.left!==left)target.style.left=left;if(target.style.top!==top)target.style.top=top;
    }
    const text=angle+'°',label=`调整${state.label||'设备'}角度，当前 ${angle} 度，点击展开滑条与快捷方向，方向键微调`,title=`点击展开角度滑条与快捷方向；也可左右拖动旋转${state.label||'设备'}`;
    if(this.output.textContent!==text)this.output.textContent=text;if(this.accessibleLabel!==label){this.button.setAttribute('aria-label',label);this.accessibleLabel=label;}
    if(this.button.title!==title)this.button.title=title;
    const transform=`rotate(${Math.atan2(end.x-p.x,-(end.y-p.y))*180/Math.PI}deg)`;if(this.needle.style.transform!==transform)this.needle.style.transform=transform;
  }
  down(e) {
    if(e.button!==0 || e.isPrimary===false || this.drag)return;
    e.preventDefault();e.stopPropagation();if(this.prepare()===false)return;
    const state=this.getState(),start=Number.isFinite(e.clientX)?{clientX:e.clientX}:state?.point(e);if(!state||!start)return;
    this.drag={...state,start,angle:state.rotation,rawAngle:state.rotation,snapOrigin:state.rotation,lastClientX:e.clientX,fine:Boolean(e.shiftKey),pointerId:e.pointerId};
    this.button.setPointerCapture(e.pointerId);this.button.focus();
  }
  move(e) {
    if(!this.drag || e.pointerId!==this.drag.pointerId)return;
    e.preventDefault();e.stopPropagation();
    const d=this.drag,screen=Number.isFinite(d.start.clientX);
    let next;
    if(screen){
      if(!Number.isFinite(e.clientX))return;
      const dx=e.clientX-d.lastClientX;d.lastClientX=e.clientX;
      if(!dx)return;
      if(d.fine!==Boolean(e.shiftKey)){d.fine=Boolean(e.shiftKey);d.rawAngle=d.angle;d.snapOrigin=d.angle;}
      d.rawAngle+=dx*(d.fine?.1:.5);
      next=normalizedDirection(this.snap&&!d.fine?d.snapOrigin+Math.round((d.rawAngle-d.snapOrigin)/15)*15:d.rawAngle);
    }else{
      const point=d.point(e);if(!point)return;
      const raw=d.rotation+(d.directionSign??1)*normalizedDirection(rotationFromPointer(d.start,point,d.center,0));
      next=normalizedDirection(this.snap&&!e.shiftKey?d.rotation+Math.round((raw-d.rotation)/15)*15:raw);
    }
    if(this.preview(next)!==false){d.angle=next;this.sync();}
  }
  up(e) {
    if(!this.drag || e.pointerId!==this.drag.pointerId)return;
    e.preventDefault();e.stopPropagation();this.move(e);
    const d=this.drag;this.drag=null;this.ignoreAngleClick=d.angle!==d.rotation;
    if(this.button.hasPointerCapture?.(d.pointerId))this.button.releasePointerCapture(d.pointerId);
    if(d.angle!==d.rotation)this.commit();else {this.cancel();this.openEditor?.();}this.sync();
  }
  openEditor(){const state=this.getState();if(!state||!this.rotationTools)return;this.editorOpen=true;this.editorId=state.id;this.sync();}
  closeEditor(){this.cancelScrub();this.editorOpen=false;this.sync();}
  applyEditorAngle(value){const state=this.getState();return this.editorOpen&&state?.id===this.editorId?this.applyAngle(value):false;}
  applyAngle(value){
    if(this.drag||this.scrub||String(value).trim()===''||!Number.isFinite(Number(value)))return false;
    const state=this.getState();if(!state||this.editorOpen&&this.editorId!==state.id)return false;
    const angle=normalizedDirection(Number(value));
    if(this.prepare()===false)return false;
    const current=this.getState();if(!current||current.id!==state.id)return false;
    if(angle===normalizedDirection(current.rotation)){if(this.number)this.number.value=String(angle);return true;}
    const ok=this.preview(angle)!==false;let applied=false;if(ok){applied=this.commit()!==false;if(applied&&this.number)this.number.value=String(angle);}else this.cancel();this.sync();return applied;
  }
  beginScrub(keyboard=false){
    if(this.drag||this.scrub||this.rotationTools&&!this.editorOpen)return;
    if(this.prepare()===false)return;
    const state=this.getState();if(!state||this.rotationTools&&this.editorId!==state.id)return;
    this.scrub={id:state.id,rotation:state.rotation,angle:state.rotation,keyboard};
  }
  previewScrub(angle){
    const d=this.scrub,state=this.getState();if(!d)return;
    if(!state||state.id!==d.id){this.cancelScrub();return;}
    if(!Number.isFinite(angle))return;
    const next=normalizedDirection(angle);if(this.preview(next)!==false){d.angle=next;if(this.number)this.number.value=String(next);this.sync();}
  }
  finishScrub(){
    const d=this.scrub;if(!d)return;this.scrub=null;
    const state=this.getState();if(!state||state.id!==d.id){this.cancel();this.sync();return;}
    if(normalizedDirection(d.angle)!==normalizedDirection(d.rotation))this.commit();else this.cancel();this.sync();
  }
  cancelScrub(){if(!this.scrub)return;this.scrub=null;this.cancel();this.sync();}
  abort() {
    const scrub=this.scrub;this.scrub=null;this.editorOpen=false;if(this.tools?.dataset?.angleEditor==='true')this.tools.dataset.angleEditor='false';
    if(scrub)this.cancel();
    if(!this.drag)return;
    const d=this.drag;this.drag=null;
    if(this.button.hasPointerCapture?.(d.pointerId))this.button.releasePointerCapture(d.pointerId);
    this.cancel();
  }
  turn(delta) {
    if(this.drag||this.scrub||this.prepare()===false)return;
    const state=this.getState();if(!state)return;
    if(this.preview(normalizedDirection(state.rotation+delta))!==false){this.commit();if(this.number)this.number.value=String(this.getState()?.rotation??state.rotation);}else this.cancel();this.sync();
  }
  key(e) {
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();this.abort();this.sync();return;}
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||this.drag)return;
    e.preventDefault();e.stopPropagation();if(this.prepare()===false)return;
    const state=this.getState();if(!state)return;
    const delta=(['ArrowRight','ArrowUp'].includes(e.key)?1:-1)*(e.shiftKey?15:1);
    if(this.preview(normalizedDirection(state.rotation+delta))!==false)this.commit();else this.cancel();this.sync();
  }
  dispose(){this.abort();window.removeEventListener('blur',this.blur);this.root.remove();}
}
