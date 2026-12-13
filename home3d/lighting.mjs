import {LAYERED_HEADBOARD_LIGHT_LAYOUT} from './layered-headboard-wall.mjs';
import {deskField} from './desk-light-field.mjs';
import {decorativeLightHostBounds} from './decorative-light-fixtures.mjs';
import {recessedRowMetrics} from './recessed-light-row.mjs';
import {lightCircuitObservation,explicitSwitchLight,furnitureLightBindings,lightBindingCandidate} from './light-circuit.mjs';
import '../home-appearance-model.js';
import * as LayoutModule from '../home-layout-model.js';
const PROFILES = {
    ceiling: { power: 1, fill: 1, height: 2.6, angle: 1.15, reach: 3 },
    pendant: { power: 0.7, fill: 0.65, height: 2.1, angle: 0.78, reach: 2.5 },
    downlight: { power: 0.26, fill: 0.55, height: 2.6, angle: 0.5, reach: 2 },
    strip: { power: 0.22, fill: 0.4, height: 0.4, angle: 1.35, reach: 2.2 },
    wall: { power: 0.2, fill: 0.35, height: 1.6, angle: 1.1, reach: 1.8 },
    desk: { power: 0.13, fill: 0.18, height: 1.05, angle: 0.55, reach: 1.35 },
    floor: { power: 0.22, fill: 0.35, height: 1.6, angle: 0.85, reach: 1.8 },
    night: { power: 0.035, fill: 0.1, height: 0.3, angle: 1.15, reach: 1.2 },
    generic: { power: 0.55, fill: 0.7, height: 2.4, angle: 1.05, reach: 2.6 },
  };
/** Lighting profiles are visual estimates, never photometric measurements. */
export function lampProfile(device) {
  const a = device.attributes || {};
  const label = [a.friendly_name, a.icon, a.device_class, device.entity_id]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const type = /夜灯|小夜|night.?light/.test(label)
    ? "night"
    : /台灯|桌灯|desk|table.?lamp/.test(label)
      ? "desk"
      : /落地|floor.?lamp/.test(label)
        ? "floor"
        : /灯带|灯条|灯槽|strip|lightstrip|cove/.test(label)
          ? "strip"
          : /筒灯|射灯|聚光|downlight|spotlight|spot-light/.test(label)
            ? "downlight"
            : /壁灯|wall.?light|sconce/.test(label)
              ? "wall"
              : /吊灯|餐灯|pendant|chandelier/.test(label)
                ? "pendant"
                : /主灯|吸顶|顶灯|ceiling/.test(label)
                  ? "ceiling"
                  : "generic";
  return { type, ...PROFILES[type] };
}
export function lightEditorSettings(device, placement = {}) {
  const saved=placement.lighting || {},automatic=lampProfile(device);
  const inferred={recessed_light_row:'downlight',corner_strip_light:'strip',paired_pendant_light:'pendant',paired_flat_pendant_light:'pendant',twin_recessed_light:'downlight',flush_disc_light:'ceiling',ceiling_light:'ceiling',downlight:'downlight',strip_light:'strip',floor_lamp:'floor',wall_light:'wall',desk_lamp:'desk',desk_bar_lamp:'desk',desk_1s_lamp:'desk',linear_pendant:'pendant',ring_pendant:'pendant',oval_pendant:'pendant',globe_pendant:'pendant',dome_pendant:'pendant',panel_light:'ceiling',chandelier:'pendant',spotlight:'downlight'}[globalThis.HomeObjectAppearance?.deviceModel(placement.appearance)??placement.appearance?.model];
  const type=saved.type || 'auto',resolvedType=type==='auto'?(inferred || automatic.type):type;
  const profile=PROFILES[resolvedType] || PROFILES.generic;
  return {type,resolvedType,range:saved.range ?? profile.reach,intensity:saved.intensity ?? 1,
    direction:saved.direction ?? 0,tilt:saved.tilt ?? (resolvedType==='wall'?45:['desk','floor'].includes(resolvedType)?15:0)};
}
function lightColor(a) {
  if (
    Array.isArray(a.rgb_color) &&
    a.rgb_color.length === 3 &&
    a.rgb_color.every(Number.isFinite)
  )
    return a.rgb_color.map((n) => Math.max(0, Math.min(255, n)) / 255);
  const k =
    a.color_temp_kelvin || (a.color_temp > 0 ? 1000000 / a.color_temp : 3000);
  return (
    k < 4000 ? [255, 207, 145] : k < 5500 ? [255, 240, 215] : [216, 235, 255]
  ).map((n) => n / 255);
}
// Observation freshness comes from the shared context; HA's last_updated is
// not an expiry clock for a lamp that legitimately stays ON for hours.
const knownLight=device=>device?.available!==false&&device?.stateObservation?.status!=='stale'&&['on','off'].includes(device?.state);
// Lamp faces reflect reported HA light state. This never previews or controls a device.
export function syncLightDiffuser(material,device,{allowMappedSwitch=false,sourceReady=true,displayColor}={}) {
  if(!material?.emissive)return false;
  const observation=lightCircuitObservation(device,{allowMappedSwitch,sourceReady}),on=observation.on;
  const attributes=observation.attributes,brightness=Number.isFinite(attributes.brightness)?Math.max(0,Math.min(255,attributes.brightness))/255:1;
  const intensity=on ? .9*brightness : 0,color=observation.mappedSwitch&&/^#[a-f0-9]{6}$/i.test(displayColor||'')?[1,3,5].map(i=>{const v=parseInt(displayColor.slice(i,i+2),16)/255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)}):lightColor(attributes),previous=material.emissiveIntensity;
  const changed=previous!==intensity||material.emissive.r!==color[0]||material.emissive.g!==color[1]||material.emissive.b!==color[2];
  material.emissive.setRGB(...color);material.emissiveIntensity=intensity;return changed;
}
// Interior fill follows the final owned emitter materials, including editable
// replacements. It never changes glass, the outer casing, source power or GPU lights.
function syncOwnedFurnitureInterior(root,{sourceReady=true}={}){
 const materials=new Set();root?.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])if(material.userData?.furnitureLightRole)materials.add(material);});
 let emitter=null,changed=false;
 if(sourceReady)for(const material of materials)if(['strip','decorative'].includes(material.userData.furnitureLightRole)&&material.emissiveIntensity>0&&(!emitter||material.emissiveIntensity>emitter.emissiveIntensity))emitter=material;
 for(const material of materials){if(material.userData.furnitureLightRole!=='interior')continue;
  const before=material.emissiveIntensity,r=material.emissive.r,g=material.emissive.g,b=material.emissive.b;
  if(emitter)material.emissive.copy(emitter.emissive);else material.emissive.setRGB(0,0,0);
  material.emissiveIntensity=(emitter?.emissiveIntensity||0)*Math.max(0,Math.min(.2,material.userData.furnitureLightFill??.1));
  changed=before!==material.emissiveIntensity||r!==material.emissive.r||g!==material.emissive.g||b!==material.emissive.b||changed;
 }
 return changed;
}
export function syncBoundFurnitureLight(root,device,{sourceReady=true}={}){
 const id=root?.userData?.lightEntityId,bound=lightBindingCandidate(device)&&/^(light|switch)\.[a-z0-9_]+$/.test(id||'')&&device?.entity_id===id,materials=new Set();let changed=false;
 root?.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])if(material.userData?.furnitureLightRole==='strip')materials.add(material)});
 for(const material of materials)changed=syncLightDiffuser(material,bound?device:undefined,{allowMappedSwitch:bound,sourceReady})||changed;
 return syncOwnedFurnitureInterior(root,{sourceReady})||changed;
}
// Edge washes follow only final emitters still aligned with their editable slots.
// Moving/removing a strip cannot leave a glowing wall behind.
function syncFurnitureEdgeWashes(root,item,{sourceReady=true}={}){
 const emitters=new Map(),washes=[];root?.traverse(node=>{for(const m of Array.isArray(node.material)?node.material:node.material?[node.material]:[]){if(m.userData?.furnitureLightRole==='decorative')emitters.set(m.userData.decorativeLightId||node.userData?.decorativeLightId,m);else if(m.userData?.furnitureLightRole==='edge_wash')washes.push({node,material:m});}});let changed=false;
 for(const {node,material}of washes){const slot=LAYERED_HEADBOARD_LIGHT_LAYOUT.find(slot=>slot.key===material.userData.edgeSlot);let emitter=null;
  if(sourceReady&&slot)for(const light of item?.decorativeLights||[]){if(light.style!=='strip'||!['x','y','z','width','height','depth','rotation','tilt'].every(key=>Number.isFinite(light[key])&&Math.abs(light[key]-slot[key])<=.002))continue;const candidate=emitters.get(light.id);if(candidate?.emissiveIntensity>0&&(!emitter||candidate.emissiveIntensity>emitter.emissiveIntensity))emitter=candidate;}
  const opacity=Math.min(.48,(emitter?.emissiveIntensity||0)*(.48/.9)),visible=opacity>0;
  if(material.opacity!==opacity||node.visible!==visible){material.opacity=opacity;node.visible=visible;changed=true;}
  if(emitter&&!material.color.equals(emitter.emissive)){material.color.copy(emitter.emissive);changed=true;}
 }return changed;
}
export function syncDecorativeFurnitureLights(root,item,devices,{sourceReady=true}={}){
 const specs=new Map((item?.decorativeLights||[]).map(light=>[light.id,light]));let changed=false;
 root?.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[]){
  if(material.userData?.furnitureLightRole!=='decorative')continue;
  const spec=specs.get(material.userData.decorativeLightId||node.userData?.decorativeLightId),entity=spec?.lightEntityId?devices?.get(spec.lightEntityId):undefined;
  changed=syncLightDiffuser(material,lightBindingCandidate(entity)?entity:undefined,{allowMappedSwitch:true,sourceReady,displayColor:spec?.color})||changed;
 }});const washChanged=syncFurnitureEdgeWashes(root,item,{sourceReady});return syncOwnedFurnitureInterior(root,{sourceReady})||washChanged||changed;
}
const previewState=device=>JSON.stringify([device?.state,device?.available!==false,device?.stateObservation?.status==='stale',
  device?.attributes?.brightness,device?.attributes?.rgb_color,device?.attributes?.color_temp_kelvin,device?.attributes?.color_temp]);
