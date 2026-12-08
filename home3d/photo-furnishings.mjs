import {createSleepingMat,SLEEPING_MAT} from './sleeping-mat.mjs';
import {createPanelBaseDiningTable,PANEL_BASE_DINING_TABLE} from './panel-base-dining-table.mjs';
import {createHydroponicPlant,HYDROPONIC_PLANT} from './hydroponic-plant.mjs';
import {createDisplayTrackSocket,DISPLAY_TRACK_SOCKET} from './display-track-socket.mjs';
import {createRecessedEntryCabinet} from './recessed-entry-cabinet.mjs';
import {createSideOpenBookcase} from './side-open-bookcase.mjs';
import {createCeilingReturnGrille} from './ceiling-return-grille.mjs';
import {createLayeredHeadboardWall,LAYERED_HEADBOARD_WALL} from './layered-headboard-wall.mjs';
import {createCrossLegDesk,CROSS_LEG_DESK} from './cross-leg-desk.mjs';
import {createComputerFurniture,COMPUTER_FURNITURE} from './computer-furniture.mjs';
import {STUDY_WALL_SHELF_LAYOUT} from './furniture-light-presets.mjs';
import {createCeilingBulkhead} from './architectural-details.mjs';
import {roundedBox} from './chaise-sofa.mjs';
import {createTankToilet,createFramedShower} from './bathroom-furnishings.mjs';
import {createBathroomVanity,createMirrorCabinet} from './bathroom-vanity.mjs';
import {createBedroomBed} from './bedroom-furnishings.mjs';
import {createDrawerWardrobe,createMultiDoorWardrobe,createFlatDoorWardrobe,createThreeDoorWardrobe,createDoubleHangingWardrobe,createSplitWallPanel,createPaddedSplitWallPanel,createSmokeGreyGlass} from './quiet-bedroom-details.mjs';

