import {trustedCameraIdentity} from './camera-spatial.mjs';
const kinds=new Set(['person','cat','dog']);
export function liveObservationRows(snapshot,{cameraId,sourceRevision,now=Date.now(),frameAt,width,height,live=false,healthy=false}={}){
 if(!healthy||snapshot?.enabled!==true||snapshot.sourceRevision!==sourceRevision||!Number.isFinite(frameAt)||now-frameAt<0||now-frameAt>2000||!(width>1&&height>1))return[];
 const camera=snapshot.cameras?.find(c=>c.id===cameraId);if(!['ready','view_verifying','view_changed'].includes(camera?.status)||camera.sourceRevision!==snapshot.sourceRevision)return[];
 const seen=new Set();return(snapshot.observations||[]).slice(0,64).filter(row=>{
  const b=row?.bbox,s=row?.imageSize,age=now-row?.frameAt,key=row?.id;
  if(row?.cameraId!==cameraId||row.sourceRevision!==sourceRevision||!kinds.has(row.kind)||typeof key!=='string'||seen.has(key)||!Number.isFinite(row.confidence)||row.confidence<.4||row.confidence>1||!Number.isFinite(age)||age<0||age>=3000||!Number.isFinite(row.expiresAt)||row.expiresAt<=now||Math.abs(frameAt-row.frameAt)>(live?1200:250)||!(s?.width>1&&s?.height>1)||Math.abs((s.width/s.height)/(width/height)-1)>.02||!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||b[0]<0||b[1]<0||b[2]<=0||b[3]<=0||b[0]+b[2]>1.001||b[1]+b[3]>1.001)return false;
  seen.add(key);return true;
 }).map(row=>({...row,identity:trustedCameraIdentity(row,{now})}));
}
export class CameraObservationOverlay{
 constructor(host){this.host=host;this.root=document.createElement('div');this.root.className='rx-observations';this.root.setAttribute('aria-hidden','true');host.video.stage.append(this.root);this.timer=null;}
 update(){const h=this.host,v=h.video,visible=h.active&&h.app.active!==false&&!document.hidden&&h.mode==='live'&&v?.running&&!h.viewUnavailable;clearTimeout(this.timer);this.timer=null;
  const rows=visible?liveObservationRows(h.app.cameraSpatial?.snapshot,{cameraId:h.cameraId,sourceRevision:h.app.cameraSpatial?.snapshot?.sourceRevision,frameAt:v.playbackAt,width:v.image.naturalWidth,height:v.image.naturalHeight,live:v.frameKind==='ready',healthy:h.app.cameraSpatial?.snapshotCatalogRevision===h.app.catalogSource?.sourceRevision&&v.showingLive===true&&!v.blocked&&['ready','snapshot'].includes(v.frameKind)&&!v.retained&&v.camera?.id===h.cameraId}):[];
  this.root.replaceChildren();for(const row of rows){const box=document.createElement('span');box.className='rx-observation';const[x,y,w,t]=row.bbox;box.style.left=x*100+'%';box.style.top=y*100+'%';box.style.width=w*100+'%';box.style.height=t*100+'%';const label=document.createElement('span');label.textContent=row.kind==='person'?(row.identity?.displayName||'身份待确认'):row.kind==='cat'?'猫':'狗';box.append(label);this.root.append(box);}if(visible)this.timer=setTimeout(()=>this.update(),200);
 }
 clear(){clearTimeout(this.timer);this.timer=null;this.root.replaceChildren();}
}
