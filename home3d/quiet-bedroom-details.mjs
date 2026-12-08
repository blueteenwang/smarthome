// Generic furniture proportions from a style description, not a scanned product.
export const DRAWER_WARDROBE=Object.freeze({width:1.2,height:2.6,depth:.6,front:'+z'});
export const SPLIT_WALL_PANEL=Object.freeze({width:3,height:2.55,depth:.05,front:'+z',lowerHeight:.95});
function finish(T,name,color,adjustable){const material=new T.MeshStandardMaterial({color,roughness:.82,metalness:0});material.name=name;material.userData.furnitureFinish=adjustable;return material;}
function box(T,root,name,size,position,material){const mesh=new T.Mesh(new T.BoxGeometry(...size),material);mesh.name=name;mesh.position.set(...position);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;}
function batch(T,root,name,parts,material){const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),material,parts.length),matrix=new T.Matrix4(),rotation=new T.Quaternion();for(let i=0;i<parts.length;i++){matrix.compose(new T.Vector3(...parts[i].position),rotation,new T.Vector3(...parts[i].size));mesh.setMatrixAt(i,matrix);}mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();root.add(mesh);return mesh;}
export function createDrawerWardrobe(T){
  const root=new T.Group(),body=finish(T,'warm_ivory_wardrobe','#eae6dd',true),seam=finish(T,'fixed_light_gray_reveals','#b9b9b1',false);
  box(T,root,'full_height_handleless_cabinet',[1.2,2.6,.58],[0,1.3,-.01],body);
  const faces=[...[-.3,.3].map(x=>({size:[.59,1.932,.02],position:[x,1.625,.29]})),...[.177,.48].map(y=>({size:[1.18,.294,.02],position:[0,y,.29]}))];
  const fronts=batch(T,root,'two_doors_and_two_lower_drawers',faces,body);fronts.userData.doorInstances=[0,1];fronts.userData.drawerInstances=[2,3];
  batch(T,root,'recessed_gray_door_and_drawer_gaps',[{size:[.01,1.932,.012],position:[0,1.625,.288]},{size:[1.18,.009,.012],position:[0,.3285,.288]},{size:[1.18,.025,.012],position:[0,.643,.288]}],seam);
  root.userData.drawerWardrobe={...DRAWER_WARDROBE,procedural:true,handles:false,mirrors:false};return root;
}
export function createSplitWallPanel(T){
  const root=new T.Group(),body=finish(T,'warm_ivory_wall_panel','#e7e2d7',true),blue=finish(T,'fixed_muted_gray_blue_panel','#7e8d99',false),groove=finish(T,'fixed_recessed_panel_grooves','#b8b8ae',false);
  box(T,root,'full_wall_panel_backing',[3,2.55,.04],[0,1.275,-.005],body);
  box(T,root,'upper_cream_panel_base',[3,1.596,.006],[0,1.752,.018],body);
  box(T,root,'large_smooth_upper_panel',[2.25,1.596,.004],[-.375,1.752,.023],body);
  box(T,root,'right_groove_recess',[.75,1.596,.001],[1.125,1.752,.0215],groove);
  const slats=Array.from({length:25},(_,i)=>({size:[.024,1.596,.003],position:[.765+i*.03,1.752,.0235]}));batch(T,root,'right_vertical_fine_flutes',slats,body);
  box(T,root,'lower_gray_blue_panel',[3,.948,.01],[0,.474,.02],blue);
  box(T,root,'recessed_horizontal_panel_join',[3,.006,.004],[0,.951,.019],groove);
  root.userData.splitWallPanel={...SPLIT_WALL_PANEL,procedural:true};return root;
}