// One electrical source can have several physical emitters. Their positions
// follow the same local +X row, axis scale and yaw as the instanced lamp faces.
function rowFixturePlacements(placement) {
  const appearance=placement?.appearance;
  if(!appearance||(appearance.model!=='recessed_light_row'&&!(appearance.type==='light'&&appearance.style==='recessed_row')))return null;
  const {count,spacing}=recessedRowMetrics(appearance),axis=appearance.axisScale||{},angle=(placement.rotation||0)*Math.PI/180;
  return Array.from({length:count},(_,index)=>{
    const offset=(index-(count-1)/2)*spacing*(axis.x??1);
    return {...placement,x:placement.x+offset*Math.cos(angle),z:placement.z+offset*Math.sin(angle),y:(placement.y??0)+.018*(axis.y??1)};
  });
}
/** Aggregate only actual ON lights; explicit placement overrides HA area. */
export function roomLighting(layout, catalog, previewId = null) {
  const sourceReady=catalog.sourceReady!==false&&catalog.stateObservation?.status!=='stale';
  const hiddenDevices=new Set(layout.hiddenDevices||[]);
  const placements = new Map(
    (layout.devices || []).map((d) => [d.entityId, d]),
  );
  const devices = [
    ...new Map((catalog.devices || []).map((d) => [d.entity_id, d])).values(),
  ];
  // Explicit furniture circuits are visual associations, never new control targets.
  const fixtures=new Map(),linkedIds=new Set();
  for(const room of layout.rooms||[])for(const item of room.decor?.items||[]){
    if(item.hidden)continue;
    for(const binding of furnitureLightBindings(item)){
      const local=fixtures.get(room.id)||new Map(),id=binding.lightEntityId,light=binding.light;
      const scale=item.scale??1,axis=item.axisScale||{},angle=(item.rotation||0)*Math.PI/180,lx=(light?.x||0)*scale*(axis.x??1),lz=(light?.z||0)*scale*(axis.z??1);
      const positions=local.get(id)||[];positions.push({entityId:id,roomId:room.id,x:(item.x??0)+lx*Math.cos(angle)-lz*Math.sin(angle),z:(item.z??0)+lx*Math.sin(angle)+lz*Math.cos(angle),y:light?(item.y||0)+.12+light.y*scale*(axis.y??1):Math.min(room.height,item.appearance?.type==='tvstand'?.55:1.8),lighting:{type:light?.style==='spot'?'downlight':light?.style==='panel'?'ceiling':'strip',range:1.4,intensity:.5}});local.set(id,positions);
      fixtures.set(room.id,local);linkedIds.add(id);
    }
  }
  return layout.rooms.map((room) => {
    const furniturePlacements=fixtures.get(room.id)||new Map();
    const physicalPlacement=id=>{const p=placements.get(id);return p?.roomId===room.id&&!hiddenDevices.has(id)&&(!linkedIds.has(id)||p.appearance?.type==='light'||typeof p.appearance?.model==='string'&&lightEditorSettings({attributes:{}},p).resolvedType!=='generic')?p:undefined;};
    const sources = devices.filter(
      (d) =>
        sourceReady&&(furniturePlacements.has(d.entity_id)||(d.entity_id?.startsWith("light.")||explicitSwitchLight(d,placements.get(d.entity_id)))&&(!linkedIds.has(d.entity_id)||physicalPlacement(d.entity_id))&&
        (placements.get(d.entity_id)?.roomId === room.id ||
          (!placements.has(d.entity_id) &&
            room.spaceId &&
            [d.space?.id, d.space?.registryId, ...(d.space?.sourceAreaIds || [])].includes(room.spaceId)))) &&
        globalThis.HomeLayout?.displayRole(d) !== "auxiliary",
    );
    const lit = sources
      .filter((d) => knownLight(d) && (d.state === "on" ||
        (d.entity_id===previewId && d.state==="off")))
      .map((d) => {
        const furniture=furniturePlacements.get(d.entity_id)||[],physical=physicalPlacement(d.entity_id),groups=[];
        if(physical)groups.push(rowFixturePlacements(physical)||[physical]);
        // Decorative emitters retain their own type; only equal settings share
        // one estimated source budget, split across that group's fixtures.
        const furnitureGroups=new Map();for(const p of furniture){const key=JSON.stringify(p.lighting),group=furnitureGroups.get(key)||[];group.push(p);furnitureGroups.set(key,group);}groups.push(...furnitureGroups.values());
        if(!groups.length)groups.push(rowFixturePlacements(placements.get(d.entity_id))||[placements.get(d.entity_id)]);
        const fixturePlacements=groups.flat(),placement=fixturePlacements[0],settings=lightEditorSettings(d,placement);
        const profile={type:settings.resolvedType,...PROFILES[settings.resolvedType]},a=d.entity_id.startsWith('switch.')?{}:d.attributes || {};
        const preview=d.entity_id===previewId;
        const brightness = preview ? 1 : Number.isFinite(a.brightness)
          ? Math.max(0, Math.min(255, a.brightness)) / 255
          : 1;
        const fixtureSources=groups.flatMap(group=>group.map(p=>{const settings=lightEditorSettings(d,p),profile={type:settings.resolvedType,...PROFILES[settings.resolvedType]};return {placement:p?{...p}:undefined,settings,profile,energy:profile.power*brightness*settings.intensity/group.length};}));
        return {
          id: d.entity_id,
          profile,
          placement:placement?{...placement}:undefined,settings,preview,
          ...((furniture.length||rowFixturePlacements(physical||placements.get(d.entity_id)))?{fixturePlacements:fixturePlacements.map(p=>({...p}))}:{}),fixtureSources,
          brightness,
          color: lightColor(a),
          energy: fixtureSources.reduce((sum,fixture)=>sum+fixture.energy,0),
        };
      });
    const energy = lit.reduce((n, l) => n + l.fixtureSources.reduce((sum,f)=>sum+f.energy*f.profile.fill,0), 0);
    const total = lit.reduce((n, l) => n + l.energy, 0);
    const color = [0, 1, 2].map((i) =>
      total ? lit.reduce((n, l) => n + l.color[i] * l.energy, 0) / total : 1,
    );
    return {
      id: room.id,
      on: lit.some((l) => l.brightness > 0),
      known:
        sources.length > 0 &&
        sources.every(knownLight),
      brightness: 1 - Math.exp(-energy * 1.65),
      color,
      lights: lit,
    };
  });
}

