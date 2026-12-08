import {createActorFigure,applyActorPosture} from './actor-figure.mjs';
import {openCameraCalibration} from './camera-calibration.mjs';
const KINDS=new Set(['person','cat','dog']);
function withinRoom(point,room){const a=(room.rotation||0)*Math.PI/180,dx=point.x-(room.x||0),dz=point.z-(room.z||0),p={x:dx*Math.cos(a)+dz*Math.sin(a),z:-dx*Math.sin(a)+dz*Math.cos(a)},ps=room.points||[];let inside=false;for(let i=0,j=ps.length-1;i<ps.length;j=i++){const a=ps[i],b=ps[j];if((a.z>p.z)!==(b.z>p.z)&&p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)inside=!inside;}return inside;}

/** A display-only assertion; identity never grants control or extends target freshness. */
export function trustedCameraIdentity(row,{now=Date.now()}={}){
  const value=row?.identity;if(row?.kind!=='person'||value?.status!=='confirmed'||typeof value.memberId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(value.memberId)||typeof value.displayName!=='string'||!value.displayName.trim()||Array.from(value.displayName).length>40||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value.displayName)||!Number.isFinite(value.expiresAt)||value.expiresAt<=now)return null;
  return {status:'confirmed',memberId:value.memberId,displayName:value.displayName.trim(),expiresAt:value.expiresAt};
}
/** A bounded display estimate, kept separate from person identity and freshness. */
export function trustedPositionEvidence(row,{now=Date.now()}={}){
  const value=row?.positionEvidence,method=value?.method;
  if(!['ground','recent','body_estimate'].includes(method)||!Number.isFinite(value.radiusMeters)||value.radiusMeters<({ground:.1,recent:.25,body_estimate:.8}[method])||value.radiusMeters>3||!Number.isFinite(value.observedAt)||value.observedAt>row.frameAt+1||value.observedAt>now+1000||now-value.observedAt>= (method==='recent'?10000:5000))return null;
  if(method!=='ground'&&row.kind!=='person')return null;
  return{method,label:method==='recent'?'最近位置':method==='body_estimate'?'位置估计':'',radiusMeters:value.radiusMeters,observedAt:value.observedAt};
}
/** Frame-bound local pose evidence is display-only and never authorizes identity or actions. */
export function trustedPostureEvidence(row,{now=Date.now()}={}){
  const value=row?.posture;
  if(row?.kind!=='person'||!['standing','sitting','lying'].includes(value?.state)||value.source!=='local_body_keypoints'||!Number.isFinite(value.confidence)||value.confidence<.65||value.confidence>1||!Number.isFinite(now)||!Number.isFinite(row.frameAt)||!Number.isFinite(row.expiresAt)||!Number.isFinite(value.observedAt)||value.observedAt!==row.frameAt||value.observedAt>now+1000||now-value.observedAt>=3000||!Number.isFinite(value.expiresAt)||value.expiresAt<=now||value.expiresAt<=value.observedAt||value.expiresAt>value.observedAt+3000||value.expiresAt>row.expiresAt)return null;
  return {state:value.state,confidence:value.confidence,source:value.source,observedAt:value.observedAt,expiresAt:value.expiresAt};
}
export function cameraTrackRows(snapshot,{now=Date.now(),stale=false,layout}={}) {
  if(stale||snapshot?.enabled!==true||!Number.isFinite(now))return [];
  const rooms=new Set((layout?.rooms||[]).map(room=>room.id)),seen=new Set();
  return (Array.isArray(snapshot.tracks)?snapshot.tracks:[]).slice(0,64).filter(row=>{
    const key=row?.cameraId+':'+row?.id,at=row?.frameAt;
    if(!row||!KINDS.has(row.kind)||!Number.isFinite(row.confidence)||row.confidence<.4||row.confidence>1||typeof row.id!=='string'||typeof row.cameraId!=='string'||seen.has(key)||!rooms.has(row.roomId)||!Number.isFinite(row.position?.x)||!Number.isFinite(row.position?.z)||!Number.isFinite(at)||at>now+1000||now-at>=5000||!Number.isFinite(row.expiresAt)||row.expiresAt<=now||row.accuracy!=='estimated'||!withinRoom(row.position,layout.rooms.find(room=>room.id===row.roomId)))return false;
    if(Object.hasOwn(row,'positionEvidence')&&!trustedPositionEvidence(row,{now}))return false;
    seen.add(key);return true;
  }).map(row=>({...row,key:row.cameraId+':'+row.id,identity:trustedCameraIdentity(row,{now}),posture:trustedPostureEvidence(row,{now}),positionEvidence:trustedPositionEvidence(row,{now}),opacity:now-row.frameAt<=3000?1:Math.max(0,1-(now-row.frameAt-3000)/2000)}));
}
// A missed detection may soften only an already authorized installation/view.
// Transport, consent, projection or source invalidation never receives this grace.
function actorViewScope(snapshot,cameraId){
 const c=snapshot?.cameras?.find(c=>c.id===cameraId);
 if(snapshot?.enabled!==true||typeof snapshot.sourceRevision!=='string'||!c||c.status!=='ready'||c.sourceRevision!==snapshot.sourceRevision||!['pose','calibration'].includes(c.projectionMethod)||!['ready','pose_ready'].includes(c.calibrationState))return null;
 return JSON.stringify([snapshot.sourceRevision,snapshot.layoutRevision,c.id,c.roomIds,c.projectionMethod,c.spatialPose,c.calibration,c.imageSize]);
}
export class CameraSpatialController {
  constructor({app,onSnapshot}={}) {this.app=app;this.onSnapshot=onSnapshot;this.snapshot=null;this.active=false;this.sequence=0;this.visibility=()=>this.connect();document.addEventListener('visibilitychange',this.visibility);}
  setActive(value){const active=Boolean(value);if(this.active===active)return;this.active=active;this.connect();}
  setScope(cameraId=null){const next=typeof cameraId==='string'?cameraId:null;if(this.cameraId===next)return;this.cameraId=next;if(this.active)this.connect();}
  invalidate(){this.connect();}
  apply(snapshot,{stale=false}={}) {if(!stale&&this.snapshot&&Number.isFinite(snapshot?.generatedAt)&&Number.isFinite(this.snapshot.generatedAt)&&snapshot.generatedAt<this.snapshot.generatedAt)return;this.snapshot=stale?null:snapshot;this.snapshotCatalogRevision=stale?null:this.app.catalogSource?.sourceRevision;this.app.scene?.setCameraSpatial?.(snapshot,{stale});this.onSnapshot?.(this.snapshot);}
  connect(){
    this.sequence++;this.abort?.abort();this.abort=null;this.events?.close();this.events=null;clearTimeout(this.retry);this.retry=null;
    this.apply(null,{stale:true});
    if(!this.active||document.hidden||this.app.active===false)return;
    const sequence=this.sequence,source=this.app.catalogSource?.sourceRevision;
    void this.refresh(sequence);
    if(typeof EventSource==='undefined')return;
    const events=this.events=new EventSource('/api/home3d/camera-spatial/events'+(this.cameraId?'?cameraId='+encodeURIComponent(this.cameraId):''));
    events.onmessage=event=>{if(sequence!==this.sequence||!this.active||document.hidden)return;if(source!==this.app.catalogSource?.sourceRevision){this.connect();return;}try{const message=JSON.parse(event.data);const snapshot=message.snapshot||message;if(snapshot&&typeof snapshot.enabled==='boolean')this.apply(snapshot);}catch{this.apply(null,{stale:true});}};
    events.onerror=()=>{if(sequence!==this.sequence)return;this.apply(null,{stale:true});};
  }
  async refresh(sequence=this.sequence){
    const source=this.app.catalogSource?.sourceRevision;this.abort?.abort();const abort=this.abort=new AbortController();
    try{const snapshot=await this.app.api('/api/home3d/camera-spatial',{signal:abort.signal});if(abort!==this.abort||sequence!==this.sequence||!this.active||document.hidden||source!==this.app.catalogSource?.sourceRevision)return null;this.apply(snapshot);return snapshot;}
    catch{if(abort===this.abort&&sequence===this.sequence)this.apply(null,{stale:true});return null;}
  }
  async calibrate(cameraId,trigger){
    const snapshot=this.snapshot||await this.refresh();const camera=snapshot?.cameras?.find(camera=>camera.id===cameraId);
    if(!camera){this.app.status('摄像头资料尚未就绪，请稍后重试。',true);return false;}
    return openCameraCalibration({app:this.app,camera,sourceRevision:snapshot.sourceRevision,trigger,onSaved:next=>{if(next&&Array.isArray(next.cameras))this.apply(next);else void this.refresh();}});
  }
  dispose(){this.active=false;this.connect();document.removeEventListener('visibilitychange',this.visibility);}
}

