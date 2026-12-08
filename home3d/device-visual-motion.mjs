// Typed appliance bodies and bounded visual cues. No device commands or timers.
import * as THREE from '../vendor/three/three.module.min.js';
import {roundedBox} from './chaise-sofa.mjs';
const SUPPORTED=new Set(['climate','tower_ac','fan','ceiling_fan']);
const OFF=new Set(['off','unknown','unavailable','none','null','']);

export function applianceVisualState(entity,kind,{now=Date.now(),createdAt=now,maxAgeMs=60000}={}) {
  const raw=String(entity?.state||'').toLowerCase(),attributes=entity?.attributes||{};
  const observed=Number.isFinite(entity?.stateObservation?.confirmedAt)?entity.stateObservation.confirmedAt:Number.isFinite(entity?.observationAt)?entity.observationAt:createdAt;
  const fresh=entity?.available!==false&&entity?.stateObservation?.status!=='stale'&&Number.isFinite(observed)&&observed<=now&&now-observed<=maxAgeMs;
  const modes=kind==='fan'||kind==='ceiling_fan'?['on','off']:['on','off','cool','heat','heat_cool','auto','dry','fan_only'];
  const actual=String(entity?.entity_id||'').split('.')[0],expected=kind==='fan'||kind==='ceiling_fan'?'fan':'climate';
  const available=fresh&&actual===expected&&modes.includes(raw);
  const enabled=available&&!OFF.has(raw);
  if(kind==='fan'||kind==='ceiling_fan') {
    const reported=attributes.percentage,valid=typeof reported==='number'&&Number.isFinite(reported)&&reported>=0&&reported<=100;
    const working=available&&raw==='on'&&(reported===undefined||valid&&reported>0);
    return {available,enabled,working,mode:'fan',speed:valid?reported/100:.5,swing:attributes.oscillating===true,direction:attributes.direction==='reverse'?-1:1,evidence:working?'reported-on':'inactive'};
  }
  const action=String(attributes.hvac_action||'').toLowerCase(),operation={cooling:'cool',heating:'heat',drying:'dry',fan:'fan'}[action];
  const working=enabled&&Boolean(operation),mode=operation||({cool:'cool',heat:'heat',dry:'dry',fan_only:'fan'}[raw])||'unknown';
  return {available,enabled,working,mode,speed:.5,swing:working&&['on','vertical','both','3d','swing'].includes(String(attributes.swing_mode||'').toLowerCase()),direction:1,evidence:operation?'reported-action':enabled?'mode-only':'inactive'};
}

