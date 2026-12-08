// Neutral ceiling sensor housing. Geometry never claims motion, presence or power.
export const CEILING_PRESENCE_SENSOR=Object.freeze({diameter:.0426,height:.0505,bottom:-.02525,top:.02525});
export function createCeilingPresenceSensor(T,{color='#eceeea'}={}){
 if(!/^#[0-9a-f]{6}$/i.test(color))throw new TypeError('Invalid sensor finish');
 const root=new T.Group(),shell=new T.MeshStandardMaterial({color,roughness:.72,metalness:0}),lens=new T.MeshStandardMaterial({color:'#d9dedb',roughness:.88,metalness:0});
 shell.name='sensor_adjustable_shell';shell.userData.furnitureFinish=true;lens.name='sensor_fixed_diffuse_window';lens.userData.furnitureFinish=false;
 const add=(name,geometry,material,y)=>{const mesh=new T.Mesh(geometry,material);mesh.name=name;mesh.position.y=y;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);};
 add('ceiling_mounting_base',new T.CylinderGeometry(.0213,.0213,.0046,24),shell,.02295);
 add('compact_sensor_body',new T.CylinderGeometry(.0202,.0202,.0257,24),shell,.0078);
 add('downward_diffuse_sensor_window',new T.SphereGeometry(.0202,24,12,0,Math.PI*2,Math.PI/2,Math.PI/2),lens,-.00505);
 root.userData.ceilingSensor={...CEILING_PRESENCE_SENSOR,front:'-y',procedural:true};return root;
}
