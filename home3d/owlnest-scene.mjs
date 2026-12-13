import {isDecorativeLightFixture,isInDecorativeLightFixture} from './decorative-light-fixtures.mjs';
import {updateWallSectionCaps} from './shared-wall-render.mjs';
import {createBayWindowPlatform,BAY_WINDOW_BASE} from './bay-window.mjs';
import {instancedWoodBars} from './fluted-wood-finish.mjs';
import {createRoomConcealedWallFinish} from './concealed-wall-finish.mjs';
import {concealedOpeningHeights,doorFaceSources,doorOpeningHeight} from './opening-model.mjs';
// Rendering adapter only. The canonical layout and existing save/control paths remain owners.
import * as THREE from '../vendor/three/three.module.min.js';
import {buildPlan, pointInPolygon} from '../vendor/owlnest/index.mjs';
import {toOwlnestPlan} from './owlnest-adapter.mjs';
const loadFurniture = options => import('./owlnest-furniture.mjs').then(m=>m.loadOwlnestFurniture(options));
const BASE = .11;
// Keep the full-height plane above horizontal caps: a coplanar clip
// flickers from floating-point rounding as the camera moves.
const fullHeightClearance = view => !view.edit && !view.cutaway ? .02 : 0;

// Local x follows the wall; the base stays at floor level in both renderers.
// Floor glazing has a permanent lower barrier and separate upper window sashes.
export function slidingGlassOpening(width,height,{fixed=false,panels:requestedPanels,fixedLowerHeight=1.05}={}) {
  const panels=!fixed&&[2,4].includes(requestedPanels)?requestedPanels:width>=2.8?4:2;
  const group=new THREE.Group(),edge=.028;
  group.name=fixed?'fixed_glazing':'sliding_glass';
  group.userData[fixed?'fixedPanels':'slidingPanels']=panels;
  let owner=group;
  const frame=new THREE.MeshStandardMaterial({color:0x34373a,roughness:.43,metalness:.65});
  const glass=new THREE.MeshStandardMaterial({color:0x737a80,transparent:true,opacity:fixed?.2:.46,depthWrite:false,roughness:.16,metalness:.18});
  const box=(name,w,h,d,x,y,z,material)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
    mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=material===frame;mesh.receiveShadow=true;owner.add(mesh);
  };
  box('rail_top',width,.045,.09,0,height-.0225,0,frame);
  box('rail_bottom',width,.022,.09,0,.011,0,frame);
  box('jamb_left',edge,height,.075,-width/2+edge/2,height/2,0,frame);
  box('jamb_right',edge,height,.075,width/2-edge/2,height/2,0,frame);
  const inner=width-2*edge,panel=inner/panels,paneHeight=height-.08;
  if(fixed){
    // This is architectural geometry, never an inferred device opening state.
    const split=Math.max(height*.3,Math.min(Number.isFinite(fixedLowerHeight)?fixedLowerHeight:1.05,height*.65));
    group.userData.windowStructure={lower:'fixed',upper:'window-sashes',splitHeight:split};
    box('fixed_transom',inner,.055,.075,0,split,0,frame);
    for(let i=0;i<panels;i++){
      const x=-inner/2+panel*(i+.5);
      owner=new THREE.Group();owner.name='fixed_lower_panel_'+i;owner.userData.operable=false;group.add(owner);
      const lowerHeight=split-.055;
      box('fixed_lower_glass_'+i,panel-edge,lowerHeight,.012,x,lowerHeight/2+.022,0,glass);
      for(const sign of [-1,1])box('fixed_lower_stile_'+i+'_'+sign,edge,split-.022,.04,x+sign*(panel-edge)/2,(split+.022)/2,0,frame);
      owner=new THREE.Group();owner.name='upper_window_sash_'+i;owner.userData.operable=true;owner.userData.openingState='unreported';group.add(owner);
      const bottom=split+.0275,top=height-.045,upperHeight=top-bottom,y=(top+bottom)/2;
      box('upper_window_glass_'+i,panel-edge,upperHeight-edge,.012,x,y,.008,glass);
      for(const sign of [-1,1])box('upper_window_stile_'+i+'_'+sign,edge,upperHeight,.045,x+sign*(panel-edge)/2,y,.008,frame);
      for(const sign of [-1,1])box('upper_window_rail_'+i+'_'+sign,panel,edge,.045,x,y+sign*(upperHeight-edge)/2,.008,frame);
      box('upper_window_handle_'+i,.016,Math.min(.16,upperHeight*.3),.055,x-panel/2+.065,y,.043,frame);
    }
    return group;
  }
  for(let i=0;i<panels;i++){
    owner=new THREE.Group();owner.name=(fixed?'fixed_panel_':'sliding_leaf_')+i;group.add(owner);
    const x=-inner/2+panel*(i+.5),z=fixed?0:(i%2?1:-1)*.018;
    box('smoked_glass_'+i,panel-edge,paneHeight,.012,x,height/2,z,glass);
    for(const sign of [-1,1])box('panel_stile_'+i+'_'+sign,edge,paneHeight+.018,.035,x+sign*(panel-edge)/2,height/2,z,frame);
    for(const sign of [-1,1])box('panel_rail_'+i+'_'+sign,panel,edge,.035,x,height/2+sign*(paneHeight+edge)/2,z,frame);
    if(!fixed&&i===Math.floor(panels/2))box('pull_handle',.018,.22,.055,x-panel/2+.07,height*.46,z+.035,frame);
  }
  return group;
}

