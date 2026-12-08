// Read-only room evidence. This describes presence, never identity or a person's coordinates.
const MAX_AGE=60000;
export function roomPresence(room,contextRoom,{stale=false,now=Date.now()}={}) {
  const empty={kind:'unknown',label:'暂无在场信息',show:false,observedAt:null,expiresAt:null};
  if(!room||!contextRoom||room.id!==contextRoom.id||(room.spaceId??null)!==(contextRoom.spaceId??null))return empty;
  const o=contextRoom.occupancy||{},at=Number.isFinite(o.observedAt)&&o.observedAt>0?o.observedAt:null;
  const explicit=Number.isFinite(o.expiresAt)&&o.expiresAt>0?o.expiresAt:null;
  const expiresAt=at?Math.min(at+MAX_AGE,explicit??Infinity):explicit;
  const evidence=at!==null||o.reason==='conflict'||o.phase==='conflict';
  const unknown={...empty,label:evidence?'待确认':empty.label,show:evidence,observedAt:at,expiresAt};
  const invalidExpiry=o.expiresAt!==undefined&&o.expiresAt!==null&&(!Number.isFinite(o.expiresAt)||o.expiresAt<=0);
  if(stale||invalidExpiry||!Number.isFinite(now)||at!==null&&at>now||expiresAt!==null&&expiresAt<=now||o.freshness==='stale')return unknown;
  if(o.reason==='conflict'||o.phase==='conflict')return {...unknown,kind:'conflict',label:'证据冲突',show:true};
  if(o.freshness!=='fresh'||at===null)return unknown;
  if(o.phase==='absence-pending')return {...unknown,kind:'pending',label:'等待离开确认',show:true};
  if(o.value==='vacant')return {...unknown,kind:'vacant',label:'',show:false};
  if(o.value!=='occupied'||o.confidence===0)return unknown;
  const unclassified=o.peopleConfirmed===false||o.targetKind==='unknown-object';
  if(o.targetKind==='cat'||o.targetKind==='dog')return {...unknown,kind:'presence',label:o.targetKind==='cat'?'检测到猫':'检测到狗',show:true};
  if(unclassified){const kind=o.phase==='motion-held'?'held':o.phase==='motion-active'?'motion':'presence';return {...unknown,kind,label:kind==='held'?'活动待确认':kind==='motion'?'检测到活动':'持续存在',show:true};}
  if(o.phase==='motion-held')return {...unknown,kind:'held',label:'可能仍有人',show:true};
  if(o.phase==='motion-active')return {...unknown,kind:'motion',label:'检测到移动',show:true};
  return {...unknown,kind:'presence',label:'有人',show:true};
}
export const presenceStyle=state=>({
  presence:{color:'#65cdb0',opacity:.085,lineOpacity:.5,dashed:false},
  motion:{color:'#66cbd4',opacity:.1,lineOpacity:.55,dashed:false},
  held:{color:'#83b7ad',opacity:.045,lineOpacity:.35,dashed:true},
  pending:{color:'#c7b785',opacity:.035,lineOpacity:.4,dashed:true},
  conflict:{color:'#d8b268',opacity:.055,lineOpacity:.5,dashed:true},
  unknown:{color:'#8c9aa4',opacity:0,lineOpacity:.27,dashed:true},
}[state.kind]||null);
export function presencePulse(state,now,{reduced=false}={}) {
  if(reduced||state.kind!=='motion'||!Number.isFinite(state.observedAt))return 1;
  const elapsed=now-state.observedAt;
  return elapsed>=0&&elapsed<3000?1+Math.sin(elapsed/300*Math.PI)*.12:1;
}

// The overlay is evidence tint, not illumination. It adds no lights or hit targets.
export class PresenceOverlay {
  constructor(THREE,scene) {
    this.THREE=THREE;this.group=new THREE.Group();this.group.name='spatial-presence';scene.add(this.group);this.rows=[];this.active=false;this.edit=false;this.context=null;this.options={};
  }
  rebuild(layout) {
    this.clear();this.layout=layout;
    const T=this.THREE;
    for(const room of layout.rooms||[]){
      if(!Array.isArray(room.points)||room.points.length<3)continue;
      const group=new T.Group();group.position.set(room.x||0,0,room.z||0);group.rotation.y=-(room.rotation||0)*Math.PI/180;
      const shape=new T.Shape();room.points.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();
      const fill=new T.Mesh(new T.ShapeGeometry(shape),new T.MeshBasicMaterial({color:0x65cdb0,transparent:true,opacity:0,depthWrite:false,side:T.DoubleSide}));
      fill.rotation.x=-Math.PI/2;fill.position.y=.145;fill.renderOrder=4;fill.raycast=()=>{};
      const line=new T.LineLoop(new T.BufferGeometry().setFromPoints(room.points.map(p=>new T.Vector3(p.x,.15,p.z))),new T.LineDashedMaterial({color:0x65cdb0,transparent:true,opacity:0,depthWrite:false,dashSize:.16,gapSize:.1}));line.computeLineDistances();line.renderOrder=5;line.raycast=()=>{};
      group.add(fill,line);this.group.add(group);this.rows.push({room,group,fill,line,state:{kind:'unknown',show:false},fillTarget:0,lineTarget:0});
    }
    this.sync(Date.now());
  }
  setContext(context,options={}) {this.context=context;this.options=options;this.sync(options.now??Date.now());}
  sync(now) {
    const contexts=new Map((this.context?.rooms||[]).map(room=>[room.id,room]));
    for(const row of this.rows){
      const state=roomPresence(row.room,contexts.get(row.room.id),{...this.options,now});row.state=state;
      const style=presenceStyle(state);row.group.visible=state.show;
      row.fillTarget=state.show&&style?style.opacity:0;row.lineTarget=state.show&&style?style.lineOpacity:0;
      if(style){row.fill.material.color.set(style.color);row.line.material.color.set(style.color);row.line.material.gapSize=style.dashed?.1:0;}
    }
    this.group.visible=this.active&&!this.edit;
  }
  tick(delta,now,{reduced=false}={}) {
    if(!this.active||this.edit)return;
    this.sync(now);const step=reduced?1:Math.min(1,Math.max(0,delta)*7);
    for(const row of this.rows){const pulse=presencePulse(row.state,now,{reduced});row.fill.material.opacity+=(row.fillTarget*pulse-row.fill.material.opacity)*step;row.line.material.opacity+=(row.lineTarget-row.line.material.opacity)*step;}
  }
  setActive(active) {this.active=active;this.group.visible=active&&!this.edit;}
  setEdit(edit) {this.edit=edit;this.group.visible=this.active&&!edit;}
  clear(){for(const row of this.rows){this.group.remove(row.group);for(const node of [row.fill,row.line]){node.geometry.dispose();node.material.dispose();}}this.rows=[];}
  dispose(){this.clear();this.group.removeFromParent();}
}
