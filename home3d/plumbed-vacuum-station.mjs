/** Static furniture illustration of a low robot dock; no HA identity or runtime state. */
export const PLUMBED_VACUUM_STATION=Object.freeze({width:.42,height:.14,depth:.46,front:'+Z',floorOrigin:0});
export function createPlumbedVacuumStation(T,{color='#242729'}={}){
  if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new TypeError('基站主体颜色无效');
  const root=new T.Group(),body=new T.MeshStandardMaterial({color,roughness:.68,metalness:.06}),bumper=new T.MeshStandardMaterial({color:'#101416',roughness:.34,metalness:.08}),recess=new T.MeshStandardMaterial({color:'#090c0e',roughness:.9,metalness:0});
  body.name='vacuum_station_editable_housing';body.userData.furnitureFinish=true;
  bumper.name='vacuum_station_fixed_bumper';bumper.userData.furnitureFinish=false;
  recess.name='vacuum_station_fixed_dock_recess';recess.userData.furnitureFinish=false;
  const add=(name,geometry,material,x,y,z)=>{const mesh=new T.Mesh(geometry,material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  add('low_concealed_service_dock',new T.BoxGeometry(.42,.14,.14),body,0,.07,-.16);
  add('dark_dock_contact_recess',new T.BoxGeometry(.35,.075,.006),recess,0,.048,-.087);
  add('robot_fixed_dark_bumper',new T.CylinderGeometry(.175,.175,.065,48),bumper,0,.0425,.055);
  add('robot_flat_editable_lid',new T.CylinderGeometry(.172,.174,.04,48),body,0,.09,.055);
  add('robot_lower_plinth',new T.CylinderGeometry(.16,.155,.012,40),recess,0,.006,.055);
  root.userData.vacuumStation={...PLUMBED_VACUUM_STATION,staticIllustration:true,robotDiameter:.35,robotHeight:.11};
  return root;
}
