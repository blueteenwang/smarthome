import {roundedBox} from './chaise-sofa.mjs';

export const STACKED_WASHER=Object.freeze({width:.65,depth:.68,height:1.82,front:'+z'});
export const STACKED_WASHER_OVERHEAD=Object.freeze({...STACKED_WASHER,height:2.55});
export const LAUNDRY_APPLIANCE=Object.freeze({width:.65,depth:.68,height:.9,front:'+z'});
export const LAUNDRY_OVERHEAD_CABINET=Object.freeze({width:.65,depth:.46,height:.63,front:'+z'});
export const LAUNDRY_CABINET=Object.freeze({width:1,depth:.6,height:2.6,front:'+z'});

function builder(THREE) {
  const root=new THREE.Group(),geometries=new Map();
  const material=(name,color,finish=false,metalness=0,roughness=.55)=>{
    const value=new THREE.MeshStandardMaterial({color,metalness,roughness});value.name=name;value.userData.furnitureFinish=finish;return value;
  };
  const mesh=(name,geometry,material,x=0,y=0,z=0)=>{
    const value=new THREE.Mesh(geometry,material);value.name=name;value.position.set(x,y,z);value.castShadow=true;value.receiveShadow=true;root.add(value);return value;
  };
  const box=(name,w,h,d,material,x=0,y=h/2,z=0,r=.004)=>{
    const key=[w,h,d,r].join('/');if(!geometries.has(key))geometries.set(key,r>=.009?roundedBox(THREE,w,h,d,r):new THREE.BoxGeometry(w,h,d));
    return mesh(name,geometries.get(key),material,x,y,z);
  };
  return {root,material,mesh,box};
}

