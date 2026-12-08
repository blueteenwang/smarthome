import * as Position from './vacuum-position.mjs';
import * as FloorModule from '../lib/camera-floor-map.js';
import * as LayoutModule from '../home-layout-model.js';
// Floor-relative bounds of the authored robot, including side brushes and lidar.
export const VACUUM_BODY=Object.freeze({anchor:.13,bottom:.062,top:.2485,width:.56,depth:.56});
const floor=()=>globalThis.CameraFloorMap||FloorModule.default,layoutModel=()=>globalThis.HomeLayout||LayoutModule.default;
export function createVacuumVisual(T){
 const root=new T.Group(),brushes=[],materials=[],geometries=[];
 const mat=(color,roughness=.55,metalness=0)=>{const m=new T.MeshStandardMaterial({color,roughness,metalness});materials.push(m);return m;};
 const shell=mat(0xe2e5e4,.34),dark=mat(0x242c32,.65),trim=mat(0x667174,.4,.35),led=mat(0x71949c,.3),brushMaterial=mat(0x323b3c,.9);
 const add=(geometry,material,x=0,y=0,z=0,parent=root)=>{geometries.push(geometry);const mesh=new T.Mesh(geometry,material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;};
 add(new T.CylinderGeometry(.25,.25,.085,48),dark,0,-.02);
 add(new T.CylinderGeometry(.244,.25,.065,48),shell,0,.025);
 add(new T.CylinderGeometry(.232,.232,.008,48),trim,0,.062);
 add(new T.CylinderGeometry(.226,.226,.011,48),shell,0,.069);
 add(new T.CylinderGeometry(.063,.068,.037,32),dark,0,.091,-.06);
 add(new T.CylinderGeometry(.062,.062,.009,32),shell,0,.114,-.06);
 for(const x of[-.038,.038])add(new T.BoxGeometry(.038,.006,.018),x<0?led:dark,x,.081,.09);
 add(new T.BoxGeometry(.12,.02,.018),dark,0,-.006,.238);
 for(const x of[-.175,.175]){const group=new T.Group();group.position.set(x,-.064,.09);root.add(group);for(let i=0;i<3;i++){const a=i*Math.PI*2/3,blade=add(new T.BoxGeometry(.075,.008,.012),brushMaterial,Math.sin(a)*.035,0,Math.cos(a)*.035,group);blade.rotation.y=a;}brushes.push(group);}
 const arrowGeometry=new T.ConeGeometry(.014,.035,3),arrow=add(arrowGeometry,led,0,.083,.15);arrow.rotation.x=Math.PI/2;arrow.visible=false;
 return{root,brushes,led,arrow,materials,geometries,state:'unknown',positionStatus:'示意/待定位',target:null,sourceKey:null,phase:0};
}
function parts(node){return node?.userData?.vacuumDisplay||node?.root&&node?.brushes&&node;}
function statusColor(state){return{cleaning:0x58c8ff,returning:0x739fff,docked:0x7cd7af,paused:0xe2bf75,error:0xff625b,idle:0x9ba8a9,unavailable:0x596368,unknown:0x596368}[state]||0x596368;}
export function syncVacuumVisual(node,entity,placement,options={}){
 const display=parts(node);if(!display||!placement)return null;
 const host=node===display?display.host||display.root.parent:node;display.host=host;display.entity=entity;display.placement=placement;display.options={...display.options,...options};
 const opts=display.options,now=opts.now??Date.now(),map=placement.vacuumMap,selection={sourceKey:opts.sourceKey,field:map?.field,axes:map?.axes},info=Position.vacuumSourceInfo?.(entity,selection),sourceKey=Position.vacuumSourceKey?.(entity,selection);
 const result=Position.projectVacuumPosition(entity,map,{layout:opts.layout,geometry:opts.geometry||floor(),sourceKey,mapId:info?.mapId,now,allowStateTimestamp:opts.allowStateTimestamp===true});
 display.state=result.state;display.led.color.setHex(statusColor(result.state));display.led.emissive.setHex(statusColor(result.state));display.led.emissiveIntensity=['cleaning','returning','error'].includes(result.state)?.65:.15;display.arrow.visible=result.state==='returning'&&!opts.edit;
 // Once the body has an axis-scaled wrapper, that wrapper owns the installation offset.
 display.root.position.y=host?.userData?.modelRoot===display.root.parent?VACUUM_BODY.anchor:-Number(placement.y||0)+VACUUM_BODY.anchor;
 const originalRoom=opts.layout?.rooms?.find(r=>r.id===placement.roomId),reliable=!opts.edit&&result.position&&originalRoom&&host&&Number.isFinite(result.observedAt);
 if(!reliable){if(host?.position){host.position.x=placement.x;host.position.z=placement.z;}display.target=null;display.lastPosition=null;display.root.rotation.y=0;display.heading=null;display.positionStatus='示意/待定位';}
 else{
  const local=layoutModel().worldToLocal(originalRoom,result.position),prior=display.lastPosition,jump=!prior||prior.roomId!==result.position.roomId||Math.hypot(prior.x-result.position.x,prior.z-result.position.z)>2;
  if(jump){host.position.x=local.x;host.position.z=local.z;display.heading=null;display.root.rotation.y=0;}
  else if(result.observedAt>prior.at){const dx=local.x-prior.local.x,dz=local.z-prior.local.z;if(Math.hypot(dx,dz)>.03)display.heading=Math.atan2(dx,dz)-(host.rotation?.y||0);}
  display.target={x:local.x,z:local.z};display.lastPosition={...result.position,local,at:result.observedAt};display.positionStatus='实时估计';
 }
 if(host?.userData){host.userData.positionStatus=display.positionStatus;host.userData.vacuumPositionStatus=result.positionStatus;}
 display.arrow.visible=result.state==='returning'&&!opts.edit&&Boolean(reliable)&&Number.isFinite(display.heading);
 display.sourceKey=sourceKey;return result;
}
export function tickVacuumVisual(node,delta,options={}){
 const display=parts(node);if(!display?.entity||!display.placement)return false;
 const now=options.now??Date.now();syncVacuumVisual(node,display.entity,display.placement,{...display.options,...options,now});
 const opts=display.options,step=Number.isFinite(delta)?Math.max(0,Math.min(.2,delta)):0,animate=opts.active!==false&&!opts.edit&&!opts.reduced;
 if(display.target&&display.host?.position&&opts.active!==false&&!opts.edit){const blend=opts.reduced?1:1-Math.exp(-step*9),p=display.host.position;p.x+=(display.target.x-p.x)*blend;p.z+=(display.target.z-p.z)*blend;if(Number.isFinite(display.heading)){const a=display.heading-display.root.rotation.y;display.root.rotation.y+=Math.atan2(Math.sin(a),Math.cos(a))*blend;}}
 if(animate&&display.state==='cleaning'){display.phase+=step*9;display.brushes.forEach((brush,i)=>{brush.rotation.y=display.phase*(i?-1:1);});return true;}
 return Boolean(display.target);
}
