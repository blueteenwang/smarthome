import * as AppearanceModule from '../home-appearance-model.js';
const appearance=()=>globalThis.HomeObjectAppearance||AppearanceModule.default;
function flat(T,node){const up=new T.Vector3().setFromMatrixColumn(node.matrixWorld,1).normalize();return up.y>1-1e-7&&Math.abs(up.x)<1e-7&&Math.abs(up.z)<1e-7;}
function localBounds(T,node){const inverse=node.matrixWorld.clone().invert(),box=new T.Box3(),point=new T.Vector3();node.traverse(part=>{if(!part.isMesh||!part.geometry)return;part.geometry.computeBoundingBox();const bounds=part.geometry.boundingBox,matrix=new T.Matrix4().multiplyMatrices(inverse,part.matrixWorld);for(let i=0;i<(part.isInstancedMesh?part.count:1);i++){const transform=matrix.clone();if(part.isInstancedMesh){const instance=new T.Matrix4();part.getMatrixAt(i,instance);transform.multiply(instance);}for(const x of[bounds.min.x,bounds.max.x])for(const y of[bounds.min.y,bounds.max.y])for(const z of[bounds.min.z,bounds.max.z])box.expandByPoint(point.set(x,y,z).applyMatrix4(transform));}});return box;}
/** Narrow bedding exception, using the actual mattress surface rather than bed bounds.
 * Up to 1cm edge allowance covers thin sewn binding only; all other collision
 * checks and the strict height/thickness/type guards remain the caller's responsibility. */
export function isSleepingMatSupportedByBed(T,mat,bed){
 if(!mat||!bed||mat.userData?.model!=='bamboo_sleeping_mat')return false;
 let type;try{type=appearance().normalizeFurniture({model:bed.userData?.model,appearance:bed.userData?.appearance})?.type;}catch{return false;}
 if(type!=='bed')return false;
 mat.updateWorldMatrix(true,true);bed.updateWorldMatrix(true,true);if(!flat(T,mat)||!flat(T,bed))return false;
 const mattress=bed.getObjectByName('white_mattress')||bed.getObjectByName('mattress');if(!mattress?.isMesh||!mattress.geometry||!flat(T,mattress))return false;
 mattress.geometry.computeBoundingBox();const surface=mattress.geometry.boundingBox,bounds=localBounds(T,mat);if(bounds.isEmpty())return false;
 const top=new T.Vector3(0,surface.max.y,0).applyMatrix4(mattress.matrixWorld).y,inverse=mattress.matrixWorld.clone().invert(),scaleX=new T.Vector3().setFromMatrixColumn(mattress.matrixWorld,0).length(),scaleZ=new T.Vector3().setFromMatrixColumn(mattress.matrixWorld,2).length();if(!(scaleX>0&&scaleZ>0))return false;
 const thickness=(bounds.max.y-bounds.min.y)*new T.Vector3().setFromMatrixColumn(mat.matrixWorld,1).length();if(thickness>.05||thickness<=0)return false;
 for(const x of[bounds.min.x,bounds.max.x])for(const z of[bounds.min.z,bounds.max.z]){const point=new T.Vector3(x,bounds.min.y,z).applyMatrix4(mat.matrixWorld),gap=point.y-top;if(gap<-.002||gap>.025)return false;point.applyMatrix4(inverse);if(point.x<surface.min.x-.01/scaleX||point.x>surface.max.x+.01/scaleX||point.z<surface.min.z-.01/scaleZ||point.z>surface.max.z+.01/scaleZ)return false;}
 return true;
}