// Two independently recognizable front-load units; the dryer is above the washer.
function createWasherUnits(THREE,{overhead=false,kind=null}={}) {
  const {root,material,mesh,box}=builder(THREE);
  const shell=material('laundry_appliance_shell','#6e808d',true,.32,.34),front=material('laundry_fixed_front','#536673',false,.12,.3),glass=material('laundry_fixed_door_glass','#202d33',false,.22,.12),rim=material('metal_door_rim','#9da5aa',false,.85,.22),display=material('laundry_fixed_display','#101b20'),mark=material('laundry_fixed_controls','#bdc5c6');
  glass.transparent=true;glass.opacity=.42;glass.depthWrite=false;glass.metalness=.08;glass.forceSinglePass=true;
  const drumMaterial=material('laundry_fixed_stainless_drum','#939b9e',false,.72,.31),seal=material('laundry_fixed_black_door_seal','#151a1d',false,0,.65);
  drumMaterial.side=THREE.DoubleSide;
  // Front-loader doors span 90% of a 65 cm body. Expand only front-plane
  // radii: axial glass/drum/rim depths keep the established .68 m envelope.
  const doorScale=.585/.452;
  const ring=new THREE.TorusGeometry(.208,.018,8,40),window=new THREE.CircleGeometry(.184,32),knob=new THREE.CylinderGeometry(.026,.026,.018,16),sealRing=new THREE.TorusGeometry(.188,.012,6,32),innerRing=new THREE.TorusGeometry(.173,.006,6,32),drumWall=new THREE.CylinderGeometry(.176,.151,.13,24,1,true),drumBack=new THREE.CircleGeometry(.151,24),perforations=[];
  for(const geometry of [ring,window,sealRing,innerRing,drumBack])geometry.scale(doorScale,doorScale,1);
  drumWall.scale(doorScale,1,doorScale);
  const fascia=(width,height,cy,depth)=>{const shape=new THREE.Shape();shape.moveTo(-width/2,-height/2);shape.lineTo(width/2,-height/2);shape.lineTo(width/2,height/2);shape.lineTo(-width/2,height/2);shape.closePath();const hole=new THREE.Path();hole.absarc(0,cy,.211*doorScale,0,Math.PI*2,true);shape.holes.push(hole);return new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:24,steps:1});};
  const shellGeometry=fascia(.65,.9,-.06,.62),frontGeometry=fascia(.626,.855,-.067,.014);
  for(const [index,unitKind] of (kind?[kind]:['washer','dryer']).entries()) {
    const base=index*.92;
    mesh(`${unitKind}_body`,shellGeometry,shell,0,base+.45,-.34);
    mesh(`${unitKind}_front`,frontGeometry,front,0,base+.457,.280);
    const door=mesh(`${unitKind}_circular_door`,window,glass,0,base+.39,.313);door.castShadow=false;door.receiveShadow=false;
    mesh(`${unitKind}_door_rim`,ring,rim,0,base+.39,.322);
    mesh(`${unitKind}_black_door_gasket`,sealRing,seal,0,base+.39,.302);
    mesh(`${unitKind}_inner_polished_lip`,innerRing,rim,0,base+.39,.283);
    mesh(`${unitKind}_recessed_metal_drum`,drumWall,drumMaterial,0,base+.39,.215).rotation.x=Math.PI/2;
    mesh(`${unitKind}_drum_back`,drumBack,drumMaterial,0,base+.39,.149);
    for(const [radius,count]of [[.075,12],[.123,20]])for(let i=0;i<count;i++){const angle=i/count*Math.PI*2;perforations.push(new THREE.Vector3(Math.cos(angle)*radius*doorScale,base+.39+Math.sin(angle)*radius*doorScale,.1505));}
    box(`${unitKind}_control_display`,.626,.094,.009,display,0,base+.817,.299);
    const dial=mesh(`${unitKind}_control_dial`,knob,mark,.254,base+.817,.304);dial.scale.set(.33,.55,.33);dial.rotation.x=Math.PI/2;
    for(const x of [.06,.105,.15])box(`${unitKind}_control_mark`,.019,.003,.002,mark,x,base+.818,.305,0);
    box(`${unitKind}_door_handle`,.023,.075*doorScale,.012,rim,.195*doorScale,base+.39,.325,.005);
    if(unitKind==='washer')box('washer_detergent_drawer',.135,.06,.01,display,-.12,base+.817,.301);
    else box('dryer_lower_air_grille',.4,.035,.008,display,0,base+.08,.299);
  }
  const holes=new THREE.InstancedMesh(new THREE.CircleGeometry(.0032,5),seal,perforations.length),holeMatrix=new THREE.Matrix4();perforations.forEach((position,i)=>{holeMatrix.makeTranslation(position.x,position.y,position.z);holes.setMatrixAt(i,holeMatrix);});holes.name='single_batch_drum_perforations';holes.castShadow=false;holes.receiveShadow=false;holes.computeBoundingBox();holes.computeBoundingSphere();root.add(holes);
  if(!kind)box('stacking_connector' ,.62,.02,.59,front,0,.91,-.025);
  if(overhead){
    const cabinet=material('laundry_fixed_upper_cabinet','#eeece5'),reveal=material('laundry_fixed_upper_reveal','#9e9e98');
    box('washer_upper_cabinet_case',.65,.63,.64,cabinet,0,2.235,-.02,.009);
    for(const x of [-.16,.16])box('washer_upper_handleless_door',.316,.602,.018,cabinet,x,2.235,.309,.004);
    box('washer_upper_door_reveal',.004,.602,.002,reveal,0,2.235,.315,0);
    box('washer_upper_recessed_pull',.61,.012,.016,reveal,0,1.928,.294,.001);
  }
  root.userData.laundryFurniture=kind?{...LAUNDRY_APPLIANCE,procedural:true,kind}:{...(overhead?STACKED_WASHER_OVERHEAD:STACKED_WASHER),procedural:true,kind:overhead?'stacked_washer_overhead':'stacked_washer',upper:'dryer',lower:'washer',overhead};return root;
}

