import {coverState,coverMotionEvidence} from './cover-state.mjs';
import {syncLightDiffuser} from './lighting.mjs';

// Ceiling-mounted schematic. Lift direction is deliberately not inferred from
// cover percentage: integrations disagree about whether open means up or down.
export function createDryingRack(THREE,{color=0xe5e6df,concealed=false}={}) {
  const root=new THREE.Group(),paint=new THREE.MeshStandardMaterial({color,roughness:.55,metalness:.2}),steel=new THREE.MeshStandardMaterial({color:0x9da3a5,roughness:.32,metalness:.7});
  const box=(w,h,d,x,y,z,material=paint)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  if(concealed){
    const inset=new THREE.MeshStandardMaterial({color:0x34383a,roughness:.75,metalness:0});
    // A flush perimeter frames a continuous dark ceiling recess.
    const add=(name,...args)=>{const mesh=box(...args);mesh.name=name;return mesh;};
    for(const z of [-.05,.05])add('recessed_channel_edge',1.8,.03,.02,0,.015,z);
    for(const x of [-.89,.89])add('recessed_channel_end',.02,.03,.08,x,.015,0);
    add('continuous_dark_inset',1.76,.008,.08,0,.022,0,inset);
    for(const x of [-.79,.79])add('suspension_cable',.003,.85,.003,x,-.425,0,steel);
    add('single_hanging_rail',1.7,.02,.02,0,-.86,0,steel);
    root.userData.dryingRack={illustrative:true,liftMappingVerified:false,concealed:true};return root;
  }
  for(const x of [-.64,.64]){box(.24,.06,.6,x,0,0);for(let i=0;i<4;i++)for(const sign of [-1,1]){const strut=box(.012,.23,.012,x+sign*.045,-.13-i*.19,0,steel);strut.name='lift_strut';strut.rotation.z=sign*(i%2?-.48:.48);}}
  for(const z of [-.26,.26])box(1.8,.025,.025,0,-.86,z,steel).name='hanging_frame';
  for(const x of [-.83,.83])box(.025,.025,.55,x,-.86,0,steel).name='hanging_frame';
  const vertices=[];for(let i=0;i<7;i++){const x=-.65+i*.21,y=-.88,z=-.26;vertices.push(x,y,z,x-.065,y-.045,z,x-.065,y-.045,z,x+.065,y-.045,z,x+.065,y-.045,z,x,y,z);}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));const hangers=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0xaeb4b5}));hangers.name='hangers';hangers.raycast=()=>{};root.add(hangers);root.userData.dryingRack={illustrative:true,liftMappingVerified:false};return root;
}

const validMapping=value=>['open_up','open_down'].includes(value);
function freshObservation(entity,now,createdAt,maxAgeMs){
  const reported=entity?.stateObservation?.confirmedAt??entity?.observationAt;
  const at=Number.isFinite(reported)?reported:createdAt;
  return entity?.available!==false&&entity?.stateObservation?.status!=='stale'&&Number.isFinite(now)&&Number.isFinite(at)&&at<=now&&now-at<=maxAgeMs;
}

/** Percentages stay in HA cover coordinates; only an explicit display mapping supplies physical direction. */
export function dryingRackState(entity,{liftMapping='open_up',now=Date.now(),createdAt=now,maxAgeMs=60000}={}){
  const cover=coverState(entity),fresh=freshObservation(entity,now,createdAt,maxAgeMs),actual=entity?.entity_id?.startsWith('cover.');
  const available=Boolean(actual&&fresh&&cover.available),mappingVerified=validMapping(liftMapping);
  const known=available&&mappingVerified&&cover.reported;
  const motion=coverMotionEvidence(entity,{now,startedAt:createdAt,maxAgeMs});
  return {available,mappingConfigured:mappingVerified,mappingVerified:false,known,position:available&&cover.reported?cover.position:null,
    loweredFraction:known?(liftMapping==='open_up'?1-cover.fraction:cover.fraction):null,
    moving:Boolean(known&&motion.active),motionEvidence:Boolean(available&&mappingVerified&&motion.active),movement:available?cover.movement:null};
}

