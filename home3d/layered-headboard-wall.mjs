/** Reusable layered wall finish. Passive geometry; all real lighting stays independent. */
export const LAYERED_HEADBOARD_WALL=Object.freeze([3.75,2.45,.07]);
export const LAYERED_HEADBOARD_LIGHT_LAYOUT=Object.freeze([
 Object.freeze({key:'upper',name:'背景上沿灯带',x:-.375,y:2.257,z:.027,width:3,height:.012,depth:.012,rotation:0,tilt:0}),
 Object.freeze({key:'right',name:'背景右侧灯带',x:1.132,y:1.2,z:.027,width:.012,height:2.1,depth:.012,rotation:0,tilt:0}),
]);
export function createLayeredHeadboardWall(T){
 const root=new T.Group();
 const material=(name,color,adjustable,roughness=.65)=>{const m=new T.MeshStandardMaterial({color,roughness});m.name=name;m.userData.furnitureFinish=adjustable;return m;};
 const wood=material('fixed_dark_brown_wood','#342b29',false),cream=material('layered_wall_editable_warm_cream','#e4e0d2',true,.52),dark=material('fixed_recessed_charcoal_seams','#272624',false),stone=material('fixed_pale_sparse_stone','#e4e2d9',false,.44),vein=material('fixed_muted_brown_stone_veins','#948978',false,.6);
 const batch=(name,parts,m)=>{const n=new T.InstancedMesh(new T.BoxGeometry(1,1,1),m,parts.length),matrix=new T.Matrix4(),q=new T.Quaternion();parts.forEach((p,i)=>{q.setFromAxisAngle(new T.Vector3(0,0,1),p.angle||0);matrix.compose(new T.Vector3(...p.at),q,new T.Vector3(...p.size));n.setMatrixAt(i,matrix);});n.name=name;n.castShadow=true;n.receiveShadow=true;n.instanceMatrix.needsUpdate=true;n.computeBoundingBox();n.computeBoundingSphere();root.add(n);return n;};
 batch('dark_wood_full_back',[{size:[3.75,2.45,.025],at:[0,1.225,-.0225]}],wood);
 const slats=[];for(const [lo,hi]of[[-1.875,-1.225],[1.125,1.875]]){const count=Math.floor((hi-lo)/.032);for(let i=0;i<count;i++)slats.push({size:[.021,2.45,.012],at:[lo+(i+.5)*(hi-lo)/count,1.225,-.004]});}batch('both_sides_vertical_wood_flutes',slats,wood);
 // Reveals are separate dark recesses; none is interpreted as a device or lamp.
 batch('recessed_asymmetric_panel_reveals',[{size:[3,2.1,.006],at:[-.375,1.2,.001]}],dark);
 batch('warm_cream_asymmetric_panels',[
  {size:[.646,2.1,.032],at:[-1.55,1.2,.019]},
  {size:[2.35,.278,.032],at:[-.05,2.111,.019]},
  {size:[.28,1.818,.032],at:[-1.085,1.059,.019]},
  {size:[1.36,1.818,.032],at:[-.195,1.059,.019]},
  {size:[.19,1.818,.032],at:[1.03,1.059,.019]},
 ],cream);
 batch('narrow_black_vertical_inlay',[{size:[.058,1.48,.012],at:[-.906,1.226,.027]}],dark);
 batch('right_sparse_stone_vertical_panel',[{size:[.448,1.818,.030],at:[.71,1.059,.019]}],stone);
 // Sparse deterministic veins made from small muted geometry, never a photo texture.
 const positions=[],colors=[],normals=[];vein.color.set('#ffffff');vein.vertexColors=true;
 const ribbon=(points,width,color)=>{const tint=new T.Color(color);for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy),nx=-dy/length*width/2,ny=dx/length*width/2;const ps=[[a[0]+nx,a[1]+ny],[a[0]-nx,a[1]-ny],[b[0]+nx*.4,b[1]+ny*.4],[b[0]-nx*.4,b[1]-ny*.4]];for(const k of[0,1,2,1,3,2]){positions.push(ps[k][0]-.092,ps[k][1],.0345);normals.push(0,0,1);colors.push(tint.r,tint.g,tint.b);}}};
 for(const [x,y,direction,width]of[[.64,1.88,1,.022],[.86,1.76,-1,.008],[.94,1.62,-1,.01],[.61,1.09,1,.006],[.96,.49,-1,.013],[.73,.26,1,.025]]){
  ribbon([[x,y],[x+.045*direction,y-.016],[x+.066*direction,y-.052],[x+.12*direction,y-.065]],width,'#a89e8b');
  ribbon([[x+.045*direction,y-.016],[x+.015*direction,y-.052],[x+.04*direction,y-.084]],width*.35,'#c2bdb1');
 }
 const veinsGeometry=new T.BufferGeometry();veinsGeometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));veinsGeometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));veinsGeometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));const veinsMesh=new T.Mesh(veinsGeometry,vein);veinsMesh.name='sparse_brown_gray_stone_veins';root.add(veinsMesh);

 // A bounded edge-wash illustration, owned by the matching real circuit.
 // Transparent gradient vertices are static; callers alone decide observed ON.
 for(const [slot,points,alpha]of[
  ['upper',[[-1.875,2.25],[1.125,2.25],[-1.875,2.44],[1.125,2.44]],[1,1,0,0]],
  ['right',[[1.125,.15],[1.45,.15],[1.125,2.25],[1.45,2.25]],[1,0,1,0]],
 ]){
  const geometry=new T.BufferGeometry(),position=[],rgba=[];for(let i=0;i<4;i++){position.push(...points[i],.003);rgba.push(1,1,1,alpha[i]);}geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));geometry.setAttribute('color',new T.Float32BufferAttribute(rgba,4));geometry.setIndex([0,1,2,1,3,2]);geometry.computeVertexNormals();
  const washMaterial=new T.MeshBasicMaterial({color:'#fff2df',vertexColors:true,transparent:true,opacity:0,depthWrite:false,toneMapped:false});washMaterial.name='owned_background_'+slot+'_wash';washMaterial.userData={furnitureFinish:false,furnitureLightRole:'edge_wash',edgeSlot:slot};const wash=new T.Mesh(geometry,washMaterial);wash.name='background_'+slot+'_edge_wash';wash.visible=false;wash.userData={decorativeLight:true,furnitureLightRole:'edge_wash',edgeSlot:slot};root.add(wash);
 }
 root.userData.layeredHeadboardWall={front:'+Z',passive:true,originalDimensions:[...LAYERED_HEADBOARD_WALL]};return root;
}