// The tower is an independent furniture object. Its appliance slots stay empty;
// independently placed washer and dryer objects occupy the two lower positions.
export function createLaundryTowerCabinet(THREE) {
  const {root,material,box}=builder(THREE);
  const cabinet=material('wood_laundry_tower_cabinet','#eeece5',true),reveal=material('laundry_fixed_upper_reveal','#9e9e98');
  box('washer_upper_cabinet_case',.65,.71,.64,cabinet,0,2.195,-.02,.009);
  for(const x of [-.16,.16])box('washer_upper_handleless_door',.316,.682,.018,cabinet,x,2.195,.309,.004);
  box('washer_upper_door_reveal',.004,.682,.002,reveal,0,2.195,.315,0);
  box('washer_upper_recessed_pull',.61,.012,.016,reveal,0,1.848,.294,.001);
  root.userData.laundryFurniture={...STACKED_WASHER_OVERHEAD,procedural:true,kind:'laundry_tower_cabinet',applianceSlots:[{kind:'washer',base:0},{kind:'dryer',base:.92}],floorOrigin:true,upperBottom:1.84,upperHeight:.71};
  return root;
}

export function createStackedWasher(THREE,options={}) {
  return createWasherUnits(THREE,options);
}

// A standalone unit keeps the same recognizable front controls as the legacy stack.
export function createLaundryAppliance(THREE,{kind='washer'}={}) {
  if(!['washer','dryer'].includes(kind))throw new RangeError('Unknown laundry appliance kind');
  return createWasherUnits(THREE,{kind});
}

export function createLaundryOverheadCabinet(THREE) {
  const {root,material,box}=builder(THREE);
  const cabinet=material('wood_laundry_upper_cabinet','#eeece5',true),reveal=material('laundry_fixed_upper_reveal','#9e9e98');
  box('washer_upper_cabinet_case',.65,.63,.46,cabinet,0,.315,0,.009);
  for(const x of [-.16,.16])box('washer_upper_handleless_door',.316,.602,.018,cabinet,x,.315,.221,.004);
  box('washer_upper_door_reveal',.004,.602,.002,reveal,0,.315,.23,0);
  box('washer_upper_recessed_pull',.61,.012,.016,reveal,0,.008,.209,.001);
  root.userData.laundryFurniture={...LAUNDRY_OVERHEAD_CABINET,procedural:true,kind:'laundry_overhead_cabinet'};
  return root;
}

