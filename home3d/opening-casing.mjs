import {updateWallSectionCaps} from './shared-wall-render.mjs';
// Decorative casing surrounds the clear opening; it never adds a threshold or leaf.
export function createOpeningCasing(THREE,{width,height,casing={},topInset=false,clippingPlane=null,base=0}={}) {
  const {style='dark_steel',width:claddingWidth=.16,depth=.14,color='#424648'}=casing;
  if(typeof topInset!=='boolean')throw new TypeError('Opening casing top inset must be boolean');
  if(topInset&&Number.isFinite(height)&&height<=claddingWidth)throw new RangeError('门套宽度超过门洞高度，请减小门套宽度');
  if(style!=='dark_steel')throw new RangeError('Unknown opening casing style');
  if(![width,height,claddingWidth,depth].every(value=>Number.isFinite(value)&&value>0))throw new RangeError('Opening casing dimensions must be positive metres');
  if(!/^#[0-9a-f]{6}$/i.test(color))throw new RangeError('Opening casing requires a hex colour');
  const root=new THREE.Group();root.name='opening_casing';
  root.userData.openingCasing=true;
  root.userData.clearOpening={width,height:topInset?height-claddingWidth:height};root.userData.topInset=topInset;
  const material=new THREE.MeshStandardMaterial({color,metalness:.72,roughness:.3});
  material.name='opening_casing_brushed_steel';material.userData.furnitureFinish=false;
  if(clippingPlane){material.clippingPlanes=[clippingPlane];material.clipShadows=true;}
  const geometry=new THREE.BoxGeometry(1,1,1);
  const add=(name,w,h,x,y)=>{
    const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.scale.set(w,h,depth);mesh.position.set(x,y,0);
    mesh.userData.openingCasing=true;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);
  };
  add('casing_left',claddingWidth,height,-(width+claddingWidth)/2,height/2);
  add('casing_right',claddingWidth,height,(width+claddingWidth)/2,height/2);
  add('casing_lintel',width+2*claddingWidth,claddingWidth,0,topInset?height-claddingWidth/2:height+claddingWidth/2);
  if(clippingPlane){
    if(!Number.isFinite(base))throw new TypeError('Opening casing base must be finite');
    const capGeometry=new THREE.PlaneGeometry(claddingWidth,depth),capMaterial=material.clone();
    // Keep the metal finish just above a coplanar wall cap without bypassing depth tests.
    capGeometry.translate(0,0,.0002);capMaterial.polygonOffset=true;capMaterial.polygonOffsetFactor=-1;capMaterial.polygonOffsetUnits=-1;
    capMaterial.name='opening_casing_cut_section';capMaterial.clippingPlanes=[];capMaterial.clipShadows=false;
    root.openingCasingSections=[];
    for(const x of[-(width+claddingWidth)/2,(width+claddingWidth)/2]){
      const cap=new THREE.Mesh(capGeometry,capMaterial);cap.name='casing_post_cut_section';cap.position.x=x;cap.rotation.x=-Math.PI/2;cap.receiveShadow=true;
      cap.userData={openingCasing:true,openingCasingSectionCap:true};root.add(cap);
      root.openingCasingSections.push({cap,plane:clippingPlane,bottom:base,top:base+height});
    }
    updateWallSectionCaps(root.openingCasingSections);
  }
  return root;
}