// Opaque wood flutes cover both wall faces; the narrow dark perimeter is a seam,
// with no projecting jamb, trim or handle.
export function concealedDoorOpening(width,height){
  const group=new THREE.Group();group.name='concealed_door';group.userData.doorFinish='concealed';
  const wood=new THREE.MeshStandardMaterial({color:0x554337,roughness:.73,metalness:.12});
  const shadow=new THREE.MeshStandardMaterial({color:0x211b17,roughness:.9});
  const box=(name,w,h,d,x,y,z,material)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
  };
  box('perimeter_seam',width,height,.104,0,height/2,0,shadow);
  const leafWidth=width-.008,leafHeight=height-.008;
  box('flush_leaf',leafWidth,leafHeight,.106,0,height/2,0,wood);
  const count=Math.max(3,Math.round(leafWidth/.043)),pitch=leafWidth/count;
  const positions=[];
  for(const side of [-1,1])for(let i=0;i<count;i++)positions.push([-leafWidth/2+pitch*(i+.5),height/2,side*.054]);
  group.add(instancedWoodBars(THREE,{name:'wood_flutes',width:pitch*.72,height:leafHeight,depth:.002,positions,material:wood}));
  return group;
}

// A static visual finish on the existing opening, never a lock device or state.
// Local X follows the wall; interiorSide explicitly selects its inhabited face.
export function bronzeEntryDoorOpening(width,height,{interiorSide=1}={}){
  const group=new THREE.Group();group.name='bronze_entry_door';group.userData.doorFinish='bronze_entry';group.userData.interiorSide=interiorSide<0?-1:1;
  const bronze=new THREE.MeshStandardMaterial({color:'#655440',roughness:.62,metalness:.24}),edge=new THREE.MeshStandardMaterial({color:'#4b3c2d',roughness:.58,metalness:.3}),line=new THREE.MeshStandardMaterial({color:'#514333',roughness:.7}),black=new THREE.MeshStandardMaterial({color:'#111517',roughness:.45,metalness:.18}),button=new THREE.MeshStandardMaterial({color:'#77756d',roughness:.4,metalness:.6});
  const box=(name,w,h,d,x,y,z,material)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);return mesh;};
  const rim=.028,leafWidth=Math.max(.1,width-.098),leafHeight=Math.max(.1,height-.059);
  box('bronze_entry_leaf',leafWidth,leafHeight,.05,0,.01+leafHeight/2,0,bronze);
  for(const side of[-1,1]){
    const z=side*.041;
    for(const x of[-width/2+rim/2,width/2-rim/2])box('bronze_outer_jamb',rim,height,.024,x,height/2,z,edge);
    box('bronze_outer_header',width,rim,.024,0,height-rim/2,z,edge);
    for(const x of[-width/2+.041,width/2-.041])box('bronze_inner_jamb',.009,height-.035,.009,x,(height-.035)/2,side*.032,bronze);
    box('bronze_inner_header',width-.073,.009,.009,0,height-.037,side*.032,bronze);
  }
  // A single inhabited face, with the lock toward the viewer's left.
  const side=group.userData.interiorSide,lockX=-side*leafWidth*.10,z=side*.027;
  box('bronze_leaf_vertical_reveal',.002,leafHeight-.04,.001,-side*leafWidth/6,.01+leafHeight/2,z,line);
  for(const y of[height*.23,height*.72])box('bronze_leaf_horizontal_reveal',leafWidth-.025,.0015,.001,0,y,z,line);
  box('black_entry_lock',.048,.31,.019,lockX,Math.min(1.05,height*.51),side*.036,black);
  box('entry_lock_static_button',.015,.015,.002,lockX,Math.min(1.05,height*.51)-.094,side*.047,button);
  return group;
}

