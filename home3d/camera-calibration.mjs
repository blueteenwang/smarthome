import {svgLocalPoint} from './room-outline-editor.mjs';
const G=globalThis.HomeLayout;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function calibrationRooms(layout,camera){
  const explicit=camera.allowedRoomIds||camera.roomIds;
  if(Array.isArray(explicit)&&explicit.length)return layout.rooms.filter(room=>explicit.includes(room.id));
  const refs=new Set([camera.spaceId,...(camera.spaceReferences||[])].filter(value=>typeof value==='string'));
  return layout.rooms.filter(room=>refs.has(room.spaceId));
}
export function cameraImagePoint(image,event){const r=image.getBoundingClientRect();if(!r.width||!r.height)return null;const x=(event.clientX-r.left)/r.width,y=(event.clientY-r.top)/r.height;return x>=0&&x<=1&&y>=0&&y<=1?{x,y}:null;}
export async function clearCameraCalibration({app,camera,sourceRevision,isCurrent=()=>true,confirm}={}) {
  if(!camera?.calibration||!isCurrent())throw Error('摄像头或户型已变化，请重新读取后操作。');
  const accepted=await (confirm||(()=>globalThis.HomeUI.confirm({title:'清除位置校准？',message:camera.spatialPose?'清除四点精度修正后，恢复安装位置与视野的自动估算。要停止目标定位，可在摄像头设置关闭；不会停止摄像头或操作设备。':'清除后仅显示空间内检测数量，不再显示人或宠物的估计位置；可随时重新校准，不会停止摄像头或操作设备。',action:'清除位置校准'})))();
  if(!accepted)return null;
  if(!isCurrent())throw Error('摄像头或户型已变化，未清除校准，请重新读取后操作。');
  return app.api('/api/home3d/cameras/'+encodeURIComponent(camera.id)+'/calibration',{method:'DELETE',body:JSON.stringify({sourceRevision})});
}
export function openCameraCalibration({app,camera,sourceRevision,trigger,onSaved}={}){
  if(!camera?.id||!app?.active||app.edit||app.busy)return false;
  const rooms=calibrationRooms(app.layout,camera);if(!rooms.length){app.status('请先将摄像头关联到户型中的空间，再校准位置。',true);return false;}
  const layoutRevision=app.layout.revision;
  const geometry=JSON.stringify(rooms.map(room=>({id:room.id,x:room.x,z:room.z,rotation:room.rotation,points:room.points}))),source=app.catalogSource?.sourceRevision;
  const world=rooms.flatMap(room=>room.points.map(point=>G.localToWorld(room,point))),xs=world.map(p=>p.x),zs=world.map(p=>p.z),minX=Math.min(...xs)-.2,minZ=Math.min(...zs)-.2,width=Math.max(.5,Math.max(...xs)-minX+.2),depth=Math.max(.5,Math.max(...zs)-minZ+.2);
  const dialog=document.createElement('dialog');dialog.className='hs-dialog h3-camera-calibration';dialog.setAttribute('aria-label','校准目标位置');
  dialog.innerHTML=`<form><header class="hs-dialog-header"><h2>校准目标位置</h2><button type="button" data-dialog-close aria-label="关闭">×</button></header><div class="hs-dialog-body"><p>${esc(camera.name)} · 可选设置：仅改善人和宠物在 3D 中的估计位置，不影响看画面和控制设备。在画面和户型中依次选相同的地面位置，至少四组，尽量分散。仅估计地面目标位置，不识别成员身份。固定视角适用；摄像头移动、转动或变焦后需重新校准。键盘可用方向键移动光标、回车选点。</p><p data-instruction role="status"></p><div class="h3-camera-calibration-grid"><section><h3>摄像头画面</h3><div class="h3-camera-calibration-image"><div data-image-placeholder role="status">正在获取摄像头画面…</div><img data-camera-image alt="用于地面标定的摄像头画面" hidden><svg data-image-points viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="选择画面地面点" role="group"></svg></div><button type="button" data-refresh>刷新画面</button><span data-image-status role="status"></span></section><section><h3>户型地面</h3><svg data-floor-map viewBox="${minX} ${minZ} ${width} ${depth}" role="group" aria-label="选择对应户型地面点">${rooms.map(room=>`<polygon points="${room.points.map(point=>{const p=G.localToWorld(room,point);return p.x+','+p.z;}).join(' ')}"></polygon><text x="${G.localToWorld(room,G.interior(room.points)).x}" y="${G.localToWorld(room,G.interior(room.points)).z}">${esc(room.name)}</text>`).join('')}<g data-floor-points></g></svg></section></div><ol data-point-list></ol><div class="h3-row-actions"><button type="button" data-undo>撤销上一点</button><button type="button" data-clear>重新选择</button>${camera.calibration?'<button type="button" data-remove-calibration>清除位置校准</button>':''}</div><p data-dialog-error role="alert" hidden></p></div><footer class="hs-dialog-footer"><button type="button" data-dialog-close>取消</button><button type="submit" class="hs-primary">保存校准</button></footer></form>`;
  app.root.append(dialog);const q=selector=>dialog.querySelector(selector),form=q('form'),image=q('[data-camera-image]'),imagePoints=q('[data-image-points]'),map=q('[data-floor-map]');
  let pairs=[],pending=null,loaded=false,refreshing=false,busy=false,imageSize=null,frameToken=null,imageUrl=null,frameRequest=null,frameGeneration=0,closed=false,frameError='';
  let imageCursor={x:.5,y:.5},floorCursor={x:minX+width/2,z:minZ+depth/2};imagePoints.tabIndex=0;map.tabIndex=0;
  const dirty=()=>form.dispatchEvent(new Event('input',{bubbles:true}));
  const current=()=>app.active&&!app.edit&&!app.busy&&layoutRevision===app.layout.revision&&source===(app.catalogSource?.sourceRevision)&&geometry===JSON.stringify(calibrationRooms(app.layout,camera).map(room=>({id:room.id,x:room.x,z:room.z,rotation:room.rotation,points:room.points})));
  function render(){q('[data-instruction]').textContent=!loaded?(refreshing?'正在获取摄像头画面…':frameError?'画面读取失败，请刷新画面后重试。':'请先刷新摄像头画面。'):pending?`第 ${pairs.length+1} 组：请点户型中对应的地面位置。`:`第 ${pairs.length+1} 组：请先点摄像头画面中的地面位置。`;
    image.hidden=!loaded;imagePoints.hidden=!loaded;imagePoints.tabIndex=loaded?0:-1;map.tabIndex=loaded?0:-1;map.setAttribute('aria-disabled',String(!loaded));
    const placeholder=q('[data-image-placeholder]');if(placeholder){placeholder.hidden=loaded;placeholder.textContent=refreshing?'正在获取摄像头画面…':frameError||'请刷新摄像头画面后选点。';}
    imagePoints.innerHTML=[...pairs.map((pair,i)=>`<circle cx="${pair.image.x*1000}" cy="${pair.image.y*1000}" r="12"></circle><text x="${pair.image.x*1000+15}" y="${pair.image.y*1000}">${i+1}</text>`),...(pending?[`<circle cx="${pending.x*1000}" cy="${pending.y*1000}" r="14" class="pending"></circle>`]:[])].join('');
    q('[data-floor-points]').innerHTML=pairs.map((pair,i)=>`<circle cx="${pair.floor.x}" cy="${pair.floor.z}" r="${width*.014}"></circle><text x="${pair.floor.x+width*.02}" y="${pair.floor.z}">${i+1}</text>`).join('');q('[data-point-list]').innerHTML=pairs.map((_pair,i)=>`<li>第 ${i+1} 组已对应</li>`).join('');q('[data-undo]').disabled=busy||!pairs.length&&!pending;q('[data-clear]').disabled=busy||!pairs.length&&!pending;q('[type=submit]').disabled=busy||!loaded||Boolean(pending)||pairs.length<4||pairs.length>12;q('[data-refresh]').disabled=busy||refreshing;const remove=q('[data-remove-calibration]');if(remove)remove.disabled=busy;
  }
  function releaseImage(){frameRequest?.abort();frameRequest=null;if(imageUrl){URL.revokeObjectURL(imageUrl);imageUrl=null;}}
  function cleanup(){closed=true;frameGeneration++;releaseImage();}
  dialog.addEventListener?.('close',cleanup,{once:true});
  async function load(){
    const generation=++frameGeneration;releaseImage();refreshing=true;loaded=false;imageSize=null;frameToken=null;frameError='';pairs=[];pending=null;q('[data-image-status]').textContent='正在读取…';render();
    const abort=frameRequest=new AbortController(),timeout=setTimeout(()=>abort.abort(),12000);
    try{
      const response=await fetch('/api/home3d/cameras/'+encodeURIComponent(camera.id)+'/calibration-frame',{credentials:'same-origin',cache:'no-store',signal:abort.signal});
      if(!response.ok){let message='摄像头标定画面暂不可用，请稍后重试。';try{message=(await response.json()).error||message;}catch{}throw Error(message);}
      const token=response.headers.get('X-Camera-Calibration-Token'),cameraSource=response.headers.get('X-Camera-Source-Revision'),revision=response.headers.get('X-Camera-Layout-Revision');
      if(!token||!/^[a-zA-Z0-9_-]{16,160}$/.test(token))throw Error('标定画面缺少有效来源凭据，请重试。');
      if(cameraSource&&cameraSource!==String(sourceRevision)||revision!==null&&revision!==''&&Number(revision)!==layoutRevision)throw Error('户型或摄像头来源已变化，请关闭后重新校准。');
      const blob=await response.blob();if(blob.type!=='image/jpeg'||blob.size===0||blob.size>3*1024*1024)throw Error('标定画面格式无效，请刷新后重试。');
      if(closed||generation!==frameGeneration)return;if(!current())throw Error('户型或摄像头来源已变化，请关闭后重新校准。');
      frameToken=token;imageUrl=URL.createObjectURL(blob);image.src=imageUrl;
    }catch(error){if(closed||generation!==frameGeneration)return;refreshing=false;loaded=false;frameToken=null;frameError=error.name==='AbortError'?'读取画面超时，请刷新重试':error.message||'画面暂不可用，请刷新重试';q('[data-image-status]').textContent=frameError;render();}
    finally{clearTimeout(timeout);if(frameRequest===abort)frameRequest=null;}
  }
  image.onload=()=>{if(closed||!frameToken||image.currentSrc&&image.currentSrc!==imageUrl)return;refreshing=false;loaded=true;frameError='';imageSize={width:image.naturalWidth,height:image.naturalHeight};image.parentElement?.style?.setProperty?.('--calibration-image-ratio',String(image.naturalWidth/image.naturalHeight));q('[data-image-status]').textContent='已固定本次标定画面；请选择同一画面中的地面点';render();};
  image.onerror=()=>{if(closed)return;refreshing=false;loaded=false;frameToken=null;frameError='画面无法显示，请刷新重试';q('[data-image-status]').textContent=frameError;render();};
  function chooseImage(point){if(busy||!loaded||pending||pairs.length>=12||!point)return;pending=point;dirty();render();}
  function chooseFloor(floor){if(busy||!loaded||!pending||!floor||!rooms.some(room=>G.inside(G.worldToLocal(room,floor),room.points)))return;pairs.push({image:pending,floor});pending=null;dirty();render();}
  imagePoints.onclick=event=>chooseImage(cameraImagePoint(image,event));map.onclick=event=>chooseFloor(svgLocalPoint(map,event));
  function keyboard(event,kind){if(busy||!loaded)return;if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter',' '].includes(event.key))return;event.preventDefault();const cursor=kind==='image'?imageCursor:floorCursor;if(event.key==='Enter'||event.key===' '){(kind==='image'?chooseImage:chooseFloor)({...cursor});return;}const step=(event.shiftKey?5:1)*.02;if(kind==='image'){cursor.x=Math.max(0,Math.min(1,cursor.x+(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0)));cursor.y=Math.max(0,Math.min(1,cursor.y+(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0)));}else{cursor.x=Math.max(minX,Math.min(minX+width,cursor.x+(event.key==='ArrowLeft'?-step*width:event.key==='ArrowRight'?step*width:0)));cursor.z=Math.max(minZ,Math.min(minZ+depth,cursor.z+(event.key==='ArrowUp'?-step*depth:event.key==='ArrowDown'?step*depth:0)));}render();const svg=kind==='image'?imagePoints:q('[data-floor-points]'),x=kind==='image'?cursor.x*1000:cursor.x,y=kind==='image'?cursor.y*1000:cursor.z;svg.insertAdjacentHTML('beforeend',`<circle class="keyboard-cursor" cx="${x}" cy="${y}" r="${kind==='image'?18:width*.018}"></circle>`);}
  imagePoints.onkeydown=event=>keyboard(event,'image');map.onkeydown=event=>keyboard(event,'floor');
  q('[data-undo]').onclick=()=>{if(pending)pending=null;else pairs.pop();dirty();render();};q('[data-clear]').onclick=()=>{pairs=[];pending=null;dirty();render();};q('[data-refresh]').onclick=()=>{if(!pairs.length&&!pending)load();else{globalThis.HomeUI.error(dialog,'刷新会改变标定画面，请先点击“重新选择”清空现有点。');}};
  const remove=q('[data-remove-calibration]');if(remove)remove.onclick=async()=>{
    if(busy)return;globalThis.HomeUI.error(dialog,'');
    try{busy=true;globalThis.HomeUI.busy(dialog,true);render();const result=await clearCameraCalibration({app,camera,sourceRevision,isCurrent:current});if(!result){busy=false;globalThis.HomeUI.busy(dialog,false);render();return;}if(!current())throw Error('位置校准已清除，但当前空间已变化，请重新读取空间资料。');onSaved?.(result);globalThis.HomeUI.busy(dialog,false);cleanup();globalThis.HomeUI.close(dialog,{force:true});app.status(camera.spatialPose?'四点校准已清除，恢复安装参数自动估算。':'位置校准已清除，仍显示空间内检测数量。');}
    catch(error){busy=false;globalThis.HomeUI.busy(dialog,false);globalThis.HomeUI.error(dialog,error.message||'未能清除位置校准，请重试。');render();}
  };
  form.onsubmit=async event=>{event.preventDefault();if(busy)return;globalThis.HomeUI.error(dialog,'');try{if(!current())throw Error('户型或摄像头来源已变化，请关闭后重新校准。');if(!loaded||!frameToken||pending||pairs.length<4)throw Error('请完成至少四组地面对应点。');busy=true;globalThis.HomeUI.busy(dialog,true);render();const result=await app.api('/api/home3d/cameras/'+encodeURIComponent(camera.id)+'/calibration',{method:'PUT',body:JSON.stringify({sourceRevision,layoutRevision,frameToken,imageSize,points:pairs,roomIds:rooms.map(room=>room.id)})});if(!current())throw Error('校准已保存，但当前空间已变化；请重新读取空间资料。');onSaved?.(result);globalThis.HomeUI.busy(dialog,false);cleanup();globalThis.HomeUI.close(dialog,{force:true});app.status('摄像头地面位置已校准，检测位置将以估计方式显示。');}catch(error){busy=false;globalThis.HomeUI.busy(dialog,false);globalThis.HomeUI.error(dialog,error.message||'校准未保存，请重试。');render();}};
  globalThis.HomeUI.open(dialog,trigger);load();return dialog;
}
