// View navigation only. Selection always goes through the review task's guard.
export function mountPlanReviewCanvas({svg,taskId,isCurrent,choose,isSelected,viewState,onViewChange}={}){
  if(!svg||typeof isCurrent!=='function'||typeof choose!=='function'||typeof isSelected!=='function')throw Error('轮廓核对画布参数无效');
  const parse=value=>{const a=Array.isArray(value)?value.map(Number):String(value||'').trim().split(/[\s,]+/).map(Number);return a.length===4&&a.every(Number.isFinite)&&a[2]>0&&a[3]>0?a:null;};
  const original=parse(svg.getAttribute?.('viewBox'))||parse(viewState?.viewBox);if(!original)throw Error('轮廓核对画布尺寸无效');
  let live=true,drag=null,pinch=null,suppressClick=false;
  const pointers=new Map(),captured=new Set(),listeners=[];
  const current=()=>live&&isCurrent(taskId)===true;
  const restored=parse(viewState?.viewBox);let box=restored||[...original];
  const touchAction=svg.style?.touchAction;
  if(svg.style)svg.style.touchAction='none';
  const listen=(name,fn,options)=>{svg.addEventListener(name,fn,options);listeners.push([name,fn,options]);};
  function apply(next,notify=true){
    if(!current()||!parse(next))return false;
    box=[...next];svg.setAttribute('viewBox',box.join(' '));
    const state={viewBox:[...box]};if(viewState)viewState.viewBox=[...box];
    if(notify)onViewChange?.(state);return true;
  }
  function candidate(target){
    if(!target||!svg.contains(target))return null;
    const node=target.closest?.('[data-candidate-id]')||target;
    if(!svg.contains(node))return null;
    const id=node.dataset?.candidateId??node.getAttribute?.('data-candidate-id');
    return typeof id==='string'&&id?id:null;
  }
  function select(event){
    if(!current())return;
    const id=candidate(event.target);if(!id)return;
    event.preventDefault?.();event.stopPropagation?.();
    choose(id,!isSelected(id));
  }
  function capture(id){try{svg.setPointerCapture?.(id);captured.add(id);}catch{}}
  function release(id){captured.delete(id);try{svg.releasePointerCapture?.(id);}catch{}}
  function clearGesture(){
    drag=null;pinch=null;pointers.clear();
    for(const id of [...captured])release(id);
  }
  function cancelGesture(){if(drag||pinch||pointers.size)suppressClick=true;clearGesture();}
  function screenMap(){
    try{
      const m=svg.getScreenCTM?.(),det=m&&m.a*m.d-m.b*m.c;
      if(m&&[m.a,m.b,m.c,m.d,m.e,m.f,det].every(Number.isFinite)&&Math.abs(det)>1e-12)
        return {a:m.d/det,b:-m.b/det,c:-m.c/det,d:m.a/det,e:(m.c*m.f-m.d*m.e)/det,f:(m.b*m.e-m.a*m.f)/det};
    }catch{}
    const rect=svg.getBoundingClientRect();if(!(rect.width>0&&rect.height>0))return null;
    const mode=svg.getAttribute('preserveAspectRatio')||'xMidYMid meet';
    if(mode.trim()==='none')return {a:box[2]/rect.width,b:0,c:0,d:box[3]/rect.height,e:box[0]-rect.left*box[2]/rect.width,f:box[1]-rect.top*box[3]/rect.height};
    const scale=(mode.includes('slice')?Math.max:Math.min)(rect.width/box[2],rect.height/box[3]);
    const alignX=mode.includes('xMin')?0:mode.includes('xMax')?1:.5,alignY=mode.includes('YMin')?0:mode.includes('YMax')?1:.5;
    const left=rect.left+(rect.width-box[2]*scale)*alignX,top=rect.top+(rect.height-box[3]*scale)*alignY;
    return {a:1/scale,b:0,c:0,d:1/scale,e:box[0]-left/scale,f:box[1]-top/scale};
  }
  const point=(map,x,y)=>({x:map.a*x+map.c*y+map.e,y:map.b*x+map.d*y+map.f});
  function zoom(multiplier,event){
    if(!current())return false;
    cancelGesture();
    const scale=box[2]/original[2],nextScale=Math.max(.15,Math.min(4,scale*multiplier));
    if(Math.abs(nextScale-scale)<1e-10)return false;
    const map=event?screenMap():null,p=map&&point(map,event.clientX,event.clientY);
    const rx=p?Math.max(0,Math.min(1,(p.x-box[0])/box[2])):.5,rz=p?Math.max(0,Math.min(1,(p.y-box[1])/box[3])):.5;
    const w=original[2]*nextScale,h=original[3]*nextScale;
    return apply([box[0]+(box[2]-w)*rx,box[1]+(box[3]-h)*rz,w,h]);
  }
  listen('click',event=>{if(!current())return;if(suppressClick&&!(event.detail===0&&!event.pointerType)){event.preventDefault?.();event.stopPropagation?.();return;}select(event);});
  listen('keydown',event=>{
    if(event.isComposing||event.repeat||!['Enter',' ','Spacebar'].includes(event.key))return;
    select(event);
  });
  const position=event=>({x:event.clientX,y:event.clientY});
  const validPosition=p=>Number.isFinite(p.x)&&Number.isFinite(p.y);
  function startSingle(id){
    pinch=null;const p=pointers.get(id),map=screenMap();
    drag=p&&map?{id,x:p.x,y:p.y,point:point(map,p.x,p.y),map,box:[...box],moved:false}:null;
  }
  function startPinch(){
    drag=null;const [a,b]=pointers.values(),map=screenMap();if(!a||!b||!map)return;
    const distance=Math.hypot(b.x-a.x,b.y-a.y);if(distance<2){pinch=null;return;}
    const midpoint={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    pinch={map,box:[...box],distance,anchor:point(map,midpoint.x,midpoint.y)};
    for(const id of pointers.keys())capture(id);
  }
  listen('pointerdown',event=>{
    if(!current()){cancelGesture();return;}
    if(event.button!==undefined&&event.button!==0||!svg.contains(event.target))return;
    const p=position(event);if(!validPosition(p))return;
    if(pointers.has(event.pointerId))return;
    if(!pointers.size)suppressClick=false;
    pointers.set(event.pointerId,p);
    if(pointers.size>2){suppressClick=true;clearGesture();return;}
    if(pointers.size===2){suppressClick=true;event.preventDefault?.();startPinch();return;}
    startSingle(event.pointerId);
  });
  listen('pointermove',event=>{
    if(!current()){cancelGesture();return;}
    if(!pointers.has(event.pointerId))return;
    const p=position(event);if(!validPosition(p)){cancelGesture();return;}
    pointers.set(event.pointerId,p);
    if(pointers.size===2){
      suppressClick=true;event.preventDefault?.();
      if(!pinch){startPinch();return;}
      const [a,b]=pointers.values(),distance=Math.hypot(b.x-a.x,b.y-a.y);if(distance<2)return;
      const scale=pinch.box[2]/original[2],nextScale=Math.max(.15,Math.min(4,scale*pinch.distance/distance));
      const ratio=nextScale/scale,midpoint=point(pinch.map,(a.x+b.x)/2,(a.y+b.y)/2);
      apply([pinch.anchor.x-(midpoint.x-pinch.box[0])*ratio,pinch.anchor.y-(midpoint.y-pinch.box[1])*ratio,pinch.box[2]*ratio,pinch.box[3]*ratio]);return;
    }
    if(!drag||drag.id!==event.pointerId)return;
    const dx=p.x-drag.x,dy=p.y-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<6)return;
    const next=point(drag.map,p.x,p.y);
    if(!drag.moved)capture(event.pointerId);
    drag.moved=true;suppressClick=true;event.preventDefault?.();
    apply([drag.box[0]-(next.x-drag.point.x),drag.box[1]-(next.y-drag.point.y),drag.box[2],drag.box[3]]);
  },{passive:false});
  listen('pointerup',event=>{
    if(!current()){cancelGesture();return;}
    if(!pointers.has(event.pointerId))return;
    const wasPinch=Boolean(pinch)||pointers.size>1;
    suppressClick||=wasPinch||Boolean(drag?.moved);
    pointers.delete(event.pointerId);drag=null;pinch=null;release(event.pointerId);
    if(pointers.size===1){startSingle(pointers.keys().next().value);return;}
    clearGesture();
  });
  listen('pointercancel',()=>cancelGesture());
  listen('pointerleave',event=>{if(pointers.has(event.pointerId))cancelGesture();});
  listen('lostpointercapture',event=>{if(event.target===svg&&captured.has(event.pointerId))cancelGesture();});
  listen('wheel',event=>{
    if(!current()||!(event.ctrlKey||event.metaKey)||!Number.isFinite(event.deltaY)||!event.deltaY)return;
    event.preventDefault?.();suppressClick=true;
    zoom(event.deltaY<0?1/1.35:1.35,event);
  },{passive:false});
  apply(box,false);
  return {
    zoomIn:()=>zoom(1/1.35),zoomOut:()=>zoom(1.35),fit:(options)=>{const requested=options===undefined?original:parse(options?.viewBox);if(!requested)return false;cancelGesture();return apply([...requested]);},
    dispose(){if(!live)return;live=false;clearGesture();for(const [name,fn,options]of listeners)svg.removeEventListener(name,fn,options);if(svg.style?.touchAction==='none')svg.style.touchAction=touchAction||'';},
  };
}
