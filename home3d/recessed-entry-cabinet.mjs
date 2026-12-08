import {roundedBox} from './chaise-sofa.mjs';

// Canonical furniture metres after photo-furnishings normalizes 2.6m to 2.5m.
// The existing editor
// owns these ordinary lights and their HA bindings, never the cabinet mesh.
export const ENTRY_LIGHT_LAYOUT=Object.freeze([
 ...[['left',.06],['right',.36]].flatMap(([side,x])=>[
  Object.freeze({key:'upper_'+side,name:'展示位上段'+(side==='left'?'左':'右')+'灯带',x,y:1.885*2.5/2.6,z:-.12,width:.012,height:1.11*2.5/2.6,depth:.012,rotation:0,tilt:0}),
  Object.freeze({key:'lower_'+side,name:'展示位下段'+(side==='left'?'左':'右')+'灯带',x,y:.445*2.5/2.6,z:-.12,width:.012,height:.73*2.5/2.6,depth:.012,rotation:0,tilt:0}),
 ]),
]);

function entryStone(T){
 const size=128,height=128,data=new Uint8Array(size*height*4);
 const hash=(x,y)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};
 const noise=(x,y)=>{const a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b,s=u*u*(3-2*u),t=v*v*(3-2*v);return(hash(a,b)*(1-s)+hash(a+1,b)*s)*(1-t)+(hash(a,b+1)*(1-s)+hash(a+1,b+1)*s)*t;};
 for(let y=0;y<height;y++)for(let x=0;x<size;x++){
  const u=x/size,v=y/height,cloud=noise(u*4,v*9)*.72+noise(u*13,v*23)*.28;
  const warp=noise(u*5+noise(u*3,v*4)*2,v*8)*2.8,flow=u*3.7+v*2.1+warp+noise(u*12,v*17)*.33,vein=Math.exp(-Math.pow(Math.sin(flow*4),2)*55),fine=Math.exp(-Math.pow(Math.sin(flow*11+cloud*3),2)*150);
  const shade=Math.max(53,Math.min(233,124+cloud*112-vein*92+fine*18)),i=(y*size+x)*4;
  data[i]=shade;data[i+1]=shade+1;data[i+2]=shade-3;data[i+3]=255;
 }
 const texture=new T.DataTexture(data,size,height,T.RGBAFormat);texture.name='local_entry_niche_stone';texture.colorSpace=T.SRGBColorSpace;texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.anisotropy=2;texture.needsUpdate=true;
 const material=new T.MeshStandardMaterial({color:'#ffffff',map:texture,roughness:.33,metalness:0});material.name='photo_fixed_entry_stone';material.userData.furnitureFinish=false;return material;
}

