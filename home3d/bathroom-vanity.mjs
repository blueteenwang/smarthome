// Generic, editable bathroom furniture. No reflection camera, photos or lights.
export const BATHROOM_VANITY=Object.freeze({width:.9,height:.7,depth:.52,minY:.15,maxY:.85,front:'+z'});
export const MIRROR_CABINET=Object.freeze({width:.85,height:.85,depth:.13,minY:0,front:'+z'});
export const MIRROR_FACE_LAYOUT=Object.freeze({width:.85,height:.828,centerY:.425,centerZ:.062,thickness:.006,frontZ:.065});
export const MIRROR_LIGHT_LAYOUT=Object.freeze([.23,.76].map((fraction,index)=>Object.freeze({key:'mirror_vertical_'+index,name:'镜面'+(index===0?'左':'右')+'灯带',x:(fraction-.5)*MIRROR_FACE_LAYOUT.width,y:MIRROR_FACE_LAYOUT.centerY,z:MIRROR_FACE_LAYOUT.frontZ+.0015,width:.012,height:MIRROR_FACE_LAYOUT.height-.028,depth:.003,rotation:0,tilt:0})));
function material(T,name,color,adjustable,roughness=.75,metalness=0){const m=new T.MeshStandardMaterial({color,roughness,metalness});m.name=name;m.userData.furnitureFinish=adjustable;return m;}
function boxes(T,root,name,parts,finish){const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),finish,parts.length),matrix=new T.Matrix4(),rotation=new T.Quaternion();for(let i=0;i<parts.length;i++){matrix.compose(new T.Vector3(...parts[i].position),rotation,new T.Vector3(...parts[i].size));mesh.setMatrixAt(i,matrix);}mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();root.add(mesh);return mesh;}
function cylinder(T,root,name,radius,height,position,finish,rotationX=0){const mesh=new T.Mesh(new T.CylinderGeometry(radius,radius,height,12),finish);mesh.name=name;mesh.position.set(...position);mesh.rotation.x=rotationX;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;}
function cloudStoneTexture(T){
  const width=128,height=128,data=new Uint8Array(width*height*4);
  const hash=(x,y)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};
  const noise=(x,y)=>{const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy);return (hash(ix,iy)*(1-u)+hash(ix+1,iy)*u)*(1-v)+(hash(ix,iy+1)*(1-u)+hash(ix+1,iy+1)*u)*v;};
  const fbm=(x,y)=>noise(x,y)*.57+noise(x*2.1,y*2.1)*.28+noise(x*4.3,y*4.3)*.15;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){const u=x/width,v=y/height,warp=fbm(u*5,v*5),cloud=fbm(u*13+warp*2,v*13-warp),vein=Math.pow(Math.max(0,1-Math.abs(Math.sin((u*.8+v*1.25+warp*.7)*14))),7),shade=Math.max(0,Math.min(255,74+cloud*120+vein*80)),i=(y*width+x)*4;data[i]=shade;data[i+1]=shade;data[i+2]=Math.max(0,shade-3);data[i+3]=255;}
  const texture=new T.DataTexture(data,width,height,T.RGBAFormat);texture.name='local_cloud_marble';texture.colorSpace=T.SRGBColorSpace;texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.anisotropy=2;texture.needsUpdate=true;return texture;
}
export function createBathroomVanity(T,{stoneTop=false}={}){
  const root=new T.Group(),body=material(T,'white_wallhung_vanity','#eae9e2',true),stone=material(T,'fixed_pale_stone_counter','#d4d4cd',false,.45),basin=material(T,'fixed_white_recessed_basin','#f2f1eb',false,.25),gap=material(T,'fixed_gray_door_reveal','#aeb1ad',false),silver=material(T,'fixed_silver_tap','#a9b2b6',false,.28,.78);
  if(stoneTop){body.color.set('#ab9161');stone.name='fixed_cloud_marble_counter';stone.color.set('#ffffff');stone.roughness=.38;stone.map=cloudStoneTexture(T);}
  boxes(T,root,'hollow_cabinet_and_two_handleless_doors',[
    {size:[.025,.47,.49],position:[-.4125,.385,-.005]},{size:[.025,.47,.49],position:[.4125,.385,-.005]},
    {size:[.85,.47,.025],position:[0,.385,-.2475]},{size:[.85,.025,.49],position:[0,.1625,-.005]},
    ...[-.213,.213].map(x=>({size:[.418,.45,.018],position:[x,.385,.236]}))],body);
  boxes(T,root,'open_stone_counter_four_sides',[
    ...[-.345,.345].map(x=>({size:[.21,.1,.52],position:[x,.67,0]})),
    ...[-.205,.205].map(z=>({size:[.48,.1,.11],position:[0,.67,z]}))],stone);
  boxes(T,root,'recessed_basin_inner_walls_and_bottom',[
    ...[-.231,.231].map(x=>({size:[.018,.115,.3],position:[x,.6475,0]})),
    ...[-.141,.141].map(z=>({size:[.444,.115,.018],position:[0,.6475,z]})),
    {size:[.444,.016,.264],position:[0,.588,0]}],basin);
  boxes(T,root,'recessed_center_door_seam',[{size:[.008,.44,.008],position:[0,.385,.231]}],gap);
  cylinder(T,root,'silver_tap_upright',.016,.105,[0,.7725,-.205],silver);
  cylinder(T,root,'silver_tap_spout',.018,.15,[0,.832,-.14],silver,Math.PI/2);
  cylinder(T,root,'silver_tap_downward_tip',.016,.025,[0,.813,-.065],silver);
  cylinder(T,root,'basin_drain',.016,.002,[0,.597,0],silver);
  root.userData.bathroomVanity={...BATHROOM_VANITY,procedural:true,basinOpen:true,...(stoneTop?{countertop:'cloud_marble'}:{})};return root;
}
export function createMirrorCabinet(T,{panels=2}={}){
  if(![2,3].includes(panels))throw new RangeError('镜柜仅支持两块或三块面板');
  const root=new T.Group(),body=material(T,'white_mirror_cabinet_body','#eae9e2',true),mirror=material(T,'fixed_pale_blue_mirror_hint','#b7c9cf',false,.3,.12),gap=material(T,'fixed_mirror_door_seam','#9ba7ac',false);
  boxes(T,root,'white_wall_mounted_mirror_carcass',[{size:[.85,.85,.11],position:[0,.425,-.01]}],body);
  const positions=panels===2?[-.2125,.2125]:[-.85/3,0,.85/3],width=panels===2?.419:.85/3-.006;
  boxes(T,root,panels===2?'two_static_mirror_panels':'three_static_mirror_panels',positions.map(x=>({size:[width,MIRROR_FACE_LAYOUT.height,MIRROR_FACE_LAYOUT.thickness],position:[x,MIRROR_FACE_LAYOUT.centerY,MIRROR_FACE_LAYOUT.centerZ]})),mirror);
  boxes(T,root,panels===2?'recessed_mirror_center_seam':'recessed_mirror_division_seams',(panels===2?[0]:[-.85/6,.85/6]).map(x=>({size:[.006,.828,.004],position:[x,.425,.059]})),gap);
  root.userData.mirrorCabinet={...MIRROR_CABINET,procedural:true,dynamicReflection:false,...(panels===3?{panels:3}:{})};return root;
}