/** Floor footprints and material responses are scoped estimates, not physical light simulation. */
function clipPolygon(subject, clip) {
  const signed=clip.reduce((sum,a,i)=>{const b=clip[(i+1)%clip.length];return sum+a.x*b.z-b.x*a.z},0);
  const sign=signed>=0?1:-1;
  let output=subject;
  for(let i=0;i<clip.length && output.length;i++) {
    const a=clip[i],b=clip[(i+1)%clip.length],input=output;output=[];
    const side=p=>sign*((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x));
    for(let j=0;j<input.length;j++) {
      const p=input[j],q=input[(j+1)%input.length],sp=side(p),sq=side(q);
      if(sp>=-1e-8)output.push(p);
      if((sp>=0)!==(sq>=0)) {const t=sp/(sp-sq);output.push({x:p.x+t*(q.x-p.x),z:p.z+t*(q.z-p.z)})}
    }
  }
  return output;
}
function lightField(source, room, geometry) {
  const settings=source.settings,local=source.placement;
  const origin=local && Number.isFinite(local.x) && Number.isFinite(local.z)?{x:local.x,z:local.z}:geometry.interior(room.points);
  const height=Math.max(.1,Math.min(room.height,Number.isFinite(local?.y)?local.y:source.profile.height));
  const heading=settings.direction*Math.PI/180,offset=Math.min(settings.range,height*Math.tan(settings.tilt*Math.PI/180));
  let target={x:origin.x+Math.sin(heading)*offset,z:origin.z-Math.cos(heading)*offset};
  // Follow the ray only to its first boundary, including a concave notch.
  let previous=origin;
  for(let i=1;i<=32;i++) {
    const point={x:origin.x+(target.x-origin.x)*i/32,z:origin.z+(target.z-origin.z)*i/32};
    if(!geometry.inside(point,room.points)) {target=previous;break}
    previous=point;
  }
  const ratio=source.profile.type==='strip'?.25:source.profile.type==='wall'?.55:1;
  return {origin,target,height,heading,rx:settings.range,rz:settings.range*ratio};
}
function fieldStrength(point, field) {
  const dx=point.x-field.target.x,dz=point.z-field.target.z,c=Math.cos(field.heading),s=Math.sin(field.heading);
  return Math.max(0,1-Math.hypot((dx*c+dz*s)/field.rx,(-dx*s+dz*c)/field.rz));
}
function footprintGeometry(THREE, room, field, segments=32) {
  const points=room.points.map(p=>new THREE.Vector2(p.x,p.z));
  const triangles=THREE.ShapeUtils.triangulateShape(points,[]),positions=[],colors=[];
  const c=Math.cos(field.heading),s=Math.sin(field.heading);
  const edge=i=>{const a=i*Math.PI*2/segments,x=Math.cos(a)*field.rx,z=Math.sin(a)*field.rz;return {x:field.target.x+x*c-z*s,z:field.target.z+x*s+z*c}};
  for(let i=0;i<segments && positions.length<36864;i++)for(const triangle of triangles) {
    let clipped=clipPolygon([field.target,edge(i),edge(i+1)],triangle.map(index=>room.points[index]));
    if(field.receiverPolygon)clipped=clipPolygon(clipped,field.receiverPolygon);
    for(let j=1;j<clipped.length-1 && positions.length<36864;j++)for(const point of [clipped[0],clipped[j],clipped[j+1]]) {
      positions.push(point.x,0,point.z);const strength=Math.pow(fieldStrength(point,field),.65);colors.push(strength,strength,strength);
    }
  }
  const result=new THREE.BufferGeometry();result.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  result.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));return result;
}
function boundedFootprint(THREE,geometry,maxVertices){
  const p=geometry.attributes.position,c=geometry.attributes.color;if(p.count<=maxVertices)return geometry;
  // Retain the strongest already-clipped triangles. Even a coarse dense-scene
  // field therefore stays local and inside its original receiver/room.
  const triangles=Array.from({length:p.count/3},(_,i)=>i),score=i=>c.getX(i*3)+c.getX(i*3+1)+c.getX(i*3+2);
  const selected=triangles.sort((a,b)=>score(b)-score(a)||a-b).slice(0,Math.floor(maxVertices/3)).sort((a,b)=>a-b),positions=[],colors=[];
  for(const triangle of selected)for(let i=triangle*3;i<triangle*3+3;i++){positions.push(p.getX(i),p.getY(i),p.getZ(i));colors.push(c.getX(i),c.getY(i),c.getZ(i));}
  const result=new THREE.BufferGeometry();result.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));result.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.dispose();return result;
}