/** Shared low-poly models. Each actor owns only opacity materials, never textures or lights. */
export class CameraActors {
  constructor(T,scene){this.T=T;this.group=new T.Group();this.group.name='camera-observed-targets';scene.add(this.group);this.rows=new Map();this.geometries=new Map();this.active=false;this.edit=false;this.snapshot=null;}
  geometry(kind){
    if(!this.geometries.has(kind)){const T=this.T;this.geometries.set(kind,kind==='head'?new T.SphereGeometry(.13,10,8):kind==='body'?new T.CylinderGeometry(.14,.18,.53,10):kind==='limb'?new T.CylinderGeometry(.055,.055,.45,7):kind==='pet'?new T.SphereGeometry(.16,10,7):new T.ConeGeometry(.07,.13,5));}return this.geometries.get(kind);
  }
  rangeGeometry(){
    if(!this.geometries.has('uncertainty')){const vertices=[];for(let i=0;i<48;i+=2){for(const j of[i,i+1]){const a=j/48*Math.PI*2;vertices.push(Math.cos(a),0,Math.sin(a));}}const geometry=new this.T.BufferGeometry();geometry.setAttribute('position',new this.T.Float32BufferAttribute(vertices,3));this.geometries.set('uncertainty',geometry);}return this.geometries.get('uncertainty');
  }
  updatePositionRange(row){
    const evidence=row.track.positionEvidence,estimated=evidence&&evidence.method!=='ground';let created=false;
    row.node.userData.positionEvidence=evidence;
    if(!estimated){const changed=row.range?.visible===true;if(row.range)row.range.visible=false;return changed;}
    if(!row.range){created=true;const material=new this.T.LineBasicMaterial({color:0xe8bd69,transparent:true,opacity:.65,depthWrite:false,depthTest:true});row.range=new this.T.LineSegments(this.rangeGeometry(),material);row.range.name='estimated-position-range';row.range.position.y=.006;row.node.add(row.range);}
    const scale=evidence.radiusMeters/(row.kind==='person'?1:1.35),opacity=.65*row.track.opacity,changed=created||row.range.visible!==true||row.range.scale.x!==scale||row.range.material.opacity!==opacity;row.range.visible=true;row.range.scale.setScalar(scale);row.range.material.opacity=opacity;return changed;
  }
  model(track){
    const T=this.T,g=new T.Group(),material=new T.MeshStandardMaterial({color:track.kind==='person'?0x9ba8ae:track.kind==='cat'?0xe2c69d:0xb9cde9,roughness:.78,transparent:track.kind!=='person',opacity:track.kind==='person'?1:.9,depthWrite:track.kind==='person'});
    const add=(kind,x,y,z,sx=1,sy=1,sz=1)=>{const mesh=new T.Mesh(this.geometry(kind),material);mesh.position.set(x,y,z);mesh.scale.set(sx,sy,sz);g.add(mesh);return mesh;};
    const legs=[],arms=[];let tail;
    const limb=(x,y,z,lengthScale,phase,arm=false)=>{const pivot=new T.Group();pivot.position.set(x,y,z);const mesh=new T.Mesh(this.geometry('limb'),material);mesh.position.y=-.225*lengthScale;mesh.scale.set(arm?.7:track.kind==='person'?1:.55,lengthScale,arm?.7:track.kind==='person'?1:.55);pivot.add(mesh);g.add(pivot);(arm?arms:legs).push({node:pivot,phase});};
    if(track.kind==='person'){const figure=createActorFigure(T,{geometryCache:this.geometries,material});g.add(figure.node);g.userData.figure=figure.node;}
    else{add('pet',0,.25,0,1,1,1.65);add('head',0,.39,.23,.78,.78,.78);for(const [i,x]of[-.1,.1].entries())for(const[j,z]of[-.15,.15].entries())limb(x,.2,z,.45,((i+j)%2)*Math.PI);for(const x of [-.065,.065])add('ear',x,.52,.23,track.kind==='cat'?1:.65,track.kind==='cat'?1:.6,1);tail=add('limb',0,.32,-.28,.6,.8,.6);tail.rotation.x=track.kind==='cat'?-.7:-1.15;if(track.kind==='dog')g.scale.setScalar(1.25);}
    g.userData={...g.userData,type:'cameraTrack',id:track.key,cameraId:track.cameraId,kind:track.kind};return {node:g,material,rig:{legs,arms,tail,tailRest:tail?.rotation.x||0},phase:0,motionUntil:0,motionSpeed:0};
  }
  updateIdentityLabel(row,now){
    if(row.kind!=='person')return false;
    const identity=trustedCameraIdentity(row.track,{now}),estimate=row.track.positionEvidence?.label;
    const shortName=identity?Array.from(identity.displayName).slice(0,4).join('')+(Array.from(identity.displayName).length>4?'…':''):'';
    const posture=trustedPostureEvidence(row.track,{now})?.state||'unknown',postureLabel={standing:'站立',sitting:'坐着',lying:'躺着',unknown:'姿态未知'}[posture];
    const baseName=row.track.temporarilyMissing?'短暂未检出 · 位置待确认':estimate?(shortName?shortName+' · '+estimate:estimate):identity?.displayName||'身份待确认';
    const name=baseName+(row.track.temporarilyMissing?'':' · '+postureLabel);if(row.node.userData.posture!==posture&&(posture!=='unknown'||row.node.userData.figure?.children[0]?.userData.poseOwned))row.poseAnimating=true;row.node.userData.posture=posture;
    row.node.userData.identity=identity;
    if(!row.label&&globalThis.document?.createElement){
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=44;const context=canvas.getContext?.('2d');if(!context)return;
      const texture=new this.T.CanvasTexture(canvas);texture.minFilter=this.T.LinearFilter;texture.magFilter=this.T.LinearFilter;
      const material=new this.T.SpriteMaterial({map:texture,transparent:true,depthWrite:false,depthTest:true});
      const sprite=new this.T.Sprite(material);sprite.position.set(0,1.82,0);sprite.scale.set(.3,.15,1);sprite.renderOrder=10;row.node.add(sprite);row.label={canvas,context,texture,material,sprite,name:null};
    }
    const label=row.label;if(!label)return false;const opacityChanged=label.material.opacity!==row.material.opacity;label.material.opacity=row.material.opacity;
    if(label.name===name)return opacityChanged;label.name=name;
    const baseChars=Array.from(baseName),text=(!estimate&&baseChars.length>10?baseChars.slice(0,9).join('')+'…':baseName)+(row.track.temporarilyMissing?'':' · '+postureLabel),c=label.context;
    c.font='24px sans-serif';const width=Math.ceil((c.measureText?.(text)?.width||Array.from(text).length*24)+20),height=44;
    label.canvas.width=width;label.canvas.height=height;
    c.clearRect(0,0,width,height);c.fillStyle='rgba(15,30,31,.94)';
    if(c.roundRect&&c.beginPath&&c.fill){c.beginPath();c.roundRect(0,0,width,height,10);c.fill();}
    else if(c.beginPath&&c.moveTo&&c.arcTo&&c.closePath&&c.fill){c.beginPath();c.moveTo(10,0);c.arcTo(width,0,width,height,10);c.arcTo(width,height,0,height,10);c.arcTo(0,height,0,0,10);c.arcTo(0,0,width,0,10);c.closePath();c.fill();}
    else c.fillRect(0,0,width,height);
    c.fillStyle='#effff9';c.font='24px sans-serif';c.textAlign='center';c.textBaseline='middle';c.fillText(text,width/2,height/2,width-20);
    label.sprite.scale.set(Math.min(.75,width/height*.15),.15,1);label.texture.needsUpdate=true;return true;
  }
  disposeRow(row){if(row.node.userData.figure?.children[0]?.userData.poseOwned)row.node.userData.figure.children[0].geometry.dispose();row.material.dispose();if(row.range){row.range.material.dispose();row.range.removeFromParent();row.range=null;}if(row.label){row.label.texture.dispose();row.label.material.dispose();row.label.sprite.removeFromParent();row.label=null;}}
  setLayout(layout){const geometry=JSON.stringify((layout?.rooms||[]).map(r=>({id:r.id,x:r.x,z:r.z,rotation:r.rotation,points:r.points})));if(this.geometryStamp&&this.geometryStamp!==geometry)this.snapshot=null;this.geometryStamp=geometry;this.layout=layout;this.sync(Date.now());}
  setSnapshot(snapshot,options={}){this.snapshot=snapshot;this.options=options;this.sync(options.now??Date.now());}
  sync(now){
    let changed=false;const tracks=cameraTrackRows(this.snapshot,{...this.options,now,layout:this.layout});
    const observedKeys=new Set((this.snapshot?.tracks||[]).map(t=>t.cameraId+':'+t.id));
    if(!this.options?.stale)for(const [key,row]of this.rows){
      if(tracks.length>=64||observedKeys.has(key))continue; // An explicitly invalid row must not resurrect its old position.
      const original=row.lastObservedTrack,scope=actorViewScope(this.snapshot,row.track.cameraId);
      if(!original||!scope||scope!==row.viewScope)continue;
      const candidate={...original};if(candidate.positionEvidence===null)delete candidate.positionEvidence;
      const retained=cameraTrackRows({enabled:true,tracks:[candidate]},{now,layout:this.layout})[0];
      if(retained)tracks.push({...retained,identity:null,posture:null,temporarilyMissing:true,opacity:Math.min(.35,retained.opacity)});
    }
    const valid=new Set(tracks.map(row=>row.key));
    for(const [key,row]of this.rows)if(!valid.has(key)){this.group.remove(row.node);this.disposeRow(row);this.rows.delete(key);changed=true;}
    for(const track of tracks){
      let row=this.rows.get(track.key);
      if(row&&row.kind!==track.kind){this.group.remove(row.node);this.disposeRow(row);this.rows.delete(track.key);row=null;changed=true;}
      if(!row){row={...this.model(track),kind:track.kind,track};row.node.position.set(track.position.x,row.kind==='person'?.12:.16,track.position.z);this.rows.set(track.key,row);this.group.add(row.node);changed=true;}
      if(!track.temporarilyMissing){row.lastObservedTrack=track;row.viewScope=actorViewScope(this.snapshot,track.cameraId);}
      if(track.temporarilyMissing){row.motionUntil=0;row.motionSpeed=0;}
      const previous=row.track,jump=previous?.roomId!==track.roomId||Math.hypot(row.node.position.x-track.position.x,row.node.position.z-track.position.z)>2;
      if((previous.positionEvidence?.method||'ground')!==(track.positionEvidence?.method||'ground')){row.motionUntil=0;row.motionSpeed=0;row.phase=0;}
      if(jump){row.node.position.set(track.position.x,row.kind==='person'?.12:.16,track.position.z);changed=true;row.motionUntil=0;row.motionSpeed=0;}
      else if(row.kind!=='person'&&track.frameAt>previous.frameAt&&(!track.positionEvidence||track.positionEvidence.method==='ground')&&(!previous.positionEvidence||previous.positionEvidence.method==='ground')){
        const dx=track.position.x-previous.position.x,dz=track.position.z-previous.position.z,distance=Math.hypot(dx,dz),seconds=(track.frameAt-previous.frameAt)/1000;
        row.motionSpeed=distance>.06&&seconds<5?Math.min(2.5,distance/Math.max(.1,seconds)):0;
        row.motionUntil=row.motionSpeed?track.frameAt+Math.min(1500,seconds*2000):0;
        if(row.motionSpeed)row.heading=Math.atan2(dx,dz);
      }
      if(row.kind==='person'||track.positionEvidence&&track.positionEvidence.method!=='ground'){row.motionUntil=0;row.motionSpeed=0;if(row.kind==='person'){delete row.heading;row.phase=0;}}
      if(track.frameAt>=previous.frameAt)row.track=track;
      const estimated=track.positionEvidence&&track.positionEvidence.method!=='ground',person=row.kind==='person',color=person?0x9ba8ae:estimated?0xe8bd69:track.kind==='cat'?0xe2c69d:0xb9cde9,opacity=person?track.opacity:(estimated?.7:.9)*track.opacity;
      if(row.material.color.getHex()!==color){row.material.color.set(color);changed=true;}
      if(row.material.opacity!==opacity){row.material.opacity=opacity;changed=true;}
      if(person){const fading=track.opacity<1;if(row.material.transparent!==fading){row.material.transparent=fading;row.material.depthWrite=!fading;row.material.needsUpdate=true;changed=true;}}
      changed=this.updatePositionRange(row)||changed;changed=this.updateIdentityLabel(row,now)||changed;
    }
    const visible=this.active&&!this.edit&&tracks.length>0;if(this.group.visible!==visible){this.group.visible=visible;changed=true;}return changed;
  }
  tick(delta,now,{reduced=false}={}){
    if(!this.active||this.edit)return false;let changed=false;
    if(!this.lastExpiryCheck||now-this.lastExpiryCheck>=100){changed=this.sync(now)||changed;this.lastExpiryCheck=now;}
    const step=Number.isFinite(delta)?Math.max(0,Math.min(.25,delta)):0,blend=reduced?1:1-Math.exp(-step*10);
    for(const row of this.rows.values()){
      const px=row.node.position.x,py=row.node.position.y,pz=row.node.position.z,ry=row.node.rotation.y;const {x,z}=row.track.position,dx=x-row.node.position.x,dz=z-row.node.position.z,distance=Math.hypot(dx,dz);
      row.node.position.x+=dx*blend;row.node.position.z+=dz*blend;
      if(row.kind==='person'){
        if(Math.hypot(x-row.node.position.x,z-row.node.position.z)<=.001){row.node.position.x=x;row.node.position.z=z;}
        const pose=applyActorPosture(row.node.userData.figure,row.node.userData.posture,blend);row.poseAnimating=pose.animating;changed=changed||pose.changed;if(row.label)row.label.sprite.position.y=row.node.userData.posture==='lying'?.55:row.node.userData.posture==='sitting'?1.4:1.82;
        row.node.position.y=.12;row.motionUntil=0;row.motionSpeed=0;row.node.userData.movement=now-row.track.frameAt>=3000?'stale':Math.hypot(x-row.node.position.x,z-row.node.position.z)>.001?'transitioning':'still';
        changed=changed||px!==row.node.position.x||py!==row.node.position.y||pz!==row.node.position.z;continue;
      }
      if(Number.isFinite(row.heading)){const angle=Math.atan2(Math.sin(row.heading-row.node.rotation.y),Math.cos(row.heading-row.node.rotation.y));row.node.rotation.y+=angle*(reduced?1:1-Math.exp(-step*9));}
      const moving=now<row.motionUntil&&distance>.025&&row.motionSpeed>0&&now-row.track.frameAt<1500;
      row.node.userData.movement=now-row.track.frameAt>=3000?'stale':moving?'moving':'still';
      const strength=reduced||!moving?0:Math.min(1,row.motionSpeed/.65);row.phase+=step*(row.kind==='person'?8:11)*Math.min(1.8,Math.max(.6,row.motionSpeed));
      for(const limb of [...row.rig.legs,...row.rig.arms]){const angle=Math.sin(row.phase+limb.phase)*strength*(row.kind==='person'?.38:.32);if(limb.node.rotation.x!==angle)changed=true;limb.node.rotation.x=angle;}
      row.node.position.y=.16+(strength?Math.abs(Math.sin(row.phase))*strength*(row.kind==='person'?.014:.009):0);
      if(row.rig.tail){const angle=strength*Math.sin(row.phase*.7)*.2;if(row.rig.tail.rotation.x!==row.rig.tailRest||row.rig.tail.rotation.z!==angle)changed=true;row.rig.tail.rotation.x=row.rig.tailRest;row.rig.tail.rotation.z=angle;}
      changed=changed||px!==row.node.position.x||py!==row.node.position.y||pz!==row.node.position.z||ry!==row.node.rotation.y;
    }return changed;
  }
  setActive(active){this.active=active;this.sync(Date.now());}
  setEdit(edit){this.edit=edit;this.sync(Date.now());}
  dispose(){for(const row of this.rows.values())this.disposeRow(row);for(const geometry of this.geometries.values())geometry.dispose();this.rows.clear();this.geometries.clear();this.group.removeFromParent();}
}