// Reusable metre-sized modules. Photographs inform style, never household data or control semantics.
export const PHOTO_FURNITURE = Object.freeze({
 bamboo_sleeping_mat:[SLEEPING_MAT.width,SLEEPING_MAT.height,SLEEPING_MAT.depth],
 marble_panel_base_table:[PANEL_BASE_DINING_TABLE.width,PANEL_BASE_DINING_TABLE.height,PANEL_BASE_DINING_TABLE.depth],wood_panel_base_table:[PANEL_BASE_DINING_TABLE.width,PANEL_BASE_DINING_TABLE.height,PANEL_BASE_DINING_TABLE.depth],
 hydroponic_vase_plant:[HYDROPONIC_PLANT.width,HYDROPONIC_PLANT.height,HYDROPONIC_PLANT.depth],
 display_track_socket:[DISPLAY_TRACK_SOCKET.width,DISPLAY_TRACK_SOCKET.height,DISPLAY_TRACK_SOCKET.depth],
 ...COMPUTER_FURNITURE,cross_leg_desk:CROSS_LEG_DESK,
 ceiling_bulkhead:[1.5,.3,.4],ceiling_return_grille:[.9,.025,.35],padded_split_wallpanel:[3,2.55,.06],
 study_wall_bookcase:[2.3,2.4,.34],window_console_desk:[1.9,.78,.60],study_frame_chair:[.43,.9,.46],
 recessed_console_shoe_cabinet:[1.8,2.5,.38],
 built_in_bathtub:[1.65,.6,.75],
 stone_top_vanity:[.9,.7,.52],triple_mirror_cabinet:[.85,.85,.13],
 tank_toilet:[.4,.8,.72],open_tank_toilet:[.4,1.03,.72],smart_toilet:[.4,.8,.72],smart_open_toilet:[.4,1.06,.72],framed_shower:[.85,2.05,.95],wallhung_vanity:[.9,.7,.52],mirror_cabinet:[.85,.85,.13],
 ottoman:[.62,.42,.46],console:[1.2,.82,.32],air_purifier:[.32,.62,.32],coffee_machine:[.28,.36,.36],
 rounded_end_wardrobe:[.62,2.4,.55],sink_base_cabinet:[1.4,1.25,.6],
 smoked_hanging_wardrobe:[1.2,2.4,.6],four_door_fridge:[.92,1.9,.72],
 tufted_bamboo_bed:[1.7,.95,2.01],flat_door_wardrobe:[1.2,2.4,.6],flat_three_door_wardrobe:[1.2,2.4,.6],smoked_double_hanging_wardrobe:[1.2,2.4,.6],multi_door_wardrobe:[2.1,2.6,.6],flat_drawer_wardrobe:[1.2,2.6,.6],split_wallpanel:[3,2.55,.05],
 upholstered_footboard_bed:[1.7,.9,2.01],panel_headboard_bed:[1.7,.9,2.01],drawer_nightstand:[.5,.5,.45],
 children_desk:[1.2,.95,.6],children_chair:[.48,.85,.5],
 side_open_bookcase:[.6,2.4,.34],fitted_bookcase:[1.6,2.4,.34],fitted_desk:[1.4,.78,.65],left_return_desk:[1.8,.78,1.4],right_return_desk:[1.8,.78,1.4],
 layered_headboard_wall:LAYERED_HEADBOARD_WALL,
 kitchen_base:[1.8,.9,.62],kitchen_upper:[1.8,.9,.38],wallpanel:[2,2.4,.07],slatted_wallpanel:[2,2.4,.07],panelled_wallpanel:[2,2.4,.07],
});
export function createPhotoFurniture(T,model,{stoneMaterial,stone=false}={}) {
 if(!Object.hasOwn(PHOTO_FURNITURE,model))return null;
 const root=new T.Group(),geometries=new Map();root.name=model;
 const material=(name,color,finish=false,roughness=.6,metalness=0)=>{const m=new T.MeshStandardMaterial({color,roughness,metalness});m.name=name;m.userData.furnitureFinish=finish;return m;};
 const body=material('photo_adjustable_body','#ded8cf',true),dark=material('photo_fixed_recess','#333437'),white=material('photo_fixed_ivory','#ede9df'),metal=material('photo_fixed_brushed_metal','#a7abad',false,.32,.72);
 const stoneFinish=stoneMaterial||material('photo_fixed_stone','#e5e2da',false,.38);stoneFinish.userData.furnitureFinish=stone;
 const box=(name,w,h,d,mat,x=0,y=h/2,z=0,round=0)=>{const key=[w,h,d,round].join('|');if(!geometries.has(key))geometries.set(key,round?roundedBox(T,w,h,d,round):new T.BoxGeometry(w,h,d));const mesh=new T.Mesh(geometries.get(key),mat);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
 const seam=(name,w,h,x,y,z)=>box(name,w,h,.004,dark,x,y,z);
 if(model==='bamboo_sleeping_mat'){root.add(createSleepingMat(T));
 }else if(['marble_panel_base_table','wood_panel_base_table'].includes(model)){root.add(createPanelBaseDiningTable(T,{stone:model==='marble_panel_base_table',...(stoneMaterial?{stoneMaterial}:{})}));
 }else if(model==='hydroponic_vase_plant'){root.add(createHydroponicPlant(T));
 }else if(model==='display_track_socket'){root.add(createDisplayTrackSocket(T));
 }else if(model==='cross_leg_desk'){root.add(createCrossLegDesk(T));
 }else if(Object.hasOwn(COMPUTER_FURNITURE,model)){root.add(createComputerFurniture(T,{style:{laptop_computer:'laptop',computer_monitor:'monitor',computer_workstation:'workstation'}[model]}));
 }else if(model==='ceiling_return_grille'){root.add(createCeilingReturnGrille(T));root.userData.overheadStructure=true;root.userData.overheadHeight=.025;
 }else if(model==='padded_split_wallpanel'){root.add(createPaddedSplitWallPanel(T));
 }else if(model==='ceiling_bulkhead'){root.add(createCeilingBulkhead(T));root.userData.overheadStructure=true;
 }else if(['tank_toilet','open_tank_toilet','smart_toilet','smart_open_toilet','framed_shower','wallhung_vanity','mirror_cabinet','stone_top_vanity','triple_mirror_cabinet'].includes(model)){
  const factories={stone_top_vanity:T=>createBathroomVanity(T,{stoneTop:true}),triple_mirror_cabinet:T=>createMirrorCabinet(T,{panels:3}),tank_toilet:createTankToilet,open_tank_toilet:T=>createTankToilet(T,{style:'open'}),smart_toilet:T=>createTankToilet(T,{style:'smart'}),smart_open_toilet:T=>createTankToilet(T,{style:'smart_open'}),framed_shower:createFramedShower,wallhung_vanity:createBathroomVanity,mirror_cabinet:createMirrorCabinet};root.add(factories[model](T));
 }else if(model==='recessed_console_shoe_cabinet'){
  body.color.set('#efede5');body.roughness=.5;
  const cabinet=createRecessedEntryCabinet(T,{bodyMaterial:body});root.add(cabinet);root.userData.entryCabinet={...cabinet.userData.entryCabinet};
 }else if(model==='layered_headboard_wall'){
  const finish=createLayeredHeadboardWall(T);for(const child of [...finish.children])root.add(child);root.userData.layeredHeadboardWall=finish.userData.layeredHeadboardWall;
 }else if(model==='built_in_bathtub'){
  // The permanent fitted shell follows the close-up: broad front deck (+Z),
  // rounded white well, headrest at -X and bridge tap at +X on that front deck.
  body.color.set('#a59989');body.roughness=.45;white.color.set('#f2f1eb');white.roughness=.22;
  const size=128,data=new Uint8Array(size*size*4),hash=(x,y)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};
  const noise=(x,y)=>{const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy);return (hash(ix,iy)*(1-u)+hash(ix+1,iy)*u)*(1-v)+(hash(ix,iy+1)*(1-u)+hash(ix+1,iy+1)*u)*v;};
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const u=x/size,v=y/size,wx=u+noise(u*3,v*3)*.55,wy=v+noise(u*3+17,v*3+9)*.5,cloud=noise(wx*5,wy*5),field=noise(wx*8,wy*8)+noise(wx*17,wy*17)*.2,vein=Math.pow(Math.max(0,1-Math.abs(field-.57)*30),3),shade=Math.round(206+cloud*26+vein*23),i=(y*size+x)*4;data[i]=shade;data[i+1]=shade;data[i+2]=shade;data[i+3]=255;}
  const map=new T.DataTexture(data,size,size,T.RGBAFormat);map.name='local_warm_tub_stone';map.colorSpace=T.SRGBColorSpace;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.generateMipmaps=true;map.anisotropy=2;map.needsUpdate=true;body.map=map;
  for(const x of[-.7975,.7975])box('stone_tub_end_apron',.055,.47,.75,body,x,.235);
  for(const z of[-.3475,.3475])box('stone_tub_long_apron',1.54,.47,.055,body,0,.235,z);
  const capsule=(w,d,y=0)=>Array.from({length:40},(_,i)=>{const a=i/40*Math.PI*2,c=Math.cos(a);return {x:c*d/2+(c<0?-1:1)*(w-d)/2,y,z:Math.sin(a)*d/2-.055};});
  const path=(Shape,points)=>{const shape=new Shape();points.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();return shape;};
  const deck=path(T.Shape,[{x:-.825,z:-.375},{x:.825,z:-.375},{x:.825,z:.375},{x:-.825,z:.375}]);deck.holes.push(path(T.Path,capsule(1.42,.49)));
  const deckGeometry=new T.ExtrudeGeometry(deck,{depth:.03,bevelEnabled:false,steps:1});deckGeometry.rotateX(-Math.PI/2);const stoneDeck=new T.Mesh(deckGeometry,body);stoneDeck.name='stone_tub_long_deck';stoneDeck.position.y=.47;stoneDeck.castShadow=true;stoneDeck.receiveShadow=true;root.add(stoneDeck);
  const rings=[[1.43,.50,.501],[1.36,.43,.501],[1.30,.40,.45],[1.17,.32,.22],[1.04,.25,.15]],vertices=[],indices=[];
  for(const[w,d,y]of rings)for(const p of capsule(w,d,y))vertices.push(p.x,p.y,p.z);
  for(let r=0;r<rings.length-1;r++)for(let i=0;i<40;i++){const a=r*40+i,b=r*40+(i+1)%40,c=a+40,d=b+40;indices.push(a,c,b,b,c,d);}
  const wellGeometry=new T.BufferGeometry();wellGeometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));wellGeometry.setIndex(indices);wellGeometry.computeVertexNormals();const well=new T.Mesh(wellGeometry,white);well.name='white_tub_rounded_inner_shell';well.castShadow=true;well.receiveShadow=true;root.add(well);
  const floorGeometry=new T.ShapeGeometry(path(T.Shape,capsule(1.04,.25)));floorGeometry.rotateX(-Math.PI/2);const floor=new T.Mesh(floorGeometry,white);floor.name='recessed_white_tub_floor';floor.position.y=.15;floor.receiveShadow=true;root.add(floor);
  const cylinder=(name,radius,height,x,y,z)=>{const mesh=new T.Mesh(new T.CylinderGeometry(radius,radius,height,12),metal);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  cylinder('tub_drain',.022,.003,.40,.152,-.055);
  const headrest=material('photo_fixed_black_headrest','#171a1a',false,.9),pad=new T.Shape();pad.absarc(-.465,.055,.255,Math.PI*.68,Math.PI*1.32,false);pad.absarc(-.465,.055,.14,Math.PI*1.32,Math.PI*.68,true);pad.closePath();
  const pillowGeometry=new T.ExtrudeGeometry(pad,{depth:.025,steps:1,bevelEnabled:true,bevelSize:.006,bevelThickness:.005,bevelSegments:1,curveSegments:8});pillowGeometry.rotateX(-Math.PI/2);const pillow=new T.Mesh(pillowGeometry,headrest);pillow.name='black_tub_headrest';pillow.position.y=.495;pillow.castShadow=true;pillow.receiveShadow=true;root.add(pillow);
  for(const x of[.38,.64])cylinder('chrome_tub_bridge_stem',.012,.09,x,.545,.278);
  box('chrome_tub_bridge',.28,.02,.025,metal,.51,.59,.278);
  box('chrome_tub_spout',.025,.025,.16,metal,.51,.575,.21);
  for(const x of[.72,.30])cylinder('chrome_tub_mixer',.018,.035,x,.5175,.28);
  // Identity groups keep original model matrices at axis=1. Their anchors follow
  // the resized ceramic shell while the small fittings retain natural proportions.
  const fixed=(name,children,anchor)=>{const group=new T.Group();group.name=name;group.userData.furnitureFixedPart={anchor};for(const child of children)group.add(child);root.add(group);};
  fixed('tub_fixed_chrome_assembly',root.children.filter(n=>n.name.startsWith('chrome_tub_')),{x:.51,y:.6,z:.278});
  fixed('tub_fixed_drain',root.children.filter(n=>n.name==='tub_drain'),{x:.40,y:.152,z:-.055});
  fixed('tub_fixed_headrest',[pillow],{x:-.465,y:.495,z:-.055});
  const joint=material('photo_fixed_tub_panel_joint','#625b53',false,.8);joint.polygonOffset=true;joint.polygonOffsetFactor=-1;joint.polygonOffsetUnits=-1;for(const x of[-.275,.275])box('front_apron_access_joint',.002,.42,.001,joint,x,.245,.3745);
 }else if(model==='ottoman'){
  body.roughness=.9;box('soft_padded_seat',.62,.19,.46,body,0,.325,0,.065);
  box('upholstered_base',.57,.2,.41,body,0,.15,0,.035);
  for(const x of[-.23,.23])for(const z of[-.15,.15])box('recessed_foot',.045,.06,.045,dark,x,.03,z);
 }else if(model==='console'){
  body.roughness=.38;box('floating_console_top',1.2,.035,.32,body,0,.8025,0,.012);
  box('slim_drawer_case',1.15,.18,.29,body,0,.69,0,.012);
  seam('drawer_center_reveal',.003,.16,0,.69,.148);
  for(const x of[-.52,.52])box('slender_console_support',.025,.6,.25,metal,x,.3,0,.004);
 }else if(model==='air_purifier'){
  body.roughness=.34;box('rounded_purifier_body',.32,.62,.32,body,0,.31,0,.035);
  box('upper_outlet',.235,.008,.235,dark,0,.615,0,.018);
  // One line batch for the intake slots, independent of control capabilities.
  const lines=[];for(let i=0;i<20;i++){const y=.12+i*.014,z=.1605;lines.push(-.117,y,z,.117,y,z,.117,y+.0012,z,-.117,y,z,.117,y+.0012,z,-.117,y+.0012,z);}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(lines,3));
  const intake=new T.Mesh(g,new T.MeshBasicMaterial({color:'#747a7c'}));intake.name='batched_intake_grille';root.add(intake);
  box('control_inset',.06,.004,.035,dark,0,.622,.09,.002);
 }else if(model==='coffee_machine'){
  body.roughness=.3;box('espresso_body',.28,.36,.30,body,0,.18,-.03,.018);
  box('dark_brew_recess',.205,.19,.012,dark,0,.15,.126,.004);
  box('brushed_front_panel',.235,.065,.012,metal,0,.298,.128,.004);
  box('brew_head',.085,.025,.065,metal,0,.245,.15,.005);
  box('drip_tray',.23,.025,.15,metal,0,.025,.105,.006);
  box('cup_platform',.18,.006,.095,dark,0,.041,.113,.002);
  box('portafilter_handle',.025,.018,.095,dark,0,.221,.169,.006);
 }else if(model==='rounded_end_wardrobe'){
  const profile=new T.Shape();profile.moveTo(-.31,.275);profile.lineTo(.31,.275);profile.lineTo(.31,0);profile.absellipse(0,0,.31,.275,0,-Math.PI,true);profile.lineTo(-.31,.275);profile.closePath();
  const curved=(name,height,mat,y)=>{const geometry=new T.ExtrudeGeometry(profile,{depth:height,steps:1,bevelEnabled:false,curveSegments:24});geometry.rotateX(-Math.PI/2);const mesh=new T.Mesh(geometry,mat);mesh.name=name;mesh.position.y=y;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  curved('curved_recessed_plinth',.035,dark,0);
  curved('true_curved_cream_cabinet',2.365,body,.035);
  // A narrow center reveal follows the curved front; it is not a square cabinet with rounded corners.
  box('curved_door_center_reveal',.003,2.30,.002,dark,0,1.20,.274);
 }else if(model==='sink_base_cabinet'){
  body.color.set('#e9e5da');body.roughness=.48;white.color.set('#f2f1eb');white.roughness=.24;
  const sinkSteel=material('fixed_dark_stainless_sink','#353c3e',false,.3,.68);
  box('sink_recessed_toe_kick',1.32,.06,.50,dark,0,.03,-.02);
  for(const x of[-.6875,.6875])box('sink_cabinet_side',.025,.80,.57,body,x,.46,-.015);
  box('sink_cabinet_back',1.35,.80,.025,body,0,.46,-.2825);
  box('sink_cabinet_bottom',1.35,.025,.55,body,0,.0725,-.01);
  for(const x of[-.341,.341])box('sink_handleless_door',.673,.786,.018,body,x,.46,.286);
  seam('sink_door_center_reveal',.005,.786,0,.46,.296);
  // Four separate countertop strips leave a real aperture down to the basin floor.
  for(const x of[-.4925,.4925])box('sink_countertop_side',.415,.04,.60,white,x,.88);
  box('sink_countertop_back',.57,.04,.065,white,0,.88,-.2675);
  box('sink_countertop_front',.57,.04,.135,white,0,.88,.2325);
  for(const x of[-.2775,.2775])box('black_sink_inner_side',.015,.18,.40,sinkSteel,x,.79,-.035);
  for(const z of[-.2275,.1575])box('black_sink_inner_end',.54,.18,.015,sinkSteel,0,.79,z);
  box('recessed_black_sink_floor',.54,.015,.37,sinkSteel,0,.7075,-.035);
  const drain=new T.Mesh(new T.CylinderGeometry(.027,.027,.003,16),metal);drain.name='single_basin_steel_drain';drain.position.set(0,.717,-.035);root.add(drain);
  const curve=new T.CubicBezierCurve3(new T.Vector3(0,.90,-.2675),new T.Vector3(0,1.36,-.2675),new T.Vector3(0,1.36,-.035),new T.Vector3(0,1.10,-.035));
  const tube=new T.TubeGeometry(curve,32,.012,8,false);tube.computeBoundingBox();const factor=.35/(tube.boundingBox.max.y-.9);tube.translate(0,-.9,0);tube.scale(1,factor,1);tube.translate(0,.9,0);
  const tap=new T.Mesh(tube,metal);tap.name='curved_gooseneck_faucet';tap.castShadow=true;tap.receiveShadow=true;root.add(tap);
  box('faucet_mixer_base',.04,.045,.04,metal,0,.9225,-.2675,.006);
  box('faucet_side_lever',.07,.012,.015,metal,.04,.95,-.2675,.004);
 }else if(model==='smoked_hanging_wardrobe'){
  box('wardrobe_dark_back',1.16,2.36,.025,dark,0,1.2,-.2875);
  for(const x of[-.585,.585])box('wardrobe_side_panel',.03,2.4,.6,body,x,1.2);
  for(const y of[.015,2.385])box('wardrobe_top_bottom_panel',1.14,.03,.6,body,0,y);
  box('wardrobe_center_divider',.024,2.34,.55,dark,0,1.2,-.01);
  for(const x of[-.29,.29]){
   box('wardrobe_top_storage_shelf',.55,.028,.54,body,x,2.08,-.015);
   const rod=new T.Mesh(new T.CylinderGeometry(.012,.012,.52,12),metal);rod.name='visible_hanging_rod';rod.rotation.z=Math.PI/2;rod.position.set(x,1.93,.02);rod.castShadow=true;root.add(rod);
  }
  // One extruded silhouette per garment keeps clothes recognizable without many little meshes.
  const shirt=new T.Shape();shirt.moveTo(-.055,.18);shirt.lineTo(-.14,.12);shirt.lineTo(-.105,.025);shirt.lineTo(-.07,.045);shirt.lineTo(-.07,-.22);shirt.lineTo(.07,-.22);shirt.lineTo(.07,.045);shirt.lineTo(.105,.025);shirt.lineTo(.14,.12);shirt.lineTo(.055,.18);shirt.quadraticCurveTo(0,.12,-.055,.18);
  const garmentGeometry=new T.ExtrudeGeometry(shirt,{depth:.018,bevelEnabled:false,steps:1,curveSegments:3});garmentGeometry.translate(0,0,-.009);
  for(const[i,x]of[-.40,-.19,.19,.40].entries()){
   const cloth=material('wardrobe_fixed_garment',i%2?'#c5bba9':'#5e6870',false,.95),garment=new T.Mesh(garmentGeometry,cloth);garment.name='simplified_hanging_clothing';garment.position.set(x,1.70,.055+(i%2)*.018);garment.castShadow=true;garment.receiveShadow=true;root.add(garment);
  }
  const glass=createSmokeGreyGlass(T,'fixed_smoked_door_glass');
  for(const x of[-.295,.295]){
   const pane=box('smoked_glass_door',.572,2.32,.012,glass,x,1.20,.281);pane.castShadow=false;
   for(const edge of[-.287,.287])box('fine_black_door_stile',.014,2.35,.025,dark,x+edge,1.20,.2875);
   for(const y of[.0275,2.3725])box('fine_black_door_rail',.588,.015,.025,dark,x,y,.2875);
  }
 }else if(model==='four_door_fridge'){
  body.color.set('#aeb5b8');body.roughness=.28;body.metalness=.72;
  box('silver_refrigerator_carcass',.92,1.9,.69,body,0,.95,-.015,.018);
  box('dark_front_reveal',.89,1.85,.012,dark,0,.956,.335);
  for(const x of[-.224,.224])box('upper_refrigerator_door',.438,1.10,.028,body,x,1.305,.346,.009);
  for(const[y,h]of[[.565,.346],[.195,.346]])box('lower_freezer_drawer',.886,h,.028,body,0,y,.346,.009);
  for(const y of[.752,.382])box('recessed_drawer_pull',.85,.018,.012,dark,0,y,.349);
  box('recessed_center_door_grip',.012,.90,.008,dark,0,1.305,.352);
  box('unlit_temperature_panel',.042,.22,.006,dark,-.052,1.48,.357);
 }else if(model==='flat_three_door_wardrobe'){root.add(createThreeDoorWardrobe(T));
 }else if(model==='flat_door_wardrobe'||model==='smoked_double_hanging_wardrobe'){
  const cabinet=model==='flat_door_wardrobe'?createFlatDoorWardrobe(T):createDoubleHangingWardrobe(T);root.add(cabinet);
  if(cabinet.userData.furnitureLightKind)root.userData.furnitureLightKind=cabinet.userData.furnitureLightKind;
 }else if(model==='multi_door_wardrobe'){
  root.add(createMultiDoorWardrobe(T));
 }else if(model==='flat_drawer_wardrobe'||model==='split_wallpanel'){
  root.add(model==='flat_drawer_wardrobe'?createDrawerWardrobe(T):createSplitWallPanel(T));
 }else if(model==='tufted_bamboo_bed'){
  // Generic two-cushion upholstered bed; no household-specific geometry or imagery.
  body.color.set('#c9c4bb');body.roughness=.94;dark.color.set('#292a2b');
  box('low_upholstered_frame',1.66,.23,1.94,body,0,.225,.035,.045);
  box('padded_headboard_back',1.7,.90,.12,body,0,.50,-.945,.045);
  const tuftGeometry=roundedBox(T,.80,.60,.14,.035),positions=tuftGeometry.attributes.position;
  // Depress both centre axes in the actual front surface, rather than overlaying
  // dark cross decals on a flat cushion. Reuse one geometry for both cushions.
  for(let i=0;i<positions.count;i++)if(positions.getZ(i)>.025){const x=positions.getX(i),y=positions.getY(i),edge=Math.min(1,Math.max(0,(.40-Math.abs(x))/.04),Math.max(0,(.30-Math.abs(y))/.04));positions.setZ(i,positions.getZ(i)-edge*(.016*Math.exp(-x*x/.0005)+.016*Math.exp(-y*y/.0005)));}
  positions.needsUpdate=true;tuftGeometry.computeVertexNormals();tuftGeometry.computeBoundingBox();tuftGeometry.computeBoundingSphere();
  for(const x of[-.413,.413]){const cushion=new T.Mesh(tuftGeometry,body);cushion.name='independent_cross_tufted_cushion';cushion.position.set(x,.60,-.855);cushion.castShadow=true;cushion.receiveShadow=true;root.add(cushion);}
  const footGeometry=new T.CylinderGeometry(.019,.017,.115,8);
  for(const x of[-.71,.71])for(const z of[-.77,.86]){const foot=new T.Mesh(footGeometry,dark);foot.name='slender_black_bed_leg';foot.position.set(x,.0575,z);foot.castShadow=true;root.add(foot);}
  const mattress=material('fixed_white_mattress','#f1efe8',false,.94);
  box('white_mattress',1.56,.10,1.84,mattress,0,.39,.045,.025);
  root.userData.bedroomBed={width:1.7,height:.95,depth:2.01,head:'-z',procedural:true,bedding:'plain_mattress',cushions:2};
 }else if(model.endsWith('_bed')){
  const bed=createBedroomBed(T);root.add(bed);
  const cloth=bed.children.find(n=>n.name==='padded_headboard').material;
  if(model==='upholstered_footboard_bed'){
   box('raised_soft_footboard',1.62,.47,.12,cloth,0,.295,.94,.045);
   const geometry=new T.BufferGeometry().setFromPoints([new T.Vector3(0,.10,1.001),new T.Vector3(0,.49,1.001)]),line=new T.Line(geometry,new T.LineBasicMaterial({color:'#847b72'}));line.material.userData.furnitureFinish=false;line.name='footboard_center_seam';root.add(line);
  }else {
   const oldCushions=bed.children.filter(n=>n.name==='independent_head_cushion');for(const n of oldCushions)bed.remove(n);for(const g of new Set(oldCushions.map(n=>n.geometry)))g.dispose();
   const head=bed.children.find(n=>n.name==='padded_headboard');head.material=body;
   for(const x of[-.56,0,.56])box('segmented_cream_headboard',.55,.66,.035,body,x,.52,-.876,.012);
  }
  root.userData.bedroomBed={...bed.userData.bedroomBed};
 }else if(model==='drawer_nightstand'){
  box('recessed_black_plinth',.46,.035,.39,dark,0,.0175,-.012);
  box('cabinet_body',.5,.455,.45,body,0,.2625,0,.008);
  for(const y of[.155,.365])box('handleless_drawer_front',.478,.194,.018,body,0,y,.216,.004);
  seam('horizontal_handle_reveal',.474,.013,0,.26,.224);
  box('inset_dark_glass_top',.454,.008,.405,dark,0,.496,-.002,.004);
 }else if(model==='study_wall_bookcase'){
  // Independent fitted wall: smoked upper doors, open shelves, white lower storage.
  body.color.set('#efeee7');body.roughness=.52;dark.color.set('#36393b');
  const interior=(mat,fill=.14)=>{mat.userData.furnitureLightRole='interior';mat.userData.furnitureLightFill=fill;mat.emissive.set('#000000');mat.emissiveIntensity=0;return mat;};
  const batch=(name,placements,mat,geometry=new T.BoxGeometry(1,1,1))=>{const mesh=new T.InstancedMesh(geometry,mat,placements.length),matrix=new T.Matrix4();placements.forEach(([w,h,d,x,y,z,lean=0],i)=>{matrix.compose(new T.Vector3(x,y,z),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),lean),new T.Vector3(w,h,d));mesh.setMatrixAt(i,matrix);});mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  const size=128,data=new Uint8Array(size*size*4),hash=(x,y)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};
  const noise=(x,y)=>{const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy);return (hash(ix,iy)*(1-u)+hash(ix+1,iy)*u)*(1-v)+(hash(ix,iy+1)*(1-u)+hash(ix+1,iy+1)*u)*v;};
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const u=x/size,v=y/size,coarse=noise(u*11,v*15),grit=noise(u*47,v*55),fleck=Math.max(0,(grit-.52)*4),wisps=Math.max(0,1-Math.abs(noise(u*22+noise(u*5,v*5)*.4,v*28)-.51)*30),shade=Math.round(Math.max(162,220+coarse*10-fleck*32-wisps*14)),i=(y*size+x)*4;
   data[i]=shade;data[i+1]=shade-3;data[i+2]=shade-9;data[i+3]=255;
  }
  const map=new T.DataTexture(data,size,size,T.RGBAFormat);map.name='local_study_stone_back';map.colorSpace=T.SRGBColorSpace;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.generateMipmaps=true;map.anisotropy=2;map.needsUpdate=true;
  const stone=interior(material('photo_fixed_study_stone','#ffffff',false,.58),.16);stone.map=map;
  box('study_white_lower_carcass',2.3,.66,.32,body,0,.37,-.01);
  box('study_continuous_graphite_worktop',2.3,.035,.34,dark,0,.7625,0);
  batch('study_white_lower_doors',Array.from({length:4},(_,i)=>[.568,.675,.018,-.861+i*.574,.3825,.161]),body);
  box('study_slim_white_column',.27,1.66,.33,body,1.015,1.57,-.005);
  box('study_white_column_door',.25,1.625,.014,body,1.015,1.565,.159);
  const frame=[[2.25,.04,.30,0,.02,-.015],[.72,1.62,.018,-.75,1.56,-.161]];
  for(const x of[-1.1325,-.37,.88])frame.push([.035,1.66,.34,x,1.57,0]);
  for(const y of STUDY_WALL_SHELF_LAYOUT.levels)for(const bay of STUDY_WALL_SHELF_LAYOUT.bays)frame.push([bay.width,STUDY_WALL_SHELF_LAYOUT.thickness,.32,bay.x,y,0]);
  for(const x of[-1.1125,-.75,-.3875])frame.push([.010,1.60,.008,x,1.56,.166]);
  for(const y of[.765,2.355])frame.push([.735,.010,.008,-.75,y,.166]);
  for(const x of[-.77,-.73])frame.push([.008,.23,.012,x,1.48,.164]);
  frame.push([.52,.058,.018,.53,1.065,-.128]);batch('study_graphite_frame_and_shelves',frame,dark);
  box('study_recessed_stone_back',1.215,1.62,.025,stone,.255,1.56,-.1575);
  const glass=createSmokeGreyGlass(T,'photo_fixed_smoked_study_glass');
  const panes=batch('study_smoked_upper_doors',[[-.93],[-.57]].map(([x])=>[.35,1.60,.004,x,1.56,.166]),glass);panes.castShadow=false;
  const bookColors=['#71929a','#d6cbb1','#71835b','#a56b59','#d2d8cd','#65768e'],bookPlacements=bookColors.map(()=>[]),pageMarks=[];
  const book=(x,base,w,h,color,lean=0,depth=.17)=>{
   const y=base+h/2,z=.045;bookPlacements[color%6].push([w,h,depth,x,y,z,lean]);
   // A pale page edge and occasional short spine band add scale without text.
   const offset=h/2-.012;pageMarks.push([w*.72,.006,.003,x-Math.sin(lean)*offset,y+Math.cos(lean)*offset,z+depth/2+.001,lean]);
   if(color%3===0){const offset=-h*.19;pageMarks.push([w*.70,.004,.003,x-Math.sin(lean)*offset,y+Math.cos(lean)*offset,z+depth/2+.001,lean]);}
  };
  const packed=(start,end,base,row,seed)=>{
   let x=start,index=0;while(x<end-.018){const w=.019+((index+seed)%5)*.0035,h=.22+((index*3+seed)%7)*.011,lean=index%13===8?.055:index%13===9?-.045:0;
    if(x+w>end)break;book(x+w/2,base,w,h,index+row*2+seed,lean);x+=w+.003;index++;
   }
  };
  for(let row=0;row<4;row++){
   const base=row===0?.783:STUDY_WALL_SHELF_LAYOUT.levels[row]+.025;
   packed(-1.09,-.765,base,row,1);if(row!==0)packed(-.725,-.405,base,row,3);
   // Keep the globe/display bay genuinely open and leave room for flat stacks.
   packed(-.315,row===2?.45:row===0?.43:.82,base,row,2);
   if(row===0)for(let i=0;i<5;i++){
    const y=base+.012+i*.027,x=.62+(i%2)*.012,w=.30-(i%3)*.018;
    bookPlacements[(i+1)%6].push([w,.024,.18,x,y,.045]);pageMarks.push([w*.93,.013,.003,x,y,.137]);
   }
  }
  bookColors.forEach((color,i)=>batch('study_unlabelled_book_spines_'+i,bookPlacements[i],interior(material('photo_fixed_book_'+i,color,false,.88),.14)));
  const pageEdges=batch('study_neutral_page_edges_and_spine_bands',pageMarks,interior(material('photo_fixed_study_page_edges','#dbd7c6',false,.92),.12),new T.PlaneGeometry(1,1));pageEdges.castShadow=false;
  // A neutral display clock remains an illustration, with no clock text or live time.
  const clockFace=interior(material('photo_fixed_study_clock_face','#ddd8c3',false,.75),.16),clockRim=material('photo_fixed_study_clock_rim','#8f8b79',false,.38,.32),clockInk=material('photo_fixed_study_clock_marks','#55554d',false,.65);
  const face=new T.Mesh(new T.CylinderGeometry(.142,.142,.012,32),clockFace);face.name='study_static_round_display_clock';face.rotation.x=Math.PI/2;face.position.set(-.565,.965,.085);root.add(face);
  const rim=new T.Mesh(new T.TorusGeometry(.143,.0045,5,32),clockRim);rim.name='study_clock_thin_rim';rim.position.copy(face.position);rim.position.z=.094;root.add(rim);
  const clockMarks=[];for(let i=0;i<12;i++){const a=i*Math.PI/6;clockMarks.push([.003,.012,.002,-.565+Math.sin(a)*.124,.965+Math.cos(a)*.124,.096,-a]);}
  clockMarks.push([.005,.079,.003,-.565,.998,.098,0],[.058,.005,.003,-.540,.965,.099,0]);batch('study_clock_static_ticks_and_hands',clockMarks,clockInk);
  const globeMaterial=interior(material('photo_fixed_globe_blue','#6e9399',false,.7),.14),sphere=new T.Mesh(new T.SphereGeometry(.085,16,10),globeMaterial);sphere.name='study_static_globe';sphere.position.set(.66,1.715,.035);sphere.castShadow=true;root.add(sphere);
  const ring=new T.Mesh(new T.TorusGeometry(.103,.004,5,24),metal);ring.name='study_globe_meridian';ring.rotation.z=-.25;ring.position.copy(sphere.position);root.add(ring);
  box('study_globe_support',.012,.075,.012,dark,.66,1.605,.035);box('study_globe_base',.09,.012,.07,dark,.66,1.58,.035);
  root.userData.studyWall={front:'+Z',glassSide:'-X',closedSide:'+X',baseStorageHeight:.74,surfaceHeight:.78,staticIllustrations:['display_clock','socket_strip'],illustration:true};
 }else if(model==='window_console_desk'){
  body.color.set('#efeee7');body.roughness=.5;const top=material('photo_fixed_study_worktop','#4e5050',false,.25);
  box('window_study_worktop',1.9,.035,.60,top,0,.7625,0);
  box('window_study_drawer_carcass',1.86,.12,.55,body,0,.675,-.01);
  for(let i=0;i<3;i++)box('window_study_white_drawer_front',.613,.112,.018,body,-.62+i*.62,.675,.281);
  for(const x of[-.93,.93])box('window_study_end_support',.04,.72,.54,body,x,.36,-.02);
  box('window_study_rear_rail',1.82,.065,.035,dark,0,.6825,-.2675);
  root.userData.studyDesk={front:'+Z',surfaceHeight:.78,kneeHeight:.615,kneeWidth:1.82,illustration:true};
 }else if(model==='study_frame_chair'){
  body.color.set('#eeeee7');body.roughness=.58;
  const frame=new T.InstancedMesh(new T.BoxGeometry(1,1,1),body,6),matrix=new T.Matrix4(),parts=[];
  for(const x of[-.18,.18]){parts.push([.035,.43,.035,x,.215,.18],[.035,.89,.035,x,.445,-.19],[.025,.06,.34,x,.40,-.005]);}
  parts.forEach(([w,h,d,x,y,z],i)=>{matrix.makeScale(w,h,d);matrix.setPosition(x,y,z);frame.setMatrixAt(i,matrix);});frame.name='study_white_open_chair_frame';frame.castShadow=true;frame.receiveShadow=true;root.add(frame);
  box('study_white_chair_seat',.43,.055,.46,body,0,.4475,0,.018);
  box('study_white_upper_back',.39,.20,.045,body,0,.80,-.2025,.025);
  root.userData.studyChair={front:'+Z',seatHeight:.475,openBackBottom:.475,openBackTop:.70,illustration:true};
 }else if(model==='side_open_bookcase'){root.add(createSideOpenBookcase(T));
 }else if(model==='fitted_bookcase'){
  box('stone_shelving_back',1.20,2.36,.025,stoneFinish,-.18,1.2,-.1575);
  for(const x of[-.78,.42])box('dark_shelf_upright',.04,2.4,.34,dark,x,1.2);
  for(const y of[.6,1.15,1.70,2.38])box('dark_display_shelf',1.18,.04,.32,dark,-.18,y,.008);
  box('white_base_cabinet',1.16,.56,.33,body,-.18,.28,.005);
  box('white_closed_side',.34,2.4,.34,body,.63,1.2);
  for(const x of[-.47,.10])seam('fine_base_door_joint',.005,.54,x,.28,.173);
  for(let row=0;row<3;row++)for(let col=0;col<3;col++)box('sparse_display_book',.055,.22+(col%2)*.04,.12,white,-.54+col*.08,.74+row*.55,.05);
 }else if(model==='children_desk'){
  // White/blue study-desk impression only, not a branded or measured product model.
  body.color.set('#f7f9fc');body.roughness=.48;
  const blue=material('children_fixed_blue_trim','#3286ce',false,.48);
  box('children_desktop',1.2,.045,.6,body,0,.6975,0,.018);
  box('blue_front_desktop_edge',1.2,.018,.012,blue,0,.706,.295);
  for(const x of[-.595,.595])box('blue_side_desktop_edge',.012,.018,.584,blue,x,.706,0);
  box('low_bookshelf_back',1.156,.226,.018,body,0,.833,-.282);
  box('low_bookshelf_shelf',1.16,.025,.15,body,0,.79,-.218);
  for(const x of[-.57,.57])box('low_bookshelf_side',.025,.20,.15,body,x,.835,-.218);
  box('blue_bookshelf_top_line',1.16,.012,.025,blue,0,.944,-.278);
  for(const x of[-.49,.49]){
   box('height_adjustable_upper_leg',.07,.37,.085,body,x,.4975,-.025);
   box('height_adjustable_lower_leg',.043,.38,.052,metal,x,.2075,-.025);
   box('blue_leg_adjustment_band',.078,.035,.092,blue,x,.34,-.025);
   box('blue_stable_floor_foot',.12,.035,.5,blue,x,.0175,0);
   box('white_floor_foot_insert',.078,.012,.40,body,x,.041,0);
  }
  box('under_desktop_drawer',.36,.10,.38,body,.34,.63,.025);
  box('blue_drawer_pull',.15,.016,.025,blue,.34,.635,.225);
  root.userData.childrenStudy={kind:'desk',front:'+z',surfaceHeight:.72,illustration:true};
 }else if(model==='children_chair'){
  body.color.set('#f7f9fc');body.roughness=.54;
  const blue=material('children_fixed_blue_trim','#3286ce',false,.48);
  box('blue_seat_edge',.48,.065,.46,blue,0,.4175,.02,.03);
  box('white_seat_cushion',.45,.055,.43,body,0,.4325,.025,.02);
  box('blue_backrest_edge',.46,.35,.065,blue,0,.675,-.2175,.03);
  box('white_backrest_cushion',.415,.30,.05,body,0,.68,-.183,.02);
  for(const x of[-.145,.145])box('adjustable_back_support',.035,.45,.035,body,x,.425,-.19);
  box('white_height_adjustment_column',.07,.33,.07,body,0,.235,0);
  box('blue_height_adjustment_band',.09,.04,.09,blue,0,.32,0);
  for(const x of[-.20,.20]){
   box('white_stable_chair_base',.07,.045,.5,body,x,.035,0);
   for(const z of[-.216,.216])box('blue_floor_cap',.075,.025,.07,blue,x,.0125,z);
  }
  box('white_chair_cross_support',.44,.045,.08,body,0,.065,0);
  root.userData.childrenStudy={kind:'chair',front:'+z',surfaceHeight:.46,illustration:true};
 }else if(model.includes('desk')){
  const corner=model!=='fitted_desk',w=corner?1.8:1.4,d=corner?1.4:.65,side=model==='left_return_desk'?-1:1;
  if(corner){box('rear_worktop',w,.045,.58,dark,0,.7575,-.41);box('return_worktop',.58,.045,.82,dark,side*.61,.7575,.29);}
  else box('full_worktop',w,.045,d,dark,0,.7575);
  for(const x of[-w/2+.24,w/2-.24]){box('white_storage_pedestal',.42,.72,.54,body,x,.36,corner?-.41:0);for(const y of[.25,.49])seam('pedestal_drawer_reveal',.405,.005,x,y,corner?-.135:.277);}
  if(corner)box('return_end_panel',.04,.73,.56,body,side*.88,.365,.42);
 }else if(model==='kitchen_base'){
  body.color.set('#e9e5da');body.roughness=.48;white.color.set('#f2f1eb');white.roughness=.24;
  box('recessed_toe_kick',1.72,.07,.52,dark,0,.035,-.025);
  box('white_base_cabinet',1.8,.78,.59,body,0,.46,-.015);
  for(const x of[-.61,.61])box('handleless_base_door',.568,.744,.018,body,x,.46,.286);
  for(const y of[.716,.473,.230])box('center_handleless_drawer',.638,.232,.018,body,0,y,.286);
  for(const x of[-.325,.325])seam('base_door_reveal',.006,.744,x,.46,.298);
  box('dishwasher_kick_vent_recess',.61,.045,.008,dark,0,.038,.246);
  const vent=new T.InstancedMesh(new T.BoxGeometry(.575,.003,.003),metal,5),ventMatrix=new T.Matrix4();vent.name='dishwasher_kick_vent_slats';for(let i=0;i<5;i++){ventMatrix.makeTranslation(0,.021+i*.008,.252);vent.setMatrixAt(i,ventMatrix);}root.add(vent);
  box('light_stone_worktop',1.8,.05,.62,white,0,.875);
  box('black_two_burner_hob',.8,.012,.44,dark,0,.907,.015,.012);
  for(const x of[-.22,.22]){const ring=new T.Mesh(new T.TorusGeometry(.096,.012,6,20),dark);ring.name='burner_support_ring';ring.rotation.x=Math.PI/2;ring.position.set(x,.928,.02);root.add(ring);for(const z of[-.075,.075])box('burner_pan_support',.20,.018,.025,dark,x,.941,z+.02);}
  for(const x of[-.075,.075]){const knob=new T.Mesh(new T.CylinderGeometry(.022,.022,.023,12),metal);knob.name='hob_control_knob';knob.position.set(x,.926,.17);root.add(knob);}
 }else if(model==='kitchen_upper'){
  body.color.set('#e9e5da');body.roughness=.48;
  const hoodMetal=material('fixed_black_integrated_hood','#24282a',false,.32,.64);
  // Separate mounted module: its declared box includes the integrated extractor below the doors.
  box('white_upper_carcass',1.8,.73,.34,body,0,.535,-.02);
  for(const x of[-.6,0,.6])box('handleless_upper_door',.59,.715,.015,body,x,.535,.1575);
  box('stainless_integrated_hood',1.22,.17,.38,hoodMetal,0,.085);
  box('black_hood_control_strip',1.2,.055,.012,dark,0,.115,.184);
  for(const x of[-.755,.755])box('cream_upper_hood_side_return',.29,.17,.34,body,x,.085,-.02);
  for(const x of[-.28,.28]){box('underside_metal_filter',.48,.012,.27,dark,x,.009,-.008);for(let i=0;i<8;i++)box('filter_metal_slat',.018,.004,.24,metal,x-.21+i*.06,.001,0);}
 }else {
  const panelMaterial=stone?stoneFinish:body;
  box('wall_panel_backing',2,2.4,.035,panelMaterial,0,1.2,-.0175);
  if(model==='slatted_wallpanel'){
   const count=32,slatGeometry=new T.BoxGeometry(.035,2.4,.035),slats=new T.InstancedMesh(slatGeometry,body,count),matrix=new T.Matrix4();slats.name='vertical_slats';for(let i=0;i<count;i++){matrix.makeTranslation(-.969+i*(1.938/(count-1)),1.2,.0175);slats.setMatrixAt(i,matrix);}slats.castShadow=true;slats.receiveShadow=true;root.add(slats);
  }else if(model==='panelled_wallpanel'){
   box('recessed_dark_border',2,2.4,.012,dark,0,1.2,.006);
   for(const x of[-.66,0,.66])box('individual_light_panel',.648,2.36,.012,panelMaterial,x,1.2,.018);
  }
 }
 // Anchor every module at the floor with a centered footprint. Fixed bedding, stone and metal never follow body tint.
 root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3()),center=b.getCenter(new T.Vector3()),[w,h,d]=PHOTO_FURNITURE[model];
 const normalized=new T.Group();for(const child of [...root.children])normalized.add(child);normalized.scale.set(w/size.x,h/size.y,d/size.z);normalized.position.set(-center.x*normalized.scale.x,-b.min.y*normalized.scale.y,-center.z*normalized.scale.z);root.add(normalized);
 root.userData.photoFurniture={model,width:w,height:h,depth:d,procedural:true};
 const used=new Set();root.traverse(n=>{for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])used.add(m);});for(const m of[body,dark,white,metal,stoneFinish])if(!used.has(m))m.dispose();
 return root;
}
