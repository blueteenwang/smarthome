/** Expand only registry-declared family/HA aliases, never infer IDs from labels. */
export function spaceReferenceMap(spaces,registry={}){
 const rooms=Array.isArray(registry.rooms)?registry.rooms:[],areas=Array.isArray(registry.sourceAreas)?registry.sourceAreas:[];
 return new Map((spaces||[]).map(space=>{
  const refs=new Set([space.id,space.registryId].filter(v=>typeof v==='string'&&v));
  const owners=rooms.filter(r=>r.id===space.registryId||r.id===space.id);
  if(owners.length===1){const owner=owners[0];refs.add(owner.id);for(const area of areas)if(area.spaceId===owner.id)refs.add(area.id);for(const area of owner.sources||[])if(area.spaceId===owner.id||area.id===owner.id)refs.add(area.id);}
  // Unmanaged HA rooms can also be represented directly by their registry ID.
  for(const area of areas)if(refs.has(area.id)&&area.spaceId)refs.add(area.spaceId);
  return [space.id,[...refs]];
 }));
}
/* Optional visual installation settings; no capture or device execution. */
export function poseFromPlacement(layout,camera,G=globalThis.HomeLayout){
 const d=layout?.devices?.find(d=>d.entityId===camera?.haEntityId),r=layout?.rooms?.find(r=>r.id===d?.roomId);if(!r||!d||!G)return null;
 const p=G.localToWorld(r,d);
 // Camera mesh lens faces +z; device +rotation and room -rotation are THREE yaw.
 const yaw=((180-Number(d.rotation||0)+Number(r.rotation||0)+540)%360)-180;
 return {version:1,roomId:r.id,x:p.x,z:p.z,y:Math.max(.5,Math.min(6,Number(d.y)||2.4)),yaw,pitch:30,hfov:90,imageModel:'rectilinear'};
}
export function poseCone(pose,length=2){const a=pose.yaw*Math.PI/180,h=pose.hfov*Math.PI/360;return [{x:pose.x,z:pose.z},...[-h,h].map(offset=>({x:pose.x+Math.sin(a+offset)*length,z:pose.z-Math.cos(a+offset)*length}))];}
export function createCameraPoseEditor({host,form,getCamera,getSpaceIds,fetchLayout=async()=>{const r=await fetch('/api/home3d/layout',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('无法读取户型，请重试');return r.json();}}){
 const doc=host.ownerDocument,NS='http://www.w3.org/2000/svg';let generation=0,layout=null,pose=null,camera=null,touched=false,existing=false,ready=false;
 host.innerHTML='<summary>空间位置与朝向（可选）</summary><p class="hint">复用 3D 摄像头位置；在平面上点选或拖动位置，用箭头对准拍摄方向。开启后自动估计人和宠物的位置，无需四点校准。广角画面仅作估计，鱼眼画面请使用目标位置校准。</p><p data-pose-status role="status"></p><button type="button" data-pose-retry hidden>重新读取户型</button><div data-pose-content hidden><label class="camera-pose-enable"><input type="checkbox" data-pose-enabled>启用目标位置估算</label><svg data-pose-map role="application" aria-label="摄像头位置和拍摄方向，点击或拖动位置，方向键微调位置" tabindex="0"></svg><p class="hint">箭头为拍摄方向；阴影是水平视野示意，实际定位还会结合安装高度与俯角。</p><div class="camera-pose-controls"></div></div>';
 const q=s=>host.querySelector(s),status=q('[data-pose-status]'),enabled=q('[data-pose-enabled]'),map=q('[data-pose-map]'),controls=q('.camera-pose-controls');
 const fields=[['yaw','拍摄方向',-180,180,1,'°'],['y','镜头离地高度',.5,6,.1,'米'],['pitch','向下俯角',5,85,1,'°'],['hfov','水平视野',20,140,1,'°']];
 const dirty=()=>{touched=true;form.dispatchEvent(new Event('input',{bubbles:true}));};
 for(const [key,label,min,max,step,unit]of fields){const el=doc.createElement('label'),name=doc.createElement('span'),out=doc.createElement('output'),input=doc.createElement('input');name.textContent=label;input.type='range';input.min=min;input.max=max;input.step=step;input.dataset.poseField=key;input.setAttribute('aria-label',label);input.addEventListener('input',()=>{if(!pose)return;pose[key]=Number(input.value);enabled.checked=true;dirty();render();});el.append(name,out,input);controls.append(el);input.unit=unit;}
 const fallbackRoom=()=>{const refs=new Set(getSpaceIds());if(!camera?.spaceId||!refs.has(camera.spaceId))return null;const matches=(layout?.devices||[]).filter(d=>d.entityId===camera.haEntityId);if(matches.length!==1)return null;return (layout?.rooms||[]).find(r=>r.id===matches[0].roomId)||null;};
 const rooms=()=>{const refs=new Set(getSpaceIds()),direct=(layout?.rooms||[]).filter(r=>refs.has(r.id)||refs.has(r.spaceId));if(direct.length)return direct;const exact=fallbackRoom();return exact?[exact]:[];};
 function render(){
  const G=globalThis.HomeLayout,rs=rooms();map.replaceChildren();if(!rs.length)return;
  const points=rs.flatMap(r=>r.points.map(p=>G.localToWorld(r,p))),xs=points.map(p=>p.x),zs=points.map(p=>p.z),left=Math.min(...xs)-.4,top=Math.min(...zs)-.4,w=Math.max(...xs)-left+.4,h=Math.max(...zs)-top+.4;map.setAttribute('viewBox',`${left} ${top} ${w} ${h}`);
  const shape=(tag,attrs)=>{const el=doc.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))el.setAttribute(k,v);map.append(el);return el;};
  for(const r of rs){const ps=r.points.map(p=>G.localToWorld(r,p));shape('polygon',{points:ps.map(p=>`${p.x},${p.z}`).join(' '),fill:'var(--panel2,#293339)',stroke:'var(--muted,#879599)','stroke-width':.025});const c=G.localToWorld(r,G.interior(r.points));const t=shape('text',{x:c.x,y:c.z,'font-size':.19,'text-anchor':'middle',fill:'var(--text,#eee)'});t.textContent=r.name||'空间';}
  if(pose){const cone=poseCone(pose,Math.min(3,Math.max(w,h)*.4));shape('polygon',{points:cone.map(p=>`${p.x},${p.z}`).join(' '),fill:enabled.checked?'#80d4b855':'#99aabb33'});const a=pose.yaw*Math.PI/180,tip={x:pose.x+Math.sin(a)*.7,z:pose.z-Math.cos(a)*.7};shape('line',{x1:pose.x,y1:pose.z,x2:tip.x,y2:tip.z,stroke:'#80d4b8','stroke-width':.075});shape('circle',{cx:tip.x,cy:tip.z,r:.08,fill:'#80d4b8'});shape('circle',{cx:pose.x,cy:pose.z,r:.13,fill:'#80d4b8',stroke:'#fff','stroke-width':.035});}
  for(const[key]of fields){const input=q(`[data-pose-field="${key}"]`);input.disabled=!pose;input.value=pose?.[key]??0;input.previousElementSibling.textContent=pose?`${Number(pose[key]).toFixed(key==='y'?1:0)} ${input.unit}`:'请先选择位置';}
 }
 function place(point){if(!ready)return;const G=globalThis.HomeLayout,r=rooms().find(r=>G.inside(G.worldToLocal(r,point),r.points));if(!r)return;pose={version:1,y:2.4,yaw:0,pitch:30,hfov:90,imageModel:'rectilinear',...pose,roomId:r.id,x:+point.x.toFixed(3),z:+point.z.toFixed(3)};enabled.checked=true;dirty();status.textContent='已设置安装位置；请确认箭头与实际拍摄方向一致。';render();}
 function eventPoint(e){const p=map.createSVGPoint();p.x=e.clientX;p.y=e.clientY;return p.matrixTransform(map.getScreenCTM().inverse());}
 let dragging=false;map.addEventListener('pointerdown',e=>{if(!ready)return;e.preventDefault();dragging=true;map.setPointerCapture(e.pointerId);const p=eventPoint(e);place({x:p.x,z:p.y});});map.addEventListener('pointermove',e=>{if(dragging){const p=eventPoint(e);place({x:p.x,z:p.y});}});for(const type of['pointerup','pointercancel'])map.addEventListener(type,()=>{dragging=false;});
 map.addEventListener('keydown',e=>{if(!pose||!ready)return;const d={ArrowLeft:[-.05,0],ArrowRight:[.05,0],ArrowUp:[0,-.05],ArrowDown:[0,.05]}[e.key];if(d){e.preventDefault();place({x:pose.x+d[0],z:pose.z+d[1]});}});
 enabled.addEventListener('change',()=>{dirty();render();});
 async function load(){const own=++generation;ready=false;q('[data-pose-content]').hidden=true;q('[data-pose-retry]').hidden=true;status.textContent='正在读取已有空间位置…';try{const value=await fetchLayout();if(own!==generation||!host.isConnected)return;layout=value.layout||value;const rs=rooms();if(!rs.length){status.textContent='请先关联已有 3D 户型的空间，再设置位置。';return;}pose=camera?.spatialPose?structuredClone(camera.spatialPose):poseFromPlacement(layout,camera);if(pose&&!rs.some(r=>r.id===pose.roomId))pose=null;enabled.checked=Boolean(camera?.spatialPose);ready=true;q('[data-pose-content]').hidden=false;status.textContent=pose?(existing?'已读取保存的位置与视野。':'已复用 3D 摄像头位置，请确认朝向与视野后启用。'):'在平面上点击摄像头安装位置，再调整拍摄方向。';render();}catch{if(own!==generation)return;status.textContent='无法读取户型；其他摄像头设置仍可保存。';q('[data-pose-retry]').hidden=false;}}
 q('[data-pose-retry]').onclick=load;
 return{open(c){camera=c||getCamera();existing=Boolean(camera?.spatialPose);touched=false;pose=null;layout=null;host.open=false;load();},refresh(){if(!touched)load();else render();},value(){if(!touched)return undefined;if(!enabled.checked)return null;if(!ready||!pose)throw Error('请先在户型中选择摄像头位置');if(!rooms().some(r=>r.id===pose.roomId))throw Error('摄像头位置不在所选覆盖空间，请重新选择');return structuredClone(pose);},close(){generation++;ready=false;},get resolvedSpaceId(){const refs=new Set(getSpaceIds());if((layout?.rooms||[]).some(r=>refs.has(r.id)||refs.has(r.spaceId)))return null;return fallbackRoom()?.spaceId||null;},get ready(){return ready;}};
}
