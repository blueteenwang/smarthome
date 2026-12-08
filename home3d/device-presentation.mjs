import {VACUUM_BODY} from './vacuum-visual.mjs';
import {recessedRowMetrics} from './recessed-light-row.mjs';
import {SMART_PLUG_BODIES,automaticSocketModel} from './smart-plug-visual.mjs';
import {isCurtainEntity} from './cover-state.mjs';
import '../home-appearance-model.js';
import '../home-device-identity.js';
// Visual identity only: actual device capabilities and controls remain domain-owned.
const VISUALS = Object.freeze(Object.fromEntries(Object.entries({
  light:'灯',climate:'空调',cover:'窗帘',airer:'晾衣架',fan:'风扇',camera:'摄像头',presence:'在场传感器',
  motion:'运动传感器',towel_rack:'毛巾架',temperature:'温度传感器',humidity:'湿度传感器',sensor:'传感器',
  switch:'开关',opening:'门窗设备',media:'影音设备',fridge:'冰箱',washer:'洗衣机',dryer:'烘干机',vacuum:'扫地机',device:'设备',
}).map(([kind,label]) => [kind,Object.freeze({kind,label})])));
const VISUAL_MODELS = Object.freeze({
  light:'light',recessed_light_row:'light',corner_strip_light:'light',paired_pendant_light:'light',paired_flat_pendant_light:'light',twin_recessed_light:'light',flush_disc_light:'light',ceiling_light:'light',downlight:'light',strip_light:'light',floor_lamp:'light',
  wall_light:'light',desk_bar_lamp:'light',desk_1s_lamp:'light',desk_lamp:'light',linear_pendant:'light',panel_light:'light',chandelier:'light',spotlight:'light',ring_pendant:'light',oval_pendant:'light',globe_pendant:'light',dome_pendant:'light',
  climate:'climate',tower_ac:'climate',duct_ac:'climate',cover:'cover',concealed_drying_rack:'airer',drying_rack:'airer',sheer_curtain:'cover',roller_blind:'cover',fan:'fan',ceiling_fan:'fan',
  camera:'camera',towel_rack:'towel_rack',switch:'switch',media_player:'media',speaker:'media',xiaoai_play_speaker:'media',xiaoai_pro_speaker:'media',cylinder_speaker:'media',smart_display:'media',fridge:'fridge',washer:'washer',dryer:'dryer',vacuum:'vacuum',
});
/** Resolve presentation only. A manufacturer never establishes a device type. */
export function resolvedDeviceModel(entity, placement = {}) {
  let explicit;try{explicit=globalThis.HomeObjectAppearance?.deviceModel(placement.appearance);}catch{}
  explicit ??= placement.appearance?.model;
  if(explicit&&explicit!=='auto')return explicit;
  const actual=String(entity?.entity_id||placement.entityId||'').split('.')[0];
  const socket=automaticSocketModel(entity);if(socket)return socket;
  const functional=globalThis.HomeDeviceIdentity?.identity(entity).visualModel;
  if(functional)return functional;
  if(actual==='media_player'&&['speaker','receiver'].includes(entity?.attributes?.device_class))return 'speaker';
  return actual;
}
export function deviceVisualKind(entity, placement = {}) {
  const actualDomain = String(entity?.entity_id || placement.entityId || '').split('.')[0];
  const model = resolvedDeviceModel(entity,placement);
  if(model==='ceiling_presence_sensor')return entity?.attributes?.device_class==='motion'||globalThis.HomeDeviceIdentity?.identity(entity)?.visualModel==='motion'?VISUALS.motion:VISUALS.presence;
  if(actualDomain==='cover'&&['door','garage','gate','window','damper','awning'].includes(entity?.attributes?.device_class)&&['cover','sheer_curtain','roller_blind'].includes(model))return VISUALS.opening;
  if(Object.hasOwn(SMART_PLUG_BODIES,model))return Object.freeze({kind:'switch',label:'插座'});
  if (Object.hasOwn(VISUAL_MODELS,model)) return VISUALS[VISUAL_MODELS[model]];
  if (['sensor','binary_sensor'].includes(model)) {
    const deviceClass = entity?.attributes?.device_class;
    if (['motion','presence','temperature','humidity'].includes(deviceClass)) return VISUALS[deviceClass];
    if (deviceClass === 'occupancy') return VISUALS.presence;
    return VISUALS.sensor;
  }
  return VISUALS.device;
}