// A mixed run of narrow handleless doors; drawers belong only to the end bay.
export const MULTI_DOOR_WARDROBE=Object.freeze({width:2.1,height:2.6,depth:.6,front:'+z',doorCount:5,drawerEnd:'-x'});
export function createMultiDoorWardrobe(T){
  const root=new T.Group(),body=finish(T,'warm_ivory_multi_door_wardrobe','#eae6dd',true),seam=finish(T,'fixed_multi_door_reveals','#b9b9b1',false);
  box(T,root,'full_height_multi_door_carcass',[2.1,2.6,.58],[0,1.3,-.01],body);
  box(T,root,'recessed_multi_door_backing',[2.08,2.58,.01],[0,1.3,.285],seam);
  const faces=Array.from({length:5},(_,i)=>({size:[.408,i===0?1.932:2.56,.01],position:[-.84+i*.42,i===0?1.625:1.31,.295]}));
  for(const y of[.177,.48])faces.push({size:[.408,.294,.01],position:[-.84,y,.295]});
  const fronts=batch(T,root,'five_doors_with_two_end_bay_drawers',faces,body);
  fronts.userData.doorInstances=[0,1,2,3,4];fronts.userData.drawerInstances=[5,6];
  root.userData.multiDoorWardrobe={...MULTI_DOOR_WARDROBE,procedural:true,handles:false,mirrors:false};return root;
}

