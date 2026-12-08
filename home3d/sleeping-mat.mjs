// Separate reusable textile accessory; dimensions retain the previous mat footprint.
export const SLEEPING_MAT=Object.freeze({width:1.568,height:.016,depth:1.852,front:'+Z'});
export function createSleepingMat(T){
 const root=new T.Group();root.name='sleeping_mat';root.userData.sleepingMat={accessory:true,material:'woven_bamboo',foldSeam:true};
 const size=128,pixels=new Uint8Array(size*size*4);for(let y=0;y<size;y++)for(let x=0;x<size;x++){const reed=y%2===0?-14:Math.sin(y*1.7)*5,tie=x%16===0?-10:0,i=(y*size+x)*4;pixels[i]=177+reed+tie;pixels[i+1]=137+reed+tie;pixels[i+2]=85+reed+tie;pixels[i+3]=255;}
 const texture=new T.DataTexture(pixels,size,size,T.RGBAFormat);texture.name='local_woven_bamboo_reeds';texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.anisotropy=2;texture.colorSpace=T.SRGBColorSpace;texture.needsUpdate=true;
 const bamboo=new T.MeshStandardMaterial({color:'#ffffff',roughness:.84,map:texture});bamboo.name='adjustable_bamboo_sleeping_surface';bamboo.userData.furnitureFinish=true;
 const binding=new T.MeshStandardMaterial({color:'#69503a',roughness:.87});binding.name='fixed_dark_mat_binding';binding.userData.furnitureFinish=false;
 const surface=new T.Mesh(new T.BoxGeometry(1.54,.012,1.82),bamboo);surface.name='bamboo_sleeping_surface';surface.position.set(0,.006,0);surface.castShadow=true;surface.receiveShadow=true;root.add(surface);
 const sides=new T.InstancedMesh(new T.BoxGeometry(.014,.014,1.85),binding,2),ends=new T.InstancedMesh(new T.BoxGeometry(1.54,.014,.014),binding,2),matrix=new T.Matrix4();sides.name='dark_bamboo_side_bindings';ends.name='dark_bamboo_end_bindings';for(let i=0;i<2;i++){matrix.makeTranslation(i?-.777:.777,.009,0);sides.setMatrixAt(i,matrix);matrix.makeTranslation(0,.009,i?-.919:.919);ends.setMatrixAt(i,matrix);}for(const mesh of[sides,ends]){mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh)}
 const seam=new T.Mesh(new T.BoxGeometry(.010,.014,1.82),binding);seam.name='bamboo_central_fold_seam';seam.position.y=.009;seam.castShadow=true;seam.receiveShadow=true;root.add(seam);return root;
}
