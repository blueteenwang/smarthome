import {roundedBox} from './chaise-sofa.mjs';
// Generic metre-sized sanitary fixtures. No household imagery, plumbing control or animation.
export const TANK_TOILET=Object.freeze({width:.4,height:.8,depth:.72,front:'+z'});
export const FRAMED_SHOWER=Object.freeze({width:.85,height:2.05,depth:.95,front:'+z'});
const finish=(T,name,color,adjustable=false,metalness=0)=>{const m=new T.MeshStandardMaterial({color,roughness:metalness?.38:.28,metalness});m.name=name;m.userData.furnitureFinish=adjustable;return m;};
const mesh=(T,root,name,geometry,material,x=0,y=0,z=0)=>{const n=new T.Mesh(geometry,material);n.name=name;n.position.set(x,y,z);n.castShadow=true;n.receiveShadow=true;root.add(n);return n;};
// Keep the shared rounded-box contour and analytic normals, sampling its regular
// face grid at half resolution for small sanitary fixtures on mobile.
function sanitaryRoundedBox(T,w,h,d,r){const geometry=roundedBox(T,w,h,d,r),indices=[];for(let face=0;face<6;face++)for(let y=0;y<8;y+=2)for(let x=0;x<8;x+=2){const a=face*81+y*9+x,b=a+18,c=b+2,e=a+2;indices.push(a,b,e,b,c,e);}geometry.setIndex(indices);return geometry;}
export function createTankToilet(T,{style='standard'}={}){
 if(!['standard','open','smart','smart_open'].includes(style))throw new RangeError('Unknown toilet style');
 const smart=style.startsWith('smart'),opened=style==='open'||style==='smart_open';
 const root=new T.Group(),ceramic=finish(T,'adjustable_toilet_ceramic','#f1f2ee',true),chrome=finish(T,'fixed_toilet_flush_chrome','#bfc5c8',false,.6),water=finish(T,'fixed_bowl_water','#b6ced0');
 mesh(T,root,'rear_cistern',sanitaryRoundedBox(T,.36,.41,.15,.018),ceramic,0,.585,-.285);
 mesh(T,root,'cistern_lid',sanitaryRoundedBox(T,.37,.025,.16,.008),ceramic,0,.780,-.28);
 mesh(T,root,'flush_button',new T.CylinderGeometry(.018,.018,.006,12),chrome,0,.797,-.28);
 const pedestalProfile=[[0,0],[.125,0],[.137,.008],[.14,.025],[.136,.05],[.125,.09],[.113,.14],[.11,.18],[.116,.215],[.12,.24],[0,.24]].map(([r,y])=>new T.Vector2(r,y));
 mesh(T,root,'toilet_pedestal',new T.LatheGeometry(pedestalProfile,32),ceramic,0,0,.025).scale.z=1.25;
 const profile=[[0,.255],[.45,.255],[.62,.29],[.92,.36],[1,.435],[.84,.44],[.75,.39],[.48,.305],[0,.29]].map(([r,y])=>new T.Vector2(r,y));
 const bowl=mesh(T,root,'hollow_ceramic_bowl',new T.LatheGeometry(profile,24),ceramic,0,0,.08);bowl.scale.set(.19,1,.27);
 const seatTop=smart?.51:.48,seatProfile=[[.78,.455],[1,.455],[1,seatTop],[.78,seatTop],[.78,.455]].map(([r,y])=>new T.Vector2(r,y));
 mesh(T,root,'open_oval_seat',new T.LatheGeometry(seatProfile,24),ceramic,0,0,.08).scale.set(.2,1,.28);
 mesh(T,root,'recessed_bowl_water',new T.CircleGeometry(.075,16),water,0,.296,.08).rotation.x=-Math.PI/2;
 const hingeMaterial=finish(T,'fixed_toilet_hinges','#a4aba9',false,.5),seatMaterial=finish(T,'fixed_toilet_seat_white','#f5f5f0');
 const hinges=new T.InstancedMesh(new T.CylinderGeometry(.013,.013,.055,12),hingeMaterial,2),matrix=new T.Matrix4();for(const [i,x]of[-.105,.105].entries()){matrix.makeRotationZ(Math.PI/2);matrix.setPosition(x,smart?.518:.488,-.18);hinges.setMatrixAt(i,matrix);}hinges.name='paired_toilet_lid_hinges';hinges.computeBoundingBox();hinges.computeBoundingSphere();root.add(hinges);
 const pivot=new T.Group();pivot.name='toilet_lid_pivot';pivot.position.set(0,smart?.53:.5,-.18);if(opened)pivot.rotation.x=-Math.PI/2;
 const lid=new T.Mesh(new T.SphereGeometry(1,24,12),seatMaterial);lid.name='solid_toilet_lid';lid.scale.set(.19,smart?.017:.012,.265);lid.position.z=.265;pivot.add(lid);root.add(pivot);
 if(smart){mesh(T,root,'smart_seat_rear_module',new T.BoxGeometry(.34,.065,.12),seatMaterial,0,.4975,-.15);mesh(T,root,'smart_seat_side_control',new T.BoxGeometry(.028,.026,.09),finish(T,'fixed_smart_seat_control','#848c8d'),.18,.48,-.04);}
 root.userData.bathroomFixture={...TANK_TOILET,height:opened?(smart?1.06:1.03):.8,kind:'toilet',style,smartSeat:smart,lidOpen:opened,procedural:true};return root;
}
export function createFramedShower(T){
 const root=new T.Group(),aluminium=finish(T,'fixed_shower_aluminium','#b8c0c5',false,.65),tray=finish(T,'adjustable_shower_tray','#e9ece8',true),dark=finish(T,'fixed_shower_gaskets','#536167');
 const parts=[],part=(size,position)=>parts.push({size,position});
 for(const x of[-.415,.415])for(const z of[-.465,.42])part([.02,2.05,.02],[x,1.025,z]);
 for(const y of[.02,2.04]){for(const z of[-.465,.42])part([.81,.02,.02],[0,y,z]);for(const x of[-.415,.415])part([.02,.02,.885],[x,y,-.0225]);}
 part([.015,1.99,.018],[0,1.025,.42]);
 const frames=new T.InstancedMesh(new T.BoxGeometry(1,1,1),aluminium,parts.length),matrix=new T.Matrix4(),rotation=new T.Quaternion();parts.forEach((p,i)=>{matrix.compose(new T.Vector3(...p.position),rotation,new T.Vector3(...p.size));frames.setMatrixAt(i,matrix);});frames.name='aluminium_enclosure_frame';frames.castShadow=true;frames.receiveShadow=true;frames.computeBoundingBox();frames.computeBoundingSphere();root.add(frames);
 mesh(T,root,'low_shower_tray',new T.BoxGeometry(.81,.025,.865),tray,0,.0125,-.0225);
 const tileLines=[];for(let x=-.325;x<.405-.001;x+=.08)tileLines.push(x,.0258,-.455,x,.0258,.410);for(let z=-.375;z<.410-.001;z+=.08)tileLines.push(-.405,.0258,z,.405,.0258,z);
 const gridGeometry=new T.BufferGeometry();gridGeometry.setAttribute('position',new T.Float32BufferAttribute(tileLines,3));const gridMaterial=new T.LineBasicMaterial({color:'#a8b2b0',transparent:true,opacity:.5,depthWrite:false});gridMaterial.name='fixed_shower_tile_joints';gridMaterial.userData.furnitureFinish=false;
 const grid=new T.LineSegments(gridGeometry,gridMaterial);grid.name='single_batch_shower_tile_grid';grid.raycast=()=>{};root.add(grid);
 const glass=new T.MeshStandardMaterial({color:'#cbe2e5',transparent:true,opacity:.16,roughness:.12,metalness:0,side:T.DoubleSide,depthWrite:false});glass.forceSinglePass=true;glass.name='fixed_single_layer_shower_glass';glass.userData.furnitureFinish=false;
 const doorGeometry=new T.PlaneGeometry(.395,1.99);for(const x of[-.205,.205]){const n=mesh(T,root,'transparent_front_door',doorGeometry,glass,x,1.025,.415);n.castShadow=false;n.receiveShadow=false;}
 const sideGeometry=new T.PlaneGeometry(.865,1.99);for(const x of[-.414,.414]){const n=mesh(T,root,'transparent_side_panel',sideGeometry,glass,x,1.025,-.0225);n.rotation.y=Math.PI/2;n.castShadow=false;n.receiveShadow=false;}
 for(const x of[-.13,.13])mesh(T,root,'door_handle_bracket',new T.CylinderGeometry(.009,.009,.04,8),aluminium,x,1.05,.445).rotation.x=Math.PI/2;
 mesh(T,root,'horizontal_door_handle',new T.CylinderGeometry(.012,.012,.28,12),aluminium,0,1.05,.463).rotation.z=Math.PI/2;
 mesh(T,root,'vertical_shower_riser',new T.CylinderGeometry(.009,.009,1.12,8),aluminium,.19,1.29,-.445);
 mesh(T,root,'short_shower_arm',new T.CylinderGeometry(.009,.009,.15,8),aluminium,.19,1.845,-.37).rotation.x=Math.PI/2;
 const head=mesh(T,root,'overhead_shower_head',new T.CylinderGeometry(.075,.075,.018,16),aluminium,.19,1.835,-.30);head.rotation.x=.12;
 mesh(T,root,'shower_mixer',new T.BoxGeometry(.20,.045,.05),aluminium,.19,.76,-.423);
 mesh(T,root,'dark_drain',new T.CircleGeometry(.027,12),dark,.18,.026,-.20).rotation.x=-Math.PI/2;
 root.userData.bathroomFixture={...FRAMED_SHOWER,kind:'shower',procedural:true,glass:'single_layer',animated:false};return root;
}