function lightInstances(states){
  const seen=new Set(),rows=[];
  for(const state of states)for(const source of state?.lights||[]){
    const positions=source.fixturePlacements||[source.placement];
    positions.forEach((placement,index)=>{const fixture=source.fixtureSources?.[index],instance=fixture?{...source,...fixture}:source;const key=seen.has(source.id)?source.id+'::fixture:'+state.id+':'+index:source.id;seen.add(source.id);rows.push({roomId:state.id,source:instance,placement,count:fixture?1:positions.length,key});});
  }return rows;
}
// A vertical cone stays inside the room footprint; furniture occlusion is not simulated.
export function containedLightBeam(room,field) {
  if(field?.supportId&&field.receiverPolygon){
    const height=field.height-field.receiverY,distance=Math.hypot(height,field.target.x-field.origin.x,field.target.z-field.origin.z),radius=Math.min(field.rx,field.rz);
    if(height>.03&&radius>.01&&Number.isFinite(distance)&&field.receiverPolygon.every(point=>Number.isFinite(point.x)&&Number.isFinite(point.z)))return {angle:Math.min(1.2,Math.atan(radius/distance)),distance,height,sourceY:field.height,receiverY:field.receiverY,directional:true};
    return null;
  }
  if(!field||Math.hypot(field.target.x-field.origin.x,field.target.z-field.origin.z)>.01||!Array.isArray(room?.points)||room.points.length<3)return null;
  let clearance=Infinity;
  for(let i=0;i<room.points.length;i++){
    const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,length=dx*dx+dz*dz;
    const t=length?Math.max(0,Math.min(1,((field.origin.x-a.x)*dx+(field.origin.z-a.z)*dz)/length)):0;
    clearance=Math.min(clearance,Math.hypot(field.origin.x-a.x-dx*t,field.origin.z-a.z-dz*t));
  }
  let inside=false;
  for(let i=0,j=room.points.length-1;i<room.points.length;j=i++){
    const a=room.points[i],b=room.points[j];if((a.z>field.origin.z)!==(b.z>field.origin.z)&&field.origin.x<(b.x-a.x)*(field.origin.z-a.z)/(b.z-a.z)+a.x)inside=!inside;
  }
  const radius=Math.min(field.rx,field.rz,clearance*.88),height=field.height;
  if(!inside||!Number.isFinite(radius)||radius<.25||!Number.isFinite(height)||height<.2)return null;
  const angle=Math.atan(radius/height);
  return {angle,distance:Math.hypot(height,radius),height};
}
export class RoomLighting {
  constructor(THREE,scene,geometry,{reduced=false,lowPower=false,realLights=false}={}) {
    this.THREE=THREE;this.scene=scene;this.geometry=geometry;this.reduced=reduced;
    this.rooms=new Map();this.channels=new Map();this.previewId=null;this.previewState=null;this.materials=new Map();
    this.needsLightingUpdate=true;
    this.spotSlots=realLights?Array.from({length:lowPower?1:2},()=>{
      const light=new THREE.SpotLight(0xffffff,0);light.castShadow=false;light.penumbra=.92;light.decay=2;light.visible=false;
      scene.add(light,light.target);return light;
    }):[];
    this.slots=Array.from({length:lowPower?3:6},()=>{
      const mesh=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({color:0xffdca5,
        vertexColors:true,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide,
        // Flat footprints have no back/front layers to composite separately.
        forceSinglePass:true,blending:THREE.AdditiveBlending,polygonOffset:true,polygonOffsetFactor:-1}));
      mesh.userData.lightingFootprint=true;mesh.raycast=()=>{};mesh.visible=false;scene.add(mesh);return mesh;
    });
  }
  setAppearance({strength,tint}={}) {
    if(!Number.isFinite(strength)||strength<.25||strength>2.5||!Array.isArray(tint)||tint.length!==3||!tint.every(value=>Number.isFinite(value)&&value>=.5&&value<=1))return false;
    this.appearanceStrength=strength;this.appearanceTint=[...tint];this.needsLightingUpdate=true;return true;
  }
  setOverview(value) {
    const next=value===true;
    if(Boolean(this.overview)===next)return false;
    this.overview=next;this.needsLightingUpdate=true;
    if(this.layout)this.sync(this.layout,this.catalog,this.nodes);
    return true;
  }
  setViewRoom(id){const next=id&&this.rooms.has(id)?id:null;if(this.focusedRoomId!==next)this.needsLightingUpdate=true;this.focusedRoomId=next;}
  setFocusLight(id){if(this.focusedLightId!==id)this.needsLightingUpdate=true;this.focusedLightId=id||null;}
  setFocusRoom(id) {
    // A view emphasis, separate from observed light energy and physical lamps.
    const next=id&&this.rooms.has(id)?id:null;
    if(next!==this.selectionRoomId)this.needsLightingUpdate=true;
    this.selectionRoomId=next;
  }
  setSettingsPreview(id,settings) {
    if(!id){this.settingsPreview=null;if(this.layout)this.sync(this.layout,this.catalog,this.nodes);return true;}
    const device=this.catalog?.devices.find(d=>d.entity_id===id);
    if(!this.layout?.devices.some(p=>p.entityId===id)||!id.startsWith('light.')||!knownLight(device)||!(device.state==='on'||this.previewId===id)||!settings||typeof settings!=='object'||Array.isArray(settings)||Object.keys(settings).some(key=>!['range','intensity'].includes(key))||!Number.isFinite(settings.range)||settings.range<.3||settings.range>8||!Number.isFinite(settings.intensity)||settings.intensity<0||settings.intensity>2)return false;
    this.settingsPreview={id,values:{range:settings.range,intensity:settings.intensity}};
    this.sync(this.layout,this.catalog,this.nodes);return true;
  }
  setPreview(id) {
    if(!id||this.settingsPreview?.id!==id)this.settingsPreview=null;
    const device=this.catalog?.devices.find(d=>d.entity_id===id);
    const valid=id && this.layout?.devices.some(p=>p.entityId===id) &&
      id.startsWith('light.') && knownLight(device);
    this.previewId=valid?id:null;this.previewState=valid?previewState(device):null;
    if(this.layout)this.sync(this.layout,this.catalog,this.nodes);
    return !id || Boolean(valid);
  }

  prepareRebuild() {
    this.restoreMaterials();
    for(const light of this.spotSlots){light.intensity=0;light.visible=false;this.scene.add(light,light.target);}
    for(const slot of this.slots){this.scene.add(slot);slot.visible=false}
  }
  restoreMaterials() {
    for(const [node,record] of this.materials) {
      if(node.material===record.material)node.material=record.original;
      if(record.instanceBase && node.instanceColor===record.instanceAttribute){node.instanceColor.array.set(record.instanceBase);node.instanceColor.needsUpdate=true;}
      const originals=Array.isArray(record.original)?record.original:[record.original];
      (Array.isArray(record.material)?record.material:[record.material]).forEach((material,index)=>{
        if(material!==originals[index])material?.dispose?.();
      });
    }
    this.materials.clear();for(const data of this.rooms.values())data.materialTargets=null;this.materialRefreshElapsed=.5;
  }
  sync(layout,catalog,nodes) {
    this.layout=layout;this.catalog=catalog;this.nodes=nodes;this.catalogIndex=new Map(catalog.devices.map(d=>[d.entity_id,d]));
    if(this.previewId){
      const source=catalog.devices.find(d=>d.entity_id===this.previewId);
      // External switches, HA UI and automations use this same state path.
      // Real source changes end a renderer-only preview instead of hiding OFF.
      if(!layout.devices.some(p=>p.entityId===this.previewId)||!knownLight(source)||previewState(source)!==this.previewState){
        this.previewId=null;this.previewState=null;
      }
    }
    if(this.settingsPreview){const device=catalog.devices.find(d=>d.entity_id===this.settingsPreview.id);if(!knownLight(device)||!(device.state==='on'||this.previewId===device.entity_id)||!layout.devices.some(p=>p.entityId===this.settingsPreview.id))this.settingsPreview=null;}
    const viewLayout=this.settingsPreview?{...layout,devices:layout.devices.map(p=>p.entityId===this.settingsPreview.id?{...p,lighting:{...p.lighting,...this.settingsPreview.values}}:p)}:layout;
    const states=roomLighting(viewLayout,catalog,this.overview?null:this.previewId),old=this.rooms;
    const geometrySignature=JSON.stringify(layout.rooms.map(room=>[room.id,room.x,room.z,room.rotation,room.height,room.points])),signature=JSON.stringify([states,geometrySignature]),sameRooms=layout.rooms.length===old.size&&layout.rooms.every(room=>old.get(room.id)?.room===room&&old.get(room.id)?.group===nodes.get(room.id));
    if(signature===this.syncSignature&&sameRooms)return;
    this.needsLightingUpdate=true;
    for(const light of this.spotSlots){light.intensity=0;light.visible=false;}
    const sameGeometry=sameRooms&&geometrySignature===this.geometrySignature;
    this.syncSignature=signature;this.geometrySignature=geometrySignature;if(!sameGeometry)this.restoreMaterials();this.rooms=new Map();
    for(const room of layout.rooms) {
      const group=nodes.get(room.id);if(!group)continue;
      group.updateWorldMatrix(true,true);
      this.rooms.set(room.id,{room,group,state:states.find(s=>s.id===room.id),current:old.get(room.id)?.current||0,...(sameGeometry?{materialResponse:old.get(room.id)?.materialResponse,materialTargets:old.get(room.id)?.materialTargets}:{})});
    }
    const oldFields=new Map((this.lightRows||[]).map(row=>[row.key,row]));
    const deskGeometries=new Map();
    this.lightRows=lightInstances(states).map(row=>{
      const data=this.rooms.get(row.roomId),source={...row.source,placement:row.placement,energy:row.source.energy/row.count};
      if(!data)return null;
      const isDesk=source.profile.type==='desk';
      if(isDesk&&!deskGeometries.has(data.room.id))deskGeometries.set(data.room.id,this.deskGeometry(data));
      const fieldKey=JSON.stringify([data.room.points,data.room.height,source.settings,source.placement,source.profile,...(isDesk?[data.room.decor?.items]:[])]),prior=oldFields.get(row.key);
      return {...row,source,roomKey:JSON.stringify(data.room.points),fieldKey,field:prior?.fieldKey===fieldKey?prior.field:isDesk?deskField(source,data.room,deskGeometries.get(data.room.id)):lightField(source,data.room,this.geometry)};
    }).filter(Boolean);
    const valid=new Set(this.lightRows.filter(row=>row.source.energy>0).map(row=>row.key));
    for(const [id,channel] of this.channels) {
      if(valid.has(id)) {if(channel.source.preview && this.previewId!==id)this.channels.delete(id);continue}
      const device=catalog.devices.find(d=>d.entity_id===id),placement=layout.devices.find(p=>p.entityId===id);
      const room=this.rooms.get(channel.room.id);
      const assigned=placement?.roomId || layout.rooms.find(r=>r.spaceId &&
        [device?.space?.id,device?.space?.registryId,...(device?.space?.sourceAreaIds||[])].includes(r.spaceId))?.id;
      const sameSettings=device && JSON.stringify(lightEditorSettings(device,placement))===JSON.stringify(channel.source.settings);
      const samePosition=JSON.stringify(placement)===JSON.stringify(channel.source.placement);
      if(!this.reduced && !channel.source.preview && device?.state==='off' && knownLight(device) &&
        room && assigned===channel.room.id && sameSettings && samePosition &&
        JSON.stringify(room.room.points)===channel.roomKey) {
        channel.fading=true;channel.fadeElapsed ||= 0;channel.group=room.group;channel.room=room.room;
      } else this.channels.delete(id);
    }
  }

  // Geometry attachment is explicitly invalidated by scene loaders/rebuilds.
  // A stable room must not rescan every mesh simply because time elapsed.
  invalidateMaterials() { this.materialRefreshElapsed=.5; }
  invalidateVisibility() { this.needsLightingUpdate=true; }
  materialTargets(data,refresh=false) {
    if(data.materialTargets&&!refresh)return data.materialTargets;
    const targets=[];data.group.updateWorldMatrix(true,true);
    data.group.traverse(node=>{
      if(!node.isMesh||node.userData.lightingFootprint||!(Array.isArray(node.material)?node.material:[node.material]).some(material=>material?.color))return;
      let parent=node,furnitureReceiver=false;while(parent&&parent!==data.group){if(parent.userData.type==='device')return;if(parent.userData.type==='furniture')furnitureReceiver=true;parent=parent.parent;}
      let record=this.materials.get(node);
      if(!record){
        const original=node.material,source=Array.isArray(original)?original:[original];
        const copies=source.map(material=>{
          if(!material?.color)return material;
          const copy=material.clone();
          // Cutaway planes belong to the scene. Material.clone() duplicates
          // planes, which would freeze this owned color material at its old cut.
          copy.clippingPlanes=material.clippingPlanes;
          return copy;
        });
        const base=source.map(material=>{if(!material?.color)return null;const color=material.userData.baseLightingColor||material.color;return color.clone?color.clone():new this.THREE.Color().setRGB(color.r,color.g,color.b);});
        record={original,material:Array.isArray(original)?copies:copies[0],base,disposed:false};
        for(const material of copies)if(material?.color)material.addEventListener?.('dispose',()=>{record.disposed=true;});
        node.material=record.material;this.materials.set(node,record);
      }
      if(!record.geometry){
        record.geometry=node.geometry;
        node.geometry.addEventListener?.('dispose',()=>{record.disposed=true;});
        if(node.isInstancedMesh)node.addEventListener?.('dispose',()=>{record.disposed=true;});
      }
      if(record.disposed)return;
      if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
      const center=node.geometry.boundingBox.getCenter(new this.THREE.Vector3()).applyMatrix4(node.matrixWorld);
      const local=this.geometry.worldToLocal(data.room,{x:center.x,z:center.z});
      let instances=null;
      if(node.isInstancedMesh && node.userData.lightingInstances===true){
        // Capture unshaded colors once, including caller-provided vertex tint.
        if(!record.instanceBase || record.instanceAttribute!==node.instanceColor || record.instanceBase.length!==node.count*3){
          const color=new this.THREE.Color(1,1,1);
          if(!node.instanceColor)for(let i=0;i<node.count;i++)node.setColorAt(i,color);
          const previous=record.instanceAttribute===node.instanceColor?record.instanceBase:null;
          record.instanceAttribute=node.instanceColor;
          record.instanceBase=node.instanceColor.array.slice(0,node.count*3);
          if(previous)record.instanceBase.set(previous.subarray(0,record.instanceBase.length));
        }
        const matrix=new this.THREE.Matrix4(),point=new this.THREE.Vector3();
        const origin=node.geometry.boundingBox.getCenter(new this.THREE.Vector3());
        instances=[];
        for(let i=0;i<node.count;i++){
          node.getMatrixAt(i,matrix);point.copy(origin).applyMatrix4(matrix).applyMatrix4(node.matrixWorld);
          instances.push(this.geometry.worldToLocal(data.room,{x:point.x,z:point.z}));
        }
      }
      targets.push({node,record,local,instances,furnitureReceiver,materials:Array.isArray(record.material)?record.material:[record.material]});
    });
    data.materialTargets=targets;return targets;
  }
  deskGeometry(data){
    const dimensions=new Map(),items=new Map((data.room.decor?.items||[]).map(item=>[item.id,item]));
    const type=item=>{try{return globalThis.HomeObjectAppearance?.normalizeFurniture(item)?.type||item.appearance?.type}catch{return null}};
    data.group.traverse(node=>{const item=items.get(node.userData?.key);if(node.userData?.type!=='furniture'||!item||type(item)!=='desk')return;
      const bounds=decorativeLightHostBounds(this.THREE,node);if(bounds.isEmpty())return;const size=bounds.getSize(new this.THREE.Vector3());dimensions.set(item.id,{width:size.x*Math.abs(node.scale.x),height:size.y*Math.abs(node.scale.y),depth:size.z*Math.abs(node.scale.z)});
    });
    return {...this.geometry,furnitureType:type,furnitureDimensions:item=>dimensions.get(item.id),deviceModel:appearance=>globalThis.HomeObjectAppearance?.deviceModel(appearance)};
  }
  orderedChannels(active,surfacePriority=false){
    const room=this.selectionRoomId||this.focusedRoomId,rank=channel=>channel.id===this.focusedLightId?4:room&&channel.room.id===room?(channel.field.supportId?3:2):(surfacePriority&&channel.field.supportId?1:0);
    return this.focusedLightId||room||surfacePriority?[...active].sort((a,b)=>rank(b)-rank(a)):active;
  }
  footprintOpacity(channel){return Math.min(.32,(channel.field.supportId?Math.sqrt(channel.current)*.65:channel.current*.24)*(this.appearanceStrength??1));}
  syncFootprintBatch(slot,channels){
    const T=this.THREE,records=[];this.scene.updateWorldMatrix(true,false);
    const inverse=new T.Matrix4().copy(this.scene.matrixWorld).invert();
    for(const channel of channels){channel.group.updateWorldMatrix(true,false);records.push({channel,matrix:new T.Matrix4().multiplyMatrices(inverse,channel.group.matrixWorld)});}
    const key=JSON.stringify(['batch',records.map(({channel,matrix})=>[channel.key,channel.room.points,channel.field,matrix.elements])]);
    if(slot.userData.geometryKey!==key){
      const positions=[],strengths=[],ranges=[],templates=new Map(),segments=channels.length<=32?16:channels.length<=128?8:4,maxVertices=Math.max(3,Math.floor(300000/channels.length/3)*3);
      for(const {channel,matrix} of records){
        // Overflow fields keep room/receiver clipping but use fewer radial
        // segments, bounding the extra geometry without adding draw calls.
        const templateKey=JSON.stringify([channel.room.points,channel.field]);let part=templates.get(templateKey);
        if(!part){part=boundedFootprint(T,footprintGeometry(T,channel.room,channel.field,segments),maxVertices);templates.set(templateKey,part);}
        const p=part.attributes.position,c=part.attributes.color,offset=positions.length/3,point=new T.Vector3();
        for(let i=0;i<p.count;i++){point.set(p.getX(i),channel.field.receiverY??.145,p.getZ(i)).applyMatrix4(matrix);positions.push(point.x,point.y,point.z);strengths.push(c.getX(i));}
        ranges.push({id:channel.id,key:channel.key,roomId:channel.room.id,offset,count:p.count});
      }
      for(const part of templates.values())part.dispose();
      const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(positions.length),3));geometry.computeBoundingSphere();
      slot.geometry.dispose();slot.geometry=geometry;slot.userData.geometryKey=key;slot.userData.sourceRecords=ranges;slot.userData.strengths=Float32Array.from(strengths);slot.userData.batchSegments=segments;
    }
    const colors=slot.geometry.attributes.color,channelsByKey=new Map(channels.map(channel=>[channel.key,channel]));let changed=false;
    for(const record of slot.userData.sourceRecords){const channel=channelsByKey.get(record.key),opacity=this.footprintOpacity(channel)/.32;
      for(let i=record.offset;i<record.offset+record.count;i++)for(let c=0;c<3;c++){const value=Math.fround(slot.userData.strengths[i]*channel.source.color[c]*(this.appearanceTint?.[c]??1)*opacity),offset=i*3+c;if(colors.array[offset]!==value){colors.array[offset]=value;changed=true;}}
    }
    if(changed)colors.needsUpdate=true;
    if(slot.parent!==this.scene)this.scene.add(slot);slot.position.set(0,0,0);slot.material.color.setRGB(1,1,1);slot.material.opacity=.32;slot.visible=true;
    Object.assign(slot.userData,{footprintBatch:true,sourceIds:[...new Set(channels.map(channel=>channel.id))],emitterKeys:channels.map(channel=>channel.key),roomId:null,sourceId:null,center:null,height:null,preview:channels.some(channel=>channel.source.preview)});
  }
  syncFootprints(active){
    const visible=channel=>{for(let node=channel.group;node;node=node.parent)if(node.visible===false)return false;return true;};
    const ordered=this.orderedChannels(active.filter(visible),true),overflow=ordered.length>this.slots.length;
    this.slots.forEach((slot,i)=>{
      if(overflow&&i===this.slots.length-1){this.syncFootprintBatch(slot,ordered.slice(i));return;}
      const channel=ordered[i];if(!channel){slot.visible=false;slot.material.opacity=0;slot.userData.sourceIds=[];slot.userData.emitterKeys=[];return;}
      const key=JSON.stringify([channel.room.points,channel.field]);
      if(slot.userData.geometryKey!==key){slot.geometry.dispose();slot.geometry=footprintGeometry(this.THREE,channel.room,channel.field);slot.userData.geometryKey=key;}
      if(slot.parent!==channel.group)channel.group.add(slot);
      slot.position.set(0,channel.field.receiverY??.145,0);slot.visible=true;
      slot.material.color.setRGB(channel.source.color[0]*(this.appearanceTint?.[0]??1),channel.source.color[1]*(this.appearanceTint?.[1]??1),channel.source.color[2]*(this.appearanceTint?.[2]??1));slot.material.opacity=this.footprintOpacity(channel);
      Object.assign(slot.userData,{footprintBatch:false,sourceRecords:null,strengths:null,sourceIds:[channel.id],emitterKeys:[channel.key],roomId:channel.room.id,sourceId:channel.id,preview:channel.source.preview,center:this.geometry.localToWorld(channel.room,channel.field.origin),height:channel.field.height});
    });
  }
  syncPhysicalLights(active) {
    if(!this.spotSlots.length)return;
    active=this.orderedChannels(active,true);
    const candidates=[];
    selection: for(let pass=0;pass<(this.focusedRoomId?2:1);pass++)for(const channel of active){
      if(this.focusedRoomId&&(channel.room.id===this.focusedRoomId)!==(pass===0)&&channel.id!==this.focusedLightId)continue;
      const device=this.catalogIndex?.get(channel.id);
      if(channel.fading||!knownLight(device)||!(device.state==='on'||channel.source.preview&&this.previewId===channel.id))continue;
      const beam=containedLightBeam(channel.room,channel.field);if(!beam)continue;
      candidates.push({channel,beam});if(candidates.length===this.spotSlots.length)break selection;
    }
    this.spotSlots.forEach((light,index)=>{
      const candidate=candidates[index];
      if(!candidate){light.intensity=0;light.visible=false;return;}
      const {channel,beam}=candidate,origin=channel.field.origin;
      if(light.parent!==channel.group)channel.group.add(light,light.target);
      light.position.set(origin.x,beam.sourceY??(beam.height+.145),origin.z);light.target.position.set(beam.directional?channel.field.target.x:origin.x,beam.receiverY??.145,beam.directional?channel.field.target.z:origin.z);
      light.angle=beam.angle;light.distance=beam.distance*1.6;light.color.setRGB(channel.source.color[0]*(this.appearanceTint?.[0]??1),channel.source.color[1]*(this.appearanceTint?.[1]??1),channel.source.color[2]*(this.appearanceTint?.[2]??1));
      light.intensity=Math.min(1800,channel.current*(beam.directional?2800:14)*(beam.directional?beam.distance*beam.distance:beam.height*beam.height)*(this.appearanceStrength??1));
      light.visible=light.intensity>0;light.userData.roomId=channel.room.id;light.userData.sourceId=channel.id;
    });
  }
  tick(delta,{daylightAmount=0}={}) {
    const daylight=Number.isFinite(daylightAmount)?Math.max(0,Math.min(1,daylightAmount)):0;
    if(this.materialDaylightAmount!==daylight){this.materialDaylightAmount=daylight;this.needsLightingUpdate=true;}
    const reflectionBaseline=this.overview ? .30+.40*daylight : .22+.78*daylight;
    // Existing visible physical lights must still lose their display authority
    // immediately if a shared catalog record is invalidated in place. Check
    // only the bounded 1–2 spot slots; a stable frame never scans all sources.
    for(const light of this.spotSlots)if(light.visible){
      const id=light.userData.sourceId,device=this.catalogIndex?.get(id);
      if(this.catalog?.sourceReady===false||this.catalog?.stateObservation?.status==='stale'||!knownLight(device)||!(device.state==='on'||this.previewId===id)||
        this.previewId===id&&previewState(device)!==this.previewState){
        this.needsLightingUpdate=true;
        if(this.layout)this.sync(this.layout,this.catalog,this.nodes);
        break;
      }
    }
    // Camera gestures do not change room lighting. Once exact source energy has
    // settled, keep its materials and footprint slots without rebuilding maps,
    // sorting channels or serializing room fields on every navigation frame.
    if(this.needsLightingUpdate===false&&!(this.materialRefreshElapsed>=.5)&&this.lastTickFocusRoomId===this.focusedRoomId)return false;
    this.lastTickFocusRoomId=this.focusedRoomId;
    const active=[],refreshMaterials=this.materialRefreshElapsed>=.5;
    this.materialRefreshElapsed=0;
    for(const row of this.lightRows||[]) {
      const data=this.rooms.get(row.roomId),source=row.source;
      if(source.energy<=0)continue;
      const prior=this.channels.get(row.key),current=this.reduced?source.energy:
        (prior?.current||0)+(source.energy-(prior?.current||0))*(1-Math.exp(-Math.min(.1,delta)*7));
      // Stop sub-pixel easing work once relative energy differs by less than
      // 1/1024; the final value is still the exact reported source energy.
      const settled=Math.abs(current-source.energy)<source.energy/1024?source.energy:current;
      const channel={id:source.id,key:row.key,current:settled,source,room:data.room,roomKey:row.roomKey,group:data.group,field:row.field};
      this.channels.set(row.key,channel);if(current>.001)active.push(channel);
    }
    for(const [id,channel] of this.channels)if(channel.fading) {
      channel.fadeElapsed+=Math.min(.1,Math.max(0,delta));
      channel.current*=Math.exp(-Math.min(.1,Math.max(0,delta))*9);
      if(channel.fadeElapsed>=.5 || channel.current<.001)this.channels.delete(id);
      else active.push(channel);
    }
    active.sort((a,b)=>Number(b.source.preview)-Number(a.source.preview) || b.current-a.current);
    // GPU footprints are bounded separately from each room's material response.
    // Overview is a status-reading view: previews and OFF easing cannot paint
    // an apparently lit room. Interior previews retain their original behavior.
    const observedActive=this.overview?active.filter(channel=>!channel.source.preview&&!channel.fading&&this.catalog?.sourceReady!==false&&this.catalog?.stateObservation?.status!=='stale'&&knownLight(this.catalogIndex?.get(channel.id))&&this.catalogIndex.get(channel.id).state==='on'):active;
    const materialChannels=new Map();
    for(const channel of observedActive) {
      const channels=materialChannels.get(channel.room.id)||[];
      channels.push(channel);materialChannels.set(channel.room.id,channels);
    }
    this.syncPhysicalLights(observedActive);
    this.syncFootprints(observedActive);
    for(const data of this.rooms.values()) {
      const channels=materialChannels.get(data.room.id)||[];
      // A bounded room-wide diffuse response keeps distant receivers legible,
      // independently of the small GPU-light pool. It is a visual estimate,
      // not a claim of measured lux; source profile, brightness and color remain.
      const overviewEnergy=this.overview?channels.reduce((sum,channel)=>sum+channel.current*channel.source.profile.fill,0)*(this.appearanceStrength??1):0;
      const total=this.overview?channels.reduce((sum,channel)=>sum+channel.current,0):0;
      const color=this.overview?[0,1,2].map(i=>total?channels.reduce((sum,channel)=>sum+channel.current*channel.source.color[i],0)/total:1):data.state.color;
      const responseBrightness=energy=>1-Math.exp(-(this.overview?energy*(this.appearanceStrength??1)+overviewEnergy*.55:energy)*1.65);
      const responseFactor=brightness=>this.overview?reflectionBaseline+brightness*(1.12-reflectionBaseline):(data.state.known||data.state.on)?reflectionBaseline+brightness*(1-reflectionBaseline):1;
      const emphasis=this.selectionRoomId?(data.room.id===this.selectionRoomId?1.04:.82):1;
      const response=JSON.stringify([Boolean(this.overview),emphasis,daylight,this.appearanceStrength,this.appearanceTint,data.state.known,data.state.on,data.state.color,channels.map(channel=>[channel.id,channel.current,channel.source.color,channel.source.profile.fill,channel.field])]);
      if(!refreshMaterials&&data.materialResponse===response)continue;
      data.materialResponse=response;
      for(const {node,record,local,instances,furnitureReceiver,materials} of this.materialTargets(data,refreshMaterials)){
        // Detached/replaced meshes can await a scene rebuild; never shade them.
        let parent=node;while(parent&&parent!==data.group)parent=parent.parent;
        if(parent!==data.group||record.disposed||node.material!==record.material)continue;
        const energy=channels.reduce((sum,channel)=>sum+channel.current*channel.source.profile.fill*fieldStrength(local,channel.field),0);
        const brightness=responseBrightness(energy),factor=responseFactor(brightness);
        if(instances){
          const attribute=node.instanceColor;
          if(attribute!==record.instanceAttribute)continue;
          let changed=false;
          for(let i=0;i<instances.length;i++){
            const energy=channels.reduce((sum,channel)=>sum+channel.current*channel.source.profile.fill*fieldStrength(instances[i],channel.field),0);
            const brightness=responseBrightness(energy),factor=responseFactor(brightness);
            for(let c=0;c<3;c++){
              const offset=i*3+c,value=Math.fround(record.instanceBase[offset]*factor*emphasis);
              if(attribute.array[offset]!==value){attribute.array[offset]=value;changed=true;}
            }
          }
          if(changed)attribute.needsUpdate=true;
        }
        materials.forEach((material,index)=>{
          if(!record.base[index])return;
          material.color.copy(record.base[index]).multiplyScalar(instances?1:factor*emphasis);
          // A bounded reflected-light estimate keeps room furniture readable
          // when the small physical-light budget cannot simulate indirect bounce.
          // Use the receiver's own reflectance; never modify owned emitters.
          const original=Array.isArray(record.original)?record.original[index]:record.original;
          if(furnitureReceiver&&!node.isInstancedMesh&&material.emissive&&!material.userData?.furnitureLightRole&&original?.emissive&&original.emissive.r===0&&original.emissive.g===0&&original.emissive.b===0){
            material.emissive.setRGB(record.base[index].r*color[0],record.base[index].g*color[1],record.base[index].b*color[2]);
            material.emissiveIntensity=Math.min(this.overview ? .26 : .18,brightness*.45)*(this.appearanceStrength??1);
          }
          if(node.userData.roomSurface && material.emissive) {
            material.emissive.setRGB(color[0]*(this.appearanceTint?.[0]??1),color[1]*(this.appearanceTint?.[1]??1),color[2]*(this.appearanceTint?.[2]??1));material.emissiveIntensity=brightness*(this.overview ? .14 : .035)*(this.appearanceStrength??1);
          }
        });
      }
    }
    this.needsLightingUpdate=false;
    for(const channel of this.channels.values())if(channel.fading||channel.current!==channel.source?.energy){this.needsLightingUpdate=true;break;}
    return true;
  }
  dispose() {
    for(const light of this.spotSlots){light.removeFromParent();light.target.removeFromParent();light.dispose?.();}
    this.spotSlots.length=0;
    this.restoreMaterials();
    for(const slot of this.slots){slot.removeFromParent();slot.geometry.dispose();slot.material.dispose()}
    this.rooms.clear();this.channels.clear();this.previewId=null;this.previewState=null;
  }
}
