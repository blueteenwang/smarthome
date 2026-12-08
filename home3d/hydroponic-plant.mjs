export const HYDROPONIC_PLANT=Object.freeze({width:.64,height:.95,depth:.64,front:'+Z'});
/** Deterministic hydroponic cane plant, with shared organic geometry and no runtime effects. */
export function createHydroponicPlant(T){
 const root=new T.Group();root.name='hydroponic_plant';root.userData.hydroponicPlant={waterHeight:.17,stemCount:5,vaseDiameter:.16,vaseHeight:.38,static:true};
 const material=(name,color,extra={})=>{const m=new T.MeshStandardMaterial({color,roughness:.64,...extra});m.name=name;m.userData.furnitureFinish=false;return m;};
 const leaf=material('hydroponic_leaf','#244e2d',{roughness:.55,side:T.DoubleSide});leaf.userData.furnitureFinish=true;
 const cane=material('hydroponic_canes','#34513a'),joint=material('hydroponic_joints','#72795f'),roots=material('hydroponic_roots','#9e9472'),vein=material('hydroponic_leaf_veins','#64864a');
 const glass=material('hydroponic_glass','#d9edf0',{transparent:true,opacity:.19,roughness:.14,metalness:.05,depthWrite:false}),water=material('hydroponic_water','#c1bd9f',{transparent:true,opacity:.18,roughness:.2,depthWrite:false,side:T.DoubleSide});
 const mesh=(name,g,m)=>{const n=new T.Mesh(g,m);n.name=name;root.add(n);return n;};
 const vase=mesh('clear_cylindrical_vase',new T.CylinderGeometry(.08,.08,.38,48,1,true),glass);vase.position.y=.19;vase.renderOrder=3;
 const bottom=mesh('glass_vase_base',new T.CylinderGeometry(.08,.08,.004,48),glass);bottom.position.y=.002;bottom.renderOrder=3;
 const lip=mesh('glass_vase_rim',new T.TorusGeometry(.0785,.0015,6,48),glass);lip.rotation.x=Math.PI/2;lip.position.y=.3785;lip.renderOrder=3;
 const volume=mesh('visible_water_volume',new T.CylinderGeometry(.076,.076,.164,40,1,true),water);volume.position.y=.088;volume.renderOrder=2;
 const surface=mesh('water_surface',new T.CircleGeometry(.076,40),water);surface.rotation.x=-Math.PI/2;surface.position.y=.17;surface.renderOrder=2;
 function instances(name,geometry,mat,segments){const n=new T.InstancedMesh(geometry,mat,segments.length),matrix=new T.Matrix4(),up=new T.Vector3(0,1,0);segments.forEach((s,i)=>{const delta=s.b.clone().sub(s.a),q=new T.Quaternion().setFromUnitVectors(up,delta.clone().normalize()),center=s.a.clone().add(s.b).multiplyScalar(.5);matrix.compose(center,q,new T.Vector3(s.r??1,delta.length(),s.r??1));n.setMatrixAt(i,matrix)});n.name=name;n.castShadow=true;n.receiveShadow=true;root.add(n);return n;}
 const v=(x,y,z)=>new T.Vector3(x,y,z),stems=[],rings=[],rootSegments=[],branches=[],tips=[];
 const specs=[[-.029,.009,-.03,.57,-.014,.005],[.027,-.004,.027,.65,.025,-.018],[0,.025,-.018,.54,-.023,.029],[-.009,-.026,.018,.61,.016,-.021],[.018,.019,.03,.52,.034,.018]];
 specs.forEach(([x,z,dx,height,lx,lz],index)=>{const a=v(x,.045,z),b=v(x+dx+lx,height,z+lz),bend=y=>{const t=Math.max(0,(y-.35)/(height-.35));return v(x+(dx+lx)*t+Math.sin(t*Math.PI)*.008,y,z+lz*t);};
  for(let segment=0;segment<4;segment++){const y0=.045+(height-.045)*segment/4,y1=.045+(height-.045)*(segment+1)/4;stems.push({a:bend(y0),b:bend(y1),r:.011+(index%2)*.001});}
  for(let y=.13;y<height-.015;y+=.035){const p=bend(y);rings.push({a:p.clone().add(v(0,-.001,0)),b:p.clone().add(v(0,.001,0)),r:.0115+(index%2)*.001});}
  const branch=b.clone().add(v((index%2?1:-1)*.028,.025,(index-2)*.008));branches.push({a:b,b:branch,r:.0055});tips.push(branch,b);
  for(let j=0;j<8;j++){const start=a.clone(),middle=v(x+Math.sin(j*2+index)*.022,.025,z+Math.cos(j*2+index)*.021),end=v(Math.sin(j*1.8+index)*.065,.008,Math.cos(j*1.8+index)*.065);rootSegments.push({a:start,b:middle,r:.00055},{a:middle,b:end,r:.00045});}});
 instances('five_jointed_canes',new T.CylinderGeometry(1,1,1,10),cane,stems);instances('pale_cane_joints',new T.CylinderGeometry(1,1,1,8),joint,rings);instances('branch_tips',new T.CylinderGeometry(1,1,1,8),cane,branches);instances('fine_visible_roots',new T.CylinderGeometry(1,1,1,5),roots,rootSegments);
 // Lanceolate blade: a raised midrib, gently cupped sides and an arched taper.
 const positions=[],uv=[],indices=[];for(let i=0;i<=10;i++){const t=i/10,width=Math.pow(Math.sin(Math.PI*t),.8)*.5;for(const side of[-1,0,1]){positions.push(t,width*side,Math.sin(Math.PI*t)*.14-Math.pow(t,3)*.13+(side===0?.015:-.018)*Math.sin(Math.PI*t));uv.push(t,(side+1)/2);}}for(let i=0;i<10;i++)for(let j=0;j<2;j++){const a=i*3+j,b=a+3;indices.push(a,b,a+1,b,b+1,a+1);}const blade=new T.BufferGeometry();blade.setAttribute('position',new T.Float32BufferAttribute(positions,3));blade.setAttribute('uv',new T.Float32BufferAttribute(uv,2));blade.setIndex(indices);blade.computeVertexNormals();
 const leaves=new T.InstancedMesh(blade,leaf,40),matrix=new T.Matrix4(),veins=[];let leafIndex=0;
 tips.forEach((tip,i)=>{for(let j=0;j<4;j++){const angle=i*2.31+j*1.64,length=.24+((i+j)%4)*.025,width=.05+((i+j)%3)*.012,elevation=(j===3?30:45+((i+j)%4)*10)*Math.PI/180,direction=v(Math.cos(angle)*Math.cos(elevation),Math.sin(elevation),Math.sin(angle)*Math.cos(elevation)),q=new T.Quaternion().setFromUnitVectors(v(1,0,0),direction),origin=tip.clone().add(v(0,-j*.012,0));matrix.compose(origin,q,v(length,width,length));leaves.setMatrixAt(leafIndex++,matrix);const a=v(.04,0,.015).applyMatrix4(matrix),b=v(.82,0,.045).applyMatrix4(matrix);veins.push({a,b,r:.00045});}});leaves.name='forty_curved_lanceolate_leaves';leaves.castShadow=true;leaves.receiveShadow=true;root.add(leaves);instances('subtle_leaf_midribs',new T.CylinderGeometry(1,1,1,5),vein,veins);
 // Only the plant canopy is fitted. Glass and water retain a round real-size
 // cross-section; their dimensions never inherit the canopy's asymmetric span.
 const fit=new T.Group();fit.name='canonical_plant_fit';for(const child of[...root.children])if(!['clear_cylindrical_vase','glass_vase_base','glass_vase_rim','visible_water_volume','water_surface','fine_visible_roots'].includes(child.name))fit.add(child);
 fit.updateMatrixWorld(true);const bounds=new T.Box3().setFromObject(fit),size=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3());fit.scale.set(.64/size.x,(.95-.045)/(bounds.max.y-.045),.64/size.z);fit.position.set(-center.x*fit.scale.x,.045-.045*fit.scale.y,-center.z*fit.scale.z);root.add(fit);return root;
}