/** Asymmetric fitted cabinet. One furniture identity; no lights or controls. */
export function createRecessedEntryCabinet(T,{bodyMaterial}={}){
 const root=new T.Group();root.name='recessed_entry_cabinet';
 const body=bodyMaterial||new T.MeshStandardMaterial({color:'#efede5',roughness:.5});body.name=body.name||'photo_adjustable_body';body.userData.furnitureFinish=true;
 const fixed=(name,color,roughness=.5,metalness=0)=>{const material=new T.MeshStandardMaterial({color,roughness,metalness});material.name=name;material.userData.furnitureFinish=false;return material;};
 const graphite=fixed('photo_fixed_graphite_drawers','#50514e',.42),gold=fixed('photo_fixed_gold_sculpture','#c9a04b',.3,.62),black=fixed('photo_fixed_sculpture_base','#202321',.62),joint=fixed('photo_fixed_cabinet_joint','#77766f',.8),stone=entryStone(T),cache=new Map();
 const box=(name,w,h,d,material,x=0,y=h/2,z=0,round=0)=>{const key=[w,h,d,round].join('|');if(!cache.has(key))cache.set(key,round?roundedBox(T,w,h,d,round):new T.BoxGeometry(w,h,d));const mesh=new T.Mesh(cache.get(key),material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
 for(const side of ['left','right']){
  const outer=side==='left'?-.9:.9,inner=side==='left'?.04:.38,lip=side==='left'?.075:.345,shape=new T.Shape();
  shape.moveTo(outer,.19);shape.lineTo(inner,.19);shape.lineTo(inner,-.105);shape.quadraticCurveTo(inner,-.15,lip,-.15);shape.lineTo(outer,-.15);shape.closePath();
  // The floating console replaces the white carcass in this band, avoiding
  // coincident white/graphite faces at its exposed end and drawer seams.
  const pieces=[];
  for(const [bottom,height] of [[0,.845],[1.285,1.315]]){const part=new T.ExtrudeGeometry(shape,{depth:height,steps:1,bevelEnabled:false,curveSegments:12});part.rotateX(-Math.PI/2);part.translate(0,bottom,0);pieces.push(part);}
  if(side==='left'){const part=new T.BoxGeometry(.54,.44,.34).toNonIndexed();part.translate(-.63,1.065,-.02);pieces.push(part);}
  const geometry=new T.BufferGeometry();for(const key of ['position','normal','uv']){const values=pieces.flatMap(part=>Array.from(part.attributes[key].array));geometry.setAttribute(key,new T.Float32BufferAttribute(values,key==='uv'?2:3));}for(const part of pieces)part.dispose();
  const column=new T.Mesh(geometry,body);column.name=side+'_curved_entry_column';column.castShadow=true;column.receiveShadow=true;root.add(column);
 }
 // Two full-height doors on the left, plus a separate upper leaf beside the niche.
 box('left_full_height_door_joint',.0025,2.56,.003,joint,-.63,1.3,.1515);
 box('left_upper_door_joint',.0025,1.28,.003,joint,-.36,1.94,.1515);
 box('left_lower_panel_joint',.0025,.80,.003,joint,-.36,.42,.1515);
 box('recessed_vertical_stone_back',.34,2.49,.035,stone,.21,1.245,-.1725);
 // A sloped white light-well ceiling makes the niche read as a recess.
 const hoodGeometry=new T.BufferGeometry();hoodGeometry.setAttribute('position',new T.Float32BufferAttribute([.075,2.6,.15,.345,2.6,.15,.38,2.44,-.15,.04,2.44,-.15],3));hoodGeometry.setIndex([0,2,1,0,3,2]);hoodGeometry.computeVertexNormals();const hoodMaterial=body.clone();hoodMaterial.side=T.DoubleSide;const hood=new T.Mesh(hoodGeometry,hoodMaterial);hood.name='sloped_white_display_hood';hood.castShadow=true;hood.receiveShadow=true;root.add(hood);
 box('floating_graphite_console',1.26,.43,.35,graphite,.27,1.065,.005,.025);
 const fronts=new T.InstancedMesh(new T.BoxGeometry(.622,.207,.008),graphite,4),matrix=new T.Matrix4();fronts.name='handleless_graphite_drawer_fronts';let index=0;for(const x of[-.045,.585])for(const y of[.9575,1.1725]){matrix.makeTranslation(x,y,.186);fronts.setMatrixAt(index++,matrix);}fronts.castShadow=true;fronts.receiveShadow=true;root.add(fronts);
 box('sculpture_black_base',.15,.035,.12,black,.21,1.2975,-.025);
 box('sculpture_black_stem',.012,.11,.012,black,.21,1.37,-.025);
 const positions=[],normals=[],triangle=(a,b,c)=>{const normal=new T.Vector3().subVectors(b,a).cross(new T.Vector3().subVectors(c,a)).normalize();for(const p of[a,b,c]){positions.push(p.x,p.y,p.z);normals.push(normal.x,normal.y,normal.z);}};
 for(let i=0;i<96;i++){
  const a=i/96*Math.PI*2,b=(i+1)/96*Math.PI*2,r=i%2?.111:.116,center=new T.Vector3(.21,1.52,-.014),p=new T.Vector3(.21+Math.cos(a)*r,1.52+Math.sin(a)*r,-.012+(i%2)*.009),q=new T.Vector3(.21+Math.cos(b)*.116,1.52+Math.sin(b)*.116,-.012+((i+1)%2)*.009),pb=p.clone().setZ(-.034),qb=q.clone().setZ(-.034);
  triangle(center,p,q);triangle(new T.Vector3(.21,1.52,-.034),qb,pb);triangle(p,pb,q);triangle(q,pb,qb);
 }
 const discGeometry=new T.BufferGeometry();discGeometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));discGeometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));const disc=new T.Mesh(discGeometry,gold);disc.name='gold_radial_disc_sculpture';disc.castShadow=true;disc.receiveShadow=true;root.add(disc);
 root.userData.entryCabinet={front:'+Z',curvedReturns:true,recessedDisplay:true,staticSculpture:true,asymmetric:true,nicheCenterX:.21,consoleStartX:-.36,consoleWidth:1.26,lightLayout:'editable_four_vertical_strips'};
 return root;
}
