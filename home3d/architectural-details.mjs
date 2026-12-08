// Editable architectural details use metre dimensions and the existing furniture
// elevation field. They own neither a device binding nor a standing surface.
export const CEILING_BULKHEAD=Object.freeze({width:1.5,height:.3,depth:.4,front:'+z',floorOrigin:true});
export function createCeilingBulkhead(T){
  const root=new T.Group(),material=new T.MeshStandardMaterial({color:'#eeece5',roughness:.85,metalness:0});
  material.name='adjustable_bulkhead_finish';material.userData.furnitureFinish=true;
  const mesh=new T.Mesh(new T.BoxGeometry(1.5,.3,.4),material);mesh.name='ceiling_bulkhead_body';mesh.position.y=.15;mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.overheadStructure=true;
  root.add(mesh);root.userData.overheadStructure=true;root.userData.architecturalDetail={kind:'bulkhead',...CEILING_BULKHEAD};return root;
}
export function overheadStructureWall(room,node){
  const angle=node.rotation.y,ux=Math.cos(angle),uz=-Math.sin(angle);let best=Infinity,index=0;
  for(let i=0;i<room.points.length;i++){const a=room.points[i],b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),t=Math.max(0,Math.min(1,((node.position.x-a.x)*dx+(node.position.z-a.z)*dz)/(length*length))),gap=Math.hypot(node.position.x-a.x-dx*t,node.position.z-a.z-dz*t),score=(1-Math.abs((dx*ux+dz*uz)/length))*1000+gap;if(score<best){best=score;index=i;}}
  return index;
}
// A section view must expose the room even when a ceiling is selected or edited.
// Low beams remain visible and physical; full/interior views restore high bodies.
export function updateOverheadStructureVisibility(node,{cutaway=false,edit=false,interior=false,selected=false,clipHeight=Infinity,hidden=false}={}){
  if(!node.userData.overheadStructure)return false;
  node.updateWorldMatrix(true,false);const e=node.matrixWorld.elements,bottom=e[13];
  const clipped=!hidden&&cutaway&&bottom>=1.8,visible=!hidden&&!clipped;
  const changed=node.visible!==visible||node.userData.overheadCutawayHidden!==clipped;node.visible=visible;node.userData.overheadCutawayHidden=clipped;return changed;
}