// These are conservative bounds of our schematic device meshes, not measured
// dimensions of a household device. Decisions affect presentation only.
const BODIES = Object.freeze({
  ...SMART_PLUG_BODIES,ceiling_presence_sensor:[.0426,.0426,-.02525,.02525],recessed_light_row:[3.78,.18,-.02,.02],
  light: [.52, .52, -.16, .28], cover: [.84, .10, -.45, .47], sheer_curtain: [.84, .10, -.45, .47], drying_rack:[1.8,.6,-.94,.03], concealed_drying_rack:[1.8,.12,-.94,.03],
  climate: [.65, .20, -.12, .12], fan: [.50, .50, -.33, .46],
  media_player: [1.20, .24, -.333, .46], switch: [.22, .12, -.14, .14],
  camera: [.1, .1, -.04825, .04825], fridge: [.65, .78, -.18, 1.62],
  towel_rack: [.55,.12,-.45,.45],
  washer: [.65, .68, 0, .9], dryer: [.65, .68, 0, .9], vacuum: [VACUUM_BODY.width,VACUUM_BODY.depth,VACUUM_BODY.bottom,VACUUM_BODY.top],
  corner_strip_light:[3.02,.006,-1.05,1.05],paired_pendant_light:[.20,.09,-1.415,0],paired_flat_pendant_light:[.21,.10,-1.4,0],twin_recessed_light:[1.08,.18,-.02,.02],flush_disc_light:[.52,.52,-.0275,.0275],ceiling_light:[.5,.5,-.047,.035], downlight:[.18,.18,-.047,.035], strip_light:[1.2,.06,-.024,.013],
  wall_light:[.22,.28,-.12,.12],desk_bar_lamp:[.20,.20,0,.48],desk_1s_lamp:[.30,.24,0,.43],desk_lamp:[.54,.24,0,.38],linear_pendant:[1.2,.09,-.072,.2425],
  panel_light:[.6,.6,-.0395,.0275],chandelier:[.56,.56,-.095,.2625],spotlight:[.14,.23,-.135,.1125],
  globe_pendant:[.48,.48,-.36,.36],dome_pendant:[.56,.56,-.36,.36],ring_pendant:[1,.95,-.36,.36],oval_pendant:[1.25,.4,-.36,.36],
  floor_lamp:[.48,.48,0,1.55],tower_ac:[.44,.44,0,1.6],ceiling_fan:[1.37,1.37,-.09,.24],
  duct_ac:[1.5,.18,-.08,.08],
  roller_blind:[.86,.08,-.425,.453],xiaoai_play_speaker:[.095,.095,-.07,.07],xiaoai_pro_speaker:[.118,.118,-.1075,.1075],cylinder_speaker:[.16,.16,-.15,.15],speaker:[.22,.34,-.15,.265],smart_display:[.26,.045,-.13,.13],
});
const CAMERA_BODIES=Object.freeze({c6wi:[.09618,.09618,-.04585,.04585],standard:BODIES.camera,bullet:[.072,.13183,-.08,.05],dome:[.116,.116,-.03014,.048],compact:[.069,.068,-.054,.0515]});
const EPS = 1e-7;
function domain(placement,entity) { return resolvedDeviceModel(entity,placement); }
/** Per-axis visual factors; schema validation owns writes, malformed old data stays neutral. */
export function modelAxisScale(value) {
  return Object.fromEntries(['x','y','z'].map(axis=>[axis,Number.isFinite(value?.[axis])&&value[axis]>=.1&&value[axis]<=10?value[axis]:1]));
}
/** Full schematic body, independent of compact marker fallback; excludes the ground locator. */
export function deviceModelDimensions(placement,{base=false,entity}={}) {
  const kind=resolvedDeviceModel(entity,placement),row=kind==='recessed_light_row'?recessedRowMetrics(placement.appearance):null,[width,depth,bottom,top]=row?[row.width,row.depth,row.bottom,row.top]:kind==='media_player'&&placement.appearance?.mount==='wall'?[1.2,.104,-.22,.46]:kind==='fan'&&placement.appearance?.style==='slim_pedestal'?[.36,.33,-.325,.795]:kind==='camera'?(CAMERA_BODIES[placement.appearance?.style]||CAMERA_BODIES.standard):BODIES[kind]||[.24,.28,-.12,.12];
  const axis=base?{x:1,y:1,z:1}:modelAxisScale(placement.appearance?.axisScale);
  const floorOffset=kind==='vacuum'?bottom*(1-axis.y):0,inverted=kind==='camera'&&placement.appearance?.inverted===true;
  return {width:width*axis.x,depth:depth*axis.z,height:(top-bottom)*axis.y,bottom:(inverted?-top:bottom)*axis.y+floorOffset,top:(inverted?-bottom:top)*axis.y+floorOffset};
}
/** Move the installation anchor while keeping the entire schematic body in the room. */
export function deviceHeightStep(placement,entity,room,delta) {
  if(!Number.isFinite(delta)||!Number.isFinite(placement?.y)||!Number.isFinite(room?.height))throw Error('安装高度无效');
  const dimensions=deviceModelDimensions(placement,{entity}),minimum=Math.max(0,-dimensions.bottom),maximum=Math.min(room.height,room.height-dimensions.top);
  if(maximum<minimum)throw Error('模型高于空间，请先缩小模型尺寸');
  return Math.max(minimum,Math.min(maximum,Math.round((placement.y+delta)*1000)/1000));
}
function body(placement,entity) {
  const kind=resolvedDeviceModel(entity,placement),dimensions=deviceModelDimensions(placement,{entity});
  const base=kind==='vacuum'?0:placement.y||0;
  // The gun camera mount is slightly behind its optical body centre. Keep its
  // measured dimensions while testing the footprint around the actual centre.
  const offset=kind==='camera'&&placement.appearance?.style==='bullet'?.005915*modelAxisScale(placement.appearance?.axisScale).z:0,angle=-(placement.rotation||0)*Math.PI/180;
  return {x:placement.x-offset*Math.sin(angle),z:placement.z+offset*Math.cos(angle),width:dimensions.width,depth:dimensions.depth,rotation:placement.rotation||0,bottom:base+dimensions.bottom,top:base+dimensions.top};
}

