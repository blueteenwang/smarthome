// C6Wi reference silhouette from the manufacturer's product overview. Display only.
export const C6WI_BODY=Object.freeze({width:.09618,depth:.09618,bottom:-.04585,top:.04585});
export function createC6WiCamera(T,{color='#b8bcb9'}={}){
 const root=new T.Group();root.name='camera_c6wi';
 const shell=new T.MeshStandardMaterial({color,roughness:.46,metalness:.13}),black=new T.MeshStandardMaterial({color:'#111619',roughness:.23,metalness:.12}),seam=new T.MeshStandardMaterial({color:'#373e40',roughness:.55,metalness:.08}),lens=new T.MeshStandardMaterial({color:'#0b2330',roughness:.13,metalness:.35});
 shell.name='c6wi_adjustable_lower_shell';shell.userData.furnitureFinish=true;
 for(const material of[black,seam,lens])material.userData.furnitureFinish=false;
 const add=(name,geometry,material,x=0,y=0,z=0)=>{const mesh=new T.Mesh(geometry,material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
 const profile=[[0,-.04585],[.028,-.04585],[.032,-.0435],[.039,-.036],[.045,-.025],[.04809,-.009],[.04809,-.003],[0,-.003]].map(([r,y])=>new T.Vector2(r,y));
 add('c6wi_silver_lower_hemisphere',new T.LatheGeometry(profile,24),shell);
 const dome=add('c6wi_black_pan_tilt_hood',new T.SphereGeometry(.04809,24,12,0,Math.PI*2,0,Math.PI/2),black,0,-.002,0);dome.scale.y=.04785/.04809;
 add('c6wi_thin_installation_base',new T.CylinderGeometry(.029,.029,.0027,24),shell,0,-.0445,0);
 add('c6wi_equator_seam',new T.CylinderGeometry(.04809,.04809,.001,24),seam,0,-.0025,0);
 add('c6wi_front_lens_panel',new T.BoxGeometry(.031,.031,.003),black,0,.016,.0425);
 const disc=(name,r,depth,material,z)=>{const mesh=add(name,new T.CylinderGeometry(r,r,depth,20),material,0,.014,z);mesh.rotation.x=Math.PI/2;return mesh;};
 disc('c6wi_recessed_lens_bezel',.0105,.002,seam,.0463);
 disc('c6wi_optical_glass',.0077,.0014,lens,.0473);
 disc('c6wi_lens_aperture',.003,.0005,black,.0478);
 root.userData.cameraModel='c6wi';root.userData.cameraStyle='c6wi';root.userData.cameraReference='C6Wi manufacturer form reference';root.userData.cameraBody={...C6WI_BODY};return root;
}