export const FLAT_DOOR_WARDROBE=Object.freeze({width:1.2,height:2.4,depth:.6,front:'+z',doorCount:2});
export function createFlatDoorWardrobe(T){
  const root=new T.Group(),body=finish(T,'flat_doors_adjustable_ivory','#eae6dd',true),seam=finish(T,'flat_doors_fixed_reveals','#52554f',false);
  box(T,root,'flat_doors_full_height_body',[1.2,2.4,.58],[0,1.2,-.01],body);
  box(T,root,'flat_doors_recessed_reveals',[1.18,2.38,.01],[0,1.2,.285],seam);
  batch(T,root,'flat_doors_handleless_fronts',[-.3,.3].map(x=>({size:[.597,2.348,.01],position:[x,1.214,.295]})),body);
  root.userData.flatDoorWardrobe={...FLAT_DOOR_WARDROBE,procedural:true,handles:false,drawers:false};return root;
}
// Three narrow fronts share the existing two-door cabinet envelope and placement contract.
export const THREE_DOOR_WARDROBE=Object.freeze({...FLAT_DOOR_WARDROBE,doorCount:3});
export function createThreeDoorWardrobe(T){
  const root=new T.Group(),body=finish(T,'three_doors_adjustable_ivory','#eae6dd',true),seam=finish(T,'three_doors_fixed_reveals','#52554f',false);
  box(T,root,'three_doors_full_height_body',[1.2,2.4,.58],[0,1.2,-.01],body);
  box(T,root,'three_doors_recessed_reveals',[1.18,2.38,.01],[0,1.2,.285],seam);
  batch(T,root,'three_doors_handleless_fronts',[-.4,0,.4].map(x=>({size:[.397,2.348,.01],position:[x,1.214,.295]})),body);
  root.userData.flatDoorWardrobe={...THREE_DOOR_WARDROBE,procedural:true,handles:false,drawers:false};return root;
}
export const DOUBLE_HANGING_LIGHT_LAYOUT=Object.freeze([1.025,2.05].map((y,index)=>Object.freeze({key:'hanging_'+index,name:'挂衣区灯带 '+(index+1),x:0,y,z:.22,width:1.10,height:.009,depth:.016,rotation:0,tilt:0})));
export const DOUBLE_HANGING_WARDROBE=Object.freeze({width:1.2,height:2.4,depth:.6,front:'+z',doorCount:2,hangingLevels:2});
export function createDoubleHangingWardrobe(T){
  const root=new T.Group(),body=finish(T,'double_hanging_adjustable_casing','#eae6dd',true),dark=finish(T,'double_hanging_fixed_dark_structure','#292e30',false),metal=finish(T,'double_hanging_fixed_rails','#969c9c',false),inlay=finish(T,'double_hanging_unlit_inlays','#bfc5c4',false),cloth=finish(T,'double_hanging_fixed_clothing','#ffffff',false);
  metal.metalness=.55;metal.roughness=.38;
  const interior=finish(T,'double_hanging_fixed_inner_surfaces','#292e30',false);interior.userData.furnitureLightRole='interior';interior.userData.furnitureLightFill=.12;cloth.userData.furnitureLightRole='interior';cloth.userData.furnitureLightFill=.16;
  inlay.emissive.set('#000000');inlay.emissiveIntensity=0;inlay.userData.furnitureLightRole='strip';
  batch(T,root,'double_hanging_casing',[...[-.585,.585].map(x=>({size:[.03,2.4,.6],position:[x,1.2,0]})),...[.015,2.385].map(y=>({size:[1.14,.03,.6],position:[0,y,0]}))],body);
  batch(T,root,'double_hanging_storage_and_dividers',[{size:[1.14,2.34,.025],position:[0,1.2,-.2875]},{size:[.024,2.34,.55],position:[0,1.2,-.01]},...[1.055,2.08].map(y=>({size:[1.14,.028,.54],position:[0,y,-.015]}))],interior);
  batch(T,root,'double_hanging_unlit_linear_inlays',DOUBLE_HANGING_LIGHT_LAYOUT.map(slot=>({size:[slot.width,slot.height,slot.depth],position:[slot.x,slot.y,slot.z]})),inlay);
  const rails=new T.InstancedMesh(new T.CylinderGeometry(.008,.008,.53,10),metal,4),matrix=new T.Matrix4(),q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.PI/2);
  let index=0;for(const y of[.99,1.99])for(const x of[-.29,.29]){matrix.compose(new T.Vector3(x,y,.02),q,new T.Vector3(1,1,1));rails.setMatrixAt(index++,matrix);}rails.name='double_hanging_upper_and_lower_rods';rails.instanceMatrix.needsUpdate=true;rails.computeBoundingBox();rails.computeBoundingSphere();root.add(rails);
  const shirt=new T.Shape();shirt.moveTo(-.055,.20);shirt.lineTo(-.14,.14);shirt.lineTo(-.105,.045);shirt.lineTo(-.07,.065);shirt.lineTo(-.07,-.52);shirt.lineTo(.07,-.52);shirt.lineTo(.07,.065);shirt.lineTo(.105,.045);shirt.lineTo(.14,.14);shirt.lineTo(.055,.20);shirt.lineTo(.035,.12);shirt.lineTo(0,.075);shirt.lineTo(-.035,.12);shirt.lineTo(-.055,.20);
  const geometry=new T.ExtrudeGeometry(shirt,{depth:.046,bevelEnabled:false,steps:1,curveSegments:3});geometry.translate(0,0,-.023);
  const clothes=new T.InstancedMesh(geometry,cloth,16),hangers=[];index=0;
  for(const y of[.66,1.66])for(const x of[-.47,-.34,-.21,-.08,.08,.21,.34,.47]){
    const variation=index%4;matrix.compose(new T.Vector3(x,y,.035+(variation%3)*.025),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),(variation-1.5)*.11),new T.Vector3([.43,.52,.47,.40][variation],[.83,1,.91,.76][variation],[1,1.25,.85,1.1][variation]));clothes.setMatrixAt(index,matrix);clothes.setColorAt(index,new T.Color(y<1?'#d4d1c8':index%2?'#545d60':'#b7b8af'));index++;
    hangers.push({size:[.012,.125,.012],position:[x,y+.2675,.045]});
  }
  clothes.name='double_hanging_two_rows_of_generic_clothing';clothes.instanceMatrix.needsUpdate=true;clothes.instanceColor.needsUpdate=true;clothes.computeBoundingBox();clothes.computeBoundingSphere();root.add(clothes);batch(T,root,'double_hanging_simple_hangers',hangers,metal);
  const glass=createSmokeGreyGlass(T,'double_hanging_fixed_smoked_glass');
  const panes=batch(T,root,'double_hanging_smoked_glass_doors',[-.295,.295].map(x=>({size:[.572,2.32,.012],position:[x,1.2,.281]})),glass);panes.castShadow=false;
  const frames=[];for(const x of[-.295,.295]){for(const edge of[-.287,.287])frames.push({size:[.014,2.35,.025],position:[x+edge,1.2,.2875]});for(const y of[.0275,2.3725])frames.push({size:[.588,.015,.025],position:[x,y,.2875]});}
  // Center pulls share the frame batch and stay inside its existing envelope.
  frames.push(...[-.035,.035].map(x=>({size:[.009,.32,.012],position:[x,1.18,.294]})));
  const framed=batch(T,root,'double_hanging_fixed_dark_door_frames',frames,dark);framed.userData.handleInstances=[8,9];
  root.traverse(node=>{if(node.isMesh){node.castShadow=node!==panes;node.receiveShadow=true;}});root.userData.doubleHangingWardrobe={...DOUBLE_HANGING_WARDROBE,procedural:true,neutralClothes:true,unlitInlays:true};root.userData.furnitureLightKind='wardrobe';return root;
}