function corners(box) {
  const angle = -(box.rotation || 0)*Math.PI/180, cos = Math.cos(angle), sin = Math.sin(angle);
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z]) => ({
    x:box.x+x*box.width/2*cos-z*box.depth/2*sin,
    z:box.z+x*box.width/2*sin+z*box.depth/2*cos,
  }));
}
function inside(point, polygon) {
  let contained = false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const a=polygon[i],b=polygon[j], cross=(b.x-a.x)*(point.z-a.z)-(b.z-a.z)*(point.x-a.x);
    if(Math.abs(cross)<EPS && point.x>=Math.min(a.x,b.x)-EPS && point.x<=Math.max(a.x,b.x)+EPS && point.z>=Math.min(a.z,b.z)-EPS && point.z<=Math.max(a.z,b.z)+EPS)return true;
    if((a.z>point.z)!==(b.z>point.z) && point.x<(b.x-a.x)*(point.z-a.z)/(b.z-a.z)+a.x)contained=!contained;
  }
  return contained;
}
function overlaps(a,b) {
  if(Math.min(a.top,b.top)-Math.max(a.bottom,b.bottom)<=EPS)return false;
  const ap=corners(a),bp=corners(b);
  for(const points of [ap,bp])for(let i=0;i<4;i++) {
    const p=points[i],q=points[(i+1)%4],axis={x:-(q.z-p.z),z:q.x-p.x};
    const aa=ap.map(v=>v.x*axis.x+v.z*axis.z),bb=bp.map(v=>v.x*axis.x+v.z*axis.z);
    if(Math.min(Math.max(...aa),Math.max(...bb))-Math.max(Math.min(...aa),Math.min(...bb))<=EPS)return false;
  }
  return true;
}
function roomContains(box, room) {
  const points=corners(box);
  // Check along each edge too: four corners alone can span a concave notch.
  // Segment intersection parameters split the edge at every room boundary;
  // midpoints then prove each open interval stays inside the room.
  for(let i=0;i<4;i++) {
    const a=points[i],b=points[(i+1)%4];
    if(!inside(a,room.points))return false;
    const dx=b.x-a.x,dz=b.z-a.z,cuts=[0,1];
    for(let j=0;j<room.points.length;j++) {
      const p=room.points[j],q=room.points[(j+1)%room.points.length],ex=q.x-p.x,ez=q.z-p.z,den=dx*ez-dz*ex;
      if(Math.abs(den)<EPS)continue;
      const px=p.x-a.x,pz=p.z-a.z,t=(px*ez-pz*ex)/den,u=(px*dz-pz*dx)/den;
      if(t>0&&t<1&&u>=0&&u<=1)cuts.push(t);
    }
    cuts.sort((x,y)=>x-y);
    for(let j=1;j<cuts.length;j++) {
      const t=(cuts[j-1]+cuts[j])/2;
      if(!inside({x:a.x+t*dx,z:a.z+t*dz},room.points))return false;
    }
  }
  return true;
}
function furniture(room) {
  return (room.decor?.reconstruction?.items || []).flatMap((item,index)=>{
    const override=room.decor?.items?.find(row=>row.id==='observed_'+index);
    if(override?.hidden)return [];
    const scale=override?.scale || 1,axis=modelAxisScale(override?.axisScale);
    return [{x:override?.x ?? item.x,z:override?.z ?? item.z,width:item.width*scale*axis.x,depth:item.depth*scale*axis.z,
      rotation:-(override?.rotation ?? item.rotation),bottom:.12+(item.y || 0),top:.12+(item.y || 0)+item.height*scale*axis.y}];
  });
}
/**
 * Decide mesh versus a compact location marker. No coordinates, appearance or
 * device identity are modified; every entity remains in the scene and editor.
 * Unknown custom furniture dimensions cannot establish an exact collision.
 */