function airflow(vertical=false) {
  const vertices=[];
  for(const x of [-.15,0,.15])for(let step=0;step<8;step++)for(const t of [step/8,(step+1)/8]) {
    vertices.push(x+Math.sin(t*Math.PI)*.018,vertical?-t*.5:-t*.12,vertical?Math.sin(t*Math.PI)*.025:t*.45);
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  const material=new THREE.LineBasicMaterial({color:0x9dd8ea,transparent:true,opacity:0,depthWrite:false});
  const root=new THREE.Group(),lines=new THREE.LineSegments(geometry,material);lines.raycast=()=>{};root.add(lines);root.visible=false;
  root.userData.nonPhysicalEffect=true;root.userData.motionIllustration=true;root.userData.label='气流示意';
  return {root,lines,material};
}

export function createApplianceVisual(entity,kind,{color=0xd6e1e7,customColor=false,style='standard',now=Date.now(),maxAgeMs=60000}={}) {
  if(!SUPPORTED.has(kind))return null;
  const root=new THREE.Group(),shell=new THREE.MeshStandardMaterial({color:customColor?color:0xe0e5e5,roughness:.32,metalness:.04}),dark=new THREE.MeshStandardMaterial({color:0x23323b,roughness:.78}),accent=new THREE.MeshStandardMaterial({color:customColor?color:0x8fa8ac,roughness:.38,metalness:.18});
  const indicator=new THREE.MeshBasicMaterial({color:0x647279});
  const box=(parent,w,h,d,x=0,y=0,z=0,material=shell,round=0)=>{const mesh=new THREE.Mesh(round?roundedBox(THREE,w,h,d,round):new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;};
  const sphere=(parent,r,x=0,y=0,z=0,material=shell)=>{const mesh=new THREE.Mesh(new THREE.SphereGeometry(r,12,8),material);mesh.position.set(x,y,z);parent.add(mesh);return mesh;};
  let rotor=null,head=null,louver=null,louvers=[],axis='z';
  const flow=airflow(kind==='ceiling_fan');
  if(kind==='climate') {
    box(root,.65,.22,.18,0,0,0,shell,.018);box(root,.61,.14,.008,0,.018,.089,shell,.003);box(root,.54,.04,.012,0,-.075,.094,dark);
    louver=new THREE.Group();louver.position.set(0,-.065,.08);root.add(louver);box(louver,.52,.014,.033);
    for(const x of [-.17,0,.17])box(root,.003,.03,.01,x,-.075,.094,accent);
    box(root,.045,.012,.002,.22,.045,.098,indicator);flow.root.position.set(0,-.09,.105);
  } else if(kind==='tower_ac') {
    const shellBody=new THREE.Mesh(new THREE.CylinderGeometry(.2,.22,1.6,32),shell);shellBody.position.y=.8;shellBody.castShadow=true;root.add(shellBody);
    box(root,.23,.44,.02,0,1.1,.205,dark,.009);
    for(const y of [-.13,0,.13]){const pivot=new THREE.Group();pivot.position.set(0,1.1+y,.211);root.add(pivot);box(pivot,.21,.016,.012,0,0,0,accent);louvers.push(pivot);}louver=louvers[1];
    box(root,.04,.018,.002,0,1.42,.198,indicator);flow.root.position.set(0,1.0,.22);
  } else if(kind==='fan'&&style==='slim_pedestal') {
    // Metre-scale generic pedestal: the existing fan anchor remains at y=-.325.
    if(!customColor){shell.color.setHex(0xeff0ec);accent.color.setHex(0xd6dbd8);}
    const cylinder=(parent,name,top,bottom,height,x,y,z,material=shell)=>{
      const mesh=new THREE.Mesh(new THREE.CylinderGeometry(top,bottom,height,32),material);
      mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
    };
    cylinder(root,'slim_fan_flat_round_base',.162,.165,.025,0,-.3125,0);
    cylinder(root,'slim_fan_circular_post',.009,.01,.855,0,.1275,0);
    cylinder(root,'slim_fan_post_collar',.012,.012,.025,0,-.2875,0);
    head=new THREE.Group();head.name='slim_fan_head';head.position.y=.615;root.add(head);
    const motor=cylinder(head,'slim_fan_motor',.038,.038,.075,0,0,-.043);motor.rotation.x=Math.PI/2;
    const rim=new THREE.Mesh(new THREE.TorusGeometry(.176,.004,8,64),shell);rim.name='slim_fan_round_rim';head.add(rim);
    const cage=[],segment=(a,b)=>cage.push(...a,...b),point=(r,a,side)=>[Math.sin(a)*r,Math.cos(a)*r,side*(.018+.035*(1-(r/.176)**2))];
    // Front and rear wires share one buffer and one draw call.
    for(const side of [-1,1]){
      for(let i=0;i<56;i++){const a=i*Math.PI*2/56;for(let j=0;j<5;j++)segment(point(.026+j*.03,a,side),point(.026+(j+1)*.03,a,side));}
      for(const r of [.065,.12,.176])for(let i=0;i<80;i++)segment(point(r,i*Math.PI*2/80,side),point(r,(i+1)*Math.PI*2/80,side));
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(cage,3));
    const guard=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0xc9cecb,transparent:true,opacity:.8}));guard.name='domed_wire_guard';head.add(guard);
    rotor=new THREE.Group();rotor.position.z=.003;head.add(rotor);
    const profile=new THREE.Shape();profile.moveTo(-.009,.023);profile.bezierCurveTo(-.05,.07,-.065,.135,-.029,.153);profile.bezierCurveTo(.006,.172,.049,.125,.039,.094);profile.bezierCurveTo(.031,.058,.012,.031,-.009,.023);
    const bladeGeometry=new THREE.ExtrudeGeometry(profile,{depth:.003,steps:1,bevelEnabled:false,curveSegments:8});bladeGeometry.translate(0,0,-.0015);
    for(let i=0;i<7;i++){const blade=new THREE.Mesh(bladeGeometry,accent);blade.name='swept_fan_blade';blade.rotation.z=-i*Math.PI*2/7;rotor.add(blade);}
    const hub=cylinder(head,'slim_fan_center_cap',.026,.026,.018,0,0,.05);hub.rotation.x=Math.PI/2;
    box(root,.018,.003,.007,0,-.298,.095,indicator,.001);
    flow.root.position.set(0,.615,.065);
    root.userData.slimPedestalFan={height:1.12,headDiameter:.36,baseDiameter:.33,baseBottom:-.325,headCenter:.615,bladeCount:7,front:'+z'};
  } else if(kind==='fan') {
    const base=new THREE.Mesh(new THREE.CylinderGeometry(.19,.21,.05,32),shell);base.position.y=-.3;base.castShadow=true;root.add(base);box(root,.035,.45,.035,0,-.1,0,shell,.008);
    head=new THREE.Group();head.position.y=.2;root.add(head);const rim=new THREE.Mesh(new THREE.TorusGeometry(.235,.012,6,24),shell);head.add(rim);sphere(head,.055,0,0,-.035,accent);
    // A single domed wire cage keeps fine detail without a mesh per wire.
    const cage=[],segment=(a,b)=>cage.push(...a,...b),point=(r,a)=>[Math.sin(a)*r,Math.cos(a)*r,.035+.018*(1-r/.225)];
    for(let i=0;i<40;i++){const a=i*Math.PI*2/40;for(let j=0;j<4;j++)segment(point(.035+j*.0475,a),point(.035+(j+1)*.0475,a));}
    for(const r of [.075,.125,.175,.225])for(let i=0;i<64;i++)segment(point(r,i*Math.PI*2/64),point(r,(i+1)*Math.PI*2/64));
    const grille=new THREE.BufferGeometry();grille.setAttribute('position',new THREE.Float32BufferAttribute(cage,3));
    const guard=new THREE.LineSegments(grille,new THREE.LineBasicMaterial({color:0x9caeb4,transparent:true,opacity:.7}));guard.name='domed_wire_guard';head.add(guard);
    rotor=new THREE.Group();rotor.position.z=.015;head.add(rotor);
    const profile=new THREE.Shape();profile.moveTo(-.018,.035);profile.bezierCurveTo(-.075,.09,-.10,.17,-.035,.207);profile.bezierCurveTo(.005,.224,.07,.18,.055,.137);profile.bezierCurveTo(.04,.08,.02,.045,-.018,.035);
    const bladeGeometry=new THREE.ExtrudeGeometry(profile,{depth:.006,steps:1,bevelEnabled:false,curveSegments:8});bladeGeometry.translate(0,0,-.003);
    for(let i=0;i<3;i++){const blade=new THREE.Mesh(bladeGeometry,accent);blade.name='swept_fan_blade';blade.rotation.z=-i*Math.PI*2/3;rotor.add(blade);}
    sphere(head,.04,0,0,.045,shell);box(root,.035,.012,.002,0,-.28,.2,indicator);flow.root.position.set(0,.2,.065);
  } else {
    box(root,.025,.24,.025,0,.12);sphere(root,.08,0,0,0,accent);rotor=new THREE.Group();root.add(rotor);axis='y';
    for(let i=0;i<3;i++){const arm=new THREE.Group();arm.rotation.y=i*Math.PI*2/3;box(arm,.13,.025,.64,0,0,.355);rotor.add(arm);}
    box(root,.025,.008,.025,0,-.078,0,indicator);flow.root.position.set(0,-.08,0);
  }
  const display={entity,kind,root,flow:flow.root,flowLines:flow.lines,flowMaterial:flow.material,indicator,rotor,head,louver,axis,phase:0,createdAt:now,maxAgeMs,louvers:louvers.length?louvers:louver?[louver]:[],motionActive:false,poseAnimating:false,initialized:false};
  const used=new Set();root.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])used.add(material);});for(const material of [shell,dark,accent,indicator])if(!used.has(material))material.dispose();
  tickApplianceVisual(display,0,{now});
  return {root,effect:flow.root,display};
}