// Fixed neutral smoke-gray cabinet glass. Ordinary windows and shower panes use separate materials.
export const SMOKE_GREY_GLASS=Object.freeze({color:'#5c5c5c',opacity:.48,roughness:.22,metalness:.08});
export function createSmokeGreyGlass(T,name='fixed_smoke_gray_cabinet_glass'){
  const glass=new T.MeshPhysicalMaterial({...SMOKE_GREY_GLASS,transparent:true,depthWrite:false,envMapIntensity:.85});
  glass.name=name;glass.userData.furnitureFinish=false;glass.userData.cabinetGlass='smoke_gray';return glass;
}

// Reusable split wall finish; left/right are viewed facing the panel from +Z.
// Existing split_wallpanel retains its separate, unchanged geometry and palette.
export const PADDED_SPLIT_WALL_PANEL=Object.freeze({width:3,height:2.55,depth:.06,front:'+z',lowerHeight:.95,blueWidth:.6,padCount:4});
export function createPaddedSplitWallPanel(T){
  const root=new T.Group(),cream=finish(T,'padded_split_adjustable_cream','#e7e2d7',true),blue=finish(T,'padded_split_fixed_deep_blue','#173b4a',false),groove=finish(T,'padded_split_fixed_fine_grooves','#bec0b3',false),upholstery=finish(T,'padded_split_fixed_soft_ivory','#eee9de',false),join=finish(T,'padded_split_fixed_horizontal_join','#8d8b7c',false);upholstery.roughness=.96;
  box(T,root,'padded_split_full_backing',[3,2.55,.012],[0,1.275,-.024],cream);
  box(T,root,'padded_split_window_side_blue',[.6,2.55,.032],[-1.2,1.275,-.002],blue);
  box(T,root,'padded_split_upper_cream_base',[2.4,1.596,.032],[.3,1.752,-.002],cream);
  box(T,root,'padded_split_upper_groove_recess',[.85,1.596,.001],[-.475,1.752,.0145],groove);
  const pitch=.85/29;batch(T,root,'padded_split_fine_vertical_flutes',Array.from({length:29},(_,i)=>({size:[pitch-.004,1.596,.003],position:[-.9+pitch*(i+.5),1.752,.0165]})),cream);
  box(T,root,'padded_split_upper_smooth_field',[1.55,1.596,.004],[.725,1.752,.016],cream);
  // Shared low-poly cushion geometry has rounded edges and an unchanged box envelope.
  const w=.594,h=.94,d=.05,r=.012,geometry=new T.BoxGeometry(w,h,d,4,4,2),positions=geometry.attributes.position,normals=geometry.attributes.normal,point=new T.Vector3(),core=new T.Vector3(),normal=new T.Vector3();
  for(let i=0;i<positions.count;i++){point.fromBufferAttribute(positions,i);core.set(Math.max(-w/2+r,Math.min(w/2-r,point.x)),Math.max(-h/2+r,Math.min(h/2-r,point.y)),Math.max(-d/2+r,Math.min(d/2-r,point.z)));normal.subVectors(point,core).normalize();point.copy(core).addScaledVector(normal,r);positions.setXYZ(i,point.x,point.y,point.z);normals.setXYZ(i,normal.x,normal.y,normal.z);}
  geometry.computeBoundingBox();geometry.computeBoundingSphere();
  const pads=new T.InstancedMesh(geometry,upholstery,4),matrix=new T.Matrix4();for(let i=0;i<4;i++){matrix.makeTranslation(-.6+i*.6,.475,.005);pads.setMatrixAt(i,matrix);}pads.name='padded_split_four_lower_cushions';pads.castShadow=true;pads.receiveShadow=true;pads.computeBoundingBox();pads.computeBoundingSphere();root.add(pads);
  box(T,root,'padded_split_fine_horizontal_join',[3,.003,.004],[0,.951,.016],join);
  root.userData.paddedSplitWallPanel={...PADDED_SPLIT_WALL_PANEL,procedural:true,blueSide:'-x',groovedUpperWidth:.85,upperHeight:1.6};return root;
}