// Full-height cabinetry with a real open working niche and inset washbasin.
export function createLaundryCabinet(THREE,{sideCupboard=true,robotClearance=false,upperHeight=.8}={}) {
  if(typeof robotClearance!=='boolean')throw new TypeError('Robot clearance must be a boolean');
  if(!Number.isFinite(upperHeight)||upperHeight<.2||upperHeight>1.2)throw new RangeError('Upper cupboard height must be between .2 and 1.2 metres');
  const clearHeight=robotClearance?.16:0;
  const {root,material,mesh,box}=builder(THREE);
  const cabinet=material('wood_laundry_cabinet','#eeece5',true),counter=material('laundry_fixed_white_counter','#f6f5ef'),basin=material('laundry_fixed_white_basin','#fafaf6',false,0,.24),recess=material('laundry_fixed_reveals','#b4b1a8'),chrome=material('metal_laundry_faucet','#b8bec0',false,.85,.23),drain=material('metal_laundry_drain','#838b8d',false,.75,.3);
  for(const x of [-.489,.489])box('full_height_side_panel',.022,2.6,.6,cabinet,x,1.3,0);
  box('full_height_back_panel',.956,2.6,.022,cabinet,0,1.3,-.289);
  if(!robotClearance)box('recessed_lower_toe',.91,.06,.48,recess,0,.03,-.025);
  const caseBottom=robotClearance?clearHeight:.06,doorBottom=robotClearance?clearHeight:.073,caseTop=sideCupboard?.715:.69,doorTop=robotClearance?.738:.817;
  box('lower_cabinet_case',.956,robotClearance?caseTop-caseBottom:sideCupboard?.655:.63,.55,cabinet,0,robotClearance?(caseTop+caseBottom)/2:sideCupboard?.3875:.375,-.004);
  for(const x of [-.237,.237])box('lower_handleless_door',.469,robotClearance?doorTop-doorBottom:.744,.018,cabinet,x,robotClearance?(doorTop+doorBottom)/2:.445,.281);
  box('lower_door_reveal',.004,robotClearance?doorTop-doorBottom:.744,.002,recess,0,robotClearance?(doorTop+doorBottom)/2:.445,sideCupboard?.292:.2905,0);
  // Four counter sections leave a visible basin opening rather than a solid slab.
  for(const x of sideCupboard?[-.4075,.4075]:[-.47,.47])box('counter_side',sideCupboard?.185:.06,.045,.6,counter,x,.8675,0);
  box('counter_front',sideCupboard?.63:.88,robotClearance?.13:.045,.105,counter,0,robotClearance?.825:.8675,.2475);
  if(robotClearance){const grip=material('laundry_fixed_recessed_grip','#202624');box('lower_full_width_pull',.944,.02,.012,grip,0,.75,.275,0);}
  box('counter_rear',sideCupboard?.63:.88,.045,.125,counter,0,.8675,-.2375);
  box('basin_bottom',sideCupboard?.59:.84,.025,.33,basin,0,sideCupboard?.731:.708,-.005,.012);
  for(const x of sideCupboard?[-.305,.305]:[-.43,.43])box('basin_side_wall',.02,sideCupboard?.135:.158,.37,basin,x,sideCupboard?.8025:.791,-.005,.008);
  for(const z of [-.18,.17])box('basin_end_wall',sideCupboard?.59:.84,sideCupboard?.135:.158,.02,basin,0,sideCupboard?.8025:.791,z,.008);
  if(!sideCupboard){
  // A raised draining ledge is part of the basin, with shallow visible ribs.
  box('basin_draining_ledge',.32,.04,.265,basin,-.245,.739,-.005,.004);
  const ribs=new THREE.InstancedMesh(new THREE.BoxGeometry(.003,.0015,.24),counter,10),ribMatrix=new THREE.Matrix4();
  for(let i=0;i<10;i++){ribMatrix.makeTranslation(-.385+i*.03,.7597,-.005);ribs.setMatrixAt(i,ribMatrix);}ribs.name='single_batch_basin_draining_ribs';ribs.receiveShadow=true;ribs.computeBoundingBox();ribs.computeBoundingSphere();root.add(ribs);
  }
  const plug=mesh('basin_drain',new THREE.CylinderGeometry(.022,.022,.003,16),drain,0,sideCupboard?.745:.722,-.005);
  plug.receiveShadow=false;
  const curve=new THREE.CatmullRomCurve3([new THREE.Vector3(.23,.89,-.235),new THREE.Vector3(.23,1.13,-.235),new THREE.Vector3(.23,1.18,-.16),new THREE.Vector3(.23,1.16,-.075)]);
  mesh('curved_faucet',new THREE.TubeGeometry(curve,20,.011,8,false),chrome);
  box('faucet_lever',.055,.012,.016,chrome,.252,.962,-.235,.004);
  const upperBottom=2.6-upperHeight,upperCenter=2.6-upperHeight/2,upperDoorHeight=upperHeight===.8?.776:upperHeight-.024;
  box('upper_cupboard_case',.956,upperHeight,.58,cabinet,0,upperCenter,-.01);
  for(const x of [-.237,.237])box('upper_handleless_door',.469,upperDoorHeight,.018,cabinet,x,upperCenter,.289);
  box('upper_door_reveal',.004,upperDoorHeight,.002,recess,0,upperCenter,.296,0);
  box('upper_recessed_pull',.89,.012,.018,recess,0,upperHeight===.8?1.806:upperBottom+.006,.274,.001);
  if(!sideCupboard){
  const rack=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),chrome,12),rackMatrix=new THREE.Matrix4(),rackParts=[];
  for(const x of [.015,.155])for(const z of [-.27,-.21])rackParts.push({x,y:.958,z,w:.003,h:.135,d:.003});
  for(const y of [.916,.985,1.025])rackParts.push({x:.085,y,z:-.27,w:.14,h:.003,d:.003});
  for(let i=0;i<5;i++)rackParts.push({x:.025+i*.03,y:.916,z:-.24,w:.003,h:.003,d:.06});
  rackParts.forEach((p,i)=>{rackMatrix.compose(new THREE.Vector3(p.x,p.y,p.z),new THREE.Quaternion(),new THREE.Vector3(p.w,p.h,p.d));rack.setMatrixAt(i,rackMatrix);});rack.name='single_batch_counter_draining_rack';rack.castShadow=true;rack.receiveShadow=true;rack.computeBoundingBox();rack.computeBoundingSphere();root.add(rack);
  const supplyMaterial=material('laundry_fixed_supply_containers','#ffffff'),supplies=new THREE.InstancedMesh(new THREE.CylinderGeometry(.018,.021,.105,8),supplyMaterial,5),supplyMatrix=new THREE.Matrix4(),caps=new THREE.InstancedMesh(new THREE.BoxGeometry(.023,.012,.023),recess,5);
  const colors=['#e9dcc2','#ded6d0','#72a2bd','#d2d7c4','#d7b35a'];for(let i=0;i<5;i++){const x=-.275+i*.055,h=[.105,.12,.19,.095,.135][i];supplyMatrix.compose(new THREE.Vector3(x,.89+h/2,-.235),new THREE.Quaternion(),new THREE.Vector3(1,h/.105,1));supplies.setMatrixAt(i,supplyMatrix);supplies.setColorAt(i,new THREE.Color(colors[i]));supplyMatrix.makeTranslation(x,.89+h+.006,-.235);caps.setMatrixAt(i,supplyMatrix);}supplies.name='single_batch_washbasin_bottles';caps.name='single_batch_washbasin_bottle_caps';for(const part of [supplies,caps]){part.castShadow=true;part.receiveShadow=true;part.computeBoundingBox();part.computeBoundingSphere();root.add(part);}

  }else {
  const supplies=new THREE.InstancedMesh(new THREE.CylinderGeometry(.018,.021,.105,8),basin,3),supplyMatrix=new THREE.Matrix4();for(let i=0;i<3;i++){supplyMatrix.makeTranslation(-.25+i*.065,.942,-.235);supplies.setMatrixAt(i,supplyMatrix);}supplies.name='single_batch_washbasin_bottles';supplies.castShadow=true;supplies.receiveShadow=true;supplies.computeBoundingBox();supplies.computeBoundingSphere();root.add(supplies);
  }
  // Keep the measured envelope while reserving a full-height side cupboard.
  if(sideCupboard){
  for(const part of root.children){
    if(['full_height_side_panel','full_height_back_panel'].includes(part.name))continue;
    part.scale.x*=.75;part.position.x=part.position.x*.75-.115;
  }
  box('right_full_height_cupboard',.228,2.6,.56,cabinet,.374,1.3,-.01);
  box('right_full_height_door',.218,2.55,.018,cabinet,.374,1.3,.281);
  box('right_cupboard_reveal',.004,2.55,.002,recess,.26,1.3,.292,0);
  }
  root.userData.laundryFurniture={...LAUNDRY_CABINET,procedural:true,kind:robotClearance?'laundry_sink_robot_cabinet':sideCupboard?'laundry_cabinet':'laundry_sink_cabinet',sinkIncluded:true,niche:true,sideCupboard,...(!sideCupboard?{upperHeight,upperBottom}:{}),...(robotClearance?{robotClearance:true,clearanceHeight:clearHeight,clearBounds:{minX:sideCupboard?-.4735:-.478,maxX:sideCupboard?.2435:.478,minY:0,maxY:clearHeight,minZ:-.275,maxZ:.275}}:{})};return root;
}

// Independent full-height storage; front +Z and floor origin match other cabinets.
export function createTallStorageCabinet(THREE) {
  const {root,material,box}=builder(THREE);
  const cabinet=material('wood_tall_storage_cabinet','#eeece5',true),reveal=material('tall_storage_fixed_reveals','#96968f');
  // Keep the back at -.300 and door front at +.300, with real depth
  // separation so the case cannot cover the reveal or share the door plane.
  box('tall_storage_case',.45,2.6,.578,cabinet,0,1.3,-.011);
  box('tall_storage_recessed_face',.426,2.568,.006,reveal,0,1.3,.277,0);
  box('tall_storage_handleless_door',.418,2.55,.018,cabinet,0,1.305,.291);
  root.userData.laundryFurniture={width:.45,height:2.6,depth:.6,front:'+z',procedural:true,kind:'tall_storage_cabinet'};return root;
}