/** Add a display controller without changing the established static factory contract. */
export function createDryingRackVisual(THREE,{entity,lightEntity,liftMapping='open_up',commandMapping='open_up',previousFraction,color=0xe5e6df,concealed=false,now=Date.now(),maxAgeMs=60000}={}){
  const root=createDryingRack(THREE,{color,concealed}),movingParts=[],suspensions=[];
  root.traverse(node=>{
    if(['single_hanging_rail','hanging_frame','hangers'].includes(node.name))movingParts.push({node,y:node.position.y});
    if(['suspension_cable','lift_strut'].includes(node.name))suspensions.push({node,y:node.position.y});
  });
  const diffuser=new THREE.MeshStandardMaterial({color:0xf1eee5,emissive:0xffe4b0,emissiveIntensity:0,roughness:.7,metalness:0});
  diffuser.name='airer_independent_light_diffuser';
  for(const x of concealed?[0]:[-.64,.64]){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(concealed?1.60:.20,.008,concealed?.025:.48),diffuser);
    mesh.name='airer_light_diffuser';mesh.position.set(x,concealed?.014:-.034,0);root.add(mesh);
  }
  const cueMaterial=new THREE.LineBasicMaterial({color:0xa8d0cf,transparent:true,opacity:0,depthWrite:false});
  const cueGeometry=new THREE.BufferGeometry();cueGeometry.setAttribute('position',new THREE.Float32BufferAttribute([-.035,-.02,0,0,.02,0,0,.02,0,.035,-.02,0,-.035,-.055,0,0,-.015,0,0,-.015,0,.035,-.055,0],3));
  const cue=new THREE.LineSegments(cueGeometry,cueMaterial);cue.name='airer_lift_motion_illustration';cue.position.set(.10,-.16,.07);cue.raycast=()=>{};cue.visible=false;cue.userData={nonPhysicalEffect:true,motionIllustration:true,label:'升降运动示意'};root.add(cue);
  const previousKnown=typeof previousFraction==='number'&&Number.isFinite(previousFraction)&&previousFraction>=0&&previousFraction<=1&&validMapping(liftMapping);
  const fraction=previousKnown?previousFraction:null,lowered=liftMapping==='open_up'?1-fraction:fraction;
  const display={kind:concealed?'concealed_drying_rack':'drying_rack',root,entity,lightEntity,liftMapping,commandMapping,createdAt:now,maxAgeMs,
    movingParts,suspensions,diffuser,cue,cueMaterial,phase:0,fraction,drop:previousKnown?.14+lowered*.72:.86,initialized:previousKnown,motionActive:false,state:null};
  syncDryingRack(display,entity,{now});return {root,display};
}

export function syncDryingRack(display,entity=display?.entity,options={}){
  if(!display)return false;
  const {now=Date.now(),delta=0,active=true,animate=true,reduced=false}=options;
  display.entity=entity;
  if(Object.hasOwn(options,'lightEntity'))display.lightEntity=options.lightEntity;
  if(Object.hasOwn(options,'liftMapping')&&options.liftMapping!==display.liftMapping){display.liftMapping=options.liftMapping;display.initialized=false;}
  const state=dryingRackState(entity,{liftMapping:display.liftMapping,now,createdAt:display.createdAt,maxAgeMs:display.maxAgeMs});
  // Light freshness and ownership are independent of the cover's state and direction.
  const lightFresh=freshObservation(display.lightEntity,now,display.createdAt,display.maxAgeMs);
  syncLightDiffuser(display.diffuser,lightFresh?display.lightEntity:undefined);
  let visible=active;for(let parent=display.root;parent;parent=parent.parent)if(parent.visible===false)visible=false;
  const before=display.drop,step=Number.isFinite(delta)?Math.max(0,Math.min(.1,delta)):0;
  if(state.known&&visible){
    const target=.14+state.loweredFraction*.72;
    if(!display.initialized||!state.moving||!animate||reduced)display.drop=target;
    else display.drop+=(target-display.drop)*(1-Math.exp(-8*step));
    display.initialized=true;display.fraction=display.liftMapping==='open_up'?1-(display.drop-.14)/.72:(display.drop-.14)/.72;
  }
  const ratio=display.drop/.86;
  for(const {node,y} of display.movingParts)node.position.y=y+.86-display.drop;
  for(const {node,y} of display.suspensions){node.position.y=y*ratio;node.scale.y=ratio;}
  const cueActive=Boolean(state.motionEvidence&&visible&&animate&&!reduced);
  if(cueActive){display.phase=(display.phase+step*5)%(Math.PI*2);const direction=(state.movement==='opening'?1:-1)*(display.commandMapping==='open_down'?-1:1);display.cue.scale.y=direction;display.cue.position.y=-.16+Math.sin(display.phase)*.016*direction;}
  display.cue.visible=cueActive;display.cueMaterial.opacity=cueActive?.6:0;
  display.motionActive=cueActive||Boolean(state.moving&&visible&&animate&&!reduced&&Math.abs(display.drop-before)>1e-6);
  display.state=state;Object.assign(display.root.userData.dryingRack,{liftMappingVerified:false,liftMapping:display.liftMapping,mappingConfigured:state.mappingConfigured});
  return display.motionActive;
}