export function devicePresentations(layout,catalog={}, {strictDeviceCollisions=false}={}) {
  const result=new Map(),entities=new Map((catalog.devices||[]).map(entity=>[entity.entity_id,entity]));
  for(const room of layout.rooms) {
    const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z);
    const span=Math.min(Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs));
    const markerRadius=Math.max(.018,Math.min(.09,span*.035));
    const devices=layout.devices.filter(p=>p.roomId===room.id),obstacles=furniture(room);
    // Known device bodies remain recognizable at suggested locations. The
    // inference label and all collision/boundary safeguards still apply.
    const television=p=>domain(p,entities.get(p.entityId))==='media_player';
    const physicalKind=p=>Object.hasOwn(BODIES,domain(p,entities.get(p.entityId)))?domain(p,entities.get(p.entityId)):null;
    // A side-drawn curtain's full metre box is its soft operating envelope,
    // not a rigid solid. Nearby hardware can occupy that envelope without
    // removing either physical model. Keep this state-independent: opening,
    // closing or stale HA reports must not make installed objects disappear.
    // Door/window covers, roller frames and drying racks remain rigid here.
    const softCurtain=p=>['cover','sheer_curtain'].includes(domain(p,entities.get(p.entityId)))&&isCurtainEntity(entities.get(p.entityId)||{entity_id:p.entityId});
    const requestedModel=p=>Boolean(p.appearance&&(globalThis.HomeObjectAppearance?.deviceModel(p.appearance)??p.appearance.model)!=='auto');
    const physical=devices.filter(p=>p.inferredPosition!==true||physicalKind(p)||requestedModel(p)), bounds=new Map(physical.map(p=>[p.entityId,body(p,entities.get(p.entityId))]));
    for(const p of devices) {
      let reason=null;
      if(p.inferredPosition===true&&!physicalKind(p)&&!requestedModel(p))reason='inferred-location';
      else {
        const b=bounds.get(p.entityId);
        if(b.bottom<-.05||b.top>room.height+.05||!roomContains(b,room))reason='room-boundary';
        else if(obstacles.some(f=>overlaps(b,f)))reason='furniture-overlap';
        else if(physical.some(other=>other!==p&&(strictDeviceCollisions||!softCurtain(p)&&!softCurtain(other))&&overlaps(b,bounds.get(other.entityId))))reason='device-overlap';
      }
      if(!reason&&layout.devices.length>180)reason='render-budget';
      result.set(p.entityId,{markerOnly:Boolean(reason),markerRadius,reason,positionInferred:p.inferredPosition===true,...(physicalKind(p)?{physicalKind:television(p)?'television':physicalKind(p)}:{})});
    }
  }
  return result;
}

// Shared metre footprint checks for editing and initial placement.
export {roomContains as footprintInRoom, overlaps as footprintsOverlap};
