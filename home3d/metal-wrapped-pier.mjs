/** Solid editable architectural pier; not a doorway or a decorative light. */
export const METAL_WRAPPED_PIER=Object.freeze({width:.24,height:2.55,depth:.6,front:'+Z'});
export function createMetalWrappedPier(T,{color='#424648'}={}){
 if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new TypeError('金属包柱颜色无效');
 const root=new T.Group(),material=new T.MeshStandardMaterial({color,metalness:.72,roughness:.34});material.name='editable_brushed_metal_pier';material.userData.furnitureFinish=true;material.userData.furnitureMetalFinish=true;
 const body=new T.Mesh(new T.BoxGeometry(METAL_WRAPPED_PIER.width,METAL_WRAPPED_PIER.height,METAL_WRAPPED_PIER.depth),material);body.name='solid_metal_wrapped_pier';body.position.y=METAL_WRAPPED_PIER.height/2;body.castShadow=true;body.receiveShadow=true;root.add(body);root.userData.architecturalSolid=true;root.userData.metalWrappedPier={...METAL_WRAPPED_PIER,solid:true};return root;
}