export function tickApplianceVisual(display,delta,{now=Date.now(),active=true,animate=true,reduced=false}={}) {
  if(!display)return false;
  const state=applianceVisualState(display.entity,display.kind,{now,createdAt:display.createdAt,maxAgeMs:display.maxAgeMs}),step=Number.isFinite(delta)?Math.max(0,Math.min(.1,delta)):0;
  let visible=active;for(let parent=display.root;parent;parent=parent.parent)if(parent.visible===false)visible=false;
  const moving=visible&&animate&&!reduced&&state.working;
  const colors={cool:0x8ed5f1,heat:0xffbd80,dry:0x9bd6d8,fan:0xb2dfd1,unknown:0xaabdc2};
  display.indicator.color.setHex(!state.available?0x59676d:!state.enabled?0x78888d:colors[state.mode]);
  display.flowMaterial.color.setHex(colors[state.mode]);display.flow.visible=moving;
  if(moving){display.phase=(display.phase+step*(2+state.speed*8))%(Math.PI*2);if(display.rotor)display.rotor.rotation[display.axis]-=step*(2+state.speed*8)*state.direction;display.flowMaterial.opacity=.18+.18*Math.sin(display.phase)**2;display.flowLines.position[display.kind==='ceiling_fan'?'y':'z']=Math.sin(display.phase)*.04;}
  else display.flowMaterial.opacity=0;
  if(display.head){if(state.swing&&moving)display.head.rotation.y=Math.sin(display.phase*.18)*.32;display.flow.rotation.y=display.head.rotation.y;}
  // This is only a schematic pose response to a fresh observation. Let a
  // known idle/off outlet finish settling without reporting that the AC is
  // working, then release the render loop at an exact bounded endpoint.
  let settling=false;
  if(display.louver&&state.available){
    const target=state.enabled?-.2:0,swing=state.swing&&moving?Math.sin(display.phase*.25)*.12:0;
    for(const panel of display.louvers){
      if(!display.initialized||reduced)panel.rotation.x=target;
      else if(animate&&visible){
        const next=target+swing,difference=next-panel.rotation.x;
        panel.rotation.x=Math.abs(difference)<=.0001?next:THREE.MathUtils.lerp(panel.rotation.x,next,1-Math.exp(-14*step));
        if(!moving&&Math.abs(next-panel.rotation.x)>.0001)settling=true;
        else if(!moving)panel.rotation.x=next;
      }
    }
  }
  display.poseAnimating=settling;display.motionActive=moving;display.state=state;display.initialized=true;return moving||settling;
}