// A configurable finish on a standard opening: frame and leaf share one wood.
export function woodDoorAxisReversed(a,b){return a.x>b.x+1e-8||Math.abs(a.x-b.x)<=1e-8&&(a.z??a.y)>(b.z??b.y);}
export function uniformWoodDoorOpening(width,height,{color,angle=0,reversed=false}={}){
  if(color!==undefined&&(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))||typeof angle!=='number'||!Number.isFinite(angle)||Math.abs(angle)>110)throw Error('Invalid wood door appearance');
  const root=new THREE.Group();root.name='uniform_wood_door';root.userData.doorFinish='wood_uniform';
  const wood=new THREE.MeshStandardMaterial({color:color??'#a38a64',roughness:.65,metalness:.08}),metal=new THREE.MeshStandardMaterial({color:'#9aa0a6',roughness:.3,metalness:.8});
  const box=(name,w,h,d,x,y,z,material)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);};
  const rim=.045,leafW=Math.max(.05,width-2*rim),leafH=Math.max(.05,height-rim-.01);
  box('uniform_wood_leaf',leafW,leafH,.045,0,.01+leafH/2,0,wood);
  for(const x of[-width/2+rim/2,width/2-rim/2])box('uniform_wood_jamb',rim,height,.13,x,height/2,0,wood);
  box('uniform_wood_header',width,rim,.13,0,height-rim/2,0,wood);
  for(const side of[-1,1])box('uniform_wood_metal_handle',.03,.12,.035,-leafW/2+.07,Math.min(1,height*.5),side*.04,metal);
  if(angle!==0){
    const hinge=new THREE.Group();hinge.name='uniform_wood_leaf_hinge';hinge.position.x=leafW/2;
    for(const child of [...root.children])if(child.name==='uniform_wood_leaf'||child.name==='uniform_wood_metal_handle'){root.remove(child);child.position.x-=leafW/2;hinge.add(child);}
    hinge.rotation.y=angle*Math.PI/180;root.add(hinge);
  }
  if(reversed){const basis=new THREE.Group();basis.name='uniform_wood_canonical_basis';basis.rotation.y=Math.PI;basis.add(...root.children);root.add(basis);}
  return root;
}

