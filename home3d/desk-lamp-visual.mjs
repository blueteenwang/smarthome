export const DESK_LAMP_BODIES=Object.freeze({desk_bar_lamp:Object.freeze([.20,.20,0,.48]),desk_1s_lamp:Object.freeze([.30,.24,0,.43])});
/** Passive geometry; shared real-state diffuser is owned and synchronized by the caller. */
export function createDeskLampVisual(T,{style='desk_bar',diffuserMaterial,frameColor='#e7e8df'}={}){
 if(!['desk_bar','desk_1s'].includes(style)||!diffuserMaterial?.isMaterial)throw new TypeError('Unknown desk lamp style or missing diffuser');
 const root=new T.Group(),body=new T.MeshStandardMaterial({color:frameColor,roughness:.48,metalness:.08});body.name='desk_lamp_fixed_frame';body.userData.furnitureFinish=false;
 const add=(name,g,m,x,y,z)=>{const n=new T.Mesh(g,m);n.name=name;n.position.set(x,y,z);n.castShadow=false;n.receiveShadow=true;root.add(n);return n;};
 const base=add('desk_lamp_round_base',new T.CylinderGeometry(.1,.1,.016,32),body,0,.008,0);
 if(style==='desk_bar'){
  add('desk_bar_thin_upright',new T.CylinderGeometry(.005,.005,.315,12),body,0,.1735,-.035);
  const head=add('desk_bar_slim_light_head',new T.CylinderGeometry(.008,.008,.16,16),body,0,.40,-.035);head.rotation.x=.06;
  const diffuser=add('desk_bar_luminous_face',new T.BoxGeometry(.009,.145,.002),diffuserMaterial,0,.40,-.0265);diffuser.rotation.x=.06;
 }else{
  const path=new T.CatmullRomCurve3([new T.Vector3(0,.016,0),new T.Vector3(0,.30,0),new T.Vector3(-.015,.385,0),new T.Vector3(-.045,.415,0)]);add('desk_1s_curved_slender_stem',new T.TubeGeometry(path,16,.005,8,false),body,0,0,0);
  const head=add('desk_1s_flat_light_head',new T.SphereGeometry(1,20,8),body,-.075,.422,0);head.scale.set(.095,.008,.038);const face=add('desk_1s_downward_diffuser',new T.CylinderGeometry(.084,.084,.002,24),diffuserMaterial,-.075,.414,0);face.scale.set(1.05,1,.35);base.scale.set(1.2,1,1.2);
 }
 const model=style==='desk_bar'?'desk_bar_lamp':'desk_1s_lamp',[w,d,bottom,top]=DESK_LAMP_BODIES[model];root.updateMatrixWorld(true);const bounds=new T.Box3().setFromObject(root),size=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3()),normalized=new T.Group();for(const child of [...root.children])normalized.add(child);normalized.scale.set(w/size.x,(top-bottom)/size.y,d/size.z);normalized.position.set(-center.x*normalized.scale.x,bottom-bounds.min.y*normalized.scale.y,-center.z*normalized.scale.z);root.add(normalized);root.userData.deskLamp={style,front:'+Z',illustration:true};return root;
}