export function localFurnitureBounds(object) {
  object.updateWorldMatrix(true,true);
  const inverse = object.matrixWorld.clone().invert(), bounds = new THREE.Box3();
  object.traverse(node=>{
    if (!node.isMesh || !node.visible || !node.geometry || isInDecorativeLightFixture(node,object)) return;
    if(node.isInstancedMesh)node.computeBoundingBox();else node.geometry.computeBoundingBox();
    bounds.union((node.isInstancedMesh?node.boundingBox:node.geometry.boundingBox).clone().applyMatrix4(inverse.clone().multiply(node.matrixWorld)));
  });
  return bounds;
}

export function tintOwlnestFurniture(model,kind,color) {
  if (!/^#[a-f\d]{6}$/i.test(color || '')) return;
  const tint=new THREE.Color(color),copies=new Map();
  const convert=original=>{if(!original?.color)return original;if(!copies.has(original)){
    const material=original.clone(),brightness=(original.color.r+original.color.g+original.color.b)/3;
    const metal=/^metal/i.test(original.name||'');
    const finish=original.userData?.furnitureFinish ?? (/^(carpet|wood|cloth|fabric)/i.test(original.name||'') || brightness>.07);
    const tintable=finish && (!metal || kind==='fridge'&&original.name==='metalLight');
    material.userData={...material.userData,furnitureFinish:tintable};
    if(tintable)material.color.copy(tint);
    copies.set(original,material);
  }return copies.get(original)};
  model.traverse(node=>{if(node.isMesh)node.material=Array.isArray(node.material)?node.material.map(convert):convert(node.material)});
  // loadModel returns an owned clone, never the cached template.
  for(const material of copies.keys())material.dispose();
}

// Camera-facing walls lower continuously as the view rotates. The geometry and
// furniture stay mounted; only view-owned clipping planes change.
export function cutawayWallHeight(view,room,wall) {
  if(view.edit)return .18;
  if(!view.cutaway)return room.height;
  if(view.presentation)return .55;
  const G=globalThis.HomeLayout,a=G.localToWorld(room,room.points[wall]),b=G.localToWorld(room,room.points[(wall+1)%room.points.length]);
  const center=G.localToWorld(room,G.interior(room.points));
  const dx=(a.x+b.x)/2-center.x,dz=(a.z+b.z)/2-center.z;
  const cx=view.camera.position.x-view.controls.target.x,cz=view.camera.position.z-view.controls.target.z;
  const denominator=Math.hypot(dx,dz)*Math.hypot(cx,cz);
  const facing=denominator>1e-8?(dx*cx+dz*cz)/denominator:0;
  const progress=Math.max(0,Math.min(1,(.22-facing)/.44));
  const eased=progress*progress*(3-2*progress);
  return .32+(Math.min(1.75,room.height)-.32)*eased;
}

// Doors retain a readable lower assembly in cutaway views. Rear-facing doors
// recover their real height while camera-facing doors still leave the room open.
export function openingCutawayHeight(view,room,wall,openingHeight,wallHeight=cutawayWallHeight(view,room,wall)) {
  const full=Math.min(room.height,openingHeight);
  if(view.edit)return Math.min(full,.18);
  if(!view.cutaway)return full;
  const readable=Math.min(full,1.05);
  if(view.presentation||view.top)return readable;
  const maximum=Math.min(1.75,room.height),progress=Math.max(0,Math.min(1,(wallHeight-.32)/Math.max(.01,maximum-.32)));
  return readable+(full-readable)*progress;
}

export class OwlnestScene {
  constructor(view, disposeTree, {loadModel=loadFurniture,floorMaterialFactory=null}={}) {
    this.view=view; this.disposeTree=disposeTree; this.loadModel=loadModel;this.floorMaterialFactory=floorMaterialFactory;
    this.enabled=true; this.epoch=0; this.pending=[];
  }
  prepare(layout,{walls=true,openingShift}={}) {
    this.epoch++; this.pending=[]; this.modelCount=0; this.clips=[];this.baySectionCaps=[];
    this.status={engine:'compatible',reason:null};
    if (!this.enabled) return null;
    let built;
    try {
      const projection=toOwlnestPlan(layout);
      if (!projection.supported) {this.status.reason='layout-needs-review';return null;}
      built=buildPlan(projection.plan);
      const floors=built.children.filter(n=>n.name.startsWith('room_'));
      if (floors.length!==layout.rooms.length) throw Error('Incomplete room projection');
      built.position.y=BASE; built.updateMatrixWorld(true);
      const nodes=new Map(projection.plan.nodes.map(n=>[n.id,n]));
      const polygons=new Map(layout.rooms.map(room=>[room.id,room.points.map(p=>{
        const world=globalThis.HomeLayout.localToWorld(room,p);return {x:world.x,y:world.z};
      })]));
      const targets=[];
      const materials=new Map(),textures=new Map(),originalMaterials=new Set(),metricMaterials=new Set();
      for (const child of [...built.children]) {
        const floorId=child.name.startsWith('room_')?child.name.slice(5):null;
        const opening=child.name.startsWith('plan_opening_')?projection.plan.openings.find(o=>'plan_opening_'+o.id===child.name):null;
        if(!walls&&!floorId&&!opening&&Number.isInteger(child.userData.owlnestWall)){
          // These geometries belong to this build, but upstream texture caches
          // remain shared. Retained floors/openings clone their materials below.
          child.traverse(node=>{if(!node.isMesh)return;node.geometry?.dispose();for(const material of Array.isArray(node.material)?node.material:[node.material])if(material)originalMaterials.add(material);});
          built.remove(child);continue;
        }
        if(opening?.kind==='slider'||opening?.fixedGlazing||opening?.finish==='concealed'||opening?.finish==='bronze_entry'||opening?.finish==='wood_uniform') {
          // Keep the upstream wall transform while replacing its default operating leaves.
          child.traverse(node=>{
            if(!node.isMesh)return;
            node.geometry?.dispose();
            for(const material of Array.isArray(node.material)?node.material:[node.material])if(material)originalMaterials.add(material);
          });
          const replacement=opening.finish==='wood_uniform'?uniformWoodDoorOpening(opening.width,opening.height,{...opening.doorAppearance,reversed:!!opening.woodDoorReversed}):opening.finish==='bronze_entry'?bronzeEntryDoorOpening(opening.width,opening.height,{interiorSide:opening.interiorSide}):opening.finish==='concealed'?concealedDoorOpening(opening.width,opening.height):slidingGlassOpening(opening.width,opening.height,{fixed:!!opening.fixedGlazing,panels:opening.panels});
          child.clear();if(opening.bay){replacement.position.y=opening.sill;child.add(replacement);}else child.add(...replacement.children);Object.assign(child.userData,replacement.userData);
        }
        // Passage holes have no door, glass or decorative frame. Keep the shared
        // paint resources owned by the complete architecture until its disposal.
        if(opening?.kind==='passage'||opening?.renderHidden||opening?.finish==='concealed')child.visible=false;
        const wallIndex=opening?projection.plan.walls.findIndex(w=>w.id===opening.wall):child.userData.owlnestWall;
        const wall=projection.plan.walls[wallIndex];
        const sources=wall?projection.wallSources.get(wall.id):[];
        let source=sources?.[0], roomId=floorId;
        if (wall && sources?.length) {
          const a=nodes.get(wall.a), b=nodes.get(wall.b), side=child.userData.owlnestSide;
          if (side===1 || side===2) {
            const length=Math.hypot(b.x-a.x,b.y-a.y), sign=side===1?1:-1;
            const probe={x:(a.x+b.x)/2-sign*(b.y-a.y)/length*.15,y:(a.y+b.y)/2+sign*(b.x-a.x)/length*.15};
            source=sources.find(s=>pointInPolygon(probe,polygons.get(s.roomId))) || source;
          }
          roomId=source.roomId;
        }
        const room=layout.rooms.find(r=>r.id===roomId);
        if (!room) throw Error('Unmapped architectural surface');
        if(opening&&typeof openingShift==='function'){
          const references=projection.openingSources.get(opening.id)||[],reference=references.find(item=>item.roomId===roomId)||references[0],sourceRoom=layout.rooms.find(item=>item.id===reference?.roomId),canonical=sourceRoom?.openings?.[reference?.index];
          if(canonical){const shift=openingShift(sourceRoom.id,canonical.wall,canonical);if(Number.isFinite(shift?.x)&&Number.isFinite(shift?.z)){child.position.x+=shift.x;child.position.z+=shift.z;}}
        }
        const sharedSources=sources?.map(item=>({room:layout.rooms.find(r=>r.id===item.roomId),wall:item.wall}))||[];
        const operatingDoor=opening&&!opening.fixedGlazing&&['door','slider'].includes(opening.kind)&&opening.finish!=='concealed';
        const refs=opening?projection.openingSources.get(opening.id)||[]:[],ref=refs[0],refRoom=layout.rooms.find(r=>r.id===ref?.roomId),refOpening=refRoom?.openings?.[ref?.index],faceDoorSources=operatingDoor&&refOpening?doorFaceSources(layout,refRoom,refOpening):[];
        const maxHeight=wall?(operatingDoor?(faceDoorSources.length?Math.min(...faceDoorSources.map(s=>openingCutawayHeight(this.view,s.room,s.wall,s.openingHeight,this.wallHeight(s.room,s.wall)))):openingCutawayHeight(this.view,room,source.wall,opening.height,this.wallHeight(room,source.wall))):opening?.fixedGlazing?(this.view.edit?.18:room.height):this.view.cutaway?Math.min(...sharedSources.map(item=>this.wallHeight(item.room,item.wall))):this.wallHeight(room,source.wall)):null;
        child.traverse(node=>{
          if (!node.isMesh) return;
          node.userData={...node.userData,type:'room',id:room.id,...(source?{wall:source.wall}:{}),roomSurface:true,openEngine:true,...(opening&&node.material?.transparent===true&&node.material.opacity<.75?{openingGlass:true}:{})};
          let metricFloor=false;
          const clone=original=>{
            originalMaterials.add(original);
            const key=room.id+'::'+(wall?.id || 'floor')+'::'+original.uuid;
            if (!materials.has(key)) {
              let material;
              if(floorId&&this.floorMaterialFactory)try{
                const candidate=this.floorMaterialFactory(room);
                if(candidate?.isMaterial){
                  material=candidate;metricFloor=true;metricMaterials.add(candidate);
                  // Keep architectural visibility/AO semantics; the factory
                  // owns only surface color, maps and reflectance.
                  for(const field of ['vertexColors','side','transparent','opacity','alphaTest','depthTest','depthWrite','polygonOffset','polygonOffsetFactor','polygonOffsetUnits'])material[field]=original[field];
                }
              }catch{/* Keep architecture available when a procedural texture fails. */}
              material ||= original.clone();
              for (const [field,value] of Object.entries(original)) if (!metricFloor&&value?.isTexture) {
                const textureKey=room.id+'::'+value.uuid;
                if (!textures.has(textureKey)) textures.set(textureKey,value.clone());
                material[field]=textures.get(textureKey);
              }
              if (maxHeight!==null) {
                const plane=new THREE.Plane(new THREE.Vector3(0,-1,0),maxHeight+BASE+fullHeightClearance(this.view));
                material.clippingPlanes=[plane];
                material.clipShadows=true;
                this.clips.push({plane,room,wall:source.wall,wallId:wall.id,sharedSources,fixedGlazing:!!opening?.fixedGlazing,...(operatingDoor?{openingHeight:opening.height,...(faceDoorSources.length?{faceDoorSources}:{})}:{} )});
              }
              materials.set(key,material);
            }
            const material=materials.get(key);metricFloor ||= metricMaterials.has(material);return material;
          };
          node.material=Array.isArray(node.material)?node.material.map(clone):clone(node.material);
          if(metricFloor){
            // Upstream floor UVs have their own texture scale. Derive metres
            // from positions so rotated/translated rooms share the fallback's
            // room-local grain direction without changing their geometry.
            const geometry=node.geometry.clone(),positions=geometry.getAttribute('position'),uv=new Float32Array(positions.count*2),point=new THREE.Vector3();
            for(let i=0;i<positions.count;i++){
              point.fromBufferAttribute(positions,i).applyMatrix4(node.matrixWorld);
              const local=globalThis.HomeLayout.worldToLocal(room,{x:point.x,z:point.z});
              uv[i*2]=local.x;uv[i*2+1]=-local.z;
            }
            geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));node.geometry.dispose();node.geometry=geometry;
          }
        });
        targets.push({child,roomId});
      }
      // HomeScene owns fallback walls and platforms when walls:false.
      for(const room of walls?layout.rooms:[])for(const opening of room.openings||[]){if(!opening.bay)continue;
        const plane=new THREE.Plane(new THREE.Vector3(0,-1,0),this.wallHeight(room,opening.wall)+BASE+fullHeightClearance(this.view));
        const platform=createBayWindowPlatform(THREE,room,opening,{base:BAY_WINDOW_BASE,clippingPlane:plane});built.add(platform);if(platform.baySectionCap)this.baySectionCaps.push(platform.baySectionCap);targets.push({child:platform,roomId:room.id,roomLocal:true});this.clips.push({plane,room,wall:opening.wall,faceOwned:true});
      }
      const finishHeights=walls?concealedOpeningHeights(layout):new Map();
      for(const room of walls?layout.rooms:[])for(const wall of new Set((room.openings||[]).filter(o=>o.finish==='concealed'||o.faceFinish?.style==='concealed').map(o=>o.wall))){
        const plane=new THREE.Plane(new THREE.Vector3(0,-1,0),this.wallHeight(room,wall)+BASE+fullHeightClearance(this.view));
        const doorHeight=Math.max(...room.openings.filter(o=>o.wall===wall&&(o.finish==='concealed'||o.faceFinish?.style==='concealed')).map(o=>o.faceFinish?doorOpeningHeight(room,o):o.height??finishHeights.get(room.id+'::'+room.openings.indexOf(o))??room.height));
        const doorPlane=new THREE.Plane(new THREE.Vector3(0,-1,0),openingCutawayHeight(this.view,room,wall,doorHeight,this.wallHeight(room,wall))+BASE+fullHeightClearance(this.view));
        const finish=createRoomConcealedWallFinish(THREE,room,wall,{clippingPlane:plane,doorClippingPlane:doorPlane,base:BASE,openingHeights:finishHeights});
        if(!finish)continue;
        built.add(finish);targets.push({child:finish,roomId:room.id,roomLocal:true});
        this.clips.push({plane,room,wall,faceOwned:true});
        this.clips.push({plane:doorPlane,room,wall,faceOwned:true,openingHeight:doorHeight});
      }
      // Upstream templates own cached textures. Only the view's copies are disposed by HomeScene.
      for (const material of originalMaterials) material.dispose();
      this.status={engine:'owlnest',reason:null};
      this.view.renderer.localClippingEnabled=true;
      return {attach:roomNodes=>{
        this.view.world.updateMatrixWorld(true);
        for (const {child,roomId,roomLocal} of targets) {
          if(roomLocal)roomNodes.get(roomId).add(child);else roomNodes.get(roomId).attach(child);
        }
      }};
    } catch {
      if (built) this.disposeTree(built);
      this.status.reason='geometry-unavailable';return null;
    }
  }
  wallHeight(room,wall) { return cutawayWallHeight(this.view,room,wall); }
  updateCutaway(delta=1) {
    // A wall can own several finish/opening clips. Its camera-facing height
    // is identical within this update, but must be recomputed next update.
    const walls=new Map(),wallHeight=(room,wall)=>{let values=walls.get(room);if(!values){values=new Map();walls.set(room,values);}if(!values.has(wall))values.set(wall,this.wallHeight(room,wall));return values.get(wall);};
    const heights=new Map(),blend=this.view.reduced?1:1-Math.exp(-12*Math.max(0,delta));
    let changed=false;
    for(const {plane,room,wall,wallId,sharedSources,fixedGlazing,faceOwned,openingHeight,faceDoorSources} of this.clips||[]) {
      const key=(faceDoorSources?.length?'faceDoor:'+faceDoorSources.map(s=>s.room.id+'::'+s.wall).join('|')+'::':'')+(openingHeight!==undefined?'door:'+openingHeight+'::':fixedGlazing?'glazing::':faceOwned?'finish::':'')+(this.view.cutaway&&!faceOwned?wallId:room.id+'::'+wall);
      if(!heights.has(key))heights.set(key,(faceDoorSources?.length?Math.min(...faceDoorSources.map(s=>openingCutawayHeight(this.view,s.room,s.wall,s.openingHeight,wallHeight(s.room,s.wall)))):openingHeight!==undefined?openingCutawayHeight(this.view,room,wall,openingHeight,wallHeight(room,wall)):fixedGlazing?(this.view.edit?.18:room.height):this.view.cutaway&&!faceOwned?Math.min(...sharedSources.map(item=>wallHeight(item.room,item.wall))):wallHeight(room,wall))+BASE+fullHeightClearance(this.view));
      const target=heights.get(key),next=plane.constant+(target-plane.constant)*blend;
      if(Math.abs(next-plane.constant)>1e-6){plane.constant=next;changed=true;}
    }
    return updateWallSectionCaps(this.baySectionCaps)||changed;
  }
  furniture(room,group) {
    if (!this.enabled || this.view.details?.enabled) return;
    for (const object of group.children) {
      if(object.userData.bedroomBed||object.userData.utilityCabinet||object.userData.laundryFurniture||object.userData.displayCabinet)continue;
      const observed=/^observed_(\d+)$/.exec(object.userData.key || '');
      const record=observed?room.decor?.reconstruction?.items[Number(observed[1])]:null;
      // Bundled preset groups may contain several objects; never replace the whole group with one table.
      const savedKind=object.userData.model || record?.kind || (/_(sofa|bed)$/.exec(object.userData.key || '')?.[1]);
      const kind=savedKind==='table'?'dining':savedKind;
      if (!['sofa','chair','coffee','dining','bed','tv','fridge','tvstand'].includes(kind) || !object.visible || this.modelCount++>=64) continue;
      const bounds=localFurnitureBounds(object),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
      if (bounds.isEmpty() || [size.x,size.y,size.z].some(n=>!Number.isFinite(n)||n<.02||n>20)) continue;
      const epoch=this.epoch;
      this.pending.push(this.loadModel({kind,width:size.x,height:size.y,depth:size.z}).then(model=>{
        if (!model) return false;
        if (epoch!==this.epoch || !object.parent) {this.disposeTree(model);return false;}
        tintOwlnestFurniture(model,kind,object.userData.effectiveColor || object.userData.color || object.userData.defaultColor || record?.color);
        model.position.set(center.x,bounds.min.y,center.z);
        const old=object.children.filter(child=>!isDecorativeLightFixture(child));for(const child of old)object.remove(child);
        object.add(model);object.userData.openFurniture=kind;
        // Presets share some materials. Keep originals until their entire view is released.
        this.retired ||= []; this.retired.push(...old);
        this.view.setSelection?.(this.view.selected);return true;
      }).catch(()=>false));
    }
  }
  settled() {return Promise.all(this.pending);}
  clearRetired() {for(const child of this.retired||[])this.disposeTree(child);this.retired=[];}
  dispose() {this.epoch++;this.clips=[];this.clearRetired();}
}
